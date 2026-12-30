import { validAgent } from '../services/networkSettings'
import { useRef, useState } from 'react'
import license from '../../../../LICENSE?raw'
import type { Preference } from './settingsPreferences'
import '../styles/player/settings-additional.css'

// TODO: 正式发布时核对作者署名、版本号，并用实际发布内容替换下方示例更新日志。
export function AboutNote({title}:{title:string}) {
  if (title==='MIT License') return <><h4>SPMusic</h4><pre>{license}</pre></>
  if (title==='SPMusic') return <div className="spmusic-brand">SPMusic<small>SPMusic Team</small></div>
  return title
}
const backupOptions = ['设置','音乐文件夹的选择','均衡器预设','混响效果预设','其它音频处理设置','音频输出选项','主题','专辑封面','播放列表','流','评分与音频统计信息','书签','列表存储选项']

const releaseGroups = [
  ['设置与界面','外观','播放按钮背景','顶部可视化面板透明度','背景渐变色','专辑封面'],
  ['媒体库','媒体库列表选项','播放列表插入位置','随机播放取样','音乐文件夹','扫描器'],
  ['音频与设备','音频输出','系统媒体控制','忽略蓝牙命令','启动与恢复','网络流缓冲区'],
]

type Props = {item:Preference,value:string,confirm:(v:string)=>void,close:()=>void,visit:(name:string)=>void}
export function AdditionalPanel({item,value,confirm,close,visit}:Props) {
  const file=useRef<HTMLInputElement>(null)
  const [text,setText] = useState(value)
  const options = item.panel==='logs' ? ['应用版本','设备信息','错误日志'] : item.panel==='presetExport' ? ['图形均衡器','参数均衡器'] : backupOptions
  const [checked,setChecked]=useState(()=>value?value.split('|'):options.slice(0,7))
  switch (item.panel) {
    case 'changes':return <>
      <div className="media-scroll settings-changes">
        <strong>SPMusic 0.1.0</strong>
        {releaseGroups.map(([heading,...links])=><section key={heading}><h4>{heading}</h4>
          {links.map(name=><button key={name} onClick={()=>visit(name)}>新增 <u>{name}</u> 设置</button>)}
        </section>)}
      </div>
      <footer><button onClick={close}>确定</button></footer>
    </>
    case 'logs':
    case 'presetExport':
    case 'backup': return <>
      <p>{item.panel==='presetExport'?'导出所选类型的内置和个人预设为 JSON 文件':'预览导出内容，不写入文件或发送数据'}</p>
      <div className="media-scroll settings-backup">{options.map((label)=>
        <button key={label} role="checkbox" aria-checked={checked.includes(label)} onClick={()=>setChecked(checked.includes(label)?checked.filter(x=>x!==label):[...checked,label])}>
          <span>{label}</span>
        </button>)}</div>
      <footer><button onClick={()=>setChecked(checked.length===options.length?[]:options)}>{checked.length===options.length?'取消全选':'选择全部'}</button>
        <button disabled={!checked.length} onClick={()=>confirm(checked.join('|'))}>确定</button></footer>
    </>
    case 'restore':return <>
      <p>仅预览文件选择，不会覆盖现有设置<br/><br/>*.spmusic-settings<br/>*.spmusic-backup</p>
      <input hidden ref={file} type="file" accept=".spmusic-settings,.spmusic-backup" onChange={e=>{if(e.target.files?.length) close()}}/>
      <button className="media-action" onClick={()=>file.current?.click()}>选择文件</button>
    </>
    case 'text': {
      const agent = item.title === '串流请求标识'
      const invalid = agent && !validAgent(text)
      const save = () => { if (!invalid) confirm(agent ? text.trim() : text) }
      return <>
      <input autoFocus aria-label={item.title} aria-invalid={invalid} placeholder={agent ? 'SpMusic/0.1' : undefined} value={text} onChange={e=>setText(e.target.value)} onKeyDown={e=>{if(e.key==='Enter' && !e.nativeEvent.isComposing) save()}}/>
      {invalid && <p role="alert">请输入最多 256 个可打印的 ASCII 字符</p>}
      <footer><button onClick={close}>取消</button><button disabled={invalid} onClick={save}>确定</button></footer>
    </>
    }
  }
}
