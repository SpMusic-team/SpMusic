import type { PreviewValues } from '../components/settingsPreferences'

export const savedModeKey = '背景/上次背景模式'

export function activeBackgroundMode(values: PreviewValues) {
  const saved = values[savedModeKey]
  return saved === 'theme-gradient' || saved === 'solid' ? saved : 'cover-ambient'
}

export function backgroundPreferences(values: PreviewValues) {
  const number = (title: string, fallback: number, max: number) => {
    const value = values['背景/' + title]
    return typeof value === 'number' && Number.isFinite(value)
      ? Math.max(0, Math.min(max, value)) : fallback
  }
  const ratio = (name: string) => number('列表背景' + name, 100, 200) / 100
  const color = values['背景/背景渐变色']
  const detail = number('背景细节设定', 5, 10) / 5
  return {
    lists: values['背景/列表背景'] !== false,
    lyrics: values['背景/歌词背景'] !== false,
    style: {
      '--background-color-stop': typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color) ? color : '#000000',
      '--background-gradient-strength': number('渐变背景', 4, 10) / 10,
      '--background-detail': detail,
      '--list-gradient': values['背景/渐变背景列表'] === false ? 'none' : 'var(--background-gradient)',
      '--list-blur': ratio('虚化'),
      '--list-detail': detail * ratio('细节'),
      '--list-brightness': ratio('亮度'),
      '--list-saturation': ratio('饱和度'),
    },
  }
}
