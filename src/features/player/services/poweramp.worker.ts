import { unzipSync } from 'fflate'
import initSqlJs from 'sql.js'
import wasm from 'sql.js/dist/sql-wasm.wasm?url'
import type { PowerampCover, PowerampData, PowerampEqPresetRow, PowerampPref, PowerampReverbPresetRow } from './poweramp'

const SQLITE_MAGIC = new Uint8Array([
  0x53, 0x51, 0x4c, 0x69, 0x74, 0x65, 0x20, 0x66,
  0x6f, 0x72, 0x6d, 0x61, 0x74, 0x20, 0x33, 0x00,
])
const SETTINGS_PREFIX = 'com.maxmpz.audioplayer.settings|'
const SETTINGS_IV = new Uint8Array([12, 241, 214, 24, 24, 241, 107, 51, 235, 104, 120, 245, 32, 2, 250, 184])
const SETTINGS_PASSWORD = new TextEncoder().encode('A1094Settings%X|||XsettingsX')
const MAX_UNCOMPRESSED = 64 * 1024 * 1024

function startsWith(bytes: Uint8Array, prefix: Uint8Array): boolean {
  if (bytes.length < prefix.length) return false
  for (let i = 0; i < prefix.length; i++) if (bytes[i] !== prefix[i]) return false
  return true
}

function isZip(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04
}

function decodeBase64(text: string): Uint8Array {
  const clean = text.replace(/\s+/g, '')
  const binary = atob(clean)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i)
  return out
}

function concatBytes(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const total = parts.reduce((sum, part) => sum + part.length, 0)
  const out = new Uint8Array(new ArrayBuffer(total))
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

async function sha1(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await crypto.subtle.digest('SHA-1', bytes))
}

async function derivePowerampKey(password: Uint8Array, salt: Uint8Array, rounds = 8, keyLength = 32): Promise<Uint8Array<ArrayBuffer>> {
  const out = new Uint8Array(new ArrayBuffer(keyLength))
  let offset = 0
  let previous: Uint8Array | null = null
  while (offset < keyLength) {
    const input = previous ? concatBytes(previous, password, salt) : concatBytes(password, salt)
    let digest = await sha1(input)
    for (let i = 1; i < rounds; i++) digest = await sha1(digest)
    const take = Math.min(digest.length, keyLength - offset)
    out.set(digest.subarray(0, take), offset)
    offset += take
    previous = digest
  }
  return out
}

function extractSqliteFromZip(bytes: Uint8Array): Uint8Array | null {
  let size = 0
  const inner = unzipSync(bytes, {
    filter(entry) {
      if (entry.originalSize > MAX_UNCOMPRESSED) return false
      size += entry.originalSize
      return size <= MAX_UNCOMPRESSED
    },
  })
  for (const value of Object.values(inner)) {
    if (startsWith(value, SQLITE_MAGIC)) return value
  }
  return null
}

async function decryptSettingsExport(raw: Uint8Array): Promise<Uint8Array | null> {
  if (startsWith(raw, SQLITE_MAGIC)) return raw
  if (isZip(raw)) return extractSqliteFromZip(raw)
  const text = new TextDecoder('utf-8', { fatal: false }).decode(raw).trim()
  if (!text) return null
  const ciphertext = new Uint8Array(decodeBase64(text))
  if (!ciphertext.length || ciphertext.length % 16 !== 0) return null
  // Poweramp's native init_obf reads the first 8 bytes of IV as salt via lua_rawgeti(L, 1, i).
  const keyBytes = await derivePowerampKey(SETTINGS_PASSWORD, SETTINGS_IV.subarray(0, 8), 8, 32)
  const cryptoKey = await crypto.subtle.importKey('raw', keyBytes, { name: 'AES-CBC' }, false, ['decrypt'])
  const plainBuf = await crypto.subtle.decrypt({ name: 'AES-CBC', iv: SETTINGS_IV }, cryptoKey, ciphertext)
  const plainText = new TextDecoder('utf-8').decode(plainBuf)
  if (!plainText.startsWith(SETTINGS_PREFIX)) return null
  const inner = decodeBase64(plainText.slice(SETTINGS_PREFIX.length))
  if (startsWith(inner, SQLITE_MAGIC)) return inner
  if (isZip(inner)) return extractSqliteFromZip(inner)
  return null
}

function coverKind(folder: string): PowerampCover['kind'] | null {
  switch (folder.toLowerCase()) {
    case 'selected_playlist': return 'playlist'
    case 'selected_aa': return 'aa'
    case 'album_art': return 'album_art'
    case 'selected_artist': return 'artist'
    case 'selected_composer': return 'composer'
    case 'selected_genre': return 'genre'
    default: return null
  }
}

async function readSettingsDb(SQL: Awaited<ReturnType<typeof initSqlJs>>, dbBytes: Uint8Array) {
  const db = new SQL.Database(dbBytes)
  const prefs: PowerampPref[] = []
  const eqPresets: PowerampEqPresetRow[] = []
  const reverbPresets: PowerampReverbPresetRow[] = []
  try {
    db.run('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON;')
    const rows = (sql: string) => db.exec(sql)[0]?.values ?? []
    const tables = new Set(rows("SELECT name FROM sqlite_master WHERE type='table'").map(r => String(r[0])))
    if (tables.has('prefs')) {
      const cols = new Set(rows("PRAGMA table_info('prefs')").map(r => String(r[1])))
      if (cols.has('name') && cols.has('value')) {
        const fileCol = cols.has('file') ? 'file' : '1'
        const typeCol = cols.has('type') ? 'type' : "'s'"
        for (const [file, name, type, value] of rows(`SELECT ${fileCol}, name, ${typeCol}, value FROM prefs LIMIT 10000`)) {
          if (typeof name !== 'string' || !name) continue
          prefs.push({
            file: Number(file) || 1,
            name,
            type: typeof type === 'string' ? type : 's',
            value: value === null || value === undefined ? '' : String(value),
          })
        }
      }
    }
    if (tables.has('eq_presets')) {
      const cols = new Set(rows("PRAGMA table_info('eq_presets')").map(r => String(r[1])))
      const pick = (name: string) => cols.has(name) ? name : 'NULL'
      const sql = `SELECT ${['_id', 'preset', '_data', 'name', 'data_blob', 'parametric', 'sort'].map(pick).join(',')} FROM eq_presets LIMIT 1000`
      for (const [id, preset, data, name, blob, parametric, sort] of rows(sql)) {
        if (typeof name !== 'string' || !name.trim()) continue
        eqPresets.push({
          id: Number(id) || 0,
          preset: Number(preset) || 0,
          data: typeof data === 'string' ? data : '',
          name: name.trim(),
          blob: blob instanceof Uint8Array ? new Uint8Array(blob) : null,
          parametric: Number(parametric) === 1,
          sort: Number(sort) || 0,
        })
      }
    }
    if (tables.has('reverb_presets')) {
      const cols = new Set(rows("PRAGMA table_info('reverb_presets')").map(r => String(r[1])))
      if (cols.has('name') && cols.has('_data')) {
        const idCol = cols.has('_id') ? '_id' : '0'
        for (const [id, data, name] of rows(`SELECT ${idCol}, _data, name FROM reverb_presets LIMIT 500`)) {
          if (typeof name !== 'string' || !name.trim() || typeof data !== 'string') continue
          reverbPresets.push({ id: Number(id) || 0, data, name: name.trim() })
        }
      }
    }
  } finally {
    db.close()
  }
  return { prefs, eqPresets, reverbPresets }
}

async function read(bytes: Uint8Array): Promise<PowerampData> {
  let hasSettings = false, size = 0, skipped = 0
  const seen = new Set<string>()
  const archive = unzipSync(bytes, { filter(entry) {
    const isSettings = entry.name === 'settings-export'
    const isLists = entry.name === 'lists-export'
    if (isSettings) hasSettings = true
    const isCover = /^(selected_(aa|playlist|artist|composer|genre)|album_art)\/[^/\\]+\.(jpe?g|png|webp)$/i.test(entry.name)
    if (!isSettings && !isLists && !isCover) return false
    if (seen.has(entry.name)) throw Error('备份存在重复条目')
    seen.add(entry.name)
    if (isCover && (entry.originalSize > 8 * 1024 * 1024 || seen.size > 4002)) { skipped++; return false }
    size += entry.originalSize
    if (size > MAX_UNCOMPRESSED) throw Error('解压后的备份内容超过 64 MB')
    return true
  } })

  const covers: PowerampCover[] = []
  for (const [path, content] of Object.entries(archive)) {
    if (path === 'lists-export' || path === 'settings-export') continue
    const slash = path.indexOf('/')
    const folder = path.slice(0, slash)
    const file = path.slice(slash + 1)
    const kind = coverKind(folder)
    if (!kind) { skipped++; continue }
    const lower = file.toLowerCase()
    const mime = lower.endsWith('.png') ? 'image/png' : lower.endsWith('.webp') ? 'image/webp' : 'image/jpeg'
    const image = new Blob([new Uint8Array(content)], { type: mime })
    try {
      const bitmap = await createImageBitmap(image)
      const pixels = bitmap.width * bitmap.height
      bitmap.close()
      if (pixels > 25000000) { skipped++; continue }
      covers.push({ kind, name: file.replace(/\.[^.]+$/, ''), image })
    } catch { skipped++ }
  }

  let settingsFailed = false
  let prefs: PowerampPref[] = []
  let eqPresets: PowerampEqPresetRow[] = []
  let reverbPresets: PowerampReverbPresetRow[] = []

  const needsSql = Boolean(archive['lists-export'] || archive['settings-export'])
  const SQL = needsSql ? await initSqlJs({ locateFile: () => wasm }) : null

  if (hasSettings && archive['settings-export'] && SQL) {
    try {
      const dbBytes = await decryptSettingsExport(archive['settings-export'])
      if (!dbBytes) settingsFailed = true
      else {
        const parsed = await readSettingsDb(SQL, dbBytes)
        prefs = parsed.prefs
        eqPresets = parsed.eqPresets
        reverbPresets = parsed.reverbPresets
      }
    } catch {
      settingsFailed = true
    }
  } else if (hasSettings && !archive['settings-export']) {
    settingsFailed = true
  }

  const base = {
    covers,
    skipped,
    hasSettings,
    settingsFailed,
    prefs,
    eqPresets,
    reverbPresets,
  }
  if (!archive['lists-export'] || !SQL) return { ...base, lists: [], tracks: [] }

  const db = new SQL.Database(archive['lists-export'])
  try {
    db.run('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON;')
    const rows = (sql: string) => db.exec(sql)[0]?.values ?? []
    if (rows("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('tracks','playlists')").length !== 2)
      throw Error('Poweramp 数据表不完整')
    const lists = rows('SELECT _id,name FROM playlists ORDER BY _id LIMIT 5001')
    const columns = new Set(rows("PRAGMA table_info('tracks')").map(row => String(row[1])))
    const optional = [
      'rating', 'played_at', 'played_fully_at', 'played_times', 'total_played_times',
      'last_pos', 'export_type', 'file_type', 'readable_name',
    ].map(key => columns.has(key) ? key : 'NULL')
    const tracks = rows('SELECT playlist_id,path,' + optional.join(',') + ' FROM tracks ORDER BY _id LIMIT 100001')
    if (lists.length > 5000 || tracks.length > 100000) throw Error('备份条目过多')
    return {
      ...base,
      lists: lists.map(([id, name]) => ({ id: Number(id), name: String(name) })),
      tracks: tracks.map(([list, path, rating, time, fullyAt, count, total, position, exportType, fileType, readableName]) => {
        if (typeof path !== 'string' || !path || path.includes('\0')) throw Error('无效的歌曲路径')
        const rawList = list === null ? null : Number(list)
        const rawFileType = fileType === null ? null : Number(fileType)
        const rawExportType = exportType === null ? null : Number(exportType)
        const resolvedType = rawExportType !== null && Number.isInteger(rawExportType) && rawExportType >= 1 && rawExportType <= 4
          ? rawExportType
          : rawFileType === 23 || /^https?:\/\//i.test(path)
            ? 2
            : rawList !== null ? 1 : 3
        return {
          list: rawList,
          path,
          readableName: typeof readableName === 'string' && readableName.trim() ? readableName.trim() : undefined,
          fileType: rawFileType,
          exportType: resolvedType as 1 | 2 | 3 | 4,
          rating: Number(rating) || 0,
          time: Number(time) || 0,
          playedFullyAt: Number(fullyAt) || 0,
          count: Math.max(Number(count) || 0, Number(total) || 0),
          position: Number(position) || 0,
        }
      }),
    }
  } finally { db.close() }
}

self.onmessage = async ({ data }) => {
  try { self.postMessage({ result: await read(data) }) }
  catch (error) { self.postMessage({ error: String(error) }) }
}
