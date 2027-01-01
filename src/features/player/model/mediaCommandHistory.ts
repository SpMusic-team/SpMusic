type Entry = { id: number; time: string; action: string; result: string }

const listeners = new Set<() => void>()
let entries: Entry[] = []
let sequence = 0

export function subscribeMediaCommands(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export const mediaCommands = () => entries

const labels: Record<string, string> = {
  play: '播放', pause: '暂停', previous: '上一首', next: '下一首',
  'repeat-none': '关闭重复', 'repeat-track': '单曲循环', 'repeat-list': '列表循环',
  'shuffle-on': '开启随机', 'shuffle-off': '关闭随机',
}

export function recordMediaCommand(action: string, result: string) {
  entries = [{ id: ++sequence, time: new Date().toLocaleTimeString(), action: labels[action] ?? action, result },
    ...entries.slice(0, 29)]
  listeners.forEach(listener => listener())
}

export function clearMediaCommands() {
  if (!entries.length) return
  entries = []
  listeners.forEach(listener => listener())
}
