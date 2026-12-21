export const SEARCH_QUERY_STORAGE_KEY = 'spmusic.search.query.v1'

function normalizeSearchQuery(value: string): string {
  return value.trim().length > 0 ? value : ''
}

export function readSearchQuery(): string {
  if (typeof window === 'undefined') return ''
  try {
    const stored = window.localStorage.getItem(SEARCH_QUERY_STORAGE_KEY)
    if (stored === null) return ''
    const parsed: unknown = JSON.parse(stored)
    return typeof parsed === 'string' ? normalizeSearchQuery(parsed) : ''
  } catch {
    return ''
  }
}

export function persistSearchQuery(query: string): void {
  if (typeof window === 'undefined' || typeof query !== 'string') return
  try {
    window.localStorage.setItem(SEARCH_QUERY_STORAGE_KEY, JSON.stringify(normalizeSearchQuery(query)))
  } catch {
    // A blocked or full store must not prevent updating in-memory search input.
  }
}
