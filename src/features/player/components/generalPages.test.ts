import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { generalPages } from './generalPages.ts'

test('general settings page hosts unique window, startup, and update entries without duplicating root/about items', () => {
  const general = generalPages['通用']
  assert.ok(general, '通用 page should exist')
  const titles = general.map(item => item.title)
  assert.ok(titles.includes('语言'))
  assert.ok(titles.includes('启动页面'))
  assert.ok(titles.includes('开机自启动'))
  assert.ok(titles.includes('关闭窗口时'))
  assert.ok(titles.includes('启动与恢复'))
  assert.ok(titles.includes('检查更新'))
  assert.ok(titles.includes('应用目录'))
  assert.ok(titles.includes('清理缓存'))
  assert.ok(!titles.includes('导出设置/数据'))
  assert.ok(!titles.includes('导入设置/数据'))

  const trayIcon = general.find(item => item.title === '托盘图标')
  const wakeLock = general.find(item => item.title === '防止显示器休眠')
  assert.equal(trayIcon?.id, '行为/托盘图标')
  assert.equal(wakeLock?.id, '行为/防止显示器休眠')
  assert.ok(generalPages['启动与恢复']?.length)

  const behaviorSource = fs.readFileSync(
    path.resolve('src/features/player/components/behaviorPages.ts'),
    'utf8',
  )
  assert.ok(behaviorSource.includes("link('通知'"))
  assert.ok(behaviorSource.includes("link('系统媒体控制'"))
  assert.ok(behaviorSource.includes("link('全局快捷键'"))
  assert.ok(behaviorSource.includes("link('接入 AI 操作'"))
  assert.ok(!behaviorSource.includes("choice('托盘图标'"))
  assert.ok(!behaviorSource.includes("choice('防止显示器休眠'"))

  const additionalSource = fs.readFileSync(
    path.resolve('src/features/player/components/additionalSettingsPages.ts'),
    'utf8',
  )
  assert.ok(!additionalSource.includes('appUpdateDialog'))

  // Guard against circular navigation loops removed in P1 IA cleanup.
  assert.ok(!generalPages['启动与恢复']?.some(item => item.title === '启动页面'))
  assert.ok(titles.includes('主菜单中显示设置'))
  const notifyBlock = behaviorSource.slice(behaviorSource.indexOf('通知:'))
  assert.ok(!notifyBlock.slice(0, notifyBlock.indexOf('全局快捷键:')).includes("link('系统媒体控制'"))
})
