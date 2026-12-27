// Correlates diag run artifacts (drive.json, summary.json, chrome-trace.json)
// to explain low-memory worst frames and normal-mode per-lap memory/ledger growth.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { summarizeRasterFrames } from './raster-frames.mjs'

const args = process.argv.slice(2)
const dirIdx = args.indexOf('--dir')
if (dirIdx < 0 || !args[dirIdx + 1]) throw new Error('Usage: node analyze-diag.mjs --dir <diagDir>')
const dir = resolve(args[dirIdx + 1])

const readJson = (p) => JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, ''))
const summary = readJson(join(dir, 'summary.json'))
const drive = readJson(join(dir, 'drive.json'))

const diagEvents = drive.probeDump?.diagEvents || []
const longTasks = drive.probeDump?.longTasks || []
const frameTimes = drive.probeDump?.frameTimes || []

const intervals = []
for (let i = 1; i < frameTimes.length; i++) {
  intervals.push({ start: frameTimes[i - 1], end: frameTimes[i], dt: frameTimes[i] - frameTimes[i - 1] })
}

const moveWindows = []
const reverseWindows = []
for (const g of drive.gestures || []) {
  if (g.tPageStart != null && g.tPageEnd != null) moveWindows.push([g.tPageStart, g.tPageEnd])
  if (g.tReverseStart != null) reverseWindows.push([g.tReverseStart, g.tReverseStart + 250])
}
const overlaps = (a, b, wins) => wins.some(([s, e]) => b >= s && a <= e)

const activeWorstFrames = intervals
  .filter((f) => overlaps(f.start, f.end, moveWindows) || overlaps(f.start, f.end, reverseWindows))
  .sort((a, b) => b.dt - a.dt)
  .slice(0, 10)
  .map((f) => {
    const pad = 5
    const evs = diagEvents.filter((e) => e.t >= f.start - pad && e.t <= f.end + pad)
    const lts = longTasks.filter((l) => l.startTime + l.duration >= f.start && l.startTime <= f.end)
    const counts = {}
    for (const e of evs) counts[e.k] = (counts[e.k] || 0) + 1
    const panelDur = evs.filter((e) => e.k === 'panelPublish').reduce((s, e) => s + (e.dur || 0), 0)
    const decodeDur = evs.filter((e) => e.k === 'imgDecode').reduce((s, e) => s + (e.dur || 0), 0)
    return {
      startMs: Number(f.start.toFixed(2)),
      endMs: Number(f.end.toFixed(2)),
      dtMs: Number(f.dt.toFixed(2)),
      inReverse250ms: overlaps(f.start, f.end, reverseWindows),
      eventCounts: counts,
      panelPublishSumMs: Number(panelDur.toFixed(2)),
      imgDecodeSumMs: Number(decodeDur.toFixed(2)),
      longTasks: lts.map((l) => ({ start: Number(l.startTime.toFixed(1)), dur: Number(l.duration.toFixed(1)) })),
    }
  })

// Event summary over all move+reverse windows
const activeEvents = diagEvents.filter((e) => overlaps(e.t, e.t + (e.dur || 0), moveWindows))
const activeEventSummary = {}
for (const e of activeEvents) {
  const bucket = (activeEventSummary[e.k] ||= { count: 0, durSumMs: 0, maxDurMs: 0 })
  bucket.count += 1
  if (typeof e.dur === 'number') {
    bucket.durSumMs += e.dur
    if (e.dur > bucket.maxDurMs) bucket.maxDurMs = e.dur
  }
}

// Chrome trace breakdown if present
let traceSummary = null
const tracePath = join(dir, 'chrome-trace.json')
if (existsSync(tracePath)) {
  const trace = JSON.parse(readFileSync(tracePath, 'utf8'))
  const events = trace.traceEvents || []
  const interesting = new Set([
    'Layout', 'UpdateLayoutTree', 'ScheduleStyleRecalculation', 'Paint', 'CompositeLayers',
    'Commit', 'FunctionCall', 'EventDispatch', 'RunMicrotasks', 'FireAnimationFrame',
    'MinorGC', 'MajorGC', 'V8.GC_SCAVENGER', 'V8.GC_MARK_COMPACTOR', 'V8.GCFinalizeMC',
    'Decode Image', 'ImageDecodeTask', 'RasterTask', 'GPUTask', 'Layerize', 'PrePaint',
  ])
  const buckets = {}
  for (const ev of events) {
    if (ev.ph !== 'X' || typeof ev.dur !== 'number') continue
    if (!interesting.has(ev.name)) continue
    const b = (buckets[ev.name] ||= { count: 0, totalMs: 0, maxMs: 0, over10Ms: 0, over50Ms: 0 })
    const durMs = ev.dur / 1000
    b.count += 1
    b.totalMs += durMs
    if (durMs > b.maxMs) b.maxMs = durMs
    if (durMs > 10) b.over10Ms += 1
    if (durMs > 50) b.over50Ms += 1
  }
  for (const k of Object.keys(buckets)) {
    buckets[k].totalMs = Number(buckets[k].totalMs.toFixed(2))
    buckets[k].maxMs = Number(buckets[k].maxMs.toFixed(2))
  }
  traceSummary = {
    totalTraceEvents: events.length,
    rasterFrames: summarizeRasterFrames(events),
    topCategoriesByTotalMs: Object.entries(buckets)
      .sort((a, b) => b[1].totalMs - a[1].totalMs)
      .map(([name, stats]) => ({ name, ...stats })),
  }
}

const out = {
  dir,
  mode: summary.mode,
  trajectory: summary.trajectory,
  memoryMB: {
    peakGroupMB: summary.memoryMB.peakGroupMB,
    peakRolesMB: summary.memoryMB.peakRolesMB,
    preDragMedianMB: summary.memoryMB.preDragMedianMB,
    idle45to60MedianMB: summary.memoryMB.idle45to60MedianMB,
  },
  framesMove: summary.frames.move,
  framesReverse250ms: summary.frames.reverse250ms,
  diagCounters: drive.probeDump?.diagCounters || null,
  lastLedger: drive.ledgers?.at(-1)?.ledger || null,
  activeEventSummary,
  activeWorstFrames,
  r1LapLedgers: summary.r1LapSummary.map((l) => ({
    lap: l.lap,
    phase: l.phase,
    groupPeakMB: l.groupPeakMB,
    rendererAtPeakMB: l.rendererAtPeakMB,
    groupPbPeakMB: l.groupPbPeakMB,
    desired: l.ledger?.desired,
    cache: l.ledger?.cache,
    cacheNotInDesired: l.ledger?.cacheNotInDesired,
    consumerPins: l.ledger?.consumerPins,
    pinNotInDesired: l.ledger?.pinNotInDesired,
    pendingReplacements: l.ledger?.pendingReplacements,
    pendingOlder: l.ledger?.pendingOlderCount,
    notifyAllCalls: l.ledger?.diagStats?.notifyAllCalls,
    notifyAllWhileScrolling: l.ledger?.diagStats?.notifyAllWhileScrolling,
    totalImgs: l.domImgs?.totalImgs,
    uniqueSrcCount: l.domImgs?.uniqueSrcCount,
    mountedCards: l.domImgs?.mountedCards,
  })),
  traceSummary,
}

writeFileSync(join(dir, 'diag-analysis.json'), JSON.stringify(out, null, 2))
console.log(JSON.stringify({
  mode: out.mode,
  trajectory: out.trajectory,
  activeWorstFrames: out.activeWorstFrames.slice(0, 5),
  topTrace: out.traceSummary?.topCategoriesByTotalMs?.slice(0, 12),
  r1LapTail: out.r1LapLedgers.slice(-4),
}, null, 2))
