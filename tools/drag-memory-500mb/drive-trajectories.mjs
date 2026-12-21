// Monotonic native scrollbar trajectory driver for drag-memory-500mb.
// Connects via Node 24 built-in WebSocket to WebView2 CDP, installs page-probe.js,
// verifies memory mode & playback, drives R1 / R2 / R3 / R4 via real native mouse
// events over the playlist panel's scrollbar, and exports aligned gesture + frame data.
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { burstTargets } from './tool-meta.mjs'

const args = process.argv.slice(2)
const arg = (name, fallback) => {
  const idx = args.indexOf('--' + name)
  return idx >= 0 && args[idx + 1] !== undefined ? args[idx + 1] : fallback
}
const port = Number(arg('port', 9891))
const outDir = resolve(arg('out', '.'))
const expectedMode = arg('mode', 'normal') // 'normal' | 'low'
const trajectory = arg('trajectory', 'R1') // 'R1' | 'R2-40' | 'R2-20' | 'R3' | 'R4'
const probeMode = arg('probe', 'light') // 'light' | 'diag'
const preDragMs = Number(arg('pre-drag-ms', 15000))
const postIdleMs = Number(arg('post-idle-ms', 60000))
const r1Laps = Number(arg('laps', 10))
const r1Warmup = Number(arg('warmup', 2))
const toolVersion = arg('tool-version', 'round2-v2')
const repeatIndex = Number(arg('repeat-index', 1))
const runIdentityKey = arg('run-identity-key', null)
const traceChrome = args.includes('--chrome-trace')
const shiftTargets = args.includes('--shift-targets')
const memoryInfra = args.includes('--memory-infra') && !traceChrome
const skipPrewarmCheck = args.includes('--skip-leave-list') ? false : args.includes('--leave-list')

mkdirSync(outDir, { recursive: true })
const sleep = (ms) => delay(ms)

class CdpClient {
  constructor(ws) {
    this.ws = ws
    this.nextId = 0
    this.pending = new Map()
    this.handlers = new Map()
    ws.addEventListener('message', (ev) => {
      let msg
      try { msg = JSON.parse(ev.data) } catch { return }
      if (msg.method) {
        const fn = this.handlers.get(msg.method)
        if (fn) fn(msg.params)
        return
      }
      const p = this.pending.get(msg.id)
      if (!p) return
      this.pending.delete(msg.id)
      clearTimeout(p.timer)
      if (msg.error) p.reject(new Error(`${p.method}: ${JSON.stringify(msg.error)}`))
      else p.resolve(msg.result)
    })
  }
  static async connect(cdpPort) {
    let target = null
    for (let i = 0; i < 120; i++) {
      try {
        const list = await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json()
        target = list.find((t) => t.type === 'page' && /tauri\.localhost/.test(t.url))
      } catch { /* wait */ }
      if (target) break
      await sleep(200)
    }
    if (!target) throw new Error(`CDP target not found on port ${cdpPort}`)
    const ws = new WebSocket(target.webSocketDebuggerUrl)
    await new Promise((res, rej) => {
      ws.addEventListener('open', res, { once: true })
      ws.addEventListener('error', rej, { once: true })
    })
    const client = new CdpClient(ws)
    client.targetUrl = target.url
    return client
  }
  on(method, fn) { this.handlers.set(method, fn) }
  send(method, params = {}, timeoutMs = 60000) {
    return new Promise((res, rej) => {
      const id = ++this.nextId
      const timer = setTimeout(() => {
        this.pending.delete(id)
        rej(new Error(`CDP timeout: ${method}`))
      }, timeoutMs)
      this.pending.set(id, { resolve: res, reject: rej, timer, method })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }
  async evaluate(expression, timeoutMs = 60000) {
    const res = await this.send('Runtime.evaluate', {
      expression, awaitPromise: true, returnByValue: true, userGesture: true,
    }, timeoutMs)
    if (res.exceptionDetails) {
      throw new Error(`Eval error: ${res.exceptionDetails.exception?.description || res.exceptionDetails.text}`)
    }
    return res.result.value
  }
  close() { try { this.ws.close() } catch { /* ignore */ } }
}

const cdp = await CdpClient.connect(port)
const probeScript = readFileSync(new URL('./page-probe.js', import.meta.url), 'utf8')

const runRecord = {
  trajectory,
  expectedMode,
  probeMode,
  toolVersion,
  repeatIndex,
  runIdentityKey,
  preDragMs,
  postIdleMs,
  laps: r1Laps,
  shiftTargets,
  warmup: r1Warmup,
  startedAtUtc: new Date().toISOString(),
  startedPerfMs: null,
  targetUrl: cdp.targetUrl,
  webviewMemoryMode: null,
  viewport: null,
  clockSyncStart: null,
  clockSyncEnd: null,
  catalogMeta: null,
  r2Calibration: null,
  playbackBefore: null,
  playbackAfter: null,
  preDragSamples: [],
  marks: {},
  gestures: [],
  stations: [],
  ledgers: [],
  r4Results: [],
  postReleaseCheckpoints: [],
  postIdleMarks: {},
  probeDump: null,
  chromeTraceFile: null,
  errors: [],
}

scenario: try {
  // 1. Verify WebView2 memory mode via Tauri IPC
  const modeInfo = await cdp.evaluate(`window.__TAURI_INTERNALS__.invoke('get_webview_memory_mode')`)
  runRecord.webviewMemoryMode = modeInfo
  assert(modeInfo, 'get_webview_memory_mode returned null')
  assert.equal(modeInfo.forcedByHost, false, 'forcedByHost must be false')
  assert.equal(modeInfo.lowMemory, expectedMode === 'low', `lowMemory mismatch: ${JSON.stringify(modeInfo)}`)
  assert.equal(modeInfo.activeLowMemory, expectedMode === 'low', `activeLowMemory mismatch: ${JSON.stringify(modeInfo)}`)

  // Verify viewport & DPR
  const vp = await cdp.evaluate(`({ innerWidth, innerHeight, devicePixelRatio, visibilityState: document.visibilityState, hasFocus: document.hasFocus() })`)
  runRecord.viewport = vp
  assert.equal(vp.devicePixelRatio, 1, `expected DPR=1, got ${vp.devicePixelRatio}`)

  // Mute audio via Tauri command
  await cdp.evaluate(`window.__TAURI_INTERNALS__.invoke('audio_set_volume', { input: { volume: 0 } })`)

  // Ensure playlist layout level 2 (14 columns at 2560x1440) before opening playlist
  const needsReloadForLayout = await cdp.evaluate(`(() => {
    const key = 'spmusic.playlist.layout-level.v1'
    if (localStorage.getItem(key) === '2') return false
    localStorage.setItem(key, '2')
    return true
  })()`)
  if (needsReloadForLayout) {
    await cdp.evaluate(`location.reload()`)
    await sleep(1200)
    for (let i = 0; i < 60; i++) {
      const ok = await cdp.evaluate(`document.readyState === 'complete' && Boolean(window.__TAURI_INTERNALS__)`)
      if (ok) break
      await sleep(100)
    }
  }

  // Record cold-start mark before opening playlist
  runRecord.marks.coldStartUtc = new Date().toISOString()

  // 2. Wait for library UI & open "网易-我喜欢" playlist
  let clickedPlaylist = { ok: false }
  for (let i = 0; i < 150; i++) {
    clickedPlaylist = await cdp.evaluate(`(() => {
      if (document.querySelector('.playlist-panel .playlist-grid [data-playlist-track-id]')) {
        return { ok: true, alreadyOpen: true }
      }
      const items = [...document.querySelectorAll('button.playlist-management-card-button, .playlist-library-list')]
      const target = items.find(el => el.textContent && el.textContent.includes('网易-我喜欢')) || items[0]
      if (target) {
        if (${process.env.SPMUSIC_FIRST_SCREEN === '1'}) {
          const start = performance.now()
          const stats = window.__firstScreen = { tPageStart: start, samples: [], frames: [] }
          const frame = () => {
            if (stats.done) return
            stats.frames.push(Math.round(performance.now() - start))
            requestAnimationFrame(frame)
          }
          requestAnimationFrame(frame)
          const sample = () => {
            const grid = document.querySelector('.playlist-panel .playlist-grid')
            const cards = [...(grid?.querySelectorAll('button[data-playlist-track-id]') || [])].slice(0, 84)
            const images = cards.map(card => card.querySelector('.playlist-card-cover img')).filter(Boolean)
            const loaded = images.filter(img => img.complete && img.naturalWidth > 0)
            const shown = loaded.filter(img => Number(getComputedStyle(img).opacity) > 0.95)
            const ms = Math.round(performance.now() - start)
            stats.samples.push({ ms, cards: cards.length, images: images.length, loaded: loaded.length, shown: shown.length })
            if (ms < 6000 && shown.length < 84) setTimeout(sample, 40)
            else {
              stats.done = true
              stats.resources = performance.getEntriesByType('resource')
                .filter(r => r.startTime >= start)
                .map(r => [r.initiatorType, r.initiatorType === 'fetch' ? new URL(r.name).pathname.split('/').pop() : '', Math.round(r.startTime - start), Math.round(r.responseEnd - start)])
            }
          }
          setTimeout(sample, 0)
        }
        target.click()
        return { ok: true, text: target.textContent.trim().slice(0, 60) }
      }
      const libBtn = [...document.querySelectorAll('button')].find(b => /媒体库|播放列表/.test(b.getAttribute('aria-label') || b.textContent || ''))
      return { ok: false, count: items.length, libBtn: libBtn ? (libBtn.getAttribute('aria-label') || libBtn.textContent) : null }
    })()`)
    if (clickedPlaylist.ok) break
    if (i === 20) {
      await cdp.evaluate(`(() => {
        const libBtn = [...document.querySelectorAll('button')].find(b => /媒体库|播放列表/.test(b.getAttribute('aria-label') || b.textContent || ''))
        libBtn?.click()
      })()`)
    }
    await sleep(100)
  }
  assert(clickedPlaylist.ok, `Could not find playlist entry: ${JSON.stringify(clickedPlaylist)}`)

  // Wait for grid and cards
  for (let i = 0; i < 150; i++) {
    const ready = await cdp.evaluate(`Boolean(document.querySelector('.playlist-panel .playlist-grid [data-playlist-track-id]'))`)
    if (ready) break
    await sleep(100)
  }
  if (process.env.SPMUSIC_FIRST_SCREEN === '1') {
    assert(!clickedPlaylist.alreadyOpen, 'First screen needs a fresh playlist click')
    runRecord.firstScreen = await cdp.evaluate(`new Promise(resolve => {
      const check = () => window.__firstScreen.done ? resolve(window.__firstScreen) : setTimeout(check, 50)
      check()
    })`)
    console.log('FIRST_SCREEN', JSON.stringify(runRecord.firstScreen.samples.at(-1)))
  }
  await sleep(600)

  // Ensure layout level 2 (14 columns at 2560x1440)
  const layoutCheck = await cdp.evaluate(`(() => {
    const grid = document.querySelector('.playlist-panel .playlist-grid')
    const level = grid?.dataset.layoutLevel
    const cols = grid ? getComputedStyle(grid).gridTemplateColumns.trim().split(/\\s+/).length : 0
    return { level, cols, totalCardsAttr: grid?.dataset.totalTracks || null }
  })()`)
  runRecord.layoutCheck = layoutCheck
  if (layoutCheck.level !== '2') {
    throw new Error(`Expected layoutLevel=2, got ${JSON.stringify(layoutCheck)}`)
  }
  runRecord.marks.playlistOpenedUtc = new Date().toISOString()

  // 3. Install page probe AFTER verifying panel exists (keeps cold startup clean)
  await cdp.evaluate(probeScript)
  await cdp.evaluate(`window.__installDrag500Probe(${JSON.stringify({ mode: probeMode })})`)
  const syncClock = async () => {
    const h0 = performance.now()
    const u0 = Date.now()
    const pageMs = await cdp.evaluate(`window.__drag500Probe.now()`)
    const h1 = performance.now()
    const midMono = (h0 + h1) / 2
    const midUtc = u0 + (h1 - h0) / 2
    return {
      hostMonoMs: midMono,
      hostUtcMs: midUtc,
      hostUtcIso: new Date(midUtc).toISOString(),
      pageMs,
      rttMs: Number((h1 - h0).toFixed(3)),
      hostToPageOffsetMs: pageMs - midMono,
      hostToUtcOffsetMs: midUtc - midMono,
    }
  }
  let clockSync = await syncClock()
  runRecord.clockSyncStart = clockSync
  runRecord.startedPerfMs = clockSync.pageMs
  runRecord.marks.probeInstalledUtc = new Date().toISOString()

  // Fetch fixed ordered catalog for "网易-我喜欢" so R3 denominators never shrink with DOM virtualization
  const catalogRaw = await cdp.evaluate(`(async () => {
    const pls = await window.__TAURI_INTERNALS__.invoke('library_get_playlists');
    const pl = pls.find(p => (p.sourceName && p.sourceName.includes('网易-我喜欢')) || (p.directoryName && p.directoryName.includes('网易-我喜欢'))) || pls[0];
    if (!pl) return null;
    const visCards = [...document.querySelectorAll('.playlist-panel .playlist-grid [data-playlist-track-id]')].map(c => c.dataset.playlistTrackId);
    return {
      sourceName: pl.sourceName || pl.directoryName || null,
      sourceKind: pl.sourceKind || null,
      tracks: (pl.tracks || []).map(t => ({ id: t.id, available: Boolean(t.available), sourceKind: t.sourceKind || 'file' })),
      initialDomIds: visCards.slice(0, 14),
    };
  })()`)
  const orderedTrackIds = catalogRaw?.tracks?.map((t) => t.id) || []
  const preRegisteredNoCoverIds = new Set((catalogRaw?.tracks || []).filter((t) => !t.available).map((t) => t.id))
  const domAlignmentOk = Boolean(
    orderedTrackIds.length > 0 &&
    catalogRaw?.initialDomIds?.length > 0 &&
    catalogRaw.initialDomIds.every((id) => orderedTrackIds.includes(id))
  )
  const confirmedEmptyCoverIds = new Set(preRegisteredNoCoverIds)
  runRecord.catalogMeta = {
    sourceName: catalogRaw?.sourceName || null,
    sourceKind: catalogRaw?.sourceKind || null,
    trackCount: orderedTrackIds.length,
    preRegisteredUnavailableCount: preRegisteredNoCoverIds.size,
    domAlignmentOk,
  }

  const browsingOnly = trajectory === 'R5-browse' || trajectory === 'R6-browse'
  if (browsingOnly) {
    const idle = await cdp.evaluate(`window.__TAURI_INTERNALS__.invoke('audio_get_state')`)
    assert.notEqual(idle.phase, 'playing')
    runRecord.playbackBefore = { t0: idle, t1: idle }
  } else {
    // 4. Start playback of a long local track (prefer card showing >= 4:00 duration so it never finishes mid-run)
    const playStart = await cdp.evaluate(`(() => {
      const panel = document.querySelector('.playlist-panel')
      const bounds = panel.getBoundingClientRect()
      const cards = [...panel.querySelectorAll('.playlist-grid [data-playlist-track-id]')]
        .filter(c => !c.disabled && c.getAttribute('data-unavailable') !== 'true')
      const visibleCards = cards.filter(c => {
        const r = c.getBoundingClientRect()
        return r.top >= bounds.top + 80 && r.bottom <= bounds.bottom - 120
      })
      const longCard = visibleCards.find(c => /\\b([4-9]|1\\d):\\d{2}\\b/.test(c.textContent || ''))
      const chosen = longCard || visibleCards[0] || cards[0]
      if (!chosen) return { ok: false }
      chosen.click()
      return { ok: true, trackId: chosen.dataset.playlistTrackId, title: chosen.textContent.slice(0, 60) }
    })()`)
    assert(playStart.ok, 'Could not find a playable card')

    let stateBefore = null
    for (let i = 0; i < 60; i++) {
      stateBefore = await cdp.evaluate(`window.__TAURI_INTERNALS__.invoke('audio_get_state')`)
      if (stateBefore?.phase === 'playing' && stateBefore.durationMs > 120000) break
      if (stateBefore?.phase === 'playing' && i > 10) break
      await sleep(150)
    }
    assert(stateBefore?.phase === 'playing', `Playback did not start: ${JSON.stringify(stateBefore)}`)
    await sleep(600)
    const stateConfirm = await cdp.evaluate(`window.__TAURI_INTERNALS__.invoke('audio_get_state')`)
    assert.equal(stateConfirm.phase, 'playing')
    assert.equal(stateConfirm.currentTrackId, stateBefore.currentTrackId, 'track changed unexpectedly during startup check')
    assert(stateConfirm.positionMs > stateBefore.positionMs, `playback position did not advance: ${stateBefore.positionMs} -> ${stateConfirm.positionMs}`)
    runRecord.playbackBefore = { t0: stateBefore, t1: stateConfirm }
    // Separate run: entering the player changes both the rendered surface and
    // process memory, so these samples must never count towards an R6 result.
    if (args.includes('--player-frames-only')) {
      const traceEvents = []
      let traceDone
      if (traceChrome) {
        cdp.on('Tracing.dataCollected', p => traceEvents.push(...p.value))
        traceDone = new Promise(resolve => cdp.on('Tracing.tracingComplete', resolve))
        await cdp.send('Tracing.start', {
          categories: 'devtools.timeline,blink.user_timing,v8.gc',
          transferMode: 'ReportEvents',
        })
      }
      const frames = await cdp.evaluate(`new Promise(resolve => {
        const start = performance.now()
        let previous = start
        const samples = []
        document.querySelector('.playlist-playback-track-button').click()
        function tick() {
          const now = performance.now()
          samples.push({ start: previous - start, ms: now - previous })
          previous = now
          if (now - start < 7000) requestAnimationFrame(tick)
          else resolve({ samples, closed: !document.querySelector('.playlist-panel') })
        }
        requestAnimationFrame(tick)
      })`)
      if (traceChrome) {
        await cdp.send('Tracing.end')
        await Promise.race([traceDone, delay(15000, null, { ref: false }).then(() => { throw Error('Player trace timeout') })])
        writeFileSync(join(outDir, 'chrome-trace.json'), JSON.stringify({ traceEvents }))
      }
      assert(frames.closed, 'Playlist did not close')
      const after = await cdp.evaluate(`window.__TAURI_INTERNALS__.invoke('audio_get_state')`)
      assert.equal(after.phase, 'playing')
      assert.equal(after.currentTrackId, stateConfirm.currentTrackId)
      assert(after.positionMs > stateConfirm.positionMs)
      const stats = samples => {
        const sorted = samples.map(s => s.ms).sort((a, b) => a - b)
        return { count: sorted.length, p95: sorted[Math.ceil(sorted.length * .95) - 1],
          max: sorted.at(-1), over50: sorted.filter(ms => ms > 50).length }
      }
      const transition = stats(frames.samples.filter(s => s.start < 1200))
      const player = stats(frames.samples.filter(s => s.start >= 1200))
      writeFileSync(join(outDir, 'player-frames.json'), JSON.stringify({ transition, player, ...frames }))
      console.log('PLAYER_FRAMES', JSON.stringify({ transition, player }))
      assert(player.count > 0 && player.p95 < 50, 'Severe sustained player stalls')
      break scenario
    }
  }

  const jsHeap = async () => cdp.evaluate(`performance.memory ? { usedMB: Number((performance.memory.usedJSHeapSize/1e6).toFixed(2)), totalMB: Number((performance.memory.totalJSHeapSize/1e6).toFixed(2)) } : null`)

  const memInfraChunks = []
  if (memoryInfra) {
    runRecord.memoryDumps = []
    await cdp.send('Performance.enable')
    await cdp.evaluate(`(() => {
      const churn = window.__playlistChurn = { buttons: 0, images: 0, disconnectedButtons: 0, pendingImagesDetached: 0 }
      // Only in an isolated MemoryInfra run. The preloader transfers abandoned
      // images to an inactive document before clearing src. Exclude completed
      // pool overflow, which follows the same path without cancelling a load.
      const adopt = Document.prototype.adoptNode
      Document.prototype.adoptNode = function (node) {
        if (!this.defaultView && node instanceof HTMLImageElement && !node.isConnected
          && !node.complete && node.hasAttribute('src')) churn.pendingImagesDetached++
        return adopt.call(this, node)
      }
      const observer = new MutationObserver(records => {
        for (const record of records) for (const node of record.removedNodes) {
          if (!(node instanceof Element)) continue
          const buttons = Number(node.matches('.playlist-card')) + node.querySelectorAll('.playlist-card').length
          churn.buttons += buttons
          if (!node.isConnected) churn.disconnectedButtons += buttons
          churn.images += Number(node.matches('.playlist-card-cover-image')) + node.querySelectorAll('.playlist-card-cover-image').length
        }
      })
      observer.observe(document.querySelector('.playlist-grid'), { subtree: true, childList: true })
    })()`)
    cdp.on('Tracing.dataCollected', (p) => { if (p?.value) memInfraChunks.push(...p.value) })
  }

  async function captureMemoryDump(label) {
    if (!memoryInfra) return
    // Drain each dump separately. A single session can exhaust Chromium's
    // trace buffer before lap 18 even when requestMemoryDump returns success.
    const traceStart = memInfraChunks.length
    const complete = new Promise((res) => {
      cdp.on('Tracing.tracingComplete', () => res(true))
    })
    await cdp.send('Tracing.start', {
      transferMode: 'ReportEvents',
      traceConfig: {
        includedCategories: ['disabled-by-default-memory-infra'],
        excludedCategories: ['*'],
        memoryDumpConfig: { triggers: [] },
      },
    })
    const [{ metrics }, dom, heap, removed] = await Promise.all([
      cdp.send('Performance.getMetrics'),
      cdp.evaluate(`window.__drag500Probe.getDomImageSummary()`),
      jsHeap(),
      cdp.evaluate('window.__playlistChurn'),
    ])
    const pickMetrics = {}
    for (const m of metrics || []) {
      if (['Nodes', 'JSEventListeners', 'LayoutCount', 'RecalcStyleCount', 'JSHeapUsedSize', 'JSHeapTotalSize', 'Resources', 'Documents', 'Frames'].includes(m.name)) {
        pickMetrics[m.name] = m.value
      }
    }
    let dumpRes = null
    try {
      dumpRes = await cdp.send('Tracing.requestMemoryDump', { deterministic: false, levelOfDetail: 'detailed' })
    } catch {
      dumpRes = await cdp.send('Tracing.requestMemoryDump', { deterministic: false, levelOfDetail: 'light' })
    }
    const utc = new Date().toISOString()
    await cdp.send('Tracing.end')
    let timer
    try {
      await Promise.race([complete, new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Incomplete memory trace: ' + label)), 15000)
      })])
    } finally {
      clearTimeout(timer)
    }
    runRecord.memoryDumps.push({
      label,
      traceStart,
      traceEnd: memInfraChunks.length,
      dumpGuid: dumpRes?.dumpGuid || null,
      success: dumpRes?.success ?? null,
      utc,
      perfMetrics: pickMetrics,
      removed,
      dom,
      jsHeap: heap,
    })
  }

  // Wait for pre-drag steady window (so 15s median can be computed cleanly)
  runRecord.marks.preDragStartUtc = new Date().toISOString()
  if (preDragMs > 0) await sleep(preDragMs)
  runRecord.marks.preDragEndUtc = new Date().toISOString()
  runRecord.marks.jsHeapPreDrag = await jsHeap()
  await captureMemoryDump('preDragEnd')

  // Start Chrome trace if requested for diag runs
  const traceChunks = []
  let traceCompletePromise = null
  if (traceChrome) {
    cdp.on('Tracing.dataCollected', (p) => { if (p?.value) traceChunks.push(...p.value) })
    traceCompletePromise = new Promise((res) => {
      cdp.on('Tracing.tracingComplete', () => res(true))
    })
    await cdp.send('Tracing.start', {
      categories: 'devtools.timeline,blink.user_timing,cc,v8.gc,disabled-by-default-v8.gc',
      transferMode: 'ReportEvents',
    })
  }

  // Helper: mouse dispatch using monotonic clock
  const sendMouse = (type, x, y, button = 'left', buttons = 1) =>
    cdp.send('Input.dispatchMouseEvent', { type, x, y, button, buttons, clickCount: type === 'mousePressed' || type === 'mouseReleased' ? 1 : 0 })

  const dispatchMouseButton = async (type, x, y, button = 'left', buttons = 1) => {
    const hostSendMonoMs = performance.now()
    const hostSendUtcMs = Date.now()
    await sendMouse(type, x, y, button, buttons)
    const hostAckMonoMs = performance.now()
    const hostAckUtcMs = Date.now()
    const midMono = (hostSendMonoMs + hostAckMonoMs) / 2
    const estPageMs = midMono + (clockSync?.hostToPageOffsetMs ?? 0)
    const evt = {
      type,
      x,
      y,
      hostSendMonoMs,
      hostAckMonoMs,
      hostSendUtc: new Date(hostSendUtcMs).toISOString(),
      hostAckUtc: new Date(hostAckUtcMs).toISOString(),
      intervalErrorMs: Number((hostAckMonoMs - hostSendMonoMs).toFixed(3)),
      estPageMs: Number(estPageMs.toFixed(3)),
    }
    if (type === 'mousePressed' && !runRecord.marks.firstPress) {
      runRecord.marks.firstPress = evt
      runRecord.marks.firstPressUtc = evt.hostSendUtc
    }
    if (type === 'mouseReleased') {
      runRecord.marks.lastRelease = evt
      runRecord.marks.lastReleaseUtc = evt.hostSendUtc
    }
    return evt
  }

  async function measureScrollbarGeom() {
    const g = await cdp.evaluate(`window.__drag500Probe.getPanelGeometry()`)
    assert(g, 'panel geometry missing')
    assert(g.scrollHeight > g.clientHeight, 'panel is not scrollable')
    // Chromium native scrollbar minimum thumb height is ~30px; compute exact thumb ratio & calibrate
    const ratioThumb = (g.clientHeight * g.clientHeight) / g.scrollHeight
    const thumb = Math.max(30, ratioThumb)
    return { ...g, thumb }
  }

  // Initial analytical estimate (always refined by empirical fineAdjust / R2 calibration)
  function fracToY(geom, frac) {
    const trackTop = geom.panelRect.top
    const travel = geom.clientHeight - geom.thumb
    return trackTop + geom.thumb / 2 + travel * frac
  }

  async function grabScrollbarAtCurrent(geom) {
    const curFrac = geom.scrollTop / (geom.scrollHeight - geom.clientHeight)
    const y = fracToY(geom, curFrac)
    const x = geom.scrollbarX
    await sendMouse('mouseMoved', x, y, 'none', 0)
    await sleep(40)
    const press = await dispatchMouseButton('mousePressed', x, y, 'left', 1)
    await sleep(40)
    return { x, y, tDown: press.estPageMs, pressMeta: press }
  }

  async function dragSegmentMonotonic(x, yStart, yEnd, steps, stepIntervalMs, label, meta = {}) {
    const startWall = performance.now()
    const tPageStart = await cdp.evaluate(`window.__drag500Probe.now()`)
    const pending = []
    const dispatchLog = []
    for (let step = 1; step <= steps; step++) {
      const targetWall = startWall + step * stepIntervalMs
      const waitMs = targetWall - performance.now()
      if (waitMs > 1) await delay(waitMs)
      const actualWall = performance.now()
      const y = yStart + ((yEnd - yStart) * step) / steps
      dispatchLog.push({ step, scheduledMs: step * stepIntervalMs, dispatchedMs: actualWall - startWall, y })
      pending.push(sendMouse('mouseMoved', x, y, 'left', 1))
    }
    await Promise.all(pending)
    const tPageEnd = await cdp.evaluate(`window.__drag500Probe.now()`)
    const maxDispatchJitterMs = Math.max(...dispatchLog.map((d) => Math.abs(d.dispatchedMs - d.scheduledMs)))
    return {
      label,
      ...meta,
      plannedDurationMs: steps * stepIntervalMs,
      actualWallMs: performance.now() - startWall,
      tPageStart,
      tPageEnd,
      steps,
      stepIntervalMs,
      maxDispatchJitterMs,
    }
  }

  async function fineAdjustWhileHeld(x, yCur, targetFrac, geom) {
    let y = yCur
    for (let pass = 0; pass < 5; pass++) {
      await sleep(30)
      const cur = await cdp.evaluate(`window.__drag500Probe.getPanelGeometry()`)
      const targetTop = (cur.scrollHeight - cur.clientHeight) * targetFrac
      const delta = targetTop - cur.scrollTop
      if (Math.abs(delta) <= Math.max(20, cur.rowStride * 0.4)) {
        return { y, scrollTop: cur.scrollTop, targetTop, errorPx: Math.abs(delta), errorRows: Math.abs(delta) / cur.rowStride }
      }
      const dy = (delta * (geom.clientHeight - geom.thumb)) / (cur.scrollHeight - cur.clientHeight)
      y += dy
      await sendMouse('mouseMoved', x, y, 'left', 1)
    }
    const cur = await cdp.evaluate(`window.__drag500Probe.getPanelGeometry()`)
    const targetTop = (cur.scrollHeight - cur.clientHeight) * targetFrac
    const delta = targetTop - cur.scrollTop
    return { y, scrollTop: cur.scrollTop, targetTop, errorPx: Math.abs(delta), errorRows: Math.abs(delta) / cur.rowStride }
  }

  async function moveToFraction(targetFrac, steps, stepIntervalMs, releaseAfter, label, meta = {}) {
    let geom = await measureScrollbarGeom()
    const grab = await grabScrollbarAtCurrent(geom)
    const yDest = fracToY(geom, targetFrac)
    const seg = await dragSegmentMonotonic(grab.x, grab.y, yDest, steps, stepIntervalMs, label, meta)
    const adj = await fineAdjustWhileHeld(grab.x, yDest, targetFrac, geom)
    let releaseMeta = null
    if (releaseAfter) {
      releaseMeta = await dispatchMouseButton('mouseReleased', grab.x, adj.y, 'left', 0)
    }
    const vis = await cdp.evaluate(`window.__drag500Probe.getVisibleCards(${JSON.stringify({ orderedTrackIds, noCoverTrackIds: [...preRegisteredNoCoverIds] })})`)
    const landing = {
      ...seg,
      grabUtc: grab.pressMeta.hostSendUtc,
      grabMeta: grab.pressMeta,
      releaseUtc: releaseMeta?.hostSendUtc || null,
      releaseMeta,
      tGrab: grab.tDown,
      tRelease: releaseMeta?.estPageMs ?? null,
      scrollTop: adj.scrollTop,
      targetTop: adj.targetTop,
      errorPx: adj.errorPx,
      errorRows: adj.errorRows,
      visibleIds: vis?.cards?.map((c) => c.id) ?? [],
    }
    runRecord.gestures.push(landing)
    if (adj.errorRows > 0.5 && meta.phase !== 'burst') {
      throw new Error(`Landing error exceeded 0.5 row at ${label}: ${adj.errorRows.toFixed(2)} rows (${adj.errorPx.toFixed(1)}px)`)
    }
    return { adj, grabX: grab.x, geom, releaseMeta }
  }

  runRecord.marks.firstPressUtc = new Date().toISOString()

  const waitForCovers = trajectory === 'R6' || trajectory === 'R6-browse'
  if (trajectory === 'R5' || browsingOnly || waitForCovers) {
    // Fourteen distant landings. The next grab includes 40 ms of hover.
    for (let lap = 0; lap < r1Laps; lap++) {
      const targets = burstTargets(lap, shiftTargets)
      for (const target of targets) {
        const move = await moveToFraction(target / 100, 12, 12, true, `burst-${lap}-${target}`, { phase: 'burst', lap })
        if (waitForCovers) {
          const readProgress = `(() => {
            const snap = window.__drag500Probe.getVisibleCards(${JSON.stringify({ orderedTrackIds, noCoverTrackIds: [...preRegisteredNoCoverIds] })})
            const empty = snap.cards.filter(c => c.mounted && (c.isNoCover || c.coverState === 'empty')).length
            const shown = snap.cards.filter(c => c.mounted && !c.isNoCover && c.coverState !== 'empty' && c.opaque).length
            return { total: snap.cards.length, missing: snap.missingDomCount, empty, shown }
          })()`
          for (;;) {
            const progress = await cdp.evaluate(readProgress)
            const elapsed = performance.now() - move.releaseMeta.hostSendMonoMs
            const ready = progress.total > 0 && !progress.missing && progress.empty + progress.shown === progress.total
            if (ready || elapsed > 4500) {
              runRecord.gestures.at(-1).covers = { ...progress, ready, elapsed: Math.round(elapsed) }
              break
            }
            await delay(40)
          }
          if (memoryInfra && target === targets.at(-1) && [1, 2, 3, 4, 12, 18, 20].includes(lap + 1)) {
            await captureMemoryDump('lap-' + (lap + 1))
          }
          continue
        }
        const remaining = 60 - (performance.now() - move.releaseMeta.hostSendMonoMs)
        if (remaining > 0) await delay(remaining)
      }
    }
  } else if (trajectory === 'R1') {
    // Top -> 25%
    await moveToFraction(0.25, 30, 16, true, 'init-to-25', { phase: 'init' })
    await sleep(650)

    const totalLaps = r1Warmup + r1Laps
    for (let lap = 1; lap <= totalLaps; lap++) {
      const phase = lap <= r1Warmup ? 'warmup' : lap <= r1Warmup + 5 ? 'first5' : 'last5'
      await moveToFraction(0.75, 40, 16, true, `lap-${lap}-to-75`, { phase, lap, dir: 'down' })
      await sleep(650)
      await moveToFraction(0.25, 40, 16, true, `lap-${lap}-to-25`, { phase, lap, dir: 'up' })
      if (lap < totalLaps) await sleep(650)
      if (probeMode === 'diag') {
        const ledger = await cdp.evaluate(`window.__drag500Probe.getLedger()`)
        const imgs = await cdp.evaluate(`window.__drag500Probe.getDomImageSummary()`)
        runRecord.ledgers.push({ lap, phase, utc: new Date().toISOString(), tPage: await cdp.evaluate(`window.__drag500Probe.now()`), ledger, imgs })
      }
    }
    if (skipPrewarmCheck) {
      await sleep(650)
      // Leave playlist to player view for 10s to inspect memory drop
      await cdp.evaluate(`document.querySelector('.playlist-playback-track-button')?.click()`)
      runRecord.marks.leftPlaylistUtc = new Date().toISOString()
      await sleep(10000)
    }
  } else if (trajectory === 'R2-40' || trajectory === 'R2-20') {
    const stepsPerLeg = trajectory === 'R2-20' ? 20 : 40
    // Step 1: Move to 25% and settle cleanly before calibrating held thumb endpoints
    await moveToFraction(0.25, 25, 16, true, 'calibrate-init-25', { phase: 'calibrate' })
    await sleep(300)

    // Step 2: Grab once and hold through calibration + bidirectional verification
    const calGeom = await measureScrollbarGeom()
    const calGrab = await grabScrollbarAtCurrent(calGeom)
    await dragSegmentMonotonic(calGrab.x, calGrab.y, fracToY(calGeom, 0.75), 25, 16, 'calibrate-find-75', { phase: 'calibrate' })
    const adj75 = await fineAdjustWhileHeld(calGrab.x, fracToY(calGeom, 0.75), 0.75, calGeom)
    let yCal75 = adj75.y
    const targetTop75 = adj75.targetTop
    await sleep(80)

    await dragSegmentMonotonic(calGrab.x, yCal75, fracToY(calGeom, 0.25), 25, 16, 'calibrate-find-25', { phase: 'calibrate' })
    const adj25 = await fineAdjustWhileHeld(calGrab.x, fracToY(calGeom, 0.25), 0.25, calGeom)
    let yCal25 = adj25.y
    const targetTop25 = adj25.targetTop
    await sleep(80)

    const verifyRoundTrip = async (suffix) => {
      const segV75 = await dragSegmentMonotonic(calGrab.x, yCal25, yCal75, 25, 16, `calibrate-verify-75-${suffix}`, { phase: 'calibrate' })
      await sleep(80)
      const gV75 = await cdp.evaluate(`window.__drag500Probe.getPanelGeometry()`)
      const signedErr75 = gV75.scrollTop - targetTop75
      const err75Rows = Math.abs(signedErr75) / gV75.rowStride
      runRecord.gestures.push({ ...segV75, grabUtc: calGrab.pressMeta.hostSendUtc, releaseUtc: null, tGrab: calGrab.tDown, tRelease: null, scrollTop: gV75.scrollTop, targetTop: targetTop75, errorPx: Math.abs(signedErr75), errorRows: err75Rows })

      const segV25 = await dragSegmentMonotonic(calGrab.x, yCal75, yCal25, 25, 16, `calibrate-verify-25-${suffix}`, { phase: 'calibrate' })
      await sleep(80)
      const gV25 = await cdp.evaluate(`window.__drag500Probe.getPanelGeometry()`)
      const signedErr25 = gV25.scrollTop - targetTop25
      const err25Rows = Math.abs(signedErr25) / gV25.rowStride
      runRecord.gestures.push({ ...segV25, grabUtc: calGrab.pressMeta.hostSendUtc, releaseUtc: null, tGrab: calGrab.tDown, tRelease: null, scrollTop: gV25.scrollTop, targetTop: targetTop25, errorPx: Math.abs(signedErr25), errorRows: err25Rows })
      return { signedErr75, err75Rows, signedErr25, err25Rows, gV75, gV25 }
    }

    let calVerify = await verifyRoundTrip('p1')
    let correctionApplied = false
    if (calVerify.err75Rows > 0.4 || calVerify.err25Rows > 0.4) {
      const pxPerScroll = (yCal75 - yCal25) / Math.max(1, targetTop75 - targetTop25)
      yCal75 -= calVerify.signedErr75 * pxPerScroll
      yCal25 -= calVerify.signedErr25 * pxPerScroll
      correctionApplied = true
      calVerify = await verifyRoundTrip('p2')
    }
    const calRel = await dispatchMouseButton('mouseReleased', calGrab.x, yCal25, 'left', 0)
    runRecord.gestures.push({
      label: 'calibrate-release',
      phase: 'calibrate',
      grabUtc: calGrab.pressMeta.hostSendUtc,
      releaseUtc: calRel.hostSendUtc,
      releaseMeta: calRel,
      tGrab: calGrab.tDown,
      tRelease: calRel.estPageMs,
      scrollTop: calVerify.gV25.scrollTop,
      targetTop: targetTop25,
      errorPx: Math.abs(calVerify.signedErr25),
      errorRows: calVerify.err25Rows,
    })

    runRecord.r2Calibration = {
      grabX: calGrab.x,
      yCal25,
      yCal75,
      targetTop25,
      targetTop75,
      scrollHeight: calGeom.scrollHeight,
      clientHeight: calGeom.clientHeight,
      rowStride: calGeom.rowStride,
      correctionApplied,
      verifyErr75Rows: Number(calVerify.err75Rows.toFixed(4)),
      verifyErr25Rows: Number(calVerify.err25Rows.toFixed(4)),
      verified: calVerify.err75Rows <= 0.5 && calVerify.err25Rows <= 0.5,
      grabOffsetNote: 'Calibrated directly while holding scrollbar thumb; 10-lap loop uses fixed yCal25/yCal75 without fineAdjust or reversal pause',
    }
    assert(runRecord.r2Calibration.verified, `R2 calibration verification failed (>0.5 row): err75=${calVerify.err75Rows.toFixed(3)}, err25=${calVerify.err25Rows.toFixed(3)}`)
    await sleep(400)

    // Step 3: Formal 10-lap continuous hold on ONE monotonic clock (zero CDP reads between legs!)
    await sendMouse('mouseMoved', calGrab.x, yCal25, 'none', 0)
    await sleep(40)
    const holdPress = await dispatchMouseButton('mousePressed', calGrab.x, yCal25, 'left', 1)
    await sleep(40)
    const startGeom = await measureScrollbarGeom()
    const startErrRows = Math.abs(startGeom.scrollTop - targetTop25) / startGeom.rowStride
    assert(startErrRows <= 0.5, `R2 pre-hold scrollTop off by ${startErrRows.toFixed(3)} rows before lap 1`)

    clockSync = await syncClock()
    const motionCatalog = probeMode === 'diag' ? { orderedTrackIds, noCoverTrackIds: [...preRegisteredNoCoverIds] } : null
    await cdp.evaluate(`window.__drag500Probe.startScrollTrack(${JSON.stringify(motionCatalog)})`)

    const holdOriginWall = performance.now()
    const pendingMoves = []
    const legs = []
    const totalLegs = 20

    for (let legIdx = 0; legIdx < totalLegs; legIdx++) {
      const lap = Math.floor(legIdx / 2) + 1
      const dir = legIdx % 2 === 0 ? 'down' : 'up'
      const yStart = dir === 'down' ? yCal25 : yCal75
      const yEnd = dir === 'down' ? yCal75 : yCal25
      const targetTop = dir === 'down' ? targetTop75 : targetTop25
      const plannedStartRelMs = legIdx * stepsPerLeg * 16
      const plannedEndRelMs = (legIdx + 1) * stepsPerLeg * 16
      let actualSendStartWall = null
      let actualSendEndWall = null
      let maxDispatchJitterMs = 0

      for (let step = 1; step <= stepsPerLeg; step++) {
        const globalStep = legIdx * stepsPerLeg + step
        const scheduledRelMs = globalStep * 16
        const targetWall = holdOriginWall + scheduledRelMs
        const waitMs = targetWall - performance.now()
        if (waitMs > 1) await delay(waitMs)
        const sendWall = performance.now()
        const jitter = Math.abs((sendWall - holdOriginWall) - scheduledRelMs)
        if (jitter > maxDispatchJitterMs) maxDispatchJitterMs = jitter
        if (step === 1) actualSendStartWall = sendWall
        if (step === stepsPerLeg) actualSendEndWall = sendWall
        const y = yStart + ((yEnd - yStart) * step) / stepsPerLeg
        pendingMoves.push(sendMouse('mouseMoved', calGrab.x, y, 'left', 1))
      }
      if (lap === 4 && dir === 'up' && memoryInfra) {
        // Capture mid-peak memory dump asynchronously ONLY after lap 4 up completes if memoryInfra enabled
        await Promise.all(pendingMoves.splice(0))
        await captureMemoryDump('r2-mid-peak')
      }
      legs.push({
        label: `r2-lap-${lap}-${dir}`,
        phase: 'hold-move',
        legIndex: legIdx,
        lap,
        dir,
        yStart,
        yEnd,
        targetTop,
        steps: stepsPerLeg,
        stepIntervalMs: 16,
        plannedStartMs: plannedStartRelMs,
        plannedEndMs: plannedEndRelMs,
        actualSendStartRelMs: Number((actualSendStartWall - holdOriginWall).toFixed(3)),
        actualSendEndRelMs: Number((actualSendEndWall - holdOriginWall).toFixed(3)),
        actualWallMs: Number((actualSendEndWall - actualSendStartWall + 16).toFixed(3)),
        actualSendStartWall,
        actualSendEndWall,
        maxDispatchJitterMs: Number(maxDispatchJitterMs.toFixed(3)),
      })
    }

    await Promise.all(pendingMoves)
    const holdRelease = await dispatchMouseButton('mouseReleased', calGrab.x, yCal25, 'left', 0)
    runRecord.marks.r2ReleasedPageMs = holdRelease.estPageMs

    // Keep post-release timing anchored on holdRelease.hostSendMonoMs; capture brief catch-up tail (< 200 ms) before stopping scrollTrack
    await delay(Math.max(0, 140 - (performance.now() - holdRelease.hostSendMonoMs)))
    const trackDump = await cdp.evaluate(`window.__drag500Probe.stopScrollTrack()`)
    if (probeMode === 'diag') runRecord.movingCovers = trackDump.movingCovers
    const timeline = trackDump?.scrollTimeline || []

    const sampleScrollAt = (pageTs, windowAfterMs = 8) => {
      if (!timeline.length) return null
      let chosen = timeline[0]
      for (const entry of timeline) {
        if (entry[0] <= pageTs + windowAfterMs) chosen = entry
        else break
      }
      return chosen
    }

    const findTurnaroundExtremum = (pageTs, dir) => {
      const candidates = timeline.filter(([ts]) => ts >= pageTs - 16 && ts <= pageTs + 20)
      if (!candidates.length) return sampleScrollAt(pageTs, 4)
      let best = candidates[0]
      for (let idx = 1; idx < candidates.length; idx++) {
        const cur = candidates[idx]
        if (dir === 'down') {
          if (cur[1] > best[1]) best = cur
        } else {
          if (cur[1] < best[1]) best = cur
        }
      }
      return best
    }

    for (let i = 0; i < legs.length; i++) {
      const leg = legs[i]
      const tPageStart = Number((leg.actualSendStartWall + clockSync.hostToPageOffsetMs).toFixed(3))
      const tPageEnd = Number((leg.actualSendEndWall + clockSync.hostToPageOffsetMs).toFixed(3))
      const prevEndPage = i > 0 ? Number((legs[i - 1].actualSendEndWall + clockSync.hostToPageOffsetMs).toFixed(3)) : null
      const interLegGapMs = i > 0 ? Number((leg.actualSendStartWall - legs[i - 1].actualSendEndWall - 16).toFixed(3)) : 0
      const sendEndSample = sampleScrollAt(tPageEnd, 4)
      const endSample = findTurnaroundExtremum(tPageEnd, leg.dir)
      const preSample = sampleScrollAt(tPageEnd - 16, 4)
      const postSample = sampleScrollAt(tPageEnd + 32, 8)
      const scrollTopAtSendEnd = sendEndSample ? sendEndSample[1] : null
      const errorRowsAtSendEnd = scrollTopAtSendEnd !== null ? Math.abs(scrollTopAtSendEnd - leg.targetTop) / calGeom.rowStride : null
      const scrollTop = endSample ? endSample[1] : null
      const turnaroundLatencyMs = endSample ? Number((endSample[0] - tPageEnd).toFixed(2)) : null
      const errorPx = scrollTop !== null ? Math.abs(scrollTop - leg.targetTop) : null
      const errorRows = errorPx !== null ? errorPx / calGeom.rowStride : null
      let catchUpDelayMs = errorRows !== null && errorRows <= 0.5 && turnaroundLatencyMs !== null && turnaroundLatencyMs <= 16 ? 0 : null
      if (catchUpDelayMs === null && timeline.length) {
        const searchLimitTs = i < legs.length - 1
          ? (legs[i + 1].actualSendEndWall + clockSync.hostToPageOffsetMs) - 32
          : (tPageEnd + 140)
        for (const [ts, st] of timeline) {
          if (ts >= tPageEnd && ts <= searchLimitTs) {
            if (Math.abs(st - leg.targetTop) / calGeom.rowStride <= 0.5) {
              catchUpDelayMs = Number((ts - tPageEnd).toFixed(2))
              break
            }
          }
        }
      }
      runRecord.gestures.push({
        label: leg.label,
        phase: 'hold-move',
        legIndex: leg.legIndex,
        lap: leg.lap,
        dir: leg.dir,
        isReversal: i > 0,
        steps: leg.steps,
        stepIntervalMs: leg.stepIntervalMs,
        plannedStartMs: leg.plannedStartMs,
        plannedEndMs: leg.plannedEndMs,
        actualSendStartRelMs: leg.actualSendStartRelMs,
        actualSendEndRelMs: leg.actualSendEndRelMs,
        interLegGapMs,
        actualWallMs: leg.actualWallMs,
        maxDispatchJitterMs: leg.maxDispatchJitterMs,
        grabUtc: holdPress.hostSendUtc,
        grabMeta: holdPress,
        releaseUtc: i === legs.length - 1 ? holdRelease.hostSendUtc : null,
        releaseMeta: i === legs.length - 1 ? holdRelease : null,
        tGrab: holdPress.estPageMs,
        tRelease: i === legs.length - 1 ? holdRelease.estPageMs : null,
        tPageStart,
        tPageEnd,
        tReverseStart: i > 0 ? prevEndPage : undefined,
        tReverseAtEnd: i < legs.length - 1 ? tPageEnd : undefined,
        scrollTopAtSendEnd,
        errorRowsAtSendEnd: errorRowsAtSendEnd !== null ? Number(errorRowsAtSendEnd.toFixed(4)) : null,
        scrollTop,
        scrollSamplePageMs: endSample ? Number(endSample[0].toFixed(3)) : null,
        turnaroundLatencyMs,
        preReversalScrollTop: preSample ? preSample[1] : null,
        postReversalScrollTop: postSample ? postSample[1] : null,
        targetTop: leg.targetTop,
        errorPx: errorPx !== null ? Number(errorPx.toFixed(2)) : null,
        errorRows: errorRows !== null ? Number(errorRows.toFixed(4)) : null,
        catchUpDelayMs,
      })
    }
  } else if (trajectory === 'R3') {
    const stations = [0.12, 0.25, 0.39, 0.54, 0.69, 0.84]
    const firstVisitSets = []
    for (const passName of ['first-visit', 'revisit']) {
      for (let i = 0; i < stations.length; i++) {
        const frac = stations[i]
        const moveRes = await moveToFraction(frac, 30, 16, true, `${passName}-s${i}-${frac}`, { phase: passName, stationIndex: i, fraction: frac })
        const releaseMonoMs = moveRes.releaseMeta.hostSendMonoMs
        const checkpoints = {}
        const targetDeadlines = [0, 500, 650, 1000, 2000]
        for (const dl of targetDeadlines) {
          const waitMs = dl - (performance.now() - releaseMonoMs)
          if (waitMs > 1) await delay(waitMs)
          const actualMs = Number((performance.now() - releaseMonoMs).toFixed(2))
          const snap = await cdp.evaluate(`window.__drag500Probe.getVisibleCards(${JSON.stringify({ orderedTrackIds, noCoverTrackIds: [...preRegisteredNoCoverIds] })})`)
          if (dl === 2000 && snap?.cards) {
            for (const c of snap.cards) {
              if (c.mounted && (c.coverState === 'empty' || c.unavailable)) confirmedEmptyCoverIds.add(c.id)
            }
          }
          const loaded = snap.cards.filter((c) => c.loaded).length
          const opaque = snap.cards.filter((c) => c.opaque).length
          const coverCards = snap.cards.filter((c) => !confirmedEmptyCoverIds.has(c.id))
          const coverLoaded = coverCards.filter((c) => c.loaded).length
          const coverOpaque = coverCards.filter((c) => c.opaque).length
          checkpoints[dl] = {
            targetMs: dl,
            actualMs,
            deviationMs: Number((actualMs - dl).toFixed(2)),
            scrollTop: snap.scrollTop,
            missingDom: snap.missingDomCount ?? 0,
            uniqueLoadedSrcCount: snap.uniqueLoadedSrcCount ?? null,
            total: snap.cards.length,
            loaded,
            opaque,
            coverTotal: coverCards.length,
            coverLoaded,
            coverOpaque,
            cards: dl === 2000 || dl === 0
              ? snap.cards
              : snap.cards.map((c) => ({ id: c.id, mounted: c.mounted, coverState: c.coverState, loaded: c.loaded, ancestorVisible: c.ancestorVisible, opaque: c.opaque, src: c.src })),
          }
        }
        const ids2000 = new Set(checkpoints[2000].cards.map((c) => c.id))
        if (passName === 'first-visit') firstVisitSets.push(ids2000)
        runRecord.stations.push({ pass: passName, stationIndex: i, fraction: frac, releaseUtc: moveRes.releaseMeta.hostSendUtc, checkpoints })
      }
    }
    runRecord.catalogMeta.confirmedEmptyCoverCount = confirmedEmptyCoverIds.size
    // Verify mutually exclusive first-visit sets
    let overlapCount = 0
    for (let i = 0; i < firstVisitSets.length; i++) {
      for (let j = i + 1; j < firstVisitSets.length; j++) {
        for (const id of firstVisitSets[i]) if (firstVisitSets[j].has(id)) overlapCount += 1
      }
    }
    runRecord.marks.r3FirstVisitOverlapCount = overlapCount
    assert.equal(overlapCount, 0, `R3 first-visit stations were not mutually exclusive: overlap=${overlapCount}`)
  } else if (trajectory === 'R4') {
    await moveToFraction(0.20, 25, 16, true, 'r4-base-20', { phase: 'r4' })
    await sleep(600)
    const geom = await measureScrollbarGeom()
    const rowFrac = geom.rowStride / (geom.scrollHeight - geom.clientHeight)
    // 5 rows forward & immediate reverse
    await moveToFraction(0.20 + rowFrac * 5, 10, 16, false, 'r4-5row-forward', { phase: 'r4' })
    await moveToFraction(0.20, 10, 16, true, 'r4-5row-reverse', { phase: 'r4' })
    await sleep(600)
    // 1 row slow scroll
    await moveToFraction(0.20 + rowFrac, 15, 32, true, 'r4-1row-slow', { phase: 'r4' })
    await sleep(600)
    // Jump bottom and top
    await moveToFraction(0.98, 25, 16, true, 'r4-jump-bottom', { phase: 'r4' })
    await sleep(650)
    await moveToFraction(0.0, 25, 16, true, 'r4-jump-top', { phase: 'r4' })
    await sleep(650)
    // Leave playlist & return
    await cdp.evaluate(`document.querySelector('.playlist-playback-track-button')?.click()`)
    await sleep(1000)
    await cdp.evaluate(`document.querySelector('button[aria-label*="播放列表"], button[aria-label*="列表"], .playback-playlist-button')?.click()`)
    await sleep(1000)
    runRecord.r4Results.push(await cdp.evaluate(`window.__drag500Probe.getVisibleCards(${JSON.stringify({ orderedTrackIds, noCoverTrackIds: [...preRegisteredNoCoverIds] })})`))
  }

  // Fallback release clock only if a trajectory had no mouseReleased
  const lastRelease = runRecord.marks.lastRelease || {
    hostSendMonoMs: performance.now(),
    hostSendUtc: new Date().toISOString(),
  }
  if (!runRecord.marks.lastReleaseUtc) runRecord.marks.lastReleaseUtc = lastRelease.hostSendUtc
  runRecord.marks.jsHeapPostDrag = await jsHeap()

  // Post-release observation strictly timed from lastRelease.hostSendMonoMs (covering 0, 500, 650, 1000, 2000, 15000, 30000, 60000 ms up to postIdleMs)
  const releaseOriginMono = lastRelease.hostSendMonoMs
  const allTargetsMs = [0, 500, 650, 1000, 2000, 15000, 30000, 60000]
  for (const targetMs of allTargetsMs) {
    if (targetMs > postIdleMs) break
    const elapsedAlready = performance.now() - releaseOriginMono
    // For R3, 0..2000 ms checkpoints were already captured on the final station from this same releaseOriginMono!
    if (trajectory === 'R3' && targetMs <= 2000) {
      const lastStation = runRecord.stations.at(-1)
      const cp = lastStation?.checkpoints?.[targetMs]
      if (cp) {
        runRecord.postReleaseCheckpoints.push({ targetMs, actualMs: cp.actualMs, deviationMs: cp.deviationMs, source: 'r3-final-station' })
      }
      continue
    }
    const waitMs = targetMs - elapsedAlready
    if (waitMs > 1) await delay(waitMs)
    const actualMs = Number((performance.now() - releaseOriginMono).toFixed(2))
    const deviationMs = Number((actualMs - targetMs).toFixed(2))
    runRecord.postReleaseCheckpoints.push({ targetMs, actualMs, deviationMs, source: 'post-release-loop' })

    if ([2000, 15000, 30000, 60000].includes(targetMs)) {
      const sec = targetMs / 1000
      const pb = await cdp.evaluate(`window.__TAURI_INTERNALS__.invoke('audio_get_state')`)
      const domImgs = await cdp.evaluate(`window.__drag500Probe.getDomImageSummary()`)
      runRecord.postIdleMarks[`${sec}s`] = {
        utc: new Date().toISOString(),
        targetMs,
        elapsedMs: actualMs,
        deviationMs,
        playback: { phase: pb?.phase, currentTrackId: pb?.currentTrackId, positionMs: pb?.positionMs },
        domImgs,
        ledger: probeMode === 'diag' ? await cdp.evaluate(`window.__drag500Probe.getLedger()`) : null,
      }
      if (targetMs === 2000) await captureMemoryDump('postDrag2s')
    }
  }

  // Diagnostic tracing exports run AFTER the post-release window so they NEVER shift lastReleaseUtc or idle coverage!
  if (traceChrome) {
    await cdp.send('Tracing.end')
    await Promise.race([traceCompletePromise, sleep(15000)])
    await sleep(300)
    const tracePath = join(outDir, 'chrome-trace.json')
    writeFileSync(tracePath, JSON.stringify({ traceEvents: traceChunks }))
    runRecord.chromeTraceFile = tracePath
    runRecord.marks.traceEventsCount = traceChunks.length
  }

  if (memoryInfra) {
    const memInfraPath = join(outDir, 'memory-infra.json')
    writeFileSync(memInfraPath, JSON.stringify({ traceEvents: memInfraChunks }))
    runRecord.memoryInfraFile = memInfraPath
    runRecord.marks.memoryInfraEventsCount = memInfraChunks.length
    // queryObjects can trigger GC. Only inspect survivors after all timing
    // checkpoints, never in a light run. Return counts, not DOM references.
    const objectGroup = 'post-drag-nodes'
    try {
      const { result } = await cdp.send('Runtime.evaluate', { expression: 'Node.prototype', objectGroup })
      const { objects } = await cdp.send('Runtime.queryObjects', { prototypeObjectId: result.objectId, objectGroup })
      const counts = await cdp.send('Runtime.callFunctionOn', {
        objectId: objects.objectId, returnByValue: true,
        functionDeclaration: `function () {
          const detached = {}
          for (const node of this) {
            // Prototype objects can inherit Node without a native wrapper.
            try { if (node.isConnected) continue } catch { continue }
            const key = node.nodeName + (node instanceof HTMLImageElement
              ? (node.ownerDocument === document ? ':main' : ':other') + (node.hasAttribute('src') ? ':src' : ':empty')
                + (node.classList.contains('playlist-card-cover-image') ? ':card' : ':unclassified') : '')
            detached[key] = (detached[key] || 0) + 1
          }
          return detached
        }`,
      })
      if (counts.exceptionDetails) throw Error(counts.exceptionDetails.text)
      runRecord.detachedNodes = counts.result.value
    } finally {
      await cdp.send('Runtime.releaseObjectGroup', { objectGroup })
    }
  }

  runRecord.clockSyncEnd = await syncClock()

  // Final playback verification
  const stateAfter = await cdp.evaluate(`window.__TAURI_INTERNALS__.invoke('audio_get_state')`)
  runRecord.playbackAfter = stateAfter
  if (browsingOnly) {
    assert.notEqual(stateAfter.phase, 'playing')
  } else {
    assert.equal(stateAfter.phase, 'playing', `Playback stopped during run: ${JSON.stringify(stateAfter)}`)
    assert.equal(stateAfter.currentTrackId, runRecord.playbackBefore.t0.currentTrackId, 'Track changed unexpectedly during drag')
    assert(stateAfter.positionMs > runRecord.playbackBefore.t1.positionMs, 'Playback position did not advance during run')
  }

  runRecord.probeDump = await cdp.evaluate(`window.__drag500Probe.flushAll()`)
  runRecord.finishedAtUtc = new Date().toISOString()
  writeFileSync(join(outDir, 'drive.json'), JSON.stringify(runRecord, null, 2))
  console.log('DRIVE_OK', JSON.stringify({
    trajectory,
    expectedMode,
    gestures: runRecord.gestures.length,
    frames: runRecord.probeDump.frameTimes.length,
    maxLandingErrRows: Math.max(0, ...runRecord.gestures.map((g) => g.errorRows ?? 0)),
  }))
} catch (error) {
  runRecord.error = String(error?.stack || error)
  runRecord.finishedAtUtc = new Date().toISOString()
  try {
    runRecord.probeDump = await cdp.evaluate(`window.__drag500Probe?.flushAll()`).catch(() => null)
  } catch { /* ignore */ }
  writeFileSync(join(outDir, 'drive.json'), JSON.stringify(runRecord, null, 2))
  console.error('DRIVE_FAILED', runRecord.error)
  process.exitCode = 1
} finally {
  cdp.close()
}
