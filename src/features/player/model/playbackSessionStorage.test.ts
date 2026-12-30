import assert from 'node:assert/strict'
import test from 'node:test'
import {
  clearPlaybackSession,
  persistPlaybackPosition,
  persistPlaybackSession,
  readPlaybackSession,
  type SavedPlaybackSession,
} from './playbackSessionStorage.ts'

const key = 'spmusic.player.session.v1'
const session: SavedPlaybackSession = {
  version: 1,
  sourcePath: 'C:/Music/song.flac',
  playlist: { sourceKind: 'folder', sourcePath: 'C:/Music' },
  positionMs: 42_500,
  wasPlaying: true,
  wasPaused: false,
  queueOpen: false,
  volume: 67,
}

function withStore(run: (values: Map<string, string>) => void) {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const values = new Map<string, string>()
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {
    localStorage: {
      getItem: (name: string) => values.get(name) ?? null,
      setItem: (name: string, value: string) => { values.set(name, value) },
      removeItem: (name: string) => { values.delete(name) },
    },
  } })
  try { run(values) } finally {
    if (original) Object.defineProperty(globalThis, 'window', original)
    else Reflect.deleteProperty(globalThis, 'window')
  }
}

test('last song, position and playback state survive a new read', () => withStore((values) => {
  assert.equal(persistPlaybackSession(session), true)
  assert.deepEqual(readPlaybackSession(), session)
  persistPlaybackSession({ ...session, playlist: { ...session.playlist, folderMode: 'library' } })
  assert.equal(readPlaybackSession()?.playlist.folderMode, 'library')
  assert.equal(values.size, 1)
  clearPlaybackSession()
  assert.equal(readPlaybackSession(), null)
}))

test('invalid snapshots cannot be restored', () => withStore((values) => {
  for (const change of [
    { version: 2 }, { sourcePath: '' }, { positionMs: -1 },
    { positionMs: Number.POSITIVE_INFINITY }, { wasPlaying: 'true' }, { wasPaused: true }, { volume: 101 },
    { playlist: { sourceKind: 'custom', sourcePath: 'custom:x' } },
    { playlist: { sourceKind: 'folder', sourcePath: 'C:/Music', folderMode: 'unknown' } },
    { playlist: { sourceKind: 'm3u8', sourcePath: 'C:/Music/list.m3u8', folderMode: 'library' } },
  ]) {
    values.set(key, JSON.stringify({ ...session, ...change }))
    assert.equal(readPlaybackSession(), null)
  }
  values.set(key, '{')
  assert.equal(readPlaybackSession(), null)
}))

test('restored All Songs queues keep the sort that started playback', () => withStore((values) => {
  const customPlaylist = {
    sourceKind: 'custom' as const,
    sourcePath: 'queue:all-songs:test',
    sourceName: '所有歌曲',
    directoryPath: '',
    directoryName: '所有歌曲',
    selectedIndex: 0,
    tracks: [{ id: 'song', sourcePath: session.sourcePath, fileName: 'song.flac', available: true }],
  }
  for (const allSongsSort of [undefined, 'last-played', 'play-count', 'random'] as const) {
    const saved = {
      ...session,
      playlist: { sourceKind: 'custom' as const, sourcePath: customPlaylist.sourcePath,
        customPlaylist: { ...customPlaylist, playbackQueue: {
          kind: 'all-songs' as const,
          ...(allSongsSort ? { allSongsSort } : {}),
          ...(allSongsSort === 'random' ? { allSongsShuffleReverse: true } : {}),
        } } },
    }
    persistPlaybackSession(saved)
    assert.deepEqual(readPlaybackSession(), saved)
  }
  const saved = JSON.parse(values.get(key)!)
  saved.playlist.customPlaylist.playbackQueue.allSongsSort = 'last-played'
  values.set(key, JSON.stringify(saved))
  assert.equal(readPlaybackSession(), null)
  saved.playlist.customPlaylist.playbackQueue.kind = 'most-played'
  values.set(key, JSON.stringify(saved))
  assert.equal(readPlaybackSession(), null)
}))

test('position checkpoints refine the active session without duplicating stale checkpoints', () => withStore((values) => {
  persistPlaybackSession(session)
  persistPlaybackPosition({
    sourcePath: session.sourcePath,
    playlistSourcePath: session.playlist.sourcePath,
    positionMs: 91_250,
  })
  assert.equal(readPlaybackSession()?.positionMs, 91_250)
  persistPlaybackPosition({
    sourcePath: 'C:/Music/other.flac',
    playlistSourcePath: session.playlist.sourcePath,
    positionMs: 12_000,
  })
  assert.equal(readPlaybackSession()?.positionMs, 42_500)
  persistPlaybackSession({ ...session, positionMs: 5_000 })
  assert.equal(values.size, 1)
  assert.equal(readPlaybackSession()?.positionMs, 5_000)
  persistPlaybackPosition({
    sourcePath: session.sourcePath,
    playlistSourcePath: session.playlist.sourcePath,
    positionMs: 77_000,
  })
  clearPlaybackSession()
  assert.equal(values.size, 0)
  assert.equal(readPlaybackSession(), null)
}))

test('unavailable storage leaves playback operations usable', () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {
    localStorage: {
      getItem: () => { throw new Error('blocked') },
      setItem: () => { throw new Error('full') },
      removeItem: () => { throw new Error('blocked') },
    },
  } })
  try {
    assert.equal(readPlaybackSession(), null)
    assert.equal(persistPlaybackSession(session), false)
    assert.doesNotThrow(clearPlaybackSession)
  } finally {
    if (original) Object.defineProperty(globalThis, 'window', original)
    else Reflect.deleteProperty(globalThis, 'window')
  }
})
