import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const { chromium } = createRequire(import.meta.url)(process.env.SPMUSIC_PLAYWRIGHT || 'playwright')
const origin = process.env.SPMUSIC_TEST_ORIGIN || 'http://127.0.0.1:5173'
const browser = await chromium.launch({ headless: true, channel: 'msedge' })
try {
  const page = await browser.newPage({ viewport: { width: 640, height: 1200 }, reducedMotion: 'reduce' })
  page.setDefaultTimeout(12000)
  await page.addInitScript(() => {
    localStorage.setItem('spmusic.player.startup-page.v1', 'all-songs')
    if (localStorage.getItem('spmusic.track-ratings.v1') === null) {
      localStorage.setItem('spmusic.track-ratings.v1', '{"version":1,"entries":[]}')
    }
    window.snapshots = []
    window.actions = []
    window.rehearsalInvoke = async (command, args) => {
      if (command === 'library_identity_restore') {
        if (!args?.ticket) return {ticket:'restore-test'}
        const storage = JSON.parse(sessionStorage.getItem('snapshot'))
        storage['spmusic.bookmarks.v1'] = JSON.stringify({version:1,entries:[{
          sourcePath:'D:/a.flac',id:'bookmark',sort:0,positionMs:3000,createdAt:10,
        }]})
        return {storage,registries:0,history:false}
      }
      if (command === 'library_identity_ack') {
        window.ack = [args.batch, JSON.parse(localStorage.getItem('spmusic.track-ratings.v1')).entries[0].trackId]
        return
      }
      if (command === 'library_identity_sync' && window.move) {
        const songId = 'song-' + 'a'.repeat(32)
        return {batch:'retry',changes:[{from:'D:/a.flac',to:'F:/b.flac',oldId:'legacy',newId:'moved',songId}],
          blocked:[],conflicts:[],unavailable:0,hashed:1,rows:[['F:/b.flac',songId,'moved']],settings:{roots:[],revision:2}}
      }
      if (command === 'library_audio_profiles') return [0,1].map(()=>({seconds:60,levels:Array.from({length:150},(_,i)=>-100-10*(i%5))}))
      if (command === 'library_identity_sync') return {batch:null,changes:[],duplicates:window.families ?? [],singles:[
        ['c',8000,['D:/other.wav','song-c','wav']],['d',2000,['D:/other.mp3','song-d','mp3']],
      ],blocked:[],conflicts:[],unavailable:0,hashed:1,rows:[],settings:{roots:[],revision:1}}
      if (command === 'library_identity_control') {
        window.actions.push(args.action)
        if (args.action === 'activate' && args.ticket !== 'prepare-test') throw new Error('missing ticket')
        return args.action === 'rollback' ? { enabled:false, rows:[] } :
          { enabled:true, rows:[['D:/a.flac','song-' + 'a'.repeat(32),'legacy']] }
      }
      if (command !== 'library_identity_rehearse') throw new Error(command)
      window.snapshots.push(args.storage)
      return { ticket: 'prepare-test', folder: 'SpMusic-test', matchedRatings: 0, unresolvedRatings: 1,
        unavailableRoots: 0, playCount: 128, historyRounds: 2 }
    }
  })
  await page.route('**/src/features/player/services/libraryIdentity.ts*', async route => {
    const response = await route.fetch()
    const body = (await response.text()).replace(/import \{ invoke, isTauri \} from [^;]+;/,
      'const invoke=window.rehearsalInvoke, isTauri=()=>!!sessionStorage.getItem("spmusic.restore-ticket");')
    await route.fulfill({ response, body: body + '\nwindow.syncTestPositions = syncPositions;\n' })
  })
  await page.route('**/src/features/player/services/duplicateLibrary.ts*', async route => {
    const response = await route.fetch()
    await route.fulfill({response,body:(await response.text()).replace(/import \{ invoke \} from [^;]+;/,'const invoke=window.rehearsalInvoke;')})
  })
  await page.route('**/src/features/player/components/SettingsAppearancePreview.tsx*', async route => {
    const response = await route.fetch()
    const body = (await response.text()).replace(/import \{ invoke \} from [^;]+;/, 'const invoke=window.rehearsalInvoke;')
    await route.fulfill({ response, body })
  })
  await page.goto(origin, { timeout: 30000 })
  await page.locator('.window-settings-trigger').click()
  const pane = page.locator('.settings-pane[data-active=true]')
  await pane.getByText('媒体库', { exact:true }).click()
  const entry = pane.getByText('备份并演练歌曲迁移', { exact:true })
  await entry.click()
  await page.getByRole('button', { name:'取消', exact:true }).click()
  assert.equal(await page.evaluate(() => window.snapshots.length), 0)
  await entry.click()
  await page.getByRole('button', { name:'选择备份目录' }).click()
  await page.getByText(/待确认 1 条.*累计播放 128 次/).first().waitFor()
  const snapshots = await page.evaluate(() => window.snapshots)
  assert.equal(snapshots.length, 1)
  assert.equal(snapshots[0]['spmusic.track-ratings.v1'], '{"version":1,"entries":[]}')
  assert.equal(Object.keys(snapshots[0]).length, 12)
  await pane.getByText('歌曲身份管理', { exact:true }).click()
  const action = async (title, button) => {
    await pane.getByRole('button', { name:title, exact:true }).click()
    await page.getByRole('dialog').getByRole('button', { name:button, exact:true }).click()
  }
  await action('启用永久歌曲 ID', '备份并启用')
  await pane.getByText('已启用 · 1 条本地路径').waitFor()
  const saved = await page.evaluate(async () => {
    const ratings = await import('/src/features/player/model/trackRatingStorage.ts')
    ratings.writeTrackRatings({legacy:5,orphan:3})
    return JSON.parse(localStorage.getItem('spmusic.track-ratings.v1')).entries
  })
  assert.equal(saved[0].songId, 'song-' + 'a'.repeat(32))
  assert.equal(saved[1].songId, undefined)
  await page.evaluate(async () => {
    window.families = [{ digest:'d'.repeat(64), bytes:2097152, members:[
      ['D:/a.flac','song-'+'a'.repeat(32),'legacy'],['E:/b.flac','song-'+'b'.repeat(32),'orphan'],
    ] }]
    localStorage.setItem('spmusic.most-played.v1',JSON.stringify({version:1,entries:[
      {sourcePath:'D:/a.flac',playCount:128,lastPlayedAt:10},{sourcePath:'E:/b.flac',playCount:36,lastPlayedAt:20},
    ]}))
    await window.syncTestPositions()
  })
  const panel = pane.getByRole('region',{name:'重复音乐'})
  await page.mouse.move(10,10)
  await panel.getByText(/评分冲突/).click()
  await panel.getByText(/合计播放 164 次/).waitFor()
  await panel.getByRole('button',{name:'按 5 星合并'}).click()
  await panel.locator('summary').filter({hasText:'已合并'}).waitFor()
  await panel.getByRole('button',{name:'拆分并保留独立'}).press('Enter')
  await page.evaluate(async () => {
    await window.syncTestPositions()
    localStorage.removeItem('spmusic.most-played.v1')
  })
  await panel.locator('summary').filter({hasText:'已分开'}).waitFor()
  await panel.getByText('查找跨格式相似版本').click()
  await panel.getByText(/相似版本 · 待确认/).click()
  const similar = panel.locator('details').filter({hasText:'相似版本'})
  await similar.getByRole('button',{name:'合并显示'}).click()
  await page.evaluate(()=>window.syncTestPositions())
  await similar.getByText(/相似版本 · 已合并/).waitFor()
  await similar.getByText('拆分并保留独立').click()
  await similar.getByText(/相似版本 · 已分开/).waitFor()
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('spmusic.track-ratings.v1')).entries), saved)
  await action('回滚到路径识别', '回滚')
  await pane.getByText('当前使用路径识别').waitFor()
  assert.deepEqual(await page.evaluate(async () => (await import('/src/features/player/model/trackRatingStorage.ts')).readTrackRatings()), { legacy:5,orphan:3 })
  await action('恢复歌曲身份库', '恢复并启用')
  await pane.getByText('已启用 · 1 条本地路径').waitFor()
  assert.deepEqual(await page.evaluate(() => window.actions), ['activate','rollback','recover'])
  await page.evaluate(() => {
    sessionStorage.setItem('snapshot', JSON.stringify(window.snapshots[0]))
    localStorage.removeItem('spmusic.bookmarks.v1')
  })
  const refreshed = page.waitForEvent('domcontentloaded', {timeout:30000})
  await pane.getByRole('button', {name:'从备份补回缺失数据'}).click()
  await page.getByRole('dialog').getByRole('button', {name:'选择备份并恢复'}).click()
  await refreshed
  await page.waitForFunction(() => localStorage.getItem('spmusic.bookmarks.v1')?.includes('bookmark'))
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('spmusic.track-ratings.v1')).entries), saved)
  assert.equal(await page.evaluate(() => sessionStorage.getItem('spmusic.restore-ticket')), null)
  const relocated = await page.evaluate(async () => {
    window.move = true
    await window.syncTestPositions()
    await window.syncTestPositions()
    return {
      ack: window.ack,
      ratings: (await import('/src/features/player/model/trackRatingStorage.ts')).readTrackRatings(),
      bookmark: JSON.parse(localStorage.getItem('spmusic.bookmarks.v1')).entries[0].sourcePath,
    }
  })
  assert.deepEqual(relocated, { ack:['retry','moved'], ratings:{ moved:5, orphan:3 }, bookmark:'F:/b.flac' })
} finally {
  await browser.close()
}
