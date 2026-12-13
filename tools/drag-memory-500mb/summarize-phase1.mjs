// Aggregates Phase 1 baseline A/A, diag, P1, and P2 runs into structured JSON & markdown tables.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const ROOT = resolve('.local-handoff/opt-0018-demand/drag-500mb')

function readJson(p) {
  return JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, ''))
}

function collectSummaries(baseDir) {
  const out = []
  if (!existsSync(baseDir)) return out
  for (const mode of ['normal', 'low']) {
    const modeDir = join(baseDir, mode)
    if (!existsSync(modeDir)) continue
    for (const traj of readdirSync(modeDir)) {
      const trajDir = join(modeDir, traj)
      for (const run of readdirSync(trajDir)) {
        const sPath = join(trajDir, run, 'summary.json')
        if (existsSync(sPath)) {
          out.push({ arm: baseDir.split(/[/\\]/).at(-1), mode, traj, run, summary: readJson(sPath) })
        }
      }
    }
  }
  return out
}

function aaNoise(runs) {
  // Pair adjacent runs (1-2, 3-4, 5-6) and compute max absolute diff
  const sorted = [...runs].sort((a, b) => a.run.localeCompare(b.run))
  const pairs = []
  for (let i = 0; i + 1 < sorted.length; i += 2) {
    pairs.push([sorted[i].summary, sorted[i + 1].summary])
  }
  const metrics = {
    peakGroupMB: (s) => s.memoryMB.peakGroupMB,
    rendererAtPeakMB: (s) => s.memoryMB.peakRolesMB.renderer || 0,
    idle45to60MedianMB: (s) => s.memoryMB.idle45to60MedianMB || 0,
    moveP95: (s) => s.frames.move.p95Ms || 0,
    moveP99: (s) => s.frames.move.p99Ms || 0,
    moveOver50Pct: (s) => s.frames.move.over50Pct || 0,
  }
  const noise = {}
  for (const [name, fn] of Object.entries(metrics)) {
    const diffs = pairs.map(([a, b]) => Math.abs(fn(a) - fn(b)))
    const vals = sorted.map((r) => fn(r.summary)).sort((a, b) => a - b)
    noise[name] = {
      values: vals.map((v) => Number(v.toFixed(2))),
      median: vals.length ? Number(vals[Math.floor(vals.length / 2)].toFixed(2)) : null,
      maxPairedAbsDiff: diffs.length ? Number(Math.max(...diffs).toFixed(2)) : null,
      pairsCount: pairs.length,
    }
  }
  return noise
}

const baseline = collectSummaries(join(ROOT, 'baseline-95daca6'))
const p1 = collectSummaries(join(ROOT, 'ablation-p1-95daca6'))
const p2 = collectSummaries(join(ROOT, 'ablation-p2-95daca6'))

const report = {
  baselineAA: {
    normalR1: aaNoise(baseline.filter((r) => r.mode === 'normal' && r.traj === 'R1')),
    lowR1: aaNoise(baseline.filter((r) => r.mode === 'low' && r.traj === 'R1')),
  },
  coreComparison: [...baseline, ...p1, ...p2].map((r) => ({
    arm: r.arm,
    mode: r.mode,
    traj: r.traj,
    run: r.run,
    valid: r.summary.valid,
    peakGroupMB: r.summary.memoryMB.peakGroupMB,
    gapTo500MB: r.summary.memoryMB.gapTo500MB,
    peakRolesMB: r.summary.memoryMB.peakRolesMB,
    preDragMedianMB: r.summary.memoryMB.preDragMedianMB,
    idle45to60MedianMB: r.summary.memoryMB.idle45to60MedianMB,
    moveP50: r.summary.frames.move.p50Ms,
    moveP95: r.summary.frames.move.p95Ms,
    moveP99: r.summary.frames.move.p99Ms,
    moveMax: r.summary.frames.move.maxMs,
    moveOver50Pct: r.summary.frames.move.over50Pct,
    reverseP95: r.summary.frames.reverse250ms.p95Ms,
    reverseStallsOver100ms: r.summary.frames.reversalStallsOver100ms,
  })),
}

writeFileSync(join(ROOT, 'phase1-summary.json'), JSON.stringify(report, null, 2))
console.log(JSON.stringify(report, null, 2))
