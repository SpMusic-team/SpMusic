import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { openSettingsPage } from './settingsTestHelpers.mjs'

const { chromium } = createRequire(import.meta.url)(process.env.SPMUSIC_PLAYWRIGHT || 'playwright')
const browser = await chromium.launch({ channel: 'msedge' })
try {
  const page = await browser.newPage({ viewport: { width: 480, height: 860 }, reducedMotion: 'reduce' })
  page.setDefaultTimeout(10000)
  await page.goto(process.env.SPMUSIC_TEST_ORIGIN || 'http://127.0.0.1:5173', { timeout: 60000 })
  const pane = await openSettingsPage(page, '插件')
  await page.evaluate(() => {
    window.isTauri = true
    window.decisions = []
    window.syncActions = []
    let job = null
    const data = { enabled: false, batches: [] }
    const batch = { id: 1, username: 'fixture', first: '2024-02-29', last: '2024-03-01', count: 3 }
    let epoch = 0
    window.__TAURI_INTERNALS__ = { invoke: async (cmd, args) => {
      if (cmd === 'listenbrainz_status') return structuredClone(data)
      if (cmd === 'listenbrainz_sync') {
        if (args.action !== 'status') window.syncActions.push(args.action)
        if (args.action === 'connect') {
          if (args.token !== 'fixture') throw Error('Token 无效')
          job = { username: 'test', paused: false, available: true, attempts: 0, last_ok: null, next_at: 1, notice: '等待首次全量同步' }
        }
        if (args.action === 'pause') job.paused = true
        if (args.action === 'resume') job.paused = false
        if (args.action === 'now') job.notice = '新增 1 次，已有 3 次'
        if (args.action === 'full') job.notice = '等待全量核对'
        if (args.action === 'disconnect') job = null
        return structuredClone(job)
      }
      if (cmd === 'listening_history_status') return { enabled: true, epoch }
      if (cmd === 'listening_history_clear') {
        if (args.epoch !== epoch) throw Error('stale epoch')
        if (args.scope.kind === 'listenbrainz') data.enabled = args.scope.enabled
        if (args.scope.kind === 'undoImport') data.batches = []
        return { enabled: true, epoch: ++epoch }
      }
      if (cmd === 'listenbrainz_preview') return { ...batch, added: 3, existing: 0, local: 2, collisions: 1, invalid: 0 }
      if (cmd === 'listenbrainz_finish') {
        window.decisions.push(args.confirm)
        if (args.confirm) data.batches = [batch]
        return args.confirm ? 3 : 0
      }
    } }
  })
  const button = name => pane.getByRole('button', { name, exact: true })
  await button('ListenBrainz').click()
  const toggle = pane.getByRole('switch', { name: '启用 ListenBrainz' })
  await toggle.click()
  assert.deepEqual(await page.evaluate(() => window.syncActions), [])
  await pane.getByText('在线自动同步', {exact:true}).click()
  await pane.getByLabel('ListenBrainz 用户 Token').fill('fixture')
  await button('连接并全量同步').click()
  await pane.getByText('等待首次全量同步').waitFor()
  await button('暂停同步').click()
  await button('恢复同步').click()
  await button('立即同步').click()
  await pane.getByText('新增 1 次，已有 3 次').waitFor()
  await button('重新全量同步').click()
  await button('确认全量同步').click()
  await pane.getByText('等待全量核对').waitFor()
  await button('断开账户').click()
  await button('确认断开').click()
  await pane.getByText('在线自动同步', {exact:true}).waitFor()
  assert.deepEqual(await page.evaluate(() => window.syncActions), ['connect','pause','resume','now','full','disconnect'])
  const choose = () => pane.getByText('选择历史导出包').click()
  await choose()
  await pane.getByText(/本机重合 2 次/).waitFor()
  await button('取消').click()
  await choose()
  await button('确认导入').click()
  await pane.getByText(/已新增 3 次/).waitFor()
  assert.deepEqual(await page.evaluate(() => window.decisions), [false, true])
  await toggle.click()
  await pane.getByText('选择历史导出包').waitFor({state:'hidden'})
  await button('撤销').click()
  await button('确认撤销').click()
  await pane.getByText(/已撤销该批次/).waitFor()
  assert.equal(await button('撤销').count(), 0)
} finally {
  await browser.close()
}
