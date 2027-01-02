// Vite + existing Playwright; real shell, menus, shared dialogs and IPC parsers.
// Native IO alone is deterministic. No real library files are removed.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

const { chromium } = createRequire(import.meta.url)(process.env.SPMUSIC_PLAYWRIGHT || 'playwright')
const origin = process.env.SPMUSIC_TEST_ORIGIN || 'http://127.0.0.1:5173'
const entry = await (await fetch(origin + '/src/main.tsx')).text()
const realSurface = await (await fetch(origin + '/src/features/player/components/PlayerSurface.tsx')).text()
const realMenu = await (await fetch(origin + '/src/features/player/components/MoreActionsMenu.tsx')).text()
const dependency = name => {
  const match = (entry + realSurface + realMenu).match(new RegExp('"(/node_modules/\\.vite/deps/' + name.replaceAll('.', '\\.') + '[^"\\n]*)"'))
  assert(match, 'resolve ' + name)
  return match[1]
}
const shared = readFileSync(new URL('./allSongs.browser.test.mjs', import.meta.url), 'utf8')
const literal = shared.match(/const fixture = (`[\s\S]*?`)\r?\nconst html/)
assert(literal, 'reuse native transport fixture without running its suite')
let fixture = runInNewContext(literal[1], { dependency })
fixture=fixture.replace('React.createElement(PlayerShell)','React.createElement(IconProbe)')
fixture+=`
import {AddCircle48Regular,CheckmarkCircle48Regular} from '${dependency('@fluentui_react-icons.js')}';
function IconProbe(){return React.createElement(React.Fragment,null,React.createElement(PlayerShell),React.createElement('div',{hidden:true},React.createElement('span',{'data-expected-icon':'plus'},React.createElement(AddCircle48Regular)),React.createElement('span',{'data-expected-icon':'checked'},React.createElement(CheckmarkCircle48Regular))))}
`
fixture = fixture.replace("artist:'Artist '+row.id,album:'Album '+row.id", "artist:new URLSearchParams(location.search).has('unknown')?null:'Artist '+row.id,album:new URLSearchParams(location.search).has('unknown')?null:'Album '+row.id")
fixture = fixture.replace('albumArtist:null,bitDepth:', "albumArtist:null,genre:'Rock',bitDepth:")
const renderMarker = "ReactDOM.createRoot(document.getElementById('root')).render("
fixture = fixture.replace(renderMarker, `
window.persistedPlaylists=['a','b','c'].map(choice=>{window.choice=choice;window.playlistImport=true;return playlist()});
if (window.withPickerArt) {
  window.choice='many'
  const list=playlist()
  list.tracks[0].available=false
  window.persistedPlaylists.push(list)
}
window.choice='a';window.playlistImport=false;window.deletedPaths=[];
window.folderSettings={revision:0,roots:[{path:'/audio/a',selected:true,directoryRules:[]}]};
const nativeInvoke=window.backendInvoke;
window.backendInvoke=async(command,args)=>{
 const input=args?.input;
 if(command==='audio_set_equalizer'){window.calls.push({command,input});return;}
 if(command==='audio_folder_pictures'||command==='audio_track_info')window.calls.push({command,args});
 if(command==='audio_folder_pictures')return [];
 if(command==='audio_track_info')return {version:'1',size:1024,duration:60,rate:44100,bits:16,channels:2,bitrate:320,cover:'JPEG',tags:{title:'A Song',artist:'Artist'}};
 if(command==='audio_share'){
  window.calls.push({command,args});
  if(window.shareError)throw '无法打开 Windows 分享面板';
  return;
 }
 if(command==='library_get_playlists')return structuredClone(window.persistedPlaylists);
 if(command==='library_get_folders')return structuredClone(window.folderSettings);
 if(command==='library_add_playlist_tracks'){
  window.calls.push({command,input});
  const target=window.persistedPlaylists.find(item=>item.sourcePath===input.sourcePath);
  const existing=new Set(target.tracks.map(item=>item.sourcePath));
  const addedPaths=[...new Set(input.trackPaths)].filter(path=>!existing.has(path));
  const alreadyPresentPaths=input.trackPaths.filter(path=>existing.has(path));
  const additions=addedPaths.map(path=>({...byPath.get(path)}));
  const next={...target,tracks:input.position==='start'?[...additions,...target.tracks]:[...target.tracks,...additions]};
  window.persistedPlaylists=window.persistedPlaylists.map(item=>item===target?next:item);
  return {playlist:next,addedPaths,alreadyPresentPaths,failures:[]};
 }
 if(command==='library_delete_tracks'){
  window.calls.push({command,input});
  if(window.deleteError)throw {code:'STORAGE_ERROR',message:'fixture delete rejected',recoverable:true};
  const removedPaths=[...new Set(input.trackPaths)];
  if(input.mode==='files')window.deletedPaths.push(...removedPaths);
  window.persistedPlaylists=window.persistedPlaylists.map(item=>input.mode==='files'||item.sourcePath===input.sourcePath?{...item,tracks:item.tracks.filter(row=>!removedPaths.includes(row.sourcePath)),selectedIndex:0}:item);
  if(input.mode==='files'&&currentTrack&&removedPaths.includes(currentTrack.sourcePath)){
   currentTrack=null;state={...state,phase:'idle',generation:++generation,currentTrackId:null,durationMs:null,positionMs:0};
  }
  return {removedPaths,failures:[],playlists:structuredClone(window.persistedPlaylists),state:input.mode==='files'?{...state}:null,storageError:null};
 }
 return nativeInvoke(command,args);
};
${renderMarker}`)
const service = (await (await fetch(origin + '/src/features/player/services/audioCommands.ts')).text())
  .replace(/import \{ convertFileSrc, invoke \} from [^;]+;/, 'const invoke=(...args)=>window.backendInvoke(...args);const convertFileSrc=path=>path;')
  .replace(/import \{ listen \} from [^;]+;/, 'const listen=async(name,callback)=>{(window.listeners??={})[name]=callback;return ()=>{if(window.listeners[name]===callback)delete window.listeners[name]};};')
assert(service.includes('window.backendInvoke'))
const surface = `import React from '${dependency('react.js')}';import {PlayerSurface as Surface} from '/__more_integration_surface.js';export function PlayerSurface(props){window.viewModel=props.viewModel;return React.createElement(Surface,props)}`
const html = (await (await fetch(origin)).text()).replace(/src="\/src\/[^\"]+"/, 'src="/__more_integration_fixture.js"')
const browser = await chromium.launch({ headless: true, ignoreDefaultArgs:['--hide-scrollbars'], channel: process.env.SPMUSIC_BROWSER_CHANNEL || 'msedge' })
let passed = 0

async function open(width = 1440, unknown = false, touch = false, withPickerArt = false) {
  const page = await browser.newPage({ viewport: { width, height: 1000 }, hasTouch:touch, reducedMotion: touch?'no-preference':'reduce' })
  page.setDefaultTimeout(12000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  if (withPickerArt) await page.addInitScript(() => { window.withPickerArt = true })
  await page.addInitScript(() => localStorage.setItem('spmusic.playlist.layout-level.v1', '4'))
  await page.route('**/src/features/player/services/audioCommands.ts*', route => route.fulfill({ contentType: 'text/javascript', body: service }))
  await page.route('**/src/features/player/components/PlayerSurface.tsx*', route => route.fulfill({ contentType: 'text/javascript', body: surface }))
  await page.route('**/__more_integration_surface.js', route => route.fulfill({ contentType: 'text/javascript', body: realSurface }))
  await page.route('**/__more_integration_fixture.js', route => route.fulfill({ contentType: 'text/javascript', body: fixture }))
  await page.route('**/__more_integration_test*', route => route.fulfill({ contentType: 'text/html', body: html }))
  await page.goto(origin + '/__more_integration_test' + (unknown ? '?unknown=1' : ''))
  await page.waitForFunction(() => window.viewModel?.folderSelection?.committed && !window.viewModel.playlist.library.isPlaylistRestorePending && window.viewModel.playlist.library.items.some(item => item.scope.includes('/audio/a')))
  await page.evaluate(() => window.viewModel.playlist.library.onPlay(window.viewModel.playlist.library.items.find(item => item.scope.includes('/lists/a.m3u8')).scope))
  await page.waitForFunction(() => window.viewModel.playback.track?.id === 'a-0' && !window.viewModel.playback.isSelectionPending && !window.viewModel.playback.detailsPending)
  await page.evaluate(() => window.viewModel.playlist.onOpenChange(false))
  return { page, errors }
}
async function begin(page, label) {
  const menu = page.locator('.more-actions-menu')
  if (!await menu.isVisible()) await page.locator('.track-card-plane[data-track-card-phase="active"] .more-button').click()
  await menu.waitFor()
  await menu.getByRole('button', { name: label, exact: true }).click()
  if (!['删除','播放列表'].includes(label)) await menu.waitFor({ state: 'hidden' })
}
const calls = (page, command) => page.evaluate(command => window.calls.filter(call => call.command === command), command)
const target = (page, name) => page.locator('.playlist-add-row').filter({ hasText: name })
async function assertEntryIcon(page,checked) {
  const entry=page.locator('.more-actions-menu .more-action').filter({hasText:'播放列表'})
  await page.waitForFunction(checked=>{
    const entry=[...document.querySelectorAll('.more-actions-menu .more-action')].find(button=>button.getAttribute('aria-label')==='播放列表')
    const reference=document.querySelector('[data-expected-icon="'+(checked?'checked':'plus')+'"] path')
    return entry?.dataset.containsTrack===String(checked)&&entry.querySelector('svg path')?.getAttribute('d')===reference?.getAttribute('d')
  },checked)
  assert.equal(await entry.getAttribute('data-contains-track'),String(checked))
  assert.equal(await entry.locator('svg').getAttribute('viewBox'),'0 0 48 48')
}
async function check(name, run, width, unknown = false, touch = false, withPickerArt = false) {
  if (process.env.SPMUSIC_MORE_FILTER && !name.includes(process.env.SPMUSIC_MORE_FILTER)) return
  const context = await open(width, unknown, touch, withPickerArt)
  try { await run(context.page); assert.deepEqual(context.errors, []); passed++; console.log('PASS', name) }
  finally { await context.page.close() }
}

try {
  await check('equalizer keyboard navigation and focus return',async page=>{
    await page.evaluate(()=>window.viewModel.playlist.onOpenChange(true))
    const trigger=page.locator('.playlist-playback-nav').getByRole('button',{name:'均衡器'})
    const eq=page.locator('.eq-page')
    const press=key=>page.keyboard.press(key)
    const focused=async locator=>{
      await locator.waitFor()
      assert(await locator.evaluate(el=>el===document.activeElement),String(locator))
    }
    const slider=name=>eq.getByRole('slider',{name,exact:true})
    await trigger.press('Enter')
    await focused(eq.getByRole('button',{name:'均衡器',exact:true}))
    await press('ArrowRight')
    await focused(eq.getByRole('button',{name:'音调',exact:true}))
    await press('ArrowDown')
    await focused(eq.getByRole('switch',{name:'变速'}))
    await press('ArrowDown')
    await focused(slider('平衡'))
    await press('Shift+ArrowUp')
    assert.equal(await slider('平衡').getAttribute('aria-valuenow'),'0.1')
    await press('F2')
    await focused(eq.getByLabel('平衡数值'))
    await page.keyboard.type('-0.42')
    await press('Escape')
    await focused(slider('平衡'))
    assert.equal(await slider('平衡').getAttribute('aria-valuenow'),'0.1')
    await press('F2')
    await page.keyboard.type('-0.42')
    await press('Enter')
    await focused(slider('平衡'))
    assert.equal(await slider('平衡').getAttribute('aria-valuenow'),'-0.42')
    await press('Enter')
    assert.equal(await slider('平衡').getAttribute('aria-valuenow'),'0')
    await press('ArrowRight')
    await focused(slider('扩展立体声'))
    await press('ArrowRight')
    await focused(slider('音量'))
    await press('Control+PageUp')
    await press('ArrowDown')
    const preset=eq.getByRole('button',{name:'预设',exact:true})
    await focused(preset)
    await press('Enter')
    const dialog=page.locator('.eq-dialog')
    await dialog.getByLabel('搜索预设').waitFor()
    await page.waitForFunction(()=>document.activeElement?.ariaLabel==='搜索预设')
    await press('ArrowDown')
    await focused(dialog.getByRole('button',{name:'用户',exact:true}))
    await press('ArrowRight')
    await focused(dialog.getByRole('button',{name:'内置',exact:true}))
    await press('Escape')
    await dialog.waitFor({state:'hidden'})
    await focused(preset)
    const add=eq.getByRole('button',{name:'添加频段'})
    await add.press('Enter')
    await add.press('Enter')
    const select=eq.getByRole('button',{name:'选择频段'}).first()
    await select.press('Enter')
    await focused(eq.getByRole('button',{name:'选中频段 1'}))
    await press('ArrowRight')
    await focused(eq.getByRole('button',{name:'选中频段 2'}))
    await press('Space')
    await press('ArrowDown')
    await focused(eq.getByRole('button',{name:'全选'}))
    await press('Escape')
    await focused(select)
    await preset.press('Enter')
    await dialog.getByRole('button',{name:/图形均衡器 默认预设/}).press('Enter')
    await eq.getByRole('button',{name:'10 段'}).press('Enter')
    await dialog.getByRole('button',{name:'32 段'}).press('Enter')
    await dialog.waitFor({state:'hidden'})
    const strip=eq.locator('.eq-strip')
    const bands=strip.getByRole('slider')
    await bands.first().focus()
    for(let i=1;i<32;i++) await press('ArrowRight')
    await focused(bands.last())
    assert(await strip.evaluate(el=>el.scrollLeft>0))
    await press('PageUp')
    assert.equal(await bands.last().getAttribute('aria-valuenow'),'1')
    await press('Escape')
    await eq.waitFor({state:'hidden'})
    await focused(trigger)
  })
  await check('equalizer tab geometry',async page=>{
    await page.setViewportSize({width:1440,height:960})
    await page.evaluate(()=>window.viewModel.playlist.onOpenChange(true))
    await page.locator('.playlist-playback-nav').getByRole('button',{name:'均衡器'}).click()
    const eq=page.locator('.eq-page')
    const bounds = () => eq.evaluate(el => {
      const stage = el.querySelector('.eq-stage')
      const box = el.querySelector('.eq-main,.eq-mix,.eq-rooms').getBoundingClientRect()
      return { overflow: stage.scrollWidth - stage.clientWidth, height: stage.clientHeight,
        left: box.left, top: box.top, bottom: box.bottom, width: box.width }
    })
    for (const [width,height] of [[1440,960],[1100,720],[1280,850]]) {
      await page.setViewportSize({width,height})
      const first = await bounds()
      assert.equal(first.overflow,0)
      if (width===1440 && process.env.SPMUSIC_TEST_SCREENSHOTS)
        await page.screenshot({path:process.env.SPMUSIC_TEST_SCREENSHOTS+'/eq-stable.png'})
      for (const name of ['音调','混响','均衡器']) {
        await eq.getByRole('button',{name,exact:true}).click()
        assert.deepEqual(await bounds(),first, name+' at '+width)
      }
    }
  })
  await check('equalizer touch adjustment, reset and swipe across tabs',async page=>{
    await page.evaluate(()=>window.viewModel.playlist.onOpenChange(true))
    await page.locator('.playlist-playback-nav').getByRole('button',{name:'均衡器'}).tap()
    const eq=page.locator('.eq-page')
    const client=await page.context().newCDPSession(page)
    const slider=name=>eq.getByRole('slider',{name,exact:true}).first()
    const value=async control=>Number(await control.getAttribute('aria-valuenow'))
    async function turn(control,angles){
      await control.scrollIntoViewIfNeeded()
      const box=await control.boundingBox()
      const radius=box.width*.44
      for(const [index,degrees] of angles.entries()){
        const angle=degrees*Math.PI/180
        await client.send('Input.dispatchTouchEvent',{
          type:index?'touchMove':'touchStart',
          touchPoints:[{
            x:box.x+box.width/2+radius*Math.sin(angle),
            y:box.y+box.height/2-radius*Math.cos(angle),
          }],
        })
      }
      await client.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
    }
    async function drag(control,dx,dy,end='touchEnd'){
      await control.scrollIntoViewIfNeeded()
      const box=await control.boundingBox()
      for(const fraction of [0,.25,.5,1]){
        await client.send('Input.dispatchTouchEvent',{
          type:fraction?'touchMove':'touchStart',
          touchPoints:[{x:box.x+box.width/2+dx*fraction,y:box.y+box.height/2+dy*fraction}],
        })
      }
      await client.send('Input.dispatchTouchEvent',{type:end,touchPoints:[]})
    }
    await eq.getByRole('button',{name:'添加频段'}).tap()
    const gain=eq.locator('.eq-strip [role=slider]').first()
    await drag(gain,2,-60)
    assert(await value(gain)>0)
    await gain.tap()
    await gain.tap()
    assert.equal(await value(gain),0)
    await drag(slider('Q'),0,-40)
    assert(await value(slider('Q'))>1.5)
    await turn(slider('Q'),[-60,-30,0,30,60,90])
    assert(Math.abs(await value(slider('Q'))-.1*200**.8)<.2)
    await eq.getByRole('button',{name:'音调',exact:true}).tap()
    const balance=slider('平衡')
    await drag(balance,0,60)
    assert(await value(balance)<0)
    assert.equal(await balance.evaluate(el=>getComputedStyle(el).borderRadius),'50%')
    await balance.tap()
    await balance.tap()
    assert.equal(await value(balance),0)
    await turn(balance,[0,15,45,90])
    assert.equal(await value(balance),.6)
    await turn(balance,[90,120,150,175,190,215])
    assert.equal(await value(balance),1)
    await turn(balance,[150,120,90,45,0,-45,-90])
    assert.equal(await value(balance),-.6)
    await turn(balance,[-90,-60,-30,0])
    assert.equal(await value(balance),0)
    await drag(slider('变速'),0,-60)
    assert.equal(await value(slider('变速')),1)
    await drag(balance,-110,12,'touchCancel')
    assert.equal(await value(balance),0)
    await drag(balance,-110,12)
    await eq.getByRole('switch',{name:'混响'}).tap()
    await drag(slider('混合'),0,-60)
    assert(await value(slider('混合'))>0)
    await turn(slider('混合'),[-45,-15,15,45])
    assert.equal(await value(slider('混合')),.65)
    await drag(slider('混合'),110,12)
    assert.equal(await value(balance),0)
    await client.detach()
  },1100,false,true)
  await check('equalizer touch, wheel and overflow',async page=>{
    await page.setViewportSize({width:1100,height:720})
    await page.evaluate(()=>window.viewModel.playlist.onOpenChange(true))
    const eq=page.locator('.eq-page')
    await page.locator('.playlist-playback-nav').getByRole('button',{name:'均衡器'}).tap()
    await eq.getByRole('button',{name:'添加频段'}).tap()
    const knob=eq.getByRole('slider',{name:'高音'})
    const box=await knob.boundingBox()
    const x=box.x+box.width/2, y=box.y+box.height/2
    const client=await page.context().newCDPSession(page)
    const send=(type,offset)=>client.send('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'?[]:[{x,y:y+offset}]})
    await send('touchStart',0)
    await send('touchMove',-50)
    await send('touchEnd',0)
    await page.waitForFunction(()=>Number(document.querySelector('[aria-label="高音"][role=slider]').getAttribute('aria-valuenow'))>0)
    // Keep the same input source when switching from the knob to the band strip.
    await eq.getByRole('button',{name:'预设',exact:true}).tap()
    await page.locator('.eq-dialog').getByRole('button',{name:/图形均衡器 默认预设/}).tap()
    await eq.getByRole('button',{name:'10 段'}).tap()
    await page.locator('.eq-dialog').getByRole('button',{name:'32 段'}).tap()
    const strip=eq.locator('.eq-strip')
    assert.equal(await strip.locator('.eq-fader').count(),32)
    await knob.focus()
    const before=Number(await knob.getAttribute('aria-valuenow'))
    await knob.hover()
    await page.mouse.wheel(0,-80)
    await page.waitForFunction(before=>Number(document.querySelector('[aria-label="高音"][role=slider]').getAttribute('aria-valuenow'))>before,before)
    const slider=strip.locator('[role=slider]').nth(6)
    const f=await slider.boundingBox()
    const touch=(type,delta)=>client.send('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'?[]:[{x:f.x+25-delta,y:f.y+40}]})
    await touch('touchStart',0)
    for (const delta of [12,24,48,72,96,120]) await touch('touchMove',delta)
    await touch('touchEnd',0)
    await page.waitForFunction(()=>document.querySelector('.eq-strip').scrollLeft>0)
    assert.equal(await slider.getAttribute('aria-valuenow'),'0')
    await client.detach()
    await strip.evaluate(el=>el.scrollLeft=0)
    await strip.hover()
    await page.mouse.wheel(0,400)
    await page.waitForFunction(()=>document.querySelector('.eq-strip').scrollLeft>0)
    assert(await eq.evaluate(el=>el.scrollWidth<=el.clientWidth))
    if(process.env.SPMUSIC_TEST_SCREENSHOTS) await page.screenshot({path:process.env.SPMUSIC_TEST_SCREENSHOTS+'/eq-touch.png'})
    await eq.getByRole('button',{name:'返回'}).tap()
    await eq.waitFor({state:'hidden'})
  },1100,false,true)
  await check('equalizer controls and local presets',async page=>{
    await page.evaluate(()=>window.viewModel.playlist.onOpenChange(true))
    const nav=page.locator('.playlist-playback-nav')
    const trigger=nav.getByRole('button',{name:'均衡器'})
    await trigger.click()
    const eq=page.locator('.eq-page')
    const click=name=>eq.getByRole('button',{name,exact:true}).click()
    const dialog=page.locator('.eq-dialog')
    const option=name=>dialog.getByRole('button',{name,exact:true}).click()
    await click('添加频段')
    await eq.getByRole('slider',{name:'Q'}).press('ArrowUp')
    assert.equal(await eq.getByRole('slider',{name:'Q'}).getAttribute('aria-valuenow'),'1.51')
    const freq=eq.getByRole('textbox',{name:'频率数值'})
    await freq.fill('400')
    await freq.press('Enter')
    assert.equal(await freq.inputValue(),'400')
    await page.waitForFunction(()=>window.calls.some(c=>c.command==='audio_set_equalizer'&&c.input.curve.bands[0]?.hz===400))
    const dsp=(await calls(page,'audio_set_equalizer')).at(-1).input
    assert.equal(dsp.curve.bands[0].q,1.51)
    assert.equal('volume' in dsp.mix,false)
    assert.equal('name' in dsp.curve,false)
    await click('滤波器 带通')
    await option('高通')
    await click('添加频段')
    if(process.env.SPMUSIC_TEST_SCREENSHOTS) await page.screenshot({path:process.env.SPMUSIC_TEST_SCREENSHOTS+'/eq-wide.png'})
    await click('预设选项')
    await option('保存/分配')
    await dialog.getByLabel('预设名称').fill('Test')
    await option('确定')
    await click('选择')
    await click('全选')
    await click('删除')
    await option('确定')
    assert.equal(await eq.locator('.eq-band').count(),0)
    await click('预设')
    await dialog.getByRole('button',{name:/图形均衡器 默认预设/}).click()
    assert.equal(await eq.locator('.eq-strip .eq-fader').count(),10)
    const fader=eq.locator('.eq-fader [role=slider]').first()
    const rect=await fader.boundingBox()
    await page.mouse.move(rect.x+rect.width/2,rect.y+rect.height/2)
    await page.mouse.down()
    await page.mouse.move(rect.x+rect.width/2,rect.y+rect.height/3,{steps:6})
    await page.mouse.up()
    assert(Number(await fader.getAttribute('aria-valuenow'))>0)
    await click('音调')
    await eq.getByRole('switch',{name:'变速'}).click()
    await eq.getByRole('slider',{name:'变速'}).press('End')
    await click('混响')
    await click('预设')
    await option('录音室')
    await page.waitForFunction(()=>window.calls.some(c=>c.command==='audio_set_equalizer'&&c.input.mix.tempo&&c.input.mix.speed===2&&c.input.reverb&&c.input.room[6]===.15))
    await page.setViewportSize({width:640,height:800})
    if(process.env.SPMUSIC_TEST_SCREENSHOTS) await page.screenshot({path:process.env.SPMUSIC_TEST_SCREENSHOTS+'/eq-small.png'})
    await page.keyboard.press('Escape')
    await eq.waitFor({state:'hidden'})
    await trigger.click()
    assert.equal(await eq.locator('.eq-strip .eq-fader').count(),10)
    await click('返回')
    await eq.waitFor({state:'hidden'})
  })
  await check('art and tags use the displayed track',async page=>{
    await begin(page,'专辑封面')
    const picker=page.locator('.art-picker')
    await picker.getByText('无专辑封面').waitFor()
    assert.equal((await calls(page,'audio_folder_pictures')).at(-1).args.path,'/audio/a/0.flac')
    await picker.getByRole('button',{name:'封面设置'}).click()
    const cover = page.locator('.settings-pane[data-active=true] [data-page="专辑封面"]')
    await cover.waitFor()
    await picker.waitFor({state:'hidden'})
    await cover.getByRole('switch',{name:/^高分辨率/}).click()
    await page.keyboard.press('Escape')
    await cover.waitFor({state:'hidden'})
    await picker.waitFor()
    assert.equal(await picker.getByRole('checkbox',{name:'高分辨率'}).isChecked(),true)
    await picker.getByRole('button',{name:'封面设置'}).click()
    await cover.waitFor()
    await picker.waitFor({state:'hidden'})
    assert.equal(await cover.getByRole('switch',{name:/^高分辨率/}).getAttribute('aria-checked'),'true')
    await page.locator('.settings-pane[data-active=true]').getByRole('button',{name:'返回',exact:true}).click()
    await picker.waitFor()
    assert.equal((await calls(page,'audio_folder_pictures')).length,1)
    await picker.getByText('无专辑封面').click()
    await picker.waitFor({state:'hidden'})
    await begin(page,'信息 / 标签')
    await page.locator('.track-info').waitFor()
    assert.equal((await calls(page,'audio_track_info')).at(-1).args.path,'/audio/a/0.flac')
    assert.deepEqual(await page.evaluate(()=>window.deletedPaths),[])
  })
  await check('share opens the system picker for the displayed track',async page=>{
    await begin(page,'分享')
    assert.deepEqual(await calls(page,'audio_share'),[{command:'audio_share',args:{paths:['/audio/a/0.flac'],title:'A Song'}}])
    assert.equal(await page.evaluate(()=>window.viewModel.playback.track.id),'a-0')
    await page.evaluate(()=>{window.shareError=true})
    await begin(page,'分享')
    assert.equal((await calls(page,'audio_share')).length,2)
    assert.deepEqual(await page.evaluate(()=>window.deletedPaths),[])
  })
  await check('player controls show captions, volume and a direct queue toggle',async page=>{
    await page.setViewportSize({width:2560,height:1440})
    const dock=page.locator('.control-dock')
    await dock.waitFor()
    assert.equal(await dock.getByRole('button',{name:'搜索',exact:true}).count(),0)
    const queueButton=dock.getByRole('button',{name:'播放队列',exact:true})
    await queueButton.waitFor()
    assert.equal(await dock.locator('.settings-trigger').count(),0)
    const controls=dock.locator('.control-auxiliary-end')
    const captions = controls.getByRole('button',{name:'桌面歌词',exact:true})
    await captions.waitFor()
    await page.setViewportSize({width:1440,height:960})
    await captions.waitFor({state:'hidden'})
    assert.equal(await queueButton.isVisible(),false)
    assert.equal(await controls.locator('.volume-control > button').isVisible(),true)
    await page.setViewportSize({width:2560,height:1440})
    await captions.waitFor()
    assert.deepEqual(await controls.locator('button').evaluateAll(nodes=>nodes.map(node=>node.getAttribute('aria-label') || '')), ['桌面歌词',await controls.locator('.volume-control > button').getAttribute('aria-label'),'播放队列'])
    await dock.locator('.volume-control > button').click()
    assert.equal(await dock.getByRole('group',{name:'音量控制',exact:true}).isVisible(),true)
    await dock.locator('.volume-control > button').click()
    const popup=page.locator('.settings-popup')
    const queue=page.getByRole('region',{name:'播放队列',exact:true})
    await queueButton.click()
    await queue.waitFor()
    assert.equal(await queueButton.getAttribute('aria-expanded'),'true')
    assert.equal(await popup.count(),0)
    await queueButton.click()
    await queue.waitFor({state:'hidden'})
    assert.equal(await queueButton.getAttribute('aria-expanded'),'false')
    await page.evaluate(()=>window.viewModel.playlist.library.onSelectCategory('songs'))
    const libraryDock=page.locator('.playlist-playback-dock:not([data-dock-superseded])')
    await libraryDock.locator('.settings-trigger').click()
    await popup.waitFor()
    assert.equal(await popup.getByRole('button',{name:'播放队列',exact:true}).count(),0)
    await popup.locator('.playlist-playback-track').waitFor()
    await popup.getByRole('button',{name:'收起更多选项'}).click()
    await popup.waitFor({state:'hidden'})
    await libraryDock.getByRole('button',{name:'搜索',exact:true}).click()
    const search=page.getByRole('searchbox',{name:'聚合搜索',exact:true})
    await search.waitFor()
    await search.fill('A Song')
    await page.waitForFunction(()=>document.querySelectorAll('.search-songs .playlist-card').length===1)
    assert.match(await page.locator('.search-songs .playlist-card').textContent(),/A Song/)
    await libraryDock.getByRole('button',{name:'搜索',exact:true}).click()
    await page.locator('.search-page').waitFor({state:'hidden'})
    assert.equal(await page.evaluate(()=>window.viewModel.playlist.library.route.categoryId),'songs')
  })
  await check('more shortcuts load playlist pictures with the library closed', async page => {
    await begin(page, '播放列表')
    assert.equal(await page.evaluate(() => window.viewModel.playlist.isOpen), false)
    const cover = target(page, 'List many').locator('.playlist-add-cover')
    assert.equal(await cover.getAttribute('data-library-cover-source'), '/audio/many/1.flac')
    const picture = cover.locator('img')
    await picture.waitFor()
    await picture.evaluate(image => image.decode())
    assert(await picture.evaluate(image => image.naturalWidth > 0 && image.getBoundingClientRect().width > 0))
    await page.mouse.click(8, 8)
    await page.locator('.playlist-add-dialog').waitFor({state:'detached'})
  }, undefined, false, false, true)
  await check('more shortcuts toggle desktop lyrics with the existing controller', async page => {
    await page.evaluate(() => {
      window.isTauri = true
      window.__TAURI_INTERNALS__ = {
        async invoke(command, args) {
          if (command === 'desktop_lyrics_set_visible') window.calls.push({command, args})
        },
      }
    })
    for (const enabled of [false, true]) {
      await page.locator('.more-button').click()
      const button = page.locator('.more-actions-menu').getByRole('button', {name:'桌面歌词', exact:true})
      assert.equal(await button.getAttribute('aria-pressed'), String(enabled))
      await button.click()
      await page.locator('.more-actions-menu').waitFor({state:'hidden'})
    }
    assert.deepEqual((await calls(page, 'desktop_lyrics_set_visible')).map(call => call.args.visible), [true, false])
  })
  await check('more shortcuts navigate to genre and listening history', async page => {
    await begin(page, '流派')
    await page.waitForFunction(() => window.viewModel.playlist.isOpen && window.viewModel.playlist.library.route.categoryId === 'genre')
    assert.equal(await page.evaluate(() => window.viewModel.playlist.library.genreLocation.genreKey), JSON.stringify(['genre','Rock']))
    await page.locator('.album-card').filter({hasText:'Album a-0'}).first().waitFor()
    await page.evaluate(() => window.viewModel.playlist.onOpenChange(false))
    await begin(page, '收听记录')
    await page.waitForFunction(() => window.viewModel.playlist.isOpen && window.viewModel.playlist.library.route.categoryId === 'recent-played')
    assert.equal(await page.evaluate(() => window.viewModel.playback.track.id), 'a-0')
  })
  await check('playlist picker opens from the bottom like the artwork picker', async page => {
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    // Observe the popup itself; the backdrop and child icons animate separately.
    await page.evaluate(() => {
      window.sheetMotion = []
      document.addEventListener('animationstart', event => {
        const node = event.target
        if (!node.matches('.track-info, .art-picker, .more-playlist-shell')) return
        const style = getComputedStyle(node)
        window.sheetMotion.push({
          name: event.animationName, duration: style.animationDuration, easing: style.animationTimingFunction,
          offset: new DOMMatrix(style.transform).m42,
        })
      })
    })
    const measure = async sheet => {
      await sheet.waitFor()
      await page.locator('.more-actions-menu').waitFor({state:'detached'})
      await sheet.evaluate(node => Promise.all(node.getAnimations().map(animation => animation.finished)))
      return sheet.boundingBox()
    }
    await begin(page, '信息 / 标签')
    const info = page.locator('.track-info')
    await measure(info)
    await page.mouse.click(8, 8)
    await info.waitFor({state:'detached'})
    await begin(page, '专辑封面')
    const artwork = page.locator('.art-picker')
    const expected = await measure(artwork)
    await page.mouse.click(8, 8)
    await artwork.waitFor({state:'detached'})
    await begin(page, '播放列表')
    const picker = page.locator('.playlist-add-dialog')
    const after = await measure(picker)
    const motion = await page.evaluate(() => window.sheetMotion)
    const entries = motion.filter(item => item.name === motion[0]?.name)
    assert.equal(entries.length, 3, JSON.stringify(motion))
    for (const entry of entries) {
      assert.equal(entry.duration, '0.22s')
      assert.equal(entry.easing, entries[0].easing)
      assert(entry.offset > 0, 'sheet starts below its resting position')
    }
    assert.deepEqual(after, expected)
    assert.equal(page.viewportSize().height - after.y - after.height, 10)
    const footer = await picker.locator('.playlist-add-footer').boundingBox()
    assert(Math.abs(after.y + after.height - footer.y - footer.height - 16) < 1, 'footer stays at the bottom')
    assert.equal(await page.locator('[data-slot="dialog-overlay"]').count(), 1)
    const tool = name => picker.locator('[data-picker-tool="' + name + '"]')
    const choose = name => picker.getByRole('button', {name, exact:true}).click()
    await tool('sort').click()
    await picker.locator('.playlist-add-option[aria-pressed=true]').waitFor()
    await page.mouse.click(8, 8)
    await tool('sort').waitFor()
    assert(await tool('sort').evaluate(node => node === document.activeElement))
    await tool('create').click()
    await picker.getByRole('textbox').fill('Z created')
    await choose('确定')
    assert.equal(await target(page,'Z created').getAttribute('aria-pressed'), 'true')
    await tool('sort').click()
    await choose('根据添加到媒体库的日期')
    assert.equal(await picker.locator('.playlist-add-name').first().textContent(), 'Z created')
    await tool('position').click()
    await choose('添加到末尾')
    await tool('mode').click()
    await choose('添加到多个播放列表')
    await target(page, 'List b').click()
    await picker.locator('[data-contains-all=true]').filter({hasText:'List b'}).waitFor()
    assert.equal((await calls(page, 'library_add_playlist_tracks'))[0].input.position, 'end')
    await page.mouse.click(8, 8)
    await picker.waitFor({state:'detached'})
    await begin(page, '播放列表')
    await tool('mode').click()
    await choose('添加到单个播放列表')
    await target(page, 'List c').click()
    await picker.waitFor({state:'detached'})
    await page.locator('.more-button').click()
    await assertEntryIcon(page, true)
    await begin(page, '播放列表')
    await picker.waitFor()
    await page.keyboard.press('Escape')
    await picker.waitFor({state:'detached'})
    assert.equal(await page.locator('.more-actions-menu').count(), 0)
  })
  await check('menu entry reflects any playlist membership after add remove and track changes',async page=>{
    await page.locator('.more-button').click()
    await assertEntryIcon(page,true)
    async function toggle(name,checkedAfter) {
      await begin(page,'播放列表')
      const dialog=page.getByRole('dialog',{name:'播放列表',exact:true})
      const before=await target(page,name).getAttribute('aria-pressed')
      await target(page,name).click()
      await page.waitForFunction(({name,before})=>{
        const row=[...document.querySelectorAll('.playlist-add-row')].find(row=>row.textContent.includes(name))
        return row?.getAttribute('aria-pressed')!==before
      },{name,before})
      await dialog.getByRole('button',{name:'完成',exact:true}).click()
      await dialog.waitFor({state:'hidden'})
      await page.locator('.more-button').click()
      await assertEntryIcon(page,checkedAfter)
    }
    await toggle('List a',false)
    await toggle('List b',true)
    await toggle('List c',true)
    await toggle('List b',true)
    await toggle('List c',false)
    assert.equal((await calls(page,'library_add_playlist_tracks')).length,2)
    await page.keyboard.press('Escape')
    await page.locator('.more-actions-menu').waitFor({state:'hidden'})
    await page.evaluate(()=>window.viewModel.playlist.library.onPlay(window.viewModel.playlist.library.items.find(item=>item.scope.includes('/lists/b.m3u8')).scope))
    await page.waitForFunction(()=>window.viewModel.playback.track?.id==='b-0'&&!window.viewModel.playback.isSelectionPending)
    await page.locator('.track-card-plane[data-track-card-phase="active"] .more-button').click()
    await assertEntryIcon(page,true)
    await page.keyboard.press('Escape')
    await page.locator('.more-actions-menu').waitFor({state:'hidden'})
    await page.evaluate(()=>window.viewModel.playlist.library.onPlaySong(window.viewModel.playlist.library.items.find(item=>item.scope.includes('/audio/a')).scope,'a-0'))
    await page.waitForFunction(()=>window.viewModel.playback.track?.id==='a-0'&&!window.viewModel.playback.isSelectionPending)
    await page.locator('.track-card-plane[data-track-card-phase="active"] .more-button').click()
    await assertEntryIcon(page,false)
  })
  await check('delete cancel and Escape leave current track and files untouched', async page => {
    await begin(page, '删除')
    let dialog = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: /确定删除/ }) })
    await dialog.waitFor()
    assert.equal((await calls(page, 'library_delete_tracks')).length, 0)
    await dialog.getByRole('button', { name: '取消', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
    assert.equal(await page.locator('.more-actions-menu').isVisible(),true,'cancel returns to parent menu')
    await begin(page, '删除')
    dialog = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: /确定删除/ }) })
    await dialog.waitFor()
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    assert.equal(await page.locator('.more-actions-menu').isVisible(),true,'Escape closes only the nested confirmation')
    assert.equal((await calls(page, 'library_delete_tracks')).length, 0)
    assert.equal(await page.evaluate(() => window.viewModel.playback.track.id), 'a-0')
    assert.deepEqual(await page.evaluate(() => window.deletedPaths), [])
  })
  await check('current source list removal ignores separately browsed playlist', async page => {
    await page.evaluate(() => {
      const library=window.viewModel.playlist.library;
      library.onSelect(library.items.find(item=>item.scope.includes('/lists/b.m3u8')).scope);
    })
    await page.waitForFunction(() => window.viewModel.playlist.library.currentScope?.includes('/lists/b.m3u8'))
    await page.evaluate(() => window.viewModel.playlist.onOpenChange(false))
    await begin(page, '删除')
    const dialog = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: /确定删除/ }) })
    await dialog.waitFor()
    await dialog.getByRole('button', { name: '删除', exact: true }).click()
    await page.waitForFunction(() => window.calls.some(call=>call.command==='library_delete_tracks'))
    const records=await calls(page,'library_delete_tracks')
    assert.equal(records.length,1)
    assert.deepEqual(records[0].input,{mode:'list',sourcePath:'/lists/a.m3u8',trackPaths:['/audio/a/0.flac']})
    assert.deepEqual(await page.evaluate(()=>window.deletedPaths),[])
    assert.equal(await page.evaluate(()=>window.persistedPlaylists.find(item=>item.sourcePath==='/lists/b.m3u8').tracks.length),2)
  })
  await check('scanned folder opens file confirmation and clears deleted current track',async page=>{
    await page.evaluate(()=>window.viewModel.playlist.library.onPlay(window.viewModel.playlist.library.items.find(item=>item.scope.includes('/audio/a')).scope))
    await page.waitForFunction(()=>window.viewModel.playback.moreActions?.deleteSnapshot?.canRemoveFromList===false&&!window.viewModel.playback.isSelectionPending)
    await page.evaluate(()=>window.viewModel.playlist.onOpenChange(false))
    await begin(page,'删除')
    const dialog=page.getByRole('dialog').filter({has:page.getByRole('heading',{name:/确定删除/})})
    await dialog.waitFor()
    assert.match(await dialog.innerText(),/移至回收站/)
    assert.equal(await dialog.getByRole('button',{name:'删除文件',exact:true}).count(),0)
    assert.equal(await dialog.getByRole('button',{name:'取消',exact:true}).evaluate(node=>node===document.activeElement),true)
    assert.equal((await calls(page,'library_delete_tracks')).length,0,'selecting file mode does not mutate')
    await dialog.getByRole('button',{name:'删除',exact:true}).click()
    await page.waitForFunction(()=>window.deletedPaths.length===1&&window.viewModel.playback.track===null)
    const records=await calls(page,'library_delete_tracks')
    assert.equal(records.length,1)
    assert.equal(records[0].input.mode,'files')
    assert.deepEqual(records[0].input.trackPaths,['/audio/a/0.flac'])
  })
  await check('backend delete rejection stays visible and retry invokes the same frozen snapshot once',async page=>{
    await page.evaluate(()=>{window.deleteError=true})
    await begin(page,'删除')
    const dialog=page.getByRole('dialog').filter({has:page.getByRole('heading',{name:/确定删除/})})
    await dialog.getByRole('button',{name:'删除',exact:true}).click()
    await dialog.getByRole('alert').filter({hasText:'fixture delete rejected'}).waitFor()
    assert.equal(await dialog.isVisible(),true)
    assert.equal(await page.evaluate(()=>window.persistedPlaylists.find(item=>item.sourcePath==='/lists/a.m3u8').tracks.length),2)
    await page.evaluate(()=>{window.deleteError=false})
    await dialog.getByRole('button',{name:'删除',exact:true}).evaluate(button=>{button.click();button.click()})
    await dialog.waitFor({state:'hidden'})
    const records=await calls(page,'library_delete_tracks')
    assert.equal(records.length,2,'one failed attempt plus one retry despite double click')
    assert.deepEqual(records[0].input,records[1].input)
  })
  await check('playlist membership uses existing checked asset and additions stay unique', async page => {
    await begin(page,'播放列表')
    const dialog=page.getByRole('dialog',{name:'播放列表',exact:true})
    await dialog.waitFor()
    assert.equal(await target(page,'List a').getAttribute('aria-pressed'),'true')
    assert.equal(await target(page,'List b').getAttribute('aria-pressed'),'false')
    assert(await target(page,'List a').locator('.playlist-selection-icon').evaluate(async element=>{
      const source=(await import('/src/assets/selection-panel/playlist-add/checked.svg?import')).default
      return getComputedStyle(element).maskImage.includes(source)
    }),'uses existing circle-check asset')
    await target(page,'List b').click()
    await page.waitForFunction(()=>document.querySelector('.playlist-add-row[data-target-scope*="/lists/b.m3u8"]')?.getAttribute('aria-pressed')==='true')
    assert.equal((await calls(page,'library_add_playlist_tracks')).length,1)
    assert.deepEqual((await calls(page,'library_add_playlist_tracks'))[0].input.trackPaths,['/audio/a/0.flac'])
    const paths=await page.evaluate(()=>window.persistedPlaylists.find(item=>item.sourcePath==='/lists/b.m3u8').tracks.map(item=>item.sourcePath))
    assert.equal(paths.length,new Set(paths).size)
    await dialog.getByRole('button',{name:'完成',exact:true}).click()
    await dialog.waitFor({state:'hidden'})
  })
  for (const [label,category,location] of [['艺术家','artist','artistLocation'],['专辑','album','albumLocation'],['文件夹','folder','flatFolderLocation']]) {
    await check(label+' opens exact collection detail and exits player',async page=>{
      await begin(page,label)
      await page.waitForFunction(({category,location})=>window.viewModel.playlist.isOpen&&window.viewModel.playlist.library.route.categoryId===category&&window.viewModel.playlist.library[location]!==null,{category,location})
      const state=await page.evaluate(({location})=>({location:window.viewModel.playlist.library[location],track:window.viewModel.playback.track.id}),{location})
      assert.equal(state.track,'a-0')
      if(label==='文件夹')assert.equal(state.location.directoryPath,'/audio/a')
      else assert(JSON.stringify(state.location).includes(label==='专辑'?'Album a-0':'Artist a-0'),JSON.stringify(state.location))
      if(label==='艺术家')await page.locator('.album-card').filter({hasText:'Album a-0'}).first().waitFor()
      else await page.locator('.playlist-card').filter({hasText:'A Song'}).first().waitFor()
    })
  }
  for(const [label,category,location] of [['艺术家','artist','artistLocation'],['专辑','album','albumLocation']]) {
    await check('unknown '+label+' opens real null-metadata group',async page=>{
      await begin(page,label)
      await page.waitForFunction(({category,location})=>window.viewModel.playlist.isOpen&&window.viewModel.playlist.library.route.categoryId===category&&window.viewModel.playlist.library[location]!==null,{category,location})
      const value=await page.evaluate(location=>window.viewModel.playlist.library[location],location)
      assert(JSON.stringify(value).includes('null'),'uses unknown group identity rather than display placeholder')
      if(label==='艺术家')await page.locator('.album-card').filter({hasText:'未知专辑'}).first().waitFor()
      else await page.locator('.playlist-card').filter({hasText:'A Song'}).first().waitFor()
    },undefined,true)
  }
} finally { await browser.close() }
console.log(JSON.stringify({passed}))
