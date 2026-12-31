import { validAgent } from '../services/networkSettings'
import { APP_DISPLAY_VERSION } from '../services/appUpdater'
import { parseChangelog } from '../services/changelogParser'
import { useState, type ReactNode } from 'react'
import { AppUpdatePanel } from './AppUpdatePanel'
import { BackupPanel } from './BackupPanel'
import type { BackupLibrary } from '../services/poweramp'
import changelogRaw from '../../../../CHANGELOG.md?raw'
import license from '../../../../LICENSE?raw'
import type { Preference } from './settingsPreferences'
import '../styles/player/settings-additional.css'

export function AboutNote({title}:{title:string}) {
  if (title==='MIT License') return <><h4>SPMusic</h4><pre>{license}</pre></>
  if (title==='SPMusic') return <div className="spmusic-brand">SPMusic<small>SPMusic Team · v{APP_DISPLAY_VERSION}</small></div>
  return title
}

const changelogReleases = parseChangelog(changelogRaw)

function renderInlineMarkdown(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).filter(Boolean).map((part, index) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return <strong key={index}>{part.slice(2, -2)}</strong>
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return <code key={index}>{part.slice(1, -1)}</code>
    }
    return part
  })
}

type Props = {backupTracks?:()=>BackupLibrary,item:Preference,value:string,confirm:(v:string)=>void,close:()=>void,visit:(name:string)=>void}
export function AdditionalPanel({backupTracks,item,value,confirm,close}:Props) {
  const [text,setText] = useState(value)
  const options = item.panel==='logs' ? ['应用版本','设备信息','错误日志'] : ['图形均衡器','参数均衡器']
  const [checked,setChecked]=useState(()=>value?value.split('|'):options.slice(0,7))
  switch (item.panel) {
    case 'update': return <AppUpdatePanel close={close} />
    case 'changes':return <>
      <div className="media-scroll settings-changes">
        {changelogReleases.map(release => (
          <article key={release.version} className="settings-changelog-release">
            <header className="settings-changelog-head">
              <strong>SPMusic v{release.version}</strong>
              {release.date && <small>{release.date}</small>}
            </header>
            {release.sections.map(section => (
              <section key={section.heading}>
                <h4>{section.heading}</h4>
                <ul>
                  {section.items.map((entry, idx) => (
                    <li key={idx}>{renderInlineMarkdown(entry)}</li>
                  ))}
                </ul>
              </section>
            ))}
          </article>
        ))}
      </div>
      <footer><button onClick={close}>确定</button></footer>
    </>
    case 'logs':
    case 'presetExport': return <>
      <p>{item.panel==='presetExport'?'导出所选类型的内置和个人预设为 JSON 文件':'预览导出内容，不写入文件或发送数据'}</p>
      <div className="media-scroll settings-backup">{options.map((label)=>
        <button key={label} role="checkbox" aria-checked={checked.includes(label)} onClick={()=>setChecked(checked.includes(label)?checked.filter(x=>x!==label):[...checked,label])}>
          <span>{label}</span>
        </button>)}</div>
      <footer><button onClick={()=>setChecked(checked.length===options.length?[]:options)}>{checked.length===options.length?'取消全选':'选择全部'}</button>
        <button disabled={!checked.length} onClick={()=>confirm(checked.join('|'))}>确定</button></footer>
    </>
    case 'backup':
    case 'restore':return <BackupPanel restore={item.panel==='restore'} close={close} tracks={backupTracks}/>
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
