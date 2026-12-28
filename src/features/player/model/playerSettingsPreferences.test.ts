import assert from 'node:assert/strict'
import test from 'node:test'
import { defaultAppearance } from '../../appearance/model/defaultAppearance.ts'
import {
  PLAYER_SETTINGS_PREFERENCES_STORAGE_KEY,
  animationChoiceFromMotion,
  applyAnimationChoice,
  applyCornerStyle,
  blurPercentFromSlider,
  blurSliderFromPercent,
  controllerBackgroundFromMaterial,
  controllerMaterialFromBackground,
  cornerStyleFromAppearance,
  defaultPlayerSettingsPreferences,
  lyricsScaleFromSize,
  lyricsSizeFromScale,
  normalizePlayerSettingsPreferences,
  persistPlayerSettingsPreferences,
  readPlayerSettingsPreferences,
  volumeStepToPercent,
} from './playerSettingsPreferences.ts'

function withWindow(value: unknown, run: () => void) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', {
    value,
    configurable: true,
    writable: true,
  })
  try {
    run()
  } finally {
    if (previous) Object.defineProperty(globalThis, 'window', previous)
    else delete (globalThis as Record<string, unknown>).window
  }
}

test('player settings preferences persist, normalize, and survive blocked storage', () => {
  const store = new Map<string, string>()
  const localStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value) },
  }

  withWindow({ localStorage }, () => {
    assert.deepEqual(readPlayerSettingsPreferences(), defaultPlayerSettingsPreferences)

    const updated = {
      settingsFont: '粗体+' as const,
      hideTitleBarFullscreen: true,
      replayCurrentOnPrevious: true,
      lyricsOffsetMs: -350,
      showVisualizationOnHome: true,
      volumeStep: '10%' as const,
    }
    persistPlayerSettingsPreferences(updated)
    assert.deepEqual(readPlayerSettingsPreferences(), updated)

    store.set(PLAYER_SETTINGS_PREFERENCES_STORAGE_KEY, '{not-json')
    assert.deepEqual(readPlayerSettingsPreferences(), defaultPlayerSettingsPreferences)
  })

  assert.deepEqual(
    normalizePlayerSettingsPreferences({
      settingsFont: '备选字体',
      hideTitleBarFullscreen: 'yes',
      replayCurrentOnPrevious: true,
      lyricsOffsetMs: 9999,
      showVisualizationOnHome: false,
      volumeStep: '2%',
    }),
    {
      ...defaultPlayerSettingsPreferences,
      settingsFont: '备选字体',
      replayCurrentOnPrevious: true,
      lyricsOffsetMs: 5000,
      volumeStep: '2%',
    },
  )

  const throwingWindow = Object.defineProperty({}, 'localStorage', {
    get() { throw new Error('blocked') },
    configurable: true,
  })
  withWindow(throwingWindow, () => {
    assert.deepEqual(readPlayerSettingsPreferences(), defaultPlayerSettingsPreferences)
    assert.doesNotThrow(() => persistPlayerSettingsPreferences(defaultPlayerSettingsPreferences))
  })
})

test('appearance and audio preference mappers round-trip cleanly', () => {
  assert.equal(volumeStepToPercent('1%'), 1)
  assert.equal(volumeStepToPercent('2%'), 2)
  assert.equal(volumeStepToPercent('5%'), 5)
  assert.equal(volumeStepToPercent('10%'), 10)

  const disabledMotion = applyAnimationChoice(defaultAppearance.motion, '已禁用')
  assert.equal(animationChoiceFromMotion(disabledMotion), '已禁用')
  const fastMotion = applyAnimationChoice(disabledMotion, '快')
  assert.equal(animationChoiceFromMotion(fastMotion), '快')
  assert.equal(fastMotion.durationScale, 0.5)
  const defaultMotion = applyAnimationChoice(fastMotion, '默认')
  assert.equal(animationChoiceFromMotion(defaultMotion), '默认')

  const appearance = structuredClone(defaultAppearance)
  assert.equal(cornerStyleFromAppearance(appearance), '圆滑度更高')
  applyCornerStyle(appearance, '圆滑度更低')
  assert.equal(cornerStyleFromAppearance(appearance), '圆滑度更低')
  applyCornerStyle(appearance, '圆滑度更高')
  assert.equal(cornerStyleFromAppearance(appearance), '圆滑度更高')

  for (const label of ['默认', '半透明', '无背景'] as const) {
    assert.equal(controllerBackgroundFromMaterial(controllerMaterialFromBackground(label)), label)
  }

  for (const label of ['小字体', '默认', '大字体'] as const) {
    assert.equal(lyricsSizeFromScale(lyricsScaleFromSize(label)), label)
  }

  assert.equal(blurSliderFromPercent(100), 15)
  assert.equal(blurSliderFromPercent(0), 0)
  assert.equal(blurPercentFromSlider(15), 100)
  assert.equal(blurPercentFromSlider(0), 0)
})
