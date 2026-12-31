import assert from 'node:assert/strict'
import { createCipheriv, createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import initSqlJs from 'sql.js'
import { zipSync } from 'fflate'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.SPMUSIC_PLAYWRIGHT || 'playwright')

function derivePowerampKey(password, salt, rounds = 8, keyLength = 32) {
  const out = Buffer.alloc(keyLength)
  let offset = 0
  let prev = null
  while (offset < keyLength) {
    const h = createHash('sha1')
    if (prev) h.update(prev)
    h.update(password)
    h.update(salt)
    let d = h.digest()
    for (let i = 1; i < rounds; i++) d = createHash('sha1').update(d).digest()
    const take = Math.min(d.length, keyLength - offset)
    d.copy(out, offset, 0, take)
    offset += take
    prev = d
  }
  return out
}

function encryptSettingsExport(sqliteBytes) {
  const iv = Buffer.from([12, 241, 214, 24, 24, 241, 107, 51, 235, 104, 120, 245, 32, 2, 250, 184])
  const key = derivePowerampKey(Buffer.from('A1094Settings%X|||XsettingsX', 'utf8'), iv.subarray(0, 8))
  const payload = Buffer.from('com.maxmpz.audioplayer.settings|' + Buffer.from(sqliteBytes).toString('base64'), 'utf8')
  const cipher = createCipheriv('aes-256-cbc', key, iv)
  const ct = Buffer.concat([cipher.update(payload), cipher.final()])
  return Buffer.from(ct.toString('base64'), 'utf8')
}

function buildPaP01Blob(preamp, bassDb, trebleDb, bands, flags = 0) {
  const count = 2 + bands.length
  const buf = Buffer.alloc(12 + count * 12)
  buf.write('PaP\x01', 0, 'latin1')
  buf.writeUInt16LE(count, 4)
  buf.writeUInt16LE(flags, 6)
  buf.writeFloatLE(preamp, 8)
  const writeBand = (idx, type, ch, gain, hz) => {
    const o = 12 + idx * 12
    buf.writeUInt8(type, o)
    buf.writeUInt8(ch, o + 1)
    buf.writeFloatLE(gain, o + 4)
    buf.writeUInt32LE(hz, o + 8)
  }
  writeBand(0, 0, 0, bassDb, 90)
  writeBand(1, 1, 0, trebleDb, 10000)
  bands.forEach(([hz, gain], i) => writeBand(2 + i, 2, 0x10, gain, hz))
  return buf
}

const SQL = await initSqlJs()

// Build rich lists-export DB covering all 4 export_types.
const listsDb = new SQL.Database()
listsDb.run(`
  CREATE TABLE playlists (_id INTEGER PRIMARY KEY, name TEXT);
  INSERT INTO playlists VALUES (1, '收藏');
  CREATE TABLE tracks (
    _id INTEGER PRIMARY KEY, playlist_id INTEGER, path TEXT, readable_name TEXT,
    file_type INTEGER, cue_offset_ms INTEGER, rating INTEGER,
    played_at INTEGER, played_fully_at INTEGER, played_times INTEGER,
    last_pos INTEGER, export_type INTEGER, preset_id INTEGER, total_played_times INTEGER
  );
  INSERT INTO tracks VALUES
    (1, 1, 'primary/A/Song.flac', 'Song Title', 1, 0, 0, 999999, 0, 0, 0, 1, NULL, 0),
    (2, 1, 'primary/C/Missing.flac', 'Missing Title', 1, 0, 5, 888888, 0, 2, 5000, 1, NULL, 2),
    (3, NULL, 'https://example.com/live', '测试电台', 23, 0, 0, 500, 0, 4, 0, 2, NULL, 4),
    (4, NULL, 'primary/A/Song.flac', 'Song Title', 1, 0, 4, 300, 0, 3, 12000, 3, NULL, 6),
    (5, NULL, '/storage/emulated/0/Music/B/Other.mp3', 'Other Song', 0, 0, 0, 0, 0, 0, 25000, 4, NULL, 0);
`)
const listsBytes = listsDb.export()
listsDb.close()

// Build real encrypted settings-export DB.
const settingsDb = new SQL.Database()
settingsDb.run(`
  CREATE TABLE prefs (_id INTEGER PRIMARY KEY, file INTEGER, name TEXT, type TEXT, value TEXT);
  INSERT INTO prefs VALUES
    (1, 1, 'crossfade_length_ms', 'i', '3000'),
    (2, 1, 'rg_type', 'i', '1'),
    (3, 1, 'restore_pos_min_dur', 'i', '20'),
    (4, 1, 'long_files_min_duration', 'i', '600000'),
    (5, 1, 'rating_type', 'i', '1'),
    (6, 1, 'start_at_lib', 'b', '1'),
    (7, 1, 'aa_higher_res', 'b', '1'),
    (8, 1, 'download_album_art', 'b', '1'),
    (9, 1, 'download_aa_wifi_only', 'b', '0'),
    (10, 1, 'playlist_insert_pos', 'i', '1'),
    (11, 1, 'previous_resets', 'b', '1'),
    (12, 1, 'lyrics_offset', 'i', '-250'),
    (13, 1, 'stream_timeout_ms', 'i', '45000'),
    (14, 1, 'most_played_files_limit', 'i', '120'),
    (15, 2, 'eq_eq_bands_enabled', 'b', '1'),
    (16, 2, 'eq_tone_bands_enabled', 'b', '0'),
    (17, 2, 'eq_limiter_enabled', 'b', '1'),
    (18, 2, 'eq_user_preset_id', 'l', '42'),
    (19, 2, 'dsp_balance', 'f', '0.25'),
    (20, 2, 'dsp_stereowide', 'f', '0.4'),
    (21, 2, 'dsp_mix_to_mono', 'b', '1'),
    (22, 1, 'aa_download_hd', 'b', '0'),
    (23, 1, 'keep_notification', 'b', '1'),
    (24, 1, 'send_old_api_aa', 'b', '0');
  CREATE TABLE eq_presets (_id INTEGER PRIMARY KEY, preset INTEGER, _data TEXT, name TEXT, bind_flags INTEGER, data_blob BLOB, parametric INTEGER, sort INTEGER);
  CREATE TABLE reverb_presets (_id INTEGER PRIMARY KEY, _data TEXT, name TEXT);
  INSERT INTO reverb_presets VALUES (1, '1=0.2;2=0.3;3=0.4;4=0.5;5=0.6;6=0.7;7=0.8;8=1.0;', '自定义大厅');
`)
const customEqBlob = buildPaP01Blob(-2.5, 3.0, 4.5, [[31, 4], [62, 2], [125, 0], [250, -1], [500, 0], [1000, 1], [2000, 2], [4000, 3], [8000, 2], [16000, 1]])
settingsDb.run('INSERT INTO eq_presets VALUES (42, 0, ?, ?, 0, ?, 0, 1)', ['', '我的定制曲线', customEqBlob])
const settingsBytes = settingsDb.export()
settingsDb.close()
const encryptedSettings = encryptSettingsExport(settingsBytes)

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
const png2 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')

const fullBackupBytes = zipSync({
  'lists-export': listsBytes,
  'settings-export': encryptedSettings,
  'selected_playlist/收藏.png': png,
  'selected_aa/Artist - Album.png': png,
  'album_art/Artist - Album.png': png2,
  'selected_aa/SingerX - SingleY.png': png,
  'selected_artist/Artist.png': png,
  'selected_composer/ComposerA.png': png,
  'selected_genre/Rock.png': png,
  'selected_aa/broken.jpg': new Uint8Array(3),
})

// Also build a backup with corrupt settings-export to verify graceful degradation.
const badSettingsBytes = zipSync({
  'lists-export': listsBytes,
  'settings-export': new Uint8Array(5),
})

// Optional local integration fixture. Never include private backup or library data in the repo.
const realBackupPath = process.env.SPMUSIC_POWERAMP_BACKUP
const realLibrary = process.env.SPMUSIC_POWERAMP_LIBRARY

const browser = await chromium.launch({ channel: 'msedge' })
try {
  const page = await browser.newPage()
  const origin = process.env.SPMUSIC_TEST_ORIGIN || 'http://127.0.0.1:5173'
  await page.goto(origin + '/src/features/player/services/settingsBackup.ts')
  const download = page.waitForEvent('download')

  const result = await page.evaluate(async ({ fullBackupBytes, badSettingsBytes }) => {
    const { previewBackup, exportBackup } = await import('/src/features/player/services/settingsBackup.ts')
    const { choices } = await import('/src/features/player/hooks/artChoices.ts')
    const { readPoweramp, resolvePositionDurations, powerampBackup } = await import('/src/features/player/services/poweramp.ts')
    const { parsePowerampEqJson } = await import('/src/features/player/services/powerampEq.ts')

    // 1. Corrupt settings-export degrades gracefully without blocking lists-export.
    const badPlan = await previewBackup(new File([new Uint8Array(badSettingsBytes)], 'bad.poweramp-backup'), () => ({
      tracks: [{ id: 'A', available: true, fileName: 'Song.flac', sourcePath: 'D:/A/Song.flac' }],
    }))
    if (!badPlan.summary.includes('解密失败')) throw Error('expected settings decrypt failure notice: ' + badPlan.summary)

    // 2. Full encrypted Poweramp backup with all 4 export_types + 6 cover folders + settings/EQ/reverb.
    const tracks = [
      { id: 'A', available: true, fileName: 'Song.flac', sourcePath: 'D:/A/Song.flac' },
      { id: 'B', available: true, fileName: 'Other.mp3', sourcePath: 'D:/Music/B/Other.mp3' },
      { id: 'S', available: true, fileName: 'track.flac', sourcePath: 'D:/Singles/track.flac' },
    ]
    const library = {
      tracks,
      albums: [{ key: 'alb1', name: 'Album', artist: 'Artist', songs: [{ ...tracks[0], track: {} }] }],
      artists: [{ key: 'art1', name: 'Artist', artist: 'Artist', songs: [{ ...tracks[0], track: {} }] }],
      albumArtists: [{ key: 'aa1', name: 'Artist', artist: 'Artist', songs: [{ ...tracks[0], track: {} }] }],
      composers: [{ key: 'cmp1', name: 'ComposerA', artist: 'ComposerA', songs: [{ ...tracks[0], track: {} }] }],
      genres: [{ key: 'gnr1', name: 'Rock', artist: '', songs: [{ ...tracks[0], track: {} }] }],
      songMeta: new Map([['D:/Singles/track.flac', { title: 'SingleY', artist: 'SingerX', albumArtist: 'SingerX' }]]),
    }
    const fullFile = new File([new Uint8Array(fullBackupBytes)], 'full.poweramp-backup')
    const parsedFull = await readPoweramp(fullFile)
    const warning = await resolvePositionDurations(parsedFull, library, async paths => {
      if (paths.length !== 1 || paths[0] !== tracks[0].sourcePath) throw Error('unexpected probe path: ' + JSON.stringify(paths))
      return [{ sourcePath: paths[0], durationMs: 3600000 }]
    })
    if (warning) throw Error(warning)
    const directPlan = powerampBackup(parsedFull, library)
    if (!directPlan.streams?.length || directPlan.streams[0].url !== 'https://example.com/live' || directPlan.streams[0].title !== '测试电台') {
      throw Error('stream extraction failed: ' + JSON.stringify(directPlan.streams))
    }

    const plan = await previewBackup(fullFile, () => library)
    if (!plan.summary.includes('网络流 1 条') || !plan.summary.includes('书签 1 条')
      || !plan.summary.includes('均衡器预设 1 个') || !plan.summary.includes('混响预设 1 个')
      || !plan.summary.includes('映射设置') || !plan.summary.includes('音频设置')) {
      throw Error('summary missing expected items: ' + plan.summary)
    }
    if (localStorage.length) throw Error('preview wrote to storage')

    await plan.apply(plan.available)

    // Verify all 6 cover kinds mapped and selected_aa won over album_art.
    const art = await choices()
    const keys = new Set(art.map(c => c.key))
    if (!keys.has('album:alb1') || !keys.has('artist:art1') || !keys.has('album-artist:aa1')
      || !keys.has('composer:cmp1') || !keys.has('genre:gnr1') || !keys.has('song:D:/Singles/track.flac')
      || ![...keys].some(k => k.startsWith('playlist:custom:\0'))) {
      throw Error('cover mapping incomplete: ' + JSON.stringify([...keys]))
    }
    const albumChoice = art.find(c => c.key === 'album:alb1')
    const albumArtFallbackSize = parsedFull.covers.find(c => c.kind === 'album_art').image.size
    if (albumChoice.image.size === albumArtFallbackSize) throw Error('album_art should not override selected_aa')

    // Manual cover choice must be preserved on re-import.
    await choices({ key: 'album:alb1', image: null })
    await plan.apply(plan.available)
    if ((await choices()).find(c => c.key === 'album:alb1').image !== null) throw Error('manual cover replaced')

    // Verify export_type=1 played_at=999999 did NOT pollute recently-played.v1!
    const recent = JSON.parse(localStorage['spmusic.recently-played.v1']).entries
    const recentLocal = recent.find(e => e.sourcePath === 'D:/A/Song.flac')
    if (!recentLocal || recentLocal.lastPlayedAt !== 300) throw Error('playlist played_at polluted recently-played: ' + JSON.stringify(recent))

    // Verify export_type=4 bookmark went to bookmarks.v1 and NOT library.positions.v1!
    const bookmarks = JSON.parse(localStorage['spmusic.bookmarks.v1']).entries
    if (bookmarks.length !== 1 || bookmarks[0].sourcePath !== 'D:/Music/B/Other.mp3' || bookmarks[0].positionMs !== 25000) {
      throw Error('bookmark import failed: ' + JSON.stringify(bookmarks))
    }
    const positions = JSON.parse(localStorage['spmusic.library.positions.v1'])
    if (positions['D:/A/Song.flac']?.time !== 12000 || positions['D:/Music/B/Other.mp3']) {
      throw Error('positions mapping failed: ' + JSON.stringify(positions))
    }

    // Verify missing playlist entry kept readable_name title.
    const lists = JSON.parse(localStorage['spmusic.custom-playlists.v1']).playlists
    if (lists[0].tracks[1].title !== 'Missing Title') throw Error('missing title dropped')

    // Verify decrypted settings-export values landed cleanly.
    const eq = JSON.parse(localStorage['spmusic.equalizer.v1'])
    if (eq.curve.name !== '我的定制曲线' || eq.curve.gain !== -2.5 || eq.curve.bass !== 20 || eq.curve.treble !== 30
      || !eq.rooms['自定义大厅'] || eq.tone !== false || eq.mix.balance !== 0.25 || eq.mix.stereo !== 40 || eq.mix.mono !== true) {
      throw Error('equalizer/reverb import mismatch: ' + JSON.stringify(eq))
    }
    if (localStorage['spmusic.art.high'] !== '0') throw Error('art.high mismatch')
    if (localStorage['spmusic.player.startup-page.v1'] !== 'media-library') throw Error('startup page mismatch')
    if (localStorage['spmusic.player.rating-mode.v1'] !== 'thumbs') throw Error('rating mode mismatch')
    if (JSON.parse(localStorage['spmusic.long-tracks.min-duration-ms.v1']) !== 600000) throw Error('long tracks min mismatch')
    if (localStorage['spmusic.selection.position.播放列表'] !== 'start') throw Error('insertion position mismatch')
    const spPrefs = JSON.parse(localStorage['spmusic.player.settings-preferences.v1'])
    if (spPrefs.replayCurrentOnPrevious !== true || spPrefs.lyricsOffsetMs !== -250) throw Error('settings prefs mismatch')
    const mpOpts = JSON.parse(localStorage['spmusic.most-played.options.v1'])
    if (mpOpts.limit !== 120) throw Error('most-played options mismatch')

    // 3. Test Poweramp plaintext EQ JSON import (array format).
    const paJson = JSON.stringify([
      { name: 'PA Json Preset', parametric: true, preamp: -1.5, bands: [{ type: 3, channels: 0, frequency: 1000, q: 2.0, gain: 3.5 }] },
      { name: 'PA Graphic', parametric: false, preamp: 0, bands: [{ type: 0, frequency: 90, gain: 3 }, { type: 1, frequency: 10000, gain: 1.5 }, { type: 3, frequency: 62, gain: 4 }, { type: 3, frequency: 250, gain: -2 }] },
    ])
    const parsedJson = parsePowerampEqJson(paJson)
    if (parsedJson.length !== 2 || !parsedJson[0].bands.length || parsedJson[1].graphic !== true || parsedJson[1].bass !== 20) {
      throw Error('Poweramp EQ JSON parse failed: ' + JSON.stringify(parsedJson))
    }

    const { mapPowerampSettings } = await import('/src/features/player/services/powerampSettings.ts')
    const { mergePowerampPresets } = await import('/src/features/player/services/powerampEq.ts')
    const libraryKey = 'spmusic.library.preferences.v1'
    const stored = JSON.parse(localStorage[libraryKey])
    if (stored['专辑封面/封面显示质量'] !== '高分辨率' || Object.keys(stored).some(k => k.startsWith('通知/'))) throw Error('unrelated preferences overwritten')
    const mapped = obj => mapPowerampSettings({
      prefs: Object.entries(obj).map(([name, value]) => ({ file: 1, name, value: String(value) })),
      eqPresets: [], reverbPresets: [],
    }).values
    for (const i of [0, 1, 2, 3]) {
      const values = mapped({ rating_type: i, list_item_action: i, queue_start: i, category_shuffle: i+1,
        queue_insert_pos: i, play_next_insert_pos: i, playlist_insert_pos: i })
      const lib = JSON.parse(values[libraryKey])
      if (lib['列表/列表项目单击操作'] !== [undefined,'播放并回到主界面','播放并停留在列表','加入队列并停留在列表'][i]
        || lib['队列/开始播放队列'] !== [undefined,'立即','当前歌曲之后','当前分类之后（文件夹、专辑、播放列表等）'][i]
        || lib['随机播放/分类项目随机播放'] !== [undefined,'随机播放歌曲','随机分类','随机歌曲/分类'][i]
        || values['spmusic.player.rating-mode.v1'] !== (i >= 2 ? 'stars' : 'thumbs')
        || values['spmusic.selection.position.播放列表'] !== ['end','start','random',undefined][i]
        || ['队列','下一首播放'].some(tool => values['spmusic.selection.position.'+tool] !== ['end',undefined,'random',undefined][i])) throw Error('Poweramp enum mismatch ' + i)
    }
    const extra = mapped({ vis_mode: 2, vis_frs_type: 1, milk_30_fps: 1, static_navbar: 1, resume_on_mount: 1,
      genres_split_chars: '; | //', artists_split_ignore: 'AC/DC | My Band', resampler_type: 1, scrobble_to_last_fm: 1 })
    const extraLib = JSON.parse(extra[libraryKey])
    if (!JSON.parse(extra['spmusic.player.settings-preferences.v1']).showVisualizationOnHome
      || extraLib['可视化/均衡器屏幕频谱'] !== '经典' || extraLib['可视化/帧率限制'] !== '30 FPS'
      || extraLib['扫描器/使用下列符号分隔多个流派'] !== ';, //' || extraLib['扫描器/下列艺术家不进行拆分'] !== 'AC/DC, My Band'
      || !extraLib['启动与恢复/等待存储就绪'] || extra['spmusic.player.playlist-controller-mode.v1'] !== 'fixed'
      || extra['spmusic.network.v1'] || extra['spmusic.audio.v1']) throw Error('platform mapping mismatch')
    if (Object.keys(mapped({ rating_type: 99, queue_start: '', list_item_action: 1.5 })).length) throw Error('invalid preferences overwritten')
    const old = parsedJson[0]
    const changed = { ...old, bands: old.bands.map(b => ({...b, q: 3})) }
    const merged = mergePowerampPresets([old], [changed, changed])
    if (merged.added.length !== 1 || merged.resolved[1].name !== old.name+' (1)' || merged.resolved[0].bands[0].q !== 3) throw Error('preset conflict')
    const jsonPlan = await previewBackup(new File([paJson], 'pa.json'), () => ({ tracks: [] }))
    await jsonPlan.apply(jsonPlan.available)
    const firstBank = localStorage['spmusic.equalizer.v1']
    await jsonPlan.apply(jsonPlan.available)
    if (firstBank !== localStorage['spmusic.equalizer.v1']) throw Error('JSON reimport created duplicates')

    // 5. Verify SpMusic native backup export/import still works as before.
    const key = 'spmusic.player.startup-page.v1'
    localStorage[key] = 'all-songs'
    localStorage['spmusic.player.session.v1'] = 'private'
    await exportBackup(['设置', '自建播放列表'])

    return {
      count: lists.length,
      ids: lists[0].tracks.map(t => t.available ? t.id : null),
      played: JSON.parse(localStorage['spmusic.most-played.v1']).entries.filter(e => e.sourcePath === 'D:/A/Song.flac'),
      ratings: JSON.parse(localStorage['spmusic.track-ratings.v1']).entries,
    }
  }, {
    fullBackupBytes: Array.from(fullBackupBytes),
    badSettingsBytes: Array.from(badSettingsBytes),
  })

  assert.deepEqual(
    { count: result.count, ids: result.ids, played: result.played, ratings: result.ratings },
    { count: 1, ids: ['A', null], played: [{ sourcePath: 'D:/A/Song.flac', lastPlayedAt: 300, playCount: 6 }], ratings: [{ trackId: 'A', rating: 4 }] },
  )
  const raw = await readFile(await (await download).path(), 'utf8')
  const exportedKeys = Object.keys(JSON.parse(raw).values).sort()
  assert.deepEqual(exportedKeys, [
    'spmusic.custom-playlists.v1',
    'spmusic.library.preferences.v1',
    'spmusic.long-tracks.min-duration-ms.v1',
    'spmusic.network.v1',
    'spmusic.player.rating-mode.v1',
    'spmusic.player.settings-preferences.v1',
    'spmusic.player.startup-page.v1',
    'spmusic.selection.position.播放列表',
  ])
  assert.deepEqual(await page.evaluate(async raw => {
    const { previewBackup } = await import('/src/features/player/services/settingsBackup.ts')
    localStorage.clear()
    const plan = await previewBackup(new File([raw], 'test.spmusic-backup'), () => ({ tracks: [] }))
    await plan.apply(['设置'])
    return localStorage.getItem('spmusic.player.startup-page.v1')
  }, raw), 'all-songs')

  // 6. Test SpMusic v1 JSON export/restore covering desktop lyrics, search history, queue/session,
  //    full list layout/sort options, misc prefs, and credential isolation.
  const v1Download = page.waitForEvent('download')
  const v1SavedKeys = await page.evaluate(async () => {
    const { exportBackup } = await import('/src/features/player/services/settingsBackup.ts')
    localStorage.clear()
    localStorage.setItem('spmusic.desktop-lyrics.v1', JSON.stringify({
      layout: 'single', showTranslation: false, align: 'left', backgroundMode: 'frosted',
      colorPreset: 'aurora', customPrimaryColor: '#ffffff', customSecondaryColor: '#38bdf8',
      fontSize: 42, outlineStyle: 'crisp-stroke', karaokeSweep: true, lineSweepFallback: false,
      alwaysOnTop: false, opacity: 85, width: 920,
    }))
    localStorage.setItem('spmusic.search.history.v1', JSON.stringify(['周杰伦', 'Ambient']))
    localStorage.setItem('spmusic.search.query.v1', 'Ambient')
    localStorage.setItem('spmusic.library-queue.v1', JSON.stringify({
      version: 1,
      entries: [{
        entryId: 'q1',
        sourcePath: 'D:/A/Song.flac',
        descriptor: { id: 'A', sourcePath: 'D:/A/Song.flac', fileName: 'Song.flac', available: true },
        createdAt: 1000,
        playedAt: null,
      }],
    }))
    localStorage.setItem('spmusic.player.session.v1', JSON.stringify({
      version: 1,
      sourcePath: 'D:/A/Song.flac',
      playlist: { sourceKind: 'folder', sourcePath: 'D:/A' },
      positionMs: 4200,
      wasPlaying: false,
      wasPaused: true,
      queueOpen: true,
      volume: 75,
    }))
    localStorage.setItem('spmusic.player.session.position.v1', JSON.stringify({
      version: 1,
      sourcePath: 'D:/A/Song.flac',
      playlistSourcePath: 'D:/A',
      positionMs: 5600,
    }))
    localStorage.setItem('spmusic.year-root.sort.v1', JSON.stringify({ field: 'year', desc: true }))
    localStorage.setItem('spmusic.genre-songs.sort.v1', JSON.stringify('title'))
    localStorage.setItem('spmusic.streams.sort.v1', 'recent')
    localStorage.setItem('spmusic.album-tracks.layout-level.v1', '3')
    localStorage.setItem('spmusic.artist-root.list-options.v1', JSON.stringify({ sort: 'name', descending: false, titleOnly: false }))
    localStorage.setItem('spmusic.all-songs.options.v1', JSON.stringify({ sort: 'title' }))
    localStorage.setItem('spmusic.song-manual-order.v1', JSON.stringify({ 'all-songs': ['A'] }))
    localStorage.setItem('spmusic.player.recent-settings.v1', JSON.stringify(['外观']))
    localStorage.setItem('spmusic.plugins.accents.v1', JSON.stringify({ version: 1, packs: [] }))
    localStorage.setItem('spmusic.autoeq.dismissed', JSON.stringify(['dev1']))
    // Simulated credentials/tokens must NEVER be exported.
    localStorage.setItem('spmusic.headers.Authorization', 'Bearer secret')
    localStorage.setItem('spmusic.ai.token', 'super-secret')
    await exportBackup(['设置', '桌面歌词', '搜索历史', '列表存储选项', '主题', '均衡器预设'])
    return Object.keys(localStorage)
  })
  const v1Raw = await readFile(await (await v1Download).path(), 'utf8')
  const v1Json = JSON.parse(v1Raw)
  assert.equal(v1Json.format, 'spmusic')
  assert.equal(v1Json.version, 1)
  assert.ok(!('spmusic.player.session.v1' in v1Json.values), 'session must not export when 播放队列与会话 is unchecked')
  assert.ok(!('spmusic.library-queue.v1' in v1Json.values), 'queue must not export when 播放队列与会话 is unchecked')
  assert.ok(!('spmusic.headers.Authorization' in v1Json.values), 'credentials must never export')
  assert.ok(!('spmusic.ai.token' in v1Json.values), 'tokens must never export')
  assert.ok('spmusic.desktop-lyrics.v1' in v1Json.values)
  assert.ok('spmusic.search.history.v1' in v1Json.values)
  assert.ok('spmusic.year-root.sort.v1' in v1Json.values)
  assert.ok('spmusic.genre-songs.sort.v1' in v1Json.values)
  assert.ok('spmusic.streams.sort.v1' in v1Json.values)
  assert.ok('spmusic.album-tracks.layout-level.v1' in v1Json.values)
  assert.ok('spmusic.artist-root.list-options.v1' in v1Json.values)
  assert.ok('spmusic.all-songs.options.v1' in v1Json.values)
  assert.ok('spmusic.song-manual-order.v1' in v1Json.values)
  assert.ok('spmusic.player.recent-settings.v1' in v1Json.values)
  assert.ok('spmusic.plugins.accents.v1' in v1Json.values)
  assert.ok('spmusic.autoeq.dismissed' in v1Json.values)
  assert.ok(v1SavedKeys.includes('spmusic.desktop-lyrics.v1'))

  // 7. Test SpMusic v2 ZIP export & full restore (including session/queue + cover image + hidden null cover).
  const v2Download = page.waitForEvent('download')
  await page.evaluate(async () => {
    const { exportBackup } = await import('/src/features/player/services/settingsBackup.ts')
    const { choices } = await import('/src/features/player/hooks/artChoices.ts')
    const pngBytes = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='), c => c.charCodeAt(0))
    const blob = new Blob([pngBytes], { type: 'image/png' })
    await choices({ key: 'album:test-zip', members: ['D:/A/Song.flac'], image: blob })
    await choices({ key: 'album:hidden-zip', members: ['D:/B/Song.flac'], image: null })
    await exportBackup(['桌面歌词', '播放队列与会话', '搜索历史', '列表存储选项', '封面图片'])
  })
  const v2ZipBytes = await readFile(await (await v2Download).path())
  assert.equal(v2ZipBytes[0], 0x50)
  assert.equal(v2ZipBytes[1], 0x4b)

  const v2Restored = await page.evaluate(async zipBytes => {
    const { previewBackup } = await import('/src/features/player/services/settingsBackup.ts')
    const { choices } = await import('/src/features/player/hooks/artChoices.ts')
    // Clear localStorage and IndexedDB choices.
    localStorage.clear()
    for (const item of await choices()) await choices(item.key)
    const file = new File([new Uint8Array(zipBytes)], 'full.spmusic-backup')
    const plan = await previewBackup(file, () => ({ tracks: [] }))
    if (!plan.available.includes('封面图片') || !plan.available.includes('桌面歌词')
      || !plan.available.includes('播放队列与会话') || !plan.available.includes('搜索历史')) {
      throw Error('v2 available groups missing: ' + JSON.stringify(plan.available))
    }
    await plan.apply(plan.available)
    const restoredChoices = await choices()
    const visible = restoredChoices.find(c => c.key === 'album:test-zip')
    const hidden = restoredChoices.find(c => c.key === 'album:hidden-zip')
    return {
      lyricsAlign: JSON.parse(localStorage.getItem('spmusic.desktop-lyrics.v1')).align,
      history: JSON.parse(localStorage.getItem('spmusic.search.history.v1')),
      query: localStorage.getItem('spmusic.search.query.v1'),
      queueCount: JSON.parse(localStorage.getItem('spmusic.library-queue.v1')).entries.length,
      sessionVolume: JSON.parse(localStorage.getItem('spmusic.player.session.v1')).volume,
      sessionPos: JSON.parse(localStorage.getItem('spmusic.player.session.position.v1')).positionMs,
      yearSort: JSON.parse(localStorage.getItem('spmusic.year-root.sort.v1')),
      visibleSize: visible?.image?.size ?? 0,
      visibleMembers: visible?.members ?? [],
      hiddenIsNull: hidden?.image === null,
      hiddenExists: Boolean(hidden),
    }
  }, Array.from(v2ZipBytes))

  assert.deepEqual(v2Restored, {
    lyricsAlign: 'left',
    history: ['周杰伦', 'Ambient'],
    query: 'Ambient',
    queueCount: 1,
    sessionVolume: 75,
    sessionPos: 5600,
    yearSort: { field: 'year', desc: true },
    visibleSize: 68,
    visibleMembers: ['D:/A/Song.flac'],
    hiddenIsNull: true,
    hiddenExists: true,
  })

  if (realBackupPath) {
    const isolated = await browser.newPage()
    await isolated.goto(origin + '/src/features/player/services/settingsBackup.ts')
    const summary = await isolated.evaluate(async ({ bytes, files }) => {
      const { previewBackup } = await import('/src/features/player/services/settingsBackup.ts')
      const { readPoweramp } = await import('/src/features/player/services/poweramp.ts')
      const { choices } = await import('/src/features/player/hooks/artChoices.ts')
      const { spaces, readEqualizer } = await import('/src/features/player/model/equalizer.ts')
      const file = new File([new Uint8Array(bytes)], 'real.poweramp-backup')
      const data = await readPoweramp(file)
      if (data.settingsFailed || data.prefs.length !== 1413 || data.eqPresets.length !== 4 || data.reverbPresets.length !== 8) throw Error('unexpected November fixture')
      const tracks = files.map(([sourcePath], i) => ({ sourcePath, id: String(i), fileName: sourcePath.split('/').at(-1), available: true }))
      const snapshot = { tracks, durations: new Map(files) }
      const plan = await previewBackup(file, () => snapshot)
      if (localStorage.length) throw Error('preview changed storage')
      await plan.apply(plan.available)
      const result = readEqualizer()
      if (result.bank.length !== 3 || result.curve.name !== '参数均衡器' || Object.keys(result.rooms).length !== 8
        || Object.keys(result.rooms).some(key => Object.hasOwn(spaces,key)) || !plan.summary.includes('前 7 项')) throw Error('real preset restore failed')
      for (const row of data.reverbPresets) {
        const expected = row.data.split(';').slice(0,7).map(pair => Number(pair.split('=')[1]))
        const actual = result.rooms[Object.hasOwn(spaces, row.name) ? row.name+' (1)' : row.name]
        if (!actual || actual.some((v,i) => v !== expected[i])) throw Error('reverb parameters changed')
      }
      if (files.length) {
        const localNames = new Map(tracks.map(track => [track.fileName.toLowerCase(), track.sourcePath]))
        const recent = new Map(JSON.parse(localStorage['spmusic.recently-played.v1']).entries.map(e => [e.sourcePath,e.lastPlayedAt]))
        const counts = new Map(JSON.parse(localStorage['spmusic.most-played.v1']).entries.map(e => [e.sourcePath,e.playCount]))
        const positions = JSON.parse(localStorage['spmusic.library.positions.v1'])
        const restoredTracks = JSON.parse(localStorage['spmusic.custom-playlists.v1']).playlists[0].tracks
        let index = 0
        for (const row of data.tracks) {
          const path = localNames.get(row.path.split('/').at(-1).toLowerCase())
          if (row.exportType === 1) {
            const item = restoredTracks[index++]
            if (item.sourcePath !== (path ?? row.path) || item.available !== Boolean(path)) throw Error('playlist order or missing item mismatch ' + index)
          } else if (row.exportType === 3) {
            if (!path || (recent.get(path) ?? 0) !== Math.max(0,row.time,row.playedFullyAt)
              || (counts.get(path) ?? 0) !== Math.max(0,row.count)
              || (row.position >= 1000 && positions[path]?.time !== row.position)) throw Error('track statistics mismatch')
          }
        }
      }
      const before = { ...localStorage }
      for (let i=0; i<2; i++) {
        const repeat = await previewBackup(file, () => snapshot)
        await repeat.apply(repeat.available)
        if (Object.keys(before).length !== localStorage.length || Object.keys(before).some(key => before[key] !== localStorage[key])) throw Error('repeated restore changed storage')
      }
      if ((await choices()).filter(c => c.image?.size).length !== 2) throw Error('cover restore failed')
      return plan.summary
    }, { bytes: Array.from(await readFile(realBackupPath)), files: realLibrary ? JSON.parse(await readFile(realLibrary, 'utf8')) : [] })
    await isolated.reload()
    const restored = await isolated.evaluate(async () => {
      const { libraryPreferences, readInsertion } = await import('/src/features/player/model/libraryPreferences.ts')
      const { readRatingMode } = await import('/src/features/player/model/trackRating.ts')
      const { readCustomPlaylists } = await import('/src/features/player/model/customPlaylistsStorage.ts')
      const { readMostPlayed } = await import('/src/features/player/model/mostPlayed.ts')
      const { readRecentlyPlayed } = await import('/src/features/player/model/recentlyPlayed.ts')
      const { cachedAudio } = await import('/src/features/player/services/audioPreferences.ts')
      const { readNetworkValues } = await import('/src/features/player/services/networkSettings.ts')
      const lib = libraryPreferences()
      const { audioPages } = await import('/src/features/player/components/audioPages.ts')
      const { backgroundPages, coverPages, libraryPages } = await import('/src/features/player/components/mediaSettingsPages.ts')
      const { visualizationPages } = await import('/src/features/player/components/visualizationPages.ts')
      const { additionalPages } = await import('/src/features/player/components/additionalSettingsPages.ts')
      const { appearancePages } = await import('/src/features/player/components/appearancePages.ts')
      const { behaviorPages } = await import('/src/features/player/components/behaviorPages.ts')
      const { generalPages } = await import('/src/features/player/components/generalPages.ts')
      const pages = { ...audioPages, ...backgroundPages, ...coverPages, ...libraryPages, ...visualizationPages, ...additionalPages, ...appearancePages, ...generalPages, ...behaviorPages }
      for (const [key,values] of [['library.preferences',lib],['audio',cachedAudio()],['network',readNetworkValues()]]) {
        const stored = JSON.parse(localStorage['spmusic.' + key + '.v1'])
        for (const [name,v] of Object.entries(stored)) {
          const group = name.split('/')[0]
          const field = pages[group]?.find(item => item.title === name.slice(group.length+1))
          if (!field || values[name] !== v || (field.options && !field.options.includes(v))
            || (field.range && (v < field.range[0] || v > field.range[1]))) throw Error('unreadable setting ' + name)
        }
      }
      const list = readCustomPlaylists().playlists[0]
      const positions = Object.values(JSON.parse(localStorage.getItem('spmusic.library.positions.v1') ?? '{}'))
      if (lib['列表/列表项目单击操作'] !== '播放并回到主界面' || lib['队列/开始播放队列'] !== '当前歌曲之后'
        || lib['播放器界面/评价类型'] !== '顶/踩' || readRatingMode() !== 'thumbs' || readInsertion('播放列表') !== 'start'
        || lib['随机播放/分类项目随机播放'] !== '随机歌曲/分类' || lib['媒体库/长音轨前后跳转 10 秒'] !== true
        || cachedAudio()['均衡器/前级预留余量'] !== -6 || readNetworkValues()['网络与串流/网络流缓冲区'] !== 1
        || positions.some(p => p.time < 1000 || p.time >= p.duration - 1000)) throw Error('incorrect restored values after reload')
      return { entries: list.tracks.length, available: list.tracks.filter(t => t.available).length,
        most: readMostPlayed().length, recent: readRecentlyPlayed().length, positions: positions.length }
    })
    console.log('Poweramp integration:', summary, restored)
    assert.equal(restored.entries, 1807)
    if (realLibrary) assert.deepEqual(restored, { entries: 1807, available: 1806, most: 307, recent: 686, positions: 303 })
  }
} finally { await browser.close() }
