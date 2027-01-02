// Run against Vite with an existing Playwright package in SPMUSIC_PLAYWRIGHT.
// Real collection scenes and Motion run unchanged; only native transport is faked.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.SPMUSIC_PLAYWRIGHT || 'playwright')
const origin = process.env.SPMUSIC_TEST_ORIGIN || 'http://127.0.0.1:5173'
const entry = await (await fetch(origin + '/src/main.tsx')).text()
const dependency = name => {
  const match = entry.match(new RegExp('"(/node_modules/\\.vite/deps/' + name.replaceAll('.', '\\.') + '[^"\\n]*)"'))
  assert(match, `resolve Vite dependency ${name}`)
  return match[1]
}
const source = readFileSync(new URL('./flatFolders.browser.test.mjs', import.meta.url), 'utf8')
const fixtureLiteral = source.match(/const fixture = (`[\s\S]*?`)\r?\nconst html/)
assert(fixtureLiteral, 'reuse the filesystem fixture without executing its test')
const fixture = runInNewContext(fixtureLiteral[1], { dependency })
const service = (await (await fetch(origin + '/src/features/player/services/audioCommands.ts')).text())
  .replace(/import \{ convertFileSrc, invoke \} from [^;]+;/, 'const invoke=(...args)=>window.backendInvoke(...args);const convertFileSrc=path=>path;')
  .replace(/import \{ listen \} from [^;]+;/, 'const listen=async(name,callback)=>{(window.listeners??={})[name]=callback;return ()=>{if(window.listeners[name]===callback)delete window.listeners[name]};};')
const realSurface = await (await fetch(origin + '/src/features/player/components/PlayerSurface.tsx')).text()
const surface = `import React from '${dependency('react.js')}';import {PlayerSurface as RealSurface} from '/__collection_real_surface.js';export function PlayerSurface(props){const vm=props.viewModel
  window.vm=vm
  if (!new URLSearchParams(location.search).has('large')) return React.createElement(RealSurface,props)
  return React.createElement(RealSurface,{...props,viewModel:{...vm,playlist:{...vm.playlist,currentTrackId:'big-58'}}})}`
const html = (await (await fetch(origin)).text()).replace(/src="\/src\/[^\"]+"/, 'src="/__collection_fixture.js"')
const browser = await chromium.launch({ headless: true, channel: 'msedge' })
try {
  for (const reducedMotion of ['no-preference', 'reduce']) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.route('**/src/features/player/services/audioCommands.ts*', route => route.fulfill({ contentType: 'text/javascript', body: service }))
    await page.route('**/src/features/player/components/PlayerSurface.tsx*', route => route.fulfill({ contentType: 'text/javascript', body: surface }))
    await page.route('**/__collection_real_surface.js', route => route.fulfill({ contentType: 'text/javascript', body: realSurface }))
    await page.route('**/__collection_fixture.js', route => route.fulfill({ contentType: 'text/javascript', body: fixture }))
    await page.route('**/__collection_test?*', route => route.fulfill({ contentType: 'text/html', body: html }))
    await page.addInitScript(() => {
      localStorage.setItem('spmusic.player.startup-page.v1', 'media-library')
      const large = new URLSearchParams(location.search).has('large')
      const count = large ? 180 : 32
      localStorage.setItem('spmusic.most-played.layout-level.v1', large ? '2' : '0')
      localStorage.setItem('spmusic.most-played.v1', JSON.stringify({
        version: 1,
        entries: Array.from({ length: count }, (_, i) => ({
          sourcePath: large ? '/big/' + i + '.flac' : '/music/Zed' + String(i).padStart(2, '0') + '/song.flac',
          playCount: count - i, lastPlayedAt: 1000,
        })),
      }))
    })
    const gated = reducedMotion === 'reduce'
    await page.goto(origin + '/__collection_test?cover=1' + (gated ? '&summaryGate' : ''))
    await page.waitForFunction(() => window.vm?.playlist.library.allSongs.length === 40)
    if (gated) {
      await page.waitForFunction(() => window.pendingSummaries.length === 1)
      await page.evaluate(() => new Promise(resolve => requestIdleCallback(() => resolve())))
      assert.equal(await page.evaluate(() => window.pendingSummaries.length), 1, 'idle reads are serial')
    } else {
      await page.waitForFunction(() => window.vm.playlist.library.allSongsMetadataStatus === 'ready')
    }
    const firstProbe = await page.evaluate(() => window.calls.find(call => call.command === 'audio_probe_playlist_track_summaries').input.paths)
    for (const category of ['artist', 'folder', 'folders', 'album']) {
      // Two passes also exercise retained route/projection state after a return.
      for (let pass = 0; pass < 2; pass++) {
        await page.locator(`.media-library-category[data-category-id="${category}"]`).click()
        if (category === 'artist' && pass === 0 && gated) {
          await page.getByText('正在读取艺术家', { exact: true }).waitFor()
          assert.equal(await page.locator('.artist-card').count(), 0)
          await page.evaluate(() => {
            window.summaryGate = false
            window.pendingSummaries.splice(0).forEach(resolve => resolve())
          })
        }
        await page.waitForFunction(() => !document.querySelector('.media-library-overview') && window.vm.playlist.library.allSongsMetadataStatus === 'ready')
        await page.locator('.playlist-management:not([inert]) .folder-row').first().waitFor()
        if (category === 'artist' && pass === 0) {
          const icons = await page.evaluate(async () => {
            const { mediaLibraryCategories } = await import('/src/features/player/model/mediaLibraryCategories.ts')
            const paths = svg => [...svg.querySelectorAll('path')].map(path =>
              [path.getAttribute('d'), path.getAttribute('fill-rule')])
            return mediaLibraryCategories.map(({ id, icon }) => {
              const source = new DOMParser().parseFromString(icon, 'image/svg+xml').documentElement
              const glyph = document.querySelector(`.playlist-library-category[data-category-id="${id}"] svg`)
              return { id, expected: paths(source), actual: paths(glyph), viewBox: glyph.getAttribute('viewBox'),
                original: source.getAttribute('viewBox') }
            })
          })
          for (const icon of icons) {
            assert(icon.actual.length > 0, icon.id)
            assert.deepEqual(icon.actual, icon.expected, icon.id)
            assert.equal(icon.viewBox, icon.original, icon.id)
          }
          const probes = await page.evaluate(paths => window.calls.filter(call =>
            call.command === 'audio_probe_playlist_track_summaries' && JSON.stringify(call.input.paths) === JSON.stringify(paths)).length, firstProbe)
          assert.equal(probes, 1, 'first entry reuses completed and in-flight folder summaries')
        }
        const frames = await page.evaluate(async () => {
          const panel = document.querySelector('.playlist-management-content:not([inert])')
          const card = panel.querySelector('.folder-row')
          const animation = card.parentElement
          const dock = document.querySelector('.playlist-playback-dock')
          const samples = []
          panel.querySelector('button[aria-label="返回媒体库"]').click()
          const started = performance.now()
          while (performance.now() - started < 650) {
            if (animation.isConnected) {
              const style = getComputedStyle(animation)
              const matrix = new DOMMatrixReadOnly(style.transform)
              samples.push({ time: performance.now() - started, x: matrix.m41, scale: matrix.a, opacity: Number(style.opacity) })
            }
            await new Promise(requestAnimationFrame)
          }
          return { samples, sameDock: dock === document.querySelector('.playlist-playback-dock'), remaining: document.querySelectorAll('.playlist-management').length }
        })
        assert(frames.sameDock, `${category}: retain playback dock`)
        assert.equal(frames.remaining, 0, `${category}: retire outgoing scenes`)
        if (reducedMotion === 'no-preference') {
          assert(frames.samples.some(frame => frame.x > 30 && frame.scale < .98 && frame.opacity < .95), `${category}: cards move right, shrink and fade like playlists: ${JSON.stringify(frames.samples)}`)
          assert(frames.samples.some(frame => frame.opacity < .15), `${category}: cards finish fading before removal`)
        }
        console.log('PASS', reducedMotion, category, pass, JSON.stringify({
          frames: frames.samples.length,
          maxTravel: Math.max(...frames.samples.map(frame => frame.x)),
          minScale: Math.min(...frames.samples.map(frame => frame.scale)),
          minOpacity: Math.min(...frames.samples.map(frame => frame.opacity)),
        }))
      }
    }
    await page.locator('.media-library-category[data-category-id="most-played"]').click()
    const list = page.locator('.all-songs-list')
    await list.locator('[data-song-key]').first().waitFor()
    assert.equal(await page.evaluate(() => window.vm.playlist.library.mostPlayedSongs.length), 32)
    assert(await list.locator('[data-song-key]').count() < 32, 'medium cover grids mount a bounded window')
    await list.evaluate(grid => {
      const panel = grid.closest('.playlist-management-content')
      panel.scrollTop = panel.scrollHeight
    })
    await list.locator('[data-playlist-track-id="zed-31"]').waitFor()
    if (reducedMotion === 'no-preference') {
      await page.setViewportSize({ width: 2547, height: 1164 })
      await page.goto(origin + '/__collection_test?cover=1&large&summaryGate')
      await page.waitForFunction(() => window.vm?.playlist.library.allSongs.some(song => song.trackId === 'big-58'))
      await page.evaluate(() => {
        const read = Storage.prototype.getItem
        window.artResolutionReads = 0
        Storage.prototype.getItem = function (key) {
          if (key === 'spmusic.art.high') window.artResolutionReads++
          return read.call(this, key)
        }
      })
      await page.locator('.media-library-category[data-category-id="most-played"]').click()
      // Simulate entry before the startup scan has finished. The playback
      // dock stays interactive while the metadata placeholder becomes a grid.
      await page.locator('[data-library-category="most-played"] .playlist-loading').waitFor()
      const dock = await page.locator('.playlist-playback-dock').elementHandle()
      await page.evaluate(() => {
        const observer = new MutationObserver(() => {
          const grid = document.querySelector('.all-songs-list')
          if (!grid?.children.length) return
          observer.disconnect()
          const panel = grid.closest('.playlist-management-content')
          const last = grid.lastElementChild
          window.initialWindow = {
            count: grid.children.length,
            fillsPanel: last.offsetTop + last.offsetHeight >= panel.clientHeight,
          }
          panel.dispatchEvent(new WheelEvent('wheel', { deltaY: 400 }))
        })
        observer.observe(document.body, { childList: true, subtree: true })
        window.summaryGate = false
        window.pendingSummaries.splice(0).forEach(resolve => resolve())
      })
      const first = list.locator('[data-playlist-track-id="big-0"]')
      await first.locator('img').waitFor()
      await list.locator('[data-playlist-track-id="big-58"] img').waitFor()
      const initialWindow = await page.evaluate(() => window.initialWindow)
      assert(initialWindow.fillsPanel, 'first window fills the viewport')
      await page.waitForFunction(count => document.querySelector('.all-songs-list').children.length > count, initialWindow.count)
      assert(await dock.evaluate(node => node === document.querySelector('.playlist-playback-dock')),
        'startup metadata completion keeps the same dock')
      await dock.dispose()
      assert.equal(await list.evaluate(grid => grid.closest('.playlist-management-content').scrollTop), 0,
        'manual entry stays at the top even when a later song is playing')
      assert.equal(await first.locator('.playlist-card-cover-play-count').textContent(), '180')
      assert.equal(await list.locator('.playlist-card-compact-play-count').count(), 0)
      assert(await list.locator('[data-song-key]').count() < 180, 'dense grid stays windowed')
      const reads = await page.evaluate(() => window.artResolutionReads)
      assert(reads < 14, `local covers must not read download settings per tile (got ${reads} reads)`)
      await list.evaluate(grid => {
        const panel = grid.closest('.playlist-management-content')
        panel.scrollTop = panel.scrollHeight
      })
      await list.locator('[data-playlist-track-id="big-179"] img').waitFor()
    }
    assert.deepEqual(errors, [], 'no runtime errors')
    await page.close()
  }
} finally { await browser.close() }
