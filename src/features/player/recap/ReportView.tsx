import { useEffect, useRef, useState, type ReactNode } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { ArrowLeft, ArrowRight, Check, ChevronLeft, ChevronRight, CircleHelp, Disc3, LayoutGrid, ListMusic, Pause, Play, RotateCcw, Settings2, X } from 'lucide-react'
import { chapters, dateText, format, months, pad, palette, seasons, sequence, visiblePages, type Day, type Track, type Year } from './model'
import './recap.css'

type Panel='目录'|'阅读设置'|'统计口径'|'当日记录'|'专辑榜'|'歌曲榜'|'艺人榜'|'年度封面'|'季节榜'|'年度曲目'
const sections=['序章','听歌时长','听歌日历','听歌时段','四季唱片','特别的一天','曲风色谱','年度专辑','年度单曲','年度艺人','历年对照','个人选择','尾声']
const icon=(n:number)=>n+1<10?'0'+(n+1):String(n+1)

function calendarLevel(d:Day,byCount:boolean){
  const value=byCount?d.qualified:d.duration
  if(!value)return d.duration||d.qualified?1:0
  const thresholds=byCount?[2,5,20,50]:[1,15,60,180]
  return 1+thresholds.filter(min=>value>=min).length
}

function Sheet({title,close,children}:{title:string;close:()=>void;children:ReactNode}) {
  const dialog=useRef<HTMLDialogElement>(null)
  useEffect(()=>{
    const target=dialog.current!
    target.showModal()
    return ()=>target.close()
  },[])
  return <dialog className="rr-sheet" ref={dialog} onCancel={e=>{e.preventDefault(); close()}} aria-label={title}
    onClick={e=>{if(e.target===dialog.current)close()}}>
    <div><header><h2>{title}</h2><button aria-label="关闭面板" onClick={close}><X/></button></header>{children}</div>
  </dialog>
}

function Album({children,vinyl=false}:{children:ReactNode;vinyl?:boolean}){
  return <div className={'rr-album'+(vinyl?' vinyl':'')}>
    {vinyl&&<div className="rr-vinyl"><i/></div>}
    {children}
  </div>
}

function Pages({page,go,pages,chapter}:{page:number;go:(n:number)=>void;pages:number[];chapter:(i:number)=>string}){
  return <div className="rr-progress">{pages.map(i=>
    <button key={i} aria-label={'前往'+chapter(i)} title={chapter(i)} onClick={()=>go(i)} aria-current={page===i?'step':undefined}><i/></button>)}</div>
}

type ReportProps={
  years:Year[]
  onExit:()=>void
  preview?:boolean
  art:(track:Track,year?:number)=>ReactNode
  dayContent:(year:number,day:Day,action:(track:Track)=>ReactNode)=>ReactNode
  toolbar?:ReactNode
  initialYear?:number
}
export function ReportView({years,onExit,preview=false,art,dayContent,toolbar,initialYear}:ReportProps){
  const [page,setPage]=useState(0)
  const [direction,setDirection]=useState(1)
  const [yearIndex,setYear]=useState<number|undefined>(()=>initialYear===undefined?undefined:years.findIndex(item=>item.year===initialYear))
  const index=yearIndex??years.length-1
  const y=years[index]
  function dayText(d:Day){
    if(y.imported&&d.qualified)return d.qualified+' 次播放'+(d.duration?' · 本机 '+format(d.duration):'')
    return d.duration?format(d.duration):d.qualified?d.qualified+' 次播放':'暂无记录'
  }
  const chapter=(i:number)=>i===1&&y.imported?'播放总览':chapters[i]
  const pages=visiblePages(y,years.length>1)
  const position=pages.indexOf(page)
  const next=pages[position+1]
  const previous=pages[position-1]
  const [panel,setPanel]=useState<Panel>()
  const [auto,setAuto]=useState(false)
  const systemReduced=useReducedMotion()
  const [quiet,setQuiet]=useState(false)
  const reduced=quiet||!!systemReduced
  const [wheel,setWheel]=useState(false)
  const [song,setSong]=useState<Track>()
  const [choice,setChoice]=useState<Track>()
  const [playing,setPlaying]=useState(false)
  const [month,setMonth]=useState<number>()
  const [day,setDay]=useState<number>()
  const [hour,setHour]=useState<number>()
  const [season,setSeason]=useState(()=>y.seasonal.reduce((best,s,i)=>s.minutes>y.seasonal[best].minutes?i:best,0))
  const [genre,setGenre]=useState(0)
  const [metric,setMetric]=useState(0)
  const [compare,setCompare]=useState<number>()
  const [returnTo,setReturn]=useState<number>()
  const stage=useRef<HTMLElement>(null)
  const touch=useRef<[number,number]>([0,0])
  const scroll=useRef({at:0,value:0,locked:false})
  const dark=page>=7&&page<=10
  const leader:Track=y.songs[0]?.track??{id:-1,title:String(y.year)}
  const firstDay=y.days.find(d=>d.duration||d.qualified)?.index??0
  const cover=choice??leader
  const date=y.days[day??firstDay]??y.days[0]
  const current=song??leader
  function open(p:Panel){setAuto(false);setPanel(p)}
  function go(n:number|undefined){
    setPanel(undefined)
    if(n===undefined||n<0||n>12)return
    if(n>=11)setAuto(false)
    setDirection(n>=page?1:-1)
    setPage(n)
    if(stage.current)stage.current.scrollTop=0
  }
  function changeYear(index:number){
    setYear(index);setCompare(index);setChoice(undefined);setHour(undefined);setMonth(undefined);setDay(undefined);setGenre(0)
    setSeason(years[index].seasonal.reduce((best,s,i)=>s.minutes>years[index].seasonal[best].minutes?i:best,0))
    go(0)
  }
  function exit(){
    setAuto(false)
    if(returnTo!==undefined){
      changeYear(returnTo);setReturn(undefined);go(10);return
    }
    onExit()
  }
  function play(t:Track){
    setSong(t);setPlaying(song===t?!playing:true);setAuto(false)
  }
  useEffect(()=>{
    if(!auto||panel||reduced||page>=11)return
    const timer=setTimeout(()=>go(next),7700)
    const pause=()=>setAuto(false)
    window.addEventListener('blur',pause)
    return ()=>{clearTimeout(timer);window.removeEventListener('blur',pause)}
  })
  useEffect(()=>{
    function handle(e:KeyboardEvent){
      if(panel||e.altKey||e.metaKey||e.ctrlKey)return
      if(e.key==='Escape'){e.preventDefault();exit();return}
      if((e.target as Element).closest('select,input,[data-local]'))return
      if(e.key==='ArrowLeft'||e.key==='ArrowRight'){
        e.preventDefault();go(e.key==='ArrowRight'?next:previous)
      }else if(!(e.target as Element).closest('button')){
        if(preview&&e.key===' '){e.preventDefault();play(current)}
        if(e.key==='Enter'&&page===0)go(1)
      }
    }
    window.addEventListener('keydown',handle)
    return ()=>window.removeEventListener('keydown',handle)
  })
  function showDay(i:number){setDay(i);open('当日记录')}
  function action(t:Track){
    if(!preview)return null
    const active=playing&&song===t
    return <button className="rr-action" onClick={()=>play(t)}>{active?<Pause/>:<Play/>}{active?'暂停模拟':'模拟播放'}</button>
  }
  function label(text:string){return <div className="rr-label"><i/>{text}</div>}
  function board(rows:Year['songs'],canPlay=false){
    return rows.slice(0,10).map((row,i)=><div className="rr-row" key={row.track.id}>
      <b>{icon(i)}</b>{art(row.track)}<div><strong>{row.name}</strong><small>{row.days} 天 · {row.count} 次</small></div>
      {canPlay&&action(row.track)}
    </div>)
  }
  function contents(){
    switch(page){
      case 0:return <div className="rr-split rr-front">
        <button className="rr-jacket" aria-label="展开年度封面" onClick={()=>open('年度封面')}><Album vinyl>{art(leader,y.year)}</Album></button>
        <article>{label('SpMusic  ·  年度听歌报告')}
          <div className="rr-year">{y.year}</div>
          <h1>把这一年，再听一遍。</h1>
          <button className="rr-action primary" onClick={()=>go(1)}>展开报告 <ArrowRight/></button>
        </article></div>
      case 1:{
        if(y.imported){
          const counts=sequence(12).map(i=>y.days.reduce((n,d)=>n+(d.month===i?d.qualified:0),0))
          const selected=month??counts.indexOf(Math.max(...counts))
          return <div className="rr-chart">
            {label('这一年，共播放')}
            <div className="rr-amount"><em>{y.total}</em> 次</div>
            <p>其中 <b>{y.imported}</b> 次来自 ListenBrainz，时长未知。{y.duration>0&&<>本机实听 <b>{format(y.duration)}</b>。</>}</p>
            <div className="rr-columns">{counts.map((v,i)=><button key={i} aria-pressed={i===selected} aria-label={months[i]+'月 '+v+' 次'}
              onClick={()=>{setMonth(i);setAuto(false)}}><i style={{height:v/Math.max(1,...counts)*90+'%'}}/><span>{i+1}月</span></button>)}</div>
            <button className="rr-link" disabled={!counts[selected]} onClick={()=>{
              setDay(y.days.findIndex(d=>d.month===selected&&d.qualified));go(2)
            }}>{months[selected]}月 · {counts[selected]} 次 日历定位 <ArrowRight/></button>
          </div>
        }
        const selected=month??y.minutes.indexOf(Math.max(...y.minutes))
        return <div className="rr-chart">
          {label('这一年，你在音乐里度过了')}
          <div className="rr-amount">{y.duration>=60?<><em>{Math.floor(y.duration/60)}</em> 小时 <em>{Math.floor(y.duration%60)}</em> 分钟</>:<em>{format(y.duration)}</em>}</div>
          <p>有 <b>{y.active}</b> 天，你听了至少一分钟。<b>{y.songCount}</b> 首歌达到计数门槛。</p>
          <div className="rr-columns">{y.minutes.map((v,i)=><button key={i} aria-pressed={i===selected} aria-label={months[i]+'月 '+format(v)}
            onClick={()=>{setMonth(i);setAuto(false)}}><i style={{height:v/(Math.max(...y.minutes)||1)*90+'%',animationDelay:i*28+'ms'}}/><span>{i+1}月</span></button>)}</div>
          <button className="rr-link" disabled={!y.minutes[selected]} onClick={()=>{
            const first=y.days.find(d=>d.month===selected&&d.duration)
            if(first){setDay(first.index);if(pages.includes(2))go(2);else showDay(first.index)}
          }}>{months[selected]}月 · {format(y.minutes[selected])} {pages.includes(2)?'日历定位':'首日详情'} <ArrowRight/></button>
        </div>
      }
      case 2:{
        const offset=(y.days[0].date.getUTCDay()+6)%7
        const weeks=Math.ceil((y.days.length+offset)/7)
        return <div className="rr-chart">
          {label(y.longest?dateText(y.days[y.start].date)+' — '+dateText(y.days[y.end].date):'听歌日历')}
          <h1>{y.longest>1?<>连续 <em>{y.longest}</em> 天，每天都有音乐。</>:'这些天，你打开了音乐。'}</h1>
          <p>{y.imported?'有 '+y.days.filter(d=>d.qualified||d.duration).length+' 天留下播放记录。':'这一年，有 '+y.active+' 个听满一分钟的日子。'}</p>
          <div className="rr-calendar" data-local onKeyDown={e=>{
            const move=({ArrowRight:7,ArrowLeft:-7,ArrowDown:1,ArrowUp:-1} as Record<string,number>)[e.key]
            if(!move)return
            e.preventDefault()
            const index=Math.max(0,Math.min(y.days.length-1,date.index+move))
            setDay(index);e.currentTarget.querySelectorAll('button')[index].focus()
          }}>
          <div style={{gridTemplateColumns:'repeat('+weeks+',minmax(0,1fr))'}}>
            {months.map((m,i)=><span key={m} style={{gridRow:1,gridColumn:1+Math.floor((y.days.findIndex(d=>d.month===i)+offset)/7)}}>{i+1}月</span>)}
            {y.days.map((d,i)=><button key={i} tabIndex={date.index===i?0:-1} onFocus={()=>setDay(i)} title={dateText(d.date)+' · '+dayText(d)}
              aria-label={dateText(d.date)} aria-pressed={date.index===i} data-streak={i>=y.start&&i<=y.end}
              style={{gridRow:(i+offset)%7+2,gridColumn:Math.floor((i+offset)/7)+1,animationDelay:d.month*22+'ms'}}
              data-level={calendarLevel(d,!!y.imported)}
              onClick={()=>showDay(i)}/>)}
          </div></div>
          <div className="rr-between"><button className="rr-link" onClick={()=>showDay(date.index)}>{dateText(date.date)} · {dayText(date)} <ArrowRight/></button>
            <small className="rr-key">{y.imported?'次数少':'少'} {sequence(5).map(n=><i key={n} data-level={n+1}/>)} 多 {y.longest>0&&'描边为最长连续段'}</small></div>
        </div>
      }
      case 3:{
        const h=hour??y.peak
        return <div className="rr-chart rr-time">
          {label('一天里，听歌最久的两小时')}
          <h1><em>{pad(y.peak)}:00 — {pad(y.peak+2)}:00</em></h1>
          <p>{y.windows.filter(w=>w===y.windows[y.peak/2]).length>1?'并列最高的时段之一，听了':'在这个时段，你一共听了'} {format(y.windows[y.peak/2])}。</p>
          <div className="rr-columns">
            <svg className="rr-sun" viewBox="0 0 1000 200" preserveAspectRatio="none" aria-hidden="true">
              <path d="M0 192 Q500 -166 1000 192" stroke="currentColor" strokeWidth="1" strokeDasharray="5 6" fill="none"/>
            </svg>
            <span className="rr-orb" style={{left:(h+.5)/24*100+'%',top:96-358*((h+.5)/24)*(1-(h+.5)/24)+'%'}}/>
            {y.hours.map((v,i)=><button key={i} aria-label={i+'点 '+format(v)} aria-pressed={Math.floor(h/2)===Math.floor(i/2)}
            onClick={()=>{setHour(i===hour?undefined:i);setAuto(false)}}><i style={{height:v/Math.max(...y.hours)*90+'%',animationDelay:i*12+'ms'}}/><span>{i%2===0?pad(i):''}</span></button>)}</div>
          <p>{pad(h)}:00 — {pad(h+1)}:00 {format(y.hours[h])}</p></div>
      }
      case 4:{
        const s=y.seasonal[season]
        return <div className="rr-chart">
          {label('四季唱片 · '+['3 至 5 月','6 至 8 月','9 至 11 月','1、2、12 月'][season])}
          <h1>{seasons[season]}天，你听了 <em>{format(s.minutes)}</em>。</h1>
          <div className="rr-four">{y.seasonal.map((q,i)=><button key={i} aria-pressed={season===i} style={{animationDelay:i*50+'ms'}}
            disabled={!q.minutes&&!q.songs.length} onClick={()=>{setAuto(false);if(i===season)open('季节榜');else setSeason(i)}}>
            {art(q.songs[0]?.track??{id:-1,title:seasons[i]})}<strong>{seasons[i]} <small>{format(q.minutes)}</small></strong>
            <i style={{width:q.minutes/Math.max(...y.seasonal.map(t=>t.minutes))*100+'%',background:['#37816c','#287ab0','#bf6236','#7265a7'][i]}}/></button>)}</div>
          <button className="rr-link" onClick={()=>open('季节榜')}>{s.songs.length?<>这一季，最常听《{s.songs[0].name}》 查看前三 <ArrowRight/></>:"暂无达标曲目"}</button></div>
      }
      case 5:return <div className="rr-split rr-memory">
        <article>{label('那一天 · '+y.year)}<h1>{dateText(y.repeat.date)}</h1>
          {y.repeatTrack?<><h2>《{y.repeatTrack.title}》</h2>
          <p>这一天，你听了 <em>{y.repeatCount}</em> 次。</p>
          <div className="rr-ticks">{sequence(y.repeatCount<=24?y.repeatCount:0).map(n=><i key={n} style={{animationDelay:n*20+'ms'}}/>)}</div>
          </>:<p>这一天，{y.repeat.duration?'听了 '+format(y.repeat.duration):'有 '+y.repeat.qualified+' 次达标播放'}。</p>}
          <footer>{y.repeatTrack&&action(y.repeatTrack)}<button className="rr-link" onClick={()=>showDay(y.repeat.index)}>看看这一天 <ArrowRight/></button></footer></article>
        <Album>{art(y.repeatTrack??{id:-1,title:dateText(y.repeat.date)})}</Album></div>
      case 6:return <div className="rr-split rr-genre"><article>{label('曲风色谱')}
        <h1>这一年的声音，<br/>有哪些颜色？</h1>
        <p>{y.genres[genre].name}占全年达标播放的 <em>{y.shares[genre]}%</em>。</p>
        <button className="rr-link" onClick={()=>open('统计口径')}><CircleHelp/> 份额怎么算</button></article>
        <div>{y.genres.map((g,i)=><button key={g.name} aria-pressed={i===genre} onClick={()=>{setGenre(i);setAuto(false)}}>
          <strong>{g.name}</strong><span><i style={{width:y.shares[i]/Math.max(...y.shares)*100+'%',background:palette[i],animationDelay:i*40+'ms'}}/></span><b>{y.shares[i]}%</b></button>)}</div></div>

      case 7:case 8:case 9:{
        const [row,second]=[y.albums,y.songs,y.artists][page-7]
        const artist=page===9
        return <div className={'rr-split rr-winner '+(artist?'rr-artist':'')}>
          {artist?<div className="rr-initial">{Array.from(row.name)[0]}</div>:<Album vinyl={page===7}>{art(row.track)}</Album>}
          <article>{label('年度'+['专辑','单曲','艺人'][page-7]+(second?.count===row.count?' / 并列第一':' / NO. 01'))}
            <h1>{row.name}</h1>
            <p>{artist?'参与的作品，':page===7?'专辑里的歌，':''}达标播放 <em>{row.count}</em> 次</p>
            <p>分布在 {row.days} 天{page===8?' · 首次达标于 '+dateText(row.first):''}</p>
            <footer>{page===8&&action(leader)}<button className="rr-link" onClick={()=>open((['专辑榜','歌曲榜','艺人榜'] as const)[page-7])}><ListMusic/> 查看年度榜单 <ArrowRight/></button></footer>
          </article></div>
      }
      case 10:{
        const useCounts=years.some(r=>r.imported)
        const value=(r:Year)=>useCounts?r.total:r.duration
        const sets=(r:Year)=>[r.artists,r.albums,r.genres][metric]
        const selected=years[compare??index]??y
        return <div className="rr-chart rr-years">
          {label('历年唱片架')}
          <div className="rr-between"><h1>把这几年放在一起。</h1>
            <div className="rr-select">{['艺人','专辑','曲风'].map((m,i)=><button key={m} aria-pressed={metric===i} onClick={()=>{setMetric(i);setAuto(false)}}>{m}</button>)}</div></div>
          {years.map((r,i)=><button className="rr-history" key={i} aria-pressed={i===(compare??index)} onClick={()=>{setCompare(i);setAuto(false)}}>
            <b>{r.year}</b><span><i style={{width:value(r)/(Math.max(...years.map(value))||1)*100+'%',animationDelay:i*48+'ms'}}/></span>
            <small>{useCounts?r.total+' 次':format(r.duration)}</small><strong>{sets(r)[0]?.name??'暂无记录'}</strong></button>)}
          <div className="rr-between"><p>{sets(selected).slice(0,5).map((v,i)=>v.name+(metric===2?' '+selected.shares[i]+'%':'')).join(' · ')}</p>
            {selected!==y&&<button className="rr-link" onClick={()=>{setReturn(index);changeYear(compare??index)}}>查看 {selected.year} <ArrowRight/></button>}</div>
        </div>
      }
      case 11:return <div className="rr-split rr-pick">
        <Album key={cover.id}>{art(cover,choice?undefined:y.year)}</Album>
        <article>{label('我选的一首')}<h1>你想把哪首放在封面上？</h1>
          <p>{choice?'已选《'+choice.title+'》':'从年度前十中选一首，只在本次回顾保留。'}</p>
          <div className="rr-candidates" data-local>{y.songs.slice(0,10).map(({track,count})=>
            <div key={track.id} className="rr-row"><button aria-pressed={choice===track} onClick={()=>setChoice(choice===track?undefined:track)}>
              {art(track)}<span><strong>{track.title}</strong><small>{track.artist&&track.artist+" · "}{count} 次</small></span>{choice===track&&<Check/>}
            </button>{preview&&<button aria-label={'模拟播放'+track.title} onClick={()=>play(track)}>{song===track&&playing?<Pause/>:<Play/>}</button>}</div>)}</div>
          <footer><button className="rr-action primary" disabled={!choice} onClick={()=>go(12)}>用这一首 <Check/></button>
            <button className="rr-link" onClick={()=>{setChoice(undefined);go(12)}}>跳过</button></footer></article>
      </div>
      default:return <div className="rr-split rr-last">
        <Album vinyl>{art(cover,choice?undefined:y.year)}</Album>
        <article>{label(y.year+' · SpMusic 年度听歌报告')}
          <h1>把这一年，<br/>收进唱片架。</h1>
          <p>{y.imported?y.total+' 次播放 / '+y.songCount+' 首歌':format(y.duration)+' / '+y.active+' 个活跃日'}</p>
          {!!y.songs.length&&<p>{!pages.includes(8)?'听过的歌':choice===leader?'我选的也是播放最多的':'播放最多'} <b>{leader.title}</b></p>}
          {choice&&choice!==leader&&<p>我选的代表作 <b>{choice.title}</b></p>}
          <footer><button className="rr-action primary" onClick={()=>go(0)}><RotateCcw/> 再看一次</button>{pages.includes(11)&&<button className="rr-link" onClick={()=>go(11)}>修改选择</button>}</footer>
          {!!y.songs.length&&<button className="rr-link" onClick={()=>open('年度曲目')}>查看年度曲目 <ArrowRight/></button>}</article></div>
    }
  }

  function details(){
    switch(panel){
      case '目录':return pages.map((i,n)=><button className="rr-option" key={i} aria-current={i===page?'page':undefined} onClick={()=>go(i)}>
        <b>{icon(n)}</b>{chapter(i)}{page===i&&<Check/>}</button>)
      case '阅读设置':return <>
        <button className="rr-option" role="switch" aria-checked={reduced} disabled={!!systemReduced} onClick={()=>setQuiet(!quiet)}>减少动态效果 {systemReduced?'· 系统已开启':''}<b>{reduced?'开':'关'}</b></button>
        <button className="rr-option" role="switch" aria-checked={wheel} onClick={()=>setWheel(!wheel)}>滚轮翻页<b>{wheel?'开':'关'}</b></button>
        <p>← → 切换页面，Esc 返回。自动阅读每页停留约 7 秒，选歌时暂停。</p>
        <button className="rr-option" onClick={()=>open('统计口径')}>数字怎么算 <ArrowRight/></button></>
      case '统计口径':return <>
        <p>{preview?'这里展示的是虚构的本地播放记录。不会读取音乐文件，也不会保存选歌结果。':y.imported?'含 ListenBrainz 导入的 '+y.imported+' 次播放。月度和日历按次数展示，时长与连续活跃日仅取本机实听。':'仅含本机已保存的播放记录。未开启或清除的日期可能缺失。选歌只在本次报告中保留。'}</p>
        <h3>实听与活跃日</h3><p>按当地日期计算实际听歌时间，听满 1 分钟为一个活跃日。连续天数按已保存记录计算。</p>
        <h3>播放次数</h3><p>达到计数门槛才记一次。{y.year} 年共有 {y.total} 次达标播放。单日重复不代表连续循环。</p>
        <h3>艺人与曲风</h3><p>合作艺人分别记一次参与；多个流派等分一次权重。曲风按所有达标播放计算，百分比取整合计 100%。</p></>
      case '当日记录':return <><h3>{dateText(date.date)} {dayText(date)}</h3>
        {dayContent(y.year,date,action)}</>
      case '季节榜':return <><h3>{seasons[season]}季歌曲</h3>{board(y.seasonal[season].songs.slice(0,3),true)}
        <h3>参与艺人</h3>{board(y.seasonal[season].artists.slice(0,3))}</>
      case '歌曲榜':case '年度曲目':return board(y.songs,true)
      case '专辑榜':return board(y.albums)
      case '艺人榜':return board(y.artists)
      case '年度封面':return <><div className="rr-gallery">{y.songs.slice(0,9).map(r=><div key={r.track.id}>{art(r.track)}</div>)}</div><p>这一年，共有 {y.songCount} 首歌达到计数门槛。</p></>
    }
  }

  return (<div className={'rr '+(dark?'night ':'')+(reduced?'quiet':'')} data-page={page+1}>
    <header className="rr-header">
      <div><button title="退出报告" aria-label="退出报告" onClick={exit}><ArrowLeft/></button>
        <img src="/icons/spmusic-icon-1024.png" alt=""/><strong>SpMusic</strong><span>{preview?'模拟预览':y.imported?'含 ListenBrainz':'本机记录'}</span></div>
      <div><button className="rr-link" onClick={()=>open('目录')}><LayoutGrid/> 目录</button>
        <button title={auto?'暂停自动阅读':'自动阅读'} aria-label="自动阅读" aria-pressed={auto} disabled={reduced||page>=11} onClick={()=>setAuto(!auto)}>{auto?<Pause/>:<Play/>}</button>
        <button title="阅读设置" aria-label="阅读设置" onClick={()=>open('阅读设置')}><Settings2/></button></div>
    </header>
    <main className="rr-stage" tabIndex={-1} ref={stage}
      onWheel={e=>{
        if(!wheel||e.ctrlKey||stage.current!.scrollHeight>stage.current!.clientHeight+1||(e.target as Element).closest('[data-local]'))return
        const s=scroll.current
        if(e.timeStamp-s.at>220){s.value=0;s.locked=false}
        s.at=e.timeStamp;s.value+=e.deltaY
        if(!s.locked&&Math.abs(s.value)>60){s.locked=true;go(s.value>0?next:previous)}
      }}
      onTouchStart={e=>{touch.current=[e.touches[0].clientX,e.touches[0].clientY]}}
      onTouchEnd={e=>{
        const dx=touch.current[0]-e.changedTouches[0].clientX
        if(!(e.target as Element).closest('[data-local],button')&&Math.abs(dx)>innerWidth*.12&&Math.abs(dx)>Math.abs(touch.current[1]-e.changedTouches[0].clientY))go(dx>0?next:previous)
      }}>
      <div className="rr-slide-viewport">
      <AnimatePresence initial={false} mode="wait">
        <motion.section key={page+'-'+y.year} initial={{opacity:0,x:reduced?0:direction*28}} animate={{opacity:1,x:0}}
          exit={{opacity:0,transition:{duration:reduced?0:.10}}} transition={{duration:reduced?0:.28,ease:[.25,.7,.24,1]}}>
          {contents()}
        </motion.section>
      </AnimatePresence>
      </div>
    </main>
    <nav className="rr-dock" aria-label="报告翻页">
      <button className="rr-info" onClick={()=>open('统计口径')}><Disc3/><span>{y.year} · {page===1?chapter(page):sections[page]}</span></button>
      <div className="rr-nav"><button aria-label="上一页" disabled={page===0} onClick={()=>go(previous)}><ChevronLeft/></button>
        <Pages page={page} go={go} pages={pages} chapter={chapter}/>
        <span aria-live="polite" aria-label={chapter(page)}>{icon(position)} <small>/ {pages.length}</small></span>
        <button className="rr-next" aria-label="下一页" disabled={page===12} onClick={()=>go(next)}><ChevronRight/></button></div>
      {preview?<button className="rr-player" title="模拟播放，不输出声音" onClick={()=>play(current)}>
        {art(current)}<span><strong>{current.title}</strong><small>{playing?'模拟播放中':'模拟播放'} · 无声</small></span>
        {playing?<Pause/>:<Play/>}</button>:toolbar}
    </nav>
    {panel&&<Sheet title={panel} close={()=>setPanel(undefined)}>{details()}</Sheet>}
  </div>)
}
