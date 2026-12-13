<#
  Interleaved A/B runner for OPT-0018 Round 2 Phase P1.
  Stores runs under .local-handoff/opt-0018-demand/drag-500mb/round2/<BatchTag>/<arm>/<mode>/<cacheSeed>/<trajectory>/run-<N>/
  Never skips unless summary.valid.overall == true AND runIdentityKey matches.
#>
param(
  [Parameter(Mandatory = $true)][string]$ExeA,
  [Parameter(Mandatory = $true)][string]$ExeB,
  [Parameter(Mandatory = $true)][string]$BatchTag,
  [Parameter(Mandatory = $true)][ValidateSet('normal', 'low')][string]$Mode,
  [ValidateSet('warm', 'cold')][string]$CacheSeed = 'warm',
  [string]$Trajectories = 'R1,R2-40,R2-20,R3',
  [ValidateSet('AB', 'BA')][string]$Order = 'AB',
  [int]$RepeatIndex = 1,
  [int]$PreDragMs = 15000,
  [int]$PostIdleMs = 60000,
  [int]$Laps = 10,
  [int]$Warmup = 2,
  [string]$ToolVersion = 'round2-v2',
  [int]$PortBase = 9971
)
$ErrorActionPreference = 'Stop'

$ExeA = (Resolve-Path -LiteralPath $ExeA).Path
$ExeB = (Resolve-Path -LiteralPath $ExeB).Path
$ShaA = (Get-FileHash -LiteralPath $ExeA -Algorithm SHA256).Hash.ToLowerInvariant()
$ShaB = (Get-FileHash -LiteralPath $ExeB -Algorithm SHA256).Hash.ToLowerInvariant()

$RepoRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$BatchRoot = Join-Path $RepoRoot ".local-handoff\opt-0018-demand\drag-500mb\round2\$BatchTag"
New-Item -ItemType Directory -Force -Path $BatchRoot | Out-Null

$ToolMetaUrl = ([System.Uri](Join-Path $PSScriptRoot 'tool-meta.mjs')).AbsoluteUri
$RunSingle = Join-Path $PSScriptRoot 'run-single.ps1'

function Get-Key {
  param([string]$Sha, [string]$Traj)
  $k = (& node -e "import('$ToolMetaUrl').then(m => console.log(m.computeRunIdentityKey({ exeSha256: '$Sha', toolVersion: '$ToolVersion', mode: '$Mode', cacheSeed: '$CacheSeed', trajectory: '$Traj', preDragMs: $PreDragMs, postIdleMs: $PostIdleMs, laps: $Laps, warmup: $Warmup, repeatIndex: $RepeatIndex })))").Trim()
  if ($LASTEXITCODE -ne 0 -or -not $k) { throw "Failed to compute identity key" }
  return $k
}

$trajList = @($Trajectories -split ',' | ForEach-Object { $_.Trim() } | Where-Object { $_ })
$arms = if ($Order -eq 'AB') { @('A', 'B') } else { @('B', 'A') }
$schedule = @()
foreach ($traj in $trajList) {
  foreach ($arm in $arms) {
    $exe = if ($arm -eq 'A') { $ExeA } else { $ExeB }
    $sha = if ($arm -eq 'A') { $ShaA } else { $ShaB }
    $schedule += @{ arm = $arm; exe = $exe; sha = $sha; traj = $traj }
  }
}

$runsLog = [System.Collections.Generic.List[object]]::new()
for ($idx = 0; $idx -lt $schedule.Count; $idx++) {
  $item = $schedule[$idx]
  $arm = $item.arm
  $exe = $item.exe
  $sha = $item.sha
  $traj = $item.traj
  $port = $PortBase + ($idx % 30)
  $expectedKey = Get-Key -Sha $sha -Traj $traj

  $trajDir = Join-Path $BatchRoot "$arm\$Mode\$CacheSeed\$traj"
  New-Item -ItemType Directory -Force -Path $trajDir | Out-Null
  $outDir = Join-Path $trajDir "run-$RepeatIndex"
  $sumFile = Join-Path $outDir 'summary.json'

  $shouldSkip = $false
  if (Test-Path -LiteralPath $sumFile) {
    try {
      $prevSum = Get-Content -LiteralPath $sumFile -Raw | ConvertFrom-Json
      $inputValid = ($prevSum.valid.toolInputValid -eq $true) -or ($prevSum.valid.overall -eq $true)
      if ($prevSum.runIdentityKey -eq $expectedKey -and $inputValid) {
        $shouldSkip = $true
      }
    } catch { }
  }

  if ($shouldSkip) {
    Write-Host "SKIP (verified identical): $arm/$Mode/$CacheSeed/$traj/run-$RepeatIndex"
    $runsLog.Add([ordered]@{ arm = $arm; mode = $Mode; cacheSeed = $CacheSeed; trajectory = $traj; repeatIndex = $RepeatIndex; outDir = $outDir; runIdentityKey = $expectedKey; status = 'reused'; exitCode = 0 })
    continue
  }

  if (Test-Path -LiteralPath $outDir) {
    $stamp = (Get-Date).ToString('yyyyMMdd-HHmmss-fff')
    Move-Item -LiteralPath $outDir -Destination (Join-Path $trajDir "run-$RepeatIndex-invalid-$stamp")
  }

  Write-Host "=== AB [$($idx + 1)/$($schedule.Count)] $BatchTag ($Order) : arm=$arm | $Mode / $CacheSeed / $traj / run-$RepeatIndex ==="
  & powershell.exe -NoProfile -File $RunSingle `
    -Exe $exe -Mode $Mode -CacheSeed $CacheSeed -Trajectory $traj -OutDir $outDir `
    -Port $port -Probe light -PreDragMs $PreDragMs -PostIdleMs $PostIdleMs `
    -Laps $Laps -Warmup $Warmup -ToolVersion $ToolVersion -RepeatIndex $RepeatIndex -RunIdentityKey $expectedKey
  $runExit = $LASTEXITCODE
  $runsLog.Add([ordered]@{ arm = $arm; mode = $Mode; cacheSeed = $CacheSeed; trajectory = $traj; repeatIndex = $RepeatIndex; outDir = $outDir; runIdentityKey = $expectedKey; status = 'executed'; exitCode = $runExit })
}

$manPath = Join-Path $BatchRoot ("ab-manifest-$Mode-$CacheSeed-$Order-r$RepeatIndex.json")
$manifest = [ordered]@{
  batchTag = $BatchTag
  mode = $Mode
  cacheSeed = $CacheSeed
  order = $Order
  repeatIndex = $RepeatIndex
  exeA = $ExeA
  shaA = $ShaA
  exeB = $ExeB
  shaB = $ShaB
  toolVersion = $ToolVersion
  runs = $runsLog
}
[System.IO.File]::WriteAllText($manPath, ($manifest | ConvertTo-Json -Depth 6), [System.Text.UTF8Encoding]::new($false))

& node -e "
const fs = require('fs');
const path = require('path');
const man = JSON.parse(fs.readFileSync(process.argv[1], 'utf8'));
let toolInvalid = 0, productLagRuns = 0, validRuns = 0;
const details = [];
for (const r of man.runs) {
  const sp = path.join(r.outDir, 'summary.json');
  if (!fs.existsSync(sp)) { toolInvalid++; details.push({ arm: r.arm, traj: r.trajectory, valid: false, toolInputValid: false, reasons: ['missing summary.json'] }); continue; }
  const s = JSON.parse(fs.readFileSync(sp, 'utf8'));
  const tValid = s.valid?.toolInputValid ?? Boolean(s.valid?.overall);
  if (tValid) {
    validRuns++;
    if (!s.valid?.overall) productLagRuns++;
  } else {
    toolInvalid++;
  }
  details.push({
    arm: r.arm, traj: r.trajectory, valid: Boolean(s.valid?.overall), toolInputValid: tValid,
    productLagDetected: Boolean(s.valid?.productLagDetected), overHalfRowCount: s.valid?.overHalfRowCount ?? null,
    peakMB: s.memoryMB?.peakGroupMB, rendererMB: s.memoryMB?.peakRolesMB?.renderer,
    p95: s.frames?.move?.p95Ms, over50Pct: s.frames?.move?.over50Pct,
    maxErrRows: s.valid?.maxEndpointErrorRows, covSec: s.valid?.coverageActualSec,
    reasons: s.valid?.invalidReasons || [],
  });
}
console.log(JSON.stringify({ mode: man.mode, cacheSeed: man.cacheSeed, order: man.order, validRuns, productLagRuns, toolInvalid, details }, null, 2));
if (toolInvalid > 0) process.exit(2);
" $manPath
exit $LASTEXITCODE
