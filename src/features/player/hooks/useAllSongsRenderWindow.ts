import { flushSync } from 'react-dom'
import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type { PlaylistSongLayoutDescriptor } from '@/features/player/model/playlistSongLayouts'
import { collectionReadyMargin } from '@/features/player/model/playlistScrollReadiness'

type SongWindowView = { firstRow: number; endRow: number; stride: number; columns: number; level: number }

// Keep native scrolling on the panel. Only the small grid inside this spacer
// is transformed during navigation; the full collection never becomes a layer.
export function useAllSongsRenderWindow(
  count: number,
  layout: PlaylistSongLayoutDescriptor,
  panelRef: RefObject<HTMLElement | null>,
  listRef: RefObject<HTMLDivElement | null>,
  spaceRef: RefObject<HTMLDivElement | null>,
  loading: boolean,
) {
  const enabled = count > 100
  const minHeight = Number.parseFloat(String(layout.style['--playlist-card-min-height' as keyof typeof layout.style] ?? 0))
  const cover = Number.parseFloat(String(layout.style['--playlist-cover-size' as keyof typeof layout.style] ?? 0))
  const gap = layout.level <= 4 ? 20 : layout.level === 5 ? 8 : layout.level === 6 ? 6 : layout.level === 7 ? 3 : 1
  const estimatedStride = Math.max(minHeight, layout.showArtwork ? cover + (layout.flow === 'tile' ? 90 : 30) : 0) + gap

  const [view, setView] = useState<SongWindowView>({ firstRow: 0, endRow: 0, stride: estimatedStride, columns: layout.columns, level: -1 })
  const committedRef = useRef(view)
  useLayoutEffect(() => { committedRef.current = view }, [view])

  // Everything a row's rendered height or column count depends on, computed
  // without touching the DOM. Scrolling itself never invalidates it.
  const geometryKey = `${layout.level}\u0001${layout.columns}\u0001${layout.showArtwork ? 1 : 0}\u0001${minHeight}\u0001${cover}\u0001${gap}\u0001${count}`
  const geometryKeyRef = useRef(geometryKey)
  useLayoutEffect(() => { geometryKeyRef.current = geometryKey }, [geometryKey])
  const geometryRef = useRef<{ key: string; columns: number; stride: number } | null>(null)
  const lastSizeRef = useRef<{ panelW: number; panelH: number; listW: number }>({ panelW: -1, panelH: -1, listW: -1 })
  const measureRef = useRef<(invalidateGeometry: boolean, synchronous: boolean) => void>(() => {})

  const measured = view.level === layout.level
  const hasPrevious = view.level >= 0
  const effectiveStride = (measured || hasPrevious) && view.stride > 0 ? view.stride : estimatedStride
  const effectiveColumns = (measured || hasPrevious) && view.columns > 0 ? view.columns : layout.columns
  const totalRows = Math.ceil(count / effectiveColumns)
  const activeFirstRow = enabled ? Math.min(Math.max(0, totalRows - 1), measured || hasPrevious ? view.firstRow : 0) : 0
  const activeEndRow = enabled ? Math.min(totalRows, Math.max(activeFirstRow + 1, measured || hasPrevious ? view.endRow : Math.ceil(1000 / effectiveStride) + 2)) : totalRows
  const first = enabled ? activeFirstRow * effectiveColumns : 0
  const end = enabled
    ? measured || hasPrevious
      ? Math.min(count, activeEndRow * effectiveColumns)
      : Math.min(count, Math.max(activeEndRow * effectiveColumns, 24))
    : count

  useLayoutEffect(() => {
    const panel = panelRef.current, list = listRef.current, space = spaceRef.current
    if (!enabled || !panel || !list || !space) return

    const readGeometry = (invalidate: boolean) => {
      const cached = geometryRef.current
      if (!invalidate && cached?.key === geometryKey) return cached
      const style = getComputedStyle(list)
      const tracks = style.gridTemplateColumns.trim().split(/\s+/).filter(Boolean)
      const columns = Math.max(1, tracks.length > 0 && tracks.every(col => /^[\d.]+px$/.test(col)) ? tracks.length : (tracks.length || layout.columns))
      const rowGap = Number.parseFloat(style.rowGap) || 0
      let rawHeight = 0
      if (layout.flow === 'tile') {
        const sampleCount = Math.min(list.children.length, Math.max(columns * 2, 12))
        for (let i = 0; i < sampleCount; i += 1) {
          const child = list.children.item(i) as HTMLElement | null
          if (child && child.offsetHeight > rawHeight) rawHeight = child.offsetHeight
        }
      } else {
        const row = list.querySelector<HTMLElement>('[data-song-key]') ?? (list.firstElementChild as HTMLElement | null)
        rawHeight = row?.offsetHeight ?? 0
      }
      const stride = rawHeight > 0 && Number.isFinite(rawHeight) ? rawHeight + rowGap : estimatedStride
      const next = { key: geometryKey, columns, stride }
      geometryRef.current = next
      return next
    }

    const measure = (invalidateGeometry: boolean, synchronous: boolean) => {
      const geometry = readGeometry(invalidateGeometry)
      lastSizeRef.current = { panelW: panel.clientWidth, panelH: panel.clientHeight, listW: list.clientWidth }
      const rawTop = Math.max(0, panel.getBoundingClientRect().top - space.getBoundingClientRect().top)
      const height = panel.clientHeight
      const rows = Math.max(1, Math.ceil(count / geometry.columns))
      const top = Math.min(rawTop, Math.max(0, rows * geometry.stride - height))
      const margin = collectionReadyMargin(geometry.stride)
      const firstRow = Math.min(Math.max(0, rows - 1), Math.max(0, Math.floor((top - margin) / geometry.stride)))
      const endRow = Math.min(rows, Math.max(firstRow + 1, Math.ceil((top + height + margin) / geometry.stride)))
      const committed = committedRef.current
      if (
        committed.firstRow === firstRow
        && committed.endRow === endRow
        && committed.stride === geometry.stride
        && committed.columns === geometry.columns
        && committed.level === layout.level
      ) return
      const next: SongWindowView = { firstRow, endRow, stride: geometry.stride, columns: geometry.columns, level: layout.level }
      if (synchronous) {
        committedRef.current = next
        flushSync(() => { setView(next) })
      } else {
        setView(next)
      }
    }
    measureRef.current = measure
    measure(true, false)
  }, [enabled, loading, layout.level, layout.columns, layout.flow, panelRef, listRef, spaceRef, estimatedStride, geometryKey, count])

  useLayoutEffect(() => {
    const panel = panelRef.current, list = listRef.current, space = spaceRef.current
    if (!enabled || loading || !panel || !list || !space) {
      lastSizeRef.current = { panelW: -1, panelH: -1, listW: -1 }
      return
    }
    const onScroll = () => measureRef.current(false, true)
    const onResize = () => {
      const last = lastSizeRef.current
      if (panel.clientWidth === last.panelW && panel.clientHeight === last.panelH
        && list.clientWidth === last.listW && geometryRef.current?.key === geometryKeyRef.current) return
      measureRef.current(true, false)
    }
    const onFontLoad = () => measureRef.current(true, false)
    const observer = new ResizeObserver(onResize)
    observer.observe(panel)
    observer.observe(list)
    if (list.firstElementChild) observer.observe(list.firstElementChild)
    panel.addEventListener('scroll', onScroll, { passive: true })
    document.fonts?.addEventListener?.('loadingdone', onFontLoad)
    return () => {
      observer.disconnect()
      panel.removeEventListener('scroll', onScroll)
      document.fonts?.removeEventListener?.('loadingdone', onFontLoad)
    }
  }, [enabled, loading, panelRef, listRef, spaceRef])

  return {
    enabled,
    measured: !enabled || measured,
    first,
    end,
    stride: effectiveStride,
    columns: effectiveColumns,
    spaceStyle: enabled ? { position: 'relative' as const, height: totalRows * effectiveStride + 56 } : undefined,
    gridStyle: enabled ? { position: 'absolute' as const, insetInline: 0, top: activeFirstRow * effectiveStride } : undefined,
  }
}
