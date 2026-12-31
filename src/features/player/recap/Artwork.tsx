import { useLayoutEffect, useRef } from 'react'
import { random, tracks } from './demo'

const colors=[
  ['#1452a2','#70bbe0','#ffe3b9','#348aca','#052454'],
  ['#a34b57','#ed8f64','#ffddad','#bd5343','#3c2948'],
  ['#357763','#93bf95','#ffffcc','#408e76','#082f34'],
  ['#0d1638','#33397c','#ed9a8d','#354783','#0c1438'],
  ['#506b93','#afcce0','#ffffed','#ebf3ff','#365481'],
  ['#c35327','#ff9160','#ffddb1','#e3673e','#752c3c'],
  ['#293f61','#54969e','#ffd599','#be6957','#203048'],
  ['#171839','#55457e','#e8a6bc','#615691','#151632'],
  ['#007a9f','#49caca','#fff4ba','#138487','#052e49'],
  ['#693e5e','#d07b7a','#fdd698','#b05267','#332349'],
  ['#061830','#155779','#7ee6d0','#226185','#060e22'],
  ['#294586','#688fcd','#f4e1eb','#477abf','#14254d'],
]
const cache=new Map<number,HTMLCanvasElement>()
let mountedSleeves=0

// Original illustrated sleeves. Draw once at a fixed resolution, including the paper grain.
function paint(id:number){
  const canvas=document.createElement('canvas')
  const size=800
  canvas.width=canvas.height=size
  const c=canvas.getContext('2d')!
  const rnd=random(369+id*901)
  const [sky,mid,haze,sea,ink]=colors[id]
  const line=(x:number,y:number,u:number,v:number,col:string,width=1)=>{
    c.beginPath();c.moveTo(x,y);c.lineTo(u,v);c.strokeStyle=col;c.lineWidth=width;c.stroke()
  }
  const circle=(x:number,y:number,r:number,col:string)=>{
    c.fillStyle=col;c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.fill()
  }
  const gradient=(from:number,to:number,colors:string[])=>{
    const g=c.createLinearGradient(0,from,0,to)
    colors.forEach((color,i)=>g.addColorStop(i/(colors.length-1),color))
    c.fillStyle=g;c.fillRect(0,from,size,to-from)
  }
  const land=[1,2,4,6,9].includes(id)
  const night=[3,7,10].includes(id)
  const sun=id===0?526:200+rnd()*410
  const level=land?800:490
  gradient(0,level,[sky,mid,haze])
  if(night) for(let i=0;i<300;i++)circle(rnd()*800,rnd()*400,rnd()*1.4,'#ffffffaa')
  const glow=c.createRadialGradient(sun,340,12,sun,340,250)
  glow.addColorStop(0,'#ffedc585');glow.addColorStop(1,'#ffe4c200')
  c.fillStyle=glow;c.fillRect(0,0,800,level)
  circle(sun,land?280:327,land?114:night?62:78,'#fff6d8')
  for(let i=0;i<120;i++){
    const x=rnd()*900-100,y=220+rnd()*176
    line(x,y,x+30+rnd()*200,y-3,'#fffbe525',rnd()*3)
  }
  for(let layer=0;layer<(land?8:5);layer++){
    const phase=rnd()*6
    c.beginPath();c.moveTo(0,level)
    let offset=0
    for(let x=0;x<=800;x++){
      offset=offset*0.96+(rnd()-.5)*3
      const slope=Math.abs(x-490)/490
      const y=land?360+layer*54+Math.sin(x/159+phase)*74+Math.sin(x/60+phase)*18:
        450+layer*16-slope*(148-layer*8)+Math.sin(x/63+phase)*23+Math.sin(x/30+phase)*7
      c.lineTo(x,Math.min(level,y+offset))
    }
    c.lineTo(800,level);c.closePath()
    c.fillStyle=layer<2?mid:layer<4?sea:ink;c.globalAlpha=.36+layer*.089;c.fill()
  }
  c.globalAlpha=1
  if(!land){
    gradient(level,800,[sea,ink])
    for(let i=0;i<5900;i++){
      const y=rnd()**1.6*310, x=rnd()*800
      const shine=Math.abs(x-sun)<rnd()*(50+y*.6)
      line(x,level+y,x+rnd()*(7+y*.12),level+y+rnd()*1.2,shine?'#ffebbaaf':rnd()>.45?'#ffffff35':'#000d383d',rnd()*2.1)
    }
    const x=id===0?330:190+rnd()*290
    c.fillStyle='#fffbeb'
    c.beginPath()
    c.moveTo(x,404);c.quadraticCurveTo(x-12,468,x-63,544);c.lineTo(x,539);c.closePath();c.fill()
    c.beginPath();c.moveTo(x+5,432);c.lineTo(x+44,537);c.lineTo(x+5,538);c.closePath();c.fill()
    line(x+2,401,x+2,550,ink,2)
    line(x-66,550,x+42,550,ink,9)
    line(x-48,558,x+25,558,ink,5)
    for(let i=0;i<52;i++){
      const y=rnd()*96
      line(x-43+rnd()*45,565+y,x+26-rnd()*27,565+y,'#fffdea6a',1.8)
    }
  }
  for(let i=0;i<9;i++){
    const x=69+rnd()*280,y=160+rnd()*109,s=3+rnd()*11
    c.beginPath();c.moveTo(x-s,y-s*.45);c.quadraticCurveTo(x-3,y-4,x,y)
    c.quadraticCurveTo(x+4,y-7,x+s,y-s*.8);c.strokeStyle=night?'#fff6dc':ink;c.lineWidth=2;c.stroke()
  }
  const img=c.getImageData(0,0,size,size)
  for(let i=0;i<img.data.length;i+=4){
    const d=(rnd()-.5)*27
    for(let channel=0;channel<3;channel++)img.data[i+channel]+=d
  }
  c.putImageData(img,0,0)
  cache.set(id,canvas)
  return canvas
}

export function Artwork({id,year}:{id:number;year?:number}) {
  const ref=useRef<HTMLCanvasElement>(null)
  useLayoutEffect(()=>{
    mountedSleeves++
    return ()=>{
      if(--mountedSleeves!==0)return
      // The lazy module lives beyond the preview. Release its canvas backing stores.
      for(const canvas of cache.values())canvas.width=0
      cache.clear()
    }
  },[])
  useLayoutEffect(()=>{
    const c=ref.current!
    const s=c.clientWidth<100?160:800
    c.width=c.height=s
    c.getContext('2d')!.drawImage(cache.get(id)??paint(id),0,0,s,s)
  },[id])
  return <span className="rr-art" role="img" aria-label={year?year+' 年度封面':tracks[id].title+' 封面'}>
    <canvas ref={ref}/>
    <span className="rr-print"><span>SPM — {year??('0'+(id+1)).slice(-2)}</span><span>STEREO ◎</span></span>
    <span className="rr-sleeve-title">{year?'听见这一年':tracks[id].title}</span>
  </span>
}
