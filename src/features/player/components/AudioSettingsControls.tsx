import { useRef, type CSSProperties } from 'react'
import { AudioLines, Bluetooth, Cpu, Headphones, Usb, Volume2, type LucideIcon } from 'lucide-react'
import { devices, driverFor, gain, remaster } from './audioPages'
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

type AudioProps = { values: PreviewValues, navigate: (name:string) => void }
export function AudioDetail({ item, values, navigate }: AudioProps & {item:Preference}) {
  const outputs = item.target === remaster ? ['USB DAC'] : devices
  return <div className="audio-links">{outputs.map(device=>
    <button key={device} onClick={()=>navigate(device+' › '+(item.target==='跟随音轨采样率'?'采样率':item.target))}>
      <DeviceIcon name={device}/>{device} → <u>{driverFor(device,values)}</u>
    </button>)}</div>
}
export function AudioInfo({ values,navigate }: AudioProps) {
  const output = String(values['音频输出/输出设备'] ?? '跟随系统默认')
  const device = devices.includes(output) ? output : '系统默认'
  return <div className="audio-info-chain">
    <p>配置预览 · 不代表实际播放链路</p>
    {[gain,'均衡器','重采样','比特完美','音频输出',device].map(name=>
      <div key={name}><AudioLines aria-hidden/><button onClick={()=>navigate(name)}>
        {name===device ? output+' · '+driverFor(device,values) : name}
      </button></div>)}
  </div>
}
