import assert from 'node:assert/strict'
import test from 'node:test'
import { gesture, holdDelay, verticalGesture } from './playerGestures.ts'

test('gesture preferences preserve defaults and respect explicit disable', () => {
  assert.equal(gesture({}, '标题点击'), '禁用')
  assert.equal(gesture({'手势操作/封面单击':'未知'}, '封面单击'), '收起播放页')
  assert.equal(gesture({'手势操作/封面长按':'禁用'}, '封面长按'), '禁用')
  assert.equal(holdDelay({'手势操作/长按触发时间':100}), 400)
  assert.equal(holdDelay({'手势操作/长按触发时间':650}), 650)
})

test('vertical swipes reject short and diagonal drags', () => {
  assert.equal(verticalGesture({}, 0, -63), '禁用')
  assert.equal(verticalGesture({}, 60, 70), '禁用')
  assert.equal(verticalGesture({}, 10, -64), '打开歌词')
  assert.equal(verticalGesture({}, 0, 64), '收起播放页')
  assert.equal(verticalGesture({'手势操作/封面下滑':'禁用'}, 0, 80), '禁用')
  assert.equal(verticalGesture({'手势操作/上下滑动距离':100}, 0, 80), '禁用')
})
