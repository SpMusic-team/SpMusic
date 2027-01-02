import { useCallback, useEffect, useRef, useState } from 'react'
import { ListenBrainzSync } from './ListenBrainzSync'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { Check, FileArchive, X } from 'lucide-react'
import { listeningHistory } from '../services/listeningHistory'

type Range = { id: number; username: string; first: string; last: string }
type Preview = Range & { added: number; existing: number; local: number; invalid: number; collisions: number }
type Status = { enabled: boolean; batches: (Range & { count: number })[] }
const status = () => invoke<Status>('listenbrainz_status')
const finish = (id: number, confirm: boolean) => invoke<number>('listenbrainz_finish', { id, confirm })
const range = (item: Range) => item.first === item.last ? item.first : item.first + ' 至 ' + item.last

export function ListenBrainzPlugin() {
  const [data, setData] = useState<Status>()
  const [preview, setPreview] = useState<Preview>()
  const [removing, setRemoving] = useState<number>()
  const [busy, setBusy] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const active = useRef(false)
  const pending = useRef<number | undefined>(undefined)
  const refresh = useCallback(async () => {
    const value = await status()
    if (active.current) setData(value)
  }, [])

  useEffect(() => {
    if (!isTauri()) return
    active.current = true
    let live = true
    void status().then(value => { if (live) setData(value) }, reason => { if (live) setError(String(reason)) })
    return () => {
      live = active.current = false
      if (pending.current) void finish(pending.current, false).catch(() => {})
    }
  }, [])

  async function run(label: string, action: () => Promise<void>) {
    setBusy(label)
    setMessage('')
    setError('')
    setRemoving(undefined)
    try {
      await action()
      if (active.current) setData(await status())
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setBusy('')
    }
  }

  async function choose() {
    const { epoch } = await listeningHistory.load()
    await listeningHistory.flush()
    const item = await invoke<Preview | null>('listenbrainz_preview', { epoch })
    if (!item) return
    if (!active.current) {
      await finish(item.id, false)
      return
    }
    pending.current = item.id
    setPreview(item)
  }

  async function complete(confirm: boolean) {
    if (!preview) return
    pending.current = undefined
    setPreview(undefined)
    const added = await finish(preview.id, confirm)
    if (confirm) setMessage('已新增 ' + added + ' 次播放。重新打开年度听歌报告即可查看。')
  }

  return <div className="plugin-settings" aria-busy={!!busy}>
    {!preview && <div className="appearance-hint"><aside>可离线导入 ZIP，也可连接 ListenBrainz 自动同步。两种方式共用年度报告，已迁移的 Last.fm 记录也会计入。</aside></div>}
    {!isTauri() && <div className="appearance-note">请在桌面版中导入。</div>}
    {error && <div role="alert" className="appearance-note">{error}</div>}
    {data && <>
      {!preview && <button className="appearance-line" role="switch" aria-label="启用 ListenBrainz" aria-checked={data.enabled}
        disabled={!!busy} onClick={() => void run('正在更新…', async () => {
          await listeningHistory.change({ kind: 'listenbrainz', enabled: !data.enabled })
        })}>
        <span className="appearance-label"><span className="appearance-title">启用 ListenBrainz</span>
          <small>停用后保留导入记录，年度报告仅显示本机播放。</small></span>
        <span className="plugin-track" aria-hidden>{data.enabled ? <Check size={16}/> : <X size={16}/>}</span>
      </button>}
      {data.enabled && !preview && <button className="appearance-line" disabled={!!busy} onClick={() => void run('正在读取并比对播放记录…', choose)}>
        <FileArchive aria-hidden/><span className="appearance-label"><span className="appearance-title">选择历史导出包</span>
        <small>按本机时区归日。确认前可预览，不会写入历史。</small></span>
      </button>}
      <div role="status" className={busy || message ? 'appearance-note' : undefined}>{busy || message}</div>
      {preview && <section className="lb-preview" aria-label="导入预览">
        <h3>导入预览 · {preview.username}</h3>
        <div className="appearance-note">
          <span className="appearance-title">{preview.added ? '将新增 ' + preview.added + ' 次播放' : '没有可新增的播放'}</span>
          <small>{range(preview)}</small>
          <div className="lb-stats">
            <span>已导入 {preview.existing} 次</span><span>本机重合 {preview.local} 次</span>
            <span>跳过冲突 {preview.collisions} 条</span><span>无效 {preview.invalid} 条</span>
          </div>
        </div>
        <div className="appearance-hint"><aside>
          同一艺人和歌曲在本机开始时间前后 5 秒内的记录会被排除。导入项计入日历和榜单，不增加实听时长。
          {!!preview.collisions && ' 同一时刻的相同歌曲最多计一次，无法唯一匹配本机的重合项已跳过。'}
          {data.batches.some(b => b.username !== preview.username) && <strong> 不同账户将合并统计。</strong>}
        </aside></div>
        <div className="appearance-choice"><div role="group" aria-label="导入操作">
          <button disabled={!!busy} onClick={() => void run('正在取消…', () => complete(false))}>取消</button>
          {!!preview.added && <button className="lb-confirm" disabled={!!busy} onClick={() => void run('正在导入…', () => complete(true))}>确认导入</button>}
        </div></div>
      </section>}
      {!preview && !busy && <ListenBrainzSync enabled={data.enabled} refresh={refresh}/>}
      {!!data.batches.length && <h3>已导入批次</h3>}
      {data.batches.map(batch => <div key={batch.id}>
        <div className="appearance-choice">
          <span className="appearance-label"><span className="appearance-title">{batch.username} · {batch.count} 次</span><small>{range(batch)}</small></span>
          <div role="group" aria-label={'批次 ' + batch.id}>
            {removing === batch.id ? <>
              <button onClick={() => setRemoving(undefined)}>取消</button>
              <button onClick={() => void run('正在撤销…', async () => {
                await listeningHistory.change({ kind: 'undoImport', batch: batch.id })
                setMessage('已撤销该批次，其他批次包含的记录已保留。')
              })}>确认撤销</button>
            </> : <button disabled={!!busy || !!preview} onClick={() => setRemoving(batch.id)}>撤销</button>}
          </div>
        </div>
      </div>)}
      {!!data.batches.length && <div className="appearance-hint"><aside>各批次可能包含相同记录，报告只计一次。撤销只移除该批次独有的记录。</aside></div>}
    </>}
  </div>
}
