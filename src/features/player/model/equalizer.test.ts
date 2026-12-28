import test from 'node:test'
import assert from 'node:assert/strict'
import { frequencies, presets, resizeBands, validPreset } from './equalizer.ts'

test('graphic band layouts retain endpoints and interpolate levels without mutating the source', () => {
  const source = presets[2].bands
  for (const size of [5, 8, 10, 12, 15, 16, 24, 31, 32]) {
    const bands = resizeBands(source, size)
    assert.equal(bands.length, size)
    assert.equal(bands[0].gain, source[0].gain)
    assert.equal(bands.at(-1)?.gain, source.at(-1)?.gain)
    assert(bands.every((b,i) => !i || b.hz > bands[i-1].hz))
    assert(validPreset({ ...presets[2], bands }))
  }
  assert.deepEqual(source.map(b=>b.hz), frequencies)
})

test('preset import validates filters, channels, frequency and band limits', () => {
  assert(presets.every(validPreset))
  const source = presets[1]
  for (const patch of [{hz:0}, {gain:Infinity}, {q:-1}, {channel:3}, {filter:7}, {color:0.5}]) {
    assert(!validPreset({ ...source, bands:[{ ...source.bands[0], ...patch }] }))
  }
  assert(!validPreset({ ...source, bands:[] }))
  assert(!validPreset({ ...source, bands:Array(33).fill(source.bands[0]) }))
})
