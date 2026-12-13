import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const dir = resolve(process.argv[2])
const drive = JSON.parse(readFileSync(join(dir, 'drive.json'), 'utf8').replace(/^\uFEFF/, ''))
const trace = (drive.probeDump?.p2Trace || []).slice().sort((a, b) => a.t - b.t)

const publishes = trace.filter((e) => e.k === 'publish')
const demands = trace.filter((e) => e.k === 'demand')
const dispatches = trace.filter((e) => e.k === 'dispatch')
const pathRets = trace.filter((e) => e.k === 'pathRet')
const notifieds = trace.filter((e) => e.k === 'notified')
const imgAccepts = trace.filter((e) => e.k === 'imgAccept' && e.id)

const byIdEvents = (list) => {
  const m = new Map()
  for (const ev of list) {
    if (!ev.id) continue
    let arr = m.get(ev.id)
    if (!arr) { arr = []; m.set(ev.id, arr) }
    arr.push(ev)
  }
  return m
}

const dispatchById = byIdEvents(dispatches)
const pathRetById = byIdEvents(pathRets)
const notifiedById = byIdEvents(notifieds)
const acceptById = byIdEvents(imgAccepts)

const median = (arr) => {
  if (!arr.length) return null
  const s = [...arr].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return Number((s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2).toFixed(2))
}

const stationGestures = (drive.gestures || []).filter((g) => g.phase === 'first-visit' || g.phase === 'revisit')
const stations = drive.stations || []

const report = []
for (let si = 0; si < stations.length; si++) {
  const st = stations[si]
  const sg = stationGestures[si]
  if (!st || !sg) continue
  const t0 = sg.tRelease
  const gStart = sg.tPageStart ?? (t0 - 600)
  const cp500 = st.checkpoints?.[500]
  const cp1000 = st.checkpoints?.[1000]
  const cp2000 = st.checkpoints?.[2000]
  const confirmedEmpty = new Set((cp2000?.cards || []).filter((c) => c.coverState === 'empty' || c.unavailable).map((c) => c.id))

  const settledPub = publishes.find((p) => p.t >= t0 - 200 && p.scrollingFast === false &&
    (cp500?.cards || []).some((c) => p.visIds?.includes(c.id)))
  const settledPubAfterZero = publishes.find((p) => p.t >= gStart && p.scrollingFast === false &&
    (cp500?.cards || []).filter((c) => p.visIds?.includes(c.id)).length >= 10)
  const stationPub = settledPubAfterZero || settledPub

  const countsAt = (cp, horizonMs) => {
    const tCut = t0 + horizonMs
    const buckets = {
      totalWithCover: 0,
      alreadyOpaque: 0,
      unmounted: 0,
      notPublishedOrFastGated: 0,
      queuedWaitingSlot: 0,
      inNativeRead: 0,
      inPredecode: 0,
      notifiedWaitingImgAccept: 0,
      loadedWaitingFadeOpacity: 0,
      other: 0,
    }
    const dispatchRel = []
    const pathRetRel = []
    const notifiedRel = []
    const acceptRel = []

    for (const card of cp?.cards || []) {
      if (confirmedEmpty.has(card.id)) continue
      buckets.totalWithCover += 1
      const id = card.id
      const firstAfter = (arr) => arr?.find((e) => e.t >= gStart && e.t <= tCut) || arr?.find((e) => e.t >= t0 - 5000 && e.t <= tCut)
      const dEv = firstAfter(dispatchById.get(id))
      const pEv = firstAfter(pathRetById.get(id))
      const nEv = firstAfter(notifiedById.get(id))
      const aEv = firstAfter(acceptById.get(id))
      if (dEv && dEv.t >= gStart) dispatchRel.push(dEv.t - t0)
      if (pEv && pEv.t >= gStart) pathRetRel.push(pEv.t - t0)
      if (nEv && nEv.t >= gStart) notifiedRel.push(nEv.t - t0)
      if (aEv && aEv.t >= gStart) acceptRel.push(aEv.t - t0)

      if (card.opaque) {
        buckets.alreadyOpaque += 1
        continue
      }
      if (!card.mounted) {
        buckets.unmounted += 1
      } else if (card.loaded && !card.opaque) {
        buckets.loadedWaitingFadeOpacity += 1
      } else if (nEv) {
        buckets.notifiedWaitingImgAccept += 1
      } else if (pEv) {
        buckets.inPredecode += 1
      } else if (dEv) {
        buckets.inNativeRead += 1
      } else {
        const queuedDem = demands.find((dm) => dm.t >= gStart && dm.t <= tCut && dm.requiredIds?.includes(id))
        if (queuedDem && !queuedDem.scrollingFast) {
          buckets.queuedWaitingSlot += 1
        } else {
          buckets.notPublishedOrFastGated += 1
        }
      }
    }
    return {
      buckets,
      timingMedianMs: {
        dispatch: median(dispatchRel),
        pathRet: median(pathRetRel),
        notified: median(notifiedRel),
        imgAccept: median(acceptRel),
      },
    }
  }

  report.push({
    stationIndex: si,
    pass: st.pass,
    subIndex: st.stationIndex,
    fraction: st.fraction,
    settledPublishRelMs: stationPub ? Number((stationPub.t - t0).toFixed(2)) : null,
    at500ms: countsAt(cp500, 500 + (cp500?.deviationMs ?? 0)),
    at1000ms: countsAt(cp1000, 1000 + (cp1000?.deviationMs ?? 0)),
  })
}

const sumBuckets = (rows, key) => {
  const tot = {}
  for (const r of rows) {
    for (const [k, v] of Object.entries(r[key].buckets)) {
      tot[k] = (tot[k] || 0) + v
    }
  }
  return tot
}

const out = {
  dir,
  mode: drive.expectedMode,
  traceEvents: trace.length,
  summaryAll12: {
    at500ms: sumBuckets(report, 'at500ms'),
    at1000ms: sumBuckets(report, 'at1000ms'),
  },
  summaryExclStation0: {
    at500ms: sumBuckets(report.slice(1), 'at500ms'),
    at1000ms: sumBuckets(report.slice(1), 'at1000ms'),
  },
  stations: report,
}
writeFileSync(join(dir, 'p2-trace-analysis.json'), JSON.stringify(out, null, 2))
console.log(JSON.stringify({
  mode: out.mode,
  traceEvents: out.traceEvents,
  all12_500ms: out.summaryAll12.at500ms,
  excl0_500ms: out.summaryExclStation0.at500ms,
  excl0_1000ms: out.summaryExclStation0.at1000ms,
  station0SettledPubRelMs: report[0]?.settledPublishRelMs,
  stationsMedianSettledPubRelMs: median(report.map((r) => r.settledPublishRelMs).filter((v) => v != null)),
  stationsMedianDispatchMs: median(report.map((r) => r.at500ms.timingMedianMs.dispatch).filter((v) => v != null)),
  stationsMedianPathRetMs: median(report.map((r) => r.at500ms.timingMedianMs.pathRet).filter((v) => v != null)),
  stationsMedianNotifiedMs: median(report.map((r) => r.at500ms.timingMedianMs.notified).filter((v) => v != null)),
}, null, 2))
