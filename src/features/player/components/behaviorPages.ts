import { appCopy } from '../model/playerCopy'
import { shortcutActions, shortcutLabels } from '@/features/shortcuts/model/globalShortcuts'
import { heading, link, choice, toggle, reset, hint, type Preference } from './settingsPreferences'

import type { StartupPage } from '../model/startupPageStorage'

const copy = appCopy.settings
export const startupPageItems = [
  {value:'all-songs',label:copy.startupPage.allSongs},
  {value:'playlists',label:copy.startupPage.playlists},
  {value:'media-library',label:copy.startupPage.mediaLibrary},
  {value:'player',label:copy.startupPage.player},
] satisfies {value:StartupPage,label:string}[]
export const behaviorPages:Record<string,Preference[]> = {
  行为: [
    heading('启动与窗口'),
    {kind:'desktop',title:copy.startupPage.title,description:copy.startupPage.description},
    {kind:'desktop',title:copy.closeBehavior.title,description:copy.closeBehavior.description},
    link('启动与恢复','启动、从托盘恢复、等待存储就绪'),
    choice('托盘图标',['默认','浅色','深色']),
    choice('防止显示器休眠',['从不','显示歌词时','全屏可视化时','播放时']),
    heading('播放与系统集成'),
    toggle('<< 按钮重放当前音轨', '单击时重放音轨，双击时切换上一曲。包括线控、蓝牙按键和系统媒体控制中的按钮'),
    link('通知','切歌系统通知、封面显示与点击行为'),
    link('系统媒体控制','媒体键、歌曲信息、锁定与通话'),
    link('全局快捷键','在后台切换歌曲、播放或暂停、调整音量'),
    link('接入 AI 操作','CLI、MCP 服务、权限细项与客户端配置'),
    heading('性能'),
    ...(/Windows/i.test(globalThis.navigator?.userAgent ?? '') ? [{kind:'desktop' as const,title:'低内存模式',description:'降低 WebView2 内存占用，重启播放器后生效'}] : []),
    ...(import.meta.env.DEV ? [{kind:'desktop' as const,title:'开发音频控制台',description:'检查真实音频后端状态'}] : []),
  ],
  启动与恢复:[
    toggle('启动时恢复播放','仅当上次退出时正在播放，才从保存的进度继续播放'),
    toggle('从托盘恢复时继续播放','通过托盘重新打开主窗口时，继续播放已暂停的歌曲'),
    toggle('等待存储就绪','启动续播前最多等待 10 秒，让可移动磁盘或网络目录就绪'),
    link('启动页面'),reset,
  ],
  系统媒体控制:[
    hint(/Windows/i.test(globalThis.navigator?.userAgent ?? '')
      ? '由 Windows 管理媒体面板和锁屏显示。通话设置适用于向系统报告通话状态的应用。'
      : '系统媒体控制目前仅支持 Windows。'),
    toggle('响应媒体键','播放、暂停、上一首和下一首',true),
    toggle('发送歌曲信息','允许系统媒体面板显示曲名和艺术家',true),
    toggle('发送专辑封面','没有封面时使用 SPMusic 图标',true),
    heading('锁定与解锁'),toggle('锁定电脑时暂停'),
    toggle('解锁后继续播放','仅恢复因锁定而暂停的播放'),
    heading('播放中断'),choice('通话期间',['不处理','降低音量','暂停']),
    {kind:'range',title:'通话时音量',initial:25,range:[0,100,5,'静音','原音量','%']},
    link('通知','切歌通知与点击行为'),reset,
  ],
  通知: [
    toggle('切歌时显示系统通知'),toggle('通知显示封面',undefined,true),
    choice('点击通知打开',['播放器','当前播放列表']),link('系统媒体控制'),reset,
  ],
  全局快捷键: shortcutActions.map(action=>({kind:'desktop',title:shortcutLabels[action]+'快捷键'})),
  '接入 AI 操作': [
    toggle('启用 AI 操作','允许本机 spm CLI、MCP 客户端或 Computer Use 工具控制 SpMusic'),
    toggle('允许 CLI 与 MCP (Stdio)','供 spm 命令行、Codex、Claude Desktop、Cursor 等本地进程接入',true),
    toggle('启用本地 HTTP MCP 服务','开启 Streamable HTTP 端点（仅监听 127.0.0.1）'),
    toggle('CLI 自动启动播放器','当 SpMusic 未运行时，允许 spm 自动拉起桌面端',true),
    toggle('要求 Bearer 令牌鉴权','防止本机其他未授权程序发送控制请求',true),
    toggle('修改音频文件标签','覆写本地歌曲元数据（高风险，默认关闭）'),
    toggle('内嵌歌词到音频文件','将歌词写入音频文件内嵌标签（高风险，默认关闭）'),
    toggle('删除本地音乐文件','回收或移除本地歌曲文件（高风险，默认关闭）'),
  ],
}
