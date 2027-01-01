import { Component, lazy, Suspense, useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import '../styles/player/listening-history.css'

const AnnualReport = lazy(() => import('../recap/AnnualReport'))
const Preview = import.meta.env.DEV
  ? lazy(() => import('../recap/RecapPreview').then(module => ({ default: module.RecapPreview })))
  : null

class ReportBoundary extends Component<{children:ReactNode;close:()=>void}> {
  state = { failed:false }
  static getDerivedStateFromError() { return { failed:true } }
  render() {
    return this.state.failed
      ? <button onClick={this.props.close}>年度报告加载失败，点击返回</button>
      : this.props.children
  }
}

type ReportEntry = { mode:'live'|'demo'; trigger:HTMLButtonElement }

function ReportWindow({entry,unmount}:{entry:ReportEntry;unmount:()=>void}){
  const ref=useRef<HTMLDialogElement>(null)
  const transition=useRef<Animation | null>(null)
  useLayoutEffect(()=>{
    const dialog=ref.current!
    const settings=entry.trigger.closest('.player-settings')
    dialog.toggleAttribute('data-still',!!settings?.hasAttribute('data-still'))
    const rect=entry.trigger.getBoundingClientRect()
    dialog.showModal()
    if(!settings?.hasAttribute('data-still')&&!matchMedia('(prefers-reduced-motion: reduce)').matches){
      const clip = `inset(${rect.top}px ${innerWidth-rect.right}px ${innerHeight-rect.bottom}px ${rect.left}px round 18px)`
      transition.current=dialog.animate([
        {clipPath:clip,opacity:0},
        {clipPath:'inset(0px 0px 0px 0px round 0px)',opacity:1},
      ],{duration:settings?.hasAttribute('data-fast')?300:480,fill:'backwards',easing:'cubic-bezier(.22,.72,.24,1)'})
    }
    return ()=>{
      transition.current?.cancel()
      transition.current=null
      dialog.close()
    }
  },[entry])
  const close=useCallback(()=>{
    const animation=transition.current
    const dialog=ref.current
    if(!animation?.currentTime||!dialog||dialog.querySelector('.rr.quiet')||matchMedia('(prefers-reduced-motion: reduce)').matches){
      unmount()
      return
    }
    if(dialog.dataset.closing)return
    dialog.dataset.closing='true'
    animation.onfinish=unmount
    animation.playbackRate=-1.5
    animation.play()
  },[unmount])
  return createPortal(<dialog ref={ref} className="listening-report-window" aria-label="年度听歌报告"
    onCancel={e=>{e.preventDefault();close()}}>
    <ReportBoundary close={close}>
      <Suspense fallback={<button onClick={close}>正在展开报告… 点击取消</button>}>
        {entry.mode==='demo'&&Preview?<Preview onExit={close}/>:<AnnualReport onExit={close}/>}
      </Suspense>
    </ReportBoundary>
  </dialog>,document.body)
}

export function ListeningHistory() {
  const [report, setReport] = useState<ReportEntry>()
  const close=useCallback(()=>setReport(undefined),[])
  return <>
    <button className="appearance-line" onClick={e=>setReport({mode:'live',trigger:e.currentTarget})}>
      <span className="appearance-label"><span className="appearance-title">年度听歌报告</span>
        <small>回顾本机保存的听歌时长、日历与年度榜单</small></span>
    </button>
    {Preview && <button className="appearance-line" onClick={e=>setReport({mode:'demo',trigger:e.currentTarget})}>
      <span className="appearance-label"><span className="appearance-title">年度报告预览</span>
        <small>体验完整 13 页 · 模拟数据</small></span>
    </button>}
    {report&&<ReportWindow entry={report} unmount={close}/>}
  </>
}
