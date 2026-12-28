import type { ShareTarget } from './shareTracks'
import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, type RefObject } from 'react'
import { useIsPresent, type MotionValue } from 'motion/react'
import type { PlaylistDeleteAction, PlaylistDeleteSnapshot, PlaylistAddAction, PlaylistAddSnapshot, PlaylistAddRequest, PlaylistAddCallbacks, PlaylistRemoveAction } from '../model/playerUiViewModel'

export type LibraryDockSelection = {
  identity?: string
  scope?: string | null
  shareTargets?: () => readonly ShareTarget[]
  infoTrack?: { id: string; title: string; artist: string; path?: string }
  limitedActions?: boolean
  onClearQueue?: () => boolean
  imageAction?: boolean
  getArt?: () => import('./artChoices').ArtTarget | undefined
  active: boolean
  count: number
  total: number
  allSelected: boolean
  canSelectAll: boolean
  canPlay: boolean
  canCreatePlaylist: boolean
  canDelete?: boolean
  onPrepareDelete?: () => PlaylistDeleteSnapshot | undefined
  onDelete?: PlaylistDeleteAction
  canAddToPlaylist?: boolean
  onRange?: () => void
  renameName?: string
  onRename?: (name: string) => boolean
  onAddToQueue?: (placement?: import('../model/selectionActions').QueuePlacement) => boolean
  onPrepareAddToPlaylist?: () => PlaylistAddRequest | undefined
  onRefreshAddToPlaylist?: (snapshot: PlaylistAddSnapshot) => PlaylistAddRequest | undefined
  onAddToPlaylist?: PlaylistAddAction
  onRemoveFromPlaylist?: PlaylistRemoveAction
  onCreateAddPlaylist?: PlaylistAddCallbacks['onCreateAddPlaylist']
  onOpenPlaylistTarget?: (scope: string) => void
  onSelectAll: () => void
  onClear: () => void
  onExit: () => void
  onPlay: () => void
  onCreatePlaylist?: () => void
}

export type LibraryDockBinding = {
  searchOpen: boolean
  onSearchToggle?: () => void
  controllerOffsetY?: MotionValue<number>
  controllerHidden?: boolean
  selection?: LibraryDockSelection
}

export const LibraryDockContext = createContext<{
  dockRef: RefObject<HTMLElement | null>
  activeRouteKey: string | null
  publish: (owner: symbol, routeKey: string, binding: LibraryDockBinding) => () => void
} | null>(null)

// Bind local page controls to the one session-owned dock. Retiring pages must
// neither publish controls nor clear a successor's registration.
export function useLibraryDockBinding(routeKey: string, binding: LibraryDockBinding) {
  const context = useContext(LibraryDockContext)
  const isPresent = useIsPresent()
  const owner = useRef(Symbol('library-dock-page'))
  const action = useRef(binding.onSearchToggle)
  const selectionRef = useRef(binding.selection)
  const active = isPresent && context?.activeRouteKey === routeKey
  useLayoutEffect(() => { action.current = binding.onSearchToggle })
  useLayoutEffect(() => {
    selectionRef.current = active && binding.selection?.active ? binding.selection : undefined
    return () => { selectionRef.current = undefined }
  }, [binding.selection, active])
  const toggleSearch = useCallback(() => action.current?.(), [])
  const selectAll = useCallback(() => selectionRef.current?.onSelectAll(), [])
  const clear = useCallback(() => selectionRef.current?.onClear(), [])
  const exit = useCallback(() => selectionRef.current?.onExit(), [])
  const play = useCallback(() => selectionRef.current?.onPlay(), [])
  const create = useCallback(() => selectionRef.current?.onCreatePlaylist?.(), [])
  const prepareDelete = useCallback(() => selectionRef.current?.onPrepareDelete?.(), [])
  const shareTargets = useCallback(() => selectionRef.current?.shareTargets?.() ?? [], [])
  const onRange = useCallback(() => selectionRef.current?.onRange?.(), [])
  const onRename = useCallback((name: string) => selectionRef.current?.onRename?.(name) ?? false, [])
  const renameName = binding.selection?.renameName
  const hasRange = Boolean(binding.selection?.onRange)
  const addQueue = useCallback<NonNullable<LibraryDockSelection['onAddToQueue']>>(placement => selectionRef.current?.onAddToQueue?.(placement) ?? false, [])
  const prepareAdd = useCallback(() => selectionRef.current?.onPrepareAddToPlaylist?.(), [])
  const refreshAdd = useCallback((snapshot: PlaylistAddSnapshot) => {
    const current = selectionRef.current
    return current?.scope === snapshot.scope ? current.onRefreshAddToPlaylist?.(snapshot) : undefined
  }, [])
  const addSongs = useCallback<PlaylistAddAction>((snapshot, targetScope, position) => {
    const current = selectionRef.current
    return current?.onAddToPlaylist && current.scope === snapshot.scope
      ? current.onAddToPlaylist(snapshot, targetScope, position)
      : Promise.resolve({ targetScope, addedCount: 0, alreadyPresentCount: 0, failedKeys: [...snapshot.songKeys], errorMessage: '当前列表已关闭，请重新选择歌曲。' })
  }, [])
  const removeSongs = useCallback<PlaylistRemoveAction>((snapshot, targetScope) => {
    const current = selectionRef.current
    return current?.onRemoveFromPlaylist && current.scope === snapshot.scope
      ? current.onRemoveFromPlaylist(snapshot, targetScope)
      : Promise.resolve({ targetScope, addedCount: 0, removedCount: 0, alreadyPresentCount: 0, failedKeys: [...snapshot.songKeys], errorMessage: '当前列表已关闭，请重新选择歌曲。' })
  }, [])
  const createAdd = useCallback((name: string, snapshot: PlaylistAddSnapshot) => {
    const current = selectionRef.current
    return current?.scope === snapshot.scope ? current.onCreateAddPlaylist?.(name, snapshot) : undefined
  }, [])
  const openTarget = useCallback((scope: string) => selectionRef.current?.onOpenPlaylistTarget?.(scope), [])
  const deleteSongs = useCallback<PlaylistDeleteAction>((snapshot, mode) => {
    const action = selectionRef.current?.onDelete
    const current = selectionRef.current?.onPrepareDelete?.()
    return action && current && current.scope === snapshot.scope && current.target === snapshot.target
      ? action(snapshot, mode)
      : Promise.resolve({ succeededKeys: [], failedKeys: [...snapshot.songKeys], errorMessage: '当前列表已关闭，请重新选择条目。' })
  }, [])
  const selectionActive = binding.selection?.active ?? false
  const selectionScope = binding.selection?.scope
  const limitedActions = binding.selection?.limitedActions ?? false
  const imageAction = binding.selection?.imageAction ?? false
  const count = binding.selection?.count ?? 0
  const total = binding.selection?.total ?? 0
  const allSelected = binding.selection?.allSelected ?? false
  const canSelectAll = binding.selection?.canSelectAll ?? false
  const canPlay = binding.selection?.canPlay ?? false
  const canCreatePlaylist = binding.selection?.canCreatePlaylist ?? false
  const canDelete = binding.selection?.canDelete ?? false
  const canAddToPlaylist = binding.selection?.canAddToPlaylist ?? false
  const infoId = binding.selection?.infoTrack?.id
  const infoTitle = binding.selection?.infoTrack?.title
  const infoArtist = binding.selection?.infoTrack?.artist
  const infoPath = binding.selection?.infoTrack?.path
  const getArt = useCallback(() => selectionRef.current?.getArt?.(), [])
  const hasArt = Boolean(binding.selection?.getArt)
  const clearQueue = useCallback(() => selectionRef.current?.onClearQueue?.() ?? false, [])
  const onClearQueue = binding.selection?.onClearQueue ? clearQueue : undefined
  const canShare = Boolean(binding.selection?.shareTargets)
  const hasAddQueue = Boolean(binding.selection?.onAddToQueue)
  const hasSelection = Boolean(binding.selection)
  const selection = useMemo(() => hasSelection ? {
    onRange: hasRange ? onRange : undefined, onRename, renameName,
    onClearQueue,
    getArt: hasArt ? getArt : undefined,
    shareTargets: canShare ? shareTargets : undefined,
    infoTrack: infoId ? { id: infoId, title: infoTitle ?? "", artist: infoArtist ?? "", path: infoPath } : undefined,
    identity: routeKey, scope: selectionScope, limitedActions, imageAction, active: selectionActive, count, total, allSelected, canSelectAll, canPlay, canCreatePlaylist, canDelete, canAddToPlaylist,
    onPrepareDelete: prepareDelete, onDelete: deleteSongs,
    onAddToQueue: hasAddQueue ? addQueue : undefined,
    onPrepareAddToPlaylist: prepareAdd, onRefreshAddToPlaylist: refreshAdd, onAddToPlaylist: addSongs, onRemoveFromPlaylist: removeSongs,
    onCreateAddPlaylist: createAdd, onOpenPlaylistTarget: openTarget,
    onSelectAll: selectAll, onClear: clear, onExit: exit, onPlay: play, onCreatePlaylist: create,
  } : undefined, [hasRange, onRange, onRename, renameName, onClearQueue, getArt, hasArt, canShare, shareTargets, infoId, infoTitle, infoArtist, infoPath, routeKey, hasSelection, selectionScope, limitedActions, imageAction, selectionActive, count, total, allSelected, canSelectAll, canPlay, canCreatePlaylist, canDelete, canAddToPlaylist, prepareDelete, deleteSongs, addQueue, hasAddQueue, prepareAdd, refreshAdd, addSongs, removeSongs, createAdd, openTarget, selectAll, clear, exit, play, create])
  const hasSearch = Boolean(binding.onSearchToggle)
  const stableBinding = useMemo(() => ({
    searchOpen: binding.searchOpen,
    onSearchToggle: hasSearch ? toggleSearch : undefined,
    controllerOffsetY: binding.controllerOffsetY,
    controllerHidden: binding.controllerHidden,
    selection,
  }), [binding.searchOpen, hasSearch, binding.controllerOffsetY, binding.controllerHidden, toggleSearch, selection])
  const publish = context?.publish
  useLayoutEffect(() => {
    if (!active || !publish) return
    return publish(owner.current, routeKey, stableBinding)
  }, [active, publish, routeKey, stableBinding])
  return context
}
