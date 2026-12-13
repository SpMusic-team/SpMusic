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
