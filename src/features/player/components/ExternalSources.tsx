import { useState } from 'react'
import { changeSource, stopSourceScan, useSourceSnapshot } from '../services/externalLibrary'
import type { SourceAction } from '../services/audioCommands'

export function ExternalSources() {
  const {sources,folders,errors,changes,busy,failure,job,progress,stopping} = useSourceSnapshot()
  const [confirm,setConfirm] = useState<string>()
  const [web,setWeb] = useState(false)
  async function run(input:SourceAction) {
    try {
      await changeSource(input)
      setConfirm(undefined)
      if (input.action === 'webdav') setWeb(false)
    } catch { /* The snapshot carries the error without including credentials. */ }
  }
  return <section className="external-sources" aria-label="外部音乐来源">
    <p>添加后可以在所有歌曲和文件夹中浏览。来源为只读，播放时缓存单曲，单曲上限 512 MiB，总上限 2 GiB。</p>
    <h3>数据线连接的手机</h3>
    <p>在 Windows 上解锁手机，选择 USB 文件传输（MTP），然后从“此电脑”中选择手机的音乐目录。</p>
    <button disabled={busy} onClick={() => void run({action:'phone'})}>选择手机文件夹</button>
    <h3>WebDAV</h3>
    <p>使用 HTTPS 目录地址。Windows 会将密码保存在系统凭据管理器中。其他平台仅在本次运行中保留密码。</p>
    {!web ? <button disabled={busy} onClick={()=>setWeb(true)}>添加 WebDAV 文件夹</button> :
      <form onSubmit={event=>{
        event.preventDefault()
        const data = new FormData(event.currentTarget)
        const read = (name:string) => String(data.get(name) ?? '')
        const input = {action:'webdav' as const,url:read('url').trim(),user:read('user').trim(),password:read('password')}
        event.currentTarget.querySelector<HTMLInputElement>('input[type=password]')!.value=''
        void run(input)
      }}>
        <label>目录地址<input type="url" name="url" required pattern="https://.+" placeholder="https://nas.example.com/dav/Music/"/></label>
        <label>账号<input name="user" autoComplete="off" placeholder="匿名访问可留空"/></label>
        <label>密码或应用专用密码<input type="password" name="password" autoComplete="off"/></label>
        <button disabled={busy} type="submit">连接并添加</button>
        <button type="button" onClick={()=>setWeb(false)}>取消</button>
      </form>}
    {busy && <div>
      <p role="status">{stopping?'正在停止，等待当前读取结束…'
        :progress?.[1]==='verify'?`正在核验内容 · ${progress[2]} / ${progress[3]} 首`
        :progress?.[1]==='directory'?`正在读取第 ${progress[2]} 个目录 · 已发现 ${progress[3]} 首`
        :progress?.[1]==='commit'?`正在更新索引 · ${progress[2]} 首`:'正在连接或读取目录…'}</p>
      {job && <><progress aria-label="扫描进度" value={progress?.[1]==='verify'?progress[2]:undefined} max={progress?.[3]||1}/>
        <button disabled={stopping||progress?.[1]==='commit'} onClick={()=>void stopSourceScan()}>停止扫描</button></>}
    </div>}
    {failure && <p role="alert">{failure}</p>}
    <h3>已添加的来源</h3>
    <p>开启内容识别会完整读取该来源的音频，可能消耗大量流量。请在移动或改名前开启。后续扫描会读取新增、变化或缺少可靠版本的文件。跨来源合并还需启用永久歌曲 ID。</p>
    {!sources.length && <p>尚未添加外部文件夹。</p>}
    {sources.map(source=>{
      const online=folders.some(f=>f.sourcePath===source.path)
      const error=errors[source.path]
      const delta=changes[source.id]
      const revision={id:source.id,revision:source.revision}
      return <article key={source.id}>
        <strong>{source.label}</strong>
        <p>{online?'已连接':error?'离线':'等待扫描'} · {source.count} 首 · {source.id.slice(0,6)}</p>
        {online && delta && <p>上次扫描 · 新增 {delta.added} · 更新 {delta.updated} · 移出索引 {delta.removed} · 未变 {delta.unchanged}</p>}
        {online && !!delta?.moved && <p>已识别移动或改名 {delta.moved} 首，保留原歌曲记录。</p>}
        <label><input type="checkbox" disabled={busy} checked={!!source.recognition}
          onChange={e=>void run({action:'recognition',...revision,enabled:e.target.checked})}/> 内容识别与跨来源查重</label>
        {error && <p role="alert">{error}</p>}
        {confirm === source.id ? <>
          <p>移除后保留歌曲文件、评分、播放记录和歌单关系。重新添加相同目录可恢复关联。</p>
          <button disabled={busy} onClick={()=>void run({action:'remove',...revision})}>确认移除</button>
          <button onClick={()=>setConfirm(undefined)}>取消</button>
        </> : <>
          <button disabled={busy} onClick={()=>void run({action:'scan',...revision})}>{online?'重新扫描':'重新连接'}</button>
          <button disabled={busy} onClick={()=>setConfirm(source.id)}>移除来源</button>
        </>}
      </article>
    })}
  </section>
}
