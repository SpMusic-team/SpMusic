import type { LocalePack, LocalePatternRule } from '../types.ts'
import { enCoreExact } from './enCore.ts'
import { enSettingsExact } from './enSettings.ts'

const enPatterns: readonly LocalePatternRule[] = [
  { pattern: /^发现新版本\s+v(.+)$/, replace: (_m, v) => `Update available: v${v}` },
  { pattern: /^下载中\s+(\d+%)\s*（(.+)）$/, replace: (_m, pct, size) => `Downloading ${pct} (${size})` },
  { pattern: /^下载中（(.+)）$/, replace: (_m, size) => `Downloading (${size})` },
  { pattern: /^已清理\s+(.+)\s+缓存$/, replace: (_m, size) => `Cleared ${size} of cache` },
  { pattern: /^数据\s+(.+)$/, replace: (_m, size) => `Data ${size}` },
  { pattern: /^已选择\s+(\d+)\s+个文件夹$/, replace: (_m, n) => `${n} folder${n === '1' ? '' : 's'} selected` },
  { pattern: /^已选\s+(\d+)\s+项$/, replace: (_m, n) => `${n} selected` },
  { pattern: /^(\d+)\s+首$/, replace: (_m, n) => `${n} track${n === '1' ? '' : 's'}` },
  { pattern: /^(\d+)\s+项$/, replace: (_m, n) => `${n} item${n === '1' ? '' : 's'}` },
  { pattern: /^已读取\s+(\d+)\s*\/\s*(\d+)\s+首$/, replace: (_m, a, b) => `Loaded ${a} / ${b} tracks` },
  { pattern: /^SPMusic 桌面版 · (.+)$/, replace: (_m, v) => `SPMusic Desktop · ${v}` },
  { pattern: /^偏移\s+([+-]?\d+(?:\.\d+)?s)$/, replace: (_m, val) => `Offset ${val}` },
  { pattern: /^减小字号（当前\s+(\d+px)）$/, replace: (_m, px) => `Decrease font size (${px})` },
  { pattern: /^增大字号（当前\s+(\d+px)）$/, replace: (_m, px) => `Increase font size (${px})` },
  { pattern: /^提前 0\.5 秒（当前\s+([^）]+)）$/, replace: (_m, val) => `Shift -0.5s (${val})` },
  { pattern: /^延后 0\.5 秒（当前\s+([^）]+)）$/, replace: (_m, val) => `Shift +0.5s (${val})` },
  { pattern: /^配色：(.+)（点击切换）$/, replace: (_m, label) => `Color: ${enCoreExact[label] ?? label} (click to switch)` },
  { pattern: /^底板：(.+)（点击切换）$/, replace: (_m, label) => `Background: ${enCoreExact[label] ?? label} (click to switch)` },
  { pattern: /^(\d+)\s*秒$/, replace: (_m, n) => `${n}s` },
  { pattern: /^已加载：(.+)$/, replace: (_m, name) => `Loaded: ${name}` },
  { pattern: /^真实播放中：(.+)$/, replace: (_m, name) => `Playing: ${name}` },
  { pattern: /^已暂停：(.+)$/, replace: (_m, name) => `Paused: ${name}` },
  { pattern: /^已停止：(.+)$/, replace: (_m, name) => `Stopped: ${name}` },
  { pattern: /^播放结束：(.+)$/, replace: (_m, name) => `Ended: ${name}` },
]

export const enLocalePack: LocalePack = {
  code: 'en',
  nativeName: 'English',
  displayName: '英语',
  matchPrefixes: ['en'],
  exact: {
    ...enCoreExact,
    ...enSettingsExact,
  },
  patterns: enPatterns,
}
