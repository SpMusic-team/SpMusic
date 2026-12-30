import assert from 'node:assert/strict'
import test from 'node:test'
import { computeWordProgress, desktopLyricLine, desktopLyricSnapshot } from './lyricTimeline.ts'

const track = {
  id: 'track-test',
  title: '测试曲目',
  artist: '艺人',
  lyrics: [
    { id: '1', timeSeconds: 0, original: '第一句', translation: 'Line one' },
    { id: '2', timeSeconds: 2, original: '第二句', translation: '' },
  ],
}

test('desktop lyrics follow offsets and backward seeks without retaining a previous translation', () => {
  assert.deepEqual(desktopLyricLine(track, 1.5, 500), { original: '第二句', translation: '' })
  assert.deepEqual(desktopLyricLine(track, 2, -50), { original: '第一句', translation: 'Line one' })
  assert.equal(desktopLyricLine(track, 0, -500).original, '第一句')
})

test('desktop lyrics fall back to current metadata and clear when playback is empty', () => {
  assert.deepEqual(desktopLyricLine({ ...track, lyrics: [] }, 10, 0), {
    original: track.title, translation: track.artist,
  })
  assert.deepEqual(desktopLyricLine(null, 0, 0), { original: '暂无播放', translation: '' })
})

test('word sweep progress tracks fast, paused, and held syllables independently', () => {
  const words = [
    { text: '快', startSeconds: 1.0, endSeconds: 1.2 },
    { text: '慢', startSeconds: 1.5, endSeconds: 3.5 },
  ]
  // During fast word (halfway at 1.1s)
  assert.ok(Math.abs(computeWordProgress(words[0], 1.1) - 0.5) < 1e-6)
  assert.equal(computeWordProgress(words[1], 1.1), 0)
  // During pause between 1.2s and 1.5s: word 0 finished, word 1 not started
  assert.equal(computeWordProgress(words[0], 1.35), 1)
  assert.equal(computeWordProgress(words[1], 1.35), 0)
  // During held word (quarter-way at 2.0s)
  assert.ok(Math.abs(computeWordProgress(words[1], 2.0) - 0.25) < 1e-6)

  const snapshot = desktopLyricSnapshot({
    id: 'word-track',
    title: 'Word Track',
    artist: 'Artist',
    lyrics: [{ id: 'w1', timeSeconds: 1.0, original: '快慢', translation: '', words }],
  }, 2.0, 0)
  assert.equal(snapshot.hasWordTiming, true)
  assert.equal(snapshot.words?.length, 2)
  assert.equal(snapshot.lyricTimeSeconds, 2.0)

  const plainSnapshot = desktopLyricSnapshot(track, 1.0, 0)
  assert.equal(plainSnapshot.hasWordTiming, false)
  assert.equal(plainSnapshot.words, undefined)
})
