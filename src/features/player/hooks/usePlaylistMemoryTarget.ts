import { invoke, isTauri } from '@tauri-apps/api/core'
import { useEffect } from 'react'

// Route intent can change again before the native UI thread applies the hint.
let latest = 0
let pending = Promise.resolve()

function reportVisible(visible: boolean) {
  const revision = ++latest
  pending = pending.then(async () => {
    if (revision === latest) await invoke('set_playlist_list_visible', { visible })
  }).catch(error => console.warn('播放列表内存模式切换失败', error))
}

export function usePlaylistMemoryTarget(visible: boolean) {
  useEffect(() => {
    if (!isTauri()) return
    reportVisible(visible)
    return () => { if (visible) reportVisible(false) }
  }, [visible])
}
