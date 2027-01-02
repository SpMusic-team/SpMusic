import { normalizeAudioSourcePath } from './playlistTrackSummary'
import type { AllSongsItem, PlaylistLibraryViewModel } from './playerUiViewModel'
import { folderSelectionPath, isDirectorySelected } from './folderSelection'

const folderCollator = new Intl.Collator('zh-CN', { numeric: true })
let externalLocations = new Map<string,string>()
export function setExternalLocations(locations:Map<string,string>) {
  externalLocations=locations
}
export function displayLocation(path:string) {
  return externalLocations.get(normalizeAudioSourcePath(path)) ?? path
}

export function sortedFolderSongs(songs: readonly AllSongsItem[], query: string) {
  const matches = query
    ? songs.filter(({ track }) => `${track.title} ${track.artist} ${track.album}`.toLocaleLowerCase().includes(query))
    : [...songs]
  return matches.sort((a, b) => folderCollator.compare(a.track.title, b.track.title))
}

export function folderPath(path: string): string {
  const normalized = normalizeAudioSourcePath(path)
  return normalized.replace(/\/+$/, '') || '/'
}

export function parentFolder(path: string): string {
  const normalized = folderPath(displayLocation(path))
  const index = normalized.lastIndexOf('/')
  return index <= 0 ? '/' : normalized.slice(0, index)
}

export function folderName(path: string): string {
  const normalized = folderPath(path)
  return normalized.slice(normalized.lastIndexOf('/') + 1) || normalized
}

export function insideFolder(path: string, directory: string): boolean {
  const root = folderPath(directory)
  const normalized = folderPath(displayLocation(path))
  return normalized === root || normalized.startsWith(root === '/' ? '/' : `${root}/`)
}

export type FolderHierarchyEntry = {
  path: string
  name: string
  parentName: string
  songs: readonly AllSongsItem[]
  status: 'loading' | 'ready' | 'error'
  error?: string
  complete: boolean
}

export function folderRootSongs(root: NonNullable<PlaylistLibraryViewModel['folderRoots']>[number] | undefined, songs: readonly AllSongsItem[]): readonly AllSongsItem[] {
  if (!root) return []
  if (!root.selection) return songs.filter(song => insideFolder(song.sourcePath, root.path))
  const base = folderSelectionPath(root.path)
  return songs.filter(song => {
    const path = folderSelectionPath(song.sourcePath)
    if (!path.startsWith(`${base}/`)) return false
    const relative = path.slice(base.length + 1)
    return !root.selection || isDirectorySelected(root.selection, relative.includes('/') ? relative.slice(0, relative.lastIndexOf('/')) : '')
  })
}

export function folderEntries(roots: NonNullable<PlaylistLibraryViewModel['folderRoots']>, songs: readonly AllSongsItem[], location: PlaylistLibraryViewModel['folderLocation']): FolderHierarchyEntry[] {
  const root = roots.find(item => folderPath(item.path) === folderPath(location?.rootPath ?? ''))
  const groups = new Map<string, AllSongsItem[]>()
  if (!location) {
    for (const owner of roots) {
      const path = folderPath(owner.path)
      if (groups.has(path)) continue
      const seen = new Set<string>()
      groups.set(path, folderRootSongs(owner, songs).filter(item => {
        const key = folderPath(item.sourcePath)
        if (!insideFolder(key, path) || seen.has(key)) return false
        seen.add(key)
        return true
      }))
    }
  } else if (root) {
    const current = folderPath(location.directoryPath)
    const prefix = current === '/' ? '/' : current + '/'
    // Bucket descendants by their first segment, preserving scan order within each child.
    const childGroup = (directory: string) => {
      if (directory === current || !directory.startsWith(prefix)) return
      const end = directory.indexOf('/', prefix.length)
      const path = end < 0 ? directory : directory.slice(0, end)
      const group = groups.get(path) ?? []
      groups.set(path, group)
      return group
    }
    root.directoryPaths?.forEach(path => childGroup(folderPath(path)))
    const seen = new Set<string>()
    for (const song of folderRootSongs(root, songs)) {
      const key = folderPath(song.sourcePath)
      if (seen.has(key)) continue
      seen.add(key)
      childGroup(parentFolder(key))?.push(song)
    }
  }
  return [...groups].map(([path, directorySongs]) => {
    const owner = location ? root : roots.find(item => folderPath(item.path) === path)
    const complete = owner?.directoryPaths !== undefined
    return { path, name: !location && owner?.label || folderName(path), parentName: folderName(parentFolder(path)),
      songs: directorySongs, status: owner?.status ?? 'loading', error: owner?.error, complete }
  }).filter(directory => !(directory.status === 'ready' && directory.complete && !directory.songs.length))
    .sort((a, b) => folderCollator.compare(a.name, b.name))
}

// Both selected root and directory own projection/cache identity.
export function folderNavigationKey(rootPath: string, directoryPath: string): string {
  return JSON.stringify([folderPath(rootPath), folderPath(directoryPath)])
}

// Group the selected library union by immediate parent, never by scan root.
export function flatFolderEntries(songs: readonly AllSongsItem[]): FolderHierarchyEntry[] {
  const groups = new Map<string, AllSongsItem[]>()
  const seen = new Set<string>()
  for (const song of songs) {
    const key = folderPath(song.sourcePath)
    if (seen.has(key)) continue
    seen.add(key)
    const path = parentFolder(song.sourcePath)
    const group = groups.get(path) ?? []
    group.push(song)
    groups.set(path, group)
  }
  return [...groups].map(([path, songs]) => ({
    path,
    name: folderName(path),
    parentName: folderName(parentFolder(path)),
    songs,
    status: 'ready' as const,
    complete: true,
  }))
}
