import { invoke } from '@tauri-apps/api/core'
import { listeningHistory } from './listeningHistory'

type Bucket = { ms: number; qualified: number }
type Ranking = {
  total: number
  tiedAtCutoff: number
  entries: { key: string; name: string; count: number; days: number; firstDay: string }[]
}
type DailySong = { date: string; path: string; title: string; count: number }
type Season = { totals: Bucket; songs: Ranking; artists: Ranking }
export type RecapYear = {
  imported?: number
  year: number
  revision: number
  coverageComplete: boolean | null
  totals: Bucket
  calendar: Partial<Record<string, Bucket>>
  months: Bucket[]
  activeDays: number
  longestRecordedStreak: { from: string; to: string; days: number } | null
  hours: number[]
  windows: number[]
  peakStarts: number[]
  seasons: [Season, Season, Season, Season] // 春、夏、秋、冬
  repeat: DailySong | null
  songs: Ranking
  artists: Ranking
  albums: Ranking
  genres: { kind: 'genre' | 'other' | 'unknown'; name: string; weight: number; percent: number }[]
  unknownArtist: number
  unknownAlbum: number
}
export type ListeningRecap = { epoch: number; years: RecapYear[] }
export type Cursor = { track: number; count: number }
export type DayPage = { revision: number; entries: DailySong[]; next: Cursor | null }

let latest: AbortController | undefined

export function releaseRecap() {
  latest?.abort()
  return invoke<void>('listening_recap_release')
}

/** A single calendar year by default. The newest selection supersedes pending work. */
export async function listeningRecap(fromYear: number, toYear = fromYear, signal?: AbortSignal) {
  signal?.throwIfAborted()
  latest?.abort()
  const request = new AbortController()
  latest = request
  const requestId = crypto.randomUUID()
  const abort = () => request.abort()
  signal?.addEventListener('abort', abort, { once: true })
  try {
    const { epoch } = await listeningHistory.load()
    await listeningHistory.flush()
    request.signal.throwIfAborted()
    listeningHistory.assertCurrent(epoch)
    request.signal.addEventListener('abort', () => {
      void invoke('listening_recap_cancel', { requestId }).catch(() => {
        // The local abort check also discards late replies if IPC is unavailable.
      })
    }, { once: true })
    const result = await invoke<ListeningRecap>('listening_recap_summary', { requestId, fromYear, toYear })
    request.signal.throwIfAborted()
    listeningHistory.assertCurrent(result.epoch)
    return result
  } catch (error) {
    request.signal.throwIfAborted()
    throw error
  } finally {
    signal?.removeEventListener('abort', abort)
    if (latest === request) latest = undefined
  }
}

export async function recapDay(report: ListeningRecap, date: string, path?: string, after?: Cursor, revision?: number | null) {
  const year = report.years.find(item => item.year === Number(date.slice(0, 4)))
  if (!year) throw new Error('日期不在本次回顾范围内')
  listeningHistory.assertCurrent(report.epoch)
  const page = await invoke<DayPage>('listening_recap_day', {
    filter: { date, path, after, epoch: report.epoch, revision: revision === undefined ? year.revision : revision },
  })
  listeningHistory.assertCurrent(report.epoch)
  return page
}

/** Compare observed annual leaders. Missing years stay empty, never imputed. */
export function annualPreferences(report: ListeningRecap) {
  return report.years.map(year => ({
    year: year.year,
    coverageComplete: year.coverageComplete,
    qualified: year.totals.qualified,
    artists: year.artists.entries.slice(0, 5),
    albums: year.albums.entries.slice(0, 5),
    genres: year.genres,
    unknownArtist: year.unknownArtist,
    unknownAlbum: year.unknownAlbum,
  }))
}
