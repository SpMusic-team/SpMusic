import { convertFileSrc, invoke } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
// Single source of truth for the duration batch bound. It is declared in the
// duration model (next to the scanner that chunks by it) and re-exported here so
// every caller keeps importing it from this service. It MUST stay identical to
// the Rust constant `MAX_DURATION_BATCH_PATHS`
// (`src-tauri/src/audio/playlist_duration.rs`); both sides change in the same
// commit (see `docs/architecture/playlist-duration-cache.md`, ruling 7 / risk R7).
import { AUDIO_PLAYLIST_DURATION_BATCH_LIMIT } from '../model/playlistDuration'

export { AUDIO_PLAYLIST_DURATION_BATCH_LIMIT }

export const AUDIO_STATE_CHANGED_EVENT = 'audio_state_changed'
export const AUDIO_TRACK_DETAILS_CHANGED_EVENT = 'audio_track_details_changed'
export const AUDIO_VISUALIZATION_FRAME_EVENT = 'audio_visualization_frame'

// During a crossfade both canvases may need the same PCM stream.
let pcmUsers = 0
let pcmRequest = Promise.resolve()
function requestPcm(enabled: boolean) {
  pcmRequest = pcmRequest.then(() => invoke<void>('audio_visualization_pcm', { enabled }))
    .catch(error => console.error('无法切换可视化音频采样', error))
}
export function subscribeVisualizationPcm() {
  if (++pcmUsers === 1) requestPcm(true)
  return () => {
    if (--pcmUsers === 0) requestPcm(false)
  }
}

export type AudioVisualizationFrame = {
  pcm?: number[]
  generation: number
  trackId: string
  /** 48 fixed logarithmic frequency bands, ordered low to high, each normalized to 0..1. */
  bars: number[]
}

export async function listenAudioVisualizationFrame(
  handler: (frame: AudioVisualizationFrame) => void,
): Promise<UnlistenFn> {
  return listen<AudioVisualizationFrame>(AUDIO_VISUALIZATION_FRAME_EVENT, (event) => {
    handler(event.payload)
  })
}

export type AudioPlaybackPhase =
  | 'idle'
  | 'loading'
  | 'ready'
  | 'playing'
  | 'paused'
  | 'stopped'
  | 'ended'
  | 'error'

export type AudioErrorCode =
  | 'USER_CANCELLED'
  | 'SUPERSEDED'
  | 'NO_TRACK_LOADED'
  | 'INVALID_PATH'
  | 'FILE_NOT_FOUND'
  | 'UNREADABLE_FILE'
  | 'UNSUPPORTED_FORMAT'
  | 'PLAYBACK_INIT_FAILED'
  | 'PLAYBACK_FAILED'
  | 'UNSUPPORTED_OPERATION'
  | 'INVALID_VOLUME'
  | 'INTERNAL_ERROR'

export type AudioTrackRef = {
  songId?: string
  sourceKind?: 'file' | 'stream'
  stationName?: string
  id: string
  sourcePath: string
  fileName: string
  durationMs: number | null
  metadata: AudioTrackMetadata
}

export type AudioOutputInfo = {
  method: string
  deviceName: string
  bitDepth: number
  sampleRateHz: number
}

export type AudioTrackMetadata = {
  title: string | null
  artist: string | null
  album: string | null
  albumArtist: string | null
  composer?: string | null
  genre: string | null
  year: number | null
  trackNumber: number | null
  discNumber: number | null
  comment: string | null
  lyrics: string | null
  coverArt: AudioCoverArt | null
  audioFormat: AudioFormatMetadata | null
}

export type AudioFormatMetadata = {
  bitDepth: number | null
  sampleRateHz: number | null
  bitrateKbps: number | null
  codec: string | null
}

export type AudioCoverArt = {
  mimeType: string
  filePath: string | null
  dataUrl: string | null
  byteLen: number
}

export type AudioPlaylistCoverSource = {
  id: string
  sourcePath: string
  coverArt: AudioCoverArt | null
}

/**
 * 播放页封面允许的解码档位。必须与 Rust 侧 `ALLOWED_MAX_EDGES` 保持一致
 * （`cover_pixels.rs`，其自身有 `assert_eq!` 测试锚定）。
 *
 * 包含 512 / 768 是为了小窗口：播放页封面在 1120x720 窗口下只有 362 px，
 * 若最小档位是 1024，会为它分配 4 MB backing（约 8 倍像素浪费）。
 */
export type AudioCoverPixelsMaxEdge = 256 | 512 | 768 | 1024 | 1152 | 1536 | 2048 | 3072

export type AudioLoadCoverPixelsInput = {
  filePath: string
  maxEdge: AudioCoverPixelsMaxEdge
  requestId: number
}

export type AudioLoadPlaylistCoverPixelsInput = {
  clientId: string
  filePath: string
  maxEdge: 128 | 256 | 512
  windowGeneration: number
}

export type AudioLoadTrackThumbnailInput = {
  clientId: string
  sourcePath: string
  maxEdge: 128 | 256
  windowGeneration: number
}

export type AudioLoadFolderThumbnailInput = {
  clientId: string
  rootPath: string
  directoryPath: string
  maxEdge: 128 | 256
  windowGeneration: number
}

/**
 * List-cover reference returned by the asset path lane.
 *
 * The path is absolute and may only be handed to {@link audioThumbnailPathUrl}
 * (`convertFileSrc`). `width`/`height` are the real JPEG dimensions rather than
 * an echo of `maxEdge`, because small originals are never upsampled. `byteLength`
 * is the encoded JPEG size, which is what the renderer budgets against.
 */
export type AudioThumbnailPath = {
  path: string
  width: number
  height: number
  byteLength: number
}

/**
 * Edges the PATH lane accepts, for playlist, track and folder alike.
 *
 * Kept separate from the pixel lane's `128 | 256 | 512` on purpose: the path lane hands
 * back a file on disk, so a 1536 hero costs a bigger JPEG, not a resident RGBA buffer.
 * The backend whitelist is `ALLOWED_PATH_MAX_EDGES` in `cover_pixels.rs`.
 *
 * 2048 is ACCEPTED here, but no UI owner requests it: the hero selector's buckets stop at
 * 1536 (`HERO_EDGE_BUCKETS` in `heroCoverEdge.ts`) and `heroPathEdge` forwards only 1024 and
 * 1536. The channel keeps 2048 so the protocol can serve it once a narrower investigation
 * explains the renderer growth measured at that tier; the deliberate asymmetry between
 * "what the channel accepts" and "what the UI selects" is asserted in
 * `crossBoundaryEdgeParity.test.mjs`. Both halves must move together.
 */
export type AudioThumbnailPathMaxEdge = 128 | 256 | 512 | 1024 | 1536 | 2048

export type AudioLoadTrackThumbnailPathInput = {
  clientId: string
  sourcePath: string
  maxEdge: AudioThumbnailPathMaxEdge
  windowGeneration: number
}

export type AudioLoadFolderThumbnailPathInput = {
  clientId: string
  rootPath: string
  directoryPath: string
  maxEdge: AudioThumbnailPathMaxEdge
  windowGeneration: number
}

export type AudioLoadPlaylistCoverThumbnailPathInput = {
  clientId: string
  filePath: string
  maxEdge: AudioThumbnailPathMaxEdge
  windowGeneration: number
}

export type AudioCoverPixels = {
  release?: () => void
  width: number
  height: number
  stride: number
  flags: number
  sourceWidth: number
  sourceHeight: number
  pixels: Uint8ClampedArray<ArrayBuffer>
}

export type AudioCoverPixelsError = {
  code: string
  message: string
  recoverable: boolean
}

export type AudioCommandError = {
  code: AudioErrorCode
  message: string
  recoverable: boolean
}

export type AudioPlaylistDuration = {
  sourcePath: string
  durationMs: number | null
  error: AudioCommandError | null
}

class PlaylistDurationProtocolError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PlaylistDurationProtocolError'
  }
}

/**
 * Read-only tag snapshot of one local audio file. Every field is `null` when the
 * file carries no such tag or property; the batch channel never reports cover
 * art, lyrics, sidecar data or a duration (duration stays authoritative on
 * `probeAudioPlaylistDurations` / the hydration path).
 */
export type PlaylistTrackTagSummary = {
  genre?: string | null
  title: string | null
  artist: string | null
  album: string | null
  albumArtist: string | null
  composer?: string | null
  year: number | null
  trackNumber?: number | null
  discNumber?: number | null
  bitDepth: number | null
  sampleRateHz: number | null
  bitrateKbps: number | null
  codec: string | null
}

export type AudioPlaylistTrackSummaryItem = {
  sourcePath: string
  summary: PlaylistTrackTagSummary | null
  error: AudioCommandError | null
}

/** Upper bound per batch, mirroring the Rust command's own limit. */
export const AUDIO_PLAYLIST_TRACK_SUMMARY_BATCH_LIMIT = 256

class PlaylistTrackSummaryProtocolError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PlaylistTrackSummaryProtocolError'
  }
}

function nullableSummaryText(value: unknown): string | null {
  if (value === null || value === undefined) return null
  if (typeof value === 'string') return value
  throw new PlaylistTrackSummaryProtocolError('Playlist track summary text field is invalid')
}

function nullableSummaryNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value
  throw new PlaylistTrackSummaryProtocolError('Playlist track summary numeric field is invalid')
}

function nullablePositiveTagNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= 0xffff_ffff ? value : null
}

// Unknown extra fields are ignored on purpose: the command may grow additive
// fields without forcing every playlist into the fallback path.
function parsePlaylistTrackTagSummary(value: unknown): PlaylistTrackTagSummary {
  if (!value || typeof value !== 'object') {
    throw new PlaylistTrackSummaryProtocolError('Playlist track summary response item is invalid')
  }
  const summary = value as Partial<PlaylistTrackTagSummary>
  return {
    title: nullableSummaryText(summary.title),
    artist: nullableSummaryText(summary.artist),
    album: nullableSummaryText(summary.album),
    albumArtist: nullableSummaryText(summary.albumArtist),
    composer: nullableSummaryText(summary.composer),
    genre: nullableSummaryText(summary.genre),
    year: nullablePositiveTagNumber(summary.year),
    ...(summary.trackNumber !== undefined ? { trackNumber: nullablePositiveTagNumber(summary.trackNumber) } : {}),
    ...(summary.discNumber !== undefined ? { discNumber: nullablePositiveTagNumber(summary.discNumber) } : {}),
    bitDepth: nullableSummaryNumber(summary.bitDepth),
    sampleRateHz: nullableSummaryNumber(summary.sampleRateHz),
    bitrateKbps: nullableSummaryNumber(summary.bitrateKbps),
    codec: nullableSummaryText(summary.codec),
  }
}

export async function probeAudioPlaylistTrackSummaries(
  paths: string[],
): Promise<AudioPlaylistTrackSummaryItem[]> {
  if (paths.length > AUDIO_PLAYLIST_TRACK_SUMMARY_BATCH_LIMIT) {
    throw new PlaylistTrackSummaryProtocolError('Playlist track summary batch exceeds 256 paths')
  }
  const response = await invoke<unknown>('audio_probe_playlist_track_summaries', { input: { paths } })
  if (!Array.isArray(response) || response.length !== paths.length) {
    throw new PlaylistTrackSummaryProtocolError('Playlist track summary response count is invalid')
  }
  return response.map((value: unknown, index) => {
    if (!value || typeof value !== 'object') {
      throw new PlaylistTrackSummaryProtocolError('Playlist track summary response item is invalid')
    }
    const item = value as Partial<AudioPlaylistTrackSummaryItem>
    if (item.sourcePath !== paths[index]) {
      throw new PlaylistTrackSummaryProtocolError('Playlist track summary response path echo is invalid')
    }
    if (item.error !== null && item.error !== undefined
      && (!isAudioCommandError(item.error) || typeof item.error.recoverable !== 'boolean')) {
      throw new PlaylistTrackSummaryProtocolError('Playlist track summary response error is invalid')
    }
    return {
      sourcePath: item.sourcePath,
      summary: item.summary === null || item.summary === undefined
        ? null
        : parsePlaylistTrackTagSummary(item.summary),
      error: item.error ?? null,
    }
  })
}

export async function probeAudioPlaylistDurations(paths: string[]): Promise<AudioPlaylistDuration[]> {
  if (paths.length > AUDIO_PLAYLIST_DURATION_BATCH_LIMIT) {
    throw new PlaylistDurationProtocolError(`Playlist duration batch exceeds ${AUDIO_PLAYLIST_DURATION_BATCH_LIMIT} paths`)
  }
  const response = await invoke<unknown>('audio_probe_playlist_durations', { input: { paths } })
  if (!Array.isArray(response) || response.length !== paths.length) throw new PlaylistDurationProtocolError('Playlist duration response count is invalid')
  return response.map((value: unknown, index) => {
    if (!value || typeof value !== 'object') throw new PlaylistDurationProtocolError('Playlist duration response item is invalid')
    const item = value as Partial<AudioPlaylistDuration>
    if (item.sourcePath !== paths[index]
      || (item.durationMs !== null && (typeof item.durationMs !== 'number' || !Number.isFinite(item.durationMs) || item.durationMs < 0))
      || (item.error !== null && (!isAudioCommandError(item.error) || typeof item.error.recoverable !== 'boolean'))) {
      throw new PlaylistDurationProtocolError('Playlist duration response fields are invalid')
    }
    return { sourcePath: item.sourcePath, durationMs: item.durationMs, error: item.error }
  })
}

export const isExternalPath = (path:string) => /[\\/]spmusic-source-v1[\\/]/i.test(path)

export type ExternalSource = { id:string, path:string, phone:boolean, label:string, count:number, revision:number, recognition:boolean }
export type SourceChanges = { id:string, added:number, updated:number, removed:number, unchanged:number, moved:number }
export type ExternalPosition = [stable:string, actual:string, proof:[string,number]|null]
export type SourceAction = {action:'list'|'phone'} | {action:'webdav',url:string,user:string,password:string}
  | {action:'remove'|'probe',id:string,revision:number}
  | {action:'scan',id:string,revision:number,reuse?:boolean}
  | {action:'recognition',id:string,revision:number,enabled:boolean}
export async function bindExternalTracks(folders:AudioFolderPlaylist[]) {
  for (const folder of folders) await bindTracks?.(folder.tracks)
}
export type SourceProgress = [job:number,phase:'directory'|'verify'|'commit',done:number,total:number]
export function sourceProgress(update:(value:SourceProgress)=>void) {
  return listen<SourceProgress>('library_source_progress',event=>update(event.payload))
}
export function cancelSourceScan(job:number) {
  return invoke('library_sources',{input:{action:'cancel',job}})
}
export async function librarySources(input:SourceAction,job?:number) {
  const result = await invoke<{sources:ExternalSource[], playlist:AudioFolderPlaylist|null, changes?:SourceChanges|null,positions?:ExternalPosition[]}>('library_sources',{input,job})
  if (result.playlist) await bindTracks?.(result.playlist.tracks)
  return result
}

let playIntent = 0
async function prepareSource(path:string, intent:number, progressive=false) {
  try { await invoke('library_prepare_source',{path,progressive}) }
  catch (error) { throw {code:'UNREADABLE_FILE',message:String(error),recoverable:true} }
  if (intent !== playIntent) throw {code:'SUPERSEDED',message:'已切换歌曲',recoverable:true}
}

let gaplessRevision = 0
export async function queueGapless(generation:number,path:string|null) {
  // Never download the next song speculatively. Uncached tracks use normal playback.
  await invoke('audio_gapless_next',{generation,path:path && isExternalPath(path) ? null : path,revision:++gaplessRevision})
}

export type AudioPlaybackState = {
  gapless?: boolean
  playbackRate?: number
  advanceMs?: number
  gapMs?: number
  preloadMs?: number
  outputDelayMs?: number
  phase: AudioPlaybackPhase
  generation: number | null
  currentTrackId: string | null
  positionMs: number
  durationMs: number | null
  volume: number
  error: AudioCommandError | null
  transportTransition: AudioTransportTransition | null
  transportSettledRequestId: number | null
}

export type AudioTransportTarget = 'playing' | 'paused'

export type AudioTransportTransition = {
  requestId: number
  target: AudioTransportTarget
  durationMs: number
}

export type AudioTransitionPlaybackInput = AudioTransportTransition & {
  expectedTrackId: string
}

export type AudioOpenFileInput = {
  filters?: Array<{ name: string; extensions: string[] }>
}

export type AudioFolderTrackRef = {
  songId?: string
  sourceKind?: 'file' | 'stream'
  stationName?: string
  title?: string
  createdAtMs?: number
  id: string
  sourcePath: string
  fileName: string
  available: boolean
  /** Filesystem creation time. Optional for older saved queues. */
  fileCreatedAtMs?: number | null
  /** Filesystem modification time in Unix milliseconds. Optional for older saved queues. */
  fileModifiedAtMs?: number | null
}

export type AudioPlaylistSourceKind = 'folder' | 'm3u8' | 'custom' | 'streams'

export type AudioFolderPlaylist = {
  directoryPaths?: string[]
  directoryModifiedAtMs?: Record<string, number>
  libraryAddedAtMs?: number
  fileModifiedAtMs?: number
  directoryPath: string
  directoryName: string
  sourceKind: AudioPlaylistSourceKind
  sourcePath: string
  sourceName: string
  selectedIndex: number
  tracks: AudioFolderTrackRef[]
}

export type AudioOpenSourceResult =
  | { kind: 'track'; track: AudioTrackRef }
  | { kind: 'playlist'; playlist: AudioFolderPlaylist }

export type AudioPlayInput = {
  restart?: boolean
}

export type AudioLoadAndPlayInput = {
  path: string
  requestId: number
  /** Initial track-relative position, committed before playback starts. */
  initialPositionMs?: number
}

export type AudioLoadAndPlayResult = {
  requestId: number
  generation: number
  trackId: string
  fileName: string
  state: AudioPlaybackState
}

export type AudioTrackDetailsChanged =
  | {
    kind: 'ready'
    requestId: number
    generation: number
    track: AudioTrackRef
  }
  | {
    kind: 'error'
    requestId: number
    generation: number
    trackId: string
    error: AudioCommandError
  }

export type AudioEmbedLyricsInput = {
  path: string
  lyrics: string
}

type BindTracks = (tracks: (AudioTrackRef | AudioFolderTrackRef)[]) => Promise<void>
let bindTracks: BindTracks | undefined
export function setIdentityBinder(binder: BindTracks | undefined) {
  bindTracks = binder
}

async function bindTrack(track: AudioTrackRef) {
  if (track) await bindTracks?.([track])
  return track
}

export async function openAudioFile(input?: AudioOpenFileInput): Promise<AudioTrackRef> {
  return bindTrack(await invoke<AudioTrackRef>('audio_open_file', { input: input ?? null }))
}

export async function openAudioSource(): Promise<AudioOpenSourceResult> {
  const result = await invoke<AudioOpenSourceResult>('audio_open_source')
  if (result) await bindTracks?.(result.kind === 'track' ? [result.track] : result.playlist.tracks)
  return result
}

export async function loadAudioFile(path: string): Promise<AudioTrackRef> {
  const intent = ++playIntent
  if (isExternalPath(path)) await prepareSource(path,intent)
  return bindTrack(await invoke<AudioTrackRef>('audio_load_file', { input: { path } }))
}

export async function preloadAudio(path:string):Promise<void> {
  if (isExternalPath(path)) return
  await invoke('audio_preload',{path})
}

export async function loadAndPlayAudio(input: AudioLoadAndPlayInput): Promise<AudioLoadAndPlayResult> {
  const intent = ++playIntent
  if (isExternalPath(input.path)) await prepareSource(input.path,intent,!input.initialPositionMs)
  return invoke<AudioLoadAndPlayResult>('audio_load_and_play', { input })
}

export async function hydrateAudioTrack(path: string): Promise<AudioTrackRef> {
  return bindTrack(await invoke<AudioTrackRef>('audio_hydrate_track', { input: { path } }))
}

export async function probeAudioPlaylistCover(path: string): Promise<AudioPlaylistCoverSource> {
  const response = await invoke<unknown>('audio_probe_playlist_cover', { input: { path } })
  if (!response || typeof response !== 'object') throw new Error('Invalid playlist cover source response')
  const source = response as Partial<AudioPlaylistCoverSource>
  const cover = source.coverArt
  if (
    typeof source.id !== 'string' || !source.id
    || typeof source.sourcePath !== 'string' || !source.sourcePath
    || (cover !== null && (
      !cover || typeof cover !== 'object'
      || typeof cover.mimeType !== 'string'
      || !(cover.filePath === null || typeof cover.filePath === 'string')
      || !(cover.dataUrl === null || typeof cover.dataUrl === 'string')
      || !Number.isSafeInteger(cover.byteLen) || cover.byteLen <= 0 || cover.byteLen > 16 * 1024 * 1024
    ))
  ) throw new Error('Invalid playlist cover source response')
  return source as AudioPlaylistCoverSource
}

export async function embedAudioLyrics(input: AudioEmbedLyricsInput): Promise<AudioTrackRef> {
  return invoke<AudioTrackRef>('audio_embed_lyrics', { input })
}

const COVER_PIXELS_HEADER_LENGTH = 40
const COVER_PIXELS_MAX_SOURCE_EDGE = 16_384
const COVER_PIXELS_RGBA8 = 1
const COVER_PIXELS_KNOWN_FLAGS = 0b11

function coverPixelBytes(response: ArrayBuffer | Uint8Array): Uint8Array {
  if (response instanceof Uint8Array) return response
  if (response instanceof ArrayBuffer) return new Uint8Array(response)
  throw new Error('Cover pixel response is not binary data')
}

function parseCoverPixels(
  response: ArrayBuffer | Uint8Array,
  maxEdge: AudioLoadCoverPixelsInput['maxEdge'] | AudioLoadPlaylistCoverPixelsInput['maxEdge'],
): AudioCoverPixels {
  const bytes = coverPixelBytes(response)
  if (bytes.byteLength < COVER_PIXELS_HEADER_LENGTH) throw new Error('Cover pixel response header is truncated')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (
    view.getUint8(0) !== 0x53
    || view.getUint8(1) !== 0x50
    || view.getUint8(2) !== 0x58
    || view.getUint8(3) !== 0x52
  ) throw new Error('Cover pixel response magic is invalid')
  if (view.getUint16(4, true) !== 1 || view.getUint16(6, true) !== COVER_PIXELS_HEADER_LENGTH) {
    throw new Error('Cover pixel response version is unsupported')
  }

  const width = view.getUint32(8, true)
  const height = view.getUint32(12, true)
  const stride = view.getUint32(16, true)
  const pixelFormat = view.getUint32(20, true)
  const pixelLen = view.getUint32(24, true)
  const flags = view.getUint32(28, true)
  const sourceWidth = view.getUint32(32, true)
  const sourceHeight = view.getUint32(36, true)
  const expectedStride = width * 4
  const expectedPixelLen = expectedStride * height
  if (
    width === 0
    || height === 0
    || width > maxEdge
    || height > maxEdge
    || sourceWidth === 0
    || sourceHeight === 0
    || sourceWidth > COVER_PIXELS_MAX_SOURCE_EDGE
    || sourceHeight > COVER_PIXELS_MAX_SOURCE_EDGE
    || !Number.isSafeInteger(expectedStride)
    || !Number.isSafeInteger(expectedPixelLen)
    || stride !== expectedStride
    || pixelFormat !== COVER_PIXELS_RGBA8
    || pixelLen !== expectedPixelLen
    || flags !== (flags & COVER_PIXELS_KNOWN_FLAGS)
    || bytes.byteLength !== COVER_PIXELS_HEADER_LENGTH + pixelLen
  ) throw new Error('Cover pixel response metadata is inconsistent')
  if (!(bytes.buffer instanceof ArrayBuffer)) throw new Error('Cover pixel response buffer is unsupported')

  return {
    width,
    height,
    stride,
    flags,
    sourceWidth,
    sourceHeight,
    pixels: new Uint8ClampedArray(bytes.buffer, bytes.byteOffset + COVER_PIXELS_HEADER_LENGTH, pixelLen),
  }
}

type CoverEvent = { additionalData?: { spmusicCover?: string }; getBuffer(): ArrayBuffer }
type WebView = {
  addEventListener(name: 'sharedbufferreceived', listener: (event: CoverEvent) => void): void
  releaseBuffer(buffer: ArrayBuffer): void
}

type Lease = { buffer: ArrayBuffer; release(): void }

// WebView2 can deliver the shared mapping before or after the invoke result.
// Keep a listener for late deliveries even after the requesting layer left.
const pendingCovers = new Map<string, (lease: Lease) => void>()
let listeningForCovers = false
let sharedCoversDisabled = false

function expectSharedCover(requestId: number) {
  if (sharedCoversDisabled || typeof window === 'undefined') return
  const webview = (window as Window & { chrome?: { webview?: WebView } }).chrome?.webview
  if (!webview?.releaseBuffer || !webview.addEventListener) return
  if (!listeningForCovers) {
    webview.addEventListener('sharedbufferreceived', event => {
      const key = event.additionalData?.spmusicCover
      if (typeof key !== 'string') return
      const buffer = event.getBuffer()
      const receive = pendingCovers.get(key)
      if (!receive) {
        webview.releaseBuffer(buffer)
        return
      }
      pendingCovers.delete(key)
      receive({ buffer, release: () => webview.releaseBuffer(buffer) })
    })
    listeningForCovers = true
  }
  const key = String(requestId)
  let lease: Lease | undefined
  let wake: (() => void) | undefined
  pendingCovers.set(key, received => {
    lease = received
    wake?.()
  })
  return {
    async take() {
      if (!lease) {
        await new Promise<void>(resolve => {
          const timer = window.setTimeout(resolve, 250)
          wake = () => { window.clearTimeout(timer); resolve() }
        })
      }
      const result = lease
      lease = undefined
      if (!result) sharedCoversDisabled = true
      return result
    },
    dispose() {
      pendingCovers.delete(key)
      lease?.release()
      lease = undefined
    },
  }
}

export async function loadAudioCoverPixels(
  input: AudioLoadCoverPixelsInput,
  retryId?: () => number,
): Promise<AudioCoverPixels> {
  const delivery = retryId && input.maxEdge >= 512 ? expectSharedCover(input.requestId) : undefined
  if (delivery && retryId) {
    try {
      const response = await invoke<ArrayBuffer | Uint8Array>('audio_load_cover_pixels', { input, sharedBuffer: true })
      if (response.byteLength) return parseCoverPixels(response, input.maxEdge)
      const lease = await delivery.take()
      if (lease) {
        try {
          return { ...parseCoverPixels(lease.buffer, input.maxEdge), release: lease.release }
        } catch {
          lease.release()
        }
      }
    } finally {
      delivery.dispose()
    }
    // The coordinator rejects reused IDs, including an already posted frame.
    return loadAudioCoverPixels({ ...input, requestId: retryId() })
  }
  const response = await invoke<ArrayBuffer | Uint8Array>('audio_load_cover_pixels', { input })
  return parseCoverPixels(response, input.maxEdge)
}

export async function loadAudioPlaylistCoverPixels(
  input: AudioLoadPlaylistCoverPixelsInput,
): Promise<AudioCoverPixels> {
  const response = await invoke<ArrayBuffer | Uint8Array>('audio_load_playlist_cover_pixels', { input })
  return parseCoverPixels(response, input.maxEdge)
}

export async function loadAudioTrackThumbnail(input: AudioLoadTrackThumbnailInput): Promise<AudioCoverPixels | null> {
  const response = await invoke<ArrayBuffer | Uint8Array>('audio_load_track_thumbnail', { input })
  if (coverPixelBytes(response).byteLength === 0) return null
  return parseCoverPixels(response, input.maxEdge)
}

export async function loadAudioFolderThumbnail(input: AudioLoadFolderThumbnailInput): Promise<AudioCoverPixels | null> {
  const response = await invoke<ArrayBuffer | Uint8Array>('audio_load_folder_thumbnail', { input })
  if (coverPixelBytes(response).byteLength === 0) return null
  return parseCoverPixels(response, input.maxEdge)
}

export async function beginAudioPlaylistCoverWindow(clientId: string): Promise<number> {
  return invoke<number>('audio_begin_playlist_cover_window', { input: { clientId } })
}

// A separate query keeps the existing cover-window generation response numeric.
export async function queryPlaylistDecodePermitWidth(): Promise<unknown> {
  return invoke<unknown>('audio_playlist_decode_permit_width')
}

// The path lane never carries pixels: it returns an absolute path that the
// WebView fetches through the asset protocol and decodes itself.
//
// These mirror the backend exactly:
//   `ALLOWED_PATH_MAX_EDGES`            -> THUMBNAIL_PATH_ALLOWED_EDGES
//   `thumbnail_path_max_bytes_for_edge` -> thumbnailPathMaxBytesForEdge
//
// The pixel lane keeps its own older bounds below; do not merge the two.
const THUMBNAIL_PATH_ALLOWED_EDGES: readonly AudioThumbnailPathMaxEdge[] = [128, 256, 512, 1024, 1536, 2048]
const THUMBNAIL_PATH_MIN_BYTES = 1024 * 1024
const THUMBNAIL_PATH_MAX_BYTES_CEILING = 16 * 1024 * 1024

/**
 * Largest JPEG the path lane may return for a request at `maxEdge`.
 *
 * Mirrors `min(16 MiB, max(1 MiB, edge^2 / 2))` in `cover_pixels.rs`:
 * 512 -> 1 MiB (floor), 1024 -> 1 MiB (floor), 1536 -> 1_179_648 B.
 */
export function thumbnailPathMaxBytesForEdge(maxEdge: number): number {
  const edge = Math.max(1, Math.floor(maxEdge))
  const derived = Math.floor((edge * edge) / 2)
  return Math.min(THUMBNAIL_PATH_MAX_BYTES_CEILING, Math.max(THUMBNAIL_PATH_MIN_BYTES, derived))
}

// Validate as strictly as `parseCoverPixels` does for its header. `null` is a
// verdict, not a failure: it means the backend confirmed there is no artwork, and
// callers must render the placeholder instead of falling back to the pixel lane.
function parseAudioThumbnailPath(response: unknown, maxEdge: number): AudioThumbnailPath | null {
  if (response === null || response === undefined) return null
  if (!response || typeof response !== 'object') throw new Error('Thumbnail path response is not an object')
  const candidate = response as Partial<AudioThumbnailPath>
  if (typeof candidate.path !== 'string' || !candidate.path.trim()) {
    throw new Error('Thumbnail path response path is invalid')
  }
  if (
    !Number.isSafeInteger(candidate.width)
    || !Number.isSafeInteger(candidate.height)
    || !Number.isSafeInteger(candidate.byteLength)
  ) throw new Error('Thumbnail path response dimensions are not integers')
  const { width, height, byteLength } = candidate as AudioThumbnailPath
  // The response must describe something this request could have produced: never wider
  // than the requested edge, never outside the accepted edge set, and never larger than
  // the per-tier byte cap.
  const allowedEdge = (THUMBNAIL_PATH_ALLOWED_EDGES as readonly number[]).includes(maxEdge)
  const maxBytes = thumbnailPathMaxBytesForEdge(maxEdge)
  if (
    !allowedEdge
    || width <= 0
    || height <= 0
    || width > maxEdge
    || height > maxEdge
    || byteLength <= 0
    || byteLength > maxBytes
  ) throw new Error('Thumbnail path response metadata is inconsistent')
  return { path: candidate.path, width, height, byteLength }
}

type TileRequest = {
  input: AudioLoadTrackThumbnailPathInput
  resolve: (value: AudioThumbnailPath | null) => void
  reject: (reason: unknown) => void
}
const MAX_TILE_BATCH = 28
let waitingTiles: TileRequest[] = []
let waitingTileScheduled = false

function settleTileResults(jobs: readonly TileRequest[], results: unknown, expectedError: string) {
  if (!Array.isArray(results) || results.length !== jobs.length) throw new Error(expectedError)
  for (let index = 0; index < jobs.length; index += 1) {
    const job = jobs[index]!
    const result: unknown = results[index]
    try {
      if (!result || typeof result !== 'object') throw new Error('Invalid tile result')
      if ('Err' in result) throw result.Err
      if (!('Ok' in result) || result.Ok === undefined) throw new Error('Missing tile result')
      job.resolve(parseAudioThumbnailPath(result.Ok, 256))
    } catch (error) {
      job.reject(error)
    }
  }
}

async function loadTilePair(a: TileRequest, b: TileRequest) {
  const results = await invoke<unknown>('audio_load_track_thumbnail_path_pair', { inputs: [a.input, b.input] })
  settleTileResults([a, b], results, 'Invalid tile pair')
}

async function loadTileBatch(jobs: readonly TileRequest[]) {
  const results = await invoke<unknown>('audio_load_track_thumbnail_path_batch', { inputs: jobs.map(job => job.input) })
  settleTileResults(jobs, results, 'Invalid tile batch')
}

function flushTileBatch() {
  waitingTileScheduled = false
  if (waitingTiles.length === 0) return
  const batch = waitingTiles
  waitingTiles = []
  if (batch.length === 1) {
    const job = batch[0]!
    void loadAudioTrackThumbnailPath(job.input).then(job.resolve, job.reject)
    return
  }
  if (batch.length === 2) {
    const [a, b] = batch as [TileRequest, TileRequest]
    void loadTilePair(a, b).catch(error => { a.reject(error); b.reject(error) })
    return
  }
  void loadTileBatch(batch).catch(error => {
    for (const job of batch) job.reject(error)
  })
}

export async function loadAudioTrackThumbnailPath(
  input: AudioLoadTrackThumbnailPathInput,
  viewport = false,
): Promise<AudioThumbnailPath | null> {
  if (viewport && input.maxEdge === 256) {
    return new Promise((resolve, reject) => {
      const job: TileRequest = { input, resolve, reject }
      const first = waitingTiles[0]
      if (first && (first.input.clientId !== input.clientId || first.input.windowGeneration !== input.windowGeneration)) {
        void loadAudioTrackThumbnailPath(input).then(resolve, reject)
        return
      }
      waitingTiles.push(job)
      if (waitingTiles.length >= MAX_TILE_BATCH) {
        flushTileBatch()
        return
      }
      if (!waitingTileScheduled) {
        waitingTileScheduled = true
        setTimeout(flushTileBatch, 0)
      }
    })
  }
  return parseAudioThumbnailPath(await invoke<unknown>('audio_load_track_thumbnail_path', { input }), input.maxEdge)
}

export async function loadAudioFolderThumbnailPath(
  input: AudioLoadFolderThumbnailPathInput,
): Promise<AudioThumbnailPath | null> {
  return parseAudioThumbnailPath(await invoke<unknown>('audio_load_folder_thumbnail_path', { input }), input.maxEdge)
}

export async function loadAudioPlaylistCoverThumbnailPath(
  input: AudioLoadPlaylistCoverThumbnailPathInput,
): Promise<AudioThumbnailPath | null> {
  return parseAudioThumbnailPath(await invoke<unknown>('audio_load_playlist_cover_thumbnail_path', { input }), input.maxEdge)
}

export type ThumbnailVirtualHostMapping = Readonly<{
  origin: string
  dir: string
}>

function hasControlChar(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code < 0x20 || code === 0x7f) return true
  }
  return false
}

/**
 * Resolve a persisted cache thumbnail under the mounted WebView2 virtual host
 * mapping when running inside the configured Windows cache directory.
 *
 * Returns `undefined` for non-matching paths, nested subpaths, traversal
 * segments, query/fragment delimiters, or non-desktop test environments so the
 * caller cleanly falls back to Tauri's `convertFileSrc`.
 */
export function resolveVirtualHostThumbnailUrl(
  thumbnailPath: string,
  mapping?: ThumbnailVirtualHostMapping,
): string | undefined {
  if (!mapping || typeof mapping.origin !== 'string' || typeof mapping.dir !== 'string') return undefined
  const origin = mapping.origin.replace(/\/+$/, '')
  const normalizedDir = mapping.dir.replace(/\\/g, '/').replace(/\/+$/, '')
  if (!origin || !normalizedDir) return undefined
  const normalizedPath = thumbnailPath.replace(/\\/g, '/')
  if (!normalizedPath.toLowerCase().startsWith(`${normalizedDir.toLowerCase()}/`)) return undefined
  const fileName = normalizedPath.slice(normalizedDir.length + 1)
  if (
    !fileName
    || fileName === '.'
    || fileName === '..'
    || fileName.includes('/')
    || fileName.includes('\\')
    || fileName.includes('?')
    || fileName.includes('#')
    || hasControlChar(fileName)
  ) {
    return undefined
  }
  return `${origin}/${encodeURIComponent(fileName)}`
}

/**
 * Resolve a path-lane reference for an `<img src>`.
 *
 * `thumbnail.path` must not be concatenated, truncated, or fed to `fetch`. A
 * `blob:` detour would copy the bytes back onto the JS main thread, which is the
 * cost this lane removes. Throws only if the runtime rejects the path, which the
 * path lane treats as a lane failure and falls back on.
 */
export function audioThumbnailPathUrl(thumbnail: AudioThumbnailPath): string {
  const mapping = (globalThis as { __SPMUSIC_THUMB_VIRTUAL_HOST__?: ThumbnailVirtualHostMapping })
    .__SPMUSIC_THUMB_VIRTUAL_HOST__
  return resolveVirtualHostThumbnailUrl(thumbnail.path, mapping) ?? convertFileSrc(thumbnail.path)
}

export function isAudioCoverPixelsError(error: unknown): error is AudioCoverPixelsError {
  if (!error || typeof error !== 'object') return false
  const candidate = error as Partial<AudioCoverPixelsError>
  return typeof candidate.code === 'string' && typeof candidate.message === 'string'
}

/**
 * A superseded cover request. It is a controlled abort, not a failure: the only
 * correct response is to drop the result, never to pay for a fallback decode of a
 * request whose generation has already been replaced.
 */
export function isStaleCoverPixelsError(error: unknown): boolean {
  return isAudioCoverPixelsError(error) && error.code === 'STALE_REQUEST'
}

export function audioCoverArtUrl(coverArt: AudioCoverArt | null): string | undefined {
  if (!coverArt) return undefined
  if (coverArt.filePath) return convertFileSrc(coverArt.filePath)
  return coverArt.dataUrl ?? undefined
}

export function audioCoverArtFallbackUrl(coverArt: AudioCoverArt | null): string | undefined {
  return coverArt?.dataUrl ?? undefined
}

export function audioStorageReady(path: string) {
  return invoke<boolean>('audio_storage_ready', { path })
}

export async function listAudioFolderTracks(selectedPath: string): Promise<AudioFolderPlaylist> {
  const result = await invoke<AudioFolderPlaylist>('audio_list_folder_tracks', {
    input: { selectedPath },
  })
  await bindTracks?.(result.tracks)
  return result
}

export type DirectorySelectionRule = { relativePath: string; selected: boolean }
export type RootSelection = { path: string; selected: boolean; directoryRules: DirectorySelectionRule[] }
export type LibraryFolderSettings = { revision: number; roots: RootSelection[] }
export type LibraryError = { code: string; message: string }
export type DirectoryChildren = {
  rootPath: string
  directoryPath: string
  children: { path: string; name: string; hasChildren: boolean | null; readError?: LibraryError }[]
}
export type ReplaceLibraryFoldersInput = { expectedRevision: number; roots: RootSelection[] }
export type LibraryFolders = LibraryFolderSettings

export async function replaceLibraryFolders(input: ReplaceLibraryFoldersInput): Promise<LibraryFolderSettings> {
  return invoke<LibraryFolderSettings>('library_replace_folders', { input })
}

export async function listLibraryFolderDirectories(input: { rootPath: string; directoryPath: string }): Promise<DirectoryChildren> {
  return invoke<DirectoryChildren>('library_list_folder_directories', { input })
}

export type LibraryDeleteTracksResult = {
  removedPaths: string[]
  failures: { sourcePath: string; code: string; message: string }[]
  playlists: AudioFolderPlaylist[]
  state: AudioPlaybackState | null
  storageError: { code: string; message: string } | null
}

export type LibraryDeletePlaylistsResult = {
  removedPaths: string[]
  recycledPaths: string[]
  failures: { sourcePath: string; code: string; message: string }[]
  playlists: AudioFolderPlaylist[]
  storageError: { code: string; message: string } | null
}

export async function deleteLibraryPlaylists(input: { mode: 'list' | 'files'; sourcePaths: string[] }): Promise<LibraryDeletePlaylistsResult> {
  const result = await invoke<LibraryDeletePlaylistsResult>('library_delete_playlists', { input })
  if (!result || !Array.isArray(result.removedPaths) || !result.removedPaths.every(path => typeof path === 'string')
    || !Array.isArray(result.recycledPaths) || !result.recycledPaths.every(path => typeof path === 'string')
    || !Array.isArray(result.failures) || result.failures.some(item => !item || typeof item.sourcePath !== 'string' || typeof item.code !== 'string' || typeof item.message !== 'string')
    || !Array.isArray(result.playlists) || result.playlists.some(item => !item || item.sourceKind !== 'm3u8' || typeof item.sourcePath !== 'string' || !Array.isArray(item.tracks))
    || result.storageError !== null && (!result.storageError || typeof result.storageError.code !== 'string' || typeof result.storageError.message !== 'string')) {
    throw new Error('播放列表删除结果格式错误，请重新打开列表检查。')
  }
  if (bindTracks) await bindTracks(result.playlists.flatMap(list => list.tracks))
  return result
}

export type LibraryAddPlaylistTracksResult = {
  playlist: AudioFolderPlaylist
  addedPaths: string[]
  alreadyPresentPaths: string[]
  failures: { sourcePath: string; code: string; message: string }[]
}

export async function addLibraryPlaylistTracks(input: { sourcePath: string; trackPaths: string[]; position?: 'start' | 'end' | 'random' }): Promise<LibraryAddPlaylistTracksResult> {
  const result = await invoke<LibraryAddPlaylistTracksResult>('library_add_playlist_tracks', { input })
  if (!result || result.playlist?.sourceKind !== 'm3u8' || typeof result.playlist.sourcePath !== 'string'
    || !Array.isArray(result.playlist.tracks) || !Array.isArray(result.addedPaths) || !result.addedPaths.every(path => typeof path === 'string')
    || !Array.isArray(result.alreadyPresentPaths) || !result.alreadyPresentPaths.every(path => typeof path === 'string')
    || !Array.isArray(result.failures) || result.failures.some(item => !item || typeof item.sourcePath !== 'string' || typeof item.message !== 'string')) {
    throw new Error('添加结果格式错误，请检查播放列表。')
  }
  await bindTracks?.(result.playlist.tracks)
  return result
}

export async function reorderLibraryPlaylistTracks(input: { sourcePath: string; expectedTrackPaths: string[]; orderedTrackPaths: string[] }): Promise<AudioFolderPlaylist> {
  const result = await invoke<AudioFolderPlaylist>('library_reorder_playlist_tracks', { input })
  if (!result || result.sourceKind !== 'm3u8' || typeof result.sourcePath !== 'string' || !Array.isArray(result.tracks)
    || result.tracks.some(track => !track || typeof track.id !== 'string' || typeof track.sourcePath !== 'string')) {
    throw new Error('排序结果格式错误，请重新打开播放列表检查。')
  }
  await bindTracks?.(result.tracks)
  return result
}

export async function deleteLibraryTracks(input: {
  keepPlaylistEntries?: boolean
  mode: 'list' | 'files'
  sourcePath?: string
  trackPaths: string[]
}): Promise<LibraryDeleteTracksResult> {
  const result = await invoke<LibraryDeleteTracksResult>('library_delete_tracks', { input })
  if (!result || !Array.isArray(result.removedPaths) || !result.removedPaths.every(path => typeof path === 'string')
    || !Array.isArray(result.failures) || result.failures.some(item => !item || typeof item.sourcePath !== 'string' || typeof item.message !== 'string')
    || !Array.isArray(result.playlists)) throw new Error('删除结果格式错误，请检查歌曲文件与播放列表。')
  if (bindTracks) await bindTracks(result.playlists.flatMap(list => list.tracks))
  return result
}

export type LibraryRescanPlaylistsResult = {
  playlists: AudioFolderPlaylist[]
  scannedPlaylists: number
  updatedPlaylists: number
  resolvedEntries: number
  unresolvedEntries: number
}

export async function rescanLibraryPlaylists(input: { sourcePath?: string } = {}): Promise<LibraryRescanPlaylistsResult> {
  const result = await invoke<LibraryRescanPlaylistsResult>('library_rescan_playlists', { input })
  if (!result || !Array.isArray(result.playlists)
    || result.playlists.some(item => !item || item.sourceKind !== 'm3u8' || typeof item.sourcePath !== 'string' || !Array.isArray(item.tracks))
    || !Number.isSafeInteger(result.scannedPlaylists) || result.scannedPlaylists < 0
    || !Number.isSafeInteger(result.updatedPlaylists) || result.updatedPlaylists < 0
    || !Number.isSafeInteger(result.resolvedEntries) || result.resolvedEntries < 0
    || !Number.isSafeInteger(result.unresolvedEntries) || result.unresolvedEntries < 0) {
    throw new Error('播放列表重新扫描结果格式错误，请重新打开列表检查。')
  }
  if (bindTracks) await bindTracks(result.playlists.flatMap(list => list.tracks))
  return result
}

export async function selectLibraryFolders(): Promise<string[] | null> {
  return invoke<string[] | null>('library_select_folders')
}

export async function importAudioPlaylist(encoding?:string,allowRepeats=false): Promise<(AudioFolderPlaylist & {ratings?:Record<string,number>}) | null> {
  const result = await invoke<(AudioFolderPlaylist & {ratings?:Record<string,number>}) | null>('audio_import_playlist',{encoding,allowRepeats})
  if (result) await bindTracks?.(result.tracks)
  return result
}

export async function getLibraryStreams(): Promise<AudioFolderPlaylist> {
  return invoke<AudioFolderPlaylist>('library_get_streams')
}

export async function addLibraryStream(input: { url: string; title?: string }): Promise<AudioFolderPlaylist> {
  return invoke<AudioFolderPlaylist>('library_add_stream', { input })
}

export async function editLibraryStream(previous: string, url: string): Promise<AudioFolderPlaylist> {
  return invoke<AudioFolderPlaylist>('library_edit_stream', { previous, url })
}

export type TrackTags = Record<'title' | 'track' | 'disc' | 'year' | 'genre' | 'artist' | 'album' | 'albumArtist' | 'composer' | 'comment', string>
export type TrackInfo = {
  tags: TrackTags; version: string; size: number; duration: number; rate: number | null
  bits: number | null; channels: number | null; bitrate: number | null; cover: string; gain: number | null
}
export type TrackAnalysis = {
  frames: number; rate: number; channels: number; peak: number; peak_time: number; rms: number
  dc: number; correlation: number; balance: number; side: number; start: number; end: number
  true_peak: [number, number]; momentary: [number, number] | null; short: [number, number] | null
  levels: [number, number, number][]; loudness: number | null; range: number | null; clipped: number
  gap: number; bands: number[]; cutoff: number; spectra: number[][]
}
export const shareAudio = (paths: string[], title: string) => invoke<void>('audio_share', { paths, title })
export const readTrackInfo = (path: string) => invoke<TrackInfo>('audio_track_info', { path })
export const analyzeTrack = (path: string) => invoke<TrackAnalysis>('audio_analyze_track', { path })
export const saveTrackTags = (path: string, version: string, changes: Partial<TrackTags>) =>
  invoke<TrackInfo>('audio_save_tags', { path, version, changes })

export async function removeLibraryStreams(ids: string[]): Promise<AudioFolderPlaylist> {
  return invoke<AudioFolderPlaylist>('library_remove_streams', { input: { ids } })
}

export async function getLibraryPlaylists(): Promise<AudioFolderPlaylist[]> {
  const lists = await invoke<AudioFolderPlaylist[]>('library_get_playlists')
  if (bindTracks) await bindTracks(lists.flatMap(list => list.tracks))
  return lists
}

export async function getLibraryFolders(): Promise<LibraryFolders> {
  return invoke<LibraryFolders>('library_get_folders')
}

export async function addLibraryFolder(path: string): Promise<LibraryFolders> {
  return invoke<LibraryFolders>('library_add_folder', { path })
}

export async function clearLibraryFolders(): Promise<void> {
  return invoke<void>('library_clear_folders')
}

export async function scanLibraryFolder(path: string, filters?: { startup?:boolean, minimumSeconds:number, ignoreVideo:boolean, parseCue?:boolean, keepImage?:boolean, encoding?:string }): Promise<AudioFolderPlaylist> {
  const result = await invoke<AudioFolderPlaylist>('library_scan_folder', { path, filters })
  await bindTracks?.(result.tracks)
  return result
}

export type LibraryCoverWarmupResult = {
  attempted: number
  warmed: number
  computed: number
  persisted: number
  skipped: number
  failed: number
  cancelled: boolean
}

export async function warmLibraryCoverThumbnails(paths: string[]): Promise<LibraryCoverWarmupResult> {
  return invoke<LibraryCoverWarmupResult>('library_warm_cover_thumbnails', { input: { paths } })
}

export async function cancelLibraryCoverWarmup(): Promise<void> {
  return invoke<void>('library_cancel_cover_warmup')
}

export async function playAudio(input?: AudioPlayInput): Promise<AudioPlaybackState> {
  return invoke<AudioPlaybackState>('audio_play', { input: input ?? null })
}

export async function pauseAudio(): Promise<AudioPlaybackState> {
  return invoke<AudioPlaybackState>('audio_pause')
}

export async function transitionAudioPlayback(
  input: AudioTransitionPlaybackInput,
): Promise<AudioPlaybackState> {
  return invoke<AudioPlaybackState>('audio_transition_playback', { input })
}

export async function stopAudio(): Promise<AudioPlaybackState> {
  ++playIntent
  return invoke<AudioPlaybackState>('audio_stop')
}

export async function seekAudio(positionMs: number): Promise<AudioPlaybackState> {
  return invoke<AudioPlaybackState>('audio_seek', { input: { positionMs } })
}

/** Only send DSP parameters, never playlist, preset or track identifiers. */
export function setAudioEqualizer(state: typeof import('../model/equalizer').defaults) {
  const { eq, tone, limiter, reverb, room, curve, mix } = state
  const { graphic, gain, bass, treble } = curve
  const { balance, stereo, mono, tempo, speed } = mix
  const bands = curve.bands.map(({ hz, gain, q, channel, filter }) => ({ hz, gain, q, channel, filter }))
  return invoke<void>('audio_set_equalizer', { input: {
    eq, tone, limiter, reverb, room, curve: { graphic, gain, bass, treble, bands },
    mix: { balance, stereo, mono, tempo, speed },
  } })
}

export async function setAudioVolume(volume: number): Promise<AudioPlaybackState> {
  return invoke<AudioPlaybackState>('audio_set_volume', { input: { volume } })
}

export async function getAudioState(): Promise<AudioPlaybackState> {
  return invoke<AudioPlaybackState>('audio_get_state')
}

export async function getCurrentAudioTrack(): Promise<AudioTrackRef | null> {
  return invoke<AudioTrackRef | null>('audio_get_current_track')
}

export async function getAudioOutputInfo(): Promise<AudioOutputInfo | null> {
  return invoke<AudioOutputInfo | null>('audio_get_output_info')
}

export async function listenAudioStateChanged(
  handler: (state: AudioPlaybackState) => void,
): Promise<UnlistenFn> {
  return listen<AudioPlaybackState>(AUDIO_STATE_CHANGED_EVENT, (event) => {
    handler(event.payload)
  })
}

export async function listenAudioTrackDetailsChanged(
  handler: (details: AudioTrackDetailsChanged) => void,
): Promise<UnlistenFn> {
  return listen<AudioTrackDetailsChanged>(AUDIO_TRACK_DETAILS_CHANGED_EVENT, (event) => {
    handler(event.payload)
  })
}

export function isAudioCommandError(error: unknown): error is AudioCommandError {
  if (!error || typeof error !== 'object') return false

  const candidate = error as Partial<AudioCommandError>
  return typeof candidate.code === 'string' && typeof candidate.message === 'string'
}

export const folderPictures = (path: string) => invoke<string[]>('audio_folder_pictures', { path })
export const searchPictures = (query: string, high: boolean) => invoke<string[]>('audio_search_pictures', { query, high })

export const clearArtThumbnails = () => invoke<void>('audio_clear_artwork_thumbnails')
export const artworkQuery = (path: string, fallback: boolean, prefer: boolean) =>
  invoke<string | null>('audio_artwork_query', { path, fallback, prefer })
export const downloadPicture = (query: string, artist: boolean, high: boolean, unrestrictedOnly: boolean) =>
  invoke<string | null>('audio_download_picture', { query, artist, high, unrestrictedOnly })
