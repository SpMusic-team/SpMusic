import { useEffect, useRef } from 'react'
import { toast } from 'sonner'
import type { VisualizationOptions } from './visualizationOptions'
import { startProjectM } from './projectM'
import { motion } from 'motion/react'
import { listenAudioVisualizationFrame, subscribeVisualizationPcm } from '@/features/player/services/audioCommands'
import { createEffect } from './visualizationEffects'
import { drawSpectrum } from './drawSpectrum'
import { bandCount, immersive, sampleSpectrum, type Preset } from './spectrum'

type Props = { preset: Preset, trackId: string, still: boolean, options: VisualizationOptions, circular?: boolean }

export function AudioVisualization({ preset, trackId, still, options, circular }: Props) {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const ctx = preset.milk ? null : canvas.getContext('2d')
    const effect = !preset.milk && immersive(preset) ? createEffect(preset, options.hd) : undefined
    const stopPcm = preset.milk ? subscribeVisualizationPcm() : undefined
    const abort = new AbortController()
    let engine: Awaited<ReturnType<typeof startProjectM>>
    let failed = false
    const fail = (error:unknown) => {
      if (!abort.signal.aborted) toast.error('预设加载失败：' + String(error))
      failed = true
    }
    if (preset.milk) void startProjectM(canvas,preset.milk,abort.signal).then(instance => { engine = instance }).catch(fail)
    const delayed = new Set<number>()
    const peaks = new Float32Array(preset.count)
    let disposed = false
    let unlisten: (() => void) | undefined
    let generation = -1
    let lastFrame = 0
    let lastDraw = 0
    let animation = 0
    const levels = new Float32Array(preset.count)
    const target = new Float32Array(preset.count)
    const resize = new ResizeObserver(() => {
      const full = options.strict && !!preset.milk
      const edge = Math.max(canvas.clientWidth,canvas.clientHeight,1)
      const scale = Math.min(options.hd ? Math.max(2,window.devicePixelRatio) : window.devicePixelRatio,
        (full ? 4096 : options.hd ? 2560 : preset.milk ? 960 : 1440) / edge)
      canvas.width = Math.max(1, Math.round(canvas.clientWidth * scale))
      canvas.height = Math.max(1, Math.round(canvas.clientHeight * scale))
      engine?.resize()
    })
    resize.observe(canvas)
    function paint(now: number) {
      // A route transition can detach the canvas before passive cleanup runs.
      if (!canvas?.isConnected || disposed || failed) return
      if (options.fps && now - lastDraw < 1000 / options.fps - 1) {
        animation = requestAnimationFrame(paint)
        return
      }
      const dt = Math.max(0, Math.min(50, now - lastDraw))
      lastDraw = now
      if (now - lastFrame > 180) target.fill(0)
      const attack = 1 - Math.exp(-dt / 34)
      const release = 1 - Math.exp(-dt / 122)
      let active = false
      for (let i = 0; i < levels.length; i++) {
        const delta = target[i] - levels[i]
        levels[i] += delta * (still ? 1 : delta > 0 ? attack : release)
        active ||= levels[i] > .001
      }
      if (!ctx) {
        try { engine?.paint() } catch (error) { fail(error) }
        animation = now - lastFrame < 250 ? requestAnimationFrame(paint) : 0
        return
      }
      const style = getComputedStyle(canvas)
      const color = style.color || 'currentColor'
      const highlight = style.getPropertyValue('--player-ink').trim() || color
      if (effect && !active) ctx.clearRect(0, 0, canvas.width, canvas.height)
      else if (effect) effect.draw(ctx, levels, still ? 0 : dt, color, highlight)
      else if (circular) {
        const {width,height} = canvas
        ctx.clearRect(0,0,width,height)
        const size = Math.min(width,height)
        ctx.strokeStyle = color
        ctx.lineWidth = size * .009
        ctx.lineCap = 'round'
        ctx.beginPath()
        for (let i = 0; i < levels.length; i++) {
          const angle = Math.PI * 2 * i / levels.length
          const x = Math.sin(angle) * size, y = Math.cos(angle) * size
          const radius = .23 + .25 * levels[i]
          ctx.moveTo(width/2+x*.22,height/2+y*.22)
          ctx.lineTo(width/2+x*radius,height/2+y*radius)
        }
        ctx.stroke()
      }
      else drawSpectrum(ctx, preset, levels, peaks, dt, color, highlight)
      animation = active || peaks.some(peak => peak > .001) ? requestAnimationFrame(paint) : 0
    }
    void listenAudioVisualizationFrame(frame => {
      if (disposed || frame.trackId !== trackId || !Number.isSafeInteger(frame.generation)
        || frame.generation < generation || !Array.isArray(frame.bars) || frame.bars.length !== bandCount) return
      if (frame.generation !== generation) {
        delayed.forEach(id => clearTimeout(id))
        delayed.clear()
        levels.fill(0)
        target.fill(0)
        peaks.fill(0)
        generation = frame.generation
      }
      const apply = () => {
        if (disposed || failed || frame.generation !== generation) return
        sampleSpectrum(target, frame.bars, preset)
        if (frame.pcm) engine?.feed(frame.pcm)
        lastFrame = performance.now()
        if (!animation) animation = requestAnimationFrame(paint)
      }
      if (!options.delay) apply()
      else {
        const id = window.setTimeout(() => { delayed.delete(id); apply() },options.delay)
        delayed.add(id)
      }
    }).then(stop => {
      if (disposed) stop()
      else unlisten = stop
    }).catch(error => console.error('无法订阅音频频谱', error))
    return () => {
      disposed = true
      unlisten?.()
      stopPcm?.()
      abort.abort()
      delayed.forEach(id => clearTimeout(id))
      effect?.dispose()
      resize.disconnect()
      cancelAnimationFrame(animation)
      ctx?.clearRect(0, 0, canvas.width, canvas.height)
    }
  }, [trackId, preset, still, options, circular])

  return <motion.canvas ref={ref} className="audio-visualization" data-crop={options.crop && circular === undefined || undefined} data-preset={preset.name} aria-hidden
    initial={{ opacity: 0 }} animate={{ opacity: 1 }}
    exit={{ opacity: 0 }} transition={{ duration: still ? 0 : .24 }} />
}
