import test from 'node:test'
import assert from 'node:assert/strict'
import { bindDiscovered, installIdentity, persistWithIdentity, referenceKey, songForRating, songForPath } from './songIdentity.ts'
import { captureLibraryStorage, restoreMissingStorage } from './libraryRehearsal.ts'

const a = 'song-' + 'a'.repeat(32), b = 'song-' + 'b'.repeat(32)
const active = () => installIdentity({ enabled:true, rows:[['D:/song.flac',a,'old']] })
const disable = () => installIdentity({ enabled:false, rows:[] })
test.afterEach(disable)

test('local paths resolve through permanent IDs, duplicates have distinct occurrences, streams stay unchanged', async () => {
  active()
  const tracks = [
    {id:'old', sourcePath:'D:\\song.flac'},
    {id:'new', sourcePath:'D:/new.flac'},
    {id:'new', sourcePath:'D:/new.flac'},
    {id:'url', sourcePath:'https://example.org/radio'},
  ]
  await bindDiscovered(tracks, async pending => {
    assert.deepEqual(pending,[{sourcePath:'D:/new.flac',id:'new'}])
    return [['D:/new.flac',b,'new']]
  })
  assert.deepEqual(tracks.map(t=>t.songId),[a,b,b,undefined])
  assert.equal(referenceKey(tracks[0]),a)
  assert.equal(songForRating('new'),b)
  assert.equal(songForRating('unknown'),undefined)
  disable()
  assert.equal(referenceKey(tracks[0]),'D:/song.flac')
})

test('legacy collisions stay unresolved and late registration cannot undo rollback', async () => {
  installIdentity({enabled:true,rows:[['a',a,'shared'],['b',b,'shared']]})
  assert.equal(songForRating('shared'),undefined)
  const tracks = [{sourcePath:'c',id:'c'}]
  await bindDiscovered(tracks,async () => {disable();return [['c',b,'c']]})
  assert.equal(tracks[0].songId,undefined)
  assert.equal(songForPath('c'),undefined)
})

test('full storage retries with the exact original v1 payload', () => {
  active()
  const original={sourcePath:'D:/song.flac',playCount:128}
  let saved
  persistWithIdentity({setItem:(_,raw)=>{
    if (raw.includes('songId')) throw new DOMException('full','QuotaExceededError')
    saved=raw
  }},'key',original,row=>({...row,songId:a}))
  assert.deepEqual(JSON.parse(saved),original)
})

test('missing-only restore never replaces new ratings, position or an intentionally empty list and supports retries', () => {
  const data = new Map([['spmusic.track-ratings.v1','current'],['spmusic.custom-playlists.v1','[]'],['spmusic.player.session.v1','current session']])
  const storage={getItem:key=>data.get(key)??null,setItem:(key,value)=>data.set(key,value)}
  const snapshot={...captureLibraryStorage(storage),'spmusic.track-ratings.v1':'old','spmusic.custom-playlists.v1':'old list',
    'spmusic.player.session.v1':'old session','spmusic.player.session.position.v1':'stale','spmusic.bookmarks.v1':'saved'}
  assert.equal(restoreMissingStorage(storage,snapshot),1)
  assert.equal(restoreMissingStorage(storage,snapshot),0)
  assert.equal(data.get('spmusic.bookmarks.v1'),'saved')
  assert.equal(data.get('spmusic.track-ratings.v1'),'current')
  assert.equal(data.get('spmusic.custom-playlists.v1'),'[]')
  assert.equal(data.get('spmusic.player.session.position.v1'),undefined)
  assert.throws(()=>restoreMissingStorage(storage,{}),/不完整/)
})
