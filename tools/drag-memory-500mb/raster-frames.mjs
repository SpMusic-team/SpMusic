// A fast repeat on one layer is a candidate for investigation. Neither the
// layer nor a reused tile address proves that the pixels were unchanged.
export function summarizeRasterFrames(events) {
  const layers = new Map()
  let ungroupedTasks = 0
  for (const event of events) {
    if (event.name !== 'RasterTask' || event.ph !== 'X') continue
    const tile = event.args?.tileData
    if (tile?.layerId == null || tile.sourceFrameNumber == null || !Number.isFinite(event.ts)) {
      ungroupedTasks++
      continue
    }
    const key = event.pid + ':' + tile.layerId
    if (!layers.has(key)) layers.set(key, new Map())
    const frames = layers.get(key)
    const frame = tile.sourceFrameNumber
    if (!frames.has(frame)) frames.set(frame, { start: event.ts, tasks: [], ids: new Set() })
    const group = frames.get(frame)
    group.start = Math.min(group.start, event.ts)
    const id = tile.tileId?.id_ref
    if (id != null) group.ids.add(id)
    group.tasks.push({ id, cpu: event.tdur })
  }

  const bucket = () => ({
    groups: 0, tasks: 0, threadUs: 0, missingThreadTime: 0,
    comparableIds: 0, idsSeenInPreviousGroup: 0,
  })
  const intervals = { first: bucket(), under40ms: bucket(), from40to120ms: bucket(), atLeast120ms: bucket() }
  for (const frames of layers.values()) {
    let previous
    for (const group of [...frames.values()].sort((a, b) => a.start - b.start)) {
      const gap = previous ? group.start - previous.start : null
      const stats = gap === null ? intervals.first
        : gap < 40000 ? intervals.under40ms
        : gap < 120000 ? intervals.from40to120ms : intervals.atLeast120ms
      stats.groups++
      for (const { id, cpu } of group.tasks) {
        stats.tasks++
        if (Number.isFinite(cpu) && cpu >= 0) stats.threadUs += cpu
        else stats.missingThreadTime++
        if (previous?.ids.size && id != null) {
          stats.comparableIds++
          if (previous.ids.has(id)) stats.idsSeenInPreviousGroup++
        }
      }
      previous = group
    }
  }
  return { layers: layers.size, ungroupedTasks, intervals }
}
