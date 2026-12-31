import assert from 'node:assert/strict'
import test from 'node:test'
import {
  LANGUAGE_STORAGE_KEY,
  normalizeLanguagePreference,
  readLanguagePreference,
  resetLocaleCacheForTests,
  resolveActiveLocale,
  saveLanguagePreference,
} from './localeStorage.ts'
import { listAvailableLocales, resolveSystemLocale, SOURCE_LOCALE } from './registry.ts'
import { collectSearchTranslations, translateText } from './translate.ts'

test('registry resolves system locales with prefix priority and safe fallback', () => {
  assert.ok(listAvailableLocales().length >= 2)
  assert.equal(resolveSystemLocale(['en-US', 'zh-CN']), 'en')
  assert.equal(resolveSystemLocale(['en-GB']), 'en')
  assert.equal(resolveSystemLocale(['zh-CN']), 'zh-CN')
  assert.equal(resolveSystemLocale(['fr-FR']), SOURCE_LOCALE)
})

test('translateText maps core UI strings, patterns, and composite trails while leaving user titles untouched', () => {
  assert.equal(translateText('通用', 'en'), 'General')
  assert.equal(translateText('开机自启动', 'en'), 'Launch at Login')
  assert.equal(translateText('清理缓存', 'en'), 'Clear Cache')
  assert.equal(translateText('  设置  ', 'en'), '  Settings  ')
  assert.equal(translateText('通用 / 启动与恢复', 'en'), 'General / Startup & Resume')
  assert.equal(translateText('发现新版本 v0.1.0-preview.2', 'en'), 'Update available: v0.1.0-preview.2')
  assert.equal(translateText('已清理 14.3 MB 缓存', 'en'), 'Cleared 14.3 MB of cache')
  assert.equal(translateText('数据 387 B', 'en'), 'Data 387 B')
  assert.equal(translateText('3 首', 'en'), '3 tracks')
  assert.equal(translateText('1 首', 'en'), '1 track')

  // User song names / artists must never be altered.
  assert.equal(translateText('陈绮贞 - Groupies吉他手', 'en'), '陈绮贞 - Groupies吉他手')
  assert.equal(translateText('杀死那个石家庄人', 'en'), '杀死那个石家庄人')

  // Source locale passes through directly.
  assert.equal(translateText('通用', 'zh-CN'), '通用')
})

test('collectSearchTranslations indexes translated setting names across locales', () => {
  const indexed = collectSearchTranslations('开机自启动')
  assert.match(indexed, /Launch at Login/i)
})

test('language preference normalizes and persists safely', () => {
  const store = new Map<string, string>()
  const prev = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v) },
    },
  })
  try {
    resetLocaleCacheForTests()
    assert.equal(readLanguagePreference(), 'system')
    assert.equal(normalizeLanguagePreference('unknown-xx'), 'system')
    saveLanguagePreference('en')
    assert.equal(store.get(LANGUAGE_STORAGE_KEY), 'en')
    assert.equal(readLanguagePreference(), 'en')
    assert.equal(resolveActiveLocale(), 'en')
  } finally {
    resetLocaleCacheForTests()
    if (prev) Object.defineProperty(globalThis, 'localStorage', prev)
    else delete (globalThis as Record<string, unknown>).localStorage
  }
})
