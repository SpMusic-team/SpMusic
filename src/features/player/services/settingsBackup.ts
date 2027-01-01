import { invoke, isTauri } from '@tauri-apps/api/core'
import { unzipSync, zipSync, type Zippable } from 'fflate'
import {
  getGlobalShortcutSettings,
  updateGlobalShortcutSettings,
} from '@/features/shortcuts/services/globalShortcutCommands'
import {
  shortcutActions,
  validateShortcutBindings,
  type ShortcutBindings,
} from '@/features/shortcuts/model/globalShortcuts'
import { choices, type Choice } from '../hooks/artChoices'
import { getLibraryFolders, getLibraryStreams, replaceLibraryFolders, type RootSelection } from './audioCommands'
import { devices, outputAdvanced } from '../components/audioPages'
import { defaults, readEqualizer, storageKey as eq } from '../model/equalizer'
import { parseCustomPlaylists } from '../model/customPlaylistsStorage'
import { sanitizeDesktopLyricsPreferences } from '../model/desktopLyricsPreferences'
import { mergePowerampPresets, parsePowerampEqJson } from './powerampEq'
import { applyNetworkValues } from './networkSettings'
import { type BackupLibrary, powerampBackup, readPoweramp, resolvePositionDurations } from './poweramp'

const audio = 'spmusic.audio.v1'
const library = 'spmusic.library.preferences.v1'
const network = 'spmusic.network.v1'
const shared = new Set([audio, library, network, eq])

const keys: Record<string, string[]> = {
  设置: [
    'app.language.v1',
    'app-update.auto-check.v1',
    'player.settings-preferences.v1',
    'player.startup-page.v1',
    'player.rating-mode.v1',
    'player.playlist-controller-mode.v1',
    'player.shuffle-mode.v1',
    'player.repeat-mode.v1',
    'player.visualization.v1',
    'player.recent-settings.v1',
    'long-tracks.min-duration-ms.v1',
    'settings-live-preview.v1',
    'selection.position.播放列表',
    'selection.position.队列',
    'selection.position.下一首播放',
  ],
  音乐文件夹的选择: [],
  均衡器预设: ['autoeq.dismissed'],
  混响效果预设: [],
  其它音频处理设置: [],
  音频输出选项: [],
  桌面歌词: ['desktop-lyrics.v1'],
  全局快捷键: [],
  主题: ['appearance.v2', 'recent-colors.v1', 'plugins.accents.v1'],
  自定义字体: [],
  专辑封面设置: ['art.high'],
  封面图片: [],
  自建播放列表: ['custom-playlists.v1', 'playlist.aliases.v1'],
  流: [],
  评分与音频统计信息: ['track-ratings.v1', 'most-played.v1', 'recently-played.v1', 'library-added-times.v1'],
  书签: ['bookmarks.v1'],
  列表存储选项: [
    'library.positions.v1',
    'library.sidebar.folders-pinned.v1',
    'library.sidebar.category-pins.v1',
    'song-manual-order.v1',
    'bookmarks.title-only.v1',
    'search.categories.v1',
  ],
  播放队列与会话: ['library-queue.v1', 'player.session.v1', 'player.session.position.v1'],
  搜索历史: ['search.history.v1', 'search.query.v1'],
}

const desktopOnlyGroups = new Set(['音乐文件夹的选择', '流', '全局快捷键', '自定义字体'])
export const options = () => Object.keys(keys).filter(k => isTauri() || !desktopOnlyGroups.has(k))

function category(key: string, field = '') {
  if (key === eq) {
    if (['curve', 'fallback', 'bank', 'auto', 'locked', 'eq'].includes(field)) return '均衡器预设'
    if (['room', 'rooms', 'reverb'].includes(field)) return '混响效果预设'
    if (['mix', 'tone', 'limiter'].includes(field)) return '其它音频处理设置'
    return
  }
  if (shared.has(key)) {
    const page = field.split('/')[0]
    if (page === '专辑封面') return '专辑封面设置'
    if ([...devices, '音频输出', outputAdvanced].includes(page)) return '音频输出选项'
    return key === audio ? '其它音频处理设置' : '设置'
  }
  if (!key.startsWith('spmusic.')) return
  const name = key.slice(8)
  if (/^[a-z0-9-]+\.(layout-level|options|sort|root-list-options|list-options)\.v[12]$/.test(name)) return '列表存储选项'
  return Object.keys(keys).find(group => keys[group].includes(name))
}

type Stream = { url: string; title?: string }
type CloseBehavior = 'minimizeToTray' | 'exit'
type DesktopBackup = { closeBehavior?: CloseBehavior; lowMemory?: boolean }
type BackupCoverMeta = { key: string; members?: string[]; file?: string; mime?: string; clear?: boolean }
type BackupFontMeta = { id: string; family: string; fileName: string; format: string; sizeBytes: number }
type RestoreFontPayload = BackupFontMeta & { bytes: Uint8Array }
type CustomFontEntry = BackupFontMeta

type BackupPayload = {
  values: Record<string, string>
  roots?: RootSelection[]
  streams?: Stream[]
  shortcuts?: ShortcutBindings
  desktop?: DesktopBackup
  covers?: BackupCoverMeta[]
  fonts?: BackupFontMeta[]
}
type Backup = BackupPayload & {
  coverChoices?: Choice[]
  coverOverwrite?: boolean
  fontPayloads?: RestoreFontPayload[]
}

const limit = 128 * 1024 * 1024
const maxCoverBytes = 8 * 1024 * 1024
const maxCoverPixels = 25_000_000
const maxFontBytes = 32 * 1024 * 1024
const encoder = new TextEncoder()
const decoder = new TextDecoder()

function check(ok: unknown): asserts ok {
  if (!ok) throw Error('备份数据无效或版本不支持，未导入')
}
function record(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}
function isZip(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04
}
function extForMime(mime: string): string {
  const lower = mime.toLowerCase()
  if (lower.includes('png')) return 'png'
  if (lower.includes('webp')) return 'webp'
  if (lower.includes('gif')) return 'gif'
  return 'jpg'
}
function safeId(id: string): boolean {
  return /^[A-Za-z0-9_-]{1,96}$/.test(id)
}
function safeFontFileName(name: string): boolean {
  return name.length > 0 && name.length <= 160 && !name.includes('/') && !name.includes('\\')
    && !name.includes('..') && !name.includes('\0') && /\.(ttf|otf|woff2)$/i.test(name)
}

function fields(key: string, raw: string) {
  const data = JSON.parse(raw)
  check(record(data))
  for (const [name, value] of Object.entries(data)) {
    check(category(key, name) && !['__proto__', 'constructor', 'prototype'].includes(name))
    if (key !== eq) check(['string', 'number', 'boolean'].includes(typeof value))
  }
  return data
}
function select(values: Record<string, string>, groups: string[]) {
  const result: Record<string, string> = {}
  for (const [key, raw] of Object.entries(values)) {
    if (shared.has(key)) {
      const selected = Object.entries(fields(key, raw)).filter(([name]) => groups.includes(category(key, name)!))
      if (selected.length) result[key] = JSON.stringify(Object.fromEntries(selected))
    } else if (groups.includes(category(key)!)) result[key] = raw
  }
  return result
}

function triggerDownload(blob: Blob) {
  const a = document.createElement('a')
  a.download = 'SpMusic.spmusic-backup'
  a.href = URL.createObjectURL(blob)
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 30000)
}

export async function exportBackup(groups: string[]) {
  const storage: Record<string, string> = {}
  for (const key of Object.keys(localStorage)) {
    if (category(key) || shared.has(key)) storage[key] = localStorage.getItem(key)!
  }
  storage[eq] = JSON.stringify(readEqualizer())
  if (isTauri() && groups.some(g => ['其它音频处理设置', '音频输出选项'].includes(g))) {
    storage[audio] = JSON.stringify(await invoke('audio_preferences'))
  }

  const backup: BackupPayload = { values: select(storage, groups) }
  const zipEntries: Zippable = {}
  let hasBinary = false

  if (groups.includes('音乐文件夹的选择')) backup.roots = (await getLibraryFolders()).roots
  if (groups.includes('流')) {
    backup.streams = (await getLibraryStreams()).tracks.map(t => ({ url: t.sourcePath, title: t.title }))
  }
  if (isTauri() && groups.includes('全局快捷键')) {
    const shortcutSettings = await getGlobalShortcutSettings()
    backup.shortcuts = shortcutSettings.bindings
  }
  if (isTauri() && groups.includes('设置')) {
    const desktop: DesktopBackup = {}
    try {
      const closeInfo = await invoke<{ closeBehavior?: unknown } | null>('window_close_behavior_get')
      if (closeInfo?.closeBehavior === 'minimizeToTray' || closeInfo?.closeBehavior === 'exit') {
        desktop.closeBehavior = closeInfo.closeBehavior
      }
    } catch { /* Optional on unsupported platforms. */ }
    try {
      const memInfo = await invoke<{ lowMemory?: unknown } | null>('get_webview_memory_mode')
      if (typeof memInfo?.lowMemory === 'boolean') {
        desktop.lowMemory = memInfo.lowMemory
      }
    } catch { /* Optional on unsupported platforms. */ }
    if (Object.keys(desktop).length) backup.desktop = desktop
  }
  if (groups.includes('封面图片')) {
    const savedChoices = await choices()
    if (savedChoices.length) {
      const meta: BackupCoverMeta[] = []
      for (let i = 0; i < savedChoices.length; i++) {
        const item = savedChoices[i]
        if (item.image === null) {
          meta.push({ key: item.key, ...(item.members ? { members: item.members } : {}), clear: true })
          continue
        }
        const bytes = new Uint8Array(await item.image.arrayBuffer())
        if (!bytes.length || bytes.length > maxCoverBytes) continue
        const mime = item.image.type || 'image/jpeg'
        const file = `covers/${i}.${extForMime(mime)}`
        zipEntries[file] = [bytes, { level: 0 }]
        meta.push({ key: item.key, ...(item.members ? { members: item.members } : {}), file, mime })
      }
      if (meta.length) {
        backup.covers = meta
        hasBinary = true
      }
    }
  }
  if (isTauri() && groups.includes('自定义字体')) {
    const fontList = await invoke<CustomFontEntry[]>('fonts_list_custom')
    if (fontList.length) {
      const meta: BackupFontMeta[] = []
      for (const entry of fontList) {
        if (!safeId(entry.id) || !safeFontFileName(entry.fileName)) continue
        const raw = await invoke<ArrayBuffer>('fonts_read_custom_bytes', { id: entry.id })
        const bytes = new Uint8Array(raw)
        if (!bytes.length || bytes.length > maxFontBytes) continue
        zipEntries[`fonts/${entry.fileName}`] = [bytes, { level: 0 }]
        meta.push({
          id: entry.id,
          family: entry.family,
          fileName: entry.fileName,
          format: entry.format,
          sizeBytes: bytes.length,
        })
      }
      if (meta.length) {
        backup.fonts = meta
        hasBinary = true
      }
    }
  }

  const hasData = Boolean(
    Object.keys(backup.values).length
    || backup.roots
    || backup.streams
    || backup.shortcuts
    || backup.desktop
    || backup.covers?.length
    || backup.fonts?.length,
  )
  if (!hasData) throw Error('所选类别暂无已保存的数据，请选择其他类别')

  if (hasBinary) {
    const manifest = JSON.stringify({ format: 'spmusic', version: 2, ...backup })
    zipEntries['backup.json'] = [encoder.encode(manifest), { level: 6 }]
    const archive = zipSync(zipEntries)
    if (archive.byteLength > limit) throw Error('备份超过 128 MB，请分批导出')
    if (isTauri()) return invoke<boolean>('save_settings_backup_bytes', { bytes: Array.from(archive) })
    triggerDownload(new Blob([archive], { type: 'application/zip' }))
    return true
  }

  const contents = JSON.stringify({ format: 'spmusic', version: 1, ...backup })
  const blob = new Blob([contents], { type: 'application/json' })
  if (blob.size > limit) throw Error('备份超过 128 MB，请分批导出')
  if (isTauri()) return invoke<boolean>('save_settings_backup', { contents })
  triggerDownload(blob)
  return true
}

function validateEntries(key: string, raw: string) {
  const value = JSON.parse(raw)
  check(record(value) && value.version === 1 && Array.isArray(value.entries))
  const text = (item: unknown) => typeof item === 'string' && item.trim().length > 0
  for (const entry of value.entries) {
    check(record(entry))
    if (key === 'spmusic.track-ratings.v1') {
      check(text(entry.trackId) && Number.isInteger(entry.rating) && (entry.rating as number) >= 1 && (entry.rating as number) <= 5)
    } else {
      check(text(entry.sourcePath))
      if (key === 'spmusic.bookmarks.v1') {
        check(text(entry.id) && Number.isSafeInteger(entry.createdAt) && (entry.createdAt as number) > 0
          && Number.isSafeInteger(entry.positionMs) && (entry.positionMs as number) >= 0
          && Number.isSafeInteger(entry.sort) && (entry.sort as number) >= 0)
      } else {
        check(typeof entry.lastPlayedAt === 'number' && Number.isFinite(entry.lastPlayedAt) && entry.lastPlayedAt > 0)
        if (key === 'spmusic.most-played.v1') {
          check(Number.isSafeInteger(entry.playCount) && (entry.playCount as number) > 0)
        }
      }
    }
  }
}

function validateQueue(raw: string) {
  const value = JSON.parse(raw)
  check(record(value) && value.version === 1 && Array.isArray(value.entries))
  for (const entry of value.entries) {
    check(record(entry) && typeof entry.entryId === 'string' && entry.entryId.length > 0
      && typeof entry.sourcePath === 'string' && entry.sourcePath.length > 0
      && record(entry.descriptor) && typeof entry.descriptor.id === 'string' && entry.descriptor.id.length > 0
      && entry.descriptor.sourcePath === entry.sourcePath
      && typeof entry.descriptor.fileName === 'string'
      && typeof entry.descriptor.available === 'boolean'
      && Number.isSafeInteger(entry.createdAt) && (entry.createdAt as number) > 0
      && (entry.playedAt === null || (Number.isSafeInteger(entry.playedAt) && (entry.playedAt as number) >= (entry.createdAt as number))))
  }
}

function validateSession(raw: string) {
  const value = JSON.parse(raw)
  check(record(value) && value.version === 1
    && typeof value.sourcePath === 'string' && value.sourcePath.length > 0
    && record(value.playlist)
    && ['folder', 'm3u8', 'custom', 'streams'].includes(String(value.playlist.sourceKind))
    && typeof value.playlist.sourcePath === 'string' && value.playlist.sourcePath.length > 0
    && typeof value.positionMs === 'number' && Number.isFinite(value.positionMs) && value.positionMs >= 0
    && typeof value.wasPlaying === 'boolean' && typeof value.wasPaused === 'boolean'
    && !(value.wasPlaying && value.wasPaused)
    && typeof value.queueOpen === 'boolean'
    && typeof value.volume === 'number' && Number.isFinite(value.volume) && value.volume >= 0 && value.volume <= 100)
}

function validateSessionPosition(raw: string) {
  const value = JSON.parse(raw)
  check(record(value) && value.version === 1
    && typeof value.sourcePath === 'string' && value.sourcePath.length > 0
    && typeof value.playlistSourcePath === 'string' && value.playlistSourcePath.length > 0
    && typeof value.positionMs === 'number' && Number.isFinite(value.positionMs) && value.positionMs >= 0)
}

export function validateStandaloneValue(key: string, raw: string) {
  if (key === 'spmusic.custom-playlists.v1') {
    parseCustomPlaylists(raw)
    return
  }
  if (/\.(bookmarks|track-ratings|most-played|recently-played)\.v1$/.test(key)) {
    validateEntries(key, raw)
    return
  }
  if (key === 'spmusic.desktop-lyrics.v1') {
    const parsed = JSON.parse(raw)
    check(record(parsed))
    sanitizeDesktopLyricsPreferences(parsed)
    return
  }
  if (key === 'spmusic.library-queue.v1') {
    validateQueue(raw)
    return
  }
  if (key === 'spmusic.player.session.v1') {
    validateSession(raw)
    return
  }
  if (key === 'spmusic.player.session.position.v1') {
    validateSessionPosition(raw)
    return
  }
  if (key === 'spmusic.search.history.v1') {
    const parsed = JSON.parse(raw)
    check(Array.isArray(parsed) && parsed.length <= 100 && parsed.every(item => typeof item === 'string'))
    return
  }
  if (key === 'spmusic.search.query.v1') {
    check(raw.length <= 1024)
    return
  }
  if (/\.(layout-level)\.v[12]$/.test(key)) {
    check(/^\d+$/.test(raw))
    return
  }
  if (key === 'spmusic.streams.sort.v1') {
    check(raw.trim().length > 0 && raw.length <= 64)
    return
  }
  if (/\.sort\.v[12]$/.test(key)) {
    const parsed = JSON.parse(raw)
    check(typeof parsed === 'string' || record(parsed))
    return
  }
  if (key === 'spmusic.song-manual-order.v1' || key === 'spmusic.library.positions.v1' || key === 'spmusic.playlist.aliases.v1') {
    check(record(JSON.parse(raw)))
    return
  }
  if (key === 'spmusic.library.sidebar.category-pins.v1' || key === 'spmusic.search.categories.v1'
    || key === 'spmusic.library-added-times.v1' || key === 'spmusic.player.recent-settings.v1'
    || key === 'spmusic.recent-colors.v1' || key === 'spmusic.autoeq.dismissed') {
    const parsed = JSON.parse(raw)
    check(Array.isArray(parsed) || record(parsed))
    return
  }
  if (key === 'spmusic.plugins.accents.v1') {
    check(record(JSON.parse(raw)) || Array.isArray(JSON.parse(raw)))
    return
  }
  if (/\.(appearance|settings-preferences|options|list-options|root-list-options|visualization)\.v\d$/.test(key)) {
    check(record(JSON.parse(raw)))
  }
}

function validateShortcuts(raw: unknown): ShortcutBindings {
  check(record(raw))
  const bindings: Record<string, string | null> = {}
  for (const action of shortcutActions) {
    const val = raw[action]
    check(val === null || typeof val === 'string')
    bindings[action] = val
  }
  check(validateShortcutBindings(bindings as ShortcutBindings).length === 0)
  return bindings as ShortcutBindings
}

function validateDesktop(raw: unknown): DesktopBackup {
  check(record(raw))
  const desktop: DesktopBackup = {}
  if (raw.closeBehavior !== undefined) {
    check(raw.closeBehavior === 'minimizeToTray' || raw.closeBehavior === 'exit')
    desktop.closeBehavior = raw.closeBehavior
  }
  if (raw.lowMemory !== undefined) {
    check(typeof raw.lowMemory === 'boolean')
    desktop.lowMemory = raw.lowMemory
  }
  return desktop
}

function eqJsonBackup(raw: string): { values: Record<string, string>; summary: string } {
  const imported = parsePowerampEqJson(raw)
  check(imported.length > 0)
  const current = readEqualizer()
  const { added, resolved, reused, conflicts } = mergePowerampPresets(current.bank, imported)
  return {
    values: { [eq]: JSON.stringify({ bank: [...added, ...current.bank], curve: resolved[0] }) },
    summary: `均衡器预设 JSON · 新增 ${added.length} 个，复用 ${reused} 个，同名另存 ${conflicts} 个。`,
  }
}

async function readSpMusicZip(bytes: Uint8Array): Promise<Backup & { format?: string; version?: number }> {
  let totalSize = 0
  const seen = new Set<string>()
  const archive = unzipSync(bytes, {
    filter(entry) {
      if (seen.has(entry.name)) throw Error('备份存在重复条目')
      seen.add(entry.name)
      totalSize += entry.originalSize
      if (totalSize > limit) throw Error('解压后的备份内容超过 128 MB')
      return entry.name === 'backup.json'
        || /^covers\/\d+\.(jpe?g|png|webp|gif)$/i.test(entry.name)
        || /^fonts\/[^/\\]+\.(ttf|otf|woff2)$/i.test(entry.name)
    },
  })
  const manifestBytes = archive['backup.json']
  check(manifestBytes)
  const parsed = JSON.parse(decoder.decode(manifestBytes))
  check(record(parsed) && parsed.format === 'spmusic' && parsed.version === 2 && record(parsed.values))

  const coverChoices: Choice[] = []
  if (parsed.covers !== undefined) {
    check(Array.isArray(parsed.covers) && parsed.covers.length <= 2000)
    for (const entry of parsed.covers) {
      check(record(entry) && typeof entry.key === 'string' && entry.key.length > 0)
      const members = entry.members === undefined ? undefined : entry.members
      if (members !== undefined) {
        check(Array.isArray(members) && members.every(m => typeof m === 'string'))
      }
      if (entry.clear === true) {
        coverChoices.push({ key: entry.key, ...(members ? { members: members as string[] } : {}), image: null })
        continue
      }
      check(typeof entry.file === 'string' && /^covers\/\d+\.(jpe?g|png|webp|gif)$/i.test(entry.file))
      const raw = archive[entry.file]
      check(raw && raw.byteLength > 0 && raw.byteLength <= maxCoverBytes)
      const mime = typeof entry.mime === 'string' && /^image\/(jpeg|png|webp|gif)$/i.test(entry.mime)
        ? entry.mime
        : entry.file.toLowerCase().endsWith('.png')
          ? 'image/png'
          : entry.file.toLowerCase().endsWith('.webp')
            ? 'image/webp'
            : entry.file.toLowerCase().endsWith('.gif')
              ? 'image/gif'
              : 'image/jpeg'
      const blob = new Blob([new Uint8Array(raw)], { type: mime })
      const bitmap = await createImageBitmap(blob)
      const pixels = bitmap.width * bitmap.height
      bitmap.close()
      check(pixels > 0 && pixels <= maxCoverPixels)
      coverChoices.push({ key: entry.key, ...(members ? { members: members as string[] } : {}), image: blob })
    }
  }

  const fontPayloads: RestoreFontPayload[] = []
  if (parsed.fonts !== undefined) {
    check(Array.isArray(parsed.fonts) && parsed.fonts.length <= 64)
    for (const entry of parsed.fonts) {
      check(record(entry)
        && typeof entry.id === 'string' && safeId(entry.id)
        && typeof entry.family === 'string' && entry.family.trim().length > 0
        && typeof entry.fileName === 'string' && safeFontFileName(entry.fileName)
        && typeof entry.format === 'string')
      const raw = archive[`fonts/${entry.fileName}`]
      check(raw && raw.byteLength > 0 && raw.byteLength <= maxFontBytes)
      fontPayloads.push({
        id: entry.id,
        family: entry.family,
        fileName: entry.fileName,
        format: entry.format,
        sizeBytes: raw.byteLength,
        bytes: raw,
      })
    }
  }

  return {
    ...(parsed as BackupPayload & { format?: string; version?: number }),
    coverChoices,
    coverOverwrite: true,
    fontPayloads,
  }
}

export async function previewBackup(file: File, tracks: () => BackupLibrary) {
  if (file.size > limit) throw Error('备份文件超过 128 MB')
  const poweramp = /\.poweramp-backup$/i.test(file.name)
  const isJsonEq = !poweramp && /\.json$/i.test(file.name)
  const source = poweramp ? await readPoweramp(file) : null
  const snapshot = source && tracks()
  const warning = source && snapshot && isTauri() ? await resolvePositionDurations(source, snapshot) : ''
  const plan = source && snapshot ? powerampBackup(source, snapshot) : null
  const jsonText = isJsonEq ? await file.text() : null
  const jsonPlan = jsonText !== null ? eqJsonBackup(jsonText) : null

  let spmusicData: (Backup & { format?: string; version?: number }) | null = null
  if (!plan && !jsonPlan) {
    const rawBytes = new Uint8Array(await file.arrayBuffer())
    if (isZip(rawBytes)) {
      spmusicData = await readSpMusicZip(rawBytes)
    } else {
      const parsed = JSON.parse(decoder.decode(rawBytes))
      check(record(parsed) && parsed.format === 'spmusic' && parsed.version === 1 && record(parsed.values))
      spmusicData = parsed as Backup & { format?: string; version?: number }
    }
  }

  const data: Backup & { format?: string; version?: number } = plan ?? jsonPlan ?? spmusicData!
  check(record(data) && record(data.values))

  const groups = new Set<string>()
  for (const [key, raw] of Object.entries(data.values)) {
    check(typeof raw === 'string')
    if (shared.has(key)) {
      for (const name of Object.keys(fields(key, raw))) groups.add(category(key, name)!)
      if (key === eq) check(readEqualizer(JSON.stringify({ ...defaults, ...JSON.parse(raw) })) !== defaults)
    } else {
      const group = category(key)
      check(group)
      validateStandaloneValue(key, raw)
      groups.add(group)
    }
  }

  if (data.roots !== undefined) {
    check(Array.isArray(data.roots) && data.roots.every(r => typeof r?.path === 'string' && typeof r.selected === 'boolean'
      && Array.isArray(r.directoryRules) && r.directoryRules.every(rule => typeof rule?.relativePath === 'string' && typeof rule.selected === 'boolean')))
    groups.add('音乐文件夹的选择')
  }
  if (data.streams !== undefined) {
    check(Array.isArray(data.streams) && data.streams.every(s => typeof s?.url === 'string' && /^https?:\/\//i.test(s.url) && (s.title === undefined || typeof s.title === 'string')))
    groups.add('流')
  }
  if (data.shortcuts !== undefined) {
    data.shortcuts = validateShortcuts(data.shortcuts)
    groups.add('全局快捷键')
  }
  if (data.desktop !== undefined) {
    data.desktop = validateDesktop(data.desktop)
    groups.add('设置')
  }
  if (data.coverChoices?.length) groups.add('封面图片')
  if (data.fontPayloads?.length) groups.add('自定义字体')

  const available = options().filter(g => groups.has(g))
  if (plan?.covers.length && !available.includes('封面图片')) available.push('封面图片')
  if (!available.length) throw Error(plan ? plan.summary + '没有可导入的数据。' : '此备份没有可恢复的数据')

  const summaryParts: string[] = []
  if (plan) {
    summaryParts.push(plan.summary + warning)
  } else if (jsonPlan) {
    summaryParts.push(jsonPlan.summary)
  } else {
    summaryParts.push('SpMusic · 将覆盖所选的同名存储项。')
    if (data.roots) summaryParts.push(`目录规则将替换为备份中的 ${data.roots.length} 个根目录。`)
    if (data.streams) summaryParts.push('流按网址合并。')
    if (data.desktop) summaryParts.push('含桌面窗口与内存模式设置。')
    if (data.shortcuts) summaryParts.push('含全局快捷键绑定。')
    if (data.coverChoices?.length) summaryParts.push(`含封面图片 ${data.coverChoices.length} 张。`)
    if (data.fontPayloads?.length) summaryParts.push(`含自定义字体 ${data.fontPayloads.length} 个。`)
    if (groups.has('桌面歌词')) summaryParts.push('含桌面歌词设置。')
    if (groups.has('播放队列与会话')) summaryParts.push('含播放队列与会话。')
    if (groups.has('搜索历史')) summaryParts.push('含搜索历史。')
  }

  return {
    available,
    summary: summaryParts.join(''),
    apply(selected: string[]) {
      if (source && snapshot) {
        const fresh = powerampBackup(source, snapshot)
        return restore({ ...fresh, coverChoices: fresh.covers, coverOverwrite: false }, selected)
      }
      if (jsonText !== null) return restore(eqJsonBackup(jsonText), selected)
      return restore(data, selected)
    },
  }
}

async function restore(data: Backup, groups: string[]) {
  const values = select(data.values, groups)
  const before = new Map<string, string | null>()
  const undo: Array<() => Promise<unknown>> = []

  const folders = groups.includes('音乐文件夹的选择') && data.roots ? await getLibraryFolders() : null
  const oldAudio = isTauri() && values[audio] ? await invoke('audio_preferences') : null
  const oldShortcuts = isTauri() && groups.includes('全局快捷键') && data.shortcuts
    ? (await getGlobalShortcutSettings()).bindings
    : null
  const restoreDesktop = isTauri() && groups.includes('设置') && data.desktop ? data.desktop : null
  let oldCloseBehavior: CloseBehavior | undefined
  let oldLowMemory: boolean | undefined
  if (restoreDesktop?.closeBehavior !== undefined) {
    try {
      const info = await invoke<{ closeBehavior?: unknown } | null>('window_close_behavior_get')
      if (info?.closeBehavior === 'minimizeToTray' || info?.closeBehavior === 'exit') {
        oldCloseBehavior = info.closeBehavior
      }
    } catch { /* Optional on unsupported platforms. */ }
  }
  if (restoreDesktop?.lowMemory !== undefined) {
    try {
      const info = await invoke<{ lowMemory?: unknown } | null>('get_webview_memory_mode')
      if (typeof info?.lowMemory === 'boolean') oldLowMemory = info.lowMemory
    } catch { /* Optional on unsupported platforms. */ }
  }
  const restoreCovers = groups.includes('封面图片') && data.coverChoices?.length ? data.coverChoices : null
  const oldCovers = restoreCovers ? await choices() : null
  const restoreFonts = isTauri() && groups.includes('自定义字体') && data.fontPayloads?.length ? data.fontPayloads : null
  const oldFontIds = restoreFonts ? new Set((await invoke<CustomFontEntry[]>('fonts_list_custom')).map(f => f.id)) : null

  for (const key of Object.keys(values)) {
    const raw = localStorage.getItem(key)
    before.set(key, raw)
    if (shared.has(key)) {
      const current = key === eq ? readEqualizer() : key === audio && oldAudio ? oldAudio : JSON.parse(raw ?? '{}')
      values[key] = JSON.stringify({ ...current, ...JSON.parse(values[key]) })
    }
  }

  try {
    for (const [key, raw] of Object.entries(values)) localStorage.setItem(key, raw)
    if (oldAudio) {
      await invoke('audio_preferences', { values: JSON.parse(values[audio]) })
      undo.push(() => invoke('audio_preferences', { values: oldAudio }))
    }
    if (folders && data.roots) {
      const next = await replaceLibraryFolders({ expectedRevision: folders.revision, roots: data.roots })
      undo.push(() => replaceLibraryFolders({ expectedRevision: next.revision, roots: folders.roots }))
    }
    if (groups.includes('流') && data.streams?.length) {
      await invoke('library_restore_streams', { streams: data.streams })
    }
    if (values[network] && isTauri()) {
      await applyNetworkValues(JSON.parse(values[network]))
    }
    if (restoreDesktop?.closeBehavior !== undefined) {
      await invoke('window_close_behavior_set', { closeBehavior: restoreDesktop.closeBehavior })
      if (oldCloseBehavior !== undefined) {
        const prev = oldCloseBehavior
        undo.push(() => invoke('window_close_behavior_set', { closeBehavior: prev }))
      }
    }
    if (restoreDesktop?.lowMemory !== undefined) {
      await invoke('set_webview_memory_mode', { lowMemory: restoreDesktop.lowMemory })
      if (oldLowMemory !== undefined) {
        const prev = oldLowMemory
        undo.push(() => invoke('set_webview_memory_mode', { lowMemory: prev }))
      }
    }
    if (oldShortcuts && data.shortcuts) {
      await updateGlobalShortcutSettings(data.shortcuts)
      undo.push(() => updateGlobalShortcutSettings(oldShortcuts))
    }
    if (restoreFonts && oldFontIds) {
      const payloads = restoreFonts.map(font => ({
        id: font.id,
        family: font.family,
        fileName: font.fileName,
        format: font.format,
        bytes: Array.from(font.bytes),
      }))
      const restored = await invoke<CustomFontEntry[]>('fonts_restore_custom', { fonts: payloads })
      const addedIds = restored.map(entry => entry.id).filter(id => !oldFontIds.has(id))
      if (addedIds.length) {
        undo.push(async () => {
          for (const id of addedIds) await invoke('fonts_delete_custom', { id })
        })
      }
    }
    if (restoreCovers && oldCovers) {
      await choices(restoreCovers, Boolean(data.coverOverwrite))
      undo.push(async () => {
        const currentKeys = new Set(restoreCovers.map(c => c.key))
        const oldKeys = new Set(oldCovers.map(c => c.key))
        for (const key of currentKeys) {
          if (!oldKeys.has(key)) await choices(key)
        }
        await choices(oldCovers, true)
      })
    }
  } catch (error) {
    let failed = false
    for (const action of undo.reverse()) try { await action() } catch { failed = true }
    for (const [key, raw] of before) {
      try { if (raw === null) localStorage.removeItem(key); else localStorage.setItem(key, raw) }
      catch { failed = true }
    }
    const message = error && typeof error === 'object' && 'message' in error ? error.message : String(error)
    throw Error(String(message) + (failed ? '，部分数据未能回滚' : ''), { cause: error })
  }
}
