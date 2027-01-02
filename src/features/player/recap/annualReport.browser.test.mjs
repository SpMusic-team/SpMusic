import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const { chromium } = createRequire(import.meta.url)(process.env.SPMUSIC_PLAYWRIGHT || 'playwright')
const origin=process.env.SPMUSIC_TEST_ORIGIN || 'http://127.0.0.1:5173'
const main=await (await fetch(origin+'/src/main.tsx')).text()
const dep=name=>main.match(new RegExp('"/node_modules/\\.vite/deps/'+name+'[^"]+"'))[0]
const browser=await chromium.launch({channel:'msedge',headless:true})
try{
  const page=await browser.newPage({viewport:{width:1120,height:720}})
  const errors=[]
  const requests=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.on('request',req=>requests.push(req.url()))
  page.setDefaultTimeout(6000)
  const fixture=`
    import React from ${dep('react.js')}
    import ReactDOM from ${dep('react-dom_client.js')}
    import {ListeningHistory} from '/src/features/player/components/ListeningHistory.tsx'
    import '/src/index.css'
    window.calls=[]
    window.isTauri=true
    const now=new Date().getFullYear()
    window.__TAURI_INTERNALS__={invoke:async(cmd,input)=>{
      calls.push(cmd)
      if(cmd==='listening_history_status')return {enabled:false,epoch:7}
      if(cmd==='listening_recap_release'||cmd==='listening_recap_cancel')return
      if(cmd==='listening_recap_day'){
        const {date,after,epoch,revision}=input.filter
        if(epoch!==7||revision!==(after?10:null))throw Error('revision')
        return {revision:10,entries:[{date,path:'path'+!!after,title:after?'第二页歌曲':'当天歌曲',count:4}],next:after?null:{count:4,track:1}}
      }
      if(cmd==='listening_recap_summary'){
        if(window.hold)await new Promise(resolve=>window.done=resolve)
        const year=input.toYear
        const date=year+'-01-01'
        const full=year===now,short=year===now-1,external=year===now-3
        const totals={ms:full?7200000:short?12500:0,qualified:full?120:external?8:0}
        const board={total:full?112:external?1:0,entries:full||external?[{key:external?'listenbrainz:1':'offline.wav',name:external?'导入单曲':'本地曲目',count:8,days:3,firstDay:date}]:[],tiedAtCutoff:0}
        const arr=n=>Array(n).fill(0)
        return {epoch:7,years:[{year,revision:9,imported:external?8:0,totals,calendar:{[date]:totals},activeDays:full?3:0,
          months:[totals,...arr(11).map(()=>({ms:0,qualified:0}))],hours:[totals.ms,...arr(23)],windows:[totals.ms,...arr(11)],
          peakStarts:[0],seasons:arr(4).map((_,i)=>({songs:board,artists:board,totals:i===0?totals:{ms:0,qualified:0}})),
          genres:[],songs:board,albums:board,artists:board,repeat:null,longestRecordedStreak:null}]}
      }
      return null
    }}
    ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(ListeningHistory))
  `
  const html=(await (await fetch(origin)).text()).replace(/src="\/src\/[^"]+"/,'src="/__annual.js"')
  await page.route('**/__annual.js',route=>route.fulfill({contentType:'text/javascript',body:fixture}))
  await page.route('**/__annual',route=>route.fulfill({contentType:'text/html',body:html}))
  await page.goto(origin+'/__annual')
  const click=name=>page.getByRole('button',{name,exact:true}).click()
  const open=()=>page.getByText('年度听歌报告',{exact:true}).click()
  const year=await page.evaluate(()=>new Date().getFullYear())
  const changeYear=async n=>{
    await click('更换年份')
    await page.getByLabel('报告年份').fill(String(n))
    await click('查看报告')
  }
  await page.getByText('年度听歌报告',{exact:true}).waitFor()
  assert.ok(!requests.some(s=>s.includes('/recap/')))
  await open()
  const modal=page.locator('.listening-report-window')
  await page.waitForFunction(()=>{
    const dialog=document.querySelector('.listening-report-window')
    return dialog?.getAnimations().some(a=>a.playbackRate>0)&&getComputedStyle(dialog).clipPath.startsWith('inset')
  })
  assert.ok(await page.locator('.rr-bubbles').evaluate(el=>el.getAnimations({subtree:true}).length>0))
  assert.equal(await page.locator('.rr-bubbles i:not(:empty)').count(),0)
  assert.equal(await page.evaluate(()=>window.calls.includes('listening_recap_summary')),false)
  await click('查看报告')
  await page.locator('.rr-front').waitFor()
  assert.equal(await page.locator('.rr-bubbles').count(),0)
  await click('展开报告')
  await page.getByText('112',{exact:true}).waitFor()
  assert.equal(await page.locator('.rr-bubbles').count(),0)
  assert.equal(await page.locator('.rr-player').count(),0)
  await click('前往听歌日历')
  await page.locator('.rr-calendar button').first().click()
  await page.getByText('当天歌曲').waitFor()
  await click('加载更多')
  await page.getByText('第二页歌曲').waitFor()
  await click('关闭面板')
  await changeYear(year-1)
  await page.locator('.rr-year').getByText(String(year-1)).or(page.locator('.rr-year').filter({hasText:String(year-1)})).first().waitFor()
  assert.equal(await page.locator('.rr-progress button').count(),3)
  await click('展开报告')
  await page.locator('.rr-amount').filter({hasText:'12 秒'}).waitFor()
  await changeYear(year-3)
  await click('展开报告')
  await page.getByText(/次来自 ListenBrainz，时长未知/).waitFor()
  await click('前往听歌日历')
  await page.locator('.rr-calendar button[data-level="3"]').first().click()
  await page.getByText('当天歌曲').waitFor()
  await click('关闭面板')
  await click('前往年度单曲')
  await page.locator('.rr-winner h1').getByText('导入单曲').waitFor()
  assert.equal(await page.locator('.rr-winner canvas').count(),0)
  await changeYear(year-2)
  await page.getByText(/还没有可回顾/).waitFor()
  await click('退出报告')
  await page.waitForFunction(()=>document.querySelector('.listening-report-window')?.getAnimations().some(a=>a.playbackRate<0))
  await page.waitForFunction(()=>window.calls.includes('listening_recap_release'))
  await modal.waitFor({state:'detached'})
  assert.ok(await page.evaluate(()=>document.activeElement.innerText.includes('年度听歌报告')))
  await page.evaluate(()=>{window.hold=true})
  await open()
  await click('查看报告')
  await page.waitForFunction(()=>window.done)
  await click('退出报告')
  await page.waitForFunction(()=>window.calls.includes('listening_recap_cancel'))
  await page.evaluate(()=>window.done())
  assert.equal(await page.locator('.rr,.listening-report-window').count(),0)
  await page.emulateMedia({reducedMotion:'reduce'})
  await open()
  assert.equal(await modal.evaluate(el=>el.getAnimations().length),0)
  assert.equal(await page.locator('.rr-bubbles').evaluate(el=>el.getAnimations({subtree:true}).length),0)
  await page.keyboard.press('Escape')
  await modal.waitFor({state:'detached'})
  assert.ok(!requests.some(s=>s.includes('/recap/demo.ts')))
  assert.deepEqual(errors,[])
}finally{await browser.close()}
