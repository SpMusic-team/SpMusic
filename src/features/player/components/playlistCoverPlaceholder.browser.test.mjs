import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const { chromium } = createRequire(import.meta.url)(process.env.SPMUSIC_PLAYWRIGHT || 'playwright')
const origin = process.env.SPMUSIC_TEST_ORIGIN || 'http://127.0.0.1:5173'
const main = await (await fetch(origin + '/src/main.tsx')).text()
const dep = name => {
  const match = main.match(new RegExp('"/node_modules/\\.vite/deps/' + name + '[^"]+"'))
  assert(match)
  return JSON.parse(match[0])
}
const browser = await chromium.launch({ channel: 'msedge', headless: true })
try {
  const page = await browser.newPage()
  await page.route('**/__sweep', route => route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' }))
  await page.goto(origin + '/__sweep')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.evaluate(async ([react, dom]) => {
    const React = (await import(react)).default
    const { createRoot } = (await import(dom)).default
    const refresh = (await import('/@react-refresh')).default
    refresh.injectIntoGlobalHook(window)
    window.$RefreshReg$ = () => {}
    window.$RefreshSig$ = () => type => type
    window.__vite_plugin_react_preamble_installed__ = true
    await import('/src/features/player/styles/player/playlist-panel.css')
    const { AppearanceContext } = await import('/src/features/appearance/model/appearanceContext.ts')
    const { PlaylistCard } = await import('/src/features/player/components/PlaylistCard.tsx')
    const grid = document.getElementById('root')
    grid.className = 'playlist-grid'
    grid.dataset.layoutLevel = '2'
    grid.dataset.scrollingFast = 'true'
    grid.style.setProperty('--cover-placeholder-surface', '#333')
    grid.style.setProperty('--cover-placeholder-pulse', '#555')
    const root = createRoot(grid)
    window.animations = []
    grid.addEventListener('animationstart', event => window.animations.push(event.animationName))
    window.renderTrack = (id, coverUrl, count = 1) => root.render(
      React.createElement(AppearanceContext.Provider, { value: { icons: {} } },
        Array.from({ length: count }, (_, index) => React.createElement(PlaylistCard, {
          key: index, track: { id: index ? id + index : id, title: id, hasLocalArtwork: true },
          denseTile: true, index, contentVisible: true, artworkVisible: true,
          canActivate: true, selectMode: false, coverUrl,
          onActivate() {}, onEnterSelectMode() {}, onCoverFailed() {},
        }))),
    )
    window.renderTrack('a')
  }, [dep('react.js'), dep('react-dom_client.js')])
  const cover = page.locator('.playlist-card-cover')
  await page.waitForFunction(() => window.animations.includes('cover-placeholder-pulse'))
  assert.equal(await page.locator('.playlist-card').getAttribute('data-pulse-pending'), null)
  assert.equal(await cover.evaluate(node => getComputedStyle(node).backgroundImage), 'none')
  assert.equal(await cover.locator('img').count(), 0)
  await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 256
    canvas.getContext('2d').fillRect(0, 0, 256, 256)
    window.renderTrack('a', canvas.toDataURL())
  })
  await page.waitForFunction(() => window.animations.includes('playlist-card-cover-reveal'))
  await page.waitForFunction(() => {
    const img = document.querySelector('.playlist-card-cover img')
    return img?.naturalWidth === 256 && getComputedStyle(img).opacity === '1'
  })
  await page.evaluate(() => window.renderTrack('b'))
  await page.locator('[data-playlist-track-id="b"][data-cover-state="loading"]').waitFor()
  assert.equal(await cover.locator('img').count(), 0)
  assert.equal(await cover.evaluate(node => getComputedStyle(node).backgroundImage), 'none')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  // Wait past the deferred setup so the lead-in alone cannot satisfy
  // the reduced-motion assertion.
  await page.waitForFunction(() => !document.querySelector('.playlist-card')?.hasAttribute('data-pulse-pending'))
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.playlist-card-cover')).animationName === 'none')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.evaluate(() => window.renderTrack('batch', undefined, 84))
  await page.waitForFunction(() => document.querySelectorAll('[data-pulse-pending]').length >= 83)
  await page.evaluate(() => {
    window.detached = document.querySelector('.playlist-card:last-child')
    window.renderTrack('batch', undefined, 14)
  })
  await page.waitForFunction(() => {
    const covers = [...document.querySelectorAll('.playlist-card-cover')]
    return covers.length === 14 && covers.every(node => getComputedStyle(node).animationName === 'cover-placeholder-pulse')
  })
  assert(await page.evaluate(() => !window.detached.isConnected && !window.detached.hasAttribute('data-pulse-pending')
    && !window.detached.style.getPropertyValue('--cover-pulse-elapsed')))
} finally {
  await browser.close()
}
