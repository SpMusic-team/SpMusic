import { AUDIO_PLAYLIST_DURATION_BATCH_LIMIT, probeAudioPlaylistDurations, type AudioFolderTrackRef } from './audioCommands'
import type { AlbumEntry } from '../model/albumLibrary'
import { BOOKMARKS_STORAGE_KEY, readBookmarks, type BookmarkEntry } from '../model/bookmarks'
import { collectionArt, playlistArt, type Choice } from '../hooks/artChoices'
import { normalizeAudioSourcePath } from '../model/playlistTrackSummary'
import { CUSTOM_PLAYLISTS_STORAGE_KEY, parseCustomPlaylists } from '../model/customPlaylistsStorage'
import { MOST_PLAYED_STORAGE_KEY, readMostPlayed } from '../model/mostPlayed'
import { RECENTLY_PLAYED_STORAGE_KEY, readRecentlyPlayed } from '../model/recentlyPlayed'
import { TRACK_RATINGS_STORAGE_KEY, readTrackRatings } from '../model/trackRatingStorage'
import { mapPowerampSettings } from './powerampSettings'

export type BackupLibrary = {
  tracks: AudioFolderTrackRef[]
  albums?: AlbumEntry[]
  artists?: AlbumEntry[]
  albumArtists?: AlbumEntry[]
  composers?: AlbumEntry[]
  genres?: AlbumEntry[]
  songMeta?: Map<string, { title?: string | null; artist?: string | null; albumArtist?: string | null }>
  durations?: Map<string, number>
}

export type PowerampCover = {
  kind: 'playlist' | 'aa' | 'album_art' | 'artist' | 'composer' | 'genre'
  name: string
  image: Blob
}

export type PowerampPref = {
  file: number
  name: string
  type: string
  value: string
}

export type PowerampEqPresetRow = {
  id: number
  preset: number
  data: string
  name: string
  blob: Uint8Array | null
  parametric: boolean
  sort: number
}

export type PowerampReverbPresetRow = {
  id: number
  data: string
  name: string
}

export type PowerampTrackRow = {
  list: number | null
  path: string
  readableName?: string
  fileType: number | null
  exportType: 1 | 2 | 3 | 4
  rating: number
  time: number
  playedFullyAt: number
  count: number
  position: number
}

export type PowerampData = {
  covers: PowerampCover[]
  skipped: number
  hasSettings: boolean
  settingsFailed: boolean
  prefs: PowerampPref[]
  eqPresets: PowerampEqPresetRow[]
  reverbPresets: PowerampReverbPresetRow[]
  lists: { id: number; name: string }[]
  tracks: PowerampTrackRow[]
}

export async function readPoweramp(file: File): Promise<PowerampData> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  const worker = new Worker(new URL('./poweramp.worker.ts', import.meta.url), { type: 'module' })
  const timer = AbortSignal.timeout(30000)
  try {
    return await new Promise<PowerampData>((resolve, reject) => {
      timer.onabort = () => reject(Error('解析 Poweramp 备份超时'))
      worker.onerror = () => reject(Error('无法加载 Poweramp 读取器'))
      worker.onmessage = ({ data }) => data.error ? reject(Error(data.error)) : resolve(data.result)
      worker.postMessage(bytes, [bytes.buffer])
    })
  } finally { timer.onabort = null; worker.terminate() }
}

function stripAndroidPrefix(path: string): string {
  const normalized = normalizeAudioSourcePath(path).normalize('NFC')
  return normalized
    .replace(/^\/?storage\/emulated\/\d+\//i, '')
    .replace(/^\/?storage\/[0-9a-f]{4}-[0-9a-f]{4}\//i, '')
    .replace(/^\/?mnt\/media_rw\/[^/]+\//i, '')
    .replace(/^\/?sdcard\//i, '')
    .replace(/^primary\//i, '')
}

function looseFileName(name: string): string {
  return name.replace(/[<>:"/\\|?*]/g, '_').replace(/\s+/g, ' ').trim().toLowerCase()
}

const parts = (path: string) => stripAndroidPrefix(path).toLowerCase().split('/').filter(Boolean)

function matcher(library: AudioFolderTrackRef[]) {
  const files = new Map<string, AudioFolderTrackRef[]>()
  const looseFiles = new Map<string, AudioFolderTrackRef[]>()
  for (const track of library) {
    if (!track.available || track.sourceKind === 'stream') continue
    const segments = parts(track.sourcePath)
    const name = segments.at(-1)
    if (!name) continue
    if (!files.has(name)) files.set(name, [])
    files.get(name)!.push(track)
    const loose = looseFileName(name)
    if (!looseFiles.has(loose)) looseFiles.set(loose, [])
    looseFiles.get(loose)!.push(track)
  }
  return (path: string) => {
    const segments = parts(path)
    const fileName = segments.at(-1)
    if (!fileName) return undefined
    let candidates = files.get(fileName) ?? []
    for (let depth = 2; candidates.length > 1 && depth <= segments.length; depth++) {
      const expected = '/' + segments.slice(-depth).join('/')
      const narrowed = candidates.filter(t => ('/' + parts(t.sourcePath).join('/')).endsWith(expected))
      if (narrowed.length) candidates = narrowed
      else break
    }
    if (candidates.length === 1) return candidates[0]
    if (candidates.length === 0) {
      const looseCandidates = looseFiles.get(looseFileName(fileName)) ?? []
      if (looseCandidates.length === 1) return looseCandidates[0]
    }
    return undefined
  }
}

export async function resolvePositionDurations(data: PowerampData, library: BackupLibrary, probe = probeAudioPlaylistDurations) {
  const durations = library.durations ??= new Map()
  const match = matcher(library.tracks)
  const missing = new Set<string>()
  for (const row of data.tracks) {
    if (row.exportType !== 3 || !(row.position >= 1000)) continue
    const track = match(row.path)
    if (track && !durations.get(track.sourcePath)) missing.add(track.sourcePath)
  }
  // Only probe paths returned by the local library, never paths supplied by the ZIP.
  const paths = [...missing]
  for (let index = 0; index < paths.length; index += AUDIO_PLAYLIST_DURATION_BATCH_LIMIT) {
    try {
      const results = await probe(paths.slice(index, index + AUDIO_PLAYLIST_DURATION_BATCH_LIMIT))
      for (const item of results) if (item.durationMs) durations.set(item.sourcePath, item.durationMs)
    } catch { return '部分时长读取失败，已跳过对应进度。' }
  }
  return ''
}

type List = { sourceName: string; sourcePath: string; tracks: AudioFolderTrackRef[] }
const normalize = (name: string) => name.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase()
const normalizeLoose = (name: string) => normalize(name).replace(/[<>:"/\\|?*]+/g, ' ').replace(/\s+/g, ' ').trim()

function indexCollections(entries: readonly AlbumEntry[] | undefined, withArtist = false) {
  const exact = new Map<string, Set<AlbumEntry>>()
  const loose = new Map<string, Set<AlbumEntry>>()
  const add = (map: Map<string, Set<AlbumEntry>>, rawKey: string, entry: AlbumEntry) => {
    const key = map === exact ? normalize(rawKey) : normalizeLoose(rawKey)
    if (!key) return
    if (!map.has(key)) map.set(key, new Set())
    map.get(key)!.add(entry)
  }
  for (const entry of entries ?? []) {
    if (!withArtist) {
      add(exact, entry.name, entry)
      add(loose, entry.name, entry)
      continue
    }
    const artists = new Set([entry.artist, ...entry.songs.map(song => song.track.albumArtist)])
    for (const artist of artists) {
      if (!artist) continue
      const label = `${artist} - ${entry.name}`
      add(exact, label, entry)
      add(loose, label, entry)
    }
    // Also index bare album name as fallback only when unambiguous.
    add(exact, entry.name, entry)
  }
  return { exact, loose }
}

function matchCovers(data: PowerampData, library: BackupLibrary, lists: List[]): Choice[] {
  if (!data.covers.length) return []
  const targets = new Map<string, Choice>()

  const songsExact = new Map<string, Set<string>>()
  const songsLoose = new Map<string, Set<string>>()
  const addSong = (keyRaw: string, sourcePath: string) => {
    const exact = normalize(keyRaw)
    const loose = normalizeLoose(keyRaw)
    if (exact) {
      if (!songsExact.has(exact)) songsExact.set(exact, new Set())
      songsExact.get(exact)!.add(sourcePath)
    }
    if (loose) {
      if (!songsLoose.has(loose)) songsLoose.set(loose, new Set())
      songsLoose.get(loose)!.add(sourcePath)
    }
  }
  for (const track of [...library.tracks, ...lists.flatMap(list => list.tracks)]) {
    const baseName = partsOriginal(track.sourcePath).replace(/\.[^.]+$/, '')
    addSong(baseName, track.sourcePath)
    const meta = library.songMeta?.get(track.sourcePath)
    if (meta?.title) {
      if (meta.artist) addSong(`${meta.artist} - ${meta.title}`, track.sourcePath)
      if (meta.albumArtist) addSong(`${meta.albumArtist} - ${meta.title}`, track.sourcePath)
      addSong(meta.title, track.sourcePath)
    }
  }

  const albumIndex = indexCollections(library.albums, true)
  const artistIndex = indexCollections(library.artists)
  const albumArtistIndex = indexCollections(library.albumArtists)
  const composerIndex = indexCollections(library.composers)
  const genreIndex = indexCollections(library.genres)

  // Process lower-priority album_art last without overwriting higher-priority selected_aa matches.
  const ordered = [...data.covers].sort((a, b) => (a.kind === 'album_art' ? 1 : 0) - (b.kind === 'album_art' ? 1 : 0))
  const setTarget = (key: string, choice: Choice) => {
    if (!targets.has(key)) targets.set(key, choice)
  }

  for (const { name, kind, image } of ordered) {
    const title = normalize(name)
    const loose = normalizeLoose(name)
    if (kind === 'playlist') {
      const matches = lists.filter(list => normalize(list.sourceName) === title || normalizeLoose(list.sourceName) === loose)
      if (matches.length !== 1) continue
      const key = playlistArt('custom:\u0000' + normalizeAudioSourcePath(matches[0].sourcePath), name).key
      setTarget(key, { key, image })
      continue
    }
    if (kind === 'artist') {
      const artistMatches = artistIndex.exact.get(title) ?? artistIndex.loose.get(loose)
      if (artistMatches?.size === 1) {
        const { key } = collectionArt([...artistMatches][0], 'artist')
        setTarget(key, { key, image })
      }
      const aaMatches = albumArtistIndex.exact.get(title) ?? albumArtistIndex.loose.get(loose)
      if (aaMatches?.size === 1) {
        const { key } = collectionArt([...aaMatches][0], 'album-artist')
        setTarget(key, { key, image })
      }
      continue
    }
    if (kind === 'composer') {
      const matches = composerIndex.exact.get(title) ?? composerIndex.loose.get(loose)
      if (matches?.size === 1) {
        const { key } = collectionArt([...matches][0], 'composer')
        setTarget(key, { key, image })
      }
      continue
    }
    if (kind === 'genre') {
      const matches = genreIndex.exact.get(title) ?? genreIndex.loose.get(loose)
      if (matches?.size === 1) {
        const { key } = collectionArt([...matches][0], 'genre')
        setTarget(key, { key, image })
      }
      continue
    }
    // kind === 'aa' | 'album_art'
    const albumMatches = albumIndex.exact.get(title) ?? albumIndex.loose.get(loose)
    if (albumMatches?.size === 1) {
      const { key, members } = collectionArt([...albumMatches][0], 'album')
      setTarget(key, { key, members, image })
      continue
    }
    if (!albumMatches) {
      const paths = songsExact.get(title) ?? songsLoose.get(loose)
      if (paths?.size === 1) {
        const key = 'song:' + [...paths][0]
        setTarget(key, { key, image })
      }
    }
  }
  return [...targets.values()]
}

function cleanStreamTitle(raw: string | undefined, url: string): string | undefined {
  if (!raw) return undefined
  let cleaned = ''
  for (const ch of raw.trim()) {
    const code = ch.charCodeAt(0)
    if (code >= 0x20 && code !== 0x7f) cleaned += ch
  }
  cleaned = cleaned.trim().slice(0, 512)
  return cleaned && cleaned !== url ? cleaned : undefined
}

function validStreamUrl(path: string): string | null {
  const trimmed = path.trim()
  if (!/^https?:\/\//i.test(trimmed) || trimmed.length > 8192) return null
  if (trimmed.includes('\\')) return null
  try {
    const parsed = new URL(trimmed)
    if (parsed.username || parsed.password) return null
    return parsed.href
  } catch {
    return null
  }
}

export function powerampBackup(data: PowerampData, library: BackupLibrary) {
  const match = matcher(library.tracks)
  const lists = new Map(data.lists.map(({ id, name }) => [id, {
    sourceKind: 'custom' as const,
    sourcePath: 'custom:poweramp:' + id + ':' + name,
    sourceName: name,
    directoryPath: '',
    directoryName: name,
    selectedIndex: 0,
    tracks: [] as AudioFolderTrackRef[],
  }]))

  const ratings: Record<string, number> = readTrackRatings()
  const played = new Map(readMostPlayed().map(e => [e.sourcePath, e]))
  const recent = new Map(readRecentlyPlayed().map(e => [e.sourcePath, e]))
  const existingBookmarks = readBookmarks()
  const bookmarkSeen = new Set(existingBookmarks.map(b => `${normalizeAudioSourcePath(b.sourcePath)}\u0000${b.positionMs}`))
  const nextBookmarks: BookmarkEntry[] = [...existingBookmarks]
  let nextBookmarkSort = existingBookmarks.reduce((max, b) => Math.max(max, b.sort), -1) + 1

  const streamsByUrl = new Map<string, { url: string; title?: string }>()
  const matched = new Set<string>()
  const missed = new Set<string>()
  const positions = new Map<string, { time: number; duration: number }>()
  let stats = false
  let entries = 0
  let bookmarkAdded = 0

  const recordStream = (rawPath: string, readableName?: string) => {
    const url = validStreamUrl(rawPath)
    if (!url) return null
    const title = cleanStreamTitle(readableName, url)
    const prev = streamsByUrl.get(url)
    if (!prev || (!prev.title && title)) streamsByUrl.set(url, { url, title: title ?? prev?.title })
    return { url, title: streamsByUrl.get(url)!.title }
  }

  for (const row of data.tracks) {
    const isStreamRow = row.exportType === 2 || row.fileType === 23 || /^https?:\/\//i.test(row.path)

    // export_type = 1: Playlist entries ONLY. Never copy playlist_entries.played_at into recently-played!
    if (row.exportType === 1) {
      const list = row.list === null ? undefined : lists.get(row.list)
      if (!list) continue
      entries++
      if (isStreamRow) {
        const stream = recordStream(row.path, row.readableName)
        if (stream) {
          list.tracks.push({
            id: 'stream:' + stream.url,
            sourceKind: 'stream',
            sourcePath: stream.url,
            fileName: stream.title ?? stream.url,
            title: stream.title,
            available: true,
          })
          matched.add(row.path)
          continue
        }
      }
      const track = match(row.path)
      if (track) {
        matched.add(row.path)
        list.tracks.push(track)
      } else {
        missed.add(row.path)
        list.tracks.push({
          id: 'poweramp:' + row.path,
          sourcePath: row.path,
          fileName: partsOriginal(row.path),
          title: row.readableName,
          available: false,
        })
      }
      continue
    }

    // export_type = 4: Bookmarks (last_pos holds bookmarks.offset_ms). Never write to library.positions.v1!
    if (row.exportType === 4) {
      const offsetMs = Math.max(0, Math.round(row.position))
      if (!Number.isSafeInteger(offsetMs)) continue
      const stream = isStreamRow ? recordStream(row.path, row.readableName) : null
      const track = stream ? undefined : match(row.path)
      const targetPath = stream?.url ?? (track ? normalizeAudioSourcePath(track.sourcePath) : null)
      if (!targetPath) {
        missed.add(row.path)
        continue
      }
      matched.add(row.path)
      const dedupeKey = `${targetPath}\u0000${offsetMs}`
      if (bookmarkSeen.has(dedupeKey)) continue
      bookmarkSeen.add(dedupeKey)
      nextBookmarks.push({
        id: `poweramp-bm-${nextBookmarkSort}-${offsetMs}`,
        sourcePath: targetPath,
        positionMs: offsetMs,
        createdAt: row.time > 0 && Number.isSafeInteger(row.time) ? row.time : Date.now(),
        sort: nextBookmarkSort++,
      })
      bookmarkAdded++
      continue
    }

    // export_type = 2: Streams; export_type = 3: Track stats/ratings/positions.
    if (isStreamRow) {
      const stream = recordStream(row.path, row.readableName)
      if (!stream) {
        missed.add(row.path)
        continue
      }
      matched.add(row.path)
      const lastPlayed = Math.max(row.time > 0 ? row.time : 0, row.playedFullyAt > 0 ? row.playedFullyAt : 0)
      if (Number.isSafeInteger(lastPlayed) && lastPlayed > 0) {
        stats = true
        const lastPlayedAt = Math.max(lastPlayed, recent.get(stream.url)?.lastPlayedAt ?? 0)
        recent.set(stream.url, { sourcePath: stream.url, lastPlayedAt })
        const old = played.get(stream.url)
        if (Number.isSafeInteger(row.count) && row.count > 0) {
          played.set(stream.url, {
            sourcePath: stream.url,
            lastPlayedAt: Math.max(lastPlayedAt, old?.lastPlayedAt ?? 0),
            playCount: Math.max(row.count, old?.playCount ?? 0),
          })
        }
      }
      continue
    }

    // export_type = 3: Local track ratings, play stats, and resume position.
    const track = match(row.path)
    if (!track) {
      missed.add(row.path)
      continue
    }
    matched.add(row.path)
    const sourcePath = normalizeAudioSourcePath(track.sourcePath)
    const duration = library.durations?.get(track.sourcePath)
    if (duration && Number.isSafeInteger(row.position) && row.position >= 1000 && row.position < duration - 1000) {
      positions.set(sourcePath, { time: row.position, duration })
    }
    if (Number.isInteger(row.rating) && row.rating >= 1 && row.rating <= 5) {
      ratings[track.id] ??= row.rating
      stats = true
    }
    const lastPlayedRaw = Math.max(row.time > 0 ? row.time : 0, row.playedFullyAt > 0 ? row.playedFullyAt : 0)
    if (Number.isSafeInteger(lastPlayedRaw) && lastPlayedRaw > 0) {
      stats = true
      const lastPlayedAt = Math.max(lastPlayedRaw, recent.get(sourcePath)?.lastPlayedAt ?? 0)
      recent.set(sourcePath, { sourcePath, lastPlayedAt })
      const old = played.get(sourcePath)
      if (Number.isSafeInteger(row.count) && row.count > 0) {
        played.set(sourcePath, {
          sourcePath,
          lastPlayedAt: Math.max(lastPlayedAt, old?.lastPlayedAt ?? 0),
          playCount: Math.max(row.count, old?.playCount ?? 0),
        })
      }
    } else if (Number.isSafeInteger(row.count) && row.count > 0) {
      stats = true
      const old = played.get(sourcePath)
      const fallbackTs = old?.lastPlayedAt ?? Date.now()
      played.set(sourcePath, {
        sourcePath,
        lastPlayedAt: fallbackTs,
        playCount: Math.max(row.count, old?.playCount ?? 0),
      })
    }
  }

  const mappedSettings = mapPowerampSettings(data)
  const values: Record<string, string> = { ...mappedSettings.values }

  if (positions.size) {
    const key = 'spmusic.library.positions.v1'
    values[key] = JSON.stringify({ ...Object.fromEntries(positions), ...JSON.parse(localStorage.getItem(key) ?? '{}') })
  }
  const old = parseCustomPlaylists(localStorage.getItem(CUSTOM_PLAYLISTS_STORAGE_KEY))
  if (lists.size) {
    const merged = new Map(old.map(p => [p.sourcePath, p]))
    for (const list of lists.values()) merged.set(list.sourcePath, list)
    values[CUSTOM_PLAYLISTS_STORAGE_KEY] = JSON.stringify({ version: 1, playlists: [...merged.values()] })
  }
  if (stats) {
    const encode = (items: unknown[]) => JSON.stringify({ version: 1, entries: items })
    values[MOST_PLAYED_STORAGE_KEY] = encode([...played.values()])
    values[RECENTLY_PLAYED_STORAGE_KEY] = encode([...recent.values()])
    values[TRACK_RATINGS_STORAGE_KEY] = encode(Object.entries(ratings).map(([trackId, rating]) => ({ trackId, rating })))
  }
  if (bookmarkAdded > 0) {
    values[BOOKMARKS_STORAGE_KEY] = JSON.stringify({ version: 1, entries: nextBookmarks })
  }

  const streams = streamsByUrl.size ? [...streamsByUrl.values()] : undefined
  const covers = matchCovers(data, library, lists.size ? [...lists.values()] : old)

  const { unsupported, conflicts, reused, skipped, extraReverb } = mappedSettings.counts
  const unavailable = [...lists.values()].reduce((sum, list) => sum + list.tracks.filter(t => !t.available).length, 0)
  const summaryParts = [
    `Poweramp · ${lists.size} 张歌单，${entries} 个条目。匹配 ${matched.size} 首，未匹配 ${missed.size} 首。`,
    streams?.length ? `网络流 ${streams.length} 条。` : '',
    bookmarkAdded ? `书签 ${bookmarkAdded} 条。` : '',
    unavailable ? '保留不可用歌单条目 ' + unavailable + ' 个。' : '',
    positions.size ? `${positions.size} 条进度将保存，续播仍受时长门槛限制。` : '',
    data.covers.length || data.skipped ? `匹配封面 ${covers.length}/${data.covers.length + data.skipped} 张，保留已有封面。` : '',
    mappedSettings.counts.settings ? `映射设置 ${mappedSettings.counts.settings} 项。` : '',
    mappedSettings.counts.audioPrefs ? `音频设置 ${mappedSettings.counts.audioPrefs} 项。` : '',
    mappedSettings.counts.eqPresets ? `均衡器预设 ${mappedSettings.counts.eqPresets} 个。` : '',
    mappedSettings.counts.reverbPresets ? `混响预设 ${mappedSettings.counts.reverbPresets} 个。` : '',
    unsupported ? '未支持的偏好键 ' + unsupported + ' 个。' : '',
    reused ? '复用已有预设 ' + reused + ' 个。' : '',
    conflicts ? '同名不同参数另存 ' + conflicts + ' 个。' : '',
    skipped ? '跳过无效预设 ' + skipped + ' 个。' : '',
    extraReverb ? extraReverb + ' 个混响预设仅应用前 7 项参数。' : '',
    data.settingsFailed ? '设置和均衡器预设解密失败或格式不受支持，已跳过。' : '',
  ]
  return { values, streams, covers, summary: summaryParts.join('') }
}

function partsOriginal(path: string) {
  return normalizeAudioSourcePath(path).split('/').pop() || path
}
