import { flushSync } from 'react-dom'
import { useCallback, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import type { PlaylistTrackItemViewModel } from '../model/playerUiViewModel'
import { playlistReadyMargin } from '../model/playlistScrollReadiness'

type Geometry = { columns: number; gap: number; heights: readonly number[] }
type Viewport = { first: number; end: number }
type TrackWindow = { first: number; end: number }
type Options = {
  enabled: boolean
  level: number
  fixedCardHeight: boolean
  present: boolean
  panelRef: RefObject<HTMLElement | null>
  gridRef: RefObject<HTMLDivElement | null>
  tracks: readonly PlaylistTrackItemViewModel[]
  trackIdsKey: string
  firstFocusable: number
  lastFocusable: number
  appearance: object
}

const EMPTY_VIEWPORT: Viewport = { first: 0, end: 0 }
const FALLBACK = { columns: 0, gap: 0, heights: [] }
export const TILE_HEIGHT_SAMPLES = [
  { title: '', secondary: '' },
  { title: 'A', secondary: '' },
  { title: '', secondary: 'playlist-card-artist' },
  { title: 'A', secondary: 'playlist-card-artist' },
  { title: '', secondary: 'playlist-card-stream-url' },
  { title: 'A', secondary: 'playlist-card-stream-url' },
  { title: '', secondary: 'playlist-card-stream-url', empty: true },
  { title: 'A', secondary: 'playlist-card-stream-url', empty: true },
] as const

function tileHeightSample(track: PlaylistTrackItemViewModel) {
  // A nowrap title always has the same line height when it contains text.
  // Nonbreaking spaces still occupy a line. Artist text is trimmed by the card.
  const title = /[^\t\n\r\f ]/.test(track.title) ? 1 : 0
  const artist = track.artist.trim()
  if (track.stream) return (/[^\t\n\r\f ]/.test(artist || track.stream.url) ? 4 : 6) + title
  return (artist ? 2 : 0) + title
}

function readGeometry(grid: HTMLElement, expectedSamples: number): Geometry {
  const style = getComputedStyle(grid)
  // Chromium resolves repeat(auto-fill, <length>) to the actual track list.
  const columns = style.gridTemplateColumns.trim().split(/\s+/)
  const gap = Number.parseFloat(style.rowGap)
  const measure = grid.querySelector<HTMLElement>('.playlist-tile-measure')
  const scale = measure ? measure.getBoundingClientRect().height / 64 : 0
  if (style.display !== 'grid' || !columns.every(column => /^[\d.]+px$/.test(column)) || !Number.isFinite(gap) || !scale) return FALLBACK
  // Normalize the height read against a ruler in the same transformed subtree.
  // Retain Chromium's fractional layout pixels so long spacers do not drift.
  const heights = [...measure!.children].map(element => Math.round(element.getBoundingClientRect().height / scale * 64) / 64)
  if (heights.length !== expectedSamples || heights.some(height => !Number.isFinite(height) || height <= 0)) return FALLBACK
  return { columns: columns.length, gap, heights }
}

function rowOffsets(shapes: string, geometry: Geometry) {
  const offsets = [0]
  for (let start = 0; start < shapes.length; start += geometry.columns) {
    let height = 0
    for (let index = start; index < Math.min(shapes.length, start + geometry.columns); index += 1) {
      height = Math.max(height, geometry.heights[Number(shapes[index])] ?? geometry.heights[0])
    }
    offsets.push(offsets[offsets.length - 1] + height + geometry.gap)
  }
  return offsets
}

// Return the first row whose start lies strictly after the position.
function rowAfter(offsets: readonly number[], position: number) {
  let low = 0
  let high = offsets.length - 1
  while (low < high) {
    const mid = (low + high) >>> 1
    if (offsets[mid] > position) high = mid
    else low = mid + 1
  }
  return low
}

function gridTop(panel: HTMLElement, grid: HTMLElement) {
  return grid.offsetParent === panel ? grid.offsetTop - panel.scrollTop
    : grid.getBoundingClientRect().top - panel.getBoundingClientRect().top
}

function buildWindows(viewport: Viewport, columns: number, count: number, extra: readonly number[]): TrackWindow[] {
  const rows = [
    { first: viewport.first, end: viewport.end },
    ...extra.filter(index => index >= 0 && index < count).map(index => {
      const row = Math.floor(index / columns)
      return { first: row, end: row + 1 }
    }),
  ].sort((left, right) => left.first - right.first)
  const windows: TrackWindow[] = []
  for (const row of rows) {
    const first = Math.min(row.first * columns, count)
    const end = Math.min(row.end * columns, count)
    if (first >= end) continue
    const next = { first, end }
    const previous = windows[windows.length - 1]
    if (previous && next.first <= previous.end) previous.end = Math.max(previous.end, next.end)
    else windows.push(next)
  }
  return windows
}

function createTrackIndexLookup(tracks?: readonly PlaylistTrackItemViewModel[]) {
  let positions: Map<string, number> | undefined
  return (id: string) => {
    if (!tracks) return undefined
    if (!positions) {
      positions = new Map<string, number>()
      for (let index = 0; index < tracks.length; index++) positions.set(tracks[index].id, index)
    }
    return positions.get(id)
  }
}

export function usePlaylistTileRenderWindow(options: Options) {
  const { enabled, level, fixedCardHeight, present, panelRef, gridRef, tracks, trackIdsKey, firstFocusable, lastFocusable, appearance } = options
  const [measurement, setMeasurement] = useState<{ appearance: object; level: number; geometry: Geometry }>()
  const [viewport, setViewport] = useState(EMPTY_VIEWPORT)
  const committedViewport = useRef(EMPTY_VIEWPORT)
  useLayoutEffect(() => { committedViewport.current = viewport }, [viewport])
  const [focusedId, setFocusedId] = useState<string>()
  const pendingFocus = useRef<string>(undefined)
  const isCurrentMeasurement = Boolean(enabled && measurement?.appearance === appearance && measurement.level === level)
  const geometry = enabled && measurement?.geometry.columns ? measurement.geometry : undefined
  const geometryRef = useRef(geometry)
  useLayoutEffect(() => { geometryRef.current = geometry }, [geometry])
  // Cover rows have an explicit track height. Compact text fits within the
  // layout's minimum height because title, format and stream labels never wrap.
  const shapes = useMemo(() => {
    if (!enabled) return ''
    return fixedCardHeight ? '0'.repeat(tracks.length) : tracks.map(tileHeightSample).join('')
  }, [enabled, fixedCardHeight, tracks])
  const offsets = useMemo(() => geometry?.columns ? rowOffsets(shapes, geometry) : undefined, [geometry, shapes])
  const getTrackIndex = useMemo(() => createTrackIndexLookup(enabled ? tracks : undefined), [enabled, tracks])
  const latestOffsets = useRef(offsets)
  useLayoutEffect(() => { latestOffsets.current = offsets }, [offsets])
  const shapesRef = useRef(shapes)
  useLayoutEffect(() => { shapesRef.current = shapes }, [shapes])
  const lastSizeRef = useRef<{ panelW: number; panelH: number; gridW: number }>({ panelW: -1, panelH: -1, gridW: -1 })
  const measureRef = useRef<() => void>(() => {})
  const refreshRef = useRef<(synchronous?: boolean, viewports?: number) => void>(() => {})

  const refresh = useCallback((synchronous = false, viewports = 1) => {
    const panel = panelRef.current
    const grid = gridRef.current
    const currentOffsets = latestOffsets.current
    if (!panel || !grid || !currentOffsets) return
    const top = -gridTop(panel, grid)
    const height = panel.clientHeight
    const margin = playlistReadyMargin(height * viewports, Math.max(...(geometryRef.current?.heights ?? [0])) + (geometryRef.current?.gap ?? 0))
    const first = Math.max(0, rowAfter(currentOffsets, top - margin) - 1)
    const end = rowAfter(currentOffsets, top + height + margin)
    if (synchronous) {
      const committed = committedViewport.current
      if (committed.first === first && committed.end === end) return
      // The scroll event runs before the next RAF. A separate RAF commit can
      // leave the scrollport blank on a large thumb move or programmatic jump.
      flushSync(() => { setViewport({ first, end }) })
      return
    }
    setViewport(previous => previous.first === first && previous.end === end ? previous : { first, end })
  }, [panelRef, gridRef])
  const measure = useCallback(() => {
    const panel = panelRef.current
    const grid = gridRef.current
    if (!grid) return
    if (panel) lastSizeRef.current = { panelW: panel.clientWidth, panelH: panel.clientHeight, gridW: grid.clientWidth }
    const next = readGeometry(grid, fixedCardHeight ? 1 : TILE_HEIGHT_SAMPLES.length)
    setMeasurement(previous => previous?.level === level && previous.appearance === appearance && previous.geometry.columns === next.columns
      && previous.geometry.gap === next.gap && next.heights.every((height, index) => height === previous.geometry.heights[index])
      ? previous : { appearance, level, geometry: next })
    if (panel && next.columns > 0) {
      const nextOffsets = rowOffsets(shapesRef.current, next)
      latestOffsets.current = nextOffsets
      geometryRef.current = next
      const top = -gridTop(panel, grid)
      const height = panel.clientHeight
      const totalHeight = nextOffsets.length > 1 ? nextOffsets[nextOffsets.length - 1] - next.gap : 0
      const clampedTop = Math.max(0, Math.min(top, Math.max(0, totalHeight - height)))
      const margin = playlistReadyMargin(height, Math.max(...next.heights) + next.gap)
      const first = Math.max(0, rowAfter(nextOffsets, clampedTop - margin) - 1)
      const end = rowAfter(nextOffsets, clampedTop + height + margin)
      setViewport(previous => previous.first === first && previous.end === end ? previous : { first, end })
    }
  }, [appearance, fixedCardHeight, gridRef, level, panelRef])
  useLayoutEffect(() => {
    measureRef.current = measure
    refreshRef.current = refresh
  }, [measure, refresh])
  useLayoutEffect(() => {
    if (!enabled || !present) {
      lastSizeRef.current = { panelW: -1, panelH: -1, gridW: -1 }
      return
    }
    measure()
  }, [enabled, present, measure])
  useLayoutEffect(() => {
    const panel = panelRef.current
    const grid = gridRef.current
    if (!enabled || !present || !panel || !grid) return
    const onScroll = () => refreshRef.current(true)
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target instanceof HTMLElement ? event.target : null
      setFocusedId(target?.dataset.playlistTrackId)
    }
    const onFocusOut = (event: FocusEvent) => {
      if (!(event.relatedTarget instanceof Node) || !grid.contains(event.relatedTarget)) setFocusedId(undefined)
    }
    const onResize = () => {
      const last = lastSizeRef.current
      if (panel.clientWidth === last.panelW && panel.clientHeight === last.panelH && grid.clientWidth === last.gridW) return
      measureRef.current()
      refreshRef.current()
    }
    const onFontLoad = () => measureRef.current()
    const observer = new ResizeObserver(onResize)
    observer.observe(panel)
    observer.observe(grid)
    panel.addEventListener('scroll', onScroll, { passive: true })
    grid.addEventListener('focusin', onFocusIn)
    grid.addEventListener('focusout', onFocusOut)
    if (document.activeElement instanceof HTMLElement && grid.contains(document.activeElement)) setFocusedId(document.activeElement.dataset.playlistTrackId)
    document.fonts.addEventListener('loadingdone', onFontLoad)
    return () => {
      observer.disconnect()
      panel.removeEventListener('scroll', onScroll)
      grid.removeEventListener('focusin', onFocusIn)
      grid.removeEventListener('focusout', onFocusOut)
      document.fonts.removeEventListener('loadingdone', onFontLoad)
    }
  }, [enabled, present, gridRef, panelRef])
  // Track/filter changes can relocate the grid without resizing the panel.
  useLayoutEffect(() => { if (enabled && present) refresh() }, [enabled, present, offsets, trackIdsKey, refresh])
  const focusedIndex = focusedId === undefined ? -1 : getTrackIndex(focusedId) ?? -1
  const windows = useMemo(() => geometry?.columns
    ? buildWindows(viewport, geometry.columns, tracks.length, [firstFocusable, lastFocusable, focusedIndex])
    : [{ first: 0, end: geometry === undefined && enabled ? Math.min(60, tracks.length) : tracks.length }],
  [geometry, enabled, viewport, tracks.length, firstFocusable, lastFocusable, focusedIndex])

  const spacerHeight = useCallback((first: number, end: number) => offsets && geometry
    ? offsets[Math.ceil(end / geometry.columns)] - offsets[Math.floor(first / geometry.columns)] - geometry.gap
    : 0, [offsets, geometry])
  const moveToIndex = (index: number, center: boolean) => {
    const panel = panelRef.current
    const grid = gridRef.current
    if (!panel || !grid || !offsets || !geometry) return false
    const row = Math.floor(index / geometry.columns)
    const top = gridTop(panel, grid) + offsets[row]
    const height = offsets[row + 1] - offsets[row] - geometry.gap
    panel.scrollTop += center ? top - (panel.clientHeight - height) / 2
      : top < 0 ? top : Math.max(0, top + height - panel.clientHeight)
    refresh()
    return true
  }

  useLayoutEffect(() => {
    const id = pendingFocus.current
    if (id === undefined) return
    const card = gridRef.current?.querySelector<HTMLButtonElement>(`[data-playlist-track-id="${CSS.escape(id)}"]`)
    if (!card) return
    pendingFocus.current = undefined
    card.focus({ preventScroll: true })
  })
  const focusIndex = (index: number) => {
    const id = tracks[index]?.id
    if (id === undefined || !moveToIndex(index, false)) return false
    pendingFocus.current = id
    return true
  }
  return {
    windows, spacerHeight, getTrackIndex, moveToIndex, focusIndex, refresh,
    bounded: Boolean(offsets && isCurrentMeasurement), measuring: enabled && !isCurrentMeasurement,
  }
}
