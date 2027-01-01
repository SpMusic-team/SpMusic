import { isTauri } from '@tauri-apps/api/core'
import { shortcutActions, shortcutLabels } from '@/features/shortcuts/model/globalShortcuts'
import { aiPermissionGroups, defaultAiControlSettings } from '../model/aiControl'
import { heading, link, choice, toggle, reset, hint, type Preference } from './settingsPreferences'

export { startupPageItems } from './generalPages'

const isWindows = /Windows/i.test(globalThis.navigator?.userAgent ?? '')
const nonWindowsDesktop = isTauri() && !isWindows
const winOnly = (item: Preference): Preference => (nonWindowsDesktop ? { ...item, disabled: true } : item)

export const behaviorPages:Record<string,Preference[]> = {
  行为: [
    heading('播放与系统集成'),
    toggle('<< 按钮重放当前音轨', '单击时重放音轨，双击时切换上一曲。包括线控、蓝牙按键和系统媒体控制中的按钮'),
    link('通知','切歌系统通知、封面显示与点击行为'),
    link('系统媒体控制','媒体键、歌曲信息、锁定与通话'),
    link('全局快捷键','在后台切换歌曲、播放或暂停、调整音量'),
    link('接入 AI 操作','CLI、MCP 服务、权限细项与客户端配置'),
    reset,
  ],
  系统媒体控制:[
    hint(isWindows
      ? '由 Windows 管理媒体面板和锁屏显示。通话设置适用于向系统报告通话状态的应用。'
      : '系统媒体控制目前仅支持 Windows。'),
    winOnly(toggle('响应媒体键','播放、暂停、上一首和下一首',true)),
    winOnly(toggle('发送歌曲信息','允许系统媒体面板显示曲名和艺术家',true)),
    winOnly(toggle('发送专辑封面','没有封面时使用 SPMusic 图标',true)),
    heading('锁定与解锁'),winOnly(toggle('锁定电脑时暂停')),
    winOnly(toggle('解锁后继续播放','仅恢复因锁定而暂停的播放')),
    heading('播放中断'),winOnly(choice('通话期间',['不处理','降低音量','暂停'])),
    winOnly({kind:'range',title:'通话时音量',initial:25,range:[0,100,5,'静音','原音量','%']}),
    link('通知','切歌通知与点击行为'),reset,
  ],
  通知: [
    ...(!isWindows ? [hint('系统切歌通知目前仅支持 Windows。')] : []),
    winOnly(toggle('切歌时显示系统通知')),winOnly(toggle('通知显示封面',undefined,true)),
    winOnly(choice('点击通知打开',['播放器','当前播放列表'])),reset,
  ],
  全局快捷键: shortcutActions.map(action=>({kind:'desktop',title:shortcutLabels[action]+'快捷键'})),
  '接入 AI 操作': [
    toggle('启用 AI 操作','允许本机 spm CLI、MCP 客户端或 Computer Use 工具控制 SpMusic'),
    toggle('允许 CLI 与 MCP (Stdio)','供 spm 命令行、Codex、Claude Desktop、Cursor 等本地进程接入',true),
    toggle('启用本地 HTTP MCP 服务','开启 Streamable HTTP 端点（仅监听 127.0.0.1）'),
    toggle('CLI 自动启动播放器','当 SpMusic 未运行时，允许 spm 自动拉起桌面端',true),
    toggle('要求 Bearer 令牌鉴权','防止本机其他未授权程序发送控制请求',true),
    { kind: 'desktop', title: '本地服务端口', description: '配置本地 127.0.0.1 控制与 HTTP MCP 服务端口' },
    { kind: 'desktop', title: '访问令牌', description: '用于本地 HTTP 与 CLI 鉴权的 Bearer 令牌' },
    ...aiPermissionGroups.flatMap(group =>
      group.items.map(item => toggle(item.label, item.description, defaultAiControlSettings.permissions[item.key])),
    ),
  ],
}
