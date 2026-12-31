import assert from 'node:assert/strict'
import test from 'node:test'
import {
  APP_DISPLAY_VERSION,
  formatByteSize,
  formatUpdateChannelLabel,
  formatUpdateError,
} from './appUpdaterModel.ts'

test('detects preview and stable channels from version string', () => {
  assert.match(APP_DISPLAY_VERSION, /^0\.1\.0-preview\./)
  assert.equal(formatUpdateChannelLabel('0.1.0-preview.1'), '预览版 (Preview)')
  assert.equal(formatUpdateChannelLabel('0.1.0-beta.2'), '公测版 (Beta)')
  assert.equal(formatUpdateChannelLabel('1.0.0'), '正式版 (Stable)')
})

test('formats common updater errors into clear Chinese messages', () => {
  assert.match(formatUpdateError(new Error('HTTP 404 Not Found')), /更新清单/)
  assert.match(formatUpdateError(new Error('error sending request for url')), /无法连接更新服务器/)
  assert.match(formatUpdateError(new Error('invalid minisign signature')), /签名校验未通过/)
})

test('formats byte sizes cleanly', () => {
  assert.equal(formatByteSize(0), '0 B')
  assert.equal(formatByteSize(512), '512 B')
  assert.equal(formatByteSize(2048), '2.0 KB')
  assert.equal(formatByteSize(5 * 1024 * 1024), '5.0 MB')
})
