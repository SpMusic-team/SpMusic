type RuntimeDiagnosticError = {
  time: string
  source: 'error' | 'unhandledrejection'
  message: string
}

const MAX_ENTRIES = 50
const errors: RuntimeDiagnosticError[] = []
let installed = false

function formatReason(reason: unknown): string {
  if (reason instanceof Error) {
    return reason.stack ? `${reason.message}\n${reason.stack.split('\n').slice(0, 4).join('\n')}` : reason.message
  }
  if (typeof reason === 'string') return reason
  try {
    return JSON.stringify(reason)
  } catch {
    return String(reason)
  }
}

function pushError(source: RuntimeDiagnosticError['source'], message: string) {
  const trimmed = message.trim()
  if (!trimmed) return
  errors.push({
    time: new Date().toISOString(),
    source,
    message: trimmed.slice(0, 600),
  })
  if (errors.length > MAX_ENTRIES) {
    errors.splice(0, errors.length - MAX_ENTRIES)
  }
}

export function installRuntimeDiagnostics() {
  if (installed || typeof window === 'undefined') return
  installed = true
  window.addEventListener('error', event => {
    const detail = event.error ? formatReason(event.error) : event.message || 'Unknown error'
    const location = event.filename ? ` (${event.filename}:${event.lineno}:${event.colno})` : ''
    pushError('error', `${detail}${location}`)
  })
  window.addEventListener('unhandledrejection', event => {
    pushError('unhandledrejection', formatReason(event.reason))
  })
}

export function getRuntimeDiagnosticErrors(): readonly RuntimeDiagnosticError[] {
  return errors
}
