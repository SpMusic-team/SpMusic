import test from 'node:test'
import assert from 'node:assert/strict'
import { relocateStorage } from './relocation.ts'

const move = {from:'E:\\旧.mp3', to:'F:\\new.mp3', oldId:'a', newId:'b', songId:'song-1'}
function fixture() {
  const data = new Map()
  const put = (name, value) => data.set('spmusic.'+name+'.v1', JSON.stringify(value))
  const get = name => JSON.parse(data.get('spmusic.'+name+'.v1'))
  const storage = {getItem: k => data.get(k) ?? null, setItem:(k,v)=>data.set(k,v)}
  const track = {sourcePath:move.from, id:'a', available:false, fileName:'旧.mp3'}
  put('custom-playlists',{playlists:[{tracks:[track,track]},{tracks:[track]}]})
  put('library-queue',{entries:[{entryId:'one',sourcePath:move.from,descriptor:track}]})
  put('track-ratings',{entries:[{trackId:'a',rating:5,unknown:42}]})
  put('most-played',{entries:[{sourcePath:'E:/旧.mp3', playCount:128}]})
  put('bookmarks',{entries:[{sourcePath:'E:/旧.mp3',id:'keep',positionMs:1024}]})
  put('library.positions',{'E:/旧.mp3':{time:12}})
  put('library-added-times',[['E:/旧.mp3',123]])
  put('song-manual-order',{orders:[{scope:null,paths:['E:/旧.mp3']}]})
  return {storage,data,get,put}
}

test('drive and file rename survives interrupted writes, preserves repeats and ratings',()=>{
  const {storage,data,get} = fixture()
  assert.throws(()=>relocateStorage({...storage,setItem(k,v){
    if(k.includes('most-played')) throw new Error('quota')
    storage.setItem(k,v)
  }},[move]),/quota/)
  relocateStorage(storage,[move])
  const after = [...data]
  relocateStorage(storage,[move])
  assert.deepEqual([...data],after)
  assert.deepEqual(get('track-ratings').entries,[{trackId:'b',rating:5,unknown:42}])
  assert.deepEqual(get('most-played').entries,[{sourcePath:'F:/new.mp3',playCount:128}])
  assert.deepEqual(get('custom-playlists').playlists.map(p=>p.tracks.map(t=>t.id)),[['b','b'],['b']])
  const entry = get('library-queue').entries[0]
  assert.equal(entry.descriptor.sourcePath,entry.sourcePath)
  assert.equal(entry.sourcePath,move.to)
  assert.equal(entry.descriptor.fileName,'new.mp3')
  assert.equal(get('bookmarks').entries[0].id,'keep')
  assert.equal(get('library.positions')['F:/new.mp3'].time,12)
  assert.deepEqual(get('library-added-times'),[['F:/new.mp3',123]])
  assert.deepEqual(get('song-manual-order').orders[0].paths,['F:/new.mp3'])
})

test('virtual playlist entries preserve the occurrence token and display name',()=>{
  const {storage,get,put}=fixture()
  const token='1'.repeat(32)
  const suffix='\\.spmusic-entry-'+token+'.mp3'
  put('custom-playlists',{playlists:[{tracks:[{sourcePath:move.from+suffix,id:'entry-'+token}]}]})
  relocateStorage(storage,[move])
  const entry=get('custom-playlists').playlists[0].tracks[0]
  assert.equal(entry.sourcePath,move.to+suffix)
  assert.equal(entry.id,'entry-'+token)
  assert.equal(entry.fileName,'new.mp3')
})

test('target rating conflict leaves all original keys untouched',()=>{
  const {storage,data,put}=fixture()
  put('track-ratings',{entries:[{trackId:'a',rating:5},{trackId:'b',rating:1}]})
  const before=[...data]
  assert.throws(()=>relocateStorage(storage,[move]),/已有记录/)
  assert.deepEqual([...data],before)
})
