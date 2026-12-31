import { useCallback, useEffect, useState } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { toast } from 'sonner'
import { listAvailableLocales } from '@/features/i18n/registry'
import { useLanguagePreference } from '@/features/i18n/useI18n'
import { formatByteSize } from '../services/appUpdaterModel'

export function LanguageSettingsField({ onSaved }: { onSaved?: () => void }) {
  const [preference, setPreference] = useLanguagePreference()
  const locales = listAvailableLocales()

  return (
    <div className="appearance-choice">
      <div className="appearance-title">语言</div>
      <div role="group" aria-label="语言">
        <button
          type="button"
          aria-pressed={preference === 'system'}
          onClick={() => {
            if (preference === 'system') return
            setPreference('system')
            onSaved?.()
          }}
        >
          跟随系统
        </button>
        {locales.map(pack => (
          <button
            key={pack.code}
            type="button"
            data-i18n-ignore=""
            aria-pressed={preference === pack.code}
            onClick={() => {
              if (preference === pack.code) return
              setPreference(pack.code)
              onSaved?.()
            }}
          >
            {pack.nativeName}
          </button>
        ))}
      </div>
    </div>
  )
}

type AppAutostartStatus = {
  supported: boolean
  enabled: boolean
}

type AppStorageInfo = {
  configDir: string
  dataDir: string
  cacheDir: string
  dataBytes: number
  cacheBytes: number
}

type ClearCacheResult = {
  freedBytes: number
  cacheBytes: number
}

type StorageTarget = 'data' | 'config' | 'cache'

const storageButtons: ReadonlyArray<{ target: StorageTarget; label: string; field: keyof Pick<AppStorageInfo, 'dataDir' | 'configDir' | 'cacheDir'> }> = [
  { target: 'data', label: '数据目录', field: 'dataDir' },
  { target: 'config', label: '配置目录', field: 'configDir' },
  { target: 'cache', label: '缓存目录', field: 'cacheDir' },
]

export function AutoStartSettingsField({ onSaved }: { onSaved?: () => void }) {
  const desktop = isTauri()
  const [status, setStatus] = useState<AppAutostartStatus>({ supported: desktop, enabled: false })
  const [loading, setLoading] = useState(desktop)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!desktop) return
    let cancelled = false
    void invoke<AppAutostartStatus>('app_autostart_get')
      .then(result => {
        if (!cancelled) setStatus(result)
      })
      .catch(() => {
        if (!cancelled) setStatus({ supported: false, enabled: false })
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => { cancelled = true }
  }, [desktop])

  async function toggle() {
    if (!desktop || !status.supported || loading || saving) return
    const next = !status.enabled
    setSaving(true)
    try {
      const updated = await invoke<AppAutostartStatus>('app_autostart_set', { enabled: next })
      setStatus(updated)
      onSaved?.()
    } catch (error) {
      toast.error('开机自启动设置失败', { description: String(error) })
    } finally {
      setSaving(false)
    }
  }

  return (
    <button
      type="button"
      className="appearance-line"
      role="switch"
      aria-checked={status.enabled}
      disabled={!desktop || !status.supported || loading || saving}
      onClick={() => void toggle()}
    >
      <span className="appearance-label">
        <span className="appearance-title">开机自启动</span>
      </span>
      <i />
    </button>
  )
}

export function StorageDirsSettingsField() {
  const desktop = isTauri()
  const [info, setInfo] = useState<AppStorageInfo | null>(null)
  const [opening, setOpening] = useState<StorageTarget | null>(null)

  useEffect(() => {
    if (!desktop) return
    let cancelled = false
    void invoke<AppStorageInfo>('app_storage_info')
      .then(result => {
        if (!cancelled) setInfo(result)
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [desktop])

  async function openDir(target: StorageTarget) {
    if (!desktop || opening) return
    setOpening(target)
    try {
      await invoke('app_storage_open_dir', { target })
    } catch (error) {
      toast.error('无法打开目录', { description: String(error) })
    } finally {
      setOpening(null)
    }
  }

  return (
    <div className="appearance-choice">
      <div className="appearance-title">应用目录</div>
      {info && <small>数据 {formatByteSize(info.dataBytes)}</small>}
      <div role="group" aria-label="应用目录">
        {storageButtons.map(({ target, label, field }) => (
          <button
            key={target}
            type="button"
            title={info?.[field]}
            disabled={!desktop || opening !== null}
            onClick={() => void openDir(target)}
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  )
}

export function ClearCacheSettingsField({ onCleared }: { onCleared?: () => void }) {
  const desktop = isTauri()
  const [cacheBytes, setCacheBytes] = useState<number | null>(null)
  const [clearing, setClearing] = useState(false)

  const refresh = useCallback(() => {
    if (!desktop) return
    let cancelled = false
    void invoke<AppStorageInfo>('app_storage_info')
      .then(result => {
        if (!cancelled) setCacheBytes(result.cacheBytes)
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [desktop])

  useEffect(() => refresh(), [refresh])

  async function clearCache() {
    if (!desktop || clearing) return
    setClearing(true)
    try {
      const result = await invoke<ClearCacheResult>('app_storage_clear_cache')
      setCacheBytes(result.cacheBytes)
      onCleared?.()
      toast.success(
        result.freedBytes > 0
          ? `已清理 ${formatByteSize(result.freedBytes)} 缓存`
          : '当前无缓存可清理',
      )
    } catch (error) {
      toast.error('清理缓存失败', { description: String(error) })
    } finally {
      setClearing(false)
    }
  }

  const subtitle = clearing
    ? '正在清理…'
    : cacheBytes === null
      ? ' '
      : cacheBytes > 0
        ? formatByteSize(cacheBytes)
        : '暂无缓存'

  return (
    <button
      type="button"
      className="appearance-line"
      disabled={!desktop || clearing}
      onClick={() => void clearCache()}
    >
      <span className="appearance-label">
        <span className="appearance-title">清理缓存</span>
        <small>{subtitle}</small>
      </span>
    </button>
  )
}
