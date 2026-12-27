import { isPlaylistCoverPresented, markPlaylistCoverDecoded } from '../model/playlistCoverReadiness'
import type { PlaylistCoverImage } from '../model/playerUiViewModel'
import {
  audioThumbnailPathUrl,
  isAudioCoverPixelsError,
  isStaleCoverPixelsError,
  loadAudioFolderThumbnailPath,
  loadAudioPlaylistCoverThumbnailPath,
  loadAudioTrackThumbnailPath,
  type AudioLoadFolderThumbnailPathInput,
  type AudioLoadPlaylistCoverThumbnailPathInput,
  type AudioLoadTrackThumbnailPathInput,
  type AudioThumbnailPath,
} from './audioCommands'
import { scheduleLaneJob, type PlaylistCoverPriority } from './playlistCoverScheduler'

/**
 * The asset path lane for list covers.
 *
 * The backend answers with an absolute JPEG path, the WebView fetches it through
 * the asset protocol and decodes it natively, so no RGBA buffer crosses IPC and no
 * per-pixel BMP conversion runs on the JS main thread. The player's 1024/1536
 * artwork keeps the pixel lane; this module never touches it.
 *
 * ## Why this module owns the whole attempt
 *
 * The rolled-back implementation (`09cc450`) classified only the IPC call and
 * handed the image back to each caller, which then converted and decoded it on
 * its own. Two consequences broke the lane in production:
 *
 * 1. It recorded success at URL conversion, so a decode failure was counted as a
 *    healthy attempt and never fell back.
 * 2. Its cancellation parameter was a bare callback named `isAborted`, but every
 *    caller passed a *positive* predicate (`itemIsCurrent`, `current`). A fully
 *    successful result therefore reported "aborted" and was dropped, which is
 *    exactly the observed symptom: the command returned in ~3 ms, the JPEG and
 *    the asset URL were correct, and the card stayed at `loading`.
 *
 * The fix is structural rather than a renamed parameter: cancellation is a
 * documented named option (`isCurrent`: `true` means still valid), and one attempt
 * spans the whole chain — command → payload validation → `convertFileSrc` →
 * image construction → bounded predecode → currentness recheck — inside a single
 * classification, so "success" cannot be recorded before the image is usable.
 */

/**
 * Consecutive real failures after which the lane is disabled for the session.
 *
 * The path lane is the fast path; if it is systematically broken (command not
 * registered, protocol scope, disk publishing, decode), every list cover would pay
 * two requests before falling back. Disabling it degrades the session to exactly
 * the pre-rollout behaviour plus one failed request per cover.
 */
export const PATH_LANE_FAILURE_THRESHOLD = 8

/**
 * Bound for one image predecode.
 *
 * Deliberately independent of the backend's 2 s publish timeout: a path that has
 * been published can still fail to decode, and that failure must reach the
 * fallback decision instead of hanging the row's `finally` (and with it the
 * `coverActive` slot) for as long as the WebView feels like taking.
 */
export const PREDECODE_TIMEOUT_MS = 3000

let consecutiveFailures = 0
let disabled = false

/**
 * Diagnostics counters.
 *
 * Kept separate from the breaker on purpose: the breaker answers "may the lane be
 * attempted", these answer "what did it actually do". Reporting `pathFailures`
 * for a row that later recovered would be wrong, so the direct-failure count is
 * only incremented where an attempt is classified as `fallback`.
 */
export type PathLaneStats = Readonly<{
  /** Real failures charged to this lane (one per distinct attempt). */
  directFailures: number
  /** Attempts that reported `ready` after a real predecode. */
  prepared: number
  /** Times a caller had to enter the pixel lane because of this lane. */
  fallbacks: number
  /** Times a caller had to enter the pixel lane because the breaker was open. */
  fallbacksFromBreaker: number
  /** Presentation failures escalated once per attempt. */
  presentationFailures: number
}>

const stats: { -readonly [K in keyof PathLaneStats]: number } = {
  directFailures: 0, prepared: 0, fallbacks: 0, fallbacksFromBreaker: 0, presentationFailures: 0,
}

/** Read-only snapshot of the lane's diagnostics counters. */
export function pathLaneStats(): PathLaneStats {
  return { ...stats }
}

/**
 * Errors already charged to the breaker.
 *
 * Two consumers can share one native request: `playlistCoverScheduler` dedupes
 * jobs by lane and identity, then rejects each consumer of the failed job with the
 * *same* error value. Counting every consumer would let one broken channel close
 * the lane in four jobs instead of eight, so a failure is charged once per error
 * object. Distinct failures are distinct objects and are never collapsed.
 *
 * `let`, not `const`, only so the test seam can restore a clean ledger: `WeakSet`
 * has no `clear`, and a module-level const would leak one test's errors into the
 * next.
 */
let countedFailures: WeakSet<object> = new WeakSet()

/**
 * Attempts whose presentation failure was already charged.
 *
 * A path attempt can succeed here and still fail in the DOM afterwards. That is a
 * genuine failure of this lane, but it belongs to *one* attempt: several `<img>`
 * elements displaying the same prepared URL, a re-render, or a retried error event
 * must not each charge a strike. The set is bounded because attempts are
 * short-lived and an unbounded id set would be a leak, not a record.
 */
const countedAttempts = new Set<string>()
const COUNTED_ATTEMPT_LIMIT = 512

/**
 * Record a charge for one attempt, returning `false` when it was already charged.
 *
 * Bounded FIFO eviction: an attempt id evicted long after its row settled can be
 * charged once more, but only if 512 newer attempts have been published since,
 * which cannot happen while that presentation is still current.
 */
function chargeAttempt(attemptId: string): boolean {
  if (countedAttempts.has(attemptId)) return false
  countedAttempts.add(attemptId)
  if (countedAttempts.size > COUNTED_ATTEMPT_LIMIT) {
    const oldest = countedAttempts.values().next().value
    if (oldest !== undefined) countedAttempts.delete(oldest)
  }
  return true
}

let attemptSequence = 0

/** Whether the path lane may still be attempted in this session. */
export function pathLaneAvailable(): boolean {
  return !disabled
}

/** Clear the streak. Only a predecoded, still-current attempt counts as success. */
export function notePathLaneSuccess(): void {
  stats.prepared += 1
  // A late success cannot reopen a lane the breaker already closed; the rollback
  // is session-scoped and must not flap.
  if (disabled) return
  consecutiveFailures = 0
}

/** Record one real path-lane failure, tripping the breaker at the threshold. */
export function notePathLaneFailure(error?: unknown): void {
  if (disabled) return
  if (error !== null && typeof error === 'object') {
    if (countedFailures.has(error)) return
    countedFailures.add(error)
  }
  consecutiveFailures += 1
  stats.directFailures += 1
  if (consecutiveFailures >= PATH_LANE_FAILURE_THRESHOLD) disabled = true
}

/**
 * Charge a presentation (post-publish DOM) failure to one attempt, at most once.
 *
 * The caller passes the `attemptId` of the attempt whose URL the element failed
 * to display. Repeat reports for the same attempt — a second `<img>`, a re-render,
 * a retried event — are not new strikes, and a lane the breaker already closed is
 * never reopened by them either.
 */
export function notePathLanePresentationFailure(attemptId: string): void {
  if (disabled) return
  if (!chargeAttempt(attemptId)) return
  stats.presentationFailures += 1
  consecutiveFailures += 1
  if (consecutiveFailures >= PATH_LANE_FAILURE_THRESHOLD) disabled = true
}

/**
 * Options for exactly one path attempt.
 *
 * Named fields instead of positional callbacks is the point: a bare
 * `(value, predicate, mapper)` signature let a positive predicate land in a
 * parameter documented as negative, which is what broke the previous attempt.
 */
export type AttemptOptions = {
  /** Initial visible tiles only. The native decoder still owns its permit limit. */
  openingTile?: 'navigation' | 'viewport'
  /** Called after a valid path has released its native slot and is ready for WebView decoding. */
  onPredecodeStart?: () => void
  /** Only the pending Image request belongs to this handle, never a shared native job. */
  predecodeOwner?: { cancelPredecode?: () => void }
  /** Revision-scoped key for in-session reuse of a previously verified 256px thumbnail URL. */
  verifiedCacheKey?: string
  priority: PlaylistCoverPriority
  signal?: AbortSignal
  /** `true` while the requesting row/job is still valid and may publish. */
  isCurrent: () => boolean
  /**
   * This attempt is an *optional* high-tier hero read.
   *
   * A hero read is a quality upgrade over an image the row lane already
   * published, so a deterministic refusal of that upgrade is not evidence that
   * the channel is broken. When this is set, a structured `IMAGE_TOO_LARGE`
   * falls back locally instead of charging the shared breaker: eight oversized
   * hero covers in one session must not close the lane the ordinary 256 rows
   * depend on. Every other failure is charged exactly as before.
   *
   * Defaults to `false`, so no existing caller changes behaviour and the
   * "eight consecutive failures close the lane" contract still holds.
   */
  optionalHeroRead?: boolean
}

/** Why the pixel lane is now being used. Reported for diagnostics and tests. */
export type PathLaneFallbackReason = 'disabled' | 'command' | 'prepare' | 'decode' | 'timeout' | 'too-large'

/**
 * Whether the backend refused the requested edge because the image is too large.
 *
 * A structured verdict only: `CoverPixelsErrorCode::ImageTooLarge` serializes as
 * `IMAGE_TOO_LARGE` (`cover_pixels.rs`), and `isAudioCoverPixelsError` is the
 * existing shape guard. Matching the message string would be wrong — the message
 * is human text and can be reworded, translated or wrapped.
 */
function isImageTooLargeError(error: unknown): boolean {
  return isAudioCoverPixelsError(error) && error.code === 'IMAGE_TOO_LARGE'
}

/**
 * The result of one complete path attempt.
 *
 * - `ready`   → the image is URL-converted, predecoded and still current. This is
 *               *not* a claim that the store or the DOM has been updated. The
 *               returned `attemptId` identifies this attempt for exactly one
 *               later presentation-failure charge.
 * - `missing` → the backend confirmed there is no artwork. Nothing to fall back to.
 * - `dropped` → superseded, cancelled or stale. Settle silently, never fall back.
 * - `fallback`→ a real failure, already counted; run the pixel lane once.
 */
export type PreparedPathOutcome =
  | { status: 'ready'; image: PlaylistCoverImage; attemptId: string }
  | { status: 'missing' }
  | { status: 'dropped' }
  | { status: 'fallback'; reason: PathLaneFallbackReason }

/**
 * Outcome to use when {@link pathLaneAvailable} is `false`.
 *
 * A tripped breaker means "do not attempt the lane", which is a decision to use
 * the pixel lane — not an absent verdict. Call sites must therefore keep reading
 * covers; substituting `missing` here would blank every list cover for the rest of
 * the session. It deliberately does not touch the failure counter: the breaker
 * already decided, and re-counting would be bookkeeping for a request never made.
 */
export const PATH_LANE_DISABLED: PreparedPathOutcome = { status: 'fallback', reason: 'disabled' }

function abandoned(options: AttemptOptions): boolean {
  return options.signal?.aborted === true || !options.isCurrent()
}

type PredecodeResult = { status: 'decoded' } | { status: 'aborted' } | { status: 'failed'; reason: 'decode' | 'timeout' }

/**
 * Decode one cover image before it is published, with an independent timeout.
 *
 * This is a local implementation instead of `decodePlaylistCover` because a path
 * attempt must be able to *stop* decoding and must not let a late completion mark
 * the image as ready. Racing the shared promise would leave the original decode
 * running and would still let it call `markPlaylistCoverDecoded`, so a timed-out
 * attempt could later be published as if it had decoded. Here every late event is
 * ignored by the `settled` flag, and the temporary element's `src` is cleared so
 * the pending fetch is dropped rather than merely ignored.
 */
const idlePreloaders: HTMLImageElement[] = []
const PRELOADER_CAPACITY = 24
let pendingPreloaderReturns = 0
const MAX_VERIFIED_TRACK_PATHS = 4096
const verifiedTrackPaths = new Map<string, PlaylistCoverImage>()

export function hasPresentedThumbnail(cacheKey: string) {
  const image = verifiedTrackPaths.get(cacheKey)
  return Boolean(image && isPlaylistCoverPresented(image) && pathLaneAvailable())
}
let inactiveDocument: Document | undefined
let inactiveDocumentAdopted = 0
let pathLaneResetGeneration = 0

function rememberVerifiedTrackThumbnailPath(cacheKey: string, image: PlaylistCoverImage): void {
  verifiedTrackPaths.delete(cacheKey)
  verifiedTrackPaths.set(cacheKey, image)
  if (verifiedTrackPaths.size > MAX_VERIFIED_TRACK_PATHS) {
    const oldest = verifiedTrackPaths.keys().next().value
    if (oldest !== undefined) verifiedTrackPaths.delete(oldest)
  }
}

/** Evict a previously verified thumbnail path entry (e.g. after a DOM display failure). */
export function invalidateVerifiedTrackThumbnailPath(cacheKey?: string): void {
  if (cacheKey) verifiedTrackPaths.delete(cacheKey)
}

// A library window shares one signal across thousands of thumbnails. Keep
// only pending work in its set, without creating a DOM listener per request.
const pendingBySignal = new WeakMap<AbortSignal, Set<() => void>>()

function pendingPredecodes(signal: AbortSignal) {
  const existing = pendingBySignal.get(signal)
  if (existing) return existing
  const pending = new Set<() => void>()
  pendingBySignal.set(signal, pending)
  signal.addEventListener('abort', () => {
    pendingBySignal.delete(signal)
    // Each cancellation removes itself. Deleting the current Set entry
    // during iteration leaves the remaining entries available.
    for (const cancel of pending) cancel()
  }, { once: true })
  return pending
}

const pendingPreloaderQueue: HTMLImageElement[] = []
let preloaderReturnTimer: ReturnType<typeof setTimeout> | undefined
let preloaderReturnGeneration = 0
let returnBarrier: Promise<void> | undefined
let resumePreloads: (() => void) | undefined

function wakePreloads() {
  returnBarrier = undefined
  resumePreloads?.()
  resumePreloads = undefined
}

function flushPendingPreloaders() {
  preloaderReturnTimer = undefined
  wakePreloads()
  if (preloaderReturnGeneration !== pathLaneResetGeneration) {
    pendingPreloaderQueue.length = 0
    return
  }
  while (pendingPreloaderQueue.length > 0) {
    const element = pendingPreloaderQueue.pop()!
    pendingPreloaderReturns--
    idlePreloaders.push(element)
  }
}

function releasePreloader(element: HTMLImageElement, generation: number, outcome: 'loaded' | 'cached' | 'discard') {
  // Reserve before queuing the return. A synchronous viewport burst can
  // otherwise exceed capacity before the first timer fires.
  const keep = outcome !== 'discard' && generation === pathLaneResetGeneration
    && idlePreloaders.length + pendingPreloaderReturns < PRELOADER_CAPACITY
  if (!keep && element.ownerDocument?.defaultView) {
    // Blink can retain never-mounted images through viewport listeners.
    // Rotate the detached owner document periodically so Oilpan can reclaim it.
    if (!inactiveDocument || inactiveDocumentAdopted >= 64) {
      inactiveDocument = element.ownerDocument.implementation.createHTMLDocument()
      inactiveDocumentAdopted = 0
    }
    inactiveDocument.adoptNode(element)
    inactiveDocumentAdopted += 1
  }
  element.removeAttribute('src')
  if (!keep) return
  if (outcome === 'loaded') {
    idlePreloaders.push(element)
    return
  }
  // A synchronous hit can still have a queued load event. Leave its
  // handlers unset for one macrotask before lending it to another job.
  pendingPreloaderReturns++
  preloaderReturnGeneration = generation
  pendingPreloaderQueue.push(element)
  preloaderReturnTimer ??= setTimeout(flushPendingPreloaders, 0)
}

function predecodeCoverImage(image: PlaylistCoverImage, options: AttemptOptions): Promise<PredecodeResult> {
  if (options.signal?.aborted) return Promise.resolve({ status: 'aborted' })
  const generation = pathLaneResetGeneration
  // A burst of cache hits can fill the entire pool before the browser
  // delivers its queued load events. Wait for that existing task instead
  // of creating a throwaway image for every remaining hit.
  if (pendingPreloaderReturns === PRELOADER_CAPACITY) {
    returnBarrier ??= new Promise<void>(resolve => { resumePreloads = resolve })
    return returnBarrier.then((): PredecodeResult | Promise<PredecodeResult> =>
      generation !== pathLaneResetGeneration || abandoned(options)
        ? { status: 'aborted' } : predecodeCoverImage(image, options))
  }
  const element = idlePreloaders.pop() ?? new Image()
  element.alt = ''
  element.decoding = 'async'
  // Image load/error events are queued tasks. Check the actual resource in
  // this turn before allocating timeout and cancellation state for a miss.
  element.src = image.src
  if (element.complete && element.naturalWidth > 0) {
    releasePreloader(element, generation, 'cached')
    return Promise.resolve({ status: 'decoded' })
  }

  return new Promise<PredecodeResult>((resolve) => {
    const pending = options.signal && pendingPredecodes(options.signal)
    let settled = false
    const finish = (result: PredecodeResult) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      element.onload = null
      element.onerror = null
      if (options.predecodeOwner?.cancelPredecode === onAbort) options.predecodeOwner.cancelPredecode = undefined
      pending?.delete(onAbort)
      releasePreloader(element, generation, result.status === 'decoded' ? 'loaded' : 'discard')
      // The caller still checks currentness before publishing readiness.
      resolve(result)
    }
    const onAbort = () => finish({ status: 'aborted' })
    const timer = setTimeout(() => finish({ status: 'failed', reason: 'timeout' }), PREDECODE_TIMEOUT_MS)
    element.onload = () => {
      finish(element.complete && element.naturalWidth > 0
        ? { status: 'decoded' }
        : { status: 'failed', reason: 'decode' })
    }
    element.onerror = () => finish({ status: 'failed', reason: 'decode' })
    pending?.add(onAbort)
    if (options.predecodeOwner) options.predecodeOwner.cancelPredecode = onAbort
  })
}

/**
 * Run one path attempt end to end and classify it exactly once.
 *
 * Keeping the classification here is what stops the fallback decision and the
 * breaker bookkeeping from drifting apart, and it is what makes the *complete*
 * chain — not just the IPC call — the unit of success:
 *
 * - `STALE_REQUEST`, an `AbortSignal` abort and `isCurrent() === false` are drops:
 *   no fallback, no counter change, no negative cache.
 * - a command error, an invalid payload (validated inside `audioCommands`), an
 *   unbuildable asset URL, a decode failure and a predecode timeout are real
 *   failures: counted once, and the caller runs the pixel lane once.
 * - `null` is a verdict, not a failure: it means the backend confirmed absence.
 *
 * The decoded `image` is the same object that was predecoded, because
 * `playlistCoverReadiness` records readiness in a `WeakSet` keyed by identity;
 * rebuilding the object here would silently lose that state.
 */
export async function runPreparedPathAttempt(
  call: () => Promise<AudioThumbnailPath | null>,
  options: AttemptOptions,
): Promise<PreparedPathOutcome> {
  // Nothing is scheduled for work that is already superseded.
  if (abandoned(options)) return { status: 'dropped' }

  let reference: AudioThumbnailPath | null
  try {
    reference = await call()
  } catch (error) {
    // A superseded request is a controlled abort, not a channel defect.
    if (isStaleCoverPixelsError(error)) return { status: 'dropped' }
    if (abandoned(options)) return { status: 'dropped' }
    // An optional hero upgrade that the backend deterministically refused for
    // size says nothing about the channel: it must fall back locally, without
    // advancing the shared streak. Ordered before `notePathLaneFailure` because
    // the breaker is charged there and a caller cannot undo it.
    if (options.optionalHeroRead && isImageTooLargeError(error)) return { status: 'fallback', reason: 'too-large' }
    notePathLaneFailure(error)
    return { status: 'fallback', reason: 'command' }
  }
  // The scheduler resolves `null` for a consumer it dropped, so currentness must
  // be decided *before* `null` is read as "confirmed no artwork".
  if (abandoned(options)) return { status: 'dropped' }
  if (reference === null) return { status: 'missing' }

  let image: PlaylistCoverImage
  try {
    const url = audioThumbnailPathUrl(reference)
    if (typeof url !== 'string' || !url) throw new Error('Asset URL for playlist thumbnail is empty')
    image = { src: url, width: reference.width, height: reference.height, encodedBytes: reference.byteLength }
  } catch {
    if (abandoned(options)) return { status: 'dropped' }
    notePathLaneFailure()
    return { status: 'fallback', reason: 'prepare' }
  }

  options.onPredecodeStart?.()
  const predecode = await predecodeCoverImage(image, options)
  if (predecode.status === 'aborted' || abandoned(options)) return { status: 'dropped' }
  if (predecode.status === 'failed') {
    notePathLaneFailure()
    return { status: 'fallback', reason: predecode.reason }
  }
  // Readiness is recorded only now: the decode succeeded *and* the row is still
  // current, so this object is the one that will be published. Recording it inside
  // the predecode would let a late completion mark an object that is discarded.
  markPlaylistCoverDecoded(image)
  // Success is recorded only now, on a decoded payload of a still-current job.
  notePathLaneSuccess()
  attemptSequence += 1
  return { status: 'ready', image, attemptId: `attempt-${attemptSequence}` }
}

/**
 * Path-lane counterparts of `scheduleTrackThumbnail` / `scheduleFolderThumbnail` /
 * `schedulePlaylistCoverPixels`.
 *
 * Same queue, same `MAX_CONCURRENT`, same priority ordering — only the payload
 * differs. They are the fast path, not a fallback: callers try these first and
 * reach the pixel lanes only after an attempt reports `fallback`.
 */
export function scheduleTrackThumbnailPath(
  input: AudioLoadTrackThumbnailPathInput,
  options: AttemptOptions,
): Promise<AudioThumbnailPath | null> {
  return scheduleLaneJob(
    'path', 'track',
    { clientId: input.clientId, windowGeneration: input.windowGeneration, source: [input.sourcePath], maxEdge: input.maxEdge },
    () => loadAudioTrackThumbnailPath(input, options.openingTile === 'viewport'),
    options,
  )
}

export function scheduleFolderThumbnailPath(
  input: AudioLoadFolderThumbnailPathInput,
  options: AttemptOptions,
): Promise<AudioThumbnailPath | null> {
  return scheduleLaneJob(
    'path', 'folder',
    { clientId: input.clientId, windowGeneration: input.windowGeneration, source: [input.rootPath, input.directoryPath], maxEdge: input.maxEdge },
    () => loadAudioFolderThumbnailPath(input),
    options,
  )
}

export function schedulePlaylistCoverThumbnailPath(
  input: AudioLoadPlaylistCoverThumbnailPathInput,
  options: AttemptOptions,
): Promise<AudioThumbnailPath | null> {
  return scheduleLaneJob(
    'path', 'cover',
    { clientId: input.clientId, windowGeneration: input.windowGeneration, source: [input.filePath], maxEdge: input.maxEdge },
    () => loadAudioPlaylistCoverThumbnailPath(input),
    options,
  )
}

/** One complete track-thumbnail attempt through the asset path lane. */
export async function attemptTrackThumbnailPath(
  input: AudioLoadTrackThumbnailPathInput,
  options: AttemptOptions,
): Promise<PreparedPathOutcome> {
  return enterPixelLaneOnFailure(async () => {
    if (!pathLaneAvailable()) return PATH_LANE_DISABLED
    if (abandoned(options)) return { status: 'dropped' }
    const cacheKey = options.verifiedCacheKey
    if (cacheKey) {
      const cached = verifiedTrackPaths.get(cacheKey)
      if (cached) {
        verifiedTrackPaths.delete(cacheKey)
        verifiedTrackPaths.set(cacheKey, cached)
        options.onPredecodeStart?.()
        const predecode = await predecodeCoverImage(cached, options)
        if (predecode.status === 'aborted' || abandoned(options)) return { status: 'dropped' }
        if (predecode.status === 'decoded') {
          markPlaylistCoverDecoded(cached)
          notePathLaneSuccess()
          attemptSequence += 1
          return { status: 'ready', image: cached, attemptId: `attempt-${attemptSequence}` }
        }
        // Cached URL became unreadable on disk/cache; evict and fall back to the native command once
        // without tripping the session path-lane breaker.
        verifiedTrackPaths.delete(cacheKey)
      }
    }
    const outcome = await runPreparedPathAttempt(() => scheduleTrackThumbnailPath(input, options), options)
    if (outcome.status === 'ready' && cacheKey) rememberVerifiedTrackThumbnailPath(cacheKey, outcome.image)
    return outcome
  })
}

/** One complete folder-thumbnail attempt through the asset path lane. */
export function attemptFolderThumbnailPath(
  input: AudioLoadFolderThumbnailPathInput,
  options: AttemptOptions,
): Promise<PreparedPathOutcome> {
  return enterPixelLaneOnFailure(
    () => pathLaneAvailable() ? runPreparedPathAttempt(() => scheduleFolderThumbnailPath(input, options), options) : Promise.resolve(PATH_LANE_DISABLED),
  )
}

/** One complete playlist-cover attempt through the asset path lane. */
export function attemptPlaylistCoverThumbnailPath(
  input: AudioLoadPlaylistCoverThumbnailPathInput,
  options: AttemptOptions,
): Promise<PreparedPathOutcome> {
  return enterPixelLaneOnFailure(
    () => pathLaneAvailable() ? runPreparedPathAttempt(() => schedulePlaylistCoverThumbnailPath(input, options), options) : Promise.resolve(PATH_LANE_DISABLED),
  )
}

/**
 * Count the *decision* to use the pixel lane, not the failure that caused it.
 *
 * The distinction matters for diagnostics: a tripped breaker produces one entry
 * per cover without paying for a request, so counting it as a request failure
 * would report channel defects that were never observed.
 */
function enterPixelLaneOnFailure(run: () => Promise<PreparedPathOutcome>): Promise<PreparedPathOutcome> {
  return run().then((outcome) => {
    if (outcome.status !== 'fallback') return outcome
    if (outcome.reason === 'disabled') stats.fallbacksFromBreaker += 1
    else stats.fallbacks += 1
    return outcome
  })
}

/** Test seam: restore the initial session state. */
export function resetPathLaneForTest(): void {
  pathLaneResetGeneration += 1
  inactiveDocument = undefined
  inactiveDocumentAdopted = 0
  if (preloaderReturnTimer !== undefined) {
    clearTimeout(preloaderReturnTimer)
    preloaderReturnTimer = undefined
  }
  pendingPreloaderQueue.length = 0
  pendingPreloaderReturns = 0
  wakePreloads()
  idlePreloaders.length = 0
  verifiedTrackPaths.clear()
  consecutiveFailures = 0
  disabled = false
  attemptSequence = 0
  countedAttempts.clear()
  countedFailures = new WeakSet()
  for (const key of Object.keys(stats) as Array<keyof PathLaneStats>) stats[key] = 0
}
