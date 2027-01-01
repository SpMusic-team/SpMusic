import assert from 'node:assert/strict'
import test from 'node:test'
import { captureLibraryStorage } from './libraryRehearsal.ts'

test('rehearsal only reads the migration allowlist and keeps absent and damaged values distinct', () => {
  const values = new Map([
    ['spmusic.track-ratings.v1', ' { broken '],
    ['spmusic.library.positions.v1', ''],
    ['spmusic.unrelated', 'private'],
  ])
  const snapshot = captureLibraryStorage({ getItem: key => values.get(key) ?? null })
  assert.equal(Object.keys(snapshot).length, 12)
  assert.equal(snapshot['spmusic.custom-playlists.v1'], null)
  assert.equal(snapshot['spmusic.track-ratings.v1'], ' { broken ')
  assert.equal(snapshot['spmusic.library.positions.v1'], '')
  assert.equal(snapshot['spmusic.most-played.v1'], null)
  assert.ok(!('spmusic.unrelated' in snapshot))
})

test('rehearsal aborts when a storage read fails', () => {
  assert.throws(() => captureLibraryStorage({ getItem() { throw new Error('denied') } }), /无法读取/)
})
