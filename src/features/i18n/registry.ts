import type { LocaleCode, LocalePack } from './types.ts'
import { enLocalePack } from './locales/en.ts'

export const SOURCE_LOCALE: LocaleCode = 'zh-CN'

const zhCnLocalePack: LocalePack = {
  code: SOURCE_LOCALE,
  nativeName: '简体中文',
  displayName: '简体中文',
  matchPrefixes: ['zh-cn', 'zh-sg', 'zh-hans', 'zh'],
}

/**
 * Add new languages by creating a LocalePack in `./locales/` and appending it here.
 * Language selector UI, system-language detection, settings search, and DOM/React
 * translation automatically pick up every registered locale.
 */
export const LOCALE_PACKS: readonly LocalePack[] = [
  zhCnLocalePack,
  enLocalePack,
]

const packMap = new Map<LocaleCode, LocalePack>(
  LOCALE_PACKS.map(pack => [pack.code, pack]),
)

export function listAvailableLocales(): readonly LocalePack[] {
  return LOCALE_PACKS
}

export function getLocalePack(code: LocaleCode): LocalePack | undefined {
  return packMap.get(code)
}

export function isSupportedLocale(code: string): boolean {
  return packMap.has(code)
}

export function resolveSystemLocale(languages?: readonly string[]): LocaleCode {
  const candidates = languages
    ?? (typeof navigator !== 'undefined'
      ? (navigator.languages?.length ? navigator.languages : navigator.language ? [navigator.language] : [])
      : [])

  for (const raw of candidates) {
    const normalized = raw.trim().toLowerCase().replace(/_/g, '-')
    if (!normalized) continue
    // Exact or longer prefix match wins first (e.g. zh-tw before zh)
    let best: { code: LocaleCode; len: number } | null = null
    for (const pack of LOCALE_PACKS) {
      for (const prefix of pack.matchPrefixes) {
        const p = prefix.toLowerCase()
        if (normalized === p || normalized.startsWith(`${p}-`)) {
          if (!best || p.length > best.len) {
            best = { code: pack.code, len: p.length }
          }
        }
      }
    }
    if (best) return best.code
  }

  return SOURCE_LOCALE
}
