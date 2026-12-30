import { cachedAudio } from '../services/audioPreferences'
import { useEffect, useEffectEvent, useRef, useState, type CSSProperties } from 'react'

type Props = {
  label: string; value: number; set: (value: number) => void; min?: number; max?: number
  step?: number; reset?: number; suffix?: string; vertical?: boolean; disabled?: boolean; log?: boolean
}
export function Control({label,value,set,min=0,max=100,step=1,reset=0,suffix='%',vertical,disabled,log}: Props) {
  const drag = useRef<{ x: number; y: number; fraction: number; height: number; pending: boolean } | null>(null)
  const fraction = log ? Math.log(value/min)/Math.log(max/min) : (value-min)/(max-min)
  const digits = step === 1 ? 0 : step === .1 ? 1 : 2
  const [draft,setDraft] = useState<string>()
  const [prefs] = useState(cachedAudio)
  const tone = label==='高音'||label==='低音'
  const mode = vertical ? prefs['均衡器/均衡器值'] ?? '分贝' : tone ? prefs['均衡器/音调值'] ?? '%' : undefined
  const scale = mode==='分贝' && tone ? .15 : mode==='%' && vertical ? 100/15 : 1
  const unit = mode==='分贝'?'dB':mode==='%'?'%':suffix
  const display = (value*scale).toFixed(scale===1?digits:1)
  const text = display + unit
  const change = (v: number) => {
    if (!disabled) set(Number(Math.min(max,Math.max(min,v)).toFixed(digits)))
  }
  const element=useRef<HTMLDivElement>(null)
  const wheel=useEffectEvent((event:WheelEvent)=>{
    if(disabled || event.ctrlKey || !event.deltaY || document.activeElement!==element.current) return
    event.preventDefault()
    event.stopPropagation()
    change(value-Math.sign(event.deltaY)*step)
  })
  useEffect(()=>{
    const node=element.current!
    const handler=(event:WheelEvent)=>wheel(event)
    node.addEventListener('wheel',handler,{passive:false})
    return ()=>node.removeEventListener('wheel',handler)
  },[])
  function move(pos: number) {
    change(log ? min * (max/min) ** pos : min + (max-min)*pos)
  }
  const start = min < 0 ? .5 : 0
  return <div className={vertical?'eq-fader':'eq-knob'} data-disabled={disabled || undefined}
    style={{'--position':fraction*100+'%','--angle':(-150+300*fraction)+'deg'} as CSSProperties}>
    <div ref={element} className="eq-control" tabIndex={disabled?-1:0} role="slider" aria-label={label} aria-disabled={!!disabled}
      aria-orientation="vertical" aria-valuemin={min} aria-valuemax={max} aria-valuenow={value} aria-valuetext={text}
      onDoubleClick={()=>change(reset)}
      title="上下拖动调节，双击复位，聚焦后可使用滚轮或方向键"
      onPointerDown={e=>{
        if (disabled || e.button !== 0 || !e.isPrimary) return
        const el=e.currentTarget
        el.focus({preventScroll:true})
        el.setPointerCapture(e.pointerId)
        const r=el.getBoundingClientRect()
        const height=vertical ? r.height*.84 : Math.max(150,r.height*1.6)
        const pos=vertical && !(e.target as HTMLElement).closest('.eq-thumb') ? .5+(r.top+r.height/2-e.clientY)/height : fraction
        const pending=e.pointerType==='touch' && Boolean(el.closest('.eq-strip'))
        drag.current={x:e.clientX,y:e.clientY,fraction:pos,height,pending}
        if (!pending && pos!==fraction) move(pos)
      }}
      onPointerMove={e=>{
        const d=drag.current
        if (!d || !e.currentTarget.hasPointerCapture(e.pointerId)) return
        if(d.pending){
          if(Math.abs(e.clientY-d.y)<Math.max(5,Math.abs(e.clientX-d.x))) return
          d.pending=false
        }
        move(d.fraction+(d.y-e.clientY)/d.height)
      }}
      onPointerUp={e=>{
        const d=drag.current
        if(d?.pending && Math.hypot(e.clientX-d.x,e.clientY-d.y)<8) move(d.fraction)
      }}
      onLostPointerCapture={()=>{drag.current=null}}
      onKeyDown={e=>{
        const keys:Record<string,number>={ArrowUp:value+step,ArrowRight:value+step,ArrowDown:value-step,ArrowLeft:value-step,
          PageUp:value+step*10,PageDown:value-step*10,Home:min,End:max,Enter:reset}
        if (Object.hasOwn(keys,e.key)) { e.preventDefault(); e.stopPropagation(); change(keys[e.key]) }
      }}>
      {vertical ? <span className="eq-track"><span className="eq-thumb" /></span> : <>
        <svg viewBox="0 0 100 100" aria-hidden="true">
          <circle cx="50" cy="50" r="48" pathLength="360" strokeDasharray={Math.abs(fraction-start)*300+' 360'}
            transform={'rotate('+(-240+Math.min(start,fraction)*300)+' 50 50)'} />
        </svg>
        <span className="eq-pointer" /></>}
    </div>
    <label className="eq-readout"><span>{label}{mode!=='隐藏' && unit && <small> {unit}</small>}</span>
      <input hidden={mode==='隐藏'} aria-label={label+'数值'} inputMode="decimal" disabled={disabled} value={draft ?? display}
        onFocus={e=>e.currentTarget.select()}
        onChange={e=>setDraft(e.target.value)}
        onKeyDown={e=>{
          e.stopPropagation()
          if(e.key==='Enter') e.currentTarget.blur()
          if(e.key==='Escape') { e.currentTarget.value=''; e.currentTarget.blur() }
        }}
        onBlur={e=>{
          const raw=e.currentTarget.value.trim().replace(',','.')
          if(raw && Number.isFinite(Number(raw))) change(Number(raw)/scale)
          setDraft(undefined)
        }} />
    </label>
  </div>
}

export function Fader({label,value,set,disabled}: Props) {
  return <Control vertical label={label} min={-15} max={15} step={.1} suffix="" value={value} set={set} disabled={disabled} />
}
