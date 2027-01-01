import { appCopy } from '../model/playerCopy'
import { ThemePresetGallery } from './ThemePresetGallery'
import { ThemeActionControl, ThemeCssEditorControl } from './ThemeSettingsControls'
import { CustomFontManagerControl, FontPreviewCard, FontSlotControl } from './FontSettingsControls'
import { DesktopLyricsSettingsControl } from './DesktopLyricsSettingsControls'
import { IconPackGalleryControl, IconPackTransferControl, IconSlotGridControl } from './IconSettingsControls'
import type { DesktopLyricsController } from '../hooks/useDesktopLyrics'
import { WebviewMemorySettingsField } from './WebviewMemorySettingsField'
import { WindowCloseBehaviorSettingsField } from './WindowCloseBehaviorSettingsField'
import { AutoStartSettingsField, ClearCacheSettingsField, LanguageSettingsField, StorageDirsSettingsField } from './GeneralSettingsControls'
import { startupPageItems } from './generalPages'
import type { RatingMode } from '../model/trackRating'
import type { PlaylistControllerMode } from '../model/playlistControllerMode'
import type { StartupPage } from '../model/startupPageStorage'
import type { PlayerSettingsPreferences } from '../model/playerSettingsPreferences'
import '../styles/player/settings-desktop.css'

export type DesktopSettings = {
  record: (page:string,title:string,limit?:number)=>void
  setRecentLimit?: (limit:number)=>void
  onSelectFolders?: () => void
  onImportPlaylist?: () => void
  recentLimit: number
  ratingMode: RatingMode
  onRatingModeChange: (mode: RatingMode) => void
  controllerMode: PlaylistControllerMode
  onControllerModeChange: (mode: PlaylistControllerMode) => void
  startupPage: StartupPage
  onStartupPageChange: (page:StartupPage) => void
  preferences: PlayerSettingsPreferences
  onPreferencesChange: (next: PlayerSettingsPreferences) => void
  desktopLyrics?: DesktopLyricsController
  debugToolsEnabled: boolean
  debugToolsOpen?: boolean
  onDebugToolsOpenChange?: (open:boolean) => void
  librarySettings?: {
    scanning?: boolean
    scan?: (full:boolean) => Promise<void>
    backupTracks?: () => import('../services/poweramp').BackupLibrary
    exportLists?: (include:boolean) => {name:string, tracks:[string,number][]}[]
    resetStatistics?: () => void
    counts?: { folders:number, playlists:number, songs:number }
    selectedFolderCount: number
    status: 'loading' | 'ready' | 'clearing' | 'error'
    errors: Readonly<Record<string,string>>
    onClear: () => Promise<boolean | undefined>
  }
}

export function DesktopPreference({
  title,
  desktop,
  close,
  theme = '默认',
  still = false,
  onRequestDeleteTheme,
}: {
  title: string
  desktop: DesktopSettings
  close: () => void
  theme?: string
  still?: boolean
  onRequestDeleteTheme?: () => void
}) {
  const copy = appCopy.settings
  switch(title) {
    case '从文件导入播放列表': return <button className="appearance-line" disabled={!desktop.onImportPlaylist} onClick={desktop.onImportPlaylist}><span className="appearance-title">{title}</span></button>
    case '启动页面':
      return <div className="appearance-choice">
        <div className="appearance-title">{title}</div>
        <small id="startup-page-description">{copy.startupPage.description}</small>
        <div role="group" aria-describedby="startup-page-description" aria-label={title}>{startupPageItems.map(({label,value})=>
          <button key={value} aria-pressed={value===desktop.startupPage} onClick={()=>{
            if (value===desktop.startupPage) return
            desktop.onStartupPageChange(value)
            desktop.record('通用',title)
          }}>{label}</button>
        )}</div>
      </div>
    case '语言': return <LanguageSettingsField theme={theme} still={still} onSaved={()=>desktop.record('通用',title)}/>
    case '开机自启动': return <AutoStartSettingsField onSaved={()=>desktop.record('通用',title)}/>
    case '关闭窗口时': return <WindowCloseBehaviorSettingsField onSaved={()=>desktop.record('通用',title)}/>
    case '应用目录': return <StorageDirsSettingsField/>
    case '清理缓存': return <ClearCacheSettingsField onCleared={()=>desktop.record('通用',title)}/>
    case '低内存模式': return <WebviewMemorySettingsField onSaved={()=>desktop.record('通用',title)}/>
    case '主题预设': return <ThemePresetGallery onSelect={()=>desktop.record('外观',title)}/>
    case '字体预览': return <FontPreviewCard/>
    case '界面西文与主字体': return <FontSlotControl slot="latinFont" theme={theme} still={still} onChanged={()=>desktop.record('字体与排版',title)}/>
    case '中文字体（混排回退）': return <FontSlotControl slot="cjkFont" theme={theme} still={still} onChanged={()=>desktop.record('字体与排版',title)}/>
    case '歌词独立字体': return <FontSlotControl slot="lyricsFont" theme={theme} still={still} onChanged={()=>desktop.record('字体与排版',title)}/>
    case '导入本地字体': return <CustomFontManagerControl onChanged={()=>desktop.record('字体与排版',title)}/>
    case '图标包选择': return <IconPackGalleryControl onSelect={()=>desktop.record('图标与风格','图标包选择')}/>
    case '图标槽位自定义': return <IconSlotGridControl theme={theme} still={still} onChanged={()=>desktop.record('图标与风格',title)}/>
    case '图标包导入导出': return <IconPackTransferControl onChanged={()=>desktop.record('图标与风格',title)}/>
    case '桌面歌词设置': return <DesktopLyricsSettingsControl controller={desktop.desktopLyrics} onChanged={()=>desktop.record('桌面歌词',title)}/>
    case '复制当前主题':
    case '删除当前主题':
    case '导入主题文件':
    case '导出当前主题':
      return <ThemeActionControl title={title} onChanged={()=>desktop.record('主题管理',title)} onRequestDelete={()=>onRequestDeleteTheme?.()}/>
    case '自定义 CSS 编辑器':
      return <ThemeCssEditorControl onChanged={()=>desktop.record('高级自定义 CSS','自定义 CSS 编辑器')}/>
    case '开发音频控制台':
      return import.meta.env.DEV && desktop.debugToolsEnabled ? <button className="appearance-line" role="switch" aria-checked={desktop.debugToolsOpen} onClick={()=>{
        desktop.onDebugToolsOpenChange?.(!desktop.debugToolsOpen)
        if (!desktop.debugToolsOpen) close()
      }}><span className="appearance-label"><span className="appearance-title">{title}</span><small>仅在开发环境显示，用于检查真实音频后端状态。</small></span><i/></button> : null
    default: return null
  }
}
