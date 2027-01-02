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
  assert.deepEqual(await candidates([[a,x],[b,y],[c,x]]),[])
  for (const profile of [{...x,seconds:153},{...x,levels:[...x.levels].reverse()},{...x,levels:x.levels.map(()=>-700)}]) {
    assert.deepEqual(await candidates([[a,x],[b,profile]]),[])
  }
})
