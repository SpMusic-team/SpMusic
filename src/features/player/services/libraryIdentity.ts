import { invoke, isTauri } from '@tauri-apps/api/core'
import { toast } from 'sonner'
import { captureLibraryStorage, restoreMissingStorage, type RehearsalReport } from '../model/libraryRehearsal'
import { listeningHistory } from './listeningHistory'
import { bindDiscovered, installIdentity, type Binding, type IdentityState } from '../model/songIdentity'
import { setIdentityBinder } from './audioCommands'

type Action = 'activate' | 'recover' | 'rollback' | 'status'

function apply(state: IdentityState) {
  installIdentity(state)
  setIdentityBinder(state.enabled ? async tracks => {
    try {
      await bindDiscovered(tracks, rows => invoke<Binding[]>('library_identity_register', { tracks: rows }))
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
    return { count: state.rows.length, backup }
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
