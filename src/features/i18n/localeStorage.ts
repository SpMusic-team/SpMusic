import { isSupportedLocale, resolveSystemLocale } from './registry.ts'
import type { LanguagePreference, LocaleCode } from './types.ts'

export const LANGUAGE_STORAGE_KEY = 'spmusic.app.language.v1'

const listeners = new Set<() => void>()
let cachedPreference: LanguagePreference | null = null

export function normalizeLanguagePreference(raw: unknown): LanguagePreference {
  if (raw === 'system') return 'system'
  if (typeof raw === 'string' && isSupportedLocale(raw)) return raw
  return 'system'
}

export function readLanguagePreference(): LanguagePreference {
  if (cachedPreference !== null) return cachedPreference
  try {
    const raw = typeof localStorage !== 'undefined'
      ? localStorage.getItem(LANGUAGE_STORAGE_KEY)
      : null
    cachedPreference = normalizeLanguagePreference(raw)
    return cachedPreference
  } catch {
    cachedPreference = 'system'
    return cachedPreference
  }
}

export function resolveActiveLocale(preference: LanguagePreference = readLanguagePreference()): LocaleCode {
  if (preference === 'system') return resolveSystemLocale()
  return isSupportedLocale(preference) ? preference : resolveSystemLocale()
}

export function saveLanguagePreference(next: LanguagePreference): LanguagePreference {
  const normalized = normalizeLanguagePreference(next)
  cachedPreference = normalized
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(LANGUAGE_STORAGE_KEY, normalized)
    }
  } catch {
    // Ignore storage write errors in restricted environments.
  }
  notifyListeners()
  return normalized
}

function notifyListeners() {
  for (const listener of listeners) listener()
}

let storageListening = false

function ensureStorageListener() {
  if (storageListening || typeof window === 'undefined') return
  storageListening = true
  window.addEventListener('storage', event => {
    if (event.key !== LANGUAGE_STORAGE_KEY) return
    cachedPreference = normalizeLanguagePreference(event.newValue)
    notifyListeners()
  })
}

export function subscribeLocale(listener: () => void): () => void {
  ensureStorageListener()
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function resetLocaleCacheForTests() {
  cachedPreference = null
}
