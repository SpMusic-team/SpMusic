import { normalizeAudioSourcePath } from './playlistTrackSummary'
import { bindReference, persistWithIdentity, referenceKey } from './songIdentity.ts'
export const MOST_PLAYED_STORAGE_KEY = 'spmusic.most-played.v1'
export const MOST_PLAYED_OPTIONS_STORAGE_KEY = 'spmusic.most-played.options.v1'
export type MostPlayedEntry = { sourcePath: string; songId?: string; playCount: number; lastPlayedAt: number }
export type MostPlayedOptions = { limit: number; from: number; direction: 'asc' | 'desc' }
export const DEFAULT_MOST_PLAYED_OPTIONS: MostPlayedOptions = { limit: 200, from: 0, direction: 'desc' }
export function isMostPlayedOptions(value: unknown): value is MostPlayedOptions {
  if (!value || typeof value !== 'object') return false
  const item = value as MostPlayedOptions
  // Keep datetime-local within four-digit years, including local timezone conversion.
  return Number.isSafeInteger(item.limit) && item.limit >= 2 && Number.isFinite(item.from) && item.from >= 0 && item.from <= 253_402_214_399_999 && (item.direction === 'asc' || item.direction === 'desc')
}
export function readMostPlayed(): MostPlayedEntry[] {
  try {
    const value = JSON.parse(localStorage.getItem(MOST_PLAYED_STORAGE_KEY) ?? 'null')
    if (value?.version !== 1 || !Array.isArray(value.entries)) return []
    const entries = new Map<string, MostPlayedEntry>()
    for (const item of value.entries) {
      if (!item || typeof item.sourcePath !== 'string' || !item.sourcePath.trim() || !Number.isSafeInteger(item.playCount) || item.playCount <= 0 || !Number.isFinite(item.lastPlayedAt) || item.lastPlayedAt <= 0) continue
      const sourcePath = normalizeAudioSourcePath(item.sourcePath), previous = entries.get(sourcePath)
      if (!previous || item.lastPlayedAt > previous.lastPlayedAt || item.lastPlayedAt === previous.lastPlayedAt && item.playCount > previous.playCount) entries.set(sourcePath, { sourcePath, playCount: item.playCount, lastPlayedAt: item.lastPlayedAt })
    }
    return [...entries.values()].map(bindReference)
  } catch { return [] }
}
export function writeMostPlayed(entries: readonly MostPlayedEntry[]): void {
  persistWithIdentity(localStorage, MOST_PLAYED_STORAGE_KEY, { version: 1, entries },
    value => ({ ...value, entries: entries.map(bindReference) }))
}
export function recordMostPlayed(entries: readonly MostPlayedEntry[], path: string, lastPlayedAt: number): MostPlayedEntry[] {
  const sourcePath = normalizeAudioSourcePath(path), previous = entries.find(item => item.sourcePath === sourcePath)
  return [...entries.filter(item => item.sourcePath !== sourcePath), { sourcePath, playCount: Math.min(Number.MAX_SAFE_INTEGER, (previous?.playCount ?? 0) + 1), lastPlayedAt }]
}
export function readMostPlayedOptions(): MostPlayedOptions {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(MOST_PLAYED_OPTIONS_STORAGE_KEY) ?? 'null')
    if (isMostPlayedOptions(value)) return value
  } catch { /* Fall back when storage is unavailable. */ }
  return { ...DEFAULT_MOST_PLAYED_OPTIONS }
}
export function writeMostPlayedOptions(options: MostPlayedOptions): void {
  try { if (isMostPlayedOptions(options)) localStorage.setItem(MOST_PLAYED_OPTIONS_STORAGE_KEY, JSON.stringify(options)) } catch { /* Retain session options. */ }
}
export function mostPlayedSongs<T extends { sourcePath: string; track: { title: string } }>(songs: readonly T[], entries: readonly MostPlayedEntry[], options: MostPlayedOptions = DEFAULT_MOST_PLAYED_OPTIONS): T[] {
  const settings = isMostPlayedOptions(options) ? options : DEFAULT_MOST_PLAYED_OPTIONS
  if (!entries.length || !songs.length) return []
  // Resolve identity and count once per row, outside the comparator. Removing
  // a match also keeps the first library occurrence of a song.
  const remaining = new Map(entries.map(item => [referenceKey(item), item]))
  const ranked: { song: T; path: string; count: number }[] = []
  for (const song of songs) {
    const key = referenceKey(song)
    const stat = remaining.get(key)
    if (!stat) continue
    remaining.delete(key)
    if (stat.playCount > 0 && stat.lastPlayedAt > settings.from) {
      ranked.push({ song, path: normalizeAudioSourcePath(song.sourcePath), count: stat.playCount })
    }
    if (!remaining.size) break
  }
  // Always choose the highest counts first. Ascending display only reorders
  // that selection and keeps the title/path order within each tied count.
  ranked.sort((a, b) => b.count - a.count || a.song.track.title.localeCompare(b.song.track.title) || a.path.localeCompare(b.path))
  if (ranked.length > settings.limit) ranked.length = settings.limit
  if (settings.direction === 'asc') ranked.sort((a, b) => a.count - b.count)
  return ranked.map(item => item.song)
}
