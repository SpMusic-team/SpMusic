import assert from 'node:assert/strict'
import test from 'node:test'
import {
  applyCssBrightnessAndContrast,
  compositeRgbOver,
  computeZoneContrast,
  contrastRatio,
  parseCssColorToRgbAlpha,
  pickContrastTone,
  relativeLuminance,
} from './ambientContrast.ts'

test('computes WCAG relative luminance and contrast ratio accurately', () => {
  assert.equal(relativeLuminance(0, 0, 0), 0)
  assert.equal(relativeLuminance(255, 255, 255), 1)
  assert.equal(contrastRatio(1, 0), 21)
  assert.equal(contrastRatio(0.5, 0.5), 1)
})

test('picks dark ink on bright backgrounds and light ink on dark/mid-brown backgrounds', () => {
  assert.equal(pickContrastTone({ r: 245, g: 245, b: 245 }), 'dark')
  assert.equal(pickContrastTone({ r: 230, g: 215, b: 140 }), 'dark')
  assert.equal(pickContrastTone({ r: 24, g: 28, b: 36 }), 'light')
  // Deep olive-brown corner like the reported cover screenshot.
  assert.equal(pickContrastTone({ r: 105, g: 92, b: 56 }), 'light')
})

test('handles asymmetric left/right cover regions independently', () => {
  const result = computeZoneContrast(
    {
      topLeft: { r: 215, g: 195, b: 120 },
      topRight: { r: 85, g: 74, b: 48 },
      lyrics: { r: 30, g: 95, b: 92 },
    },
    {
      brightnessPercent: 100,
      contrastFactor: 1,
      overlayColor: 'rgba(255, 255, 255, 0.45)',
      overlayOpacity: 0.14,
      vignetteOpacity: 0,
      gradientStrength: 0.4,
      gradientColor: '#000000',
      darkScheme: false,
    },
  )
  assert.equal(result.topLeft, 'dark')
  assert.equal(result.topRight, 'light')
  assert.equal(result.lyrics, 'light')
})

test('accounts for dark scheme overlay floor and brightness filter', () => {
  const brightCoverInDark = computeZoneContrast(
    {
      topLeft: { r: 210, g: 210, b: 210 },
      topRight: { r: 210, g: 210, b: 210 },
      lyrics: { r: 210, g: 210, b: 210 },
    },
    {
      brightnessPercent: 100,
      contrastFactor: 1,
      overlayColor: '#0b0e14',
      overlayOpacity: 0.14,
      vignetteOpacity: 0,
      gradientStrength: 0.4,
      gradientColor: '#000000',
      darkScheme: true,
    },
  )
  assert.equal(brightCoverInDark.topLeft, 'light')
  assert.equal(brightCoverInDark.topRight, 'light')

  const boosted = applyCssBrightnessAndContrast({ r: 100, g: 100, b: 100 }, 200, 1)
  assert.deepEqual(boosted, { r: 200, g: 200, b: 200 })

  const blended = compositeRgbOver({ r: 0, g: 0, b: 0 }, { r: 200, g: 100, b: 50 }, 0.5)
  assert.deepEqual(blended, { r: 100, g: 50, b: 25 })
})

test('parses hex and rgba CSS overlay colors', () => {
  assert.deepEqual(parseCssColorToRgbAlpha('#ffffff80'), { rgb: { r: 255, g: 255, b: 255 }, alpha: 0x80 / 255 })
  assert.deepEqual(parseCssColorToRgbAlpha('rgba(15, 23, 42, 0.5)'), { rgb: { r: 15, g: 23, b: 42 }, alpha: 0.5 })
  assert.deepEqual(parseCssColorToRgbAlpha('rgb(255 255 255 / 50%)'), { rgb: { r: 255, g: 255, b: 255 }, alpha: 0.5 })
  assert.equal(parseCssColorToRgbAlpha('invalid'), null)
})
