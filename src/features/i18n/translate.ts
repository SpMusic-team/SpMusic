import { getLocalePack, LOCALE_PACKS, SOURCE_LOCALE } from './registry.ts'
import type { LocaleCode, LocalePack } from './types.ts'

const COMPOSITE_SEPARATORS = [' › ', ' · ', ' / '] as const

function translateCore(trimmed: string, pack: LocalePack): string | null {
  const exact = pack.exact?.[trimmed]
  if (exact !== undefined) return exact

  if (pack.patterns) {
    for (const rule of pack.patterns) {
      if (rule.pattern.test(trimmed)) {
        return trimmed.replace(rule.pattern, rule.replace)
      }
    }
  }

  for (const sep of COMPOSITE_SEPARATORS) {
    if (!trimmed.includes(sep)) continue
    const parts = trimmed.split(sep)
    let anyTranslated = false
    const mapped = parts.map(part => {
      const partTrimmed = part.trim()
      const hit = translateCore(partTrimmed, pack)
      if (hit !== null && hit !== partTrimmed) {
        anyTranslated = true
        return hit
      }
      return part
    })
    if (anyTranslated) return mapped.join(sep)
  }

  return null
}

export function translateText(raw: string, locale: LocaleCode): string {
  if (!raw || locale === SOURCE_LOCALE) return raw
  const pack = getLocalePack(locale)
  if (!pack) return raw

  const trimmed = raw.trim()
  if (!trimmed) return raw

  const translated = translateCore(trimmed, pack)
  if (translated === null) return raw

  if (trimmed === raw) return translated
  const leading = raw.slice(0, raw.indexOf(trimmed))
  const trailing = raw.slice(raw.indexOf(trimmed) + trimmed.length)
  return `${leading}${translated}${trailing}`
}

/**
 * Collects translated variants across all registered locales so settings search
 * matches queries in any supported language.
 */
export function collectSearchTranslations(text: string | undefined): string {
  if (!text) return ''
  const variants: string[] = []
  for (const pack of LOCALE_PACKS) {
    if (pack.code === SOURCE_LOCALE) continue
    const translated = translateText(text, pack.code)
    if (translated && translated !== text) variants.push(translated)
  }
  return variants.join(' ')
}
