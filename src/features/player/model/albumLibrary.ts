import { parentFolder } from './folderHierarchy'
import { compareByQuickIndex } from './quickIndex'
import type { AllSongsItem } from './playerUiViewModel'

export type AlbumEntry = Readonly<{
  key: string
  name: string
  artist: string
  year: number | null
  songs: readonly AllSongsItem[]
  coverSong?: AllSongsItem
}>

type Grouping = NonNullable<AllSongsItem['track']['grouping']>
const tokens = (text: string) => text.split(/[,，\n]/).map(s=>s.trim()).filter(Boolean)
export function splitCredits(raw:string, field:'artist'|'composer'|'genre', prefs:Grouping = {}) {
  const key = field === 'genre' ? '使用下列符号分隔多个流派' : field === 'composer'
    ? '使用下列符号来分隔多个作曲家' : '使用下列符号来分隔多个艺术家'
  const separators = tokens(String(prefs['扫描器/'+key] ?? (field==='genre' ? ';, ；, //, $' : '/'))).sort((a,b)=>b.length-a.length)
  const protectedNames = field !== 'genre' ? tokens(String(prefs['扫描器/下列艺术家不进行拆分'] ?? 'AC/DC, +/-')) : []
  const names = new Set<string>()
  let part = ''
  for (let i=0;i<raw.length;) {
    const keep = protectedNames.find(name=>raw.startsWith(name,i))
    const separator = !keep && separators.find(token=>raw.startsWith(token,i))
    if (separator) {
      if (part.trim()) names.add(part.trim())
      part = ''
      i += separator.length
    } else {
      part += keep || raw[i]
      i += keep?.length ?? 1
    }
  }
  if (part.trim()) names.add(part.trim())
  if (field !== 'genre' && names.size>1 && prefs['列表/显示未拆分的组合分类']) names.add(raw.trim())
  return [...names]
}
export function contributorSortName(name:string,prefs?:Grouping) {
  return !prefs || prefs['列表/排序时不要忽略冠词'] ? name : name.replace(/^(the|an|a)\s+/i,'')
}

export function splitArtists(value: string): string[] {
  const parts = value.split('/').map(part => part.trim())
  const names: string[] = []
  for (let index = 0; index < parts.length; index++) {
    const pair = `${parts[index]}/${parts[index + 1]}`
    if (pair === 'AC/DC' || pair === '+/-') { names.push(pair); index++ }
    else names.push(parts[index])
  }
  return [...new Set(names.map(name => name.trim()).filter(Boolean))]
}

function creditNames(song: AllSongsItem): string[] {
  return splitArtists(song.track.albumArtist?.trim() || song.track.libraryArtistName || '')
}

/** Named albums use final identity; unknown albums return a directory base key.
 * albumEntries refines unknown keys after checking the complete directory group. */
export function albumKey(song: AllSongsItem): string | null {
  const name = song.track.libraryAlbumName
  if (name === undefined) return null
  if (song.track.grouping?.['列表/加入专辑'] === false && !song.track.libraryArtistName && !song.track.albumArtist)
    return JSON.stringify(['single',song.key])
  const names = splitCredits(song.track.albumArtist?.trim() || '', 'artist',song.track.grouping)
  return name?.trim() ? JSON.stringify(['album', name.trim(), names.length
    ? ['album-artist', names.sort()] : ['directory', parentFolder(song.sourcePath)]])
    : JSON.stringify([null, ['directory', parentFolder(song.sourcePath)]])
}

export function albumEntries(songs: readonly AllSongsItem[]): AlbumEntry[] {
  const groups = new Map<string, AllSongsItem[]>()
  const seen = new Set<string>()
  for (const song of songs) {
    const key = albumKey(song)
    if (key === null || seen.has(song.key)) continue
    seen.add(song.key)
    const group = groups.get(key) ?? []
    group.push(song)
    groups.set(key, group)
  }
  const finalGroups = [...groups].flatMap(([key, items]): [string, AllSongsItem[]][] => {
    if (items[0].track.libraryAlbumName?.trim() || items.some(item => item.track.albumArtist?.trim())) return [[key, items]]
    const credits = new Map<string, AllSongsItem[]>()
    for (const item of items) {
      const names = creditNames(item)
      const refinedKey = JSON.stringify(['album', key, names.length ? names.sort() : null])
      const members = credits.get(refinedKey) ?? []
      members.push(item)
      credits.set(refinedKey, members)
    }
    return [...credits]
  })
  return finalGroups.map(([key, items]) => {
    const artists = [...new Set(items.flatMap(creditNames))].sort(compareByQuickIndex)
    const artist = items[0].track.grouping?.['列表/专辑使用专辑艺术家标签'] && items[0].track.albumArtist
      ? items[0].track.albumArtist : items[0].track.libraryAlbumName?.trim() ? artists.join('/') || '未知艺术家'
      : items[0].track.albumArtist?.trim() || artists.join('/') || '未知艺术家'
    const years = items.map(item => item.track.libraryYear).filter((year): year is number =>
      typeof year === 'number' && Number.isSafeInteger(year) && year > 0 && year <= 0xffff_ffff)
    const year = years.reduce<number | null>((earliest, value) => earliest === null || value < earliest ? value : earliest, null)
    return { key, name: items[0].track.libraryAlbumName?.trim() || '未知专辑', artist, year,
      songs: [...items].sort((a, b) => compareByQuickIndex(a.track.title, b.track.title) || a.key.localeCompare(b.key)),
      coverSong: items.find(item => item.available) ?? items[0] }
  }).sort((a, b) => compareByQuickIndex(contributorSortName(a.name,a.songs[0]?.track.grouping), contributorSortName(b.name,b.songs[0]?.track.grouping)) || compareByQuickIndex(a.artist, b.artist) || a.key.localeCompare(b.key))
}
