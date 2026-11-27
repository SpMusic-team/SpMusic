import type { AudioFolderPlaylist } from '@/features/player/services/audioCommands'

export type PlaybackQueueEntry = Readonly<{ scope: string; trackId: string }>

export type AllSongsPlaybackSort = 'last-played' | 'play-count' | 'random'

export type PlaybackQueueOrigin = Readonly<{
  kind: 'queue' | 'all-songs' | 'recent-played' | 'recent-added' | 'long-tracks' | 'lowest-rated' | 'highest-rated' | 'most-played' | 'playlist' | 'streams'
  allSongsSort?: AllSongsPlaybackSort
  // The snapshot stores its effective traversal. Remember the direction that
  // produced it so the restored random list can recover the base order.
  allSongsShuffleReverse?: boolean
  sourceScope?: string
  // Custom lists have no external registry to reload after an app restart.
  // Retain their complete source descriptors independently of a filtered queue.
  sourcePlaylist?: AudioFolderPlaylist
}>

export type PlaybackQueueSelection = PlaybackQueueOrigin & Readonly<{
  entries: readonly PlaybackQueueEntry[]
}>

export type PlaybackCategorySlice = Readonly<{
  key: string
  name: string
  groupKey?: string
  selection: PlaybackQueueSelection
}>

export type PlaybackCategoryContext = Readonly<{
  categories: readonly PlaybackCategorySlice[]
  currentCategoryKey: string
}>

export function hasSongSortOptions(kind: PlaybackQueueOrigin['kind']): boolean {
  return kind === 'all-songs' || kind === 'streams' || kind === 'recent-played' || kind === 'recent-added' || kind === 'long-tracks'
}

// A playback snapshot is an internal descriptor, never a user-created playlist.
// Its unique scope also fences cached previews when the same source is selected again.
export type PlaybackQueuePlaylist = AudioFolderPlaylist & {
  libraryQueueEntryIds?: readonly string[]
  playbackQueue: PlaybackQueueOrigin
}

export function playbackQueueOrigin(playlist: AudioFolderPlaylist | null | undefined): PlaybackQueueOrigin | undefined {
  return (playlist as Partial<PlaybackQueuePlaylist> | null | undefined)?.playbackQueue
}

export function isPlaybackQueueOrigin(value: unknown): value is PlaybackQueueOrigin {
  if (!value || typeof value !== 'object') return false
  const origin = value as Partial<PlaybackQueueOrigin>
  if (origin.allSongsSort !== undefined && (!origin.kind || !hasSongSortOptions(origin.kind)
    || origin.allSongsSort !== 'last-played' && origin.allSongsSort !== 'play-count' && origin.allSongsSort !== 'random')) return false
  if (origin.allSongsShuffleReverse !== undefined
    && (origin.allSongsSort !== 'random' || typeof origin.allSongsShuffleReverse !== 'boolean')) return false
  if (origin.kind === 'queue' || origin.kind === 'streams' || origin.kind === 'all-songs' || origin.kind === 'recent-played' || origin.kind === 'recent-added' || origin.kind === 'long-tracks' || origin.kind === 'lowest-rated' || origin.kind === 'highest-rated' || origin.kind === 'most-played') return origin.sourceScope === undefined && origin.sourcePlaylist === undefined
  if (origin.kind !== 'playlist' || typeof origin.sourceScope !== 'string' || !origin.sourceScope) return false
  const source = origin.sourcePlaylist
  return source === undefined || Boolean(source && source.sourceKind === 'custom'
    && typeof source.sourcePath === 'string' && source.sourcePath.startsWith('custom:')
    && origin.sourceScope === `custom\u0000${source.sourcePath.replaceAll('\\', '/')}`
    && typeof source.sourceName === 'string' && typeof source.directoryPath === 'string'
    && typeof source.directoryName === 'string' && Number.isInteger(source.selectedIndex)
    && Array.isArray(source.tracks) && !source.tracks.some((track) => !track
      || typeof track.id !== 'string' || typeof track.sourcePath !== 'string'
      || typeof track.fileName !== 'string' || typeof track.available !== 'boolean')
    && !('playbackQueue' in source))
}
