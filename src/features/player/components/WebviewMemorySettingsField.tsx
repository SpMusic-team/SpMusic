import { useEffect, useState } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'

type WebviewMemoryMode = {
  lowMemory: boolean
  activeLowMemory: boolean
  forcedByHost: boolean
}

export function WebviewMemorySettingsField({onSaved}:{onSaved:()=>void}) {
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

  const saveMode = async (lowMemory: boolean) => {
    setSaving(true)
    setError(undefined)
    try {
      const saved = await invoke<WebviewMemoryMode>('set_webview_memory_mode', { lowMemory })
      setMode(saved)
      if (saved.lowMemory!==mode?.lowMemory) onSaved()
    } catch (reason: unknown) {
      setError(typeof reason === 'string' ? reason : '保存低内存设置失败。')
    } finally {
      setSaving(false)
    }
  }

  const description = '默认开启，可降低 WebView2 内存占用。关闭后，拖动列表可能更流畅。切换后需退出并重新打开播放器。'
  const status = mode && (mode.forcedByHost && !mode.lowMemory
    ? '当前启动环境强制启用低内存模式。取消该启动参数后，普通模式才会生效。'
    : mode.lowMemory !== mode.activeLowMemory
      ? '设置已保存，重启播放器后生效。'
      : mode.activeLowMemory ? '当前为低内存模式。' : '当前为普通模式。')
  return <button className="appearance-line" role="switch" aria-checked={mode?.lowMemory ?? true}
    disabled={saving || !mode} onClick={()=>void saveMode(!mode?.lowMemory)}>
    <span className="appearance-label"><span className="appearance-title">低内存模式</span>
      <small>{description}</small>{status && <small role="status">{status}</small>}
      {error && <small role="alert">{error}</small>}
      {!isTauri() && <small>仅在桌面应用中可用</small>}
    </span><i/>
  </button>
}
