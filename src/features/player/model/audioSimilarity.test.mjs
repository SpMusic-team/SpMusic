import {test} from 'node:test'
import assert from 'node:assert/strict'
import { candidates, restoredPairs } from './audioSimilarity.ts'
import { decision, preview, readJournal } from './duplicates.ts'

const a=['a',2000,['D:/a.wav','song-a','a']]
const b=['b',1234,['D:/b.flac','song-b','b']]
const c=['c',4000,['D:/c.mp3','song-c','c']]
const x={seconds:150,levels:Array.from({length:150},(_,i)=>-200+Math.round(40*Math.sin(i*i)))}
const y={seconds:150.1,levels:x.levels.map((v,i)=>v+20+(i%2))}
const journal=readJournal(null)
test('gain and small encoding differences suggest a pair, never an automatic merge',async()=>{
  const pairs=await candidates([[a,x],[b,y]])
  assert.equal(pairs.length,1)
  const [group]=preview(pairs,journal,{},new Map())
  assert.throws(()=>decision(group,'auto'))
  const merge=decision(group,'merge')
  const restore=events=>preview(restoredPairs([b,a],{...journal,events}),{...journal,events},{},new Map())[0]
  assert.equal(restore([{...merge,action:'auto'}]).merged,false)
  assert.equal(restore([merge]).merged,true)
  assert.equal(restore([merge,decision(group,'split')]).merged,false)
  assert.deepEqual(restoredPairs([a,['changed',b[1],b[2]]],{...journal,events:[merge]}),[])
  assert.deepEqual(restoredPairs([a],{...journal,events:[merge]}),[])
})
test('ambiguous versions, different dynamics, different durations and silence remain separate',async()=>{
  const [trio]=await candidates([[a,x],[b,y],[c,x]])
  assert.equal(trio.members.length,3)
  const confirmed=decision(preview([trio],journal,{},new Map())[0],'merge')
  assert.equal(restoredPairs([c,b,a],{...journal,events:[confirmed]})[0].digest,trio.digest)
  assert.deepEqual(await candidates([[a,x],[b,{...y,seconds:150.8}],[c,{...x,seconds:151.5}]]),[])
  for (const profile of [{...x,seconds:153},{...x,levels:[...x.levels].reverse()},{...x,levels:x.levels.map(()=>-700)}]) {
    assert.deepEqual(await candidates([[a,x],[b,profile]]),[])
  }
})

test('all three spectral regions must agree even with identical intro and dynamics',async()=>{
  const profile={...x,windows:3,spectrum:Array.from({length:1800},(_,i)=>-i%37)}
  const encoded={...profile,...y,spectrum:profile.spectrum.map(v=>v+1)}
  assert.equal((await candidates([[a,profile],[b,encoded]])).length,1)
  for (const start of [0,600,1200]) {
    const different={...encoded,spectrum:encoded.spectrum.map((v,i)=>i>=start&&i<start+600?-40:v)}
    assert.deepEqual(await candidates([[a,profile],[b,different]]),[])
  }
})
