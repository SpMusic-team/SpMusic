import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { presets, readEqualizer, storageKey } from '../model/equalizer'
import { setAudioEqualizer } from '../services/audioCommands'

type Settings = ReturnType<typeof readEqualizer>

function forTrack(state: Settings, id?: string): Settings {
  if (state.locked) return state
  const assigned = id && state.bank.find(p => p.assigned === id)
  if (assigned) return { ...state, curve: assigned }
  if (state.curve.assigned && state.curve.assigned !== id) {
    return { ...state, curve: state.fallback ?? presets[0] }
  }
  return state
}

function persist(s: Settings) {
  try { localStorage.setItem(storageKey, JSON.stringify(s)) }
  catch { toast.error('均衡器设置无法保存到本机') }
}

export function useEqualizer(trackId?: string) {
  const [s, set] = useState(() => forTrack(readEqualizer(), trackId))
  const [previous, setPrevious] = useState(trackId)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const latest = useRef(s)
  const queue = useRef<{ pending?: Settings; running: boolean }>({ running: false })

  if (previous !== trackId) {
    setPrevious(trackId)
    set(forTrack(s, trackId))
  }
  if (!s.curve.assigned && s.curve !== s.fallback) set({ ...s, fallback: s.curve })

  useEffect(() => {
    latest.current = s
    const timer = window.setTimeout(() => persist(s), 150)
    return () => window.clearTimeout(timer)
  }, [s])
  useEffect(() => {
    const flush = () => persist(latest.current)
    window.addEventListener('pagehide', flush)
    return () => { window.removeEventListener('pagehide', flush); flush() }
  }, [])

  useEffect(() => {
    // Serialize IPC and replace pending slider positions, never replay a backlog.
    const commands = queue.current
    const run = async () => {
      commands.pending = s
      if (commands.running) return
      commands.running = true
      try {
        while (commands.pending) {
          const current = commands.pending
          commands.pending = undefined
          try {
            await setAudioEqualizer(current)
            setFailed(false)
          } catch {
            if (!commands.pending) setFailed(true)
          }
        }
      } finally { commands.running = false }
    }
    // A minimized WebView can suspend animation frames while tracks advance.
    if (document.hidden) {
      void run()
      return
    }
    const flush = () => {
      cancelAnimationFrame(frame)
      document.removeEventListener('visibilitychange', flush)
      void run()
    }
    const frame = requestAnimationFrame(flush)
    document.addEventListener('visibilitychange', flush)
    return () => {
      cancelAnimationFrame(frame)
      document.removeEventListener('visibilitychange', flush)
    }
  }, [s, attempt])
  return { s, set, failed, retry: () => setAttempt(n => n + 1) }
}
