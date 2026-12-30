export const windowCloseBehaviors = ['minimizeToTray', 'exit'] as const
export type WindowCloseBehavior = (typeof windowCloseBehaviors)[number]

export type WindowCloseBehaviorSettings = {
  closeBehavior: WindowCloseBehavior
  trayAvailable: boolean
}

export const systemTrayActions = ['togglePlayback', 'previous', 'next', 'restored'] as const
export type SystemTrayAction = (typeof systemTrayActions)[number]

export const SYSTEM_TRAY_ACTION_EVENT = 'spmusic://tray-action'

export type SystemTrayPlayer = {
  track: unknown
  previous: () => void
  next: () => void
  togglePlayback: () => void
  resumeFromTray?: () => void
}

export function isWindowCloseBehavior(value: unknown): value is WindowCloseBehavior {
  return value === 'minimizeToTray' || value === 'exit'
}

export function isSystemTrayAction(value: unknown): value is SystemTrayAction {
  return value === 'togglePlayback' || value === 'previous' || value === 'next' || value === 'restored'
}

export function parseWindowCloseBehaviorSettings(value: unknown): WindowCloseBehaviorSettings | null {
  if (!value || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  if (!isWindowCloseBehavior(record.closeBehavior) || typeof record.trayAvailable !== 'boolean') {
    return null
  }
  return {
    closeBehavior: record.closeBehavior,
    trayAvailable: record.trayAvailable,
  }
}

export function dispatchSystemTrayAction(action: unknown, player: SystemTrayPlayer): boolean {
  if (!isSystemTrayAction(action)) return false
  if (action === 'restored') {
    if (!player.track || !player.resumeFromTray) return false
    player.resumeFromTray()
    return true
  }
  if (action === 'previous') {
    player.previous()
    return true
  }
  if (action === 'next') {
    player.next()
    return true
  }
  if (!player.track) return false
  player.togglePlayback()
  return true
}
