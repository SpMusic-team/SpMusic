import { clearPresetRatings, refreshPresets, usePresetCatalog } from './visualizationOptions'
import { ScrobbleAccount } from './ScrobbleAccount'
import { ExternalSources } from './ExternalSources'
import { DuplicateLibrary } from './DuplicateLibrary'
import { ListeningHistory } from './ListeningHistory'
import { captureLibraryStorage, type RehearsalReport } from '../model/libraryRehearsal'
import { changeIdentity, selectLibraryBackup } from '../services/libraryIdentity'
import { identityCount } from '../model/songIdentity'
import { onlineEvents } from '../hooks/useOnlinePlayback'
import { clearAutomaticArt } from '../hooks/useDisplayedArt'
import { moveSettingsFocus } from './settingsFocus'
import { AiControlSettings } from './AiControlSettings'
import { GlobalShortcutSettings } from '@/features/shortcuts/components/GlobalShortcutSettings'
import { toast } from 'sonner'
import { invoke } from '@tauri-apps/api/core'
import { DesktopPreference, type DesktopSettings } from './DesktopPreference'
import { behaviorPages } from './behaviorPages'
import { generalPages } from './generalPages'
import { appCopy } from '../model/playerCopy'
import { AboutNote, AdditionalPanel } from './AdditionalSettingsControls'
import { summarizeIcons, summarizeTypography } from '@/features/appearance/model/appearanceCss'
import { additionalPages, dependentSetting } from './additionalSettingsPages'
import { useAppearance } from '@/features/appearance/hooks/useAppearance'
import { findBuiltinAppearance } from '@/features/appearance/model/builtinAppearances'
import { cloneAppearance } from '@/features/appearance/model/appearanceThemeCodec'
import { defaultAppearance } from '@/features/appearance/model/defaultAppearance'
import type {
  AppearanceColors,
  AppearanceComponents,
  AppearancePlayer,
  AppearancePreset,
  AppearanceThemeMetadata,
  AppearanceTypography,
} from '@/features/appearance/model/appearanceTypes'
import {
  animationChoiceFromMotion,
  applyAnimationChoice,
  applyCornerStyle,
  blurPercentFromSlider,
  blurSliderFromPercent,
  controllerBackgroundFromMaterial,
  controllerMaterialFromBackground,
  cornerStyleFromAppearance,
  defaultPlayerSettingsPreferences,
  lyricsScaleFromSize,
  lyricsSizeFromScale,
  type PlayerSettingsPreferences,
  type SettingsFontChoice,
  type VolumeStepChoice,
} from '../model/playerSettingsPreferences'
import { useRef, useState, useSyncExternalStore, type CSSProperties } from 'react'
import { mediaCommands, subscribeMediaCommands } from '../model/mediaCommandHistory'
import { PressFeedbackButton } from './PressFeedbackButton'
import { Dialog } from '@base-ui/react/dialog'
import { AudioLines, TriangleAlert, Info } from 'lucide-react'
import { savedModeKey } from '../model/backgroundPreferences'
import { backgroundPages, coverPages, libraryPages } from './mediaSettingsPages'
import { MediaEditor, MediaSummary } from './MediaSettingsControls'
import { visualizationPages } from './visualizationPages'
import { buttonOptions, defaultButtons } from '../model/desktopAppearance'
import { appearancePages } from './appearancePages'
import { audioPages, deviceRows, devices, driverFor, gain, outputValues } from './audioPages'
import { parsePresets, presetAction } from '../model/audioPresets'
import { useOutputInfo } from '../services/audioPreferences'
import { AutoEqSuggestion, FormatProbe, AudioDetail, AudioInfo, AudioKnob, DeviceIcon } from './AudioSettingsControls'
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

const iconStrokeLabels: Record<AppearancePreset['icons']['strokeWeight'], string> = { thin: '纤细', regular: '默认', bold: '加粗' }
const libraryIconStyleLabels: Record<AppearancePreset['icons']['libraryStyle'], string> = { colorful: '原版多彩', tinted: '柔和单色', monochrome: '中性纯色', minimal: '极简无底' }
const fontFamilyLabels: Record<AppearanceTypography['fontFamily'], string> = { geist: 'Geist', system: '系统字体', serif: '衬线字体', monospace: '等宽字体' }
const uiWeightLabels: Record<AppearanceTypography['uiWeight'], string> = { 400: '常规', 500: '中等', 600: '半粗' }
const lyricsWeightLabels: Record<AppearanceTypography['lyricsWeight'], string> = { 400: '常规', 500: '中等', 600: '半粗', 700: '粗体' }
const uiWeightValues: Record<string, AppearanceTypography['uiWeight']> = { 常规: 400, 中等: 500, 半粗: 600 }
const lyricsWeightValues: Record<string, AppearanceTypography['lyricsWeight']> = { 常规: 400, 中等: 500, 半粗: 600, 粗体: 700 }
const windowControlLabels: Record<AppearanceComponents['windowControls'], string> = { standard: '标准', compact: '紧凑', 'traffic-lights': '交通灯' }
const bgEffectLabels: Record<AppearancePlayer['backgroundEffect'], string> = { 'cover-ambient': '封面氛围', 'theme-gradient': '主题渐变', solid: '纯色', off: '关闭' }
const primaryStyleLabels: Record<AppearancePlayer['controls']['primaryButton']['style'], string> = { filled: '填充', soft: '柔和', outline: '描边' }
const auxStyleLabels: Record<AppearancePlayer['controls']['auxiliaryButtons']['style'], string> = { tiered: '分级', minimal: '极简', soft: '柔和', outline: '描边' }
const lyricEmphasisLabels: Record<AppearancePlayer['activeLyricEmphasis'], string> = { bold: '加粗', scale: '放大', accent: '强调色', combined: '组合' }
const tierLabels: Record<AppearanceThemeMetadata['tier'], string> = { standard: '标准模式', advanced: '自定义 CSS', experimental: '实验模式' }

function keyForLabel<T extends string>(map: Record<T, string>, label: string, fallback: T): T {
  const entry = (Object.entries(map) as Array<[T, string]>).find(([, value]) => value === label)
  return entry ? entry[0] : fallback
}

function Selection({ item, value, change }: { item: Preference, value: Value, change: (value: string) => void }) {
  return <div role="radiogroup" aria-label={item.title}>
    <h3>{item.title}</h3>
    {item.options?.map(option => <button key={option} role="radio" aria-checked={value === option} onClick={() => change(option)}>
      <span className="appearance-option">
        <span>{option}</span>
      </span>
    </button>)}
  </div>
}

function Slider({ item, value, change }: { item: Preference, value: number, change: (value: number) => void }) {
  const [min,max,step,left,right,unit] = item.range!
  const count = (max - min) / step
  const display = item.title === '网络串流超时' && value === 0 ? '不限'
    : (item.title === '网络流缓冲区' ? value.toFixed(2) : String(value)) + unit
  return <div className="appearance-slider" style={{ '--filled': (value - min) * 100 / (max - min) + '%' } as CSSProperties}>
    {item.title !== '随机播放取样' && <output>{item.title === '重新配置延迟' && !value ? '默认延迟' : (item.valuePrefix ?? '') + display}</output>}
    {left && <div><span>{left}</span>{min < 0 && <span>0</span>}{left === '无' && item.title !== '渐变背景' && <span>正常</span>}<span>{right}</span></div>}
    <label data-continuous={count > 20 || undefined}>
      {count <= 20 && Array.from({length: count + 1}, (_, i) => <i key={i} data-filled={min + i * step <= value} />)}
      <input disabled={item.disabled} aria-label={item.title} type="range" aria-valuetext={display} min={min} max={max} step={step} value={value} onChange={e => change(e.target.valueAsNumber)} />
    </label>
  </div>
}

export function Sheet({ backupTracks, item, value, change, dismiss, still, theme, values, navigate }: {
  backupTracks?: NonNullable<DesktopSettings['librarySettings']>['backupTracks']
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
    if (title==='自定义网址') {
      value = value.trim()
      try {
        const url = new URL(value)
        if (url.protocol !== 'https:' || url.username || url.password || !/^https:\/\/[^/?%\\]+[/?].*%TITLE%/.test(value) || value.includes('\\')) throw Error()
      } catch {
        toast.error('请输入不含登录信息的 HTTPS 网址，并在路径或查询中包含 %TITLE%')
        return
      }
    }
    change(value)
    setOpen(false)
  }
  const choices = item.options
  const buttons = title === '自定义播放按钮'
  const selected = draft.split('、').filter(Boolean)
  const message = item.message ?? (title === '恢复默认值' ? '本页的所有设置都将会恢复成默认值'
    : title === '恢复按钮布局' ? '播放器屏幕按钮将恢复为默认布局'
    : item.description ?? '确定要执行此操作吗？')
  return <Dialog.Root open={open} onOpenChange={setOpen} onOpenChangeComplete={shown => { if (!shown) { dismiss(); if (destination.current) navigate(destination.current) } }}>
    <Dialog.Portal>
      <Dialog.Backdrop data-slot="dialog-overlay" className="appearance-scrim folder-root-menu-overlay" style={colors} data-still={still || undefined} />
      <Dialog.Popup ref={popup} initialFocus={() => popup.current?.querySelector<HTMLElement>(
        'input:not([hidden]):not([type=file]):enabled,[role=radio][aria-checked=true]:enabled'
      ) ?? true} data-slot="dialog-content" className="appearance-sheet" style={colors} data-info={info || undefined} data-theme={palette} data-dialog={title} data-panel={item.panel} data-still={still || undefined} aria-describedby={undefined}
        onKeyDown={event => { moveSettingsFocus(event,event.currentTarget); event.stopPropagation() }} onPointerDown={event => event.stopPropagation()}>
        <Dialog.Title data-slot="dialog-title" className="playlist-selection-delete-title">{info && <Info/>}{item.caption ?? title}</Dialog.Title>
        {item.panel ? <AdditionalPanel backupTracks={backupTracks} item={item} value={String(value)} confirm={confirm} close={()=>setOpen(false)} visit={name=>{destination.current=name;setOpen(false)}}/> : item.editor ? <MediaEditor item={item} value={String(value)} confirm={confirm} close={() => setOpen(false)} /> : info ? <AudioInfo values={values} navigate={name => { destination.current = name; setOpen(false) }} /> : choices ? <div className="appearance-sheet-list" role="radiogroup" aria-label={title}>
          {choices.map(option => <button key={option} role="radio" aria-checked={value === option} onClick={() => confirm(option)}><span dir="auto">{option}</span></button>)}
        </div> : buttons ? <div className="appearance-sheet-list">
          {buttonOptions.map(option => <button key={option} role="checkbox" aria-checked={selected.includes(option)}
            onClick={() => setDraft((selected.includes(option) ? selected.filter(x => x !== option) : [...selected, option]).join('、'))}>{option}</button>)}
        </div> : title === '自定义网址' ? <input aria-label={title} value={draft} onChange={e => setDraft(e.target.value)} /> : <p data-slot="dialog-description" className="playlist-selection-delete-description">{message}</p>}
        {item.editor || item.panel ? null : title === '导入 AutoEq 预设' ? <>
          <input type="file" hidden accept=".txt,.json" ref={file} onChange={async event => {
            const input = event.target
            const selected = input.files?.[0]
            if (!selected) return
            try {
              if (selected.size > 4*1024*1024) throw Error('预设文件超过 4 MB')
              const entries = parsePresets(await selected.text(),selected.name)
              presetAction('import',entries)
              toast.success('已导入 '+entries.length+' 个预设')
              setOpen(false)
            } catch (error) { input.value=''; toast.error(String(error)) }
          }} />
          <button className="audio-import" onClick={() => file.current?.click()}>选择文件</button>
        </> : !info && <footer>
          <Dialog.Close>{choices || (title.startsWith('重置') && !item.action) ? '关闭' : '取消'}</Dialog.Close>
          {!choices && <button onClick={() => item.message && item.kind !== 'scan' && !item.action ? setOpen(false) : confirm(draft)}>{item.action ?? (item.kind === 'scan' ? title : '确定')}</button>}
        </footer>}
      </Dialog.Popup>
    </Dialog.Portal>
  </Dialog.Root>
}

function PresetScan({ item, theme, values, navigate, still }: Pick<Props,'theme'|'values'|'navigate'|'still'> & {item: Preference}) {
  const [confirming,setConfirming] = useState(false)
  const [busy,setBusy] = useState(false)
  const [status,setStatus] = useState('')
  const Button = still ? 'button' : PressFeedbackButton
  const run = async () => {
    setBusy(true)
    try { setStatus(await refreshPresets(item.message ? 'full' : 'scan')) }
    finally { setBusy(false) }
  }
  return <>
    <Button className="appearance-line" aria-label={item.title} aria-busy={busy} disabled={busy}
      onClick={() => item.message ? setConfirming(true) : void run()}>
      <span className="appearance-label">
        <span className="appearance-title">{item.title}</span>
        <small aria-live="polite">{busy ? '正在扫描预设…' : status || item.description}</small>
      </span>
    </Button>
    {confirming && <Sheet theme={theme} item={item} values={values} navigate={navigate} value="" still={still}
      dismiss={() => setConfirming(false)} change={() => void run()}/>}
  </>
}

export function SettingsPreview({ desktop, active, close, theme, page, values, update, navigate, still }: Props) {
  const {
    appearance,
    activeThemeId,
    colorSchemePreference,
    resolvedColorScheme,
    setColorSchemePreference,
    saveAndApplyAppearance,
    deleteAppearance,
    resetDefault,
  } = useAppearance()
  const sheetTheme = theme
  const editedColorScheme = values['主题颜色/编辑颜色模式'] === '浅色颜色'
    ? 'light'
    : values['主题颜色/编辑颜色模式'] === '深色颜色'
      ? 'dark'
      : resolvedColorScheme
  const [scanNotice,setScanNotice] = useState('')
  const [identityTotal, setIdentityTotal] = useState(identityCount)
  const counts = desktop.librarySettings?.counts
  const scanning = Boolean(desktop.librarySettings?.scanning)
  function scan(full:boolean) {
    const library = desktop.librarySettings
    if (!library?.scan || scanning) { toast.info('媒体库正在处理其他操作'); return }
    if (!full && !library.selectedFolderCount) { setScanNotice('请先选择音乐文件夹'); return }
    setScanNotice('')
    void library.scan(full).catch(() => toast.error('扫描失败，请检查音乐文件夹'))
  }
  const [sheet, setSheet] = useState<Preference>()
  const RowButton = still ? 'button' : PressFeedbackButton
  const catalog = usePresetCatalog(page === '可视化')
  const info = useOutputInfo(devices.includes(page) || page==='音频输出检测日志')
  const commands = useSyncExternalStore(subscribeMediaCommands, mediaCommands)
  const rows = page==='最近处理的命令' && commands.length
    ? commands.map(({id,time,action,result}):Preference=>({kind:'hint',id:String(id),title:time+' · '+action+' · '+result}))
    : page==='音频输出检测日志' && info?.history.length
    ? info.history.map((line,i):Preference=>({kind:'hint',title:(i+1)+' · '+line}))
    : devices.includes(page) ? deviceRows(page,outputValues(page,values),info?.devices,info?.asioDrivers) : audioPages[page] ?? appearancePages[page] ?? visualizationPages[page] ?? backgroundPages[page] ?? coverPages[page] ?? libraryPages[page] ?? additionalPages[page] ?? generalPages[page] ?? behaviorPages[page]
  const keyOf = (item: Preference) => item.id ?? page + '/' + item.title
  const prefs = desktop.preferences
  function updateAppearance(mutate: (draft: AppearancePreset) => void) {
    const draft = cloneAppearance(appearance)
    mutate(draft)
    saveAndApplyAppearance(draft)
  }
  function updatePrefs(patch: Partial<PlayerSettingsPreferences>) {
    desktop.onPreferencesChange({ ...prefs, ...patch })
  }
  const valueOf = (item: Preference): Value => {
    if (item.id?.startsWith('theme-color/')) {
      const colorKey = item.id.slice('theme-color/'.length) as keyof AppearanceColors
      return appearance.colorSchemes[editedColorScheme][colorKey]
    }
    switch (item.title) {
      case '主题模式': return colorSchemePreference === 'dark' ? '暗色' : colorSchemePreference === 'light' ? '亮色' : '跟随系统'
      case '设置页字重': return prefs.settingsFont
      case '动画': return animationChoiceFromMotion(appearance.motion)
      case '界面缩放': return Math.round(appearance.typography.fontScale * 100)
      case '全屏时隐藏标题栏': return prefs.hideTitleBarFullscreen
      case '主菜单中显示设置': return desktop.recentLimit
      case '线条粗细': return iconStrokeLabels[appearance.icons.strokeWeight]
      case '图标缩放': return Math.round(appearance.icons.scale * 100)
      case '媒体库分类图标': return libraryIconStyleLabels[appearance.icons.libraryStyle]
      case '基础字族预设': return fontFamilyLabels[appearance.typography.fontFamily]
      case '界面字重': return uiWeightLabels[appearance.typography.uiWeight]
      case '歌词字重': return lyricsWeightLabels[appearance.typography.lyricsWeight]
      case '时间与时长等宽数字': return appearance.typography.tabularNums
      case '窗口按钮': return windowControlLabels[appearance.components.windowControls]
      case '圆角风格': return cornerStyleFromAppearance(appearance)
      case '播放控制器背景': return controllerBackgroundFromMaterial(appearance.player.controls.material)
      case '主题名称': return appearance.name
      case '主题作者': return appearance.metadata.author
      case '主题说明': return appearance.metadata.description
      case '播放器背景效果': return bgEffectLabels[appearance.player.backgroundEffect]
      case '封面圆角': return appearance.player.coverRadius
      case '封面阴影': return appearance.player.coverShadow
      case '背景遮罩强度': return appearance.player.backgroundMaskOpacity
      case '暗角强度': return appearance.player.backgroundVignette
      case '控制器圆角': return appearance.player.controls.radius
      case '控制器阴影': return appearance.player.controls.shadow
      case '播放按钮样式': return primaryStyleLabels[appearance.player.controls.primaryButton.style]
      case '播放按钮尺寸': return appearance.player.controls.primaryButton.sizeScale
      case '辅助按钮样式': return auxStyleLabels[appearance.player.controls.auxiliaryButtons.style]
      case '进度轨道厚度': return appearance.player.controls.progress.trackThickness
      case '进度滑块尺寸': return appearance.player.controls.progress.thumbSize
      case '显示进度时间': return appearance.player.controls.visibility.timeLabels
      case '显示音量百分比': return appearance.player.controls.visibility.volumePercent
      case '当前歌词强调方式': return lyricEmphasisLabels[appearance.player.activeLyricEmphasis]
      case '歌词行间距':
        return appearance.player.lyricsTightThresholdSeconds <= 0
          ? appearance.player.lyricsNormalSpacing
          : appearance.player.lyricsTightSpacing
      case '主题权限等级': return tierLabels[appearance.metadata.tier]
      case '我了解风险并启用自定义样式': return appearance.metadata.riskAcknowledged
      case '紧凑间距': return appearance.player.controls.density === 'compact'
      case '<< 按钮重放当前音轨': return prefs.replayCurrentOnPrevious
      case '歌词大小': return lyricsSizeFromScale(appearance.player.lyricsFontScale)
      case '歌词时间偏移': return prefs.lyricsOffsetMs
      case '背景虚化': return blurSliderFromPercent(appearance.player.backgroundBlur)
      case '背景亮度': return appearance.player.backgroundBrightness
      case '背景饱和度': return appearance.player.backgroundSaturation
      case '主屏幕显示可视化': return prefs.showVisualizationOnHome
      case '音量调节步长': return prefs.volumeStep
      case '固定播放控制器': return desktop.controllerMode === 'fixed'
      case '添加时清空队列':
        return values['队列/添加时总是清空']
          ? '总是清空'
          : values['队列/添加时从不清空']
            ? '从不清空'
            : '播完后自动清空'
      default: break
    }
    if (item.title==='评价类型' && values[keyOf(item)]===undefined) return desktop.ratingMode==='stars'?'5 星级总分评价':'顶/踩'
    return values[keyOf(item)] ?? item.initial ?? (item.title==='自定义播放按钮'?defaultButtons:'')
  }
  const defaultValueOf = (row: Preference): Value => {
    if (row.title === '背景虚化') return blurSliderFromPercent(defaultAppearance.player.backgroundBlur)
    if (row.title === '背景亮度') return defaultAppearance.player.backgroundBrightness
    if (row.title === '背景饱和度') return defaultAppearance.player.backgroundSaturation
    if (row.title === '自定义播放按钮') return defaultButtons
    return row.initial ?? ''
  }
  function change(item: Preference, value: Value) {
    const {title} = item
    if (title === '从备份补回缺失数据') {
      if (scanning) { toast.info('请等待媒体库扫描完成'); return }
      void selectLibraryBackup().catch(error => toast.error('无法恢复备份', { description: String(error) }))
      return
    }
    if (title === '启用永久歌曲 ID' || title === '恢复歌曲身份库' || title === '回滚到路径识别') {
      if (scanning) { toast.info('请等待媒体库扫描完成'); return }
      const action = title === '启用永久歌曲 ID' ? 'activate' : title === '恢复歌曲身份库' ? 'recover' : 'rollback'
      const id = toast.loading(action === 'activate' ? '正在备份并核对媒体库…' : '正在更新歌曲身份设置…')
      void changeIdentity(action).then(result => {
        if (!result) { toast.dismiss(id); return }
        setIdentityTotal(identityCount())
        const backup = result.backup
        const notify = backup && (backup.unresolvedRatings || backup.unavailableRoots) ? toast.warning : toast.success
        notify(action === 'rollback' ? '已回滚到路径识别' : `已启用永久歌曲 ID，共 ${result.count} 条本地路径`, {
          id, duration: 12000, description: backup
            ? `备份目录 ${backup.folder}。待确认评分 ${backup.unresolvedRatings} 条，未能扫描 ${backup.unavailableRoots} 个目录。`
            : '当前评分、歌单和播放记录已保留。',
        })
      }).catch(error => toast.error('歌曲身份操作失败', { id, description: String(error), duration: 12000 }))
      return
    }
    if (page==='专辑封面' && (title==='重设负状态' || title==='清除缓存')) {
      const missesOnly = title==='重设负状态'
      void Promise.all([invoke('online_clear_artwork',{missesOnly}), clearAutomaticArt(missesOnly ? 'misses' : 'images')]).then(() => {
        if (!missesOnly) onlineEvents.dispatchEvent(new Event('clear'))
        toast.success(missesOnly ? '已清除未找到图片的记录' : '已清除自动下载的图片缓存')
      }, error => toast.error(String(error)))
      return
    }
    if (title==='清空歌曲选择') {
      void desktop.librarySettings?.onClear().then(cleared=>{
        if (cleared) desktop.record(page,'音乐文件夹')
      })
      return
    }
    const reset = title==='恢复默认值' || title==='恢复按钮布局'
    const editable = (row:Preference) => row.kind!=='dialog' || row.options || (row.editor && row.editor!=='export') ||
      row.panel==='text' || ['自定义网址','自定义播放按钮'].includes(row.title)
    if (editable(item) && value!==valueOf(item)) {
      desktop.record(page,title,title==='主菜单中显示设置'?Number(value):undefined)
    }
    if (reset) {
      for (const row of rows) {
        if (!editable(row) || (title==='恢复按钮布局' && row.title!=='自定义播放按钮')) continue
        if (row.title==='主菜单中显示设置') {
          if (desktop.recentLimit!==row.initial) {
            if (desktop.setRecentLimit) desktop.setRecentLimit(Number(row.initial))
            else desktop.record(page,row.title,Number(row.initial))
          }
        } else if (valueOf(row)!==defaultValueOf(row)) {
          desktop.record(page,row.title)
        }
      }
    }
    if (item.title==='固定播放控制器') return desktop.onControllerModeChange(value?'fixed':'movable')
    if (item.title==='评价类型') {
      if (value==='顶/踩' || value==='5 星级总分评价') {
        desktop.onRatingModeChange(value==='顶/踩'?'thumbs':'stars')
        const next = {...values}
        delete next[keyOf(item)]
        update(next)
        return
      }
      if (value==='5 星（仅菜单和列表）') {
        desktop.onRatingModeChange('stars')
      }
    }
    if (item.id?.startsWith('theme-color/')) {
      const colorKey = item.id.slice('theme-color/'.length) as keyof AppearanceColors
      updateAppearance(draft => { draft.colorSchemes[editedColorScheme][colorKey] = String(value) })
      return
    }
    if (item.title === '删除当前主题') {
      const name = appearance.name
      if (deleteAppearance(activeThemeId)) {
        desktop.record('主题管理', '删除当前主题')
        toast.success(`已删除主题“${name}”`)
      }
      return
    }
    if (item.title === '恢复默认主题') {
      resetDefault()
      desktop.record('主题管理', '恢复默认主题')
      toast.success('已恢复内置默认主题')
      return
    }
    switch (item.title) {
      case '主题模式':
        setColorSchemePreference(value === '暗色' ? 'dark' : value === '亮色' ? 'light' : 'system')
        return
      case '设置页字重':
        updatePrefs({ settingsFont: value as SettingsFontChoice })
        return
      case '动画':
        updateAppearance(draft => { draft.motion = applyAnimationChoice(draft.motion, String(value)) })
        return
      case '界面缩放':
        updateAppearance(draft => { draft.typography.fontScale = Math.min(1.5, Math.max(0.75, Number(value) / 100)) })
        return
      case '全屏时隐藏标题栏':
        updatePrefs({ hideTitleBarFullscreen: Boolean(value) })
        return
      case '线条粗细':
        updateAppearance(draft => { draft.icons.strokeWeight = keyForLabel(iconStrokeLabels, String(value), 'regular') })
        return
      case '图标缩放':
        updateAppearance(draft => { draft.icons.scale = Math.min(1.2, Math.max(0.85, Number(value) / 100)) })
        return
      case '媒体库分类图标':
        updateAppearance(draft => { draft.icons.libraryStyle = keyForLabel(libraryIconStyleLabels, String(value), 'colorful') })
        return
      case '基础字族预设':
        updateAppearance(draft => { draft.typography.fontFamily = keyForLabel(fontFamilyLabels, String(value), 'geist') })
        return
      case '界面字重':
        updateAppearance(draft => { draft.typography.uiWeight = uiWeightValues[String(value)] ?? 400 })
        return
      case '歌词字重':
        updateAppearance(draft => { draft.typography.lyricsWeight = lyricsWeightValues[String(value)] ?? 400 })
        return
      case '时间与时长等宽数字':
        updateAppearance(draft => { draft.typography.tabularNums = Boolean(value) })
        return
      case '窗口按钮':
        updateAppearance(draft => { draft.components.windowControls = keyForLabel(windowControlLabels, String(value), 'standard') })
        return
      case '圆角风格':
        updateAppearance(draft => { applyCornerStyle(draft, String(value)) })
        return
      case '播放控制器背景':
        updateAppearance(draft => { draft.player.controls.material = controllerMaterialFromBackground(String(value)) })
        return
      case '主题名称': {
        const trimmed = String(value).trim().slice(0, 80)
        if (trimmed) updateAppearance(draft => { draft.name = trimmed })
        return
      }
      case '主题作者':
        updateAppearance(draft => { draft.metadata.author = String(value).trim().slice(0, 80) })
        return
      case '主题说明':
        updateAppearance(draft => { draft.metadata.description = String(value).trim().slice(0, 500) })
        return
      case '播放器背景效果': {
        const effect = keyForLabel<AppearancePlayer['backgroundEffect']>(bgEffectLabels, String(value), 'cover-ambient')
        if (effect !== 'off') update({ ...values, [savedModeKey]: effect })
        updateAppearance(draft => { draft.player.backgroundEffect = effect })
        return
      }
      case '封面圆角':
        updateAppearance(draft => { draft.player.coverRadius = Math.min(100, Math.max(0, Number(value))) })
        return
      case '封面阴影':
        updateAppearance(draft => { draft.player.coverShadow = Math.min(100, Math.max(0, Number(value))) })
        return
      case '背景遮罩强度':
        updateAppearance(draft => { draft.player.backgroundMaskOpacity = Math.min(100, Math.max(0, Number(value))) })
        return
      case '暗角强度':
        updateAppearance(draft => { draft.player.backgroundVignette = Math.min(100, Math.max(0, Number(value))) })
        return
      case '控制器圆角':
        updateAppearance(draft => { draft.player.controls.radius = Math.min(100, Math.max(0, Number(value))) })
        return
      case '控制器阴影':
        updateAppearance(draft => { draft.player.controls.shadow = Math.min(100, Math.max(0, Number(value))) })
        return
      case '播放按钮样式':
        updateAppearance(draft => { draft.player.controls.primaryButton.style = keyForLabel(primaryStyleLabels, String(value), 'filled') })
        return
      case '播放按钮尺寸':
        updateAppearance(draft => { draft.player.controls.primaryButton.sizeScale = Math.min(130, Math.max(75, Number(value))) })
        return
      case '辅助按钮样式':
        updateAppearance(draft => { draft.player.controls.auxiliaryButtons.style = keyForLabel(auxStyleLabels, String(value), 'tiered') })
        return
      case '进度轨道厚度':
        if (values['皮肤/进度条样式'] === '细线' || values['皮肤/进度条样式'] === '加粗') {
          const cleared = { ...values }
          delete cleared['皮肤/进度条样式']
          update(cleared)
        }
        updateAppearance(draft => { draft.player.controls.progress.trackThickness = Math.min(12, Math.max(2, Number(value))) })
        return
      case '进度滑块尺寸':
        updateAppearance(draft => { draft.player.controls.progress.thumbSize = Math.min(36, Math.max(12, Number(value))) })
        return
      case '显示进度时间':
        updateAppearance(draft => { draft.player.controls.visibility.timeLabels = Boolean(value) })
        return
      case '显示音量百分比':
        updateAppearance(draft => { draft.player.controls.visibility.volumePercent = Boolean(value) })
        return
      case '当前歌词强调方式':
        updateAppearance(draft => { draft.player.activeLyricEmphasis = keyForLabel(lyricEmphasisLabels, String(value), 'combined') })
        return
      case '歌词行间距':
        updateAppearance(draft => {
          const next = Math.min(120, Math.max(0, Number(value)))
          const normalGapDelta = Math.max(
            0,
            defaultAppearance.player.lyricsNormalSpacing - defaultAppearance.player.lyricsTightSpacing,
          )
          draft.player.lyricsTightThresholdSeconds = defaultAppearance.player.lyricsTightThresholdSeconds
          draft.player.lyricsTightSpacing = next
          draft.player.lyricsNormalSpacing = Math.min(125, next + normalGapDelta)
        })
        return
      case '主题权限等级': {
        const nextTier = keyForLabel(tierLabels, String(value), 'standard')
        updateAppearance(draft => {
          draft.metadata.tier = nextTier
          if (nextTier === 'standard') draft.metadata.riskAcknowledged = false
        })
        return
      }
      case '我了解风险并启用自定义样式':
        updateAppearance(draft => { draft.metadata.riskAcknowledged = Boolean(value) })
        return
      case '紧凑间距':
        updateAppearance(draft => { draft.player.controls.density = value ? 'compact' : 'standard' })
        return
      case '<< 按钮重放当前音轨':
        updatePrefs({ replayCurrentOnPrevious: Boolean(value) })
        return
      case '歌词大小':
        updateAppearance(draft => { draft.player.lyricsFontScale = lyricsScaleFromSize(String(value)) })
        return
      case '歌词时间偏移':
        updatePrefs({ lyricsOffsetMs: Number(value) })
        return
      case '背景虚化':
        updateAppearance(draft => { draft.player.backgroundBlur = blurPercentFromSlider(Number(value)) })
        return
      case '背景亮度':
        updateAppearance(draft => { draft.player.backgroundBrightness = Math.min(200, Math.max(0, Number(value))) })
        return
      case '背景饱和度':
        updateAppearance(draft => { draft.player.backgroundSaturation = Math.min(200, Math.max(0, Number(value))) })
        return
      case '主屏幕显示可视化':
        updatePrefs({ showVisualizationOnHome: Boolean(value) })
        return
      case '音量调节步长':
        updatePrefs({ volumeStep: value as VolumeStepChoice })
        return
      default: break
    }
    if (page === '可视化' && !value && (title === '柱状频谱/内建预设' || title === '内建预设值')) {
      clearPresetRatings(title === '内建预设值')
    }
    if (item.title === '完整扫描') return scan(true)
    if (item.title === '备份并演练歌曲迁移') {
      if (scanning) { toast.info('请等待媒体库扫描完成'); return }
      const id = toast.loading('正在准备媒体库备份…')
      void Promise.resolve().then(async () => {
        const storage = captureLibraryStorage(window.localStorage)
        const report = await invoke<RehearsalReport | null>('library_identity_rehearse', { storage })
        if (!report) { toast.dismiss(id); return }
        if (Object.entries(storage).some(([key, value]) => window.localStorage.getItem(key) !== value)) {
          toast.warning('备份期间本地记录发生了变化', {
            id, duration: 12000,
            description: report.folder + ' 保留了开始时的本地记录。请暂停播放和编辑后重新备份。',
          })
          return
        }
        const notify = report.unresolvedRatings || report.unavailableRoots ? toast.warning : toast.success
        notify('已保存副本 ' + report.folder, {
          id, duration: 12000,
          description: `评分匹配 ${report.matchedRatings} 条，待确认 ${report.unresolvedRatings} 条，未能扫描 ${report.unavailableRoots} 个目录。累计播放 ${report.playCount} 次，历史记录 ${report.historyRounds} 条。详情见 report.json。`,
        })
      }).catch(error => toast.error('备份演练失败', { id, description: String(error), duration: 12000 }))
      return
    }
    if (title === '重置统计数据') return desktop.librarySettings?.resetStatistics?.()
    if (item.editor === 'export') {
      void invoke<number | null>('library_export_playlists', { lists: desktop.librarySettings?.exportLists?.(value === 'include') ?? [] }).then(count => {
        if (count !== null) toast.success(count ? '已导出 ' + count + ' 个播放列表' : '没有可导出的播放列表')
      }).catch(error => toast.error('导出失败：' + String(error)))
      return
    }
    if (item.panel==='presetExport') return presetAction('export',String(value))
    if (item.action==='重置建议') { localStorage.removeItem('spmusic.autoeq.dismissed'); toast.success('已重置建议'); return }
    if (item.action==='恢复预设') return presetAction(title)
    const next = { ...values }
    if (devices.includes(page)) {
      const driver = driverFor(page,values)
      const confirmation = page+'/'+driver+'/DoP 确认设备'
      if (item.action==='确认设备' || item.action==='撤销确认') {
        if (item.action==='确认设备') next[confirmation] = values[page+(driver==='ASIO'?'/ASIO 驱动':'/绑定设备')]
        else delete next[confirmation]
        return update(next)
      }
      if (title==='恢复默认值' || title==='绑定设备' || title==='ASIO 驱动') {
        for (const key of Object.keys(next)) {
          if (key.startsWith(page+'/') && (title==='恢复默认值' || key.endsWith('/DoP 确认设备'))) delete next[key]
        }
      }
      if (title==='DSD 输出') delete next[confirmation]
    }
    if (item.action) return
    if (page === '队列' && item.title === '添加时清空队列') {
      next['队列/添加时总是清空'] = value === '总是清空'
      next['队列/添加时从不清空'] = value === '从不清空'
      return update(next)
    }
    if (item.title === '恢复默认值') {
      for (const row of rows) delete next[keyOf(row)]
      if (page === '队列') {
        delete next['队列/添加时总是清空']
        delete next['队列/添加时从不清空']
      }
      if (page === '列表') desktop.onControllerModeChange('movable')
      if (page === '外观') {
        const base = findBuiltinAppearance(appearance.id) ?? defaultAppearance
        setColorSchemePreference('system')
        updatePrefs({
          hideTitleBarFullscreen: defaultPlayerSettingsPreferences.hideTitleBarFullscreen,
        })
        updateAppearance(draft => {
          draft.components = { ...base.components }
          draft.radii = { ...base.radii }
          draft.motion.level = defaultAppearance.motion.level
          draft.motion.durationScale = defaultAppearance.motion.durationScale
        })
      } else if (page === '字体与排版') {
        const base = findBuiltinAppearance(appearance.id) ?? defaultAppearance
        updatePrefs({
          settingsFont: defaultPlayerSettingsPreferences.settingsFont,
        })
        updateAppearance(draft => {
          draft.typography = { ...base.typography }
        })
      } else if (page === '图标与风格') {
        const base = findBuiltinAppearance(appearance.id) ?? defaultAppearance
        updateAppearance(draft => {
          draft.icons = { ...base.icons, customSlots: {} }
        })
      } else if (page === '主题颜色') {
        const base = findBuiltinAppearance(appearance.id) ?? defaultAppearance
        updateAppearance(draft => {
          draft.colorSchemes[editedColorScheme] = { ...base.colorSchemes[editedColorScheme] }
        })
      } else if (page === '播放器界面') {
        delete next['皮肤/进度条样式']
        const base = findBuiltinAppearance(appearance.id) ?? defaultAppearance
        desktop.onRatingModeChange('thumbs')
        updateAppearance(draft => {
          draft.player.coverRadius = base.player.coverRadius
          draft.player.coverShadow = base.player.coverShadow
          draft.player.controls = cloneAppearance(base).player.controls
        })
      } else if (page === '歌词') {
        const base = findBuiltinAppearance(appearance.id) ?? defaultAppearance
        updateAppearance(draft => {
          draft.player.lyricsFontScale = defaultAppearance.player.lyricsFontScale
          draft.player.activeLyricEmphasis = base.player.activeLyricEmphasis
          draft.player.lyricsTightThresholdSeconds = base.player.lyricsTightThresholdSeconds
          draft.player.lyricsTightSpacing = base.player.lyricsTightSpacing
          draft.player.lyricsNormalSpacing = base.player.lyricsNormalSpacing
        })
        updatePrefs({ lyricsOffsetMs: defaultPlayerSettingsPreferences.lyricsOffsetMs })
      } else if (page === '背景') {
        delete next[savedModeKey]
        updateAppearance(draft => {
          draft.player.backgroundEffect = defaultAppearance.player.backgroundEffect
          draft.player.backgroundBlur = defaultAppearance.player.backgroundBlur
          draft.player.backgroundBrightness = defaultAppearance.player.backgroundBrightness
          draft.player.backgroundSaturation = defaultAppearance.player.backgroundSaturation
          draft.player.backgroundMaskOpacity = defaultAppearance.player.backgroundMaskOpacity
          draft.player.backgroundVignette = defaultAppearance.player.backgroundVignette
        })
      } else if (page === '可视化') {
        if (catalog.folder) void refreshPresets('clear')
        updatePrefs({ showVisualizationOnHome: defaultPlayerSettingsPreferences.showVisualizationOnHome })
      } else if (page === '音量与重置') {
        updatePrefs({ volumeStep: defaultPlayerSettingsPreferences.volumeStep })
      } else if (page === '行为') {
        updatePrefs({ replayCurrentOnPrevious: defaultPlayerSettingsPreferences.replayCurrentOnPrevious })
      }
      if (devices.includes(page) || page === '音频输出') {
        for (const key of Object.keys(next)) {
          if ((page === '音频输出' ? devices : [page]).some(device => key.startsWith(device+'/'))) delete next[key]
        }
      }
    } else if (item.title === '恢复按钮布局') {
      delete next['播放器界面/自定义播放按钮']
    } else {
      next[keyOf(item)] = value
    }
    update(next)
  }

  function render(item: Preference) {
    const { title, description, kind, extra } = item
    const value = valueOf(item)
    if (kind === 'desktop') return <DesktopPreference title={title} desktop={desktop} close={close} theme={sheetTheme} still={still} onRequestDeleteTheme={() => setSheet({
      title: '删除当前主题',
      kind: 'dialog',
      caption: `删除“${appearance.name}”？`,
      message: '该自定义主题将从本地主题库永久移除，内置主题不受影响。',
      action: '删除',
    })}/>
    if (page === '手机与 WebDAV' && title === '外部音乐来源') return <ExternalSources />
    if (kind === 'heading') return <h3>{title}</h3>
    if (title === '年度听歌报告' && page === '媒体库') return <ListeningHistory />
    if (kind === 'scan' && page === '媒体库') return <RowButton className="appearance-line" aria-busy={scanning} disabled={scanning} onClick={() => scan(false)}>
      <span className="appearance-label">
        <span className="appearance-title" aria-live="polite">{scanning ? '正在扫描文件夹…' : title}</span>
        <small role="status">文件夹：{counts?.folders ?? 0}，播放列表：{counts?.playlists ?? 0}，歌曲：{counts?.songs ?? 0}</small>
        {scanNotice && !desktop.librarySettings?.selectedFolderCount && <small role="alert">{scanNotice}</small>}
      </span>
      {scanning && <i className="library-spinner"/>}
    </RowButton>
    if (title === '预设文件夹') return <>
      <RowButton className="appearance-line" aria-label={title} onClick={() => void refreshPresets('folder')}>
        <span className="appearance-label"><span className="appearance-title">{title}</span>
          <small style={{overflowWrap:'anywhere'}}>{catalog.folder ? catalog.folder + ' · ' + catalog.items.length + ' 个预设' : description}</small>
        </span>
      </RowButton>
      {catalog.folder && <RowButton className="appearance-line" onClick={() => void refreshPresets('clear')}>移除文件夹（保留原文件）</RowButton>}
    </>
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
      return <AboutNote title={title}/>
    }
    if (kind === 'radio') return <Selection item={item} value={value} change={v => change(item, v)} />
    const disabled = item.disabled || dependentSetting(page,title,values) || (page === gain && title === '来源' && (!values[gain+'/播放增益'] || values[gain+'/播放增益'] === '不应用'))
      || (page === '图形均衡器频段' && (kind === 'range' ? !values[page+'/自定义频段'] : kind === 'choice' && !!values[page+'/自定义频段']))
      || (title === '顶部可视化面板透明度' && values['可视化/显示顶部可视化面板'] === false)
      || (title === '我了解风险并启用自定义样式' && appearance.metadata.tier === 'standard')
      || (page === '背景' && appearance.player.backgroundEffect === 'off' && ['渐变背景', '背景渐变色', '背景虚化', '背景细节设定', '背景亮度', '背景饱和度', '背景遮罩强度', '暗角强度'].includes(title))
    const library = title==='音乐文件夹' ? desktop.librarySettings : undefined
    const folders = appCopy.settings.librarySelection
    const label = <span className="appearance-label">
      <span className="appearance-title">{kind === 'toggle' ? item.caption ?? title : title}</span>
      {title === '启用永久歌曲 ID' && <small role="status">{identityTotal === undefined ? '当前使用路径识别' : `已启用 · ${identityTotal} 条本地路径`}</small>}
      {(item.experimental || title === '根据音量暂停/恢复') && <small className="audio-experiment">实验</small>}
      {item.device && <small><strong>{driverFor(title,values)} 输出</strong></small>}
      {item.panel==='text' && value!=='' && <small style={{overflowWrap:'anywhere'}}>{value}</small>}
      {page==='外观' && title==='字体与排版' && <small>{summarizeTypography(appearance.typography)}</small>}
      {page==='外观' && title==='图标与风格' && <small>{summarizeIcons(appearance.icons)}</small>}
      {page==='网络与串流' && kind==='link' && <small>{title==='封面自动下载'
        ? values['专辑封面/封面自动下载'] ?? '仅非计量网络'
        : values['歌词/未找到歌词时'] ?? '不处理'}</small>}
      {item.editor && <MediaSummary item={item} value={String(value)} />}
      {kind === 'dialog' && item.options && title !== '标签编码' && <small>{value}</small>}
      {description && <small>{title === '主屏幕显示可视化' ? <>开启可视化可使用主屏幕的 <AudioLines aria-hidden className="inline-block size-[1em]" /> 按钮</> : description}</small>}
      {title === '标签编码' && <small>{value}</small>}
      {library && <small role="status">{library.status==='loading'?folders.loading:folders.count(library.selectedFolderCount)}</small>}
      {item.supplemental && <small className="audio-supplemental">{item.supplemental}</small>}
      {title === '自定义网址' && <small>{value}</small>}
    </span>
    return <>
      {kind === 'toggle' ? <RowButton className="appearance-line" role="switch" aria-checked={!!value} disabled={disabled}
        onClick={() => change(item, !value)}>{label}<i /></RowButton>
        : kind === 'link' || kind === 'dialog' ? <RowButton className="appearance-line" aria-label={title} disabled={disabled || (title==='音乐文件夹' && !desktop.onSelectFolders)}
          onClick={() => title==='音乐文件夹' ? desktop.onSelectFolders?.() : kind === 'link' ? navigate(item.target ?? title) : setSheet(item)}>{item.device && <DeviceIcon name={title}/>}{label}</RowButton>
          : kind === 'knob' ? <div className="appearance-line">{label}<AudioKnob item={item} value={Number(value)} change={v => change(item,v)}/></div> : label}
      {title === '启用永久歌曲 ID' && identityTotal !== undefined && <DuplicateLibrary busy={scanning} />}
      {library && <div className="desktop-selection">
        {Object.entries(library.errors).map(([path,error])=><small key={path} role="alert">{path && path+'：'}{error}</small>)}
        <button disabled={library.status==='loading'||library.status==='clearing'||(!library.selectedFolderCount&&!Object.keys(library.errors).length)}
          onClick={()=>setSheet({title:folders.clear,kind:'dialog',message:folders.description,action:'清空'})}>
          {library.status==='clearing'?folders.clearing:folders.clear}
        </button>
      </div>}
      {kind === 'choice' && <div role="group" aria-label={title} aria-disabled={disabled}>
        {item.options?.map(option => {
          const multiple = title === '允许的采样率'
          const selected = String(value).split('|')
          const checked = multiple ? selected.includes(option) : value === option
          return <RowButton key={option} disabled={disabled} aria-pressed={checked} onClick={() => {
            if (!multiple) change(item,option)
            else if (!checked || selected.length > 1) change(item,(checked ? selected.filter(v => v !== option) : [...selected,option]).join('|'))
          }}>
            <span>{option}</span>
          </RowButton>
        })}
      </div>}
      {title==='推荐 AutoEq 预设' && value===true && <AutoEqSuggestion values={values}/>}
      {title==='输出驱动' && driverFor(page,values)!=='ASIO' && info?.exclusive && <FormatProbe key={String(values[page+'/绑定设备'] ?? info.default)} endpoint={page==='系统默认'?'':String(values[page+'/绑定设备'] ?? '未绑定')}/>}
      {title==='播放记录同步' && (value==='Last.fm' || value==='Libre.fm') && <ScrobbleAccount key={value} service={value}/>}
      {kind === 'range' && <Slider item={{...item, disabled}} value={Number(value)} change={v => change(item, v)} />}
      {extra && <div className="appearance-extra"><span>{extra}</span></div>}
    </>
  }

  return <div className="settings-appearance" data-audio={!!audioPages[page] || undefined} data-media={!!(libraryPages[page] || backgroundPages[page] || coverPages[page] || additionalPages[page] || generalPages[page] || behaviorPages[page]) || undefined} data-page={page}>
    {page==='全局快捷键' ? <GlobalShortcutSettings active={active} onSaved={title=>desktop.record(page,title)}/>
      : page==='接入 AI 操作' ? <AiControlSettings active={active} still={still} onSaved={title=>desktop.record(page,title)}/>
      : rows.map((item,index) => <div className={'appearance-' + item.kind} key={item.id ?? (item.kind === 'note' ? index : item.title)} data-setting={item.title}>{render(item)}</div>)}
    {sheet && <Sheet backupTracks={desktop.librarySettings?.backupTracks} theme={sheetTheme} item={sheet} values={values} navigate={navigate} value={valueOf(sheet)} still={still}
      dismiss={() => setSheet(undefined)} change={value => change(sheet, value)} />}
  </div>
}
