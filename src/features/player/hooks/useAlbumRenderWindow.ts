import { flushSync } from 'react-dom'
import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { collectionReadyMargin } from '@/features/player/model/playlistScrollReadiness'

type AlbumWindowView = { firstRow: number; endRow: number; stride: number; columns: number; level: number }

export function useAlbumRenderWindow(
  count: number,
  level: number,
  panelRef: RefObject<HTMLElement | null>,
  listRef: RefObject<HTMLDivElement | null>,
  spaceRef: RefObject<HTMLDivElement | null>,
  options?: { threshold?: number; measureKey?: string },
) {
  const threshold = options?.threshold ?? 100
  const measureKey = options?.measureKey ?? ''
  const enabled = count > threshold
  const estimated = [340, 255, 220, 195, 137, 94, 88, 56, 56, 56][level] ?? 137
  const [view, setView] = useState<AlbumWindowView>({ firstRow: 0, endRow: 0, stride: estimated, columns: 1, level: -1 })
  const committedRef = useRef(view)
  useLayoutEffect(() => { committedRef.current = view }, [view])
  const geometryRef = useRef<{ key: string; columns: number; stride: number } | null>(null)
  const geometryKey = `${level}\u0001${measureKey}\u0001${count}`
  const geometryKeyRef = useRef(geometryKey)
  useLayoutEffect(() => { geometryKeyRef.current = geometryKey }, [geometryKey])
  const lastSizeRef = useRef<{ panelW: number; panelH: number; listW: number }>({ panelW: -1, panelH: -1, listW: -1 })
  const measureRef = useRef<(invalidateGeometry: boolean, synchronous: boolean) => void>(() => {})

  const measured = view.level === level
  const hasPrevious = view.level >= 0
  const effectiveStride = (measured || hasPrevious) && view.stride > 0 ? view.stride : estimated
  const effectiveColumns = (measured || hasPrevious) && view.columns > 0 ? view.columns : 1
  const totalRows = Math.ceil(count / effectiveColumns)
  const activeFirstRow = enabled ? Math.min(Math.max(0, totalRows - 1), measured || hasPrevious ? view.firstRow : 0) : 0
  const activeEndRow = enabled ? Math.min(totalRows, Math.max(activeFirstRow + 1, measured || hasPrevious ? view.endRow : Math.ceil(1000 / effectiveStride) + 2)) : totalRows
  const first = enabled ? activeFirstRow * effectiveColumns : 0
  const end = enabled ? Math.min(count, activeEndRow * effectiveColumns) : count

  useLayoutEffect(() => {
    const panel = panelRef.current, list = listRef.current, space = spaceRef.current
    if (!enabled || !panel || !list || !space) return
    const readGeometry = (invalidate: boolean) => {
      const cached = geometryRef.current
      if (!invalidate && cached?.key === geometryKey) return cached
      const card = list.firstElementChild as HTMLElement | null
      const style = getComputedStyle(list)
      const tracks = style.gridTemplateColumns.trim().split(/\s+/).filter(Boolean)
      const columns = Math.max(1, tracks.length)
      const stride = (card?.offsetHeight || estimated) + (Number.parseFloat(style.rowGap) || 0)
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
        && committed.level === level
      ) return
      const next: AlbumWindowView = { firstRow, endRow, stride: geometry.stride, columns: geometry.columns, level }
      if (synchronous) {
        committedRef.current = next
        flushSync(() => { setView(next) })
      } else {
        setView(next)
      }
    }
    measureRef.current = measure
    measure(true, false)
  }, [enabled, count, level, estimated, geometryKey, panelRef, listRef, spaceRef])

  useLayoutEffect(() => {
    const panel = panelRef.current, list = listRef.current, space = spaceRef.current
    if (!enabled || !panel || !list || !space) {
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
  }, [enabled, panelRef, listRef, spaceRef])

  return {
    enabled,
    measured: !enabled || measured,
    first,
    end,
    stride: effectiveStride,
    columns: effectiveColumns,
    spaceStyle: enabled ? { position: 'relative' as const, height: totalRows * effectiveStride + 50 } : undefined,
    gridStyle: enabled ? { position: 'absolute' as const, insetInline: 0, top: activeFirstRow * effectiveStride } : undefined,
  }
}
