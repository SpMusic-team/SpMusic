import assert from 'node:assert/strict'
import { test } from 'node:test'
import { estimatePlaylistOpeningTileCount } from './playlistSongLayouts.ts'

test('estimatePlaylistOpeningTileCount matches dense level-2 grid columns across viewports', () => {
  assert.equal(estimatePlaylistOpeningTileCount(0, 2560), 0)
  assert.equal(estimatePlaylistOpeningTileCount(3, 2560), 0)
  assert.equal(estimatePlaylistOpeningTileCount(2, undefined), 24)
  assert.equal(estimatePlaylistOpeningTileCount(2, 1440), 42)
  assert.equal(estimatePlaylistOpeningTileCount(2, 2560), 84)
  assert.equal(estimatePlaylistOpeningTileCount(2, 4096), 96)
  assert.equal(estimatePlaylistOpeningTileCount(2, 320), 24)
})
