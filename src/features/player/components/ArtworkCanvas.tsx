import { useArtPreferences } from '../hooks/useDisplayedArt'
import { useLayoutEffect, useRef } from 'react'
import type { ArtworkSourceView } from '@/features/player/hooks/useArtworkVisualResource'

type ArtworkCanvasProps = {
  source?: ArtworkSourceView
  className?: string
  label?: string
  hidden?: boolean
  standby?: boolean
  retainWhenEmpty?: boolean
  maxBackingEdge?: number
  repaintKey?: string | number
  onReady?: () => void
  onError?: () => void
}

function drawCover(canvas: HTMLCanvasElement, view: ArtworkSourceView, cssWidth: number, cssHeight: number, aspect: string, maxBackingEdge?: number) {
  const source = view.source
  if (
    cssWidth <= 0
    || cssHeight <= 0
    || view.contentWidth <= 0
    || view.contentHeight <= 0
  ) return false
  const dpr = Math.max(1, window.devicePixelRatio || 1)
  const naturalWidth = Math.max(1, Math.round(cssWidth * dpr))
  const naturalHeight = Math.max(1, Math.round(cssHeight * dpr))
  const backingScale = maxBackingEdge
    ? Math.min(1, maxBackingEdge / Math.max(naturalWidth, naturalHeight))
    : 1
  const width = Math.max(1, Math.round(naturalWidth * backingScale))
  const height = Math.max(1, Math.round(naturalHeight * backingScale))
  if (canvas.width !== width) canvas.width = width
  if (canvas.height !== height) canvas.height = height
  const context = canvas.getContext('2d', { alpha: true })
  if (!context) throw new Error('Canvas 2D context is unavailable')

  const sourceAspect = view.contentWidth / view.contentHeight
  const targetAspect = width / height
  let sourceX = view.contentX
  let sourceY = view.contentY
  let sourceWidth = view.contentWidth
  let sourceHeight = view.contentHeight
  let destWidth = width
  let destHeight = height
  if (aspect === '保持纵横比') {
    const scale = Math.min(width / sourceWidth, height / sourceHeight)
    destWidth = sourceWidth * scale
    destHeight = sourceHeight * scale
  } else if (aspect === '默认' && sourceAspect > targetAspect) {
    sourceWidth = view.contentHeight * targetAspect
    sourceX = view.contentX + (view.contentWidth - sourceWidth) / 2
  } else if (aspect === '默认' && sourceAspect < targetAspect) {
    sourceHeight = view.contentWidth / targetAspect
    sourceY = view.contentY + (view.contentHeight - sourceHeight) / 2
  }

  context.clearRect(0, 0, width, height)
  context.imageSmoothingEnabled = true
  context.imageSmoothingQuality = 'high'
  context.drawImage(
    source,
    sourceX,
    sourceY,
    sourceWidth,
    sourceHeight,
    (width - destWidth) / 2,
    (height - destHeight) / 2,
    destWidth,
    destHeight,
  )
  return true
}

export function ArtworkCanvas({
  source,
  className,
  label,
  hidden = false,
  standby = false,
  retainWhenEmpty = false,
  maxBackingEdge,
  repaintKey,
  onReady,
  onError,
}: ArtworkCanvasProps) {
  const prefs = useArtPreferences()
  const aspect = className === 'ambient-cover-image' || className === 'panel-background-image'
    ? '默认' : String(prefs['专辑封面/纵横比'] ?? '默认')
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const contentRevision = source?.contentRevision
  const callbacksRef = useRef({ onReady, onError, standby })

  useLayoutEffect(() => {
    callbacksRef.current = { onReady, onError, standby }
  }, [onError, onReady, standby])

  useLayoutEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    if (!source) {
      if (retainWhenEmpty) return
      canvas.width = 0
      canvas.height = 0
      return
    }
    let disposed = false
    let frameId: number | null = null
    let drawnWidth = -1
    let drawnHeight = -1
    let drawnDpr = -1
    const draw = (width: number, height: number) => {
      frameId = null
      if (disposed) return
      try {
        drawnWidth = width
        drawnHeight = height
        drawnDpr = window.devicePixelRatio
        if (drawCover(canvas, source, width, height, aspect, maxBackingEdge)) callbacksRef.current.onReady?.()
      } catch {
        callbacksRef.current.onError?.()
      }
    }
    const scheduleDraw: ResizeObserverCallback = ([entry]) => {
      if (disposed || !entry) return
      const width = Math.round(entry.contentRect.width)
      const height = Math.round(entry.contentRect.height)
      if (frameId !== null) cancelAnimationFrame(frameId)
      frameId = null
      if (width === drawnWidth && height === drawnHeight && window.devicePixelRatio === drawnDpr) return
      // The initial observation runs after layout and before paint. A hidden
      // standby can draw here without forcing a layout in the pointer task.
      if (drawnWidth < 0) draw(width, height)
      else frameId = requestAnimationFrame(() => draw(width, height))
    }
    const observer = new ResizeObserver(scheduleDraw)
    observer.observe(canvas)
    // WebKitGTK drops a canvas's presented compositor texture when its portal
    // host is detached and re-inserted under a new keyed projection node.
    // Re-drawing on repaintKey reuses the existing backing buffer with zero
    // extra allocation and restores the painted layer before the next frame.
    void repaintKey
    // Shared-layout ownership remounts the visible canvas during drag/return.
    // Paint its retained source before the first browser paint; deferring this
    // draw to rAF leaves the new projection node with an empty backing store.
    if (!callbacksRef.current.standby) draw(canvas.clientWidth, canvas.clientHeight)
    return () => {
      disposed = true
      observer.disconnect()
      if (frameId !== null) cancelAnimationFrame(frameId)
      // Motion may still retain the outgoing visual element for projection.
      // Keep its last pixels; the detached display canvas is collected with it.
    }
  }, [aspect, contentRevision, maxBackingEdge, repaintKey, retainWhenEmpty, source])

  return (
    <canvas
      ref={canvasRef}
      className={className}
      role={hidden ? undefined : 'img'}
      aria-hidden={hidden || undefined}
      aria-label={hidden ? undefined : label}
    />
  )
}
