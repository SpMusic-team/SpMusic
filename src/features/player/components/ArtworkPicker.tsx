import { useArtPreferences, useDisplayedArt } from '../hooks/useDisplayedArt'
import type { TrackSummary } from '../model/playerTypes'
import { useAppearanceMotion } from '@/features/appearance/hooks/useAppearance'
import { useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { AudioLines, LoaderCircle, RotateCcw, Settings, Search } from 'lucide-react'
import { toast } from 'sonner'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { ArtPaths, ArtPickerContext, useHighResolution, setHighResolution, choices, Choices, OpenArtwork, useChoice, type ArtRequest, type ArtTarget, type Choice } from '../hooks/artChoices'
import { audioCoverArtUrl, folderPictures, probeAudioPlaylistCover, searchPictures } from '../services/audioCommands'
import '../styles/player/artwork-picker.css'

export function ChosenArt({ artKey, track, artistName, children }: { artKey?: string; track?: TrackSummary; artistName?: string; children: ReactNode }) {
  const url = useDisplayedArt(artKey ?? '', track, artistName)
  return url === undefined ? children : url ? <img className="chosen-art" src={url} alt="" /> : <AudioLines className="chosen-empty" />
}

export function ArtworkProvider({ paths, children }: { paths: Map<string, string>; children: ReactNode }) {
  const prefs = useArtPreferences()
  useEffect(() => {
    const root = document.documentElement
    root.dataset.artAspect = String(prefs['专辑封面/纵横比'] ?? '保持纵横比')
    root.dataset.defaultArt = String(prefs['专辑封面/强制默认图像'] === true)
    return () => { delete root.dataset.artAspect; delete root.dataset.defaultArt }
  }, [prefs])
  const [target, setTarget] = useState<ArtTarget>()
  const [urls, setUrls] = useState(new Map<string, string | null>())
  const publish = useCallback((saved: Choice[]) => {
    const map = new Map<string, string | null>()
    for (const item of saved) map.set(item.key, item.image ? URL.createObjectURL(item.image) : null)
    for (const item of saved) for (const path of item.members ?? []) {
      if (!map.has('song:' + path)) map.set('song:' + path, map.get(item.key)!)
    }
    setUrls(map)
  }, [])
  useEffect(() => {
    let live = true
    void choices().then(data => { if (live) publish(data) }, () => { if (live) toast.error('无法读取自定义封面') })
    return () => { live = false }
  }, [publish])
  useEffect(() => () => {
    for (const url of new Set(urls.values())) if (url) URL.revokeObjectURL(url)
  }, [urls])
  const values = useMemo(() => {
    const map = new Map(urls)
    if (urls.size) for (const [id, path] of paths) {
      const choice = urls.get('song:' + path)
      if (choice !== undefined) map.set('id:' + id, choice)
    }
    return map
  }, [paths, urls])
  const open = useCallback((request: ArtRequest) => {
    if ('key' in request) { setTarget(request); return }
    const path = request.path ?? paths.get(request.id)
    if (!path) { toast.error('找不到歌曲来源'); return }
    setTarget({ key: 'song:' + path, title: request.title, path,
      query: /^https?:/i.test(path) ? undefined : (request.artist + ' ' + request.title).trim() })
  }, [paths])
  return <ArtPaths.Provider value={paths}><OpenArtwork.Provider value={open}><Choices.Provider value={values}>
    <ArtPickerContext.Provider value={target ? {
      target, close: () => setTarget(undefined),
      save: async image => publish(await choices(image === undefined ? target.key : { key: target.key, members: target.members, image })),
    } : null}>{children}</ArtPickerContext.Provider>
  </Choices.Provider></OpenArtwork.Provider></ArtPaths.Provider>
}

async function resize(source: Blob, high: boolean) {
  if (source.size > 32 * 1024 * 1024) throw Error('图片不能超过 32 MB')
  const bitmap = await createImageBitmap(source)
  try {
    const scale = Math.min(1, (high ? 2400 : 1000) / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const ctx = canvas.getContext('2d')!
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(), source.type === 'image/png' ? 'image/png' : 'image/jpeg', .95))
  } finally { bitmap.close() }
}

function Candidate({ url, label, choose }: { url: string; label: string; choose: () => void }) {
  const [size, setSize] = useState('')
  return <button onClick={choose} disabled={!size} hidden={size === 'error'} aria-label={label || size}>
    <img src={url} alt="" onError={() => setSize('error')} onLoad={({ currentTarget: img }) => setSize(img.naturalWidth + '×' + img.naturalHeight)} />
    {size && <small>{size}</small>}{label && <small>{label}</small>}
  </button>
}

type SettingsLink = { settingsOpen: boolean; onSettings: () => void }

export function ArtworkPicker(link: SettingsLink) {
  const picker = useContext(ArtPickerContext)
  return picker && <Picker key={picker.target.key} {...picker} {...link} />
}

function Picker({ target, close, save, settingsOpen, onSettings }: SettingsLink & { target: ArtTarget; close: () => void; save: (image?: Blob | null) => Promise<void> }) {
  const motion = useAppearanceMotion()
  const current = useChoice(target.key)
  const high = useHighResolution()
  const [searchOpen, setSearchOpen] = useState(false)
  const [embedded, setEmbedded] = useState<string>()
  const [folder, setFolder] = useState<string[]>([])
  const [online, setOnline] = useState<string[]>([])
  const [query, setQuery] = useState(target.query ?? '')
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(false)
  const [reading, setReading] = useState(() => !!target.path && !/^https?:/i.test(target.path))
  const [error, setError] = useState('')
  const [open, setOpen] = useState(true)
  useEffect(() => {
    if (!target.path || /^https?:/i.test(target.path)) return
    let live = true
    const embeddedRead = probeAudioPlaylistCover(target.path).then(info => { if (live) setEmbedded(audioCoverArtUrl(info.coverArt)) })
      .catch(() => { if (live) setError('无法读取内嵌封面') })
    const folderRead = folderPictures(target.path).then(items => { if (live) setFolder(items) })
      .catch(() => { if (live) setError('无法读取文件夹图片') })
    void Promise.all([embeddedRead, folderRead]).then(() => { if (live) setReading(false) })
    return () => { live = false }
  }, [target])
  async function select(value?: string | File | null) {
    if (busy) return
    setBusy(true)
    try {
      const image = typeof value === 'string' ? await (await fetch(value)).blob() : value
      await save(image ? await resize(image, high) : image)
      setOpen(false)
    } catch { setError('无法保存，请选择有效的 PNG、JPEG 或 WebP 图片（最大 32 MB）') }
    finally { setBusy(false) }
  }
  async function search() {
    setLoading(true)
    setError('')
    try {
      const results = await searchPictures(query.trim(), high)
      setOnline(results)
      if (!results.length) setError('没有找到匹配的专辑封面')
      else setSearchOpen(false)
    } catch { setError('在线搜图失败，请检查网络') }
    finally { setLoading(false) }
  }
  return <Dialog open={open && !settingsOpen} onOpenChange={next => { if (!busy && !settingsOpen) { if (searchOpen) setSearchOpen(false); else setOpen(next) } }}
    onOpenChangeComplete={next => { if (!next && !open) close() }}>
    <DialogContent className="art-picker" data-still={motion.disabled || undefined} overlayClassName="track-info-shade" showCloseButton={false} aria-describedby={undefined}>
      <DialogTitle className="sr-only">选择专辑封面 · {target.title}</DialogTitle>
      <header><label><input type="checkbox" checked={high} onChange={e => setHighResolution(e.target.checked)} /> 高分辨率</label>
        {(loading || reading || busy) && <LoaderCircle className="art-spinner" aria-label="正在加载" />}
        {target.query && <button aria-label="搜索专辑封面" aria-expanded={searchOpen} disabled={busy} onClick={() => setSearchOpen(!searchOpen)}><Search /></button>}
        <button aria-label="封面设置" disabled={busy} onClick={onSettings}><Settings /></button></header>
      {searchOpen ? <section><h3>搜索专辑封面</h3><p>标准尺寸最长边 1000 像素，高分辨率最长边 2400 像素。仅在本机保存，不改变原文件。</p>
        {target.query && <form onSubmit={e => { e.preventDefault(); void search() }}>
          <label>通过 iTunes 搜索专辑封面<input value={query} maxLength={150} onChange={e => setQuery(e.target.value)} /></label>
          <button disabled={!query.trim() || loading}><Search />{loading ? '搜索中…' : '在线搜索'}</button></form>}
      </section> : <>
        {target.key.startsWith('playlist:') && <p>你可以为此播放列表指定一张图片。</p>}
        <div className="art-options" inert={busy}>
          <button onClick={() => void select(null)}><AudioLines /><small>无专辑封面</small></button>
          {current && <Candidate url={current} label="当前图像" choose={() => void select(current)} />}
          {embedded && <Candidate url={embedded} label="内嵌的专辑封面" choose={() => void select(embedded)} />}
          {folder.map((url, i) => <Candidate key={i} url={url} label="文件夹" choose={() => void select(url)} />)}
          {online.map(url => <Candidate key={url} url={url} label="" choose={() => void select(url)} />)}
        </div></>}
      {error && <p role="alert">{error}</p>}
      <footer>{current !== undefined && <button disabled={busy} onClick={() => void select()}><RotateCcw size={16} />恢复默认</button>}
        <label>从电脑中选择<input disabled={busy} type="file" accept="image/jpeg,image/png,image/webp" onChange={e => {
          const file = e.target.files?.[0]
          if (file) void select(file)
          e.target.value = ''
        }} /></label></footer>
    </DialogContent>
  </Dialog>
}
