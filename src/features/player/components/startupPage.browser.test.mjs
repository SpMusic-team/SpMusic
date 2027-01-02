import {openSettingsPage,closeSettingsPage} from './settingsTestHelpers.mjs'
// Independent acceptance test. Start Vite and set SPMUSIC_PLAYWRIGHT to an
// existing Playwright package; no project dependency is installed.
// The real app entry, PlayerShell, settings and localStorage are exercised.
// Only native audio transport is replaced, since Chromium has no Tauri host.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.SPMUSIC_PLAYWRIGHT || 'playwright')
const origin = process.env.SPMUSIC_TEST_ORIGIN || 'http://127.0.0.1:5173'
const key = 'spmusic.player.startup-page.v1'
const service = (await (await fetch(origin + '/src/features/player/services/audioCommands.ts')).text())
  .replace(/import \{ convertFileSrc, invoke \} from [^;]+;/, `
    const convertFileSrc=path=>path;
    const invoke=async(command)=>{
      if(command==='audio_get_state')return {phase:'idle',generation:null,currentTrackId:null,positionMs:0,durationMs:null,volume:.5,error:null,transportTransition:null,transportSettledRequestId:null};
      if(command==='audio_get_current_track'||command==='audio_get_output_info')return null;
      throw new Error('Unexpected native command '+command);
    };
  `)
  .replace(/import \{ listen \} from [^;]+;/, 'const listen=async()=>()=>{};')
assert(service.includes('Unexpected native command'), 'native transport replaced, command parsers retained')
const browser = await chromium.launch({ headless: true, channel: 'msedge' })
const report = []

async function open(seed = null, readFailure = false) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' })
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/src/features/player/services/audioCommands.ts*', route => route.fulfill({ contentType: 'text/javascript', body: service }))
  await page.addInitScript(({ key, seed, readFailure }) => {
    // Seed only the first load: subsequent reloads must observe UI writes.
    if (!sessionStorage.getItem('startup-test-seeded')) {
      if (seed !== null) localStorage.setItem(key, seed)
      sessionStorage.setItem('startup-test-seeded', 'true')
    }
    window.startupTestWrites = []
    window.startupTestWriteFailure = false
    const read = Storage.prototype.getItem
    const write = Storage.prototype.setItem
    Storage.prototype.getItem = function (name) {
      if (this === localStorage && name === key && readFailure) throw new DOMException('Blocked test read', 'SecurityError')
      return read.call(this, name)
    }
    Storage.prototype.setItem = function (name, value) {
      if (this === localStorage && name === key) {
        window.startupTestWrites.push(value)
        if (window.startupTestWriteFailure) throw new DOMException('Full test store', 'QuotaExceededError')
      }
      return write.call(this, name, value)
    }
    window.startupTestFirstView = null
    const detectView = () => {
      const shell = document.querySelector('.player-shell')
      if (!shell) return null
      if (shell.hasAttribute('data-library-overview')) return 'media-library'
      if (shell.hasAttribute('data-library-open')) {
        const category = shell.querySelector('[data-library-category]')?.getAttribute('data-library-category')
        if (category === 'songs') return 'all-songs'
        if (category === 'playlists') return 'playlists'
        return category || 'library'
      }
      return 'player'
    }
    const observer = new MutationObserver(() => {
      const detected = detectView()
      if (!detected) return
      window.startupTestFirstView = detected
      observer.disconnect()
    })
    observer.observe(document, { childList: true, subtree: true })
  }, { key, seed, readFailure })
  await page.goto(origin, { timeout: 45000 })
  await page.locator('.player-shell').waitFor()
  return { page, errors }
}

const stored = page => page.evaluate(key => localStorage.getItem(key), key)
async function assertView(page, view) {
  await page.waitForFunction(view => {
    const shell = document.querySelector('.player-shell')
    if (!shell) return false
    if (view === 'media-library') return shell.hasAttribute('data-library-overview')
    if (view === 'all-songs') return shell.hasAttribute('data-library-open') && !shell.hasAttribute('data-library-overview') && shell.querySelector('[data-library-category="songs"]') !== null
    if (view === 'playlists') return shell.hasAttribute('data-library-open') && !shell.hasAttribute('data-library-overview') && shell.querySelector('[data-library-category="playlists"]') !== null
    return !shell.hasAttribute('data-library-open') && !shell.hasAttribute('data-library-overview')
  }, view)
  if (view === 'media-library') {
    await page.getByRole('region', { name: '媒体库总览', includeHidden: true }).waitFor()
    assert.equal(await page.locator('.window-leading button').count(), 0, '媒体库总览顶栏左侧不显示按钮')
  } else if (view === 'all-songs') {
    await page.locator('.playlist-management-heading h2').filter({ hasText: /^所有歌曲$/ }).waitFor()
    assert.equal(await page.locator('.search-return-page .playlist-library-category[data-category-id="songs"]').getAttribute('aria-current'), 'page')
  } else if (view === 'playlists') {
    await page.locator('.playlist-management-heading h2').filter({ hasText: /^播放列表$/ }).waitFor()
    assert.equal(await page.locator('.search-return-page .playlist-library-category[data-category-id="playlists"]').getAttribute('aria-current'), 'page')
  } else {
    await page.locator('.empty-cover-state').waitFor({ state: 'visible' })
  }
}
async function settings(page) {
  const pane = await openSettingsPage(page,'通用')
  return pane.locator('[data-setting="启动页面"] button[aria-pressed=true]')
}
function choices(page) {
  return page.getByRole('group',{name:'启动页面',exact:true})
}
async function choose(page,text) {
  await choices(page).getByRole('button',{name:text,exact:true}).click()
}

try {
  for (const seed of [null, '', 'invalid', 'songs', 'overview', '"media-library"', '"all-songs"', 'PLAYER']) {
    const { page, errors } = await open(seed)
    await assertView(page, 'all-songs')
    assert.equal(await page.evaluate(() => window.startupTestFirstView), 'all-songs', 'first committed view defaults to all-songs')
    const control = await settings(page)
    assert.equal((await control.innerText()).trim(), '所有歌曲')
    assert.deepEqual(await page.evaluate(() => window.startupTestWrites), [], 'opening app/settings does not rewrite an absent or invalid preference')
    assert.deepEqual(errors, [])
    await page.close()
  }
  report.push('missing and seven invalid values: first render and settings default to all-songs with sidebar selected; no implicit storage writes')

  const { page, errors } = await open()
  let control = await settings(page)
  assert.equal(await choices(page).getAttribute('aria-describedby'), 'startup-page-description')
  assert.equal(await page.locator('#startup-page-description').innerText(), '下次打开应用时生效。')
  assert.deepEqual(
    (await choices(page).getByRole('button').allInnerTexts()).map(text => text.trim()),
    ['所有歌曲', '播放列表', '媒体库', '播放界面'],
  )
  await choose(page,'播放列表')
  assert.equal(await stored(page), 'playlists')
  await assertView(page, 'all-songs')
  await closeSettingsPage(page)
  control = await settings(page)
  assert.equal((await control.innerText()).trim(), '播放列表', 'closing/reopening settings retains selection')
  await closeSettingsPage(page)
  await page.reload()
  await assertView(page, 'playlists')
  assert.equal(await page.evaluate(() => window.startupTestFirstView), 'playlists', 'saved playlists choice is honored on first render')
  control = await settings(page)
  assert.equal((await control.innerText()).trim(), '播放列表')

  await choose(page, '媒体库')
  assert.equal(await stored(page), 'media-library')
  await assertView(page, 'playlists')
  await closeSettingsPage(page)
  await page.reload()
  await assertView(page, 'media-library')
  assert.equal(await page.evaluate(() => window.startupTestFirstView), 'media-library', 'saved library choice is honored on first render')
  control = await settings(page)
  assert.equal((await control.innerText()).trim(), '媒体库')

  await choose(page, '播放界面')
  assert.equal(await stored(page), 'player')
  await assertView(page, 'media-library')
  await closeSettingsPage(page)
  await page.reload()
  await assertView(page, 'player')
  assert.equal(await page.evaluate(() => window.startupTestFirstView), 'player', 'saved player choice is honored on first render')
  control = await settings(page)
  assert.equal((await control.innerText()).trim(), '播放界面')

  // Verify the labeled control supports keyboard selection as well as clicks.
  await choices(page).getByRole('button').first().focus()
  await page.keyboard.press('Enter')
  assert.equal(await stored(page), 'all-songs')
  await assertView(page, 'player')
  await closeSettingsPage(page)
  await page.reload()
  await assertView(page, 'all-songs')
  assert.equal(await page.evaluate(() => window.startupTestFirstView), 'all-songs')
  assert.deepEqual(errors, [])
  await page.close()
  report.push('all four choices persist across reload; changing preference preserves the current page; option order, settings reopen, and keyboard access pass')

  const navigation = await open('all-songs')
  await assertView(navigation.page, 'all-songs')
  await navigation.page.emulateMedia({ reducedMotion: 'no-preference' })
  const songMore = navigation.page.getByRole('button', { name: '更多列表操作', exact: true })
  const songMenu = navigation.page.getByRole('dialog', { name: '所有歌曲', exact: true })
  await navigation.page.waitForFunction(() => parseFloat(getComputedStyle(document.body).getPropertyValue('--app-motion-duration-scale')) > 0)
  await navigation.page.evaluate(() => {
    window.menuTransitions = []
    document.addEventListener('transitionrun', event => {
      if (event.target.matches('.library-root-menu[data-from-heading]') && event.propertyName === 'transform') {
        window.menuTransitions.push(event.target.hasAttribute('data-ending-style') ? 'close' : 'open')
      }
    })
  })
  await songMore.click()
  await songMenu.waitFor()
  await navigation.page.waitForFunction(() => window.menuTransitions.includes('open'))
  await songMenu.evaluate(node => Promise.all(node.getAnimations().map(animation => animation.finished)))
  await navigation.page.keyboard.press('Escape')
  await songMenu.waitFor({ state: 'detached' })
  assert.deepEqual(await navigation.page.evaluate(() => window.menuTransitions), ['open', 'close'])
  assert(await songMore.evaluate(button => document.activeElement === button))
  assert.equal(await navigation.page.locator('[data-menu-heading]').count(), 0)
  await navigation.page.emulateMedia({ reducedMotion: 'reduce' })
  await navigation.page.locator('.search-return-page .playlist-library-category[data-category-id="playlists"]').click()
  await assertView(navigation.page, 'playlists')
  await navigation.page.getByRole('button', { name: '返回媒体库', exact: true }).click()
  await assertView(navigation.page, 'media-library')
  const more = navigation.page.getByRole('button', { name: '更多媒体库操作' })
  const categories = navigation.page.locator('.media-library-category')
  const press = key => navigation.page.keyboard.press(key)
  const focused = locator => locator.evaluate(node => document.activeElement === node)
  assert(await focused(navigation.page.locator('.media-library-category[data-category-id="playlists"]')))
  await press('Home')
  assert(await focused(categories.first()))
  await press('ArrowRight')
  await press('ArrowDown')
  assert(await focused(categories.nth(3)))
  await press('End')
  assert(await focused(categories.last()))
  assert(await categories.last().evaluate(node => node.getBoundingClientRect().bottom <= document.querySelector('.playlist-playback-dock').getBoundingClientRect().top))
  await press('Home')
  await press('Enter')
  await assertView(navigation.page, 'all-songs')
  assert(await focused(navigation.page.getByRole('button', { name: '返回媒体库', exact: true })))
  await press('Space')
  await assertView(navigation.page, 'media-library')
  assert(await focused(categories.first()))
  await press('ArrowUp')
  assert(await focused(more))
  await press('Enter')
  const menu = navigation.page.getByRole('dialog', { name: '媒体库', exact: true })
  assert.equal(await menu.evaluate(node => getComputedStyle(node).transitionDuration), '0s')
  assert.deepEqual(await menu.getByRole('button').allTextContents(), ['选择文件夹', '重新扫描', '列表选项'])
  const rows = menu.locator('.folder-root-menu-actions .folder-root-menu-action')
  assert.equal(await menu.locator('img').count(), 3)
  assert.deepEqual(await rows.evaluateAll(buttons => buttons.map(button => {
    const style = getComputedStyle(button)
    const icon = button.querySelector('img')
    return [style.fontWeight, style.gap, icon?.width, icon?.height]
  })), Array(3).fill(['500', '18px', 48, 48]))
  assert.ok(await menu.getByRole('button', { name: '重新扫描' }).isDisabled())
  await press('ArrowDown')
  assert(await focused(menu.getByRole('button', { name: '列表选项' })))
  await press('Enter')
  const editor = navigation.page.getByRole('dialog', { name: '列表选项：媒体库' })
  await editor.getByRole('radio', { name: '网格', exact: true }).click()
  await editor.getByRole('button', { name: '关闭' }).click()
  await navigation.page.locator('.media-library-grid[data-layout="网格"]').waitFor()
  await navigation.page.waitForFunction(() => document.activeElement.matches('.media-library-more'))
  await press('ArrowDown')
  await press('ArrowDown')
  assert(await focused(categories.nth(5)))
  await navigation.page.setViewportSize({ width: 480, height: 900 })
  await press('Home')
  await press('ArrowDown')
  assert(await focused(categories.nth(1)))
  await press('PageDown')
  assert(!await focused(categories.nth(1)))
  await press('PageUp')
  assert(await focused(categories.nth(1)))
  await navigation.page.setViewportSize({ width: 1440, height: 1000 })
  await more.click()
  await menu.getByRole('button', { name: '选择文件夹' }).click()
  await navigation.page.getByRole('dialog', { name: '文件夹选择' }).waitFor()
  await navigation.page.keyboard.press('Escape')
  await navigation.page.locator('.playlist-playback-track-button').first().click()
  await assertView(navigation.page, 'player')
  // This header control collapses the player, so it restores the overview
  // visited above. The dock's explicit active-list shortcut is tested separately
  // in playerReturnNavigation.browser.test.mjs with a real active queue.
  await navigation.page.getByRole('button', { name: '播放列表', exact: true }).first().click()
  await assertView(navigation.page, 'media-library')
  assert.equal(await stored(navigation.page), 'all-songs')
  assert.deepEqual(await navigation.page.evaluate(() => window.startupTestWrites), [], 'ordinary navigation does not save startup preference')
  await press('Escape')
  await assertView(navigation.page, 'player')
  await navigation.page.reload()
  await assertView(navigation.page, 'all-songs')
  assert.deepEqual(navigation.errors, [])
  await navigation.page.close()
  report.push('all-songs → playlists → overview → player → overview does not overwrite startup preference')

  const blockedRead = await open('player', true)
  await assertView(blockedRead.page, 'all-songs')
  assert.equal((await (await settings(blockedRead.page)).innerText()).trim(), '所有歌曲')
  assert.deepEqual(blockedRead.errors, [])
  await blockedRead.page.close()
  report.push('SecurityError reading the startup preference safely falls back to all-songs')

  const blockedWrite = await open('player')
  await settings(blockedWrite.page)
  await blockedWrite.page.evaluate(() => { window.startupTestWriteFailure = true })
  await choose(blockedWrite.page, '媒体库')
  assert.equal(await stored(blockedWrite.page), 'player', 'failed storage write leaves the previous durable preference')
  await assertView(blockedWrite.page, 'player')
  await closeSettingsPage(blockedWrite.page)
  assert.equal((await (await settings(blockedWrite.page)).innerText()).trim(), '媒体库', 'write failure does not interrupt the in-session selection')
  await blockedWrite.page.reload()
  await assertView(blockedWrite.page, 'player')
  assert.deepEqual(blockedWrite.errors, [])
  await blockedWrite.page.close()
  report.push('QuotaExceededError does not crash settings; durable preference remains unchanged and reload honors it')
  console.log(JSON.stringify({ passed: true, report }, null, 2))
} finally {
  await browser.close()
}
