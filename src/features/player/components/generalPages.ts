import { appCopy } from '../model/playerCopy.ts'
import type { StartupPage } from '../model/startupPageStorage.ts'
import { choice, dialog, heading, link, reset, toggle, type Preference } from './settingsPreferences.ts'

const copy = appCopy.settings

export const appUpdateDialog: Preference = {
  ...dialog('检查更新'),
  caption: '软件更新',
  panel: 'update',
}

export const startupPageItems = [
  { value: 'all-songs', label: copy.startupPage.allSongs },
  { value: 'playlists', label: copy.startupPage.playlists },
  { value: 'media-library', label: copy.startupPage.mediaLibrary },
  { value: 'player', label: copy.startupPage.player },
] satisfies { value: StartupPage; label: string }[]

const isWindows = /Windows/i.test(globalThis.navigator?.userAgent ?? '')
const isDev = Boolean((import.meta as ImportMeta & { env?: { DEV?: boolean } }).env?.DEV)

const performanceRows: Preference[] = [
  ...(isWindows
    ? [{ kind: 'desktop' as const, title: '低内存模式', description: '降低 WebView2 内存占用，重启播放器后生效' }]
    : []),
  ...(isDev
    ? [{ kind: 'desktop' as const, title: '开发音频控制台', description: '检查真实音频后端状态' }]
    : []),
]

export const generalPages: Record<string, Preference[]> = {
  通用: [
    heading('语言与地区'),
    { kind: 'desktop', title: '语言' },
    heading('启动与窗口'),
    { kind: 'desktop', title: copy.startupPage.title, description: copy.startupPage.description },
    { kind: 'desktop', title: '开机自启动' },
    { kind: 'desktop', title: copy.closeBehavior.title, description: copy.closeBehavior.description },
    link('启动与恢复', '启动、从托盘恢复、等待存储就绪'),
    // Preserve legacy preference storage keys so existing user settings and backups stay compatible.
    { ...choice('托盘图标', ['默认', '浅色', '深色']), id: '行为/托盘图标' },
    { ...choice('防止显示器休眠', ['从不', '显示歌词时', '全屏可视化时', '播放时']), id: '行为/防止显示器休眠' },
    { kind: 'range', title: '主菜单中显示设置', initial: 5, range: [0, 10, 1, '已禁用', '最大', ''] },
    heading('软件更新'),
    appUpdateDialog,
    heading('存储与缓存'),
    { kind: 'desktop', title: '应用目录' },
    { kind: 'desktop', title: '清理缓存' },
    ...(performanceRows.length ? [heading('性能'), ...performanceRows] : []),
  ],
  启动与恢复: [
    toggle('启动时恢复播放', '仅当上次退出时正在播放，才从保存的进度继续播放'),
    toggle('从托盘恢复时继续播放', '通过托盘重新打开主窗口时，继续播放已暂停的歌曲'),
    toggle('等待存储就绪', '启动续播前最多等待 10 秒，让可移动磁盘或网络目录就绪'),
    reset,
  ],
}
