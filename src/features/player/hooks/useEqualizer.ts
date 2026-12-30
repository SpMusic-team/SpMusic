import { useEffect, useRef, useState } from 'react'
import { cachedAudio } from '../services/audioPreferences'
import { layout } from '../model/audioPresets'
import type { PreviewValues } from '../components/settingsPreferences'
import type { Preset } from '../model/equalizer'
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

export function useEqualizer(trackId?: string, volume=100) {
  const [s, set] = useState(() => forTrack(readEqualizer(), trackId))
  const [previous, setPrevious] = useState(trackId)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const latest = useRef(s)
  const queue = useRef<{ pending?: Settings; running: boolean }>({ running: false })

  useEffect(() => {
    const audio = (event:Event) => {
      const values = (event as CustomEvent<PreviewValues>).detail
      set(old => {
        const curve = Object.keys(values).some(k=>k.startsWith('图形均衡器频段/')) ? layout(old.curve, values) : old.curve
        return {...old,curve,auto:values['均衡器/自动保存']!==false}
      })
    }
    const presetsChanged = (event:Event) => {
      const {action,payload} = (event as CustomEvent).detail
      if (action==='export') {
        const entries = [...presets,...latest.current.bank].filter(p=>payload.includes(p.graphic?'图形均衡器':'参数均衡器'))
        const link = document.createElement('a')
        link.href = URL.createObjectURL(new Blob([JSON.stringify(entries,null,2)],{type:'application/json'}))
        link.download = 'SpMusic-EQ.json'
        link.click()
        setTimeout(()=>URL.revokeObjectURL(link.href),10000)
        return
      }
      set(old => {
        if (action==='恢复混响预设') return {...old,rooms:{},room:Array<number>(7).fill(0),reverb:false}
        if (action==='恢复均衡器预设') return {...old,curve:presets[0],fallback:presets[0],bank:old.bank.filter(p=>!p.name.startsWith('AutoEq · ')&&!presets.some(b=>b.name===p.name))}
        const imported = payload as Preset[]
        if (action==='apply') return {...old,curve:imported[0]}
        const bank = new Map([...old.bank,...imported].map(p=>[p.name,p]))
        return {...old,bank:[...bank.values()]}
      })
    }
    window.addEventListener('spmusic-audio',audio)
    window.addEventListener('spmusic-presets',presetsChanged)
    return () => {
      window.removeEventListener('spmusic-audio',audio)
      window.removeEventListener('spmusic-presets',presetsChanged)
    }
  }, [])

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
      const smooth = cachedAudio()['均衡器/平滑 均衡器/音调 增益'] === true
      const factor = smooth ? Math.min(1,Math.max(0,(100-volume)/20)) : 1
      const trim = (gain:number) => gain>0 ? gain*factor : gain
      commands.pending = factor===1 ? s : {...s,curve:{...s.curve,bass:trim(s.curve.bass),treble:trim(s.curve.treble),
        gain:trim(s.curve.gain),bands:s.curve.bands.map(b=>({...b,gain:trim(b.gain)}))}}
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
  }, [s, attempt, volume])
  return { s, set, failed, retry: () => setAttempt(n => n + 1) }
}
