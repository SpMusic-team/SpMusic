# ---------------------------------------------------------------------------
# Process guard for drag-memory-500mb.
# Only inspects SpMusic / spmusic_bench processes and stops strictly by PID +
# executable path prefix + start time. Never kills by image name.
# ---------------------------------------------------------------------------
function Get-SpmusicProcesses {
  Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |
    Where-Object {
      $_.Name -in @('app.exe', 'spmusic.exe', 'SpMusic.exe', 'spmusic_bench.exe', 'spmusic_diag.exe', 'spmusic_p1.exe', 'spmusic_p2.exe') -or
      ($_.ExecutablePath -and $_.ExecutablePath -match 'SpMusic')
    } |
    ForEach-Object {
      [pscustomobject]@{
        Pid        = [int]$_.ProcessId
        Name       = $_.Name
        Path       = $_.ExecutablePath
        StartedUtc = try { $_.CreationDate.ToUniversalTime() } catch { $null }
      }
    }
}

function Assert-NoForeignSpmusic {
  param(
    [Parameter(Mandatory = $true)][AllowEmptyCollection()][string[]]$OwnedRoots,
    [int[]]$AllowPids = @()
  )
  $found = @(Get-SpmusicProcesses)
  if ($found.Count -eq 0) { return @() }
  $foreign = @($found | Where-Object {
    if ($AllowPids -contains $_.Pid) { return $false }
    $path = $_.Path
    if (-not $path) { return $true }
    -not ($OwnedRoots | Where-Object { $path.StartsWith($_, 'OrdinalIgnoreCase') })
  })
  if ($foreign.Count -gt 0) {
    $list = ($foreign | ForEach-Object { "pid=$($_.Pid) $($_.Name) $($_.Path)" }) -join '; '
    throw ("存在非本轮管理的 SpMusic 进程，已中止测量以避免干扰： " + $list)
  }
  return @()
}

function Stop-OwnedProcess {
  param(
    [Parameter(Mandatory = $true)][int]$ProcessId,
    [Parameter(Mandatory = $true)][string]$ExpectedPathPrefix,
    [Parameter(Mandatory = $true)][datetime]$ExpectedStartUtc
  )
  $proc = Get-CimInstance Win32_Process -Filter "ProcessId = $ProcessId" -ErrorAction SilentlyContinue
  if ($null -eq $proc) { return 'already-exited' }
  if (-not $proc.ExecutablePath -or -not $proc.ExecutablePath.StartsWith($ExpectedPathPrefix, 'OrdinalIgnoreCase')) {
    throw "refusing to stop pid=$ProcessId : executable path '$($proc.ExecutablePath)' not inside '$ExpectedPathPrefix'"
  }
  $started = try { $proc.CreationDate.ToUniversalTime() } catch { $null }
  if ($null -eq $started -or [math]::Abs(($started - $ExpectedStartUtc).TotalSeconds) -gt 10) {
    throw "refusing to stop pid=$ProcessId : creation time mismatch"
  }
  Stop-Process -Id $ProcessId -Force -ErrorAction SilentlyContinue
  return 'stopped'
}
