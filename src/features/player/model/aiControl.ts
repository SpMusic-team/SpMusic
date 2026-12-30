export type AiPermissionKey =
  | 'readStatus'
  | 'readLibrary'
  | 'readDetails'
  | 'controlPlayback'
  | 'controlQueue'
  | 'controlEqualizer'
  | 'controlWindow'
  | 'writeRatings'
  | 'managePlaylists'
  | 'manageFolders'
  | 'writeTags'
  | 'embedLyrics'
  | 'deleteFiles'

export type AiControlPermissions = Record<AiPermissionKey, boolean>

export interface AiControlSettings {
  enabled: boolean
  cliAndStdioEnabled: boolean
  httpMcpEnabled: boolean
  httpPort: number
  autoLaunchApp: boolean
  requireAuthToken: boolean
  permissions: AiControlPermissions
}

export interface AiControlSettingsPayload {
  settings: AiControlSettings
  token: string
  tokenPreview: string
}

export interface AiControlStatus {
  enabled: boolean
  serverRunning: boolean
  listeningPort: number | null
  rpcUrl: string | null
  mcpUrl: string | null
  httpMcpEnabled: boolean
  cliAndStdioEnabled: boolean
  enabledPermissionCount: number
  totalPermissionCount: number
  runtimeFile: string
  tokenFile: string
  cliPath: string | null
  lastError: string | null
}

export interface AiAuditEntry {
  id: number
  timestampMs: number
  source: string
  action: string
  permission: string | null
  ok: boolean
  summary: string
}

export interface AiPermissionItem {
  key: AiPermissionKey
  label: string
  description: string
  highRisk?: boolean
}

export interface AiPermissionGroup {
  id: string
  title: string
  warning?: string
  items: AiPermissionItem[]
}

export const AI_CONTROL_MIN_PORT = 1024
export const AI_CONTROL_MAX_PORT = 65535
export const AI_CONTROL_DEFAULT_PORT = 19268

export const defaultAiControlPermissions: AiControlPermissions = {
  readStatus: true,
  readLibrary: true,
  readDetails: true,
  controlPlayback: true,
  controlQueue: true,
  controlEqualizer: true,
  controlWindow: true,
  writeRatings: true,
  managePlaylists: true,
  manageFolders: false,
  writeTags: false,
  embedLyrics: false,
  deleteFiles: false,
}

export const defaultAiControlSettings: AiControlSettings = {
  enabled: false,
  cliAndStdioEnabled: true,
  httpMcpEnabled: false,
  httpPort: AI_CONTROL_DEFAULT_PORT,
  autoLaunchApp: true,
  requireAuthToken: true,
  permissions: { ...defaultAiControlPermissions },
}

export const aiPermissionGroups: AiPermissionGroup[] = [
  {
    id: 'read',
    title: '读取与查询',
    items: [
      { key: 'readStatus', label: '读取播放状态', description: '当前曲目、播放进度、音量、播放模式与输出设备' },
      { key: 'readLibrary', label: '搜索与浏览媒体库', description: '搜索歌曲、列出歌单/文件夹/网络流与查看队列' },
      { key: 'readDetails', label: '读取歌词与音频详情', description: '按需读取标签、歌词、响度分析与均衡器参数' },
    ],
  },
  {
    id: 'playback',
    title: '播放与音效控制',
    items: [
      { key: 'controlPlayback', label: '播放控制', description: '播放、暂停、切歌、定位进度、调节音量与指定歌曲播放' },
      { key: 'controlQueue', label: '管理播放队列与模式', description: '添加/清空队列、切换随机播放与循环模式' },
      { key: 'controlEqualizer', label: '调整均衡器与音效', description: '开关均衡器、切换预设与调节增益/倍速' },
      { key: 'controlWindow', label: '窗口与桌面歌词控制', description: '显示或隐藏主窗口、开关桌面歌词浮窗' },
    ],
  },
  {
    id: 'library',
    title: '媒体库整理与偏好',
    items: [
      { key: 'writeRatings', label: '修改评分与赞踩', description: '为歌曲设置 0–5 星评分或赞/踩反馈' },
      { key: 'managePlaylists', label: '管理歌单与网络流', description: '向歌单添加歌曲、删除歌单以及管理电台流地址' },
      { key: 'manageFolders', label: '管理音乐文件夹与扫描', description: '添加音乐目录或触发媒体库重新扫描（默认关闭）' },
    ],
  },
  {
    id: 'danger',
    title: '高风险文件写入',
    warning: '以下权限会直接修改或删除本机文件，默认全部关闭。加密音频始终保持只读。',
    items: [
      { key: 'writeTags', label: '修改音频文件标签', description: '覆写本地歌曲的标题、艺术家、专辑等元数据', highRisk: true },
      { key: 'embedLyrics', label: '内嵌歌词到音频文件', description: '将歌词写入本地音频文件内嵌标签', highRisk: true },
      { key: 'deleteFiles', label: '删除本地音乐文件', description: '回收或移除本地歌曲文件，请谨慎开启', highRisk: true },
    ],
  },
]

export function isValidAiPort(port: number): boolean {
  return Number.isInteger(port) && port >= AI_CONTROL_MIN_PORT && port <= AI_CONTROL_MAX_PORT
}

export function buildClientConfig(
  kind: 'stdio' | 'http' | 'cli',
  options: { cliPath?: string | null; mcpUrl?: string | null; token?: string | null; requireAuthToken?: boolean },
): string {
  const command = options.cliPath?.trim() || 'spm'
  const mcpUrl = options.mcpUrl?.trim() || `http://127.0.0.1:${AI_CONTROL_DEFAULT_PORT}/mcp`
  const token = options.token?.trim() || '<在此填入令牌>'

  if (kind === 'stdio') {
    return JSON.stringify(
      {
        mcpServers: {
          spmusic: {
            command,
            args: ['mcp'],
          },
        },
      },
      null,
      2,
    )
  }

  if (kind === 'http') {
    const server: Record<string, unknown> = { url: mcpUrl }
    if (options.requireAuthToken !== false) {
      server.headers = { Authorization: `Bearer ${token}` }
    }
    return JSON.stringify({ mcpServers: { spmusic: server } }, null, 2)
  }

  if (!options.cliPath) return '播放器目录缺少 spm.exe。请使用同一版本的桌面端和 CLI。'
  // PowerShell literal paths also work for spaces, apostrophes and dollar signs.
  return [
    '# Dot 需要本机命令执行权限。其他客户端的 MCP 配置不会自动在 Dot 生效。',
    "$spm = '" + command.replaceAll("'", "''") + "'",
    '& $spm --no-launch --json status',
    '& $spm --no-launch --json search "歌曲关键词" --limit 20',
    '# 未找到时停止。多首时列出候选，等用户确认。以下命令逐条按需执行。',
    '# & $spm --no-launch --json play-track --path "已确认的 sourcePath"',
    '# & $spm --no-launch --json status',
    '# & $spm --no-launch --json pause',
    '# & $spm --no-launch --json status',
  ].join('\n')
}
