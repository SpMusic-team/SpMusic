import { useCallback, useSyncExternalStore } from 'react'
import {
  readLanguagePreference,
  resolveActiveLocale,
  saveLanguagePreference,
  subscribeLocale,
} from './localeStorage.ts'
import { translateText } from './translate.ts'
import type { LanguagePreference, LocaleCode } from './types.ts'

export function useLanguagePreference(): [LanguagePreference, (next: LanguagePreference) => void] {
  const preference = useSyncExternalStore(
    subscribeLocale,
    readLanguagePreference,
    readLanguagePreference,
  )
  const setPreference = useCallback((next: LanguagePreference) => {
    saveLanguagePreference(next)
  }, [])
  return [preference, setPreference]
}

export function useLocale(): LocaleCode {
  const preference = useSyncExternalStore(
    subscribeLocale,
    readLanguagePreference,
    readLanguagePreference,
  )
  return resolveActiveLocale(preference)
}

export function useT(): (text: string) => string {
  const locale = useLocale()
  return useCallback((text: string) => translateText(text, locale), [locale])
}
