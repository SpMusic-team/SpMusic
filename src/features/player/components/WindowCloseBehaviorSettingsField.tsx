import { useEffect, useId, useState } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { Field, FieldContent, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { appCopy } from '@/features/player/model/playerCopy'
import {
  isWindowCloseBehavior,
  parseWindowCloseBehaviorSettings,
  type WindowCloseBehavior,
  type WindowCloseBehaviorSettings,
} from '@/features/player/model/systemTray'

export function WindowCloseBehaviorSettingsField() {
  const id = useId()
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

  if (!settings && !error) return null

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
      if (updated) setSettings(updated)
      else setError(copy.saveError)
    } catch (reason: unknown) {
      setError(typeof reason === 'string' ? reason : copy.saveError)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Field className="player-settings-row" orientation="horizontal">
      <FieldContent>
        <FieldLabel htmlFor={id}>{copy.title}</FieldLabel>
        <FieldDescription id={`${id}-description`}>{copy.description}</FieldDescription>
        {settings && !settings.trayAvailable ? (
          <FieldDescription role="status">{copy.trayUnavailable}</FieldDescription>
        ) : null}
        {error ? <FieldError>{error}</FieldError> : null}
      </FieldContent>
      <Select
        items={items}
        value={settings?.closeBehavior ?? 'minimizeToTray'}
        disabled={saving || !settings}
        onValueChange={(value) => {
          if (!isWindowCloseBehavior(value) || value === settings?.closeBehavior) return
          void saveBehavior(value)
        }}
      >
        <SelectTrigger id={id} aria-describedby={`${id}-description`}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            {items.map((item) => (
              <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
    </Field>
  )
}
