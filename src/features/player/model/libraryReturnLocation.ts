import { albumEntries } from './albumLibrary'
import { artistAlbums, artistEntries, type ArtistLocation, type ContributorCategoryId } from './artistLibrary'
import { folderPath, insideFolder, parentFolder } from './folderHierarchy'
import { genreAlbums, genreEntries, type GenreLocation } from './genreLibrary'
import type { MediaLibraryRoute } from './mediaLibraryCategories'
import type { AllSongsItem } from './playerUiViewModel'
import { yearAlbums, yearEffectiveYears, yearEntries, type YearLocation } from './yearLibrary'

export type FolderLocation = { rootPath: string; directoryPath: string } | null

export type LibraryReturnLocations = Readonly<{
  albumLocation: string | null
  artistLocation: ArtistLocation
  albumArtistLocation: ArtistLocation
  composerLocation: ArtistLocation
  genreLocation: GenreLocation
  yearLocation: YearLocation
  flatFolderLocation: FolderLocation
  folderLocation: FolderLocation
}>

export type LibraryReturnLocationUpdate =
  | { categoryId: ContributorCategoryId; location: ArtistLocation }
  | { categoryId: 'album'; location: string }
  | { categoryId: 'genre'; location: GenreLocation }
  | { categoryId: 'year'; location: YearLocation }
  | { categoryId: 'folder' | 'folders'; location: { rootPath: string; directoryPath: string } }

function matchesSongPath(song: AllSongsItem, currentPath: string): boolean {
  return song.key === currentPath
}

function resolveContributorReturnLocation(
  categoryId: ContributorCategoryId,
  location: ArtistLocation,
  currentPath: string,
  songs: readonly AllSongsItem[],
): LibraryReturnLocationUpdate | null {
  if (!location) return null
  const contributors = artistEntries(songs, categoryId)
  const matching = contributors.filter((entry) => entry.songs.some((song) => matchesSongPath(song, currentPath)))
  if (!matching.length) return null
  const currentMatches = matching.find((entry) => entry.key === location.artistKey)
  const targetContributor = currentMatches ?? matching[0]

  if (location.view === 'album') {
    const albums = artistAlbums(targetContributor)
    const matchingAlbums = albums.filter((entry) => entry.songs.some((song) => matchesSongPath(song, currentPath)))
    const currentAlbumMatches = matchingAlbums.find((entry) => entry.key === location.albumKey)
    const targetAlbum = currentAlbumMatches ?? matchingAlbums[0]
    const nextLocation: ArtistLocation = targetAlbum
      ? { artistKey: targetContributor.key, view: 'album', albumKey: targetAlbum.key }
      : { artistKey: targetContributor.key, view: 'albums' }
    if (
      nextLocation.artistKey === location.artistKey
      && nextLocation.view === location.view
      && (nextLocation.view !== 'album' || nextLocation.albumKey === location.albumKey)
    ) {
      return null
    }
    return { categoryId, location: nextLocation }
  }

  if (targetContributor.key === location.artistKey) return null
  return { categoryId, location: { artistKey: targetContributor.key, view: location.view } }
}

function resolveFolderReturnLocation(
  categoryId: 'folder' | 'folders',
  location: FolderLocation,
  currentPath: string,
  activeFolderPaths: readonly string[],
): LibraryReturnLocationUpdate | null {
  if (!location) return null
  const rootPath = [...activeFolderPaths]
    .filter((root) => insideFolder(currentPath, root))
    .sort((left, right) => right.length - left.length)[0]
  if (!rootPath) return null
  const directoryPath = parentFolder(currentPath)
  if (
    folderPath(rootPath) === folderPath(location.rootPath)
    && folderPath(directoryPath) === folderPath(location.directoryPath)
  ) {
    return null
  }
  return { categoryId, location: { rootPath, directoryPath } }
}

export function resolveLibraryReturnLocation(params: {
  route: MediaLibraryRoute
  currentPath: string | null
  songs: readonly AllSongsItem[]
  activeFolderPaths: readonly string[]
  locations: LibraryReturnLocations
}): LibraryReturnLocationUpdate | null {
  const { route, currentPath, songs, activeFolderPaths, locations } = params
  if (route.view !== 'category' || !currentPath) return null

  switch (route.categoryId) {
    case 'artist':
      return resolveContributorReturnLocation('artist', locations.artistLocation, currentPath, songs)
    case 'album-artist':
      return resolveContributorReturnLocation('album-artist', locations.albumArtistLocation, currentPath, songs)
    case 'composer':
      return resolveContributorReturnLocation('composer', locations.composerLocation, currentPath, songs)
    case 'album': {
      const currentKey = locations.albumLocation
      if (!currentKey) return null
      const matching = albumEntries(songs).filter((entry) => entry.songs.some((song) => matchesSongPath(song, currentPath)))
      if (!matching.length || matching.some((entry) => entry.key === currentKey)) return null
      return { categoryId: 'album', location: matching[0].key }
    }
    case 'genre': {
      const current = locations.genreLocation
      if (!current) return null
      const matching = genreEntries(songs).filter((entry) => entry.songs.some((song) => matchesSongPath(song, currentPath)))
      if (!matching.length) return null
      const targetGenre = matching.find((entry) => entry.key === current.genreKey) ?? matching[0]
      if (current.view === 'album') {
        const albums = genreAlbums(targetGenre).filter((entry) => entry.songs.some((song) => matchesSongPath(song, currentPath)))
        const targetAlbum = albums.find((entry) => entry.key === current.albumKey) ?? albums[0]
        const next: GenreLocation = targetAlbum
          ? { genreKey: targetGenre.key, view: 'album', albumKey: targetAlbum.key }
          : { genreKey: targetGenre.key, view: 'albums' }
        if (
          next.genreKey === current.genreKey
          && next.view === current.view
          && (next.view !== 'album' || next.albumKey === current.albumKey)
        ) {
          return null
        }
        return { categoryId: 'genre', location: next }
      }
      if (targetGenre.key === current.genreKey) return null
      return { categoryId: 'genre', location: { genreKey: targetGenre.key, view: current.view } }
    }
    case 'year': {
      const current = locations.yearLocation
      if (!current) return null
      const allAlbums = albumEntries(songs)
      const years = yearEntries(songs, yearEffectiveYears(songs, allAlbums))
      const matching = years.filter((entry) => entry.songs.some((song) => matchesSongPath(song, currentPath)))
      if (!matching.length) return null
      const targetYear = matching.find((entry) => entry.year === current.year) ?? matching[0]
      if (current.view === 'album') {
        const albums = yearAlbums(allAlbums, targetYear.year).filter((entry) => entry.songs.some((song) => matchesSongPath(song, currentPath)))
        const targetAlbum = albums.find((entry) => entry.key === current.albumKey) ?? albums[0]
        const next: YearLocation = targetAlbum
          ? { year: targetYear.year, view: 'album', albumKey: targetAlbum.key }
          : { year: targetYear.year, view: 'albums' }
        if (
          next.year === current.year
          && next.view === current.view
          && (next.view !== 'album' || next.albumKey === current.albumKey)
        ) {
          return null
        }
        return { categoryId: 'year', location: next }
      }
      if (targetYear.year === current.year) return null
      return { categoryId: 'year', location: { year: targetYear.year, view: current.view } }
    }
    case 'folder':
      return resolveFolderReturnLocation('folder', locations.flatFolderLocation, currentPath, activeFolderPaths)
    case 'folders':
      return resolveFolderReturnLocation('folders', locations.folderLocation, currentPath, activeFolderPaths)
    default:
      return null
  }
}
