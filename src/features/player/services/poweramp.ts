import { AUDIO_PLAYLIST_DURATION_BATCH_LIMIT, probeAudioPlaylistDurations, type AudioFolderTrackRef } from './audioCommands'
import type { AlbumEntry } from '../model/albumLibrary'
import { collectionArt, playlistArt, type Choice } from '../hooks/artChoices'
import { normalizeAudioSourcePath } from '../model/playlistTrackSummary'
import { CUSTOM_PLAYLISTS_STORAGE_KEY, parseCustomPlaylists } from '../model/customPlaylistsStorage'
import { MOST_PLAYED_STORAGE_KEY, readMostPlayed } from '../model/mostPlayed'
import { RECENTLY_PLAYED_STORAGE_KEY, readRecentlyPlayed } from '../model/recentlyPlayed'
import { TRACK_RATINGS_STORAGE_KEY, readTrackRatings } from '../model/trackRatingStorage'

export type BackupLibrary = {
  tracks:AudioFolderTrackRef[]
  albums?:AlbumEntry[]
  durations?:Map<string,number>
}
export type PowerampData = {
  covers:{playlist:boolean,name:string,image:Blob}[]
  skipped:number
  encryptedSettings:boolean
  lists: {id:number, name:string}[]
  tracks: {list:number|null, path:string, rating:number, time:number, count:number,position:number}[]
}

export async function readPoweramp(file: File) {
  const bytes = new Uint8Array(await file.arrayBuffer())
  const worker = new Worker(new URL('./poweramp.worker.ts', import.meta.url), { type:'module' })
  const timer = AbortSignal.timeout(30000)
  try {
    return await new Promise<PowerampData>((resolve,reject) => {
      timer.onabort = () => reject(Error('解析 Poweramp 备份超时'))
      worker.onerror = () => reject(Error('无法加载 Poweramp 读取器'))
      worker.onmessage = ({data}) => data.error ? reject(Error(data.error)) : resolve(data.result)
      worker.postMessage(bytes,[bytes.buffer])
    })
  } finally { timer.onabort = null; worker.terminate() }
}

const parts = (path:string) => normalizeAudioSourcePath(path).normalize('NFC').toLowerCase().split('/')
function matcher(library: AudioFolderTrackRef[]) {
  const files = new Map<string,AudioFolderTrackRef[]>()
  for (const track of library) {
    if (!track.available || track.sourceKind === 'stream') continue
    const name = parts(track.sourcePath).pop()!
    if (!files.has(name)) files.set(name,[])
    files.get(name)!.push(track)
  }
  return (path:string) => {
    const segments = parts(path)
    let candidates = files.get(segments.at(-1)!) ?? []
    for (let depth = 2; candidates.length > 1 && depth <= segments.length; depth++) {
      const expected = '/' + segments.slice(-depth).join('/')
      candidates = candidates.filter(t => ('/'+parts(t.sourcePath).join('/')).endsWith(expected))
    }
    return candidates.length === 1 ? candidates[0] : undefined
  }
}

export async function resolvePositionDurations(data:PowerampData,library:BackupLibrary,probe=probeAudioPlaylistDurations) {
  const durations = library.durations ??= new Map()
  const match = matcher(library.tracks)
  const missing = new Set<string>()
  for (const row of data.tracks) {
    if (!(row.position >= 1000)) continue
    const track = match(row.path)
    if (track && !durations.get(track.sourcePath)) missing.add(track.sourcePath)
  }
  // Only probe paths returned by the local library, never paths supplied by the ZIP.
  const paths = [...missing]
  for (let index=0; index<paths.length; index+=AUDIO_PLAYLIST_DURATION_BATCH_LIMIT) {
    try {
      const results = await probe(paths.slice(index,index+AUDIO_PLAYLIST_DURATION_BATCH_LIMIT))
      for (const item of results) if (item.durationMs) durations.set(item.sourcePath,item.durationMs)
    } catch { return '部分时长读取失败，已跳过对应进度。' }
  }
  return ''
}

type List = {sourceName:string,sourcePath:string,tracks:AudioFolderTrackRef[]}
const normalize = (name:string)=>name.normalize('NFC').trim().replace(/\s+/g,' ').toLowerCase()
function matchCovers(data:PowerampData,library:BackupLibrary,lists:List[]) {
  if (!data.covers.length) return []
  const targets = new Map<string,Choice>()
  const songs = new Map<string,Set<string>>()
  for (const track of [...library.tracks,...lists.flatMap(list=>list.tracks)]) {
    const name = normalize(partsOriginal(track.sourcePath).replace(/\.[^.]+$/,''))
    if (!songs.has(name)) songs.set(name,new Set())
    songs.get(name)!.add(track.sourcePath)
  }
  const albums = new Map<string,Set<AlbumEntry>>()
  for (const album of library.albums ?? []) {
    const artists = new Set([album.artist,...album.songs.map(song=>song.track.albumArtist)])
    for (const artist of artists) if (artist) {
      const key = normalize(artist+' - '+album.name)
      if (!albums.has(key)) albums.set(key,new Set())
      albums.get(key)!.add(album)
    }
  }
  for (const {name,playlist,image} of data.covers) {
    const title = normalize(name)
    if (playlist) {
      const matches = lists.filter(list=>normalize(list.sourceName)===title)
      if (matches.length !== 1) continue
      const key = playlistArt('custom:\u0000'+normalizeAudioSourcePath(matches[0].sourcePath),name).key
      targets.set(key,{key,image})
      continue
    }
    const matches = albums.get(title)
    if (matches?.size === 1) {
      const {key,members} = collectionArt([...matches][0],'album')
      targets.set(key,{key,members,image})
    } else if (!matches) {
      const paths = songs.get(title)
      if (paths?.size !== 1) continue
      const key = 'song:' + [...paths][0]
      targets.set(key,{key,image})
    }
  }
  return [...targets.values()]
}

export function powerampBackup(data:PowerampData, library:BackupLibrary) {
  const match = matcher(library.tracks)
  const lists = new Map(data.lists.map(({id,name}) => [id,{
    sourceKind:'custom' as const, sourcePath:'custom:poweramp:'+id+':'+name, sourceName:name,
    directoryPath:'',directoryName:name,selectedIndex:0,tracks:[] as AudioFolderTrackRef[],
  }]))
  const ratings:Record<string,number> = readTrackRatings()
  const played = new Map(readMostPlayed().map(e=>[e.sourcePath,e]))
  const recent = new Map(readRecentlyPlayed().map(e=>[e.sourcePath,e]))
  const matched = new Set<string>(), missed = new Set<string>()
  const positions = new Map<string,{time:number,duration:number}>()
  let stats = false, entries = 0
  for (const row of data.tracks) {
    const track = match(row.path)
    const list = row.list === null ? undefined : lists.get(row.list)
    if (list) {
      entries++
      list.tracks.push(track ?? {id:'poweramp:'+row.path, sourcePath:row.path, fileName:partsOriginal(row.path), available:false})
    }
    if (!track) { missed.add(row.path); continue }
    matched.add(row.path)
    const sourcePath = normalizeAudioSourcePath(track.sourcePath)
    const duration = library.durations?.get(track.sourcePath)
    if (duration && Number.isSafeInteger(row.position) && row.position >= 1000 && row.position < duration - 1000) {
      positions.set(sourcePath,{time:row.position,duration})
    }
    if (Number.isInteger(row.rating) && row.rating >= 1 && row.rating <= 5) {
      ratings[track.id] ??= row.rating
      stats = true
    }
    if (Number.isSafeInteger(row.time) && row.time > 0) {
      stats = true
      const lastPlayedAt = Math.max(row.time,recent.get(sourcePath)?.lastPlayedAt ?? 0)
      recent.set(sourcePath,{sourcePath,lastPlayedAt})
      const old = played.get(sourcePath)
      if (Number.isSafeInteger(row.count) && row.count > 0) played.set(sourcePath,{
        sourcePath, lastPlayedAt:Math.max(lastPlayedAt,old?.lastPlayedAt ?? 0),playCount:Math.max(row.count,old?.playCount ?? 0),
      })
    }
  }
  const values:Record<string,string> = {}
  if (positions.size) {
    const key = 'spmusic.library.positions.v1'
    values[key] = JSON.stringify({...Object.fromEntries(positions),...JSON.parse(localStorage.getItem(key) ?? '{}')})
  }
  const old = parseCustomPlaylists(localStorage.getItem(CUSTOM_PLAYLISTS_STORAGE_KEY))
  if (lists.size) {
    const merged = new Map(old.map(p=>[p.sourcePath,p]))
    for (const list of lists.values()) merged.set(list.sourcePath,list)
    values[CUSTOM_PLAYLISTS_STORAGE_KEY] = JSON.stringify({version:1,playlists:[...merged.values()]})
  }
  if (stats) {
    const encode = (entries:unknown[]) => JSON.stringify({version:1,entries})
    values[MOST_PLAYED_STORAGE_KEY] = encode([...played.values()])
    values[RECENTLY_PLAYED_STORAGE_KEY] = encode([...recent.values()])
    values[TRACK_RATINGS_STORAGE_KEY] = encode(Object.entries(ratings).map(([trackId,rating])=>({trackId,rating})))
  }
  const covers = matchCovers(data,library,lists.size ? [...lists.values()] : old)
  const summary = [
    `Poweramp · ${lists.size} 张歌单，${entries} 个条目。匹配 ${matched.size} 首，未匹配 ${missed.size} 首。`,
    missed.size ? '未匹配项保留在歌单中，跳过其统计。' : '',
    positions.size ? `${positions.size} 条进度按本机续播设置生效。` : '',
    data.covers.length || data.skipped ? `匹配封面 ${covers.length}/${data.covers.length+data.skipped} 张，保留已有封面。` : '',
    data.encryptedSettings ? '设置和均衡器预设已加密，无法导入。' : '',
  ].join('')
  return {values,covers,summary}
}

function partsOriginal(path:string) {
  return normalizeAudioSourcePath(path).split('/').pop() || path
}
