export type DesktopLyricsLayout = 'single' | 'double'
export type DesktopLyricsAlign = 'left' | 'center' | 'right'
export type DesktopLyricsBackgroundMode = 'hover' | 'frosted' | 'none'
export type DesktopLyricsOutlineStyle = 'soft-shadow' | 'crisp-stroke' | 'none'
export type DesktopLyricsColorPreset =
  | 'pure-white'
  | 'theme-accent'
  | 'warm-gold'
  | 'aurora'
  | 'ink-dark'
  | 'custom'

export type DesktopLyricsPreferences = {
  layout: DesktopLyricsLayout
  showTranslation: boolean
  align: DesktopLyricsAlign
  backgroundMode: DesktopLyricsBackgroundMode
  colorPreset: DesktopLyricsColorPreset
  customPrimaryColor: string
  customSecondaryColor: string
  fontSize: number
  outlineStyle: DesktopLyricsOutlineStyle
  karaokeSweep: boolean
  lineSweepFallback: boolean
  alwaysOnTop: boolean
  opacity: number
  width: number
}

export type DesktopLyricsColorPresetMeta = {
  id: DesktopLyricsColorPreset
  label: string
  swatch: string
  accent: string
  isDarkText?: boolean
}

export const DESKTOP_LYRICS_COLOR_PRESETS: readonly DesktopLyricsColorPresetMeta[] = [
  { id: 'pure-white', label: '纯净柔白', swatch: '#ffffff', accent: '#cbd5e1' },
  { id: 'theme-accent', label: '跟随主题色', swatch: '#ffffff', accent: '#38bdf8' },
  { id: 'warm-gold', label: '暖金微光', swatch: '#fffbeb', accent: '#fbbf24' },
  { id: 'aurora', label: '极光渐彩', swatch: 'linear-gradient(135deg, #7dd3fc, #c4b5fd, #f9a8d4)', accent: '#a78bfa' },
  { id: 'ink-dark', label: '深墨浅底', swatch: '#0f172a', accent: '#334155', isDarkText: true },
  { id: 'custom', label: '自定义', swatch: 'conic-gradient(from 0deg, #ef4444, #f59e0b, #10b981, #3b82f6, #8b5cf6, #ef4444)', accent: '#38bdf8' },
]

export const DEFAULT_DESKTOP_LYRICS_PREFERENCES: DesktopLyricsPreferences = {
  layout: 'double',
  showTranslation: true,
  align: 'center',
  backgroundMode: 'hover',
  colorPreset: 'pure-white',
  customPrimaryColor: '#ffffff',
  customSecondaryColor: '#38bdf8',
  fontSize: 38,
  outlineStyle: 'soft-shadow',
  karaokeSweep: true,
  lineSweepFallback: false,
  alwaysOnTop: true,
  opacity: 100,
  width: 860,
}

const STORAGE_KEY = 'spmusic.desktop-lyrics.v1'
const HEX6 = /^#[0-9a-f]{6}$/i

const layouts: readonly DesktopLyricsLayout[] = ['single', 'double']
const aligns: readonly DesktopLyricsAlign[] = ['left', 'center', 'right']
const backgrounds: readonly DesktopLyricsBackgroundMode[] = ['hover', 'frosted', 'none']
const outlines: readonly DesktopLyricsOutlineStyle[] = ['soft-shadow', 'crisp-stroke', 'none']
const presets: readonly DesktopLyricsColorPreset[] = ['pure-white', 'theme-accent', 'warm-gold', 'aurora', 'ink-dark', 'custom']

function clampNumber(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.round(Math.min(max, Math.max(min, value)))
}

function pickEnum<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : fallback
}

function pickHex(value: unknown, fallback: string): string {
  return typeof value === 'string' && HEX6.test(value.trim()) ? value.trim().toLowerCase() : fallback
}

export function sanitizeDesktopLyricsPreferences(input: unknown): DesktopLyricsPreferences {
  if (!input || typeof input !== 'object') return { ...DEFAULT_DESKTOP_LYRICS_PREFERENCES }
  const raw = input as Record<string, unknown>
  return {
    layout: pickEnum(raw.layout, layouts, DEFAULT_DESKTOP_LYRICS_PREFERENCES.layout),
    showTranslation: typeof raw.showTranslation === 'boolean'
      ? raw.showTranslation
      : DEFAULT_DESKTOP_LYRICS_PREFERENCES.showTranslation,
    align: pickEnum(raw.align, aligns, DEFAULT_DESKTOP_LYRICS_PREFERENCES.align),
    backgroundMode: pickEnum(raw.backgroundMode, backgrounds, DEFAULT_DESKTOP_LYRICS_PREFERENCES.backgroundMode),
    colorPreset: pickEnum(raw.colorPreset, presets, DEFAULT_DESKTOP_LYRICS_PREFERENCES.colorPreset),
    customPrimaryColor: pickHex(raw.customPrimaryColor, DEFAULT_DESKTOP_LYRICS_PREFERENCES.customPrimaryColor),
    customSecondaryColor: pickHex(raw.customSecondaryColor, DEFAULT_DESKTOP_LYRICS_PREFERENCES.customSecondaryColor),
    fontSize: clampNumber(raw.fontSize, DEFAULT_DESKTOP_LYRICS_PREFERENCES.fontSize, 20, 56),
    outlineStyle: pickEnum(raw.outlineStyle, outlines, DEFAULT_DESKTOP_LYRICS_PREFERENCES.outlineStyle),
    karaokeSweep: typeof raw.karaokeSweep === 'boolean'
      ? raw.karaokeSweep
      : DEFAULT_DESKTOP_LYRICS_PREFERENCES.karaokeSweep,
    lineSweepFallback: typeof raw.lineSweepFallback === 'boolean'
      ? raw.lineSweepFallback
      : DEFAULT_DESKTOP_LYRICS_PREFERENCES.lineSweepFallback,
    alwaysOnTop: typeof raw.alwaysOnTop === 'boolean'
      ? raw.alwaysOnTop
      : DEFAULT_DESKTOP_LYRICS_PREFERENCES.alwaysOnTop,
    opacity: clampNumber(raw.opacity, DEFAULT_DESKTOP_LYRICS_PREFERENCES.opacity, 40, 100),
    width: clampNumber(raw.width, DEFAULT_DESKTOP_LYRICS_PREFERENCES.width, 480, 1360),
  }
}

export function nextDesktopLyricsColorPreset(current: DesktopLyricsColorPreset): DesktopLyricsColorPreset {
  const cycle: readonly DesktopLyricsColorPreset[] = ['pure-white', 'theme-accent', 'warm-gold', 'aurora', 'ink-dark']
  const index = cycle.indexOf(current)
  return cycle[(index + 1) % cycle.length]
}

export function nextDesktopLyricsBackgroundMode(current: DesktopLyricsBackgroundMode): DesktopLyricsBackgroundMode {
  const index = backgrounds.indexOf(current)
  return backgrounds[(index + 1) % backgrounds.length]
}

let cachedPrefs: DesktopLyricsPreferences | null = null
const listeners = new Set<() => void>()

export function readDesktopLyricsPreferences(): DesktopLyricsPreferences {
  if (cachedPrefs) return cachedPrefs
  try {
    if (typeof localStorage === 'undefined') {
      cachedPrefs = { ...DEFAULT_DESKTOP_LYRICS_PREFERENCES }
      return cachedPrefs
    }
    const raw = localStorage.getItem(STORAGE_KEY)
    cachedPrefs = raw ? sanitizeDesktopLyricsPreferences(JSON.parse(raw)) : { ...DEFAULT_DESKTOP_LYRICS_PREFERENCES }
  } catch {
    cachedPrefs = { ...DEFAULT_DESKTOP_LYRICS_PREFERENCES }
  }
  return cachedPrefs
}

export function saveDesktopLyricsPreferences(patch: Partial<DesktopLyricsPreferences>): DesktopLyricsPreferences {
  const next = sanitizeDesktopLyricsPreferences({ ...readDesktopLyricsPreferences(), ...patch })
  cachedPrefs = next
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
    }
  } catch {
    // Ignore storage quota errors.
  }
  for (const listener of listeners) listener()
  return next
}

export function resetDesktopLyricsPreferences(): DesktopLyricsPreferences {
  const next = { ...DEFAULT_DESKTOP_LYRICS_PREFERENCES }
  cachedPrefs = next
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(STORAGE_KEY)
    }
  } catch {
    // Ignore storage errors.
  }
  for (const listener of listeners) listener()
  return next
}

export function subscribeDesktopLyricsPreferences(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
