import assert from 'node:assert/strict'
import test from 'node:test'
import { parseLyricsText } from './lyricParser.ts'

test('parses NetEase YRC verbatim word timestamps with variable word durations', () => {
  const yrc = [
    '{"t":0,"c":[{"tx":"作词: 测试"}]}',
    '[12000,3400](12000,200,0)你(12200,300,0)好(12500,1500,0)世(14000,1400,0)界',
    '[16000,2000](16000,1000,0)再(17000,1000,0)见',
  ].join('\n')

  const lines = parseLyricsText(yrc, 'track-1', 60)
  assert.equal(lines.length, 2)
  assert.equal(lines[0].original, '你好世界')
  assert.equal(lines[0].timeSeconds, 12)
  assert.equal(lines[0].words?.length, 4)
  assert.deepEqual(lines[0].words?.[0], { text: '你', startSeconds: 12, endSeconds: 12.2 })
  assert.deepEqual(lines[0].words?.[2], { text: '世', startSeconds: 12.5, endSeconds: 14 })
  assert.equal(lines[1].original, '再见')
})

test('parses QRC/KRC relative-offset word timestamps cleanly', () => {
  const qrc = '[10000,2500](0,400)快(400,1600)慢(2000,500)停'
  const lines = parseLyricsText(qrc, 'track-qrc', 60)
  assert.equal(lines.length, 1)
  assert.equal(lines[0].original, '快慢停')
  assert.deepEqual(lines[0].words, [
    { text: '快', startSeconds: 10, endSeconds: 10.4 },
    { text: '慢', startSeconds: 10.4, endSeconds: 12 },
    { text: '停', startSeconds: 12, endSeconds: 12.5 },
  ])
})

test('parses Enhanced LRC (ELRC) word tags preserving spaces and trailing end time', () => {
  const elrc = [
    '[00:10.00]<00:10.00>Fast <00:10.25>words <00:10.60>slow---<00:12.80>',
    '[00:15.00]<00:15.00>Next <00:15.50>line',
  ].join('\n')

  const lines = parseLyricsText(elrc, 'track-elrc', 60)
  assert.equal(lines.length, 2)
  assert.equal(lines[0].original, 'Fast words slow---')
  assert.equal(lines[0].words?.length, 3)
  assert.deepEqual(lines[0].words?.[0], { text: 'Fast ', startSeconds: 10, endSeconds: 10.25 })
  assert.deepEqual(lines[0].words?.[2], { text: 'slow---', startSeconds: 10.6, endSeconds: 12.8 })
  assert.equal(lines[0].endSeconds, 12.8)
  // Second line has no trailing end tag; last word gets capped fallback end time.
  assert.equal(lines[1].words?.length, 2)
  assert.equal(lines[1].words?.[1].startSeconds, 15.5)
  assert.ok((lines[1].words?.[1].endSeconds ?? 0) > 15.5)
})

test('keeps standard line-level LRC without fabricating word timestamps', () => {
  const lrc = [
    '[ti:Test Song]',
    '[00:05.00]Hello world 你好世界',
    '[00:12.50](Instrumental)',
  ].join('\n')

  const lines = parseLyricsText(lrc, 'track-lrc', 60)
  assert.equal(lines.length, 2)
  assert.equal(lines[0].original, 'Hello world')
  assert.equal(lines[0].translation, '你好世界')
  assert.equal(lines[0].words, undefined)
  assert.equal(lines[1].original, '(Instrumental)')
  assert.equal(lines[1].words, undefined)
})
