import { useCallback, useEffect, useRef, useState } from 'react'
import { Dialog } from '@base-ui/react/dialog'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { toast } from 'sonner'
import { getLocalePack, listAvailableLocales, resolveSystemLocale } from '@/features/i18n/registry'
import { translateText } from '@/features/i18n/translate'
import type { LanguagePreference } from '@/features/i18n/types'
import { useLanguagePreference, useLocale } from '@/features/i18n/useI18n'
import { formatByteSize } from '../services/appUpdaterModel'
import { moveSettingsFocus } from './settingsFocus'
import { useSettingsPalette } from './useSettingsPalette'

function LanguagePickerSheet({
  preference,
  theme,
  still,
  onSelect,
  onClose,
}: {
  preference: LanguagePreference
  theme: string
  still: boolean
  onSelect: (next: LanguagePreference) => void
  onClose: () => void
}) {
  const activeLocale = useLocale()
  const locales = listAvailableLocales()
  const systemPack = getLocalePack(resolveSystemLocale()) ?? locales[0]
  const [palette] = useState(theme)
  const colors = useSettingsPalette(palette)
  const popup = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(true)

  const choose = (next: LanguagePreference) => {
    onSelect(next)
    setOpen(false)
  }

  return (
    <Dialog.Root
      open={open}
      onOpenChange={setOpen}
      onOpenChangeComplete={shown => {
        if (!shown) onClose()
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop
          data-slot="dialog-overlay"
          className="appearance-scrim folder-root-menu-overlay"
          style={colors}
          data-still={still || undefined}
        />
        <Dialog.Popup
          ref={popup}
          initialFocus={() =>
            popup.current?.querySelector<HTMLElement>('[role=radio][aria-checked=true]:enabled') ?? true
          }
          data-slot="dialog-content"
          className="appearance-sheet"
          style={colors}
          data-theme={palette}
          data-dialog="语言"
          data-still={still || undefined}
          aria-describedby={undefined}
          onKeyDown={event => {
            moveSettingsFocus(event, event.currentTarget)
            event.stopPropagation()
          }}
          onPointerDown={event => event.stopPropagation()}
        >
          <Dialog.Title data-slot="dialog-title" className="playlist-selection-delete-title">
            语言
          </Dialog.Title>
          <div className="appearance-sheet-list language-picker-list" role="radiogroup" aria-label="语言">
            <button
              type="button"
              role="radio"
              aria-checked={preference === 'system'}
              onClick={() => choose('system')}
            >
              <span className="language-picker-copy">
                <span className="language-picker-primary">跟随系统</span>
                <small className="language-picker-secondary" data-i18n-ignore="">
                  {systemPack.nativeName}
                </small>
              </span>
            </button>
            {locales.map(pack => {
              const localizedName = translateText(pack.displayName, activeLocale)
              const showSecondary = localizedName !== pack.nativeName
              return (
                <button
                  key={pack.code}
                  type="button"
                  role="radio"
                  aria-checked={preference === pack.code}
                  onClick={() => choose(pack.code)}
                >
                  <span className="language-picker-copy">
                    <span className="language-picker-primary" data-i18n-ignore="">
                      {pack.nativeName}
                    </span>
                    {showSecondary ? (
                      <small className="language-picker-secondary">{pack.displayName}</small>
                    ) : null}
                  </span>
                </button>
              )
            })}
          </div>
          <footer>
            <Dialog.Close>关闭</Dialog.Close>
          </footer>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

export function LanguageSettingsField({
  theme = '默认',
  still = false,
  onSaved,
}: {
  theme?: string
  still?: boolean
  onSaved?: () => void
}) {
  const [preference, setPreference] = useLanguagePreference()
  const [open, setOpen] = useState(false)
  const locales = listAvailableLocales()
  const selectedPack = locales.find(pack => pack.code === preference)
  const systemPack = getLocalePack(resolveSystemLocale()) ?? locales[0]

  return (
    <>
      <button
        type="button"
        className="appearance-line"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <span className="appearance-label">
          <span className="appearance-title">语言</span>
          <small>
            {selectedPack ? (
              <span data-i18n-ignore="">{selectedPack.nativeName}</span>
            ) : (
              <>
                <span>跟随系统</span>
                {' · '}
                <span data-i18n-ignore="">{systemPack.nativeName}</span>
              </>
            )}
          </small>
        </span>
      </button>
      {open ? (
        <LanguagePickerSheet
          preference={preference}
          theme={theme}
          still={still}
          onSelect={next => {
            if (next === preference) return
            setPreference(next)
            onSaved?.()
          }}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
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
