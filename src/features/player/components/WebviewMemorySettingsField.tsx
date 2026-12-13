import { useEffect, useId, useState } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { Field, FieldContent, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { Switch } from '@/components/ui/switch'

type WebviewMemoryMode = {
  lowMemory: boolean
  activeLowMemory: boolean
  forcedByHost: boolean
}

export function WebviewMemorySettingsField() {
  const id = useId()
  const [mode, setMode] = useState<WebviewMemoryMode | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string>()

  useEffect(() => {
    if (!isTauri()) return
    let cancelled = false
    void invoke<WebviewMemoryMode | null>('get_webview_memory_mode').then(
      (value) => { if (!cancelled) setMode(value) },
      (reason: unknown) => {
        if (!cancelled) setError(typeof reason === 'string' ? reason : '读取低内存设置失败。')
      },
    )
    return () => { cancelled = true }
  }, [])

  if (!mode && !error) return null

  const saveMode = async (lowMemory: boolean) => {
    setSaving(true)
    setError(undefined)
    try {
      setMode(await invoke<WebviewMemoryMode>('set_webview_memory_mode', { lowMemory }))
    } catch (reason: unknown) {
      setError(typeof reason === 'string' ? reason : '保存低内存设置失败。')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Field className="player-settings-row" orientation="horizontal">
      <FieldContent>
        <FieldLabel htmlFor={id}>低内存模式</FieldLabel>
        <FieldDescription id={id + '-description'}>
          默认开启，可降低 WebView2 内存占用。关闭后，拖动列表可能更流畅。切换后需退出并重新打开播放器。
        </FieldDescription>
        {mode && (
          <FieldDescription role="status">
            {mode.forcedByHost && !mode.lowMemory
              ? '当前启动环境强制启用低内存模式。取消该启动参数后，普通模式才会生效。'
              : mode.lowMemory !== mode.activeLowMemory
                ? '设置已保存，重启播放器后生效。'
                : mode.activeLowMemory ? '当前为低内存模式。' : '当前为普通模式。'}
          </FieldDescription>
        )}
        {error && <FieldError>{error}</FieldError>}
      </FieldContent>
      <Switch
        id={id}
        aria-describedby={id + '-description'}
        checked={mode?.lowMemory ?? true}
        disabled={saving || !mode}
        onCheckedChange={(checked) => { void saveMode(checked) }}
      />
    </Field>
  )
}
