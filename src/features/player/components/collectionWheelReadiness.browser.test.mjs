// Shared song/collection windows used by library categories, folders, search and bookmarks.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.SPMUSIC_PLAYWRIGHT || 'playwright')
const origin = process.env.SPMUSIC_TEST_ORIGIN || 'http://127.0.0.1:5173'
const entry = await (await fetch(origin + '/src/main.tsx')).text()
const dependency = name => {
  const match = entry.match(new RegExp('"(/node_modules/\\.vite/deps/' + name.replaceAll('.', '\\.') + '[^"\\n]*)"'))
  assert(match, 'resolve ' + name)
  return match[1]
}
const service = (await (await fetch(origin + '/src/features/player/services/audioCommands.ts')).text())
  .replace(/import \{ convertFileSrc, invoke \} from [^;]+;/,
    'const invoke=(...args)=>window.backendInvoke(...args);const convertFileSrc=path=>path;')
assert(service.includes('window.backendInvoke'))
const fixture = `
import React from '${dependency('react.js')}';
import ReactDOM from '${dependency('react-dom_client.js')}';
import {createAllSongsCoverStore,disposeAllSongsCoverStore,useAllSongsWindow,useCollectionCoverUrl} from '/src/features/player/hooks/useAllSongsWindow.ts';
import {useAllSongsRenderWindow} from '/src/features/player/hooks/useAllSongsRenderWindow.ts';
import {useAlbumRenderWindow} from '/src/features/player/hooks/useAlbumRenderWindow.ts';
import {PLAYLIST_SONG_LAYOUTS} from '/src/features/player/model/playlistSongLayouts.ts';
const config=Object.fromEntries(new URLSearchParams(location.search));
const count=Number(config.count||600),columns=Number(config.columns||3),height=Number(config.height||180);
const track=i=>({key:'item-'+i,trackId:'track-'+i,sourcePath:'/audio/'+i+'.flac',available:true});
const items=Array.from({length:count},(_,i)=>config.kind==='folder'?{kind:'folder',key:'item-'+i,rootPath:'/music',directoryPath:'/music/'+i,available:true}:config.kind==='collection'?{kind:'track-candidates',key:'item-'+i,candidates:[track(i)],available:true}:track(i));
window.reads=[];window.active=0;window.store=createAllSongsCoverStore();
window.backendInvoke=async(command,args)=>{
 if(command==='audio_begin_playlist_cover_window')return 1;
 if(command==='audio_load_track_thumbnail'||command==='audio_load_folder_thumbnail'){
  window.active++;window.reads.push(args.input);await new Promise(resolve=>setTimeout(resolve,12));
  const bytes=new Uint8Array(44),view=new DataView(bytes.buffer);bytes.set([83,80,88,82]);view.setUint16(4,1,true);view.setUint16(6,40,true);
  for(const [offset,value] of [[8,1],[12,1],[16,4],[20,1],[24,4],[32,1],[36,1]])view.setUint32(offset,value,true);
  bytes.set([50,120,200,255],40);window.active--;return bytes;
 }
 throw Error('Unexpected command '+command);
};
function Card({item}){const src=useCollectionCoverUrl(window.store,item);return React.createElement('div',{'data-song-key':item.key,className:'card'},src?React.createElement('img',{src}):null,item.key)}
const layout={...PLAYLIST_SONG_LAYOUTS[2],columns};
function Content({panel,list,space,range}){
 const rendered=React.useMemo(()=>items.slice(range.first,range.end),[range.first,range.end]);
 useAllSongsWindow(items,panel,list,true,false,window.store,0,rendered);
 return React.createElement('section',{id:'panel',ref:panel},React.createElement('div',{id:'space',ref:space,style:range.spaceStyle},React.createElement('div',{id:'list',ref:list,style:{...range.gridStyle,gridTemplateColumns:'repeat('+columns+', 80px)'}},rendered.map(item=>React.createElement(Card,{key:item.key,item})))));
}
function Songs(){const panel=React.useRef(null),list=React.useRef(null),space=React.useRef(null);const range=useAllSongsRenderWindow(items.length,layout,panel,list,space,false);return React.createElement(Content,{panel,list,space,range})}
function Collections(){const panel=React.useRef(null),list=React.useRef(null),space=React.useRef(null);const range=useAlbumRenderWindow(items.length,2,panel,list,space,{threshold:24});return React.createElement(Content,{panel,list,space,range})}
document.documentElement.style.setProperty('--row-height',height+'px');
const root=ReactDOM.createRoot(document.getElementById('root'));root.render(React.createElement(config.kind==='song'?Songs:Collections));
window.dispose=()=>{root.unmount();disposeAllSongsCoverStore(window.store)};
`
const html = `<html><head><style>body{margin:0}#panel{height:600px;width:1200px;overflow:auto;position:relative}#list{display:grid;gap:20px}.card{height:var(--row-height);box-sizing:border-box}img{width:40px;height:40px}</style></head><body><div id="root"></div><script type="module" src="/__collection_ready_fixture.js"></script></body></html>`
const browser = await chromium.launch({headless:true,channel:'msedge'})
try {
  for (const spec of [
    {kind:'song',columns:3,height:180},
    {kind:'song',columns:11,height:44},
    {kind:'song',columns:2,height:180,count:80},
    {kind:'collection',columns:3,height:240},
    {kind:'folder',columns:2,height:76},
  ]) {
    const page = await browser.newPage({viewport:{width:1280,height:900}})
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.route('**/src/features/player/services/audioCommands.ts*', route => route.fulfill({contentType:'text/javascript',body:service}))
    await page.route('**/__collection_ready_fixture.js', route => route.fulfill({contentType:'text/javascript',body:fixture}))
    await page.route('**/__collection_ready?*', route => route.fulfill({contentType:'text/html',body:html}))
    await page.goto(origin + '/__collection_ready?' + new URLSearchParams(spec))
    for (const direction of [1,1,-1]) {
      // Demand must prepare the complete future viewport while it is offscreen.
      // Checking expected IDs also catches holes caused by a too-small DOM window.
      await page.waitForFunction(({direction,spec}) => {
        const panel=document.querySelector('#panel'),list=document.querySelector('#list')
        if(!panel||!list)return false
        const stride=spec.height+20,top=Math.max(0,panel.scrollTop+direction*stride*5)
        const first=Math.floor(top/stride)*spec.columns
        const end=Math.min(spec.count||600,Math.ceil((top+600)/stride)*spec.columns)
        for(let i=first;i<end;i++){
          const image=list.querySelector('[data-song-key="item-'+i+'"] img')
          if(!image?.complete||!image.naturalWidth)return false
        }
        return true
      },{direction,spec})
      const result = await page.evaluate(async ({direction,spec}) => {
        const panel=document.querySelector('#panel')
        panel.scrollTop+=direction*(spec.height+20)*5
        return new Promise(resolve=>requestAnimationFrame(()=>{
          const clip=panel.getBoundingClientRect()
          const cards=[...document.querySelectorAll('.card')]
          const visible=cards.filter(card=>{const rect=card.getBoundingClientRect();return rect.bottom>clip.top&&rect.top<clip.bottom})
          resolve({mounted:cards.length,visible:visible.length,ready:visible.every(card=>card.querySelector('img')?.complete&&card.querySelector('img')?.naturalWidth>0)})
        }))
      },{direction,spec})
      assert(result.visible>0&&result.ready,JSON.stringify({spec,direction,result}))
      // Visible rows plus six rows per side, with at most two partial boundary rows.
      const bound=(Math.ceil(600/(spec.height+20))+14)*spec.columns
      assert(result.mounted<= (spec.count===80?80:bound),'mount count follows actual columns and a six-row buffer')
    }
    await page.waitForFunction(spec=>{
      const clip=document.querySelector('#panel').getBoundingClientRect(),margin=(spec.height+20)*6
      return window.active===0&&[...document.querySelectorAll('.card')].filter(card=>{
        const rect=card.getBoundingClientRect();return rect.bottom>clip.top-margin&&rect.top<clip.bottom+margin
      }).every(card=>card.querySelector('img')?.complete&&card.querySelector('img')?.naturalWidth>0)
    },spec)
    await page.waitForTimeout(250)
    const reads = await page.evaluate(()=>window.reads.length)
    await page.waitForTimeout(250)
    assert.equal(await page.evaluate(()=>window.reads.length),reads,'settled demand does not churn')
    await page.evaluate(()=>window.dispose())
    assert.equal(await page.evaluate(()=>window.store.cache.size),0,'dispose releases the enlarged local window')
    assert.deepEqual(errors,[])
    console.log(JSON.stringify({...spec,firstFrameReady:true,bounded:true}))
    await page.close()
  }
} finally {await browser.close()}
