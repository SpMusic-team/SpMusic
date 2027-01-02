import { fillRange } from '../model/selectionActions'
import { collectionArt, OpenArtwork, shareSong } from '../hooks/artChoices'
import { ChosenArt } from './ArtworkPicker'
import { useContext as useArtContext } from 'react'
import { useLibrarySearch } from '../hooks/useLibrarySearch'
import type { AudioThumbnailPathMaxEdge } from '@/features/player/services/audioCommands'
import { useHeroTier } from '@/features/player/hooks/useHeroTier'
import { memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { AnimatePresence, motion, useIsPresent } from 'motion/react'
import { CollectionReturnIcon } from './CollectionReturnIcon'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogTitle, DialogHeader, DialogFooter } from '@/components/ui/dialog'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field'
import { genreEntries, genreAlbums, genreRoute, readGenreSort, writeGenreSort, sortGenreAlbums, sortGenreSongs, GENRE_SORT_FIELDS, type GenreSort } from '../model/genreLibrary'
import genreIcon from '@/assets/genre-library/00729.svg'
import genreMusicNote from '@/assets/genre-library/86e1e.svg'
import sortIcon from '@/assets/library-root-menu/b9f3f.svg'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { useAppearanceMotion, useSystemIcons } from '@/features/appearance/hooks/useAppearance'
import { CollectionManagementHeader } from './CollectionManagementHeader'
import { CollectionHero } from './CollectionHero'
import { CollectionQuickIndex } from './CollectionQuickIndex'
import { LibraryRootMenu } from './LibraryRootMenu'
import { LibraryListOptionsDialog } from './LibraryListOptionsDialog'
import { PlaylistLibrarySidebar } from './PlaylistLibrarySidebar'
import { PlaylistActionButtons } from './PlaylistActionButtons'
import { PlaylistHeroMoreMenu, type PlaylistHeroMoreAction } from './PlaylistHeroMoreMenu'
import { PlaylistCard, SongCardCheckbox } from './PlaylistCard'
import { usePlaylistCardLongPress } from '../hooks/usePlaylistCardLongPress'
import { getShuffleModePresentation } from './playbackModePresentation'
import { useCollectionEntryProjection } from '../hooks/useCollectionEntryProjection'
import { useCollectionDetailPresence } from '../hooks/useCollectionDetailPresence'
import { useCollectionManagementChrome } from '../hooks/useCollectionManagementChrome'
import { useLibraryChromeTransition, LibraryChromeTransitionContext } from '../hooks/useLibraryChromeTransition'
import { LibraryDockContext, useLibraryDockBinding } from '../hooks/useLibraryDockBinding'
import { useCollectionHeroMotion, useCollectionHeroVisibility } from '../hooks/useCollectionHeroMotion'
import { useCollectionLayout } from '../hooks/useCollectionLayout'
import { useCollectionCardNavigation } from '../hooks/useCollectionCardNavigation'
import { useAlbumRenderWindow } from '../hooks/useAlbumRenderWindow'
import { useAllSongsRenderWindow } from '../hooks/useAllSongsRenderWindow'
import { useIdlePlaylistCollection } from '../hooks/usePlaylistMemoryTarget'
import { useCollectionCoverPresentation, useAllSongsCoverPresentation, useAllSongsCoverLease, useAllSongsWindow, type AllSongsCoverStore, type AllSongsCoverItem, type TrackCandidatesCoverItem } from '../hooks/useAllSongsWindow'
import { COVER_IMAGE_ERROR_EVENT, COVER_IMAGE_LOAD_EVENT, coverAbsoluteUrl, type CoverPresentationOutcome } from '../model/playlistCoverReadiness'
import { albumEntries, type AlbumEntry } from '../model/albumLibrary'
import { COLLECTION_ROOT_SORT_OPTIONS, readCollectionRootListOptions, sortCollectionRoot, writeCollectionRootListOptions } from '../model/collectionRootListOptions'
import type { PlaybackCategoryContext } from '../model/playbackQueue'
import { formatDurationClock } from '../model/playlistDuration'
import { artistEntries, artistAlbums, artistRoute, uniqueArtistSongs, CONTRIBUTOR_LABELS, type ContributorCategoryId } from '../model/artistLibrary'
import { yearEntries, yearEffectiveYears, yearAlbums, yearRoute, sortYearAlbums, sortYearSongs, type YearSortScope } from '../model/yearLibrary'
import yearIcon from '@/assets/year-library/1fed4.svg'
import yearMusicNote from '@/assets/year-library/36e6f.svg'
import { FOLDER_CARD_LAYOUTS } from '../model/folderCardLayouts'
import { PLAYLIST_SONG_LAYOUTS } from '../model/playlistSongLayouts'
import { useLibraryPreferences } from '../hooks/useLibraryPreferences'
import { mediaLibraryCategories, type MediaLibraryCategoryId } from '../model/mediaLibraryCategories'
import type { AllSongsItem, PlayerPlaylistViewModel, PlayerTimelineViewModel } from '../model/playerUiViewModel'
import type { PlaylistControllerMode } from '../model/playlistControllerMode'
import albumIcon from '@/assets/library-root-menu/afb47.svg'
import artistIcon from '@/assets/media-library/feb56.svg'
import artistMusicNote from '@/assets/artist-library/24b9a.svg'
import artistSongsMusicNote from '@/assets/playlist-library/77262.svg'
import selectFoldersIcon from '@/assets/folder-root-menu/9b161.svg'
import rescanIcon from '@/assets/playlist-hero-menu/9b2af.svg'
import coverIcon from '@/assets/playlist-hero-menu/66817.svg'
import pinIcon from '@/assets/playlist-hero-menu/b969c.svg'
import listOptionsIcon from '@/assets/playlist-hero-menu/e41ce.svg'

const EMPTY: readonly AllSongsItem[] = []
const MotionEmpty = motion.create(Empty)
const CATEGORY = { ...mediaLibraryCategories.find(item => item.id === 'album')!, overviewIcon: albumIcon }
const SELECTORS = { item: '[data-collection-key]', cover: '.folder-cover, .playlist-card-cover', copy: '.folder-copy, .playlist-card-copy', getId: (node: HTMLElement) => node.dataset.collectionKey }
const detailLevel = () => 3
type Props = { categoryId?: 'album' | 'year' | 'genre' | ContributorCategoryId; playlist: PlayerPlaylistViewModel; allSongsCoverStore: AllSongsCoverStore; librarySidebarOpen: boolean; onLibrarySidebarOpenChange: (open: boolean) => void; onOpenLibrarySettings?: (returnFocus?: HTMLElement | null) => void; searchRequestId?: number; controllerMode?: PlaylistControllerMode; timelineInteraction?: PlayerTimelineViewModel['interaction'] }
const ROOT_LEVELS: Record<NonNullable<Props['categoryId']>, number> = { album: 3, artist: 1, 'album-artist': 0, composer: 3, genre: 3, year: 5 }

function contributorNavigation(library: NonNullable<PlayerPlaylistViewModel['library']>, categoryId: NonNullable<Props['categoryId']>) {
  if (categoryId === 'album-artist') return { location: library.albumArtistLocation, change: library.onAlbumArtistLocationChange }
  if (categoryId === 'composer') return { location: library.composerLocation, change: library.onComposerLocationChange }
  return { location: library.artistLocation, change: library.onArtistLocationChange }
}

const clockCache = new WeakMap<readonly AllSongsItem[], string | null>()

function clock(songs: readonly AllSongsItem[]) {
  const cached = clockCache.get(songs)
  if (cached !== undefined) return cached
  let result: string | null
  if (songs.some(item => item.available && !(Number(item.track.durationSeconds) > 0))) {
    result = null
  } else {
    const seconds = Math.floor(songs.reduce((sum, item) => sum + (item.available ? item.track.durationSeconds ?? 0 : 0), 0))
    result = formatDurationClock(seconds)
  }
  clockCache.set(songs, result)
  return result
}

/**
 * Cover item for one collection.
 *
 * `heroEdge` produces the HERO variant: a distinct key carrying the measured tier, so the
 * hero never shares a cache row with the collection card (plan §4.2 B2, C1). Omitting it
 * reproduces the previous key and the ordinary 256 row exactly.
 */
function collectionCover(entry: AlbumEntry, identityPrefix: string, heroEdge?: AudioThumbnailPathMaxEdge): TrackCandidatesCoverItem {
  const key = heroEdge === undefined
    ? JSON.stringify(['collection-cover', identityPrefix, entry.key])
    : JSON.stringify(['collection-cover', identityPrefix, entry.key, 'hero'])
  return { kind: 'track-candidates', key,
    candidates: entry.songs.map(({ key, trackId, sourcePath, available, artworkRevision }) => ({ key, trackId, sourcePath, available, artworkRevision })),
    available: entry.songs.some(song => song.available),
    ...(heroEdge === undefined ? {} : { heroEdge }) }
}

function uniqueCovers(items: readonly AllSongsCoverItem[]): AllSongsCoverItem[] {
  return [...new Map(items.map(item => [item.key, item])).values()]
}

/**
 * Native cover element for collection rows, the hero and menu artwork.
 *
 * This is deliberately not `PlaylistCoverImage`: these surfaces render a plain
 * `<img>`/placeholder pair with no reveal, dimensions or readiness bookkeeping, and
 * routing them through the playlist card would change their layout. What they must
 * share is the *reporting* contract, so a failed element reaches the same owner that
 * published its snapshot.
 *
 * Two states must be reported explicitly because no event delivers them:
 * a resource that is already `complete` at mount (cached) never fires `load`, and
 * one that is `complete` with `naturalWidth === 0` (the managed file was deleted or
 * corrupted) never fires `error` either.
 */
function AlbumCover({ song, store, hero = false, artist = false }: { song?: AllSongsCoverItem; store: AllSongsCoverStore; hero?: boolean; artist?: boolean }) {
  const presentation = useCollectionCoverPresentation(store, song)
  const elementRef = useRef<HTMLImageElement>(null)
  const report = useCallback((element: HTMLImageElement, outcome: CoverPresentationOutcome) => {
    // A report without a token cannot be attributed to a publication, so it must
    // not be emitted from a surface that also has no owner. The all-songs store
    // rejects tokenless reports anyway; not sending them keeps a URL-only event
    // from ever reaching a listener that would treat it as current.
    if (!presentation) return
    const actualUrl = coverAbsoluteUrl(element.currentSrc || element.src)
    if (!actualUrl) return
    window.dispatchEvent(new CustomEvent(outcome === 'loaded' ? COVER_IMAGE_LOAD_EVENT : COVER_IMAGE_ERROR_EVENT, {
      detail: { url: element.currentSrc || element.src, actualUrl, token: presentation.token },
    }))
  }, [presentation])
  // A cached image can already be complete when React commits the element, so the
  // success check cannot rely on a `load` event that has already been missed. The
  // same applies in reverse: `complete && naturalWidth === 0` is a failed resource
  // whose `error` event is not coming. Both outcomes must be reported for the
  // *current* snapshot, including the failure of a cover that had already loaded.
  useLayoutEffect(() => {
    const element = elementRef.current
    if (!element || !element.currentSrc && !element.getAttribute('src')) return
    if (!element.complete) return
    report(element, element.naturalWidth > 0 ? 'loaded' : 'failed')
  }, [report])
  return presentation
    ? <img ref={elementRef} className={hero ? 'playlist-hero-image' : 'folder-cover-image'} src={presentation.src} alt="" decoding="async"
      onLoad={event => report(event.currentTarget, 'loaded')}
      onError={event => report(event.currentTarget, 'failed')} />
    : hero ? null : <span className="album-cover-placeholder" style={{ maskImage: `url("${artist ? artistIcon : albumIcon}")` }} aria-hidden="true" />
}

function ArtistMenuArtwork({ item, store }: { item?: AllSongsCoverItem; store: AllSongsCoverStore }) {
  const frame = useRef<HTMLSpanElement>(null)
  const items = useMemo(() => item ? [item] : [], [item])
  useAllSongsCoverLease(store, item?.key)
  useAllSongsWindow(items, frame, frame, true, false, store, 1)
  return <span ref={frame} className="artist-menu-cover"><span className="artist-menu-cover" data-cover-key={item?.key}><AlbumCover song={item} store={store} artist /></span></span>
}

const AlbumCard = memo(function AlbumCard({ album, coverItem, store, level, selected, selectMode, sharedProjection, projectionKey, transition, onActivate, onEnterSelectMode, artist = false, year = false, genre = false, titleOnly = false, categoryLabel = '艺术家', identityPrefix = 'album' }: {
  identityPrefix?: string; artist?: boolean; year?: boolean; genre?: boolean; titleOnly?: boolean; categoryLabel?: string; album: AlbumEntry; coverItem: TrackCandidatesCoverItem; store: AllSongsCoverStore; level: number; selected: boolean; selectMode: boolean;
  sharedProjection: boolean; projectionKey: string; transition: ReturnType<typeof useAppearanceMotion>['layoutTransition']; onActivate: (entry: AlbumEntry) => void; onEnterSelectMode?: (key: string) => void
}) {
  const layout = FOLDER_CARD_LAYOUTS[level]
  const longPress = usePlaylistCardLongPress({ identity: album.key, disabled: false, selectMode, onEnterSelectMode })
  const artistStyle = level === 0
    ? { '--folder-card-width': '100%', '--folder-cover-width': 'min(280px, 100%)', '--folder-cover-height': 'auto', '--folder-title-size': '32px', '--folder-title-line': '40px' }
    : { '--folder-cover-width': `${Math.min(layout.coverWidth, layout.coverHeight)}px`, '--folder-cover-height': `${Math.min(layout.coverWidth, layout.coverHeight)}px` }
  return <Button variant="ghost" className={`folder-row album-card${artist ? ' artist-card' : ''}${year ? ' year-card' : ''}${genre ? ' genre-card' : ''}`} data-genre-key={genre ? album.key : undefined} data-year-key={year ? album.year ?? 'unknown' : undefined} data-artist-key={artist ? album.key : undefined} data-album-key={album.key} data-collection-key={album.key}
    data-song-key={album.coverSong?.key} data-cover-key={coverItem.key} data-folder-variant={layout.variant} data-folder-size={layout.size} data-folder-level={level}
    style={artist ? { ...layout.style, ...artistStyle } as React.CSSProperties : layout.style}
    aria-label={`${selectMode ? '选择' : '打开'}${genre ? '流派' : year ? '年份' : artist ? categoryLabel : '专辑'} ${album.name}`} aria-pressed={selectMode ? selected : undefined} onClick={event => { if (!longPress.consumeClick(event)) onActivate(album) }} onPointerDown={longPress.onPointerDown} onContextMenu={longPress.onContextMenu}>
    {layout.coverWidth ? <motion.span className="folder-cover" key={`cover:${projectionKey}`} layoutDependency={album.key} layoutId={sharedProjection ? `${identityPrefix}-cover:${album.key}` : undefined} layoutCrossfade transition={{ layout: transition }}>
      <ChosenArt artistName={artist ? album.name : undefined} track={!genre && !year ? (album.coverSong ?? album.songs[0])?.track : undefined} artKey={(artist ? identityPrefix : 'album') + ':' + album.key}><AlbumCover song={coverItem} store={store} artist={artist} /></ChosenArt>
      {selectMode && onEnterSelectMode && !artist ? <SongCardCheckbox /> : null}
    </motion.span> : null}
    <span className="folder-copy">
      <motion.span key={`title:${projectionKey}`} className="folder-name" title={album.name} layoutDependency={album.key} layout={sharedProjection ? 'position' : undefined} layoutId={sharedProjection ? `${identityPrefix}-name:${album.key}` : undefined} transition={{ layout: transition }}>{album.name}</motion.span>
      {year || genre ? <span className={genre ? "genre-card-meta" : "year-card-meta"}><span className={genre ? "genre-card-music" : "year-card-music"} style={{ maskImage: `url("${genre ? genreMusicNote : yearMusicNote}")` }} aria-hidden="true" /><span>{album.songs.length} | {clock(album.songs) ?? '读取中'}</span></span> : !artist && !titleOnly ? <span className="folder-parent-name" title={album.artist}>{album.artist}</span> : null}
    </span>
    {selectMode && onEnterSelectMode && (!layout.coverWidth || artist) ? <SongCardCheckbox /> : null}
  </Button>
})

const AlbumSong = memo(function AlbumSong({ item, store, current, canActivate, selected, selectMode, artworkVisible, showExtendedMetadata, onSelect, onPlay, onEnterSelectMode }: { item: AllSongsItem; store: AllSongsCoverStore; current: boolean; canActivate: boolean; selected: boolean; selectMode: boolean; artworkVisible: boolean; showExtendedMetadata: boolean; onSelect: (key: string) => void; onPlay: (key: string) => void; onEnterSelectMode?: (key: string) => void }) {
  const cover = useAllSongsCoverPresentation(store, item.key, item.trackId, item.sourcePath)
  const [failedSource, setFailedSource] = useState<string | undefined>()
  const coverUrl = cover?.src
  const handleCoverFailed = useCallback(() => setFailedSource(coverUrl), [coverUrl])
  return <PlaylistCard songKey={item.key} track={item.track} coverUrl={coverUrl} coverPresentation={cover} current={current}
    unavailable={!item.available} canSelectUnavailable canActivate={canActivate}
    selectMode={selectMode} showReorderHandle={!onEnterSelectMode} selected={selected} artworkVisible={artworkVisible} showExtendedMetadata={showExtendedMetadata}
    contentVisible contentRepresentative={false} contentShape={15} coverFailed={Boolean(coverUrl && failedSource === coverUrl)}
    onCoverFailed={handleCoverFailed} onActivate={onPlay} onToggleSelect={onSelect} onEnterSelectMode={onEnterSelectMode} />
})

export function AlbumLibraryPanel(props: Props) {
  const { playlist, librarySidebarOpen, onLibrarySidebarOpenChange, categoryId = 'album' } = props
  const library = playlist.library!
  const contributorLocation = contributorNavigation(library, categoryId).location
  const inDetail = categoryId === 'genre' ? library.genreLocation : categoryId === 'year' ? library.yearLocation
    : categoryId === 'album' ? library.albumLocation : contributorLocation
  // The root only displays a loading state while tag batches are arriving.
  // Detail scenes still need their current group for the hero and return path.
  const songs = !inDetail && library.allSongsMetadataStatus === 'loading' ? EMPTY : library.allSongs ?? EMPTY
  const allAlbums = useMemo(() => categoryId === 'year' || categoryId === 'album' ? albumEntries(songs) : [], [categoryId, songs])
  const albums = useMemo(() => {
    if (categoryId === 'year') return yearEntries(songs, yearEffectiveYears(songs, allAlbums))
    if (categoryId === 'album') return allAlbums
    if (categoryId === 'genre') return genreEntries(songs)
    return artistEntries(songs, categoryId)
  }, [songs, categoryId, allAlbums])
  const outerChrome = useContext(LibraryChromeTransitionContext)
  const outerPresent = useIsPresent()
  const route = categoryId === 'genre' ? genreRoute(library.genreLocation ?? null) : categoryId === 'year' ? yearRoute(library.yearLocation ?? null) : categoryId !== 'album' ? artistRoute(contributorLocation ?? null, categoryId as ContributorCategoryId) : library.albumLocation ? `tracks:album:${library.albumLocation}` : 'category:album'
  const [navigation, setNavigation] = useState({ route, internal: Boolean(inDetail) })
  const internal = navigation.internal || navigation.route !== route
  if (navigation.route !== route) setNavigation({ route, internal: true })
  const localChrome = useLibraryChromeTransition(route, false, `category:${categoryId}`)
  const chrome = { ...outerChrome, handoff: outerChrome.handoff || localChrome.handoff,
    overviewBoundary: outerPresent && internal ? false : outerChrome.overviewBoundary,
    offscreenReturn: outerPresent && internal ? localChrome.offscreenReturn : outerChrome.offscreenReturn,
    publishDetailVisibility: localChrome.publishDetailVisibility }
  const positions = useRef(new Map<string, number>())
  const overlayLibrary = { ...library,
    onOpenOverview: library.onOpenOverview ? () => { onLibrarySidebarOpenChange(false); library.onOpenOverview?.() } : undefined,
    onSelectCategory: library.onSelectCategory ? (categoryId: MediaLibraryCategoryId) => { onLibrarySidebarOpenChange(false); library.onSelectCategory?.(categoryId) } : undefined,
    onOpen: () => { onLibrarySidebarOpenChange(false); library.onOpen() },
    onSelect: (scope: string) => { onLibrarySidebarOpenChange(false); library.onSelect(scope) },
  }
  const sidebar = { playlistName: playlist.playlistName ?? '', trackCount: playlist.tracks.length, totalClock: null, onCurrentPlaylist: library.onOpen, library }
  return <motion.div className={`playlist-management album-library${categoryId !== 'album' ? ' artist-library' : ''}${categoryId === 'year' ? ' year-library' : ''}${categoryId === 'genre' ? ' genre-library' : ''}`} data-contributor-category={categoryId !== 'album' ? categoryId : undefined} inert={!outerPresent || undefined} aria-hidden={!outerPresent || undefined}>
    <PlaylistLibrarySidebar {...sidebar} />
    <Dialog open={librarySidebarOpen} onOpenChange={onLibrarySidebarOpenChange}><DialogContent id="playlist-library-overlay" showCloseButton={false} className="playlist-library-dialog" overlayClassName="playlist-library-backdrop" style={{ translate: '0 0' }} finalFocus={() => {
      const menu = document.getElementById('playlist-library-menu')
      return menu?.getClientRects().length ? menu : false
    }} aria-describedby={undefined}><DialogTitle className="sr-only">媒体库</DialogTitle><PlaylistLibrarySidebar {...sidebar} library={overlayLibrary} onCurrentPlaylist={() => { onLibrarySidebarOpenChange(false); library.onOpen() }} overlay /></DialogContent></Dialog>
    <LibraryChromeTransitionContext.Provider value={chrome}><AnimatePresence mode="sync" propagate>
      {outerPresent ? <AlbumScene key={route} {...props} albums={albums} allAlbums={allAlbums} positions={positions} /> : null}
    </AnimatePresence></LibraryChromeTransitionContext.Provider>
  </motion.div>
}

function AlbumScene({ albums: rootEntries, allAlbums, categoryId = 'album', playlist, allSongsCoverStore: store, searchRequestId = 0, controllerMode = 'movable', timelineInteraction, onOpenLibrarySettings, positions }: Props & { albums: readonly AlbumEntry[]; allAlbums: readonly AlbumEntry[]; positions: RefObject<Map<string, number>> }) {
  const library = playlist.library!
  const genreMode = categoryId === 'genre'
  const genreLocation = genreMode ? library.genreLocation : null
  const genreRoot = genreMode && !genreLocation
  const genreOverview = genreMode && genreLocation?.view === 'albums'
  const genreSongs = genreMode && genreLocation?.view === 'songs'
  const currentGenre = genreMode ? rootEntries.find(item => item.key === genreLocation?.genreKey) : undefined
  const changeGenreLocation = library.onGenreLocationChange
  const yearMode = categoryId === 'year'
  const artistMode = categoryId !== 'album' && !yearMode && !genreMode
  const selectionEnabled = categoryId === 'album' || categoryId === 'artist' || categoryId === 'album-artist' || categoryId === 'composer' || yearMode || genreMode
  const contributor = contributorNavigation(library, categoryId)
  const yearLocation = yearMode ? library.yearLocation : null
  const yearRoot = yearMode && !yearLocation
  const yearOverview = yearMode && yearLocation?.view === 'albums'
  const yearSongs = yearMode && yearLocation?.view === 'songs'
  const artistLocation = artistMode ? contributor.location : null
  const artistRoot = artistMode && !artistLocation
  const artistOverview = artistMode && artistLocation?.view === 'albums'
  const artistSongs = artistMode && artistLocation?.view === 'songs'
  const currentYear = yearMode && yearLocation ? rootEntries.find(item => item.year === yearLocation.year) : undefined
  const currentArtist = artistMode ? rootEntries.find(item => item.key === artistLocation?.artistKey) : undefined
  const albums = useMemo(() => {
    if (genreLocation) return genreLocation.view === 'songs' ? [] : genreAlbums(currentGenre)
    if (yearLocation) return yearLocation.view === 'songs' ? [] : yearAlbums(allAlbums, yearLocation.year)
    if (artistLocation) return artistLocation.view === 'songs' ? [] : artistAlbums(currentArtist)
    return rootEntries
  }, [genreLocation, currentGenre, yearLocation, allAlbums, artistLocation, currentArtist, rootEntries])
  const location = genreMode ? genreLocation?.view === 'album' ? genreLocation.albumKey : null : yearMode ? yearLocation?.view === 'album' ? yearLocation.albumKey : null : artistMode ? artistLocation?.view === 'album' ? artistLocation.albumKey : null : library.albumLocation
  const changeLocation = library.onAlbumLocationChange
  const changeArtistLocation = contributor.change
  const changeYearLocation = library.onYearLocationChange
  const detail = genreMode ? Boolean(genreLocation && genreLocation.view !== 'albums') : yearMode ? Boolean(yearLocation && yearLocation.view !== 'albums') : artistMode ? Boolean(artistLocation && artistLocation.view !== 'albums') : Boolean(location)
  const albumDetail = detail && !artistSongs && !yearSongs && !genreSongs
  const hasHero = detail || artistOverview || yearOverview || genreOverview
  const route = genreMode ? genreRoute(genreLocation ?? null) : yearMode ? yearRoute(yearLocation ?? null) : artistMode ? artistRoute(artistLocation ?? null, categoryId as ContributorCategoryId) : detail ? `tracks:album:${location}` : 'category:album'
  const categoryLabel = genreMode ? '流派' : yearMode ? '年份' : artistMode ? CONTRIBUTOR_LABELS[categoryId as ContributorCategoryId] : '专辑'
  const listLabel = genreRoot ? '流派' : yearRoot ? '年份' : artistRoot ? categoryLabel : '专辑'
  const category = genreMode ? { ...mediaLibraryCategories.find(item => item.id === 'genre')!, overviewIcon: genreIcon } : yearMode ? { ...mediaLibraryCategories.find(item => item.id === 'year')!, overviewIcon: yearIcon } : artistMode ? mediaLibraryCategories.find(item => item.id === categoryId)! : CATEGORY
  const identityPrefix = genreRoot ? 'genre' : genreMode ? `genre-album:${genreLocation?.genreKey}` : yearRoot ? 'year' : yearMode ? `year-album:${yearLocation?.year ?? 'unknown'}` : artistRoot ? categoryId : artistMode ? `${categoryId}-album:${currentArtist?.key}` : 'album'
  const heroPrefix = genreMode && genreLocation?.view !== 'album' ? 'genre' : yearMode && yearLocation?.view !== 'album' ? 'year' : artistMode && artistLocation?.view !== 'album' ? categoryId : identityPrefix
  const heroIdentity = genreMode && genreLocation?.view !== 'album' ? currentGenre?.key : yearMode && yearLocation?.view !== 'album' ? currentYear?.key : artistMode && artistLocation?.view !== 'album' ? currentArtist?.key : location
  const sortScope: YearSortScope = yearRoot || genreRoot ? 'root' : yearOverview || genreOverview ? 'albums' : yearSongs || genreSongs ? 'songs' : 'album-tracks'
  const [genreSort, setGenreSort] = useState<GenreSort>(() => readGenreSort(sortScope))
  const [optionsOpen, setOptionsOpen] = useState(false)
  const [rootOptions, setRootOptions] = useState(() => readCollectionRootListOptions(categoryId))
  const optionsTrigger = useRef<HTMLElement | null>(null)
  const updateRootOptions = (change: Partial<typeof rootOptions>) => {
    const next = { ...rootOptions, ...change }
    setRootOptions(next)
    writeCollectionRootListOptions(categoryId, next)
  }
  const appearance = useAppearanceMotion()
  const icons = useSystemIcons()
  const chrome = useContext(LibraryChromeTransitionContext)
  const dock = useContext(LibraryDockContext)
  const present = useIsPresent()
  const panelRef = useRef<HTMLElement>(null)
  const gridRef = useRef<HTMLDivElement>(null)
  const songsRef = useRef<HTMLDivElement>(null)
  const spaceRef = useRef<HTMLDivElement>(null)
  const albumSpaceRef = useRef<HTMLDivElement>(null)
  const albumListRef = useRef<HTMLDivElement>(null)
  const pendingAlbumFocus = useRef<string | null>(null)
  const pendingFocus = useRef<string | null>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const artworkRef = useRef<HTMLDivElement>(null)
  const actionsRef = useRef<HTMLDivElement>(null)
  const compactRef = useRef<HTMLDivElement>(null)
  const fallbackDock = useRef<HTMLElement>(null)
  const [heroOffscreen, setHeroOffscreen] = useState(false)
  const [actionsPassed, setActionsPassed] = useState(false)
  const [query, setQuery] = useState('')
  const [searchOpen, setSearchOpen] = useState(false)
  const [dismissedRequest, setDismissedRequest] = useState(searchRequestId)
  const [selectMode, setSelectMode] = useState(false)
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [departureCover, setDepartureCover] = useState<string>()
  const loading = library.allSongsMetadataStatus === 'loading' || (artistMode || yearMode || genreMode) && Boolean(library.isFolderRestorePending || library.isFolderRescanPending || library.isImportPending)
  const album = genreMode && genreLocation?.view !== 'album' ? currentGenre : yearMode && yearLocation?.view !== 'album' ? currentYear : artistMode && artistLocation?.view !== 'album' ? currentArtist : albums.find(item => item.key === location)
  const orderedAlbums = useMemo(() => !hasHero ? sortCollectionRoot(albums, categoryId, rootOptions) : albums, [albums, hasHero, categoryId, rootOptions])
  const visibleAlbums = useMemo(() => {
    if (loading || detail) return []
    const term = query.trim().toLocaleLowerCase()
    const matches = term ? orderedAlbums.filter(item => `${item.name} ${item.artist}`.toLocaleLowerCase().includes(term)) : orderedAlbums
    if (!hasHero) return matches
    if (genreMode) return sortGenreAlbums(matches, genreSort)
    return yearMode ? sortYearAlbums(matches, { field: 'name', direction: 'asc' }) : matches
  }, [orderedAlbums, query, loading, detail, hasHero, yearMode, genreMode, genreSort])
  const indexNames = useMemo(() => visibleAlbums.map(item => item.name), [visibleAlbums])
  const songs = album?.songs ?? EMPTY
  const visibleSongs = useMemo(() => {
    if (!detail) return EMPTY
    const term = query.trim().toLocaleLowerCase()
    const matches = term ? songs.filter(item => `${item.track.title} ${item.track.artist} ${item.track.album}`.toLocaleLowerCase().includes(term)) : songs
    return genreMode ? sortGenreSongs(matches, genreSort) : yearMode ? sortYearSongs(matches, { field: 'title', direction: 'asc' }) : matches
  }, [detail, songs, query, yearMode, genreMode, genreSort])
  const songIndexNames = useMemo(() => visibleSongs.map(item => item.track.title), [visibleSongs])
  const prefs = useLibraryPreferences()
  const candidates = useMemo(() => uniqueArtistSongs(detail ? (selectionEnabled && selectMode ? songs : visibleSongs).filter(item => !selectMode || selected.has(item.key)) : (selectionEnabled && selectMode ? orderedAlbums : visibleAlbums).filter(item => !selectMode || selected.has(item.key)).flatMap(item => item.songs)).filter(item => item.available), [selectionEnabled, detail, songs, orderedAlbums, visibleSongs, visibleAlbums, selectMode, selected])
  function shuffleCategory() {
    const mode = prefs['随机播放/分类项目随机播放']
    if (!detail && mode === '随机分类') {
      const groups = visibleAlbums.filter(item => !selectMode || selected.has(item.key))
      const group = groups[Math.floor(Math.random()*groups.length)]
      const entries = group?.songs.filter(song=>song.available).map(({scope,trackId})=>({scope,trackId}))
      if (entries?.length) library.onPlaySong?.(entries[0].scope,entries[0].trackId,entries)
      return
    }
    void library.onShufflePlay?.(candidates.map(({scope,trackId})=>({scope,trackId})))
  }
  const showSearch = searchOpen || searchRequestId > dismissedRequest
  const globalSearch = useLibrarySearch()
  const toggleSearch = useCallback(() => { if (globalSearch) { globalSearch(); return }; if (showSearch) setQuery(''); setSearchOpen(!showSearch); setDismissedRequest(searchRequestId) }, [showSearch, searchRequestId, globalSearch])
  const managementChrome = useCollectionManagementChrome(categoryId, present && !hasHero)
  const { atomicOverview, navigationMotion } = managementChrome
  const { offscreenEntry, sharedProjection, projectionKey, entryControls } = useCollectionEntryProjection(present, chrome.offscreenReturn)
  const { layout, announcement, selectLevel, flushTransition } = useCollectionLayout({ panelRef, gridRef, layouts: PLAYLIST_SONG_LAYOUTS,
    storageKey: genreMode ? `spmusic.genre-${sortScope}.layout-level.v1` : yearMode ? `spmusic.year-${sortScope}.layout-level.v1` : artistMode ? `spmusic.${categoryId}-${artistRoot ? 'root' : artistOverview ? 'albums' : 'tracks'}.layout-level.v1` : detail ? 'spmusic.album-tracks.layout-level.v1' : 'spmusic.albums.layout-level.v1', defaultLevel: !hasHero ? () => ROOT_LEVELS[categoryId] : detail ? detailLevel : () => 0,
    selectors: SELECTORS, gestureArea: 'panel', wheelGestureArea: 'panel', deferTransition: true, announce: next => `${categoryLabel}视图已切换为${next.label}` })
  const folderLayout = FOLDER_CARD_LAYOUTS[layout.level]
  const cardGridStyle = artistRoot && layout.level === 0 ? { ...folderLayout.style, '--folder-card-width': '310px' } : folderLayout.style
  const albumWindow = useAlbumRenderWindow(detail ? 0 : visibleAlbums.length, layout.level, panelRef, albumListRef, albumSpaceRef, { threshold: 24, measureKey: String(!hasHero && categoryId === 'album' && rootOptions.titleOnly) })
  useCollectionCardNavigation(albumListRef, panelRef, !hasHero && atomicOverview && !appearance.disabled,
    !loading && albumWindow.measured, present, navigationMotion.transition)
  const renderedAlbums = useMemo(() => visibleAlbums.slice(albumWindow.first, albumWindow.end), [visibleAlbums, albumWindow.first, albumWindow.end])
  const scrollToAlbum = (index: number) => {
    if (panelRef.current && albumSpaceRef.current) panelRef.current.scrollTop += albumSpaceRef.current.getBoundingClientRect().top - panelRef.current.getBoundingClientRect().top + Math.floor(index / albumWindow.columns) * albumWindow.stride
  }
  useLayoutEffect(() => {
    if (!pendingAlbumFocus.current) return
    const row = [...(albumListRef.current?.querySelectorAll<HTMLButtonElement>('[data-album-key]') ?? [])].find(node => node.dataset.albumKey === pendingAlbumFocus.current)
    if (row) { pendingAlbumFocus.current = null; row.focus({ preventScroll: true }) }
  }, [renderedAlbums])
  const layoutKey = `${route}:${layout.level}:${query}:${visibleSongs.length}:${showSearch}:${selectMode}:${loading}`
  const { controllerMotion, returnTransition } = useCollectionHeroMotion({ panelRef, dockRef: dock?.dockRef ?? fallbackDock,
    mode: controllerMode, seeking: (selectionEnabled ? selectMode : !hasHero && selectMode) || timelineInteraction === 'seeking' || timelineInteraction === 'previewing', layoutKey,
    controllerEnabled: present && (!dock || dock.activeRouteKey === `category:${categoryId}`), actionsPassed,
    rowSelector: '.album-song-slot' })
  const songWindow = useAllSongsRenderWindow(visibleSongs.length, layout, panelRef, songsRef, spaceRef, loading)
  useIdlePlaylistCollection(panelRef, present && (albumWindow.enabled || songWindow.enabled))
  const layoutWindowsReady = detail ? (!songWindow.enabled || songWindow.measured) : (!albumWindow.enabled || albumWindow.measured)
  useLayoutEffect(() => {
    if (layoutWindowsReady) flushTransition()
  }, [layout.level, layoutWindowsReady, flushTransition])
  const renderedSongs = useMemo(() => visibleSongs.slice(songWindow.first, songWindow.end), [visibleSongs, songWindow.first, songWindow.end])
  const jumpToSongIndex = (key: string, index: number | undefined) => {
    const panel = panelRef.current
    if (!panel) return
    if (key === 'top') { panel.scrollTop = 0; return }
    if (index === undefined) return
    if (songWindow.enabled && spaceRef.current) {
      panel.scrollTop += spaceRef.current.getBoundingClientRect().top - panel.getBoundingClientRect().top + Math.floor(index / songWindow.columns) * songWindow.stride
      return
    }
    const row = songsRef.current?.children.item(index)
    if (row) panel.scrollTop += row.getBoundingClientRect().top - panel.getBoundingClientRect().top - 8
  }
  const heroCover = hasHero ? album?.coverSong : undefined
  // The outgoing scene stops requesting artwork through useAllSongsWindow,
  // but its leased image must keep the same cache identity until unmount.
  const heroTier = useHeroTier(hasHero)
  const heroCoverItem = useMemo(
    () => hasHero && album ? collectionCover(album, heroPrefix, heroTier) : undefined,
    [hasHero, album, heroPrefix, heroTier],
  )
  const artistCoverItem = useMemo(() => currentArtist ? collectionCover(currentArtist, categoryId) : undefined, [currentArtist, categoryId])
  const entryCovers = useMemo(() => new Map(visibleAlbums.map(entry => [entry.key, {
    ...collectionCover(entry, identityPrefix), fairCandidateSearch: true,
  }])), [visibleAlbums, identityPrefix])
  // Small surfaces (the "all songs" tiles and the more-menu thumbnail) must NOT reuse the
  // hero item: with the hero at a high tier they would each pull a full-size image into a
  // 20–60 px box (plan C7). They keep an ordinary 256 item of their own.
  const heroThumbItem = useMemo(
    () => hasHero && album ? collectionCover(album, heroPrefix) : undefined,
    [hasHero, album, heroPrefix],
  )
  const showAllSongsTile = genreOverview || yearOverview || artistOverview
  useAllSongsCoverLease(store, heroCoverItem?.key)
  useAllSongsCoverLease(store, showAllSongsTile ? heroThumbItem?.key : undefined)
  useAllSongsCoverLease(store, present ? undefined : departureCover)
  const coverItems = useMemo(() => uniqueCovers([
    ...(heroCoverItem ? [heroCoverItem] : []),
    ...(showAllSongsTile && heroThumbItem ? [heroThumbItem] : []),
    ...(detail ? visibleSongs : [...entryCovers.values()]),
  ]), [heroCoverItem, showAllSongsTile, heroThumbItem, detail, visibleSongs, entryCovers])
  const renderedCovers = useMemo(() => uniqueCovers([
    ...(heroCoverItem ? [heroCoverItem] : []),
    ...(showAllSongsTile && heroThumbItem ? [heroThumbItem] : []),
    ...(layout.showArtwork ? detail ? renderedSongs : renderedAlbums.flatMap(item => entryCovers.get(item.key) ?? []) : []),
  ]), [heroCoverItem, showAllSongsTile, heroThumbItem, detail, layout.showArtwork, renderedSongs, renderedAlbums, entryCovers])
  useAllSongsWindow(coverItems, panelRef, panelRef, present, loading, store, layout.showArtwork ? 8 : 0, renderedCovers)
  const { sectionControls } = useCollectionDetailPresence(chrome.offscreenReturn, returnTransition, undefined, hasHero)
  useEffect(() => {
    if (!present || loading || library.isFolderRestorePending || library.isFolderRescanPending || library.isImportPending) return
    if (genreMode && genreLocation) {
      if (!currentGenre) changeGenreLocation?.(null)
      else if (genreLocation.view === 'album' && !album) changeGenreLocation?.({ genreKey: genreLocation.genreKey, view: 'albums' })
    } else if (yearMode && yearLocation) {
      if (!currentYear) changeYearLocation?.(null)
      else if (yearLocation.view === 'album' && !album) changeYearLocation?.({ year: yearLocation.year, view: 'albums' })
    } else if (artistMode && artistLocation) {
      if (!currentArtist) changeArtistLocation?.(null)
      else if (artistLocation.view === 'album' && !album) changeArtistLocation?.({ artistKey: artistLocation.artistKey, view: 'albums' })
    } else if (location && !album) changeLocation?.(null)
  }, [present, location, loading, library.isFolderRestorePending, library.isFolderRescanPending, library.isImportPending, album, changeLocation, artistMode, artistLocation, currentArtist, changeArtistLocation, yearMode, yearLocation, currentYear, changeYearLocation, genreMode, genreLocation, currentGenre, changeGenreLocation])
  // Restoring against an estimated spacer can clamp a deep return to an
  // earlier row. Restore once per scene, after the real extent is committed.
  const restoredRoute = useRef<string | null>(null)
  useLayoutEffect(() => {
    if (!panelRef.current || loading || !layoutWindowsReady || restoredRoute.current === route) return
    restoredRoute.current = route
    panelRef.current.scrollTop = positions.current.get(route) ?? 0
  }, [route, positions, loading, layoutWindowsReady])
  useCollectionHeroVisibility({ panelRef, artworkRef: hasHero ? artworkRef : managementChrome.toolbarRef,
    actionsRef: hasHero ? actionsRef : managementChrome.toolbarRef, compactActionsRef: compactRef, present,
    heroOffscreen, onHeroOffscreen: setHeroOffscreen, onActionsPassed: setActionsPassed,
    visibilityKey: layoutKey, routeKey: route, publishDetailVisibility: hasHero ? chrome.publishDetailVisibility : undefined })
  useLayoutEffect(() => { if (showSearch) searchRef.current?.focus() }, [showSearch])
  useLayoutEffect(() => {
    if (!pendingFocus.current) return
    const row = [...(songsRef.current?.querySelectorAll<HTMLButtonElement>('[data-song-key]') ?? [])].find(node => node.dataset.songKey === pendingFocus.current)
    if (row) { pendingFocus.current = null; row.focus({ preventScroll: true }) }
  }, [renderedSongs])
  const rebase = controllerMotion.rebase
  useLayoutEffect(() => { if (showSearch || (selectionEnabled ? selectMode : !hasHero && selectMode)) rebase({ reveal: true }) }, [showSearch, hasHero, selectMode, selectionEnabled, rebase])
  const goUp = () => genreMode ? changeGenreLocation?.(genreLocation && genreLocation.view !== 'albums' ? { genreKey: genreLocation.genreKey, view: 'albums' } : null) : yearMode ? changeYearLocation?.(yearLocation && yearLocation.view !== 'albums' ? { year: yearLocation.year, view: 'albums' } : null) : artistMode ? changeArtistLocation?.(artistLocation && artistLocation.view !== 'albums' ? { artistKey: artistLocation.artistKey, view: 'albums' } : null) : detail ? library.onAlbumLocationChange?.(null) : library.onOpenOverview?.()
  const goBack = () => genreRoot || yearRoot || artistRoot ? library.onOpenOverview?.() : goUp()
  const openEntry = (entry: AlbumEntry) => genreMode ? changeGenreLocation?.(genreRoot ? { genreKey: entry.key, view: 'albums' } : { genreKey: genreLocation!.genreKey, view: 'album', albumKey: entry.key }) : yearMode ? changeYearLocation?.(yearRoot ? { year: entry.year, view: 'albums' } : { year: yearLocation!.year, view: 'album', albumKey: entry.key }) : artistMode ? changeArtistLocation?.(artistRoot ? { artistKey: entry.key, view: 'albums' } : { artistKey: artistLocation!.artistKey, view: 'album', albumKey: entry.key }) : library.onAlbumLocationChange?.(entry.key)
  const toggleSelect = useCallback((key: string) => setSelected(previous => { const next = new Set(previous); if (next.has(key)) next.delete(key); else next.add(key); return next }), [])
  const enterSelectMode = useCallback((key: string) => { setSelectMode(true); setSelected(previous => new Set(previous).add(key)) }, [])
  const selectableKeys = useMemo(
    () => detail ? visibleSongs.map(item => item.key) : visibleAlbums.map(item => item.key),
    [detail, visibleSongs, visibleAlbums],
  )
  const picked = selected.size === 1 && !detail ? orderedAlbums.find(entry => selected.has(entry.key)) : undefined
  const pickedSong = detail && selected.size === 1 ? candidates[0] : undefined
  const imageAction = !detail && !yearRoot && !genreRoot
  const openArtwork = useArtContext(OpenArtwork)
  const heroEntry = albumDetail ? album : currentArtist
  const heroArt = heroEntry ? collectionArt(heroEntry, albumDetail ? 'album' : categoryId) : undefined
  const selectedSongKeys = useMemo(() => {
    if (selected.size === 0) return []
    return uniqueArtistSongs(detail ? songs.filter(item => selected.has(item.key)) : orderedAlbums.filter(item => selected.has(item.key)).flatMap(item => item.songs)).map(item => item.key)
  }, [selected, detail, songs, orderedAlbums])
  useLibraryDockBinding(`category:${categoryId}`, {
    searchOpen: showSearch, onSearchToggle: toggleSearch,
    controllerOffsetY: controllerMotion.offsetY, controllerHidden: selectionEnabled && selectMode ? false : controllerMotion.hidden,
    selection: selectionEnabled ? {
      scope: null, limitedActions: !detail, imageAction,
      getArt: imageAction && picked ? () => collectionArt(picked, artistRoot ? categoryId : 'album') : undefined,
      infoTrack: pickedSong ? { ...pickedSong.track, path: pickedSong.sourcePath } : undefined,
      shareTargets: candidates.length ? () => candidates.map(shareSong) : undefined, active: selectMode,
      count: selected.size, total: detail ? songs.length : albums.length,
      allSelected: selectableKeys.length > 0 && selectableKeys.every(key => selected.has(key)), canSelectAll: selectableKeys.length > 0,
      canPlay: Boolean(candidates.length && library.onPlaySong && !playlist.isOpenAudioDisabled && !loading), canCreatePlaylist: false,
      canDelete: Boolean(selectedSongKeys.length && library.onDeleteSongs && !playlist.isOpenAudioDisabled && !library.isDeletePending),
      canAddToPlaylist: Boolean(selectedSongKeys.length && library.onPreparePlaylistAdd && library.onAddToPlaylist && !playlist.isOpenAudioDisabled && !library.isDeletePending),
      onRange: () => setSelected(fillRange(selectableKeys, selected)),
      onAddToQueue: placement => library.onAddToQueue?.({ scope: null, songKeys: [...selectedSongKeys] }, placement) ?? false,
      onPrepareAddToPlaylist: () => library.onPreparePlaylistAdd?.({ scope: null, songKeys: Object.freeze([...selectedSongKeys]) }),
      onRefreshAddToPlaylist: library.onPreparePlaylistAdd, onAddToPlaylist: library.onAddToPlaylist,
      onRemoveFromPlaylist: library.onRemoveFromPlaylist, onCreateAddPlaylist: library.onCreateAddPlaylist, onOpenPlaylistTarget: library.onSelect,
      onPrepareDelete: () => library.onDeleteSongs && selectedSongKeys.length ? { scope: null, songKeys: Object.freeze([...selectedSongKeys]), canRemoveFromList: false } : undefined,
      onDelete: library.onDeleteSongs ? async (snapshot, mode) => {
        const result = await library.onDeleteSongs!(snapshot, mode)
        const succeeded = new Set(result.succeededKeys)
        const completed = new Set(albums.filter(item => selected.has(item.key) && item.songs.length > 0 && item.songs.every(song => succeeded.has(song.key))).map(item => item.key))
        setSelected(previous => new Set([...previous].filter(key => !succeeded.has(key) && !completed.has(key))))
        return result
      } : undefined,
      onSelectAll: () => setSelected(previous => {
        const next = new Set(previous), all = selectableKeys.length > 0 && selectableKeys.every(key => next.has(key))
        for (const key of selectableKeys) { if (all) next.delete(key); else next.add(key) }
        return next
      }),
      onClear: () => setSelected(new Set()), onExit: () => { setSelectMode(false); setSelected(new Set()) }, onPlay: () => play(),
    } : undefined,
  })
  const play = (key?: string) => {
    const entries = key ? visibleSongs.filter(item => item.available) : candidates
    const target = key ? entries.find(item => item.key === key) : entries[0]
    if (!target || loading || playlist.isOpenAudioDisabled) return
    let categoryContext: PlaybackCategoryContext | undefined
    const isCollectionLevel = artistSongs || artistOverview || genreSongs || genreOverview || yearSongs || yearOverview
    const activeCategory = isCollectionLevel
      ? (genreMode ? currentGenre : yearMode ? currentYear : currentArtist)
      : album
    if ((detail || isCollectionLevel) && activeCategory && !query.trim() && !(selectionEnabled && selectMode)) {
      if (!isCollectionLevel && (artistMode || genreMode || yearMode)) {
        const activeParent = genreMode ? currentGenre : yearMode ? currentYear : currentArtist
        const sortedRoots = sortCollectionRoot(rootEntries, categoryId, rootOptions)
        const categories = sortedRoots.flatMap(parent => {
          const childAlbums = genreMode
            ? sortGenreAlbums(genreAlbums(parent), genreSort)
            : yearMode
            ? sortYearAlbums(yearAlbums(allAlbums, parent.year), { field: 'name', direction: 'asc' })
            : artistAlbums(parent)
          return childAlbums.map(childAlbum => {
            const key = `${parent.key}\u0000${childAlbum.key}`
            const isCurrentSlice = Boolean(activeParent && parent.key === activeParent.key && childAlbum.key === activeCategory.key)
            const baseSongs = isCurrentSlice
              ? entries
              : (() => {
                  const available = uniqueArtistSongs(childAlbum.songs).filter(item => item.available)
                  return genreMode
                    ? sortGenreSongs(available, genreSort)
                    : yearMode
                    ? sortYearSongs(available, { field: 'title', direction: 'asc' })
                    : available
                })()
            return {
              key,
              name: childAlbum.name,
              groupKey: parent.key,
              selection: { kind: 'all-songs' as const, entries: baseSongs.map(({ scope, trackId }) => ({ scope, trackId })) },
            }
          })
        }).filter(slice => slice.selection.entries.length > 0)
        const currentCategoryKey = activeParent ? `${activeParent.key}\u0000${activeCategory.key}` : ''
        if (categories.length >= 2 && categories.some(slice => slice.key === currentCategoryKey)) {
          categoryContext = { categories, currentCategoryKey }
        }
      } else {
        const siblingList = sortCollectionRoot(rootEntries, categoryId, rootOptions)
        const categories = siblingList.map(entry => {
          const sliceEntries = (entry.key === activeCategory.key ? entries : uniqueArtistSongs(entry.songs).filter(item => item.available))
            .map(({ scope, trackId }) => ({ scope, trackId }))
          return { key: entry.key, name: entry.name, selection: { kind: 'all-songs' as const, entries: sliceEntries } }
        }).filter(slice => slice.selection.entries.length > 0)
        if (categories.length >= 2 && categories.some(slice => slice.key === activeCategory.key)) {
          categoryContext = { categories, currentCategoryKey: activeCategory.key }
        }
      }
    }
    library.onPlaySong?.(target.scope, target.trackId, entries.map(({ scope, trackId }) => ({ scope, trackId })), undefined, undefined, categoryContext)
  }
  const playRef = useRef(play)
  useLayoutEffect(() => { playRef.current = play })
  const handlePlaySong = useCallback((key: string) => { playRef.current(key) }, [])
  const activateAlbumRef = useRef<(entry: AlbumEntry) => void>(() => {})
  useLayoutEffect(() => {
    activateAlbumRef.current = (entry: AlbumEntry) => {
      if (selectMode) toggleSelect(entry.key)
      else {
        setDepartureCover(entryCovers.get(entry.key)?.key)
        openEntry(entry)
      }
    }
  })
  const handleActivateAlbum = useCallback((entry: AlbumEntry) => { activateAlbumRef.current(entry) }, [])
  const toggleSelection = () => { setSelectMode(!selectMode); setSelected(new Set()) }
  const renderMore = (rootToolbar = false) => <LibraryRootMenu categoryId={categoryId} library={library} rootToolbar={rootToolbar} onListOptions={trigger => { optionsTrigger.current = trigger; setOptionsOpen(true) }} />
  const menuCategoryId = categoryId
  const menuPinned = library.pinnedCategoryIds?.includes(menuCategoryId) ?? false
  const menuBusy = Boolean(library.isImportPending || library.isFolderRescanPending)
  const artistMenuActions: readonly PlaylistHeroMoreAction[] = [
    ...(genreMode ? [{ label: '重新排序', icon: sortIcon, onSelect: () => setOptionsOpen(true) }] : []),
    { label: '选择文件夹', icon: selectFoldersIcon, disabled: menuBusy || !library.onSelectFolders, onSelect: library.onSelectFolders },
    { label: '重新扫描', icon: rescanIcon, disabled: menuBusy || !library.onRescanFolders, onSelect: library.onRescanFolders },
    ...(heroArt && openArtwork ? [{ label: '封面', icon: coverIcon, onSelect: () => openArtwork(heroArt) }] : []),
    { label: menuPinned ? '取消侧栏置顶' : '在侧栏置顶', icon: pinIcon, disabled: !library.onToggleCategoryPin, pressed: menuPinned, onSelect: () => library.onToggleCategoryPin?.(menuCategoryId) },
    { label: '列表选项', icon: listOptionsIcon, flip: true, onSelect: genreMode ? () => setOptionsOpen(true) : undefined, description: '此分类的列表选项尚未接入，后续可在这里调整列表显示。' },
  ]
  const menuSongs = useMemo(
    () => genreMode ? genreOverview ? uniqueArtistSongs(albums.flatMap(item => item.songs)) : songs : yearMode ? yearOverview ? uniqueArtistSongs(albums.flatMap(item => item.songs)) : songs : artistMode ? currentArtist?.songs ?? EMPTY : songs,
    [genreMode, genreOverview, yearMode, yearOverview, artistMode, albums, currentArtist?.songs, songs],
  )
  const heroMore = hasHero ? <PlaylistHeroMoreMenu contextLabel={categoryLabel} title={genreMode ? albumDetail ? album?.name ?? '未知专辑' : currentGenre?.name ?? '未知流派' : yearMode ? albumDetail ? album?.name ?? '未知专辑' : currentYear?.name ?? '未知年份' : artistMode ? currentArtist?.name ?? `未知${categoryLabel}` : album?.name ?? '未知专辑'}
    count={menuSongs.length} totalClock={clock(menuSongs) ?? '读取中'} actions={artistMenuActions}
    artwork={<ChosenArt artKey={heroArt?.key} artistName={artistMode && !albumDetail ? heroEntry?.name : undefined} track={albumDetail || artistMode ? (heroEntry?.coverSong ?? heroEntry?.songs[0])?.track : undefined}><ArtistMenuArtwork item={artistMode ? artistCoverItem : heroThumbItem} store={store} /></ChosenArt>} /> : renderMore()
  const headerButtonsDisabled = prefs['列表/头部按钮'] === '已禁用'
  const bottomButtonsMode = prefs['列表/底部按钮']
  const showCompactActions = bottomButtonsMode !== '已禁用' && (actionsPassed || headerButtonsDisabled)
  const renderActions = (compact = false) => {
    if (!compact && headerButtonsDisabled) return null
    const visibleCompact = showCompactActions && present
    return <motion.div ref={compact ? compactRef : actionsRef}
    className={compact ? 'playlist-hero-actions playlist-controller-actions' : 'playlist-hero-actions'}
    role="group" aria-label={`${categoryLabel}歌曲操作`} data-selection-hidden={selectionEnabled && selectMode || undefined} aria-hidden={selectionEnabled && selectMode || compact && !visibleCompact || undefined} inert={selectionEnabled && selectMode || compact && !visibleCompact || undefined}
    data-actions-visible={compact ? String(visibleCompact) : undefined}
    variants={compact ? appearance.variants.controllerActions : undefined} initial={compact ? 'hidden' : false}
    animate={compact ? visibleCompact ? 'visible' : 'hidden' : undefined} transition={appearance.layoutTransition}
    style={compact ? { y: controllerMotion.offsetY, filter: bottomButtonsMode === '半透明' ? 'opacity(65%)' : undefined } : undefined}>
    <PlaylistActionButtons compact={compact} onBack={compact ? goBack : undefined}
      shuffle={{ ...getShuffleModePresentation('shuffle-all', icons), label: `随机播放${categoryLabel}歌曲` }}
      onShuffle={shuffleCategory}
      shuffleDisabled={playlist.isOpenAudioDisabled || loading || !candidates.length || !library.onShufflePlay}
      onPlay={() => play()} playDisabled={playlist.isOpenAudioDisabled || loading || !candidates.length || !library.onPlaySong}
      playbackLocked={playlist.isOpenAudioDisabled} searchOpen={showSearch} onSearch={toggleSearch}
      selectMode={selectMode} onSelect={toggleSelection} selectDisabled={!hasHero && !visibleAlbums.length} more={heroMore} />
  </motion.div>
  }
  return <>
    <motion.section ref={panelRef} className="playlist-management-content folder-hierarchy-content album-library-content" aria-label={categoryLabel}
      data-genre-collection-view={genreMode && !detail || undefined} data-song-view={(genreMode || yearMode) && detail || undefined} data-genre-view={genreMode ? genreRoot ? 'root' : genreLocation?.view : undefined} data-year-view={yearMode ? yearRoot ? 'root' : yearLocation?.view : undefined} data-album-key={location ?? ''} data-album-detail={albumDetail || undefined} data-navigation-key={route} data-has-hero={hasHero || undefined} data-artist-root={artistRoot || undefined} data-artist-view={artistLocation?.view} data-select-mode={selectMode || undefined}
      inert={!present || undefined} aria-hidden={!present || undefined} onScroll={event => { if (present) positions.current.set(route, event.currentTarget.scrollTop) }}
      variants={offscreenEntry && present ? appearance.libraryNavigation.detailReturn.incoming : chrome.offscreenReturn ? appearance.libraryNavigation.detailReturn.outgoing : appearance.variants.backdrop}
      transition={offscreenEntry ? appearance.libraryNavigation.transition : !hasHero && managementChrome.atomicOverview ? { duration: 0 } : returnTransition}
      initial={!hasHero && managementChrome.atomicOverview ? false : 'initial'} animate={present && offscreenEntry ? entryControls : hasHero ? sectionControls : 'animate'}
      exit={hasHero ? undefined : managementChrome.atomicOverview ? 'animate' : 'exit'} tabIndex={-1}>
      {hasHero ? <CollectionHero className="album-hero" artworkRef={artworkRef} offscreen={heroOffscreen} localProjection={heroOffscreen || !sharedProjection}
        artworkLayoutId={!sharedProjection || heroOffscreen ? undefined : `${heroPrefix}-cover:${heroIdentity}`}
        titleLayoutId={!sharedProjection || heroOffscreen ? undefined : `${heroPrefix}-name:${heroIdentity}`} transition={returnTransition}
        songKey={heroCover?.key} coverKey={heroCoverItem?.key} artwork={<ChosenArt artKey={heroArt?.key} artistName={artistMode && !albumDetail ? heroEntry?.name : undefined} track={albumDetail || artistMode ? (heroEntry?.coverSong ?? heroEntry?.songs[0])?.track : undefined}><AlbumCover song={heroCoverItem} store={store} hero /></ChosenArt>}
        category={<Button className="playlist-hero-category" size="sm" variant="ghost" aria-label={`返回${genreOverview ? '流派' : genreMode ? currentGenre?.name ?? '流派' : yearOverview ? '年份' : yearMode ? currentYear?.name ?? '年份' : artistOverview ? categoryLabel : artistMode ? currentArtist?.name ?? categoryLabel : '专辑'}`} onClick={goBack}><CollectionReturnIcon data-icon="inline-start" aria-hidden="true" />{genreOverview ? '流派' : genreMode ? currentGenre?.name ?? '流派' : yearOverview ? '年份' : yearMode ? currentYear?.name ?? '年份' : artistOverview ? categoryLabel : artistMode ? currentArtist?.name ?? categoryLabel : '专辑'}</Button>}
        title={genreSongs ? '所有流派歌曲' : yearSongs ? '所有年份歌曲' : artistSongs ? `所有${categoryLabel}歌曲` : album?.name ?? categoryLabel} extraMetadata={album?.artist ? <p className="playlist-hero-meta collection-hero-parent-meta">{album.artist}</p> : undefined}
        metadata={prefs['列表/顶部显示信息'] === false ? undefined : genreSongs ? <p className="playlist-hero-meta"><span className="artist-songs-meta-icon" style={{ maskImage: `url("${artistSongsMusicNote}")` }} aria-hidden="true" />{songs.length} 首歌曲</p> : yearSongs ? <p className="playlist-hero-meta">{currentYear?.name} · {songs.length} 首歌曲{clock(songs) ? ` | ${clock(songs)}` : ''}</p> : artistSongs ? <p className="playlist-hero-meta"><span className="artist-songs-meta-icon" style={{ maskImage: `url("${artistSongsMusicNote}")` }} aria-hidden="true" />{songs.length} 首歌曲</p>
          : <p className="playlist-hero-meta">{albumDetail ? <span className="album-detail-meta-icon" style={{ maskImage: `url("${artistSongsMusicNote}")` }} aria-hidden="true" /> : <icons.music aria-hidden="true" />}{songs.length}{clock(songs) ? ` | ${clock(songs)}` : ''}{albumDetail && album?.year != null ? ` | ${album.year}` : ''}</p>} actions={renderActions()} /> : null}
      <div ref={gridRef} data-layout-level={layout.level} data-layout-flow={layout.flow} data-layout-artwork={layout.showArtwork} style={layout.style}>
        {!hasHero ? <CollectionManagementHeader category={category} chrome={managementChrome} trailing={!loading && visibleAlbums.length ? <span className="library-header-count">{visibleAlbums.length} 项</span> : undefined} sharedProjection={sharedProjection} onOverview={goBack} returnTransition={returnTransition} more={renderMore(true)} hideActions={selectionEnabled && selectMode}
          actions={{ shuffleLabel: `随机播放${categoryLabel}歌曲`, onShuffle: shuffleCategory,
            shuffleDisabled: playlist.isOpenAudioDisabled || loading || !candidates.length || !library.onShufflePlay,
            playLabel: `播放${categoryLabel}歌曲`, onPlay: () => play(), playDisabled: playlist.isOpenAudioDisabled || loading || !candidates.length || !library.onPlaySong,
            playbackLocked: playlist.isOpenAudioDisabled, searchLabel: `搜索${categoryLabel}和歌曲`, searchOpen: showSearch, onSearch: toggleSearch,
            selectMode, selectDisabled: !visibleAlbums.length, onSelect: toggleSelection, selectedCount: selected.size }} /> : null}
        {showSearch ? <motion.div className="playlist-management-search" variants={navigationMotion.chrome} initial={atomicOverview ? 'initial' : false} animate="animate" exit={atomicOverview ? 'exit' : 'animate'} transition={navigationMotion.transition}><Input ref={searchRef} type="search" aria-label={`搜索${categoryLabel}和歌曲`} placeholder={detail ? '搜索集合中的歌曲' : genreRoot ? '搜索流派' : artistRoot ? `搜索${categoryLabel}` : '搜索专辑或专辑作者'} value={query} onChange={event => setQuery(event.target.value)} onKeyDown={event => { if (event.key === 'Escape') { setQuery(''); setSearchOpen(false); setDismissedRequest(searchRequestId) } }} /></motion.div> : null}
        <span className="sr-only" role="status">{announcement}</span>
        {detail && selectMode && !selectionEnabled ? <p className="folder-selection-status" role="status">已选择 {selected.size} 项</p> : null}
        {genreOverview ? <Button variant="ghost" className="artist-all-songs genre-all-songs" data-song-key={heroCover?.key} data-cover-key={heroThumbItem?.key} disabled={loading || selectMode} onClick={() => changeGenreLocation?.({ genreKey: genreLocation!.genreKey, view: 'songs' })}><span className="artist-all-songs-cover" aria-hidden="true"><AlbumCover song={heroThumbItem} store={store} /></span><span className="artist-all-songs-copy"><span className="artist-all-songs-title">所有流派歌曲</span><span className="artist-song-count">{currentGenre?.songs.length ?? 0} 首歌曲</span></span></Button> : null}
        {yearOverview ? <Button variant="ghost" className="artist-all-songs year-all-songs" data-song-key={heroCover?.key} data-cover-key={heroThumbItem?.key} disabled={loading || selectMode} onClick={() => changeYearLocation?.({ year: yearLocation!.year, view: 'songs' })}><span className="artist-all-songs-cover" aria-hidden="true"><AlbumCover song={heroThumbItem} store={store} /></span><span className="artist-all-songs-copy"><span className="artist-all-songs-title">所有年份歌曲</span><span className="artist-song-count">{currentYear?.songs.length ?? 0} 首歌曲</span></span></Button> : null}
        {artistOverview ? <Button variant="ghost" className="artist-all-songs" data-song-key={heroCover?.key} data-cover-key={heroThumbItem?.key} disabled={loading || selectMode}
          onClick={() => changeArtistLocation?.({ artistKey: artistLocation!.artistKey, view: 'songs' })}>
          <span className="artist-all-songs-cover" aria-hidden="true"><AlbumCover song={heroThumbItem} store={store} artist /></span>
          <span className="artist-all-songs-copy"><span className="artist-all-songs-title">所有{categoryLabel}歌曲</span>
            <span className="artist-song-count"><span className="artist-all-songs-music" style={{ maskImage: `url("${artistMusicNote}")` }} aria-hidden="true" /><span>{currentArtist?.songs.length ?? 0} 首歌曲</span></span>
          </span>
        </Button> : null}
        {loading ? <MotionEmpty className="playlist-management-empty" variants={navigationMotion.chrome} initial={atomicOverview ? 'initial' : false} animate="animate" exit={atomicOverview ? 'exit' : 'animate'} transition={navigationMotion.transition}><EmptyHeader><EmptyTitle>正在读取{categoryLabel}</EmptyTitle><EmptyDescription>正在读取曲库中的{categoryLabel}标签。</EmptyDescription></EmptyHeader></MotionEmpty>
          : !detail ? <div ref={albumSpaceRef} className={genreMode ? 'genre-collection-space' : undefined} style={albumWindow.spaceStyle}><div ref={albumListRef} onKeyDown={event => {
            if (!albumWindow.enabled || event.key !== 'Tab') return
            const row = (event.target as HTMLElement).closest<HTMLElement>('[data-album-key]')
            if (!row) return
            const next = visibleAlbums.findIndex(item => item.key === row.dataset.albumKey) + (event.shiftKey ? -1 : 1)
            if (next < 0 || next >= visibleAlbums.length || next >= albumWindow.first && next < albumWindow.end) return
            event.preventDefault(); pendingAlbumFocus.current = visibleAlbums[next].key; scrollToAlbum(next)
          }} className="folder-directory-list album-list" aria-label={`${listLabel}列表`} data-folder-flow={folderLayout.flow} data-folder-level={layout.level} style={{ ...cardGridStyle, ...albumWindow.gridStyle }}>
            {renderedAlbums.map(item => <div key={item.key} style={{ minWidth: 0, transformOrigin: 'left top' }}><AlbumCard album={item} coverItem={entryCovers.get(item.key)!} store={store} level={layout.level} sharedProjection={sharedProjection} projectionKey={projectionKey} transition={returnTransition} selected={selected.has(item.key)} selectMode={selectMode}
              genre={genreRoot} year={yearRoot} artist={artistRoot} titleOnly={!hasHero && categoryId === 'album' && rootOptions.titleOnly} categoryLabel={categoryLabel} identityPrefix={identityPrefix} onEnterSelectMode={selectionEnabled ? enterSelectMode : undefined} onActivate={handleActivateAlbum} /></div>)}
          </div></div> : <div ref={spaceRef} className={genreMode || yearMode ? 'album-song-space' : undefined} style={songWindow.spaceStyle}>
            <div ref={songsRef} className="playlist-grid folder-songs album-songs" data-layout-level={layout.level} data-layout-flow={layout.flow} data-layout-columns={layout.columns} style={{ ...layout.style, ...songWindow.gridStyle }} onKeyDown={event => {
              if (!songWindow.enabled || event.key !== 'Tab') return
              const row = (event.target as HTMLElement).closest<HTMLElement>('[data-song-key]')
              if (!row) return
              let next = visibleSongs.findIndex(item => item.key === row.dataset.songKey) + (event.shiftKey ? -1 : 1)
              while (next >= 0 && next < visibleSongs.length && !selectMode && (!visibleSongs[next].available || playlist.isOpenAudioDisabled)) next += event.shiftKey ? -1 : 1
              if (next < 0 || next >= visibleSongs.length || next >= songWindow.first && next < songWindow.end || !panelRef.current || !spaceRef.current) return
              event.preventDefault(); pendingFocus.current = visibleSongs[next].key
              panelRef.current.scrollTop += spaceRef.current.getBoundingClientRect().top - panelRef.current.getBoundingClientRect().top + Math.floor(next / songWindow.columns) * songWindow.stride
            }}>{renderedSongs.map(item => <div key={item.key} className="folder-song-slot album-song-slot" data-collection-key={item.key}><AlbumSong item={item} store={store} current={playlist.currentTrackId === item.trackId} canActivate={!playlist.isOpenAudioDisabled} selected={selected.has(item.key)} selectMode={selectMode} artworkVisible={layout.showArtwork} showExtendedMetadata={layout.flow !== 'tile'} onSelect={toggleSelect} onPlay={handlePlaySong} onEnterSelectMode={selectionEnabled ? enterSelectMode : undefined} /></div>)}</div>
          </div>}
        {!loading && (detail ? !visibleSongs.length : !visibleAlbums.length) ? <MotionEmpty className="playlist-management-empty" variants={navigationMotion.chrome} initial={atomicOverview ? 'initial' : false} animate="animate" exit={atomicOverview ? 'exit' : 'animate'} transition={navigationMotion.transition}><EmptyHeader><EmptyTitle>{query ? `没有匹配的${artistRoot || genreRoot || yearRoot ? categoryLabel : detail ? '歌曲' : '专辑'}` : detail ? '集合中没有歌曲' : `暂无${categoryLabel}`}</EmptyTitle><EmptyDescription>{query ? '尝试其他名称，或清空搜索。' : `选择音乐文件夹后，按歌曲的${categoryLabel}标签浏览。`}</EmptyDescription></EmptyHeader>{!detail && !query ? <Button onClick={library.onSelectFolders} disabled={library.isImportPending || library.isFolderRestorePending}>选择文件夹</Button> : null}</MotionEmpty> : null}
      </div>
    </motion.section>
    {!detail && !yearRoot && present && (hasHero || rootOptions.sort === 'name' && !rootOptions.descending) ? <CollectionQuickIndex panelRef={panelRef} names={indexNames} label={listLabel} itemSelector=".album-card[data-album-key]" onJump={albumWindow.enabled ? (key, index) => { if (key === 'top') { if (panelRef.current) panelRef.current.scrollTop = 0 } else if (index !== undefined) scrollToAlbum(index) } : undefined} /> : null}
    {(yearSongs || genreSongs || (artistSongs && (categoryId === 'artist' || categoryId === 'album-artist'))) && present && !loading ? <CollectionQuickIndex panelRef={panelRef} names={songIndexNames} label="歌曲" onJump={jumpToSongIndex} /> : null}
    {!hasHero && present ? <LibraryListOptionsDialog categoryLabel={categoryLabel} open={optionsOpen} onOpenChange={setOptionsOpen} finalFocus={optionsTrigger}
      onOpenSettings={() => { setOptionsOpen(false); onOpenLibrarySettings?.(optionsTrigger.current) }}
      sort={{ options: COLLECTION_ROOT_SORT_OPTIONS[categoryId], value: rootOptions.sort, onChange: sort => updateRootOptions({ sort }), descending: rootOptions.descending, onDescendingChange: descending => updateRootOptions({ descending }) }}
      titleOnly={categoryId === 'album' ? { checked: rootOptions.titleOnly, onChange: titleOnly => updateRootOptions({ titleOnly }) } : undefined}
      layoutLevel={layout.level} onLayoutChange={level => selectLevel(level, { animate: true })} /> : null}
    {genreMode && hasHero ? <Dialog open={optionsOpen} onOpenChange={setOptionsOpen}><DialogContent aria-describedby={undefined}>
      <DialogHeader><DialogTitle>流派 · 列表选项</DialogTitle></DialogHeader>
      <FieldGroup>
        <Field><FieldLabel>排序方式</FieldLabel><Select value={genreSort.field} items={GENRE_SORT_FIELDS[sortScope]} onValueChange={field => { if (field) { const next = { ...genreSort, field }; setGenreSort(next); writeGenreSort(sortScope, next) } }}><SelectTrigger aria-label="排序方式"><SelectValue /></SelectTrigger><SelectContent><SelectGroup>{GENRE_SORT_FIELDS[sortScope].map(field => <SelectItem key={field.value} value={field.value}>{field.label}</SelectItem>)}</SelectGroup></SelectContent></Select></Field>
        <Field><FieldLabel>排序方向</FieldLabel><Select value={genreSort.direction} items={[{ value: 'asc', label: '升序' }, { value: 'desc', label: '降序' }]} onValueChange={direction => { if (direction === 'asc' || direction === 'desc') { const next = { ...genreSort, direction }; setGenreSort(next); writeGenreSort(sortScope, next) } }}><SelectTrigger aria-label="排序方向"><SelectValue /></SelectTrigger><SelectContent><SelectGroup><SelectItem value="asc">升序</SelectItem><SelectItem value="desc">降序</SelectItem></SelectGroup></SelectContent></Select></Field>
        <Field><FieldLabel>列表布局</FieldLabel><Select value={String(layout.level)} items={PLAYLIST_SONG_LAYOUTS.map((item, index) => ({ value: String(index), label: item.label }))} onValueChange={level => { if (level !== null) selectLevel(Number(level)) }}><SelectTrigger aria-label="列表布局"><SelectValue /></SelectTrigger><SelectContent><SelectGroup>{PLAYLIST_SONG_LAYOUTS.map((item, index) => <SelectItem key={index} value={String(index)}>{item.label}</SelectItem>)}</SelectGroup></SelectContent></Select></Field>
      </FieldGroup><DialogFooter><Button onClick={() => setOptionsOpen(false)}>完成</Button></DialogFooter>
    </DialogContent></Dialog> : null}
    {renderActions(true)}
  </>
}

