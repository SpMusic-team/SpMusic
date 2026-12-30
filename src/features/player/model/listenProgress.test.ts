import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createListenProgress } from './listenProgress.ts'

test('暂停、拖动和换曲不增加收听时间，同次播放只提交一次', () => {
  const tick = createListenProgress()
  const sample = (now: number, position: number, playing = true, identity = 'a') =>
    tick({now: now * 1000, position, playing, identity, duration: 100, threshold: '播放一半'})
  assert.equal(sample(1, 0), undefined)
  assert.equal(sample(2, 49), undefined)
  assert.equal(sample(4, 50, false), undefined)
  assert.equal(sample(100, 50), undefined)
  assert.equal(sample(149, 99), undefined)
  assert.equal(sample(150, 100), 1)
  assert.equal(sample(151, 101), undefined)
  assert.equal(sample(152, 0, true, 'b'), undefined)
  assert.equal(sample(202, 50, true, 'b'), 152)
})

test('四分钟、先到条件及短曲限制', () => {
  for (const [duration, threshold, needed] of [[600, '播放 4 分钟', 240], [600, '先达到任一条件', 240], [120, '先达到任一条件', 60], [30, '播放一半', 0]] as const) {
    const tick = createListenProgress()
    const sample = (position: number) => tick({now: 10000 + position * 1000, position, playing: true, identity: 'x', duration, threshold})
    sample(0)
    if (needed) {
      assert.equal(sample(needed - 1), undefined)
      assert.equal(sample(needed), 10)
    } else assert.equal(sample(30), undefined)
  }
})
