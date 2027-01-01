import { parseLyricsText } from '@/features/player/model/lyricParser'
import { isStreamSource } from './streams'
import {
  coverToneForTrackId,
  fileExtension,
  fileNameTitle,
  nonEmptyText,
  normalizeAudioSourcePath,
  streamInformation,
  streamTrackTitle,
} from '@/features/player/model/playlistTrackSummary'
import type { PlaylistTrackMetadata } from '@/features/player/model/playerUiViewModel'
import type { DemoLyricLine, Track } from '@/features/player/model/playerTypes'
import {
  audioCoverArtFallbackUrl,
  audioCoverArtUrl,
  type AudioFolderTrackRef,
  type AudioFolderPlaylist,
  type AudioTrackRef,
} from '@/features/player/services/audioCommands'

// The playlist summary channel and this hydration mapper must agree on every
// fallback, so the helpers live in one module and are re-exported here.
export { coverToneForTrackId, fileExtension, fileNameTitle, normalizeAudioSourcePath }

export function playlistDisplayName(playlist: AudioFolderPlaylist): string {
  if (playlist.sourceKind === 'm3u8') {
    try {
      const aliases = JSON.parse(localStorage.getItem('spmusic.playlist.aliases.v1') ?? '{}')
      const alias = aliases['m3u8\0' + normalizeAudioSourcePath(playlist.sourcePath)]
      if (typeof alias === 'string' && alias.trim()) return alias
    } catch { /* The file name remains available without local storage. */ }
  }
  return playlist.sourceKind === 'folder' ? playlist.directoryName : playlist.sourceName
}

export function singleTrackFolderPlaylist(track: AudioTrackRef): AudioFolderPlaylist {
  const normalizedPath = normalizeAudioSourcePath(track.sourcePath)
  const lastSlash = normalizedPath.lastIndexOf('/')
  const directoryPath = lastSlash >= 0 ? normalizedPath.slice(0, lastSlash) : ''
  const directoryName = directoryPath.split('/').filter(Boolean).at(-1) ?? '本地音频'

  return {
    directoryPath,
    directoryName,
    sourceKind: 'folder',
    sourcePath: directoryPath,
    sourceName: directoryName,
    selectedIndex: 0,
    tracks: [{
      id: track.id,
      ...(track.songId ? { songId: track.songId } : {}),
      sourcePath: track.sourcePath,
      fileName: track.fileName,
      available: true,
    }],
  }
}

export function audioFolderTrackPlaceholder(track: AudioFolderTrackRef): AudioTrackRef {
  return {
    sourceKind: track.sourceKind,
    ...(track.stationName ? { stationName: track.stationName } : {}),
    id: track.id,
    ...(track.songId ? { songId: track.songId } : {}),
    sourcePath: track.sourcePath,
    fileName: track.fileName,
    durationMs: null,
    metadata: {
      title: track.title ?? null,
      artist: null,
      album: null,
      albumArtist: null,
      composer: null,
      genre: null,
      year: null,
      trackNumber: null,
      discNumber: null,
      comment: null,
      lyrics: null,
      coverArt: null,
      audioFormat: null,
    },
  }
}

function metadataLyricsToLines(track: AudioTrackRef, durationSeconds: number): DemoLyricLine[] {
  return parseLyricsText(track.metadata.lyrics, track.id, durationSeconds)
}

export function audioTrackToTrack(track: AudioTrackRef): Track {
  const stream = isStreamSource(track)
  const durationSeconds = track.durationMs ? track.durationMs / 1000 : 0
  const title = stream ? streamTrackTitle({ ...track, title: track.metadata.title ?? undefined }) : nonEmptyText(track.metadata.title) ?? fileNameTitle(track.fileName)
  const artist = nonEmptyText(track.metadata.artist) ?? nonEmptyText(track.metadata.albumArtist) ?? (stream ? '' : '本地音频')
  const album = stream ? '' : nonEmptyText(track.metadata.album) ?? '本地音频'

  return {
    id: track.id,
    ...(track.songId ? { songId: track.songId } : {}),
    sourcePath: track.sourcePath,
    ...(stream ? { stream: streamInformation(track) } : {}),
    title,
    artist,
    album,
    category: stream ? 'stream' : 'local-audio',
    fileExtension: stream ? undefined : fileExtension(track.fileName),
    durationSeconds,
    coverTone: 'blue',
    coverFilePath: track.metadata.coverArt?.filePath ?? undefined,
    coverImage: audioCoverArtUrl(track.metadata.coverArt),
    coverImageFallback: audioCoverArtFallbackUrl(track.metadata.coverArt),
    lyrics: stream ? [] : metadataLyricsToLines(track, durationSeconds),
    audioFormat: track.metadata.audioFormat ?? undefined,
  }
}

export function audioTrackToPlaylistVisual(track: AudioTrackRef): PlaylistTrackMetadata {
  const stream = isStreamSource(track)
  const title = stream ? streamTrackTitle({ ...track, title: track.metadata.title ?? undefined }) : nonEmptyText(track.metadata.title) ?? fileNameTitle(track.fileName)
  const artist = stream ? '' : nonEmptyText(track.metadata.artist) ?? nonEmptyText(track.metadata.albumArtist) ?? '本地音频'
  const album = stream ? '' : nonEmptyText(track.metadata.album) ?? '本地音频'

  return {
    id: track.id,
    ...(track.songId ? { songId: track.songId } : {}),
    title,
    artist,
    album,
    ...(stream ? { stream: streamInformation(track) } : {}),
    durationSeconds: track.durationMs ? track.durationMs / 1000 : 0,
    fileExtension: stream ? undefined : fileExtension(track.fileName),
    coverTone: coverToneForTrackId(track.id),
    audioFormat: track.metadata.audioFormat ?? undefined,
    hasLocalArtwork: track.metadata.coverArt !== null,
  }
}

function lyricLinesEqual(left: DemoLyricLine[], right: DemoLyricLine[]): boolean {
  return left === right || (
    left.length === right.length
    && left.every((line, index) => {
      const candidate = right[index]
      return candidate !== undefined
        && line.id === candidate.id
        && line.timeSeconds === candidate.timeSeconds
        && line.endSeconds === candidate.endSeconds
        && line.original === candidate.original
        && line.translation === candidate.translation
        && (line.words?.length ?? 0) === (candidate.words?.length ?? 0)
    })
  )
}

function audioFormatEqual(left: Track['audioFormat'], right: Track['audioFormat']): boolean {
  return left === right || (
    left !== undefined
    && right !== undefined
    && left.bitDepth === right.bitDepth
    && left.sampleRateHz === right.sampleRateHz
    && left.bitrateKbps === right.bitrateKbps
    && left.codec === right.codec
  )
}

export function trackPresentationEqual(left: Track, right: Track): boolean {
  return left === right || (
    left.id === right.id
    && left.songId === right.songId
    && left.sourcePath === right.sourcePath
    && left.stream?.url === right.stream?.url
    && left.stream?.stationName === right.stream?.stationName
    && left.title === right.title
    && left.artist === right.artist
    && left.album === right.album
    && left.category === right.category
    && left.durationSeconds === right.durationSeconds
    && left.coverTone === right.coverTone
    && left.coverFilePath === right.coverFilePath
    && left.coverImage === right.coverImage
    && left.coverImageFallback === right.coverImageFallback
    && audioFormatEqual(left.audioFormat, right.audioFormat)
    && lyricLinesEqual(left.lyrics, right.lyrics)
  )
}

export function patchTrackDuration(track: Track, durationMs: number | null): Track {
  const durationSeconds = durationMs != null ? durationMs / 1000 : 0
  return track.durationSeconds === durationSeconds ? track : { ...track, durationSeconds }
}

export function patchTracksDuration(tracks: Track[], trackId: string, durationMs: number | null): Track[] {
  const index = tracks.findIndex((track) => track.id === trackId)
  if (index < 0) return tracks

  const currentTrack = tracks[index]
  const nextTrack = patchTrackDuration(currentTrack, durationMs)
  if (nextTrack === currentTrack) return tracks
  const nextTracks = [...tracks]
  nextTracks[index] = nextTrack
  return nextTracks
}

export function upsertTrack(tracks: Track[], track: AudioTrackRef, durationMs?: number | null): Track[] {
  const localTrack = audioTrackToTrack({
    ...track,
    durationMs: durationMs ?? track.durationMs,
  })

  const existingIndex = tracks.findIndex((item) => item.id === localTrack.id)
  if (existingIndex < 0) return [localTrack, ...tracks]

  const existingTrack = tracks[existingIndex]
  if (trackPresentationEqual(existingTrack, localTrack)) return tracks
  const nextTracks = [...tracks]
  nextTracks[existingIndex] = localTrack
  return nextTracks
}
