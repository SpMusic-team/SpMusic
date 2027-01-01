import { useEffect, useRef, useState } from 'react'
import { isTauri } from '@tauri-apps/api/core'
import { ArrowLeft, CalendarDays } from 'lucide-react'
import { listeningRecap, recapDay, releaseRecap, type DayPage, type ListeningRecap } from '../services/listeningRecap'
import { listeningHistory } from '../services/listeningHistory'
import { scheduleTrackThumbnail } from '../services/playlistCoverScheduler'
import { fromSnapshot, type Track, type Year } from './model'
import { ReportView } from './ReportView'
import { YearPicker } from './YearPicker'

function Cover({track,year}:{track:Track;year?:number}){
  const ref=useRef<HTMLCanvasElement>(null)
  useEffect(()=>{
    const canvas=ref.current
    if(!canvas||!track.path)return
    const controller=new AbortController()
    const {signal}=controller
    void scheduleTrackThumbnail({
      sourcePath:track.path,clientId:'listening-recap',windowGeneration:1,maxEdge:256,
    },{signal,priority:2}).then(image=>{
      if(!image)return
      try{
        if(signal.aborted)return
        canvas.width=image.width
        canvas.height=image.height
        canvas.getContext('2d')?.putImageData(new ImageData(image.pixels,image.width,image.height),0,0)
      }finally{image.release?.()}
    }).catch(()=>{ /* Missing files and untagged tracks keep the printed sleeve. */ })
    return ()=>{controller.abort();canvas.width=0}
  },[track.path])
  return <span className="rr-art rr-local" role="img" aria-label={track.title}>
    <span>{year??Array.from(track.title)[0]}</span>
    {track.path&&<canvas ref={ref}/>}
  </span>
}

function DayDetails({report,date}:{report:ListeningRecap;date:string}){
  const [page,setPage]=useState<DayPage>()
  const [error,setError]=useState('')
  const [loading,setLoading]=useState(true)
  const [attempt,retry]=useState(0)
  const alive=useRef(false)
  const revision=report.years.find(y=>y.year===Number(date.slice(0,4)))?.revision
  useEffect(()=>{
    alive.current=true
    let current=true
    void recapDay(report,date,undefined,undefined,null).then(result=>{
      if(current)setPage(result)
    }).catch(reason=>{if(current)setError(String(reason))})
      .finally(()=>{if(current)setLoading(false)})
    return ()=>{current=false;alive.current=false}
  },[report,date,attempt])
  async function more(){
    if(!page?.next||loading)return
    setLoading(true)
    try{
      const result=await recapDay(report,date,undefined,page.next,page.revision)
      if(alive.current)setPage({...result,entries:page.entries.concat(result.entries)})
    }catch(reason){if(alive.current)setError(String(reason))}
    finally{if(alive.current)setLoading(false)}
  }
  return <>
    {page&&page.revision!==revision&&<p>明细已更新，时长仍按打开报告时的记录显示。</p>}
    {page?.entries.map(item=><div className="rr-row" key={item.path}>
      <div><strong>{item.title}</strong><small>{item.count} 次</small></div>
    </div>)}
    {page&&!page.entries.length&&<p>没有达标曲目</p>}
    {loading&&<p role="status">读取中…</p>}
    {error?<><p role="alert">{error}</p><button className="rr-link" onClick={()=>{
      setPage(undefined);setError('');setLoading(true);retry(v=>v+1)
    }}>刷新当日记录</button></>:page?.next&&<button className="rr-link" disabled={loading} onClick={more}>加载更多</button>}
  </>
}

type Snapshot={initial:ListeningRecap;report:ListeningRecap;years:Year[]}
function snapshot(report:ListeningRecap):Snapshot{
  return {initial:report,report,years:report.years.map(fromSnapshot)}
}

function Session({year,exit,choose}:{
  year:number;exit:()=>void;choose:()=>void
}){
  const [data,setData]=useState<Snapshot>()
  const [error,setError]=useState('')
  const [compareError,setCompareError]=useState(false)
  useEffect(()=>{
    const controller=new AbortController()
    const {signal}=controller
    async function load(){
      const report=await listeningRecap(year,year,signal)
      if(signal.aborted)return
      const selected=snapshot(report)
      const y=selected.years[0]
      setData(selected)
      if(!y||(!y.total&&!y.duration)||year<=1000)return
      // Let the selected year's cover paint before scheduling the comparison.
      await new Promise<void>(resolve=>{
        const timer=setTimeout(resolve,350)
        signal.addEventListener('abort',()=>{clearTimeout(timer);resolve()},{once:true})
      })
      if(signal.aborted)return
      try{
        const previous=await listeningRecap(Math.max(1000,year-4),year-1,signal)
        if(signal.aborted||previous.epoch!==report.epoch)return
        const years=previous.years.filter(r=>r.totals.ms||r.totals.qualified)
        if(years.length)setData({initial:report,report:{...report,years:[...years,...report.years]},years:[...years.map(fromSnapshot),y]})
      }catch{if(!signal.aborted)setCompareError(true)}
    }
    void load().catch(reason=>{if(!signal.aborted)setError(String(reason))})
    return ()=>controller.abort()
  },[year])
  const toolbar=<button className="rr-link" onClick={choose}><CalendarDays/>更换年份</button>
  const selected=data?.years.at(-1)
  if(!data||!selected||(!selected.duration&&!selected.total)){
    return <div className="rr"><header className="rr-header">
      <button onClick={exit} aria-label="退出报告"><ArrowLeft/></button>
    </header><div className="rr-empty">
      <h1>{year} 年度听歌报告</h1>
      {error?<p role="alert">{error}</p>:data?<p>这一年还没有可回顾的播放记录。可以换个年份。</p>:<p role="status">正在整理本地记录…</p>}
      {toolbar}
    </div></div>
  }
  return <ReportView years={data.years} onExit={exit}
    art={(track,year)=><Cover track={track} year={year}/>}
    dayContent={(active,day)=><DayDetails key={day.date.toISOString()} report={active===year?data.initial:data.report} date={day.date.toISOString().slice(0,10)}/>}
    toolbar={<div className="rr-tools">{compareError&&<small>历年读取失败</small>}{toolbar}</div>}/>
}

function RecordingStatus(){
  const [disabled,setDisabled]=useState(false)
  const [error,setError]=useState('')
  useEffect(()=>{
    let live=true
    void listeningHistory.load().then(s=>{if(live)setDisabled(!s.enabled)}).catch(e=>{if(live)setError(String(e))})
    return ()=>{live=false}
  },[])
  if(!disabled)return error?<small role="alert">{error}</small>:null
  return <small>本机记录已关闭 · <button className="rr-link" type="button" onClick={()=>{
    void listeningHistory.change(true).then(()=>{setDisabled(false);setError('')}).catch(e=>setError(String(e)))
  }}>恢复记录</button>{error}</small>
}

export default function AnnualReport({onExit}:{onExit:()=>void}){
  const [year,setYear]=useState(()=>new Date().getFullYear())
  const [reading,setReading]=useState(false)
  useEffect(()=>{
    if(!reading)return
    const stop=listeningHistory.onHistoryChange(onExit)
    return ()=>{
      stop()
      void releaseRecap().catch(()=>console.warn('年度报告缓存释放失败'))
    }
  },[onExit,reading])
  if(!reading)return <YearPicker initial={year} onExit={onExit} onSelect={n=>{setYear(n);setReading(true)}}>
    {isTauri()&&<RecordingStatus/>}
  </YearPicker>
  return <Session year={year} exit={onExit} choose={()=>setReading(false)}/>
}
