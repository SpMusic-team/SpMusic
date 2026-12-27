// Isolated real-shell regression for tile root virtualization.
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
assert(Number.isInteger(level) && level >= 0 && level <= 9)
const shellFixture = runInNewContext(literal[1], { dependency })
const fixture = level < 3 ? shellFixture : shellFixture
  .replaceAll("artist:'Artist '+scope", "artist:i%3===0?'':i%3===1?'Artist '+scope:'Long artist '.repeat(25)")
  .replace('bitDepth:24,sampleRateHz:96000', 'bitDepth:i%2===0?24:null,sampleRateHz:i%2===0?96000:null')
  .replace("available:true});\nconst playlist", "available:true,...i%7===1?{sourcePath:'https://fixture.invalid/'+scope+'/'+i+'.flac',sourceKind:'stream',stationName:'Song '+scope+' '+i}:{}});\nconst playlist")
const service = (await (await fetch(origin + '/src/features/player/services/audioCommands.ts')).text())
  .replace(/import \{ convertFileSrc, invoke \} from [^;]+;/, 'const invoke=(...args)=>window.backendInvoke(...args);const convertFileSrc=path=>path;')
  .replace(/import \{ listen \} from [^;]+;/, 'const listen=async(name,callback)=>{(window.listeners??={})[name]=callback;return ()=>delete window.listeners[name];};')
assert(service.includes('window.backendInvoke'), 'replace transport and retain command parsing')
const realSurface = await (await fetch(origin + '/src/features/player/components/PlayerSurface.tsx')).text()
const surface = `import React from '${dependency('react.js')}';import {PlayerSurface as Surface} from '/__tile_window_surface.js';
const ratings = ${level < 3 ? 'null' : "Object.fromEntries(Array.from({length:1821},(_,i)=>['a-'+i,i%4===1?5:i%4===2?1:0]))"};
export function PlayerSurface(props){window.viewModel=props.viewModel;
const playlist=props.viewModel.playlist
const report=playlist.onVisibleTrackIdsChange
const observe=React.useCallback((ids,keep,show,demand)=>{
  if(demand?.settledEdgeIds?.length) window.lastBufferedEdge=demand
  return report(ids,keep,show,demand)
},[report])
if(${level}===2 && report) return React.createElement(Surface,{...props,viewModel:{...props.viewModel,playlist:{...playlist,onVisibleTrackIdsChange:observe}}})
return React.createElement(Surface, ratings ? {...props,viewModel:{...props.viewModel, feedback:{...props.viewModel.feedback,ratingsByTrackId:ratings}}} : props)}`
const html = (await (await fetch(origin)).text()).replace(/src="\/src\/[^\"]+"/, 'src="/__tile_window_fixture.js"')
const browser = await chromium.launch({ headless: true, channel: 'msedge' })
const motion = process.env.SPMUSIC_TILE_TEST_MOTION === 'no-preference' ? 'no-preference' : 'reduce'
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: motion })
const page = await context.newPage()
page.setDefaultTimeout(15000)
const tracks = 1821
const errors = []
page.on('pageerror', error => { errors.push(error.message); console.error('PAGEERROR', error.message) })

async function measureAtTop() {
  return page.evaluate(async () => {
    const panel = document.querySelector('.playlist-grid').closest('.playlist-panel')
    panel.scrollTop = 0
    const grid = panel.querySelector('.playlist-grid')
    let first
    for (let frame = 0; frame < 20; frame += 1) {
      await new Promise(requestAnimationFrame)
      first = [...grid.querySelectorAll('button[data-playlist-track-id]')]
      if (first[0]?.dataset.playlistTrackId === 'a-0') break
    }
    if (first?.[0]?.dataset.playlistTrackId !== 'a-0') throw new Error('top card not restored after return to scrollTop 0')
    const firstRect = first[0].getBoundingClientRect()
    const secondRow = first.findIndex(card => card.getBoundingClientRect().top > firstRect.top + 1)
    if (secondRow < 1) throw new Error('need two mounted rows to measure baseline stride and columns')
    return {
      count: first.length, mode: grid.dataset.contentWindow, columns: secondRow, height: panel.scrollHeight,
      firstTop: firstRect.top - grid.getBoundingClientRect().top, cardHeight: firstRect.height,
      stride: first[secondRow].getBoundingClientRect().top - firstRect.top,
    }
  })
}

async function jump(index, geometry) {
  return page.evaluate(async ({ index, geometry, tracks }) => {
    const grid = document.querySelector('.playlist-grid')
    const panel = grid.closest('.playlist-panel')
    const row = Math.floor(index / geometry.columns)
    const panelTop = panel.getBoundingClientRect().top + panel.clientTop
    panel.scrollTop += grid.getBoundingClientRect().top + geometry.firstTop + row * geometry.stride - panelTop - 105
    const observe = () => {
      const panelRect = panel.getBoundingClientRect()
      const top = Math.max(0, panelRect.top + panel.clientTop)
      const bottom = Math.min(innerHeight, panelRect.top + panel.clientTop + panel.clientHeight)
      const firstTop = grid.getBoundingClientRect().top + geometry.firstTop
      const expected = Array.from({ length: tracks }, (_, track) => {
        const rowTop = firstTop + Math.floor(track / geometry.columns) * geometry.stride
        return rowTop >= bottom - 2 || rowTop + geometry.cardHeight <= top + 2 ? null : 'a-' + track
      }).filter(Boolean)
      const cards = [...grid.querySelectorAll('button[data-playlist-track-id]')]
      const visible = cards.filter(card => {
        const box = card.getBoundingClientRect()
        return box.bottom > top + 2 && box.top < bottom - 2
      })
      // During a sweep row slots remain connected and CSS orders them.
      // Compare actual screen order, never sort by the expected song IDs.
      if (grid.querySelector('.playlist-sweep-band')) {
        visible.sort((a, b) => {
          const left = a.getBoundingClientRect()
          const right = b.getBoundingClientRect()
          return left.top - right.top || left.left - right.left
        })
      }
      return {
        expected, mounted: cards.length, height: panel.scrollHeight, top: panel.scrollTop,
        focused: document.activeElement?.dataset.playlistTrackId,
        visible: visible.map(card => ({ id: card.dataset.playlistTrackId, title: card.querySelector('.playlist-card-title')?.textContent })),
      }
    }
    // Read inside the first animation frame after the jump, before paint.
    const firstFrame = await new Promise(resolve => requestAnimationFrame(() => resolve(observe())))
    for (let frame = 0; frame < 3; frame += 1) await new Promise(requestAnimationFrame)
    return { firstFrame, settled: observe() }
  }, { index, geometry, tracks })
}

async function changeLevel(direction, next, mode) {
  const panel = page.locator('.playlist-panel').first()
  await panel.evaluate((target, deltaY) => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Control', code: 'ControlLeft' }))
    target.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, ctrlKey: true, deltaY }))
    window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Control', code: 'ControlLeft' }))
  }, direction * 140)
  await page.locator(`.playlist-grid[data-layout-level="${next}"][data-content-window="${mode}"]`).waitFor()
}

function assertWindow(observation, index, geometry) {
  assert(observation.expected.includes('a-' + index), 'planned row is within measured viewport')
  assert(observation.visible.length > 0, 'the landed viewport contains visible cards')
  assert.deepEqual(observation.visible.map(card => card.id), observation.expected, 'mounted visible IDs match actual tile geometry')
  assert(observation.visible.every(card => card.title === 'Song a ' + card.id.slice(2)), 'every visible card retains correct first-frame title')
  assert(observation.mounted < tracks / 2, `mount at most half of ${tracks} roots; got ${observation.mounted}`)
  assert(Math.abs(observation.height - geometry.height) <= 1, 'unmounting preserves scrollable extent')
}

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
  await page.goto(origin + '/__tile_window_test', { waitUntil: 'commit' })
  await page.waitForFunction(() => Boolean(window.viewModel))
  await page.evaluate(count => { window.config.count = count; window.viewModel.playback.onOpenAudio() }, tracks)
  await page.waitForFunction(() => window.viewModel.playlist.tracks.length > 0 && !window.viewModel.playback.isSelectionPending)
  const firstPaint = await page.evaluate(async () => {
    window.viewModel.playlist.onOpenChange(true)
    for (let frame = 0; frame < 180; frame += 1) {
      await new Promise(requestAnimationFrame)
      const grid = document.querySelector('.playlist-grid')
      if (!grid) continue
      const panel = grid.closest('.playlist-panel')
      const clip = panel.getBoundingClientRect()
      const cards = [...grid.querySelectorAll('button[data-playlist-track-id]')]
      const visible = cards.filter(card => {
        const box = card.getBoundingClientRect()
        return box.bottom > clip.top && box.top < Math.min(innerHeight, clip.bottom)
      })
      return {
        mounted: cards.length,
        firstId: cards[0]?.dataset.playlistTrackId,
        firstTitle: cards[0]?.querySelector('.playlist-card-title')?.textContent,
        visibleCount: visible.length,
        blankVisible: visible.filter(card => !card.querySelector('.playlist-card-title')?.textContent).length,
      }
    }
    throw new Error('no playlist grid within the first-paint capture window')
  })
  assert.equal(firstPaint.firstId, 'a-0')
  assert(firstPaint.mounted <= 100, 'first paint does not mount the full collection')
  assert.equal(firstPaint.firstTitle, 'Song a 0')
  assert(firstPaint.visibleCount > 0, 'the first painted viewport contains visible cards')
  assert.equal(firstPaint.blankVisible, 0, 'visible cards have titles on the first paint')
  await page.locator(`.playlist-grid[data-layout-level="${level}"][data-content-window="bounded"]`).waitFor()
  await page.evaluate(async () => { await document.fonts.ready })
  const first = await measureAtTop()
  assert.equal(first.mode, 'bounded')
  assert(first.count < tracks / 2, 'initial viewport mounts a bounded number of actual card roots')

  if (level === 2) {
    // Focus lands between mouse down and up. A remount here silently loses
    // the native click, even if the replacement has the same song ID.
    const id = 'a-' + first.columns
    const button = page.locator(`.playlist-card[data-playlist-track-id="${id}"]`)
    const pressed = await button.elementHandle()
    const rowTops = () => page.locator('.playlist-grid').evaluate((grid, columns) =>
      [0, columns, columns * 2].map(index =>
        grid.querySelector(`[data-playlist-track-id="a-${index}"]`).getBoundingClientRect().top), first.columns)
    const before = await rowTops()
    const rect = await button.boundingBox()
    // Disable Playwright's always-focused page emulation so the first press
    // must survive activation of a visible but unfocused document.
    const session = await context.newCDPSession(page)
    await session.send('Emulation.setFocusEmulationEnabled', { enabled: false })
    const other = await context.newPage()
    await other.bringToFront()
    await page.waitForFunction(() => !document.hasFocus())
    await page.mouse.move(rect.x + 40, rect.y + 20)
    await page.mouse.down()
    await page.bringToFront()
    await page.evaluate(() => new Promise(requestAnimationFrame))
    assert(await pressed.evaluate(node => node.isConnected && document.activeElement === node))
    await page.mouse.up()
    await page.waitForFunction(id => document.querySelector('.playlist-card[data-current]')?.dataset.playlistTrackId === id, id)
    assert.deepEqual(await rowTops(), before)
    await page.mouse.click(rect.x + 40, rect.y - (first.stride - first.cardHeight) / 2)
    await page.evaluate(() => new Promise(requestAnimationFrame))
    assert(await pressed.evaluate(node => node.isConnected && document.activeElement !== node))
    assert.deepEqual(await rowTops(), before)
    await pressed.dispose()
    await other.close()
    await session.detach()
  }

  const deep = await jump(1550, first)
  assertWindow(deep.firstFrame, 1550, first)
  assertWindow(deep.settled, 1550, first)
  assert(Math.abs(deep.settled.top - deep.firstFrame.top) <= 1, 'updating mounted rows does not move the scroll position')

  if (level === 2) {
    // Mid-list jumps should retain every button, even when a partially
    // visible row enters or leaves the viewport.
    // A single programmatic jump has no second scroll event while the
    // fast-scroll flag is set. Drive a continuous movement to enter sweep.
    const sweep = await page.locator('.playlist-grid').evaluate(async grid => {
      const panel = grid.closest('.playlist-panel')
      window.lastBufferedEdge = undefined
      let sampled = 0
      for (let step = 0; step < 6; step++) {
        panel.scrollTop -= 2000
        await new Promise(requestAnimationFrame)
        const rows = [...grid.querySelectorAll('.playlist-sweep-row')]
        if (rows.length < 2) continue
        sampled++
        // Check actual positions across the wrap, including overscan rows.
        rows.sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)
        const ids = rows.map(row => Number(row.firstElementChild.dataset.playlistTrackId.slice(2)))
        if (ids.some((id, i) => i && id !== ids[i - 1] + rows[i - 1].childElementCount)) {
          throw Error('non-contiguous sweep rows: ' + ids.join(','))
        }
      }
      return sampled
    })
    assert(sweep > 0, 'sampled the recycled rows during movement')
    await page.waitForFunction(() => Boolean(window.lastBufferedEdge))
    const edge = await page.evaluate(() => window.lastBufferedEdge)
    assert.equal(edge.scrollingFast, false)
    assert(edge.settledEdgeIds.length <= first.columns, 'buffer at most one adjacent row')
    assert(edge.settledEdgeIds.every(id => edge.prefetchIds.includes(id) && !edge.visibleIds.includes(id)),
      'settled edge must not displace visible demand')
    await jump(800, first)
    await page.waitForFunction(() => !document.querySelector('.playlist-sweep-band'))
    const buttons = await page.evaluateHandle(() => [...document.querySelectorAll('.playlist-static-row > button')])
    try {
      const forward = await jump(1250, first)
      assertWindow(forward.settled, 1250, first)
      const { total, retained } = await buttons.evaluate(nodes => ({
        total: nodes.length, retained: nodes.filter(node => node.isConnected).length,
      }))
      assert(total > first.columns && retained === total, `retained ${retained}/${total} buttons`)
      // A recycled row can be composited separately from the scroll surface.
      // Check that its painted position still targets the new song after release.
      await page.waitForFunction(() => !document.querySelector('.playlist-sweep-band'))
      const visible = forward.settled.visible
      const id = visible[Math.floor(visible.length / 2)].id
      const hit = await page.locator(`.playlist-static-row > button[data-playlist-track-id="${id}"]`).evaluate(card => {
        const box = card.getBoundingClientRect()
        const target = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
        return target?.closest('button')?.dataset.playlistTrackId
      })
      assert.equal(hit, id, 'recycled row receives clicks at its visible position')
      for (const index of [first.columns, tracks - 1, 800]) {
        const edgeJump = await jump(index, first)
        assertWindow(edgeJump.settled, index, first)
        await page.waitForFunction(() => !document.querySelector('.playlist-sweep-band'))
        assert(await buttons.evaluate(nodes => nodes.every(node => node.isConnected)),
          `the full recycled band survives the pinned boundary at ${index}`)
      }
    } finally {
      await buttons.dispose()
    }
  }
  const backward = await jump(330, first)
  assertWindow(backward.settled, 330, first)
  await page.waitForFunction(() => !document.querySelector('.playlist-sweep-band'))
  const edge = await page.locator('.playlist-grid').evaluate(grid => {
    const cards = [...grid.querySelectorAll('button[data-playlist-track-id]')]
    const indices = cards.map(card => Number(card.dataset.playlistTrackId.slice(2)))
    if (indices.some((index, i) => i && index <= indices[i - 1])) throw new Error('resting DOM order diverged from track order')
    const boundary = indices.findIndex((index, position) => index >= 330 && indices[position + 1] > index + 1)
    if (boundary < 0) return null
    cards[boundary].focus({ preventScroll: true })
    return indices[boundary]
  })
  assert(edge !== null && edge < tracks - 1, 'exercise an actual mounted-window boundary')
  await page.keyboard.press('Tab')
  await page.waitForFunction(id => document.activeElement?.dataset.playlistTrackId === id, 'a-' + (edge + 1))
  await page.keyboard.press('Shift+Tab')
  await page.waitForFunction(id => document.activeElement?.dataset.playlistTrackId === id, 'a-' + edge)
  assert.equal((await jump(120, first)).settled.focused, 'a-' + edge, 'far scroll does not remove a focused card')
  await page.evaluate(() => document.activeElement.blur())

  await page.setViewportSize({ width: 1130, height: 820 })
  const resized = await measureAtTop()
  if (level < 3) assert.notEqual(resized.columns, first.columns, 'fixture exercises a real tile column change')
  else assert.equal(resized.columns, level === 9 ? 2 : 1, 'text and cover rows retain their columns')
  assert(resized.count < tracks / 2, 'resize does not expand to whole-list mounting')
  const reverse = await jump(570, resized)
  assertWindow(reverse.firstFrame, 570, resized)
  assertWindow(reverse.settled, 570, resized)

  if (level === 3 || level === 5) {
    const direction = level === 3 ? -1 : 1
    await changeLevel(direction, level + direction, 'bounded')
    await page.waitForTimeout(320)
    await changeLevel(-direction, level, 'bounded')
    const returned = await measureAtTop()
    assert.equal(returned.height, resized.height, 'returning to the row layout restores the original scroll extent')
    assert.equal(returned.stride, resized.stride, 'row measurement is refreshed after leaving the layout')
  }

  const beforeSelection = await measureAtTop()

  // Rapid Ctrl+wheel switching across layout levels must keep virtualization bounded.
  const rapidSwitchSamples = []
  await page.evaluate(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Control', code: 'ControlLeft' }))
  })
  const sweepTargets = level === 0 ? [1, 2, 3, 4, 5, 6, 7, 8, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0] : [level + 1, level + 2, level + 3, level + 2, level + 1, level].map(value => Math.max(0, Math.min(9, value)))
  let previousLevel = level
  for (const target of sweepTargets) {
    if (target === previousLevel) continue
    const delta = target > previousLevel ? 140 : -140
    await page.locator('.playlist-panel').first().evaluate((panel, deltaY) => {
      panel.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, ctrlKey: true, deltaY }))
    }, delta)
    await page.locator(`.playlist-grid[data-layout-level="${target}"][data-content-window="bounded"]`).waitFor()
    const mountedCount = await page.locator('.playlist-grid button[data-playlist-track-id]').count()
    assert(mountedCount < 250, `rapid Ctrl+wheel step to level ${target} must stay virtualized; mounted ${mountedCount}`)
    rapidSwitchSamples.push({ target, mountedCount })
    previousLevel = target
    await page.waitForTimeout(160)
  }
  await page.evaluate(() => {
    window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Control', code: 'ControlLeft' }))
  })

  await page.getByRole('button', { name: '选择', exact: true }).first().click()
  await page.locator('.playlist-grid[data-content-window="full"] .playlist-card[data-select-mode="true"]').first().waitFor()
  assert.equal(await page.locator('.playlist-grid button[data-playlist-track-id]').count(), tracks, 'selection restores complete card roots and reorder targets')
  if (level >= 3) {
    const heights = await page.locator('.playlist-grid').evaluate(grid => {
      const cards = [...grid.querySelectorAll('button[data-playlist-track-id]')]
      const first = cards[0].getBoundingClientRect()
      const last = cards.at(-1).getBoundingClientRect()
      return {
        span: last.top - first.top,
        distinct: [...new Set(cards.map(card => card.getBoundingClientRect().height))],
        streams: cards.filter(card => card.dataset.sourceKind === 'stream').length,
        badges: cards.filter(card => card.hasAttribute('data-has-play-count')).length,
      }
    })
    assert(Math.abs(heights.span - Math.floor((tracks - 1) / beforeSelection.columns) * beforeSelection.stride) <= 1, 'virtual stride matches unbounded geometry')
    assert.deepEqual(heights.distinct, [beforeSelection.cardHeight], 'all unbounded rows have the measured height')
    assert(heights.streams > 100 && heights.badges > 100, 'fixture exercises stream and rating variants')
  }
  const selected = page.locator('.playlist-grid button[data-playlist-track-id="a-1"]')
  await selected.click()
  assert.equal(await selected.getAttribute('aria-pressed'), 'true', 'regular selection semantics still apply')
  assert.deepEqual(errors, [], 'no browser errors while scrolling, resizing, entering selection, or rapidly switching views')
  console.log(JSON.stringify({ case: 'tile card window', level, motion, tracks, initialColumns: first.columns, resizedColumns: resized.columns, firstPaintMounted: firstPaint.mounted, initialMounted: first.count, farMounted: deep.settled.mounted, rapidSwitchSamples, passed: true }))
} finally {
  await browser.close()
}

