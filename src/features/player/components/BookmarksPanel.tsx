import { removalActions } from '../model/selectionRemoval'
import { fillRange, playlistActions } from '../model/selectionActions'
import { shareSong } from '../hooks/artChoices'
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { motion, useIsPresent } from 'motion/react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Empty, EmptyHeader, EmptyTitle, EmptyDescription } from '@/components/ui/empty'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { useAppearanceMotion, useSystemIcons } from '@/features/appearance/hooks/useAppearance'
import { CollectionManagementHeader } from './CollectionManagementHeader'
import { LibraryListOptionsDialog } from './LibraryListOptionsDialog'
import { PlaylistCard } from './PlaylistCard'
import { PlaylistLibrarySidebar } from './PlaylistLibrarySidebar'
import { useCollectionManagementChrome } from '../hooks/useCollectionManagementChrome'
import { useLibraryDockBinding } from '../hooks/useLibraryDockBinding'
import { useAllSongsCoverPresentation, useAllSongsWindow, type AllSongsCoverItem, type AllSongsCoverStore } from '../hooks/useAllSongsWindow'
import { useAllSongsRenderWindow } from '../hooks/useAllSongsRenderWindow'
import { useIdlePlaylistCollection } from '../hooks/usePlaylistMemoryTarget'
import { useCollectionLayout } from '../hooks/useCollectionLayout'
import { PLAYLIST_SONG_LAYOUTS, ALL_SONGS_LAYOUT_STORAGE_KEY } from '../model/playlistSongLayouts'
import { isAllSongsSingleLineLayout } from '../model/allSongsListOptions'
import { projectBookmarks, type BookmarkEntry } from '../model/bookmarks'
import { mediaLibraryCategories } from '../model/mediaLibraryCategories'
import type { AllSongsItem, PlayerPlaylistViewModel } from '../model/playerUiViewModel'
import '../styles/player/bookmarks.css'

const EMPTY_BOOKMARK_COVERS: readonly AllSongsCoverItem[] = []
const BOOKMARK_LAYOUT_SELECTORS = {
  item: '[data-song-key]', cover: '.playlist-card-cover', copy: '.playlist-card-copy',
  getId: (element: HTMLElement) => element.dataset.songKey,
}
const BOOKMARK_LAYOUT_STORAGE_KEY = 'spmusic.bookmarks.layout-level.v1'
const BOOKMARK_TITLE_ONLY_KEY = 'spmusic.bookmarks.title-only.v1'

function defaultBookmarkLayoutLevel() {
  try {
    const legacy = localStorage.getItem(ALL_SONGS_LAYOUT_STORAGE_KEY)
    if (legacy !== null && /^[0-9]$/.test(legacy)) return Number(legacy)
  } catch { /* The design default also applies with storage unavailable. */ }
  return 5
}

function readBookmarkTitleOnly() {
  try { return localStorage.getItem(BOOKMARK_TITLE_ONLY_KEY) === 'true' } catch { return false }
}

const NOOP_COVER_FAILED = () => {}

const BookmarkCard = memo(function BookmarkCard({ bookmark, item, artworkSource, fallbackArtworkSource, store, selected, selecting, busy, active, artworkVisible, showExtendedMetadata, showAudioFormatOnly, onPlay, onSelect }: {
  bookmark: BookmarkEntry; item?: AllSongsItem
  artworkSource?: PlayerPlaylistViewModel['artworkSource']
  fallbackArtworkSource?: PlayerPlaylistViewModel['fallbackArtworkSource']
  store: AllSongsCoverStore
  artworkVisible: boolean; showExtendedMetadata: boolean; showAudioFormatOnly: boolean
  selected: boolean; selecting: boolean; busy: boolean; active: boolean; onPlay: (id: string) => void; onSelect: (id: string) => void
}) {
  const cover = useAllSongsCoverPresentation(store, bookmark.id, item?.trackId ?? '', bookmark.sourcePath)
  const track = item?.track ?? { id: bookmark.id, title: bookmark.sourcePath.split(/[\\/]/).at(-1) ?? bookmark.sourcePath,
    artist: '歌曲不在当前媒体库中', album: '', hasLocalArtwork: false }
  return <PlaylistCard track={track} songKey={bookmark.id} positionMs={showExtendedMetadata || showAudioFormatOnly ? bookmark.positionMs : undefined} coverUrl={cover?.src} coverPresentation={cover}
    artworkSource={artworkSource} fallbackArtworkSource={fallbackArtworkSource}
    current={active} unavailable={!item?.available} canSelectUnavailable canActivate={!busy}
    selectMode={selecting} showReorderHandle={false} selected={selected} artworkVisible={artworkVisible} showExtendedMetadata={showExtendedMetadata}
    showAudioFormatOnly={showAudioFormatOnly}
    contentVisible contentRepresentative={false} contentShape={15} coverFailed={false} onCoverFailed={NOOP_COVER_FAILED}
    onActivate={onPlay} onToggleSelect={onSelect} />
})

export function BookmarksPanel({ playlist, allSongsCoverStore, librarySidebarOpen, onLibrarySidebarOpenChange, onOpenLibrarySettings }: {
  playlist: PlayerPlaylistViewModel; allSongsCoverStore: AllSongsCoverStore; librarySidebarOpen?: boolean; onLibrarySidebarOpenChange?: (open: boolean) => void
  onOpenLibrarySettings?: (returnFocus?: HTMLElement | null) => void
}) {
  const library = playlist.library!
  const present = useIsPresent()
  const appearance = useAppearanceMotion()
  const icons = useSystemIcons()
  const chrome = useCollectionManagementChrome('bookmarks', present)
  const panelRef = useRef<HTMLElement>(null)
  const gridRef = useRef<HTMLDivElement>(null)
  const spaceRef = useRef<HTMLDivElement>(null)
  const pendingFocus = useRef<string | null>(null)
  const menuTrigger = useRef<HTMLButtonElement>(null)
  const optionsRequested = useRef(false)
  const [optionsOpen, setOptionsOpen] = useState(false)
  const [titleOnly, setTitleOnly] = useState(readBookmarkTitleOnly)
  const { layout, announcement, selectLevel, flushTransition } = useCollectionLayout({
    panelRef, gridRef, layouts: PLAYLIST_SONG_LAYOUTS,
    storageKey: BOOKMARK_LAYOUT_STORAGE_KEY, defaultLevel: defaultBookmarkLayoutLevel,
    selectors: BOOKMARK_LAYOUT_SELECTORS, gestureArea: 'panel', wheelGestureArea: 'panel',
    deferTransition: true,
    announce: nextLayout => `歌曲视图已切换为${nextLayout.label}`,
    onBeforeTransition: (snapshot, grid) => {
      if (snapshot) grid.dataset.layoutTransition = 'active'
    },
    onSettled: () => { if (gridRef.current) delete gridRef.current.dataset.layoutTransition },
  })
  useLayoutEffect(() => {
    if (appearance.disabled && gridRef.current) delete gridRef.current.dataset.layoutTransition
  }, [appearance.disabled])
  useEffect(() => {
    try {
      const saved = localStorage.getItem(BOOKMARK_LAYOUT_STORAGE_KEY)
      if (saved === null || !/^[0-9]$/.test(saved)) localStorage.setItem(BOOKMARK_LAYOUT_STORAGE_KEY, String(layout.level))
    } catch { /* Keep the current session usable without storage. */ }
  }, [layout.level])
  const singleLine = isAllSongsSingleLineLayout(layout.level)
  const withAudioFormat = layout.flow !== 'tile'
  const formatOnly = titleOnly || singleLine
  const [query, setQuery] = useState('')
  const [search, setSearch] = useState(false)
  const [selecting, setSelecting] = useState(false)
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [activeId, setActiveId] = useState<string | null>(null)
  const loading = library.allSongsMetadataStatus === 'loading'
  const rows = useMemo(() => projectBookmarks(library.allSongs ?? [], library.bookmarks ?? []), [library.allSongs, library.bookmarks])
  const visible = useMemo(() => rows.filter(({ bookmark, item }) => `${item?.track.title ?? bookmark.sourcePath} ${item?.track.artist ?? ''} ${item?.track.album ?? ''}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())), [rows, query])
  const songWindow = useAllSongsRenderWindow(visible.length, layout, panelRef, gridRef, spaceRef, loading, { measureKey: String(titleOnly) })
  useIdlePlaylistCollection(panelRef, present && songWindow.enabled)
  const songWindowReady = !songWindow.enabled || songWindow.measured
  useLayoutEffect(() => {
    if (songWindowReady) flushTransition()
  }, [layout.level, songWindowReady, flushTransition])
  const renderedRows = useMemo(() => visible.slice(songWindow.first, songWindow.end), [visible, songWindow.first, songWindow.end])
  useLayoutEffect(() => {
    if (!pendingFocus.current) return
    const node = [...(gridRef.current?.querySelectorAll<HTMLButtonElement>('[data-song-key]') ?? [])].find(item => item.dataset.songKey === pendingFocus.current)
    if (node) { pendingFocus.current = null; node.focus({ preventScroll: true }) }
  }, [renderedRows])
  const coverItems = useMemo(() => visible.flatMap(row => row.item ? [{ ...row.item, key: row.bookmark.id }] : []), [visible])
  const renderedCoverItems = useMemo(() => renderedRows.flatMap(row => row.item ? [{ ...row.item, key: row.bookmark.id }] : []), [renderedRows])
  const store = useAllSongsWindow(coverItems, panelRef, gridRef, present, loading, allSongsCoverStore, layout.showArtwork ? 8 : 0, layout.showArtwork ? renderedCoverItems : EMPTY_BOOKMARK_COVERS)
  const rowsById = useMemo(() => new Map(visible.map(row => [row.bookmark.id, row])), [visible])
  const candidates = useMemo(
    () => visible.filter(row => row.item?.available && (!selecting || selected.has(row.bookmark.id))),
    [visible, selecting, selected],
  )
  const busy = playlist.isOpenAudioDisabled || loading
  const play = async (row: typeof rows[number]) => {
    if (row.item && !busy && await library.onRestoreBookmark?.(row.bookmark, row.item)) setActiveId(row.bookmark.id)
  }
  const playRef = useRef(play)
  useLayoutEffect(() => { playRef.current = play })
  const rowsByIdRef = useRef(rowsById)
  useLayoutEffect(() => { rowsByIdRef.current = rowsById })
  const handlePlayBookmark = useCallback((id: string) => {
    const row = rowsByIdRef.current.get(id)
    if (row) void playRef.current(row)
  }, [])
  const remove = () => { if (library.onDeleteBookmarks?.([...selected])) { setSelected(new Set()); setSelecting(false) } }
  const toggle = useCallback((id: string) => setSelected(previous => { const next = new Set(previous); if (next.has(id)) next.delete(id); else next.add(id); return next }), [])
  const bookmarkFiles = useMemo(() => new Map(rows.map(row => [row.bookmark.id, row.item?.key])), [rows])
  useLibraryDockBinding('category:bookmarks', { searchOpen: search, onSearchToggle: () => { setSearch(!search); setQuery('') }, selection: {
    shareTargets: selected.size === candidates.length ? () => candidates.map(row => shareSong(row.item!)) : undefined,
    infoTrack: selected.size === 1 && candidates[0]?.item ? { ...candidates[0].item.track, path: candidates[0].item.sourcePath } : undefined,
    active: selecting, count: selected.size, total: rows.length,
    allSelected: visible.length > 0 && visible.every(row => selected.has(row.bookmark.id)), canSelectAll: visible.length > 0,
    scope: null,
    ...playlistActions(library, () => candidates.map(row => row.item!.key)),
    ...removalActions(library, 'bookmarks', selected, id => bookmarkFiles.get(id)),
    onRange: () => setSelected(fillRange(visible.map(row => row.bookmark.id), selected)),
    onAddToQueue: placement => library.onAddToQueue?.({ scope: null, songKeys: rows.filter(row => selected.has(row.bookmark.id) && row.item).map(row => row.item!.key) }, placement) ?? false,
    canPlay: !busy && candidates.length > 0, canCreatePlaylist: false,
    onSelectAll: () => setSelected(visible.every(row => selected.has(row.bookmark.id)) ? new Set() : new Set(visible.map(row => row.bookmark.id))), onClear: () => setSelected(new Set()),
    onExit: () => { setSelecting(false); setSelected(new Set()) }, onPlay: () => { if (candidates[0]) void play(candidates[0]) },
  } })
  return <motion.div className="playlist-management bookmarks-management" inert={!present || undefined} aria-hidden={!present || undefined}>
    <PlaylistLibrarySidebar library={library} playlistName="书签" trackCount={rows.length} totalClock="" onCurrentPlaylist={() => panelRef.current?.focus()} />
    <Dialog open={librarySidebarOpen} onOpenChange={onLibrarySidebarOpenChange}>
      <DialogContent className="playlist-library-dialog" overlayClassName="playlist-library-backdrop" showCloseButton={false} aria-describedby={undefined}
        style={{ translate: '0 0' }}><DialogTitle className="sr-only">媒体库</DialogTitle>
        <PlaylistLibrarySidebar overlay library={{ ...library,
          onOpenOverview: () => { onLibrarySidebarOpenChange?.(false); library.onOpenOverview?.() },
          onSelectCategory: id => { onLibrarySidebarOpenChange?.(false); library.onSelectCategory?.(id) },
          onSelect: scope => { onLibrarySidebarOpenChange?.(false); library.onSelect(scope) },
        }} playlistName="书签" trackCount={rows.length} totalClock="" onCurrentPlaylist={() => onLibrarySidebarOpenChange?.(false)} />
      </DialogContent>
    </Dialog>
    <motion.section ref={panelRef} className="playlist-management-content bookmarks-content" aria-label="书签" tabIndex={-1}
      variants={appearance.variants.backdrop} transition={chrome.navigationMotion.transition}
      initial={chrome.atomicOverview ? false : 'initial'} animate="animate" exit={chrome.atomicOverview ? 'animate' : 'exit'}>
      <CollectionManagementHeader chrome={chrome} category={mediaLibraryCategories.find(category => category.id === 'bookmarks')!}
        trailing={rows.length ? <span className="library-header-count">{visible.length} 项</span> : undefined}
        sharedProjection={!appearance.disabled} onOverview={library.onOpenOverview} returnTransition={appearance.layoutTransition}
        more={<DropdownMenu onOpenChangeComplete={open => {
          if (!open && optionsRequested.current) {
            optionsRequested.current = false
            if (present) setOptionsOpen(true)
          }
        }}><DropdownMenuTrigger render={<Button ref={menuTrigger} className="playlist-hero-icon playlist-hero-more-button" variant="outline" aria-label="更多书签操作"><icons.more /></Button>} />
          <DropdownMenuContent align="end"><DropdownMenuGroup>
            <DropdownMenuItem disabled={!visible.length} onClick={() => { setSelecting(true); setSelected(new Set(visible.map(row => row.bookmark.id))) }}>选择全部可见书签</DropdownMenuItem>
            <DropdownMenuItem disabled={!selected.size || busy} onClick={remove}>删除所选书签</DropdownMenuItem>
            <DropdownMenuItem onClick={() => library.onToggleCategoryPin?.('bookmarks')}>{library.pinnedCategoryIds?.includes('bookmarks') ? '取消侧栏置顶' : '在侧栏置顶'}</DropdownMenuItem>
            <DropdownMenuItem onClick={() => { optionsRequested.current = true }}>列表选项</DropdownMenuItem>
          </DropdownMenuGroup></DropdownMenuContent></DropdownMenu>}
        actions={{ shuffleLabel: '随机播放书签', shuffleDisabled: busy || !candidates.length, onShuffle: () => { void play(candidates[Math.floor(Math.random() * candidates.length)]) },
          playLabel: '播放书签', playDisabled: busy || !candidates.length, onPlay: () => { void play(candidates[0]) },
          searchLabel: '搜索书签', searchOpen: search, onSearch: () => { setSearch(!search); setQuery('') },
          selectMode: selecting, selectDisabled: !rows.length, selectedCount: selected.size, onSelect: () => { setSelecting(!selecting); setSelected(new Set()) },
          extra: selecting ? <Button variant="outline" disabled={!selected.size || busy} onClick={remove}>删除书签</Button> : null }} />
      {search ? <div className="playlist-management-search"><Input autoFocus aria-label="搜索书签" placeholder="搜索歌曲、艺术家或专辑" value={query} onChange={event => setQuery(event.target.value)} /></div> : null}
      <span className="sr-only" role="status" aria-live="polite">{announcement}</span>
      <motion.div variants={chrome.navigationMotion.chrome} transition={chrome.navigationMotion.transition}
        initial={chrome.atomicOverview ? 'initial' : false} animate="animate" exit={chrome.atomicOverview ? 'exit' : 'animate'}>
      {loading ? <p role="status" className="playlist-management-empty">正在读取书签歌曲…</p> : visible.length ?
        <div ref={spaceRef} style={songWindow.spaceStyle}><div ref={gridRef} className="playlist-grid all-songs-list bookmarks-list" aria-label="书签歌曲列表"
          data-layout-flow={layout.flow} data-layout-level={layout.level} data-layout-columns={layout.columns} data-content-window={songWindow.enabled ? 'bounded' : 'full'} data-title-only={titleOnly || undefined}
          style={{ ...layout.style, touchAction: 'pan-y', transformOrigin: 'left top', ...songWindow.gridStyle }} onKeyDown={event => {
            if (!songWindow.enabled || event.key !== 'Tab') return
            const row = (event.target as HTMLElement).closest<HTMLElement>('[data-song-key]')
            if (!row) return
            const direction = event.shiftKey ? -1 : 1
            let next = visible.findIndex(item => item.bookmark.id === row.dataset.songKey) + direction
            while (next >= 0 && next < visible.length && !selecting && (!visible[next].item?.available || busy)) next += direction
            if (next < 0 || next >= visible.length || (next >= songWindow.first && next < songWindow.end)) return
            const panel = panelRef.current, space = spaceRef.current
            if (!panel || !space) return
            event.preventDefault(); pendingFocus.current = visible[next].bookmark.id
            panel.scrollTop += space.getBoundingClientRect().top - panel.getBoundingClientRect().top + Math.floor(next / songWindow.columns) * songWindow.stride
          }}>
          {renderedRows.map(row => <BookmarkCard key={row.bookmark.id} {...row} artworkSource={playlist.artworkSource} fallbackArtworkSource={playlist.fallbackArtworkSource} store={store} selecting={selecting} selected={selected.has(row.bookmark.id)}
            artworkVisible={layout.showArtwork} showExtendedMetadata={withAudioFormat && !formatOnly} showAudioFormatOnly={withAudioFormat && formatOnly}
            busy={Boolean(busy)} active={row.bookmark.id === activeId && row.item?.trackId === playlist.currentTrackId} onPlay={handlePlayBookmark} onSelect={toggle} />)}
        </div></div> : <Empty className="playlist-management-empty"><EmptyHeader><EmptyTitle>{rows.length ? '未找到书签' : '暂无书签'}</EmptyTitle><EmptyDescription>{rows.length ? '试试其他歌曲、艺术家或专辑名称。' : '在当前曲目的更多菜单中添加书签，保存此刻的播放位置。'}</EmptyDescription></EmptyHeader></Empty>}
      </motion.div>
    </motion.section>
    {present && <LibraryListOptionsDialog categoryLabel="书签" open={optionsOpen} onOpenChange={setOptionsOpen} finalFocus={menuTrigger}
      onOpenSettings={() => { setOptionsOpen(false); onOpenLibrarySettings?.(menuTrigger.current) }}
      titleOnly={{ checked: titleOnly, disabled: singleLine, onChange: checked => {
        setTitleOnly(checked)
        try { localStorage.setItem(BOOKMARK_TITLE_ONLY_KEY, String(checked)) } catch { /* Retain the session preference. */ }
      } }} layoutLevel={layout.level} onLayoutChange={level => selectLevel(level, { animate: true })} />}
  </motion.div>
}
