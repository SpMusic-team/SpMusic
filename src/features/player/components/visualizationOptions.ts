import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { toast } from 'sonner'
import { libraryPreferences, subscribeLibrary } from '../model/libraryPreferences'
import { visualizationPages } from './visualizationPages'
import { driverFor } from './audioPages'
import type { PreviewValues } from './settingsPreferences'
import { immersive, presets, storageKey, type Preset } from './spectrum'

export function visualizationOptions(values: PreviewValues, deviceName = '') {
  const value = (name: string) => {
    const key = '可视化/' + name
    const row = visualizationPages.可视化.find(item => item.id === key || item.title === name)
    if (!row) return undefined
    const stored = values[key]
    if (row.range && typeof stored === 'number') return Math.max(row.range[0], Math.min(row.range[1], stored))
    if (row.options && !row.options.includes(String(stored))) return row.initial
    return typeof stored === typeof row.initial ? stored : row.initial
  }
  const device = /bluetooth|蓝牙|airpods|a2dp/i.test(deviceName) ? '蓝牙'
    : /usb|dac/i.test(deviceName) ? 'USB DAC'
    : /headphone|headset|耳机/i.test(deviceName) ? '有线耳机'
    : /speaker|扬声器/i.test(deviceName) ? '扬声器' : deviceName ? '其他输出设备' : '系统默认'
  const delay = (name: string) => values[name+'/'+driverFor(name,values)+'/可视化、歌词时延']
  return {
    delay: Math.min(2500,Math.max(0,Number(delay(device) ?? delay('系统默认')) || 0)),
    wake: values['行为/防止显示器休眠'],
    equalizer: String(value('均衡器屏幕频谱')),
    library: !!value('媒体库界面的可视化'),
    interval: Number(value('预设间隔')) * 1000,
    panel: !!value('显示顶部可视化面板'),
    panelOpacity: Number(value('顶部可视化面板透明度')) / 100,
    controlsOpacity: Number(value('半透明界面透明度')) / 100,
    timeout: Number(value('用户界面超时')),
    cover: !!value('显示专辑封面'),
    firstTap: !!value('首次点击只显示控件'),
    trackOpacity: Number(value('音轨相关界面不透明度')) / 100,
    autoHide: !!value('全屏自动隐藏控件'),
    confine: !!value('半透明界面下的柱状频谱可视化'),
    hd: !!value('高清显示'),
    crop: !!value('裁剪比率'),
    fps: parseInt(String(value('帧率限制'))) || 0,
    strict: !!value('严格'),
    hideDisliked: !!value('隐藏不喜欢的预设'),
    bars: !!value('柱状频谱/内建预设'),
    effects: !!value('内建预设值'),
  }
}
export type VisualizationOptions = ReturnType<typeof visualizationOptions>
export function useVisualizationOptions(device?: string) {
  const values = useSyncExternalStore(subscribeLibrary,libraryPreferences)
  return useMemo(() => visualizationOptions(values,device), [values,device])
}

type Catalog = { folder: string, items: { name: string, text: string }[], skipped: number }
const empty: Catalog = {folder:'',items:[],skipped:0}
let catalog = empty
let loaded = !isTauri()
let pending: Promise<void> | undefined
const listeners = new Set<() => void>()
function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
function snapshot() { return catalog }
export function usePresetCatalog(enabled = true) {
  const data = useSyncExternalStore(subscribe,snapshot)
  useEffect(() => {
    if (enabled && !loaded && !pending && isTauri()) void refreshPresets('load')
  },[enabled])
  return data
}

export async function refreshPresets(action: 'load'|'folder'|'clear'|'scan'|'full') {
  let status = ''
  while (pending) await pending
  pending = (async () => {
    try {
      const result = action === 'load' ? await invoke<Catalog>('visualization_presets')
        : action === 'folder' || action === 'clear' ? await invoke<Catalog | null>('visualization_folder',{clear:action==='clear'})
        : await invoke<Catalog>('visualization_scan',{full:action==='full'})
      if (!result) return
      catalog = result
      loaded = true
      listeners.forEach(fn => fn())
      if (action !== 'load') {
        const message = result.folder ? '已索引 ' + result.items.length + ' 个外部预设' : '当前仅使用内置预设'
        status = result.skipped ? message + '，跳过 ' + result.skipped + ' 个无效或过大的文件' : message
      }
    } catch (error) {
      status = '读取可视化预设失败：' + String(error)
      if (action !== 'scan' && action !== 'full') toast.error(status)
      if (!loaded) {
        loaded = true
        catalog = { ...empty }
        listeners.forEach(fn => fn())
      }
    }
  })()
  await pending
  pending = undefined
  return status
}

export function useAvailablePresets(options: VisualizationOptions) {
  const data = usePresetCatalog()
  return useMemo(() => {
    if (data === empty && !loaded) return null
    const available: Preset[] = presets.filter(p => immersive(p) ? options.effects : options.bars)
    for (const item of data.items) {
      available.push({name:'milk:'+item.name, label:item.name.replace(/\.milk$/i,''), count:48, milk:item.text})
    }
    return available
  },[data,options.bars,options.effects])
}

export function clearPresetRatings(effects: boolean) {
  const names = new Set<string>(presets.filter(p => immersive(p) === effects).map(p => p.name))
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? '{}')
    for (const key of ['likes','dislikes']) {
      if (Array.isArray(saved[key])) saved[key] = saved[key].filter((name:string) => !names.has(name))
    }
    localStorage.setItem(storageKey,JSON.stringify(saved))
  } catch { toast.error('无法清除预设评价') }
}

export function useScreenWakeLock(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return
    if (typeof navigator === 'undefined' || !navigator.wakeLock?.request) return
    let disposed = false
    let lock: WakeLockSentinel | undefined
    async function acquire() {
      if (document.hidden || (lock && !lock.released)) return
      try {
        const next = await navigator.wakeLock.request('screen')
        if (disposed || document.hidden) await next.release()
        else lock = next
      } catch { if (!disposed) toast.error('无法保持屏幕常亮，请检查系统电源设置',{id:'visualization-wake'}) }
    }
    void acquire()
    document.addEventListener('visibilitychange',acquire)
    return () => {
      disposed = true
      document.removeEventListener('visibilitychange',acquire)
      void lock?.release()
    }
  },[enabled])
}
