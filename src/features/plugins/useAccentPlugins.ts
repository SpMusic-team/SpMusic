import { useSyncExternalStore } from 'react'
import { parseRegistry, type Registry } from './accentPack'

const key = 'spmusic.plugins.accents.v1'
function read() {
  try {
    return parseRegistry(localStorage.getItem(key))
  } catch {
    return null
  }
}

let snapshot = read()
const listeners = new Set<() => void>()
function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function useAccentPlugins() {
  return useSyncExternalStore(subscribe, () => snapshot)
}

export function changePlugins(change: (current: Registry | null) => Registry) {
  const next = change(snapshot)
  try {
    localStorage.setItem(key, JSON.stringify(next))
  } catch {
    throw new Error('无法保存插件，请检查本地存储。')
  }
  snapshot = next
  listeners.forEach(listener => listener())
}

export function useActiveAccent() {
  const registry = useAccentPlugins()
  const pack = registry?.packages.find(item => item.id === registry.active)
  return pack?.config ?? pack
}
