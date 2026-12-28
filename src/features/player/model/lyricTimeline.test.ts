import assert from 'node:assert/strict'
import test from 'node:test'
import { desktopLyricLine } from './lyricTimeline.ts'

const track = {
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
