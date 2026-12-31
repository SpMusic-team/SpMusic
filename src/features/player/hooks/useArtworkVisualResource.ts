import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { isPlayerDragDiagnosticsRecording, playerDragDiagnosticId, recordPlayerDragDiagnostic, registerPlayerDragDiagnosticSnapshot } from '@/features/player/diagnostics/playerDragDiagnostics'
import type { Track, TrackArtwork, TrackArtworkPrefetchCandidate } from '@/features/player/model/playerTypes'
import type { TrackCardPreviewToken, TrackSelectionVisualIntent } from '@/features/player/model/playerUiViewModel'
import {
  isAudioCoverPixelsError,
  loadAudioCoverPixels,
  type AudioCoverPixels,
  type AudioLoadCoverPixelsInput,
} from '@/features/player/services/audioCommands'

export type ArtworkLayerPhase = 'incoming' | 'active' | 'exiting' | 'preview'
export type ArtworkLayerConsumer = 'ambient' | 'cover'

export type ArtworkSourceView = Readonly<{
  source: HTMLCanvasElement
  contentX: number
  contentY: number
  contentWidth: number
  contentHeight: number
  contentRevision: number
}>

export type OwnedArtworkResource = {
  view?: ArtworkSourceView
  retain: () => () => void
  releaseCache: () => void
  releaseCacheIfIdle: () => boolean
  isReleased: () => boolean
}

type ArtworkCanvasPoolEntry = {
  canvas: HTMLCanvasElement
  backingEdge: number
  idleResetTimer: number | null
}

type ArtworkCanvasLease = {
  canvas: HTMLCanvasElement
  backingEdge: number
  isActive: () => boolean
  release: () => void
}

const artworkDecodedEdges = new WeakMap<OwnedArtworkResource, number>()

function isResourceEdgeSufficient(
  resource: OwnedArtworkResource,
  minEdge: AudioLoadCoverPixelsInput['maxEdge'],
): boolean {
  if (!resource.view) return true
  const decodedEdge = artworkDecodedEdges.get(resource)
  return decodedEdge === undefined || decodedEdge >= minEdge
}

type ArtworkCanvasPool = {
  diagnosticId: number
  acquire: (
    signal: AbortSignal,
    backingEdge: AudioLoadCoverPixelsInput['maxEdge'],
    purpose: 'foreground' | 'prefetch',
  ) => Promise<ArtworkCanvasLease | null>
  shrinkIdle: (maxEdge: number) => void
  hasAvailable: () => boolean
  waitForAvailable: () => Promise<boolean>
  dispose: () => void
}

type ArtworkCanvasWaiter = {
  signal: AbortSignal
  backingEdge: AudioLoadCoverPixelsInput['maxEdge']
  purpose: 'foreground' | 'prefetch'
  resolve: (lease: ArtworkCanvasLease | null) => void
  abort: () => void
}

type LoadedArtworkResource = {
  resource: OwnedArtworkResource
  fallbackSource?: string
}

type ArtworkLoadQueueConsumer = {
  signal: AbortSignal
  resolve: (loaded: LoadedArtworkResource | null) => void
  reject: (error: unknown) => void
  abort: () => void
}

type ArtworkLoadQueueJob = {
  key: string
  priority: 0 | 1
  consumers: Set<ArtworkLoadQueueConsumer>
  active: boolean
  settled: boolean
  /**
   * Runs the decode for this job.
   *
   * `isWanted` lets the executor abandon work that nobody is waiting for any more.
   * Rapid drags retire a prefetch consumer long before its decode finishes; without
   * this check the job still transferred and decoded a full cover (about 4 MB at the
   * 1024 tier) purely to hand it to zero consumers.
   */
  execute: (
    getPurpose: () => 'foreground' | 'prefetch',
    isWanted: () => boolean,
  ) => Promise<LoadedArtworkResource | null>
}

const artworkLoadQueue: ArtworkLoadQueueJob[] = []
const artworkLoadJobs = new Map<string, ArtworkLoadQueueJob>()
let artworkLoadQueueActive = false
let nextArtworkSchedulerScopeId = 0
let nextDiagnosticObjectId = 0
const diagnosticObjectIds = new WeakMap<object, number>()
const diagnosticResourceStates = new WeakMap<OwnedArtworkResource, () => { references: number; cacheReleased: boolean; released: boolean }>()
function diagnosticObjectId(object: object) {
  let id = diagnosticObjectIds.get(object)
  if (id === undefined) { id = ++nextDiagnosticObjectId; diagnosticObjectIds.set(object, id) }
  return id
}
function diagnosticResource(resource: OwnedArtworkResource) {
  return { wrapperId: diagnosticObjectId(resource), canvasId: resource.view ? diagnosticObjectId(resource.view.source) : null, ...(diagnosticResourceStates.get(resource)?.() ?? {}) }
}
function diagnosticReferenceChange(resource: OwnedArtworkResource, references: number, cacheReleased: boolean) {
  if (isPlayerDragDiagnosticsRecording()) recordPlayerDragDiagnostic('artwork.resource.references', { wrapperId: diagnosticObjectId(resource), references, cacheReleased })
}
registerPlayerDragDiagnosticSnapshot('artwork-scheduler', () => ({ active: artworkLoadQueueActive, queued: artworkLoadQueue.length, jobsCount: artworkLoadJobs.size, truncated: artworkLoadJobs.size > 32, jobs: [...artworkLoadJobs.values()].slice(0, 32).map(job => ({ id: playerDragDiagnosticId(job.key), schedulerScope: Number(job.key.split('\u0000', 1)[0]), priority: job.priority, consumers: job.consumers.size, active: job.active, settled: job.settled })) }))

function settleArtworkLoadJob(job: ArtworkLoadQueueJob): ArtworkLoadQueueConsumer[] {
  // Retire identity ownership and release the global execution gate before
  // resolving consumers. Promise continuations may schedule an immediate retry;
  // they must observe a fresh queued job, never this already-settled instance.
  job.settled = true
  if (isPlayerDragDiagnosticsRecording()) recordPlayerDragDiagnostic('artwork.job.settled', { id: playerDragDiagnosticId(job.key), consumers: job.consumers.size })
  if (artworkLoadJobs.get(job.key) === job) artworkLoadJobs.delete(job.key)
  const consumers = [...job.consumers]
  job.consumers.clear()
  artworkLoadQueueActive = false
  return consumers
}

function pumpArtworkLoadQueue() {
  if (artworkLoadQueueActive) return
  artworkLoadQueue.sort((left, right) => left.priority - right.priority)
  const job = artworkLoadQueue.shift()
  if (!job) return
  if (!job.consumers.size) {
    artworkLoadJobs.delete(job.key)
    pumpArtworkLoadQueue()
    return
  }
  artworkLoadQueueActive = true
  job.active = true
  if (isPlayerDragDiagnosticsRecording()) recordPlayerDragDiagnostic('artwork.job.start', { id: playerDragDiagnosticId(job.key), priority: job.priority, consumers: job.consumers.size, queued: artworkLoadQueue.length })
  // 无消费者时不再把已经花掉的工作扩大：执行器可以在关键节点提前放弃。
  const isWanted = () => job.consumers.size > 0 && !job.settled
  void job.execute(() => job.priority === 0 ? 'foreground' : 'prefetch', isWanted).then((loaded) => {
    const consumers = settleArtworkLoadJob(job)
    const deliveries = consumers.map(() => loaded ? forkLoadedArtworkResource(loaded) : null)
    loaded?.resource.releaseCache()
    pumpArtworkLoadQueue()
    consumers.forEach((consumer, index) => {
      consumer.signal.removeEventListener('abort', consumer.abort)
      if (!consumer.signal.aborted) {
        consumer.resolve(deliveries[index])
      } else {
        deliveries[index]?.resource.releaseCache()
      }
    })
  }, (error: unknown) => {
    const consumers = settleArtworkLoadJob(job)
    pumpArtworkLoadQueue()
    for (const consumer of consumers) {
      consumer.signal.removeEventListener('abort', consumer.abort)
      if (!consumer.signal.aborted) consumer.reject(error)
    }
  })
}

function forkLoadedArtworkResource(loaded: LoadedArtworkResource): LoadedArtworkResource {
  const sharedResource = loaded.resource
  const releaseSharedOwnership = sharedResource.retain()
  let referenceCount = 1
  let cacheReleased = false
  let released = false
  const releaseIfUnused = () => {
    if (referenceCount !== 0 || released) return
    released = true
    releaseSharedOwnership()
  }
  const resource: OwnedArtworkResource = {
    get view() {
      return released ? undefined : sharedResource.view
    },
    retain: () => {
      if (released) return () => undefined
      let leaseReleased = false
      referenceCount += 1
      diagnosticReferenceChange(resource, referenceCount, cacheReleased)
      return () => {
        if (leaseReleased) return
        leaseReleased = true
        referenceCount -= 1
        diagnosticReferenceChange(resource, referenceCount, cacheReleased)
        releaseIfUnused()
      }
    },
    releaseCache: () => {
      if (cacheReleased) return
      cacheReleased = true
      referenceCount -= 1
      diagnosticReferenceChange(resource, referenceCount, cacheReleased)
      releaseIfUnused()
    },
    releaseCacheIfIdle: () => {
      if (cacheReleased || referenceCount !== 1) return false
      cacheReleased = true
      referenceCount = 0
      diagnosticReferenceChange(resource, referenceCount, cacheReleased)
      releaseIfUnused()
      return true
    },
    isReleased: () => released || sharedResource.isReleased(),
  }
  diagnosticResourceStates.set(resource, () => ({ references: referenceCount, cacheReleased, released }))
  const sharedEdge = artworkDecodedEdges.get(sharedResource)
  if (sharedEdge !== undefined) artworkDecodedEdges.set(resource, sharedEdge)
  return { resource, fallbackSource: loaded.fallbackSource }
}

function scheduleArtworkLoad(
  key: string,
  signal: AbortSignal,
  purpose: 'foreground' | 'prefetch',
  execute: ArtworkLoadQueueJob['execute'],
): Promise<LoadedArtworkResource | null> {
  if (signal.aborted) return Promise.resolve(null)
  let job = artworkLoadJobs.get(key)
  if (job?.settled) {
    artworkLoadJobs.delete(key)
    job = undefined
  }
  if (!job) {
    job = {
      key,
      priority: purpose === 'foreground' ? 0 : 1,
      consumers: new Set(),
      active: false,
      settled: false,
      execute,
    }
    artworkLoadJobs.set(key, job)
    artworkLoadQueue.push(job)
  } else if (purpose === 'foreground') {
    job.priority = 0
  }
  const scheduledJob = job
  const promise = new Promise<LoadedArtworkResource | null>((resolve, reject) => {
    const consumer: ArtworkLoadQueueConsumer = {
      signal,
      resolve,
      reject,
      abort: () => {
        scheduledJob.consumers.delete(consumer)
        if (isPlayerDragDiagnosticsRecording()) recordPlayerDragDiagnostic('artwork.job.consumer-abort', { id: playerDragDiagnosticId(scheduledJob.key), consumers: scheduledJob.consumers.size, active: scheduledJob.active })
        resolve(null)
        if (!scheduledJob.active && !scheduledJob.consumers.size) {
          const index = artworkLoadQueue.indexOf(scheduledJob)
          if (index >= 0) artworkLoadQueue.splice(index, 1)
          artworkLoadJobs.delete(scheduledJob.key)
        }
      },
    }
    scheduledJob.consumers.add(consumer)
    if (isPlayerDragDiagnosticsRecording()) recordPlayerDragDiagnostic('artwork.job.consumer-add', { id: playerDragDiagnosticId(scheduledJob.key), consumers: scheduledJob.consumers.size, purpose, active: scheduledJob.active })
    signal.addEventListener('abort', consumer.abort, { once: true })
  })
  pumpArtworkLoadQueue()
  return promise
}

function resetArtworkCanvas(entry: ArtworkCanvasPoolEntry) {
  if (entry.idleResetTimer !== null) window.clearTimeout(entry.idleResetTimer)
  entry.idleResetTimer = null
  entry.canvas.width = 0
  entry.canvas.height = 0
  entry.backingEdge = 0
}

function createArtworkCanvasPool(): ArtworkCanvasPool {
  const entries = Array.from({ length: ARTWORK_CANVAS_POOL_SIZE }, (): ArtworkCanvasPoolEntry => ({
    canvas: document.createElement('canvas'),
    backingEdge: 0,
    idleResetTimer: null,
  }))
  const available = [...entries]

  let disposed = false
  let backingCap = Number.POSITIVE_INFINITY
  const waiters: ArtworkCanvasWaiter[] = []
  const availabilityWaiters = new Set<(available: boolean) => void>()
  const poolId = diagnosticObjectId(entries)
  const unregisterDiagnostic = registerPlayerDragDiagnosticSnapshot(`pool-${poolId}`, () => ({ poolId, disposed, available: available.length, acquireWaiters: waiters.length, availabilityWaiters: availabilityWaiters.size, entries: entries.map(entry => ({ canvasId: diagnosticObjectId(entry.canvas), available: available.includes(entry), edge: entry.backingEdge })) }))

  const publishAvailability = (isAvailable: boolean) => {
    if (isPlayerDragDiagnosticsRecording()) recordPlayerDragDiagnostic('artwork.pool.availability', { poolId, available: isAvailable, waiters: availabilityWaiters.size })
    for (const resolve of availabilityWaiters) resolve(isAvailable)
    availabilityWaiters.clear()
  }

  const prepareEntry = (
    entry: ArtworkCanvasPoolEntry,
    requestedEdge: AudioLoadCoverPixelsInput['maxEdge'],
  ) => {
    if (entry.idleResetTimer !== null) {
      window.clearTimeout(entry.idleResetTimer)
      entry.idleResetTimer = null
    }
    // 只在"需要更大"时扩容。
    //
    // 为什么不做向下收缩：release() 会把槽**直接转租**给等待者（见下方 release
    // 分支），这时槽里仍是上一张图、且可能正在显示。给 canvas 赋更小的尺寸会
    // 立即清空内容，因此收缩必须限定在"槽已空闲且无人等待"的时机——也就是
    // idle 重置路径。曾经升到 1536 的槽会在空闲 2.5 秒后归零，下次按需重新分配，
    // 因此不需要在这里额外收缩。
    if (entry.backingEdge >= requestedEdge) return
    entry.canvas.width = requestedEdge
    entry.canvas.height = requestedEdge
    entry.backingEdge = requestedEdge
  }

  const makeLease = (
    entry: ArtworkCanvasPoolEntry,
    requestedEdge: AudioLoadCoverPixelsInput['maxEdge'],
  ): ArtworkCanvasLease => {
    prepareEntry(entry, requestedEdge)
    let active = true
    if (isPlayerDragDiagnosticsRecording()) recordPlayerDragDiagnostic('artwork.pool.lease', { poolId, canvasId: diagnosticObjectId(entry.canvas), available: available.length, edge: requestedEdge })
    return {
      canvas: entry.canvas,
      backingEdge: entry.backingEdge,
      isActive: () => active && !disposed,
      release: () => {
        if (!active) return
        active = false
        if (isPlayerDragDiagnosticsRecording()) recordPlayerDragDiagnostic('artwork.pool.release', { poolId, canvasId: diagnosticObjectId(entry.canvas), disposed, available: available.length, acquireWaiters: waiters.length, availabilityWaiters: availabilityWaiters.size })
        if (disposed) return
        while (waiters.length) {
          const foregroundIndex = waiters.findIndex((pending) => pending.purpose === 'foreground')
          const [pending] = waiters.splice(foregroundIndex >= 0 ? foregroundIndex : 0, 1)
          pending.signal.removeEventListener('abort', pending.abort)
          if (!pending.signal.aborted) {
            pending.resolve(makeLease(entry, pending.backingEdge))
            return
          }
          pending.resolve(null)
        }
        // Acquisitions pop the most recently released slot. Keep that one
        // warm, but don't retain a burst of unused 4–9 MiB backing stores.
        if (entry.backingEdge >= LARGE_COVER_BUCKET && entry.backingEdge <= backingCap) {
          for (const idle of available) {
            if (idle.backingEdge >= LARGE_COVER_BUCKET) resetArtworkCanvas(idle)
          }
        }
        available.push(entry)
        if (entry.backingEdge > backingCap) {
          resetArtworkCanvas(entry)
        } else {
          entry.idleResetTimer = window.setTimeout(() => {
            entry.idleResetTimer = null
            if (disposed || !available.includes(entry) || entry.backingEdge === 0) return
            resetArtworkCanvas(entry)
          }, ARTWORK_CANVAS_IDLE_RESET_MS)
        }
        publishAvailability(true)
      },
    }
  }

  return {
    diagnosticId: poolId,
    acquire: (signal, backingEdge, purpose) => {
      if (disposed || signal.aborted) return Promise.resolve(null)
      const entry = available.pop()
      if (entry) return Promise.resolve(makeLease(entry, backingEdge))
      if (purpose === 'prefetch' && waiters.some((pending) => pending.purpose === 'foreground')) {
        return Promise.resolve(null)
      }
      if (purpose === 'foreground') {
        for (let index = waiters.length - 1; index >= 0; index -= 1) {
          const pending = waiters[index]
          if (pending.purpose !== 'prefetch') continue
          waiters.splice(index, 1)
          pending.signal.removeEventListener('abort', pending.abort)
          pending.resolve(null)
        }
      }
      return new Promise((resolve) => {
        const pending: ArtworkCanvasWaiter = {
          signal,
          backingEdge,
          purpose,
          resolve,
          abort: () => {
            const index = waiters.indexOf(pending)
            if (index < 0) return
            waiters.splice(index, 1)
            resolve(null)
          },
        }
        waiters.push(pending)
        signal.addEventListener('abort', pending.abort, { once: true })
      })
    },
    shrinkIdle: (maxEdge) => {
      if (disposed) return
      backingCap = maxEdge
      for (const entry of available) {
        if (entry.backingEdge > maxEdge) resetArtworkCanvas(entry)
      }
    },
    hasAvailable: () => !disposed && available.length > 0,
    waitForAvailable: () => {
      if (disposed) return Promise.resolve(false)
      if (available.length) return Promise.resolve(true)
      if (isPlayerDragDiagnosticsRecording()) recordPlayerDragDiagnostic('artwork.pool.wait', { poolId, available: available.length, availabilityWaiters: availabilityWaiters.size + 1 })
      return new Promise((resolve) => { availabilityWaiters.add(resolve) })
    },
    dispose: () => {
      if (disposed) return
      disposed = true
      unregisterDiagnostic()
      for (const pending of waiters.splice(0)) {
        pending.signal.removeEventListener('abort', pending.abort)
        pending.resolve(null)
      }
      publishAvailability(false)
      entries.forEach(resetArtworkCanvas)
    },
  }
}

type ArtworkResourceRegistryEntry = {
  resource: OwnedArtworkResource
  fallbackSource?: string
}

export type ArtworkVisualLayer = {
  id: number
  identity: string
  track: Track
  artwork: TrackArtwork
  phase: ArtworkLayerPhase
  resource: OwnedArtworkResource
  requestedArtwork: TrackArtwork
  fallbackSource?: string
  transitionIntent: TrackSelectionVisualIntent | null
  previewTokenId?: number
  slot: 0 | 1 | 2 | null
  releaseLayerLease: () => void
}

type UseArtworkVisualResourceResult = {
  slots: readonly [ArtworkVisualLayer | null, ArtworkVisualLayer | null, ArtworkVisualLayer | null]
  currentArtworkReady: boolean
  commitPaintedPreview: (intent: TrackSelectionVisualIntent) => boolean
  bindPaintedPreview: (token: TrackCardPreviewToken, reversingLayerId?: number) => ArtworkVisualLayer | null
  previewArtworkReady: boolean
  previewArtworkEmpty: boolean
  markReady: (layerId: number) => void
  markLoadError: (layerId: number) => void
  markExitComplete: (layerId: number, consumer: ArtworkLayerConsumer) => void
}

type PreparedArtwork = {
  identity: string
  afterTrackId: string
  track: Track
  artwork: TrackArtwork
  controller: AbortController
  promise: Promise<LoadedArtworkResource | null>
  resource?: OwnedArtworkResource
  promoted: boolean
}

function createOwnedArtworkResource(
  lease?: ArtworkCanvasLease,
  view?: ArtworkSourceView,
  cacheOwned = false,
): OwnedArtworkResource {
  let referenceCount = cacheOwned ? 1 : 0
  let cacheReleased = !cacheOwned
  let released = false

  const releaseIfUnused = () => {
    if (referenceCount !== 0 || released) return
    released = true
    lease?.release()
  }

  const resource: OwnedArtworkResource = {
    get view() {
      if (!lease || !view) return undefined
      if (released || !lease.isActive()) {
        return undefined
      }
      return view
    },
    retain: () => {
      if (released) {
        return () => undefined
      }
      let leaseReleased = false
      referenceCount += 1
      diagnosticReferenceChange(resource, referenceCount, cacheReleased)
      return () => {
        if (leaseReleased) return
        leaseReleased = true
        referenceCount -= 1
        diagnosticReferenceChange(resource, referenceCount, cacheReleased)
        releaseIfUnused()
      }
    },
    releaseCache: () => {
      if (cacheReleased) return
      cacheReleased = true
      referenceCount -= 1
      diagnosticReferenceChange(resource, referenceCount, cacheReleased)
      releaseIfUnused()
    },
    releaseCacheIfIdle: () => {
      if (cacheReleased || referenceCount !== 1) return false
      cacheReleased = true
      referenceCount = 0
      diagnosticReferenceChange(resource, referenceCount, cacheReleased)
      releaseIfUnused()
      return true
    },
    isReleased: () => released,
  }
  diagnosticResourceStates.set(resource, () => ({ references: referenceCount, cacheReleased, released }))
  return resource
}

function artworkIdentity(track: Track, artwork: TrackArtwork): string {
  return [
    track.id,
    artwork.id,
    artwork.coverTone,
    artwork.coverFilePath ?? '',
    artwork.coverImage ?? '',
    artwork.coverImageFallback ?? '',
  ].join('\u0000')
}

function artworkResourceIdentity(
  track: Track,
  artwork: TrackArtwork,
): string {
  // Decode size is a resource-production detail, not visible artwork identity.
  // Keeping it out of the layer key lets a resize retain the current active
  // layer and its first decoded resource instead of fabricating a crossfade.
  return artworkIdentity(track, artwork)
}

async function fetchArtworkBlob(source: string, signal: AbortSignal): Promise<Blob> {
  const response = await fetch(source, { signal })
  if (!response.ok) throw new Error(`Artwork request failed with ${response.status}`)
  return response.blob()
}

const SMALL_COVER_EDGE_BUCKETS = [512, 768] as const
const MAX_ARTWORK_BACKING_EDGE = 1536
// Leave one of the eight canvas slots for producing the next resource.
const ARTWORK_CANVAS_POOL_SIZE = 8
const ARTWORK_REGISTRY_LIMIT = ARTWORK_CANVAS_POOL_SIZE - 1

const ARTWORK_CANVAS_IDLE_RESET_MS = 2500
// Only subsequent cold selections in a rapid burst need a trailing debounce.
// A deliberate first cut must start its artwork I/O without a fixed delay.
const COLD_ARTWORK_RAPID_SELECTION_DEBOUNCE_MS = 110
const MAX_FOREGROUND_LOAD_ATTEMPTS = 2
const MAX_STABLE_PREFETCH_RETRIES = 1
const COVER_REQUEST_ID_STORAGE_KEY = 'spmusic.audio.cover-pixels.request-id'
let lastCoverRequestId = 0

try {
  const stored = Number.parseInt(window.sessionStorage.getItem(COVER_REQUEST_ID_STORAGE_KEY) ?? '', 10)
  if (Number.isSafeInteger(stored) && stored > 0) lastCoverRequestId = stored
} catch {
  // sessionStorage can be disabled; the wall-clock seed still survives ordinary HMR.
}

function nextCoverRequestId(): number {
  const wallClockSeed = Date.now() * 1000
  const next = Math.max(lastCoverRequestId + 1, wallClockSeed)
  if (!Number.isSafeInteger(next) || next <= 0 || next > Number.MAX_SAFE_INTEGER) {
    throw new Error('Cover requestId exceeded the JavaScript safe integer range')
  }
  lastCoverRequestId = next
  try {
    window.sessionStorage.setItem(COVER_REQUEST_ID_STORAGE_KEY, String(next))
  } catch {
    // Best-effort persistence only; monotonicity within this module remains enforced.
  }
  return next
}

// A small overshoot at 1024 would otherwise require a 2.25x larger backing.
const LARGE_COVER_BUCKET = 1024
const LARGE_COVER_PROMOTE_SLACK = 0.05

function selectCoverMaxEdge(): AudioLoadCoverPixelsInput['maxEdge'] {
  const frames = Array.from(document.querySelectorAll<HTMLElement>('.cover-frame'))
  const measuredCssEdge = frames.reduce(
    (largest, frame) => Math.max(largest, frame.clientWidth, frame.clientHeight),
    0,
  )
  // Before the shared cover mounts, use the full layout's CSS upper bound
  // (responsive.css). A generic 80% estimate promotes a 1062px cover to
  // 1536px and leaves those oversized neighbour canvases pinned after entry.
  const estimatedCssEdge = measuredCssEdge || (
    document.querySelector('.responsive-player-layout[data-player-layout="full"]')
      ? window.innerHeight * (1062 / 1440)
      : Math.min(window.innerWidth, window.innerHeight) * 0.8
  )
  const physicalEdge = Math.ceil(estimatedCssEdge * Math.max(1, window.devicePixelRatio || 1))
  // The smaller tiers must cover the full physical edge.
  const smallBucket = SMALL_COVER_EDGE_BUCKETS.find((bucket) => bucket >= physicalEdge)
  return smallBucket ?? (physicalEdge <= LARGE_COVER_BUCKET * (1 + LARGE_COVER_PROMOTE_SLACK)
    ? LARGE_COVER_BUCKET : MAX_ARTWORK_BACKING_EDGE)
}

function waitForColdArtworkRapidSelection(signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false)
  return new Promise((resolve) => {
    let settled = false
    const settle = (isTrailingSelection: boolean) => {
      if (settled) return
      settled = true
      window.clearTimeout(timerId)
      signal.removeEventListener('abort', abort)
      resolve(isTrailingSelection)
    }
    const abort = () => settle(false)
    const timerId = window.setTimeout(
      () => settle(true),
      COLD_ARTWORK_RAPID_SELECTION_DEBOUNCE_MS,
    )
    signal.addEventListener('abort', abort, { once: true })
  })
}

type ArtworkContentRect = Pick<
  ArtworkSourceView,
  'contentX' | 'contentY' | 'contentWidth' | 'contentHeight'
>

function writePixelsToCanvas(
  lease: ArtworkCanvasLease,
  pixels: AudioCoverPixels,
): ArtworkContentRect {
  if (pixels.width > lease.backingEdge || pixels.height > lease.backingEdge) {
    throw new Error('Artwork pixels exceed the fixed canvas backing')
  }
  const context = lease.canvas.getContext('2d', { alpha: true })
  if (!context) throw new Error('Canvas 2D context is unavailable')
  context.putImageData(new ImageData(pixels.pixels, pixels.width, pixels.height), 0, 0)
  return { contentX: 0, contentY: 0, contentWidth: pixels.width, contentHeight: pixels.height }
}

// The player owns the binary command response. putImageData copies it
// synchronously, so subsequent decodes need not wait for GC to free it.
function discardPixelBuffer({ pixels, release }: AudioCoverPixels) {
  if (release) return release()
  const buffer = pixels.buffer
  if ('transfer' in buffer && typeof buffer.transfer === 'function') {
    buffer.transfer(0)
  }
}

// A WebView idle callback may have less than a millisecond left. Avoid
// starting a multi-megabyte upload plus a standby render in that interval.
// Recheck priority each turn so a gesture can promote the pending preview.
function waitForStandbyUpload(stillSpeculative: () => boolean) {
  const end = performance.now() + 24
  return new Promise<void>(resolve => {
    const check = (deadline: IdleDeadline) => {
      const remaining = end - performance.now()
      if (deadline.didTimeout || remaining <= 0 || !stillSpeculative() || deadline.timeRemaining() >= 6) {
        resolve()
        return
      }
      window.requestIdleCallback(check, { timeout: Math.ceil(remaining) })
    }
    window.requestIdleCallback(check, { timeout: 24 })
  })
}

async function writeImageToCanvas(
  source: string,
  lease: ArtworkCanvasLease,
  maxEdge: AudioLoadCoverPixelsInput['maxEdge'],
  signal: AbortSignal,
  canWrite: () => boolean,
): Promise<ArtworkContentRect | false> {
  const blob = await fetchArtworkBlob(source, signal)
  const objectUrl = URL.createObjectURL(blob)
  const image = new Image()
  const abort = () => { image.src = '' }
  signal.addEventListener('abort', abort, { once: true })
  try {
    image.src = objectUrl
    await image.decode()
    if (signal.aborted || !canWrite()) return false
    const scale = Math.min(1, maxEdge / Math.max(image.naturalWidth, image.naturalHeight))
    const contentWidth = Math.max(1, Math.round(image.naturalWidth * scale))
    const contentHeight = Math.max(1, Math.round(image.naturalHeight * scale))
    if (contentWidth > lease.backingEdge || contentHeight > lease.backingEdge) {
      throw new Error('Artwork image exceeds the fixed canvas backing')
    }
    const context = lease.canvas.getContext('2d', { alpha: true })
    if (!context) throw new Error('Artwork image could not be drawn')
    context.imageSmoothingEnabled = true
    context.imageSmoothingQuality = 'high'
    context.clearRect(0, 0, contentWidth, contentHeight)
    context.drawImage(image, 0, 0, contentWidth, contentHeight)
    return { contentX: 0, contentY: 0, contentWidth, contentHeight }
  } finally {
    signal.removeEventListener('abort', abort)
    image.src = ''
    URL.revokeObjectURL(objectUrl)
  }
}

export function useArtworkResourceConsumer(resource?: OwnedArtworkResource) {
  useEffect(() => resource?.retain(), [resource])
}

export function useArtworkVisualResource(
  requestedArtwork: TrackArtwork | null,
  track: Track | null,
  detailsPending: boolean,
  allCandidates: readonly TrackArtworkPrefetchCandidate[],
  selectionActivitySequence: number,
  selectionVisualIntent: TrackSelectionVisualIntent | null,
  previewToken: TrackCardPreviewToken | null = null,
  suspended = false,
  maxEdgeCap?: AudioLoadCoverPixelsInput['maxEdge'],
  highResolution = false,
): UseArtworkVisualResourceResult {
  const [layers, setLayers] = useState<ArtworkVisualLayer[]>([])
  const [coverMaxEdge, setCoverMaxEdge] = useState(selectCoverMaxEdge)
  // Even with the standard tier's 5% slack, 1152 covers every physical
  // pixel of the smaller frames and leaves headroom for high quality.
  const effectiveCoverMaxEdge = maxEdgeCap !== undefined
    ? Math.min(coverMaxEdge, maxEdgeCap) as AudioLoadCoverPixelsInput['maxEdge']
    : highResolution && coverMaxEdge <= LARGE_COVER_BUCKET ? 1152 : coverMaxEdge
  // A 1024–1536px RGBA frame takes 4–9 MiB before IPC and compositing copies.
  // Keep metadata lookahead, but decode only immediately reachable neighbours
  // at this tier. The current track can still be in the previous window.
  const prefetchCandidates = useMemo(() => effectiveCoverMaxEdge >= LARGE_COVER_BUCKET
    ? allCandidates.filter(candidate => candidate.track.id === track?.id || (candidate.distance ?? 1) === 1)
    : allCandidates, [allCandidates, effectiveCoverMaxEdge, track?.id])
  const [prefetchRetryRevision, setPrefetchRetryRevision] = useState(0)
  const [paintedPreviewTokenId, setPaintedPreviewTokenId] = useState<number | null>(null)
  const paintedLayerIdsRef = useRef(new Set<number>())
  const canvasPoolRef = useRef<ArtworkCanvasPool | null>(null)
  const contentRevisionRef = useRef(0)
  const layersRef = useRef<ArtworkVisualLayer[]>([])
  const queuedLayerRef = useRef<ArtworkVisualLayer | null>(null)
  const generationRef = useRef(0)
  const requestControllerRef = useRef<AbortController | null>(null)
  const previewControllerRef = useRef<AbortController | null>(null)
  const previewGenerationRef = useRef(0)
  const foregroundRequestRef = useRef<{
    identity: string
    controller: AbortController
  } | null>(null)
  const artworkSchedulerScopeRef = useRef(++nextArtworkSchedulerScopeId)
  const preparedArtworkRef = useRef<PreparedArtwork | null>(null)
  const promotedArtworkRef = useRef<PreparedArtwork | null>(null)
  const adjacentWarmControllersRef = useRef(new Map<string, AbortController>())
  const prefetchRetryCountsRef = useRef(new Map<string, number>())
  const resourceRegistryRef = useRef(new Map<string, ArtworkResourceRegistryEntry>())
  const pinnedIdentitiesRef = useRef(new Set<string>())
  const slotFlushFrameRef = useRef<number | null>(null)
  const clearingSlotsRef = useRef(new Set<0 | 1 | 2>())
  const standbyWaitingForSlotRef = useRef(false)
  const layerIdRef = useRef(0)
  const exitCompletionsRef = useRef(new Map<number, Set<ArtworkLayerConsumer>>())
  const reclaimRegistrySlot = useCallback(() => {
    const preparedResource = preparedArtworkRef.current?.resource
    const promotedResource = promotedArtworkRef.current?.resource
    const departing: string[] = []
    for (const [identity, entry] of resourceRegistryRef.current) {
      // These refs carry their own promotion lifecycle. Let their explicit
      // eviction path clear both the ref and cache ownership together.
      if (entry.resource === preparedResource || entry.resource === promotedResource) continue
      if (pinnedIdentitiesRef.current.has(identity)) continue
      if (layersRef.current.some((layer) => layer.identity === identity)) continue
      if (queuedLayerRef.current?.identity === identity) continue
      if (!entry.resource.releaseCacheIfIdle()) {
        departing.push(identity)
        continue
      }
      resourceRegistryRef.current.delete(identity)
      return
    }
    // The pool is full and every evictable entry still has a consumer.
    // Drop only cache ownership. The first departing consumer to unmount
    // can now release its lease and wake the waiting decode.
    for (const identity of departing) {
      resourceRegistryRef.current.get(identity)?.resource.releaseCache()
      resourceRegistryRef.current.delete(identity)
    }
  }, [])
  // `artwork` is optional in the public playback view model. Derive the same
  // stable artwork contract from Track so a cover-less/demo track still owns a
  // real visual layer (empty OwnedArtworkResource + fallback cover + metadata).
  // When an equivalent explicit artwork object arrives later, artworkIdentity
  // stays unchanged and the active layer is updated rather than duplicated.
  const trackArtworkFallback = useMemo<TrackArtwork | null>(() => track ? {
    id: track.id,
    coverTone: track.coverTone,
    coverFilePath: track.coverFilePath,
    coverImage: track.coverImage,
    coverImageFallback: track.coverImageFallback,
    resourceKey: `track-fallback:${track.id}`,
  } : null, [track])
  const matchingPrefetchCandidate = track
    ? prefetchCandidates.find((candidate) => candidate.track.id === track.id) ?? null
    : null
  const standbyCandidate = track
    ? prefetchCandidates.find((candidate) => candidate.afterTrackId === track.id && candidate.track.id !== track.id) ?? null
    : null
  const effectiveTrack = matchingPrefetchCandidate?.track ?? track
  const effectiveArtwork = matchingPrefetchCandidate?.artwork ?? requestedArtwork ?? trackArtworkFallback
  const pinnedIdentities = useMemo(() => {
    const identities = new Set(prefetchCandidates.map((candidate) => (
      artworkResourceIdentity(candidate.track, candidate.artwork)
    )))
    if (effectiveTrack && effectiveArtwork) {
      identities.add(artworkResourceIdentity(effectiveTrack, effectiveArtwork))
    }
    if (previewToken) {
      identities.add(artworkResourceIdentity(previewToken.track, previewToken.artwork))
    }
    for (const layer of layers) identities.add(layer.identity)
    return identities
  }, [effectiveArtwork, effectiveTrack, layers, prefetchCandidates, previewToken])
  useLayoutEffect(() => {
    pinnedIdentitiesRef.current = pinnedIdentities
    // Clear an idle registry entry if it occupies the staging slot.
    if (resourceRegistryRef.current.size < ARTWORK_CANVAS_POOL_SIZE) return
    const preparedResource = preparedArtworkRef.current?.resource
    const promotedResource = promotedArtworkRef.current?.resource
    for (const [identity, entry] of resourceRegistryRef.current) {
      if (pinnedIdentities.has(identity)) continue
      if (entry.resource === preparedResource || entry.resource === promotedResource) continue
      if (layersRef.current.some((layer) => layer.identity === identity)) continue
      if (queuedLayerRef.current?.identity === identity) continue
      if (!entry.resource.releaseCacheIfIdle()) continue
      resourceRegistryRef.current.delete(identity)
      if (resourceRegistryRef.current.size < ARTWORK_CANVAS_POOL_SIZE) break
    }
  }, [pinnedIdentities])

  // A successful selection can settle before its artwork decode creates a
  // layer, so retain the intent in the view model. The monotonically increasing
  // activity sequence prevents that retained intent from being reused by a
  // later non-animated selection that happens to target the same track id.
  const currentTransitionIntent = selectionVisualIntent?.sequence === selectionActivitySequence
    ? selectionVisualIntent
    : null
  const latestRequestRef = useRef({
    prefetchCandidates,
    requestedArtwork: effectiveArtwork,
    track: effectiveTrack,
    transitionIntent: currentTransitionIntent,
  })
  const latestArtworkDetailsReadyRef = useRef(!detailsPending || Boolean(matchingPrefetchCandidate))
  const lastColdSelectionAtRef = useRef(-Infinity)

  const scheduleStablePrefetchRetry = useCallback((identity: string) => {
    const retryCount = prefetchRetryCountsRef.current.get(identity) ?? 0
    if (retryCount >= MAX_STABLE_PREFETCH_RETRIES) return
    prefetchRetryCountsRef.current.set(identity, retryCount + 1)
    setPrefetchRetryRevision((revision) => revision + 1)
  }, [])

  const getCanvasPool = useCallback(() => {
    if (!canvasPoolRef.current) canvasPoolRef.current = createArtworkCanvasPool()
    return canvasPoolRef.current
  }, [])

  const commitCanvasLease = useCallback((
    lease: ArtworkCanvasLease,
    contentRect: ArtworkContentRect,
    decodedEdge?: number,
  ) => {
    contentRevisionRef.current += 1
    const view: ArtworkSourceView = Object.freeze({
      source: lease.canvas,
      ...contentRect,
      contentRevision: contentRevisionRef.current,
    })
    const resource = createOwnedArtworkResource(lease, view, true)
    if (decodedEdge !== undefined) artworkDecodedEdges.set(resource, decodedEdge)
    return resource
  }, [])

  const loadArtworkResourceRaw = useCallback(async (
    artwork: TrackArtwork,
    getPurpose: () => 'foreground' | 'prefetch',
    isWanted: () => boolean = () => true,
  ): Promise<LoadedArtworkResource | null> => {
    const requestFilePath = artwork.coverFilePath
    const primary = artwork.coverImage ?? artwork.coverImageFallback
    const secondary = artwork.coverImage ? artwork.coverImageFallback : undefined
    if (!requestFilePath && !primary) {
      return { resource: createOwnedArtworkResource() }
    }

    const canvasPool = getCanvasPool()
    const acquireLease = async () => {
      if (!canvasPool.hasAvailable()) reclaimRegistrySlot()
      while (!canvasPool.hasAvailable()) {
        if (!await canvasPool.waitForAvailable()) return null
      }
      // Only the module scheduler calls this executor, so availability cannot
      // be consumed by another queued decode between this check and acquire.
      // Acquiring before invoking also bounds decoded RGBA to the one active job.
      return canvasPool.acquire(new AbortController().signal, effectiveCoverMaxEdge, getPurpose())
    }
    // 排队等 canvas 期间消费者可能已经全部离开（快速连拖时的常态）。
    // 此时既不该占槽，也不该发起解码。
    if (!isWanted()) return null
    const lease = await acquireLease()
    if (!lease) return null
    if (!isWanted()) {
      lease.release()
      return null
    }
    const internalController = new AbortController()
    const { signal } = internalController
    const loadImageFallback = async (): Promise<LoadedArtworkResource | null> => {
      if (!primary) {
        lease.release()
        return { resource: createOwnedArtworkResource() }
      }
      const sources = secondary && secondary !== primary ? [primary, secondary] : [primary]
      for (const candidate of sources) {
        try {
          const contentRect = await writeImageToCanvas(
            candidate,
            lease,
            effectiveCoverMaxEdge,
            signal,
            () => lease.isActive(),
          )
          if (!contentRect || !lease.isActive()) {
            lease.release()
            return null
          }
          return {
            resource: commitCanvasLease(lease, contentRect, effectiveCoverMaxEdge),
            fallbackSource: candidate === primary ? secondary : undefined,
          }
        } catch {
          if (!lease.isActive()) return null
        }
      }
      lease.release()
      return { resource: createOwnedArtworkResource() }
    }

    if (!requestFilePath) return loadImageFallback()
    try {
      if (isPlayerDragDiagnosticsRecording()) recordPlayerDragDiagnostic('artwork.decode.request', { fileId: playerDragDiagnosticId(requestFilePath), edge: effectiveCoverMaxEdge, purpose: getPurpose() })
      const pixels = await loadAudioCoverPixels({
        filePath: requestFilePath,
        maxEdge: effectiveCoverMaxEdge,
        requestId: nextCoverRequestId(),
      }, nextCoverRequestId)
      if (isPlayerDragDiagnosticsRecording()) recordPlayerDragDiagnostic('artwork.decode.ready', { fileId: playerDragDiagnosticId(requestFilePath), active: lease.isActive() })
      let contentRect: ArtworkContentRect
      try {
        // Let input run before uploading a speculative frame. Never defer a
        // foreground frame. One decode slot bounds outstanding shared buffers.
        if (pixels.release && getPurpose() === 'prefetch' && isWanted() && typeof window.requestIdleCallback === 'function') {
          await waitForStandbyUpload(() => getPurpose() === 'prefetch' && isWanted())
        }
        if (!lease.isActive() || !isWanted()) {
          lease.release()
          return null
        }
        contentRect = writePixelsToCanvas(lease, pixels)
      } finally {
        discardPixelBuffer(pixels)
      }
      if (!lease.isActive()) {
        lease.release()
        return null
      }
      return {
        resource: commitCanvasLease(lease, contentRect, effectiveCoverMaxEdge),
        fallbackSource: primary ?? secondary,
      }
    } catch (error: unknown) {
      if (isPlayerDragDiagnosticsRecording()) recordPlayerDragDiagnostic('artwork.decode.failed', { fileId: playerDragDiagnosticId(requestFilePath), stale: isAudioCoverPixelsError(error) && error.code === 'STALE_REQUEST', active: lease.isActive() })
      if (isAudioCoverPixelsError(error) && error.code === 'STALE_REQUEST') {
        lease.release()
        return null
      }
      if (!lease.isActive()) return null
      return loadImageFallback()
    }
  }, [commitCanvasLease, effectiveCoverMaxEdge, getCanvasPool, reclaimRegistrySlot])

  const loadArtworkResource = useCallback((
    artwork: TrackArtwork,
    controller: AbortController,
    purpose: 'foreground' | 'prefetch',
  ): Promise<LoadedArtworkResource | null> => {
    const identity = [
      artworkSchedulerScopeRef.current,
      artwork.resourceKey,
      artwork.coverFilePath ?? '',
      artwork.coverImage ?? '',
      artwork.coverImageFallback ?? '',
      effectiveCoverMaxEdge,
    ].join('\u0000')
    return scheduleArtworkLoad(
      identity,
      controller.signal,
      purpose,
      (getPurpose, isWanted) => loadArtworkResourceRaw(artwork, getPurpose, isWanted),
    )
  }, [effectiveCoverMaxEdge, loadArtworkResourceRaw])

  useLayoutEffect(() => {
    const pool = canvasPoolRef.current
    if (!pool) return
    if (maxEdgeCap !== undefined) {
      const preparedResource = preparedArtworkRef.current?.resource
      const promotedResource = promotedArtworkRef.current?.resource
      for (const [identity, entry] of resourceRegistryRef.current) {
        const decodedEdge = artworkDecodedEdges.get(entry.resource)
        if (decodedEdge === undefined || decodedEdge <= effectiveCoverMaxEdge) continue
        if (entry.resource === preparedResource || entry.resource === promotedResource) continue
        if (pinnedIdentitiesRef.current.has(identity)) continue
        if (layersRef.current.some((layer) => layer.identity === identity)) continue
        if (queuedLayerRef.current?.identity === identity) continue
        if (!entry.resource.releaseCacheIfIdle()) continue
        resourceRegistryRef.current.delete(identity)
      }
    }
    pool.shrinkIdle(effectiveCoverMaxEdge)
  }, [effectiveCoverMaxEdge, maxEdgeCap, pinnedIdentities])

  useLayoutEffect(() => {
    latestRequestRef.current = {
      prefetchCandidates,
      requestedArtwork: effectiveArtwork,
      track: effectiveTrack,
      transitionIntent: currentTransitionIntent,
    }
    latestArtworkDetailsReadyRef.current = !detailsPending || Boolean(matchingPrefetchCandidate)
  }, [currentTransitionIntent, detailsPending, effectiveArtwork, effectiveTrack, matchingPrefetchCandidate, prefetchCandidates])

  useLayoutEffect(() => registerPlayerDragDiagnosticSnapshot(`artwork-${artworkSchedulerScopeRef.current}`, () => ({
    trackId: playerDragDiagnosticId(effectiveTrack?.id), detailsPending,
    schedulerScope: artworkSchedulerScopeRef.current, poolId: canvasPoolRef.current?.diagnosticId ?? null,
    generation: generationRef.current, previewGeneration: previewGenerationRef.current,
    foreground: foregroundRequestRef.current ? { identity: playerDragDiagnosticId(foregroundRequestRef.current.identity), aborted: foregroundRequestRef.current.controller.signal.aborted } : null,
    requestAborted: requestControllerRef.current?.signal.aborted ?? null, previewAborted: previewControllerRef.current?.signal.aborted ?? null,
    latestTrackId: playerDragDiagnosticId(latestRequestRef.current.track?.id),
    latestIdentity: latestRequestRef.current.track && latestRequestRef.current.requestedArtwork ? playerDragDiagnosticId(artworkResourceIdentity(latestRequestRef.current.track, latestRequestRef.current.requestedArtwork)) : null,
    registryCount: resourceRegistryRef.current.size, registryTruncated: resourceRegistryRef.current.size > 12,
    registry: [...resourceRegistryRef.current].slice(0, 12).map(([identity, entry]) => ({ identity: playerDragDiagnosticId(identity), pinned: pinnedIdentitiesRef.current.has(identity), ...diagnosticResource(entry.resource) })),
    layers: layersRef.current.slice(0, 8).map(layer => ({ layerId: layer.id, identity: playerDragDiagnosticId(layer.identity), phase: layer.phase, tokenId: layer.previewTokenId ?? null, painted: paintedLayerIdsRef.current.has(layer.id), ...diagnosticResource(layer.resource) })),
    layerCount: layersRef.current.length, queued: queuedLayerRef.current ? { identity: playerDragDiagnosticId(queuedLayerRef.current.identity), ...diagnosticResource(queuedLayerRef.current.resource) } : null,
    prepared: preparedArtworkRef.current ? { identity: playerDragDiagnosticId(preparedArtworkRef.current.identity), aborted: preparedArtworkRef.current.controller.signal.aborted, promoted: preparedArtworkRef.current.promoted, resource: preparedArtworkRef.current.resource ? diagnosticResource(preparedArtworkRef.current.resource) : null } : null,
    promoted: promotedArtworkRef.current ? { identity: playerDragDiagnosticId(promotedArtworkRef.current.identity), aborted: promotedArtworkRef.current.controller.signal.aborted } : null,
    previewTokenId: previewToken?.id ?? null, paintedPreviewTokenId, warmCount: adjacentWarmControllersRef.current.size,
  })))

  useLayoutEffect(() => {
    let frameId: number | null = null
    const update = () => {
      frameId = null
      setCoverMaxEdge(selectCoverMaxEdge())
    }
    const scheduleUpdate = () => {
      if (frameId !== null) cancelAnimationFrame(frameId)
      frameId = requestAnimationFrame(update)
    }
    const observer = new ResizeObserver(scheduleUpdate)
    for (const frame of document.querySelectorAll('.cover-frame')) observer.observe(frame)
    window.addEventListener('resize', scheduleUpdate)
    // Returning from the list can mount a new frame without changing track.
    scheduleUpdate()
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', scheduleUpdate)
      if (frameId !== null) cancelAnimationFrame(frameId)
    }
  }, [maxEdgeCap, track?.id])

  const replaceLayers = useCallback((nextLayers: ArtworkVisualLayer[]) => {
    layersRef.current = nextLayers
    setLayers(nextLayers)
  }, [])

  const releaseLayerOwner = useCallback((layer: ArtworkVisualLayer) => {
    exitCompletionsRef.current.delete(layer.id)
    paintedLayerIdsRef.current.delete(layer.id)
    layer.releaseLayerLease()
  }, [])

  const registryGet = useCallback((identity: string) => {
    const registry = resourceRegistryRef.current
    const entry = registry.get(identity)
    if (!entry) return undefined
    if (entry.resource.isReleased() || !entry.resource.view) {
      registry.delete(identity)
      entry.resource.releaseCache()
      return undefined
    }
    registry.delete(identity)
    registry.set(identity, entry)
    return entry
  }, [])

  const registryDelete = useCallback((identity: string, resource?: OwnedArtworkResource) => {
    const registry = resourceRegistryRef.current
    const entry = registry.get(identity)
    if (!entry || (resource && entry.resource !== resource)) return
    registry.delete(identity)
    entry.resource.releaseCache()
  }, [])

  const registrySet = useCallback((
    identity: string,
    entry: ArtworkResourceRegistryEntry,
  ) => {
    if (!entry.resource.view) {
      entry.resource.releaseCache()
      return
    }
    const registry = resourceRegistryRef.current
    const previous = registry.get(identity)
    if (isPlayerDragDiagnosticsRecording()) recordPlayerDragDiagnostic('artwork.registry.set', { identity: playerDragDiagnosticId(identity), previousWrapperId: previous ? diagnosticObjectId(previous.resource) : null, ...diagnosticResource(entry.resource), registryCount: registry.size })
    if (previous && previous.resource !== entry.resource) previous.resource.releaseCache()
    registry.delete(identity)
    registry.set(identity, entry)
    // Keep one reusable staging slot in addition to the visible trio.
    const limit = effectiveCoverMaxEdge >= LARGE_COVER_BUCKET ? 3 : ARTWORK_REGISTRY_LIMIT
    while (registry.size > limit) {
      const preparedResource = preparedArtworkRef.current?.resource
      const promotedResource = promotedArtworkRef.current?.resource
      const evictable = [...registry].find(([candidateIdentity, candidateEntry]) => (
        candidateIdentity !== identity
        &&
        !pinnedIdentitiesRef.current.has(candidateIdentity)
        && candidateEntry.resource !== preparedResource
        && candidateEntry.resource !== promotedResource
        && !layersRef.current.some((layer) => layer.identity === candidateIdentity)
        && queuedLayerRef.current?.identity !== candidateIdentity
        && candidateEntry.resource.releaseCacheIfIdle()
      ))
      if (!evictable) break
      registry.delete(evictable[0])
    }
  }, [effectiveCoverMaxEdge])

  const releaseIfNotRegistered = useCallback((
    identity: string,
    resource: OwnedArtworkResource,
  ) => {
    if (resourceRegistryRef.current.get(identity)?.resource === resource) return
    resource.releaseCache()
  }, [])

  const clearRegistry = useCallback(() => {
    for (const entry of resourceRegistryRef.current.values()) entry.resource.releaseCache()
    resourceRegistryRef.current.clear()
  }, [])

  const evictPreparedArtwork = useCallback((prepared = preparedArtworkRef.current) => {
    if (!prepared || preparedArtworkRef.current !== prepared) return
    preparedArtworkRef.current = null
    prepared.controller.abort()
    if (
      prepared.resource
      && !layersRef.current.some((layer) => layer.identity === prepared.identity)
    ) {
      registryDelete(prepared.identity, prepared.resource)
    }
  }, [registryDelete])

  useLayoutEffect(() => {
    if (!suspended) return
    generationRef.current += 1
    requestControllerRef.current?.abort()
    requestControllerRef.current = null
    foregroundRequestRef.current = null
    previewGenerationRef.current += 1
    previewControllerRef.current?.abort()
    previewControllerRef.current = null
    promotedArtworkRef.current?.controller.abort()
    promotedArtworkRef.current = null
    for (const controller of adjacentWarmControllersRef.current.values()) controller.abort()
    adjacentWarmControllersRef.current.clear()
    evictPreparedArtwork()
    if (slotFlushFrameRef.current !== null) cancelAnimationFrame(slotFlushFrameRef.current)
    slotFlushFrameRef.current = null
    for (const layer of layersRef.current) releaseLayerOwner(layer)
    layersRef.current = []
    const queued = queuedLayerRef.current
    if (queued) releaseLayerOwner(queued)
    queuedLayerRef.current = null
    exitCompletionsRef.current.clear()
    clearingSlotsRef.current.clear()
    paintedLayerIdsRef.current.clear()
    clearRegistry()
    canvasPoolRef.current?.dispose()
    canvasPoolRef.current = null
    queueMicrotask(() => {
      setPaintedPreviewTokenId(null)
      setLayers([])
    })
  }, [clearRegistry, evictPreparedArtwork, releaseLayerOwner, suspended])

  const installQueuedLayer = useCallback((baseLayers: ArtworkVisualLayer[]) => {
    const queued = queuedLayerRef.current
    const availableSlot = ([0, 1, 2] as const).find(
      (slot) => !clearingSlotsRef.current.has(slot) && !baseLayers.some((layer) => layer.slot === slot),
    )
    if (
      !queued
      || availableSlot === undefined
      || baseLayers.some((layer) => layer.phase === 'exiting')
    ) {
      return baseLayers
    }
    queuedLayerRef.current = null
    return [...baseLayers, { ...queued, slot: availableSlot }]
  }, [])

  const scheduleSlotRelease = useCallback((slot: 0 | 1 | 2) => {
    clearingSlotsRef.current.add(slot)
    if (slotFlushFrameRef.current !== null) return
    slotFlushFrameRef.current = requestAnimationFrame(() => {
      slotFlushFrameRef.current = null
      clearingSlotsRef.current.clear()
      replaceLayers(installQueuedLayer(layersRef.current))
      // Without a queued layer the array is unchanged. Wake the standby
      // effect explicitly if its only free slot was still clearing.
      if (standbyWaitingForSlotRef.current) {
        standbyWaitingForSlotRef.current = false
        setPrefetchRetryRevision(revision => revision + 1)
      }
    })
  }, [installQueuedLayer, replaceLayers])

  const enqueueOrInstall = useCallback((nextLayer: ArtworkVisualLayer) => {
    let currentLayers = layersRef.current
    // Opening the player upgrades the dock's 256px resource. Installing a
    // second incoming layer would move the shared layout id to a new frame
    // mid-projection. Keep the active slot and its paint/transition state.
    const active = currentLayers.find(layer => layer.phase === 'active' && layer.identity === nextLayer.identity)
    if (active?.resource.view && !queuedLayerRef.current && !currentLayers.some(layer => layer.phase === 'incoming')) {
      if (!nextLayer.resource.view) {
        releaseLayerOwner(nextLayer)
        return
      }
      const previousEdge = artworkDecodedEdges.get(active.resource)
      const nextEdge = artworkDecodedEdges.get(nextLayer.resource)
      if (previousEdge !== undefined && nextEdge !== undefined && nextEdge > previousEdge) {
        replaceLayers(currentLayers.map(layer => layer === active ? {
          ...active,
          resource: nextLayer.resource,
          releaseLayerLease: nextLayer.releaseLayerLease,
          fallbackSource: nextLayer.fallbackSource,
        } : layer))
        active.releaseLayerLease()
        return
      }
    }
    const hasAvailableSlot = ([0, 1, 2] as const).some(
      (slot) => !clearingSlotsRef.current.has(slot) && !currentLayers.some((layer) => layer.slot === slot),
    )
    const disposableStandbys = hasAvailableSlot
      ? []
      : currentLayers.filter(
          (layer) => layer.phase === 'preview' && layer.previewTokenId === undefined,
        ).slice(0, 1)
    if (disposableStandbys.length) {
      currentLayers = currentLayers.filter((layer) => !disposableStandbys.includes(layer))
      for (const layer of disposableStandbys) {
        releaseLayerOwner(layer)
        if (layer.slot !== null) scheduleSlotRelease(layer.slot)
      }
    }
    const incoming = currentLayers.find((layer) => layer.phase === 'incoming')
    if (incoming) {
      currentLayers = currentLayers.filter((layer) => layer.id !== incoming.id)
      releaseLayerOwner(incoming)
      if (incoming.slot !== null) scheduleSlotRelease(incoming.slot)
    }

    // Keep the visible active card, but retire an obsolete outgoing card so a
    // newer ready target can interrupt the handoff instead of waiting for it.
    const obsoleteExiting = currentLayers.filter((layer) => layer.phase === 'exiting')
    if (obsoleteExiting.length) {
      currentLayers = currentLayers.filter((layer) => layer.phase !== 'exiting')
      for (const layer of obsoleteExiting) {
        releaseLayerOwner(layer)
        if (layer.slot !== null) scheduleSlotRelease(layer.slot)
      }
    }

    const availableSlot = ([0, 1, 2] as const).find(
      (slot) => !clearingSlotsRef.current.has(slot) && !currentLayers.some((layer) => layer.slot === slot),
    )
    if (availableSlot !== undefined && !currentLayers.some((layer) => layer.phase === 'exiting')) {
      replaceLayers([...currentLayers, { ...nextLayer, slot: availableSlot }])
      return
    }

    const previousQueued = queuedLayerRef.current
    if (previousQueued) releaseLayerOwner(previousQueued)
    queuedLayerRef.current = nextLayer
    if (currentLayers !== layersRef.current) replaceLayers(currentLayers)
  }, [releaseLayerOwner, replaceLayers, scheduleSlotRelease])

  const createLayer = useCallback((
    currentTrack: Track,
    artwork: TrackArtwork,
    identity: string,
    resource: OwnedArtworkResource,
    fallbackSource?: string,
    transitionIntent: TrackSelectionVisualIntent | null = null,
    previewTokenId?: number,
  ): ArtworkVisualLayer => {
    layerIdRef.current += 1
    const releaseLayerLease = resource.retain()
    return {
      id: layerIdRef.current,
      identity,
      track: currentTrack,
      artwork: {
        ...artwork,
      },
      phase: 'incoming',
      resource,
      requestedArtwork: artwork,
      fallbackSource,
      transitionIntent: transitionIntent?.targetTrackId === currentTrack.id
        ? transitionIntent
        : null,
      previewTokenId,
      slot: null,
      releaseLayerLease,
    }
  }, [])

  const bindCachedPreview = useCallback((token: TrackCardPreviewToken, identity: string, paintedOnly = false, reversingLayerId?: number) => {
    const standby = layersRef.current.find((layer) => (
      ((layer.phase === 'exiting' && (!paintedOnly || layer.id === reversingLayerId))
        || (layer.phase === 'preview' && layer.previewTokenId === undefined))
      && layer.identity === identity
      && Boolean(layer.resource.view)
    ))
    if (!standby) return null
    const painted = paintedLayerIdsRef.current.has(standby.id)
    if (paintedOnly && !painted) return null
    if (standby.phase === 'exiting') exitCompletionsRef.current.delete(standby.id)
    const bound: ArtworkVisualLayer = {
      ...standby,
      track: token.track,
      artwork: token.artwork,
      requestedArtwork: token.artwork,
      phase: 'preview',
      transitionIntent: null,
      previewTokenId: token.id,
    }
    replaceLayers(layersRef.current.map((layer) => layer === standby ? bound : layer))
    if (painted) setPaintedPreviewTokenId(token.id)
    return bound
  }, [replaceLayers])

  const bindPaintedPreview = useCallback((token: TrackCardPreviewToken, reversingLayerId?: number) => {
    if (suspended || latestRequestRef.current.track?.id !== token.originTrackId) return null
    return bindCachedPreview(token, artworkResourceIdentity(token.track, token.artwork), true, reversingLayerId)
  }, [bindCachedPreview, suspended])

  useLayoutEffect(() => {
    if (suspended) return
    previewGenerationRef.current += 1
    const generation = previewGenerationRef.current
    previewControllerRef.current?.abort()
    previewControllerRef.current = null

    const standbyIdentities = new Set(([-1, 1] as const).flatMap((direction) => {
      const candidate = prefetchCandidates.find((entry) => entry.direction === direction)
      return candidate ? [artworkResourceIdentity(candidate.track, candidate.artwork)] : []
    }))
    const obsoleteBoundPreviews = layersRef.current.filter((layer) => (
      layer.phase === 'preview'
      && layer.previewTokenId !== undefined
      && layer.previewTokenId !== previewToken?.id
    ))
    if (obsoleteBoundPreviews.length) {
      const obsoleteIds = new Set(obsoleteBoundPreviews.map((layer) => layer.id))
      const nextLayers = layersRef.current.flatMap((layer): ArtworkVisualLayer[] => {
        if (!obsoleteIds.has(layer.id)) return [layer]
        if (standbyIdentities.has(layer.identity)) return [{ ...layer, previewTokenId: undefined }]
        releaseLayerOwner(layer)
        if (layer.slot !== null) scheduleSlotRelease(layer.slot)
        return []
      })
      replaceLayers(nextLayers)
    }
    if (!previewToken) return
    const existingBoundPreview = layersRef.current.find((layer) => layer.previewTokenId === previewToken.id)
    if (existingBoundPreview) {
      // Equivalent candidate publications do not invalidate pixels already
      // painted by this exact layer. An available source alone is not ready.
      setPaintedPreviewTokenId(existingBoundPreview.phase === 'preview'
        && paintedLayerIdsRef.current.has(existingBoundPreview.id)
        && Boolean(existingBoundPreview.resource.view) ? previewToken.id : null)
      return
    }
    setPaintedPreviewTokenId(null)

    const identity = artworkResourceIdentity(previewToken.track, previewToken.artwork)
    if (bindCachedPreview(previewToken, identity)) return
    const installPreview = (loaded: LoadedArtworkResource) => {
      if (
        generation !== previewGenerationRef.current
        || previewControllerRef.current?.signal.aborted
        || latestRequestRef.current.track?.id !== previewToken.originTrackId
      ) {
        releaseIfNotRegistered(identity, loaded.resource)
        return
      }
      const standby = layersRef.current.find((layer) => (
        (layer.phase === 'exiting'
          || (layer.phase === 'preview' && layer.previewTokenId === undefined))
        && layer.identity === identity
        && Boolean(layer.resource.view)
      ))
      if (standby) {
        replaceLayers(layersRef.current.map((layer) => layer.id === standby.id
          ? {
              ...layer,
              phase: 'preview',
              transitionIntent: null,
              previewTokenId: previewToken.id,
            }
          : layer))
        if (paintedLayerIdsRef.current.has(standby.id)) {
          setPaintedPreviewTokenId(previewToken.id)
        }
        if (standby.resource !== loaded.resource) loaded.resource.releaseCache()
        return
      }
      if (loaded.resource.view) registrySet(identity, loaded)
      const currentLayers = layersRef.current
      const availableSlot = ([0, 1, 2] as const).find(
        (slot) => !currentLayers.some((layer) => layer.slot === slot),
      )
      const replaceableStandby = availableSlot === undefined
        ? currentLayers.find((layer) => layer.phase === 'preview' && layer.previewTokenId === undefined)
        : undefined
      const targetSlot = availableSlot ?? replaceableStandby?.slot
      if (targetSlot === undefined || targetSlot === null) {
        releaseIfNotRegistered(identity, loaded.resource)
        return
      }
      const layer = createLayer(
        previewToken.track,
        previewToken.artwork,
        identity,
        loaded.resource,
        loaded.fallbackSource,
        null,
        previewToken.id,
      )
      const nextPreview = { ...layer, phase: 'preview' as const, slot: targetSlot }
      if (replaceableStandby) {
        replaceLayers(currentLayers.map((candidate) => (
          candidate.id === replaceableStandby.id ? nextPreview : candidate
        )))
        releaseLayerOwner(replaceableStandby)
      } else {
        replaceLayers([...currentLayers, nextPreview])
      }
    }

    const rawCached = registryGet(identity)
    const cached = rawCached && isResourceEdgeSufficient(rawCached.resource, effectiveCoverMaxEdge)
      ? rawCached
      : undefined
    if (cached) {
      installPreview(cached)
      return
    }
    const controller = new AbortController()
    previewControllerRef.current = controller
    const loadOrPromotePrepared = async () => {
      const newlyPrepared = preparedArtworkRef.current
      let loaded = newlyPrepared?.identity === identity && !newlyPrepared.controller.signal.aborted
        ? await newlyPrepared.promise
        : null
      if (
        !loaded
        && generation === previewGenerationRef.current
        && !controller.signal.aborted
        && latestRequestRef.current.track?.id === previewToken.originTrackId
      ) {
        loaded = await loadArtworkResource(previewToken.artwork, controller, 'foreground')
      }
      if (!loaded) {
        return
      }
      if (!controller.signal.aborted) installPreview(loaded)
    }
    const startPreviewLoad = () => {
      void loadOrPromotePrepared().finally(() => {
        if (previewControllerRef.current === controller) previewControllerRef.current = null
      })
    }
    // A prime and preview token commonly land in the same React commit. Let the
    // standby effect publish its single shared promise before deciding whether
    // a foreground decode is actually needed.
    if (standbyCandidate && artworkResourceIdentity(standbyCandidate.track, standbyCandidate.artwork) === identity) {
      queueMicrotask(startPreviewLoad)
    } else {
      startPreviewLoad()
    }
  }, [
    bindCachedPreview,
    createLayer,
    effectiveCoverMaxEdge,
    loadArtworkResource,
    prefetchCandidates,
    previewToken,
    registryGet,
    registrySet,
    releaseIfNotRegistered,
    releaseLayerOwner,
    replaceLayers,
    scheduleSlotRelease,
    standbyCandidate,
    suspended,
  ])

  const promoteTransition = useCallback((incoming: ArtworkVisualLayer) => {
    replaceLayers(layersRef.current.map((layer): ArtworkVisualLayer => {
      if (layer.id === incoming.id) return { ...incoming, phase: 'active' }
      if (layer.phase === 'active') return { ...layer, phase: 'exiting', transitionIntent: incoming.transitionIntent }
      return layer
    }))
  }, [replaceLayers])

  // Join the selection update only for the exact canvas already displayed
  // by this gesture. Other sources still go through normal request handling.
  const commitPaintedPreview = useCallback((intent: TrackSelectionVisualIntent) => {
    if (suspended || intent.previewTokenId == null) return false
    const preview = layersRef.current.find(layer => layer.phase === 'preview'
      && layer.previewTokenId === intent.previewTokenId && layer.track.id === intent.targetTrackId)
    if (!preview?.resource.view || !paintedLayerIdsRef.current.has(preview.id)) return false
    previewControllerRef.current?.abort()
    previewControllerRef.current = null
    promoteTransition({ ...preview, transitionIntent: intent })
    return true
  }, [promoteTransition, suspended])

  const markReady = useCallback((layerId: number) => {
    if (isPlayerDragDiagnosticsRecording()) recordPlayerDragDiagnostic('artwork.paint.ready', { layerId })
    const currentLayers = layersRef.current
    const preview = currentLayers.find((layer) => layer.id === layerId && layer.phase === 'preview')
    if (preview?.resource.view) {
      paintedLayerIdsRef.current.add(preview.id)
      if (preview.previewTokenId !== null && preview.previewTokenId !== undefined) {
        setPaintedPreviewTokenId(preview.previewTokenId)
      }
      return
    }
    const incoming = currentLayers.find((layer) => layer.id === layerId && layer.phase === 'incoming')
    if (!incoming) return
    if (incoming.resource.view) paintedLayerIdsRef.current.add(incoming.id)

    if (!incoming.transitionIntent) {
      previewGenerationRef.current += 1
      previewControllerRef.current?.abort()
      previewControllerRef.current = null
      const queued = queuedLayerRef.current
      if (queued) {
        queuedLayerRef.current = null
        releaseLayerOwner(queued)
      }
      const retainedStandbys = currentLayers.filter((layer) => (
        layer.phase === 'preview' && layer.previewTokenId === undefined
      ))
      for (const layer of currentLayers) {
        if (layer.id !== incoming.id && !retainedStandbys.includes(layer)) releaseLayerOwner(layer)
      }
      exitCompletionsRef.current.clear()
      clearingSlotsRef.current.clear()
      replaceLayers([{ ...incoming, phase: 'active', previewTokenId: undefined }, ...retainedStandbys])
      return
    }

    promoteTransition(incoming)
  }, [promoteTransition, releaseLayerOwner, replaceLayers])

  const markLoadError = useCallback((layerId: number) => {
    if (isPlayerDragDiagnosticsRecording()) recordPlayerDragDiagnostic('artwork.paint.failed', { layerId })
    const failedPreview = layersRef.current.find(
      (layer) => layer.id === layerId && layer.phase === 'preview' && layer.previewTokenId !== undefined,
    )
    if (failedPreview) {
      registryDelete(failedPreview.identity, failedPreview.resource)
      const replacement = createLayer(
        failedPreview.track, failedPreview.requestedArtwork, failedPreview.identity,
        createOwnedArtworkResource(), undefined, null, failedPreview.previewTokenId,
      )
      replaceLayers(layersRef.current.map((layer) => layer.id === layerId
        ? { ...replacement, phase: 'preview', slot: failedPreview.slot } : layer))
      releaseLayerOwner(failedPreview)
      return
    }
    const failedLayer = layersRef.current.find(
      (layer) => layer.id === layerId && layer.phase === 'incoming',
    )
    if (!failedLayer) return

    registryDelete(failedLayer.identity, failedLayer.resource)
    releaseLayerOwner(failedLayer)
    replaceLayers(layersRef.current.filter((layer) => layer.id !== layerId))
    if (failedLayer.slot !== null) scheduleSlotRelease(failedLayer.slot)
    generationRef.current += 1
    const generation = generationRef.current
    requestControllerRef.current?.abort()
    const controller = new AbortController()
    requestControllerRef.current = controller

    const isCurrent = () => {
      const latest = latestRequestRef.current
      const latestIdentity = latest.track && latest.requestedArtwork
        ? artworkResourceIdentity(latest.track, latest.requestedArtwork)
        : null
      return !controller.signal.aborted
        && generation === generationRef.current
        && latestIdentity === failedLayer.identity
    }

    const installFallback = (resource: OwnedArtworkResource) => {
      if (!isCurrent()) {
        resource.releaseCache()
        return
      }
      if (resource.view) registrySet(failedLayer.identity, { resource })
      enqueueOrInstall(createLayer(
        failedLayer.track,
        failedLayer.requestedArtwork,
        failedLayer.identity,
        resource,
        undefined,
        failedLayer.transitionIntent,
      ))
    }

    if (!failedLayer.fallbackSource) {
      installFallback(createOwnedArtworkResource())
      return
    }

    const pool = getCanvasPool()
    void pool.acquire(controller.signal, effectiveCoverMaxEdge, 'foreground').then(async (lease) => {
      if (!lease) return
      if (!isCurrent() || !lease.isActive()) {
        lease.release()
        return
      }
      try {
        const contentRect = await writeImageToCanvas(
          failedLayer.fallbackSource!,
          lease,
          effectiveCoverMaxEdge,
          controller.signal,
          () => isCurrent() && lease.isActive(),
        )
        if (!contentRect || !isCurrent() || !lease.isActive()) {
          lease.release()
          return
        }
        installFallback(commitCanvasLease(lease, contentRect, effectiveCoverMaxEdge))
      } catch {
        lease.release()
        if (isCurrent()) installFallback(createOwnedArtworkResource())
      }
    })
  }, [commitCanvasLease, createLayer, effectiveCoverMaxEdge, enqueueOrInstall, getCanvasPool, registryDelete, registrySet, releaseLayerOwner, replaceLayers, scheduleSlotRelease])

  const markExitComplete = useCallback((layerId: number, consumer: ArtworkLayerConsumer) => {
    const layer = layersRef.current.find((candidate) => candidate.id === layerId)
    if (!layer || layer.phase !== 'exiting') return

    const completedConsumers = exitCompletionsRef.current.get(layerId) ?? new Set<ArtworkLayerConsumer>()
    completedConsumers.add(consumer)
    exitCompletionsRef.current.set(layerId, completedConsumers)
    if (!completedConsumers.has('ambient') || !completedConsumers.has('cover')) return

    releaseLayerOwner(layer)
    const remainingLayers = layersRef.current.filter((candidate) => candidate.id !== layerId)
    replaceLayers(remainingLayers)
    if (layer.slot !== null) scheduleSlotRelease(layer.slot)
  }, [releaseLayerOwner, replaceLayers, scheduleSlotRelease])

  const requestTrackId = effectiveTrack?.id
  const requestArtworkId = effectiveArtwork?.id
  const requestTone = effectiveArtwork?.coverTone
  const requestFilePath = effectiveArtwork?.coverFilePath
  const requestPrimary = effectiveArtwork?.coverImage
  const requestFallback = effectiveArtwork?.coverImageFallback
  const requestIdentity = effectiveTrack && effectiveArtwork
    ? artworkResourceIdentity(effectiveTrack, effectiveArtwork)
    : null

  useEffect(() => {
    if (!effectiveTrack || !effectiveArtwork || !requestIdentity) return
    const currentLayers = layersRef.current
    let changed = false
    const nextLayers = currentLayers.map((layer): ArtworkVisualLayer => {
      if (layer.identity !== requestIdentity || (layer.track === effectiveTrack && layer.requestedArtwork === effectiveArtwork)) {
        return layer
      }
      changed = true
      return {
        ...layer,
        track: effectiveTrack,
        requestedArtwork: effectiveArtwork,
        artwork: {
          ...layer.artwork,
          id: effectiveArtwork.id,
          coverTone: effectiveArtwork.coverTone,
          resourceKey: effectiveArtwork.resourceKey,
        },
      }
    })
    if (changed) replaceLayers(nextLayers)
  }, [effectiveArtwork, effectiveTrack, replaceLayers, requestIdentity])

  useEffect(() => {
    if (suspended) return
    const currentTrackId = track?.id
    const prepared = preparedArtworkRef.current
    const candidateStillRelevant = Boolean(
      standbyCandidate
      && currentTrackId
      && (
        standbyCandidate.afterTrackId === currentTrackId
        || standbyCandidate.track.id === currentTrackId
      ),
    )
    if (!candidateStillRelevant || !standbyCandidate || !currentTrackId) {
      if (prepared && prepared.track.id !== currentTrackId) evictPreparedArtwork(prepared)
      return
    }

    const identity = artworkResourceIdentity(
      standbyCandidate.track,
      standbyCandidate.artwork,
    )
    if (prepared?.identity === identity) return
    if (prepared) {
      evictPreparedArtwork(prepared)
    }

    // Do not compete with the foreground decode or either half of an artwork transition.
    const stableActiveLayer = layersRef.current.length === 1
      && layersRef.current[0]?.phase === 'active'
      && layersRef.current[0].track.id === currentTrackId
      && queuedLayerRef.current === null
    if (
      !stableActiveLayer
      || standbyCandidate.afterTrackId !== currentTrackId
      || standbyCandidate.track.id === currentTrackId
    ) return

    // The adjacent warm lane may already own this cover. Keep its registry
    // resource shared with any preview layer instead of decoding a second lease.
    const standbyCached = registryGet(identity)
    if (standbyCached && isResourceEdgeSufficient(standbyCached.resource, effectiveCoverMaxEdge)) {
      if (isPlayerDragDiagnosticsRecording()) recordPlayerDragDiagnostic('artwork.prepared.cache-hit', { identity: playerDragDiagnosticId(identity) })
      return
    }

    const controller = new AbortController()
    const nextPrepared: PreparedArtwork = {
      identity,
      afterTrackId: standbyCandidate.afterTrackId,
      track: standbyCandidate.track,
      artwork: standbyCandidate.artwork,
      controller,
      promise: Promise.resolve(null),
      promoted: false,
    }
    nextPrepared.promise = loadArtworkResource(
      nextPrepared.artwork,
      controller,
      'prefetch',
    ).then((loaded) => {
      if (!loaded) {
        if (!controller.signal.aborted && preparedArtworkRef.current === nextPrepared) {
          preparedArtworkRef.current = null
          scheduleStablePrefetchRetry(identity)
        }
        return null
      }
      if (controller.signal.aborted) {
        loaded.resource.releaseCache()
        return null
      }
      prefetchRetryCountsRef.current.delete(identity)
      nextPrepared.resource = loaded.resource
      registrySet(identity, loaded)
      return loaded
    })
    preparedArtworkRef.current = nextPrepared
  }, [
    effectiveCoverMaxEdge,
    evictPreparedArtwork,
    layers,
    loadArtworkResource,
    prefetchRetryRevision,
    scheduleStablePrefetchRetry,
    standbyCandidate,
    registryGet,
    registrySet,
    track?.id,
    suspended,
  ])

  useEffect(() => {
    if (suspended) return
    const currentTrackId = track?.id
    const candidates = currentTrackId
      ? prefetchCandidates
        .filter((candidate) => candidate.afterTrackId === currentTrackId && candidate.track.id !== currentTrackId)
        .slice(0, 6)
      : []
    const standbyCandidates = ([-1, 1] as const).flatMap((direction) => {
      const candidate = candidates.find((entry) => entry.direction === direction)
      return candidate ? [candidate] : []
    })
    const standbyIdentities = new Set(standbyCandidates.map((candidate) => (
      artworkResourceIdentity(candidate.track, candidate.artwork)
    )))
    const desiredIdentities = new Set(candidates.map((candidate) => (
      artworkResourceIdentity(candidate.track, candidate.artwork)
    )))
    for (const identity of prefetchRetryCountsRef.current.keys()) {
      if (!desiredIdentities.has(identity)) prefetchRetryCountsRef.current.delete(identity)
    }

    const obsoleteStandbys = layersRef.current.filter((layer) => (
      layer.phase === 'preview'
      && layer.previewTokenId === undefined
      && !standbyIdentities.has(layer.identity)
    ))
    if (obsoleteStandbys.length) {
      const obsoleteIds = new Set(obsoleteStandbys.map((layer) => layer.id))
      for (const layer of obsoleteStandbys) {
        releaseLayerOwner(layer)
        if (layer.slot !== null) scheduleSlotRelease(layer.slot)
      }
      replaceLayers(layersRef.current.filter((layer) => !obsoleteIds.has(layer.id)))
    }

    const installStandby = (candidate: TrackArtworkPrefetchCandidate, loaded: LoadedArtworkResource) => {
      const identity = artworkResourceIdentity(candidate.track, candidate.artwork)
      if (!loaded.resource.view || queuedLayerRef.current) return
      const latest = latestRequestRef.current
      const nearest = latest.prefetchCandidates.find(entry => entry.afterTrackId === latest.track?.id
        && entry.direction === candidate.direction && entry.track.id !== latest.track?.id)
      if (!nearest || artworkResourceIdentity(nearest.track, nearest.artwork) !== identity) return
      if (layersRef.current.some((layer) => layer.identity === identity)) return
      // An exiting pair occupies two slots. Paint the next cover in the
      // spare slot during the settle, without displacing either live card.
      if (layersRef.current.some((layer) => layer.phase === 'incoming')) return
      const availableSlot = ([0, 1, 2] as const).find(
        (slot) => !clearingSlotsRef.current.has(slot) && !layersRef.current.some((layer) => layer.slot === slot),
      )
      if (availableSlot === undefined) {
        if (clearingSlotsRef.current.size) standbyWaitingForSlotRef.current = true
        return
      }
      const standby = createLayer(
        nearest.track,
        nearest.artwork,
        identity,
        loaded.resource,
        loaded.fallbackSource,
      )
      replaceLayers([...layersRef.current, { ...standby, phase: 'preview', slot: availableSlot }])
    }

    for (const [identity, controller] of adjacentWarmControllersRef.current) {
      if (desiredIdentities.has(identity)) continue
      controller.abort()
      adjacentWarmControllersRef.current.delete(identity)
    }

    for (const candidate of candidates) {
      const identity = artworkResourceIdentity(candidate.track, candidate.artwork)
      const cached = registryGet(identity)
      if (cached && isResourceEdgeSufficient(cached.resource, effectiveCoverMaxEdge)) {
        if (standbyIdentities.has(identity)) installStandby(candidate, cached)
        continue
      }
      const prepared = preparedArtworkRef.current
      if (prepared?.identity === identity) {
        if (standbyIdentities.has(identity)) {
          void prepared.promise.then((loaded) => {
            if (loaded && !prepared.controller.signal.aborted) installStandby(candidate, loaded)
          })
        }
        continue
      }
      if (
        adjacentWarmControllersRef.current.has(identity)
      ) continue
      const controller = new AbortController()
      adjacentWarmControllersRef.current.set(identity, controller)
      void loadArtworkResource(candidate.artwork, controller, 'prefetch')
        .then((loaded) => {
          // A distance-two request can become the immediate neighbour
          // while decoding. Check the current window, not the old origin.
          const latest = latestRequestRef.current
          const stillAdjacent = latest.prefetchCandidates.find((entry) => (
            entry.afterTrackId === latest.track?.id
            && artworkResourceIdentity(entry.track, entry.artwork) === identity
          ))
          if (!loaded) {
            if (!controller.signal.aborted && stillAdjacent) scheduleStablePrefetchRetry(identity)
            return
          }
          if (controller.signal.aborted || !stillAdjacent) {
            loaded.resource.releaseCache()
            return
          }
          prefetchRetryCountsRef.current.delete(identity)
          registrySet(identity, loaded)
          installStandby(stillAdjacent, loaded)
        })
        .finally(() => {
          if (adjacentWarmControllersRef.current.get(identity) === controller) {
            adjacentWarmControllersRef.current.delete(identity)
          }
        })
    }
  }, [
    createLayer,
    effectiveCoverMaxEdge,
    layers,
    loadArtworkResource,
    prefetchRetryRevision,
    prefetchCandidates,
    registryGet,
    registrySet,
    releaseLayerOwner,
    replaceLayers,
    scheduleSlotRelease,
    scheduleStablePrefetchRetry,
    track?.id,
    suspended,
  ])

  // When the request arrives separately from the gesture, preserve the
  // incoming phase until the next frame. A newer request or artwork change
  // can still invalidate the selection before it takes over the active slot.
  useLayoutEffect(() => {
    const tokenId = currentTransitionIntent?.previewTokenId
    if (suspended || tokenId == null) return
    const incoming = layers.find(layer => layer.phase === 'incoming'
      && layer.previewTokenId === tokenId && layer.identity === requestIdentity
      && layer.transitionIntent?.requestId === currentTransitionIntent?.requestId)
    if (!incoming || !paintedLayerIdsRef.current.has(incoming.id)) return
    const frame = requestAnimationFrame(() => markReady(incoming.id))
    return () => cancelAnimationFrame(frame)
  }, [currentTransitionIntent, layers, markReady, requestIdentity, suspended])

  useEffect(() => {
    if (suspended) return
    const latest = latestRequestRef.current
    const foregroundRequest = foregroundRequestRef.current
    if (foregroundRequest && foregroundRequest.identity !== requestIdentity) {
      foregroundRequestRef.current = null
      if (requestControllerRef.current === foregroundRequest.controller) {
        requestControllerRef.current = null
      }
      generationRef.current += 1
      foregroundRequest.controller.abort()
    }
    const promotedArtwork = promotedArtworkRef.current
    if (promotedArtwork && promotedArtwork.identity !== requestIdentity) {
      promotedArtworkRef.current = null
      promotedArtwork.controller.abort()
    }
    if (!requestTrackId) {
      requestControllerRef.current?.abort()
      foregroundRequestRef.current = null
      requestControllerRef.current = null
      evictPreparedArtwork()
      generationRef.current += 1
      const queued = queuedLayerRef.current
      if (queued) {
        queuedLayerRef.current = null
        releaseLayerOwner(queued)
      }
      for (const layer of layersRef.current) releaseLayerOwner(layer)
      clearRegistry()
      if (layersRef.current.length) replaceLayers([])
      return
    }
    if (
      !requestIdentity
      || !latest.track
      || !latest.requestedArtwork
      || latest.requestedArtwork.id !== latest.track.id
    ) return

    const identity = requestIdentity
    const matchingForegroundRequest = foregroundRequestRef.current
    if (
      matchingForegroundRequest?.identity === identity
      && !matchingForegroundRequest.controller.signal.aborted
    ) {
      return
    }
    if (promotedArtworkRef.current?.identity === identity) return
    const waitingForDetails = detailsPending && !matchingPrefetchCandidate
      && Boolean(requestFilePath || requestPrimary || requestFallback)
    const existingPreview = layersRef.current.find(
      (layer) => layer.phase === 'preview' && layer.identity === identity,
    )
    if (
      existingPreview
      && (!waitingForDetails || existingPreview.previewTokenId != null)
      && latest.transitionIntent?.previewTokenId === existingPreview.previewTokenId
    ) {
      previewControllerRef.current?.abort()
      previewControllerRef.current = null
      replaceLayers(layersRef.current.map((layer): ArtworkVisualLayer => (
        layer.id === existingPreview.id
          ? { ...layer, phase: 'incoming', transitionIntent: latest.transitionIntent }
          : layer
      )))
      return
    }
    if (waitingForDetails) return
    const existingIncoming = layersRef.current.find(
      (layer) => layer.phase === 'incoming' && layer.identity === identity,
    )
    const incomingIntent = existingIncoming?.transitionIntent
    const intent = latest.transitionIntent
    if (
      incomingIntent && intent
      && incomingIntent.requestId === intent.requestId
      && incomingIntent.sequence === intent.sequence
      && incomingIntent.targetTrackId === intent.targetTrackId
      && incomingIntent.direction === intent.direction
      && incomingIntent.source === intent.source
      && incomingIntent.previewTokenId === intent.previewTokenId
    ) {
      // Hydrated details/prefetch refreshes can arrive after preview promotion
      // but before its paint barrier. Keep the exact incoming layer and lease:
      // rebuilding it from the same cached resource would orphan the drag pair.
      registryGet(identity)
      return
    }
    const existingActive = layersRef.current.find(
      (layer) => layer.phase === 'active' && layer.identity === identity,
    )
    if (existingActive && isResourceEdgeSufficient(existingActive.resource, effectiveCoverMaxEdge)) {
      registryGet(identity)
      const obsoleteIncoming = layersRef.current.find((layer) => layer.phase === 'incoming')
      if (obsoleteIncoming) {
        releaseLayerOwner(obsoleteIncoming)
        replaceLayers(layersRef.current.filter((layer) => layer.id !== obsoleteIncoming.id))
        if (obsoleteIncoming.slot !== null) scheduleSlotRelease(obsoleteIncoming.slot)
      }
      const queued = queuedLayerRef.current
      if (queued) {
        queuedLayerRef.current = null
        releaseLayerOwner(queued)
      }
      return
    }

    const existingExiting = layersRef.current.find(
      (layer) => layer.phase === 'exiting' && layer.identity === identity,
    )
    if (existingExiting) {
      registryGet(identity)
      const discardedIncoming = layersRef.current.find((layer) => layer.phase === 'incoming')
      if (discardedIncoming) releaseLayerOwner(discardedIncoming)
      const queued = queuedLayerRef.current
      if (queued) {
        queuedLayerRef.current = null
        releaseLayerOwner(queued)
      }
      exitCompletionsRef.current.delete(existingExiting.id)
      const transitionIntent = latest.transitionIntent?.targetTrackId === existingExiting.track.id
        ? latest.transitionIntent
        : null
      replaceLayers(layersRef.current
        .filter((layer) => layer.phase !== 'incoming')
        .map((layer): ArtworkVisualLayer => {
          if (layer.id === existingExiting.id) return { ...layer, phase: 'active', transitionIntent }
          if (layer.phase === 'active') return { ...layer, phase: 'exiting', transitionIntent }
          return layer
        }))
      return
    }

    const existingQueued = queuedLayerRef.current
    if (existingQueued?.identity === identity) {
      registryGet(identity)
      return
    }

    const prepared = preparedArtworkRef.current
    if (prepared?.identity === identity) {
      preparedArtworkRef.current = null
      prepared.promoted = true
      promotedArtworkRef.current = prepared
      const promotionGeneration = generationRef.current
      const installPromoted = (loaded: LoadedArtworkResource) => {
        const current = latestRequestRef.current
        const currentIdentity = current.track && current.requestedArtwork
          ? artworkResourceIdentity(current.track, current.requestedArtwork)
          : null
        if (promotionGeneration !== generationRef.current || currentIdentity !== identity) return false
        registryGet(identity)
        enqueueOrInstall(createLayer(
          current.track!,
          current.requestedArtwork!,
          identity,
          loaded.resource,
          loaded.fallbackSource,
          current.transitionIntent,
        ))
        return true
      }
      void prepared.promise.then(async (loaded) => {
        if (loaded) {
          installPromoted(loaded)
          return
        }
        if (promotionGeneration !== generationRef.current) return
        const retryController = new AbortController()
        requestControllerRef.current = retryController
        foregroundRequestRef.current = { identity, controller: retryController }
        try {
          let retried: LoadedArtworkResource | null = null
          for (
            let attempt = 0;
            !retried
              && attempt < MAX_FOREGROUND_LOAD_ATTEMPTS
              && !retryController.signal.aborted
              && promotionGeneration === generationRef.current;
            attempt += 1
          ) {
            retried = await loadArtworkResource(
              prepared.artwork,
              retryController,
              'foreground',
            )
          }
          if (!retried) return
          registrySet(identity, retried)
          if (!installPromoted(retried)) registryDelete(identity, retried.resource)
        } finally {
          if (requestControllerRef.current === retryController) requestControllerRef.current = null
          if (foregroundRequestRef.current?.controller === retryController) {
            foregroundRequestRef.current = null
          }
        }
      }).finally(() => {
        if (promotedArtworkRef.current === prepared) promotedArtworkRef.current = null
      })
      return
    }

    const rawCached = registryGet(identity)
    const cached = rawCached && isResourceEdgeSufficient(rawCached.resource, effectiveCoverMaxEdge)
      ? rawCached
      : undefined
    if (cached) {
      enqueueOrInstall(createLayer(
        latest.track,
        latest.requestedArtwork,
        identity,
        cached.resource,
        cached.fallbackSource,
        latest.transitionIntent,
      ))
      return
    }

    // Foreground work has strict priority. An obsolete or newly-started future
    // candidate must not hold the final pool lease while this track is cold.
    if (prepared) evictPreparedArtwork(prepared)

    const obsoleteQueued = queuedLayerRef.current
    if (obsoleteQueued) {
      queuedLayerRef.current = null
      registryDelete(obsoleteQueued.identity, obsoleteQueued.resource)
      releaseLayerOwner(obsoleteQueued)
    }
    const obsoleteIncoming = layersRef.current.find((layer) => layer.phase === 'incoming')
    if (obsoleteIncoming) {
      registryDelete(obsoleteIncoming.identity, obsoleteIncoming.resource)
      releaseLayerOwner(obsoleteIncoming)
      replaceLayers(layersRef.current.filter((layer) => layer.id !== obsoleteIncoming.id))
      if (obsoleteIncoming.slot !== null) scheduleSlotRelease(obsoleteIncoming.slot)
    }

    generationRef.current += 1
    const generation = generationRef.current
    const controller = new AbortController()
    requestControllerRef.current = controller
    foregroundRequestRef.current = { identity, controller }
    const currentTrack = latest.track
    const currentArtwork = latest.requestedArtwork
    const isCurrent = () => !controller.signal.aborted && generation === generationRef.current
    const coldRequestStillCurrent = () => {
      const current = latestRequestRef.current
      const currentIdentity = current.track && current.requestedArtwork
        ? artworkResourceIdentity(current.track, current.requestedArtwork)
        : null
      return isCurrent()
        && currentIdentity === identity
        && latestArtworkDetailsReadyRef.current
    }

    const install = (loaded: LoadedArtworkResource) => {
      if (!isCurrent()) {
        loaded.resource.releaseCache()
        return
      }
      if (loaded.resource.view) registrySet(identity, loaded)
      const nextLayer = createLayer(
        currentTrack,
        currentArtwork,
        identity,
        loaded.resource,
        loaded.fallbackSource,
        latestRequestRef.current.transitionIntent,
      )
      enqueueOrInstall(nextLayer)
    }

    void (async () => {
      const isPlaceholder = !currentArtwork.coverFilePath
        && !currentArtwork.coverImage
        && !currentArtwork.coverImageFallback
      if (!isPlaceholder) {
        const selectedAt = performance.now()
        const rapidSelection = selectedAt - lastColdSelectionAtRef.current < COLD_ARTWORK_RAPID_SELECTION_DEBOUNCE_MS
        lastColdSelectionAtRef.current = selectedAt
        if (rapidSelection) {
          const isTrailingSelection = await waitForColdArtworkRapidSelection(controller.signal)
          if (!isTrailingSelection) return
        }
        if (!coldRequestStillCurrent()) return
      }
      for (let attempt = 0; attempt < MAX_FOREGROUND_LOAD_ATTEMPTS && isCurrent(); attempt += 1) {
        const loaded = await loadArtworkResource(currentArtwork, controller, 'foreground')
        if (loaded) {
          install(loaded)
          return
        }
      }
    })()
      .finally(() => {
        if (requestControllerRef.current === controller) requestControllerRef.current = null
        if (foregroundRequestRef.current?.controller === controller) {
          foregroundRequestRef.current = null
        }
      })
  }, [
    commitCanvasLease,
    effectiveCoverMaxEdge,
    createLayer,
    clearRegistry,
    currentTransitionIntent,
    detailsPending,
    enqueueOrInstall,
    evictPreparedArtwork,
    getCanvasPool,
    loadArtworkResource,
    matchingPrefetchCandidate,
    releaseLayerOwner,
    replaceLayers,
    registryGet,
    registryDelete,
    registrySet,
    requestArtworkId,
    requestFallback,
    requestFilePath,
    requestIdentity,
    requestPrimary,
    requestTone,
    requestTrackId,
    scheduleSlotRelease,
    suspended,
  ])

  useEffect(() => () => {
    generationRef.current += 1
    requestControllerRef.current?.abort()
    previewGenerationRef.current += 1
    previewControllerRef.current?.abort()
    foregroundRequestRef.current = null
    promotedArtworkRef.current?.controller.abort()
    promotedArtworkRef.current = null
    for (const controller of adjacentWarmControllersRef.current.values()) controller.abort()
    adjacentWarmControllersRef.current.clear()
    evictPreparedArtwork()
    if (slotFlushFrameRef.current !== null) cancelAnimationFrame(slotFlushFrameRef.current)
    for (const layer of layersRef.current) layer.releaseLayerLease()
    layersRef.current = []
    const queued = queuedLayerRef.current
    if (queued) queued.releaseLayerLease()
    queuedLayerRef.current = null
    exitCompletionsRef.current.clear()
    clearingSlotsRef.current.clear()
    clearRegistry()
    canvasPoolRef.current?.dispose()
    canvasPoolRef.current = null
  }, [clearRegistry, evictPreparedArtwork])

  const slots = useMemo<readonly [ArtworkVisualLayer | null, ArtworkVisualLayer | null, ArtworkVisualLayer | null]>(() => [
    layers.find((layer) => layer.slot === 0) ?? null,
    layers.find((layer) => layer.slot === 1) ?? null,
    layers.find((layer) => layer.slot === 2) ?? null,
  ], [layers])
  const currentArtworkReady = !effectiveTrack
    || (!effectiveArtwork && !detailsPending)
    || Boolean(
      requestIdentity
      && layers.some((layer) => layer.identity === requestIdentity && layer.phase === 'active')
      && !layers.some((layer) => layer.identity === requestIdentity && layer.phase === 'incoming'),
    )
  const previewArtworkReady = previewToken !== null
    && paintedPreviewTokenId === previewToken.id
    && layers.some((layer) => (
      layer.phase === 'preview'
      && layer.previewTokenId === previewToken.id
      && Boolean(layer.resource.view)
    ))
  const previewArtworkEmpty = previewToken !== null && layers.some((layer) => (
    layer.phase === 'preview'
    && layer.previewTokenId === previewToken.id
    && !layer.resource.view
  ))
  return {
    slots,
    commitPaintedPreview,
    bindPaintedPreview,
    currentArtworkReady,
    previewArtworkReady,
    previewArtworkEmpty,
    markReady,
    markLoadError,
    markExitComplete,
  }
}
