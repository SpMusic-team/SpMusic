import { STREAMS_SCOPE } from '../model/streams'
import { normalizeAudioSourcePath } from '../model/playlistTrackSummary'
import { fillRange, playlistActions } from '../model/selectionActions'
import { ChosenArt } from './ArtworkPicker'
import { memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type FocusEvent, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from 'react'
import { motion } from 'motion/react'
import { Search48Regular } from '@fluentui/react-icons'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Separator } from '@/components/ui/separator'
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { useAppearanceMotion, useSystemIcons } from '@/features/appearance/hooks/useAppearance'
import { useAllSongsCoverPresentation, useCollectionCoverPresentation, useAllSongsWindow, type AllSongsCoverStore, type AllSongsCoverItem } from '../hooks/useAllSongsWindow'
import { reportCoverPresentation } from '../model/playlistCoverReadiness'
import { useCollectionLayout } from '../hooks/useCollectionLayout'
import { useAllSongsRenderWindow } from '../hooks/useAllSongsRenderWindow'
import { useAlbumRenderWindow } from '../hooks/useAlbumRenderWindow'
import { useIdlePlaylistCollection } from '../hooks/usePlaylistMemoryTarget'
import { LibraryDockContext, useLibraryDockBinding } from '../hooks/useLibraryDockBinding'
import { useCollectionHeroVisibility } from '../hooks/useCollectionHeroMotion'
import { usePlaylistControllerMotion } from '../hooks/usePlaylistControllerMotion'
import { PLAYLIST_SONG_LAYOUTS, type PlaylistSongLayoutDescriptor } from '../model/playlistSongLayouts'
import { FOLDER_CARD_LAYOUTS } from '../model/folderCardLayouts'
import { searchLibrary, SEARCH_CATEGORIES, uniqueSearchSongs, type SearchCategory, type SearchCollection, type SearchSection } from '../model/librarySearch'
import { useLibraryPreferences } from '../hooks/useLibraryPreferences'
import { categoryOptions } from '../model/libraryPreferences'
import { persistSearchCategories, readSearchCategories } from '../model/searchFilterStorage'
import { persistSearchHistory, readSearchHistory, recordSearchHistoryEntry, removeSearchHistoryEntry } from '../model/searchHistoryStorage'
import { persistSearchQuery, readSearchQuery } from '../model/searchQueryStorage'
import { advanceSearchNavHold, createSearchNavHoldState, stepSearchNavTarget, type SearchNavDirection, type SearchNavHoldState } from '../model/searchKeyboardNavigation'
import type { AllSongsItem, PlayerUiViewModel } from '../model/playerUiViewModel'
import { PlaylistCard } from './PlaylistCard'
import { PlaylistActionButtons } from './PlaylistActionButtons'
import type { PlaylistControllerMode } from '../model/playlistControllerMode'
import { formatDurationClock } from '../model/playlistDuration'
import albumIcon from '@/assets/playlist-library/4c15f.svg'
import musicIcon from '@/assets/playlist-library/de6be.svg'
import yearMoreIcon from '@/assets/year-library/1e93b.svg'

const EMPTY_SEARCH_COVERS: readonly AllSongsCoverItem[] = []
const LAYOUTS = PLAYLIST_SONG_LAYOUTS.filter(layout => layout.flow !== 'tile')
const defaultLevel = () => 1
const SELECTORS = { item: '[data-search-key]', cover: '.folder-cover, .playlist-card-cover', copy: '.folder-copy, .playlist-card-copy', getId: (element: HTMLElement) => element.dataset.searchKey }
const ALL_CATEGORIES = SEARCH_CATEGORIES.map(([id]) => id)

function collectionCover(item: SearchCollection, category: string): AllSongsCoverItem {
  return { kind: 'track-candidates', key: JSON.stringify(['search', category, item.key]), candidates: item.songs, available: item.songs.some(song => song.available), fairCandidateSearch: true }
}

const searchCollectionClockCache = new WeakMap<readonly AllSongsItem[], string | null>()

function collectionClock(songs: readonly AllSongsItem[]) {
  const cached = searchCollectionClockCache.get(songs)
  if (cached !== undefined) return cached
  let result: string | null
  if (songs.some(song => song.available && !song.track.durationSeconds)) {
    result = null
  } else {
    const seconds = songs.reduce((sum, song) => sum + (song.available ? song.track.durationSeconds ?? 0 : 0), 0)
    result = formatDurationClock(seconds)
  }
  searchCollectionClockCache.set(songs, result)
  return result
}

const SearchSong = memo(function SearchSong({ song, store, current, canActivate, selected, selectMode, artwork, onSelect, onPlay }: { song: AllSongsItem; store: AllSongsCoverStore; current: boolean; canActivate: boolean; selected: boolean; selectMode: boolean; artwork: boolean; onSelect: (key: string) => void; onPlay: (key: string) => void }) {
  const cover = useAllSongsCoverPresentation(store, song.key, song.trackId, song.sourcePath)
  const [failed, setFailed] = useState<string>()
  const coverUrl = cover?.src
  const handleCoverFailed = useCallback(() => setFailed(coverUrl), [coverUrl])
  return <div data-search-key={`songs:${song.key}`} data-song-key={song.key}>
    <PlaylistCard track={song.track} songKey={song.key} coverUrl={coverUrl} coverPresentation={cover} current={current}
      unavailable={!song.available} canSelectUnavailable canActivate={canActivate}
      selectMode={selectMode} selected={selected} artworkVisible={artwork} showExtendedMetadata
      contentVisible contentRepresentative={false} contentShape={15} coverFailed={Boolean(coverUrl && failed === coverUrl)} onCoverFailed={handleCoverFailed}
      onActivate={onPlay} onToggleSelect={onSelect} />
  </div>
})

const SearchCollectionRow = memo(function SearchCollectionRow({ item, coverItem, category, level, store, selected, selectMode, onActivate }: { item: SearchCollection; coverItem: AllSongsCoverItem; category: string; level: number; store: AllSongsCoverStore; selected: boolean; selectMode: boolean; onActivate: (item: SearchCollection) => void }) {
  const cover = useCollectionCoverPresentation(store, coverItem)
  const layout = FOLDER_CARD_LAYOUTS[level]
  const clock = collectionClock(item.songs)
  return <Button variant="ghost" className="folder-row search-collection-row" data-search-key={`${category}:${item.key}`} data-cover-key={coverItem.key}
    data-folder-variant={layout.variant} data-folder-size={layout.size} style={layout.style} aria-label={`${selectMode ? '选择' : '打开'}${SEARCH_CATEGORIES.find(([id]) => id === category)?.[1]} ${item.name}`}
    aria-pressed={selectMode ? selected : undefined} onClick={() => onActivate(item)}>
    {layout.coverWidth ? <span className="folder-cover"><ChosenArt artistName={['artist','album-artist','composer'].includes(category) ? item.name : undefined} track={['album','artist','album-artist','composer'].includes(category) ? item.songs.find(song => song.available)?.track : undefined} artKey={category === 'playlists' ? 'playlist:' + item.scope : category + ':' + item.key}>{cover ? <img className="folder-cover-image" src={cover.src} alt=""
      onLoad={event => reportCoverPresentation(cover.token, event.currentTarget, 'loaded')}
      onError={event => reportCoverPresentation(cover.token, event.currentTarget, 'failed')} /> : <img className="search-cover-placeholder" src={albumIcon} alt="" />}</ChosenArt></span> : null}
    <span className="folder-copy"><span className="folder-name">{item.name}</span>{item.subtitle && layout.showParent ? <span className="folder-parent-name">{item.subtitle}</span> : null}
      <span className="folder-meta"><span className="folder-music-icon" style={{ maskImage: `url("${musicIcon}")` }} aria-hidden="true" /><span>{item.songs.length}{clock ? ` | ${clock}` : ''}</span></span>
    </span>
  </Button>
})

type SearchSectionItemKind = 'collection' | 'song'
type SearchSectionLocator = (kind: SearchSectionItemKind, indexInSection: number) => { top: number; height: number } | null
type SearchNavItem =
  | { key: string; kind: 'collection'; sectionCategory: SearchCategory; indexInSection: number; collection: SearchCollection }
  | { key: string; kind: 'song'; sectionCategory: SearchCategory; indexInSection: number; song: AllSongsItem; sectionSongs: readonly AllSongsItem[] }
  | { key: string; kind: 'history'; indexInSection: number; entry: string }

function resolveNavKeyFromElement(element: Element | null): string | null {
  if (!(element instanceof HTMLElement)) return null
  if (element.matches('button.search-history-query[data-search-nav-key]')) return element.dataset.searchNavKey ?? null
  if (element.matches('button.search-collection-row[data-search-key]')) return element.dataset.searchKey ?? null
  if (element.matches('button.playlist-card')) return element.closest<HTMLElement>('[data-search-key]')?.dataset.searchKey ?? null
  return null
}

function findNavHost(panel: HTMLElement, item: SearchNavItem): HTMLElement | null {
  const escaped = CSS.escape(item.key)
  if (item.kind === 'history') return panel.querySelector<HTMLElement>(`button[data-search-nav-key="${escaped}"]`)
  return panel.querySelector<HTMLElement>(`[data-search-key="${escaped}"]`)
}

function syncFocusHoldMark(panel: HTMLElement, key: string | null) {
  for (const node of panel.querySelectorAll<HTMLElement>('[data-search-focus-hold="true"]')) {
    if (!key || (node.dataset.searchKey !== key && node.dataset.searchNavKey !== key)) {
      node.removeAttribute('data-search-focus-hold')
    }
  }
  if (!key) return
  const escaped = CSS.escape(key)
  const target = panel.querySelector<HTMLElement>(`[data-search-key="${escaped}"], button[data-search-nav-key="${escaped}"]`)
  if (target) target.setAttribute('data-search-focus-hold', 'true')
}

function findNavButton(panel: HTMLElement, item: SearchNavItem): HTMLButtonElement | null {
  const escaped = CSS.escape(item.key)
  if (item.kind === 'song') return panel.querySelector<HTMLButtonElement>(`[data-search-key="${escaped}"] > button.playlist-card:not(:disabled)`)
  if (item.kind === 'collection') return panel.querySelector<HTMLButtonElement>(`button[data-search-key="${escaped}"]:not(:disabled)`)
  return panel.querySelector<HTMLButtonElement>(`button[data-search-nav-key="${escaped}"]:not(:disabled)`)
}

function getSafeViewportBounds(panel: HTMLElement) {
  const panelRect = panel.getBoundingClientRect()
  let dockTop = panelRect.bottom
  for (const selector of [
    '.playlist-playback-dock:not([data-dock-superseded])',
    '.playlist-controller-actions[aria-label="搜索结果操作"][data-actions-visible="true"]',
  ]) {
    for (const node of document.querySelectorAll<HTMLElement>(selector)) {
      const rect = node.getBoundingClientRect()
      if (rect.height > 0 && rect.width > 0 && rect.top > panelRect.top + 80) dockTop = Math.min(dockTop, rect.top)
    }
  }
  const safeTop = panelRect.top + 12
  const safeBottom = Math.max(safeTop + 40, Math.min(panelRect.bottom - 12, dockTop - 12))
  return { panelRect, safeTop, safeBottom }
}

function ensureElementInSafeViewport(panel: HTMLElement, element: HTMLElement) {
  const { safeTop, safeBottom } = getSafeViewportBounds(panel)
  const rect = element.getBoundingClientRect()
  if (rect.top < safeTop) {
    panel.scrollTop = Math.max(0, panel.scrollTop - (safeTop - rect.top))
  } else if (rect.bottom > safeBottom) {
    const delta = rect.bottom - safeBottom
    const maxDelta = Math.max(0, rect.top - safeTop)
    const maxScroll = Math.max(0, panel.scrollHeight - panel.clientHeight)
    panel.scrollTop = Math.min(maxScroll, panel.scrollTop + Math.min(delta, maxDelta))
  }
}

function SearchResultsSection({ section, panelRef, layout, store, viewModel, selected, selectMode, onSelect, onNavigate, onPlay, onWindowReady, onRegisterLocator }: {
  section: SearchSection; panelRef: RefObject<HTMLElement | null>; layout: PlaylistSongLayoutDescriptor; store: AllSongsCoverStore;
  viewModel: PlayerUiViewModel; selected: ReadonlySet<string>; selectMode: boolean; onSelect: (key: string) => void;
  onNavigate: (category: SearchCategory, item: SearchCollection) => void; onPlay: (songs: readonly AllSongsItem[], song: AllSongsItem) => void;
  onWindowReady?: (category: SearchCategory, level: number) => void;
  onRegisterLocator?: (category: SearchCategory, locator: SearchSectionLocator | null) => void;
}) {
  const coverRootRef = useRef<HTMLDivElement>(null)
  const collectionsRef = useRef<HTMLDivElement>(null)
  const collectionSpaceRef = useRef<HTMLDivElement>(null)
  const songsRef = useRef<HTMLDivElement>(null)
  const songSpaceRef = useRef<HTMLDivElement>(null)
  const collectionWindow = useAlbumRenderWindow(section.collections.length, layout.level, panelRef, collectionsRef, collectionSpaceRef, { threshold: 24 })
  const songWindow = useAllSongsRenderWindow(section.songs.length, layout, panelRef, songsRef, songSpaceRef, false)
  const windowReady = collectionWindow.measured && songWindow.measured
  useLayoutEffect(() => {
    if (windowReady) onWindowReady?.(section.category, layout.level)
  }, [windowReady, onWindowReady, section.category, layout.level])
  const collectionStride = collectionWindow.stride
  const collectionColumns = collectionWindow.columns
  const songStride = songWindow.stride
  const songColumns = songWindow.columns
  useLayoutEffect(() => {
    if (!onRegisterLocator) return
    const locator: SearchSectionLocator = (kind, indexInSection) => {
      const panel = panelRef.current
      const space = kind === 'collection' ? collectionSpaceRef.current : songSpaceRef.current
      const stride = kind === 'collection' ? collectionStride : songStride
      const columns = kind === 'collection' ? collectionColumns : songColumns
      if (!panel || !space || stride <= 0) return null
      const row = Math.floor(indexInSection / Math.max(1, columns))
      const spaceTop = panel.scrollTop + (space.getBoundingClientRect().top - panel.getBoundingClientRect().top)
      return { top: spaceTop + row * stride, height: stride }
    }
    onRegisterLocator(section.category, locator)
    return () => onRegisterLocator(section.category, null)
  }, [onRegisterLocator, section.category, panelRef, collectionStride, collectionColumns, songStride, songColumns])
  const collections = useMemo(() => section.collections.slice(collectionWindow.first, collectionWindow.end), [section.collections, collectionWindow.first, collectionWindow.end])
  const songs = useMemo(() => section.songs.slice(songWindow.first, songWindow.end), [section.songs, songWindow.first, songWindow.end])
  const collectionCoverMap = useMemo(() => new Map(section.collections.map(item => [item.key, collectionCover(item, section.category)])), [section.collections, section.category])
  const covers = useMemo<AllSongsCoverItem[]>(() => [...section.songs, ...collectionCoverMap.values()], [section.songs, collectionCoverMap])
  const renderedCovers = useMemo<AllSongsCoverItem[]>(() => [...songs, ...collections.map(item => collectionCoverMap.get(item.key)!)], [songs, collections, collectionCoverMap])
  const songsByKey = useMemo(() => new Map(section.songs.map(song => [song.key, song])), [section.songs])
  const callbacksRef = useRef({ onSelect, onNavigate, onPlay, songs: section.songs, category: section.category, selectMode, songsByKey })
  useLayoutEffect(() => {
    callbacksRef.current = { onSelect, onNavigate, onPlay, songs: section.songs, category: section.category, selectMode, songsByKey }
  })
  const handleSongSelect = useCallback((key: string) => { callbacksRef.current.onSelect(`songs:${key}`) }, [])
  const handleSongPlay = useCallback((key: string) => {
    const song = callbacksRef.current.songsByKey.get(key)
    if (song) callbacksRef.current.onPlay(callbacksRef.current.songs, song)
  }, [])
  const handleCollectionActivate = useCallback((item: SearchCollection) => {
    const { selectMode: selecting, category, onSelect: select, onNavigate: navigate } = callbacksRef.current
    if (selecting) select(`${category}:${item.key}`)
    else navigate(category, item)
  }, [])
  // Each virtual section owns its mounted cover observers. Newly mounted rows
  // become owners on the same render, without rebuilding a whole-library cache.
  useAllSongsWindow(covers, panelRef, coverRootRef, Boolean(viewModel.search?.isOpen), false, store, 0, layout.showArtwork ? renderedCovers : EMPTY_SEARCH_COVERS)
  return <section data-search-category={section.category} aria-label={`${section.label}搜索结果`}>
    <div className="search-section-heading"><h2>{section.label}</h2><Separator /></div>
    <div ref={coverRootRef}>
      {section.collections.length ? <div ref={collectionSpaceRef} style={collectionWindow.spaceStyle} data-search-window={collectionWindow.enabled ? 'bounded' : undefined}>
        <div ref={collectionsRef} className="search-collections" data-layout-level={layout.level} data-folder-flow={layout.flow} style={collectionWindow.gridStyle}>
          {collections.map(item => <SearchCollectionRow key={item.key} item={item} coverItem={collectionCoverMap.get(item.key)!} category={section.category} level={layout.level} store={store} selected={selected.has(`${section.category}:${item.key}`)} selectMode={selectMode} onActivate={handleCollectionActivate} />)}
        </div>
      </div> : null}
      {section.songs.length ? <div ref={songSpaceRef} style={songWindow.spaceStyle} data-search-window={songWindow.enabled ? 'bounded' : undefined}>
        <div ref={songsRef} className="playlist-grid search-songs" data-layout-level={layout.level} data-layout-flow={layout.flow} style={{ ...layout.style, ...songWindow.gridStyle }}>
          {songs.map(song => <SearchSong key={song.key} song={song} store={store} current={viewModel.playlist.currentTrackId === song.trackId} canActivate={!viewModel.playlist.isOpenAudioDisabled} selectMode={selectMode} selected={selected.has(`songs:${song.key}`)} artwork={layout.showArtwork} onSelect={handleSongSelect} onPlay={handleSongPlay} />)}
        </div>
      </div> : null}
    </div>
  </section>
}

export function SearchPanel({ viewModel, store, controllerMode = 'movable' }: { viewModel: PlayerUiViewModel; store: AllSongsCoverStore; controllerMode?: PlaylistControllerMode }) {
  const search = viewModel.search!
  const sourceLibrary = viewModel.playlist.library
  const library = useMemo(() => sourceLibrary ? { ...sourceLibrary, allSongs: search.allSongs ?? sourceLibrary.allSongs,
    allSongsMetadataStatus: search.metadataStatus ?? sourceLibrary.allSongsMetadataStatus } : undefined,
  [sourceLibrary, search.allSongs, search.metadataStatus])
  const icons = useSystemIcons()
  const appearanceMotion = useAppearanceMotion()
  const dock = useContext(LibraryDockContext)
  const panelRef = useRef<HTMLElement>(null)
  useIdlePlaylistCollection(panelRef, Boolean(search.isOpen))
  const gridRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const searchBoxRef = useRef<HTMLDivElement>(null)
  const toolbarRef = useRef<HTMLDivElement>(null)
  const controllerActionsRef = useRef<HTMLDivElement>(null)
  const fallbackDockRef = useRef<HTMLElement>(null)
  const [headerOffscreen, setHeaderOffscreen] = useState(false)
  const [toolbarPassed, setToolbarPassed] = useState(false)
  const [query, setQuery] = useState<string>(() => readSearchQuery())
  const updateQuery = useCallback((next: string) => {
    // Only explicit user edits write storage so mounting never clobbers persisted input.
    setQuery(next)
    persistSearchQuery(next)
  }, [])
  const [appliedQuery, setAppliedQuery] = useState<typeof search.queryRequest>()
  if (appliedQuery !== search.queryRequest) {
    setAppliedQuery(search.queryRequest)
    if (search.queryRequest) {
      setQuery(search.queryRequest.text)
    }
  }
  const [history, setHistory] = useState<readonly string[]>(() => readSearchHistory())
  const settings = useLibraryPreferences()
  const filters = useMemo(() => {
    const options = settings['搜索/搜索分类'] && categoryOptions(true)
    return options ? SEARCH_CATEGORIES.filter(([,name]) => !options.hidden.includes(name))
      .sort((a,b) => options.order.indexOf(a[1])-options.order.indexOf(b[1])) : SEARCH_CATEGORIES
  }, [settings])
  const [categories, setCategories] = useState<readonly SearchCategory[]>(() => readSearchCategories(ALL_CATEGORIES))
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [selectMode, setSelectMode] = useState(false)
  const [expanded, setExpanded] = useState<{ category: SearchCategory; item: SearchCollection } | null>(null)
  const historyTimerRef = useRef<number | null>(null)
  const queryRef = useRef(query)
  const wasOpenRef = useRef(search.isOpen)
  useLayoutEffect(() => {
    queryRef.current = query
  }, [query])
  const trimmedQuery = query.trim()
  const hasQuery = trimmedQuery.length > 0
  const layoutState = useCollectionLayout({ panelRef, gridRef, layouts: LAYOUTS, storageKey: 'spmusic.search.layout-level.v1', defaultLevel, selectors: SELECTORS, gestureArea: 'panel', wheelGestureArea: 'panel', deferTransition: true, announce: layout => layout.label })
  const layout = layoutState.layout
  const flushSearchTransition = layoutState.flushTransition
  useLayoutEffect(() => {
    const panel = panelRef.current
    if (!search.isOpen || !panel) return
    const syncMarker = () => {
      const range = panel.scrollHeight - panel.clientHeight
      const progress = range > 0 ? panel.scrollTop / range : 0
      panel.style.setProperty('--more-scroll-progress', `${Number.isFinite(progress) ? Math.min(1, Math.max(0, progress)) : 0}`)
    }
    syncMarker()
    panel.addEventListener('scroll', syncMarker, { passive: true })
    const observer = new ResizeObserver(syncMarker)
    for (const node of [panel, gridRef.current, toolbarRef.current, searchBoxRef.current]) if (node) observer.observe(node)
    return () => { panel.removeEventListener('scroll', syncMarker); observer.disconnect() }
  }, [search.isOpen])
  const controllerActive = search.isOpen && dock?.activeRouteKey === 'search'
  const controllerMotion = usePlaylistControllerMotion(panelRef, dock?.dockRef ?? fallbackDockRef,
    controllerMode, selectMode || viewModel.timeline.interaction === 'seeking' || viewModel.timeline.interaction === 'previewing',
    `${layout.level}:${query}:${history.length}:${categories.join(',')}:${expanded?.item.key ?? ''}:${selectMode}`, toolbarPassed,
    appearanceMotion.layoutTransition, controllerActive)
  useCollectionHeroVisibility({ panelRef, artworkRef: searchBoxRef, actionsRef: toolbarRef, compactActionsRef: controllerActionsRef,
    visibilityKey: `${layout.level}:${query}:${history.length}:${categories.join(',')}:${selectMode}`, routeKey: 'search', present: search.isOpen,
    heroOffscreen: headerOffscreen, onHeroOffscreen: setHeaderOffscreen, onActionsPassed: setToolbarPassed })
  const rebaseController = controllerMotion.rebase
  useLayoutEffect(() => { if (controllerActive && selectMode) rebaseController({ reveal: true }) }, [controllerActive, selectMode, rebaseController])
  const cancelHistoryTimer = useCallback(() => {
    if (historyTimerRef.current !== null) {
      window.clearTimeout(historyTimerRef.current)
      historyTimerRef.current = null
    }
  }, [])
  const commitHistory = useCallback((rawQuery: string) => {
    cancelHistoryTimer()
    if (!rawQuery.trim()) return
    setHistory(previous => {
      const next = recordSearchHistoryEntry(previous, rawQuery)
      if (next.length === previous.length && next.every((item, index) => item === previous[index])) return previous
      persistSearchHistory(next)
      return next
    })
  }, [cancelHistoryTimer])
  const removeHistory = useCallback((entry: string) => {
    setHistory(previous => {
      const next = removeSearchHistoryEntry(previous, entry)
      persistSearchHistory(next)
      return next
    })
  }, [])
  const clearHistory = useCallback(() => {
    cancelHistoryTimer()
    setHistory([])
    persistSearchHistory([])
  }, [cancelHistoryTimer])
  const selectHistory = useCallback((entry: string) => {
    commitHistory(entry)
    updateQuery(entry)
    setExpanded(null)
    setSelected(new Set())
    setSelectMode(false)
    inputRef.current?.focus()
  }, [commitHistory, updateQuery])
  useEffect(() => {
    if (!search.isOpen || !hasQuery) {
      cancelHistoryTimer()
      return
    }
    historyTimerRef.current = window.setTimeout(() => {
      historyTimerRef.current = null
      commitHistory(query)
    }, 1000)
    return cancelHistoryTimer
  }, [search.isOpen, hasQuery, query, cancelHistoryTimer, commitHistory])
  useEffect(() => {
    const wasOpen = wasOpenRef.current
    wasOpenRef.current = search.isOpen
    if (wasOpen && !search.isOpen && queryRef.current.trim()) commitHistory(queryRef.current)
  }, [search.isOpen, commitHistory])
  const { allSongs, streamSongs, items } = library ?? {}
  const titleOnly = !!settings['搜索/搜索音轨标题']
  const sections = useMemo(() => hasQuery ? searchLibrary({ allSongs, streamSongs, items: items ?? [] }, query, categories, titleOnly)
    .filter(section => filters.some(([id]) => id === section.category))
    .sort((a,b) => filters.findIndex(([id]) => id===a.category)-filters.findIndex(([id]) => id===b.category))
    : [], [hasQuery, allSongs, streamSongs, items, query, categories, filters, titleOnly])
  const displaySections = useMemo(() => {
    const item = expanded ? sections.find(section => section.category === expanded.category)?.collections.find(item => item.key === expanded.item.key) : undefined
    return expanded && item ? [{ category: expanded.category, label: item.name, collections: [], songs: item.songs }] : sections
  }, [expanded, sections])
  const queueSongs = useMemo(() => {
    const hits = displaySections.flatMap(section => section.songs)
    return uniqueSearchSongs(hits.length && settings['搜索/仅播放曲目'] !== false ? hits
      : displaySections.flatMap(section => [...section.songs, ...section.collections.flatMap(item => item.songs)]))
  }, [displaySections, settings])
  const visibleKeys = useMemo(
    () => displaySections.flatMap(section => [...section.songs.map(song => `songs:${song.key}`), ...section.collections.map(item => `${section.category}:${item.key}`)]),
    [displaySections],
  )
  const selectedSongs = useMemo(
    () => selected.size === 0 ? [] : uniqueSearchSongs(displaySections.flatMap(section => [...section.songs.filter(song => selected.has(`songs:${song.key}`)), ...section.collections.filter(item => selected.has(`${section.category}:${item.key}`)).flatMap(item => item.songs)])),
    [selected, displaySections],
  )
  const folderSongKeys = useMemo(() => new Set(sourceLibrary?.allSongs?.map(song => song.key)), [sourceLibrary?.allSongs])
  const streamsOnly = selectedSongs.length > 0 && selectedSongs.every(song => song.scope === STREAMS_SCOPE)
  const paths = () => selectedSongs.map(song => normalizeAudioSourcePath(song.sourcePath))
  const canCreatePlaylist = Boolean(library?.onCreatePlaylist) && selectedSongs.length > 0 && selectedSongs.every(song => folderSongKeys.has(song.key))
  const playSongs = (songs: readonly AllSongsItem[], target?: AllSongsItem) => {
    commitHistory(queryRef.current)
    const available = songs.filter(song => song.available)
    const first = target ?? available[0]
    if (first?.available) search.onPlaySong?.(first.scope, first.trackId, available.map(({ scope, trackId }) => ({ scope, trackId })))
  }
  const focusSearchInput = useCallback((selectAll = false) => {
    const input = inputRef.current
    if (!input) return
    input.focus()
    if (selectAll && input.value.length > 0) input.select()
  }, [])
  useLayoutEffect(() => { if (search.isOpen) focusSearchInput(true) }, [focusSearchInput, search.isOpen])
  useLibraryDockBinding('search', { searchOpen: true, onSearchToggle: () => search.onOpenChange(false),
    controllerOffsetY: controllerMotion.offsetY, controllerHidden: controllerMotion.hidden, selection: {
    active: selectMode, count: selected.size, total: visibleKeys.length, allSelected: visibleKeys.length > 0 && visibleKeys.every(key => selected.has(key)), canSelectAll: visibleKeys.length > 0,
    shareTargets: selectedSongs.length && selectedSongs.every(song => song.available)
      ? () => selectedSongs.map(song => ({ id: song.trackId, title: song.track.title, path: song.sourcePath })) : undefined,
    infoTrack: selected.size === 1 && selectedSongs[0]?.available && selected.has('songs:' + selectedSongs[0].key)
      ? { ...selectedSongs[0].track, path: selectedSongs[0].sourcePath } : undefined,
    scope: null,
    ...playlistActions(library, paths),
    canDelete: streamsOnly ? Boolean(library?.onDeleteStreams) : Boolean(library?.onDeleteSongs && selectedSongs.length && selectedSongs.every(song => folderSongKeys.has(song.key))),
    onPrepareDelete: () => streamsOnly ? { scope: STREAMS_SCOPE, songKeys: selectedSongs.map(song => song.trackId), canRemoveFromList: true, canDeleteFiles: false } : { scope: null, songKeys: paths(), canRemoveFromList: false },
    onDelete: streamsOnly ? library?.onDeleteStreams : library?.onDeleteSongs,
    onRange: () => setSelected(fillRange(visibleKeys, selected)),
    onAddToQueue: placement => library?.onAddToQueue?.({ scope: null, songKeys: paths() }, placement) ?? false,
    canPlay: selectedSongs.some(song => song.available) && !viewModel.playlist.isOpenAudioDisabled, canCreatePlaylist,
    onSelectAll: () => setSelected(visibleKeys.every(key => selected.has(key)) ? new Set() : new Set(visibleKeys)), onClear: () => setSelected(new Set()), onExit: () => { setSelectMode(false); setSelected(new Set()) },
    onPlay: () => playSongs(selectedSongs), onCreatePlaylist: () => { if (canCreatePlaylist) library?.onCreatePlaylist?.('搜索结果', selectedSongs.map(song => song.key)) },
  } })
  const toggleSelected = useCallback((key: string) => {
    commitHistory(queryRef.current)
    setSelected(previous => { const next = new Set(previous); if (next.has(key)) next.delete(key); else next.add(key); return next })
  }, [commitHistory])
  const navigate = (category: SearchCategory, item: SearchCollection) => {
    commitHistory(queryRef.current)
    // Existing library detail routes consume the registered folder projection.
    // Imported/session-only members stay in search so opening a collection can
    // never navigate to an empty or incomplete folder-only detail page.
    const needsSearchDetail = category !== 'playlists' && item.songs.some(song => !folderSongKeys.has(song.key))
    if (category === 'genre' || category === 'year' || needsSearchDetail) { setExpanded({ category, item }); return }
    search.onOpenChange(false)
    if (category === 'playlists' && item.scope) { library?.onSelect(item.scope); return }
    library?.onSelectCategory?.(category)
    if (category === 'album') library?.onAlbumLocationChange?.(item.key)
    if (category === 'artist') library?.onArtistLocationChange?.({ artistKey: item.key, view: 'albums' })
    if (category === 'album-artist') library?.onAlbumArtistLocationChange?.({ artistKey: item.key, view: 'albums' })
    if (category === 'composer') library?.onComposerLocationChange?.({ artistKey: item.key, view: 'albums' })
    if (category === 'folder' && item.path) library?.onFlatFolderLocationChange?.({ rootPath: item.path, directoryPath: item.path })
  }
  const loading = library?.allSongsMetadataStatus === 'loading'
  const nonempty = useMemo(() => loading ? [] : displaySections.filter(section => section.songs.length || section.collections.length), [loading, displaySections])
  const readySectionsRef = useRef(new Map<SearchCategory, number>())
  const nonemptyRef = useRef(nonempty)
  const layoutLevelRef = useRef(layout.level)
  const sectionLocatorsRef = useRef(new Map<SearchCategory, SearchSectionLocator>())
  const activeNavKeyRef = useRef<string | null>(null)
  const holdStateRef = useRef<SearchNavHoldState>(null)
  const holdRafRef = useRef<number | null>(null)
  const isPlaybackLockedRef = useRef(Boolean(viewModel.playlist.isOpenAudioDisabled))
  const selectModeRef = useRef(selectMode)
  useLayoutEffect(() => {
    isPlaybackLockedRef.current = Boolean(viewModel.playlist.isOpenAudioDisabled)
    selectModeRef.current = selectMode
  }, [viewModel.playlist.isOpenAudioDisabled, selectMode])
  const pendingFocusRef = useRef<{ item: SearchNavItem; direction: SearchNavDirection; rafId: number | null } | null>(null)
  const cancelPendingFocus = useCallback(() => {
    const pending = pendingFocusRef.current
    if (pending?.rafId != null) window.cancelAnimationFrame(pending.rafId)
    pendingFocusRef.current = null
  }, [])
  const stopHoldLoop = useCallback(() => {
    if (holdRafRef.current !== null) {
      window.cancelAnimationFrame(holdRafRef.current)
      holdRafRef.current = null
    }
    holdStateRef.current = null
  }, [])
  useEffect(() => () => {
    cancelPendingFocus()
    stopHoldLoop()
  }, [cancelPendingFocus, stopHoldLoop])
  useEffect(() => {
    activeNavKeyRef.current = null
    stopHoldLoop()
    cancelPendingFocus()
    if (panelRef.current) syncFocusHoldMark(panelRef.current, null)
  }, [search.isOpen, query, categories, expanded, cancelPendingFocus, stopHoldLoop])
  useEffect(() => {
    if (!search.isOpen) return
    const handleKeyUp = (event: KeyboardEvent) => {
      if (event.key === 'ArrowUp' && holdStateRef.current?.direction === 'up') stopHoldLoop()
      else if (event.key === 'ArrowDown' && holdStateRef.current?.direction === 'down') stopHoldLoop()
    }
    const handleVisibilityChange = () => {
      if (document.hidden) stopHoldLoop()
    }
    window.addEventListener('keyup', handleKeyUp)
    window.addEventListener('blur', stopHoldLoop)
    window.addEventListener('pointerdown', stopHoldLoop)
    document.addEventListener('visibilitychange', handleVisibilityChange)
    return () => {
      window.removeEventListener('keyup', handleKeyUp)
      window.removeEventListener('blur', stopHoldLoop)
      window.removeEventListener('pointerdown', stopHoldLoop)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
  }, [search.isOpen, stopHoldLoop])
  const handleRegisterLocator = useCallback((category: SearchCategory, locator: SearchSectionLocator | null) => {
    if (locator) sectionLocatorsRef.current.set(category, locator)
    else sectionLocatorsRef.current.delete(category)
  }, [])
  const navItems = useMemo<readonly SearchNavItem[]>(() => {
    if (!hasQuery) {
      return history.map((entry, indexInSection) => ({ key: `history:${entry}`, kind: 'history', indexInSection, entry }))
    }
    if (loading) return []
    const items: SearchNavItem[] = []
    for (const section of nonempty) {
      section.collections.forEach((collection, indexInSection) => {
        items.push({ key: `${section.category}:${collection.key}`, kind: 'collection', sectionCategory: section.category, indexInSection, collection })
      })
      section.songs.forEach((song, indexInSection) => {
        // Keep songs navigable even while audio loading briefly locks activation.
        const unavailable = !song.available && !selectMode
        if (!unavailable) {
          items.push({ key: `songs:${song.key}`, kind: 'song', sectionCategory: section.category, indexInSection, song, sectionSongs: section.songs })
        }
      })
    }
    return items
  }, [hasQuery, history, loading, nonempty, selectMode])
  const navIndexByKey = useMemo(() => new Map(navItems.map((item, index) => [item.key, index])), [navItems])
  const focusNavItem = useCallback((item: SearchNavItem, direction: SearchNavDirection) => {
    const panel = panelRef.current
    if (!panel) return
    cancelPendingFocus()
    const playbackLockedForItem = item.kind === 'song' && !selectModeRef.current && isPlaybackLockedRef.current
    if (playbackLockedForItem) {
      if (document.activeElement !== panel) panel.focus({ preventScroll: true })
      const host = findNavHost(panel, item)
      if (host) {
        ensureElementInSafeViewport(panel, host)
        syncFocusHoldMark(panel, item.key)
        return
      }
    } else {
      const mounted = findNavButton(panel, item)
      if (mounted) {
        syncFocusHoldMark(panel, null)
        ensureElementInSafeViewport(panel, mounted)
        mounted.focus({ preventScroll: true })
        return
      }
    }
    if (item.kind === 'history') return
    // Keep keyboard focus inside the search panel while the previous virtual row unmounts.
    if (document.activeElement !== panel) panel.focus({ preventScroll: true })
    const scrollToTarget = () => {
      const located = sectionLocatorsRef.current.get(item.sectionCategory)?.(item.kind, item.indexInSection)
      if (!located) return
      const { panelRect, safeTop, safeBottom } = getSafeViewportBounds(panel)
      const visibleHeight = Math.max(40, safeBottom - safeTop)
      const safeOffsetTop = safeTop - panelRect.top
      const maxScroll = Math.max(0, panel.scrollHeight - panel.clientHeight)
      const targetTop = direction === 'down'
        ? located.top + located.height - (safeOffsetTop + visibleHeight)
        : located.top - safeOffsetTop
      panel.scrollTop = Math.max(0, Math.min(maxScroll, targetTop))
    }
    scrollToTarget()
    const pending = { item, direction, rafId: null as number | null }
    pendingFocusRef.current = pending
    let attempts = 0
    const tryFocus = () => {
      if (pendingFocusRef.current !== pending) return
      const lockedNow = item.kind === 'song' && !selectModeRef.current && isPlaybackLockedRef.current
      if (lockedNow) {
        const host = findNavHost(panel, item)
        if (host) {
          pendingFocusRef.current = null
          ensureElementInSafeViewport(panel, host)
          syncFocusHoldMark(panel, item.key)
          return
        }
      } else {
        const button = findNavButton(panel, item)
        if (button) {
          pendingFocusRef.current = null
          syncFocusHoldMark(panel, null)
          ensureElementInSafeViewport(panel, button)
          button.focus({ preventScroll: true })
          return
        }
      }
      attempts += 1
      if (attempts >= 8) {
        pendingFocusRef.current = null
        return
      }
      if (attempts === 1 || attempts === 3) scrollToTarget()
      pending.rafId = window.requestAnimationFrame(tryFocus)
    }
    pending.rafId = window.requestAnimationFrame(tryFocus)
  }, [cancelPendingFocus])
  useLayoutEffect(() => {
    const panel = panelRef.current
    if (!panel) return
    if (!search.isOpen) {
      syncFocusHoldMark(panel, null)
      return
    }
    const activeKey = activeNavKeyRef.current
    if (!activeKey) {
      syncFocusHoldMark(panel, null)
      return
    }
    const index = navIndexByKey.get(activeKey)
    if (index === undefined) return
    const item = navItems[index]
    const modalOpen = document.querySelector('[role="menu"], [data-slot="dialog-content"][data-open], [data-slot="alert-dialog-content"][data-open]')
    if (viewModel.playlist.isOpenAudioDisabled && !selectMode && item.kind === 'song') {
      const active = document.activeElement
      if (!modalOpen && (active === null || active === document.body || active === panel || active.closest?.('[data-search-key]')?.getAttribute('data-search-key') === item.key)) {
        if (document.activeElement !== panel) panel.focus({ preventScroll: true })
        syncFocusHoldMark(panel, item.key)
      }
      return
    }
    syncFocusHoldMark(panel, null)
    const active = document.activeElement
    if (!modalOpen && (active === panel || active === document.body || active === null)) {
      focusNavItem(item, 'down')
    }
  }, [search.isOpen, viewModel.playlist.isOpenAudioDisabled, selectMode, navItems, navIndexByKey, focusNavItem])
  const navRuntimeRef = useRef({ navItems, navIndexByKey, focusNavItem, focusSearchInput, isOpen: search.isOpen, cancelPendingFocus })
  useLayoutEffect(() => {
    navRuntimeRef.current = { navItems, navIndexByKey, focusNavItem, focusSearchInput, isOpen: search.isOpen, cancelPendingFocus }
  }, [navItems, navIndexByKey, focusNavItem, focusSearchInput, search.isOpen, cancelPendingFocus])
  const stepNavigation = useCallback((direction: SearchNavDirection, step: number, explicitIndex?: number | null): boolean => {
    const runtime = navRuntimeRef.current
    let currentIndex: number | null | undefined = explicitIndex
    if (currentIndex === undefined) {
      const activeElement = document.activeElement
      const focusedNavKey = resolveNavKeyFromElement(activeElement)
      if (activeElement === inputRef.current && !pendingFocusRef.current) {
        currentIndex = null
      } else if (focusedNavKey && runtime.navIndexByKey.has(focusedNavKey)) {
        currentIndex = runtime.navIndexByKey.get(focusedNavKey)!
      } else if (activeNavKeyRef.current && runtime.navIndexByKey.has(activeNavKeyRef.current)) {
        currentIndex = runtime.navIndexByKey.get(activeNavKeyRef.current)!
      } else {
        return false
      }
    }
    const nextIndex = stepSearchNavTarget(currentIndex, runtime.navItems.length, direction, step)
    if (nextIndex === null) {
      activeNavKeyRef.current = null
      runtime.cancelPendingFocus()
      if (panelRef.current) syncFocusHoldMark(panelRef.current, null)
      if (currentIndex !== null) {
        panelRef.current?.scrollTo({ top: 0, behavior: 'instant' })
        runtime.focusSearchInput(true)
      }
      return false
    }
    if (nextIndex === currentIndex) return false
    const nextItem = runtime.navItems[nextIndex]
    activeNavKeyRef.current = nextItem.key
    runtime.focusNavItem(nextItem, direction)
    return true
  }, [])
  const startHoldLoop = useCallback((direction: SearchNavDirection) => {
    stopHoldLoop()
    holdStateRef.current = createSearchNavHoldState(direction, performance.now())
    const tick = (now: number) => {
      const state = holdStateRef.current
      if (!state || state.direction !== direction || !navRuntimeRef.current.isOpen) {
        stopHoldLoop()
        return
      }
      const modalOpen = document.querySelector('[role="menu"], [data-slot="dialog-content"][data-open], [data-slot="alert-dialog-content"][data-open]')
      if (modalOpen) {
        stopHoldLoop()
        return
      }
      const { steps, nextState } = advanceSearchNavHold(state, now)
      holdStateRef.current = nextState
      if (steps > 0) {
        const keepGoing = stepNavigation(direction, steps)
        if (!keepGoing) {
          stopHoldLoop()
          return
        }
      }
      holdRafRef.current = window.requestAnimationFrame(tick)
    }
    holdRafRef.current = window.requestAnimationFrame(tick)
  }, [stopHoldLoop, stepNavigation])
  const handlePanelFocusCapture = useCallback((event: FocusEvent<HTMLElement>) => {
    const target = event.target as Element | null
    if (target === inputRef.current) {
      cancelPendingFocus()
      activeNavKeyRef.current = null
      if (panelRef.current) syncFocusHoldMark(panelRef.current, null)
      return
    }
    const navKey = resolveNavKeyFromElement(target)
    if (navKey) {
      activeNavKeyRef.current = navKey
      return
    }
    if (target !== panelRef.current) {
      cancelPendingFocus()
      activeNavKeyRef.current = null
      if (panelRef.current) syncFocusHoldMark(panelRef.current, null)
    }
  }, [cancelPendingFocus])
  const handlePanelKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (!search.isOpen || event.defaultPrevented || event.nativeEvent.isComposing) return
    if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return
    const modalOpen = document.querySelector('[role="menu"], [data-slot="dialog-content"][data-open], [data-slot="alert-dialog-content"][data-open]')
    const targetElement = event.target as Element | null
    if (modalOpen || targetElement?.closest('[role="menu"], [role="dialog"], [role="alertdialog"]')) return

    const activeElement = document.activeElement
    const focusedNavKey = resolveNavKeyFromElement(targetElement) ?? resolveNavKeyFromElement(activeElement)
    const inSearchInput = targetElement === inputRef.current || activeElement === inputRef.current

    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      let currentIndex: number | null | undefined
      if (inSearchInput && !pendingFocusRef.current) {
        currentIndex = null
      } else if (focusedNavKey && navIndexByKey.has(focusedNavKey)) {
        currentIndex = navIndexByKey.get(focusedNavKey)!
      } else if (activeNavKeyRef.current && navIndexByKey.has(activeNavKeyRef.current)) {
        currentIndex = navIndexByKey.get(activeNavKeyRef.current)!
      } else {
        return
      }
      event.preventDefault()
      const direction: SearchNavDirection = event.key === 'ArrowDown' ? 'down' : 'up'
      if (event.repeat) {
        if (holdStateRef.current?.direction === direction) return
        const moved = stepNavigation(direction, 1, currentIndex)
        if (moved) startHoldLoop(direction)
        return
      }
      const moved = stepNavigation(direction, 1, currentIndex)
      if (moved) startHoldLoop(direction)
      else stopHoldLoop()
      return
    }

    stopHoldLoop()

    if (event.key === 'Enter') {
      const targetKey = focusedNavKey ?? (pendingFocusRef.current || isPlaybackLockedRef.current ? activeNavKeyRef.current : null)
      if (!targetKey) return
      const index = navIndexByKey.get(targetKey)
      if (index === undefined) return
      event.preventDefault()
      if (event.repeat) return
      const item = navItems[index]
      if (item.kind === 'song') {
        if (selectMode) toggleSelected(item.key)
        else if (!viewModel.playlist.isOpenAudioDisabled) playSongs(item.sectionSongs, item.song)
      } else if (item.kind === 'collection') {
        if (selectMode) toggleSelected(item.key)
        else navigate(item.sectionCategory, item.collection)
      } else {
        selectHistory(item.entry)
      }
    }
  }
  useLayoutEffect(() => {
    nonemptyRef.current = nonempty
    layoutLevelRef.current = layout.level
    if (nonempty.every(section => readySectionsRef.current.get(section.category) === layout.level)) flushSearchTransition()
  }, [nonempty, layout.level, flushSearchTransition])
  const handleSectionWindowReady = useCallback((category: SearchCategory, readyLevel: number) => {
    readySectionsRef.current.set(category, readyLevel)
    const activeLevel = layoutLevelRef.current
    if (readyLevel === activeLevel && nonemptyRef.current.every(section => readySectionsRef.current.get(section.category) === activeLevel)) {
      flushSearchTransition()
    }
  }, [flushSearchTransition])
  const hasPlayableSongs = !loading && queueSongs.some(song => song.available)
  const playbackLocked = hasPlayableSongs && viewModel.playlist.isOpenAudioDisabled
  const canPlay = hasPlayableSongs && !viewModel.playlist.isOpenAudioDisabled
  const renderViewMenu = (compact = false) => <DropdownMenu><DropdownMenuTrigger render={<Button className={compact ? 'playlist-hero-icon playlist-hero-more-button' : 'playlist-management-more'} variant={compact ? 'ghost' : 'outline'} size="icon" aria-label="搜索视图选项">{compact ? <icons.more aria-hidden="true" /> : <img src={yearMoreIcon} alt="" />}</Button>} /><DropdownMenuContent><DropdownMenuGroup><DropdownMenuRadioGroup value={String(layout.level)} onValueChange={value => { const index = LAYOUTS.findIndex(item => item.level === Number(value)); layoutState.selectLevel(index) }}>
    {LAYOUTS.map(item => <DropdownMenuRadioItem key={item.level} value={String(item.level)}>{item.label}</DropdownMenuRadioItem>)}
  </DropdownMenuRadioGroup></DropdownMenuGroup><DropdownMenuSeparator /><DropdownMenuItem disabled={history.length === 0} onClick={clearHistory}>清除搜索记录</DropdownMenuItem></DropdownMenuContent></DropdownMenu>
  const shuffleResults = () => { commitHistory(queryRef.current); void search.onShufflePlay?.(queueSongs.filter(song => song.available).map(({ scope, trackId }) => ({ scope, trackId }))) }
  const toggleSelection = () => { setSelectMode(!selectMode); setSelected(new Set()) }
  const updateCategories = (next: readonly SearchCategory[]) => {
    // Only explicit user intent writes the preference, so mounting the panel or
    // re-rendering it never touches storage.
    setCategories(next)
    persistSearchCategories(next, ALL_CATEGORIES)
  }
  return <><section ref={panelRef} className="search-page folder-hierarchy-content" aria-label="聚合搜索页面" hidden={!search.isOpen} inert={!search.isOpen || undefined} tabIndex={-1} onKeyDown={handlePanelKeyDown} onFocusCapture={handlePanelFocusCapture}>
    <header className="search-page-header"><div ref={searchBoxRef} className="search-page-input"><Search48Regular aria-hidden="true" /><Input ref={inputRef} type="search" aria-label="聚合搜索" aria-autocomplete="none" autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false} placeholder="搜索" value={query} onChange={event => { const value = event.target.value; updateQuery(value); setExpanded(null); setSelected(new Set()); if (!value.trim()) setSelectMode(false) }} onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing && query.trim()) commitHistory(query) }} />
      {query ? <Button variant="ghost" size="icon" aria-label="清空搜索" onClick={() => { commitHistory(query); updateQuery(''); setExpanded(null); setSelected(new Set()); setSelectMode(false); inputRef.current?.focus() }}><icons.close /></Button> : null}
      </div>
      <div className="search-page-filters" role="group" aria-label="搜索分类"><Button variant="outline" aria-label="全选搜索分类" aria-pressed={categories.length === ALL_CATEGORIES.length} onClick={() => { updateCategories(categories.length === ALL_CATEGORIES.length ? [] : ALL_CATEGORIES); setExpanded(null); setSelected(new Set()) }}>全选</Button>
        {filters.map(([id, label]) => <Button key={id} variant="outline" aria-label={`筛选${label}`} aria-pressed={categories.includes(id)} onClick={() => { updateCategories(categories.includes(id) ? categories.filter(value => value !== id) : [...categories, id]); setExpanded(null); setSelected(new Set()) }}>{label}</Button>)}
      </div>
      <div ref={toolbarRef} className="search-page-actions"><div className="playlist-management-actions">
        {expanded ? <Button variant="outline" onClick={() => { setExpanded(null); setSelected(new Set()) }}>返回搜索结果</Button> : null}
        <Button variant="outline" aria-label="随机播放搜索结果" data-playback-action="shuffle" data-playback-command-lock={playbackLocked ? 'true' : undefined} disabled={!canPlay} onClick={shuffleResults}><icons.shuffle aria-hidden="true" /></Button>
        <Button variant="outline" aria-label="播放搜索结果" data-playback-action="play" data-playback-command-lock={playbackLocked ? 'true' : undefined} disabled={!canPlay} onClick={() => playSongs(queueSongs)}><icons.play aria-hidden="true" /></Button>
        <Button variant="outline" aria-pressed={selectMode} disabled={!selectMode && !visibleKeys.length} onClick={toggleSelection}>{selectMode ? '完成' : '选择'}</Button>
      </div>{renderViewMenu()}</div>
    </header>
    <div ref={gridRef} className="search-page-results" aria-busy={hasQuery && loading}
      data-view={expanded ? 'detail' : hasQuery ? 'results' : 'history'}>
      {!hasQuery ? (history.length > 0 ? <div className="search-history">
        <ul className="search-history-list" aria-label="搜索历史">
          {history.map(entry => <li key={entry} className="search-history-item">
            <button type="button" className="search-history-query" data-search-nav-key={`history:${entry}`} onClick={() => selectHistory(entry)}><span className="search-history-text">{entry}</span></button>
            <Button type="button" variant="ghost" size="icon" className="search-history-remove" aria-label={`删除搜索历史 ${entry}`} onClick={() => removeHistory(entry)}><icons.close aria-hidden="true" /></Button>
          </li>)}
        </ul>
        <div className="search-history-footer">
          <button type="button" className="search-history-clear" onClick={clearHistory}>清除搜索记录</button>
        </div>
      </div> : null) : <>
        {loading ? <p role="status" className="search-page-status">正在读取音乐标签…</p> : null}
        {nonempty.map(section => <SearchResultsSection key={section.category} section={section} panelRef={panelRef} layout={layout} store={store} viewModel={viewModel}
          selected={selected} selectMode={selectMode} onSelect={toggleSelected} onNavigate={navigate} onPlay={playSongs} onWindowReady={handleSectionWindowReady} onRegisterLocator={handleRegisterLocator} />)}
      </>}
    </div><span className="sr-only" role="status">{layoutState.announcement}</span>
  </section>
    <motion.div ref={controllerActionsRef} className="playlist-hero-actions playlist-controller-actions" role="group" aria-label="搜索结果操作"
      data-actions-visible={String(toolbarPassed && controllerActive)} data-selection-hidden={selectMode || undefined}
      aria-hidden={!toolbarPassed || !controllerActive || selectMode || undefined} inert={!toolbarPassed || !controllerActive || selectMode || undefined}
      variants={appearanceMotion.variants.controllerActions} initial="hidden" animate={toolbarPassed && controllerActive ? 'visible' : 'hidden'}
      transition={appearanceMotion.layoutTransition} style={{ y: controllerMotion.offsetY }}>
      <PlaylistActionButtons compact onBack={() => { if (expanded) { setExpanded(null); setSelected(new Set()) } else search.onOpenChange(false) }}
        shuffle={{ icon: icons.shuffle, label: '随机播放搜索结果', pressed: false }} onShuffle={shuffleResults} shuffleDisabled={!canPlay}
        onPlay={() => playSongs(queueSongs)} playDisabled={!canPlay} playbackLocked={playbackLocked}
        searchOpen onSearch={() => { panelRef.current?.scrollTo({ top: 0, behavior: 'instant' }); focusSearchInput(true) }}
        selectMode={selectMode} onSelect={toggleSelection} selectDisabled={!visibleKeys.length} more={renderViewMenu(true)} />
    </motion.div>
  </>
}
