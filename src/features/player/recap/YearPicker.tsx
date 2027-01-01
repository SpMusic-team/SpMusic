import { useState, type FormEvent, type ReactNode } from 'react'
import { ArrowLeft, ArrowRight, ChevronLeft, ChevronRight } from 'lucide-react'

type Props = {
  initial: number
  min?: number
  max?: number
  onSelect: (year:number)=>void
  onExit?: ()=>void
  children?: ReactNode
}

export function YearPicker({initial,min=1000,max=new Date().getFullYear(),onSelect,onExit,children}:Props){
  const [value,setValue]=useState(String(initial))
  const year=Number(value)
  const valid=Number.isInteger(year)&&year>=min&&year<=max
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault()
    const form=event.currentTarget
    const picker=form.closest<HTMLElement>('.rr-picker')!
    if(!valid||picker.dataset.leaving)return
    if(!picker.closest('[data-still]')&&!matchMedia('(prefers-reduced-motion: reduce)').matches){
      picker.dataset.leaving='true'
      const options={duration:240,easing:'cubic-bezier(.4,0,.6,1)',fill:'forwards'} as const
      picker.querySelector('.rr-bubbles')?.animate([
        {opacity:1,transform:'scale(1)'},{opacity:0,transform:'scale(1.24)'}
      ],options)
      const fade=form.animate([
        {opacity:1,transform:'translateY(0)'},{opacity:0,transform:'translateY(-16px)'}
      ],options)
      await fade.finished.catch(()=>{})
      if(!picker.isConnected||picker.closest('[data-closing]'))return
    }
    onSelect(year)
  }
  return <div className="rr rr-picker">
    <div className="rr-bubbles" aria-hidden="true"><i/><i/><i/><i/><i/><i/></div>
    <header className="rr-header"><div>
      {onExit&&<button onClick={onExit} aria-label="退出报告"><ArrowLeft/></button>}
      <img src="/icons/spmusic-icon-1024.png" alt=""/><strong>SpMusic</strong>
    </div></header>
    <form onSubmit={submit}>
      <h1>年度听歌报告</h1>
      <div className="rr-year-form">
        <button type="button" aria-label="上一年" disabled={!valid||year<=min} onClick={()=>setValue(String(year-1))}><ChevronLeft/></button>
        <input type="number" aria-label="报告年份" min={min} max={max} required value={value}
          onFocus={e=>e.target.select()} onChange={e=>setValue(e.target.value)}/>
        <button type="button" aria-label="下一年" disabled={!valid||year>=max} onClick={()=>setValue(String(year+1))}><ChevronRight/></button>
      </div>
      <button className="rr-action primary" disabled={!valid}>查看报告 <ArrowRight/></button>
      {children}
    </form>
  </div>
}
