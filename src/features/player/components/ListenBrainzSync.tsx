import { invoke } from '@tauri-apps/api/core'
import { CloudDownload } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { listeningHistory } from '../services/listeningHistory'

type Action = 'status' | 'connect' | 'pause' | 'resume' | 'now' | 'full' | 'disconnect'
type Job = {
  username: string
  paused: boolean
  available: boolean
  last_ok: number | null
  next_at: number
  attempts: number
  notice: string
}
const request = (action: Action, token?: string) => invoke<Job | null>('listenbrainz_sync', { action, token })
const time = (stamp: number) => new Date(stamp * 1000).toLocaleString()

export function ListenBrainzSync({ enabled, refresh }: { enabled: boolean; refresh: () => Promise<void> }) {
  const [job, setJob] = useState<Job | null>()
  const [expanded, setExpanded] = useState(false)
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [checked, setChecked] = useState(() => Date.now())
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState<'disconnect' | 'full'>()
  const generation = useRef(0)

  useEffect(() => {
    if (busy) return
    const id = ++generation.current
    let live = true
    let timer: number
    async function update() {
      try {
        const latest = await request('status')
        if (!live || id !== generation.current) return
        setChecked(Date.now())
        setJob(latest)
        if (latest?.last_ok && latest.last_ok !== job?.last_ok) await refresh()
        if (live && id === generation.current && latest && enabled) timer = window.setTimeout(update, 5000)
      } catch (reason) {
        if (live && id === generation.current) setError(String(reason))
      }
    }
    void update()
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [enabled, busy, job?.last_ok, refresh])

  async function act(action: Action) {
    ++generation.current
    setConfirm(undefined)
    setBusy(true)
    setError('')
    try {
      if (action === 'connect' || action === 'now' || action === 'resume' || action === 'full') {
        await listeningHistory.flush()
      }
      const value = action === 'connect' ? token.trim() : undefined
      setToken('')
      setJob(await request(action, value))
      setExpanded(false)
    } catch (reason) {
      setError(String(reason))
    } finally {
      setBusy(false)
    }
  }

  const waiting = job && job.attempts > 0 && job.next_at * 1000 > checked
  return <section aria-label="ListenBrainz 在线同步" aria-busy={busy}>
    {error && <div className="appearance-note" role="alert">{error}</div>}
    {enabled && job === null && <>
      <button className="appearance-line" aria-expanded={expanded} disabled={busy}
        onClick={() => { setExpanded(!expanded); setToken('') }}>
        <CloudDownload aria-hidden/>
        <span className="appearance-label"><span className="appearance-title">在线自动同步</span>
          <small>首次拉取全部历史，之后每小时更新。自动排除离线导入过的播放。</small></span>
      </button>
      {expanded && <div className="appearance-choice lb-connect">
        <label>ListenBrainz 用户 Token
          <input type="password" autoComplete="off" spellCheck={false} value={token} disabled={busy}
            onChange={e => setToken(e.target.value)} placeholder="从 listenbrainz.org/settings/ 复制"/>
        </label>
        <small>仅向 ListenBrainz 请求本人的记录，不上传曲库。首次导出可能收到服务邮件。Windows 使用系统凭据库，其他系统重启后需重连。</small>
        <div role="group" aria-label="连接操作">
          <button className="lb-confirm" disabled={busy || !token.trim()} onClick={() => void act('connect')}>{busy ? '正在验证…' : '连接并全量同步'}</button>
        </div>
      </div>}
    </>}
    {job && <div className="appearance-choice">
      <span className="appearance-label"><span className="appearance-title">{job.username} · {job.paused || !job.available ? '同步已暂停' : '自动同步'}</span>
        <small role="status">{job.notice}</small>
        {!!job.last_ok && <small>上次成功 · {time(job.last_ok)}</small>}
        {job.available && !job.paused && job.next_at > 0 && <small>下次检查 · {time(job.next_at)}</small>}
        {!job.available && <small>启用插件和播放历史后才能同步。</small>}
      </span>
      {confirm ? <>
        <p>{confirm === 'disconnect' ? '断开会移除本机令牌，保留已导入的播放记录。' : '重新读取全部历史，适合补入较早的 Last.fm 记录。已删除的记录也可能重新出现。'}</p>
        <div role="group" aria-label="确认同步操作">
          <button onClick={() => setConfirm(undefined)}>取消</button>
          <button onClick={() => void act(confirm)}>{confirm === 'disconnect' ? '确认断开' : '确认全量同步'}</button>
        </div>
      </> : <div role="group" aria-label="同步操作">
        {job.available && <>
          <button disabled={busy || (job.paused && !!waiting)} onClick={() => void act(job.paused ? 'resume' : 'pause')}>{job.paused ? '恢复同步' : '暂停同步'}</button>
          {!job.paused && <button disabled={busy || !!waiting || !job.next_at} onClick={() => void act('now')}>立即同步</button>}
          <button disabled={busy || !!waiting} onClick={() => setConfirm('full')}>重新全量同步</button>
        </>}
        <button disabled={busy} onClick={() => setConfirm('disconnect')}>断开账户</button>
      </div>}
    </div>}
  </section>
}
