import { useExternalFolders, scanSources, externalFolder, externalTrackReady } from '../services/externalLibrary'
import { isExternalPath } from '../services/audioCommands'
import { isBlockedFolder, syncPositions, unavailablePath } from '../services/libraryIdentity'
import { identityCount } from '../model/songIdentity'
import { useOnlinePlayback } from './useOnlinePlayback'
import { clearHistoryStats, listeningHistory } from '../services/listeningHistory'
import type { QueuePlacement } from '../model/selectionActions'
import { appendLibraryQueue, markLibraryQueuePlayed, readLibraryQueue, writeLibraryQueue } from '../model/libraryQueue'
import { readTrackRatings, writeTrackRatings, updateTrackRating } from '../model/trackRatingStorage'
import { duplicateOccurrence, occurrenceSource, physicalTrackPath } from '../model/playlistOccurrences'
import { scanSnapshot } from '../services/libraryScans'
import { libraryPreferences, resumeTime, rememberTime } from '../model/libraryPreferences'
import { readMostPlayed, writeMostPlayed, recordMostPlayed } from '../model/mostPlayed'
import { RecentlyPlayedTracker, readRecentlyPlayed, writeRecentlyPlayed } from '../model/recentlyPlayed'
import { readLibraryAddedTimes, writeLibraryAddedTimes } from '../model/allSongsListOptions'
import { isStreamSource, STREAMS_SCOPE, validStreamsPlaylist } from '../model/streams'
import { isPlayerDragDiagnosticsRecording, playerDragDiagnosticId, recordPlayerDragDiagnostic, registerPlayerDragDiagnosticSnapshot } from '@/features/player/diagnostics/playerDragDiagnostics'
import { folderSelectionPath, isRootSelectionActive, projectSelectedFolder } from '@/features/player/model/folderSelection'
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { readBookmarks, writeBookmarks, type BookmarkEntry } from '../model/bookmarks'
import {
  persistRepeatMode,
  persistShuffleMode,
  readRepeatMode,
  readShuffleMode,
} from '@/features/player/model/playbackModeStorage'
import {
  audioFolderTrackPlaceholder,
  audioTrackToPlaylistVisual,
  audioTrackToTrack,
  coverToneForTrackId,
  normalizeAudioSourcePath,
  patchTrackDuration,
  playlistDisplayName,
  singleTrackFolderPlaylist,
  trackPresentationEqual,
} from '@/features/player/model/audioTrackModel'
import {
  nextRepeatMode,
  nextShuffleMode,
  resolveNextTrackIndex,
  type Direction,
  type RepeatMode,
  type ShuffleMode,
} from '@/features/player/model/playbackModes'
import { appCopy } from '@/features/player/model/playerCopy'
import { hasSongSortOptions, playbackQueueOrigin, type AllSongsPlaybackSort, type PlaybackCategoryContext, type PlaybackQueueOrigin, type PlaybackQueuePlaylist, type PlaybackQueueSelection } from '@/features/player/model/playbackQueue'
import { createCategoryShuffleOrder, createFlatCategoryShuffleOrder, createPageShuffleOrder, createShuffleSessionOrder, resolveCategoryTrackOrder, resolvePageShuffleTarget, shufflePosition, type ActiveShuffleMode, type CategoryShuffleSession, type FlatCategoryTrackEntry, type GlobalFlatShuffleSession, type PageShuffleSession, type ShuffleTrack } from '@/features/player/model/pageShuffleSession'
import {
  clearPlaybackSession,
  persistPlaybackPosition,
  persistQueueCheckpoint,
  persistPlaybackSession,
  readPlaybackSession,
  type SavedPlaybackSession,
} from '@/features/player/model/playbackSessionStorage'
import { createPlaylistArtworkGrace, type PlaylistArtworkResident } from '@/features/player/model/playlistArtworkGrace'
import { playlistCoverImageFromPixels } from '@/features/player/model/playlistCoverPixels'
import { coverImageEventDetail, createCoverPresentation, createCoverRecoveryLedger, decodePlaylistCover, isCurrentCoverReport, isPlaylistCoverDecoded, nextCoverSessionGeneration, releasePlaylistCoverUrl, type CoverPresentation, type CoverRecoveryLedger } from '@/features/player/model/playlistCoverReadiness'
import {
  createPlaylistArtworkStore,
  heroDisplayIdentity,
  heroPlaylistArtworkKey,
  heroSlotId,
  isHeroArtworkKey,
  isHeroSlotId,
  playlistArtworkKey,
  type PlaylistHeroSource,
} from '@/features/player/model/playlistArtworkStore'
import { playlistArtworkRevision } from '@/features/player/model/playlistArtworkRevision'
import { DEFAULT_MAX_CONCURRENT, maxConcurrentWidth, openingPathLimit, VIEWPORT_PATH_BATCH, setMaxConcurrent, schedulePlaylistCoverPixels, scheduleTrackThumbnail } from '@/features/player/services/playlistCoverScheduler'
import {
  attemptPlaylistCoverThumbnailPath,
  attemptTrackThumbnailPath,
  invalidateVerifiedTrackThumbnailPath,
  type AttemptOptions,
} from '@/features/player/services/playlistCoverPathLane'
import { HERO_MAX_EDGE, isHeroEdge, type HeroEdge } from '@/features/player/services/heroCoverEdge'
import {
  chunkPlaylistSummaryPaths,
  pendingPlaylistTrackRow,
  playlistDescriptorFingerprint,
  playlistSummaryProbePaths,
  playlistTrackRowEqual,
  playlistTrackRowFromSummary,
  nonUrlStreamName,
  streamTrackTitle,
  nonEmptyText,
  type PlaylistSummaryStatus,
  type PlaylistTrackRow,
} from '@/features/player/model/playlistTrackSummary'
import type {
  PlayerContentState,
  PlayerTimelineInteraction,
  PlayerTimelineViewModel,
  PlaylistArtworkDemand,
  PlaylistCoverImage,
  PlaylistTrackMetadata,
  PlaylistTrackVisual,
  PlaylistDeleteAction,
  PlaylistLibraryViewModel,
  PlaylistAddAction,
  PlaylistAddSnapshot,
  PlaylistAddRequest,
  PlaylistRemoveAction,
  SongReorderAction,
  TrackCardPreviewToken,
  TrackSelectionVisualIntent,
  TrackSelectionVisualSource,
} from '@/features/player/model/playerUiViewModel'
import type {
  Track,
  TrackArtwork,
  TrackArtworkPrefetchCandidate,
  TrackFeedback,
  TrackRating,
  TrackSummary,
} from '@/features/player/model/playerTypes'
import { createPlayerVisualTimelineClock } from '@/features/player/model/visualTimelineClock'
import { applyManualSongOrder, isSongOrderPermutation, mergeFilteredSongOrder, readManualSongOrders, sameSongOrder, saveManualSongOrder } from '@/features/player/model/manualSongOrderStorage'
import { isPersistedCustomPlaylist, readCustomPlaylists, saveCustomPlaylists } from '@/features/player/model/customPlaylistsStorage'
import {
  AUDIO_PLAYLIST_TRACK_SUMMARY_BATCH_LIMIT,
  beginAudioPlaylistCoverWindow,
  queryPlaylistDecodePermitWidth,
  thumbnailPathMaxBytesForEdge,
  cancelLibraryCoverWarmup,
  clearLibraryFolders,
  deleteLibraryTracks,
  deleteLibraryPlaylists,
  addLibraryPlaylistTracks,
  reorderLibraryPlaylistTracks,
  rescanLibraryPlaylists,
  getLibraryFolders,
  replaceLibraryFolders,
  listLibraryFolderDirectories,
  type LibraryFolderSettings,
  type ReplaceLibraryFoldersInput,
  getLibraryPlaylists,
  getLibraryStreams,
  addLibraryStream,
  editLibraryStream,
  removeLibraryStreams,
  getAudioState,
  preloadAudio,
  queueGapless,
  getAudioOutputInfo,
  getCurrentAudioTrack,
  hydrateAudioTrack,
  importAudioPlaylist,
  isAudioCoverPixelsError,
  isAudioCommandError,
  audioStorageReady,
  listAudioFolderTracks,
  listenAudioTrackDetailsChanged,
  listenAudioStateChanged,
  loadAndPlayAudio,
  loadAudioFile,
  openAudioSource,
  pauseAudio,
  playAudio,
  probeAudioPlaylistCover,
  probeAudioPlaylistTrackSummaries,
  seekAudio,
  scanLibraryFolder,
  selectLibraryFolders,
  setAudioVolume,
  stopAudio,
  transitionAudioPlayback,
  warmLibraryCoverThumbnails,
  type AudioCommandError,
  type AudioFolderPlaylist,
  type AudioFolderTrackRef,
  type AudioPlaybackState,
  type AudioPlaylistTrackSummaryItem,
  type AudioTransitionPlaybackInput,
  type AudioTrackRef,
  type AudioTrackDetailsChanged,
} from '@/features/player/services/audioCommands'

type TransportIntentPhase = 'playing' | 'paused'
type TransportRequest = { phase: TransportIntentPhase; restart: boolean }
type StreamDetailsIdentity = { requestId: number; generation: number; trackId: string; sourcePath: string }
type StreamAuthorSnapshot = { identity: StreamDetailsIdentity; artist: string | null; albumArtist: string | null }
type PendingTrackSelection = {
  requestId: number
  targetTrackId: string | null
  sourcePath: string | null
  targetScope: string | null
  allSongsSort?: AllSongsPlaybackSort
  previousGeneration: number | null
  generation: number | null
  usesLoadAndPlay: boolean
  commandConfirmed: boolean
  detailsSettled: boolean
  replacementStarted: boolean
  loadedTrackId: string | null
  previousPresentationTrack: Track | null
  previousArtwork: TrackArtwork | null
  previousDetailsPending: boolean
  previousSourcePath: string | null
  previousAudioTrack: AudioTrackRef | null
}

type PreparedCategorySwitch = {
  categoryContext?: PlaybackCategoryContext
  selection: PlaybackQueueSelection
  sessionOrder?: readonly string[]
  sessionMode?: ActiveShuffleMode
  targetCategoryName?: string
  nextCategorySession?: CategoryShuffleSession
  nextGlobalFlatSession?: GlobalFlatShuffleSession
}

type VisualNavigation = {
  direction: Direction
  source: TrackSelectionVisualSource
  previewTokenId?: number
  onSelected?: (intent: TrackSelectionVisualIntent) => void
}

type PreparedTrackCardPreview = TrackCardPreviewToken & {
  hydratedTrack: AudioTrackRef
  playlistEpoch: number
  playlistScope: string
  targetIndex: number
  nextShuffleSession?: PageShuffleSession
  nextCategorySwitch?: PreparedCategorySwitch
  nextGlobalFlatSession?: GlobalFlatShuffleSession
}

type PlaylistVisualHydrationJob = {
  cancelPredecode?: () => void
  clientId: string
  generation: number
  backendGeneration: number
  playlistEpoch: number
  scope: string
  trackId: string
  sourcePath: string
  normalizedSourcePath: string
  maxEdge: PlaylistArtworkEdge
  attempt: number
  optional: boolean
  /**
   * This job is the single forced pixel recovery for a key/epoch.
   *
   * It skips the asset path lane entirely — that lane already produced the exact
   * URL the element could not display — and reads pixels through the original
   * scheduler at `maxEdge`. It is not a second normal admission.
   */
  forcePixels?: boolean
}

type OptionalIdleHandle = { kind: 'idle' | 'timer'; id: number }

/**
 * Structural shape of one pending cover replacement, for the retirement loop.
 *
 * Only the URLs matter here: a replacement is released once every `<img>` showing
 * it has loaded and no element still shows an older one. Rows and the hero keep
 * their entries in separate maps so a hero key can never be resolved as a row.
 */
type CoverReplacementPending = {
  previous: { coverThumbnail?: PlaylistCoverImage }
  olderVisuals: ReadonlyArray<{ visual: { coverThumbnail?: PlaylistCoverImage } }>
}

/**
 * One hero publication.
 *
 * Deliberately a distinct type from `PlaylistTrackVisual`, not an alias: it can
 * then never be assigned into `Record<string, PlaylistTrackVisual>`, so the hero's
 * high tier cannot travel into a row consumer by accident (plan §2, Q3 gate 1).
 */
type PlaylistHeroVisual = Readonly<{
  /** Hero slot id (`heroSlotId`), never a real track id. */
  id: string
  coverTone?: PlaylistTrackVisual['coverTone']
  hasLocalArtwork: boolean
  coverThumbnail?: PlaylistCoverImage
  /** Token of exactly the snapshot `coverThumbnail` came from. */
  presentation?: CoverPresentation
}>

/**
 * One hero read. Shaped like `PlaylistVisualHydrationJob` because it is cancelled
 * by exactly the same three facts (generation, playlist epoch, scope) plus the
 * hero's own resource identity.
 */
type PlaylistHeroJob = {
  generation: number
  playlistEpoch: number
  backendGeneration: number
  scope: string
  trackId: string
  sourcePath: string
  normalizedSourcePath: string
  artworkRevision: number
  maxEdge: PlaylistArtworkEdge
}

function scheduleOptionalArtworkIdle(run: () => void): OptionalIdleHandle {
  if (typeof window.requestIdleCallback === 'function') {
    return { kind: 'idle', id: window.requestIdleCallback(run) }
  }
  // WebViews without requestIdleCallback still yield two ordinary frames
  // between optional probes; current/visible covers never use this lane.
  return { kind: 'timer', id: window.setTimeout(run, 32) }
}

function cancelOptionalArtworkIdle(handle: OptionalIdleHandle): void {
  if (handle.kind === 'idle' && typeof window.cancelIdleCallback === 'function') window.cancelIdleCallback(handle.id)
  else window.clearTimeout(handle.id)
}

/**
 * Edge a playlist artwork job may run at.
 *
 * Rows stay at 256/512; the first-track hero may take a measured tier. Named so the several
 * maps and refs that carry it cannot drift apart.
 */
type PlaylistArtworkEdge = 128 | 256 | 512 | HeroEdge

const HYDRATED_TRACK_CACHE_CAPACITY = 8
// Application-owned BMP URLs and in-flight RGBA buffers. Renderer/GPU memory
// still needs Release measurement; visible minimum quality is never truncated.
// Halved from 96 MiB: the whole-list thumbnail lane is a scroll-smoothness aid,
// while the adjacent-track decoded covers behind it (the +/-3 prefetch window
// in prefetchAdjacentPlaylistTracks) already keep track switches instant. The
// two budgets are independent, so lowering this one does not affect switching.
// CANDIDATE-AG: 96 MiB, raised from 48.
//
// Measured on the real 1800-track playlist at a maximized window with a fully populated
// thumbnail cache (1618 derived files covering 100% of the distinct covers; that probe ran with
// a temporary transform-version bump that has since been reverted, so the cache is back on the
// released key). A jarring scroll into
// the middle left 112 covers visible; they took ~1800-2600 ms to appear, at a steady ~60 ms
// per 2 covers, while every individual step was idle:
//
//   backend IPC, 32 concurrent ............ 14 ms total
//   one asset fetch ....................... 1.9 ms
//   peak concurrent asset fetches ......... 2   (average 0.14 -> idle 98.6% of the time)
//   long tasks ............................ 0
//   frames ................................ 357 fps
//
// The cause is this budget, not any of those. The ledger below
// (committedBytes + reservedWarmBytes + bytes + inflightBudget > RESIDENT_BUDGET) left only
// 815 KiB of headroom once the 112 visible rows each claimed ~285 KiB (a ~29 KiB JPEG plus
// 256 KiB of RGBA), so 'budgetedIds' could admit just two more rows per demand pass -- exactly
// the 2-per-60-ms rhythm that was measured. The row is not rejected forever; it waits for a
// slot that only frees when some other row's lease expires, which is why it dribbles in.
//
// Raising the ceiling to 96 MiB keeps the guard meaningful (it still rejects an unbounded
// viewport) while giving the visible set room to queue in one pass.
const PLAYLIST_ARTWORK_RESIDENT_BUDGET = 96 * 1024 * 1024
const PLAYLIST_VISUAL_ADMISSION_FLOOR = 2
// In-flight RGBA reservations for the shared cover scheduler. The scheduler
// admits up to MAX_CONCURRENT decodes, and the largest playlist edge it serves
// is 512, so the reservation must cover every slot or the admission bound above
// under-counts real transient memory. This hook's own hydration pump is capped
// at 2 concurrent jobs, but the library hooks feeding the same scheduler are
// not, so the width comes from the scheduler itself.
// CANDIDATE-Z follow-up: reserve against the width the scheduler will actually use.
//
// This used to be a constant derived from MAX_CONCURRENT = 4, which was correct while the
// admission width was fixed. The width is now reported by the backend (16 on this host), so
// a 4-slot reserve under-counts in-flight pixels by 12 MiB and lets `budgetedIds` admit
// roughly 48 extra rows before the resident budget rejects them -- rows that then occupy the
// same lanes as the rows the user is actually looking at. Reading the live width keeps the
// reserve honest, and it still evaluates to 4 MiB on a machine whose backend reports 4.
function playlistArtworkInflightBudget(): number {
  // The width crosses a module boundary, so it is coerced rather than trusted: a test double
  // or a partially loaded scheduler that answers with a non-number would otherwise turn this
  // budget into NaN, and NaN compares false against every threshold -- the resident-budget
  // guard would then admit every row instead of rejecting the overflow, which is the opposite
  // of its purpose. Falling back to the floor keeps the guard meaningful in that case.
  const reported = maxConcurrentWidth()
  const width = Number.isInteger(reported) && reported > 0
    ? Math.max(DEFAULT_MAX_CONCURRENT, reported)
    : DEFAULT_MAX_CONCURRENT
  return width * 512 * 512 * 4
}

/**
 * Clamp an edge to what the PIXEL commands accept (128/256/512).
 *
 * The path lane may run at a hero tier; the pixel lane did not widen, so a hero tier must
 * step down here rather than be sent and rejected (plan §4.3). This is the "deliberate降档"
 * the plan requires, applied at the one place the pixel command is invoked.
 */
function pixelEdgeWithin(edge: number): 128 | 256 | 512 {
  if (edge <= 128) return 128
  if (edge <= 256) return 256
  return 512
}

function playlistImageBytes(image: PlaylistCoverImage): number {
  return image.encodedBytes + image.width * image.height * 4
}

/**
 * Worst-case JS-side bytes for one cover at `edge`.
 *
 * 7 B/px = RGBA (4) + BMP object URL (3), i.e. the PIXEL lane's worst case. For a path-lane
 * image (an `asset:` URL string, ~100 B) this over-estimates by orders of magnitude, but it
 * is the correct ADMISSION bound: it must cover the worst channel or a pixel fallback would
 * exceed the budget the moment it happens. Making it lane-aware would require threading
 * lane information through the commit and preload paths, i.e. touching the visual ledger
 * this budget protects (plan §7.3). Formula unchanged on purpose.
 */
function playlistArtworkBytes(edge: number): number {
  return edge * edge * 7 + 54
}

function playlistHeroReadBytes(edge: PlaylistArtworkEdge): number {
  return Math.max(
    edge * edge * 4 + thumbnailPathMaxBytesForEdge(edge),
    playlistArtworkBytes(pixelEdgeWithin(edge)),
  )
}

async function waitForStartupStorage(path: string, cancelled: () => boolean) {
  // A disconnected network share can block a single filesystem call.
  // Bound the entire wait, including the probe currently running in Rust.
  let timer: number | undefined
  const timeout = new Promise<null>(resolve => {
    timer = window.setTimeout(() => resolve(null), 10_000)
  })
  try {
    while (!cancelled()) {
      const ready = await Promise.race([isExternalPath(path) ? externalTrackReady(path) : audioStorageReady(path), timeout])
      if (ready !== false) return ready === true
      if (await Promise.race([new Promise<void>(resolve => window.setTimeout(resolve, 500)), timeout]) === null) break
    }
    return false
  } finally {
    window.clearTimeout(timer)
  }
}


async function scanSelectedFolder(path:string, startup=false) {
  if (isExternalPath(path)) return externalFolder(path)
  if (isBlockedFolder(path)) throw new Error('原设备未连接，已暂停扫描该位置')
  const prefs = libraryPreferences()
  const minimumSeconds = Number(String(prefs['媒体库/忽略短音频'] ?? '6').match(/\d+/)?.[0] ?? 0)
  if (startup && identityCount() === undefined && prefs['扫描器/启动时扫描'] === false) {
    const cached = await scanSnapshot(path)
    if (cached?.sourceKind === 'folder' && Array.isArray(cached.tracks)) return cached
  }
  const playlist = await scanLibraryFolder(path, {
    startup, minimumSeconds, ignoreVideo:prefs['媒体库/忽略视频曲目'] !== false,
    parseCue:prefs['扫描器/解析 CUE 文件'] !== false, keepImage:!!prefs['列表/显示 CUE 光盘镜像文件'],
    encoding:String(prefs['扫描器/标签编码'] ?? 'UTF-8'),
  })
  if (identityCount() !== undefined) playlist.tracks = playlist.tracks.filter(t => !unavailablePath(t.sourcePath))
  if (typeof indexedDB !== 'undefined') void scanSnapshot(path,playlist)
  return playlist
}

function createPlaylistCoverClientId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID()
  return `playlist-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function releasePlaylistVisuals(visuals: Readonly<Record<string, PlaylistTrackVisual>>) {
  for (const visual of Object.values(visuals)) {
    if (visual.coverThumbnail) releasePlaylistCoverUrl(visual.coverThumbnail.src)
  }
}

function audioTrackMatchesDescriptor(
  track: AudioTrackRef | undefined,
  descriptor: AudioFolderTrackRef,
): track is AudioTrackRef {
  return track !== undefined
    && track.id === descriptor.id
    && normalizeAudioSourcePath(track.sourcePath) === normalizeAudioSourcePath(descriptor.sourcePath)
}

function hydratedCacheGet(cache: Map<string, AudioTrackRef>, sourcePath: string): AudioTrackRef | undefined {
  const cached = cache.get(sourcePath)
  if (!cached) return undefined
  cache.delete(sourcePath)
  cache.set(sourcePath, cached)
  return cached
}

function hydratedCacheSet(cache: Map<string, AudioTrackRef>, sourcePath: string, track: AudioTrackRef) {
  cache.delete(sourcePath)
  cache.set(sourcePath, track)
  while (cache.size > HYDRATED_TRACK_CACHE_CAPACITY) {
    const leastRecentlyUsedPath = cache.keys().next().value
    if (leastRecentlyUsedPath === undefined) break
    cache.delete(leastRecentlyUsedPath)
  }
}

export function playlistScope(playlist: AudioFolderPlaylist): string {
  return `${playlist.sourceKind}\u0000${normalizeAudioSourcePath(playlist.sourcePath)}`
}

const artworkPaths = new WeakMap<AudioFolderTrackRef, { raw: string; path: string }>()
function artworkSourcePath(descriptor: AudioFolderTrackRef) {
  const raw = descriptor.sourcePath
  const known = artworkPaths.get(descriptor)
  if (known?.raw === raw) return known.path
  const path = normalizeAudioSourcePath(raw)
  artworkPaths.set(descriptor, { raw, path })
  return path
}

function trackSummaryFromTrack(track: Track): TrackSummary {
  return {
    id: track.id,
    title: track.title,
    artist: track.artist,
    album: track.album,
    category: track.category,
    ...(track.stream ? { stream: track.stream } : {}),
  }
}

function mergePlaylistStationNames(source: AudioFolderPlaylist, names: ReadonlyMap<string, string>): AudioFolderPlaylist {
  let changed = false
  const tracks = source.tracks.map(track => {
    if (!isStreamSource(track)) return track
    const stationName = names.get(track.sourcePath) ?? nonEmptyText(track.stationName)
    if (!stationName || stationName === track.stationName) return track
    changed = true
    return { ...track, stationName }
  })
  return changed ? { ...source, tracks } : source
}

// Rows before any tag is known. Missing songs are expressed through
// `unavailableTrackIds`, so the artist/album fields never carry invented text
// (an empty string means "unknown", never the playlist name).
function playlistTrackSummaries(playlist: AudioFolderPlaylist): TrackSummary[] {
  return playlist.tracks.map((track) => {
    const { title, stream } = pendingPlaylistTrackRow(track)
    return {
      id: track.id,
      title,
      artist: '',
      album: '',
      category: stream ? 'stream' : 'local-audio',
      ...(stream ? { stream } : {}),
    }
  })
}

function resolveFolderCategory(track: AudioFolderTrackRef): string {
  const normalized = normalizeAudioSourcePath(track.sourcePath)
  const slash = normalized.lastIndexOf('/')
  return `folder:${slash > 0 ? normalized.slice(0, slash) : ''}`
}

function resolveShuffleCategory(
  track: AudioFolderTrackRef,
  summary: TrackSummary | undefined,
  row: PlaylistTrackRow | undefined,
  hydratedTrack: AudioTrackRef | undefined,
): string {
  const album = nonEmptyText(row?.libraryAlbumName)
    ?? nonEmptyText(row?.album)
    ?? nonEmptyText(hydratedTrack?.metadata.album)
    ?? nonEmptyText(summary?.album)
  if (album) return `album:${album}`
  if (summary?.category && summary.category !== 'local-audio') return `category:${summary.category}`
  return resolveFolderCategory(track)
}

function traversalShuffleMode(playlist: AudioFolderPlaylist, shuffleMode: ShuffleMode): ShuffleMode {
  const origin = playbackQueueOrigin(playlist)
  return origin?.kind === 'queue' || origin?.allSongsSort === 'random' && shuffleMode === 'shuffle-all' ? 'none' : shuffleMode
}

function buildCategoryGroupMap(ctx: PlaybackCategoryContext): ReadonlyMap<string, string> | undefined {
  return ctx.categories.some((item) => item.groupKey !== undefined)
    ? new Map(ctx.categories.map((item) => [item.key, item.groupKey ?? item.key]))
    : undefined
}

function atPlaylistBoundary(playlist: AudioFolderPlaylist, index: number, direction: Direction) {
  for (let i = index + direction; i >= 0 && i < playlist.tracks.length; i += direction) {
    if (playlist.tracks[i].available) return false
  }
  return true
}

function resolveAvailablePlaylistTarget(
  playlist: AudioFolderPlaylist,
  tracks: readonly TrackSummary[],
  originIndex: number,
  originTrackId: string,
  direction: Direction,
  shuffleMode: ShuffleMode,
  pageSession?: PageShuffleSession | null,
  indexById?: ReadonlyMap<string, number>,
): { index: number; track: AudioFolderTrackRef } | null {
  if (pageSession && pageSession.scope === playlistScope(playlist)) {
    const index = resolvePageShuffleTarget(pageSession, playlist.tracks, originTrackId, direction, indexById)
    return index === null ? null : { index, track: playlist.tracks[index] }
  }
  let targetIndex = resolveNextTrackIndex(tracks, originIndex, direction, traversalShuffleMode(playlist, shuffleMode))
  const step = direction < 0 ? -1 : 1
  for (let attempts = 0; attempts < playlist.tracks.length; attempts += 1) {
    const candidate = playlist.tracks[targetIndex]
    if (candidate?.available && (candidate.id !== originTrackId || playbackQueueOrigin(playlist)?.kind === 'queue' && targetIndex !== originIndex)) {
      return { index: targetIndex, track: candidate }
    }
    targetIndex = (targetIndex + step + playlist.tracks.length) % playlist.tracks.length
  }
  return null
}

function trackSummaryEqual(left: TrackSummary, right: TrackSummary): boolean {
  return left === right || (
    left.id === right.id
    && left.title === right.title
    && left.artist === right.artist
    && left.album === right.album
    && left.category === right.category
    && left.stream?.url === right.stream?.url
    && left.stream?.stationName === right.stream?.stationName
  )
}

function artworkContentEqual(artwork: TrackArtwork, track: Track): boolean {
  return artwork.id === track.id
    && artwork.coverTone === track.coverTone
    && artwork.coverFilePath === track.coverFilePath
    && artwork.coverImage === track.coverImage
    && artwork.coverImageFallback === track.coverImageFallback
}

function prefetchArtworkFromTrack(track: Track): TrackArtwork {
  return {
    id: track.id,
    coverTone: track.coverTone,
    coverFilePath: track.coverFilePath,
    coverImage: track.coverImage,
    coverImageFallback: track.coverImageFallback,
    resourceKey: `prefetch:${track.id}`,
  }
}

function volumeScalarToPercent(volume: number): number {
  if (!Number.isFinite(volume)) return 100
  return Math.min(100, Math.max(0, Math.round(volume * 100)))
}

function volumePercentToScalar(volume: number): number {
  return Math.min(1, Math.max(0, volume / 100))
}

function commandError(error: unknown): AudioCommandError {
  return isAudioCommandError(error) ? error : {
    code: 'INTERNAL_ERROR',
    message: appCopy.audio.unavailable,
    recoverable: true,
  }
}

function missingPlaylistTrackError(fileName: string): AudioCommandError {
  return {
    code: 'FILE_NOT_FOUND',
    message: `歌曲未找到：${fileName}`,
    recoverable: true,
  }
}

function audioErrorText(error: AudioCommandError | null): string | null {
  if (!error) return null
  return appCopy.audio.errors[error.code] ?? error.message
}

function audioCommandErrorEqual(left: AudioCommandError | null, right: AudioCommandError | null): boolean {
  return left === right || (
    left !== null
    && right !== null
    && left.code === right.code
    && left.message === right.message
    && left.recoverable === right.recoverable
  )
}

function audioPlaybackUiStateEqual(left: AudioPlaybackState | null, right: AudioPlaybackState): boolean {
  const leftTransition = left?.transportTransition ?? null
  const rightTransition = right.transportTransition ?? null
  return left !== null
    && left.phase === right.phase
    && left.generation === right.generation
    && left.currentTrackId === right.currentTrackId
    && left.durationMs === right.durationMs
    && left.volume === right.volume
    && left.transportSettledRequestId === right.transportSettledRequestId
    && (leftTransition === rightTransition || (
      leftTransition !== null
      && rightTransition !== null
      && leftTransition.requestId === rightTransition.requestId
      && leftTransition.target === rightTransition.target
      && leftTransition.durationMs === rightTransition.durationMs
    ))
    && audioCommandErrorEqual(left.error, right.error)
}

function audioStatusText(
  state: AudioPlaybackState | null,
  error: AudioCommandError | null,
  track: AudioTrackRef | null,
): string {
  const errorText = audioErrorText(error ?? state?.error ?? null)
  if (errorText) return errorText
  if (!state) return appCopy.audio.idle

  const fileName = track?.fileName ?? '本地音频'
  switch (state.phase) {
    case 'loading': return appCopy.audio.loading
    case 'ready': return appCopy.audio.ready(fileName)
    case 'playing': return appCopy.audio.playing(fileName)
    case 'paused': return appCopy.audio.paused(fileName)
    case 'stopped': return appCopy.audio.stopped(fileName)
    case 'ended': return appCopy.audio.ended(fileName)
    case 'error': return appCopy.audio.unavailable
    default: return appCopy.audio.idle
  }
}

export function useAudioPlayer(libraryVisible = true, backgroundArtworkAllowed = true, playerVisible = false) {
  const [queueTracks, setQueueTracks] = useState<TrackSummary[]>([])
  const [ratingsByTrackId, setRatingsByTrackId] = useState<Record<string, TrackRating>>(readTrackRatings)
  const ratingsRef = useRef(ratingsByTrackId)
  const feedbackByTrackId = useMemo(() => Object.fromEntries(Object.entries(ratingsByTrackId).flatMap<[string, TrackFeedback]>(([id, rating]) => rating === 5 ? [[id, 'liked' as const]] : rating === 1 ? [[id, 'disliked' as const]] : [])), [ratingsByTrackId])
  const [shuffleMode, setShuffleMode] = useState<ShuffleMode>(readShuffleMode)
  const [repeatMode, setRepeatMode] = useState<RepeatMode>(readRepeatMode)

  useEffect(() => {
    persistShuffleMode(shuffleMode)
  }, [shuffleMode])

  useEffect(() => {
    persistRepeatMode(repeatMode)
  }, [repeatMode])
  const [volume, setVolume] = useState(72)
  const [queueOpen, setQueueOpen] = useState(false)
  const [savedSession] = useState<SavedPlaybackSession | null>(readPlaybackSession)
  const savedSessionRef = useRef(savedSession)
  const sessionRestorePendingRef = useRef(savedSession !== null)
  const sessionRestoreStartedRef = useRef(false)
  const startupResumeIdRef = useRef<number | null>(null)
  const waitingForStorageRef = useRef(false)
  const startupRestoreTimedOutRef = useRef(false)
  const [startupRestoreReady, setStartupRestoreReady] = useState(savedSession === null)
  const scrobbleRef = useOnlinePlayback()
  const recentTrackerRef = useRef(new RecentlyPlayedTracker())
  useEffect(() => listeningHistory.start(), [])
  const [libraryQueue, setLibraryQueue] = useState(readLibraryQueue)
  const libraryQueueRef = useRef(libraryQueue)
  const nextEntry = useRef<string | null>(null)
  const afterCategory = useRef(false)
  const queueReturn = useRef<{
    playlist:AudioFolderPlaylist, index:number, context:PlaybackCategoryContext|null,
    shuffle:ShuffleMode, repeat:RepeatMode
  } | null>(null)
  const startQueued = useRef<(id: string, autoplay: boolean) => Promise<boolean>>(async () => false)
  const libraryQueueClearEpochRef = useRef(0)
  const queueConfirmedPlaybackRef = useRef<Pick<AudioPlaybackState, 'phase' | 'currentTrackId' | 'generation'> | null>(null)
  const [currentQueueEntryId, setCurrentQueueEntryId] = useState<string | null>(null)
  const libraryQueueCursorRef = useRef<{ scope: string; index: number } | null>(null)
  const libraryQueuePendingCursorRef = useRef<{ scope: string; index: number; requestId: number } | null>(null)
  const [bookmarks, setBookmarks] = useState(readBookmarks)
  const bookmarksRef = useRef(bookmarks)
  const bookmarkRestoringRef = useRef(false)
  const [bookmarkRestoring, setBookmarkRestoring] = useState(false)
  const bookmarkProgressSequenceRef = useRef(0)
  const [bookmarkProgressMotion, setBookmarkProgressMotion] = useState<PlayerTimelineViewModel['bookmarkProgressMotion']>(null)
  const [mostPlayed, setMostPlayed] = useState(readMostPlayed)
  const mostPlayedRef = useRef(mostPlayed)
  const clearMostPlayed = useCallback(() => {
    mostPlayedRef.current = []
    setMostPlayed([])
    try { writeMostPlayed([]) } catch (error) { console.error('Failed to clear most played', error) }
  }, [])
  const [recentlyPlayed, setRecentlyPlayed] = useState(readRecentlyPlayed)
  const recentlyPlayedRef = useRef(recentlyPlayed)
  const [audioState, setAudioState] = useState<AudioPlaybackState | null>(null)
  const [audioOutputInfo, setAudioOutputInfo] = useState<Awaited<ReturnType<typeof getAudioOutputInfo>>>(null)
  const [audioTrack, setAudioTrack] = useState<AudioTrackRef | null>(null)
  const [presentationTrack, setPresentationTrack] = useState<Track | null>(null)
  const [presentationArtwork, setPresentationArtwork] = useState<TrackArtwork | null>(null)
  type WindowedArtworkPrefetchCandidate = TrackArtworkPrefetchCandidate & Readonly<{
    distance: 1 | 2 | 3
  }>
  const [artworkPrefetchCandidates, setArtworkPrefetchCandidates] = useState<readonly WindowedArtworkPrefetchCandidate[]>([])
  const [selectionActivitySequence, setSelectionActivitySequence] = useState(0)
  const [selectionVisualIntent, setSelectionVisualIntent] = useState<TrackSelectionVisualIntent | null>(null)
  const [automaticContinuationVisual, setAutomaticContinuationVisual] = useState(false)
  const [detailsPending, setDetailsPending] = useState(false)
  const [contentState, setContentState] = useState<PlayerContentState>('empty')
  const [folderPlaylist, setFolderPlaylist] = useState<AudioFolderPlaylist | null>(null)
  // Only a direct playlist owns the queue's artwork. Playback snapshots can
  // differ from their source list, whose independent library cache warms it.
  const sourceArtworkAllowed = backgroundArtworkAllowed || (playerVisible && startupRestoreReady
    && folderPlaylist !== null && !playbackQueueOrigin(folderPlaylist))
  // Descriptors of a playlist whose first track is still loading. The duration
  // channel reads this so the whole list is measured in parallel with that load
  // instead of waiting for the full scope activation.
  const [pendingDurationPlaylist, setPendingDurationPlaylist] = useState<AudioFolderPlaylist | null>(null)
  const [sessionPlaylists, setSessionPlaylists] = useState<readonly AudioFolderPlaylist[]>([])
  const [streamPlaylist, setStreamPlaylist] = useState<AudioFolderPlaylist | null>(null)
  const streamPlaylistRef = useRef<AudioFolderPlaylist | null>(null)
  const [streamsLoading, setStreamsLoading] = useState(true)
  const [streamsError, setStreamsError] = useState<string | null>(null)
  const streamsRunRef = useRef(0)
  const streamMutationPendingRef = useRef(false)
  const observedStationNamesRef = useRef(new Map<string, string>())
  const streamInfoRefreshQueuedRef = useRef(false)
  const lastStationReadyRef = useRef<string | null>(null)
  const externalFolders = useExternalFolders()
  const externalRoots = useMemo(() => externalFolders.map(f => ({path:f.sourcePath,selected:true,directoryRules:[]})),[externalFolders])
  const externalRootsRef = useRef(externalRoots)
  const [libraryFolderPlaylists, setLibraryFolderPlaylists] = useState<readonly AudioFolderPlaylist[]>([])
  const [libraryAddedTimes, setLibraryAddedTimes] = useState(readLibraryAddedTimes)
  const libraryAddedTimesRef = useRef(libraryAddedTimes)
  const libraryFolderPlaylistsRef = useRef(libraryFolderPlaylists)
  useLayoutEffect(() => {
    libraryFolderPlaylistsRef.current = externalFolders.length ? [...libraryFolderPlaylists,...externalFolders] : libraryFolderPlaylists
  }, [libraryFolderPlaylists,externalFolders])
  const [manualOrders, setManualOrders] = useState(() => readManualSongOrders().orders)
  const manualOrdersRef = useRef(manualOrders)
  const [folderSettings, setFolderSettings] = useState<LibraryFolderSettings | null>(null)
  const folderSettingsRef = useRef<LibraryFolderSettings | null>(null)
  const pendingFolderSettingsRef = useRef<LibraryFolderSettings | null>(null)
  const [folderSelectionOpen, setFolderSelectionOpen] = useState(false)
  const [folderSelectionSaving, setFolderSelectionSaving] = useState(false)
  const [folderSelectionError, setFolderSelectionError] = useState<string>()
  const [selectedFolderPaths, setSelectedFolderPaths] = useState<readonly string[]>([])
  const [libraryFolderErrors, setLibraryFolderErrors] = useState<Readonly<Record<string, string>>>({})
  const [libraryStatus, setLibraryStatus] = useState<'loading' | 'ready' | 'clearing' | 'error'>('loading')
  const [libraryRestorePending, setLibraryRestorePending] = useState(true)
  const [libraryImportPending, setLibraryImportPending] = useState(false)
  const [deletePending, setDeletePending] = useState(false)
  const deletePendingRef = useRef(false)
  const descriptorMutationGenerationRef = useRef(0)
  const registeredM3uScopesRef = useRef(new Set<string>())
  const [playlistRestorePending, setPlaylistRestorePending] = useState(true)
  const libraryImportPendingRef = useRef(false)
  const [libraryRescanPending, setLibraryRescanPending] = useState(false)
  const [playlistRescanPending, setPlaylistRescanPending] = useState(false)
  const libraryStatusRef = useRef(libraryStatus)
  const libraryRestorePendingRef = useRef(libraryRestorePending)
  useLayoutEffect(() => {
    libraryStatusRef.current = libraryStatus
    libraryRestorePendingRef.current = libraryRestorePending
  }, [libraryStatus, libraryRestorePending])
  const [, setPlaylistTrackVisuals] = useState<Readonly<Record<string, PlaylistTrackVisual>>>({})
  const [playlistTrackMetadata, setPlaylistTrackMetadata] = useState<Readonly<Record<string, PlaylistTrackMetadata>>>({})
  // Read-only tag summaries, keyed by playlist scope. This is a third channel:
  // it never writes `playlistTrackMetadata` (first-write-wins would truncate the
  // hydration pump) and never owns playlist identity.
  const [playlistTrackSummariesByScope, setPlaylistTrackSummariesByScope] = useState<
    Readonly<Record<string, Readonly<Record<string, PlaylistTrackRow>>>>
  >({})
  const [playlistSummaryStatusByScope, setPlaylistSummaryStatusByScope] = useState<
    Readonly<Record<string, PlaylistSummaryStatus>>
  >({})
  const [audioError, setAudioError] = useState<AudioCommandError | null>(null)
  const [audioBusy, setAudioBusy] = useState(false)
  const [selectionPending, setSelectionPending] = useState(false)
  const [transportBusy, setTransportBusy] = useState(false)
  const [volumeBusy, setVolumeBusy] = useState(false)
  const [timelinePosition, setTimelinePosition] = useState(0)
  const [timelineInteraction, setTimelineInteraction] = useState<PlayerTimelineInteraction>('following')

  const endingTrackRef = useRef<string | null>(null)
  const seekRequestIdRef = useRef(0)
  const audioStateRequestGenerationRef = useRef(0)
  const timelineInteractionRef = useRef<PlayerTimelineInteraction>('following')
  const timelinePositionRef = useRef(0)
  const visualTimelineClock = useMemo(() => createPlayerVisualTimelineClock(), [])
  const timelineAnchorRef = useRef({ positionSeconds: 0, at: 0, trackId: null as string | null })
  const seekTargetGuardRef = useRef<{ trackId: string; positionMs: number; expiresAt: number } | null>(null)
  const transportIntentRef = useRef<TransportIntentPhase | null>(null)
  const desiredTransportRequestRef = useRef<TransportRequest | null>(null)
  const transportCommandRunningRef = useRef(false)
  const activePlaybackTransitionRef = useRef<AudioTransitionPlaybackInput | null>(null)
  const playbackTransitionCommandRequestIdRef = useRef<number | null>(null)
  const transportRollbackStateRef = useRef<AudioPlaybackState | null>(null)
  const confirmedVolumeRef = useRef(volume)
  const desiredVolumeRef = useRef<number | null>(null)
  const volumeCommandRunningRef = useRef(false)
  const audioTrackRef = useRef<AudioTrackRef | null>(null)
  const audioTrackRequestIdRef = useRef(0)
  const audioTrackRequestTrackIdRef = useRef<string | null>(null)
  const audioSelectionInProgressRef = useRef(false)
  const selectionRequestIdRef = useRef(0)
  const selectionActivitySequenceRef = useRef(0)
  const pendingSelectionRef = useRef<PendingTrackSelection | null>(null)
  const streamDetailsIdentityRef = useRef<StreamDetailsIdentity | null>(null)
  const deferredStreamAuthorRef = useRef<StreamAuthorSnapshot | null>(null)
  const presentationTrackRef = useRef<Track | null>(null)
  const presentationArtworkRef = useRef<TrackArtwork | null>(null)
  const detailsPendingRef = useRef(false)
  const hydratedAudioTrackCacheRef = useRef(new Map<string, AudioTrackRef>())
  const hydrationInFlightRef = useRef(new Map<string, Promise<AudioTrackRef>>())
  const artworkPrefetchGenerationRef = useRef(0)
  const artworkPrefetchKeyRef = useRef<string | null>(null)
  const playlistVisualGenerationRef = useRef(0)
  const playlistVisualDesiredIdsRef = useRef<ReadonlySet<string>>(new Set())
  const playlistScrollingFastRef = useRef(false)
  const playlistVisiblePathsReturnedRef = useRef(0)
  const folderPlaylistTrackMapRef = useRef<{ playlist: AudioFolderPlaylist | null; byId: Map<string, AudioFolderTrackRef> }>({
    playlist: null, byId: new Map(),
  })
  const getFolderTrackMap = (playlist: AudioFolderPlaylist | null | undefined) => {
    const target = playlist ?? null
    const cached = folderPlaylistTrackMapRef.current
    if (cached.playlist === target) return cached.byId
    const byId = new Map<string, AudioFolderTrackRef>()
    if (target) for (const descriptor of target.tracks) byId.set(descriptor.id, descriptor)
    folderPlaylistTrackMapRef.current = { playlist: target, byId }
    return byId
  }
  const visiblePlaylistTrackIdsRef = useRef<readonly string[]>([])
  const playlistArtworkDemandRef = useRef<PlaylistArtworkDemand | undefined>(undefined)
  const keepPersistentPlaylistArtworkRef = useRef(false)
  const showPlaylistArtworkRef = useRef(true)
  const libraryVisibleRef = useRef(libraryVisible)
  const backgroundArtworkAllowedRef = useRef(sourceArtworkAllowed)
  useLayoutEffect(() => { backgroundArtworkAllowedRef.current = sourceArtworkAllowed }, [sourceArtworkAllowed])
  const playlistTrackMetadataRef = useRef<Readonly<Record<string, PlaylistTrackMetadata>>>({})
  const playlistVisualWindowKeyRef = useRef<{
    epoch: number; scope: string; keepPersistentArtwork: boolean; scrollingFast: boolean; heroKey: string
    visible: string[]; held: string[]; budgeted: string[]; sources: string[]; warm: string[]
  } | null>(null)
  const playlistTrackVisualsRef = useRef<Readonly<Record<string, PlaylistTrackVisual>>>({})
  const playlistTrackVisualsStateRef = useRef<Readonly<Record<string, PlaylistTrackVisual>>>(playlistTrackVisualsRef.current)
  const playlistVisualEdgeRef = useRef(new Map<string, PlaylistArtworkEdge>())
  const playlistVisualStaleIdsRef = useRef(new Set<string>())
  const currentArtworkRefreshRef = useRef(0)
  const playlistVisualSourceRef = useRef(new Map<string, string>())
  /**
   * The one hero publication this owner holds.
   *
   * A single slot, not a `Record`: one displayed detail page has exactly one
   * hero, and a map would be indexable by track id, which is exactly the
   * confusion this whole design removes. Rows never read it, and it never enters
   * `playlistTrackVisualsRef`.
   */
  const playlistHeroVisualRef = useRef<PlaylistHeroVisual | undefined>(undefined)
  /** Tier the current hero publication was produced at. */
  const playlistHeroEdgeRef = useRef<PlaylistArtworkEdge | undefined>(undefined)
  /** Resource the current hero publication describes. */
  const playlistHeroSourceRef = useRef<PlaylistHeroSource | undefined>(undefined)
  /** Monotonic hero request generation; the only basis for dropping a late reply. */
  const playlistHeroGenerationRef = useRef(0)
  /** In-flight hero job, so a demand pass cannot start the same read twice. */
  const playlistHeroActiveJobRef = useRef<PlaylistHeroJob | undefined>(undefined)
  const playlistHeroPendingStartRef = useRef<(() => void) | undefined>(undefined)
  /**
   * Hero identities whose one automatic recovery already ended without a usable
   * image, mapped to the identity it describes.
   *
   * Without it the next demand pass would immediately re-read the exact URL the
   * DOM just rejected, which is the path → DOM-fail → path loop. The value is the
   * identity, so a revision change or a different track re-admits naturally.
   */
  const playlistHeroSettledRef = useRef(new Map<string, string>())
  const [playlistArtworkStore] = useState(() => createPlaylistArtworkStore(() => undefined))
  // The bridge keeps only committed identity primitives. It does not retain a
  // mutable playback-source ref inside the externally subscribed reader.
  const artworkOwnerIdentityRef = useRef<{ scope: string; firstId?: string; currentId?: string }>({ scope: '' })
  useLayoutEffect(() => {
    artworkOwnerIdentityRef.current = {
      scope: folderPlaylist ? playlistScope(folderPlaylist) : '',
      firstId: folderPlaylist?.tracks[0]?.id,
      currentId: presentationTrack?.id,
    }
    playlistArtworkStore.notifyAll()
  }, [folderPlaylist, presentationTrack?.id, playlistArtworkStore])
  const parsedKeyCacheRef = useRef(new Map<string, [string, string, string, string?]>())
  const subscribedKeysByTrackIdRef = useRef(new Map<string, Set<string>>())
  useLayoutEffect(() => {
    const parsedKeys = parsedKeyCacheRef.current
    const subscribedKeysByTrackId = subscribedKeysByTrackIdRef.current
    const parseKey = (key: string) => {
      let tuple = parsedKeys.get(key)
      if (!tuple) {
        tuple = JSON.parse(key) as [string, string, string, string?]
        parsedKeys.set(key, tuple)
      }
      return tuple
    }
    playlistArtworkStore.bind((key) => {
      const tuple = parseKey(key)
      if (isHeroArtworkKey(tuple)) {
        const hero = playlistHeroSourceRef.current
        // The hero triple must equal the hero slot's own resource. The first three
        // elements are derived from the row key, so this only fails when the hero
        // publication describes a different playlist/track/path.
        if (!hero || hero.scope !== tuple[0] || hero.trackId !== tuple[1] || hero.sourcePath !== tuple[2]) {
          return undefined
        }
        return playlistHeroVisualRef.current
      }
      const [scope, id, path] = tuple
      if (artworkOwnerIdentityRef.current.scope !== scope || playlistVisualSourceRef.current.get(id) !== path) return undefined
      return playlistTrackVisualsRef.current[id]
    }, undefined, (key, subscribed) => {
      const tuple = parseKey(key)
      if (!subscribed) parsedKeys.delete(key)
      if (isHeroArtworkKey(tuple)) return
      const trackId = tuple[1]
      let keys = subscribedKeysByTrackId.get(trackId)
      if (subscribed) {
        if (!keys) {
          keys = new Set()
          subscribedKeysByTrackId.set(trackId, keys)
        }
        keys.add(key)
      } else if (keys) {
        keys.delete(key)
        if (keys.size === 0) subscribedKeysByTrackId.delete(trackId)
      }
    })
  }, [playlistArtworkStore])
  const playlistArtworkSource = useMemo(() => ({ store: playlistArtworkStore,
    keyByTrackId: new Map(folderPlaylist?.tracks.map(item => [item.id,
      playlistArtworkKey(playlistScope(folderPlaylist), item.id, item.sourcePath)])),
  }), [folderPlaylist, playlistArtworkStore])
  const queueVisibleRef = useRef(queueOpen && playerVisible)
  useLayoutEffect(() => { queueVisibleRef.current = queueOpen && playerVisible }, [queueOpen, playerVisible])
  const persistentVisualsRef = useRef<{ first?: PlaylistTrackVisual; current?: PlaylistTrackVisual }>({})
  const pendingPlaylistVisualUpdatesRef = useRef(new Map<string, PlaylistTrackVisual>())
  const pendingPlaylistVisualFrameRef = useRef<number | null>(null)
  const pendingPlaylistVisualTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const publishPlaylistVisuals = useCallback((next: Readonly<Record<string, PlaylistTrackVisual>>, changedTrackIds?: readonly string[]) => {
    playlistTrackVisualsRef.current = next
    const subscribedKeysByTrackId = subscribedKeysByTrackIdRef.current
    if (changedTrackIds?.length && subscribedKeysByTrackId.size > 0) {
      const targetKeys = new Set<string>()
      for (const trackId of changedTrackIds) {
        const keys = subscribedKeysByTrackId.get(trackId)
        if (keys) for (const key of keys) targetKeys.add(key)
      }
      if (targetKeys.size > 0) playlistArtworkStore.notify(targetKeys)
    } else if (!changedTrackIds || changedTrackIds.length > 0) {
      playlistArtworkStore.notifyAll()
    }
    const { firstId, currentId } = artworkOwnerIdentityRef.current
    // Persistent hero/dock/queue consumers keep their normal shell snapshots.
    // Ordinary list thumbnails notify their own card instead of the whole shell.
    const first = firstId ? next[firstId] : undefined
    const current = currentId ? next[currentId] : undefined
    const previous = persistentVisualsRef.current
    persistentVisualsRef.current = { first, current }
    if (queueVisibleRef.current || first !== previous.first || current !== previous.current) {
      playlistTrackVisualsStateRef.current = next
      setPlaylistTrackVisuals(next)
    }
  }, [playlistArtworkStore])
  const clearPendingPlaylistVisualUpdates = useCallback(() => {
    if (pendingPlaylistVisualFrameRef.current !== null) {
      cancelAnimationFrame(pendingPlaylistVisualFrameRef.current)
      pendingPlaylistVisualFrameRef.current = null
    }
    if (pendingPlaylistVisualTimerRef.current !== null) {
      clearTimeout(pendingPlaylistVisualTimerRef.current)
      pendingPlaylistVisualTimerRef.current = null
    }
    const pending = pendingPlaylistVisualUpdatesRef.current
    if (pending.size === 0) return
    for (const [trackId, visual] of pending) {
      const committedSrc = playlistTrackVisualsRef.current[trackId]?.coverThumbnail?.src
      if (visual.coverThumbnail && visual.coverThumbnail.src !== committedSrc) {
        releasePlaylistCoverUrl(visual.coverThumbnail.src)
      }
    }
    pending.clear()
  }, [])
  const flushPendingPlaylistVisualUpdates = useCallback(() => {
    if (pendingPlaylistVisualFrameRef.current !== null) {
      cancelAnimationFrame(pendingPlaylistVisualFrameRef.current)
      pendingPlaylistVisualFrameRef.current = null
    }
    if (pendingPlaylistVisualTimerRef.current !== null) {
      clearTimeout(pendingPlaylistVisualTimerRef.current)
      pendingPlaylistVisualTimerRef.current = null
    }
    const pending = pendingPlaylistVisualUpdatesRef.current
    if (pending.size === 0) return
    const currentVisuals = playlistTrackVisualsRef.current
    const nextVisuals: Record<string, PlaylistTrackVisual> =
      currentVisuals === playlistTrackVisualsStateRef.current
        ? { ...currentVisuals }
        : currentVisuals as Record<string, PlaylistTrackVisual>
    const changedTrackIds: string[] = []
    for (const [trackId, visual] of pending) {
      nextVisuals[trackId] = visual
      changedTrackIds.push(trackId)
    }
    pending.clear()
    publishPlaylistVisuals(nextVisuals, changedTrackIds)
  }, [publishPlaylistVisuals])

  const playlistDesiredEdgeRef = useRef(new Map<string, PlaylistArtworkEdge>())
  /**
   * Build the immutable snapshot for one playlist track's artwork.
   *
   * The identity carries the normalized source path, which is also what the
   * hydration lane validates against, so a job that survives a scope change cannot
   * publish a token for a resource it no longer describes.
   *
   * `slot` and `identity` are parameters rather than derived inside: the row lane
   * and the hero lane publish through this one function with their own slot id and
   * identity, so neither can grow a second, subtly different presentation. The
   * five-field token contract of `createCoverPresentation` is never bypassed.
   */
  const playlistVisualPresentation = useCallback((
    slot: string,
    identity: string,
    image: PlaylistCoverImage,
  ): CoverPresentation => {
    const publishGeneration = (playlistVisualPublishRef.current.get(slot) ?? 0) + 1
    playlistVisualPublishRef.current.set(slot, publishGeneration)
    return createCoverPresentation({
      key: slot,
      identity,
      sessionGeneration: playlistArtworkSessionRef.current,
      publishGeneration,
      src: image.src,
      image,
    })
  }, [])
  /**
   * Publish the hero slot.
   *
   * Deliberately does NOT call `publishPlaylistVisuals`: that would re-render the
   * whole shell for one hero bitmap arriving, and it would pull the hero into the
   * `first`/`current` shell snapshot that exists for the dock and queue. The store
   * notification reaches only the hero subscription.
   */
  const publishPlaylistHero = useCallback((
    visual: PlaylistHeroVisual | undefined,
    edge: PlaylistArtworkEdge | undefined,
    source: PlaylistHeroSource | undefined,
  ) => {
    playlistHeroVisualRef.current = visual
    playlistHeroEdgeRef.current = edge
    playlistHeroSourceRef.current = source
    const key = source ? heroPlaylistArtworkKey(playlistArtworkKey(source.scope, source.trackId, source.sourcePath)) : undefined
    if (key) playlistArtworkStore.notify([key])
  }, [playlistArtworkStore])
  /**
   * Drop the hero publication and release what it owned.
   *
   * The URL must be released before the refs are cleared, and the old key must be
   * notified afterwards: a subscriber still mounted on the old hero key has to
   * observe `undefined` (and fall back to the row preview), not keep rendering a
   * URL nobody owns any more.
   */
  const clearPlaylistHero = useCallback(() => {
    const previous = playlistHeroVisualRef.current
    const source = playlistHeroSourceRef.current
    playlistHeroVisualRef.current = undefined
    playlistHeroEdgeRef.current = undefined
    playlistHeroSourceRef.current = undefined
    // Invalidate any in-flight hero read: its reply must not publish.
    playlistHeroGenerationRef.current += 1
    playlistHeroPendingStartRef.current = undefined
    // Keep the active slot until the invalidated read finishes. It may still
    // hold a native decode or a prepared bitmap while the next request waits.
    for (const pending of playlistHeroPendingReplacementRef.current.values()) {
      if (pending.previous.coverThumbnail) releasePlaylistCoverUrl(pending.previous.coverThumbnail.src)
    }
    playlistHeroPendingReplacementRef.current.clear()
    syncPlaylistReplacementObserverRef.current()
    if (previous?.coverThumbnail) releasePlaylistCoverUrl(previous.coverThumbnail.src)
    if (source) {
      playlistArtworkStore.notify([heroPlaylistArtworkKey(
        playlistArtworkKey(source.scope, source.trackId, source.sourcePath))])
    }
  }, [playlistArtworkStore])
  const playlistVisualHydrationQueueRef = useRef<PlaylistVisualHydrationJob[]>([])
  const playlistVisualHydrationActiveRef = useRef(0)
  // Hydration width. `null` means "no backend report yet", which is distinct from any numeric
  // width: a report of 1 or 2 must be able to move the hook *down* from its starting point, and
  // a numeric default would make the monotonic check below reject exactly those reports. See
  // `PLAYLIST_VISUAL_ADMISSION_FLOOR` for the value used before a report arrives.
  const playlistVisualAdmissionWidthRef = useRef<number | null>(null)
  const playlistVisualHydrationActiveJobsRef = useRef(new Map<string, PlaylistVisualHydrationJob>())
  const playlistVisualRequiredIdsRef = useRef<ReadonlySet<string>>(new Set())
  const playlistOptionalIdleRef = useRef<OptionalIdleHandle | null>(null)
  const playlistOptionalIdleReadyRef = useRef(false)
  const playlistFastScrollSettledAtRef = useRef(0)
  const playlistOptionalDelayTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const playlistCoverClientIdRef = useRef<string | null>(null)
  if (playlistCoverClientIdRef.current === null) {
    playlistCoverClientIdRef.current = createPlaylistCoverClientId()
  }
  const playlistCoverWindowBeginRef = useRef<Promise<void>>(Promise.resolve())
  const playlistCoverSessionRef = useRef<Promise<number> | null>(null)
  /**
   * Last generation the backend cover window reported.
   *
   * Recovery jobs are queued from a DOM event, which is outside any demand pass,
   * so they need the current window generation without awaiting a new one.
   */
  const playlistCoverBackendGenerationRef = useRef(0)
  const playlistCoverSessionFailuresRef = useRef(0)
  const playlistCoverSessionRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const refreshPlaylistVisualDemandRef = useRef<() => void>(() => undefined)
  const expirePlaylistArtworkGrace = useCallback(() => {
    playlistVisualWindowKeyRef.current = null
    refreshPlaylistVisualDemandRef.current()
  }, [])
  const [playlistArtworkGrace] = useState(() => createPlaylistArtworkGrace())
  useEffect(() => {
    playlistArtworkGrace.setExpiryHandler(expirePlaylistArtworkGrace)
  }, [expirePlaylistArtworkGrace, playlistArtworkGrace])
  const playlistVisualRetryTimersRef = useRef(new Map<string, ReturnType<typeof setTimeout>>())
  const playlistVisualFailedRef = useRef(new Map<string, string>())
  /**
   * Owner lifetime id for this hook's published playlist artwork.
   *
   * Process-wide and never reused, so a report can be attributed to the owner that
   * published the snapshot even across an unmount/remount of the shell.
   */
  const playlistArtworkSessionRef = useRef(0)
  if (playlistArtworkSessionRef.current === 0) playlistArtworkSessionRef.current = nextCoverSessionGeneration()
  /** Publish sequence per track; every actual commit replaces the generation. */
  const playlistVisualPublishRef = useRef(new Map<string, number>())
  /**
   * Queue of forced pixel recoveries waiting for the hydration pump.
   *
   * A separate queue from the normal hydration jobs, because a forced recovery has
   * to bypass the admission predicate that skips a track whose visual already
   * matches its requested edge. The pump drains this first.
   */
  const playlistForcedRecoveryQueueRef = useRef<PlaylistVisualHydrationJob[]>([])
  /**
   * Tracks whose single automatic recovery already ended without an image.
   *
   * This is a *transient* verdict: it keeps the pump from looping on the same
   * failure while the viewport does not change, and it is cleared by exactly the
   * documented retry triggers (identity change, owner lifecycle, re-entry into
   * demand). It is deliberately not `playlistVisualFailedRef`, which is a
   * session-scoped "do not read again" verdict and would turn a temporary I/O
   * problem into permanent missing artwork.
   */
  const playlistVisualTransientRef = useRef(new Map<string, string>())
  /**
   * The one bounded automatic pixel recovery per track/epoch.
   *
   * Shared with the other two cover owners, so "one recovery per epoch" means the
   * same thing everywhere. A stored record that is *not* replaced by a DOM load is
   * what stops a healthy load from restoring the right to recover.
   */
  const playlistArtworkRecoveryRef = useRef<CoverRecoveryLedger | null>(null)
  if (playlistArtworkRecoveryRef.current === null) playlistArtworkRecoveryRef.current = createCoverRecoveryLedger()
  const playlistPendingReplacementRef = useRef(new Map<string, { trackId: string; previous: PlaylistTrackVisual; edge: PlaylistArtworkEdge; olderVisuals: Array<{ visual: PlaylistTrackVisual; edge: PlaylistArtworkEdge }> }>())
  /**
   * Superseded hero URLs awaiting DOM confirmation, keyed by the replacement URL.
   *
   * A separate map from `playlistPendingReplacementRef` on purpose: that one is
   * indexed by trackId and is the row table's retirement ledger. Sharing it would
   * let a hero entry be resolved as a row replacement. The retirement rule itself
   * is shared (`retireLoadedReplacement` takes the map).
   */
  const playlistHeroPendingReplacementRef = useRef(new Map<string, CoverReplacementPending>())
  const syncPlaylistReplacementObserverRef = useRef<() => void>(() => {})
  const artworkPrimeDirectionRef = useRef<Direction>(1)
  const stagedTrackDetailsRef = useRef<{
    requestId: number
    track: AudioTrackRef
  } | null>(null)
  const playlistScopeRef = useRef<string | null>(null)
  const playlistScopeEpochRef = useRef(0)
  // Descriptor snapshots per scope, so a pass can be started for a list the user
  // only browsed and survive an unrelated activation.
  const sessionPlaylistDescriptorsRef = useRef(new Map<string, AudioFolderPlaylist>())
  const playlistAddSnapshotsRef = useRef(new WeakMap<PlaylistAddSnapshot, ReadonlyMap<string, AudioFolderTrackRef>>())
  const libraryPlaylistObjectsRef = useRef(new WeakSet<AudioFolderPlaylist>())
  // Provenance survives root removal so a missing library detail cannot fall
  // back to an older playback snapshot. This retains no tracks or artwork.
  const knownLibraryFolderScopesRef = useRef(new Set<string>())
  const libraryEpochRef = useRef(0)
  const libraryImportRunRef = useRef(0)
  const librarySavePendingRef = useRef(false)
  const coverWarmupQueueRef = useRef<Array<{ epoch: number; paths: string[] }>>([])
  const coverWarmupRunningRef = useRef(false)
  const selectedFolderPathsRef = useRef<readonly string[]>([])
  const libraryMutationRef = useRef<Promise<void>>(Promise.resolve())
  const playlistSummaryRowsRef = useRef<Readonly<Record<string, Readonly<Record<string, PlaylistTrackRow>>>>>({})
  const playlistSummaryStatusRef = useRef<Readonly<Record<string, PlaylistSummaryStatus>>>({})
  const playlistSummaryRunRef = useRef(new Map<string, { runId: number; fingerprint: string; libraryEpoch: number | null }>())
  const playlistSummaryRunIdRef = useRef(0)
  const playlistSummaryDisposedRef = useRef(false)
  const trackCardPreviewIdRef = useRef(0)
  const preparedTrackCardPreviewRef = useRef<PreparedTrackCardPreview | null>(null)
  // Visual navigation is intentionally ahead of the audio engine during a burst.
  // It is the origin for subsequent gestures; audioState remains the confirmed
  // backend cursor and requestId fencing reconciles the two independently.
  const logicalCursorTrackIdRef = useRef<string | null>(null)
  const desiredAudioTrackIdRef = useRef<string | null>(null)
  const artworkRevisionRef = useRef(0)
  const latestAudioStateRef = useRef<AudioPlaybackState | null>(null)
  const audioErrorRef = useRef<AudioCommandError | null>(null)
  const folderPlaylistRef = useRef<AudioFolderPlaylist | null>(null)
  const pageShuffleSessionRef = useRef<PageShuffleSession | null>(null)
  const categoryPlaybackContextRef = useRef<PlaybackCategoryContext | null>(null)
  const categoryShuffleSessionRef = useRef<CategoryShuffleSession | null>(null)
  const globalFlatShuffleSessionRef = useRef<GlobalFlatShuffleSession | null>(null)
  const pageShuffleScopeLockedRef = useRef(false)
  const selectPlaybackQueueTrackRef = useRef<((
    selection: PlaybackQueueSelection,
    trackId: string,
    options?: {
      shuffleMode?: 'shuffle-all'
      repeatMode?: RepeatMode
      shuffleOrder?: readonly string[]
      autoplay?: boolean
      suppressCardFlip?: boolean
      categoryContext?: PlaybackCategoryContext
      preserveCategorySession?: boolean
      sessionOrder?: readonly string[]
      sessionMode?: ActiveShuffleMode
      visualSource?: TrackSelectionVisualSource
      visualDirection?: Direction
      previewToken?: PreparedTrackCardPreview
      expected?: { trackId: string; generation: number | null; sequence: number; kind: 'highest-rated' | 'lowest-rated' }
    },
  ) => Promise<boolean>) | null>(null)
  const [libraryShuffleOrder, setLibraryShuffleOrder] = useState<{ kind: PlaybackQueueOrigin['kind']; order: readonly string[] }>()
  const buildShuffleTracks = useCallback((playlist: AudioFolderPlaylist, summaries: readonly TrackSummary[]): ShuffleTrack[] => {
    const scope = playlistScope(playlist)
    const summaryRows = playlistSummaryRowsRef.current[scope]
    const summaryById = new Map(summaries.map((item) => [item.id, item]))
    let fallbackRows: Map<string, PlaylistTrackRow> | null = null
    const findSummaryRow = (trackId: string): PlaylistTrackRow | undefined => {
      const direct = summaryRows?.[trackId]
      if (direct) return direct
      if (!fallbackRows) {
        fallbackRows = new Map<string, PlaylistTrackRow>()
        for (const rowsByScope of Object.values(playlistSummaryRowsRef.current)) {
          for (const [id, row] of Object.entries(rowsByScope)) {
            if (!fallbackRows.has(id)) fallbackRows.set(id, row)
          }
        }
      }
      return fallbackRows.get(trackId)
    }
    return playlist.tracks.map((track) => ({
      id: track.id,
      sourcePath: track.sourcePath,
      available: track.available,
      category: resolveShuffleCategory(
        track,
        summaryById.get(track.id),
        findSummaryRow(track.id),
        hydratedCacheGet(hydratedAudioTrackCacheRef.current, track.sourcePath),
      ),
      folderCategory: resolveFolderCategory(track),
    }))
  }, [])
  const getCategoryShuffleSession = useCallback((
    ctx: PlaybackCategoryContext,
    currentOrder?: readonly string[],
  ): CategoryShuffleSession | null => {
    if (shuffleMode === 'none' || shuffleMode === 'shuffle-all' || ctx.categories.length < 2) return null
    const keys = ctx.categories.map((item) => item.key)
    const existing = categoryShuffleSessionRef.current
    const existingKeys = existing ? new Set(existing.categoryOrder) : null
    if (
      existing
      && existingKeys
      && existing.mode === shuffleMode
      && existing.categoryOrder.length === keys.length
      && keys.every((key) => existingKeys.has(key))
      && existingKeys.has(ctx.currentCategoryKey)
    ) {
      if (currentOrder && !existing.trackOrdersByCategory.has(ctx.currentCategoryKey)) {
        existing.trackOrdersByCategory.set(ctx.currentCategoryKey, currentOrder)
      }
      return existing
    }
    const categoryOrder = createCategoryShuffleOrder(keys, shuffleMode, {
      anchorKey: ctx.currentCategoryKey,
      groupKeyByCategory: buildCategoryGroupMap(ctx),
    })
    const trackOrdersByCategory = new Map<string, readonly string[]>()
    if (currentOrder) trackOrdersByCategory.set(ctx.currentCategoryKey, currentOrder)
    const session: CategoryShuffleSession = { mode: shuffleMode, categoryOrder, trackOrdersByCategory }
    categoryShuffleSessionRef.current = session
    return session
  }, [shuffleMode])
  const createReshuffledSession = useCallback((
    playlist: AudioFolderPlaylist,
    excludeFirstSourcePath?: string,
  ): PageShuffleSession | null => {
    const origin = playbackQueueOrigin(playlist)
    if (origin?.kind === 'queue' || shuffleMode === 'none') return null
    const scope = playlistScope(playlist)
    const tracks = buildShuffleTracks(playlist, queueTracks)
    const hasCategories = Boolean(categoryPlaybackContextRef.current && categoryPlaybackContextRef.current.categories.length >= 2)
    const order = hasCategories
      ? resolveCategoryTrackOrder(tracks, shuffleMode, { excludeFirstSourcePath })
      : createShuffleSessionOrder(tracks, shuffleMode, {
        excludeFirstSourcePath,
        singleCategory: origin?.kind === 'playlist' && shuffleMode === 'shuffle-category-order',
      })
    return { scope, mode: shuffleMode, order }
  }, [buildShuffleTracks, queueTracks, shuffleMode])
  const getPageShuffleSession = useCallback((playlist: AudioFolderPlaylist, currentId: string): PageShuffleSession | null => {
    const origin = playbackQueueOrigin(playlist)
    if (origin?.kind === 'queue' || shuffleMode === 'none') return null
    const scope = playlistScope(playlist)
    const existing = pageShuffleSessionRef.current
    if (existing?.scope === scope && (!existing.mode || existing.mode === shuffleMode) && shufflePosition(existing.order, currentId) >= 0) {
      if (categoryPlaybackContextRef.current) getCategoryShuffleSession(categoryPlaybackContextRef.current, existing.order)
      return existing
    }
    if (!playlist.tracks.some((track) => track.id === currentId)) return null
    const tracks = buildShuffleTracks(playlist, queueTracks)
    const ctx = categoryPlaybackContextRef.current
    // Random-sorted snapshots already store the traversal, including the
    // chosen direction. Other restored snapshots start a fresh shuffle plan.
    const order = origin?.allSongsSort === 'random' && shuffleMode === 'shuffle-all'
      ? playlist.tracks.filter(track => track.available).map(track => track.id)
      : ctx && ctx.categories.length >= 2
        ? resolveCategoryTrackOrder(tracks, shuffleMode, { anchorTrackId: currentId })
        : createShuffleSessionOrder(tracks, shuffleMode, {
          anchorTrackId: currentId,
          singleCategory: origin?.kind === 'playlist' && shuffleMode === 'shuffle-category-order',
        })
    const session: PageShuffleSession = { scope, mode: shuffleMode, order }
    pageShuffleSessionRef.current = session
    if (ctx && ctx.categories.length >= 2) getCategoryShuffleSession(ctx, order)
    if (origin && hasSongSortOptions(origin.kind) && origin.allSongsSort !== 'random' && shuffleMode === 'shuffle-all') {
      setLibraryShuffleOrder({ kind: origin.kind, order })
    }
    return session
  }, [buildShuffleTracks, getCategoryShuffleSession, queueTracks, shuffleMode])
  const queueTrackIndexRef = useRef(new Map<string, number>())
  const playbackTrackIndex = useCallback((trackId: string) => {
    const cursor = libraryQueuePendingCursorRef.current ?? libraryQueueCursorRef.current
    const source = folderPlaylistRef.current
    if (cursor && source && cursor.scope === playlistScope(source) && source.tracks[cursor.index]?.id === trackId) return cursor.index
    return queueTrackIndexRef.current.get(trackId)
  }, [])
  const trackDetailsHandlerRef = useRef<(details: AudioTrackDetailsChanged) => void>(() => undefined)
  const trackDetailsUnlistenRef = useRef<(() => void) | null>(null)
  const trackDetailsListenerPromiseRef = useRef<Promise<void> | null>(null)
  const trackDetailsListenerActiveRef = useRef(false)
  const trackDetailsListenerEpochRef = useRef(0)

  const requestPlaylistCoverWindowGeneration = useCallback(() => {
    const request = playlistCoverWindowBeginRef.current.then(
      () => beginAudioPlaylistCoverWindow(playlistCoverClientIdRef.current!),
      () => beginAudioPlaylistCoverWindow(playlistCoverClientIdRef.current!),
    )
    playlistCoverWindowBeginRef.current = request.then(() => undefined, () => undefined)
    return request
  }, [])

  const ensurePlaylistCoverSession = useCallback(() => {
    if (playlistCoverSessionRef.current) return playlistCoverSessionRef.current
    const pending = requestPlaylistCoverWindowGeneration().then((generation) => {
      playlistCoverSessionFailuresRef.current = 0
      return generation
    }).catch((error: unknown) => {
      if (playlistCoverSessionRef.current === pending) playlistCoverSessionRef.current = null
      throw error
    })
    playlistCoverSessionRef.current = pending
    return pending
  }, [requestPlaylistCoverWindowGeneration])

  useEffect(() => () => {
    playlistArtworkGrace.dispose()
    playlistScopeEpochRef.current += 1
    playlistVisualGenerationRef.current += 1
    playlistVisualDesiredIdsRef.current = new Set()
    for (const job of playlistVisualHydrationActiveJobsRef.current.values()) job.cancelPredecode?.()
    visiblePlaylistTrackIdsRef.current = []
    playlistArtworkDemandRef.current = undefined
    keepPersistentPlaylistArtworkRef.current = false
    playlistVisualHydrationQueueRef.current = []
    if (playlistOptionalIdleRef.current !== null) cancelOptionalArtworkIdle(playlistOptionalIdleRef.current)
    playlistOptionalIdleRef.current = null
    playlistOptionalIdleReadyRef.current = false
    if (playlistOptionalDelayTimerRef.current !== null) {
      clearTimeout(playlistOptionalDelayTimerRef.current)
      playlistOptionalDelayTimerRef.current = null
    }
    if (playlistCoverSessionRetryTimerRef.current) clearTimeout(playlistCoverSessionRetryTimerRef.current)
    playlistCoverSessionRetryTimerRef.current = null
    for (const timer of playlistVisualRetryTimersRef.current.values()) clearTimeout(timer)
    playlistVisualRetryTimersRef.current.clear()
    playlistVisualFailedRef.current.clear()
    playlistVisualStaleIdsRef.current.clear()
    // The recovery ledger converges with the rest of the owner: an attempt record
    // for a hook that no longer exists must not be able to suppress a future read.
    playlistArtworkRecoveryRef.current?.clear()
    playlistVisualPublishRef.current.clear()
    for (const pending of playlistPendingReplacementRef.current.values()) {
      for (const older of pending.olderVisuals) {
        if (older.visual.coverThumbnail) releasePlaylistCoverUrl(older.visual.coverThumbnail.src)
      }
      if (pending.previous.coverThumbnail) releasePlaylistCoverUrl(pending.previous.coverThumbnail.src)
    }
    playlistPendingReplacementRef.current.clear()
    syncPlaylistReplacementObserverRef.current()
    // The hero slot is released exactly like the row table: its URL is owned by
    // this owner, so an unmount must not leave it to the WebView to reclaim.
    for (const pending of playlistHeroPendingReplacementRef.current.values()) {
      if (pending.previous.coverThumbnail) releasePlaylistCoverUrl(pending.previous.coverThumbnail.src)
      for (const older of pending.olderVisuals) {
        if (older.visual.coverThumbnail) releasePlaylistCoverUrl(older.visual.coverThumbnail.src)
      }
    }
    playlistHeroPendingReplacementRef.current.clear()
    syncPlaylistReplacementObserverRef.current()
    playlistHeroSettledRef.current.clear()
    clearPlaylistHero()
    void requestPlaylistCoverWindowGeneration().catch(() => undefined)
    clearPendingPlaylistVisualUpdates()
    releasePlaylistVisuals(playlistTrackVisualsRef.current)
    playlistTrackVisualsRef.current = {}
    playlistVisualEdgeRef.current.clear()
    playlistVisualSourceRef.current.clear()
    playlistDesiredEdgeRef.current.clear()
    playlistArtworkStore.notifyAll()
  }, [requestPlaylistCoverWindowGeneration, playlistArtworkGrace, playlistArtworkStore, clearPlaylistHero, clearPendingPlaylistVisualUpdates])

  // Summary caches are owned by scope, so they are only released on disposal.
  // The mount body resets the guard: a StrictMode remount must not leave every
  // future tag pass discarded.
  useEffect(() => {
    const disposed = playlistSummaryDisposedRef
    const runs = playlistSummaryRunRef
    const rows = playlistSummaryRowsRef
    const statuses = playlistSummaryStatusRef
    const descriptors = sessionPlaylistDescriptorsRef
    disposed.current = false
    return () => {
      disposed.current = true
      runs.current.clear()
      rows.current = {}
      statuses.current = {}
      descriptors.current.clear()
    }
  }, [])

  const currentTrackId = audioState?.currentTrackId ?? null
  const track = presentationTrack
  const currentAudioTrack = audioTrack?.id === currentTrackId ? audioTrack : null
  const playing = audioState?.phase === 'playing'
  const duration = audioState?.durationMs != null ? audioState.durationMs / 1000 : 0
  const progress = Math.min(Math.max(timelinePosition, 0), duration)
  const statusText = contentState === 'loading' && !audioError
    ? appCopy.audio.loading
    : audioStatusText(audioState, audioError, currentAudioTrack)
  const unavailableTrackIds = useMemo(
    () => new Set(folderPlaylist?.tracks.filter((candidate) => !candidate.available).map((candidate) => candidate.id)),
    [folderPlaylist],
  )

  const persistedSessionIdentityRef = useRef<{
    snapshotId?: string
    sourcePath: string
    playlist: AudioFolderPlaylist
    selectedIndex: number
    wasPlaying: boolean
    wasPaused: boolean
    queueOpen: boolean
    volume: number
  } | null>(null)
  const lastPersistedPositionMsRef = useRef<number | null>(null)

  const clearSavedPlaybackSession = useCallback(() => {
    persistedSessionIdentityRef.current = null
    lastPersistedPositionMsRef.current = null
    clearPlaybackSession()
  }, [])

  const persistCurrentSession = useCallback(() => {
    if (sessionRestorePendingRef.current) return
    const state = latestAudioStateRef.current
    const current = audioTrackRef.current
    const playlist = folderPlaylistRef.current
    if (!state?.currentTrackId || !current || !playlist
      || current.id !== state.currentTrackId
      || !playlist.tracks.some((item) => item.id === current.id && item.sourcePath === current.sourcePath)) return
    const selectedIndex = playlist.sourceKind === 'custom'
      ? playbackTrackIndex(current.id) ?? playlist.selectedIndex
      : playlist.selectedIndex
    const positionMs = Math.max(0, Math.min(state.durationMs ?? Number.POSITIVE_INFINITY,
      Math.round(timelinePositionRef.current * 1000)))
    const wasPlaying = state.phase === 'playing'
    const wasPaused = state.phase === 'paused'
    // The playlist object is replaced on queue edits. Reuse only the exact
    // snapshot we wrote, even when another queue has the same source path.
    const previous = persistedSessionIdentityRef.current
    const stateFields = { sourcePath: current.sourcePath, positionMs, wasPlaying, wasPaused, queueOpen, volume }
    if (previous?.playlist === playlist && previous.snapshotId
      && playlist.tracks[selectedIndex]?.sourcePath === current.sourcePath
      && persistQueueCheckpoint({ ...stateFields, selectedIndex, snapshotId: previous.snapshotId,
        playlistSourcePath: playlist.sourcePath })) {
      persistedSessionIdentityRef.current = { ...stateFields, selectedIndex, playlist, snapshotId: previous.snapshotId }
      lastPersistedPositionMsRef.current = positionMs
      return
    }
    const snapshotId = playlist.sourceKind === 'custom' ? globalThis.crypto?.randomUUID?.() : undefined
    const saved = persistPlaybackSession({
      version: 1,
      snapshotId,
      ...stateFields,
      playlist: playlist.sourceKind === 'custom'
        ? { sourceKind: 'custom', sourcePath: playlist.sourcePath, customPlaylist: { ...playlist, selectedIndex } }
        : playlist.sourceKind === 'folder'
          ? { sourceKind: 'folder', sourcePath: playlist.sourcePath,
            folderMode: libraryPlaylistObjectsRef.current.has(playlist) ? 'library' : 'file' }
          : { sourceKind: playlist.sourceKind, sourcePath: playlist.sourcePath },
    })
    if (!saved) {
      persistedSessionIdentityRef.current = null
      return
    }
    persistedSessionIdentityRef.current = {
      snapshotId,
      sourcePath: current.sourcePath,
      playlist,
      selectedIndex,
      wasPlaying,
      wasPaused,
      queueOpen,
      volume,
    }
    lastPersistedPositionMsRef.current = positionMs
  }, [playbackTrackIndex, queueOpen, volume])

  const persistCurrentPositionCheckpoint = useCallback(() => {
    if (sessionRestorePendingRef.current) return
    const state = latestAudioStateRef.current
    const current = audioTrackRef.current
    const playlist = folderPlaylistRef.current
    if (!state?.currentTrackId || !current || !playlist || current.id !== state.currentTrackId) return
    const selectedIndex = playlist.sourceKind === 'custom'
      ? playbackTrackIndex(current.id) ?? playlist.selectedIndex
      : playlist.selectedIndex
    const positionMs = Math.max(0, Math.min(state.durationMs ?? Number.POSITIVE_INFINITY,
      Math.round(timelinePositionRef.current * 1000)))
    const wasPlaying = state.phase === 'playing'
    const wasPaused = state.phase === 'paused'
    const lastIdentity = persistedSessionIdentityRef.current
    const sameIdentity = lastIdentity !== null
      && lastIdentity.sourcePath === current.sourcePath
      && lastIdentity.playlist === playlist
      && lastIdentity.selectedIndex === selectedIndex
      && lastIdentity.wasPlaying === wasPlaying
      && lastIdentity.wasPaused === wasPaused
      && lastIdentity.queueOpen === queueOpen
      && lastIdentity.volume === volume
    if (!sameIdentity) {
      persistCurrentSession()
      return
    }
    if (lastPersistedPositionMsRef.current === positionMs) return
    if (lastIdentity.snapshotId) {
      persistCurrentSession()
      return
    }
    persistPlaybackPosition({
      sourcePath: current.sourcePath,
      playlistSourcePath: playlist.sourcePath,
      positionMs,
    })
    lastPersistedPositionMsRef.current = positionMs
  }, [persistCurrentSession, playbackTrackIndex, queueOpen, volume])

  useEffect(() => {
    // Audio updates may only move the playhead. Reuse the checkpoint's
    // identity check before serializing the entire custom queue again.
    persistCurrentPositionCheckpoint()
  }, [audioState, folderPlaylist, queueOpen, volume, persistCurrentPositionCheckpoint])

  useEffect(() => {
    let checkpoint: number | null = null
    const flush = () => persistCurrentPositionCheckpoint()
    const tickCheckpoint = () => {
      if (latestAudioStateRef.current?.phase === 'playing') persistCurrentPositionCheckpoint()
    }
    const startCheckpoint = () => {
      if (checkpoint !== null) return
      checkpoint = window.setInterval(tickCheckpoint, 1000)
    }
    const stopCheckpoint = () => {
      if (checkpoint === null) return
      window.clearInterval(checkpoint)
      checkpoint = null
    }
    // A hidden page still runs timers, but nothing the user can see is moving.
    // The session is flushed once on the transition so hiding the window cannot
    // lose the latest position, then the periodic checkpoint stops until the
    // page is visible again.
    const handleVisibilityChange = () => {
      if (document.hidden) {
        flush()
        stopCheckpoint()
      } else {
        startCheckpoint()
      }
    }
    if (!document.hidden) startCheckpoint()
    window.addEventListener('pagehide', flush)
    window.addEventListener('beforeunload', flush)
    document.addEventListener('visibilitychange', handleVisibilityChange)
    return () => {
      stopCheckpoint()
      window.removeEventListener('pagehide', flush)
      window.removeEventListener('beforeunload', flush)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
  }, [persistCurrentPositionCheckpoint])

  function transportOperationInProgress() {
    return bookmarkRestoringRef.current || deletePendingRef.current || transportCommandRunningRef.current
      || activePlaybackTransitionRef.current !== null
      || Boolean(latestAudioStateRef.current?.transportTransition)
  }

  const commitDetailsPending = useCallback((pending: boolean) => {
    detailsPendingRef.current = pending
    setDetailsPending(pending)
  }, [])

  const commitAudioError = useCallback((nextError: AudioCommandError | null) => {
    if (audioCommandErrorEqual(audioErrorRef.current, nextError)) return
    audioErrorRef.current = nextError
    setAudioError(nextError)
  }, [])

  const commitQueueTrackSummary = useCallback((nextTrack: Track) => {
    const index = playbackTrackIndex(nextTrack.id)
    if (index === undefined) return
    const nextSummary = trackSummaryFromTrack(nextTrack)
    setQueueTracks((previous) => {
      const current = previous[index]
      if (!current || trackSummaryEqual(current, nextSummary)) return previous
      const next = [...previous]
      next[index] = nextSummary
      return next
    })
  }, [playbackTrackIndex, ])

  const commitPresentationArtwork = useCallback((nextTrack: Track) => {
    const currentArtwork = presentationArtworkRef.current
    if (currentArtwork && artworkContentEqual(currentArtwork, nextTrack)) return currentArtwork

    artworkRevisionRef.current += 1
    const nextArtwork: TrackArtwork = {
      id: nextTrack.id,
      coverTone: nextTrack.coverTone,
      coverFilePath: nextTrack.coverFilePath,
      coverImage: nextTrack.coverImage,
      coverImageFallback: nextTrack.coverImageFallback,
      resourceKey: `art-${artworkRevisionRef.current}`,
    }
    presentationArtworkRef.current = nextArtwork
    setPresentationArtwork(nextArtwork)
    return nextArtwork
  }, [])

  const namedStreamTrack = useCallback((input: AudioTrackRef): AudioTrackRef => {
    if (!isStreamSource(input)) return input
    const root = streamPlaylistRef.current?.tracks.find(item => item.id === input.id && item.sourcePath === input.sourcePath)
    const current = folderPlaylistRef.current?.tracks.find(item => item.id === input.id && item.sourcePath === input.sourcePath)
    const session = [...sessionPlaylistDescriptorsRef.current.values()].flatMap(source => source.tracks)
      .find(item => item.id === input.id && item.sourcePath === input.sourcePath)
    const stationName = observedStationNamesRef.current.get(input.sourcePath) ?? nonEmptyText(input.stationName) ?? nonEmptyText(root?.stationName) ?? nonEmptyText(current?.stationName) ?? nonEmptyText(session?.stationName)
    const title = nonUrlStreamName(root?.title) ?? nonUrlStreamName(current?.title) ?? nonUrlStreamName(session?.title)
      ?? stationName ?? nonUrlStreamName(input.metadata.title) ?? nonUrlStreamName(root?.fileName)
      ?? nonUrlStreamName(current?.fileName) ?? nonUrlStreamName(input.fileName) ?? input.sourcePath
    return { ...input, sourceKind: 'stream', stationName, durationMs: null, metadata: { ...input.metadata, title } }
  }, [])

  const commitPresentationTrack = useCallback((
    nextAudioTrack: AudioTrackRef,
    durationMs?: number | null,
    commitArtwork = true,
  ) => {
    const mappedTrack = audioTrackToTrack({
      ...namedStreamTrack(nextAudioTrack),
      durationMs: durationMs ?? nextAudioTrack.durationMs,
    })
    const currentTrack = presentationTrackRef.current
    const nextTrack = currentTrack && trackPresentationEqual(currentTrack, mappedTrack)
      ? currentTrack
      : mappedTrack
    presentationTrackRef.current = nextTrack
    setPresentationTrack(nextTrack)
    commitQueueTrackSummary(nextTrack)
    if (commitArtwork) commitPresentationArtwork(nextTrack)
    setContentState('track')
    return nextTrack
  }, [commitPresentationArtwork, commitQueueTrackSummary, namedStreamTrack])

  const patchPresentationDuration = useCallback((trackId: string, durationMs: number | null) => {
    const currentTrack = presentationTrackRef.current
    if (!currentTrack || currentTrack.id !== trackId) return
    const nextTrack = patchTrackDuration(currentTrack, durationMs)
    if (nextTrack === currentTrack) return
    presentationTrackRef.current = nextTrack
    setPresentationTrack(nextTrack)
  }, [])

  const commitPlaylistSummaryStatus = useCallback((scope: string, status: PlaylistSummaryStatus) => {
    if (playlistSummaryStatusRef.current[scope] === status) return
    playlistSummaryStatusRef.current = { ...playlistSummaryStatusRef.current, [scope]: status }
    setPlaylistSummaryStatusByScope(playlistSummaryStatusRef.current)
  }, [])

  const findPlaylistForScope = useCallback((scope: string): AudioFolderPlaylist | undefined => {
    const session = sessionPlaylistDescriptorsRef.current.get(scope)
    if (session) return session
    const active = folderPlaylistRef.current
    return active && playlistScope(active) === scope ? active : undefined
  }, [])

  const isLibraryFolderScope = useCallback((scope: string) => {
    const source = findPlaylistForScope(scope)
      ?? playbackQueueOrigin(folderPlaylistRef.current)?.sourcePlaylist
    if (source && playlistScope(source) === scope) return libraryPlaylistObjectsRef.current.has(source)
    return knownLibraryFolderScopesRef.current.has(scope)
  }, [findPlaylistForScope])

  const enqueueCoverWarmup = useCallback((playlist: AudioFolderPlaylist) => {
    const epoch = libraryEpochRef.current
    const paths = [...new Set(playlist.tracks.filter((track) => track.available && !isStreamSource(track)).map((track) => track.sourcePath))]
    for (let index = 0; index < paths.length; index += 256) {
      coverWarmupQueueRef.current.push({ epoch, paths: paths.slice(index, index + 256) })
    }
    if (coverWarmupRunningRef.current) return
    coverWarmupRunningRef.current = true
    void (async () => {
      try {
        while (coverWarmupQueueRef.current.length) {
          const batch = coverWarmupQueueRef.current.shift()!
          if (batch.epoch !== libraryEpochRef.current) continue
          await new Promise<void>((resolve) => { window.setTimeout(resolve, 32) })
          if (batch.epoch !== libraryEpochRef.current) continue
          try {
            const result = await warmLibraryCoverThumbnails(batch.paths)
            if (result.cancelled && batch.epoch === libraryEpochRef.current) {
              coverWarmupQueueRef.current = coverWarmupQueueRef.current.filter((pending) => pending.epoch !== batch.epoch)
            }
          } catch (error) {
            console.warn('歌曲封面预热失败', { count: batch.paths.length, error })
          }
        }
      } finally {
        coverWarmupRunningRef.current = false
      }
    })()
  }, [])

  const applyFolderManualOrder = useCallback((playlist: AudioFolderPlaylist): AudioFolderPlaylist => {
    if (playlist.sourceKind !== 'folder' || playbackQueueOrigin(playlist)) return playlist
    const order = manualOrdersRef.current.get(playlistScope(playlist))
    if (!order) return playlist
    const tracks = applyManualSongOrder(playlist.tracks, order, item => item.sourcePath)
    if (tracks.every((track, index) => track === playlist.tracks[index])) return playlist
    const selectedId = playlist.tracks[playlist.selectedIndex]?.id
    const next = { ...playlist, tracks, selectedIndex: Math.max(0, tracks.findIndex(item => item.id === selectedId)) }
    if (libraryPlaylistObjectsRef.current.has(playlist)) libraryPlaylistObjectsRef.current.add(next)
    return next
  }, [])

  const rememberLibraryMembership = useCallback((sources: readonly AudioFolderPlaylist[], settings: LibraryFolderSettings | null) => {
    if (!settings) return
    const activeRoots = new Map(settings.roots.filter(isRootSelectionActive).map(root => [folderSelectionPath(root.path), root]))
    const previous = libraryAddedTimesRef.current
    const addedAt = Date.now()
    let next: Map<string, number> | undefined
    for (const source of sources) {
      const root = activeRoots.get(folderSelectionPath(source.sourcePath))
      if (!root) continue
      for (const track of projectSelectedFolder(source, root).tracks) {
        const path = normalizeAudioSourcePath(track.sourcePath)
        if (!previous.has(path)) (next ??= new Map(previous)).set(path, addedAt)
      }
    }
    if (!next) return
    libraryAddedTimesRef.current = next
    writeLibraryAddedTimes(next)
    setLibraryAddedTimes(next)
  }, [])

  const rememberLibraryPlaylist = useCallback((incoming: AudioFolderPlaylist, epoch: number) => {
    const playlist = applyFolderManualOrder(incoming)
    if (libraryEpochRef.current !== epoch || playlist.sourceKind !== 'folder') return
    libraryPlaylistObjectsRef.current.add(playlist)
    const scope = playlistScope(playlist)
    sessionPlaylistDescriptorsRef.current.set(scope, playlist)
    rememberLibraryMembership([playlist], folderSettingsRef.current)
    // Refresh presentation only. The playback snapshot and native transport
    // continue to own the queue and decoder across a library rescan.
    const active = folderPlaylistRef.current
    const current = audioTrackRef.current
    // A cold restore without a player queue has no artwork to invalidate.
    const matchingPaths = active || current ? new Set(playlist.tracks.map(artworkSourcePath)) : undefined
    const affected = active?.tracks.filter(item => matchingPaths?.has(artworkSourcePath(item))) ?? []
    if (affected.length) {
      playlistVisualGenerationRef.current += 1
      for (const item of affected) {
        playlistVisualStaleIdsRef.current.add(item.id)
        playlistVisualFailedRef.current.delete(item.id)
        const timer = playlistVisualRetryTimersRef.current.get(item.id)
        if (timer) clearTimeout(timer)
        playlistVisualRetryTimersRef.current.delete(item.id)
      }
      playlistVisualWindowKeyRef.current = null
      refreshPlaylistVisualDemandRef.current()
    }
    if (current && matchingPaths?.has(normalizeAudioSourcePath(current.sourcePath))) {
      const refresh = ++currentArtworkRefreshRef.current
      const selection = selectionRequestIdRef.current
      const activeEpoch = playlistScopeEpochRef.current
      const isCurrent = () => !playlistSummaryDisposedRef.current
        && currentArtworkRefreshRef.current === refresh
        && libraryEpochRef.current === epoch
        && sessionPlaylistDescriptorsRef.current.get(scope) === playlist
        && playlistScopeEpochRef.current === activeEpoch
        && selectionRequestIdRef.current === selection
        && audioTrackRef.current?.id === current.id
        && normalizeAudioSourcePath(audioTrackRef.current.sourcePath) === normalizeAudioSourcePath(current.sourcePath)
        && presentationTrackRef.current?.id === current.id
      void probeAudioPlaylistCover(current.sourcePath).then(cover => {
        if (!isCurrent() || cover.id !== current.id
          || normalizeAudioSourcePath(cover.sourcePath) !== normalizeAudioSourcePath(current.sourcePath)) return
        commitPresentationArtwork(audioTrackToTrack({ ...current, metadata: { ...current.metadata, coverArt: cover.coverArt } }))
      }).catch(error => {
        if (isCurrent()) console.warn('重新扫描后刷新当前封面失败', error)
      })
    }
    setLibraryFolderPlaylists((previous) => previous.some((item) => playlistScope(item) === scope)
      ? previous.map((item) => playlistScope(item) === scope ? playlist : item)
      : [...previous, playlist])
    setLibraryFolderErrors((previous) => {
      if (!(playlist.sourcePath in previous)) return previous
      const next = { ...previous }
      delete next[playlist.sourcePath]
      return next
    })
  }, [applyFolderManualOrder, commitPresentationArtwork, rememberLibraryMembership])

  const commitFolderSettings = useCallback((settings: LibraryFolderSettings) => {
    pendingFolderSettingsRef.current = null
    for (const root of settings.roots) knownLibraryFolderScopesRef.current.add(`folder\u0000${normalizeAudioSourcePath(root.path)}`)
    folderSettingsRef.current = {...settings,roots:[...settings.roots,...externalRootsRef.current]}
    // A selection change can reveal rows from the previous scan immediately.
    rememberLibraryMembership(libraryFolderPlaylistsRef.current, settings)
    setFolderSettings(settings)
    selectedFolderPathsRef.current = settings.roots.map(root => root.path)
    setSelectedFolderPaths(selectedFolderPathsRef.current)
  }, [rememberLibraryMembership])

  const clearSelectedLibraryFolders = useCallback(async () => {
    if (deletePendingRef.current || playlistSummaryDisposedRef.current || librarySavePendingRef.current || libraryStatusRef.current === 'clearing') return
    setFolderSelectionOpen(false)
    const epoch = libraryEpochRef.current + 1
    libraryEpochRef.current = epoch
    libraryImportRunRef.current += 1
    libraryImportPendingRef.current = false
    coverWarmupQueueRef.current = []
    const priorPaths = selectedFolderPathsRef.current
    let cleared = false
    selectedFolderPathsRef.current = []
    libraryStatusRef.current = 'clearing'
    libraryRestorePendingRef.current = false
    setLibraryImportPending(false)
    setLibraryRescanPending(false)
    setLibraryStatus('clearing')
    setLibraryRestorePending(false)
    const mutation = libraryMutationRef.current.then(async () => {
      if (playlistSummaryDisposedRef.current || libraryEpochRef.current !== epoch) return
      try {
        await clearLibraryFolders()
        if (playlistSummaryDisposedRef.current || libraryEpochRef.current !== epoch) return
        try { await cancelLibraryCoverWarmup() } catch (error) { console.warn('取消歌曲封面预热失败', error) }
        if (playlistSummaryDisposedRef.current || libraryEpochRef.current !== epoch) return
        const settings = await getLibraryFolders()
        if (playlistSummaryDisposedRef.current || libraryEpochRef.current !== epoch) return
        const activeScope = folderPlaylistRef.current ? playlistScope(folderPlaylistRef.current) : null
        for (const [scope, playlist] of sessionPlaylistDescriptorsRef.current) {
          if (playlist.sourceKind === 'folder' && scope !== activeScope && !isExternalPath(playlist.sourcePath)) sessionPlaylistDescriptorsRef.current.delete(scope)
        }
        setSessionPlaylists((previous) => previous.filter((item) => item.sourceKind !== 'folder'))
        setLibraryFolderPlaylists([])
        commitFolderSettings(settings)
        setLibraryFolderErrors({})
        cleared = priorPaths.length>0
        // A fast native result can batch clearing -> ready into one render.
        // Release the synchronous guard even if the layout effect sees no change.
        libraryStatusRef.current = 'ready'
        setLibraryStatus('ready')
      } catch (error) {
        if (playlistSummaryDisposedRef.current || libraryEpochRef.current !== epoch) return
        try {
          const current = await getLibraryFolders()
          if (playlistSummaryDisposedRef.current || libraryEpochRef.current !== epoch) return
          commitFolderSettings(current)
        } catch {
          if (playlistSummaryDisposedRef.current || libraryEpochRef.current !== epoch) return
          selectedFolderPathsRef.current = priorPaths
        }
        const message = error instanceof Error ? error.message : String(error)
        libraryStatusRef.current = 'error'
        setLibraryStatus('error')
        setLibraryFolderErrors((previous) => ({ ...previous, '': `清空歌曲选择失败：${message}` }))
      }
    })
    libraryMutationRef.current = mutation.catch(() => undefined)
    await mutation
    return cleared
  }, [commitFolderSettings])

  useEffect(() => {
    const epoch = libraryEpochRef.current + 1
    libraryEpochRef.current = epoch
    let disposed = false
    void (async () => {
      try {
        const result = await getLibraryFolders()
        if (disposed || libraryEpochRef.current !== epoch) return
        commitFolderSettings(result)
        const paths = result.roots.filter(isRootSelectionActive).map(root => root.path)
        setLibraryStatus('ready')
        // Scanning two directories at a time lets a large library restore
        // progressively without monopolizing the backend's metadata path.
        let cursor = 0
        const scanNext = async () => {
          while (!disposed && libraryEpochRef.current === epoch && cursor < paths.length) {
            const path = paths[cursor++]
            try {
              const playlist = await scanSelectedFolder(path,true)
              if (disposed || libraryEpochRef.current !== epoch) return
              if (playlist.sourceKind !== 'folder') throw new Error('返回的歌曲来源不是文件夹')
              rememberLibraryPlaylist(playlist, epoch)
              enqueueCoverWarmup(playlist)
            } catch (error) {
              if (disposed || libraryEpochRef.current !== epoch) return
              const message = commandError(error).message
              setLibraryFolderErrors((previous) => ({ ...previous, [path]: message }))
            }
          }
        }
        await Promise.all([scanNext(), scanNext()])
      } catch (error) {
        if (disposed || libraryEpochRef.current !== epoch) return
        const message = error instanceof Error ? error.message : String(error)
        setLibraryFolderErrors((previous) => ({ ...previous, '': `读取歌曲选择失败：${message}` }))
        setLibraryStatus('error')
      } finally {
        if (!disposed && libraryEpochRef.current === epoch) setLibraryRestorePending(false)
      }
    })()
    return () => {
      disposed = true
      libraryEpochRef.current += 1
      coverWarmupQueueRef.current = []
      void cancelLibraryCoverWarmup().catch(() => undefined)
    }
  }, [rememberLibraryPlaylist, enqueueCoverWarmup, commitFolderSettings])

  // Publish one batch of tag rows. Every guard below is load-bearing: a stale
  // pass must never write another scope, another descriptor set, or a list the
  // user removed, and a replaced list must not keep rows for vanished songs.
  const commitPlaylistSummaryRows = useCallback((
    scope: string,
    runId: number,
    fingerprint: string,
    descriptorPaths: ReadonlyMap<string, string>,
    rows: Readonly<Record<string, PlaylistTrackRow>>,
  ) => {
    if (playlistSummaryDisposedRef.current) return false
    if (playlistSummaryRunRef.current.get(scope)?.runId !== runId) return false
    const playlist = findPlaylistForScope(scope)
    if (!playlist) {
      playlistSummaryRunRef.current.delete(scope)
      const nextStatuses = { ...playlistSummaryStatusRef.current }
      delete nextStatuses[scope]
      playlistSummaryStatusRef.current = nextStatuses
      setPlaylistSummaryStatusByScope(nextStatuses)
      return false
    }
    if (playlistDescriptorFingerprint(playlist.tracks) !== fingerprint) return false
    const currentPaths = new Map(playlist.tracks.map((descriptor) => [descriptor.id, descriptor.sourcePath]))
    for (const trackId of Object.keys(rows)) {
      const requestedPath = descriptorPaths.get(trackId)
      if (requestedPath === undefined || currentPaths.get(trackId) !== requestedPath) return false
    }

    const scopeRows = { ...(playlistSummaryRowsRef.current[scope] ?? {}) }
    let changed = false
    for (const [trackId, row] of Object.entries(rows)) {
      const existing = scopeRows[trackId]
      if (existing && playlistTrackRowEqual(existing, row)) continue
      scopeRows[trackId] = row
      changed = true
    }
    if (!changed) return true
    playlistSummaryRowsRef.current = { ...playlistSummaryRowsRef.current, [scope]: scopeRows }
    setPlaylistTrackSummariesByScope(playlistSummaryRowsRef.current)
    // `queueTracks` is deliberately left untouched: it is the dependency of the
    // next/previous and prefetch paths, so rewriting it would change identity
    // and re-trigger navigation work. The queue panel consumes the same merged
    // rows through the player view model instead.
    return true
  }, [findPlaylistForScope])

  const runPlaylistSummaryPass = useCallback(async (
    scope: string,
    runId: number,
    fingerprint: string,
    descriptors: readonly AudioFolderTrackRef[],
  ) => {
    const libraryEpoch = libraryEpochRef.current
    const isLibraryFolder = sessionPlaylistDescriptorsRef.current.get(scope)?.sourceKind === 'folder'
    const runIsCurrent = () => !playlistSummaryDisposedRef.current
      && (!isLibraryFolder || libraryEpochRef.current === libraryEpoch)
      && playlistSummaryRunRef.current.get(scope)?.runId === runId
    const descriptorsById = new Map(descriptors.map((descriptor) => [descriptor.id, descriptor]))
    const descriptorPaths = new Map(descriptors.map((descriptor) => [descriptor.id, descriptor.sourcePath]))
    const { paths, descriptorsByPath } = playlistSummaryProbePaths(descriptors)
    // Accumulate the entire pass and publish it once. A 1791-track list would
    // otherwise re-render (and re-measure the whole grid) once per batch.
    const collected: Record<string, PlaylistTrackRow> = Object.fromEntries(descriptors.filter(isStreamSource)
      .map(descriptor => [descriptor.id, playlistTrackRowFromSummary(descriptor, null)]))
    const harvest = (batch: readonly string[], items: readonly AudioPlaylistTrackSummaryItem[]) => {
      for (const [index, item] of items.entries()) {
        const sourcePath = batch[index]
        if (sourcePath === undefined || item.sourcePath !== sourcePath) continue
        for (const trackId of descriptorsByPath.get(sourcePath) ?? []) {
          const descriptor = descriptorsById.get(trackId)
          if (descriptor) collected[trackId] = playlistTrackRowFromSummary(descriptor, item.summary)
        }
      }
    }
    try {
      for (const batch of chunkPlaylistSummaryPaths(paths, AUDIO_PLAYLIST_TRACK_SUMMARY_BATCH_LIMIT)) {
        if (!runIsCurrent()) return
        let items: AudioPlaylistTrackSummaryItem[] | null = null
        let lastError: unknown = null
        // One automatic retry only: a missing or failing command must settle into
        // the file-name fallback instead of retrying on every render.
        for (let attempt = 0; attempt < 2 && items === null; attempt += 1) {
          try {
            items = await probeAudioPlaylistTrackSummaries(batch)
          } catch (error) {
            lastError = error
          }
        }
        if (!runIsCurrent()) return
        if (items === null) {
          console.warn('Playlist track tag summaries are unavailable; keeping file name rows', {
            scope,
            batchSize: batch.length,
            error: lastError,
          })
          // Degraded, not stuck: publish whatever real rows the earlier batches
          // produced so every row still renders truthful text.
          if (commitPlaylistSummaryRows(scope, runId, fingerprint, descriptorPaths, collected)) {
            commitPlaylistSummaryStatus(scope, 'ready')
          }
          return
        }
        harvest(batch, items)
      }
      if (!runIsCurrent()) return
      if (commitPlaylistSummaryRows(scope, runId, fingerprint, descriptorPaths, collected)) {
        commitPlaylistSummaryStatus(scope, 'ready')
      }
    } catch (error) {
      console.warn('Playlist track tag summary pass failed', { scope, error })
      if (runIsCurrent()) commitPlaylistSummaryStatus(scope, 'ready')
    }
  }, [commitPlaylistSummaryRows, commitPlaylistSummaryStatus])

  const ensurePlaylistSummaries = useCallback((scope: string, playlistHint?: AudioFolderPlaylist, force = false) => {
    const playlist = playlistHint ?? findPlaylistForScope(scope)
    if (!playlist) return
    if (playlist.tracks.length === 0) {
      playlistSummaryRunRef.current.delete(scope)
      // Reusing an empty folder after overview warmup must not invalidate
      // the entire library's rows during the first category transition.
      if (playlistSummaryRowsRef.current[scope]) {
        const nextRows = { ...playlistSummaryRowsRef.current }
        delete nextRows[scope]
        playlistSummaryRowsRef.current = nextRows
        setPlaylistTrackSummariesByScope(nextRows)
      }
      commitPlaylistSummaryStatus(scope, 'ready')
      return
    }
    const fingerprint = playlistDescriptorFingerprint(playlist.tracks)
    const libraryEpoch = playlist.sourceKind === 'folder' ? libraryEpochRef.current : null
    const currentRun = playlistSummaryRunRef.current.get(scope)
    // Idempotent: an in-flight or already committed pass for this exact
    // descriptor set and library lifetime is reused. Clearing invalidates even
    // an identical descriptor set, because its previous pass cannot publish.
    if (!force && currentRun?.fingerprint === fingerprint && currentRun.libraryEpoch === libraryEpoch) return
    if (!force && currentRun?.fingerprint === fingerprint && playlistSummaryStatusRef.current[scope] === 'ready') {
      playlistSummaryRunRef.current.set(scope, { ...currentRun, libraryEpoch })
      return
    }

    const runId = playlistSummaryRunIdRef.current + 1
    playlistSummaryRunIdRef.current = runId
    playlistSummaryRunRef.current.set(scope, { runId, fingerprint, libraryEpoch })
    if (currentRun && (force || currentRun.fingerprint !== fingerprint)) {
      const nextRows = { ...playlistSummaryRowsRef.current }
      delete nextRows[scope]
      playlistSummaryRowsRef.current = nextRows
      setPlaylistTrackSummariesByScope(nextRows)
    }
    commitPlaylistSummaryStatus(scope, 'loading')
    void runPlaylistSummaryPass(scope, runId, fingerprint, playlist.tracks)
  }, [commitPlaylistSummaryStatus, findPlaylistForScope, runPlaylistSummaryPass])

  const commitStreams = useCallback((input: AudioFolderPlaylist) => {
    if (!validStreamsPlaylist(input)) throw new Error('流列表格式错误')
    // Accepted Ready observations survive a cache-write failure or older disk
    // snapshot; membership still comes exclusively from the returned registry.
    const source = mergePlaylistStationNames(input, observedStationNamesRef.current)
    const names = new Map(source.tracks.flatMap(track => {
      const name = nonEmptyText(track.stationName)
      return name ? [[track.sourcePath, name] as const] : []
    }))
    for (const [url, name] of observedStationNamesRef.current) names.set(url, name)
    streamPlaylistRef.current = source
    sessionPlaylistDescriptorsRef.current.set(STREAMS_SCOPE, source)
    setStreamPlaylist(source)
    setStreamsError(null)
    ensurePlaylistSummaries(STREAMS_SCOPE, source, true)
    for (const [scope, existing] of sessionPlaylistDescriptorsRef.current) {
      if (scope === STREAMS_SCOPE) continue
      const merged = mergePlaylistStationNames(existing, names)
      if (merged === existing) continue
      sessionPlaylistDescriptorsRef.current.set(scope, merged)
      ensurePlaylistSummaries(scope, merged, true)
    }
    setSessionPlaylists(previous => {
      const next = previous.map(existing => mergePlaylistStationNames(existing, names))
      return next.every((item, index) => item === previous[index]) ? previous : next
    })
    if (folderPlaylistRef.current) {
      const previous = folderPlaylistRef.current
      const merged = mergePlaylistStationNames(previous, names)
      if (merged !== previous) {
        folderPlaylistRef.current = merged
        setFolderPlaylist(merged)
        ensurePlaylistSummaries(playlistScope(merged), merged, true)
      }
    }
    setQueueTracks(previous => {
      const descriptors = folderPlaylistRef.current?.tracks ?? []
      let changed = false
      const next = previous.map(row => {
        const descriptor = descriptors.find(item => item.id === row.id)
        if (!descriptor || !isStreamSource(descriptor)) return row
        const root = source.tracks.find(item => item.id === row.id)
        const title = nonUrlStreamName(root?.title) ?? streamTrackTitle(descriptor)
        const stream = { url: descriptor.sourcePath, stationName: names.get(descriptor.sourcePath) }
        if (row.title === title && row.stream?.url === stream.url && row.stream.stationName === stream.stationName) return row
        changed = true
        return { ...row, title, artist: '', album: '', category: 'stream', stream }
      })
      return changed ? next : previous
    })
  }, [ensurePlaylistSummaries])
  const readStreams = useCallback(async (background: boolean) => {
    const run = ++streamsRunRef.current
    if (!background) setStreamsLoading(true)
    try {
      const source = await getLibraryStreams()
      if (!playlistSummaryDisposedRef.current && run === streamsRunRef.current) commitStreams(source)
    } catch (error) {
      if (!playlistSummaryDisposedRef.current && run === streamsRunRef.current && !background) setStreamsError(commandError(error).message)
    } finally {
      if (!playlistSummaryDisposedRef.current && run === streamsRunRef.current && !background) setStreamsLoading(false)
    }
  }, [commitStreams])
  const refreshStreams = useCallback(() => readStreams(false), [readStreams])
  const refreshStationInformation = useCallback(() => {
    if (playlistSummaryDisposedRef.current) return
    if (streamMutationPendingRef.current || libraryImportPendingRef.current || deletePendingRef.current) {
      streamInfoRefreshQueuedRef.current = true
      return
    }
    streamInfoRefreshQueuedRef.current = false
    void readStreams(true)
  }, [readStreams])
  useEffect(() => {
    if (streamInfoRefreshQueuedRef.current) refreshStationInformation()
  }, [libraryImportPending, deletePending, refreshStationInformation])
  useEffect(() => { void refreshStreams(); return () => { streamsRunRef.current += 1 } }, [refreshStreams])
  const addStream = useCallback(async (input: { url: string; title?: string }, previous?: string): Promise<boolean> => {
    if (streamMutationPendingRef.current || deletePendingRef.current || libraryImportPendingRef.current) return false
    streamMutationPendingRef.current = true
    const run = ++streamsRunRef.current
    try {
      const source = previous ? await editLibraryStream(previous, input.url) : await addLibraryStream(input)
      if (playlistSummaryDisposedRef.current || run !== streamsRunRef.current) return false
      commitStreams(source)
      return true
    } catch (error) {
      if (!playlistSummaryDisposedRef.current && run === streamsRunRef.current) toast.error(commandError(error).message)
      return false
    } finally {
      streamMutationPendingRef.current = false
      if (!playlistSummaryDisposedRef.current && run === streamsRunRef.current) setStreamsLoading(false)
      if (streamInfoRefreshQueuedRef.current) refreshStationInformation()
    }
  }, [commitStreams, refreshStationInformation])
  const deleteStreams = useCallback<PlaylistDeleteAction>(async (snapshot, mode) => {
    const keys = [...new Set(snapshot.songKeys)]
    const failed = (errorMessage: string) => ({ succeededKeys: [], failedKeys: keys, errorMessage })
    if (mode !== 'list' || snapshot.scope !== STREAMS_SCOPE) return failed('流地址只能从流列表中移除。')
    if (streamMutationPendingRef.current || deletePendingRef.current || libraryImportPendingRef.current) return failed('正在处理其他列表操作，请稍后重试。')
    const known = new Set(streamPlaylistRef.current?.tracks.map(item => item.id))
    if (!keys.length || keys.some(key => !known.has(key))) return failed('流列表已改变，请重新选择。')
    streamMutationPendingRef.current = true
    const run = ++streamsRunRef.current
    setDeletePending(true)
    try {
      const source = await removeLibraryStreams(keys)
      if (playlistSummaryDisposedRef.current || run !== streamsRunRef.current) return failed('流列表已改变，请重试。')
      commitStreams(source)
      const remaining = new Set(source.tracks.map(item => item.id))
      return { succeededKeys: keys.filter(key => !remaining.has(key)), failedKeys: keys.filter(key => remaining.has(key)) }
    } catch (error) { return failed(commandError(error).message) }
    finally {
      streamMutationPendingRef.current = false
      if (!playlistSummaryDisposedRef.current) setDeletePending(false)
      if (streamInfoRefreshQueuedRef.current) refreshStationInformation()
    }
  }, [commitStreams, refreshStationInformation])

  useEffect(() => {
    if (libraryStatus !== 'error') return
    // A failed clear retains the library, but its earlier epoch has already
    // cancelled tag reads. Resume only those invalidated scopes, including an
    // active source that is not currently shown in the library category view.
    for (const [scope, run] of playlistSummaryRunRef.current) {
      if (run.libraryEpoch !== null && run.libraryEpoch !== libraryEpochRef.current) {
        ensurePlaylistSummaries(scope)
      }
    }
  }, [libraryStatus, ensurePlaylistSummaries])

  useEffect(() => {
    let disposed = false
    const mutationGeneration = descriptorMutationGenerationRef.current
    const savedCustom = readCustomPlaylists()
    if (savedCustom.error) {
      toast.error(`恢复自定义播放列表失败：${savedCustom.error}`)
    } else if (savedCustom.playlists.length) {
      const restoredCustom: AudioFolderPlaylist[] = []
      for (const playlist of savedCustom.playlists) {
        for (const track of playlist.tracks) if (unavailablePath(track.sourcePath)) track.available = false
        const scope = playlistScope(playlist)
        if (sessionPlaylistDescriptorsRef.current.has(scope)) continue
        sessionPlaylistDescriptorsRef.current.set(scope, playlist)
        restoredCustom.push(playlist)
        ensurePlaylistSummaries(scope, playlist)
        if (playlist.tracks.length) enqueueCoverWarmup(playlist)
      }
      if (restoredCustom.length) {
        setSessionPlaylists((previous) => {
          const currentScopes = new Set(previous.map(playlistScope))
          return [...restoredCustom.filter((playlist) => !currentScopes.has(playlistScope(playlist))), ...previous]
        })
      }
    }
    void (async () => {
      try {
        const playlists = await getLibraryPlaylists()
        if (disposed || mutationGeneration !== descriptorMutationGenerationRef.current) return
        if (!Array.isArray(playlists) || playlists.some((playlist) => playlist.sourceKind !== 'm3u8'
          || typeof playlist.sourcePath !== 'string' || !playlist.sourcePath
          || typeof playlist.sourceName !== 'string' || typeof playlist.directoryName !== 'string'
          || !Array.isArray(playlist.tracks) || playlist.tracks.some((track) => !track || typeof track.id !== 'string'
            || typeof track.sourcePath !== 'string' || typeof track.fileName !== 'string' || typeof track.available !== 'boolean'))) {
          throw new Error('已保存的播放列表格式错误')
        }
        const restored: AudioFolderPlaylist[] = []
        for (const playlist of playlists) {
          const scope = playlistScope(playlist)
          registeredM3uScopesRef.current.add(scope)
          // Imports completed during this read own their newer descriptors.
          if (sessionPlaylistDescriptorsRef.current.has(scope)) continue
          sessionPlaylistDescriptorsRef.current.set(scope, playlist)
          restored.push(playlist)
          ensurePlaylistSummaries(scope, playlist)
          enqueueCoverWarmup(playlist)
        }
        setSessionPlaylists((previous) => {
          const currentScopes = new Set(previous.map(playlistScope))
          return [...restored.filter((playlist) => !currentScopes.has(playlistScope(playlist))), ...previous]
        })
      } catch (error) {
        if (!disposed) toast.error(`恢复播放列表失败：${commandError(error).message}`)
      } finally {
        if (!disposed) setPlaylistRestorePending(false)
      }
    })()
    return () => { disposed = true }
  }, [ensurePlaylistSummaries, enqueueCoverWarmup])

  useLayoutEffect(() => {
    externalRootsRef.current = externalRoots
    const previous = folderSettingsRef.current
    const local = previous?.roots.filter(root => !isExternalPath(root.path)) ?? []
    const combined = {revision:previous?.revision ?? 0, roots:[...local,...externalRoots]}
    folderSettingsRef.current = combined
    const active = new Set(externalFolders.map(playlistScope))
    for (const [scope,source] of sessionPlaylistDescriptorsRef.current) {
      if (source.sourceKind === 'folder' && isExternalPath(source.sourcePath) && !active.has(scope)) {
        sessionPlaylistDescriptorsRef.current.delete(scope)
        playlistSummaryRunRef.current.delete(scope)
        knownLibraryFolderScopesRef.current.delete(scope)
      }
    }
    if (externalFolders.length) rememberLibraryMembership(externalFolders,combined)
    for (const source of externalFolders) {
      const scope = playlistScope(source)
      libraryPlaylistObjectsRef.current.add(source)
      knownLibraryFolderScopesRef.current.add(scope)
      sessionPlaylistDescriptorsRef.current.set(scope,source)
      ensurePlaylistSummaries(scope,source)
    }
  },[externalFolders,externalRoots,rememberLibraryMembership,ensurePlaylistSummaries])

  const refreshPositions = useCallback(async () => {
    const delta = await syncPositions()
    if (!delta || playlistSummaryDisposedRef.current) return
    if (delta.changes.length || delta.blocked.length || delta.conflicts.length) {
      setRatingsByTrackId(ratingsRef.current = readTrackRatings())
      setMostPlayed(mostPlayedRef.current = readMostPlayed())
      setRecentlyPlayed(recentlyPlayedRef.current = readRecentlyPlayed())
      setBookmarks(bookmarksRef.current = readBookmarks())
      setLibraryQueue(libraryQueueRef.current = readLibraryQueue())
      setManualOrders(manualOrdersRef.current = readManualSongOrders().orders)
      setLibraryAddedTimes(libraryAddedTimesRef.current = readLibraryAddedTimes())
      const restored = [...readCustomPlaylists().playlists, ...await getLibraryPlaylists()]
      const replacements = new Map(restored.map(p => [playlistScope(p), p]))
      for (const [scope, playlist] of replacements) {
        for (const track of playlist.tracks) if (unavailablePath(track.sourcePath)) track.available = false
        sessionPlaylistDescriptorsRef.current.set(scope, playlist)
        ensurePlaylistSummaries(scope, playlist, true)
      }
      setSessionPlaylists(previous => previous.map(p => replacements.get(playlistScope(p)) ?? p))
    }
    const active = new Set(delta.settings.roots.filter(r => !isBlockedFolder(r.path)).map(r => folderSelectionPath(r.path)))
    const retained = libraryFolderPlaylistsRef.current.filter(p => active.has(folderSelectionPath(p.sourcePath)))
    libraryFolderPlaylistsRef.current = [...retained,...externalFolders]
    setLibraryFolderPlaylists(retained)
    return delta.settings
  }, [ensurePlaylistSummaries,externalFolders])

  const rescanSelectedLibraryFolders = useCallback(async (background = false) => {
    if (playlistSummaryDisposedRef.current || libraryImportPendingRef.current
      || libraryRestorePendingRef.current || libraryStatusRef.current === 'clearing') return
    if (!background) void scanSources()
    let paths = folderSettingsRef.current?.roots.filter(r => isRootSelectionActive(r) && !isExternalPath(r.path)).map(root => root.path) ?? []
    if (!paths.length) return
    const runId = ++libraryImportRunRef.current
    libraryImportPendingRef.current = true
    setLibraryImportPending(true)
    setLibraryRescanPending(true)
    const epoch = libraryEpochRef.current
    const isCurrent = () => !playlistSummaryDisposedRef.current && libraryEpochRef.current === epoch
    let cursor = 0
    let failures = 0
    try {
      const updated = await refreshPositions()
      if (updated && isCurrent()) {
        if (folderSettingsRef.current?.revision !== updated.revision) commitFolderSettings(updated)
        paths = updated.roots.filter(isRootSelectionActive).map(root => root.path)
      }
      const scanNext = async () => {
        while (isCurrent() && cursor < paths.length) {
          const path = paths[cursor++]
          try {
            const source = await scanSelectedFolder(path)
            if (!isCurrent()) return
            if (source.sourceKind !== 'folder') throw new Error('返回的歌曲来源不是文件夹')
            rememberLibraryPlaylist(source, epoch)
            ensurePlaylistSummaries(playlistScope(source), source, true)
            enqueueCoverWarmup(source)
            setLibraryFolderErrors(previous => {
              if (!(path in previous)) return previous
              const next = { ...previous }
              delete next[path]
              return next
            })
          } catch (error) {
            if (!isCurrent()) return
            failures += 1
            setLibraryFolderErrors(previous => ({ ...previous, [path]: commandError(error).message }))
          }
        }
      }
      await Promise.all([scanNext(), scanNext()])
      if (!background && isCurrent() && !failures) toast.success('已扫描 ' + paths.length + ' 个音乐文件夹')
      if (isCurrent() && failures) toast.error(`重新扫描完成，${failures} 个文件夹扫描失败`)
    } catch (error) {
      toast.error("歌曲位置校正失败", { description: String(error) })
    } finally {
      if (libraryImportRunRef.current === runId) libraryImportPendingRef.current = false
      if (isCurrent() && libraryImportRunRef.current === runId) {
        setLibraryImportPending(false)
        setLibraryRescanPending(false)
      }
    }
  }, [refreshPositions, commitFolderSettings, rememberLibraryPlaylist, ensurePlaylistSummaries, enqueueCoverWarmup])

  const selectFolders = useCallback(async () => {
    if (deletePendingRef.current || playlistSummaryDisposedRef.current || libraryImportPendingRef.current
      || libraryRestorePendingRef.current || libraryStatusRef.current === 'clearing') return
    const refreshed = pendingFolderSettingsRef.current
    if (refreshed) commitFolderSettings(refreshed)
    setFolderSelectionError(undefined)
    setFolderSelectionOpen(true)
  }, [commitFolderSettings])

  const saveFolderSelection = useCallback(async (input: ReplaceLibraryFoldersInput) => {
    if (deletePendingRef.current || playlistSummaryDisposedRef.current || libraryImportPendingRef.current
      || libraryRestorePendingRef.current || libraryStatusRef.current === 'clearing') throw new Error('媒体库正在更新，请稍后保存')
    const runId = ++libraryImportRunRef.current
    const saveEpoch = libraryEpochRef.current
    librarySavePendingRef.current = true
    libraryImportPendingRef.current = true
    setLibraryImportPending(true)
    setFolderSelectionSaving(true)
    setFolderSelectionError(undefined)
    let scanScheduled = false
    try {
      const selected = await replaceLibraryFolders(input)
      const settings = await refreshPositions() ?? selected
      if (playlistSummaryDisposedRef.current) return
      commitFolderSettings(settings)
      const epoch = ++libraryEpochRef.current
      coverWarmupQueueRef.current = []
      await cancelLibraryCoverWarmup().catch(() => undefined)
      if (playlistSummaryDisposedRef.current || libraryEpochRef.current !== epoch) return
      const registered = new Set(settings.roots.map(root => folderSelectionPath(root.path)))
      setLibraryFolderPlaylists(previous => previous.filter(source => registered.has(folderSelectionPath(source.sourcePath))))
      setLibraryFolderErrors(previous => Object.fromEntries(Object.entries(previous).filter(([path]) => registered.has(folderSelectionPath(path)))))
      const activeScope = folderPlaylistRef.current ? playlistScope(folderPlaylistRef.current) : null
      const removedScopes = new Set<string>()
      for (const [scope, source] of sessionPlaylistDescriptorsRef.current) {
        if (source.sourceKind === 'folder' && !isExternalPath(source.sourcePath) && !registered.has(folderSelectionPath(source.sourcePath)) && scope !== activeScope) {
          sessionPlaylistDescriptorsRef.current.delete(scope)
          playlistSummaryRunRef.current.delete(scope)
          removedScopes.add(scope)
        }
      }
      if (removedScopes.size) {
        playlistSummaryRowsRef.current = Object.fromEntries(Object.entries(playlistSummaryRowsRef.current).filter(([scope]) => !removedScopes.has(scope)))
        playlistSummaryStatusRef.current = Object.fromEntries(Object.entries(playlistSummaryStatusRef.current).filter(([scope]) => !removedScopes.has(scope)))
        setPlaylistTrackSummariesByScope(playlistSummaryRowsRef.current)
        setPlaylistSummaryStatusByScope(playlistSummaryStatusRef.current)
      }
      const paths = settings.roots.filter(isRootSelectionActive).map(root => root.path)
      let cursor = 0
      const current = () => !playlistSummaryDisposedRef.current && libraryEpochRef.current === epoch
      const scanNext = async () => {
        while (current() && cursor < paths.length) {
          const path = paths[cursor++]
          try {
            const source = await scanSelectedFolder(path)
            if (!current()) return
            if (source.sourceKind !== 'folder') throw new Error('返回的歌曲来源不是文件夹')
            rememberLibraryPlaylist(source, epoch)
            ensurePlaylistSummaries(playlistScope(source), source, true)
            enqueueCoverWarmup(source)
          } catch (error) {
            if (current()) setLibraryFolderErrors(previous => ({ ...previous, [path]: commandError(error).message }))
          }
        }
      }
      scanScheduled = true
      void Promise.all([scanNext(), scanNext()]).finally(() => {
        if (current() && libraryImportRunRef.current === runId) {
          libraryImportPendingRef.current = false
          setLibraryImportPending(false)
        }
      })
      libraryStatusRef.current = 'ready'
      setLibraryStatus('ready')
      setFolderSelectionOpen(false)
    } catch (error) {
      const failure = commandError(error)
      if (!playlistSummaryDisposedRef.current) setFolderSelectionError(failure.message)
      if (error && typeof error === 'object' && 'code' in error && error.code === 'LIBRARY_SETTINGS_CONFLICT') {
        try {
          const refreshed = await getLibraryFolders()
          // Keep this mounted editor's committed view, draft and base revision
          // intact. Only the next editor session consumes the newer registry.
          if (!playlistSummaryDisposedRef.current && libraryImportRunRef.current === runId
            && libraryEpochRef.current === saveEpoch) pendingFolderSettingsRef.current = refreshed
        } catch {
          // Retain the original conflict; an unavailable refresh must not turn
          // a failed CAS into a successful save or alter committed state.
        }
      }
      throw error
    } finally {
      if (libraryImportRunRef.current === runId) librarySavePendingRef.current = false
      if (!playlistSummaryDisposedRef.current) setFolderSelectionSaving(false)
      if (!scanScheduled && libraryImportRunRef.current === runId) {
        libraryImportPendingRef.current = false
        if (!playlistSummaryDisposedRef.current) setLibraryImportPending(false)
      }
    }
  }, [refreshPositions, commitFolderSettings, rememberLibraryPlaylist, ensurePlaylistSummaries, enqueueCoverWarmup])

  const importPlaylist = useCallback(async () => {
    if (deletePendingRef.current || playlistSummaryDisposedRef.current || libraryImportPendingRef.current
      || libraryRestorePendingRef.current || libraryStatusRef.current === 'clearing') return
    const runId = ++libraryImportRunRef.current
    libraryImportPendingRef.current = true
    setLibraryImportPending(true)
    const epoch = libraryEpochRef.current
    try {
      const mutationGeneration = descriptorMutationGenerationRef.current
      const prefs = libraryPreferences()
      const playlist = await importAudioPlaylist(prefs['扫描器/.m3u 总是使用 UTF-8'] === false ? String(prefs['扫描器/标签编码'] ?? 'UTF-8') : undefined, prefs['播放列表/不要添加重复项'] === false)
      if (playlist === null || playlistSummaryDisposedRef.current || libraryEpochRef.current !== epoch || mutationGeneration !== descriptorMutationGenerationRef.current) return
      if (playlist.sourceKind !== 'm3u8') throw new Error('返回的来源不是 M3U8 播放列表')
      if (prefs['播放列表/导入评分'] && playlist.ratings) {
        const ratings = {...ratingsRef.current}
        for (const track of playlist.tracks) {
          const rating = playlist.ratings[track.id]
          if (Number.isInteger(rating) && rating >= 1 && rating <= 5) ratings[track.id] = rating as TrackRating
        }
        try {
          writeTrackRatings(ratings)
          ratingsRef.current = ratings
          setRatingsByTrackId(ratings)
        } catch { toast.error('播放列表已导入，评分保存失败') }
      }
      const scope = playlistScope(playlist)
      registeredM3uScopesRef.current.add(scope)
      sessionPlaylistDescriptorsRef.current.set(scope, playlist)
      setSessionPlaylists((previous) => previous.some((item) => playlistScope(item) === scope)
        ? previous.map((item) => playlistScope(item) === scope ? playlist : item)
        : [...previous, playlist])
      ensurePlaylistSummaries(scope, playlist)
      enqueueCoverWarmup(playlist)
      await refreshStreams()
    } catch (error) {
      if (!playlistSummaryDisposedRef.current && libraryEpochRef.current === epoch) toast.error(`无法导入播放列表：${commandError(error).message}`)
    } finally {
      if (libraryImportRunRef.current === runId) {
        libraryImportPendingRef.current = false
        if (!playlistSummaryDisposedRef.current && libraryEpochRef.current === epoch) setLibraryImportPending(false)
      }
    }
  }, [ensurePlaylistSummaries, enqueueCoverWarmup, refreshStreams])

  const rescanPlaylists = useCallback(async (targetScope?: string) => {
    if (deletePendingRef.current || playlistSummaryDisposedRef.current || libraryImportPendingRef.current
      || libraryRestorePendingRef.current || libraryStatusRef.current === 'clearing') return
    const targetDescriptor = targetScope ? sessionPlaylistDescriptorsRef.current.get(targetScope) : undefined
    if (targetScope && (!targetDescriptor || targetDescriptor.sourceKind !== 'm3u8')) return
    const sourcePath = targetDescriptor?.sourcePath
    const countAvailableInScopeSet = (sources: Iterable<AudioFolderPlaylist>, scopeSet: Set<string> | null) => {
      let total = 0
      for (const playlist of sources) {
        if (playlist.sourceKind !== 'm3u8') continue
        const scope = playlistScope(playlist)
        if (scopeSet && !scopeSet.has(scope)) continue
        for (const track of playlist.tracks) if (track.available) total += 1
      }
      return total
    }
    const targetScopes = targetScope ? new Set([targetScope]) : null
    const beforeAvailable = countAvailableInScopeSet(sessionPlaylistDescriptorsRef.current.values(), targetScopes)
    const runId = ++libraryImportRunRef.current
    libraryImportPendingRef.current = true
    setLibraryImportPending(true)
    setPlaylistRescanPending(true)
    const epoch = libraryEpochRef.current
    try {
      const result = await rescanLibraryPlaylists(sourcePath ? { sourcePath } : {})
      if (playlistSummaryDisposedRef.current || libraryEpochRef.current !== epoch) return
      descriptorMutationGenerationRef.current += 1

      const updatedByScope = new Map<string, AudioFolderPlaylist>()
      for (const playlist of result.playlists) {
        const scope = playlistScope(playlist)
        registeredM3uScopesRef.current.add(scope)
        sessionPlaylistDescriptorsRef.current.set(scope, playlist)
        updatedByScope.set(scope, playlist)
      }
      setSessionPlaylists(previous => {
        const seen = new Set<string>()
        const merged = previous.map(item => {
          const scope = playlistScope(item)
          const updated = updatedByScope.get(scope)
          if (updated) {
            seen.add(scope)
            return updated
          }
          return item
        })
        for (const [scope, updated] of updatedByScope) {
          if (!seen.has(scope)) merged.push(updated)
        }
        return merged
      })

      const active = folderPlaylistRef.current
      if (active) {
        const activeScope = playlistScope(active)
        const updatedActive = updatedByScope.get(activeScope)
        if (updatedActive) {
          const selectedId = latestAudioStateRef.current?.currentTrackId ?? active.tracks[active.selectedIndex]?.id
          const selectedIndex = Math.max(0, updatedActive.tracks.findIndex(item => item.id === selectedId))
          const next = { ...updatedActive, selectedIndex }
          sessionPlaylistDescriptorsRef.current.set(activeScope, next)
          folderPlaylistRef.current = next
          setFolderPlaylist(next)
          queueTrackIndexRef.current = new Map(next.tracks.map((item, index) => [item.id, index]))
          setQueueTracks(previous => {
            const byId = new Map(previous.map(item => [item.id, item]))
            return playlistTrackSummaries(next).map(item => byId.get(item.id) ?? item)
          })
          persistCurrentSession()
        } else {
          const origin = playbackQueueOrigin(active)
          const originUpdated = origin?.sourceScope ? updatedByScope.get(origin.sourceScope) : undefined
          if (origin && originUpdated) {
            const queue: PlaybackQueuePlaylist = { ...active, playbackQueue: { ...origin, sourcePlaylist: originUpdated } }
            sessionPlaylistDescriptorsRef.current.set(playlistScope(queue), queue)
            folderPlaylistRef.current = queue
            setFolderPlaylist(queue)
            persistCurrentSession()
          }
        }
      }

      const targetKey = sourcePath ? normalizeAudioSourcePath(sourcePath) : null
      const targetsToRefresh = targetKey
        ? result.playlists.filter(item => normalizeAudioSourcePath(item.sourcePath) === targetKey)
        : result.playlists
      for (const playlist of targetsToRefresh) {
        ensurePlaylistSummaries(playlistScope(playlist), playlist, true)
        enqueueCoverWarmup(playlist)
      }

      const afterAvailable = countAvailableInScopeSet(targetsToRefresh, null)
      const restoredCount = Math.max(result.resolvedEntries, Math.max(0, afterAvailable - beforeAvailable))
      if (result.scannedPlaylists === 0) toast.info('暂无已导入的播放列表可重新扫描')
      else if (restoredCount > 0) toast.success(`播放列表重新扫描完成，已恢复 ${restoredCount} 首歌曲`)
      else toast.success('播放列表重新扫描完成')
    } catch (error) {
      if (!playlistSummaryDisposedRef.current && libraryEpochRef.current === epoch) {
        toast.error(`重新扫描播放列表失败：${commandError(error).message}`)
      }
    } finally {
      if (libraryImportRunRef.current === runId) {
        libraryImportPendingRef.current = false
        if (!playlistSummaryDisposedRef.current && libraryEpochRef.current === epoch) {
          setLibraryImportPending(false)
          setPlaylistRescanPending(false)
        }
      }
    }
  }, [ensurePlaylistSummaries, enqueueCoverWarmup, persistCurrentSession])

  const persistedCustomPlaylists = useCallback(
    () => [...sessionPlaylistDescriptorsRef.current.values()].filter(isPersistedCustomPlaylist),
    [],
  )

  // Empty custom playlists are a regular state: a blank list can be created and
  // filled later through “添加到播放列表”.
  const createPlaylistFromTracks = useCallback((name: string, tracks: readonly AudioFolderTrackRef[]): string | null => {
    if (deletePendingRef.current) return null
    const title = name.trim()
    if (!title) return null
    const id = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`
    const playlist: AudioFolderPlaylist = {
      sourceKind: 'custom', sourcePath: `custom:${id}`, sourceName: title,
      libraryAddedAtMs: Date.now(),
      directoryPath: '', directoryName: title, selectedIndex: 0, tracks: tracks.map(item => ({ ...item })),
    }
    try {
      saveCustomPlaylists([...persistedCustomPlaylists(), playlist])
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '无法保存播放列表，请重试。')
      return null
    }
    const scope = playlistScope(playlist)
    sessionPlaylistDescriptorsRef.current.set(scope, playlist)
    setSessionPlaylists((previous) => [...previous, playlist])
    ensurePlaylistSummaries(scope, playlist)
    return scope
  }, [ensurePlaylistSummaries, persistedCustomPlaylists])

  const createEmptyPlaylist = useCallback((name: string): string | null => createPlaylistFromTracks(name, []), [createPlaylistFromTracks])

  // Library scans contain the complete tree; user-selected roots and exclusions
  // define the rows that may participate in all-songs operations.
  const selectedLibraryTracks = useCallback(() => libraryFolderPlaylistsRef.current.flatMap(source => {
    const root = folderSettingsRef.current?.roots.find(item => folderSelectionPath(item.path) === folderSelectionPath(source.sourcePath))
    return root && isRootSelectionActive(root) ? projectSelectedFolder(source, root).tracks : []
  }), [])

  const selectableSourceTracks = useCallback((source: AudioFolderPlaylist | undefined) => {
    if (!source) return []
    if (source.sourceKind !== 'folder' || !libraryPlaylistObjectsRef.current.has(source)) return source.tracks
    const root = folderSettingsRef.current?.roots.find(item => folderSelectionPath(item.path) === folderSelectionPath(source.sourcePath))
    return root && isRootSelectionActive(root) ? projectSelectedFolder(source, root).tracks : []
  }, [])

  const createPlaylist = useCallback((name: string, songKeys: readonly string[]): string | null => {
    const descriptors = new Map(selectedLibraryTracks().map(item => [normalizeAudioSourcePath(item.sourcePath), item] as const))
    return createPlaylistFromTracks(name, [...new Set(songKeys)].flatMap(key => {
      const track = descriptors.get(key)
      return track ? [track] : []
    }))
  }, [selectedLibraryTracks, createPlaylistFromTracks])

  const activatePlaylistScope = useCallback((
    incoming: AudioFolderPlaylist,
    summarySeed?: Readonly<Record<string, PlaylistTrackRow>>,
    preserveCategoryContext = false,
  ) => {
    const nextScope = playlistScope(incoming)
    const savedAddedAt = sessionPlaylistDescriptorsRef.current.get(nextScope)?.libraryAddedAtMs
    const playlist = applyFolderManualOrder(incoming.sourceKind === 'm3u8' && incoming.libraryAddedAtMs === undefined && savedAddedAt !== undefined
      ? { ...incoming, libraryAddedAtMs: savedAddedAt }
      : incoming)
    pageShuffleSessionRef.current = null
    if (!preserveCategoryContext) {
      categoryPlaybackContextRef.current = null
      categoryShuffleSessionRef.current = null
      globalFlatShuffleSessionRef.current = null
      pageShuffleScopeLockedRef.current = false
    }
    // Keep the ranks that an already-random view used to start this snapshot.
    // Publishing its final, possibly reversed order would apply reverse twice.
    const origin = playbackQueueOrigin(playlist)
    setLibraryShuffleOrder(previous => origin?.allSongsSort === 'random' && previous?.kind === origin.kind ? previous : undefined)
    const sourcePlaylist = playbackQueueOrigin(playlist)?.sourcePlaylist
    if (sourcePlaylist && !sessionPlaylistDescriptorsRef.current.has(playlistScope(sourcePlaylist))) {
      const sourceScope = playlistScope(sourcePlaylist)
      sessionPlaylistDescriptorsRef.current.set(sourceScope, sourcePlaylist)
      setSessionPlaylists((previous) => previous.some((item) => playlistScope(item) === sourceScope)
        ? previous : [...previous, sourcePlaylist])
      ensurePlaylistSummaries(sourceScope, sourcePlaylist)
    }
    // Snapshots only own the live playback queue. Keep source descriptors and
    // user playlists intact, and retire the previous snapshot's metadata lane.
    const previousPlaylist = folderPlaylistRef.current
    const previousScope = previousPlaylist ? playlistScope(previousPlaylist) : null
    if (previousScope && previousScope !== nextScope && playbackQueueOrigin(previousPlaylist)) {
      sessionPlaylistDescriptorsRef.current.delete(previousScope)
      playlistSummaryRunRef.current.delete(previousScope)
      const nextRows = { ...playlistSummaryRowsRef.current }
      const nextStatuses = { ...playlistSummaryStatusRef.current }
      delete nextRows[previousScope]
      delete nextStatuses[previousScope]
      playlistSummaryRowsRef.current = nextRows
      playlistSummaryStatusRef.current = nextStatuses
      setPlaylistTrackSummariesByScope(nextRows)
      setPlaylistSummaryStatusByScope(nextStatuses)
    }
    // Store descriptors only; thumbnail object URLs belong to the active scope.
    if (playlist.sourceKind !== 'folder' && !playbackQueueOrigin(playlist)) {
      setSessionPlaylists((previous) => previous.some((item) => playlistScope(item) === nextScope)
        ? previous.map((item) => playlistScope(item) === nextScope ? playlist : item)
        : [...previous, playlist])
    }
    sessionPlaylistDescriptorsRef.current.set(nextScope, playlist)
    // Start the read-only tag pass with the list itself, so the table is already
    // populated when the user looks at it. Cached rows are not cleared here.
    if (summarySeed) {
      playlistSummaryRowsRef.current = { ...playlistSummaryRowsRef.current, [nextScope]: summarySeed }
      setPlaylistTrackSummariesByScope(playlistSummaryRowsRef.current)
    }
    if (summarySeed && playlist.tracks.every((item) => summarySeed[item.id])) commitPlaylistSummaryStatus(nextScope, 'ready')
    else ensurePlaylistSummaries(nextScope)
    // The queue keeps neutral rows (filename title, unknown artist/album). The
    // tag rows reach both panels through the player view model, so `queueTracks`
    // is never rewritten by the summary pass.
    const nextQueueTracks = playlistTrackSummaries(playlist)
    const currentPresentation = presentationTrackRef.current
    const currentIndex = currentPresentation
      ? nextQueueTracks.findIndex((track) => track.id === currentPresentation.id)
      : -1
    if (currentPresentation && currentIndex >= 0) {
      nextQueueTracks[currentIndex] = trackSummaryFromTrack(currentPresentation)
    }
    queueTrackIndexRef.current = new Map(nextQueueTracks.map((track, index) => [track.id, index]))
    setQueueTracks((previous) => {
      if (previous.length !== nextQueueTracks.length) return nextQueueTracks
      let changed = false
      const reconciled = nextQueueTracks.map((nextTrack, index) => {
        const previousTrack = previous[index]
        if (previousTrack && trackSummaryEqual(previousTrack, nextTrack)) return previousTrack
        changed = true
        return nextTrack
      })
      return changed ? reconciled : previous
    })

    if (playlistScopeRef.current === nextScope) {
      folderPlaylistRef.current = playlist
      setFolderPlaylist(playlist)
      // The real activation owns the duration source now.
      setPendingDurationPlaylist(null)
      return
    }

    playlistScopeRef.current = nextScope
    playlistArtworkGrace.reset()
    playlistCoverSessionRef.current = null
    playlistCoverSessionFailuresRef.current = 0
    if (playlistCoverSessionRetryTimerRef.current) clearTimeout(playlistCoverSessionRetryTimerRef.current)
    playlistCoverSessionRetryTimerRef.current = null
    void ensurePlaylistCoverSession().catch(() => undefined)
    for (const timer of playlistVisualRetryTimersRef.current.values()) clearTimeout(timer)
    playlistVisualRetryTimersRef.current.clear()
    playlistVisualFailedRef.current.clear()
    playlistVisualStaleIdsRef.current.clear()
    // A new scope is a new owner lifecycle: previous recovery epochs described
    // tracks of the old scope and must not be able to suppress the new ones.
    playlistArtworkRecoveryRef.current?.clear()
    playlistVisualPublishRef.current.clear()
    for (const pending of playlistPendingReplacementRef.current.values()) {
      for (const older of pending.olderVisuals) {
        if (older.visual.coverThumbnail) releasePlaylistCoverUrl(older.visual.coverThumbnail.src)
      }
      if (pending.previous.coverThumbnail) releasePlaylistCoverUrl(pending.previous.coverThumbnail.src)
    }
    playlistPendingReplacementRef.current.clear()
    syncPlaylistReplacementObserverRef.current()
    // A scope change is a different detail page: the hero publication described
    // the old scope's first track and must be released before the new demand pass
    // runs, otherwise the panel would keep rendering an image nobody owns.
    for (const pending of playlistHeroPendingReplacementRef.current.values()) {
      if (pending.previous.coverThumbnail) releasePlaylistCoverUrl(pending.previous.coverThumbnail.src)
      for (const older of pending.olderVisuals) {
        if (older.visual.coverThumbnail) releasePlaylistCoverUrl(older.visual.coverThumbnail.src)
      }
    }
    playlistHeroPendingReplacementRef.current.clear()
    syncPlaylistReplacementObserverRef.current()
    playlistHeroSettledRef.current.clear()
    clearPlaylistHero()
    playlistScopeEpochRef.current += 1
    playlistVisualGenerationRef.current += 1
    playlistVisualDesiredIdsRef.current = new Set()
    for (const job of playlistVisualHydrationActiveJobsRef.current.values()) job.cancelPredecode?.()
    visiblePlaylistTrackIdsRef.current = []
    playlistArtworkDemandRef.current = undefined
    keepPersistentPlaylistArtworkRef.current = false
    showPlaylistArtworkRef.current = true
    playlistTrackMetadataRef.current = {}
    setPlaylistTrackMetadata({})
    playlistVisualWindowKeyRef.current = null
    clearPendingPlaylistVisualUpdates()
    releasePlaylistVisuals(playlistTrackVisualsRef.current)
    playlistTrackVisualsRef.current = {}
    playlistVisualEdgeRef.current.clear()
    playlistVisualSourceRef.current.clear()
    playlistDesiredEdgeRef.current.clear()
    playlistVisualHydrationQueueRef.current = []
    publishPlaylistVisuals({})
    preparedTrackCardPreviewRef.current = null
    artworkPrefetchGenerationRef.current += 1
    artworkPrefetchKeyRef.current = null
    setArtworkPrefetchCandidates([])
    if (!preserveCategoryContext) {
      hydratedAudioTrackCacheRef.current.clear()
      hydrationInFlightRef.current.clear()
    }
    const stagedDetails = stagedTrackDetailsRef.current
    stagedTrackDetailsRef.current = null
    if (
      stagedDetails
      && stagedDetails.track.id === latestAudioStateRef.current?.currentTrackId
      && playlist.tracks.some((track) => (
        track.id === stagedDetails.track.id
        && normalizeAudioSourcePath(track.sourcePath) === normalizeAudioSourcePath(stagedDetails.track.sourcePath)
      ))
    ) {
      hydratedCacheSet(
        hydratedAudioTrackCacheRef.current,
        stagedDetails.track.sourcePath,
        stagedDetails.track,
      )
    }
    folderPlaylistRef.current = playlist
    setFolderPlaylist(playlist)
    // The real activation owns the duration source now.
    setPendingDurationPlaylist(null)
  }, [applyFolderManualOrder, commitPlaylistSummaryStatus, ensurePlaylistCoverSession, ensurePlaylistSummaries, playlistArtworkGrace, publishPlaylistVisuals, clearPlaylistHero, clearPendingPlaylistVisualUpdates])

  const resolveSelectionTracks = useCallback((selection: PlaybackQueueSelection): {
    tracks: AudioFolderTrackRef[]
    summaries: Record<string, PlaylistTrackRow>
    source?: AudioFolderPlaylist
  } | null => {
    const sources = new Map<string, Map<string, AudioFolderTrackRef>>()
    const tracks: AudioFolderTrackRef[] = []
    const summaries: Record<string, PlaylistTrackRow> = {}
    for (const entry of selection.entries) {
      let source = sources.get(entry.scope)
      if (!source) {
        const playlist = findPlaylistForScope(entry.scope)
        if (!playlist) return null
        const root = playlist.sourceKind === 'folder' ? folderSettingsRef.current?.roots.find(root => folderSelectionPath(root.path) === folderSelectionPath(playlist.sourcePath)) : undefined
        const libraryFolder = libraryPlaylistObjectsRef.current.has(playlist)
        if (libraryFolder && (!root || !isRootSelectionActive(root))) return null
        const candidates = libraryFolder && root ? projectSelectedFolder(playlist, root) : playlist
        source = new Map(candidates.tracks.map((item) => [item.id, item]))
        sources.set(entry.scope, source)
      }
      const descriptor = source.get(entry.trackId)
      // A stale UI snapshot must never silently become a different sequence.
      if (!descriptor) return null
      tracks.push({ ...descriptor })
      const summary = playlistSummaryRowsRef.current[entry.scope]?.[entry.trackId]
      if (summary) summaries[entry.trackId] = summary
    }
    const source = selection.sourceScope ? findPlaylistForScope(selection.sourceScope) : undefined
    if (selection.kind === 'playlist' && !source) return null
    return { tracks, summaries, source }
  }, [findPlaylistForScope])

  const resolveAdjacentCategoryTarget = useCallback((
    direction: Direction,
    currentOrder: readonly string[],
    allowLoopRound: boolean,
    automatic = false,
  ): {
    targetTrack: AudioFolderTrackRef
    nextSwitch: PreparedCategorySwitch
  } | null => {
    const ctx = categoryPlaybackContextRef.current
    if (!ctx || ctx.categories.length < 2 || shuffleMode === 'shuffle-all') return null
    if (automatic && repeatMode !== 'all-categories-until-stop' && repeatMode !== 'repeat-all-categories') return null

    if (shuffleMode === 'none') {
      const categoryOrder = ctx.categories.map((item) => item.key)
      const currentCatPos = categoryOrder.indexOf(ctx.currentCategoryKey)
      if (currentCatPos < 0) return null
      const buildSequentialTarget = (slice: PlaybackCategoryContext['categories'][number]) => {
        const resolved = resolveSelectionTracks(slice.selection)
        if (!resolved) return null
        const available = resolved.tracks.filter((track) => track.available)
        if (!available.length) return null
        const targetTrack = direction > 0 ? available[0] : available[available.length - 1]
        return {
          targetTrack,
          nextSwitch: {
            categoryContext: { ...ctx, currentCategoryKey: slice.key },
            selection: slice.selection,
            targetCategoryName: slice.name,
          },
        }
      }
      for (let pos = currentCatPos + direction; pos >= 0 && pos < categoryOrder.length; pos += direction) {
        const result = buildSequentialTarget(ctx.categories[pos])
        if (result) return result
      }
      if (allowLoopRound) {
        if (direction > 0) {
          for (let pos = 0; pos < currentCatPos; pos += 1) {
            const result = buildSequentialTarget(ctx.categories[pos])
            if (result) return result
          }
        } else {
          for (let pos = categoryOrder.length - 1; pos > currentCatPos; pos -= 1) {
            const result = buildSequentialTarget(ctx.categories[pos])
            if (result) return result
          }
        }
      }
      return null
    }

    const catSession = getCategoryShuffleSession(ctx, currentOrder)
    if (!catSession) return null
    const currentCatPos = catSession.categoryOrder.indexOf(ctx.currentCategoryKey)
    if (currentCatPos < 0) return null

    const byKey = new Map(ctx.categories.map((item) => [item.key, item]))
    const buildTargetForCategory = (
      slice: PlaybackCategoryContext['categories'][number],
      sessionToCheck: CategoryShuffleSession | null,
    ) => {
      const resolved = resolveSelectionTracks(slice.selection)
      if (!resolved) return null
      const availableById = new Map(resolved.tracks.filter((t) => t.available).map((t) => [t.id, t]))
      if (!availableById.size) return null
      const cachedOrder = sessionToCheck?.trackOrdersByCategory.get(slice.key)
      const order = cachedOrder && cachedOrder.some((id) => availableById.has(id))
        ? cachedOrder
        : resolveCategoryTrackOrder(
          resolved.tracks.map((t) => ({ id: t.id, sourcePath: t.sourcePath, available: t.available })),
          shuffleMode,
        )
      if (!order.length) return null
      if (sessionToCheck && !sessionToCheck.trackOrdersByCategory.has(slice.key)) {
        sessionToCheck.trackOrdersByCategory.set(slice.key, order)
      }
      const targetId = direction > 0
        ? order.find((id) => availableById.has(id))
        : [...order].reverse().find((id) => availableById.has(id))
      const targetTrack = targetId ? availableById.get(targetId) : undefined
      if (!targetTrack) return null
      return { targetTrack, order }
    }

    for (let pos = currentCatPos + direction; pos >= 0 && pos < catSession.categoryOrder.length; pos += direction) {
      const slice = byKey.get(catSession.categoryOrder[pos])
      if (!slice) continue
      const built = buildTargetForCategory(slice, catSession)
      if (!built) continue
      return {
        targetTrack: built.targetTrack,
        nextSwitch: {
          categoryContext: { ...ctx, currentCategoryKey: slice.key },
          selection: slice.selection,
          sessionOrder: built.order,
          sessionMode: shuffleMode,
          targetCategoryName: slice.name,
        },
      }
    }

    if (allowLoopRound) {
      if (direction > 0) {
        const categoryKeys = ctx.categories.map((c) => c.key)
        const existingNext = catSession.pendingNextRound
        const reusableNext = existingNext
          && existingNext.mode === shuffleMode
          && existingNext.categoryOrder.length === categoryKeys.length
          && existingNext.categoryOrder[0] !== ctx.currentCategoryKey
          && categoryKeys.every((key) => existingNext.categoryOrder.includes(key))
          ? existingNext
          : null
        const nextCatOrder = reusableNext?.categoryOrder
          ?? createCategoryShuffleOrder(categoryKeys, shuffleMode, {
            excludeFirstKey: ctx.currentCategoryKey,
            groupKeyByCategory: buildCategoryGroupMap(ctx),
          })
        const nextCatSession: CategoryShuffleSession = reusableNext ?? {
          mode: shuffleMode,
          categoryOrder: nextCatOrder,
          trackOrdersByCategory: new Map(),
        }
        if (!reusableNext) catSession.pendingNextRound = nextCatSession
        for (const key of nextCatOrder) {
          const slice = byKey.get(key)
          if (!slice) continue
          const built = buildTargetForCategory(slice, nextCatSession)
          if (!built) continue
          return {
            targetTrack: built.targetTrack,
            nextSwitch: {
              categoryContext: { ...ctx, currentCategoryKey: slice.key },
              selection: slice.selection,
              sessionOrder: built.order,
              sessionMode: shuffleMode,
              targetCategoryName: slice.name,
              nextCategorySession: {
                mode: nextCatSession.mode,
                categoryOrder: nextCatSession.categoryOrder,
                trackOrdersByCategory: nextCatSession.trackOrdersByCategory,
              },
            },
          }
        }
      } else {
        for (let pos = catSession.categoryOrder.length - 1; pos >= 0; pos -= 1) {
          if (pos === currentCatPos) continue
          const slice = byKey.get(catSession.categoryOrder[pos])
          if (!slice) continue
          const built = buildTargetForCategory(slice, catSession)
          if (!built) continue
          return {
            targetTrack: built.targetTrack,
            nextSwitch: {
              categoryContext: { ...ctx, currentCategoryKey: slice.key },
              selection: slice.selection,
              sessionOrder: built.order,
              sessionMode: shuffleMode,
              targetCategoryName: slice.name,
            },
          }
        }
      }
    }
    return null
  }, [getCategoryShuffleSession, repeatMode, resolveSelectionTracks, shuffleMode])

  const collectGlobalLibraryEntries = useCallback((
    playlist: AudioFolderPlaylist,
    ctx: PlaybackCategoryContext | null,
  ): {
    entries: FlatCategoryTrackEntry[]
    hasExternalTracks: boolean
  } => {
    const origin = playbackQueueOrigin(playlist)
    const originSourceScope = origin?.sourceScope
    const canonicalScopeByPath = new Map<string, string>()
    const scopeTracksCache = new Map<string, Map<string, AudioFolderTrackRef>>()
    const folderSources = libraryFolderPlaylistsRef.current
    const folderScopesAndTracks: Array<{ scope: string; tracks: readonly AudioFolderTrackRef[] }> = []
    for (const source of folderSources) {
      const scope = playlistScope(source)
      const tracks = selectableSourceTracks(source)
      folderScopesAndTracks.push({ scope, tracks })
      const byId = new Map<string, AudioFolderTrackRef>()
      for (const track of tracks) {
        byId.set(track.id, track)
        const normPath = normalizeAudioSourcePath(track.sourcePath)
        if (!canonicalScopeByPath.has(normPath)) canonicalScopeByPath.set(normPath, scope)
      }
      scopeTracksCache.set(scope, byId)
    }

    const resolveScopeMap = (scope: string): Map<string, AudioFolderTrackRef> => {
      const cached = scopeTracksCache.get(scope)
      if (cached) return cached
      const found = findPlaylistForScope(scope)
      const tracks = found ? selectableSourceTracks(found) : []
      const byId = new Map(tracks.map((item) => [item.id, item]))
      scopeTracksCache.set(scope, byId)
      return byId
    }

    const entries: FlatCategoryTrackEntry[] = []
    const seenTrackIds = new Set<string>()
    const seenPaths = new Set<string>()
    const localTrackIds = new Set<string>()
    const pushEntry = (entry: FlatCategoryTrackEntry) => {
      const normPath = normalizeAudioSourcePath(entry.sourcePath)
      if (seenTrackIds.has(entry.trackId) || seenPaths.has(normPath)) return
      seenTrackIds.add(entry.trackId)
      seenPaths.add(normPath)
      entries.push(entry)
    }

    const activeCategoryKey = ctx?.currentCategoryKey ?? '__current__'
    for (const track of playlist.tracks) {
      if (!track.available) continue
      localTrackIds.add(track.id)
      const normPath = normalizeAudioSourcePath(track.sourcePath)
      const scope = originSourceScope
        ?? canonicalScopeByPath.get(normPath)
        ?? playlistScope(playlist)
      pushEntry({
        trackId: track.id,
        sourcePath: track.sourcePath,
        categoryKey: activeCategoryKey,
        scope,
      })
    }

    if (ctx) {
      for (const slice of ctx.categories) {
        if (slice.key === ctx.currentCategoryKey) continue
        for (const item of slice.selection.entries) {
          const track = resolveScopeMap(item.scope).get(item.trackId)
          if (!track?.available) continue
          const normPath = normalizeAudioSourcePath(track.sourcePath)
          pushEntry({
            trackId: track.id,
            sourcePath: track.sourcePath,
            categoryKey: slice.key,
            scope: item.scope || canonicalScopeByPath.get(normPath),
          })
        }
      }
    }

    for (const { scope, tracks } of folderScopesAndTracks) {
      for (const track of tracks) {
        if (!track.available) continue
        pushEntry({
          trackId: track.id,
          sourcePath: track.sourcePath,
          categoryKey: '__library__',
          scope,
        })
      }
    }

    const hasExternalTracks = entries.some((entry) => !localTrackIds.has(entry.trackId))
    return { entries, hasExternalTracks }
  }, [findPlaylistForScope, selectableSourceTracks])

  // An all-songs queue commonly covers the entire library. Remember that
  // negative result across pointer preparation and adjacent prefetches.
  const localShuffleOnlyRef = useRef<{
    tracks: AudioFolderPlaylist['tracks']
    sources: readonly AudioFolderPlaylist[]
    settings: LibraryFolderSettings | null
    context: PlaybackCategoryContext | null
  } | null>(null)
  const canUseGlobalFlatShuffle = useCallback((playlist: AudioFolderPlaylist | null): boolean => {
    if (
      !playlist
      || shuffleMode !== 'shuffle-all'
      || playbackQueueOrigin(playlist)?.kind === 'queue'
      || pageShuffleScopeLockedRef.current
    ) return false
    // An established global order normally overlaps the current queue.
    // Check that before normalizing every path on each drag and prefetch.
    const existing = globalFlatShuffleSessionRef.current
    const previous = localShuffleOnlyRef.current
    const sources = libraryFolderPlaylistsRef.current
    const settings = folderSettingsRef.current
    const ctx = categoryPlaybackContextRef.current
    if (!existing && previous?.tracks === playlist.tracks && previous.sources === sources
      && previous.settings === settings && previous.context === ctx) return false
    if (existing && existing.entries.length > 1 && existing.entries.some(({ trackId }) => {
      const index = queueTrackIndexRef.current.get(trackId)
      const track = index === undefined ? undefined : playlist.tracks[index]
      return track?.id === trackId && track.available
    })) return true
    const localTrackIds = new Set<string>()
    const localPaths = new Set<string>()
    for (const track of playlist.tracks) {
      if (!track.available) continue
      localTrackIds.add(track.id)
      localPaths.add(artworkSourcePath(track))
    }
    if (
      existing
      && existing.entries.length > 1
      && existing.entries.some((entry) => localTrackIds.has(entry.trackId))
    ) {
      return true
    }
    if (ctx && ctx.categories.length >= 2) {
      for (const slice of ctx.categories) {
        if (slice.key === ctx.currentCategoryKey) continue
        for (const item of slice.selection.entries) {
          if (!localTrackIds.has(item.trackId)) return true
        }
      }
    }
    for (const source of sources) {
      for (const track of selectableSourceTracks(source)) {
        if (
          track.available
          && !localTrackIds.has(track.id)
          && !localPaths.has(artworkSourcePath(track))
        ) {
          return true
        }
      }
    }
    localShuffleOnlyRef.current = { tracks: playlist.tracks, sources, settings, context: ctx }
    return false
  }, [selectableSourceTracks, shuffleMode])

  const getGlobalFlatShuffleSession = useCallback((
    playlist: AudioFolderPlaylist,
    ctx: PlaybackCategoryContext | null,
    anchorTrackId?: string,
  ): GlobalFlatShuffleSession | null => {
    if (!canUseGlobalFlatShuffle(playlist)) return null
    const librarySig = libraryFolderPlaylistsRef.current.map((s) => `${playlistScope(s)}:${s.tracks.length}`).join('\0')
    const catSig = ctx?.categories.map((item) => item.key).join('\0') ?? ''
    const contextSignature = `global:${librarySig}||${catSig}`
    const existing = globalFlatShuffleSessionRef.current
    if (
      existing
      && existing.contextSignature === contextSignature
      && (!anchorTrackId || shufflePosition(existing.entries, anchorTrackId) >= 0)
    ) {
      return existing
    }
    const { entries } = collectGlobalLibraryEntries(playlist, ctx)
    const order = createFlatCategoryShuffleOrder(entries, { anchorTrackId })
    if (!order.length) return null
    const session: GlobalFlatShuffleSession = { contextSignature, entries: order }
    globalFlatShuffleSessionRef.current = session
    return session
  }, [canUseGlobalFlatShuffle, collectGlobalLibraryEntries])

  const resolveGlobalFlatShuffleTarget = useCallback((
    playlist: AudioFolderPlaylist,
    direction: Direction,
    currentTrackId: string,
    allowLoopRound: boolean,
  ): {
    kind: 'local'
    index: number
    track: AudioFolderTrackRef
    nextGlobalSession?: GlobalFlatShuffleSession
  } | {
    kind: 'category'
    targetTrack: AudioFolderTrackRef
    nextSwitch: PreparedCategorySwitch
  } | null => {
    const ctx = categoryPlaybackContextRef.current
    const session = getGlobalFlatShuffleSession(playlist, ctx, currentTrackId)
    if (!session) return null
    const currentPos = shufflePosition(session.entries, currentTrackId)
    if (currentPos < 0) return null

    const byKey = ctx ? new Map(ctx.categories.map((item) => [item.key, item])) : null
    const buildGlobalSelection = (currentEntries: readonly FlatCategoryTrackEntry[]) => {
      const selectionEntries: Array<{ scope: string; trackId: string }> = []
      const seenPaths = new Set<string>()
      for (const item of currentEntries) {
        if (!item.scope) continue
        const normPath = normalizeAudioSourcePath(item.sourcePath)
        if (seenPaths.has(normPath)) continue
        seenPaths.add(normPath)
        selectionEntries.push({ scope: item.scope, trackId: item.trackId })
      }
      return selectionEntries
    }

    const resolveEntryTarget = (
      entry: FlatCategoryTrackEntry,
      nextGlobalSession?: GlobalFlatShuffleSession,
    ) => {
      const index = queueTrackIndexRef.current.get(entry.trackId)
      const track = index === undefined ? undefined : playlist.tracks[index]
      if (index !== undefined && track?.id === entry.trackId && track.available) {
        return {
          kind: 'local' as const,
          index,
          track,
          ...(nextGlobalSession ? { nextGlobalSession } : {}),
        }
      }
      if (ctx && byKey) {
        const slice = byKey.get(entry.categoryKey)
        if (slice) {
          const resolved = resolveSelectionTracks(slice.selection)
          const targetTrack = resolved?.tracks.find((item) => item.id === entry.trackId && item.available)
          if (targetTrack) {
            return {
              kind: 'category' as const,
              targetTrack,
              nextSwitch: {
                categoryContext: { ...ctx, currentCategoryKey: slice.key },
                selection: slice.selection,
                sessionOrder: [],
                sessionMode: 'shuffle-all' as const,
                ...(nextGlobalSession ? { nextGlobalFlatSession: nextGlobalSession } : {}),
              },
            }
          }
        }
      }
      if (entry.scope) {
        const source = libraryFolderPlaylistsRef.current.find((item) => playlistScope(item) === entry.scope)
        const targetTrack = source
          ? selectableSourceTracks(source).find((item) => item.id === entry.trackId && item.available)
          : undefined
        if (targetTrack) {
          const selectionEntries = buildGlobalSelection(nextGlobalSession?.entries ?? session.entries)
          if (selectionEntries.some((item) => item.trackId === targetTrack.id)) {
            return {
              kind: 'category' as const,
              targetTrack,
              nextSwitch: {
                ...(ctx ? { categoryContext: ctx } : {}),
                selection: { kind: 'all-songs' as const, entries: selectionEntries },
                sessionOrder: [],
                sessionMode: 'shuffle-all' as const,
                ...(nextGlobalSession ? { nextGlobalFlatSession: nextGlobalSession } : {}),
              },
            }
          }
        }
      }
      return null
    }

    for (let pos = currentPos + direction; pos >= 0 && pos < session.entries.length; pos += direction) {
      const target = resolveEntryTarget(session.entries[pos])
      if (target) return target
    }

    if (direction > 0 && allowLoopRound) {
      const currentTrack = playlist.tracks.find((track) => track.id === currentTrackId)
      const { entries } = collectGlobalLibraryEntries(playlist, ctx)
      const nextEntries = createFlatCategoryShuffleOrder(entries, {
        excludeFirstSourcePath: currentTrack?.sourcePath,
      })
      if (nextEntries.length) {
        const nextGlobalSession: GlobalFlatShuffleSession = {
          contextSignature: session.contextSignature,
          entries: nextEntries,
        }
        for (const entry of nextEntries) {
          const target = resolveEntryTarget(entry, nextGlobalSession)
          if (target) return target
        }
      }
    }
    return null
  }, [collectGlobalLibraryEntries, getGlobalFlatShuffleSession, resolveSelectionTracks, selectableSourceTracks])

  const clearPresentationTrack = useCallback((nextContentState: Exclude<PlayerContentState, 'track'>) => {
    streamDetailsIdentityRef.current = null
    deferredStreamAuthorRef.current = null
    presentationTrackRef.current = null
    presentationArtworkRef.current = null
    setPresentationTrack(null)
    setPresentationArtwork(null)
    commitDetailsPending(false)
    setContentState(nextContentState)
  }, [commitDetailsPending])

  const recordAcceptedTrackSelectionActivity = useCallback(() => {
    const nextSequence = selectionActivitySequenceRef.current + 1
    selectionActivitySequenceRef.current = nextSequence
    setSelectionActivitySequence((current) => Math.max(current, nextSequence))
    return nextSequence
  }, [])

  const beginTrackSelection = useCallback((
    targetTrackId: string | null,
    sourcePath: string | null,
    usesLoadAndPlay = false,
    targetScope: string | null = null,
    visualNavigation?: VisualNavigation,
    allSongsSort?: AllSongsPlaybackSort,
  ) => {
    setBookmarkProgressMotion(null)
    const existingPending = pendingSelectionRef.current
    const existingBackendStateMatches = Boolean(
      existingPending?.targetTrackId
      && existingPending.generation !== null
      && latestAudioStateRef.current?.currentTrackId === existingPending.targetTrackId
      && latestAudioStateRef.current.generation === existingPending.generation,
    )
    const existingTargetConfirmed = Boolean(
      existingBackendStateMatches
      && (existingPending?.commandConfirmed || existingPending?.detailsSettled),
    )
    const previousPresentationTrack = existingPending && !existingTargetConfirmed
      ? existingPending.previousPresentationTrack
      : presentationTrackRef.current
    const previousArtwork = existingPending && !existingTargetConfirmed
      ? existingPending.previousArtwork
      : presentationArtworkRef.current
    const previousDetailsPending = existingPending && !existingTargetConfirmed
      ? existingPending.previousDetailsPending
      : detailsPendingRef.current
    const currentPresentationIsBackendConfirmed = Boolean(
      presentationTrackRef.current
      && latestAudioStateRef.current?.currentTrackId === presentationTrackRef.current.id,
    )
    const previousAudioTrack = existingPending && !existingTargetConfirmed
      ? existingPending.previousAudioTrack
      : existingTargetConfirmed
        ? audioTrackRef.current?.id === existingPending?.targetTrackId
          ? audioTrackRef.current
          : null
        : currentPresentationIsBackendConfirmed
          && audioTrackRef.current?.id === presentationTrackRef.current?.id
          ? audioTrackRef.current
          : null
    const previousSourcePath = existingPending && !existingTargetConfirmed
      ? existingPending.previousSourcePath
      : existingTargetConfirmed
        ? previousAudioTrack?.sourcePath ?? existingPending?.sourcePath ?? null
        : previousAudioTrack?.sourcePath ?? null
    const requestId = selectionRequestIdRef.current + 1
    if (visualNavigation?.source !== 'automatic') setAutomaticContinuationVisual(false)
    startupRestoreTimedOutRef.current = false
    selectionRequestIdRef.current = requestId
    const selectionSequence = targetTrackId
      ? recordAcceptedTrackSelectionActivity()
      : selectionActivitySequenceRef.current
    if (targetTrackId && visualNavigation) {
      const outgoingState = latestAudioStateRef.current
      const outgoingDurationSeconds = (outgoingState?.durationMs ?? 0) / 1000
      const isDifferentTrack = Boolean(outgoingState?.currentTrackId
        && outgoingState.currentTrackId !== targetTrackId)
      const progressStartRatio = visualNavigation.source === 'automatic'
        ? 1
        : isDifferentTrack && outgoingDurationSeconds > 0
          ? Math.min(1, Math.max(0, visualTimelineClock.getPositionSeconds() / outgoingDurationSeconds))
          : 0
      const intent: TrackSelectionVisualIntent = {
        requestId,
        sequence: selectionSequence,
        targetTrackId,
        direction: visualNavigation.direction,
        source: visualNavigation.source,
        progressStartRatio,
        preservePlayingVisual: Boolean(usesLoadAndPlay && (
          isDifferentTrack && outgoingState?.phase === 'playing'
          || visualNavigation.source === 'automatic' && outgoingState?.phase === 'ended'
        )),
        previewTokenId: visualNavigation.previewTokenId,
      }
      setSelectionVisualIntent(intent)
      visualNavigation.onSelected?.(intent)
    }
    if (targetTrackId) {
      logicalCursorTrackIdRef.current = targetTrackId
      desiredAudioTrackIdRef.current = targetTrackId
    }
    stagedTrackDetailsRef.current = null
    pendingSelectionRef.current = {
      requestId,
      targetTrackId,
      sourcePath,
      targetScope,
      allSongsSort,
      previousGeneration: latestAudioStateRef.current?.generation ?? null,
      generation: null,
      usesLoadAndPlay,
      commandConfirmed: false,
      detailsSettled: false,
      replacementStarted: false,
      loadedTrackId: null,
      previousPresentationTrack,
      previousArtwork,
      previousDetailsPending,
      previousSourcePath,
      previousAudioTrack,
    }
    audioSelectionInProgressRef.current = true
    setSelectionPending(true)
    setAudioBusy(targetTrackId === null)
    commitAudioError(null)
    setContentState('loading')
    commitDetailsPending(targetTrackId !== null)
    return requestId
  }, [commitAudioError, commitDetailsPending, recordAcceptedTrackSelectionActivity, visualTimelineClock])

  const selectionIsCurrent = useCallback((requestId: number, targetTrackId?: string) => {
    const pending = pendingSelectionRef.current
    return pending?.requestId === requestId
      && (targetTrackId === undefined || pending.targetTrackId === targetTrackId)
      && (targetTrackId === undefined || desiredAudioTrackIdRef.current === targetTrackId)
  }, [])

  const selectionTransactionIsCurrent = useCallback((
    requestId: number,
    generation: number,
    targetTrackId: string,
  ) => {
    const pending = pendingSelectionRef.current
    if (
      pending?.requestId !== requestId
      || pending.targetTrackId !== targetTrackId
      || (pending.previousGeneration !== null && generation <= pending.previousGeneration)
      || (pending.generation !== null && pending.generation !== generation)
    ) return false
    pending.generation = generation
    return true
  }, [])

  const commitPlaylistTrackMetadata = useCallback((hydratedTrack: AudioTrackRef) => {
    const descriptor = folderPlaylistRef.current?.tracks.find(item => item.id === hydratedTrack.id)
    if (!descriptor || normalizeAudioSourcePath(descriptor.sourcePath) !== normalizeAudioSourcePath(hydratedTrack.sourcePath)
      || playlistTrackMetadataRef.current[hydratedTrack.id]) return
    const visual = audioTrackToPlaylistVisual(namedStreamTrack(hydratedTrack))
    const metadata: PlaylistTrackMetadata = {
      id: visual.id,
      title: visual.title,
      artist: visual.artist,
      album: visual.album,
      ...(visual.stream ? { stream: visual.stream } : {}),
      durationSeconds: visual.durationSeconds,
      fileExtension: visual.fileExtension,
      coverTone: visual.coverTone,
      audioFormat: visual.audioFormat,
      hasLocalArtwork: visual.hasLocalArtwork,
      ...(!visual.stream ? { libraryTrackNumber: hydratedTrack.metadata.trackNumber, libraryDiscNumber: hydratedTrack.metadata.discNumber } : {}),
    }
    const nextMetadata = { ...playlistTrackMetadataRef.current, [hydratedTrack.id]: metadata }
    playlistTrackMetadataRef.current = nextMetadata
    setPlaylistTrackMetadata(nextMetadata)
  }, [namedStreamTrack])

  const requestHydratedAudioTrack = useCallback((
    sourcePath: string,
    requestedEpoch = playlistScopeEpochRef.current,
  ) => {
    const cached = hydratedCacheGet(hydratedAudioTrackCacheRef.current, sourcePath)
    if (cached) {
      if (isPlayerDragDiagnosticsRecording()) recordPlayerDragDiagnostic('hydration.cache-hit', { fileId: playerDragDiagnosticId(sourcePath), trackId: playerDragDiagnosticId(cached.id) })
      return Promise.resolve(cached)
    }

    const inFlight = hydrationInFlightRef.current.get(sourcePath)
    if (inFlight) {
      if (isPlayerDragDiagnosticsRecording()) recordPlayerDragDiagnostic('hydration.inflight-hit', { fileId: playerDragDiagnosticId(sourcePath) })
      return inFlight
    }

    const diagnosticStarted = isPlayerDragDiagnosticsRecording() ? performance.now() : null
    let diagnosticSucceeded = false
    if (isPlayerDragDiagnosticsRecording()) recordPlayerDragDiagnostic('hydration.start', { fileId: playerDragDiagnosticId(sourcePath), epoch: requestedEpoch, inflight: hydrationInFlightRef.current.size })
    const request = hydrateAudioTrack(sourcePath)
      .then((hydratedTrack) => {
        diagnosticSucceeded = true
        if (normalizeAudioSourcePath(hydratedTrack.sourcePath) === normalizeAudioSourcePath(sourcePath)) {
          hydratedCacheSet(hydratedAudioTrackCacheRef.current, sourcePath, hydratedTrack)
          if (requestedEpoch === playlistScopeEpochRef.current) {
            commitPlaylistTrackMetadata(hydratedTrack)
          }
        }
        return hydratedTrack
      })
      .finally(() => {
        if (isPlayerDragDiagnosticsRecording()) recordPlayerDragDiagnostic('hydration.settled', { fileId: playerDragDiagnosticId(sourcePath), succeeded: diagnosticSucceeded, currentEpoch: requestedEpoch === playlistScopeEpochRef.current, elapsedMs: diagnosticStarted === null ? null : performance.now() - diagnosticStarted })
        if (hydrationInFlightRef.current.get(sourcePath) === request) {
          hydrationInFlightRef.current.delete(sourcePath)
        }
      })

    hydrationInFlightRef.current.set(sourcePath, request)
    return request
  }, [commitPlaylistTrackMetadata])

  // Resolves the hydration width, falling back to the pre-report floor. Kept as a function so
  // the ref stays the single source of truth and `pump()` needs no dependency on it.
  const playlistVisualAdmissionWidth = useCallback(
    () => playlistVisualAdmissionWidthRef.current ?? PLAYLIST_VISUAL_ADMISSION_FLOOR,
    [],
  )

  const pumpPlaylistVisualHydration = useCallback(() => {
    function startHeroIfReady(): void {
      const startHero = playlistHeroPendingStartRef.current
      if (!startHero || playlistHeroActiveJobRef.current || playlistHeroPendingReplacementRef.current.size > 0
        || playlistForcedRecoveryQueueRef.current.length > 0
        || playlistVisualHydrationQueueRef.current.some((job) => !job.optional || playlistVisualRequiredIdsRef.current.has(job.trackId))
        || [...playlistVisualHydrationActiveJobsRef.current.values()].some((job) => playlistVisualRequiredIdsRef.current.has(job.trackId))) return
      playlistHeroPendingStartRef.current = undefined
      startHero()
    }
    function pump(): void {
      const width = playlistVisualAdmissionWidth()
      const detailOpen = libraryVisibleRef.current && showPlaylistArtworkRef.current
      const denseLanding = detailOpen && width >= 4 && !playlistScrollingFastRef.current
        && playlistVisualRequiredIdsRef.current.size >= VIEWPORT_PATH_BATCH
      const effectiveWidth = detailOpen
        ? denseLanding ? openingPathLimit(width, 'viewport') : Math.min(width, 6)
        : width
      while (
        playlistVisualHydrationActiveRef.current < effectiveWidth + Math.min(denseLanding ? 8 : 2, playlistVisiblePathsReturnedRef.current)
        && (playlistForcedRecoveryQueueRef.current.length > 0 || playlistVisualHydrationQueueRef.current.length > 0)
      ) {
        // A forced pixel recovery runs ahead of normal hydration: it was admitted
        // because a published image is already broken on screen, and it is never
        // gated by the idle path, which exists for optional warming only.
        const forced = playlistForcedRecoveryQueueRef.current.shift()
        if (forced) { startJob(forced); continue }
        if (playlistScrollingFastRef.current) {
          const currentTrackId = logicalCursorTrackIdRef.current
            ?? presentationTrackRef.current?.id
            ?? latestAudioStateRef.current?.currentTrackId
          let fastPriorityIndex = currentTrackId
            ? playlistVisualHydrationQueueRef.current.findIndex((candidate) => candidate.trackId === currentTrackId)
            : -1
          if (fastPriorityIndex < 0 && playlistVisualHydrationActiveRef.current < 2) {
            const sweep = playlistArtworkDemandRef.current?.sweepIds
            if (sweep) fastPriorityIndex = playlistVisualHydrationQueueRef.current.findIndex(job => sweep.includes(job.trackId))
          }
          if (fastPriorityIndex < 0) return
          const urgentJob = playlistVisualHydrationQueueRef.current.splice(fastPriorityIndex, 1)[0]
          if (!urgentJob) break
          startJob(urgentJob)
          continue
        }
        const urgentIndex = playlistVisualHydrationQueueRef.current.findIndex((candidate) =>
          !candidate.optional || playlistVisualRequiredIdsRef.current.has(candidate.trackId))
        if (playlistVisualHydrationActiveRef.current >= effectiveWidth && urgentIndex < 0) break
        if (urgentIndex < 0) {
          startHeroIfReady()
          // Nearby viewport overscan is bounded navigation demand. Waiting for
          // idle between its covers leaves the next rows cold during a drag.
          // Only optional warming of the whole playback source needs idle.
          const detailPrefetch = libraryVisibleRef.current && showPlaylistArtworkRef.current
          const demand = playlistArtworkDemandRef.current
          const densePrefetch = detailPrefetch && demand && !demand.atScrollStart && demand.visibleIds.length >= 64
          if (detailPrefetch) {
            // Keep speculative reads off the critical path when another
            // dense thumb drag follows immediately after the last reveal.
            const waitMs = (densePrefetch ? 500 : 250) - (performance.now() - playlistFastScrollSettledAtRef.current)
            if (waitMs > 0) {
              if (playlistOptionalDelayTimerRef.current === null) {
                playlistOptionalDelayTimerRef.current = setTimeout(() => {
                  playlistOptionalDelayTimerRef.current = null
                  pump()
                }, waitMs)
              }
              return
            }
          }
          // Dense windows can already own over a hundred decoded covers.
          // Keep optional source decodes out of the last visible wave.
          if (playlistVisualHydrationActiveRef.current >= (densePrefetch ? 1 : 2)) break
          if (!detailPrefetch && (!backgroundArtworkAllowedRef.current || playlistVisualHydrationActiveRef.current > 0)) return
          if (!detailPrefetch && !playlistOptionalIdleReadyRef.current) {
            if (playlistOptionalIdleRef.current === null) {
              playlistOptionalIdleRef.current = scheduleOptionalArtworkIdle(() => {
                playlistOptionalIdleRef.current = null
                playlistOptionalIdleReadyRef.current = true
                pump()
              })
            }
            return
          }
          playlistOptionalIdleReadyRef.current = false
        } else {
          playlistOptionalIdleReadyRef.current = false
          if (playlistOptionalIdleRef.current !== null) {
            cancelOptionalArtworkIdle(playlistOptionalIdleRef.current)
            playlistOptionalIdleRef.current = null
          }
        }
        const job = playlistVisualHydrationQueueRef.current.splice(urgentIndex < 0 ? 0 : urgentIndex, 1)[0]
        if (!job) break
        startJob(job)
      }
      startHeroIfReady()
    }
    function startJob(job: PlaylistVisualHydrationJob): void {
        playlistVisualHydrationActiveRef.current += 1
        playlistVisualHydrationActiveJobsRef.current.set(job.trackId, job)
        // Admission is where the epoch's opportunity is actually spent. Until this
        // point the claim is only `queued`, so a job dropped before it starts does
        // not cost the row its one recovery.
        if (job.forcePixels) playlistArtworkRecoveryRef.current?.begin(job.trackId)
        let published = false
        let loadingSource = true
        let pathReturned = false
        void (async () => {
            const jobIsStale = () => {
              const activePlaylist = folderPlaylistRef.current
              const activeDescriptor = getFolderTrackMap(activePlaylist).get(job.trackId)
              return playlistVisualGenerationRef.current !== job.generation
                || playlistScopeEpochRef.current !== job.playlistEpoch
                || playlistScopeRef.current !== job.scope
                || !playlistVisualDesiredIdsRef.current.has(job.trackId)
                || !activePlaylist
                || playlistScope(activePlaylist) !== job.scope
                || activeDescriptor?.id !== job.trackId
                || normalizeAudioSourcePath(activeDescriptor.sourcePath) !== job.normalizedSourcePath
            }
            if (jobIsStale()) return

            let coverThumbnail: PlaylistCoverImage | undefined
            let hasLocalArtwork: boolean
            let hasUnrenderableCover = false
            const edge = job.maxEdge
            // `jobIsStale` is the *negative* predicate: it reports that this job no
            // longer owns the row. The path lane's option is positive
            // (`isCurrent: true` means "may publish"), so it is inverted exactly
            // once, here, instead of being passed through under a different name.
            const isCurrent = () => !jobIsStale()
            if (edge <= 256) {
              const currentTrackId = logicalCursorTrackIdRef.current
                ?? presentationTrackRef.current?.id
                ?? latestAudioStateRef.current?.currentTrackId
              loadingSource = false
              const priority = job.trackId === currentTrackId ? 0
                : libraryVisibleRef.current && playlistVisualRequiredIdsRef.current.has(job.trackId) ? 1 : 2
              const denseLanding = libraryVisibleRef.current && showPlaylistArtworkRef.current
                && !playlistScrollingFastRef.current && playlistVisualRequiredIdsRef.current.size >= VIEWPORT_PATH_BATCH
              const currentPlaylist = folderPlaylistRef.current
              const verifiedCacheKey = !job.forcePixels && currentPlaylist
                ? `${job.scope}\u0000${job.normalizedSourcePath}\u0000${playlistArtworkRevision(currentPlaylist)}\u0000256`
                : undefined
              const attemptOptions: AttemptOptions = {
                priority,
                openingTile: priority === 1 && denseLanding && !job.forcePixels ? 'viewport' : undefined,
                verifiedCacheKey,
                predecodeOwner: job,
                isCurrent,
                onPredecodeStart: () => {
                  if (priority > 1 || pathReturned) return
                  pathReturned = true
                  playlistVisiblePathsReturnedRef.current += 1
                  pump()
                },
              }
              if (job.forcePixels) {
                // Forced recovery for a first publish that failed in the DOM. The
                // path lane produced exactly the URL the element could not display,
                // so it is not attempted again: the pixel command is the only
                // channel left, and it reads at the same edge.
                const pixels = await scheduleTrackThumbnail({
                  clientId: job.clientId,
                  sourcePath: job.sourcePath,
                  maxEdge: 256,
                  windowGeneration: job.backendGeneration,
                }, attemptOptions)
                if (jobIsStale()) return
                hasLocalArtwork = pixels !== null
                if (pixels) coverThumbnail = playlistCoverImageFromPixels(pixels)
              } else {
                // Asset path lane first: a `null` verdict is confirmed-absent artwork
                // and is not re-proven through the pixel lane. Only a real failure
                // falls through, once.
                const attempt = await attemptTrackThumbnailPath({
                  clientId: job.clientId,
                  sourcePath: job.sourcePath,
                  maxEdge: 256,
                  windowGeneration: job.backendGeneration,
                }, attemptOptions)
                if (attempt.status === 'dropped') return
                if (jobIsStale()) return
                if (attempt.status === 'ready') {
                  coverThumbnail = attempt.image
                  hasLocalArtwork = true
                } else if (attempt.status === 'missing') {
                  hasLocalArtwork = false
                } else {
                  const pixels = await scheduleTrackThumbnail({
                    clientId: job.clientId,
                    sourcePath: job.sourcePath,
                    maxEdge: 256,
                    windowGeneration: job.backendGeneration,
                  }, attemptOptions)
                  if (jobIsStale()) return
                  hasLocalArtwork = pixels !== null
                  if (pixels) coverThumbnail = playlistCoverImageFromPixels(pixels)
                }
              }
            } else {
              const coverSource = await probeAudioPlaylistCover(job.sourcePath)
              if (jobIsStale()) return
              if (coverSource.id !== job.trackId
                || normalizeAudioSourcePath(coverSource.sourcePath) !== job.normalizedSourcePath) {
                throw new Error('封面来源与播放列表歌曲不一致')
              }
              loadingSource = false
              hasLocalArtwork = coverSource.coverArt !== null
              const coverFilePath = coverSource.coverArt?.filePath
              hasUnrenderableCover = hasLocalArtwork && !coverFilePath
              if (coverFilePath) {
                const currentTrackId = logicalCursorTrackIdRef.current
                  ?? presentationTrackRef.current?.id
                  ?? latestAudioStateRef.current?.currentTrackId
                const priority = job.trackId === currentTrackId ? 0
                  : libraryVisibleRef.current && playlistVisualRequiredIdsRef.current.has(job.trackId) ? 1 : 2
                const attemptOptions: AttemptOptions = { priority, isCurrent }
                if (job.forcePixels) {
                  // Forced recovery for a hero whose first publish failed in the DOM.
                  // The path lane produced exactly the URL the element could not
                  // display, so it is not requested again: the pixel command is the
                  // only channel left, and it reads at the same edge. A bounded
                  // failure (null, or a rejection) ends the epoch in `.finally`,
                  // which settles the row as a placeholder instead of a broken image.
                  const pixels = await schedulePlaylistCoverPixels({
                    clientId: job.clientId, filePath: coverFilePath, maxEdge: pixelEdgeWithin(edge),
                    windowGeneration: job.backendGeneration,
                  }, attemptOptions)
                  if (!pixels || jobIsStale()) return
                  coverThumbnail = playlistCoverImageFromPixels(pixels)
                  hasLocalArtwork = true
                } else {
                  // The 512 hero shares the path lane with the list rows. `missing` is
                  // definitive and settles the visual as absent, exactly as a `null`
                  // pixel response did before this lane existed.
                  const attempt = await attemptPlaylistCoverThumbnailPath({
                    clientId: job.clientId, filePath: coverFilePath, maxEdge: edge,
                    windowGeneration: job.backendGeneration,
                  }, attemptOptions)
                  if (attempt.status === 'dropped') return
                  if (jobIsStale()) return
                  if (attempt.status === 'missing') return
                  if (attempt.status === 'ready') {
                    coverThumbnail = attempt.image
                  } else {
                    const pixels = await schedulePlaylistCoverPixels({
                      clientId: job.clientId, filePath: coverFilePath, maxEdge: pixelEdgeWithin(edge),
                      windowGeneration: job.backendGeneration,
                    }, attemptOptions)
                    if (!pixels || jobIsStale()) return
                    coverThumbnail = playlistCoverImageFromPixels(pixels)
                  }
                }
              }
            }
            if (coverThumbnail && !isPlaylistCoverDecoded(coverThumbnail)) {
              try { await decodePlaylistCover(coverThumbnail) }
              catch (error) { releasePlaylistCoverUrl(coverThumbnail.src); throw error }
            }

            if (
              jobIsStale()
              || ((playlistTrackVisualsRef.current[job.trackId] ?? pendingPlaylistVisualUpdatesRef.current.get(job.trackId))
                && !playlistVisualStaleIdsRef.current.has(job.trackId)
                // Exact match, not "at least": a measured tier must match the layout, so a hero
                // at 1536 with a 1024 target is OUT of date and its replacement must publish.
                // (This is the publish-site twin of the dispatch-site rule.)
                && playlistVisualEdgeRef.current.get(job.trackId) === job.maxEdge)
            ) {
              if (coverThumbnail) releasePlaylistCoverUrl(coverThumbnail.src)
              return
            }
            const previousVisual = pendingPlaylistVisualUpdatesRef.current.get(job.trackId)
              ?? playlistTrackVisualsRef.current[job.trackId]
            const previousThumbnail = previousVisual?.coverThumbnail
            const previousEdge = playlistVisualEdgeRef.current.get(job.trackId)
            if (hasUnrenderableCover) {
              // Keep the baseline's quiet data-URL-only state. Do not decode an
              // unchecked full-size original or advertise a successful upgrade.
              playlistVisualFailedRef.current.set(job.trackId, job.normalizedSourcePath)
              if (previousThumbnail) return
            }
            const visual: PlaylistTrackVisual = {
              id: job.trackId,
              coverTone: coverToneForTrackId(job.trackId),
              hasLocalArtwork,
              coverThumbnail,
              // A component only ever receives the token of the image it renders.
              // Without that pairing its report would carry a bare URL, which the
              // owner cannot attribute to a publication.
              ...(coverThumbnail ? { presentation: playlistVisualPresentation(job.trackId,
                JSON.stringify(['playlist', job.trackId, job.normalizedSourcePath]), coverThumbnail) } : {}),
            }
            pendingPlaylistVisualUpdatesRef.current.set(job.trackId, visual)
            playlistVisualStaleIdsRef.current.delete(job.trackId)
            if (!hasUnrenderableCover) playlistVisualEdgeRef.current.set(job.trackId, edge)
            playlistVisualSourceRef.current.set(job.trackId, job.normalizedSourcePath)
            // A forced recovery has now committed its replacement and waits for the
            // DOM verdict, exactly like the other two owners. The epoch stays spent:
            // the verdict is never allowed to re-arm it.
            if (job.forcePixels) playlistArtworkRecoveryRef.current?.published(job.trackId)
            const { firstId, currentId } = artworkOwnerIdentityRef.current
            const denseGrid = playlistVisualRequiredIdsRef.current.size >= 64
            let allVisibleReady = false
            if (
              denseGrid
              && !job.forcePixels
              && pendingPlaylistVisualUpdatesRef.current.size < 28
              && playlistVisualRequiredIdsRef.current.has(job.trackId)
            ) {
              allVisibleReady = true
              for (const reqId of playlistVisualRequiredIdsRef.current) {
                if (
                  playlistTrackVisualsRef.current[reqId] === undefined
                  && !pendingPlaylistVisualUpdatesRef.current.has(reqId)
                  && !playlistVisualFailedRef.current.has(reqId)
                  && !playlistVisualTransientRef.current.has(reqId)
                ) {
                  allVisibleReady = false
                  break
                }
              }
            }
            const immediateBatch = job.forcePixels
              || job.trackId === firstId
              || job.trackId === currentId
              || !denseGrid
              || pendingPlaylistVisualUpdatesRef.current.size >= 28
              || allVisibleReady
            if (immediateBatch) flushPendingPlaylistVisualUpdates()
            else pendingPlaylistVisualTimerRef.current ??= setTimeout(flushPendingPlaylistVisualUpdates, 16)
            published = !hasUnrenderableCover
            if (previousThumbnail && previousVisual && previousEdge && coverThumbnail) {
              const pendingPrevious = playlistPendingReplacementRef.current.get(previousThumbnail.src)
              playlistPendingReplacementRef.current.delete(previousThumbnail.src)
              playlistPendingReplacementRef.current.set(coverThumbnail.src, {
                trackId: job.trackId,
                previous: previousVisual,
                edge: previousEdge,
                olderVisuals: pendingPrevious
                  ? [{ visual: pendingPrevious.previous, edge: pendingPrevious.edge }, ...pendingPrevious.olderVisuals]
                  : [],
              })
              syncPlaylistReplacementObserverRef.current()
            } else if (previousThumbnail) {
              const pendingPrevious = playlistPendingReplacementRef.current.get(previousThumbnail.src)
              playlistPendingReplacementRef.current.delete(previousThumbnail.src)
              syncPlaylistReplacementObserverRef.current()
              requestAnimationFrame(() => {
                releasePlaylistCoverUrl(previousThumbnail.src)
                if (pendingPrevious?.previous.coverThumbnail) releasePlaylistCoverUrl(pendingPrevious.previous.coverThumbnail.src)
                for (const older of pendingPrevious?.olderVisuals ?? []) {
                  if (older.visual.coverThumbnail) releasePlaylistCoverUrl(older.visual.coverThumbnail.src)
                }
              })
            }
          })()
          .catch((error: unknown) => {
            if (playlistVisualGenerationRef.current !== job.generation) return
            const code = isAudioCoverPixelsError(error) ? error.code : 'WORKER_FAILED'
            const retryable = loadingSource
              ? (isAudioCommandError(error) ? error.code === 'INTERNAL_ERROR' && error.recoverable : code === 'WORKER_FAILED')
              : ['WORKER_FAILED', 'ALLOCATION_FAILED', 'STALE_REQUEST'].includes(code)
                || (isAudioCommandError(error) && error.code === 'INTERNAL_ERROR' && error.recoverable)
            if (
              job.attempt >= 2
              || !retryable
              || playlistScopeEpochRef.current !== job.playlistEpoch
              || !playlistVisualDesiredIdsRef.current.has(job.trackId)
            ) {
              if (playlistScopeEpochRef.current === job.playlistEpoch && code !== 'STALE_REQUEST') {
                playlistVisualFailedRef.current.set(job.trackId, job.normalizedSourcePath)
              }
              return
            }
            const delay = code === 'STALE_REQUEST' ? 0 : 500 * (2 ** job.attempt)
            const previousTimer = playlistVisualRetryTimersRef.current.get(job.trackId)
            if (previousTimer) clearTimeout(previousTimer)
            const timer = setTimeout(() => {
              playlistVisualRetryTimersRef.current.delete(job.trackId)
              if (
                playlistVisualGenerationRef.current !== job.generation
                || playlistScopeEpochRef.current !== job.playlistEpoch
                || !playlistVisualDesiredIdsRef.current.has(job.trackId)
                || (playlistTrackVisualsRef.current[job.trackId]
                  && !playlistVisualStaleIdsRef.current.has(job.trackId)
                  && playlistVisualEdgeRef.current.get(job.trackId) === job.maxEdge)
              ) return
              if (playlistVisualHydrationActiveJobsRef.current.has(job.trackId)) return
              playlistVisualHydrationQueueRef.current.unshift({ ...job, attempt: job.attempt + 1 })
              pump()
            }, delay)
            playlistVisualRetryTimersRef.current.set(job.trackId, timer)
          })
          .finally(() => {
            if (pathReturned) {
              playlistVisiblePathsReturnedRef.current = Math.max(0, playlistVisiblePathsReturnedRef.current - 1)
            }
            playlistVisualHydrationActiveRef.current -= 1
            if (playlistVisualHydrationActiveJobsRef.current.get(job.trackId) === job) {
              playlistVisualHydrationActiveJobsRef.current.delete(job.trackId)
            }
            // A forced job that ended without publishing terminates its epoch. The
            // record is kept so no later report can reopen it while the row stays
            // in the viewport, and the caller already removed the broken visual, so
            // the row shows the placeholder rather than a broken element.
            if (job.forcePixels && !published) {
              const recovery = playlistArtworkRecoveryRef.current
              recovery?.settle(job.trackId)
              const identity = JSON.stringify(['playlist', job.trackId, job.normalizedSourcePath])
              playlistVisualTransientRef.current.set(job.trackId, identity)
            }
            // A viewport can request a larger edge while its background 128px
            // job is decoding. Publish that prepared bitmap as a visible
            // fallback, then schedule the upgrade through the same worker pool.
            const desiredEdge = playlistDesiredEdgeRef.current.get(job.trackId)
            if (published && playlistScopeEpochRef.current === job.playlistEpoch
              && playlistVisualSourceRef.current.get(job.trackId) === job.normalizedSourcePath
              && desiredEdge && (playlistVisualEdgeRef.current.get(job.trackId) ?? 0) < desiredEdge) {
              playlistVisualWindowKeyRef.current = null
              refreshPlaylistVisualDemandRef.current()
            }
            pump()
          })
    }
    pump()
  }, [playlistVisualAdmissionWidth, playlistVisualPresentation, flushPendingPlaylistVisualUpdates])

  useEffect(() => {
    let cancelled = false
    // A missing or failed capability query leaves the existing width in force.
    void queryPlaylistDecodePermitWidth().then((width) => {
      // Only the type guards live here. The previous `width < 3` clause silently discarded the
      // reports that matter at the small end: a host whose backend admits 1 or 2 permits would
      // keep the hook at its starting width and over-admit by 4x/2x. The monotonic check below
      // is what actually decides whether a report can move the width.
      if (cancelled || typeof width !== 'number' || !Number.isInteger(width) || width < 1) return
      const current = playlistVisualAdmissionWidthRef.current
      if (current !== null && current >= width) return
      playlistVisualAdmissionWidthRef.current = width
      // Keep the shared scheduler at the same width as the hook. Leaving it at its own default
      // would make the front end the ceiling again, which is exactly the bug this pair of
      // changes exists to remove.
      setMaxConcurrent(width)
      // Existing queued work can use the new slot before either active job completes.
      pumpPlaylistVisualHydration()
    }, () => {})
    return () => { cancelled = true }
  }, [pumpPlaylistVisualHydration])

  /**
   * Run one hero read and publish it into the hero slot.
   *
   * Structurally the same shape as the row hydration job, with three deliberate
   * differences:
   *
   * - it owns a single slot, so there is no queue and no admission window;
   * - its stale predicate is the hero's own (generation, epoch, scope, and the
   *   first available track's identity + artwork revision);
   * - it never touches `playlistTrackVisualsRef`, `playlistVisualEdgeRef` or
   *   `playlistVisualSourceRef`. Those three refs are the row table, and the
   *   invariant this whole change exists for is that no image above 256 can be
   *   published into them.
   *
   * Failure handling is bounded: one pixel fallback at ≤512 (the playlist pixel
   * lane never widened), then the slot settles and the hero renders the row
   * preview. A late reply for a superseded identity releases its URL and returns
   * without touching the slot.
   */
  const startPlaylistHeroJob = useCallback((job: PlaylistHeroJob) => {
    playlistHeroGenerationRef.current += 1
    const generation = playlistHeroGenerationRef.current
    playlistHeroActiveJobRef.current = job
    const heroJobIsStale = () => {
      if (playlistHeroGenerationRef.current !== generation) return true
      if (playlistVisualGenerationRef.current !== job.generation) return true
      if (playlistScopeEpochRef.current !== job.playlistEpoch) return true
      if (playlistScopeRef.current !== job.scope) return true
      if (!keepPersistentPlaylistArtworkRef.current || playlistArtworkDemandRef.current?.heroEdge !== job.maxEdge) return true
      const owner = folderPlaylistRef.current
      if (!owner || playlistScope(owner) !== job.scope) return true
      if (playlistArtworkRevision(owner) !== job.artworkRevision) return true
      const first = owner.tracks[0]
      return !first?.available || first.id !== job.trackId
        || normalizeAudioSourcePath(first.sourcePath) !== job.normalizedSourcePath
    }
    void (async () => {
      let coverThumbnail: PlaylistCoverImage | undefined
      const coverSource = await probeAudioPlaylistCover(job.sourcePath)
      if (heroJobIsStale()) return
      if (coverSource.id !== job.trackId
        || normalizeAudioSourcePath(coverSource.sourcePath) !== job.normalizedSourcePath) return
      const hasLocalArtwork = coverSource.coverArt !== null
      const coverFilePath = coverSource.coverArt?.filePath
      if (!coverFilePath) return
      const isCurrent = () => !heroJobIsStale()
      // The hero is an OPTIONAL upgrade over the row's 256 preview, so a
      // deterministic "too large at this tier" refusal must fall back locally and
      // must not charge the shared breaker (plan R1).
      const attemptOptions: AttemptOptions = { priority: 2, isCurrent, optionalHeroRead: true }
      const attempt = await attemptPlaylistCoverThumbnailPath({
        clientId: playlistCoverClientIdRef.current!, filePath: coverFilePath, maxEdge: job.maxEdge,
        windowGeneration: job.backendGeneration,
      }, attemptOptions)
      if (attempt.status === 'dropped') return
      if (heroJobIsStale()) return
      if (attempt.status === 'ready') {
        coverThumbnail = attempt.image
      } else if (attempt.status === 'missing') {
        return
      } else {
        // Playlist pixel reads stop at 512 (plan D2 / §4.3): asking for the hero
        // tier here would be an error, not a fallback.
        const pixels = await schedulePlaylistCoverPixels({
          clientId: playlistCoverClientIdRef.current!, filePath: coverFilePath,
          maxEdge: pixelEdgeWithin(job.maxEdge), windowGeneration: job.backendGeneration,
        }, attemptOptions)
        if (!pixels || heroJobIsStale()) return
        coverThumbnail = playlistCoverImageFromPixels(pixels)
      }
      if (coverThumbnail && !isPlaylistCoverDecoded(coverThumbnail)) {
        try { await decodePlaylistCover(coverThumbnail) }
        catch (error) { releasePlaylistCoverUrl(coverThumbnail.src); throw error }
      }
      if (heroJobIsStale()) {
        if (coverThumbnail) releasePlaylistCoverUrl(coverThumbnail.src)
        return
      }
      if (!coverThumbnail) return
      const source: PlaylistHeroSource = {
        scope: job.scope,
        trackId: job.trackId,
        sourcePath: job.normalizedSourcePath,
        artworkRevision: job.artworkRevision,
      }
      const previous = playlistHeroVisualRef.current
      const visual: PlaylistHeroVisual = {
        id: heroSlotId(job.trackId),
        coverTone: coverToneForTrackId(job.trackId),
        hasLocalArtwork,
        coverThumbnail,
        // Same builder as the row lane; only the slot and the identity differ.
        presentation: playlistVisualPresentation(heroSlotId(job.trackId), heroDisplayIdentity(source), coverThumbnail),
      }
      publishPlaylistHero(visual, job.maxEdge, source)
      // A successful publication re-arms this identity: the verdict above only
      // suppresses re-admission of a spent epoch.
      playlistHeroSettledRef.current.delete(visual.id)
      // The superseded hero URL retires exactly like a superseded row URL: once
      // every `<img>` still showing it has loaded. Same helper, same map, so the
      // release rule cannot drift between the two lanes.
      if (previous?.coverThumbnail && previous.coverThumbnail.src !== coverThumbnail.src) {
        playlistHeroPendingReplacementRef.current.set(coverThumbnail.src, {
          previous: { coverThumbnail: previous.coverThumbnail },
          olderVisuals: [],
        })
        syncPlaylistReplacementObserverRef.current()
      }
    })().catch(() => {
      // One failed hero read ends in the row preview, never a broken element and
      // never an unhandled rejection: the slot keeps whatever it had.
    }).finally(() => {
      if (playlistHeroActiveJobRef.current === job) {
        playlistHeroActiveJobRef.current = undefined
        pumpPlaylistVisualHydration()
      }
    })
  }, [playlistVisualPresentation, publishPlaylistHero, pumpPlaylistVisualHydration])

  const setVisiblePlaylistTrackIds = useCallback((
    trackIds: readonly string[],
    keepPersistentArtwork = true,
    showArtwork = true,
    demand?: PlaylistArtworkDemand,
  ) => {
    visiblePlaylistTrackIdsRef.current = trackIds
    if (demand) playlistArtworkDemandRef.current = demand
    keepPersistentPlaylistArtworkRef.current = keepPersistentArtwork
    showPlaylistArtworkRef.current = showArtwork
    const playlist = folderPlaylistRef.current
    const descriptorsById = getFolderTrackMap(playlist)
    const sourceFor = (id: string) => {
      const descriptor = descriptorsById.get(id)
      return descriptor ? artworkSourcePath(descriptor) : ''
    }
    const orderedDesiredIds: string[] = []
    const seenIds = new Set<string>()
    const firstTrackId = keepPersistentArtwork ? playlist?.tracks[0]?.id : undefined
    const dockTrackId = keepPersistentArtwork ? presentationTrackRef.current?.id : undefined
    if (firstTrackId && descriptorsById.has(firstTrackId) && !seenIds.has(firstTrackId)) {
      seenIds.add(firstTrackId)
      orderedDesiredIds.push(firstTrackId)
    }
    if (dockTrackId && descriptorsById.has(dockTrackId) && !seenIds.has(dockTrackId)) {
      seenIds.add(dockTrackId)
      orderedDesiredIds.push(dockTrackId)
    }
    for (const trackId of visiblePlaylistTrackIdsRef.current) {
      if (seenIds.has(trackId) || !descriptorsById.has(trackId)) continue
      seenIds.add(trackId)
      orderedDesiredIds.push(trackId)
    }
    const scope = playlist ? playlistScope(playlist) : ''
    // Summary and duration batches already supply the list's complete text.
    // Scrolling must not hydrate every file (lyrics/original artwork/decoder
    // duration) through the synchronous native playback-detail command.
    const currentPlaybackTrackId = logicalCursorTrackIdRef.current
      ?? presentationTrackRef.current?.id
      ?? latestAudioStateRef.current?.currentTrackId
    const foregroundArtworkIds = !libraryVisibleRef.current
      ? currentPlaybackTrackId && playlist?.tracks.some((item) => item.id === currentPlaybackTrackId)
        ? [currentPlaybackTrackId] : []
      : showArtwork ? orderedDesiredIds
        : orderedDesiredIds.filter((id) => id === firstTrackId || id === dockTrackId)
    const foregroundIds = new Set(foregroundArtworkIds)
    // On the player, the cover opens this list at the current track. Warm its
    // neighboring cards first; the existing byte ledger bounds the rest.
    const detailArtworkWindow = libraryVisibleRef.current && showArtwork
    const backgroundDescriptors = !detailArtworkWindow && backgroundArtworkAllowedRef.current ? playlist?.tracks ?? [] : []
    const currentIndex = backgroundDescriptors.findIndex((item) => item.id === currentPlaybackTrackId)
    const backgroundIds: string[] = []
    if (currentIndex < 0 || libraryVisibleRef.current) {
      for (const descriptor of backgroundDescriptors) backgroundIds.push(descriptor.id)
    } else {
      for (let distance = 1; distance < backgroundDescriptors.length; distance += 1) {
        const next = backgroundDescriptors[currentIndex + distance]
        const previous = backgroundDescriptors[currentIndex - distance]
        if (next) backgroundIds.push(next.id)
        if (previous) backgroundIds.push(previous.id)
      }
    }
    // The library detail panel reports its visible rows and nearby overscan in
    // priority order. Keep its thumbnail demand to that window so distant
    // optional jobs cannot occupy the shared cover lane during a fast scroll.
    const artworkDesiredIds = detailArtworkWindow
      ? foregroundArtworkIds
      : [...foregroundArtworkIds, ...backgroundIds.filter((id) =>
        descriptorsById.get(id)?.available && !foregroundIds.has(id))]
    const currentDemand = showArtwork ? playlistArtworkDemandRef.current : undefined
    const scrollingFast = Boolean(showArtwork && currentDemand?.scrollingFast === true)
    const wasScrollingFast = playlistScrollingFastRef.current
    playlistScrollingFastRef.current = scrollingFast
    if (wasScrollingFast && !scrollingFast) {
      playlistFastScrollSettledAtRef.current = performance.now()
    }
    const visibleIds = new Set(showArtwork ? currentDemand?.visibleIds ?? trackIds : [])
    const heldIds = new Set(showArtwork ? currentDemand?.heldIds ?? [] : [])
    const heldOnly = (id: string) => heldIds.has(id) && !visibleIds.has(id) && id !== firstTrackId && id !== dockTrackId
    /**
     * Tier a ROW is read at.
     *
     * Constant on purpose. The first track used to be promoted to a measured hero
     * tier here, which made two jobs for one trackId compete for one publication
     * record and left the ordinary first card rendering the hero's 1536 image.
     * Rows — first row included — now always take the persisted 256px thumbnail;
     * the hero's tier lives in its own record (plan §2, invariant).
     *
     * The function form is kept because the dispatch and publish guards compare
     * against exactly this expression.
     */
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const targetEdgeFor = (_id: string): 256 => 256
    /**
     * Tier the hero wants right now, or `undefined` for "no hero".
     *
     * Strictly demand-driven (plan B7): the panel measures continuously and sends
     * the result with its viewport report, so a numeric `heroEdge > 256` is the
     * only signal that a high tier is wanted, and its absence is the withdrawal
     * signal `useHeroTier(enabled=false)` produces when the panel leaves or goes
     * offscreen. There is deliberately no one-shot `selectHeroEdge()` fallback
     * here — the active-playlist owner has no synchronous way to measure the hero,
     * and guessing would start a read nobody asked for.
     */
    const wantedHeroEdge = (): PlaylistArtworkEdge | undefined => {
      const measured = playlistArtworkDemandRef.current?.heroEdge
      if (typeof measured !== 'number' || measured <= 256) return undefined
      return isHeroEdge(measured) ? measured : undefined
    }
    // The detail panel's bounded nearby window is scroll readiness demand.
    // Reserve it alongside visible rows before retaining old grace leases;
    // otherwise dense layouts reveal cold covers on an ordinary wheel step.
    // A retained image that the dispatch loop will skip has no pending
    // pixel fallback. Charging it as a fresh BMP can starve the reverse
    // buffer after two five-row steps. Keep the full reserve for new reads.
    const reusableRow = (id: string, edge: number, src: string) => detailArtworkWindow && !scrollingFast
      && playlistVisualEdgeRef.current.get(id) === edge
      && !playlistVisualStaleIdsRef.current.has(id)
      && !playlistVisualHydrationActiveJobsRef.current.has(id)
      && !playlistPendingReplacementRef.current.has(src)
      && playlistVisualSourceRef.current.get(id) === sourceFor(id)
    const requiredBytesForRows = artworkDesiredIds.reduce((total, id) => {
      if (!visibleIds.has(id) && !heldIds.has(id) && id !== firstTrackId && id !== dockTrackId) return total
      const targetEdge = targetEdgeFor(id)
      const current = playlistTrackVisualsRef.current[id]?.coverThumbnail
      const currentEdge = playlistVisualEdgeRef.current.get(id) ?? 0
      const currentBytes = current ? playlistImageBytes(current) : 0
      if (current && reusableRow(id, targetEdge, current.src)) return total + currentBytes
      // A replacement temporarily owns both images until every consumer has
      // loaded the new URL. Charge that overlap before optional prefetch.
      return total + Math.max(playlistArtworkBytes(targetEdge), currentBytes)
        + (currentEdge < targetEdge ? currentBytes : 0)
    }, 0)
    // Reserve row and warm resources with the same ledger as the list-only
    // build. The optional hero has its own bounded resident/replacement slots.
    // Hero demand does not depend on `showArtwork`.
    //
    // `showArtwork` describes the CARD lane: a text layout (level 6-9) renders rows
    // without covers, so the card lane must stay off. The hero is not a card — it keeps
    // its own publication and stays on screen at full width in those layouts. Tying the
    // two together meant switching the song list to a text layout quietly dropped the
    // detail hero to the 256 row preview and stopped issuing hero reads entirely.
    //
    // So the hero is driven by its own signal: the panel's measured tier (`demand.heroEdge`,
    // withdrawn as `undefined` when the panel leaves or the hero scrolls offscreen) plus the
    // persistent-artwork lease.
    const heroDescriptor = playlist?.tracks[0]
    const heroDesired = keepPersistentArtwork && heroDescriptor?.available && Boolean(demand?.heroEdge)
    const heroEdge = heroDesired ? wantedHeroEdge() : undefined
    const heroSourcePath = heroDescriptor && normalizeAudioSourcePath(heroDescriptor.sourcePath)
    const heroRevision = playlist ? playlistArtworkRevision(playlist) : 0
    const requiredBytes = requiredBytesForRows
    const oldReplacementBytes = [...playlistPendingReplacementRef.current.values()]
      .reduce((total, pending) => total
        + (pending.previous.coverThumbnail ? playlistImageBytes(pending.previous.coverThumbnail) : 0)
        + pending.olderVisuals.reduce((sum, older) => sum + (older.visual.coverThumbnail ? playlistImageBytes(older.visual.coverThumbnail) : 0), 0), 0)
    const activeBytes = [...playlistVisualHydrationActiveJobsRef.current.values()]
      .reduce((total, job) => total + job.maxEdge * job.maxEdge * 4, 0)
    if (requiredBytes + oldReplacementBytes + activeBytes > PLAYLIST_ARTWORK_RESIDENT_BUDGET) {
      console.warn(
        `Playlist artwork viewport exceeds the ${PLAYLIST_ARTWORK_RESIDENT_BUDGET / (1024 * 1024)} MiB managed-resource budget`,
        {
          visibleCount: visibleIds.size,
          requiredBytes,
        },
      )
    }
    flushPendingPlaylistVisualUpdates()
    let committedBytes = requiredBytes + oldReplacementBytes + activeBytes
    const currentVisuals = playlistTrackVisualsRef.current
    const entries = Object.entries(currentVisuals)
    const residents: PlaylistArtworkResident[] = []
    for (const [id, visual] of entries) {
      const source = playlistVisualSourceRef.current.get(id)
      if (!visual.coverThumbnail || !source || source !== sourceFor(id)) continue
      residents.push({ id, source, bytes: playlistImageBytes(visual.coverThumbnail) })
    }
    const requiredIds = new Set(artworkDesiredIds.filter((id) => visibleIds.has(id) || heldIds.has(id) || id === firstTrackId || id === dockTrackId))
    playlistVisualRequiredIdsRef.current = requiredIds
    // Reserve warm resources before optional cold prefetch. The final retain
    // below reconciles leases against the actual accepted worker demand.
    // Before the first measurement a small, fully mounted list can already
    // have all its thumbnails ready. Don't evict them in the single commit
    // between opening the panel and receiving its first viewport.
    const awaitingSmallList = detailArtworkWindow && keepPersistentArtwork && !currentDemand
      && trackIds.length === 0 && descriptorsById.size <= 100
    const denseDetailViewport = detailArtworkWindow && visibleIds.size >= 64
    const graceCapBytes = (scrollingFast || denseDetailViewport)
      ? 0
      : awaitingSmallList ? PLAYLIST_ARTWORK_RESIDENT_BUDGET : 4 * 1024 * 1024
    const reservedWarmIds = playlistArtworkGrace.retain(residents, requiredIds,
      Math.max(0, Math.min(PLAYLIST_ARTWORK_RESIDENT_BUDGET - committedBytes - playlistArtworkInflightBudget(), graceCapBytes)))
    let reservedWarmBytes = residents.reduce((sum, resident) => sum + (reservedWarmIds.has(resident.id) ? resident.bytes : 0), 0)
    const optionalLimit = detailArtworkWindow ? 180 : Infinity
    let admittedOptional = 0
    const budgetedIds = artworkDesiredIds.filter((id) => {
      if (requiredIds.has(id)) return true
      if (admittedOptional >= optionalLimit) return false
      const current = playlistTrackVisualsRef.current[id]?.coverThumbnail
      const reservedBytes = reservedWarmIds.has(id) && current ? playlistImageBytes(current) : 0
      const edge = targetEdgeFor(id)
      const currentBytes = current ? playlistImageBytes(current) : 0
      const bytes = current && reusableRow(id, edge, current.src) ? currentBytes : Math.max(playlistArtworkBytes(edge), currentBytes)
      if (committedBytes + reservedWarmBytes + bytes - reservedBytes + playlistArtworkInflightBudget() > PLAYLIST_ARTWORK_RESIDENT_BUDGET) return false
      reservedWarmBytes -= reservedBytes
      committedBytes += bytes
      admittedOptional += 1
      return true
    })
    const desiredIds = new Set(budgetedIds)
    const warmIds = playlistArtworkGrace.retain(residents, desiredIds,
      Math.max(0, Math.min(PLAYLIST_ARTWORK_RESIDENT_BUDGET - committedBytes - playlistArtworkInflightBudget(), graceCapBytes)))
    const residentIds = new Set([...desiredIds, ...warmIds])
    // The hero tier participates in the key: a viewport change moves only the tier, and without
    // it here the early return below would skip the recompute entirely.
    const heroKey = heroEdge === undefined ? '' : JSON.stringify([heroEdge, heroDescriptor?.id, heroSourcePath, heroRevision])
    // Compare ordered snapshots instead of joining every Windows path into
    // a large string. Each accepted window also owns its async continuation.
    const previous = playlistVisualWindowKeyRef.current
    const epoch = playlistScopeEpochRef.current
    const visible = [...visibleIds], held = [...heldIds], warm = [...warmIds]
    if (previous && previous.epoch === epoch && previous.scope === scope
      && previous.keepPersistentArtwork === keepPersistentArtwork && previous.scrollingFast === scrollingFast
      && previous.heroKey === heroKey && sameSongOrder(previous.visible, visible)
      && sameSongOrder(previous.held, held) && sameSongOrder(previous.warm, warm)
      && sameSongOrder(previous.budgeted, budgetedIds)
      && budgetedIds.every((id, index) => previous.sources[index] === sourceFor(id))) return
    const windowKey = { epoch, scope, keepPersistentArtwork, scrollingFast, heroKey,
      visible, held, budgeted: budgetedIds, sources: budgetedIds.map(sourceFor), warm }
    playlistVisualWindowKeyRef.current = windowKey
    playlistHeroPendingStartRef.current = undefined
    // Hero withdrawal. `heroEdge === undefined` means the hero is not on screen
    // (panel left, went offscreen, or the tier collapsed to the row lane), and
    // that is the documented signal to release the high-tier image and fall back
    // to the row preview — the same moment the old code dropped the first track
    // back to 256.
    //
    // Leaving demand is also the documented retry trigger, so a hero identity
    // whose single recovery already settled loses that verdict here. Without it a
    // DOM failure would blacklist the identity for the whole session: resizing the
    // hero away and back would never re-read it, which is the permanent blacklist
    // the ledger design explicitly forbids.
    if (heroEdge === undefined) {
      clearPlaylistHero()
      playlistHeroSettledRef.current.clear()
    }
    const generation = playlistVisualGenerationRef.current
    playlistDesiredEdgeRef.current = new Map(budgetedIds.map((id) => [id, targetEdgeFor(id)]))
    playlistVisualDesiredIdsRef.current = desiredIds
    // A late isCurrent check prevents publication but leaves the superseded
    // request decoding. Stop only detached preloaders outside the new demand.
    // Free the identity for immediate reversal; finally still owns the counters.
    for (const [id, job] of playlistVisualHydrationActiveJobsRef.current) {
      if (!job.cancelPredecode || desiredIds.has(id)) continue
      playlistVisualHydrationActiveJobsRef.current.delete(id)
      job.cancelPredecode()
    }
    playlistVisualHydrationQueueRef.current = []
    const retained: Record<string, PlaylistTrackVisual> = Object.create(null)
    const evictedTrackIds: string[] = []
    for (const [trackId, visual] of entries) {
      const source = sourceFor(trackId)
      const sourceChanged = playlistVisualSourceRef.current.get(trackId) !== source
      const leftDemand = !residentIds.has(trackId)
      if (!leftDemand && !sourceChanged) {
        retained[trackId] = visual
        continue
      }
      evictedTrackIds.push(trackId)
      // Leaving demand is a documented retry trigger: the row is no longer on
      // screen, so the transient verdict from the spent epoch must not follow it
      // back in. A source change is an identity change and re-arms the same way.
      playlistVisualTransientRef.current.delete(trackId)
      playlistArtworkRecoveryRef.current?.rearm(trackId, JSON.stringify(['playlist', trackId, source]))
      if (visual.coverThumbnail) releasePlaylistCoverUrl(visual.coverThumbnail.src)
      for (const [src, pending] of playlistPendingReplacementRef.current) {
        if (pending.trackId !== trackId) continue
        if (pending.previous.coverThumbnail) releasePlaylistCoverUrl(pending.previous.coverThumbnail.src)
        for (const older of pending.olderVisuals) {
          if (older.visual.coverThumbnail) releasePlaylistCoverUrl(older.visual.coverThumbnail.src)
        }
        playlistPendingReplacementRef.current.delete(src)
        syncPlaylistReplacementObserverRef.current()
      }
      playlistVisualEdgeRef.current.delete(trackId)
      playlistVisualSourceRef.current.delete(trackId)
    }
    const nextVisuals = evictedTrackIds.length === 0
      ? currentVisuals
      : retained
    playlistTrackVisualsRef.current = nextVisuals
    if (nextVisuals !== currentVisuals) publishPlaylistVisuals(nextVisuals, evictedTrackIds)

    const backendWindowGeneration = ensurePlaylistCoverSession()
    if (!playlist || desiredIds.size === 0) {
      void backendWindowGeneration.catch(() => undefined)
      return
    }
    const playlistEpoch = playlistScopeEpochRef.current
    // The hero's own read. Same session, same scheduler, own slot: the tier it
    // asks for never appears in a row job above, and its publication never lands
    // in `playlistTrackVisualsRef`.
    const heroWanted = Boolean(heroEdge !== undefined
      && playlist
      && heroDescriptor
      && heroSourcePath
      // A hero identity whose one automatic recovery is spent must not be
      // re-admitted by the next demand pass; only a new identity re-arms it.
      && playlistHeroSettledRef.current.get(heroSlotId(heroDescriptor.id)) !== heroDisplayIdentity({
        scope, trackId: heroDescriptor.id, sourcePath: heroSourcePath, artworkRevision: heroRevision,
      })
      && (!playlistHeroVisualRef.current?.coverThumbnail
        || playlistHeroEdgeRef.current !== heroEdge
        || playlistHeroSourceRef.current?.scope !== scope
        || playlistHeroSourceRef.current?.trackId !== heroDescriptor.id
        || playlistHeroSourceRef.current?.sourcePath !== heroSourcePath
        || playlistHeroSourceRef.current?.artworkRevision !== heroRevision))
    void backendWindowGeneration.then((backendGeneration) => {
      if (
        playlistVisualGenerationRef.current !== generation
        || playlistScopeEpochRef.current !== playlistEpoch
        || playlistScopeRef.current !== scope
        || playlistVisualWindowKeyRef.current !== windowKey
      ) return
      playlistCoverBackendGenerationRef.current = backendGeneration
      const jobs: PlaylistVisualHydrationJob[] = []
      for (const trackId of budgetedIds) {
        const descriptor = descriptorsById.get(trackId)
        if (!descriptor) continue
        if (heldOnly(trackId) && !playlistTrackVisualsRef.current[trackId]) continue
        const activeJob = playlistVisualHydrationActiveJobsRef.current.get(descriptor.id)
        if (
          !descriptor.available
          || !desiredIds.has(descriptor.id)
          || playlistVisualFailedRef.current.get(descriptor.id) === artworkSourcePath(descriptor)
          // A spent epoch settles as a transient failure. It must not be re-admitted
          // by every demand pass while the row stays in the viewport; only the
          // documented retry triggers (identity change, re-entry, owner lifecycle)
          // clear this.
          || playlistVisualTransientRef.current.get(descriptor.id) === artworkSourcePath(descriptor)
          || playlistVisualRetryTimersRef.current.has(descriptor.id)
          // Exact match, not "at least": a measured tier must match the layout, so a hero
          // at 1536 with a 1024 target is OUT of date and its replacement must publish.
          // (This is the publish-site twin of the dispatch-site rule.)
          || (playlistTrackVisualsRef.current[descriptor.id]
            && !playlistVisualStaleIdsRef.current.has(descriptor.id)
            && playlistVisualEdgeRef.current.get(descriptor.id) === targetEdgeFor(descriptor.id))
          || (activeJob?.generation === generation
            && activeJob.normalizedSourcePath === artworkSourcePath(descriptor))
        ) continue
        const normalizedSourcePath = artworkSourcePath(descriptor)
        jobs.push({
          clientId: playlistCoverClientIdRef.current!,
          generation,
          backendGeneration,
          playlistEpoch,
          scope,
          trackId: descriptor.id,
          sourcePath: descriptor.sourcePath,
          normalizedSourcePath,
          maxEdge: targetEdgeFor(descriptor.id),
          attempt: 0,
          optional: !requiredIds.has(descriptor.id),
        })
      }
      playlistVisualHydrationQueueRef.current = jobs
      if (heroWanted && heroDescriptor && heroSourcePath && heroEdge !== undefined) {
        const activeHero = playlistHeroActiveJobRef.current
        if (activeHero?.generation === generation
          && activeHero.playlistEpoch === playlistEpoch
          && activeHero.scope === scope
          && activeHero.trackId === heroDescriptor.id
          && activeHero.normalizedSourcePath === heroSourcePath
          && activeHero.artworkRevision === heroRevision
          && activeHero.maxEdge === heroEdge) {
          pumpPlaylistVisualHydration()
          return
        }
        playlistHeroPendingStartRef.current = () => {
          const retained = playlistHeroVisualRef.current?.coverThumbnail
          const retainedBytes = retained ? playlistImageBytes(retained) : 0
          // The pump admits only one read or retiring replacement at a time.
          // Bound the overlap using the actual retained image plus one read's
          // temporary allowance, without taking capacity from warm list rows.
          if (retainedBytes + playlistHeroReadBytes(heroEdge) > 2 * playlistHeroReadBytes(HERO_MAX_EDGE)) return
          startPlaylistHeroJob({
            generation,
            playlistEpoch,
            backendGeneration,
            scope,
            trackId: heroDescriptor.id,
            sourcePath: heroDescriptor.sourcePath,
            normalizedSourcePath: heroSourcePath,
            artworkRevision: heroRevision,
            maxEdge: heroEdge,
          })
        }
      }
      pumpPlaylistVisualHydration()
    }).catch(() => {
      if (playlistScopeEpochRef.current !== playlistEpoch || playlistCoverSessionFailuresRef.current >= 2) return
      playlistCoverSessionFailuresRef.current += 1
      playlistCoverSessionRetryTimerRef.current = setTimeout(() => {
        playlistCoverSessionRetryTimerRef.current = null
        if (playlistScopeEpochRef.current !== playlistEpoch) return
        playlistVisualWindowKeyRef.current = null
        refreshPlaylistVisualDemandRef.current()
      }, 500 * playlistCoverSessionFailuresRef.current)
    })
  }, [pumpPlaylistVisualHydration, ensurePlaylistCoverSession, playlistArtworkGrace, publishPlaylistVisuals, flushPendingPlaylistVisualUpdates, startPlaylistHeroJob, clearPlaylistHero])

  useEffect(() => {
    refreshPlaylistVisualDemandRef.current = () => setVisiblePlaylistTrackIds(
      visiblePlaylistTrackIdsRef.current,
      keepPersistentPlaylistArtworkRef.current,
      showPlaylistArtworkRef.current,
      playlistArtworkDemandRef.current,
    )
  }, [setVisiblePlaylistTrackIds, publishPlaylistVisuals])

  useEffect(() => {
    if (libraryVisibleRef.current === libraryVisible) return
    libraryVisibleRef.current = libraryVisible
    playlistVisualWindowKeyRef.current = null
    refreshPlaylistVisualDemandRef.current()
  }, [libraryVisible])

  useEffect(() => {
    if (!sourceArtworkAllowed) {
      if (playlistOptionalIdleRef.current !== null) cancelOptionalArtworkIdle(playlistOptionalIdleRef.current)
      playlistOptionalIdleRef.current = null
      playlistOptionalIdleReadyRef.current = false
    }
    playlistVisualWindowKeyRef.current = null
    refreshPlaylistVisualDemandRef.current()
  }, [sourceArtworkAllowed])

  useEffect(() => {
    /**
     * Retire a superseded URL once every consumer has loaded its replacement.
     *
     * Parameterized over the pending map because both lanes obey the same rule:
     * a row replacement and a hero replacement are only released when nothing is
     * still painting the older image. One implementation, so the rule cannot
     * drift between the two lanes.
     */
    const retireLoadedReplacement = (src: string, pendingMap: Map<string, CoverReplacementPending>) => {
      const pending = pendingMap.get(src)
      if (!pending) return
      const consumers = [...document.querySelectorAll<HTMLImageElement>('img')]
        .filter((image) => image.src === src)
      if (consumers.length === 0 || consumers.some((image) => !image.complete || image.naturalWidth === 0)) return
      const oldUrls = [pending.previous.coverThumbnail?.src, ...pending.olderVisuals.map((older) => older.visual.coverThumbnail?.src)]
        .filter((url): url is string => Boolean(url) && url !== src)
      if ([...document.querySelectorAll<HTMLImageElement>('img')].some((image) => oldUrls.includes(image.src))) return
      pendingMap.delete(src)
      if (pending.previous.coverThumbnail?.src !== src && pending.previous.coverThumbnail) releasePlaylistCoverUrl(pending.previous.coverThumbnail.src)
      for (const older of pending.olderVisuals) {
        if (older.visual.coverThumbnail) releasePlaylistCoverUrl(older.visual.coverThumbnail.src)
      }
      if (pendingMap === playlistHeroPendingReplacementRef.current && playlistHeroPendingStartRef.current) {
        pumpPlaylistVisualHydration()
      }
      syncPlaylistReplacementObserverRef.current()
    }
    const onImageLoad = (event: Event) => {
      const detail = coverImageEventDetail(event)
      if (!detail || typeof detail.url !== 'string') return
      // A token-bearing load confirms one publication: record it on the epoch so a
      // later failure of that same snapshot can still use the single recovery, but
      // never forget the epoch. A DOM load is evidence about this moment only; the
      // managed JPEG can still be evicted and the element can still fail later.
      if (detail.token) playlistArtworkRecoveryRef.current?.loaded(detail.token.key)
      retireLoadedReplacement(detail.url, playlistPendingReplacementRef.current)
      retireLoadedReplacement(detail.url, playlistHeroPendingReplacementRef.current)
    }
    let observerActive = false
    const observer = new MutationObserver(() => {
      for (const src of playlistPendingReplacementRef.current.keys()) {
        retireLoadedReplacement(src, playlistPendingReplacementRef.current)
      }
      for (const src of playlistHeroPendingReplacementRef.current.keys()) {
        retireLoadedReplacement(src, playlistHeroPendingReplacementRef.current)
      }
      syncObserver()
    })
    const syncObserver = () => {
      const needed = playlistPendingReplacementRef.current.size > 0
        || playlistHeroPendingReplacementRef.current.size > 0
      if (needed && !observerActive) {
        observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['src'] })
        observerActive = true
      } else if (!needed && observerActive) {
        observer.disconnect()
        observerActive = false
      }
    }
    syncPlaylistReplacementObserverRef.current = syncObserver
    syncObserver()
    /** Full identity of one track's published playlist artwork. */
    const visualIdentity = (trackId: string) => JSON.stringify(['playlist', trackId,
      normalizeAudioSourcePath(folderPlaylistRef.current?.tracks.find((track) => track.id === trackId)?.sourcePath ?? '')])
    /**
     * Queue the one forced pixel read for a track whose published image the DOM
     * rejected.
     *
     * This is the recovery the contract requires, and it is deliberately not "clear
     * the visual and re-run the demand pass": that pass asks for the normal lane,
     * which starts with the asset path helper and would simply re-request the URL
     * that already failed. The job below carries `forcePixels`, so the hydration
     * lane reads pixels directly at the edge that failed.
     */
    const queueForcedPixels = (trackId: string, edge: PlaylistArtworkEdge) => {
      const descriptor = folderPlaylistRef.current?.tracks.find((track) => track.id === trackId)
      if (!descriptor?.available) return
      const playlistEpoch = playlistScopeEpochRef.current
      const scope = playlistScopeRef.current ?? ''
      playlistForcedRecoveryQueueRef.current.push({
        clientId: playlistCoverClientIdRef.current!,
        generation: playlistVisualGenerationRef.current,
        backendGeneration: playlistCoverBackendGenerationRef.current,
        playlistEpoch,
        scope,
        trackId,
        sourcePath: descriptor.sourcePath,
        normalizedSourcePath: normalizeAudioSourcePath(descriptor.sourcePath),
        maxEdge: edge,
        attempt: 0,
        optional: false,
        forcePixels: true,
      })
      pumpPlaylistVisualHydration()
    }
    const onImageError = (event: Event) => {
      const detail = coverImageEventDetail(event)
      if (!detail || typeof detail.url !== 'string') return
      const { url: src, token } = detail
      // An upgrade replacement rolls back to the image the DOM already confirmed.
      // That is a restore, not a recovery, so it does not consume an epoch.
      const pending = playlistPendingReplacementRef.current.get(src)
      if (pending) {
        const current = playlistTrackVisualsRef.current[pending.trackId]
        if (current?.coverThumbnail?.src !== src) return
        if (token && !isCurrentCoverReport({
          presentation: current.presentation,
          identity: visualIdentity(pending.trackId),
          sessionGeneration: playlistArtworkSessionRef.current,
        }, { token, actualUrl: detail.actualUrl, outcome: 'failed' })) return
        playlistPendingReplacementRef.current.delete(src)
        const restored = { ...playlistTrackVisualsRef.current, [pending.trackId]: pending.previous }
        playlistTrackVisualsRef.current = restored
        playlistVisualEdgeRef.current.set(pending.trackId, pending.edge)
        publishPlaylistVisuals(restored, [pending.trackId])
        const [nextFallback, ...remainingFallbacks] = pending.olderVisuals
        if (pending.previous.coverThumbnail && nextFallback?.visual.coverThumbnail) {
          playlistPendingReplacementRef.current.set(pending.previous.coverThumbnail.src, {
            trackId: pending.trackId,
            previous: nextFallback.visual,
            edge: nextFallback.edge,
            olderVisuals: remainingFallbacks,
          })
        }
        releasePlaylistCoverUrl(src)
        syncPlaylistReplacementObserverRef.current()
        return
      }
      // A tokenless report cannot be attributed to a publication. Emitting one is
      // still allowed by the component contract for legacy consumers, but it must
      // never drive recovery state here: matching by URL alone is what let a stale
      // element's late error evict a healthy replacement.
      if (!token) return
      if (token.sessionGeneration !== playlistArtworkSessionRef.current) return
      // A hero report and a row report must never be attributed to each other.
      // The hero owns a slot id that is not a track id, so this branch is a
      // structural separation, not a heuristic (plan R9): a hero element failing
      // must not consume a ROW's single recovery epoch.
      if (isHeroSlotId(token.key)) {
        const hero = playlistHeroVisualRef.current
        const heroSource = playlistHeroSourceRef.current
        if (!hero?.coverThumbnail || !heroSource) return
        if (token.key !== hero.id) return
        if (!isCurrentCoverReport({
          presentation: hero.presentation,
          identity: heroDisplayIdentity(heroSource),
          sessionGeneration: playlistArtworkSessionRef.current,
        }, { token, actualUrl: detail.actualUrl, outcome: 'failed' })) return
        // The hero read already spent its one fallback inside the attempt chain
        // (path lane → one ≤512 pixel read). A DOM failure of the published hero
        // therefore ends this identity's epoch: settle it, drop the publication so
        // the hero renders the row preview, and never leave a broken element.
        const heroRecovery = playlistArtworkRecoveryRef.current!
        heroRecovery.claim(hero.id, token.identity, token.publishGeneration, src)
        heroRecovery.settle(hero.id)
        playlistHeroSettledRef.current.set(hero.id, heroDisplayIdentity(heroSource))
        releasePlaylistCoverUrl(src)
        clearPlaylistHero()
        return
      }
      const trackId = token.key
      const visual = playlistTrackVisualsRef.current[trackId]
      if (!visual?.coverThumbnail) return
      // Full currentness: owner session, key, complete identity (revision-bearing
      // source), publish generation, published URL and the element's resolved URL.
      // An event for an older publication, another owner's key or a src the element
      // already changed away from is ignored: no eviction, no strike, no IPC.
      if (!isCurrentCoverReport({
        presentation: visual.presentation,
        identity: visualIdentity(trackId),
        sessionGeneration: playlistArtworkSessionRef.current,
      }, { token, actualUrl: detail.actualUrl, outcome: 'failed' })) return
      if (!playlistVisualDesiredIdsRef.current.has(trackId)) return
      const recovery = playlistArtworkRecoveryRef.current!
      const claim = recovery.claim(trackId, token.identity, token.publishGeneration, src)
      if (claim === 'spent') {
        // This epoch's single recovery is gone. Terminate it as a transient failure:
        // the placeholder is the final state for this epoch, never a broken element
        // and never another automatic request, even if the row stays in the viewport.
        recovery.settle(trackId)
        playlistVisualTransientRef.current.set(trackId, token.identity)
        const next = { ...playlistTrackVisualsRef.current }
        delete next[trackId]
        playlistTrackVisualsRef.current = next
        playlistVisualEdgeRef.current.delete(trackId)
        playlistVisualSourceRef.current.delete(trackId)
        publishPlaylistVisuals(next, [trackId])
        releasePlaylistCoverUrl(src)
        syncPlaylistReplacementObserverRef.current()
        return
      }
      // Admit the forced read at the edge the failing image was published for.
      // A 512 hero failure stays 512; a list card stays 256. Recovery never
      // "upgrades" or "downgrades" the request behind the user's back.
      const failedEdge = playlistVisualEdgeRef.current.get(trackId) ?? 256
      const edge: PlaylistArtworkEdge = failedEdge <= 256 ? 256 : failedEdge
      if (edge <= 256) {
        const activePlaylist = folderPlaylistRef.current
        const desc = getFolderTrackMap(activePlaylist).get(trackId)
        if (activePlaylist && desc) {
          invalidateVerifiedTrackThumbnailPath(
            `${playlistScope(activePlaylist)}\u0000${normalizeAudioSourcePath(desc.sourcePath)}\u0000${playlistArtworkRevision(activePlaylist)}\u0000256`,
          )
        }
      }
      // The claim holds `queued`; it becomes `running` only when the job is admitted
      // inside the hydration pump, so a job dropped before admission does not burn
      // the epoch. Anything other than `spent` is a queued or in-flight epoch.
      playlistVisualTransientRef.current.delete(trackId)
      playlistVisualFailedRef.current.delete(trackId)
      // The failing URL must stop being the current visual before the replacement
      // arrives: leaving it mounted is the broken element this path exists to avoid.
      const next = { ...playlistTrackVisualsRef.current }
      delete next[trackId]
      playlistTrackVisualsRef.current = next
      playlistVisualEdgeRef.current.delete(trackId)
      playlistVisualSourceRef.current.delete(trackId)
      publishPlaylistVisuals(next, [trackId])
      releasePlaylistCoverUrl(src)
      queueForcedPixels(trackId, edge)
    }
    window.addEventListener('spmusic:playlist-cover-image-load', onImageLoad)
    window.addEventListener('spmusic:playlist-cover-image-error', onImageError)
    return () => {
      syncPlaylistReplacementObserverRef.current = () => {}
      observerActive = false
      observer.disconnect()
      window.removeEventListener('spmusic:playlist-cover-image-load', onImageLoad)
      window.removeEventListener('spmusic:playlist-cover-image-error', onImageError)
    }
  }, [pumpPlaylistVisualHydration, publishPlaylistVisuals, clearPlaylistHero])

  useEffect(() => {
    if (
      visiblePlaylistTrackIdsRef.current.length === 0
      && !keepPersistentPlaylistArtworkRef.current
    ) return
    setVisiblePlaylistTrackIds(
      visiblePlaylistTrackIdsRef.current,
      keepPersistentPlaylistArtworkRef.current,
      showPlaylistArtworkRef.current,
      playlistArtworkDemandRef.current,
    )
  }, [setVisiblePlaylistTrackIds, track?.id])

  useEffect(() => {
    if (!folderPlaylist) return
    setVisiblePlaylistTrackIds(
      visiblePlaylistTrackIdsRef.current,
      true,
      showPlaylistArtworkRef.current,
      playlistArtworkDemandRef.current,
    )
  }, [folderPlaylist, setVisiblePlaylistTrackIds])

  const applyCurrentStreamAuthor = useCallback((snapshot: StreamAuthorSnapshot) => {
    const { identity, artist, albumArtist } = snapshot
    const currentAudioTrack = audioTrackRef.current
    const currentPresentation = presentationTrackRef.current
    const state = latestAudioStateRef.current
    if (
      pendingSelectionRef.current !== null
      || streamDetailsIdentityRef.current !== identity
      || state?.generation !== identity.generation
      || state.currentTrackId !== identity.trackId
      || !currentAudioTrack
      || !isStreamSource(currentAudioTrack)
      || currentAudioTrack.id !== identity.trackId
      || currentAudioTrack.sourcePath !== identity.sourcePath
      || currentPresentation?.id !== identity.trackId
      || currentPresentation.stream?.url !== identity.sourcePath
      || currentPresentation.sourcePath !== identity.sourcePath
    ) return
    if (currentAudioTrack.metadata.artist === artist
      && currentAudioTrack.metadata.albumArtist === albumArtist) return
    const nextAudioTrack = {
      ...currentAudioTrack,
      metadata: { ...currentAudioTrack.metadata, artist, albumArtist },
    }
    audioTrackRef.current = nextAudioTrack
    setAudioTrack(nextAudioTrack)
    const nextPresentation = { ...currentPresentation, artist: audioTrackToTrack(nextAudioTrack).artist }
    presentationTrackRef.current = nextPresentation
    setPresentationTrack(nextPresentation)
  }, [])

  const settleSelectionFailure = useCallback((requestId: number, error: AudioCommandError) => {
    if (!selectionIsCurrent(requestId)) return
    const pending = pendingSelectionRef.current
    if (stagedTrackDetailsRef.current?.requestId === requestId) {
      stagedTrackDetailsRef.current = null
    }
    pendingSelectionRef.current = null
    setAutomaticContinuationVisual(false)
    setSelectionVisualIntent((current) => current?.requestId === requestId ? null : current)
    audioSelectionInProgressRef.current = false
    setSelectionPending(false)
    commitDetailsPending(false)
    if (
      !pending?.replacementStarted
      && pending?.previousPresentationTrack
      && latestAudioStateRef.current?.currentTrackId === pending.previousPresentationTrack.id
    ) {
      logicalCursorTrackIdRef.current = pending.previousPresentationTrack.id
      desiredAudioTrackIdRef.current = pending.previousPresentationTrack.id
      presentationTrackRef.current = pending.previousPresentationTrack
      presentationArtworkRef.current = pending.previousArtwork
      if (pending.previousAudioTrack?.id === pending.previousPresentationTrack.id) {
        audioTrackRef.current = pending.previousAudioTrack
        setAudioTrack(pending.previousAudioTrack)
      }
      setPresentationTrack(pending.previousPresentationTrack)
      setPresentationArtwork(pending.previousArtwork)
      setContentState('track')
      const restoreStreamAuthor = () => {
        const snapshot = deferredStreamAuthorRef.current
        deferredStreamAuthorRef.current = null
        if (snapshot) applyCurrentStreamAuthor(snapshot)
      }
      if (pending.previousDetailsPending && pending.previousSourcePath) {
        const restoredTrackId = pending.previousPresentationTrack.id
        const restoredSourcePath = pending.previousSourcePath
        const restoreEpoch = playlistScopeEpochRef.current
        const restoreIsCurrent = () => (
          selectionRequestIdRef.current === requestId
          && pendingSelectionRef.current === null
          && playlistScopeEpochRef.current === restoreEpoch
          && latestAudioStateRef.current?.currentTrackId === restoredTrackId
        )
        const settleRestoredTrackFallback = () => {
          if (!restoreIsCurrent()) return
          const fallbackTrack: Track = {
            ...pending.previousPresentationTrack!,
            coverImage: undefined,
            coverImageFallback: undefined,
          }
          commitPresentationArtwork(fallbackTrack)
          commitDetailsPending(false)
          restoreStreamAuthor()
        }
        const commitRestoredTrack = (restoredAudioTrack: AudioTrackRef) => {
          if (!restoreIsCurrent()) return
          if (restoredAudioTrack.id !== restoredTrackId || restoredAudioTrack.sourcePath !== restoredSourcePath) {
            settleRestoredTrackFallback()
            return
          }
          const restoredDuration = latestAudioStateRef.current?.durationMs ?? restoredAudioTrack.durationMs
          audioTrackRef.current = restoredAudioTrack
          setAudioTrack(restoredAudioTrack)
          hydratedCacheSet(hydratedAudioTrackCacheRef.current, restoredSourcePath, restoredAudioTrack)
          commitPresentationTrack(restoredAudioTrack, restoredDuration)
          commitDetailsPending(false)
          restoreStreamAuthor()
        }

        commitDetailsPending(true)
        const cachedTrack = hydratedCacheGet(hydratedAudioTrackCacheRef.current, restoredSourcePath)
        if (cachedTrack) commitRestoredTrack(cachedTrack)
        else {
          void requestHydratedAudioTrack(restoredSourcePath, restoreEpoch)
            .then(commitRestoredTrack)
            .catch(settleRestoredTrackFallback)
        }
      } else {
        commitDetailsPending(false)
        restoreStreamAuthor()
      }
    } else {
      logicalCursorTrackIdRef.current = latestAudioStateRef.current?.currentTrackId ?? null
      desiredAudioTrackIdRef.current = latestAudioStateRef.current?.currentTrackId ?? null
      clearPresentationTrack(error.code === 'USER_CANCELLED' ? 'empty' : 'error')
    }
    if (error.code !== 'SUPERSEDED') commitAudioError(error)
    if (error.code !== 'SUPERSEDED' && error.code !== 'USER_CANCELLED') toast.error(error.message)
  }, [
    applyCurrentStreamAuthor,
    clearPresentationTrack,
    commitAudioError,
    commitDetailsPending,
    commitPresentationArtwork,
    commitPresentationTrack,
    requestHydratedAudioTrack,
    selectionIsCurrent,
  ])

  const applyTrackDetails = useCallback((details: AudioTrackDetailsChanged) => {
    const trackId = details.kind === 'ready' ? details.track.id : details.trackId
    const pendingSelection = pendingSelectionRef.current
    if (!pendingSelection || pendingSelection.requestId !== details.requestId) {
      // Live programme metadata can arrive after the initial selection has
      // settled. During a replacement, retain only its last author snapshot so
      // a failed selection can restore the still-playing session accurately.
      const identity = streamDetailsIdentityRef.current
      const state = latestAudioStateRef.current
      if (
        details.kind !== 'ready'
        || !isStreamSource(details.track)
        || !identity
        || details.requestId !== identity.requestId
        || details.generation !== identity.generation
        || trackId !== identity.trackId
        || details.track.sourcePath !== identity.sourcePath
        || state?.generation !== identity.generation
        || state.currentTrackId !== identity.trackId
      ) return
      const snapshot: StreamAuthorSnapshot = {
        identity,
        artist: nonEmptyText(details.track.metadata.artist) ?? null,
        albumArtist: nonEmptyText(details.track.metadata.albumArtist) ?? null,
      }
      if (pendingSelection) {
        const previousAudio = pendingSelection.previousAudioTrack
        const previousPresentation = pendingSelection.previousPresentationTrack
        if (
          previousAudio && isStreamSource(previousAudio)
          && previousAudio.id === identity.trackId
          && previousAudio.sourcePath === identity.sourcePath
          && previousPresentation?.id === identity.trackId
          && previousPresentation.sourcePath === identity.sourcePath
          && previousPresentation.stream?.url === identity.sourcePath
        ) deferredStreamAuthorRef.current = snapshot
      } else applyCurrentStreamAuthor(snapshot)
      return
    }
    if (!selectionTransactionIsCurrent(details.requestId, details.generation, trackId)) return

    pendingSelection.detailsSettled = true
    commitDetailsPending(false)
    if (details.kind === 'ready') {
      const stationName = isStreamSource(details.track) ? nonEmptyText(details.track.stationName) : undefined
      if (stationName) observedStationNamesRef.current.set(details.track.sourcePath, stationName)
      details = { ...details, track: namedStreamTrack(details.track) }
      deferredStreamAuthorRef.current = null
      streamDetailsIdentityRef.current = isStreamSource(details.track) ? {
        requestId: details.requestId,
        generation: details.generation,
        trackId: details.track.id,
        sourcePath: details.track.sourcePath,
      } : null
      const currentDuration = latestAudioStateRef.current?.currentTrackId === details.track.id
        ? latestAudioStateRef.current.durationMs
        : details.track.durationMs
      audioTrackRef.current = details.track
      setAudioTrack(details.track)
      if (
        pendingSelection.targetScope !== null
        && pendingSelection.targetScope === playlistScopeRef.current
      ) {
        hydratedCacheSet(hydratedAudioTrackCacheRef.current, details.track.sourcePath, details.track)
      } else {
        stagedTrackDetailsRef.current = {
          requestId: details.requestId,
          track: details.track,
        }
      }
      commitPresentationTrack(details.track, currentDuration)
      if (stationName) {
        if (streamPlaylistRef.current) commitStreams(streamPlaylistRef.current)
        const readyKey = `${details.requestId}:${details.generation}:${details.track.id}`
        if (lastStationReadyRef.current !== readyKey) {
          lastStationReadyRef.current = readyKey
          refreshStationInformation()
        }
      }
    } else {
      const currentTrack = presentationTrackRef.current
      if (currentTrack) {
        commitPresentationArtwork(currentTrack)
      }
      setContentState('track')
      toast.error(`歌曲详情加载失败：${details.error.message}`)
    }
    if (pendingSelection.commandConfirmed) pendingSelectionRef.current = null
  }, [
    applyCurrentStreamAuthor,
    commitDetailsPending,
    commitPresentationArtwork,
    commitPresentationTrack,
    selectionTransactionIsCurrent,
    namedStreamTrack,
    commitStreams,
    refreshStationInformation,
  ])

  const ensureTrackDetailsListener = useCallback(() => {
    if (trackDetailsUnlistenRef.current) return Promise.resolve()
    const existingPromise = trackDetailsListenerPromiseRef.current
    if (existingPromise) return existingPromise

    const listenerEpoch = trackDetailsListenerEpochRef.current
    const listenerPromise = listenAudioTrackDetailsChanged((details) => {
      trackDetailsHandlerRef.current(details)
    }).then((unlisten) => {
      if (
        !trackDetailsListenerActiveRef.current
        || trackDetailsListenerEpochRef.current !== listenerEpoch
      ) {
        unlisten()
        throw new Error('Audio track details listener was disposed during registration')
      }
      trackDetailsUnlistenRef.current = unlisten
    }).catch((error: unknown) => {
      if (trackDetailsListenerPromiseRef.current === listenerPromise) {
        trackDetailsListenerPromiseRef.current = null
      }
      throw error
    })
    trackDetailsListenerPromiseRef.current = listenerPromise
    return listenerPromise
  }, [])

  const prefetchAdjacentPlaylistTracks = useCallback((trackId: string) => {
    const playlist = folderPlaylistRef.current
    const originIndex = playbackTrackIndex(trackId)
    if (!playlist?.tracks.length || originIndex === undefined) {
      artworkPrefetchGenerationRef.current += 1
      artworkPrefetchKeyRef.current = null
      setArtworkPrefetchCandidates([])
      return
    }
    const playlistEpoch = playlistScopeEpochRef.current
    const scope = playlistScope(playlist)
    const descriptors: Array<{
      direction: Direction
      distance: 1 | 2 | 3
      trackId: string
      sourcePath: string
    }> = []
    const seenTrackIds = new Set([trackId])
    const categoryCtx = categoryPlaybackContextRef.current
    const globalFlatSession = getGlobalFlatShuffleSession(playlist, categoryCtx, trackId)
    const pageSession = globalFlatSession ? null : getPageShuffleSession(playlist, trackId)
    const prime = artworkPrimeDirectionRef.current || 1
    const orderedDirections: readonly Direction[] = prime < 0 ? [-1, 1] : [1, -1]
    // Keep the four-cover budget. The reverse neighbour stays immediately
    // available, while a burst in the primed direction gets one more cycle
    // to hydrate and decode each cover before it reaches the pointer.
    const lookahead = [1, 2, 3] as const
    if (globalFlatSession) {
      const currentPos = shufflePosition(globalFlatSession.entries, trackId)
      if (currentPos >= 0) {
        const blocked = { [-1]: false, [1]: false }
        for (const distance of lookahead) {
          for (const direction of orderedDirections) {
            if (distance > 1 && direction !== prime) continue
            if (blocked[direction]) continue
            const entry = globalFlatSession.entries[currentPos + direction * distance]
            if (!entry || seenTrackIds.has(entry.trackId)) {
              blocked[direction] = true
              continue
            }
            const index = queueTrackIndexRef.current.get(entry.trackId)
            const local = index === undefined ? undefined : playlist.tracks[index]
            if (local?.id === entry.trackId && !local.available) {
              blocked[direction] = true
              continue
            }
            seenTrackIds.add(entry.trackId)
            if (!isStreamSource({ sourcePath: entry.sourcePath })) {
              descriptors.push({ direction, distance, trackId: entry.trackId, sourcePath: entry.sourcePath })
            }
          }
        }
      }
    } else {
      const cursors: Record<Direction, { index: number; trackId: string; done: boolean }> = {
        [-1]: { index: originIndex, trackId, done: false },
        [1]: { index: originIndex, trackId, done: false },
      }
      for (const distance of lookahead) {
        for (const direction of orderedDirections) {
          if (distance > 1 && direction !== prime) continue
          const cursor = cursors[direction]
          if (cursor.done) continue
          if (!pageSession && categoryCtx && categoryCtx.categories.length >= 2
            && atPlaylistBoundary(playlist, cursor.index, direction)) {
            cursor.done = true
            const adjacent = resolveAdjacentCategoryTarget(
              direction,
              [],
              repeatMode !== 'all-categories-until-stop',
              false,
            )
            if (adjacent && adjacent.targetTrack.available && !seenTrackIds.has(adjacent.targetTrack.id)) {
              seenTrackIds.add(adjacent.targetTrack.id)
              if (!isStreamSource(adjacent.targetTrack)) {
                descriptors.push({
                  direction,
                  distance,
                  trackId: adjacent.targetTrack.id,
                  sourcePath: adjacent.targetTrack.sourcePath,
                })
              }
            }
            continue
          }
          const resolved = resolveAvailablePlaylistTarget(
            playlist,
            queueTracks,
            cursor.index,
            cursor.trackId,
            direction,
            shuffleMode,
            pageSession,
            queueTrackIndexRef.current,
          )
          if (!resolved) {
            cursor.done = true
            if (pageSession) {
              const adjacent = resolveAdjacentCategoryTarget(
                direction,
                pageSession.order,
                repeatMode !== 'all-categories-until-stop',
                false,
              )
              if (adjacent && adjacent.targetTrack.available && !seenTrackIds.has(adjacent.targetTrack.id)) {
                seenTrackIds.add(adjacent.targetTrack.id)
                if (!isStreamSource(adjacent.targetTrack)) {
                  descriptors.push({
                    direction,
                    distance,
                    trackId: adjacent.targetTrack.id,
                    sourcePath: adjacent.targetTrack.sourcePath,
                  })
                }
              }
            }
            continue
          }
          if (seenTrackIds.has(resolved.track.id)) {
            cursor.done = true
            continue
          }
          seenTrackIds.add(resolved.track.id)
          if (!isStreamSource(resolved.track)) {
            descriptors.push({
              direction,
              distance,
              trackId: resolved.track.id,
              sourcePath: resolved.track.sourcePath,
            })
          }
          cursor.index = resolved.index
          cursor.trackId = resolved.track.id
        }
      }
    }

    const prefetchKey = `${playlistEpoch}:${scope}:${trackId}:${repeatMode}:${shuffleMode}:${descriptors.map((d) => `${d.direction}:${d.distance}:${d.trackId}`).join('|')}`
    if (artworkPrefetchKeyRef.current === prefetchKey) return
    artworkPrefetchKeyRef.current = prefetchKey
    const generation = artworkPrefetchGenerationRef.current + 1
    artworkPrefetchGenerationRef.current = generation
    if (!descriptors.length) {
      setArtworkPrefetchCandidates([])
      return
    }

    const resolvedByKey = new Map<string, WindowedArtworkPrefetchCandidate>()
    const descriptorKey = (descriptor: (typeof descriptors)[number]) => `${descriptor.direction}:${descriptor.distance}:${descriptor.trackId}`
    const isCurrent = () => (
      generation === artworkPrefetchGenerationRef.current
      && playlistScopeEpochRef.current === playlistEpoch
      && playlistScopeRef.current === scope
      && (logicalCursorTrackIdRef.current
        ?? presentationTrackRef.current?.id
        ?? latestAudioStateRef.current?.currentTrackId
        ?? audioTrackRef.current?.id) === trackId
    )
    const publishReady = () => {
      if (!isCurrent()) return
      const ready = [...resolvedByKey.values()]
      const currentPrime = artworkPrimeDirectionRef.current || 1
      ready.sort((left, right) => left.distance - right.distance
        || Number(right.direction === currentPrime) - Number(left.direction === currentPrime))
      setArtworkPrefetchCandidates(ready.slice(0, 4))
    }

    const uncachedDistance1: typeof descriptors = []
    const uncachedLookahead: typeof descriptors = []
    let hasCachedDistance1 = false
    for (const descriptor of descriptors) {
      const cached = hydratedCacheGet(hydratedAudioTrackCacheRef.current, descriptor.sourcePath)
      if (cached && cached.id === descriptor.trackId) {
        const presentationTrack = audioTrackToTrack(cached)
        resolvedByKey.set(descriptorKey(descriptor), {
          afterTrackId: trackId,
          direction: descriptor.direction,
          distance: descriptor.distance,
          track: presentationTrack,
          artwork: prefetchArtworkFromTrack(presentationTrack),
        })
        if (descriptor.distance === 1) hasCachedDistance1 = true
      } else if (descriptor.distance === 1) {
        uncachedDistance1.push(descriptor)
      } else {
        uncachedLookahead.push(descriptor)
      }
    }
    if (hasCachedDistance1 || (resolvedByKey.size > 0 && !uncachedDistance1.length && !uncachedLookahead.length)) {
      publishReady()
    }
    if (!uncachedDistance1.length && !uncachedLookahead.length) return

    const hydrateDescriptor = async (descriptor: (typeof descriptors)[number]) => {
      try {
        const hydratedTrack = await requestHydratedAudioTrack(descriptor.sourcePath, playlistEpoch)
        if (!isCurrent() || hydratedTrack.id !== descriptor.trackId) return
        const presentationTrack = audioTrackToTrack(hydratedTrack)
        resolvedByKey.set(descriptorKey(descriptor), {
          afterTrackId: trackId,
          direction: descriptor.direction,
          distance: descriptor.distance,
          track: presentationTrack,
          artwork: prefetchArtworkFromTrack(presentationTrack),
        })
        publishReady()
      } catch (error: unknown) {
        if (generation === artworkPrefetchGenerationRef.current) {
          console.debug(`${descriptor.direction < 0 ? 'Previous' : 'Next'}-track metadata prefetch failed`, error)
        }
      }
    }

    void (async () => {
      if (uncachedDistance1.length) await Promise.all(uncachedDistance1.map(hydrateDescriptor))
      if (!isCurrent() || !uncachedLookahead.length) return
      // A slow third track must not delay a newly resolved second track.
      await Promise.all(uncachedLookahead.map(hydrateDescriptor))
    })()
  }, [
    getGlobalFlatShuffleSession,
    getPageShuffleSession,
    playbackTrackIndex,
    queueTracks,
    repeatMode,
    requestHydratedAudioTrack,
    resolveAdjacentCategoryTarget,
    shuffleMode,
  ])

  const primeTrackArtwork = useCallback((direction: Direction) => {
    artworkPrimeDirectionRef.current = direction
    setArtworkPrefetchCandidates((current) => {
      if (current[0]?.direction === direction) return current
      const preferred = current.filter((candidate) => candidate.direction === direction)
      return preferred.length
        ? [...preferred, ...current.filter((candidate) => candidate.direction !== direction)].slice(0, 4)
        : current
    })
  }, [])

  const hydrateCurrentAudioTrack = useCallback((trackId: string) => {
    if (audioTrackRef.current?.id === trackId || audioTrackRequestTrackIdRef.current === trackId) return

    const requestId = audioTrackRequestIdRef.current + 1
    const requestEpoch = playlistScopeEpochRef.current
    audioTrackRequestIdRef.current = requestId
    audioTrackRequestTrackIdRef.current = trackId

    void getCurrentAudioTrack()
      .then((nextAudioTrack) => {
        const latestAudioState = latestAudioStateRef.current
        if (
          audioTrackRequestIdRef.current !== requestId
          || playlistScopeEpochRef.current !== requestEpoch
          || nextAudioTrack?.id !== trackId
          || latestAudioState?.currentTrackId !== trackId
        ) return

        audioTrackRef.current = nextAudioTrack
        setAudioTrack(nextAudioTrack)
        if (!pendingSelectionRef.current) {
          commitPresentationTrack(nextAudioTrack, latestAudioState.durationMs)
        }
      })
      .catch((error: unknown) => {
        if (audioTrackRequestIdRef.current === requestId) {
          commitAudioError(commandError(error))
          if (!pendingSelectionRef.current && latestAudioStateRef.current?.currentTrackId === trackId) {
            clearPresentationTrack('error')
          }
        }
      })
      .finally(() => {
        if (audioTrackRequestIdRef.current === requestId) audioTrackRequestTrackIdRef.current = null
      })
  }, [clearPresentationTrack, commitAudioError, commitPresentationTrack])

  const applyAudioState = useCallback((
    nextAudioState: AudioPlaybackState,
    settleTransportIntent = false,
    acceptSeekPosition = false,
    fromEvent = false,
  ) => {
    if (startupRestoreTimedOutRef.current) return
    const pendingSelection = pendingSelectionRef.current
    const activePlaybackTransition = activePlaybackTransitionRef.current
    const nextTransportTransition = nextAudioState.transportTransition ?? null
    if (fromEvent) {
      if (
        nextTransportTransition
        && activePlaybackTransition
        && nextTransportTransition.requestId !== activePlaybackTransition.requestId
      ) return
      if (
        !nextTransportTransition
        && activePlaybackTransition
        && nextAudioState.transportSettledRequestId !== activePlaybackTransition.requestId
      ) return
      if (pendingSelection?.usesLoadAndPlay) {
        const targetsPendingTrack = nextAudioState.currentTrackId === pendingSelection.targetTrackId
        const isNewerThanPrevious = pendingSelection.previousGeneration === null
          || (nextAudioState.generation !== null
            && nextAudioState.generation > pendingSelection.previousGeneration)
        if (pendingSelection.generation === null && !targetsPendingTrack) return
        if (
          nextAudioState.generation !== null
          && targetsPendingTrack
          && isNewerThanPrevious
          && pendingSelection.generation === null
        ) pendingSelection.generation = nextAudioState.generation
        if (nextAudioState.generation === null) return
        if (
          !isNewerThanPrevious
          || (pendingSelection.generation !== null
            && nextAudioState.generation !== pendingSelection.generation)
        ) return
      } else if (!pendingSelection) {
        const currentGeneration = latestAudioStateRef.current?.generation ?? null
        if (
          currentGeneration !== null
          && (nextAudioState.generation === null || nextAudioState.generation !== currentGeneration)
        ) return
      }
    }
    const pendingTargetTrackId = pendingSelection?.targetTrackId
    const isSelectionLoadingState = nextAudioState.phase === 'loading' && nextAudioState.currentTrackId === null
    const isSelectionTerminalState = nextAudioState.phase === 'error' && nextAudioState.currentTrackId === null
    const isPendingTargetState = pendingTargetTrackId !== null
      && nextAudioState.currentTrackId === pendingTargetTrackId
    const isConfirmedPresentationState = pendingTargetTrackId === null
      && nextAudioState.currentTrackId !== null
      && nextAudioState.currentTrackId === presentationTrackRef.current?.id
    if (
      pendingSelection
      && !isPendingTargetState
      && !isConfirmedPresentationState
      && !isSelectionLoadingState
      && !isSelectionTerminalState
    ) return
    if (
      pendingSelection
      && (isSelectionLoadingState || isSelectionTerminalState || isPendingTargetState)
    ) pendingSelection.replacementStarted = true

    const transportIntent = transportIntentRef.current
    const matchingPlaybackTransition = Boolean(
      activePlaybackTransition
      && nextTransportTransition?.requestId === activePlaybackTransition.requestId
      && nextTransportTransition.target === activePlaybackTransition.target,
    )
    const isConflictingTransportState = transportIntent !== null
      && (nextAudioState.phase === 'playing' || nextAudioState.phase === 'paused')
      && nextAudioState.phase !== transportIntent
    if (!settleTransportIntent && isConflictingTransportState && !matchingPlaybackTransition) return

    const playingTrack = audioTrackRef.current
    if (playingTrack && playingTrack.id === nextAudioState.currentTrackId && !isStreamSource(playingTrack)
      && nextAudioState.durationMs && !nextAudioState.transportTransition && ['playing','paused','ended'].includes(nextAudioState.phase)) {
      rememberTime(normalizeAudioSourcePath(playingTrack.sourcePath), nextAudioState.durationMs, nextAudioState.positionMs, nextAudioState.phase === 'ended')
    }
    const blocked = acceptSeekPosition || timelineInteractionRef.current === 'seeking' || Boolean(seekTargetGuardRef.current && seekTargetGuardRef.current.trackId === nextAudioState.currentTrackId && performance.now() < seekTargetGuardRef.current.expiresAt)
    scrobbleRef.current(nextAudioState, playingTrack, blocked)
    const threshold = Number(libraryPreferences()['媒体库/计入播放次数'] ?? 50)
    const stream = Boolean(playingTrack && isStreamSource(playingTrack))
    const qualified = recentTrackerRef.current.sample(nextAudioState, performance.now(), blocked,
      playingTrack?.id === nextAudioState.currentTrackId, stream, threshold, acceptSeekPosition)
    listeningHistory.observe(recentTrackerRef.current.round,
      !stream && playingTrack?.id === nextAudioState.currentTrackId ? playingTrack : null,
      recentTrackerRef.current.heardMs, qualified, threshold, nextAudioState.phase === 'playing')
    if (qualified) {
      const track = audioTrackRef.current
      if (track && track.id === nextAudioState.currentTrackId) {
        const sourcePath = normalizeAudioSourcePath(track.sourcePath)
        const lastPlayedAt = Date.now()
        // A confirmed state can arrive before the new playlist is activated.
        // The matching pending selection has already passed the generation checks above.
        const sort = pendingSelection && isPendingTargetState ? pendingSelection.allSongsSort
          : playbackQueueOrigin(folderPlaylistRef.current)?.allSongsSort
        if (sort !== 'last-played') {
          const next = [...recentlyPlayedRef.current.filter(item => item.sourcePath !== sourcePath), { sourcePath, lastPlayedAt }]
          recentlyPlayedRef.current = next
          try { writeRecentlyPlayed(next) } catch (error) { console.error('Failed to save recently played', error) }
          setRecentlyPlayed(next)
        }
        if (sort !== 'play-count') {
          const statistics = recordMostPlayed(mostPlayedRef.current, sourcePath, lastPlayedAt)
          mostPlayedRef.current = statistics
          setMostPlayed(statistics)
          try { writeMostPlayed(statistics) } catch (error) { console.error('Failed to save most played', error) }
        }
      }
    }
    const confirmedQueuePlayback = queueConfirmedPlaybackRef.current
    if (nextAudioState.phase === 'playing' && audioTrackRef.current?.id === nextAudioState.currentTrackId
      && (confirmedQueuePlayback?.phase !== 'playing' || confirmedQueuePlayback.currentTrackId !== nextAudioState.currentTrackId || confirmedQueuePlayback.generation !== nextAudioState.generation)) {
      const next = markLibraryQueuePlayed(libraryQueueRef.current, audioTrackRef.current.sourcePath)
      if (next !== libraryQueueRef.current) {
        libraryQueueRef.current = [...next]; setLibraryQueue([...next])
        try { writeLibraryQueue(next) } catch { toast.error('队列播放状态保存失败') }
      }
    }
    queueConfirmedPlaybackRef.current = nextAudioState
    const previousAudioState = latestAudioStateRef.current
    const previousTrackId = previousAudioState?.currentTrackId ?? null
    const previousPhase = previousAudioState?.phase
    const previousDurationMs = previousAudioState?.durationMs ?? null
    const nextTrackId = nextAudioState.currentTrackId
    const isSamePlaybackGeneration = previousAudioState?.generation === nextAudioState.generation
    if (previousTrackId !== nextTrackId) {
      seekRequestIdRef.current += 1
      audioStateRequestGenerationRef.current += 1
      timelineInteractionRef.current = 'following'
      setTimelineInteraction('following')
      seekTargetGuardRef.current = null
      activePlaybackTransitionRef.current = null
      playbackTransitionCommandRequestIdRef.current = null
      transportIntentRef.current = null
    }

    latestAudioStateRef.current = nextAudioState
    // Claim the icon in the same commit as the first ended state. Once the
    // selection starts, its visual intent carries this through native loading;
    // repeated ended events must not revoke the claim before that handoff.
    if (nextAudioState.phase !== 'ended') {
      setAutomaticContinuationVisual(false)
    } else if (previousPhase !== 'ended' || previousTrackId !== nextTrackId || !isSamePlaybackGeneration) {
      const playlist = folderPlaylistRef.current
      const currentIndex = nextTrackId ? playbackTrackIndex(nextTrackId) ?? 0 : 0
      const useGlobalFlat = canUseGlobalFlatShuffle(playlist)
      const hasNextFlatTrack = Boolean(
        useGlobalFlat
        && playlist
        && nextTrackId
        && resolveGlobalFlatShuffleTarget(playlist, 1, nextTrackId, false) !== null,
      )
      const pageSession = !useGlobalFlat && playlist && nextTrackId
        ? getPageShuffleSession(playlist, nextTrackId)
        : null
      const categoryCtx = categoryPlaybackContextRef.current
      const catSession = pageSession && categoryCtx && categoryCtx.categories.length >= 2
        ? getCategoryShuffleSession(categoryCtx, pageSession.order)
        : null
      const hasNextCategory = Boolean(
        catSession
        && categoryCtx
        && (
          repeatMode === 'repeat-all-categories'
          || (
            repeatMode === 'all-categories-until-stop'
            && catSession.categoryOrder.indexOf(categoryCtx.currentCategoryKey) >= 0
            && catSession.categoryOrder.indexOf(categoryCtx.currentCategoryKey) < catSession.categoryOrder.length - 1
          )
        ),
      )
      const stopsAtPlaylistEnd = repeatMode === 'single-song'
        ? true
        : useGlobalFlat && playlist && nextTrackId
          ? repeatMode !== 'list-loop' && repeatMode !== 'repeat-one' && !hasNextFlatTrack
          : pageSession && playlist && nextTrackId && pageSession.scope === playlistScope(playlist)
            ? (repeatMode === 'sequential' || repeatMode === 'all-categories-until-stop')
              && resolvePageShuffleTarget(pageSession, playlist.tracks, nextTrackId, 1) === null
              && !hasNextCategory
            : (repeatMode === 'sequential' || repeatMode === 'all-categories-until-stop')
              && currentIndex >= (playlist?.tracks.length ?? 0) - 1
      setAutomaticContinuationVisual(Boolean(nextTrackId && playlist?.tracks.length && !stopsAtPlaylistEnd
        && endingTrackRef.current !== nextTrackId))
    }
    if (!audioPlaybackUiStateEqual(previousAudioState, nextAudioState)) {
      setAudioState(nextAudioState)
    }
    const currentPlaybackTransition = activePlaybackTransitionRef.current
    if (
      currentPlaybackTransition
      && nextAudioState.currentTrackId === currentPlaybackTransition.expectedTrackId
      && nextTransportTransition === null
      && nextAudioState.transportSettledRequestId === currentPlaybackTransition.requestId
      && nextAudioState.phase === currentPlaybackTransition.target
    ) {
      activePlaybackTransitionRef.current = null
      transportIntentRef.current = null
    }
    setTransportBusy(
      transportOperationInProgress()
      || activePlaybackTransitionRef.current !== null
      || nextTransportTransition !== null,
    )
    if (nextAudioState.error?.code !== 'SUPERSEDED') commitAudioError(nextAudioState.error)

    const guard = seekTargetGuardRef.current
    const now = window.performance.now()
    const guardedOldPosition = !acceptSeekPosition
      && guard?.trackId === nextTrackId
      && now < guard.expiresAt
      && Math.abs(nextAudioState.positionMs - guard.positionMs) > 120
    if (acceptSeekPosition || (timelineInteractionRef.current === 'following' && !guardedOldPosition)) {
      const backendPositionSeconds = Math.max(0, nextAudioState.positionMs / 1000)
      const acceptedPausedSeekPosition = acceptSeekPosition
        && nextAudioState.phase !== 'playing'
        && guard?.trackId === nextTrackId
        ? guard.positionMs / 1000
        : null
      const isNormalPlayingCalibration = !settleTransportIntent
        && (previousAudioState?.playbackRate ?? 1) === (nextAudioState.playbackRate ?? 1)
        && !acceptSeekPosition
        && transportIntentRef.current === null
        && previousTrackId === nextTrackId
        && isSamePlaybackGeneration
        && previousPhase === 'playing'
        && nextAudioState.phase === 'playing'
      const preservesActiveTransportPosition = !acceptSeekPosition
        && previousTrackId === nextTrackId
        && isSamePlaybackGeneration
        && (activePlaybackTransition !== null || nextTransportTransition !== null)
      const positionSeconds = acceptedPausedSeekPosition ?? (
        isNormalPlayingCalibration || preservesActiveTransportPosition
          ? Math.max(
              backendPositionSeconds,
              timelinePositionRef.current,
              visualTimelineClock.getPositionSeconds(),
            )
          : backendPositionSeconds
      )
      timelineAnchorRef.current = { positionSeconds, at: now, trackId: nextTrackId }
      timelinePositionRef.current = positionSeconds
      visualTimelineClock.setPositionSeconds(positionSeconds)
      if (!isNormalPlayingCalibration) setTimelinePosition(positionSeconds)
    }

    const pendingOwnsLoadedTrack = pendingSelection?.loadedTrackId !== null
      && pendingSelection?.loadedTrackId === audioTrackRef.current?.id
    if (!nextAudioState.currentTrackId && !pendingOwnsLoadedTrack) {
      audioTrackRef.current = null
      setAudioTrack(null)
    }

    if (nextTrackId) {
      const mayCommitTrack = !pendingSelection || pendingSelection.targetTrackId === nextTrackId
      const hasCurrentPresentation = presentationTrackRef.current?.id === nextTrackId
      if (
        previousTrackId !== nextTrackId
        && mayCommitTrack
        && audioTrackRef.current?.id === nextTrackId
        && !hasCurrentPresentation
      ) {
        const preserveArtwork = pendingSelection?.usesLoadAndPlay
          && !pendingSelection.detailsSettled
          && pendingSelection.targetTrackId === nextTrackId
        commitPresentationTrack(audioTrackRef.current, nextAudioState.durationMs, !preserveArtwork)
      } else if (hasCurrentPresentation && previousDurationMs !== nextAudioState.durationMs) {
        patchPresentationDuration(nextTrackId, nextAudioState.durationMs)
      } else if (!presentationTrackRef.current) {
        setContentState('loading')
      }
    } else if (nextAudioState.phase === 'loading') {
      setContentState('loading')
    } else {
      clearPresentationTrack(nextAudioState.phase === 'error' || nextAudioState.error ? 'error' : 'empty')
    }

    if (
      !volumeCommandRunningRef.current
      && desiredVolumeRef.current === null
      && nextTransportTransition === null
    ) {
      const confirmedVolume = volumeScalarToPercent(nextAudioState.volume)
      if (confirmedVolumeRef.current !== confirmedVolume) setVolume(confirmedVolume)
      confirmedVolumeRef.current = confirmedVolume
    }

    if (
      nextAudioState.currentTrackId
      && audioTrackRef.current?.id !== nextAudioState.currentTrackId
      && !audioSelectionInProgressRef.current
    ) hydrateCurrentAudioTrack(nextAudioState.currentTrackId)
  }, [playbackTrackIndex, scrobbleRef,
    canUseGlobalFlatShuffle,
    clearPresentationTrack,
    commitAudioError,
    commitPresentationTrack,
    hydrateCurrentAudioTrack,
    getCategoryShuffleSession,
    getPageShuffleSession,
    patchPresentationDuration,
    repeatMode,
    resolveGlobalFlatShuffleTarget,
    visualTimelineClock,
  ])

  const loadFolderAudioTrack = useCallback(async (
    folderTrack: AudioFolderTrackRef,
    autoplay: boolean,
    legacyInitialSelection = false,
    targetScope: string | null = playlistScopeRef.current,
    visualNavigation?: VisualNavigation,
    preparedPreview?: PreparedTrackCardPreview,
    initialPositionMs?: number,
    allSongsSort?: AllSongsPlaybackSort,
  ) => {
    if (isStreamSource(folderTrack)) initialPositionMs = 0
    else initialPositionMs ??= resumeTime(normalizeAudioSourcePath(folderTrack.sourcePath))
    if (
      transportOperationInProgress()
      || timelineInteractionRef.current === 'seeking'
    ) return false

    if (!folderTrack.available) {
      const missingError = missingPlaylistTrackError(folderTrack.fileName)
      commitAudioError(missingError)
      toast.error(missingError.message)
      return false
    }

    seekRequestIdRef.current += 1
    audioStateRequestGenerationRef.current += 1
    timelineInteractionRef.current = 'following'
    setTimelineInteraction('following')
    seekTargetGuardRef.current = null
    const usesLoadAndPlay = autoplay && !legacyInitialSelection
    const selectionRequestId = beginTrackSelection(
      folderTrack.id,
      folderTrack.sourcePath,
      usesLoadAndPlay,
      targetScope,
      visualNavigation,
      allSongsSort,
    )
    // A prepared preview owns its complete metadata independently of the small
    // hydration LRU. Visible-card hydration may evict it while the pointer is
    // held, but committing that preview must not downgrade it to a filename.
    const preparedAudioTrack = preparedPreview
      && preparedPreview.id === visualNavigation?.previewTokenId
      && preparedPreview.playlistEpoch === playlistScopeEpochRef.current
      && (
        (preparedPreview.playlistScope === targetScope && targetScope === playlistScopeRef.current)
        || (Boolean(preparedPreview.nextCategorySwitch) && preparedPreview.playlistScope === playlistScopeRef.current)
      )
      && audioTrackMatchesDescriptor(preparedPreview.hydratedTrack, folderTrack)
      ? preparedPreview.hydratedTrack : undefined
    const cachedAudioTrack = preparedAudioTrack ? undefined : hydratedCacheGet(
      hydratedAudioTrackCacheRef.current,
      folderTrack.sourcePath,
    )
    const hasHydratedPreview = Boolean(
      preparedAudioTrack || audioTrackMatchesDescriptor(cachedAudioTrack, folderTrack),
    )
    const placeholderAudioTrack = preparedAudioTrack
      ?? (audioTrackMatchesDescriptor(cachedAudioTrack, folderTrack) ? cachedAudioTrack : undefined)
      ?? audioFolderTrackPlaceholder(folderTrack)
    audioTrackRequestIdRef.current += 1
    audioTrackRequestTrackIdRef.current = null
    audioTrackRef.current = placeholderAudioTrack
    setAudioTrack(placeholderAudioTrack)
    // A validated preview already converted this exact audio descriptor.
    // Keep its reference so artwork metadata does not refresh on release.
    const placeholderTrack = preparedAudioTrack && preparedPreview
      ? preparedPreview.track
      : audioTrackToTrack(placeholderAudioTrack)
    presentationTrackRef.current = placeholderTrack
    setPresentationTrack(placeholderTrack)
    if (!hasHydratedPreview) setContentState('loading')

    try {
      if (!usesLoadAndPlay) {
        const nextAudioTrack = await loadAudioFile(folderTrack.sourcePath)
        if (!selectionIsCurrent(selectionRequestId, folderTrack.id)) return false
        if (nextAudioTrack.id !== folderTrack.id || nextAudioTrack.sourcePath !== folderTrack.sourcePath) {
          settleSelectionFailure(selectionRequestId, commandError(new Error('Audio selection target mismatch')))
          return false
        }
        const pendingSelection = pendingSelectionRef.current
        if (!pendingSelection || pendingSelection.requestId !== selectionRequestId) return false
        pendingSelection.loadedTrackId = nextAudioTrack.id
        audioTrackRef.current = nextAudioTrack
        setAudioTrack(nextAudioTrack)
        const confirmedAudioState = autoplay ? await playAudio({ restart: true }) : await getAudioState()
        if (!selectionIsCurrent(selectionRequestId, folderTrack.id)) return false
        if (confirmedAudioState.currentTrackId !== folderTrack.id) {
          settleSelectionFailure(selectionRequestId, commandError(new Error('Audio selection target mismatch')))
          return false
        }
        applyAudioState(confirmedAudioState)
        commitPresentationTrack(nextAudioTrack, confirmedAudioState.durationMs)
        commitDetailsPending(false)
        pendingSelectionRef.current = null
        if (targetScope === playlistScopeRef.current) prefetchAdjacentPlaylistTracks(nextAudioTrack.id)
        endingTrackRef.current = null
        return true
      }

      await ensureTrackDetailsListener()
      if (!selectionIsCurrent(selectionRequestId, folderTrack.id)) return false
      const result = await loadAndPlayAudio({
        path: folderTrack.sourcePath,
        requestId: selectionRequestId,
        ...(initialPositionMs !== undefined ? { initialPositionMs } : {}),
      })
      if (!selectionIsCurrent(selectionRequestId, folderTrack.id)) return false
      if (result.requestId !== selectionRequestId || result.trackId !== folderTrack.id) {
        settleSelectionFailure(selectionRequestId, commandError(new Error('Audio selection target mismatch')))
        return false
      }
      if (!selectionTransactionIsCurrent(result.requestId, result.generation, result.trackId)) {
        settleSelectionFailure(selectionRequestId, commandError(new Error('Audio selection generation mismatch')))
        return false
      }
      if (result.state.currentTrackId !== result.trackId || result.state.generation !== result.generation) {
        const mismatchError = commandError(new Error('Audio selection target mismatch'))
        settleSelectionFailure(selectionRequestId, mismatchError)
        return false
      }
      const pendingSelection = pendingSelectionRef.current
      if (!pendingSelection || pendingSelection.requestId !== selectionRequestId) return false
      pendingSelection.commandConfirmed = true
      pendingSelection.loadedTrackId = result.trackId
      applyAudioState(result.state, false, initialPositionMs !== undefined)
      setContentState('track')
      if (pendingSelection.detailsSettled) pendingSelectionRef.current = null
      audioSelectionInProgressRef.current = false
      setSelectionPending(false)
      setAudioBusy(false)
      if (targetScope === playlistScopeRef.current) prefetchAdjacentPlaylistTracks(result.trackId)
      endingTrackRef.current = null
      return true
    } catch (error) {
      const nextError = commandError(error)
      settleSelectionFailure(selectionRequestId, nextError)
      return false
    } finally {
      if (selectionRequestIdRef.current === selectionRequestId) {
        audioSelectionInProgressRef.current = false
        setSelectionPending(false)
        setAudioBusy(false)
      }
    }
  }, [
    applyAudioState,
    beginTrackSelection,
    commitAudioError,
    commitPresentationTrack,
    commitDetailsPending,
    ensureTrackDetailsListener,
    prefetchAdjacentPlaylistTracks,
    selectionIsCurrent,
    selectionTransactionIsCurrent,
    settleSelectionFailure,
  ])

  const loadPlaylistTrackOrSkip = useCallback(async (
    playlist: AudioFolderPlaylist,
    startIndex: number,
    autoplay: boolean,
    direction: Direction = 1,
    allowWrap = false,
    skipMissing = true,
    legacyInitialSelection = false,
    visualSource?: TrackSelectionVisualSource,
    previewToken?: PreparedTrackCardPreview,
  ) => {
    if (!playlist.tracks.length) return false
    const queueClearEpoch = libraryQueueClearEpochRef.current

    const targetScope = playlistScope(playlist)
    const step = direction < 0 ? -1 : 1
    let index = Math.min(Math.max(startIndex, 0), playlist.tracks.length - 1)
    for (let attempts = 0; attempts < playlist.tracks.length; attempts += 1) {
      if ((playlist as PlaybackQueuePlaylist).libraryQueueEntryIds && queueClearEpoch !== libraryQueueClearEpochRef.current) return false
      const target = playlist.tracks[index]
      if (!target) return false
      if (!target.available && playlist.sourceKind !== 'folder' && skipMissing) {
        const nextIndex = index + step
        if (nextIndex < 0 || nextIndex >= playlist.tracks.length) {
          if (!allowWrap) return false
          index = nextIndex < 0 ? playlist.tracks.length - 1 : 0
        } else {
          index = nextIndex
        }
        continue
      }
      const expectedSelectionRequestId = selectionRequestIdRef.current + 1
      const queueOccurrence = (playlist as PlaybackQueuePlaylist).libraryQueueEntryIds ? { scope: targetScope, index, requestId: expectedSelectionRequestId } : null
      if (queueOccurrence) libraryQueuePendingCursorRef.current = queueOccurrence
      if (await loadFolderAudioTrack(
        target,
        autoplay,
        legacyInitialSelection,
        targetScope,
        previewToken
          ? { direction, source: visualSource ?? (direction < 0 ? 'previous' : 'next'), previewTokenId: previewToken.id }
          : visualSource ? { direction, source: visualSource } : undefined,
        previewToken,
        undefined,
        playbackQueueOrigin(playlist)?.allSongsSort,
      )) {
        if (queueOccurrence && queueClearEpoch !== libraryQueueClearEpochRef.current) return false
        if (queueOccurrence && selectionRequestIdRef.current === expectedSelectionRequestId) {
          libraryQueueCursorRef.current = queueOccurrence
          setCurrentQueueEntryId((playlist as PlaybackQueuePlaylist).libraryQueueEntryIds?.[index] ?? null)
          if (libraryQueuePendingCursorRef.current === queueOccurrence) libraryQueuePendingCursorRef.current = null
        }
        return true
      }
      if (libraryQueuePendingCursorRef.current === queueOccurrence) libraryQueuePendingCursorRef.current = null
      if (selectionRequestIdRef.current !== expectedSelectionRequestId) return false
      if (audioErrorRef.current?.code==='PLAYBACK_INIT_FAILED' || playlist.sourceKind === 'folder' || !skipMissing) return false

      const nextIndex = index + step
      if (nextIndex < 0 || nextIndex >= playlist.tracks.length) {
        if (!allowWrap) return false
        index = nextIndex < 0 ? playlist.tracks.length - 1 : 0
      } else {
        index = nextIndex
      }
    }
    return false
  }, [loadFolderAudioTrack])

  const discardTrackCardPreview = useCallback((tokenId: number) => {
    if (tokenId < 0) {
      trackCardPreviewIdRef.current += 1
      preparedTrackCardPreviewRef.current = null
      return
    }
    if (preparedTrackCardPreviewRef.current?.id === tokenId) {
      preparedTrackCardPreviewRef.current = null
    }
  }, [])

  const prepareTrackCardPreview = useCallback((
    direction: Direction,
  ): TrackCardPreviewToken | Promise<TrackCardPreviewToken | null> => {
    // The preview owns its target directly. Reordering the published window
    // here would render the entire player during the pointer's first move.
    // Apply the direction when publishing the next window after selection.
    artworkPrimeDirectionRef.current = direction
    const playlist = folderPlaylistRef.current
    const originTrackId = logicalCursorTrackIdRef.current
      ?? presentationTrackRef.current?.id
      ?? latestAudioStateRef.current?.currentTrackId
      ?? audioTrackRef.current?.id
    const originIndex = originTrackId ? playbackTrackIndex(originTrackId) : undefined
    if (!playlist?.tracks.length || !originTrackId || originIndex === undefined) {
      if (isPlayerDragDiagnosticsRecording()) recordPlayerDragDiagnostic('audio-preview.rejected', { reason: !playlist?.tracks.length ? 'empty-queue' : !originTrackId ? 'no-origin' : 'missing-index', direction, originId: playerDragDiagnosticId(originTrackId), queueSize: playlist?.tracks.length ?? 0 })
      return Promise.resolve(null)
    }

    const playlistEpoch = playlistScopeEpochRef.current
    const scope = playlistScope(playlist)
    let nextShuffleSession: PageShuffleSession | undefined
    let nextCategorySwitch: PreparedCategorySwitch | undefined
    let nextGlobalFlatSession: GlobalFlatShuffleSession | undefined
    let crossesCategoryBoundary = false
    let resolved: { index: number; track: AudioFolderTrackRef } | null = null
    const useGlobalFlatShuffle = canUseGlobalFlatShuffle(playlist)
    if (useGlobalFlatShuffle) {
      const flatTarget = resolveGlobalFlatShuffleTarget(playlist, direction, originTrackId, repeatMode === 'list-loop')
      if (flatTarget?.kind === 'local') {
        resolved = { index: flatTarget.index, track: flatTarget.track }
        nextGlobalFlatSession = flatTarget.nextGlobalSession
      } else if (flatTarget?.kind === 'category') {
        resolved = { index: 0, track: flatTarget.targetTrack }
        nextCategorySwitch = flatTarget.nextSwitch
      }
    } else {
      const pageSession = getPageShuffleSession(playlist, originTrackId)
      if (!pageSession && categoryPlaybackContextRef.current && categoryPlaybackContextRef.current.categories.length >= 2
        && atPlaylistBoundary(playlist, originIndex, direction)) {
        const adjacentCategory = resolveAdjacentCategoryTarget(
          direction,
          [],
          repeatMode !== 'all-categories-until-stop',
          false,
        )
        if (adjacentCategory) {
          resolved = { index: 0, track: adjacentCategory.targetTrack }
          nextCategorySwitch = adjacentCategory.nextSwitch
          crossesCategoryBoundary = true
        }
      } else {
        resolved = resolveAvailablePlaylistTarget(
          playlist,
          queueTracks,
          originIndex,
          originTrackId,
          direction,
          shuffleMode,
          pageSession,
          queueTrackIndexRef.current,
        )
      }
      if (!resolved && pageSession) {
        const adjacentCategory = resolveAdjacentCategoryTarget(
          direction,
          pageSession.order,
          repeatMode !== 'all-categories-until-stop',
          false,
        )
        if (adjacentCategory) {
          resolved = { index: 0, track: adjacentCategory.targetTrack }
          nextCategorySwitch = adjacentCategory.nextSwitch
          crossesCategoryBoundary = true
        } else if (
          !categoryPlaybackContextRef.current
          && direction === 1
          && (repeatMode === 'list-loop' || repeatMode === 'repeat-all-categories')
        ) {
          const candidateSession = createReshuffledSession(playlist, playlist.tracks[originIndex]?.sourcePath)
          if (candidateSession?.order.length) {
            const indexes = new Map(playlist.tracks.map((track, index) => [track.id, index]))
            for (const candidateId of candidateSession.order) {
              const index = indexes.get(candidateId)
              const track = index !== undefined ? playlist.tracks[index] : undefined
              if (index !== undefined && track?.available && track.id !== originTrackId) {
                resolved = { index, track }
                nextShuffleSession = candidateSession
                break
              }
            }
          }
        }
      }
    }
    if (!resolved) {
      if (isPlayerDragDiagnosticsRecording()) recordPlayerDragDiagnostic('audio-preview.rejected', { reason: 'no-available-target', direction, originId: playerDragDiagnosticId(originTrackId), originIndex })
      return Promise.resolve(null)
    }
    const { index: targetIndex, track: target } = resolved

    const previewId = trackCardPreviewIdRef.current + 1
    trackCardPreviewIdRef.current = previewId
    if (isPlayerDragDiagnosticsRecording()) recordPlayerDragDiagnostic('audio-preview.request', { tokenId: previewId, direction, originId: playerDragDiagnosticId(originTrackId), targetId: playerDragDiagnosticId(target.id), originIndex, targetIndex, epoch: playlistEpoch })
    preparedTrackCardPreviewRef.current = null
    const createToken = (hydratedTrack: AudioTrackRef): PreparedTrackCardPreview => {
      const previewTrack = audioTrackToTrack(hydratedTrack)
      return {
        id: previewId,
        originTrackId,
        targetTrackId: target.id,
        direction,
        track: previewTrack,
        artwork: prefetchArtworkFromTrack(previewTrack),
        ...(crossesCategoryBoundary ? {
          crossesCategoryBoundary: true,
          categoryBoundaryLabel: nextCategorySwitch?.targetCategoryName || previewTrack.album || previewTrack.artist,
        } : {}),
        hydratedTrack,
        playlistEpoch,
        playlistScope: scope,
        targetIndex,
        ...(nextShuffleSession ? { nextShuffleSession } : {}),
        ...(nextCategorySwitch ? { nextCategorySwitch } : {}),
        ...(nextGlobalFlatSession ? { nextGlobalFlatSession } : {}),
      }
    }
    const cachedTrack = hydratedCacheGet(hydratedAudioTrackCacheRef.current, target.sourcePath)
    if (audioTrackMatchesDescriptor(cachedTrack, target)) {
      const token = createToken(cachedTrack)
      preparedTrackCardPreviewRef.current = token
      if (isPlayerDragDiagnosticsRecording()) recordPlayerDragDiagnostic('audio-preview.ready', { tokenId: previewId, cached: true })
      return token
    }
    if (cachedTrack) hydratedAudioTrackCacheRef.current.delete(target.sourcePath)
    // Never expose filename/tone placeholder metadata as a draggable card.
    return requestHydratedAudioTrack(target.sourcePath, playlistEpoch).then((hydratedTrack) => {
      if (
        trackCardPreviewIdRef.current !== previewId
        || playlistScopeEpochRef.current !== playlistEpoch
        || playlistScopeRef.current !== scope
        || !audioTrackMatchesDescriptor(hydratedTrack, target)
      ) {
        if (isPlayerDragDiagnosticsRecording()) recordPlayerDragDiagnostic('audio-preview.stale', { tokenId: previewId, tokenCurrent: trackCardPreviewIdRef.current === previewId, epochCurrent: playlistScopeEpochRef.current === playlistEpoch, scopeCurrent: playlistScopeRef.current === scope, descriptorMatches: audioTrackMatchesDescriptor(hydratedTrack, target) })
        return null
      }
      const token = createToken(hydratedTrack)
      preparedTrackCardPreviewRef.current = token
      if (isPlayerDragDiagnosticsRecording()) recordPlayerDragDiagnostic('audio-preview.ready', { tokenId: previewId, cached: false })
      return token
    }).catch((error: unknown) => {
      if (isPlayerDragDiagnosticsRecording()) recordPlayerDragDiagnostic('audio-preview.failed', { tokenId: previewId })
      if (trackCardPreviewIdRef.current === previewId) {
        console.debug('Track-card preview hydration failed', error)
      }
      return null
    })
  }, [canUseGlobalFlatShuffle, createReshuffledSession, getPageShuffleSession, playbackTrackIndex, queueTracks, repeatMode, requestHydratedAudioTrack, resolveAdjacentCategoryTarget, resolveGlobalFlatShuffleTarget, shuffleMode])
  useLayoutEffect(() => registerPlayerDragDiagnosticSnapshot('audio', () => ({
    logicalId: playerDragDiagnosticId(logicalCursorTrackIdRef.current), desiredId: playerDragDiagnosticId(desiredAudioTrackIdRef.current),
    presentationId: playerDragDiagnosticId(presentationTrackRef.current?.id), engineId: playerDragDiagnosticId(latestAudioStateRef.current?.currentTrackId),
    epoch: playlistScopeEpochRef.current, scopeId: playerDragDiagnosticId(playlistScopeRef.current), queueSize: folderPlaylistRef.current?.tracks.length ?? 0,
    logicalIndex: logicalCursorTrackIdRef.current ? playbackTrackIndex(logicalCursorTrackIdRef.current) ?? null : null,
    hydrationCount: hydrationInFlightRef.current.size, hydrationIds: [...hydrationInFlightRef.current.keys()].slice(0, 16).map(file => playerDragDiagnosticId(file)),
    hydrationTruncated: hydrationInFlightRef.current.size > 16, hydratedCacheSize: hydratedAudioTrackCacheRef.current.size,
    previewSequence: trackCardPreviewIdRef.current, prepared: preparedTrackCardPreviewRef.current ? { tokenId: preparedTrackCardPreviewRef.current.id, originId: playerDragDiagnosticId(preparedTrackCardPreviewRef.current.originTrackId), targetId: playerDragDiagnosticId(preparedTrackCardPreviewRef.current.targetTrackId), epoch: preparedTrackCardPreviewRef.current.playlistEpoch } : null,
    timeline: timelineInteractionRef.current,
  })))

  const commitTrackCardPreview = useCallback((tokenId: number, onSelected?: VisualNavigation['onSelected']) => {
    const token = preparedTrackCardPreviewRef.current
    if (!token || token.id !== tokenId) return false
    const playlist = folderPlaylistRef.current
    const currentOriginId = logicalCursorTrackIdRef.current
      ?? presentationTrackRef.current?.id
      ?? latestAudioStateRef.current?.currentTrackId
      ?? audioTrackRef.current?.id
    const categorySwitch = token.nextCategorySwitch
    if (categorySwitch) {
      const validSwitch = Boolean(
        playlist
        && playlistScopeEpochRef.current === token.playlistEpoch
        && playlistScopeRef.current === token.playlistScope
        && currentOriginId === token.originTrackId,
      )
      preparedTrackCardPreviewRef.current = null
      if (!validSwitch
        || transportOperationInProgress()
        || timelineInteractionRef.current === 'seeking'
        || !selectPlaybackQueueTrackRef.current) return false
      if (categorySwitch.nextCategorySession) {
        categoryShuffleSessionRef.current = categorySwitch.nextCategorySession
      }
      if (categorySwitch.nextGlobalFlatSession) {
        globalFlatShuffleSessionRef.current = categorySwitch.nextGlobalFlatSession
      }
      const committedTrack = token.track
      const committedArtwork = token.artwork
      logicalCursorTrackIdRef.current = token.targetTrackId
      desiredAudioTrackIdRef.current = token.targetTrackId
      presentationTrackRef.current = committedTrack
      presentationArtworkRef.current = committedArtwork
      setPresentationTrack(committedTrack)
      setPresentationArtwork(committedArtwork)
      setContentState('track')
      const nextNeighbors = resolveSelectionTracks(categorySwitch.selection)
      if (nextNeighbors) {
        const order = categorySwitch.sessionOrder
          ?? nextNeighbors.tracks.filter((item) => item.available).map((item) => item.id)
        const pos = order.indexOf(token.targetTrackId)
        if (pos >= 0) {
          const byId = new Map(nextNeighbors.tracks.map((item) => [item.id, item]))
          for (const offset of [1, -1]) {
            const neighborId = order[pos + offset]
            const neighborTrack = neighborId ? byId.get(neighborId) : undefined
            if (neighborTrack?.available && !isStreamSource(neighborTrack)) {
              void requestHydratedAudioTrack(neighborTrack.sourcePath).catch(() => undefined)
            }
          }
        }
      }
      const autoplay = latestAudioStateRef.current?.phase === 'playing'
      void selectPlaybackQueueTrackRef.current(categorySwitch.selection, token.targetTrackId, {
        autoplay,
        preserveCategorySession: true,
        categoryContext: categorySwitch.categoryContext,
        sessionOrder: categorySwitch.sessionOrder,
        sessionMode: categorySwitch.sessionMode,
        visualSource: token.direction < 0 ? 'previous' : 'next',
        visualDirection: token.direction,
        previewToken: token,
      })
      return true
    }
    const target = playlist?.tracks[token.targetIndex]
    const valid = Boolean(
      playlist
      && playlistScopeEpochRef.current === token.playlistEpoch
      && playlistScopeRef.current === token.playlistScope
      && currentOriginId === token.originTrackId
      && target?.available
      && target.id === token.targetTrackId
      && audioTrackMatchesDescriptor(token.hydratedTrack, target),
    )
    preparedTrackCardPreviewRef.current = null
    if (!valid || !playlist || !target
      || transportOperationInProgress()
      || timelineInteractionRef.current === 'seeking') return false
    const queueOccurrence = (playlist as PlaybackQueuePlaylist).libraryQueueEntryIds ? { scope: token.playlistScope, index: token.targetIndex, requestId: selectionRequestIdRef.current + 1 } : null
    if (queueOccurrence) libraryQueuePendingCursorRef.current = queueOccurrence
    if (token.nextShuffleSession) {
      pageShuffleSessionRef.current = token.nextShuffleSession
      const origin = playbackQueueOrigin(playlist)
      if (origin && hasSongSortOptions(origin.kind) && origin.allSongsSort !== 'random' && token.nextShuffleSession.mode === 'shuffle-all') {
        setLibraryShuffleOrder({ kind: origin.kind, order: token.nextShuffleSession.order })
      }
    }
    if (token.nextGlobalFlatSession) {
      globalFlatShuffleSessionRef.current = token.nextGlobalFlatSession
    }
    const committedTrack = token.track
    const committedArtwork = token.artwork
    logicalCursorTrackIdRef.current = token.targetTrackId
    desiredAudioTrackIdRef.current = token.targetTrackId
    presentationTrackRef.current = committedTrack
    presentationArtworkRef.current = committedArtwork
    setPresentationTrack(committedTrack)
    setPresentationArtwork(committedArtwork)
    setContentState('track')
    prefetchAdjacentPlaylistTracks(token.targetTrackId)
    const autoplay = latestAudioStateRef.current?.phase === 'playing'
    void loadFolderAudioTrack(
      target,
      autoplay,
      false,
      token.playlistScope,
      {
        direction: token.direction,
        source: token.direction < 0 ? 'previous' : 'next',
        previewTokenId: token.id,
        onSelected,
      },
      token,
      undefined,
      playbackQueueOrigin(playlist)?.allSongsSort,
    ).then(loaded => {
      if (libraryQueuePendingCursorRef.current !== queueOccurrence) return
      if (loaded && queueOccurrence && queueOccurrence.requestId === selectionRequestIdRef.current) { libraryQueueCursorRef.current = queueOccurrence; setCurrentQueueEntryId((playlist as PlaybackQueuePlaylist).libraryQueueEntryIds?.[token.targetIndex] ?? null) }
      libraryQueuePendingCursorRef.current = null
    })
    return true
  }, [loadFolderAudioTrack, prefetchAdjacentPlaylistTracks, requestHydratedAudioTrack, resolveSelectionTracks])

  const loadFolderPlaylistSelection = useCallback(async (
    playlist: AudioFolderPlaylist,
    autoplay: boolean,
    ownerRequestId?: number,
  ) => {
    const target = playlist.tracks[playlist.selectedIndex] ?? playlist.tracks[0]
    if (!target || !playlist.tracks.some((candidate) => candidate.available)) {
      const noPlayableTrackError: AudioCommandError = {
        code: 'NO_TRACK_LOADED',
        message: '选择的文件夹没有可播放的本地音频。',
        recoverable: true,
      }
      if (ownerRequestId !== undefined) settleSelectionFailure(ownerRequestId, noPlayableTrackError)
      else {
        clearPresentationTrack('error')
        commitAudioError(noPlayableTrackError)
      }
      return
    }

    if (ownerRequestId !== undefined && selectionIsCurrent(ownerRequestId)) {
      pendingSelectionRef.current = null
      audioSelectionInProgressRef.current = false
      setSelectionPending(false)
      setAudioBusy(false)
    }
    // Start the read-only tag pass before the first track load. Loading the first
    // track opens a decoder and reads its metadata, so starting afterwards would
    // leave the list unread exactly while the user is waiting for it.
    ensurePlaylistSummaries(playlistScope(playlist), playlist)
    // Same reasoning for the duration channel, and it also has to survive the
    // load: the first probe opens decoders for the whole list, so it must start
    // before, not after, the first track's own decoder work. Publishing the
    // descriptors here is what lets `usePlaylistLibraryDurations` begin; the full
    // scope activation (epoch, queue, artwork) still happens after the load.
    if (playlistScopeRef.current !== playlistScope(playlist)) {
      setPendingDurationPlaylist(playlist)
    }
    const loaded = await loadPlaylistTrackOrSkip(playlist, playlist.selectedIndex, autoplay, 1, false, true, true)
    if (!loaded) {
      setPendingDurationPlaylist((previous) => (previous === playlist ? null : previous))
      return
    }
    activatePlaylistScope(playlist)
    setQueueOpen(true)
    const currentId = latestAudioStateRef.current?.currentTrackId
    if (currentId) prefetchAdjacentPlaylistTracks(currentId)
  }, [
    activatePlaylistScope,
    clearPresentationTrack,
    commitAudioError,
    ensurePlaylistSummaries,
    loadPlaylistTrackOrSkip,
    prefetchAdjacentPlaylistTracks,
    selectionIsCurrent,
    settleSelectionFailure,
  ])

  const changeFolderTrack = useCallback(async (direction: Direction, automatic = false) => {
    const playlist = folderPlaylistRef.current
    if (!playlist?.tracks.length) return

    const activeTrackId = logicalCursorTrackIdRef.current
      ?? presentationTrackRef.current?.id
      ?? latestAudioStateRef.current?.currentTrackId
      ?? audioTrackRef.current?.id
    const currentIndex = activeTrackId ? playbackTrackIndex(activeTrackId) ?? 0 : 0
    if (direction === 1 && currentIndex === playlist.tracks.length - 1 && playbackQueueOrigin(playlist)?.kind === 'queue'
      && queueReturn.current && libraryPreferences()['队列/队列结束时'] !== '停留在队列/重复队列') {
      const previous = queueReturn.current
      const index = (previous.index + 1) % previous.playlist.tracks.length
      if (await loadPlaylistTrackOrSkip(previous.playlist,index,automatic || latestAudioStateRef.current?.phase === 'playing',1,true,true,false,'next')) {
        activatePlaylistScope(previous.playlist)
        categoryPlaybackContextRef.current = previous.context
        setShuffleMode(previous.shuffle)
        setRepeatMode(previous.repeat)
        queueReturn.current = null
      }
      return
    }
    if (direction === 1 && nextEntry.current && (!afterCategory.current || currentIndex === playlist.tracks.length - 1)) {
      const id = nextEntry.current
      if (await startQueued.current(id, automatic || latestAudioStateRef.current?.phase === 'playing')) return
      if (nextEntry.current === id) nextEntry.current = null
    }
    if (automatic && repeatMode === 'repeat-one') {
      await loadPlaylistTrackOrSkip(playlist, currentIndex, true, direction, true, true, false, 'automatic')
      return
    }
    if (automatic && repeatMode === 'single-song') {
      return
    }
    if (
      canUseGlobalFlatShuffle(playlist)
      && activeTrackId
    ) {
      const autoplay = automatic || latestAudioStateRef.current?.phase === 'playing'
      const flatTarget = resolveGlobalFlatShuffleTarget(playlist, direction, activeTrackId, repeatMode === 'list-loop')
      if (!flatTarget) {
        if (!automatic) {
          toast.info(
            direction < 0 ? appCopy.controls.shuffleHistoryStartReached : appCopy.controls.shuffleEndReached,
            { id: 'player-shuffle-boundary' },
          )
        }
        return
      }
      if (flatTarget.kind === 'local') {
        const expectedRequestId = selectionRequestIdRef.current + 1
        const loaded = await loadPlaylistTrackOrSkip(
          playlist,
          flatTarget.index,
          autoplay,
          direction,
          false,
          false,
          false,
          automatic ? 'automatic' : direction < 0 ? 'previous' : 'next',
        )
        if (loaded && flatTarget.nextGlobalSession && selectionRequestIdRef.current === expectedRequestId) {
          globalFlatShuffleSessionRef.current = flatTarget.nextGlobalSession
        }
        return
      }
      if (selectPlaybackQueueTrackRef.current) {
        const { targetTrack, nextSwitch } = flatTarget
        const previousGlobalSession = globalFlatShuffleSessionRef.current
        if (nextSwitch.nextGlobalFlatSession) {
          globalFlatShuffleSessionRef.current = nextSwitch.nextGlobalFlatSession
        }
        const switched = await selectPlaybackQueueTrackRef.current(nextSwitch.selection, targetTrack.id, {
          autoplay,
          preserveCategorySession: true,
          categoryContext: nextSwitch.categoryContext,
          sessionOrder: nextSwitch.sessionOrder,
          sessionMode: nextSwitch.sessionMode,
          visualSource: automatic ? 'automatic' : direction < 0 ? 'previous' : 'next',
          visualDirection: direction,
        })
        if (!switched && nextSwitch.nextGlobalFlatSession) {
          globalFlatShuffleSessionRef.current = previousGlobalSession
        }
        return
      }
    }
    const pageSession = activeTrackId ? getPageShuffleSession(playlist, activeTrackId) : null
    if (pageSession && pageSession.scope === playlistScope(playlist) && activeTrackId) {
      const autoplay = automatic || latestAudioStateRef.current?.phase === 'playing'
      let originId = activeTrackId
      for (let attempts = 0; attempts < pageSession.order.length; attempts += 1) {
        const targetIndex = resolvePageShuffleTarget(pageSession, playlist.tracks, originId, direction, queueTrackIndexRef.current)
        if (targetIndex === null) {
          const adjacentCategory = repeatMode === 'list-loop'
            ? null
            : resolveAdjacentCategoryTarget(
              direction,
              pageSession.order,
              repeatMode !== 'all-categories-until-stop',
              automatic,
            )
          if (adjacentCategory && selectPlaybackQueueTrackRef.current) {
            const { targetTrack, nextSwitch } = adjacentCategory
            const previousCategorySession = categoryShuffleSessionRef.current
            if (nextSwitch.nextCategorySession) {
              categoryShuffleSessionRef.current = nextSwitch.nextCategorySession
            }
            const switched = await selectPlaybackQueueTrackRef.current(nextSwitch.selection, targetTrack.id, {
              autoplay,
              preserveCategorySession: true,
              categoryContext: nextSwitch.categoryContext,
              sessionOrder: nextSwitch.sessionOrder,
              sessionMode: nextSwitch.sessionMode,
              visualSource: automatic ? 'automatic' : direction < 0 ? 'previous' : 'next',
              visualDirection: direction,
            })
            if (!switched && nextSwitch.nextCategorySession) {
              categoryShuffleSessionRef.current = previousCategorySession
            }
            return
          }
          if (
            direction > 0
            && (
              repeatMode === 'list-loop'
              || (!categoryPlaybackContextRef.current && repeatMode === 'repeat-all-categories')
            )
          ) {
            const originTrack = playlist.tracks[playbackTrackIndex(activeTrackId) ?? -1]
            const nextSession = createReshuffledSession(playlist, originTrack?.sourcePath)
            if (!nextSession?.order.length) return
            const nextIndexes = new Map(playlist.tracks.map((track, index) => [track.id, index]))
            for (const candidateId of nextSession.order) {
              const candidateIndex = nextIndexes.get(candidateId)
              if (candidateIndex === undefined || !playlist.tracks[candidateIndex]?.available) continue
              const expectedRequestId = selectionRequestIdRef.current + 1
              const loaded = await loadPlaylistTrackOrSkip(playlist, candidateIndex,
                autoplay, direction, false, false, false,
                automatic ? 'automatic' : 'next')
              if (loaded) {
                if (selectionRequestIdRef.current === expectedRequestId) {
                  pageShuffleSessionRef.current = nextSession
                  const origin = playbackQueueOrigin(playlist)
                  if (origin && hasSongSortOptions(origin.kind) && origin.allSongsSort !== 'random' && shuffleMode === 'shuffle-all') {
                    setLibraryShuffleOrder({ kind: origin.kind, order: nextSession.order })
                  }
                }
                return
              }
              if (selectionRequestIdRef.current !== expectedRequestId) return
            }
            return
          }
          if (!automatic) {
            toast.info(
              direction < 0 ? appCopy.controls.shuffleHistoryStartReached : appCopy.controls.shuffleEndReached,
              { id: 'player-shuffle-boundary' },
            )
          }
          return
        }
        const target = playlist.tracks[targetIndex]
        const expectedRequestId = selectionRequestIdRef.current + 1
        const loaded = await loadPlaylistTrackOrSkip(playlist, targetIndex,
          autoplay, direction, false, false, false,
          automatic ? 'automatic' : direction < 0 ? 'previous' : 'next')
        if (loaded || selectionRequestIdRef.current !== expectedRequestId
          || pageShuffleSessionRef.current !== pageSession) return
        originId = target.id
      }
      return
    }
    const atSequentialBoundary = atPlaylistBoundary(playlist, currentIndex, direction)
    if (
      atSequentialBoundary
      && categoryPlaybackContextRef.current
      && categoryPlaybackContextRef.current.categories.length >= 2
    ) {
      const adjacentCategory = repeatMode === 'list-loop'
        ? null
        : resolveAdjacentCategoryTarget(
          direction,
          [],
          repeatMode !== 'all-categories-until-stop',
          automatic,
        )
      if (adjacentCategory && selectPlaybackQueueTrackRef.current) {
        const { targetTrack, nextSwitch } = adjacentCategory
        await selectPlaybackQueueTrackRef.current(nextSwitch.selection, targetTrack.id, {
          autoplay: automatic || latestAudioStateRef.current?.phase === 'playing',
          preserveCategorySession: true,
          categoryContext: nextSwitch.categoryContext,
          sessionOrder: nextSwitch.sessionOrder,
          sessionMode: nextSwitch.sessionMode,
          visualSource: automatic ? 'automatic' : direction < 0 ? 'previous' : 'next',
          visualDirection: direction,
        })
        return
      }
      if (!automatic && repeatMode === 'all-categories-until-stop') {
        toast.info(
          direction < 0 ? appCopy.controls.shuffleHistoryStartReached : appCopy.controls.shuffleEndReached,
          { id: 'player-shuffle-boundary' },
        )
        return
      }
    }
    if (
      automatic
      && (repeatMode === 'sequential' || repeatMode === 'all-categories-until-stop')
      && atSequentialBoundary
    ) return

    const targetIndex = resolveNextTrackIndex(queueTracks, currentIndex, direction, traversalShuffleMode(playlist, shuffleMode))
    const autoplay = automatic || latestAudioStateRef.current?.phase === 'playing'
    const allowMissingSkipWrap = !(
      automatic && (repeatMode === 'sequential' || repeatMode === 'all-categories-until-stop')
    )
    const visualSource: TrackSelectionVisualSource = automatic
      ? 'automatic'
      : direction < 0 ? 'previous' : 'next'
    await loadPlaylistTrackOrSkip(
      playlist,
      targetIndex,
      autoplay,
      direction,
      allowMissingSkipWrap,
      true,
      false,
      visualSource,
    )
  }, [activatePlaylistScope, canUseGlobalFlatShuffle, createReshuffledSession, getPageShuffleSession, loadPlaylistTrackOrSkip, playbackTrackIndex, queueTracks, repeatMode, resolveAdjacentCategoryTarget, resolveGlobalFlatShuffleTarget, shuffleMode])

  function applyOptimisticTransportPhase(phase: TransportIntentPhase) {
    transportIntentRef.current = phase
    seekRequestIdRef.current += 1
    audioStateRequestGenerationRef.current += 1
    timelineInteractionRef.current = 'following'
    setTimelineInteraction('following')
    seekTargetGuardRef.current = null
    const now = window.performance.now()
    timelineAnchorRef.current = {
      positionSeconds: timelinePositionRef.current,
      at: now,
      trackId: latestAudioStateRef.current?.currentTrackId ?? null,
    }
    setAudioState((previous) => {
      if (!previous) return previous
      const optimisticState = { ...previous, phase, error: null }
      latestAudioStateRef.current = optimisticState
      return optimisticState
    })
    commitAudioError(null)
  }

  async function runTransportCommandQueue() {
    let lastConfirmedState = transportRollbackStateRef.current
    try {
      while (desiredTransportRequestRef.current) {
        const request = desiredTransportRequestRef.current
        desiredTransportRequestRef.current = null
        if (request.restart) recentTrackerRef.current.restart()
        const nextState = request.phase === 'paused'
          ? await pauseAudio()
          : await playAudio({ restart: request.restart })
        lastConfirmedState = nextState

        const queuedRequest = desiredTransportRequestRef.current as TransportRequest | null
        if (queuedRequest?.phase === nextState.phase) desiredTransportRequestRef.current = null
        if (!desiredTransportRequestRef.current) applyAudioState(nextState, true)
      }
    } catch (error) {
      desiredTransportRequestRef.current = null
      if (lastConfirmedState) applyAudioState(lastConfirmedState, true)
      commitAudioError(commandError(error))
    } finally {
      transportIntentRef.current = null
      transportRollbackStateRef.current = null
      transportCommandRunningRef.current = false
      setTransportBusy(false)
    }
  }

  function queueTransportRequest(request: TransportRequest) {
    desiredTransportRequestRef.current = request
    applyOptimisticTransportPhase(request.phase)
    if (transportCommandRunningRef.current) return

    transportRollbackStateRef.current = audioState
    transportCommandRunningRef.current = true
    setTransportBusy(true)
    void runTransportCommandQueue()
  }

  async function transitionPlayback(
    request: AudioTransitionPlaybackInput,
  ): Promise<{ requestId: number; completed: boolean }> {
    if (
      audioSelectionInProgressRef.current
      || (transportCommandRunningRef.current && playbackTransitionCommandRequestIdRef.current === null)
      || timelineInteractionRef.current === 'seeking'
      || request.expectedTrackId !== latestAudioStateRef.current?.currentTrackId
    ) throw new Error('Playback transition context is stale')

    const rollbackState = latestAudioStateRef.current
    activePlaybackTransitionRef.current = request
    playbackTransitionCommandRequestIdRef.current = request.requestId
    transportIntentRef.current = request.target
    transportCommandRunningRef.current = true
    setTransportBusy(true)
    commitAudioError(null)

    try {
      const nextState = await transitionAudioPlayback(request)
      const nextTransition = nextState.transportTransition ?? null
      if (activePlaybackTransitionRef.current?.requestId !== request.requestId) {
        return { requestId: request.requestId, completed: false }
      }
      if (
        nextState.currentTrackId !== request.expectedTrackId
        || (nextTransition !== null && nextTransition.requestId !== request.requestId)
        || (nextTransition === null
          && nextState.transportSettledRequestId !== request.requestId)
      ) throw new Error('Playback transition response is stale')

      applyAudioState(nextState, nextTransition === null)
      return {
        requestId: request.requestId,
        completed: nextTransition === null
          && nextState.transportSettledRequestId === request.requestId
          && nextState.phase === request.target,
      }
    } catch (error) {
      if (activePlaybackTransitionRef.current?.requestId !== request.requestId) {
        return { requestId: request.requestId, completed: false }
      }
      activePlaybackTransitionRef.current = null
      transportIntentRef.current = null
      if (
        rollbackState
        && rollbackState.transportTransition === null
        && latestAudioStateRef.current?.currentTrackId === request.expectedTrackId
      ) applyAudioState(rollbackState, true)
      commitAudioError(commandError(error))
      try {
        const reconciledState = await getAudioState()
        if (reconciledState.currentTrackId === latestAudioStateRef.current?.currentTrackId) {
          applyAudioState(reconciledState, true)
        }
      } catch (refreshError) {
        commitAudioError(commandError(refreshError))
      }
      throw error
    } finally {
      if (playbackTransitionCommandRequestIdRef.current === request.requestId) {
        playbackTransitionCommandRequestIdRef.current = null
        transportCommandRunningRef.current = false
      }
      setTransportBusy(
        activePlaybackTransitionRef.current !== null
        || Boolean(latestAudioStateRef.current?.transportTransition),
      )
    }
  }

  useEffect(() => {
    let disposed = false
    let unlisten: (() => void) | undefined

    void listenAudioStateChanged((state) => applyAudioState(state, false, false, true))
      .then((nextUnlisten) => {
        if (disposed) nextUnlisten()
        else unlisten = nextUnlisten
      })
      .catch((error: unknown) => commitAudioError(commandError(error)))

    const initialStateRequestGeneration = audioStateRequestGenerationRef.current
    void getAudioOutputInfo()
      .then((nextOutputInfo) => {
        if (!disposed) setAudioOutputInfo(nextOutputInfo)
      })
      .catch(() => undefined)
    void getAudioState()
      .then((nextAudioState) => {
        if (!disposed && initialStateRequestGeneration === audioStateRequestGenerationRef.current) {
          applyAudioState(nextAudioState)
        }
      })
      .catch((error: unknown) => {
        if (!disposed) commitAudioError(commandError(error))
      })

    return () => {
      disposed = true
      unlisten?.()
    }
  }, [applyAudioState, commitAudioError])

  useEffect(() => {
    if (!savedSession) return
    const watchdog = window.setTimeout(() => {
      if (!sessionRestorePendingRef.current) return
      // Fence the outstanding native request before exposing a stable error
      // state. A late response must not repaint the startup placeholder.
      startupRestoreTimedOutRef.current = true
      sessionRestorePendingRef.current = false
      if (!waitingForStorageRef.current) clearSavedPlaybackSession()
      else toast.error('存储未就绪，已保留上次播放记录')
      selectionRequestIdRef.current += 1
      audioStateRequestGenerationRef.current += 1
      pendingSelectionRef.current = null
      audioSelectionInProgressRef.current = false
      audioTrackRef.current = null
      latestAudioStateRef.current = null
      setAudioTrack(null)
      setAudioState(null)
      setFolderPlaylist(null)
      setPendingDurationPlaylist(null)
      setQueueTracks([])
      setSelectionPending(false)
      setAudioBusy(false)
      clearPresentationTrack('error')
      setStartupRestoreReady(true)
      console.warn('恢复上次播放超时')
    }, 15_000)
    return () => window.clearTimeout(watchdog)
  }, [clearPresentationTrack, clearSavedPlaybackSession, savedSession])

  useEffect(() => {
    if (!sessionRestorePendingRef.current || sessionRestoreStartedRef.current) return
    const saved = savedSessionRef.current
    if (!saved) return
    // This effect owns one restore transaction. Settle its registry dependency
    // before issuing any native request, so a late registry result cannot run
    // cleanup halfway through restoring another source and abandon its queue.
    if (playlistRestorePending || streamsLoading) return
    sessionRestoreStartedRef.current = true
    if (selectionRequestIdRef.current !== 0) {
      sessionRestorePendingRef.current = false
      setStartupRestoreReady(true)
      return
    }
    let disposed = false
    const cancelled = () => disposed || startupRestoreTimedOutRef.current
    let restoredPlaylist: AudioFolderPlaylist | null = null
    let restoreSelectionId: number | null = null
    void (async () => {
      try {
        // Let StrictMode's mount cleanup run before issuing a native command.
        await Promise.resolve()
        if (cancelled()) return
        const behavior = libraryPreferences()
        const resume = saved.wasPlaying && behavior['启动与恢复/启动时恢复播放'] === true
        const external = isExternalPath(saved.sourcePath)
        const wait = external || (resume && behavior['启动与恢复/等待存储就绪'] === true && !isStreamSource(saved))
        if (wait) {
          waitingForStorageRef.current = true
          const interrupted = () => cancelled() || selectionRequestIdRef.current !== 0
          const ready = await waitForStartupStorage(saved.sourcePath, interrupted)
          if (interrupted()) return
          if (!ready) {
            toast.error('存储未就绪，已保留上次播放记录')
            return
          }
          // The first download may still fail after a successful directory scan.
          waitingForStorageRef.current = external
        }
        let folderMode = saved.playlist.folderMode
        if (saved.playlist.sourceKind === 'folder' && !folderMode) {
          // Older snapshots did not record whether this was a recursive library
          // queue or the siblings of a file opened directly. The registered
          // library roots disambiguate those existing sessions.
          try {
            const libraryFolders = await getLibraryFolders()
            folderMode = libraryFolders.roots.some((root) => normalizeAudioSourcePath(root.path)
              === normalizeAudioSourcePath(saved.playlist.sourcePath)) ? 'library' : 'file'
          } catch {
            // Prefer the recursive source when the registry cannot be read: it
            // still contains a nested All Songs selection.
            folderMode = 'library'
          }
        }
        let playlist = saved.playlist.sourceKind === 'custom'
          ? (saved.playlist.customPlaylist && isPersistedCustomPlaylist(saved.playlist.customPlaylist)
            ? sessionPlaylistDescriptorsRef.current.get(playlistScope(saved.playlist.customPlaylist)) ?? saved.playlist.customPlaylist
            : saved.playlist.customPlaylist ?? null)
          : saved.playlist.sourceKind === 'm3u8' || saved.playlist.sourceKind === 'streams'
            ? sessionPlaylistDescriptorsRef.current.get(`${saved.playlist.sourceKind}\u0000${normalizeAudioSourcePath(saved.playlist.sourcePath)}`) ?? null
            : folderMode === 'file'
              ? await listAudioFolderTracks(saved.sourcePath)
              : await scanSelectedFolder(saved.playlist.sourcePath)
        if (cancelled() || selectionRequestIdRef.current !== 0) return
        // The registry may have marked the track offline before the drive mounted.
        if (wait && playlist?.sourceKind === 'm3u8' && !playlist.tracks.some(item =>
          item.available && normalizeAudioSourcePath(item.sourcePath) === normalizeAudioSourcePath(saved.sourcePath))) {
          const scope = playlistScope(playlist)
          playlist = (await getLibraryPlaylists()).find(item => playlistScope(item) === scope) ?? null
          if (cancelled() || selectionRequestIdRef.current !== 0) return
          if (playlist) {
            sessionPlaylistDescriptorsRef.current.set(scope, playlist)
            const refreshed = playlist
            setSessionPlaylists(previous => previous.map(item => playlistScope(item) === scope ? refreshed : item))
          }
        }
        if (playlist?.sourceKind === 'folder' && folderMode !== 'file') {
          libraryPlaylistObjectsRef.current.add(playlist)
        }
        const occurrence = (playlist as PlaybackQueuePlaylist | null)?.libraryQueueEntryIds ? playlist?.tracks[playlist.selectedIndex] : undefined
        const target = occurrence && normalizeAudioSourcePath(occurrence.sourcePath) === normalizeAudioSourcePath(saved.sourcePath) ? occurrence : playlist?.tracks.find((item) => normalizeAudioSourcePath(item.sourcePath)
          === normalizeAudioSourcePath(saved.sourcePath))
        if (!playlist || playlist.sourceKind !== saved.playlist.sourceKind
          || normalizeAudioSourcePath(playlist.sourcePath) !== normalizeAudioSourcePath(saved.playlist.sourcePath)
          || !target?.available) {
          if (!external) clearSavedPlaybackSession()
          return
        }
        if ((playlist as PlaybackQueuePlaylist).libraryQueueEntryIds) { libraryQueueCursorRef.current = { scope: playlistScope(playlist), index: playlist.selectedIndex }; setCurrentQueueEntryId((playlist as PlaybackQueuePlaylist).libraryQueueEntryIds?.[playlist.selectedIndex] ?? null) }
        restoredPlaylist = playlist
        audioStateRequestGenerationRef.current += 1
        const loading = loadFolderAudioTrack(target, false, true, playlistScope(playlist), undefined, undefined, undefined,
          playbackQueueOrigin(playlist)?.allSongsSort)
        restoreSelectionId = selectionRequestIdRef.current
        const loaded = await loading
        if (cancelled() || selectionRequestIdRef.current !== restoreSelectionId) return
        if (!loaded || latestAudioStateRef.current?.currentTrackId !== target.id) {
          throw new Error('上次播放的歌曲未能加载')
        }
        const positionMs = isStreamSource(target) ? 0 : Math.min(saved.positionMs, latestAudioStateRef.current.durationMs ?? saved.positionMs)
        const positioned = isStreamSource(target) ? latestAudioStateRef.current : await seekAudio(positionMs)
        if (cancelled() || selectionRequestIdRef.current !== restoreSelectionId
          || positioned.currentTrackId !== target.id) return
        applyAudioState(positioned, false, true)
        if (saved.volume !== volumeScalarToPercent(positioned.volume)) {
          const adjusted = await setAudioVolume(volumePercentToScalar(saved.volume))
          if (cancelled() || selectionRequestIdRef.current !== restoreSelectionId) return
          applyAudioState(adjusted)
        }
        // Confirm the position and volume before allowing opt-in playback.
        const pausedState = await pauseAudio()
        if (cancelled() || selectionRequestIdRef.current !== restoreSelectionId
          || pausedState.currentTrackId !== target.id) return
        if (pausedState.phase !== 'paused' || !isStreamSource(target) && Math.abs(pausedState.positionMs - positionMs) > 1000) {
          throw new Error('上次播放的暂停状态或进度未能确认')
        }
        applyAudioState(pausedState)
        if (cancelled() || selectionRequestIdRef.current !== restoreSelectionId) return
        activatePlaylistScope(playlist)
        const restoredOrigin = playbackQueueOrigin(playlist)
        const reverse = restoredOrigin?.allSongsShuffleReverse
        if (restoredOrigin && reverse !== undefined) {
          // The saved descriptors use the direction applied at launch.
          // Reconstitute canonical ranks so the current preference applies once.
          const order = playlist.tracks.map(track => track.id)
          setLibraryShuffleOrder({ kind: restoredOrigin.kind, order: reverse ? order.reverse() : order })
        }
        setQueueOpen(saved.queueOpen)
        setVolume(saved.volume)
        confirmedVolumeRef.current = saved.volume
        waitingForStorageRef.current = false
        if (resume) startupResumeIdRef.current = restoreSelectionId
      } catch (error) {
        if (!cancelled() && selectionRequestIdRef.current === (restoreSelectionId ?? 0)) {
          if (!waitingForStorageRef.current) clearSavedPlaybackSession()
          else toast.error('无法检查存储：' + String(error))
          console.warn('恢复上次播放失败', error)
          // A partially restored native track must never become the first
          // visible loading frame. If possible, expose its confirmed paused
          // state; otherwise settle on the error view.
          const currentTrackId = latestAudioStateRef.current?.currentTrackId
          if (currentTrackId && restoredPlaylist) {
            try {
              const pausedState = await pauseAudio()
              if (cancelled() || selectionRequestIdRef.current !== restoreSelectionId) return
              if (pausedState.phase === 'paused' && pausedState.currentTrackId === currentTrackId) {
                applyAudioState(pausedState)
                activatePlaylistScope(restoredPlaylist)
                return
              }
            } catch (pauseError) {
              console.warn('恢复失败后暂停歌曲也失败', pauseError)
            }
          }
          clearPresentationTrack('error')
        }
      } finally {
        if (!cancelled()) {
          sessionRestorePendingRef.current = false
          setStartupRestoreReady(true)
        }
      }
    })()
    return () => {
      disposed = true
      if (sessionRestorePendingRef.current) sessionRestoreStartedRef.current = false
    }
  }, [
    activatePlaylistScope,
    applyAudioState,
    clearPresentationTrack,
    clearSavedPlaybackSession,
    loadFolderAudioTrack,
    playlistRestorePending,
    streamsLoading,
  ])

  // Use the committed paused state as the transport rollback point.
  const resumeStartup = useEffectEvent(() => {
    const id = startupResumeIdRef.current
    startupResumeIdRef.current = null
    if (id !== null && id === selectionRequestIdRef.current) resumePausedTrack()
  })
  useEffect(() => {
    if (startupRestoreReady) resumeStartup()
  }, [startupRestoreReady])

  useEffect(() => () => visualTimelineClock.dispose(), [visualTimelineClock])

  useEffect(() => {
    trackDetailsHandlerRef.current = applyTrackDetails
  }, [applyTrackDetails])

  useEffect(() => {
    if (detailsPending || !currentTrackId) return
    let cancelled = false
    queueMicrotask(() => {
      if (!cancelled) prefetchAdjacentPlaylistTracks(currentTrackId)
    })
    return () => { cancelled = true }
  }, [currentTrackId, detailsPending, prefetchAdjacentPlaylistTracks])

  useEffect(() => {
    trackDetailsListenerActiveRef.current = true
    void ensureTrackDetailsListener()
      .catch((error: unknown) => {
        if (trackDetailsListenerActiveRef.current) {
          console.error('Failed to listen for audio track details', error)
        }
      })

    return () => {
      trackDetailsListenerActiveRef.current = false
      streamDetailsIdentityRef.current = null
      deferredStreamAuthorRef.current = null
      trackDetailsListenerEpochRef.current += 1
      trackDetailsUnlistenRef.current?.()
      trackDetailsUnlistenRef.current = null
      trackDetailsListenerPromiseRef.current = null
    }
  }, [ensureTrackDetailsListener])

  useEffect(() => {
    const generation = audioState?.generation
    if (!audioState?.gapless || generation == null || audioState.phase !== 'playing'
      || !folderPlaylist || !currentTrackId || audioState.currentTrackId !== currentTrackId
      || shuffleMode !== 'none' || repeatMode === 'single-song' || nextEntry.current
      || libraryQueue !== libraryQueueRef.current || getPageShuffleSession(folderPlaylist,currentTrackId)) return
    const index = folderPlaylist.tracks.findIndex(track => track.id===currentTrackId)
    if (index<0) return
    const next = folderPlaylist.tracks[repeatMode==='repeat-one'?index:index+1]
    if (!next || isStreamSource(next) || resumeTime(normalizeAudioSourcePath(next.sourcePath))) return
    const schedule = (path:string|null) => {
      void queueGapless(generation,path).catch(error => console.warn('无法安排连续播放',error))
    }
    schedule(next.sourcePath)
    const cancel = () => schedule(null)
    window.addEventListener('spmusic-audio',cancel)
    return () => {
      window.removeEventListener('spmusic-audio',cancel)
      cancel()
    }
  },[audioState?.generation,audioState?.gapless,audioState?.phase,audioState?.currentTrackId,
    currentTrackId,folderPlaylist,shuffleMode,repeatMode,libraryQueue,getPageShuffleSession])

  const advanced = useRef<number | null>(null)
  const preloaded = useRef<number | null>(null)
  useEffect(() => {
    if (audioState?.phase !== 'playing' || !folderPlaylist || !currentTrackId || !audioState.durationMs
      || audioState.transportTransition || timelineInteraction !== 'following' || repeatMode==='single-song') return
    const {generation,advanceMs=0,preloadMs=0,durationMs,positionMs,playbackRate=1} = audioState
    if (generation===null || (!advanceMs && !preloadMs)) return
    const remaining = (durationMs-positionMs)/playbackRate
    const advance = Math.min(advanceMs,durationMs/(2*playbackRate))
    const active = () => latestAudioStateRef.current?.generation===generation && latestAudioStateRef.current.phase==='playing'
    const prime = preloadMs && preloaded.current!==generation ? window.setTimeout(() => {
      if (!active()) return
      const index = folderPlaylist.tracks.findIndex(t=>t.id===currentTrackId)
      const next = folderPlaylist.tracks[index+1]?.sourcePath
      if (index<0 || !next || isStreamSource({sourcePath:next})) return
      preloaded.current = generation
      void preloadAudio(next).catch(error => console.warn('音轨预读失败',error))
    }, Math.max(0,remaining-advance-preloadMs)) : undefined
    const next = advance && advanced.current!==generation ? window.setTimeout(() => {
      if (!active() || advanced.current===generation) return
      advanced.current = generation
      void changeFolderTrack(1,true)
    }, Math.max(0,remaining-advance)) : undefined
    return () => { window.clearTimeout(next); window.clearTimeout(prime) }
  },[audioState,changeFolderTrack,currentTrackId,folderPlaylist,repeatMode,timelineInteraction])

  useEffect(() => {
    if (
      audioState?.phase !== 'ended'
      || !folderPlaylist
      || !currentTrackId
      || endingTrackRef.current === currentTrackId
    ) return

    const advance = () => {
      endingTrackRef.current = currentTrackId
      void changeFolderTrack(1, true)
    }
    if (!audioState.gapMs) { advance(); return }
    const timer = window.setTimeout(advance,audioState.gapMs)
    return () => window.clearTimeout(timer)
  }, [audioState?.phase, audioState?.gapMs, changeFolderTrack, currentTrackId, folderPlaylist])

  useEffect(() => {
    if (audioState?.phase !== 'playing' || timelineInteraction !== 'following') return
    const intervalId = window.setInterval(() => {
      const requestGeneration = audioStateRequestGenerationRef.current
      const requestTrackId = latestAudioStateRef.current?.currentTrackId ?? null
      void getAudioState()
        .then((nextAudioState) => {
          if (
            requestGeneration === audioStateRequestGenerationRef.current
            && requestTrackId === (latestAudioStateRef.current?.currentTrackId ?? null)
            && nextAudioState.currentTrackId === requestTrackId
          ) applyAudioState(nextAudioState)
        })
        .catch((error: unknown) => {
          if (requestGeneration === audioStateRequestGenerationRef.current) commitAudioError(commandError(error))
        })
    }, 500)
    return () => window.clearInterval(intervalId)
  }, [applyAudioState, audioState?.phase, commitAudioError, timelineInteraction])

  useEffect(() => {
    if (audioState?.phase !== 'playing' || timelineInteraction !== 'following') return

    let intervalId: number | null = null
    const updateVisualClock = () => {
      const anchor = timelineAnchorRef.current
      const currentState = latestAudioStateRef.current
      if (currentState?.phase !== 'playing' || anchor.trackId !== currentState.currentTrackId) return

      const now = window.performance.now()
      const durationSeconds = currentState.durationMs != null
        ? currentState.durationMs / 1000
        : Number.POSITIVE_INFINITY
      const positionSeconds = Math.min(
        anchor.positionSeconds + Math.max(0, now - anchor.at) / 1000 * (currentState.playbackRate ?? 1),
        durationSeconds,
      )
      timelinePositionRef.current = positionSeconds
      visualTimelineClock.setPositionSeconds(Math.max(0,positionSeconds-(currentState.outputDelayMs ?? 0)/1000))
    }

    const stopPublishing = () => {
      if (intervalId === null) return
      window.clearInterval(intervalId)
      intervalId = null
    }
    const startPublishing = () => {
      if (document.hidden || intervalId !== null) return
      updateVisualClock()
      intervalId = window.setInterval(updateVisualClock, 100)
    }
    const handleVisibilityChange = () => {
      if (document.hidden) stopPublishing()
      else startPublishing()
    }

    document.addEventListener('visibilitychange', handleVisibilityChange)
    startPublishing()
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      stopPublishing()
    }
  }, [audioState?.phase, timelineInteraction, visualTimelineClock])

  async function openAndMaybePlay(autoplay: boolean) {
    if (
      audioSelectionInProgressRef.current
      || transportOperationInProgress()
      || timelineInteractionRef.current === 'seeking'
    ) return
    seekRequestIdRef.current += 1
    audioStateRequestGenerationRef.current += 1
    timelineInteractionRef.current = 'following'
    setTimelineInteraction('following')
    seekTargetGuardRef.current = null
    const selectionRequestId = beginTrackSelection(null, null)

    try {
      const source = await openAudioSource()
      if (!selectionIsCurrent(selectionRequestId)) return
      if (source.kind === 'playlist') {
        await loadFolderPlaylistSelection(source.playlist, autoplay, selectionRequestId)
        endingTrackRef.current = null
        return
      }

      const nextAudioTrack = source.track
      recordAcceptedTrackSelectionActivity()
      // The single-file path replaces the placeholder selection created above
      // instead of going through beginTrackSelection(target...). Keep both
      // cursors aligned with that replacement so the request remains current
      // when the playback command resolves.
      logicalCursorTrackIdRef.current = nextAudioTrack.id
      desiredAudioTrackIdRef.current = nextAudioTrack.id
      pendingSelectionRef.current = {
        requestId: selectionRequestId,
        targetTrackId: nextAudioTrack.id,
        sourcePath: nextAudioTrack.sourcePath,
        targetScope: null,
        previousGeneration: latestAudioStateRef.current?.generation ?? null,
        generation: null,
        usesLoadAndPlay: false,
        commandConfirmed: true,
        detailsSettled: true,
        replacementStarted: pendingSelectionRef.current?.replacementStarted ?? false,
        loadedTrackId: nextAudioTrack.id,
        previousPresentationTrack: pendingSelectionRef.current?.previousPresentationTrack ?? presentationTrackRef.current,
        previousArtwork: pendingSelectionRef.current?.previousArtwork ?? presentationArtworkRef.current,
        previousDetailsPending: pendingSelectionRef.current?.previousDetailsPending ?? detailsPendingRef.current,
        previousSourcePath: pendingSelectionRef.current?.previousSourcePath ?? null,
        previousAudioTrack: pendingSelectionRef.current?.previousAudioTrack ?? null,
      }
      audioTrackRequestIdRef.current += 1
      audioTrackRequestTrackIdRef.current = null
      audioTrackRef.current = nextAudioTrack
      setAudioTrack(nextAudioTrack)

      const confirmedAudioState = autoplay ? await playAudio({ restart: true }) : await getAudioState()
      if (!selectionIsCurrent(selectionRequestId, nextAudioTrack.id)) return
      if (confirmedAudioState.currentTrackId !== nextAudioTrack.id) {
        const mismatchError = commandError(new Error('Audio selection target mismatch'))
        applyAudioState(confirmedAudioState)
        pendingSelectionRef.current = null
        clearPresentationTrack('error')
        commitAudioError(mismatchError)
        return
      }
      applyAudioState(confirmedAudioState)
      if (!selectionIsCurrent(selectionRequestId, nextAudioTrack.id)) return
      pendingSelectionRef.current = null

      let nextFolderPlaylist: AudioFolderPlaylist
      try {
        nextFolderPlaylist = await listAudioFolderTracks(nextAudioTrack.sourcePath)
      } catch {
        nextFolderPlaylist = singleTrackFolderPlaylist(nextAudioTrack)
      }
      if (
        selectionRequestIdRef.current !== selectionRequestId
        || pendingSelectionRef.current !== null
        || latestAudioStateRef.current?.currentTrackId !== nextAudioTrack.id
        || audioTrackRef.current?.id !== nextAudioTrack.id
      ) return
      activatePlaylistScope(nextFolderPlaylist)
      prefetchAdjacentPlaylistTracks(nextAudioTrack.id)
      endingTrackRef.current = null
    } catch (error) {
      settleSelectionFailure(selectionRequestId, commandError(error))
    } finally {
      if (selectionRequestIdRef.current === selectionRequestId) {
        audioSelectionInProgressRef.current = false
        setSelectionPending(false)
        setAudioBusy(false)
      }
    }
  }

  function requestRealAudioSeek(nextProgress: number) {
    recentTrackerRef.current.breakBaseline()
    const clampedProgress = Math.min(Math.max(nextProgress, 0), duration)
    const positionMs = Math.round(clampedProgress * 1000)
    const requestTrackId = latestAudioStateRef.current?.currentTrackId
    if (!requestTrackId) return
    const seekGeneration = latestAudioStateRef.current?.generation
    const requestId = seekRequestIdRef.current + 1
    seekRequestIdRef.current = requestId
    audioStateRequestGenerationRef.current += 1
    timelineInteractionRef.current = 'seeking'
    setTimelineInteraction('seeking')
    timelinePositionRef.current = clampedProgress
    visualTimelineClock.setPositionSeconds(clampedProgress)
    setTimelinePosition(clampedProgress)
    seekTargetGuardRef.current = {
      trackId: requestTrackId,
      positionMs,
      expiresAt: window.performance.now() + 900,
    }
    commitAudioError(null)
    let seekSucceeded = false
    void seekAudio(positionMs)
      .then((nextAudioState) => {
        if (
          seekRequestIdRef.current === requestId
          && (latestAudioStateRef.current?.currentTrackId ?? null) === requestTrackId
          && nextAudioState.currentTrackId === requestTrackId
          && latestAudioStateRef.current?.generation === seekGeneration
          && nextAudioState.generation === seekGeneration
        ) {
          seekSucceeded = true
          applyAudioState(nextAudioState, false, true)
        }
      })
      .catch((error: unknown) => {
        if (
          seekRequestIdRef.current === requestId
          && (latestAudioStateRef.current?.currentTrackId ?? null) === requestTrackId
        ) commitAudioError(commandError(error))
      })
      .finally(() => {
        if (
          seekRequestIdRef.current !== requestId
          || (latestAudioStateRef.current?.currentTrackId ?? null) !== requestTrackId
        ) return

        timelineInteractionRef.current = 'following'
        setTimelineInteraction('following')
        const latestState = latestAudioStateRef.current
        if (latestState && latestState.currentTrackId === requestTrackId) {
          const guardedPosition = seekSucceeded && seekTargetGuardRef.current?.positionMs === positionMs
            ? positionMs / 1000
            : latestState.positionMs / 1000
          if (!seekSucceeded) seekTargetGuardRef.current = null
          timelineAnchorRef.current = {
            positionSeconds: guardedPosition,
            at: window.performance.now(),
            trackId: requestTrackId,
          }
          timelinePositionRef.current = guardedPosition
          visualTimelineClock.setPositionSeconds(guardedPosition)
          setTimelinePosition(guardedPosition)
        }
      })
  }

  function startProgressPreview() {
    if (
      audioSelectionInProgressRef.current
      || transportOperationInProgress()
      || !track
      || duration <= 0
      || timelineInteractionRef.current === 'seeking'
    ) return
    setBookmarkProgressMotion(null)
    seekRequestIdRef.current += 1
    audioStateRequestGenerationRef.current += 1
    timelineInteractionRef.current = 'previewing'
    setTimelineInteraction('previewing')
    seekTargetGuardRef.current = null
  }

  function setProgress(nextProgress: number) {
    if (
      audioSelectionInProgressRef.current
      || transportOperationInProgress()
      || !track
      || duration <= 0
      || timelineInteractionRef.current === 'seeking'
    ) return
    if (timelineInteractionRef.current !== 'previewing') startProgressPreview()
    const clampedProgress = Math.min(Math.max(nextProgress, 0), duration)
    timelinePositionRef.current = clampedProgress
    visualTimelineClock.setPositionSeconds(clampedProgress)
  }

  function cancelProgressPreview() {
    if (timelineInteractionRef.current !== 'previewing') return
    audioStateRequestGenerationRef.current += 1
    timelineInteractionRef.current = 'following'
    setTimelineInteraction('following')
    const state = latestAudioStateRef.current
    if (!state) return
    const anchor = timelineAnchorRef.current
    const positionSeconds = anchor.trackId === state.currentTrackId
      ? anchor.positionSeconds
        + (state.phase === 'playing' ? Math.max(0, window.performance.now() - anchor.at) / 1000 * (state.playbackRate ?? 1) : 0)
      : state.positionMs / 1000
    const clampedPosition = Math.min(Math.max(positionSeconds, 0), (state.durationMs ?? Number.POSITIVE_INFINITY) / 1000)
    timelineAnchorRef.current = {
      positionSeconds: clampedPosition,
      at: window.performance.now(),
      trackId: state.currentTrackId,
    }
    timelinePositionRef.current = clampedPosition
    visualTimelineClock.setPositionSeconds(clampedPosition)
    setTimelinePosition(clampedPosition)
  }

  function commitProgress(nextProgress: number) {
    endingTrackRef.current = null
    if (
      !audioSelectionInProgressRef.current
      && !transportOperationInProgress()
      && track
      && duration > 0
    ) requestRealAudioSeek(nextProgress)
  }

  function resumeFromTray() {
    if (libraryPreferences()['启动与恢复/从托盘恢复时继续播放'] === true) resumePausedTrack()
  }

  function resumePausedTrack() {
    if (sessionRestorePendingRef.current || audioSelectionInProgressRef.current
      || transportOperationInProgress() || timelineInteractionRef.current === 'seeking'
      || !track || !currentTrackId || latestAudioStateRef.current?.currentTrackId !== currentTrackId
      || latestAudioStateRef.current.phase !== 'paused') return
    queueTransportRequest({ phase: 'playing', restart: false })
  }

  function togglePlayback() {
    if (
      audioSelectionInProgressRef.current
      || transportOperationInProgress()
      || timelineInteractionRef.current === 'seeking'
    ) return
    if (!track || !currentTrackId) {
      void openAndMaybePlay(true)
      return
    }

    const targetPhase: TransportIntentPhase = playing ? 'paused' : 'playing'
    const currentVisualPosition = visualTimelineClock.getPositionSeconds()
    queueTransportRequest({
      phase: targetPhase,
      restart: targetPhase === 'playing' && duration > 0 && currentVisualPosition >= duration,
    })
  }

  const setTrackRating = useCallback((trackId: string, rating: TrackRating) => {
    if (!trackId.trim() || !Number.isInteger(rating) || rating < 0 || rating > 5) return
    const next = updateTrackRating(ratingsRef.current, trackId, rating)
    ratingsRef.current = next
    setRatingsByTrackId(next)
    try { writeTrackRatings(next) }
    catch { toast.error('评分保存失败，当前评分仅在本次会话中保留。请检查本地存储后重试。', { id: 'track-rating-save-failed' }) }
  }, [])
  const toggleTrackFeedback = useCallback((trackId: string, feedback: TrackFeedback) => {
    const rating = feedback === 'liked' ? 5 : 1
    const current = Object.hasOwn(ratingsRef.current, trackId) ? ratingsRef.current[trackId] : 0
    setTrackRating(trackId, current === rating ? 0 : rating)
  }, [setTrackRating])

  function changeVolume(nextVolume: number) {
    if (
      audioSelectionInProgressRef.current
      || transportOperationInProgress()
      || timelineInteractionRef.current === 'seeking'
    ) return
    const safeVolume = Math.min(100, Math.max(0, Math.round(nextVolume)))
    setVolume(safeVolume)
    desiredVolumeRef.current = volumePercentToScalar(safeVolume)
    commitAudioError(null)
    if (volumeCommandRunningRef.current) return

    volumeCommandRunningRef.current = true
    setVolumeBusy(true)
    void runVolumeCommandQueue()
  }

  async function runVolumeCommandQueue() {
    let lastConfirmedVolume = confirmedVolumeRef.current
    try {
      while (desiredVolumeRef.current !== null) {
        const requestedVolume = desiredVolumeRef.current
        desiredVolumeRef.current = null
        const requestGeneration = audioStateRequestGenerationRef.current
        const nextAudioState = await setAudioVolume(requestedVolume)
        lastConfirmedVolume = volumeScalarToPercent(nextAudioState.volume)
        confirmedVolumeRef.current = lastConfirmedVolume
        if (desiredVolumeRef.current === null) {
          setVolume(lastConfirmedVolume)
          if (requestGeneration === audioStateRequestGenerationRef.current) applyAudioState(nextAudioState)
        }
      }
    } catch (error) {
      desiredVolumeRef.current = null
      setVolume(lastConfirmedVolume)
      commitAudioError(commandError(error))
    } finally {
      volumeCommandRunningRef.current = false
      setVolumeBusy(false)
    }
  }

  const selectQueueTrack = useCallback((trackId: string) => {
    if (
      transportOperationInProgress()
      || timelineInteractionRef.current === 'seeking'
      || !folderPlaylist
    ) return
    const targetIndex = playbackTrackIndex(trackId)
    if (targetIndex !== undefined) {
      const activeTrackId = latestAudioStateRef.current?.currentTrackId ?? audioTrackRef.current?.id
      const currentIndex = activeTrackId ? playbackTrackIndex(activeTrackId) ?? targetIndex : targetIndex
      const direction: Direction = targetIndex < currentIndex ? -1 : 1
      void loadPlaylistTrackOrSkip(folderPlaylist, targetIndex, true, direction, false, false, false, 'queue')
    }
  }, [playbackTrackIndex, folderPlaylist, loadPlaylistTrackOrSkip])

  const selectSessionPlaylistTrack = useCallback(async (scope: string, trackId: string) => {
    if (transportOperationInProgress()
      || timelineInteractionRef.current === 'seeking') return false
    const playlist = findPlaylistForScope(scope)
    const index = playlist?.tracks.findIndex((item) => item.id === trackId) ?? -1
    if (!playlist || index < 0) return false
    const expectedRequestId = selectionRequestIdRef.current + 1
    const loaded = await loadPlaylistTrackOrSkip(playlist, index, true, 1, false, false, false, 'queue')
    if (!loaded || selectionRequestIdRef.current !== expectedRequestId
      || latestAudioStateRef.current?.currentTrackId !== trackId) return false
    activatePlaylistScope(playlist)
    prefetchAdjacentPlaylistTracks(trackId)
    return true
  }, [findPlaylistForScope, loadPlaylistTrackOrSkip, activatePlaylistScope, prefetchAdjacentPlaylistTracks])

  const selectPlaybackQueueTrack = useCallback(async (selection: PlaybackQueueSelection, trackId: string,
    options?: {
      shuffleMode?: 'shuffle-all'
      repeatMode?: RepeatMode
      shuffleOrder?: readonly string[]
      autoplay?: boolean
      suppressCardFlip?: boolean
      categoryContext?: PlaybackCategoryContext
      preserveCategorySession?: boolean
      sessionOrder?: readonly string[]
      sessionMode?: ActiveShuffleMode
      visualSource?: TrackSelectionVisualSource
      visualDirection?: Direction
      previewToken?: PreparedTrackCardPreview
      expected?: { trackId: string; generation: number | null; sequence: number; kind: 'highest-rated' | 'lowest-rated' }
    }) => {
    const expected = options?.expected
    if (expected && (latestAudioStateRef.current?.currentTrackId !== expected.trackId
      || latestAudioStateRef.current?.generation !== expected.generation
      || selectionActivitySequenceRef.current !== expected.sequence
      || playbackQueueOrigin(folderPlaylistRef.current)?.kind !== expected.kind)) return false
    if (transportOperationInProgress()
      || timelineInteractionRef.current === 'seeking') return false
    const resolvedSelection = resolveSelectionTracks(selection)
    if (!resolvedSelection) return false
    const { tracks, summaries, source } = resolvedSelection
    const index = tracks.findIndex((item) => item.id === trackId)
    if (index < 0) return false
    const id = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`
    const name = selection.kind === 'streams' ? '流' : selection.kind === 'lowest-rated' ? '最低评级' : selection.kind === 'highest-rated' ? '最高评级' : selection.kind === 'most-played' ? '最常播放' : selection.kind === 'long-tracks' ? '长' : selection.kind === 'recent-added' ? '最近添加' : selection.kind === 'recent-played' ? '最近播放' : selection.kind === 'all-songs' ? '所有歌曲' : playlistDisplayName(source!)
    const playlist: PlaybackQueuePlaylist = {
      sourceKind: 'custom', sourcePath: `queue:${selection.kind}:${id}`,
      sourceName: name, directoryPath: '', directoryName: name, selectedIndex: index, tracks,
      playbackQueue: selection.kind !== 'playlist' ? { kind: selection.kind,
        ...(hasSongSortOptions(selection.kind) && selection.allSongsSort ? { allSongsSort: selection.allSongsSort } : {}),
        ...(hasSongSortOptions(selection.kind) && selection.allSongsSort === 'random' && selection.allSongsShuffleReverse !== undefined
          ? { allSongsShuffleReverse: selection.allSongsShuffleReverse } : {}) }
        : { kind: 'playlist', sourceScope: selection.sourceScope,
          ...(source?.sourceKind === 'custom' && !playbackQueueOrigin(source)
            ? { sourcePlaylist: { ...source, tracks: source.tracks.map((item) => ({ ...item })) } } : {}) },
    }
    if (options?.suppressCardFlip) {
      trackCardPreviewIdRef.current += 1
      preparedTrackCardPreviewRef.current = null
      artworkPrefetchGenerationRef.current += 1
      artworkPrefetchKeyRef.current = null
      setArtworkPrefetchCandidates([])
      setSelectionVisualIntent(null)
    }
    const expectedRequestId = selectionRequestIdRef.current + 1
    const visualSource = options?.visualSource ?? (options?.suppressCardFlip ? undefined : 'queue')
    const visualDirection = options?.visualDirection ?? 1
    const loaded = await loadPlaylistTrackOrSkip(
      playlist,
      index,
      options?.autoplay ?? true,
      visualDirection,
      false,
      false,
      false,
      visualSource,
      options?.previewToken,
    )
    if (!loaded || selectionRequestIdRef.current !== expectedRequestId
      || latestAudioStateRef.current?.currentTrackId !== trackId) return false
    const priorShuffle = pageShuffleSessionRef.current
    const hasCategoryContext = Boolean(options?.categoryContext && options.categoryContext.categories.length >= 2)
    const preserveContext = hasCategoryContext || Boolean(options?.preserveCategorySession)
    activatePlaylistScope(playlist, summaries, preserveContext)
    if (hasCategoryContext && options?.categoryContext) {
      categoryPlaybackContextRef.current = options.categoryContext
      if (!options.preserveCategorySession) {
        categoryShuffleSessionRef.current = null
        globalFlatShuffleSessionRef.current = null
        pageShuffleScopeLockedRef.current = false
      }
    } else if (!options?.preserveCategorySession) {
      categoryPlaybackContextRef.current = null
      categoryShuffleSessionRef.current = null
      globalFlatShuffleSessionRef.current = null
      pageShuffleScopeLockedRef.current = false
    }
    if (options?.shuffleMode && options.repeatMode && options.shuffleOrder) {
      trackCardPreviewIdRef.current += 1
      preparedTrackCardPreviewRef.current = null
      artworkPrefetchGenerationRef.current += 1
      artworkPrefetchKeyRef.current = null
      setArtworkPrefetchCandidates([])
      pageShuffleScopeLockedRef.current = true
      setShuffleMode(options.shuffleMode)
      setRepeatMode(options.repeatMode)
      pageShuffleSessionRef.current = { scope: playlistScope(playlist), mode: options.shuffleMode, order: options.shuffleOrder }
      if (hasSongSortOptions(selection.kind) && selection.allSongsSort !== 'random') setLibraryShuffleOrder({ kind: selection.kind, order: options.shuffleOrder })
    } else if (!options?.preserveCategorySession && libraryPreferences()['随机播放/不随机播放']) {
      setShuffleMode('none')
      pageShuffleSessionRef.current = null
    } else if (!options?.sessionOrder && priorShuffle && tracks.length >= 100
      && libraryPreferences()['随机播放/大型列表无需重新随机化'] !== false
      && priorShuffle.order.length === tracks.length) {
      const ids = new Set(tracks.map(track=>track.id))
      if (priorShuffle.order.every(id=>ids.has(id))) pageShuffleSessionRef.current = {...priorShuffle,scope:playlistScope(playlist)}
      prefetchAdjacentPlaylistTracks(trackId)
    } else if (options?.sessionOrder?.length && options?.sessionMode) {
      pageShuffleSessionRef.current = { scope: playlistScope(playlist), mode: options.sessionMode, order: options.sessionOrder }
      prefetchAdjacentPlaylistTracks(trackId)
    } else {
      prefetchAdjacentPlaylistTracks(trackId)
    }
    return true
  }, [activatePlaylistScope, loadPlaylistTrackOrSkip, prefetchAdjacentPlaylistTracks, resolveSelectionTracks])
  selectPlaybackQueueTrackRef.current = selectPlaybackQueueTrack

  function createBookmark() {
    const state = latestAudioStateRef.current
    const current = audioTrackRef.current
    if (!current || !state || state.currentTrackId !== current.id || audioSelectionInProgressRef.current
      || transportOperationInProgress() || timelineInteractionRef.current !== 'following') return false
    const positionMs = Math.round(Math.max(0, Math.min(state.durationMs ?? Infinity, visualTimelineClock.getPositionSeconds() * 1000)))
    const entry: BookmarkEntry = { id: crypto.randomUUID(), sourcePath: normalizeAudioSourcePath(current.sourcePath),
      positionMs, createdAt: Date.now(), sort: Math.max(0, ...bookmarksRef.current.map(item => item.sort)) + 1 }
    try {
      const next = [...bookmarksRef.current, entry]
      writeBookmarks(next)
      bookmarksRef.current = next
      setBookmarks(next)
      toast.success('已添加书签')
      return true
    } catch { toast.error('书签保存失败，请检查本地存储后重试。'); return false }
  }

  function deleteBookmarks(ids: readonly string[]) {
    try {
      const deleted = new Set(ids)
      const next = bookmarksRef.current.filter(item => !deleted.has(item.id))
      writeBookmarks(next)
      bookmarksRef.current = next
      setBookmarks(next)
      return true
    } catch { toast.error('书签删除失败，请重试。'); return false }
  }

  async function restoreBookmark(bookmark: BookmarkEntry, item: { scope: string; trackId: string; sourcePath: string }) {
    if (audioSelectionInProgressRef.current || transportOperationInProgress()
      || timelineInteractionRef.current !== 'following' || !bookmarksRef.current.some(entry => entry.id === bookmark.id)) return false
    const playlist = findPlaylistForScope(item.scope)
    const descriptor = playlist?.tracks.find(track => track.id === item.trackId
      && normalizeAudioSourcePath(track.sourcePath) === normalizeAudioSourcePath(bookmark.sourcePath))
    if (!playlist || !descriptor?.available) { toast.error('书签对应的歌曲不可用'); return false }
    const before = latestAudioStateRef.current
    const startRatio = before?.durationMs ? Math.min(1, Math.max(0,
      visualTimelineClock.getPositionSeconds() * 1000 / before.durationMs)) : 0
    const sameTrack = before?.currentTrackId === descriptor.id
      && normalizeAudioSourcePath(audioTrackRef.current?.sourcePath ?? '') === normalizeAudioSourcePath(descriptor.sourcePath)
    // A same-track bookmark is a seek, not a selection: retain the hydrated
    // title/artwork and the live transport phase. A new track uses the same
    // selection transaction and visual intent as queue/previous/next navigation.
    const loading = sameTrack ? null : loadFolderAudioTrack(descriptor, true, false,
      playlistScope(playlist), { direction: 1, source: 'queue' }, undefined, bookmark.positionMs)
    const requestId = selectionRequestIdRef.current
    const motionKey = `bookmark:${++bookmarkProgressSequenceRef.current}`
    setBookmarkProgressMotion({ key: motionKey, startRatio, targetPositionMs: bookmark.positionMs, ready: false })
    bookmarkRestoringRef.current = true
    setBookmarkRestoring(true)
    let restored = false
    try {
      if (loading) {
        if (!await loading || selectionRequestIdRef.current !== requestId
          || latestAudioStateRef.current?.currentTrackId !== descriptor.id) return false
        activatePlaylistScope(playlist)
        setBookmarkProgressMotion({ key: motionKey, startRatio, targetPositionMs: latestAudioStateRef.current.positionMs, ready: true })
        restored = true
        return true
      }
      const generation = before!.generation
      const current = () => selectionRequestIdRef.current === requestId
        && latestAudioStateRef.current?.currentTrackId === descriptor.id
        && latestAudioStateRef.current?.generation === generation
      const positionMs = Math.min(bookmark.positionMs, before!.durationMs ?? bookmark.positionMs)
      const seekRequestId = ++seekRequestIdRef.current
      audioStateRequestGenerationRef.current += 1
      recentTrackerRef.current.breakBaseline()
      timelineInteractionRef.current = 'seeking'
      setTimelineInteraction('seeking')
      seekTargetGuardRef.current = { trackId: descriptor.id, positionMs, expiresAt: window.performance.now() + 900 }
      const positioned = await seekAudio(positionMs)
      if (!current() || seekRequestIdRef.current !== seekRequestId
        || positioned.currentTrackId !== descriptor.id || positioned.generation !== generation) return false
      applyAudioState(positioned, false, true)
      if (Math.abs(positioned.positionMs - positionMs) > 1000) throw new Error('未能恢复书签位置')
      if (positioned.phase !== 'playing') {
        const playing = await playAudio({ restart: false })
        if (!current() || playing.currentTrackId !== descriptor.id || playing.generation !== generation) return false
        applyAudioState(playing)
      }
      setBookmarkProgressMotion({ key: motionKey, startRatio, targetPositionMs: positioned.positionMs, ready: true })
      restored = true
      return true
    } catch (error) {
      setBookmarkProgressMotion(null)
      if (sameTrack && selectionRequestIdRef.current === requestId) seekTargetGuardRef.current = null
      commitAudioError(commandError(error))
      toast.error('书签播放失败，请重试。')
      return false
    }
    finally {
      if (!restored) setBookmarkProgressMotion(motion => motion?.key === motionKey ? null : motion)
      if (sameTrack && selectionRequestIdRef.current === requestId) {
        timelineInteractionRef.current = 'following'
        setTimelineInteraction('following')
      }
      bookmarkRestoringRef.current = false
      setBookmarkRestoring(false)
      setTransportBusy(transportOperationInProgress())
    }
  }

  const shufflePlaybackQueue = useCallback(async (selection: PlaybackQueueSelection) => {
    if (audioSelectionInProgressRef.current || transportOperationInProgress()
      || timelineInteractionRef.current === 'seeking') return false
    const candidates: AudioFolderTrackRef[] = []
    const sources = new Map<string, Map<string, AudioFolderTrackRef>>()
    for (const entry of selection.entries) {
      let source = sources.get(entry.scope)
      if (!source) {
        const playlist = findPlaylistForScope(entry.scope)
        if (!playlist) return false
        const root = playlist.sourceKind === 'folder' ? folderSettingsRef.current?.roots.find(root => folderSelectionPath(root.path) === folderSelectionPath(playlist.sourcePath)) : undefined
        const libraryFolder = libraryPlaylistObjectsRef.current.has(playlist)
        if (libraryFolder && (!root || !isRootSelectionActive(root))) return false
        const candidates = libraryFolder && root ? projectSelectedFolder(playlist, root) : playlist
        source = new Map(candidates.tracks.map((item) => [item.id, item]))
        sources.set(entry.scope, source)
      }
      const descriptor = source.get(entry.trackId)
      // Reject stale page snapshots instead of falling back to the old queue.
      if (!descriptor) return false
      if (descriptor.available) candidates.push(descriptor)
    }
    if (!candidates.length) return false
    const order = hasSongSortOptions(selection.kind) && selection.allSongsSort === 'random'
      ? candidates.map(track => track.id) : createPageShuffleOrder(candidates, audioTrackRef.current?.sourcePath)
    const sample = Number(libraryPreferences()['随机播放/随机播放取样'] ?? 3)
    if (sample < 6 && !(hasSongSortOptions(selection.kind) && selection.allSongsSort === 'random')) {
      const counts = new Map(mostPlayedRef.current.map(entry=>[entry.sourcePath,entry.playCount]))
      const byId = new Map(candidates.map(track=>[track.id,counts.get(normalizeAudioSourcePath(track.sourcePath)) ?? 0]))
      // Preserve a random order within each sample, promoting its least played song.
      for (let i=0;i<order.length;i++) {
        let best=i
        for (let j=i+1;j<Math.min(order.length,i+7-sample);j++) {
          if ((byId.get(order[j]) ?? 0) < (byId.get(order[best]) ?? 0)) best=j
        }
        ;[order[i],order[best]]=[order[best],order[i]]
      }
    }
    return selectPlaybackQueueTrack(selection, order[0], {
      shuffleMode: 'shuffle-all', repeatMode: 'all-categories-until-stop', shuffleOrder: order,
    })
  }, [findPlaylistForScope, selectPlaybackQueueTrack])

  function refreshAudioState() {
    if (
      audioSelectionInProgressRef.current
      || transportOperationInProgress()
      || timelineInteractionRef.current === 'seeking'
    ) return
    const requestGeneration = audioStateRequestGenerationRef.current
    void getAudioState()
      .then((nextAudioState) => {
        if (requestGeneration === audioStateRequestGenerationRef.current) applyAudioState(nextAudioState)
      })
      .catch((error: unknown) => {
        if (requestGeneration === audioStateRequestGenerationRef.current) commitAudioError(commandError(error))
      })
  }

  function stopAudioPlayback() {
    if (
      audioSelectionInProgressRef.current
      || transportOperationInProgress()
      || timelineInteractionRef.current === 'seeking'
    ) return
    seekRequestIdRef.current += 1
    audioStateRequestGenerationRef.current += 1
    const requestGeneration = audioStateRequestGenerationRef.current
    const requestTrackId = latestAudioStateRef.current?.currentTrackId ?? null
    timelineInteractionRef.current = 'following'
    setTimelineInteraction('following')
    seekTargetGuardRef.current = null
    transportCommandRunningRef.current = true
    setTransportBusy(true)
    void stopAudio()
      .then((nextAudioState) => {
        if (
          requestGeneration === audioStateRequestGenerationRef.current
          && requestTrackId === (latestAudioStateRef.current?.currentTrackId ?? null)
          && nextAudioState.currentTrackId === requestTrackId
        ) applyAudioState(nextAudioState, true)
      })
      .catch((error: unknown) => {
        if (requestGeneration === audioStateRequestGenerationRef.current) commitAudioError(commandError(error))
      })
      .finally(() => {
        if (requestGeneration !== audioStateRequestGenerationRef.current) return
        transportCommandRunningRef.current = false
        setTransportBusy(false)
      })
  }

  const resolvePlaylistAddTracks = useCallback((snapshot: PlaylistAddSnapshot) => {
    const captured = playlistAddSnapshotsRef.current.get(snapshot)
    if (captured) return captured
    const scope = snapshot.scope === 'playlists' ? null : snapshot.scope
    const source = scope ? findPlaylistForScope(scope) : undefined
    const tracks = scope ? selectableSourceTracks(source) : [
      ...[...sessionPlaylistDescriptorsRef.current.values()].filter(item => !playbackQueueOrigin(item)).flatMap(selectableSourceTracks),
      ...selectedLibraryTracks(),
    ]
    const byKey = new Map(tracks.map(item => [scope ? item.id : normalizeAudioSourcePath(item.sourcePath), item]))
    return new Map([...new Set(snapshot.songKeys)].flatMap(key => {
      const track = byKey.get(key)
      return track ? [[key, track] as const] : []
    }))
  }, [findPlaylistForScope, selectableSourceTracks, selectedLibraryTracks])

  function commitQueue(entries: typeof libraryQueue, placement?: QueuePlacement, firstAdded?: string) {
    if (libraryQueuePendingCursorRef.current) { toast.error('正在切换歌曲，请稍后重试'); return false }
    if (!entries.length) return clearLibraryQueue()
    try { writeLibraryQueue(entries) } catch { toast.error('队列保存失败，请重试'); return false }
    libraryQueueRef.current = entries
    setLibraryQueue(entries)
    if (nextEntry.current && !entries.some(item => item.entryId === nextEntry.current)) nextEntry.current = null
    const active = folderPlaylistRef.current as PlaybackQueuePlaylist | null
    const next = placement === 'next' || placement === 'next-random'
    if (active?.libraryQueueEntryIds && active.playbackQueue?.kind === 'queue') {
      const ids = active.libraryQueueEntryIds
      const index = libraryQueueCursorRef.current?.index ?? active.selectedIndex
      const current = entries.findIndex(entry => entry.entryId === ids[index])
      const byId = new Map(ids.map((id, i) => [id, active.tracks[i]]))
      const tracks = entries.map(entry => byId.get(entry.entryId) ?? { ...entry.descriptor })
      const selectedIndex = current >= 0 ? current : Math.min(index, tracks.length - 1)
      if (current < 0) {
        setCurrentQueueEntryId(null)
        nextEntry.current = entries[selectedIndex].entryId
      }
      trackCardPreviewIdRef.current += 1
      preparedTrackCardPreviewRef.current = null
      libraryQueueCursorRef.current = { scope: playlistScope(active), index: selectedIndex }
      activatePlaylistScope({ ...active, tracks, selectedIndex, libraryQueueEntryIds: entries.map(entry => entry.entryId) } as PlaybackQueuePlaylist)
    } else if (next && firstAdded) nextEntry.current = firstAdded
    return true
  }

  function removeQueueEntries(ids: readonly string[]) {
    const removed = new Set(ids)
    const remaining = libraryQueueRef.current.filter(item => !removed.has(item.entryId))
    return remaining.length < libraryQueueRef.current.length && commitQueue(remaining)
  }

  function enqueueTracks(tracks: readonly AudioFolderTrackRef[], placement: QueuePlacement) {
    const added = appendLibraryQueue([], tracks)
    if (!added.length) { toast.error('没有可添加的歌曲'); return false }
    const prefs = libraryPreferences()
    const existing = libraryQueueRef.current
    const clear = prefs['队列/添加时总是清空'] || (!prefs['队列/添加时从不清空'] && existing.every(item => item.playedAt !== null) && !currentQueueEntryId)
    const next = clear ? [] : [...existing]
    const current = playbackQueueOrigin(folderPlaylistRef.current)?.kind === 'queue' ? next.findIndex(entry => entry.entryId === currentQueueEntryId) : -1
    const first = current >= 0 ? current + 1 : Math.max(0, next.findIndex(entry => entry.playedAt === null))
    if (placement === 'random') {
      for (const item of added) next.splice(first + Math.floor(Math.random() * (next.length - first + 1)), 0, item)
    } else {
      if (placement === 'next-random') for (let i = added.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1))
        ;[added[i], added[j]] = [added[j], added[i]]
      }
      next.splice(placement === 'end' ? next.length : first, 0, ...added)
    }
    const forceNext = placement.startsWith('next') && prefs['队列/下一首播放：开始队列'] !== false
    const start = forceNext ? '当前歌曲之后' : prefs['队列/开始播放队列'] ?? '当前歌曲之后'
    const firstId = start === '立即' || forceNext ? added[0].entryId : next.find(entry=>entry.playedAt === null)?.entryId
    if (!commitQueue(next, start === '立即' ? 'end' : 'next', firstId)) return false
    afterCategory.current = start !== '当前歌曲之后' && start !== '立即'
    if (start === '立即') void playLibraryQueue(added[0].entryId)
    toast.success('已添加 ' + added.length + ' 首歌曲到队列')
    return true
  }

  function addToLibraryQueue(snapshot: PlaylistAddSnapshot, placement: QueuePlacement = 'end') {
    if (libraryRestorePending || playlistRestorePending || deletePendingRef.current) return false
    const live = [...sessionPlaylistDescriptorsRef.current.values()].filter(source => !playbackQueueOrigin(source)).flatMap(selectableSourceTracks)
    const candidates = snapshot.scope ? selectableSourceTracks(findPlaylistForScope(snapshot.scope)) : [...selectedLibraryTracks(), ...live]
    const byKey = new Map(candidates.map(track => [snapshot.scope ? track.id : normalizeAudioSourcePath(track.sourcePath), track]))
    const tracks = [...new Set(snapshot.songKeys)].flatMap(key => { const track = byKey.get(key); return track ? [track] : [] })
    if (!tracks.length || tracks.length !== new Set(snapshot.songKeys).size) { toast.error('所选歌曲已变化，请重新选择'); return false }
    return enqueueTracks(tracks, placement)
  }
  function addCollectionsToLibraryQueue(scopes: readonly string[], placement: QueuePlacement = 'end') {
    const sources = scopes.map(findPlaylistForScope)
    if (!sources.length || sources.some(source => !source)) return false
    return enqueueTracks(sources.flatMap(source => selectableSourceTracks(source)), placement)
  }
  function clearLibraryQueue() {
    try { writeLibraryQueue([]) } catch { toast.error('队列清空失败，请检查本地存储后重试'); return false }
    libraryQueueClearEpochRef.current += 1
    nextEntry.current = null
    libraryQueueRef.current = []; setLibraryQueue([])
    libraryQueuePendingCursorRef.current = null
    const active = folderPlaylistRef.current as PlaybackQueuePlaylist | null
    if (active?.playbackQueue?.kind === 'queue') {
      trackCardPreviewIdRef.current += 1; preparedTrackCardPreviewRef.current = null
      libraryQueueCursorRef.current = null; libraryQueuePendingCursorRef.current = null; setCurrentQueueEntryId(null)
      activatePlaylistScope({ ...active, tracks: [], selectedIndex: 0, libraryQueueEntryIds: [] } as PlaybackQueuePlaylist)
      clearSavedPlaybackSession()
    }
    toast.success('已清空队列'); return true
  }
  async function playLibraryQueue(entryId?: string, shuffle = false, autoplay = true) {
    if (transportOperationInProgress() || timelineInteractionRef.current === 'seeking') return false
    const entries = [...libraryQueueRef.current]
    if (!entries.length) return false
    if (shuffle && !libraryPreferences()['队列/忽略随机播放']) for (let i = entries.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [entries[i], entries[j]] = [entries[j], entries[i]] }
    const index = entryId ? entries.findIndex(e => e.entryId === entryId) : Math.max(0, entries.findIndex(e => e.playedAt === null))
    if (index < 0) return false
    const liveSources = [...sessionPlaylistDescriptorsRef.current.values()].filter(source => !playbackQueueOrigin(source))
    const liveTracks = new Map(liveSources.flatMap(selectableSourceTracks).map(track => [normalizeAudioSourcePath(track.sourcePath), track]))
    if (!liveTracks.get(normalizeAudioSourcePath(entries[index].sourcePath))?.available) { toast.error('队列歌曲已不可用'); return false }
    const playlist: PlaybackQueuePlaylist = { sourceKind: 'custom', sourcePath: 'queue:library:' + crypto.randomUUID(), sourceName: '队列', directoryPath: '', directoryName: '队列', selectedIndex: index,
      tracks: entries.map(e => ({ ...(liveTracks.get(normalizeAudioSourcePath(e.sourcePath)) ?? { ...e.descriptor, available: false }) })), libraryQueueEntryIds: entries.map(e => e.entryId), playbackQueue: { kind: 'queue' } }
    const request = selectionRequestIdRef.current + 1
    const clearEpoch = libraryQueueClearEpochRef.current
    const oldCursor = libraryQueueCursorRef.current
    const previous = folderPlaylistRef.current
    const previousIndex = playbackTrackIndex(audioTrackRef.current?.id ?? '') ?? previous?.selectedIndex ?? 0
    const context = categoryPlaybackContextRef.current
    const loaded = await loadPlaylistTrackOrSkip(playlist, index, autoplay, 1, false, false, false, 'queue')
    if (!loaded || request !== selectionRequestIdRef.current) { if (request === selectionRequestIdRef.current && clearEpoch === libraryQueueClearEpochRef.current) libraryQueueCursorRef.current = oldCursor; return false }
    if (previous?.tracks.length && playbackQueueOrigin(previous)?.kind !== 'queue')
      queueReturn.current = {playlist:previous,index:previousIndex,context,shuffle:shuffleMode,repeat:repeatMode}
    nextEntry.current = null
    activatePlaylistScope(playlist)
    setShuffleMode('none')
    setRepeatMode(libraryPreferences()['队列/队列结束时'] === '停留在队列/重复队列' ? 'list-loop' : 'sequential')
    return true
  }

  useLayoutEffect(() => { startQueued.current = (id, autoplay) => playLibraryQueue(id, false, autoplay) })
  const preparePlaylistAdd = useCallback((snapshot: PlaylistAddSnapshot): PlaylistAddRequest | undefined => {
    if (deletePendingRef.current || libraryImportPendingRef.current || libraryRestorePending || playlistRestorePending
      || sessionRestorePendingRef.current || audioSelectionInProgressRef.current || libraryStatus === 'clearing' || !snapshot.songKeys.length) return undefined
    const selected = resolvePlaylistAddTracks(snapshot)
    if (selected.size !== new Set(snapshot.songKeys).size) return undefined
    const paths = new Set([...selected.values()].map(item => normalizeAudioSourcePath(occurrenceSource(item.sourcePath))))
    const canRepeat = libraryPreferences()['播放列表/不要添加重复项'] === false && [...selected.values()].some(item=>!isStreamSource(item))
    const frozenSnapshot = Object.freeze({ scope: snapshot.scope, songKeys: Object.freeze([...new Set(snapshot.songKeys)]) })
    const captured = playlistAddSnapshotsRef.current.get(snapshot) ?? new Map([...selected].map(([key, item]) => [key, { ...item }]))
    playlistAddSnapshotsRef.current.set(frozenSnapshot, captured)
    const first = captured.values().next().value
    const suggestedName = first ? Object.values(playlistSummaryRowsRef.current).find(rows => rows[first.id])?.[first.id]?.title
      || first.fileName.replace(/\.[^.]+$/u, '') : undefined
    const targets = [...sessionPlaylistDescriptorsRef.current.values()]
      .filter(item => !playbackQueueOrigin(item) && (item.sourceKind === 'custom' || item.sourceKind === 'm3u8'))
      .map(item => {
        const members = new Set(item.tracks.map(track => normalizeAudioSourcePath(occurrenceSource(track.sourcePath))))
        const first = item.tracks.find(track => track.available && !isStreamSource(track))
        const containedCount = [...paths].filter(path => members.has(path)).length
        return { scope: playlistScope(item), sourceKind: item.sourceKind, name: playlistDisplayName(item), trackCount: item.tracks.length,
          libraryAddedAtMs: item.libraryAddedAtMs, fileModifiedAtMs: item.fileModifiedAtMs,
          coverTrack: first ? playlistSummaryRowsRef.current[playlistScope(item)]?.[first.id] ?? pendingPlaylistTrackRow(first) : undefined,
          coverSourcePath: first?.sourcePath,
          canRepeat, containedCount, containsAll: containedCount === paths.size }
      })
    return { snapshot: frozenSnapshot, targets, suggestedName }
  }, [resolvePlaylistAddTracks, libraryRestorePending, playlistRestorePending, libraryStatus])

  const createAddPlaylist = useCallback((name: string, snapshot: PlaylistAddSnapshot): PlaylistAddRequest | undefined => {
    if (!preparePlaylistAdd(snapshot)) return undefined
    const tracks = [...new Map([...resolvePlaylistAddTracks(snapshot).values()]
      .map(item => [normalizeAudioSourcePath(item.sourcePath), item])).values()]
    return createPlaylistFromTracks(name, tracks) ? preparePlaylistAdd(snapshot) : undefined
  }, [createPlaylistFromTracks, preparePlaylistAdd, resolvePlaylistAddTracks])

  const commitPlaylistRelationship = useCallback((target: AudioFolderPlaylist, updated: AudioFolderPlaylist) => {
    const targetScope = playlistScope(target)
    const selectedId = target.tracks[target.selectedIndex]?.id
    const currentIndex = updated.tracks.findIndex(item => item.id === selectedId)
    const next = { ...updated, selectedIndex: currentIndex >= 0 ? currentIndex : 0 }
    if (libraryPlaylistObjectsRef.current.has(target)) libraryPlaylistObjectsRef.current.add(next)
    sessionPlaylistDescriptorsRef.current.set(targetScope, next)
    setSessionPlaylists(previous => previous.some(item => playlistScope(item) === targetScope)
      ? previous.map(item => playlistScope(item) === targetScope ? next : item) : [...previous, next])
    const active = folderPlaylistRef.current
    if (active && !playbackQueueOrigin(active) && playlistScope(active) === targetScope) {
      activatePlaylistScope(next)
      refreshPlaylistVisualDemandRef.current()
      if (audioTrackRef.current && !next.tracks.some(item => item.id === audioTrackRef.current!.id)) clearSavedPlaybackSession()
      else persistCurrentSession()
    } else if (active) {
      const origin = playbackQueueOrigin(active)
      if (origin?.sourceScope === targetScope && origin.sourcePlaylist) {
        const queue: PlaybackQueuePlaylist = { ...active, playbackQueue: { ...origin, sourcePlaylist: next } }
        sessionPlaylistDescriptorsRef.current.set(playlistScope(queue), queue)
        folderPlaylistRef.current = queue
        setFolderPlaylist(queue)
        persistCurrentSession()
      }
    }
    ensurePlaylistSummaries(targetScope, next)
  }, [activatePlaylistScope, clearSavedPlaybackSession, ensurePlaylistSummaries, persistCurrentSession])

  function renamePlaylist(scope: string, input: string) {
    const target = findPlaylistForScope(scope)
    const name = input.trim()
    if (!name || !target || playbackQueueOrigin(target) || deletePendingRef.current) return false
    try {
      const updated = { ...target, sourceName: name }
      if (target.sourceKind === 'custom') {
        saveCustomPlaylists(persistedCustomPlaylists().map(item => playlistScope(item) === scope ? updated : item))
      } else if (target.sourceKind === 'm3u8') {
        const key = 'spmusic.playlist.aliases.v1'
        localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key) ?? '{}'), [scope]: name }))
      } else return false
      commitPlaylistRelationship(target, updated)
      return true
    } catch { return false }
  }

  const addToPlaylist = useCallback<PlaylistAddAction>(async (snapshot, targetScope, position = 'end') => {
    const keys = [...new Set(snapshot.songKeys)]
    const failed = (errorMessage: string) => ({ targetScope, addedCount: 0, alreadyPresentCount: 0, failedKeys: keys, errorMessage })
    if (!keys.length || keys.length > 8192) return failed('请选择 1 至 8192 个歌曲条目。')
    if (deletePendingRef.current || libraryImportPendingRef.current || libraryRestorePending || playlistRestorePending
      || sessionRestorePendingRef.current || audioSelectionInProgressRef.current || libraryStatus === 'clearing') return failed('正在处理其他列表操作，请稍后重试。')
    const target = findPlaylistForScope(targetScope)
    if (!target || playbackQueueOrigin(target) || target.sourceKind !== 'custom' && target.sourceKind !== 'm3u8') {
      return failed('目标播放列表已不可用，请重新选择。')
    }
    const selected = resolvePlaylistAddTracks(snapshot)
    if (!selected.size) return failed('所选歌曲已不在原来源中，请重新选择。')
    const identity = (path:string) => normalizeAudioSourcePath(occurrenceSource(path))
    const selectedPaths = new Map([...selected.values()].map(item => [identity(item.sourcePath), item]))
    const members = new Map(target.tracks.map(item => [identity(item.sourcePath), item]))
    const allowRepeats = libraryPreferences()['播放列表/不要添加重复项'] === false
    const requested:string[] = []
    const already:string[] = []
    const missing:AudioFolderTrackRef[] = []
    for (const [key,item] of selectedPaths) {
      const existing = members.get(key)
      if (existing && (!allowRepeats || isStreamSource(item))) {
        already.push(key)
        requested.push(existing.sourcePath)
      } else {
        const added = existing ? duplicateOccurrence(item) : item
        missing.push(added)
        requested.push(added.sourcePath)
      }
    }
    if (!missing.length) return { targetScope, addedCount: 0, alreadyPresentCount: already.length,
      failedKeys: keys.filter(key => !selected.has(key)), errorMessage: selected.size < keys.length ? '部分歌曲已不在原来源中，请重新选择。' : undefined }
    // This is the same mutation lock used by delete/import/create. Adding a
    // relationship never cancels an audio hydration or unloads the live track.
    deletePendingRef.current = true
    setDeletePending(true)
    descriptorMutationGenerationRef.current += 1
    try {
      const localOnly = target.sourceKind === 'custom' || !registeredM3uScopesRef.current.has(targetScope)
      const inserted = missing.map(item => ({ ...item }))
      let localTracks = position === 'start' ? [...inserted, ...target.tracks] : [...target.tracks, ...inserted]
      if (position === 'random') {
        localTracks = []
        let oldIndex = 0
        let newIndex = 0
        while (oldIndex < target.tracks.length || newIndex < inserted.length) {
          const oldRemaining = target.tracks.length - oldIndex
          const newRemaining = inserted.length - newIndex
          if (newRemaining && (!oldRemaining || Math.random() < newRemaining / (newRemaining + oldRemaining))) localTracks.push(inserted[newIndex++])
          else localTracks.push(target.tracks[oldIndex++])
        }
      }
      const result = localOnly ? { playlist: { ...target, tracks: localTracks },
        addedPaths: missing.map(item => item.sourcePath), alreadyPresentPaths: already, failures: [] }
        : await addLibraryPlaylistTracks({ sourcePath: target.sourcePath, trackPaths: requested, position })
      if (playlistScope(result.playlist) !== targetScope) return failed('添加结果的目标列表不匹配，请重新打开播放列表检查。')
      if (isPersistedCustomPlaylist(target)) {
        saveCustomPlaylists(persistedCustomPlaylists().map(item => playlistScope(item) === targetScope ? result.playlist : item))
      }
      commitPlaylistRelationship(target, result.playlist)
      const succeededPaths = new Set([...result.addedPaths, ...result.alreadyPresentPaths].map(identity))
      const failedKeys = keys.filter(key => {
        const item = selected.get(key)
        return !item || !succeededPaths.has(identity(item.sourcePath))
      })
      const messages = [...new Set(result.failures.map(item => item.message))]
      if (failedKeys.length && !messages.length) messages.push('部分歌曲未能添加，请重新选择后重试。')
      return { targetScope, addedCount: new Set(result.addedPaths.map(normalizeAudioSourcePath)).size,
        alreadyPresentCount: new Set(result.alreadyPresentPaths.map(normalizeAudioSourcePath)).size,
        failedKeys, errorMessage: messages.length ? messages.slice(0, 3).join('；') : undefined }
    } catch (error) {
      return failed(commandError(error).message)
    } finally {
      deletePendingRef.current = false
      setDeletePending(false)
    }
  }, [commitPlaylistRelationship, findPlaylistForScope, persistedCustomPlaylists, resolvePlaylistAddTracks,
    libraryRestorePending, playlistRestorePending, libraryStatus])

  const removeFromPlaylist = useCallback<PlaylistRemoveAction>(async (snapshot, targetScope) => {
    const keys = [...new Set(snapshot.songKeys)]
    const failed = (errorMessage: string) => ({ targetScope, addedCount: 0, removedCount: 0, alreadyPresentCount: 0, failedKeys: keys, errorMessage })
    if (!keys.length || keys.length > 8192) return failed('请选择 1 至 8192 个歌曲条目。')
    if (deletePendingRef.current || libraryImportPendingRef.current || libraryRestorePending || playlistRestorePending
      || sessionRestorePendingRef.current || audioSelectionInProgressRef.current || libraryStatus === 'clearing') return failed('正在处理其他列表操作，请稍后重试。')
    const target = findPlaylistForScope(targetScope)
    if (!target || playbackQueueOrigin(target) || target.sourceKind !== 'custom' && target.sourceKind !== 'm3u8') return failed('目标播放列表已不可用，请重新选择。')
    const selected = resolvePlaylistAddTracks(snapshot)
    if (!selected.size) return failed('所选歌曲已不在原来源中，请重新选择。')
    const selectedPaths = new Set([...selected.values()].map(item => normalizeAudioSourcePath(item.sourcePath)))
    const intersection = target.tracks.filter(item => selectedPaths.has(normalizeAudioSourcePath(item.sourcePath)))
    if (!intersection.length) return { targetScope, addedCount: 0, removedCount: 0, alreadyPresentCount: 0,
      failedKeys: keys.filter(key => !selected.has(key)), errorMessage: selected.size < keys.length ? '部分歌曲已不在原来源中，请重新选择。' : undefined }
    deletePendingRef.current = true
    setDeletePending(true)
    descriptorMutationGenerationRef.current += 1
    try {
      const localOnly = target.sourceKind === 'custom' || !registeredM3uScopesRef.current.has(targetScope)
      const result = localOnly ? { removedPaths: intersection.map(item => item.sourcePath), failures: [],
        playlists: [{ ...target, tracks: target.tracks.filter(item => !selectedPaths.has(normalizeAudioSourcePath(item.sourcePath))) }], storageError: null }
        : await deleteLibraryTracks({ mode: 'list', sourcePath: target.sourcePath, trackPaths: intersection.map(item => item.sourcePath) })
      const updated = result.playlists.find(item => playlistScope(item) === targetScope)
      if (!updated) return failed('移除结果的目标列表不匹配，请重新打开播放列表检查。')
      if (isPersistedCustomPlaylist(target)) {
        saveCustomPlaylists(persistedCustomPlaylists().map(item => playlistScope(item) === targetScope ? updated : item))
      }
      commitPlaylistRelationship(target, updated)
      const remaining = new Set(updated.tracks.map(item => normalizeAudioSourcePath(item.sourcePath)))
      const failedKeys = keys.filter(key => { const item = selected.get(key); return !item || remaining.has(normalizeAudioSourcePath(item.sourcePath)) })
      const messages = [...new Set(result.failures.map(item => item.message))]
      if (result.storageError) messages.push(`播放列表保存失败：${result.storageError.message}`)
      if (failedKeys.length && !messages.length) messages.push('部分歌曲未能从列表移除，请重试。')
      return { targetScope, addedCount: 0, removedCount: new Set(result.removedPaths.map(normalizeAudioSourcePath)).size,
        alreadyPresentCount: 0, failedKeys, errorMessage: messages.length ? messages.slice(0, 3).join('；') : undefined }
    } catch (error) {
      return failed(commandError(error).message)
    } finally {
      deletePendingRef.current = false
      setDeletePending(false)
    }
  }, [commitPlaylistRelationship, findPlaylistForScope, persistedCustomPlaylists, resolvePlaylistAddTracks, libraryRestorePending, playlistRestorePending, libraryStatus])

  const commitReorderedPlaylist = useCallback((target: AudioFolderPlaylist, updated: AudioFolderPlaylist) => {
    const scope = playlistScope(target)
    const active = folderPlaylistRef.current
    const isDirect = active && playlistScope(active) === scope
    const selectedId = isDirect ? latestAudioStateRef.current?.currentTrackId ?? target.tracks[target.selectedIndex]?.id : target.tracks[target.selectedIndex]?.id
    const next = { ...updated, selectedIndex: Math.max(0, updated.tracks.findIndex(item => item.id === selectedId)) }
    if (libraryPlaylistObjectsRef.current.has(target)) libraryPlaylistObjectsRef.current.add(next)
    sessionPlaylistDescriptorsRef.current.set(scope, next)
    if (target.sourceKind === 'folder' && !playbackQueueOrigin(target)) {
      setLibraryFolderPlaylists(previous => previous.map(item => playlistScope(item) === scope ? next : item))
    } else if (!playbackQueueOrigin(target)) {
      setSessionPlaylists(previous => previous.map(item => playlistScope(item) === scope ? next : item))
    }
    if (isDirect) {
      folderPlaylistRef.current = next
      setFolderPlaylist(next)
      queueTrackIndexRef.current = new Map(next.tracks.map((item, index) => [item.id, index]))
      setQueueTracks(previous => {
        const byId = new Map(previous.map(item => [item.id, item]))
        return playlistTrackSummaries(next).map(item => byId.get(item.id) ?? item)
      })
      if (latestAudioStateRef.current?.currentTrackId && !next.tracks.some(item => item.id === latestAudioStateRef.current!.currentTrackId)) clearSavedPlaybackSession()
      else persistCurrentSession()
    } else if (active) {
      const origin = playbackQueueOrigin(active)
      if (origin?.sourceScope === scope && origin.sourcePlaylist) {
        const queue: PlaybackQueuePlaylist = { ...active, playbackQueue: { ...origin, sourcePlaylist: next } }
        sessionPlaylistDescriptorsRef.current.set(playlistScope(queue), queue)
        folderPlaylistRef.current = queue
        setFolderPlaylist(queue)
        persistCurrentSession()
      }
    }
    ensurePlaylistSummaries(scope, next)
  }, [clearSavedPlaybackSession, ensurePlaylistSummaries, persistCurrentSession])

  const reorderSongs = useCallback<SongReorderAction>(async request => {
    const failed = (errorMessage: string) => { toast.error(errorMessage); return { ok: false, errorMessage } }
    if (request.expectedKeys.length > 100_000 || !isSongOrderPermutation(request.expectedKeys, request.orderedKeys)) return failed('歌曲排序条目已改变，请重新拖动。')
    if (deletePendingRef.current || libraryImportPendingRef.current || libraryRestorePending || playlistRestorePending
      || sessionRestorePendingRef.current || audioSelectionInProgressRef.current || transportOperationInProgress()
      || timelineInteractionRef.current === 'seeking' || libraryStatus === 'clearing') return failed('正在处理其他操作，请稍后重新拖动。')
    deletePendingRef.current = true
    setDeletePending(true)
    try {
      if (request.scope === null) {
        const base = [...new Map(selectedLibraryTracks()
          .map(item => [normalizeAudioSourcePath(item.sourcePath), item] as const)).values()]
        const membership = base.map(item => normalizeAudioSourcePath(item.sourcePath))
        if (!isSongOrderPermutation(membership, request.expectedKeys)) return failed('列表已更改，请重新拖动排序。')
        const stored = manualOrdersRef.current.get(null)
        if (stored && !sameSongOrder(applyManualSongOrder(base, stored, item => item.sourcePath).map(item => normalizeAudioSourcePath(item.sourcePath)), request.expectedKeys)) {
          return failed('列表已更改，请重新拖动排序。')
        }
        if (sameSongOrder(request.expectedKeys, request.orderedKeys)) return { ok: true }
        const orders = saveManualSongOrder(null, request.orderedKeys, stored)
        manualOrdersRef.current = orders
        setManualOrders(orders)
        return { ok: true }
      }
      const target = findPlaylistForScope(request.scope)
      if (!target || !sameSongOrder(selectableSourceTracks(target).map(item => item.id), request.expectedKeys)) return failed('列表已更改，请重新拖动排序。')
      if (sameSongOrder(request.expectedKeys, request.orderedKeys)) return { ok: true }
      const byId = new Map(target.tracks.map(item => [item.id, item]))
      // A selected library folder may hide descendants. Keep their positions
      // while reordering the visible members of the same source.
      const mergedKeys = mergeFilteredSongOrder(target.tracks.map(item => item.id), request.expectedKeys, request.orderedKeys)
      if (!mergedKeys) return failed('列表已更改，请重新拖动排序。')
      const tracks = mergedKeys.map(key => byId.get(key)!)
      let updated = { ...target, tracks }
      const queue = playbackQueueOrigin(target)
      if (!queue && target.sourceKind === 'm3u8' && registeredM3uScopesRef.current.has(request.scope)) {
        updated = await reorderLibraryPlaylistTracks({ sourcePath: target.sourcePath,
          expectedTrackPaths: target.tracks.map(item => item.sourcePath), orderedTrackPaths: tracks.map(item => item.sourcePath) })
        if (playlistScope(updated) !== request.scope || !sameSongOrder(updated.tracks.map(item => item.id), mergedKeys)) {
          return failed('排序结果与目标列表不一致，请重新打开列表检查。')
        }
      } else if (!queue && target.sourceKind === 'folder') {
        const orders = saveManualSongOrder(request.scope, tracks.map(item => item.sourcePath), manualOrdersRef.current.get(request.scope))
        manualOrdersRef.current = orders
        setManualOrders(orders)
      } else if (!queue && isPersistedCustomPlaylist(target)) {
        saveCustomPlaylists(persistedCustomPlaylists().map(item => playlistScope(item) === request.scope ? updated : item))
      }
      descriptorMutationGenerationRef.current += 1
      commitReorderedPlaylist(target, updated)
      return { ok: true }
    } catch (error) {
      if (request.scope !== null && error && typeof error === 'object' && 'code' in error && error.code === 'PLAYLIST_ORDER_CHANGED') {
        try {
          const latest = await getLibraryPlaylists()
          const target = findPlaylistForScope(request.scope)
          const fresh = latest.find(item => playlistScope(item) === request.scope)
          if (target && fresh) {
            commitReorderedPlaylist(target, fresh)
            return failed('列表已更改，已刷新最新顺序，请重新拖动排序。')
          }
        } catch { return failed('列表已更改，暂时无法刷新最新顺序，请稍后重新打开列表。') }
      }
      const message = error instanceof Error ? error.message : error && typeof error === 'object' && 'message' in error && typeof error.message === 'string'
        ? error.message : '无法保存歌曲排序，请重试。'
      return failed(message)
    } finally {
      deletePendingRef.current = false
      setDeletePending(false)
    }
  }, [commitReorderedPlaylist, findPlaylistForScope, persistedCustomPlaylists, selectableSourceTracks, selectedLibraryTracks, libraryRestorePending, playlistRestorePending, libraryStatus])

  const deletePlaylists = useCallback<NonNullable<PlaylistLibraryViewModel['onDeletePlaylists']>>(async (scopes, mode) => {
    const keys = [...new Set(scopes)]
    const failed = (message: string) => ({ succeededKeys: [], failedKeys: keys, errorMessage: message })
    if (!keys.length) return failed('请先选择播放列表。')
    if (mode !== 'list' && mode !== 'files') return failed('不支持此删除方式。')
    if (deletePendingRef.current || playlistSummaryDisposedRef.current || libraryImportPendingRef.current || librarySavePendingRef.current
      || libraryRestorePending || playlistRestorePending || libraryStatus === 'clearing'
      || sessionRestorePendingRef.current || audioSelectionInProgressRef.current || transportOperationInProgress()
      || timelineInteractionRef.current === 'seeking') return failed('正在处理其他操作，请稍后重试。')
    // Resolve only the frozen root selection. Neither track paths nor playback
    // queue descriptors may cross the playlist-file deletion boundary.
    const targets = keys.flatMap(scope => {
      const source = sessionPlaylistDescriptorsRef.current.get(scope)
      return source && !playbackQueueOrigin(source) && (source.sourceKind === 'custom' || source.sourceKind === 'm3u8')
        ? [{ scope, source }] : []
    })
    if (!targets.length) return failed('所选播放列表已改变，请重新选择。')
    deletePendingRef.current = true
    setDeletePending(true)
    descriptorMutationGenerationRef.current += 1
    try {
      const customScopes = targets.filter(({ source }) => isPersistedCustomPlaylist(source)).map(({ scope }) => scope)
      const otherLocalScopes = targets.filter(({ scope, source }) => !isPersistedCustomPlaylist(source)
        && (source.sourceKind === 'custom' || mode === 'list' && !registeredM3uScopesRef.current.has(scope))).map(({ scope }) => scope)
      const imported = targets.filter(({ scope, source }) => source.sourceKind === 'm3u8' && registeredM3uScopesRef.current.has(scope))
      const succeeded = new Set(otherLocalScopes)
      const messages: string[] = []
      if (customScopes.length) {
        const customScopeSet = new Set(customScopes)
        try {
          saveCustomPlaylists(persistedCustomPlaylists().filter(item => !customScopeSet.has(playlistScope(item))))
          for (const scope of customScopes) succeeded.add(scope)
        } catch (error) {
          messages.push(error instanceof Error ? error.message : '播放列表保存失败，请重试。')
        }
      }
      if (mode === 'files' && targets.some(({ scope, source }) => source.sourceKind === 'm3u8' && !registeredM3uScopesRef.current.has(scope))) {
        messages.push('未导入的播放列表仅支持移除条目；如需删除源文件，请先导入播放列表。')
      }
      if (imported.length) {
        try {
          const result = await deleteLibraryPlaylists({ mode, sourcePaths: imported.map(({ source }) => source.sourcePath) })
          const removed = new Set(result.removedPaths.map(normalizeAudioSourcePath))
          for (const { scope, source } of imported) {
            if (removed.has(normalizeAudioSourcePath(source.sourcePath))) succeeded.add(scope)
          }
          messages.push(...result.failures.map(item => item.message))
          if (result.storageError) messages.push(`${result.recycledPaths.length ? '播放列表文件已移至回收站，但' : ''}播放列表保存失败：${result.storageError.message}`)
        } catch (error) {
          messages.push(error instanceof Error ? error.message : commandError(error).message)
        }
      }
      if (playlistSummaryDisposedRef.current) return {
        succeededKeys: [...succeeded], failedKeys: keys.filter(scope => !succeeded.has(scope)),
        errorMessage: messages.length ? [...new Set(messages)].slice(0, 3).join('；') : undefined,
      }
      if (succeeded.size) {
        for (const scope of succeeded) {
          sessionPlaylistDescriptorsRef.current.delete(scope)
          registeredM3uScopesRef.current.delete(scope)
          // Deleting the run identity fences in-flight tag/cover-summary jobs.
          playlistSummaryRunRef.current.delete(scope)
        }
        setSessionPlaylists(previous => previous.filter(source => !succeeded.has(playlistScope(source))))
        playlistSummaryRowsRef.current = Object.fromEntries(Object.entries(playlistSummaryRowsRef.current).filter(([scope]) => !succeeded.has(scope)))
        playlistSummaryStatusRef.current = Object.fromEntries(Object.entries(playlistSummaryStatusRef.current).filter(([scope]) => !succeeded.has(scope)))
        setPlaylistTrackSummariesByScope(playlistSummaryRowsRef.current)
        setPlaylistSummaryStatusByScope(playlistSummaryStatusRef.current)
        const active = folderPlaylistRef.current
        const origin = playbackQueueOrigin(active)
        if (active && (succeeded.has(playlistScope(active)) || origin?.sourceScope && succeeded.has(origin.sourceScope))) {
          // Continue the same audio/queue independently. A detached snapshot has
          // no sourcePlaylist that could recreate the deleted list on restore.
          const detached: PlaybackQueuePlaylist = {
            ...active, sourceKind: 'custom', sourcePath: `queue:detached:${crypto.randomUUID()}`,
            playbackQueue: { kind: 'all-songs' },
          }
          activatePlaylistScope(detached)
          persistCurrentSession()
        }
      }
      const succeededKeys = keys.filter(scope => succeeded.has(scope))
      const failedKeys = keys.filter(scope => !succeeded.has(scope))
      if (failedKeys.length && !messages.length) messages.push('部分播放列表未能删除，请重新选择后重试。')
      return { succeededKeys, failedKeys, errorMessage: messages.length ? [...new Set(messages)].slice(0, 3).join('；') : undefined }
    } finally {
      deletePendingRef.current = false
      if (!playlistSummaryDisposedRef.current) setDeletePending(false)
    }
  }, [activatePlaylistScope, persistCurrentSession, persistedCustomPlaylists, libraryRestorePending, playlistRestorePending, libraryStatus])

  const deleteSongs = useCallback<PlaylistDeleteAction>(async (snapshot, mode) => {
    const keys = [...new Set(snapshot.songKeys)]
    const failed = (message: string) => ({ succeededKeys: [], failedKeys: keys, errorMessage: message })
    if (snapshot.target === 'playlists') return failed('播放列表条目不能通过歌曲删除操作移除。')
    if (!keys.length) return failed('请先选择歌曲。')
    if (deletePendingRef.current || libraryImportPendingRef.current || libraryRestorePending || playlistRestorePending || libraryStatus === 'clearing'
      || sessionRestorePendingRef.current || audioSelectionInProgressRef.current || transportOperationInProgress()
      || timelineInteractionRef.current === 'seeking') return failed('正在处理其他操作，请稍后重试。')
    const source = snapshot.scope ? findPlaylistForScope(snapshot.scope) : undefined
    if (snapshot.scope && !source) return failed('歌曲来源已改变，请重新选择。')
    const canRemove = source && !playbackQueueOrigin(source)
      && (source.sourceKind === 'custom' || source.sourceKind === 'm3u8')
    if (mode === 'list' && !canRemove) return failed('文件夹扫描视图不支持仅移除条目，请选择删除文件。')
    const known = snapshot.scope ? selectableSourceTracks(source) : selectedLibraryTracks()
    const descriptors = new Map(known.map(item => [snapshot.scope ? item.id : normalizeAudioSourcePath(item.sourcePath), item]))
    const pathsByKey = new Map(keys.flatMap(key => {
      const descriptor = descriptors.get(key)
      return descriptor ? [[key, descriptor.sourcePath] as const] : []
    }))
    if (!pathsByKey.size) return failed('所选歌曲已不在当前来源中，请重新选择。')
    deletePendingRef.current = true
    setDeletePending(true)
    descriptorMutationGenerationRef.current += 1
    seekRequestIdRef.current += 1
    audioStateRequestGenerationRef.current += 1
    audioTrackRequestIdRef.current += 1
    audioTrackRequestTrackIdRef.current = null
    preparedTrackCardPreviewRef.current = null
    artworkPrefetchGenerationRef.current += 1
    artworkPrefetchKeyRef.current = null
    try {
      const localOnly = mode === 'list' && source && (source.sourceKind === 'custom'
        || !registeredM3uScopesRef.current.has(playlistScope(source)))
      const keepEntries = mode === 'files' && libraryPreferences()['播放列表/删除曲目时删除播放列表条目'] === false
      const result = localOnly ? {
        removedPaths: [...new Set(pathsByKey.values())], failures: [], playlists: [], state: null, storageError: null,
      } : await deleteLibraryTracks({ mode, ...(keepEntries ? {keepPlaylistEntries:true} : {}), sourcePath: mode === 'list' ? source?.sourcePath : undefined,
        trackPaths: [...new Set(pathsByKey.values())] })
      const removed = new Set(result.removedPaths.map(normalizeAudioSourcePath))
      if (mode === 'list' && source && isPersistedCustomPlaylist(source) && removed.size) {
        const sourceScope = playlistScope(source)
        const updatedCustom: AudioFolderPlaylist = {
          ...source,
          tracks: source.tracks.filter(item => !removed.has(normalizeAudioSourcePath(item.sourcePath))),
        }
        saveCustomPlaylists(persistedCustomPlaylists().map(item => playlistScope(item) === sourceScope ? updatedCustom : item))
      }
      const physical = mode === 'files'
      const removedTrack = (item:AudioFolderTrackRef) =>
        removed.has(normalizeAudioSourcePath(physical ? physicalTrackPath(item.sourcePath) : item.sourcePath))
      const updatedM3u = new Map(result.playlists.map(item => [playlistScope(item), item]))
      for (const item of result.playlists) registeredM3uScopesRef.current.add(playlistScope(item))
      const changedScopes = new Set<string>()
      const reconcile = (playlist: AudioFolderPlaylist): AudioFolderPlaylist => {
        if (!removed.size) return playlist
        const scope = playlistScope(playlist)
        const origin = playbackQueueOrigin(playlist)
        const removeTracks = physical || scope === snapshot.scope
        const applies = removeTracks || origin?.sourceScope === snapshot.scope
        if (!applies) return playlist
        // A registry write failure may return the old snapshot. Successful file
        // moves remain facts and must never be reintroduced by that snapshot.
        const base = updatedM3u.get(scope) ?? playlist
        const preserve = keepEntries && !origin && (base.sourceKind === 'custom' || base.sourceKind === 'm3u8')
        const tracks = preserve ? base.tracks.map(item => removedTrack(item)
          ? {...item,available:false} : item)
          : removeTracks ? base.tracks.filter(item => !removedTrack(item)) : base.tracks
        let sourcePlaylist = origin?.sourcePlaylist
        if (sourcePlaylist && (physical || playlistScope(sourcePlaylist) === snapshot.scope)) {
          sourcePlaylist = { ...sourcePlaylist,
            tracks: sourcePlaylist.tracks.filter(item => !removedTrack(item)), selectedIndex: 0 }
        }
        if (!preserve && tracks.length === playlist.tracks.length && base === playlist && sourcePlaylist === origin?.sourcePlaylist) return playlist
        const selectedId = playlist.tracks[playlist.selectedIndex]?.id
        const currentIndex = tracks.findIndex(item => item.id === selectedId)
        const next: AudioFolderPlaylist = { ...base, tracks, selectedIndex: currentIndex >= 0 ? currentIndex : 0 }
        if (origin) (next as PlaybackQueuePlaylist).playbackQueue = { ...origin, sourcePlaylist }
        if (libraryPlaylistObjectsRef.current.has(playlist)) libraryPlaylistObjectsRef.current.add(next)
        changedScopes.add(scope)
        return next
      }
      for (const [scope, playlist] of sessionPlaylistDescriptorsRef.current) {
        const next = reconcile(playlist)
        if (next !== playlist) sessionPlaylistDescriptorsRef.current.set(scope, next)
      }
      setSessionPlaylists(previous => previous.map(item => sessionPlaylistDescriptorsRef.current.get(playlistScope(item)) ?? item))
      setLibraryFolderPlaylists(previous => previous.map(item => sessionPlaylistDescriptorsRef.current.get(playlistScope(item)) ?? item))
      const active = folderPlaylistRef.current
      if (active) {
        const next = sessionPlaylistDescriptorsRef.current.get(playlistScope(active)) ?? reconcile(active)
        if (next !== active) {
          // Fence in-flight visual jobs before updating this same-scope queue.
          playlistScopeEpochRef.current += 1
          playlistVisualGenerationRef.current += 1
          pageShuffleSessionRef.current = null
          activatePlaylistScope(next)
          refreshPlaylistVisualDemandRef.current()
          if (!physical && !playbackQueueOrigin(next) && audioTrackRef.current
            && !next.tracks.some(item => item.id === audioTrackRef.current!.id)) {
            // Keep live audio playing, but do not restore an obsolete source
            // snapshot that would put its removed relationship back on restart.
            clearSavedPlaybackSession()
          }
        }
      }
      for (const scope of changedScopes) ensurePlaylistSummaries(scope)
      let customStorageError: string | undefined
      if (physical && [...changedScopes].some(scope => isPersistedCustomPlaylist(sessionPlaylistDescriptorsRef.current.get(scope)))) {
        try {
          saveCustomPlaylists(persistedCustomPlaylists())
        } catch (error) {
          customStorageError = error instanceof Error ? error.message : '播放列表保存失败，请重试。'
        }
      }
      if (physical && removed.size) {
        for (const path of hydratedAudioTrackCacheRef.current.keys()) {
          if (removed.has(normalizeAudioSourcePath(physicalTrackPath(path)))) hydratedAudioTrackCacheRef.current.delete(path)
        }
      }
      if (result.state) {
        if (!result.state.currentTrackId) {
          pendingSelectionRef.current = null
          logicalCursorTrackIdRef.current = null
          desiredAudioTrackIdRef.current = null
          setSelectionVisualIntent(null)
          clearSavedPlaybackSession()
        }
        applyAudioState(result.state, true)
      }
      const succeededKeys = keys.filter(key => {
        const path = pathsByKey.get(key)
        return path !== undefined && removed.has(normalizeAudioSourcePath(path))
      })
      const failedKeys = keys.filter(key => !succeededKeys.includes(key))
      const messages = result.failures.map(item => item.message)
      if (result.storageError) messages.push(`${physical && removed.size ? '歌曲文件已移至回收站，但' : ''}播放列表保存失败：${result.storageError.message}`)
      if (customStorageError) messages.push(`${physical && removed.size ? '歌曲文件已移至回收站，但' : ''}自定义播放列表保存失败：${customStorageError}`)
      if (failedKeys.length && !messages.length) messages.push('部分歌曲未能删除，请重新选择后重试。')
      return { succeededKeys, failedKeys, errorMessage: messages.length ? [...new Set(messages)].slice(0, 3).join('；') : undefined }
    } catch (error) {
      return failed(commandError(error).message)
    } finally {
      deletePendingRef.current = false
      setDeletePending(false)
      setTransportBusy(transportCommandRunningRef.current || activePlaybackTransitionRef.current !== null
        || Boolean(latestAudioStateRef.current?.transportTransition))
    }
  }, [activatePlaylistScope, applyAudioState, clearSavedPlaybackSession, ensurePlaylistSummaries, findPlaylistForScope, persistedCustomPlaylists, selectableSourceTracks, selectedLibraryTracks, libraryRestorePending, playlistRestorePending, libraryStatus])
  const activeFolderPaths = useMemo(() => [...(folderSettings?.roots ?? []),...externalRoots]
    .filter(isRootSelectionActive).map(root => root.path), [folderSettings,externalRoots])
  const visibleSessionPlaylists = useMemo(() => {
    const online = new Set(externalFolders.flatMap(folder=>folder.tracks.map(t=>normalizeAudioSourcePath(t.sourcePath))))
    return sessionPlaylists.filter(source=>source.sourceKind !== 'folder').map(source=>{
      if (!source.tracks.some(t=>isExternalPath(t.sourcePath))) return source
      return {...source,tracks:source.tracks.map(t=>isExternalPath(t.sourcePath)
        ? {...t,available:online.has(normalizeAudioSourcePath(occurrenceSource(t.sourcePath)))} : t)}
    })
  }, [sessionPlaylists,externalFolders])
  useLayoutEffect(()=>{
    for (const playlist of visibleSessionPlaylists) {
      if (playlist.tracks.some(track=>isExternalPath(track.sourcePath))) {
        sessionPlaylistDescriptorsRef.current.set(playlistScope(playlist),playlist)
      }
    }
  },[visibleSessionPlaylists])
  const visibleLibraryFolderPlaylists = useMemo(() => libraryFolderPlaylists.flatMap(source => {
    const root = folderSettings?.roots.find(root => folderSelectionPath(root.path) === folderSelectionPath(source.sourcePath))
    return root && isRootSelectionActive(root) ? [projectSelectedFolder(source, root)] : []
  }).concat(externalFolders), [folderSettings, libraryFolderPlaylists,externalFolders])

  return {
    startupRestoreReady,
    resumeFromTray,
    hadSavedSession: savedSession !== null,
    track,
    artwork: presentationArtwork,
    artworkPrefetchCandidate: artworkPrefetchCandidates[0] ?? null,
    artworkPrefetchCandidates,
    selectionActivitySequence,
    selectionVisualIntent,
    automaticContinuationVisual,
    detailsPending,
    contentState,
    queueTracks,
    unavailableTrackIds,
    // The duration channel must see the list as soon as it is known, not only
    // after the first track finishes loading.
    playlistDurationTracks: folderPlaylist?.tracks ?? pendingDurationPlaylist?.tracks,
    sessionPlaylists: visibleSessionPlaylists,
    libraryFolderPlaylists: visibleLibraryFolderPlaylists,
    libraryAddedTimes,
    libraryShuffleOrder,
    isLibraryFolderScope,
    folderSelection: {
      isOpen: folderSelectionOpen, committed: folderSettings, isSaving: folderSelectionSaving,
      error: folderSelectionError,
      onOpenChange: (open: boolean) => { if (!folderSelectionSaving) setFolderSelectionOpen(open) },
      onPickFolders: selectLibraryFolders,
      onListDirectories: listLibraryFolderDirectories,
      onSave: saveFolderSelection,
    },
    activeFolderPaths,
    selectedFolderPaths,
    libraryFolderErrors,
    libraryStatus,
    libraryRestorePending,
    libraryImportPending,
    libraryRescanPending,
    rescanSelectedLibraryFolders,
    playlistRescanPending,
    rescanPlaylists,
    playlistRestorePending,
    selectFolders,
    importPlaylist,
    streamPlaylist,
    streamsLoading,
    streamsError,
    refreshStreams,
    addStream,
    async resetSongStats(path: string) {
      const key = normalizeAudioSourcePath(path)
      if (!/^https?:/i.test(key)) await clearHistoryStats(key)
      const counts = mostPlayedRef.current.filter(entry => entry.sourcePath !== key)
      const recent = recentlyPlayedRef.current.filter(entry => entry.sourcePath !== key)
      writeMostPlayed(counts)
      mostPlayedRef.current = counts
      setMostPlayed(counts)
      writeRecentlyPlayed(recent)
      recentlyPlayedRef.current = recent
      setRecentlyPlayed(recent)
    },
    async refreshEditedTrack(path: string) {
      await hydrationInFlightRef.current.get(path)?.catch(() => undefined)
      hydratedAudioTrackCacheRef.current.delete(path)
      const track = await hydrateAudioTrack(path)
      if (playlistSummaryDisposedRef.current) return
      // Update only this row across overlapping sources. A pass already reading
      // the old file must be superseded before it can publish stale tags.
      const format = track.metadata.audioFormat
      const row = playlistTrackRowFromSummary(track, {
        ...track.metadata, bitDepth: format?.bitDepth ?? null, sampleRateHz: format?.sampleRateHz ?? null,
        bitrateKbps: format?.bitrateKbps ?? null, codec: format?.codec ?? null,
      })
      for (const [scope, run] of playlistSummaryRunRef.current) {
        const source = findPlaylistForScope(scope)
        if (!source?.tracks.some(item => item.id === track.id && item.sourcePath === path)) continue
        if (playlistSummaryStatusRef.current[scope] === 'loading') {
          ensurePlaylistSummaries(scope, source, true)
        } else {
          commitPlaylistSummaryRows(scope, run.runId, run.fingerprint, new Map([[track.id, path]]), { [track.id]: row })
        }
      }
      hydratedCacheSet(hydratedAudioTrackCacheRef.current, path, track)
      if (audioTrackRef.current?.id === track.id) {
        audioTrackRef.current = track
        setAudioTrack(track)
      }
      const metadata = { ...playlistTrackMetadataRef.current }
      delete metadata[track.id]
      playlistTrackMetadataRef.current = metadata
      setPlaylistTrackMetadata(metadata)
      commitPlaylistTrackMetadata(track)
      const visual = playlistTrackVisualsRef.current[track.id]
      if (visual) publishPlaylistVisuals({ ...playlistTrackVisualsRef.current, [track.id]: { ...visual, ...audioTrackToPlaylistVisual(track) } }, [track.id])
    },
    deleteStreams,
    createPlaylist,
    createEmptyPlaylist,
    preparePlaylistAdd,
    createAddPlaylist,
    reorderSongs,
    bookmarks,
    bookmarkRestoring,
    bookmarkProgressMotion,
    createBookmark,
    deleteBookmarks,
    restoreBookmark,
    mostPlayed,
    clearMostPlayed,
    recentlyPlayed,
    backupTracks: selectedLibraryTracks,
    exportLists(include:boolean) {
      return [...sessionPlaylistDescriptorsRef.current.values()]
        .filter(list => !playbackQueueOrigin(list) && (list.sourceKind === 'custom' || include && list.sourceKind === 'm3u8'))
        .map(list => ({name:list.sourceName, tracks:list.tracks.map(track =>
          [track.sourcePath, ratingsRef.current[track.id] ?? 0] as [string,number])}))
    },
    async resetStatistics() {
      try {
        await clearHistoryStats()
      } catch (error) {
        toast.error('播放历史清除失败：' + String(error))
        return
      }
      try {
        writeRecentlyPlayed([])
        writeMostPlayed([])
        recentlyPlayedRef.current = []
        mostPlayedRef.current = []
        setRecentlyPlayed([])
        setMostPlayed([])
        recentTrackerRef.current.restart()
        toast.success('播放统计已重置')
      } catch { toast.error('播放历史已清除，旧播放统计重置失败，请重试') }
    },
    allSongsManualOrder: manualOrders.has(null),
    allSongsManualPaths: manualOrders.get(null),
    addToPlaylist,
    removeFromPlaylist,
    deleteSongs,
    deletePlaylists,
    deletePending: deletePending || libraryRestorePending || playlistRestorePending || libraryImportPending,
    clearSelectedLibraryFolders,
    activePlaylistScope: folderPlaylist ? playlistScope(folderPlaylist) : null,
    playbackSourceScope: playbackQueueOrigin(folderPlaylist)?.sourceScope
      ?? (folderPlaylist && !playbackQueueOrigin(folderPlaylist) ? playlistScope(folderPlaylist) : null),
    playbackQueueKind: playbackQueueOrigin(folderPlaylist)?.kind,
    renamePlaylist, removeQueueEntries,
    libraryQueue, currentQueueEntryId: playbackQueueOrigin(folderPlaylist)?.kind === 'queue' ? currentQueueEntryId : null, addToLibraryQueue, addCollectionsToLibraryQueue, clearLibraryQueue, playLibraryQueue,
    selectPlaybackQueueTrack,
    shufflePlaybackQueue,
    selectSessionPlaylistTrack,
    playlistDurationScope: folderPlaylist
      ? playlistScope(folderPlaylist)
      : pendingDurationPlaylist ? playlistScope(pendingDurationPlaylist) : currentAudioTrack?.sourcePath ?? '',
    playlistTrackMetadata,
    get playlistTrackVisuals() { return playlistTrackVisualsRef.current },
    playlistArtworkSource,
    /**
     * The current hero publication, as a read-only handle.
     *
     * Deliberately NOT a second row source: it exposes the display identity, the
     * tier and the published snapshot so a *display* layer can decide whether an
     * image it is already showing still describes the detail page on screen
     * (scheme §3's sticky hold across an owner handover). It is not indexed by
     * track id and cannot be written from outside this hook.
     */
    get playlistHeroPublication() {
      const visual = playlistHeroVisualRef.current
      const source = playlistHeroSourceRef.current
      const edge = playlistHeroEdgeRef.current
      if (!visual?.coverThumbnail || !source) return undefined
      return {
        identity: heroDisplayIdentity(source),
        edge,
        image: visual.coverThumbnail,
        presentation: visual.presentation,
        source,
      }
    },
    playlistTrackSummariesByScope,
    playlistSummaryStatusByScope,
    ensurePlaylistSummaries,
    playlistName: folderPlaylist ? playlistDisplayName(folderPlaylist) : undefined,
    currentFeedback: track ? feedbackByTrackId[track.id] : undefined,
    feedbackByTrackId,
    ratingsByTrackId,
    setTrackRating,
    shuffleMode,
    repeatMode,
    queueOpen,
    playing,
    progress,
    duration,
    timelineInteraction,
    visualTimelineClock,
    volume,
    volumeBusy,
    volumeDisabled: audioBusy || selectionPending || transportBusy || volumeBusy || timelineInteraction === 'seeking',
    audioBusy,
    selectionPending,
    statusText,
    transportBusy,
    transportTransition: audioState?.transportTransition ?? null,
    transportSettledRequestId: audioState?.transportSettledRequestId ?? null,
    audioState,
    audioOutputInfo,
    currentAudioTrack,
    startProgressPreview,
    setProgress,
    commitProgress,
    cancelProgressPreview,
    openAudio: () => void openAndMaybePlay(false),
    openAudioAndPlay: () => void openAndMaybePlay(true),
    previous: () => void changeFolderTrack(-1),
    next: () => void changeFolderTrack(1),
    prepareTrackCardPreview,
    primeTrackArtwork,
    commitTrackCardPreview,
    discardTrackCardPreview,
    togglePlayback,
    transitionPlayback,
    cycleShuffleMode: (mode?: ShuffleMode) => {
      pageShuffleSessionRef.current = null
      categoryShuffleSessionRef.current = null
      globalFlatShuffleSessionRef.current = null
      pageShuffleScopeLockedRef.current = false
      setLibraryShuffleOrder(undefined)
      trackCardPreviewIdRef.current += 1
      preparedTrackCardPreviewRef.current = null
      artworkPrefetchGenerationRef.current += 1
      artworkPrefetchKeyRef.current = null
      setArtworkPrefetchCandidates([])
      setShuffleMode((value) => typeof mode === 'string' ? mode : nextShuffleMode[value])
    },
    cycleRepeatMode: (mode?: RepeatMode) => {
      trackCardPreviewIdRef.current += 1
      preparedTrackCardPreviewRef.current = null
      artworkPrefetchGenerationRef.current += 1
      artworkPrefetchKeyRef.current = null
      setArtworkPrefetchCandidates([])
      setRepeatMode((value) => typeof mode === 'string' ? mode : nextRepeatMode[value])
    },
    toggleTrackFeedback,
    changeVolume,
    toggleQueue: () => setQueueOpen((value) => !value),
    selectQueueTrack,
    setVisiblePlaylistTrackIds,
    refreshAudioState,
    stopAudioPlayback,
  }
}
