import type { PlaylistDeleteAction, PlaylistDeleteSnapshot, PlaylistLibraryViewModel } from './playerUiViewModel'

/** Queue occurrences and bookmarks have their own IDs. Only an explicit
 * file confirmation can translate them to deduplicated local song keys. */
export function removalActions(
  library: PlaylistLibraryViewModel,
  target: 'bookmarks' | 'queue',
  selected: ReadonlySet<string>,
  fileKey: (id: string) => string | undefined,
) {
  const remove = target === 'queue' ? library.onRemoveQueueEntries : library.onDeleteBookmarks
  function prepare(): PlaylistDeleteSnapshot {
    const songKeys = [...selected]
    const files = songKeys.map(fileKey)
    const local = new Set(library.allSongs?.map(song => song.key))
    const canDeleteFiles = Boolean(library.onDeleteSongs && files.length && files.every(key => key && local.has(key)))
    return { target, scope: null, songKeys, canRemoveFromList: true, canDeleteFiles, files }
  }
  const onDelete: PlaylistDeleteAction = async (snapshot, mode) => {
    const ids = [...snapshot.songKeys]
    const failed = (errorMessage: string) => ({ succeededKeys: [], failedKeys: ids, errorMessage })
    if (snapshot.target !== target || !remove) return failed('列表已改变，请重新选择。')
    if (mode === 'list') return remove(ids) ? { succeededKeys: ids, failedKeys: [] } : failed('移除条目失败。')
    const files = snapshot.files
    if (!snapshot.canDeleteFiles || !files || files.length !== ids.length || !library.onDeleteSongs ||
        ids.some((id, i) => !files[i] || fileKey(id) !== files[i])) return failed('文件来源已改变，请重新选择。')
    const result = await library.onDeleteSongs({
      scope: null, canRemoveFromList: false, songKeys: [...new Set(files.filter((key): key is string => !!key))],
    }, 'files')
    const deleted = new Set(result.succeededKeys)
    const succeededKeys = ids.filter((_, index) => deleted.has(files[index]!))
    if (succeededKeys.length && !remove(succeededKeys)) return failed('文件已移至回收站，列表条目移除失败。')
    return { succeededKeys, failedKeys: ids.filter((_, index) => !deleted.has(files[index]!)), errorMessage: result.errorMessage }
  }
  return { canDelete: Boolean(remove && selected.size), onPrepareDelete: prepare, onDelete }
}
