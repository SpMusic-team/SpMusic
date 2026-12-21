<#
  Launches an isolated SpMusic benchmark binary in either 'normal' or 'low' memory mode,
  seeds isolated storage under %LOCALAPPDATA%\spmusic-drag-500mb\<RunId>, maximizes & focuses
  the window, and strictly verifies WebView2 memory mode & child browser command line.
#>
param(
  [Parameter(Mandatory = $true)][string]$Exe,
  [Parameter(Mandatory = $true)][ValidateSet('normal', 'low')][string]$Mode,
  [Parameter(Mandatory = $true)][ValidateSet('warm', 'cold', 'local-thumbnails')][string]$CacheSeed,
  [Parameter(Mandatory = $true)][string]$OutDir,
  [int]$Port = 9891,
  [int]$ReadyTimeoutSeconds = 90,
  [string]$ToolVersion = 'round2-v2',
  [int]$RepeatIndex = 1,
  [string]$RunIdentityKey = '',
  [string]$Trajectory = '',
  [string]$Probe = 'light',
  [int]$PreDragMs = 15000,
  [int]$PostIdleMs = 60000,
  [int]$Laps = 10,
  [int]$Warmup = 2
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'process-guard.ps1')

$RepoRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$SeedSource = Join-Path $RepoRoot '.local-handoff\opt-0018-demand\firstvisit-trace-20261204-152344\thumb-seed\isolated'
if (-not (Test-Path -LiteralPath $SeedSource)) { throw "Missing warm seed at $SeedSource" }
$Exe = (Resolve-Path -LiteralPath $Exe).Path

# Place isolated root inside LOCALAPPDATA so Tauri $CACHE/** asset scope covers it!
$RunId = 'run-' + [guid]::NewGuid().ToString('N').Substring(0, 12)
$IsoRoot = Join-Path $env:LOCALAPPDATA ("spmusic-drag-500mb\$RunId")
New-Item -ItemType Directory -Force -Path $IsoRoot | Out-Null
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

# Refuse if any other SpMusic instance is running
[void](Assert-NoForeignSpmusic -OwnedRoots @((Split-Path -Parent $Exe)))

# Seed config, data, and cache
$cfgDir = Join-Path $IsoRoot 'config'
$dataDir = Join-Path $IsoRoot 'data'
$cacheDir = Join-Path $IsoRoot 'cache'
$webviewDir = Join-Path $IsoRoot 'webview'
Copy-Item -LiteralPath (Join-Path $SeedSource 'config') -Destination $cfgDir -Recurse -Force
Copy-Item -LiteralPath (Join-Path $SeedSource 'data') -Destination $dataDir -Recurse -Force
New-Item -ItemType Directory -Force -Path $webviewDir | Out-Null

if ($CacheSeed -eq 'warm') {
  Copy-Item -LiteralPath (Join-Path $SeedSource 'cache') -Destination $cacheDir -Recurse -Force
} elseif ($CacheSeed -eq 'local-thumbnails') {
  # Opt-in snapshot. Keep originals and the user's WebView profile out of the run.
  $sourceAudio = Join-Path $env:LOCALAPPDATA 'SpMusic\SpMusic\cache\audio'
  $targetAudio = Join-Path $cacheDir 'audio'
  $targetThumbs = Join-Path $targetAudio 'thumbnails'
  New-Item -ItemType Directory -Force -Path $targetThumbs, (Join-Path $targetAudio 'covers') | Out-Null
  $files = @(Get-ChildItem -LiteralPath (Join-Path $sourceAudio 'thumbnails') -Filter '*-256-t4-j1.jpg' -File)
  if (!$files.Count) { throw 'No local t4 playlist thumbnails to copy. Use -CacheSeed cold.' }
  foreach ($file in $files) { Copy-Item -LiteralPath $file.FullName -Destination $targetThumbs }
  Copy-Item -LiteralPath (Join-Path $sourceAudio 'thumbnail-index-v1') -Destination $targetAudio -Recurse
} else {
  New-Item -ItemType Directory -Force -Path (Join-Path $cacheDir 'audio\thumbnails') | Out-Null
  New-Item -ItemType Directory -Force -Path (Join-Path $cacheDir 'audio\covers') | Out-Null
}

# Toggle mode strictly per webview_memory_mode.rs contract
$marker = Join-Path $cfgDir 'webview-normal-memory'
if ($Mode -eq 'normal') {
  New-Item -ItemType File -Path $marker -Force | Out-Null
} else {
  if (Test-Path -LiteralPath $marker) { Remove-Item -LiteralPath $marker -Force }
}

# Clean inherited host flags and configure isolated environment
$env:THUMB_UI_ROOT = $IsoRoot
$env:WEBVIEW2_USER_DATA_FOLDER = $webviewDir
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-port=$Port --remote-debugging-address=127.0.0.1"
$env:RUST_LOG = 'off'

if (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue) {
  throw "Port $Port is already listening"
}

$exeSha = (Get-FileHash -LiteralPath $Exe -Algorithm SHA256).Hash
$spawnedAt = (Get-Date).ToUniversalTime()
$process = Start-Process -FilePath $Exe -PassThru -WorkingDirectory (Split-Path -Parent $Exe)
$rootPid = $process.Id

try {
# Wait for CDP
$deadline = (Get-Date).AddSeconds($ReadyTimeoutSeconds)
$version = $null
while ((Get-Date) -lt $deadline) {
  if ($process.HasExited) { throw "App exited prematurely with code $($process.ExitCode)" }
  try {
    $version = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/json/version" -TimeoutSec 2 -ErrorAction Stop
    if ($version) { break }
  } catch { Start-Sleep -Milliseconds 150 }
}
if (-not $version) { throw "CDP did not become ready within $ReadyTimeoutSeconds s" }

# The debugging endpoint can be ready while WebView2 still shows about:blank.
do {
  if ($process.HasExited) { throw "App exited during navigation ($($process.ExitCode))" }
  $targets = @(Invoke-RestMethod -Uri "http://127.0.0.1:$Port/json/list" -TimeoutSec 5)
  $appTarget = @($targets | Where-Object { $_.type -eq 'page' -and $_.url -like 'http://tauri.localhost/*' })
  if ($appTarget.Count -gt 0) { break }
  Start-Sleep -Milliseconds 150
} while ((Get-Date) -lt $deadline)
if ($appTarget.Count -ne 1) {
  throw ("Expected 1 tauri.localhost page target, got $($appTarget.Count): " + (($targets | ForEach-Object { $_.url }) -join '; '))
}

# Inspect owned WebView2 children & command lines (match both parent-chain AND unique isolated userDataDir)
Start-Sleep -Milliseconds 700
$allProcs = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue
$byId = @{}
foreach ($p in $allProcs) { $byId[[int]$p.ProcessId] = $p }
$wvChildren = @()
foreach ($p in $allProcs) {
  if ($p.Name -ne 'msedgewebview2.exe') { continue }
  if ($p.CreationDate -lt $byId[$rootPid].CreationDate) { continue }
  $cur = $p
  $owned = $false
  for ($d = 0; $d -lt 16; $d++) {
    $ppid = [int]$cur.ParentId
    if ($ppid -eq $rootPid) { $owned = $true; break }
    if ($ppid -eq [int]$cur.ProcessId -or -not $byId.ContainsKey($ppid)) { break }
    if ($byId[$ppid].CreationDate -gt $cur.CreationDate) { break }
    $cur = $byId[$ppid]
  }
  if (-not $owned -and $p.CommandLine -and $p.CommandLine.IndexOf($webviewDir, [System.StringComparison]::OrdinalIgnoreCase) -ge 0) {
    $owned = $true
  }
  if ($owned) {
    $role = if ($p.CommandLine -match '--type=renderer') { 'renderer' }
      elseif ($p.CommandLine -match '--type=gpu-process') { 'gpu' }
      elseif ($p.CommandLine -match '--type=utility') { 'utility' }
      elseif ($p.CommandLine -match '--type=crashpad-handler') { 'crashpad' }
      else { 'browser' }
    $wvChildren += [pscustomobject]@{ pid = [int]$p.ProcessId; parentPid = [int]$p.ParentId; role = $role; commandLine = $p.CommandLine }
  }
}

$browserProc = $wvChildren | Where-Object { $_.role -eq 'browser' } | Select-Object -First 1
if (-not $browserProc) {
  $debugList = ($allProcs | Where-Object { $_.Name -eq 'msedgewebview2.exe' } | ForEach-Object { "pid=$($_.ProcessId) ppid=$($_.ParentId) cmd=$($_.CommandLine)" }) -join ' | '
  throw "No owned WebView2 browser child process found (rootPid=$rootPid, webviewDir=$webviewDir). Seen: $debugList"
}
$hasLowEndFlag = ($browserProc.commandLine -match '--enable-low-end-device-mode')
if ($Mode -eq 'normal' -and $hasLowEndFlag) {
  throw "Mode mismatch: requested normal, but WebView2 browser has --enable-low-end-device-mode: $($browserProc.commandLine)"
}
if ($Mode -eq 'low' -and -not $hasLowEndFlag) {
  throw "Mode mismatch: requested low, but WebView2 browser lacks --enable-low-end-device-mode: $($browserProc.commandLine)"
}
if ($browserProc.commandLine -notlike "*$webviewDir*") {
  throw "WebView2 user-data-dir mismatch: $($browserProc.commandLine)"
}

# Maximize & bring window to foreground
if (-not ('Drag500Window' -as [type])) {
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class Drag500Window {
    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
    [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr hWnd, out RECT rect);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
    public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);
    [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc callback, IntPtr lParam);
    public static IntPtr FindMainWindow(uint targetPid) {
        IntPtr best = IntPtr.Zero;
        long bestArea = 0;
        EnumWindows(delegate(IntPtr handle, IntPtr lParam) {
            uint pid;
            GetWindowThreadProcessId(handle, out pid);
            if (pid != targetPid || !IsWindowVisible(handle)) return true;
            RECT rect;
            if (!GetWindowRect(handle, out rect)) return true;
            int w = rect.Right - rect.Left, h = rect.Bottom - rect.Top;
            if (w > 400 && h > 300 && (long)w * h > bestArea) { best = handle; bestArea = (long)w * h; }
            return true;
        }, IntPtr.Zero);
        return best;
    }
}
'@
}
$hwnd = [IntPtr]::Zero
for ($i = 0; $i -lt 40 -and $hwnd -eq [IntPtr]::Zero; $i++) {
  $hwnd = [Drag500Window]::FindMainWindow([uint32]$rootPid)
  if ($hwnd -eq [IntPtr]::Zero) { Start-Sleep -Milliseconds 200 }
}
if ($hwnd -eq [IntPtr]::Zero) { throw "No visible top-level window found for pid $rootPid" }
[void][Drag500Window]::ShowWindow($hwnd, 3) # SW_MAXIMIZE
[void][Drag500Window]::SetForegroundWindow($hwnd)
Start-Sleep -Milliseconds 800
$wr = New-Object Drag500Window+RECT
$cr = New-Object Drag500Window+RECT
[void][Drag500Window]::GetWindowRect($hwnd, [ref]$wr)
[void][Drag500Window]::GetClientRect($hwnd, [ref]$cr)

$displayCtrl = Get-CimInstance Win32_VideoController -ErrorAction SilentlyContinue |
  Where-Object { $_.CurrentHorizontalResolution -eq 2560 -and $_.CurrentVerticalResolution -eq 1440 } |
  Select-Object -First 1
if (-not $displayCtrl) {
  $displayCtrl = Get-CimInstance Win32_VideoController -ErrorAction SilentlyContinue |
    Where-Object { $_.CurrentHorizontalResolution -gt 0 } |
    Select-Object -First 1
}

$launchInfo = [ordered]@{
  mode = $Mode
  cacheSeed = $CacheSeed
  exe = $Exe
  exeSha256 = $exeSha
  toolVersion = $ToolVersion
  repeatIndex = $RepeatIndex
  runIdentityKey = $RunIdentityKey
  runParams = [ordered]@{
    trajectory = $Trajectory
    probe = $Probe
    preDragMs = $PreDragMs
    postIdleMs = $PostIdleMs
    laps = $Laps
    warmup = $Warmup
    cacheSeed = $CacheSeed
  }
  rootPid = $rootPid
  spawnedAtUtc = $spawnedAt.ToString('o')
  port = $Port
  isoRoot = $IsoRoot
  outDir = $OutDir
  normalMarkerExists = (Test-Path -LiteralPath $marker)
  hasLowEndBrowserFlag = $hasLowEndFlag
  display = [ordered]@{
    adapter = $displayCtrl.Name
    resolution = "$($displayCtrl.CurrentHorizontalResolution)x$($displayCtrl.CurrentVerticalResolution)"
    refreshRateHz = [int]$displayCtrl.CurrentRefreshRate
  }
  webview2 = [ordered]@{
    browser = $version.Browser
    protocolVersion = $version.'Protocol-Version'
    userDataDir = $webviewDir
    children = $wvChildren
  }
  window = [ordered]@{
    windowSize = "$($wr.Right - $wr.Left)x$($wr.Bottom - $wr.Top)"
    clientSize = "$($cr.Right)x$($cr.Bottom)"
  }
  targetUrl = $appTarget[0].url
}
[System.IO.File]::WriteAllText((Join-Path $OutDir 'launch.json'), ($launchInfo | ConvertTo-Json -Depth 6), [System.Text.UTF8Encoding]::new($false))
$launchInfo | ConvertTo-Json -Depth 6 -Compress
} catch {
  if ($rootPid) {
    Stop-Process -Id $rootPid -Force -ErrorAction SilentlyContinue
  }
  if ($IsoRoot -and (Test-Path -LiteralPath $IsoRoot)) {
    Start-Sleep -Milliseconds 300
    Remove-Item -LiteralPath $IsoRoot -Recurse -Force -ErrorAction SilentlyContinue
  }
  throw
}
