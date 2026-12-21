<#
  Executes one full isolated run of drag-memory-500mb:
    launch-and-verify.ps1 -> sample-50ms.ps1 (background) -> drive-trajectories.mjs -> teardown -> analyze-run.mjs
#>
param(
  [Parameter(Mandatory = $true)][string]$Exe,
  [Parameter(Mandatory = $true)][ValidateSet('normal', 'low')][string]$Mode,
  [Parameter(Mandatory = $true)][ValidateSet('R1', 'R2-40', 'R2-20', 'R3', 'R4', 'R5', 'R5-browse', 'R6', 'R6-browse')][string]$Trajectory,
  [Parameter(Mandatory = $true)][string]$OutDir,
  [ValidateSet('warm', 'cold', 'local-thumbnails')][string]$CacheSeed = 'warm',
  [ValidateSet('light', 'diag')][string]$Probe = 'light',
  [int]$Port = 9891,
  [int]$PreDragMs = 15000,
  [int]$PostIdleMs = 60000,
  [int]$Laps = 10,
  [int]$Warmup = 2,
  [string]$ToolVersion = 'round2-v2',
  [int]$RepeatIndex = 1,
  [string]$RunIdentityKey = '',
  [switch]$ChromeTrace,
  [switch]$ShiftTargets,
  [switch]$SampleCpu,
  [switch]$MemoryInfra,
  [switch]$LeaveList,
  [switch]$PlayerFramesOnly,
  [switch]$KeepIsoRoot
)
$ErrorActionPreference = 'Stop'
if ($ShiftTargets -and ($Trajectory -notin 'R6','R6-browse' -or $Laps -lt 1 -or $Laps -gt 20 -or $PlayerFramesOnly)) {
  throw 'ShiftTargets requires 1..20 R6 or R6-browse laps'
}
if ($ShiftTargets) { $ToolVersion += '-shift' }
if ($SampleCpu) { $ToolVersion += '-cpu' }
if ($MemoryInfra) { $ToolVersion += '-memory-infra' }
if ($PlayerFramesOnly -and $Trajectory -ne 'R6') { throw 'PlayerFramesOnly requires R6 playback' }
. (Join-Path $PSScriptRoot 'process-guard.ps1')

$OutDir = [System.IO.Path]::GetFullPath($OutDir)
if (Test-Path -LiteralPath $OutDir) { throw "OutDir already exists: $OutDir" }
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

if (-not $RunIdentityKey) {
  $exeHash = (Get-FileHash -LiteralPath (Resolve-Path -LiteralPath $Exe).Path -Algorithm SHA256).Hash.ToLowerInvariant()
  $idUrl = ([System.Uri](Join-Path $PSScriptRoot 'tool-meta.mjs')).AbsoluteUri
  $RunIdentityKey = (& node -e "import('$idUrl').then(m => console.log(m.computeRunIdentityKey({ exeSha256: '$exeHash', toolVersion: '$ToolVersion', mode: '$Mode', cacheSeed: '$CacheSeed', trajectory: '$Trajectory', preDragMs: $PreDragMs, postIdleMs: $PostIdleMs, laps: $Laps, warmup: $Warmup, repeatIndex: $RepeatIndex })))").Trim()
  if ($LASTEXITCODE -ne 0 -or -not $RunIdentityKey) { throw 'Failed to compute RunIdentityKey' }
}

$launch = $null
$samplerProc = $null
$driveExit = 1
$stopFile = Join-Path $OutDir 'sampler.stop'
$memCsv = Join-Path $OutDir 'memory.csv'

try {
  Write-Host "[1/4] Launching isolated ($Mode, $CacheSeed, $Trajectory, probe=$Probe) ..."
  $launchJson = & (Join-Path $PSScriptRoot 'launch-and-verify.ps1') `
    -Exe $Exe -Mode $Mode -CacheSeed $CacheSeed -OutDir $OutDir -Port $Port `
    -ToolVersion $ToolVersion -RepeatIndex $RepeatIndex -RunIdentityKey $RunIdentityKey `
    -Trajectory $Trajectory -Probe $Probe -PreDragMs $PreDragMs -PostIdleMs $PostIdleMs -Laps $Laps -Warmup $Warmup
  $launch = ($launchJson | Select-Object -Last 1) | ConvertFrom-Json
  Write-Host ("      pid={0} mode={1} lowEndFlag={2} client={3}" -f $launch.rootPid, $launch.mode, $launch.hasLowEndBrowserFlag, $launch.window.clientSize)

  Write-Host "[2/4] Starting 50 ms external per-PID sampler ..."
  $seedPidList = @($launch.webview2.children | ForEach-Object { [string]$_.pid })
  $samplerArgs = @(
    '-NoProfile', '-File', (Join-Path $PSScriptRoot 'sample-50ms.ps1'),
    '-RootPid', [string]$launch.rootPid,
    '-OutCsv', $memCsv,
    '-IntervalMs', '50',
    '-DurationSeconds', '900',
    '-StopFile', $stopFile
  )
  if ($SampleCpu) { $samplerArgs += '-SampleCpu' }
  if ($seedPidList.Count -gt 0) {
    $samplerArgs += '-SeedPids'
    $samplerArgs += ($seedPidList -join ',')
  }
  $samplerErr = Join-Path $OutDir 'sampler.err.log'
  $samplerProc = Start-Process -FilePath 'powershell.exe' -PassThru -WindowStyle Hidden -RedirectStandardError $samplerErr -ArgumentList $samplerArgs
  $ticksCsv = [System.IO.Path]::ChangeExtension($memCsv, '.ticks.csv')
  $deadline = (Get-Date).AddSeconds(20)
  while ((Get-Date) -lt $deadline -and -not (Test-Path -LiteralPath $ticksCsv)) { Start-Sleep -Milliseconds 150 }
  if (-not (Test-Path -LiteralPath $ticksCsv)) { throw '50 ms sampler failed to start within 20 s' }

  Write-Host "[3/4] Running trajectory driver ..."
  $driveArgs = @(
    (Join-Path $PSScriptRoot 'drive-trajectories.mjs'),
    '--port', [string]$Port,
    '--out', $OutDir,
    '--mode', $Mode,
    '--trajectory', $Trajectory,
    '--probe', $Probe,
    '--pre-drag-ms', [string]$PreDragMs,
    '--post-idle-ms', [string]$PostIdleMs,
    '--laps', [string]$Laps,
    '--warmup', [string]$Warmup,
    '--tool-version', $ToolVersion,
    '--repeat-index', [string]$RepeatIndex,
    '--run-identity-key', $RunIdentityKey
  )
  if ($ChromeTrace) { $driveArgs += '--chrome-trace' }
  if ($ShiftTargets) { $driveArgs += '--shift-targets' }
  if ($MemoryInfra) { $driveArgs += '--memory-infra' }
  if ($LeaveList) { $driveArgs += '--leave-list' }
  if ($PlayerFramesOnly) { $driveArgs += '--player-frames-only' }

  & node @driveArgs
  $driveExit = $LASTEXITCODE
  Write-Host "      driver exit=$driveExit"
} finally {
  Set-Content -LiteralPath $stopFile -Value 'stop' -ErrorAction SilentlyContinue
  if ($samplerProc -and -not $samplerProc.HasExited) {
    [void]$samplerProc.WaitForExit(15000)
    if (-not $samplerProc.HasExited) { try { $samplerProc.Kill() } catch { } }
  }
  if ($launch) {
    # ConvertFrom-Json can already return a UTC DateTime in PowerShell 7.
    $spawned = ([datetime]$launch.spawnedAtUtc).ToUniversalTime()
    $disp = Stop-OwnedProcess -ProcessId $launch.rootPid -ExpectedPathPrefix (Split-Path -Parent $launch.exe) -ExpectedStartUtc $spawned
    Write-Host "      stopped owned pid=$($launch.rootPid): $disp"
    if (-not $KeepIsoRoot -and $launch.isoRoot -and (Test-Path -LiteralPath $launch.isoRoot)) {
      Start-Sleep -Milliseconds 400
      Remove-Item -LiteralPath $launch.isoRoot -Recurse -Force -ErrorAction SilentlyContinue
    }
  }
}

if ($PlayerFramesOnly) { exit $driveExit }
Write-Host "[4/4] Analyzing run ..."
& node (Join-Path $PSScriptRoot 'analyze-run.mjs') --dir $OutDir
$analyzeExit = $LASTEXITCODE
if ($driveExit -ne 0) { exit $driveExit }
if ($analyzeExit -ne 0) { exit $analyzeExit }
