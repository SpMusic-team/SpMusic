import { invoke, isTauri } from '@tauri-apps/api/core'
import { toast } from 'sonner'
import { normalizeAudioSourcePath } from '../model/playlistTrackSummary'
import { songForPath } from '../model/songIdentity'
import type { AudioTrackRef } from './audioCommands'

type Status = { enabled: boolean; epoch: number }
type Part = { day: string; hour: number; offset: number; start: number; end: number; ms: number }
type Tags = { path: string; title: string; artist: string; album: string; genre: string }
type Snapshot = Tags & {
  key: string; revision: number; parts: Part[]; threshold: number
  qualifiedDay: string | null; qualifiedAt: number | null
}
export type ClearScope = { kind: 'all' } | { kind: 'range'; from: string; to: string } | { kind: 'track'; path: string }
  | { kind: 'listenbrainz'; enabled: boolean } | { kind: 'undoImport'; batch: number }
export type HistoryEntry = Tags & {
  songId?: string
  id: number; start: number; ms: number; qualified: boolean; threshold: number; offset: number
}
export type HistoryPage = { epoch: number; ms: number; qualified: number; entries: HistoryEntry[]; next: number | null }
export type HistoryFilter = { from?: string; to?: string; path?: string; before?: number }

const pad = (n: number) => String(n).padStart(2, '0')
function day(date: Date) {
  return [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join('-')
}

// Split backwards from the confirmed endpoint. The local offset on each
// side can differ even if the displayed hour repeats during a DST change.
export function addInterval(parts: Part[], end: number, duration: number) {
  if (duration <= 0) return
  const date = new Date(end - 1)
  const inHour = date.getMinutes() * 60000 + date.getSeconds() * 1000 + date.getMilliseconds() + 1
  const ms = Math.min(inHour, duration)
  const start = end - ms
  if (ms < duration) addInterval(parts, start, duration - ms)
  const last = parts.at(-1)
  const offset = -date.getTimezoneOffset()
  const hour = date.getHours()
  const local = day(date)
  if (last && last.day === local && last.hour === hour && last.offset === offset && last.end <= end && last.ms + ms <= 3600000) {
    last.ms += ms
    last.end = end
  } else {
    parts.push({ day: local, hour, offset, start, end, ms })
  }
}

function tags(track: AudioTrackRef): Tags {
  const { title, artist, album, genre } = track.metadata
  return {
    path: normalizeAudioSourcePath(track.sourcePath),
    title: (title || track.fileName).slice(0, 2000),
    artist: (artist ?? '').slice(0, 2000),
    album: (album ?? '').slice(0, 2000),
    genre: (genre ?? '').slice(0, 2000),
  }
}

export class HistoryRecorder {
  private listeners = new Set<() => void>()

  onHistoryChange(listener: () => void) {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
  private status?: Status
  private loading?: Promise<Status>
  private round = -1
  private excluded = -1
  private row?: Snapshot
  private pending = new Map<string, Snapshot>()
  private remainder = 0
  private lastFlush = 0
  private changing = false
  private writing?: Promise<void>
  private retry?: ReturnType<typeof setTimeout>
  private failures = 0
  private currentTrack?: AudioTrackRef

  load() {
    if (this.status) return Promise.resolve(this.status)
    return this.loading ??= invoke<Status>('listening_history_status')
      .then(status => this.status = status)
      .finally(() => { this.loading = undefined })
  }

  start() {
    if (!isTauri()) return
    void this.load().catch(error => toast.error('播放历史无法读取：' + String(error)))
    const save = () => this.checkpoint()
    window.addEventListener('pagehide', save)
    document.addEventListener('visibilitychange', save)
    return () => {
      window.removeEventListener('pagehide', save)
      document.removeEventListener('visibilitychange', save)
      save()
    }
  }

  observe(round: number, track: AudioTrackRef | null, heardMs: number, qualified: boolean,
    threshold: number, playing: boolean, now = Date.now()) {
    if (round !== this.round) {
      this.checkpoint()
      this.round = round
      this.row = undefined
      this.remainder = 0
    }
    if (!this.status?.enabled || this.changing || this.excluded === round) return
    if (!playing && !heardMs && !qualified) { this.checkpoint(); return }
    if (!track || track.sourceKind === 'stream' || /^https?:/i.test(track.sourcePath)) return
    const total = this.remainder + heardMs
    const ms = Math.floor(total)
    this.remainder = total - ms
    if (!ms && !qualified) return
    if (!this.row) {
      if (this.pending.size >= 256) {
        this.excluded = round
        toast.error('播放历史队列已满，本轮无法记录')
        return
      }
      this.row = { ...tags(track), key: crypto.randomUUID(), revision: 0, parts: [], threshold,
        qualifiedDay: null, qualifiedAt: null }
      this.currentTrack = track
    }
    const row = this.row
    if (track !== this.currentTrack) {
      const next = tags(track)
      if (next.path !== row.path) return
      Object.assign(row, next)
      this.currentTrack = track
    }
    addInterval(row.parts, now, ms)
    if (qualified) {
      row.qualifiedAt = now
      row.qualifiedDay = day(new Date(now))
      row.threshold = threshold
    }
    if (!row.parts.length) return
    row.revision++
    this.pending.set(row.key, row)
    if (qualified || !playing || now - this.lastFlush >= 15000) this.checkpoint()
  }

  private checkpoint() {
    if (!this.pending.size || this.retry || this.changing) return
    void this.flush().catch(() => { /* flush schedules recovery and notifies the user */ })
  }

  private async drain() {
    while (this.pending.size && this.status?.enabled) {
      const items = structuredClone([...this.pending.values()].slice(0, 32))
      await invoke('listening_history_commit', { epoch: this.status.epoch, items })
      for (const item of items) {
        if (this.pending.get(item.key)?.revision === item.revision) this.pending.delete(item.key)
      }
      this.lastFlush = Date.now()
    }
  }

  flush() {
    if (!this.pending.size) return Promise.resolve()
    if (!this.writing) {
      clearTimeout(this.retry)
      this.retry = undefined
      this.writing = this.drain().then(() => { this.failures = 0 }).catch(error => {
        if (!this.failures) toast.error('播放历史保存失败，将重试：' + String(error))
        const seconds = [1, 2, 5, 15, 60][Math.min(this.failures++, 4)]
        this.retry = setTimeout(() => { this.retry = undefined; this.checkpoint() }, seconds * 1000)
        throw error
      }).finally(() => { this.writing = undefined })
    }
    return this.writing
  }

  async query(filter: HistoryFilter) {
    await this.load()
    await this.flush()
    const page = await invoke<HistoryPage>('listening_history_query', { filter })
    this.assertCurrent(page.epoch)
    for (const entry of page.entries) {
      const songId = songForPath(entry.path)
      if (songId) entry.songId = songId
    }
    return page
  }

  assertCurrent(epoch: number) {
    if (epoch !== this.status?.epoch || this.changing) throw new Error('播放历史已变更，请刷新')
  }

  async change(action: boolean | ClearScope) {
    if (this.changing) throw new Error('正在更新播放历史')
    this.changing = true
    try {
      const { epoch } = await this.load()
      const eraseAll = typeof action !== 'boolean' && action.kind === 'all'
      // A failed pending batch must never prevent opting out or erasing all data.
      if (eraseAll) await this.writing?.catch(() => {})
      else if (action === false) await this.flush().catch(() => {})
      else await this.flush()
      this.status = typeof action === 'boolean'
        ? await invoke<Status>('listening_history_set_enabled', { epoch, enabled: action })
        : await invoke<Status>('listening_history_clear', { epoch, scope: action })
      if (eraseAll || action === false) {
        if (action === false && this.pending.size) toast.error('已关闭播放历史，未保存的记录已丢弃')
        clearTimeout(this.retry)
        this.retry = undefined
        this.failures = 0
        this.pending.clear()
      }
      const qualifiedDay = this.row?.qualifiedDay
      const affectsRound = typeof action === 'boolean' || action.kind === 'all'
        || (action.kind === 'track' && this.row?.path === action.path)
        || (action.kind === 'range' && (
          (qualifiedDay && qualifiedDay >= action.from && qualifiedDay <= action.to)
          || this.row?.parts.some(part => part.day >= action.from && part.day <= action.to)
        ))
      if (affectsRound) {
        this.excluded = this.round
        this.row = undefined
        this.currentTrack = undefined
      }
      this.listeners.forEach(listener => listener())
      return this.status
    } finally {
      this.changing = false
      this.checkpoint()
    }
  }
}

export const listeningHistory = new HistoryRecorder()
export async function clearHistoryStats(path?: string) {
  if (isTauri()) await listeningHistory.change(path === undefined ? { kind: 'all' } : { kind: 'track', path })
}
