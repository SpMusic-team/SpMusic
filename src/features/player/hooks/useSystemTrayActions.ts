import { useEffect, useEffectEvent, useRef } from 'react'
import { toast } from 'sonner'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import {
  dispatchSystemTrayAction,
  SYSTEM_TRAY_ACTION_EVENT,
  type SystemTrayPlayer,
} from '../model/systemTray'

export function useSystemTrayActions(player: SystemTrayPlayer, icon: unknown) {
  const updates = useRef(Promise.resolve())
  const initial = useRef(true)
  const style = icon === '浅色' ? 'light' : icon === '深色' ? 'dark' : 'default'
  useEffect(() => {
    if (!isTauri() || (initial.current && style === 'default')) return
    initial.current = false
    let active = true
    updates.current = updates.current.then(async () => {
      if (active) await invoke('tray_icon_set', { style })
    }).catch(error => {
      if (active) toast.error('托盘图标设置失败：' + String(error))
    })
    return () => { active = false }
  }, [style])

  const handleAction = useEffectEvent((action: unknown) => {
    dispatchSystemTrayAction(action, player)
  })

  useEffect(() => {
    if (!isTauri()) return
    let active = true
    let unlisten: (() => void) | undefined
    void listen<{ action: unknown }>(SYSTEM_TRAY_ACTION_EVENT, (event) => {
      if (active) handleAction(event.payload?.action)
    }).then((cleanup) => {
      if (active) unlisten = cleanup
      else cleanup()
    }).catch((error: unknown) => {
      console.error('System tray action listener failed', error)
    })
    return () => {
      active = false
      unlisten?.()
    }
  }, [])
}
