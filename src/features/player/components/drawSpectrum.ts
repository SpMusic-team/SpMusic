import type { Preset } from './spectrum'

export function drawSpectrum(ctx: CanvasRenderingContext2D, preset: Preset, levels: Float32Array,
  peaks: Float32Array, dt: number, color: string, highlight: string) {
  const { width, height } = ctx.canvas
  const name = preset.name
  const step = width / levels.length
  const centered = name.startsWith('centered') || name.includes('reflected') || name === 'dots'
  const blocks = name.startsWith('quads') || name === 'dots'
  const wide = name === 'centered-wide' || name === 'wide'
  const peak = name === 'plain' || name === 'quads-narrow'
  const reflected = name.includes('reflected')
  const bar = Math.max(1, step * (peak ? .92 : blocks || wide ? .72 : reflected ? .19 : .48))
  const row = height / (name === 'dots' ? 32 : 48)
  ctx.clearRect(0, 0, width, height)
  ctx.fillStyle = color
  if (blocks || peak || reflected) {
    const gradient = ctx.createLinearGradient(0, 0, 0, height)
    gradient.addColorStop(0, highlight)
    gradient.addColorStop(centered ? .5 : 1, color)
    if (centered) gradient.addColorStop(1, highlight)
    ctx.fillStyle = gradient
  }
  ctx.beginPath()
  for (let i = 0; i < levels.length; i++) {
    const x = (i + .5) * step - bar / 2
    const h = Math.max(1, levels[i] * height * .97)
    const top = centered ? (height - h) / 2 : height - h
    if (blocks) {
      const rows = Math.max(1, Math.round(h / row))
      const y = centered ? (height - row * rows) / 2 : height - row * rows
      for (let j = 0; j < rows; j++) ctx.rect(x, y + row * j, bar, row * (name === 'dots' ? .55 : .85))
    } else if (wide) {
      ctx.roundRect(x, top, bar, h, bar / 2)
    } else if (reflected) {
      ctx.moveTo(x + bar / 2, top)
      ctx.lineTo(x + bar, height / 2)
      ctx.lineTo(x + bar / 2, top + h)
      ctx.lineTo(x, height / 2)
      ctx.closePath()
    } else ctx.rect(x, top, bar, h)
    if (peak) peaks[i] = Math.max(levels[i], peaks[i] - dt * .00042)
  }
  ctx.fill()
  if (peak) {
    ctx.fillStyle = highlight
    for (let i = 0; i < peaks.length; i++) {
      ctx.fillRect(i * step, height * (1 - peaks[i] * .97) - row, bar, row * (blocks ? .85 : .42))
    }
  }
}
