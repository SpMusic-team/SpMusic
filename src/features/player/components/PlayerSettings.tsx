import { clearMediaCommands } from '../model/mediaCommandHistory'
import { APP_DISPLAY_VERSION } from '../services/appUpdater'
import { collectSearchTranslations } from '@/features/i18n/translate'
import { PluginSettings } from './PluginSettings'
import { pluginPages } from './pluginPages'
import { readNetworkValues, saveNetworkValues } from '../services/networkSettings'
import { EqualizerIcon } from '@/icons/material/EqualizerIcons'
import { readHighResolution, setHighResolution } from '../hooks/artChoices'
import type { RecentSetting } from './useRecentSettings'
import { available, firstSetting, focusSetting, moveSettingsFocus, settingsTab } from './settingsFocus'
import { behaviorPages } from './behaviorPages'
import { generalPages } from './generalPages'
import type { DesktopSettings } from './DesktopPreference'
import { toast } from 'sonner'
import { libraryPreferences, saveLibraryPreferences } from '../model/libraryPreferences'
import { readInsertion, saveInsertion } from '../model/libraryPreferences'
import { useEffect, useImperativeHandle, type Ref, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { Dialog } from '@base-ui/react/dialog'
import { EllipsisVertical, Eye, ListMusic, Maximize2, PanelRight } from 'lucide-react'
import { useAppearance, useSystemIcons } from '@/features/appearance/hooks/useAppearance'
import { animationChoiceFromMotion } from '../model/playerSettingsPreferences'
import { backgroundPages, coverPages, libraryPages } from './mediaSettingsPages'
import { visualizationPages } from './visualizationPages'
import { appearancePages } from './appearancePages'
import { aboutPages, changelog, headsetPages, networkPages, rootActions, supportPages } from './additionalSettingsPages'
import { PressFeedbackButton } from './PressFeedbackButton'
import { SettingsPreview, Sheet } from './SettingsAppearancePreview'
import { cachedAudio, loadAudio, saveAudio } from '../services/audioPreferences'
import { audioPages, audioParent } from './audioPages'
import { useSettingsPalette } from './useSettingsPalette'
import type { Preference, PreviewValues } from './settingsPreferences'
import { IconButton } from './IconButton'
import '../styles/player/player-settings.css'

const assets = import.meta.glob<string>('/src/assets/player-settings/{*,root/*}.svg', { eager: true, import: 'default' })

function Glyph({ name, size = 32, layered = false }: { name: string, size?: number, layered?: boolean }) {
  const src = assets['/src/assets/player-settings/' + (layered ? 'root/' : '') + name + '.svg']
  if (size === 56) return <img src={src} data-layered={layered || undefined} alt="" width={size} height={size} />
  return <span aria-hidden className="settings-glyph" style={{width:size, height:size, maskImage:'url("' + src + '")'}} />
}

function toSection([title, summary, icon]: string[]) {
  return { title, summary, icon }
}

const mainSections = [
  ['通用', '语言、启动与窗口、更新与缓存', 'General'],
  ['外观', '主题配色、亮暗模式、字体图标、播放器、歌词与背景', 'RectangleLandscapeHintCopy'],
  ['音频', '交叉淡入淡出、播放增益、音量、输出', 'Speaker'],
  ['可视化', '预设、透明度、帧率限制', 'SoundWaveCircle'],
  ['专辑封面', '下载、图片质量、清除缓存', 'Image'],
  ['媒体库', '重新扫描、音乐文件夹、列表、队列选项', 'FolderMultiple'],
  ['耳机与设备','连接时暂停或恢复、蓝牙、媒体键','Headphones'],
  ['行为', '通知、系统媒体控制、全局快捷键、接入 AI 操作', 'DesktopKeyboard'],
  ['网络与串流','串流缓冲、图片下载、播放记录同步','MoreHorizontal'],
  ['插件','已安装、安装插件、权限与扩展范围','Plugins'],
  ['关于','版本、更新日志、开源许可','ErrorCircle'],
].map(toSection)

const supportSections = rootActions.map((item,i)=>toSection([item.title,item.description ?? '', ['QuestionCircle','ArrowExit','ArrowEnter'][i]]))
const sections = [...mainSections,...supportSections]
const groups:Record<string,Record<string,Preference[]>> = {
  通用:generalPages,外观:{...appearancePages,...backgroundPages},音频:audioPages,可视化:visualizationPages,
  专辑封面:coverPages,媒体库:libraryPages,耳机与设备:headsetPages,行为:behaviorPages,
  网络与串流:networkPages,插件:pluginPages,关于:aboutPages,技术支持:supportPages,
}
const allPages:Record<string,Preference[]> = Object.assign({},...Object.values(groups))
const aliases:Record<string,string> = {
  插件:'扩展 plugin',已安装插件:'管理插件 停用 卸载',安装插件:'配色包 导入 JSON 强调色',扩展范围:'AI MCP 音乐源 DSP',
  '接入 AI 操作':'AI MCP CLI GPT ChatGPT Claude Cursor Codex Agent 命令行 远程控制 自动化',
  '启用 AI 操作':'AI MCP CLI 开关',
  '启用本地 HTTP MCP 服务':'Streamable HTTP MCP 端口',
  手势操作:'触摸 触控 鼠标 Surface Pen',封面上滑:'歌词向上划动',第二行长按:'副标题长按',
  界面字号:'界面缩放 字号倍率',曲目副标题:'艺术家 专辑 第二行',
  评价类型:'评分模式 五星评分 赞 踩',固定播放控制器:'播放控制器 可移动 固定 静态导航栏',
  主题模式:'暗色 亮色 夜间 跟随系统 皮肤 设置主题',
  主题管理:'皮肤 主题工作室 自定义主题 导入主题 导出主题 复制主题 删除主题 Nord Rosé Pine Catppuccin',
  主题颜色:'色板 配色 强调色 背景色 表面色 媒体库颜色 浅色 深色',
  '高级自定义 CSS':'customCss 自定义样式 布局覆盖 实验模式',
  主题预设:'皮肤 内置主题 配色方案 Nord 北境 Rosé Pine 松雾 Catppuccin 摩卡',
  字体与排版:'字体 全局字体 系统字体 中文字体 歌词字体 混排 导入字体 ttf otf woff2 字重 等宽数字 霞鹜文楷 思源',
  图标与风格:'图标包 Fluent iOS 极简细线 柔和实心 锐利几何 线条粗细 图标缩放 媒体库分类图标 SVG 自定义图标',
  线条粗细:'图标粗细 描边',
  图标缩放:'图标大小',
  媒体库分类图标:'侧边栏图标 彩色图标 单色图标 极简图标',
  基础字族预设:'全局字体 字体 衬线 等宽 Geist',
  界面西文与主字体:'西文字体 英文 主字体 系统字体',
  '中文字体（混排回退）':'中文字体 混排 思源黑体 霞鹜文楷 微软雅黑',
  歌词独立字体:'歌词字体 桌面歌词字体 思源宋体',
  导入本地字体:'自定义字体 ttf otf woff2 本地字体',
  设置页字重:'设置字体 粗体 字重',
  界面字重:'全局字重 粗细',
  歌词字重:'歌词粗细',
  时间与时长等宽数字:'tabular-nums 等宽数字 跳秒',
  圆角风格:'圆角 圆滑度',
  播放器界面:'播放界面 皮肤 封面边缘 边缘淡出 加粗曲目标题 文本背景 封面圆角 控制器圆角 进度条 阴影',
  歌词:'歌词大小 歌词行间距 歌词间距 歌词强调 歌词时间偏移 未找到歌词时 桌面歌词',
  桌面歌词:'桌面歌词 悬浮歌词 鼠标穿透 锁定 置顶 双行预告 扫色 描边 磨砂 字号 配色 自适应防融合',
  桌面歌词设置:'桌面歌词 悬浮歌词 鼠标穿透 锁定 置顶 双行预告 扫色 描边 磨砂 字号 配色 自适应防融合',
  通知:'系统通知 切歌通知 桌面通知',
  音乐文件夹:'歌曲文件夹 清空歌曲选择',关闭窗口时:'托盘 退出应用',启动页面:'所有歌曲 播放列表 媒体库 播放界面',
  系统媒体控制:'锁屏 媒体键 SMTC MPRIS',技术支持:'帮助',
  防止显示器休眠:'保持屏幕常亮',从文件导入播放列表:'M3U M3U8',主菜单中显示设置:'最近更改 快捷方式',
  '可视化、歌词时延':'可视化延迟',音频输出:'输出设备 Hi-Res','长音轨前后跳转 10 秒':'快退',
  音量与重置:'高级选项 音量步长 音量面板 混响预设',
  音频输出高级选项:'高级选项 设备断开 自动切换 检测日志',
  背景:'主屏幕背景 列表背景 模糊 虚化 细节 亮度 饱和度 遮罩 暗角',
  通用:'常规 general 语言 language locale 开机自启 启动页面 关闭窗口 托盘 更新 缓存 数据 目录 低内存',
  语言:'language locale 中文 english 多语言 国际化 i18n',
  开机自启动:'开机启动 自启 autostart startup',
  应用目录:'数据目录 配置目录 缓存目录 打开文件夹 storage',
  清理缓存:'清除缓存 释放空间 cache',
  检查更新:'软件更新 自动更新 升级 新版本 预览版 preview',
}
const targets = new Map(Object.keys(allPages).map(name=>[name,name]))
const results = sections.flatMap(section => {
  const pages = groups[section.title] ?? {[section.title]:[]}
  return Object.entries(pages).flatMap(([page,items])=>{
    const entries = items.filter(item=>!['note','hint','heading','audio','warning','link'].includes(item.kind) && item.title!=='恢复默认值')
    return [undefined,...entries].map(item=>{
      const label = item?.title ?? page
      const root = !item && page===section.title
      const description = root ? section.summary : item?.description ?? ''
      const trail = page===section.title || !item ? section.title : section.title+' / '+page
      // Keep repeated labels addressable on each individual output device.
      const destination = item ? page+' › '+label : page
      if (item) {
        targets.set(destination,page)
        if (!targets.has(label)) targets.set(label,page)
      }
      const text = [
        label,
        collectSearchTranslations(label),
        aliases[label],
        description,
        collectSearchTranslations(description),
        item?.options?.join(' '),
        item?.options?.map(opt => collectSearchTranslations(opt)).join(' '),
        item && page!==section.title ? page : '',
      ].join(' ').normalize('NFKC').toLowerCase()
      return {label,section,root,description,trail,text,destination}
    })
  })
}).sort((a,b)=>Number(b.root)-Number(a.root))

const searchPage = '搜索设置'
const LIVE_PREVIEW_STORAGE_KEY = 'spmusic.settings-live-preview.v1'
const WIDE_DRAWER_MEDIA = '(min-width: 981px)'
const VISUAL_PREVIEW_PAGES = new Set([
  '外观',
  '列表',
  '播放器界面',
  '手势操作',
  '歌词',
  '桌面歌词',
  '背景',
  '可视化',
  '主题管理',
  '主题颜色',
  '高级自定义 CSS',
  '字体与排版',
  '图标与风格',
  '插件配置',
])

function readLivePreviewDocked(): boolean {
  try {
    const raw = localStorage.getItem(LIVE_PREVIEW_STORAGE_KEY)
    return raw === null ? true : raw === 'true'
  } catch {
    return true
  }
}

function saveLivePreviewDocked(docked: boolean) {
  try {
    localStorage.setItem(LIVE_PREVIEW_STORAGE_KEY, String(docked))
  } catch {
    // Ignore storage access errors in restricted environments.
  }
}

function subscribeWideViewport(callback: () => void) {
  if (typeof window === 'undefined' || !window.matchMedia) return () => {}
  const mql = window.matchMedia(WIDE_DRAWER_MEDIA)
  mql.addEventListener('change', callback)
  return () => mql.removeEventListener('change', callback)
}

function getWideViewportSnapshot() {
  if (typeof window === 'undefined' || !window.matchMedia) return true
  return window.matchMedia(WIDE_DRAWER_MEDIA).matches
}

function route(label: string) {
  if (label.startsWith('插件配置 › ')) return '插件配置'
  return targets.get(label) ?? label
}

export type SettingsMenuOptions = {
  onEqualizer?: () => void
  equalizerOpen?: boolean
  shortcuts: RecentSetting[]
  onOpen: (page:string,target?:string) => void
}

type MenuProps = SettingsMenuOptions & {
  renderPlaybackRow?: (dismiss: () => void) => ReactNode
  player?: boolean
  onQueue?: () => void
  onHome?: () => void
  onSearch?: () => void
  searchOpen: boolean
}

// Let Dialog.Portal own the lifetime of the row, including the last exit frame.
function MenuPlayback({ render, dismiss }: { render: NonNullable<MenuProps['renderPlaybackRow']>, dismiss: () => void }) {
  return render(dismiss)
}

export function PlayerSettingsMenu({ onQueue, onEqualizer, equalizerOpen, shortcuts, onOpen, onHome, onSearch, searchOpen, player, renderPlaybackRow }: MenuProps) {
  const { motion: { disabled } } = useAppearance()
  const systemIcons = useSystemIcons()
  const [phase, setPhase] = useState<'closed' | 'open' | 'closing'>('closed')
  const body = useRef<HTMLDivElement>(null)
  const [menuShortcuts, setMenuShortcuts] = useState(shortcuts)

  // The moving surface is a child of the dialog. Keep the modal and its
  // stationary nav mounted until that surface has actually finished moving.
  useLayoutEffect(() => {
    if (phase !== 'closing') return
    let cancelled = false
    const transitions = body.current?.getAnimations() ?? []
    void Promise.allSettled(transitions.map(animation => animation.finished)).then(() => {
      if (!cancelled) setPhase('closed')
    })
    return () => { cancelled = true }
  }, [phase])

  function choose(page:string,target?:string) {
    if (phase !== 'open') return
    // Mount behind the scrim before it clears, so the library never flashes through.
    onOpen(page,target)
    setPhase('closing')
  }
  return <Dialog.Root open={phase !== 'closed'} onOpenChange={open => {
    if (open) setMenuShortcuts(shortcuts.filter(entry=>allPages[entry.page]?.some(row=>row.title===entry.title && row.kind!=='link')))
    setPhase(open ? 'open' : 'closing')
  }}>
    <Dialog.Trigger render={<IconButton className={player ? "control-optional settings-trigger" : "playlist-playback-nav-button settings-trigger"}
      icon={systemIcons.menu} label="更多选项" pressFeedback pressFeedbackTone="surface-variant" />} />
    <Dialog.Portal>
      <Dialog.Popup onKeyDown={event=>moveSettingsFocus(event,event.currentTarget)} finalFocus={() => {
        const pane=document.querySelector('.player-settings .settings-pane[data-active=true]')
        if(!pane && equalizerOpen) return document.querySelector<HTMLElement>('.eq-page:not([inert]) .eq-header nav [aria-pressed=true]') ?? true
        const target=pane?.querySelector<HTMLElement>('[data-entry-focus]')
        if (target) return target.matches('button') ? target : firstSetting(target) ?? pane?.querySelector<HTMLElement>('.settings-toolbar button')
        return firstSetting(pane?.querySelector('.settings-scroll') ?? null) ?? true
      }}
        className="settings-popup" data-recent={menuShortcuts.length>0 || undefined} data-with-playback={!!renderPlaybackRow || undefined} data-closing={phase === 'closing' || undefined} data-still={disabled || undefined} aria-label="更多选项" aria-describedby={undefined}>
        <div className="settings-popup-clip">
          <div ref={body} className="settings-popup-body">
            <h2>SPMusic</h2>
            <p>v{APP_DISPLAY_VERSION}</p>
            {onQueue && <button onClick={() => { setPhase('closing'); onQueue() }}><ListMusic />播放队列</button>}
            <button onClick={() => choose('设置')}><Glyph name="menuSettings" />设置</button>
            {menuShortcuts.length>0 && <div className="settings-tags" role="group" aria-label="最近更改的设置">
              {menuShortcuts.map(({page,title}) => <button key={JSON.stringify([page,title])} title={page+' › '+title}
                onClick={() => choose(page,title)}>{menuShortcuts.some(other=>other.title===title && other.page!==page)?page+' · '+title:title}</button>)}
            </div>}
            <button onClick={() => choose('更新日志')}><Glyph name="menuErrorCircle" />更新日志</button>
            <button onClick={() => choose('帮助')}><Glyph name="menuQuestionCircle" />帮助</button>
          </div>
        </div>
        {renderPlaybackRow && <MenuPlayback render={renderPlaybackRow} dismiss={() => setPhase('closing')} />}
        <div className="settings-popup-nav" onClick={() => setPhase('closing')}>
          <PressFeedbackButton className="playlist-playback-nav-button" data-source-active={!player && !equalizerOpen && !searchOpen || undefined}
            aria-label={searchOpen ? '返回来源页面' : '打开媒体库'} disabled={!onHome} onClick={onHome}><systemIcons.libraryGrid /></PressFeedbackButton>
          <PressFeedbackButton className="playlist-playback-nav-button" data-source-active={equalizerOpen || undefined}
            aria-label="均衡器" disabled={!onEqualizer} onClick={onEqualizer}><EqualizerIcon size={48} /></PressFeedbackButton>
          <PressFeedbackButton className="playlist-playback-nav-button" data-source-active={searchOpen || undefined}
            aria-label="搜索" disabled={!onSearch} onClick={onSearch}><systemIcons.search /></PressFeedbackButton>
          <PressFeedbackButton className="playlist-playback-nav-button" aria-current="true" aria-label="收起更多选项"><systemIcons.menu /></PressFeedbackButton>
        </div>
      </Dialog.Popup>
    </Dialog.Portal>
  </Dialog.Root>
}

export type SettingsActions = { search: () => void; close: () => void }

type PageProps = {
  actionsRef: Ref<SettingsActions>
  desktop: DesktopSettings
  direct?: boolean
  initial: string
  sidebar: ReactNode
  initialTarget?: string
  history: string[]
  onHistory: (entries: string[]) => void
  onLiveDrawerChange?: (active: boolean) => void
  onClose: () => void
}

export function PlayerSettings({ actionsRef, desktop, direct, initial, sidebar, initialTarget, history, onHistory, onLiveDrawerChange, onClose }: PageProps) {
  const { appearance, resolvedColorScheme, motion: { disabled } } = useAppearance()
  const [path, setPath] = useState(() => {
    if (initial === '更新日志') return ['设置','关于']
    if (initial === '帮助') return ['设置','技术支持']
    if (direct) return [initial]
    if (initial === '设置') return ['设置']
    const parents: string[] = []
    let name = route(initial)
    while (audioPages[name] && name !== '音频') {
      name = audioParent(name)
      parents.unshift(name)
    }
    for (const [parent,pages] of Object.entries(groups)) {
      if (parent!==name && pages[name]) parents.push(parent)
    }
    return ['设置', ...parents, initial]
  })
  const [networkError, setNetworkError] = useState('')
  const revision = useRef(0)
  const highKey = '专辑封面/高分辨率'
  const [values, setValues] = useState<PreviewValues>(() => {
    const initial: PreviewValues = { ...cachedAudio(), ...libraryPreferences(), ...readNetworkValues(), [highKey]: readHighResolution() }
    for (const tool of ['播放列表','队列','下一首播放'] as const) {
      const position = readInsertion(tool)
      initial[(tool === '播放列表' ? '播放列表/' : '队列/') + tool + '插入位置'] =
        position === 'random' ? '随机' : tool !== '播放列表' ? '正常' : position === 'start' ? '在开头插入' : '添加到末尾'
    }
    return initial
  })
  const latestValues = useRef(values)
  const audioRevision = useRef(0)
  useLayoutEffect(() => {
    let active = true
    const initial = audioRevision.current
    void loadAudio().then(saved => {
      if (active && initial === audioRevision.current) {
        const next = {
          ...Object.fromEntries(Object.entries(latestValues.current).filter(([key]) => !audioPages[key.split('/')[0]] && !key.startsWith('高级选项/'))),
          ...saved,
        }
        latestValues.current = next
        setValues(next)
      }
    }).catch(error => toast.error('读取音频设置失败 '+String(error)))
    return () => { active = false }
  }, [])
  const update = (proposed: PreviewValues) => {
    const previous = latestValues.current
    // A pane may dispatch multiple changes before React renders its next snapshot.
    const next = { ...previous }
    for (const key of new Set([...Object.keys(values), ...Object.keys(proposed)])) {
      if (values[key] === proposed[key]) continue
      if (Object.hasOwn(proposed,key)) next[key] = proposed[key]
      else delete next[key]
    }
    try {
      if (Boolean(previous[highKey]) !== Boolean(next[highKey])) setHighResolution(next[highKey] === true)
      for (const tool of ['播放列表','队列','下一首播放'] as const) {
        const key = (tool === '播放列表' ? '播放列表/' : '队列/') + tool + '插入位置'
        if (next[key] !== previous[key]) saveInsertion(tool, next[key] === '随机' ? 'random'
          : tool === '播放列表' && next[key] !== '添加到末尾' ? 'start' : 'end')
      }
      saveLibraryPreferences(next)
    } catch { toast.error('设置保存失败'); return }
    audioRevision.current++
    saveAudio(previous,next)
    latestValues.current = next
    setValues(next)
    const changed = [...Object.keys(previous), ...Object.keys(next)].some(key =>
      /^(网络与串流|专辑封面|歌词)\//.test(key) && previous[key] !== next[key])
    if (!changed) return
    const current = ++revision.current
    setNetworkError('')
    try {
      void saveNetworkValues(next).catch(() => {
        if (current === revision.current) setNetworkError('串流设置未能应用，请重新调整或重启播放器')
      })
    } catch {
      setNetworkError('网络设置保存失败，请检查本地存储')
    }
  }
  const theme = resolvedColorScheme === 'dark' ? '暗色' : '亮色'
  const palette = useSettingsPalette(theme)
  const [rootSheet,setRootSheet] = useState<Preference | undefined>(initial==='更新日志'?changelog:undefined)
  const [commandsMenu,setCommandsMenu] = useState(false)
  const [previewDocked, setPreviewDocked] = useState<boolean>(() => readLivePreviewDocked())
  const [peeking, setPeeking] = useState(false)
  const [query, setQuery] = useState('')
  const page = useRef<HTMLElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const current = path.at(-1)!
  const showingSearch = current === searchPage
  const wideViewport = useSyncExternalStore(subscribeWideViewport, getWideViewportSnapshot, () => true)
  const isVisualPage = !showingSearch && VISUAL_PREVIEW_PAGES.has(route(current))
  const liveDrawer = isVisualPage && previewDocked && wideViewport

  useEffect(() => {
    onLiveDrawerChange?.(liveDrawer)
    return () => onLiveDrawerChange?.(false)
  }, [liveDrawer, onLiveDrawerChange])

  function togglePreviewDocked() {
    setPeeking(false)
    setPreviewDocked(prev => {
      const next = !prev
      saveLivePreviewDocked(next)
      return next
    })
  }
  const animationChoice = animationChoiceFromMotion(appearance.motion)
  const still = disabled || animationChoice === '已禁用'
  // Keep the outgoing pane mounted through its final frame, including its scroll offset.
  const [leaving, setLeaving] = useState('')
  const [reverse, setReverse] = useState(false)
  const goingBack = useRef(false)
  const term = query.trim()
  const words = term.normalize('NFKC').toLowerCase().split(/\s+/)
  const matches = !term ? [] : results.filter(({text}) => words.every(word=>text.includes(word)))
    .sort((a,b)=>Number(b.label.toLowerCase()===term.toLowerCase())-Number(a.label.toLowerCase()===term.toLowerCase()))

  const searchScroll = useRef<HTMLDivElement>(null)
  const positions = useRef(new Map<string,number>())
  useLayoutEffect(()=>{searchScroll.current?.scrollTo(0,0)},[term])

  // Parent panes stay mounted. Remember the actual control (including the
  // selected chip or search result), not just a shared page title.
  const remembered = useRef(new WeakMap<HTMLElement,HTMLElement>())
  const depth = path.length
  useLayoutEffect(() => {
    const pane = page.current?.querySelector<HTMLElement>(showingSearch ? '.settings-search' : '.settings-pane[data-active=true]')
    if (!pane) return
    const scroll = pane.querySelector<HTMLElement>('.settings-scroll')!
    const title = current===initial && initialTarget ? initialTarget :
      current.split(' › ').at(-1)
    const target = (title !== route(current) || (current===initial && initialTarget)) && !showingSearch
      ? Array.from(scroll.querySelectorAll<HTMLElement>('[data-setting]')).find(node=>node.dataset.setting===title)
      : undefined
    const previous = goingBack.current ? remembered.current.get(pane) : undefined
    if (!goingBack.current && !showingSearch) scroll.scrollTop = positions.current.get(route(current)) ?? 0
    if (target && !previous) {
      target.dataset.entryFocus=''
      target.scrollIntoView({block:'center'})
    }
    const fallback = pane.querySelector<HTMLButtonElement>('.settings-toolbar button')
    function enter() {
      if (available(previous)) return focusSetting(previous)
      if (showingSearch) return input.current?.focus({preventScroll:true})
      const control = target?.matches('button') ? target : firstSetting(target ?? scroll)
      if (control) focusSetting(control,!!target)
      else fallback?.focus({preventScroll:true})
    }
    enter()
    // Closing list dialogs can still own focus during the first commit.
    const frame = requestAnimationFrame(()=>{
      if (!pane.contains(document.activeElement) && !document.querySelector('.appearance-sheet')) enter()
    })
    // Shortcut and native preference controls become available asynchronously.
    let pending = !previous && (target || document.activeElement===fallback) ? target ?? scroll : undefined
    const observer = new MutationObserver(()=>{
      if (document.querySelector('[role=dialog],[role=alertdialog]')) return
      const last = remembered.current.get(pane)
      if (pending && document.activeElement===fallback) {
        const ready = firstSetting(pending)
        if (ready) { pending=undefined; focusSetting(ready) }
        return
      }
      pending=undefined
      if (document.activeElement!==document.body || !last) return
      // Native saves and shortcut capture temporarily disable the focused
      // control. Return to it once enabled, unless the user has moved on.
      if (available(last)) return focusSetting(last)
      const row = last.closest<HTMLElement>('[data-setting]')
      if (row && (row.querySelector('.appearance-line:disabled,[role=group] button:disabled') ||
          last.closest('.global-shortcut-settings')) && !firstSetting(row)) {
        pending = row
        fallback?.focus({preventScroll:true})
        return
      }
      focusSetting(firstSetting(row) ?? firstSetting(scroll) ?? (showingSearch ? input.current : fallback))
    })
    observer.observe(scroll,{childList:true,subtree:true,attributes:true,attributeFilter:['disabled']})
    return ()=>{
      cancelAnimationFrame(frame)
      observer.disconnect()
      if (target) delete target.dataset.entryFocus
    }
  }, [current, showingSearch, depth, initial, initialTarget])

  function search() {
    if (closing.current) return
    setCommandsMenu(false)
    setPeeking(false)
    if (showingSearch) {
      input.current?.focus()
      input.current?.select()
    } else if (path.includes(searchPage)) {
      goingBack.current = false
      setLeaving('')
      setPath(path.slice(0,path.indexOf(searchPage)+1))
    } else navigate(searchPage)
  }

  function removeHistory(index: number) {
    onHistory(index<0 ? [] : history.filter((_,i)=>i!==index))
    requestAnimationFrame(()=>{
      const rows = searchScroll.current?.querySelectorAll('.settings-history')
      const next = rows?.[index] ?? rows?.[index-1]
      focusSetting(next?.querySelector('button') ?? input.current)
    })
  }

  useLayoutEffect(()=>{
    if (commandsMenu) focusSetting(page.current?.querySelector('.settings-command-clear'))
  },[commandsMenu])

  function closeCommands() {
    setCommandsMenu(false)
    focusSetting(page.current?.querySelector('[aria-label="命令选项"]'))
  }
  function savePosition() {
    if (!showingSearch) positions.current.set(route(current),page.current?.querySelector('.settings-pane[data-active=true] .settings-scroll')?.scrollTop ?? 0)
  }
  function navigate(label: string) {
    if (pluginPages[current] && path.at(-2) === label) return back()
    savePosition()
    setCommandsMenu(false)
    setPeeking(false)
    setReverse(false)
    setLeaving('')
    goingBack.current = false
    setPath(previous => [...previous, label])
  }
  function remember(entry = term) {
    if (entry) onHistory([entry, ...history.filter(value => value !== entry)].slice(0, 20))
  }
  function back() {
    if (path.length === 1) return void close()
    savePosition()
    setCommandsMenu(false)
    setPeeking(false)
    goingBack.current = true
    if (showingSearch) setQuery('')
    setReverse(true)
    const reduce = still || window.matchMedia('(prefers-reduced-motion: reduce)').matches
    setLeaving(!reduce && !showingSearch && path.at(-2) !== searchPage ? current : '')
    setPath(previous => previous.slice(0,-1))
  }
  function select(label:string) {
    const action = rootActions.find(item=>item.title===label)
    if (action?.kind==='dialog') setRootSheet(action)
    else navigate(label)
  }
  function row(item: typeof sections[number]) {
    return <button key={item.title} className="settings-row" data-setting={item.title} onClick={()=>select(item.title)}>
      <Glyph name={item.icon} size={56} layered/>
      <span><strong>{item.title}</strong>{item.summary && <span>{item.summary}</span>}</span>
    </button>
  }
  function resultRow({section,label,root,description,trail,destination}:typeof results[number]) {
    return <PressFeedbackButton key={label+'-'+trail} className="settings-row" data-detail={!root || undefined}
      onClick={()=>{remember(label);select(destination)}}>
      {root && <Glyph name={section.icon} size={56}/>}
      <span><strong>{label}</strong>{description && <span>{description}</span>}{!root && <small>{trail}</small>}</span>
    </PressFeedbackButton>
  }
  const edge = useRef<{start:number, direction:number} | null>(null)
  const closing = useRef(false)
  async function close() {
    const panel = page.current
    if (!panel || closing.current) return
    closing.current = true
    if (!still) {
      // React can commit the unmount a frame after finished resolves. Keep
      // the last transparent frame, even when the library is busy rendering.
      const opacity = Number(getComputedStyle(panel).opacity)
      const fade = panel.animate({
        opacity: [opacity, opacity * .52, opacity * .12, 0],
        offset: [0, .16, .35, 1],
      }, { duration: 145, fill: 'forwards' })
      await fade.finished.catch(() => {})
    }
    if (panel.isConnected) onClose()
  }
  useImperativeHandle(actionsRef, () => ({ search, close }))
  return <section ref={page} className="player-settings" style={palette} data-scheme={palette.colorScheme} data-still={still || undefined} data-fast={animationChoice === '快' || undefined} data-live-drawer={liveDrawer || undefined} data-peeking={peeking && isVisualPage || undefined}
    onPointerDownCapture={event => {
      if (event.pointerType === 'mouse' || !event.isPrimary || event.button !== 0) return
      const right = event.clientX >= event.currentTarget.clientWidth - 24
      if (event.clientX > 24 && !right) return
      // Own edge gestures before a row captures the pointer and starts its ripple.
      if (!event.currentTarget.contains(event.target as Node)) return
      event.stopPropagation()
      goingBack.current = false
      edge.current = { start:event.clientX, direction:right?-1:1 }
      event.currentTarget.setPointerCapture(event.pointerId)
    }}
    onPointerMove={event => {
      if (edge.current === null || !event.isPrimary) return
      if (still || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
      const dx = Math.max(0, (event.clientX - edge.current.start) * edge.current.direction)
      const progress = Math.min(1, dx / (event.currentTarget.clientWidth * .62))
      const pane = event.currentTarget.querySelector<HTMLElement>('.settings-pane[data-active=true]')
      if (!pane) return
      pane.dataset.dragging = edge.current.direction===1?'left':'right'
      pane.style.transform = 'translateX(' + progress * 6 * edge.current.direction + '%) scale(' + (1 - progress * .14) + ')'
      pane.style.borderRadius = progress * 38 + 'px'
      pane.style.setProperty('--edge-y', (event.clientY - pane.getBoundingClientRect().top) / (1-progress*.14) + 'px')
    }}
    onLostPointerCapture={event => {
      if (event.target!==event.currentTarget) return
      const pane = event.currentTarget.querySelector<HTMLElement>('[data-dragging]')
      if (pane && !goingBack.current) {
        if (!still) pane.animate([
          { transform: pane.style.transform, borderRadius: pane.style.borderRadius },
          { transform: 'none', borderRadius: '0' },
        ], { duration: 180, easing: 'ease-out' })
        pane.style.transform = ''
        pane.style.borderRadius = ''
        delete pane.dataset.dragging
      }
      edge.current = null
    }}
    onPointerUp={event => {
      if (edge.current === null || (event.clientX - edge.current.start) * edge.current.direction <= Math.min(160, event.currentTarget.clientWidth * .15)) return
      const pane = event.currentTarget.querySelector<HTMLElement>('[data-dragging]')
      if (pane) {
        pane.style.setProperty('--edge-start',pane.style.transform)
        pane.style.setProperty('--edge-radius',pane.style.borderRadius)
      }
      back()
    }} aria-label="设置" onFocusCapture={event=>{
      const pane = event.target.closest<HTMLElement>('.settings-pane[data-active=true],.settings-search[data-open=true]')
      if (pane) remembered.current.set(pane,event.target)
    }} onKeyDown={event=>{
      const origin = event.target as HTMLElement
      if (!event.currentTarget.contains(origin) || event.defaultPrevented || event.nativeEvent.isComposing) return
      // A portal may be mounted before Base UI transfers keyboard focus.
      // Let the top dialog alone handle Escape during that frame.
      if (document.querySelector('.appearance-sheet,.settings-popup,[role=dialog][data-open],[role=alertdialog][data-open]')) return
      const scope = event.currentTarget.querySelector<HTMLElement>(showingSearch?'.settings-search':'.settings-pane[data-active=true]')
      if (!scope) return
      const side = liveDrawer ? null : event.currentTarget.querySelector<HTMLElement>('.playlist-library-sidebar')
      const inSidebar = side?.contains(origin)
      const key = event.key
      if (key==='Escape' || (event.altKey && key==='ArrowLeft')) {
        if (!event.repeat) {
          if (commandsMenu) closeCommands()
          else back()
        }
      } else if (key==='F6') {
        const regions = [scope.querySelector('.settings-scroll'),scope.querySelector('.settings-toolbar,form'),side]
          .filter((node):node is HTMLElement=>!!node && !!firstSetting(node))
        const index = regions.findIndex(region=>region.contains(origin))
        const next = regions[(index+(event.shiftKey?-1:1)+regions.length)%regions.length]
        focusSetting(next?.matches('form') ? input.current : firstSetting(next))
      } else if (key==='Delete' && origin.closest('.settings-history')) {
        if (!event.repeat) origin.closest('.settings-history')?.querySelector<HTMLButtonElement>('button:last-child')?.click()
      } else if (key==='Tab' && !event.altKey && !event.ctrlKey && !event.metaKey) {
        settingsTab(event,inSidebar && side ? side : scope)
        return
      } else {
        moveSettingsFocus(event,inSidebar && side ? side : scope)
        return
      }
      event.stopPropagation()
      event.preventDefault()
    }}>
    {rootSheet && <Sheet item={rootSheet} values={values} value={values[rootSheet.title] ?? ''} still={still}
      theme={theme} navigate={navigate} dismiss={()=>setRootSheet(undefined)}
      change={v=>update({...values,[rootSheet.title]:v})}/>}
    {sidebar}
    <div className="settings-content" data-font={desktop.preferences.settingsFont}>
      {(leaving ? [...path, leaving] : path).map((label, index) => {
        if (label === searchPage) return null
        const name = route(label)
        const active = index === path.length - 1
        return <div key={index + label} className="settings-pane" role="region" aria-label={name} data-active={active} inert={!active} aria-hidden={!active}
          data-parent={index === path.length - 2} data-root={index === 0}
          data-leaving={index === path.length} data-returning={reverse && active}
          onAnimationEnd={event => {
            if (event.target === event.currentTarget && event.animationName === 'appearance-back-out') setLeaving('')
          }}>
          <div className="settings-toolbar">
            <button aria-label="返回" onClick={back}><Glyph name="Size32ThemeRegular1" /></button>
            <h2>{name}</h2>
            {VISUAL_PREVIEW_PAGES.has(name) && <>
              <button
                type="button"
                className="settings-preview-btn settings-peek-btn"
                aria-label="按住预览真实画面"
                title="按住临时隐藏设置页，松手恢复"
                data-peeking={peeking || undefined}
                onPointerDown={event => {
                  if (event.button !== 0) return
                  event.currentTarget.setPointerCapture(event.pointerId)
                  setPeeking(true)
                }}
                onPointerUp={event => {
                  if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                    event.currentTarget.releasePointerCapture(event.pointerId)
                  }
                  setPeeking(false)
                }}
                onPointerCancel={() => setPeeking(false)}
                onLostPointerCapture={() => setPeeking(false)}
                onKeyDown={event => {
                  if (event.key === ' ' || event.key === 'Enter') {
                    event.preventDefault()
                    setPeeking(true)
                  }
                }}
                onKeyUp={event => {
                  if (event.key === ' ' || event.key === 'Enter') {
                    event.preventDefault()
                    setPeeking(false)
                  }
                }}
                onBlur={() => setPeeking(false)}
              >
                <Eye />
              </button>
              <button
                type="button"
                className="settings-preview-btn settings-drawer-toggle"
                aria-label={previewDocked ? '切换为全屏设置' : '开启右侧实时预览'}
                aria-pressed={previewDocked}
                title={previewDocked ? '切换为全屏设置' : '收拢为右侧抽屉，实时查看左侧真实界面'}
                onClick={togglePreviewDocked}
              >
                {previewDocked ? <Maximize2 /> : <PanelRight />}
              </button>
            </>}
            <button aria-label="搜索设置" aria-keyshortcuts="Control+f" onClick={search}><Glyph name="Search" /></button>
            {(!sidebar || liveDrawer) && <button type="button" aria-label="关闭设置" title="关闭设置" onClick={close}><Glyph name="Size32ThemeRegular" /></button>}
            {name==='最近处理的命令' && <button aria-label="命令选项" aria-expanded={commandsMenu} onClick={()=>setCommandsMenu(!commandsMenu)}><EllipsisVertical/></button>}
          </div>
          {name==='最近处理的命令' && commandsMenu && <button className="settings-command-clear" onClick={()=>{ clearMediaCommands(); closeCommands() }}>清空</button>}
          <div className="settings-scroll" onPointerDown={()=>{if(commandsMenu)setCommandsMenu(false)}}>
            {networkError && active && <p role="alert">{networkError}</p>}
            {pluginPages[name] || name === '插件配置'
              ? <div className="settings-appearance" data-page={name}>
                <PluginSettings page={name} packId={label.split(' › ')[1]} navigate={navigate} still={still}/>
              </div>
              : targets.has(label) ? <SettingsPreview desktop={desktop} active={active} close={close} theme={theme} page={name} values={values} update={update} navigate={navigate} still={still} />
              : <>
                <h3>设置</h3>
                {mainSections.map(item => row(item))}
                <h3 aria-label="其他设置">其他设置</h3>
                {supportSections.map(item => row(item))}
              </>}
          </div>
        </div>
      })}
      <div inert={!showingSearch} data-open={showingSearch} data-returning={reverse && showingSearch || undefined} data-behind={path.at(-2)===searchPage || undefined} className="settings-search">
        <form onSubmit={event => { event.preventDefault(); remember(); if (matches.length && term) select(matches[0].destination) }}>
          <button type="button" aria-label="返回设置" onClick={back}><Glyph name="ArrowLeft" /></button>
          <input ref={input} aria-label="搜索设置" placeholder="搜索" value={query} autoComplete="off" onChange={event => setQuery(event.target.value)} />
          <button type="button" aria-label={query ? '清除搜索内容' : '关闭设置搜索'} onClick={() => { if (!query) back(); else { setQuery(''); input.current?.focus() } }}><Glyph name="Dismiss1" size={28} /></button>
        </form>
        <span className="sr-only" role="status">{showingSearch && (term ? matches.length+" 条搜索结果" : history.length+" 条搜索记录")}</span>
        <div ref={searchScroll} className="settings-scroll" onTouchMove={()=>input.current?.blur()}>
          {term ? matches.length ? matches.map(resultRow) : <p className="settings-note">无内容</p> : <>
            {history.map((entry,index) => <div className="settings-history" key={entry}>
              <button onClick={() => { setQuery(entry); input.current?.focus() }}>{entry}</button>
              <button aria-label={'删除搜索记录 ' + entry} onClick={() => removeHistory(index)}><Glyph name="Dismiss2" size={28} /></button>
            </div>)}
            {history.length > 0 && <button className="settings-clear" onClick={() => removeHistory(-1)}>清除搜索记录</button>}
          </>}
        </div>
      </div>
    </div>
  </section>
}
