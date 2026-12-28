import assert from 'node:assert/strict'
import test from 'node:test'
import type { PlaylistLibraryViewModel } from './playerUiViewModel.ts'
import { removalActions } from './selectionRemoval.ts'
import { fillRange } from './selectionActions.ts'

test('range follows visible order and preserves hidden selections', () => {
  const selected = new Set(['hidden', 'a', 'c'])
  assert.deepEqual(fillRange(['d', 'c', 'b', 'a'], selected), new Set(['hidden', 'a', 'b', 'c']))
  assert.equal(selected.size, 3)
})

for (const target of ['bookmarks', 'queue'] as const) {
  test(target + ' removal separates entry IDs from confirmed local files', async () => {
    const calls: string[][] = []
    const library = {
      allSongs: [{ key: 'a' }, { key: 'b' }],
      [target === 'queue' ? 'onRemoveQueueEntries' : 'onDeleteBookmarks']: (ids: string[]) => Boolean(calls.push(ids)),
      onDeleteSongs: async ({ songKeys }: { songKeys: string[] }, mode: string) => {
        assert.equal(mode, 'files')
        calls.push(songKeys)
        return { succeededKeys: ['a'], failedKeys: ['b'] }
      },
    } as unknown as PlaylistLibraryViewModel
    const keys = new Map([['1', 'a'], ['2', 'a'], ['3', 'b']])
    const actions = removalActions(library, target, new Set(keys.keys()), id => keys.get(id))
    const snapshot = actions.onPrepareDelete()
    assert.equal(snapshot.canDeleteFiles, true)
    await actions.onDelete(snapshot, 'list')
    assert.deepEqual(calls.splice(0), [['1', '2', '3']])
    const result = await actions.onDelete(snapshot, 'files')
    assert.deepEqual(result.failedKeys, ['3'])
    assert.deepEqual(calls.splice(0), [['a', 'b'], ['1', '2']])
    keys.delete('1')
    assert.equal(actions.onPrepareDelete().canDeleteFiles, false)
    assert.deepEqual((await actions.onDelete(snapshot, 'files')).succeededKeys, [])
    assert.equal(calls.length, 0)
  })
}
