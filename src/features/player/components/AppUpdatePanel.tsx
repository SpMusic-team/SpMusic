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
        const actionLabel = result.canAutoInstall ? '立即更新' : '前往下载'
        toast.info(`发现新版本 v${result.latestVersion}`, {
          description: result.canAutoInstall
            ? '已完成签名配置，可应用内下载并重启更新'
            : '点击打开 GitHub Releases 下载新版安装包',
          duration: 10_000,
          action: {
            label: actionLabel,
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
        return '正在检查远端更新清单…'
      case 'up-to-date':
        return `当前 v${state.currentVersion} 已是最新版本`
      case 'available':
        return `发现新版本 v${state.latestVersion}`
      case 'downloading': {
        const sizeInfo = state.totalBytes
          ? `${formatByteSize(state.downloadedBytes)} / ${formatByteSize(state.totalBytes)}`
          : formatByteSize(state.downloadedBytes)
        const percent = state.progressPercent !== null ? `（${state.progressPercent}%）` : ''
        return `正在下载更新包… ${sizeInfo}${percent}`
      }
      case 'installing':
        return '更新包下载完成，正在校验签名并安装…'
      case 'ready-to-restart':
        return '更新已就绪，请重启应用以完成升级'
      case 'error':
        return state.errorMessage ?? '检查更新失败'
      default:
        return '点击下方按钮检查是否有新的预览版发布'
    }
  })()

  return (
    <>
      <div className="media-scroll settings-updater">
        <div className="settings-updater-meta">
          <strong>SPMusic v{state.currentVersion}</strong>
          <small>当前通道：{formatUpdateChannelLabel(state.currentVersion)}</small>
          <small>
            更新方式：
            {state.canAutoInstall
              ? '应用内签名校验并自动安装'
              : state.platform === 'linux'
                ? '检测到系统安装包（.deb），发现新版后引导前往 Releases 下载覆盖安装'
                : '前往 GitHub Releases 下载安装包'}
          </small>
        </div>

        <label className="settings-updater-toggle">
          <input
            type="checkbox"
            checked={state.autoCheckEnabled}
            onChange={event => saveAutoCheckUpdateEnabled(event.target.checked)}
          />
          <span>启动时自动在后台检查更新</span>
        </label>

        <p className="settings-updater-status" data-status={state.status} role="status">
          {statusText}
        </p>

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
            <h4>v{state.latestVersion} 更新说明</h4>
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
            {state.canAutoInstall ? '下载并更新' : '下载新版安装包'}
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
