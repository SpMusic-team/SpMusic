import { createElement, type ComponentType, type SVGProps } from 'react'
import { Checklist, Chevron, Loop, Play, Speaker, XMark } from 'react-ios-icons'
import type { SystemIcon, SystemIconProvider } from '@/icons/types'

type AnyIconProps = Record<string, unknown>

function libraryIcon(Icon: ComponentType<AnyIconProps>, extraProps: AnyIconProps = {}): SystemIcon {
  return function IosLibraryIcon(props) {
    return createElement(Icon, { ...props, ...extraProps })
  }
}

function pathIcon(paths: Array<Record<string, unknown>>): SystemIcon {
  return function IosPathIcon(props: SVGProps<SVGSVGElement>) {
    return createElement('svg', { width: 48, height: 48, viewBox: '0 0 48 48', fill: 'none', xmlns: 'http://www.w3.org/2000/svg', ...props },
      ...paths.map((pathProps, index) => createElement('path', { key: index, ...pathProps })),
    )
  }
}

const stroke = {
  stroke: 'currentColor',
  strokeWidth: 3.4,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
}

const fill = { fill: 'currentColor' }

const MinimizeIcon = pathIcon([{ ...stroke, d: 'M13 24h22' }])
const SquareIcon = pathIcon([{ ...stroke, d: 'M15 15h18v18H15z' }])
const RestoreIcon = pathIcon([
  { ...stroke, d: 'M13 19h16v16H13z' },
  { ...stroke, d: 'M19 13h16v16' },
])
const FullscreenIcon = pathIcon([
  { ...stroke, d: 'M17 13h-4v4M13 13l9 9M31 35h4v-4M35 35l-9-9M31 13h4v4M35 13l-9 9M17 35h-4v-4M13 35l9-9' },
])
const PauseIcon = pathIcon([
  { ...fill, d: 'M17 13c-1.1 0-2 .9-2 2v18c0 1.1.9 2 2 2s2-.9 2-2V15c0-1.1-.9-2-2-2ZM31 13c-1.1 0-2 .9-2 2v18c0 1.1.9 2 2 2s2-.9 2-2V15c0-1.1-.9-2-2-2Z' },
])
const PreviousIcon = pathIcon([
  { ...fill, d: 'M14 13c1.1 0 2 .9 2 2v6.15l14.1-7.75c1.32-.73 2.9.23 2.9 1.74v17.72c0 1.51-1.58 2.47-2.9 1.74L16 26.85V33c0 1.1-.9 2-2 2s-2-.9-2-2V15c0-1.1.9-2 2-2Z' },
])
const NextIcon = pathIcon([
  { ...fill, d: 'M34 13c-1.1 0-2 .9-2 2v6.15L17.9 13.4c-1.32-.73-2.9.23-2.9 1.74v17.72c0 1.51 1.58 2.47 2.9 1.74L32 26.85V33c0 1.1.9 2 2 2s2-.9 2-2V15c0-1.1-.9-2-2-2Z' },
])
const ThumbLikeIcon = pathIcon([
  { ...stroke, d: 'M17 21v18M17 21l6-11c.7-1.28 2.55-.95 2.78.49l.72 4.51c.17 1.08-.14 2.18-.86 3L23 21h11.2c2.5 0 4.38 2.27 3.91 4.73l-1.71 9C36.05 36.63 34.39 38 32.46 38H17M17 21h-5c-1.66 0-3 1.34-3 3v12c0 1.66 1.34 3 3 3h5' },
])
const ThumbLikeFilledIcon = pathIcon([
  { ...fill, d: 'M16 20.4 22 9.4c1.2-2.2 4.37-1.64 4.76.83l.72 4.51c.22 1.39-.18 2.81-1.11 3.86l-.35.4H34.2c3.13 0 5.48 2.84 4.89 5.91l-1.71 9C36.94 36.28 34.86 38 32.46 38H16V20.4ZM12 21h2v18h-2c-2.2 0-4-1.8-4-4V25c0-2.2 1.8-4 4-4Z' },
])
const ThumbDislikeIcon = pathIcon([
  { ...stroke, d: 'M17 27V9M17 27l6 11c.7 1.28 2.55.95 2.78-.49l.72-4.51c.17-1.08-.14-2.18-.86-3L23 27h11.2c2.5 0 4.38-2.27 3.91-4.73l-1.71-9C36.05 11.37 34.39 10 32.46 10H17M17 27h-5c-1.66 0-3-1.34-3-3V12c0-1.66 1.34-3 3-3h5' },
])
const ThumbDislikeFilledIcon = pathIcon([
  { ...fill, d: 'M16 27.6 22 38.6c1.2 2.2 4.37 1.64 4.76-.83l.72-4.51c.22-1.39-.18-2.81-1.11-3.86l-.35-.4H34.2c3.13 0 5.48-2.84 4.89-5.91l-1.71-9C36.94 11.72 34.86 10 32.46 10H16v17.6ZM12 27h2V9h-2c-2.2 0-4 1.8-4 4v10c0 2.2 1.8 4 4 4Z' },
])
const MoreIcon = pathIcon([
  { ...fill, d: 'M24 14a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM24 27a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM24 40a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z' },
])
const ShuffleIcon = pathIcon([
  { ...stroke, d: 'M8.5 15.5H15.5C19 15.5 21.3 17.2 23.35 20.35L26.65 25.65C28.7 28.8 31 30.5 34.5 30.5H40M34 24.5L40 30.5L34 36.5M8.5 32.5H15.5C18.2 32.5 20.2 31.5 22 29.45M27 18.55C28.8 16.5 30.8 15.5 33.5 15.5H40M34 9.5L40 15.5L34 21.5' },
])
const ShuffleOffIcon = pathIcon([
  { ...stroke, d: 'M8.5 15.5H15.5C19 15.5 21.3 17.2 23.35 20.35L26.65 25.65C28.7 28.8 31 30.5 34.5 30.5H40M34 24.5L40 30.5L34 36.5M8.5 32.5H15.5C18.2 32.5 20.2 31.5 22 29.45M27 18.55C28.8 16.5 30.8 15.5 33.5 15.5H40M34 9.5L40 15.5L34 21.5M10.5 10.5L37.5 37.5' },
])
const ShuffleCategoryOrderIcon = pathIcon([
  { ...stroke, d: 'M5.5 15.5H9.5M5.5 24H9.5M5.5 32.5H9.5M13.5 15.5H17.5C21 15.5 23.3 17.2 25.35 20.35L28.65 25.65C30.7 28.8 33 30.5 36.5 30.5H40M34 24.5L40 30.5L34 36.5M13.5 32.5H17.5C20.2 32.5 22.2 31.5 24 29.45M29 18.55C30.8 16.5 32.8 15.5 35.5 15.5H40M34 9.5L40 15.5L34 21.5' },
])
const ShuffleCategoryRandomIcon = pathIcon([
  { ...stroke, d: 'M8.5 15.5H15.5C19 15.5 21.3 17.2 23.35 20.35L26.65 25.65C28.7 28.8 31 30.5 34.5 30.5H40M34 24.5L40 30.5L34 36.5M8.5 32.5H15.5C18.2 32.5 20.2 31.5 22 29.45M27 18.55C28.8 16.5 30.8 15.5 33.5 15.5H40M34 9.5L40 15.5L34 21.5M7 39H9.5M15 39H17.5' },
])
const ShuffleSongsAndCategoriesIcon = pathIcon([
  { ...stroke, d: 'M5.5 13H9.5M5.5 21.5H9.5M5.5 30H9.5M13.5 13H17.5C21 13 23.3 14.7 25.35 17.85L28.65 23.15C30.7 26.3 33 28 36.5 28H40M34 22L40 28L34 34M13.5 30H17.5C20.2 30 22.2 29 24 26.95M29 16.05C30.8 14 32.8 13 35.5 13H40M34 7L40 13L34 19M5.5 39.5H12.5M9.5 36.5L12.5 39.5L9.5 42.5M18 39.5H20.5' },
])
const RepeatOneIcon = pathIcon([
  { ...stroke, d: 'M14 16h18M32 16l-5-5M32 16l-5 5M34 32H16M16 32l5 5M16 32l5-5' },
  { ...fill, d: 'M31 26.5h1.8v10H30V30l-1.7 1.15-1.3-1.95 4-2.7Z' },
])
const SingleSongIcon = pathIcon([
  { ...stroke, strokeWidth: 3.6, d: 'M19.5 16.5L25.5 11.5V36.5' },
])
const RepeatAllCategoriesIcon = pathIcon([
  { stroke: 'currentColor', strokeWidth: 3.2, strokeLinecap: 'round', d: 'M9.5 17.5H12.5M18 17.5H21M27 24H39' },
  { stroke: 'currentColor', strokeWidth: 3.2, strokeLinecap: 'round', strokeLinejoin: 'round', d: 'M20.5 25.5V27.5C20.5 29.2 19.2 30.5 17.5 30.5H9.5M13 27L9.5 30.5L13 34M33.5 17.5L40 24L33.5 30.5' },
])
const SequentialIcon = pathIcon([
  { ...stroke, strokeWidth: 2.6, d: 'M9 16h30M33 10l6 6-6 6M9 32h30M33 26l6 6-6 6' },
])
const PlayAllCategoriesIcon = pathIcon([
  { stroke: 'currentColor', strokeWidth: 3, strokeLinecap: 'round', d: 'M8 24H10.5M16 24H19.5M25 24H39' },
  { stroke: 'currentColor', strokeWidth: 3, strokeLinecap: 'round', strokeLinejoin: 'round', d: 'M35 18L41 24L35 30' },
])
const CaptionsIcon = pathIcon([
  { ...stroke, d: 'M10 14c0-2.2 1.8-4 4-4h20c2.2 0 4 1.8 4 4v20c0 2.2-1.8 4-4 4H14c-2.2 0-4-1.8-4-4V14Z' },
  { ...stroke, strokeWidth: 2.4, d: 'M22 20.5c-1-1-2.3-1.5-3.8-1.5-3 0-5.2 2.2-5.2 5s2.2 5 5.2 5c1.5 0 2.8-.5 3.8-1.5M35 20.5c-1-1-2.3-1.5-3.8-1.5-3 0-5.2 2.2-5.2 5s2.2 5 5.2 5c1.5 0 2.8-.5 3.8-1.5' },
])
const CaptionsFilledIcon = pathIcon([
  { ...fill, d: 'M14 10h20c2.2 0 4 1.8 4 4v20c0 2.2-1.8 4-4 4H14c-2.2 0-4-1.8-4-4V14c0-2.2 1.8-4 4-4Z' },
  { d: 'M22 20.5c-1-1-2.3-1.5-3.8-1.5-3 0-5.2 2.2-5.2 5s2.2 5 5.2 5c1.5 0 2.8-.5 3.8-1.5M35 20.5c-1-1-2.3-1.5-3.8-1.5-3 0-5.2 2.2-5.2 5s2.2 5 5.2 5c1.5 0 2.8-.5 3.8-1.5', stroke: 'Canvas', strokeWidth: 2.4, strokeLinecap: 'round', strokeLinejoin: 'round' },
])
const AudioWaveIcon = pathIcon([
  { ...stroke, d: 'M24 8c8.84 0 16 7.16 16 16s-7.16 16-16 16S8 32.84 8 24 15.16 8 24 8ZM18 21v6M22 17v14M26 20v8M30 15v18' },
])
const MusicIcon = pathIcon([
  { ...stroke, d: 'M19 33V13l17-4v20M19 33c0 3-2.7 5-6 5s-6-2-6-5 2.7-5 6-5 6 2 6 5ZM36 29c0 3-2.7 5-6 5s-6-2-6-5 2.7-5 6-5 6 2 6 5Z' },
])
const SettingsIosIcon = pathIcon([
  { ...stroke, d: 'M24 17a7 7 0 1 0 0 14 7 7 0 0 0 0-14ZM24 8v4M24 36v4M8 24h4M36 24h4M12.7 12.7l2.8 2.8M32.5 32.5l2.8 2.8M35.3 12.7l-2.8 2.8M15.5 32.5l-2.8 2.8' },
])
const SearchIosIcon = pathIcon([
  { ...stroke, d: 'M21 10a11 11 0 1 0 0 22 11 11 0 0 0 0-22ZM38 38l-8.5-8.5' },
])
const MenuIosIcon = pathIcon([
  { ...stroke, d: 'M10 14h28M10 24h28M10 34h28' },
])
const GridIosIcon = pathIcon([
  { ...fill, d: 'M10 10h11a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2V12a2 2 0 0 1 2-2ZM27 10h11a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H27a2 2 0 0 1-2-2V12a2 2 0 0 1 2-2ZM10 27h11a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2V29a2 2 0 0 1 2-2ZM27 27h11a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H27a2 2 0 0 1-2-2V29a2 2 0 0 1 2-2Z' },
])
const SeekBackIosIcon = pathIcon([
  { ...stroke, d: 'M13 18a13 13 0 1 1-1.5 11M13 10v8h8' },
])
const SeekForwardIosIcon = pathIcon([
  { ...stroke, d: 'M35 18a13 13 0 1 0 1.5 11M35 10v8h-8' },
])
const FolderIosIcon = pathIcon([
  { ...stroke, d: 'M8 14a4 4 0 0 1 4-4h8l4 4h12a4 4 0 0 1 4 4v16a4 4 0 0 1-4 4H12a4 4 0 0 1-4-4V14Z' },
])
const FoldersIosIcon = pathIcon([
  { ...stroke, d: 'M8 16a3 3 0 0 1 3-3h7l3 3h11a3 3 0 0 1 3 3v13a3 3 0 0 1-3 3H11a3 3 0 0 1-3-3V16ZM14 39h22a4 4 0 0 0 4-4V21' },
])
const AlbumIosIcon = pathIcon([
  { ...stroke, d: 'M24 8a16 16 0 1 0 0 32 16 16 0 0 0 0-32ZM24 19a5 5 0 1 0 0 10 5 5 0 0 0 0-10Z' },
])
const ArtistIosIcon = pathIcon([
  { ...stroke, d: 'M24 10a5 5 0 0 1 5 5v9a5 5 0 0 1-10 0v-9a5 5 0 0 1 5-5ZM14 23a10 10 0 0 0 20 0M24 33v6M18 39h12' },
])
const AlbumArtistIosIcon = pathIcon([
  { ...stroke, d: 'M18 22a6 6 0 1 0 0-12 6 6 0 0 0 0 12ZM8 38c0-5.5 4.5-9 10-9s10 3.5 10 9M31 23a5 5 0 1 0 0-10M34 29c4 .8 6 3.5 6 8' },
])
const GenreIosIcon = pathIcon([
  { ...stroke, d: 'M10 24V12a2 2 0 0 1 2-2h12l14 14-12 12L10 24ZM18 18h.1' },
])
const YearIosIcon = pathIcon([
  { ...stroke, d: 'M10 14a4 4 0 0 1 4-4h20a4 4 0 0 1 4 4v20a4 4 0 0 1-4 4H14a4 4 0 0 1-4-4V14ZM16 8v5M32 8v5M10 20h28' },
])
const ComposerIosIcon = pathIcon([
  { ...stroke, d: 'M32 10l6 6-18 18-8 2 2-8L32 10Z' },
])
const PlaylistsIosIcon = pathIcon([
  { ...stroke, d: 'M10 14h28M10 23h18M10 32h14M32 32V20l7-2' },
])
const StreamsIosIcon = pathIcon([
  { ...stroke, d: 'M24 24a2 2 0 1 0 0 .01M17 17a10 10 0 0 0 0 14M31 17a10 10 0 0 1 0 14M11 11a18 18 0 0 0 0 26M37 11a18 18 0 0 1 0 26' },
])
const BookmarkIosIcon = pathIcon([
  { ...stroke, d: 'M14 10h20a2 2 0 0 1 2 2v26l-12-8-12 8V12a2 2 0 0 1 2-2Z' },
])
const MostPlayedIosIcon = pathIcon([
  { ...stroke, d: 'M24 9c5 6 11 11 11 19a11 11 0 0 1-22 0c0-4 2-8 5-11 0 3 2 5 4 5 0-5 1-9 2-13Z' },
])
const HighestRatedIosIcon = pathIcon([
  { ...fill, d: 'M24 8l4.7 9.6 10.6 1.5-7.6 7.4 1.8 10.5L24 32l-9.5 5 1.8-10.5-7.6-7.4 10.6-1.5L24 8Z' },
])
const LowestRatedIosIcon = pathIcon([
  { ...stroke, d: 'M24 9l4.3 8.8 9.7 1.4-7 6.8 1.6 9.6L24 31l-8.6 4.6 1.6-9.6-7-6.8 9.7-1.4L24 9Z' },
])
const RecentPlayedIosIcon = pathIcon([
  { ...stroke, d: 'M11 24a13 13 0 1 0 4-9.5L10 19M10 12v7h7M24 17v7l5 3' },
])
const RecentAddedIosIcon = pathIcon([
  { ...stroke, d: 'M24 9a15 15 0 1 0 0 30 15 15 0 0 0 0-30ZM24 17v14M17 24h14' },
])
const LongTracksIosIcon = pathIcon([
  { ...stroke, d: 'M14 10h20M14 38h20M17 10v6l7 8-7 8v6M31 10v6l-7 8 7 8v6' },
])

export const iosSystemIcons: SystemIconProvider = {
  collapse: libraryIcon(Chevron as ComponentType<AnyIconProps>, { direction: 'down' }),
  fullscreen: FullscreenIcon,
  minimize: MinimizeIcon,
  maximize: SquareIcon,
  restore: RestoreIcon,
  close: libraryIcon(XMark as ComponentType<AnyIconProps>),
  settings: SettingsIosIcon,
  search: SearchIosIcon,
  menu: MenuIosIcon,
  libraryGrid: GridIosIcon,
  play: libraryIcon(Play as ComponentType<AnyIconProps>, { filled: true }),
  pause: PauseIcon,
  previous: PreviousIcon,
  next: NextIcon,
  seekBackward: SeekBackIosIcon,
  seekForward: SeekForwardIosIcon,
  like: ThumbLikeIcon,
  likeSelected: ThumbLikeFilledIcon,
  dislike: ThumbDislikeIcon,
  dislikeSelected: ThumbDislikeFilledIcon,
  more: MoreIcon,
  shuffle: ShuffleIcon,
  shuffleOff: ShuffleOffIcon,
  shuffleCategoryOrder: ShuffleCategoryOrderIcon,
  shuffleCategoryRandom: ShuffleCategoryRandomIcon,
  shuffleSongsAndCategories: ShuffleSongsAndCategoriesIcon,
  repeat: libraryIcon(Loop as ComponentType<AnyIconProps>),
  repeatAllCategories: RepeatAllCategoriesIcon,
  repeatOne: RepeatOneIcon,
  singleSong: SingleSongIcon,
  sequential: SequentialIcon,
  playAllCategories: PlayAllCategoriesIcon,
  captions: CaptionsIcon,
  captionsSelected: CaptionsFilledIcon,
  volume: libraryIcon(Speaker as ComponentType<AnyIconProps>, { pitch: 'high' }),
  volumeMedium: libraryIcon(Speaker as ComponentType<AnyIconProps>, { pitch: 'normal' }),
  volumeLow: libraryIcon(Speaker as ComponentType<AnyIconProps>, { pitch: 'low' }),
  volumeMuted: libraryIcon(Speaker as ComponentType<AnyIconProps>, { disabled: true }),
  audioWave: AudioWaveIcon,
  queue: libraryIcon(Checklist as ComponentType<AnyIconProps>),
  music: MusicIcon,
  libSongs: MusicIcon,
  libFolder: FolderIosIcon,
  libFolders: FoldersIosIcon,
  libAlbum: AlbumIosIcon,
  libArtist: ArtistIosIcon,
  libAlbumArtist: AlbumArtistIosIcon,
  libGenre: GenreIosIcon,
  libYear: YearIosIcon,
  libComposer: ComposerIosIcon,
  libPlaylists: PlaylistsIosIcon,
  libStreams: StreamsIosIcon,
  libQueue: libraryIcon(Checklist as ComponentType<AnyIconProps>),
  libBookmarks: BookmarkIosIcon,
  libMostPlayed: MostPlayedIosIcon,
  libHighestRated: HighestRatedIosIcon,
  libLowestRated: LowestRatedIosIcon,
  libRecentPlayed: RecentPlayedIosIcon,
  libRecentAdded: RecentAddedIosIcon,
  libLongTracks: LongTracksIosIcon,
}
