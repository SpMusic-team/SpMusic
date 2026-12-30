import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import ts from 'typescript'

// Exercise the bridge request/reply boundary without starting a desktop player.
function fixture() {
  const source = readFileSync(new URL('./useAiControlBridge.ts', import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })
  const bridge = {}
  let receive, reply
  const mocks = {
    useEffect: effect => effect(),
    useEffectEvent: fn => fn,
    isTauri: () => true,
    listen: async (_, handler) => { receive = handler },
    sendAiBridgeReply: result => reply(result),
    playlistDisplayName: item => item.sourcePath,
    normalizeAudioSourcePath: value => value,
  }
  Function('exports', 'require', outputText)(bridge, () => mocks)
  const calls = []
  bridge.useAiControlBridge({
    libraryFolderPlaylists: ['A', 'B'].map(sourcePath => ({
      sourcePath,
      tracks: [{ id: 'same', fileName: 'Twin.wav', sourcePath: sourcePath + '/Twin.wav' }],
    })),
    sessionPlaylists: [], queueTracks: [], playlistScope: source => source.sourcePath,
    selectSessionPlaylistTrack: async (scope, id) => {
      calls.push([scope, id])
      return scope === 'B'
    },
  })
  const request = (action, params) => new Promise(resolve => {
    reply = resolve
    receive({ payload: { requestId: 'probe', action, params } })
  })
  return { calls, request }
}

test('search counts all matches and ambiguous or unknown targets never select a track', async () => {
  const { calls, request } = fixture()
  const { data } = await request('library.search', { query: 'Twin', limit: 1 })
  assert.equal(data.totalTracks, 2)
  assert.equal(data.tracks.length, 1)
  assert.equal((await request('library.search', { query: 'Missing' })).data.totalTracks, 0)
  for (const [params, code] of [
    [{ id: 'same' }, 'AMBIGUOUS_TRACK'],
    [{ id: 'same', scope: 'C' }, 'NOT_FOUND'],
    [{ path: 'Missing.wav' }, 'NOT_FOUND'],
    [{ id: 'same', path: 'B/Twin.wav' }, 'INVALID_PARAMS'],
  ]) assert.equal((await request('queue.play_track', params)).error.code, code)
  assert.deepEqual(calls, [])
})

test('scoped ID and exact path select the requested source and report failed loads', async () => {
  const { calls, request } = fixture()
  const play = params => request('queue.play_track', params)
  assert.equal((await play({ id: 'same', scope: 'B' })).data.path, 'B/Twin.wav')
  assert.equal((await play({ path: 'B/Twin.wav' })).data.played, 'same')
  assert.equal((await play({ path: 'A/Twin.wav' })).error.code, 'PLAYBACK_FAILED')
  assert.deepEqual(calls, [['B', 'same'], ['B', 'same'], ['A', 'same']])
})
