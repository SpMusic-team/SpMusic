export const DEFAULT_PLAYLIST_NAME_PREFIX = '播放列表'

/** Returns the first “播放列表 N” (N ≥ 1) whose trimmed name is not already used. */
export function nextDefaultPlaylistName(existingNames: Iterable<string>): string {
  const taken = new Set<string>()
  for (const name of existingNames) taken.add(name.trim())
  for (let index = 1; ; index += 1) {
    const candidate = `${DEFAULT_PLAYLIST_NAME_PREFIX} ${index}`
    if (!taken.has(candidate)) return candidate
  }
}
