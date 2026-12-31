import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import ts from 'typescript'

const compile = source => ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext } }).outputText
const url = source => `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`
const duration = url(compile(await readFile(new URL('../model/playlistDuration.ts', import.meta.url), 'utf8')))
const source = compile(await readFile(new URL('./audioCommands.ts', import.meta.url), 'utf8'))
  .replace(/import \{ convertFileSrc, invoke \} from [^;]+;/, 'const convertFileSrc = value => value; const invoke = (...args) => globalThis.summaryTestInvoke(...args);')
  .replace(/import \{ listen \} from [^;]+;/, 'const listen = async () => () => {};')
  .replace("'../model/playlistDuration'", JSON.stringify(duration))
const { probeAudioPlaylistTrackSummaries, loadAudioCoverPixels } = await import(url(source))

test('summary year accepts u32 positive integers and degrades missing or invalid values without losing other tags', async () => {
  const years = [undefined, null, 0, -1, 2023.5, NaN, Infinity, '2023', {}, 4294967296, Number.MAX_SAFE_INTEGER + 1, 1, 2023, 4294967295]
  const paths = years.map((_, index) => `/music/${index}.flac`)
  const tags = { title: 'Title', artist: 'Artist', album: 'Album', albumArtist: 'Album Artist', bitDepth: 24, sampleRateHz: 96000, bitrateKbps: null, codec: 'FLAC' }
  globalThis.summaryTestInvoke = async (command, args) => {
    assert.equal(command, 'audio_probe_playlist_track_summaries')
    assert.deepEqual(args, { input: { paths } })
    return years.map((year, index) => ({ sourcePath: paths[index], summary: { ...tags, ...(year === undefined ? {} : { year }) }, error: null }))
  }
  try {
    const rows = await probeAudioPlaylistTrackSummaries(paths)
    assert.deepEqual(rows.map(row => row.summary.year), [...Array(11).fill(null), 1, 2023, 4294967295])
    for (const row of rows) { const { year, ...rest } = row.summary; assert.deepEqual(rest, { ...tags, composer: null, genre: null }); assert.equal(row.error, null); assert.equal(typeof year === 'number' || year === null, true) }
  } finally { delete globalThis.summaryTestInvoke }
})

test('composer text is independent, normalizes old missing responses, and rejects malformed values', async () => {
  const values = [undefined, null, 'Writer A / Writer B']
  const paths = values.map((_, index) => `/music/composer-${index}.flac`)
  globalThis.summaryTestInvoke = async () => values.map((composer, index) => ({
    sourcePath: paths[index], summary: { artist: 'Performer', albumArtist: 'Album Credit', ...(composer === undefined ? {} : { composer }) }, error: null,
  }))
  try {
    const rows = await probeAudioPlaylistTrackSummaries(paths)
    assert.deepEqual(rows.map(row => row.summary.composer), [null, null, 'Writer A / Writer B'])
    assert(rows.every(row => row.summary.artist === 'Performer' && row.summary.albumArtist === 'Album Credit'))
    globalThis.summaryTestInvoke = async () => [{ sourcePath: paths[0], summary: { composer: 7 }, error: null }]
    await assert.rejects(probeAudioPlaylistTrackSummaries([paths[0]]), /text field is invalid/)
  } finally { delete globalThis.summaryTestInvoke }
})

test('genre accepts real text and nullable or older responses while rejecting malformed tags', async () => {
  const values = [undefined, null, 'Jazz']
  const paths = values.map((_, index) => `/music/genre-${index}.flac`)
  globalThis.summaryTestInvoke = async () => values.map((genre, index) => ({ sourcePath: paths[index], summary: { title: 'Song', ...(genre === undefined ? {} : { genre }) }, error: null }))
  try {
    const rows = await probeAudioPlaylistTrackSummaries(paths)
    assert.deepEqual(rows.map(row => row.summary.genre), [null, null, 'Jazz'])
    assert(rows.every(row => row.summary.title === 'Song'))
    globalThis.summaryTestInvoke = async () => [{ sourcePath: paths[0], summary: { genre: ['Jazz'] }, error: null }]
    await assert.rejects(probeAudioPlaylistTrackSummaries([paths[0]]), /text field is invalid/)
  } finally { delete globalThis.summaryTestInvoke }
})

test('player cover delivery releases discarded mappings and retries missing or malformed frames', async t => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'window')
  t.after(() => {
    delete globalThis.summaryTestInvoke
    if (original) Object.defineProperty(globalThis, 'window', original)
    else Reflect.deleteProperty(globalThis, 'window')
  })
  const released = []
  let listener
  const webview = {
    addEventListener(name, fn) { assert.equal(name, 'sharedbufferreceived'); listener = fn },
    releaseBuffer(buffer) { released.push(buffer) },
  }
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { chrome: { webview }, setTimeout, clearTimeout } })
  const frame = () => {
    const bytes = new Uint8Array(44)
    bytes.set([83, 80, 88, 82, 1, 0, 40, 0])
    for (const [offset, value] of [[8,1],[12,1],[16,4],[20,1],[24,4],[32,1],[36,1]]) bytes[offset] = value
    bytes.set([23, 45, 67, 255], 40)
    return bytes.buffer
  }
  const input = { filePath: 'cover.jpg', maxEdge: 1024, requestId: 12 }
  const emit = (buffer, id = 12) => listener({ additionalData: { spmusicCover: String(id) }, getBuffer: () => buffer })
  const first = frame(), duplicate = frame(), stale = frame()
  globalThis.summaryTestInvoke = async (command, args) => {
    assert.equal(command, 'audio_load_cover_pixels')
    assert.equal(args.sharedBuffer, true)
    emit(stale, 11)
    emit(first)
    emit(duplicate)
    return new ArrayBuffer(0)
  }
  const cover = await loadAudioCoverPixels(input, () => 13)
  assert.equal(cover.pixels.buffer, first)
  assert.deepEqual([...cover.pixels], [23, 45, 67, 255])
  assert.equal(released[0], stale)
  assert.equal(released[1], duplicate)
  cover.release()
  assert.equal(released[2], first)
  globalThis.summaryTestInvoke = async () => {
    setTimeout(() => emit(frame()), 0)
    return new ArrayBuffer(0)
  }
  const late = await loadAudioCoverPixels(input, () => 13)
  late.release()
  assert.equal(released.length, 4)
  const malformed = new ArrayBuffer(8)
  for (const missing of [false, true]) {
    globalThis.summaryTestInvoke = async (_, args) => {
      if (args.sharedBuffer) {
        if (!missing) emit(malformed)
        return new ArrayBuffer(0)
      }
      assert.equal(args.input.requestId, 13)
      return frame()
    }
    const fallback = await loadAudioCoverPixels(input, () => 13)
    assert.equal(fallback.release, undefined)
    assert.deepEqual([...fallback.pixels], [23, 45, 67, 255])
  }
  assert.equal(released[4], malformed)
  emit(first)
  assert.equal(released[5], first)
})
