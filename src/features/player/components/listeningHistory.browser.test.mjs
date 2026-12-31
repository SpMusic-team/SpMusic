import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const { chromium } = createRequire(import.meta.url)(process.env.SPMUSIC_PLAYWRIGHT || 'playwright')
const origin = process.env.SPMUSIC_TEST_ORIGIN || 'http://127.0.0.1:5173'
const main = await (await fetch(origin + '/src/main.tsx')).text()
// Match Vite's HMR timestamp so the dialog and test share one recorder.
const component = await (await fetch(origin + '/src/features/player/components/ListeningHistory.tsx')).text()
const service = component.match(/"\/src\/features\/player\/services\/listeningHistory\.ts[^"]*"/)[0]
const dep = name => main.match(new RegExp('"/node_modules/\\.vite/deps/' + name + '[^"]+"'))[0]
const fixture = `
import React from ${dep('react.js')}
import ReactDOM from ${dep('react-dom_client.js')}
import {ListeningHistory} from '/src/features/player/components/ListeningHistory.tsx'
import {listeningHistory, addInterval} from ${service}
import '/src/index.css'
window.recorder=listeningHistory
window.split=addInterval
let enabled=false, epoch=0
window.saved=new Map()
window.__TAURI_INTERNALS__={invoke:async(cmd,input)=>{
  if(cmd==='listening_history_status')return {enabled,epoch}
  if(cmd==='listening_history_query'){
    const entries=[...saved.values()].map((r,id)=>({...r,id,qualified:!!r.qualifiedAt,ms:r.parts.reduce((s,p)=>s+p.ms,0),start:r.parts[0].start,offset:r.parts[0].offset}))
    return {epoch,entries,qualified:entries.filter(e=>e.qualified).length,ms:entries.reduce((s,p)=>s+p.ms,0)}
  }
  if(input.epoch!==epoch)throw Error('stale')
  if(cmd==='listening_history_commit'){
    if(window.failWrite)throw Error('write failed')
    if(!enabled)throw Error('disabled')
    for(const r of input.items)saved.set(r.key,structuredClone(r))
    return
  }
  if(cmd==='listening_history_set_enabled')enabled=input.enabled
  else if(cmd==='listening_history_clear'){window.scope=input.scope;saved.clear()}
  else throw Error(cmd)
  return {enabled,epoch:++epoch}
}}
ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(ListeningHistory))
`
const browser = await chromium.launch({ channel: 'msedge', headless: true })
try {
  const page = await browser.newPage({ timezoneId: 'Asia/Shanghai' })
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  page.setDefaultTimeout(15000)
  const html = (await (await fetch(origin)).text()).replace(/src="\/src\/[^"]+"/, 'src="/__history.js"')
  await page.route('**/__history.js', route => route.fulfill({ contentType: 'text/javascript', body: fixture }))
  await page.route('**/__history', route => route.fulfill({ contentType: 'text/html', body: html }))
  await page.goto(origin + '/__history')
  const click = name => page.getByRole('button', { name }).click()
  await click('播放历史')
  const toggle = page.getByRole('switch')
  await toggle.click()
  await page.getByText('已开启').waitFor()
  const saved = await page.evaluate(async () => {
    const track = { sourcePath: 'D:/sample.wav', metadata: { title: '试听样本' } }
    const observe = (round, ms, qualified=false, song=track) =>
      window.recorder.observe(round, song, ms, qualified, 50, true, Date.parse('2027-01-01T00:00:00.200+08:00'))
    observe(1,500,true)
    observe(2,500,false,{ ...track, sourceKind: 'stream' })
    await window.recorder.flush()
    return [...window.saved.values()]
  })
  assert.equal(saved.length,1)
  assert.deepEqual(saved[0].parts.map(p=>[p.day,p.hour,p.ms]),[['2026-12-31',23,300],['2027-01-01',0,200]])
  await click('查询')
  await page.getByText('试听样本').waitFor()
  await page.locator('input[type=date]').first().fill('2026-12-31')
  await page.locator('input[type=date]').last().fill('2027-01-01')
  await click('清除所选日期')
  await click('取消')
  assert.equal(await page.evaluate(()=>window.saved.size),1)
  await click('清除所选日期')
  await click('确认清除')
  await page.getByText('此范围内没有逐次播放记录').waitFor()
  assert.deepEqual(await page.evaluate(()=>window.scope),{kind:'range',from:'2026-12-31',to:'2027-01-01'})
  await toggle.click()
  await page.getByText('已关闭').waitFor()
  const recovery = await page.evaluate(async () => {
    const track = { sourcePath: 'D:/sample.wav', metadata: { title: '失败重试' } }
    await recorder.change(true)
    window.failWrite = true
    recorder.observe(3, track, 500, true, 50, true)
    const failed = await recorder.flush().then(() => false, () => true)
    window.failWrite = false
    await recorder.flush()
    const count = window.saved.size
    window.failWrite = true
    recorder.observe(4, track, 500, true, 50, true)
    await recorder.change({ kind: 'all' })
    window.failWrite = false
    recorder.observe(4, track, 500, false, 50, true)
    await recorder.flush()
    return [failed, count, window.saved.size]
  })
  assert.deepEqual(recovery, [true, 1, 0])
  assert.deepEqual(errors,[])
} finally { await browser.close() }
