export type LocaleCode = string

export type LanguagePreference = 'system' | LocaleCode

export type LocalePatternRule = {
  pattern: RegExp
  replace: (...args: string[]) => string
}

export interface LocalePack {
  readonly code: LocaleCode
  /** Always rendered in its own script (e.g. "简体中文", "English", "日本語"). */
  readonly nativeName: string
  /** Source-language display name translated into the active UI locale (e.g. "英语"). */
  readonly displayName: string
  /** BCP-47 prefixes matched in priority order against navigator.languages. */
  readonly matchPrefixes: readonly string[]
  readonly exact?: Readonly<Record<string, string>>
  readonly patterns?: readonly LocalePatternRule[]
}
