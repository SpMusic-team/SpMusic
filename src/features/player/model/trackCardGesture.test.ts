/// <reference types="node" />

import assert from 'node:assert/strict'
import test from 'node:test'
import {
  integrateTrackCardPointer,
  joinedTrackCardProgress,
  recordTrackCardVelocity,
  reverseTrackCardProgress,
  shouldCommitTrackCardSwipe,
  trackCardDirection,
  trackCardReleaseTimeScale,
  type TrackCardPointerSample,
} from './trackCardGesture.ts'
import { getTrackCardPose } from './trackCardTransition.ts'

test('both cards retain their transforms and opacity when caught in reverse', () => {
  for (const direction of [1, -1] as const) for (const progress of [.25, .5, .875]) {
    const start = reverseTrackCardProgress(1 - progress, 0)
    for (const role of ['incoming', 'outgoing'] as const) {
      const before = getTrackCardPose(role, direction, progress, 512, false)
      const after = getTrackCardPose(role === 'incoming' ? 'outgoing' : 'incoming',
        direction === 1 ? -1 : 1, start, 512, false)
      assert.deepEqual(after, before)
    }
    assert(reverseTrackCardProgress(start, .1) > start)
    assert.equal(reverseTrackCardProgress(start, 1), 1)
  }
})

test('successive forward swipes move through the centre without stopping on a held pointer', () => {
  assert.equal(joinedTrackCardProgress(.5, 0), -.5)
  let previous = -.5
  for (let frame = 1; frame <= 20; frame++) {
    const next = joinedTrackCardProgress(.5 + frame / 40, Math.min(.25, frame / 40))
    assert(next > previous)
    previous = next
  }
  assert.equal(previous, .25)
})

for (const width of [320, 815, 1360]) {
  test(`release distance and velocity scale together at width ${width}`, () => {
    // Landscape tablet samples, normalized to the desktop cover.
    for (const [distance, ms, expected] of [
      [100, 85, false], [130, 110, true], [145, 140, true], [145, 220, false],
      [190, 220, true], [230, 370, false], [260, 400, true],
    ] as const) {
      const dx = distance * width / 1360
      assert.equal(shouldCommitTrackCardSwipe(dx, width, dx * 1000 / ms), expected, `${distance}px in ${ms}ms`)
    }
    assert.equal(shouldCommitTrackCardSwipe(290 * width / 1360, width, -2 * width), false)
    assert.equal(shouldCommitTrackCardSwipe(290 * width / 1360, width, 0), true)
    assert.equal(shouldCommitTrackCardSwipe(340 * width / 1360, width, -2 * width), true)
  })

  test(`crossing the origin reverses the preview at width ${width}`, () => {
    for (const origin of [.32, .54, .9]) {
      const x = width * origin
      let state = { latestX: x, latestAt: 0, viewportPosition: 0 }
      for (const dx of [.19, 0, -.19]) {
        state = integrateTrackCardPointer(state, { clientX: x - dx * width, at: state.latestAt + 100 }, width)
        assert(Math.abs(state.viewportPosition - dx / .94) < 1e-6)
        assert.equal(trackCardDirection(state.viewportPosition, width, 8), Math.sign(dx) || null)
      }
    }
  })
}

test('release speed includes pointerup, ignores sampling frequency and expires on hold', () => {
  for (const step of [1, 10, 17, 90]) {
    const history: TrackCardPointerSample[] = []
    for (let at = 0; at < 120; at += step) recordTrackCardVelocity(history, { at, clientX: 500 - 2 * at })
    assert.equal(recordTrackCardVelocity(history, { at: 120, clientX: 260 }), -2000)
    assert.equal(recordTrackCardVelocity(history, { at: 180, clientX: 380 }), 2000)
    assert.equal(recordTrackCardVelocity(history, { at: 260, clientX: 380 }), 0)
  }
})

test('faster releases shorten the same remaining curve within bounds', () => {
  const scales = [0, .4, .7, 1.3, 2, 3.6].map(trackCardReleaseTimeScale)
  assert.deepEqual(scales, [...scales].sort((a, b) => b - a))
  assert.equal(scales[0], 1.68)
  assert.equal(scales.at(-1), .67)
  assert.equal(trackCardReleaseTimeScale(-2), scales[0])
})
