import type { PlaylistInsertionPosition, PlaylistLibraryViewModel } from './playerUiViewModel'
export type QueuePlacement = 'end' | 'random' | 'next' | 'next-random'
export type PositionTool = '播放列表' | '队列' | '下一首播放'
export function readPosition(tool: PositionTool): PlaylistInsertionPosition {
  const fallback = tool === '播放列表' ? 'start' : 'end'
  try {
    const value = localStorage.getItem('spmusic.selection.position.' + tool)
    return value === 'random' || value === 'end' ? value : fallback
  } catch { return fallback }
}
export function writePosition(tool: PositionTool, position: PlaylistInsertionPosition) {
  localStorage.setItem('spmusic.selection.position.' + tool, position)
}

export function fillRange(keys: readonly string[], selected: ReadonlySet<string>) {
  const next = new Set(selected)
  const start = keys.findIndex(key => selected.has(key))
  if (start < 0) return next
  let end = keys.length - 1
  while (end > start && !selected.has(keys[end])) end--
  for (let i = start; i <= end; i++) next.add(keys[i])
  return next
}

export function playlistActions(library: PlaylistLibraryViewModel | undefined, getKeys: () => string[], scope: string | null = null) {
  return {
    canAddToPlaylist: Boolean(library?.onPreparePlaylistAdd && library.onAddToPlaylist && !library.isDeletePending && getKeys().length),
    onPrepareAddToPlaylist: () => library?.onPreparePlaylistAdd?.({ scope, songKeys: Object.freeze(getKeys()) }),
    onRefreshAddToPlaylist: library?.onPreparePlaylistAdd,
    onAddToPlaylist: library?.onAddToPlaylist,
    onRemoveFromPlaylist: library?.onRemoveFromPlaylist,
    onCreateAddPlaylist: library?.onCreateAddPlaylist,
    onOpenPlaylistTarget: library?.onSelect,
  }
}
