export type Hsva = {
  /** Hue in [0, 360). */
  h: number
  /** Saturation in [0, 100]. */
  s: number
  /** Value (brightness) in [0, 100]. */
  v: number
  /** Alpha in [0, 1]. */
  a: number
}

export type Rgba = {
  /** Red in [0, 255]. */
  r: number
  /** Green in [0, 255]. */
  g: number
  /** Blue in [0, 255]. */
  b: number
  /** Alpha in [0, 1]. */
  a: number
}

export type HexAlphaMode = 'never' | 'auto' | 'always'

export const CURATED_COLOR_SWATCHES: readonly string[] = [
  '#e11d48',
  '#ef4444',
  '#f97316',
  '#f59e0b',
  '#10b981',
  '#14b8a6',
  '#0ea5e9',
  '#3b82f6',
  '#6366f1',
  '#8b5cf6',
  '#18181b',
  '#f8fafc',
]

const RECENT_COLORS_KEY = 'spmusic.recent-colors.v1'
const MAX_RECENT_COLORS = 8

export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, value))
}

function byteToHex(value: number): string {
  return Math.round(clamp(value, 0, 255)).toString(16).padStart(2, '0')
}

export function parseHexToRgba(input: string): Rgba | null {
  const trimmed = input.trim()
  const raw = trimmed.startsWith('#') ? trimmed.slice(1) : trimmed
  if (!/^[0-9a-f]+$/i.test(raw)) return null

  if (raw.length === 3 || raw.length === 4) {
    const r = Number.parseInt(raw[0] + raw[0], 16)
    const g = Number.parseInt(raw[1] + raw[1], 16)
    const b = Number.parseInt(raw[2] + raw[2], 16)
    const a = raw.length === 4 ? Number.parseInt(raw[3] + raw[3], 16) / 255 : 1
    return { r, g, b, a }
  }

  if (raw.length === 6 || raw.length === 8) {
    const r = Number.parseInt(raw.slice(0, 2), 16)
    const g = Number.parseInt(raw.slice(2, 4), 16)
    const b = Number.parseInt(raw.slice(4, 6), 16)
    const a = raw.length === 8 ? Number.parseInt(raw.slice(6, 8), 16) / 255 : 1
    return { r, g, b, a }
  }

  return null
}

export function rgbToHsva({ r, g, b, a }: Rgba): Hsva {
  const rn = clamp(r, 0, 255) / 255
  const gn = clamp(g, 0, 255) / 255
  const bn = clamp(b, 0, 255) / 255

  const max = Math.max(rn, gn, bn)
  const min = Math.min(rn, gn, bn)
  const delta = max - min

  let h = 0
  if (delta > 0) {
    if (max === rn) {
      h = 60 * (((gn - bn) / delta) % 6)
    } else if (max === gn) {
      h = 60 * ((bn - rn) / delta + 2)
    } else {
      h = 60 * ((rn - gn) / delta + 4)
    }
  }
  if (h < 0) h += 360

  const s = max === 0 ? 0 : (delta / max) * 100
  const v = max * 100

  return {
    h: h % 360,
    s: clamp(s, 0, 100),
    v: clamp(v, 0, 100),
    a: clamp(a, 0, 1),
  }
}

export function hsvaToRgba({ h, s, v, a }: Hsva): Rgba {
  const hue = ((h % 360) + 360) % 360
  const sat = clamp(s, 0, 100) / 100
  const val = clamp(v, 0, 100) / 100

  const c = val * sat
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1))
  const m = val - c

  let r1: number
  let g1: number
  let b1: number

  if (hue < 60) {
    r1 = c; g1 = x; b1 = 0
  } else if (hue < 120) {
    r1 = x; g1 = c; b1 = 0
  } else if (hue < 180) {
    r1 = 0; g1 = c; b1 = x
  } else if (hue < 240) {
    r1 = 0; g1 = x; b1 = c
  } else if (hue < 300) {
    r1 = x; g1 = 0; b1 = c
  } else {
    r1 = c; g1 = 0; b1 = x
  }

  return {
    r: Math.round((r1 + m) * 255),
    g: Math.round((g1 + m) * 255),
    b: Math.round((b1 + m) * 255),
    a: clamp(a, 0, 1),
  }
}

export function parseHexColor(input: string): Hsva | null {
  const rgba = parseHexToRgba(input)
  return rgba ? rgbToHsva(rgba) : null
}

export function rgbaToHex({ r, g, b, a }: Rgba, mode: HexAlphaMode = 'auto'): string {
  const rgbHex = `#${byteToHex(r)}${byteToHex(g)}${byteToHex(b)}`
  if (mode === 'never') return rgbHex
  const alphaByte = Math.round(clamp(a, 0, 1) * 255)
  if (mode === 'always' || alphaByte < 255) {
    return `${rgbHex}${byteToHex(alphaByte)}`
  }
  return rgbHex
}

export function hsvaToHex(hsva: Hsva, mode: HexAlphaMode = 'auto'): string {
  return rgbaToHex(hsvaToRgba(hsva), mode)
}

export function normalizeHexColor(input: string, allowAlpha: boolean): string | null {
  const rgba = parseHexToRgba(input)
  if (!rgba) return null
  if (!allowAlpha) {
    return rgbaToHex({ ...rgba, a: 1 }, 'never')
  }
  const trimmed = input.trim().replace(/^#/, '')
  const hadAlpha = trimmed.length === 4 || trimmed.length === 8
  return rgbaToHex(rgba, hadAlpha ? 'always' : 'auto')
}

export function hsvaToCssRgba(hsva: Hsva): string {
  const { r, g, b, a } = hsvaToRgba(hsva)
  const alpha = Math.round(clamp(a, 0, 1) * 100) / 100
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}

export function hueToHex(hue: number): string {
  return hsvaToHex({ h: hue, s: 100, v: 100, a: 1 }, 'never')
}

export function loadRecentColors(): string[] {
  try {
    if (typeof localStorage === 'undefined') return []
    const raw = localStorage.getItem(RECENT_COLORS_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((item): item is string => typeof item === 'string' && parseHexToRgba(item) !== null)
      .slice(0, MAX_RECENT_COLORS)
  } catch {
    return []
  }
}

export function recordRecentColor(hex: string): string[] {
  const normalized = normalizeHexColor(hex, true)
  if (!normalized) return loadRecentColors()
  const next = [normalized, ...loadRecentColors().filter((item) => item.toLowerCase() !== normalized.toLowerCase())]
    .slice(0, MAX_RECENT_COLORS)
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(RECENT_COLORS_KEY, JSON.stringify(next))
    }
  } catch {
    // Ignore storage quota or private mode restrictions.
  }
  return next
}
