import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createAppearanceCssVars,
  quoteFontFamily,
  resolveLyricsFontFamily,
  resolveUiFontFamily,
  summarizeTypography,
} from './appearanceCss.ts'
import { defaultAppearance } from './defaultAppearance.ts'

test('quoteFontFamily strips unsafe characters and quotes valid family names', () => {
  assert.equal(quoteFontFamily('LXGW WenKai'), '"LXGW WenKai"')
  assert.equal(quoteFontFamily('  Inter"; color:red  '), '"Inter color:red"')
  assert.equal(quoteFontFamily('   '), '')
})

test('resolveUiFontFamily pairs Geist Latin glyphs with custom CJK fallback font', () => {
  const stack = resolveUiFontFamily({
    ...defaultAppearance.typography,
    fontFamily: 'geist',
    cjkFont: 'LXGW WenKai',
  })
  assert.equal(stack, "'Geist Variable', \"LXGW WenKai\", sans-serif")
})

test('resolveUiFontFamily places custom CJK font before system-ui when system preset is active', () => {
  const stack = resolveUiFontFamily({
    ...defaultAppearance.typography,
    fontFamily: 'system',
    cjkFont: 'Noto Sans CJK SC',
  })
  assert.equal(stack, "\"Noto Sans CJK SC\", system-ui, -apple-system, 'Segoe UI', sans-serif")
})

test('resolveUiFontFamily and resolveLyricsFontFamily support Latin + CJK + dedicated lyrics font', () => {
  const typography = {
    ...defaultAppearance.typography,
    latinFont: 'Inter',
    cjkFont: 'Noto Sans CJK SC',
    lyricsFont: 'Noto Serif CJK SC',
  }
  assert.equal(resolveUiFontFamily(typography), "\"Inter\", \"Noto Sans CJK SC\", 'Geist Variable', sans-serif")
  assert.equal(
    resolveLyricsFontFamily(typography),
    "\"Noto Serif CJK SC\", \"Inter\", \"Noto Sans CJK SC\", 'Geist Variable', sans-serif",
  )
})

test('createAppearanceCssVars emits font weight and lyrics font CSS variables', () => {
  const preset = {
    ...defaultAppearance,
    typography: {
      ...defaultAppearance.typography,
      cjkFont: 'LXGW WenKai',
      lyricsFont: 'Noto Serif CJK SC',
      uiWeight: 500 as const,
      lyricsWeight: 600 as const,
      tabularNums: false,
    },
  }
  const vars = createAppearanceCssVars(preset, 'dark')
  assert.equal(vars['--app-font-weight'], 500)
  assert.equal(vars['--player-lyrics-font-weight'], 600)
  assert.equal(vars['--player-active-lyric-font-weight'], 700)
  assert.match(vars['--player-lyrics-font-family'], /^"Noto Serif CJK SC"/)
})

test('summarizeTypography formats UI pairing and lyrics override clearly', () => {
  assert.equal(
    summarizeTypography(defaultAppearance.typography),
    'Geist · 歌词跟随界面',
  )
  assert.equal(
    summarizeTypography({
      fontFamily: 'geist',
      latinFont: '',
      cjkFont: '霞鹜文楷',
      lyricsFont: '思源宋体',
    }),
    'Geist + 霞鹜文楷 · 歌词：思源宋体',
  )
})
