const domains = [
  'custom-playlists', 'playlist.aliases', 'library-added-times',
  'track-ratings', 'most-played', 'recently-played', 'bookmarks', 'library-queue',
  'song-manual-order', 'library.positions', 'player.session', 'player.session.position',
] as const

export type RehearsalReport = {
  ticket?: string
  folder: string
  matchedRatings: number
  unresolvedRatings: number
  unavailableRoots: number
  historyRounds: number
  playCount: number
}

// Preserve the raw payload, including whitespace and unknown fields. A failed read
// must abort the export instead of masquerading as a missing key.
export function captureLibraryStorage(storage: Pick<Storage, 'getItem'>): Record<string, string | null> {
  const snapshot: Record<string, string | null> = {}
  for (const domain of domains) {
    const key = 'spmusic.' + domain + '.v1'
    try {
      snapshot[key] = storage.getItem(key)
    } catch {
      throw new Error('无法读取 ' + key + '，已停止备份')
    }
  }
  return snapshot
}

// An absent playlist or queue is different from an intentionally empty one.
// Only restore a checkpoint together with its original full session.
export function restoreMissingStorage(storage: Pick<Storage, 'getItem' | 'setItem'>, snapshot: Record<string, string | null>) {
  const existing = captureLibraryStorage(storage)
  const session = 'spmusic.player.session.v1'
  const position = 'spmusic.player.session.position.v1'
  const keys = Object.keys(existing)
  if (keys.some(key => !Object.hasOwn(snapshot, key) || (snapshot[key] !== null && typeof snapshot[key] !== 'string'))) {
    throw new Error('本地存储备份不完整')
  }
  let restored = 0
  for (const key of keys) {
    const raw = snapshot[key]
    if (raw === null || storage.getItem(key) !== null) continue
    if (key === session && existing[position] !== null) continue
    if (key === position && (snapshot[session] === null || storage.getItem(session) !== snapshot[session])) continue
    try {
      storage.setItem(key, raw)
      restored++
    } catch {
      throw new Error(`已恢复 ${restored} 项，写入 ${key} 失败，检查剩余空间后可重试`)
    }
  }
  return restored
}
