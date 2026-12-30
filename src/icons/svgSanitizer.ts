import { createElement, type SVGProps } from 'react'
import type {
  CustomSvgColorMode,
  CustomSvgIconData,
  CustomSvgStrokeCap,
  IconStrokeWeight,
} from '@/features/appearance/model/appearanceTypes'
import type { SystemIcon, SystemIconProvider } from './types'

export type SystemIconSlot = keyof SystemIconProvider

export type IconSlotMeta = {
  key: SystemIconSlot
  label: string
  group: '播放控制' | '播放模式' | '音量与状态' | '窗口与菜单' | '媒体库分类'
}

export const SYSTEM_ICON_SLOTS: readonly IconSlotMeta[] = [
  { key: 'play', label: '播放', group: '播放控制' },
  { key: 'pause', label: '暂停', group: '播放控制' },
  { key: 'previous', label: '上一首', group: '播放控制' },
  { key: 'next', label: '下一首', group: '播放控制' },
  { key: 'seekBackward', label: '快退 10 秒', group: '播放控制' },
  { key: 'seekForward', label: '快进 10 秒', group: '播放控制' },
  { key: 'like', label: '赞（未选中）', group: '播放控制' },
  { key: 'likeSelected', label: '赞（已选中）', group: '播放控制' },
  { key: 'dislike', label: '踩（未选中）', group: '播放控制' },
  { key: 'dislikeSelected', label: '踩（已选中）', group: '播放控制' },
  { key: 'shuffle', label: '随机播放', group: '播放模式' },
  { key: 'shuffleOff', label: '关闭随机', group: '播放模式' },
  { key: 'shuffleCategoryOrder', label: '随机分类（顺序）', group: '播放模式' },
  { key: 'shuffleCategoryRandom', label: '随机分类（乱序）', group: '播放模式' },
  { key: 'shuffleSongsAndCategories', label: '全随机', group: '播放模式' },
  { key: 'repeat', label: '列表循环', group: '播放模式' },
  { key: 'repeatOne', label: '单曲循环', group: '播放模式' },
  { key: 'repeatAllCategories', label: '全部循环', group: '播放模式' },
  { key: 'singleSong', label: '单曲播放', group: '播放模式' },
  { key: 'sequential', label: '顺序播放', group: '播放模式' },
  { key: 'playAllCategories', label: '连播分类', group: '播放模式' },
  { key: 'volume', label: '高音量', group: '音量与状态' },
  { key: 'volumeMedium', label: '中音量', group: '音量与状态' },
  { key: 'volumeLow', label: '低音量', group: '音量与状态' },
  { key: 'volumeMuted', label: '静音', group: '音量与状态' },
  { key: 'captions', label: '歌词（关闭）', group: '音量与状态' },
  { key: 'captionsSelected', label: '歌词（开启）', group: '音量与状态' },
  { key: 'audioWave', label: '可视化声波', group: '音量与状态' },
  { key: 'queue', label: '播放队列', group: '音量与状态' },
  { key: 'music', label: '默认音符', group: '音量与状态' },
  { key: 'settings', label: '设置', group: '窗口与菜单' },
  { key: 'search', label: '搜索', group: '窗口与菜单' },
  { key: 'menu', label: '主菜单', group: '窗口与菜单' },
  { key: 'libraryGrid', label: '媒体库总览', group: '窗口与菜单' },
  { key: 'more', label: '更多菜单', group: '窗口与菜单' },
  { key: 'collapse', label: '折叠/返回', group: '窗口与菜单' },
  { key: 'fullscreen', label: '全屏', group: '窗口与菜单' },
  { key: 'minimize', label: '最小化', group: '窗口与菜单' },
  { key: 'maximize', label: '最大化', group: '窗口与菜单' },
  { key: 'restore', label: '还原窗口', group: '窗口与菜单' },
  { key: 'close', label: '关闭窗口', group: '窗口与菜单' },
  { key: 'libSongs', label: '所有歌曲', group: '媒体库分类' },
  { key: 'libFolder', label: '文件夹', group: '媒体库分类' },
  { key: 'libFolders', label: '文件夹层次结构', group: '媒体库分类' },
  { key: 'libAlbum', label: '专辑', group: '媒体库分类' },
  { key: 'libArtist', label: '艺术家', group: '媒体库分类' },
  { key: 'libAlbumArtist', label: '专辑艺术家', group: '媒体库分类' },
  { key: 'libGenre', label: '流派', group: '媒体库分类' },
  { key: 'libYear', label: '年份', group: '媒体库分类' },
  { key: 'libComposer', label: '作曲家', group: '媒体库分类' },
  { key: 'libPlaylists', label: '播放列表', group: '媒体库分类' },
  { key: 'libStreams', label: '流', group: '媒体库分类' },
  { key: 'libQueue', label: '队列（分类）', group: '媒体库分类' },
  { key: 'libBookmarks', label: '书签', group: '媒体库分类' },
  { key: 'libMostPlayed', label: '最常播放', group: '媒体库分类' },
  { key: 'libHighestRated', label: '最高评级', group: '媒体库分类' },
  { key: 'libLowestRated', label: '最低评级', group: '媒体库分类' },
  { key: 'libRecentPlayed', label: '最近播放', group: '媒体库分类' },
  { key: 'libRecentAdded', label: '最近添加', group: '媒体库分类' },
  { key: 'libLongTracks', label: '长音轨', group: '媒体库分类' },
] as const

export const SYSTEM_ICON_SLOT_SET = new Set<string>(SYSTEM_ICON_SLOTS.map((slot) => slot.key))

const MAX_RAW_SVG_LENGTH = 64 * 1024
const MAX_BODY_LENGTH = 16 * 1024

const ALLOWED_TAGS = new Set([
  'path',
  'circle',
  'ellipse',
  'rect',
  'line',
  'polyline',
  'polygon',
  'g',
])

const ALLOWED_ATTRS = new Set([
  'd',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'x',
  'y',
  'x1',
  'y1',
  'x2',
  'y2',
  'width',
  'height',
  'points',
  'fill',
  'stroke',
  'stroke-width',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-miterlimit',
  'stroke-dasharray',
  'stroke-dashoffset',
  'fill-rule',
  'clip-rule',
  'opacity',
  'fill-opacity',
  'stroke-opacity',
  'transform',
])

const BLOCKED_CONTAINERS = /<(script|style|foreignobject|iframe|object|embed|image|use|title|desc|metadata|defs|filter|mask|clippath|lineargradient|radialgradient|pattern|animate[\w-]*)[\s>][\s\S]*?<\/\1>/gi
const BLOCKED_SELF_CLOSING = /<(script|style|foreignobject|iframe|object|embed|image|use|animate[\w-]*)[^>]*\/?>/gi
const SAFE_COLOR_VALUE = /^(#[0-9a-f]{3,8}|[a-z]{3,20}|rgba?\(\s*[0-9.,%\s/]+\)|hsla?\(\s*[0-9.,%\s/]+\))$/i
const HEX_COLOR_VALUE = /^#[0-9a-f]{6}([0-9a-f]{2})?$/i

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

function parseViewBoxParts(raw?: string): [number, number, number, number] {
  if (!raw) return [0, 0, 24, 24]
  const parts = raw.trim().split(/[\s,]+/).map(Number)
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n)) || parts[2] <= 0 || parts[3] <= 0) {
    return [0, 0, 24, 24]
  }
  return [
    Number(parts[0].toFixed(3)),
    Number(parts[1].toFixed(3)),
    Number(parts[2].toFixed(3)),
    Number(parts[3].toFixed(3)),
  ]
}

function sanitizeViewBox(raw?: string): string {
  return parseViewBoxParts(raw).join(' ')
}

function normalizeColorAttr(value: string, preserveColors: boolean): string {
  const trimmed = value.trim()
  const lower = trimmed.toLowerCase()
  if (!trimmed || lower === 'none' || lower === 'transparent' || lower === 'currentcolor' || lower === 'inherit') {
    return lower === 'currentcolor' ? 'currentColor' : lower || 'none'
  }
  if (lower.startsWith('url(') || lower.includes('expression(') || lower.includes('javascript:')) {
    return 'currentColor'
  }
  if (preserveColors && SAFE_COLOR_VALUE.test(trimmed)) {
    return trimmed
  }
  return 'currentColor'
}

function sanitizeAttributeValue(name: string, value: string, preserveColors: boolean): string | null {
  const cleaned = value.trim()
  if (!cleaned) return null
  const lower = cleaned.toLowerCase()
  if (lower.includes('javascript:') || lower.includes('data:') || lower.includes('url(') || lower.includes('expression(')) {
    return null
  }
  if (name === 'fill' || name === 'stroke') {
    return normalizeColorAttr(cleaned, preserveColors)
  }
  if (name === 'transform') {
    if (!/^[a-zA-Z0-9\s,().+-]+$/.test(cleaned)) return null
  }
  return cleaned.replace(/"/g, '&quot;').replace(/</g, '').replace(/>/g, '')
}

function sanitizeTag(rawTag: string, preserveColors: boolean): string {
  const closing = /^<\s*\/\s*([a-zA-Z0-9:-]+)\s*>$/.exec(rawTag)
  if (closing) {
    const tag = closing[1].toLowerCase()
    return ALLOWED_TAGS.has(tag) ? `</${tag}>` : ''
  }
  const open = /^<\s*([a-zA-Z0-9:-]+)([\s\S]*?)(\/?)>$/.exec(rawTag)
  if (!open) return ''
  const tag = open[1].toLowerCase()
  if (!ALLOWED_TAGS.has(tag)) return ''
  const attrSource = open[2]
  const selfClosing = open[3] === '/'

  const attrs: string[] = []
  const attrPattern = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g
  let match: RegExpExecArray | null
  while ((match = attrPattern.exec(attrSource)) !== null) {
    const attrName = match[1].toLowerCase()
    if (!ALLOWED_ATTRS.has(attrName)) continue
    const rawVal = match[2] ?? match[3] ?? ''
    const safeVal = sanitizeAttributeValue(attrName, rawVal, preserveColors)
    if (safeVal !== null) {
      attrs.push(`${attrName}="${safeVal}"`)
    }
  }
  const attrText = attrs.length ? ' ' + attrs.join(' ') : ''
  return `<${tag}${attrText}${selfClosing ? '/>' : '>'}`
}

export function sanitizeCustomSvg(
  raw: string,
  options?: { preserveColors?: boolean },
): CustomSvgIconData | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > MAX_RAW_SVG_LENGTH) return null
  const preserveColors = options?.preserveColors === true

  const withoutProlog = trimmed
    .replace(/<\?[\s\S]*?\?>/g, '')
    .replace(/<!DOCTYPE[\s\S]*?>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '')

  let viewBox = '0 0 24 24'
  let inner = withoutProlog
  let rootStroke: string | null = null
  let rootStrokeWidth: string | null = null
  let rootFill: string | null = null
  const svgMatch = /<svg\b([^>]*)>([\s\S]*?)<\/svg>/i.exec(withoutProlog)
  if (svgMatch) {
    const svgAttrs = svgMatch[1]
    inner = svgMatch[2]
    const vbMatch = /\bviewBox\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(svgAttrs)
    if (vbMatch) {
      viewBox = sanitizeViewBox(vbMatch[1] ?? vbMatch[2])
    } else {
      const wMatch = /\bwidth\s*=\s*(?:"([0-9.]+)(?:px)?"|'([0-9.]+)(?:px)?')/i.exec(svgAttrs)
      const hMatch = /\bheight\s*=\s*(?:"([0-9.]+)(?:px)?"|'([0-9.]+)(?:px)?')/i.exec(svgAttrs)
      const w = Number(wMatch?.[1] ?? wMatch?.[2])
      const h = Number(hMatch?.[1] ?? hMatch?.[2])
      if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
        viewBox = sanitizeViewBox(`0 0 ${w} ${h}`)
      }
    }
    const strokeMatch = /\bstroke\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(svgAttrs)
    if (strokeMatch) rootStroke = sanitizeAttributeValue('stroke', strokeMatch[1] ?? strokeMatch[2] ?? '', preserveColors)
    const swMatch = /\bstroke-width\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(svgAttrs)
    if (swMatch) rootStrokeWidth = sanitizeAttributeValue('stroke-width', swMatch[1] ?? swMatch[2] ?? '', preserveColors)
    const fillMatch = /\bfill\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(svgAttrs)
    if (fillMatch) rootFill = sanitizeAttributeValue('fill', fillMatch[1] ?? fillMatch[2] ?? '', preserveColors)
  }

  const stripped = inner
    .replace(BLOCKED_CONTAINERS, '')
    .replace(BLOCKED_SELF_CLOSING, '')

  const tags: string[] = []
  const tagPattern = /<[^>]+>/g
  let match: RegExpExecArray | null
  while ((match = tagPattern.exec(stripped)) !== null) {
    const safe = sanitizeTag(match[0], preserveColors)
    if (safe) tags.push(safe)
  }

  let body = tags.join('').trim()
  if (!body || body.length > MAX_BODY_LENGTH) return null

  const rootWrapperAttrs: string[] = []
  if (rootFill) rootWrapperAttrs.push(`fill="${rootFill}"`)
  if (rootStroke) rootWrapperAttrs.push(`stroke="${rootStroke}"`)
  if (rootStrokeWidth) rootWrapperAttrs.push(`stroke-width="${rootStrokeWidth}"`)
  if (rootWrapperAttrs.length > 0) {
    body = `<g ${rootWrapperAttrs.join(' ')}>${body}</g>`
  }
  return { viewBox, body }
}

export function sanitizeCustomIconData(value: unknown): CustomSvgIconData | null {
  if (typeof value === 'string') return sanitizeCustomSvg(value, { preserveColors: true })
  if (!value || typeof value !== 'object') return null
  const candidate = value as Record<string, unknown>
  if (typeof candidate.body !== 'string') return null
  const vb = typeof candidate.viewBox === 'string' ? sanitizeViewBox(candidate.viewBox) : '0 0 24 24'
  const base = sanitizeCustomSvg(`<svg viewBox="${vb}">${candidate.body}</svg>`, { preserveColors: true })
  if (!base) return null

  const result: CustomSvgIconData = { viewBox: base.viewBox, body: base.body }
  if (typeof candidate.scale === 'number' && Number.isFinite(candidate.scale)) {
    const scale = Number(clamp(candidate.scale, 0.5, 1.4).toFixed(2))
    if (scale !== 1) result.scale = scale
  }
  if (typeof candidate.offsetX === 'number' && Number.isFinite(candidate.offsetX)) {
    const ox = Math.round(clamp(candidate.offsetX, -25, 25))
    if (ox !== 0) result.offsetX = ox
  }
  if (typeof candidate.offsetY === 'number' && Number.isFinite(candidate.offsetY)) {
    const oy = Math.round(clamp(candidate.offsetY, -25, 25))
    if (oy !== 0) result.offsetY = oy
  }
  if (typeof candidate.rotate === 'number' && Number.isFinite(candidate.rotate)) {
    const rot = Math.round(clamp(candidate.rotate, -180, 180))
    if (rot !== 0) result.rotate = rot
  }
  if (candidate.flipX === true) result.flipX = true
  if (candidate.flipY === true) result.flipY = true
  if (candidate.colorMode === 'currentColor' || candidate.colorMode === 'original' || candidate.colorMode === 'custom') {
    if (candidate.colorMode !== 'currentColor') result.colorMode = candidate.colorMode
  }
  if (typeof candidate.customColor === 'string' && HEX_COLOR_VALUE.test(candidate.customColor.trim())) {
    result.customColor = candidate.customColor.trim()
  }
  if (typeof candidate.strokeWidthScale === 'number' && Number.isFinite(candidate.strokeWidthScale)) {
    const sws = Number(clamp(candidate.strokeWidthScale, 0.5, 2).toFixed(2))
    if (sws !== 1) result.strokeWidthScale = sws
  }
  if (candidate.strokeCap === 'inherit' || candidate.strokeCap === 'round' || candidate.strokeCap === 'square') {
    if (candidate.strokeCap !== 'inherit') result.strokeCap = candidate.strokeCap
  }
  if (typeof candidate.opacity === 'number' && Number.isFinite(candidate.opacity)) {
    const opacity = Number(clamp(candidate.opacity, 0.3, 1).toFixed(2))
    if (opacity !== 1) result.opacity = opacity
  }
  return result
}

export function parseCustomIconPackJson(text: string): {
  slots: Record<string, CustomSvgIconData>
  importedCount: number
  skippedCount: number
} {
  const parsed: unknown = JSON.parse(text)
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('图标包 JSON 必须是对象格式')
  }
  const root = parsed as Record<string, unknown>
  const rawSlots = (root.slots && typeof root.slots === 'object' && !Array.isArray(root.slots))
    ? (root.slots as Record<string, unknown>)
    : root

  const slots: Record<string, CustomSvgIconData> = {}
  let importedCount = 0
  let skippedCount = 0
  for (const [key, value] of Object.entries(rawSlots)) {
    if (!SYSTEM_ICON_SLOT_SET.has(key)) continue
    if (value === null || value === '') continue
    const clean = sanitizeCustomIconData(value)
    if (clean) {
      slots[key] = clean
      importedCount += 1
    } else {
      skippedCount += 1
    }
  }
  return { slots, importedCount, skippedCount }
}

export function createCustomIconPackTemplate(
  currentSlots: Record<string, CustomSvgIconData>,
  packName = 'SpMusic Custom Icons',
): string {
  const slots: Record<string, string | CustomSvgIconData> = {}
  for (const meta of SYSTEM_ICON_SLOTS) {
    const existing = currentSlots[meta.key]
    if (!existing) {
      slots[meta.key] = ''
    } else if (hasVisualAdjustments(existing)) {
      slots[meta.key] = existing
    } else {
      slots[meta.key] = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${existing.viewBox}">${existing.body}</svg>`
    }
  }
  return JSON.stringify(
    {
      schemaVersion: 1,
      name: packName,
      note: '在对应槽位填入完整 <svg> 字符串或带变换参数的对象（留空表示保留内置图标），导入时会自动清洗脚本。',
      slots,
    },
    null,
    2,
  )
}

function hasVisualAdjustments(data: CustomSvgIconData): boolean {
  return Boolean(
    (data.scale !== undefined && data.scale !== 1)
    || (data.offsetX !== undefined && data.offsetX !== 0)
    || (data.offsetY !== undefined && data.offsetY !== 0)
    || (data.rotate !== undefined && data.rotate !== 0)
    || data.flipX
    || data.flipY
    || (data.colorMode !== undefined && data.colorMode !== 'currentColor')
    || data.customColor
    || (data.strokeWidthScale !== undefined && data.strokeWidthScale !== 1)
    || (data.strokeCap !== undefined && data.strokeCap !== 'inherit')
    || (data.opacity !== undefined && data.opacity !== 1),
  )
}

export function strokeScaleForWeight(weight: IconStrokeWeight): number {
  return weight === 'thin' ? 0.78 : weight === 'bold' ? 1.28 : 1
}

export function buildSvgViewBoxTransform(data: CustomSvgIconData): string {
  const scale = data.scale ?? 1
  const offsetX = data.offsetX ?? 0
  const offsetY = data.offsetY ?? 0
  const rotate = data.rotate ?? 0
  const flipX = Boolean(data.flipX)
  const flipY = Boolean(data.flipY)
  if (scale === 1 && offsetX === 0 && offsetY === 0 && rotate === 0 && !flipX && !flipY) {
    return ''
  }
  const [minX, minY, vw, vh] = parseViewBoxParts(data.viewBox)
  const cx = Number((minX + vw / 2).toFixed(3))
  const cy = Number((minY + vh / 2).toFixed(3))
  const tx = Number((cx + (offsetX / 100) * vw).toFixed(3))
  const ty = Number((cy + (offsetY / 100) * vh).toFixed(3))
  const sx = Number((scale * (flipX ? -1 : 1)).toFixed(3))
  const sy = Number((scale * (flipY ? -1 : 1)).toFixed(3))
  const ops = [`translate(${tx} ${ty})`]
  if (rotate !== 0) ops.push(`rotate(${rotate})`)
  if (sx !== 1 || sy !== 1) ops.push(`scale(${sx} ${sy})`)
  ops.push(`translate(${-cx} ${-cy})`)
  return ops.join(' ')
}

function applyRenderTransformsToBody(
  data: CustomSvgIconData,
  globalStrokeWeight: IconStrokeWeight,
): string {
  let body = data.body
  const colorMode: CustomSvgColorMode = data.colorMode ?? 'currentColor'
  if (colorMode !== 'original') {
    body = body.replace(/\b(fill|stroke)="([^"]*)"/g, (_full, attr, val) => {
      const normalized = normalizeColorAttr(val, false)
      return `${attr}="${normalized}"`
    })
  }
  const effectiveStrokeScale = Number((strokeScaleForWeight(globalStrokeWeight) * (data.strokeWidthScale ?? 1)).toFixed(3))
  if (effectiveStrokeScale !== 1) {
    body = body.replace(/stroke-width="([0-9.]+)"/g, (_full, raw) => {
      const num = Number(raw)
      if (!Number.isFinite(num) || num <= 0) return `stroke-width="${raw}"`
      return `stroke-width="${Number((num * effectiveStrokeScale).toFixed(2))}"`
    })
  }
  const strokeCap: CustomSvgStrokeCap = data.strokeCap ?? 'inherit'
  if (strokeCap !== 'inherit') {
    const lineJoin = strokeCap === 'round' ? 'round' : 'miter'
    body = body
      .replace(/\bstroke-linecap="[^"]*"/g, `stroke-linecap="${strokeCap}"`)
      .replace(/\bstroke-linejoin="[^"]*"/g, `stroke-linejoin="${lineJoin}"`)
    body = `<g stroke-linecap="${strokeCap}" stroke-linejoin="${lineJoin}">${body}</g>`
  }
  const transform = buildSvgViewBoxTransform(data)
  if (transform) {
    body = `<g transform="${transform}">${body}</g>`
  }
  return body
}

export function CustomSvgGlyph({
  data,
  strokeWeight = 'regular',
  style,
  ...props
}: SVGProps<SVGSVGElement> & {
  data: CustomSvgIconData
  strokeWeight?: IconStrokeWeight
}) {
  const renderedBody = applyRenderTransformsToBody(data, strokeWeight)
  const hasExplicitStroke = /\bstroke="/.test(renderedBody)
  const hasExplicitFill = /\bfill="/.test(renderedBody)
  const forcedColor = data.colorMode === 'custom' && data.customColor && HEX_COLOR_VALUE.test(data.customColor)
    ? data.customColor
    : undefined
  const opacity = data.opacity !== undefined && data.opacity < 1 ? data.opacity : undefined

  return createElement('svg', {
    width: 24,
    height: 24,
    viewBox: data.viewBox,
    fill: hasExplicitFill ? 'none' : hasExplicitStroke ? 'none' : 'currentColor',
    focusable: false,
    'aria-hidden': true,
    xmlns: 'http://www.w3.org/2000/svg',
    ...props,
    style: {
      display: 'block',
      ...(forcedColor ? { color: forcedColor } : null),
      ...(opacity !== undefined ? { opacity } : null),
      ...style,
    },
    dangerouslySetInnerHTML: { __html: renderedBody },
  })
}

export function createCustomSvgComponent(
  data: CustomSvgIconData,
  strokeWeight: IconStrokeWeight = 'regular',
): SystemIcon {
  return function CustomSvgIcon(props: SVGProps<SVGSVGElement>) {
    return createElement(CustomSvgGlyph, { ...props, data, strokeWeight })
  }
}

export function applyIconCustomizations(
  base: SystemIconProvider,
  customSlots: Record<string, CustomSvgIconData>,
  strokeWeight: IconStrokeWeight,
): SystemIconProvider {
  const hasCustom = Object.keys(customSlots).length > 0
  if (!hasCustom && strokeWeight === 'regular') return base

  const strokeScale = strokeScaleForWeight(strokeWeight)
  const entries = Object.entries(base) as Array<[SystemIconSlot, SystemIcon]>
  const next = {} as Record<SystemIconSlot, SystemIcon>

  for (const [slot, BaseIcon] of entries) {
    const custom = customSlots[slot]
    if (custom) {
      next[slot] = createCustomSvgComponent(custom, strokeWeight)
    } else if (strokeWeight !== 'regular') {
      next[slot] = function WeightedIcon(props: SVGProps<SVGSVGElement>) {
        const baseStroke = typeof props.strokeWidth === 'number' ? props.strokeWidth : undefined
        return createElement(BaseIcon, {
          ...props,
          strokeWidth: baseStroke ? Number((baseStroke * strokeScale).toFixed(2)) : undefined,
        })
      }
    } else {
      next[slot] = BaseIcon
    }
  }
  return next as SystemIconProvider
}
