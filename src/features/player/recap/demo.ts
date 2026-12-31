export const chapters = ['年度封面','听歌时长','听歌日历','一天的旋律','四季唱片','那一天','曲风色谱','年度专辑','年度单曲','年度艺人','历年唱片架','我选的一首','年度封底']
export const seasons = ['春','夏','秋','冬']
export const months = ['一','二','三','四','五','六','七','八','九','十','十一','十二']
export const tracks = [
  ['海面来信','南岸电台','潮汐目录','独立流行'],
  ['候鸟停靠','月台以北','远方邮局','民谣'],
  ['漫长的绿','树下散步','风从林间来','独立流行'],
  ['凌晨四点的灯塔','回声岛','蓝调时刻','电子'],
  ['雪落无声','白川','冬日速写','古典'],
  ['橘色航线','南岸电台','潮汐目录','独立流行'],
  ['沿海公路','白昼列车','公路电影','摇滚'],
  ['月光放映室','夜航员','深夜影院','爵士'],
  ['以夏天命名','树下散步','夏季信号','民谣'],
  ['旧城以西','月台以北','远方邮局','摇滚'],
  ['星际潮汐','回声岛','蓝调时刻','电子'],
  ['蓝色星期三','夜航员','深夜影院','爵士'],
].map(([title, artist, album, genre],id)=>({title,artist,album,genre,id}))
export type Track = typeof tracks[number]
export const pad = (n:number)=>String(n).padStart(2,'0')
export const format = (minutes:number)=>minutes<60 ? minutes+' 分钟' : Math.floor(minutes/60)+' 小时'+(minutes%60?' '+minutes%60+' 分钟':'')
export const dateText = (date:Date)=> (date.getUTCMonth()+1)+' 月 '+date.getUTCDate()+' 日'
export const palette = ['#287ab0','#e27854','#61a78e','#8271ba','#c89c46','#8394a6']
export const sequence = (n:number)=>Array.from({length:n},(_,i)=>i)
export const sum = (a:number[])=>a.reduce((n,v)=>n+v,0)
export function random(seed:number) {
  return ()=>{seed=(Math.imul(1664525,seed)+1013904223)>>>0;return seed/4294967296}
}

function makeYear(year:number){
  const rand=random(year)
  const dates=sequence((Date.UTC(year+1,0)-Date.UTC(year,0))/86400000)
  const hours=sequence(24).map(()=>0)
  const minutes=sequence(12).map(()=>0)
  const seasonMinutes=seasons.map(()=>0)
  const days=dates.map(i=>{
    const date=new Date(Date.UTC(year,0,i+1))
    const month=date.getUTCMonth()
    const season=Math.floor(((month+10)%12)/3)
    const active=(i>=92&&i<=109)|| (i!==91&&i!==110&&rand()<0.51)
    const special=month===7&&date.getUTCDate()===17
    const count=special?30:active?14+Math.floor(rand()*34)+(season===1?9:0):0
    const counts=tracks.map(()=>0)
    let duration=0
    const bias=[2,6,1,3,0][year-2022]
    for(let j=0;j<count;j++){
      const pick=rand()
      const id=special&&j<12?0:pick<0.1?bias:pick<0.26?[2,0,1,4][season]:Math.floor(rand()*tracks.length)
      if(counts[id]>=(special&&id===0?12:10)) continue
      counts[id]++
      const h=rand()
      const hour=h<0.12?20+Math.floor(rand()*2):h<0.41?7+Math.floor(rand()*5):h<0.94?13+Math.floor(rand()*11):Math.floor(rand()*24)
      const time=2+Math.floor(rand()*3)
      hours[hour]+=time
      duration+=time
    }
    minutes[month]+=duration
    seasonMinutes[season]+=duration
    return {date,month,season,duration,counts,index:i}
  })
  type Day=typeof days[number]
  function rank(by:keyof Omit<Track,'id'>, subset:Day[]=days){
    const board=new Map<string,{name:string;track:Track;count:number;dates:Set<Day>}>()
    for (const day of subset) day.counts.forEach((count,id)=>{
      if(!count) return
      const track=tracks[id], name=track[by]
      const row=board.get(name)??{name,track,count:0,dates:new Set<Day>()}
      row.count+=count
      row.dates.add(day)
      board.set(name,row)
    })
    return [...board.values()].sort((a,b)=>b.count-a.count||b.dates.size-a.dates.size)
  }
  const songs=rank('title'), genres=rank('genre')
  const total=sum(songs.map(row=>row.count))
  const percentages=genres.map(g=>g.count*100/total)
  const shares=percentages.map(Math.floor)
  sequence(genres.length).sort((a,b)=>percentages[b]%1-percentages[a]%1).slice(0,100-sum(shares)).forEach(i=>shares[i]++)
  let run=0, longest=0, end=0
  for (const day of days) {
    run=day.duration?run+1:0
    if(run>longest){longest=run;end=day.index}
  }
  const windows=sequence(12).map(i=>hours[i*2]+hours[i*2+1])
  const peak=windows.indexOf(Math.max(...windows))*2
  const seasonal=seasons.map((_,i)=>{
    const subset=days.filter(d=>d.season===i)
    return {songs:rank('title',subset),artists:rank('artist',subset),minutes:seasonMinutes[i]}
  })
  const repeat=days.reduce((best,d)=>Math.max(...d.counts)>Math.max(...best.counts)?d:best)
  return {year,days,hours,minutes,seasonal,genres,shares,songs,albums:rank('album'),artists:rank('artist'),
    total,duration:sum(minutes),active:days.filter(d=>d.duration).length,windows,peak,
    longest,start:end-longest+1,end,repeat,repeatTrack:tracks[repeat.counts.indexOf(Math.max(...repeat.counts))]}
}
export const years=[2022,2023,2024,2025,2026].map(makeYear)
export type Year=typeof years[number]
