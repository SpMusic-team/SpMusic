import { lazy, Suspense, useEffect, useState } from 'react'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { listeningHistory, type ClearScope, type HistoryFilter, type HistoryPage } from '../services/listeningHistory'
import '../styles/player/listening-history.css'

function duration(ms: number) {
  if (ms > 0 && ms < 1000) return '不足 1 秒'
  const seconds = Math.floor(ms / 1000)
  return [seconds >= 3600 ? Math.floor(seconds / 3600) + ' 小时' : '',
    seconds >= 60 ? Math.floor(seconds / 60) % 60 + ' 分' : '', seconds % 60 + ' 秒'].filter(Boolean).join(' ')
}

const Preview = import.meta.env.DEV
  ? lazy(() => import('../recap/RecapPreview').then(module => ({ default: module.RecapPreview })))
  : null

export function ListeningHistory() {
  const [open, setOpen] = useState(false)
  const [preview, setPreview] = useState(false)
  return <>
    <button className="appearance-line" onClick={() => setOpen(true)}>
      <span className="appearance-label"><span className="appearance-title">播放历史</span>
        <small>记录每次本地播放，按日期查看或清除</small></span>
    </button>
    {open && <HistoryDialog close={() => setOpen(false)} />}
    {Preview && <button className="appearance-line" onClick={() => setPreview(true)}>
      <span className="appearance-label"><span className="appearance-title">年度报告预览</span>
        <small>体验完整 13 页 · 模拟数据</small></span>
    </button>}
    {preview && Preview && <Suspense fallback="正在展开报告…"><Preview onExit={() => setPreview(false)} /></Suspense>}
  </>
}

function HistoryDialog({ close }: { close: () => void }) {
  const [enabled, setEnabled] = useState<boolean>()
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [filter, setFilter] = useState<HistoryFilter>({})
  const [page, setPage] = useState<HistoryPage>()
  const [confirm, setConfirm] = useState<{ scope: ClearScope; label: string }>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const locked = busy || loading
  const invalid = !!from && !!to && from > to
  useEffect(() => {
    let current = true
    void listeningHistory.load().then(async status => {
      if (current) setEnabled(status.enabled)
      const result = await listeningHistory.query(filter)
      if (!current) return
      setPage(previous => filter.before && previous?.epoch === result.epoch
        ? { ...result, entries: [...previous.entries, ...result.entries] } : result)
    }).catch(reason => {
      if (current) setError(String(reason))
    }).finally(() => { if (current) setLoading(false) })
    return () => { current = false }
  }, [filter])

  function refresh(before?: number) {
    setError('')
    setLoading(true)
    if (!before) setPage(undefined)
    setFilter({ from: from || undefined, to: to || undefined, before })
  }
  async function change(action: boolean | ClearScope) {
    setBusy(true)
    setError('')
    try {
      const status = await listeningHistory.change(action)
      setEnabled(status.enabled)
      setConfirm(undefined)
      refresh()
    } catch (reason) {
      setError(String(reason))
    } finally { setBusy(false) }
  }

  return <Dialog open onOpenChange={value => { if (!value && !busy) close() }}>
    <DialogContent className="listening-history" overlayClassName="listening-shade" aria-describedby={undefined}>
      <DialogTitle>播放历史</DialogTitle>
      {confirm ? <>
        <p>清除{confirm.label}的逐次播放历史？此操作无法撤销。最近播放、累计次数和音乐文件会保留。</p>
        <footer><button disabled={busy} onClick={() => setConfirm(undefined)}>取消</button>
          <button className="danger" disabled={busy} onClick={() => void change(confirm.scope)}>确认清除</button></footer>
      </> : <>
        <div className="lh-controls">
          <button role="switch" aria-checked={!!enabled} disabled={locked || enabled === undefined}
            onClick={() => void change(!enabled)}>记录本地播放 <b>{enabled ? '已开启' : '已关闭'}</b></button>
          <small>从下一轮开始，保存在本机直到清除。关闭后保留已有记录。</small>
        </div>
        <form onSubmit={event => { event.preventDefault(); refresh() }}>
          <label>从 <input type="date" value={from} disabled={locked} onChange={e => setFrom(e.target.value)} /></label>
          <label>至 <input type="date" value={to} disabled={locked} onChange={e => setTo(e.target.value)} /></label>
          <button disabled={locked || invalid}>查询</button>
        </form>
        {invalid && <small role="alert">结束日期不能早于开始日期</small>}
        {page && <>
          <div className="lh-summary">
            <span>{filter.from || '最早'} 至 {filter.to || '现在'}</span>
            <b>实听 {duration(page.ms)} · 达标 {page.qualified} 次</b>
          </div>
          <div className="lh-list">
            {!page.entries.length && <p>此范围内没有逐次播放记录</p>}
            {page.entries.map(entry => <div className="lh-entry" key={entry.id}>
              <div><strong title={entry.path}>{entry.title}</strong>
                <small>{[entry.artist, entry.album].filter(Boolean).join(' · ')}</small>
                <small>{new Date(entry.start + entry.offset * 60000).toISOString().slice(0, 19).replace('T', ' ')} · {duration(entry.ms)}{entry.qualified ? ' · 已达标' : ''}</small>
              </div>
              <button disabled={locked} onClick={() => setConfirm({ scope: { kind: 'track', path: entry.path }, label: '《' + entry.title + '》全部日期' })}>清除此曲</button>
            </div>)}
            {page.next && <button disabled={locked || (from || undefined) !== filter.from || (to || undefined) !== filter.to}
              onClick={() => refresh(page.next!)}>加载更多</button>}
          </div>
        </>}
        {enabled !== undefined && <footer>
            <button disabled={locked || invalid || !from || !to} onClick={() => setConfirm({ scope: { kind: 'range', from, to }, label: from + ' 至 ' + to })}>清除所选日期</button>
            <button className="danger" disabled={locked} onClick={() => setConfirm({ scope: { kind: 'all' }, label: '全部日期' })}>清除全部历史</button>
        </footer>}
        {loading && <small role="status">正在读取播放历史…</small>}
      </>}
      {error && <p role="alert">{error}</p>}
    </DialogContent>
  </Dialog>
}
