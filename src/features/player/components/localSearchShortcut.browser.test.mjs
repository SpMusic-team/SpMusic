// Start Vite and point SPMUSIC_PLAYWRIGHT at an existing Playwright package.
// Uses unchanged PlayerSurface, PlaylistPanel and PlayerSettings. Audio view
// model and shortcut-settings IPC are fixtures; no native/global key is registered.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.SPMUSIC_PLAYWRIGHT || 'playwright')
const origin = process.env.SPMUSIC_TEST_ORIGIN || 'http://127.0.0.1:5173'
const source = await (await fetch(origin + '/src/main.tsx')).text()
const dependency = name => {
  const match = source.match(new RegExp('"(/node_modules/\\.vite/deps/' + name.replaceAll('.', '\\.') + '[^"\\n]*)"'))
  assert(match, `Vite dependency ${name}`)
  return match[1]
}
const fixture = `
import React from '${dependency('react.js')}';
import ReactDOM from '${dependency('react-dom_client.js')}';
import {AppearanceProvider} from '/src/features/appearance/components/AppearanceProvider.tsx';
import {PlayerSurface} from '/src/features/player/components/PlayerSurface.tsx';
import {setGlobalShortcutsSuspended} from '/src/features/shortcuts/services/globalShortcutCommands.ts';
import '/src/index.css';
const noop=()=>{};
const tracks=[
  {id:'alpha',title:'Alpha Moon',artist:'Artist One',album:'First Album'},
  {id:'beta',title:'Beta Sun',artist:'Singer Two',album:'Second Album'},
  {id:'gamma',title:'Gamma Star',artist:'Artist Three',album:'Third Album'},
  ...(new URLSearchParams(location.search).has('manyTracks') ? Array.from({length:120},(_,index)=>({id:'scroll-'+index,title:'Scroll Track '+index,artist:'Scroll Artist',album:'Scroll Album'})) : []),
].map(t=>({...t,durationSeconds:180,fileExtension:'flac',coverTone:'lagoon',hasLocalArtwork:false}));
window.playlistRequests=[];
window.suspendCapture=value=>setGlobalShortcutsSuspended(value);
function Fixture(){
  const [open,setOpen]=React.useState(false);
  const [searchOpen,setSearchOpen]=React.useState(false);
  const [audioBusy,setAudioBusy]=React.useState(false);
  const [currentTrackId,setCurrentTrackId]=React.useState(new URLSearchParams(location.search).has('farCurrent')?'scroll-79':undefined);
  const playTimerRef=React.useRef(null);
  React.useEffect(()=>()=>{if(playTimerRef.current!==null)window.clearTimeout(playTimerRef.current)},[]);
  const request=React.useCallback(value=>{window.playlistRequests.push(value);setOpen(value)},[]);
  window.setPlaylistOpen=setOpen;
  const viewModel={
    search:{isOpen:searchOpen,onOpenChange:setSearchOpen,onPlaySong:(scope,trackId,entries)=>{
      window.playedSearchSongs.push({scope,trackId,count:entries?.length??0});
      setCurrentTrackId(trackId);
      setAudioBusy(true);
      if(playTimerRef.current!==null)window.clearTimeout(playTimerRef.current);
      playTimerRef.current=window.setTimeout(()=>{playTimerRef.current=null;setAudioBusy(false)},60);
    }},
    playback:{track:null,contentState:'empty',isPlaying:false,shuffleMode:'none',repeatMode:'list-loop',isAudioBusy:audioBusy,isTransportBusy:false,statusText:'',onOpenAudio:noop,onPrevious:noop,onNext:noop,onPlayToggle:async r=>({requestId:r.requestId,completed:true}),onShuffleCycle:noop,onRepeatCycle:noop},
    timeline:{positionSeconds:0,durationSeconds:0,interaction:'following',onPreviewStart:noop,onPreview:noop,onCommit:noop,onCancelPreview:noop},
    volume:{valuePercent:50,isBusy:false,isDisabled:false,onChange:noop},
    queue:{tracks,isOpen:false,onToggle:noop},
    playlist:{library:{isOpen:false,route:{view:'tracks'},items:[],allSongs:tracks.map(t=>({key:t.id,scope:'fixture',trackId:t.id,sourcePath:t.id,available:true,track:t})),onOpen:noop,onSelect:noop,onPlay:noop},isOpen:open,onOpenChange:request,tracks,currentTrackId,shuffleMode:'none',onShuffleCycle:noop,onOpenAudio:noop,onTrackSelect:noop,isOpenAudioDisabled:audioBusy},
    feedback:{onToggle:noop},
  };
  return React.createElement(PlayerSurface,{viewModel});
}
const root=ReactDOM.createRoot(document.getElementById('root'));
window.unmountFixture=()=>root.unmount();
root.render(React.createElement(React.StrictMode,null,React.createElement(AppearanceProvider,null,React.createElement(Fixture))));
`
const core = `
export const isTauri=()=>true;
export const convertFileSrc=value=>value;
export async function invoke(command,args){
  window.commands.push({command,args});
  if(command==='fonts_list_custom')return [];
  if(command==='global_shortcuts_get_settings')return structuredClone(window.shortcutSettings);
  if(command==='global_shortcuts_set_suspended'){
    window.shortcutSettings.suspended=args.suspended;
    return structuredClone(window.shortcutSettings);
  }
  if(command==='global_shortcuts_update_settings'){
    window.shortcutSettings.bindings=structuredClone(args.input.bindings);
    return structuredClone(window.shortcutSettings);
  }
  throw new Error('unexpected IPC '+command);
}
`
const html = (await (await fetch(origin)).text()).replace(/src="\/src\/[^\"]+"/, 'src="/__local_search_fixture.js"')
const browser = await chromium.launch({headless:true,channel:process.env.SPMUSIC_BROWSER_CHANNEL || 'msedge'})
console.log('BROWSER', browser.version())
let passed = 0
async function open(manyTracks=false) {
  const page = await browser.newPage({viewport:{width:1280,height:900},reducedMotion:'reduce'})
  const errors = []
  page.on('pageerror', error => {errors.push(error.message);console.log('PAGEERROR',error.message)})
  await page.addInitScript(() => {
    localStorage.setItem('spmusic.playlist.layout-level.v1','7')
    window.commands=[]
    window.playedSearchSongs=[]
    window.shortcutSettings={bindings:{previous:'Ctrl+Alt+ArrowLeft',next:'Ctrl+Alt+ArrowRight',volumeUp:'Ctrl+Alt+ArrowUp',volumeDown:'Ctrl+Alt+ArrowDown',togglePlayback:'Ctrl+KeyP'},issues:[],suspended:false}
    window.keyListeners=[]
    const add=EventTarget.prototype.addEventListener, remove=EventTarget.prototype.removeEventListener
    EventTarget.prototype.addEventListener=function(type,listener,options){
      if(this===window && type==='keydown')window.keyListeners.push({listener,active:true,source:String(listener)})
      return add.call(this,type,listener,options)
    }
    EventTarget.prototype.removeEventListener=function(type,listener,options){
      if(this===window && type==='keydown')for(const entry of window.keyListeners)if(entry.listener===listener)entry.active=false
      return remove.call(this,type,listener,options)
    }
  })
  await page.route('**/@tauri-apps_api_core.js*',route=>route.fulfill({contentType:'text/javascript',body:core}))
  await page.route('**/__local_search_fixture.js',route=>route.fulfill({contentType:'text/javascript',body:fixture}))
  await page.route('**/__local_search_test*',route=>route.fulfill({contentType:'text/html',body:html}))
  await page.goto(origin+'/__local_search_test'+(manyTracks?'?manyTracks=1'+(manyTracks==='current'?'&farCurrent=1':''):''))
  await page.locator('.player-shell').waitFor()
  await page.waitForFunction(()=>window.keyListeners.some(entry=>entry.active&&entry.source.includes('searchRequestSequenceRef')))
  return {page,errors}
}
async function check(name,run,manyTracks=false){
  if(process.env.SPMUSIC_TEST_FILTER&&!name.includes(process.env.SPMUSIC_TEST_FILTER))return
  console.log('CHECK',name)
  const {page,errors}=await open(manyTracks)
  try{
    await run(page)
    assert.deepEqual(errors,[],'no unhandled page errors')
    console.log('PASS',name);passed++
  }finally{await page.close()}
}
const input=page=>page.getByRole('searchbox',{name:'聚合搜索',exact:true})
async function assertFocused(page){
  await input(page).waitFor()
  await page.waitForFunction(()=>document.activeElement===document.querySelector('.search-page input'))
}
async function dispatch(page,extra={}){
  return page.evaluate(extra=>{
    const event=new KeyboardEvent('keydown',{key:'f',code:'KeyF',ctrlKey:true,bubbles:true,cancelable:true,...extra})
    window.dispatchEvent(event)
    return event.defaultPrevented
  },extra)
}
try{
  await check('Ctrl+F opens independent search, preserves its query and returns without changing the source page',async page=>{
    assert.equal(await dispatch(page),true)
    await assertFocused(page)
    await input(page).fill('Beta')
    await page.waitForFunction(()=>document.querySelectorAll('.search-songs .playlist-card').length===1)
    assert.equal(await page.locator('.search-songs .playlist-card').getAttribute('data-playlist-track-id'),'beta')
    assert.deepEqual(await page.evaluate(()=>window.playlistRequests),[])
    await page.keyboard.press('Control+f')
    await page.locator('.search-page').waitFor({state:'hidden'})
    await page.keyboard.press('Control+f')
    await assertFocused(page)
    assert.equal(await input(page).inputValue(),'Beta')
    assert.deepEqual(await input(page).evaluate(node=>({start:node.selectionStart,end:node.selectionEnd})),{start:0,end:4},'reopened search selects preserved query')
    await page.keyboard.type('Alpha')
    assert.equal(await input(page).inputValue(),'Alpha','typing replaces selected query')
    await page.waitForFunction(()=>document.querySelector('.search-songs .playlist-card')?.getAttribute('data-playlist-track-id')==='alpha')
    await page.keyboard.press('Control+f')
    await page.locator('.search-page').waitFor({state:'hidden'})
    await page.keyboard.press('Control+f')
    await assertFocused(page)
    assert.deepEqual(await input(page).evaluate(node=>({value:node.value,start:node.selectionStart,end:node.selectionEnd})),{value:'Alpha',start:0,end:5})
    await page.keyboard.press('Backspace')
    assert.equal(await input(page).inputValue(),'','Backspace clears selected query in one keystroke')
    await input(page).fill('Gamma')
    await page.waitForFunction(()=>document.querySelector('.search-songs .playlist-card')?.getAttribute('data-playlist-track-id')==='gamma')
    await page.keyboard.press('Control+f')
    await page.locator('.search-page').waitFor({state:'hidden'})
    await page.keyboard.press('Control+f')
    await assertFocused(page)
    assert.deepEqual(await input(page).evaluate(node=>({value:node.value,start:node.selectionStart,end:node.selectionEnd})),{value:'Gamma',start:0,end:5})
    await page.keyboard.press('Delete')
    assert.equal(await input(page).inputValue(),'','Delete clears selected query in one keystroke')
    await page.locator('.playlist-playback-dock').getByRole('button',{name:'搜索',exact:true}).click()
    await page.locator('.search-page').waitFor({state:'hidden'})
  })
  await check('Ctrl+F restores and selects last search query across reload and respects clearing',async page=>{
    const waitReady=async()=>{
      await page.locator('.player-shell').waitFor()
      await page.waitForFunction(()=>window.keyListeners.some(entry=>entry.active&&entry.source.includes('searchRequestSequenceRef')))
    }
    await page.keyboard.press('Control+f')
    await assertFocused(page)
    await input(page).fill('Beta')
    await page.waitForFunction(()=>document.querySelector('.search-songs .playlist-card')?.getAttribute('data-playlist-track-id')==='beta')
    await page.reload()
    await waitReady()
    await page.keyboard.press('Control+f')
    await assertFocused(page)
    assert.deepEqual(await input(page).evaluate(node=>({value:node.value,start:node.selectionStart,end:node.selectionEnd})),{value:'Beta',start:0,end:4},'reloaded app preserves and selects last search query')
    await page.waitForFunction(()=>document.querySelector('.search-songs .playlist-card')?.getAttribute('data-playlist-track-id')==='beta')
    await page.keyboard.type('Alpha')
    assert.equal(await input(page).inputValue(),'Alpha')
    await page.waitForFunction(()=>document.querySelector('.search-songs .playlist-card')?.getAttribute('data-playlist-track-id')==='alpha')
    await page.reload()
    await waitReady()
    await page.keyboard.press('Control+f')
    await assertFocused(page)
    assert.deepEqual(await input(page).evaluate(node=>({value:node.value,start:node.selectionStart,end:node.selectionEnd})),{value:'Alpha',start:0,end:5})
    await page.keyboard.press('Backspace')
    assert.equal(await input(page).inputValue(),'')
    await page.reload()
    await waitReady()
    await page.keyboard.press('Control+f')
    await assertFocused(page)
    assert.equal(await input(page).inputValue(),'','cleared search query stays empty across reload')
  })
  await check('ArrowDown/ArrowUp navigate between search bar and results, accelerate on hold, and Enter plays selected song',async page=>{
    await page.keyboard.press('Control+f')
    await assertFocused(page)
    await input(page).fill('Scroll')
    await page.waitForFunction(()=>document.querySelectorAll('.search-songs [data-song-key]').length>10)
    await page.keyboard.press('ArrowDown')
    await page.waitForFunction(()=>document.activeElement?.getAttribute('data-playlist-track-id')==='scroll-0')
    await page.keyboard.press('ArrowUp')
    await assertFocused(page)
    assert.deepEqual(await input(page).evaluate(node=>({value:node.value,start:node.selectionStart,end:node.selectionEnd})),{value:'Scroll',start:0,end:6},'ArrowUp from first song returns to search input with query selected')
    await page.keyboard.press('ArrowDown')
    await page.waitForFunction(()=>document.activeElement?.getAttribute('data-playlist-track-id')==='scroll-0')
    const readScrollIndex=async()=>{
      await page.waitForFunction(()=>document.activeElement?.hasAttribute('data-playlist-track-id'))
      return page.evaluate(()=>{
        const id=document.activeElement?.getAttribute('data-playlist-track-id')||''
        const match=id.match(/^scroll-(\d+)$/)
        return match?Number(match[1]):null
      })
    }
    await page.keyboard.down('ArrowDown')
    await page.waitForTimeout(450)
    const earlyIdx=await readScrollIndex()
    await page.waitForTimeout(550)
    const midIdx=await readScrollIndex()
    await page.waitForTimeout(550)
    const lateIdx=await readScrollIndex()
    await page.keyboard.up('ArrowDown')
    await page.waitForFunction(()=>document.activeElement?.hasAttribute('data-playlist-track-id'))
    const settledIdx=await readScrollIndex()
    assert(earlyIdx!==null&&midIdx!==null&&lateIdx!==null&&settledIdx!==null,'sampled indices are valid: '+JSON.stringify({earlyIdx,midIdx,lateIdx,settledIdx}))
    const earlyDelta=earlyIdx-0
    const midDelta=midIdx-earlyIdx
    const lateDelta=lateIdx-midIdx
    assert(earlyIdx>=1,'hold begins advancing smoothly: earlyIdx='+earlyIdx)
    assert(midIdx>earlyIdx&&lateIdx>midIdx,'hold continues advancing monotonically: '+JSON.stringify({earlyIdx,midIdx,lateIdx}))
    assert(lateDelta>earlyDelta,'hold acceleration ramps up smoothly over time: '+JSON.stringify({earlyDelta,midDelta,lateDelta}))
    await page.waitForTimeout(150)
    assert.equal(await readScrollIndex(),settledIdx,'releasing ArrowDown stops navigation immediately without coasting')
    const jumped=await page.evaluate(()=>{
      const el=document.activeElement
      const rect=el.getBoundingClientRect()
      const panelRect=document.querySelector('.search-page').getBoundingClientRect()
      const dock=document.querySelector('.playlist-playback-dock:not([data-dock-superseded])')
      const dockTop=dock?dock.getBoundingClientRect().top:panelRect.bottom
      return {id:el.getAttribute('data-playlist-track-id'),top:rect.top,bottom:rect.bottom,panelTop:panelRect.top,dockTop}
    })
    assert(jumped.top>=jumped.panelTop&&jumped.bottom<=jumped.dockTop,'accelerated focus target sits inside safe visible viewport above dock: '+JSON.stringify(jumped))
    await page.keyboard.down('ArrowUp')
    await page.waitForFunction(()=>document.activeElement===document.querySelector('.search-page input')||document.activeElement?.getAttribute('data-playlist-track-id')==='scroll-0')
    await page.keyboard.up('ArrowUp')
    if(await page.evaluate(()=>document.activeElement?.getAttribute('data-playlist-track-id')==='scroll-0')){
      await page.keyboard.press('ArrowUp')
    }
    await assertFocused(page)
    await page.keyboard.press('ArrowDown')
    await page.waitForFunction(()=>document.activeElement?.getAttribute('data-playlist-track-id')==='scroll-0')
    await page.keyboard.press('ArrowDown')
    await page.waitForFunction(()=>document.activeElement?.getAttribute('data-playlist-track-id')==='scroll-1')
    await page.keyboard.press('Enter')
    await page.waitForFunction(()=>window.playedSearchSongs.length===1)
    assert.deepEqual(await page.evaluate(()=>window.playedSearchSongs),[{scope:'fixture',trackId:'scroll-1',count:120}])
    assert.equal(await page.evaluate(()=>document.activeElement!==document.body&&Boolean(document.querySelector('.search-page')?.contains(document.activeElement))),true,'focus stays inside search page during audio loading lock')
    await page.waitForFunction(()=>{
      const el=document.activeElement
      return el?.getAttribute('data-playlist-track-id')==='scroll-1'&&!el.hasAttribute('disabled')
    })
    assert.equal(await page.locator('[data-search-focus-hold="true"]').count(),0,'focus-hold mark clears once button regains focus')
    await page.evaluate(()=>{
      document.activeElement?.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',code:'Enter',repeat:true,bubbles:true,cancelable:true}))
    })
    assert.equal(await page.evaluate(()=>window.playedSearchSongs.length),1,'repeated Enter does not double-play')
    await page.keyboard.press('ArrowDown')
    await page.waitForFunction(()=>document.activeElement?.getAttribute('data-playlist-track-id')==='scroll-2')
    await page.keyboard.press('Enter')
    await page.waitForFunction(()=>window.playedSearchSongs.length===2)
    await page.waitForFunction(()=>{
      const el=document.activeElement
      return el?.getAttribute('data-playlist-track-id')==='scroll-2'&&!el.hasAttribute('disabled')
    })
    assert.equal(await page.evaluate(()=>window.playedSearchSongs[1].trackId),'scroll-2')
    await page.keyboard.press('ArrowDown')
    await page.waitForFunction(()=>document.activeElement?.getAttribute('data-playlist-track-id')==='scroll-3')
    await page.keyboard.press('Enter')
    await page.waitForFunction(()=>window.playedSearchSongs.length===3)
    await page.keyboard.press('ArrowDown')
    await page.waitForFunction(()=>{
      const el=document.activeElement
      return el?.getAttribute('data-playlist-track-id')==='scroll-4'&&!el.hasAttribute('disabled')
    })
    await page.keyboard.press('Enter')
    await page.waitForFunction(()=>window.playedSearchSongs.length===4)
    assert.deepEqual(await page.evaluate(()=>window.playedSearchSongs.map(item=>item.trackId)),['scroll-1','scroll-2','scroll-3','scroll-4'])
  },true)
  await check('unrelated combinations and repeat events do not open search; source list survives a round trip',async page=>{
    for(const event of [{ctrlKey:false},{altKey:true},{shiftKey:true},{metaKey:true},{repeat:true},{isComposing:true},{key:'g',code:'KeyG'}]) assert.equal(await dispatch(page,event),false)
    assert.equal(await page.locator('.search-page').isVisible(),false)
    await page.evaluate(()=>window.setPlaylistOpen(true))
    await page.locator('.playlist-panel').waitFor()
    await page.keyboard.press('Control+f');await assertFocused(page)
    await page.keyboard.press('Control+f')
    await page.locator('.search-page').waitFor({state:'hidden'})
    assert.equal(await page.locator('.playlist-panel').isVisible(),true)
    assert.deepEqual(await page.evaluate(()=>window.playlistRequests),[])
  })
  await check('settings and recording own Ctrl+F; modal events are not hijacked',async page=>{
    await page.getByRole('button',{name:'设置',exact:true}).click()
    await page.locator('.player-settings').getByText('行为',{exact:true}).click()
    await page.getByRole('button',{name:'全局快捷键',exact:true}).click()
    assert.equal(await dispatch(page),true,'window-target shortcut routes to settings')
    const settingsInput = page.locator('.settings-search input')
    await settingsInput.fill('音频')
    await page.keyboard.press('Control+f')
    assert.deepEqual(await settingsInput.evaluate(el=>[el===document.activeElement,el.selectionStart,el.selectionEnd]),[true,0,2])
    assert.equal(await page.locator('.search-page:visible').count(),0)
    await page.keyboard.press('Escape')
    await settingsInput.waitFor({state:'hidden'})
    assert.deepEqual(await page.evaluate(()=>window.playlistRequests),[])
    await page.locator('#shortcut-next').click()
    await page.getByText('请按快捷键组合，Esc 取消；录制期间全局快捷键已暂停。',{exact:true}).waitFor()
    await page.keyboard.press('Control+f')
    await page.waitForFunction(()=>!window.shortcutSettings.suspended)
    await page.waitForFunction(()=>document.activeElement?.id==='shortcut-next')
    assert.equal(await page.locator('#shortcut-next').innerText(),'Ctrl + F','recording receives Ctrl+F')
    assert.deepEqual(await page.evaluate(()=>window.playlistRequests),[])
    assert.equal(await page.locator('.playlist-panel').count(),0)
  })
  await check('capture gate alone and consumed events suppress local search',async page=>{
    await page.evaluate(()=>window.suspendCapture(true))
    assert.equal(await dispatch(page),false)
    assert.deepEqual(await page.evaluate(()=>window.playlistRequests),[])
    await page.evaluate(()=>window.suspendCapture(false))
    // Exercise the role-based modal guard independently of the settings page.
    const prevented=await page.evaluate(()=>{
      const modal=document.createElement('div');modal.setAttribute('role','alertdialog')
      const target=document.createElement('textarea');modal.append(target);document.body.append(modal)
      const event=new KeyboardEvent('keydown',{key:'f',code:'KeyF',ctrlKey:true,bubbles:true,cancelable:true})
      target.dispatchEvent(event);modal.remove();return event.defaultPrevented
    })
    assert.equal(prevented,false)
    assert.deepEqual(await page.evaluate(()=>window.playlistRequests),[])
    const handled=await page.evaluate(()=>{
      const event=new KeyboardEvent('keydown',{key:'f',code:'KeyF',ctrlKey:true,bubbles:true,cancelable:true})
      event.preventDefault();window.dispatchEvent(event);return event.defaultPrevented
    })
    assert.equal(handled,true)
    assert.deepEqual(await page.evaluate(()=>window.playlistRequests),[])
    assert.equal(await dispatch(page),true)
    await assertFocused(page)
    assert.equal(await page.evaluate(()=>window.commands.some(command=>command.command==='global_shortcuts_update_settings')),false,'local search never updates native bindings')
  })
  await check('StrictMode has one local listener and unmount releases it',async page=>{
    const listeners=await page.evaluate(()=>window.keyListeners.filter(entry=>entry.source.includes('searchRequestSequenceRef')).map(entry=>entry.active))
    assert.equal(listeners.filter(Boolean).length,1)
    assert.ok(listeners.includes(false),'StrictMode first mount cleaned')
    await page.keyboard.press('Control+f');await assertFocused(page)
    assert.deepEqual(await page.evaluate(()=>window.playlistRequests),[])
    await page.evaluate(()=>window.unmountFixture())
    assert.equal(await page.evaluate(()=>window.keyListeners.filter(entry=>entry.active&&entry.source.includes('searchRequestSequenceRef')).length),0)
    assert.equal(await dispatch(page),false)
    assert.deepEqual(await page.evaluate(()=>window.playlistRequests),[])
  })
  console.log('LOCAL_SEARCH_RESULT',passed,'passed; real player/list UI, fixture audio and settings IPC')
}finally{await browser.close()}
