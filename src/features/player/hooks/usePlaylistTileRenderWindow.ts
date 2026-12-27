import { flushSync } from 'react-dom'
import { useCallback, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import type { PlaylistTrackItemViewModel } from '../model/playerUiViewModel'
import { PLAYLIST_READY_ROWS, playlistReadyMargin } from '../model/playlistScrollReadiness'

export type TileWindowScrollLayout = Readonly<{
  columns: number
  rowGap: number
  rowStride: number
  coverWidth: number
  offsets: readonly number[]
}>

type Geometry = { columns: number; gap: number; coverWidth: number; heights: readonly number[] }
type Viewport = { first: number; end: number; visFirst: number; visEnd: number; compactSlots?: number }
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
  onBeforeScrollRef?: RefObject<((event: Event) => void) | null>
}

const EMPTY_VIEWPORT: Viewport = { first: 0, end: 0, visFirst: 0, visEnd: 0 }
const FALLBACK: Geometry = { columns: 0, gap: 0, coverWidth: 0, heights: [] }
export const SWEEP_MARGIN_ROWS = 2
export const COMPACT_SWEEP_MARGIN_ROWS = 1
export const SWEEP_REUSE_MS = 240
const FAST_SWEEP_COMMIT_MS = 120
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
  // Tile heights are sampled at one width. Mixed tracks need live layout.
  if (expectedSamples > 1 && columns.some(column => column !== columns[0])) return FALLBACK
  // Normalize the height read against a ruler in the same transformed subtree.
  // Retain Chromium's fractional layout pixels so long spacers do not drift.
  const heights = [...measure!.children].map(element => Math.round(element.getBoundingClientRect().height / scale * 64) / 64)
  if (heights.length !== expectedSamples || heights.some(height => !Number.isFinite(height) || height <= 0)) return FALLBACK
  const cover = grid.querySelector<HTMLElement>('.playlist-card-cover')
  const coverWidth = cover ? cover.getBoundingClientRect().width : 0
  return { columns: columns.length, gap, coverWidth, heights }
}

function sameNumbers(left: readonly number[], right: readonly number[]) {
  return left.length === right.length && left.every((value, index) => value === right[index])
}

function sameViewport(left: Viewport, right: Viewport) {
  return left.first === right.first && left.end === right.end && left.visFirst === right.visFirst
    && left.visEnd === right.visEnd && left.compactSlots === right.compactSlots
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
  const { enabled, level, fixedCardHeight, present, panelRef, gridRef, tracks, trackIdsKey, firstFocusable, lastFocusable, appearance, onBeforeScrollRef } = options
  const [measurement, setMeasurement] = useState<{ appearance: object; level: number; geometry: Geometry }>()
  const [viewport, setViewport] = useState(EMPTY_VIEWPORT)
  // Geometry and artwork demand include the whole ready band from the start.
  // Mount the extra buttons after the first paint, or before any interaction.
  const [opening, setOpening] = useState(() => enabled && level === 2)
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
  const uniformHeight = useMemo(() => {
    if (!isCurrentMeasurement || level !== 2 || !offsets || !geometry) return
    const step = offsets[1]
    if (step > geometry.gap && offsets.every((offset, row) => offset === row * step)) return step - geometry.gap
  }, [isCurrentMeasurement, level, offsets, geometry])
  const getTrackIndex = useMemo(() => createTrackIndexLookup(enabled ? tracks : undefined), [enabled, tracks])
  const focusedIndex = focusedId === undefined ? -1 : getTrackIndex(focusedId) ?? -1
  const latestOffsets = useRef(offsets)
  useLayoutEffect(() => { latestOffsets.current = offsets }, [offsets])
  const shapesRef = useRef(shapes)
  useLayoutEffect(() => { shapesRef.current = shapes }, [shapes])
  const lastSizeRef = useRef<{ panelW: number; panelH: number; gridW: number }>({ panelW: -1, panelH: -1, gridW: -1 })
  const cachedGridPosRef = useRef<{ offsetTop: number; panelHeight: number; valid: boolean }>({
    offsetTop: 0,
    panelHeight: 0,
    valid: false,
  })

  const pendingScrollFrameRef = useRef<number | null>(null)
  const pendingSweepTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const settleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastViewportCommitAtRef = useRef(0)
  const measureRef = useRef<() => void>(() => {})
  const refreshRef = useRef<(synchronous?: boolean, viewports?: number) => void>(() => {})

  const compactSweep = useRef(false)
  const computeRowWindow = useCallback((
    currentOffsets: readonly number[],
    top: number,
    height: number,
    activeScroll: boolean,
    viewports = 1,
  ): Viewport => {
    const totalRows = Math.max(0, currentOffsets.length - 1)
    const visFirst = Math.max(0, rowAfter(currentOffsets, top) - 1)
    const visEnd = Math.min(totalRows, rowAfter(currentOffsets, top + height))
    const rowStride = Math.max(...(geometryRef.current?.heights ?? [0])) + (geometryRef.current?.gap ?? 0)
    if (!activeScroll && viewports === 1) {
      return {
        visFirst,
        visEnd,
        first: Math.max(0, visFirst - PLAYLIST_READY_ROWS),
        end: Math.min(totalRows, visEnd + PLAYLIST_READY_ROWS),
      }
    }
    if (!activeScroll || viewports > 1) {
      const margin = playlistReadyMargin(
        viewports > 1 ? height * viewports : Math.min(height, rowStride * PLAYLIST_READY_ROWS),
        rowStride,
      )
      return {
        visFirst,
        visEnd,
        first: Math.max(0, rowAfter(currentOffsets, top - margin) - 1),
        end: Math.min(totalRows, rowAfter(currentOffsets, top + height + margin)),
      }
    }
    // Reversing direction must not invalidate two rows of the just-painted
    // band. Keep the same total overscan on both sides of the viewport.
    // Keep the same one-row DOM buffer during a thumb sweep and after
    // release. Artwork demand uses the same margin after settling.
    const margin = level === 2 && compactSweep.current ? COMPACT_SWEEP_MARGIN_ROWS : SWEEP_MARGIN_ROWS
    const first = Math.max(0, visFirst - margin)
    const end = Math.min(totalRows, visEnd + margin)
    // One partial row plus both margins bounds a uniform grid even between
    // row boundaries. Keep this modulus stable at the top and bottom too.
    const compactSlots = level === 2 && compactSweep.current && rowStride > 0
      ? Math.ceil(height / rowStride) + 1 + 2 * margin : undefined
    return { visFirst, visEnd, first, end, compactSlots }
  }, [level])

  const readScrollGeometry = useCallback((panel: HTMLElement, grid: HTMLElement, useCache: boolean) => {
    const cached = cachedGridPosRef.current
    if (useCache && cached.valid) {
      return { top: panel.scrollTop - cached.offsetTop, height: cached.panelHeight }
    }
    const top = -gridTop(panel, grid)
    const height = panel.clientHeight
    cachedGridPosRef.current = {
      offsetTop: grid.offsetParent === panel ? grid.offsetTop : -top + panel.scrollTop,
      panelHeight: height,
      valid: grid.offsetParent === panel && height > 0,
    }
    return { top, height }
  }, [])

  const refresh = useCallback((synchronous = false, viewports = 1) => {
    const panel = panelRef.current
    const grid = gridRef.current
    const currentOffsets = latestOffsets.current
    if (!panel || !grid || !currentOffsets) return
    const { top, height } = readScrollGeometry(panel, grid, synchronous)
    const nextViewport = computeRowWindow(
      currentOffsets, top, height, synchronous && viewports === 1, viewports,
    )
    const { visFirst, visEnd } = nextViewport
    if (synchronous) {
      const committed = committedViewport.current
      const covered = committed.first <= visFirst && committed.end >= visEnd
      const completelyUncovered = committed.end <= visFirst || committed.first >= visEnd
      if (!covered) {
        const now = performance.now()
        const compactDrag = level === 2
          && grid.dataset.scrollingFast === 'true'
          && compactSweep.current
        // A re-grab often exposes the edge of an existing compact band
        // immediately before leaving it altogether. Coalesce that edge
        // refill with the next scroll tick, without throttling a jump.
        const edgeRefill = compactDrag && !completelyUncovered && committed.compactSlots !== undefined
          && now - lastViewportCommitAtRef.current >= FAST_SWEEP_COMMIT_MS
        const isFastThumbSweep = compactDrag
          // A normal measurement also updates the timestamp, but cannot
          // stand in for the first disjoint band of a compact sweep.
          && (!completelyUncovered || (committed.compactSlots !== undefined
            && committed.compactSlots === nextViewport.compactSlots))
          && now - lastViewportCommitAtRef.current < FAST_SWEEP_COMMIT_MS
        if (isFastThumbSweep || edgeRefill) {
          if (pendingSweepTimerRef.current === null) {
            const delay = Math.max(16, Math.ceil(FAST_SWEEP_COMMIT_MS - (now - lastViewportCommitAtRef.current)))
            pendingSweepTimerRef.current = setTimeout(() => {
              pendingSweepTimerRef.current = null
              const curPanel = panelRef.current
              const curGrid = gridRef.current
              const curOffsets = latestOffsets.current
              if (!curPanel || !curGrid || !curOffsets) return
              const { top: curTop, height: curHeight } = readScrollGeometry(curPanel, curGrid, true)
              const next = computeRowWindow(curOffsets, curTop, curHeight, true, 1)
              lastViewportCommitAtRef.current = curGrid.dataset.scrollingFast === 'true' ? performance.now() : 0
              setViewport(prev => sameViewport(prev, next) ? prev : next)
            }, delay)
          }
          return
        }
        if (pendingSweepTimerRef.current !== null) {
          clearTimeout(pendingSweepTimerRef.current)
          pendingSweepTimerRef.current = null
        }
        if (pendingScrollFrameRef.current !== null) {
          cancelAnimationFrame(pendingScrollFrameRef.current)
          pendingScrollFrameRef.current = null
        }
        lastViewportCommitAtRef.current = grid.dataset.scrollingFast === 'true' ? now : 0
        // Partial misses must not wait another animation frame. Reserve
        // synchronous React work for jumps that leave the entire band.
        if (completelyUncovered) flushSync(() => { setViewport(nextViewport) })
        else setViewport(nextViewport)
        return
      }
      if (sameViewport(committed, nextViewport)) return
      if (pendingScrollFrameRef.current === null) {
        pendingScrollFrameRef.current = requestAnimationFrame(() => {
          pendingScrollFrameRef.current = null
          const curPanel = panelRef.current
          const curGrid = gridRef.current
          const curOffsets = latestOffsets.current
          if (!curPanel || !curGrid || !curOffsets) return
          const { top: curTop, height: curHeight } = readScrollGeometry(curPanel, curGrid, true)
          const now = performance.now()
          const next = computeRowWindow(curOffsets, curTop, curHeight, true, 1)
          const cur = committedViewport.current
          if (sameViewport(next, cur)) return
          const curCovered = cur.first <= next.visFirst && cur.end >= next.visEnd
          if (curCovered && cur.first < next.visFirst && cur.end > next.visEnd
            && now - lastViewportCommitAtRef.current < 16) {
            pendingScrollFrameRef.current = requestAnimationFrame(() => {
              pendingScrollFrameRef.current = null
              const deferredPanel = panelRef.current
              const deferredGrid = gridRef.current
              const deferredOffsets = latestOffsets.current
              if (!deferredPanel || !deferredGrid || !deferredOffsets) return
              const { top: deferredTop, height: deferredHeight } = readScrollGeometry(deferredPanel, deferredGrid, true)
              const deferredNext = computeRowWindow(
                deferredOffsets, deferredTop, deferredHeight, true, 1,
              )
              lastViewportCommitAtRef.current = deferredGrid.dataset.scrollingFast === 'true' ? performance.now() : 0
              setViewport(prev => sameViewport(prev, deferredNext) ? prev : deferredNext)
            })
            return
          }
          lastViewportCommitAtRef.current = curGrid.dataset.scrollingFast === 'true' ? now : 0
          setViewport(prev => sameViewport(prev, next) ? prev : next)
        })
      }
      return
    }
    if (pendingSweepTimerRef.current !== null) {
      clearTimeout(pendingSweepTimerRef.current)
      pendingSweepTimerRef.current = null
    }
    lastViewportCommitAtRef.current = 0
    setViewport(previous => sameViewport(previous, nextViewport) ? previous : nextViewport)
  }, [panelRef, gridRef, computeRowWindow, readScrollGeometry, level])
  const measure = useCallback(() => {
    const panel = panelRef.current
    const grid = gridRef.current
    if (!grid) return
    if (panel) lastSizeRef.current = { panelW: panel.clientWidth, panelH: panel.clientHeight, gridW: grid.clientWidth }
    const next = readGeometry(grid, fixedCardHeight ? 1 : TILE_HEIGHT_SAMPLES.length)
    setMeasurement(previous => previous?.level === level && previous.appearance === appearance && previous.geometry.columns === next.columns
      && previous.geometry.gap === next.gap
      && sameNumbers(previous.geometry.heights, next.heights)
      ? previous : { appearance, level, geometry: next })
    if (panel && next.columns > 0) {
      const nextOffsets = rowOffsets(shapesRef.current, next)
      latestOffsets.current = nextOffsets
      geometryRef.current = next
      const top = -gridTop(panel, grid)
      const height = panel.clientHeight
      cachedGridPosRef.current = {
        offsetTop: grid.offsetParent === panel ? grid.offsetTop : -top + panel.scrollTop,
        panelHeight: height,
        valid: grid.offsetParent === panel && height > 0,
      }
      const totalHeight = nextOffsets.length > 1 ? nextOffsets[nextOffsets.length - 1] - next.gap : 0
      const clampedTop = Math.max(0, Math.min(top, Math.max(0, totalHeight - height)))
      const totalRows = Math.max(0, nextOffsets.length - 1)
      const visFirst = Math.max(0, rowAfter(nextOffsets, clampedTop) - 1)
      const visEnd = Math.min(totalRows, rowAfter(nextOffsets, clampedTop + height))
      const first = Math.max(0, visFirst - PLAYLIST_READY_ROWS)
      const end = Math.min(totalRows, visEnd + PLAYLIST_READY_ROWS)
      const nextViewport: Viewport = { first, end, visFirst, visEnd }
      lastViewportCommitAtRef.current = 0
      setViewport(previous => sameViewport(previous, nextViewport) ? previous : nextViewport)
    }
  }, [appearance, fixedCardHeight, gridRef, level, panelRef])
  useLayoutEffect(() => {
    measureRef.current = measure
    refreshRef.current = refresh
  }, [measure, refresh])
  useLayoutEffect(() => {
    if (!enabled || !present) {
      lastSizeRef.current = { panelW: -1, panelH: -1, gridW: -1 }
      cachedGridPosRef.current.valid = false
      return
    }
    measure()
  }, [enabled, present, measure])
  useLayoutEffect(() => {
    const panel = panelRef.current
    const grid = gridRef.current
    if (!enabled || !present || !panel || !grid) return
    if (!opening) return
    const expand = () => setOpening(false)
    const timer = window.setTimeout(expand, 360)
    panel.addEventListener('wheel', expand, { passive: true })
    panel.addEventListener('scroll', expand, { passive: true })
    panel.addEventListener('keydown', expand)
    panel.addEventListener('pointerdown', expand)
    return () => {
      window.clearTimeout(timer)
      panel.removeEventListener('wheel', expand)
      panel.removeEventListener('scroll', expand)
      panel.removeEventListener('keydown', expand)
      panel.removeEventListener('pointerdown', expand)
    }
  }, [enabled, present, gridRef, panelRef, opening])
  useLayoutEffect(() => {
    const panel = panelRef.current
    const grid = gridRef.current
    if (!enabled || !present || !panel || !grid) return
    // After a thumb drag, keep a one-row buffer around the settled viewport.
    // The independent artwork window still warms nearby rows on both sides.
    compactSweep.current = false
    let wheelUntil = 0
    const prepareWheel = () => {
      wheelUntil = performance.now() + 200
      if (compactSweep.current) {
        compactSweep.current = false
        refreshRef.current(false, 1)
      }
    }
    const onScroll = (event: Event) => {
      onBeforeScrollRef?.current?.(event)
      if (level === 2 && grid.dataset.scrollingFast === 'true' && performance.now() > wheelUntil) compactSweep.current = true
      if (settleTimerRef.current !== null) clearTimeout(settleTimerRef.current)
      settleTimerRef.current = setTimeout(() => {
        settleTimerRef.current = null
        if (pendingSweepTimerRef.current !== null) {
          clearTimeout(pendingSweepTimerRef.current)
          pendingSweepTimerRef.current = null
        }
        lastViewportCommitAtRef.current = 0
        if (compactSweep.current) {
          const offsets = latestOffsets.current
          if (!offsets) return
          const next = computeRowWindow(offsets, -gridTop(panel, grid), panel.clientHeight, true)
          setViewport(previous => sameViewport(previous, next) ? previous : next)
        } else refreshRef.current(false, 1)
      }, compactSweep.current ? SWEEP_REUSE_MS : 100)
      refreshRef.current(true)
    }
    const onPointerRelease = () => {
      if (pendingSweepTimerRef.current === null) return
      clearTimeout(pendingSweepTimerRef.current)
      pendingSweepTimerRef.current = null
      const offsets = latestOffsets.current
      if (!offsets) return
      const next = computeRowWindow(offsets, -gridTop(panel, grid), panel.clientHeight, true, 1)
      lastViewportCommitAtRef.current = 0
      setViewport(prev => sameViewport(prev, next) ? prev : next)
    }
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
    panel.addEventListener('wheel', prepareWheel, { passive: true })
    panel.addEventListener('keydown', prepareWheel)
    window.addEventListener('pointerup', onPointerRelease, { capture: true, passive: true })
    window.addEventListener('mouseup', onPointerRelease, { capture: true, passive: true })
    grid.addEventListener('focusin', onFocusIn)
    grid.addEventListener('focusout', onFocusOut)
    if (document.activeElement instanceof HTMLElement && grid.contains(document.activeElement)) {
      setFocusedId(document.activeElement.dataset.playlistTrackId)
    }
    document.fonts.addEventListener('loadingdone', onFontLoad)
    return () => {
      if (pendingScrollFrameRef.current !== null) {
        cancelAnimationFrame(pendingScrollFrameRef.current)
        pendingScrollFrameRef.current = null
      }
      if (pendingSweepTimerRef.current !== null) {
        clearTimeout(pendingSweepTimerRef.current)
        pendingSweepTimerRef.current = null
      }
      if (settleTimerRef.current !== null) {
        clearTimeout(settleTimerRef.current)
        settleTimerRef.current = null
      }
      observer.disconnect()
      panel.removeEventListener('scroll', onScroll)
      panel.removeEventListener('wheel', prepareWheel)
      panel.removeEventListener('keydown', prepareWheel)
      window.removeEventListener('pointerup', onPointerRelease, { capture: true })
      window.removeEventListener('mouseup', onPointerRelease, { capture: true })
      grid.removeEventListener('focusin', onFocusIn)
      grid.removeEventListener('focusout', onFocusOut)
      document.fonts.removeEventListener('loadingdone', onFontLoad)
    }
  }, [enabled, present, gridRef, panelRef, level, computeRowWindow, onBeforeScrollRef])
  // Track/filter changes can relocate the grid without resizing the panel.
  useLayoutEffect(() => { if (enabled && present) refresh() }, [enabled, present, offsets, trackIdsKey, refresh])
  const windows = useMemo(() => {
    // The independent measurement ruler needs no live song buttons.
    if (enabled && level === 2 && !measurement) return []
    if (!geometry?.columns) return [{ first: 0, end: enabled ? Math.min(60, tracks.length) : tracks.length }]
    const mounted = opening && level === 2 && viewport.visFirst === 0
      ? { ...viewport, end: Math.min(viewport.end, viewport.visEnd + 1) }
      : viewport
    // A partially visible row can alternate the band between N and N-1
    // rows. With modulo keys the vacant slot then moves on every jump,
    // remounting a whole row of buttons. Fill it with the next real row
    // without expanding the visibility or artwork demand calculations.
    // The first and last row are pinned outside the recycled band. At
    // either boundary fill the missing slots from the opposite side so
    // returning from the edge doesn't recreate a row of buttons and layers.
    let band = mounted
    if (uniformHeight && mounted.compactSlots) {
      const lastPinned = Math.ceil(tracks.length / geometry.columns) - 1
      const first = Math.min(mounted.first, Math.max(1, lastPinned - mounted.compactSlots))
      const end = Math.max(mounted.end, Math.min(lastPinned, Math.max(1, first) + mounted.compactSlots))
      if (first !== mounted.first || end !== mounted.end) band = { ...mounted, first, end }
    }
    return buildWindows(band,
      geometry.columns, tracks.length, [firstFocusable, lastFocusable, focusedIndex])
  }, [geometry, measurement, opening, level, enabled, uniformHeight, viewport, tracks.length, firstFocusable, lastFocusable, focusedIndex])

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
    // A far scroll may reuse the focused button for another track. The
    // original song's row is pinned in windows. Follow it without scrolling.
    const active = document.activeElement
    const id = pendingFocus.current ?? focusedId
    if (id === undefined) return
    if (!pendingFocus.current && active !== document.body &&
      (!(active instanceof HTMLElement) || !gridRef.current?.contains(active) ||
        active.dataset.playlistTrackId === id)) return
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
  const scrollLayout = useMemo<TileWindowScrollLayout | undefined>(() => {
    if (!offsets || !geometry || !geometry.columns) return undefined
    const rowStride = Math.max(...geometry.heights) + geometry.gap
    return { columns: geometry.columns, rowGap: geometry.gap, rowStride, coverWidth: geometry.coverWidth, offsets }
  }, [offsets, geometry])
  const getVisibleTrackBands = useCallback((readyMargin: number) => {
    const panel = panelRef.current
    const grid = gridRef.current
    if (!panel || !grid || !offsets || !geometry || !geometry.columns) return null
    const cached = cachedGridPosRef.current
    const useCachedPos = cached.valid
    const top = useCachedPos ? panel.scrollTop - cached.offsetTop : -gridTop(panel, grid)
    const height = useCachedPos ? cached.panelHeight : panel.clientHeight
    if (!useCachedPos) {
      cachedGridPosRef.current = {
        offsetTop: grid.offsetParent === panel ? grid.offsetTop : -top + panel.scrollTop,
        panelHeight: height,
        valid: grid.offsetParent === panel && height > 0,
      }
    }
    const totalRows = Math.max(0, offsets.length - 1)
    const bandFirst = Math.max(0, rowAfter(offsets, top - readyMargin) - 1)
    const bandEnd = Math.min(totalRows, rowAfter(offsets, top + height + readyMargin))
    const visFirst = Math.max(0, rowAfter(offsets, top) - 1)
    const visEnd = Math.min(totalRows, rowAfter(offsets, top + height))
    return {
      columns: geometry.columns,
      coverWidth: geometry.coverWidth,
      rowStride: Math.max(...geometry.heights) + geometry.gap,
      panelHeight: height,
      top,
      bottom: top + height,
      bandFirst,
      bandEnd,
      visFirst,
      visEnd,
      offsets,
    }
  }, [panelRef, gridRef, offsets, geometry])

  const visibleTrackRange = useMemo(() => geometry?.columns
    ? { first: viewport.visFirst * geometry.columns, end: viewport.visEnd * geometry.columns, columns: geometry.columns }
    : undefined, [geometry, viewport.visFirst, viewport.visEnd])

  const bounded = Boolean(offsets && isCurrentMeasurement)

  return {
    windows, viewport, uniformHeight, spacerHeight, getTrackIndex, moveToIndex, focusIndex, refresh,
    scrollLayout, getVisibleTrackBands, visibleTrackRange,
    bounded, measuring: enabled && !isCurrentMeasurement,
  }
}
