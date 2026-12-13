// In-page probe for drag-memory-500mb.
// Two modes:
//   light -> ONLY continuous rAF timestamps + read-only DOM/state queries (zero observer/proxy overhead)
//   diag  -> additionally records LongTask, Image/decode counts, DOM img stats, and __SPMUSIC_DIAG_EVENTS__
window.__installDrag500Probe = function (options = {}) {
  if (window.__drag500Probe) return window.__drag500Probe
  const mode = options.mode === 'diag' ? 'diag' : 'light'
  const frameTimes = []
  let scrollTracking = false
  let trackedPanel = null
  let lastTrackedScrollTop = null
  const scrollTimeline = []
  const movingCovers = []
  let coverCatalog = null
  const pointerEvents = []
  let rafId = 0
  let running = true
  const onRaf = (ts) => {
    frameTimes.push(ts)
    if (scrollTracking) {
      if (!trackedPanel || !trackedPanel.isConnected) {
        trackedPanel = document.querySelector('.playlist-panel')
      }
      if (trackedPanel) {
        const st = trackedPanel.scrollTop
        if (st !== lastTrackedScrollTop) {
          lastTrackedScrollTop = st
          scrollTimeline.push([ts, st])
          // Diagnostic only. Count unmounted rows in the expected viewport
          // and keep numeric aggregates, never per-frame image URLs.
          if (coverCatalog && ts - (movingCovers.at(-1)?.ts ?? -Infinity) >= 150) {
            const view = getVisibleCards(coverCatalog)
            if (view) movingCovers.push({
              ts, scrollTop: st, expected: view.cards.length,
              opaque: view.cards.filter(card => card.opaque).length,
              missing: view.missingDomCount, withCover: view.withCoverSummary,
            })
          }
        }
      }
    }
    if (running) rafId = requestAnimationFrame(onRaf)
  }
  rafId = requestAnimationFrame(onRaf)

  const onPointerCapture = (type) => (ev) => {
    if (!scrollTracking) return
    pointerEvents.push({
      type,
      t: performance.now(),
      x: ev.clientX,
      y: ev.clientY,
      button: ev.button,
    })
  }
  const onPointerDownCap = onPointerCapture('pointerdown')
  const onPointerUpCap = onPointerCapture('pointerup')
  window.addEventListener('pointerdown', onPointerDownCap, { capture: true, passive: true })
  window.addEventListener('pointerup', onPointerUpCap, { capture: true, passive: true })

  function startScrollTrack(catalog) {
    coverCatalog = mode === 'diag' ? catalog : null
    movingCovers.length = 0
    scrollTimeline.length = 0
    pointerEvents.length = 0
    trackedPanel = document.querySelector('.playlist-panel')
    const st = trackedPanel ? trackedPanel.scrollTop : null
    lastTrackedScrollTop = st
    const t = performance.now()
    if (st !== null) scrollTimeline.push([t, st])
    scrollTracking = true
    return { t, scrollTop: st }
  }

  function stopScrollTrack() {
    scrollTracking = false
    coverCatalog = null
    if (!trackedPanel || !trackedPanel.isConnected) {
      trackedPanel = document.querySelector('.playlist-panel')
    }
    const t = performance.now()
    const st = trackedPanel ? trackedPanel.scrollTop : null
    if (st !== null && st !== lastTrackedScrollTop) {
      lastTrackedScrollTop = st
      scrollTimeline.push([t, st])
    }
    return {
      t,
      movingCovers: movingCovers.slice(),
      scrollTop: st,
      scrollTimeline: scrollTimeline.slice(),
      pointerEvents: pointerEvents.slice(),
    }
  }

  const longTasks = []
  let longTaskObserver = null
  const diagCounters = {
    tempImagesConstructed: 0,
    tempImagesRemovedSrc: 0,
    decodeCalls: 0,
    imgLoadEvents: 0,
    imgErrorEvents: 0,
    coverLoadEvents: 0,
    coverErrorEvents: 0,
  }
  if (mode === 'diag') {
    window.__SPMUSIC_DIAG_EVENTS__ = window.__SPMUSIC_DIAG_EVENTS__ || []
    try {
      longTaskObserver = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          longTasks.push({ startTime: entry.startTime, duration: entry.duration })
        }
      })
      longTaskObserver.observe({ entryTypes: ['longtask'] })
    } catch { /* unsupported */ }

    const OrigImage = window.Image
    window.Image = new Proxy(OrigImage, {
      construct(target, args, newTarget) {
        diagCounters.tempImagesConstructed += 1
        const inst = Reflect.construct(target, args, newTarget)
        const t0 = performance.now()
        let active = true
        const origRemove = inst.removeAttribute.bind(inst)
        inst.removeAttribute = function (name) {
          if (active && String(name).toLowerCase() === 'src') {
            active = false
            diagCounters.tempImagesRemovedSrc += 1
            window.__SPMUSIC_DIAG_EVENTS__.push({ k: 'tempImgRelease', t: performance.now(), dur: performance.now() - t0 })
          }
          return origRemove(name)
        }
        return inst
      },
    })

    if (typeof HTMLImageElement !== 'undefined' && typeof HTMLImageElement.prototype.decode === 'function') {
      const origDecode = HTMLImageElement.prototype.decode
      HTMLImageElement.prototype.decode = function (...args) {
        diagCounters.decodeCalls += 1
        const t0 = performance.now()
        return origDecode.apply(this, args).finally(() => {
          window.__SPMUSIC_DIAG_EVENTS__.push({ k: 'imgDecode', t: t0, dur: performance.now() - t0 })
        })
      }
    }

    document.addEventListener('load', (e) => {
      if (e.target && e.target.tagName === 'IMG') {
        diagCounters.imgLoadEvents += 1
        const t = performance.now()
        window.__SPMUSIC_DIAG_EVENTS__.push({ k: 'domImgLoad', t })
        const card = e.target.closest?.('[data-playlist-track-id]')
        if (card?.dataset?.playlistTrackId) {
          window.__P2_COVER_TRACE__ = window.__P2_COVER_TRACE__ || []
          window.__P2_COVER_TRACE__.push({ k: 'imgLoad', id: card.dataset.playlistTrackId, t })
        }
      }
    }, true)
    document.addEventListener('error', (e) => {
      if (e.target && e.target.tagName === 'IMG') {
        diagCounters.imgErrorEvents += 1
        window.__SPMUSIC_DIAG_EVENTS__.push({ k: 'domImgError', t: performance.now() })
      }
    }, true)
    window.addEventListener('spmusic:playlist-cover-image-load', () => { diagCounters.coverLoadEvents += 1 }, true)
    window.addEventListener('spmusic:playlist-cover-image-error', () => { diagCounters.coverErrorEvents += 1 }, true)
  }

  function getPanelGeometry() {
    const panel = document.querySelector('.playlist-panel')
    const grid = panel?.querySelector('.playlist-grid')
    if (!panel || !grid) return null
    const rect = panel.getBoundingClientRect()
    const gap = panel.offsetWidth - panel.clientWidth
    const cards = [...grid.querySelectorAll('[data-playlist-track-id]')]
    const sampleCard = cards[0]
    const rowHeight = sampleCard ? sampleCard.getBoundingClientRect().height : 0
    const rowGap = Number.parseFloat(getComputedStyle(grid).rowGap) || 0
    const columns = getComputedStyle(grid).gridTemplateColumns.trim().split(/\s+/).length
    return {
      panelRect: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height },
      scrollTop: panel.scrollTop,
      scrollHeight: panel.scrollHeight,
      clientHeight: panel.clientHeight,
      offsetWidth: panel.offsetWidth,
      clientWidth: panel.clientWidth,
      scrollbarGap: gap,
      scrollbarX: rect.right - Math.max(4, gap / 2),
      columns,
      rowStride: rowHeight + rowGap,
      cardCount: cards.length,
      layoutLevel: grid.dataset.layoutLevel || null,
    }
  }

  function getGridViewportSpec() {
    const panel = document.querySelector('.playlist-panel')
    const grid = panel?.querySelector('.playlist-grid')
    if (!panel || !grid) return null
    const bounds = panel.getBoundingClientRect()
    const gridRect = grid.getBoundingClientRect()
    const dock = [...document.querySelectorAll('.playlist-playback-dock')].find((el) => {
      const r = el.getBoundingClientRect()
      return r.width > 0 && r.height > 0 && r.bottom > bounds.top && r.top < bounds.bottom
    })
    const dockTop = dock ? dock.getBoundingClientRect().top : null
    const visibleBottom = Math.min(bounds.bottom, dockTop ?? bounds.bottom)
    const cards = [...grid.querySelectorAll('[data-playlist-track-id]')]
    const sampleCard = cards[0]
    const rowHeight = sampleCard ? sampleCard.getBoundingClientRect().height : 0
    const rowGap = Number.parseFloat(getComputedStyle(grid).rowGap) || 0
    const columns = getComputedStyle(grid).gridTemplateColumns.trim().split(/\s+/).length
    return {
      panelRect: { left: bounds.left, top: bounds.top, right: bounds.right, bottom: bounds.bottom, width: bounds.width, height: bounds.height },
      dockTop,
      visibleBottom,
      gridRectTop: gridRect.top,
      gridOffsetTop: gridRect.top - bounds.top + panel.scrollTop,
      scrollTop: panel.scrollTop,
      scrollHeight: panel.scrollHeight,
      clientHeight: panel.clientHeight,
      columns,
      rowHeight,
      rowGap,
      rowStride: rowHeight + rowGap,
      mountedCardCount: cards.length,
    }
  }

  function isElementAndAncestorsVisible(el, stopAncestor) {
    if (!el) return false
    const r = el.getBoundingClientRect()
    if (!(r.width > 0 && r.height > 0)) return false
    let cur = el
    while (cur && cur.nodeType === 1) {
      const cs = getComputedStyle(cur)
      if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) <= 0.95) {
        return false
      }
      if (cur === stopAncestor) break
      cur = cur.parentElement
    }
    return true
  }

  function inspectDomCard(card, panel) {
    const img = card.querySelector('img.playlist-card-cover-image, img.playlist-card-cover-image-eager, img')
    const opacity = img ? Number(getComputedStyle(img).opacity) : 0
    const ancestorVisible = img ? isElementAndAncestorsVisible(img, panel) : false
    const src = img ? (img.currentSrc || img.src || null) : null
    const loaded = Boolean(img && img.complete && img.naturalWidth > 0)
    const nonPlaceholder = Boolean(src && !/^data:image\/svg\+xml/i.test(src))
    const opaque = Boolean(loaded && ancestorVisible && opacity > 0.95 && nonPlaceholder)
    return {
      id: card.dataset.playlistTrackId,
      mounted: true,
      unavailable: card.getAttribute('data-unavailable') === 'true',
      songKey: card.getAttribute('data-song-key') || null,
      coverState: card.getAttribute('data-cover-state') || null,
      src,
      naturalWidth: img ? img.naturalWidth : 0,
      naturalHeight: img ? img.naturalHeight : 0,
      loaded,
      ancestorVisible,
      opaque,
      opacity,
    }
  }

  function getVisibleCards(opts = {}) {
    const panel = document.querySelector('.playlist-panel')
    const grid = panel?.querySelector('.playlist-grid')
    if (!panel || !grid) return null
    const bounds = panel.getBoundingClientRect()
    const dock = [...document.querySelectorAll('.playlist-playback-dock')].find((el) => {
      const r = el.getBoundingClientRect()
      return r.width > 0 && r.height > 0 && r.bottom > bounds.top && r.top < bounds.bottom
    })
    const bottom = Math.min(bounds.bottom, dock ? dock.getBoundingClientRect().top : bounds.bottom)
    const allDomCards = [...grid.querySelectorAll('[data-playlist-track-id]')]
    const visibleDomCards = allDomCards.filter((card) => {
      const r = card.getBoundingClientRect()
      return r.width > 0 && r.bottom > bounds.top && r.top < bottom
    })

    const orderedTrackIds = Array.isArray(opts.orderedTrackIds) && opts.orderedTrackIds.length ? opts.orderedTrackIds : null
    const noCoverSet = new Set(Array.isArray(opts.noCoverTrackIds) ? opts.noCoverTrackIds : [])

    const style = getComputedStyle(grid)
    const columns = style.gridTemplateColumns.trim().split(/\s+/).length
    const rowGap = Number.parseFloat(style.rowGap) || 0
    const sampleCard = visibleDomCards[0] || allDomCards[0]
    const rowHeight = sampleCard ? sampleCard.getBoundingClientRect().height : 0
    const rowStride = rowHeight + rowGap

    let cards = null
    let domOnlyExtraIds = []
    let expectedFirstRow = null
    let expectedEndRow = null

    if (orderedTrackIds && columns > 0 && rowStride > 0 && rowHeight > 0) {
      const indexById = new Map()
      for (let i = 0; i < orderedTrackIds.length; i++) indexById.set(orderedTrackIds[i], i)
      const domById = new Map()
      for (const c of allDomCards) domById.set(c.dataset.playlistTrackId, c)

      // Anchor using an actual mounted card intersecting/near viewport so hero/spacer/layout scale are exact
      const anchorCard = visibleDomCards.find((c) => indexById.has(c.dataset.playlistTrackId))
        || allDomCards.find((c) => indexById.has(c.dataset.playlistTrackId))
      const totalRows = Math.ceil(orderedTrackIds.length / columns)
      let firstRow = 0
      let endRow = 0
      if (anchorCard) {
        const anchorIdx = indexById.get(anchorCard.dataset.playlistTrackId)
        const anchorRow = Math.floor(anchorIdx / columns)
        const anchorTop = anchorCard.getBoundingClientRect().top
        // Row r is visible iff top(r) + rowHeight > bounds.top + 0.5 and top(r) < bottom - 0.5
        firstRow = Math.max(0, anchorRow + Math.ceil((bounds.top + 0.5 - rowHeight - anchorTop) / rowStride))
        endRow = Math.min(totalRows, anchorRow + Math.floor((bottom - 0.5 - anchorTop) / rowStride) + 1)
      } else {
        const gridTop = grid.getBoundingClientRect().top
        firstRow = Math.max(0, Math.ceil((bounds.top + 0.5 - rowHeight - gridTop) / rowStride))
        endRow = Math.min(totalRows, Math.floor((bottom - 0.5 - gridTop) / rowStride) + 1)
      }
      if (endRow < firstRow) endRow = firstRow
      expectedFirstRow = firstRow
      expectedEndRow = endRow

      const startIdx = firstRow * columns
      const endIdx = Math.min(orderedTrackIds.length, endRow * columns)
      const expectedIds = orderedTrackIds.slice(startIdx, endIdx)
      const expectedSet = new Set(expectedIds)
      domOnlyExtraIds = visibleDomCards
        .map((c) => c.dataset.playlistTrackId)
        .filter((id) => !expectedSet.has(id))

      cards = expectedIds.map((id) => {
        const card = domById.get(id)
        const isNoCover = noCoverSet.has(id)
        if (!card) {
          return {
            id,
            mounted: false,
            unavailable: isNoCover,
            isNoCover,
            songKey: null,
            coverState: 'unmounted',
            src: null,
            naturalWidth: 0,
            naturalHeight: 0,
            loaded: false,
            ancestorVisible: false,
            opaque: false,
            opacity: 0,
          }
        }
        const inspected = inspectDomCard(card, panel)
        return {
          ...inspected,
          isNoCover: Boolean(isNoCover || inspected.unavailable),
        }
      })
    } else {
      cards = visibleDomCards.map((card) => {
        const inspected = inspectDomCard(card, panel)
        return {
          ...inspected,
          isNoCover: Boolean(noCoverSet.has(inspected.id) || inspected.unavailable),
        }
      })
    }

    const uniqueLoadedSrc = new Set()
    for (const c of cards) {
      if (c.loaded && c.src) uniqueLoadedSrc.add(c.src)
    }
    const missingDomCount = cards.filter((c) => !c.mounted).length
    const coverCards = cards.filter((c) => !c.isNoCover)
    return {
      scrollTop: panel.scrollTop,
      scrollHeight: panel.scrollHeight,
      clientHeight: panel.clientHeight,
      dockTop: bottom < bounds.bottom ? bottom : null,
      columns,
      rowStride,
      expectedFirstRow,
      expectedEndRow,
      domVisibleCount: visibleDomCards.length,
      mountedCount: cards.length - missingDomCount,
      missingDomCount,
      uniqueLoadedSrcCount: uniqueLoadedSrc.size,
      domOnlyExtraIds,
      withCoverSummary: {
        total: coverCards.length,
        loaded: coverCards.filter((c) => c.loaded).length,
        opaque: coverCards.filter((c) => c.opaque).length,
      },
      cards,
    }
  }

  function getDomImageSummary() {
    const imgs = [...document.images]
    const listImgs = [...document.querySelectorAll('.playlist-grid img')]
    const uniqueSrc = new Set()
    let totalPixels = 0
    let loadedCount = 0
    for (const img of imgs) {
      if (img.currentSrc || img.src) uniqueSrc.add(img.currentSrc || img.src)
      if (img.complete && img.naturalWidth > 0) {
        loadedCount += 1
        totalPixels += img.naturalWidth * img.naturalHeight
      }
    }
    const uniqueListSrc = new Set()
    let listLoaded = 0
    for (const img of listImgs) {
      if (img.currentSrc || img.src) uniqueListSrc.add(img.currentSrc || img.src)
      if (img.complete && img.naturalWidth > 0) listLoaded += 1
    }
    return {
      totalImgs: imgs.length,
      loadedImgs: loadedCount,
      uniqueSrcCount: uniqueSrc.size,
      totalPixels,
      listImgs: listImgs.length,
      listLoadedImgs: listLoaded,
      uniqueListSrcCount: uniqueListSrc.size,
      mountedCards: document.querySelectorAll('.playlist-grid [data-playlist-track-id]').length,
    }
  }

  function flushAll() {
    running = false
    scrollTracking = false
    if (rafId) cancelAnimationFrame(rafId)
    window.removeEventListener('pointerdown', onPointerDownCap, true)
    window.removeEventListener('pointerup', onPointerUpCap, true)
    try { longTaskObserver?.disconnect() } catch { /* ignore */ }
    return {
      mode,
      frameTimes: frameTimes.slice(),
      scrollTimeline: scrollTimeline.slice(),
      pointerEvents: pointerEvents.slice(),
      longTasks: longTasks.slice(),
      diagCounters: { ...diagCounters },
      diagEvents: mode === 'diag' ? (window.__SPMUSIC_DIAG_EVENTS__ || []).slice() : [],
      p2Trace: mode === 'diag' && Array.isArray(window.__P2_COVER_TRACE__) ? window.__P2_COVER_TRACE__.slice() : [],
      p4Ablation: window.__P4_ABLATION__ ? { ...window.__P4_ABLATION__ } : null,
    }
  }

  window.__drag500Probe = {
    mode,
    now: () => performance.now(),
    getPanelGeometry,
    getGridViewportSpec,
    getVisibleCards,
    getDomImageSummary,
    startScrollTrack,
    stopScrollTrack,
    getLedger: () => (typeof window.__SPMUSIC_ARTWORK_LEDGER__ === 'function' ? window.__SPMUSIC_ARTWORK_LEDGER__() : null),
    flushAll,
  }
  return { ok: true, mode, rafCount: frameTimes.length }
}
