import type { PreviewValues } from '../components/settingsPreferences'

export const buttonOptions = ['随机与重复', '可视化', '音量']
export const defaultButtons = buttonOptions.join('、')

export function playbackControls(values: PreviewValues, hasLyrics = false, lyricsOpen = false) {
  const selected = String(values['播放器界面/自定义播放按钮'] ?? defaultButtons).split('、')
  const lyrics = values['歌词/桌面歌词按钮']
  return {
    modes: selected.includes('随机与重复'),
    visualization: selected.includes('可视化'),
    volume: selected.includes('音量'),
    lyrics: lyrics !== '隐藏' && (lyrics !== '有歌词时显示' || hasLyrics || lyricsOpen),
  }
}
