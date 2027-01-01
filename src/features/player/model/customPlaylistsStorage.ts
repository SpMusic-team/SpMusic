import type { AudioFolderPlaylist, AudioFolderTrackRef } from '@/features/player/services/audioCommands'
import { playbackQueueOrigin, type PlaybackQueuePlaylist } from './playbackQueue.ts'
import { bindReference, persistWithIdentity } from './songIdentity.ts'

export const CUSTOM_PLAYLISTS_STORAGE_KEY = 'spmusic.custom-playlists.v1'

function storage(): Storage {
  if (typeof window === 'undefined') throw new Error('当前环境无法保存播放列表。')
  try { return window.localStorage }
  catch { throw new Error('当前环境无法访问本地播放列表存储。') }
}

/** Identifies user-created custom playlists (distinct from transient playback queue snapshots). */
export function isPersistedCustomPlaylist(playlist: AudioFolderPlaylist | null | undefined): boolean {
  if (!playlist || playlist.sourceKind !== 'custom') return false
  if (typeof playlist.sourcePath !== 'string' || !playlist.sourcePath.startsWith('custom:') || playlist.sourcePath.length <= 'custom:'.length) {
    return false
  }
  if ('playbackQueue' in playlist && (playlist as Partial<PlaybackQueuePlaylist>).playbackQueue !== undefined) return false
  return playbackQueueOrigin(playlist) === undefined
}

function normalizeTrack(value: unknown): AudioFolderTrackRef | null {
  if (!value || typeof value !== 'object') return null
  const track = value as Partial<AudioFolderTrackRef>
  if (typeof track.id !== 'string' || !track.id
    || typeof track.sourcePath !== 'string' || !track.sourcePath || track.sourcePath.includes('\0')
    || typeof track.fileName !== 'string' || !track.fileName
    || typeof track.available !== 'boolean') {
    return null
  }
  if (track.sourceKind !== undefined && track.sourceKind !== 'file' && track.sourceKind !== 'stream') return null
  if (track.stationName !== undefined && typeof track.stationName !== 'string') return null
  if (track.title !== undefined && typeof track.title !== 'string') return null
  if (track.createdAtMs !== undefined && (typeof track.createdAtMs !== 'number' || !Number.isFinite(track.createdAtMs))) return null
  if (track.fileCreatedAtMs !== undefined && track.fileCreatedAtMs !== null
    && (typeof track.fileCreatedAtMs !== 'number' || !Number.isFinite(track.fileCreatedAtMs))) return null
  if (track.fileModifiedAtMs !== undefined && track.fileModifiedAtMs !== null
    && (typeof track.fileModifiedAtMs !== 'number' || !Number.isFinite(track.fileModifiedAtMs))) return null
  return {
    id: track.id,
    sourcePath: track.sourcePath,
    fileName: track.fileName,
    available: track.available,
    ...(track.sourceKind !== undefined ? { sourceKind: track.sourceKind } : {}),
    ...(track.stationName !== undefined ? { stationName: track.stationName } : {}),
    ...(track.title !== undefined ? { title: track.title } : {}),
    ...(track.createdAtMs !== undefined ? { createdAtMs: track.createdAtMs } : {}),
    ...(track.fileCreatedAtMs !== undefined ? { fileCreatedAtMs: track.fileCreatedAtMs } : {}),
    ...(track.fileModifiedAtMs !== undefined ? { fileModifiedAtMs: track.fileModifiedAtMs } : {}),
  }
}

function normalizePlaylist(value: unknown): AudioFolderPlaylist | null {
  if (!value || typeof value !== 'object') return null
  const candidate = value as Partial<AudioFolderPlaylist> & { playbackQueue?: unknown }
  if (candidate.playbackQueue !== undefined) return null
  if (candidate.sourceKind !== 'custom'
    || typeof candidate.sourcePath !== 'string'
    || !candidate.sourcePath.startsWith('custom:')
    || candidate.sourcePath.length <= 'custom:'.length
    || candidate.sourcePath.includes('\0')
    || typeof candidate.sourceName !== 'string' || !candidate.sourceName.trim()
    || typeof candidate.directoryPath !== 'string'
    || typeof candidate.directoryName !== 'string'
    || !Array.isArray(candidate.tracks)) {
    return null
  }
  if (candidate.libraryAddedAtMs !== undefined
    && (typeof candidate.libraryAddedAtMs !== 'number' || !Number.isFinite(candidate.libraryAddedAtMs) || candidate.libraryAddedAtMs < 0)) {
    return null
  }
  const tracks: AudioFolderTrackRef[] = []
  for (const item of candidate.tracks) {
    const normalized = normalizeTrack(item)
    if (!normalized) return null
    tracks.push(normalized)
  }
  return {
    sourceKind: 'custom',
    sourcePath: candidate.sourcePath,
    sourceName: candidate.sourceName,
    directoryPath: candidate.directoryPath,
    directoryName: candidate.directoryName,
    selectedIndex: 0,
    ...(candidate.libraryAddedAtMs !== undefined ? { libraryAddedAtMs: candidate.libraryAddedAtMs } : {}),
    tracks,
  }
}

export function parseCustomPlaylists(raw: string | null): AudioFolderPlaylist[] {
  if (raw === null) return []
  let document: unknown
  try { document = JSON.parse(raw) as unknown }
  catch { throw new Error('保存的自定义播放列表已损坏，未覆盖原数据。') }
  if (!document || typeof document !== 'object' || !('version' in document) || document.version !== 1
    || !('playlists' in document) || !Array.isArray(document.playlists)) {
    throw new Error('保存的自定义播放列表格式不受支持，未覆盖原数据。')
  }
  const seen = new Set<string>()
  const playlists: AudioFolderPlaylist[] = []
  for (const entry of document.playlists) {
    const normalized = normalizePlaylist(entry)
    if (!normalized) throw new Error('保存的自定义播放列表已损坏，未覆盖原数据。')
    if (seen.has(normalized.sourcePath)) throw new Error('保存的自定义播放列表包含重复条目，未覆盖原数据。')
    seen.add(normalized.sourcePath)
    playlists.push(normalized)
  }
  return playlists
}

export function readCustomPlaylists(): { playlists: AudioFolderPlaylist[]; error?: string } {
  try {
    const playlists = parseCustomPlaylists(storage().getItem(CUSTOM_PLAYLISTS_STORAGE_KEY))
    return { playlists: playlists.map(list => ({ ...list, tracks: list.tracks.map(bindReference) })) }
  }
  catch (error) { return { playlists: [], error: error instanceof Error ? error.message : '无法读取保存的自定义播放列表。' } }
}

export function saveCustomPlaylists(playlists: readonly AudioFolderPlaylist[]): void {
  const seen = new Set<string>()
  const normalized: AudioFolderPlaylist[] = []
  for (const entry of playlists) {
    if (!isPersistedCustomPlaylist(entry)) throw new Error('播放列表类型不支持本地保存。')
    const item = normalizePlaylist(entry)
    if (!item) throw new Error('播放列表数据无效，无法保存。')
    if (seen.has(item.sourcePath)) throw new Error('播放列表包含重复条目，无法保存。')
    seen.add(item.sourcePath)
    normalized.push(item)
  }
  const target = storage()
  parseCustomPlaylists(target.getItem(CUSTOM_PLAYLISTS_STORAGE_KEY))
  try {
    persistWithIdentity(target, CUSTOM_PLAYLISTS_STORAGE_KEY, { version: 1, playlists: normalized },
      value => ({ ...value, playlists: normalized.map(list => ({ ...list, tracks: list.tracks.map(bindReference) })) }))
  } catch {
    throw new Error('无法保存播放列表，请检查本地存储是否可用或空间是否足够。')
  }
}
