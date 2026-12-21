import assert from 'node:assert/strict'
import test from 'node:test'
import {
  MAX_SEARCH_HISTORY_ITEMS,
  persistSearchHistory,
  readSearchHistory,
  recordSearchHistoryEntry,
  removeSearchHistoryEntry,
  SEARCH_HISTORY_STORAGE_KEY,
} from './searchHistoryStorage.ts'

const categoriesKey = 'spmusic.search.categories.v1'
const layoutKey = 'spmusic.search.layout-level.v1'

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

function memoryStore() {
  const values = new Map<string, string>()
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
  }
}

test('missing window, missing or blocked storage, and failing reads return an empty history list', () => {
  const blockedWindow = Object.defineProperty({}, 'localStorage', {
    get: () => { throw new Error('storage blocked') },
  })
  const failedStore = {
    getItem: () => { throw new Error('read failed') },
    setItem: () => assert.fail('a read must not write'),
  }
  for (const value of [undefined, {}, blockedWindow, { localStorage: failedStore }]) {
    withWindow(value, () => assert.deepEqual(readSearchHistory(), []))
  }
})

test('absent, blank, and malformed stored values return empty history without writing', () => {
  const store = memoryStore()
  withWindow({ localStorage: store }, () => {
    assert.deepEqual(readSearchHistory(), [])
    for (const invalid of ['', '{bad}', 'null', '{}', '"lush"', '0', '["lush",]']) {
      store.setItem(SEARCH_HISTORY_STORAGE_KEY, invalid)
      assert.deepEqual(readSearchHistory(), [], invalid)
      assert.equal(store.values.size, 1)
    }
  })
})

test('reads filter non-strings and blanks, deduplicate case-insensitively, and cap length', () => {
  const store = memoryStore()
  withWindow({ localStorage: store }, () => {
    store.setItem(SEARCH_HISTORY_STORAGE_KEY, JSON.stringify([1, null, '   ', ' lush ', 'LUSH', 'Astral', 'astral', { q: 'x' }]))
    assert.deepEqual(readSearchHistory(), ['lush', 'Astral'])

    const overCap = Array.from({ length: MAX_SEARCH_HISTORY_ITEMS + 10 }, (_, index) => `item-${index}`)
    store.setItem(SEARCH_HISTORY_STORAGE_KEY, JSON.stringify(overCap))
    const restored = readSearchHistory()
    assert.equal(restored.length, MAX_SEARCH_HISTORY_ITEMS)
    assert.equal(restored[0], 'item-0')
    assert.equal(restored.at(-1), `item-${MAX_SEARCH_HISTORY_ITEMS - 1}`)
  })
})

test('recordSearchHistoryEntry trims, ignores blanks, promotes newest casing, and enforces cap', () => {
  assert.deepEqual(recordSearchHistoryEntry(['lush', 'ether'], '   '), ['lush', 'ether'])
  assert.deepEqual(recordSearchHistoryEntry(['lush', 'ether'], '  LUSH  '), ['LUSH', 'ether'])
  assert.deepEqual(recordSearchHistoryEntry(['lush', 'ether'], 'astral'), ['astral', 'lush', 'ether'])

  const full = Array.from({ length: MAX_SEARCH_HISTORY_ITEMS }, (_, index) => `q-${index}`)
  const updated = recordSearchHistoryEntry(full, 'newest')
  assert.equal(updated.length, MAX_SEARCH_HISTORY_ITEMS)
  assert.equal(updated[0], 'newest')
  assert.equal(updated.includes(`q-${MAX_SEARCH_HISTORY_ITEMS - 1}`), false)
})

test('removeSearchHistoryEntry deletes only the targeted entry', () => {
  assert.deepEqual(removeSearchHistoryEntry(['lush', 'ether', 'void'], 'ether'), ['lush', 'void'])
  assert.deepEqual(removeSearchHistoryEntry(['lush', 'ether'], 'missing'), ['lush', 'ether'])
})

test('blocked, full, and non-array writes never throw or overwrite stored history', () => {
  const store = memoryStore()
  store.setItem(SEARCH_HISTORY_STORAGE_KEY, '["lush"]')
  const failingStore = { getItem: () => null, setItem: () => { throw new Error('quota exceeded') } }
  const blockedWindow = Object.defineProperty({}, 'localStorage', { get: () => { throw new Error('storage blocked') } })
  for (const value of [undefined, blockedWindow, { localStorage: failingStore }]) {
    withWindow(value, () => assert.doesNotThrow(() => persistSearchHistory(['astral'])))
  }
  withWindow({ localStorage: store }, () => {
    assert.doesNotThrow(() => persistSearchHistory(undefined as unknown as string[]))
    assert.doesNotThrow(() => persistSearchHistory(null as unknown as string[]))
    assert.doesNotThrow(() => persistSearchHistory({} as unknown as string[]))
    assert.equal(store.getItem(SEARCH_HISTORY_STORAGE_KEY), '["lush"]')
  })
})

test('reads never write, history stays isolated from other search keys, and returns fresh arrays', () => {
  const store = memoryStore()
  store.setItem(categoriesKey, '["songs"]')
  store.setItem(layoutKey, '4')
  withWindow({ localStorage: store }, () => {
    const first = readSearchHistory()
    const second = readSearchHistory()
    assert.notStrictEqual(first, second)
    assert.deepEqual(first, [])
    assert.equal(store.values.size, 2)

    persistSearchHistory([' lush ', 'ether', 'LUSH'])
    assert.equal(store.getItem(categoriesKey), '["songs"]')
    assert.equal(store.getItem(layoutKey), '4')
    assert.equal(store.values.size, 3)

    const restored = readSearchHistory()
    assert.notStrictEqual(restored, first)
    assert.deepEqual(restored, ['lush', 'ether'])
  })
})
