import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const { chromium } = createRequire(import.meta.url)(process.env.SPMUSIC_PLAYWRIGHT || 'playwright')
const browser = await chromium.launch({ channel: 'msedge' })
try {
  const page = await browser.newPage({ viewport: { width: 880, height: 156 } })
  await page.addInitScript(() => {
    window.actions = []
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} }
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'desktop-lyrics' } },
      transformCallback: callback => callback,
      async invoke(command, args) {
        if (command === 'plugin:event|listen') window.line = args.handler
        if (command === 'plugin:window|start_dragging') window.actions.push('drag')
        if (command === 'plugin:window|close') window.actions.push('close')
        if (command !== 'plugin:event|emit_to' || args.target.label !== 'main') return
        if (args.event === 'desktop-lyrics-ready') {
          window.line({ payload: { original: '当前歌词', translation: '译文', primary: '#0099ff' } })
        }
        if (args.event === 'spmusic://tray-action') window.actions.push(args.payload.action)
      },
    }
  })
  await page.goto((process.env.SPMUSIC_TEST_ORIGIN || 'http://127.0.0.1:5173') + '/#desktop-lyrics')
  const line = page.getByText('当前歌词')
  await line.hover({ timeout: 10000 })
  const logo = page.getByRole('img', { name: 'SPMusic' })
  assert.equal(await logo.evaluate(node => getComputedStyle(node).opacity), '1')
  for (const name of ['上一首', '下一首']) {
    const button = page.getByRole('button', { name })
    const box = await button.boundingBox()
    const triangleColor = () => button.evaluate(node => getComputedStyle(node, '::before').backgroundColor)
    assert.equal(await triangleColor(), 'rgb(255, 255, 255)')
    await button.hover()
    assert.equal(await button.evaluate(node => getComputedStyle(node).backgroundColor), 'rgb(255, 255, 255)')
    assert.equal(await triangleColor(), 'rgb(0, 153, 255)')
    assert.equal(box.y + box.height / 2, 78)
    await button.click()
    await line.hover()
    assert.equal(await triangleColor(), 'rgb(255, 255, 255)')
  }
  await line.dblclick()
  await page.getByText('译文').dblclick()
  await line.hover()
  await page.mouse.down()
  await page.mouse.move(580, 80, { steps: 5 })
  await page.mouse.up()
  await page.getByRole('button', { name: '关闭桌面歌词' }).click()
  assert.deepEqual(await page.evaluate(() => window.actions), ['previous', 'next', 'togglePlayback', 'togglePlayback', 'drag', 'close'])
} finally {
  await browser.close()
}
