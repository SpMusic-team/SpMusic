import assert from 'node:assert/strict'
import test from 'node:test'
import type { AudioFolderPlaylist } from '@/features/player/services/audioCommands'
import { CUSTOM_PLAYLISTS_STORAGE_KEY, isPersistedCustomPlaylist, readCustomPlaylists, saveCustomPlaylists } from './customPlaylistsStorage.ts'
import type { PlaybackQueuePlaylist } from './playbackQueue.ts'

function withWindow(value: object | undefined, run: () => void) {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', { value, configurable: true })
  try {
    run()
  } finally {
    if (original) Object.defineProperty(globalThis, 'window', original)
    else Reflect.deleteProperty(globalThis, 'window')
  }
}

function makeMemoryStorage(initial: ReadonlyMap<string, string> = new Map()) {
  const values = new Map(initial)
  return {
    values,
    localStorage: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value) },
    },
  }
}

function customPlaylist(overrides: Partial<AudioFolderPlaylist> = {}): AudioFolderPlaylist {
  return {
    sourceKind: 'custom',
    sourcePath: 'custom:list-1',
    sourceName: '我的播放列表',
    directoryPath: '',
    directoryName: '我的播放列表',
    selectedIndex: 0,
    libraryAddedAtMs: 1700000000000,
    tracks: [],
    ...overrides,
  }
}

test('empty storage returns empty playlists without writing', () => {
  const localStorage = {
    getItem: (key: string) => {
      assert.equal(key, CUSTOM_PLAYLISTS_STORAGE_KEY)
      return null
    },
    setItem: () => assert.fail('reading empty custom playlists must not write'),
  }
  withWindow({ localStorage }, () => {
    assert.deepEqual(readCustomPlaylists(), { playlists: [] })
  })
})

test('round-trips empty and populated custom playlists and normalizes selectedIndex', () => {
  const { localStorage } = makeMemoryStorage()
  const emptyList = customPlaylist({ sourcePath: 'custom:empty', sourceName: '空列表', directoryName: '空列表' })
  const filledList = customPlaylist({
    sourcePath: 'custom:filled',
    sourceName: '精选',
    directoryName: '精选',
    selectedIndex: 2,
    tracks: [{
      id: 'track-1',
      sourcePath: '/music/a.flac',
      fileName: 'a.flac',
      available: true,
      title: 'Song A',
    }],
  })
  withWindow({ localStorage }, () => {
    saveCustomPlaylists([emptyList, filledList])
    const result = readCustomPlaylists()
    assert.equal(result.error, undefined)
    assert.equal(result.playlists.length, 2)
    assert.deepEqual(result.playlists[0], emptyList)
    assert.deepEqual(result.playlists[1], { ...filledList, selectedIndex: 0 })
  })
})

test('rejects queue snapshots and non-custom playlists', () => {
  const { localStorage } = makeMemoryStorage()
  const queueSnapshot: PlaybackQueuePlaylist = {
    sourceKind: 'custom',
    sourcePath: 'queue:library:1',
    sourceName: '队列',
    directoryPath: '',
    directoryName: '队列',
    selectedIndex: 0,
    tracks: [],
    playbackQueue: { kind: 'queue' },
  }
  const customWithQueueOrigin: PlaybackQueuePlaylist = {
    ...customPlaylist(),
    playbackQueue: { kind: 'all-songs' },
  }
  const m3u8List: AudioFolderPlaylist = {
    sourceKind: 'm3u8',
    sourcePath: '/playlists/mix.m3u8',
    sourceName: 'mix',
    directoryPath: '/playlists',
    directoryName: 'playlists',
    selectedIndex: 0,
    tracks: [],
  }
  assert.equal(isPersistedCustomPlaylist(queueSnapshot), false)
  assert.equal(isPersistedCustomPlaylist(customWithQueueOrigin), false)
  assert.equal(isPersistedCustomPlaylist(m3u8List), false)
  assert.equal(isPersistedCustomPlaylist(customPlaylist()), true)
  withWindow({ localStorage }, () => {
    assert.throws(() => saveCustomPlaylists([queueSnapshot]))
    assert.throws(() => saveCustomPlaylists([customWithQueueOrigin]))
    assert.throws(() => saveCustomPlaylists([m3u8List]))
  })
})

test('corrupt JSON, unsupported version, or duplicate paths report error and refuse overwrite', () => {
  const corruptValues = [
    '{not-json',
    JSON.stringify({ version: 2, playlists: [] }),
    JSON.stringify({ version: 1, playlists: [{ ...customPlaylist({ sourcePath: 'queue:detached:1' }) }] }),
    JSON.stringify({ version: 1, playlists: [customPlaylist(), customPlaylist()] }),
  ]
  for (const raw of corruptValues) {
    const { localStorage, values } = makeMemoryStorage(new Map([[CUSTOM_PLAYLISTS_STORAGE_KEY, raw]]))
    withWindow({ localStorage }, () => {
      const read = readCustomPlaylists()
      assert.deepEqual(read.playlists, [])
      assert.equal(typeof read.error, 'string')
      assert.throws(() => saveCustomPlaylists([customPlaylist()]))
      assert.equal(values.get(CUSTOM_PLAYLISTS_STORAGE_KEY), raw)
    })
  }
})

test('storage write failure throws explicit error', () => {
  const localStorage = {
    getItem: () => null,
    setItem: () => { throw new Error('quota exceeded') },
  }
  withWindow({ localStorage }, () => {
    assert.throws(() => saveCustomPlaylists([customPlaylist()]), /无法保存播放列表/)
  })
})
