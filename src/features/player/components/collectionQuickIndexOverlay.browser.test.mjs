// Geometry/interaction regression: quick-index visibility must not reserve content space.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
const require=createRequire(import.meta.url)
const {chromium}=require(process.env.SPMUSIC_PLAYWRIGHT||'playwright')
const origin=process.env.SPMUSIC_TEST_ORIGIN||'http://127.0.0.1:5173'
const entry=await(await fetch(origin+'/src/main.tsx')).text()
const dependency=name=>{const match=entry.match(new RegExp('"(/node_modules/\\.vite/deps/'+name.replaceAll('.','\\.')+'[^"\\n]*)"'));assert(match);return match[1]}
const fixtureFrom=file=>{const source=readFileSync(new URL(file,import.meta.url),'utf8');const match=source.match(/const fixture = (`[\s\S]*?`)\r?\nconst html/);assert(match);return runInNewContext(match[1],{dependency})}
const fixtures={filesystem:fixtureFrom('./artistLibrary.browser.test.mjs'),playlists:fixtureFrom('./playlistManagementLayouts.browser.test.mjs')}
fixtures.longSongs = fixtureFrom('./albumEntryPerformance.browser.test.mjs')
  .replace("'Zed song '", "String.fromCharCode(65+Math.floor(Number(row.id.slice(4))/40))+' song '")
  .replace("'/music/Zed'+String(i).padStart(2,'0')+'/song.flac'", "'/music/'+String.fromCharCode(65+Math.floor(i/40))+'Dir'+String(i).padStart(3,'0')+'/song.flac'")
  .replace("'Zed '+String(i).padStart(2,'0')", "String.fromCharCode(65+Math.floor(i/40))+' Album '+String(i).padStart(3,'0')")
const service=(await(await fetch(origin+'/src/features/player/services/audioCommands.ts')).text())
 .replace(/import \{ convertFileSrc, invoke \} from [^;]+;/,'const invoke=(...args)=>window.backendInvoke(...args);const convertFileSrc=path=>path;')
 .replace(/import \{ listen \} from [^;]+;/,'const listen=async(name,callback)=>{(window.listeners??={})[name]=callback;return ()=>{if(window.listeners[name]===callback)delete window.listeners[name]};};')
const realSurface=await(await fetch(origin+'/src/features/player/components/PlayerSurface.tsx')).text()
const surface=`import React from '${dependency('react.js')}';import {PlayerSurface as RealSurface} from '/__index_real_surface.js';export function PlayerSurface(props){window.vm=props.viewModel;return React.createElement(RealSurface,props)}`
const html=(await(await fetch(origin)).text()).replace(/src="\/src\/[^\"]+"/,'src="/__index_fixture.js"')
const browser=await chromium.launch({headless:true,channel:'msedge',args:['--disable-features=LocalNetworkAccessChecks,LocalNetworkAccessChecksWebSockets']})
const report=[]
async function open(width,kind){
 const page=await browser.newPage({viewport:{width,height:1000},reducedMotion:'reduce'});page.setDefaultTimeout(12000)
 const errors=[];page.on('pageerror',error=>errors.push(error.message))
 await page.route('**/src/features/player/services/audioCommands.ts*',route=>route.fulfill({contentType:'text/javascript',body:service}))
 await page.route('**/src/features/player/components/PlayerSurface.tsx*',route=>route.fulfill({contentType:'text/javascript',body:surface}))
 await page.route('**/__index_real_surface.js',route=>route.fulfill({contentType:'text/javascript',body:realSurface}))
 await page.route('**/__index_fixture.js',route=>route.fulfill({contentType:'text/javascript',body:fixtures[kind]}))
 await page.route('**/__index_test?*',route=>route.fulfill({contentType:'text/html',body:html}))
 await page.addInitScript(()=>{localStorage.setItem('spmusic.player.startup-page.v1','media-library');localStorage.removeItem('spmusic.player.session.v1')})
 if(kind==='longSongs')await page.addInitScript(()=>localStorage.setItem('spmusic.all-songs.layout-level.v1','2'))
 await page.goto(origin+'/__index_test?fixture='+kind);await page.evaluate(()=>document.fonts.ready)
 if(kind==='filesystem')await page.waitForFunction(()=>window.vm?.playlist.library.allSongs.length===50&&!window.vm.playlist.library.isImportPending)
 return {page,errors}
}
async function verify(page,category,width){
 console.log('QUICK_INDEX_CASE',category,width)
 if(category==='folders'){
  // Only the flat folder category has an alphabetic index. The hierarchy
  // navigates by directory and must not inherit the preceding flat index.
  const hierarchy=page.locator('[data-folder-category="folders"]:not([inert])')
  await hierarchy.locator('.folder-row').first().waitFor()
  await page.locator('.playlist-management-quick-index:visible').waitFor({state:'hidden'})
  return
 }
 const nav=page.locator('.playlist-management-quick-index').last();await nav.waitFor()
 const snapshot=()=>nav.evaluate(node=>{
  const rect=n=>{const r=n.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}}
  const panel=node.parentElement.querySelector('.playlist-management-content:not([inert])')
  const grid=panel.querySelector('.all-songs-list,.album-list,.folder-directory-list,.playlist-management-grid')
  const cards=[...grid.querySelectorAll('.playlist-card,.folder-row,.playlist-management-card')]
  return {panel:rect(panel),grid:rect(grid),columns:getComputedStyle(grid).gridTemplateColumns,padding:[getComputedStyle(grid).paddingLeft,getComputedStyle(grid).paddingRight],cards:cards.map(rect)}
 })
 const geometry=await nav.evaluate(node=>({position:getComputedStyle(node).position,pointer:getComputedStyle(node).pointerEvents,parentWidth:node.parentElement.getBoundingClientRect().width,right:node.getBoundingClientRect().right}))
 assert.equal(geometry.position,'absolute',category+' index is an overlay');assert.equal(geometry.pointer,'auto')
 const shown=await snapshot();assert(shown.cards.length>0,category+' has actual cards')
 if(category==='songs')assert.equal(shown.padding[0],shown.padding[1],'songs has no asymmetric index reservation')
 else assert(parseFloat(shown.padding[1])<=parseFloat(shown.padding[0]),category+' has no additional right-side index reservation')
 await nav.evaluate(node=>node.style.display='none');await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
 assert.deepEqual(await snapshot(),shown,category+' index visibility does not change content bbox, cards or columns')
 await nav.evaluate(node=>node.style.display='');await nav.getByRole('button',{name:'返回列表顶部',exact:true}).press('Enter')
 assert.equal(await nav.getByRole('button',{name:'返回列表顶部',exact:true}).getAttribute('aria-current'),'true',category+' overlay still handles keyboard activation')
 report.push({category,width,columns:shown.columns,padding:shown.padding,panelWidth:shown.panel.width,gridWidth:shown.grid.width,cards:shown.cards.length})
}
async function verifyIndexLanding() {
  const { page, errors } = await open(2560, 'longSongs')
  await page.waitForFunction(() => window.vm?.playlist.library.allSongs.length === 1012 && !window.vm.playlist.library.isImportPending)
  await page.evaluate(() => window.vm.playlist.library.onSelectCategory('songs'))
  const grid = page.locator('.all-songs-list[data-content-window="bounded"]:visible')
  await grid.waitFor()
  const dragAndAssert = async (listLocator, itemSelector, label) => {
    const move = async key => {
      const box = await page.locator(`.playlist-management-quick-index:visible button[title="${key}"]`).boundingBox()
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    }
    const snapshot = () => listLocator.evaluate((list, selector) => {
      const panel = list.closest('.playlist-management-content')
      const top = panel.getBoundingClientRect().top
      const cards = [...list.querySelectorAll(selector)]
      const first = cards.find(card => card.getBoundingClientRect().top >= top)
      return {
        key: first.dataset.songKey || first.dataset.albumKey || first.dataset.folderPath,
        y: first.getBoundingClientRect().top - top,
        count: cards.length,
      }
    }, itemSelector)
    await move('A')
    await page.mouse.down()
    for (const key of ['P', 'G']) {
      await move(key)
      await page.waitForTimeout(60)
      const landing = await snapshot()
      await page.mouse.up()
      await page.waitForTimeout(350)
      const settled = await snapshot()
      assert(settled.count > landing.count, label + ': the leading buffer actually expanded')
      assert.equal(settled.key, landing.key, label + ': settled key matches landing key')
      assert.equal(settled.y, landing.y, label + ': restoring the wheel buffer must not move the indexed row')
      if (key === 'P') await page.mouse.down()
    }
  }
  const scrubAndAssert = async (listLocator, itemSelector, label) => {
    const moveKey = async key => {
      const box = await page.locator(`.playlist-management-quick-index:visible button[title="${key}"]`).boundingBox()
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    }
    const readState = () => listLocator.evaluate((list, selector) => {
      const panel = list.closest('.playlist-management-content')
      const top = panel.getBoundingClientRect().top
      const cards = [...list.querySelectorAll(selector)]
      const first = cards.find(card => card.getBoundingClientRect().top >= top)
      return {
        scrubbing: panel.dataset.quickIndexScrubbing ?? null,
        scrollingFast: list.dataset.scrollingFast ?? null,
        fastCount: panel.dataset.collectionFastCount ?? null,
        count: cards.length,
        key: first ? (first.dataset.songKey || first.dataset.albumKey || first.dataset.folderPath) : null,
        y: first ? first.getBoundingClientRect().top - top : null,
      }
    }, itemSelector)
    await page.evaluate(() => {
      if (!window.__quickIndexWrapped) {
        window.__quickIndexWrapped = true
        window.__quickIndexCalls = 0
        const orig = window.backendInvoke
        window.backendInvoke = (...args) => {
          if (args[0] === 'audio_load_track_thumbnail_path' || args[0] === 'audio_load_track_thumbnail' || args[0] === 'audio_load_folder_thumbnail_path' || args[0] === 'audio_load_folder_thumbnail') window.__quickIndexCalls += 1
          return orig(...args)
        }
      }
    })
    await moveKey('A')
    await page.mouse.down()
    await page.evaluate(() => { window.__quickIndexCalls = 0 })
    for (const key of ['D', 'H', 'L', 'P', 'T', 'X']) {
      await moveKey(key)
      await page.waitForTimeout(12)
    }
    const mid = await readState()
    const callsDuringScrub = await page.evaluate(() => window.__quickIndexCalls)
    assert.equal(mid.scrubbing, 'true', label + ': pointer drag marks panel as quick-index scrubbing')
    assert.equal(mid.scrollingFast, 'true', label + ': quick-index drag activates scrollingFast even across close letters')
    assert.equal(mid.fastCount, '1', label + ': quick-index drag increments panel collectionFastCount')
    assert.equal(callsDuringScrub, 0, label + ': intermediate letters during quick-index scrub do not dispatch cover reads')
    // Holding still on 'X' WITHOUT releasing the mouse must settle after 120ms
    // and dispatch visible covers immediately while pointer remains down.
    await page.waitForTimeout(220)
    const held = await readState()
    const callsWhileHeld = await page.evaluate(() => window.__quickIndexCalls)
    assert.equal(held.scrubbing, null, label + ': holding still without release clears quickIndexScrubbing')
    assert.equal(held.scrollingFast, null, label + ': holding still without release clears scrollingFast')
    assert.equal(held.fastCount, null, label + ': holding still without release clears collectionFastCount')
    assert(callsWhileHeld > 0, label + ': covers load while still holding on X without releasing pointer')
    // Slight jitter within the same 'X' key must not re-lock scrollingFast.
    const xBox = await page.locator('.playlist-management-quick-index:visible button[title="X"]').boundingBox()
    await page.mouse.move(xBox.x + xBox.width / 2 + 1, xBox.y + xBox.height / 2 + 1)
    await page.waitForTimeout(30)
    const jittered = await readState()
    assert.equal(jittered.scrubbing, null, label + ': jitter inside same key does not re-lock quickIndexScrubbing')
    assert.equal(jittered.scrollingFast, null, label + ': jitter inside same key does not re-lock scrollingFast')
    // Resuming drag while STILL holding mouse down must pause covers again.
    await page.evaluate(() => { window.__quickIndexCalls = 0 })
    for (const key of ['P', 'G']) {
      await moveKey(key)
      await page.waitForTimeout(12)
    }
    const resumedMid = await readState()
    const callsDuringResume = await page.evaluate(() => window.__quickIndexCalls)
    assert.equal(resumedMid.scrubbing, 'true', label + ': resumed drag re-marks quickIndexScrubbing')
    assert.equal(resumedMid.scrollingFast, 'true', label + ': resumed drag re-activates scrollingFast')
    assert.equal(resumedMid.fastCount, '1', label + ': resumed drag sets collectionFastCount')
    assert.equal(callsDuringResume, 0, label + ': resumed fast drag suppresses intermediate cover reads')
    await page.mouse.up()
    await page.waitForTimeout(60)
    const afterRelease = await readState()
    assert.equal(afterRelease.scrubbing, null, label + ': release clears scrubbing attribute')
    assert.equal(afterRelease.scrollingFast, null, label + ': release immediately clears scrollingFast to wake final covers')
    assert.equal(afterRelease.fastCount, null, label + ': release clears panel collectionFastCount')
    await page.waitForTimeout(350)
    const settled = await readState()
    assert(settled.count > afterRelease.count, label + ': wheel buffer expands after quick-index scrub release')
    assert.equal(settled.key, afterRelease.key, label + ': quick-index scrub settled key matches landing key')
    assert.equal(settled.y, afterRelease.y, label + ': quick-index scrub restoring wheel buffer keeps 0px row offset')
    // Reverse continuous scrub X -> G -> A
    await page.mouse.down()
    for (const key of ['G', 'A']) {
      await moveKey(key)
      await page.waitForTimeout(12)
    }
    const revMid = await readState()
    assert.equal(revMid.scrollingFast, 'true', label + ': reverse quick-index scrub activates scrollingFast')
    assert.equal(revMid.fastCount, '1', label + ': reverse quick-index scrub increments panel collectionFastCount')
    await page.mouse.up()
    await page.waitForTimeout(60)
    const revLanding = await readState()
    assert.equal(revLanding.scrollingFast, null, label + ': reverse release clears scrollingFast')
    assert.equal(revLanding.fastCount, null, label + ': reverse release clears panel collectionFastCount')
    await page.waitForTimeout(350)
    const revSettled = await readState()
    assert.equal(revSettled.key, revLanding.key, label + ': reverse quick-index scrub settled key matches landing key')
    assert.equal(revSettled.y, revLanding.y, label + ': reverse quick-index scrub keeps 0px row offset')
  }
  await dragAndAssert(grid, '.playlist-card', 'all songs L2')
  // Continuous fast scrub across many letters must activate scrollingFast immediately,
  // keep the compact buffer, suppress intermediate cover requests, clear fast state on
  // release, and keep exact 0px landing coordinates after buffer expansion.
  await scrubAndAssert(grid, '.playlist-card', 'all songs L2')
  // Toggle 仅显示标题 in-place so card heights shrink (L2 tile drops artist line)
  const heightBefore = await grid.locator('.playlist-card').first().evaluate(el => el.getBoundingClientRect().height)
  await page.locator('.playlist-management-content:not([inert]) .playlist-hero-more-button, .playlist-management-content:not([inert]) .playlist-management-more').first().click()
  await page.locator('[role="dialog"] button:has-text("列表选项")').first().click()
  await page.getByText('仅显示标题', { exact: true }).click()
  await page.keyboard.press('Escape')
  await grid.locator('.playlist-card').first().waitFor()
  await page.waitForFunction((before) => {
    const list = document.querySelector('.all-songs-list[data-title-only="true"]')
    const card = list?.querySelector('.playlist-card')
    return Boolean(card && card.getBoundingClientRect().height < before)
  }, heightBefore)
  await dragAndAssert(grid, '.playlist-card', 'all songs L2 titleOnly')
  // Album root
  await page.evaluate(() => window.vm.playlist.library.onSelectCategory('album'))
  const albumList = page.locator('.album-list:visible').last()
  await albumList.locator('.album-card').first().waitFor()
  await dragAndAssert(albumList, '.album-card', 'album root')
  await scrubAndAssert(albumList, '.album-card', 'album root')
  // Flat folder root
  await page.evaluate(() => window.vm.playlist.library.onSelectCategory('folder'))
  const folderList = page.locator('.folder-directory-list:visible').last()
  await folderList.locator('.folder-row').first().waitFor()
  await dragAndAssert(folderList, '.folder-row', 'flat folder root')
  await scrubAndAssert(folderList, '.folder-row', 'flat folder root')
  // Artist subpages (albums and songs for 'Zed Artist')
  await page.evaluate(() => window.vm.playlist.library.onSelectCategory('artist'))
  await page.locator('.album-list .album-card').first().waitFor()
  const artistKey = await page.evaluate(async () => {
    const { artistEntries } = await import('/src/features/player/model/artistLibrary.ts')
    return artistEntries(window.vm.playlist.library.allSongs, 'artist').find(entry => entry.name === 'Zed Artist')?.key
  })
  assert(artistKey, 'resolve Zed Artist key')
  await page.evaluate(key => window.vm.playlist.library.onArtistLocationChange({ artistKey: key, view: 'albums' }), artistKey)
  const artistAlbums = page.locator('[data-artist-view="albums"] .album-list:visible').last()
  await artistAlbums.locator('.album-card').first().waitFor()
  await dragAndAssert(artistAlbums, '.album-card', 'artist albums subpage')
  await page.evaluate(key => window.vm.playlist.library.onArtistLocationChange({ artistKey: key, view: 'songs' }), artistKey)
  const artistSongs = page.locator('[data-artist-view="songs"] .album-songs:visible').last()
  await artistSongs.locator('.playlist-card').first().waitFor()
  await dragAndAssert(artistSongs, '.playlist-card', 'artist songs subpage')
  assert.deepEqual(errors, [])
  await page.close()
  console.log('PASS all songs (default + titleOnly), album, folder, and artist subpages keep row coordinates')
}
try{
 await verifyIndexLanding()
 for(const width of [640,1280]){
  const {page,errors}=await open(width,'filesystem')
  for(const category of ['songs','folder','folders','album','artist']){
   await page.evaluate(category=>window.vm.playlist.library.onSelectCategory(category),category)
   await page.waitForFunction(category=>window.vm.playlist.library.route.categoryId===category,category)
   await page.waitForFunction(()=>window.vm.playlist.library.allSongsMetadataStatus==='ready')
   await verify(page,category,width)
  }
  // Unvirtualized list hold-without-release must also clear quickIndexScrubbing.
  await page.evaluate(()=>window.vm.playlist.library.onSelectCategory('songs'))
  await page.waitForFunction(()=>window.vm.playlist.library.route.categoryId==='songs')
  const holdNav=page.locator('.playlist-management-quick-index:visible').last()
  const aBtn=await holdNav.locator('button[title="A"]').boundingBox()
  await page.mouse.move(aBtn.x+aBtn.width/2,aBtn.y+aBtn.height/2)
  await page.mouse.down()
  const activeDuringHold=await page.locator('.playlist-management-content:not([inert])').first().evaluate(el=>el.dataset.quickIndexScrubbing??null)
  assert.equal(activeDuringHold,'true','unvirtualized songs sets quickIndexScrubbing on pointerdown')
  await page.waitForTimeout(220)
  const clearedWhileHeld=await page.locator('.playlist-management-content:not([inert])').first().evaluate(el=>el.dataset.quickIndexScrubbing??null)
  assert.equal(clearedWhileHeld,null,'unvirtualized songs clears quickIndexScrubbing after holding still without release')
  await page.mouse.up()
  assert.deepEqual(errors,[]);await page.close()
  const management=await open(width,'playlists');await verify(management.page,'playlists',width);assert.deepEqual(management.errors,[]);await management.page.close()
 }
 console.log('QUICK_INDEX_OVERLAY_GEOMETRY',JSON.stringify(report))
}finally{await browser.close()}
