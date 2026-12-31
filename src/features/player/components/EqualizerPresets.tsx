import { useState } from 'react'
import { Check, DragIndicator, Search, GraphicEq, Close } from '@/icons/material/EqualizerIcons'
import { presets, type Preset } from '../model/equalizer'

function Preview({preset}: {preset:Preset}) {
  const points = preset.bands.map((b,i,all)=> (i*94/Math.max(1,all.length-1)+3)+','+(21-b.gain*1.15)).join(' ')
  return <svg width="98" height="42" viewBox="0 0 100 42" aria-hidden="true">
    <path d="M3 21H97" stroke="currentColor" opacity=".22" />
    <polyline points={points} stroke="var(--eq-line)" strokeWidth="2" strokeLinejoin="round" fill="none" />
  </svg>
}
export function EqualizerPresets({bank,current,choose}:{bank:Preset[];current:string;choose:(p:Preset)=>void}) {
  const [query,setQuery]=useState('')
  const [filters,setFilters]=useState(['用户','内置','AutoEq','图形均衡器模式','参数均衡器模式'])
  const match = (p:Preset) => filters.includes(p.graphic?'图形均衡器模式':'参数均衡器模式') &&
    (!filters.includes('分配的预设') || p.assigned) && p.name.toLowerCase().includes(query.trim().toLowerCase())
  const users = bank.filter(p=>filters.includes(p.name.startsWith('AutoEq · ')?'AutoEq':'用户') && match(p))
  const builtIn = filters.includes('内置')?presets.filter(p=>match(p) && !users.some(u=>u.name===p.name)):[]
  const list = [...users,...builtIn].sort((a,b)=>Number(b.name===current)-Number(a.name===current))
  return <>
    <label className="eq-search"><Search/><input placeholder="搜索" aria-label="搜索预设" value={query} onChange={e=>setQuery(e.target.value)}/>
      {query && <button aria-label="清除搜索" onClick={()=>setQuery('')}><Close/></button>}</label>
    <div className="eq-chips" role="group" aria-label="预设筛选">
      {['用户','内置','AutoEq','图形均衡器模式','参数均衡器模式','分配的预设'].map(f=>
        <button key={f} aria-pressed={filters.includes(f)} onClick={()=>setFilters(filters.includes(f)?filters.filter(v=>v!==f):[...filters,f])}>{f}</button>)}
      <button disabled>设备</button><button onClick={()=>{setFilters(['用户','内置','AutoEq','图形均衡器模式','参数均衡器模式']);setQuery('')}}><Close size={14}/>重置过滤器</button>
    </div>
    <div className="eq-scroll">
      {list.map(p=><button key={p.name} className="eq-row" onClick={()=>choose(p)}>
        <Preview preset={p}/>{p.graphic?<GraphicEq/>:<DragIndicator/>}
        <span>{p.name}<small>{p.assigned ? '已分配' : (presets.slice(0,2).includes(p)?'默认预设':users.includes(p)?'用户':'内置')}</small></span>
        {p.name===current && <Check/>}
      </button>)}
      {!list.length && <p>{filters.includes('AutoEq') && !filters.includes('用户') && !filters.includes('内置')?'尚未载入 AutoEq 设备预设':'没有匹配的预设'}</p>}
    </div>
  </>
}
