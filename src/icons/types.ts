import type { ComponentType, SVGProps } from 'react'

export type SystemIcon = ComponentType<SVGProps<SVGSVGElement>>

export type SystemIconProvider = {
  // Window & chrome
  collapse: SystemIcon
  fullscreen: SystemIcon
  minimize: SystemIcon
  maximize: SystemIcon
  restore: SystemIcon
  close: SystemIcon
  settings: SystemIcon
  search: SystemIcon
  menu: SystemIcon
  libraryGrid: SystemIcon
  // Transport & feedback
  play: SystemIcon
  pause: SystemIcon
  previous: SystemIcon
  next: SystemIcon
  seekBackward: SystemIcon
  seekForward: SystemIcon
  like: SystemIcon
  likeSelected: SystemIcon
  dislike: SystemIcon
  dislikeSelected: SystemIcon
  more: SystemIcon
  // Playback modes
  shuffle: SystemIcon
  shuffleOff: SystemIcon
  shuffleCategoryOrder: SystemIcon
  shuffleCategoryRandom: SystemIcon
  shuffleSongsAndCategories: SystemIcon
  repeat: SystemIcon
  repeatAllCategories: SystemIcon
  repeatOne: SystemIcon
  singleSong: SystemIcon
  sequential: SystemIcon
  playAllCategories: SystemIcon
  // Lyrics, volume & misc
  captions: SystemIcon
  captionsSelected: SystemIcon
  volume: SystemIcon
  volumeMedium: SystemIcon
  volumeLow: SystemIcon
  volumeMuted: SystemIcon
  audioWave: SystemIcon
  queue: SystemIcon
  music: SystemIcon
  // 19 media library categories
  libSongs: SystemIcon
  libFolder: SystemIcon
  libFolders: SystemIcon
  libAlbum: SystemIcon
  libArtist: SystemIcon
  libAlbumArtist: SystemIcon
  libGenre: SystemIcon
  libYear: SystemIcon
  libComposer: SystemIcon
  libPlaylists: SystemIcon
  libStreams: SystemIcon
  libQueue: SystemIcon
  libBookmarks: SystemIcon
  libMostPlayed: SystemIcon
  libHighestRated: SystemIcon
  libLowestRated: SystemIcon
  libRecentPlayed: SystemIcon
  libRecentAdded: SystemIcon
  libLongTracks: SystemIcon
}
