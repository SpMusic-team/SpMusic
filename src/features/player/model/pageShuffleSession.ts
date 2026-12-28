import type { ShuffleMode } from './playbackModes'

export type ActiveShuffleMode = Exclude<ShuffleMode, 'none'>

export type ShuffleTrack = Readonly<{
  id: string
  sourcePath: string
  available: boolean
  category?: string
  folderCategory?: string
}>

export type PageShuffleSession = Readonly<{
  scope: string
  mode?: ActiveShuffleMode
  order: readonly string[]
}>

export type CategoryShuffleSession = {
  mode: ActiveShuffleMode
  categoryOrder: readonly string[]
  trackOrdersByCategory: Map<string, readonly string[]>
  pendingNextRound?: CategoryShuffleSession
}

export type FlatCategoryTrackEntry = Readonly<{
  trackId: string
  sourcePath: string
  categoryKey: string
  scope?: string
}>

export type GlobalFlatShuffleSession = Readonly<{
  contextSignature: string
  entries: readonly FlatCategoryTrackEntry[]
}>

function normalizeShufflePath(path: string): string {
  return path.replaceAll('\\', '/')
}

function fisherYates<T>(items: readonly T[], random: () => number): T[] {
  const result = [...items]
  for (let index = result.length - 1; index > 0; index -= 1) {
    const target = Math.floor(random() * (index + 1))
    ;[result[index], result[target]] = [result[target], result[index]]
  }
  return result
}

function groupByCategory(
  tracks: readonly ShuffleTrack[],
  selectKey: (track: ShuffleTrack) => string = (track) => track.category ?? '',
): Array<{ key: string; tracks: ShuffleTrack[] }> {
  const groups: Array<{ key: string; tracks: ShuffleTrack[] }> = []
  const byKey = new Map<string, { key: string; tracks: ShuffleTrack[] }>()
  for (const track of tracks) {
    const key = selectKey(track)
    let group = byKey.get(key)
    if (!group) {
      group = { key, tracks: [] }
      byKey.set(key, group)
      groups.push(group)
    }
    group.tracks.push(track)
  }
  return groups
}

// Keep the display queue intact; only this runtime traversal is randomized.
export function createPageShuffleOrder(tracks: readonly ShuffleTrack[], currentPath?: string,
  random: () => number = Math.random): string[] {
  const candidates = tracks.filter((track) => track.available)
  const order = fisherYates(candidates, random)
  const normalizedCurrent = currentPath ? normalizeShufflePath(currentPath) : undefined
  const first = order.findIndex((track) => normalizeShufflePath(track.sourcePath) !== normalizedCurrent)
  if (first > 0) [order[0], order[first]] = [order[first], order[0]]
  return order.map((track) => track.id)
}

export function createShuffleSessionOrder(
  tracks: readonly ShuffleTrack[],
  mode: ActiveShuffleMode,
  options?: {
    anchorTrackId?: string
    excludeFirstSourcePath?: string
    singleCategory?: boolean
    random?: () => number
  },
): string[] {
  const random = options?.random ?? Math.random
  const available = tracks.filter((track) => track.available)
  if (!available.length) return []

  const anchorTrackId = options?.anchorTrackId
  const byId = new Map(available.map((track) => [track.id, track]))

  // Poweramp §12.4: in flat views without a parent category (All Songs / single list),
  // SHUFFLE_SONGS (shuffle-category-order) shuffles all tracks flatly instead of splitting by sub-album.
  if (mode === 'shuffle-all' || mode === 'shuffle-category-order') {
    if (anchorTrackId && byId.has(anchorTrackId)) {
      const rest = available.filter((track) => track.id !== anchorTrackId)
      return [anchorTrackId, ...fisherYates(rest, random).map((track) => track.id)]
    }
    return createPageShuffleOrder(available, options?.excludeFirstSourcePath, random)
  }

  // shuffle-category-random: shuffle categories, play tracks inside each category in order.
  if (options?.singleCategory) {
    return available.map((track) => track.id)
  }

  const primaryGroups = groupByCategory(available, (track) => track.category ?? '')
  const groups = primaryGroups.length >= 2
    ? primaryGroups
    : (() => {
        const folderGroups = groupByCategory(available, (track) => track.folderCategory ?? track.category ?? '')
        return folderGroups.length >= 2 ? folderGroups : primaryGroups
      })()

  if (mode === 'shuffle-songs-and-categories') {
    if (groups.length < 2) {
      if (anchorTrackId && byId.has(anchorTrackId)) {
        const rest = available.filter((track) => track.id !== anchorTrackId)
        return [anchorTrackId, ...fisherYates(rest, random).map((track) => track.id)]
      }
      return createPageShuffleOrder(available, options?.excludeFirstSourcePath, random)
    }

    const anchorGroupIndex = anchorTrackId
      ? groups.findIndex((group) => group.tracks.some((track) => track.id === anchorTrackId))
      : -1
    if (anchorGroupIndex >= 0) {
      const anchorGroup = groups[anchorGroupIndex]
      const anchorRest = anchorGroup.tracks.filter((track) => track.id !== anchorTrackId)
      const anchorTracks = [byId.get(anchorTrackId!)!, ...fisherYates(anchorRest, random)]
      const otherGroups = fisherYates(groups.filter((_, index) => index !== anchorGroupIndex), random)
      return [
        ...anchorTracks.map((track) => track.id),
        ...otherGroups.flatMap((group) => fisherYates(group.tracks, random).map((track) => track.id)),
      ]
    }

    const shuffledGroups = fisherYates(groups, random).map((group) => fisherYates(group.tracks, random))
    if (options?.excludeFirstSourcePath && shuffledGroups.length > 1) {
      const normalizedExclude = normalizeShufflePath(options.excludeFirstSourcePath)
      const firstCandidate = shuffledGroups[0]?.[0]
      if (firstCandidate && normalizeShufflePath(firstCandidate.sourcePath) === normalizedExclude) {
        const swapGroupIndex = shuffledGroups.findIndex((group) => {
          const head = group[0]
          return head && normalizeShufflePath(head.sourcePath) !== normalizedExclude
        })
        if (swapGroupIndex > 0) {
          ;[shuffledGroups[0], shuffledGroups[swapGroupIndex]] = [shuffledGroups[swapGroupIndex], shuffledGroups[0]]
        } else if ((shuffledGroups[0]?.length ?? 0) > 1) {
          const swapTrackIndex = shuffledGroups[0].findIndex((t) => normalizeShufflePath(t.sourcePath) !== normalizedExclude)
          if (swapTrackIndex > 0) {
            ;[shuffledGroups[0][0], shuffledGroups[0][swapTrackIndex]] = [shuffledGroups[0][swapTrackIndex], shuffledGroups[0][0]]
          }
        }
      }
    }
    return shuffledGroups.flatMap((group) => group.map((track) => track.id))
  }

  const anchorGroupIndex = anchorTrackId
    ? groups.findIndex((group) => group.tracks.some((track) => track.id === anchorTrackId))
    : -1
  if (anchorGroupIndex >= 0) {
    const anchorGroup = groups[anchorGroupIndex]
    const otherGroups = groups.filter((_, index) => index !== anchorGroupIndex)
    const orderedGroups = [anchorGroup, ...fisherYates(otherGroups, random)]
    return orderedGroups.flatMap((group) => group.tracks.map((track) => track.id))
  }

  const shuffledGroups = fisherYates(groups, random)
  if (options?.excludeFirstSourcePath && shuffledGroups.length > 1) {
    const normalizedExclude = normalizeShufflePath(options.excludeFirstSourcePath)
    const firstCandidate = shuffledGroups[0]?.tracks[0]
    if (firstCandidate && normalizeShufflePath(firstCandidate.sourcePath) === normalizedExclude) {
      const swapGroupIndex = shuffledGroups.findIndex((group) => {
        const head = group.tracks[0]
        return head && normalizeShufflePath(head.sourcePath) !== normalizedExclude
      })
      if (swapGroupIndex > 0) {
        ;[shuffledGroups[0], shuffledGroups[swapGroupIndex]] = [shuffledGroups[swapGroupIndex], shuffledGroups[0]]
      }
    }
  }
  return shuffledGroups.flatMap((group) => group.tracks.map((track) => track.id))
}

export function createCategoryShuffleOrder(
  categoryKeys: readonly string[],
  mode: ActiveShuffleMode,
  options?: {
    anchorKey?: string
    excludeFirstKey?: string
    groupKeyByCategory?: ReadonlyMap<string, string>
    random?: () => number
  },
): string[] {
  const uniqueKeys = [...new Set(categoryKeys)]
  if (!uniqueKeys.length) return []
  const random = options?.random ?? Math.random
  const anchorKey = options?.anchorKey

  if (mode === 'shuffle-category-order') {
    const anchorIndex = anchorKey ? uniqueKeys.indexOf(anchorKey) : -1
    if (anchorIndex >= 0) {
      return [...uniqueKeys.slice(anchorIndex), ...uniqueKeys.slice(0, anchorIndex)]
    }
    const order = [...uniqueKeys]
    if (options?.excludeFirstKey && order.length > 1 && order[0] === options.excludeFirstKey) {
      order.push(order.shift()!)
    }
    return order
  }

  const groupMap = options?.groupKeyByCategory
  if (groupMap && groupMap.size > 0) {
    const groups: Array<{ groupKey: string; keys: string[] }> = []
    const byGroup = new Map<string, { groupKey: string; keys: string[] }>()
    for (const key of uniqueKeys) {
      const groupKey = groupMap.get(key) ?? key
      let group = byGroup.get(groupKey)
      if (!group) {
        group = { groupKey, keys: [] }
        byGroup.set(groupKey, group)
        groups.push(group)
      }
      group.keys.push(key)
    }
    if (anchorKey && uniqueKeys.includes(anchorKey)) {
      const anchorGroupKey = groupMap.get(anchorKey) ?? anchorKey
      const anchorGroup = byGroup.get(anchorGroupKey)!
      const anchorRest = anchorGroup.keys.filter((key) => key !== anchorKey)
      const firstKeys = [anchorKey, ...fisherYates(anchorRest, random)]
      const otherGroups = fisherYates(groups.filter((group) => group !== anchorGroup), random)
      return [
        ...firstKeys,
        ...otherGroups.flatMap((group) => fisherYates(group.keys, random)),
      ]
    }
    const shuffledGroups = fisherYates(groups, random).map((group) => ({
      groupKey: group.groupKey,
      keys: fisherYates(group.keys, random),
    }))
    const excludeFirstKey = options?.excludeFirstKey
    if (excludeFirstKey) {
      const excludeGroupKey = groupMap.get(excludeFirstKey) ?? excludeFirstKey
      if (shuffledGroups.length > 1 && shuffledGroups[0].groupKey === excludeGroupKey) {
        const swapIndex = shuffledGroups.findIndex((group) => group.groupKey !== excludeGroupKey)
        if (swapIndex > 0) [shuffledGroups[0], shuffledGroups[swapIndex]] = [shuffledGroups[swapIndex], shuffledGroups[0]]
      } else if (shuffledGroups.length === 1 && shuffledGroups[0].keys.length > 1 && shuffledGroups[0].keys[0] === excludeFirstKey) {
        const keys = shuffledGroups[0].keys
        const swapIndex = keys.findIndex((key) => key !== excludeFirstKey)
        if (swapIndex > 0) [keys[0], keys[swapIndex]] = [keys[swapIndex], keys[0]]
      }
    }
    return shuffledGroups.flatMap((group) => group.keys)
  }

  if (anchorKey && uniqueKeys.includes(anchorKey)) {
    const rest = uniqueKeys.filter((key) => key !== anchorKey)
    return [anchorKey, ...fisherYates(rest, random)]
  }
  const order = fisherYates(uniqueKeys, random)
  if (options?.excludeFirstKey && order.length > 1 && order[0] === options.excludeFirstKey) {
    const swapIndex = order.findIndex((key) => key !== options.excludeFirstKey)
    if (swapIndex > 0) [order[0], order[swapIndex]] = [order[swapIndex], order[0]]
  }
  return order
}

export function createFlatCategoryShuffleOrder(
  entries: readonly FlatCategoryTrackEntry[],
  options?: {
    anchorTrackId?: string
    excludeFirstSourcePath?: string
    random?: () => number
  },
): FlatCategoryTrackEntry[] {
  const unique: FlatCategoryTrackEntry[] = []
  const seenIds = new Set<string>()
  const seenPaths = new Set<string>()
  for (const entry of entries) {
    const normalizedPath = normalizeShufflePath(entry.sourcePath)
    if (seenIds.has(entry.trackId) || seenPaths.has(normalizedPath)) continue
    seenIds.add(entry.trackId)
    seenPaths.add(normalizedPath)
    unique.push(entry)
  }
  if (!unique.length) return []
  const random = options?.random ?? Math.random
  const anchorTrackId = options?.anchorTrackId
  if (anchorTrackId) {
    const anchorEntry = unique.find((entry) => entry.trackId === anchorTrackId)
    if (anchorEntry) {
      const rest = unique.filter((entry) => entry.trackId !== anchorTrackId)
      return [anchorEntry, ...fisherYates(rest, random)]
    }
  }
  const order = fisherYates(unique, random)
  if (options?.excludeFirstSourcePath && order.length > 1) {
    const normalizedExclude = normalizeShufflePath(options.excludeFirstSourcePath)
    if (normalizeShufflePath(order[0].sourcePath) === normalizedExclude) {
      const swapIndex = order.findIndex((entry) => normalizeShufflePath(entry.sourcePath) !== normalizedExclude)
      if (swapIndex > 0) [order[0], order[swapIndex]] = [order[swapIndex], order[0]]
    }
  }
  return order
}

export function resolveCategoryTrackOrder(
  tracks: readonly ShuffleTrack[],
  mode: ActiveShuffleMode,
  options?: {
    anchorTrackId?: string
    excludeFirstSourcePath?: string
    random?: () => number
  },
): string[] {
  if (mode === 'shuffle-category-random') {
    return tracks.filter((track) => track.available).map((track) => track.id)
  }
  return createShuffleSessionOrder(tracks, 'shuffle-all', options)
}

// A shuffle round has immutable order. Drag preparation and both sides of
// the prefetch window can share the same positions until the next round.
const shufflePositions = new WeakMap<readonly (string | FlatCategoryTrackEntry)[], Map<string, number>>()

export function shufflePosition(order: readonly (string | FlatCategoryTrackEntry)[], trackId: string): number {
  let positions = shufflePositions.get(order)
  if (!positions) {
    positions = new Map()
    for (let i = 0; i < order.length; i++) {
      const entry = order[i]
      const id = typeof entry === 'string' ? entry : entry.trackId
      if (!positions.has(id)) positions.set(id, i)
    }
    shufflePositions.set(order, positions)
  }
  return positions.get(trackId) ?? -1
}

export function resolvePageShuffleTarget(session: PageShuffleSession, tracks: readonly ShuffleTrack[],
  currentId: string, direction: -1 | 1, indexById?: ReadonlyMap<string, number>): number | null {
  const current = shufflePosition(session.order, currentId)
  if (current < 0) return null
  const indexes = indexById ?? new Map(tracks.map((track, index) => [track.id, index]))
  for (let position = current + direction; position >= 0 && position < session.order.length; position += direction) {
    const index = indexes.get(session.order[position])
    if (index !== undefined && tracks[index]?.available) return index
  }
  return null
}
