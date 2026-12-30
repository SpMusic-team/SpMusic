import assert from 'node:assert/strict'
import test from 'node:test'
import { playbackControls } from './desktopAppearance.ts'

test('optional controls and the desktop lyrics shortcut are independent', () => {
  assert.deepEqual(playbackControls({},false,false), { modes:true, volume:true, visualization:true, lyrics:true })
  const prefs = {'播放器界面/自定义播放按钮':'','歌词/桌面歌词按钮':'有歌词时显示'}
  assert.deepEqual(playbackControls(prefs,false,false), { modes:false, volume:false, visualization:false, lyrics:false })
  assert.equal(playbackControls(prefs,true,false).lyrics,true)
  assert.equal(playbackControls(prefs,false,true).lyrics,true)
  assert.equal(playbackControls({'歌词/桌面歌词按钮':'隐藏'},true,true).lyrics,false)
})
