import { useOutputInfo } from '../services/audioPreferences'
import { readEqualizer } from '../model/equalizer'
import { presetAction } from '../model/audioPresets'
import { invoke } from '@tauri-apps/api/core'
import { useState, useRef, type CSSProperties } from 'react'
import { AudioLines, Bluetooth, Cpu, Headphones, Usb, Volume2, type LucideIcon } from 'lucide-react'
import { devices, driverFor, gain, isExclusive } from './audioPages'
import type { Preference, PreviewValues } from './settingsPreferences'
import '../styles/player/settings-audio.css'

const symbols: Record<string, LucideIcon> = { '有线耳机':Headphones, 扬声器:Volume2, 蓝牙:Bluetooth, 'USB DAC':Usb }
export function DeviceIcon({ name }: { name: string }) {
  const Icon = symbols[name] ?? Cpu
  return <Icon aria-hidden />
}

export function AudioKnob({ item, value, change }: { item: Preference, value: number, change: (v:number) => void }) {
  const [min,max,step,,,unit] = item.range!
  const drag = useRef<{ x:number, y:number, start:number } | null>(null)
  const digits = unit === 'dB' ? 1 : Math.max(0,-Math.floor(Math.log10(step)))
  const text = value.toFixed(digits)+unit
  const angle = (value-min)/(max-min)*300-150
  function adjust(raw: number) {
    change(Number(Math.min(max,Math.max(min,Math.round(raw/step)*step)).toFixed(digits)))
  }
  return <div className="audio-knob">
    <div role="slider" tabIndex={0} aria-label={item.title} aria-valuetext={text} aria-valuemin={min} aria-valuemax={max} aria-valuenow={value}
      style={{'--angle':angle+'deg'} as CSSProperties}
      onPointerDown={event => {
        if (!event.isPrimary || event.button !== 0) return
        event.currentTarget.setPointerCapture(event.pointerId)
        drag.current = { x:event.clientX,y:event.clientY,start:value }
      }}
      onPointerMove={event => {
        const point = drag.current
        if (!point || !event.currentTarget.hasPointerCapture(event.pointerId)) return
        const rect = event.currentTarget.getBoundingClientRect()
        const x = event.clientX-rect.left-rect.width/2
        const y = rect.top+rect.height/2-event.clientY
        if (Math.hypot(point.x-rect.left-rect.width/2,point.y-rect.top-rect.height/2) < rect.width*.22) {
          adjust(point.start+(event.clientX-point.x+point.y-event.clientY)*(max-min)/320)
        } else if (Math.hypot(x,y) > rect.width*.15) {
          const degrees = Math.atan2(x,y)*180/Math.PI
          if (Math.abs(degrees-angle)<180) adjust(min+(degrees+150)/300*(max-min))
        }
      }}
      onLostPointerCapture={() => { drag.current = null }}
      onDoubleClick={() => change(Number(item.initial))}
      onKeyDown={event => {
        const keys: Record<string,number> = { ArrowRight:value+step,ArrowLeft:value-step,Home:min,End:max,PageUp:value+10*step,PageDown:value-10*step }
        if (Object.hasOwn(keys,event.key)) { event.preventDefault(); adjust(keys[event.key]) }
      }} />
    <output>{text}</output>
  </div>
}

export function AutoEqSuggestion({values}:{values:PreviewValues}) {
  const [hidden,hide]=useState(false)
  const key='spmusic.autoeq.dismissed'
  const name=String(values[values['音频输出/输出设备']+'/绑定设备'] ?? '')
  if (!name || hidden || localStorage.getItem(key)===name) return null
  const match=readEqualizer().bank.find(p=>{
    if (!p.name.startsWith('AutoEq · ')) return false
    const model=p.name.slice('AutoEq · '.length).replace(/\s*ParametricEQ$/i,'').trim()
    return model.length>=3 && name.toLowerCase().includes(model.toLowerCase())
  })
  if (!match) return null
  return <aside className="audio-probe">{name} · {match.name}
    <button onClick={()=>{presetAction('apply',[match]);hide(true)}}>应用预设</button>
    <button onClick={()=>{localStorage.setItem(key,name);hide(true)}}>忽略</button>
  </aside>
}

export function FormatProbe({endpoint}:{endpoint:string}) {
  const [busy,setBusy]=useState(false)
  const [result,setResult]=useState<string[]>()
  async function probe() {
    setBusy(true)
    try {
      const rows=await invoke<string[]>('audio_probe_formats',{endpoint})
      setResult(rows.length ? rows : ['驱动未报告支持的双声道整数 PCM 格式'])
    } catch (error) { setResult([String(error)]) }
    finally { setBusy(false) }
  }
  return <aside className="audio-probe">
    <button disabled={busy || endpoint==='未绑定'} onClick={probe}>{busy?'正在检测…':'检测独占格式'}</button>
    <div aria-live="polite">{result?.map(row=><span key={row}>{row}</span>)}</div>
    {result && <small>驱动声明的双声道 PCM 容器。实际输出以打开音轨时的独占协商为准。</small>}
  </aside>
}

function outputMode(device:string,values:PreviewValues) {
  const driver = driverFor(device,values)
  if (isExclusive(device,values)) return driver==='ASIO'?'ASIO':'独占'
  return driver==='自动' && values['比特完美/64-bit 音频输出链路']===true?'独占 · 64 位':'共享'
}

type AudioProps = { values: PreviewValues, navigate: (name:string) => void }
export function AudioDetail({ item, values, navigate }: AudioProps & {item:Preference}) {
  const outputs = devices
  return <div className="audio-links">{outputs.map(device=>
    <button key={device} onClick={()=>navigate(device+' › '+(item.target==='跟随音轨采样率'?'采样率':item.target))}>
      <DeviceIcon name={device}/>{device} → <u>{outputMode(device,values)}</u>
    </button>)}</div>
}
export function AudioInfo({ values,navigate }: AudioProps) {
  const info = useOutputInfo(true)
  const output = String(values['音频输出/输出设备'] ?? '跟随系统默认')
  const device = devices.includes(output) ? output : '系统默认'
  return <div className="audio-info-chain">
    <p>系统默认 · {info?.default ?? '未检测到设备'}</p>
    <p>最近的输出记录（新到旧）</p>
    {info?.history.slice(0,4).map((entry,i)=><p key={i}>{entry}</p>)}
    {!info?.history.length && <p>暂无播放记录，无法确认输出格式</p>}
    <p>下次播放使用的设置</p>
    {[gain,'均衡器','重采样','比特完美','音频输出',device].map(name=>
      <div key={name}><AudioLines aria-hidden/><button onClick={()=>navigate(name)}>
        {name===device ? output+' · '+outputMode(device,values) : name}
      </button></div>)}
  </div>
}
