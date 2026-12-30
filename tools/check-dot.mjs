import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const exe = join(root, 'src-tauri/target/release/spm.exe')
const [mode = '--offline', directory] = process.argv.slice(2)
const names = ['spm-probe-single.wav', 'spm-probe-twins-A.wav', 'spm-probe-twins-B.wav']
const env = { ...process.env }
function check(ok, message) {
  if (!ok) throw new Error(message)
}

function silence() {
  const wav = Buffer.alloc(44 + 44100 * 2 * 20)
  wav.write('RIFF')
  wav.writeUInt32LE(wav.length - 8, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(44100, 24)
  wav.writeUInt32LE(88200, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(wav.length - 44, 40)
  return wav
}

function run(args, input, expected = 0) {
  const result = spawnSync(exe, ['--no-launch', ...args], {
    input, encoding: 'utf8', windowsHide: true, timeout: 15000, env,
  })
  if (result.error) throw result.error
  if (result.status !== expected) {
    const code = result.stderr.match(/"code":"([A-Z_]+)"/)?.[1]
    throw new Error('spm failed ' + (code ?? result.status))
  }
  return expected ? result.stderr : result.stdout
}
const cli = (...args) => JSON.parse(run(['--json', ...args]))
function rpc(name, args = {}, offline = false) {
  const requests = [
    { id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'spm-check', version: '1' } } },
    { method: 'notifications/initialized' },
    { id: 2, method: 'tools/list' },
    { id: 3, method: 'tools/call', params: { name, arguments: args } },
  ]
  const input = requests.map(r => JSON.stringify({ jsonrpc: '2.0', ...r })).join('\n') + '\n'
  const replies = run(['mcp'], input).trim().split(/\r?\n/).map(line => JSON.parse(line))
  const result = id => replies.find(r => r.id === id)?.result
  check(result(1)?.protocolVersion && result(2)?.tools.some(t => t.name === name), 'MCP tool unavailable ' + name)
  const call = result(3)
  const code = call?.content?.[0]?.text?.match(/^\[([A-Z_]+)\]/)?.[1]
  if (offline) {
    check(call?.isError && code === 'APP_NOT_RUNNING', 'Unexpected offline MCP response')
    return
  }
  check(call?.isError === false && call.structuredContent, 'MCP failed ' + (code ?? name))
  return call.structuredContent
}

function offline() {
  env.SPMUSIC_RPC_URL = 'http://127.0.0.1:0/rpc'
  env.SPMUSIC_TOKEN = randomUUID()
  check(run(['--help']).includes('play-track'), 'Missing help')
  const config = run(['config', 'print-mcp', '--client', 'dot'])
  const dot = JSON.parse(config)
  check(dot.executable === exe && !config.includes(env.SPMUSIC_TOKEN) &&
    dot.stdioArgs.join(' ') === '--no-launch mcp', 'Invalid Dot configuration')
  for (const args of [['status'], ['search', 'spm-probe']]) {
    check(JSON.parse(run(['--json', ...args], undefined, 4)).error.code === 'APP_NOT_RUNNING', 'Missing offline error')
  }
  const invalid = run(['--json', 'play-track', '--id', 'x', '--path', 'y'], undefined, 2)
  check(JSON.parse(invalid).error.code === 'INVALID_PARAMS', 'Ambiguous input accepted')
  rpc('spmusic_get_capabilities', {}, true)
  console.log(run(['--version']).trim(), 'offline CLI and MCP checks passed')
}

async function live() {
  check(directory && !env.SPMUSIC_RPC_URL && !env.SPMUSIC_TOKEN, 'Use an isolated profile without connection overrides')
  const paths = names.map(name => resolve(directory, name))
  const key = path => resolve(path).toLowerCase()
  const same = (a, b) => a && b && key(a) === key(b)
  const verifyLibrary = () => {
    for (const path of paths) check(readFileSync(path).equals(silence()), 'Invalid silence fixture')
    for (const list of [cli('tracks', '--limit', '4'), rpc('spmusic_list_tracks', { limit: 4 })]) {
      check(list.total === 3 && list.tracks.length === 3 &&
        paths.every(p => list.tracks.some(t => same(t.sourcePath, p))), 'Refusing non-fixture library')
    }
  }
  verifyLibrary()
  const states = () => [cli('status'), rpc('spmusic_get_status')]
  const idle = () => states().map(s => {
    check(['idle', 'ready', 'paused', 'stopped', 'ended'].includes(s.phase) &&
      (!s.currentTrack || paths.some(p => same(s.currentTrack.sourcePath, p))), 'Refusing active or unrelated player')
    return [s.phase, s.currentTrack?.sourcePath]
  })
  const initial = JSON.stringify(idle())
  for (const [query, total] of [['spm-probe-missing', 0], ['spm-probe-twins', 2], ['spm-probe-single', 1]]) {
    for (const r of [cli('search', query, '--limit', '1'), rpc('spmusic_search_library', { query, limit: 1 })]) {
      check(r.totalTracks === total && r.tracks.length === Math.min(total, 1), 'Incorrect search count')
      if (total === 1) check(same(r.tracks[0].sourcePath, paths[0]), 'Incorrect single result')
    }
    check(JSON.stringify(idle()) === initial, 'Search changed playback')
  }
  async function confirm(phase, path) {
    for (let i = 0; i < 15; i++) {
      if (states().every(s => s.phase === phase && same(s.currentTrack?.sourcePath, path))) return
      await delay(200)
    }
    throw new Error('CLI and MCP did not confirm ' + phase)
  }
  for (const path of [paths[0], paths[2]]) {
    verifyLibrary()
    idle()
    if (path === paths[0]) cli('play-track', '--path', path)
    else {
      const twins = rpc('spmusic_search_library', { query: 'spm-probe-twins', limit: 4 })
      const chosen = twins.tracks.filter(t => same(t.sourcePath, path))
      check(twins.totalTracks === 2 && chosen.length === 1 && chosen[0].id && chosen[0].scope, 'Missing explicit twin B')
      rpc('spmusic_play_track', { id: chosen[0].id, scope: chosen[0].scope })
    }
    await confirm('playing', path)
    if (path === paths[0]) rpc('spmusic_playback_control', { command: 'pause' })
    else cli('pause')
    await confirm('paused', path)
  }
  console.log('Isolated live CLI and MCP playback checks passed')
}

if (mode === '--prepare') {
  const base = join(root, '.local-handoff/dot-check')
  mkdirSync(base, { recursive: true })
  const dir = mkdtempSync(join(base, 'silent-'))
  for (const name of names) writeFileSync(join(dir, name), silence(), { flag: 'wx' })
  console.log(dir)
} else if (mode === '--offline') offline()
else if (mode === '--live') await live()
else throw new Error('Expected --offline, --prepare or --live <isolated fixture directory>')
