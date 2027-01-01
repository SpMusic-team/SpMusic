import { fillRange } from '../model/selectionActions'
import { useLibrarySearch } from '../hooks/useLibrarySearch'
import { useHeroTier } from '@/features/player/hooks/useHeroTier'
import { LibraryListOptionsDialog } from './LibraryListOptionsDialog'
import { LibraryRootMenu } from './LibraryRootMenu'
import { compareByQuickIndex } from '../model/quickIndex'
import { formatDurationClock } from '../model/playlistDuration'
import { CollectionQuickIndex } from './CollectionQuickIndex'
import { readLibraryLayoutRect } from '../model/libraryNavigationGeometry'
import { useCollectionEntryProjection } from '../hooks/useCollectionEntryProjection'
import { useCollectionDetailPresence } from '../hooks/useCollectionDetailPresence'
import { FolderHierarchyCard } from './FolderHierarchyCard'
import { FolderHierarchyRootMenu } from './FolderHierarchyRootMenu'
import { FOLDER_CARD_LAYOUTS } from '../model/folderCardLayouts'
import { CollectionManagementHeader } from './CollectionManagementHeader'
import { useCollectionManagementChrome } from '../hooks/useCollectionManagementChrome'
import { memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from 'react'
import { AnimatePresence, motion, useIsPresent } from 'motion/react'
import { CollectionReturnIcon } from './CollectionReturnIcon'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { useAppearanceMotion, useSystemIcons } from '@/features/appearance/hooks/useAppearance'
import { PlaylistLibrarySidebar } from './PlaylistLibrarySidebar'
import { PlaylistCard } from './PlaylistCard'
import { PlaylistMetadataLoading } from './PlaylistPanel'
import { useLibraryChromeTransition, LibraryChromeTransitionContext } from '../hooks/useLibraryChromeTransition'
import { LibraryDockContext, useLibraryDockBinding } from '../hooks/useLibraryDockBinding'
import { useCollectionHeroMotion, useCollectionHeroVisibility } from '../hooks/useCollectionHeroMotion'
import { CollectionHero } from './CollectionHero'
import { PlaylistActionButtons } from './PlaylistActionButtons'
import { getShuffleModePresentation } from './playbackModePresentation'
import { useCollectionLayout } from '../hooks/useCollectionLayout'
import { useAllSongsRenderWindow } from '../hooks/useAllSongsRenderWindow'
import { useAlbumRenderWindow } from '../hooks/useAlbumRenderWindow'
import { useIdlePlaylistCollection } from '../hooks/usePlaylistMemoryTarget'
import { folderCoverRevisions, useAllSongsCoverPresentation, useCollectionCoverPresentation, useAllSongsCoverLease, useAllSongsWindow, type AllSongsCoverStore, type AllSongsCoverItem, type TrackCandidatesCoverItem } from '../hooks/useAllSongsWindow'
import { reportCoverPresentation } from '../model/playlistCoverReadiness'
import { sortedFolderSongs, flatFolderEntries, folderNavigationKey, folderEntries, folderRootSongs, folderName, folderPath, insideFolder, parentFolder, type FolderHierarchyEntry } from '../model/folderHierarchy'
import { FLAT_FOLDER_SORT_OPTIONS, readFolderRootListOptions, sortFlatFolderEntries, writeFolderRootListOptions, type FolderRootListOptions } from '../model/folderRootListOptions'
import { PLAYLIST_SONG_LAYOUTS } from '../model/playlistSongLayouts'
import { useLibraryPreferences } from '../hooks/useLibraryPreferences'
import { mediaLibraryCategories, type MediaLibraryCategoryId } from '../model/mediaLibraryCategories'
import type { PlaybackCategoryContext } from '../model/playbackQueue'
import type { AllSongsItem, PlayerPlaylistViewModel } from '../model/playerUiViewModel'
import type { PlaylistControllerMode } from '../model/playlistControllerMode'
import type { PlayerTimelineViewModel } from '../model/playerUiViewModel'
import folderIcon from '@/assets/playlist-library/fece3.svg'

const EMPTY_SONGS: readonly AllSongsItem[] = []
const MotionEmpty = motion.create(Empty)
const EMPTY_ROOTS: NonNullable<PlayerPlaylistViewModel['library']>['folderRoots'] = []
const SELECTORS = { item: '[data-collection-key]', cover: '.folder-cover, .playlist-card-cover', copy: '.folder-copy, .playlist-card-copy', getId: (node: HTMLElement) => node.dataset.collectionKey }
/**
 * Cover item for one folder.
 *
 * `heroEdge` produces the HERO variant: a distinct key carrying the measured tier, so the
 * hero never shares a cache row with the folder card for the same directory (plan C8/C10).
 * Omitting it reproduces the previous key exactly.
 */
function flatFolderCover(directoryPath: string, songs: readonly AllSongsItem[], heroEdge?: number): TrackCandidatesCoverItem {
  const key = heroEdge === undefined
    ? `flat-folder:${folderPath(directoryPath)}`
    : `flat-folder:${folderPath(directoryPath)}:hero`
  return { kind: 'track-candidates', key,
    candidates: songs.map(({ key, trackId, sourcePath, available, artworkRevision }) => ({ key, trackId, sourcePath, available, artworkRevision })),
    available: songs.some(song => song.available),
    ...(heroEdge === undefined ? { fairCandidateSearch: true } : { heroEdge }) }
}
const defaultFlatDetailLevel = () => 0
const defaultRootLevel = () => 4
const defaultHierarchyDetailLevel = () => 3

function totalClock(songs: readonly AllSongsItem[]) {
  if (songs.some(item => item.available && !(Number(item.track.durationSeconds) > 0))) return null
  const total = Math.floor(songs.reduce((sum, item) => sum + (item.available ? item.track.durationSeconds ?? 0 : 0), 0))
  return formatDurationClock(total)
}

function Cover({ item, store, hero = false }: { item?: AllSongsCoverItem; store: AllSongsCoverStore; hero?: boolean }) {
  const cover = useCollectionCoverPresentation(store, item)
  if (hero) return cover ? <img className="playlist-hero-image" src={cover.src} alt="" decoding="async"
    onLoad={event => reportCoverPresentation(cover.token, event.currentTarget, 'loaded')}
    onError={event => reportCoverPresentation(cover.token, event.currentTarget, 'failed')} /> : null
  return cover ? <img src={cover.src} alt="" decoding="async"
    onLoad={event => reportCoverPresentation(cover.token, event.currentTarget, 'loaded')}
    onError={event => reportCoverPresentation(cover.token, event.currentTarget, 'failed')} /> : <img className="folder-cover-placeholder" src={folderIcon} alt="" />
}

const Song = memo(function Song({ item, store, current, canActivate, selectMode, selected, artworkVisible, showExtendedMetadata, onSelect, onPlay, onEnterSelectMode }: { item: AllSongsItem; store: AllSongsCoverStore; current: boolean; canActivate: boolean; selectMode: boolean; selected: boolean; artworkVisible: boolean; showExtendedMetadata: boolean; onSelect: (key: string) => void; onPlay: (key: string) => void; onEnterSelectMode: (key: string) => void }) {
  const cover = useAllSongsCoverPresentation(store, item.key, item.trackId, item.sourcePath)
  const [failed, setFailed] = useState(false)
  const handleCoverFailed = useCallback(() => setFailed(true), [])
  return <PlaylistCard songKey={item.key} track={item.track} coverUrl={cover?.src} coverPresentation={cover}
    current={current} unavailable={!item.available} canSelectUnavailable
    canActivate={canActivate} selectMode={selectMode} showReorderHandle={false} selected={selected}
    artworkVisible={artworkVisible} showExtendedMetadata={showExtendedMetadata} contentVisible contentRepresentative={false} contentShape={15}
    coverFailed={failed} onCoverFailed={handleCoverFailed} onActivate={onPlay} onToggleSelect={onSelect} onEnterSelectMode={onEnterSelectMode} />
})

type Props = { categoryId?: 'folder' | 'folders'; playlist: PlayerPlaylistViewModel; allSongsCoverStore: AllSongsCoverStore; librarySidebarOpen: boolean; onLibrarySidebarOpenChange: (open: boolean) => void; searchRequestId?: number; controllerMode?: PlaylistControllerMode; timelineInteraction?: PlayerTimelineViewModel['interaction']; onOpenLibrarySettings?: (returnFocus?: HTMLElement | null) => void }

export function FolderHierarchyPanel(props: Props) {
  const { categoryId = 'folders', playlist, librarySidebarOpen, onLibrarySidebarOpenChange } = props
  const library = playlist.library!
  const flat = categoryId === 'folder'

  const coverRevisions = useMemo(() => folderCoverRevisions(props.allSongsCoverStore, (library.folderRoots ?? EMPTY_ROOTS!).map(root => ({ ...root, path: folderPath(root.path) }))), [props.allSongsCoverStore, library.folderRoots])
  const outerChrome = useContext(LibraryChromeTransitionContext)
  const outerPresent = useIsPresent()
  const scrollPositions = useRef(new Map<string, number>())
  const requested = flat ? library.flatFolderLocation : library.folderLocation
  const location = flat ? requested : library.folderRoots?.some(root => folderPath(root.path) === folderPath(requested?.rootPath ?? '')) ? requested : null
  const route = location ? `tracks:${categoryId}:` + folderNavigationKey(location.rootPath, location.directoryPath) : `category:${categoryId}`
  const parentRoute = location && !flat && folderPath(location.directoryPath) !== folderPath(location.rootPath)
    ? `tracks:${categoryId}:` + folderNavigationKey(location.rootPath, parentFolder(location.directoryPath)) : `category:${categoryId}`
  const [navigation, setNavigation] = useState({ route, parentRoute })
  const [internalNavigation, setInternalNavigation] = useState(Boolean(location))
  const internalBoundary = internalNavigation || navigation.route !== route
  if (navigation.route !== route) {
    setNavigation({ route, parentRoute })
    if (!internalNavigation) setInternalNavigation(true)
  }
  const localChrome = useLibraryChromeTransition(route, false, navigation.parentRoute)
  const chrome = { ...outerChrome,
    handoff: outerChrome.handoff || localChrome.handoff,
    overviewBoundary: outerPresent && internalBoundary ? false : outerChrome.overviewBoundary,
    offscreenReturn: outerPresent && internalBoundary ? localChrome.offscreenReturn : outerChrome.offscreenReturn,
    publishDetailVisibility: localChrome.publishDetailVisibility,
  }
  const overlayLibrary = { ...library,
    onOpenOverview: library.onOpenOverview ? () => { onLibrarySidebarOpenChange(false); library.onOpenOverview?.() } : undefined,
    onSelectCategory: library.onSelectCategory ? (categoryId: MediaLibraryCategoryId) => { onLibrarySidebarOpenChange(false); library.onSelectCategory?.(categoryId) } : undefined,
    onOpen: () => { onLibrarySidebarOpenChange(false); library.onOpen() },
    onSelect: (scope: string) => { onLibrarySidebarOpenChange(false); library.onSelect(scope) },
  }
  const sidebar = { playlistName: playlist.playlistName ?? '', trackCount: playlist.tracks.length, totalClock: null, onCurrentPlaylist: library.onOpen, library }
  return <motion.div className="playlist-management folder-hierarchy" inert={!outerPresent || undefined} aria-hidden={!outerPresent || undefined}>
    <PlaylistLibrarySidebar {...sidebar} />
    <Dialog open={librarySidebarOpen} onOpenChange={onLibrarySidebarOpenChange}><DialogContent id="playlist-library-overlay" showCloseButton={false} className="playlist-library-dialog" overlayClassName="playlist-library-backdrop" style={{ translate: '0 0' }} finalFocus={() => {
      const menu = document.getElementById('playlist-library-menu')
      return menu?.getClientRects().length ? menu : false
    }} aria-describedby={undefined}><DialogTitle className="sr-only">媒体库</DialogTitle><PlaylistLibrarySidebar {...sidebar} library={overlayLibrary} onCurrentPlaylist={() => { onLibrarySidebarOpenChange(false); library.onOpen() }} overlay /></DialogContent></Dialog>
    <LibraryChromeTransitionContext.Provider value={chrome}>
      <AnimatePresence mode="sync" propagate>
        {outerPresent ? <FolderHierarchyScene key={route} {...props} categoryId={categoryId} coverRevisions={coverRevisions} scrollPositions={scrollPositions} /> : null}
      </AnimatePresence>
    </LibraryChromeTransitionContext.Provider>
  </motion.div>
}

function FolderHierarchyScene({ categoryId = 'folders', playlist, allSongsCoverStore: store, searchRequestId = 0, controllerMode = 'movable', timelineInteraction, onOpenLibrarySettings, scrollPositions, coverRevisions }: Props & { scrollPositions: RefObject<Map<string, number>>; coverRevisions: ReadonlyMap<string, number> }) {
  const library = playlist.library!
  const flat = categoryId === 'folder'
  const changeLocation = flat ? library.onFlatFolderLocationChange : library.onFolderLocationChange
  const appearance = useAppearanceMotion()
  const icons = useSystemIcons()
  const dockContext = useContext(LibraryDockContext)
  const chrome = useContext(LibraryChromeTransitionContext)
  const present = useIsPresent()
  const roots = library.folderRoots ?? EMPTY_ROOTS!
  const requestedLocation = flat ? library.flatFolderLocation : library.folderLocation
  const root = roots.find(item => folderPath(item.path) === folderPath(requestedLocation?.rootPath ?? ''))
  const location = flat ? requestedLocation : root ? requestedLocation : null
  const [listOptionsOpen, setListOptionsOpen] = useState(false)
  const [folderOptions, setFolderOptions] = useState(() => readFolderRootListOptions(categoryId))
  const optionsTrigger = useRef<HTMLElement | null>(null)
  const managementChrome = useCollectionManagementChrome(categoryId, present && !location)
  const { atomicOverview, navigationMotion } = managementChrome
  const locationKey = categoryId + ':' + (location ? folderNavigationKey(location.rootPath, location.directoryPath) : 'roots')
  const routeKey = location ? 'tracks:' + locationKey : `category:${categoryId}`
  const { offscreenEntry, sharedProjection, projectionKey, entryControls } = useCollectionEntryProjection(present, chrome.offscreenReturn)
  const [participant, setParticipant] = useState<{ present: boolean; key?: string }>({ present })
  // AnimatePresence can reuse a returning key. Cancelled departures release
  // their selected-card lease before the scene becomes interactive again.
  const currentParticipant = participant.present === present ? participant
    : { present, key: present ? undefined : participant.key }
  if (currentParticipant !== participant) setParticipant(currentParticipant)
  useAllSongsCoverLease(store, present ? undefined : currentParticipant.key)
  const panelRef = useRef<HTMLElement>(null)
  const gridRef = useRef<HTMLDivElement>(null)
  const dirSpaceRef = useRef<HTMLDivElement>(null)
  const dirListRef = useRef<HTMLDivElement>(null)
  const songsRef = useRef<HTMLDivElement>(null)
  const spaceRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const pendingDirFocus = useRef<string | null>(null)
  const pendingFocus = useRef<string | null>(null)
  const heroArtworkRef = useRef<HTMLDivElement>(null)
  const heroActionsRef = useRef<HTMLDivElement>(null)
  const compactActionsRef = useRef<HTMLDivElement>(null)
  const fallbackDockRef = useRef<HTMLElement>(null)
  const [heroOffscreen, setHeroOffscreen] = useState(false)
  const [actionsPassed, setActionsPassed] = useState(false)
  const [search, setSearch] = useState({ locationKey, query: '', open: false, dismissedRequest: searchRequestId })
  const currentSearch = search.locationKey === locationKey ? search : { locationKey, query: '', open: false, dismissedRequest: searchRequestId }
  if (currentSearch !== search) setSearch(currentSearch)
  const [selection, setSelection] = useState({ locationKey, active: false, keys: new Set<string>() })
  const currentSelection = useMemo(() => selection.locationKey === locationKey ? selection : { locationKey, active: false, keys: new Set<string>() }, [selection, locationKey])
  if (currentSelection !== selection) setSelection(currentSelection)
  const query = currentSearch.query.trim().toLocaleLowerCase()
  const showSearch = currentSearch.open || searchRequestId > currentSearch.dismissedRequest
  const globalSearch = useLibrarySearch()
  const toggleSearch = useCallback(() => globalSearch ? globalSearch() : setSearch(previous => ({ ...previous, open: !showSearch, dismissedRequest: searchRequestId })), [showSearch, searchRequestId, globalSearch])
  const prefs = useLibraryPreferences()
  const songs = library.allSongs ?? EMPTY_SONGS
  const directories = useMemo(() => flat
    ? location ? [] : sortFlatFolderEntries(flatFolderEntries(songs), folderOptions.sort, folderOptions.reverse, library.directoryModifiedAtMs)
    : folderEntries(roots, songs, location).sort((a, b) => compareByQuickIndex(a.name, b.name)),
  [flat, roots, songs, location, folderOptions.sort, folderOptions.reverse, library.directoryModifiedAtMs])
  const visibleDirectories = useMemo(() => directories.filter(item => `${item.name} ${item.parentName}`.toLocaleLowerCase().includes(query)), [directories, query])
  const ownerSongs = useMemo(() => location && !flat ? folderRootSongs(root, songs) : songs, [flat, location, root, songs])
  const directSongs = useMemo(() => location ? ownerSongs.filter(item => parentFolder(item.sourcePath) === folderPath(location.directoryPath)) : EMPTY_SONGS, [ownerSongs, location])
  const visibleSongs = useMemo(() => sortedFolderSongs(directSongs, query), [directSongs, query])
  const recursiveSongs = useMemo(() => flat ? directSongs : location ? ownerSongs.filter(item => insideFolder(item.sourcePath, location.directoryPath)) : ownerSongs, [flat, directSongs, location, ownerSongs])
  const { layout, announcement, selectLevel, flushTransition } = useCollectionLayout({ panelRef, gridRef, layouts: PLAYLIST_SONG_LAYOUTS, storageKey: flat || (location && !directories.length && prefs['列表/文件结构缩放级别']) ? 'spmusic.flat-folders.layout-level.v1' : 'spmusic.folder-hierarchy.layout-level.v1', defaultLevel: location ? flat ? defaultFlatDetailLevel : defaultHierarchyDetailLevel : defaultRootLevel, selectors: SELECTORS, gestureArea: 'panel', wheelGestureArea: 'panel', deferTransition: true, announce: next => `文件夹和歌曲视图已切换为${next.label}` })
  const folderLayout = FOLDER_CARD_LAYOUTS[layout.level]
  useEffect(() => {
    if (present && flat && requestedLocation && !library.isFolderRestorePending && !library.isFolderRescanPending && !library.isImportPending && !songs.some(item => parentFolder(item.sourcePath) === folderPath(requestedLocation.directoryPath))) changeLocation?.(null)
  }, [present, flat, requestedLocation, library.isFolderRestorePending, library.isFolderRescanPending, library.isImportPending, songs, changeLocation])
  const metadataLoading = library.allSongsMetadataStatus === 'loading'
  const visibleDirectoryPathsKey = useMemo(() => visibleDirectories.map(item => item.path).join('\u0000'), [visibleDirectories])
  const layoutKey = `${locationKey}:${layout.level}:${query}:${visibleSongs.length}:${showSearch}:${currentSelection.active}:${metadataLoading}:${visibleDirectoryPathsKey}`
  const { controllerMotion, returnTransition } = useCollectionHeroMotion({
    panelRef,
    dockRef: dockContext?.dockRef ?? fallbackDockRef, mode: controllerMode,
    seeking: currentSelection.active || timelineInteraction === 'seeking' || timelineInteraction === 'previewing',
    layoutKey,
    controllerEnabled: Boolean(present && (!dockContext || dockContext.activeRouteKey === `category:${categoryId}`)),
    actionsPassed,
    rowSelector: '.folder-directory-list > .folder-row, .folder-songs > .folder-song-slot',
  })
  const dirWindow = useAlbumRenderWindow(
    visibleDirectories.length,
    layout.level,
    panelRef,
    dirListRef,
    dirSpaceRef,
    { threshold: 24, measureKey: String(!location && folderOptions.titleOnly) },
  )
  const renderedDirectories = useMemo(() => visibleDirectories.slice(dirWindow.first, dirWindow.end), [visibleDirectories, dirWindow.first, dirWindow.end])
  const scrollToDirectory = useCallback((index: number) => {
    if (panelRef.current && dirSpaceRef.current) {
      panelRef.current.scrollTop += dirSpaceRef.current.getBoundingClientRect().top - panelRef.current.getBoundingClientRect().top + Math.floor(index / dirWindow.columns) * dirWindow.stride
    }
  }, [dirWindow.columns, dirWindow.stride])
  useLayoutEffect(() => {
    if (!pendingDirFocus.current) return
    const node = [...(dirListRef.current?.querySelectorAll<HTMLButtonElement>('[data-folder-path]') ?? [])].find(item => item.dataset.folderPath === pendingDirFocus.current)
    if (node) { pendingDirFocus.current = null; node.focus({ preventScroll: true }) }
  }, [renderedDirectories])
  const songWindow = useAllSongsRenderWindow(visibleSongs.length, layout, panelRef, songsRef, spaceRef, metadataLoading)
  useIdlePlaylistCollection(panelRef, present && (dirWindow.enabled || songWindow.enabled))
  const layoutWindowsReady = (!dirWindow.enabled || dirWindow.measured) && (!songWindow.enabled || songWindow.measured)
  useLayoutEffect(() => {
    if (layoutWindowsReady) flushTransition()
  }, [layout.level, layoutWindowsReady, flushTransition])
  const renderedSongs = useMemo(() => visibleSongs.slice(songWindow.first, songWindow.end), [visibleSongs, songWindow.first, songWindow.end])
  useLayoutEffect(() => {
    if (!pendingFocus.current) return
    const node = [...(songsRef.current?.querySelectorAll<HTMLButtonElement>('[data-song-key]') ?? [])].find(item => item.dataset.songKey === pendingFocus.current)
    if (node) { pendingFocus.current = null; node.focus({ preventScroll: true }) }
  }, [renderedSongs])
  const coverKey = useCallback((rootPath: string, directoryPath: string) => `folder:${folderNavigationKey(rootPath, directoryPath)}:${coverRevisions.get(folderPath(rootPath)) ?? 0}`, [coverRevisions])
  /** The hero's own key: same revision basis, but a distinct identity from the folder card. */
  const heroCoverKey = useCallback(
    (rootPath: string, directoryPath: string) => `${coverKey(rootPath, directoryPath)}:hero`,
    [coverKey],
  )
  const folderCovers = useMemo<AllSongsCoverItem[]>(() => visibleDirectories.map(item => flat ? flatFolderCover(item.path, item.songs) : ({
    kind: 'folder', key: coverKey(location?.rootPath ?? item.path, item.path),
    rootPath: location?.rootPath ?? item.path, directoryPath: item.path, available: item.status === 'ready',
  })), [flat, visibleDirectories, location, coverKey])
  // The outgoing scene stops requesting artwork through useAllSongsWindow,
  // but its leased image must keep the same cache identity until unmount.
  const heroTier = useHeroTier(Boolean(location))
  const heroCover = useMemo<AllSongsCoverItem | undefined>(() => flat
    ? location ? flatFolderCover(location.directoryPath, directSongs, heroTier) : undefined
    : location ? {
      kind: 'folder', key: heroCoverKey(location.rootPath, location.directoryPath),
      rootPath: location.rootPath, directoryPath: location.directoryPath,
      available: root?.status === 'ready',
      ...(heroTier === undefined ? {} : { heroEdge: heroTier }),
    } : undefined,
  [flat, directSongs, location, heroCoverKey, root?.status, heroTier])
  useAllSongsCoverLease(store, heroCover?.key)
  const renderedFolderCovers = useMemo(() => folderCovers.slice(dirWindow.first, dirWindow.end), [folderCovers, dirWindow.first, dirWindow.end])
  const coverItems = useMemo(() => [...(heroCover ? [heroCover] : []), ...folderCovers, ...visibleSongs], [heroCover, folderCovers, visibleSongs])
  const renderedCoverItems = useMemo(() => [...(heroCover ? [heroCover] : []), ...(layout.showArtwork ? [...renderedFolderCovers, ...renderedSongs] : [])], [heroCover, renderedFolderCovers, renderedSongs, layout.showArtwork])
  useAllSongsWindow(coverItems, panelRef, panelRef, present, Boolean(location) && metadataLoading, store, layout.showArtwork ? 8 : 0, renderedCoverItems)
  const restoredLocation = useRef<string | null>(null)
  useLayoutEffect(() => {
    const panel = panelRef.current
    if (!panel || !layoutWindowsReady || restoredLocation.current === locationKey) return
    restoredLocation.current = locationKey
    panel.scrollTop = scrollPositions.current.get(locationKey) ?? 0
  }, [locationKey, scrollPositions, layoutWindowsReady])
  useLayoutEffect(() => { if (showSearch) searchRef.current?.focus() }, [showSearch])
  useCollectionHeroVisibility({ panelRef, artworkRef: location ? heroArtworkRef : managementChrome.toolbarRef,
    actionsRef: location ? heroActionsRef : managementChrome.toolbarRef,
    compactActionsRef, present, heroOffscreen, onHeroOffscreen: setHeroOffscreen,
    onActionsPassed: setActionsPassed, visibilityKey: layoutKey, routeKey,
    publishDetailVisibility: location ? chrome.publishDetailVisibility : undefined,
  })
  const rebaseController = controllerMotion.rebase
  useLayoutEffect(() => { if (showSearch || currentSelection.active) rebaseController({ reveal: true }) }, [showSearch, currentSelection.active, rebaseController])
  const toggleSelect = useCallback((key: string) => setSelection(previous => { const keys = new Set(previous.keys); if (keys.has(key)) keys.delete(key); else keys.add(key); return { ...previous, keys } }), [])
  const enterSelectMode = useCallback((key: string) => setSelection(previous => ({ ...previous, active: true, keys: new Set(previous.keys).add(key) })), [])
  const candidates = useMemo(() => {
    const candidates = location ? [...(currentSelection.active ? directSongs : visibleSongs)] : []
    const candidateDirectories = currentSelection.active ? directories : visibleDirectories
    for (const directory of candidateDirectories) if (!currentSelection.active || currentSelection.keys.has(`folder:${directory.path}`)) candidates.push(...directory.songs)
    const seen = new Set<string>()
    return candidates.filter(item => {
      if (!item.available || (currentSelection.active && location && !currentSelection.keys.has(item.key) && !candidateDirectories.some(dir => currentSelection.keys.has(`folder:${dir.path}`) && insideFolder(item.sourcePath, dir.path))) || seen.has(item.key)) return false
      seen.add(item.key); return true
    })
  }, [location, directSongs, visibleSongs, directories, visibleDirectories, currentSelection])
  const shuffleCandidates = !flat && location && !currentSelection.active && prefs['随机播放/随机播放文件夹层次结构中的所有歌曲'] === false
    ? visibleSongs.filter(song=>song.available) : candidates
  const selectableKeys = useMemo(() => [
    ...visibleDirectories.map(directory => `folder:${directory.path}`),
    ...visibleSongs.map(item => item.key),
  ], [visibleDirectories, visibleSongs])
  const selectedSongKeys = useMemo(() => {
    if (currentSelection.keys.size === 0) return []
    const keys = new Set<string>()
    for (const song of directSongs) if (currentSelection.keys.has(song.key)) keys.add(song.key)
    for (const directory of directories) {
      if (currentSelection.keys.has(`folder:${directory.path}`)) for (const song of directory.songs) keys.add(song.key)
    }
    return [...keys]
  }, [directSongs, directories, currentSelection.keys])
  const infoSong = currentSelection.keys.size === 1 ? directSongs.find(song => song.available && currentSelection.keys.has(song.key)) : undefined
  useLibraryDockBinding(`category:${categoryId}`, {
    searchOpen: showSearch, onSearchToggle: toggleSearch,
    controllerOffsetY: controllerMotion.offsetY, controllerHidden: currentSelection.active ? false : controllerMotion.hidden,
    selection: {
      shareTargets: candidates.length
        ? () => candidates.map(song => ({ id: song.trackId, title: song.track.title, path: song.sourcePath })) : undefined,
      infoTrack: infoSong ? { ...infoSong.track, path: infoSong.sourcePath } : undefined,
      scope: null, limitedActions: flat, active: currentSelection.active,
      count: currentSelection.keys.size, total: directories.length + directSongs.length,
      allSelected: selectableKeys.length > 0 && selectableKeys.every(key => currentSelection.keys.has(key)),
      canSelectAll: selectableKeys.length > 0,
      canPlay: Boolean(candidates.length && library.onPlaySong && !playlist.isOpenAudioDisabled),
      canCreatePlaylist: false,
      canDelete: Boolean(selectedSongKeys.length && library.onDeleteSongs && !playlist.isOpenAudioDisabled && !library.isDeletePending),
      canAddToPlaylist: Boolean(selectedSongKeys.length && library.onPreparePlaylistAdd && library.onAddToPlaylist && !playlist.isOpenAudioDisabled && !library.isDeletePending),
      onRange: () => setSelection(previous => ({ ...previous, keys: fillRange(selectableKeys, previous.keys) })),
      onAddToQueue: placement => library.onAddToQueue?.({ scope: null, songKeys: [...selectedSongKeys] }, placement) ?? false,
      onPrepareAddToPlaylist: () => library.onPreparePlaylistAdd?.({ scope: null, songKeys: Object.freeze([...selectedSongKeys]) }),
      onRefreshAddToPlaylist: library.onPreparePlaylistAdd,
      onAddToPlaylist: library.onAddToPlaylist,
      onRemoveFromPlaylist: library.onRemoveFromPlaylist,
      onCreateAddPlaylist: library.onCreateAddPlaylist,
      onOpenPlaylistTarget: library.onSelect,
      onPrepareDelete: () => library.onDeleteSongs && selectedSongKeys.length ? {
        scope: null, songKeys: Object.freeze([...selectedSongKeys]), canRemoveFromList: false,
      } : undefined,
      onDelete: library.onDeleteSongs ? async (snapshot, mode) => {
        const result = await library.onDeleteSongs!(snapshot, mode)
        const succeeded = new Set(result.succeededKeys)
        const completedFolders = new Set(directories.filter(directory => currentSelection.keys.has(`folder:${directory.path}`) && directory.songs.length > 0
          && directory.songs.every(song => succeeded.has(song.key))).map(directory => `folder:${directory.path}`))
        setSelection(previous => previous.locationKey !== locationKey ? previous : {
          ...previous, keys: new Set([...previous.keys].filter(key => !succeeded.has(key) && !completedFolders.has(key))),
        })
        return result
      } : undefined,
      onSelectAll: () => setSelection(previous => {
        const keys = new Set(previous.keys)
        const all = selectableKeys.length > 0 && selectableKeys.every(key => keys.has(key))
        for (const key of selectableKeys) { if (all) keys.delete(key); else keys.add(key) }
        return { ...previous, keys }
      }),
      onClear: () => setSelection(previous => ({ ...previous, keys: new Set() })),
      onExit: () => setSelection(previous => ({ ...previous, active: false, keys: new Set() })),
      onPlay: () => play(),
    },
  })
  const play = (key?: string) => {
    const entries = key ? visibleSongs.filter(item => item.available) : candidates
    const target = key ? entries.find(item => item.key === key) : entries[0]
    if (!target || playlist.isOpenAudioDisabled) return
    let categoryContext: PlaybackCategoryContext | undefined
    if (location && !query && !currentSelection.active && (flat || key || !prefs['列表/没有“播放所有类别”的层级文件夹'])) {
      const currentKey = folderPath(location.directoryPath)
      const siblingFolders = flat
        ? sortFlatFolderEntries(flatFolderEntries(songs), folderOptions.sort, folderOptions.reverse, library.directoryModifiedAtMs)
        : flatFolderEntries(songs).sort((a, b) => compareByQuickIndex(folderPath(a.path), folderPath(b.path)))
      const categories = siblingFolders.map(dir => {
        const dirKey = folderPath(dir.path)
        const sliceEntries = (dirKey === currentKey ? entries : dir.songs.filter(item => item.available))
          .map(({ scope, trackId }) => ({ scope, trackId }))
        return {
          key: dirKey,
          name: dir.name,
          ...(!flat ? { groupKey: folderPath(parentFolder(dir.path)) } : {}),
          selection: { kind: 'all-songs' as const, entries: sliceEntries },
        }
      }).filter(slice => slice.selection.entries.length > 0)
      if (categories.length >= 2 && categories.some(slice => slice.key === currentKey)) {
        categoryContext = { categories, currentCategoryKey: currentKey }
      }
    }
    library.onPlaySong?.(target.scope, target.trackId, entries.map(({ scope, trackId }) => ({ scope, trackId })), undefined, undefined, categoryContext)
  }
  const playRef = useRef(play)
  useLayoutEffect(() => { playRef.current = play })
  const handlePlaySong = useCallback((key: string) => { playRef.current(key) }, [])
  const goUp = () => {
    if (!location) library.onOpenOverview?.()
    else if (flat) changeLocation?.(null)
    else if (folderPath(location.directoryPath) === folderPath(location.rootPath)) changeLocation?.(null)
    else changeLocation?.({ rootPath: location.rootPath, directoryPath: parentFolder(location.directoryPath) })
  }
  const directoryNavigationKeys = useMemo(() => new Map(
    visibleDirectories.map(directory => [
      directory.path,
      categoryId + ':' + folderNavigationKey(
        flat ? roots.find(root => insideFolder(directory.path, root.path))?.path ?? directory.path : location?.rootPath ?? directory.path,
        directory.path,
      ),
    ]),
  ), [visibleDirectories, categoryId, flat, roots, location?.rootPath])
  const directoryIndexNames = useMemo(() => visibleDirectories.map(item => item.name), [visibleDirectories])
  const enter = (directory: FolderHierarchyEntry) => {
    if (currentSelection.active) toggleSelect(`folder:${directory.path}`)
    else {
      setParticipant(previous => ({ ...previous, key: flat ? flatFolderCover(directory.path, directory.songs).key : coverKey(location?.rootPath ?? directory.path, directory.path) }))
      changeLocation?.({ rootPath: flat ? roots.find(root => insideFolder(directory.path, root.path))?.path ?? directory.path : location?.rootPath ?? directory.path, directoryPath: directory.path })
    }
  }
  const enterRef = useRef(enter)
  useLayoutEffect(() => { enterRef.current = enter })
  const handleEnterDirectory = useCallback((directory: FolderHierarchyEntry) => { enterRef.current(directory) }, [])
  const openListOptions = (trigger: HTMLButtonElement | null) => {
    optionsTrigger.current = trigger
    setListOptionsOpen(true)
  }
  const updateFolderOptions = (next: Partial<FolderRootListOptions>) => {
    const updated = { ...folderOptions, ...next }
    setFolderOptions(updated)
    writeFolderRootListOptions(categoryId, updated)
  }
  const renderRootMore = (rootToolbar = false) => flat ? <LibraryRootMenu categoryId="folder" library={library} rootToolbar={rootToolbar} onListOptions={openListOptions} /> : <FolderHierarchyRootMenu rootToolbar={rootToolbar} onSelectFolders={library.onSelectFolders} onListOptions={openListOptions}
    onRescan={library.onRescanFolders} onTogglePinned={library.onToggleFoldersPin} pinned={library.foldersPinnedInSidebar}
    busy={library.isImportPending || library.isFolderRestorePending || library.isFolderRescanPending}
    rescanDisabled={!library.folderRoots?.length} />
  const returning = !present && chrome.offscreenReturn && actionsPassed
  const returnGeometry = () => {
    const panel = panelRef.current, actions = compactActionsRef.current
    if (!panel || !actions) return { width: 0, originX: 0, originY: 0 }
    const source = readLibraryLayoutRect(panel), controls = readLibraryLayoutRect(actions)
    return { width: source.width, originX: source.x + source.width / 2 - controls.x,
      originY: source.y + source.height / 2 - controls.y - controllerMotion.offsetY.get() }
  }
  const headerButtonsDisabled = prefs['列表/头部按钮'] === '已禁用'
  const bottomButtonsMode = prefs['列表/底部按钮']
  const showCompactActions = bottomButtonsMode !== '已禁用' && (actionsPassed || headerButtonsDisabled)
  const renderHeroActions = (compact = false) => {
    if (!compact && headerButtonsDisabled) return null
    const visibleCompact = showCompactActions && present
    return <motion.div ref={compact ? compactActionsRef : heroActionsRef}
    className={compact ? 'playlist-hero-actions playlist-controller-actions' : 'playlist-hero-actions'}
    role="group" aria-label="文件夹歌曲操作"
    data-selection-hidden={currentSelection.active || undefined}
    aria-hidden={currentSelection.active || compact && !visibleCompact || undefined}
    inert={currentSelection.active || compact && !visibleCompact || undefined}
    data-actions-visible={compact ? String(Boolean(visibleCompact)) : undefined}
    custom={compact ? returnGeometry : undefined}
    variants={compact ? { ...appearance.variants.controllerActions, ...appearance.libraryNavigation.detailReturn.controllerOutgoing } : undefined}
    initial={compact ? 'hidden' : false} animate={compact ? returning ? 'exit' : visibleCompact ? 'visible' : 'hidden' : undefined}
    transition={compact ? returning ? appearance.libraryNavigation.transition : appearance.layoutTransition : { layout: returnTransition }}
    style={compact ? { y: controllerMotion.offsetY, filter: bottomButtonsMode === '半透明' ? 'opacity(65%)' : undefined } : undefined}>
    <PlaylistActionButtons compact={compact} onBack={compact ? goUp : undefined}
      shuffle={{ ...getShuffleModePresentation('shuffle-all', icons), label: '随机播放文件夹歌曲' }}
      onShuffle={() => { void library.onShufflePlay?.(shuffleCandidates.map(({ scope, trackId }) => ({ scope, trackId }))) }}
      shuffleDisabled={playlist.isOpenAudioDisabled || metadataLoading || !shuffleCandidates.length || !library.onShufflePlay}
      onPlay={() => play()} playDisabled={playlist.isOpenAudioDisabled || metadataLoading || !candidates.length || !library.onPlaySong}
      playbackLocked={playlist.isOpenAudioDisabled} searchOpen={showSearch} onSearch={toggleSearch}
      selectMode={currentSelection.active} selectDisabled={!location && !visibleDirectories.length} onSelect={() => setSelection(previous => ({ ...previous, active: !previous.active, keys: new Set() }))}
      more={location ? <FolderHierarchyRootMenu onSelectFolders={library.onSelectFolders}
        busy={library.isImportPending || library.isFolderRestorePending || library.isFolderRescanPending}
        detail={{ title: folderName(location.directoryPath), parent: folderName(parentFolder(location.directoryPath)),
          artwork: <Cover item={heroCover} store={store} />, triggerIcon: <icons.more aria-hidden="true" />,
          metadata: <><icons.music aria-hidden="true" />{recursiveSongs.length}{totalClock(recursiveSongs) ? ` | ${totalClock(recursiveSongs)}` : ''}</> }} /> : renderRootMore()} />
  </motion.div>
  }
  const { sectionControls } = useCollectionDetailPresence(chrome.offscreenReturn, returnTransition, undefined, Boolean(location))
  const category = mediaLibraryCategories.find(item => item.id === categoryId)!
  return <>
    <motion.section ref={panelRef} className="playlist-management-content folder-hierarchy-content" aria-label={category.label} data-folder-category={categoryId}
      data-directory-path={location?.directoryPath ?? ''} data-folder-root={location?.rootPath ?? ''} data-navigation-key={routeKey}
      onScroll={event => { if (present) scrollPositions.current.set(locationKey, event.currentTarget.scrollTop) }}
      data-select-mode={currentSelection.active || undefined} inert={!present || undefined} aria-hidden={!present || undefined}
      data-has-hero={Boolean(location) || undefined}
      variants={offscreenEntry && present ? appearance.libraryNavigation.detailReturn.incoming : chrome.offscreenReturn ? appearance.libraryNavigation.detailReturn.outgoing : appearance.variants.backdrop}
      transition={offscreenEntry ? appearance.libraryNavigation.transition : !location && managementChrome.atomicOverview ? { duration: 0 } : returnTransition}
      initial={!location && managementChrome.atomicOverview ? false : 'initial'} animate={present && offscreenEntry ? entryControls : location ? sectionControls : 'animate'}
      exit={location ? undefined : managementChrome.atomicOverview ? 'animate' : 'exit'} tabIndex={-1}>
      {location ? <CollectionHero className="folder-hero" artworkRef={heroArtworkRef} offscreen={heroOffscreen} localProjection={heroOffscreen || !sharedProjection}
        artworkLayoutId={!sharedProjection || heroOffscreen ? undefined : `folder-cover:${locationKey}`}
        titleLayoutId={!sharedProjection || heroOffscreen ? undefined : `folder-name:${locationKey}`}
        transition={returnTransition} songKey={heroCover?.key} artwork={<Cover item={heroCover} store={store} hero />}
        category={<Button className="playlist-hero-category" size="sm" variant="ghost" aria-label="返回上一级文件夹" onClick={goUp}><CollectionReturnIcon data-icon="inline-start" aria-hidden="true" />{flat ? '文件夹' : folderPath(location.directoryPath) === folderPath(location.rootPath) ? '文件夹层次结构' : folderName(parentFolder(location.directoryPath))}</Button>}
        title={folderName(location.directoryPath)}
        extraMetadata={<p className="playlist-hero-meta collection-hero-parent-meta">{folderName(parentFolder(location.directoryPath))}</p>}
        metadata={prefs['列表/顶部显示信息'] === false ? undefined : <p className="playlist-hero-meta"><icons.music aria-hidden="true" />{recursiveSongs.length}{totalClock(recursiveSongs) ? ` | ${totalClock(recursiveSongs)}` : ''}</p>}
        actions={renderHeroActions()} /> : null}
      <div ref={gridRef} data-layout-level={layout.level} data-layout-flow={layout.flow} data-layout-artwork={layout.showArtwork} style={{ ...layout.style, '--folder-columns': layout.columns } as CSSProperties}>
        {!location ? <CollectionManagementHeader chrome={managementChrome} category={category}
          trailing={visibleDirectories.length ? <span className="library-header-count">{visibleDirectories.length} 项</span> : undefined}
          sharedProjection={sharedProjection} onOverview={goUp} returnTransition={returnTransition} more={renderRootMore(true)} hideActions={currentSelection.active}
          actions={{
            shuffleLabel: '随机播放文件夹歌曲', shuffleDisabled: playlist.isOpenAudioDisabled || metadataLoading || !shuffleCandidates.length || !library.onShufflePlay,
            onShuffle: () => { void library.onShufflePlay?.(shuffleCandidates.map(({ scope, trackId }) => ({ scope, trackId }))) },
            playLabel: '播放文件夹歌曲', playDisabled: playlist.isOpenAudioDisabled || metadataLoading || !candidates.length || !library.onPlaySong,
            onPlay: () => play(), playbackLocked: playlist.isOpenAudioDisabled,
            searchLabel: '搜索文件夹和歌曲', searchOpen: showSearch,
            onSearch: globalSearch ?? (() => setSearch(previous => ({ ...previous, open: true }))),
            selectMode: currentSelection.active, selectDisabled: !visibleDirectories.length,
            onSelect: () => setSelection(previous => ({ ...previous, active: !previous.active, keys: new Set() })), selectedCount: currentSelection.keys.size,
          }} /> : null}
        {showSearch ? <motion.div className="playlist-management-search" variants={navigationMotion.chrome} initial={atomicOverview ? 'initial' : false} animate="animate" exit={atomicOverview ? 'exit' : 'animate'} transition={navigationMotion.transition}><Input ref={searchRef} type="search" aria-label="搜索文件夹和歌曲名称" placeholder="搜索文件夹和歌曲" value={currentSearch.query} onChange={event => setSearch(previous => ({ ...previous, query: event.target.value }))} onKeyDown={event => { if (event.key === 'Escape') setSearch(previous => ({ ...previous, query: '', open: false, dismissedRequest: searchRequestId })) }} /></motion.div> : null}
        {library.folderError ? <p className="folder-selection-status" role="alert">{library.folderError}</p> : null}
        {location && root?.status === 'ready' && root.directoryPaths === undefined ? <p className="folder-selection-status" role="status">当前目录由歌曲路径还原；重新选择文件夹可读取完整目录。</p> : null}
        <span className="sr-only" role="status">{announcement}</span>
        {location && !flat && root?.status !== 'ready' ? <MotionEmpty className="playlist-management-empty" variants={navigationMotion.chrome} initial={atomicOverview ? 'initial' : false} animate="animate" exit={atomicOverview ? 'exit' : 'animate'} transition={navigationMotion.transition}><EmptyHeader><EmptyTitle>{root?.status === 'error' ? '无法读取文件夹' : '正在扫描文件夹'}</EmptyTitle><EmptyDescription>{root?.error ?? '正在读取目录及其中的音频文件。'}</EmptyDescription></EmptyHeader><Button onClick={goUp} variant="outline">返回上一级</Button></MotionEmpty> : <>
          <div ref={dirSpaceRef} style={dirWindow.spaceStyle}><div ref={dirListRef} className="folder-directory-list" aria-label="文件夹列表" data-folder-flow={folderLayout.flow} data-folder-level={folderLayout.level} style={{ ...folderLayout.style, ...dirWindow.gridStyle }} onKeyDown={event => {
            if (!dirWindow.enabled || event.key !== 'Tab') return
            const row = (event.target as HTMLElement).closest<HTMLElement>('[data-folder-path]')
            if (!row) return
            const next = visibleDirectories.findIndex(item => item.path === row.dataset.folderPath) + (event.shiftKey ? -1 : 1)
            if (next < 0 || next >= visibleDirectories.length || (next >= dirWindow.first && next < dirWindow.end)) return
            event.preventDefault(); pendingDirFocus.current = visibleDirectories[next].path; scrollToDirectory(next)
          }}>
            {renderedDirectories.map((directory, index) => <motion.div key={directory.path} style={{ minWidth: 0, transformOrigin: 'left top' }} variants={navigationMotion.cover}
              initial={!location && atomicOverview ? 'initial' : false} animate="animate" exit={!location && atomicOverview ? 'exit' : 'animate'} transition={navigationMotion.transition}><FolderHierarchyCard flat={flat} directory={directory} layout={folderLayout}
              navigationKey={directoryNavigationKeys.get(directory.path)!} sharedProjection={sharedProjection} projectionKey={projectionKey} transition={returnTransition}
              coverItem={renderedFolderCovers[index]} store={store} selectMode={currentSelection.active} titleOnly={!location && folderOptions.titleOnly}
              selected={currentSelection.keys.has(`folder:${directory.path}`)} onActivate={handleEnterDirectory} onEnterSelectMode={enterSelectMode} /></motion.div>)}
          </div></div>
          {location && metadataLoading && directSongs.length ? <PlaylistMetadataLoading layout={layout} trackCount={directSongs.length} /> : visibleSongs.length ? <div ref={spaceRef} style={songWindow.spaceStyle}><div ref={songsRef} className="playlist-grid folder-songs" data-layout-level={layout.level} data-layout-flow={layout.flow} data-layout-columns={layout.columns} style={{ ...layout.style, ...songWindow.gridStyle }} onKeyDown={event => {
            if (!songWindow.enabled || event.key !== 'Tab') return
            const row = (event.target as HTMLElement).closest<HTMLElement>('[data-song-key]')
            if (!row) return
            const direction = event.shiftKey ? -1 : 1
            let next = visibleSongs.findIndex(item => item.key === row.dataset.songKey) + direction
            while (next >= 0 && next < visibleSongs.length && !currentSelection.active && (!visibleSongs[next].available || playlist.isOpenAudioDisabled)) next += direction
            if (next < 0 || next >= visibleSongs.length || (next >= songWindow.first && next < songWindow.end)) return
            const panel = panelRef.current, space = spaceRef.current
            if (!panel || !space) return
            event.preventDefault(); pendingFocus.current = visibleSongs[next].key
            panel.scrollTop += space.getBoundingClientRect().top - panel.getBoundingClientRect().top + Math.floor(next / songWindow.columns) * songWindow.stride
          }}>
            {renderedSongs.map(item => <div key={item.key} className="folder-song-slot" data-collection-key={item.key}><Song item={item} store={store} current={playlist.currentTrackId === item.trackId} canActivate={!playlist.isOpenAudioDisabled} artworkVisible={layout.showArtwork} showExtendedMetadata={layout.flow !== 'tile'} selectMode={currentSelection.active} selected={currentSelection.keys.has(item.key)} onSelect={toggleSelect} onPlay={handlePlaySong} onEnterSelectMode={enterSelectMode} /></div>)}
          </div></div> : null}
          {!visibleDirectories.length && !visibleSongs.length && !(metadataLoading && directSongs.length) ? <MotionEmpty className="playlist-management-empty" variants={navigationMotion.chrome} initial={atomicOverview ? 'initial' : false} animate="animate" exit={atomicOverview ? 'exit' : 'animate'} transition={navigationMotion.transition}><EmptyHeader><EmptyTitle>{query ? '没有匹配的文件夹或歌曲' : !location && (library.isImportPending || library.isFolderRestorePending) ? '正在扫描文件夹' : location ? '文件夹为空' : '尚未选择文件夹'}</EmptyTitle><EmptyDescription>{query ? '尝试其他名称，或清空搜索。' : location ? flat ? '此目录没有直接包含的歌曲。' : '此目录没有子文件夹或可识别的音频文件。' : flat ? '选择存储后，这里会列出所有直接含有歌曲的文件夹。' : '选择音乐文件夹后，在这里逐层浏览；所有歌曲会汇总其中及子目录内的音频。'}</EmptyDescription></EmptyHeader>{!location ? <Button disabled={library.isImportPending || library.isFolderRestorePending} onClick={library.onSelectFolders}>选择文件夹</Button> : null}</MotionEmpty> : null}
        </>}
      </div>
    </motion.section>
    {flat && !location && present && folderOptions.sort === 'name' && !folderOptions.reverse ? <CollectionQuickIndex panelRef={panelRef} names={directoryIndexNames} label="文件夹" itemSelector=".folder-row[data-folder-path]" onJump={dirWindow.enabled ? (key, index) => { if (key === 'top') { if (panelRef.current) panelRef.current.scrollTop = 0 } else if (index !== undefined) scrollToDirectory(index) } : undefined} /> : null}
    {!location && present ? <LibraryListOptionsDialog categoryLabel={category.label} open={listOptionsOpen} onOpenChange={setListOptionsOpen}
      finalFocus={optionsTrigger} onOpenSettings={() => {
        setListOptionsOpen(false)
        onOpenLibrarySettings?.(optionsTrigger.current)
      }} sort={flat ? {
        options: FLAT_FOLDER_SORT_OPTIONS, value: folderOptions.sort, onChange: sort => updateFolderOptions({ sort }),
        descending: folderOptions.reverse, onDescendingChange: reverse => updateFolderOptions({ reverse }),
      } : undefined} titleOnly={{ checked: folderOptions.titleOnly, onChange: titleOnly => updateFolderOptions({ titleOnly }), disabled: !folderLayout.showParent }}
      layoutLevel={layout.level} onLayoutChange={level => selectLevel(level, { animate: true })} /> : null}
    {renderHeroActions(true)}
  </>
}
