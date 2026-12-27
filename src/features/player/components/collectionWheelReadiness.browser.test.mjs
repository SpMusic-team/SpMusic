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
function NestedSearch(){
 const panel=React.useRef(null),coverRoot=React.useRef(null);
 const colList=React.useRef(null),colSpace=React.useRef(null);
 const songList=React.useRef(null),songSpace=React.useRef(null);
 const [showCols,setShowCols]=React.useState(true);
 const [commits,setCommits]=React.useState(0);
 window.unmountCollections=()=>setShowCols(false);
 const colItems=React.useMemo(()=>items.slice(0,180).map(item=>({...item,key:'col-'+item.key})),[]);
 const songItems=React.useMemo(()=>items.slice(0,420).map(item=>({...item,key:'song-'+item.key})),[]);
 const colRange=useAlbumRenderWindow(showCols?colItems.length:0,2,panel,colList,colSpace,{threshold:24});
 const songRange=useAllSongsRenderWindow(songItems.length,layout,panel,songList,songSpace,false);
 React.useEffect(()=>{window.nestedCommits=(window.nestedCommits||0)+1;setCommits(c=>c+0)},[colRange.first,songRange.first]);
 const renderedCols=React.useMemo(()=>showCols?colItems.slice(colRange.first,colRange.end):[],[showCols,colItems,colRange.first,colRange.end]);
 const renderedSongs=React.useMemo(()=>songItems.slice(songRange.first,songRange.end),[songItems,songRange.first,songRange.end]);
 const allCovers=React.useMemo(()=>[...(showCols?colItems:[]),...songItems],[showCols,colItems,songItems]);
 const renderedCovers=React.useMemo(()=>[...renderedCols,...renderedSongs],[renderedCols,renderedSongs]);
 useAllSongsWindow(allCovers,panel,coverRoot,true,false,window.store,0,renderedCovers);
 return React.createElement('section',{id:'panel',ref:panel,'data-commits':commits},
  React.createElement('div',{id:'cover-root',ref:coverRoot},
   showCols?React.createElement('div',{id:'col-space',ref:colSpace,style:colRange.spaceStyle},
    React.createElement('div',{id:'col-list',ref:colList,style:{...colRange.gridStyle,gridTemplateColumns:'repeat('+columns+', 80px)'}},
     renderedCols.map(item=>React.createElement(Card,{key:item.key,item})))):null,
   React.createElement('div',{id:'song-space',ref:songSpace,style:songRange.spaceStyle},
    React.createElement('div',{id:'song-list',ref:songList,style:{...songRange.gridStyle,gridTemplateColumns:'repeat('+columns+', 80px)'}},
     renderedSongs.map(item=>React.createElement(Card,{key:item.key,item}))))));
}
document.documentElement.style.setProperty('--row-height',height+'px');
const root=ReactDOM.createRoot(document.getElementById('root'));root.render(React.createElement(config.kind==='nested'?NestedSearch:config.kind==='song'?Songs:Collections));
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
    if (!spec.count) {
      const extent = await page.locator('#panel').evaluate(panel => panel.scrollHeight)
      for (const row of [30, 12]) {
        const landing = await page.evaluate(async ({ spec, row }) => {
          const panel = document.querySelector('#panel')
          panel.scrollTop = row * (spec.height + 20)
          await new Promise(requestAnimationFrame)
          const clip = panel.getBoundingClientRect()
          const cards = [...document.querySelectorAll('.card')]
          const visible = cards.filter(card => {
            const rect = card.getBoundingClientRect()
            return rect.bottom > clip.top && rect.top < clip.bottom
          })
          return { mounted: cards.length, extent: panel.scrollHeight, keys: visible.map(card => card.dataset.songKey) }
        }, { spec, row })
        const count = Math.ceil(600 / (spec.height + 20)) * spec.columns
        assert.equal(landing.extent, extent)
        assert.deepEqual(landing.keys, Array.from({ length: count }, (_, i) => 'item-' + (row * spec.columns + i)))
        assert(landing.mounted <= count + 2 * spec.columns, 'forward and reverse jumps mount one buffer row on either side')
      }
      await page.waitForFunction(spec => {
        const cards = [...document.querySelectorAll('.card')]
        return cards.length >= (Math.ceil(600 / (spec.height + 20)) + 12) * spec.columns &&
          cards.every(card => card.querySelector('img')?.naturalWidth > 0)
      }, spec)
      const release = await page.evaluate(spec => {
        const panel = document.querySelector('#panel')
        const jump = row => {
          panel.scrollTop = row * (spec.height + 20)
          panel.dispatchEvent(new Event('scroll'))
        }
        jump(25)
        jump(40)
        window.dispatchEvent(new MouseEvent('mouseup'))
        const top = panel.getBoundingClientRect().top
        const card = [...panel.querySelectorAll('.card')].find(node => node.getBoundingClientRect().bottom > top)
        return { key: card?.dataset.songKey, fast: panel.dataset.collectionFastCount }
      }, spec)
      assert.deepEqual(release, { key: 'item-' + 40 * spec.columns, fast: undefined },
        'mouse release commits the last throttled position before the next paint')
      await page.waitForFunction(() => {
        const clip = document.querySelector('#panel').getBoundingClientRect()
        const visible = [...document.querySelectorAll('.card')].filter(card => {
          const rect = card.getBoundingClientRect()
          return rect.bottom > clip.top && rect.top < clip.bottom
        })
        return visible.length > 0 && visible.every(card => card.querySelector('img')?.naturalWidth > 0)
      })
    }
    await page.evaluate(()=>window.dispose())
    assert.equal(await page.evaluate(()=>window.store.cache.size),0,'dispose releases the enlarged local window')
    assert.deepEqual(errors,[])
    console.log(JSON.stringify({...spec,firstFrameReady:true,bounded:true}))
    await page.close()
  }
  // Nested multi-grid search-like fixture: panelRef != coverRootRef, two virtualized grids.
  // Verify fast same-direction scrollbar drag sets collectionFastCount, pauses cover reads,
  // throttles rapid scroll commits, safely decrements when one grid unmounts mid-drag, and wakes after settle.
  {
    const spec = { kind: 'nested', columns: 3, height: 180 }
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.route('**/src/features/player/services/audioCommands.ts*', route => route.fulfill({ contentType: 'text/javascript', body: service }))
    await page.route('**/__collection_ready_fixture.js', route => route.fulfill({ contentType: 'text/javascript', body: fixture }))
    await page.route('**/__collection_ready?*', route => route.fulfill({ contentType: 'text/html', body: html }))
    await page.goto(origin + '/__collection_ready?' + new URLSearchParams(spec))
    await page.waitForFunction(() => window.active === 0 && document.querySelectorAll('.card img').length > 0 && [...document.querySelectorAll('.card img')].every(img => img.complete && img.naturalWidth > 0))
    const dragResult = await page.evaluate(async () => {
      const panel = document.querySelector('#panel')
      const readsBefore = window.reads.length
      window.nestedCommits = 0
      const stride = 200
      for (let i = 1; i <= 10; i++) {
        panel.scrollTop = i * stride * 6
        panel.dispatchEvent(new Event('scroll'))
        await new Promise(resolve => setTimeout(resolve, 8))
      }
      const mid = {
        fastCount: panel.dataset.collectionFastCount ?? null,
        colFast: document.querySelector('#col-list')?.dataset.scrollingFast ?? null,
        songFast: document.querySelector('#song-list')?.dataset.scrollingFast ?? null,
        readsDuring: window.reads.length - readsBefore,
        commitsDuring: window.nestedCommits,
      }
      // Unmount one grid mid-drag; fastCount must decrement safely and not stick at 2.
      window.unmountCollections()
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      const afterUnmount = {
        fastCount: panel.dataset.collectionFastCount ?? null,
        colExists: Boolean(document.querySelector('#col-list')),
        songFast: document.querySelector('#song-list')?.dataset.scrollingFast ?? null,
      }
      await new Promise(resolve => setTimeout(resolve, 200))
      const afterSettle = {
        fastCount: panel.dataset.collectionFastCount ?? null,
        songFast: document.querySelector('#song-list')?.dataset.scrollingFast ?? null,
      }
      return { mid, afterUnmount, afterSettle }
    })
    assert.equal(dragResult.mid.colFast, 'true', JSON.stringify(dragResult))
    assert.equal(dragResult.mid.songFast, 'true', JSON.stringify(dragResult))
    assert.equal(dragResult.mid.fastCount, '2', JSON.stringify(dragResult))
    assert.equal(dragResult.mid.readsDuring, 0, 'nested coverRootRef pauses intermediate cover reads during fast drag: ' + JSON.stringify(dragResult))
    assert(dragResult.mid.commitsDuring < 10, 'same-direction fast scrollbar drag is throttled instead of committing every 8ms: ' + JSON.stringify(dragResult))
    assert.equal(dragResult.afterUnmount.colExists, false, JSON.stringify(dragResult))
    assert.equal(dragResult.afterUnmount.fastCount, '1', 'unmounting one grid mid-drag decrements collectionFastCount: ' + JSON.stringify(dragResult))
    assert.equal(dragResult.afterSettle.fastCount, null, 'settling clears collectionFastCount cleanly: ' + JSON.stringify(dragResult))
    assert.equal(dragResult.afterSettle.songFast, null, JSON.stringify(dragResult))
    await page.waitForFunction(() => {
      const clip = document.querySelector('#panel').getBoundingClientRect()
      const visible = [...document.querySelectorAll('.card')].filter(card => {
        const rect = card.getBoundingClientRect()
        return rect.bottom > clip.top && rect.top < clip.bottom
      })
      return visible.length > 0 && visible.every(card => card.querySelector('img')?.complete && card.querySelector('img')?.naturalWidth > 0)
    })
    await page.evaluate(() => window.dispose())
    assert.deepEqual(errors, [])
    console.log(JSON.stringify({ ...spec, nestedFastDragPaused: true, throttled: true, unmountSafe: true }))
    await page.close()
  }
} finally {await browser.close()}
