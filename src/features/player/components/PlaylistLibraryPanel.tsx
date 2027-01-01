import { removalActions } from '../model/selectionRemoval'
import { fillRange, playlistActions } from '../model/selectionActions'
import { ChosenArt } from './ArtworkPicker'
import { playlistArt } from '../hooks/artChoices'
import { AllSongsListOptionsDialog } from './AllSongsListOptionsDialog'
import { LibraryListOptionsDialog } from './LibraryListOptionsDialog'
import { ALL_SONGS_SORT_OPTIONS, isAllSongsSingleLineLayout, newAllSongsShuffleSeed, readAllSongsOptions, sortAllSongs, writeAllSongsOptions, type AllSongsSort } from '../model/allSongsListOptions'
import { highestRatedSongs } from '../model/highestRated'
import { DEFAULT_MOST_PLAYED_OPTIONS } from '../model/mostPlayed'
import { defaultSongRootLayout, PLAYLIST_ROOT_SORTS, readSongRootListOptions, sortPlaylistRootItems, STREAM_ROOT_SORTS, writeSongRootListOptions, type SongRootListOptions } from '../model/songRootListOptions'
import { formatDurationClock } from '../model/playlistDuration'
import type { RatingMode } from '../model/trackRating'
import type { TrackRating } from '../model/playerTypes'
import streamRootIcon from '@/assets/media-library/streams-root.svg'
import { STREAMS_SCOPE, STREAMS_LAYOUT_STORAGE_KEY, defaultStreamsLevel } from '../model/streams'
import { normalizeAudioSourcePath, playlistCardContentShape } from '../model/playlistTrackSummary'
import { useLibrarySearch } from '../hooks/useLibrarySearch'
import { CollectionQuickIndex } from './CollectionQuickIndex'
import { useCollectionReturnTransition } from '../hooks/useCollectionHeroMotion'
import { useCollectionEntryProjection } from '../hooks/useCollectionEntryProjection'
import { CollectionManagementHeader } from '@/features/player/components/CollectionManagementHeader'
import { LibraryRootMenu } from '@/features/player/components/LibraryRootMenu'
import { useCollectionManagementChrome } from '@/features/player/hooks/useCollectionManagementChrome'
import { useLibraryPreferences } from '../hooks/useLibraryPreferences'
import { mediaLibraryCategories } from '@/features/player/model/mediaLibraryCategories'
import { DEFAULT_LONG_TRACKS_MIN_DURATION_MS } from '@/features/player/model/longTracks'
import { memo, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { LibraryChromeTransitionContext } from '@/features/player/hooks/useLibraryChromeTransition'
import { motion, useIsPresent } from 'motion/react'
import { LibraryDockContext, useLibraryDockBinding } from '@/features/player/hooks/useLibraryDockBinding'
import { usePlaylistControllerMotion } from '@/features/player/hooks/usePlaylistControllerMotion'
import type { PlaylistControllerMode } from '@/features/player/model/playlistControllerMode'
import { PlaylistActionButtons } from '@/features/player/components/PlaylistActionButtons'
import { getShuffleModePresentation, showPlaybackModeToast } from '@/features/player/components/playbackModePresentation'
import { appCopy } from '@/features/player/model/playerCopy'
import { useAllSongsRenderWindow } from '@/features/player/hooks/useAllSongsRenderWindow'
import { useCollectionRenderWindow } from '@/features/player/hooks/useCollectionRenderWindow'
import { useIdlePlaylistCollection } from '@/features/player/hooks/usePlaylistMemoryTarget'
import { useAllSongsTileNavigation } from '@/features/player/hooks/useAllSongsTileNavigation'
import { libraryCoverStart } from '@/features/appearance/model/appearanceMotion'
import { usePlaylistSongReorder } from '@/features/player/hooks/usePlaylistSongReorder'
import { mergeFilteredSongOrder } from '@/features/player/model/manualSongOrderStorage'
import { useCollectionLayout } from '@/features/player/hooks/useCollectionLayout'
import { useAllSongsCoverPresentation, useAllSongsWindow, type AllSongsCoverStore } from '@/features/player/hooks/useAllSongsWindow'
import { compareByQuickIndex } from '@/features/player/model/quickIndex'
import { PlaylistCard } from '@/features/player/components/PlaylistCard'
import { usePlaylistCardLongPress } from '@/features/player/hooks/usePlaylistCardLongPress'
import { PlaylistMetadataLoading } from '@/features/player/components/PlaylistPanel'
import { PLAYLIST_SONG_LAYOUTS, ALL_SONGS_LAYOUT_STORAGE_KEY, defaultAllSongsLevel } from '@/features/player/model/playlistSongLayouts'
import { PLAYLIST_MANAGEMENT_LAYOUTS, PLAYLIST_MANAGEMENT_LAYOUT_STORAGE_KEY, defaultPlaylistManagementLevel } from '@/features/player/model/playlistManagementLayouts'
import { useAppearanceMotion, useSystemIcons } from '@/features/appearance/hooks/useAppearance'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { LibraryCover, PlaylistLibrarySidebar } from '@/features/player/components/PlaylistLibrarySidebar'
import type { AllSongsItem, PlayerPlaybackViewModel, PlayerPlaylistViewModel, PlayerTimelineViewModel, PlaylistLibraryItem } from '@/features/player/model/playerUiViewModel'
import type { PlaylistArtworkSource } from '@/features/player/model/playlistArtworkStore'
import moreIcon from '@/assets/playlist-library/94abf.svg'

const EMPTY_SONG_COVERS: readonly AllSongsItem[] = []
const MANAGEMENT_LAYOUT_SELECTORS = {
  item: '[data-playlist-scope]', cover: '.playlist-management-cover', copy: '.playlist-management-copy',
  getId: (element: HTMLElement) => element.dataset.playlistScope,
}
const ALL_SONGS_LAYOUT_SELECTORS = {
  item: '[data-song-key]', cover: '.playlist-card-cover', copy: '.playlist-card-copy',
  getId: (element: HTMLElement) => element.dataset.songKey,
}
const MotionEmpty = motion.create(Empty)
function defaultPlaylistRootLayout() {
  try {
    const legacy = localStorage.getItem('spmusic.playlist-management.layout-level.v1')
    if (legacy !== null && /^[0-5]$/.test(legacy)) return defaultPlaylistManagementLevel()
  } catch { /* Use the playlist root default. */ }
  return 3
}

type RootOptionSort = AllSongsSort | typeof STREAM_ROOT_SORTS[number]['value'] | typeof PLAYLIST_ROOT_SORTS[number]['value'] | ''

type Props = {
  ratingMode?: RatingMode
  ratingsByTrackId?: Readonly<Record<string, TrackRating>>
  controllerMode?: PlaylistControllerMode
  entryPosition?: PlayerPlaylistViewModel['entryPosition']
  playlist: PlayerPlaylistViewModel
  allSongsCoverStore: AllSongsCoverStore
  librarySidebarOpen: boolean
  onLibrarySidebarOpenChange: (open: boolean) => void
  searchRequestId?: number
  playback: PlayerPlaybackViewModel
  timeline: PlayerTimelineViewModel
  visualIsPlaying: boolean
  playbackTransitionPending: boolean
  onPlayToggle: () => void
  onOpenPlayer: () => void
  onOpenLibrarySettings?: (returnFocus?: HTMLElement | null) => void
}

type AllSongsCardProps = {
  queued?: boolean
  hideRating?: boolean
  rating?: TrackRating
  ratingMode?: RatingMode
  playCount?: number
  item: AllSongsItem
  index: number
  store: AllSongsCoverStore
  artworkSource?: PlaylistArtworkSource
  fallbackArtworkSource?: PlaylistArtworkSource
  current: boolean
  canActivate: boolean
  selectMode: boolean
  showReorderHandle: boolean
  selected: boolean
  artworkVisible: boolean
  showExtendedMetadata: boolean
  showAudioFormatOnly: boolean
  coverFailed: boolean
  onCoverFailed: (key: string, source: string) => void
  onActivate: (key: string) => void
  onToggleSelect: (key: string) => void
  onEnterSelectMode?: (key: string) => void
}

// Covers are layered in the card from the artwork stores instead of being merged
// into the aggregated rows. The rows therefore keep their identity while covers
// arrive, and only the card whose own store entry changed re-renders.
const AllSongsCard = memo(function AllSongsCard({ queued, hideRating, rating, ratingMode, playCount, item, index, store, artworkSource, fallbackArtworkSource, current,
  canActivate, selectMode, showReorderHandle, selected, artworkVisible, showExtendedMetadata, showAudioFormatOnly, coverFailed, onCoverFailed, onActivate,
  onToggleSelect, onEnterSelectMode }: AllSongsCardProps) {
  const cover = useAllSongsCoverPresentation(store, item.key, item.trackId, item.sourcePath)
  const track = item.track
  const contentShape = playlistCardContentShape(track)
  return <PlaylistCard queued={queued} hideRating={hideRating} rating={rating} ratingMode={ratingMode} playCount={playCount} songKey={item.key} track={track} index={index} coverUrl={cover?.src} coverPresentation={cover}
    artworkSource={artworkSource} fallbackArtworkSource={fallbackArtworkSource}
    current={current} unavailable={!item.available} canSelectUnavailable canActivate={canActivate}
    selectMode={selectMode} showReorderHandle={showReorderHandle} selected={selected} artworkVisible={artworkVisible}
    showExtendedMetadata={showExtendedMetadata} showAudioFormatOnly={showAudioFormatOnly} contentVisible contentRepresentative={false}
    contentShape={contentShape} coverFailed={coverFailed} onCoverFailed={onCoverFailed}
    onActivate={onActivate} onToggleSelect={onToggleSelect} onEnterSelectMode={onEnterSelectMode} />
})

type PlaylistManagementCardProps = {
  item: PlaylistLibraryItem
  categoryLabel: string
  selectMode: boolean
  selected: boolean
  atomicOverview: boolean
  projectionKey: string
  sharedProjection: boolean
  navigationMotion: ReturnType<typeof useAppearanceMotion>['libraryNavigation']
  returnTransition: ReturnType<typeof useAppearanceMotion>['layoutTransition']
  onActivate: (scope: string) => void
  onEnterSelectMode: (scope: string) => void
}

/** Renders a playlist or folder card in management view with long-press selection support. */
const PlaylistManagementCard = memo(function PlaylistManagementCard({
  item, categoryLabel, selectMode, selected, atomicOverview, projectionKey,
  sharedProjection, navigationMotion, returnTransition, onActivate, onEnterSelectMode,
}: PlaylistManagementCardProps) {
  const longPress = usePlaylistCardLongPress({
    identity: item.scope,
    disabled: false,
    selectMode,
    onEnterSelectMode,
  })
  return <motion.div className="playlist-management-card"
    variants={navigationMotion.cover} style={{ transformOrigin: 'left top' }}
    initial={atomicOverview ? 'initial' : false} animate="animate" exit={atomicOverview ? 'exit' : 'animate'} transition={navigationMotion.transition}>
    <Button variant="ghost" className="playlist-management-card-button" data-playlist-scope={item.scope}
      aria-label={selectMode ? `选择 ${item.name}` : `打开${categoryLabel} ${item.name}`}
      aria-pressed={selectMode ? selected : undefined}
      onClick={(event) => { if (!longPress.consumeClick(event)) onActivate(item.scope) }}
      onPointerDown={longPress.onPointerDown}
      onContextMenu={longPress.onContextMenu}>
      <motion.span key={`cover:${projectionKey}`} className="playlist-management-cover" aria-hidden="true"
        layoutDependency={item.scope}
        layoutId={sharedProjection ? `playlist-library-cover:${item.scope}` : undefined}
        layoutCrossfade
        transition={{ layout: returnTransition }} data-library-cover-source={item.coverSourcePath}><ChosenArt artKey={'playlist:' + item.scope}><LibraryCover coverTrack={item.coverTrack} /></ChosenArt>{selectMode ? <span className="playlist-management-check">{selected ? '✓' : ''}</span> : null}</motion.span>
      <span className="playlist-management-copy">
        <motion.span key={`name:${projectionKey}`} className="playlist-management-name" title={item.name}
          layoutDependency={item.scope}
          layout={sharedProjection ? 'position' : undefined}
          layoutId={sharedProjection ? `playlist-library-name:${item.scope}` : undefined}
          transition={{ layout: returnTransition }}>{item.name}</motion.span>
        <span className="playlist-management-meta"><span className="playlist-management-meta-icon" aria-hidden="true" /><span>{item.trackCount}{item.totalClock ? ` | ${item.totalClock}` : ''}</span></span>
      </span>
    </Button>
  </motion.div>
})

export function PlaylistLibraryPanel({ ratingMode = 'thumbs', ratingsByTrackId, playlist, entryPosition, allSongsCoverStore, librarySidebarOpen, onLibrarySidebarOpenChange, searchRequestId = 0, controllerMode = 'movable', playback, timeline, onOpenLibrarySettings }: Props) {
  const appearanceMotion = useAppearanceMotion()
  const systemIcons = useSystemIcons()
  const MoreIcon = systemIcons.more
  const isPresent = useIsPresent()
  const chromeTransition = useContext(LibraryChromeTransitionContext)
  const atomicOverview = chromeTransition.overviewBoundary
  const { offscreenEntry, sharedProjection, projectionKey, entryControls } = useCollectionEntryProjection(isPresent, chromeTransition.offscreenReturn)
  const returnTransition = useCollectionReturnTransition(appearanceMotion.layoutTransition)
  const library = playlist.library!
  const categoryId = library.route?.view === 'category' ? library.route.categoryId : 'playlists'
  const category = mediaLibraryCategories.find((item) => item.id === categoryId)!
  const isAllSongs = categoryId === 'songs'
  const [listOptionsOpen, setListOptionsOpen] = useState(false)
  const [allSongsOptions, setAllSongsOptions] = useState(readAllSongsOptions)
  const { sort: allSongsSort, reverse: allSongsDescending, titleOnly: allSongsTitleOnly, shuffleSeed } = allSongsOptions
  useEffect(() => { if (isAllSongs && isPresent) writeAllSongsOptions(allSongsOptions) }, [allSongsOptions, isAllSongs, isPresent])
  const listOptionsTrigger = useRef<HTMLElement | null>(null)
  const isLowest = categoryId === 'lowest-rated'
  const isHighest = categoryId === 'highest-rated'
  const isMost = categoryId === 'most-played'
  const isRecentAdded = categoryId === 'recent-added'
  const isRecent = categoryId === 'recent-played' || isRecentAdded || isMost || isHighest || isLowest
  const isLong = categoryId === 'long-tracks'
  const isQueue = categoryId === 'queue'
  const isStreams = categoryId === 'streams'
  const songsLoading = isStreams ? Boolean(library.streamsLoading) : library.allSongsMetadataStatus === 'loading'
  const isSongs = isQueue || categoryId === 'songs' || isRecent || isLong || isStreams
  const isPlaylists = categoryId === 'playlists'
  const hasRootListOptions = isSongs || isPlaylists
  const hasSongSort = categoryId === 'recent-played' || isRecentAdded || isLong
  const rootDefaults = useMemo(() => readSongRootListOptions(categoryId), [categoryId])
  const [rootPreferences, setRootPreferences] = useState<Partial<Record<typeof categoryId, SongRootListOptions>>>({})
  const rootOptions = rootPreferences[categoryId] ?? rootDefaults
  useEffect(() => {
    if (hasRootListOptions && !isAllSongs && isPresent) writeSongRootListOptions(categoryId, rootOptions)
  }, [categoryId, hasRootListOptions, isAllSongs, isPresent, rootOptions])
  const mostOptions = library.mostPlayedOptions ?? DEFAULT_MOST_PLAYED_OPTIONS
  const songLimit = (isRecent && !isMost) || isLong ? rootOptions.limit : undefined
  const rootSongSort = rootOptions.songSort ?? (categoryId === 'recent-played' ? 'last-played' : 'modified')
  const streamSort = library.streamSort ?? 'name'
  const isRootShuffle = hasSongSort && rootSongSort === 'random' || isStreams && streamSort === 'shuffle'
  const highestSongs = useMemo(() => highestRatedSongs(library.highestRatedSongs ?? [], ratingsByTrackId ?? {}, ratingMode), [library.highestRatedSongs, ratingsByTrackId, ratingMode])
  const sourceSongs = isQueue ? library.queueSongs : isLowest ? library.lowestRatedSongs : isHighest ? highestSongs : isStreams ? library.streamSongs : isMost ? library.mostPlayedSongs : isLong ? library.longSongs : isRecentAdded ? library.recentAddedSongs : isRecent ? library.recentSongs : library.allSongs
  const hasDataSource = isSongs || categoryId === 'playlists' || categoryId === 'folder'
  const categoryItems = useMemo(() => categoryId === 'playlists' ? library.items.filter((item) => item.sourceKind !== 'folder') : categoryId === 'folder' ? library.items.filter((item) => item.sourceKind === 'folder') : [], [categoryId, library.items])
  const [query, setQuery] = useState('')
  const [searchOpen, setSearchOpen] = useState(false)
  const [dismissedSearchRequestId, setDismissedSearchRequestId] = useState(0)
  const [selectMode, setSelectMode] = useState(false)
  const [reorderPreviewKeys, setReorderPreviewKeys] = useState<readonly string[] | null>(null)
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [createOpen, setCreateOpen] = useState(false)
  const [playlistName, setPlaylistName] = useState('')
  const [createError, setCreateError] = useState('')
  const playlistNameId = useId()
  const searchRef = useRef<HTMLInputElement>(null)
  const panelRef = useRef<HTMLElement | null>(null)
  const gridRef = useRef<HTMLDivElement | null>(null)
  const managementSpaceRef = useRef<HTMLDivElement>(null)
  const songsListRef = useRef<HTMLDivElement | null>(null)
  const songsSpaceRef = useRef<HTMLDivElement | null>(null)
  const pendingSongFocus = useRef<string | null>(null)
  const handledEntryPositionId = useRef<number | null>(null)
  const pendingEntryPosition = useRef<{ requestId: number; cancelled: boolean } | null>(null)
  const managementPanelRef = useRef<HTMLElement | null>(null)
  const songsLayoutPanelRef = useRef<HTMLElement | null>(null)
  const [failedSongCovers, setFailedSongCovers] = useState<ReadonlySet<string>>(new Set())
  const controllerActionsRef = useRef<HTMLDivElement | null>(null)
  const [passed, setToolbarPassed] = useState(false)
  const prefs = useLibraryPreferences()
  const toolbarPassed = prefs['列表/底部按钮'] !== '已禁用' && (passed || prefs['列表/头部按钮'] === '已禁用')
  const dockContext = useContext(LibraryDockContext)
  const fallbackDockRef = useRef<HTMLElement | null>(null)
  const dockRouteKey = `category:${categoryId}`
  const managementChrome = useCollectionManagementChrome(categoryId, isPresent)
  const { toolbarRef, navigationMotion } = managementChrome
  const { layout, announcement, selectLevel: selectManagementLayout } = useCollectionLayout({
    panelRef: managementPanelRef, gridRef, layouts: PLAYLIST_MANAGEMENT_LAYOUTS,
    storageKey: PLAYLIST_MANAGEMENT_LAYOUT_STORAGE_KEY,
    defaultLevel: defaultPlaylistRootLayout, selectors: MANAGEMENT_LAYOUT_SELECTORS,
    gestureArea: 'panel',
    announce: (nextLayout) => `列表视图已切换为${nextLayout.label}`,
  })
  const songsLayoutKey = isStreams ? STREAMS_LAYOUT_STORAGE_KEY : isAllSongs ? ALL_SONGS_LAYOUT_STORAGE_KEY : `spmusic.${categoryId}.layout-level.v1`
  const { layout: songsLayout, announcement: songsAnnouncement, selectLevel: selectSongsLayout, flushTransition: flushSongsTransition } = useCollectionLayout({
    panelRef: songsLayoutPanelRef, gridRef: songsListRef, layouts: PLAYLIST_SONG_LAYOUTS,
    storageKey: songsLayoutKey, defaultLevel: isStreams ? defaultStreamsLevel : isAllSongs ? defaultAllSongsLevel : () => defaultSongRootLayout(categoryId),
    selectors: ALL_SONGS_LAYOUT_SELECTORS, gestureArea: 'panel', deferTransition: true,
    announce: (nextLayout) => `歌曲视图已切换为${nextLayout.label}`,
  })
  useEffect(() => {
    if (!isPresent || !isSongs || isAllSongs || isStreams) return
    try {
      if (localStorage.getItem(songsLayoutKey) === null) localStorage.setItem(songsLayoutKey, String(songsLayout.level))
    } catch { /* Keep view preferences in memory when storage is unavailable. */ }
  }, [isAllSongs, isPresent, isSongs, isStreams, songsLayout.level, songsLayoutKey])
  const compactSongLayout = isSongs && isAllSongsSingleLineLayout(songsLayout.level)
  const songTitlesOnly = isSongs && (isAllSongs ? allSongsTitleOnly : rootOptions.titleOnly) && !compactSongLayout
  const normalizedQuery = query.trim().toLocaleLowerCase()
  const visible = useMemo(() => {
    const matches = normalizedQuery ? categoryItems.filter(item => item.name.toLocaleLowerCase().includes(normalizedQuery)) : categoryItems
    return sortPlaylistRootItems(matches, isPlaylists ? rootOptions.playlistSort : 'name', isPlaylists && rootOptions.reverse)
  }, [categoryItems, isPlaylists, normalizedQuery, rootOptions.playlistSort, rootOptions.reverse])
  // `library.allSongs` gets a fresh array whenever a row is republished (a cover,
  // a duration, a bit of metadata). The quick-index view is decided only by the
  // row keys and their titles, so keep the sorted key order while those are
  // unchanged instead of re-running `localeCompare` over the whole library.
  const keepSourceOrder = isQueue || isStreams || isRecent || Boolean(isLong && library.allSongsManualOrder)
  const songQuickIndexKey = useMemo(() => {
    if (keepSourceOrder) return null
    const songs = sourceSongs ?? []
    let key = ''
    for (const item of songs) key += `${item.key}\u0001${item.track.title}\u0000`
    return key
  }, [keepSourceOrder, sourceSongs])
  const orderedSongKeys = useMemo(() => {
    if (songQuickIndexKey === null) return null
    const songs = sourceSongs ?? []
    return [...songs].sort((left, right) => compareByQuickIndex(left.track.title, right.track.title)).map((item) => item.key)
    // The source array is intentionally not a dependency: only the key/title pair
    // above decides this order.
  }, [songQuickIndexKey]) // eslint-disable-line react-hooks/exhaustive-deps
  const orderedSongs = useMemo(() => {
    const songs = sourceSongs ?? []
    if (orderedSongKeys === null) return [...songs]
    const byKey = new Map(songs.map((item) => [item.key, item]))
    const ordered: AllSongsItem[] = []
    for (const key of orderedSongKeys) {
      const item = byKey.get(key)
      if (item) ordered.push(item)
    }
    // An unknown key would mean the caller replaced the list without changing the
    // quick-index fingerprint; never reorder silently on stale keys.
    return ordered.length === songs.length ? ordered
      : [...songs].sort((left, right) => compareByQuickIndex(left.track.title, right.track.title))
  }, [orderedSongKeys, sourceSongs])
  const activeSongSort = isAllSongs ? allSongsSort : hasSongSort ? rootSongSort : undefined
  const sortRatings = activeSongSort === 'rating' ? ratingsByTrackId : undefined
  const sortPlayCounts = activeSongSort === 'play-count' ? library.mostPlayedCounts : undefined
  const sortLastPlayedAt = activeSongSort === 'last-played' ? library.allSongsLastPlayedAt : undefined
  const sortShuffleOrder = activeSongSort === 'random' || isRootShuffle ? library.allSongsShuffleOrder : undefined
  const longHasFilesystemDates = useMemo(() => isLong && Boolean(sourceSongs?.some(item => item.fileModifiedAtMs != null || item.fileCreatedAtMs != null)), [isLong, sourceSongs])
  const useExistingLongOrder = isLong && rootOptions.songSort === null && !rootOptions.reverse && (library.allSongsManualOrder || !longHasFilesystemDates)
  const sortedAllSongs = useMemo(() => {
    if (isAllSongs && allSongsSort === 'title') return allSongsDescending ? [...orderedSongs].reverse() : orderedSongs
    const cap = (songs: AllSongsItem[]) => songLimit !== undefined && songLimit < songs.length ? songs.slice(0, songLimit) : songs
    const members = isLong ? orderedSongs : cap(orderedSongs)
    if (isStreams) {
      if (streamSort === 'shuffle') return sortAllSongs(members, 'random', rootOptions.reverse, { shuffleSeed: rootOptions.shuffleSeed, shuffleOrder: sortShuffleOrder })
      const display = streamSort === 'name' ? [...members].sort((left, right) => left.sourcePath.localeCompare(right.sourcePath, 'en', { sensitivity: 'base' })
        || left.sourcePath.localeCompare(right.sourcePath)) : members
      return rootOptions.reverse ? [...display].reverse() : display
    }
    if (!activeSongSort || useExistingLongOrder || categoryId === 'recent-played' && !sortLastPlayedAt && rootOptions.songSort === null && !rootOptions.reverse) return isLong ? cap(members) : members
    const sorted = sortAllSongs(members, activeSongSort, isAllSongs ? allSongsDescending : rootOptions.reverse, {
      ratings: sortRatings, counts: sortPlayCounts, lastPlayedAt: sortLastPlayedAt, shuffleSeed: isAllSongs ? shuffleSeed : rootOptions.shuffleSeed, shuffleOrder: sortShuffleOrder,
    })
    return isLong ? cap(sorted) : sorted
  }, [isAllSongs, orderedSongs, allSongsSort, allSongsDescending, songLimit, isLong, isStreams, streamSort, rootOptions.reverse, rootOptions.shuffleSeed, rootOptions.songSort, activeSongSort, useExistingLongOrder, categoryId, sortRatings, sortPlayCounts, sortLastPlayedAt, shuffleSeed, sortShuffleOrder])
  const visibleSongs = useMemo(() => {
    if (!normalizedQuery) return sortedAllSongs
    return sortedAllSongs.filter((item) => `${item.track.title} ${item.track.artist} ${item.track.album} ${isStreams ? item.sourcePath : ''}`.toLocaleLowerCase().includes(normalizedQuery))
  }, [sortedAllSongs, normalizedQuery, isStreams])
  const displayedSongs = useMemo(() => {
    if (!reorderPreviewKeys) return visibleSongs
    const byKey = new Map(visibleSongs.map(item => [item.key, item]))
    return reorderPreviewKeys.flatMap(key => { const item = byKey.get(key); return item ? [item] : [] })
  }, [visibleSongs, reorderPreviewKeys])
  const songsWindow = useAllSongsRenderWindow(displayedSongs.length, songsLayout, panelRef, songsListRef, songsSpaceRef, songsLoading, { measureKey: `${categoryId}:${songTitlesOnly}` })
  const managementWindow = useCollectionRenderWindow(panelRef, gridRef, managementSpaceRef, {
    enabled: !isSongs && visible.length > 100, count: visible.length, level: layout.level,
    estimatedStride: layout.flow === 'tile' ? 240 : 88, initialColumns: 1, sampleTiles: false,
    loading: false, measureKey: categoryId, songs: false, naturalHeight: true,
  })
  useIdlePlaylistCollection(panelRef, isPresent && (isSongs ? songsWindow.enabled : managementWindow.enabled))
  const songsWindowReady = !isSongs || !songsWindow.enabled || songsWindow.measured
  useLayoutEffect(() => {
    if (songsWindowReady) flushSongsTransition()
  }, [songsLayout.level, songsWindowReady, flushSongsTransition])
  const renderedSongs = useMemo(() => displayedSongs.slice(songsWindow.first, songsWindow.end), [displayedSongs, songsWindow.first, songsWindow.end])
  useLayoutEffect(() => {
    if (!isSongs || !entryPosition || !isPresent) return
    const panel = panelRef.current
    if (!panel) return
    if (handledEntryPositionId.current !== entryPosition.requestId) {
      handledEntryPositionId.current = entryPosition.requestId
      pendingEntryPosition.current = { requestId: entryPosition.requestId, cancelled: false }
    }
    const pending = pendingEntryPosition.current
    if (!pending || pending.cancelled || pending.requestId !== entryPosition.requestId) return
    if (entryPosition.target === 'top') {
      panel.scrollTo({ top: 0, behavior: 'instant' })
      pendingEntryPosition.current = null
      return
    }
    if (songsLoading) return
    const index = visibleSongs.findIndex(item => item.trackId === playlist.currentTrackId)
    if (index < 0) { pendingEntryPosition.current = null; return }
    const card = [...(songsListRef.current?.querySelectorAll<HTMLElement>('[data-playlist-track-id]') ?? [])]
      .find(item => item.dataset.playlistTrackId === playlist.currentTrackId)
    if (!card) {
      const space = songsSpaceRef.current
      if (songsWindow.enabled && space) {
        panel.scrollTop += space.getBoundingClientRect().top - panel.getBoundingClientRect().top
          + Math.floor(index / songsWindow.columns) * songsWindow.stride
      }
      return
    }
    const panelRect = panel.getBoundingClientRect()
    const cardRect = card.getBoundingClientRect()
    panel.scrollTop += cardRect.top - panelRect.top - (panel.clientHeight - cardRect.height) / 2
    pendingEntryPosition.current = null
  }, [entryPosition, isPresent, isSongs, songsLoading, playlist.currentTrackId,
    visibleSongs, songsWindow.enabled, songsWindow.first, songsWindow.end, songsWindow.stride, songsWindow.columns])
  useEffect(() => {
    const panel = panelRef.current
    if (!isSongs || !panel) return
    const cancel = () => { if (pendingEntryPosition.current) pendingEntryPosition.current.cancelled = true }
    panel.addEventListener('wheel', cancel, { passive: true })
    panel.addEventListener('pointerdown', cancel, { passive: true })
    panel.addEventListener('touchstart', cancel, { passive: true })
    panel.addEventListener('keydown', cancel)
    return () => {
      panel.removeEventListener('wheel', cancel)
      panel.removeEventListener('pointerdown', cancel)
      panel.removeEventListener('touchstart', cancel)
      panel.removeEventListener('keydown', cancel)
    }
  }, [isSongs])
  useLayoutEffect(() => {
    if (!pendingSongFocus.current) return
    const target = Array.from(songsListRef.current?.querySelectorAll<HTMLElement>('[data-song-key]') ?? []).find(row => row.dataset.songKey === pendingSongFocus.current)
    if (target) { target.focus({ preventScroll: true }); pendingSongFocus.current = null }
  }, [renderedSongs])
  const tileInitial = libraryCoverStart()
  const tileEase = navigationMotion.transition.ease
  useAllSongsTileNavigation(songsListRef, panelRef, isSongs && songsLayout.flow === 'tile' && atomicOverview && !appearanceMotion.disabled,
    library.allSongsMetadataStatus !== 'loading', isPresent, `translateX(${tileInitial.x}px) scale(${tileInitial.scale})`, tileInitial.opacity,
    navigationMotion.transition.duration ?? 0, Array.isArray(tileEase) ? `cubic-bezier(${tileEase.join(',')})` : 'ease')
  const coverStore = useAllSongsWindow(visibleSongs, panelRef, songsListRef,
    isSongs, songsLoading, allSongsCoverStore, songsLayout.showArtwork ? 8 : 0, songsLayout.showArtwork ? renderedSongs : EMPTY_SONG_COVERS)
  const fullReorderKeys = useMemo(() => {
    if (!isLong) return orderedSongs.map(item => item.key)
    const songs = [...library.allSongs ?? []]
    if (!library.allSongsManualOrder) songs.sort((left, right) => compareByQuickIndex(left.track.title, right.track.title))
    return songs.map(item => item.key)
  }, [isLong, library.allSongs, library.allSongsManualOrder, orderedSongs])
  const reorderSourceVersion = useMemo(() => JSON.stringify(fullReorderKeys), [fullReorderKeys])
  const visibleReorderKeys = useMemo(() => visibleSongs.map(item => item.key), [visibleSongs])
  const songReorder = usePlaylistSongReorder({
    enabled: useExistingLongOrder && selectMode && isPresent && library.allSongsMetadataStatus !== 'loading' && !playlist.isOpenAudioDisabled
      && !library.isDeletePending && Boolean(library.onReorderSongs),
    scopeKey: 'all-songs', sourceVersion: reorderSourceVersion, layoutKey: `${songsLayout.level}:${query}:${searchOpen}:${searchRequestId}:${dismissedSearchRequestId}`,
    orderedKeys: visibleReorderKeys, selectedKeys: selected, gridRef: songsListRef, scrollRef: panelRef,
    onPreview: setReorderPreviewKeys,
    onCommit: async draft => {
      const orderedKeys = mergeFilteredSongOrder(fullReorderKeys, draft.expectedKeys, draft.orderedKeys)
      return orderedKeys && library.onReorderSongs ? library.onReorderSongs({ scope: null, expectedKeys: fullReorderKeys, orderedKeys })
        : { ok: false, errorMessage: '列表已更改，请重新拖动排序。' }
    },
    retainArtwork: key => {
      const releases = [coverStore.retain(key)]
      const item = orderedSongs.find(song => song.key === key)
      if (item) for (const source of [playlist.artworkSource, playlist.fallbackArtworkSource]) {
        const resourceKey = source?.keyByTrackId.get(item.trackId)
        if (source && resourceKey) releases.push(source.store.retain(resourceKey))
      }
      return () => { for (const release of releases.reverse()) release() }
    },
  })
  const songsByKey = useMemo(() => new Map(visibleSongs.map((item) => [item.key, item])), [visibleSongs])
  const playbackSort = isStreams ? streamSort === 'shuffle' ? 'random' : streamSort === 'last-played' || streamSort === 'play-count' ? streamSort : undefined
    : activeSongSort
  const playbackShuffleReverse = playbackSort === 'random' ? isAllSongs ? allSongsDescending : rootOptions.reverse : undefined
  const songActionsRef = useRef({ songsByKey, visibleSongs, onPlaySong: library.onPlaySong, onPlayQueueEntry: library.onPlayQueueEntry, isQueue, playbackSort, playbackShuffleReverse })
  useLayoutEffect(() => {
    songActionsRef.current = { songsByKey, visibleSongs, onPlaySong: library.onPlaySong, onPlayQueueEntry: library.onPlayQueueEntry, isQueue, playbackSort, playbackShuffleReverse }
  }, [songsByKey, visibleSongs, library.onPlaySong, library.onPlayQueueEntry, isQueue, playbackSort, playbackShuffleReverse])
  const handleSongActivate = useCallback((key: string) => {
    const item = songActionsRef.current.songsByKey.get(key)
    if (item && songActionsRef.current.isQueue) { void songActionsRef.current.onPlayQueueEntry?.(item.key); return }
    if (item) songActionsRef.current.onPlaySong?.(item.scope, item.trackId,
      songActionsRef.current.visibleSongs.map(({ scope, trackId }) => ({ scope, trackId })),
      songActionsRef.current.playbackSort, songActionsRef.current.playbackShuffleReverse)
  }, [])
  const handleSongToggleSelect = useCallback((key: string) => {
    setSelected((previous) => {
      const next = new Set(previous)
      if (next.has(key)) next.delete(key); else next.add(key)
      return next
    })
  }, [])
  const handleSongEnterSelectMode = useCallback((key: string) => {
    setSelectMode(true)
    setSelected((previous) => previous.has(key) ? previous : new Set(previous).add(key))
  }, [])
  const handleSongCoverFailed = useCallback((key: string) => {
    setFailedSongCovers((previous) => {
      if (previous.has(key)) return previous
      return new Set(previous).add(key)
    })
  }, [])
  // Jump targets and the play/shuffle candidates are derived from the list, not
  // from the scroll window; keep them off the render path so a window step does
  // not rescan the whole library.
  const selectedItems = visible.filter((item) => selected.has(item.scope))
  const playTarget = selectMode ? selectedItems[0] : visible[0]
  const selectedSongs = useMemo(() => sortedAllSongs.filter((item) => selected.has(item.key) && item.available), [sortedAllSongs, selected])
  const playableSongs = useMemo(() => visibleSongs.filter((item) => item.available), [visibleSongs])
  const songPlayTarget = selectMode ? selectedSongs[0] : playableSongs[0]
  // An in-flight playback command locks interaction; it is not unavailability.
  const playbackCommandLocked = Boolean(playlist.isOpenAudioDisabled)
  // Known rows can supersede a pending selection; unrelated mutations and
  // transport operations still own their original interaction locks.
  const songActivationLocked = playback.isAudioBusy || playback.isTransportBusy
    || timeline.interaction === 'seeking' || library.isDeletePending || library.isImportPending
  useEffect(() => {
    if (searchRequestId > 0) {
      if (pendingEntryPosition.current) pendingEntryPosition.current.cancelled = true
      // Focus after the input has mounted, with no timing-dependent delay.
      searchRef.current?.focus()
    }
  }, [searchRequestId, searchOpen])
  const showSearch = !isQueue && hasDataSource && (searchOpen || searchRequestId > dismissedSearchRequestId)
  const controllerActive = isPresent && dockContext?.activeRouteKey === dockRouteKey
  const controllerMotion = usePlaylistControllerMotion(panelRef, dockContext?.dockRef ?? fallbackDockRef,
    controllerMode, selectMode || timeline.interaction === 'seeking' || timeline.interaction === 'previewing',
    `${categoryId}:${isSongs ? songsLayout.level : layout.level}:${query}:${isSongs ? visibleSongs.length : visible.length}:${showSearch}:${selectMode}`,
    toolbarPassed, appearanceMotion.layoutTransition, controllerActive)
  const rebaseController = controllerMotion.rebase
  useLayoutEffect(() => { if (selectMode && isPresent) rebaseController({ reveal: true }) }, [selectMode, isPresent, rebaseController])
  useLayoutEffect(() => {
    if (controllerActive && showSearch) rebaseController({ reveal: true })
  }, [controllerActive, showSearch, rebaseController])
  useLayoutEffect(() => {
    const panel = panelRef.current, toolbar = toolbarRef.current
    if (!controllerActive || !panel || !toolbar) return
    const measure = () => {
      const rect = toolbar.getBoundingClientRect()
      const passed = rect.height > 0 && rect.bottom <= Math.max(0, panel.getBoundingClientRect().top)
      if (!passed && controllerActionsRef.current?.contains(document.activeElement)) {
        const buttons = [...controllerActionsRef.current.querySelectorAll('button')]
        const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
        const target = index > 0 ? toolbar.querySelectorAll('button')[index - 1] : null
        if (target && !target.disabled) target.focus({ preventScroll: true })
        else panel.focus({ preventScroll: true })
      }
      setToolbarPassed(previous => previous === passed ? previous : passed)
    }
    measure()
    const intersection = new IntersectionObserver(measure, { root: panel, threshold: 0 })
    intersection.observe(toolbar)
    const resize = new ResizeObserver(measure)
    resize.observe(panel); resize.observe(toolbar)
    panel.addEventListener('scroll', measure, { passive: true })
    window.addEventListener('resize', measure)
    return () => {
      intersection.disconnect(); resize.disconnect()
      panel.removeEventListener('scroll', measure); window.removeEventListener('resize', measure)
    }
  }, [controllerActive, categoryId, showSearch, selectMode, toolbarRef])
  const sidebarProps = {
    playlistName: '', trackCount: 0, totalClock: null,
    library: { ...library,
      onSelect: (scope: string) => { onLibrarySidebarOpenChange(false); library.onSelect(scope) },
      onOpen: () => { onLibrarySidebarOpenChange(false); library.onOpen() },
      onSelectCategory: (id: typeof categoryId) => { onLibrarySidebarOpenChange(false); library.onSelectCategory?.(id) },
    },
    onCurrentPlaylist: library.onOpen,
  }
  const activate = useCallback((scope: string) => {
    if (!selectMode) { library.onSelect(scope); return }
    setSelected((previous) => {
      const next = new Set(previous)
      if (next.has(scope)) next.delete(scope); else next.add(scope)
      return next
    })
  }, [selectMode, library])
  const globalSearch = useLibrarySearch()
  function toggleSearch() {
    if (globalSearch && !isStreams) { globalSearch(); return }
    if (pendingEntryPosition.current) pendingEntryPosition.current.cancelled = true
    if (showSearch) {
      setQuery('')
      setSearchOpen(false)
      setDismissedSearchRequestId(searchRequestId)
    } else {
      setSearchOpen(true)
      queueMicrotask(() => searchRef.current?.focus())
    }
  }
  const quickIndexNames = useMemo(() => isSongs ? displayedSongs.map(item => item.track.title) : visible.map(item => item.name), [isSongs, displayedSongs, visible])
  function jumpToIndex(key: string, index: number | undefined) {
    if (pendingEntryPosition.current) pendingEntryPosition.current.cancelled = true
    const panel = panelRef.current
    if (!panel) return
    if (key === 'top') {
      panel.scrollTop = 0
      return
    }
    if (isSongs && songsWindow.enabled && index !== undefined && songsSpaceRef.current) {
      panel.scrollTop += songsSpaceRef.current.getBoundingClientRect().top - panel.getBoundingClientRect().top + Math.floor(index / songsWindow.columns) * songsWindow.stride
      return
    }
    if (!isSongs && managementWindow.enabled && index !== undefined && managementSpaceRef.current) {
      panel.scrollTop += managementSpaceRef.current.getBoundingClientRect().top - panel.getBoundingClientRect().top
        + Math.floor(index / managementWindow.columns) * managementWindow.stride
      return
    }
    const card = index === undefined ? null : (isSongs ? songsListRef.current : gridRef.current)?.children.item(index)
    if (!card) return
    panel.scrollTop += card.getBoundingClientRect().top - panel.getBoundingClientRect().top - 8
  }
  const playSongs = useCallback(() => {
    const candidates = selectMode ? selectedSongs : playableSongs
    const target = candidates[0]
    if (isQueue && target) { void library.onPlayQueueEntry?.(target.key); return }
    if (target) library.onPlaySong?.(target.scope, target.trackId,
      candidates.map(({ scope, trackId }) => ({ scope, trackId })), playbackSort, playbackShuffleReverse)
  }, [isQueue, selectMode, selectedSongs, playableSongs, library, playbackSort, playbackShuffleReverse])
  const shufflePresentation = getShuffleModePresentation('shuffle-all', systemIcons)
  const shuffleSongs = useCallback(async () => {
    if (playbackCommandLocked || songsLoading || !library.onShufflePlay) return
    const candidates = selectMode ? selectedSongs : playableSongs
    if (!candidates.length) return
    if (isQueue) { await library.onPlayQueueEntry?.(undefined, true); return }
    const succeeded = await library.onShufflePlay(candidates.map(({ scope, trackId }) => ({ scope, trackId })), playbackSort, playbackShuffleReverse)
    if (succeeded) showPlaybackModeToast({ ...getShuffleModePresentation('shuffle-all', systemIcons),
      label: `${appCopy.controls.shuffle} · ${appCopy.controls.playAllCategories}` }, { replay: true })
  }, [isQueue, playbackCommandLocked, songsLoading, library, selectMode, selectedSongs, playableSongs, systemIcons, playbackSort, playbackShuffleReverse])
  const playListsRandomly = useCallback(() => {
    const candidates = selectMode ? selectedItems : visible
    const target = candidates[Math.floor(Math.random() * candidates.length)]
    if (target) library.onPlay(target.scope)
  }, [selectMode, selectedItems, visible, library])
  function toggleSelection() { setSelectMode(!selectMode); setSelected(new Set()) }
  function changeAllSongsSort(sort: AllSongsSort) {
    const shuffleSeed = sort === 'random' ? newAllSongsShuffleSeed() : allSongsOptions.shuffleSeed
    setAllSongsOptions(previous => ({ ...previous, sort, shuffleSeed }))
  }
  function changeRootOptions(patch: Partial<SongRootListOptions>) {
    setRootPreferences(previous => ({ ...previous, [categoryId]: { ...previous[categoryId] ?? rootDefaults, ...patch } }))
  }
  function changeRootSort(value: RootOptionSort) {
    if (isStreams) {
      const stream = STREAM_ROOT_SORTS.find(option => option.value === value)
      if (stream) {
        library.onStreamSortChange?.(stream.value)
        if (stream.value === 'shuffle') changeRootOptions({ shuffleSeed: newAllSongsShuffleSeed() })
      }
      return
    }
    if (isPlaylists) {
      const sort = PLAYLIST_ROOT_SORTS.find(option => option.value === value)
      if (sort) changeRootOptions({ playlistSort: sort.value })
      return
    }
    const sort = ALL_SONGS_SORT_OPTIONS.find(option => option.value === value)
    if (sort) changeRootOptions({ songSort: sort.value, ...(sort.value === 'random' ? { shuffleSeed: newAllSongsShuffleSeed() } : {}) })
  }
  const rootSortOptions = isStreams ? STREAM_ROOT_SORTS : isPlaylists ? PLAYLIST_ROOT_SORTS : hasSongSort ? ALL_SONGS_SORT_OPTIONS : []
  const rootSortValue = isStreams ? streamSort : isPlaylists ? rootOptions.playlistSort
    : hasSongSort && !(useExistingLongOrder && library.allSongsManualOrder) ? rootSongSort : ''
  function changeRootDirection(descending: boolean) {
    if (isMost) library.onMostPlayedOptionsChange?.({ ...mostOptions, direction: descending ? 'asc' : 'desc' })
    else changeRootOptions({ reverse: descending })
  }
  function changeRootLimit(limit: number) {
    if (isMost) library.onMostPlayedOptionsChange?.({ ...mostOptions, limit })
    else changeRootOptions({ limit })
  }
  function openCreatePlaylist() { setPlaylistName(''); setCreateError(''); setCreateOpen(true) }
  function renderMore(compact = false) {
    if (!compact || isQueue || isLong || isMost || isHighest || isLowest || isStreams) return <LibraryRootMenu key={categoryId} categoryId={categoryId} library={library} rootToolbar={!compact} onListOptions={hasRootListOptions ? (trigger: HTMLButtonElement | null) => {
      listOptionsTrigger.current = trigger
      setListOptionsOpen(true)
    } : undefined} />
    return <DropdownMenu>
      <DropdownMenuTrigger render={<Button className={compact ? 'playlist-hero-icon playlist-hero-more-button' : 'playlist-management-more'}
        variant={compact ? 'ghost' : 'outline'} size={compact ? 'icon' : 'default'} aria-label="更多列表操作">
        {compact ? <MoreIcon aria-hidden="true" /> : <img src={moreIcon} alt="" />}
      </Button>} />
      <DropdownMenuContent align="end"><DropdownMenuGroup>
        <DropdownMenuItem disabled={library.isImportPending} onClick={library.onSelectFolders}>选择文件夹</DropdownMenuItem>
        <DropdownMenuItem disabled={library.isImportPending} onClick={library.onImportPlaylist}>导入 M3U8 播放列表</DropdownMenuItem>
        <DropdownMenuItem disabled={isSongs ? !visibleSongs.length : !visible.length} onClick={() => { setSelectMode(true); setSelected(new Set(isSongs ? visibleSongs.map((item) => item.key) : visible.map((item) => item.scope))) }}>选择全部可见{isSongs ? '歌曲' : '列表'}</DropdownMenuItem>
        {isSongs ? <DropdownMenuItem disabled={!selectMode || !selected.size || !library.onCreatePlaylist} onClick={openCreatePlaylist}>新建播放列表</DropdownMenuItem> : null}
      </DropdownMenuGroup></DropdownMenuContent>
    </DropdownMenu>
  }
  const queueFiles = useMemo(() => new Map((isQueue ? library.queueSongs ?? [] : []).filter(item => item.available).map(item => [item.key, normalizeAudioSourcePath(item.sourcePath)])), [isQueue, library.queueSongs])
  const queueRemoval = removalActions(library, 'queue', selected, id => queueFiles.get(id))
  useLibraryDockBinding(dockRouteKey, { searchOpen: showSearch, onSearchToggle: !isQueue && hasDataSource ? toggleSearch : undefined,
    controllerOffsetY: controllerMotion.offsetY,
    controllerHidden: selectMode ? false : controllerMotion.hidden,
    selection: isSongs ? {
      scope: isStreams ? STREAMS_SCOPE : null,
      onClearQueue: isQueue ? library.onClearQueue : undefined,
      shareTargets: selected.size === selectedSongs.length ? () => selectedSongs.map(song => ({
        id: song.trackId, title: song.track.title, path: song.sourcePath,
      })) : undefined,
      infoTrack: selected.size === 1 && selectedSongs[0] ? { ...selectedSongs[0].track, path: selectedSongs[0].sourcePath } : undefined,
      active: selectMode, count: selected.size, total: sourceSongs?.length ?? 0,
      allSelected: visibleSongs.length > 0 && visibleSongs.every(item => selected.has(item.key)),
      canSelectAll: visibleSongs.length > 0,
      canPlay: Boolean(selectedSongs.length && library.onPlaySong && !playbackCommandLocked),
      canCreatePlaylist: !isStreams && Boolean(library.onCreatePlaylist),
      canDelete: Boolean((isQueue ? library.onRemoveQueueEntries : isStreams ? library.onDeleteStreams : library.onDeleteSongs) && selected.size && !playbackCommandLocked && !library.isDeletePending),
      ...playlistActions(library, () => selectedSongs.map(e => isStreams ? e.trackId : normalizeAudioSourcePath(e.sourcePath)), isStreams ? STREAMS_SCOPE : null),
      onRange: () => setSelected(fillRange(visibleSongs.map(item => item.key), selected)),
      onAddToQueue: placement => library.onAddToQueue?.({ scope: null, songKeys: selectedSongs.map(e => normalizeAudioSourcePath(e.sourcePath)) }, placement) ?? false,
      onPrepareDelete: isQueue ? queueRemoval.onPrepareDelete : () => (isStreams ? library.onDeleteStreams : library.onDeleteSongs) && selected.size ? {
        scope: isStreams ? STREAMS_SCOPE : null, songKeys: Object.freeze([...selected]), canRemoveFromList: isStreams, canDeleteFiles: !isStreams,
      } : undefined,
      onDelete: isQueue ? queueRemoval.onDelete : (isStreams ? library.onDeleteStreams : library.onDeleteSongs) ? async (snapshot, mode) => {
        const result = await (isStreams ? library.onDeleteStreams! : library.onDeleteSongs!)(snapshot, mode)
        setSelected(previous => new Set([...previous].filter(key => !result.succeededKeys.includes(key))))
        return result
      } : undefined,
      onSelectAll: () => setSelected(previous => {
        const next = new Set(previous)
        const all = visibleSongs.length > 0 && visibleSongs.every(item => previous.has(item.key))
        for (const item of visibleSongs) { if (all) next.delete(item.key); else next.add(item.key) }
        return next
      }),
      onClear: () => setSelected(new Set()),
      onExit: () => { setSelectMode(false); setSelected(new Set()) },
      onPlay: () => { if (selectedSongs.length && !playbackCommandLocked) playSongs() },
      onCreatePlaylist: openCreatePlaylist,
    } : categoryId === 'playlists' ? {
      scope: 'playlists', limitedActions: true, imageAction: true,
      getArt: selectedItems.length === 1 ? () => playlistArt(selectedItems[0].scope, selectedItems[0].name) : undefined,
      shareTargets: selectedItems.some(item => item.trackCount && item.shareMembers)
        ? () => selectedItems.flatMap(item => item.shareMembers?.() ?? []) : undefined,
      active: selectMode, count: selected.size, total: visible.length,
      allSelected: visible.length > 0 && visible.every(item => selected.has(item.scope)), canSelectAll: visible.length > 0,
      canPlay: Boolean(playTarget), canCreatePlaylist: false,
      canDelete: Boolean(library.onDeletePlaylists && selected.size && !playbackCommandLocked && !library.isDeletePending),
      onPrepareDelete: () => library.onDeletePlaylists && selected.size ? {
        target: 'playlists', scope: 'playlists', songKeys: Object.freeze([...selected]), canRemoveFromList: true,
      } : undefined,
      onDelete: library.onDeletePlaylists ? async (snapshot, mode) => {
        if (snapshot.target !== 'playlists' || snapshot.scope !== 'playlists') return {
          succeededKeys: [], failedKeys: [...snapshot.songKeys], errorMessage: '播放列表选择已改变，请重新选择。',
        }
        const result = await library.onDeletePlaylists!(snapshot.songKeys, mode)
        setSelected(previous => new Set([...previous].filter(scope => !result.succeededKeys.includes(scope))))
        return result
      } : undefined,
      ...playlistActions(library, () => selectedItems.flatMap(item => item.shareMembers?.().map(track => normalizeAudioSourcePath(track.path)) ?? []), 'playlists'),
      onRange: () => setSelected(fillRange(visible.map(item => item.scope), selected)),
      renameName: selectedItems.length === 1 ? selectedItems[0].name : undefined,
      onRename: name => selectedItems.length === 1 && Boolean(library.onRenamePlaylist?.(selectedItems[0].scope, name)),
      onAddToQueue: placement => library.onAddCollectionsToQueue?.([...selected], placement) ?? false,
      onSelectAll: () => setSelected(visible.every(item => selected.has(item.scope)) ? new Set() : new Set(visible.map(item => item.scope))),
      onClear: () => setSelected(new Set()), onExit: () => { setSelectMode(false); setSelected(new Set()) },
      onPlay: () => { if (playTarget) library.onPlay(playTarget.scope) },
    } : undefined,
  })
  return <motion.div className="playlist-management" data-select-mode={selectMode || undefined}
    inert={!isPresent || undefined} aria-hidden={!isPresent || undefined}>
    <PlaylistLibrarySidebar {...sidebarProps} />
    <Dialog open={librarySidebarOpen} onOpenChange={onLibrarySidebarOpenChange}>
      <DialogContent id="playlist-library-overlay" showCloseButton={false} className="playlist-library-dialog" overlayClassName="playlist-library-backdrop" style={{ translate: '0 0' }} aria-describedby={undefined}>
        <DialogTitle className="sr-only">媒体库</DialogTitle>
        <PlaylistLibrarySidebar {...sidebarProps} overlay />
      </DialogContent>
    </Dialog>
    {isAllSongs && <AllSongsListOptionsDialog open={listOptionsOpen} onOpenChange={setListOptionsOpen} finalFocus={listOptionsTrigger}
      onOpenSettings={() => { setListOptionsOpen(false); onOpenLibrarySettings?.(listOptionsTrigger.current) }}
      sort={allSongsSort} onSortChange={changeAllSongsSort}
      descending={allSongsDescending} onDescendingChange={reverse => { setAllSongsOptions(previous => ({ ...previous, reverse })) }}
      titleOnly={allSongsTitleOnly} onTitleOnlyChange={titleOnly => { setAllSongsOptions(previous => ({ ...previous, titleOnly })) }}
      layoutLevel={songsLayout.level} onLayoutChange={level => selectSongsLayout(level, { animate: true })} />}
    {!isAllSongs && hasRootListOptions && <LibraryListOptionsDialog<RootOptionSort> categoryLabel={category.label}
      open={listOptionsOpen} onOpenChange={setListOptionsOpen} finalFocus={listOptionsTrigger}
      onOpenSettings={() => { setListOptionsOpen(false); onOpenLibrarySettings?.(listOptionsTrigger.current) }}
      sort={isMost || rootSortOptions.length ? { options: rootSortOptions, value: rootSortValue, onChange: changeRootSort,
        descending: isMost ? mostOptions.direction === 'asc' : rootOptions.reverse, onDescendingChange: changeRootDirection } : undefined}
      titleOnly={isSongs ? { checked: rootOptions.titleOnly, onChange: titleOnly => changeRootOptions({ titleOnly }), disabled: compactSongLayout } : undefined}
      limit={isMost || songLimit !== undefined ? { value: isMost ? mostOptions.limit : rootOptions.limit, onChange: changeRootLimit } : undefined}
      duration={isLong ? { value: (library.longTracksMinDurationMs ?? DEFAULT_LONG_TRACKS_MIN_DURATION_MS) / 1000,
        max: 120 * 60, step: 60, onChange: value => library.onLongTracksMinDurationChange?.(value * 1000), format: value => formatDurationClock(value) ?? '0:00' } : undefined}
      layoutLevel={isSongs ? songsLayout.level : layout.level}
      onLayoutChange={level => { if (isSongs) selectSongsLayout(level, { animate: true }); else selectManagementLayout(level, { animate: true }) }} />}
    <Dialog open={createOpen} onOpenChange={setCreateOpen}>
      <DialogContent>
        <form onSubmit={(event) => {
          event.preventDefault()
          const scope = library.onCreatePlaylist?.(playlistName, [...selected])
          if (!scope) { setCreateError('请填写名称并选择曲库中的歌曲。'); return }
          setCreateOpen(false)
          setSelectMode(false)
          setSelected(new Set())
          library.onSelect(scope)
        }} className="flex flex-col gap-4">
          <DialogHeader><DialogTitle>新建播放列表</DialogTitle><DialogDescription>将已选择的 {selected.size} 首歌曲加入清单。播放列表会自动保存，重启后继续保留。</DialogDescription></DialogHeader>
          <FieldGroup><Field data-invalid={Boolean(createError)}><FieldLabel htmlFor={playlistNameId}>播放列表名称</FieldLabel><Input id={playlistNameId} autoFocus value={playlistName} aria-invalid={Boolean(createError)} maxLength={120} onChange={(event) => { setPlaylistName(event.target.value); setCreateError('') }} />{createError ? <FieldError>{createError}</FieldError> : null}</Field></FieldGroup>
          <DialogFooter><Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>取消</Button><Button type="submit" disabled={!playlistName.trim() || !selected.size}>创建</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
    <motion.section ref={(node) => { panelRef.current = node; managementPanelRef.current = isSongs ? null : node; songsLayoutPanelRef.current = isSongs ? node : null }} className="playlist-management-content" tabIndex={-1} aria-label={`${category.label}管理`}
      data-library-category={categoryId} data-metadata-loading={isSongs && songsLoading || undefined}
      variants={offscreenEntry ? navigationMotion.detailReturn.incoming : appearanceMotion.variants.backdrop}
      transition={offscreenEntry ? navigationMotion.transition : atomicOverview ? { duration: 0 } : returnTransition}
      initial={atomicOverview ? false : 'initial'} animate={offscreenEntry ? entryControls : 'animate'} exit={atomicOverview ? 'animate' : 'exit'}>
      <CollectionManagementHeader chrome={managementChrome} category={isStreams ? { ...category, overviewIcon: streamRootIcon } : category} title={isSongs && !isQueue && !isRecent && !isLong && !isStreams ? '所有歌曲' : category.label}
        trailing={isQueue ? <span className="library-queue-count" aria-label={`已播放 ${library.queuePlayedCount ?? 0} 首，队列共 ${library.queueTotalCount ?? 0} 首`}>{sourceSongs?.length ? <><span>{library.queuePlayedCount ?? 0}</span><span>/</span><span>{library.queueTotalCount ?? 0}</span></> : <span>空</span>}</span> : isSongs ? ((sourceSongs?.length ?? 0) > 0 ? <span className="library-header-count">{visibleSongs.length} 首</span> : undefined) : visible.length > 0 ? <span className="library-header-count">{visible.length} 项</span> : undefined}
        sharedProjection={sharedProjection} onOverview={library.onOpenOverview} actionsScope={library.currentScope}
        returnTransition={returnTransition} more={renderMore()} hideActions={isSongs && selectMode}
        actions={hasDataSource ? {
          shuffleLabel: `随机播放${category.label}`, playbackLocked: playbackCommandLocked,
          shuffleDisabled: isSongs ? !songPlayTarget || !library.onShufflePlay || playlist.isOpenAudioDisabled || songsLoading : !playTarget || playlist.isOpenAudioDisabled,
          onShuffle: () => { if (isSongs) void shuffleSongs(); else playListsRandomly() },
          playLabel: `播放${category.label}`,
          playDisabled: isSongs ? !songPlayTarget || !library.onPlaySong || playlist.isOpenAudioDisabled : !playTarget || playlist.isOpenAudioDisabled,
          onPlay: () => { if (isSongs) playSongs(); else if (playTarget) library.onPlay(playTarget.scope) },
          searchLabel: `搜索${category.label}`, searchOpen: showSearch,
          onSearch: isQueue ? undefined : () => { if (globalSearch && !isStreams) { globalSearch(); return }; if (pendingEntryPosition.current) pendingEntryPosition.current.cancelled = true; setSearchOpen(true); queueMicrotask(() => searchRef.current?.focus()) },
          selectMode, selectDisabled: isSongs ? !(sourceSongs?.length) : !categoryItems.length,
          onSelect: toggleSelection, selectedCount: selected.size,
          extra: isSongs && !isStreams && selectMode ? <Button variant="outline" disabled={!selected.size || !library.onCreatePlaylist} onClick={openCreatePlaylist}>新建播放列表</Button> : undefined,
        } : undefined} />
      {showSearch ? <motion.div className="playlist-management-search" variants={navigationMotion.chrome}
        initial={atomicOverview ? 'initial' : false} animate="animate" exit={atomicOverview ? 'exit' : 'animate'} transition={navigationMotion.transition}><Input ref={searchRef} type="search" aria-label={isStreams ? '搜索流名称或地址' : isSongs ? '搜索歌曲标题、艺术家或专辑' : `搜索${category.label}名称`} placeholder={isStreams ? '搜索流' : isSongs ? '搜索歌曲' : `搜索${category.label}`} value={query} onChange={(event) => { if (pendingEntryPosition.current) pendingEntryPosition.current.cancelled = true; setQuery(event.target.value) }} onKeyDown={(event) => { if (event.key === 'Escape') { setQuery(''); setSearchOpen(false); setDismissedSearchRequestId(searchRequestId) } }} /></motion.div> : null}
      <span className="sr-only" role="status" aria-live="polite">{isSongs ? songsAnnouncement : announcement}</span>
      {isSongs ? (isStreams && library.streamsError ? <MotionEmpty className="playlist-management-empty" variants={navigationMotion.chrome} initial={false} animate="animate"><EmptyHeader><EmptyTitle>无法读取流列表</EmptyTitle><EmptyDescription>{library.streamsError}</EmptyDescription></EmptyHeader><Button onClick={library.onRefreshStreams} disabled={songsLoading}>重试</Button></MotionEmpty> : songsLoading ? <PlaylistMetadataLoading layout={songsLayout} trackCount={sourceSongs?.length ?? 0} /> : visibleSongs.length ? <div ref={songsSpaceRef} style={songsWindow.spaceStyle}><p className="sr-only" aria-live="polite">{songReorder.announcement}</p><motion.div ref={songsListRef} className="playlist-grid all-songs-list" aria-label={isStreams ? '流歌曲列表' : isRecent || isLong ? `${category.label}歌曲列表` : "全部歌曲列表"}
        onPointerDownCapture={songReorder.onPointerDownCapture} onClickCapture={songReorder.onClickCapture} onKeyDownCapture={songReorder.onKeyDownCapture}
        data-title-only={songTitlesOnly || undefined} data-sort={isStreams ? streamSort : activeSongSort}
        data-layout-level={songsLayout.level} data-layout-flow={songsLayout.flow} data-layout-columns={songsLayout.columns}
        data-content-window={songsWindow.enabled ? 'bounded' : 'full'} data-cover-motion={appearanceMotion.disabled ? 'off' : undefined}
        variants={songsLayout.flow === 'tile' ? undefined : navigationMotion.cover} initial={atomicOverview && songsLayout.flow !== 'tile' ? 'initial' : false} animate="animate" exit={atomicOverview && songsLayout.flow !== 'tile' ? 'exit' : 'animate'} transition={navigationMotion.transition}
        onKeyDown={(event) => {
          if (!songsWindow.enabled || event.key !== 'Tab') return
          const row = (event.target as HTMLElement).closest<HTMLElement>('[data-song-key]')
          if (!row) return
          const index = visibleSongs.findIndex(item => item.key === row.dataset.songKey)
          const direction = event.shiftKey ? -1 : 1
          let next = index + direction
          while (next >= 0 && next < visibleSongs.length && !selectMode && (!visibleSongs[next].available || songActivationLocked)) next += direction
          if (next < 0 || next >= visibleSongs.length || (next >= songsWindow.first && next < songsWindow.end)) return
          event.preventDefault()
          const panel = panelRef.current, space = songsSpaceRef.current
          if (!panel || !space) return
          pendingSongFocus.current = visibleSongs[next].key
          panel.scrollTop += space.getBoundingClientRect().top - panel.getBoundingClientRect().top + Math.floor(next / songsWindow.columns) * songsWindow.stride
        }}
        style={{ ...songsLayout.style, touchAction: 'pan-y', transformOrigin: 'left top', ...songsWindow.gridStyle }}>
        {renderedSongs.map((item, index) => <AllSongsCard key={item.key} item={item} queued={isQueue && songsLayout.flow !== 'tile' && Boolean(library.queueUnplayedEntryIds?.has(item.key))} hideRating={isMost || songTitlesOnly || isAllSongs && compactSongLayout} rating={isHighest || isLowest ? ratingsByTrackId?.[item.trackId] ?? 0 : undefined} ratingMode={ratingMode} playCount={isMost ? library.mostPlayedCounts?.get(normalizeAudioSourcePath(item.sourcePath)) : undefined} index={songsWindow.first + index} store={coverStore}
            artworkSource={playlist.artworkSource} fallbackArtworkSource={playlist.fallbackArtworkSource}
            current={isQueue ? item.key === library.currentQueueEntryId : item.trackId === playlist.currentTrackId}
            canActivate={!songActivationLocked}
            selectMode={selectMode} showReorderHandle={useExistingLongOrder} selected={selected.has(item.key)}
            artworkVisible={songsLayout.showArtwork} showExtendedMetadata={songsLayout.flow !== 'tile' && !songTitlesOnly && !compactSongLayout}
            showAudioFormatOnly={songsLayout.flow !== 'tile' && (songTitlesOnly || compactSongLayout)}
            coverFailed={failedSongCovers.has(item.key)}
            onCoverFailed={handleSongCoverFailed}
            onActivate={handleSongActivate}
            // Deliberately independent of `useIsPresent`: that flips on the frame
            // this panel starts leaving, which would invalidate every rendered
            // card's memo on the exit animation's first frame. Long-press still
            // cannot enter selection mode while leaving; the section is `inert`.
            onToggleSelect={handleSongToggleSelect} onEnterSelectMode={handleSongEnterSelectMode} />)}
      </motion.div></div> : isQueue ? null : <MotionEmpty className="playlist-management-empty" variants={navigationMotion.chrome} initial={false} animate="animate"><EmptyHeader><EmptyTitle>{(sourceSongs?.length ?? 0) ? '没有匹配的歌曲' : isStreams ? '暂无流' : isLong ? '暂无符合时长的歌曲' : isRecent ? `暂无${category.label}` : '暂无歌曲'}</EmptyTitle><EmptyDescription>{(sourceSongs?.length ?? 0) ? '尝试其他名称，或清空搜索。' : isStreams ? '在更多操作中添加 HTTP(S) 地址，或导入包含网络地址的 M3U / M3U8 播放列表。' : isLong ? `这里显示时长达到 ${(library.longTracksMinDurationMs ?? DEFAULT_LONG_TRACKS_MIN_DURATION_MS) / 60000} 分钟的歌曲，可在更多操作的列表选项中调整最小时长。` : isLowest ? '标记为不喜欢（1 星）的歌曲会显示在这里。' : isHighest ? ratingMode === 'thumbs' ? '标记为喜欢的歌曲会显示在这里。' : '评分为 2～5 星的歌曲会显示在这里。' : isRecentAdded ? '选择音乐文件夹后，这里会按文件创建时间显示歌曲。' : isRecent ? '歌曲实际播放达到一半后，会显示在这里。' : '选择音乐文件夹后，这里会汇总其中及子文件夹内的歌曲；不会自动创建播放列表。下次启动会重新扫描。'}</EmptyDescription></EmptyHeader>{!isRecent || (sourceSongs?.length ?? 0) > 0 ? <Button disabled={library.isImportPending} onClick={(sourceSongs?.length ?? 0) ? () => setQuery('') : isStreams ? library.onImportPlaylist : library.onSelectFolders}>{(sourceSongs?.length ?? 0) ? '清空搜索' : isStreams ? '导入播放列表' : '选择文件夹'}</Button> : null}</MotionEmpty>) : categoryId === 'playlists' && library.isPlaylistRestorePending && !visible.length ? <Empty className="playlist-management-empty"><EmptyHeader><EmptyTitle>正在恢复播放列表</EmptyTitle><EmptyDescription>正在读取已保存的 M3U8 清单。</EmptyDescription></EmptyHeader></Empty> : visible.length ? <div ref={managementSpaceRef} style={managementWindow.spaceStyle ?? { display: 'contents' }}><div ref={gridRef} className="playlist-management-grid"
        data-layout-level={layout.level} data-layout-flow={layout.flow} data-layout-artwork={layout.showArtwork} data-sort={isPlaylists ? rootOptions.playlistSort : undefined}
        aria-label={layout.label} style={{ ...layout.style, ...managementWindow.gridStyle, touchAction: 'pan-y' }}>
        {visible.slice(managementWindow.first, managementWindow.end).map((item) => <PlaylistManagementCard key={item.scope} item={item} categoryLabel={category.label}
          selectMode={selectMode} selected={selected.has(item.scope)} atomicOverview={atomicOverview}
          projectionKey={projectionKey} sharedProjection={sharedProjection}
          navigationMotion={navigationMotion} returnTransition={returnTransition}
          onActivate={activate} onEnterSelectMode={handleSongEnterSelectMode} />)}
      </div></div> : <MotionEmpty className="playlist-management-empty" variants={navigationMotion.chrome} initial={atomicOverview ? 'initial' : false} animate="animate" exit={atomicOverview ? 'exit' : 'animate'} transition={navigationMotion.transition}><EmptyHeader><EmptyTitle>{!hasDataSource ? `${category.label}尚未接入数据` : categoryItems.length ? `没有匹配的${category.label}` : `暂无${category.label}`}</EmptyTitle><EmptyDescription>{!hasDataSource ? '此分类的数据管理能力尚未接入。可返回媒体库浏览已导入的列表。' : categoryItems.length ? '尝试其他名称，或清空搜索。' : categoryId === 'folder' ? '导入本地音频文件夹后，可在这里浏览；下次启动会重新扫描。M3U8 列表显示在播放列表分类。' : '导入 M3U8 或新建播放列表后会自动保存，重启可继续使用。'}</EmptyDescription></EmptyHeader><Button disabled={library.isImportPending} onClick={!hasDataSource ? library.onOpen : categoryItems.length ? () => setQuery('') : categoryId === 'folder' ? library.onSelectFolders : library.onImportPlaylist}>{!hasDataSource ? '打开播放列表' : categoryItems.length ? '清空搜索' : categoryId === 'folder' ? '选择文件夹' : '导入 M3U8 播放列表'}</Button></MotionEmpty>}
    </motion.section>
    {hasDataSource ? <motion.div ref={controllerActionsRef} className="playlist-hero-actions playlist-controller-actions"
      role="group" aria-label={`${category.label}操作`}
      data-selection-hidden={isSongs && selectMode || undefined}
      aria-hidden={isSongs && selectMode || !toolbarPassed || !controllerActive || undefined} inert={isSongs && selectMode || !toolbarPassed || !controllerActive || undefined}
      data-actions-visible={String(toolbarPassed && controllerActive)}
      variants={appearanceMotion.variants.controllerActions} initial="hidden"
      animate={toolbarPassed && controllerActive ? 'visible' : 'hidden'}
      transition={appearanceMotion.layoutTransition} style={{ y: controllerMotion.offsetY, filter:prefs['列表/底部按钮'] === '半透明' ? 'opacity(65%)' : undefined }}>
      <PlaylistActionButtons compact onBack={library.onOpenOverview}
        shuffle={{ ...shufflePresentation, label: `随机播放${category.label}` }}
        onShuffle={() => { if (isSongs) void shuffleSongs(); else playListsRandomly() }} shuffleDisabled={isSongs ? !songPlayTarget || !library.onShufflePlay || playbackCommandLocked || songsLoading : !playTarget || playbackCommandLocked}
        onPlay={() => { if (isSongs) playSongs(); else if (playTarget) library.onPlay(playTarget.scope) }} playDisabled={isSongs ? !songPlayTarget || !library.onPlaySong || playbackCommandLocked : !playTarget || playbackCommandLocked} playbackLocked={playbackCommandLocked}
        searchOpen={showSearch} onSearch={isQueue ? undefined : toggleSearch}
        selectMode={selectMode} onSelect={toggleSelection} selectDisabled={isSongs ? !sourceSongs?.length : !categoryItems.length}
        more={renderMore(true)} />
    </motion.div> : null}
    {!isQueue && !isRecent && !isStreams && (!isAllSongs || allSongsSort === 'title' && !allSongsDescending)
      && (!isLong || useExistingLongOrder || rootSongSort === 'title' && !rootOptions.reverse)
      && (!isPlaylists || rootOptions.playlistSort === 'name' && !rootOptions.reverse)
      && <CollectionQuickIndex panelRef={panelRef} names={quickIndexNames} label={isSongs ? '歌曲' : category.label} onJump={jumpToIndex} />}
  </motion.div>
}
