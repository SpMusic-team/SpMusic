import type { Family, Journal, Member } from './duplicates'

export type Single = [hash:string, bytes:number, member:Member]
export type Profile = {seconds:number, levels:number[], spectrum?:number[], windows?:number}

function familyFor(rows:Single[]):Family {
  const sorted=[...rows].sort((x,y)=>x[2][1].localeCompare(y[2][1]))
  return {
    digest:(rows.length===2?'audio1/':'audio2/')+sorted.map(s=>s[0]).join('/'),
    bytes:rows.reduce((sum,s)=>sum+s[1],0),similar:true,members:sorted.map(s=>s[2]),
  }
}

// Rebuild decisions only when all IDs still own the original content.
// Never substitute a different file just because it now occupies a path.
export function restoredPairs(singles:Single[], journal:Journal) {
  const bySong = new Map(singles.map(s=>[s[2][1],s]))
  const pairs = new Map<string,Family>()
  const used = new Map<string,number>()
  for (const event of journal.events) {
    if (!/^audio[12]\//.test(event.digest) || pairs.has(event.digest)) continue
    const rows = event.songs.map(id=>bySong.get(id)).filter((s):s is Single=>!!s)
    if (rows.length!==event.songs.length) continue
    const family = familyFor(rows)
    if (event.digest!==family.digest) continue
    pairs.set(event.digest,family)
    for (const id of event.songs) used.set(id,(used.get(id)??0)+1)
  }
  return [...pairs.values()].filter(f=>f.members.every(m=>used.get(m[1])===1))
}

function matches(a:Profile,b:Profile) {
  const sections=a.windows??1
  if (sections!==(b.windows??1) || !!a.spectrum!==!!b.spectrum) return false
  const width=Math.floor(Math.min(a.levels.length,b.levels.length)/sections)
  if (width<40) return false
  // Require a consistent encoder delay across the recording. A shared
  // intro or a loop with different later sections is insufficient.
  for (let offset=-1;offset<=1;offset++) {
    let passed=0
    for (let part=0;part<sections;part++) {
      let xx=0,yy=0,xy=0,count=0,distance=0,variation=0
      for (let n=1+Math.max(0,-offset);n<width-Math.max(0,offset);n++) {
        const i=part*width+n,j=i+offset
        if (Math.min(a.levels[i],a.levels[i-1],b.levels[j],b.levels[j-1])<=-600) continue
        const x=Math.max(-60,Math.min(60,a.levels[i]-a.levels[i-1]))
        const y=Math.max(-60,Math.min(60,b.levels[j]-b.levels[j-1]))
        xx+=x*x
        yy+=y*y
        xy+=x*y
        if (a.spectrum && b.spectrum) {
          for (let k=0;k<12;k++) {
            const v=a.spectrum[i*12+k]
            distance+=Math.abs(v-b.spectrum[j*12+k])
            variation+=Math.abs(v-a.spectrum[(i-1)*12+k])
          }
        }
        count++
      }
      if (count<width*0.55) continue
      const corr=xy/(Math.sqrt(xx*yy)||1)
      const delta=distance/(count*12)
      if (a.spectrum ? (delta<5 && corr>0.82 || delta<2.5 && variation>count*24 && corr>0.55) : corr>0.93) passed++
    }
    if (passed===sections) return true
  }
  return false
}

export async function candidates(rows:[Single,Profile][], check:()=>void = ()=>{}) {
  const sorted=[...rows].sort((a,b)=>a[1].seconds-b[1].seconds)
  // Connected components plus edge counts avoid storing every matching pair.
  const parent=sorted.map((_,i)=>i)
  const edges=sorted.map(()=>0)
  function root(i:number) {
    while (parent[i]!==i) { parent[i]=parent[parent[i]]; i=parent[i] }
    return i
  }
  let compared=0
  for (let i=0;i<sorted.length;i++) {
    const x=sorted[i][1]
    for (let j=i+1;j<sorted.length;j++) {
      const y=sorted[j][1]
      if (y.seconds-x.seconds>1) break
      if (++compared%512===0) {
        await new Promise(resolve=>setTimeout(resolve,0))
        check()
      }
      if (!matches(x,y)) continue
      const a=root(i),b=root(j)
      if (a!==b) {parent[b]=a;edges[a]+=edges[b]}
      edges[a]++
    }
  }
  const groups=new Map<number,Single[]>()
  sorted.forEach(([s],i)=>{
    const key=root(i)
    if (!edges[key]) return
    const group=groups.get(key)??[]
    group.push(s)
    groups.set(key,group)
  })
  const result:Family[]=[]
  for (const [id,group] of groups) {
    if (edges[id]===group.length*(group.length-1)/2) result.push(familyFor(group))
  }
  return result
}
