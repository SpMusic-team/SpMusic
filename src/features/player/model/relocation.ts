import { occurrenceSource } from './playlistOccurrences.ts'
import { captureLibraryStorage } from './libraryRehearsal.ts'

export type Move = { from: string, to: string, oldId: string, newId: string, songId: string }
type Row = Record<string, unknown>
const key = (path: string) => path.replaceAll('\\', '/')

// The backend keeps the batch until every key succeeds. Only rewrite source
// addresses, so replay after a quota error never adds counts or playlist items.
export function relocateStorage(storage: Pick<Storage, 'getItem'|'setItem'>, changes: Move[]) {
  const paths = new Map(changes.map(c => [key(c.from), c]))
  const ids = new Map(changes.map(c => [c.oldId, c]))
  if (paths.size !== changes.length || ids.size !== changes.length) throw new Error('歌曲位置存在冲突')
  const writes = new Map<string,string>()
  for (const [name, raw] of Object.entries(captureLibraryStorage(storage))) {
    if (raw === null || name === 'spmusic.playlist.aliases.v1') continue
    const domain = name.slice(8,-3)
    let value = JSON.parse(raw)
    const before = JSON.stringify(value)
    const next = (p: string) => {
      const direct = paths.get(key(p))
      if (direct) return direct
      const parent = occurrenceSource(p)
      const base = parent !== p && paths.get(key(parent))
      if (!base) return
      const suffix = p.slice(parent.length).replace(/\.[^.]+$/, '.' + base.to.split('.').pop())
      return { ...base, to: base.to + suffix, songId: '', newId: '' }
    }
    const path = (p: string) => key(next(p)?.to ?? p)
    const check = (list: string[], moved: string[]) => {
      if (new Set(list).size !== new Set(moved).size) throw new Error(name + ' 目标已有记录，已停止位置校正')
    }
    function update(row: Row, descriptor = false) {
      if (typeof row.sourcePath !== 'string') return
      const c = next(row.sourcePath)
      if (!c) return
      if (row.songId && c.songId && row.songId !== c.songId) throw new Error(name + ' 歌曲身份冲突')
      row.sourcePath = descriptor || domain === 'library-queue' || domain.startsWith('player.session') ? c.to : key(c.to)
      if (descriptor) {
        if (c.newId) row.id = c.newId
        row.fileName = key(occurrenceSource(c.to)).split('/').pop()
        row.available = true
      }
    }
    const track = (row: Row) => update(row, true)
    switch (domain) {
      case 'track-ratings': {
        const entries: Row[] = value.entries
        const previous = entries.map(row => String(row.trackId))
        entries.forEach(row => {
          const c = ids.get(String(row.trackId))
          if (!c) return
          if (row.songId && row.songId !== c.songId) throw new Error('评分身份冲突')
          row.trackId = c.newId
        })
        check(previous, entries.map(row => String(row.trackId)))
        break
      }
      case 'library.positions': {
        const keys = Object.keys(value)
        check(keys,keys.map(path))
        value = Object.fromEntries(keys.map(p => [next(p) ? path(p) : p,value[p]]))
        break
      }
      case 'library-added-times': {
        const keys = value.map(([p]: [string]) => p)
        check(keys,keys.map(path))
        value.forEach((entry: [string,number]) => { if (next(entry[0])) entry[0] = path(entry[0]) })
        break
      }
      case 'custom-playlists':
        value.playlists.forEach((p: {tracks: Row[]}) => p.tracks.forEach(track))
        break
      case 'song-manual-order':
        value.orders.forEach((order: {paths: string[]}) => {
          check(order.paths,order.paths.map(path))
          order.paths = order.paths.map(p => next(p) ? path(p) : p)
        })
        break
      case 'player.session':
      case 'player.session.position':
        update(value)
        value.playlist?.customPlaylist?.tracks?.forEach(track)
        break
      default: {
        const rows: Row[] = value.entries
        if (domain === 'most-played' || domain === 'recently-played') {
          const keys = rows.map(row => key(String(row.sourcePath)))
          check(keys, keys.map(path))
        }
        rows.forEach(row => {
          update(row)
          if (domain === 'library-queue' && row.descriptor) track(row.descriptor as Row)
        })
      }
    }
    const after = JSON.stringify(value)
    if (before !== after) writes.set(name, after)
  }
  for (const [name, raw] of writes) storage.setItem(name,raw)
}
