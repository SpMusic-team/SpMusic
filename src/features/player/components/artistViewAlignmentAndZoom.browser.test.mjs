// Independent acceptance test: artist/year overview alignment across all 10 layout levels,
// full-panel zoom gestures (Ctrl+wheel, trackpad pinch, two-finger touch) with control protection,
// and song tile-view format-line omission regression.
// Run with Vite at SPMUSIC_TEST_ORIGIN (default http://127.0.0.1:5173).
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.SPMUSIC_PLAYWRIGHT || 'playwright')
const origin = process.env.SPMUSIC_TEST_ORIGIN || 'http://127.0.0.1:5173'

const entry = await (await fetch(origin + '/src/main.tsx')).text()
const dependency = name => {
  const match = entry.match(new RegExp('"(/[^"\\n]+/deps/' + name.replaceAll('.', '\\.') + '[^"\\n]*)"'))
  assert(match, `resolve Vite dependency ${name}`)
  return match[1]
}

const service = (await (await fetch(origin + '/src/features/player/services/audioCommands.ts')).text())
  .replace(/import \{ convertFileSrc, invoke \} from [^;]+;/, 'const invoke=(...args)=>window.backendInvoke(...args);const convertFileSrc=path=>path;')
  .replace(/import \{ listen \} from [^;]+;/, 'const listen=async(name,callback)=>{(window.listeners??={})[name]=callback;return ()=>{if(window.listeners[name]===callback)delete window.listeners[name]};};')
assert(service.includes('window.backendInvoke'))

const realSurface = await (await fetch(origin + '/src/features/player/components/PlayerSurface.tsx')).text()
const surface = `
import React from '${dependency('react.js')}';
import {PlayerSurface as RealSurface} from '/__artist_align_zoom_real_surface.js';
export function PlayerSurface(props){window.vm=props.viewModel;window.settings=props.librarySettings;return React.createElement(RealSurface,props)}
`

const fixture = `
import React from '${dependency('react.js')}';
import ReactDOM from '${dependency('react-dom_client.js')}';
import {AppearanceProvider} from '/src/features/appearance/components/AppearanceProvider.tsx';
import {PlayerShell} from '/src/features/player/components/PlayerShell.tsx';
import '/src/index.css';

window.calls=[];
let state={phase:'idle',generation:null,currentTrackId:null,positionMs:0,durationMs:null,volume:.5,error:null,transportTransition:null,transportSettledRequestId:null},generation=0,currentTrack=null;
const roots=['/music'];
const rows=[
 ['alpha-1','/music/Alpha/one.flac','Alpha Album','Singer A','Singer A','Rock',2022],
 ['alpha-2','/music/Alpha/two.flac','Alpha Album','Singer A','Singer A','Rock',2022],
 ['beta-1','/music/Beta/one.flac','Beta Album','Singer A','Singer A','Jazz',2022],
 ['gamma-1','/music/Gamma/one.flac','Gamma Album','Singer A','Singer A','Rock',2023],
 ['solo-a','/music/SoloA/song.flac',null,'Singer A',null,'Rock',2022],
 ['b-alpha','/music/BAlpha/one.flac','North Star','Singer B','Singer B','Jazz',2022],
 ['b-beta','/music/BBeta/one.mp3','South Wind','Singer B','Singer B','Pop',2023],
 ['c-one','/music/COne/one.flac','Coastline','Singer C','Singer C','Electronic',2022],
];
const descriptor=([id,sourcePath])=>({id,sourcePath,fileName:sourcePath.split('/').at(-1),available:true});
const descriptors=rows.map(descriptor);
const all=new Map(descriptors.map(row=>[row.sourcePath,row]));
const folder=path=>({
 directoryPath:path,
 directoryName:path.split('/').at(-1),
 sourceKind:'folder',
 sourcePath:path,
 sourceName:path.split('/').at(-1),
 selectedIndex:0,
 directoryPaths:[path],
 tracks:descriptors.filter(row=>row.sourcePath.startsWith(path+'/')),
});
const track=path=>{
 const row=all.get(path),tags=rows.find(value=>value[1]===path);
 if(!row||!tags)throw Error('Unknown path '+path);
 const isMp3=path.endsWith('.mp3');
 return {
  ...row,
  durationMs:180000,
  metadata:{
   title:'Song '+row.id,
   artist:tags[3],
   album:tags[2],
   albumArtist:tags[4],
   genre:tags[5],
   year:tags[6],
   trackNumber:null,
   discNumber:null,
   comment:null,
   lyrics:null,
   audioFormat:{codec:isMp3?'MP3':'FLAC',bitDepth:isMp3?null:24,sampleRateHz:isMp3?44100:96000,bitrateKbps:isMp3?320:null},
   coverArt:null,
  },
 };
};

window.backendInvoke=async(command,args)=>{
 const input=args?.input;
 window.calls.push({command,input,args});
 if(command==='library_get_playlists')return [];
 if(command==='library_get_folders')return {revision:0,roots:roots.map(path=>({path,selected:true,directoryRules:[]}))};
 if(command==='library_cancel_cover_warmup')return null;
 if(command==='library_scan_folder')return folder(args.path);
 if(command==='library_warm_cover_thumbnails')return {requested:input.paths.length,processed:input.paths.length,written:0,skipped:input.paths.length,failed:0,cancelled:false};
 if(command==='audio_get_state')return {...state};
 if(command==='audio_get_current_track')return currentTrack;
 if(command==='audio_get_output_info')return null;
 if(command==='audio_load_file'||command==='audio_load_and_play'){
  const result=track(input.path);
  currentTrack=result;
  state={...state,phase:command==='audio_load_and_play'?'playing':'ready',generation:++generation,currentTrackId:result.id,durationMs:180000,positionMs:0};
  if(command==='audio_load_file')return result;
  const response={requestId:input.requestId,generation,trackId:result.id,fileName:result.fileName,state:{...state}};
  setTimeout(()=>window.listeners?.audio_track_details_changed?.({payload:{kind:'ready',requestId:input.requestId,generation,track:result}}),0);
  return response;
 }
 if(command==='audio_hydrate_track')return track(input.path);
 if(command==='audio_probe_playlist_cover'){const result=track(input.path);return {id:result.id,sourcePath:result.sourcePath,coverArt:null}}
 if(command==='audio_load_track_thumbnail'||command==='audio_load_playlist_cover_pixels'||command==='audio_load_folder_thumbnail'){
  const bytes=new Uint8Array(44),view=new DataView(bytes.buffer);
  bytes.set([83,80,88,82]);
  view.setUint16(4,1,true);view.setUint16(6,40,true);
  view.setUint32(8,1,true);view.setUint32(12,1,true);
  view.setUint32(16,4,true);view.setUint32(20,1,true);
  view.setUint32(24,4,true);view.setUint32(32,1,true);view.setUint32(36,1,true);
  bytes.set([64,128,224,255],40);
  return bytes;
 }
 if(command==='audio_begin_playlist_cover_window')return 1;
 if(command==='audio_probe_playlist_durations')return input.paths.map(sourcePath=>({sourcePath,durationMs:180000,error:null}));
 if(command==='audio_probe_playlist_track_summaries')return input.paths.map(sourcePath=>{
  const item=track(sourcePath);
  return {
   sourcePath,
   summary:{
    title:item.metadata.title,
    artist:item.metadata.artist,
    album:item.metadata.album,
    albumArtist:item.metadata.albumArtist,
    genre:item.metadata.genre,
    year:item.metadata.year,
    bitDepth:item.metadata.audioFormat.bitDepth,
    sampleRateHz:item.metadata.audioFormat.sampleRateHz,
    bitrateKbps:item.metadata.audioFormat.bitrateKbps,
    codec:item.metadata.audioFormat.codec,
   },
   error:null,
  };
 });
 if(command==='audio_transition_playback'||command==='audio_play'||command==='audio_pause'){
  state={...state,phase:command==='audio_pause'?'paused':input?.target??'playing',transportSettledRequestId:input?.requestId??null};
  return {...state};
 }
 if(command==='audio_seek'){state={...state,positionMs:input.positionMs};return {...state}}
 if(command==='audio_set_volume'){state={...state,volume:input.volume};return {...state}}
 throw Error('Unexpected native command '+command);
};

ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(AppearanceProvider,null,React.createElement(PlayerShell)));
`

const html = (await (await fetch(origin)).text()).replace(/src="\/src\/[^\"]+"/, 'src="/__artist_align_zoom_fixture.js"')
const browser = await chromium.launch({
  headless: true,
  channel: process.env.SPMUSIC_BROWSER_CHANNEL || 'msedge',
  args: ['--disable-features=LocalNetworkAccessChecks,LocalNetworkAccessChecksWebSockets', '--overscroll-history-navigation=0'],
})
const page = await browser.newPage({
  viewport: { width: 1280, height: 900 },
  reducedMotion: 'reduce',
  hasTouch: true,
})
page.setDefaultTimeout(15000)

const errors = []
const consoleErrors = []
page.on('pageerror', error => errors.push(error.message))
page.on('console', message => {
  if (message.type() === 'error') {
    consoleErrors.push(message.text())
    console.error('BROWSER_CONSOLE', message.text())
  }
})
page.on('requestfailed', request => console.error('BROWSER_REQUEST_FAILED', request.url(), request.failure()?.errorText))

await page.route('**/src/features/player/services/audioCommands.ts*', route => route.fulfill({ contentType: 'text/javascript', body: service }))
await page.route('**/src/features/player/components/PlayerSurface.tsx*', route => route.fulfill({ contentType: 'text/javascript', body: surface }))
await page.route('**/__artist_align_zoom_real_surface.js', route => route.fulfill({ contentType: 'text/javascript', body: realSurface }))
await page.route('**/__artist_align_zoom_fixture.js', route => route.fulfill({ contentType: 'text/javascript', body: fixture }))
await page.route('**/__artist_align_zoom_test?*', route => route.fulfill({ contentType: 'text/html', body: html }))
await page.addInitScript(() => {
  localStorage.setItem('spmusic.player.startup-page.v1', 'media-library')
  localStorage.removeItem('spmusic.player.session.v1')
})

const cdp = await page.context().newCDPSession(page)
const activePanel = () => page.locator('.album-library-content:not([inert])')
const activeGrid = () => activePanel().locator(':scope > [data-layout-level]')
const layoutLevel = async () => Number(await activeGrid().getAttribute('data-layout-level'))
const settleFrames = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))

const loadReady = async (width = 1280, height = 900, query = 'ready') => {
  await page.setViewportSize({ width, height })
  await page.goto(origin + '/__artist_align_zoom_test?' + query)
  await page.waitForFunction(() => (
    window.vm?.playlist.library.allSongs.length === 8
    && !window.vm.playlist.library.isImportPending
  ))
}

const selectCategory = async category => {
  await page.evaluate(category => {
    const lib = window.vm.playlist.library
    if (lib.route.categoryId !== category) lib.onSelectCategory(category)
    else if (category === 'artist' && lib.artistLocation) lib.onArtistLocationChange(null)
    else if (category === 'year' && lib.yearLocation) lib.onYearLocationChange(null)
  }, category)
  await page.waitForFunction(category => {
    const lib = window.vm.playlist.library
    if (lib.route.categoryId !== category) return false
    if (lib.allSongsMetadataStatus !== 'ready') return false
    if (category === 'artist') return lib.artistLocation === null
    if (category === 'year') return lib.yearLocation === null
    return true
  }, category)
  await page.waitForFunction(() => document.querySelectorAll('.album-library-content:not([inert])').length === 1)
}

const openArtistOverview = async (artistName = 'Singer A', level) => {
  if (level !== undefined) {
    await page.evaluate(level => localStorage.setItem('spmusic.artist-albums.layout-level.v1', String(level)), level)
  }
  await selectCategory('artist')
  const card = activePanel().locator('.artist-card').filter({
    has: page.locator('.folder-name', { hasText: new RegExp('^' + artistName + '$') }),
  }).first()
  await card.waitFor()
  await card.click()
  await page.waitForFunction(() => (
    document.querySelectorAll('.album-library-content:not([inert])').length === 1
    && document.querySelector('.album-library-content:not([inert])')?.dataset.artistView === 'albums'
  ))
  await activePanel().locator('.artist-all-songs').waitFor()
  await page.waitForFunction(expected => (
    expected === undefined
    || document.querySelector('.album-library-content:not([inert]) > [data-layout-level]')?.dataset.layoutLevel === String(expected)
  ), level)
  await settleFrames()
}

const openYearOverview = async (yearLabel = '2022', yearValue = 2022, level) => {
  if (level !== undefined) {
    await page.evaluate(level => localStorage.setItem('spmusic.year-albums.layout-level.v1', String(level)), level)
  }
  await selectCategory('year')
  const card = activePanel().locator('.year-card').filter({
    has: page.locator('.folder-name', { hasText: new RegExp('^' + yearLabel + '$') }),
  }).first()
  await card.waitFor()
  await card.click()
  await page.waitForFunction(expectedYear => (
    document.querySelectorAll('.album-library-content:not([inert])').length === 1
    && document.querySelector('.album-library-content:not([inert])')?.dataset.yearView === 'albums'
    && window.vm.playlist.library.yearLocation?.year === expectedYear
  ), yearValue)
  await activePanel().locator('.year-all-songs').waitFor()
  await page.waitForFunction(expected => (
    expected === undefined
    || document.querySelector('.album-library-content:not([inert]) > [data-layout-level]')?.dataset.layoutLevel === String(expected)
  ), level)
  await settleFrames()
}

const openArtistAlbumDetail = async (albumName = 'Alpha Album', level) => {
  if (level !== undefined) {
    await page.evaluate(level => localStorage.setItem('spmusic.artist-tracks.layout-level.v1', String(level)), level)
  }
  await openArtistOverview('Singer A')
  const albumCard = activePanel().locator('.album-card:not(.artist-card)').filter({
    has: page.locator('.folder-name', { hasText: new RegExp('^' + albumName + '$') }),
  }).first()
  await albumCard.waitFor()
  await albumCard.click()
  await page.waitForFunction(() => (
    document.querySelectorAll('.album-library-content:not([inert])').length === 1
    && document.querySelector('.album-library-content:not([inert])')?.dataset.albumDetail === 'true'
  ))
  await activePanel().locator('.album-songs .playlist-card').first().waitFor()
  await page.waitForFunction(expected => (
    expected === undefined
    || document.querySelector('.album-library-content:not([inert]) > [data-layout-level]')?.dataset.layoutLevel === String(expected)
  ), level)
  await settleFrames()
}

const openArtistAllSongs = async level => {
  if (level !== undefined) {
    await page.evaluate(level => localStorage.setItem('spmusic.artist-tracks.layout-level.v1', String(level)), level)
  }
  await openArtistOverview('Singer A')
  await activePanel().locator('.artist-all-songs').click()
  await page.waitForFunction(() => (
    document.querySelectorAll('.album-library-content:not([inert])').length === 1
    && document.querySelector('.album-library-content:not([inert])')?.dataset.artistView === 'songs'
  ))
  await activePanel().locator('.album-songs .playlist-card').first().waitFor()
  await page.waitForFunction(expected => (
    expected === undefined
    || document.querySelector('.album-library-content:not([inert]) > [data-layout-level]')?.dataset.layoutLevel === String(expected)
  ), level)
  await settleFrames()
}

const measureOverviewAlignment = async () => {
  return activePanel().evaluate(panel => {
    const row = panel.querySelector('.artist-all-songs')
    const cover = row.querySelector('.artist-all-songs-cover')
    const hero = panel.querySelector(':scope > .playlist-hero')
    const list = panel.querySelector('.album-list')
    const firstCardEl = list.querySelector('.album-card')
    const firstCardCoverEl = firstCardEl?.querySelector('.folder-cover')
    const rowRect = row.getBoundingClientRect()
    const coverRect = cover.getBoundingClientRect()
    const heroRect = hero.getBoundingClientRect()
    const panelRect = panel.getBoundingClientRect()
    const firstCardRect = firstCardEl ? firstCardEl.getBoundingClientRect() : null
    const firstCardCoverRect = firstCardCoverEl ? firstCardCoverEl.getBoundingClientRect() : null
    const rowStyle = getComputedStyle(row)
    const listStyle = getComputedStyle(list)
    return {
      level: Number(panel.querySelector(':scope > [data-layout-level]').dataset.layoutLevel),
      flow: list.dataset.folderFlow,
      panelLeft: panelRect.left,
      row: {
        left: rowRect.left,
        right: rowRect.right,
        width: rowRect.width,
        paddingLeft: rowStyle.paddingLeft,
        marginLeft: rowStyle.marginLeft,
      },
      cover: { left: coverRect.left },
      hero: { left: heroRect.left },
      listPaddingLeft: listStyle.paddingLeft,
      listPaddingTop: listStyle.paddingTop,
      listColumnGap: listStyle.columnGap,
      listJustifyContent: listStyle.justifyContent,
      firstCard: firstCardRect ? { left: firstCardRect.left, width: firstCardRect.width, coverLeft: firstCardCoverRect ? firstCardCoverRect.left : null } : null,
    }
  })
}

const assertZeroJumpAlignment = async (kind, levels) => {
  for (const [width, height] of [[1280, 900], [640, 900]]) {
    await loadReady(width, height, `align=${kind}&w=${width}`)
    let baseline = null
    for (const level of levels) {
      if (kind === 'artist') {
        await page.evaluate(level => {
          localStorage.setItem('spmusic.artist-albums.layout-level.v1', String(level))
          if (window.vm.playlist.library.artistLocation) window.vm.playlist.library.onArtistLocationChange(null)
        }, level)
        if (baseline === null) {
          await openArtistOverview('Singer A', level)
        } else {
          await page.waitForFunction(() => document.querySelector('.album-library-content:not([inert])')?.dataset.artistRoot === 'true')
          await page.evaluate(() => {
            window.vm.playlist.library.onArtistLocationChange({ artistKey: JSON.stringify(['artist', 'Singer A']), view: 'albums' })
          })
          await page.waitForFunction(expected => (
            document.querySelectorAll('.album-library-content:not([inert])').length === 1
            && document.querySelector('.album-library-content:not([inert])')?.dataset.artistView === 'albums'
            && document.querySelector('.album-library-content:not([inert]) > [data-layout-level]')?.dataset.layoutLevel === String(expected)
          ), level)
          await activePanel().locator('.artist-all-songs').waitFor()
          await settleFrames()
        }
      } else {
        await page.evaluate(level => {
          localStorage.setItem('spmusic.year-albums.layout-level.v1', String(level))
          if (window.vm.playlist.library.yearLocation) window.vm.playlist.library.onYearLocationChange(null)
        }, level)
        if (baseline === null) {
          await openYearOverview('2022', 2022, level)
        } else {
          await page.waitForFunction(() => document.querySelector('.album-library-content:not([inert])')?.dataset.yearView === 'root')
          await page.evaluate(() => {
            window.vm.playlist.library.onYearLocationChange({ year: 2022, view: 'albums' })
          })
          await page.waitForFunction(expected => (
            document.querySelectorAll('.album-library-content:not([inert])').length === 1
            && document.querySelector('.album-library-content:not([inert])')?.dataset.yearView === 'albums'
            && document.querySelector('.album-library-content:not([inert]) > [data-layout-level]')?.dataset.layoutLevel === String(expected)
          ), level)
          await activePanel().locator('.year-all-songs').waitFor()
          await settleFrames()
        }
      }

      const current = await measureOverviewAlignment()
      assert.equal(current.level, level, `${kind} ${width}x${height} mounted at level ${level}`)
      assert(Math.abs(current.row.left - current.hero.left) < 0.5, `${kind} ${width}x${height} level ${level}: row.left (${current.row.left}) aligns with hero.left (${current.hero.left})`)
      if (current.flow === 'text') {
        assert.equal(current.listPaddingLeft, '25px', `${kind} ${width}x${height} level ${level}: text .album-list paddingLeft === 25px`)
      }
      if (kind === 'artist' || kind === 'year') {
        assert(current.firstCard, `${kind} ${width}x${height} level ${level}: first .album-card is rendered`)
        if (current.flow === 'tile') {
          assert.equal(current.listJustifyContent, 'center', `${kind} ${width}x${height} level ${level}: tile .album-list justifyContent === center`)
          assert.equal(current.listPaddingTop, '0px', `${kind} ${width}x${height} level ${level}: tile .album-list paddingTop === 0px`)
          assert.equal(current.listColumnGap, level === 2 ? '21px' : '28px', `${kind} ${width}x${height} level ${level}: tile .album-list columnGap === ${level === 2 ? '21px' : '28px'}`)
        } else {
          assert(Math.abs(current.firstCard.left - current.hero.left) < 0.5, `${kind} ${width}x${height} level ${level}: non-tile firstCard.left (${current.firstCard.left}) aligns with hero.left (${current.hero.left})`)
        }
      }
      if (!baseline) {
        baseline = current
      } else {
        assert(Math.abs(current.row.left - baseline.row.left) < 0.5, `${kind} ${width}x${height} level ${level}: row.left unchanged (${current.row.left} vs ${baseline.row.left})`)
        assert(Math.abs(current.row.right - baseline.row.right) < 0.5, `${kind} ${width}x${height} level ${level}: row.right unchanged (${current.row.right} vs ${baseline.row.right})`)
        assert(Math.abs(current.row.width - baseline.row.width) < 0.5, `${kind} ${width}x${height} level ${level}: row.width unchanged (${current.row.width} vs ${baseline.row.width})`)
        assert.equal(current.row.paddingLeft, baseline.row.paddingLeft, `${kind} ${width}x${height} level ${level}: paddingLeft unchanged`)
        assert.equal(current.row.marginLeft, baseline.row.marginLeft, `${kind} ${width}x${height} level ${level}: marginLeft unchanged`)
        assert(Math.abs(current.cover.left - baseline.cover.left) < 0.5, `${kind} ${width}x${height} level ${level}: cover.left unchanged (${current.cover.left} vs ${baseline.cover.left})`)
        if ((kind === 'artist' || kind === 'year') && width > 650 && current.flow !== 'tile') {
          assert(Math.abs(current.firstCard.left - current.hero.left) < 0.5, `${kind} ${width}x${height} level ${level}: non-tile firstCard.left stays aligned with hero.left`)
        }
      }
    }
    console.log(`ALIGNMENT_ZERO_JUMP ${kind} ${width}x${height} levels=[${levels.join(',')}] passed`)
  }
}

const ctrlWheel = async (point, delta = 80) => {
  await page.keyboard.down('Control')
  await page.mouse.move(point.x, point.y)
  await page.mouse.wheel(0, delta)
  await page.keyboard.up('Control')
  await page.waitForTimeout(220)
}

const trackpadPinch = async (point, delta = 80) => {
  await cdp.send('Input.dispatchMouseEvent', {
    type: 'mouseWheel',
    x: point.x,
    y: point.y,
    deltaX: 0,
    deltaY: delta,
    modifiers: 2,
  })
  await page.waitForTimeout(420)
}

const touchPinch = async (point, startSpread = 45, endSpread = 100, vertical = false) => {
  const touches = spread => vertical ? [
    { x: point.x, y: point.y - spread, id: 1, radiusX: 2, radiusY: 2 },
    { x: point.x, y: point.y + spread, id: 2, radiusX: 2, radiusY: 2 },
  ] : [
    { x: point.x - spread, y: point.y, id: 1, radiusX: 2, radiusY: 2 },
    { x: point.x + spread, y: point.y, id: 2, radiusX: 2, radiusY: 2 },
  ]
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: touches(startSpread) })
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: touches(endSpread) })
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await page.waitForTimeout(240)
  const scale = await page.evaluate(() => visualViewport.scale)
  await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 1 })
  return scale
}

const findCardCenter = async selector => {
  const card = activePanel().locator(selector).first()
  await card.scrollIntoViewIfNeeded()
  await settleFrames()
  const box = await card.boundingBox()
  assert(box && box.width > 0 && box.height > 0, `card ${selector} has visible box`)
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

const findPanelBlankPoint = async () => {
  const tryFind = () => activePanel().evaluate(panel => {
    const grid = panel.querySelector(':scope > [data-layout-level]')
    const panelRect = panel.getBoundingClientRect()
    const gridRect = grid.getBoundingClientRect()
    const dock = document.querySelector('.playlist-playback-dock:not([inert])')?.getBoundingClientRect()
    const quickIndex = panel.parentElement?.querySelector('.playlist-management-quick-index')?.getBoundingClientRect()
    const bottom = Math.min(panelRect.bottom, dock?.top ?? innerHeight, innerHeight)
    const right = Math.min(panelRect.right, quickIndex?.left ?? panelRect.right)
    const isCleanBlank = (x, y) => {
      const target = document.elementFromPoint(x, y)
      return Boolean(
        target
        && panel.contains(target)
        && !target.closest('.album-card, .playlist-card, .artist-all-songs, .playlist-hero, button, a[href], input, textarea, select, [role="button"], .playlist-management-quick-index, .playlist-playback-dock, .playlist-library-sidebar'),
      )
    }

    // Prefer panel area strictly outside gridRef (below the list / bottom padding).
    for (let y = bottom - 12; y > Math.max(panelRect.top + 340, gridRect.bottom + 4); y -= 8) {
      for (const fraction of [0.5, 0.38, 0.62]) {
        const x = panelRect.left + (right - panelRect.left) * fraction
        if ([-45, 0, 45].every(dx => x + dx > panelRect.left + 8 && x + dx < right - 8 && isCleanBlank(x + dx, y))) {
          return { x, y, outsideGrid: true }
        }
      }
    }

    // Fallback: blank area to the right of tile cards inside the grid row.
    for (const card of panel.querySelectorAll('.album-card, .playlist-card')) {
      const rect = card.getBoundingClientRect()
      const y = rect.top + Math.min(rect.height / 2, 48)
      if (y <= panelRect.top + 20 || y >= bottom - 20) continue
      const xStart = rect.right + 60
      const xEnd = right - 60
      for (let x = xStart; x <= xEnd; x += 40) {
        if ([-45, 0, 45].every(dx => isCleanBlank(x + dx, y))) {
          return { x, y, outsideGrid: false }
        }
      }
    }
    return null
  })

  let point = await tryFind()
  if (!point) {
    await activePanel().evaluate(panel => { panel.scrollTop = panel.scrollHeight })
    await settleFrames()
    point = await tryFind()
  }
  assert(point, 'found clean hit-testable panel whitespace for zoom & two-finger pinch')
  return point
}

const findHeroArtworkBlankPoint = async () => {
  await activePanel().evaluate(panel => { panel.scrollTop = 0 })
  await settleFrames()
  const point = await activePanel().evaluate(panel => {
    const artwork = panel.querySelector(':scope > .playlist-hero .playlist-hero-artwork')
    if (!artwork) return null
    const rect = artwork.getBoundingClientRect()
    const isHeroBg = (x, y) => {
      const target = document.elementFromPoint(x, y)
      return Boolean(
        target
        && artwork.contains(target)
        && !target.closest('button, a[href], [role="button"], .playlist-hero-copy, .playlist-hero-category, .playlist-hero-actions'),
      )
    }
    for (const yRatio of [0.28, 0.38, 0.2]) {
      for (const xRatio of [0.55, 0.7, 0.4]) {
        const x = rect.left + rect.width * xRatio
        const y = rect.top + rect.height * yRatio
        if ([-45, 0, 45].every(dx => isHeroBg(x + dx, y))) {
          return { x, y }
        }
      }
    }
    return null
  })
  assert(point, 'found clean hit-testable .playlist-hero-artwork background point')
  return point
}

const verifyAllThreeGesturesZoom = async (label, getPoint, trackpadDelta = 80) => {
  const p1 = await getPoint()
  const l0 = await layoutLevel()
  await ctrlWheel(p1, 80)
  const l1 = await layoutLevel()
  assert.equal(l1, l0 + 1, `${label}: Ctrl+wheel increments layout level (${l0} -> ${l1})`)

  const p2 = await getPoint()
  await trackpadPinch(p2, trackpadDelta)
  const l2 = await layoutLevel()
  const expectedAfterTrackpad = l1 + (trackpadDelta < 0 ? -1 : 1)
  assert.equal(l2, expectedAfterTrackpad, `${label}: CDP trackpad pinch shifts layout level (${l1} -> ${l2})`)

  const p3 = await getPoint()
  const scale = await touchPinch(p3, 45, 100)
  const l3 = await layoutLevel()
  assert.equal(l3, l2 - 1, `${label}: CDP two-finger touch spread decrements layout level (${l2} -> ${l3})`)
  assert.equal(scale, 1, `${label}: two-finger pinch suppresses native page zoom`)
}

const verifyProtectedTarget = async (label, target, { spread = 45, vertical = false, bottomInset } = {}) => {
  const getPoint = async () => {
    // A protected wheel event can still scroll the panel and move the control.
    await target.scrollIntoViewIfNeeded()
    const box = await target.boundingBox()
    assert(box && box.width > 0 && box.height > 0, `${label}: protected control visible`)
    const point = { x: box.x + box.width / 2, y: box.y + (bottomInset === undefined ? box.height / 2 : box.height - bottomInset) }
    assert(await target.evaluate((element, position) => element.contains(document.elementFromPoint(position.x, position.y)), point),
      `${label}: gesture point hits the protected control`)
    return point
  }
  const before = await layoutLevel()
  await ctrlWheel(await getPoint(), 80)
  assert.equal(await layoutLevel(), before, `${label}: Ctrl+wheel does not change layout level`)
  await trackpadPinch(await getPoint(), 80)
  assert.equal(await layoutLevel(), before, `${label}: CDP trackpad pinch does not change layout level`)
  await touchPinch(await getPoint(), spread, spread + 55, vertical)
  assert.equal(await layoutLevel(), before, `${label}: CDP two-finger touch does not change layout level`)
}

try {
  // 1. 对齐零跳动断言（1280x900 与 640x900）
  await assertZeroJumpAlignment('artist', [0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
  await assertZeroJumpAlignment('year', [0, 1, 2, 3, 4, 5, 6, 7, 8, 9])

  // 2. 全区域视图切换断言（1280x900，覆盖艺术家概览页 / 专辑详情页 / 所有艺术家歌曲页）
  const pages = [
    {
      name: 'artist-overview',
      storageKey: 'spmusic.artist-albums.layout-level.v1',
      cardSelector: '.album-card:not(.artist-card)',
      open: level => openArtistOverview('Singer A', level),
    },
    {
      name: 'artist-album-detail',
      storageKey: 'spmusic.artist-tracks.layout-level.v1',
      cardSelector: '.album-songs .playlist-card',
      open: level => openArtistAlbumDetail('Alpha Album', level),
    },
    {
      name: 'artist-all-songs',
      storageKey: 'spmusic.artist-tracks.layout-level.v1',
      cardSelector: '.album-songs .playlist-card',
      open: level => openArtistAllSongs(level),
    },
  ]

  for (const scenario of pages) {
    // 2a. 卡片/列表项、留白区域、Hero 空白背景均支持三种手势缩放
    await loadReady(1280, 900, `zoom=${scenario.name}`)
    await scenario.open(1)
    await verifyAllThreeGesturesZoom(`${scenario.name} [card]`, () => findCardCenter(scenario.cardSelector))

    // Keep whitespace transitions inside tile levels (1 -> 2 -> 1 -> 0) so right-side/below blank areas stay open
    await page.evaluate(key => localStorage.setItem(key, '1'), scenario.storageKey)
    await scenario.open(1)
    await verifyAllThreeGesturesZoom(`${scenario.name} [whitespace]`, () => findPanelBlankPoint(), -80)

    await page.evaluate(key => localStorage.setItem(key, '4'), scenario.storageKey)
    await scenario.open(4)
    await verifyAllThreeGesturesZoom(`${scenario.name} [hero-artwork]`, () => findHeroArtworkBlankPoint())

    // 2b. Hero 按钮、侧栏（1280px）、底部播放栏手势保护
    const heroBtn = activePanel().locator(':scope > .playlist-hero .playlist-hero-play-button')
    await verifyProtectedTarget(`${scenario.name} [protected-hero-button]`, heroBtn, { spread: 10 })

    const sidebarTarget = page.locator('.playlist-library-sidebar:not([inert]):visible .playlist-library-category').first()
    await verifyProtectedTarget(`${scenario.name} [protected-sidebar]`, sidebarTarget, { spread: 30 })

    const dockTarget = page.locator('.playlist-playback-dock:not([inert])').first()
    await verifyProtectedTarget(`${scenario.name} [protected-dock]`, dockTarget, { bottomInset: 28 })

    const quickIndex = page.locator('.album-library:not([inert]) > .playlist-management-quick-index').first()
    if (await quickIndex.count()) {
      const quickIndexBox = await quickIndex.boundingBox()
      assert(quickIndexBox && quickIndexBox.height > 80, `${scenario.name}: quick index visible`)
      await verifyProtectedTarget(`${scenario.name} [protected-quick-index]`, quickIndex, { spread: 20, vertical: true })
    }

    console.log(`ZOOM_AND_PROTECTION ${scenario.name} passed`)
  }

  // 3. 歌曲卡片视图无格式行回归断言（专辑详情页 & 所有艺术家歌曲页）
  await loadReady(1280, 900, 'format=regression')
  for (const songView of [
    { name: 'artist-album-detail', open: level => openArtistAlbumDetail('Alpha Album', level) },
    { name: 'artist-all-songs', open: level => openArtistAllSongs(level) },
  ]) {
    for (const tileLevel of [0, 1, 2]) {
      await songView.open(tileLevel)
      const cardCount = await activePanel().locator('.album-songs .playlist-card').count()
      assert(cardCount > 0, `${songView.name} level ${tileLevel}: song cards mounted`)
      assert.equal(
        await activePanel().locator('.album-songs .playlist-card-format').count(),
        0,
        `${songView.name} level ${tileLevel} (tile): no .playlist-card-format rendered`,
      )
    }

    await songView.open(3)
    const rowCardCount = await activePanel().locator('.album-songs .playlist-card').count()
    const visibleFormatCount = await activePanel().locator('.album-songs .playlist-card-format:visible').count()
    assert(rowCardCount > 0, `${songView.name} level 3: row cards mounted`)
    assert.equal(visibleFormatCount, rowCardCount, `${songView.name} level 3 (row): .playlist-card-format visible on every song row`)
    console.log(`FORMAT_LINE_REGRESSION ${songView.name} tile(0,1,2)=0 row(3)=${visibleFormatCount} passed`)
  }

  assert.deepEqual(errors, [], 'no uncaught pageerror')
  assert.deepEqual(consoleErrors, [], 'no console.error')
  console.log('ALL_PASSED: artist/year zero-jump alignment, full-area zoom & protection, and song tile format-line regression')
} catch (error) {
  console.error('TEST_FAILURE', { url: page.url(), errors, consoleErrors })
  throw error
} finally {
  await browser.close()
}
