import type { PlayerVolumeViewModel } from '../model/playerUiViewModel'
import { layout } from '../model/audioPresets'
import { cachedAudio } from '../services/audioPreferences'
import { useEqualizer } from '../hooks/useEqualizer'
import type { Track } from '../model/playerTypes'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { ArrowBack, Check, ExpandMore, Tune, MoreVert, Lock, LockOpen, Palette, Edit, Add, Restore, Save, GraphicEq, SurroundSound, Delete, Close } from '@/icons/material/EqualizerIcons'
import { AnimatePresence, motion, useIsPresent } from 'motion/react'
import { toast } from 'sonner'
import { Dialog, DialogClose, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { useAppearanceMotion } from '@/features/appearance/hooks/useAppearance'
import { mergePowerampPresets, parsePowerampEqJson } from '../services/powerampEq'
import { channels, colors, filters, frequencies, newBand, presets, resizeBands, reverbLabels, spaces, toneDefaults, type Band, type Preset } from '../model/equalizer'
import { Control, Fader } from './EqualizerControls'
import { EqualizerPresets } from './EqualizerPresets'
import { equalizerKey } from './equalizerFocus'
import { available, focusSetting, moveSettingsFocus } from './settingsFocus'
import '../styles/player/equalizer.css'

const pages = ['均衡器','音调','混响']
const icons = [GraphicEq,Tune,SurroundSound]
const paths = ['M1 5H9Q18 5 23 17','M1 17Q6 5 15 5H23','M1 17Q7 17 8 7H16Q17 17 23 17','M1 17C11 17 8 4 12 4S13 17 23 17','M1 6H8C14 6 10 17 16 17H23','M1 17H8C14 17 10 6 16 6H23','M1 17Q5 17 6 6H18Q19 17 23 17']
function FilterIcon({index}:{index:number}) {
  return <svg width="26" height="22" viewBox="0 0 24 22" aria-hidden="true"><path d={paths[index]} fill="none" stroke="currentColor" strokeWidth="2"/></svg>
}

type EditorProps = { spectrum?: ReactNode; close: () => void; paused: boolean; track?: Track | null; volume: PlayerVolumeViewModel }

// Keep the processing session alive while the editor is closed.
export function Equalizer({ visible, ...props }: EditorProps & { visible: boolean }) {
  const session = useEqualizer(props.track?.id,props.volume.valuePercent)
  return <AnimatePresence>
    {visible && <Editor {...props} {...session} />}
  </AnimatePresence>
}

function Editor({spectrum,close,paused,track,volume,s,set,failed,retry}: EditorProps & ReturnType<typeof useEqualizer>) {
  const {disabled:still, libraryNavigation}=useAppearanceMotion()
  const present = useIsPresent()
  const {curve,mix,locked}=s
  const [tab,setTab]=useState(0)
  const [panel,setPanel]=useState('')
  const [index,setIndex]=useState(0)
  const [selected,select]=useState<number[]|null>(null)
  const [name,setName]=useState('')
  const [assign,setAssign]=useState(false)
  const [roomName,setRoomName]=useState('')
  const [error,setError]=useState('')
  const strip=useRef<HTMLDivElement>(null)
  const file=useRef<HTMLInputElement>(null)
  const band=curve.bands[index]
  const user=s.bank.some(p=>p.name===curve.name)
  const [direction,setDirection]=useState(1)
  const surface=useRef<HTMLElement>(null)
  const dialog=useRef<HTMLDivElement>(null)
  const selectionOrigin=useRef<HTMLElement | null>(null)
  const selecting=selected!==null
  const dialogOrigin=useRef<HTMLElement | null>(null)
  const enteredFromKeyboard=useRef(false)
  useLayoutEffect(()=>{
    // Preset options can replace the contents of an already open dialog.
    if(panel && enteredFromKeyboard.current) focusSetting(dialog.current?.querySelector('form input,footer button'))
  },[panel])
  useLayoutEffect(()=>{
    if(!present || paused) return
    focusSetting(surface.current?.querySelector('.eq-header nav [aria-pressed=true]'))
  },[present,paused,tab])
  useLayoutEffect(()=>{
    if(selecting && !panel){
      focusSetting(strip.current?.querySelector('.eq-check[aria-pressed=true]') ?? strip.current?.querySelector('.eq-check'))
    }else if(!selecting && selectionOrigin.current){
      if(!panel) focusSetting(selectionOrigin.current)
      selectionOrigin.current=null
    }
  },[selecting,panel])
  function beginSelection(indices:number[],origin:HTMLElement){
    selectionOrigin.current=origin
    select(indices)
  }
  const back=useCallback(()=>{
    close()
    requestAnimationFrame(()=>{
      const dock=document.querySelector<HTMLElement>('.playlist-playback-nav button[aria-label="均衡器"]')
      focusSetting(available(dock)?dock:document.querySelector('.settings-trigger:not([inert] *)'))
    })
  },[close])
  function navigate(next:number) {
    if(next===tab) return
    setDirection(next>tab?1:-1)
    setTab(next)
    select(null)
  }
  useEffect(()=>{
    if(paused || !present) return
    function key(e:KeyboardEvent){
      if(e.key!=='Escape'||e.isComposing||e.repeat||panel||document.querySelector('[role="dialog"]')||e.target instanceof HTMLInputElement) return
      e.preventDefault()
      e.stopPropagation()
      if(selected) select(null)
      else back()
    }
    window.addEventListener('keydown',key,true)
    return ()=>window.removeEventListener('keydown',key,true)
  },[paused,present,selected,panel,back])
  function edit(patch:Partial<Preset>) {
    if(locked) return
    set(old=>{
      const curve={...old.curve,...patch}
      return {...old,curve,bank:old.auto?old.bank.map(p=>p.name===curve.name?curve:p):old.bank}
    })
  }
  function changeBand(i:number,patch:Partial<Band>) {
    if(curve.bands[i].locked && patch.locked===undefined) return
    edit({bands:curve.bands.map((b,n)=>i===n?{...b,...patch}:b)})
  }
  function add(){
    const n=curve.bands.length
    if(n>=32||locked) return
    edit({bands:[...curve.bands,{...newBand(frequencies[n%10]),color:n%colors.length}]})
    requestAnimationFrame(()=>strip.current?.scrollTo({left:strip.current.scrollWidth,behavior:still?'instant':'smooth'}))
  }
  function open(dialog:string,i=0){
    if(!panel && document.activeElement instanceof HTMLElement){
      dialogOrigin.current=document.activeElement
      enteredFromKeyboard.current=document.activeElement.matches(':focus-visible')
    }
    setError('')
    setIndex(i)
    if(dialog!=='删除频段？') select(null)
    setPanel(dialog)
    setName(dialog==='保存混响'?roomName:user?curve.name:'')
    setAssign(Boolean(curve.assigned && curve.assigned===track?.id))
  }
  function choose(p:Preset) {
    const values = cachedAudio()
    set({...s,curve:Object.keys(values).some(k=>k.startsWith('图形均衡器频段/'))?layout(p,values):p})
    select(null)
    setPanel('')
    if(strip.current) strip.current.scrollLeft=0
  }
  function save(){
    const title=name.trim()
    if(!title) return
    if(panel==='保存混响'){
      if(Object.hasOwn(spaces,title)) return setError('请使用其他名称')
      set({...s,rooms:{...s.rooms,[title]:s.room}})
      setRoomName(title)
    }else{
      if(presets.some(p=>p.name===title)||s.bank.some(p=>p.name===title && p.name!==curve.name)) return setError('预设名称已存在')
      const next={...curve,name:title,assigned:panel==='重命名'?curve.assigned:assign?track?.id:undefined}
      set({...s,curve:next,bank:[next,...s.bank.filter(p=>p.name!==title&&(panel!=='重命名'||p.name!==curve.name)).map(p=>next.assigned && p.assigned===next.assigned ? {...p,assigned:undefined} : p)]})
    }
    setPanel('')
  }
  function exportPreset(){
    const url=URL.createObjectURL(new Blob([JSON.stringify({...curve,assigned:undefined},null,2)],{type:'application/json'}))
    const a=document.createElement('a')
    a.download=curve.name+'.json'
    a.href=url
    a.click()
    window.setTimeout(()=>URL.revokeObjectURL(url),1000)
  }
  async function importPreset(input:File) {
    try{
      if(input.size>1024*1024) throw Error()
      const imported=parsePowerampEqJson(await input.text())
      if(!imported.length) throw Error()
      const {added,resolved}=mergePowerampPresets(s.bank,imported)
      set({...s,curve:resolved[0],bank:[...added,...s.bank]})
      select(null)
      if(added.length>1) toast.success(`已导入 ${added.length} 个均衡器预设`)
    }catch{toast.error('请选择有效的 SPMusic 或 Poweramp 均衡器 JSON 预设')}
  }
  const patchMix=(part:Partial<typeof mix>)=>set({...s,mix:{...mix,...part}})
  const roomKnob=(i:number)=><Control key={i} label={reverbLabels[i]} value={s.room[i]} min={0} max={1} step={.01} suffix=""
    disabled={!s.reverb} set={v=>set({...s,room:s.room.map((a,j)=>i===j?v:a)})}/>
  const options = panel==='声道'?channels:panel==='滤波器'?filters:panel==='颜色'?colors:[]
  // A touchscreen drag can suppress the following compatibility mouse click in
  // Chromium. Activate a stationary tap once, leaving scroll and pinch native.
  useEffect(()=>{
    const el=surface.current!
    let tap: {button:HTMLButtonElement;x:number;y:number}|undefined
    function start(e:TouchEvent) {
      const button=e.target instanceof Element ? e.target.closest('button') : null
      tap=button && el.contains(button) && !button.disabled && e.touches.length===1
        ? {button,x:e.touches[0].clientX,y:e.touches[0].clientY}:undefined
    }
    function cancel(){tap=undefined}
    function move(e:TouchEvent){
      const point=e.changedTouches[0]
      if(tap && Math.hypot(tap.x-point.clientX,tap.y-point.clientY)>10) cancel()
    }
    function end(e:TouchEvent){
      move(e)
      if(tap && e.cancelable && !e.touches.length){
        e.preventDefault()
        tap.button.click()
      }
      cancel()
    }
    el.addEventListener('touchstart',start,{passive:true})
    el.addEventListener('touchmove',move,{passive:true})
    el.addEventListener('touchcancel',cancel)
    el.addEventListener('touchend',end,{passive:false})
    return ()=>{
      el.removeEventListener('touchstart',start)
      el.removeEventListener('touchmove',move)
      el.removeEventListener('touchcancel',cancel)
      el.removeEventListener('touchend',end)
    }
  },[])
  const swipe=useRef<{id:number;x:number;y:number}|null>(null)
  return <motion.section ref={surface} className="eq-page" aria-label="音频效果" data-still={still||undefined}
    onKeyDown={e=>equalizerKey(e,navigate)}
    initial={still ? false : {opacity:0,y:32}} animate={{opacity:1,y:0}} exit={{opacity:0,y:still?0:24}}
    transition={libraryNavigation.transition} inert={paused || !present || undefined}>
    <header className="eq-header">
      <button onClick={back} aria-label="返回"><ArrowBack/></button>
      <nav aria-label="音效页面">{pages.map((label,i)=>{
        const Icon=icons[i]
        return <button key={label} tabIndex={tab===i?0:-1} aria-pressed={tab===i} onClick={()=>navigate(i)}><Icon/>{label}</button>
      })}</nav>
      {failed && <button onClick={retry}>音效应用失败，重试</button>}
      <small className="eq-key-hint">← → 切换控件 · ↑ ↓ 调节 · F2 输入 · Enter 复位</small>
    </header>
    <div className="eq-stage" onPointerDown={e=>{
      swipe.current=e.pointerType==='touch' && e.isPrimary && !(e.target as Element).closest('button,input,.eq-strip')
        ? {id:e.pointerId,x:e.clientX,y:e.clientY}:null
    }} onPointerCancel={()=>{swipe.current=null}} onPointerUp={e=>{
      const start=swipe.current
      swipe.current=null
      if(start?.id!==e.pointerId) return
      const dx=e.clientX-start.x
      if(Math.abs(dx)>70&&Math.abs(dx)>2*Math.abs(e.clientY-start.y)) navigate(Math.max(0,Math.min(2,tab-Math.sign(dx))))
    }}>
    <motion.div className="eq-view" key={tab} initial={{opacity:0,x:still?0:direction*70}} animate={{opacity:1,x:0}} transition={{duration:still?0:.24,ease:'easeOut'}}>
    {tab===0?<><div className="eq-toolbar">
      <button title="切换预设" aria-label="预设" onClick={()=>open('预设')} disabled={locked}><GraphicEq/>{curve.name}<ExpandMore/></button>
      <button aria-label="预设选项" onClick={()=>open('预设选项')}><MoreVert/></button>
      {locked && <button onClick={()=>set({...s,locked:false})}><Lock/>解锁</button>}
      {curve.graphic && <button disabled={locked} onClick={()=>open('频段数量')}>{curve.bands.length} 段<ExpandMore/></button>}
      <span/>
      {([['eq','均衡器'],['tone','音调'],['limiter','压限器']] as const).map(([k,title])=><button key={k} role="switch" aria-checked={s[k]} disabled={locked} onClick={()=>set({...s,[k]:!s[k]})}>{title}</button>)}
    </div>
    <div className="eq-main">
      {spectrum}
      <Fader label="增益" value={curve.gain} disabled={locked||!s.eq} set={gain=>edit({gain})}/>
      <div className="eq-strip" ref={strip} data-graphic={curve.graphic} onWheel={e=>{
        const el=e.currentTarget
        if(el.scrollWidth>el.clientWidth && !e.deltaX && !(e.target as Element).closest('[role="slider"]:focus')) el.scrollLeft+=e.deltaY
      }}>
        {curve.bands.map((b,i)=>{
          const disabled=locked||!s.eq||b.locked
          const editBand=(title:string)=>open(title,i)
          return curve.graphic?<Fader key={i} label={b.hz>=1000?b.hz/1000+'k':String(b.hz)} value={b.gain} disabled={disabled} set={gain=>changeBand(i,{gain})}/>:
          <section className="eq-band" aria-label={'频段 '+(i+1)} key={i} style={{'--band':colors[b.color]} as CSSProperties}>
            <div className="eq-band-fader" inert={selecting}><Fader label="增益" value={b.gain} disabled={disabled} set={gain=>changeBand(i,{gain})}/></div>
            <div className="eq-band-body" inert={selecting}>
              <div><button disabled={disabled} onClick={()=>editBand('声道')} aria-label={'声道 '+channels[b.channel]}>{channels[b.channel]}</button>
                <button disabled={disabled} aria-label={'滤波器 '+filters[b.filter]} title={filters[b.filter]} onClick={()=>editBand('滤波器')}><FilterIcon index={b.filter}/></button></div>
              <Control label="Q" value={b.q} min={.1} max={20} step={.01} suffix="" log reset={1.5} disabled={disabled} set={q=>changeBand(i,{q})}/>
              <Control label="频率" value={b.hz} min={10} max={24000} suffix=" Hz" log reset={31} disabled={disabled} set={hz=>changeBand(i,{hz})}/>
            </div>
            <div className="eq-tools" inert={selecting}>
              <button disabled={locked} aria-label={b.locked?'解锁频段':'锁定频段'} onClick={()=>changeBand(i,{locked:!b.locked})}>{b.locked?<Lock/>:<LockOpen/>}</button>
              <button disabled={disabled} aria-label="频段颜色" onClick={()=>editBand('颜色')}><Palette/></button>
              <button disabled={locked} aria-label="选择频段" onClick={e=>beginSelection([i],e.currentTarget)}><Edit/></button>
            </div>
            {selected && <button className="eq-check" aria-pressed={selected.includes(i)} aria-label={'选中频段 '+(i+1)} onClick={()=>select(selected.includes(i)?selected.filter(n=>n!==i):[...selected,i])}>{selected.includes(i)&&<Check/>}</button>}
          </section>
        })}
        {!curve.graphic&&<div className="eq-add" inert={selecting}>
          {!curve.bands.length&&<GraphicEq size={48}/>}
          <button disabled={locked||!s.eq||curve.bands.length>=32} onClick={add}><Add/>添加频段</button>
          {curve.bands.length?<button disabled={locked} onClick={e=>beginSelection([],e.currentTarget)}>选择</button>:<button onClick={()=>choose(presets[1])} disabled={locked}>使用图形均衡器</button>}
        </div>}
      </div>
      <div className="eq-tone">
        <Control label="高音" value={curve.treble} disabled={locked||!s.tone} set={treble=>edit({treble})}/>
        <Control label="低音" value={curve.bass} disabled={locked||!s.tone} set={bass=>edit({bass})}/>
      </div>
    </div>
    {selected&&<div className="eq-toolbar eq-selection">
      <button onClick={()=>select(selected.length===curve.bands.length?[]:curve.bands.map((_,i)=>i))}>全选</button>
      <button disabled={selected.length<2} onClick={()=>select(curve.bands.map((_,i)=>i).filter(i=>i>=Math.min(...selected)&&i<=Math.max(...selected)))}>按范围选择</button>
      {selected.length}/{curve.bands.length}<span/>
      <button disabled={!selected.length} onClick={()=>open('删除频段？')}><Delete/>删除</button>
      <button disabled={!selected.length} onClick={()=>{
        const lock=selected.some(i=>!curve.bands[i].locked)
        edit({bands:curve.bands.map((b,i)=>selected.includes(i)?{...b,locked:lock}:b)})
        select(null)
      }}><Lock/>锁定/解锁</button>
      <button aria-label="退出选择" onClick={()=>select(null)}><Close/></button></div>}
    </>:tab===1?<><div className="eq-toolbar">
      <button role="switch" aria-checked={mix.tempo} onClick={()=>patchMix({tempo:!mix.tempo})}>变速</button>
      <button role="switch" aria-checked={mix.mono} onClick={()=>patchMix({mono:!mix.mono})}>单声道</button>
      <span/><button onClick={()=>patchMix(toneDefaults)}><Restore/>重置</button>
    </div>
    <div className="eq-mix">
      <Control label="平衡" min={-1} max={1} step={.01} suffix="" value={mix.balance} set={balance=>patchMix({balance})}/>
      <Control label="扩展立体声" value={mix.stereo} set={stereo=>patchMix({stereo})}/>
      <Control label="变速" min={.5} max={2} step={.01} reset={1} suffix="×" value={mix.speed} disabled={!mix.tempo} set={speed=>patchMix({speed})}/>
      <Control label="音量" value={volume.valuePercent} disabled={volume.isDisabled && !volume.isBusy} reset={volume.valuePercent} set={volume.onChange}/>
    </div></>:<>
    <div className="eq-toolbar">
      <button role="switch" aria-checked={s.reverb} onClick={()=>set({...s,reverb:!s.reverb})}>混响</button>
      <span/><button onClick={()=>open('混响预设')}>{roomName||'预设'}<ExpandMore/></button>
      <button onClick={()=>open('保存混响')}><Save/>保存</button>
      <button onClick={()=>{setRoomName('');set({...s,room:s.room.map(()=>0)})}}><Restore/>重置</button>
    </div>
    <div className="eq-rooms">{reverbLabels.map((_,i)=>roomKnob(i))}</div></>}
    </motion.div></div>
    <input hidden type="file" accept=".json" ref={file} onChange={e=>{
      const input=e.target.files?.[0]
      if(input) void importPreset(input)
      e.target.value=''
    }}/>
    <Dialog open={!!panel} onOpenChange={v=>{if(!v)setPanel('')}}>
      <DialogContent ref={dialog} showCloseButton={false} className="eq-dialog" aria-describedby={undefined} data-still={still||undefined}
        onKeyDown={e=>moveSettingsFocus(e,e.currentTarget)}
        initialFocus={()=>enteredFromKeyboard.current
          ? dialog.current?.querySelector<HTMLElement>('input,.eq-row:enabled,footer button') ?? true
          : dialog.current}
        finalFocus={()=>available(dialogOrigin.current)?dialogOrigin.current:surface.current?.querySelector<HTMLElement>('.eq-header nav [aria-pressed=true]')}>
        <DialogTitle>{panel}</DialogTitle>
        <DialogClose aria-label="关闭" className="absolute top-2 right-2" render={<button type="button" />}><Close/></DialogClose>
        {panel==='预设'?<EqualizerPresets bank={s.bank} current={curve.name} choose={choose}/>:
        panel==='频段数量'?<div className="eq-scroll">
          {[5,8,10,12,15,16,24,31,32].map(count=><button className="eq-row" key={count} onClick={()=>{
            edit({bands:resizeBands(curve.bands,count)})
            setPanel('')
          }}>{count} 段{curve.bands.length===count&&<Check/>}</button>)}
        </div>:panel==='预设选项'?<div className="eq-scroll">
          {['自动保存','锁定','保存/分配','重命名','分享','导出','导入','恢复默认值'].map(action=>
            <button key={action} className="eq-row" disabled={(action==='重命名'&&!user)||(locked&&['导入','恢复默认值','重命名'].includes(action))} onClick={async()=>{
              setPanel('')
              if(action==='自动保存') set({...s,auto:!s.auto})
              else if(action==='锁定') { select(null);set({...s,locked:!s.locked}) }
              else if(action==='导出') exportPreset()
              else if(action==='导入') file.current?.click()
              else if(action==='分享'){
                try{await navigator.clipboard.writeText(JSON.stringify({...curve,assigned:undefined}));toast.success('已复制预设，可粘贴分享')}
                catch{toast.error('无法复制预设，请使用导出')}
              }
              else open(action)
            }}>{action}{((action==='自动保存'&&s.auto)||(action==='锁定'&&locked))&&<Check/>}</button>)}
        </div>:panel==='混响预设'?<div className="eq-scroll">{Object.entries({...spaces,...s.rooms}).map(([title,room])=>
          <button className="eq-row" key={title} onClick={()=>{setRoomName(title);set({...s,room,reverb:true});setPanel('')}}>
            <SurroundSound/>{title}{title===roomName&&<Check/>}</button>)}</div>:
        options.length&&band?<div className="eq-scroll">{options.map((option,i)=>{
          const key=panel==='滤波器'?'filter':panel==='声道'?'channel':'color'
          return <button key={option} className="eq-row" onClick={()=>{changeBand(index,{[key]:i});setPanel('')}}>
            {panel==='滤波器'&&<FilterIcon index={i}/>}
            {panel==='颜色'?<><span className="eq-color" style={{background:option}}/>{['蓝色','青色','紫色','玫红','橙色','绿色'][i]}</>:option}
            {band[key]===i&&<Check/>}
          </button>
        })}</div>:panel==='删除频段？'||panel==='恢复默认值'?<>
          <p>{selected&&panel==='删除频段？'?'所选频段将被删除':'将重置当前均衡器的频段、增益和音调。'}</p>
          <footer><button onClick={()=>setPanel('')}>取消</button><button onClick={()=>{
            if(selected&&panel==='删除频段？')edit({bands:curve.bands.filter((_,i)=>!selected.includes(i))})
            else edit({bands:presets[curve.graphic?1:0].bands,gain:0,treble:0,bass:0})
            select(null);setPanel('')
          }}>确定</button></footer>
        </>:<form onSubmit={e=>{e.preventDefault();save()}}>
          <input aria-label="预设名称" placeholder="预设名称" value={name} maxLength={80} onChange={e=>setName(e.target.value)}/>
          {panel==='保存/分配'&&track&&<label><input type="checkbox" checked={assign} onChange={e=>setAssign(e.target.checked)}/> 分配给当前歌曲 · {track.title}</label>}
          {error&&<p role="alert">{error}</p>}
          <footer><button type="button" onClick={()=>setPanel('')}>取消</button><button disabled={!name.trim()}>确定</button></footer>
        </form>}
      </DialogContent>
    </Dialog>
  </motion.section>
}
