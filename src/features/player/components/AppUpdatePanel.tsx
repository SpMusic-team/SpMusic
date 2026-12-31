import { useEffect, useRef, useSyncExternalStore } from 'react'
import { isTauri } from '@tauri-apps/api/core'
import { toast } from 'sonner'
import {
  checkForAppUpdates,
  formatByteSize,
  formatUpdateChannelLabel,
  getAppUpdateSnapshot,
  installAvailableAppUpdate,
  loadAppUpdateRuntimeInfo,
  openAppReleasesPage,
  restartAppAfterUpdate,
  saveAutoCheckUpdateEnabled,
  subscribeAppUpdate,
} from '../services/appUpdater'

const STARTUP_CHECK_DELAY_MS = 4500

export function AppUpdateNotifier() {
  const notifiedVersionRef = useRef<string | null>(null)

  useEffect(() => {
    if (!isTauri()) return
    let cancelled = false
    void loadAppUpdateRuntimeInfo()
    const timer = window.setTimeout(() => {
      if (cancelled) return
      const current = getAppUpdateSnapshot()
      if (!current.autoCheckEnabled) return
      void checkForAppUpdates({ silent: true }).then(result => {
        if (cancelled || result.status !== 'available' || !result.latestVersion) return
        if (notifiedVersionRef.current === result.latestVersion) return
        notifiedVersionRef.current = result.latestVersion
        toast.info(`发现新版本 v${result.latestVersion}`, {
          duration: 10_000,
          action: {
            label: result.canAutoInstall ? '立即更新' : '前往下载',
            onClick: () => {
              void installAvailableAppUpdate()
            },
          },
        })
      })
    }, STARTUP_CHECK_DELAY_MS)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [])

  return null
}

export function AppUpdatePanel({ close }: { close: () => void }) {
  const state = useSyncExternalStore(
    subscribeAppUpdate,
    getAppUpdateSnapshot,
    getAppUpdateSnapshot,
  )

  useEffect(() => {
    void loadAppUpdateRuntimeInfo()
  }, [])

  const isBusy =
    state.status === 'checking'
    || state.status === 'downloading'
    || state.status === 'installing'

  const statusText = (() => {
    switch (state.status) {
      case 'checking':
        return '正在检查…'
      case 'up-to-date':
        return '已是最新版本'
      case 'available':
        return `发现新版本 v${state.latestVersion}`
      case 'downloading': {
        const sizeInfo = state.totalBytes
          ? `${formatByteSize(state.downloadedBytes)} / ${formatByteSize(state.totalBytes)}`
          : formatByteSize(state.downloadedBytes)
        const percent = state.progressPercent !== null ? ` ${state.progressPercent}%` : ''
        return `下载中${percent}（${sizeInfo}）`
      }
      case 'installing':
        return '正在安装…'
      case 'ready-to-restart':
        return '更新已就绪，请重启'
      case 'error':
        return state.errorMessage ?? '检查失败'
      default:
        return null
    }
  })()

  return (
    <>
      <div className="media-scroll settings-updater">
        <div className="settings-updater-meta">
          <strong>v{state.currentVersion}</strong>
          <span>{formatUpdateChannelLabel(state.currentVersion)}</span>
        </div>

        <label className="settings-updater-toggle">
          <input
            type="checkbox"
            checked={state.autoCheckEnabled}
            onChange={event => saveAutoCheckUpdateEnabled(event.target.checked)}
          />
          <span>启动时自动检查更新</span>
        </label>

        {statusText && (
          <p className="settings-updater-status" data-status={state.status} role="status">
            {statusText}
          </p>
        )}

        {(state.status === 'downloading' || state.status === 'installing') && (
          <div className="settings-updater-progress" aria-label="下载进度">
            <div
              className="settings-updater-progress-bar"
              style={{ width: `${state.progressPercent ?? 100}%` }}
            />
          </div>
        )}

        {state.status === 'available' && state.releaseNotes && (
          <div className="settings-updater-notes">
            <pre>{state.releaseNotes}</pre>
          </div>
        )}
      </div>
      <footer>
        <button
          type="button"
          onClick={() => void openAppReleasesPage(state.latestVersion)}
        >
          发布页
        </button>
        {state.status === 'available' && (
          <button
            type="button"
            disabled={isBusy}
            onClick={() => void installAvailableAppUpdate()}
          >
            {state.canAutoInstall ? '立即更新' : '前往下载'}
          </button>
        )}
        {state.status === 'ready-to-restart' && (
          <button
            type="button"
            onClick={() => void restartAppAfterUpdate()}
          >
            立即重启
          </button>
        )}
        <button
          type="button"
          disabled={isBusy}
          onClick={() => void checkForAppUpdates({ silent: false })}
        >
          {state.status === 'checking' ? '检查中…' : '检查更新'}
        </button>
        <button type="button" onClick={close}>关闭</button>
      </footer>
    </>
  )
}
