import assert from 'node:assert/strict'
import test from 'node:test'
import {
  aiPermissionGroups,
  buildClientConfig,
  defaultAiControlPermissions,
  defaultAiControlSettings,
  isValidAiPort,
} from './aiControl.ts'

test('default settings disable master switch and high-risk write permissions', () => {
  assert.equal(defaultAiControlSettings.enabled, false)
  assert.equal(defaultAiControlSettings.cliAndStdioEnabled, true)
  assert.equal(defaultAiControlSettings.httpMcpEnabled, false)
  assert.equal(defaultAiControlPermissions.readStatus, true)
  assert.equal(defaultAiControlPermissions.controlPlayback, true)
  assert.equal(defaultAiControlPermissions.manageFolders, false)
  assert.equal(defaultAiControlPermissions.writeTags, false)
  assert.equal(defaultAiControlPermissions.embedLyrics, false)
  assert.equal(defaultAiControlPermissions.deleteFiles, false)
})

test('permission groups cover all 13 permissions without duplicates', () => {
  const keys = aiPermissionGroups.flatMap((group) => group.items.map((item) => item.key))
  assert.equal(keys.length, 13)
  assert.equal(new Set(keys).size, 13)
  for (const key of Object.keys(defaultAiControlPermissions)) {
    assert.ok(keys.includes(key as keyof typeof defaultAiControlPermissions))
  }
})

test('port validation enforces loopback safe range', () => {
  assert.equal(isValidAiPort(1024), true)
  assert.equal(isValidAiPort(19268), true)
  assert.equal(isValidAiPort(65535), true)
  assert.equal(isValidAiPort(80), false)
  assert.equal(isValidAiPort(70000), false)
  assert.equal(isValidAiPort(19268.5), false)
})

test('buildClientConfig generates stdio, http and cli snippets', () => {
  const stdio = JSON.parse(buildClientConfig('stdio', { cliPath: 'D:\\SpMusic\\spm.exe' }))
  assert.equal(stdio.mcpServers.spmusic.command, 'D:\\SpMusic\\spm.exe')
  assert.deepEqual(stdio.mcpServers.spmusic.args, ['mcp'])

  const http = JSON.parse(
    buildClientConfig('http', {
      mcpUrl: 'http://127.0.0.1:19268/mcp',
      token: 'secret-token',
      requireAuthToken: true,
    }),
  )
  assert.equal(http.mcpServers.spmusic.url, 'http://127.0.0.1:19268/mcp')
  assert.equal(http.mcpServers.spmusic.headers.Authorization, 'Bearer secret-token')

  const cli = buildClientConfig('cli', { cliPath: 'spm' })
  assert.ok(cli.includes('& $spm --no-launch --json status'))
  assert.ok(cli.includes('play-track --path'))
  assert.ok(!cli.includes('codex mcp add'))
  assert.match(buildClientConfig('cli', {}), /缺少 spm.exe/)
  const dot = buildClientConfig('cli', { cliPath: "D:\\Dot's Music\\spm.exe", token: 'never-print' })
  assert.ok(dot.includes("Dot''s Music"))
  assert.ok(!dot.includes('never-print'))
})
