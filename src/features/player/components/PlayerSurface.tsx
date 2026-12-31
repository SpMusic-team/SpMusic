import { useSystemMedia } from '../hooks/useSystemMedia'
import { usePlaylistMemoryTarget } from '../hooks/usePlaylistMemoryTarget'
import { activeBackgroundMode, backgroundPreferences } from '../model/backgroundPreferences'
import { computeZoneContrast, sampleCoverZoneRgb } from '../model/ambientContrast'
import { useArtPreferences, useDisplayedArt } from '../hooks/useDisplayedArt'
import { Equalizer } from './Equalizer'
import { ArtworkPicker } from './ArtworkPicker'
import { Choices } from '../hooks/artChoices'
import { useRecentSettings } from './useRecentSettings'
import { SongRatingContext } from '../hooks/useSongRating'
import { BookmarksPanel } from './BookmarksPanel'
import type { PlayerMoreActions } from '@/features/player/model/playerUiViewModel'
import { PlayerSettings, PlayerSettingsMenu, type SettingsActions } from './PlayerSettings'
import { SearchPanel } from './SearchPanel'
import { PlayerDragDiagnosticsPanel } from './PlayerDragDiagnosticsPanel'
import { isPlayerDragDiagnosticsRecording, playerDragDiagnosticId, playerDragDiagnosticInteractionFacts, recordPlayerDragDiagnostic, registerPlayerDragDiagnosticSnapshot } from '@/features/player/diagnostics/playerDragDiagnostics'
import { LibrarySearchContext } from '../hooks/useLibrarySearch'
import { gesture as gestureAction, holdDelay, verticalGesture } from '../model/playerGestures'
import { AlbumLibraryPanel } from '@/features/player/components/AlbumLibraryPanel'
import { FolderHierarchyPanel } from '@/features/player/components/FolderHierarchyPanel'
import { FolderSelectionDialog } from '@/features/player/components/FolderSelectionDialog'
import '@/features/player/styles/player.css'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject, type TransitionEvent } from 'react'
import { flushSync } from 'react-dom'
import { AnimatePresence, LayoutGroup, animate, motion, useMotionValue, useReducedMotion, type Easing, type MotionValue } from 'motion/react'
import { TooltipProvider } from '@/components/ui/tooltip'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { useAppearance, useAppearanceMotion, useSystemIcons } from '@/features/appearance/hooks/useAppearance'
import { CoverPanel } from '@/features/player/components/CoverPanel'
import { ControlDock, ExternalPlaybackModeControls, type VisualizationMode } from '@/features/player/components/ControlDock'
import { EqualizerSpectrum, VisualizationLayer } from './VisualizationLayer'
import { useLibraryPreferences } from '../hooks/useLibraryPreferences'
import { useScreenWakeLock, useVisualizationOptions } from './visualizationOptions'
import { readVisualization } from './spectrum'
import { EmptyPlayerState } from '@/features/player/components/EmptyPlayerState'
import { useDesktopLyrics } from '@/features/player/hooks/useDesktopLyrics'
import { LyricsPanel } from '@/features/player/components/LyricsPanel'
import { PlaybackInfoButton } from '@/features/player/components/PlaybackInfoButton'
import { MediaLibraryPanel } from '@/features/player/components/MediaLibraryPanel'
import { PlaylistLibraryPanel } from '@/features/player/components/PlaylistLibraryPanel'
import { PlaylistLibrarySidebar } from '@/features/player/components/PlaylistLibrarySidebar'
import type { MediaLibraryCategoryId } from '@/features/player/model/mediaLibraryCategories'
import { compareByQuickIndex } from '@/features/player/model/quickIndex'
import { createAllSongsCoverStore, disposeAllSongsCoverStore, useAllSongsWindow } from '@/features/player/hooks/useAllSongsWindow'
import { LibraryChromeTransitionContext, useLibraryChromeTransition } from '@/features/player/hooks/useLibraryChromeTransition'
import { LibraryDockContext, type LibraryDockBinding } from '@/features/player/hooks/useLibraryDockBinding'
import { PlaylistPlaybackDock } from '@/features/player/components/PlaylistPlaybackDock'
import { PlaylistPanel } from '@/features/player/components/PlaylistPanel'
import { QueuePanel } from '@/features/player/components/QueuePanel'
import { ResponsivePlayerLayout } from '@/features/player/components/ResponsivePlayerLayout'
import { TrackMeta } from '@/features/player/components/TrackMeta'
import { readRatingMode, persistRatingMode, feedbackFromRating, type RatingMode } from '../model/trackRating'
import type { TrackRating } from '../model/playerTypes'
import { WindowBar, type WindowLayoutState } from '@/features/player/components/WindowBar'
import type { DesktopSettings } from './DesktopPreference'
import { persistStartupPage, readStartupPage } from '../model/startupPageStorage'
import {
  persistPlayerSettingsPreferences,
  readPlayerSettingsPreferences,
  volumeStepToPercent,
  type PlayerSettingsPreferences,
} from '../model/playerSettingsPreferences'
import { ArtworkCanvas } from '@/features/player/components/ArtworkCanvas'
import { appCopy } from '@/features/player/model/playerCopy'
import { readPlaylistControllerMode, persistPlaylistControllerMode, type PlaylistControllerMode } from '@/features/player/model/playlistControllerMode'
import { isShortcutCaptureSuspended } from '@/features/shortcuts/services/globalShortcutCommands'
import type { TrackArtwork, TrackArtworkPrefetchCandidate, TrackFeedback } from '@/features/player/model/playerTypes'
import {
  useArtworkResourceConsumer,
  useArtworkVisualResource,
  type ArtworkVisualLayer,
} from '@/features/player/hooks/useArtworkVisualResource'
import type { PlayerPlaybackViewModel, PlayerUiViewModel, TrackCardPreviewToken } from '@/features/player/model/playerUiViewModel'

const EMPTY_ARTWORK_PREFETCH: readonly TrackArtworkPrefetchCandidate[] = []
import { getTrackCardOpacity, getTrackCardPose, trackCardTransform, type TrackCardPose, type TrackCardRole } from '@/features/player/model/trackCardTransition'
import { createTrackCardMotionTail, createTrackCardOvershootReturn } from '@/features/player/model/trackCardMotionTail'
import {
  TRACK_CARD_MAX_VIEWPORT_POSITION,
  TRACK_CARD_TRAVEL_WIDTH,
  shouldCommitTrackCardSwipe,
  integrateTrackCardPointer,
  joinedTrackCardProgress,
  reverseTrackCardProgress,
  recordTrackCardVelocity,
  trackCardReleaseTimeScale,
  type TrackCardPointerSample,
  trackCardDirection,
  type TrackCardInteractionPhase,
} from '@/features/player/model/trackCardGesture'
import { selectPlayerViewTransitionOwnerIds } from '@/features/player/model/playerViewTransition'
import {
  commitHeroLease,
  decideHeroLease,
  heroLeaseMatchesDisplay,
  heroLeaseNeedsCopy,
  isSameHeroLease,
  isStaleHeroPublication,
  type HeroDisplayLease,
  type HeroLeasePublication,
} from '@/features/player/components/playlistHeroDisplayLease'
import { heroPlaylistArtworkKey, isHeroArtworkKey } from '@/features/player/model/playlistArtworkStore'
import {
  COVER_IMAGE_ERROR_EVENT,
  coverImageEventDetail,
  isCurrentCoverReport,
  releasePlaylistCoverUrl,
} from '@/features/player/model/playlistCoverReadiness'
import type { PlaylistCoverImage } from '@/features/player/model/playerUiViewModel'

// A fully hydrated track without artwork uses the existing cover fallback. It can own
// a drag pair without a canvas; pending or failed image requests cannot.
function isResolvedEmptyPreview(token: TrackCardPreviewToken, layer: ArtworkVisualLayer | null | undefined) {
  return Boolean(layer
    && layer.track.id === token.targetTrackId
    && layer.track.stream?.url === token.track.stream?.url
    && layer.previewTokenId === token.id
    && !layer.resource.view
    && !token.artwork.coverFilePath && !token.artwork.coverImage && !token.artwork.coverImageFallback
    && !layer.requestedArtwork.coverFilePath && !layer.requestedArtwork.coverImage && !layer.requestedArtwork.coverImageFallback)
}

export type PlayerSurfaceDevAudioTools = {
  isOpen: boolean
  onOpenChange: (isOpen: boolean) => void
  content: ReactNode
}

export type PlayerSurfaceProps = {
  viewModel: PlayerUiViewModel
  memoryTargetVisible?: boolean
  preloadAllSongs?: boolean
  onPlaylistNavigationSettled?: () => void
  startupReady?: boolean
  startupError?: boolean
  devAudioTools?: PlayerSurfaceDevAudioTools
  librarySettings?: DesktopSettings['librarySettings']
}

type PlaylistWindowReport = NonNullable<ComponentProps<typeof PlaylistPanel>['onVisibleTrackIdsChange']>
type PlaylistWindowOwners = { active: symbol | null; closing: symbol | null }

/**
 * The hero display hold: the last hero image an owner published, kept available
 * so the display layer can bridge an owner handover (plan §3).
 *
 * `PlayerShell.tsx:843` swaps **both** the artwork owner and the demand callback
 * when `isBrowsingActive` flips on a track click. The incoming owner starts with an
 * empty hero slot, so the panel's `hero ?? row` fallback would drop the hero to the
 * first row's 256px preview until that owner publishes its own high tier. The hold
 * is what keeps the sharp image on screen across that window.
 *
 * It lives here, deliberately **outside** `PlaylistPanel` and outside its
 * `key={playlist.deleteScope ?? …}`: that key does change on the
 * `pageOrigin.kind !== 'playlist'` paths, and component state would be dropped with
 * it. Holding it above the remount key removes that whole class of "remount loses
 * the image" risk without touching any existing `deleteScope` consumer.
 *
 * It holds one hero. The same detail can resume it after Now Playing closes.
 * A key or revision change drops it, and the hold privately copies revocable
 * blob URLs so the former artwork owner's cleanup cannot invalidate it.
 */
function useHeroDisplayHold(
  route: 'detail' | 'player' | 'library',
  currentHeroKey: string | undefined,
  displayRevision: number | undefined,
) {
  const holdRef = useRef<HeroDisplayLease | undefined>(undefined)
  const lastPublicationRef = useRef<HeroDisplayLease | undefined>(undefined)
  const [hold, setHold] = useState<HeroDisplayLease | undefined>(undefined)
  const [resuming, setResuming] = useState(false)
  const [previousRoute, setPreviousRoute] = useState(route)
  if (previousRoute !== route) {
    setPreviousRoute(route)
    if (route === 'player') setResuming(previousRoute === 'detail')
    else if (route === 'library') setResuming(false)
  }
  // URLs this hold owns privately, so a releasing owner cannot invalidate them.
  // At most one is ever live: a new copy replaces the old one immediately below.
  const copyRef = useRef<string | undefined>(undefined)
  const pendingCopyRef = useRef<HeroDisplayLease | undefined>(undefined)
  const clear = useCallback(() => {
    holdRef.current = undefined
    pendingCopyRef.current = undefined
    releasePlaylistCoverUrl(copyRef.current)
    copyRef.current = undefined
    setHold(undefined)
    setResuming(false)
  }, [])
  /**
   * Remember a publication the current owner just made.
   *
   * An empty publication can bridge only a change of owner for the same key.
   */
  const record = useCallback((publication: HeroLeasePublication | undefined, owner: unknown, heroKey: string | undefined) => {
    if (route !== 'detail' || (heroKey && heroKey !== currentHeroKey)) return
    if (!publication) {
      const previous = holdRef.current
      if (previous && (!heroLeaseMatchesDisplay(previous, heroKey, displayRevision)
        || (!resuming && previous.owner === owner))) clear()
      return
    }
    setResuming(false)
    const next = commitHeroLease(decideHeroLease({
      lease: undefined, publication: { ...publication, displayRevision }, currentHeroKey: publication.heroKey,
    }))
    if (!next) return
    if (isStaleHeroPublication(lastPublicationRef.current, next)) {
      // A source rescan reaches the panel before the owner clears its old
      // snapshot. Keep remembering its original revision even after clearing.
      if (holdRef.current) clear()
      return
    }
    lastPublicationRef.current = next
    if (isSameHeroLease(holdRef.current, next)) return
    holdRef.current = next
    pendingCopyRef.current = undefined
    releasePlaylistCoverUrl(copyRef.current)
    copyRef.current = undefined
    // A `blob:` image belongs to the owner that published it and is revoked when
    // that owner releases it — measured: two frames of the held hero loading from a
    // revoked URL during a handover. Take a private copy so the hold cannot outlive
    // the bitmap it points at. Asset URLs need none (`heroLeaseNeedsCopy`).
    if (heroLeaseNeedsCopy(next.image)) {
      setHold(undefined)
      pendingCopyRef.current = next
      void snapshotHeroLeaseImage(next.image).then((copied) => {
        if (!copied || pendingCopyRef.current !== next) {
          // Superseded (or the source was unreadable): nothing owns this copy.
          releasePlaylistCoverUrl(copied?.src)
          return
        }
        pendingCopyRef.current = undefined
        copyRef.current = copied.src
        setHold({ ...next, image: copied })
      })
    } else {
      setHold(next)
    }
  }, [clear, currentHeroKey, displayRevision, resuming, route])
  useLayoutEffect(() => {
    const previous = holdRef.current
    if (!previous) return
    if (route === 'library' || !heroLeaseMatchesDisplay(previous, currentHeroKey, displayRevision)) {
      clear()
    }
  }, [clear, currentHeroKey, displayRevision, route])
  const invalidate = useCallback((publication: HeroDisplayLease) => {
    const previous = holdRef.current
    if (isSameHeroLease(previous, { ...publication, displayRevision }) || isSameHeroLease(pendingCopyRef.current, { ...publication, displayRevision })
      || (previous?.owner === publication.owner && previous?.identity === publication.identity
        && copyRef.current === publication.image.src)) clear()
  }, [clear, displayRevision])
  useLayoutEffect(() => {
    const handleError = (event: Event) => {
      const held = holdRef.current
      const presentation = held?.presentation
      const report = coverImageEventDetail(event)
      if (!held || !presentation || !report?.token) return
      if (isCurrentCoverReport({
        presentation,
        identity: held.identity,
        sessionGeneration: presentation.token.sessionGeneration,
      }, { token: report.token, actualUrl: report.actualUrl, outcome: 'failed' })) clear()
    }
    window.addEventListener(COVER_IMAGE_ERROR_EVENT, handleError)
    return () => window.removeEventListener(COVER_IMAGE_ERROR_EVENT, handleError)
  }, [clear])
  // The copy belongs to the hold, so the hold is what releases it.
  useLayoutEffect(() => () => {
    holdRef.current = undefined
    lastPublicationRef.current = undefined
    pendingCopyRef.current = undefined
    releasePlaylistCoverUrl(copyRef.current)
    copyRef.current = undefined
  }, [])
  return { hold, record, resuming, invalidate }
}

/**
 * Take a private copy of a cover image, so its URL outlives the owner that made it.
 *
 * Only used for `blob:` images (see `heroLeaseNeedsCopy`). The copy is re-encoded
 * into a fresh object URL this hold owns, which means it is also this hold's job to
 * release it — `useHeroDisplayHold` does that on replacement and unmount.
 *
 * Returns `undefined` when the source cannot be read.
 */
async function snapshotHeroLeaseImage(
  image: PlaylistCoverImage,
): Promise<PlaylistCoverImage | undefined> {
  try {
    const response = await fetch(image.src)
    if (!response.ok) return undefined
    const blob = await response.blob()
    if (!blob.size) return undefined
    return {
      src: URL.createObjectURL(blob),
      width: image.width,
      height: image.height,
      encodedBytes: blob.size,
    }
  } catch {
    return undefined
  }
}

function OwnedPlaylistPanel({
  ownerStateRef,
  onVisibleTrackIdsChange,
  ...props
}: ComponentProps<typeof PlaylistPanel> & { ownerStateRef: RefObject<PlaylistWindowOwners> }) {
  const [owner] = useState(() => Symbol('playlist-panel'))
  const reportRef = useRef(onVisibleTrackIdsChange)
  useLayoutEffect(() => { reportRef.current = onVisibleTrackIdsChange }, [onVisibleTrackIdsChange])

  useLayoutEffect(() => {
    const owners = ownerStateRef.current
    owners.active = owner
    owners.closing = null
    return () => {
      if (owners.active === owner) {
        owners.active = null
        owners.closing = owner
      }
    }
  }, [owner, ownerStateRef])

  const reportWindow = useCallback<PlaylistWindowReport>((trackIds, keepPersistentArtwork, showArtwork, demand) => {
    const state = ownerStateRef.current
    if (state.active === owner) {
      reportRef.current?.(trackIds, keepPersistentArtwork, showArtwork, demand)
      return
    }
    // An exiting panel may clear the window once only when no successor owns it.
    const finalClear = trackIds.length === 0 && keepPersistentArtwork === true && showArtwork === true
      && demand?.visibleIds.length === 0 && demand.prefetchIds.length === 0 && demand.heldIds.length === 0
    if (state.closing === owner && finalClear) {
      state.closing = null
      reportRef.current?.(trackIds, keepPersistentArtwork, showArtwork, demand)
    }
  }, [owner, ownerStateRef])

  return <PlaylistPanel {...props} onVisibleTrackIdsChange={onVisibleTrackIdsChange ? reportWindow : undefined} />
}

type PlaybackVisualState = 'playing' | 'paused'

type PlaybackTransitionRequest = {
  requestId: number
  target: PlaybackVisualState
  trackId: string
  durationMs: number
  visualComplete: boolean
}

type PlaybackTransitionStyle = CSSProperties & {
  '--player-playback-transition-duration': string
  '--player-control-transition-duration': string
}

const PLAYBACK_VISUAL_TRANSITION_MS = 500
const PLAYBACK_CONTROL_TRANSITION_MS = 250
let lastPlaybackTransitionRequestId = 0

function nextPlaybackTransitionRequestId(): number {
  const candidate = Math.max(lastPlaybackTransitionRequestId + 1, Date.now() * 1000)
  lastPlaybackTransitionRequestId = Number.isSafeInteger(candidate) ? candidate : lastPlaybackTransitionRequestId + 1
  return lastPlaybackTransitionRequestId
}

type AmbientArtworkProps = {
  layer: ArtworkVisualLayer | null
  role: TrackCardRole | null
  progress: MotionValue<number>
  maxBackingEdge: number
  outgoingHandoffOpacity?: number
  outgoingReturnToCenter?: boolean
}

const AmbientArtwork = memo(function AmbientArtwork({ layer, role, progress, maxBackingEdge, outgoingHandoffOpacity, outgoingReturnToCenter }: AmbientArtworkProps) {
  useArtworkResourceConsumer(layer?.resource)
  const opacity = useMotionValue(!role && layer?.phase === 'active' ? 1 : 0)
  useLayoutEffect(() => {
    const update = (value: number) => {
      const regular = role === 'outgoing'
        ? outgoingReturnToCenter ? 1 : 1 - Math.abs(value)
        : role === 'incoming' ? Math.max(0, value) : layer?.phase === 'active' ? 1 : 0
      const next = role === 'outgoing' && outgoingHandoffOpacity !== undefined
        ? outgoingHandoffOpacity + (regular - outgoingHandoffOpacity) * value
        : regular
      if (next !== opacity.get()) opacity.set(next)
    }
    update(progress.get())
    return progress.on('change', update)
  }, [layer?.phase, opacity, outgoingHandoffOpacity, outgoingReturnToCenter, progress, role])
  return (
    <motion.div
      className="ambient-cover"
      data-has-image={Boolean(layer?.resource.view)}
      style={layer ? { opacity } : { display: 'none' }}
      aria-hidden="true"
    >
      <ArtworkCanvas
        className="ambient-cover-image"
        standby={layer?.phase === 'preview'}
        source={layer?.resource.view}
        hidden
        retainWhenEmpty
        maxBackingEdge={maxBackingEdge}
      />
    </motion.div>
  )
})

const PanelBackground = memo(function PanelBackground({ resource }: {
  resource?: ArtworkVisualLayer['resource']
}) {
  useArtworkResourceConsumer(resource)
  return <div aria-hidden="true" className="list-background">
    <div className="panel-background-art">
      {resource?.view && <ArtworkCanvas source={resource.view} className="panel-background-image" hidden maxBackingEdge={512} />}
    </div>
  </div>
})

type ArtworkReadinessProbeProps = {
  layer: ArtworkVisualLayer | null
  onReady: (layerId: number) => void
  onLoadError: (layerId: number) => void
}

const ArtworkReadinessProbe = memo(function ArtworkReadinessProbe({
  layer,
  onReady,
  onLoadError,
}: ArtworkReadinessProbeProps) {
  useArtworkResourceConsumer(layer?.resource)

  useEffect(() => {
    if (layer?.phase === 'incoming' && !layer.resource.view) onReady(layer.id)
  }, [layer, onReady])

  if (!layer || layer.phase !== 'incoming' || !layer.resource.view) return null

  return (
    <ArtworkCanvas
      className="artwork-readiness-probe"
      source={layer.resource.view}
      hidden
      maxBackingEdge={2}
      onReady={() => onReady(layer.id)}
      onError={() => onLoadError(layer.id)}
    />
  )
})

type TrackCardMotionLayerProps = {
  canvasHost: HTMLDivElement
  layer: ArtworkVisualLayer
  ratingMode: RatingMode
  rating: TrackRating
  onRatingChange?: (trackId: string, rating: TrackRating) => void
  feedbackValue?: TrackFeedback
  onFeedbackToggle: (feedback: TrackFeedback) => void
  onReady: (layerId: number) => void
  onLoadError: (layerId: number) => void
  role: TrackCardRole | null
  direction: -1 | 1
  progress: MotionValue<number>
  overshootX: MotionValue<number>
  reducedMotion: boolean
  coverGeometry: { width: number; height: number; centerX: number; centerY: number; perspective: number } | null
  acceptsDrag: boolean
  outgoingHandoff?: TrackCardHandoffPose
  outgoingReturnToCenter?: boolean
  onMoreOpenChange?: (open: boolean) => void
  moreActions?: PlayerMoreActions
  metadataInteractive?: boolean
  onConsumedPointer?: (pointer: { pointerId: number; pointerType: string }) => void
  moreOpen?: boolean
  ownsPlayerViewTransition: boolean
  suppressVisual?: boolean
  onCollapse: () => void
}

const CategoryBoundaryPill = memo(function CategoryBoundaryPill({
  label,
  direction,
  progress,
  rawProgress,
  commitProgress,
  coverGeometry,
}: {
  label: string
  direction: -1 | 1
  progress: MotionValue<number>
  rawProgress: MotionValue<number>
  commitProgress: number
  coverGeometry: { width: number; height: number; centerX: number; centerY: number }
}) {
  const pillRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const sync = () => {
      const node = pillRef.current
      if (!node) return
      const effective = Math.max(progress.get(), rawProgress.get())
      const armed = effective >= commitProgress
      node.dataset.armed = armed ? 'true' : 'false'
      const over = armed ? Math.max(0, rawProgress.get() - commitProgress) : 0
      const shiftPx = armed ? 42 * (1 - Math.exp(-over * 4.5)) : 0
      node.style.setProperty('--boundary-pill-shift-x', `${(-direction * shiftPx).toFixed(2)}px`)
    }
    sync()
    const unsubscribeProgress = progress.on('change', sync)
    const unsubscribeRaw = rawProgress.on('change', sync)
    return () => {
      unsubscribeProgress()
      unsubscribeRaw()
    }
  }, [commitProgress, direction, progress, rawProgress])

  return (
    <div
      ref={pillRef}
      className="track-card-category-boundary-pill"
      data-category-boundary-pill=""
      data-direction={direction < 0 ? 'previous' : 'next'}
      data-armed={Math.max(progress.get(), rawProgress.get()) >= commitProgress ? 'true' : 'false'}
      aria-hidden="true"
      style={{
        top: coverGeometry.centerY,
        left: direction > 0
          ? coverGeometry.centerX + coverGeometry.width / 2 - 16
          : coverGeometry.centerX - coverGeometry.width / 2 + 16,
      }}
    >
      <span>{label}</span>
    </div>
  )
})

const TrackCardMotionLayer = memo(function TrackCardMotionLayer({
  canvasHost,
  layer,
  ratingMode,
  rating,
  onRatingChange,
  feedbackValue,
  onFeedbackToggle,
  onReady,
  onLoadError,
  role,
  direction,
  progress,
  overshootX,
  reducedMotion,
  coverGeometry,
  acceptsDrag,
  outgoingHandoff,
  outgoingReturnToCenter,
  onMoreOpenChange,
  moreActions,
  metadataInteractive,
  onConsumedPointer,
  moreOpen,
  ownsPlayerViewTransition,
  suppressVisual = false,
  onCollapse,
}: TrackCardMotionLayerProps) {
  const systemIcons = useSystemIcons()
  const phase = layer.phase
  const measuredCoverWidth = coverGeometry?.width ?? 1
  const measuredCoverHeight = coverGeometry?.height ?? measuredCoverWidth
  const measuredPerspective = coverGeometry?.perspective
  const incomingPaintedRef = useRef(false)
  const readyPendingRef = useRef(false)
  const planeTransform = useMotionValue('none')
  const contentOpacity = useMotionValue(1)
  const isStandaloneActive = phase === 'active' && role === null
  useArtworkResourceConsumer(layer.resource)

  // useTransform keeps the transformer captured by its first subscription.
  // A card layer normally mounts without a transition role, so reusing that
  // derived MotionValue after the next track change makes every pointer update
  // evaluate the original `role === null` branch and write `transform: none`.
  // Subscribe explicitly so each role/geometry hand-off owns a fresh closure.
  useLayoutEffect(() => {
    let lastPose: TrackCardPose | null = null
    const paintTransform = () => {
      planeTransform.set(lastPose
        ? trackCardTransform(role === 'incoming' ? { ...lastPose, xPx: lastPose.xPx + overshootX.get() } : lastPose)
        : 'none')
    }
    const update = (value: number) => {
      const entering = role === 'outgoing' && value < 0
      const paintedRole = entering ? 'incoming' : role
      const paintedProgress = entering ? 1 + value : value
      const regularPose = paintedRole && coverGeometry
        ? getTrackCardPose(
            paintedRole,
            direction,
            outgoingReturnToCenter && role === 'outgoing' ? 0 : paintedProgress,
            measuredCoverWidth,
            reducedMotion,
            measuredCoverHeight,
            measuredPerspective,
          )
        : null
      const handoffPose = role === 'outgoing' && outgoingHandoff && coverGeometry
        ? outgoingHandoff.pose
        : null
      lastPose = regularPose
        ? handoffPose ? mixTrackCardPose(handoffPose, regularPose, value) : regularPose
        : null
      paintTransform()
      const regularOpacity = paintedRole
        ? outgoingReturnToCenter && role === 'outgoing' ? 1 : getTrackCardOpacity(paintedRole, paintedProgress)
        : 1
      const handoffOpacity = outgoingHandoff
        ? outgoingHandoff.opacity
        : regularOpacity
      contentOpacity.set(
        suppressVisual
          ? 0
          : role === 'outgoing' && outgoingHandoff
            ? handoffOpacity + (regularOpacity - handoffOpacity) * value
            : regularOpacity,
      )
    }
    update(progress.get())
    const unsubscribeProgress = progress.on('change', update)
    // Overshoot is translation only. Reuse this layer's projected geometry
    // and avoid recalculating every card on the second animation tick.
    const unsubscribeOvershoot = role === 'incoming' ? overshootX.on('change', paintTransform) : null
    return () => {
      unsubscribeProgress()
      unsubscribeOvershoot?.()
    }
  }, [
    contentOpacity,
    coverGeometry,
    direction,
    measuredCoverHeight,
    measuredCoverWidth,
    measuredPerspective,
    outgoingHandoff,
    outgoingReturnToCenter,
    overshootX,
    planeTransform,
    progress,
    reducedMotion,
    role,
    suppressVisual,
  ])
  const handleReady = useCallback(() => {
    if (layer.phase === 'preview') {
      // CoverPanel also reports ready for a cover-less fallback. A draggable
      // target is eligible only after ArtworkCanvas has painted a real source.
      if (!layer.resource.view) return
      onReady(layer.id)
      return
    }
    if (layer.phase !== 'incoming') return
    if (!incomingPaintedRef.current) {
      readyPendingRef.current = true
      return
    }
    onReady(layer.id)
  }, [layer, onReady])
  const handleLoadError = useCallback(() => {
    if (layer.phase === 'incoming') onLoadError(layer.id)
  }, [layer, onLoadError])
  const handleLike = useCallback(() => { if (onRatingChange) onRatingChange(layer.track.id, rating === 5 ? 0 : 5); else if (layer.phase === 'active') onFeedbackToggle('liked') }, [onRatingChange, layer.track.id, layer.phase, rating, onFeedbackToggle])
  const handleDislike = useCallback(() => { if (onRatingChange) onRatingChange(layer.track.id, rating === 1 ? 0 : 1); else if (layer.phase === 'active') onFeedbackToggle('disliked') }, [onRatingChange, layer.track.id, layer.phase, rating, onFeedbackToggle])
  const handleRatingChange = useCallback((value: TrackRating) => onRatingChange?.(layer.track.id, value), [onRatingChange, layer.track.id])
  const LikeIcon = feedbackValue === 'liked' ? systemIcons.likeSelected : systemIcons.like
  const DislikeIcon = feedbackValue === 'disliked' ? systemIcons.dislikeSelected : systemIcons.dislike

  // ArtworkCanvas draws in requestAnimationFrame. Without this paint barrier,
  // a cached cover can report ready before the browser has ever presented the
  // incoming transform. React then promotes it to active in the same frame,
  // which skips the real two-card hand-off (especially in release builds).
  useEffect(() => {
    if (phase !== 'incoming') return
    let cancelled = false
    let secondFrameId: number | null = null
    const firstFrameId = requestAnimationFrame(() => {
      if (cancelled) return
      secondFrameId = requestAnimationFrame(() => {
        if (cancelled) return
        incomingPaintedRef.current = true
        if (readyPendingRef.current || layer.resource.view) {
          readyPendingRef.current = false
          onReady(layer.id)
        }
      })
    })
    return () => {
      cancelled = true
      cancelAnimationFrame(firstFrameId)
      if (secondFrameId !== null) cancelAnimationFrame(secondFrameId)
    }
  }, [layer.id, layer.resource.view, onReady, phase])

  return (
    <motion.div
      className="track-card-plane"
      data-track-card-layer-id={layer.id}
      data-track-card-phase={phase}
      data-track-card-direction={direction < 0 ? 'previous' : 'next'}
      style={{
        transform: role && coverGeometry ? planeTransform : 'none',
        transformOrigin: coverGeometry
          ? `${coverGeometry.centerX}px ${coverGeometry.centerY}px`
          : '50% 50%',
        pointerEvents: acceptsDrag || isStandaloneActive ? 'auto' : 'none',
      }}
      aria-hidden={phase !== 'active' || undefined}
      inert={phase !== 'active'}
    >
      {/* A released transition layer can remain in the artwork pool while a
          newer drag owns the only valid card pair. If that old exiting layer
          loses its role, rendering it as a normal card resets its transform
          to the centre and produces the rapid-drag recoil. Only the one
          unowned active layer is allowed to use the static visible pose. */}
      <motion.div
        className="track-card-content"
        style={{ opacity: role ? contentOpacity : isStandaloneActive ? 1 : 0 }}
      >
        <CoverPanel
          canvasHost={canvasHost}
          layer={layer}
          likeIcon={LikeIcon}
          dislikeIcon={DislikeIcon}
          ratingMode={ratingMode}
          rating={rating}
          onRatingChange={onRatingChange ? handleRatingChange : undefined}
          liked={feedbackValue === 'liked'}
          disliked={feedbackValue === 'disliked'}
          onLike={handleLike}
          onDislike={handleDislike}
          onReady={handleReady}
          onLoadError={handleLoadError}
          ownsPlayerViewTransition={ownsPlayerViewTransition}
          onMoreOpenChange={onMoreOpenChange}
          moreActions={moreActions}
          moreOpen={moreOpen}
          onCollapse={onCollapse}
        />
        <TrackMeta layer={layer} ownsPlayerViewTransition={ownsPlayerViewTransition}
          interactive={metadataInteractive} onMore={onMoreOpenChange ? () => onMoreOpenChange(true) : undefined}
          actions={moreActions} onConsumedPointer={onConsumedPointer} />
      </motion.div>
    </motion.div>
  )
})

type TrackCardTransitionSession = {
  key: string
  outgoingLayerId: number
  incomingLayerId: number
  direction: -1 | 1
  kind: 'automatic' | 'drag'
  outgoingHandoff?: TrackCardHandoffPose
  outgoingReturnToCenter?: boolean
}

function joinsPreviousPair(
  previous: TrackCardTransitionSession | null,
  current: TrackCardTransitionSession | null,
  reducedMotion: boolean,
) {
  return Boolean(previous && current && !reducedMotion && !current.outgoingHandoff
    && current.incomingLayerId !== -1 && previous.incomingLayerId === current.outgoingLayerId
    && previous.direction === current.direction)
}

type TrackCardHandoffPose = {
  pose: TrackCardPose
  opacity: number
  sessionProgress: number
}

type TrackCardSettleContext = {
  session: TrackCardTransitionSession
  target: 0 | 1
  durationSeconds: number
  releaseTimeScale?: number
  overshootPx?: number
  overshootCoverWidth?: number
  watchdogBudgetMs?: number
  onComplete: () => void
}

function mixTrackCardPose(from: TrackCardPose, to: TrackCardPose, progress: number): TrackCardPose {
  // Pick up the previous pose continuously, then quickly give control to the pointer.
  const p = 1 - (1 - Math.min(1, Math.max(0, progress))) ** 3
  const mix = (start: number, end: number) => start + (end - start) * p
  return {
    xPx: mix(from.xPx, to.xPx),
    yPx: mix(from.yPx, to.yPx),
    zPx: mix(from.zPx, to.zPx),
    rotateX: mix(from.rotateX, to.rotateX),
    rotateY: mix(from.rotateY, to.rotateY),
    rotateZ: mix(from.rotateZ, to.rotateZ),
    scale: mix(from.scale, to.scale),
    opacity: mix(from.opacity, to.opacity),
  }
}

function trackCardSessionsMatch(
  session: TrackCardTransitionSession,
  candidate: TrackCardTransitionSession,
): boolean {
  return session.key === candidate.key
    && session.outgoingLayerId === candidate.outgoingLayerId
    && session.incomingLayerId === candidate.incomingLayerId
    && session.direction === candidate.direction
    && session.kind === candidate.kind
}

function resolveRenderedTrackCardSession(
  liveSession: TrackCardTransitionSession | null,
  artworkSlots: readonly [ArtworkVisualLayer | null, ArtworkVisualLayer | null, ArtworkVisualLayer | null],
  previewToken: TrackCardPreviewToken | null,
): TrackCardTransitionSession | null {
  // A new gesture can own the entering card before its adjacent preview is
  // painted. The old exiting card has already been retired at this point.
  if (liveSession?.kind === 'drag' && liveSession.incomingLayerId < 0
    && artworkSlots.some((layer) => layer?.id === liveSession.outgoingLayerId && layer.phase === 'active')) {
    return liveSession
  }
  const liveDragOutgoing = liveSession?.kind === 'drag'
    ? artworkSlots.find((layer) => (
      layer?.id === liveSession.outgoingLayerId
      && (layer.phase === 'active' || layer.phase === 'exiting')
    ))
    : null
  const liveDragIncoming = liveSession?.kind === 'drag'
    ? artworkSlots.find((layer) => (
      layer?.id === liveSession.incomingLayerId
      && (layer.phase === 'preview' || layer.phase === 'incoming' || layer.phase === 'active')
    ))
    : null
  // A drag owns the shared progress from preview readiness through commit or
  // rollback. The committed pair can gain automatic transition metadata before
  // the drag settle is re-keyed; that metadata must not steal its render roles.
  if (
    liveSession?.kind === 'drag'
    && liveDragOutgoing
    && liveDragIncoming
    && liveDragOutgoing.id !== liveDragIncoming.id
  ) return liveSession

  const automaticIncoming = artworkSlots.find((layer) => (
    layer?.phase === 'active'
    && Boolean(layer.transitionIntent)
  ))
  const automaticIntent = automaticIncoming?.transitionIntent
  const automaticOutgoing = automaticIntent
    ? artworkSlots.find((layer) => (
      layer?.phase === 'exiting'
      && layer.transitionIntent?.requestId === automaticIntent.requestId
    ))
    : null
  let candidate: TrackCardTransitionSession | null = null

  if (
    automaticOutgoing
    && automaticIncoming
    && automaticIntent
    && automaticOutgoing.id !== automaticIncoming.id
  ) {
    candidate = {
      key: `selection:${automaticIntent.requestId}`,
      outgoingLayerId: automaticOutgoing.id,
      incomingLayerId: automaticIncoming.id,
      direction: automaticIntent.direction,
      kind: 'automatic',
    }
  } else if (previewToken) {
    const expectedDragKey = `drag:${previewToken.id}`
    const liveOutgoing = liveSession?.kind === 'drag'
      && liveSession.key === expectedDragKey
      && liveSession.direction === previewToken.direction
      ? artworkSlots.find((layer) => (
        layer?.id === liveSession.outgoingLayerId
        && layer.phase === 'active'
      ))
      : null
    // An active layer can retain the previous automatic transition intent
    // after its exit peer is released. That historical metadata does not make
    // the layer ineligible to become the outgoing card for a new drag.
    const outgoing = liveOutgoing
      ?? artworkSlots.find((layer) => layer?.phase === 'active')
    const incoming = artworkSlots.find((layer) => (
      layer?.previewTokenId === previewToken.id
      && (layer.phase === 'preview' || layer.phase === 'incoming')
    ))
    if (outgoing && incoming && outgoing.id !== incoming.id) {
      candidate = {
        key: expectedDragKey,
        outgoingLayerId: outgoing.id,
        incomingLayerId: incoming.id,
        direction: previewToken.direction,
        kind: 'drag',
      }
    }
  }

  if (!candidate) return null
  return liveSession && trackCardSessionsMatch(liveSession, candidate)
    ? liveSession
    : candidate
}

type CoverDragGesture = {
  gestureId: number
  revision: number
  pointerId: number
  pointerType: string
  captureElement: HTMLDivElement
  originTrackId: string
  startX: number
  latestX: number
  latestAt: number
  velocityX: number
  samples: TrackCardPointerSample[]
  coverWidth: number
  direction: -1 | 1 | null
  token: TrackCardPreviewToken | null
  progress: number
  reverseStart?: number
  signedProgress: number
  moved: boolean
  released: boolean
  pendingFlick?: { deadline: number }
  captureRecoveryAttempts: number
  deferredHandoff: boolean
  interruptedRollbackTokenId: number | null
  interruptedSettle: TrackCardSettleContext | null
  interruptedOvershootX: number
  handoffLayerId: number | null
  handoffPose: TrackCardHandoffPose | null
  targetReady: boolean
}

type CoverPointerSample = Pick<PointerEvent, 'clientX' | 'clientY' | 'pointerId' | 'timeStamp'>

type CoverPressGesture = CoverPointerSample & {
  timer?: ReturnType<typeof setTimeout>
  button: number
  pointerType: string
  target: HTMLElement
  currentTarget: HTMLDivElement
  coverFrame: HTMLElement
  coverBounds: DOMRect
  originTrackId: string
  tapEligible: boolean
  vertical?: boolean
}

const TRACK_CARD_CANCEL_SECONDS = 0.51
const TRACK_CARD_RECENTER_SECONDS = 0.19
const TRACK_CARD_DRAG_LOCK_PX = 6
// Contact jitter has its own intent boundary; the existing direction lock
// remains responsible for direction changes after a drag has started.
const COVER_TOUCH_DRAG_INTENT_PX = 12
// Keep the longer category pull at its previous physical distance.
const TRACK_CARD_CATEGORY_BOUNDARY_RESISTANCE = TRACK_CARD_TRAVEL_WIDTH * (0.45 / 0.55)
const TRACK_CARD_CATEGORY_BOUNDARY_COMMIT_PROGRESS = 0.64
const TRACK_CARD_CATEGORY_BOUNDARY_MAX_PROGRESS = 0.74
const TRACK_CARD_CATEGORY_BOUNDARY_AUTO_COMMIT_PROGRESS = 0.92
const TRACK_CARD_CATEGORY_BOUNDARY_COMMIT_VELOCITY = 1350
const TRACK_CARD_CATEGORY_BOUNDARY_FLICK_MIN_PROGRESS = 0.52
const TRACK_CARD_OVERSHOOT_WIDTHS_PER_SECOND = 1.4
const TRACK_CARD_PREVIEW_GRACE_MS = 120
const TRACK_CARD_OVERSHOOT_WIDTH = 0.005
const TRACK_CARD_SETTLE_DEADLINE_MS = 800
const TRACK_CARD_CAPTURE_IDLE_DEADLINE_MS = 2000
let lastCoverDragGestureId = 0

// Preview installation and promotion cause several synchronous surface renders.
// Keep the independent controls and search tree out of those commits.
const MemoControlDock = memo(ControlDock)
const MemoSearchPanel = memo(SearchPanel)

export function PlayerSurface({
  viewModel,
  memoryTargetVisible = false,
  preloadAllSongs = false,
  onPlaylistNavigationSettled,
  startupReady = true,
  startupError = false,
  devAudioTools,
  librarySettings,
}: PlayerSurfaceProps) {
  const [eqOpen,setEqOpen] = useState(false)
  const closeEq = useCallback(()=>setEqOpen(false),[])
  const [settingsEntry, setSettingsEntry] = useState<{label:string,target?:string,trigger?:HTMLElement|null,direct?:boolean} | null>(null)
  const [settingsLiveDrawer, setSettingsLiveDrawer] = useState(false)
  const settingsPage = settingsEntry?.label
  const blocksUnderlying = Boolean(settingsPage) && !settingsLiveDrawer
  const settingsActions = useRef<SettingsActions>(null)
  const [startupPage,setStartupPage] = useState(readStartupPage)
  const [settingsPreferences, setSettingsPreferences] = useState(readPlayerSettingsPreferences)
  const openLibrarySettings = useCallback((trigger: HTMLElement | null = null) => {
    setSettingsEntry({label:'音乐文件夹',trigger,direct:true})
  }, [])
  const previousSettings = useRef(settingsEntry)
  const closeSettings = useCallback(() => setSettingsEntry(null), [])
  useLayoutEffect(() => {
    const previous = previousSettings.current
    previousSettings.current = settingsEntry
    if (!previous || settingsEntry) return
    const frame = requestAnimationFrame(() => {
      const trigger = previous.trigger
      if (trigger?.isConnected && !trigger.closest('[inert]') && trigger.getClientRects().length) {
        trigger.focus({preventScroll:true})
        return
      }
      const selector = previous.direct ? '.playlist-hero-more-button' : '.settings-trigger'
      const fallback = Array.from(document.querySelectorAll<HTMLButtonElement>('.player-shell ' + selector))
        .find(button => !button.closest('[inert]') && button.getClientRects().length)
        ?? document.querySelector<HTMLButtonElement>('.window-settings-trigger')
      fallback?.focus({preventScroll:true})
    })
    return () => cancelAnimationFrame(frame)
  }, [settingsEntry])
  const [allSongsCoverStore] = useState(createAllSongsCoverStore)
  useEffect(() => () => disposeAllSongsCoverStore(allSongsCoverStore), [allSongsCoverStore])
  const { playback, timeline, volume, queue, playlist, feedback } = viewModel
  const visualSettings = useVisualizationOptions(playback.audioOutputInfo?.deviceName)
  // Native clocks already include the active driver's delay. Only older
  // transports need the local fallback for lyrics. Spectrum frames are raw.
  const visualization = useMemo(() => timeline.outputDelayMs == null ? visualSettings
    : { ...visualSettings, delay: timeline.outputDelayMs }, [visualSettings, timeline.outputDelayMs])
  const handleNudgeLyricsOffset = useCallback((deltaMs: number) => {
    setSettingsPreferences(previous => {
      const nextOffset = Math.max(-5000, Math.min(5000, previous.lyricsOffsetMs + deltaMs))
      if (nextOffset === previous.lyricsOffsetMs) return previous
      const next = { ...previous, lyricsOffsetMs: nextOffset }
      persistPlayerSettingsPreferences(next)
      return next
    })
  }, [])
  const lyricsOffset = settingsPreferences.lyricsOffsetMs - (timeline.outputDelayMs == null ? visualSettings.delay : 0)
  const desktopLyrics = useDesktopLyrics(playback.track, timeline, lyricsOffset, playback.isPlaying, handleNudgeLyricsOffset)
  // The hero hold survives the panel's remount key on purpose: a track click can
  // change `deleteScope` on the queue/all-songs paths, and an owner handover is
  // exactly when the incoming owner has no hero image yet. See `useHeroDisplayHold`.
  const firstHeroTrack = playlist.tracks[0]
  const heroRowKey = firstHeroTrack && !playlist.unavailableTrackIds?.has(firstHeroTrack.id)
    ? playlist.artworkSource?.keyByTrackId.get(firstHeroTrack.id)
    : undefined
  const currentHeroKey = heroRowKey
    ? (isHeroArtworkKey(heroRowKey) ? heroRowKey : heroPlaylistArtworkKey(heroRowKey))
    : undefined
  const heroRoute = playlist.library?.isOpen ? 'library' : playlist.isOpen ? 'detail' : 'player'
  const { hold: heroHold, record: recordHeroPublication, resuming: heroResuming, invalidate: invalidateHeroPublication } =
    useHeroDisplayHold(heroRoute, currentHeroKey, playlist.heroDisplayRevision)
  const searchOpen = viewModel.search?.isOpen ?? false
  const searchChange = viewModel.search?.onOpenChange
  const searchReturnFocus = useRef<HTMLElement | null>(null)
  const toggleGlobalSearch = useCallback(() => {
    if (!searchOpen) searchReturnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    searchChange?.(!searchOpen)
  }, [searchChange, searchOpen])
  useLayoutEffect(() => {
    if (!searchOpen && searchReturnFocus.current?.isConnected) { searchReturnFocus.current.focus({ preventScroll: true }); searchReturnFocus.current = null }
  }, [searchOpen])
  const preloadPanelRef = useRef<HTMLElement | null>(null)
  const preloadListRef = useRef<HTMLDivElement | null>(null)
  const warmSongs = useMemo(() => {
    if (!preloadAllSongs || playlist.isOpen) return []
    // Search playback stores a filtered queue, but returning through the cover
    // opens the full Songs source. Use that source's title order, not queue order.
    const ordered = [...(playlist.library?.allSongs ?? [])]
      .sort((left, right) => compareByQuickIndex(left.track.title, right.track.title))
    const currentIndex = ordered.findIndex((item) => item.trackId === playlist.currentTrackId)
    const nearby = [] as typeof ordered
    if (currentIndex >= 0) {
      // The Songs cards consume this separate store, including the current
      // card, so its player cover cannot stand in for this prepared resource.
      nearby.push(ordered[currentIndex])
      for (let distance = 1; distance <= 4; distance += 1) {
        if (ordered[currentIndex + distance]) nearby.push(ordered[currentIndex + distance])
        if (ordered[currentIndex - distance]) nearby.push(ordered[currentIndex - distance])
      }
    }
    const seen = new Set<string>()
    return [...nearby, ...ordered.slice(0, 8)].filter((item) => {
      if (seen.has(item.key)) return false
      seen.add(item.key)
      return true
    }).slice(0, 16)
  }, [preloadAllSongs, playlist.isOpen, playlist.library?.allSongs, playlist.currentTrackId])
  useAllSongsWindow(warmSongs, preloadPanelRef, preloadListRef, preloadAllSongs && !playlist.isOpen, true, allSongsCoverStore, 16)
  const { appearance, resolvedColorScheme } = useAppearance()
  // The default heavily blurred decoration can use a small backing store.
  // A weaker blur or user CSS can expose detail from that store.
  const ambientBackingEdge = appearance.player.backgroundEffect === 'cover-ambient'
    && appearance.player.backgroundBlur === 100
    && (appearance.metadata.tier === 'standard' || !appearance.advanced.customCss.trim())
    && (appearance.metadata.tier !== 'experimental' || !appearance.experimental.layoutCss.trim())
    ? 256 : 1024
  const appearanceMotion = useAppearanceMotion()
  const trackCardSettleDeadlineMs = useMemo(() => {
    const returnDuration = createTrackCardOvershootReturn(
      TRACK_CARD_OVERSHOOT_WIDTH, 1,
      appearanceMotion.trackCardCommitDurationSeconds * appearance.motion.durationScale,
      appearanceMotion.trackCardCommitEase,
    ).durationSeconds
    return Math.max(
      TRACK_CARD_SETTLE_DEADLINE_MS,
      (appearanceMotion.trackCardCommitDurationSeconds + returnDuration) * 1000 + 100,
      TRACK_CARD_CANCEL_SECONDS * 1000 * appearance.motion.durationScale + 100,
    )
  }, [appearance.motion.durationScale, appearanceMotion.trackCardCommitDurationSeconds, appearanceMotion.trackCardCommitEase])
  const libraryRouteKey = searchOpen ? 'search' : playlist.isOpen
      ? playlist.library?.route?.view === 'overview' ? 'overview' : playlist.library?.route?.view === 'category' ? `category:${playlist.library.route.categoryId}` : `tracks:${playlist.library?.currentScope ?? ''}`
      : null
  const chromeTransition = useLibraryChromeTransition(libraryRouteKey, !playlist.isOpen)
  const libraryDockRef = useRef<HTMLElement | null>(null)
  const libraryDockToken = useRef(0)
  const [dockRegistration, setDockRegistration] = useState<{ owner: symbol; token: number; routeKey: string; binding: LibraryDockBinding } | null>(null)
  const publishDock = useCallback((owner: symbol, routeKey: string, binding: LibraryDockBinding) => {
    if (routeKey !== libraryRouteKey) return () => undefined
    const token = ++libraryDockToken.current
    setDockRegistration({ owner, token, routeKey, binding })
    return () => setDockRegistration((current) => current?.owner === owner && current.token === token ? null : current)
  }, [libraryRouteKey])
  const libraryDockContext = useMemo(() => ({ dockRef: libraryDockRef, activeRouteKey: libraryRouteKey, publish: publishDock }), [libraryRouteKey, publishDock])
  const dockBinding = dockRegistration?.routeKey === libraryRouteKey ? dockRegistration.binding : undefined
  const dockSearchOpen = searchChange ? searchOpen : (dockBinding?.searchOpen ?? false)
  const { track } = playback
  const choices = useContext(Choices)
  const artPrefs = useArtPreferences()
  const quality = artPrefs['专辑封面/封面显示质量']
  const forceDefault = artPrefs['专辑封面/强制默认图像'] === true
  const displayed = useDisplayedArt('id:' + track?.id, track ?? undefined)
  const applyChoice = useCallback((art: TrackArtwork) => {
    const url = forceDefault ? null : art.id === track?.id ? displayed : choices.get('id:' + art.id)
    return url === undefined ? art : { id: art.id, coverTone: art.coverTone, coverImage: url ?? undefined, resourceKey: 'chosen:' + art.id + ':' + url }
  }, [choices, forceDefault, displayed, track?.id])
  const chosenArtwork = useMemo(() => {
    if (track && displayed !== undefined) return {
      id: track.id, coverTone: track.coverTone, coverImage: displayed ?? undefined,
      resourceKey: 'chosen:' + track.id + ':' + displayed,
    }
    return playback.artwork
  }, [displayed, playback.artwork, track])
  const prefetch = useMemo(() => {
    if (playlist.isOpen || searchOpen) return EMPTY_ARTWORK_PREFETCH
    const entries = playback.artworkPrefetchCandidates ?? (playback.artworkPrefetchCandidate ? [playback.artworkPrefetchCandidate] : EMPTY_ARTWORK_PREFETCH)
    return displayed !== undefined || choices.size ? entries.map(item => ({ ...item, artwork: applyChoice(item.artwork) })) : entries
  }, [playlist.isOpen, searchOpen, displayed, choices, applyChoice, playback.artworkPrefetchCandidates, playback.artworkPrefetchCandidate])
  const prepareTrackPreview = playback.onPrepareTrackPreview
  const commitTrackPreview = playback.onCommitTrackPreview
  const discardTrackPreview = playback.onDiscardTrackPreview
  const trackCardProgress = useMotionValue(0)
  const retiringTrackCardProgress = useMotionValue(0)
  const joinedProgress = useMotionValue(0)
  const joinedExitProgress = useMotionValue(0)
  const trackCardOvershootX = useMotionValue(0)
  const trackCardAnimationRef = useRef<ReturnType<typeof animate> | null>(null)
  const trackCardOvershootAnimationRef = useRef<ReturnType<typeof animate> | null>(null)
  const trackCardStartFrameRef = useRef<number | null>(null)
  const trackCardRunIdRef = useRef(0)
  const trackCardSettleRef = useRef<TrackCardSettleContext | null>(null)
  const retiringTrackCardAnimationRef = useRef<ReturnType<typeof animate> | null>(null)
  const retiringTrackCardSessionRef = useRef<TrackCardTransitionSession | null>(null)
  const retiringTrackCardStartedAtRef = useRef(0)
  const [retiringTrackCardSession, setRetiringTrackCardSession] = useState<TrackCardTransitionSession | null>(null)
  const trackCardDeckRef = useRef<HTMLDivElement>(null)
  const [trackCardCoverGeometry, setTrackCardCoverGeometry] = useState<{
    width: number
    height: number
    centerX: number
    centerY: number
    perspective: number
  } | null>(null)
  const coverDragRef = useRef<CoverDragGesture | null>(null)
  const coverPressRef = useRef<CoverPressGesture | null>(null)
  const diagnosticPointerSampleAtRef = useRef(0)
  const consumedCoverPointerRef = useRef<{ pointerId: number; pointerType: string } | null>(null)
  const clearCoverPress = useCallback(() => {
    const press = coverPressRef.current
    clearTimeout(press?.timer)
    coverPressRef.current = null
    if (press?.currentTarget.hasPointerCapture(press.pointerId)) {
      press.currentTarget.releasePointerCapture(press.pointerId)
    }
    return press
  }, [])
  const coverInteractionPhaseRef = useRef<TrackCardInteractionPhase>('idle')
  const suppressCoverClickRef = useRef(false)
  const [trackCardPreviewToken, setTrackCardPreviewToken] = useState<TrackCardPreviewToken | null>(null)
  const [committedBoundaryTokenId, setCommittedBoundaryTokenId] = useState<number | null>(null)
  const boundaryPillRawProgress = useMotionValue(0)
  const boundaryDragVisual = trackCardPreviewToken?.crossesCategoryBoundary
    && committedBoundaryTokenId !== trackCardPreviewToken.id
    ? {
        tokenId: trackCardPreviewToken.id,
        label: trackCardPreviewToken.categoryBoundaryLabel
          || trackCardPreviewToken.track.album
          || trackCardPreviewToken.track.title,
        direction: trackCardPreviewToken.direction,
      }
    : null
  const [dockPreviewToken, setDockPreviewToken] = useState<TrackCardPreviewToken | null>(null)
  const ownedPreviewCleanupRef = useRef({ discard: discardTrackPreview, tokenId: trackCardPreviewToken?.id })
  useLayoutEffect(() => {
    ownedPreviewCleanupRef.current = { discard: discardTrackPreview, tokenId: trackCardPreviewToken?.id }
  }, [discardTrackPreview, trackCardPreviewToken?.id])
  useLayoutEffect(() => () => {
    // Only actual unmount ends this owner. Callback refreshes must not cancel
    // an active gesture. Nulling the ref also invalidates pending prepare
    // continuations, which discard their own eventual result by its exact id.
    const gesture = coverDragRef.current
    coverDragRef.current = null
    if (gesture) {
      gesture.released = true
      gesture.revision += 1
      if (gesture.captureElement.hasPointerCapture(gesture.pointerId)) {
        gesture.captureElement.releasePointerCapture(gesture.pointerId)
      }
    }
    const ownedIds = new Set([
      gesture?.token?.id,
      gesture?.interruptedRollbackTokenId,
      ownedPreviewCleanupRef.current.tokenId,
    ])
    for (const tokenId of ownedIds) {
      if (tokenId !== undefined && tokenId !== null) ownedPreviewCleanupRef.current.discard?.(tokenId)
    }
  }, [])
  const [trackCardSession, setTrackCardSession] = useState<TrackCardTransitionSession | null>(null)
  const trackCardSessionRef = useRef<TrackCardTransitionSession | null>(null)
  const committedTrackCardPreviewRef = useRef<{
    session: TrackCardTransitionSession
    token: TrackCardPreviewToken
  } | null>(null)
  const [retiredTrackCardSession, setRetiredTrackCardSession] = useState<TrackCardTransitionSession | null>(null)
  const retiredTrackCardSessionRef = useRef<TrackCardTransitionSession | null>(null)
  const [retiredExitingLayerIds, setRetiredExitingLayerIds] = useState<ReadonlySet<number>>(() => new Set())
  const publishTrackCardSession = useCallback((session: TrackCardTransitionSession | null) => {
    const committed = committedTrackCardPreviewRef.current
    if (committed && (!session || !trackCardSessionsMatch(session, committed.session))) {
      committedTrackCardPreviewRef.current = null
    }
    const current = trackCardSessionRef.current
    if (
      (current === null && session === null)
      || (current !== null && session !== null && trackCardSessionsMatch(current, session))
    ) return
    trackCardSessionRef.current = session
    if (isPlayerDragDiagnosticsRecording()) recordPlayerDragDiagnostic('session.change', { present: Boolean(session), kind: session?.kind ?? null, outgoingLayerId: session?.outgoingLayerId ?? null, incomingLayerId: session?.incomingLayerId ?? null, direction: session?.direction ?? null })
    setTrackCardSession(session)
  }, [])
  const [coverDragActive, setCoverDragActive] = useState(false)
  // Each portal container gets its own set of delegated React listeners.
  // Reuse the three containers across songs, not the card state or pixels.
  const [coverHosts] = useState(() => Array.from({ length: 3 }, () => document.createElement('div')))
  // Low during rapid high-resolution swipes increases frame intervals.
  const useDragMemoryTarget = (quality ?? '标准') === '标准'
  const [hasDraggedCover, setHasDraggedCover] = useState(false)
  // Keep the normal loading state across consecutive flicks. Mounting and
  // measuring a full lyrics list for every intermediate song blocks input.
  const [deferredLyricsTrackId, setDeferredLyricsTrackId] = useState<string | null>(null)
  useEffect(() => {
    if (!deferredLyricsTrackId || coverDragActive) return
    const timer = window.setTimeout(() => setDeferredLyricsTrackId(null), 160)
    return () => window.clearTimeout(timer)
  }, [coverDragActive, deferredLyricsTrackId])
  const [lyricsOpen, setLyricsOpen] = useState(false)
  const [moreMenuOpen, setMoreMenuOpen] = useState(false)
  const playerStageRef = useRef<HTMLElement>(null)
  const [stageMounted, setStageMounted] = useState(!playlist.isOpen)
  const bindPlayerStage = useCallback((stage: HTMLElement | null) => {
    playerStageRef.current = stage
    setStageMounted(stage !== null)
  }, [])
  const playlistCloseRequestedRef = useRef(false)
  const observedTrackContextRef = useRef({
    trackId: track?.id ?? null,
    sequence: playback.selectionActivitySequence ?? 0,
  })
  const latestTrackContextRef = useRef({
    trackId: track?.id ?? null,
    sequence: playback.selectionActivitySequence ?? 0,
    intent: playback.selectionVisualIntent ?? null,
  })
  useLayoutEffect(() => {
    latestTrackContextRef.current = {
      trackId: track?.id ?? null,
      sequence: playback.selectionActivitySequence ?? 0,
      intent: playback.selectionVisualIntent ?? null,
    }
  }, [playback.selectionActivitySequence, playback.selectionVisualIntent, track?.id])
  const preview = playlist.isOpen ? dockPreviewToken : trackCardPreviewToken
  const chosenPreview = useMemo(() => preview && (forceDefault || choices.size) ? { ...preview, artwork: applyChoice(preview.artwork) } : preview, [preview, forceDefault, choices, applyChoice])
  const {
    slots: artworkSlots,
    commitPaintedPreview,
    bindPaintedPreview,
    currentArtworkReady,
    previewArtworkReady,
    previewArtworkEmpty,
    markReady: markArtworkReady,
    markLoadError: markArtworkLoadError,
    markExitComplete: markArtworkExitComplete,
  } = useArtworkVisualResource(
    chosenArtwork ?? null,
    track,
    playback.detailsPending ?? false,
    prefetch,
    playback.selectionActivitySequence ?? 0,
    playback.selectionVisualIntent ?? null,
    chosenPreview,
    false,
    playlist.isOpen || searchOpen ? 256 : quality === '节省内存' ? 512 : undefined,
    quality === '高分辨率',
  )
  // A library-first launch only needs the dock and readiness probe. Once the
  // player has painted, keep its canvas through subsequent route changes.
  const [playerMountedOnce, setPlayerMountedOnce] = useState(!playlist.isOpen)
  if (!playerMountedOnce && !playlist.isOpen) setPlayerMountedOnce(true)
  // Enter the player at Normal so the shared layout can paint all its tiles.
  // After the first direction lock, keep Low across adjacent songs. Reset on
  // navigation so AnimatePresence can finish the outgoing stage at Normal.
  const carouselTarget = useDragMemoryTarget && hasDraggedCover && startupReady
    && stageMounted && !libraryRouteKey && Boolean(track)
  if (hasDraggedCover && !carouselTarget) setHasDraggedCover(false)
  usePlaylistMemoryTarget(
    carouselTarget || (memoryTargetVisible && (searchOpen || !stageMounted)),
    carouselTarget ? 'player' : libraryRouteKey?.startsWith('tracks:') ? 'tracks' : libraryRouteKey ?? undefined,
  )
  const [startupArtworkTimedOut, setStartupArtworkTimedOut] = useState(false)
  const [startupSurfaceSettled, setStartupSurfaceSettled] = useState(false)
  useEffect(() => {
    if (!startupReady || currentArtworkReady || startupArtworkTimedOut || startupSurfaceSettled) return
    const watchdog = window.setTimeout(() => setStartupArtworkTimedOut(true), 15_000)
    return () => window.clearTimeout(watchdog)
  }, [startupReady, currentArtworkReady, startupArtworkTimedOut, startupSurfaceSettled])
  const firstSurfaceReady = startupSurfaceSettled || (startupReady && (startupError || currentArtworkReady || startupArtworkTimedOut))
  useEffect(() => {
    if (!firstSurfaceReady || startupSurfaceSettled) return
    let cancelled = false
    queueMicrotask(() => { if (!cancelled) setStartupSurfaceSettled(true) })
    return () => { cancelled = true }
  }, [firstSurfaceReady, startupSurfaceSettled])
  const startupWindowShownRef = useRef(false)
  useEffect(() => {
    if (!firstSurfaceReady || startupWindowShownRef.current || !isTauri()) return
    // Effects run after the complete player DOM has committed. The
    // backend restores expanded window modes only now: maximizing a hidden
    // native window during setup can briefly show its unpainted WebView.
    startupWindowShownRef.current = true
    let cancelled = false
    const reveal = async () => {
      for (let attempt = 0; attempt < 3 && !cancelled; attempt += 1) {
        try {
          await invoke<void>('window_show_when_ready')
          return
        } catch (error) {
          if (attempt === 2) console.error('无法显示播放器窗口', error)
          else await new Promise<void>((resolve) => window.setTimeout(resolve, 150 * (attempt + 1)))
        }
      }
    }
    void reveal()
    return () => {
      cancelled = true
      startupWindowShownRef.current = false
    }
  }, [firstSurfaceReady])
  const activeArtworkLayerId = artworkSlots.find((layer) => layer?.phase === 'active')?.id ?? null
  // Keep the outgoing decoded layer until the current one can paint. The dock
  // retains that layer's track identity together with its cover during a cut.
  const dockArtworkLayer = artworkSlots.find((layer) => layer && layer.track.id === playback.track?.id && layer.phase === 'incoming')
    ?? artworkSlots.find((layer) => layer && layer.track.id === playback.track?.id && layer.phase === 'active')
    ?? artworkSlots.find((layer) => layer && layer.phase === 'active' && layer.resource.view)
    ?? null
  const background = useMemo(() => backgroundPreferences(artPrefs), [artPrefs])
  const panelMode = appearance.player.backgroundEffect === 'off'
    ? activeBackgroundMode(artPrefs) : appearance.player.backgroundEffect
  const panelResource = panelMode === 'cover-ambient' ? dockArtworkLayer?.resource : undefined
  const listBackground = useMemo(() => background.lists
    ? <PanelBackground resource={panelResource} /> : null, [background.lists, panelResource])
  const ambientArtworkView = appearance.player.backgroundEffect === 'cover-ambient'
    ? dockArtworkLayer?.resource.view
    : undefined
  const ambientArtworkRevision = ambientArtworkView?.contentRevision
  const ambientZoneRgb = useMemo(() => {
    if (!ambientArtworkView) return null
    void ambientArtworkRevision
    const aspect = typeof window !== 'undefined' && window.innerHeight > 0
      ? window.innerWidth / window.innerHeight
      : 16 / 9
    return sampleCoverZoneRgb(ambientArtworkView, aspect)
  }, [ambientArtworkRevision, ambientArtworkView])
  const ambientContrast = useMemo(() => {
    if (!ambientZoneRgb) return null
    const schemeColors = appearance.colorSchemes[resolvedColorScheme]
    return computeZoneContrast(ambientZoneRgb, {
      brightnessPercent: appearance.player.backgroundBrightness,
      contrastFactor: background.style['--background-detail'],
      overlayColor: schemeColors.playerOverlay,
      overlayOpacity: appearance.player.backgroundMaskOpacity / 100,
      vignetteOpacity: appearance.player.backgroundVignette / 100,
      gradientStrength: background.style['--background-gradient-strength'],
      gradientColor: background.style['--background-color-stop'],
      darkScheme: resolvedColorScheme === 'dark',
    })
  }, [
    ambientZoneRgb,
    appearance.colorSchemes,
    appearance.player.backgroundBrightness,
    appearance.player.backgroundMaskOpacity,
    appearance.player.backgroundVignette,
    background.style,
    resolvedColorScheme,
  ])
  const showAmbientContrast = Boolean(ambientContrast)
    && appearance.player.backgroundEffect === 'cover-ambient'
    && !playlist.isOpen
    && !blocksUnderlying
    && !searchOpen
    && !eqOpen
  const dockPreviewLayer = dockPreviewToken
    ? artworkSlots.find((layer) => layer?.previewTokenId === dockPreviewToken.id) ?? null
    : null
  const dockPlayback = {
    ...playback,
    onPrepareTrackPreview: playback.onPrepareTrackPreview
      ? async (direction: -1 | 1) => {
          const token = await playback.onPrepareTrackPreview?.(direction) ?? null
          if (token) setDockPreviewToken(token)
          return token
        }
      : undefined,
    onDiscardTrackPreview: (tokenId: number) => {
      setDockPreviewToken((current) => current?.id === tokenId ? null : current)
      playback.onDiscardTrackPreview?.(tokenId)
    },
  }
  useEffect(() => {
    if (!dockPreviewToken) return
    if (playback.selectionVisualIntent?.previewTokenId !== dockPreviewToken.id) return
    if (!artworkSlots.some((layer) => layer?.previewTokenId === dockPreviewToken.id
      && layer.track.id === playback.track?.id && layer.phase !== 'preview')) return
    let cancelled = false
    queueMicrotask(() => {
      if (!cancelled) setDockPreviewToken((current) => current?.id === dockPreviewToken.id ? null : current)
    })
    return () => { cancelled = true }
  }, [artworkSlots, dockPreviewToken, playback.selectionVisualIntent, playback.track?.id])
  const playerViewTransitionOwnerIds = useMemo(() => selectPlayerViewTransitionOwnerIds(
    artworkSlots.flatMap((layer) => layer ? [{
      id: layer.id,
      trackId: layer.track.id,
      phase: layer.phase,
    }] : []),
  ), [artworkSlots])
  const trackCardGeometryReady = Boolean(
    trackCardCoverGeometry
    && trackCardCoverGeometry.width > 1
    && trackCardCoverGeometry.height > 1
    && Number.isFinite(trackCardCoverGeometry.centerX)
    && Number.isFinite(trackCardCoverGeometry.centerY),
  )
  const artworkSlotsRef = useRef(artworkSlots)
  useLayoutEffect(() => registerPlayerDragDiagnosticSnapshot('surface', () => {
    const press = coverPressRef.current
    const drag = coverDragRef.current
    const session = trackCardSessionRef.current
    const deck = trackCardDeckRef.current
    const bounds = deck?.getBoundingClientRect()
    return {
      logicalId: playerDragDiagnosticId(track?.id), prepareAvailable: Boolean(prepareTrackPreview), geometryReady: trackCardGeometryReady,
      phase: coverInteractionPhaseRef.current, progress: trackCardProgress.get(), overshoot: trackCardOvershootX.get(),
      press: press ? { pointerId: press.pointerId, originId: playerDragDiagnosticId(press.originTrackId), targetConnected: (press.target as HTMLElement).isConnected, capture: press.currentTarget.hasPointerCapture(press.pointerId), frameConnected: press.coverFrame.isConnected } : null,
      drag: drag ? { gestureId: drag.gestureId, revision: drag.revision, originId: playerDragDiagnosticId(drag.originTrackId), tokenId: drag.token?.id ?? null, direction: drag.direction, progress: drag.progress, released: drag.released, targetReady: drag.targetReady, capture: drag.captureElement.hasPointerCapture(drag.pointerId), connected: drag.captureElement.isConnected } : null,
      session: session ? { kind: session.kind, direction: session.direction, outgoingLayerId: session.outgoingLayerId, incomingLayerId: session.incomingLayerId } : null,
      settle: trackCardSettleRef.current ? { target: trackCardSettleRef.current.target } : null,
      previewTokenId: trackCardPreviewToken?.id ?? null, previewPaintReady: previewArtworkReady,
      geometry: trackCardCoverGeometry ? { width: trackCardCoverGeometry.width, height: trackCardCoverGeometry.height, centerX: trackCardCoverGeometry.centerX, centerY: trackCardCoverGeometry.centerY } : null,
      deck: bounds ? { connected: deck!.isConnected, width: bounds.width, height: bounds.height, left: bounds.left, top: bounds.top } : null,
      layers: artworkSlots.flatMap(layer => layer ? [{ layerId: layer.id, trackId: playerDragDiagnosticId(layer.track.id), phase: layer.phase, tokenId: layer.previewTokenId ?? null }] : []),
      hidden: document.hidden, audioBusy: Boolean(playback.isAudioBusy), selectionPending: Boolean(playback.isSelectionPending), transportBusy: Boolean(playback.isTransportBusy), seeking: timeline.interaction === 'seeking', moreOpen: moreMenuOpen,
    }
  }))
  useLayoutEffect(() => {
    artworkSlotsRef.current = artworkSlots
    if (!retiredExitingLayerIds.size) return
    const exitingIds = new Set(artworkSlots.flatMap((layer) => layer?.phase === 'exiting' ? [layer.id] : []))
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setRetiredExitingLayerIds((current) => {
      const remaining = [...current].filter((id) => exitingIds.has(id))
      return remaining.length === current.size ? current : new Set(remaining)
    })
  }, [artworkSlots, retiredExitingLayerIds])
  const completeTrackCardExit = useCallback(
    (layerId: number) => {
      markArtworkExitComplete(layerId, 'ambient')
      markArtworkExitComplete(layerId, 'cover')
    },
    [markArtworkExitComplete],
  )
  const finishRetiringTrackCard = useCallback(() => {
    const retiring = retiringTrackCardSessionRef.current
    retiringTrackCardSessionRef.current = null
    retiringTrackCardAnimationRef.current?.stop()
    retiringTrackCardAnimationRef.current = null
    if (!retiring) return
    const gesture = coverDragRef.current
    if (gesture && !gesture.targetReady && gesture.handoffLayerId === retiring.incomingLayerId) {
      gesture.handoffPose = null
    }
    // Completing both consumers already removes this layer in this update.
    // Only the watchdog needs to suppress a layer before it can be released.
    completeTrackCardExit(retiring.outgoingLayerId)
    setRetiringTrackCardSession(null)
  }, [completeTrackCardExit])
  useEffect(() => {
    if (!retiringTrackCardSession) return
    const remainingMs = Math.max(0, trackCardSettleDeadlineMs
      - (performance.now() - retiringTrackCardStartedAtRef.current))
    const timeoutId = window.setTimeout(() => {
      if (retiringTrackCardSessionRef.current === retiringTrackCardSession) finishRetiringTrackCard()
    }, remainingMs)
    return () => window.clearTimeout(timeoutId)
  }, [finishRetiringTrackCard, retiringTrackCardSession, trackCardSettleDeadlineMs])
  useEffect(() => {
    if (retiringTrackCardSession && !artworkSlots.some((layer) => (
      layer?.id === retiringTrackCardSession.outgoingLayerId && layer.phase === 'exiting'
    ))) finishRetiringTrackCard()
  }, [artworkSlots, finishRetiringTrackCard, retiringTrackCardSession])
  useEffect(() => () => {
    retiringTrackCardSessionRef.current = null
    retiringTrackCardAnimationRef.current?.stop()
    retiringTrackCardAnimationRef.current = null
  }, [])
  const selectionMatchesTrackCardSession = useCallback((
    session: TrackCardTransitionSession,
    incomingTrackId: string,
  ) => {
    const { trackId, sequence, intent } = latestTrackContextRef.current
    return Boolean(intent
      && trackId === incomingTrackId
      && intent.targetTrackId === incomingTrackId
      && intent.sequence === sequence
      && intent.direction === session.direction
      && (session.kind === 'drag'
        ? session.key === `drag:${intent.previewTokenId}`
        : session.key === `selection:${intent.requestId}`))
  }, [])
  const isCommittedTrackCardAwaitingPromotion = useCallback((session: TrackCardTransitionSession) => {
    const committed = committedTrackCardPreviewRef.current
    if (!committed || !trackCardSessionsMatch(session, committed.session)) return false
    const { token } = committed
    const outgoing = artworkSlotsRef.current.find((layer) => layer?.id === session.outgoingLayerId)
    const incoming = artworkSlotsRef.current.find((layer) => layer?.id === session.incomingLayerId)
    return Boolean(session.kind === 'drag'
      && session.key === `drag:${token.id}`
      && session.direction === token.direction
      && outgoing?.phase === 'active'
      && outgoing.track.id === token.originTrackId
      && incoming?.track.id === token.targetTrackId
      && (incoming.phase === 'preview' || incoming.phase === 'incoming')
      && incoming.previewTokenId === token.id
      && (incoming.resource.view || Boolean(token.crossesCategoryBoundary) || isResolvedEmptyPreview(token, incoming))
      && (incoming.phase === 'preview'
        || incoming.transitionIntent?.requestId === latestTrackContextRef.current.intent?.requestId)
      && selectionMatchesTrackCardSession(session, token.targetTrackId))
  }, [selectionMatchesTrackCardSession])
  const canResumeInterruptedSettle = useCallback((settle: TrackCardSettleContext | null) => Boolean(
    settle?.target === 1
    && artworkSlotsRef.current.some((layer) => layer?.id === settle.session.outgoingLayerId && layer.phase === 'exiting')
    && artworkSlotsRef.current.some((layer) => layer?.id === settle.session.incomingLayerId
      && layer.phase === 'active' && selectionMatchesTrackCardSession(settle.session, layer.track.id)),
  ), [selectionMatchesTrackCardSession])
  const hasValidTrackCardSessionPair = useCallback((session: TrackCardTransitionSession) => {
    const outgoing = artworkSlotsRef.current.find((layer) => layer?.id === session.outgoingLayerId)
    const incoming = artworkSlotsRef.current.find((layer) => layer?.id === session.incomingLayerId)
    if (!outgoing || !incoming || outgoing.id === incoming.id) return false
    if (session.kind === 'automatic') return outgoing.phase === 'exiting'
      && incoming.phase === 'active'
      && selectionMatchesTrackCardSession(session, incoming.track.id)
    if ((outgoing.phase !== 'active' && outgoing.phase !== 'exiting')
      || (incoming.phase !== 'preview' && incoming.phase !== 'incoming' && incoming.phase !== 'active')) return false
    // Animation completion does not retire a committed preview. Its already
    // painted pair still owns progress while the incoming paint barrier runs.
    if (isCommittedTrackCardAwaitingPromotion(session)) return true
    const settle = trackCardSettleRef.current
    if (settle?.session === session && settle.target === 1) {
      return selectionMatchesTrackCardSession(session, incoming.track.id)
    }
    if (coverDragRef.current && (!coverDragRef.current.released || coverDragRef.current.pendingFlick)) return true
    if (settle?.session === session && settle.target === 0) return true
    return false
  }, [isCommittedTrackCardAwaitingPromotion, selectionMatchesTrackCardSession])
  const contentState = playback.contentState ?? (track ? 'track' : 'empty')
  const playlistOpen = playlist.isOpen
  const onPlaylistOpenChange = playlist.onOpenChange
  const playlistWindowOwnersRef = useRef<PlaylistWindowOwners>({ active: null, closing: null })
  useLayoutEffect(() => {
    const owners = playlistWindowOwnersRef.current
    if (playlistOpen) {
      // A rapid reopen can reuse the exiting keyed panel instead of mounting a new one.
      if (owners.active === null && owners.closing !== null) {
        owners.active = owners.closing
        owners.closing = null
      }
    } else if (owners.active !== null) {
      owners.closing = owners.active
      owners.active = null
    }
  }, [playlistOpen])
  const [compactPlaylist, setCompactPlaylist] = useState(() => window.matchMedia('(width <= 1024px)').matches)
  const [searchRequestId, setSearchRequestId] = useState(0)
  const [ratingMode, setRatingMode] = useState(readRatingMode)
  const songRatingContext = useMemo(() => ({ mode: ratingMode, ratings: feedback.ratingsByTrackId ?? {} }), [ratingMode, feedback.ratingsByTrackId])
  // Playback updates replace the shell callbacks even when a retained
  // card has no visual changes. Dispatch through the last committed actions.
  const cardActionsRef = useRef({ feedback, ratingMode, onPlaylistOpenChange })
  useLayoutEffect(() => {
    cardActionsRef.current = { feedback, ratingMode, onPlaylistOpenChange }
  }, [feedback, ratingMode, onPlaylistOpenChange])
  const dispatchRatingChange = useCallback((id: string, rating: TrackRating) => {
    const actions = cardActionsRef.current
    actions.feedback.onRatingChange?.(id, rating, actions.ratingMode)
  }, [])
  const dispatchFeedbackToggle = useCallback((value: TrackFeedback) => {
    const actions = cardActionsRef.current
    actions.feedback.onToggle(value, actions.ratingMode)
  }, [])
  const handleRatingModeChange = useCallback((mode: RatingMode) => { setRatingMode(mode); persistRatingMode(mode) }, [])
  const [controllerMode, setControllerMode] = useState(readPlaylistControllerMode)
  const handleControllerModeChange = useCallback((mode: PlaylistControllerMode) => {
    setControllerMode(mode)
    persistPlaylistControllerMode(mode)
  }, [])
  const searchRequestSequenceRef = useRef(0)
  const [compactSidebarOpen, setCompactSidebarOpen] = useState(false)
  const [sidebarPlaylistOpen, setSidebarPlaylistOpen] = useState(playlist.isOpen)
  if (sidebarPlaylistOpen !== playlist.isOpen) {
    setSidebarPlaylistOpen(playlist.isOpen)
    setCompactSidebarOpen(false)
  }
  const requestPlaylistOpenChange = useCallback((nextOpen: boolean) => {
    if (!nextOpen) {
      setCompactSidebarOpen(false)
      setSearchRequestId(0)
    }
    if (nextOpen || !track || currentArtworkReady) {
      playlistCloseRequestedRef.current = false
      onPlaylistOpenChange(nextOpen)
      return
    }
    playlistCloseRequestedRef.current = true
  }, [currentArtworkReady, onPlaylistOpenChange, track])
  const collapsePlayer = useCallback(() => {
    playlistCloseRequestedRef.current = false
    cardActionsRef.current.onPlaylistOpenChange(true)
  }, [])

  useEffect(() => {
    const handleSearchKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.repeat
        || !event.ctrlKey || event.altKey || event.shiftKey || event.metaKey
        || event.key.toLowerCase() !== 'f') return
      if (isShortcutCaptureSuspended()) return
      const modalOpen = document.querySelector('[role=dialog][data-open], [role=alertdialog][data-open], .appearance-sheet, .settings-popup, [role=menu]')
      const insideModal = event.target instanceof Element && event.target.closest('[role="dialog"], [role="alertdialog"]')
      if (modalOpen || insideModal) return
      event.preventDefault()
      if (settingsPage) settingsActions.current?.search()
      else if (eqOpen && searchChange) { closeEq(); searchChange(true) }
      else if (searchChange) toggleGlobalSearch()
      else {
        if (!playlistOpen) requestPlaylistOpenChange(true)
        setSearchRequestId(++searchRequestSequenceRef.current)
      }
    }
    window.addEventListener('keydown', handleSearchKeyDown)
    return () => window.removeEventListener('keydown', handleSearchKeyDown)
  }, [requestPlaylistOpenChange, playlistOpen, searchChange, toggleGlobalSearch, settingsPage, eqOpen, closeEq])

  useEffect(() => {
    if (!playlistOpen) {
      playlistCloseRequestedRef.current = false
      return
    }
    if (!playlistCloseRequestedRef.current || !currentArtworkReady) return
    playlistCloseRequestedRef.current = false
    requestPlaylistOpenChange(false)
  }, [currentArtworkReady, requestPlaylistOpenChange, playlistOpen])
  const reduceMotion = useReducedMotion()
  const displaySettings = useLibraryPreferences()
  const swipeEnabled = gestureAction(displaySettings, '封面上滑') !== '禁用' || gestureAction(displaySettings, '封面下滑') !== '禁用'
  const horizontalEnabled = gestureAction(displaySettings, '封面左右滑动') !== '禁用'
  const motionDisabled = Boolean(reduceMotion || appearanceMotion.disabled)
  const trackCardReducedMotion = motionDisabled || displaySettings['播放器界面/专辑封面动画'] === false
  const [nativeWindowState, setNativeWindowState] = useState<WindowLayoutState>({ maximized: false, fullscreen: false })
  const [settingsHistory, setSettingsHistory] = useState<string[]>([])
  const {shortcuts,limit,record} = useRecentSettings()
  const settingsMenu = useMemo(() => ({
    shortcuts, equalizerOpen:eqOpen, onEqualizer:()=>setEqOpen(open=>!open), onOpen: (label:string,target?:string) => setSettingsEntry({label,target}),
  }), [shortcuts,eqOpen])
  const openOverview = playlist.library?.onOpenOverview
  const dockSettings = useMemo(() => (
    <PlayerSettingsMenu onQueue={queue.onToggle} {...settingsMenu} player searchOpen={false}
      onHome={openOverview ?? (() => requestPlaylistOpenChange(true))}
      onSearch={searchChange ? toggleGlobalSearch : undefined} />
  ), [openOverview, queue.onToggle, requestPlaylistOpenChange, searchChange, settingsMenu, toggleGlobalSearch])
  const sidebarRequested = compactPlaylist && compactSidebarOpen
  const librarySidebarOpen = !blocksUnderlying && !searchOpen && playlist.isOpen && sidebarRequested
  const searchSidebarOpen = (blocksUnderlying || searchOpen) && sidebarRequested
  const navigateFromSearchSidebar = (navigate?: () => void) => {
    closeEq()
    setCompactSidebarOpen(false)
    settingsActions.current?.close()
    searchChange?.(false)
    navigate?.()
  }
  const sidebarLibrary = playlist.library
  const searchSidebarLibrary = sidebarLibrary ? {
    ...sidebarLibrary,
    onOpenOverview: sidebarLibrary.onOpenOverview ? () => navigateFromSearchSidebar(sidebarLibrary.onOpenOverview) : undefined,
    onSelectCategory: sidebarLibrary.onSelectCategory ? (categoryId: MediaLibraryCategoryId) => navigateFromSearchSidebar(() => sidebarLibrary.onSelectCategory?.(categoryId)) : undefined,
    onSelect: (scope: string) => navigateFromSearchSidebar(() => sidebarLibrary.onSelect(scope)),
    onOpen: () => navigateFromSearchSidebar(sidebarLibrary.onOpen),
  } : undefined
  useEffect(() => {
    const query = window.matchMedia('(width <= 1024px)')
    const update = () => {
      setCompactPlaylist(query.matches)
      if (!query.matches) setCompactSidebarOpen(false)
    }
    update()
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  const realPlaybackState: PlaybackVisualState = playback.isPlaying ? 'playing' : 'paused'
  const [visualizationMode, setVisualizationModeState] = useState<VisualizationMode>(() =>
    settingsPreferences.showVisualizationOnHome ? readVisualization().fullscreen ? 'fullscreen' : 'fade' : 'off',
  )
  const setVisualizationMode = useCallback((mode: VisualizationMode) => {
    setVisualizationModeState(mode)
    setSettingsPreferences(previous => {
      const showVisualizationOnHome = mode !== 'off'
      if (previous.showVisualizationOnHome === showVisualizationOnHome) return previous
      const next = { ...previous, showVisualizationOnHome }
      persistPlayerSettingsPreferences(next)
      return next
    })
  }, [])
  const handleSettingsPreferencesChange = useCallback((next: PlayerSettingsPreferences) => {
    setSettingsPreferences(next)
    persistPlayerSettingsPreferences(next)
    setVisualizationModeState(current => {
      if (next.showVisualizationOnHome && current === 'off') return 'fade'
      if (!next.showVisualizationOnHome) return 'off'
      return current
    })
  }, [])
  const handlePreviousTrack = useCallback(() => {
    if (settingsPreferences.replayCurrentOnPrevious && timeline.positionSeconds > 3) {
      timeline.onCommit(0)
      return
    }
    playback.onPrevious()
  }, [playback, settingsPreferences.replayCurrentOnPrevious, timeline])
  const fullDockPlayback = useMemo(() => coverDragActive ? {
    ...playback,
    isAudioBusy: true,
    onPrevious: () => undefined,
    onNext: () => undefined,
  } : { ...playback, onPrevious: handlePreviousTrack }, [coverDragActive, handlePreviousTrack, playback])
  const closeVisualization = useCallback(() => setVisualizationMode('off'), [setVisualizationMode])
  const openVisualizationSettings = useCallback(() => setSettingsEntry({ label: '可视化', direct: true }), [])
  const [pendingVisualPlaybackState, setPendingVisualPlaybackState] = useState<PlaybackVisualState | null>(null)
  const visualPlaybackState = pendingVisualPlaybackState ?? realPlaybackState
  const visualizationScreen = blocksUnderlying || searchOpen ? null : eqOpen ? 'equalizer'
    : playlist.isOpen ? visualization.library ? 'library' : null : 'player'
  useScreenWakeLock(playback.isPlaying && (visualization.wake === '播放时'
    || (visualization.wake === '全屏可视化时' && visualizationScreen === 'player' && visualizationMode === 'fullscreen')
    || (visualization.wake === '显示歌词时' && visualizationScreen === 'player' && !!playback.track?.lyrics.length)))
  const [playbackTransitionPending, setPlaybackTransitionPending] = useState(false)
  const playbackTransitionRequestRef = useRef<PlaybackTransitionRequest | null>(null)
  const playbackTransitionDuration = appearanceMotion.disabled || reduceMotion
    ? 0
    : PLAYBACK_VISUAL_TRANSITION_MS
  const playbackTransitionStyle: PlaybackTransitionStyle = {
    '--player-playback-transition-duration': `${playbackTransitionDuration}ms`,
    '--player-control-transition-duration': `${playbackTransitionDuration === 0 ? 0 : PLAYBACK_CONTROL_TRANSITION_MS}ms`,
  }
  const lyricLayoutKey = [
    appearance.player.lyricsFontScale,
    appearance.player.lyricsTightSpacing,
    appearance.player.lyricsNormalSpacing,
    appearance.player.lyricsTightThresholdSeconds,
  ].join(':')

  useLayoutEffect(() => {
    // The detail deck unmounts in the library. A source-less stream may keep
    // the same active artwork layer and playback state when it mounts again.
    if (playlist.isOpen) return
    const deck = trackCardDeckRef.current
    if (!deck || activeArtworkLayerId === null) return
    const cover = deck.querySelector<HTMLElement>(
      `.track-card-plane[data-track-card-layer-id="${activeArtworkLayerId}"] .cover-frame`,
    )
    if (!cover) return
    let frameId: number | null = null
    const measure = () => {
      frameId = null
      const layoutPosition = (element: HTMLElement) => {
        let x = 0
        let y = 0
        let current: HTMLElement | null = element
        while (current) {
          x += current.offsetLeft
          y += current.offsetTop
          current = current.offsetParent as HTMLElement | null
        }
        return { x, y }
      }
      const deckPosition = layoutPosition(deck)
      const coverPosition = layoutPosition(cover)
      const width = cover.offsetWidth
      const height = cover.offsetHeight
      const perspective = Number.parseFloat(getComputedStyle(deck).perspective)
      if (
        !Number.isFinite(width)
        || width <= 1
        || !Number.isFinite(height)
        || height <= 1
        || !Number.isFinite(perspective)
        || perspective <= 1
      ) return
      const next = {
        width,
        height,
        centerX: coverPosition.x - deckPosition.x + width / 2,
        centerY: coverPosition.y - deckPosition.y + height / 2,
        perspective,
      }
      setTrackCardCoverGeometry((current) => (
        current
        && Math.abs(current.width - next.width) < 0.25
        && Math.abs(current.height - next.height) < 0.25
        && Math.abs(current.centerX - next.centerX) < 0.25
        && Math.abs(current.centerY - next.centerY) < 0.25
        && Math.abs(current.perspective - next.perspective) < 0.25
          ? current
          : next
      ))
    }
    const scheduleMeasure = () => {
      if (frameId !== null) cancelAnimationFrame(frameId)
      frameId = requestAnimationFrame(measure)
    }
    const observer = new ResizeObserver(scheduleMeasure)
    observer.observe(deck)
    observer.observe(cover)
    scheduleMeasure()
    return () => {
      observer.disconnect()
      if (frameId !== null) cancelAnimationFrame(frameId)
    }
  }, [activeArtworkLayerId, playlist.isOpen, visualPlaybackState])

  const stopTrackCardAnimation = useCallback((clearSettle = true) => {
    // This monotonic run id is also the settle id: all completion callbacks are
    // fenced by it inside animateTrackCardProgress.
    trackCardRunIdRef.current += 1
    if (trackCardStartFrameRef.current !== null) {
      cancelAnimationFrame(trackCardStartFrameRef.current)
      trackCardStartFrameRef.current = null
    }
    trackCardAnimationRef.current?.stop()
    trackCardAnimationRef.current = null
    trackCardOvershootAnimationRef.current?.stop()
    trackCardOvershootAnimationRef.current = null
    if (clearSettle) trackCardSettleRef.current = null
  }, [])

  useEffect(() => stopTrackCardAnimation, [stopTrackCardAnimation])

  const animateTrackCardProgress = useCallback((
    target: number,
    durationSeconds: number,
    onComplete: () => void,
    overshootPx = 0,
    commitEase: Easing = appearanceMotion.trackCardCommitEase,
    overshootCoverWidth = 0,
    returnDurationScale = 1,
  ) => {
    stopTrackCardAnimation(false)
    const runId = trackCardRunIdRef.current
    const returnBaseSeconds = appearanceMotion.trackCardCommitDurationSeconds * appearance.motion.durationScale * returnDurationScale
    const returnEase = appearanceMotion.trackCardCommitEase
    const returnOvershoot = (onReturnComplete: () => void) => {
      if (trackCardReducedMotion) {
        trackCardOvershootAnimationRef.current = null
        trackCardOvershootX.set(0)
        if (trackCardRunIdRef.current === runId) onReturnComplete()
        return
      }
      const tail = createTrackCardOvershootReturn(
        trackCardOvershootX.get(), overshootCoverWidth, returnBaseSeconds, returnEase,
      )
      if (tail.durationSeconds <= 0) {
        trackCardOvershootAnimationRef.current = null
        trackCardOvershootX.set(0)
        if (trackCardRunIdRef.current === runId) onReturnComplete()
        return
      }
      trackCardOvershootAnimationRef.current = animate(trackCardOvershootX, 0, {
        duration: tail.durationSeconds,
        ease: tail.ease,
        onComplete: () => {
          if (trackCardRunIdRef.current !== runId) return
          trackCardOvershootAnimationRef.current = null
          onReturnComplete()
        },
      })
    }
    if (durationSeconds <= 0) {
      trackCardProgress.set(target)
      returnOvershoot(onComplete)
      return
    }
    let progressComplete = false
    let residualOvershootComplete = trackCardOvershootX.get() === 0
    if (overshootPx !== 0) {
      trackCardOvershootX.set(0)
      trackCardOvershootAnimationRef.current = animate(trackCardOvershootX, overshootPx, {
        duration: durationSeconds,
        ease: 'easeIn',
      })
    } else if (trackCardOvershootX.get() !== 0) {
      // An interrupted fast settle keeps its painted x until the pointer
      // handoff is known. Finish its theme tail alongside the new progress.
      returnOvershoot(() => {
        residualOvershootComplete = true
        if (progressComplete) onComplete()
      })
    }
    const controls = animate(trackCardProgress, target, {
      duration: durationSeconds,
      // Keep cancellation's decelerating return. Completed switches use the
      // theme curve for the shared geometry, opacity and ambient progress.
      ease: target === 0 ? (t: number) => 1 - (1 - t) ** 3 : commitEase,
      onComplete: () => {
        if (trackCardRunIdRef.current !== runId) return
        if (trackCardAnimationRef.current === controls) trackCardAnimationRef.current = null
        if (overshootPx === 0) {
          progressComplete = true
          if (residualOvershootComplete) onComplete()
          return
        }
        trackCardOvershootAnimationRef.current?.stop()
        returnOvershoot(onComplete)
      },
    })
    trackCardAnimationRef.current = controls
  }, [appearance.motion.durationScale, appearanceMotion.trackCardCommitDurationSeconds, appearanceMotion.trackCardCommitEase, stopTrackCardAnimation, trackCardOvershootX, trackCardProgress, trackCardReducedMotion])

  const runTrackCardSettle = useCallback((context: TrackCardSettleContext) => {
    trackCardSettleRef.current = context
    coverInteractionPhaseRef.current = 'settling'
    const distance = Math.abs(context.target - trackCardProgress.get())
    // Scaling a sub-threshold rollback by distance reduced it to 29–53 ms.
    // The release pose already encodes the traveled distance; animate that
    // pose all the way home on the cancellation timeline instead.
    const legacyDurationSeconds = context.target === 0
      ? context.durationSeconds * appearance.motion.durationScale
      : context.durationSeconds * Math.max(0.15, distance)
    const tail = context.target === 1 && !trackCardReducedMotion && !context.session.outgoingReturnToCenter
      ? createTrackCardMotionTail(trackCardProgress.get(), context.durationSeconds, appearanceMotion.trackCardCommitEase)
      : { durationSeconds: legacyDurationSeconds, ease: appearanceMotion.trackCardCommitEase }
    const dragDurationScale = context.session.kind === 'drag' && !trackCardReducedMotion
      ? appearanceMotion.trackDragDurationScale : 1
    const durationSeconds = tail.durationSeconds * dragDurationScale * (context.releaseTimeScale ?? 1)
    const overshootPx = context.target === 1 ? context.overshootPx ?? 0 : 0
    const overshootCoverWidth = context.overshootCoverWidth ?? trackCardCoverGeometry?.width ?? 0
    const returnDurationSeconds = trackCardReducedMotion ? 0 : createTrackCardOvershootReturn(
      overshootPx || trackCardOvershootX.get(), overshootCoverWidth,
      appearanceMotion.trackCardCommitDurationSeconds * appearance.motion.durationScale * dragDurationScale,
      appearanceMotion.trackCardCommitEase,
    ).durationSeconds
    // Retain the budget of the animation actually started. A theme change can
    // shorten the current configuration while this older settle is still live.
    context.watchdogBudgetMs = (overshootPx !== 0 && durationSeconds > 0
      ? durationSeconds + returnDurationSeconds
      : Math.max(durationSeconds, returnDurationSeconds)) * 1000 + 100
    animateTrackCardProgress(
      context.target,
      durationSeconds,
      () => {
        if (trackCardSettleRef.current !== context) return
        trackCardSettleRef.current = null
        coverInteractionPhaseRef.current = coverDragRef.current && !coverDragRef.current.released
          ? 'dragging' : 'idle'
        context.onComplete()
      },
      overshootPx,
      tail.ease,
      overshootCoverWidth,
      dragDurationScale,
    )
  }, [animateTrackCardProgress, appearance.motion.durationScale, appearanceMotion.trackCardCommitDurationSeconds, appearanceMotion.trackCardCommitEase, appearanceMotion.trackDragDurationScale, trackCardCoverGeometry?.width, trackCardOvershootX, trackCardProgress, trackCardReducedMotion])

  const hardResetTrackCardInteraction = useCallback(() => {
    clearCoverPress()
    const gesture = coverDragRef.current
    coverDragRef.current = null
    if (gesture) {
      gesture.released = true
      if (gesture.captureElement.hasPointerCapture(gesture.pointerId)) {
        gesture.captureElement.releasePointerCapture(gesture.pointerId)
      }
    }
    const tokenId = gesture?.token?.id ?? trackCardPreviewToken?.id
    if (tokenId !== undefined) discardTrackPreview?.(tokenId)
    finishRetiringTrackCard()
    stopTrackCardAnimation()
    trackCardSettleRef.current = null
    suppressCoverClickRef.current = false
    setCoverDragActive(false)
    coverInteractionPhaseRef.current = 'idle'
    setMoreMenuOpen(false)
    setTrackCardPreviewToken(null)
    publishTrackCardSession(null)
    trackCardProgress.set(0)
    trackCardOvershootX.set(0)
  }, [clearCoverPress, discardTrackPreview, finishRetiringTrackCard, publishTrackCardSession, stopTrackCardAnimation, trackCardPreviewToken?.id, trackCardOvershootX, trackCardProgress])

  const prepareMoreNavigationRef = useRef(playback.moreActions?.onPrepareNavigation)
  useLayoutEffect(() => { prepareMoreNavigationRef.current = playback.moreActions?.onPrepareNavigation }, [playback.moreActions?.onPrepareNavigation])
  const handleMoreOpenChange = useCallback((open: boolean) => {
    if (open) hardResetTrackCardInteraction()
    if (open) prepareMoreNavigationRef.current?.()
    setMoreMenuOpen(open)
  }, [hardResetTrackCardInteraction])
  const runCoverAction = useCallback((action: string) => {
    if (action === '收起播放页') collapsePlayer()
    else if (action === '更多操作') handleMoreOpenChange(true)
    else if (action === '打开歌词') {
      hardResetTrackCardInteraction()
      setLyricsOpen(true)
    }
  }, [collapsePlayer, handleMoreOpenChange, hardResetTrackCardInteraction])
  const consumeMetadataPointer = useCallback((pointer: { pointerId: number; pointerType: string }) => {
    consumedCoverPointerRef.current = pointer
  }, [])

  useEffect(() => {
    const frameId = requestAnimationFrame(() => {
      const previous = observedTrackContextRef.current
      const current = latestTrackContextRef.current
      observedTrackContextRef.current = {
        trackId: current.trackId,
        sequence: current.sequence,
      }
      if (previous.trackId === current.trackId && previous.sequence === current.sequence) return
      const isNavigationTransition = Boolean(
        current.intent
        && current.intent.targetTrackId === current.trackId
        && current.intent.sequence === current.sequence,
      )
      if (!isNavigationTransition) hardResetTrackCardInteraction()
    })
    return () => cancelAnimationFrame(frameId)
  }, [
    hardResetTrackCardInteraction,
    playback.selectionActivitySequence,
    playback.selectionVisualIntent,
    track?.id,
  ])

  const discardCoverDrag = useCallback((animateBack = true) => {
    const gesture = coverDragRef.current
    if (gesture?.deferredHandoff) {
      // The pointer never became a drag, so it never acquired the old pair.
      // Releasing it must not stop or rewind the committed settle.
      coverDragRef.current = null
      gesture.released = true
      if (gesture.captureElement.hasPointerCapture(gesture.pointerId)) {
        gesture.captureElement.releasePointerCapture(gesture.pointerId)
      }
      setCoverDragActive(false)
      suppressCoverClickRef.current = false
      coverInteractionPhaseRef.current = trackCardSettleRef.current ? 'settling' : 'idle'
      return
    }
    const session = trackCardSessionRef.current
    // A released pointer is no longer a live gesture, but its painted pair
    // still owns progress until the rollback reaches zero. Capture that
    // ownership before clearing the pointer ref/released flag below.
    const canAnimateBack = Boolean(
      animateBack
      && gesture?.targetReady
      && gesture.token
      && session?.kind === 'drag'
      && session.key === `drag:${gesture.token.id}`
      && session.direction === gesture.direction
      && artworkSlotsRef.current.some((layer) => layer?.id === session.outgoingLayerId
        && layer.phase === 'active' && layer.track.id === gesture.originTrackId)
      && artworkSlotsRef.current.some((layer) => layer?.id === session.incomingLayerId
        && layer.phase === 'preview' && layer.previewTokenId === gesture.token?.id),
    )
    coverDragRef.current = null
    setCoverDragActive(false)
    suppressCoverClickRef.current = false
    if (!gesture) return
    gesture.released = true
    if (coverPressRef.current?.pointerId !== gesture.pointerId && gesture.captureElement.hasPointerCapture(gesture.pointerId)) {
      gesture.captureElement.releasePointerCapture(gesture.pointerId)
    }
    const cleanup = () => {
      if (gesture.token) discardTrackPreview?.(gesture.token.id)
      const waitingRollbackGesture = coverDragRef.current?.interruptedRollbackTokenId === gesture.token?.id
        ? coverDragRef.current : null
      if (waitingRollbackGesture) waitingRollbackGesture.interruptedRollbackTokenId = null
      suppressCoverClickRef.current = false
      if (gesture.handoffPose && canResumeInterruptedSettle(gesture.interruptedSettle)) {
        setTrackCardPreviewToken((current) => current?.id === gesture.token?.id ? null : current)
        trackCardOvershootX.set(gesture.interruptedOvershootX)
        publishTrackCardSession(gesture.interruptedSettle!.session)
        trackCardProgress.set(gesture.handoffPose.sessionProgress)
        runTrackCardSettle(gesture.interruptedSettle!)
        return
      }
      const clearSession = () => {
        // Drop render roles before resetting the shared MotionValue.
        flushSync(() => {
          setTrackCardPreviewToken((current) => current?.id === gesture.token?.id ? null : current)
          if (trackCardSessionRef.current) publishTrackCardSession(null)
        })
        trackCardProgress.set(0)
        trackCardOvershootX.set(0)
        boundaryPillRawProgress.set(0)
        if (waitingRollbackGesture && coverDragRef.current === waitingRollbackGesture) {
          waitingRollbackGesture.deferredHandoff = false
        }
        coverInteractionPhaseRef.current = coverDragRef.current && !coverDragRef.current.released
          ? 'dragging' : 'idle'
      }
      const activeLayer = artworkSlotsRef.current.find((layer) => layer?.id === gesture.handoffLayerId
        && layer.phase === 'active' && layer.track.id === gesture.originTrackId)
      if (gesture.handoffPose && activeLayer) {
        // The old incoming card was caught before it reached the centre.
        // Rolling the new drag back to zero only reaches that captured pose;
        // give the card its remaining trip home before dropping its role.
        const recenterSession: TrackCardTransitionSession = {
          key: `recenter:${gesture.gestureId}`,
          outgoingLayerId: activeLayer.id,
          incomingLayerId: -1,
          direction: gesture.direction ?? 1,
          kind: 'drag',
          outgoingHandoff: gesture.handoffPose,
          outgoingReturnToCenter: true,
        }
        flushSync(() => {
          setTrackCardPreviewToken((current) => current?.id === gesture.token?.id ? null : current)
          publishTrackCardSession(recenterSession)
        })
        trackCardProgress.set(0)
        trackCardOvershootX.set(0)
        runTrackCardSettle({
          session: recenterSession,
          target: 1,
          durationSeconds: trackCardReducedMotion ? 0 : TRACK_CARD_RECENTER_SECONDS,
          onComplete: clearSession,
        })
        return
      }
      clearSession()
    }
    if (canAnimateBack && session) {
      animate(boundaryPillRawProgress, 0, { duration: trackCardReducedMotion ? 0 : TRACK_CARD_CANCEL_SECONDS })
      runTrackCardSettle({
        session,
        target: 0,
        durationSeconds: trackCardReducedMotion ? 0 : TRACK_CARD_CANCEL_SECONDS,
        onComplete: cleanup,
      })
    } else {
      boundaryPillRawProgress.set(0)
      stopTrackCardAnimation()
      trackCardSettleRef.current = null
      cleanup()
    }
  }, [boundaryPillRawProgress, canResumeInterruptedSettle, discardTrackPreview, publishTrackCardSession, runTrackCardSettle, stopTrackCardAnimation, trackCardOvershootX, trackCardProgress, trackCardReducedMotion])

  const commitCoverDrag = useCallback((gesture: CoverDragGesture, releaseVelocityX: number) => {
    const activeSession = trackCardSessionRef.current
    const token = gesture.token
    if (
      !token || !gesture.direction || token.direction !== gesture.direction
      || token.originTrackId !== latestTrackContextRef.current.trackId
      || (gesture.targetReady
        ? activeSession?.kind !== 'drag' || activeSession.key !== `drag:${token.id}`
          || activeSession.direction !== gesture.direction
        : token.crossesCategoryBoundary)
    ) {
      discardCoverDrag(false)
      return
    }
    coverDragRef.current = null
    setCoverDragActive(false)
    boundaryPillRawProgress.set(0)
    const accepted = commitTrackPreview?.(token.id, (intent) => {
      if (gesture.targetReady && !token.crossesCategoryBoundary && intent.previewTokenId === token.id
        && commitPaintedPreview(intent)) setTrackCardPreviewToken(null)
    }) ?? false
    if (isPlayerDragDiagnosticsRecording()) recordPlayerDragDiagnostic('drag.commit', { gestureId: gesture.gestureId, tokenId: token.id, accepted })
    if (!accepted) {
      coverDragRef.current = gesture
      discardCoverDrag(true)
      return
    }
    setDeferredLyricsTrackId(token.targetTrackId)
    const nextPress = coverPressRef.current
    if (nextPress?.originTrackId === gesture.originTrackId) nextPress.originTrackId = token.targetTrackId
    if (!gesture.targetReady || !activeSession) {
      // Selection is independent of canvas availability. Relinquish the
      // unpainted pair so the normal navigation transition owns the new
      // artwork when it arrives. Never animate an unresolved placeholder.
      committedTrackCardPreviewRef.current = null
      setTrackCardPreviewToken(null)
      publishTrackCardSession(null)
      coverInteractionPhaseRef.current = 'idle'
      return
    }
    committedTrackCardPreviewRef.current = { session: activeSession, token }
    if (token.crossesCategoryBoundary) {
      setCommittedBoundaryTokenId(token.id)
    }
    const interruptedOutgoingId = gesture.interruptedSettle?.session.outgoingLayerId
    if (interruptedOutgoingId !== undefined && interruptedOutgoingId !== activeSession.outgoingLayerId) {
      completeTrackCardExit(interruptedOutgoingId)
    }
    runTrackCardSettle({
      session: activeSession,
      target: 1,
      durationSeconds: trackCardReducedMotion ? 0.08 : appearanceMotion.trackCardCommitDurationSeconds,
      releaseTimeScale: trackCardReducedMotion || token.crossesCategoryBoundary
        ? 1 : trackCardReleaseTimeScale(-releaseVelocityX * gesture.direction / gesture.coverWidth),
      overshootPx: !trackCardReducedMotion && -releaseVelocityX * gesture.direction >= gesture.coverWidth * TRACK_CARD_OVERSHOOT_WIDTHS_PER_SECOND
        ? -gesture.direction * gesture.coverWidth * TRACK_CARD_OVERSHOOT_WIDTH
        : 0,
      overshootCoverWidth: gesture.coverWidth,
      onComplete: () => {
        // Keep the completed pose until React has committed removal of the
        // exiting layer. The stale-session effect clears the session and
        // resets progress on the following frame, after the old DOM subscriber
        // can no longer jump back to its progress=0 pose.
        completeTrackCardExit(activeSession.outgoingLayerId)
      },
    })
  }, [appearanceMotion.trackCardCommitDurationSeconds, boundaryPillRawProgress, commitPaintedPreview, commitTrackPreview, completeTrackCardExit, discardCoverDrag, publishTrackCardSession, runTrackCardSettle, trackCardReducedMotion])

  const startCoverDrag = useCallback((event: CoverPressGesture) => {
    const coverFrame = (event.target as HTMLElement).closest<HTMLElement>('.cover-frame')
    if (
      event.button !== 0
      || !track
      || !prepareTrackPreview
      || !trackCardGeometryReady
      || !coverFrame
      || !event.currentTarget.contains(coverFrame)
      || (event.target as HTMLElement).closest('button:not(.cover-collapse-button), [role="button"]:not(.cover-collapse-button), a, input')
    ) {
      if (isPlayerDragDiagnosticsRecording()) recordPlayerDragDiagnostic('drag.start.rejected', {
        reason: event.button !== 0 ? 'button' : !track ? 'no-track' : !prepareTrackPreview ? 'no-prepare' : !trackCardGeometryReady ? 'geometry' : !coverFrame ? 'no-frame' : !event.currentTarget.contains(coverFrame) ? 'detached-frame' : 'interactive-target',
        logicalId: playerDragDiagnosticId(track?.id), targetConnected: (event.target as HTMLElement).isConnected,
        frameConnected: coverFrame?.isConnected ?? false, deckConnected: event.currentTarget.isConnected,
      })
      return
    }
    // A previous flick may have committed before its artwork is active.
    // Prepare from the logical cursor now, but only pair matching layers.
    const intent = latestTrackContextRef.current.intent
    if (!artworkSlots.some((layer) => layer?.phase === 'active' && layer.track.id === track.id)
      && !(intent?.previewTokenId != null && intent.targetTrackId === track.id
        && intent.sequence === latestTrackContextRef.current.sequence)) {
      if (isPlayerDragDiagnosticsRecording()) recordPlayerDragDiagnostic('drag.start.rejected', { reason: 'active-logical-mismatch', logicalId: playerDragDiagnosticId(track.id), activeIds: artworkSlots.filter(layer => layer?.phase === 'active').map(layer => playerDragDiagnosticId(layer?.track.id)) })
      return
    }
    let interruptedSession = trackCardSessionRef.current
    let interruptedSettle = trackCardSettleRef.current
    const interruptedProgress = trackCardProgress.get()
    // A press during rollback has not chosen a new drag yet. Keep the old
    // pair moving until the pointer crosses the lock threshold, then hand its
    // current pose to the new gesture instead of snapping progress to zero.
    const interruptedRollbackTokenId = interruptedSettle?.target === 0
      && interruptedSettle.session === interruptedSession
      && trackCardPreviewToken
      && interruptedSession?.key === `drag:${trackCardPreviewToken.id}`
      && artworkSlots.some((layer) => layer?.id === interruptedSession?.outgoingLayerId
        && layer?.phase === 'active' && layer.track.id === track.id)
      && artworkSlots.some((layer) => layer?.id === interruptedSession?.incomingLayerId
        && layer?.phase === 'preview' && layer.previewTokenId === trackCardPreviewToken.id)
      ? trackCardPreviewToken.id : null
    const deferredHandoff = Boolean(interruptedSession && (
      canResumeInterruptedSettle(interruptedSettle)
      || interruptedRollbackTokenId !== null
      || (interruptedSession.outgoingReturnToCenter
        && artworkSlots.some((layer) => layer?.id === interruptedSession?.outgoingLayerId
          && layer?.phase === 'active' && layer.track.id === track.id))
    ))
    if (interruptedSession && !deferredHandoff) {
      const outgoingIsExiting = artworkSlots.some((layer) => (
        layer?.id === interruptedSession?.outgoingLayerId && layer?.phase === 'exiting'
      ))
      // A completed settle clears its context before React necessarily removes
      // the outgoing layer. Retire that session synchronously before the new
      // gesture is allowed to reset the shared MotionValue; otherwise the old
      // outgoing subscriber still has a role and jumps back to progress zero.
      stopTrackCardAnimation()
      const completedOutgoingLayerId = interruptedSession.outgoingLayerId
      flushSync(() => {
        if (outgoingIsExiting) completeTrackCardExit(completedOutgoingLayerId)
        publishTrackCardSession(null)
        setTrackCardPreviewToken(null)
      })
      trackCardProgress.set(0)
      trackCardOvershootX.set(0)
      interruptedSession = null
      interruptedSettle = null
    }
    const plane = coverFrame.closest<HTMLElement>('.track-card-plane')
    const planeLayerId = Number.parseInt(plane?.dataset.trackCardLayerId ?? '', 10)
    const handoffLayerId = Number.isInteger(planeLayerId) ? planeLayerId : null
    const handoffRole: TrackCardRole | null = interruptedSession && handoffLayerId !== null
      ? interruptedSession.outgoingLayerId === handoffLayerId
        ? 'outgoing'
        : interruptedSession.incomingLayerId === handoffLayerId ? 'incoming' : null
      : null
    const regularHandoffPose = handoffRole && interruptedSession && trackCardCoverGeometry
      ? getTrackCardPose(
          handoffRole,
          interruptedSession.direction,
          interruptedProgress,
          trackCardCoverGeometry.width,
          trackCardReducedMotion,
          trackCardCoverGeometry.height,
          trackCardCoverGeometry.perspective,
        )
      : null
    const handoffPose = regularHandoffPose && handoffRole && interruptedSession
      ? {
          pose: handoffRole === 'outgoing' && interruptedSession.outgoingHandoff
            ? mixTrackCardPose(interruptedSession.outgoingHandoff.pose, regularHandoffPose, interruptedProgress)
            : handoffRole === 'incoming'
              ? { ...regularHandoffPose, xPx: regularHandoffPose.xPx + trackCardOvershootX.get() }
              : regularHandoffPose,
          opacity: handoffRole === 'outgoing' && interruptedSession.outgoingHandoff
            ? interruptedSession.outgoingHandoff.opacity
              + (getTrackCardOpacity(handoffRole, interruptedProgress) - interruptedSession.outgoingHandoff.opacity)
                * interruptedProgress
            : getTrackCardOpacity(handoffRole, interruptedProgress),
          sessionProgress: interruptedProgress,
        } satisfies TrackCardHandoffPose
      : null
    // A press is not yet a new drag. Let the committed A→B animation finish
    // unless this pointer actually crosses the direction lock threshold.
    if (!deferredHandoff) stopTrackCardAnimation()
    // The deck survives preview insertion and active/incoming phase changes.
    // Keeping capture here prevents a layer hand-off from terminating the
    // gesture merely because the card subtree changed its interaction role.
    event.currentTarget.setPointerCapture(event.pointerId)
    lastCoverDragGestureId += 1
    coverDragRef.current = {
      gestureId: lastCoverDragGestureId,
      revision: 0,
      pointerId: event.pointerId,
      pointerType: event.pointerType,
      captureElement: event.currentTarget,
      originTrackId: track.id,
      startX: event.clientX,
      latestX: event.clientX,
      latestAt: event.timeStamp,
      samples: [{ clientX: event.clientX, at: event.timeStamp }],
      velocityX: 0,
      coverWidth: Math.max(1, trackCardCoverGeometry?.width ?? coverFrame.offsetWidth),
      direction: null,
      token: null,
      progress: 0,
      signedProgress: 0,
      moved: false,
      released: false,
      captureRecoveryAttempts: 0,
      deferredHandoff,
      interruptedRollbackTokenId,
      interruptedSettle: canResumeInterruptedSettle(interruptedSettle)
        ? { ...interruptedSettle!, overshootPx: 0 }
        : null,
      interruptedOvershootX: trackCardOvershootX.get(),
      handoffLayerId,
      handoffPose: deferredHandoff ? null : handoffPose,
      targetReady: false,
    }
    if (isPlayerDragDiagnosticsRecording()) recordPlayerDragDiagnostic('drag.start.accepted', { gestureId: lastCoverDragGestureId, logicalId: playerDragDiagnosticId(track.id), pointerId: event.pointerId, width: coverDragRef.current.coverWidth, deferredHandoff })
    coverInteractionPhaseRef.current = 'dragging'
    suppressCoverClickRef.current = false
  }, [artworkSlots, canResumeInterruptedSettle, completeTrackCardExit, prepareTrackPreview, publishTrackCardSession, stopTrackCardAnimation, track, trackCardCoverGeometry, trackCardGeometryReady, trackCardOvershootX, trackCardPreviewToken, trackCardProgress, trackCardReducedMotion])

  const handleCoverPointerDown = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement
    let stableInputRegion = target.closest<HTMLElement>('.cover-input-region')
    // During a flip the transparent part of a moving plane can intercept
    // a press over the resting cover. Only accept bare plane hits inside
    // that rectangle, never the metadata or controls alongside it.
    if (target.matches('.track-card-content, .track-card-plane')) {
      const region = event.currentTarget.querySelector<HTMLElement>('.cover-input-region')
      const bounds = region?.getBoundingClientRect()
      if (bounds && event.clientX >= bounds.left && event.clientX <= bounds.right
        && event.clientY >= bounds.top && event.clientY <= bounds.bottom) stableInputRegion = region
    }
    const coverFrame = target.closest<HTMLElement>('.cover-frame')
      ?? (stableInputRegion ? event.currentTarget.querySelector<HTMLElement>('.track-card-plane[data-track-card-phase="active"] .cover-frame')
        ?? event.currentTarget.querySelector<HTMLElement>('.cover-frame') : null)
    if (event.button !== 0 || !event.isPrimary || !track || !coverFrame
      || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey
      || event.pointerType === 'mouse' && event.buttons !== 1
      || !event.currentTarget.contains(coverFrame)
      || target.closest('button:not(.cover-collapse-button), [role="button"]:not(.cover-collapse-button), a, input')
      || coverPressRef.current || (coverDragRef.current && !coverDragRef.current.released)) {
      if (isPlayerDragDiagnosticsRecording()) recordPlayerDragDiagnostic('press.rejected', { reason: event.button !== 0 ? 'button' : !event.isPrimary ? 'non-primary' : !track ? 'no-track' : !coverFrame ? 'no-frame' : event.ctrlKey || event.metaKey || event.altKey || event.shiftKey ? 'modifier' : event.pointerType === 'mouse' && event.buttons !== 1 ? 'mouse-buttons' : !event.currentTarget.contains(coverFrame) ? 'detached-frame' : coverPressRef.current ? 'existing-press' : coverDragRef.current && !coverDragRef.current.released ? 'existing-drag' : 'interactive-target', pointerId: event.pointerId, logicalId: playerDragDiagnosticId(track?.id) })
      return
    }
    // Tracking a press must not change layout ownership, stop a settle, or
    // mount a preview. Only a deliberate horizontal drag acquires those.
    coverPressRef.current = {
      timeStamp: event.timeStamp,
      pointerId: event.pointerId, pointerType: event.pointerType, button: event.button,
      clientX: event.clientX, clientY: event.clientY, target: stableInputRegion ? coverFrame : target, currentTarget: event.currentTarget,
      coverFrame, coverBounds: (stableInputRegion ?? coverFrame).getBoundingClientRect(), originTrackId: track.id, tapEligible: true,
    }
    const press = coverPressRef.current
    if (isPlayerDragDiagnosticsRecording()) recordPlayerDragDiagnostic('press.accepted', { pointerId: press.pointerId, pointerType: press.pointerType, logicalId: playerDragDiagnosticId(track.id), x: press.clientX, y: press.clientY, frameConnected: coverFrame.isConnected, ...playerDragDiagnosticInteractionFacts(event.target) })
    const hold = gestureAction(displaySettings, '封面长按')
    if (hold !== '禁用' && !playlist.isOpen && !searchOpen && !moreMenuOpen && !playback.moreActions?.disabled && !playback.isAudioBusy && !playback.isSelectionPending
      && !playback.isTransportBusy && timeline.interaction !== 'seeking' && !trackCardSessionRef.current) press.timer = setTimeout(() => {
      if (coverPressRef.current !== press || !press.tapEligible
        || trackCardSessionRef.current
        || press.originTrackId !== latestTrackContextRef.current.trackId
        || !press.currentTarget.isConnected || document.hidden) return
      consumedCoverPointerRef.current = { pointerId: press.pointerId, pointerType: press.pointerType }
      clearCoverPress()
      runCoverAction(hold)
    }, holdDelay(displaySettings))
    event.currentTarget.setPointerCapture(event.pointerId)
  }, [displaySettings, clearCoverPress, runCoverAction, track, playlist.isOpen, searchOpen, moreMenuOpen, playback.moreActions?.disabled, playback.isAudioBusy, playback.isSelectionPending, playback.isTransportBusy, timeline.interaction])

  const attachDragPreview = useCallback((
    token: TrackCardPreviewToken,
    outgoing: ArtworkVisualLayer | null | undefined,
    incoming: ArtworkVisualLayer | null | undefined,
  ) => {
    const gesture = coverDragRef.current
    if (
      !gesture
      || gesture.released
      || !outgoing
      || outgoing.track.id !== gesture.originTrackId
      || !incoming
      || gesture.token?.id !== token.id
      || gesture.direction !== token.direction
      || gesture.token.direction !== gesture.direction
      || gesture.token.originTrackId !== gesture.originTrackId
    ) return
    // The last incoming card keeps travelling on the retiring animation
    // while the new preview loads. Sample its live pose at handoff.
    const retiring = retiringTrackCardSessionRef.current
    if (!gesture.targetReady && retiring?.incomingLayerId === outgoing.id && trackCardCoverGeometry) {
      const progress = retiringTrackCardProgress.get()
      if (!trackCardReducedMotion && !token.crossesCategoryBoundary && retiring.direction === token.direction) {
        // The two live timelines drive the shared layer through the centre.
        gesture.handoffPose = null
      } else if (!trackCardReducedMotion && !token.crossesCategoryBoundary
        && retiring.direction !== token.direction && retiring.outgoingLayerId === incoming.id) {
        gesture.reverseStart = 1 - progress
        gesture.handoffPose = null
      } else {
        gesture.handoffPose = {
          pose: getTrackCardPose('incoming', retiring.direction, progress, trackCardCoverGeometry.width,
            trackCardReducedMotion, trackCardCoverGeometry.height, trackCardCoverGeometry.perspective),
          opacity: getTrackCardOpacity('incoming', progress),
          sessionProgress: progress,
        }
      }
    }
    const session: TrackCardTransitionSession = {
      key: `drag:${token.id}`,
      outgoingLayerId: outgoing.id,
      incomingLayerId: incoming.id,
      direction: token.direction,
      kind: 'drag',
      outgoingHandoff: gesture.handoffPose ?? undefined,
    }
    const activeSession = trackCardSessionRef.current
    const sessionIsCurrent = Boolean(
      activeSession
      && activeSession.key === session.key
      && activeSession.outgoingLayerId === session.outgoingLayerId
      && activeSession.incomingLayerId === session.incomingLayerId
      && activeSession.direction === session.direction
      && activeSession.kind === session.kind,
    )
    // Resource refreshes can rerun this layout effect for the same painted
    // pair. Resetting an already live gesture would jump its progress to zero.
    if (gesture.targetReady && sessionIsCurrent) return
    // The pointer handoff already initialized the shared MotionValues before
    // this preview can paint. A layout effect cannot flush React's pending
    // session update; writing progress here would notify the old DOM roles.
    if (!sessionIsCurrent) publishTrackCardSession(session)
    // The pointer has kept moving while the target canvas was prepared. Keep
    // the displacement from pointerdown: rebasing startX here makes a slow
    // drag lose most of its distance and fail the release threshold.
    gesture.targetReady = true
    if (isPlayerDragDiagnosticsRecording()) recordPlayerDragDiagnostic('drag.target-ready', { gestureId: gesture.gestureId, tokenId: gesture.token?.id ?? null, outgoingLayerId: outgoing.id, incomingLayerId: incoming.id })
    const crossesCategoryBoundary = Boolean(gesture.token?.crossesCategoryBoundary)
    const boundaryResistance = crossesCategoryBoundary
      ? TRACK_CARD_CATEGORY_BOUNDARY_RESISTANCE
      : 1
    const maxProgress = crossesCategoryBoundary
      ? TRACK_CARD_CATEGORY_BOUNDARY_MAX_PROGRESS
      : TRACK_CARD_MAX_VIEWPORT_POSITION
    gesture.signedProgress = Math.min(maxProgress, Math.max(-maxProgress,
      ((gesture.startX - gesture.latestX) * boundaryResistance) / (gesture.coverWidth * TRACK_CARD_TRAVEL_WIDTH),
    ))
    gesture.progress = Math.abs(gesture.signedProgress)
    boundaryPillRawProgress.set(
      crossesCategoryBoundary && gesture.direction
        ? Math.max(0, ((gesture.startX - gesture.latestX) * gesture.direction * boundaryResistance) / (gesture.coverWidth * TRACK_CARD_TRAVEL_WIDTH))
        : 0,
    )
    // Painting the target is not a pointer sample. Preserve the last
    // movement's velocity and timestamp for a quick release.
  }, [boundaryPillRawProgress, publishTrackCardSession, retiringTrackCardProgress, trackCardCoverGeometry, trackCardReducedMotion])

  // Called inside the direction-lock commit. A hydrated neighbour can take
  // ownership immediately, without rendering a pending pair for one frame.
  const beginDragPreview = useCallback((gesture: CoverDragGesture, requestedDirection: -1 | 1) => {
    if (useDragMemoryTarget) setHasDraggedCover(true)
    setCoverDragActive(true)
    gesture.moved = true
    suppressCoverClickRef.current = true
    // The direction can lock before the adjacent real cover is painted.
    // Keep the current card at rest; there is no outgoing-only drag session.
    gesture.signedProgress = 0
    gesture.progress = 0
    const { revision, gestureId } = gesture
    if (isPlayerDragDiagnosticsRecording()) recordPlayerDragDiagnostic('preview.request', { gestureId, revision, direction: requestedDirection, originId: playerDragDiagnosticId(gesture.originTrackId) })
    const accept = (token: TrackCardPreviewToken | null) => {
      const activeGesture = coverDragRef.current
      const requestIsCurrent = Boolean(
        activeGesture
        && activeGesture.gestureId === gestureId
        && activeGesture.revision === revision
        && (!activeGesture.released || activeGesture.pendingFlick)
        && activeGesture.direction === requestedDirection
        && activeGesture.originTrackId === gesture.originTrackId,
      )
      if (isPlayerDragDiagnosticsRecording()) recordPlayerDragDiagnostic('preview.result', { gestureId, revision, current: requestIsCurrent, tokenId: token?.id ?? null, direction: token?.direction ?? null, originId: playerDragDiagnosticId(token?.originTrackId), targetId: playerDragDiagnosticId(token?.track.id) })
      if (!requestIsCurrent) {
        if (token) discardTrackPreview?.(token.id)
        return
      }
      if (!token) {
        return
      }
      if (
        token.direction !== requestedDirection
        || token.originTrackId !== gesture.originTrackId
      ) {
        discardTrackPreview?.(token.id)
        return
      }
      gesture.token = token
      if (gesture.pendingFlick) {
        if (performance.now() <= gesture.pendingFlick.deadline) commitCoverDrag(gesture, 0)
        else discardCoverDrag(false)
        return
      }
      // A painted neighbour can take its drag role in the same commit as
      // the token. Cold previews still wait for the canvas readiness effect.
      setTrackCardPreviewToken(token)
      const retiring = retiringTrackCardSessionRef.current
      const reversingLayerId = retiring && retiring.direction !== requestedDirection && !token.crossesCategoryBoundary
        ? retiring.outgoingLayerId : undefined
      const incoming = bindPaintedPreview(token, reversingLayerId)
      if (incoming) {
        const outgoing = artworkSlotsRef.current.find((layer) => layer?.phase === 'active')
        attachDragPreview(token, outgoing, incoming)
      }
    }
    const preview = prepareTrackPreview?.(requestedDirection)
    if (!preview) return
    if ('then' in preview) void preview.then(token => flushSync(() => accept(token)))
    else accept(preview)
  }, [attachDragPreview, bindPaintedPreview, commitCoverDrag, discardCoverDrag, discardTrackPreview, prepareTrackPreview, useDragMemoryTarget])

  const handleCoverPointerMove = useCallback((event: CoverPointerSample) => {
    if (isPlayerDragDiagnosticsRecording() && performance.now() - diagnosticPointerSampleAtRef.current >= 75) {
      diagnosticPointerSampleAtRef.current = performance.now()
      recordPlayerDragDiagnostic('pointer.move', { pointerId: event.pointerId, x: event.clientX, y: event.clientY, phase: coverInteractionPhaseRef.current, press: Boolean(coverPressRef.current), drag: Boolean(coverDragRef.current), released: coverDragRef.current?.released ?? false, targetReady: coverDragRef.current?.targetReady ?? false, direction: coverDragRef.current?.direction ?? null, progress: coverDragRef.current?.progress ?? 0 })
    }
    const press = coverPressRef.current
    if (press?.pointerId === event.pointerId) {
      const dx = Math.abs(event.clientX - press.clientX)
      const dy = Math.abs(event.clientY - press.clientY)
      const intentDistance = press.pointerType === 'touch' ? COVER_TOUCH_DRAG_INTENT_PX : TRACK_CARD_DRAG_LOCK_PX
      if (Math.hypot(dx, dy) >= intentDistance) { press.tapEligible = false; clearTimeout(press.timer) }
      if (swipeEnabled && dy >= intentDistance && dy >= dx * 1.4) press.vertical = true
      if (press.vertical || !horizontalEnabled || dx < intentDistance || dx <= dy) return
      if (coverDragRef.current?.pendingFlick) return
      coverPressRef.current = null
      clearTimeout(press.timer)
      // Finishing the previous transition can remount the cover between
      // pointerdown and direction lock. The deck still owns this pointer.
      if (press.originTrackId !== latestTrackContextRef.current.trackId) return
      if (!press.currentTarget.contains(press.coverFrame)
        || !press.coverFrame.closest('.track-card-plane[data-track-card-phase="active"]')) {
        if (!press.currentTarget.hasPointerCapture(press.pointerId)) return
        const frame = press.currentTarget.querySelector<HTMLElement>('.track-card-plane[data-track-card-phase="active"] .cover-frame')
        if (!frame) return
        press.coverFrame = frame
        press.target = frame
      }
      startCoverDrag(press)
    }
    const gesture = coverDragRef.current
    if (
      coverInteractionPhaseRef.current !== 'dragging'
      || !gesture
      || gesture.pointerId !== event.pointerId
      || gesture.released
    ) return
    const crossesCategoryBoundary = Boolean(gesture.token?.crossesCategoryBoundary)
    const boundaryResistance = crossesCategoryBoundary
      ? TRACK_CARD_CATEGORY_BOUNDARY_RESISTANCE
      : 1
    const maxProgress = crossesCategoryBoundary
      ? TRACK_CARD_CATEGORY_BOUNDARY_MAX_PROGRESS
      : TRACK_CARD_MAX_VIEWPORT_POSITION
    const sample = { clientX: event.clientX, at: event.timeStamp }
    const integrated = integrateTrackCardPointer({
      latestX: gesture.latestX,
      latestAt: gesture.latestAt,
      viewportPosition: gesture.signedProgress,
    }, sample, gesture.coverWidth, boundaryResistance, maxProgress)
    gesture.velocityX = recordTrackCardVelocity(gesture.samples, sample)
    gesture.latestX = integrated.latestX
    gesture.latestAt = integrated.latestAt
    const directionPosition = gesture.direction && !gesture.targetReady
      ? Math.min(0.96, Math.max(-0.96, (gesture.startX - event.clientX) / (gesture.coverWidth * TRACK_CARD_TRAVEL_WIDTH)))
      : integrated.viewportPosition
    if (gesture.targetReady || !gesture.direction) {
      gesture.signedProgress = integrated.viewportPosition
      gesture.progress = Math.abs(gesture.signedProgress)
    }
    const nextDirection = trackCardDirection(
      directionPosition,
      gesture.coverWidth,
      TRACK_CARD_DRAG_LOCK_PX,
    )

    if (nextDirection && gesture.deferredHandoff) {
      const oldSession = trackCardSessionRef.current
      // On the third flick the second pair can still be sharing the first
      // pair's timeline. Transfer the displayed position, not its raw target.
      const oldProgress = joinsPreviousPair(retiringTrackCardSessionRef.current, oldSession, trackCardReducedMotion)
        ? Math.max(0, joinedTrackCardProgress(retiringTrackCardProgress.get(), trackCardProgress.get()))
        : trackCardProgress.get()
      const currentLayer = artworkSlotsRef.current.find((layer) => (
        layer?.phase === 'active' && layer.track.id === gesture.originTrackId
      ))
      const oldOutgoing = artworkSlotsRef.current.find((layer) => layer?.id === oldSession?.outgoingLayerId)
      const oldRole: TrackCardRole | null = currentLayer && oldSession
        ? oldSession.incomingLayerId === currentLayer.id ? 'incoming'
          : oldSession.outgoingLayerId === currentLayer.id ? 'outgoing' : null
        : null
       const regularPose = oldRole && oldSession && trackCardCoverGeometry
         ? getTrackCardPose(
             oldRole, oldSession.direction,
             oldRole === 'outgoing' && oldSession.outgoingReturnToCenter ? 0 : oldProgress,
            trackCardCoverGeometry.width, trackCardReducedMotion,
            trackCardCoverGeometry.height, trackCardCoverGeometry.perspective,
          )
        : null
      gesture.handoffPose = regularPose && oldRole && oldSession
        ? {
            pose: oldRole === 'outgoing' && oldSession.outgoingHandoff
              ? mixTrackCardPose(oldSession.outgoingHandoff.pose, regularPose, oldProgress)
              : oldRole === 'incoming'
                ? { ...regularPose, xPx: regularPose.xPx + trackCardOvershootX.get() }
                : regularPose,
             opacity: oldRole === 'outgoing' && oldSession.outgoingHandoff
               ? oldSession.outgoingHandoff.opacity
                 + ((oldSession.outgoingReturnToCenter ? 1 : getTrackCardOpacity(oldRole, oldProgress))
                   - oldSession.outgoingHandoff.opacity) * oldProgress
               : getTrackCardOpacity(oldRole, oldProgress),
            sessionProgress: oldProgress,
          }
        : null
      gesture.handoffLayerId = currentLayer?.id ?? null
      const retiringTimeScale = gesture.interruptedSettle?.releaseTimeScale ?? 1
      gesture.interruptedSettle = null
      gesture.deferredHandoff = false
      stopTrackCardAnimation()
      finishRetiringTrackCard()
      const retiringSession = oldOutgoing?.phase === 'exiting' ? oldSession : null
      if (retiringSession) retiringTrackCardProgress.set(oldProgress)
      const intent = currentLayer?.transitionIntent
      const retiredSession: TrackCardTransitionSession | null = oldSession && intent
        ? {
            key: `selection:${intent.requestId}`,
            outgoingLayerId: oldSession.outgoingLayerId,
            incomingLayerId: currentLayer.id,
            direction: intent.direction,
            kind: 'automatic',
          }
        : oldSession
      // A rollback token belongs to the previous gesture. Release it before
      // preparing the next token, even when both target the same track.
      if (gesture.interruptedRollbackTokenId !== null) {
        discardTrackPreview?.(gesture.interruptedRollbackTokenId)
        gesture.interruptedRollbackTokenId = null
      }
      gesture.direction = nextDirection
      gesture.revision += 1
      const previousRetirement = retiringTrackCardStartedAtRef.current
      flushSync(() => {
        if (retiringSession) {
          retiringTrackCardStartedAtRef.current = performance.now()
          retiringTrackCardSessionRef.current = retiringSession
          setRetiringTrackCardSession(retiringSession)
        }
        if (retiredSession) {
          retiredTrackCardSessionRef.current = retiredSession
          setRetiredTrackCardSession(retiredSession)
        }
        setTrackCardPreviewToken(null)
        publishTrackCardSession(currentLayer ? {
          key: `pending:${gesture.gestureId}:${gesture.revision}`,
          outgoingLayerId: currentLayer.id,
          incomingLayerId: -1,
          direction: nextDirection,
          kind: 'drag',
          outgoingHandoff: gesture.handoffPose ?? undefined,
        } : null)
        beginDragPreview(gesture, nextDirection)
        // Reversal has already rebound the exiting canvas to this preview.
        // It must not receive a second animation or an exit completion.
        if (gesture.reverseStart !== undefined) {
          retiringTrackCardSessionRef.current = null
          setRetiringTrackCardSession(null)
        }
      })
      // The new pair's layout effect already applied the pointer distance.
      // Reset only while waiting for an unpainted target.
      if (!gesture.targetReady) trackCardProgress.set(0)
      trackCardOvershootX.set(0)
      if (retiringSession && retiringTrackCardSessionRef.current === retiringSession) {
        if (oldProgress >= 0.999) {
          finishRetiringTrackCard()
        } else {
          const tail = !trackCardReducedMotion
            ? createTrackCardMotionTail(oldProgress, appearanceMotion.trackCardCommitDurationSeconds, appearanceMotion.trackCardCommitEase)
            : {
                durationSeconds: appearanceMotion.trackCardCommitDurationSeconds * Math.max(0.15, 1 - oldProgress),
                ease: appearanceMotion.trackCardCommitEase,
              }
          const tailDuration = tail.durationSeconds * retiringTimeScale * (trackCardReducedMotion ? 1 : appearanceMotion.trackDragDurationScale)
          // On repeated interruptions the oldest card occupies the last
          // canvas slot. Finish its curve within the previous flick interval,
          // reserving time for release, layout and painting the next preview.
          // The pair under the pointer keeps its normal timing and distance.
          const interval = (retiringTrackCardStartedAtRef.current - previousRetirement) / 1000
          // Committing a drag re-keys its session as automatic. The selection
          // intent retains the preview id and distinguishes it from a button.
          const repeatedFlick = previousRetirement > 0 && interval < 0.35 && intent?.previewTokenId != null
          // Leave the final third for prepainting. Releasing at mid-flick
          // competes with pointerup and the selection commit.
          const duration = repeatedFlick && !trackCardReducedMotion
            ? Math.min(tailDuration, Math.max(0.08, interval * 2 / 3))
            : tailDuration
          retiringTrackCardAnimationRef.current = animate(retiringTrackCardProgress, 1, {
            duration,
            ease: tail.ease,
            onComplete: () => {
              if (retiringTrackCardSessionRef.current === retiringSession) finishRetiringTrackCard()
            },
          })
        }
      }
      return
    }

    if (nextDirection !== gesture.direction) {
      gesture.revision += 1
      if (gesture.token) discardTrackPreview?.(gesture.token.id)
      gesture.token = null
      gesture.targetReady = false
      gesture.direction = nextDirection
      gesture.reverseStart = undefined
      setTrackCardPreviewToken(null)
      stopTrackCardAnimation()
      if (!nextDirection) {
        if (gesture.handoffPose && canResumeInterruptedSettle(gesture.interruptedSettle)) {
          trackCardOvershootX.set(gesture.interruptedOvershootX)
          publishTrackCardSession(gesture.interruptedSettle!.session)
          trackCardProgress.set(gesture.handoffPose.sessionProgress)
        } else if (gesture.handoffPose) {
          // Retain the captured incoming pose until release. Clearing this
          // role here would snap the half-entered card to the centre.
          trackCardProgress.set(0)
          trackCardOvershootX.set(0)
        } else {
          publishTrackCardSession(null)
          trackCardProgress.set(0)
          trackCardOvershootX.set(0)
        }
        return
      }
      if (!gesture.handoffPose || !canResumeInterruptedSettle(gesture.interruptedSettle)) trackCardProgress.set(0)
      flushSync(() => beginDragPreview(gesture, nextDirection))
      return
    }
    if (!gesture.direction) return
    if (!gesture.targetReady) {
      gesture.signedProgress = 0
      gesture.progress = 0
      return
    }
    const activeSession = trackCardSessionRef.current
    if (activeSession?.kind === 'drag') {
      trackCardProgress.set(reverseTrackCardProgress(gesture.reverseStart ?? 0, gesture.progress))
      const rawBoundaryProgress = crossesCategoryBoundary
        ? Math.max(0, ((gesture.startX - event.clientX) * gesture.direction * TRACK_CARD_CATEGORY_BOUNDARY_RESISTANCE)
          / (gesture.coverWidth * TRACK_CARD_TRAVEL_WIDTH))
        : 0
      boundaryPillRawProgress.set(rawBoundaryProgress)
      if (
        crossesCategoryBoundary
        && gesture.token
        && trackCardGeometryReady
        && activeSession.key === `drag:${gesture.token.id}`
      ) {
        const previewReady = rawBoundaryProgress >= TRACK_CARD_CATEGORY_BOUNDARY_AUTO_COMMIT_PROGRESS
          && artworkSlotsRef.current.some((layer) => (
            layer?.phase === 'preview'
            && layer.previewTokenId === gesture.token?.id
            && layer.id === activeSession.incomingLayerId
          ))
        if (previewReady) {
          gesture.released = true
          if (gesture.captureElement.hasPointerCapture(event.pointerId)) {
            gesture.captureElement.releasePointerCapture(event.pointerId)
          }
          commitCoverDrag(gesture, gesture.velocityX)
        }
      }
    }
  }, [swipeEnabled, horizontalEnabled, appearanceMotion.trackCardCommitDurationSeconds, appearanceMotion.trackCardCommitEase, appearanceMotion.trackDragDurationScale, beginDragPreview, boundaryPillRawProgress, canResumeInterruptedSettle, commitCoverDrag, discardTrackPreview, finishRetiringTrackCard, publishTrackCardSession, retiringTrackCardProgress, startCoverDrag, stopTrackCardAnimation, trackCardCoverGeometry, trackCardGeometryReady, trackCardOvershootX, trackCardProgress, trackCardReducedMotion])

  const handleCoverPointerUp = useCallback((event: CoverPointerSample) => {
    if (isPlayerDragDiagnosticsRecording()) recordPlayerDragDiagnostic('pointer.up', { pointerId: event.pointerId, phase: coverInteractionPhaseRef.current, gestureId: coverDragRef.current?.gestureId ?? null, targetReady: coverDragRef.current?.targetReady ?? false, tokenId: coverDragRef.current?.token?.id ?? null, progress: coverDragRef.current?.progress ?? 0 })
    const activeDrag = coverDragRef.current
    const sequence = coverPressRef.current ?? (activeDrag && !activeDrag.released ? activeDrag : null)
    if (sequence?.pointerId === event.pointerId) {
      consumedCoverPointerRef.current = { pointerId: sequence.pointerId, pointerType: sequence.pointerType }
    }
    if (coverPressRef.current?.pointerId === event.pointerId) {
      handleCoverPointerMove(event)
      const press = coverPressRef.current?.pointerId === event.pointerId ? clearCoverPress() : null
      if (press) {
        const rect = press.coverBounds
        // Commit the one terminal action before the browser's optional
        // compatibility click. A persistent document listener consumes that
        // click even if navigation retargets it to the playlist underneath.
        consumedCoverPointerRef.current = { pointerId: press.pointerId, pointerType: press.pointerType }
        if (press.originTrackId !== latestTrackContextRef.current.trackId) return
        if (press.vertical && !trackCardSessionRef.current) {
          runCoverAction(verticalGesture(displaySettings, event.clientX - press.clientX, event.clientY - press.clientY))
        } else if (press.tapEligible && event.clientX >= rect.left && event.clientX <= rect.right
          && event.clientY >= rect.top && event.clientY <= rect.bottom) runCoverAction(gestureAction(displaySettings, '封面单击'))
        return
      }
    }
    let gesture = coverDragRef.current
    if (!gesture || gesture.pointerId !== event.pointerId || gesture.released) return
    if (coverInteractionPhaseRef.current !== 'dragging') {
      discardCoverDrag(true)
      return
    }
    // WebView may coalesce the last move into pointerup. Always integrate that
    // physical coordinate before deciding direction, velocity or commitment.
    handleCoverPointerMove(event)
    gesture = coverDragRef.current
    if (!gesture || gesture.pointerId !== event.pointerId) return
    const releaseVelocityX = gesture.velocityX
    gesture.released = true
    if (gesture.captureElement.hasPointerCapture(event.pointerId)) {
      gesture.captureElement.releasePointerCapture(event.pointerId)
    }
    const crossesCategoryBoundary = Boolean(gesture.token?.crossesCategoryBoundary)
    const finalDirection = trackCardDirection(
      gesture.signedProgress,
      gesture.coverWidth,
      TRACK_CARD_DRAG_LOCK_PX,
    )
    const commitRequested = Boolean(
      finalDirection
      && gesture.direction === finalDirection
      && trackCardGeometryReady
      && (crossesCategoryBoundary
        ? gesture.progress >= TRACK_CARD_CATEGORY_BOUNDARY_COMMIT_PROGRESS
          || (gesture.progress >= TRACK_CARD_CATEGORY_BOUNDARY_FLICK_MIN_PROGRESS
            && -releaseVelocityX * finalDirection >= TRACK_CARD_CATEGORY_BOUNDARY_COMMIT_VELOCITY)
        : shouldCommitTrackCardSwipe(
          gesture.progress * gesture.coverWidth * TRACK_CARD_TRAVEL_WIDTH,
          gesture.coverWidth,
          -releaseVelocityX * finalDirection,
        )),
    )
    // A fast flick can end before the first preview paint. The visual
    // progress stays at zero while loading, so use the physical displacement
    // for this case only. Never promote a placeholder or cross a category
    // boundary without its own resistance and threshold checks.
    if (!gesture.targetReady && gesture.direction && !crossesCategoryBoundary && trackCardGeometryReady) {
      const distance = (gesture.startX - event.clientX) * gesture.direction
      if (shouldCommitTrackCardSwipe(distance, gesture.coverWidth, -releaseVelocityX * gesture.direction)) {
        if (gesture.token) {
          commitCoverDrag(gesture, releaseVelocityX)
          return
        }
        const pending = { deadline: performance.now() + TRACK_CARD_PREVIEW_GRACE_MS }
        gesture.pendingFlick = pending
        const owner = gesture
        window.setTimeout(() => {
          if (coverDragRef.current === owner && owner.pendingFlick === pending) discardCoverDrag(false)
        }, TRACK_CARD_PREVIEW_GRACE_MS)
        return
      }
    }
    if (!gesture.targetReady || !commitRequested) {
      discardCoverDrag(gesture.targetReady)
      return
    }
    const activeSession = trackCardSessionRef.current
    const previewLayer = gesture.token
      ? artworkSlots.find((layer) => (
          layer?.phase === 'preview'
          && layer.previewTokenId === gesture.token?.id
        ))
      : null
    const previewLayerReady = Boolean(
      gesture.token
      && gesture.token.direction === finalDirection
      && activeSession?.kind === 'drag'
      && activeSession.key === `drag:${gesture.token.id}`
      && previewLayer
      && activeSession.incomingLayerId === previewLayer.id,
    )
    // A ready preview must still own the pair at release.
    if (previewLayerReady) commitCoverDrag(gesture, releaseVelocityX)
    else discardCoverDrag(true)
  }, [artworkSlots, clearCoverPress, displaySettings, runCoverAction, commitCoverDrag, discardCoverDrag, handleCoverPointerMove, trackCardGeometryReady])

  const handleCoverPointerCancel = useCallback(() => {
    if (isPlayerDragDiagnosticsRecording()) recordPlayerDragDiagnostic('pointer.cancel', { phase: coverInteractionPhaseRef.current, gestureId: coverDragRef.current?.gestureId ?? null })
    const press = coverPressRef.current
    const drag = coverDragRef.current
    if (press || (drag && !drag.released)) consumedCoverPointerRef.current = {
      pointerId: press?.pointerId ?? drag!.pointerId,
      pointerType: press?.pointerType ?? drag!.pointerType,
    }
    clearCoverPress()
    if (coverDragRef.current?.released && !coverDragRef.current.pendingFlick) return
    discardCoverDrag(true)
  }, [clearCoverPress, discardCoverDrag])
  const handleCoverLostPointerCapture = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (isPlayerDragDiagnosticsRecording()) recordPlayerDragDiagnostic('pointer.capture-lost', { pointerId: event.pointerId, buttons: event.buttons, gestureId: coverDragRef.current?.gestureId ?? null, attempts: coverDragRef.current?.captureRecoveryAttempts ?? null })
    if (coverPressRef.current?.pointerId === event.pointerId) clearCoverPress()
    const gesture = coverDragRef.current
    if (!gesture || gesture.pointerId !== event.pointerId || gesture.released) return
    // WebView may release capture while replacing a child card. Recover once
    // while the pointer is still pressed; a failed or repeated loss cannot
    // safely wait for a pointerup that may occur outside this window.
    if (event.buttons !== 0 && gesture.captureRecoveryAttempts === 0 && gesture.captureElement.isConnected) {
      gesture.captureRecoveryAttempts += 1
      try {
        gesture.captureElement.setPointerCapture(event.pointerId)
        if (gesture.captureElement.hasPointerCapture(event.pointerId)) return
      } catch {
        // The pointer is no longer active, so finish through rollback below.
      }
    }
    discardCoverDrag(true)
  }, [clearCoverPress, discardCoverDrag])
  const handleCoverClickCapture = useCallback((event: React.MouseEvent<HTMLDivElement>) => {
    // The semantic button owns keyboard activation. Pointer gestures already
    // chose tap, drag or cancellation; their compatibility click cannot retry.
    if (event.detail !== 0 && (event.target as HTMLElement).closest('.cover-collapse-button')) {
      event.preventDefault()
      event.stopPropagation()
      return
    }
    if (!suppressCoverClickRef.current) return
    suppressCoverClickRef.current = false
    if ((event.target as HTMLElement).closest('button, [role="button"], a, input')) return
    event.preventDefault()
    event.stopPropagation()
  }, [])

  const coverDragProps = useMemo(() => ({
    onDragStart: (event: React.DragEvent<HTMLDivElement>) => {
      const cover = event.target instanceof Element ? event.target.closest('.cover-frame,.cover-input-region') : null
      // The first move can remount the cover before Chromium dispatches
      // dragstart. Its target then becomes the card content, and allowing
      // that native drag would cancel the pointer the deck already owns.
      const drag = coverDragRef.current
      const ownsPointer = coverPressRef.current?.currentTarget === event.currentTarget
        || (drag?.captureElement === event.currentTarget && !drag.released)
      if (!ownsPointer && (!cover || !event.currentTarget.contains(cover))) return
      event.preventDefault()
      if (isPlayerDragDiagnosticsRecording()) recordPlayerDragDiagnostic('cover.native-drag-blocked', { defaultPreventedAfter: event.defaultPrevented })
    },
    onPointerDown: handleCoverPointerDown,
    onPointerMove: handleCoverPointerMove,
    onPointerUp: handleCoverPointerUp,
    onPointerCancel: () => {
      if (isPlayerDragDiagnosticsRecording()) recordPlayerDragDiagnostic('cancel.source', { source: 'react-cover' })
      handleCoverPointerCancel()
    },
    onLostPointerCapture: handleCoverLostPointerCapture,
    onClickCapture: handleCoverClickCapture,
    onContextMenu: (event: React.MouseEvent<HTMLDivElement>) => {
      const pointerType = coverPressRef.current?.pointerType ?? consumedCoverPointerRef.current?.pointerType
      if (pointerType === 'touch' || pointerType === 'pen') event.preventDefault()
      else if (coverPressRef.current) {
        if (isPlayerDragDiagnosticsRecording()) recordPlayerDragDiagnostic('cancel.source', { source: 'cover-contextmenu' })
        handleCoverPointerCancel()
      }
    },
    onKeyDownCapture: (event: React.KeyboardEvent<HTMLDivElement>) => {
      if ((event.target as HTMLElement).closest('.cover-collapse-button') &&
        (event.key === 'ContextMenu' || event.key === 'F10' && event.shiftKey)) {
        event.preventDefault()
        handleMoreOpenChange(true)
      }
    },
  }), [
    handleCoverClickCapture,
    handleCoverPointerCancel,
    handleCoverLostPointerCapture,
    handleCoverPointerDown,
    handleCoverPointerMove,
    handleCoverPointerUp,
    handleMoreOpenChange,
  ])

  useEffect(() => {
    const beginPointer = () => { consumedCoverPointerRef.current = null }
    const consumeClick = (event: MouseEvent) => {
      const consumed = consumedCoverPointerRef.current
      if (!consumed || event.detail === 0) return
      const pointerId = (event as PointerEvent).pointerId
      // Older touch WebViews may expose a MouseEvent without pointerId.
      // With no intervening pointerdown, its touch compatibility click still
      // belongs to the consumed sequence. Keyboard activation stays separate.
      if (pointerId === consumed.pointerId || (pointerId === undefined && consumed.pointerType === 'touch')) {
        consumedCoverPointerRef.current = null
        event.preventDefault()
        event.stopImmediatePropagation()
      }
    }
    document.addEventListener('pointerdown', beginPointer, true)
    document.addEventListener('click', consumeClick, true)
    return () => {
      document.removeEventListener('pointerdown', beginPointer, true)
      document.removeEventListener('click', consumeClick, true)
      consumedCoverPointerRef.current = null
    }
  }, [])

  useEffect(() => {
    const handleWindowPointerMove = (event: PointerEvent) => {
      if (event.buttons === 0 && coverPressRef.current?.pointerId === event.pointerId) clearCoverPress()
      const gesture = coverDragRef.current
      if (!gesture || gesture.released || gesture.pointerId !== event.pointerId || event.buttons !== 0) return
      // A hover event with no pressed buttons proves the release was missed,
      // even when WebView still incorrectly reports pointer capture. Its new
      // coordinate is no longer a drag sample, so only roll back the preview.
      discardCoverDrag(true)
    }
    const handleWindowPointerUp = (event: PointerEvent) => {
      const gesture = coverDragRef.current
      if (gesture?.pointerId !== event.pointerId && coverPressRef.current?.pointerId !== event.pointerId) return
      handleCoverPointerUp(event)
    }
    const handleWindowPointerCancel = (event: PointerEvent) => {
      const gesture = coverDragRef.current
      if (gesture?.pointerId !== event.pointerId && coverPressRef.current?.pointerId !== event.pointerId) return
      if (isPlayerDragDiagnosticsRecording()) recordPlayerDragDiagnostic('cancel.source', { source: 'native-window', trusted: event.isTrusted, type: event.type, buttons: event.buttons, button: event.button, pointerId: event.pointerId })
      handleCoverPointerCancel()
    }
    // Capture release before a synchronous preview/session render can change
    // the event target subtree. The React handler becomes a harmless no-op
    // after this path clears the gesture.
    window.addEventListener('pointermove', handleWindowPointerMove, true)
    window.addEventListener('pointerup', handleWindowPointerUp, true)
    window.addEventListener('pointercancel', handleWindowPointerCancel, true)
    return () => {
      window.removeEventListener('pointermove', handleWindowPointerMove, true)
      window.removeEventListener('pointerup', handleWindowPointerUp, true)
      window.removeEventListener('pointercancel', handleWindowPointerCancel, true)
    }
  }, [clearCoverPress, discardCoverDrag, handleCoverPointerCancel, handleCoverPointerUp])

  useLayoutEffect(() => {
    if (!trackCardPreviewToken) return
    const outgoing = artworkSlots.find((layer) => layer?.phase === 'active')
    const incoming = artworkSlots.find((layer) => layer?.previewTokenId === trackCardPreviewToken.id)
    if (
      !previewArtworkReady
      && !trackCardPreviewToken.crossesCategoryBoundary
      && !(previewArtworkEmpty && isResolvedEmptyPreview(trackCardPreviewToken, incoming))
    ) return
    attachDragPreview(trackCardPreviewToken, outgoing, incoming)
  }, [artworkSlots, attachDragPreview, previewArtworkEmpty, previewArtworkReady, trackCardPreviewToken])

  useLayoutEffect(() => {
    const gesture = coverDragRef.current
    if (
      !gesture?.targetReady
      || gesture.released
      || !gesture.token
      || trackCardSession?.key !== `drag:${gesture.token.id}`
      || trackCardSessionRef.current !== trackCardSession
    ) return
    // The new pair's subscribers are mounted now. Applying the accumulated
    // distance in the readiness effect would move the previous pair instead.
    trackCardProgress.set(reverseTrackCardProgress(gesture.reverseStart ?? 0, gesture.progress))
  }, [trackCardProgress, trackCardSession])

  // Automatic navigation can expose the new layer pair while the shared
  // MotionValue still contains the completed pose from the previous session.
  // Reset it before paint; drag navigation already establishes its progress
  // before assigning roles, which is why that path never showed the size jump.
  useLayoutEffect(() => {
    const incoming = artworkSlots.find((layer) => layer?.phase === 'active' && layer.transitionIntent)
    const intent = incoming?.transitionIntent
    const outgoing = intent ? artworkSlots.find((layer) => layer?.phase === 'exiting'
      && layer.transitionIntent?.requestId === intent.requestId) : null
    // A fast selection can be superseded before its automatic animation
    // ever starts. No completion callback owns that older slot.
    for (const layer of artworkSlots) {
      if (layer?.phase === 'exiting' && layer !== outgoing
        && layer.id !== retiringTrackCardSessionRef.current?.outgoingLayerId
        && layer.id !== trackCardSessionRef.current?.outgoingLayerId) {
        completeTrackCardExit(layer.id)
      }
    }
    if (!outgoing || !incoming || !intent) return
    // The dock animates its own selection. Once its new cover has painted,
    // retire the previous layer even though the player stage has no geometry.
    // Otherwise opening the player later replays this pair as a song change.
    if (playlist.isOpen && !trackCardSessionRef.current) {
      completeTrackCardExit(outgoing.id)
      return
    }
    if (!trackCardGeometryReady) return
    const sessionKey = `selection:${intent.requestId}`
    if (retiredTrackCardSessionRef.current?.key === sessionKey
      && retiredTrackCardSessionRef.current.outgoingLayerId === outgoing.id
      && retiredTrackCardSessionRef.current.incomingLayerId === incoming.id) return
    const activeSession = trackCardSessionRef.current
    const activeGesture = coverDragRef.current
    // A live pointer gesture owns the card pair. Publishing an automatic
    // selection session here would race the preview-ready layout effect and
    // make both effects continuously replace each other's session.
    if (activeGesture && (!activeGesture.released || activeGesture.pendingFlick)) return
    if (
      activeSession
      && activeSession.key === sessionKey
      && activeSession.outgoingLayerId === outgoing.id
      && activeSession.incomingLayerId === incoming.id
      && activeSession.direction === intent.direction
      && activeSession.kind === 'automatic'
    ) {
      const pendingSettle = trackCardSettleRef.current
      const settlingThisPair = pendingSettle?.target === 1
        && pendingSettle.session.outgoingLayerId === outgoing.id
        && pendingSettle.session.incomingLayerId === incoming.id
        && (pendingSettle.session === activeSession
          || (pendingSettle.session.kind === 'drag'
            && pendingSettle.session.key === `drag:${intent.previewTokenId}`))
        && (trackCardAnimationRef.current !== null || trackCardOvershootAnimationRef.current !== null)
      if (settlingThisPair || trackCardStartFrameRef.current !== null) return
      if (trackCardProgress.get() >= 0.999 && trackCardOvershootX.get() === 0) {
        completeTrackCardExit(outgoing.id)
      } else {
        runTrackCardSettle({
          session: activeSession,
          target: 1,
          durationSeconds: trackCardReducedMotion ? 0.08 : appearanceMotion.trackCardCommitDurationSeconds,
          onComplete: () => completeTrackCardExit(outgoing.id),
        })
      }
      return
    }
    const pendingDragSettle = trackCardSettleRef.current
    const isCommittedDragPair = Boolean(
      intent.previewTokenId !== undefined
      && activeSession?.kind === 'drag'
      && activeSession.key === `drag:${intent.previewTokenId}`
      && activeSession.outgoingLayerId === outgoing.id
      && activeSession.incomingLayerId === incoming.id
      && activeSession.direction === intent.direction
    )
    const continuesCommittedDrag = isCommittedDragPair
      && pendingDragSettle?.target === 1
      && pendingDragSettle.session === activeSession
    const completedCommittedDrag = isCommittedDragPair
      && !pendingDragSettle
      && trackCardProgress.get() >= 0.999
      && trackCardOvershootX.get() === 0
    // A synchronously promoted pair already belongs to the running settle.
    // Keep its drag key until completion instead of publishing the same pair
    // again under a different key during the release frame.
    if (continuesCommittedDrag && !trackCardPreviewToken) return
    if (continuesCommittedDrag || completedCommittedDrag) {
      // Committing a prepared drag promotes the same preview layer pair into
      // the selection transition. Only re-key the session: resetting progress
      // here would replay the whole animation after pointerup instead of
      // completing from the pointer-controlled pose.
      publishTrackCardSession({
        key: sessionKey,
        outgoingLayerId: outgoing.id,
        incomingLayerId: incoming.id,
        direction: intent.direction,
        kind: 'automatic',
        outgoingHandoff: activeSession?.outgoingHandoff,
      })
      setTrackCardPreviewToken(null)
      if (completedCommittedDrag) completeTrackCardExit(outgoing.id)
      return
    }
    // Drag rollback/cleanup retains ownership until its session is removed.
    // An ownerless drag is retired by the stale-session effect below before
    // this automatic pair can take ownership.
    if (activeSession?.kind === 'drag') return
    stopTrackCardAnimation()
    const runId = trackCardRunIdRef.current
    const session: TrackCardTransitionSession = {
      key: sessionKey,
      outgoingLayerId: outgoing.id,
      incomingLayerId: incoming.id,
      direction: intent.direction,
      kind: 'automatic',
    }
    trackCardProgress.set(0)
    trackCardOvershootX.set(0)
    // Register the layer pair in the same commit that exposes it. Artwork and
    // metadata can settle before the next frame; leaving the session unowned
    // until then lets that render enter this branch again, cancel the pending
    // run, and reset progress a second time.
    publishTrackCardSession(session)
    trackCardStartFrameRef.current = requestAnimationFrame(() => {
      if (trackCardRunIdRef.current !== runId) return
      trackCardStartFrameRef.current = null
      runTrackCardSettle({
        session,
        target: 1,
        durationSeconds: trackCardReducedMotion ? 0.08 : appearanceMotion.trackCardCommitDurationSeconds,
        onComplete: () => completeTrackCardExit(outgoing.id),
      })
    })
  }, [
    appearanceMotion.trackCardCommitDurationSeconds,
    artworkSlots,
    completeTrackCardExit,
    playlist.isOpen,
    publishTrackCardSession,
    runTrackCardSettle,
    stopTrackCardAnimation,
    trackCardOvershootX,
    trackCardProgress,
    trackCardReducedMotion,
    trackCardGeometryReady,
    trackCardPreviewToken,
    trackCardSession,
  ])

  useLayoutEffect(() => {
    if (!trackCardSession) return
    if (
      trackCardSession.kind === 'drag'
      && trackCardSession.incomingLayerId < 0
    ) return
    if (coverDragRef.current && (!coverDragRef.current.released || coverDragRef.current.pendingFlick)) return
    if (hasValidTrackCardSessionPair(trackCardSession)) return
    if (!trackCardSessionRef.current || !trackCardSessionsMatch(trackCardSessionRef.current, trackCardSession)) return
    const outgoing = artworkSlots.find((layer) => layer?.id === trackCardSession.outgoingLayerId)
    const incoming = artworkSlots.find((layer) => layer?.id === trackCardSession.incomingLayerId)
    if (
      trackCardSession.kind === 'drag'
      && outgoing?.phase === 'exiting'
      && incoming?.phase === 'active'
      && selectionMatchesTrackCardSession(trackCardSession, incoming.track.id)
    ) {
      // The preview was committed, but its prior animation owner disappeared.
      // Continue from the painted pose so the old card cannot remain midway.
      if (trackCardProgress.get() >= 0.999 && trackCardOvershootX.get() === 0) {
        completeTrackCardExit(outgoing.id)
      } else {
        runTrackCardSettle({
          session: trackCardSession,
          target: 1,
          durationSeconds: trackCardReducedMotion ? 0.08 : appearanceMotion.trackCardCommitDurationSeconds,
          onComplete: () => completeTrackCardExit(outgoing.id),
        })
      }
      return
    }
    stopTrackCardAnimation()
    if (outgoing?.phase === 'exiting') completeTrackCardExit(outgoing.id)
    // This visual session may be automatic and own no preview token. Another
    // view can already own the shared slot, so never clear it without an id.
    const previewTokenId = trackCardPreviewToken?.id
    if (previewTokenId !== undefined) discardTrackPreview?.(previewTokenId)
    publishTrackCardSession(null)
    // The stale render roles must disappear before resetting shared progress.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setTrackCardPreviewToken(null)
    trackCardProgress.set(0)
    trackCardOvershootX.set(0)
    coverInteractionPhaseRef.current = 'idle'
  }, [appearanceMotion.trackCardCommitDurationSeconds, artworkSlots, completeTrackCardExit, discardTrackPreview, hasValidTrackCardSessionPair, playback.selectionActivitySequence, playback.selectionVisualIntent, publishTrackCardSession, runTrackCardSettle, selectionMatchesTrackCardSession, stopTrackCardAnimation, track?.id, trackCardOvershootX, trackCardPreviewToken?.id, trackCardProgress, trackCardReducedMotion, trackCardSession])

  useEffect(() => {
    const cancel = (source: string) => {
      if (isPlayerDragDiagnosticsRecording()) recordPlayerDragDiagnostic('cancel.source', { source })
      handleCoverPointerCancel()
    }
    const cancelBlur = () => cancel('window-blur')
    const cancelPress = (event: Event) => { if (coverPressRef.current) cancel(event.type) }
    const anotherPointer = (event: PointerEvent) => {
      if (coverDragRef.current?.pendingFlick && !(event.button === 0 && event.isPrimary
        && event.target instanceof Element && event.target.closest('.cover-frame,.cover-input-region')
        && !event.target.closest('button:not(.cover-collapse-button),a,input'))) cancel('new-press')
      const press = coverPressRef.current
      if (press && press.pointerId !== event.pointerId) cancel('other-pointer')
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') cancel('escape')
    }
    window.addEventListener('blur', cancelBlur)
    window.addEventListener('pointerdown', anotherPointer, true)
    window.addEventListener('wheel', cancelPress, { passive: true })
    window.addEventListener('scroll', cancelPress, { capture: true, passive: true })
    document.addEventListener('visibilitychange', cancelPress)
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('blur', cancelBlur)
      window.removeEventListener('pointerdown', anotherPointer, true)
      window.removeEventListener('wheel', cancelPress)
      window.removeEventListener('scroll', cancelPress, true)
      document.removeEventListener('visibilitychange', cancelPress)
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [handleCoverPointerCancel])

  useEffect(() => () => {
    clearCoverPress()
    consumedCoverPointerRef.current = null
  }, [clearCoverPress])

  // Session state schedules React renders, but the ref is the synchronous
  // source of truth for role assignment. In particular, preview insertion can
  // render before its paired state update commits in production Win32 builds.
  const candidateTrackCardSession = resolveRenderedTrackCardSession(
    // Intentional live render snapshot: publishTrackCardSession updates this
    // ref before scheduling state, closing the production batching race.
    // eslint-disable-next-line react-hooks/refs
    trackCardSessionRef.current,
    artworkSlots,
    trackCardPreviewToken,
  )
  const renderedTrackCardSession = candidateTrackCardSession && retiredTrackCardSession
    && trackCardSessionsMatch(candidateTrackCardSession, retiredTrackCardSession)
    ? null
    : candidateTrackCardSession
  const joined = joinsPreviousPair(retiringTrackCardSession, renderedTrackCardSession, trackCardReducedMotion)
  useLayoutEffect(() => {
    if (!joined) return
    const update = () => {
      const position = joinedTrackCardProgress(retiringTrackCardProgress.get(), trackCardProgress.get())
      joinedExitProgress.set(Math.min(1, 1 + position))
      joinedProgress.set(position)
    }
    update()
    const stopOld = retiringTrackCardProgress.on('change', update)
    const stopNew = trackCardProgress.on('change', update)
    return () => { stopOld(); stopNew() }
  }, [joined, joinedExitProgress, joinedProgress, retiringTrackCardProgress, trackCardProgress])
  const paintedProgress = joined ? joinedProgress : trackCardProgress
  const paintedExitProgress = joined ? joinedExitProgress : retiringTrackCardProgress
  useLayoutEffect(() => {
    if (renderedTrackCardSession || playlist.isOpen || searchOpen || moreMenuOpen || playback.moreActions?.disabled || playback.isAudioBusy
      || playback.isSelectionPending || playback.isTransportBusy || timeline.interaction === 'seeking') clearTimeout(coverPressRef.current?.timer)
  }, [renderedTrackCardSession, playlist.isOpen, searchOpen, moreMenuOpen, playback.moreActions?.disabled, playback.isAudioBusy, playback.isSelectionPending, playback.isTransportBusy, timeline.interaction])

  // MotionValue updates do not render React. Reconcile the pair that is
  // actually painted, even if its animation callback or live session was lost.
  // A captured pointer may be held still beyond a normal settle; a separate
  // idle bound covers WebView releases that deliver no pointer event at all.
  const renderedTrackCardKey = renderedTrackCardSession?.key ?? null
  const renderedOutgoingLayerId = renderedTrackCardSession?.outgoingLayerId ?? null
  const renderedIncomingLayerId = renderedTrackCardSession?.incomingLayerId ?? null
  const renderedTrackCardDirection = renderedTrackCardSession?.direction ?? null
  const renderedTrackCardKind = renderedTrackCardSession?.kind ?? null
  useEffect(() => {
    const session: TrackCardTransitionSession | null = renderedTrackCardKey !== null
      && renderedOutgoingLayerId !== null && renderedIncomingLayerId !== null
      && renderedTrackCardDirection !== null && renderedTrackCardKind !== null
      ? {
          key: renderedTrackCardKey,
          outgoingLayerId: renderedOutgoingLayerId,
          incomingLayerId: renderedIncomingLayerId,
          direction: renderedTrackCardDirection,
          kind: renderedTrackCardKind,
        }
      : null
    if (!session && !coverDragActive) return
    const startedAt = performance.now()
    let disposed = false
    const reconcile = () => {
      if (disposed) return
      const now = performance.now()
      const outgoing = session
        ? artworkSlotsRef.current.find((layer) => layer?.id === session.outgoingLayerId)
        : null
      const incoming = session
        ? artworkSlotsRef.current.find((layer) => layer?.id === session.incomingLayerId)
        : null
      const committedPair = outgoing?.phase === 'exiting'
        && incoming?.phase === 'active'
        && incoming.track.id === latestTrackContextRef.current.trackId
      const gesture = coverDragRef.current
      if (gesture && !gesture.released) {
        const captured = gesture.captureElement.isConnected
          && gesture.captureElement.hasPointerCapture(gesture.pointerId)
        if (committedPair && gesture.originTrackId !== latestTrackContextRef.current.trackId) {
          // The logical selection has already advanced. An orphaned pointer
          // cannot own this pair, even when WebView still reports capture.
          gesture.released = true
          coverDragRef.current = null
          if (captured) gesture.captureElement.releasePointerCapture(gesture.pointerId)
          if (gesture.token) {
            discardTrackPreview?.(gesture.token.id)
            setTrackCardPreviewToken((current) => current?.id === gesture.token?.id ? null : current)
          }
          setCoverDragActive(false)
          coverInteractionPhaseRef.current = 'settling'
        } else if (
          gesture.originTrackId !== latestTrackContextRef.current.trackId
          || coverInteractionPhaseRef.current !== 'dragging'
          || (!captured && now - gesture.latestAt > 250)
          || now - gesture.latestAt > TRACK_CARD_CAPTURE_IDLE_DEADLINE_MS
        ) {
          discardCoverDrag(true)
          return
        } else if (!committedPair) {
          // A current captured drag keeps its pose until a release signal or
          // the bounded idle limit above, whichever arrives first.
          return
        }
      }
      const activeSettleBudgetMs = trackCardSettleRef.current?.watchdogBudgetMs ?? 0
      if (!session || now - startedAt < Math.max(trackCardSettleDeadlineMs, activeSettleBudgetMs)) return
      const liveSession = trackCardSessionRef.current
      const currentGesture = coverDragRef.current
      const gestureOwnsMotion = Boolean(currentGesture && !currentGesture.released
        && currentGesture.originTrackId === latestTrackContextRef.current.trackId
        && coverInteractionPhaseRef.current === 'dragging')
      const liveSettle = trackCardSettleRef.current
      const differentLiveIsCurrent = Boolean(liveSession
        && !trackCardSessionsMatch(liveSession, session)
        && hasValidTrackCardSessionPair(liveSession)
        && (liveSession.kind === 'automatic'
          || (gestureOwnsMotion && currentGesture?.token
            && liveSession.key === `drag:${currentGesture.token.id}`)
          || liveSettle?.session === liveSession))
      // A mismatched ref is preserved only when it owns a real, newer pair.
      // Otherwise it must not republish the retired cards on the next render.
      const ownsMotion = !differentLiveIsCurrent && !gestureOwnsMotion
      if (ownsMotion && session && isCommittedTrackCardAwaitingPromotion(session)) {
        stopTrackCardAnimation()
        trackCardProgress.set(1)
        trackCardOvershootX.set(0)
        if (incoming?.phase !== 'incoming' || !outgoing) return
        // This exact preview was painted before commit was accepted. A slow
        // incoming-only paint barrier must not let the watchdog rewind it.
        // Promote the retained pair, then remove its roles before any reset.
        flushSync(() => {
          markArtworkReady(incoming.id)
          completeTrackCardExit(outgoing.id)
          setTrackCardPreviewToken(null)
          publishTrackCardSession(null)
        })
        trackCardProgress.set(0)
        coverInteractionPhaseRef.current = 'idle'
        return
      }
      if (ownsMotion) stopTrackCardAnimation()
      if (committedPair) {
        completeTrackCardExit(outgoing.id)
        // Resource exit completion may be ignored after a rapid phase reuse.
        // Retire this exact painted pair before touching the shared progress,
        // so even a still-present exiting resource cannot retain a mid-pose.
        flushSync(() => {
          setRetiredExitingLayerIds((current) => current.has(outgoing.id)
            ? current : new Set(current).add(outgoing.id))
          retiredTrackCardSessionRef.current = session
          setRetiredTrackCardSession(session)
          if (!differentLiveIsCurrent) publishTrackCardSession(null)
        })
        if (gestureOwnsMotion && currentGesture) {
          currentGesture.handoffPose = null
          currentGesture.interruptedSettle = null
          currentGesture.interruptedOvershootX = 0
        }
        if (ownsMotion) {
          trackCardProgress.set(0)
          trackCardOvershootX.set(0)
          coverInteractionPhaseRef.current = 'idle'
        }
        return
      }
      if (outgoing?.phase === 'exiting') completeTrackCardExit(outgoing.id)
      if (session.kind === 'drag' && trackCardPreviewToken?.id !== undefined
        && session.key === `drag:${trackCardPreviewToken.id}`) {
        discardTrackPreview?.(trackCardPreviewToken.id)
        setTrackCardPreviewToken((current) => current?.id === trackCardPreviewToken.id ? null : current)
      }
      if (!differentLiveIsCurrent) publishTrackCardSession(null)
      if (ownsMotion) {
        trackCardProgress.set(0)
        trackCardOvershootX.set(0)
        coverInteractionPhaseRef.current = 'idle'
      }
    }
    const intervalId = window.setInterval(reconcile, 100)
    return () => {
      disposed = true
      window.clearInterval(intervalId)
    }
  }, [
    completeTrackCardExit,
    coverDragActive,
    discardCoverDrag,
    discardTrackPreview,
    hasValidTrackCardSessionPair,
    isCommittedTrackCardAwaitingPromotion,
    markArtworkReady,
    publishTrackCardSession,
    renderedTrackCardKey,
    renderedOutgoingLayerId,
    renderedIncomingLayerId,
    renderedTrackCardDirection,
    renderedTrackCardKind,
    trackCardSettleDeadlineMs,
    stopTrackCardAnimation,
    trackCardOvershootX,
    trackCardPreviewToken?.id,
    trackCardProgress,
  ])

  const cancelPlaybackTransition = useCallback(() => {
    playbackTransitionRequestRef.current = null
    setPlaybackTransitionPending(false)
    setPendingVisualPlaybackState(null)
  }, [])

  const settlePlaybackTransitionIfComplete = useCallback(() => {
    const request = playbackTransitionRequestRef.current
    const backendPhaseMatches = playback.isPlaying === (request?.target === 'playing')
    if (
      !request?.visualComplete
      || (playback.transportTransition ?? null) !== null
      || playback.transportSettledRequestId !== request.requestId
      || !backendPhaseMatches
    ) return
    playbackTransitionRequestRef.current = null
    setPlaybackTransitionPending(false)
    setPendingVisualPlaybackState(null)
  }, [playback.isPlaying, playback.transportSettledRequestId, playback.transportTransition])

  const completePlaybackVisualTransition = useCallback((requestId: number) => {
    const request = playbackTransitionRequestRef.current
    if (!request || request.requestId !== requestId) return
    request.visualComplete = true
    settlePlaybackTransitionIfComplete()
  }, [settlePlaybackTransitionIfComplete])

  const playbackCoverTransitionTarget = useCallback((event: TransitionEvent<HTMLElement>) => {
    const target = event.target
    if (
      event.propertyName !== 'width'
      || !(target instanceof HTMLElement)
      || !target.classList.contains('cover-frame')
    ) return null
    return target
  }, [])

  const handlePlaybackVisualTransitionEnd = useCallback((event: TransitionEvent<HTMLElement>) => {
    const target = playbackCoverTransitionTarget(event)
    if (!target) return
    const request = playbackTransitionRequestRef.current
    if (request) completePlaybackVisualTransition(request.requestId)
  }, [completePlaybackVisualTransition, playbackCoverTransitionTarget])

  const handlePlayToggle = useCallback(() => {
    const trackId = track?.id
    const busy = playback.isAudioBusy || playback.isSelectionPending
    if (!trackId || busy || timeline.interaction === 'seeking') return

    const source = playbackTransitionRequestRef.current?.target ?? visualPlaybackState
    const target = source === 'playing' ? 'paused' : 'playing'
    const layout = playerStageRef.current
      ?.closest<HTMLElement>('.responsive-player-layout')
      ?.dataset.playerLayout
    const durationMs = layout === 'full' && currentArtworkReady ? playbackTransitionDuration : 0
    const request: PlaybackTransitionRequest = {
      requestId: nextPlaybackTransitionRequestId(),
      target,
      trackId,
      durationMs,
      visualComplete: false,
    }
    playbackTransitionRequestRef.current = request
    setPlaybackTransitionPending(true)
    setPendingVisualPlaybackState(target)

    if (durationMs === 0) {
      queueMicrotask(() => completePlaybackVisualTransition(request.requestId))
    }

    let transitionResult: ReturnType<PlayerPlaybackViewModel['onPlayToggle']>
    try {
      transitionResult = playback.onPlayToggle({
        requestId: request.requestId,
        expectedTrackId: trackId,
        target,
        durationMs,
      })
    } catch {
      cancelPlaybackTransition()
      return
    }
    void Promise.resolve(transitionResult)
      .then((result) => {
        const activeRequest = playbackTransitionRequestRef.current
        if (!activeRequest || activeRequest.requestId !== request.requestId) return
        if (result && result.requestId !== request.requestId) return
        settlePlaybackTransitionIfComplete()
      })
      .catch(() => {
        if (playbackTransitionRequestRef.current?.requestId === request.requestId) {
          cancelPlaybackTransition()
        }
      })
  }, [
    cancelPlaybackTransition,
    completePlaybackVisualTransition,
    playback,
    playbackTransitionDuration,
    currentArtworkReady,
    settlePlaybackTransitionIfComplete,
    timeline.interaction,
    track?.id,
    visualPlaybackState,
  ])

  useSystemMedia(playback, dockArtworkLayer, handlePlayToggle, handlePreviousTrack, visualPlaybackState === 'playing', openList => {
    settingsActions.current?.close()
    closeEq()
    searchChange?.(false)
    playlist.onOpenChange(openList, true)
  })

  useEffect(() => {
    const request = playbackTransitionRequestRef.current
    if (!request) return
    settlePlaybackTransitionIfComplete()
  }, [
    playback.isPlaying,
    playback.transportSettledRequestId,
    playback.transportTransition,
    settlePlaybackTransitionIfComplete,
  ])

  useEffect(() => {
    const request = playbackTransitionRequestRef.current
    if (!request) return

    const contextInvalidated = request.trackId !== (track?.id ?? null)
      || playback.isAudioBusy
      || playback.isSelectionPending
      || timeline.interaction === 'seeking'
    if (contextInvalidated) cancelPlaybackTransition()
  }, [
    cancelPlaybackTransition,
    playback.isAudioBusy,
    playback.isSelectionPending,
    playbackTransitionPending,
    timeline.interaction,
    track?.id,
  ])

  useEffect(() => () => {
    playbackTransitionRequestRef.current = null
  }, [])

  const playlistTransportOnlyBusy = Boolean(
    playlist.isOpen
    && track
    && playback.isTransportBusy
    && !playback.isAudioBusy
    && !playback.isSelectionPending
    && timeline.interaction !== 'seeking',
  )

  if (startupError || startupArtworkTimedOut) return (
    <main className="flex min-h-screen items-center justify-center bg-background" data-startup-ready="true">
      <Empty>
        <EmptyHeader>
          <EmptyTitle>{startupError ? '播放列表加载失败' : '封面加载失败'}</EmptyTitle>
          <EmptyDescription>播放器启动未完成，请重新打开应用。</EmptyDescription>
        </EmptyHeader>
      </Empty>
    </main>
  )

  const lyricPanel = track ? (
    <LyricsPanel
      onSettings={trigger => { setLyricsOpen(false); setSettingsEntry({label:'歌词',target:'未找到歌词时',trigger,direct:true}) }}
      track={track}
      detailsPending={playback.detailsPending || deferredLyricsTrackId === track.id}
      positionSeconds={timeline.positionSeconds}
      interaction={timeline.interaction}
      visualClock={timeline.visualClock}
      lyricLayoutKey={lyricsOpen ? 'expanded-' + lyricLayoutKey : lyricLayoutKey}
      tightThresholdSeconds={appearance.player.lyricsTightThresholdSeconds}
      timeOffsetSeconds={lyricsOffset / 1000}
      onLineSelect={playbackTransitionPending ? () => undefined : timeline.onCommit}
    />
  ) : null

  return (
    <SongRatingContext.Provider value={songRatingContext}><TooltipProvider>
      <PlayerDragDiagnosticsPanel />
      {viewModel.folderSelection ? <FolderSelectionDialog folderSelection={viewModel.folderSelection} /> : null}
      <main
        className="player-shell"
        onPointerDownCapture={event => {
          event.currentTarget.toggleAttribute('data-touch-input', event.pointerType !== 'mouse')
        }}
        onPointerMoveCapture={event => {
          if (event.pointerType === 'mouse') event.currentTarget.removeAttribute('data-touch-input')
        }}
        data-cover-fade={displaySettings['皮肤/封面边缘'] === '边缘淡出' || undefined}
        data-bold-title={displaySettings['皮肤/加粗曲目标题'] === true || undefined}
        data-plain-titles={displaySettings['皮肤/文本背景'] === false || undefined}
        data-progress-style={displaySettings['皮肤/进度条样式'] || undefined}
        data-hide-player-rating={(displaySettings['播放器界面/评价类型'] === '已禁用' || displaySettings['播放器界面/评价类型'] === '5 星（仅菜单和列表）') || undefined}
        data-disable-rating={(displaySettings['播放器界面/评价类型'] === '已禁用') || undefined}
        data-window-leading-contrast={showAmbientContrast ? ambientContrast?.topLeft : undefined}
        data-window-actions-contrast={showAmbientContrast ? ambientContrast?.topRight : undefined}
        data-lyrics-contrast={showAmbientContrast ? ambientContrast?.lyrics : undefined}
        data-startup-ready={firstSurfaceReady}
        data-list-background={background.lists || undefined}
        data-panel-mode={panelMode}
        style={{ ...background.style, visibility: firstSurfaceReady ? undefined : 'hidden' } as CSSProperties}
        aria-hidden={!firstSurfaceReady || undefined}
        data-library-open={playlist.isOpen || searchOpen || undefined}
        data-library-overview={searchOpen || playlist.isOpen && playlist.library?.route?.view === 'overview' || undefined}
        data-content-state={contentState}
        data-playlist-transport-only-busy={playlistTransportOnlyBusy ? '' : undefined}
        data-window-fullscreen={nativeWindowState.fullscreen}
        aria-busy={contentState === 'loading'}
        aria-labelledby="app-title"
      >
        {playerMountedOnce && !dockArtworkLayer && <div className="ambient-cover" aria-hidden="true" />}
        {playerMountedOnce && artworkSlots.map((layer, slot) => (
          <AmbientArtwork
            key={`ambient-slot:${slot}`}
            maxBackingEdge={ambientBackingEdge}
            layer={layer?.phase === 'exiting' && retiredExitingLayerIds.has(layer.id) ? null : layer}
            role={layer
              && boundaryDragVisual
              && layer.phase === 'preview'
              && layer.previewTokenId === boundaryDragVisual.tokenId
              ? null
              : layer && retiringTrackCardSession?.outgoingLayerId === layer.id && layer.phase === 'exiting'
              ? 'outgoing'
              : layer && renderedTrackCardSession?.outgoingLayerId === layer.id
              ? 'outgoing'
              : layer && renderedTrackCardSession?.incomingLayerId === layer.id ? 'incoming' : null}
            progress={retiringTrackCardSession?.outgoingLayerId === layer?.id && layer?.phase === 'exiting'
              ? paintedExitProgress : paintedProgress}
            outgoingHandoffOpacity={retiringTrackCardSession?.outgoingLayerId === layer?.id && layer?.phase === 'exiting'
              ? retiringTrackCardSession?.outgoingHandoff?.opacity
              : renderedTrackCardSession?.outgoingLayerId === layer?.id
                ? renderedTrackCardSession?.outgoingHandoff?.opacity : undefined}
            outgoingReturnToCenter={retiringTrackCardSession?.outgoingLayerId === layer?.id && layer?.phase === 'exiting'
              ? retiringTrackCardSession?.outgoingReturnToCenter : renderedTrackCardSession?.outgoingReturnToCenter}
          />
        ))}
        {playlist.isOpen ? artworkSlots.map((layer, slot) => (
          <ArtworkReadinessProbe
            key={`artwork-readiness:${slot}`}
            layer={layer}
            onReady={markArtworkReady}
            onLoadError={markArtworkLoadError}
          />
        )) : null}
        {devAudioTools?.content}

        <LibraryChromeTransitionContext.Provider value={chromeTransition}>
        <LibraryDockContext.Provider value={libraryDockContext}>
        <LibrarySearchContext.Provider value={searchChange ? toggleGlobalSearch : undefined}>
        <LayoutGroup id="playlist-player-view-transition">
          <ResponsivePlayerLayout
            nativeWindowState={nativeWindowState}
            windowBar={(
              <WindowBar
                settingsOpen={!!settingsPage}
                onSettingsClick={trigger=>{
                  if (settingsPage) return settingsActions.current?.close()
                  setSettingsEntry({label:'设置',trigger})
                }}
                onWindowStateChange={setNativeWindowState}
                playlistOpen={blocksUnderlying || eqOpen || playlist.isOpen || searchOpen}
                libraryOverview={!blocksUnderlying && !eqOpen && !searchOpen && playlist.library?.route?.view === 'overview'}
                compactPlaylist={compactPlaylist && (blocksUnderlying || !eqOpen && (searchOpen || playlist.library?.route?.view !== 'overview'))}
                librarySidebarOpen={blocksUnderlying || searchOpen ? searchSidebarOpen : librarySidebarOpen}
                onOpenLibrarySidebar={() => setCompactSidebarOpen(true)}
                onTogglePlaylist={() => { if(eqOpen) closeEq(); else if (searchOpen) searchChange?.(false); else requestPlaylistOpenChange(!playlist.isOpen) }}
                hideInFullscreen={settingsPreferences.hideTitleBarFullscreen}
              />
            )}
          >
            <div className="search-return-page" hidden={searchOpen || eqOpen} aria-hidden={blocksUnderlying || eqOpen || undefined} inert={blocksUnderlying || searchOpen || eqOpen || undefined}>
            <AnimatePresence initial={false}>
              {!playlist.isOpen ? <motion.section
            key="player-detail"
            ref={bindPlayerStage}
            className="player-stage"
            data-playback-state={visualPlaybackState}
            style={playbackTransitionStyle}
            // The exiting library backdrop already reveals the player. Paint it underneath from frame one.
            initial={false}
            animate={{ opacity: 1 }}
            exit={{ opacity: appearanceMotion.disabled ? 1 : 0 }}
            transition={appearanceMotion.playerViewTransition}
            onTransitionEnd={handlePlaybackVisualTransitionEnd}
            aria-label={appCopy.shellLabel}
          >
            {track ? (
              <>
                <div
                  ref={trackCardDeckRef}
                  className="track-card-deck"
                  data-vertical-swipe={swipeEnabled || undefined}
                  {...coverDragProps}
                  style={trackCardGeometryReady && trackCardCoverGeometry ? {
                    perspectiveOrigin: `${trackCardCoverGeometry.centerX}px ${trackCardCoverGeometry.centerY}px`,
                  } : undefined}
                >
                  {/* Animated/inert planes can leave an input gap at the
                      resting cover position. This persistent region sits below
                      live cards, retaining touch intent without covering their
                      buttons or making decorative layers interactive. */}
                  {trackCardGeometryReady && trackCardCoverGeometry && !moreMenuOpen ? <div
                    className="cover-input-region"
                    aria-hidden="true"
                    style={{
                      position: 'absolute',
                      left: trackCardCoverGeometry.centerX - trackCardCoverGeometry.width / 2,
                      top: trackCardCoverGeometry.centerY - trackCardCoverGeometry.height / 2,
                      width: trackCardCoverGeometry.width,
                      height: trackCardCoverGeometry.height,
                      borderRadius: 'var(--player-cover-radius)',
                      pointerEvents: 'auto',
                      touchAction: swipeEnabled ? 'none' : 'pan-y',
                      zIndex: -1,
                    }}
                  /> : null}
                  {artworkSlots.filter((layer): layer is ArtworkVisualLayer => (
                    layer !== null && !(layer.phase === 'exiting' && retiredExitingLayerIds.has(layer.id))
                  )).map((layer) => {
                    if (layer.slot === null) return null
                    const pendingOutgoing = renderedTrackCardSession?.incomingLayerId === -1
                      && renderedTrackCardSession.outgoingLayerId === layer.id
                      && renderedTrackCardSession.key.startsWith('pending:')
                    const retiringLayer = (layer.phase === 'exiting' && retiringTrackCardSession?.outgoingLayerId === layer.id)
                      || (pendingOutgoing && retiringTrackCardSession?.incomingLayerId === layer.id)
                    const layerSession = retiringLayer ? retiringTrackCardSession
                      : pendingOutgoing ? null : renderedTrackCardSession
                    const role: TrackCardRole | null = layerSession?.outgoingLayerId === layer.id
                      ? 'outgoing' : layerSession?.incomingLayerId === layer.id ? 'incoming' : null
                    const acceptsDrag = layer.phase === 'active'
                      && !moreMenuOpen
                      && (renderedTrackCardSession === null || role === 'outgoing' || role === 'incoming')
                    return (
                      <TrackCardMotionLayer
                        key={`track-card:${layer.id}`}
                        canvasHost={coverHosts[layer.slot]}
                        layer={layer}
                        onCollapse={collapsePlayer}
                        ratingMode={ratingMode}
                        rating={feedback.ratingsByTrackId?.[layer.track.id] ?? (feedback.valuesByTrackId?.[layer.track.id] === 'liked' ? 5 : feedback.valuesByTrackId?.[layer.track.id] === 'disliked' ? 1 : 0)}
                        onRatingChange={feedback.onRatingChange ? dispatchRatingChange : undefined}
                        feedbackValue={feedback.ratingsByTrackId ? feedbackFromRating(feedback.ratingsByTrackId[layer.track.id] ?? 0) : feedback.valuesByTrackId?.[layer.track.id]}
                        onFeedbackToggle={dispatchFeedbackToggle}
                        onReady={markArtworkReady}
                        onLoadError={markArtworkLoadError}
                        role={role}
                        direction={layerSession?.direction ?? 1}
                        progress={retiringLayer ? paintedExitProgress : paintedProgress}
                        overshootX={trackCardOvershootX}
                        reducedMotion={trackCardReducedMotion}
                        coverGeometry={trackCardGeometryReady && trackCardCoverGeometry
                          ? trackCardCoverGeometry
                          : null}
                        acceptsDrag={acceptsDrag}
                        outgoingHandoff={role === 'outgoing' ? layerSession?.outgoingHandoff : undefined}
                        outgoingReturnToCenter={layerSession?.outgoingReturnToCenter}
                        onMoreOpenChange={layer.phase === 'active' ? handleMoreOpenChange : undefined}
                        moreActions={layer.phase === 'active' && role === null && playback.moreActions ? { ...playback.moreActions, desktopLyrics } : undefined}
                        metadataInteractive={layer.phase === 'active' && role === null && !moreMenuOpen && !playlist.isOpen && !searchOpen && !playback.moreActions?.disabled
                          && !playback.isAudioBusy && !playback.isSelectionPending && !playback.isTransportBusy && timeline.interaction !== 'seeking'}
                        onConsumedPointer={consumeMetadataPointer}
                        moreOpen={layer.phase === 'active' && role === null && moreMenuOpen}
                        suppressVisual={Boolean(
                          boundaryDragVisual
                          && role === 'incoming'
                          && layer.phase === 'preview'
                          && layer.previewTokenId === boundaryDragVisual.tokenId,
                        )}
                        ownsPlayerViewTransition={
                          !coverDragActive
                          && renderedTrackCardSession === null
                          && trackCardPreviewToken === null
                          && layer.phase === 'active'
                          && layer.track.id === track.id
                          && playerViewTransitionOwnerIds.has(layer.id)
                        }
                      />
                    )
                  })}
                  {trackCardGeometryReady && trackCardCoverGeometry && boundaryDragVisual ? (
                    <CategoryBoundaryPill
                      label={boundaryDragVisual.label}
                      direction={boundaryDragVisual.direction}
                      progress={trackCardProgress}
                      rawProgress={boundaryPillRawProgress}
                      commitProgress={TRACK_CARD_CATEGORY_BOUNDARY_COMMIT_PROGRESS}
                      coverGeometry={trackCardCoverGeometry}
                    />
                  ) : null}
                </div>

                <div className="track-meta-layout-spacer" aria-hidden="true" />
                <div className="track-lyrics-region">
                  {lyricsOpen ? (
                    <Dialog open onOpenChange={open => { if (!open) setLyricsOpen(false) }}>
                      <DialogContent className="gesture-lyrics" aria-describedby={undefined}>
                        <DialogTitle>{track.title}</DialogTitle>
                        {lyricPanel}
                      </DialogContent>
                    </Dialog>
                  ) : lyricPanel}
                </div>

                <AnimatePresence initial={false}>
                  {queue.isOpen ? (
                    <QueuePanel
                      background={listBackground}
                      tracks={queue.tracks}
                      unavailableTrackIds={queue.unavailableTrackIds}
                      currentTrackId={track.id}
                      playlistName={queue.playlistName}
                      onTrackSelect={playbackTransitionPending ? undefined : queue.onTrackSelect}
                    />
                  ) : null}
                </AnimatePresence>
              </>
            ) : <EmptyPlayerState
              state={contentState === 'track' ? 'empty' : contentState}
              statusText={playback.statusText}
              onOpenAudio={playback.onOpenAudio}
              openDisabled={playback.isAudioBusy || playback.isSelectionPending}
            />}

            <div className="player-control-region">
              <ExternalPlaybackModeControls
                playback={playback}
                playbackInfo={(
                  <PlaybackInfoButton
                    visible={Boolean(track)}
                    visualIsPlaying={visualPlaybackState === 'playing'}
                    currentTrack={track}
                    audioOutputInfo={playback.audioOutputInfo}
                  />
                )}
              />
              <MemoControlDock
                playback={fullDockPlayback}
                timeline={timeline}
                volume={volume}
                desktopLyrics={desktopLyrics}
                settingsMenu={dockSettings}
                visualIsPlaying={visualPlaybackState === 'playing'}
                playbackTransitionPending={playbackTransitionPending}
                playbackVisualReady={currentArtworkReady}
                onPlayToggle={handlePlayToggle}
                onHoldAction={runCoverAction}
                visualizationMode={visualizationMode}
                onVisualizationModeChange={setVisualizationMode}
                onVisualizationSettings={openVisualizationSettings}
                volumeStep={volumeStepToPercent(settingsPreferences.volumeStep)}
              />
            </div>
              </motion.section> : null}
            </AnimatePresence>
            </div>
          </ResponsivePlayerLayout>

          <div className="search-return-page" aria-hidden={blocksUnderlying || undefined} inert={blocksUnderlying || undefined}>
          <AnimatePresence initial={false}>
            {playlist.isOpen || searchOpen || eqOpen ? <PlaylistPlaybackDock key="library-session-dock"
              overlayOnly={!playlist.isOpen}
              settingsMenu={settingsMenu}
              controllerRef={libraryDockRef}
              controllerOffsetY={eqOpen ? undefined : dockBinding?.controllerOffsetY}
              controllerHidden={!eqOpen && dockBinding?.controllerHidden}
              selection={eqOpen ? undefined : dockBinding?.selection}
              playback={dockPlayback} timeline={timeline}
              playlistTrack={playlist.playbackDockTrack} playlistTracks={playlist.tracks}
              coverLayer={dockArtworkLayer}
              previewCoverLayer={dockPreviewLayer}
              previewCoverReady={previewArtworkReady}
              previewCoverEmpty={previewArtworkEmpty}
              requireCanvasPreview
              onPreviewCoverReady={dockPreviewLayer ? () => markArtworkReady(dockPreviewLayer.id) : undefined}
              onPreviewCoverError={dockPreviewLayer ? () => markArtworkLoadError(dockPreviewLayer.id) : undefined}
              visualIsPlaying={visualPlaybackState === 'playing'} playbackTransitionPending={playbackTransitionPending}
              onPlayToggle={handlePlayToggle}
              hideSearch={!eqOpen && playlist.library?.route?.view === 'category' && playlist.library.route.categoryId === 'queue'}
              searchOpen={!eqOpen && dockSearchOpen}
              onSearchToggle={eqOpen ? () => { closeEq(); searchChange?.(true) } : searchChange ? toggleGlobalSearch : dockBinding?.onSearchToggle}
              onClose={() => { closeEq(); if (searchOpen) searchChange?.(false); if (eqOpen || !searchOpen) requestPlaylistOpenChange(false) }}
              homeSelected={!eqOpen && !dockSearchOpen && playlist.isOpen}
              onHome={eqOpen ? () => { closeEq(); searchChange?.(false); if (!playlist.isOpen) requestPlaylistOpenChange(true) } : dockSearchOpen
                ? searchChange ? () => searchChange(false) : dockBinding?.onSearchToggle
                : playlist.library?.onOpenOverview}
            /> : null}
          </AnimatePresence>
          <div className="search-return-page" hidden={searchOpen || eqOpen} aria-hidden={blocksUnderlying || eqOpen || undefined} inert={blocksUnderlying || searchOpen || eqOpen || undefined}>
          <AnimatePresence initial={false}>
            {/* Fade the backdrop and outgoing content in the same commit. */}
            {playlist.isOpen ? <motion.div key="library-navigation-background" className="library-navigation-background" aria-hidden="true"
              variants={appearanceMotion.variants.backdrop} transition={appearanceMotion.playerViewTransition}
              initial="initial" animate="animate" exit="exit">{listBackground}</motion.div> : null}
            {playlist.isOpen && playlist.library?.route?.view === 'overview' ? <MediaLibraryPanel key="media-library-overview" playlist={playlist} /> : null}
            {playlist.isOpen && playlist.library?.route?.view === 'category' && playlist.library.route.categoryId === 'bookmarks' ? <BookmarksPanel onOpenLibrarySettings={openLibrarySettings} key="bookmarks" playlist={playlist} allSongsCoverStore={allSongsCoverStore} librarySidebarOpen={librarySidebarOpen} onLibrarySidebarOpenChange={setCompactSidebarOpen} /> : null}
            {playlist.isOpen && playlist.library?.route?.view === 'category' && playlist.library.route.categoryId === 'album' ? <AlbumLibraryPanel onOpenLibrarySettings={openLibrarySettings} key="album" controllerMode={controllerMode} timelineInteraction={timeline.interaction} playlist={playlist} allSongsCoverStore={allSongsCoverStore} librarySidebarOpen={librarySidebarOpen} onLibrarySidebarOpenChange={setCompactSidebarOpen} searchRequestId={searchRequestId} /> : null}
            {playlist.isOpen && playlist.library?.route?.view === 'category' && (playlist.library.route.categoryId === 'artist' || playlist.library.route.categoryId === 'album-artist' || playlist.library.route.categoryId === 'composer' || playlist.library.route.categoryId === 'year' || playlist.library.route.categoryId === 'genre') ? <AlbumLibraryPanel onOpenLibrarySettings={openLibrarySettings} key={playlist.library.route.categoryId} categoryId={playlist.library.route.categoryId} controllerMode={controllerMode} timelineInteraction={timeline.interaction} playlist={playlist} allSongsCoverStore={allSongsCoverStore} librarySidebarOpen={librarySidebarOpen} onLibrarySidebarOpenChange={setCompactSidebarOpen} searchRequestId={searchRequestId} /> : null}
            {playlist.isOpen && playlist.library?.route?.view === 'category' && ['folders', 'folder'].includes(playlist.library.route.categoryId) ? <FolderHierarchyPanel onOpenLibrarySettings={openLibrarySettings} key={playlist.library.route.categoryId} categoryId={playlist.library.route.categoryId === 'folder' ? 'folder' : 'folders'} controllerMode={controllerMode} timelineInteraction={timeline.interaction} playlist={playlist} allSongsCoverStore={allSongsCoverStore} librarySidebarOpen={librarySidebarOpen} onLibrarySidebarOpenChange={setCompactSidebarOpen} searchRequestId={searchRequestId} /> : null}
            {playlist.isOpen && playlist.library?.isOpen && playlist.library.route?.view !== 'overview' && !(playlist.library.route?.view === 'category' && ['bookmarks', 'folders', 'folder', 'album', 'artist', 'album-artist', 'composer', 'year', 'genre'].includes(playlist.library.route.categoryId)) ? (
              <PlaylistLibraryPanel ratingMode={ratingMode} ratingsByTrackId={feedback.ratingsByTrackId}
                onOpenLibrarySettings={openLibrarySettings}
                controllerMode={controllerMode}
                entryPosition={playlist.entryPosition}
                allSongsCoverStore={allSongsCoverStore}
                key={playlist.library?.route?.view === 'category' ? playlist.library.route.categoryId : 'playlist-management'}
                playlist={playlist}
                playback={playback}
                timeline={timeline}
                visualIsPlaying={visualPlaybackState === 'playing'}
                playbackTransitionPending={playbackTransitionPending}
                onPlayToggle={handlePlayToggle}
                onOpenPlayer={() => requestPlaylistOpenChange(false)}
                searchRequestId={searchRequestId}
                librarySidebarOpen={librarySidebarOpen}
                onLibrarySidebarOpenChange={setCompactSidebarOpen}
              />
            ) : null}
            {playlist.isOpen && !playlist.library?.isOpen ? (
              <OwnedPlaylistPanel
              onEntrySettled={onPlaylistNavigationSettled}
              controllerMode={controllerMode}
              key={playlist.deleteScope ?? playlist.library?.currentScope ?? playlist.playlistName ?? 'playlist'}
              ownerStateRef={playlistWindowOwnersRef}
              entryPosition={playlist.entryPosition}
              library={playlist.library}
              searchRequestId={searchRequestId}
              librarySidebarOpen={librarySidebarOpen}
              onLibrarySidebarOpenChange={setCompactSidebarOpen}
              tracks={playlist.tracks}
              artworkSource={playlist.artworkSource}
              artworkOwnerKey={playlist.artworkSource?.store}
              heroLease={heroHold}
              heroDisplayRevision={playlist.heroDisplayRevision}
              heroResuming={heroResuming}
              onHeroPublicationChange={recordHeroPublication}
              onHeroPublicationError={invalidateHeroPublication}
              fallbackArtworkSource={playlist.fallbackArtworkSource}
              unavailableTrackIds={playlist.unavailableTrackIds}
              playlistName={playlist.playlistName}
              metadataStatus={playlist.metadataStatus}
              currentTrackId={playlist.currentTrackId}
              totalDurationSeconds={playlist.totalDurationSeconds}
              totalDurationStatus={playlist.totalDurationStatus}
              totalDurationDetail={playlist.totalDurationDetail}
              shuffleMode={playlist.shuffleMode}
              onShuffleCycle={playlist.onShuffleCycle}
              onShufflePlay={playlist.onShufflePlay}
              isOpenAudioDisabled={playlist.isOpenAudioDisabled}
              onOpenAudio={playlist.onOpenAudio}
              onTrackSelect={playlist.onTrackSelect}
              deleteScope={playlist.deleteScope}
              canRemoveFromList={playlist.canRemoveFromList}
              onDeleteSongs={playlist.onDeleteSongs}
              onReorderSongs={playlist.onReorderSongs}
              onAddToQueue={playlist.onAddToQueue}
              onPreparePlaylistAdd={playlist.onPreparePlaylistAdd}
              onAddToPlaylist={playlist.onAddToPlaylist}
              onRemoveFromPlaylist={playlist.onRemoveFromPlaylist}
              onCreateAddPlaylist={playlist.onCreateAddPlaylist}
              isDeletePending={playlist.isDeletePending}
              onVisibleTrackIdsChange={playlist.onVisibleTrackIdsChange}
              playback={playback}
              timeline={timeline}
              visualIsPlaying={visualPlaybackState === 'playing'}
              playbackTransitionPending={playbackTransitionPending}
              onPlayToggle={handlePlayToggle}
              onClose={() => requestPlaylistOpenChange(false)}
              />
            ) : null}
          </AnimatePresence>

          </div>
          <div className="search-return-page" hidden={eqOpen} inert={eqOpen||undefined}>
          <AnimatePresence initial={false}>
            {searchOpen && <motion.div key="search-background" className="library-navigation-background search-background" aria-hidden="true"
              variants={appearanceMotion.variants.backdrop} transition={appearanceMotion.libraryNavigation.transition}
              initial="initial" animate="animate" exit="exit">{listBackground}</motion.div>}
          </AnimatePresence>
          {viewModel.search ? <MemoSearchPanel viewModel={viewModel} store={allSongsCoverStore} controllerMode={controllerMode} /> : null}
          </div>
          </div>
          <Equalizer visible={eqOpen} close={closeEq} paused={blocksUnderlying} track={playback.track} volume={volume}
            spectrum={visualizationScreen === 'equalizer' && playback.isPlaying && playback.track &&
              <EqualizerSpectrum options={visualization} trackId={playback.track.id} still={motionDisabled} />} />
          <ArtworkPicker settingsOpen={!!settingsPage} onSettings={() => setSettingsEntry({ label: '专辑封面', direct: true })} />
          {settingsPage && <PlayerSettings actionsRef={settingsActions} desktop={{
            record, recentLimit:limit,
            onSelectFolders:playlist.library?.onSelectFolders, onImportPlaylist:playlist.library?.onImportPlaylist,
            ratingMode, onRatingModeChange:handleRatingModeChange,
            controllerMode, onControllerModeChange:handleControllerModeChange,
            librarySettings, debugToolsEnabled:devAudioTools !== undefined,
            debugToolsOpen:devAudioTools?.isOpen, onDebugToolsOpenChange:devAudioTools?.onOpenChange,
            startupPage,onStartupPageChange:next=>{setStartupPage(next);persistStartupPage(next)},
            preferences:settingsPreferences,onPreferencesChange:handleSettingsPreferencesChange,
            desktopLyrics,
          }} initial={settingsPage} history={settingsHistory} onHistory={setSettingsHistory}
            onLiveDrawerChange={setSettingsLiveDrawer}
            direct={settingsEntry?.direct}
            initialTarget={settingsEntry?.target} onClose={closeSettings}
            sidebar={compactPlaylist ? null : <PlaylistLibrarySidebar library={searchSidebarLibrary} playlistName={playlist.playlistName ?? ''}
              trackCount={playlist.tracks.length} totalClock={null} coverTrack={playlist.playbackDockTrack}
              onCurrentPlaylist={() => navigateFromSearchSidebar(sidebarLibrary?.onOpen)} />} />}
          <Dialog open={searchSidebarOpen} onOpenChange={setCompactSidebarOpen}>
            <DialogContent id="playlist-library-overlay" showCloseButton={false} className="playlist-library-dialog" overlayClassName="playlist-library-backdrop"
              style={{ translate: '0 0', animationDuration: appearanceMotion.disabled ? '0s' : 'var(--app-motion-prototype-smart)' }}
              finalFocus={() => {
                const menu = document.getElementById('playlist-library-menu')
                return menu?.getClientRects().length ? menu : false
              }} aria-describedby={undefined}>
              <DialogTitle className="sr-only">媒体库</DialogTitle>
              <PlaylistLibrarySidebar library={searchSidebarLibrary} overlay playlistName={playlist.playlistName ?? ''}
                trackCount={playlist.tracks.length} totalClock={null} coverTrack={playlist.playbackDockTrack}
                onCurrentPlaylist={() => navigateFromSearchSidebar(sidebarLibrary?.onOpen)} />
            </DialogContent>
          </Dialog>
        </LayoutGroup>
        </LibrarySearchContext.Provider>
        </LibraryDockContext.Provider>
        </LibraryChromeTransitionContext.Provider>
        <AnimatePresence initial={false}>
          {visualizationScreen && visualizationScreen !== 'equalizer' && visualizationMode !== 'off' && (
            <VisualizationLayer key={visualizationScreen} screen={visualizationScreen} options={visualization} stage={playerStageRef} fullscreen={visualizationMode === 'fullscreen'}
              trackId={visualPlaybackState === 'playing' ? playback.track?.id ?? null : null}
              still={motionDisabled} close={closeVisualization} settings={openVisualizationSettings} />
          )}
        </AnimatePresence>
      </main>
    </TooltipProvider></SongRatingContext.Provider>
  )
}
