import { createElement, type SVGProps } from 'react'
import {
  AddCircle24Regular,
  AppsList24Regular,
  ArrowClockwise24Regular,
  ArrowCounterclockwise24Regular,
  ArrowRepeatAll24Regular,
  ArrowRepeat124Regular,
  Bookmark24Regular,
  Calendar24Regular,
  ChevronDown24Regular,
  ClosedCaption24Filled,
  ClosedCaption24Regular,
  Dismiss24Regular,
  Fire24Regular,
  Folder24Regular,
  FolderOpen24Regular,
  FullScreenMaximize24Regular,
  Globe24Regular,
  Grid24Regular,
  History24Regular,
  SquareMultiple24Regular,
  List24Regular,
  Mic24Regular,
  MoreVertical24Regular,
  MusicNote224Regular,
  Navigation24Regular,
  Next24Regular,
  Pause24Filled,
  Pen24Regular,
  People24Regular,
  Play24Filled,
  Previous24Regular,
  Record24Regular,
  Search24Regular,
  Settings24Regular,
  Speaker224Regular,
  Speaker124Regular,
  Speaker024Regular,
  SpeakerMute24Regular,
  SoundWaveCircle24Regular,
  Square24Regular,
  Star24Regular,
  StarOff24Regular,
  Subtract24Regular,
  Tag24Regular,
  TextBulletList24Regular,
  ThumbDislike24Filled,
  ThumbDislike24Regular,
  ThumbLike24Filled,
  ThumbLike24Regular,
  Timer24Regular,
} from '@fluentui/react-icons'
import type { SystemIconProvider } from '@/icons/types'

const iconStroke = {
  stroke: 'currentColor',
  strokeWidth: 3.4,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
}

function ShuffleIcon(props: SVGProps<SVGSVGElement>) {
  return createElement('svg', { width: 48, height: 48, viewBox: '0 0 48 48', fill: 'none', xmlns: 'http://www.w3.org/2000/svg', ...props },
    createElement('path', {
      d: 'M8.5 15.5H15.5C19 15.5 21.3 17.2 23.35 20.35L26.65 25.65C28.7 28.8 31 30.5 34.5 30.5H40M34 24.5L40 30.5L34 36.5M8.5 32.5H15.5C18.2 32.5 20.2 31.5 22 29.45M27 18.55C28.8 16.5 30.8 15.5 33.5 15.5H40M34 9.5L40 15.5L34 21.5',
      ...iconStroke,
    }),
  )
}

function ShuffleOffIcon(props: SVGProps<SVGSVGElement>) {
  return createElement('svg', { width: 48, height: 48, viewBox: '0 0 48 48', fill: 'none', xmlns: 'http://www.w3.org/2000/svg', ...props },
    createElement('path', {
      d: 'M8.5 15.5H15.5C19 15.5 21.3 17.2 23.35 20.35L26.65 25.65C28.7 28.8 31 30.5 34.5 30.5H40M34 24.5L40 30.5L34 36.5M8.5 32.5H15.5C18.2 32.5 20.2 31.5 22 29.45M27 18.55C28.8 16.5 30.8 15.5 33.5 15.5H40M34 9.5L40 15.5L34 21.5M10.5 10.5L37.5 37.5',
      ...iconStroke,
    }),
  )
}

function SequentialIcon(props: SVGProps<SVGSVGElement>) {
  return createElement('svg', { width: 48, height: 48, viewBox: '0 0 48 48', fill: 'none', xmlns: 'http://www.w3.org/2000/svg', ...props },
    createElement('path', {
      d: 'M8.5 15H39.5M33.5 21L39.5 15L33.5 9M8.5 33H39.5M33.5 39L39.5 33L33.5 27',
      stroke: 'currentColor',
      strokeWidth: 3,
      strokeLinecap: 'round',
      strokeLinejoin: 'round',
    }),
  )
}

function ShuffleCategoryOrderIcon(props: SVGProps<SVGSVGElement>) {
  return createElement('svg', { width: 48, height: 48, viewBox: '0 0 48 48', fill: 'none', xmlns: 'http://www.w3.org/2000/svg', ...props },
    createElement('path', {
      d: 'M5.5 15.5H9.5M5.5 24H9.5M5.5 32.5H9.5M13.5 15.5H17.5C21 15.5 23.3 17.2 25.35 20.35L28.65 25.65C30.7 28.8 33 30.5 36.5 30.5H40M34 24.5L40 30.5L34 36.5M13.5 32.5H17.5C20.2 32.5 22.2 31.5 24 29.45M29 18.55C30.8 16.5 32.8 15.5 35.5 15.5H40M34 9.5L40 15.5L34 21.5',
      ...iconStroke,
    }),
  )
}

function ShuffleCategoryRandomIcon(props: SVGProps<SVGSVGElement>) {
  return createElement('svg', { width: 48, height: 48, viewBox: '0 0 48 48', fill: 'none', xmlns: 'http://www.w3.org/2000/svg', ...props },
    createElement('path', {
      d: 'M8.5 15.5H15.5C19 15.5 21.3 17.2 23.35 20.35L26.65 25.65C28.7 28.8 31 30.5 34.5 30.5H40M34 24.5L40 30.5L34 36.5M8.5 32.5H15.5C18.2 32.5 20.2 31.5 22 29.45M27 18.55C28.8 16.5 30.8 15.5 33.5 15.5H40M34 9.5L40 15.5L34 21.5M7 39H9.5M15 39H17.5',
      ...iconStroke,
    }),
  )
}

function ShuffleSongsAndCategoriesIcon(props: SVGProps<SVGSVGElement>) {
  return createElement('svg', { width: 48, height: 48, viewBox: '0 0 48 48', fill: 'none', xmlns: 'http://www.w3.org/2000/svg', ...props },
    createElement('path', {
      d: 'M5.5 13H9.5M5.5 21.5H9.5M5.5 30H9.5M13.5 13H17.5C21 13 23.3 14.7 25.35 17.85L28.65 23.15C30.7 26.3 33 28 36.5 28H40M34 22L40 28L34 34M13.5 30H17.5C20.2 30 22.2 29 24 26.95M29 16.05C30.8 14 32.8 13 35.5 13H40M34 7L40 13L34 19M5.5 39.5H12.5M9.5 36.5L12.5 39.5L9.5 42.5M18 39.5H20.5',
      ...iconStroke,
    }),
  )
}

function SingleSongIcon(props: SVGProps<SVGSVGElement>) {
  return createElement('svg', { width: 48, height: 48, viewBox: '0 0 48 48', fill: 'none', xmlns: 'http://www.w3.org/2000/svg', ...props },
    createElement('path', { d: 'M19.5 16.5L25.5 11.5V36.5', stroke: 'currentColor', strokeWidth: 3.6, strokeLinecap: 'round', strokeLinejoin: 'round' }),
  )
}

function RepeatAllCategoriesIcon(props: SVGProps<SVGSVGElement>) {
  return createElement('svg', { width: 48, height: 48, viewBox: '0 0 48 48', fill: 'none', xmlns: 'http://www.w3.org/2000/svg', ...props },
    createElement('path', { d: 'M9.5 17.5H12.5M18 17.5H21M27 24H39', stroke: 'currentColor', strokeWidth: 3.2, strokeLinecap: 'round' }),
    createElement('path', { d: 'M20.5 25.5V27.5C20.5 29.2 19.2 30.5 17.5 30.5H9.5M13 27L9.5 30.5L13 34M33.5 17.5L40 24L33.5 30.5', stroke: 'currentColor', strokeWidth: 3.2, strokeLinecap: 'round', strokeLinejoin: 'round' }),
  )
}

function PlayAllCategoriesIcon(props: SVGProps<SVGSVGElement>) {
  return createElement('svg', { width: 48, height: 48, viewBox: '0 0 48 48', fill: 'none', xmlns: 'http://www.w3.org/2000/svg', ...props },
    createElement('path', { d: 'M8 24H10.5M16 24H19.5M25 24H39', stroke: 'currentColor', strokeWidth: 3, strokeLinecap: 'round' }),
    createElement('path', { d: 'M35 18L41 24L35 30', stroke: 'currentColor', strokeWidth: 3, strokeLinecap: 'round', strokeLinejoin: 'round' }),
  )
}

export const fluentSystemIcons: SystemIconProvider = {
  collapse: ChevronDown24Regular,
  fullscreen: FullScreenMaximize24Regular,
  minimize: Subtract24Regular,
  maximize: Square24Regular,
  restore: SquareMultiple24Regular,
  close: Dismiss24Regular,
  settings: Settings24Regular,
  search: Search24Regular,
  menu: Navigation24Regular,
  libraryGrid: Grid24Regular,
  play: Play24Filled,
  pause: Pause24Filled,
  previous: Previous24Regular,
  next: Next24Regular,
  seekBackward: ArrowCounterclockwise24Regular,
  seekForward: ArrowClockwise24Regular,
  like: ThumbLike24Regular,
  likeSelected: ThumbLike24Filled,
  dislike: ThumbDislike24Regular,
  dislikeSelected: ThumbDislike24Filled,
  more: MoreVertical24Regular,
  shuffle: ShuffleIcon,
  shuffleOff: ShuffleOffIcon,
  shuffleCategoryOrder: ShuffleCategoryOrderIcon,
  shuffleCategoryRandom: ShuffleCategoryRandomIcon,
  shuffleSongsAndCategories: ShuffleSongsAndCategoriesIcon,
  repeat: ArrowRepeatAll24Regular,
  repeatAllCategories: RepeatAllCategoriesIcon,
  repeatOne: ArrowRepeat124Regular,
  singleSong: SingleSongIcon,
  sequential: SequentialIcon,
  playAllCategories: PlayAllCategoriesIcon,
  captions: ClosedCaption24Regular,
  captionsSelected: ClosedCaption24Filled,
  volume: Speaker224Regular,
  volumeMedium: Speaker124Regular,
  volumeLow: Speaker024Regular,
  volumeMuted: SpeakerMute24Regular,
  audioWave: SoundWaveCircle24Regular,
  queue: List24Regular,
  music: MusicNote224Regular,
  libSongs: MusicNote224Regular,
  libFolder: Folder24Regular,
  libFolders: FolderOpen24Regular,
  libAlbum: Record24Regular,
  libArtist: Mic24Regular,
  libAlbumArtist: People24Regular,
  libGenre: Tag24Regular,
  libYear: Calendar24Regular,
  libComposer: Pen24Regular,
  libPlaylists: TextBulletList24Regular,
  libStreams: Globe24Regular,
  libQueue: AppsList24Regular,
  libBookmarks: Bookmark24Regular,
  libMostPlayed: Fire24Regular,
  libHighestRated: Star24Regular,
  libLowestRated: StarOff24Regular,
  libRecentPlayed: History24Regular,
  libRecentAdded: AddCircle24Regular,
  libLongTracks: Timer24Regular,
}
