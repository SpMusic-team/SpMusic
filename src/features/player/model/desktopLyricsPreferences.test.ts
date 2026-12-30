import assert from 'node:assert/strict'
import test from 'node:test'
import {
  computeAdaptiveDesktopAccent,
  DEFAULT_DESKTOP_LYRICS_PREFERENCES,
  nextDesktopLyricsBackgroundMode,
  nextDesktopLyricsColorPreset,
  sanitizeDesktopLyricsPreferences,
} from './desktopLyricsPreferences.ts'

test('sanitizes invalid or out-of-range desktop lyrics preferences safely', () => {
  const result = sanitizeDesktopLyricsPreferences({
    layout: 'triple',
    align: 'justify',
    backgroundMode: 'neon',
    colorPreset: 'invalid',
    customPrimaryColor: '#FF00AA',
    customSecondaryColor: 'not-hex',
    fontSize: 120,
    outlineStyle: 'unknown',
    karaokeSweep: false,
    opacity: 10,
    width: 300,
    showTranslation: false,
  })
  assert.deepEqual(result, {
    layout: DEFAULT_DESKTOP_LYRICS_PREFERENCES.layout,
    showTranslation: false,
    align: DEFAULT_DESKTOP_LYRICS_PREFERENCES.align,
    backgroundMode: DEFAULT_DESKTOP_LYRICS_PREFERENCES.backgroundMode,
    colorPreset: DEFAULT_DESKTOP_LYRICS_PREFERENCES.colorPreset,
    customPrimaryColor: '#ff00aa',
    customSecondaryColor: DEFAULT_DESKTOP_LYRICS_PREFERENCES.customSecondaryColor,
    fontSize: 56,
    outlineStyle: DEFAULT_DESKTOP_LYRICS_PREFERENCES.outlineStyle,
    karaokeSweep: false,
    lineSweepFallback: false,
    alwaysOnTop: true,
    opacity: 40,
    width: 480,
  })
})

test('cycles desktop lyrics color presets and background modes cleanly', () => {
  assert.equal(nextDesktopLyricsColorPreset('auto-contrast'), 'pure-white')
  assert.equal(nextDesktopLyricsColorPreset('pure-white'), 'theme-accent')
  assert.equal(nextDesktopLyricsColorPreset('ink-dark'), 'auto-contrast')
  assert.equal(nextDesktopLyricsColorPreset('custom'), 'auto-contrast')
  assert.equal(nextDesktopLyricsBackgroundMode('hover'), 'frosted')
  assert.equal(nextDesktopLyricsBackgroundMode('frosted'), 'none')
  assert.equal(nextDesktopLyricsBackgroundMode('none'), 'hover')
})

test('lifts dark theme accents to WCAG-readable luminous tones for auto-contrast desktop lyrics', () => {
  const liftedDark = computeAdaptiveDesktopAccent('#0f172a')
  assert.match(liftedDark, /^#[0-9a-f]{6}$/)
  const r = parseInt(liftedDark.slice(1, 3), 16)
  const g = parseInt(liftedDark.slice(3, 5), 16)
  const b = parseInt(liftedDark.slice(5, 7), 16)
  assert.ok((r + g + b) / 3 >= 215, `expected lifted dark accent to be luminous, got ${liftedDark}`)
  assert.equal(computeAdaptiveDesktopAccent('#ffffff'), '#ffffff')
})
