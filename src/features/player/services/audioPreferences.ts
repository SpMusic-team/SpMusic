import { useEffect, useState } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { toast } from 'sonner'
import type { PreviewValues } from '../components/settingsPreferences'
import { audioPages } from '../components/audioPages'

export type OutputInfo = { devices:string[], asioDrivers?:string[], default?:string, history:string[], exclusive:boolean }
const key = 'spmusic.audio.v1'
const audioValues = (values:PreviewValues) => Object.fromEntries(Object.entries(values)
  .filter(([name]) => Object.hasOwn(audioPages,name.split('/')[0])))
const desktop = () => typeof window !== 'undefined' && isTauri()
export function cachedAudio(): PreviewValues {
  try { return audioValues(JSON.parse(localStorage.getItem(key) ?? '{}')) }
  catch { return {} }
}
export async function outputInfo(): Promise<OutputInfo> {
  if (desktop()) return invoke('audio_output_info')
  return {devices:[],history:[],exclusive:false}
}
let writes = Promise.resolve()
export async function loadAudio() {
  await writes
  const values = desktop() ? await invoke<PreviewValues>('audio_preferences') : cachedAudio()
  localStorage.setItem(key,JSON.stringify(values))
  return values
}
export function saveAudio(before:PreviewValues, after:PreviewValues) {
  const values = audioValues(after)
  const encoded = JSON.stringify(values)
  if (encoded === JSON.stringify(audioValues(before))) return
  const persist = async () => {
    if (desktop()) await invoke('audio_preferences',{values})
    localStorage.setItem(key,encoded)
    window.dispatchEvent(new CustomEvent('spmusic-audio',{detail:values}))
  }
  writes = writes.then(persist).catch(error => { toast.error('音频设置保存失败，重新打开设置可核对已保存的值。'+String(error)) })
}
export function useOutputInfo(enabled:boolean) {
  const [info,setInfo] = useState<OutputInfo>()
  useEffect(() => {
    if (!enabled) return
    let active = true
    function refresh() {
      void outputInfo().then(result => { if (active) setInfo(result) })
        .catch(error => { if (active) setInfo({devices:[],history:[String(error)],exclusive:false}) })
    }
    refresh()
    const timer = window.setInterval(refresh,3000)
    return () => { active = false; window.clearInterval(timer) }
  }, [enabled])
  return info
}
