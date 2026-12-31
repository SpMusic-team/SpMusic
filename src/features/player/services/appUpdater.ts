import { invoke, isTauri } from '@tauri-apps/api/core'
import { check, type DownloadEvent, type Update } from '@tauri-apps/plugin-updater'
import { relaunch } from '@tauri-apps/plugin-process'
import {
  APP_DISPLAY_VERSION,
  APP_RELEASES_URL,
  formatByteSize,
  formatUpdateChannelLabel,
  formatUpdateError,
} from './appUpdaterModel'

export {
  APP_DISPLAY_VERSION,
  APP_RELEASES_URL,
  formatByteSize,
  formatUpdateChannelLabel,
  formatUpdateError,
}

const AUTO_CHECK_STORAGE_KEY = 'spmusic.app-update.auto-check.v1'

export type AppUpdateRuntimeInfo = {
  currentVersion: string
  platform: 'windows' | 'linux' | 'macos' | 'android' | 'other'
  installKind: 'installer' | 'appimage' | 'package' | 'bundle' | 'mobile'
  canAutoInstall: boolean
  releasesUrl: string
}

export type AppUpdateStatus =
  | 'idle'
  | 'checking'
  | 'up-to-date'
  | 'available'
  | 'downloading'
  | 'installing'
  | 'ready-to-restart'
  | 'error'

export type AppUpdateSnapshot = {
  status: AppUpdateStatus
  currentVersion: string
  latestVersion: string | null
  releaseNotes: string | null
  releaseDate: string | null
  progressPercent: number | null
  downloadedBytes: number
  totalBytes: number | null
  canAutoInstall: boolean
  installKind: AppUpdateRuntimeInfo['installKind']
  platform: AppUpdateRuntimeInfo['platform']
  releasesUrl: string
  errorMessage: string | null
  lastCheckedAt: number | null
  autoCheckEnabled: boolean
}

export function readAutoCheckUpdateEnabled(): boolean {
  try {
    const raw = localStorage.getItem(AUTO_CHECK_STORAGE_KEY)
    return raw === null ? true : raw !== 'false'
  } catch {
    return true
  }
}

export function saveAutoCheckUpdateEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(AUTO_CHECK_STORAGE_KEY, String(enabled))
  } catch {
    // Ignore storage errors in restricted environments.
  }
  updateState({ autoCheckEnabled: enabled })
}

let snapshot: AppUpdateSnapshot = {
  status: 'idle',
  currentVersion: APP_DISPLAY_VERSION,
  latestVersion: null,
  releaseNotes: null,
  releaseDate: null,
  progressPercent: null,
  downloadedBytes: 0,
  totalBytes: null,
  canAutoInstall: false,
  installKind: 'package',
  platform: 'other',
  releasesUrl: APP_RELEASES_URL,
  errorMessage: null,
  lastCheckedAt: null,
  autoCheckEnabled: readAutoCheckUpdateEnabled(),
}

let pendingUpdate: Update | null = null
let runtimeInfoPromise: Promise<AppUpdateRuntimeInfo | null> | null = null
let activeCheckPromise: Promise<AppUpdateSnapshot> | null = null
const listeners = new Set<() => void>()

function emitChange() {
  for (const listener of listeners) listener()
}

function updateState(patch: Partial<AppUpdateSnapshot>) {
  snapshot = { ...snapshot, ...patch }
  emitChange()
}

export function subscribeAppUpdate(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getAppUpdateSnapshot(): AppUpdateSnapshot {
  return snapshot
}

export async function loadAppUpdateRuntimeInfo(): Promise<AppUpdateRuntimeInfo | null> {
  if (!isTauri()) return null
  if (!runtimeInfoPromise) {
    runtimeInfoPromise = invoke<AppUpdateRuntimeInfo>('app_update_runtime_info')
      .then(info => {
        updateState({
          currentVersion: info.currentVersion || APP_DISPLAY_VERSION,
          platform: info.platform,
          installKind: info.installKind,
          canAutoInstall: info.canAutoInstall,
          releasesUrl: info.releasesUrl || APP_RELEASES_URL,
        })
        return info
      })
      .catch(() => null)
  }
  return runtimeInfoPromise
}

async function closePendingUpdate() {
  if (!pendingUpdate) return
  const current = pendingUpdate
  pendingUpdate = null
  await current.close().catch(() => {})
}

export async function checkForAppUpdates(options: { silent?: boolean } = {}): Promise<AppUpdateSnapshot> {
  if (activeCheckPromise) return activeCheckPromise
  if (!isTauri()) {
    if (!options.silent) {
      updateState({
        status: 'error',
        errorMessage: '仅桌面版支持应用内自动检查更新，请在 GitHub Releases 下载桌面安装包',
        lastCheckedAt: Date.now(),
      })
    }
    return snapshot
  }

  const run = (async () => {
    const runtime = await loadAppUpdateRuntimeInfo()
    if (runtime?.platform === 'android') {
      if (!options.silent) {
        updateState({
          status: 'error',
          errorMessage: 'Android 版本请前往 GitHub Releases 下载最新安装包',
          lastCheckedAt: Date.now(),
        })
      }
      return snapshot
    }

    const previousStatus = snapshot.status
    if (!options.silent || previousStatus === 'idle') {
      updateState({
        status: 'checking',
        errorMessage: null,
      })
    }

    try {
      await closePendingUpdate()
      const update = await check({ timeout: 20_000 })
      const now = Date.now()
      if (!update) {
        updateState({
          status: 'up-to-date',
          latestVersion: null,
          releaseNotes: null,
          releaseDate: null,
          progressPercent: null,
          downloadedBytes: 0,
          totalBytes: null,
          errorMessage: null,
          lastCheckedAt: now,
        })
        return snapshot
      }

      pendingUpdate = update
      updateState({
        status: 'available',
        currentVersion: update.currentVersion || snapshot.currentVersion,
        latestVersion: update.version,
        releaseNotes: update.body?.trim() || null,
        releaseDate: update.date ?? null,
        progressPercent: null,
        downloadedBytes: 0,
        totalBytes: null,
        errorMessage: null,
        lastCheckedAt: now,
      })
      return snapshot
    } catch (error) {
      if (options.silent) {
        updateState({
          status: previousStatus === 'checking' ? 'idle' : previousStatus,
        })
        return snapshot
      }
      updateState({
        status: 'error',
        errorMessage: formatUpdateError(error),
        lastCheckedAt: Date.now(),
      })
      return snapshot
    }
  })()

  activeCheckPromise = run.finally(() => {
    activeCheckPromise = null
  })
  return activeCheckPromise
}

export async function openAppReleasesPage(version?: string | null): Promise<void> {
  const targetVersion = version?.trim() || undefined
  if (isTauri()) {
    await invoke('app_update_open_releases', { version: targetVersion ?? null })
    return
  }
  const url = targetVersion
    ? `${APP_RELEASES_URL}/tag/v${targetVersion.replace(/^v/, '')}`
    : APP_RELEASES_URL
  window.open(url, '_blank', 'noopener,noreferrer')
}

export async function installAvailableAppUpdate(): Promise<void> {
  if (!snapshot.canAutoInstall) {
    await openAppReleasesPage(snapshot.latestVersion)
    return
  }
  if (!pendingUpdate) {
    const refreshed = await checkForAppUpdates({ silent: false })
    if (refreshed.status !== 'available' || !pendingUpdate) return
  }

  const target = pendingUpdate
  let downloadedBytes = 0
  let totalBytes: number | null = null

  updateState({
    status: 'downloading',
    downloadedBytes: 0,
    totalBytes: null,
    progressPercent: 0,
    errorMessage: null,
  })

  try {
    await target.downloadAndInstall((event: DownloadEvent) => {
      if (event.event === 'Started') {
        totalBytes = event.data.contentLength ?? null
        downloadedBytes = 0
        updateState({
          status: 'downloading',
          downloadedBytes,
          totalBytes,
          progressPercent: totalBytes ? 0 : null,
        })
      } else if (event.event === 'Progress') {
        downloadedBytes += event.data.chunkLength
        const progressPercent = totalBytes && totalBytes > 0
          ? Math.min(100, Math.round((downloadedBytes / totalBytes) * 100))
          : null
        updateState({
          status: 'downloading',
          downloadedBytes,
          totalBytes,
          progressPercent,
        })
      } else if (event.event === 'Finished') {
        updateState({
          status: 'installing',
          progressPercent: 100,
        })
      }
    })

    updateState({
      status: 'ready-to-restart',
      progressPercent: 100,
      errorMessage: null,
    })
    await relaunch()
  } catch (error) {
    updateState({
      status: 'error',
      errorMessage: formatUpdateError(error),
    })
  }
}

export async function restartAppAfterUpdate(): Promise<void> {
  await relaunch()
}
