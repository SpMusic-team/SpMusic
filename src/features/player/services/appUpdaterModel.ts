import packageJson from '../../../../package.json' with { type: 'json' }

export const APP_DISPLAY_VERSION = packageJson.version
export const APP_RELEASES_URL = 'https://github.com/SpMusic-team/SpMusic/releases'

export function formatUpdateChannelLabel(version: string): string {
  const normalized = version.trim().toLowerCase()
  if (normalized.includes('-preview')) return '预览版 (Preview)'
  if (normalized.includes('-beta')) return '公测版 (Beta)'
  if (normalized.includes('-alpha')) return '内测版 (Alpha)'
  if (normalized.includes('-rc')) return '候选版 (RC)'
  return '正式版 (Stable)'
}

export function formatUpdateError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error ?? '')
  const trimmed = raw.trim()
  if (!trimmed) return '检查更新失败，请稍后重试'
  const lower = trimmed.toLowerCase()
  if (lower.includes('404') || lower.includes('not found')) {
    return '暂未找到远端更新清单，请稍后再试或前往 GitHub Releases 查看'
  }
  if (
    lower.includes('network')
    || lower.includes('dns')
    || lower.includes('timed out')
    || lower.includes('timeout')
    || lower.includes('connection')
    || lower.includes('failed to fetch')
    || lower.includes('error sending request')
  ) {
    return '无法连接更新服务器，请检查网络或代理设置'
  }
  if (lower.includes('signature') || lower.includes('minisign') || lower.includes('pubkey')) {
    return '更新包签名校验未通过，已自动中止安装'
  }
  return trimmed
}

export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${Math.round(bytes)} B`
  const kb = bytes / 1024
  if (kb < 1024) return `${kb.toFixed(1)} KB`
  const mb = kb / 1024
  return `${mb.toFixed(1)} MB`
}
