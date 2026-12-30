import type { ArtworkSourceView } from '@/features/player/hooks/useArtworkVisualResource'
import { parseHexToRgba } from './colorMath.ts'

export type Rgb = { r: number; g: number; b: number }
export type ContrastTone = 'light' | 'dark'

export type AmbientZoneRgb = {
  topLeft: Rgb
  topRight: Rgb
  lyrics: Rgb
}

export type AmbientZoneContrast = {
  topLeft: ContrastTone
  topRight: ContrastTone
  lyrics: ContrastTone
}

export type AmbientCompositingOptions = {
  brightnessPercent: number
  contrastFactor: number
  overlayColor: string
  overlayOpacity: number
  vignetteOpacity: number
  gradientStrength: number
  gradientColor: string
  darkScheme: boolean
}

const LIGHT_FOREGROUND_LUM = relativeLuminance(255, 255, 255)
const DARK_FOREGROUND_LUM = relativeLuminance(17, 24, 39)

const SAMPLE_WIDTH = 24
const SAMPLE_HEIGHT = 16

let sharedCanvas: HTMLCanvasElement | null = null
let sharedContext: CanvasRenderingContext2D | null = null

function clampByte(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.min(255, Math.max(0, value))
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.min(1, Math.max(0, value))
}

export function srgbChannelToLinear(channel255: number): number {
  const c = clampByte(channel255) / 255
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

export function relativeLuminance(r: number, g: number, b: number): number {
  return (
    0.2126 * srgbChannelToLinear(r)
    + 0.7152 * srgbChannelToLinear(g)
    + 0.0722 * srgbChannelToLinear(b)
  )
}

export function contrastRatio(l1: number, l2: number): number {
  const light = Math.max(l1, l2)
  const dark = Math.min(l1, l2)
  return (light + 0.05) / (dark + 0.05)
}

export function applyCssBrightnessAndContrast(rgb: Rgb, brightnessPercent: number, contrastFactor: number): Rgb {
  const b = Math.max(0, brightnessPercent) / 100
  const c = Math.max(0, contrastFactor)
  const transform = (ch: number) => clampByte(((ch * b - 127.5) * c) + 127.5)
  return {
    r: transform(rgb.r),
    g: transform(rgb.g),
    b: transform(rgb.b),
  }
}

export function compositeRgbOver(base: Rgb, overlay: Rgb, alpha: number): Rgb {
  const a = clamp01(alpha)
  if (a <= 0) return base
  if (a >= 1) return overlay
  const inv = 1 - a
  return {
    r: clampByte(overlay.r * a + base.r * inv),
    g: clampByte(overlay.g * a + base.g * inv),
    b: clampByte(overlay.b * a + base.b * inv),
  }
}

export function parseCssColorToRgbAlpha(color: string): { rgb: Rgb; alpha: number } | null {
  const hex = parseHexToRgba(color)
  if (hex) {
    return { rgb: { r: hex.r, g: hex.g, b: hex.b }, alpha: hex.a }
  }
  const rgbMatch = color.trim().match(
    /^rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i,
  )
  if (!rgbMatch) return null
  const r = clampByte(Number(rgbMatch[1]))
  const g = clampByte(Number(rgbMatch[2]))
  const b = clampByte(Number(rgbMatch[3]))
  let alpha = 1
  if (rgbMatch[4] !== undefined) {
    alpha = rgbMatch[4].endsWith('%')
      ? clamp01(Number.parseFloat(rgbMatch[4]) / 100)
      : clamp01(Number(rgbMatch[4]))
  }
  return { rgb: { r, g, b }, alpha }
}

/**
 * Picks crisp light or dark foreground tone for a given effective background RGB
 * using WCAG 2.1 contrast ratio against white (#ffffff) and deep slate (#111827).
 */
export function pickContrastTone(background: Rgb): ContrastTone {
  const lum = relativeLuminance(background.r, background.g, background.b)
  const lightRatio = contrastRatio(lum, LIGHT_FOREGROUND_LUM)
  const darkRatio = contrastRatio(lum, DARK_FOREGROUND_LUM)
  // Slight preference for light foreground on borderline midtones where white
  // glyphs read crisper against saturated/warm album art.
  return lightRatio * 1.06 >= darkRatio ? 'light' : 'dark'
}

export function computeZoneContrast(
  zones: AmbientZoneRgb,
  options: AmbientCompositingOptions,
): AmbientZoneContrast {
  const overlayParsed = parseCssColorToRgbAlpha(options.overlayColor)
  const effectiveMaskOpacity = options.darkScheme
    ? Math.max(0.52, clamp01(options.overlayOpacity))
    : clamp01(options.overlayOpacity)
  const overlayAlpha = overlayParsed ? overlayParsed.alpha * effectiveMaskOpacity : 0
  const overlayRgb = overlayParsed?.rgb ?? { r: 0, g: 0, b: 0 }

  const gradientParsed = parseCssColorToRgbAlpha(options.gradientColor)
  const gradientRgb = gradientParsed?.rgb ?? { r: 0, g: 0, b: 0 }
  const gradientAlpha = clamp01(options.gradientStrength) * (gradientParsed?.alpha ?? 1)

  const vignette = clamp01(options.vignetteOpacity)

  const resolveZone = (raw: Rgb, cornerVignetteWeight: number, bottomGradientWeight: number): ContrastTone => {
    let effective = applyCssBrightnessAndContrast(raw, options.brightnessPercent, options.contrastFactor)
    if (bottomGradientWeight > 0 && gradientAlpha > 0) {
      effective = compositeRgbOver(effective, gradientRgb, gradientAlpha * bottomGradientWeight)
    }
    if (cornerVignetteWeight > 0 && vignette > 0) {
      effective = compositeRgbOver(effective, { r: 0, g: 0, b: 0 }, vignette * cornerVignetteWeight)
    }
    if (overlayAlpha > 0) {
      effective = compositeRgbOver(effective, overlayRgb, overlayAlpha)
    }
    return pickContrastTone(effective)
  }

  return {
    topLeft: resolveZone(zones.topLeft, 0.85, 0),
    topRight: resolveZone(zones.topRight, 0.85, 0),
    lyrics: resolveZone(zones.lyrics, 0.2, 0.35),
  }
}

function averageRect(
  data: Uint8ClampedArray,
  width: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): Rgb {
  let rSum = 0
  let gSum = 0
  let bSum = 0
  let count = 0
  for (let y = y0; y <= y1; y += 1) {
    for (let x = x0; x <= x1; x += 1) {
      const idx = (y * width + x) * 4
      rSum += data[idx] ?? 0
      gSum += data[idx + 1] ?? 0
      bSum += data[idx + 2] ?? 0
      count += 1
    }
  }
  if (count === 0) return { r: 128, g: 128, b: 128 }
  return {
    r: rSum / count,
    g: gSum / count,
    b: bSum / count,
  }
}

/**
 * Samples top-left, top-right, and lyrics-area average RGB from an ArtworkSourceView
 * using a tiny reusable 24x16 offscreen canvas (~0.1ms).
 */
export function sampleCoverZoneRgb(view: ArtworkSourceView, viewportAspect = 16 / 9): AmbientZoneRgb | null {
  if (
    typeof document === 'undefined'
    || view.contentWidth <= 0
    || view.contentHeight <= 0
  ) return null

  if (!sharedCanvas) {
    sharedCanvas = document.createElement('canvas')
    sharedCanvas.width = SAMPLE_WIDTH
    sharedCanvas.height = SAMPLE_HEIGHT
    sharedContext = sharedCanvas.getContext('2d', { willReadFrequently: true })
  }
  const ctx = sharedContext
  if (!ctx) return null

  const targetAspect = Math.min(2.5, Math.max(0.5, Number.isFinite(viewportAspect) && viewportAspect > 0 ? viewportAspect : 16 / 9))
  const sourceAspect = view.contentWidth / view.contentHeight
  let sx = view.contentX
  let sy = view.contentY
  let sw = view.contentWidth
  let sh = view.contentHeight

  if (sourceAspect > targetAspect) {
    sw = view.contentHeight * targetAspect
    sx = view.contentX + (view.contentWidth - sw) / 2
  } else if (sourceAspect < targetAspect) {
    sh = view.contentWidth / targetAspect
    sy = view.contentY + (view.contentHeight - sh) / 2
  }

  try {
    ctx.clearRect(0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT)
    ctx.drawImage(view.source, sx, sy, sw, sh, 0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT)
    const { data } = ctx.getImageData(0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT)
    return {
      topLeft: averageRect(data, SAMPLE_WIDTH, 0, 0, 5, 2),
      topRight: averageRect(data, SAMPLE_WIDTH, 17, 0, 23, 2),
      lyrics: averageRect(data, SAMPLE_WIDTH, 12, 3, 22, 12),
    }
  } catch {
    return null
  }
}
