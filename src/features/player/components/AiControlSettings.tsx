import { useCallback, useEffect, useState } from 'react'
import { isTauri } from '@tauri-apps/api/core'
import { Copy, RefreshCw, RotateCcw, Trash2, TriangleAlert } from 'lucide-react'
import { toast } from 'sonner'
import {
  AI_CONTROL_MAX_PORT,
  AI_CONTROL_MIN_PORT,
  aiPermissionGroups,
  buildClientConfig,
  defaultAiControlSettings,
  isValidAiPort,
  type AiAuditEntry,
  type AiControlSettings,
  type AiControlStatus,
  type AiPermissionKey,
} from '../model/aiControl'
import {
  clearAiControlAuditLog,
  getAiControlAuditLog,
  getAiControlSettings,
  getAiControlStatus,
  regenerateAiControlToken,
  resetAiControlSettings,
  updateAiControlSettings,
} from '../services/aiControlCommands'
import { PressFeedbackButton } from './PressFeedbackButton'
import '../styles/player/settings-ai-control.css'

type SnippetTab = 'stdio' | 'http' | 'cli'

type Props = {
  active: boolean
  still: boolean
  onSaved: (title: string) => void
}

function formatTime(ms: number) {
  try {
    return new Date(ms).toLocaleTimeString('zh-CN', { hour12: false })
  } catch {
    return ''
  }
}

export function AiControlSettings({ active, still, onSaved }: Props) {
  const Button = still ? 'button' : PressFeedbackButton
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [settings, setSettings] = useState<AiControlSettings>(defaultAiControlSettings)
  const [token, setToken] = useState('')
  const [tokenPreview, setTokenPreview] = useState('')
  const [status, setStatus] = useState<AiControlStatus | null>(null)
  const [audit, setAudit] = useState<AiAuditEntry[]>([])
  const [portDraft, setPortDraft] = useState(String(defaultAiControlSettings.httpPort))
  const [portError, setPortError] = useState('')
  const [snippetTab, setSnippetTab] = useState<SnippetTab>('stdio')
  const desktop = isTauri()

  const refresh = useCallback(async () => {
    try {
      const [payload, nextStatus, nextAudit] = await Promise.all([
        getAiControlSettings(),
        getAiControlStatus(),
        getAiControlAuditLog(),
      ])
      setSettings(payload.settings)
      setToken(payload.token)
      setTokenPreview(payload.tokenPreview)
      setPortDraft(String(payload.settings.httpPort))
      setStatus(nextStatus)
      setAudit(nextAudit)
      setError('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!active) return
    let cancelled = false
    void Promise.all([
      getAiControlSettings(),
      getAiControlStatus(),
      getAiControlAuditLog(),
    ]).then(([payload, nextStatus, nextAudit]) => {
      if (cancelled) return
      setSettings(payload.settings)
      setToken(payload.token)
      setTokenPreview(payload.tokenPreview)
      setPortDraft(String(payload.settings.httpPort))
      setStatus(nextStatus)
      setAudit(nextAudit)
      setError('')
    }).catch((cause: unknown) => {
      if (!cancelled) setError(cause instanceof Error ? cause.message : String(cause))
    }).finally(() => {
      if (!cancelled) setLoading(false)
    })
    return () => { cancelled = true }
  }, [active])

  async function persist(next: AiControlSettings, title: string) {
    setSaving(true)
    setError('')
    try {
      const payload = await updateAiControlSettings(next)
      setSettings(payload.settings)
      setToken(payload.token)
      setTokenPreview(payload.tokenPreview)
      setPortDraft(String(payload.settings.httpPort))
      const nextStatus = await getAiControlStatus()
      setStatus(nextStatus)
      onSaved(title)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setSaving(false)
    }
  }

  function togglePermission(key: AiPermissionKey, label: string) {
    const next: AiControlSettings = {
      ...settings,
      permissions: {
        ...settings.permissions,
        [key]: !settings.permissions[key],
      },
    }
    void persist(next, label)
  }

  function applyPort() {
    const parsed = Number(portDraft.trim())
    if (!isValidAiPort(parsed)) {
      setPortError(`请输入 ${AI_CONTROL_MIN_PORT}–${AI_CONTROL_MAX_PORT} 之间的有效端口`)
      return
    }
    setPortError('')
    void persist({ ...settings, httpPort: parsed }, '本地服务端口')
  }

  async function copyText(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text)
      toast.success(`已复制${label}`)
    } catch {
      toast.error(`复制${label}失败，请手动选中复制`)
    }
  }

  async function handleRegenerateToken() {
    setSaving(true)
    try {
      const payload = await regenerateAiControlToken()
      setToken(payload.token)
      setTokenPreview(payload.tokenPreview)
      toast.success('已重新生成访问令牌')
      onSaved('访问令牌')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setSaving(false)
    }
  }

  async function handleReset() {
    setSaving(true)
    try {
      const payload = await resetAiControlSettings()
      setSettings(payload.settings)
      setToken(payload.token)
      setTokenPreview(payload.tokenPreview)
      setPortDraft(String(payload.settings.httpPort))
      setStatus(await getAiControlStatus())
      setPortError('')
      toast.success('已恢复默认 AI 操作设置')
      onSaved('恢复默认值')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setSaving(false)
    }
  }

  async function handleClearAudit() {
    try {
      await clearAiControlAuditLog()
      setAudit([])
      toast.success('已清空操作记录')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }

  const snippet = buildClientConfig(snippetTab, {
    cliPath: status?.cliPath,
    mcpUrl: status?.mcpUrl ?? `http://127.0.0.1:${settings.httpPort}/mcp`,
    token,
    requireAuthToken: settings.requireAuthToken,
  })
  const controlsDisabled = loading || saving || !desktop
  const subDisabled = controlsDisabled || !settings.enabled

  return <div className="ai-control-settings">
    {!desktop && <div className="appearance-hint"><aside>当前为浏览器预览模式；本地服务监听、令牌与 spm CLI 仅在桌面应用中生效。</aside></div>}
    {error && <div className="appearance-note" role="alert">{error}</div>}
    {status?.lastError && <div className="appearance-note" role="alert">{status.lastError}</div>}

    <div className="appearance-toggle" data-setting="启用 AI 操作">
      <Button
        className="appearance-line"
        role="switch"
        aria-checked={settings.enabled}
        disabled={controlsDisabled}
        onClick={() => void persist({ ...settings, enabled: !settings.enabled }, '启用 AI 操作')}
      >
        <span className="appearance-label">
          <span className="appearance-title">启用 AI 操作</span>
          <small>允许本机 spm CLI、MCP 客户端或 Computer Use 工具控制 SpMusic</small>
        </span>
        <i />
      </Button>
    </div>

    <div className="ai-control-status-card" role="status" aria-live="polite">
      <div className="ai-control-status-head">
        <span className="ai-control-badge" data-running={Boolean(status?.serverRunning)}>
          {status?.serverRunning ? '本地服务运行中' : settings.enabled ? '本地服务未监听' : '已关闭'}
        </span>
        <span className="ai-control-status-meta">
          已开启权限：{status ? `${status.enabledPermissionCount} / ${status.totalPermissionCount}` : '—'}
        </span>
      </div>
      <div className="ai-control-status-meta">
        地址：{status?.rpcUrl ?? `http://127.0.0.1:${settings.httpPort}/rpc`}
      </div>
      {settings.httpMcpEnabled && (
        <div className="ai-control-status-meta">
          MCP HTTP：{status?.mcpUrl ?? `http://127.0.0.1:${settings.httpPort}/mcp`}
        </div>
      )}
      <div className="ai-control-status-meta">
        令牌：{tokenPreview || '—'}
      </div>
      <div className="ai-control-inline-row">
        <button type="button" className="ai-control-btn" disabled={!token} onClick={() => void copyText(token, '访问令牌')}>
          <Copy size={15} aria-hidden />复制令牌
        </button>
        <button type="button" className="ai-control-btn" disabled={controlsDisabled} onClick={() => void handleRegenerateToken()}>
          <RefreshCw size={15} aria-hidden />重置令牌
        </button>
      </div>
    </div>

    <div className="appearance-heading"><h3>接入方式与连接</h3></div>

    <div className="appearance-toggle" data-setting="允许 CLI 与 MCP (Stdio)">
      <Button
        className="appearance-line"
        role="switch"
        aria-checked={settings.cliAndStdioEnabled}
        disabled={subDisabled}
        onClick={() => void persist({ ...settings, cliAndStdioEnabled: !settings.cliAndStdioEnabled }, '允许 CLI 与 MCP (Stdio)')}
      >
        <span className="appearance-label">
          <span className="appearance-title">允许 CLI 与 MCP (Stdio)</span>
          <small>供 spm 命令行、Codex、Claude Desktop、Cursor 等本地进程接入</small>
        </span>
        <i />
      </Button>
    </div>

    <div className="appearance-toggle" data-setting="启用本地 HTTP MCP 服务">
      <Button
        className="appearance-line"
        role="switch"
        aria-checked={settings.httpMcpEnabled}
        disabled={subDisabled}
        onClick={() => void persist({ ...settings, httpMcpEnabled: !settings.httpMcpEnabled }, '启用本地 HTTP MCP 服务')}
      >
        <span className="appearance-label">
          <span className="appearance-title">启用本地 HTTP MCP 服务</span>
          <small>开启 Streamable HTTP 端点（仅监听 127.0.0.1，校验 Origin 防跨站请求）</small>
        </span>
        <i />
      </Button>
    </div>

    <div className="appearance-choice" data-setting="本地服务端口">
      <div className="appearance-title">本地服务端口</div>
      <small>仅本机回环监听，范围 {AI_CONTROL_MIN_PORT}–{AI_CONTROL_MAX_PORT}</small>
      <div className="ai-control-inline-row">
        <input
          className="ai-control-port-input"
          aria-label="本地服务端口"
          aria-invalid={Boolean(portError)}
          inputMode="numeric"
          disabled={subDisabled}
          value={portDraft}
          onChange={(event) => {
            setPortDraft(event.target.value)
            setPortError('')
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) applyPort()
          }}
        />
        <button type="button" className="ai-control-btn" disabled={subDisabled} onClick={applyPort}>
          应用端口
        </button>
      </div>
      {portError && <small role="alert">{portError}</small>}
    </div>

    <div className="appearance-toggle" data-setting="CLI 自动启动播放器">
      <Button
        className="appearance-line"
        role="switch"
        aria-checked={settings.autoLaunchApp}
        disabled={subDisabled}
        onClick={() => void persist({ ...settings, autoLaunchApp: !settings.autoLaunchApp }, 'CLI 自动启动播放器')}
      >
        <span className="appearance-label">
          <span className="appearance-title">CLI 自动启动播放器</span>
          <small>当 SpMusic 未运行时，允许 spm 自动拉起桌面端并等待就绪</small>
        </span>
        <i />
      </Button>
    </div>

    <div className="appearance-toggle" data-setting="要求 Bearer 令牌鉴权">
      <Button
        className="appearance-line"
        role="switch"
        aria-checked={settings.requireAuthToken}
        disabled={subDisabled}
        onClick={() => void persist({ ...settings, requireAuthToken: !settings.requireAuthToken }, '要求 Bearer 令牌鉴权')}
      >
        <span className="appearance-label">
          <span className="appearance-title">要求 Bearer 令牌鉴权</span>
          <small>推荐保持开启，防止本机其他未授权程序发送控制请求</small>
        </span>
        <i />
      </Button>
    </div>

    {aiPermissionGroups.map((group) => (
      <div key={group.id}>
        <div className="appearance-heading"><h3>{group.title}</h3></div>
        {group.warning && (
          <div className="appearance-warning">
            <TriangleAlert aria-hidden />
            {group.warning}
          </div>
        )}
        {group.items.map((item) => (
          <div className="appearance-toggle" key={item.key} data-setting={item.label}>
            <Button
              className="appearance-line"
              role="switch"
              aria-checked={settings.permissions[item.key]}
              disabled={subDisabled}
              onClick={() => togglePermission(item.key, item.label)}
            >
              <span className="appearance-label">
                <span className="appearance-title">
                  {item.label}
                  {item.highRisk && <span className="ai-control-danger-badge">高风险</span>}
                </span>
                <small>{item.description}</small>
              </span>
              <i />
            </Button>
          </div>
        ))}
      </div>
    ))}

    <div className="appearance-heading"><h3>客户端快速配置</h3></div>
    <div className="appearance-choice" data-setting="客户端配置模板">
      <div role="group" aria-label="客户端配置模板">
        <button type="button" aria-pressed={snippetTab === 'stdio'} onClick={() => setSnippetTab('stdio')}>MCP (Stdio)</button>
        <button type="button" aria-pressed={snippetTab === 'http'} onClick={() => setSnippetTab('http')}>MCP (HTTP)</button>
        <button type="button" aria-pressed={snippetTab === 'cli'} onClick={() => setSnippetTab('cli')}>CLI / Agent</button>
      </div>
      <pre className="ai-control-snippet">{snippet}</pre>
      <div className="ai-control-inline-row">
        <button type="button" className="ai-control-btn" onClick={() => void copyText(snippet, '配置内容')}>
          <Copy size={15} aria-hidden />一键复制配置
        </button>
      </div>
    </div>

    <div className="appearance-heading"><h3>最近 AI 操作记录</h3></div>
    <div className="ai-control-inline-row">
      <button type="button" className="ai-control-btn" disabled={!desktop} onClick={() => void refresh()}>
        <RefreshCw size={15} aria-hidden />刷新记录
      </button>
      <button type="button" className="ai-control-btn" disabled={!desktop || !audit.length} onClick={() => void handleClearAudit()}>
        <Trash2 size={15} aria-hidden />清空记录
      </button>
    </div>
    {!audit.length
      ? <div className="appearance-note">暂无 AI 操作记录</div>
      : <div className="ai-control-audit-list">
        {audit.slice(0, 15).map((entry) => (
          <div className="ai-control-audit-row" key={entry.id}>
            <div className="ai-control-audit-top">
              <span>{entry.action}</span>
              <span className={entry.ok ? 'ai-control-audit-ok' : 'ai-control-audit-err'}>
                {entry.source} · {entry.ok ? '成功' : '已拦截/失败'}
              </span>
            </div>
            <small>{formatTime(entry.timestampMs)} · {entry.summary}</small>
          </div>
        ))}
      </div>}

    <div className="ai-control-inline-row" style={{ marginTop: '12px' }}>
      <button type="button" className="ai-control-btn" disabled={controlsDisabled} onClick={() => void handleReset()}>
        <RotateCcw size={15} aria-hidden />恢复默认值
      </button>
    </div>
  </div>
}
