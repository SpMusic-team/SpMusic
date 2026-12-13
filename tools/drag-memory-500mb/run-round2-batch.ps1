<#
  Identity-aware batch runner for OPT-0018 Round 2.
  Stores results under .local-handoff/opt-0018-demand/drag-500mb/round2/<PkgTag>/<mode>/<cacheSeed>/<trajectory>/run-<N>/
  Never skips runs whose exeSha256 / toolVersion / params changed or whose valid.overall != true.
  Archives invalid prior dirs instead of overwriting, and emits batch-manifest.json + batch-summary.json.
#>
param(
  [Parameter(Mandatory = $true)][string]$Exe,
  [Parameter(Mandatory = $true)][string]$PkgTag,
  [ValidateSet('p0-calibration', 'p1-screen', 'formal-40', 'custom')][string]$Preset = 'p0-calibration',
  [string]$RunsJson = '',
  [ValidateSet('warm', 'cold')][string]$CacheSeed = 'warm',
  [int]$PreDragMs = 15000,
  [int]$PostIdleMs = 60000,
  [int]$Laps = 10,
  [int]$Warmup = 2,
  [string]$ToolVersion = 'round2-v2',
  [int]$PortBase = 9961
)
$ErrorActionPreference = 'Stop'

$Exe = (Resolve-Path -LiteralPath $Exe).Path
$RepoRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$Round2Root = Join-Path $RepoRoot ".local-handoff\opt-0018-demand\drag-500mb\round2\$PkgTag"
New-Item -ItemType Directory -Force -Path $Round2Root | Out-Null

$exeSha256 = (Get-FileHash -LiteralPath $Exe -Algorithm SHA256).Hash.ToLowerInvariant()
$toolMetaUrl = ([System.Uri](Join-Path $PSScriptRoot 'tool-meta.mjs')).AbsoluteUri
$RunSingle = Join-Path $PSScriptRoot 'run-single.ps1'

function Get-RunIdentityKey {
  param([string]$Mode, [string]$Seed, [string]$Trajectory, [int]$RepeatIndex)
  $k = (& node -e "import('$toolMetaUrl').then(m => console.log(m.computeRunIdentityKey({ exeSha256: '$exeSha256', toolVersion: '$ToolVersion', mode: '$Mode', cacheSeed: '$Seed', trajectory: '$Trajectory', preDragMs: $PreDragMs, postIdleMs: $PostIdleMs, laps: $Laps, warmup: $Warmup, repeatIndex: $RepeatIndex })))").Trim()
  if ($LASTEXITCODE -ne 0 -or -not $k) { throw "Failed to compute identity key" }
  return $k
}

$schedule = @()
if ($Preset -eq 'p0-calibration') {
  $schedule = @(
    @{ mode = 'normal'; cacheSeed = $CacheSeed; trajectory = 'R2-40'; repeatIndex = 1 },
    @{ mode = 'low';    cacheSeed = $CacheSeed; trajectory = 'R2-40'; repeatIndex = 1 },
    @{ mode = 'low';    cacheSeed = $CacheSeed; trajectory = 'R2-20'; repeatIndex = 1 },
    @{ mode = 'normal'; cacheSeed = $CacheSeed; trajectory = 'R2-20'; repeatIndex = 1 },
    @{ mode = 'normal'; cacheSeed = $CacheSeed; trajectory = 'R3';    repeatIndex = 1 },
    @{ mode = 'low';    cacheSeed = $CacheSeed; trajectory = 'R3';    repeatIndex = 1 }
  )
} elseif ($Preset -eq 'p1-screen') {
  $schedule = @(
    @{ mode = 'normal'; cacheSeed = $CacheSeed; trajectory = 'R1';    repeatIndex = 1 },
    @{ mode = 'low';    cacheSeed = $CacheSeed; trajectory = 'R1';    repeatIndex = 1 },
    @{ mode = 'low';    cacheSeed = $CacheSeed; trajectory = 'R2-40'; repeatIndex = 1 },
    @{ mode = 'normal'; cacheSeed = $CacheSeed; trajectory = 'R2-40'; repeatIndex = 1 },
    @{ mode = 'normal'; cacheSeed = $CacheSeed; trajectory = 'R2-20'; repeatIndex = 1 },
    @{ mode = 'low';    cacheSeed = $CacheSeed; trajectory = 'R2-20'; repeatIndex = 1 },
    @{ mode = 'low';    cacheSeed = $CacheSeed; trajectory = 'R3';    repeatIndex = 1 },
    @{ mode = 'normal'; cacheSeed = $CacheSeed; trajectory = 'R3';    repeatIndex = 1 }
  )
} elseif ($Preset -eq 'formal-40') {
  # 40 runs total: 20 per mode (R1: 4W+4C, R2-40: 2W+2C, R2-20: 2W+2C, R3: 2W+2C), interleaved
  for ($r = 1; $r -le 4; $r++) {
    $schedule += @{ mode = 'normal'; cacheSeed = 'warm'; trajectory = 'R1'; repeatIndex = $r }
    $schedule += @{ mode = 'low';    cacheSeed = 'warm'; trajectory = 'R1'; repeatIndex = $r }
    $schedule += @{ mode = 'low';    cacheSeed = 'cold'; trajectory = 'R1'; repeatIndex = $r }
    $schedule += @{ mode = 'normal'; cacheSeed = 'cold'; trajectory = 'R1'; repeatIndex = $r }
  }
  foreach ($traj in @('R2-40', 'R2-20', 'R3')) {
    for ($r = 1; $r -le 2; $r++) {
      $schedule += @{ mode = 'low';    cacheSeed = 'warm'; trajectory = $traj; repeatIndex = $r }
      $schedule += @{ mode = 'normal'; cacheSeed = 'warm'; trajectory = $traj; repeatIndex = $r }
      $schedule += @{ mode = 'normal'; cacheSeed = 'cold'; trajectory = $traj; repeatIndex = $r }
      $schedule += @{ mode = 'low';    cacheSeed = 'cold'; trajectory = $traj; repeatIndex = $r }
    }
  }
} elseif ($Preset -eq 'custom') {
  if (-not $RunsJson) { throw 'RunsJson is required when Preset=custom' }
  $parsed = Get-Content -LiteralPath $RunsJson -Raw | ConvertFrom-Json
  foreach ($item in $parsed) {
    $schedule += @{
      mode = [string]$item.mode
      cacheSeed = [string]$item.cacheSeed
      trajectory = [string]$item.trajectory
      repeatIndex = [int]$item.repeatIndex
    }
  }
}

$manifestPath = Join-Path $Round2Root 'batch-manifest.json'
$existingLineage = @()
if (Test-Path -LiteralPath $manifestPath) {
  try {
    $oldMan = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
    if ($oldMan.invalidArchives) { $existingLineage = @($oldMan.invalidArchives) }
  } catch { }
}
$invalidArchives = [System.Collections.Generic.List[object]]::new()
foreach ($a in $existingLineage) { $invalidArchives.Add($a) }

$runsLog = [System.Collections.Generic.List[object]]::new()
for ($idx = 0; $idx -lt $schedule.Count; $idx++) {
  $item = $schedule[$idx]
  $mode = $item.mode
  $seed = $item.cacheSeed
  $traj = $item.trajectory
  $rep = [int]$item.repeatIndex
  $port = $PortBase + ($idx % 30)
  $expectedKey = Get-RunIdentityKey -Mode $mode -Seed $seed -Trajectory $traj -RepeatIndex $rep

  $trajDir = Join-Path $Round2Root "$mode\$seed\$traj"
  New-Item -ItemType Directory -Force -Path $trajDir | Out-Null
  $outDir = Join-Path $trajDir "run-$rep"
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
    Write-Host "SKIP (verified identical): $mode/$seed/$traj/run-$rep"
    $runsLog.Add([ordered]@{ mode = $mode; cacheSeed = $seed; trajectory = $traj; repeatIndex = $rep; outDir = $outDir; runIdentityKey = $expectedKey; status = 'reused'; exitCode = 0 })
    continue
  }

  if (Test-Path -LiteralPath $outDir) {
    $stamp = (Get-Date).ToString('yyyyMMdd-HHmmss-fff')
    $archiveName = "run-$rep-invalid-$stamp"
    $archivePath = Join-Path $trajDir $archiveName
    Move-Item -LiteralPath $outDir -Destination $archivePath
    $invalidArchives.Add([ordered]@{
      originalDir = $outDir
      archivedDir = $archivePath
      archivedAtUtc = (Get-Date).ToUniversalTime().ToString('o')
      expectedIdentityKey = $expectedKey
    })
    Write-Host "ARCHIVED invalid/mismatched prior run -> $archiveName"
  }

  Write-Host "=== ROUND2 [$($idx + 1)/$($schedule.Count)] $PkgTag : $mode / $seed / $traj / run-$rep ==="
  & powershell.exe -NoProfile -File $RunSingle `
    -Exe $Exe -Mode $mode -CacheSeed $seed -Trajectory $traj -OutDir $outDir `
    -Port $port -Probe light -PreDragMs $PreDragMs -PostIdleMs $PostIdleMs `
    -Laps $Laps -Warmup $Warmup -ToolVersion $ToolVersion -RepeatIndex $rep -RunIdentityKey $expectedKey
  $runExit = $LASTEXITCODE
  $runsLog.Add([ordered]@{ mode = $mode; cacheSeed = $seed; trajectory = $traj; repeatIndex = $rep; outDir = $outDir; runIdentityKey = $expectedKey; status = 'executed'; exitCode = $runExit })
}

$manifest = [ordered]@{
  pkgTag = $PkgTag
  preset = $Preset
  exe = $Exe
  exeSha256 = $exeSha256
  toolVersion = $ToolVersion
  params = [ordered]@{ preDragMs = $PreDragMs; postIdleMs = $PostIdleMs; laps = $Laps; warmup = $Warmup }
  updatedAtUtc = (Get-Date).ToUniversalTime().ToString('o')
  scheduledCount = $schedule.Count
  runs = $runsLog
  invalidArchives = $invalidArchives
}
[System.IO.File]::WriteAllText($manifestPath, ($manifest | ConvertTo-Json -Depth 8), [System.Text.UTF8Encoding]::new($false))

$summaryOut = Join-Path $Round2Root 'batch-summary.json'
& node -e "
const fs = require('fs');
const path = require('path');
const man = JSON.parse(fs.readFileSync(process.argv[1], 'utf8'));
const passed = [];
const productFailed = [];
const toolInvalid = [];
const notExecuted = [];
const rows = [];
for (const r of man.runs) {
  const sumPath = path.join(r.outDir, 'summary.json');
  if (!fs.existsSync(sumPath)) {
    if (r.exitCode == null) notExecuted.push(r);
    else toolInvalid.push({ ...r, reasons: ['missing summary.json'] });
    continue;
  }
  const s = JSON.parse(fs.readFileSync(sumPath, 'utf8'));
  const hz = s.frames?.refreshRateHz || 320;
  const p95Limit = hz >= 120 ? 20 : 25;
  const move = s.frames?.move || {};
  const lowFrameOk = (move.p95Ms != null && move.p95Ms <= p95Limit) && (move.p99Ms != null && move.p99Ms <= 50) && (move.over50Pct != null && move.over50Pct <= 1) && ((s.frames?.reversalStallsOver100ms ?? 999) === 0);
  const normalMemOk = s.memoryMB?.pass500MB === true;
  const row = {
    mode: r.mode,
    cacheSeed: r.cacheSeed,
    trajectory: r.trajectory,
    repeatIndex: r.repeatIndex,
    runIdentityKey: r.runIdentityKey,
    validOverall: Boolean(s.valid?.overall),
    toolInputValid: Boolean(s.valid?.toolInputValid ?? s.valid?.overall),
    invalidReasons: s.valid?.invalidReasons || [],
    productLagDetected: Boolean(s.valid?.productLagDetected),
    maxEndpointErrorRows: s.valid?.maxEndpointErrorRows ?? null,
    coverageActualSec: s.valid?.coverageActualSec ?? null,
    peakGroupMB: s.memoryMB?.peakGroupMB ?? null,
    rendererAtPeakMB: s.memoryMB?.peakRolesMB?.renderer ?? null,
    preDragMedianMB: s.memoryMB?.preDragMedianMB ?? null,
    idle45to60MedianMB: s.memoryMB?.idle45to60MedianMB ?? null,
    moveP95Ms: move.p95Ms ?? null,
    moveP99Ms: move.p99Ms ?? null,
    moveOver50Pct: move.over50Pct ?? null,
    reversalStallsOver100ms: s.frames?.reversalStallsOver100ms ?? null,
    r2Calibration: s.r2Calibration ? { verifyErr25Rows: s.r2Calibration.verifyErr25Rows, verifyErr75Rows: s.r2Calibration.verifyErr75Rows, verified: s.r2Calibration.verified } : null,
    r3Summary: Array.isArray(s.r3Stations) && s.r3Stations.length ? {
      stations: s.r3Stations.length,
      all500Pct: s.r3Stations.map(st => st.summary['500']?.opaquePct ?? null),
      all2000Pct: s.r3Stations.map(st => st.summary['2000']?.opaquePct ?? null),
      cover500Pct: s.r3Stations.map(st => st.summary['500']?.coverOpaquePct ?? null),
      cover2000Pct: s.r3Stations.map(st => st.summary['2000']?.coverOpaquePct ?? null),
    } : null,
  };
  rows.push(row);
  if (!row.toolInputValid) {
    toolInvalid.push(row);
  } else {
    const productOk = (r.mode === 'normal' ? normalMemOk : lowFrameOk) && !row.productLagDetected;
    if (productOk) passed.push(row);
    else productFailed.push(row);
  }
}
const out = {
  pkgTag: man.pkgTag,
  preset: man.preset,
  exeSha256: man.exeSha256,
  toolVersion: man.toolVersion,
  counts: {
    scheduled: man.scheduledCount,
    passed: passed.length,
    productFailed: productFailed.length,
    toolInvalid: toolInvalid.length,
    notExecuted: notExecuted.length,
    invalidArchives: man.invalidArchives.length,
  },
  passed,
  productFailed,
  toolInvalid,
  notExecuted,
  rows,
};
fs.writeFileSync(process.argv[2], JSON.stringify(out, null, 2));
console.log(JSON.stringify(out.counts, null, 2));
" $manifestPath $summaryOut
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }