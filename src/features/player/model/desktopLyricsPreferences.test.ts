import assert from 'node:assert/strict'
import test from 'node:test'
import {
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
  assert.equal(nextDesktopLyricsColorPreset('pure-white'), 'theme-accent')
  assert.equal(nextDesktopLyricsColorPreset('ink-dark'), 'pure-white')
  assert.equal(nextDesktopLyricsColorPreset('custom'), 'pure-white')
  assert.equal(nextDesktopLyricsBackgroundMode('hover'), 'frosted')
  assert.equal(nextDesktopLyricsBackgroundMode('frosted'), 'none')
  assert.equal(nextDesktopLyricsBackgroundMode('none'), 'hover')
})
