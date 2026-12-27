export type PlaylistArtworkDirection = -1 | 0 | 1

// IDs are ordered from the trailing edge towards the entering row. During
// a thumb sweep, prefer the newest row that survived two viewport reports.
// A disjoint jump leaves no useful work until the next report or release.
export function retainedSweepIds(previous: readonly string[], visible: readonly string[], columns: number) {
  if (!previous.length || !visible.length || columns < 1) return undefined
  const entering = previous.slice(-columns)
  const retained = entering.filter(id => visible.includes(id))
  return retained.length ? retained : undefined
}

export type PlaylistArtworkOrderEntry = {
  rowTop: number
  domIndex: number
  inViewport: boolean
  viewportDistance: number
  side: -1 | 0 | 1
}

// A measured grid already knows the contiguous range for each row. DOM
// fallback measurements can instead refer to individual, noncontiguous IDs.
export type PlaylistArtworkOrderInput = PlaylistArtworkOrderEntry & (
  { endIndex: number } | { trackId: string }
)

export function playlistArtworkTrackIds(
  entries: readonly PlaylistArtworkOrderInput[],
  tracks: readonly { id: string }[],
  direction: PlaylistArtworkDirection,
  metadataOnly: boolean,
) {
  const visibleTrackIds: string[] = []
  const prefetchTrackIds: string[] = []
  for (const entry of orderPlaylistArtworkRows(entries, direction)) {
    const ids = metadataOnly || entry.inViewport ? visibleTrackIds : prefetchTrackIds
    if ('trackId' in entry) {
      ids.push(entry.trackId)
      continue
    }
    for (let index = entry.domIndex; index < entry.endIndex; index++) {
      const track = tracks[index]
      if (track) ids.push(track.id)
    }
  }
  return { visibleTrackIds, prefetchTrackIds }
}

/**
 * Direction is the last nonzero scrollTop delta. The reference presents rows
 * bottom-first after a decrease, top-first after an increase. This is row
 * admission order, never a transform or a delay imposed on a ready image.
 */
export function orderPlaylistArtworkRows<T extends PlaylistArtworkOrderEntry>(
  entries: readonly T[],
  direction: PlaylistArtworkDirection,
): T[] {
  // PlaylistPanel already walks DOM order. Other views can report the same
  // track from several nodes, so retain stable sorting for unordered input.
  const ordered = entries.some((entry, i) => i > 0 && entry.domIndex < entries[i - 1].domIndex)
    ? [...entries].sort((left, right) => left.domIndex - right.domIndex)
    : entries
  const rows: { start: number; end: number; top: number; first: number; visible: boolean; distance: number; side: -1 | 0 | 1 }[] = []
  for (let i = 0; i < ordered.length; i++) {
    const entry = ordered[i]
    const previous = rows[rows.length - 1]
    if (previous && Math.abs(previous.top - entry.rowTop) < 1) {
      previous.end = i + 1
      previous.visible ||= entry.inViewport
      previous.distance = Math.min(previous.distance, entry.viewportDistance)
    } else rows.push({ start: i, end: i + 1, top: entry.rowTop, first: entry.domIndex,
      visible: entry.inViewport, distance: entry.viewportDistance, side: entry.side })
  }
  rows.sort((left, right) => {
    if (left.visible !== right.visible) return Number(right.visible) - Number(left.visible)
    if (left.visible) return (direction ? direction * (left.top - right.top) : 0) || left.first - right.first
    // Prefetch follows actual travel, separately from the visible row order.
    const leftAhead = direction !== 0 && left.side === direction
    const rightAhead = direction !== 0 && right.side === direction
    return Number(rightAhead) - Number(leftAhead) || left.distance - right.distance || left.first - right.first
  })
  const result = new Array<T>(ordered.length)
  let next = 0
  for (const row of rows) {
    for (let i = row.start; i < row.end; i++) result[next++] = ordered[i]
  }
  return result
}
