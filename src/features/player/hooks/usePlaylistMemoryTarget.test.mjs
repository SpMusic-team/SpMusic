import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'

const source = readFileSync(new URL('./usePlaylistMemoryTarget.ts', import.meta.url), 'utf8')
const script = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText

test('long playlist sweeps collect only after settling, and resumed input cancels idle work', () => {
  let now = 0
  let timer
  let idle
  let cleanup
  const calls = []
  const exports = {}
  const panel = Object.assign(new EventTarget(), { scrollTop: 0, clientHeight: 100, isConnected: true })
  const window = Object.assign(new EventTarget(), {
    setTimeout(fn, delay) { timer = { fn, delay }; return 1 },
    clearTimeout() { timer = undefined },
    requestIdleCallback(fn) { idle = () => { idle = undefined; fn() }; return 2 },
    cancelIdleCallback() { idle = undefined },
  })
  runInNewContext(script, {
    exports, window, document: { hasFocus: () => true }, performance: { now: () => now },
    require: name => name === 'react' ? { useEffect(fn) { cleanup = fn() } } : {
      isTauri: () => true, invoke: async command => { calls.push(command) },
    },
  })
  exports.useIdlePlaylistCollection({ current: panel }, true)
  const scroll = top => {
    panel.scrollTop = top
    panel.dispatchEvent(new Event('scroll'))
  }
  scroll(1500)
  assert.equal(timer, undefined)
  scroll(0)
  assert.equal(timer.delay, 6500)
  now = 6500
  timer.fn()
  window.dispatchEvent(new Event('pointerdown'))
  assert.equal(idle, undefined)
  scroll(3000)
  assert.equal(timer.delay, 420)
  timer.fn()
  scroll(0)
  assert.equal(idle, undefined)
  timer.fn()
  idle()
  assert.deepEqual(calls, ['release_idle_playlist_nodes'])
  scroll(3000)
  assert.equal(timer.delay, 6500)
  cleanup()
  scroll(0)
  assert.equal(timer, undefined)
  assert.equal(idle, undefined)
})

test('usePlaylistMemoryTarget transitions cleanly and refreshes on routeKey switch', async () => {
  const calls = []
  const refs = []
  let refIndex = 0
  let timer
  let idle
  let cleanup
  const exports = {}
  const window = Object.assign(new EventTarget(), {
    setTimeout(fn, delay) { timer = { fn, delay }; return 1 },
    clearTimeout() { timer = undefined },
    requestIdleCallback(fn) { idle = () => { idle = undefined; fn() }; return 2 },
    cancelIdleCallback() { idle = undefined },
  })
  runInNewContext(script, {
    exports, window, document: { hasFocus: () => true }, performance: { now: () => 0 },
    require: name => name === 'react' ? {
      useEffect(fn) { cleanup = fn() },
      useRef(initial) {
        if (refs[refIndex] === undefined) refs[refIndex] = { current: initial }
        return refs[refIndex++]
      },
    } : {
      isTauri: () => true,
      invoke: async (command, args) => { calls.push([command, args?.visible]) },
    },
  })
  const render = (visible, routeKey) => {
    refIndex = 0
    if (cleanup) cleanup()
    exports.usePlaylistMemoryTarget(visible, routeKey)
  }
  const flush = async () => {
    for (let i = 0; i < 4; i += 1) await new Promise(resolve => setImmediate(resolve))
  }

  render(false, 'player')
  await flush()
  assert.deepEqual(calls, [['set_playlist_list_visible', false]])

  calls.length = 0
  render(true, 'category:songs')
  await flush()
  assert.deepEqual(calls, [['set_playlist_list_visible', true]])
  assert.equal(timer, undefined)

  // Same routeKey does not bounce.
  calls.length = 0
  render(true, 'category:songs')
  await flush()
  assert.equal(timer, undefined)

  // Switching routeKey while visible bounces false -> 80ms -> true -> 350ms idle GC.
  calls.length = 0
  render(true, 'tracks')
  await flush()
  assert.deepEqual(calls, [['set_playlist_list_visible', false]])
  assert.equal(timer.delay, 80)
  timer.fn()
  await flush()
  assert.deepEqual(calls, [['set_playlist_list_visible', false], ['set_playlist_list_visible', true]])
  assert.equal(timer.delay, 350)
  timer.fn()
  assert.equal(typeof idle, 'function')
  idle()
  await flush()
  assert.deepEqual(calls, [
    ['set_playlist_list_visible', false],
    ['set_playlist_list_visible', true],
    ['release_idle_playlist_nodes', undefined],
  ])

  // User interaction cancels the pending post-switch collection.
  calls.length = 0
  render(true, 'category:songs')
  timer.fn()
  assert.equal(timer.delay, 350)
  window.dispatchEvent(new Event('pointerdown'))
  assert.equal(timer, undefined)
  assert.equal(idle, undefined)

  // Switching again cancels any pending timer cleanly on unmount.
  render(true, 'tracks')
  assert.equal(timer.delay, 80)
  cleanup()
  assert.equal(timer, undefined)
  assert.equal(idle, undefined)

  // Enter the full player with the same low target, without a forced GC.
  calls.length = 0
  render(true, 'player')
  await flush()
  assert.equal(timer.delay, 80)
  const resume = timer.fn
  timer = undefined
  resume()
  await flush()
  assert.deepEqual(calls, [['set_playlist_list_visible', false], ['set_playlist_list_visible', true]])
  assert.equal(timer, undefined)
  assert.equal(idle, undefined)
})
