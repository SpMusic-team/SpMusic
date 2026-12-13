<#
  Builds an isolated Release binary for the current working tree under
  .local-handoff/opt-0018-demand/drag-500mb/cand-<Name>/ and runs an
  interleaved screening suite (Normal & Low across R1, R2-40, R2-20, R3).
#>
param(
  [Parameter(Mandatory = $true)][string]$Name,
  [int]$R1PostIdleMs = 60000,
  [int]$R2PostIdleMs = 20000,
  [int]$PortBase = 9951
)
$ErrorActionPreference = 'Stop'
$RepoRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$Handoff = Join-Path $RepoRoot '.local-handoff\opt-0018-demand\drag-500mb'
$CandRoot = Join-Path $Handoff ("cand-$Name")
New-Item -ItemType Directory -Force -Path $CandRoot | Out-Null

Write-Host "[build] Running npm run build ..."
Push-Location $RepoRoot
try {
  & npm run build
  if ($LASTEXITCODE -ne 0) { throw "npm run build failed ($LASTEXITCODE)" }
  Write-Host "[build] Building isolated Release binary ..."
  & node (Join-Path $PSScriptRoot 'build-isolated-bench.mjs') --variant baseline
  if ($LASTEXITCODE -ne 0) { throw "build-isolated-bench.mjs failed ($LASTEXITCODE)" }
} finally {
  Pop-Location
}

$CandExe = Join-Path $CandRoot ("spmusic_$Name.exe")
Copy-Item -LiteralPath (Join-Path $Handoff 'bench-bin\spmusic_bench.exe') -Destination $CandExe -Force
Copy-Item -LiteralPath (Join-Path $Handoff 'bench-bin\spmusic_bench.manifest.json') -Destination (Join-Path $CandRoot "spmusic_$Name.manifest.json") -Force

$RunSingle = Join-Path $PSScriptRoot 'run-single.ps1'

$ExeSha256 = (Get-FileHash -LiteralPath (Resolve-Path -LiteralPath $CandExe).Path -Algorithm SHA256).Hash.ToLowerInvariant()
$ToolMetaUrl = ([System.Uri](Join-Path $PSScriptRoot 'tool-meta.mjs')).AbsoluteUri
$ToolVersion = (& node -e "import('$ToolMetaUrl').then(m => console.log(m.TOOL_VERSION))").Trim()

function Invoke-Screen {
  param([string]$Mode, [string]$Traj, [int]$Port, [int]$PostIdleMs)
  $outDir = Join-Path $CandRoot "$Mode\$Traj\run-1"
  $expectedKey = (& node -e "import('$ToolMetaUrl').then(m => console.log(m.computeRunIdentityKey({ exeSha256: '$ExeSha256', toolVersion: '$ToolVersion', mode: '$Mode', cacheSeed: 'warm', trajectory: '$Traj', preDragMs: 15000, postIdleMs: $PostIdleMs, laps: 10, warmup: 2, repeatIndex: 1 })))").Trim()
  $sumPath = Join-Path $outDir 'summary.json'
  if (Test-Path -LiteralPath $sumPath) {
    try {
      $prev = Get-Content -LiteralPath $sumPath -Raw | ConvertFrom-Json
      if ($prev.runIdentityKey -eq $expectedKey -and $prev.valid.overall -eq $true) {
        Write-Host "SKIP (verified identical): $Mode/$Traj"
        return
      }
    } catch { }
  }
  if (Test-Path -LiteralPath $outDir) {
    $stamp = (Get-Date).ToString('yyyyMMdd-HHmmss-fff')
    Move-Item -LiteralPath $outDir -Destination (Join-Path (Split-Path -Parent $outDir) "run-1-invalid-$stamp")
  }
  Write-Host "=== SCREEN cand-$Name : $Mode / $Traj ==="
  & powershell.exe -NoProfile -File $RunSingle `
    -Exe $CandExe -Mode $Mode -Trajectory $Traj -OutDir $outDir `
    -Port $Port -Probe light -PreDragMs 15000 -PostIdleMs $PostIdleMs -Laps 10 -Warmup 2 `
    -ToolVersion $ToolVersion -RepeatIndex 1 -RunIdentityKey $expectedKey
  if ($LASTEXITCODE -ne 0) { throw "Screen run failed ($LASTEXITCODE): $Mode/$Traj" }
}

Invoke-Screen -Mode normal -Traj R1    -Port ($PortBase + 0) -PostIdleMs $R1PostIdleMs
Invoke-Screen -Mode low    -Traj R1    -Port ($PortBase + 1) -PostIdleMs $R1PostIdleMs
Invoke-Screen -Mode low    -Traj R2-40 -Port ($PortBase + 2) -PostIdleMs $R2PostIdleMs
Invoke-Screen -Mode normal -Traj R2-40 -Port ($PortBase + 3) -PostIdleMs $R2PostIdleMs
Invoke-Screen -Mode normal -Traj R2-20 -Port ($PortBase + 4) -PostIdleMs $R2PostIdleMs
Invoke-Screen -Mode low    -Traj R2-20 -Port ($PortBase + 5) -PostIdleMs $R2PostIdleMs
Invoke-Screen -Mode low    -Traj R3    -Port ($PortBase + 6) -PostIdleMs 5000
Invoke-Screen -Mode normal -Traj R3    -Port ($PortBase + 7) -PostIdleMs 5000

node -e "
const fs = require('fs');
const path = require('path');
const candRoot = process.argv[1];
const baseRoot = process.argv[2];
const read = p => JSON.parse(fs.readFileSync(p, 'utf8'));
const pairs = [
  ['normal','R1'], ['normal','R2-40'], ['normal','R2-20'], ['normal','R3'],
  ['low','R1'], ['low','R2-40'], ['low','R2-20'], ['low','R3'],
];
const rows = [];
for (const [mode, traj] of pairs) {
  const c = read(path.join(candRoot, mode, traj, 'run-1', 'summary.json'));
  const b = read(path.join(baseRoot, mode, traj, 'run-1', 'summary.json'));
  const row = {
    mode, traj,
    basePeakMB: b.memoryMB.peakGroupMB,
    candPeakMB: c.memoryMB.peakGroupMB,
    deltaPeakMB: Number((c.memoryMB.peakGroupMB - b.memoryMB.peakGroupMB).toFixed(2)),
    candRendererMB: c.memoryMB.peakRolesMB.renderer,
    baseP95: b.frames.move.p95Ms,
    candP95: c.frames.move.p95Ms,
    candP99: c.frames.move.p99Ms,
    candOver50Pct: c.frames.move.over50Pct,
    revStalls: c.frames.reversalStallsOver100ms,
  };
  if (traj === 'R3' && c.r3Stations.length) {
    row.r3_500 = c.r3Stations.slice(1,6).map(s => s.summary['500'].opaquePct);
    row.r3_1000 = c.r3Stations.slice(1,6).map(s => s.summary['1000'].opaquePct);
    row.r3_2000 = c.r3Stations.slice(1,6).map(s => s.summary['2000'].opaquePct);
  }
  rows.push(row);
}
fs.writeFileSync(path.join(candRoot, 'screen-comparison.json'), JSON.stringify(rows, null, 2));
console.log(JSON.stringify(rows, null, 2));
" $CandRoot (Join-Path $Handoff 'baseline-95daca6')
