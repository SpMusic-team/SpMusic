export type Binding = [path: string, songId: string, legacyId: string | null]
export type IdentityState = { enabled: boolean, rows: Binding[] }
type Track = { id: string, sourcePath: string, songId?: string, sourceKind?: string }
type Register = (entries: Pick<Track, 'sourcePath' | 'id'>[]) => Promise<Binding[]>
const normalize = (path: string) => path.replaceAll('\\', '/')
const local = (path: string) => !!path && !/^https?:\/\//i.test(path)
type Index = {
  paths: Map<string, Binding>
  songs: Map<string, Binding>
  legacy: Map<string, Binding | null>
}
let current: Index | undefined

function append(index: Index, rows: Binding[]) {
  for (const binding of rows) {
    const [path, song, legacy] = binding
    const old = index.paths.get(path)
    if (!local(path) || !/^song-[0-9a-f]{32}$/.test(song)
      || (old && old[1] !== song) || (index.songs.has(song) && index.songs.get(song)?.[0] !== path)) {
      throw new Error('歌曲身份数据冲突')
    }
    index.paths.set(path, binding)
    index.songs.set(song, binding)
    if (legacy) {
      const entry = index.legacy.get(legacy)
      // Keep collisions ambiguous even after repeated scans.
      index.legacy.set(legacy, entry === undefined || entry?.[1] === song ? binding : null)
    }
  }
}

export function installIdentity(state: IdentityState) {
  if (!state.enabled) { current = undefined; return }
  const index: Index = { paths: new Map(), songs: new Map(), legacy: new Map() }
  append(index, state.rows)
  current = index
}

export function identityCount() { return current?.songs.size }
export function songForPath(path: string) {
  return current && local(path) ? current.paths.get(normalize(path))?.[1] : undefined
}
export function songForRating(id: string) { return current?.legacy.get(id)?.[1] }
export function referenceKey(row: { sourcePath: string, songId?: string }) {
  const path = row.sourcePath
  if (!local(path)) return path
  const key = normalize(path)
  const bound = current?.paths.get(key)
  if (bound) return bound[1]
  return key
}

// v1 fields remain usable by older releases. Never assign a foreign or stale
// embedded ID to a different path merely because it came from an imported backup.
export function bindReference<T extends {sourcePath: string}>(value: T): T & {songId?: string} {
  const songId = songForPath(value.sourcePath)
  if (songId) return { ...value, songId }
  if (!Object.hasOwn(value, 'songId')) return value
  const copy: T & {songId?: string} = { ...value }
  delete copy.songId
  return copy
}

export async function bindDiscovered(tracks: Track[], register: Register) {
  const index = current
  if (!index) return
  const pending = new Map<string, Pick<Track,'sourcePath'|'id'>>()
  for (const track of tracks) {
    if (track.sourceKind === 'stream' || !local(track.sourcePath)) continue
    const path = normalize(track.sourcePath)
    if (pending.has(path) && pending.get(path)?.id !== track.id) throw new Error('曲目路径对应多个旧标识')
    const existing = index.paths.get(path)
    if (!existing?.[2]) pending.set(path, {sourcePath: path, id: track.id})
    else if (existing[2] !== track.id) throw new Error('旧歌曲标识冲突')
  }
  if (pending.size) {
    const rows = await register([...pending.values()])
    if (index !== current) return
    if (rows.length !== pending.size || rows.some(([path,,legacy]) => pending.get(path)?.id !== legacy)) {
      throw new Error('歌曲身份登记结果不完整')
    }
    append(index, rows)
  }
  for (const track of tracks) {
    const songId = songForPath(track.sourcePath)
    if (songId) track.songId = songId
  }
}

// Additional identity fields must never crowd out a write that fits in v1.
export function persistWithIdentity<T>(storage: Pick<Storage,'setItem'>, key: string, value: T, enrich: (original: T) => unknown) {
  if (current) {
    try {
      storage.setItem(key, JSON.stringify(enrich(value)))
      return
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'QuotaExceededError')) throw error
    }
  }
  storage.setItem(key, JSON.stringify(value))
}
