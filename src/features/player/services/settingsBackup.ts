import { invoke, isTauri } from '@tauri-apps/api/core'
import { choices, type Choice } from '../hooks/artChoices'
import { getLibraryFolders, getLibraryStreams, replaceLibraryFolders, type RootSelection } from './audioCommands'
import { devices, outputAdvanced } from '../components/audioPages'
import { defaults, readEqualizer, storageKey as eq } from '../model/equalizer'
import { parseCustomPlaylists } from '../model/customPlaylistsStorage'
import { type BackupLibrary, powerampBackup, readPoweramp, resolvePositionDurations } from './poweramp'

const audio = 'spmusic.audio.v1'
const library = 'spmusic.library.preferences.v1'
const network = 'spmusic.network.v1'
const shared = new Set([audio,library,network,eq])
const keys: Record<string,string[]> = {
  设置:['player.settings-preferences.v1','player.startup-page.v1','player.rating-mode.v1','player.playlist-controller-mode.v1',
    'player.shuffle-mode.v1','player.repeat-mode.v1','player.visualization.v1','long-tracks.min-duration-ms.v1','settings-live-preview.v1'],
  音乐文件夹的选择:[],
  均衡器预设:[],混响效果预设:[],其它音频处理设置:[],音频输出选项:[],
  主题:['appearance.v2','recent-colors.v1'],
  专辑封面设置:['art.high'],
  自建播放列表:['custom-playlists.v1','playlist.aliases.v1'],
  流:[],
  评分与音频统计信息:['track-ratings.v1','most-played.v1','recently-played.v1','library-added-times.v1'],
  书签:['bookmarks.v1'],
  列表存储选项:['library.positions.v1','library.sidebar.folders-pinned.v1','library.sidebar.category-pins.v1',
    'song-manual-order.v1','bookmarks.title-only.v1','search.categories.v1'],
}
export const options = () => Object.keys(keys).filter(k=>isTauri() || !['音乐文件夹的选择','流'].includes(k))

function category(key:string, field = '') {
  if (key === eq) {
    if (['curve','fallback','bank','auto','locked','eq'].includes(field)) return '均衡器预设'
    if (['room','rooms','reverb'].includes(field)) return '混响效果预设'
    if (['mix','tone','limiter'].includes(field)) return '其它音频处理设置'
    return
  }
  if (shared.has(key)) {
    const page = field.split('/')[0]
    if (page === '专辑封面') return '专辑封面设置'
    if ([...devices,'音频输出',outputAdvanced].includes(page)) return '音频输出选项'
    return key === audio ? '其它音频处理设置' : '设置'
  }
  if (!key.startsWith('spmusic.')) return
  const name = key.slice(8)
  if (/^[a-z-]+\.(layout-level|options|sort|root-list-options|list-options)\.v[12]$/.test(name)) return '列表存储选项'
  return Object.keys(keys).find(group=>keys[group].includes(name))
}

type Stream = {url:string,title?:string}
type Backup = {values:Record<string,string>, roots?:RootSelection[], streams?:Stream[]}
const limit = 64 * 1024 * 1024
function check(ok:unknown): asserts ok {
  if (!ok) throw Error('备份数据无效或版本不支持，未导入')
}
function record(value:unknown) { return value && typeof value === 'object' && !Array.isArray(value) }
function fields(key:string, raw:string) {
  const data:Record<string,unknown> = JSON.parse(raw)
  check(record(data))
  for (const [name,value] of Object.entries(data)) {
    check(category(key,name) && !['__proto__','constructor','prototype'].includes(name))
    if (key !== eq) check(['string','number','boolean'].includes(typeof value))
  }
  return data
}
function select(values:Record<string,string>, groups:string[]) {
  const result:Record<string,string> = {}
  for (const [key,raw] of Object.entries(values)) {
    if (shared.has(key)) {
      const selected = Object.entries(fields(key,raw)).filter(([name])=>groups.includes(category(key,name)!))
      if (selected.length) result[key] = JSON.stringify(Object.fromEntries(selected))
    } else if (groups.includes(category(key)!)) result[key] = raw
  }
  return result
}

export async function exportBackup(groups:string[]) {
  const storage:Record<string,string> = {}
  for (const key of Object.keys(localStorage)) {
    if (category(key) || shared.has(key)) storage[key] = localStorage.getItem(key)!
  }
  storage[eq] = JSON.stringify(readEqualizer())
  if (isTauri() && groups.some(g=>['其它音频处理设置','音频输出选项'].includes(g)))
    storage[audio] = JSON.stringify(await invoke('audio_preferences'))
  const backup:Backup = {values:select(storage,groups)}
  if (groups.includes('音乐文件夹的选择')) backup.roots = (await getLibraryFolders()).roots
  if (groups.includes('流')) backup.streams = (await getLibraryStreams()).tracks.map(t=>({url:t.sourcePath,title:t.title}))
  if (!Object.keys(backup.values).length && !backup.roots && !backup.streams)
    throw Error('所选类别暂无已保存的数据，请选择其他类别')
  const contents = JSON.stringify({format:'spmusic',version:1,...backup})
  const blob = new Blob([contents],{type:'application/json'})
  if (blob.size > limit) throw Error('备份超过 64 MB，请分批导出')
  if (isTauri()) return invoke<boolean>('save_settings_backup',{contents})
  const a = document.createElement('a')
  a.download = 'SpMusic.spmusic-backup'
  a.href = URL.createObjectURL(blob)
  a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),30000)
  return true
}

function validateEntries(key:string, raw:string) {
  const value = JSON.parse(raw)
  check(value?.version === 1 && Array.isArray(value.entries))
  const text = (item:unknown) => typeof item === 'string' && item.trim().length > 0
  for (const entry of value.entries) {
    check(record(entry))
    if (key === 'spmusic.track-ratings.v1') {
      check(text(entry.trackId) && Number.isInteger(entry.rating) && entry.rating >= 1 && entry.rating <= 5)
    } else {
      check(text(entry.sourcePath))
      if (key === 'spmusic.bookmarks.v1') {
        check(text(entry.id) && Number.isSafeInteger(entry.createdAt) && entry.createdAt > 0
          && Number.isSafeInteger(entry.positionMs) && entry.positionMs >= 0 && Number.isSafeInteger(entry.sort) && entry.sort >= 0)
      } else {
        check(Number.isFinite(entry.lastPlayedAt) && entry.lastPlayedAt > 0)
        if (key === 'spmusic.most-played.v1') check(Number.isSafeInteger(entry.playCount) && entry.playCount > 0)
      }
    }
  }
}

export async function previewBackup(file:File, tracks:()=>BackupLibrary) {
  if (file.size > limit) throw Error('备份文件超过 64 MB')
  const poweramp = /\.poweramp-backup$/i.test(file.name)
  const source = poweramp ? await readPoweramp(file) : null
  const snapshot = source && tracks()
  const warning = source && snapshot && isTauri() ? await resolvePositionDurations(source,snapshot) : ''
  const plan = source && snapshot && powerampBackup(source,snapshot)
  const data:Backup & {format?:string,version?:number} = plan ?? JSON.parse(await file.text())
  check(record(data) && (poweramp || data.format === 'spmusic' && data.version === 1) && record(data.values))
  const groups = new Set<string>()
  for (const [key,raw] of Object.entries(data.values)) {
    check(typeof raw === 'string')
    if (shared.has(key)) {
      for (const name of Object.keys(fields(key,raw))) groups.add(category(key,name)!)
      if (key === eq) check(readEqualizer(JSON.stringify({...defaults,...JSON.parse(raw)})) !== defaults)
    } else {
      const group = category(key)
      check(group)
      if (key === 'spmusic.custom-playlists.v1') parseCustomPlaylists(raw)
      else if (/\.(bookmarks|track-ratings|most-played|recently-played)\.v1$/.test(key)) {
        validateEntries(key,raw)
      } else if (/\.(appearance|settings-preferences|options|list-options|root-list-options|visualization)\.v\d$/.test(key)) check(record(JSON.parse(raw)))
      groups.add(group)
    }
  }
  if (data.roots !== undefined) {
    check(Array.isArray(data.roots) && data.roots.every(r=>typeof r?.path === 'string' && typeof r.selected === 'boolean'
      && Array.isArray(r.directoryRules) && r.directoryRules.every(rule=>typeof rule?.relativePath === 'string' && typeof rule.selected === 'boolean')))
    groups.add('音乐文件夹的选择')
  }
  if (data.streams !== undefined) {
    check(Array.isArray(data.streams) && data.streams.every(s=>typeof s?.url === 'string' && /^https?:\/\//i.test(s.url) && (s.title === undefined || typeof s.title === 'string')))
    groups.add('流')
  }
  const available = options().filter(g=>groups.has(g))
  if (plan?.covers.length) available.push('封面图片')
  if (!available.length) throw Error(plan ? plan.summary+'没有可导入的数据。' : '此备份没有可恢复的数据')
  const directories = data.roots ? `目录规则将替换为备份中的 ${data.roots.length} 个根目录。` : ''
  return {available, summary:plan ? plan.summary + warning : `SpMusic · 将覆盖所选的同名存储项。${directories}${data.streams ? '流按网址合并。' : ''}`,
    apply:(selected:string[])=>restore(source && snapshot ? powerampBackup(source,snapshot) : data,selected,plan?.covers)}
}

async function restore(data:Backup, groups:string[], covers?:Choice[]) {
  const values = select(data.values,groups)
  const before = new Map<string,string|null>()
  const undo: Array<()=>Promise<unknown>> = []
  const folders = groups.includes('音乐文件夹的选择') && data.roots ? await getLibraryFolders() : null
  const oldAudio = isTauri() && values[audio] ? await invoke('audio_preferences') : null
  for (const key of Object.keys(values)) {
    const raw = localStorage.getItem(key)
    before.set(key,raw)
    if (shared.has(key)) {
      const current = key === eq ? readEqualizer() : key === audio && oldAudio ? oldAudio : JSON.parse(raw ?? '{}')
      values[key] = JSON.stringify({...current,...JSON.parse(values[key])})
    }
  }
  try {
    for (const [key,raw] of Object.entries(values)) localStorage.setItem(key,raw)
    if (oldAudio) {
      await invoke('audio_preferences',{values:JSON.parse(values[audio])})
      undo.push(()=>invoke('audio_preferences',{values:oldAudio}))
    }
    if (folders && data.roots) {
      const next = await replaceLibraryFolders({expectedRevision:folders.revision,roots:data.roots})
      undo.push(()=>replaceLibraryFolders({expectedRevision:next.revision,roots:folders.roots}))
    }
    if (groups.includes('流') && data.streams?.length) await invoke('library_restore_streams',{streams:data.streams})
    if (groups.includes('封面图片') && covers?.length) await choices(covers)
  } catch (error) {
    let failed = false
    for (const action of undo.reverse()) try { await action() } catch { failed = true }
    for (const [key,raw] of before) {
      try { if (raw === null) localStorage.removeItem(key); else localStorage.setItem(key,raw) }
      catch { failed = true }
    }
    const message = error && typeof error === 'object' && 'message' in error ? error.message : String(error)
    throw Error(String(message)+(failed?'，部分数据未能回滚':''),{cause:error})
  }
}
