import type { PlaylistTrackItemViewModel } from './playerUiViewModel'

/** Keep unchanged presentation rows shared when a single thumbnail arrives. */
export function sharePlaylistTrackRows(
  previous: PlaylistTrackItemViewModel[],
  next: PlaylistTrackItemViewModel[],
): PlaylistTrackItemViewModel[] {
  if (previous === next) return previous
  let byId: Map<string, PlaylistTrackItemViewModel> | undefined
  const shared = next.map((row, index) => {
    let old = previous[index]
    if (old?.id !== row.id) {
      byId ??= new Map(previous.map(item => [item.id, item]))
      const match = byId.get(row.id)
      if (!match) return row
      old = match
    }
    if (old === row) return row
    const keys = Object.keys(row) as (keyof PlaylistTrackItemViewModel)[]
    return keys.length === Object.keys(old).length
      && keys.every(key => Object.hasOwn(old, key) && Object.is(old[key], row[key])) ? old : row
  })
  return shared.length === previous.length && shared.every((row, index) => row === previous[index])
    ? previous : shared
}
