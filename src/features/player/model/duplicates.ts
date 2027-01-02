import type { TrackRating } from './playerTypes'
import type { MostPlayedEntry } from './mostPlayed'
import type { RecentlyPlayedEntry } from './recentlyPlayed'

export type Member = [path: string, song: string, track: string]
export type Family = { digest: string, bytes: number, members: Member[], similar?: boolean, external?:boolean }
type Evidence = [string,number,Member]

// Keep each location independent. Only complete, identical byte streams
// participate in exact groups. External singles never enter PCM analysis.
export function combineLocations(local:Family[], singles:Evidence[], external:Evidence[]) {
  if (!external.length) return {families:local, singles}
  const groups = new Map<string,Family>()
  const key = (digest:string,bytes:number) => digest+'/'+bytes
  for (const f of local) groups.set(key(f.digest,f.bytes),{...f,members:[...f.members]})
  for (const [digest,bytes,member] of external) {
    const k=key(digest,bytes)
    const family=groups.get(k) ?? {digest,bytes,members:[] as Member[]}
    family.external=true
    family.members.push(member)
    groups.set(k,family)
  }
  const remaining=singles.filter(([digest,bytes,m])=>{
    const family=groups.get(key(digest,bytes))
    if (!family) return true
    family.members.push(m)
    return false
  })
  return {families:[...groups.values()].filter(g=>g.members.length>1),singles:remaining}
}
type Ratings = Readonly<Record<string, TrackRating>>
type Action = 'auto' | 'merge' | 'split' | 'rate'
type Decision = {
  digest: string, songs: string[], action: Action, representative: string, ratingSource: string, at: number
}
export type Journal = { version: 1, revision: number, automatic: boolean, events: Decision[] }
export type Group = Family & {
  representative: Member, source: Member, merged: boolean, excluded: boolean, conflict: boolean
}
export const decisionKey = 'spmusic.duplicate-decisions.v1'
const pathKey = (path: string) => path.replaceAll('\\','/')
const signature = (songs: string[]) => JSON.stringify([...songs].sort())

export function readJournal(raw: string | null): Journal {
  if (raw === null) return { version: 1, revision: 0, automatic: true, events: [] }
  const data: Journal = JSON.parse(raw)
  if (data?.version !== 1 || !Number.isSafeInteger(data.revision) || data.revision < 0
    || typeof data.automatic !== 'boolean' || !Array.isArray(data.events)
    || data.events.some(e => !e || !['auto','merge','split','rate'].includes(e.action)
      || !Array.isArray(e.songs) || e.songs.length < 2 || new Set(e.songs).size !== e.songs.length
      || !e.songs.includes(e.representative) || !e.songs.includes(e.ratingSource)
      || !Number.isSafeInteger(e.at) || typeof e.digest !== 'string')) {
    throw new Error('重复音乐决定记录损坏，已停止合并')
  }
  return data
}

export function decision(group: Group, action: Action, source = group.source): Decision {
  if (group.similar && (action === 'auto' || action === 'rate' && !group.merged)) throw new Error('相似版本需要手动确认')
  if (!group.members.includes(source)) throw new Error('评分来源不属于当前组')
  return { action, digest:group.digest, songs:group.members.map(m => m[1]),
    representative:group.representative[1], ratingSource:source[1], at:Date.now() }
}

export function preview(families: Family[], journal: Journal, ratings: Ratings, added: ReadonlyMap<string,number>): Group[] {
  const latest = new Map<string, Decision>()
  const exclusions = new Map<string, Decision[]>()
  for (const e of journal.events) {
    latest.set(e.digest + signature(e.songs), e)
    if (e.action === 'split') {
      const list = exclusions.get(e.digest) ?? []
      list.push(e)
      exclusions.set(e.digest,list)
    }
  }
  const seen = new Set<string>()
  return families.map(family => {
    const members = [...family.members].sort(([a,x],[b,y]) =>
      (added.get(a) ?? Infinity) - (added.get(b) ?? Infinity) || x.localeCompare(y))
    if (members.length < 2 || !(family.bytes > 0)) throw new Error('无效的重复音乐候选')
    for (const [path,song,id] of members) {
      for (const k of ['path:'+path,'song:'+song,'track:'+id]) {
        if (seen.has(k) || !path || !song || !id) throw new Error('候选成员身份冲突')
        seen.add(k)
      }
    }
    const songs = members.map(m => m[1])
    const ids = new Set(songs)
    const last = latest.get(family.digest + signature(songs))
    const excluded = last?.action === 'split' ||
      !!exclusions.get(family.digest)?.some(e => (!last || journal.events.lastIndexOf(e)>journal.events.lastIndexOf(last))
        && e.songs.filter(s => ids.has(s)).length >= 2)
    const representative = members.find(m => m[1] === last?.representative) ?? members[0]
    const rated = members.filter(m => ratings[m[2]])
    const conflict = new Set(rated.map(m => ratings[m[2]])).size > 1
    const explicit = last?.action === 'merge' || last?.action === 'rate'
    const source = (explicit && members.find(m => m[1] === last.ratingSource)) || rated[0] || representative
    return { ...family, members, representative, source, excluded, conflict,
      merged: !excluded && (explicit || !family.similar && last?.action === 'auto' && !conflict) }
  })
}

export function indexGroups(groups: Group[]) {
  const byPath = new Map<string,Group>(), byTrack = new Map<string,Group>()
  for (const group of groups) {
    if (!group.merged) continue
    for (const [path,,track] of group.members) {
      byPath.set(path,group)
      byTrack.set(track,group)
    }
  }
  return {byPath,byTrack}
}

export function projectRatings(ratings: Ratings, groups: Group[]) {
  const result = {...ratings}
  for (const g of groups) {
    if (!g.merged) continue
    const rating = ratings[g.source[2]]
    for (const [,,id] of g.members) {
      if (rating) result[id] = rating
      else delete result[id]
    }
  }
  return result
}

// Counts are never written back. Keep the projected total addressable at
// every physical key, including when only a secondary location is visible.
export function projectPlays<T extends RecentlyPlayedEntry | MostPlayedEntry>(rows: T[], groups: Group[]): T[] {
  const result = new Map(rows.map(row => [pathKey(row.sourcePath), row]))
  for (const g of groups) {
    if (!g.merged) continue
    let latest: T | undefined, count = 0
    for (const [path] of g.members) {
      const row = result.get(path)
      if (!row) continue
      if (!latest || row.lastPlayedAt > latest.lastPlayedAt) latest = row
      if ('playCount' in row) count = Math.min(Number.MAX_SAFE_INTEGER, count + row.playCount)
    }
    if (latest) for (const [sourcePath,songId] of g.members) {
      result.set(sourcePath,{ ...latest,sourcePath,songId,...(count ? {playCount:count} : {}) })
    }
  }
  return [...result.values()]
}

// Expand a drag in the collapsed view to the original path order. Never
// persist a partial list that would lose siblings when the group is split.
export function expandOrder(full: string[], expected: readonly string[], ordered: readonly string[], byPath: Map<string,Group>) {
  const buckets = new Map<Group|string,string[]>()
  for (const path of full) {
    const key = byPath.get(path) ?? path
    const bucket = buckets.get(key) ?? []
    bucket.push(path)
    buckets.set(key,bucket)
  }
  const keys = expected.map(p => byPath.get(p) ?? p)
  const selected = new Set(expected)
  if (keys.length !== buckets.size || new Set(keys).size !== keys.length || keys.some(k => !buckets.has(k))
    || ordered.length !== keys.length || ordered.some(k => !selected.delete(k))) return
  return ordered.flatMap(p => buckets.get(byPath.get(p) ?? p)!)
}

type Row = { sourcePath: string, available: boolean, libraryAddedAtMs?: number | null }
export function collapseSongs<T extends Row>(rows: T[], byPath: Map<string,Group>): T[] {
  if (!byPath.size) return rows
  const result: T[] = [], slots = new Map<Group,number>()
  for (const row of rows) {
    const path = pathKey(row.sourcePath)
    const group = byPath.get(path)
    if (!group) { result.push(row); continue }
    const slot = slots.get(group)
    if (slot === undefined) {
      slots.set(group,result.length)
      result.push(row)
      continue
    }
    const current = result[slot]
    const useRow = current.available !== row.available ? row.available : path === group.representative[0]
    const chosen = useRow ? row : current
    const earliest = Math.min(current.libraryAddedAtMs ?? Infinity,row.libraryAddedAtMs ?? Infinity)
    result[slot] = earliest === Infinity || earliest === chosen.libraryAddedAtMs
      ? chosen : {...chosen,libraryAddedAtMs:earliest}
  }
  return result
}
