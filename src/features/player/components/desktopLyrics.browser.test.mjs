import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const { chromium } = createRequire(import.meta.url)(process.env.SPMUSIC_PLAYWRIGHT || 'playwright')
const browser = await chromium.launch({ channel: 'msedge' })
try {
  const page = await browser.newPage({ viewport: { width: 860, height: 168 } })
  await page.addInitScript(() => {
    window.actions = []
    window.commands = []
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} }
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'desktop-lyrics' } },
      transformCallback: callback => callback,
      async invoke(command, args) {
        if (command === 'plugin:event|listen' && args.event === 'desktop-lyrics-line') window.line = args.handler
        if (command === 'plugin:window|start_dragging') window.actions.push('drag')
        if (command === 'plugin:window|close') window.actions.push('close')
        if (command !== 'plugin:event|emit_to' || args.target.label !== 'main') return
        if (args.event === 'desktop-lyrics-ready') {
          window.line({
            payload: {
              original: '当前歌词',
              translation: '译文',
              nextOriginal: '下一句歌词',
              progress: 0.4,
              lineKey: 'song:0',
              hasLyrics: true,
              isPlaying: true,
              primary: '#0099ff',
            },
          })
        }
        if (args.event === 'spmusic://tray-action') window.actions.push(args.payload.action)
        if (args.event === 'desktop-lyrics-command') window.commands.push(args.payload)
      },
    }
  })
  await page.goto((process.env.SPMUSIC_TEST_ORIGIN || 'http://127.0.0.1:5173') + '/#desktop-lyrics')
  const line = page.getByText('当前歌词').first()
  await line.hover({ timeout: 10000 })
  const toolbar = page.getByRole('toolbar', { name: '桌面歌词控制栏' })
  await toolbar.evaluate(node => Promise.all(node.getAnimations().map(animation => animation.finished)))
  assert.equal(await toolbar.evaluate(node => getComputedStyle(node).opacity), '1')
  for (const name of ['上一首', '暂停', '下一首']) {
    await page.getByRole('button', { name }).click()
  }
  const increase = page.getByRole('button', { name: '增大字号' })
  const initialSize = Number((await increase.getAttribute('title')).match(/(\d+)px/)[1])
  await increase.click()
  await page.getByRole('button', { name: '锁定桌面歌词' }).click()
  await line.dblclick()
  await page.getByText('译文').dblclick()
  await line.hover()
  await page.mouse.down()
  await page.mouse.move(580, 110, { steps: 5 })
  await page.mouse.up()
  await page.getByRole('button', { name: '关闭桌面歌词' }).click()
  assert.deepEqual(
    await page.evaluate(() => window.actions),
    ['previous', 'togglePlayback', 'next', 'togglePlayback', 'togglePlayback', 'drag', 'close'],
  )
  assert.deepEqual(
    await page.evaluate(() => window.commands),
    [{ type: 'patchPrefs', patch: { fontSize: initialSize + 2 } }, { type: 'setLocked', locked: true }],
  )
} finally {
  await browser.close()
}
