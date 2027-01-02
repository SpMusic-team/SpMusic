import type { RatingMode } from './trackRating'
import type { MostPlayedOptions } from './mostPlayed'
import type { StreamSort } from './streams'
import type { BookmarkEntry } from './bookmarks'
import type { MediaLibraryCategoryId, MediaLibraryRoute } from '@/features/player/model/mediaLibraryCategories'
import type { LibraryFolderSettings, DirectoryChildren, ReplaceLibraryFoldersInput, RootSelection } from '@/features/player/services/audioCommands'
import type { PlaylistArtworkSource } from '@/features/player/model/playlistArtworkStore'
import type { CoverPresentation } from '@/features/player/model/playlistCoverReadiness'
import type { RepeatMode, ShuffleMode } from '@/features/player/model/playbackModes'
import type { PlaylistDurationStatus } from '@/features/player/model/playlistDuration'
import type { Track, TrackArtwork, TrackArtworkPrefetchCandidate, TrackFeedback, TrackRating, TrackSummary } from '@/features/player/model/playerTypes'
import type { PlayerVisualTimelineClock } from '@/features/player/model/visualTimelineClock'
import type { PlaybackCategoryContext, PlaybackQueueEntry } from '@/features/player/model/playbackQueue'
import type { AllSongsSort } from './allSongsListOptions'
import type { AudioOutputInfo, AudioTransportTarget, AudioTransportTransition } from '@/features/player/services/audioCommands'

export type PlayerContentState = 'empty' | 'loading' | 'track' | 'error'

export type TrackSelectionVisualSource = 'previous' | 'next' | 'automatic' | 'queue'

export type TrackSelectionVisualIntent = {
  requestId: number
  sequence: number
  targetTrackId: string
  direction: -1 | 1
  source: TrackSelectionVisualSource
  progressStartRatio: number
  preservePlayingVisual: boolean
  previewTokenId?: number
}

export type TrackCardPreviewToken = Readonly<{
  id: number
  originTrackId: string
  targetTrackId: string
  direction: -1 | 1
  track: Track
  artwork: TrackArtwork
  crossesCategoryBoundary?: boolean
  categoryBoundaryLabel?: string
}>

export type PlayerPlaybackViewModel = {
  moreActions?: PlayerMoreActions
  track: Track | null
  audioOutputInfo?: AudioOutputInfo | null
  artwork?: TrackArtwork | null
  artworkPrefetchCandidate?: TrackArtworkPrefetchCandidate | null
  artworkPrefetchCandidates?: readonly TrackArtworkPrefetchCandidate[]
  selectionActivitySequence?: number
  selectionVisualIntent?: TrackSelectionVisualIntent | null
  automaticContinuationVisual?: boolean
  detailsPending?: boolean
  contentState?: PlayerContentState
  isPlaying: boolean
  shuffleMode: ShuffleMode
  repeatMode: RepeatMode
  isAudioBusy: boolean
  isSelectionPending?: boolean
  isTransportBusy: boolean
  transportTransition?: AudioTransportTransition | null
  transportSettledRequestId?: number | null
  statusText: string
  onOpenAudio: () => void
  onPrevious: () => void
  onNext: () => void
  onPrepareTrackPreview?: (direction: -1 | 1) => TrackCardPreviewToken | Promise<TrackCardPreviewToken | null>
  onPrimeTrackArtwork?: (direction: -1 | 1) => void
  onCommitTrackPreview?: (tokenId: number, onSelected?: (intent: TrackSelectionVisualIntent) => void) => boolean
  onDiscardTrackPreview?: (tokenId: number) => void
  onPlayToggle: (request: PlayerPlaybackTransitionRequest) => Promise<PlayerPlaybackTransitionResult>
  onShuffleCycle: () => void
  onRepeatCycle: () => void
  onMediaShuffle?: (mode: ShuffleMode) => void
  onMediaRepeat?: (mode: RepeatMode) => void
}

export type PlayerMoreActions = PlaylistAddCallbacks & {
  trackId: string
  onBookmark?: () => boolean
  disabled?: boolean
  deleteSnapshot?: PlaylistDeleteSnapshot
  addSnapshot?: PlaylistAddSnapshot
  onDeleteSongs?: PlaylistDeleteAction
  onPrepareNavigation?: () => void
  onPlaylistPickerOpenChange?: (open: boolean) => void
  desktopLyrics?: Pick<import('../hooks/useDesktopLyrics').DesktopLyricsController, 'enabled' | 'busy' | 'toggle'>
  onGenre?: () => void
  onListeningHistory?: () => void
  onArtist?: () => void
  onArtistSongs?: () => void
  onTrackDestination?: (target: 'album' | 'folder') => void
  onAlbum?: () => void
  onFolder?: () => void
  navigationUnavailableReason?: string
}

export type PlayerPlaybackTransitionRequest = {
  requestId: number
  expectedTrackId: string
  target: AudioTransportTarget
  durationMs: number
}

export type PlayerPlaybackTransitionResult = {
  requestId: number
  completed: boolean
}

export type PlayerTimelineInteraction = 'following' | 'previewing' | 'seeking'

export type PlayerTimelineViewModel = {
  positionSeconds: number
  durationSeconds: number
  interaction: PlayerTimelineInteraction
  visualClock?: PlayerVisualTimelineClock
  outputDelayMs?: number
  bookmarkProgressMotion?: { key: string; startRatio: number; targetPositionMs: number; ready: boolean } | null
  onPreviewStart: () => void
  onPreview: (positionSeconds: number) => void
  onCommit: (positionSeconds: number) => void
  onCancelPreview: () => void
}

export type PlayerVolumeViewModel = {
  valuePercent: number
  isBusy: boolean
  isDisabled: boolean
  onChange: (valuePercent: number) => void
}

export type PlayerQueueViewModel = {
  tracks: TrackSummary[]
  unavailableTrackIds?: ReadonlySet<string>
  playlistName?: string
  isOpen: boolean
  onToggle: () => void
  onTrackSelect?: (trackId: string) => void
}

export type PlaylistCoverImage = Readonly<{
  src: string
  width: number
  height: number
  encodedBytes: number
}>

export type PlaylistTrackItemViewModel = TrackSummary
  & Partial<Pick<Track, 'durationSeconds' | 'fileExtension' | 'coverTone' | 'coverImage' | 'coverImageFallback' | 'audioFormat' | 'coverPresentation'>>
  & Readonly<{
    hasLocalArtwork?: boolean
    /**
     * Token of exactly the snapshot `coverThumbnail` came from.
     *
     * This is the name the publishing lanes already use: `PlaylistTrackVisual`
     * carries `presentation`, and `withReadOnlyArtworkFallback` layers it under
     * the same key, so a row built from either source exposes the token here
     * beside the image it describes. A consumer must render `coverThumbnail` and
     * report this token: without it the report is a bare URL nobody can attribute.
     */
    presentation?: CoverPresentation
    /** Raw library tags: undefined while pending, null when absent. */
    grouping?: Readonly<Record<string,string | number | boolean>>
    libraryAlbumName?: string | null
    libraryArtistName?: string | null
    libraryComposerName?: string | null
    libraryGenreName?: string | null
    libraryYear?: number | null
    libraryTrackNumber?: number | null
    libraryDiscNumber?: number | null
    albumArtist?: string | null
    coverThumbnail?: PlaylistCoverImage
  }>

export type PlaylistTrackMetadata = Pick<
  Track,
  'id' | 'songId' | 'title' | 'artist' | 'album' | 'stream' | 'durationSeconds' | 'fileExtension' | 'coverTone' | 'audioFormat'
> & Readonly<{
  hasLocalArtwork: boolean
  libraryTrackNumber?: number | null
  libraryDiscNumber?: number | null
}>

// Visual completion cannot overwrite text or duration from the metadata lane.
export type PlaylistTrackVisual = Pick<Track, 'id' | 'coverTone'> & Readonly<{
  hasLocalArtwork: boolean
  coverThumbnail?: PlaylistCoverImage
  /**
   * Token of exactly the snapshot `coverThumbnail` came from.
   *
   * Consumers render the image and report the token of the same snapshot, so a
   * failure can be attributed to the publication it belongs to instead of being
   * matched by URL across owners.
   */
  presentation?: import('./playlistCoverReadiness').CoverPresentation
}>

export type PlaylistLibraryItem = {
  shareMembers?: () => { id: string; path: string; title: string }[]
  libraryAddedAtMs?: number
  fileModifiedAtMs?: number
  scope: string
  name: string
  trackCount: number
  coverTrack?: PlaylistTrackItemViewModel
  coverSourcePath?: string
  totalClock?: string | null
  sourceKind?: 'folder' | 'm3u8' | 'custom' | 'streams'
}

export type AllSongsItem = Readonly<{
  key: string
  scope: string
  trackId: string
  sourcePath: string
  fileCreatedAtMs?: number | null
  fileModifiedAtMs?: number | null
  libraryAddedAtMs?: number | null
  track: PlaylistTrackItemViewModel
  available: boolean
  artworkRevision?: number
}>

export type PlaylistDeleteSnapshot = Readonly<{
  /** Root management uses playlist scopes as keys; undefined targets songs. */
  target?: 'playlists' | 'bookmarks' | 'queue'
  /** Local song key at each queue entry or bookmark index. */
  files?: readonly (string | undefined)[]
  scope: string | null
  songKeys: readonly string[]
  canRemoveFromList: boolean
  canDeleteFiles?: boolean
}>

export type PlaylistDeleteResult = Readonly<{
  succeededKeys: readonly string[]
  failedKeys: readonly string[]
  errorMessage?: string
}>

export type PlaylistDeleteMode = 'list' | 'files'
export type PlaylistDeleteAction = (snapshot: PlaylistDeleteSnapshot, mode: PlaylistDeleteMode) => Promise<PlaylistDeleteResult>

export type SongReorderRequest = Readonly<{ scope: string | null; expectedKeys: readonly string[]; orderedKeys: readonly string[] }>
export type SongReorderAction = (request: SongReorderRequest) => Promise<{ ok: boolean; errorMessage?: string }>

export type PlaylistAddSnapshot = Readonly<{ scope: string | null; songKeys: readonly string[] }>
export type PlaylistAddTarget = PlaylistLibraryItem & Readonly<{ containedCount: number; containsAll: boolean; canRepeat?: boolean }>
export type PlaylistAddRequest = Readonly<{ snapshot: PlaylistAddSnapshot; targets: readonly PlaylistAddTarget[]; suggestedName?: string; artworkSource?: PlaylistArtworkSource }>
export type PlaylistInsertionPosition = 'start' | 'end' | 'random'
export type PlaylistAddResult = Readonly<{
  targetScope: string
  addedCount: number
  removedCount?: number
  alreadyPresentCount: number
  failedKeys: readonly string[]
  errorMessage?: string
}>
export type PlaylistAddAction = (snapshot: PlaylistAddSnapshot, targetScope: string, position?: PlaylistInsertionPosition) => Promise<PlaylistAddResult>
export type PlaylistRemoveAction = (snapshot: PlaylistAddSnapshot, targetScope: string) => Promise<PlaylistAddResult>
export type PlaylistAddCallbacks = {
  onAddToQueue?: (snapshot: PlaylistAddSnapshot, placement?: import('./selectionActions').QueuePlacement) => boolean
  onAddCollectionsToQueue?: (scopes: readonly string[], placement?: import('./selectionActions').QueuePlacement) => boolean
  onPreparePlaylistAdd?: (snapshot: PlaylistAddSnapshot) => PlaylistAddRequest | undefined
  onAddToPlaylist?: PlaylistAddAction
  onRemoveFromPlaylist?: PlaylistRemoveAction
  onCreateAddPlaylist?: (name: string, snapshot: PlaylistAddSnapshot) => PlaylistAddRequest | undefined
}

export type PlaylistLibraryViewModel = PlaylistAddCallbacks & {
  streamSongs?: readonly AllSongsItem[]
  streamsLoading?: boolean
  streamsError?: string | null
  onRefreshStreams?: () => void
  onAddStream?: (input: { url: string; title?: string }) => Promise<boolean>
  onDeleteStreams?: PlaylistDeleteAction
  streamSort?: StreamSort
  onStreamSortChange?: (sort: StreamSort) => void
  currentQueueEntryId?: string | null
  queueSongs?: readonly AllSongsItem[]
  queueUnplayedEntryIds?: ReadonlySet<string>
  queuePlayedCount?: number
  queueTotalCount?: number
  onRenamePlaylist?: (scope: string, name: string) => boolean
  onRemoveQueueEntries?: (ids: readonly string[]) => boolean
  onClearQueue?: () => boolean
  onPlayQueueEntry?: (entryId?: string, shuffle?: boolean) => Promise<boolean>
  bookmarks?: readonly BookmarkEntry[]
  onDeleteBookmarks?: (ids: readonly string[]) => boolean
  onRestoreBookmark?: (bookmark: BookmarkEntry, item: AllSongsItem) => Promise<boolean>

  genreLocation?: import('./genreLibrary').GenreLocation
  onGenreLocationChange?: (location: import('./genreLibrary').GenreLocation) => void
  yearLocation?: import('./yearLibrary').YearLocation
  onYearLocationChange?: (location: import('./yearLibrary').YearLocation) => void
  artistLocation?: import('./artistLibrary').ArtistLocation
  onArtistLocationChange?: (location: import('./artistLibrary').ArtistLocation) => void
  albumArtistLocation?: import('./artistLibrary').ArtistLocation
  onAlbumArtistLocationChange?: (location: import('./artistLibrary').ArtistLocation) => void
  composerLocation?: import('./artistLibrary').ArtistLocation
  onComposerLocationChange?: (location: import('./artistLibrary').ArtistLocation) => void
  albumLocation?: string | null
  onAlbumLocationChange?: (key: string | null) => void
  folderRoots?: readonly { path: string; label?: string; directoryPaths?: readonly string[]; status: 'loading' | 'ready' | 'error'; error?: string; selection?: RootSelection }[]
  directoryModifiedAtMs?: ReadonlyMap<string, number>
  isFolderRestorePending?: boolean
  folderError?: string
  flatFolderLocation?: { rootPath: string; directoryPath: string } | null
  onFlatFolderLocationChange?: (location: { rootPath: string; directoryPath: string } | null) => void
  folderLocation?: { rootPath: string; directoryPath: string } | null
  onFolderLocationChange?: (location: { rootPath: string; directoryPath: string } | null) => void
  route?: MediaLibraryRoute
  onOpenOverview?: () => void
  onSelectCategory?: (categoryId: MediaLibraryCategoryId) => void
  isOpen: boolean
  items: readonly PlaylistLibraryItem[]
  lowestRatedSongs?: readonly AllSongsItem[]
  highestRatedSongs?: readonly AllSongsItem[]
  mostPlayedSongs?: readonly AllSongsItem[]
  mostPlayedCounts?: ReadonlyMap<string, number>
  allSongsLastPlayedAt?: ReadonlyMap<string, number>
  allSongsShuffleOrder?: readonly string[]
  mostPlayedOptions?: MostPlayedOptions
  onMostPlayedOptionsChange?: (value: MostPlayedOptions) => void
  onClearMostPlayed?: () => void
  recentSongs?: readonly AllSongsItem[]
  recentAddedSongs?: readonly AllSongsItem[]
  longSongs?: readonly AllSongsItem[]
  longTracksMinDurationMs?: number
  onLongTracksMinDurationChange?: (value: number) => void
  allSongs?: readonly AllSongsItem[]
  allSongsMetadataStatus?: 'loading' | 'ready'
  allSongsManualOrder?: boolean
  onReorderSongs?: SongReorderAction
  currentScope?: string | null
  activeScope?: string | null
  onOpen: () => void
  onSelect: (scope: string) => void
  onPlay: (scope: string) => void
  onPlaySong?: (scope: string, trackId: string, orderedSongs?: readonly PlaybackQueueEntry[], allSongsSort?: AllSongsSort, allSongsShuffleReverse?: boolean, categoryContext?: PlaybackCategoryContext) => void
  onShufflePlay?: (orderedSongs: readonly PlaybackQueueEntry[], allSongsSort?: AllSongsSort, allSongsShuffleReverse?: boolean) => Promise<boolean> | boolean
  onSelectFolders?: () => void
  onRescanFolders?: () => void
  isFolderRescanPending?: boolean
  onRescanPlaylists?: (scope?: string) => void
  isPlaylistRescanPending?: boolean
  foldersPinnedInSidebar?: boolean
  onToggleFoldersPin?: () => void
  pinnedCategoryIds?: readonly MediaLibraryCategoryId[]
  onToggleCategoryPin?: (categoryId: MediaLibraryCategoryId) => void
  onImportPlaylist?: () => void
  isImportPending?: boolean
  isPlaylistRestorePending?: boolean
  onCreatePlaylist?: (name: string, songKeys: readonly string[]) => string | null
  /** Creates a blank custom playlist; returns its scope, or null when the name is blank or the library is busy. */
  onCreateEmptyPlaylist?: (name: string) => string | null
  onDeleteSongs?: PlaylistDeleteAction
  isDeletePending?: boolean
  onDeletePlaylists?: (scopes: readonly string[], mode: PlaylistDeleteMode) => Promise<PlaylistDeleteResult>
}

export type PlayerPlaylistViewModel = PlaylistAddCallbacks & {
  onReorderSongs?: SongReorderAction
  deleteScope?: string | null
  canRemoveFromList?: boolean
  onDeleteSongs?: PlaylistDeleteAction
  isDeletePending?: boolean
  artworkSource?: PlaylistArtworkSource
  fallbackArtworkSource?: PlaylistArtworkSource
  heroDisplayRevision?: number
  entryPosition?: Readonly<{ requestId: number; target: 'top' | 'current-track' }>
  library?: PlaylistLibraryViewModel
  playbackDockTrack?: PlaylistTrackItemViewModel
  isOpen: boolean
  onOpenChange: (isOpen: boolean, currentSource?: boolean) => void
  isOpenAudioDisabled?: boolean
  onOpenAudio?: () => void
  tracks: PlaylistTrackItemViewModel[]
  unavailableTrackIds?: ReadonlySet<string>
  playlistName?: string
  /**
   * Readiness of the list's real tag text. `loading` means the rows are not
   * trustworthy yet and the panel must show a loading state instead of
   * placeholder song text. Missing means ready, so existing callers that build
   * the view model directly keep their current behaviour.
   */
  metadataStatus?: 'loading' | 'ready'
  currentTrackId?: string | null
  totalDurationSeconds?: number
  totalDurationStatus?: PlaylistDurationStatus
  totalDurationDetail?: string
  shuffleMode: ShuffleMode
  onShuffleCycle: () => void
  onTrackSelect?: (trackId: string, orderedTrackIds?: readonly string[]) => void
  onShufflePlay?: (orderedTrackIds: readonly string[]) => Promise<boolean> | boolean
  onVisibleTrackIdsChange?: (trackIds: readonly string[], keepPersistentArtwork?: boolean, showArtwork?: boolean, demand?: PlaylistArtworkDemand) => void
}

export type PlaylistArtworkDemand = {
  atScrollStart?: boolean
  scrollingFast?: boolean
  sweepIds?: readonly string[]
  settledEdgeIds?: readonly string[]
  scrollDirection?: -1 | 0 | 1
  visibleIds: readonly string[]
  prefetchIds: readonly string[]
  heldIds: readonly string[]
  coverCssPixels: number
  dpr: number
  /**
   * Continuously measured tier for the hero, and the ONLY source of the hero
   * lane's tier.
   *
   * The panel measures the hero's box and sends the result with this viewport
   * report. A number above 256 starts (or re-tiers) the hero's own read; `undefined`
   * is the withdrawal signal — `useHeroTier(enabled: false)` produces it when the
   * panel leaves or goes offscreen — and it releases the high-tier image so the
   * hero falls back to the row preview. Ordinary rows never consume this value:
   * they are always read at 256.
   *
   * A caller that does not measure at all falls back to one-shot measurement
   * (`selectHeroEdge()`) on its own side.
   */
  heroEdge?: number
}

export type PlayerFeedbackViewModel = {
  ratingsByTrackId?: Readonly<Record<string, TrackRating>>
  onRatingChange?: (trackId: string, rating: TrackRating, mode?: RatingMode) => void
  value?: TrackFeedback
  valuesByTrackId?: Readonly<Record<string, TrackFeedback>>
  onToggle: (feedback: TrackFeedback, mode?: RatingMode) => void
}

export type FolderSelectionViewModel = {
  isOpen: boolean
  committed: LibraryFolderSettings | null
  isSaving: boolean
  error?: string
  onOpenChange: (open: boolean) => void
  onPickFolders: () => Promise<string[] | null>
  onListDirectories: (input: { rootPath: string; directoryPath: string }) => Promise<DirectoryChildren>
  onSave: (input: ReplaceLibraryFoldersInput) => Promise<void>
}

export type PlayerUiViewModel = {
  search?: {
    queryRequest?: { text: string }
    allSongs?: readonly AllSongsItem[]
    metadataStatus?: 'loading' | 'ready'
    isOpen: boolean
    onOpenChange: (open: boolean) => void
    onPlaySong?: PlaylistLibraryViewModel['onPlaySong']
    onShufflePlay?: PlaylistLibraryViewModel['onShufflePlay']
  }
  folderSelection?: FolderSelectionViewModel
  playback: PlayerPlaybackViewModel
  timeline: PlayerTimelineViewModel
  volume: PlayerVolumeViewModel
  queue: PlayerQueueViewModel
  playlist: PlayerPlaylistViewModel
  feedback: PlayerFeedbackViewModel
}

export type DevAudioToolsViewModel = {
  fileName: string | null
  hasTrack: boolean
  phase: string
  title: string | null
  isPlaying: boolean
  isAudioBusy: boolean
  isTransportBusy: boolean
  statusText: string
  positionSeconds: number
  durationSeconds: number
  onOpen: () => void
  onOpenAndPlay: () => void
  onPlayToggle: () => void
  onPreview: (positionSeconds: number) => void
  onCommit: (positionSeconds: number) => void
  onRefresh: () => void
  onStop: () => void
}
