import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createCategoryShuffleOrder,
  createFlatCategoryShuffleOrder,
  createPageShuffleOrder,
  createShuffleSessionOrder,
  resolveCategoryTrackOrder,
  resolvePageShuffleTarget,
  shufflePosition,
} from './pageShuffleSession.ts'

const tracks = [
  { id: 'a', sourcePath: 'D:/Music/a.flac', available: true },
  { id: 'b', sourcePath: 'D:/Music/b.flac', available: true },
  { id: 'c', sourcePath: 'D:/Music/c.flac', available: true },
  { id: 'missing', sourcePath: 'D:/Music/missing.flac', available: false },
]

test('shuffle positions reuse a round, preserve the first occurrence and reset on reshuffle', () => {
  let reads = 0
  const entries = ['b', 'a', 'b'].map(id => ({
    get trackId() { reads++; return id },
    sourcePath: id, categoryKey: 'album',
  }))
  assert.equal(shufflePosition(entries, 'b'), 0)
  const initialReads = reads
  assert.equal(shufflePosition(entries, 'a'), 1)
  assert.equal(shufflePosition(entries, 'missing'), -1)
  assert.equal(reads, initialReads)
  assert.equal(shufflePosition([entries[1], entries[0]], 'a'), 0)
  assert.equal(shufflePosition(['b', 'a'], 'a'), 1)
})

test('page order is a complete available permutation and keeps the source display order intact', () => {
  const before = structuredClone(tracks)
  for (const random of [() => 0, () => .5, () => .999]) {
    const order = createPageShuffleOrder(tracks, undefined, random)
    assert.deepEqual([...order].sort(), ['a', 'b', 'c'])
    assert.equal(new Set(order).size, 3)
  }
  assert.deepEqual(tracks, before)
})

test('first selection excludes the playing source path whenever another candidate exists', () => {
  for (const current of tracks.slice(0, 3)) {
    const order = createPageShuffleOrder(tracks, current.sourcePath.replaceAll('/', '\\'), () => .999)
    assert.notEqual(order[0], current.id)
  }
  assert.deepEqual(createPageShuffleOrder([tracks[0]], tracks[0].sourcePath), ['a'])
  assert.deepEqual(createPageShuffleOrder([tracks[3]]), [])
})

test('traversal continues after the original source tail and stops only after the complete plan', () => {
  const session = { scope: 'page', order: ['c', 'a', 'b'] }
  assert.equal(resolvePageShuffleTarget(session, tracks, 'c', 1), 0)
  assert.equal(resolvePageShuffleTarget(session, tracks, 'a', 1), 1)
  assert.equal(resolvePageShuffleTarget(session, tracks, 'b', 1), null)
  assert.equal(resolvePageShuffleTarget(session, tracks, 'c', -1), null)
  assert.equal(resolvePageShuffleTarget(session, tracks, 'a', -1), 2)
})

test('removed or unavailable entries are skipped without wrapping or inventing a fallback', () => {
  const session = { scope: 'page', order: ['a', 'missing', 'deleted', 'b', 'c'] }
  assert.equal(resolvePageShuffleTarget(session, tracks, 'a', 1), 1)
  assert.equal(resolvePageShuffleTarget(session, tracks, 'deleted', 1), 1)
  assert.equal(resolvePageShuffleTarget(session, tracks, 'unknown', 1), null)
  assert.equal(resolvePageShuffleTarget(session, tracks.map(track => ({ ...track, available: track.id === 'a' })), 'a', 1), null)
})

const categorizedTracks = [
  { id: 'a1', sourcePath: 'D:/Music/A/1.flac', available: true, category: 'album:A' },
  { id: 'a2', sourcePath: 'D:/Music/A/2.flac', available: true, category: 'album:A' },
  { id: 'b1', sourcePath: 'D:/Music/B/1.flac', available: true, category: 'album:B' },
  { id: 'b2', sourcePath: 'D:/Music/B/2.flac', available: true, category: 'album:B' },
  { id: 'c1', sourcePath: 'D:/Music/C/1.flac', available: true, category: 'album:C' },
  { id: 'c-missing', sourcePath: 'D:/Music/C/2.flac', available: false, category: 'album:C' },
]

test('shuffle-all session anchors current track, reverses cleanly, stops at head, and excludes tail on reshuffle', () => {
  const order = createShuffleSessionOrder(categorizedTracks, 'shuffle-all', {
    anchorTrackId: 'b1',
    random: () => 0.25,
  })
  assert.equal(order[0], 'b1')
  assert.deepEqual([...order].sort(), ['a1', 'a2', 'b1', 'b2', 'c1'])
  const session = { scope: 'lib', mode: 'shuffle-all' as const, order }

  assert.equal(resolvePageShuffleTarget(session, categorizedTracks, order[0], -1), null)
  const visited: string[] = [order[0]]
  while (visited.length < order.length) {
    const nextIdx = resolvePageShuffleTarget(session, categorizedTracks, visited.at(-1)!, 1)
    assert.notEqual(nextIdx, null)
    visited.push(categorizedTracks[nextIdx!].id)
  }
  assert.deepEqual(visited, order)
  assert.equal(resolvePageShuffleTarget(session, categorizedTracks, visited.at(-1)!, 1), null)

  for (let i = visited.length - 1; i > 0; i -= 1) {
    const prevIdx = resolvePageShuffleTarget(session, categorizedTracks, visited[i], -1)
    assert.equal(categorizedTracks[prevIdx!].id, visited[i - 1])
  }

  const tail = categorizedTracks.find(t => t.id === order.at(-1))!
  const reshuffled = createShuffleSessionOrder(categorizedTracks, 'shuffle-all', {
    excludeFirstSourcePath: tail.sourcePath,
    random: () => 0.999,
  })
  assert.notEqual(reshuffled[0], tail.id)
  assert.deepEqual([...reshuffled].sort(), ['a1', 'a2', 'b1', 'b2', 'c1'])
})

test('shuffle-category-order shuffles flat single-song-per-album lists without degenerating to sequential', () => {
  const singles = [
    { id: 's1', sourcePath: 'D:/Music/1.flac', available: true, category: 'album:One', folderCategory: 'folder:D:/Music' },
    { id: 's2', sourcePath: 'D:/Music/2.flac', available: true, category: 'album:Two', folderCategory: 'folder:D:/Music' },
    { id: 's3', sourcePath: 'D:/Music/3.flac', available: true, category: 'album:Three', folderCategory: 'folder:D:/Music' },
    { id: 's4', sourcePath: 'D:/Music/4.flac', available: true, category: 'album:Four', folderCategory: 'folder:D:/Music' },
  ]
  const order = createShuffleSessionOrder(singles, 'shuffle-category-order', {
    anchorTrackId: 's1',
    random: () => 0,
  })
  assert.equal(order[0], 's1')
  assert.notDeepEqual(order, ['s1', 's2', 's3', 's4'])
  assert.deepEqual([...order].sort(), ['s1', 's2', 's3', 's4'])
})

test('createCategoryShuffleOrder and resolveCategoryTrackOrder match Poweramp category modes', () => {
  const keys = ['cat-a', 'cat-b', 'cat-c']
  assert.deepEqual(
    createCategoryShuffleOrder(keys, 'shuffle-category-order', { anchorKey: 'cat-b' }),
    ['cat-b', 'cat-c', 'cat-a'],
  )
  assert.deepEqual(
    createCategoryShuffleOrder(keys, 'shuffle-category-order', { excludeFirstKey: 'cat-a' }),
    ['cat-b', 'cat-c', 'cat-a'],
  )

  const catRandom = createCategoryShuffleOrder(keys, 'shuffle-category-random', {
    anchorKey: 'cat-c',
    random: () => 0,
  })
  assert.equal(catRandom[0], 'cat-c')
  assert.deepEqual([...catRandom].sort(), keys)

  const seqInCat = resolveCategoryTrackOrder(categorizedTracks.slice(0, 4), 'shuffle-category-random', {
    anchorTrackId: 'a2',
  })
  assert.deepEqual(seqInCat, ['a1', 'a2', 'b1', 'b2'])

  const shuffledInCat = resolveCategoryTrackOrder(categorizedTracks.slice(0, 4), 'shuffle-category-order', {
    anchorTrackId: 'b1',
    random: () => 0,
  })
  assert.equal(shuffledInCat[0], 'b1')
  assert.deepEqual([...shuffledInCat].sort(), ['a1', 'a2', 'b1', 'b2'])
})

test('shuffle-category-random keeps track order inside each category and reverses across category boundaries', () => {
  const order = createShuffleSessionOrder(categorizedTracks, 'shuffle-category-random', {
    anchorTrackId: 'b2',
    random: () => 0.5,
  })
  // Anchor group B comes first in sequential order [b1, b2], followed by shuffled remaining groups.
  assert.deepEqual(order.slice(0, 2), ['b1', 'b2'])
  assert.deepEqual([...order].sort(), ['a1', 'a2', 'b1', 'b2', 'c1'])
  const aPos = order.indexOf('a1')
  assert.equal(order[aPos + 1], 'a2')

  const session = { scope: 'lib', mode: 'shuffle-category-random' as const, order }
  // At b2 (inside anchor group), prev returns b1; next moves to the first track of the next random group; prev goes back to b2.
  assert.equal(categorizedTracks[resolvePageShuffleTarget(session, categorizedTracks, 'b2', -1)!].id, 'b1')
  const nextGroupFirstIdx = resolvePageShuffleTarget(session, categorizedTracks, 'b2', 1)!
  assert.equal(categorizedTracks[resolvePageShuffleTarget(session, categorizedTracks, categorizedTracks[nextGroupFirstIdx].id, -1)!].id, 'b2')
})

test('single track and empty track edges behave cleanly across all shuffle modes', () => {
  const single = [categorizedTracks[0]]
  for (const mode of ['shuffle-all', 'shuffle-category-order', 'shuffle-category-random', 'shuffle-songs-and-categories'] as const) {
    assert.deepEqual(createShuffleSessionOrder([], mode), [])
    assert.deepEqual(createShuffleSessionOrder([categorizedTracks[5]], mode), [])
    assert.deepEqual(createShuffleSessionOrder(single, mode, { anchorTrackId: 'a1' }), ['a1'])
    assert.deepEqual(createShuffleSessionOrder(single, mode, { excludeFirstSourcePath: single[0].sourcePath }), ['a1'])
  }
})

test('shuffle-songs-and-categories shuffles both categories and tracks within each category', () => {
  const order = createShuffleSessionOrder(categorizedTracks, 'shuffle-songs-and-categories', {
    anchorTrackId: 'a2',
    random: () => 0,
  })
  // Anchor group A leads starting at a2, followed by shuffled groups with shuffled tracks inside.
  assert.deepEqual(order.slice(0, 2), ['a2', 'a1'])
  assert.deepEqual([...order].sort(), ['a1', 'a2', 'b1', 'b2', 'c1'])

  const reshuffled = createShuffleSessionOrder(categorizedTracks, 'shuffle-songs-and-categories', {
    excludeFirstSourcePath: categorizedTracks[0].sourcePath,
    random: () => 0,
  })
  assert.notEqual(reshuffled[0], 'a1')
  assert.deepEqual([...reshuffled].sort(), ['a1', 'a2', 'b1', 'b2', 'c1'])

  const singles = [
    { id: 's1', sourcePath: 'D:/Music/1.flac', available: true, category: 'album:One', folderCategory: 'folder:D:/Music' },
    { id: 's2', sourcePath: 'D:/Music/2.flac', available: true, category: 'album:Two', folderCategory: 'folder:D:/Music' },
    { id: 's3', sourcePath: 'D:/Music/3.flac', available: true, category: 'album:Three', folderCategory: 'folder:D:/Music' },
  ]
  const flatSingleOrder = createShuffleSessionOrder(singles, 'shuffle-songs-and-categories', {
    anchorTrackId: 's1',
    random: () => 0,
  })
  assert.equal(flatSingleOrder[0], 's1')
  assert.notDeepEqual(flatSingleOrder, ['s1', 's2', 's3'])

  const catOrder = createCategoryShuffleOrder(['cat-a', 'cat-b', 'cat-c'], 'shuffle-songs-and-categories', {
    anchorKey: 'cat-b',
    random: () => 0,
  })
  assert.equal(catOrder[0], 'cat-b')
  assert.deepEqual([...catOrder].sort(), ['cat-a', 'cat-b', 'cat-c'])

  const catTracks = resolveCategoryTrackOrder(categorizedTracks.slice(0, 4), 'shuffle-songs-and-categories', {
    anchorTrackId: 'a2',
    random: () => 0,
  })
  assert.equal(catTracks[0], 'a2')
  assert.deepEqual([...catTracks].sort(), ['a1', 'a2', 'b1', 'b2'])
})

test('createFlatCategoryShuffleOrder flattens across categories, deduplicates by id and path, preserves scope, anchors, and avoids repeating tail', () => {
  const entries = [
    { trackId: 'c1', sourcePath: '/c/1.flac', categoryKey: 'cat-c', scope: 'm3u8:c' },
    { trackId: 'c2', sourcePath: '/c/2.flac', categoryKey: 'cat-c', scope: 'm3u8:c' },
    { trackId: 'd1', sourcePath: '/d/1.flac', categoryKey: 'cat-d', scope: 'm3u8:d' },
    { trackId: 'c2', sourcePath: '/c/2.flac', categoryKey: 'cat-d', scope: 'm3u8:d' },
    { trackId: 'c2-alias', sourcePath: '\\c\\2.flac', categoryKey: '__library__', scope: 'folder:c' },
    { trackId: 'e1', sourcePath: '/e/1.flac', categoryKey: 'cat-e', scope: 'm3u8:e' },
  ]
  const anchored = createFlatCategoryShuffleOrder(entries, {
    anchorTrackId: 'c1',
    random: () => 0,
  })
  assert.equal(anchored.length, 4)
  assert.equal(anchored[0].trackId, 'c1')
  assert.equal(anchored[0].scope, 'm3u8:c')
  assert.equal(anchored.find((e) => e.trackId === 'c2')?.categoryKey, 'cat-c')
  assert.equal(anchored.some((e) => e.trackId === 'c2-alias'), false)

  const reshuffled = createFlatCategoryShuffleOrder(entries, {
    excludeFirstSourcePath: '/d/1.flac',
    random: () => 0,
  })
  assert.equal(reshuffled.length, 4)
  assert.notEqual(reshuffled[0].sourcePath, '/d/1.flac')
})

test('resolvePageShuffleTarget reuses prebuilt indexById map and skips unavailable entries', () => {
  const tracks = [
    { id: 't1', sourcePath: '/a/1.flac', available: true },
    { id: 't2', sourcePath: '/a/2.flac', available: false },
    { id: 't3', sourcePath: '/a/3.flac', available: true },
  ]
  const session = { scope: 's', mode: 'shuffle-category-random' as const, order: ['t1', 't2', 't3'] }
  const indexById = new Map(tracks.map((track, index) => [track.id, index]))
  assert.equal(resolvePageShuffleTarget(session, tracks, 't1', 1, indexById), 2)
  assert.equal(resolvePageShuffleTarget(session, tracks, 't3', -1, indexById), 0)
  assert.equal(resolvePageShuffleTarget(session, tracks, 't1', -1, indexById), null)
})

test('createCategoryShuffleOrder exhausts all albums within the same parent group before switching artists', () => {
  const keys = ['artistA\0alb1', 'artistA\0alb2', 'artistA\0alb3', 'artistB\0alb1', 'artistB\0alb2', 'artistC\0alb1']
  const groupMap = new Map(keys.map((key) => [key, key.split('\0')[0]]))
  const anchored = createCategoryShuffleOrder(keys, 'shuffle-category-random', {
    anchorKey: 'artistA\0alb2',
    groupKeyByCategory: groupMap,
    random: () => 0.99,
  })
  assert.equal(anchored[0], 'artistA\0alb2')
  assert.deepEqual(anchored.slice(0, 3).map((k) => groupMap.get(k)), ['artistA', 'artistA', 'artistA'])
  assert.equal(new Set(anchored.slice(3, 5).map((k) => groupMap.get(k))).size, 1)

  const wrapped = createCategoryShuffleOrder(keys, 'shuffle-songs-and-categories', {
    excludeFirstKey: 'artistA\0alb1',
    groupKeyByCategory: groupMap,
    random: () => 0,
  })
  assert.notEqual(groupMap.get(wrapped[0]), 'artistA')
  assert.equal(wrapped.length, 6)
})
