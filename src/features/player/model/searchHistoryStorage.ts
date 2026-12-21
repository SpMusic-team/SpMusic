export const SEARCH_HISTORY_STORAGE_KEY = 'spmusic.search.history.v1'
export const MAX_SEARCH_HISTORY_ITEMS = 50

function normalizeSearchHistory(entries: readonly unknown[]): string[] {
  const seen = new Set<string>()
  const normalized: string[] = []
  for (const entry of entries) {
    if (typeof entry !== 'string') continue
    const trimmed = entry.trim()
    if (!trimmed) continue
    const identity = trimmed.toLocaleLowerCase()
    if (seen.has(identity)) continue
    seen.add(identity)
    normalized.push(trimmed)
    if (normalized.length >= MAX_SEARCH_HISTORY_ITEMS) break
  }
  return normalized
}

export function readSearchHistory(): string[] {
  if (typeof window === 'undefined') return []
  try {
    const stored = window.localStorage.getItem(SEARCH_HISTORY_STORAGE_KEY)
    if (stored === null) return []
    const parsed: unknown = JSON.parse(stored)
    if (!Array.isArray(parsed)) return []
    return normalizeSearchHistory(parsed)
  } catch {
    return []
  }
}

export function persistSearchHistory(entries: readonly string[]): void {
  if (typeof window === 'undefined') return
  if (!Array.isArray(entries)) return
  try {
    window.localStorage.setItem(SEARCH_HISTORY_STORAGE_KEY, JSON.stringify(normalizeSearchHistory(entries)))
  } catch {
    // A blocked or full store must not prevent updating in-memory history.
  }
}

export function recordSearchHistoryEntry(entries: readonly string[], rawQuery: string): string[] {
  const trimmed = rawQuery.trim()
  if (!trimmed) return normalizeSearchHistory(entries)
  return normalizeSearchHistory([trimmed, ...entries])
}

export function removeSearchHistoryEntry(entries: readonly string[], target: string): string[] {
  return normalizeSearchHistory(entries).filter(item => item !== target)
}
