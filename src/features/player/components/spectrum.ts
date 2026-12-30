export const presets = [
  { name: 'centered', label: '居中', count: 128 },
  { name: 'centered-narrow', label: '居中细柱', count: 64 },
  { name: 'centered-reflected', label: '居中倒影', count: 64 },
  { name: 'centered-wide', label: '居中宽柱', count: 16 },
  { name: 'dots', label: '点阵', count: 64 },
  { name: 'narrow', label: '细柱', count: 128 },
  { name: 'plain', label: '经典峰值', count: 32 },
  { name: 'quads-narrow', label: '方格峰值', count: 32 },
  { name: 'quads-reflected', label: '方格倒影', count: 64 },
  { name: 'reflected-wide', label: '宽柱倒影', count: 32 },
  { name: 'wide', label: '经典宽柱', count: 16 },
  { name: 'liquid', label: '流体', count: 48 },
  { name: 'rays', label: '星流', count: 48 },
  { name: 'orbit', label: '光轨', count: 48 },
] as const
export type Preset = { name: string, label: string, count: number, milk?: string }
export function immersive(p: Preset) {
  return !!p.milk || p.name === 'liquid' || p.name === 'rays' || p.name === 'orbit'
}
export function presetTitle(p: Preset) {
  return immersive(p) ? p.label : 'spectrum-' + p.name
}
export const orders = ['锁定', '根据曲目变化', '按持续时间', '随机播放'] as const
export type Order = typeof orders[number]
export const storageKey = 'spmusic.player.visualization.v1'

export function readVisualization(available: readonly Preset[] = presets) {
  let data
  try { data = JSON.parse(localStorage.getItem(storageKey) ?? '{}') }
  catch { data = {} }
  return {
    fullscreen: data?.fullscreen === true,
    preset: available.find(p => p.name === data?.preset) ?? available[0] ?? presets[0],
    order: orders.find(o => o === data?.order) ?? orders[0],
    likes: Array.isArray(data?.likes) ? data.likes.filter((id:unknown) => typeof id === 'string') as string[] : [],
    dislikes: Array.isArray(data?.dislikes) ? data.dislikes.filter((id:unknown) => typeof id === 'string') as string[] : [],
  }
}

export const bandCount = 48
function band(value: number) {
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0
}

// Interpolate thin columns. Wide columns retain short peaks across their whole band.
export function sampleSpectrum(target: Float32Array, bands: readonly number[], preset: Preset) {
  const count = preset.count
  for (let i = 0; i < count; i++) {
    const position = i * (bandCount - 1) / (count - 1)
    const start = Math.floor(position)
    const mix = position - start
    let level = band(bands[start]) * (1 - mix) + band(bands[start + 1]) * mix
    if (count < bandCount) {
      for (let j = Math.floor(i * bandCount / count); j < Math.floor((i + 1) * bandCount / count); j++) {
        level = Math.max(level, band(bands[j]))
      }
    }
    target[i] = level
  }
}
