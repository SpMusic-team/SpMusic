import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createElement, type ComponentType } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'
import { forgetPlaylistCoverDecoded, isPlaylistCoverDecoded, markPlaylistCoverDecoded, releasePlaylistCoverUrl } from './playlistCoverReadiness.ts'
import * as playlistCoverReadiness from './playlistCoverReadiness.ts'

// Exercise the real TSX consumers with the project's existing React/TypeScript
// packages. No DOM/test framework or browser globals are needed for first paint.
const require = createRequire(import.meta.url)
function loadModule(relativePath: string) {
  const file = new URL(relativePath, import.meta.url)
  const source = readFileSync(file, 'utf8')
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText
  const module = { exports: {} as Record<string, ComponentType<Record<string, unknown>>> }
  const resolve = (id: string): unknown => {
    if (id.endsWith('/useDisplayedArt')) return { useDisplayedArt: () => undefined }
    if (id.endsWith('/artChoices')) return loadModule('../hooks/artChoices.ts')
    if (id.endsWith('.svg')) return '/test-icon.svg'
    if (id.endsWith('/useSongRating')) return loadModule('../hooks/useSongRating.ts')
    if (id.endsWith('/SongRating')) return loadModule('../components/SongRating.tsx')
    if (id.endsWith('/usePlaylistCardLongPress')) return loadModule('../hooks/usePlaylistCardLongPress.ts')
    if (id.endsWith('/playlistTrackSummary')) return loadModule('./playlistTrackSummary.ts')
    if (id.endsWith('/playlistCoverReadiness')) return playlistCoverReadiness
    if (id.endsWith('/PlaylistCoverImage')) return { PlaylistCoverImage: loadComponent('PlaylistCoverImage') }
    if (id.endsWith('/useAppearance')) return { useSystemIcons: () => ({ music: () => null }) }
    if (id.endsWith('/playerCopy')) return { appCopy: { playlistPage: { moreUnavailable: '不可用' } } }
    return require(id)
  }
  new Function('require', 'module', 'exports', compiled)(resolve, module, module.exports)
  return module.exports
}

function loadComponent(name: string): ComponentType<Record<string, unknown>> {
  return loadModule(`../components/${name}.tsx`)[name]!
}

test('only blob object URLs are released; asset-lane URLs are left to the WebView', () => {
  const revoked: string[] = []
  const original = URL.revokeObjectURL
  // The guard exists so a caller cannot accidentally release artwork the WebView
  // owns. Assert the *call* is suppressed, not merely that some implementation
  // happens to tolerate the URL.
  URL.revokeObjectURL = (url: string | URL) => { revoked.push(String(url)) }
  try {
    releasePlaylistCoverUrl('blob:http://localhost/cover')
    assert.deepEqual(revoked, ['blob:http://localhost/cover'], 'an object URL must still be released')

    revoked.length = 0
    // Both shapes `convertFileSrc` produces: the bare `asset:` scheme and the
    // Windows loopback form. Neither owns a JS-side bitmap.
    for (const url of [
      'asset://localhost/%2Fcache%2Fcover.jpg',
      'http://asset.localhost/%2Fcache%2Fcover.jpg',
      'https://asset.localhost/%2Fcache%2Fcover.jpg',
      'data:image/png;base64,AAAA',
      '',
      undefined,
      null,
    ]) {
      releasePlaylistCoverUrl(url)
    }
    assert.deepEqual(revoked, [], 'non-object URLs are never passed to revokeObjectURL')
  } finally {
    URL.revokeObjectURL = original
  }
})

test('a successfully loaded cover stays ready across temporary consumers', () => {
  const image = { src: 'blob:cover', width: 128, height: 128, encodedBytes: 65536 }
  assert.equal(isPlaylistCoverDecoded(image), false)
  markPlaylistCoverDecoded(image)
  assert.equal(isPlaylistCoverDecoded(image), true)
  // A panel/card can mount again with the same owned resource.
  assert.equal(isPlaylistCoverDecoded(image), true)
})

test('new or failed resources do not inherit readiness from another cover', () => {
  const loaded = { src: 'blob:cover', width: 128, height: 128, encodedBytes: 65536 }
  markPlaylistCoverDecoded(loaded)
  const replacement = { src: 'blob:upgrade', width: 256, height: 256, encodedBytes: 262144 }
  const separateResource = { ...loaded }
  assert.equal(isPlaylistCoverDecoded(replacement), false)
  assert.equal(isPlaylistCoverDecoded(separateResource), false)
  markPlaylistCoverDecoded(replacement)
  assert.equal(isPlaylistCoverDecoded(replacement), true)
  assert.equal(isPlaylistCoverDecoded(separateResource), false)
})

test('a failed resource loses readiness without invalidating its successful fallback', () => {
  const fallback = { src: 'blob:fallback', width: 128, height: 128, encodedBytes: 65536 }
  const upgrade = { src: 'blob:failed-upgrade', width: 256, height: 256, encodedBytes: 262144 }
  markPlaylistCoverDecoded(fallback)
  markPlaylistCoverDecoded(upgrade)
  forgetPlaylistCoverDecoded(upgrade)
  assert.equal(isPlaylistCoverDecoded(upgrade), false)
  assert.equal(isPlaylistCoverDecoded(fallback), true)
  markPlaylistCoverDecoded(upgrade)
  assert.equal(isPlaylistCoverDecoded(upgrade), true)
})

test('real image consumer renders a warm resource ready on the first remount frame', () => {
  const Image = loadComponent('PlaylistCoverImage')
  const image = { src: 'blob:ready-remount', width: 128, height: 128, encodedBytes: 65536 }
  assert.match(renderToStaticMarkup(createElement(Image, { image })), /data-loaded="false"/)
  markPlaylistCoverDecoded(image)
  assert.match(renderToStaticMarkup(createElement(Image, { image })), /data-loaded="true"/)
  assert.match(renderToStaticMarkup(createElement(Image, { image: { ...image, src: 'blob:new-cover' } })), /data-loaded="false"/)
})

test('real card keeps its owned cover when only the viewport/layout flag changes', () => {
  const Card = loadComponent('PlaylistCard')
  const coverThumbnail = { src: 'blob:retained-card', width: 128, height: 128, encodedBytes: 65536 }
  markPlaylistCoverDecoded(coverThumbnail)
  const props = {
    track: { id: 'track', title: '歌曲', artist: '艺术家', album: '专辑', coverThumbnail },
    current: false, unavailable: false, canActivate: true, selectMode: false, selected: false,
    contentVisible: true, contentRepresentative: true, contentShape: 7,
    coverFailed: false, onCoverFailed: () => {},
    showExtendedMetadata: false, onActivate: () => {}, onToggleSelect: () => {},
  }
  for (const artworkVisible of [true, false, true]) {
    const markup = renderToStaticMarkup(createElement(Card, { ...props, artworkVisible }))
    assert.match(markup, /src="blob:retained-card"/)
    assert.match(markup, /data-cover-state="ready"/)
    assert.match(markup, /data-loaded="true"/)
  }
})

test('real card evicts content without forgetting the owned decoded resource', () => {
  const Card = loadComponent('PlaylistCard')
  const coverThumbnail = { src: 'blob:content-window-retained', width: 128, height: 128, encodedBytes: 65536 }
  markPlaylistCoverDecoded(coverThumbnail)
  const props = {
    track: { id: 'retained-window-track', title: '窗口歌曲', artist: '艺术家', album: '专辑', coverThumbnail },
    current: false, unavailable: false, canActivate: true, selectMode: false, selected: false,
    artworkVisible: true, showExtendedMetadata: false, contentRepresentative: false, contentShape: 7,
    coverFailed: false, onCoverFailed: () => {}, onActivate: () => {}, onToggleSelect: () => {},
  }
  for (const contentVisible of [true, false, true]) {
    const markup = renderToStaticMarkup(createElement(Card, { ...props, contentVisible }))
    assert.match(markup, /data-playlist-track-id="retained-window-track"/)
    assert.match(markup, /aria-label="窗口歌曲"/)
    assert.match(markup, /data-cover-state="ready"/)
    assert.equal(isPlaylistCoverDecoded(coverThumbnail), true)
    if (contentVisible) {
      assert.match(markup, /src="blob:content-window-retained"/)
      assert.match(markup, /data-loaded="true"/)
      assert.match(markup, /playlist-card-copy/)
    } else {
      assert.doesNotMatch(markup, /<img|playlist-card-copy/)
    }
  }
})
