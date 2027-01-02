import { flushSync } from 'react-dom'
import { useLayoutEffect, useState, type RefObject } from 'react'
import { collectionReadyMargin } from '../model/playlistScrollReadiness'

type View = { firstRow: number; endRow: number; stride: number; columns: number; level: number; tail?: number }

// Search and folder pages share one scroll surface across several windows.
// Read and classify every grid before React changes any of their children.
type ScrollStep = (commits: Array<() => void>) => void
const panelSteps = new WeakMap<HTMLElement, Set<ScrollStep>>()
function observeScroll(panel: HTMLElement, step: ScrollStep) {
  let steps = panelSteps.get(panel)
  if (!steps) {
    steps = new Set()
    panelSteps.set(panel, steps)
    panel.addEventListener('scroll', runScrollSteps, { passive: true })
  }
  steps.add(step)
  return () => {
    steps.delete(step)
    if (!steps.size) {
      panel.removeEventListener('scroll', runScrollSteps)
      panelSteps.delete(panel)
    }
  }
}

function runScrollSteps(event: Event) {
  const steps = panelSteps.get(event.currentTarget as HTMLElement)
  if (!steps) return
  const commits: Array<() => void> = []
  for (const step of steps) step(commits)
  if (commits.length) flushSync(() => { for (const commit of commits) commit() })
}

type Options = {
  enabled: boolean
  count: number
  level: number
  estimatedStride: number
  initialColumns: number
  sampleTiles: boolean
  loading: boolean
  measureKey: string
  songs: boolean
  naturalHeight?: boolean
  prioritizeViewport?: boolean
}

// All collection grids keep their native scroll panel and a full-height spacer.
// A jump replaces only the viewport and one adjacent row on each side. Wheel
// and keyboard navigation use the original six-row decoded buffer.
export function useCollectionRenderWindow(
  panelRef: RefObject<HTMLElement | null>,
  listRef: RefObject<HTMLDivElement | null>,
  spaceRef: RefObject<HTMLDivElement | null>,
  { enabled, count, level, estimatedStride, initialColumns, sampleTiles, loading, measureKey, songs, naturalHeight, prioritizeViewport }: Options,
) {
  const [view, setView] = useState<View>({ firstRow: 0, endRow: 0, stride: estimatedStride, columns: initialColumns, level: -1 })
  const measured = view.level === level
  const hasPrevious = view.level >= 0
  const stride = hasPrevious && view.stride > 0 ? view.stride : estimatedStride
  const columns = hasPrevious && view.columns > 0 ? view.columns : initialColumns
  const totalRows = Math.ceil(count / columns)
  const firstRow = Math.min(Math.max(0, totalRows - 1), hasPrevious ? view.firstRow : 0)
  const endRow = Math.max(firstRow + 1, hasPrevious ? view.endRow : Math.ceil(1000 / stride) + 2)

  useLayoutEffect(() => {
    const panel = panelRef.current, list = listRef.current, space = spaceRef.current
    if (!enabled || loading || !panel || !list || !space) return
    let width = 0, height = 0, listWidth = 0, listHeight = 0, childCount = 0
    let rowStride = estimatedStride, columnCount = initialColumns
    let tail: number | undefined
    let previous: View | undefined
    let anchor = panel.scrollTop
    // On a dense top entry the navigation animates the viewport plus one
    // adjacent row. Let the first ResizeObserver delivery queue the rest of
    // the six-row buffer after layout. Input always takes precedence.
    let pendingBuffer = prioritizeViewport && sampleTiles && anchor === 0
    let anchorTime = performance.now()
    let compact = panel.dataset.quickIndexScrubbing === 'true'
    let scrubbing = compact
    let scrollingFast = false
    let lastFastCommitAt = 0
    let lastScrollTop = panel.scrollTop
    let lastDirection: -1 | 0 | 1 = 0
    let wheelUntil = 0
    let settle: ReturnType<typeof setTimeout> | undefined
    let fastSettle: ReturnType<typeof setTimeout> | undefined
    let pendingSweep: ReturnType<typeof setTimeout> | undefined
    const clearPendingSweep = () => {
      if (pendingSweep !== undefined) {
        clearTimeout(pendingSweep)
        pendingSweep = undefined
      }
    }
    const setScrollingFast = (fast: boolean) => {
      if (scrollingFast === fast) return
      scrollingFast = fast
      if (fast) {
        lastFastCommitAt = 0
        list.dataset.scrollingFast = 'true'
        const nextCount = (Number(panel.dataset.collectionFastCount) || 0) + 1
        panel.dataset.collectionFastCount = String(nextCount)
      } else {
        delete list.dataset.scrollingFast
        const nextCount = (Number(panel.dataset.collectionFastCount) || 0) - 1
        if (nextCount > 0) panel.dataset.collectionFastCount = String(nextCount)
        else delete panel.dataset.collectionFastCount
        lastDirection = 0
      }
      panel.dispatchEvent(new CustomEvent('spmusic:collection-fast-scroll', { detail: { fast } }))
    }
    const update = (sync: boolean, commits?: Array<() => void>) => {
      const top = panel.getBoundingClientRect().top - space.getBoundingClientRect().top
      const rows = Math.ceil(count / columnCount)
      if (sync) pendingBuffer = false
      const margin = compact || pendingBuffer ? rowStride : collectionReadyMargin(rowStride)
      // A folder/search panel may contain several independent grids. Clip
      // both edges against this grid before calculating its mounted buffer.
      const start = Math.min(rows - 1, Math.max(0, Math.floor((top - margin) / rowStride)))
      const end = Math.min(rows, Math.max(start + 1, Math.ceil((top + height + margin) / rowStride)))
      if (previous?.firstRow === start && previous.endRow === end &&
        previous.columns === columnCount && previous.stride === rowStride && previous.tail === tail) return
      const next = { firstRow: start, endRow: end, stride: rowStride, columns: columnCount, level, tail }
      previous = next
      if (sync) {
        lastFastCommitAt = performance.now()
        if (commits) commits.push(() => setView(next))
        else flushSync(() => setView(next))
      } else setView(next)
    }
    const scheduleSweepUpdate = (commits: Array<() => void>) => {
      const now = performance.now()
      const elapsed = now - lastFastCommitAt
      if (lastFastCommitAt === 0 || elapsed >= 36) {
        clearPendingSweep()
        update(true, commits)
        return
      }
      if (pendingSweep === undefined) {
        pendingSweep = setTimeout(() => {
          pendingSweep = undefined
          update(true)
        }, Math.max(16, Math.ceil(36 - elapsed)))
      }
    }
    if (compact) setScrollingFast(true)
    const measure = () => {
      width = panel.clientWidth
      height = panel.clientHeight
      listWidth = list.clientWidth
      listHeight = list.clientHeight
      childCount = list.childElementCount
      const style = getComputedStyle(list)
      const tracks = style.gridTemplateColumns.trim().split(/\s+/).filter(Boolean)
      columnCount = Math.max(1, tracks.length || initialColumns)
      // offsetHeight rounds each card to an integer. Changing the leading
      // buffer from one row to six would then move the same song by five
      // rounding errors. Resolved grid tracks exclude animation transforms.
      // Recover WebView2's 1/64 CSS pixel units from the serialized lengths.
      const tracksY = style.gridTemplateRows.trim().split(/\s+/)
      const samples = sampleTiles ? Math.max(2, Math.ceil(12 / columnCount)) : 1
      let size = 0
      for (const track of tracksY.slice(0, samples)) {
        if (/^[\d.]+px$/.test(track)) size = Math.max(size, Number.parseFloat(track))
      }
      if (!size) size = (list.firstElementChild as HTMLElement | null)?.offsetHeight ?? 0
      const gap = Number.parseFloat(style.rowGap) || 0
      if (naturalHeight) {
        // Management tiles wrap with flex, while row and text layouts use
        // grid. Use the untransformed border box, including fractional pixels.
        const card = list.firstElementChild
        if (!card || !listWidth) return
        const box = getComputedStyle(card)
        size = Number.parseFloat(box.height) || size
        if (style.display === 'flex') {
          const inline = listWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
          const columnGap = parseFloat(style.columnGap) || 0
          const cardWidth = parseFloat(box.width)
          if (cardWidth > 0) columnCount = Math.max(1, Math.floor((inline + columnGap) / (cardWidth + columnGap)))
        }
        tail = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom) - gap
      }
      rowStride = size ? Math.round((size + gap) * 64) / 64 : estimatedStride
      update(false)
    }
    const restore = () => {
      clearTimeout(settle)
      clearTimeout(fastSettle)
      clearPendingSweep()
      setScrollingFast(false)
      if (!compact) return
      compact = false
      anchor = panel.scrollTop
      lastScrollTop = panel.scrollTop
      lastDirection = 0
      update(true)
    }
    const prepare = () => {
      wheelUntil = performance.now() + 200
      if (pendingBuffer && !compact) update(true)
      if (!scrubbing) restore()
    }
    const onQuickIndexScrub = (event: Event) => {
      const detail = (event as CustomEvent<{ active?: boolean; moving?: boolean }>).detail
      const active = Boolean(detail?.active)
      const moving = detail?.moving !== undefined ? Boolean(detail.moving) : active
      scrubbing = active
      if (active && moving) {
        clearTimeout(settle)
        clearTimeout(fastSettle)
        compact = true
        setScrollingFast(true)
        anchor = panel.scrollTop
        anchorTime = performance.now()
        fastSettle = setTimeout(() => {
          clearPendingSweep()
          if (compact) update(true)
          setScrollingFast(false)
        }, 120)
      } else if (active && !moving) {
        clearPendingSweep()
        clearTimeout(fastSettle)
        if (compact) update(true)
        setScrollingFast(false)
      } else {
        clearPendingSweep()
        clearTimeout(fastSettle)
        if (compact) update(true)
        setScrollingFast(false)
        if (compact) {
          clearTimeout(settle)
          settle = setTimeout(restore, 240)
        }
      }
    }
    const onScroll: ScrollStep = commits => {
      const next = panel.scrollTop
      const now = performance.now()
      const direction: -1 | 0 | 1 = next > lastScrollTop ? 1 : next < lastScrollTop ? -1 : 0
      lastScrollTop = next
      if (scrubbing || (now > wheelUntil && Math.abs(next - anchor) > rowStride * 5)) {
        compact = true
        setScrollingFast(true)
      }
      if (compact || now <= wheelUntil || now - anchorTime > 64) {
        anchor = next
        anchorTime = now
      }
      if (compact) {
        clearTimeout(settle)
        if (!scrubbing) settle = setTimeout(restore, 240)
        clearTimeout(fastSettle)
        fastSettle = setTimeout(() => {
          clearPendingSweep()
          update(true)
          setScrollingFast(false)
        }, 120)
        if (scrollingFast) {
          const reversed = direction !== 0 && lastDirection !== 0 && direction !== lastDirection
          if (direction !== 0) lastDirection = direction
          if (reversed) {
            clearPendingSweep()
            update(true, commits)
            return
          }
          scheduleSweepUpdate(commits)
          return
        }
      }
      update(true, commits)
    }
    const release = () => {
      if (scrubbing || !scrollingFast) return
      clearTimeout(fastSettle)
      clearPendingSweep()
      update(true)
      setScrollingFast(false)
    }
    measure()
    const observer = new ResizeObserver(() => {
      const expand = pendingBuffer
      pendingBuffer = false
      if (
        width !== panel.clientWidth ||
        height !== panel.clientHeight ||
        listWidth !== list.clientWidth ||
        (list.childElementCount === childCount && listHeight !== list.clientHeight)
      ) {
        measure()
      } else {
        childCount = list.childElementCount
        listHeight = list.clientHeight
        if (expand) update(false)
      }
    })
    observer.observe(panel)
    observer.observe(list)
    const stopScroll = observeScroll(panel, onScroll)
    window.addEventListener('pointerup', release, true)
    window.addEventListener('mouseup', release, true)
    panel.addEventListener('wheel', prepare, { passive: true })
    panel.addEventListener('keydown', prepare)
    panel.addEventListener('spmusic:quick-index-scrub', onQuickIndexScrub)
    document.fonts?.addEventListener?.('loadingdone', measure)
    return () => {
      clearTimeout(settle)
      clearTimeout(fastSettle)
      clearPendingSweep()
      setScrollingFast(false)
      observer.disconnect()
      stopScroll()
      window.removeEventListener('pointerup', release, true)
      window.removeEventListener('mouseup', release, true)
      panel.removeEventListener('wheel', prepare)
      panel.removeEventListener('keydown', prepare)
      panel.removeEventListener('spmusic:quick-index-scrub', onQuickIndexScrub)
      document.fonts?.removeEventListener?.('loadingdone', measure)
    }
  }, [enabled, loading, count, level, estimatedStride, initialColumns, sampleTiles, measureKey, panelRef, listRef, spaceRef, naturalHeight, prioritizeViewport])

  return {
    enabled, measured: !enabled || measured, stride, columns,
    first: enabled ? firstRow * columns : 0,
    end: enabled ? Math.min(count, Math.max(endRow * columns, songs && !hasPrevious ? 24 : 0)) : count,
    spaceStyle: enabled ? { position: 'relative' as const, height: totalRows * stride + (view.tail ?? (songs ? 56 : 50)) } : undefined,
    gridStyle: enabled ? { position: 'absolute' as const, insetInline: 0, top: firstRow * stride } : undefined,
  }
}
