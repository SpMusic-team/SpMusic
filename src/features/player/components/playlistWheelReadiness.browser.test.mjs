// Five-row scrolling must reveal already decoded covers in both artwork owners.
// Start the worktree's Vite server and set SPMUSIC_PLAYWRIGHT/SPMUSIC_TEST_ORIGIN.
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
  assert(match, 'resolve ' + name)
  return match[1]
}
const shared = readFileSync(new URL('./playlistOffscreenReturn.browser.test.mjs', import.meta.url), 'utf8')
const literal = shared.match(/const fixture = (`[\s\S]*?`)\r?\nconst html/)
assert(literal, 'reuse deterministic real shell fixture')
const level = Number(process.env.SPMUSIC_TILE_TEST_LEVEL ?? 2)
assert(Number.isInteger(level) && level >= 0 && level <= 5)
const fixture = runInNewContext(literal[1], { dependency })
  .replace("count:3,sourceKind:", "count:1821,sourceKind:")
  .replace("const input=args?.input;", `const input=args?.input;
    if(command==='library_get_playlists')return [playlist()];
    if(command==='library_get_folders')return {folders:[]};
    if(command==='library_cancel_cover_warmup')return null;
    if(command==='library_warm_cover_thumbnails')return {attempted:0,computed:0,persisted:0,warmed:0,skipped:0,failed:0,cancelled:false};
    if(command==='audio_load_track_thumbnail')await new Promise(resolve=>setTimeout(resolve,30));
  `)
const service = (await (await fetch(origin + '/src/features/player/services/audioCommands.ts')).text())
  .replace(/import \{ convertFileSrc, invoke \} from [^;]+;/, 'const invoke=(...args)=>window.backendInvoke(...args);const convertFileSrc=path=>path;')
  .replace(/import \{ listen \} from [^;]+;/, 'const listen=async(name,callback)=>{(window.listeners??={})[name]=callback;return ()=>delete window.listeners[name];};')
assert(service.includes('window.backendInvoke'), 'replace transport and retain command parsing')
const realSurface = await (await fetch(origin + '/src/features/player/components/PlayerSurface.tsx')).text()
const surface = `import React from '${dependency('react.js')}';import {PlayerSurface as Surface} from '/__tile_window_surface.js';
export function PlayerSurface(props){window.viewModel=props.viewModel;return React.createElement(Surface,props)}`
const html = (await (await fetch(origin)).text()).replace(/src="\/src\/[^\"]+"/, 'src="/__tile_window_fixture.js"')
const browser = await chromium.launch({ headless: true, channel: 'msedge' })
const motion = process.env.SPMUSIC_TILE_TEST_MOTION === 'no-preference' ? 'no-preference' : 'reduce'
const page = await browser.newPage({ viewport: process.env.SPMUSIC_WHEEL_DENSE ? { width: 2560, height: 1440 } : { width: 1440, height: 900 }, reducedMotion: motion })
page.setDefaultTimeout(15000)
const errors = []
page.on('pageerror', error => { errors.push(error.message); console.error('PAGEERROR', error.message) })

try {
  await page.addInitScript(level => {
    localStorage.setItem('spmusic.player.startup-page.v1', 'player')
    localStorage.setItem('spmusic.playlist.layout-level.v1', String(level))
  }, level)
  await page.route('**/src/features/player/services/audioCommands.ts*', route => route.fulfill({ contentType: 'text/javascript', body: service }))
  await page.route('**/src/features/player/components/PlayerSurface.tsx*', route => route.fulfill({ contentType: 'text/javascript', body: surface }))
  await page.route('**/__tile_window_surface.js', route => route.fulfill({ contentType: 'text/javascript', body: realSurface }))
  await page.route('**/__tile_window_fixture.js', route => route.fulfill({ contentType: 'text/javascript', body: fixture }))
  await page.route('**/__tile_window_test', route => route.fulfill({ contentType: 'text/html', body: html }))
  if (process.env.SPMUSIC_WHEEL_BASELINE) {
    const path = '/src/features/player/model/playlistScrollReadiness.ts'
    const source = await (await fetch(origin + path)).text()
    const baseline = source.replace('Math.max(viewportHeight, rowStride * PLAYLIST_READY_ROWS)', 'viewportHeight')
    assert.notEqual(source, baseline, 'restore the previous one-screen preparation margin')
    await page.route('**' + path, route => route.fulfill({ contentType: 'text/javascript', body: baseline }))
  }
  await page.goto(origin + '/__tile_window_test' , { waitUntil: 'commit' })
  await page.waitForFunction(() => Boolean(window.viewModel))

  for (const owner of ['browse', 'active']) {
    if (owner === 'active') {
      await page.evaluate(() => window.viewModel.playback.onOpenAudio())
      await page.waitForFunction(() => window.viewModel.queue.tracks.length === 1821 && !window.viewModel.playback.isSelectionPending)
    } else {
      await page.waitForFunction(() => window.viewModel.playlist.library.items.length > 0)
    }
    const checkOpening = owner === 'browse' && level === 2 && Boolean(process.env.SPMUSIC_WHEEL_DENSE)
    if (checkOpening) await page.evaluate(() => {
      const raf = window.requestAnimationFrame
      const cancel = window.cancelAnimationFrame
      const pending = new Map()
      let id = -1
      window.requestAnimationFrame = callback => { pending.set(--id, callback); return id }
      window.cancelAnimationFrame = key => { if (!pending.delete(key)) cancel.call(window, key) }
      window.resumeFrames = () => {
        window.requestAnimationFrame = raf
        window.cancelAnimationFrame = cancel
        for (const callback of pending.values()) window.requestAnimationFrame(callback)
      }
    })
    await page.evaluate(() => window.viewModel.playlist.library.onSelect(window.viewModel.playlist.library.items.find(item => item.sourceKind === 'm3u8').scope))
    if (checkOpening) {
      try {
        // The nominal four columns only prime 12 covers. The actual wide
        // viewport must continue requesting covers before the first frame.
        await page.waitForFunction(() => document.querySelectorAll('.playlist-grid img').length > 12,
          undefined, { polling: 25, timeout: 5000 })
      } finally {
        await page.evaluate(() => window.resumeFrames())
      }
    }
    await page.locator('.playlist-grid[data-content-window="bounded"]').waitFor()
    await page.waitForFunction(() => {
      const images = [...document.querySelectorAll('.playlist-grid img')]
      return images.length > 10 && images.every(image => image.complete && image.naturalWidth > 0)
    })
    // A settled window, not instant native IO, supplies the next five rows.
    await page.waitForTimeout(1200)
    if (checkOpening) {
      const cover = page.locator('.playlist-grid .playlist-card:not([data-unavailable="true"]) .playlist-card-cover-image').first()
      const style = await cover.evaluate(image => {
        const parent = getComputedStyle(image.parentElement)
        return { overflow: parent.overflow, radius: parent.borderRadius, imageRadius: getComputedStyle(image).borderRadius }
      })
      assert.equal(style.overflow, 'visible')
      assert.notEqual(style.radius, '0px')
      assert.equal(style.imageRadius, style.radius)
    }
    for (const direction of [1, 1, -1]) {
      await page.waitForFunction(direction => {
        const grid = document.querySelector('.playlist-grid')
        const panel = grid.closest('.playlist-panel')
        const cards = [...grid.querySelectorAll('button[data-playlist-track-id]')]
        // Recycled rows have their own offset parents. Measure all cards
        // in viewport coordinates, including the individually pinned rows.
        const tops = [...new Set(cards.map(card => card.getBoundingClientRect().top))].sort((a, b) => a - b)
        const delta = direction * Math.min(...tops.slice(1).map((top, index) => top - tops[index])) * 5
        const clip = panel.getBoundingClientRect()
        const target = cards.filter(card => {
          const rect = card.getBoundingClientRect()
          return rect.bottom > clip.top + delta && rect.top < clip.bottom + delta
        })
        return target.length > 0 && target.every(card => [...card.querySelectorAll('img')].some(image => image.complete && image.naturalWidth > 0))
      }, direction).catch(async error => {
        const rows = await page.evaluate(() => {
          const grid = document.querySelector('.playlist-grid')
          const clip = grid.closest('.playlist-panel').getBoundingClientRect()
          const rows = new Map()
          for (const card of grid.querySelectorAll('button[data-playlist-track-id]')) {
            const top = Math.round(card.getBoundingClientRect().top - clip.top)
            const row = rows.get(top) ?? { top, first: card.dataset.playlistTrackId, ready: 0, total: 0 }
            row.total++
            if (card.querySelector('img')?.naturalWidth) row.ready++
            rows.set(top, row)
          }
          return [...rows.values()]
        })
        console.error(JSON.stringify({ owner, direction, rows }))
        throw error
      })
      const result = await page.evaluate(async direction => {
        const grid = document.querySelector('.playlist-grid')
        const panel = grid.closest('.playlist-panel')
        const cards = () => [...grid.querySelectorAll('button[data-playlist-track-id]')]
        const tops = [...new Set(cards().map(card => card.getBoundingClientRect().top))].sort((a, b) => a - b)
        const stride = Math.min(...tops.slice(1).map((top, index) => top - tops[index]))
        const snapshot = () => {
          const clip = panel.getBoundingClientRect()
          return cards().filter(card => {
            const rect = card.getBoundingClientRect()
            return rect.bottom > clip.top && rect.top < clip.bottom
          }).map(card => ({id: card.dataset.playlistTrackId, ready: [...card.querySelectorAll('img')].some(image => image.complete && image.naturalWidth > 0)}))
        }
        const before = new Set(snapshot().map(card => card.id))
        panel.scrollTop += direction * stride * 5
        const entered = await new Promise(resolve => requestAnimationFrame(() => resolve(snapshot().filter(card => !before.has(card.id)))))
        return { entered, stride, mounted: cards().length }
      }, direction)
      assert(result.entered.length > 0, owner + ' exposes new rows')
      assert(result.entered.every(card => card.ready), owner + ' first scroll frame contains cold covers: ' + JSON.stringify(result))
      assert(result.mounted < 500, 'readiness remains local to the scroll window')
      console.log(JSON.stringify({owner, level, direction, entered:result.entered.length, ready:true}))
      await page.waitForTimeout(800)
    }
    if (level === 2) {
      const sweep = await page.evaluate(async () => {
        const grid = document.querySelector('.playlist-grid')
        const panel = grid.closest('.playlist-panel')
        const height = panel.scrollHeight
        const samples = []
        for (const sign of [1, -1]) {
          for (let i = 0; i < 14; i++) {
            panel.scrollTop += sign * 410
            await new Promise(resolve => setTimeout(resolve, 18))
            const cards = [...grid.querySelectorAll('[data-playlist-track-id]')]
            const ids = cards.map(card => ({ id: card.dataset.playlistTrackId, rect: card.getBoundingClientRect() }))
              .sort((a, b) => a.rect.top - b.rect.top || a.rect.left - b.rect.left).map(card => card.id)
            samples.push({
              drift: Math.abs(panel.scrollHeight - height),
              duplicates: ids.length - new Set(ids).size,
              blurred: cards.some(card => getComputedStyle(card.querySelector('.playlist-card-cover')).backgroundImage.includes('blob:')),
              moving: Boolean(grid.querySelector('.playlist-sweep-band')),
              ordered: ids.every((id, j) => !j || Number(id.split('-').at(-1)) > Number(ids[j-1].split('-').at(-1))),
            })
          }
        }
        return samples
      })
      assert(sweep.some(sample => sample.moving), owner + ' exercises recycled rows')
      assert(!sweep.some(sample => sample.blurred), owner + ' never uses preview backgrounds')
      assert(sweep.every(sample => sample.ordered && !sample.duplicates && sample.drift <= 1), JSON.stringify(sweep))
      await page.waitForFunction(() => !document.querySelector('.playlist-grid[data-scrolling-fast],.playlist-sweep-row'))
      const settled = await page.locator('.playlist-grid [data-playlist-track-id]').evaluateAll(cards => cards.map(card => Number(card.dataset.playlistTrackId.split('-').at(-1))))
      assert(settled.every((id, i) => !i || id > settled[i-1]), 'restores sequential focus order')
      if (process.env.SPMUSIC_WHEEL_DENSE) {
        await page.waitForTimeout(250)
        const beforeWheel = await page.evaluate(() => {
          const grid = document.querySelector('.playlist-grid')
          const count = grid.querySelectorAll('button[data-playlist-track-id]').length
          grid.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: 100 }))
          return count
        })
        await page.waitForFunction(count =>
          document.querySelectorAll('.playlist-grid button[data-playlist-track-id]').length > count, beforeWheel)
        assert(await page.locator('.playlist-grid button[data-playlist-track-id]').count() < 500,
          'switching from thumb drag to wheel expands only the ready band')
      }
    }
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
