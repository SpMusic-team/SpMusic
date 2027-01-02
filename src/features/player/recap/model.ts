import type { RecapYear } from '../services/listeningRecap'

export const chapters = ['年度封面','听歌时长','听歌日历','一天的旋律','四季唱片','那一天','曲风色谱','年度专辑','年度单曲','年度艺人','历年唱片架','我选的一首','年度封底']
export const seasons = ['春','夏','秋','冬']
export const months = ['一','二','三','四','五','六','七','八','九','十','十一','十二']
export const pad = (n:number)=>String(n).padStart(2,'0')
export const dateText = (date:Date)=> (date.getUTCMonth()+1)+' 月 '+date.getUTCDate()+' 日'
export const palette = ['#287ab0','#e27854','#61a78e','#8271ba','#c89c46','#8394a6','#77818b']
export const sequence = (n:number)=>Array.from({length:n},(_,i)=>i)
export function format(value:number) {
  const minutes=Math.floor(value)
  if (!value) return '暂无记录'
  if (minutes===0) return value*60<1?'不足 1 秒':Math.floor(value*60)+' 秒'
  return minutes<60?minutes+' 分钟':Math.floor(minutes/60)+' 小时'+(minutes%60?' '+minutes%60+' 分钟':'')
}

export type Track={id:string|number;title:string;artist?:string;path?:string}
export type Row={name:string;track:Track;count:number;days:number;first:Date}
export type Day={date:Date;month:number;duration:number;index:number;qualified:number}
export type Year={
  imported?:number
  year:number; days:Day[]; hours:number[]; minutes:number[]; windows:number[]
  seasonal:{songs:Row[];artists:Row[];minutes:number}[]
  genres:{name:string}[]; shares:number[]; genreEligible:boolean
  songs:Row[];albums:Row[];artists:Row[];songCount:number
  total:number; duration:number; active:number; peak:number
  longest:number; start:number;end:number;repeat:Day;repeatTrack?:Track; repeatCount:number
}

function localPath(path:string){return path.startsWith('listenbrainz:')?undefined:path}
function rows(board:RecapYear['songs'],song=false):Row[]{
  return board.entries.map(r=>({
    name:r.name,count:r.count,days:r.days,first:new Date(r.firstDay),
    track:{id:r.key,title:r.name,path:song?localPath(r.key):undefined}
  }))
}

const minutes=(ms:number)=>ms/60000
export function fromSnapshot(data:RecapYear):Year {
  const year=data.year
  const start=Date.UTC(year,0,1)
  const length=(Date.UTC(year+1,0,1)-start)/86400000
  const days=sequence(length).map(index=>{
    const date=new Date(start+index*86400000)
    const bucket=data.calendar[date.toISOString().slice(0,10)]
    return {date,index,month:date.getUTCMonth(),duration:minutes(bucket?.ms??0),qualified:bucket?.qualified??0}
  })
  const indexOf=(date:string)=>(Date.parse(date)-start)/86400000
  const streak=data.longestRecordedStreak
  const best=days.reduce((a,b)=>a.duration>b.duration||a.duration===b.duration&&a.qualified>=b.qualified?a:b)
  const genres=data.genres.filter(g=>g.kind==='genre')
  const unknown=data.genres.find(g=>g.kind==='unknown')?.weight??0
  return {
    year,days,imported:data.imported??0,minutes:data.months.map(m=>minutes(m.ms)),hours:data.hours.map(minutes),
    windows:data.windows.map(minutes),peak:data.peakStarts[0]??0,
    seasonal:data.seasons.map(s=>({songs:rows(s.songs,true),artists:rows(s.artists),minutes:minutes(s.totals.ms)})),
    genres:data.genres.map(g=>({name:g.kind==='genre'?g.name:g.kind==='other'?'其他':'未知'})),
    genreEligible:genres.length>=2&&unknown<=.4*data.totals.qualified,shares:data.genres.map(g=>g.percent),
    songs:rows(data.songs,true),albums:rows(data.albums),artists:rows(data.artists),songCount:data.songs.total,
    total:data.totals.qualified,duration:minutes(data.totals.ms),active:data.activeDays,
    longest:streak?.days??0,start:streak?indexOf(streak.from):0,end:streak?indexOf(streak.to):-1,
    repeat:data.repeat?days[indexOf(data.repeat.date)]:best,
    repeatTrack:data.repeat?{id:data.repeat.path,path:localPath(data.repeat.path),title:data.repeat.title}:undefined,
    repeatCount:data.repeat?.count??0,
  }
}

export function visiblePages(y:Year,comparison:boolean){
  if(!y.imported&&(y.active<3||y.songCount<5))return [0,1,...(y.days.filter(d=>d.duration||d.qualified).length>1||y.repeatCount?[5]:[]),12]
  const pages=[0,1,2]
  if(y.duration>=30)pages.push(3)
  if(y.seasonal.filter(s=>s.minutes>0).length>=2)pages.push(4)
  pages.push(5)
  if(y.genreEligible)pages.push(6)
  if(y.albums.length)pages.push(7)
  pages.push(8)
  if(y.artists.length)pages.push(9)
  if(comparison)pages.push(10)
  pages.push(11,12)
  return pages
}
