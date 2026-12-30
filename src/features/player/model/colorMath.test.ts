import assert from 'node:assert/strict'
import test from 'node:test'
import {
  hsvaToCssRgba,
  hsvaToHex,
  hsvaToRgba,
  hueToHex,
  normalizeHexColor,
  parseHexColor,
  parseHexToRgba,
  rgbaToHex,
  rgbToHsva,
} from './colorMath.ts'

test('parses 3, 4, 6, and 8 digit hex strings', () => {
  assert.deepEqual(parseHexToRgba('#f0a'), { r: 255, g: 0, b: 170, a: 1 })
  assert.deepEqual(parseHexToRgba('#f0a8'), { r: 255, g: 0, b: 170, a: 0x88 / 255 })
  assert.deepEqual(parseHexToRgba('#e11d48'), { r: 0xe1, g: 0x1d, b: 0x48, a: 1 })
  assert.deepEqual(parseHexToRgba('#e11d4880'), { r: 0xe1, g: 0x1d, b: 0x48, a: 0x80 / 255 })
  assert.equal(parseHexToRgba('#12345'), null)
  assert.equal(parseHexToRgba('not-a-color'), null)
})

test('round-trips key colors between RGB, HSVA, and HEX', () => {
  const samples = ['#000000', '#ffffff', '#ff0000', '#00ff00', '#0000ff', '#808080', '#e11d48', '#0ea5e9', '#10b981']
  for (const hex of samples) {
    const hsva = parseHexColor(hex)
    assert.ok(hsva, `expected ${hex} to parse`)
    assert.equal(hsvaToHex(hsva, 'never'), hex)
  }
})

test('handles alpha formatting modes accurately', () => {
  const semi = parseHexColor('#e11d4880')
  assert.ok(semi)
  assert.equal(hsvaToHex(semi, 'never'), '#e11d48')
  assert.equal(hsvaToHex(semi, 'auto'), '#e11d4880')
  assert.equal(hsvaToHex(semi, 'always'), '#e11d4880')

  const opaque = parseHexColor('#e11d48')
  assert.ok(opaque)
  assert.equal(hsvaToHex(opaque, 'auto'), '#e11d48')
  assert.equal(hsvaToHex(opaque, 'always'), '#e11d48ff')
  assert.equal(hsvaToCssRgba(semi), 'rgba(225, 29, 72, 0.5)')
})

test('normalizeHexColor respects allowAlpha and preserves 8-digit inputs', () => {
  assert.equal(normalizeHexColor('#E11D48', false), '#e11d48')
  assert.equal(normalizeHexColor('#E11D4880', false), '#e11d48')
  assert.equal(normalizeHexColor('#E11D4880', true), '#e11d4880')
  assert.equal(normalizeHexColor('#E11D48FF', true), '#e11d48ff')
  assert.equal(normalizeHexColor('#0af', false), '#00aaff')
  assert.equal(normalizeHexColor('xyz', true), null)
})

test('hueToHex and rgbToHsva handle hue wheel boundaries', () => {
  assert.equal(hueToHex(0), '#ff0000')
  assert.equal(hueToHex(120), '#00ff00')
  assert.equal(hueToHex(240), '#0000ff')
  assert.equal(hueToHex(360), '#ff0000')
  const hsva = rgbToHsva({ r: 225, g: 29, b: 72, a: 1 })
  assert.equal(rgbaToHex(hsvaToRgba(hsva), 'never'), '#e11d48')
})
