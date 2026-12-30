import { createElement, type SVGProps } from 'react'
import type { SystemIcon, SystemIconProvider } from '@/icons/types'

type SharpPart = {
  d: string
  fill?: boolean
}

function sharpSvg(parts: SharpPart[]): SystemIcon {
  return function SharpIcon({ strokeWidth, style, ...props }: SVGProps<SVGSVGElement>) {
    const resolvedStroke = typeof strokeWidth === 'number' ? strokeWidth : 1.9
    return createElement(
      'svg',
      {
        width: 24,
        height: 24,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: resolvedStroke,
        strokeLinecap: 'square',
        strokeLinejoin: 'miter',
        focusable: false,
        'aria-hidden': true,
        xmlns: 'http://www.w3.org/2000/svg',
        ...props,
        style: { display: 'block', ...style },
      },
      ...parts.map((part, index) => createElement('path', {
        key: index,
        d: part.d,
        fill: part.fill ? 'currentColor' : 'none',
        stroke: part.fill ? 'none' : 'currentColor',
      })),
    )
  }
}

export const sharpSystemIcons: SystemIconProvider = {
  collapse: sharpSvg([{ d: 'M5 9l7 7 7-7' }]),
  fullscreen: sharpSvg([{ d: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5' }]),
  minimize: sharpSvg([{ d: 'M4 12h16' }]),
  maximize: sharpSvg([{ d: 'M4 4h16v16H4z' }]),
  restore: sharpSvg([{ d: 'M4 8h12v12H4zM8 4h12v12' }]),
  close: sharpSvg([{ d: 'M5 5l14 14M19 5L5 19' }]),
  settings: sharpSvg([
    { d: 'M9 9h6v6H9zM12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1' },
  ]),
  search: sharpSvg([{ d: 'M4 4h12v12H4zM16 16l4 4' }]),
  menu: sharpSvg([{ d: 'M3 6h18M3 12h18M3 18h18' }]),
  libraryGrid: sharpSvg([{ d: 'M3 3h8v8H3zM13 3h8v8h-8zM3 13h8v8H3zM13 13h8v8h-8z', fill: true }]),
  play: sharpSvg([{ d: 'M6 4l14 8-14 8V4z', fill: true }]),
  pause: sharpSvg([{ d: 'M5 4h5v16H5zM14 4h5v16h-5z', fill: true }]),
  previous: sharpSvg([
    { d: 'M4 4h2.5v16H4z', fill: true },
    { d: 'M20 4L8.5 12 20 20V4z', fill: true },
  ]),
  next: sharpSvg([
    { d: 'M17.5 4H20v16h-2.5z', fill: true },
    { d: 'M4 4l11.5 8L4 20V4z', fill: true },
  ]),
  seekBackward: sharpSvg([{ d: 'M5 10V5h5M5 10h14v10H5v-4' }]),
  seekForward: sharpSvg([{ d: 'M19 10V5h-5M19 10H5v10h14v-4' }]),
  like: sharpSvg([{ d: 'M7 10v10H3V10h4zm0 0l4-7h2v7h8l-2 10H7' }]),
  likeSelected: sharpSvg([
    { d: 'M2 10h4v10H2z', fill: true },
    { d: 'M8 10l4-7h2v7h8l-2 10H8V10z', fill: true },
  ]),
  dislike: sharpSvg([{ d: 'M7 14V4H3v10h4zm0 0l4 7h2v-7h8l-2-10H7' }]),
  dislikeSelected: sharpSvg([
    { d: 'M2 4h4v10H2z', fill: true },
    { d: 'M8 14l4 7h2v-7h8l-2-10H8v10z', fill: true },
  ]),
  more: sharpSvg([{ d: 'M10.5 4h3v3h-3zM10.5 10.5h3v3h-3zM10.5 17h3v3h-3z', fill: true }]),
  shuffle: sharpSvg([
    { d: 'M3 17h4l8-10h6M18 4l3 3-3 3M3 7h4l2 2.5M13 14.5L15 17h6M18 14l3 3-3 3' },
  ]),
  shuffleOff: sharpSvg([
    { d: 'M3 17h4l8-10h6M18 4l3 3-3 3M3 7h4l2 2.5M13 14.5L15 17h6M18 14l3 3-3 3M4 4l16 16' },
  ]),
  shuffleCategoryOrder: sharpSvg([
    { d: 'M2.5 8h2M2.5 12h2M2.5 16h2M7 16h2.5l5-8H21M18 5l3 3-3 3M7 8h2.5l1.5 2.4M13.5 14.4L14.5 16H21M18 13l3 3-3 3' },
  ]),
  shuffleCategoryRandom: sharpSvg([
    { d: 'M3 16h3.5l5-8H21M18 5l3 3-3 3M3 8h3.5l1.5 2.4M10.5 14.4L11.5 16H21M18 13l3 3-3 3M4 20h1.5M8.5 20h1.5' },
  ]),
  shuffleSongsAndCategories: sharpSvg([
    { d: 'M2.5 7h2M2.5 11h2M2.5 15h2M7 15h2.5l4.5-7H21M18 5l3 3-3 3M7 8h2.5l1.5 2.2M13 13.8L14 15H21M18 12l3 3-3 3M3 20h4M5.5 18.5L7 20l-1.5 1.5' },
  ]),
  repeat: sharpSvg([{ d: 'M17 3l3 3-3 3M4 11V6h16M7 21l-3-3 3-3M20 13v5H4' }]),
  repeatAllCategories: sharpSvg([
    { d: 'M3 8h2M7.5 8h2M13 12h8M18 9l3 3-3 3M10 13v3H3M5.5 13.5L3 16l2.5 2.5' },
  ]),
  repeatOne: sharpSvg([
    { d: 'M17 3l3 3-3 3M4 11V6h16M7 21l-3-3 3-3M20 13v5H4M11 10l1.5-1v6' },
  ]),
  singleSong: sharpSvg([{ d: 'M10 8.5L13 6v12' }]),
  sequential: sharpSvg([{ d: 'M4 8h16M17 5l3 3-3 3M4 16h16M17 13l3 3-3 3' }]),
  playAllCategories: sharpSvg([{ d: 'M3 12h2M7.5 12h2M12 12h9M18 9l3 3-3 3' }]),
  captions: sharpSvg([
    { d: 'M3 5h18v14H3z' },
    { d: 'M10.5 10H7.5v4h3M16.5 10h-3v4h3' },
  ]),
  captionsSelected: sharpSvg([
    { d: 'M2 4h20v16H2V4zm5 5v6h4v-2H9v-2h2V9H7zm6 0v6h4v-2h-2v-2h2V9h-4z', fill: true },
  ]),
  volume: sharpSvg([{ d: 'M3 9h4l5-4v14l-5-4H3V9zm12.5-1.5L18 10v4l-2.5 2.5M18.5 5.5L21 8v8l-2.5 2.5' }]),
  volumeMedium: sharpSvg([{ d: 'M3 9h4l5-4v14l-5-4H3V9zm12.5-1.5L18 10v4l-2.5 2.5' }]),
  volumeLow: sharpSvg([{ d: 'M3 9h4l5-4v14l-5-4H3V9z' }]),
  volumeMuted: sharpSvg([{ d: 'M3 9h4l5-4v14l-5-4H3V9zm12 0l6 6m0-6l-6 6' }]),
  audioWave: sharpSvg([{ d: 'M3 3h18v18H3zM8 10v4M12 7v10M16 9v6' }]),
  queue: sharpSvg([{ d: 'M3 6h18M3 12h18M3 18h12' }]),
  music: sharpSvg([{ d: 'M9 17V5l11-2v12M5 17h4v3H5zM16 15h4v3h-4z' }]),
  libSongs: sharpSvg([{ d: 'M9 17V5l11-2v12M5 17h4v3H5zM16 15h4v3h-4z' }]),
  libFolder: sharpSvg([{ d: 'M3 5h7l2 3h9v11H3z' }]),
  libFolders: sharpSvg([{ d: 'M3 7h6l2 2h8v9H3zM7 18h14V9' }]),
  libAlbum: sharpSvg([{ d: 'M4 4h16v16H4zM9 9h6v6H9z' }]),
  libArtist: sharpSvg([{ d: 'M9 4h6v9H9zM6 11v4h12v-4M12 15v5M8 20h8' }]),
  libAlbumArtist: sharpSvg([{ d: 'M6 5h6v6H6zM3 19v-5h12v5M15 6h5v5h-5M17 14h4v5' }]),
  libGenre: sharpSvg([{ d: 'M4 4h8l8 8-8 8-8-8V4zM8 8h2v2H8z' }]),
  libYear: sharpSvg([{ d: 'M4 6h16v14H4zM8 3v3M16 3v3M4 10h16' }]),
  libComposer: sharpSvg([{ d: 'M16 4l4 4-11 11H5v-4L16 4z' }]),
  libPlaylists: sharpSvg([{ d: 'M3 6h18M3 12h10M3 18h8M16 18v-7l5-1' }]),
  libStreams: sharpSvg([{ d: 'M11 11h2v2h-2zM7 7v10M17 7v10M3 4v16M21 4v16' }]),
  libQueue: sharpSvg([{ d: 'M3 6h18M3 12h18M3 18h12' }]),
  libBookmarks: sharpSvg([{ d: 'M6 4h12v16l-6-4-6 4V4z' }]),
  libMostPlayed: sharpSvg([{ d: 'M12 3l6 7v7l-6 4-6-4v-7l6-7zM12 11v6' }]),
  libHighestRated: sharpSvg([{ d: 'M12 3l2.8 6.2 6.7.8-5 4.6 1.3 6.6L12 18l-5.8 3.2 1.3-6.6-5-4.6 6.7-.8L12 3z', fill: true }]),
  libLowestRated: sharpSvg([{ d: 'M12 3l2.8 6.2 6.7.8-5 4.6 1.3 6.6L12 18l-5.8 3.2 1.3-6.6-5-4.6 6.7-.8L12 3z' }]),
  libRecentPlayed: sharpSvg([{ d: 'M4 9V4h5M4 9h16v11H4v-5M12 11v4h4' }]),
  libRecentAdded: sharpSvg([{ d: 'M4 4h16v16H4zM12 8v8M8 12h8' }]),
  libLongTracks: sharpSvg([{ d: 'M6 4h12M6 20h12M7 4v4l5 4-5 4v4M17 4v4l-5 4 5 4v4' }]),
}
