import assert from 'node:assert/strict'
import test from 'node:test'
import { persistSearchQuery, readSearchQuery, SEARCH_QUERY_STORAGE_KEY } from './searchQueryStorage.ts'

const categoriesKey = 'spmusic.search.categories.v1'
const historyKey = 'spmusic.search.history.v1'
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

test('missing window, missing or blocked storage, and failing reads return an empty query', () => {
  const blockedWindow = Object.defineProperty({}, 'localStorage', {
    get: () => { throw new Error('storage blocked') },
  })
  const failedStore = {
    getItem: () => { throw new Error('read failed') },
    setItem: () => assert.fail('a read must not write'),
  }
  for (const value of [undefined, {}, blockedWindow, { localStorage: failedStore }]) {
    withWindow(value, () => assert.equal(readSearchQuery(), ''))
  }
})

test('absent, blank, malformed, and non-string stored values return empty string without writing', () => {
  const store = memoryStore()
  withWindow({ localStorage: store }, () => {
    assert.equal(readSearchQuery(), '')
    for (const invalid of ['', '{bad}', 'null', '{}', '[]', '0', 'true', '"   "']) {
      store.setItem(SEARCH_QUERY_STORAGE_KEY, invalid)
      assert.equal(readSearchQuery(), '', invalid)
      assert.equal(store.values.size, 1)
    }
  })
})

test('valid query round-trips with exact casing and internal spacing while whitespace normalizes to empty', () => {
  const store = memoryStore()
  withWindow({ localStorage: store }, () => {
    persistSearchQuery('  Singer A  ')
    assert.equal(readSearchQuery(), '  Singer A  ')

    persistSearchQuery('   ')
    assert.equal(readSearchQuery(), '')

    persistSearchQuery('')
    assert.equal(readSearchQuery(), '')
  })
})

test('blocked, full, and non-string writes never throw or overwrite stored query', () => {
  const store = memoryStore()
  store.setItem(SEARCH_QUERY_STORAGE_KEY, '"Beta"')
  const failingStore = { getItem: () => null, setItem: () => { throw new Error('quota exceeded') } }
  const blockedWindow = Object.defineProperty({}, 'localStorage', { get: () => { throw new Error('storage blocked') } })
  for (const value of [undefined, blockedWindow, { localStorage: failingStore }]) {
    withWindow(value, () => assert.doesNotThrow(() => persistSearchQuery('Alpha')))
  }
  withWindow({ localStorage: store }, () => {
    assert.doesNotThrow(() => persistSearchQuery(undefined as unknown as string))
    assert.doesNotThrow(() => persistSearchQuery(null as unknown as string))
    assert.doesNotThrow(() => persistSearchQuery(123 as unknown as string))
    assert.equal(store.getItem(SEARCH_QUERY_STORAGE_KEY), '"Beta"')
  })
})

test('reads never write and query storage stays isolated from other search keys', () => {
  const store = memoryStore()
  store.setItem(categoriesKey, '["songs"]')
  store.setItem(historyKey, '["Jazz"]')
  store.setItem(layoutKey, '4')
  withWindow({ localStorage: store }, () => {
    assert.equal(readSearchQuery(), '')
    assert.equal(store.values.size, 3)

    persistSearchQuery('Gamma')
    assert.equal(store.getItem(categoriesKey), '["songs"]')
    assert.equal(store.getItem(historyKey), '["Jazz"]')
    assert.equal(store.getItem(layoutKey), '4')
    assert.equal(store.values.size, 4)
    assert.equal(readSearchQuery(), 'Gamma')
  })
})
