import { useEffect, useEffectEvent } from 'react'
import { isTauri } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import {
  dispatchSystemTrayAction,
  SYSTEM_TRAY_ACTION_EVENT,
  type SystemTrayPlayer,
} from '../model/systemTray'

export function useSystemTrayActions(player: SystemTrayPlayer) {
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
