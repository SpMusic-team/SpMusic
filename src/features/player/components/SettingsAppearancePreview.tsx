import { moveSettingsFocus } from './settingsFocus'
import { GlobalShortcutSettings } from '@/features/shortcuts/components/GlobalShortcutSettings'
import { DesktopPreference, type DesktopSettings } from './DesktopPreference'
import { behaviorPages } from './behaviorPages'
import { appCopy } from '../model/playerCopy'
import { AboutNote, AdditionalPanel } from './AdditionalSettingsControls'
import { additionalPages, dependentSetting } from './additionalSettingsPages'
import { useAppearance } from '@/features/appearance/hooks/useAppearance'
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { PressFeedbackButton } from './PressFeedbackButton'
import { Dialog } from '@base-ui/react/dialog'
import { AudioLines, TriangleAlert, Disc, Folder, Guitar, Info, Mic, type LucideIcon } from 'lucide-react'
import { backgroundPages, coverPages, libraryPages } from './mediaSettingsPages'
import { MediaEditor, MediaSummary } from './MediaSettingsControls'
import { visualizationPages } from './visualizationPages'
import { appearancePages, languages, layouts } from './appearancePages'
import { audioPages, deviceRows, devices, driverFor, gain, outputValues } from './audioPages'
import { AudioDetail, AudioInfo, AudioKnob, DeviceIcon } from './AudioSettingsControls'
import type { Preference, PreviewValues, Value } from './settingsPreferences'
import { useSettingsPalette } from './useSettingsPalette'
import '../styles/player/settings-appearance.css'

type Props = {
  desktop: DesktopSettings
  active: boolean
  close: () => void
  theme: string
  page: string
  values: PreviewValues
  update: (next: PreviewValues) => void
  navigate: (page: string) => void
  still: boolean
}

const actionIcons: Record<string, LucideIcon> = { 艺术家: Mic, 专辑: Disc, 文件夹: Folder, 流派: Guitar }
const follow = '跟随日间/夜间模式'
const buttonOptions = ['上一曲', '播放/暂停', '下一曲', '随机播放', '重复播放', '歌词', '收藏', '菜单']
const defaultButtons = buttonOptions.slice(0, 3).join('、')

function Selection({ item, value, change }: { item: Preference, value: Value, change: (value: string) => void }) {
  const layout = item.title === '布局'
  const skin = item.title === '内置皮肤'
  return <div role="radiogroup" aria-label={item.title}>
    {layout ? <div className="appearance-title">布局</div> : <h3>{item.title}</h3>}
    {item.options?.map((option, index) => <button key={option} role="radio" aria-checked={value === option} onClick={() => change(option)}>
      <span className="appearance-option">
        {skin && <img className="shrink-0" src="/icons/spmusic-icon-1024.png" width={66} height={66} alt="" />}
        <span>{option}{skin && <small>内置</small>}</span>
      </span>
      {skin && <small>{index ? '黑色' : '亮色'}皮肤。搭配了可选的静态进度条和曲目、分类切换按钮</small>}
      {layout && <small><span className="appearance-diagram" data-layout={index} />{layouts[index]}</small>}
    </button>)}
  </div>
}

function Slider({ item, value, change }: { item: Preference, value: number, change: (value: number) => void }) {
  const [min,max,step,left,right,unit] = item.range!
  const count = (max - min) / step
  const display = item.title === '网络流缓冲区' ? value.toFixed(1) : item.title === '网络串流超时' && value===max ? '从不' : value
  return <div className="appearance-slider" style={{ '--filled': (value - min) * 100 / (max - min) + '%' } as CSSProperties}>
    {item.title !== '可视化、歌词时延' && item.title !== '随机播放取样' && <output>{item.title === '重新配置延迟' && !value ? '默认延迟' : (item.valuePrefix ?? '') + display + unit}</output>}
    {left && <div><span>{left}</span>{min < 0 && <span>0</span>}{left === '无' && item.title !== '渐变背景' && <span>正常</span>}<span>{right}</span></div>}
    <label data-continuous={count > 20 || undefined}>
      {count <= 20 && Array.from({length: count + 1}, (_, i) => <i key={i} data-filled={min + i * step <= value} />)}
      <input disabled={item.disabled} aria-label={item.title} type="range" aria-valuetext={String(display)+unit} min={min} max={max} step={step} value={value} onChange={e => change(e.target.valueAsNumber)} />
    </label>
  </div>
}

export function Sheet({ item, value, change, dismiss, still, theme, values, navigate }: {
  item: Preference
  values: PreviewValues
  navigate: Props['navigate']
  theme: string
  value: Value, change: (value: string) => void, dismiss: () => void, still: boolean
}) {
  // A reset can change the palette. Freeze it until the sheet finishes closing.
  const title = item.title
  const info = title === '音频信息'
  const [palette] = useState(theme)
  const colors = useSettingsPalette(palette)
  const popup = useRef<HTMLDivElement>(null)
  const destination = useRef('')
  const file = useRef<HTMLInputElement>(null)
  const [open, setOpen] = useState(true)
  const [draft, setDraft] = useState(String(value ?? defaultButtons))
  function confirm(value: string) {
    change(value)
    setOpen(false)
  }
  const choices = item.options ?? (title === '语言' ? languages : null)
  const buttons = title === '自定义播放按钮'
  const selected = draft.split('、').filter(Boolean)
  const message = item.message ?? (title === '恢复默认值' ? '本页的所有设置都将会恢复成默认值'
    : title === '恢复按钮布局' ? '播放器屏幕按钮将恢复为默认布局'
    : '此处仅预览歌词扫描选项，不会修改媒体库。')
  return <Dialog.Root open={open} onOpenChange={setOpen} onOpenChangeComplete={shown => { if (!shown) { dismiss(); if (destination.current) navigate(destination.current) } }}>
    <Dialog.Portal>
      <Dialog.Backdrop data-slot="dialog-overlay" className="appearance-scrim folder-root-menu-overlay" style={colors} data-still={still || undefined} />
      <Dialog.Popup ref={popup} initialFocus={() => popup.current?.querySelector<HTMLElement>(
        'input:not([hidden]):not([type=file]):enabled,[role=radio][aria-checked=true]:enabled'
      ) ?? true} data-slot="dialog-content" className="appearance-sheet" style={colors} data-info={info || undefined} data-theme={palette} data-dialog={title} data-panel={item.panel} data-still={still || undefined} aria-describedby={undefined}
        onKeyDown={event => { moveSettingsFocus(event,event.currentTarget); event.stopPropagation() }} onPointerDown={event => event.stopPropagation()}>
        <Dialog.Title data-slot="dialog-title" className="playlist-selection-delete-title">{info && <Info/>}{item.caption ?? title}</Dialog.Title>
        {item.panel ? <AdditionalPanel item={item} value={String(value)} confirm={confirm} close={()=>setOpen(false)} visit={name=>{destination.current=name;setOpen(false)}}/> : item.editor ? <MediaEditor item={item} value={String(value)} confirm={confirm} close={() => setOpen(false)} /> : info ? <AudioInfo values={values} navigate={name => { destination.current = name; setOpen(false) }} /> : choices ? <div className="appearance-sheet-list" role="radiogroup" aria-label={title}>
          {choices.map(option => <button key={option} role="radio" aria-checked={value === option} onClick={() => confirm(option)}><span dir="auto">{option}</span></button>)}
        </div> : buttons ? <div className="appearance-sheet-list">
          {buttonOptions.map(option => <button key={option} role="checkbox" aria-checked={selected.includes(option)}
            onClick={() => setDraft((selected.includes(option) ? selected.filter(x => x !== option) : [...selected, option]).join('、'))}>{option}</button>)}
        </div> : title === '自定义网址' ? <input aria-label={title} value={draft} onChange={e => setDraft(e.target.value)} /> : <p data-slot="dialog-description" className="playlist-selection-delete-description">{message}</p>}
        {item.editor || item.panel ? null : title === '导入 AutoEq 预设' ? <>
          <input type="file" hidden accept=".zip" ref={file} onChange={() => setOpen(false)} />
          <button className="audio-import" onClick={() => file.current?.click()}>选择文件</button>
        </> : !info && <footer>
          <Dialog.Close>{choices || (title.startsWith('重置') && !item.action) ? '关闭' : '取消'}</Dialog.Close>
          {!choices && <button onClick={() => item.message && item.kind !== 'scan' && !item.action ? setOpen(false) : confirm(draft)}>{item.action ?? (item.kind === 'scan' ? title : '确定')}</button>}
        </footer>}
      </Dialog.Popup>
    </Dialog.Portal>
  </Dialog.Root>
}

// Preview only. Never enumerate folders or change the user's preset ratings.
function PresetScan({ item, theme, values, navigate, still }: Pick<Props,'theme'|'values'|'navigate'|'still'> & {item: Preference}) {
  const [confirming,setConfirming] = useState(false)
  const [busy,setBusy] = useState(false)
  const Button = still ? 'button' : PressFeedbackButton
  useEffect(() => {
    if (!busy) return
    const timer = window.setTimeout(() => setBusy(false), item.message ? 1250 : 550)
    return () => window.clearTimeout(timer)
  }, [busy,item.message])
  return <>
    <Button className="appearance-line" aria-label={item.title} aria-busy={busy} disabled={busy}
      onClick={() => item.message ? setConfirming(true) : setBusy(true)}>
      <span className="appearance-label">
        <span className="appearance-title">{item.title}</span>
        <small aria-live="polite">{busy ? '正在扫描预设…' : item.description}</small>
      </span>
    </Button>
    {confirming && <Sheet theme={theme} item={item} values={values} navigate={navigate} value="" still={still}
      dismiss={() => setConfirming(false)} change={() => setBusy(true)}/>}
  </>
}

export function SettingsPreview({ desktop, active, close, theme, page, values, update, navigate, still }: Props) {
  const { resolvedColorScheme } = useAppearance()
  const skin = String(values['皮肤/内置皮肤'] ?? (resolvedColorScheme === 'dark' ? '暗色' : '亮色'))
  const sheetTheme = theme === '默认' ? skin : theme
  const [scanning,setScanning] = useState(false)
  useEffect(() => {
    if (!scanning) return
    const timer = window.setTimeout(() => setScanning(false), 2200)
    return () => window.clearTimeout(timer)
  }, [scanning])
  const [sheet, setSheet] = useState<Preference>()
  const RowButton = still ? 'button' : PressFeedbackButton
  const rows = devices.includes(page) ? deviceRows(page,outputValues(page,values)) : audioPages[page] ?? appearancePages[page] ?? visualizationPages[page] ?? backgroundPages[page] ?? coverPages[page] ?? libraryPages[page] ?? additionalPages[page] ?? behaviorPages[page]
  const keyOf = (item: Preference) => item.id ?? page + '/' + item.title
  const valueOf = (item: Preference) => {
    if (item.title==='内置皮肤') return skin
    if (item.title==='主菜单中显示设置') return desktop.recentLimit
    if (item.title==='固定播放控制器') return desktop.controllerMode==='fixed'
    if (item.title==='评价类型' && values[keyOf(item)]===undefined) return desktop.ratingMode==='stars'?'5 星级总分评价':'顶/踩'
    return values[keyOf(item)] ?? item.initial ?? (item.title==='自定义播放按钮'?defaultButtons:'')
  }
  function change(item: Preference, value: Value) {
    const {title} = item
    if (title==='清空歌曲选择') {
      void desktop.librarySettings?.onClear().then(cleared=>{
        if (cleared) desktop.record(page,'音乐文件夹')
      })
      return
    }
    const reset = title==='恢复默认值' || title==='恢复按钮布局'
    const editable = (row:Preference) => row.kind!=='dialog' || row.options || (row.editor && row.editor!=='export') ||
      row.panel==='text' || ['语言','自定义网址','自定义播放按钮'].includes(row.title)
    if (editable(item) && value!==valueOf(item)) {
      desktop.record(page,title,title==='主菜单中显示设置'?Number(value):undefined)
    }
    if (reset) {
      for (const row of rows) {
        if (!editable(row) || (title==='恢复按钮布局' && row.title!=='自定义播放按钮')) continue
        if (row.title==='主菜单中显示设置') {
          if (desktop.recentLimit!==row.initial) desktop.record(page,row.title,Number(row.initial))
        } else if (values[keyOf(row)]!==undefined && valueOf(row)!==(row.initial ?? (row.title==='自定义播放按钮'?defaultButtons:''))) {
          desktop.record(page,row.title)
        }
      }
    }
    if (item.title==='固定播放控制器') return desktop.onControllerModeChange(value?'fixed':'movable')
    if (item.title==='评价类型' && (value==='顶/踩' || value==='5 星级总分评价')) {
      desktop.onRatingModeChange(value==='顶/踩'?'thumbs':'stars')
      const next = {...values}
      delete next[keyOf(item)]
      update(next)
      return
    }
    if (item.title === '完整扫描') setScanning(true)
    if (item.action) return
    const next = { ...values }
    if (page === '队列' && value && item.title.startsWith('添加时')) {
      next['队列/' + (item.title === '添加时总是清空' ? '添加时从不清空' : '添加时总是清空')] = false
    }
    if (item.title === '恢复默认值') {
      for (const row of rows) delete next[keyOf(row)]
      if (devices.includes(page) || page === '音频输出') {
        for (const key of Object.keys(next)) {
          if ((page === '音频输出' ? devices : [page]).some(device => key.startsWith(device+'/'))) delete next[key]
        }
      }
    } else if (item.title === '恢复按钮布局') {
      delete next['播放器界面/自定义播放按钮']
    } else if (item.title !== '重新扫描歌词标签') {
      next[keyOf(item)] = value
      if (item.title === follow) {
        next['外观/设置主题'] = value ? follow : '默认'
      }
      if (item.title === '设置主题') next['外观/' + follow] = value === follow
    }
    update(next)
  }

  function render(item: Preference) {
    const { title, description, kind, extra } = item
    const value = valueOf(item)
    if (kind === 'desktop') return <DesktopPreference title={title} desktop={desktop} close={close}/>
    if (kind === 'heading') return <h3>{title}</h3>
    if (kind === 'scan' && page === '媒体库') return <RowButton className="appearance-line" aria-busy={scanning} disabled={scanning} onClick={() => setScanning(true)}>
      <span className="appearance-label"><span className="appearance-title" aria-live="polite">{scanning ? '正在扫描文件夹…' : title}</span><small>{description}</small></span>
      {scanning && <i className="library-spinner"/>}
    </RowButton>
    if (kind === 'scan') return <PresetScan item={item} theme={sheetTheme} values={values} navigate={navigate} still={still}/>
    if (kind === 'warning') return <><TriangleAlert aria-hidden/>{title}</>
    if (kind === 'audio') return <AudioDetail item={item} values={values} navigate={navigate}/>
    if (kind === 'hint') {
      const target = item.target
      if (!target) return <aside>{title}</aside>
      const parts = title.split(target)
      return <aside><button onClick={() => navigate(target)}>
        {parts.length === 2 ? <>{parts[0]}<u>{target}</u>{parts[1]}</> : title}
      </button></aside>
    }
    if (kind === 'note') {
      if (item.target) return <button onClick={() => navigate(item.target!)}>{title}</button>
      if (title.startsWith('点击此处来列出')) return <button onClick={() => navigate(page === '外观' ? '列表' : '皮肤')}>{title}</button>
      if (title.startsWith('使用播放器界面')) return <>使用<button onClick={() => navigate('播放器界面')}>播放器界面</button>和<button onClick={() => navigate('歌词')}>歌词</button>选项来隐藏或显示菜单、歌词和星级</>
      return <AboutNote title={title}/>
    }
    if (kind === 'radio') return <Selection item={item} value={value} change={v => change(item, v)} />
    const forced = title === '显示曲目和分类切换按钮' && String(values['皮肤/进度条样式']).startsWith('简化版')
    const disabled = item.disabled || (title==='自定义播放按钮' && !!values['播放器界面/锁定按钮布局']) || dependentSetting(page,title,values) || (page === gain && title === '来源' && (!values[gain+'/播放增益'] || values[gain+'/播放增益'] === '不应用'))
      || (page === '图形均衡器频段' && (kind === 'range' ? !values[page+'/自定义频段'] : kind === 'choice' && !!values[page+'/自定义频段']))
      || (title === '顶部可视化面板透明度' && values['可视化/显示顶部可视化面板'] === false)
      || forced
    const library = title==='音乐文件夹' ? desktop.librarySettings : undefined
    const folders = appCopy.settings.librarySelection
    const label = <span className="appearance-label">
      <span className="appearance-title">{kind === 'toggle' ? item.caption ?? title : title}</span>
      {(item.experimental || title === '根据音量暂停/恢复') && <small className="audio-experiment">实验</small>}
      {item.device && <small><strong>{driverFor(title,values)} 输出</strong></small>}
      {item.panel==='text' && value!=='' && <small>{value}</small>}
      {item.editor && <MediaSummary item={item} value={String(value)} />}
      {kind === 'dialog' && item.options && title !== '标签编码' && <small>{value}</small>}
      {description && <small>{title === '主屏幕显示可视化' ? <>开启可视化可使用主屏幕的 <AudioLines aria-hidden className="inline-block size-[1em]" /> 按钮</> : description}</small>}
      {title === '标签编码' && <small>{value}</small>}
      {library && <small role="status">{library.status==='loading'?folders.loading:folders.count(library.selectedFolderCount)}</small>}
      {item.supplemental && <small className="audio-supplemental">{item.supplemental}</small>}
      {(title === '语言' || title === '自定义网址') && <small>{value}</small>}
    </span>
    return <>
      {kind === 'toggle' ? <RowButton className="appearance-line" role="switch" aria-checked={forced || !!value} disabled={disabled}
        onClick={() => change(item, !value)}>{label}<i /></RowButton>
        : kind === 'link' || kind === 'dialog' ? <RowButton className="appearance-line" aria-label={title} disabled={disabled || (title==='音乐文件夹' && !desktop.onSelectFolders)}
          onClick={() => title==='音乐文件夹' ? desktop.onSelectFolders?.() : kind === 'link' ? navigate(item.target ?? title) : setSheet(item)}>{item.device && <DeviceIcon name={title}/>}{label}</RowButton>
          : kind === 'knob' ? <div className="appearance-line">{label}<AudioKnob item={item} value={Number(value)} change={v => change(item,v)}/></div> : label}
      {library && <div className="desktop-selection">
        {Object.entries(library.errors).map(([path,error])=><small key={path} role="alert">{path && path+'：'}{error}</small>)}
        <button disabled={library.status==='loading'||library.status==='clearing'||(!library.selectedFolderCount&&!Object.keys(library.errors).length)}
          onClick={()=>setSheet({title:folders.clear,kind:'dialog',message:folders.description,action:'清空'})}>
          {library.status==='clearing'?folders.clearing:folders.clear}
        </button>
      </div>}
      {kind === 'choice' && <div role="group" aria-label={title} aria-disabled={disabled}>
        {item.options?.map(option => {
          const Icon = title.startsWith('第二行') && actionIcons[option]
          const multiple = title === '允许的采样率'
          const selected = String(value).split('|')
          const checked = multiple ? selected.includes(option) : value === option
          return <RowButton key={option} disabled={disabled} aria-pressed={checked} onClick={() => {
            if (!multiple) change(item,option)
            else if (!checked || selected.length > 1) change(item,(checked ? selected.filter(v => v !== option) : [...selected,option]).join('|'))
          }}>
            {Icon && <Icon size="1.3em" />}<span>{option}</span>
          </RowButton>
        })}
      </div>}
      {kind === 'range' && <Slider item={{...item, disabled}} value={Number(value)} change={v => change(item, v)} />}
      {extra && <div className="appearance-extra">
        {title.startsWith('融合') && <span className="appearance-diagram" data-layout="blend" />}
        <span>{extra.split('背景选项').map((part, index) => <span key={index}>{index > 0 && <button onClick={() => navigate('背景')}>背景选项</button>}{part}</span>)}</span>
      </div>}
    </>
  }

  return <div className="settings-appearance" data-audio={!!audioPages[page] || undefined} data-media={!!(libraryPages[page] || backgroundPages[page] || coverPages[page] || additionalPages[page] || behaviorPages[page]) || undefined} data-page={page}>
    {page==='全局快捷键' ? <GlobalShortcutSettings active={active} onSaved={title=>desktop.record(page,title)}/> : rows.map((item,index) => <div className={'appearance-' + item.kind} key={item.kind === 'note' ? index : item.title} data-setting={item.title}>{render(item)}</div>)}
    {sheet && <Sheet theme={sheetTheme} item={sheet} values={values} navigate={navigate} value={valueOf(sheet)} still={still}
      dismiss={() => setSheet(undefined)} change={value => change(sheet, value)} />}
  </div>
}
