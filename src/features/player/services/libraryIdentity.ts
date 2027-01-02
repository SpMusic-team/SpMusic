import { invoke, isTauri } from '@tauri-apps/api/core'
import { toast } from 'sonner'
import { captureLibraryStorage, restoreMissingStorage, type RehearsalReport } from '../model/libraryRehearsal'
import { listeningHistory } from './listeningHistory'
import { bindDiscovered, identityCount, installIdentity, type Binding, type IdentityState } from '../model/songIdentity'
import { setIdentityBinder, type LibraryFolderSettings } from './audioCommands'
import { occurrenceSource } from '../model/playlistOccurrences'
import { resetPositionCache } from '../model/libraryPreferences'
import { refreshDuplicates } from './duplicateLibrary'
import { bindOnlineSources } from './externalLibrary'
import type { Family } from '../model/duplicates'
import type { Single } from '../model/audioSimilarity'
import { relocateStorage, type Move } from '../model/relocation'

type Delta = { duplicates: Family[], singles?: Single[], replay: boolean, batch: string | null, changes: Move[], blocked: string[], conflicts: string[], unavailable: number,
  hashed: number, rows: Binding[], settings: LibraryFolderSettings }
let blocked = new Set<string>()
let conflicts = new Set<string>()
export function unavailablePath(path: string) {
  const normalized = occurrenceSource(path).replaceAll('\\','/')
  if (conflicts.has(normalized)) return true
  for (const root of blocked) {
    if (normalized.startsWith(root.replaceAll('\\','/').replace(/\/?$/, '/'))) return true
  }
  return false
}
export function isBlockedFolder(path: string) { return blocked.has(path) }

async function synchronize(retrying = false): Promise<Delta> {
  await listeningHistory.flush()
  const delta = await invoke<Delta>('library_identity_sync')
  blocked = new Set(delta.blocked)
  conflicts = new Set(delta.conflicts)
  if (conflicts.size) toast.warning('检测到原路径的文件内容变化，已暂时隔离 ' + conflicts.size + ' 首，保留原评分和记录', {id:'identity-conflicts'})
  if (delta.batch) {
    relocateStorage(localStorage, delta.changes)
    resetPositionCache()
  }
  if (delta.rows.length) installIdentity({enabled:true, rows:delta.rows})
  if (delta.batch) await invoke('library_identity_ack', {batch:delta.batch})
  if (delta.replay && !retrying) {
    const current = await synchronize(true)
    return {...current,changes:[...delta.changes,...current.changes]}
  }
  refreshDuplicates(delta.duplicates ?? [],delta.singles)
  if (delta.unavailable || blocked.size) toast.warning('部分文件或设备不可用，已保留原有歌曲记录', {id:'identity-offline'})
  return delta
}

export async function syncPositions() {
  if (pending) throw new Error('歌曲身份正在更新，请稍后重试')
  if (identityCount() === undefined) return
  pending = true
  try { return await synchronize() }
  finally { pending = false }
}

type Action = 'activate' | 'recover' | 'rollback' | 'status'

function apply(state: IdentityState) {
  refreshDuplicates()
  installIdentity(state)
  setIdentityBinder(state.enabled ? async tracks => {
    try {
      for (const track of tracks) {
        if ('available' in track && unavailablePath(track.sourcePath)) track.available = false
      }
      await bindDiscovered(tracks.filter(t => !unavailablePath(t.sourcePath)), rows => invoke<Binding[]>('library_identity_register', { tracks: rows }))
    } catch (error) {
      toast.error('部分歌曲暂用原路径，未更新身份库', { id: 'song-registration', description: String(error) })
    }
  } : undefined)
}

let pending = false
async function validateSnapshot(snapshot: Record<string, string | null>) {
  const { validateStandaloneValue } = await import('./settingsBackup')
  for (const [key, raw] of Object.entries(snapshot)) {
    if (raw === null) continue
    try { validateStandaloneValue(key, raw) }
    catch { throw new Error(`${key} 无法通过旧版数据校验，已停止切换`) }
  }
}

export async function changeIdentity(action: Action) {
  if (pending) throw new Error('已有歌曲身份操作正在进行')
  pending = true
  try {
    let backup: RehearsalReport | null = null
    if (action === 'activate') {
      await listeningHistory.flush()
      const storage = captureLibraryStorage(window.localStorage)
      await validateSnapshot(storage)
      backup = await invoke<RehearsalReport | null>('library_identity_rehearse', {
        storage, prepare: true,
      })
      if (!backup) return null
      if (!backup.ticket) throw new Error('当前后端不支持正式迁移')
    }
    const state = await invoke<IdentityState>('library_identity_control', {
      action, ticket: backup?.ticket,
      storage: backup ? captureLibraryStorage(window.localStorage) : undefined,
    })
    apply(state)
    blocked.clear()
    conflicts.clear()
    if (state.enabled) {
      try { await bindOnlineSources(); await synchronize() }
      catch (error) {
        toast.error('歌曲位置校正未完成，请重新扫描', { description: String(error), duration: 12000 })
      }
    }
    return { count: identityCount() ?? 0, backup }
  } finally {
    pending = false
  }
}

const restoreKey = 'spmusic.restore-ticket'
export async function selectLibraryBackup() {
  if (pending) throw new Error('已有歌曲身份操作正在进行')
  await listeningHistory.flush()
  const choice = await invoke<{ ticket: string } | null>('library_identity_restore')
  if (choice?.ticket) {
    sessionStorage.setItem(restoreKey, choice.ticket)
    window.location.reload()
  }
}

export async function initializeIdentity() {
  if (!isTauri()) return
  try {
    const ticket = sessionStorage.getItem(restoreKey)
    if (ticket) {
      sessionStorage.removeItem(restoreKey)
      const result = await invoke<{ storage: Record<string, string | null>, registries: number, history: boolean }>(
        'library_identity_restore', { ticket })
      await validateSnapshot(result.storage)
      const restored = restoreMissingStorage(localStorage, result.storage)
      toast.success('媒体库恢复检查完成', {
        description: `补回 ${restored} 项本地记录、${result.registries} 份注册表。${result.history ? '已恢复播放历史。' : '未更改播放历史。'}`,
        duration: 12000,
      })
    }
  } catch (error) {
    toast.error('恢复未完成，已有数据将保留，可重试', { description: String(error), duration: 12000 })
  }
  try {
    await changeIdentity('status')
  } catch (error) {
    apply({ enabled: false, rows: [] })
    toast.error('歌曲身份库不可用，已沿用原路径。可在媒体库设置中恢复。', { description: String(error) })
  }
}
