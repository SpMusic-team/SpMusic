import type { Family, Journal, Member } from './duplicates'

export type Single = [hash:string, bytes:number, member:Member]
export type Profile = {seconds:number, levels:number[]}

function pair(a:Single,b:Single):Family {
  const sorted = [a,b].sort((x,y) => x[2][1].localeCompare(y[2][1]))
  return {
    digest:'audio1/'+sorted.map(s=>s[0]).join('/'), bytes:a[1]+b[1],
    similar:true, members:sorted.map(s=>s[2]),
  }
}

// Rebuild decisions only when both IDs still own the original content.
// Never substitute a different file just because it now occupies a path.
export function restoredPairs(singles:Single[], journal:Journal) {
  const bySong = new Map(singles.map(s=>[s[2][1],s]))
  const pairs = new Map<string,Family>()
  const used = new Map<string,number>()
  for (const event of journal.events) {
    if (!event.digest.startsWith('audio1/') || event.songs.length!==2 || pairs.has(event.digest)) continue
    const [a,b] = event.songs.map(id=>bySong.get(id))
    if (!a || !b) continue
    const family = pair(a,b)
    if (event.digest!==family.digest) continue
    pairs.set(event.digest,family)
    for (const id of event.songs) used.set(id,(used.get(id)??0)+1)
  }
  return [...pairs.values()].filter(f=>f.members.every(m=>used.get(m[1])===1))
}

function matches(a:number[], b:number[]) {
  // Allow a short codec delay. Ignore silent windows and clip the influence
  // of a single large change such as the first note after silence.
  for (let offset=-1;offset<=1;offset++) {
    let xx=0, yy=0, xy=0, count=0
    for (let i=1+Math.max(0,-offset);i<Math.min(a.length,b.length-offset);i++) {
      const j=i+offset
      if (Math.min(a[i],a[i-1],b[j],b[j-1])<=-600) continue
      const x=Math.max(-60,Math.min(60,a[i]-a[i-1]))
      const y=Math.max(-60,Math.min(60,b[j]-b[j-1]))
      xx+=x*x
      yy+=y*y
      xy+=x*y
      count++
    }
    if (count>=45 && xy>0.93*Math.sqrt(xx*yy)) return true
  }
  return false
}

export async function candidates(rows:[Single,Profile][], check:()=>void = ()=>{}) {
  const sorted=[...rows].sort((a,b)=>a[1].seconds-b[1].seconds)
  let compared=0
  const links=new Map<Single,Single|null>()
  function link(a:Single,b:Single) { links.set(a,links.has(a)?null:b) }
  for (let i=0;i<sorted.length;i++) {
    const [a,x]=sorted[i]
    for (let j=i+1;j<sorted.length;j++) {
      const [b,y]=sorted[j]
      if (y.seconds-x.seconds>1) break
      if (++compared%4096===0) {
        await new Promise(resolve=>setTimeout(resolve,0))
        check()
      }
      if (matches(x.levels,y.levels)) { link(a,b); link(b,a) }
    }
  }
  const result:Family[]=[]
  for (const [a,b] of links) {
    if (b && a[0]<b[0] && links.get(b)===a) result.push(pair(a,b))
  }
  return result
}
