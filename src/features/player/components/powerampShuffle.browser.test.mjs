// Independent Playwright acceptance test for Poweramp-aligned reversible shuffle playback.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const { chromium } = createRequire(import.meta.url)(process.env.SPMUSIC_PLAYWRIGHT || 'playwright')
const origin = process.env.SPMUSIC_TEST_ORIGIN || 'http://127.0.0.1:5173'
const entry = await (await fetch(origin + '/src/main.tsx')).text()
const dependency = (name) => {
  const match = entry.match(new RegExp('"(/node_modules/\\.vite/deps/' + name.replaceAll('.', '\\.') + '[^"\\n]*)"'))
  assert(match, 'resolve ' + name)
  return match[1]
}
const service = (await (await fetch(origin + '/src/features/player/services/audioCommands.ts')).text())
  .replace(/import \{ convertFileSrc, invoke \} from [^;]+;/, 'const invoke=(...args)=>window.backendInvoke(...args);const convertFileSrc=path=>path;')
  .replace(/import \{ listen \} from [^;]+;/, 'const listen=async(name,callback)=>{(window.listeners??={})[name]=callback;return ()=>{if(window.listeners[name]===callback)delete window.listeners[name]};};')
assert(service.includes('window.backendInvoke'))
const realSurface = await (await fetch(origin + '/src/features/player/components/PlayerSurface.tsx')).text()
const surface = `import React from '${dependency('react.js')}';import {PlayerSurface as Surface} from '/__poweramp_shuffle_surface.js';export function PlayerSurface(props){window.vm=props.viewModel;return React.createElement(Surface,props)}`
const fixture = `
import React from '${dependency('react.js')}';import ReactDOM from '${dependency('react-dom_client.js')}';
import {AppearanceProvider} from '/src/features/appearance/components/AppearanceProvider.tsx';
import {PlayerShell} from '/src/features/player/components/PlayerShell.tsx';import '/src/index.css';
import {Toaster} from '/src/components/ui/sonner.tsx';
window.calls=[];window.pendingSummaries=[];window.pendingLoads=[];const scenario=new URLSearchParams(location.search).get('scenario');let generation=0,current=null,state={phase:'idle',generation:null,currentTrackId:null,positionMs:0,durationMs:null,volume:.5,error:null,transportTransition:null,transportSettledRequestId:null};
const descriptor=(group,i)=>({id:group+'-'+i,sourcePath:'/audio/'+group+'/'+String(i).padStart(2,'0')+'.flac',fileName:String(i).padStart(2,'0')+'.flac',available:true});
const countFor=(group)=>scenario==='small'||scenario==='small-only'?(group==='c'?3:8):scenario==='categories'?2:scenario==='artists'?(group==='a'?5:0):(group==='c'?12:8);
const lists=Object.fromEntries(['a','b','c','d','e'].map(group=>[group,{directoryPath:'/audio/'+group,directoryName:'List '+group,sourceKind:group==='c'||group==='d'||group==='e'?'m3u8':'folder',sourcePath:(group==='c'||group==='d'||group==='e'?'/lists/'+group+'.m3u8':'/audio/'+group),sourceName:'List '+group,selectedIndex:0,...(group==='c'||group==='d'||group==='e'?{}:{directoryPaths:['/audio/'+group]}),tracks:Array.from({length:countFor(group)},(_,i)=>descriptor(group,i))}]));
const byPath=new Map(Object.values(lists).flatMap(list=>list.tracks).map(track=>[track.sourcePath,track]));
const artistFixtures=[
  {title:'do you need me?',artist:'-Prey',album:'do you need me?'},
  {title:'Lie',artist:'CNBLUE',album:'392'},
  {title:'Love',artist:'CNBLUE',album:'392'},
  {title:'Time is Over',artist:'CNBLUE',album:'Code Name Blue'},
  {title:'In My Head',artist:'CNBLUE',album:'Code Name Blue'},
];
const title=d=>{
  if(scenario==='artists')return artistFixtures[Number(d.id.slice(2))]?.title??'Track '+d.id;
  return d.id.startsWith('c-')?'Playlist '+d.id.slice(2):'Track '+d.id;
};
const artistCoverUrl='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128"><rect width="128" height="128" fill="#46e"/></svg>');
const track=path=>{const d=byPath.get(path);if(!d)throw Error('Unknown path '+path);const artistMeta=scenario==='artists'?artistFixtures[Number(d.id.slice(2))]:null;const album=artistMeta?artistMeta.album:scenario==='singles'?'Album '+d.id:d.id[0];const artist=artistMeta?artistMeta.artist:'Artist';return {...d,durationMs:180000,metadata:{title:title(d),artist,album,albumArtist:null,genre:null,year:null,trackNumber:null,discNumber:null,comment:null,lyrics:null,audioFormat:null,coverArt:scenario==='artists'?{mimeType:'image/svg+xml',dataUrl:artistCoverUrl,filePath:null}:null}}};
window.finish=()=>{state={...state,phase:'ended',positionMs:180000};window.endedAt=performance.now()};
window.backendInvoke=async(command,args)=>{
 const input=args?.input;window.calls.push({command,input,args,time:performance.now()});
 if(command==='library_get_playlists')return scenario==='categories'?[lists.c,lists.d,lists.e]:scenario==='artists'?[]:[lists.c];
 if(command==='library_get_folders'){const folderPaths=scenario==='small-only'?[]:scenario==='artists'?['/audio/a']:['/audio/a','/audio/b'];return {revision:0,roots:folderPaths.map(path=>({path,selected:true,directoryRules:[]}))};}
 if(command==='library_scan_folder')return lists[args.path.split('/').at(-1)];
 if(command==='library_warm_cover_thumbnails')return {attempted:input.paths.length,computed:0,persisted:0,warmed:0,skipped:input.paths.length,failed:0,cancelled:false};
 if(command==='library_cancel_cover_warmup')return null;
 if(command==='audio_get_state')return {...state};
 if(command==='audio_get_current_track')return current;
 if(command==='audio_get_output_info')return null;
 if(command==='audio_load_file'||command==='audio_load_and_play'){
  current=track(input.path);state={...state,phase:command==='audio_load_file'?'ready':'playing',generation:++generation,currentTrackId:current.id,durationMs:180000,positionMs:0};
  if(command==='audio_load_file')return current;
  const result={requestId:input.requestId,generation,trackId:current.id,fileName:current.fileName,state:{...state}},details=current;
  setTimeout(()=>window.listeners?.audio_track_details_changed?.({payload:{kind:'ready',requestId:input.requestId,generation:result.generation,track:details}}),0);return result;
 }
 if(command==='audio_hydrate_track')return track(input.path);
 if(command==='audio_probe_playlist_track_summaries')return input.paths.map(sourcePath=>{const t=track(sourcePath);return {sourcePath,summary:{title:t.metadata.title,artist:t.metadata.artist,album:t.metadata.album,albumArtist:null,bitDepth:24,sampleRateHz:96000,bitrateKbps:null,codec:'FLAC'},error:null}});
 if(command==='audio_probe_playlist_durations')return input.paths.map(sourcePath=>({sourcePath,durationMs:180000,error:null}));
 if(command==='audio_begin_playlist_cover_window')return 1;
 if(command==='audio_probe_playlist_cover'){const d=byPath.get(input.path);return {id:d.id,sourcePath:d.sourcePath,coverArt:null}}
 if(command==='audio_load_track_thumbnail'||command==='audio_load_playlist_cover_pixels'){
  if(scenario!=='artists')return new Uint8Array(0);
  const bytes=new Uint8Array(44),view=new DataView(bytes.buffer);bytes.set([83,80,88,82]);view.setUint16(4,1,true);view.setUint16(6,40,true);view.setUint32(8,1,true);view.setUint32(12,1,true);view.setUint32(16,4,true);view.setUint32(20,1,true);view.setUint32(24,4,true);view.setUint32(32,1,true);view.setUint32(36,1,true);bytes.set([255,0,0,255],40);return bytes;
 }
 if(command==='audio_transition_playback'||command==='audio_play'||command==='audio_pause'){state={...state,phase:command==='audio_pause'?'paused':input?.target??'playing',transportSettledRequestId:input?.requestId??null};return {...state}}
 if(command==='audio_seek'){state={...state,positionMs:input.positionMs};return {...state}}
 if(command==='audio_set_volume'){state={...state,volume:input.volume};return {...state}}
 if(command==='audio_list_folder_tracks')return lists[input.selectedPath.split('/')[2]];
 throw Error('Unexpected native command '+command);
};
ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(AppearanceProvider,null,React.createElement(PlayerShell),React.createElement(Toaster)));
`
const html = (await (await fetch(origin)).text()).replace(/src="\/src\/[^"]+"/, 'src="/__poweramp_shuffle_fixture.js"')
const browser = await chromium.launch({
  headless: true,
  channel: process.env.SPMUSIC_BROWSER_CHANNEL || 'msedge',
  args: ['--disable-features=LocalNetworkAccessChecks,LocalNetworkAccessChecksWebSockets'],
})
let passed = 0
const failures = []

async function check(name, run, repeat = 'list-loop', shuffle = 'none', scenario = '', reducedMotion = 'reduce') {
  const page = await browser.newPage({ viewport: { width: 1300, height: 900 }, reducedMotion })
  page.setDefaultTimeout(15000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.addInitScript(({ repeat, shuffle }) => {
    if (sessionStorage.getItem('__poweramp_shuffle_init')) return
    sessionStorage.setItem('__poweramp_shuffle_init', '1')
    localStorage.setItem('spmusic.player.repeat-mode.v1', repeat)
    localStorage.setItem('spmusic.player.shuffle-mode.v1', shuffle)
    localStorage.setItem('spmusic.all-songs.layout-level.v1', '7')
    localStorage.setItem('spmusic.playlist.layout-level.v1', '7')
  }, { repeat, shuffle })
  await page.route('**/src/features/player/services/audioCommands.ts*', (route) => route.fulfill({ contentType: 'text/javascript', body: service }))
  await page.route('**/src/features/player/components/PlayerSurface.tsx*', (route) => route.fulfill({ contentType: 'text/javascript', body: surface }))
  await page.route('**/__poweramp_shuffle_surface.js', (route) => route.fulfill({ contentType: 'text/javascript', body: realSurface }))
  await page.route('**/__poweramp_shuffle_fixture.js', (route) => route.fulfill({ contentType: 'text/javascript', body: fixture }))
  await page.route('**/__poweramp_shuffle_test*', (route) => route.fulfill({ contentType: 'text/html', body: html }))
  try {
    await page.goto(origin + '/__poweramp_shuffle_test?' + new URLSearchParams(scenario ? { scenario } : {}))
    await page.waitForFunction((expected) => window.vm?.playlist.library.items.length === expected, scenario === 'categories' ? 5 : (scenario === 'small-only' || scenario === 'artists') ? 1 : 3)
    await run(page)
    assert.deepEqual(errors, [])
    console.log('PASS', name)
    passed += 1
  } catch (error) {
    console.log('FAIL', name, error.message)
    failures.push(name + ': ' + error.message)
  } finally {
    await page.close()
  }
}

const loads = (page) => page.evaluate(() => (window.calls ?? [])
  .filter((call) => ['audio_load_and_play', 'audio_load_file'].includes(call.command))
  .map((call) => call.input.path))

const settled = (page, expectPlaying = true) => page.waitForFunction(
  (playing) => (!playing || window.vm?.playback.isPlaying)
    && !window.vm?.playback.isAudioBusy
    && !window.vm?.playback.isSelectionPending
    && !window.vm?.playback.detailsPending,
  expectPlaying,
)

async function songs(page) {
  await page.evaluate(() => window.vm.playlist.library.onSelectCategory('songs'))
  await page.locator('.all-songs-list .playlist-card').first().waitFor()
  await page.waitForFunction(() => document.querySelectorAll('.all-songs-list .playlist-card').length === 16)
}

async function playlist(page, scopeMatch = 'c.m3u8') {
  await page.evaluate((match) => {
    const item = window.vm.playlist.library.items.find((entry) => entry.sourceKind === 'm3u8' && entry.scope.includes(match))
    window.vm.playlist.library.onSelect(item.scope)
  }, scopeMatch)
  await page.locator('.playlist-grid:not(.all-songs-list) .playlist-card').first().waitFor()
}

async function activate(page, index, all = true) {
  const before = (await loads(page)).length
  await page.locator(all ? '.all-songs-list .playlist-card' : '.playlist-grid:not(.all-songs-list) .playlist-card').nth(index).click()
  await page.waitForFunction((n) => window.calls.filter((c) => ['audio_load_and_play', 'audio_load_file'].includes(c.command)).length > n, before)
  await settled(page, true)
}

async function next(page, automatic = false, expectPlaying = true) {
  const before = (await loads(page)).length
  await page.evaluate((auto) => (auto ? window.finish() : window.vm.playback.onNext()), automatic)
  await page.waitForFunction((n) => window.calls.filter((c) => ['audio_load_and_play', 'audio_load_file'].includes(c.command)).length > n, before)
  await settled(page, expectPlaying)
}

async function prev(page, expectPlaying = true) {
  const before = (await loads(page)).length
  await page.evaluate(() => window.vm.playback.onPrevious())
  await page.waitForFunction((n) => window.calls.filter((c) => ['audio_load_and_play', 'audio_load_file'].includes(c.command)).length > n, before)
  await settled(page, expectPlaying)
}

async function exhausted(page) {
  const before = (await loads(page)).length
  await page.evaluate(() => window.finish())
  await page.waitForFunction(() => !window.vm.playback.isPlaying)
  await page.waitForTimeout(1100)
  assert.equal((await loads(page)).length, before, 'exhausted traversal must not load or wrap')
}

async function cycleTo(page, kind, target) {
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const previous = await page.evaluate((k) => window.vm.playback[k], kind)
    if (previous === target) return
    await page.evaluate((k) => window.vm.playback[k === 'shuffleMode' ? 'onShuffleCycle' : 'onRepeatCycle'](), kind)
    await page.waitForFunction(({ k, p }) => window.vm.playback[k] !== p, { k: kind, p: previous })
  }
  assert.equal(await page.evaluate((k) => window.vm.playback[k], kind), target)
}

try {
  await check('shuffle-all list-loop is reversible, stops at head, and commits reshuffle preview cleanly', async (page) => {
    await playlist(page)
    await activate(page, 0, false)
    const first = await page.evaluate(() => window.vm.playback.track.id)
    assert.equal(await page.evaluate(() => window.vm.playback.onPrepareTrackPreview(-1)), null, 'head blocks backward preview')

    const preview1 = await page.evaluate(async () => {
      const token = await window.vm.playback.onPrepareTrackPreview(1)
      if (token) window.vm.playback.onDiscardTrackPreview(token.id)
      return token?.targetTrackId ?? null
    })
    await next(page)
    const second = await page.evaluate(() => window.vm.playback.track.id)
    assert.equal(second, preview1)

    await next(page)
    const third = await page.evaluate(() => window.vm.playback.track.id)
    assert.equal(new Set([first, second, third]).size, 3, 'round visits all 3 tracks without duplicates')

    await prev(page)
    assert.equal(await page.evaluate(() => window.vm.playback.track.id), second)
    await prev(page)
    assert.equal(await page.evaluate(() => window.vm.playback.track.id), first)

    const headCount = (await loads(page)).length
    await page.evaluate(() => window.vm.playback.onPrevious())
    await page.waitForTimeout(150)
    assert.equal((await loads(page)).length, headCount, 'prev at shuffle start never wraps or reloads')

    await next(page)
    await next(page)
    assert.equal(await page.evaluate(() => window.vm.playback.track.id), third)

    const round2First = await page.evaluate(async () => {
      const token = await window.vm.playback.onPrepareTrackPreview(1)
      if (!token) return null
      const committed = window.vm.playback.onCommitTrackPreview(token.id)
      return committed ? token.targetTrackId : null
    })
    assert(round2First && round2First !== third, 'list-loop commits reshuffled next round excluding tail')
    await settled(page, true)
    assert.equal(await page.evaluate(() => window.vm.playback.track.id), round2First)

    await next(page)
    const round2Second = await page.evaluate(() => window.vm.playback.track.id)
    assert.notEqual(round2Second, round2First)
    await prev(page)
    assert.equal(await page.evaluate(() => window.vm.playback.track.id), round2First, 'reshuffled round is also reversible')
  }, 'list-loop', 'shuffle-all', 'small-only')

  await check('shuffle-all sequential stops at round end, preserves history across repeat cycle, and allows prev after stop', async (page) => {
    await playlist(page)
    await activate(page, 0, false)
    const first = await page.evaluate(() => window.vm.playback.track.id)
    await next(page)
    const second = await page.evaluate(() => window.vm.playback.track.id)

    await cycleTo(page, 'repeatMode', 'sequential')
    await prev(page)
    assert.equal(await page.evaluate(() => window.vm.playback.track.id), first, 'repeat cycle retains shuffle history')

    await next(page)
    await next(page)
    await exhausted(page)
    assert.equal(await page.evaluate(() => window.vm.playback.onPrepareTrackPreview(1)), null)

    await prev(page, false)
    assert.equal(await page.evaluate(() => window.vm.playback.track.id), second, 'manual prev after stop returns to previous track')
  }, 'list-loop', 'shuffle-all', 'small-only')

  await check('shuffle-all repeat-one replays on natural end while manual next and prev stay reversible', async (page) => {
    await playlist(page)
    await activate(page, 0, false)
    const first = await page.evaluate(() => window.vm.playback.track.id)
    await next(page)
    const second = await page.evaluate(() => window.vm.playback.track.id)

    const beforeFinish = (await loads(page)).length
    await page.evaluate(() => window.finish())
    await page.waitForFunction((n) => window.calls.filter((c) => ['audio_load_and_play', 'audio_load_file'].includes(c.command)).length > n, beforeFinish)
    await settled(page, true)
    assert.equal(await page.evaluate(() => window.vm.playback.track.id), second)

    await prev(page)
    assert.equal(await page.evaluate(() => window.vm.playback.track.id), first)
  }, 'repeat-one', 'shuffle-all', 'small-only')

  await check('category shuffle modes are reversible and match track-card previews', async (page) => {
    await songs(page)
    await activate(page, 0)
    for (const mode of ['shuffle-category-order', 'shuffle-category-random']) {
      await cycleTo(page, 'shuffleMode', mode)
      const first = await page.evaluate(() => window.vm.playback.track.id)
      const pNext = await page.evaluate(async () => {
        const token = await window.vm.playback.onPrepareTrackPreview(1)
        if (token) window.vm.playback.onDiscardTrackPreview(token.id)
        return token?.targetTrackId ?? null
      })
      await next(page)
      const second = await page.evaluate(() => window.vm.playback.track.id)
      assert.equal(second, pNext, mode + ' next matches forward preview')

      const pPrev = await page.evaluate(async () => {
        const token = await window.vm.playback.onPrepareTrackPreview(-1)
        if (token) window.vm.playback.onDiscardTrackPreview(token.id)
        return token?.targetTrackId ?? null
      })
      assert.equal(pPrev, first, mode + ' backward preview matches first track')
      await prev(page)
      assert.equal(await page.evaluate(() => window.vm.playback.track.id), first, mode + ' prev returns to first track')
    }
  }, 'list-loop', 'none')

  await check('page shuffle button visits all tracks once excluding active track then stops without wrapping', async (page) => {
    await playlist(page)
    await activate(page, 0, false)
    const previous = (await loads(page)).at(-1)
    const before = (await loads(page)).length
    await page.locator('.playlist-panel:not([inert]) .playlist-hero-copy .playlist-hero-shuffle-button').first().click()
    await page.waitForFunction((n) => window.calls.filter((c) => c.command === 'audio_load_and_play').length > n, before)
    await settled(page, true)
    await page.waitForFunction(() => window.vm.playback.shuffleMode === 'shuffle-all' && window.vm.playback.repeatMode === 'all-categories-until-stop')
    assert.notEqual((await loads(page)).at(-1), previous, 'page shuffle excludes current track on start')

    const start = (await loads(page)).length - 1
    await next(page, true)
    await next(page, true)
    await exhausted(page)
    const visited = (await loads(page)).slice(start)
    assert.equal(new Set(visited).size, 3)
  }, 'list-loop', 'none', 'small')

  await check('flat singles under shuffle-category-order actually shuffle and remain reversible', async (page) => {
    await songs(page)
    await activate(page, 0)
    await page.evaluate(() => { Math.random = () => 0 })
    const visited = [await page.evaluate(() => window.vm.playback.track.id)]
    for (let i = 0; i < 6; i += 1) {
      await next(page)
      visited.push(await page.evaluate(() => window.vm.playback.track.id))
    }
    assert.equal(new Set(visited).size, 7)
    assert.notDeepEqual(visited, ['a-0', 'a-1', 'a-2', 'a-3', 'a-4', 'a-5', 'a-6'], 'single-song-per-album list must not play sequentially')
    for (let i = visited.length - 2; i >= 0; i -= 1) {
      await prev(page)
      assert.equal(await page.evaluate(() => window.vm.playback.track.id), visited[i])
    }
  }, 'list-loop', 'shuffle-category-order', 'singles')

  await check('multi-category shuffle-category-order advances categories in order, shuffles inside each, and reverses without reshuffling', async (page) => {
    await page.waitForFunction(() => window.vm?.playlist.library.items.length === 5)
    await playlist(page, 'c.m3u8')
    await activate(page, 0, false)
    const cFirst = await page.evaluate(() => window.vm.playback.track.id)
    assert(cFirst.startsWith('c-'))
    await next(page)
    const cSecond = await page.evaluate(() => window.vm.playback.track.id)
    assert(cSecond.startsWith('c-') && cSecond !== cFirst, 'stays inside category c until exhausted')

    await next(page)
    const dFirst = await page.evaluate(() => window.vm.playback.track.id)
    assert(dFirst.startsWith('d-'), 'advances in category order to d after c')

    await prev(page)
    assert.equal(await page.evaluate(() => window.vm.playback.track.id), cSecond, 'prev from next category returns to exact last track of previous category')
    await prev(page)
    assert.equal(await page.evaluate(() => window.vm.playback.track.id), cFirst)
  }, 'all-categories-until-stop', 'shuffle-category-order', 'categories')

  await check('multi-category shuffle-category-random keeps track order inside each category and jumps randomly across categories', async (page) => {
    await page.waitForFunction(() => window.vm?.playlist.library.items.length === 5)
    await page.evaluate(() => { Math.random = () => 0.999 })
    await playlist(page, 'c.m3u8')
    await activate(page, 0, false)
    assert.equal(await page.evaluate(() => window.vm.playback.track.id), 'c-0')
    await next(page)
    assert.equal(await page.evaluate(() => window.vm.playback.track.id), 'c-1', 'tracks inside category play sequentially')

    const previewNextCat = await page.evaluate(async () => {
      const token = await window.vm.playback.onPrepareTrackPreview(1)
      if (token) window.vm.playback.onDiscardTrackPreview(token.id)
      return token?.targetTrackId ?? null
    })
    await next(page)
    const cat2First = await page.evaluate(() => window.vm.playback.track.id)
    assert.equal(cat2First, previewNextCat, 'cross-category preview matches actual target')
    assert(cat2First === 'd-0' || cat2First === 'e-0', 'enters next category at its first track in order')

    await prev(page)
    assert.equal(await page.evaluate(() => window.vm.playback.track.id), 'c-1', 'prev crosses back to last track of c')
  }, 'all-categories-until-stop', 'shuffle-category-random', 'categories')

  await check('control dock cycles all five shuffle modes with distinct icons and persists shuffle-songs-and-categories', async (page) => {
    await songs(page)
    await activate(page, 0)
    await page.evaluate(() => window.vm.playlist.onOpenChange(false))
    const expectedCycle = [
      { mode: 'shuffle-all', label: '随机播放全部歌曲', pressed: 'true' },
      { mode: 'shuffle-category-order', label: '按分类顺序随机播放分类内歌曲', pressed: 'true' },
      { mode: 'shuffle-category-random', label: '随机播放分类，分类内顺序播放', pressed: 'true' },
      { mode: 'shuffle-songs-and-categories', label: '随机歌曲/分类', pressed: 'true' },
      { mode: 'none', label: '关闭随机播放', pressed: 'false' },
    ]
    const svgSignatures = []
    let currentLabel = '关闭随机播放'
    for (const step of expectedCycle) {
      await page.getByRole('button', { name: currentLabel, exact: true }).first().click()
      await page.waitForFunction((mode) => window.vm.playback.shuffleMode === mode, step.mode)
      const button = page.getByRole('button', { name: step.label, exact: true }).first()
      await button.waitFor()
      assert.equal(await button.getAttribute('aria-pressed'), step.pressed)
      const paths = await button.locator('svg path').evaluateAll((nodes) => nodes.map((n) => n.getAttribute('d') ?? '').join('|'))
      assert(paths.length > 0, step.mode + ' renders non-empty SVG path')
      if (step.mode === 'shuffle-songs-and-categories') {
        assert(paths.includes('L12.5 39.5L9.5 42.5'), 'shuffle-songs-and-categories icon includes bottom-left right arrow')
      }
      svgSignatures.push(paths)
      assert.equal(await page.evaluate(() => localStorage.getItem('spmusic.player.shuffle-mode.v1')), step.mode)
      currentLabel = step.label
    }
    assert.equal(new Set(svgSignatures).size, 5, 'all 5 shuffle modes render distinct SVG icons')

    await cycleTo(page, 'shuffleMode', 'shuffle-songs-and-categories')
    await page.waitForFunction(() => localStorage.getItem('spmusic.player.shuffle-mode.v1') === 'shuffle-songs-and-categories')
    await page.reload()
    await page.waitForFunction(() => window.vm?.playback.shuffleMode === 'shuffle-songs-and-categories')
    await page.evaluate(() => window.vm.playlist.onOpenChange(false))
    const restoredButton = page.getByRole('button', { name: '随机歌曲/分类', exact: true }).first()
    await restoredButton.waitFor()
    assert.equal(await restoredButton.getAttribute('aria-pressed'), 'true')
  }, 'list-loop', 'none', 'small')

  await check('multi-category shuffle-all flattens entire library including folders and playlists into one reversible round', async (page) => {
    await page.waitForFunction(() => window.vm?.playlist.library.items.length === 5)
    await page.evaluate(() => { Math.random = () => 0 })
    await playlist(page, 'c.m3u8')
    await activate(page, 0, false)
    const visited = [await page.evaluate(() => window.vm.playback.track.id)]
    const pNext = await page.evaluate(async () => {
      const token = await window.vm.playback.onPrepareTrackPreview(1)
      if (token) window.vm.playback.onDiscardTrackPreview(token.id)
      return token?.targetTrackId ?? null
    })
    await next(page)
    const second = await page.evaluate(() => window.vm.playback.track.id)
    assert.equal(second, pNext, 'flat cross-library preview matches next target')
    assert(!second.startsWith('c-'), 'shuffle-all breaks playlist boundaries immediately')
    visited.push(second)

    await prev(page)
    assert.equal(await page.evaluate(() => window.vm.playback.track.id), visited[0], 'prev returns cleanly to starting playlist track')
    await next(page)
    assert.equal(await page.evaluate(() => window.vm.playback.track.id), second)

    for (let i = 0; i < 8; i += 1) {
      await next(page, true)
      visited.push(await page.evaluate(() => window.vm.playback.track.id))
    }
    assert.equal(new Set(visited).size, 10, 'visits all 10 tracks across folders a, b and playlists c, d, e globally')
    assert(visited.some((id) => id.startsWith('a-')) && visited.some((id) => id.startsWith('b-')), 'includes library folder tracks beyond playlists')
    await exhausted(page)

    await cycleTo(page, 'repeatMode', 'list-loop')
    const tailTrack = visited.at(-1)
    await next(page, false, false)
    const newRoundTrack = await page.evaluate(() => window.vm.playback.track.id)
    assert.notEqual(newRoundTrack, tailTrack)
  }, 'all-categories-until-stop', 'shuffle-all', 'categories')

  await check('artist -> single album respects Poweramp hierarchy: shuffle-all crosses to other artists while category shuffle stops after single album', async (page) => {
    await page.evaluate(() => window.vm.playlist.library.onSelectCategory('artist'))
    await page.waitForFunction(() => window.vm.playlist.library.allSongsMetadataStatus === 'ready')
    await page.locator('.artist-card').filter({ hasText: '-Prey' }).first().click()
    await page.locator('.album-card').filter({ hasText: 'do you need me?' }).first().waitFor()
    await page.locator('.album-card').filter({ hasText: 'do you need me?' }).first().click()
    await page.locator('.album-song-slot .playlist-card').first().waitFor()

    const beforeStart = (await loads(page)).length
    await page.locator('.album-song-slot .playlist-card').first().click()
    await page.waitForFunction((n) => window.calls.filter((c) => ['audio_load_and_play', 'audio_load_file'].includes(c.command)).length > n, beforeStart)
    await settled(page, true)
    assert.equal(await page.evaluate(() => window.vm.playback.track.id), 'a-0')

    const previewCrossArtist = await page.evaluate(async () => {
      const token = await window.vm.playback.onPrepareTrackPreview(1)
      if (token) window.vm.playback.onDiscardTrackPreview(token.id)
      return token?.targetTrackId ?? null
    })
    assert(previewCrossArtist && previewCrossArtist !== 'a-0', 'shuffle-all preview crosses from single-album artist -Prey to other artists')
    await next(page)
    const otherArtistTrack = await page.evaluate(() => window.vm.playback.track.id)
    assert.equal(otherArtistTrack, previewCrossArtist)

    await prev(page)
    assert.equal(await page.evaluate(() => window.vm.playback.track.id), 'a-0', 'prev crosses back to -Prey')

    await next(page)
    const visited = ['a-0', otherArtistTrack]
    for (let i = 0; i < 3; i += 1) {
      await next(page, true)
      visited.push(await page.evaluate(() => window.vm.playback.track.id))
    }
    assert.equal(new Set(visited).size, 5, 'shuffle-all visits all 5 tracks across -Prey and CNBLUE')
    await exhausted(page)

    // Switch back to -Prey single album under shuffle-category-order: flat (artist, album) cursor crosses to CNBLUE (§19.3).
    await page.locator('.playlist-hero-category').first().click()
    await page.locator('.album-card').filter({ hasText: 'do you need me?' }).first().waitFor()
    await page.locator('.album-card').filter({ hasText: 'do you need me?' }).first().click()
    await page.locator('.album-song-slot .playlist-card').first().waitFor()
    await cycleTo(page, 'shuffleMode', 'shuffle-category-order')
    const beforeCatOnly = (await loads(page)).length
    await page.locator('.album-song-slot .playlist-card').first().click()
    await page.waitForFunction((n) => window.calls.filter((c) => ['audio_load_and_play', 'audio_load_file'].includes(c.command)).length > n, beforeCatOnly)
    await settled(page, true)
    const crossArtistOrder = [await page.evaluate(() => window.vm.playback.track.id)]
    assert.equal(crossArtistOrder[0], 'a-0')
    for (let i = 0; i < 4; i += 1) {
      await next(page, true)
      crossArtistOrder.push(await page.evaluate(() => window.vm.playback.track.id))
    }
    assert.equal(new Set(crossArtistOrder).size, 5, 'single-album artist crosses to CNBLUE under shuffle-category-order: ' + crossArtistOrder.join(','))
    assert(
      (crossArtistOrder[1] === 'a-1' || crossArtistOrder[1] === 'a-2')
      && (crossArtistOrder[2] === 'a-1' || crossArtistOrder[2] === 'a-2')
      && (crossArtistOrder[3] === 'a-3' || crossArtistOrder[3] === 'a-4')
      && (crossArtistOrder[4] === 'a-3' || crossArtistOrder[4] === 'a-4'),
      'keeps albums contiguous across -Prey -> CNBLUE (392 -> Code Name Blue): ' + crossArtistOrder.join(','),
    )
    await exhausted(page)
    await prev(page, false)
    assert.equal(await page.evaluate(() => window.vm.playback.track.id), crossArtistOrder[3])

    // Under shuffle none (§19.4), sequential playback from -Prey also crosses to CNBLUE albums and stops at end.
    await page.evaluate(() => window.vm.playlist.library.onSelectCategory('artist'))
    await page.locator('.artist-card').filter({ hasText: '-Prey' }).first().click()
    await page.locator('.album-card').filter({ hasText: 'do you need me?' }).first().waitFor()
    await page.locator('.album-card').filter({ hasText: 'do you need me?' }).first().click()
    await page.locator('.album-song-slot .playlist-card').first().waitFor()
    await cycleTo(page, 'shuffleMode', 'none')
    const beforeSeq = (await loads(page)).length
    await page.locator('.album-song-slot .playlist-card').first().click()
    await page.waitForFunction((n) => window.calls.filter((c) => ['audio_load_and_play', 'audio_load_file'].includes(c.command)).length > n, beforeSeq)
    await settled(page, true)
    const seqVisited = [await page.evaluate(() => window.vm.playback.track.id)]
    for (let i = 0; i < 4; i += 1) {
      await next(page, true)
      seqVisited.push(await page.evaluate(() => window.vm.playback.track.id))
    }
    assert.deepEqual(seqVisited, ['a-0', 'a-1', 'a-2', 'a-4', 'a-3'], 'none mode advances sequentially across -Prey and CNBLUE albums in displayed order')
    await exhausted(page)
  }, 'all-categories-until-stop', 'shuffle-all', 'artists')

  await check('artist album detail advances through sibling albums first then crosses to next artist (§19.1-19.4)', async (page) => {
    await page.evaluate(() => window.vm.playlist.library.onSelectCategory('artist'))
    await page.waitForFunction(() => window.vm.playlist.library.allSongsMetadataStatus === 'ready')
    await page.locator('.artist-card').filter({ hasText: 'CNBLUE' }).first().click()
    await page.locator('.album-card').filter({ hasText: '392' }).first().waitFor()
    await page.locator('.album-card').filter({ hasText: '392' }).first().click()
    await page.locator('.album-song-slot .playlist-card').first().waitFor()

    const beforeAlbumPlay = (await loads(page)).length
    await page.locator('.album-song-slot .playlist-card').first().click()
    await page.waitForFunction((n) => window.calls.filter((c) => ['audio_load_and_play', 'audio_load_file'].includes(c.command)).length > n, beforeAlbumPlay)
    await settled(page, true)
    const cnAlbumVisited = [await page.evaluate(() => window.vm.playback.track.id)]
    for (let i = 0; i < 4; i += 1) {
      await next(page, true)
      cnAlbumVisited.push(await page.evaluate(() => window.vm.playback.track.id))
    }
    assert.deepEqual([...new Set(cnAlbumVisited)].sort(), ['a-0', 'a-1', 'a-2', 'a-3', 'a-4'], 'advances across CNBLUE albums 392 and Code Name Blue then crosses to -Prey')
    assert.equal(cnAlbumVisited[4], 'a-0', 'finishes CNBLUE albums before crossing to -Prey')
    await prev(page)
    assert.equal(await page.evaluate(() => window.vm.playback.track.id), cnAlbumVisited[3], 'cross-artist prev reverses cleanly back to CNBLUE')
    await next(page)
    await exhausted(page)

    // Under shuffle-category-random from CNBLUE / 392, must play 392 sequentially then finish CNBLUE / Code Name Blue BEFORE crossing to -Prey.
    await page.evaluate(() => window.vm.playlist.library.onSelectCategory('artist'))
    await page.locator('.artist-card').filter({ hasText: 'CNBLUE' }).first().click()
    await page.locator('.album-card').filter({ hasText: '392' }).first().waitFor()
    await page.locator('.album-card').filter({ hasText: '392' }).first().click()
    await page.locator('.album-song-slot .playlist-card').first().waitFor()
    await cycleTo(page, 'shuffleMode', 'shuffle-category-random')
    const beforeCatRandom = (await loads(page)).length
    await page.locator('.album-song-slot .playlist-card').first().click()
    await page.waitForFunction((n) => window.calls.filter((c) => ['audio_load_and_play', 'audio_load_file'].includes(c.command)).length > n, beforeCatRandom)
    await settled(page, true)
    const catRandomVisited = [await page.evaluate(() => window.vm.playback.track.id)]
    for (let i = 0; i < 4; i += 1) {
      await next(page, true)
      catRandomVisited.push(await page.evaluate(() => window.vm.playback.track.id))
    }
    assert.deepEqual(catRandomVisited, ['a-1', 'a-2', 'a-4', 'a-3', 'a-0'], 'shuffle-category-random exhausts current artist albums before crossing to -Prey: ' + catRandomVisited.join(','))
    await exhausted(page)
    await prev(page, false)
    assert.equal(await page.evaluate(() => window.vm.playback.track.id), 'a-3')
    await prev(page, false)
    assert.equal(await page.evaluate(() => window.vm.playback.track.id), 'a-4')

    // Restore shuffle-category-order for subsequent artist-all-songs assertion.
    await cycleTo(page, 'shuffleMode', 'shuffle-category-order')
    await page.evaluate(() => window.vm.playlist.library.onSelectCategory('artist'))
    await page.locator('.artist-card').filter({ hasText: 'CNBLUE' }).first().click()
    await page.locator('.album-card').filter({ hasText: '392' }).first().waitFor()
    await page.locator('.album-card').filter({ hasText: '392' }).first().click()
    await page.locator('.album-song-slot .playlist-card').first().waitFor()

    // Navigate back to CNBLUE overview then to "所有艺术家歌曲" and play: sibling categories are all artists (CNBLUE <-> -Prey).
    await page.locator('.playlist-hero-category').first().click()
    await page.locator('.artist-all-songs').first().waitFor()
    await page.locator('.artist-all-songs').first().click()
    await page.locator('.album-song-slot .playlist-card').first().waitFor()

    const beforeArtistSongs = (await loads(page)).length
    await page.locator('.album-song-slot .playlist-card').first().click()
    await page.waitForFunction((n) => window.calls.filter((c) => ['audio_load_and_play', 'audio_load_file'].includes(c.command)).length > n, beforeArtistSongs)
    await settled(page, true)
    const crossArtistVisited = [await page.evaluate(() => window.vm.playback.track.id)]
    for (let i = 0; i < 4; i += 1) {
      await next(page, true)
      crossArtistVisited.push(await page.evaluate(() => window.vm.playback.track.id))
    }
    assert.deepEqual([...new Set(crossArtistVisited)].sort(), ['a-0', 'a-1', 'a-2', 'a-3', 'a-4'], 'artist all-songs crosses from CNBLUE to -Prey')
    assert.equal(crossArtistVisited[4], 'a-0', 'finishes all 4 CNBLUE tracks before advancing to -Prey')
    await prev(page)
    assert.equal(await page.evaluate(() => window.vm.playback.track.id), crossArtistVisited[3], 'prev crosses back from -Prey to CNBLUE')
  }, 'all-categories-until-stop', 'shuffle-category-order', 'artists')

  await check('multi-category shuffle-songs-and-categories shuffles categories and shuffles songs inside each reversibly', async (page) => {
    await page.waitForFunction(() => window.vm?.playlist.library.items.length === 5)
    await playlist(page, 'c.m3u8')
    await activate(page, 0, false)
    const visited = [await page.evaluate(() => window.vm.playback.track.id)]
    for (let i = 0; i < 5; i += 1) {
      await next(page, true)
      visited.push(await page.evaluate(() => window.vm.playback.track.id))
    }
    assert.equal(new Set(visited).size, 6, 'visits all 6 tracks across playlists c, d, e')
    assert.equal(visited[0][0], visited[1][0], 'finishes first category before advancing')
    assert.equal(visited[2][0], visited[3][0], 'finishes second shuffled category before advancing')
    assert.equal(visited[4][0], visited[5][0], 'finishes third shuffled category before stopping')

    // Reverse back across a category boundary to verify track order inside previous category is preserved.
    await prev(page)
    assert.equal(await page.evaluate(() => window.vm.playback.track.id), visited[4])
    await prev(page)
    assert.equal(await page.evaluate(() => window.vm.playback.track.id), visited[3])
    await next(page)
    await next(page)
    assert.equal(await page.evaluate(() => window.vm.playback.track.id), visited[5])
    await exhausted(page)

    await cycleTo(page, 'repeatMode', 'repeat-all-categories')
    const tailTrack = visited.at(-1)
    await next(page, false, false)
    const newRoundTrack = await page.evaluate(() => window.vm.playback.track.id)
    assert(newRoundTrack.startsWith('c-') || newRoundTrack.startsWith('d-') || newRoundTrack.startsWith('e-'))
    assert.notEqual(newRoundTrack[0], tailTrack[0])
  }, 'all-categories-until-stop', 'shuffle-songs-and-categories', 'categories')

  await check('returning from player relocates artist hierarchy view to the newly shuffled track while preserving view template', async (page) => {
    await page.evaluate(() => window.vm.playlist.library.onSelectCategory('artist'))
    await page.waitForFunction(() => window.vm.playlist.library.allSongsMetadataStatus === 'ready')
    await page.locator('.artist-card').filter({ hasText: '-Prey' }).first().click()
    await page.locator('.album-card').filter({ hasText: 'do you need me?' }).first().waitFor()
    await page.locator('.album-card').filter({ hasText: 'do you need me?' }).first().click()
    await page.locator('.album-song-slot .playlist-card').first().waitFor()

    const beforeStart = (await loads(page)).length
    await page.locator('.album-song-slot .playlist-card').first().click()
    await page.waitForFunction((n) => window.calls.filter((c) => ['audio_load_and_play', 'audio_load_file'].includes(c.command)).length > n, beforeStart)
    await settled(page, true)
    assert.equal(await page.evaluate(() => window.vm.playback.track.id), 'a-0')

    await page.evaluate(() => window.vm.playlist.onOpenChange(false))
    await page.waitForFunction(() => !window.vm.playlist.isOpen)
    await next(page)
    const cnTrackId = await page.evaluate(() => window.vm.playback.track.id)
    assert.notEqual(cnTrackId, 'a-0')

    await page.evaluate(() => window.vm.playlist.onOpenChange(true))
    await page.waitForFunction(() => window.vm.playlist.isOpen)
    const relocated = await page.evaluate(() => ({
      route: window.vm.playlist.library.route,
      artistLocation: window.vm.playlist.library.artistLocation,
    }))
    assert.deepEqual(relocated.route, { view: 'category', categoryId: 'artist' })
    assert.equal(relocated.artistLocation?.view, 'album', 'preserves artist -> album -> songs hierarchy template')
    assert(relocated.artistLocation?.artistKey.includes('CNBLUE'), 'relocates artist to CNBLUE')
    const expectedAlbum = cnTrackId === 'a-1' || cnTrackId === 'a-2' ? '392' : 'Code Name Blue'
    assert(relocated.artistLocation?.albumKey.includes(expectedAlbum), 'relocates album to shuffled track album')
    await page.locator('.album-library-content:not([inert]) .playlist-hero-category').filter({ hasText: 'CNBLUE' }).waitFor()

    // Navigate back to CNBLUE overview and verify "所有艺术家歌曲" thumbnail loads (never stuck as placeholder).
    await page.locator('.album-library-content:not([inert]) .playlist-hero-category').first().click()
    await page.locator('.album-library-content:not([inert]) .artist-all-songs').first().waitFor()
    await page.locator('.album-library-content:not([inert]) .artist-all-songs img.folder-cover-image').first().waitFor()
    assert.equal(await page.locator('.album-library-content:not([inert]) .artist-all-songs .album-cover-placeholder').count(), 0)

    // Return from CNBLUE overview -> player -> shuffle to -Prey -> return to -Prey overview: "所有艺术家歌曲" thumbnail still loads.
    await cycleTo(page, 'shuffleMode', 'shuffle-all')
    const beforeOverviewPlay = (await loads(page)).length
    await page.locator('.album-library-content:not([inert]) .playlist-hero-play-button').first().click()
    await page.waitForFunction((n) => window.calls.filter((c) => ['audio_load_and_play', 'audio_load_file'].includes(c.command)).length > n, beforeOverviewPlay)
    await settled(page, true)
    await page.evaluate(() => window.vm.playlist.onOpenChange(false))
    await page.waitForFunction(() => !window.vm.playlist.isOpen)
    for (let i = 0; i < 4; i += 1) {
      if ((await page.evaluate(() => window.vm.playback.track.id)) === 'a-0') break
      await next(page)
    }
    assert.equal(await page.evaluate(() => window.vm.playback.track.id), 'a-0')
    await page.evaluate(() => window.vm.playlist.onOpenChange(true))
    await page.waitForFunction(() => window.vm.playlist.isOpen)
    await page.locator('.album-library-content:not([inert]) .artist-all-songs img.folder-cover-image').first().waitFor()
    assert.equal(await page.locator('.album-library-content:not([inert]) .artist-all-songs .album-cover-placeholder').count(), 0)

    // Now test artist all-songs template (view: 'songs') preserving its level when relocating back to -Prey.
    await page.locator('.album-library-content:not([inert]) .artist-all-songs').first().click()
    await page.locator('.album-song-slot .playlist-card').first().waitFor()
    await cycleTo(page, 'shuffleMode', 'shuffle-category-order')
    const beforeSongsPlay = (await loads(page)).length
    await page.locator('.album-song-slot .playlist-card').first().click()
    await page.waitForFunction((n) => window.calls.filter((c) => ['audio_load_and_play', 'audio_load_file'].includes(c.command)).length > n, beforeSongsPlay)
    await settled(page, true)
    await page.evaluate(() => window.vm.playlist.onOpenChange(false))
    await page.waitForFunction(() => !window.vm.playlist.isOpen)
    await next(page, true)
    assert(await page.evaluate(() => window.vm.playback.track.id) !== 'a-0', 'crosses from -Prey to CNBLUE under shuffle-category-order')
    await page.evaluate(() => window.vm.playlist.onOpenChange(true))
    await page.waitForFunction(() => window.vm.playlist.isOpen)
    const songsLocation = await page.evaluate(() => window.vm.playlist.library.artistLocation)
    assert.equal(songsLocation?.view, 'songs', 'preserves artist all-songs template')
    assert(songsLocation?.artistKey.includes('CNBLUE'), 'relocates artist songs template to CNBLUE')
  }, 'all-categories-until-stop', 'shuffle-all', 'artists')

  await check('pre-fetches cross-library and sibling-album preview targets into cache before first cover drag', async (page) => {
    await page.evaluate(() => window.vm.playlist.library.onSelectCategory('artist'))
    await page.waitForFunction(() => window.vm.playlist.library.allSongsMetadataStatus === 'ready')
    await page.locator('.artist-card').filter({ hasText: '-Prey' }).first().click()
    await page.locator('.album-card').filter({ hasText: 'do you need me?' }).first().waitFor()
    await page.locator('.album-card').filter({ hasText: 'do you need me?' }).first().click()
    await page.locator('.album-song-slot .playlist-card').first().waitFor()

    const beforePreyPlay = (await loads(page)).length
    await page.locator('.album-song-slot .playlist-card').first().click()
    await page.waitForFunction((n) => window.calls.filter((c) => ['audio_load_and_play', 'audio_load_file'].includes(c.command)).length > n, beforePreyPlay)
    await settled(page, true)
    await page.waitForFunction(() => (
      window.vm.playback.artworkPrefetchCandidates.some((candidate) => candidate.direction === 1 && candidate.track.id !== 'a-0')
    ))

    const crossLibraryPreview = await page.evaluate(async () => {
      const hydrations = () => window.calls.filter((call) => call.command === 'audio_hydrate_track').length
      const expected = window.vm.playback.artworkPrefetchCandidates.find((candidate) => candidate.direction === 1)?.track.id ?? null
      const before = hydrations()
      const token = await window.vm.playback.onPrepareTrackPreview(1)
      if (token) window.vm.playback.onDiscardTrackPreview(token.id)
      const after = hydrations()
      return { expected, actual: token?.targetTrackId ?? null, addedHydrates: after - before }
    })
    assert(crossLibraryPreview.expected && crossLibraryPreview.expected !== 'a-0', 'prefetches cross-artist next track under shuffle-all')
    assert.equal(crossLibraryPreview.actual, crossLibraryPreview.expected)
    assert.equal(crossLibraryPreview.addedHydrates, 0, 'cross-library preview hits hydrated cache with zero extra hydrate calls')

    // Now test sibling-album category boundary prefetch under shuffle-category-order (CNBLUE -> 392 -> Code Name Blue).
    await page.evaluate(() => window.vm.playlist.library.onSelectCategory('artist'))
    await page.waitForFunction(() => window.vm.playlist.library.allSongsMetadataStatus === 'ready')
    await page.locator('.artist-card').filter({ hasText: 'CNBLUE' }).first().click()
    await page.locator('.album-card').filter({ hasText: '392' }).first().waitFor()
    await page.locator('.album-card').filter({ hasText: '392' }).first().click()
    await page.locator('.album-song-slot .playlist-card').first().waitFor()
    await cycleTo(page, 'shuffleMode', 'shuffle-category-order')

    const beforeAlbumPlay = (await loads(page)).length
    await page.locator('.album-song-slot .playlist-card').first().click()
    await page.waitForFunction((n) => window.calls.filter((c) => ['audio_load_and_play', 'audio_load_file'].includes(c.command)).length > n, beforeAlbumPlay)
    await settled(page, true)
    await page.waitForFunction(() => (
      window.vm.playback.artworkPrefetchCandidates.some((candidate) => candidate.direction === 1)
    ))
    const firstCandidate = await page.evaluate(() => (
      window.vm.playback.artworkPrefetchCandidates.find((candidate) => candidate.direction === 1)?.track.id ?? null
    ))
    if (firstCandidate === 'a-1' || firstCandidate === 'a-2') {
      await next(page)
    }
    await page.waitForFunction(() => (
      window.vm.playback.artworkPrefetchCandidates.some((candidate) => (
        candidate.direction === 1 && (candidate.track.id === 'a-3' || candidate.track.id === 'a-4')
      ))
    ))

    const siblingAlbumPreview = await page.evaluate(async () => {
      const hydrations = () => window.calls.filter((call) => call.command === 'audio_hydrate_track').length
      const expected = window.vm.playback.artworkPrefetchCandidates.find((candidate) => candidate.direction === 1)?.track.id ?? null
      const before = hydrations()
      const token = await window.vm.playback.onPrepareTrackPreview(1)
      if (token) window.vm.playback.onDiscardTrackPreview(token.id)
      const after = hydrations()
      return { expected, actual: token?.targetTrackId ?? null, addedHydrates: after - before }
    })
    assert(siblingAlbumPreview.expected === 'a-3' || siblingAlbumPreview.expected === 'a-4', 'prefetches sibling-album boundary track')
    assert.equal(siblingAlbumPreview.actual, siblingAlbumPreview.expected)
    assert.equal(siblingAlbumPreview.addedHydrates, 0, 'sibling-album boundary preview hits hydrated cache with zero extra hydrate calls')
  }, 'all-categories-until-stop', 'shuffle-all', 'artists')

  await check('control dock cycles all six repeat modes with distinct icons and persists single-song and repeat-all-categories', async (page) => {
    await songs(page)
    await activate(page, 0)
    await page.evaluate(() => window.vm.playlist.onOpenChange(false))
    const expectedCycle = [
      { mode: 'repeat-all-categories', label: '重复所有分类', pressed: 'true' },
      { mode: 'repeat-one', label: '重复播放歌曲', pressed: 'true' },
      { mode: 'single-song', label: '播放单首歌曲', pressed: 'true' },
      { mode: 'sequential', label: '播放分类', pressed: 'true' },
      { mode: 'all-categories-until-stop', label: '播放所有分类', pressed: 'true' },
      { mode: 'list-loop', label: '重复播放分类', pressed: 'false' },
    ]
    const svgSignatures = []
    let currentLabel = '重复播放分类'
    for (const step of expectedCycle) {
      await page.getByRole('button', { name: currentLabel, exact: true }).first().click()
      await page.waitForFunction((mode) => window.vm.playback.repeatMode === mode, step.mode)
      const button = page.getByRole('button', { name: step.label, exact: true }).first()
      await button.waitFor()
      assert.equal(await button.getAttribute('aria-pressed'), step.pressed)
      const paths = await button.locator('svg path').evaluateAll((nodes) => nodes.map((n) => n.getAttribute('d') ?? '').join('|'))
      assert(paths.length > 0, step.mode + ' renders non-empty SVG path')
      svgSignatures.push(paths)
      assert.equal(await page.evaluate(() => localStorage.getItem('spmusic.player.repeat-mode.v1')), step.mode)
      currentLabel = step.label
    }
    assert.equal(new Set(svgSignatures).size, 6, 'all 6 repeat modes render distinct SVG icons')

    await cycleTo(page, 'repeatMode', 'single-song')
    await page.waitForFunction(() => localStorage.getItem('spmusic.player.repeat-mode.v1') === 'single-song')
    await page.reload()
    await page.waitForFunction(() => window.vm?.playback.repeatMode === 'single-song')
    await page.evaluate(() => window.vm.playlist.onOpenChange(false))
    await page.getByRole('button', { name: '播放单首歌曲', exact: true }).first().waitFor()
  }, 'list-loop', 'none', 'small')

  await check('single-song stops on auto-end while allowing manual next, and repeat-all-categories loops sibling albums while stopping on shuffle-all', async (page) => {
    await page.evaluate(() => window.vm.playlist.library.onSelectCategory('artist'))
    await page.waitForFunction(() => window.vm.playlist.library.allSongsMetadataStatus === 'ready')
    await page.locator('.artist-card').filter({ hasText: 'CNBLUE' }).first().click()
    await page.locator('.album-card').filter({ hasText: '392' }).first().waitFor()
    await page.locator('.album-card').filter({ hasText: '392' }).first().click()
    await page.locator('.album-song-slot .playlist-card').first().waitFor()

    const beforeSingle = (await loads(page)).length
    await page.locator('.album-song-slot .playlist-card').first().click()
    await page.waitForFunction((n) => window.calls.filter((c) => ['audio_load_and_play', 'audio_load_file'].includes(c.command)).length > n, beforeSingle)
    await settled(page, true)
    const firstId = await page.evaluate(() => window.vm.playback.track.id)
    await exhausted(page)
    await next(page, false, false)
    assert.notEqual(await page.evaluate(() => window.vm.playback.track.id), firstId, 'single-song manual next still advances')

    await cycleTo(page, 'repeatMode', 'repeat-all-categories')
    const beforeResume = (await loads(page)).length
    await page.locator('.playlist-playback-toggle').first().click()
    await settled(page, true)
    assert.equal((await loads(page)).length, beforeResume)
    const visited = [await page.evaluate(() => window.vm.playback.track.id)]
    for (let i = 0; i < 5; i += 1) {
      await next(page, true)
      visited.push(await page.evaluate(() => window.vm.playback.track.id))
    }
    assert.deepEqual([...new Set(visited)].sort(), ['a-0', 'a-1', 'a-2', 'a-3', 'a-4'], 'repeat-all-categories visits all artist albums across CNBLUE and -Prey and wraps')

    // Per Poweramp §15.4: SHUFFLE_ALL stops at round end under repeat-all-categories.
    await cycleTo(page, 'shuffleMode', 'shuffle-all')
    const currentId = await page.evaluate(() => window.vm.playback.track.id)
    const allVisited = [currentId]
    for (let i = 0; i < 4; i += 1) {
      await next(page, true)
      allVisited.push(await page.evaluate(() => window.vm.playback.track.id))
    }
    assert.equal(new Set(allVisited).size, 5, 'shuffle-all visits all 5 tracks once')
    await exhausted(page)
  }, 'single-song', 'shuffle-category-order', 'artists')

  await check('list-loop category shuffle stays inside current album on auto/manual next while cover over-drag crosses sibling album', async (page) => {
    await page.evaluate(() => window.vm.playlist.library.onSelectCategory('artist'))
    await page.waitForFunction(() => window.vm.playlist.library.allSongsMetadataStatus === 'ready')
    await page.locator('.artist-card').filter({ hasText: 'CNBLUE' }).first().click()
    await page.locator('.album-card').filter({ hasText: '392' }).first().waitFor()
    await page.locator('.album-card').filter({ hasText: '392' }).first().click()
    await page.locator('.album-song-slot .playlist-card').first().waitFor()

    const beforePlay = (await loads(page)).length
    await page.locator('.album-song-slot .playlist-card').first().click()
    await page.waitForFunction((n) => window.calls.filter((c) => ['audio_load_and_play', 'audio_load_file'].includes(c.command)).length > n, beforePlay)
    await settled(page, true)

    const stayIds = [await page.evaluate(() => window.vm.playback.track.id)]
    for (let i = 0; i < 3; i += 1) {
      await next(page, true)
      stayIds.push(await page.evaluate(() => window.vm.playback.track.id))
    }
    await next(page)
    stayIds.push(await page.evaluate(() => window.vm.playback.track.id))
    assert(stayIds.every((id) => id === 'a-1' || id === 'a-2'), 'list-loop auto & manual next remain inside album 392: ' + stayIds.join(','))

    // Move to the last track in 392 (where forward preview crosses boundary into Code Name Blue).
    await page.waitForFunction(() => window.vm.playback.artworkPrefetchCandidates.some((candidate) => candidate.direction === 1))
    const nextCandidate = await page.evaluate(() => (
      window.vm.playback.artworkPrefetchCandidates.find((candidate) => candidate.direction === 1)?.track.id ?? null
    ))
    if (nextCandidate === 'a-1' || nextCandidate === 'a-2') {
      await next(page)
    }
    await page.waitForFunction(() => (
      window.vm.playback.artworkPrefetchCandidates.some((candidate) => (
        candidate.direction === 1 && (candidate.track.id === 'a-3' || candidate.track.id === 'a-4')
      ))
    ))
    const boundaryToken = await page.evaluate(async () => {
      const token = await window.vm.playback.onPrepareTrackPreview(1)
      if (token) window.vm.playback.onDiscardTrackPreview(token.id)
      return token
    })
    assert.equal(boundaryToken?.crossesCategoryBoundary, true, 'album boundary preview marks crossesCategoryBoundary')
    assert.equal(boundaryToken?.categoryBoundaryLabel, 'Code Name Blue', 'album boundary preview carries target category label')

    await page.evaluate(() => window.vm.playlist.onOpenChange(false))
    await page.waitForFunction(() => !window.vm.playlist.isOpen)
    await page.waitForSelector('.track-card-plane[data-track-card-phase="active"] .cover-frame')
    await page.waitForTimeout(300)

    const dragCover = async (direction, fraction, inspectHeld, releaseAfter = true) => {
      const cover = page.locator('.track-card-plane[data-track-card-phase="active"] .cover-frame').first()
      const box = await cover.boundingBox()
      assert(box, 'active cover geometry')
      const startX = box.x + box.width * (direction > 0 ? 0.94 : 0.06)
      const y = box.y + box.height * 0.35
      await page.mouse.move(startX, y)
      await page.mouse.down()
      await page.mouse.move(startX - direction * 18, y, { steps: 2 })
      await page.waitForSelector('.track-card-plane[data-track-card-phase="preview"] canvas')
      await page.waitForTimeout(150)
      await page.mouse.move(startX - direction * box.width * fraction, y, { steps: 8 })
      await page.waitForTimeout(120)
      if (inspectHeld) await inspectHeld()
      if (releaseAfter) {
        await page.mouse.up()
        await page.waitForTimeout(480)
      }
    }

    const readBoundaryDragVisual = () => page.evaluate(() => {
      const previewContents = [...document.querySelectorAll('.track-card-plane[data-track-card-phase="preview"] .track-card-content')]
      const pill = document.querySelector('[data-category-boundary-pill]')
      return {
        previewOpacity: previewContents.length > 0 && previewContents.every((el) => getComputedStyle(el).opacity === '0')
          ? '0'
          : (previewContents.map((el) => getComputedStyle(el).opacity).join(',') || null),
        pillText: pill?.textContent?.trim() ?? null,
        pillColor: pill ? getComputedStyle(pill).color : null,
        pillArmed: pill?.getAttribute('data-armed') ?? null,
        pillDirection: pill?.getAttribute('data-direction') ?? null,
      }
    })

    const beforeShortDrag = await page.evaluate(() => window.vm.playback.track.id)
    await dragCover(1, 0.62, async () => {
      const state = await readBoundaryDragVisual()
      assert.equal(state.previewOpacity, '0', 'hides incoming category cover during sub-threshold forward drag')
      assert.equal(state.pillArmed, 'false', 'keeps boundary pill unarmed during short drag')
      assert.equal(state.pillDirection, 'next')
    })
    assert.equal(await page.evaluate(() => window.vm.playback.track.id), beforeShortDrag, 'normal-distance cover drag snaps back at album boundary')

    let heldOutgoingX = 0
    await dragCover(1, 0.88, async () => {
      const state = await readBoundaryDragVisual()
      assert.equal(state.previewOpacity, '0', 'hides incoming category cover during armed over-drag')
      assert.equal(state.pillArmed, 'true', 'arms boundary pill past threshold')
      assert.equal(state.pillDirection, 'next')
      assert.equal(state.pillText, 'Code Name Blue')
      assert.equal(state.pillColor, 'rgb(39, 99, 137)', 'boundary pill uses primary ink #276389')
      heldOutgoingX = await page.evaluate(() => {
        window.__outgoingSamples = []
        const active = document.querySelector('.track-card-plane[data-track-card-phase="active"]')
        const outgoingLayerId = active?.getAttribute('data-track-card-layer-id')
        const start = performance.now()
        const sample = () => {
          const originPlane = outgoingLayerId
            ? document.querySelector(`.track-card-plane[data-track-card-layer-id="${outgoingLayerId}"]`)
            : null
          if (originPlane) {
            window.__outgoingSamples.push(new DOMMatrixReadOnly(getComputedStyle(originPlane).transform).m41)
          }
          if (performance.now() - start < 140) requestAnimationFrame(sample)
        }
        requestAnimationFrame(sample)
        return active ? new DOMMatrixReadOnly(getComputedStyle(active).transform).m41 : 0
      })
      assert(heldOutgoingX < -20, 'active cover displaced left before commit: ' + heldOutgoingX)
    })
    await page.waitForFunction((prevId) => window.vm.playback.track.id !== prevId && !window.vm.playback.isAudioBusy, beforeShortDrag)
    const outgoingSamples = await page.evaluate(() => window.__outgoingSamples ?? [])
    assert(outgoingSamples.length > 0 && outgoingSamples.every((x) => x <= heldOutgoingX + 2), 'outgoing cover continues exiting from dragged pose without snapping back to 0: ' + JSON.stringify({ heldOutgoingX, outgoingSamples }))
    await settled(page, true)
    const afterOverDrag = await page.evaluate(() => window.vm.playback.track.id)
    assert(afterOverDrag === 'a-3' || afterOverDrag === 'a-4', 'over-drag crosses from album 392 into sibling album Code Name Blue: ' + afterOverDrag)
    assert.equal(await page.locator('[data-category-boundary-pill]').count(), 0, 'clears boundary pill after commit')

    // Reverse drag from start of Code Name Blue back toward 392.
    await page.waitForFunction(() => document.querySelectorAll('.track-card-plane[data-track-card-phase="exiting"]').length === 0)
    await page.waitForTimeout(150)
    await dragCover(-1, 0.62, async () => {
      const state = await readBoundaryDragVisual()
      assert.equal(state.previewOpacity, '0', 'hides incoming category cover during sub-threshold reverse drag')
      assert.equal(state.pillArmed, 'false', 'keeps reverse boundary pill unarmed during short drag')
      assert.equal(state.pillDirection, 'previous')
    })
    assert.equal(await page.evaluate(() => window.vm.playback.track.id), afterOverDrag, 'short reverse drag snaps back to Code Name Blue')

    const reverseCover = page.locator('.track-card-plane[data-track-card-phase="active"] .cover-frame').first()
    const reverseBox = await reverseCover.boundingBox()
    assert(reverseBox, 'reverse cover geometry')
    const revStartX = reverseBox.x + reverseBox.width * 0.06
    const revY = reverseBox.y + reverseBox.height * 0.35
    await page.mouse.move(revStartX, revY)
    await page.mouse.down()
    await page.mouse.move(revStartX + 18, revY, { steps: 2 })
    await page.waitForSelector('.track-card-plane[data-track-card-phase="preview"] canvas')
    await page.waitForTimeout(150)
    await page.mouse.move(revStartX + reverseBox.width * 0.88, revY, { steps: 6 })
    await page.waitForTimeout(80)
    const pillAtMid = await page.evaluate(() => document.querySelector('[data-category-boundary-pill]')?.getBoundingClientRect().left ?? null)
    await page.mouse.move(revStartX + reverseBox.width * 1.04, revY, { steps: 6 })
    await page.waitForTimeout(80)
    const pillAtOver = await page.evaluate(() => document.querySelector('[data-category-boundary-pill]')?.getBoundingClientRect().left ?? null)
    assert(pillAtMid !== null && pillAtOver !== null && pillAtOver - pillAtMid > 4, 'boundary pill shifts smoothly with damped drag before auto-commit: ' + JSON.stringify({ pillAtMid, pillAtOver }))
    assert.equal(await page.evaluate(() => window.vm.playback.track.id), afterOverDrag, 'remains held before auto-commit limit')
    await page.mouse.move(revStartX + reverseBox.width * 1.22, revY, { steps: 6 })
    await page.waitForFunction((prevId) => window.vm.playback.track.id !== prevId && !window.vm.playback.isAudioBusy, afterOverDrag)
    await page.mouse.up()
    await page.waitForTimeout(200)
    await settled(page, true)
    const afterReverseOverDrag = await page.evaluate(() => window.vm.playback.track.id)
    assert(afterReverseOverDrag === 'a-1' || afterReverseOverDrag === 'a-2', 'continuing past boundary auto-switches back to album 392: ' + afterReverseOverDrag)
    assert.equal(await page.locator('[data-category-boundary-pill]').count(), 0, 'clears reverse boundary pill after auto-commit')
  }, 'list-loop', 'shuffle-category-order', 'artists', 'no-preference')

  console.log('POWERAMP_SHUFFLE_RESULT', passed, 'passed;', failures.length, 'failed')
  assert.deepEqual(failures, [])
} finally {
  await browser.close()
}
