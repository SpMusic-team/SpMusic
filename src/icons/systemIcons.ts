import { defaultSystemIcons } from '@/icons/providers/defaultIcons'
import type { IconProviderId } from '@/icons/iconProviderIds'
import type { SystemIconProvider } from '@/icons/types'

export type { IconProviderId } from '@/icons/iconProviderIds'
export type { SystemIcon, SystemIconProvider } from '@/icons/types'

export type IconPackMeta = {
  id: 'default' | 'fluent' | 'ios' | 'minimal' | 'rounded' | 'sharp'
  name: string
  description: string
}

export const BUILTIN_ICON_PACKS: readonly IconPackMeta[] = [
  { id: 'default', name: 'SpMusic', description: '默认经典风格，兼顾清晰度与播放层次' },
  { id: 'fluent', name: 'Fluent', description: '微软 Fluent 圆润线性图标，温和现代' },
  { id: 'ios', name: 'iOS', description: '苹果圆角实心与细线组合，轻盈精致' },
  { id: 'minimal', name: '极简细线', description: 'Lucide 统一细描边，通透克制' },
  { id: 'rounded', name: '柔和实心', description: '高辨识度圆润填充图标，厚实饱满' },
  { id: 'sharp', name: '锐利几何', description: '直角切边与硬朗线条，极客工业感' },
] as const

const iconProviderLoaders: Record<IconProviderId, () => Promise<SystemIconProvider>> = {
  default: async () => defaultSystemIcons,
  windows: async () => defaultSystemIcons,
  ios: () => import('@/icons/providers/iosIcons').then((module) => module.iosSystemIcons),
  fluent: () => import('@/icons/providers/fluentIcons').then((module) => module.fluentSystemIcons),
  minimal: () => import('@/icons/providers/minimalIcons').then((module) => module.minimalSystemIcons),
  rounded: () => import('@/icons/providers/roundedIcons').then((module) => module.roundedSystemIcons),
  sharp: () => import('@/icons/providers/sharpIcons').then((module) => module.sharpSystemIcons),
  fallback: () => import('@/icons/providers/fluentIcons').then((module) => module.fluentSystemIcons),
}

const providerCache = new Map<IconProviderId, Promise<SystemIconProvider>>([
  ['default', Promise.resolve(defaultSystemIcons)],
  ['windows', Promise.resolve(defaultSystemIcons)],
])

export function loadIconProvider(id: IconProviderId) {
  const cached = providerCache.get(id)
  if (cached) return cached

  const request = iconProviderLoaders[id]().catch((error: unknown) => {
    providerCache.delete(id)
    throw error
  })
  providerCache.set(id, request)
  return request
}

export const systemIcons = defaultSystemIcons
