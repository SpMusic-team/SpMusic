// Run with: node --test src/features/player/components/albumSongCardMetadata.test.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'

const require = createRequire(import.meta.url)
const moduleCache = new Map()

function loadTsModule(relativePath, overrides = {}) {
  const url = new URL(relativePath, import.meta.url)
  const cacheKey = `${url.href}::${Object.keys(overrides).sort().join(',')}`
  if (moduleCache.has(cacheKey)) return moduleCache.get(cacheKey)

  const source = readFileSync(url, 'utf8')
  const compiled = ts.transpileModule(source, {
    fileName: url.pathname,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
    },
  }).outputText

  const mod = { exports: {} }
  const customRequire = (id) => {
    if (id.endsWith('/useDisplayedArt')) return { useDisplayedArt: () => undefined }
    if (id.endsWith('/artChoices')) return loadTsModule('../hooks/artChoices.ts')
    if (Object.hasOwn(overrides, id)) return overrides[id]
    if (id.endsWith('/playlistTrackSummary')) return loadTsModule('../model/playlistTrackSummary.ts')
    if (id.startsWith('@/assets/')) return `mock-asset:${id}`
    if (id.endsWith('/playlistCoverReadiness') || id.endsWith('playlistCoverReadiness')) {
      return loadTsModule('../model/playlistCoverReadiness.ts')
    }
    if (id.endsWith('/useSongRating') || id.endsWith('useSongRating')) {
      return loadTsModule('../hooks/useSongRating.ts')
    }
    if (id.endsWith('/SongRating') || id.endsWith('SongRating')) {
      return loadTsModule('./SongRating.tsx', {
        '@fluentui/react-icons': {
          Star48Filled: (props) => createElement('svg', { 'data-rating-star': 'true', ...props }),
        },
      })
    }
    if (id.endsWith('/PlaylistCoverImage') || id.endsWith('PlaylistCoverImage')) {
      return loadTsModule('./PlaylistCoverImage.tsx')
    }
    if (id.endsWith('/usePlaylistCardLongPress')) {
      return {
        usePlaylistCardLongPress: () => ({
          consumeClick: () => false,
          onPointerDown: () => {},
          onContextMenu: () => {},
        }),
      }
    }
    if (id.endsWith('/useAppearance')) {
      return {
        useSystemIcons: () => ({
          music: (props) => createElement('svg', { 'data-system-icon': 'music', ...props }),
        }),
      }
    }
    if (id.endsWith('/playerCopy')) {
      return { appCopy: { playlistPage: { moreUnavailable: '不可用' } } }
    }
    return require(id)
  }

  new Function('require', 'module', 'exports', compiled)(customRequire, mod, mod.exports)
  moduleCache.set(cacheKey, mod.exports)
  return mod.exports
}

const { PlaylistCard } = loadTsModule('./PlaylistCard.tsx')
const { PLAYLIST_SONG_LAYOUTS } = loadTsModule('../model/playlistSongLayouts.ts')

const albumLibrarySource = readFileSync(new URL('./AlbumLibraryPanel.tsx', import.meta.url), 'utf8')
const albumLibraryAst = ts.createSourceFile(
  'AlbumLibraryPanel.tsx',
  albumLibrarySource,
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.TSX,
)

function findNamedFunction(node, name) {
  let found = null
  function visit(current) {
    if (found) return
    if ((ts.isFunctionDeclaration(current) || ts.isFunctionExpression(current))
      && current.name?.text === name) {
      found = current
      return
    }
    ts.forEachChild(current, visit)
  }
  visit(node)
  return found
}

function findJsxElementsByTagName(root, tagName) {
  const matches = []
  function visit(current) {
    if ((ts.isJsxSelfClosingElement(current) || ts.isJsxOpeningElement(current))
      && current.tagName.getText(albumLibraryAst) === tagName) {
      matches.push(current)
    }
    ts.forEachChild(current, visit)
  }
  visit(root)
  return matches
}

function getJsxAttributeMap(element) {
  const map = new Map()
  for (const attr of element.attributes.properties) {
    if (ts.isJsxAttribute(attr)) {
      const name = attr.name.getText(albumLibraryAst)
      const value = attr.initializer
        ? (ts.isJsxExpression(attr.initializer)
          ? attr.initializer.expression?.getText(albumLibraryAst) ?? ''
          : attr.initializer.getText(albumLibraryAst))
        : 'true'
      map.set(name, value)
    }
  }
  return map
}

function loadAlbumSongComponent() {
  const albumSongFn = findNamedFunction(albumLibraryAst, 'AlbumSong')
  assert.ok(albumSongFn, 'AlbumSong declaration must exist in AlbumLibraryPanel.tsx')
  const fnSource = `export ${albumSongFn.getText(albumLibraryAst)}`
  const compiled = ts.transpileModule(fnSource, {
    fileName: 'AlbumSong.tsx',
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
    },
  }).outputText
  const mod = { exports: {} }
  const React = require('react')
  new Function('require', 'module', 'exports', 'useState', 'useCallback', 'useAllSongsCoverPresentation', 'PlaylistCard', compiled)(
    require,
    mod,
    mod.exports,
    React.useState,
    React.useCallback,
    () => undefined,
    PlaylistCard,
  )
  return mod.exports.AlbumSong
}

const AlbumSong = loadAlbumSongComponent()

function makeTrack(overrides = {}) {
  return {
    id: 'track-1',
    title: '夜曲',
    artist: '艺术家甲',
    album: '专辑甲',
    durationSeconds: 225,
    fileExtension: 'flac',
    hasLocalArtwork: false,
    ...overrides,
  }
}

function baseCardProps(overrides = {}) {
  return {
    songKey: 'song-1',
    track: makeTrack(),
    current: false,
    unavailable: false,
    canSelectUnavailable: true,
    canActivate: true,
    selectMode: false,
    showReorderHandle: false,
    selected: false,
    artworkVisible: true,
    showExtendedMetadata: false,
    contentVisible: true,
    contentRepresentative: false,
    contentShape: 15,
    coverFailed: false,
    onCoverFailed: () => {},
    onActivate: () => {},
    onToggleSelect: () => {},
    ...overrides,
  }
}

test('AlbumLibraryPanel AlbumSong signature and AlbumScene call site wire layout.flow !== "tile" to showExtendedMetadata', () => {
  const albumSongFn = findNamedFunction(albumLibraryAst, 'AlbumSong')
  const albumSceneFn = findNamedFunction(albumLibraryAst, 'AlbumScene')
  assert.ok(albumSongFn, 'AlbumSong must exist')
  assert.ok(albumSceneFn, 'AlbumScene must exist')

  const paramText = albumSongFn.parameters[0].getText(albumLibraryAst)
  assert.match(paramText, /\bshowExtendedMetadata\b/, 'AlbumSong parameters must accept showExtendedMetadata')
  assert.match(paramText, /\bshowExtendedMetadata:\s*boolean\b/, 'AlbumSong parameter type must type showExtendedMetadata as boolean')

  const playlistCardCalls = findJsxElementsByTagName(albumSongFn, 'PlaylistCard')
  assert.equal(playlistCardCalls.length, 1, 'AlbumSong must render one PlaylistCard')
  const playlistCardAttrs = getJsxAttributeMap(playlistCardCalls[0])
  assert.equal(
    playlistCardAttrs.get('showExtendedMetadata'),
    'showExtendedMetadata',
    'AlbumSong must forward showExtendedMetadata explicitly instead of shorthand boolean true',
  )
  assert.equal(playlistCardAttrs.has('showAudioFormatOnly'), false)
  assert.equal(playlistCardAttrs.has('positionMs'), false)

  const albumSongCalls = findJsxElementsByTagName(albumSceneFn, 'AlbumSong')
  assert.equal(albumSongCalls.length, 1, 'AlbumScene must render AlbumSong at one call site')
  const albumSongAttrs = getJsxAttributeMap(albumSongCalls[0])
  assert.equal(
    albumSongAttrs.get('showExtendedMetadata'),
    "layout.flow !== 'tile'",
    "AlbumScene must pass showExtendedMetadata={layout.flow !== 'tile'}",
  )
  assert.equal(albumSongAttrs.has('showAudioFormatOnly'), false)
  assert.equal(albumSongAttrs.has('positionMs'), false)
})

function copySlice(markup) {
  const start = markup.indexOf('<span class="playlist-card-copy">')
  assert.notEqual(start, -1, 'expected .playlist-card-copy in markup')
  return markup.slice(start)
}

test('AlbumSong across all PLAYLIST_SONG_LAYOUTS omits format line in tile views and shows it in row/text views', () => {
  const item = {
    key: 'album-song-1',
    scope: 'library',
    trackId: 'track-1',
    sourcePath: '/music/test.flac',
    available: true,
    track: makeTrack(),
  }

  for (const layout of PLAYLIST_SONG_LAYOUTS) {
    const markup = renderToStaticMarkup(createElement(AlbumSong, {
      item,
      store: {},
      current: false,
      canActivate: true,
      selected: false,
      selectMode: false,
      artworkVisible: layout.showArtwork,
      showExtendedMetadata: layout.flow !== 'tile',
      onSelect: () => {},
      onPlay: () => {},
    }))
    const copy = copySlice(markup)

    assert.match(copy, /class="playlist-card-title">夜曲<\/span>/)
    if (layout.flow === 'tile') {
      assert.doesNotMatch(markup, /playlist-card-format/, `level ${layout.level} (${layout.label}) must not render .playlist-card-format`)
      assert.doesNotMatch(copy, /data-system-icon="music"/, `level ${layout.level} must not render music icon in copy`)
      assert.doesNotMatch(copy, /3:45/, `level ${layout.level} must not render duration`)
      assert.doesNotMatch(copy, /flac/, `level ${layout.level} must not render file extension`)
      assert.doesNotMatch(copy, /playlist-card-format-separator/, `level ${layout.level} must not render | separator`)
      assert.match(copy, /class="playlist-card-artist">艺术家甲<\/span>/, `level ${layout.level} must render artist only without album`)
      assert.doesNotMatch(copy, /艺术家甲 - 专辑甲/)
    } else {
      assert.match(copy, /class="playlist-card-format">/, `level ${layout.level} (${layout.label}) must render .playlist-card-format`)
      assert.match(copy, /data-system-icon="music"/, `level ${layout.level} must render music icon in copy`)
      assert.match(copy, /3:45/, `level ${layout.level} must render duration`)
      assert.match(copy, /class="playlist-card-format-separator"[^>]*> \| <\/span>/, `level ${layout.level} must render | separator`)
      assert.match(copy, /flac/, `level ${layout.level} must render file extension`)
      assert.match(copy, /class="playlist-card-artist">艺术家甲 - 专辑甲<\/span>/, `level ${layout.level} must render artist - album`)
    }
  }
})

test('dense cards wait for the artwork owner without enumerating unrelated track metadata', () => {
  let enumerations = 0
  const track = new Proxy(makeTrack({
    hasLocalArtwork: true, coverThumbnail: { src: 'blob:previous-owner', width: 256, height: 256 },
  }), {
    ownKeys(target) { enumerations++; return Reflect.ownKeys(target) },
  })
  const render = artworkSource => renderToStaticMarkup(createElement(PlaylistCard, baseCardProps({
    denseTile: true, track, artworkSource,
  })))
  const pending = render({ keyByTrackId: new Map(), store: {} })
  assert.match(pending, /data-cover-state="loading"/)
  assert.doesNotMatch(pending, /previous-owner/)
  assert.match(pending, /艺术家甲/)
  const direct = render(undefined)
  assert.match(direct, /data-cover-state="ready"/)
  assert.match(direct, /src="blob:previous-owner"/)
  assert.equal(enumerations, 0)
})

test('PlaylistCard with showExtendedMetadata={false} omits format line, music note, bitDepth and album suffix', () => {
  const markup = renderToStaticMarkup(createElement(PlaylistCard, baseCardProps({
    coverUrl: 'blob:album-song-cover',
    showExtendedMetadata: false,
    track: makeTrack({ audioFormat: { bitDepth: 24 } }),
  })))
  const copy = copySlice(markup)

  assert.doesNotMatch(markup, /playlist-card-format/)
  assert.doesNotMatch(copy, /data-system-icon="music"/)
  assert.doesNotMatch(copy, /3:45/)
  assert.doesNotMatch(copy, /\|/)
  assert.doesNotMatch(copy, /flac/)
  assert.doesNotMatch(copy, /24bit/)
  assert.match(copy, /class="playlist-card-artist">艺术家甲<\/span>/)
  assert.doesNotMatch(copy, /艺术家甲 - 专辑甲/)
})

test('PlaylistCard with showExtendedMetadata={true} renders format line with duration, separator, extension and artist - album', () => {
  const markup = renderToStaticMarkup(createElement(PlaylistCard, baseCardProps({
    showExtendedMetadata: true,
    track: makeTrack(),
  })))

  assert.match(markup, /class="playlist-card-format">/)
  assert.match(markup, /data-system-icon="music"/)
  assert.match(markup, /<span>3:45<\/span>/)
  assert.match(markup, /<span class="playlist-card-format-separator" aria-hidden="true"> \| <\/span>flac<\/span>/)
  assert.match(markup, /class="playlist-card-artist">艺术家甲 - 专辑甲<\/span>/)
})

test('edge case: missing artist with non-empty album does not concatenate or show album when showExtendedMetadata={false}', () => {
  const cardMarkup = renderToStaticMarkup(createElement(PlaylistCard, baseCardProps({
    showExtendedMetadata: false,
    track: makeTrack({ artist: '   ', album: '独奏专辑' }),
  })))
  assert.doesNotMatch(cardMarkup, /playlist-card-artist/)
  assert.doesNotMatch(cardMarkup, /独奏专辑/)
  assert.doesNotMatch(cardMarkup, /playlist-card-format/)

  const rowMarkup = renderToStaticMarkup(createElement(PlaylistCard, baseCardProps({
    showExtendedMetadata: true,
    track: makeTrack({ artist: '   ', album: '独奏专辑' }),
  })))
  assert.match(rowMarkup, /class="playlist-card-artist">独奏专辑<\/span>/)
  assert.doesNotMatch(rowMarkup, / - 独奏专辑/)
})

test('edge case: rated, queued, 24bit track still omits .playlist-card-format when showExtendedMetadata={false}', () => {
  const cardMarkup = renderToStaticMarkup(createElement(PlaylistCard, baseCardProps({
    showExtendedMetadata: false,
    rating: 5,
    ratingMode: 'stars',
    queued: true,
    track: makeTrack({ audioFormat: { bitDepth: 24 } }),
  })))

  assert.doesNotMatch(cardMarkup, /playlist-card-format/)
  assert.doesNotMatch(cardMarkup, /24bit/)
  assert.doesNotMatch(cardMarkup, /3:45/)
  assert.doesNotMatch(cardMarkup, /flac/)
  // Cover/compact badges may still render, but never inside .playlist-card-format.
  assert.match(cardMarkup, /playlist-card-cover-play-count/)
  assert.match(cardMarkup, /playlist-card-queue-mark/)

  const rowMarkup = renderToStaticMarkup(createElement(PlaylistCard, baseCardProps({
    showExtendedMetadata: true,
    rating: 5,
    ratingMode: 'stars',
    queued: true,
    track: makeTrack({ audioFormat: { bitDepth: 24 } }),
  })))

  assert.match(rowMarkup, /class="playlist-card-format">/)
  assert.match(rowMarkup, /3:45/)
  assert.match(rowMarkup, /flac/)
  assert.match(rowMarkup, /24bit/)
})
