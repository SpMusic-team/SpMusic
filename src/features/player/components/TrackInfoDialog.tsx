import { useAppearanceMotion } from '@/features/appearance/hooks/useAppearance'
import { useEffect, useState, type ReactNode } from 'react'
import { AudioLines, X } from 'lucide-react'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { validateStreamAddress } from '../model/streams'
import type { InfoTarget } from '../hooks/openTrackInfo'
import { readTrackInfo, saveTrackTags, analyzeTrack, type TrackAnalysis, type TrackInfo, type TrackTags } from '../services/audioCommands'
import { formatCompactDuration as clockTime } from '../model/trackUtils'
import { AnalysisView } from './TrackAnalysis'
import '../styles/player/track-info.css'

export type InfoLink = 'artist' | 'album' | 'album-artist' | 'composer' | 'year' | 'genre' | 'folders' | 'search'
type Props = {
  target: InfoTarget & { path: string }
  count: number
  lastPlayed?: number
  onClose: () => void
  onReset: () => void | Promise<void>
  onEditUrl: (url: string) => Promise<boolean>
  onSaved: () => Promise<void>
  onNavigate: (link: InfoLink, value: string) => void
}
const labels: Record<keyof TrackTags, string> = {
  title: '标题', track: '音轨', disc: '光盘', year: '年份', genre: '流派', artist: '艺术家',
  album: '专辑', albumArtist: '专辑艺术家', composer: '作曲家', comment: '注释',
}
const fields = Object.keys(labels) as (keyof TrackTags)[]
const links: Partial<Record<keyof TrackTags, InfoLink>> = {
  year: 'year', genre: 'genre', artist: 'artist', album: 'album', albumArtist: 'album-artist', composer: 'composer',
}
function Field({ label, children }: { label: string; children?: ReactNode }) {
  return <div className="ti-field"><small>{label}</small>{children}</div>
}
function describe(info: TrackInfo) {
  return [Math.round(info.duration) + ' 秒 (' + clockTime(info.duration) + ')', info.rate && info.rate / 1000 + ' kHz',
    info.bits && info.bits + ' bit', info.channels === 2 ? '立体声' : info.channels && info.channels + ' 声道',
    info.bitrate && info.bitrate + ' kbps', Math.round(info.size / 1024) + ' kB'].filter(Boolean).join(', ')
}
function message(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

export function TrackInfoDialog({ target, count, lastPlayed, onClose, onReset, onNavigate, onEditUrl, onSaved }: Props) {
  const motion = useAppearanceMotion()
  const [visible, setVisible] = useState(true)
  const { path } = target
  const stream = /^https?:/i.test(path)
  const [page, setPage] = useState<'信息/标签' | '编辑标签' | '编辑 URL' | '音频分析' | '清除播放统计'>('信息/标签')
  const [info, setInfo] = useState<TrackInfo>()
  const [draft, setDraft] = useState<TrackTags>()
  const [url, setUrl] = useState(path)
  const [analysis, setAnalysis] = useState<TrackAnalysis>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const editing = page === '编辑标签' || page === '编辑 URL'
  const analyzing = page === '音频分析'
  const reset = page === '清除播放统计'
  const split = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1
  const format = path.slice(path.lastIndexOf('.') + 1).toLowerCase()
  const address = stream ? validateStreamAddress(url) : null
  useEffect(() => {
    if (stream) return
    let active = true
    readTrackInfo(path).then(data => { if (active) setInfo(data) }, e => { if (active) setError(message(e)) })
    return () => { active = false }
  }, [path, stream])
  const showAnalysis = () => {
    setPage('音频分析')
    setError('')
    analyzeTrack(path).then(setAnalysis, e => setError(message(e)))
  }
  const save = async () => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      if (stream && address) {
        if (await onEditUrl(address)) onClose()
        else setError('无法保存流地址，请检查地址是否重复或稍后重试。')
      } else if (info && draft) {
        const changes = Object.fromEntries(fields.filter(key => info.tags[key] !== draft[key]).map(key => [key, draft[key]]))
        if (!Object.keys(changes).length) { onClose(); return }
        setInfo(await saveTrackTags(path, info.version, changes))
        setPage('信息/标签')
        try { await onSaved(); onClose() } catch (e) { setError('已写入标签，刷新失败：' + message(e)) }
      }
    } catch (e) { setError(message(e)) } finally { setBusy(false) }
  }
  const field = (key: keyof TrackTags) => {
    const value = info?.tags[key]
    const link = links[key]
    return <Field key={key} label={labels[key]}>{link && value
      ? <button className="ti-link" onClick={() => onNavigate(link, value)}>{value}</button> : value}</Field>
  }
  const location = stream ? <><small>流</small>{path}<br />{target.title}</> : <>
    <button className="ti-link" onClick={() => onNavigate('folders', path.slice(0, split))}>{path.slice(0, split)}</button>{path.slice(split)}
  </>
  const stats = <div className="ti-stats">
    <Field label="播放次数">{count}</Field>
    <Field label="最近播放">{lastPlayed ? new Date(lastPlayed).toLocaleDateString('zh-CN', { month: 'long', day: 'numeric' }) : '–'}</Field>
    <button aria-label="清除播放统计" disabled={!count && !lastPlayed} onClick={() => setPage('清除播放统计')}><X /></button>
  </div>
  return <Dialog open={visible} onOpenChange={open => { if (!busy) setVisible(open) }} onOpenChangeComplete={open => { if (!open) onClose() }}>
    <DialogContent showCloseButton={false} className="track-info" data-still={motion.disabled || undefined} overlayClassName="track-info-shade" aria-describedby={undefined} data-mode={page}>
      <header><DialogTitle>{analyzing && <AudioLines />}{page}</DialogTitle>
        {!stream && page === '信息/标签' && <button aria-label="音频分析" disabled={!info} onClick={showAnalysis}><AudioLines /></button>}
      </header>
      <div className="ti-scroll" key={page}>
        {reset ? (stream ? '清除此电台的播放次数和最近播放记录？' : '清除此曲目的播放次数、最近播放记录和全部逐次播放历史？') : page === '编辑 URL' ?
          <input aria-label="URL" type="url" autoFocus onFocus={e => e.target.select()} value={url} onChange={e => setUrl(e.target.value)} /> :
          editing && draft && info ? <>
            <small>{path}</small><small>{describe(info)}</small>
            <div className="ti-editor">{fields.filter(key => key !== 'disc').map(key =>
              <label key={key} data-field={key}><small>{labels[key]}</small>
                <input value={draft[key]} list={key === 'genre' ? 'track-genres' : undefined}
                  onChange={e => setDraft({ ...draft, [key]: e.target.value })} />
              </label>)}</div>
            <datalist id="track-genres">{['Pop', 'Rock', 'Electronic', 'Jazz', 'Classical', 'Hip-Hop', 'R&B', 'Folk', 'Metal', 'Soundtrack'].map(value => <option key={value}>{value}</option>)}</datalist>
          </> : <>
            <div className="ti-path">{location}</div>
            {analyzing ? analysis && info ? <AnalysisView data={analysis} info={info} format={format} /> : !error && <p role="status">正在分析音频…</p> :
              stream ? <>{stats}<Field label="标题">{target.title}</Field><Field label="流派" /><Field label="艺术家">{target.artist || '…'}</Field><Field label="注释" /></> :
              info ? <>
                <small className="ti-format"><b>{format}</b>{describe(info)}</small>
                {stats}{field('title')}
                <div className="ti-three">{field('track')}{field('disc')}{field('year')}</div>
                {fields.slice(4, 9).map(field)}
                <Field label="专辑封面">{info.cover}</Field>{field('comment')}
              </> : !error && <p role="status">正在读取标签…</p>}
          </>}
      </div>
      {error && <p className="ti-error" role="alert">{error}</p>}
      <footer>
        {analyzing ? <button onClick={() => setVisible(false)}>关闭</button> : reset ? <>
          <button disabled={busy} onClick={() => setPage('信息/标签')}>取消</button>
          <button disabled={busy} onClick={async () => {
            setBusy(true)
            try { await onReset(); setPage('信息/标签') } catch (e) { setError(message(e)) } finally { setBusy(false) }
          }}>清除</button>
        </> : editing ? <>
          <button disabled={busy} onClick={() => setVisible(false)}>取消</button>
          <button disabled={busy || (stream && (!address || address === path))} onClick={() => void save()}>{busy ? '保存中…' : '保存'}</button>
        </> : <>
          <button onClick={() => onNavigate('search', info?.tags.title || target.title)}>搜索</button>
          <button disabled={!stream && !info || busy} onClick={() => { setDraft(info?.tags); setError(''); setPage(stream ? '编辑 URL' : '编辑标签') }}>{stream ? '编辑 URL' : '编辑标签'}</button>
        </>}
      </footer>
    </DialogContent>
  </Dialog>
}
