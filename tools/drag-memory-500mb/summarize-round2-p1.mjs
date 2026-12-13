import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const BATCH_ROOT = resolve(
  process.argv[2] || 'D:\\SpMusic\\.local-handoff\\opt-0018-demand\\drag-500mb\\round2\\p1-ab',
)

function readJson(p) {
  return JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, ''))
}

function aggStations(stations, startIdx = 0) {
  const slice = stations.slice(startIdx)
  const out = {}
  for (const dl of ['500', '650', '1000', '2000']) {
    let totalAll = 0, opaqueAll = 0, loadedAll = 0, missingDom = 0
    let totalCov = 0, opaqueCov = 0, loadedCov = 0
    for (const s of slice) {
      const cp = s.summary?.[dl]
      if (!cp) continue
      totalAll += cp.total || 0
      opaqueAll += cp.opaque || 0
      loadedAll += cp.loaded || 0
      missingDom += cp.missingDom || 0
      const cTot = cp.coverTotal ?? cp.total ?? 0
      const cOpq = cp.coverOpaque ?? cp.opaque ?? 0
      const cLoad = cp.coverLoaded ?? cp.loaded ?? 0
      totalCov += cTot
      opaqueCov += cOpq
      loadedCov += cLoad
    }
    out[dl] = {
      all: { total: totalAll, loaded: loadedAll, opaque: opaqueAll, pct: totalAll ? Number(((opaqueAll / totalAll) * 100).toFixed(2)) : null, missingDom },
      withCover: { total: totalCov, loaded: loadedCov, opaque: opaqueCov, pct: totalCov ? Number(((opaqueCov / totalCov) * 100).toFixed(2)) : null },
    }
  }
  return out
}

function summarizeOne(arm, mode, seed, traj, runDirName) {
  const sumPath = join(BATCH_ROOT, arm, mode, seed, traj, runDirName, 'summary.json')
  if (!existsSync(sumPath)) return null
  const s = readJson(sumPath)
  const stations = s.r3Stations || []
  const r3All12 = stations.length ? aggStations(stations, 0) : null
  const r3Excl0 = stations.length ? aggStations(stations, 1) : null
  return {
    arm,
    mode,
    cacheSeed: seed,
    trajectory: traj,
    run: runDirName,
    exeSha256: s.exeSha256,
    toolVersion: s.toolVersion,
    valid: s.valid,
    memoryMB: {
      preDragMedianMB: s.memoryMB?.preDragMedianMB,
      peakGroupMB: s.memoryMB?.peakGroupMB,
      rendererAtPeakMB: s.memoryMB?.peakRolesMB?.renderer,
      activeDeltaMB: s.memoryMB?.activeDeltaMB,
      post2sMB: s.memoryMB?.postRelease2s?.mb ?? null,
      post15sMB: s.memoryMB?.postRelease15s?.mb ?? null,
      post30sMB: s.memoryMB?.postRelease30s?.mb ?? null,
      post60sMB: s.memoryMB?.postRelease60s?.mb ?? null,
      idle45to60MedianMB: s.memoryMB?.idle45to60MedianMB ?? null,
    },
    frames: {
      refreshRateHz: s.frames?.refreshRateHz,
      moveP50Ms: s.frames?.move?.p50Ms,
      moveP95Ms: s.frames?.move?.p95Ms,
      moveP99Ms: s.frames?.move?.p99Ms,
      moveOver50Pct: s.frames?.move?.over50Pct,
      revP95Ms: s.frames?.reverse250ms?.p95Ms,
      reversalStallsOver100ms: s.frames?.reversalStallsOver100ms,
      worstMoveDtMs: s.frames?.worst10Frames?.[0]?.dtMs ?? null,
    },
    r3: stations.length ? {
      all12: r3All12,
      exclStation0: r3Excl0,
      station500AllPct: stations.map((st) => st.summary?.['500']?.opaquePct ?? null),
      station500CoverPct: stations.map((st) => st.summary?.['500']?.coverOpaquePct ?? null),
      station2000AllPct: stations.map((st) => st.summary?.['2000']?.opaquePct ?? null),
      station2000CoverPct: stations.map((st) => st.summary?.['2000']?.coverOpaquePct ?? null),
    } : null,
  }
}

const pairs = []
for (const mode of ['normal', 'low']) {
  for (const seed of ['warm', 'cold']) {
    for (const traj of ['R1', 'R2-40', 'R2-20', 'R3']) {
      const bPath = join(BATCH_ROOT, 'B', mode, seed, traj)
      if (!existsSync(bPath)) continue
      const runDirs = readdirSync(bPath, { withFileTypes: true }).filter((d) => d.isDirectory() && /^run-\d+$/.test(d.name)).map((d) => d.name)
      for (const rd of runDirs) {
        const a = summarizeOne('A', mode, seed, traj, rd)
        const b = summarizeOne('B', mode, seed, traj, rd)
        if (!a && !b) continue
        const delta = a && b ? {
          peakGroupMB: Number((b.memoryMB.peakGroupMB - a.memoryMB.peakGroupMB).toFixed(2)),
          preDragMedianMB: a.memoryMB.preDragMedianMB != null && b.memoryMB.preDragMedianMB != null
            ? Number((b.memoryMB.preDragMedianMB - a.memoryMB.preDragMedianMB).toFixed(2)) : null,
          rendererAtPeakMB: Number((b.memoryMB.rendererAtPeakMB - a.memoryMB.rendererAtPeakMB).toFixed(2)),
          moveP95Ms: a.frames.moveP95Ms != null && b.frames.moveP95Ms != null
            ? Number((b.frames.moveP95Ms - a.frames.moveP95Ms).toFixed(2)) : null,
          r3_500_all_pp: a.r3 && b.r3
            ? Number((b.r3.all12['500'].all.pct - a.r3.all12['500'].all.pct).toFixed(2)) : null,
          r3_500_cover_pp: a.r3 && b.r3
            ? Number((b.r3.all12['500'].withCover.pct - a.r3.all12['500'].withCover.pct).toFixed(2)) : null,
          r3_excl0_500_cover_pp: a.r3 && b.r3
            ? Number((b.r3.exclStation0['500'].withCover.pct - a.r3.exclStation0['500'].withCover.pct).toFixed(2)) : null,
        } : null
        pairs.push({ mode, cacheSeed: seed, trajectory: traj, run: rd, A: a, B: b, deltaBMinusA: delta })
      }
    }
  }
}

const outPath = join(BATCH_ROOT, 'p1-ab-summary.json')
writeFileSync(outPath, JSON.stringify({ batchRoot: BATCH_ROOT, generatedAtUtc: new Date().toISOString(), pairs }, null, 2))
console.log(JSON.stringify(pairs.map((p) => ({
  mode: p.mode,
  seed: p.cacheSeed,
  traj: p.trajectory,
  run: p.run,
  aValid: p.A?.valid?.overall,
  bValid: p.B?.valid?.overall,
  aPeakMB: p.A?.memoryMB?.peakGroupMB,
  bPeakMB: p.B?.memoryMB?.peakGroupMB,
  dPeakMB: p.deltaBMinusA?.peakGroupMB,
  aP95: p.A?.frames?.moveP95Ms,
  bP95: p.B?.frames?.moveP95Ms,
  aOver50: p.A?.frames?.moveOver50Pct,
  bOver50: p.B?.frames?.moveOver50Pct,
  dR3_500_cover_pp: p.deltaBMinusA?.r3_500_cover_pp,
  dR3_excl0_cover_pp: p.deltaBMinusA?.r3_excl0_500_cover_pp,
})), null, 2))
