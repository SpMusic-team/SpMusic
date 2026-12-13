<#
  Runs interleaved Phase 1 baseline, diagnostic, and placeholder ablation batches
  under .local-handoff/opt-0018-demand/drag-500mb/.
#>
param(
  [ValidateSet('core', 'aa-extra', 'diag', 'p1', 'p2')][string]$Batch = 'core'
)
$ErrorActionPreference = 'Stop'
$RepoRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$BaseHandOff = Join-Path $RepoRoot '.local-handoff\opt-0018-demand\drag-500mb'
$BenchExe = Join-Path $BaseHandOff 'bench-bin\spmusic_bench.exe'
$DiagExe  = Join-Path $BaseHandOff 'bench-bin\spmusic_diag.exe'
$P1Exe    = Join-Path $BaseHandOff 'bench-bin\spmusic_p1.exe'
$P2Exe    = Join-Path $BaseHandOff 'bench-bin\spmusic_p2.exe'
$RunSingle = Join-Path $PSScriptRoot 'run-single.ps1'

function Invoke-One {
  param([string]$Exe, [string]$Mode, [string]$Traj, [string]$OutRel, [int]$Port, [string]$Probe = 'light', [switch]$ChromeTrace, [int]$Laps = 10, [int]$PostIdleMs = 60000)
  $outDir = Join-Path $BaseHandOff $OutRel
  if (Test-Path -LiteralPath $outDir) {
    Write-Host "SKIP (exists): $OutRel"
    return
  }
  $args = @(
    '-NoProfile', '-File', $RunSingle,
    '-Exe', $Exe, '-Mode', $Mode, '-Trajectory', $Traj,
    '-OutDir', $outDir, '-Port', [string]$Port, '-Probe', $Probe,
    '-PreDragMs', '15000', '-PostIdleMs', [string]$PostIdleMs, '-Laps', [string]$Laps, '-Warmup', '2'
  )
  if ($ChromeTrace) { $args += '-ChromeTrace' }
  Write-Host "=== RUN $OutRel ($Mode / $Traj / $Probe) ==="
  & powershell.exe @args
  if ($LASTEXITCODE -ne 0) { throw "Run failed ($LASTEXITCODE): $OutRel" }
}

if ($Batch -eq 'core') {
  # Interleaved core baseline: normal, low, low, normal across R1, R2-40, R2-20, R3
  Invoke-One -Exe $BenchExe -Mode normal -Traj R1    -OutRel 'baseline-95daca6\normal\R1\run-1'    -Port 9891
  Invoke-One -Exe $BenchExe -Mode low    -Traj R1    -OutRel 'baseline-95daca6\low\R1\run-1'       -Port 9892
  Invoke-One -Exe $BenchExe -Mode low    -Traj R2-40 -OutRel 'baseline-95daca6\low\R2-40\run-1'    -Port 9893
  Invoke-One -Exe $BenchExe -Mode normal -Traj R2-40 -OutRel 'baseline-95daca6\normal\R2-40\run-1' -Port 9894
  Invoke-One -Exe $BenchExe -Mode normal -Traj R2-20 -OutRel 'baseline-95daca6\normal\R2-20\run-1' -Port 9895
  Invoke-One -Exe $BenchExe -Mode low    -Traj R2-20 -OutRel 'baseline-95daca6\low\R2-20\run-1'    -Port 9896
  Invoke-One -Exe $BenchExe -Mode low    -Traj R3    -OutRel 'baseline-95daca6\low\R3\run-1'       -Port 9897 -PostIdleMs 5000
  Invoke-One -Exe $BenchExe -Mode normal -Traj R3    -OutRel 'baseline-95daca6\normal\R3\run-1'    -Port 9898 -PostIdleMs 5000
} elseif ($Batch -eq 'aa-extra') {
  # Complete 3 pairs per mode on R1 (interleaved: low, normal, normal, low, ...)
  Invoke-One -Exe $BenchExe -Mode low    -Traj R1 -OutRel 'baseline-95daca6\low\R1\run-2'    -Port 9901
  Invoke-One -Exe $BenchExe -Mode normal -Traj R1 -OutRel 'baseline-95daca6\normal\R1\run-2' -Port 9902
  Invoke-One -Exe $BenchExe -Mode normal -Traj R1 -OutRel 'baseline-95daca6\normal\R1\run-3' -Port 9903
  Invoke-One -Exe $BenchExe -Mode low    -Traj R1 -OutRel 'baseline-95daca6\low\R1\run-3'    -Port 9904
  Invoke-One -Exe $BenchExe -Mode low    -Traj R1 -OutRel 'baseline-95daca6\low\R1\run-4'    -Port 9905
  Invoke-One -Exe $BenchExe -Mode normal -Traj R1 -OutRel 'baseline-95daca6\normal\R1\run-4' -Port 9906
  Invoke-One -Exe $BenchExe -Mode normal -Traj R1 -OutRel 'baseline-95daca6\normal\R1\run-5' -Port 9907
  Invoke-One -Exe $BenchExe -Mode low    -Traj R1 -OutRel 'baseline-95daca6\low\R1\run-5'    -Port 9908
  Invoke-One -Exe $BenchExe -Mode low    -Traj R1 -OutRel 'baseline-95daca6\low\R1\run-6'    -Port 9909
  Invoke-One -Exe $BenchExe -Mode normal -Traj R1 -OutRel 'baseline-95daca6\normal\R1\run-6' -Port 9910
} elseif ($Batch -eq 'diag') {
  Invoke-One -Exe $DiagExe -Mode normal -Traj R1    -OutRel 'diag-95daca6\normal\R1\diag-1'    -Port 9911 -Probe diag -ChromeTrace -PostIdleMs 5000
  Invoke-One -Exe $DiagExe -Mode low    -Traj R1    -OutRel 'diag-95daca6\low\R1\diag-1'       -Port 9912 -Probe diag -ChromeTrace -PostIdleMs 5000
  Invoke-One -Exe $DiagExe -Mode low    -Traj R2-40 -OutRel 'diag-95daca6\low\R2-40\diag-1'    -Port 9913 -Probe diag -ChromeTrace -PostIdleMs 5000
  Invoke-One -Exe $DiagExe -Mode normal -Traj R2-40 -OutRel 'diag-95daca6\normal\R2-40\diag-1' -Port 9914 -Probe diag -ChromeTrace -PostIdleMs 5000
} elseif ($Batch -eq 'p1') {
  Invoke-One -Exe $P1Exe -Mode normal -Traj R1    -OutRel 'ablation-p1-95daca6\normal\R1\run-1'    -Port 9921 -PostIdleMs 15000
  Invoke-One -Exe $P1Exe -Mode low    -Traj R1    -OutRel 'ablation-p1-95daca6\low\R1\run-1'       -Port 9922 -PostIdleMs 15000
  Invoke-One -Exe $P1Exe -Mode low    -Traj R2-40 -OutRel 'ablation-p1-95daca6\low\R2-40\run-1'    -Port 9923 -PostIdleMs 15000
  Invoke-One -Exe $P1Exe -Mode normal -Traj R2-40 -OutRel 'ablation-p1-95daca6\normal\R2-40\run-1' -Port 9924 -PostIdleMs 15000
} elseif ($Batch -eq 'p2') {
  Invoke-One -Exe $P2Exe -Mode normal -Traj R1    -OutRel 'ablation-p2-95daca6\normal\R1\run-1'    -Port 9931 -PostIdleMs 15000
  Invoke-One -Exe $P2Exe -Mode low    -Traj R1    -OutRel 'ablation-p2-95daca6\low\R1\run-1'       -Port 9932 -PostIdleMs 15000
  Invoke-One -Exe $P2Exe -Mode low    -Traj R2-40 -OutRel 'ablation-p2-95daca6\low\R2-40\run-1'    -Port 9933 -PostIdleMs 15000
  Invoke-One -Exe $P2Exe -Mode normal -Traj R2-40 -OutRel 'ablation-p2-95daca6\normal\R2-40\run-1' -Port 9934 -PostIdleMs 15000
}
Write-Host "BATCH $Batch DONE"
