import type { AudioFolderPlaylist } from '@/features/player/services/audioCommands'
import { isPlaybackQueueOrigin, type PlaybackQueuePlaylist } from './playbackQueue.ts'
import { bindReference, persistWithIdentity } from './songIdentity.ts'

const STORAGE_KEY = 'spmusic.player.session.v1'
const POSITION_STORAGE_KEY = 'spmusic.player.session.position.v1'

export type SavedPlaybackPosition = {
  version: 1
  sourcePath: string
  playlistSourcePath: string
  positionMs: number
}

export type SavedPlaybackSession = {
  version: 1
  snapshotId?: string
  sourcePath: string
  playlist: Pick<AudioFolderPlaylist, 'sourceKind' | 'sourcePath'> & {
    customPlaylist?: AudioFolderPlaylist | PlaybackQueuePlaylist
    folderMode?: 'library' | 'file'
  }
  positionMs: number
  wasPlaying: boolean
  wasPaused: boolean
  queueOpen: boolean
  volume: number
}

export function readPlaybackSession(): SavedPlaybackSession | null {
  if (typeof window === 'undefined') return null
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? 'null')
    if (!value || typeof value !== 'object') return null
    const session = value as Partial<SavedPlaybackSession>
    const playlist = session.playlist
    if (session.version !== 1 || typeof session.sourcePath !== 'string' || !session.sourcePath
      || !playlist || !['folder', 'm3u8', 'custom', 'streams'].includes(playlist.sourceKind ?? '')
      || typeof playlist.sourcePath !== 'string' || !playlist.sourcePath
      || !Number.isFinite(session.positionMs) || (session.positionMs ?? -1) < 0
      || typeof session.wasPlaying !== 'boolean' || typeof session.wasPaused !== 'boolean'
      || (session.wasPlaying && session.wasPaused) || typeof session.queueOpen !== 'boolean'
      || !Number.isFinite(session.volume) || (session.volume ?? -1) < 0 || (session.volume ?? 101) > 100) return null
    if (playlist.sourceKind === 'custom') {
      const custom = playlist.customPlaylist
      if (!custom || custom.sourceKind !== 'custom' || custom.sourcePath !== playlist.sourcePath
        || !Array.isArray(custom.tracks) || custom.tracks.some((track) => !track
          || typeof track.id !== 'string' || typeof track.sourcePath !== 'string'
          || typeof track.fileName !== 'string' || typeof track.available !== 'boolean')) return null
      if ('playbackQueue' in custom && (!isPlaybackQueueOrigin(custom.playbackQueue)
        || !custom.sourcePath.startsWith('queue:'))) return null
      if (custom.sourcePath.startsWith('queue:') && !('playbackQueue' in custom)) return null
      const snapshot = custom as PlaybackQueuePlaylist
      if (snapshot.playbackQueue?.kind === 'queue' && (!Array.isArray(snapshot.libraryQueueEntryIds)
        || snapshot.libraryQueueEntryIds.length !== custom.tracks.length
        || snapshot.libraryQueueEntryIds.some(id => typeof id !== 'string' || !id)
        || new Set(snapshot.libraryQueueEntryIds).size !== snapshot.libraryQueueEntryIds.length
        || !Number.isInteger(custom.selectedIndex) || custom.selectedIndex < 0 || custom.selectedIndex >= custom.tracks.length)) return null
    }
    if (playlist.folderMode !== undefined && (playlist.sourceKind !== 'folder'
      || !['library', 'file'].includes(playlist.folderMode))) return null
    const saved = session as SavedPlaybackSession
    return bindSession(applyCheckpoint(saved))
  } catch {
    return null
  }
}

type QueueCheckpoint = Omit<SavedPlaybackSession, 'playlist' | 'version'> & {
  snapshotId: string
  playlistSourcePath: string
  selectedIndex: number
}

export function persistQueueCheckpoint(checkpoint: QueueCheckpoint): boolean {
  try {
    persistWithIdentity(window.localStorage, POSITION_STORAGE_KEY, { version: 1, ...checkpoint }, bindReference)
    return true
  } catch {
    return false
  }
}

function applyCheckpoint(saved: SavedPlaybackSession): SavedPlaybackSession {
  try {
    const raw = window.localStorage.getItem(POSITION_STORAGE_KEY)
    if (!raw) return saved
    const value: unknown = JSON.parse(raw)
    if (!value || typeof value !== 'object') return saved
    const checkpoint = value as Partial<SavedPlaybackPosition & QueueCheckpoint>
    if (checkpoint.version !== 1
      || checkpoint.playlistSourcePath !== saved.playlist.sourcePath
      || typeof checkpoint.positionMs !== 'number' || !Number.isFinite(checkpoint.positionMs)
      || checkpoint.positionMs < 0) return saved
    const { positionMs, sourcePath, snapshotId, selectedIndex, wasPlaying, wasPaused, queueOpen, volume } = checkpoint
    if (snapshotId === undefined) return sourcePath === saved.sourcePath ? { ...saved, positionMs } : saved
    const custom = saved.playlist.customPlaylist
    if (!custom || saved.playlist.sourceKind !== 'custom' || !snapshotId || snapshotId !== saved.snapshotId
      || typeof selectedIndex !== 'number' || !Number.isInteger(selectedIndex)
      || !sourcePath || custom.tracks[selectedIndex]?.sourcePath !== sourcePath
      || typeof wasPlaying !== 'boolean' || typeof wasPaused !== 'boolean' || (wasPlaying && wasPaused)
      || typeof queueOpen !== 'boolean' || typeof volume !== 'number' || !Number.isFinite(volume)
      || volume < 0 || volume > 100) return saved
    return { ...saved, sourcePath, positionMs, wasPlaying, wasPaused, queueOpen, volume,
      playlist: { ...saved.playlist, customPlaylist: { ...custom, selectedIndex } } }
  } catch {
    return saved
  }
}

export function persistPlaybackPosition(position: Omit<SavedPlaybackPosition, 'version'>): void {
  if (!position.sourcePath || !position.playlistSourcePath
    || !Number.isFinite(position.positionMs) || position.positionMs < 0) return
  try {
    persistWithIdentity(window.localStorage, POSITION_STORAGE_KEY, {
      version: 1,
      sourcePath: position.sourcePath,
      playlistSourcePath: position.playlistSourcePath,
      positionMs: position.positionMs,
    } satisfies SavedPlaybackPosition, bindReference)
  } catch {
    // Playback must remain usable when local storage is unavailable or full.
  }
}

function bindSession(session: SavedPlaybackSession): SavedPlaybackSession {
  const bound = bindReference(session)
  const custom = session.playlist.customPlaylist
  if (!custom) return bound
  return { ...bound, playlist: { ...bound.playlist, customPlaylist: {
    ...custom, tracks: custom.tracks.map(bindReference),
  } } }
}

export function persistPlaybackSession(session: SavedPlaybackSession): boolean {
  try {
    persistWithIdentity(window.localStorage, STORAGE_KEY, session, bindSession)
    window.localStorage.removeItem(POSITION_STORAGE_KEY)
    return true
  } catch {
    // Let the next checkpoint retry the full snapshot.
    return false
  }
}

export function clearPlaybackSession(): void {
  try {
    window.localStorage.removeItem(STORAGE_KEY)
    window.localStorage.removeItem(POSITION_STORAGE_KEY)
  } catch {
    // An unavailable store is already equivalent to an empty saved session.
  }
}
