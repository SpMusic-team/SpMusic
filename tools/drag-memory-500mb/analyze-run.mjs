// Aggregates memory.csv, memory.ticks.csv, launch.json, and drive.json into summary.json.
// All MB values use decimal MB (1,000,000 bytes = 1 MB) per opt-0018-drag-500mb-plan.md.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { computeRunIdentityKey } from './tool-meta.mjs'

const MB = 1_000_000
const MiB = 1024 * 1024
const TARGET_BYTES = 500_000_000
const CRITICAL_ROLES = ['app', 'browser', 'renderer', 'gpu']
const VALID_TRAJECTORIES = new Set(['R1', 'R2-40', 'R2-20', 'R3', 'R4', 'R5', 'R5-browse', 'R6', 'R6-browse'])

function percentile(values, q) {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * q)))
  return sorted[idx]
}

function median(values) {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

const readJsonNoBom = (p) => JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, ''))

function parseUtc(iso) {
  if (!iso || typeof iso !== 'string') return NaN
  return Date.parse(iso)
}

function overlapsAny(start, end, windows) {
  for (const [wStart, wEnd] of windows) {
    if (end >= wStart && start <= wEnd) return true
  }
  return false
}

function summarizeFrames(intervals, refreshHz) {
  const dts = intervals.map((f) => f.dt)
  const over50 = dts.filter((dt) => dt > 50)
  const totalMs = dts.reduce((a, b) => a + b, 0)
  const cycleMs = refreshHz ? 1000 / refreshHz : null
  const p50 = percentile(dts, 0.5)
  const p95 = percentile(dts, 0.95)
  const p99 = percentile(dts, 0.99)
  const max = dts.length ? Math.max(...dts) : null
  return {
    count: dts.length,
    totalMs: Number(totalMs.toFixed(1)),
    p50Ms: p50 != null ? Number(p50.toFixed(2)) : null,
    p95Ms: p95 != null ? Number(p95.toFixed(2)) : null,
    p99Ms: p99 != null ? Number(p99.toFixed(2)) : null,
    maxMs: max != null ? Number(max.toFixed(2)) : null,
    p95RefreshCycles: p95 != null && cycleMs ? Number((p95 / cycleMs).toFixed(2)) : null,
    p99RefreshCycles: p99 != null && cycleMs ? Number((p99 / cycleMs).toFixed(2)) : null,
    maxRefreshCycles: max != null && cycleMs ? Number((max / cycleMs).toFixed(2)) : null,
    over50Count: over50.length,
    over50Pct: dts.length ? Number(((over50.length / dts.length) * 100).toFixed(2)) : 0,
    slowFramesPerMin: totalMs > 0 ? Number(((over50.length / totalMs) * 60000).toFixed(2)) : 0,
  }
}

// Keep invalid grabs out of latency results. An unchanged, already painted
// screen can otherwise appear to be a successful single-digit-ms landing.
export function summarizeR6(drive, valid, peakBytes, intervals, refreshHz) {
  if (!valid || !['R6', 'R6-browse'].includes(drive.trajectory)) return null
  const grabs = drive.gestures.filter(g => g.phase === 'burst')
  const first = grabs.slice(0, 14)
  const elapsed = first.map(g => g.covers?.elapsed)
  if (first.length !== 14 || elapsed.some(ms => !Number.isFinite(ms) || ms < 0)) return null
  const starts = grabs.map(g => [g.tGrab, Math.min(g.tGrab + 100, g.tRelease)])
  const validStart = ([start, end]) => Number.isFinite(start) && end > start
  const frames = windows => summarizeFrames(intervals.filter(f => overlapsAny(f.start, f.end, windows)), refreshHz)
  return {
    firstLapMedianMs: median(elapsed),
    firstLapMaxMs: Math.max(...elapsed),
    firstLapWithin500ms: elapsed.filter(ms => ms <= 500).length,
    firstLapUnderOneSecond: elapsed.filter(ms => ms < 1000).length,
    peakWithin300MB: peakBytes <= 300 * MB,
    firstGrab100ms: frames(starts.slice(0, 1).filter(validStart)),
    allGrabs100ms: frames(starts.filter(validStart)),
  }
}

// Use non-overlapping lap windows. Exclude the idle tail from these
// diagnostics, but keep it in the full-run peak used for acceptance.
function burstLapMemory(gestures, ticks, byTickRoles) {
  const grabs = gestures.filter(g => g.phase === 'burst')
  const laps = []
  for (let i = 0; i < grabs.length; i += 14) {
    const last = grabs[i + 13]
    if (!last) break
    const start = parseUtc(grabs[i].grabUtc)
    const end = grabs[i + 14] ? parseUtc(grabs[i + 14].grabUtc)
      : parseUtc(last.releaseUtc) + last.covers?.elapsed
    const samples = ticks.filter(t => t.utcMs >= start && t.utcMs < end)
    if (!samples.length) continue
    const peak = samples.reduce((a, b) => a.groupPwsBytes >= b.groupPwsBytes ? a : b)
    const roles = samples.map(t => byTickRoles.get(t.tickIndex))
    const roleMedian = (role, metric) => {
      const bytes = roles.map(r => r?.[metric][role])
      return bytes.every(n => Number.isFinite(n) && n > 0) ? median(bytes) : null
    }
    laps.push({
      lap: grabs[i].lap, samples: samples.length, groupPeakBytes: peak.groupPwsBytes,
      // Attribute the group high-water mark to concurrent samples. Independent
      // process maxima can occur at different points in the same lap.
      peakTickIndex: peak.tickIndex,
      peakRolesBytes: byTickRoles.get(peak.tickIndex)?.pws ?? null,
      rendererPwsMedianBytes: roleMedian('renderer', 'pws'),
      rendererPrivateMedianBytes: roleMedian('renderer', 'pb'),
      gpuPwsMedianBytes: roleMedian('gpu', 'pws'),
      gpuPrivateMedianBytes: roleMedian('gpu', 'pb'),
    })
  }
  return laps
}

function summarizeMovingCovers(samples) {
  if (!samples?.length) return null
  const sum = key => samples.reduce((n, sample) => n + sample[key], 0)
  const expected = sum('expected')
  const opaque = sum('opaque')
  const preview = samples.every(s => Number.isFinite(s.preview)) ? sum('preview') : null
  return {
    samples: samples.length, expected, opaque, missing: sum('missing'),
    ...(preview === null ? {} : {
      preview,
      includingPreviewPct: expected ? Number((100 * (opaque + preview) / expected).toFixed(2)) : null,
      blankSamples: samples.filter(s => s.expected > 0 && !s.opaque && !s.preview).length,
    }),
    emptySamples: samples.filter(s => s.expected > 0 && s.opaque === 0).length,
    opaquePct: expected ? Number((100 * opaque / expected).toFixed(2)) : null,
  }
}

export function analyzeRunDir(runDir, options = {}) {
  const { writeSummary = true, requiredPostIdleMs } = options
  const dir = resolve(runDir)
  const launch = readJsonNoBom(join(dir, 'launch.json'))
  const drive = readJsonNoBom(join(dir, 'drive.json'))

  const tickLines = readFileSync(join(dir, 'memory.ticks.csv'), 'utf8').trim().split(/\r?\n/).slice(1)
  const memLines = readFileSync(join(dir, 'memory.csv'), 'utf8').trim().split(/\r?\n/).slice(1)

  const ticks = tickLines.filter(Boolean).map((line) => {
    const [tickIndex, monoMs, utcMs, intervalMs, tickCostMs, processCount, groupPws, groupPb] = line.split(',')
    return {
      tickIndex: Number(tickIndex),
      monoMs: Number(monoMs),
      utcMs: Number(utcMs),
      intervalMs: Number(intervalMs),
      tickCostMs: Number(tickCostMs),
      processCount: Number(processCount),
      groupPwsBytes: Number(groupPws),
      groupPbBytes: Number(groupPb),
    }
  })

  const byTickRoles = new Map()
  const appName = launch.exe?.split(/[\\/]/).at(-1)?.replace(/\.exe$/i, '').toLowerCase()
  const foreignPids = new Set()
  let criticalZeroValueCount = 0
  let helperZeroValueCount = 0
  let totalRoleRows = 0
  for (const line of memLines) {
    if (!line) continue
    const parts = line.split(',')
    if (parts.length < 11) continue
    totalRoleRows += 1
    const pid = parts[2]
    const role = parts[4]
    const expected = role === 'app' ? appName : 'msedgewebview2'
    if (expected && parts[3].replace(/\.exe$/i, '').toLowerCase() !== expected) foreignPids.add(pid)
    const pwsN = Number(parts[5])
    const pbN = Number(parts[7])
    const t = Number(parts[10])
    if (!Number.isFinite(pwsN) || pwsN <= 0) {
      if (CRITICAL_ROLES.includes(role)) criticalZeroValueCount += 1
      else helperZeroValueCount += 1
    }
    let map = byTickRoles.get(t)
    if (!map) {
      map = { pws: {}, pb: {}, pids: new Set() }
      byTickRoles.set(t, map)
    }
    map.pws[role] = (map.pws[role] || 0) + (Number.isFinite(pwsN) ? pwsN : 0)
    map.pb[role] = (map.pb[role] || 0) + (Number.isFinite(pbN) ? pbN : 0)
    map.pids.add(pid)
  }

  const firstPressUtc = parseUtc(drive.marks?.firstPressUtc)
  const lastReleaseUtc = parseUtc(drive.marks?.lastReleaseUtc)
  const coldStartUtc = parseUtc(drive.marks?.coldStartUtc)
  const playlistOpenedUtc = parseUtc(drive.marks?.playlistOpenedUtc)
  const preDragStartUtc = parseUtc(drive.marks?.preDragStartUtc)
  const preDragEndUtc = parseUtc(drive.marks?.preDragEndUtc)

  const activeTicks = Number.isFinite(firstPressUtc) && Number.isFinite(lastReleaseUtc)
    ? ticks.filter((t) => t.utcMs >= firstPressUtc && t.utcMs <= lastReleaseUtc + 2000)
    : []
  const allPostPressTicks = Number.isFinite(firstPressUtc)
    ? ticks.filter((t) => t.utcMs >= firstPressUtc)
    : []

  const samplerIntervalsActive = allPostPressTicks.map((t) => t.intervalMs).filter((v) => Number.isFinite(v))
  const maxActiveIntervalMs = samplerIntervalsActive.length ? Math.max(...samplerIntervalsActive) : null
  const lastTickUtc = ticks.length ? ticks[ticks.length - 1].utcMs : null

  // Critical role presence across activeTicks (or allPostPressTicks fallback)
  const roleObservationTicks = allPostPressTicks.length ? allPostPressTicks : ticks
  const rolesObservedPositive = new Set()
  for (const t of roleObservationTicks) {
    const rMap = byTickRoles.get(t.tickIndex)?.pws || {}
    for (const role of CRITICAL_ROLES) {
      if ((rMap[role] || 0) > 0) rolesObservedPositive.add(role)
    }
  }
  const missingRoles = CRITICAL_ROLES.filter((r) => !rolesObservedPositive.has(r))

  // Peak over the entire drag+post window (firstPress through end of observation; includes calibration & warmup)
  const evalTicks = allPostPressTicks.length ? allPostPressTicks : ticks
  let peakTick = evalTicks[0] || { tickIndex: -1, utcMs: NaN, groupPwsBytes: 0, groupPbBytes: 0 }
  for (const t of evalTicks) if (t.groupPwsBytes > peakTick.groupPwsBytes) peakTick = t
  const peakRoles = byTickRoles.get(peakTick.tickIndex) || { pws: {}, pb: {} }

  const coldStartTick = Number.isFinite(coldStartUtc) ? ticks.find((t) => t.utcMs >= coldStartUtc) : ticks[0]
  const openedTick = Number.isFinite(playlistOpenedUtc) ? ticks.find((t) => t.utcMs >= playlistOpenedUtc) : null
  const preDragTicks = Number.isFinite(preDragStartUtc) && Number.isFinite(preDragEndUtc)
    ? ticks.filter((t) => t.utcMs >= preDragStartUtc && t.utcMs <= preDragEndUtc)
    : []
  const preDragMedianBytes = preDragTicks.length ? median(preDragTicks.map((t) => t.groupPwsBytes)) : null
  const preDragLast = preDragTicks.at(-1)

  const postAtSec = (sec) => {
    if (!Number.isFinite(lastReleaseUtc)) return null
    const target = lastReleaseUtc + sec * 1000
    const slice = ticks.filter((t) => t.utcMs >= target - 500 && t.utcMs <= target + 500)
    if (!slice.length) return null
    const med = median(slice.map((t) => t.groupPwsBytes))
    return { bytes: med, mb: Number((med / MB).toFixed(2)) }
  }

  const idle45to60 = Number.isFinite(lastReleaseUtc)
    ? ticks.filter((t) => t.utcMs >= lastReleaseUtc + 45000 && t.utcMs <= lastReleaseUtc + 60000)
    : []
  const idle45to60MedianBytes = idle45to60.length ? median(idle45to60.map((t) => t.groupPwsBytes)) : null

  const peakWindowRaw = Number.isFinite(peakTick.utcMs)
    ? ticks
      .filter((t) => Math.abs(t.utcMs - peakTick.utcMs) <= 1000)
      .map((t) => ({
        tickIndex: t.tickIndex,
        relSec: Number(((t.utcMs - (Number.isFinite(firstPressUtc) ? firstPressUtc : t.utcMs)) / 1000).toFixed(3)),
        groupMB: Number((t.groupPwsBytes / MB).toFixed(2)),
        rolesMB: Object.fromEntries(Object.entries((byTickRoles.get(t.tickIndex)?.pws) || {}).map(([k, v]) => [k, Number((v / MB).toFixed(2))])),
      }))
    : []

  // Frame interval classification (separate calibration from formal moves!)
  const frameTimes = drive.probeDump?.frameTimes || []
  const frameIntervals = []
  for (let i = 1; i < frameTimes.length; i++) {
    frameIntervals.push({ start: frameTimes[i - 1], end: frameTimes[i], dt: frameTimes[i] - frameTimes[i - 1] })
  }

  const calibrateWindows = []
  const moveWindows = []
  const reverseWindows = []
  const release0to500Windows = []
  const release500to2000Windows = []

  const gestures = Array.isArray(drive.gestures) ? drive.gestures : []
  for (const g of gestures) {
    if (g.phase === 'calibrate') {
      if (g.tPageStart != null && g.tPageEnd != null) calibrateWindows.push([g.tPageStart, g.tPageEnd])
      continue
    }
    if (g.tPageStart != null && g.tPageEnd != null) moveWindows.push([g.tPageStart, g.tPageEnd])
    if (g.tReverseStart != null) reverseWindows.push([g.tReverseStart, g.tReverseStart + 250])
    if (g.tRelease != null) {
      release0to500Windows.push([g.tRelease, g.tRelease + 500])
      release500to2000Windows.push([g.tRelease + 500, g.tRelease + 2000])
    }
  }

  const refreshHz = launch.display?.refreshRateHz || null
  const calibrateFrames = frameIntervals.filter((f) => overlapsAny(f.start, f.end, calibrateWindows))
  const moveFrames = frameIntervals.filter((f) => overlapsAny(f.start, f.end, moveWindows))
  const reverseFrames = frameIntervals.filter((f) => overlapsAny(f.start, f.end, reverseWindows))
  const rel0_500Frames = frameIntervals.filter((f) => overlapsAny(f.start, f.end, release0to500Windows))
  const rel500_2000Frames = frameIntervals.filter((f) => overlapsAny(f.start, f.end, release500to2000Windows))

  const worst10Frames = [...frameIntervals]
    .sort((a, b) => b.dt - a.dt)
    .slice(0, 10)
    .map((f) => ({
      startMs: Number(f.start.toFixed(2)),
      endMs: Number(f.end.toFixed(2)),
      dtMs: Number(f.dt.toFixed(2)),
      inCalibrate: overlapsAny(f.start, f.end, calibrateWindows),
      inMove: overlapsAny(f.start, f.end, moveWindows),
      inReverse250ms: overlapsAny(f.start, f.end, reverseWindows),
      inRelease0_500: overlapsAny(f.start, f.end, release0to500Windows),
    }))

  const reversalStallsOver100ms = reverseFrames.filter((f) => f.dt > 100).length

  // R1 per-lap peak summary
  const r1LapSummary = []
  const lapGroups = new Map()
  for (const g of gestures) {
    if (!g.lap || g.phase === 'hold-move' || g.phase === 'calibrate' || g.phase === 'burst') continue
    let arr = lapGroups.get(g.lap)
    if (!arr) { arr = []; lapGroups.set(g.lap, arr) }
    arr.push(g)
  }
  for (const [lap, segs] of lapGroups) {
    const tStart = parseUtc(segs[0].grabUtc) - 50
    const lastSeg = segs[segs.length - 1]
    const relTime = parseUtc(lastSeg.releaseUtc)
    const grabTime = parseUtc(lastSeg.grabUtc)
    const tEnd = (Number.isFinite(relTime) ? relTime : grabTime + (lastSeg.actualWallMs || 700)) + 650
    const lapTicks = ticks.filter((t) => t.utcMs >= tStart && t.utcMs <= tEnd)
    if (!lapTicks.length) continue
    let lapPeak = lapTicks[0]
    for (const t of lapTicks) if (t.groupPwsBytes > lapPeak.groupPwsBytes) lapPeak = t
    const lapRoles = byTickRoles.get(lapPeak.tickIndex)?.pws || {}
    const ledger = (drive.ledgers || []).find((l) => l.lap === lap) || null
    r1LapSummary.push({
      lap,
      phase: segs[0].phase,
      groupPeakMB: Number((lapPeak.groupPwsBytes / MB).toFixed(2)),
      rendererAtPeakMB: Number(((lapRoles.renderer || 0) / MB).toFixed(2)),
      groupPbPeakMB: Number((Math.max(...lapTicks.map((t) => t.groupPbBytes)) / MB).toFixed(2)),
      ledger: ledger?.ledger || null,
      domImgs: ledger?.imgs || null,
    })
  }

  // Include the load after each release, stopping at the next grab. The
  // final idle tail is still covered by the independent whole-run peak.
  const bursts = gestures.filter(g => g.phase === 'burst')
  const burstStations = bursts.map((g, index) => {
    const start = parseUtc(g.grabUtc)
    const release = parseUtc(g.releaseUtc)
    const end = index + 1 < bursts.length
      ? parseUtc(bursts[index + 1].grabUtc)
      : release + Math.max(100, g.covers?.elapsed ?? 0)
    let peak = null
    for (const tick of ticks) {
      if (tick.utcMs >= start && tick.utcMs < end && (!peak || tick.groupPwsBytes > peak.groupPwsBytes)) peak = tick
    }
    return {
      label: g.label, lap: g.lap, covers: g.covers ?? null, errorRows: g.errorRows,
      groupPeakMB: peak ? Number((peak.groupPwsBytes / MB).toFixed(2)) : null,
    }
  })

  // Strict validation gates (no missing field defaults to true!)
  const invalidReasons = []

  const driveOk = !drive.error && Boolean(drive.finishedAtUtc)
  if (!driveOk) invalidReasons.push(`driveError_or_unfinished: ${drive.error || 'missing finishedAtUtc'}`)

  const identityOk = Boolean(
    launch.exeSha256 &&
    launch.toolVersion &&
    launch.mode &&
    drive.expectedMode &&
    launch.mode === drive.expectedMode &&
    VALID_TRAJECTORIES.has(drive.trajectory),
  )
  if (!identityOk) {
    invalidReasons.push(`identity_missing_or_mismatch: exeSha=${Boolean(launch.exeSha256)}, toolVersion=${launch.toolVersion || 'missing'}, launchMode=${launch.mode}, expected=${drive.expectedMode}`)
  }

  const isLow = launch.mode === 'low'
  // Historical runs predate the split between heap tuning and device mode.
  const flagsMatch = 'hasCompactHeap' in launch
    ? launch.hasLowEndBrowserFlag === false && launch.hasCompactHeap === isLow
    : launch.hasLowEndBrowserFlag === isLow
  const modeVerified = Boolean(
    drive.webviewMemoryMode &&
    drive.webviewMemoryMode.forcedByHost === false &&
    flagsMatch &&
    drive.webviewMemoryMode.lowMemory === isLow &&
    drive.webviewMemoryMode.activeLowMemory === isLow,
  )
  if (!modeVerified) {
    invalidReasons.push(`mode_verification_failed: mode=${launch.mode}, flag=${launch.hasLowEndBrowserFlag}, ipc=${JSON.stringify(drive.webviewMemoryMode)}`)
  }

  const groupZeroTickCount = ticks.filter((t) => !Number.isFinite(t.groupPwsBytes) || t.groupPwsBytes <= 0).length
  const zeroValueCount = criticalZeroValueCount + groupZeroTickCount
  const samplerOk = Boolean(
    foreignPids.size === 0 &&
    ticks.length > 0 &&
    totalRoleRows > 0 &&
    allPostPressTicks.length > 0 &&
    maxActiveIntervalMs !== null &&
    maxActiveIntervalMs <= 100 &&
    criticalZeroValueCount === 0 &&
    groupZeroTickCount === 0,
  )
  if (!samplerOk) {
    if (foreignPids.size) invalidReasons.push(`foreign_process_count: ${foreignPids.size}`)
    invalidReasons.push(`sampler_invalid: ticks=${ticks.length}, postPressTicks=${allPostPressTicks.length}, maxIntervalMs=${maxActiveIntervalMs}, criticalZeros=${criticalZeroValueCount}, groupZeros=${groupZeroTickCount}, helperZeros=${helperZeroValueCount}`)
  }

  const criticalRolesOk = missingRoles.length === 0
  if (!criticalRolesOk) {
    invalidReasons.push(`missing_critical_roles: ${missingRoles.join(',')}`)
  }

  // Timestamps check
  const missingReleaseGestures = []
  for (const g of gestures) {
    if (g.phase === 'hold-move') {
      // Only the final hold-move leg triggers mouseReleased; intermediate legs have isReversal transition without release
      if (g.legIndex === 19 || g === gestures.filter((x) => x.phase === 'hold-move').at(-1)) {
        if (!Number.isFinite(parseUtc(g.releaseUtc)) || g.tRelease == null || !Number.isFinite(g.tRelease)) {
          missingReleaseGestures.push(g.label || 'final-hold-move')
        }
      }
      continue
    }
    if (g.phase === 'calibrate' && (g.label === 'calibrate-find-75' || g.label === 'calibrate-find-25' || String(g.label).startsWith('calibrate-verify-'))) {
      continue
    }
    if (g.phase === 'r4' && g.label === 'r4-5row-forward') continue
    if (!Number.isFinite(parseUtc(g.releaseUtc)) || g.tRelease == null || !Number.isFinite(g.tRelease)) {
      missingReleaseGestures.push(g.label || g.phase || 'unknown')
    }
  }
  const hasFinalReleaseMark = Boolean(drive.marks?.lastRelease || drive.marks?.lastReleaseUtc)
  const timestampsOk = Boolean(
    Number.isFinite(firstPressUtc) &&
    Number.isFinite(lastReleaseUtc) &&
    lastReleaseUtc >= firstPressUtc &&
    hasFinalReleaseMark &&
    missingReleaseGestures.length === 0,
  )
  if (!timestampsOk) {
    invalidReasons.push(`timestamps_invalid: firstPress=${Number.isFinite(firstPressUtc)}, lastRelease=${Number.isFinite(lastReleaseUtc)}, missingRelease=${missingReleaseGestures.join(',')}`)
  }

  const reqPostMs = Number(requiredPostIdleMs ?? drive.postIdleMs ?? launch.runParams?.postIdleMs ?? 60000)
  const coverageActualMs = lastTickUtc !== null && Number.isFinite(lastReleaseUtc) ? lastTickUtc - lastReleaseUtc : null
  const coverageOk = Boolean(coverageActualMs !== null && coverageActualMs >= (reqPostMs - 1000))
  const coverage60sOk = Boolean(coverageActualMs !== null && coverageActualMs >= 59000)
  if (!coverageOk) {
    invalidReasons.push(`coverage_short: actualMs=${coverageActualMs}, requiredMs=${reqPostMs}`)
  }

  const posBefore = drive.playbackBefore?.t1?.positionMs ?? drive.playbackBefore?.t0?.positionMs
  const playbackOk = ['R5-browse', 'R6-browse'].includes(drive.trajectory)
    ? Boolean(drive.playbackBefore?.t0?.phase && drive.playbackAfter?.phase &&
      drive.playbackBefore.t0.phase !== 'playing' && drive.playbackAfter.phase !== 'playing')
    : Boolean(
    drive.playbackBefore?.t0?.phase === 'playing' &&
    drive.playbackAfter?.phase === 'playing' &&
    drive.playbackBefore?.t0?.currentTrackId &&
    drive.playbackAfter?.currentTrackId === drive.playbackBefore?.t0?.currentTrackId &&
    Number.isFinite(Number(posBefore)) &&
    Number.isFinite(Number(drive.playbackAfter?.positionMs)) &&
    Number(drive.playbackAfter.positionMs) > Number(posBefore),
  )
  if (!playbackOk) {
    invalidReasons.push(`playback_invalid: before=${drive.playbackBefore?.t0?.phase}/${posBefore}, after=${drive.playbackAfter?.phase}/${drive.playbackAfter?.positionMs}`)
  }

  // Endpoints check
  let endpointsOk = false
  let r2InputValid = false
  let productLagDetected = false
  let maxEndpointErrorRows = null
  let maxEndpointErrorAtSendEndRows = null
  let maxCatchUpDelayMs = null
  let maxTurnaroundLatencyMs = null
  let overHalfRowCount = 0
  const r2Endpoints = []

  if (drive.trajectory === 'R2-40' || drive.trajectory === 'R2-20') {
    const holdMoves = gestures.filter((g) => g.phase === 'hold-move')
    const reversalCount = holdMoves.filter((g) => g.isReversal).length
    const calOk = Boolean(
      drive.r2Calibration &&
      drive.r2Calibration.verified === true &&
      Number.isFinite(drive.r2Calibration.verifyErr25Rows) &&
      Number.isFinite(drive.r2Calibration.verifyErr75Rows) &&
      drive.r2Calibration.verifyErr25Rows <= 0.5 &&
      drive.r2Calibration.verifyErr75Rows <= 0.5,
    )
    const badEndpoints = []
    for (const g of holdMoves) {
      const err = typeof g.errorRows === 'number' && Number.isFinite(g.errorRows) ? g.errorRows : null
      const errSend = typeof g.errorRowsAtSendEnd === 'number' && Number.isFinite(g.errorRowsAtSendEnd) ? g.errorRowsAtSendEnd : null
      const catchUp = typeof g.catchUpDelayMs === 'number' && Number.isFinite(g.catchUpDelayMs) ? g.catchUpDelayMs : null
      const turnLat = typeof g.turnaroundLatencyMs === 'number' && Number.isFinite(g.turnaroundLatencyMs) ? g.turnaroundLatencyMs : null
      if (err !== null && (maxEndpointErrorRows === null || err > maxEndpointErrorRows)) maxEndpointErrorRows = err
      if (errSend !== null && (maxEndpointErrorAtSendEndRows === null || errSend > maxEndpointErrorAtSendEndRows)) maxEndpointErrorAtSendEndRows = errSend
      if (catchUp !== null && (maxCatchUpDelayMs === null || catchUp > maxCatchUpDelayMs)) maxCatchUpDelayMs = catchUp
      if (turnLat !== null && (maxTurnaroundLatencyMs === null || Math.abs(turnLat) > maxTurnaroundLatencyMs)) maxTurnaroundLatencyMs = Math.abs(turnLat)
      if (err === null || err > 0.5) badEndpoints.push({ label: g.label, err, catchUpDelayMs: g.catchUpDelayMs ?? null })
      r2Endpoints.push({
        label: g.label,
        lap: g.lap,
        dir: g.dir,
        interLegGapMs: g.interLegGapMs ?? null,
        scrollTopAtSendEnd: g.scrollTopAtSendEnd ?? null,
        errorRowsAtSendEnd: errSend,
        scrollTop: g.scrollTop ?? null,
        turnaroundLatencyMs: turnLat,
        targetTop: g.targetTop ?? null,
        errorRows: err,
        catchUpDelayMs: g.catchUpDelayMs ?? null,
      })
    }
    overHalfRowCount = badEndpoints.length
    if (calOk && badEndpoints.some((b) => b.err !== null)) {
      productLagDetected = true
    }
    r2InputValid = Boolean(holdMoves.length === 20 && reversalCount === 19 && calOk && r2Endpoints.every((e) => e.scrollTop !== null))
    endpointsOk = Boolean(r2InputValid && badEndpoints.length === 0)
    if (!endpointsOk) {
      invalidReasons.push(`r2_endpoints_invalid: count=${holdMoves.length}, reversals=${reversalCount}, calOk=${calOk}, overHalfRow=${badEndpoints.length}, maxErrRows=${maxEndpointErrorRows}, productLag=${productLagDetected}`)
    }
  } else if (['R1', 'R5', 'R5-browse', 'R6', 'R6-browse'].includes(drive.trajectory)) {
    const formalMoves = gestures.filter((g) => g.phase !== 'calibrate')
    const badMoves = []
    for (const g of formalMoves) {
      const err = typeof g.errorRows === 'number' && Number.isFinite(g.errorRows) ? g.errorRows : null
      if (err !== null && (maxEndpointErrorRows === null || err > maxEndpointErrorRows)) maxEndpointErrorRows = err
      if (err === null || err > 0.5) badMoves.push({ label: g.label, err })
    }
    const burst = drive.trajectory !== 'R1'
    endpointsOk = formalMoves.length > 0 && badMoves.length === 0 &&
      (!burst || (formalMoves.length === drive.laps * 14 && formalMoves.every(g => g.phase === 'burst')))
    if (drive.shiftTargets) {
      for (const field of ['targetTop', 'scrollTop']) {
        const positions = new Set(formalMoves.map(g => g[field]).filter(Number.isFinite))
        if (positions.size !== formalMoves.length) {
          endpointsOk = false
          invalidReasons.push(`shifted_${field}_distinct: ${positions.size}/${formalMoves.length}`)
        }
      }
    }
    if (drive.trajectory.startsWith('R6')) {
      const incomplete = formalMoves.filter(g => !g.covers?.ready || !g.covers.total || g.covers.missing ||
        g.covers.shown + g.covers.empty !== g.covers.total)
      if (incomplete.length) {
        endpointsOk = false
        invalidReasons.push(`covers_incomplete: ${incomplete.length}`)
      }
    }
    if (!endpointsOk) {
      invalidReasons.push(`${drive.trajectory.toLowerCase()}_endpoints_invalid: count=${formalMoves.length}, bad=${badMoves.length}, maxErrRows=${maxEndpointErrorRows}`)
    }
  } else if (drive.trajectory === 'R3') {
    const stations = Array.isArray(drive.stations) ? drive.stations : []
    const fvCount = stations.filter((s) => s.pass === 'first-visit').length
    const rvCount = stations.filter((s) => s.pass === 'revisit').length
    const overlapCount = drive.marks?.r3FirstVisitOverlapCount
    const stationGestures = gestures.filter((g) => g.phase === 'first-visit' || g.phase === 'revisit')
    const badStationGestures = []
    for (const g of stationGestures) {
      const err = typeof g.errorRows === 'number' && Number.isFinite(g.errorRows) ? g.errorRows : null
      if (err !== null && (maxEndpointErrorRows === null || err > maxEndpointErrorRows)) maxEndpointErrorRows = err
      if (err === null || err > 0.5) badStationGestures.push(g.label)
    }
    const deadlinesOk = stations.every((s) =>
      [0, 500, 650, 1000, 2000].every((dl) => s.checkpoints?.[dl] && Number(s.checkpoints[dl].total) > 0),
    )
    endpointsOk = Boolean(
      fvCount === 6 &&
      rvCount === 6 &&
      overlapCount === 0 &&
      stationGestures.length === 12 &&
      badStationGestures.length === 0 &&
      deadlinesOk,
    )
    if (!endpointsOk) {
      invalidReasons.push(`r3_invalid: firstVisit=${fvCount}, revisit=${rvCount}, overlap=${overlapCount}, deadlinesOk=${deadlinesOk}, badGestures=${badStationGestures.length}`)
    }
  } else if (drive.trajectory === 'R4') {
    const formalMoves = gestures.filter((g) => g.phase !== 'calibrate')
    endpointsOk = Boolean(formalMoves.length > 0 && formalMoves.every((g) => typeof g.errorRows === 'number' && g.errorRows <= 0.5))
    if (!endpointsOk) invalidReasons.push('r4_endpoints_invalid')
  } else {
    invalidReasons.push(`unknown_trajectory: ${drive.trajectory}`)
  }

  const isR2 = drive.trajectory === 'R2-40' || drive.trajectory === 'R2-20'
  const toolInputValid = Boolean(
    driveOk &&
    identityOk &&
    modeVerified &&
    samplerOk &&
    criticalRolesOk &&
    timestampsOk &&
    coverageOk &&
    playbackOk &&
    (isR2 ? r2InputValid : endpointsOk),
  )

  const overallValid = Boolean(toolInputValid && endpointsOk)

  const computedIdentityKey = launch.runIdentityKey || drive.runIdentityKey || (
    launch.exeSha256 && launch.toolVersion
      ? computeRunIdentityKey({
        exeSha256: launch.exeSha256,
        toolVersion: launch.toolVersion,
        mode: launch.mode,
        cacheSeed: launch.cacheSeed,
        trajectory: drive.trajectory,
        preDragMs: drive.preDragMs ?? launch.runParams?.preDragMs ?? 15000,
        postIdleMs: drive.postIdleMs ?? launch.runParams?.postIdleMs ?? 60000,
        laps: drive.laps ?? launch.runParams?.laps ?? 10,
        warmup: drive.warmup ?? launch.runParams?.warmup ?? 2,
        repeatIndex: launch.repeatIndex ?? drive.repeatIndex ?? 1,
      })
      : null
  )

  const r6 = summarizeR6(drive, overallValid, peakTick.groupPwsBytes, frameIntervals, refreshHz)
  if (r6) r6.lapMemory = burstLapMemory(gestures, ticks, byTickRoles)
  const summary = {
    runDir: dir,
    runIdentityKey: computedIdentityKey,
    toolVersion: launch.toolVersion || drive.toolVersion || null,
    exeSha256: launch.exeSha256 || null,
    repeatIndex: launch.repeatIndex ?? drive.repeatIndex ?? null,
    mode: launch.mode,
    cacheSeed: launch.cacheSeed,
    trajectory: drive.trajectory,
    probeMode: drive.probeMode,
    valid: {
      overall: overallValid,
      toolInputValid,
      driveOk,
      identityOk,
      modeVerified,
      samplerOk,
      criticalRolesOk,
      timestampsOk,
      coverageOk,
      coverage60sOk,
      playbackOk,
      endpointsOk,
      productLagDetected,
      overHalfRowCount,
      maxActiveIntervalMs,
      zeroValueCount,
      criticalZeroValueCount,
      groupZeroTickCount,
      helperZeroValueCount,
      missingRoles,
      coverageActualSec: coverageActualMs !== null ? Number((coverageActualMs / 1000).toFixed(2)) : null,
      maxEndpointErrorRows: maxEndpointErrorRows !== null ? Number(maxEndpointErrorRows.toFixed(4)) : null,
      maxEndpointErrorAtSendEndRows: maxEndpointErrorAtSendEndRows !== null ? Number(maxEndpointErrorAtSendEndRows.toFixed(4)) : null,
      maxCatchUpDelayMs: maxCatchUpDelayMs !== null ? Number(maxCatchUpDelayMs.toFixed(2)) : null,
      maxTurnaroundLatencyMs: maxTurnaroundLatencyMs !== null ? Number(maxTurnaroundLatencyMs.toFixed(2)) : null,
      invalidReasons,
    },
    memoryMB: {
      unit: 'decimal MB (1e6 bytes)',
      targetMB: 500,
      peakGroupBytes: peakTick.groupPwsBytes,
      peakGroupMB: Number((peakTick.groupPwsBytes / MB).toFixed(2)),
      peakGroupMiB: Number((peakTick.groupPwsBytes / MiB).toFixed(2)),
      gapTo500MB: Number(((peakTick.groupPwsBytes - TARGET_BYTES) / MB).toFixed(2)),
      pass500MB: peakTick.groupPwsBytes <= TARGET_BYTES,
      peakRelSec: Number.isFinite(firstPressUtc) && Number.isFinite(peakTick.utcMs)
        ? Number(((peakTick.utcMs - firstPressUtc) / 1000).toFixed(3))
        : null,
      peakRolesMB: Object.fromEntries(Object.entries(peakRoles.pws).map(([k, v]) => [k, Number((v / MB).toFixed(2))])),
      peakPrivateBytesGroupMB: Number((peakTick.groupPbBytes / MB).toFixed(2)),
      coldStartMB: coldStartTick ? Number((coldStartTick.groupPwsBytes / MB).toFixed(2)) : null,
      playlistOpenedMB: openedTick ? Number((openedTick.groupPwsBytes / MB).toFixed(2)) : null,
      preDragMedianMB: preDragMedianBytes != null ? Number((preDragMedianBytes / MB).toFixed(2)) : null,
      preDragLastTickIndex: preDragLast?.tickIndex ?? null,
      preDragLastRolesBytes: byTickRoles.get(preDragLast?.tickIndex)?.pws ?? null,
      activeDeltaMB: preDragMedianBytes != null ? Number(((peakTick.groupPwsBytes - preDragMedianBytes) / MB).toFixed(2)) : null,
      postRelease2s: postAtSec(2),
      postRelease15s: postAtSec(15),
      postRelease30s: postAtSec(30),
      postRelease60s: postAtSec(60),
      idle45to60MedianMB: idle45to60MedianBytes != null ? Number((idle45to60MedianBytes / MB).toFixed(2)) : null,
      peakWindowRaw,
    },
    frames: {
      refreshRateHz: refreshHz,
      refreshCycleMs: refreshHz ? Number((1000 / refreshHz).toFixed(3)) : null,
      calibrate: summarizeFrames(calibrateFrames, refreshHz),
      move: summarizeFrames(moveFrames, refreshHz),
      reverse250ms: summarizeFrames(reverseFrames, refreshHz),
      release0_500ms: summarizeFrames(rel0_500Frames, refreshHz),
      release500_2000ms: summarizeFrames(rel500_2000Frames, refreshHz),
      reversalStallsOver100ms,
      worst10Frames,
    },
    r2Calibration: drive.r2Calibration || null,
    r6,
    movingCovers: summarizeMovingCovers(drive.movingCovers),
    r2Endpoints,
    r1LapSummary,
    burstStations,
    postReleaseCheckpoints: drive.postReleaseCheckpoints || [],
    r3Stations: (drive.stations || []).map((s) => ({
      pass: s.pass,
      stationIndex: s.stationIndex,
      fraction: s.fraction,
      summary: Object.fromEntries(Object.entries(s.checkpoints).map(([dl, cp]) => [dl, {
        total: cp.total,
        loaded: cp.loaded,
        opaque: cp.opaque,
        opaquePct: cp.total ? Number(((cp.opaque / cp.total) * 100).toFixed(1)) : 0,
        missingDom: cp.missingDom ?? null,
        uniqueLoadedSrcCount: cp.uniqueLoadedSrcCount ?? null,
        coverTotal: cp.coverTotal ?? null,
        coverLoaded: cp.coverLoaded ?? null,
        coverOpaque: cp.coverOpaque ?? null,
        coverOpaquePct: cp.coverTotal ? Number(((cp.coverOpaque / cp.coverTotal) * 100).toFixed(1)) : null,
      }])),
    })),
  }

  if (writeSummary) {
    writeFileSync(join(dir, 'summary.json'), JSON.stringify(summary, null, 2))
  }
  return summary
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const dirIdx = args.indexOf('--dir')
  if (dirIdx < 0 || !args[dirIdx + 1]) throw new Error('Usage: node analyze-run.mjs --dir <runDir> [--no-write]')
  const noWrite = args.includes('--no-write')
  const summary = analyzeRunDir(args[dirIdx + 1], { writeSummary: !noWrite })
  console.log(JSON.stringify({
    mode: summary.mode,
    trajectory: summary.trajectory,
    valid: summary.valid,
    peakGroupMB: summary.memoryMB.peakGroupMB,
    peakRolesMB: summary.memoryMB.peakRolesMB,
    moveP95: summary.frames.move.p95Ms,
    moveP99: summary.frames.move.p99Ms,
    moveOver50Pct: summary.frames.move.over50Pct,
    reversalStallsOver100ms: summary.frames.reversalStallsOver100ms,
  }, null, 2))
}
