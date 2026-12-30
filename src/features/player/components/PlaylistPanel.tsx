import { fillRange } from '../model/selectionActions'
import { ChosenArt } from './ArtworkPicker'
import { useLibrarySearch } from '../hooks/useLibrarySearch'
import { PLAYLIST_READY_ROWS, playlistReadyMargin } from '../model/playlistScrollReadiness'
import { useCollectionDetailPresence } from '../hooks/useCollectionDetailPresence'
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type SyntheticEvent } from 'react'
import { PLAYLIST_SONG_LAYOUTS, PLAYLIST_LAYOUT_STORAGE_KEY, defaultPlaylistSongLevel, type PlaylistSongLayoutDescriptor } from '@/features/player/model/playlistSongLayouts'
import { motion, useIsPresent } from 'motion/react'
import { CollectionReturnIcon } from './CollectionReturnIcon'
import { Button } from '@/components/ui/button'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { useAppearance } from '@/features/appearance/hooks/useAppearance'
import { getShuffleModePresentation, showPlaybackModeToast } from '@/features/player/components/playbackModePresentation'
import { PlaylistActionButtons } from '@/features/player/components/PlaylistActionButtons'
import { PlaylistCard } from '@/features/player/components/PlaylistCard'
import { PlaylistCoverImage } from '@/features/player/components/PlaylistCoverImage'
import { PlaylistPlaybackDock } from '@/features/player/components/PlaylistPlaybackDock'
import { PlaylistLibrarySidebar } from '@/features/player/components/PlaylistLibrarySidebar'
import { useCollectionLayout } from '@/features/player/hooks/useCollectionLayout'
import { COMPACT_SWEEP_MARGIN_ROWS, SWEEP_MARGIN_ROWS, SWEEP_REUSE_MS, TILE_HEIGHT_SAMPLES, usePlaylistTileRenderWindow } from '@/features/player/hooks/usePlaylistTileRenderWindow'
import { useIdlePlaylistCollection } from '@/features/player/hooks/usePlaylistMemoryTarget'
import { usePlaylistSongReorder } from '@/features/player/hooks/usePlaylistSongReorder'
import { mergeFilteredSongOrder } from '@/features/player/model/manualSongOrderStorage'
import { CollectionHero } from '@/features/player/components/CollectionHero'
import { PlaylistHeroMoreMenu } from '@/features/player/components/PlaylistHeroMoreMenu'
import { useCollectionHeroMotion, useCollectionHeroVisibility } from '@/features/player/hooks/useCollectionHeroMotion'
import { useHeroTier } from '@/features/player/hooks/useHeroTier'
import { LibraryDockContext, useLibraryDockBinding } from '@/features/player/hooks/useLibraryDockBinding'
import { LibraryChromeTransitionContext } from '@/features/player/hooks/useLibraryChromeTransition'
import { readLibraryLayoutRect } from '@/features/player/model/libraryNavigationGeometry'
import type { PlaylistControllerMode } from '@/features/player/model/playlistControllerMode'
import { appCopy } from '@/features/player/model/playerCopy'
import { playlistArtworkTrackIds, retainedSweepIds, type PlaylistArtworkDirection, type PlaylistArtworkOrderInput } from '@/features/player/model/playlistArtworkOrder'
import type { ShuffleMode } from '@/features/player/model/playbackModes'
import { formatPlaylistDurationLabel, type PlaylistDurationStatus } from '@/features/player/model/playlistDuration'
import type { PlayerPlaybackViewModel, PlayerTimelineViewModel, PlayerPlaylistViewModel, PlaylistLibraryViewModel, PlaylistArtworkDemand, PlaylistTrackItemViewModel } from '@/features/player/model/playerUiViewModel'
import { heroPlaylistArtworkKey, isHeroArtworkKey, type PlaylistArtworkSnapshot, type PlaylistArtworkSource } from '@/features/player/model/playlistArtworkStore'
import type { PlaylistCoverImage as PlaylistCoverImageResource } from '@/features/player/model/playerUiViewModel'
import type { CoverPresentation } from '@/features/player/model/playlistCoverReadiness'
import { decideHeroLease, type HeroDisplayLease, type HeroLeasePublication } from '@/features/player/components/playlistHeroDisplayLease'

type PlaylistPanelProps = {
  deleteScope?: string | null
  canRemoveFromList?: boolean
  onDeleteSongs?: PlayerPlaylistViewModel['onDeleteSongs']
  onReorderSongs?: PlayerPlaylistViewModel['onReorderSongs']
  onAddToQueue?: PlayerPlaylistViewModel['onAddToQueue']
  onPreparePlaylistAdd?: PlayerPlaylistViewModel['onPreparePlaylistAdd']
  onAddToPlaylist?: PlayerPlaylistViewModel['onAddToPlaylist']
  onRemoveFromPlaylist?: PlayerPlaylistViewModel['onRemoveFromPlaylist']
  onCreateAddPlaylist?: PlayerPlaylistViewModel['onCreateAddPlaylist']
  isDeletePending?: boolean
  controllerMode?: PlaylistControllerMode
  entryPosition?: PlayerPlaylistViewModel['entryPosition']
  library?: PlaylistLibraryViewModel
  tracks: PlaylistTrackItemViewModel[]
  artworkSource?: PlayerPlaylistViewModel['artworkSource']
  fallbackArtworkSource?: PlayerPlaylistViewModel['fallbackArtworkSource']
  unavailableTrackIds?: ReadonlySet<string>
  playlistName?: string
  metadataStatus?: PlayerPlaylistViewModel['metadataStatus']
  currentTrackId?: string | null
  totalDurationSeconds?: number
  totalDurationStatus?: PlaylistDurationStatus
  totalDurationDetail?: string
  shuffleMode: ShuffleMode
  onShuffleCycle: () => void
  onShufflePlay?: PlayerPlaylistViewModel['onShufflePlay']
  isOpenAudioDisabled?: boolean
  onOpenAudio?: () => void
  onTrackSelect?: (trackId: string, orderedTrackIds?: readonly string[]) => void
  onVisibleTrackIdsChange?: (trackIds: readonly string[], keepPersistentArtwork?: boolean, showArtwork?: boolean, demand?: PlaylistArtworkDemand) => void
  /**
   * A hero image the display layer is still allowed to show, from a publication
   * that an earlier owner made for this same detail page.
   *
   * `PlayerSurface` retains one image across remounts. The panel may use it
   * while switching artwork owners or resuming the same detail from Now Playing.
   */
  heroLease?: HeroDisplayLease
  heroDisplayRevision?: number
  heroResuming?: boolean
  /**
   * Identity of the artwork owner currently supplying `artworkSource`.
   *
   * `PlayerShell` swaps the owner *and* the demand callback together when a track
   * click flips `isBrowsingActive`, but the callback this component receives is an
   * identity-stable wrapper (`OwnedPlaylistPanel`), and its own window key does not
   * contain the owner either. Measured before the fix: an owner handover produced
   * neither a demand effect re-run nor a dedupe miss, so the incoming owner never
   * received any demand and its hero lane issued no request at all — the hero stayed
   * at the row preview permanently.
   *
   * Carrying the owner identity into both the effect deps and the dedupe key makes
   * the handover re-report the window, which is what lets the incoming owner take
   * over the hero.
   */
  artworkOwnerKey?: unknown
  /**
   * Report the hero publication this panel is currently subscribed to.
   *
   * The display layer needs the owner's own snapshot — including its token and
   * hero key — to decide whether a held image still describes the page on screen,
   * and to know when the current owner has published and the hold may end. Never
   * called with a row fallback snapshot.
   */
  onHeroPublicationChange?: (publication: HeroLeasePublication | undefined, owner: unknown, heroKey: string | undefined) => void
  onHeroPublicationError?: (publication: HeroDisplayLease) => void
  onEntrySettled?: () => void
  playback: PlayerPlaybackViewModel
  timeline: PlayerTimelineViewModel
  visualIsPlaying: boolean
  playbackTransitionPending: boolean
  onPlayToggle: () => void
  onClose: () => void
  librarySidebarOpen?: boolean
  onLibrarySidebarOpenChange?: (open: boolean) => void
  searchRequestId?: number
}

const EMPTY_TRACK_IDS: readonly string[] = []

const DETAIL_LAYOUT_SELECTORS = {
  item: '[data-playlist-track-id]', cover: '.playlist-card-cover', copy: '.playlist-card-copy',
  getId: (element: HTMLElement) => element.dataset.playlistTrackId,
}

/** What the hero renders, and the lane it came from. */
type HeroArtworkSnapshot = Readonly<{
  image?: PlaylistCoverImageResource
  presentation?: CoverPresentation
  /** `true` when the snapshot came from the hero lane, `false` from the row fallback. */
  heroLane: boolean
  /** Hero key derived from the first row's key. */
  heroKey: string | undefined
  missing?: boolean
  /**
   * The owner's hero publication, and only that.
   *
   * Deliberately absent for the row fallback: a row snapshot carries the row's own
   * token and must never be handed to the display lease as if it were a hero
   * publication (lease §边界: only published hero images may be held).
   */
  publication: HeroLeasePublication | undefined
}>

const NO_HERO_ARTWORK: HeroArtworkSnapshot = {
  heroLane: false, heroKey: undefined, publication: undefined,
}

/**
 * Map an owner identity to a small stable integer.
 *
 * The panel only ever needs to know whether the owner *changed*, and the owner is
 * an opaque object it must not otherwise inspect. A module-level WeakMap keeps the
 * mapping stable across remounts (so a returning owner gets its old id back) and
 * lets collected owners be released with it.
 */
type PublishedArtworkWindow = {
  atScrollStart: boolean
  scrollingFast: boolean
  scrollDirection: PlaylistArtworkDirection
  owner: number
  heroEdge: number
  coverCssPixels: number
  dpr: number
  visibleIds: readonly string[]
  orderedIds: readonly string[]
}

function sameTrackOrder(left: readonly string[], right: readonly string[]) {
  return left.length === right.length && left.every((id, index) => id === right[index])
}

const artworkOwnerIds = new WeakMap<object, number>()
let nextArtworkOwnerId = 0
function artworkOwnerVersion(owner: unknown): number {
  if (owner === undefined || owner === null) return 0
  if (typeof owner !== 'object' && typeof owner !== 'function') return 0
  const key = owner as object
  const existing = artworkOwnerIds.get(key)
  if (existing !== undefined) return existing
  const id = ++nextArtworkOwnerId
  artworkOwnerIds.set(key, id)
  return id
}

/**
 * Subscribe to ONE artwork key and return the owner's own snapshot object.
 *
 * `useSyncExternalStore` compares the snapshot by identity on every read, so the
 * reader must return the owner's stored object rather than a projection. An
 * earlier version built a fresh object per call, which makes React re-render
 * forever. Projection happens in `useMemo` below instead.
 */
function useArtworkKeySnapshot(
  source: PlaylistArtworkSource | undefined,
  key: string | undefined,
): PlaylistArtworkSnapshot | undefined {
  const subscribe = useCallback((listener: () => void) => (
    source && key ? source.store.subscribe(key, listener) : () => {}
  ), [source, key])
  const snapshot = useCallback(() => (
    source && key ? source.store.getSnapshot(key) : undefined
  ), [source, key])
  return useSyncExternalStore(subscribe, snapshot, () => undefined)
}

/**
 * The hero's artwork, and which lane it came from.
 *
 * The hero key is **derived from the row key**, never rebuilt from parts: the
 * first three tuple elements then equal the row's by construction, so this panel
 * cannot compute a hero key the owner would not publish (plan R6).
 *
 * One-way fallback: a hero record is used when it exists, otherwise the same
 * track's row record is rendered. That is how "ordinary rows and the hero may
 * share an already-ready low-tier preview" is expressed, and rows never read the
 * hero — they only have their own key.
 *
 * The `presentation` returned always belongs to the `image` returned, because
 * both come from the same owner snapshot.
 */
function useHeroArtwork(
  source: PlaylistArtworkSource | undefined,
  firstTrackId: string | undefined,
): HeroArtworkSnapshot {
  const rowKey = source && firstTrackId ? source.keyByTrackId.get(firstTrackId) : undefined
  // A caller that already holds a hero key (never expected) would double-append;
  // `isHeroArtworkKey` keeps that from silently producing a 5-tuple.
  const heroKey = rowKey ? (isHeroArtworkKey(rowKey) ? rowKey : heroPlaylistArtworkKey(rowKey)) : undefined
  const hero = useArtworkKeySnapshot(source, heroKey)
  const row = useArtworkKeySnapshot(source, rowKey)
  return useMemo(() => {
    // A hero publication is only a publication when it carries the owner's token:
    // the display lease has to be able to hand that token back to the owner when
    // the element settles, so an untokened snapshot is treated as a row preview.
    const publication: HeroLeasePublication | undefined = hero?.coverThumbnail && hero.presentation && heroKey
      ? {
          heroKey,
          owner: source?.store,
          identity: hero.presentation.token.identity,
          image: hero.coverThumbnail,
          presentation: hero.presentation,
        }
      : undefined
    if (hero?.coverThumbnail) {
      return { image: hero.coverThumbnail, presentation: hero.presentation, heroLane: true, heroKey, publication }
    }
    if (row?.coverThumbnail) {
      return { image: row.coverThumbnail, presentation: row.presentation, heroLane: false, heroKey, publication: undefined }
    }
    return { ...NO_HERO_ARTWORK, heroKey, missing: hero?.hasLocalArtwork === false || row?.hasLocalArtwork === false }
  }, [hero, row, heroKey, source?.store])
}

/**
 * Whether a held hero image may still be rendered for the page on screen.
 *
 * The first row's hero key and the displayed source revision must still match.
 * The same owner may reuse its hold during an explicit return from Now Playing.
 */
function useApplicableHeroHold(
  hold: HeroDisplayLease | undefined,
  currentHeroKey: string | undefined,
  owner: unknown,
  displayRevision: number | undefined,
  resuming: boolean,
): HeroDisplayLease | undefined {
  return decideHeroLease({
    lease: hold, publication: undefined, currentHeroKey, currentOwner: owner,
    currentDisplayRevision: displayRevision, resuming,
  }).render
}

// Intrinsic line-count shapes cover both tile and extended metadata layouts.
type PlaylistCardRow = {
  start: number
  end: number
  top: number
  height: number
  anchor: HTMLElement
}

type PlaylistCardIndex = {
  cards: HTMLElement[]
  rows: PlaylistCardRow[]
  gridWidth: number
  gridHeight: number
  panelWidth: number
  panelHeight: number
}

// Build only when the DOM or layout changes. CSS can place more columns than
// data-layout-columns says, so the actual card offsets define the rows.
// Every layout uses the same validated grid geometry; irregular rows still
// fall back to live measurements instead of assuming a fixed card height.
function buildPlaylistCardIndex(grid: HTMLElement, panel: HTMLElement): PlaylistCardIndex | null {
  if (getComputedStyle(grid).display !== 'grid') return null
  const nodes = grid.querySelectorAll<HTMLElement>('[data-playlist-track-id]')
  if (nodes.length === 0 || nodes.length !== grid.children.length) return null
  const cards = [...nodes]
  const rows: PlaylistCardRow[] = []
  let rowLeft = -Infinity
  let cardWidth = 0
  const offsetParent = cards[0]?.offsetParent
  for (const [index, card] of cards.entries()) {
    if (card.parentElement !== grid || card.offsetParent !== offsetParent || !card.dataset.playlistTrackId) return null
    const top = card.offsetTop
    const left = card.offsetLeft
    const height = card.offsetHeight
    const width = card.offsetWidth
    if (height <= 0 || width <= 0 || (cardWidth && Math.abs(width - cardWidth) > 1)) return null
    cardWidth = width
    const row = rows[rows.length - 1]
    if (!row || top > row.top + 1) {
      if (row && (top < row.top + row.height - 1 || left > rowLeft + 1)) return null
      rows.push({ start: index, end: index + 1, top, height, anchor: card })
      rowLeft = left
    } else {
      if (top < row.top - 1 || Math.abs(height - row.height) > 1 || left <= rowLeft) return null
      row.end = index + 1
      rowLeft = left
    }
  }
  const columns = rows[0]!.end - rows[0]!.start
  if (rows.some((row, index) => index < rows.length - 1 && row.end - row.start !== columns)) return null
  return { cards, rows, gridWidth: grid.clientWidth, gridHeight: grid.clientHeight, panelWidth: panel.clientWidth, panelHeight: panel.clientHeight }
}

// Return complete rows around both boundaries, then use each card's live rect
// and the original ordering rules. Null means the full scan must be used.
function indexedPlaylistCandidates(index: PlaylistCardIndex, grid: HTMLElement, panel: HTMLElement, upper: number, lower: number): { cards: HTMLElement[]; start: number; end: number } | null {
  const { cards, rows } = index
  if (
    grid.children.length !== cards.length || cards[0] !== grid.firstElementChild
    || cards[cards.length - 1] !== grid.lastElementChild
    || index.gridWidth !== grid.clientWidth || index.gridHeight !== grid.clientHeight
    || index.panelWidth !== panel.clientWidth || index.panelHeight !== panel.clientHeight
    || grid.querySelector('.playlist-card:active')
  ) return null

  const rects = new Map<number, DOMRect>()
  const rowRect = (at: number): DOMRect | null => {
    const row = rows[at]
    if (!row || !row.anchor.isConnected || row.anchor.parentElement !== grid || cards[row.start] !== row.anchor
      || Math.abs(row.anchor.offsetTop - row.top) > 1 || Math.abs(row.anchor.offsetHeight - row.height) > 1) return null
    let rect = rects.get(at)
    if (!rect) {
      rect = row.anchor.getBoundingClientRect()
      if (Math.abs(rect.height - row.height) > 1) return null
      rects.set(at, rect)
    }
    return rect
  }
  const firstRect = rowRect(0)
  const lastRect = rowRect(rows.length - 1)
  if (!firstRect || !lastRect || Math.abs((lastRect.top - firstRect.top) - (rows[rows.length - 1]!.top - rows[0]!.top)) > 1) return null

  const boundary = (edge: number, useBottom: boolean): number | null => {
    let low = 0
    let high = rows.length
    while (low < high) {
      const mid = (low + high) >>> 1
      const rect = rowRect(mid)
      if (!rect) return null
      if ((useBottom ? rect.bottom : rect.top) <= edge) low = mid + 1
      else high = mid
    }
    return low
  }
  const first = boundary(upper, true)
  const after = boundary(lower, false)
  if (first === null || after === null || first > after) return null
  const start = Math.max(0, first - 1)
  const end = Math.min(rows.length, after + 1)
  for (const at of [start - 1, start, first, first + 1, after - 1, after, end - 1, end]) {
    if (at < 0 || at >= rows.length) continue
    const rect = rowRect(at)
    if (!rect) return null
    for (const neighbor of [at - 1, at + 1]) {
      if (neighbor < 0 || neighbor >= rows.length) continue
      const neighborRect = rowRect(neighbor)
      if (!neighborRect || (neighbor < at ? neighborRect.bottom > rect.top + 1 : rect.bottom > neighborRect.top + 1)) return null
    }
  }
  const firstCard = rows[start]!.start
  const endCard = rows[end - 1]!.end
  for (let i = firstCard; i < endCard; i++) {
    if (!cards[i].isConnected || cards[i].parentElement !== grid) return null
  }
  return { cards, start: firstCard, end: endCard }
}

// The list's real tags are not known yet. Show the shape of the list instead of
// any song text: a fabricated title, artist or album is indistinguishable from a
// real answer once the summary lands, and the hero already shows the true
// playlist name, song count and total duration.
export function PlaylistMetadataLoading({
  layout,
  trackCount,
}: {
  layout: PlaylistSongLayoutDescriptor
  trackCount: number
}) {
  const placeholderCount = layout.flow === 'tile'
    ? Math.min(12, Math.max(2, layout.columns * 3))
    : 8
  return (
    <div
      className="playlist-loading"
      data-layout-flow={layout.flow}
      data-layout-columns={layout.columns}
      style={layout.style}
      role="status"
      aria-live="polite"
      aria-busy="true"
    >
      <p className="playlist-loading-label">
        <span>{appCopy.playlistPage.loadingMetadata}</span>
        {trackCount > 0 ? (
          <span className="playlist-loading-count">{appCopy.playlistPage.count(trackCount)}</span>
        ) : null}
      </p>
      <div className="playlist-loading-grid" aria-hidden="true">
        {Array.from({ length: placeholderCount }, (_, index) => (
          <div className="playlist-loading-card" key={index}>
            {layout.showArtwork ? <span className="playlist-loading-cover" /> : null}
            <span className="playlist-loading-line" />
            <span className="playlist-loading-line playlist-loading-line-short" />
            {layout.flow !== 'tile' ? (
              <span className="playlist-loading-line playlist-loading-line-shortest" />
            ) : null}
          </div>
        ))}
      </div>
      <span className="sr-only">{appCopy.playlistPage.loadingMetadataDescription}</span>
    </div>
  )
}

export function PlaylistPanel({
  deleteScope,
  canRemoveFromList = false,
  onDeleteSongs,
  onReorderSongs,
  onAddToQueue,
  onPreparePlaylistAdd,
  onAddToPlaylist,
  onRemoveFromPlaylist,
  onCreateAddPlaylist,
  isDeletePending = false,
  controllerMode = 'movable',
  entryPosition,
  library,
  tracks,
  unavailableTrackIds,
  playlistName,
  metadataStatus = 'ready',
  currentTrackId,
  totalDurationSeconds,
  totalDurationStatus,
  totalDurationDetail,
  onShufflePlay,
  isOpenAudioDisabled,
  onTrackSelect,
  onVisibleTrackIdsChange,
  artworkSource,
  fallbackArtworkSource,
  heroLease,
  heroDisplayRevision,
  heroResuming = false,
  artworkOwnerKey,
  onHeroPublicationChange,
  onHeroPublicationError,
  onEntrySettled,
  playback,
  timeline,
  visualIsPlaying,
  playbackTransitionPending,
  onPlayToggle,
  onClose,
  librarySidebarOpen = false,
  onLibrarySidebarOpenChange,
  searchRequestId = 0,
}: PlaylistPanelProps) {
  const { appearance, icons: systemIcons, motion: appearanceMotion } = useAppearance()
  // Motion registers shared nodes at mount. Mode-specific keys below unmount
  // those nodes while their layoutId still identifies the old projection stack.
  const [heroOffscreen, setHeroOffscreen] = useState(false)
  const isPresent = useIsPresent()
  // Stable string id for the current artwork owner. Only its *change* matters, so a
  // WeakMap-based counter keeps this cheap and free of per-render allocation churn.
  const artworkOwnerId = useMemo(
    () => artworkOwnerVersion(artworkOwnerKey),
    [artworkOwnerKey],
  )
  // The hero's tier follows the viewport. Without this the tier is whatever the artwork hook
  // happened to measure when it first seeded its detail paths, so shrinking the window (or
  // dragging to a smaller display) keeps requesting the larger image indefinitely.
  //
  // The single hero stays warm while scrolling within this detail. Only an
  // exiting panel withdraws demand.
  const heroTier = useHeroTier(isPresent)
  const onEntrySettledRef = useRef(onEntrySettled)
  useLayoutEffect(() => { onEntrySettledRef.current = onEntrySettled }, [onEntrySettled])
  const entryMotionSettledRef = useRef(false)
  const entrySettledReportedRef = useRef(false)
  const backgroundFrame = useRef<number | null>(null)
  useLayoutEffect(() => () => {
    if (backgroundFrame.current !== null) {
      cancelAnimationFrame(backgroundFrame.current)
      backgroundFrame.current = null
    }
  }, [isPresent])
  const metadataStatusRef = useRef(metadataStatus)
  useLayoutEffect(() => { metadataStatusRef.current = metadataStatus }, [metadataStatus])
  const reportEntrySettled = useCallback(() => {
    if (!isPresent || !entryMotionSettledRef.current || entrySettledReportedRef.current || metadataStatusRef.current === 'loading') return
    if (backgroundFrame.current !== null) return
    // Let the outgoing grid unmount before enabling optional prefetch. Visible
    // thumbnails resume independently, including on an interrupted expansion.
    backgroundFrame.current = requestAnimationFrame(() => {
      backgroundFrame.current = requestAnimationFrame(() => {
        backgroundFrame.current = null
        entrySettledReportedRef.current = true
        onEntrySettledRef.current?.()
      })
    })
  }, [isPresent])
  useEffect(() => {
    if (isPresent && metadataStatus !== 'loading') reportEntrySettled()
  }, [isPresent, metadataStatus, reportEntrySettled])
  const chromeTransition = useContext(LibraryChromeTransitionContext)
  const publishDetailVisibility = chromeTransition.publishDetailVisibility
  const sharedScope = appearanceMotion.disabled || heroOffscreen ? undefined : library?.currentScope
  const handledEntryPositionIdRef = useRef<number | undefined>(undefined)
  const [selectMode, setSelectMode] = useState(false)
  const [reorderPreviewKeys, setReorderPreviewKeys] = useState<readonly string[] | null>(null)
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(new Set())
  const [filter, setFilter] = useState('')
  const [searchOpen, setSearchOpen] = useState(false)
  const [handledSearchRequestId, setHandledSearchRequestId] = useState(0)
  const searchInputRef = useRef<HTMLInputElement | null>(null)
  // A request can arrive before this animated panel mounts. Apply it on render
  // so the input exists when the layout effect focuses it, without a timer.
  if (searchRequestId !== handledSearchRequestId) {
    setHandledSearchRequestId(searchRequestId)
    if (searchRequestId > 0) setSearchOpen(true)
  }
  // The player owns the bounded thumbnail window across panel opens. Render
  // retained URLs on the first frame, before the new viewport report arrives.
  const [artworkWindowIds, setArtworkWindowIds] = useState<ReadonlySet<string>>(
    () => new Set(tracks.filter((track) => track.coverThumbnail).map((track) => track.id)),
  )
  const [atArtworkStart, setAtArtworkStart] = useState(true)
  const [artworkWindowRevision, setArtworkWindowRevision] = useState(0)
  // The failure state stays out of reach on purpose: the pipeline reports
  // nothing when artwork is dropped (see the note on PlaylistCardCoverState), and
  // every client-side heuristic for guessing it - per-src failure events, or a
  // grace deadline - reported "no cover" for artwork that was merely slow or
  // outside the decode window. A mute flat tile is the lesser artifact until the
  // visual pipeline can say "this one is gone".
  const panelRef = useRef<HTMLElement | null>(null)
  const heroArtworkRef = useRef<HTMLDivElement | null>(null)
  const entryCoverAnimation = useRef<Animation | null>(null)
  const localPlaybackDockRef = useRef<HTMLElement | null>(null)
  const dockContext = useContext(LibraryDockContext)
  const playbackDockRef = dockContext?.dockRef ?? localPlaybackDockRef
  const dockRouteKey = `tracks:${library?.currentScope ?? ''}`
  const heroActionsRef = useRef<HTMLDivElement | null>(null)
  const controllerActionsRef = useRef<HTMLDivElement | null>(null)
  const [controllerActionsVisible, setControllerActionsVisible] = useState(false)
  const focusedSearchRequestIdRef = useRef(0)
  const gridRef = useRef<HTMLDivElement | null>(null)
  const initialPositionAppliedRef = useRef(false)
  const artworkHoldIdsRef = useRef<ReadonlySet<string> | null>(null)
  const reorderHeldIdsRef = useRef(new Set<string>())
  const artworkWindowIdsRef = useRef<ReadonlySet<string>>(new Set())
  const publishedArtworkRef = useRef<PublishedArtworkWindow | null>(null)
  const metadataWindowKeyRef = useRef<string | null>(null)
  const loadingWindowKeyRef = useRef<string | null>(null)
  const [failedCoverSources, setFailedCoverSources] = useState<ReadonlyMap<string, string>>(() => new Map())
  const handleCoverFailed = useCallback((trackId: string, source: string) => {
    setFailedCoverSources(previous => previous.get(trackId) === source ? previous : new Map(previous).set(trackId, source))
  }, [])
  const query = filter.trim().toLowerCase()
  const filteredTracks = useMemo(() => {
    if (!query) return tracks
    return tracks.filter((track) => track.title.toLowerCase().includes(query)
      || track.artist.toLowerCase().includes(query) || track.album.toLowerCase().includes(query))
  }, [query, tracks])
  const filteredTrackIdsKey = useMemo(() => filteredTracks.map(track => track.id).join('\u0000'), [filteredTracks])
  const getOrderedTrackIds = useMemo(() => {
    let ids: readonly string[] | undefined
    return () => ids ??= filteredTrackIdsKey ? filteredTrackIdsKey.split('\u0000') : EMPTY_TRACK_IDS
  }, [filteredTrackIdsKey])
  const displayedTracks = useMemo(() => {
    if (!reorderPreviewKeys) return filteredTracks
    const byId = new Map(filteredTracks.map(track => [track.id, track]))
    return reorderPreviewKeys.flatMap(key => { const track = byId.get(key); return track ? [track] : [] })
  }, [filteredTracks, reorderPreviewKeys])
  const firstFilteredTrackId = filteredTracks[0]?.id
  const { level: layoutLevel, layout, announcement: layoutAnnouncement, flushTransition } = useCollectionLayout({
    panelRef, gridRef, layouts: PLAYLIST_SONG_LAYOUTS, storageKey: PLAYLIST_LAYOUT_STORAGE_KEY,
    defaultLevel: defaultPlaylistSongLevel, selectors: DETAIL_LAYOUT_SELECTORS, gestureArea: 'panel',
    deferTransition: true,
    announce: (nextLayout) => `歌曲视图已切换为${nextLayout.label}`,
    onBeforeTransition: (snapshot, grid) => {
      // Keep only currently loaded covers retained during the layout transition.
      artworkHoldIdsRef.current = snapshot ? new Set(
        [...grid.querySelectorAll<HTMLElement>('[data-playlist-track-id]')].flatMap((card) => {
          const trackId = card.dataset.playlistTrackId
          if (!trackId || !snapshot.get(trackId)?.cover) return []
          const image = card.querySelector<HTMLImageElement>('.playlist-card-cover-image')
          return image?.complete && image.naturalWidth > 0 && image.src.startsWith('blob:') ? [trackId] : []
        }),
      ) : null
    },
    onSettled: () => {
      const hadHold = artworkHoldIdsRef.current !== null
      artworkHoldIdsRef.current = null
      if (hadHold) setArtworkWindowRevision((previous) => previous + 1)
    },
  })

  const reorderEnabled = selectMode && isPresent && metadataStatus !== 'loading' && !isOpenAudioDisabled && !isDeletePending && Boolean(onReorderSongs && deleteScope)
  const fullReorderKeys = useMemo(() => reorderEnabled ? tracks.map(track => track.id) : EMPTY_TRACK_IDS, [reorderEnabled, tracks])
  const reorderSourceVersion = useMemo(() => reorderEnabled ? JSON.stringify([deleteScope, fullReorderKeys]) : '', [deleteScope, fullReorderKeys, reorderEnabled])
  const songReorder = usePlaylistSongReorder({
    enabled: reorderEnabled,
    scopeKey: deleteScope ?? '', sourceVersion: reorderSourceVersion,
    layoutKey: `${layoutLevel}:${filter}:${searchOpen}`, orderedKeys: reorderEnabled ? getOrderedTrackIds() : EMPTY_TRACK_IDS, selectedKeys: selectedIds,
    gridRef, scrollRef: panelRef,
    onPreview: setReorderPreviewKeys,
    onCommit: async draft => {
      const orderedKeys = mergeFilteredSongOrder(fullReorderKeys, draft.expectedKeys, draft.orderedKeys)
      return orderedKeys && onReorderSongs && deleteScope
        ? onReorderSongs({ scope: deleteScope, expectedKeys: fullReorderKeys, orderedKeys })
        : { ok: false, errorMessage: '列表已更改，请重新拖动排序。' }
    },
    retainArtwork: key => {
      const releases: (() => void)[] = []
      for (const source of [artworkSource, fallbackArtworkSource]) {
        const resourceKey = source?.keyByTrackId.get(key)
        if (source && resourceKey) releases.push(source.store.retain(resourceKey))
      }
      return () => { for (const release of releases.reverse()) release() }
    },
    holdContent: key => {
      reorderHeldIdsRef.current.add(key)
      setArtworkWindowRevision(previous => previous + 1)
      return () => { reorderHeldIdsRef.current.delete(key); setArtworkWindowRevision(previous => previous + 1) }
    },
  })

  const unavailable = useMemo(
    () => unavailableTrackIds ?? new Set<string>(),
    [unavailableTrackIds],
  )
  const tileWindowEnabled = displayedTracks.length > 100
    && metadataStatus !== 'loading' && !selectMode && !reorderPreviewKeys
    && (appearance.metadata.tier === 'standard' || !appearance.advanced.customCss.trim())
    && (appearance.metadata.tier !== 'experimental' || !appearance.experimental.layoutCss.trim())
  const firstFocusable = useMemo(() => tileWindowEnabled && onTrackSelect
    ? displayedTracks.findIndex(track => !unavailable.has(track.id)) : -1,
  [tileWindowEnabled, onTrackSelect, displayedTracks, unavailable])
  const lastFocusable = useMemo(() => tileWindowEnabled && onTrackSelect
    ? displayedTracks.findLastIndex(track => !unavailable.has(track.id)) : -1,
  [tileWindowEnabled, onTrackSelect, displayedTracks, unavailable])
  const beforeTileWindowScrollRef = useRef<((event: Event) => void) | null>(null)
  const tileWindow = usePlaylistTileRenderWindow({
    enabled: tileWindowEnabled, level: layout.level, fixedCardHeight: layout.flow !== 'tile',
    present: isPresent, panelRef, gridRef, tracks: displayedTracks,
    trackIdsKey: filteredTrackIdsKey, firstFocusable, lastFocusable, appearance,
    onBeforeScrollRef: beforeTileWindowScrollRef,
  })
  useLayoutEffect(() => {
    if (!tileWindow.measuring) flushTransition()
  }, [layoutLevel, tileWindow.measuring, flushTransition])
  const { measuring: measuringTileWindow, moveToIndex: moveToTileIndex, getTrackIndex, refresh: refreshTileWindow, getVisibleTrackBands, bounded: tileWindowBounded, scrollLayout } = tileWindow
  const refreshTileWindowRef = useRef(refreshTileWindow)
  useLayoutEffect(() => { refreshTileWindowRef.current = refreshTileWindow }, [refreshTileWindow])
  const [sweepRows, setSweepRows] = useState(0)
  useIdlePlaylistCollection(panelRef, tileWindowBounded && layout.level === 2 && isPresent)
  const scrollLayoutRef = useRef(scrollLayout)
  useLayoutEffect(() => { scrollLayoutRef.current = scrollLayout }, [scrollLayout])
  const getVisibleTrackBandsRef = useRef(getVisibleTrackBands)
  useLayoutEffect(() => { getVisibleTrackBandsRef.current = getVisibleTrackBands }, [getVisibleTrackBands])
  const tileWindowBoundedRef = useRef(tileWindowBounded)
  useLayoutEffect(() => { tileWindowBoundedRef.current = tileWindowBounded }, [tileWindowBounded])
  const displayedTracksRef = useRef(displayedTracks)
  useLayoutEffect(() => { displayedTracksRef.current = displayedTracks }, [displayedTracks])
  const totalClock = formatPlaylistDurationLabel({
    status: totalDurationStatus, totalSeconds: totalDurationSeconds,
  }, tracks.length)

  const { controllerMotion, returnTransition } = useCollectionHeroMotion({
    panelRef,
    dockRef: playbackDockRef,
    extraMovingRef: controllerActionsRef,
    mode: controllerMode,
    seeking: selectMode || timeline.interaction === 'seeking' || timeline.interaction === 'previewing',
    layoutKey: `${playlistName}:${layoutLevel}:${filteredTrackIdsKey}:${searchOpen}:${selectMode}`,
    controllerEnabled: Boolean(isPresent && (!dockContext || dockContext.activeRouteKey === dockRouteKey)),
    actionsPassed: controllerActionsVisible,
  })
  const rebaseController = controllerMotion.rebase
  useLayoutEffect(() => { if (selectMode && isPresent) rebaseController({ reveal: true }) }, [selectMode, isPresent, rebaseController])

  const clearArtworkWindow = useCallback(() => {
    if (artworkWindowIdsRef.current.size === 0) return
    const emptyWindow = new Set<string>()
    artworkWindowIdsRef.current = emptyWindow
    publishedArtworkRef.current = null
    setArtworkWindowIds(emptyWindow)
  }, [])

  // The player owns the bounded artwork window. Closing this temporary view
  // must not revoke its covers; playlist replacement/player disposal do that.

  const handleActivate = useCallback((trackId: string) => {
    onTrackSelect?.(trackId, getOrderedTrackIds())
  }, [onTrackSelect, getOrderedTrackIds])

  const handleToggleSelect = useCallback((trackId: string) => {
    setSelectedIds((previous) => {
      const next = new Set(previous)
      if (next.has(trackId)) next.delete(trackId)
      else next.add(trackId)
      return next
    })
  }, [])

  const handleEnterSelectMode = useCallback((trackId: string) => {
    setSelectMode(true)
    setSelectedIds((previous) => previous.has(trackId) ? previous : new Set(previous).add(trackId))
  }, [])

  const handleSelectModeToggle = useCallback(() => {
    setSelectMode((previous) => {
      if (previous) setSelectedIds(new Set())
      return !previous
    })
  }, [])

  const handleClearSelection = useCallback(() => setSelectedIds(new Set()), [])

  const globalSearch = useLibrarySearch()
  const handleSearchToggle = useCallback(() => {
    if (globalSearch) { globalSearch(); return }
    setSearchOpen((previous) => {
      if (previous) setFilter('')
      return !previous
    })
  }, [globalSearch])
  const selectableTracks = useMemo(
    () => unavailable.size === 0 ? filteredTracks : filteredTracks.filter((track) => !unavailable.has(track.id)),
    [filteredTracks, unavailable],
  )
  const selectedPlayableTracks = useMemo(
    () => selectedIds.size === 0 ? [] : tracks.filter((track) => selectedIds.has(track.id) && !unavailable.has(track.id)),
    [tracks, selectedIds, unavailable],
  )
  const allSelected = useMemo(
    () => selectedIds.size > 0 && selectableTracks.length > 0 && selectableTracks.every((track) => selectedIds.has(track.id)),
    [selectableTracks, selectedIds],
  )
  const dockSelection = {
    shareTargets: selectedIds.size === selectedPlayableTracks.length ? () => selectedPlayableTracks : undefined,
    infoTrack: selectedIds.size === 1 ? selectedPlayableTracks[0] : undefined,
    scope: deleteScope ?? dockRouteKey,
    active: selectMode, count: selectedIds.size, total: tracks.length, allSelected,
    canSelectAll: selectableTracks.length > 0,
    canPlay: Boolean(onTrackSelect && !isOpenAudioDisabled && selectedPlayableTracks.length),
    canCreatePlaylist: false,
    canDelete: Boolean(onDeleteSongs && selectedIds.size && !isOpenAudioDisabled && !isDeletePending),
    canAddToPlaylist: Boolean(onPreparePlaylistAdd && onAddToPlaylist && selectedIds.size && !isOpenAudioDisabled && !isDeletePending),
    onRange: () => setSelectedIds(fillRange(selectableTracks.map(track => track.id), selectedIds)),
      onAddToQueue: (placement?: import('../model/selectionActions').QueuePlacement) => onAddToQueue?.({ scope: deleteScope ?? null, songKeys: [...selectedIds] }, placement) ?? false,
    onPrepareAddToPlaylist: () => onPreparePlaylistAdd?.({ scope: deleteScope ?? null, songKeys: Object.freeze([...selectedIds]) }),
    onRefreshAddToPlaylist: onPreparePlaylistAdd,
    onAddToPlaylist,
    onRemoveFromPlaylist: onRemoveFromPlaylist ? async (...args: Parameters<NonNullable<PlayerPlaylistViewModel['onRemoveFromPlaylist']>>) => {
      const result = await onRemoveFromPlaylist(...args)
      const [snapshot, targetScope] = args
      if (targetScope === deleteScope) {
        const removedIds = new Set(snapshot.songKeys.filter(id => !result.failedKeys.includes(id)))
        setSelectedIds(previous => new Set([...previous].filter(id => !removedIds.has(id))))
      }
      return result
    } : undefined,
    onCreateAddPlaylist,
    onOpenPlaylistTarget: library?.onSelect,
    onPrepareDelete: () => onDeleteSongs && selectedIds.size ? {
      scope: deleteScope ?? null,
      songKeys: Object.freeze([...selectedIds]), canRemoveFromList,
    } : undefined,
    onDelete: onDeleteSongs ? async (...args: Parameters<NonNullable<PlayerPlaylistViewModel['onDeleteSongs']>>) => {
      const result = await onDeleteSongs(...args)
      setSelectedIds(previous => new Set([...previous].filter(id => !result.succeededKeys.includes(id))))
      return result
    } : undefined,
    onSelectAll: () => setSelectedIds(previous => {
      const next = new Set(previous)
      for (const track of selectableTracks) { if (allSelected) next.delete(track.id); else next.add(track.id) }
      return next
    }),
    onClear: handleClearSelection,
    onExit: () => { setSelectMode(false); setSelectedIds(new Set()) },
    onPlay: () => {
      if (isOpenAudioDisabled || !selectedPlayableTracks.length) return
      onTrackSelect?.(selectedPlayableTracks[0].id, selectedPlayableTracks.map(track => track.id))
    },
  }
  useLibraryDockBinding(dockRouteKey, {
    searchOpen, onSearchToggle: handleSearchToggle,
    controllerOffsetY: controllerMotion.offsetY, controllerHidden: selectMode ? false : controllerMotion.hidden,
    selection: dockSelection,
  })

  const handlePlay = useCallback(() => {
    const target = filteredTracks.find((track) => !unavailable.has(track.id))?.id
    if (!target) return
    onTrackSelect?.(target, filteredTracks.map((track) => track.id))
  }, [onTrackSelect, filteredTracks, unavailable])

  const { sectionControls } = useCollectionDetailPresence(chromeTransition.offscreenReturn, returnTransition, () => {
    entryMotionSettledRef.current = true
    reportEntrySettled()
  })

  // Keep the layoutId for the return trip. On entry the compositor can expand
  // the cover independently of React mounting rows and publishing thumbnails.
  useLayoutEffect(() => {
    const artwork = heroArtworkRef.current
    const duration = returnTransition.duration
    if (!isPresent || !sharedScope || !artwork || !duration) return
    // Playlist scopes contain a NUL separator, which CSS selectors cannot represent.
    const card = [...document.querySelectorAll<HTMLElement>('.playlist-management-card-button')]
      .find(node => node.dataset.playlistScope === sharedScope)?.querySelector('.playlist-management-cover')
    const from = card?.getBoundingClientRect()
    const to = artwork.parentElement?.getBoundingClientRect()
    const panel = panelRef.current
    if (!panel || panel.scrollTop > 0 || !from?.width || !from.height || !to?.width || !to.height) return
    const dx = from.left + from.width / 2 - to.left - to.width / 2
    const dy = from.top + from.height / 2 - to.top - to.height / 2
    const ease = returnTransition.ease
    const animation = artwork.animate([
      { transform: `translate(${dx}px, ${dy}px) scale(${from.width / to.width}, ${from.height / to.height})` },
      { transform: 'none' },
    ], {
      duration: duration * 1000,
      easing: Array.isArray(ease) ? `cubic-bezier(${ease.join(',')})` : 'ease-out',
    })
    entryCoverAnimation.current = animation
    const cancel = () => animation.cancel()
    panel.addEventListener('scroll', cancel, { once: true })
    window.addEventListener('resize', cancel, { once: true })
    return () => {
      panel.removeEventListener('scroll', cancel)
      window.removeEventListener('resize', cancel)
      entryCoverAnimation.current = null
      animation.cancel()
    }
  }, [isPresent, sharedScope, returnTransition])

  useLayoutEffect(() => {
    const panel = panelRef.current
    if (!panel) return
    if (entryPosition && handledEntryPositionIdRef.current !== entryPosition.requestId) {
      handledEntryPositionIdRef.current = entryPosition.requestId
      initialPositionAppliedRef.current = false
      if (entryPosition.target === 'top') {
        panel.scrollTo({ top: 0, behavior: 'instant' })
        refreshTileWindow()
        rebaseController({ reveal: true })
        initialPositionAppliedRef.current = true
        return
      }
    }
    if (initialPositionAppliedRef.current || !currentTrackId || measuringTileWindow) return
    const currentIndex = getTrackIndex(currentTrackId)
    if (currentIndex !== undefined && moveToTileIndex(currentIndex, true)) {
      rebaseController({ reveal: true })
      initialPositionAppliedRef.current = true
      return
    }
    const grid = gridRef.current
    if (!grid) return
    const currentCard = [...grid.querySelectorAll<HTMLElement>('[data-playlist-track-id]')]
      .find((card) => card.dataset.playlistTrackId === currentTrackId)
    if (!currentCard) return
    const panelRect = panel.getBoundingClientRect()
    const cardRect = currentCard.getBoundingClientRect()
    panel.scrollTop += cardRect.top - panelRect.top - (panel.clientHeight - cardRect.height) / 2
    rebaseController({ reveal: true })
    initialPositionAppliedRef.current = true
  }, [currentTrackId, filteredTrackIdsKey, entryPosition, metadataStatus, measuringTileWindow,
    moveToTileIndex, refreshTileWindow, getTrackIndex, rebaseController])

  useLayoutEffect(() => {
    if (!searchOpen || searchRequestId <= 0 || focusedSearchRequestIdRef.current === searchRequestId) return
    const panel = panelRef.current
    const input = searchInputRef.current
    if (!panel || !input) return
    focusedSearchRequestIdRef.current = searchRequestId
    // An explicit search request wins over initial current-track positioning.
    // Consume each request once so ordinary search-button toggles keep their behavior.
    initialPositionAppliedRef.current = true
    panel.scrollTo({ top: 0, behavior: 'instant' })
    refreshTileWindow()
    input.focus({ preventScroll: true })
    rebaseController({ reveal: true })
  }, [searchOpen, searchRequestId, refreshTileWindow, rebaseController])

  useLayoutEffect(() => {
    rebaseController({ reveal: true })
  }, [playlistName, rebaseController])

  useLayoutEffect(() => {
    rebaseController()
  }, [layoutLevel, filteredTrackIdsKey, searchOpen, selectMode, rebaseController])


  useCollectionHeroVisibility({ panelRef, artworkRef: heroArtworkRef, actionsRef: heroActionsRef,
    compactActionsRef: controllerActionsRef, present: Boolean(isPresent), heroOffscreen,
    onHeroOffscreen: setHeroOffscreen, onActionsPassed: setControllerActionsVisible,
    visibilityKey: `${currentTrackId}:${filteredTrackIdsKey}:${searchOpen}:${layoutLevel}`,
    routeKey: dockRouteKey, publishDetailVisibility,
  })

  useEffect(() => {
    const panel = panelRef.current
    const grid = gridRef.current
    if (!panel || !onVisibleTrackIdsChange) return
    // While the tag summary is still loading the grid is not mounted. Publishing
    // an empty window here would drop the persistent hero/dock leases, so only
    // the leading row is reported and no stale card window is claimed.
    if (metadataStatus === 'loading') {
      const loadingIds = firstFilteredTrackId ? [firstFilteredTrackId] : []
      const loadingKey = `\u0003loading\u0000${loadingIds.join('\u0000')}\u0000${layout.showArtwork}`
      if (loadingWindowKeyRef.current === loadingKey) return
      loadingWindowKeyRef.current = loadingKey
      // Both reported-window keys are invalidated exactly once, so the grid
      // republishes its real window as soon as the rows exist.
      invalidateReportedWindows()
      onVisibleTrackIdsChange(loadingIds, true, layout.showArtwork)
      return
    }
    loadingWindowKeyRef.current = null
    // Invalidate before even an empty text grid reports metadata-only demand.
    if (!layout.showArtwork) publishedArtworkRef.current = null
    if (!grid) {
      onVisibleTrackIdsChange([], true, layout.showArtwork)
      return
    }
    // Text metadata has its own window. Existing artwork follows the player's
    // bounded grace policy independently of these row geometry reports.
    metadataWindowKeyRef.current = null
    let frameId: number | null = null
    let fastScrollTimer: ReturnType<typeof setTimeout> | null = null
    let firstStepTimer: ReturnType<typeof setTimeout> | undefined
    let releaseRowsTimer: ReturnType<typeof setTimeout> | undefined
    let disposed = false
    let cardIndex: PlaylistCardIndex | null = null
    let indexDirty = true
    let previousScrollTop = panel.scrollTop
    let direction: PlaylistArtworkDirection = 0
    let scrollingFast = false
    let lastSweepPublish = -Infinity
    let settledSweepTop: number | undefined
    let speedWindowAbsDelta = 0
    let speedWindowStartAt = performance.now()
    const transformingCards = new Set<EventTarget>()
    // Keep the card preview stable during expansion. Resume the latest window
    // directly on completion or interruption, without remounting the grid.
    const entry = heroArtworkRef.current?.querySelector('img') ? entryCoverAnimation.current : null
    const publish = () => {
      frameId = null
      if (disposed || entry?.playState === 'running') return
      // Coalesce intermediate viewports. The last visible row in admission
      // order is entering the screen, so its covers have the longest to paint.
      if (layout.showArtwork && scrollingFast && publishedArtworkRef.current?.scrollingFast === true
        && publishedArtworkRef.current.owner === artworkOwnerId && tileWindowBoundedRef.current
        && publishedArtworkRef.current.scrollDirection === direction && performance.now() - lastSweepPublish < 96) return
      if (scrollingFast) lastSweepPublish = performance.now()
      const entries: PlaylistArtworkOrderInput[] = []
      let closestEdge: { distance: number; start: number; end: number } | undefined
      let fastCoverCssPixels = 0
      const tracksSnapshot = displayedTracksRef.current
      const scrollLayout = scrollLayoutRef.current
      if (tileWindowBoundedRef.current && transformingCards.size === 0 && scrollLayout && getVisibleTrackBandsRef.current) {
        // Match the dense DOM buffer. Prefetch is direction-first, so an
        // extra screen ahead can exhaust the 180 optional slots and evict
        // part of the next five-row reverse step (14 columns at 1440p).
        const readyMargin = layout.level === 2
          ? (settledSweepTop === panel.scrollTop ? COMPACT_SWEEP_MARGIN_ROWS : PLAYLIST_READY_ROWS) * scrollLayout.rowStride
          : playlistReadyMargin(panel.clientHeight, scrollLayout.rowStride)
        const bands = getVisibleTrackBandsRef.current(readyMargin)
        if (bands) {
          fastCoverCssPixels = bands.coverWidth
          const { columns, offsets, top, bottom, bandFirst, bandEnd } = bands
          for (let row = bandFirst; row < bandEnd; row += 1) {
            const rowStartTop = offsets[row]!
            const rowBottom = offsets[row + 1]! - scrollLayout.rowGap
            if (rowBottom <= top - readyMargin || rowStartTop >= bottom + readyMargin) continue
            const inViewport = rowBottom > top && rowStartTop < bottom
            if (scrollingFast && !inViewport) continue
            const side: -1 | 0 | 1 = inViewport ? 0 : rowBottom <= top ? -1 : 1
            const viewportDistance = inViewport ? 0 : side < 0 ? top - rowBottom : rowStartTop - bottom
            const firstIdx = row * columns
            const lastIdx = Math.min(tracksSnapshot.length, firstIdx + columns)
            if (!inViewport && layout.level === 2 && settledSweepTop !== undefined
              && (!closestEdge || viewportDistance < closestEdge.distance)) {
              closestEdge = { distance: viewportDistance, start: firstIdx, end: lastIdx }
            }
            if (firstIdx < lastIdx) entries.push({
              domIndex: firstIdx, endIndex: lastIdx, inViewport, viewportDistance, rowTop: rowStartTop, side,
            })
          }
        }
      }
      if (!fastCoverCssPixels && entries.length === 0) {
        const panelRect = panel.getBoundingClientRect()
        // The translucent playback dock overlays the scrollport; it does not
        // shorten it. Covers behind it remain physical viewport demand so they
        // are ready as the dock moves or a card emerges from underneath it.
        const viewportBottom = panelRect.bottom
        const sample = grid.querySelector<HTMLElement>('[data-playlist-track-id]')
        const rowStride = (sample?.getBoundingClientRect().height ?? 0) + (Number.parseFloat(getComputedStyle(grid).rowGap) || 0)
        const readyMargin = playlistReadyMargin(panelRect.height, rowStride)
        if (indexDirty) {
          cardIndex = buildPlaylistCardIndex(grid, panel)
          indexDirty = false
        }
        const candidates = cardIndex && transformingCards.size === 0
          ? indexedPlaylistCandidates(cardIndex, grid, panel, panelRect.top - readyMargin, viewportBottom + readyMargin)
          : null
        if (cardIndex && !candidates && transformingCards.size === 0
          && !grid.querySelector('.playlist-card:active')) indexDirty = true
        const cards = candidates?.cards ?? grid.querySelectorAll<HTMLElement>('[data-playlist-track-id]')
        const end = candidates?.end ?? cards.length
        for (let domIndex = candidates?.start ?? 0; domIndex < end; domIndex++) {
          const card = cards[domIndex]
          const trackId = card.dataset.playlistTrackId
          if (!trackId) continue
          const rect = card.getBoundingClientRect()
          if (rect.bottom <= panelRect.top - readyMargin || rect.top >= viewportBottom + readyMargin) continue
          const inViewport = rect.bottom > panelRect.top && rect.top < viewportBottom
          const side = inViewport ? 0 : rect.bottom <= panelRect.top ? -1 : 1
          const viewportDistance = inViewport ? 0 : side < 0 ? panelRect.top - rect.bottom : rect.top - viewportBottom
          entries.push({ trackId, domIndex, inViewport, viewportDistance, rowTop: card.offsetTop, side })
        }
      }
      const { visibleTrackIds, prefetchTrackIds } = playlistArtworkTrackIds(
        entries, tracksSnapshot, direction, !layout.showArtwork,
      )
      if (!layout.showArtwork) {
        // Returning to artwork must republish even if geometry/IDs are equal to
        // the last cover layout; the player may have expired its warm leases.
        publishedArtworkRef.current = null
        const orderedIds = visibleTrackIds
        // The owner participates: a click hands the panel to a different artwork owner
        // without changing a single id, and that new owner must still receive the hero
        // tier or its hero lane never starts.
        const windowKey = `${artworkOwnerId}\u0000${heroTier ?? 0}\u0000${orderedIds.join('\u0000')}`
        if (metadataWindowKeyRef.current === windowKey) return
        metadataWindowKeyRef.current = windowKey
        // A text layout renders no cards, so `showArtwork` is false — but the hero is not a
        // card: it keeps its own publication and must keep its measured tier. Omitting the
        // demand here used to mean "no hero wanted", which cleared the hero lane and left
        // the detail hero on the 256 row preview for as long as the text layout was active.
        // `coverCssPixels`/`dpr` describe the absent cards, so they are reported as the
        // resting values; only `heroEdge` is meaningful in this layout.
        onVisibleTrackIdsChange(orderedIds, true, false, {
          visibleIds: orderedIds,
          prefetchIds: [],
          heldIds: [],
          coverCssPixels: 128,
          dpr: window.devicePixelRatio || 1,
          heroEdge: heroTier,
        })
        return
      }
      // Geometry is recalculated on scroll as well as layout changes: the
      // prefetch observer alone cannot report motion inside its root margin.
      const heldIds = new Set(artworkHoldIdsRef.current)
      for (const id of reorderHeldIdsRef.current) heldIds.add(id)
      const nextWindow = new Set(visibleTrackIds)
      for (const id of heldIds) nextWindow.add(id)
      for (const id of prefetchTrackIds) nextWindow.add(id)
      const orderedIds = [...nextWindow]
      const coverCssPixels = fastCoverCssPixels || (grid.querySelector<HTMLElement>('.playlist-card-cover')?.getBoundingClientRect().width ?? 128)
      const dpr = window.devicePixelRatio || 1
      // A new owner or hero tier must receive the window even when the card IDs match.
      const heroEdge = heroTier ?? 0
      const atScrollStart = panel.scrollTop <= 0
      const published = publishedArtworkRef.current
      if (published && published.atScrollStart === atScrollStart
        && published.scrollingFast === scrollingFast
        && published.scrollDirection === direction
        && published.owner === artworkOwnerId && published.heroEdge === heroEdge
        && published.coverCssPixels === coverCssPixels && published.dpr === dpr
        && sameTrackOrder(visibleTrackIds, published.visibleIds) && sameTrackOrder(orderedIds, published.orderedIds)) return
      if (published?.atScrollStart !== atScrollStart) setAtArtworkStart(atScrollStart)
      const previousWindow = artworkWindowIdsRef.current
      const windowChanged = nextWindow.size !== previousWindow.size || orderedIds.some(id => !previousWindow.has(id))
      publishedArtworkRef.current = {
        atScrollStart,
        scrollingFast,
        scrollDirection: direction,
        owner: artworkOwnerId,
        heroEdge,
        coverCssPixels,
        dpr,
        visibleIds: visibleTrackIds,
        orderedIds,
      }
      if (windowChanged) {
        artworkWindowIdsRef.current = nextWindow
        if (!tileWindowBoundedRef.current) setArtworkWindowIds(nextWindow)
      }
      onVisibleTrackIdsChange(orderedIds, true, true, {
        atScrollStart,
        scrollingFast,
        scrollDirection: direction,
        visibleIds: visibleTrackIds,
        settledEdgeIds: closestEdge ? tracksSnapshot.slice(closestEdge.start, closestEdge.end).map(track => track.id) : undefined,
        sweepIds: scrollingFast && tileWindowBoundedRef.current && layout.level === 2
          && published?.scrollingFast && published.owner === artworkOwnerId
          && published.scrollDirection === direction && scrollLayout
          ? retainedSweepIds(published.visibleIds, visibleTrackIds, scrollLayout.columns) : undefined,
        prefetchIds: prefetchTrackIds,
        heldIds: [...heldIds],
        coverCssPixels,
        dpr,
        heroEdge: heroTier,
      })
    }
    const schedulePublish = () => {
      if (frameId === null) frameId = requestAnimationFrame(publish)
    }
    if (entry?.playState === 'running') {
      const resume = () => { if (!disposed) schedulePublish() }
      void entry.finished.then(resume, resume)
    }
    const syncScrollingFastAttr = (fast: boolean) => {
      const stride = scrollLayoutRef.current?.rowStride
      // Restore visible-cover demand immediately on release. Keep the recycled
      // row nodes for a quick re-grab, without extending the fast-scroll state.
      clearTimeout(releaseRowsTimer)
      if (fast && stride && layout.level === 2) {
        setSweepRows(Math.ceil(panel.clientHeight / stride) + 2 * SWEEP_MARGIN_ROWS + 1)
      } else {
        releaseRowsTimer = setTimeout(() => setSweepRows(0), SWEEP_REUSE_MS)
      }
      if (fast) grid.dataset.scrollingFast = 'true'
      else delete grid.dataset.scrollingFast
    }
    const clearFastScroll = (publishNow: boolean) => {
      if (fastScrollTimer !== null) {
        clearTimeout(fastScrollTimer)
        fastScrollTimer = null
      }
      if (!scrollingFast) return
      scrollingFast = false
      settledSweepTop = publishNow ? panel.scrollTop : undefined
      syncScrollingFastAttr(false)
      speedWindowAbsDelta = 0
      speedWindowStartAt = performance.now()
      if (publishNow && !disposed) {
        if (frameId !== null) {
          cancelAnimationFrame(frameId)
          frameId = null
        }
        refreshTileWindowRef.current(true)
        publish()
      }
    }
    let lastHandledScrollEvent: Event | undefined
    const onScroll = (event: Event) => {
      if (event === lastHandledScrollEvent) return
      lastHandledScrollEvent = event
      clearTimeout(firstStepTimer)
      firstStepTimer = undefined
      const top = panel.scrollTop
      const now = performance.now()
      const delta = top - previousScrollTop
      if (delta !== 0) settledSweepTop = undefined
      if (delta !== 0) direction = delta < 0 ? -1 : 1
      previousScrollTop = top
      const absDelta = Math.abs(delta)
      const rowStride = scrollLayoutRef.current?.rowStride || 200
      const elapsed = now - speedWindowStartAt
      // The first thumb movement after a pause can already cross several
      // rows. Do not start a full screen of reads for that transient window.
      if (!scrollingFast && layout.level === 2 && tileWindowBoundedRef.current
        && absDelta >= PLAYLIST_READY_ROWS * rowStride) {
        scrollingFast = true
        syncScrollingFastAttr(true)
      }
      if (elapsed > 96) {
        speedWindowAbsDelta = absDelta
        speedWindowStartAt = now
      } else {
        speedWindowAbsDelta += absDelta
        if (elapsed >= 12) {
          if (speedWindowAbsDelta >= rowStride * Math.max(1.2, (elapsed / 16) * 0.5)) {
            if (!scrollingFast) {
              scrollingFast = true
              syncScrollingFastAttr(true)
            }
          } else if (scrollingFast && elapsed >= 32 && speedWindowAbsDelta < rowStride * 0.45) {
            clearFastScroll(false)
          }
          if (elapsed >= 32) {
            speedWindowAbsDelta = 0
            speedWindowStartAt = now
          }
        }
      }
      if (scrollingFast) {
        if (fastScrollTimer !== null) clearTimeout(fastScrollTimer)
        // Native scrollbar releases can bypass the DOM pointerup handler.
        // Resume visible demand after one dense sweep interval without movement.
        fastScrollTimer = setTimeout(() => {
          fastScrollTimer = null
          clearFastScroll(true)
        }, layout.level === 2 && tileWindowBoundedRef.current ? 36 : 64)
      }
      // An isolated wheel step is already covered by the ready band. Give
      // a following thumb event a chance to narrow demand before starting
      // a whole viewport of reads for the first intermediate position.
      if (!scrollingFast && elapsed > 96 && layout.level === 2
        && tileWindowBoundedRef.current && absDelta >= rowStride && top > 0) {
        firstStepTimer = setTimeout(() => {
          firstStepTimer = undefined
          schedulePublish()
        }, 28)
      } else schedulePublish()
    }
    const onPointerRelease = () => {
      if (firstStepTimer !== undefined) {
        clearTimeout(firstStepTimer)
        firstStepTimer = undefined
        schedulePublish()
      }
      if (scrollingFast) {
        clearFastScroll(true)
      }
    }
    const invalidateIndex = () => {
      if (tileWindowBoundedRef.current) return
      indexDirty = true
      schedulePublish()
    }
    const onTransformStart = (event: TransitionEvent) => {
      if (event.propertyName !== 'transform' || !(event.target instanceof Element)
        || !event.target.matches('.playlist-card')) return
      transformingCards.add(event.target)
      schedulePublish()
    }
    const onTransformEnd = (event: TransitionEvent) => {
      if (event.propertyName !== 'transform' || !event.target) return
      transformingCards.delete(event.target)
      schedulePublish()
    }

    const cards = grid.querySelectorAll<HTMLElement>('[data-playlist-track-id]')
    if (cards.length === 0 && !grid.querySelector('.playlist-tile-measure')) {
      if (layout.showArtwork) clearArtworkWindow()
      onVisibleTrackIdsChange([], true, layout.showArtwork)
    }
    if (cards.length > 0) {
      // The initial placeholder count uses nominal columns. A wide tile grid
      // can mount many more rows before the first animation frame. Wait for
      // the parent artwork owner to commit, then report the measured window.
      if (layout.level === 2 && panel.scrollTop === 0 && tileWindowBounded) {
        queueMicrotask(() => {
          if (disposed || scrollingFast || panel.scrollTop !== 0) return
          if (frameId !== null) cancelAnimationFrame(frameId)
          publish()
        })
      } else schedulePublish()
    }
    beforeTileWindowScrollRef.current = onScroll
    panel.addEventListener('scroll', onScroll, { passive: true })
    grid.addEventListener('transitionrun', onTransformStart)
    grid.addEventListener('transitionend', onTransformEnd)
    grid.addEventListener('transitioncancel', onTransformEnd)
    const mutationObserver = new MutationObserver(invalidateIndex)
    mutationObserver.observe(grid, { childList: true })
    const resizeObserver = new ResizeObserver(invalidateIndex)
    resizeObserver.observe(panel)
    resizeObserver.observe(grid)
    window.addEventListener('resize', invalidateIndex)
    window.addEventListener('pointerup', onPointerRelease, { capture: true, passive: true })
    window.addEventListener('mouseup', onPointerRelease, { capture: true, passive: true })
    let resolution = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`)
    const onResolutionChange = () => {
      resolution.removeEventListener('change', onResolutionChange)
      resolution = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`)
      resolution.addEventListener('change', onResolutionChange)
      schedulePublish()
    }
    resolution.addEventListener('change', onResolutionChange)
    // Hoisted so the loading branch above can reset both reported keys even
    // though their normal values are produced by card geometry further down.
    function invalidateReportedWindows() {
      publishedArtworkRef.current = null
      metadataWindowKeyRef.current = null
    }
    return () => {
      if (beforeTileWindowScrollRef.current === onScroll) beforeTileWindowScrollRef.current = null
      disposed = true
      clearTimeout(firstStepTimer)
      panel.removeEventListener('scroll', onScroll)
      grid.removeEventListener('transitionrun', onTransformStart)
      grid.removeEventListener('transitionend', onTransformEnd)
      grid.removeEventListener('transitioncancel', onTransformEnd)
      mutationObserver.disconnect()
      resizeObserver.disconnect()
      window.removeEventListener('resize', invalidateIndex)
      window.removeEventListener('pointerup', onPointerRelease, { capture: true })
      window.removeEventListener('mouseup', onPointerRelease, { capture: true })
      resolution.removeEventListener('change', onResolutionChange)
      if (frameId !== null) cancelAnimationFrame(frameId)
      if (fastScrollTimer !== null) clearTimeout(fastScrollTimer)
      clearTimeout(releaseRowsTimer)
      delete grid.dataset.scrollingFast
      setSweepRows(0)
    }
  }, [filteredTrackIdsKey, firstFilteredTrackId, layout.level, layout.showArtwork, metadataStatus, onVisibleTrackIdsChange, artworkOwnerId, artworkWindowRevision, clearArtworkWindow, heroTier, tileWindowBounded])

  const playableTrackId = filteredTracks.find((track) => !unavailable.has(track.id))?.id
  const shuffleTracks = useMemo(() => filteredTracks.filter((track) => !unavailable.has(track.id)
    && (!selectMode || selectedIds.has(track.id))), [filteredTracks, unavailable, selectMode, selectedIds])

  const handleShuffle = useCallback(async () => {
    if (isOpenAudioDisabled || metadataStatus === 'loading' || !onShufflePlay || !shuffleTracks.length) return
    const succeeded = await onShufflePlay(shuffleTracks.map((track) => track.id))
    if (succeeded) showPlaybackModeToast({ ...getShuffleModePresentation('shuffle-all', systemIcons),
      label: `${appCopy.controls.shuffle} · ${appCopy.controls.playAllCategories}` }, { replay: true })
  }, [onShufflePlay, systemIcons, shuffleTracks, isOpenAudioDisabled, metadataStatus])

  const shufflePresentation = getShuffleModePresentation('shuffle-all', systemIcons)

  const firstTrack = tracks[0]
  // The hero has its own publication record, so it reads that record instead of
  // the first row's visual. `firstTrack` is only the *identity* of the track whose
  // cover the hero shows; its `coverThumbnail` is the ordinary row image and is
  // never rendered at hero size (plan §2, invariant: no row record exceeds 256).
  const heroTrackId = firstTrack && !unavailable.has(firstTrack.id) ? firstTrack.id : undefined
  const heroArtwork = useHeroArtwork(artworkSource, heroTrackId)
  // Hand the current owner's hero publication up to the display layer, which owns
  // the sticky hold across an owner handover (plan §3). Reported only when it is
  // really a hero publication: a row fallback carries the row's token and must
  // never be held as if the hero had published it.
  const heroPublication = heroArtwork.publication
  const currentHeroKey = heroArtwork.missing ? undefined : heroArtwork.heroKey
  const heroOwner = artworkSource?.store
  useLayoutEffect(() => {
    if (isPresent) onHeroPublicationChange?.(currentHeroKey ? heroPublication : undefined, heroOwner, currentHeroKey)
  }, [currentHeroKey, heroOwner, heroPublication, isPresent, onHeroPublicationChange])
  // What the hero actually renders.
  //
  // Precedence is: the owner's own hero publication, then a hold from a previous
  // owner, then the owner's ordinary row preview. The row preview is last on purpose:
  // it is the 256px card image, so letting it win would reintroduce exactly the
  // downgrade the hold exists to cover — and it does win for a frame or two on every
  // handover, because the incoming owner publishes rows long before its hero tier
  // arrives. Only the hold's own hero key may be substituted, and only when it
  // describes the page on screen.
  const heldHero = useApplicableHeroHold(heroLease, currentHeroKey, heroOwner, heroDisplayRevision, heroResuming)
  const preview = library?.items.find(item => item.scope === library.currentScope)?.coverTrack
  const heroImage = (heroArtwork.heroLane ? heroArtwork.image : (heldHero ?? heroArtwork).image)
    ?? (heroTrackId && !heroArtwork.missing && preview?.id === heroTrackId ? preview.coverThumbnail : undefined)
  const heroPresentation = heroArtwork.heroLane ? heroArtwork.presentation : heldHero ? undefined : heroArtwork.presentation
  const handleHeroPublicationError = () => {
    const failed = heroArtwork.heroLane ? heroPublication : heldHero
    if (failed) onHeroPublicationError?.(failed)
  }
  // The hero and menu covers are the only surfaces that render `firstTrack`'s
  // snapshot directly instead of reading a card's artwork store, so they have to
  // hand the element the owner's published token themselves.
  //
  // A token is only ever paired with the image it actually names. `heroImage` and
  // `heroPresentation` come from one snapshot, so `firstTrack.presentation`
  // is deliberately not consulted here: it belongs to the row publication.
  // `firstTrackCoverSource` stays as the last link of the fallback chain.
  const firstTrackCoverSource = firstTrack?.coverImage ?? firstTrack?.coverImageFallback
  const handleHeroCoverError = useCallback((event: SyntheticEvent<HTMLImageElement>) => {
    const image = event.currentTarget
    const fallback = firstTrack?.coverImageFallback
    if (fallback && image.src !== fallback) {
      image.src = fallback
      return
    }
    image.hidden = true
  }, [firstTrack?.coverImageFallback])
  const showExtendedMetadata = layout.flow !== 'tile'
  const { windows, spacerHeight, uniformHeight } = tileWindow
  // Present the initial batch together with the panel entry, without queuing a
  // separate opacity animation for every decoded tile in the densest grid.
  const immediateTileCovers = atArtworkStart && tileWindow.bounded && layout.level === 2
  const renderCard = useCallback((track: PlaylistTrackItemViewModel, index: number, slot?: number, pulseAllowed = true) => {
    return (
      <PlaylistCard
        key={slot ?? track.id}
        track={track}
        artworkSource={artworkSource}
        fallbackArtworkSource={fallbackArtworkSource}
        index={index}
        current={track.id === currentTrackId}
        unavailable={unavailable.has(track.id)}
        canActivate={onTrackSelect !== undefined}
        selectMode={selectMode}
        selected={selectedIds.has(track.id)}
        artworkVisible={tileWindow.bounded || artworkWindowIds.has(track.id)}
        pulseAllowed={pulseAllowed}
        denseTile={tileWindow.bounded && layout.level === 2}
        showExtendedMetadata={showExtendedMetadata}
        // Text and duration are prepared before this grid mounts. Keep them in
        // every card's first DOM frame; only the artwork window remains lazy.
        contentVisible
        contentRepresentative={false}
        coverFailed={failedCoverSources.get(track.id) === `${track.coverImage ?? track.coverImageFallback}\0${track.coverImageFallback ?? ''}`}
        onCoverFailed={handleCoverFailed}
        onActivate={handleActivate}
        onToggleSelect={handleToggleSelect}
        // Deliberately independent of presence. `useIsPresent` flips on the exact
        // frame this panel starts leaving AnimatePresence, so routing it through
        // this prop invalidated the memo on every one of N cards and made exit
        // animation start with a full-list reconciliation. Long-press during exit
        // is still impossible: the section is `inert` while `!isPresent`.
        onEnterSelectMode={handleEnterSelectMode}
      />
    )
  }, [artworkSource, fallbackArtworkSource, currentTrackId, unavailable, onTrackSelect, selectMode, selectedIds,
    tileWindow.bounded, layout.level, artworkWindowIds, showExtendedMetadata, handleActivate, handleToggleSelect, handleEnterSelectMode,
    failedCoverSources, handleCoverFailed])
  const { viewport } = tileWindow
  const cards = useMemo(() => {
    // Keep a uniform middle band connected across releases and re-grabs.
    // Changing parents on focus would detach the pressed button between
    // mousedown and mouseup, suppressing the browser's native click.
    const columns = scrollLayout?.columns ?? 0
    const visStartIdx = tileWindow.bounded && columns > 0 ? viewport.visFirst * columns : 0
    const visEndIdx = tileWindow.bounded && columns > 0 ? viewport.visEnd * columns : displayedTracks.length
    const isPulseAllowed = (i: number) => !tileWindow.bounded || columns <= 0 || (i >= visStartIdx && i < visEndIdx)
    const recycleRows = uniformHeight && !selectMode && columns > 0
    const lastPinned = recycleRows ? (Math.ceil(displayedTracks.length / columns) - 1) * columns : 0
    const children = []
    let previousEnd = 0
    const addSpacer = (end: number) => {
      const height = spacerHeight(previousEnd, end)
      if (height > 0) children.push(<div key={'spacer:' + previousEnd} className="playlist-tile-spacer" aria-hidden="true" style={{ height }} />)
    }
    for (const window of windows) {
      if (window.first > previousEnd) addSpacer(window.first)
      // Keep the same keyed band even when the viewport touches a pinned
      // boundary row. Otherwise the first drag remounts every card at once.
      const firstRow = Math.max(window.first, columns)
      const lastRow = Math.min(window.end, lastPinned)
      if (recycleRows && firstRow < lastRow && window.first <= viewport.visFirst * columns
        && window.end > viewport.visFirst * columns) {
        for (let i = window.first; i < firstRow; i++) children.push(renderCard(displayedTracks[i], i, undefined, isPulseAllowed(i)))
        // Keep row nodes connected when direction changes. The visual and
        // reading order follow the source index, independently of slot order.
        const rows: React.ReactNode[] = []
        // Reuse outgoing buttons even for jumps larger than the mounted band.
        // Include any extra adjacent pinned rows merged into this window.
        const slots = Math.max(lastRow - firstRow, (viewport.compactSlots ?? 32) * columns)
        for (let first = firstRow; first < lastRow; first += columns) {
          const row = []
          for (let i = first; i < first + columns; i++) row.push(renderCard(displayedTracks[i], i, i - first, isPulseAllowed(i)))
          const slot = (first % slots) / columns
          // The slot sequence wraps at most once. Keep the two runs in DOM
          // order and move only the wrapped prefix behind the leading run.
          // Settled rows are already in song order.
          const wrapped = sweepRows && first % slots < firstRow % slots
          const element = <div key={slot} style={wrapped ? { order: 1 } : undefined} className={sweepRows ? 'playlist-sweep-row' : 'playlist-static-row'}>{row}</div>
          if (sweepRows) rows[slot] = element
          else rows.push(element)
        }
        children.push(<div key="sweep" className={sweepRows ? 'playlist-sweep-band' : 'playlist-static-band'}>{rows}</div>)
        for (let i = lastRow; i < window.end; i++) children.push(renderCard(displayedTracks[i], i, undefined, isPulseAllowed(i)))
      } else {
        for (let i = window.first; i < window.end; i++) children.push(renderCard(displayedTracks[i], i, undefined, isPulseAllowed(i)))
      }
      previousEnd = window.end
    }
    if (previousEnd < displayedTracks.length) addSpacer(displayedTracks.length)
    return children
  }, [displayedTracks, renderCard, spacerHeight, windows, scrollLayout, uniformHeight, viewport, sweepRows, selectMode, tileWindow.bounded])

  const currentCollectionItem = useMemo(
    () => library?.currentScope ? library.items.find(item => item.scope === library.currentScope) : undefined,
    [library],
  )
  const currentTrack = useMemo(
    () => tracks.find((track) => track.id === currentTrackId),
    [tracks, currentTrackId],
  )
  const currentPlaylistRescanScope = currentCollectionItem?.sourceKind === 'm3u8'
    ? currentCollectionItem.scope
    : undefined
  const rescanPlaylistDisabled = Boolean(library?.isImportPending || library?.isFolderRescanPending || library?.isPlaylistRescanPending)

  function renderPlaylistActions(compact = false) {
    const returning = compact && !isPresent && chromeTransition.offscreenReturn && controllerActionsVisible
    const returnGeometry = () => {
      const panel = panelRef.current
      const actions = controllerActionsRef.current
      if (!panel || !actions) return { width: 0, originX: 0, originY: 0 }
      const source = readLibraryLayoutRect(panel)
      const controls = readLibraryLayoutRect(actions)
      return { width: source.width, originX: source.x + source.width / 2 - controls.x,
        originY: source.y + source.height / 2 - controls.y - controllerMotion.offsetY.get() }
    }
    return (
      <motion.div
        key={compact ? 'controller-actions' : heroOffscreen ? 'hero-actions-local' : 'hero-actions-shared'}
        ref={compact ? controllerActionsRef : heroActionsRef}
        className={compact ? "playlist-hero-actions playlist-controller-actions" : "playlist-hero-actions"}
        layout={compact || heroOffscreen ? undefined : 'position'}
        layoutId={!compact && sharedScope ? `playlist-library-actions:${sharedScope}` : undefined}
        role="group"
        aria-label="播放列表操作"
        data-selection-hidden={selectMode || undefined}
        aria-hidden={selectMode || compact && (!controllerActionsVisible || !isPresent) ? true : undefined}
        inert={selectMode || compact && (!controllerActionsVisible || !isPresent) ? true : undefined}
        data-actions-visible={compact ? String(controllerActionsVisible && isPresent) : undefined}
        custom={compact ? returnGeometry : undefined}
        variants={compact ? { ...appearanceMotion.variants.controllerActions,
          ...appearanceMotion.libraryNavigation.detailReturn.controllerOutgoing } : undefined}
        initial={compact ? 'hidden' : false}
        animate={compact ? returning ? 'exit' : controllerActionsVisible && isPresent ? 'visible' : 'hidden' : undefined}
        transition={compact ? returning ? appearanceMotion.libraryNavigation.transition : appearanceMotion.layoutTransition : { layout: returnTransition }}
        style={compact ? { y: controllerMotion.offsetY } : undefined}
      >
        <PlaylistActionButtons
          compact={compact}
          onBack={compact ? library?.onOpen ?? (() => panelRef.current?.focus({ preventScroll: true })) : undefined}
          shuffle={shufflePresentation} onShuffle={handleShuffle}
          shuffleDisabled={!shuffleTracks.length || !onShufflePlay || isOpenAudioDisabled || metadataStatus === 'loading'}
          onPlay={handlePlay} playDisabled={!playableTrackId || !onTrackSelect} playbackLocked={isOpenAudioDisabled}
          searchOpen={searchOpen} onSearch={handleSearchToggle}
          selectMode={selectMode} onSelect={handleSelectModeToggle}
          more={<PlaylistHeroMoreMenu scope={library?.currentScope} title={playlistName ?? appCopy.playlistPage.title} count={tracks.length} totalClock={totalClock} durationDetail={totalDurationDetail}
            onRescan={currentPlaylistRescanScope && library?.onRescanPlaylists ? () => library.onRescanPlaylists?.(currentPlaylistRescanScope) : undefined}
            rescanDisabled={rescanPlaylistDisabled}
            artwork={<ChosenArt artKey={'playlist:' + library?.currentScope}>{heroImage ? <PlaylistCoverImage image={heroImage} presentation={heroPresentation} onError={handleHeroPublicationError} />
              : firstTrackCoverSource ? <img src={firstTrackCoverSource} alt="" decoding="async" onError={handleHeroCoverError} /> : null}</ChosenArt>} />}
        />
      </motion.div>
    )
  }

  return (
    <>
      <PlaylistLibrarySidebar
        library={library}
        playlistName={playlistName ?? appCopy.playlistPage.title}
        trackCount={tracks.length}
        totalClock={totalClock}
        coverTrack={firstTrack}
        onCurrentPlaylist={() => panelRef.current?.focus({ preventScroll: true })}
      />
      <Dialog open={librarySidebarOpen} onOpenChange={onLibrarySidebarOpenChange}>
        <DialogContent
          id="playlist-library-overlay"
          showCloseButton={false}
          className="playlist-library-dialog"
          overlayClassName="playlist-library-backdrop"
          // Keep the longhand inline: CSS optimization folds `translate: none`
          // into transform, leaving the shared Dialog's centering translate active.
          style={{ translate: '0 0', animationDuration: appearanceMotion.disabled ? '0s' : 'var(--app-motion-prototype-smart)' }}
          finalFocus={() => {
            const menu = document.getElementById('playlist-library-menu')
            return menu?.getClientRects().length ? menu : false
          }}
          aria-describedby={undefined}
        >
          <DialogTitle className="sr-only">媒体库</DialogTitle>
          <PlaylistLibrarySidebar
            library={library ? { ...library, onSelectCategory: (categoryId) => { onLibrarySidebarOpenChange?.(false); library.onSelectCategory?.(categoryId) }, onOpen: () => { onLibrarySidebarOpenChange?.(false); library.onOpen() }, onSelect: (scope) => { onLibrarySidebarOpenChange?.(false); library.onSelect(scope) } } : undefined}
            overlay
            playlistName={playlistName ?? appCopy.playlistPage.title}
            trackCount={tracks.length}
            totalClock={totalClock}
            coverTrack={firstTrack}
            onCurrentPlaylist={() => onLibrarySidebarOpenChange?.(false)}
          />
        </DialogContent>
      </Dialog>
      <motion.section
        ref={panelRef}
        className="playlist-panel"
        data-metadata-loading={metadataStatus === 'loading' || undefined}
        data-select-mode={selectMode ? 'true' : undefined}
        variants={chromeTransition.offscreenReturn ? appearanceMotion.libraryNavigation.detailReturn.outgoing : appearanceMotion.variants.backdrop}
        transition={returnTransition}
        initial="initial"
        animate={sectionControls}
        style={{ zIndex: !isPresent && chromeTransition.offscreenReturn ? 31 : undefined }}
        inert={!isPresent || undefined}
        aria-hidden={!isPresent || undefined}
        aria-label={appCopy.playlistPage.title}
        tabIndex={-1}
      >
      <CollectionHero artworkRef={heroArtworkRef} offscreen={heroOffscreen} localProjection={heroOffscreen}
        artworkLayoutId={sharedScope ? `playlist-library-cover:${sharedScope}` : undefined}
        artworkTransition={{ duration: 0 }}
        titleLayoutId={sharedScope ? `playlist-library-name:${sharedScope}` : undefined}
        transition={returnTransition}
        artwork={<ChosenArt artKey={'playlist:' + library?.currentScope}>{heroImage ? <PlaylistCoverImage className="playlist-hero-image" image={heroImage}
          presentation={heroPresentation} onError={handleHeroPublicationError} />
          : firstTrackCoverSource ? <img className="playlist-hero-image" src={firstTrackCoverSource} alt="" aria-hidden="true" decoding="async" onError={handleHeroCoverError} /> : null}</ChosenArt>}
        category={<Button type="button" className="playlist-hero-category" size="sm" variant="ghost" aria-current="page"
          aria-label={library ? "返回播放列表管理" : undefined} onClick={library?.onOpen ?? (() => panelRef.current?.focus({ preventScroll: true }))}>
          <CollectionReturnIcon data-icon="inline-start" aria-hidden="true" />{appCopy.playlistPage.title}
        </Button>}
        close={<button type="button" className="playlist-close" aria-label={library ? "返回播放列表管理" : appCopy.playlistPage.close} onClick={library?.onOpen ?? onClose}><systemIcons.close /></button>}
        title={playlistName ?? appCopy.playlistPage.title}
        metadata={<p className="playlist-hero-meta"><systemIcons.music aria-hidden="true" />
          <span className="playlist-hero-count" aria-label={appCopy.playlistPage.count(tracks.length)}>{tracks.length}</span>
          <span className="playlist-hero-meta-sep" aria-hidden="true">|</span>
          <span className="playlist-hero-total" aria-live="polite" title={totalDurationDetail}>{totalClock}</span></p>}
        actions={renderPlaylistActions()} />

      {searchOpen ? (
        <div className="playlist-filter">
          <Input
            ref={searchInputRef}
            className="playlist-filter-input"
            autoFocus
            value={filter}
            onChange={(event) => {
              clearArtworkWindow()
              setFilter(event.target.value)
            }}
            placeholder={appCopy.playlistPage.filterPlaceholder}
            aria-label={appCopy.playlistPage.filterPlaceholder}
          />
        </div>
      ) : null}



      {metadataStatus === 'loading' ? (
        <PlaylistMetadataLoading layout={layout} trackCount={tracks.length} />
      ) : filteredTracks.length ? (
        <>
          <p className="sr-only" aria-live="polite" aria-atomic="true">{layoutAnnouncement}</p>
          <p className="sr-only" aria-live="polite" aria-atomic="true">{songReorder.announcement}</p>
          <div
            ref={gridRef}
            className="playlist-grid"
            onPointerDownCapture={songReorder.onPointerDownCapture}
            onClickCapture={songReorder.onClickCapture}
            onKeyDownCapture={songReorder.onKeyDownCapture}
            onKeyDown={event => {
              if (!tileWindow.bounded || event.key !== 'Tab' || event.defaultPrevented || !onTrackSelect) return
              const trackId = event.target instanceof HTMLElement ? event.target.dataset.playlistTrackId : undefined
              const index = trackId === undefined ? undefined : getTrackIndex(trackId)
              if (index === undefined) return
              const step = event.shiftKey ? -1 : 1
              let next = index + step
              while (next >= 0 && next < displayedTracks.length && unavailable.has(displayedTracks[next].id)) next += step
              if (next < 0 || next >= displayedTracks.length || windows.some(window => next >= window.first && next < window.end)) return
              if (tileWindow.focusIndex(next)) event.preventDefault()
            }}
            data-content-window={tileWindow.bounded ? 'bounded' : 'full'}
            data-layout-level={layout.level}
            data-layout-flow={layout.flow}
            data-layout-columns={layout.columns}
            data-fixed-tiles={uniformHeight ? 'true' : undefined}
            data-cover-motion={appearanceMotion.disabled || immediateTileCovers ? 'off' : undefined}
            style={{ ...layout.style, touchAction: 'pan-y', ...(uniformHeight ? { '--measured-tile-height': uniformHeight + 'px' } : {}) }}
          >
            {tileWindowEnabled ? <div className="playlist-tile-measure" aria-hidden="true" inert>
              {(layout.flow === 'tile' ? TILE_HEIGHT_SAMPLES : TILE_HEIGHT_SAMPLES.slice(0, 1)).map((sample, index) => <button key={index} type="button" className="playlist-card" tabIndex={-1}>
                <span className="playlist-card-cover" />
                <span className="playlist-card-copy">
                  <span className="playlist-card-title">{sample.title}</span>
                  {sample.secondary ? <span className={sample.secondary}>{'empty' in sample ? '' : 'A'}</span> : null}
                </span>
              </button>)}
            </div> : null}
            {cards}
          </div>
        </>
      ) : (
        <Empty className="playlist-empty">
          <EmptyHeader>
            <EmptyTitle>{appCopy.playlistPage.emptyTitle}</EmptyTitle>
            <EmptyDescription>{appCopy.playlistPage.emptyDescription}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
      </motion.section>
      {renderPlaylistActions(true)}
      {!dockContext ? <PlaylistPlaybackDock
        controllerRef={playbackDockRef}
        controllerOffsetY={controllerMotion.offsetY}
        controllerHidden={selectMode ? false : controllerMotion.hidden}
        selection={dockSelection}
        playback={playback}
        timeline={timeline}
        visualIsPlaying={visualIsPlaying}
        playbackTransitionPending={playbackTransitionPending}
        playlistTracks={tracks}
        playlistTrack={currentTrack}
        onPlayToggle={onPlayToggle}
        searchOpen={searchOpen}
        onSearchToggle={handleSearchToggle}
        onClose={onClose}
        onHome={searchOpen ? handleSearchToggle : library?.onOpenOverview}
        homeSelected={!searchOpen}
      /> : null}
    </>
  )
}
