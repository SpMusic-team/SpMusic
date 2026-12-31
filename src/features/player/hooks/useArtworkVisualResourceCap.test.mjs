import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'

const require = createRequire(import.meta.url)
const ts = require('typescript')

const source = readFileSync(new URL('./useArtworkVisualResource.ts', import.meta.url), 'utf8')
const script = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText

function createHarness(frameWidth = 0, dpr = 1, fullLayout = false) {
  const canvases = []
  const requests = []
  const pendingLoads = []
  const states = []
  const refs = []
  const memos = []
  const callbacks = []
  const effects = []
  const layoutEffects = []
  let stateIndex = 0
  let refIndex = 0
  let memoIndex = 0
  let callbackIndex = 0
  let effectIndex = 0
  let layoutIndex = 0
  let nextTimerId = 1
  let nowMs = 1000

  const sameDeps = (left, right) =>
    Boolean(left && right) && left.length === right.length && left.every((value, i) => Object.is(value, right[i]))

  const react = {
    useState(initial) {
      const idx = stateIndex++
      if (!(idx in states)) {
        states[idx] = typeof initial === 'function' ? initial() : initial
      }
      const setState = (updater) => {
        states[idx] = typeof updater === 'function' ? updater(states[idx]) : updater
      }
      return [states[idx], setState]
    },
    useRef(initial) {
      const idx = refIndex++
      if (!(idx in refs)) refs[idx] = { current: initial }
      return refs[idx]
    },
    useMemo(factory, deps) {
      const idx = memoIndex++
      if (!(idx in memos) || !sameDeps(memos[idx].deps, deps)) {
        memos[idx] = { value: factory(), deps }
      }
      return memos[idx].value
    },
    useCallback(fn, deps) {
      const idx = callbackIndex++
      if (!(idx in callbacks) || !sameDeps(callbacks[idx].deps, deps)) {
        callbacks[idx] = { fn, deps }
      }
      return callbacks[idx].fn
    },
    useEffect(fn, deps) {
      const idx = effectIndex++
      effects[idx] = { fn, deps, prev: effects[idx] }
    },
    useLayoutEffect(fn, deps) {
      const idx = layoutIndex++
      layoutEffects[idx] = { fn, deps, prev: layoutEffects[idx] }
    },
  }

  class FakeImageData {
    constructor(data, width, height) {
      this.data = data
      this.width = width
      this.height = height
    }
  }

  class FakeResizeObserver {
    observe() {}
    disconnect() {}
  }

  const windowObj = {
    innerWidth: 2560,
    innerHeight: 1440,
    devicePixelRatio: dpr,
    sessionStorage: { getItem: () => null, setItem: () => {} },
    addEventListener() {},
    removeEventListener() {},
    setTimeout(fn) {
      const id = nextTimerId++
      fn._timerId = id
      return id
    },
    clearTimeout() {},
  }

  const documentObj = {
    querySelector: selector => fullLayout && selector === '.responsive-player-layout[data-player-layout="full"]' ? {} : null,
    querySelectorAll: () => frameWidth ? [{ clientWidth: frameWidth, clientHeight: frameWidth }] : [],
    createElement(tag) {
      assert.equal(tag, 'canvas')
      const canvas = {
        width: 0,
        height: 0,
        getContext: () => ({ putImageData() {} }),
      }
      canvases.push(canvas)
      return canvas
    },
  }

  const exports = {}
  runInNewContext(script + '\nexports.createPool = createArtworkCanvasPool', {
    exports,
    window: windowObj,
    document: documentObj,
    ResizeObserver: FakeResizeObserver,
    ImageData: FakeImageData,
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
    performance: { now: () => nowMs },
    AbortController,
    queueMicrotask,
    Promise,
    Set,
    Map,
    WeakMap,
    Math,
    Number,
    Array,
    Object,
    String,
    Error,
    require: (id) => {
      if (id === 'react') return react
      if (id === '@/features/player/diagnostics/playerDragDiagnostics') {
        return {
          isPlayerDragDiagnosticsRecording: () => false,
          playerDragDiagnosticId: (value) => value,
          recordPlayerDragDiagnostic() {},
          registerPlayerDragDiagnosticSnapshot: () => () => {},
        }
      }
      if (id === '@/features/player/services/audioCommands') {
        return {
          isAudioCoverPixelsError: () => false,
          loadAudioCoverPixels: (input) => {
            requests.push(input)
            return new Promise((resolve) => {
              pendingLoads.push({ input, resolve })
            })
          },
        }
      }
      throw new Error(`Unexpected require: ${id}`)
    },
  })

  const render = (track, maxEdgeCap, candidates = [], highResolution = false) => {
    nowMs += 100
    stateIndex = 0
    refIndex = 0
    memoIndex = 0
    callbackIndex = 0
    effectIndex = 0
    layoutIndex = 0
    const artwork = {
      id: track.id,
      coverTone: track.coverTone,
      coverFilePath: track.coverFilePath,
      resourceKey: track.id,
    }
    const result = exports.useArtworkVisualResource(
      artwork,
      track,
      false,
      candidates,
      0,
      null,
      null,
      false,
      maxEdgeCap,
      highResolution,
    )
    for (const slot of layoutEffects) {
      if (!slot.prev || !sameDeps(slot.prev.deps, slot.deps)) {
        slot.prev?.cleanup?.()
        slot.cleanup = slot.fn()
      }
    }
    for (const slot of effects) {
      if (!slot.prev || !sameDeps(slot.prev.deps, slot.deps)) {
        slot.prev?.cleanup?.()
        slot.cleanup = slot.fn()
      }
    }
    return result
  }

  const flushMicrotasks = async () => {
    for (let i = 0; i < 6; i += 1) await Promise.resolve()
  }

  return { canvases, requests, pendingLoads, render, flushMicrotasks, createPool: exports.createPool, windowObj }
}

test('only the newest idle large canvas stays warm and live leases keep their pixels', async () => {
  const pool = createHarness().createPool()
  const acquire = () => pool.acquire(new AbortController().signal, 1152, 'foreground')
  const [active, first, last] = await Promise.all([acquire(), acquire(), acquire()])
  first.release()
  assert.equal(first.canvas.width, 1152)
  last.release()
  assert.equal(first.canvas.width, 0)
  assert.equal(active.canvas.width, 1152)
  assert.equal(last.canvas.width, 1152)
  const next = await acquire()
  assert.equal(next.canvas, last.canvas)
  next.release()
  active.release()
  pool.dispose()
  assert.equal(active.canvas.width, 0)
})

function makeTrack(id) {
  return {
    id,
    title: id,
    artist: 'Artist',
    album: 'Album',
    durationSeconds: 180,
    coverTone: '1',
    coverFilePath: `D:/music/${id}.mp3`,
  }
}

test('full layout avoids oversized startup frames and releases the IPC pixels after painting', async () => {
  for (const [dpr, high, edge] of [[1, false, 1024], [1, true, 1152], [1.5, true, 1536]]) {
    const h = createHarness(0, dpr, true)
    const track = makeTrack('opening')
    h.render(track, undefined, [], high)
    await h.flushMicrotasks()
    assert.equal(h.requests[0].maxEdge, edge)
    const pixels = new Uint8ClampedArray(4)
    h.pendingLoads.shift().resolve({ width: 1, height: 1, pixels })
    await h.flushMicrotasks()
    const visual = h.render(track, undefined, [], high)
    assert.equal(visual.slots.find(Boolean).resource.view.contentWidth, 1)
    if ('transfer' in pixels.buffer) assert.equal(pixels.buffer.byteLength, 0)
  }
})

test('shared foreground pixels release immediately and stale standby pixels release without painting', async () => {
  const h = createHarness(1024)
  const current = makeTrack('active')
  const next = makeTrack('next')
  const candidates = [{ afterTrackId: current.id, direction: 1, distance: 1,
    track: next, artwork: { ...next, resourceKey: next.id } }]
  const idle = []
  h.windowObj.requestIdleCallback = callback => idle.push(callback)
  const releases = []
  const frame = id => ({ width: 1, height: 1, pixels: new Uint8ClampedArray(4), release: () => releases.push(id) })
  h.render(current)
  await h.flushMicrotasks()
  h.pendingLoads.shift().resolve(frame(current.id))
  await h.flushMicrotasks()
  assert.deepEqual(releases, [current.id])
  assert.equal(idle.length, 0)
  const visual = h.render(current, undefined, candidates)
  visual.markReady(visual.slots.find(Boolean).id)
  h.render(current, undefined, candidates)
  await h.flushMicrotasks()
  h.pendingLoads.shift().resolve(frame(next.id))
  await h.flushMicrotasks()
  idle.shift()({ didTimeout: false, timeRemaining: () => 1 })
  assert.deepEqual(releases, [current.id])
  h.render(current, undefined, [])
  idle.shift()({ didTimeout: true, timeRemaining: () => 0 })
  await h.flushMicrotasks()
  assert.deepEqual(releases, [current.id, next.id])
  assert.equal(h.render(current, undefined, []).slots.some(layer => layer?.track.id === next.id), false)
})

test('high resolution exceeds the frame size and promotes larger physical frames', async () => {
  for (const [width, dpr, expected] of [[1062, 1, 1152], [531, 2, 1152], [720, 2, 1536]]) {
    const h = createHarness(width, dpr)
    h.render(makeTrack('current'), undefined, [], true)
    await h.flushMicrotasks()
    assert.equal(h.requests[0].maxEdge, expected)
  }
})

for (const edge of [1024, 1536]) test(`${edge}px artwork keeps both neighbours without decoding distant lookahead`, async () => {
  const h = createHarness(edge)
  const current = makeTrack('current')
  const candidates = [-1, 1, 2, 3].map(offset => {
    const track = makeTrack(String(offset))
    return {
      afterTrackId: current.id, direction: Math.sign(offset), distance: Math.abs(offset),
      track, artwork: { ...track, resourceKey: track.id },
    }
  })
  let visual = h.render(current, undefined, candidates)
  for (let i = 0; i < 8; i++) {
    await h.flushMicrotasks()
    h.pendingLoads.shift()?.resolve({ width: 1, height: 1, pixels: new Uint8ClampedArray(4) })
    await h.flushMicrotasks()
    visual = h.render(current, undefined, candidates)
    for (const layer of visual.slots) if (layer?.phase === 'incoming') visual.markReady(layer.id)
  }
  assert.deepEqual([...new Set(h.requests.map(r => r.filePath))].sort(),
    [current, ...candidates.slice(0, 2).map(c => c.track)].map(t => t.coverFilePath).sort())
  assert.ok(h.requests.every(r => r.maxEdge === edge))
})

test('useArtworkVisualResource clamps decode edge with maxEdgeCap, shrinks idle canvases, and upgrades seamlessly', async () => {
  const h = createHarness()
  const trackA = makeTrack('track-a')
  const trackB = makeTrack('track-b')

  // 1. 歌单开启时传入 maxEdgeCap = 256，仅按 256 解码且画布不扩到 1536。
  let visual = h.render(trackA, 256)
  await h.flushMicrotasks()
  assert.equal(h.requests.length, 1)
  assert.equal(h.requests[0].maxEdge, 256)
  h.pendingLoads.shift().resolve({ width: 256, height: 256, pixels: new Uint8ClampedArray(256 * 256 * 4) })
  await h.flushMicrotasks()
  visual = h.render(trackA, 256)
  assert.equal(visual.slots.filter(Boolean).length, 1)
  const initialLayer = visual.slots.find(Boolean)
  assert.equal(initialLayer.phase, 'incoming')
  visual.markReady(initialLayer.id)
  visual = h.render(trackA, 256)
  assert.equal(visual.slots.find(Boolean).phase, 'active')
  assert.equal(h.canvases.some((c) => c.width > 256), false)

  // 2. 切到 trackB 且取消 maxEdgeCap，先解码出一张 1536px 画布。
  visual = h.render(trackB, undefined)
  await h.flushMicrotasks()
  assert.equal(h.requests[1].maxEdge, 1536)
  h.pendingLoads.shift().resolve({ width: 1536, height: 1536, pixels: new Uint8ClampedArray(1536 * 1536 * 4) })
  await h.flushMicrotasks()
  visual = h.render(trackB, undefined)
  const incomingB = visual.slots.find((layer) => layer?.track.id === 'track-b')
  visual.markReady(incomingB.id)
  visual = h.render(trackB, undefined)
  assert.equal(h.canvases.some((c) => c.width === 1536), true)

  // 3. 切回 trackA（重新按 256px 进入歌单），命中 256px 注册表缓存并释放 trackB 的 1536px 画布（受 backingCap=256 即刻归零）。
  visual = h.render(trackA, 256)
  visual = h.render(trackA, 256)
  const incomingA2 = visual.slots.find((layer) => layer?.track.id === 'track-a' && layer.phase === 'incoming')
  assert.ok(incomingA2)
  visual.markReady(incomingA2.id)
  visual = h.render(trackA, 256)
  assert.equal(h.canvases.some((c) => c.width === 1536), false)

  // 4. 关闭歌单（maxEdgeCap 恢复 undefined）时，256px active 层保持可见不断帧，同时补发 1536px 升级并在 ready 后平滑替换。
  visual = h.render(trackA, undefined)
  await h.flushMicrotasks()
  assert.equal(h.requests.at(-1).maxEdge, 1536)
  assert.equal(visual.slots.find((layer) => layer?.phase === 'active')?.track.id, 'track-a')
  h.pendingLoads.shift().resolve({ width: 1536, height: 1536, pixels: new Uint8ClampedArray(1536 * 1536 * 4) })
  await h.flushMicrotasks()
  visual = h.render(trackA, undefined)
  assert.equal(visual.slots.filter(Boolean).length, 1, 'same-song upgrades must not start a second entry')
  const activeUpgraded = visual.slots.find((layer) => layer?.phase === 'active')
  assert.equal(activeUpgraded.id, incomingA2.id)
  assert.equal(activeUpgraded.slot, incomingA2.slot)
  assert.equal(activeUpgraded.track.id, 'track-a')
  assert.notEqual(activeUpgraded.resource, incomingA2.resource)
  assert.equal(incomingA2.resource.isReleased(), true, 'the replaced resource loses its layer and cache leases')
  assert.equal(activeUpgraded.resource.view.contentWidth, 1536)
})
