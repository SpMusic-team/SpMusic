import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.SPMUSIC_PLAYWRIGHT || 'playwright')
const origin = process.env.SPMUSIC_TEST_ORIGIN || 'http://127.0.0.1:5173'
const entry = await (await fetch(origin + '/src/main.tsx')).text()
const react = entry.match(/"(\/node_modules\/\.vite\/deps\/react\.js[^"]*)"/)[1]
const dom = entry.match(/"(\/node_modules\/\.vite\/deps\/react-dom_client\.js[^"]*)"/)[1]
const browser = await chromium.launch({headless:true, channel:'msedge'})
try {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  const html = (await (await fetch(origin)).text()).replace('/src/main.tsx','/fixture.js')
  await page.route('**/online-test', route => route.fulfill({contentType:'text/html',body:html}))
  await page.route('**/fixture.js*', route => route.fulfill({contentType:'text/javascript',body:`
    import React from '${react}'
    import ReactDOM from '${dom}'
    import { AppearanceProvider } from '/src/features/appearance/components/AppearanceProvider.tsx'
    import { LyricsPanel } from '/src/features/player/components/LyricsPanel.tsx'
    import { useOnlinePlayback, useAutomaticArt } from '/src/features/player/hooks/useOnlinePlayback.ts'
    import { saveNetworkValues } from '/src/features/player/services/networkSettings.ts'
    window.requests=[]
    window.__TAURI_INTERNALS__={
      convertFileSrc: path => 'asset:'+path,
      invoke:async(command,input)=>{
        window.requests.push({command,input})
        if(command==='scrobble_account') return {name:'Listener',pending:false}
        if(command==='online_artwork') return 'cached.jpg'
      }
    }
    window.isTauri=true
    const metadata={artist:'Test Artist',title:'Test Title',album:'Test Album'}
    const track={id:'x',sourcePath:'D:/private/file.wav',...metadata,lyrics:[],durationSeconds:60}
    const manual=new Map()
    window.configure=saveNetworkValues
    function Fixture(){
      const ref=useOnlinePlayback()
      const art=useAutomaticArt(track,true,manual)
      React.useEffect(()=>{
        window.sample=(positionMs,generation=1)=>ref.current({currentTrackId:'x',phase:'playing',generation,positionMs,durationMs:60000},{...track,metadata},false)
      },[ref])
      return React.createElement(AppearanceProvider,null,
        React.createElement('output',null,art.get('id:x')),
        React.createElement(LyricsPanel,{track,positionSeconds:0,interaction:'following',lyricLayoutKey:'fixture',tightThresholdSeconds:5,onLineSelect:()=>{}}))
    }
    ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(Fixture))
  `}))
  await page.goto(origin + '/online-test')
  const search=page.getByRole('button',{name:'搜索歌词'})
  await search.waitFor()
  assert.ok(await search.isDisabled())
  await page.evaluate(()=>window.configure({
    '歌词/未找到歌词时':'自定义搜索网址','歌词/自定义网址':'https://example.org/?q=%TITLE%',
    '专辑封面/下载专辑封面':true,'网络与串流/播放记录同步':'Libre.fm',
  }))
  await search.click()
  await page.waitForFunction(()=>document.querySelector('output')?.textContent==='asset:cached.jpg',null,{timeout:6500})
  const requests=await page.evaluate(()=>{
    const now=Date.now
    try {
      let ms=100000
      Date.now=()=>ms
      for (let i=0;i<=40;i++) {window.sample(i*1000);ms+=1000}
    } finally {Date.now=now}
    return window.requests
  })
  assert.equal(requests.filter(r=>r.command==='scrobble_submit').length,1)
  assert.deepEqual(requests.find(r=>r.command==='scrobble_submit').input.listen,{artist:'Test Artist',album:'Test Album',title:'Test Title',duration:60,timestamp:100})
  assert.equal(requests.find(r=>r.command==='online_artwork').input.onlyUnmetered,true)
  assert.equal(requests.find(r=>r.command==='online_search_lyrics').input.template,'https://example.org/?q=%TITLE%')
  assert.ok(!JSON.stringify(requests).includes('private'))
  await page.evaluate(()=>window.configure({}))
  await page.waitForFunction(()=>document.querySelector('output')?.textContent==='')
  assert.ok(await search.isDisabled())
  assert.deepEqual(errors,[])
} finally {await browser.close()}
