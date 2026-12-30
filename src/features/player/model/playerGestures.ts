import type { PreviewValues } from '../components/settingsPreferences'

const cover = ['收起播放页', '打开歌词', '更多操作', '禁用']
const metadata = ['禁用', '更多操作', '艺术家歌曲', '专辑', '文件夹']
export const gestureChoices = {
  封面单击: [cover, 0],
  封面长按: [cover, 2],
  封面上滑: [cover, 1],
  封面下滑: [cover, 0],
  封面左右滑动: [['切换曲目和分类', '禁用'], 0],
  标题点击: [metadata, 0],
  标题长按: [metadata, 1],
  第二行点击: [metadata, 0],
  第二行长按: [metadata, 2],
  长按播放按钮: [['更多操作', '打开歌词', '禁用'], 0],
  长按上一曲和下一曲: [['连续快退或快进', '禁用'], 0],
  长按菜单按钮: [['歌曲信息', '专辑封面', '添加书签', '禁用'], 0],
  长按已播放时间: [['回到开头', '禁用'], 0],
  长按音量按钮: [['静音或恢复', '禁用'], 0],
} as const
export type GestureName = keyof typeof gestureChoices

export function gesture(values: PreviewValues, name: GestureName): string {
  const [options, index] = gestureChoices[name]
  const value = values['手势操作/' + name]
  return options.find(option => option === value) ?? options[index] ?? '禁用'
}

export function holdDelay(values: PreviewValues) {
  const value = values['手势操作/长按触发时间']
  return typeof value === 'number' && value >= 300 && value <= 1000 ? value : 400
}

export function verticalGesture(values: PreviewValues, dx: number, dy: number) {
  const threshold = values['手势操作/上下滑动距离']
  const distance = typeof threshold === 'number' && threshold >= 32 && threshold <= 160 ? threshold : 64
  if (Math.abs(dy) < distance || Math.abs(dy) < Math.abs(dx) * 1.4) return '禁用'
  return gesture(values, dy < 0 ? '封面上滑' : '封面下滑')
}
