import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { afterEach, test } from 'node:test'

const require = createRequire(import.meta.url)
const ts = require('typescript')
const source = readFileSync(new URL('./audioCommands.ts', import.meta.url), 'utf8')

async function loadModule() {
  globalThis.__thumbConvertCalls = []
  let compiled = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext },
  }).outputText
  compiled = compiled
    .replace(
      /import \{ convertFileSrc, invoke \} from [^;]+;/,
      'const invoke=async()=>null;const convertFileSrc=path=>{globalThis.__thumbConvertCalls.push(path);return "asset://localhost/"+encodeURIComponent(path);};',
    )
    .replace(/import \{ listen \} from [^;]+;/, 'const listen=()=>{};')
    .replace(/import \{ AUDIO_PLAYLIST_DURATION_BATCH_LIMIT \} from [^;]+;/, 'const AUDIO_PLAYLIST_DURATION_BATCH_LIMIT=128;')
  assert(!/^import /m.test(compiled), 'only the native boundary may be substituted')
  return import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}#${Math.random()}`)
}

afterEach(() => {
  delete globalThis.__SPMUSIC_THUMB_VIRTUAL_HOST__
  delete globalThis.__thumbConvertCalls
})

test('audioThumbnailPathUrl falls back to convertFileSrc when virtual host is not mounted', async () => {
  const mod = await loadModule()
  const path = 'C:\\Users\\demo\\AppData\\Local\\SpMusic\\cache\\audio\\thumbnails\\abc-256-t4-j1.jpg'
  const url = mod.audioThumbnailPathUrl({ path, width: 256, height: 256, byteLength: 4096 })
  assert.equal(url, `asset://localhost/${encodeURIComponent(path)}`)
  assert.deepEqual(globalThis.__thumbConvertCalls, [path])
})

test('audioThumbnailPathUrl resolves mounted directory entries onto https://coverthumb.localhost', async () => {
  const mod = await loadModule()
  globalThis.__SPMUSIC_THUMB_VIRTUAL_HOST__ = {
    origin: 'https://coverthumb.localhost',
    dir: 'C:/Users/demo/AppData/Local/SpMusic/cache/audio/thumbnails/',
  }
  const path = 'c:\\Users\\demo\\AppData\\Local\\spmusic\\cache\\audio\\thumbnails\\track (1).jpg'
  const url = mod.audioThumbnailPathUrl({ path, width: 256, height: 256, byteLength: 4096 })
  assert.equal(url, 'https://coverthumb.localhost/track%20(1).jpg')
  assert.deepEqual(globalThis.__thumbConvertCalls, [])
})

test('resolveVirtualHostThumbnailUrl rejects outside paths, nested segments, traversal, and delimiters', async () => {
  const mod = await loadModule()
  const mapping = {
    origin: 'https://coverthumb.localhost',
    dir: 'C:/cache/audio/thumbnails',
  }
  for (const candidate of [
    'C:\\cache\\audio\\covers\\abc.jpg',
    'C:\\cache\\audio\\thumbnails_other\\abc.jpg',
    'C:\\cache\\audio\\thumbnails\\nested\\abc.jpg',
    'C:\\cache\\audio\\thumbnails\\..',
    'C:\\cache\\audio\\thumbnails\\.',
    'C:\\cache\\audio\\thumbnails\\abc.jpg?foo=1',
    'C:\\cache\\audio\\thumbnails\\abc.jpg#frag',
    'C:\\cache\\audio\\thumbnails\\bad\nname.jpg',
    'C:\\cache\\audio\\thumbnails\\',
  ]) {
    assert.equal(mod.resolveVirtualHostThumbnailUrl(candidate, mapping), undefined, `should reject ${candidate}`)
  }
})
