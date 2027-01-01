import { normalizeAudioSourcePath } from './playlistTrackSummary'
import { bindReference, persistWithIdentity, referenceKey } from './songIdentity.ts'
import type { AudioPlaybackState } from '../services/audioCommands'

export const RECENTLY_PLAYED_STORAGE_KEY = 'spmusic.recently-played.v1'
export type RecentlyPlayedEntry = { sourcePath: string; lastPlayedAt: number }
export function readRecentlyPlayed(): RecentlyPlayedEntry[] {
  try {
    const value = JSON.parse(localStorage.getItem(RECENTLY_PLAYED_STORAGE_KEY) ?? 'null')
    if (value?.version !== 1 || !Array.isArray(value.entries)) return []
    const entries = new Map<string, RecentlyPlayedEntry>()
    for (const item of value.entries) {
      if (!item || typeof item.sourcePath !== 'string' || !item.sourcePath.trim() || !Number.isFinite(item.lastPlayedAt) || item.lastPlayedAt <= 0) continue
      const sourcePath = normalizeAudioSourcePath(item.sourcePath)
      if ((entries.get(sourcePath)?.lastPlayedAt ?? 0) < item.lastPlayedAt) entries.set(sourcePath, { sourcePath, lastPlayedAt: item.lastPlayedAt })
    }
    return [...entries.values()].map(bindReference)
  } catch { return [] }
}
export function writeRecentlyPlayed(entries: readonly RecentlyPlayedEntry[]): void {
  persistWithIdentity(localStorage, RECENTLY_PLAYED_STORAGE_KEY, { version: 1, entries },
    value => ({ ...value, entries: entries.map(bindReference) }))
}
export function recentlyPlayedSongs<T extends { sourcePath: string }>(songs: readonly T[], entries: readonly RecentlyPlayedEntry[]): T[] {
  const times = new Map(entries.map(item => [referenceKey(item), item.lastPlayedAt]))
  return songs.filter(item => times.has(referenceKey(item))).sort((a, b) =>
    times.get(referenceKey(b))! - times.get(referenceKey(a))!
    || normalizeAudioSourcePath(a.sourcePath).localeCompare(normalizeAudioSourcePath(b.sourcePath)))
}
export class RecentlyPlayedTracker {
  private identity = ''
  private elapsed = 0
  private counted = false
  private phase = ''
  private baseline: { position: number; time: number; rate: number; seek: boolean } | null = null
  private media = 0
  round = 0
  heardMs = 0
  breakBaseline() { this.baseline = null }
  restart() {
    this.round++
    this.elapsed = this.media = this.heardMs = 0
    this.counted = false
    this.breakBaseline()
  }
  sample(state: AudioPlaybackState, now: number, blocked = false, canCommit = true, isStream = false, percent = 50, seekConfirmed = false): boolean {
    this.heardMs = 0
    const identity = `${state.currentTrackId}\u0000${state.generation}`
    if (identity !== this.identity) {
      this.identity = identity
      this.restart()
    }
    if (state.phase === 'playing' && (this.phase === 'ended' || this.phase === 'stopped')) this.restart()
    this.phase = state.phase
    const rate = state.playbackRate ?? 1
    const valid = Number.isFinite(rate) && rate > 0 && !state.transportTransition && state.currentTrackId !== null && state.generation !== null
    const eligible = valid && state.phase === 'playing'
    const previous = this.baseline?.rate === rate ? this.baseline : null
    const point = { position: state.positionMs, time: now, rate, seek: seekConfirmed }
    // Only the matching seek response can start the new interval. Stale
    // position events during the guard must neither earn time nor move it.
    if (blocked || seekConfirmed) {
      this.baseline = eligible ? (seekConfirmed ? point : previous?.seek ? previous : null) : null
      return false
    }
    // Poll responses can repeat the position from the preceding event. Keep
    // its time anchor so the next advancing event accounts for that interval.
    this.baseline = eligible
      ? previous?.position === state.positionMs ? previous : point
      : null
    if ((eligible || (valid && state.phase === 'ended')) && previous) {
      const delta = state.positionMs - previous.position
      const elapsed = now - previous.time
      const wall = delta / rate
      if (wall > 0 && elapsed > 0 && wall <= elapsed + 250) {
        this.heardMs = Math.min(wall, elapsed, 1500)
        this.elapsed += this.heardMs
        this.media += Math.min(delta, 1500 * rate)
      }
    }
    const threshold = isStream ? 30000 : state.durationMs !== null && state.durationMs > 0 ? Math.max(1, state.durationMs * percent / 100) : Infinity
    if (canCommit && !this.counted && (isStream ? this.elapsed : this.media) >= threshold) {
      this.counted = true
      return true
    }
    return false
  }
}
