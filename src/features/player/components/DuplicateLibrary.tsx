import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { readMostPlayed } from '../model/mostPlayed'
import { readTrackRatings } from '../model/trackRatingStorage'
import { compareAudio, decideGroup, setAutomatic, useDuplicates } from '../services/duplicateLibrary'
import type { Group } from '../model/duplicates'
import { displayLocation } from '../model/folderHierarchy'

function attempt(action: () => void) {
  try { action() }
  catch (error) { toast.error('未更改重复音乐设置', {description:String(error)}) }
}

export function DuplicateLibrary({ busy }: { busy:boolean }) {
  const state = useDuplicates()
  const {groups,journal,error} = state
  const [limit,setLimit] = useState(20)
  const scan = useRef<AbortController|null>(null)
  const [message,report] = useState('')
  const [running,setRunning] = useState(false)
  useEffect(()=>()=>scan.current?.abort(),[])
  async function compare() {
    if (scan.current) { scan.current.abort(); return }
    const controller = new AbortController()
    scan.current = controller
    setRunning(true)
    try { await compareAudio(controller.signal,report) }
    catch (e) { report(controller.signal.aborted ? '比对已停止' : String(e)) }
    finally { scan.current=null; setRunning(false) }
  }
  if (error) return <p role="alert">{error}</p>
  const ratings = readTrackRatings()
  const plays = new Map(readMostPlayed().map(row => [row.sourcePath,row.playCount]))
  const status = (g:Group) => g.merged ? '已合并' : g.excluded ? '已分开' : g.conflict ? '评分冲突' : '待确认'
  const ordered = [...groups].sort((a,b) => Number(b.conflict && !b.merged && !b.excluded) - Number(a.conflict && !a.merged && !a.excluded))
  return <section className="duplicate-library" aria-label="重复音乐">
    <h3>重复音乐</h3>
    <label><input type="checkbox" disabled={busy} checked={journal.automatic}
      onChange={e => attempt(() => setAutomatic(state,e.target.checked))}/> 自动合并内容完全相同且评分无冲突的歌曲</label>
    <p>合并只改变显示方式。原文件、每份播放记录和歌单顺序都会保留。关闭自动合并不会拆分已有分组。</p>
    <button disabled={busy && !running} onClick={compare}>{running ? '停止比对' : '查找跨格式相似版本'}</button>
    <p>对比时长、频谱和音量变化。长曲分别检查前、中、后三段。跳过完整副本组和已决定的版本，请试听后手动确认。</p>
    {message && <p role="status">{message}</p>}
    <p role="status">发现 {groups.length} 组，已合并 {groups.filter(g => g.merged).length} 组。更改文件后请重新扫描。</p>
    {ordered.slice(0,limit).map(g => {
      const total = g.members.reduce((sum,[path]) => sum + (plays.get(path) ?? 0),0)
      const rating = ratings[g.source[2]]
      return <details key={g.digest}>
        <summary>{g.external && '外部来源 · '}{g.similar && '相似版本 · '}{status(g)} · {displayLocation(g.representative[0]).split('/').pop()} · {g.members.length} 份</summary>
        <p>{g.similar ? '共' : '每份'} {(g.bytes/1048576).toFixed(2)} MB · 合计播放 {total} 次
          {g.merged && (rating ? ' · '+rating+' 星' : ' · 未评分')}</p>
        {g.conflict && !g.merged && <p>请选择合并时显示的评分。拆分后各自恢复，后续新评分留给代表。</p>}
        {g.members.map(m => <div key={m[1]}>
          <strong>{g.representative === m ? '代表 · ' : ''}{ratings[m[2]] ? ratings[m[2]]+' 星' : '未评分'} · 播放 {plays.get(m[0]) ?? 0} 次</strong>
          <p>{displayLocation(m[0])}</p>
          {g.conflict && !g.merged && ratings[m[2]] && <button disabled={busy}
            onClick={() => attempt(() => decideGroup(g,'merge',m))}>按 {ratings[m[2]]} 星合并</button>}
        </div>)}
        {!g.merged && !g.conflict && <button disabled={busy} onClick={() => attempt(() => decideGroup(g,'merge'))}>合并显示</button>}
        {!g.excluded && <button disabled={busy} onClick={() => attempt(() => decideGroup(g,'split'))}>{g.merged ? '拆分并保留独立' : '保持独立'}</button>}
      </details>
    })}
    {groups.length > limit && <button onClick={() => setLimit(n => n+20)}>显示更多</button>}
  </section>
}
