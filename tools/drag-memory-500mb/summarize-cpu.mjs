import fs from 'node:fs'
import path from 'node:path'
import { cpus } from 'node:os'

const LOGICAL_THREADS = cpus().length
const WINDOW_MS = 1000

function parseCsvTicks(csvPath) {
  const lines = fs.readFileSync(csvPath, 'utf8').trim().split(/\r?\n/)
  const ticks = new Map()
  for (let i = 1; i < lines.length; i += 1) {
    const parts = lines[i].split(',')
    if (parts.length < 7) continue
    const utcMs = Number(parts[1])
    const pid = parts[2]
    const role = parts[4]
    const cpuMs = Number(parts[5])
    const tick = Number(parts[6])
    let entry = ticks.get(tick)
    if (!entry) {
      entry = { tick, utcMs, byPid: new Map() }
      ticks.set(tick, entry)
    }
    entry.utcMs = utcMs
    entry.byPid.set(pid, { role, cpuMs })
  }
  return [...ticks.values()].sort((a, b) => a.tick - b.tick)
}

function toUtcMs(drive, pageMs) {
  const sync = drive.clockSyncStart
  if (!sync || typeof pageMs !== 'number') return null
  return sync.hostUtcMs + (pageMs - sync.pageMs)
}

function summarizeWindow(ticks, startUtcMs, endUtcMs, earliestAnchor = -Infinity) {
  const samples = []
  let left = 0
  for (let right = 0; right < ticks.length; right += 1) {
    const tRight = ticks[right]
    if (tRight.utcMs < startUtcMs || tRight.utcMs > endUtcMs) continue
    while (left < right && (tRight.utcMs - ticks[left].utcMs) > WINDOW_MS + 150) left += 1
    let anchor = left
    while (anchor < right && (tRight.utcMs - ticks[anchor + 1].utcMs) >= WINDOW_MS - 50) anchor += 1
    const tLeft = ticks[anchor]
    if (tLeft.utcMs < earliestAnchor) continue
    const dt = tRight.utcMs - tLeft.utcMs
    if (dt < 750) continue
    const roles = { renderer: 0, gpu: 0, browser: 0, app: 0, utility: 0, crashpad: 0 }
    let tot = 0
    for (const [pid, cur] of tRight.byPid.entries()) {
      const prev = tLeft.byPid.get(pid)
      if (!prev) continue
      const dCpu = Math.max(0, cur.cpuMs - prev.cpuMs)
      const pct = (dCpu / (dt * LOGICAL_THREADS)) * 100
      tot += pct
      roles[cur.role] = (roles[cur.role] || 0) + pct
    }
    samples.push({ tot, ...roles, utcMs: tRight.utcMs })
  }
  if (!samples.length) return null
  const peak = samples.reduce((best, s) => s.tot > best.tot ? s : best)
  return { n: samples.length, ...Object.fromEntries(Object.entries(peak).map(([k, v]) => [k, +v.toFixed(2)])) }
}

// Same ~1 s process-time proxy as round 35. Run on the measurement host.
// Refuse incomplete samples instead of counting a missing PID as idle.
for (const dir of process.argv.slice(2)) {
  const drive = JSON.parse(fs.readFileSync(path.join(dir, 'drive.json'), 'utf8'))
  const ticks = parseCsvTicks(path.join(dir, 'cpu.csv'))
  const start = toUtcMs(drive, drive.gestures[0].tPageStart)
  const click = toUtcMs(drive, drive.firstScreen?.tPageStart)
  const end = toUtcMs(drive, drive.gestures.at(-1).tPageEnd)
  const revisit = toUtcMs(drive, drive.gestures.find(g => g.lap === 1)?.tPageStart)
  // The integrated sampler can start just before the click. Keep valid drag
  // data, but don't report an opening peak without a full lead-in.
  const hasClick = click !== null && ticks[0]?.utcMs <= click - 1000
  const from = hasClick ? click : start
  const active = ticks.filter(t => t.utcMs >= from - 1200 && t.utcMs <= end + 300)
  if (!active.length || active[0].utcMs > from - 750 || active.at(-1).utcMs < end) throw Error('CPU coverage incomplete')
  const spans = new Map()
  for (const row of fs.readFileSync(path.join(dir, 'memory.csv'), 'utf8').trim().split(/\r?\n/).slice(1)) {
    const [, utc, pid] = row.split(',')
    if (!spans.has(pid)) spans.set(pid, { first: +utc })
    spans.get(pid).last = +utc
  }
  // Memory capture can begin after the external CPU sampler. Processes
  // present in its first snapshot aren't necessarily newly spawned.
  const firstSnapshot = Math.min(...Array.from(spans.values(), s => s.first))
  const transient = [...spans].filter(([, s]) => s.first <= end && s.last >= from &&
    (s.first > Math.max(firstSnapshot, from - 750) || s.last < end)).map(([pid]) => pid)
  for (const [i, t] of active.entries()) {
    if ((i && t.utcMs - active[i - 1].utcMs > 400) ||
      [...t.byPid.keys()].some(pid => !spans.has(pid)) ||
      [...spans].some(([pid, s]) => t.utcMs >= s.first && t.utcMs <= s.last &&
        !Number.isFinite(t.byPid.get(pid)?.cpuMs))) throw Error('CPU gap or PID mismatch at ' + t.utcMs)
  }
  // As in round 35, only matching endpoints contribute. Flag short-lived
  // processes explicitly since their CPU may not span a complete window.
  console.log(JSON.stringify({ dir, threads: LOGICAL_THREADS, pids: [...spans.keys()], transient,
    clickFirstSecond: hasClick ? summarizeWindow(ticks, click, Math.min(start, click + WINDOW_MS)) : null,
    all: summarizeWindow(ticks, start, end),
    first: summarizeWindow(ticks, start, revisit ?? end),
    // Preserve the previous end-time grouping for historical comparisons.
    // A peak just after lap 1 can still include most of a cold window.
    later: revisit ? summarizeWindow(ticks, revisit, end) : null,
    revisitOnly: revisit ? summarizeWindow(ticks, revisit, end, revisit) : null }))
}
