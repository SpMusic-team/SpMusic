import type { PreviewValues } from '../components/settingsPreferences'
import { persistWithIdentity, songForPath } from './songIdentity.ts'

const key = 'spmusic.library.preferences.v1'
const positions = 'spmusic.library.positions.v1'
const listeners = new Set<() => void>()
export function subscribeLibrary(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
function read(name: string) {
  try {
    const parsed = JSON.parse(localStorage.getItem(name) ?? '{}')
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed
  } catch { /* Optional local cache. */ }
  return {}
}
function select(values: PreviewValues) {
  return Object.fromEntries(Object.entries(values).filter(([name, value]) =>
    name !== '专辑封面/高分辨率' && (/^(手势操作|可视化|媒体库|列表|搜索|队列|播放列表|随机播放|扫描器|专辑封面|背景|系统媒体控制|通知|耳机与设备)\//.test(name)
      || /^(外观\/(窗口布局|曲目副标题)|皮肤\/(封面边缘|加粗曲目标题|文本背景|进度条样式)|播放器界面\/(专辑封面动画|长文本动画显示|自定义播放按钮|评价类型)|歌词\/(桌面歌词按钮|显示歌词译文))$/.test(name)
      || (name === '播放器界面/封面弹窗动画' && typeof value === 'boolean')
      || name === '行为/防止显示器休眠'
      || (name === '行为/托盘图标' && ['默认', '浅色', '深色'].includes(String(value)))
      || (typeof value === 'boolean' && /^启动与恢复\/(启动时恢复播放|从托盘恢复时继续播放|等待存储就绪)$/.test(name))
      || /^(系统默认|有线耳机|扬声器|蓝牙|USB DAC|其他输出设备)\/(输出驱动|[^/]+\/可视化、歌词时延)$/.test(name)) &&
    ['boolean','string','number'].includes(typeof value)))
}
let current = select(read(key))
export const libraryPreferences = () => current
export function saveLibraryPreferences(values: PreviewValues) {
  const next = select(values)
  if (JSON.stringify(next) === JSON.stringify(current)) return
  localStorage.setItem(key, JSON.stringify(next))
  current = next
  listeners.forEach(listener => listener())
}
export function longEnough(duration: number) {
  return duration > 0 && duration >= Number(current['媒体库/音轨进度与 -10/+10秒按钮的触发时长'] ?? 45) * 60000
}
export function resetPositionCache() { saved = undefined }
let saved: Record<string, {time:number, duration:number}> | undefined
export function resumeTime(path: string) {
  saved ??= read(positions)
  const entry = saved?.[path]
  if (current['媒体库/音轨进度保存与恢复'] !== false && entry && longEnough(entry.duration)
    && Number.isFinite(entry.time) && entry.time > 0 && entry.time < entry.duration) return entry.time
}
export function rememberTime(path:string, duration:number, time:number, ended:boolean) {
  if (!longEnough(duration) || current['媒体库/音轨进度保存与恢复'] === false) return
  const entries = saved ??= read(positions) as NonNullable<typeof saved>
  if (ended || time >= duration - 1000) {
    if (!entries[path]) return
    delete entries[path]
  } else {
    if (time < 1000 || Math.abs((entries[path]?.time ?? 0) - time) < 2000) return
    entries[path] = {time,duration}
  }
  try {
    persistWithIdentity(localStorage, positions, entries, value =>
      Object.fromEntries(Object.entries(value).map(([source, position]) => [source, { ...position, songId: songForPath(source) }])))
  }
  catch (error) { console.error('无法保存长音轨进度', error) }
}
const categoryKey = '列表/媒体库列表选项'
export function saveCategoryOptions(value: string) {
  saveLibraryPreferences({ ...current, [categoryKey]: value })
}
export function categoryOptions(search = false) {
  const raw = current[search ? '搜索/搜索分类' : categoryKey]
  if (typeof raw === 'string' && raw) {
    try {
      const result = JSON.parse(raw)
      if (Array.isArray(result?.order) && Array.isArray(result.hidden))
        return result as {order:string[],hidden:string[],layout:string,home:string}
    } catch { /* Fall back to the built-in categories. */ }
  }
}

type InsertionTool = '队列' | '下一首播放' | '播放列表'
export function readInsertion(tool:InsertionTool) {
  const fallback = tool === '播放列表' ? 'start' : 'end'
  try {
    const stored = localStorage.getItem('spmusic.selection.position.'+tool)
    return stored === 'random' || stored === 'end' ? stored : fallback
  } catch { return fallback }
}
export function saveInsertion(tool:InsertionTool,value:'start'|'end'|'random') {
  localStorage.setItem('spmusic.selection.position.'+tool,value)
}
