import { defaultAppearance } from '../../appearance/model/defaultAppearance.ts'
import type {
  AppearanceMotion,
  AppearancePlayerControls,
  AppearancePreset,
} from '../../appearance/model/appearanceTypes.ts'

export const PLAYER_SETTINGS_PREFERENCES_STORAGE_KEY = 'spmusic.player.settings-preferences.v1'

export const settingsFontChoices = ['默认', '备选字体', '粗体', '粗体+'] as const
export const volumeStepChoices = ['1%', '2%', '5%', '10%'] as const

export type SettingsFontChoice = (typeof settingsFontChoices)[number]
export type VolumeStepChoice = (typeof volumeStepChoices)[number]

export type PlayerSettingsPreferences = {
  settingsFont: SettingsFontChoice
  hideTitleBarFullscreen: boolean
  replayCurrentOnPrevious: boolean
  lyricsOffsetMs: number
  showVisualizationOnHome: boolean
  volumeStep: VolumeStepChoice
}

export const defaultPlayerSettingsPreferences: PlayerSettingsPreferences = {
  settingsFont: '粗体',
  hideTitleBarFullscreen: false,
  replayCurrentOnPrevious: false,
  lyricsOffsetMs: 0,
  showVisualizationOnHome: false,
  volumeStep: '5%',
}

function clampLyricsOffsetMs(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return defaultPlayerSettingsPreferences.lyricsOffsetMs
  const clamped = Math.min(5000, Math.max(-5000, value))
  return Math.round(clamped / 50) * 50
}

export function normalizePlayerSettingsPreferences(input: unknown): PlayerSettingsPreferences {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ...defaultPlayerSettingsPreferences }
  }
  const record = input as Record<string, unknown>
  return {
    settingsFont: typeof record.settingsFont === 'string' && (settingsFontChoices as readonly string[]).includes(record.settingsFont)
      ? record.settingsFont as SettingsFontChoice
      : defaultPlayerSettingsPreferences.settingsFont,
    hideTitleBarFullscreen: typeof record.hideTitleBarFullscreen === 'boolean'
      ? record.hideTitleBarFullscreen
      : defaultPlayerSettingsPreferences.hideTitleBarFullscreen,
    replayCurrentOnPrevious: typeof record.replayCurrentOnPrevious === 'boolean'
      ? record.replayCurrentOnPrevious
      : defaultPlayerSettingsPreferences.replayCurrentOnPrevious,
    lyricsOffsetMs: clampLyricsOffsetMs(record.lyricsOffsetMs),
    showVisualizationOnHome: typeof record.showVisualizationOnHome === 'boolean'
      ? record.showVisualizationOnHome
      : defaultPlayerSettingsPreferences.showVisualizationOnHome,
    volumeStep: typeof record.volumeStep === 'string' && (volumeStepChoices as readonly string[]).includes(record.volumeStep)
      ? record.volumeStep as VolumeStepChoice
      : defaultPlayerSettingsPreferences.volumeStep,
  }
}

export function readPlayerSettingsPreferences(): PlayerSettingsPreferences {
  try {
    if (typeof window === 'undefined') return { ...defaultPlayerSettingsPreferences }
    const raw = window.localStorage.getItem(PLAYER_SETTINGS_PREFERENCES_STORAGE_KEY)
    if (!raw) return { ...defaultPlayerSettingsPreferences }
    return normalizePlayerSettingsPreferences(JSON.parse(raw))
  } catch {
    return { ...defaultPlayerSettingsPreferences }
  }
}

export function persistPlayerSettingsPreferences(preferences: PlayerSettingsPreferences): void {
  try {
    if (typeof window === 'undefined') return
    window.localStorage.setItem(
      PLAYER_SETTINGS_PREFERENCES_STORAGE_KEY,
      JSON.stringify(normalizePlayerSettingsPreferences(preferences)),
    )
  } catch {
    // Storage may be unavailable in restricted contexts; keep the active session working.
  }
}

export function volumeStepToPercent(step: VolumeStepChoice): number {
  switch (step) {
    case '1%': return 1
    case '2%': return 2
    case '10%': return 10
    default: return 5
  }
}

export function animationChoiceFromMotion(motion: AppearanceMotion): '已禁用' | '快' | '默认' {
  if (motion.level === 'off') return '已禁用'
  if (motion.durationScale < 0.75) return '快'
  return '默认'
}

export function applyAnimationChoice(motion: AppearanceMotion, choice: string): AppearanceMotion {
  if (choice === '已禁用') return { ...motion, level: 'off' }
  const activeLevel = motion.level === 'off' ? defaultAppearance.motion.level : motion.level
  if (choice === '快') return { ...motion, level: activeLevel, durationScale: 0.5 }
  return { ...motion, level: activeLevel, durationScale: defaultAppearance.motion.durationScale }
}

export function cornerStyleFromAppearance(appearance: AppearancePreset): '圆滑度更高' | '圆滑度更低' {
  return appearance.player.coverRadius <= 50 ? '圆滑度更低' : '圆滑度更高'
}

export function applyCornerStyle(appearance: AppearancePreset, choice: string): void {
  if (choice === '圆滑度更低') {
    appearance.radii = { sm: '2px', md: '4px', lg: '6px', pill: '999px' }
    appearance.player.coverRadius = 35
    appearance.player.controls.radius = 20
    return
  }
  appearance.radii = { ...defaultAppearance.radii }
  appearance.player.coverRadius = defaultAppearance.player.coverRadius
  appearance.player.controls.radius = defaultAppearance.player.controls.radius
}

export function controllerBackgroundFromMaterial(material: AppearancePlayerControls['material']): '默认' | '半透明' | '无背景' {
  if (material === 'glass') return '半透明'
  if (material === 'flat') return '无背景'
  return '默认'
}

export function controllerMaterialFromBackground(choice: string): AppearancePlayerControls['material'] {
  if (choice === '半透明') return 'glass'
  if (choice === '无背景') return 'flat'
  return 'inherit'
}

export function lyricsSizeFromScale(scale: number): '小字体' | '默认' | '大字体' {
  if (scale <= 1.25) return '小字体'
  if (scale >= 1.65) return '大字体'
  return '默认'
}

export function lyricsScaleFromSize(choice: string): number {
  if (choice === '小字体') return 1.15
  if (choice === '大字体') return 1.75
  return defaultAppearance.player.lyricsFontScale
}

export function blurSliderFromPercent(blurPercent: number): number {
  const clamped = Math.min(100, Math.max(0, blurPercent))
  return Math.round((clamped * 15) / 100)
}

export function blurPercentFromSlider(step: number): number {
  const clamped = Math.min(15, Math.max(0, step))
  return Math.round((clamped * 100) / 15)
}
