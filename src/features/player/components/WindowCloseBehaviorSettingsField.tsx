import { useEffect, useState } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { appCopy } from '@/features/player/model/playerCopy'
import {
  parseWindowCloseBehaviorSettings,
  type WindowCloseBehavior,
  type WindowCloseBehaviorSettings,
} from '@/features/player/model/systemTray'

export function WindowCloseBehaviorSettingsField({onSaved}:{onSaved:()=>void}) {
  const copy = appCopy.settings.closeBehavior
  const [settings, setSettings] = useState<WindowCloseBehaviorSettings | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string>()

  useEffect(() => {
    if (!isTauri()) return
    let cancelled = false
    void invoke<unknown>('window_close_behavior_get').then(
      (value) => {
        if (cancelled) return
        const parsed = parseWindowCloseBehaviorSettings(value)
        if (parsed) setSettings(parsed)
        else setError(copy.loadError)
      },
      (reason: unknown) => {
        if (!cancelled) setError(typeof reason === 'string' ? reason : copy.loadError)
      },
    )
    return () => { cancelled = true }
  }, [copy.loadError])

  const items = [
    { value: 'minimizeToTray', label: copy.minimizeToTray },
    { value: 'exit', label: copy.exit },
  ] as const

  const saveBehavior = async (closeBehavior: WindowCloseBehavior) => {
    setSaving(true)
    setError(undefined)
    try {
      const updated = parseWindowCloseBehaviorSettings(
        await invoke<unknown>('window_close_behavior_set', { closeBehavior }),
      )
      if (updated) {
        setSettings(updated)
        if (updated.closeBehavior!==settings?.closeBehavior) onSaved()
      } else setError(copy.saveError)
    } catch (reason: unknown) {
      setError(typeof reason === 'string' ? reason : copy.saveError)
    } finally {
      setSaving(false)
    }
  }

  return <div className="appearance-choice">
    <div className="appearance-title">{copy.title}</div>
    <small>{copy.description}</small>
    <div role="group" aria-label={copy.title}>
      {items.map(item => <button key={item.value} aria-pressed={item.value===settings?.closeBehavior}
        disabled={saving || !settings} onClick={()=>{ if (item.value!==settings?.closeBehavior) void saveBehavior(item.value) }}>{item.label}</button>)}
    </div>
    {settings && !settings.trayAvailable && <small role="status">{copy.trayUnavailable}</small>}
    {!isTauri() && <small>仅在桌面应用中可用</small>}
    {error && <small role="alert">{error}</small>}
  </div>
}
