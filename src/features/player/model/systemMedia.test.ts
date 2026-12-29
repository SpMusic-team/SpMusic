import assert from 'node:assert/strict'
import test from 'node:test'
import { devicePolicy, mediaAction, mediaPolicy, mediaSnapshot } from './systemMedia.ts'

const track = { id:'song', title:'Title', artist:'Artist', album:'Album' }
test('system metadata and cover privacy are independent of playback keys', () => {
  assert.deepEqual(mediaSnapshot({}, track, true, 'jpg'), {
    active:true, playing:true, keys:true, title:'Title', artist:'Artist', album:'Album', cover:'jpg',
  })
  assert.deepEqual(mediaSnapshot({'系统媒体控制/发送歌曲信息':false}, track, false, 'jpg'), {
    active:true, playing:false, keys:true, title:null, artist:null, album:null, cover:null,
  })
  assert.equal(mediaSnapshot({'系统媒体控制/发送专辑封面':false},track,true,'jpg').cover,null)
  assert.equal(mediaSnapshot({'专辑封面/强制默认图像':true},track,true,'jpg').cover,'')
  assert.equal(mediaSnapshot({},null,true,'jpg').active,false)
  const url = 'https://test.invalid/radio'
  assert(!JSON.stringify(mediaSnapshot({}, {...track,title:url,stream:{url}},true,'')).includes(url))
})

test('media play and pause are idempotent and the keys switch blocks every action', () => {
  assert.equal(mediaAction('play',true,false),'toggle')
  assert.equal(mediaAction('pause',true,true),'toggle')
  assert.equal(mediaAction('play',true,true),undefined)
  assert.equal(mediaAction('pause',true,false),undefined)
  assert.equal(mediaAction('play',true,true,false),'toggle')
  assert.equal(mediaAction('pause',true,false,false),'toggle')
  for (const key of ['play','pause','next','previous']) assert.equal(mediaAction(key,false,true),undefined)
  for (const key of ['next','previous']) assert.equal(mediaAction(key,true,true),key)
})

test('device safety defaults are enabled while reconnect is opt-in', () => {
  assert.deepEqual(devicePolicy({}), {
    resumeWired:false, resumeBluetooth:false, pauseDisconnect:true, pauseUsb:true,
  })
  assert.deepEqual(devicePolicy({
    '耳机与设备/连接有线耳机时恢复':true,
    '耳机与设备/耳机断开时暂停':false,
    '耳机与设备/USB DAC 连接时暂停':false,
  }), {resumeWired:true,resumeBluetooth:false,pauseDisconnect:false,pauseUsb:false})
})

test('lock and communications policy preserves zero and clamps invalid ranges', () => {
  assert.deepEqual(mediaPolicy({'系统媒体控制/解锁后继续播放':true}),
    {pauseLocked:false,resumeUnlocked:false,call:'ignore',percent:25})
  assert.deepEqual(mediaPolicy({'系统媒体控制/锁定电脑时暂停':true,'系统媒体控制/解锁后继续播放':true,
    '系统媒体控制/通话期间':'降低音量','系统媒体控制/通话时音量':0}),
    {pauseLocked:true,resumeUnlocked:true,call:'lower',percent:0})
  assert.equal(mediaPolicy({'系统媒体控制/通话时音量':150}).percent,100)
  assert.equal(mediaPolicy({'系统媒体控制/通话期间':'暂停'}).call,'pause')
})
