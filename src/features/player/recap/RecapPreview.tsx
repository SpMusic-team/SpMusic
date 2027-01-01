import { useState } from 'react'
import { YearPicker } from './YearPicker'
import { Artwork } from './Artwork'
import { tracks, years } from './demo'
import { ReportView } from './ReportView'

export function RecapPreview({onExit}:{onExit?:()=>void}){
  const [year,setYear]=useState<number>()
  if(!year)return <YearPicker initial={years.at(-1)!.year} min={years[0].year} max={years.at(-1)!.year}
    onSelect={setYear} onExit={onExit}><small>模拟预览</small></YearPicker>
  return <ReportView years={years} initialYear={year} onExit={onExit??(()=>setYear(undefined))} preview
    art={(track,year)=><Artwork id={Number(track.id)} year={year}/>}
    dayContent={(year,day,action)=>{
      const counts=years.find(item=>item.year===year)!.days[day.index].counts
      return tracks.filter(t=>counts[t.id]).sort((a,b)=>counts[b.id]-counts[a.id]).map(t=>
        <div className="rr-row" key={t.id}><Artwork id={t.id}/><div>{t.title}<small>{counts[t.id]} 次</small></div>{action(t)}</div>)
    }}/>
}
