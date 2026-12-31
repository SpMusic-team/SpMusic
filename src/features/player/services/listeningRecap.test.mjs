import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import ts from 'typescript'

const code = ts.transpileModule(await readFile(new URL('./listeningRecap.ts', import.meta.url), 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext },
}).outputText.replace(/^import .*$/gm, '')
const source = 'const { listeningHistory, invoke } = globalThis.recapFixture;\n' + code
const calls = []
let epoch = 1
const year = {
  year: 2024, revision: 3, coverageComplete: null, totals: { qualified: 7 },
  artists: { entries: [1,2,3,4,5,6] }, albums: { entries: [] }, genres: [],
}
globalThis.recapFixture = {
  listeningHistory: {
    load: async () => ({ epoch }),
    flush: async () => calls.push('flush'),
    assertCurrent: value => { if (value !== epoch) throw Error('expired') },
  },
  invoke: async (cmd, input) => {
    calls.push([cmd, input])
    if (cmd === 'listening_recap_summary') return { epoch, years: [year] }
    return { entries: [], next: null }
  },
}
const api = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'))
delete globalThis.recapFixture

test('recap flushes, supersedes stale requests and pins day pagination to the year revision', async () => {
  const replaced = api.listeningRecap(2023)
  const latest = api.listeningRecap(2024)
  await assert.rejects(replaced, { name: 'AbortError' })
  const report = await latest
  assert.equal(calls[0], 'flush')
  assert.equal(calls.filter(c => c[0] === 'listening_recap_summary').length, 1)
  const [trend] = api.annualPreferences(report)
  assert.deepEqual(trend.artists, [1,2,3,4,5])
  assert.equal(trend.coverageComplete, null)
  const after = { track: 5, count: 3 }
  await api.recapDay(report, '2024-02-29', 'song', after)
  assert.deepEqual(calls.at(-1), ['listening_recap_day', {
    filter: { epoch: 1, revision: 3, date: '2024-02-29', path: 'song', after },
  }])
  await assert.rejects(api.recapDay(report, '2023-12-31'), /范围/)
  epoch++
  await assert.rejects(api.recapDay(report, '2024-01-01'), /expired/)
})
