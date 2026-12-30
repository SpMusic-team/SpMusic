import { invoke, isTauri } from '@tauri-apps/api/core'
import {
  defaultAiControlSettings,
  type AiAuditEntry,
  type AiControlSettings,
  type AiControlSettingsPayload,
  type AiControlStatus,
} from '../model/aiControl'

export interface AiBridgeReplyPayload {
  requestId: string
  ok: boolean
  data?: unknown
  error?: { code: string; message: string }
}

function unavailableError(): Error {
  return new Error('「接入 AI 操作」仅在桌面应用中可用。')
}

export async function getAiControlSettings(): Promise<AiControlSettingsPayload> {
  if (!isTauri()) {
    return {
      settings: { ...defaultAiControlSettings, permissions: { ...defaultAiControlSettings.permissions } },
      token: '',
      tokenPreview: '桌面端可用',
    }
  }
  return invoke<AiControlSettingsPayload>('ai_control_get_settings')
}

export async function updateAiControlSettings(settings: AiControlSettings): Promise<AiControlSettingsPayload> {
  if (!isTauri()) throw unavailableError()
  return invoke<AiControlSettingsPayload>('ai_control_update_settings', { settings })
}

export async function getAiControlStatus(): Promise<AiControlStatus> {
  if (!isTauri()) {
    return {
      enabled: false,
      serverRunning: false,
      listeningPort: null,
      rpcUrl: null,
      mcpUrl: null,
      httpMcpEnabled: false,
      cliAndStdioEnabled: true,
      enabledPermissionCount: 0,
      totalPermissionCount: 13,
      runtimeFile: '',
      tokenFile: '',
      cliPath: null,
      lastError: null,
    }
  }
  return invoke<AiControlStatus>('ai_control_get_status')
}

export async function regenerateAiControlToken(): Promise<AiControlSettingsPayload> {
  if (!isTauri()) throw unavailableError()
  return invoke<AiControlSettingsPayload>('ai_control_regenerate_token')
}

export async function resetAiControlSettings(): Promise<AiControlSettingsPayload> {
  if (!isTauri()) throw unavailableError()
  return invoke<AiControlSettingsPayload>('ai_control_reset_settings')
}

export async function getAiControlAuditLog(): Promise<AiAuditEntry[]> {
  if (!isTauri()) return []
  return invoke<AiAuditEntry[]>('ai_control_get_audit_log')
}

export async function clearAiControlAuditLog(): Promise<void> {
  if (!isTauri()) return
  await invoke('ai_control_clear_audit_log')
}

export async function sendAiBridgeReply(reply: AiBridgeReplyPayload): Promise<void> {
  if (!isTauri()) return
  await invoke('ai_control_bridge_reply', { reply })
}
