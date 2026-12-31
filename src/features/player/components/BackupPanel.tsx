import { useRef, useState } from 'react'
import { toast } from 'sonner'
import type { BackupLibrary } from '../services/poweramp'
import { exportBackup, options, previewBackup } from '../services/settingsBackup'

type Props = {restore:boolean, close:()=>void, tracks?:()=>BackupLibrary}
export function BackupPanel({restore,close,tracks=()=>({tracks:[]})}:Props) {
  const file = useRef<HTMLInputElement>(null)
  const [preview,setPreview] = useState<Awaited<ReturnType<typeof previewBackup>>>()
  const groups = preview?.available ?? options()
  const [checked,setChecked] = useState(()=>groups.slice(0,7))
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState('')
  async function run(action:()=>Promise<void>) {
    setBusy(true)
    setError('')
    try { await action() }
    catch (reason) {
      setError(reason && typeof reason === 'object' && 'message' in reason ? String(reason.message) : String(reason))
    } finally { setBusy(false) }
  }
  function submit() {
    void run(async()=>{
      if (preview) {
        await preview.apply(checked)
        window.location.reload()
      } else if (await exportBackup(checked)) {
        toast.success('备份已导出')
        close()
      }
    })
  }
  const all = checked.length === groups.length
  return <>
    {restore && <>
      <input ref={file} hidden type="file" accept=".spmusic-backup,.spmusic-settings,.poweramp-backup,.json" onChange={event=>{
        const selected = event.target.files?.[0]
        event.target.value = ''
        if (selected) void run(async()=>{
          setPreview(undefined)
          const next = await previewBackup(selected,tracks)
          setPreview(next)
          setChecked(next.available)
        })
      }}/>
      <p>{preview ? preview.summary : '选择 SpMusic 备份、Poweramp 备份（含设置、预设、歌单、流、书签、统计与封面）或均衡器 JSON 预设。导入 Poweramp 数据前建议先扫描本机音乐文件夹。'}</p>
      <button disabled={busy} className="media-action" onClick={()=>file.current?.click()}>{preview?'重新选择':'选择文件'}</button>
    </>}
    {!restore && <p>保存为 .spmusic-backup。可包含设置、预设、歌单、统计、封面图片、自定义字体、快捷键、队列与搜索历史；不包含音频文件、自动下载缓存和账号凭据。</p>}
    {error && <p role="alert">{error}</p>}
    {busy && <p role="status">正在处理…</p>}
    {(!restore || preview) && <>
      <div className="media-scroll settings-backup">{groups.map(label=>
        <button disabled={busy} key={label} role="checkbox" aria-checked={checked.includes(label)}
          onClick={()=>setChecked(checked.includes(label)?checked.filter(x=>x!==label):[...checked,label])}>
          <span>{label}</span>
        </button>)}</div>
      <footer><button disabled={busy} onClick={()=>setChecked(all?[]:groups)}>{all?'取消全选':'选择全部'}</button>
        <button disabled={busy || !checked.length} onClick={submit}>{restore?'导入并重新加载':'确定'}</button></footer>
    </>}
  </>
}
