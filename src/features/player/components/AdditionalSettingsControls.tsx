import { useEffect, useState, type ReactNode } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { toast } from 'sonner'
import { useLocale } from '@/features/i18n/useI18n'
import { mediaCommands } from '../model/mediaCommandHistory'
import { getRuntimeDiagnosticErrors } from '../model/runtimeDiagnostics'
import { validAgent } from '../services/networkSettings'
import { APP_DISPLAY_VERSION } from '../services/appUpdater'
import { parseChangelog } from '../services/changelogParser'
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

function DiagnosticsLogsPanel({
  options,
  checked,
  setChecked,
  close,
}: {
  options: readonly string[]
  checked: string[]
  setChecked: (next: string[]) => void
  close: () => void
}) {
  const locale = useLocale()
  const [report, setReport] = useState('')
  const [loading, setLoading] = useState(false)
  const [exporting, setExporting] = useState(false)

  useEffect(() => {
    let cancelled = false
    async function build() {
      if (!checked.length) {
        setReport('')
        return
      }
      setLoading(true)
      const sections: string[] = []
      if (checked.includes('应用版本')) {
        let runtimeLine = `Version: SPMusic v${APP_DISPLAY_VERSION}`
        if (isTauri()) {
          try {
            const info = await invoke<{ currentVersion: string; platform: string; installKind: string }>('app_update_runtime_info')
            runtimeLine = `Version: SPMusic v${info.currentVersion} (${info.platform}, ${info.installKind})`
          } catch { /* Fall back to frontend constant. */ }
        }
        sections.push([
          '[应用版本]',
          runtimeLine,
          `Locale: ${locale}`,
          `Generated: ${new Date().toISOString()}`,
        ].join('\n'))
      }
      if (checked.includes('设备信息')) {
        const lines = [
          '[设备信息]',
          `Runtime: ${isTauri() ? 'Tauri Desktop' : 'Web Browser'}`,
          `UserAgent: ${typeof navigator !== 'undefined' ? navigator.userAgent : 'unknown'}`,
          `Viewport: ${typeof window !== 'undefined' ? `${window.innerWidth}x${window.innerHeight} @${window.devicePixelRatio || 1}x` : 'unknown'}`,
        ]
        if (isTauri()) {
          try {
            const audioInfo = await invoke<{ output?: string; driver?: string; sampleRate?: number; devices?: string[] }>('audio_output_info')
            if (audioInfo.output) lines.push(`AudioOutput: ${audioInfo.output}`)
            if (audioInfo.driver) lines.push(`AudioDriver: ${audioInfo.driver}`)
            if (audioInfo.sampleRate) lines.push(`SampleRate: ${audioInfo.sampleRate} Hz`)
          } catch { /* Optional audio output probe. */ }
        }
        sections.push(lines.join('\n'))
      }
      if (checked.includes('错误日志')) {
        const runtimeErrors = getRuntimeDiagnosticErrors()
        const commands = mediaCommands().slice(0, 10)
        const lines = ['[错误日志]']
        if (runtimeErrors.length) {
          for (const entry of runtimeErrors) {
            lines.push(`${entry.time} [${entry.source}] ${entry.message}`)
          }
        } else {
          lines.push('No uncaught frontend errors recorded in this session.')
        }
        if (commands.length) {
          lines.push('', '[Recent Media Commands]')
          for (const cmd of commands) {
            lines.push(`${cmd.time} ${cmd.action} -> ${cmd.result}`)
          }
        }
        sections.push(lines.join('\n'))
      }
      if (!cancelled) {
        setReport(sections.join('\n\n'))
        setLoading(false)
      }
    }
    void build()
    return () => { cancelled = true }
  }, [checked, locale])

  async function handleCopy() {
    if (!report) return
    try {
      await navigator.clipboard.writeText(report)
      toast.success('已复制诊断信息')
    } catch {
      toast.error('无法写入剪贴板')
    }
  }

  async function handleExport() {
    if (!report || exporting) return
    setExporting(true)
    const fileName = `spmusic-diagnostics-${new Date().toISOString().slice(0, 10)}.txt`
    try {
      if (isTauri()) {
        const saved = await invoke<boolean>('save_settings_backup', { content: report, fileName })
        if (saved) toast.success('已导出诊断日志')
      } else {
        const blob = new Blob([report], { type: 'text/plain;charset=utf-8' })
        const url = URL.createObjectURL(blob)
        const link = document.createElement('a')
        link.href = url
        link.download = fileName
        link.click()
        URL.revokeObjectURL(url)
        toast.success('已导出诊断日志')
      }
    } catch (error) {
      toast.error(`导出诊断日志失败：${String(error)}`)
    } finally {
      setExporting(false)
    }
  }

  return (
    <>
      <div className="media-scroll settings-backup">
        {options.map(label => (
          <button
            key={label}
            type="button"
            role="checkbox"
            aria-checked={checked.includes(label)}
            onClick={() =>
              setChecked(checked.includes(label) ? checked.filter(x => x !== label) : [...checked, label])
            }
          >
            <span>{label}</span>
          </button>
        ))}
        <pre className="settings-diagnostics-preview" data-i18n-ignore="">
          {loading ? '正在收集诊断信息…' : report || '请至少勾选一项要导出的内容'}
        </pre>
      </div>
      <footer>
        <button type="button" onClick={close}>关闭</button>
        <button type="button" disabled={!report || loading} onClick={() => void handleCopy()}>复制</button>
        <button type="button" disabled={!report || loading || exporting} onClick={() => void handleExport()}>
          {exporting ? '导出中…' : '导出文件'}
        </button>
      </footer>
    </>
  )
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
      return <DiagnosticsLogsPanel options={options} checked={checked} setChecked={setChecked} close={close} />
    case 'presetExport': return <>
      <p>导出所选类型的内置和个人预设为 JSON 文件</p>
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
