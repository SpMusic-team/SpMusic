import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import initSqlJs from 'sql.js'
import { zipSync } from 'fflate'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.SPMUSIC_PLAYWRIGHT || 'playwright')
const SQL = await initSqlJs()
const db = new SQL.Database()
db.run(`
  CREATE TABLE playlists (_id INTEGER, name TEXT);
  INSERT INTO playlists VALUES (1,'收藏');
  CREATE TABLE tracks (_id INTEGER, playlist_id INTEGER, path TEXT, rating INTEGER, played_at INTEGER, played_times INTEGER, total_played_times INTEGER,last_pos INTEGER);
  INSERT INTO tracks VALUES (1,1,'primary/A/Song.flac',4,100,3,6,0),
    (2,1,'primary/C/Song.flac',5,200,2,2,5000),(3,NULL,'primary/A/Song.flac',4,300,6,6,12000);
`)
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')
const bytes = zipSync({'lists-export':db.export(),'selected_playlist/收藏.png':png,
  'selected_aa/Artist - Album.png':png,'selected_aa/broken.jpg':new Uint8Array(3),'settings-export':new Uint8Array(5)})
db.close()
const browser = await chromium.launch({channel:'msedge'})
try {
  const page = await browser.newPage()
  const origin = process.env.SPMUSIC_TEST_ORIGIN || 'http://127.0.0.1:5173'
  await page.goto(origin+'/src/features/player/services/settingsBackup.ts')
  const download = page.waitForEvent('download')
  const result = await page.evaluate(async bytes=>{
    const {previewBackup,exportBackup} = await import('/src/features/player/services/settingsBackup.ts')
    const tracks = ['A','B'].map(id=>({id,available:true,fileName:'Song.flac',sourcePath:'D:/'+id+'/Song.flac'}))
    const file = new File([new Uint8Array(bytes)],'test.poweramp-backup')
    const {choices} = await import('/src/features/player/hooks/artChoices.ts')
    const albums = [{key:'example',name:'Album',artist:'Artist',songs:[{...tracks[0],track:{}}]}]
    const {readPoweramp,resolvePositionDurations} = await import('/src/features/player/services/poweramp.ts')
    const library = {tracks,albums}
    const warning = await resolvePositionDurations(await readPoweramp(file),library,async paths=>{
      if (paths.length!==1 || paths[0]!==tracks[0].sourcePath) throw Error('unexpected probe path')
      return [{sourcePath:paths[0],durationMs:3600000}]
    })
    if (warning) throw Error(warning)
    const plan = await previewBackup(file,()=>library)
    if (!plan.summary.includes('2/3') || !plan.summary.includes('加密')) throw Error(plan.summary)
    if (localStorage.length) throw Error('preview wrote to storage')
    await plan.apply(plan.available)
    const art = await choices()
    if (art.length !== 2 || !art.some(c=>c.key.startsWith('playlist:custom:\0') && c.image.size)
      || !art.some(c=>c.key==='album:example' && c.members[0]===tracks[0].sourcePath)) throw Error('cover mapping failed')
    await choices({key:'album:example',image:null})
    await plan.apply(plan.available)
    if ((await choices()).find(c=>c.key==='album:example').image !== null) throw Error('manual cover replaced')
    if (JSON.parse(localStorage['spmusic.library.positions.v1'])['D:/A/Song.flac'].time !== 12000) throw Error('missing position')
    const lists = JSON.parse(localStorage['spmusic.custom-playlists.v1']).playlists
    const key = 'spmusic.player.startup-page.v1'
    localStorage[key] = 'all-songs'
    localStorage['spmusic.player.session.v1'] = 'private'
    await exportBackup(['设置','自建播放列表'])
    return {count:lists.length, ids:lists[0].tracks.map(t=>t.available?t.id:null),
      played:JSON.parse(localStorage['spmusic.most-played.v1']).entries,
      ratings:JSON.parse(localStorage['spmusic.track-ratings.v1']).entries}
  },Array.from(bytes))
  assert.deepEqual(result,{count:1,ids:['A',null],played:[{sourcePath:'D:/A/Song.flac',lastPlayedAt:300,playCount:6}],ratings:[{trackId:'A',rating:4}]})
  const raw = await readFile(await (await download).path(),'utf8')
  assert.deepEqual(Object.keys(JSON.parse(raw).values).sort(),['spmusic.custom-playlists.v1','spmusic.player.startup-page.v1'])
  assert.deepEqual(await page.evaluate(async raw=>{
    const {previewBackup} = await import('/src/features/player/services/settingsBackup.ts')
    localStorage.clear()
    const plan = await previewBackup(new File([raw],'test.spmusic-backup'),()=>({tracks:[]}))
    await plan.apply(['设置'])
    return {...localStorage}
  },raw),{'spmusic.player.startup-page.v1':'all-songs'})
} finally { await browser.close() }
