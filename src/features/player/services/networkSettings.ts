import { invoke, isTauri } from '@tauri-apps/api/core'
import { useSyncExternalStore } from 'react'
import type { PreviewValues } from '../components/settingsPreferences'

export const defaultLyricsSearch = 'https://www.google.com/search?q=lyrics %ARTIST% %TITLE%'
const storageKey = 'spmusic.network.v1'
const timeout = '网络与串流/网络串流超时'
const buffer = '网络与串流/网络流缓冲区'
const agent = '网络与串流/串流请求标识'
const choices: Record<string, string[]> = {
  '网络与串流/播放记录同步': ['关闭', 'Last.fm', 'Libre.fm'],
  '网络与串流/同步门槛': ['播放一半', '播放 4 分钟', '先达到任一条件'],
  '专辑封面/封面自动下载': ['关闭', '仅非计量网络', '允许所有网络'],
  '歌词/未找到歌词时': ['不处理', '用默认浏览器搜索', '自定义搜索网址'],
}

export function validAgent(value: string) {
  return /^[ -~]{0,256}$/.test(value)
}

function selectNetworkValues(input: PreviewValues) {
  const values: PreviewValues = {}
  const seconds = input[timeout]
  const mb = input[buffer]
  const ua = input[agent]
  if (typeof seconds === 'number' && Number.isInteger(seconds) && seconds >= 0 && seconds <= 60) values[timeout] = seconds
  if (typeof mb === 'number' && mb >= .5 && mb <= 4) values[buffer] = Math.round(mb * 100) / 100
  if (typeof ua === 'string' && validAgent(ua)) values[agent] = ua.trim()
  for (const [key, options] of Object.entries(choices)) {
    const value = input[key]
    if (typeof value === 'string' && options.includes(value)) values[key] = value
  }
  for (const key of ['专辑封面/下载专辑封面', '专辑封面/下载艺术家图像', '专辑封面/优先使用已下载的专辑封面', '专辑封面/可按标题/文件名搜索']) {
    if (typeof input[key] === 'boolean') values[key] = input[key]
  }
  const url = input['歌词/自定义网址']
  if (typeof url === 'string') values['歌词/自定义网址'] = url
  return values
}

export function readNetworkValues(): PreviewValues {
  try {
    return selectNetworkValues(JSON.parse(localStorage.getItem(storageKey) ?? '{}'))
  } catch {
    return {}
  }
}

const changes = new EventTarget()
let snapshot: PreviewValues | undefined
function subscribe(listener: () => void) {
  changes.addEventListener('change', listener)
  return () => changes.removeEventListener('change', listener)
}
export function useNetworkValues() {
  return useSyncExternalStore(subscribe, () => snapshot ??= readNetworkValues())
}

let lastApplied = ''
let pending = Promise.resolve()
export function applyNetworkValues(values: PreviewValues) {
  if (!isTauri()) return Promise.resolve()
  const input = {
    timeoutSeconds: values[timeout] ?? 30,
    bufferHundredths: Math.round(Number(values[buffer] ?? 1) * 100),
    userAgent: values[agent] ?? '',
  }
  const key = JSON.stringify(input)
  pending = pending.catch(() => {}).then(async () => {
    if (lastApplied === key) return
    await invoke('network_configure', { input })
    lastApplied = key
  })
  return pending
}

export function saveNetworkValues(values: PreviewValues) {
  const selected = selectNetworkValues(values)
  localStorage.setItem(storageKey, JSON.stringify(selected))
  snapshot = selected
  changes.dispatchEvent(new Event('change'))
  return applyNetworkValues(selected)
}

export type Account = {name: string | null; pending: boolean}
export function scrobbleAccount(service: string, action: string, key?: string, secret?: string) {
  return invoke<Account>('scrobble_account', {service, action, key, secret})
}
