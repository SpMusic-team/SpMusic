import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { openSettingsPage } from './settingsTestHelpers.mjs'

const { chromium } = createRequire(import.meta.url)(process.env.SPMUSIC_PLAYWRIGHT || 'playwright')
const origin = process.env.SPMUSIC_TEST_ORIGIN || 'http://127.0.0.1:5173'
const browser = await chromium.launch({ channel: 'msedge' })
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 }, reducedMotion: 'reduce', colorScheme: 'light' })
  page.setDefaultTimeout(15000)
  page.setDefaultNavigationTimeout(60000)

  await page.addInitScript(() => {
    const defaults = {
      enabled: false,
      cliAndStdioEnabled: true,
      httpMcpEnabled: false,
      httpPort: 19268,
      autoLaunchApp: true,
      requireAuthToken: true,
      permissions: {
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
      },
    }
    const state = {
      settings: structuredClone(defaults),
      token: 'a'.repeat(64),
      audit: [
        {
          id: 1,
          timestampMs: Date.now(),
          source: 'mcp-stdio',
          action: 'status.get',
          permission: 'readStatus',
          ok: true,
          summary: '执行成功',
        },
      ],
    }
    const countEnabled = () => Object.values(state.settings.permissions).filter(Boolean).length
    const statusOf = () => ({
      enabled: state.settings.enabled,
      serverRunning: state.settings.enabled && (state.settings.cliAndStdioEnabled || state.settings.httpMcpEnabled),
      listeningPort: state.settings.enabled ? state.settings.httpPort : null,
      rpcUrl: state.settings.enabled ? `http://127.0.0.1:${state.settings.httpPort}/rpc` : null,
      mcpUrl: state.settings.enabled ? `http://127.0.0.1:${state.settings.httpPort}/mcp` : null,
      httpMcpEnabled: state.settings.httpMcpEnabled,
      cliAndStdioEnabled: state.settings.cliAndStdioEnabled,
      enabledPermissionCount: countEnabled(),
      totalPermissionCount: 13,
      runtimeFile: 'C:\\Users\\demo\\ai-control-runtime.json',
      tokenFile: 'C:\\Users\\demo\\ai-control-token',
      cliPath: 'D:\\SpMusic\\spm.exe',
      lastError: null,
    })
    const payload = () => ({
      settings: structuredClone(state.settings),
      token: state.token,
      tokenPreview: `${state.token.slice(0, 6)}••••${state.token.slice(-4)}`,
    })
    window.isTauri = true
    window.__TAURI_INTERNALS__ = {
      metadata: {
        currentWindow: { label: 'main' },
        currentWebview: { label: 'main', windowLabel: 'main' },
      },
      transformCallback: () => 1,
      unregisterCallback: () => {},
      convertFileSrc: (value) => value,
      invoke: async (command, args = {}) => {
        if (command === 'ai_control_get_settings') return payload()
        if (command === 'ai_control_update_settings') {
          state.settings = structuredClone(args.settings)
          return payload()
        }
        if (command === 'ai_control_get_status') return statusOf()
        if (command === 'ai_control_regenerate_token') {
          state.token = 'b'.repeat(64)
          return payload()
        }
        if (command === 'ai_control_reset_settings') {
          state.settings = structuredClone(defaults)
          return payload()
        }
        if (command === 'ai_control_get_audit_log') return state.audit.slice()
        if (command === 'ai_control_clear_audit_log') {
          state.audit = []
          return null
        }
        if (command === 'library_get_folders') return { roots: [] }
        if (command === 'library_get_playlists') return []
        if (command === 'library_get_streams') return { directoryPath: '', directoryName: '流', sourceKind: 'stream', sourcePath: 'streams://', tracks: [] }
        if (command === 'window_close_behavior_get') return { closeBehavior: 'minimizeToTray', trayAvailable: true }
        if (command === 'audio_get_state') return { phase: 'idle', positionMs: 0, durationMs: null, volume: 0.7, generation: 0, playbackRate: 1 }
        if (command === 'audio_get_current_track') return null
        if (command === 'audio_get_output_info') return null
        if (command === 'global_shortcuts_get_settings') return { bindings: { previous: '', next: '', volumeUp: '', volumeDown: '', togglePlayback: '' }, issues: [], suspended: false }
        return null
      },
    }
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
      unregisterListener: () => {},
    }
  })

  await page.goto(origin)
  const pane = await openSettingsPage(page, '行为', '接入 AI 操作')

  const masterSwitch = pane.getByRole('switch', { name: /启用 AI 操作/ })
  await masterSwitch.waitFor({ state: 'visible' })
  assert.equal(await masterSwitch.getAttribute('aria-checked'), 'false')

  const deleteSwitch = pane.getByRole('switch', { name: /删除本地音乐文件/ })
  assert.equal(await deleteSwitch.getAttribute('aria-checked'), 'false')
  assert.equal(await deleteSwitch.isDisabled(), true)

  await masterSwitch.click()
  assert.equal(await masterSwitch.getAttribute('aria-checked'), 'true')
  assert.equal(await deleteSwitch.isDisabled(), false)
  await pane.getByText('本地服务运行中').waitFor({ state: 'visible' })

  const httpSwitch = pane.getByRole('switch', { name: /启用本地 HTTP MCP 服务/ })
  await httpSwitch.click()
  assert.equal(await httpSwitch.getAttribute('aria-checked'), 'true')

  const portInput = pane.getByRole('textbox', { name: '本地服务端口' })
  await portInput.fill('80')
  await pane.getByRole('button', { name: '应用端口' }).click()
  await pane.getByText('请输入 1024–65535 之间的有效端口').waitFor({ state: 'visible' })

  await portInput.fill('19500')
  await pane.getByRole('button', { name: '应用端口' }).click()
  await pane.getByText('http://127.0.0.1:19500/mcp').first().waitFor({ state: 'visible' })

  await deleteSwitch.click()
  assert.equal(await deleteSwitch.getAttribute('aria-checked'), 'true')

  await pane.getByRole('button', { name: 'CLI / Dot / Agent' }).click()
  const dot = await pane.locator('.ai-control-snippet').textContent()
  assert.ok(dot.includes("D:\\SpMusic\\spm.exe") && dot.includes('--no-launch --json status'))
  assert.ok(!dot.includes('Bearer') && !dot.includes('codex mcp add'))
  await pane.getByRole('button', { name: 'MCP (HTTP)' }).click()
  const snippetText = await pane.locator('.ai-control-snippet').textContent()
  assert.ok(snippetText?.includes('http://127.0.0.1:19500/mcp'))

  await pane.getByText('status.get').waitFor({ state: 'visible' })
  await pane.getByRole('button', { name: '清空记录' }).click()
  await pane.getByText('暂无 AI 操作记录').waitFor({ state: 'visible' })

  await pane.getByRole('button', { name: '搜索设置' }).click()
  const searchInput = page.locator('.settings-search input')
  await searchInput.fill('MCP')
  await page.locator('.settings-search').getByText('接入 AI 操作', { exact: true }).first().waitFor({ state: 'visible' })
} finally {
  await browser.close()
}
