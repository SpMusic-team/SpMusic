import { test } from 'node:test'
import assert from 'node:assert/strict'
import { collapseSongs,combineLocations,decision,expandOrder,indexGroups,preview,projectPlays,projectRatings,readJournal } from './duplicates.ts'

test('phone, WebDAV and local copies preserve ratings, counts, repeated occurrences and split decisions across disconnects',()=>{
  const phone=['D:/cache/spmusic-source-v1/MTP-1/old.flac','song-phone','phone']
  const dav=['D:/cache/spmusic-source-v1/WebDAV-2/copy.flac','song-dav','dav']
  const evidence=m=>['digest',2048,m]
  const local=[evidence(a)]
  const sources=[evidence(phone),evidence(dav)]
  const scores={a:5,phone:3}
  const records=[a,phone,dav].map(([sourcePath],i)=>({sourcePath,lastPlayedAt:i+1,playCount:[128,36,2][i]}))
  const queue=[a,phone,dav,phone].map(([sourcePath])=>({sourcePath,available:true}))
  const before=structuredClone({scores,records,queue})
  const group=(remote,events=[])=>preview(combineLocations([],local,remote).families,{...journal,events},scores,times)[0]
  const initial=group(sources)
  assert.equal(initial.conflict,true)
  assert.equal(initial.merged,false)
  const merge=decision(initial,'merge',a)
  const g=group(sources,[merge])
  assert.equal(g.external,true)
  assert.deepEqual(projectRatings(scores,[g]),{a:5,phone:5,dav:5})
  assert.deepEqual(projectPlays(records,[g]).map(r=>r.playCount),[166,166,166])
  assert.equal(collapseSongs(queue,indexGroups([g]).byPath).length,1)
  const offline=group([evidence(dav)],[merge])
  const auto=decision(offline,'auto')
  const split=decision(g,'split')
  assert.equal(group([evidence(dav)],[merge,auto,split]).excluded,true)
  assert.equal(group([...sources].reverse(),[merge,auto,split]).merged,false)
  assert.deepEqual({scores,records,queue},before)
  assert.equal(combineLocations([],local,[['digest',2049,phone]]).families.length,0)
  assert.equal(combineLocations([family],[],[['content',2048,phone]]).families[0].members.length,3)
  assert.equal(family.members.length,2)
})

const a=['D:/a.flac','song-a','a'], b=['F:/b.flac','song-b','b']
const family={digest:'content',bytes:2048,members:[a,b]}
const times = new Map([[a[0],8],[b[0],2]])
const ratings = {a:5,b:3}
const plays = [{sourcePath:a[0],playCount:128,lastPlayedAt:20},{sourcePath:b[0],playCount:36,lastPlayedAt:30}]
const rows=[a,b,a].map(([sourcePath],i)=>({sourcePath,available:true,libraryAddedAtMs:i===1?2:8}))
const journal = readJournal(null)
const inspect = (events,values=ratings) => preview([family],{...journal,events},values,times)[0]

test('conflicting stars require a choice, each location keeps its own count and playlist occurrences',()=>{
  const before=structuredClone({ratings,rows,plays})
  const group=inspect([])
  assert.equal(group.conflict,true)
  assert.equal(group.merged,false)
  assert.equal(group.representative,b)
  const merge=decision(group,'merge',a)
  const merged=inspect([merge])
  assert.deepEqual(projectRatings(ratings,[merged]),{a:5,b:5})
  assert.deepEqual(collapseSongs(rows,indexGroups([merged]).byPath),[rows[1]])
  assert.deepEqual(projectPlays(plays,[merged]).map(e=>[e.playCount,e.lastPlayedAt]),[[164,30],[164,30]])
  assert.deepEqual({ratings,rows,plays},before)
  const paths=indexGroups([merged]).byPath
  assert.deepEqual(expandOrder([a[0],'other',b[0]],[b[0],'other'],['other',b[0]],paths),['other',a[0],b[0]])
  assert.equal(expandOrder([a[0],'other',b[0]],[b[0]],[b[0]],paths),undefined)
  const updated=[plays[0],{...plays[1],playCount:37,lastPlayedAt:40}]
  const split=decision(merged,'split')
  const separate=inspect([merge,split])
  assert.equal(separate.excluded,true)
  assert.deepEqual(projectRatings(ratings,[separate]),ratings)
  assert.deepEqual(projectPlays(updated,[separate]).map(e=>e.playCount),[128,37])
  assert.deepEqual(collapseSongs(rows,indexGroups([separate]).byPath),rows)
  assert.equal(inspect([merge,split],{a:5,b:5}).excluded,true)
})

test('repeated reads never add totals, representative changes rating without erasing other member',()=>{
  const original = inspect([],{a:5})
  const auto = decision(original,'auto')
  const g = inspect([auto],{a:5})
  assert.equal(g.merged,true)
  assert.deepEqual(projectRatings({a:5},[g]),{a:5,b:5})
  assert.equal(projectPlays([...plays,plays[0]],[g])[0].playCount,164)
  const rate = decision(g,'rate',b)
  const edited = inspect([auto,rate],{a:5,b:4})
  assert.deepEqual(projectRatings({a:5,b:4},[edited]),{a:4,b:4})
  assert.deepEqual(projectRatings({a:5},[inspect([auto,rate],{a:5})]),{})
  const after=inspect([auto,rate,decision(edited,'split')],{a:5,b:4})
  assert.deepEqual(projectRatings({a:5,b:4},[after]),{a:5,b:4})
  assert.equal(inspect([auto],ratings).merged,false)
})

test('split exclusions follow permanent IDs after relocation and new copies, invalid journals fail closed',()=>{
  const split=decision(inspect([]),'split')
  const moved={...family,members:[['G:/new.flac',a[1],'new'],b,['H:/x','song-c','c']]}
  assert.equal(preview([moved],{...journal,events:[split]}, {},times)[0].excluded,true)
  assert.throws(()=>readJournal('{"version":2}'))
  assert.throws(()=>preview([family,family],journal,{},times))
  const g = inspect([decision(inspect([]),'merge',a)])
  const unavailable = [rows[0],{...rows[1],available:false}]
  assert.equal(collapseSongs(unavailable,indexGroups([g]).byPath)[0].sourcePath,a[0])
})
