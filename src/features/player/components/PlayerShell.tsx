import { usePlayerEvent } from '../hooks/usePlayerEvent'
import { ArtworkProvider } from './ArtworkPicker'
import type { TrackRating, TrackFeedback } from '../model/playerTypes'
import type { RatingMode } from '../model/trackRating'
import { updateTrackRating } from '../model/trackRatingStorage'
import { ShareTracks, type ShareTarget } from '../hooks/shareTracks'
import { shareAudio } from '../services/audioCommands'
import { OpenTrackInfo, type InfoTarget } from '../hooks/openTrackInfo'
import { TrackInfoDialog, type InfoLink } from './TrackInfoDialog'
import { genreEntries } from '../model/genreLibrary'
import { flatFolderEntries, folderPath, sortedFolderSongs } from '../model/folderHierarchy'
import { compareByQuickIndex } from '../model/quickIndex'
import { highestRatedSongs, lowestRatedSongs } from '../model/highestRated'
import { mostPlayedSongs, readMostPlayedOptions, writeMostPlayedOptions, isMostPlayedOptions, type MostPlayedOptions } from '../model/mostPlayed'
import { isStreamSource, sortStreamSongs, STREAM_SORTS, STREAMS_SCOPE, type StreamSort } from '../model/streams'
import { longTracksSongs, readLongTracksMinDurationMs, writeLongTracksMinDurationMs, isLongTracksMinDurationMs } from '../model/longTracks'
import { albumEntries } from '../model/albumLibrary'
import { artistEntries } from '../model/artistLibrary'
import { physicalTrackPath } from '../model/playlistOccurrences'
import { insideFolder, parentFolder } from '../model/folderHierarchy'
import { resolveLibraryReturnLocation } from '../model/libraryReturnLocation'
import { recentlyAddedSongs } from '../model/recentlyAdded'
import { recentlyPlayedSongs } from '../model/recentlyPlayed'
import { useFolderMonitor } from '../hooks/useFolderMonitor'
import { useLibraryPreferences } from '../hooks/useLibraryPreferences'
import { categoryOptions } from '../model/libraryPreferences'
import { mediaLibraryCategories } from '../model/mediaLibraryCategories'
import type { MediaLibraryCategoryId, MediaLibraryRoute } from '@/features/player/model/mediaLibraryCategories'
import type { ArtistLocation } from '@/features/player/model/artistLibrary'
import type { GenreLocation } from '@/features/player/model/genreLibrary'
import type { YearLocation } from '@/features/player/model/yearLibrary'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { DevAudioToolsAvailability, DevAudioToolsSlot } from '@/features/player/components/DevAudioToolsSlot'
import { PlayerSurface } from '@/features/player/components/PlayerSurface'
import { useDuplicatePlayer } from '../hooks/useDuplicatePlayer'
import { collapseSongs, expandOrder } from '../model/duplicates'
import { playlistScope, useAudioPlayer } from '@/features/player/hooks/useAudioPlayer'
import { usePlaylistLibraryDurations } from '@/features/player/hooks/usePlaylistDuration'
import { readLayoutLevel } from '@/features/player/hooks/useCollectionLayout'
import {
  PLAYLIST_LAYOUT_STORAGE_KEY, PLAYLIST_SONG_LAYOUTS,
  defaultPlaylistSongLevel, estimatePlaylistOpeningTileCount,
} from '@/features/player/model/playlistSongLayouts'
import { useLibraryArtwork } from '@/features/player/hooks/useLibraryArtwork'
import { playlistDisplayName } from '@/features/player/model/audioTrackModel'
import { formatPlaylistDurationLabel } from '@/features/player/model/playlistDuration'
import { nonEmptyText, nonUrlStreamName, normalizeAudioSourcePath, pendingPlaylistTrackRow } from '@/features/player/model/playlistTrackSummary'
import type { AudioFolderTrackRef } from '@/features/player/services/audioCommands'
import type { Track } from '@/features/player/model/playerTypes'
import { readOnlyArtworkFallbackPaths, withReadOnlyArtworkFallback, type ReadOnlyArtworkRow } from '@/features/player/model/playlistArtworkFallback'
import { useGlobalShortcuts } from '@/features/shortcuts/hooks/useGlobalShortcuts'
import { useSystemTrayActions } from '../hooks/useSystemTrayActions'
import { useAiControlBridge } from '../hooks/useAiControlBridge'
import type { AllSongsItem, DevAudioToolsViewModel, PlayerUiViewModel, PlaylistArtworkDemand, PlaylistTrackItemViewModel, PlaylistAddRequest, PlaylistAddSnapshot } from '@/features/player/model/playerUiViewModel'
import { playlistArtworkKey } from '@/features/player/model/playlistArtworkStore'
import { readStartupPage } from '@/features/player/model/startupPageStorage'
import { readPlaybackSession } from '@/features/player/model/playbackSessionStorage'
import { hasSongSortOptions, playbackQueueOrigin, type PlaybackCategoryContext, type PlaybackQueueOrigin } from '@/features/player/model/playbackQueue'
import { sharePlaylistTrackRows } from '@/features/player/model/playlistTrackRows'
import { applyManualSongOrder } from '@/features/player/model/manualSongOrderStorage'
import { playlistArtworkRevision } from '@/features/player/model/playlistArtworkRevision'
import { readPinnedCategoryIds, writePinnedCategoryIds } from '@/features/player/model/librarySidebarPreferences'
import { folderSelectionPath, isDirectorySelected, isRootSelectionActive } from '@/features/player/model/folderSelection'

const EMPTY_KNOWN_DURATIONS: ReadonlyMap<string, number> = new Map()
const EMPTY_FALLBACK_SOURCE_PATHS: ReadonlySet<string> = new Set()

function streamPresentationRow(row: PlaylistTrackItemViewModel, descriptor?: AudioFolderTrackRef, root?: AudioFolderTrackRef, currentTrack?: Track | null): PlaylistTrackItemViewModel {
  const url = row.stream?.url ?? (descriptor && isStreamSource(descriptor) ? descriptor.sourcePath : undefined)
  if (!url) return row
  const stationName = nonEmptyText(root?.stationName) ?? nonEmptyText(descriptor?.stationName) ?? nonEmptyText(row.stream?.stationName)
  const title = nonUrlStreamName(root?.title) ?? nonUrlStreamName(descriptor?.title)
    ?? stationName ?? nonUrlStreamName(row.title) ?? nonUrlStreamName(descriptor?.fileName) ?? url
  // Programme authors belong to the current source, rather than its cached
  // library row. The same URL can have different row IDs in mixed playlists.
  const artist = currentTrack?.stream?.url === url && currentTrack.sourcePath === url
    ? nonEmptyText(currentTrack.artist) ?? '' : ''
  return { ...row, title, artist, album: '', category: 'stream', stream: { url, stationName },
    hasLocalArtwork: Boolean(row.coverImage || row.coverImageFallback || row.coverThumbnail) }
}

// Hidden lists still expose the full queue to navigation, but only the first
// row and the playing row supply visible artwork.
function projectPlaylistRows(
  rows: readonly PlaylistTrackItemViewModel[],
  indexes: readonly number[] | null,
  project: (row: PlaylistTrackItemViewModel) => PlaylistTrackItemViewModel,
) {
  if (!indexes) return rows.map(project)
  const result = rows.slice()
  for (const index of indexes) result[index] = project(rows[index])
  return result
}

// Merge layers can create new objects for every row even though only one cover
// changed. Preserve the final values by identity so PlaylistCard.memo can skip
// the other songs. State adjustment keeps this cache local to React renders.
function useStablePlaylistTrackRows(input: PlaylistTrackItemViewModel[], visible: boolean): PlaylistTrackItemViewModel[] {
  const [snapshot, setSnapshot] = useState<{ input: PlaylistTrackItemViewModel[]; rows: PlaylistTrackItemViewModel[] } | null>(null)
  // No mounted cards can benefit from row sharing while the full player
  // is open. Avoid a second render of the shell on every track change.
  if (!visible) {
    if (snapshot) setSnapshot(null)
    return input
  }
  if (snapshot?.input !== input) {
    const rows = snapshot ? sharePlaylistTrackRows(snapshot.rows, input) : input
    setSnapshot({ input, rows })
    return rows
  }
  return snapshot.rows
}

function initialTileCount() {
  const level = readLayoutLevel(PLAYLIST_LAYOUT_STORAGE_KEY, PLAYLIST_SONG_LAYOUTS.length, defaultPlaylistSongLevel())
  return estimatePlaylistOpeningTileCount(level)
}

// Keep the full view model available to consumers without eagerly sorting
// every other category on each metadata or duration update.
function lazySongList(select: () => AllSongsItem[]) {
  let cached: AllSongsItem[] | undefined
  return () => cached ??= select()
}

export function PlayerShell() {
  const [streamShuffleSeed] = useState(() => Math.random())
  const [streamSort, setStreamSort] = useState<StreamSort>(() => {
    try { const saved = localStorage.getItem('spmusic.streams.sort.v1'); return STREAM_SORTS.find(([key]) => key === saved)?.[0] ?? 'name' } catch { return 'name' }
  })
  useEffect(() => { try { localStorage.setItem('spmusic.streams.sort.v1', streamSort) } catch { /* Retain session order. */ } }, [streamSort])
  const [info, setInfo] = useState<(InfoTarget & { path: string }) | null>(null)
  const [queryRequest, setQueryRequest] = useState<{ text: string }>()
  const [isSearchOpen, setIsSearchOpen] = useState(false)
  const [moreNavigationTrackId, setMoreNavigationTrackId] = useState<string | null>(null)
  const [pendingTrackNavigation, setPendingTrackNavigation] = useState<{ trackId: string; sourcePath: string; target?: 'album' | 'folder' } | null>(null)
  const [mostPlayedOptions, setMostPlayedOptions] = useState(readMostPlayedOptions)
  const changeMostPlayedOptions = useCallback((value: MostPlayedOptions) => { if (isMostPlayedOptions(value)) setMostPlayedOptions(value) }, [])
  useEffect(() => { writeMostPlayedOptions(mostPlayedOptions) }, [mostPlayedOptions])
  const [longTracksMinDurationMs, setLongTracksMinDurationMs] = useState(readLongTracksMinDurationMs)
  const changeLongTracksMinDuration = useCallback((value: number) => {
    if (isLongTracksMinDurationMs(value)) setLongTracksMinDurationMs(value)
  }, [])
  useEffect(() => { writeLongTracksMinDurationMs(longTracksMinDurationMs) }, [longTracksMinDurationMs])
  const [pinnedCategoryIds, setPinnedCategoryIds] = useState(readPinnedCategoryIds)
  const toggleCategoryPin = useCallback((id: MediaLibraryCategoryId) => {
    setPinnedCategoryIds(previous => previous.includes(id) ? previous.filter(item => item !== id) : [...previous, id])
  }, [])
  const foldersPinnedInSidebar = pinnedCategoryIds.includes('folders')
  const toggleFoldersPin = useCallback(() => toggleCategoryPin('folders'), [toggleCategoryPin])
  useEffect(() => { writePinnedCategoryIds(pinnedCategoryIds) }, [pinnedCategoryIds])
  const [isPlaylistOpen, setIsPlaylistOpen] = useState(() => readStartupPage() !== 'player')
  // Restore only the saved playback source as the player's first return page.
  // Later navigation keeps its own destination throughout this session.
  const [libraryRoute, setLibraryRoute] = useState<MediaLibraryRoute>(() => {
    const startupPage = readStartupPage()
    if (startupPage === 'media-library') return { view: 'overview' }
    if (startupPage === 'all-songs') return { view: 'category', categoryId: 'songs' }
    if (startupPage === 'playlists') return { view: 'category', categoryId: 'playlists' }
    const saved = readPlaybackSession()
    const kind = playbackQueueOrigin(saved?.playlist.customPlaylist)?.kind
    return kind === 'queue' || kind === 'streams' || kind === 'lowest-rated' || kind === 'highest-rated' || kind === 'most-played' || kind === 'all-songs' || kind === 'recent-played' || kind === 'recent-added' || kind === 'long-tracks'
      ? { view: 'category', categoryId: kind === 'queue' ? 'queue' : kind === 'lowest-rated' ? 'lowest-rated' : kind === 'highest-rated' ? 'highest-rated' : kind === 'streams' ? 'streams' : kind === 'most-played' ? 'most-played' : kind === 'long-tracks' ? 'long-tracks' : kind === 'recent-added' ? 'recent-added' : kind === 'recent-played' ? 'recent-played' : 'songs' } : { view: 'tracks' }
  })
  const [flatFolderLocation, setFlatFolderLocation] = useState<{ rootPath: string; directoryPath: string } | null>(null)
  const [albumLocation, setAlbumLocation] = useState<string | null>(null)
  const [artistLocation, setArtistLocation] = useState<ArtistLocation>(null)
  const [albumArtistLocation, setAlbumArtistLocation] = useState<ArtistLocation>(null)
  const [composerLocation, setComposerLocation] = useState<ArtistLocation>(null)
  const [genreLocation, setGenreLocation] = useState<GenreLocation>(null)
  const [yearLocation, setYearLocation] = useState<YearLocation>(null)
  const [folderLocation, setFolderLocation] = useState<{ rootPath: string; directoryPath: string } | null>(null)
  const [playlistArtworkSettled, setPlaylistArtworkSettled] = useState(false)
  // While the player is in front, prepare its source list for the cover's
  // return path. The existing artwork lane keeps this work optional and bounded.
  const libraryPrefs = useLibraryPreferences()
  const rawPlayer = useAudioPlayer(isPlaylistOpen && libraryRoute.view === 'tracks', playlistArtworkSettled, !isPlaylistOpen)
  const player = useDuplicatePlayer(rawPlayer)
  const duplicatePaths = player.byPath
  useFolderMonitor(player.activeFolderPaths,player.libraryRestorePending || player.libraryImportPending || player.playlistRescanPending,
    player.rescanSelectedLibraryFolders,player.rescanPlaylists)
  const memoryTargetVisible = player.startupRestoreReady
    && (isSearchOpen || (isPlaylistOpen && (libraryRoute.view === 'tracks' || libraryRoute.view === 'category')))
  const committedFolderSettings = player.folderSelection.committed
  const [locationSettings, setLocationSettings] = useState(committedFolderSettings)
  if (locationSettings !== committedFolderSettings) {
    setLocationSettings(committedFolderSettings)
    if (committedFolderSettings) setFolderLocation(previous => {
      if (!previous) return previous
      const root = committedFolderSettings.roots.find(item => folderSelectionPath(item.path) === folderSelectionPath(previous.rootPath))
      if (!root || !isRootSelectionActive(root)) return null
      const base = folderSelectionPath(root.path)
      const current = folderSelectionPath(previous.directoryPath)
      if (current !== base && !current.startsWith(`${base}/`)) return null
      let relative = current === base ? '' : current.slice(base.length + 1)
      let directoryPath = previous.directoryPath.replace(/\\/g, '/').replace(/\/+$/, '')
      const visible = () => isDirectorySelected(root, relative) || root.directoryRules.some(rule => rule.selected
        && (!relative || folderSelectionPath(rule.relativePath).startsWith(`${relative}/`)))
      while (relative && !visible()) {
        relative = relative.includes('/') ? relative.slice(0, relative.lastIndexOf('/')) : ''
        directoryPath = directoryPath.slice(0, directoryPath.lastIndexOf('/'))
      }
      if (folderSelectionPath(directoryPath) === current) return previous
      return { ...previous, directoryPath: relative ? directoryPath : root.path }
    })
  }
  useGlobalShortcuts(player)
  useSystemTrayActions(player, libraryPrefs['行为/托盘图标'])
  useAiControlBridge({
    track: player.track,
    playing: player.playing,
    progress: player.progress,
    duration: player.duration,
    volume: player.volume,
    shuffleMode: player.shuffleMode,
    repeatMode: player.repeatMode,
    playlistName: player.playlistName,
    queueTracks: player.queueTracks,
    libraryFolderPlaylists: player.libraryFolderPlaylists,
    sessionPlaylists: player.sessionPlaylists,
    streamPlaylist: player.streamPlaylist,
    playlistTrackSummariesByScope: player.playlistTrackSummariesByScope,
    ratingsByTrackId: player.ratingsByTrackId,
    feedbackByTrackId: player.feedbackByTrackId,
    togglePlayback: player.togglePlayback,
    next: player.next,
    previous: player.previous,
    stopAudioPlayback: player.stopAudioPlayback,
    commitProgress: player.commitProgress,
    changeVolume: player.changeVolume,
    cycleShuffleMode: player.cycleShuffleMode,
    cycleRepeatMode: player.cycleRepeatMode,
    selectQueueTrack: player.selectQueueTrack,
    selectSessionPlaylistTrack: player.selectSessionPlaylistTrack,
    addToLibraryQueue: (paths, position) => {
      return player.addToLibraryQueue({ scope: null, songKeys: paths }, position)
    },
    clearLibraryQueue: () => {
      void player.clearLibraryQueue()
    },
    setTrackRating: (trackId, rating) => {
      player.setTrackRating(trackId, rating)
    },
    toggleTrackFeedback: (trackId, feedback) => {
      player.toggleTrackFeedback(trackId, feedback)
    },
    rescanSelectedLibraryFolders: async () => {
      await player.rescanSelectedLibraryFolders()
    },
    rescanPlaylists: async () => {
      await player.rescanPlaylists()
    },
    refreshStreams: async () => {
      await player.refreshStreams()
    },
    refreshAudioState: async () => {
      await player.refreshAudioState()
    },
    refreshEditedTrack: async (path) => {
      await player.refreshEditedTrack(path)
    },
    playlistScope,
  })
  const [isDevAudioToolsOpen, setIsDevAudioToolsOpen] = useState(false)
  const [selectedBrowsedScope, setBrowsedScope] = useState<string | null>(null)
  const [playlistEntryPosition, setPlaylistEntryPosition] = useState<NonNullable<PlayerUiViewModel['playlist']['entryPosition']> & { fromManagement?: boolean }>(() => ({
    requestId: 0,
    target: readStartupPage() === 'all-songs' ? 'top' : 'current-track',
  }))
  const librarySources = useMemo(() => [...player.libraryFolderPlaylists, ...player.sessionPlaylists, ...(player.streamPlaylist ? [player.streamPlaylist] : [])], [player.libraryFolderPlaylists, player.sessionPlaylists, player.streamPlaylist])
  const directoryModifiedAtMs = useMemo(() => {
    const dates = new Map<string, number>()
    for (const source of player.libraryFolderPlaylists) {
      for (const [path, date] of Object.entries(source.directoryModifiedAtMs ?? {})) dates.set(folderPath(path), date)
    }
    return dates
  }, [player.libraryFolderPlaylists])
  const requestedBrowsedScope = selectedBrowsedScope ?? player.playbackSourceScope
  const browsedPlaylist = librarySources.find((item) => playlistScope(item) === requestedBrowsedScope)
  const browsedScope = browsedPlaylist ? requestedBrowsedScope : null
  // A registered folder detail always consumes the selection projection, even
  // when an older direct-folder playback snapshot has the same scope.
  const missingLibrarySource = !browsedPlaylist && (selectedBrowsedScope !== null
    || (requestedBrowsedScope !== null && player.isLibraryFolderScope(requestedBrowsedScope)))
  const isBrowsingActive = (!browsedPlaylist && !missingLibrarySource)
    || (browsedPlaylist?.sourceKind !== 'folder' && browsedScope !== null && browsedScope === player.activePlaylistScope)
  const playbackSourcePlaylist = librarySources.find((item) => playlistScope(item) === player.playbackSourceScope)
  const warmSource = !isPlaylistOpen && player.startupRestoreReady && (player.playbackQueueKind !== 'streams' && player.playbackQueueKind !== 'all-songs' && player.playbackQueueKind !== 'recent-played' && player.playbackQueueKind !== 'recent-added' && player.playbackQueueKind !== 'long-tracks' && player.playbackQueueKind !== 'lowest-rated' && player.playbackQueueKind !== 'highest-rated' && player.playbackQueueKind !== 'most-played')
    && player.playbackSourceScope !== player.activePlaylistScope ? playbackSourcePlaylist ?? null : null
  const openingTiles = useMemo(() => {
    if (!isPlaylistOpen || libraryRoute.view !== 'tracks' || isBrowsingActive || playlistEntryPosition.target !== 'top' || playlistEntryPosition.fromManagement) return 0
    return initialTileCount()
  }, [isPlaylistOpen, libraryRoute.view, isBrowsingActive, playlistEntryPosition])
  const [playlistPickerOpen, setPlaylistPickerOpen] = useState(false)
  const { rows: libraryArtwork, artworkSource: libraryArtworkSource, setVisibleTrackIds: setLibraryVisibleTrackIds, retainSourcePaths: retainLibrarySourcePaths, prepareOpening } = useLibraryArtwork(librarySources,
    isPlaylistOpen && libraryRoute.view === 'tracks' && !isBrowsingActive ? browsedPlaylist ?? null : warmSource,
    isPlaylistOpen || playlistPickerOpen || Boolean(warmSource), warmSource ? player.track?.id : undefined, openingTiles)
  const artworkDetailPath = browsedPlaylist?.sourcePath
  const handleLibraryVisibleTrackIds = useCallback((trackIds: readonly string[], keepPersistentArtwork?: boolean, showArtwork?: boolean, demand?: PlaylistArtworkDemand) => {
    if (artworkDetailPath) setLibraryVisibleTrackIds(artworkDetailPath, trackIds, keepPersistentArtwork, showArtwork, demand)
  }, [artworkDetailPath, setLibraryVisibleTrackIds])
  const ensurePlaylistSummaries = player.ensurePlaylistSummaries
  const displayScope = isBrowsingActive ? player.activePlaylistScope : browsedScope
  const selectLibraryCategory = (categoryId: MediaLibraryCategoryId) => {
    setPlaylistArtworkSettled(false)
    setIsPlaylistOpen(true)
    setLibraryRoute({ view: 'category', categoryId })
    if (categoryId === 'folders') {
      const rootPath = player.activeFolderPaths[0]
      const source = player.libraryFolderPlaylists.find(item => folderPath(item.sourcePath) === folderPath(rootPath ?? ''))
      if (libraryPrefs['列表/文件夹层次结构直接显示根目录'] && player.activeFolderPaths.length === 1 && source) {
        let directoryPath = folderPath(rootPath)
        const parents = new Set(source.tracks.map(track => parentFolder(track.sourcePath)))
        const paths = source.directoryPaths?.map(folderPath) ?? []
        while (!parents.has(directoryPath)) {
          const children = paths.filter(path => path !== directoryPath && parentFolder(path) === directoryPath)
          if (children.length !== 1) break
          directoryPath = children[0]
        }
        setFolderLocation({rootPath,directoryPath})
      } else setFolderLocation(null)
    }
    if (categoryId === 'folder') setFlatFolderLocation(null)
    if (categoryId === 'album') setAlbumLocation(null)
    if (categoryId === 'artist') setArtistLocation(null)
    if (categoryId === 'album-artist') setAlbumArtistLocation(null)
    if (categoryId === 'composer') setComposerLocation(null)
    if (categoryId === 'year') setYearLocation(null)
    if (categoryId === 'genre') setGenreLocation(null)
    if (categoryId === 'songs' || categoryId === 'streams' || categoryId === 'most-played') setPlaylistEntryPosition((previous) => ({ requestId: previous.requestId + 1, target: 'top' }))
  }
  const openLibrary = () => selectLibraryCategory('playlists')
  const openLibraryOverview = () => {
    const home = categoryOptions()?.home
    const target = mediaLibraryCategories.find(item => item.label === home)
    if (target) return selectLibraryCategory(target.id)
    setPlaylistArtworkSettled(false)
    setIsPlaylistOpen(true)
    setLibraryRoute({ view: 'overview' })
  }
  const browsePlaylist = (scope: string) => {
    const target = librarySources.find(item => playlistScope(item) === scope)
    // On the management page the cover is already available. Let the detail
    // panel admit the measured window after its shared cover finishes expanding.
    const fromManagement = libraryRoute.view === 'category' && libraryRoute.categoryId === 'playlists'
    if (!fromManagement && target && (target.sourceKind === 'folder' || scope !== player.activePlaylistScope)) {
      prepareOpening(target, initialTileCount())
    }
    setPlaylistArtworkSettled(false)
    // Start the read-only tag pass in the same commit as the navigation, so the
    // detail page's first frame is already a loading state, never placeholder text.
    ensurePlaylistSummaries(scope)
    setPlaylistEntryPosition((previous) => ({ requestId: previous.requestId + 1, target: 'top', fromManagement }))
    setBrowsedScope(scope)
    setLibraryRoute({ view: 'tracks' })
    setIsPlaylistOpen(true)
  }
  // A browsed list that is not the active one started its pass above; keep a
  // safety net for restores and late scope changes (the call is idempotent).
  useEffect(() => {
    if (!isBrowsingActive && browsedScope) ensurePlaylistSummaries(browsedScope)
  }, [browsedScope, ensurePlaylistSummaries, isBrowsingActive])
  // Restored folders initially contain file names only. Prepare one folder at
  // a time while the overview is idle. A category can reuse the in-flight pass.
  useEffect(() => {
    if (!isPlaylistOpen || libraryRoute.view !== 'overview' || isSearchOpen ||
      player.libraryRestorePending || player.libraryImportPending || player.libraryStatus !== 'ready' ||
      !window.requestIdleCallback) return
    const pending = player.libraryFolderPlaylists.find(source => player.playlistSummaryStatusByScope[playlistScope(source)] !== 'ready')
    if (!pending) return
    const scope = playlistScope(pending)
    if (player.playlistSummaryStatusByScope[scope] === 'loading') return
    const idle = window.requestIdleCallback(() => ensurePlaylistSummaries(scope))
    return () => window.cancelIdleCallback(idle)
  }, [isPlaylistOpen, libraryRoute.view, isSearchOpen, player.libraryRestorePending, player.libraryImportPending,
    player.libraryStatus, player.libraryFolderPlaylists, player.playlistSummaryStatusByScope, ensurePlaylistSummaries])
  useEffect(() => {
    if (!pendingTrackNavigation && !isSearchOpen && (libraryRoute.view !== 'category' || !['queue', 'streams', 'songs', 'recent-played', 'recent-added', 'lowest-rated', 'highest-rated', 'most-played', 'long-tracks', 'bookmarks', 'folders', 'folder', 'album', 'artist', 'album-artist', 'composer', 'year', 'genre'].includes(libraryRoute.categoryId))) return
    for (const source of librarySources) ensurePlaylistSummaries(playlistScope(source))
  }, [pendingTrackNavigation, isSearchOpen, libraryRoute, librarySources, ensurePlaylistSummaries])
  const currentTrackId = player.track?.id ?? null
  const needsListRows = isPlaylistOpen || isSearchOpen || player.queueOpen
  // Hydration replaces queue summaries on rapid skips. Only the current
  // song needs positions, including repeated occurrences in the queue.
  const playingIndexes = useMemo(() => {
    if (currentTrackId === null) return undefined
    const indexes: number[] = []
    player.queueTracks.forEach((row, index) => {
      if (row.id === currentTrackId) indexes.push(index)
    })
    return indexes.length ? indexes : undefined
  }, [currentTrackId, player.queueTracks])
  const playingIndex = playingIndexes?.[0]
  const shellIndexes = useMemo(() => {
    if (!player.queueTracks.length) return []
    if (!playingIndexes) return [0]
    return playingIndexes[0] === 0 ? playingIndexes : [0, ...playingIndexes]
  }, [playingIndexes, player.queueTracks.length])
  const summariesByScope = player.playlistTrackSummariesByScope
  const queueDescriptors = useMemo(() => {
    const byId = new Map(player.playlistDurationTracks?.map(item => [item.id, item]))
    const sourcePathById = new Map<string, string>()
    for (const [id, item] of byId) sourcePathById.set(id, normalizeAudioSourcePath(item.sourcePath))
    return { byId, sourcePathById }
  }, [player.playlistDurationTracks])
  // Layering order: queue row < read-only tag summary < hydrated metadata <
  // windowed visual. The hydration pump stays authoritative for lyrics, cover
  // file paths, `hasLocalArtwork` and the exact duration.
  const activeSummaries = player.activePlaylistScope ? summariesByScope[player.activePlaylistScope] : undefined
  const rawPlaylistTracks = useMemo<PlaylistTrackItemViewModel[]>(() => {
    // `queueTracks` always describes the active scope, so its summaries come
    // from the active scope key and never from the list being browsed.
    const descriptors = queueDescriptors.byId
    const streams = new Map(player.streamPlaylist?.tracks.map(item => [item.id, item]))
    return projectPlaylistRows(player.queueTracks, needsListRows ? null : shellIndexes, (queueTrack) => {
      const summaryRow = activeSummaries?.[queueTrack.id]
      const metadata = player.playlistTrackMetadata[queueTrack.id]
      const windowedVisual = player.playlistTrackVisuals[queueTrack.id]
      const hydratedTrack = summaryRow || metadata || windowedVisual
        ? { ...queueTrack, ...summaryRow, ...metadata, ...windowedVisual }
        : queueTrack
      const currentTrack = player.track
      if (!currentTrack || queueTrack.id !== currentTrack.id) return streamPresentationRow(hydratedTrack, descriptors.get(queueTrack.id), streams.get(queueTrack.id), currentTrack)
      return {
        ...streamPresentationRow(hydratedTrack, descriptors.get(queueTrack.id), streams.get(queueTrack.id), currentTrack),
        ...(currentTrack.stream ? { title: currentTrack.title, album: '', stream: currentTrack.stream } : {}),
        durationSeconds: currentTrack.durationSeconds,
        fileExtension: currentTrack.fileExtension,
        coverTone: currentTrack.coverTone,
        hasLocalArtwork: Boolean(currentTrack.coverFilePath || currentTrack.coverImage || currentTrack.coverImageFallback),
        audioFormat: currentTrack.audioFormat,
      }
    })
  }, [needsListRows, shellIndexes, activeSummaries, player.playlistTrackMetadata, player.playlistTrackVisuals, player.queueTracks, player.track, queueDescriptors, player.streamPlaylist])
  // Browsing another session list reuses that scope's summary rows; until they
  // land, rows keep the filename title with an explicitly unknown artist/album
  // instead of the fabricated `本地音频` / playlist-name placeholder.
  const browsedUnavailableIds = useMemo(() => isBrowsingActive ? player.unavailableTrackIds
    : new Set(browsedPlaylist?.tracks.filter((item) => !item.available).map((item) => item.id)),
  [isBrowsingActive, player.unavailableTrackIds, browsedPlaylist])
  const singleTrackSource = player.currentAudioTrack?.sourcePath
  const durationSources = useMemo<readonly { sourcePath: string; id?: string; available?: boolean }[]>(() => player.playlistDurationTracks
    ?? (singleTrackSource ? [{ sourcePath: singleTrackSource }] : []), [player.playlistDurationTracks, singleTrackSource])
  const currentDurationMs = player.currentAudioTrack?.durationMs
  const durationScope = player.playlistDurationScope
  // Known durations of the active scope, derived only from that scope's own row
  // data (tag summary < hydration metadata < windowed visual) plus the current
  // track's raw duration. Nothing here is invented: a zero duration stays
  // unknown because the presentation mapper uses zero for "not hydrated".
  const activeKnownDurations = useMemo(() => {
    const known = new Map<string, number>()
    // Tag summaries have no duration, and artwork updates cannot change it.
    // Read the two authoritative lanes without indexing the entire row list.
    for (const source of durationSources) {
      if (source.available === false || !source.id) continue
      const duration = source.id === currentTrackId
        ? player.track?.durationSeconds
        : player.playlistTrackMetadata[source.id]?.durationSeconds
      // The presentation mapper uses zero for unknown raw durations. Positive
      // hydrated values are unambiguous; genuine zero needs the raw DTO below.
      if (duration != null && Number.isFinite(duration) && duration > 0) known.set(source.sourcePath, duration * 1000)
    }
    if (singleTrackSource && currentDurationMs != null && Number.isFinite(currentDurationMs) && currentDurationMs >= 0
      && !durationSources.some((source) => source.sourcePath === singleTrackSource && source.available === false)) known.set(singleTrackSource, currentDurationMs)
    return known
  }, [durationSources, currentTrackId, player.track?.durationSeconds, player.playlistTrackMetadata, singleTrackSource, currentDurationMs])
  // Known durations stay per scope and survive a scope switch. While a scope is
  // active, its rows hydrate exact durations; an inactive scope's tag summary
  // rows carry no duration by contract (`playlistTrackRowFromSummary` is always
  // 0), so the only truthful known values it can own are the ones it collected
  // while it was active. They are renamed with the scope so one scope's row data
  // can never complete another scope. `react-hooks/refs` forbids reading a ref
  // during render, so this uses React's documented "adjust state when the input
  // changes" form, which re-renders before committing.
  const libraryDurationSources = useMemo(() => librarySources.map((item) => ({
    scope: playlistScope(item), sources: item.tracks,
  })), [librarySources])
  const [knownScopeState, setKnownScopeState] = useState<Readonly<{
    scope: string
    known: ReadonlyMap<string, number>
    byScope: ReadonlyMap<string, ReadonlyMap<string, number>>
  }>>({ scope: '\u0000', known: EMPTY_KNOWN_DURATIONS, byScope: new Map() })
  if (knownScopeState.scope !== durationScope || knownScopeState.known !== activeKnownDurations) {
    // Keep every live scope (so a switch back reuses what it already learned)
    // and drop scopes of playlists that left the session.
    const liveScopes = new Set([durationScope, ...libraryDurationSources.map((item) => item.scope)])
    const byScope = new Map([...knownScopeState.byScope].filter(([key]) => liveScopes.has(key)))
    byScope.set(durationScope, activeKnownDurations)
    setKnownScopeState({ scope: durationScope, known: activeKnownDurations, byScope })
  }
  const knownDurationsByScope = knownScopeState.byScope
  const preferredDurationScopes = useMemo(() => isSearchOpen || libraryRoute.view === 'category' && ['queue', 'streams', 'songs', 'recent-played', 'recent-added', 'lowest-rated', 'highest-rated', 'most-played', 'long-tracks', 'bookmarks', 'folders', 'folder', 'album', 'artist', 'album-artist', 'composer', 'year', 'genre'].includes(libraryRoute.categoryId)
    ? (isSearchOpen ? librarySources : player.libraryFolderPlaylists).map(playlistScope)
    : displayScope ? [displayScope] : [],
  [isSearchOpen, libraryRoute, player.libraryFolderPlaylists, librarySources, displayScope])
  const durationData = usePlaylistLibraryDurations(durationSources, durationScope, libraryDurationSources, knownDurationsByScope, preferredDurationScopes)
  const playlistDurations = durationData.totals
  const playlistDuration = playlistDurations.get(durationScope)!
  const browsedDuration = browsedPlaylist ? playlistDurations.get(playlistScope(browsedPlaylist))!
    : missingLibrarySource ? { status: 'ready' as const, totalSeconds: 0, detail: undefined } : playlistDuration
  // The queue and the playlist page must agree about a song, so the read-only
  // library artwork is layered onto the shared active rows. It only fills what
  // the active metadata/visual lanes do not know yet: after a cross-source
  // selection the newly active scope has to re-read its own artwork, and the
  // browsed list's real covers bridge that gap instead of dropping to empty.
  const playlistPresentation = useMemo(() => {
    const { byId: descriptors, sourcePathById } = queueDescriptors
    const durations = durationData.durationsByScope.get(player.activePlaylistScope ?? '')
    const timedTracks = projectPlaylistRows(rawPlaylistTracks, needsListRows ? null : shellIndexes, (item) => {
      const descriptor = descriptors.get(item.id)
      const durationMs = durations?.get(descriptor?.sourcePath ?? '')
      return (item.durationSeconds ?? 0) > 0 || durationMs == null ? item : { ...item, durationSeconds: durationMs / 1000 }
    })
    // Cards in PlaylistPanel read & retain fallbacks on demand through
    // `fallbackArtworkSource`; only the queue drawer (when open) and the
    // persistent first/current shell rows need row-level fallback pinning.
    const fallbackRows = player.queueOpen
      ? timedTracks
      : shellIndexes.map(index => timedTracks[index])
    const fallbackSourcePaths = readOnlyArtworkFallbackPaths(fallbackRows, sourcePathById, libraryArtwork)
    const tracks = projectPlaylistRows(timedTracks, player.queueOpen ? null : shellIndexes, (row) => {
      const sourcePath = sourcePathById.get(row.id)
      return withReadOnlyArtworkFallback(row, sourcePath ? libraryArtwork.get(sourcePath) : undefined)
    })
    return { tracks, fallbackSourcePaths }
  }, [needsListRows, rawPlaylistTracks, queueDescriptors, player.activePlaylistScope, player.queueOpen, shellIndexes, durationData.durationsByScope, libraryArtwork])
  const playlistTracks = useStablePlaylistTrackRows(playlistPresentation.tracks, needsListRows)
  const libraryFallbackSourcePaths = playlistPresentation.fallbackSourcePaths
  const isSongsCategoryOpen = isSearchOpen || isPlaylistOpen && libraryRoute.view === 'category' && ['queue', 'streams', 'songs', 'recent-played', 'recent-added', 'lowest-rated', 'highest-rated', 'most-played', 'long-tracks', 'bookmarks', 'folders', 'folder', 'album', 'artist', 'album-artist', 'composer', 'year', 'genre'].includes(libraryRoute.categoryId)
  const browsedTrackRows = useMemo<PlaylistTrackItemViewModel[]>(() => {
    if (isBrowsingActive) return playlistTracks
    const summaries = browsedScope ? summariesByScope[browsedScope] : undefined
    const durations = browsedScope ? durationData.durationsByScope.get(browsedScope) : undefined
    const activeRows = new Map(playlistTracks.map((item) => [item.id, item]))
    return (browsedPlaylist?.tracks ?? []).map((item) => {
      const row = activeRows.get(item.id) ?? (browsedScope ? summaries?.[item.id] : undefined) ?? pendingPlaylistTrackRow(item)
      const durationMs = durations?.get(item.sourcePath)
      const artwork = libraryArtwork.get(normalizeAudioSourcePath(item.sourcePath))
      const covered = streamPresentationRow(withReadOnlyArtworkFallback(row, artwork), item, player.streamPlaylist?.tracks.find(stream => stream.id === item.id), player.track)
      return durationMs == null ? covered : { ...covered, durationSeconds: durationMs / 1000 }
    })
  }, [isBrowsingActive, playlistTracks, browsedPlaylist, browsedScope, summariesByScope, durationData.durationsByScope, libraryArtwork, player.streamPlaylist, player.track])
  const browsedTracks = useStablePlaylistTrackRows(browsedTrackRows, needsListRows && !isBrowsingActive)
  const selectPlaybackQueueTrack = player.selectPlaybackQueueTrack
  const selectQueueTrack = player.selectQueueTrack
  const buildPlaylistCategoryContext = useCallback((currentScope: string, currentOrderedTrackIds?: readonly string[]): PlaybackCategoryContext | undefined => {
    const categories = librarySources
      .filter((entry) => entry.sourceKind !== 'folder' && entry.sourceKind !== 'streams')
      .map((entry) => {
      const scope = playlistScope(entry)
      const trackIds = scope === currentScope && currentOrderedTrackIds ? currentOrderedTrackIds : entry.tracks.map((track) => track.id)
      const availableSet = new Set(entry.tracks.filter((track) => track.available).map((track) => track.id))
      const availableCount = trackIds.filter((id) => availableSet.has(id)).length
      return {
        key: scope,
        name: playlistDisplayName(entry),
        selection: { kind: 'playlist' as const, sourceScope: scope, entries: trackIds.map((trackId) => ({ scope, trackId })) },
        availableCount,
      }
    }).filter((item) => item.availableCount > 0).map(({ key, name, selection }) => ({ key, name, selection }))
    if (categories.length < 2 || !categories.some((item) => item.key === currentScope)) return undefined
    return { categories, currentCategoryKey: currentScope }
  }, [librarySources])
  const handlePlaylistTrackSelect = useCallback((trackId: string, orderedTrackIds?: readonly string[]) => {
    if (browsedPlaylist && browsedScope) {
      const isFiltered = Boolean(orderedTrackIds && orderedTrackIds.length < browsedPlaylist.tracks.length)
      void selectPlaybackQueueTrack({ kind: 'playlist', sourceScope: browsedScope,
        entries: (orderedTrackIds ?? browsedPlaylist.tracks.map(item => item.id)).map(id => ({ scope: browsedScope, trackId: id })) }, trackId,
        isFiltered ? undefined : { categoryContext: buildPlaylistCategoryContext(browsedScope, orderedTrackIds) })
    } else if (isBrowsingActive) selectQueueTrack(trackId)
  }, [browsedPlaylist, browsedScope, buildPlaylistCategoryContext, isBrowsingActive, selectPlaybackQueueTrack, selectQueueTrack])
  // Other library routes still expose song descriptors to consumers such as
  // custom playlist creation. Build this list only when folder sources change;
  // summary, duration and artwork updates belong to the visible Songs route.
  const allSongDescriptors = useMemo<AllSongsItem[]>(() => {
    const seen = new Set<string>()
    const rows: AllSongsItem[] = []
    for (const source of player.libraryFolderPlaylists) {
      const scope = playlistScope(source)
      const artworkRevision = playlistArtworkRevision(source)
      for (const descriptor of source.tracks) {
        const key = normalizeAudioSourcePath(descriptor.sourcePath)
        if (seen.has(key)) continue
        seen.add(key)
        rows.push({ key, scope, trackId: descriptor.id, sourcePath: descriptor.sourcePath, artworkRevision,
          available: descriptor.available, fileCreatedAtMs: descriptor.fileCreatedAtMs, fileModifiedAtMs: descriptor.fileModifiedAtMs,
          libraryAddedAtMs: player.libraryAddedTimes.get(key), track: pendingPlaylistTrackRow(descriptor) })
      }
    }
    return rows
  }, [player.libraryFolderPlaylists, player.libraryAddedTimes])
  const libraryCounts = useMemo(() => ({
    folders: new Set(allSongDescriptors.map(song => parentFolder(physicalTrackPath(song.sourcePath)))).size,
    playlists: new Set(player.sessionPlaylists.filter(source => source.sourceKind === 'm3u8'
      || source.sourceKind === 'custom' && source.sourcePath.startsWith('custom:')).map(playlistScope)).size,
    songs: collapseSongs(allSongDescriptors,duplicatePaths).length,
  }), [allSongDescriptors,player.sessionPlaylists,duplicatePaths])
  const allSongsActiveRows = isSongsCategoryOpen ? playlistTracks : null
  const allSongsDurations = isSongsCategoryOpen ? durationData.durationsByScope : null
  // The aggregated rows deliberately carry no artwork. `libraryArtwork` is a Map
  // that the read-only cache rebuilds on every thumbnail it publishes, so merging
  // it here gave the whole library a new row array per arriving cover, which in
  // turn re-ran the quick-index sort, the search filter and the observer setup.
  // Covers reach the aggregated cards through the artwork stores they already
  // subscribe to (`PlaylistCard`'s `artworkSource` / `fallbackArtworkSource`,
  // layered exactly as `withReadOnlyArtworkFallback` did), so a cover update no
  // longer changes any row identity.
  const allSongsRows = useMemo<AllSongsItem[]>(() => {
    if (!isSongsCategoryOpen) return allSongDescriptors
    const rows: AllSongsItem[] = []
    const activeRows = new Map(allSongsActiveRows?.map((item) => [item.id, item]))
    for (const item of allSongDescriptors) {
      const { scope, trackId, sourcePath } = item
      const activeRow = allSongsActiveRows ? activeRows.get(trackId) : undefined
      const sourceRow = summariesByScope[scope]?.[trackId]
      const activeRowReady = player.playlistTrackMetadata[trackId]
        || summariesByScope[player.activePlaylistScope ?? '']?.[trackId]
      const displayRow = activeRow && activeRowReady ? activeRow : sourceRow ?? activeRow ?? item.track
      // Hydration owns presentation, while the tag lane owns grouping identity.
      const row = sourceRow && displayRow !== sourceRow ? {
        ...displayRow, libraryAlbumName: sourceRow.libraryAlbumName, libraryArtistName: sourceRow.libraryArtistName,
        libraryComposerName: sourceRow.libraryComposerName, libraryGenreName: sourceRow.libraryGenreName,
        libraryYear: sourceRow.libraryYear,
        libraryTrackNumber: sourceRow.libraryTrackNumber === undefined ? displayRow.libraryTrackNumber : sourceRow.libraryTrackNumber,
        libraryDiscNumber: sourceRow.libraryDiscNumber === undefined ? displayRow.libraryDiscNumber : sourceRow.libraryDiscNumber,
        albumArtist: sourceRow.albumArtist,
      } : displayRow
      const durationMs = allSongsDurations?.get(scope)?.get(sourcePath)
      rows.push({ ...item, track: (row.durationSeconds ?? 0) > 0 || durationMs == null ? row : { ...row, durationSeconds: durationMs / 1000 } })
    }
    return rows
  }, [isSongsCategoryOpen, allSongDescriptors, allSongsActiveRows, allSongsDurations, summariesByScope,
    player.activePlaylistScope, player.playlistTrackMetadata])
  // The aggregated page must stay painted when a click activates another folder:
  // the previous active rows lose their player-owned thumbnails, and the read-only
  // artwork already cached for those files bridges the gap. Only rows whose current
  // owner has no cover are pinned to the cache.
  const allSongsFallbackSourcePaths = useMemo(() => {
    if (!isSongsCategoryOpen) return EMPTY_FALLBACK_SOURCE_PATHS
    const fallbackSourcePaths = new Set<string>()
    for (const row of allSongsRows) {
      if ((row.track as ReadOnlyArtworkRow).coverThumbnail) continue
      if (!libraryArtwork.get(row.key)?.coverThumbnail) continue
      fallbackSourcePaths.add(row.key)
    }
    return fallbackSourcePaths
  }, [allSongsRows, isSongsCategoryOpen, libraryArtwork])
  const allSongsManualPaths = player.allSongsManualPaths
  // Without a manual order the derived array *is* the presentation array, so keep
  // that reference instead of copying it on every render.
  const displaySongs = useMemo<AllSongsItem[]>(() => allSongsRows.map(song => {
    const row = song.track
    const number = libraryPrefs['列表/显示音轨号']
    const file = libraryPrefs['列表/将文件名作为标题'] && song.sourcePath.split(/[\\/]/).pop()
    let title = file || row.title
    let artist = libraryPrefs['列表/音轨使用专辑艺术家标签'] && row.albumArtist ? row.albumArtist : row.artist
    if (libraryRoute.view === 'category' && libraryRoute.categoryId === 'album-artist'
      && libraryPrefs['列表/专辑艺术家曲目显示专辑艺术家标签'] !== false && row.albumArtist) artist = row.albumArtist
    if (libraryPrefs['列表/隐藏未知艺术家'] && row.libraryArtistName === null && !row.albumArtist) artist = ''
    let album = libraryPrefs['列表/隐藏未知专辑'] !== false && row.libraryAlbumName === null ? '' : row.album
    const relatedCategory = libraryRoute.view === 'category'
      && ['album', 'artist', 'album-artist', 'composer', 'folder', 'folders'].includes(libraryRoute.categoryId)
    if (number === '分开数字（相关分类）' && row.libraryTrackNumber && relatedCategory) title = String(row.libraryTrackNumber).padStart(2,'0') + '　' + title
    if (number === '在标题中（每一处）' && row.libraryTrackNumber) title = row.libraryTrackNumber + '. ' + title
    if (number === '在元数据（相关分类）' && row.libraryTrackNumber && relatedCategory) album = [album,'#' + row.libraryTrackNumber].filter(Boolean).join(' · ')
    if (libraryPrefs['列表/显示碟片编号'] && row.libraryDiscNumber) album = [album, 'CD ' + row.libraryDiscNumber].filter(Boolean).join(' · ')
    return {...song,track:{...row,title,artist,album,grouping:libraryPrefs}}
  }),[allSongsRows,libraryPrefs,libraryRoute])
  const physicalSongs = useMemo(() => allSongsManualPaths
    ? applyManualSongOrder(displaySongs, allSongsManualPaths, item => item.sourcePath)
    : displaySongs, [displaySongs, allSongsManualPaths])
  const allSongs = useMemo(() => collapseSongs(physicalSongs,duplicatePaths),[physicalSongs,duplicatePaths])
  const decoratePlaylistAddRequest = useCallback((request: PlaylistAddRequest | undefined): PlaylistAddRequest | undefined => {
    if (!request) return undefined
    const targets = request.targets.map(target => {
      const artwork = target.coverSourcePath ? libraryArtwork.get(normalizeAudioSourcePath(target.coverSourcePath)) : undefined
      return target.coverTrack ? { ...target, coverTrack: { ...target.coverTrack, ...artwork } } : target
    })
    // Picker rows use target scope as their ID; different lists can share a cover song.
    const keyByTrackId = new Map(targets.flatMap(target => target.coverTrack && target.coverSourcePath
      ? [[target.scope, playlistArtworkKey(target.scope, target.coverTrack.id, target.coverSourcePath)] as const] : []))
    return { ...request, targets, artworkSource: { store: libraryArtworkSource.store, keyByTrackId } }
  }, [libraryArtwork, libraryArtworkSource.store])
  const preparePlayerPlaylistAdd = player.preparePlaylistAdd
  const createPlayerAddPlaylist = player.createAddPlaylist
  const preparePlaylistAdd = useCallback((snapshot: PlaylistAddSnapshot) => decoratePlaylistAddRequest(preparePlayerPlaylistAdd(snapshot)),
    [decoratePlaylistAddRequest, preparePlayerPlaylistAdd])
  const createAddPlaylist = useCallback((name: string, snapshot: PlaylistAddSnapshot) => decoratePlaylistAddRequest(createPlayerAddPlaylist(name, snapshot)),
    [decoratePlaylistAddRequest, createPlayerAddPlaylist])
  // The displayed fallback thumbnails are owned by the library cache, so the
  // cache must keep their object URLs resident until an active visual replaces
  // them. `useEffect` runs after the commit that first displays them. The
  // aggregated "all songs" page only pins the cache while it is visible;
  // otherwise its rows are not rendered and the bounded cache may evict.
  useEffect(() => {
    retainLibrarySourcePaths(isSongsCategoryOpen
      ? [...libraryFallbackSourcePaths, ...allSongsFallbackSourcePaths]
      : [...libraryFallbackSourcePaths])
  }, [allSongsFallbackSourcePaths, isSongsCategoryOpen, libraryFallbackSourcePaths, retainLibrarySourcePaths])
  const playlistRowsReady = !displayScope || (
    player.playlistSummaryStatusByScope[displayScope] === 'ready'
    && durationData.settledByScope.get(displayScope) === true
  )
  const startupRowsCurrentReady = !player.hadSavedSession || (!player.queueOpen && !isPlaylistOpen) || playlistRowsReady
  const [startupRowsSettled, setStartupRowsSettled] = useState(false)
  useEffect(() => {
    if (!player.startupRestoreReady || !startupRowsCurrentReady || startupRowsSettled) return
    let cancelled = false
    queueMicrotask(() => { if (!cancelled) setStartupRowsSettled(true) })
    return () => { cancelled = true }
  }, [player.startupRestoreReady, startupRowsCurrentReady, startupRowsSettled])
  const startupRowsReady = startupRowsCurrentReady || startupRowsSettled
  const [startupRowsTimedOut, setStartupRowsTimedOut] = useState(false)
  useEffect(() => {
    if (!player.startupRestoreReady || startupRowsReady || startupRowsTimedOut) return
    const watchdog = window.setTimeout(() => setStartupRowsTimedOut(true), 15_000)
    return () => window.clearTimeout(watchdog)
  }, [player.startupRestoreReady, startupRowsReady, startupRowsTimedOut])
  const allSongsRowsReady = !player.libraryRestorePending && player.libraryFolderPlaylists.every((source) => {
    const scope = playlistScope(source)
    return player.playlistSummaryStatusByScope[scope] === 'ready'
      && durationData.settledByScope.get(scope) === true
  })
  const handleRatingChange = useCallback((trackId: string, rating: TrackRating, mode: RatingMode = 'thumbs') => {
    const previous = player.ratingsByTrackId
    const state = player.audioState
    const kind = player.playbackQueueKind
    const cancellation = rating === 0 && (previous[trackId] ?? 0) !== 0
      && trackId === currentTrackId && state?.currentTrackId === trackId
      && (kind === 'highest-rated' || kind === 'lowest-rated')
    const oldSongs = cancellation ? (kind === 'highest-rated' ? highestRatedSongs(allSongs, previous, mode) : lowestRatedSongs(allSongs, previous)).filter(item => item.available) : []
    player.setTrackRating(trackId, rating)
    if (!cancellation || !state) return
    const nextRatings = updateTrackRating(previous, trackId, rating)
    const remaining = (kind === 'highest-rated' ? highestRatedSongs(allSongs, nextRatings, mode) : lowestRatedSongs(allSongs, nextRatings)).filter(item => item.available)
    const oldIndex = oldSongs.findIndex(item => item.trackId === trackId)
    const following = [...oldSongs.slice(oldIndex + 1), ...oldSongs.slice(0, Math.max(0, oldIndex))]
    let target = following.find(item => remaining.some(candidate => candidate.key === item.key)) ?? remaining[0]
    let entries = remaining
    if (!target) {
      const folders = flatFolderEntries(physicalSongs).sort((a, b) => compareByQuickIndex(a.name, b.name))
      const fallback = folders.find(folder => folder.songs.some(item => item.available))
      entries = fallback ? sortedFolderSongs(fallback.songs.filter(item => item.available), '') : []
      target = entries[0]
    }
    if (!target) return
    void player.selectPlaybackQueueTrack({ kind: remaining.length ? kind : 'all-songs', entries: entries.map(item => ({ scope: item.scope, trackId: item.trackId })) }, target.trackId,
      { autoplay: state.phase === 'playing', suppressCardFlip: true, expected: { trackId, generation: state.generation, sequence: player.selectionActivitySequence, kind } })
  }, [player, currentTrackId, allSongs, physicalSongs])
  const handleFeedbackToggle = useCallback((feedback: TrackFeedback, mode?: RatingMode) => {
    if (!currentTrackId) return
    const rating = feedback === 'liked' ? 5 : 1
    handleRatingChange(currentTrackId, player.ratingsByTrackId[currentTrackId] === rating ? 0 : rating, mode)
  }, [currentTrackId, handleRatingChange, player.ratingsByTrackId])
  const handleDevAudioToolsClose = useCallback(() => setIsDevAudioToolsOpen(false), [])

  const recentAddedSongs = useMemo(() => lazySongList(() => recentlyAddedSongs(allSongs)), [allSongs])
  const streamRows = useMemo<AllSongsItem[]>(() => (player.streamPlaylist?.tracks ?? []).map(descriptor => ({
    key: descriptor.id, scope: STREAMS_SCOPE, trackId: descriptor.id, sourcePath: descriptor.sourcePath,
    available: descriptor.available, libraryAddedAtMs: descriptor.createdAtMs,
    track: streamPresentationRow(summariesByScope[STREAMS_SCOPE]?.[descriptor.id] ?? pendingPlaylistTrackRow(descriptor), descriptor, descriptor, player.track),
  })), [player.streamPlaylist, summariesByScope, player.track])
  const streamKeys = useMemo(() => streamRows.map(item => item.key).join('\u0000'), [streamRows])
  const streamShuffleKeys = useMemo(() => streamKeys.split('\u0000').map(key => ({ key, order: [...key].reduce((hash, char) => Math.imul(hash ^ char.charCodeAt(0), 16777619), Math.floor(streamShuffleSeed * 0xffffffff)) >>> 0 }))
    .sort((a, b) => a.order - b.order).map(item => item.key), [streamKeys, streamShuffleSeed])
  const streamSongs = useMemo(() => sortStreamSongs(streamRows, streamSort, player.mostPlayed, player.ratingsByTrackId,
    player.streamPlaylist?.tracks ?? [], streamShuffleKeys, player.recentlyPlayed), [streamRows, streamSort, player.mostPlayed, player.ratingsByTrackId, player.streamPlaylist, streamShuffleKeys, player.recentlyPlayed])
  const searchSongs = useMemo<AllSongsItem[]>(() => isSearchOpen ? collapseSongs(librarySources.filter(source => source.sourceKind !== 'streams').flatMap(source => {
    const scope = playlistScope(source)
    return source.tracks.filter(descriptor => !isStreamSource(descriptor)).map(descriptor => {
      const row = summariesByScope[scope]?.[descriptor.id] ?? pendingPlaylistTrackRow(descriptor)
      const durationMs = durationData.durationsByScope.get(scope)?.get(descriptor.sourcePath)
      return { key: normalizeAudioSourcePath(descriptor.sourcePath), scope, trackId: descriptor.id, sourcePath: descriptor.sourcePath,
        available: descriptor.available, artworkRevision: playlistArtworkRevision(source),
        track: { ...row, grouping:libraryPrefs, durationSeconds:durationMs == null ? row.durationSeconds : durationMs / 1000 } }
    })
  }),duplicatePaths) : [], [isSearchOpen, librarySources, summariesByScope, durationData.durationsByScope,libraryPrefs,duplicatePaths])
  const searchRowsReady = !player.libraryRestorePending && !player.playlistRestorePending && librarySources.filter(source => source.sourceKind !== 'streams').every(source => player.playlistSummaryStatusByScope[playlistScope(source)] === 'ready' && durationData.settledByScope.get(playlistScope(source)) === true)
  const lowestSongs = useMemo(() => lazySongList(() => lowestRatedSongs(allSongs, player.ratingsByTrackId)), [allSongs, player.ratingsByTrackId])
  const ratedSongs = useMemo(() => lazySongList(() => highestRatedSongs(allSongs, player.ratingsByTrackId)), [allSongs, player.ratingsByTrackId])
  const mostSongs = useMemo(() => lazySongList(() => mostPlayedSongs(allSongs, player.mostPlayed, mostPlayedOptions)), [allSongs, player.mostPlayed, mostPlayedOptions])
  const mostPlayedCounts = useMemo(() => new Map(player.mostPlayed.map(item => [item.sourcePath, item.playCount])), [player.mostPlayed])
  const allSongsLastPlayedAt = useMemo(() => new Map(player.recentlyPlayed.map(item => [item.sourcePath, item.lastPlayedAt])), [player.recentlyPlayed])
  const recentSongs = useMemo(() => lazySongList(() => recentlyPlayedSongs(allSongs, player.recentlyPlayed)), [allSongs, player.recentlyPlayed])
  const longSongs = useMemo(() => lazySongList(() => longTracksSongs(allSongs, durationData.durationsByScope, longTracksMinDurationMs)), [allSongs, durationData.durationsByScope, longTracksMinDurationMs])
  const category = libraryRoute.view === 'category' ? libraryRoute.categoryId : undefined
  const libraryQueueKind = category === 'streams' || category === 'recent-played' || category === 'recent-added'
    || category === 'lowest-rated' || category === 'highest-rated' || category === 'most-played' || category === 'long-tracks'
    ? category : 'all-songs'
  const pageOrigin: PlaybackQueueOrigin = {
    kind: isBrowsingActive && (player.playbackQueueKind === 'queue' || player.playbackQueueKind === 'streams' || player.playbackQueueKind === 'lowest-rated' || player.playbackQueueKind === 'highest-rated' || player.playbackQueueKind === 'most-played' || player.playbackQueueKind === 'all-songs' || player.playbackQueueKind === 'recent-played' || player.playbackQueueKind === 'recent-added' || player.playbackQueueKind === 'long-tracks') ? player.playbackQueueKind! : 'playlist',
    sourceScope: isBrowsingActive && (player.playbackQueueKind === 'queue' || player.playbackQueueKind === 'streams' || player.playbackQueueKind === 'lowest-rated' || player.playbackQueueKind === 'highest-rated' || player.playbackQueueKind === 'most-played' || player.playbackQueueKind === 'all-songs' || player.playbackQueueKind === 'recent-played' || player.playbackQueueKind === 'recent-added' || player.playbackQueueKind === 'long-tracks') ? undefined
      : isBrowsingActive ? player.playbackSourceScope ?? displayScope ?? undefined : displayScope ?? undefined,
  }

  // Resolve grouping from raw library tags even when the visible library rows
  // are dormant behind the player. Presentation fallbacks cannot identify albums.
  const navigationReady = moreNavigationTrackId === currentTrackId && player.libraryFolderPlaylists.every(source =>
    player.playlistSummaryStatusByScope[playlistScope(source)] === 'ready')
  const navigationSongs = useMemo(() => navigationReady ? allSongDescriptors.map(song => ({ ...song,
    track: summariesByScope[song.scope]?.[song.trackId] ?? song.track })) : [], [navigationReady, allSongDescriptors, summariesByScope])
  const currentPath = player.track?.sourcePath ? normalizeAudioSourcePath(player.track.sourcePath) : null
  const librarySong = navigationSongs.find(song => song.key === currentPath)
  const currentAlbum = useMemo(() => librarySong ? albumEntries(navigationSongs).find(album => album.songs.some(song => song.key === librarySong.key)) : undefined, [librarySong, navigationSongs])
  const currentGenre = useMemo(() => librarySong
    ? genreEntries([{ ...librarySong, track: { ...librarySong.track, grouping: libraryPrefs } }])[0]
    : undefined, [librarySong, libraryPrefs])
  const currentArtist = useMemo(() => librarySong ? artistEntries(navigationSongs).find(artist => artist.songs.some(song => song.key === librarySong.key)) : undefined, [librarySong, navigationSongs])
  const currentRoot = currentPath ? [...player.activeFolderPaths].filter(root => insideFolder(currentPath, root))
    .sort((left, right) => right.length - left.length)[0] : undefined
  const artistNavigationError = player.libraryFolderErrors[''] || (currentRoot ? player.libraryFolderErrors[currentRoot] : undefined)
  const handlePlaylistOpenChange = usePlayerEvent((open: boolean, currentSource = false) => {
    setPlaylistArtworkSettled(false)
    setIsPlaylistOpen(open)
    if (open && (!isPlaylistOpen || currentSource) && player.track) {
      setPlaylistEntryPosition((previous) => ({ requestId: previous.requestId + 1, target: 'current-track' }))
      if ((player.playbackQueueKind === 'queue' || player.playbackQueueKind === 'streams' || player.playbackQueueKind === 'lowest-rated' || player.playbackQueueKind === 'highest-rated' || player.playbackQueueKind === 'most-played' || player.playbackQueueKind === 'all-songs' || player.playbackQueueKind === 'recent-played' || player.playbackQueueKind === 'recent-added' || player.playbackQueueKind === 'long-tracks')) {
        const preservedCategory = !currentSource && libraryRoute.view === 'category'
          && ['folders', 'folder', 'album', 'artist', 'album-artist', 'composer', 'year', 'genre'].includes(libraryRoute.categoryId)
        if (!preservedCategory) {
          setLibraryRoute({ view: 'category', categoryId: player.playbackQueueKind === 'queue' ? 'queue' : player.playbackQueueKind === 'lowest-rated' ? 'lowest-rated' : player.playbackQueueKind === 'highest-rated' ? 'highest-rated' : player.playbackQueueKind === 'streams' ? 'streams' : player.playbackQueueKind === 'most-played' ? 'most-played' : player.playbackQueueKind === 'long-tracks' ? 'long-tracks' : player.playbackQueueKind === 'recent-added' ? 'recent-added' : player.playbackQueueKind === 'recent-played' ? 'recent-played' : 'songs' })
        } else {
          const fallbackArtist = nonEmptyText(player.track.artist)
          const fallbackAlbum = nonEmptyText(player.track.album)
          const taggedSongs = allSongDescriptors.map((song) => {
            const summary = summariesByScope[song.scope]?.[song.trackId]
            const baseTrack = summary ?? song.track
            if (song.key !== currentPath) return { ...song, track: baseTrack }
            return {
              ...song,
              track: {
                ...baseTrack,
                ...(baseTrack.libraryArtistName === undefined && fallbackArtist && fallbackArtist !== '未知艺术家'
                  ? { libraryArtistName: fallbackArtist }
                  : {}),
                ...(baseTrack.libraryAlbumName === undefined && fallbackAlbum && fallbackAlbum !== '未知专辑'
                  ? { libraryAlbumName: fallbackAlbum }
                  : {}),
              },
            }
          })
          const update = resolveLibraryReturnLocation({
            route: libraryRoute,
            currentPath,
            songs: taggedSongs,
            activeFolderPaths: [...player.activeFolderPaths],
            locations: {
              albumLocation,
              artistLocation,
              albumArtistLocation,
              composerLocation,
              genreLocation,
              yearLocation,
              flatFolderLocation,
              folderLocation,
            },
          })
          if (update) {
            switch (update.categoryId) {
              case 'artist':
                setArtistLocation(update.location)
                break
              case 'album-artist':
                setAlbumArtistLocation(update.location)
                break
              case 'composer':
                setComposerLocation(update.location)
                break
              case 'album':
                setAlbumLocation(update.location)
                break
              case 'genre':
                setGenreLocation(update.location)
                break
              case 'year':
                setYearLocation(update.location)
                break
              case 'folder':
                setFlatFolderLocation(update.location)
                break
              case 'folders':
                setFolderLocation(update.location)
                break
            }
          }
        }
        setBrowsedScope(null)
      } else {
        setLibraryRoute({ view: 'tracks' })
        setBrowsedScope(librarySources.some((source) => playlistScope(source) === player.playbackSourceScope)
          ? player.playbackSourceScope : null)
      }
    }
  })
  const actionSource = librarySources.find(source => playlistScope(source) === player.playbackSourceScope)
    ?? librarySources.find(source => playlistScope(source) === player.activePlaylistScope)
  const actionTrack = actionSource?.tracks.find(track => track.id === currentTrackId)
  const actionScope = actionTrack && actionSource ? playlistScope(actionSource) : player.activePlaylistScope
  const actionSnapshot = actionScope && currentTrackId ? { scope: actionScope, songKeys: Object.freeze([currentTrackId]) } : undefined
  const canRemoveCurrent = Boolean(actionTrack && actionSource && !playbackQueueOrigin(actionSource)
    && (actionSource.sourceKind === 'custom' || actionSource.sourceKind === 'm3u8'))
  const openCurrentCategory = (category: MediaLibraryCategoryId) => {
    setIsSearchOpen(false)
    selectLibraryCategory(category)
  }
  useEffect(() => {
    if (!pendingTrackNavigation) return
    const stillCurrent = pendingTrackNavigation.trackId === currentTrackId && pendingTrackNavigation.sourcePath === currentPath
      && !isPlaylistOpen && !isSearchOpen
    if (stillCurrent && !artistNavigationError && (player.libraryRestorePending || !navigationReady)) return
    let cancelled = false
    queueMicrotask(() => {
      if (cancelled) return
      setPendingTrackNavigation(null)
      toast.dismiss('player-artist-songs')
      if (!stillCurrent) return
      if (pendingTrackNavigation.target) {
        const target = pendingTrackNavigation.target
        if (artistNavigationError || !librarySong || (target === 'album' ? !currentAlbum : !currentRoot)) {
          toast.error(artistNavigationError || '当前曲目没有对应的媒体库页面')
          return
        }
        if (target === 'album' && currentAlbum) setAlbumLocation(currentAlbum.key)
        if (target === 'folder' && currentRoot) {
          setFlatFolderLocation({rootPath:currentRoot, directoryPath:parentFolder(pendingTrackNavigation.sourcePath)})
        }
        setPlaylistArtworkSettled(false)
        setLibraryRoute({ view:'category', categoryId:target })
        setIsPlaylistOpen(true)
        return
      }
      if (artistNavigationError) { toast.error(`无法读取艺术家信息：${artistNavigationError}，请稍后重试。`); return }
      if (!currentArtist) {
        toast.error(librarySong ? '无法读取此歌曲的艺术家信息，请稍后重试。' : '此歌曲不在所选音乐文件夹中，暂无对应艺术家页面。')
        return
      }
      setPlaylistArtworkSettled(false)
      setLibraryRoute({ view: 'category', categoryId: 'artist' })
      setArtistLocation({ artistKey: currentArtist.key, view: 'songs' })
      setIsPlaylistOpen(true)
    })
    return () => { cancelled = true }
  }, [pendingTrackNavigation, currentTrackId, currentPath, isPlaylistOpen, isSearchOpen, player.libraryRestorePending, navigationReady, currentArtist, currentAlbum, currentRoot, librarySong, artistNavigationError])
  useEffect(() => () => { toast.dismiss('player-artist-songs') }, [])

  const queueSongs = useMemo(() => {
    if (!player.libraryQueue.length) return []
    const byPath = new Map([...physicalSongs, ...streamSongs].map(song => [normalizeAudioSourcePath(song.sourcePath), song]))
    for (const source of librarySources) for (const descriptor of source.tracks) {
      const path = normalizeAudioSourcePath(descriptor.sourcePath)
      if (byPath.has(path)) continue
      const scope = playlistScope(source)
      const summary = summariesByScope[scope]?.[descriptor.id] ?? pendingPlaylistTrackRow(descriptor)
      byPath.set(path, { key: path, scope, trackId: descriptor.id, sourcePath: descriptor.sourcePath, available: descriptor.available, track: summary })
    }
    return player.libraryQueue.map(entry => ({ ...(byPath.get(normalizeAudioSourcePath(entry.sourcePath)) ?? { scope: 'library-queue', trackId: entry.descriptor.id, sourcePath: entry.sourcePath, available: false, track: pendingPlaylistTrackRow(entry.descriptor) }), key: entry.entryId }))
  }, [physicalSongs, streamSongs, librarySources, summariesByScope, player.libraryQueue])
  const libraryArtPaths = useMemo(() => {
    const paths = new Map<string, string>()
    for (const source of librarySources) for (const track of source.tracks) paths.set(track.id, track.sourcePath)
    for (const track of player.playlistDurationTracks ?? []) paths.set(track.id, track.sourcePath)
    return paths
  }, [librarySources, player.playlistDurationTracks])
  const currentArtPath = player.track?.sourcePath
  const artPaths = useMemo(() => {
    if (currentTrackId === null || !currentArtPath || libraryArtPaths.get(currentTrackId) === currentArtPath) {
      return libraryArtPaths
    }
    return new Map(libraryArtPaths).set(currentTrackId, currentArtPath)
  }, [libraryArtPaths, currentTrackId, currentArtPath])
  const share = useCallback((tracks: readonly ShareTarget[]) => {
    if (!tracks.length) { toast.error('没有可分享的歌曲'); return }
    const byId = artPaths
    const paths = new Set<string>()
    for (const item of tracks) {
      const path = item.path ?? byId.get(item.id)
      if (!path) { toast.error('找不到所选歌曲，请重新选择。'); return }
      paths.add(path)
    }
    const title = tracks.length === 1 ? tracks[0].title : '分享 ' + paths.size + ' 首歌曲'
    void shareAudio([...paths], title).catch(error => toast.error(typeof error === 'string' ? error : '无法打开 Windows 分享面板'))
  }, [artPaths])
  const openInfo = useCallback((target: InfoTarget) => {
    const path = target.path ?? player.playlistDurationTracks?.find(item => item.id === target.id)?.sourcePath
      ?? librarySources.map(source => source.tracks.find(item => item.id === target.id)).find(Boolean)?.sourcePath
    if (path) setInfo({ ...target, path })
  }, [librarySources, player.playlistDurationTracks])
  const infoKey = info && normalizeAudioSourcePath(info.path)
  const stats = infoKey ? player.mostPlayed.find(item => item.sourcePath === infoKey) : undefined
  const navigateInfo = (link: InfoLink, text: string) => {
    setInfo(null)
    const songs = physicalSongs.filter(song => song.key === infoKey).map(song => ({
      ...song, track: summariesByScope[song.scope]?.[song.trackId] ?? song.track,
    }))
    if (link === 'search' || !songs.length) {
      setQueryRequest({ text })
      setIsSearchOpen(true)
      return
    }
    openCurrentCategory(link)
    if (link === 'album') setAlbumLocation(albumEntries(songs)[0]?.key ?? null)
    else if (link === 'year') setYearLocation({ year: Number.parseInt(text, 10), view: 'albums' })
    else if (link === 'genre') {
      const entry = genreEntries(songs)[0]
      if (entry) setGenreLocation({ genreKey: entry.key, view: 'albums' })
    } else if (link === 'folders') {
      const rootPath = [...player.activeFolderPaths].filter(root => insideFolder(songs[0].sourcePath, root)).sort((a,b) => b.length - a.length)[0]
      if (rootPath) setFolderLocation({ rootPath, directoryPath: parentFolder(songs[0].sourcePath) })
    } else {
      const entry = artistEntries(songs, link)[0]
      const setLocation = link === 'artist' ? setArtistLocation : link === 'composer' ? setComposerLocation : setAlbumArtistLocation
      if (entry) setLocation({ artistKey: entry.key, view: 'albums' })
    }
  }
  const viewModel: PlayerUiViewModel = {
    search: { queryRequest, isOpen: isSearchOpen, onOpenChange: open => { setIsSearchOpen(open); if (!open) setQueryRequest(undefined) }, allSongs: searchSongs, metadataStatus: searchRowsReady ? 'ready' : 'loading',
      onPlaySong: (scope, trackId, entries) => { void player.selectPlaybackQueueTrack({ kind: 'all-songs', entries: entries ?? [{ scope, trackId }] }, trackId) },
      onShufflePlay: entries => libraryPrefs['队列/忽略随机播放'] && entries.length
        ? player.selectPlaybackQueueTrack({kind:'all-songs',entries},entries[0].trackId)
        : player.shufflePlaybackQueue({ kind: 'all-songs', entries }),
    },
    folderSelection: player.folderSelection,
    playback: {
      moreActions: player.track ? {
        trackId: player.track.id,
        onBookmark: isStreamSource(player.track) ? undefined : player.createBookmark,
        disabled: (player.audioBusy || player.bookmarkRestoring) || player.transportBusy || player.selectionPending || player.deletePending || player.timelineInteraction === 'seeking',
        deleteSnapshot: actionSnapshot && !isStreamSource(player.track) ? { ...actionSnapshot, canRemoveFromList: canRemoveCurrent } : undefined,
        addSnapshot: isStreamSource(player.track) ? undefined : actionSnapshot,
        onDeleteSongs: libraryPrefs['列表/删除操作'] === false ? undefined : player.deleteSongs,
        onAddToQueue: player.addToLibraryQueue,
        onAddCollectionsToQueue: player.addCollectionsToLibraryQueue,
        onPreparePlaylistAdd: preparePlaylistAdd,
        onAddToPlaylist: player.addToPlaylist,
        onRemoveFromPlaylist: player.removeFromPlaylist,
        onCreateAddPlaylist: createAddPlaylist,
        onPlaylistPickerOpenChange: setPlaylistPickerOpen,
        onListeningHistory: () => openCurrentCategory('recent-played'),
        onGenre: currentGenre ? () => {
          openCurrentCategory('genre')
          setGenreLocation({ genreKey: currentGenre.key, view: 'albums' })
        } : undefined,
        onPrepareNavigation: () => { setMoreNavigationTrackId(player.track!.id); for (const source of player.libraryFolderPlaylists) ensurePlaylistSummaries(playlistScope(source)) },
        onArtist: currentArtist ? () => { openCurrentCategory('artist'); setArtistLocation({ artistKey: currentArtist.key, view: 'albums' }) } : undefined,
        onTrackDestination: target => {
          if (!currentTrackId || !currentPath) { toast.info('当前曲目没有对应的媒体库页面'); return }
          setMoreNavigationTrackId(currentTrackId)
          setPendingTrackNavigation({trackId:currentTrackId, sourcePath:currentPath, target})
          if (!navigationReady) toast.loading('正在读取媒体库信息…', { id: 'player-artist-songs' })
        },
        onArtistSongs: () => {
          if (!currentTrackId || (player.audioBusy || player.bookmarkRestoring) || player.transportBusy || player.selectionPending || player.deletePending || player.timelineInteraction === 'seeking') return
          if (!currentPath) { toast.error('此歌曲暂无可用的媒体库艺术家页面。'); return }
          setMoreNavigationTrackId(currentTrackId)
          for (const source of player.libraryFolderPlaylists) {
            const scope = playlistScope(source)
            const descriptor = source.tracks.find(song => normalizeAudioSourcePath(song.sourcePath) === currentPath)
            // A failed summary pass settles as ready with missing raw tags.
            // Retry that source explicitly; missing tags are not an unknown artist.
            const retry = Boolean(descriptor && player.playlistSummaryStatusByScope[scope] === 'ready'
              && summariesByScope[scope]?.[descriptor.id]?.libraryArtistName === undefined)
            ensurePlaylistSummaries(scope, source, retry)
          }
          setPendingTrackNavigation({ trackId: currentTrackId, sourcePath: currentPath })
          if (!navigationReady) toast.loading('正在读取艺术家信息…', { id: 'player-artist-songs' })
        },
        onAlbum: currentAlbum ? () => { openCurrentCategory('album'); setAlbumLocation(currentAlbum.key) } : undefined,
        onFolder: currentRoot && currentPath && librarySong ? () => { openCurrentCategory('folder'); setFlatFolderLocation({ rootPath: currentRoot, directoryPath: parentFolder(currentPath) }) } : undefined,
        navigationUnavailableReason: !navigationReady ? '正在读取歌曲的媒体库标签，请稍后重试' : '此歌曲不在所选音乐文件夹中，暂无对应媒体库页面',
      } : undefined,
      track: player.track?.stream?.stationName && player.track.title !== player.track.stream.stationName
        && libraryPrefs['列表/在标题中显示流名称'] !== false && !player.track.title.startsWith(player.track.stream.stationName + ' - ')
        ? {...player.track,title:player.track.stream.stationName + ' - ' + player.track.title} : player.track,
      audioOutputInfo: player.audioOutputInfo,
      artwork: player.artwork,
      artworkPrefetchCandidate: player.artworkPrefetchCandidate,
      artworkPrefetchCandidates: player.artworkPrefetchCandidates,
      selectionActivitySequence: player.selectionActivitySequence,
      selectionVisualIntent: player.selectionVisualIntent,
      automaticContinuationVisual: player.automaticContinuationVisual,
      detailsPending: player.detailsPending,
      contentState: player.contentState,
      isPlaying: player.playing,
      shuffleMode: player.shuffleMode,
      repeatMode: player.repeatMode,
      isAudioBusy: player.audioBusy || player.bookmarkRestoring,
      isSelectionPending: player.selectionPending,
      isTransportBusy: player.transportBusy,
      transportTransition: player.transportTransition,
      transportSettledRequestId: player.transportSettledRequestId,
      statusText: player.statusText,
      onOpenAudio: player.openAudio,
      onPrevious: player.previous,
      onNext: player.next,
      onPrepareTrackPreview: player.prepareTrackCardPreview,
      onPrimeTrackArtwork: player.primeTrackArtwork,
      onCommitTrackPreview: player.commitTrackCardPreview,
      onDiscardTrackPreview: player.discardTrackCardPreview,
      onPlayToggle: player.transitionPlayback,
      onShuffleCycle: player.cycleShuffleMode,
      onRepeatCycle: player.cycleRepeatMode,
      onMediaShuffle: player.cycleShuffleMode,
      onMediaRepeat: player.cycleRepeatMode,
    },
    timeline: {
      positionSeconds: player.progress,
      durationSeconds: player.duration,
      interaction: player.timelineInteraction,
      visualClock: player.visualTimelineClock,
      outputDelayMs: player.audioState?.outputDelayMs,
      bookmarkProgressMotion: player.bookmarkProgressMotion,
      onPreviewStart: player.startProgressPreview,
      onPreview: player.setProgress,
      onCommit: player.commitProgress,
      onCancelPreview: player.cancelProgressPreview,
    },
    volume: {
      valuePercent: player.volume,
      isBusy: player.volumeBusy,
      isDisabled: player.volumeDisabled,
      onChange: player.changeVolume,
    },
    queue: {
      // The queue and the playlist page must never disagree about a song, so
      // both consume the same merged rows (tag summary < hydration metadata <
      // windowed visual) instead of the raw filename-only `queueTracks`.
      tracks: playlistTracks,
      unavailableTrackIds: player.unavailableTrackIds,
      playlistName: player.playlistName,
      isOpen: player.queueOpen,
      onToggle: player.toggleQueue,
      onTrackSelect: (player.audioBusy || player.bookmarkRestoring) || player.transportBusy || player.timelineInteraction === 'seeking'
        ? undefined
        : player.selectQueueTrack,
    },
    playlist: {
      entryPosition: playlistEntryPosition,
      playbackDockTrack: playingIndex === undefined ? undefined : playlistTracks[playingIndex],
      isOpen: isPlaylistOpen,
      onOpenChange: handlePlaylistOpenChange,
      library: {
        isOpen: libraryRoute.view !== 'tracks',
        route: libraryRoute,
        onOpenOverview: openLibraryOverview,
        onSelectCategory: selectLibraryCategory,
        items: librarySources.filter(item => item.sourceKind !== 'streams').map((item) => {
          const first = item.tracks.find((descriptor) => descriptor.available)
          const scope = playlistScope(item)
          const firstRow: PlaylistTrackItemViewModel | undefined = first ? (scope === player.activePlaylistScope ? playlistTracks.find((row) => row.id === first.id) : undefined)
            ?? summariesByScope[scope]?.[first.id] ?? pendingPlaylistTrackRow(first) : undefined
          const artwork = first ? libraryArtwork.get(normalizeAudioSourcePath(first.sourcePath)) : undefined
          return {
          shareMembers: () => item.tracks.filter(track => track.available).map(track => ({ id: track.id, path: track.sourcePath, title: track.fileName })),
          scope, name: playlistDisplayName(item), trackCount: item.tracks.length, sourceKind: item.sourceKind,
          libraryAddedAtMs: item.libraryAddedAtMs, fileModifiedAtMs: item.fileModifiedAtMs,
          // The library owns sidebar previews across active-playlist changes.
          coverSourcePath: first?.sourcePath,
          coverTrack: firstRow ? { ...firstRow, ...artwork, coverThumbnail: artwork?.coverThumbnail ?? firstRow.coverThumbnail } : undefined,
          totalClock: formatPlaylistDurationLabel(
            playlistDurations.get(playlistScope(item))!,
            item.tracks.length,
          ),
        }}),
        albumLocation,
        artistLocation,
        onArtistLocationChange: setArtistLocation,
        albumArtistLocation,
        onAlbumArtistLocationChange: setAlbumArtistLocation,
        composerLocation,
        genreLocation,
        onGenreLocationChange: setGenreLocation,
        yearLocation,
        onYearLocationChange: setYearLocation,
        onComposerLocationChange: setComposerLocation,
        onAlbumLocationChange: setAlbumLocation,
        flatFolderLocation,
        onFlatFolderLocationChange: setFlatFolderLocation,
        folderLocation,
        isFolderRestorePending: player.libraryRestorePending,
        folderError: player.libraryFolderErrors[''],
        onFolderLocationChange: setFolderLocation,
        directoryModifiedAtMs,
        folderRoots: player.activeFolderPaths.map(path => {
          const source = player.libraryFolderPlaylists.find(item => normalizeAudioSourcePath(item.sourcePath) === normalizeAudioSourcePath(path))
          const error = player.libraryFolderErrors[path]
          const selection = player.folderSelection.committed?.roots.find(root => normalizeAudioSourcePath(root.path) === normalizeAudioSourcePath(path))
          return { path, label: source?.sourceName, directoryPaths: source?.directoryPaths, error, selection,
            status: error ? 'error' as const : source ? 'ready' as const : 'loading' as const }
        }),
        queueSongs,
        currentQueueEntryId: player.currentQueueEntryId,
        queueUnplayedEntryIds: new Set(player.libraryQueue.filter(e => e.playedAt === null).map(e => e.entryId)),
        queuePlayedCount: player.libraryQueue.filter(e => e.playedAt !== null).length,
        queueTotalCount: player.libraryQueue.length,
        onRenamePlaylist: player.renamePlaylist,
        onRemoveQueueEntries: player.removeQueueEntries,
        onClearQueue: player.clearLibraryQueue,
        onPlayQueueEntry: player.playLibraryQueue,
        bookmarks: player.bookmarks,
        onDeleteBookmarks: player.deleteBookmarks,
        onRestoreBookmark: player.restoreBookmark,
        allSongs: category === 'folder' || category === 'folders' || category === 'bookmarks' ? physicalSongs : allSongs,
        streamSongs,
        streamsLoading: player.streamsLoading,
        streamsError: player.streamsError,
        onRefreshStreams: () => { void player.refreshStreams() },
        onAddStream: player.addStream,
        onDeleteStreams: player.deleteStreams,
        streamSort,
        onStreamSortChange: setStreamSort,
        get mostPlayedSongs() { return mostSongs() },
        get highestRatedSongs() { return ratedSongs() },
        get lowestRatedSongs() { return lowestSongs() },
        mostPlayedCounts,
        allSongsLastPlayedAt,
        allSongsShuffleOrder: player.libraryShuffleOrder?.kind === libraryQueueKind ? player.libraryShuffleOrder.order : undefined,
        mostPlayedOptions,
        onMostPlayedOptionsChange: changeMostPlayedOptions,
        onClearMostPlayed: player.clearMostPlayed,
        get recentSongs() { return recentSongs() },
        get recentAddedSongs() { return recentAddedSongs() },
        get longSongs() { return longSongs() },
        longTracksMinDurationMs,
        onLongTracksMinDurationChange: changeLongTracksMinDuration,
        allSongsManualOrder: player.allSongsManualOrder,
        onReorderSongs: request => {
          if (request.scope !== null || !duplicatePaths.size) return player.reorderSongs(request)
          const full = physicalSongs.map(item => item.key)
          const orderedKeys = expandOrder(full,request.expectedKeys,request.orderedKeys,duplicatePaths)
          if (!orderedKeys) return Promise.resolve({ok:false,errorMessage:'分组已更改，请重新排序'})
          return player.reorderSongs({scope:null,expectedKeys:full,orderedKeys})
        },
        allSongsMetadataStatus: allSongsRowsReady ? 'ready' : 'loading',
        currentScope: browsedScope,
        activeScope: player.playbackSourceScope,
        onOpen: openLibrary,
        onSelect: browsePlaylist,
        onPlay: (scope) => {
          const item = librarySources.find((entry) => playlistScope(entry) === scope)
          const track = item?.tracks.find((entry) => entry.available)
          if (track && item) void player.selectPlaybackQueueTrack({ kind: 'playlist', sourceScope: scope,
            entries: item.tracks.map((entry) => ({ scope, trackId: entry.id })) }, track.id,
            { categoryContext: buildPlaylistCategoryContext(scope) })
        },
        onPlaySong: (scope, trackId, orderedSongs, sort, reverse, categoryContext) => {
          const action = libraryPrefs['列表/列表项目单击操作']
          if (action === '加入队列并停留在列表') {
            player.addToLibraryQueue({scope, songKeys:[trackId]}, libraryPrefs['队列/队列插入位置'] === '随机' ? 'random' : 'end')
            return
          }
          if (action === '播放并回到主界面') handlePlaylistOpenChange(false)
          if (libraryPrefs['列表/点击重播'] === false && currentTrackId === trackId) {
            if (!player.playing) player.togglePlayback()
            return
          }
          const allSongsSort = hasSongSortOptions(libraryQueueKind) && (sort === 'last-played' || sort === 'play-count' || sort === 'random') ? sort : undefined
          void player.selectPlaybackQueueTrack({ kind: libraryQueueKind, allSongsSort, allSongsShuffleReverse: allSongsSort === 'random' ? reverse : undefined,
            entries: orderedSongs ?? [{ scope, trackId }] }, trackId, categoryContext ? { categoryContext } : undefined)
        },
        onShufflePlay: (entries, sort, reverse) => {
          const allSongsSort = hasSongSortOptions(libraryQueueKind) && (sort === 'last-played' || sort === 'play-count' || sort === 'random') ? sort : undefined
          return player.shufflePlaybackQueue({ kind: libraryQueueKind, allSongsSort, allSongsShuffleReverse: allSongsSort === 'random' ? reverse : undefined, entries })
        },
        onSelectFolders: () => { void player.selectFolders() },
        foldersPinnedInSidebar,
        onToggleFoldersPin: toggleFoldersPin,
        pinnedCategoryIds,
        onToggleCategoryPin: toggleCategoryPin,
        isFolderRescanPending: player.libraryRescanPending,
        onRescanFolders: player.libraryRestorePending || player.libraryImportPending
          || player.libraryStatus === 'clearing' || !player.activeFolderPaths.length
          ? undefined : () => { void player.rescanSelectedLibraryFolders() },
        isPlaylistRescanPending: player.playlistRescanPending,
        onRescanPlaylists: player.libraryRestorePending || player.libraryImportPending
          || player.libraryStatus === 'clearing'
          ? undefined : (scope?: string) => { void player.rescanPlaylists(scope) },
        onImportPlaylist: () => { void player.importPlaylist() },
        isImportPending: player.libraryImportPending || player.deletePending || player.libraryStatus === 'clearing',
        isPlaylistRestorePending: player.playlistRestorePending,
        onCreatePlaylist: player.createPlaylist,
        onCreateEmptyPlaylist: player.createEmptyPlaylist,
        onAddToQueue: player.addToLibraryQueue,
        onAddCollectionsToQueue: player.addCollectionsToLibraryQueue,
        onPreparePlaylistAdd: preparePlaylistAdd,
        onAddToPlaylist: player.addToPlaylist,
        onRemoveFromPlaylist: player.removeFromPlaylist,
        onCreateAddPlaylist: createAddPlaylist,
        onDeleteSongs: libraryPrefs['列表/删除操作'] === false ? undefined : player.deleteSongs,
        isDeletePending: player.deletePending,
        onDeletePlaylists: player.deletePlaylists,
      },
      isOpenAudioDisabled: player.audioBusy || player.bookmarkRestoring
        || player.transportBusy
        || player.selectionPending
        || player.timelineInteraction === 'seeking',
      deleteScope: pageOrigin.kind !== 'playlist' ? player.activePlaylistScope : displayScope,
      canRemoveFromList: Boolean(browsedPlaylist && (browsedPlaylist.sourceKind === 'm3u8' || browsedPlaylist.sourceKind === 'custom')
        && !playbackQueueOrigin(browsedPlaylist)),
      onDeleteSongs: libraryPrefs['列表/删除操作'] === false ? undefined : player.deleteSongs,
      onReorderSongs: player.reorderSongs,
      onAddToQueue: player.addToLibraryQueue,
      onPreparePlaylistAdd: preparePlaylistAdd,
      onAddToPlaylist: player.addToPlaylist,
      onRemoveFromPlaylist: player.removeFromPlaylist,
      onCreateAddPlaylist: createAddPlaylist,
      isDeletePending: player.deletePending,
      onOpenAudio: player.openAudio,
      tracks: browsedTracks,
      artworkSource: isBrowsingActive ? player.playlistArtworkSource : libraryArtworkSource,
      fallbackArtworkSource: isBrowsingActive ? libraryArtworkSource : undefined,
      heroDisplayRevision: browsedPlaylist
        ? playlistArtworkRevision(browsedPlaylist)
        : player.playlistDurationTracks && playlistArtworkRevision({ tracks: player.playlistDurationTracks }),
      unavailableTrackIds: browsedUnavailableIds,
      playlistName: browsedPlaylist ? playlistDisplayName(browsedPlaylist) : isBrowsingActive ? player.playlistName : '未选择文件夹',
      metadataStatus: playlistRowsReady ? 'ready' : 'loading',
      totalDurationSeconds: browsedDuration.totalSeconds,
      totalDurationStatus: browsedDuration.status,
      totalDurationDetail: browsedDuration.detail,
      currentTrackId: player.track?.id ?? null,
      shuffleMode: player.shuffleMode,
      onShuffleCycle: player.cycleShuffleMode,
      onShufflePlay: displayScope ? (orderedTrackIds) => player.shufflePlaybackQueue({
        ...pageOrigin,
        entries: orderedTrackIds.map((trackId) => ({ scope: displayScope, trackId })),
      }) : undefined,
      onTrackSelect: (player.audioBusy || player.bookmarkRestoring) || player.transportBusy || player.timelineInteraction === 'seeking'
        ? undefined
        : handlePlaylistTrackSelect,
      onVisibleTrackIdsChange: isBrowsingActive ? player.setVisiblePlaylistTrackIds : handleLibraryVisibleTrackIds,
    },
    feedback: {
      ratingsByTrackId: player.ratingsByTrackId,
      onRatingChange: handleRatingChange,
      value: player.currentFeedback,
      valuesByTrackId: player.feedbackByTrackId,
      onToggle: handleFeedbackToggle,
    },
  }

  const devAudioToolsViewModel: DevAudioToolsViewModel = {
    fileName: player.currentAudioTrack?.fileName ?? null,
    hasTrack: Boolean(player.audioState?.currentTrackId),
    phase: player.audioState?.phase ?? 'idle',
    title: player.track?.title ?? null,
    isPlaying: player.playing,
    isAudioBusy: (player.audioBusy || player.bookmarkRestoring) || player.selectionPending || player.timelineInteraction === 'seeking',
    isTransportBusy: player.transportBusy,
    statusText: player.statusText,
    positionSeconds: player.progress,
    durationSeconds: player.duration,
    onOpen: player.openAudio,
    onOpenAndPlay: player.openAudioAndPlay,
    onPlayToggle: player.togglePlayback,
    onPreview: player.setProgress,
    onCommit: player.commitProgress,
    onRefresh: player.refreshAudioState,
    onStop: player.stopAudioPlayback,
  }

  return (
    <ArtworkProvider paths={artPaths}>
    <ShareTracks.Provider value={share}>
    <OpenTrackInfo.Provider value={openInfo}>
    {info && <TrackInfoDialog key={info.path} target={info} onClose={() => setInfo(null)}
      count={stats?.playCount ?? 0} lastPlayed={player.recentlyPlayed.find(item => item.sourcePath === infoKey)?.lastPlayedAt ?? stats?.lastPlayedAt}
      onReset={() => player.resetSongStats(info.path)} onNavigate={navigateInfo}
      onEditUrl={url => player.addStream({ url }, info.path)}
      onSaved={() => player.refreshEditedTrack(info.path)} />}
    <DevAudioToolsAvailability>
      {(isAvailable) => (
        <PlayerSurface
          viewModel={viewModel}
          memoryTargetVisible={memoryTargetVisible}
          preloadAllSongs={Boolean(!isPlaylistOpen && player.startupRestoreReady && (player.playbackQueueKind === 'queue' || player.playbackQueueKind === 'streams' || player.playbackQueueKind === 'lowest-rated' || player.playbackQueueKind === 'highest-rated' || player.playbackQueueKind === 'most-played' || player.playbackQueueKind === 'all-songs' || player.playbackQueueKind === 'recent-played' || player.playbackQueueKind === 'recent-added' || player.playbackQueueKind === 'long-tracks'))}
          onPlaylistNavigationSettled={() => setPlaylistArtworkSettled(true)}
          startupReady={player.startupRestoreReady && (startupRowsReady || startupRowsTimedOut)}
          startupError={startupRowsTimedOut}
          librarySettings={{
            scanning: player.libraryRescanPending || player.playlistRescanPending,
            scan: player.libraryRestorePending || player.libraryImportPending || player.libraryStatus === 'clearing'
              ? undefined : async full => {
                await player.rescanSelectedLibraryFolders()
                if (full) await player.rescanPlaylists()
              },
            backupTracks: () => {
              const tracks = player.backupTracks()
              const selected = new Set(tracks.map(t=>t.sourcePath))
              const songs = allSongDescriptors.filter(s=>selected.has(s.sourcePath)).map(song=>{
                const row = summariesByScope[song.scope]?.[song.trackId] ?? song.track
                const duration = durationData.durationsByScope.get(song.scope)?.get(song.sourcePath)
                return {...song,track:{...row,grouping:libraryPrefs,durationSeconds:duration == null ? row.durationSeconds : duration/1000}}
              })
              return {
                tracks,
                albums: albumEntries(songs),
                artists: artistEntries(songs, 'artist'),
                albumArtists: artistEntries(songs, 'album-artist'),
                composers: artistEntries(songs, 'composer'),
                genres: genreEntries(songs),
                songMeta: new Map(songs.map(s => [s.sourcePath, {
                  title: s.track.title,
                  artist: s.track.artist,
                  albumArtist: s.track.albumArtist,
                }])),
                durations: new Map(songs.map(s => [s.sourcePath, (s.track.durationSeconds ?? 0) * 1000])),
              }
            },
            exportLists: player.exportLists,
            resetStatistics: player.resetStatistics,
            counts: libraryCounts,
            selectedFolderCount: player.selectedFolderPaths.length,
            status: player.libraryStatus,
            errors: player.libraryFolderErrors,
            onClear: player.clearSelectedLibraryFolders,
          }}
          devAudioTools={isAvailable ? {
            isOpen: isDevAudioToolsOpen,
            onOpenChange: setIsDevAudioToolsOpen,
            content: (
              <DevAudioToolsSlot
                viewModel={devAudioToolsViewModel}
                isOpen={isDevAudioToolsOpen}
                onClose={handleDevAudioToolsClose}
              />
            ),
          } : undefined}
        />
      )}
    </DevAudioToolsAvailability>
    </OpenTrackInfo.Provider>
    </ShareTracks.Provider>
    </ArtworkProvider>
  )
}

export default PlayerShell
