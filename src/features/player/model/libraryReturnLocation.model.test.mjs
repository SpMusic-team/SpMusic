import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import ts from 'typescript'

const moduleCache = new Map()
async function loadModelUrl(relativePath) {
  if (moduleCache.has(relativePath)) return moduleCache.get(relativePath)
  const source = await readFile(new URL(relativePath, import.meta.url), 'utf8')
  let compiled = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext },
  }).outputText
  const matches = [...compiled.matchAll(/from\s+(['"])(\.\/[^'"]+)\1/g)]
  for (const match of matches) {
    const depPath = match[2].endsWith('.ts') ? match[2] : `${match[2]}.ts`
    const depUrl = await loadModelUrl(depPath)
    compiled = compiled.replaceAll(match[0], `from ${JSON.stringify(depUrl)}`)
  }
  const dataUrl = `data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`
  moduleCache.set(relativePath, dataUrl)
  return dataUrl
}

const [
  { albumEntries },
  { artistAlbums, artistEntries },
  { genreAlbums, genreEntries },
  { resolveLibraryReturnLocation },
  { yearAlbums, yearEffectiveYears, yearEntries },
] = await Promise.all([
  import(await loadModelUrl('./albumLibrary.ts')),
  import(await loadModelUrl('./artistLibrary.ts')),
  import(await loadModelUrl('./genreLibrary.ts')),
  import(await loadModelUrl('./libraryReturnLocation.ts')),
  import(await loadModelUrl('./yearLibrary.ts')),
])

function songItem(id, sourcePath, artist, album, genre, year) {
  return {
    key: sourcePath,
    scope: 'folder:/music',
    trackId: id,
    sourcePath,
    available: true,
    track: {
      id,
      title: id,
      artist,
      album,
      libraryArtistName: artist,
      libraryAlbumName: album,
      libraryGenreName: genre,
      libraryYear: year,
      albumArtist: artist,
      durationSeconds: 180,
      coverTone: 'slate',
      fileExtension: 'flac',
      lyrics: [],
    },
  }
}

const songs = [
  songItem('prey-1', '/music/prey/01.flac', '-Prey', 'do you need me?', 'Electronic', 2023),
  songItem('cn-1', '/music/cnblue/392/01.flac', 'CNBLUE', '392', 'Rock', 2011),
  songItem('cn-2', '/music/cnblue/392/02.flac', 'CNBLUE', '392', 'Rock', 2011),
  songItem('cn-3', '/music/cnblue/cnb/01.flac', 'CNBLUE', 'Code Name Blue', 'Pop', 2012),
]

const emptyLocations = {
  albumLocation: null,
  artistLocation: null,
  albumArtistLocation: null,
  composerLocation: null,
  genreLocation: null,
  yearLocation: null,
  flatFolderLocation: null,
  folderLocation: null,
}

const artists = artistEntries(songs, 'artist')
const prey = artists.find((entry) => entry.name === '-Prey')
const preyAlbum = artistAlbums(prey)[0]
const cnblue = artists.find((entry) => entry.name === 'CNBLUE')
const cnblue392 = artistAlbums(cnblue).find((entry) => entry.name === '392')
const cnblueCnb = artistAlbums(cnblue).find((entry) => entry.name === 'Code Name Blue')

test('artist album view keeps album hierarchy template and relocates across artists or sibling albums', () => {
  const fromPrey = { ...emptyLocations, artistLocation: { artistKey: prey.key, view: 'album', albumKey: preyAlbum.key } }
  assert.deepEqual(
    resolveLibraryReturnLocation({
      route: { view: 'category', categoryId: 'artist' },
      currentPath: '/music/cnblue/392/01.flac',
      songs,
      activeFolderPaths: ['/music'],
      locations: fromPrey,
    }),
    {
      categoryId: 'artist',
      location: { artistKey: cnblue.key, view: 'album', albumKey: cnblue392.key },
    },
  )

  const fromCn392 = { ...emptyLocations, artistLocation: { artistKey: cnblue.key, view: 'album', albumKey: cnblue392.key } }
  assert.deepEqual(
    resolveLibraryReturnLocation({
      route: { view: 'category', categoryId: 'artist' },
      currentPath: '/music/cnblue/cnb/01.flac',
      songs,
      activeFolderPaths: ['/music'],
      locations: fromCn392,
    }),
    {
      categoryId: 'artist',
      location: { artistKey: cnblue.key, view: 'album', albumKey: cnblueCnb.key },
    },
  )

  // Staying inside the same album needs no update.
  assert.equal(
    resolveLibraryReturnLocation({
      route: { view: 'category', categoryId: 'artist' },
      currentPath: '/music/cnblue/392/02.flac',
      songs,
      activeFolderPaths: ['/music'],
      locations: fromCn392,
    }),
    null,
  )
})

test('artist songs and overview templates preserve their view level when relocated', () => {
  assert.deepEqual(
    resolveLibraryReturnLocation({
      route: { view: 'category', categoryId: 'artist' },
      currentPath: '/music/prey/01.flac',
      songs,
      activeFolderPaths: ['/music'],
      locations: { ...emptyLocations, artistLocation: { artistKey: cnblue.key, view: 'songs' } },
    }),
    { categoryId: 'artist', location: { artistKey: prey.key, view: 'songs' } },
  )

  assert.deepEqual(
    resolveLibraryReturnLocation({
      route: { view: 'category', categoryId: 'artist' },
      currentPath: '/music/prey/01.flac',
      songs,
      activeFolderPaths: ['/music'],
      locations: { ...emptyLocations, artistLocation: { artistKey: cnblue.key, view: 'albums' } },
    }),
    { categoryId: 'artist', location: { artistKey: prey.key, view: 'albums' } },
  )

  // Root category page stays at root.
  assert.equal(
    resolveLibraryReturnLocation({
      route: { view: 'category', categoryId: 'artist' },
      currentPath: '/music/prey/01.flac',
      songs,
      activeFolderPaths: ['/music'],
      locations: emptyLocations,
    }),
    null,
  )
})

test('album, genre, year, and folder routes relocate while preserving view template', () => {
  const allAlbums = albumEntries(songs)
  const preyTopAlbum = allAlbums.find((entry) => entry.name === 'do you need me?')
  const cn392TopAlbum = allAlbums.find((entry) => entry.name === '392')
  assert.deepEqual(
    resolveLibraryReturnLocation({
      route: { view: 'category', categoryId: 'album' },
      currentPath: '/music/cnblue/392/01.flac',
      songs,
      activeFolderPaths: ['/music'],
      locations: { ...emptyLocations, albumLocation: preyTopAlbum.key },
    }),
    { categoryId: 'album', location: cn392TopAlbum.key },
  )

  const genres = genreEntries(songs)
  const electronic = genres.find((entry) => entry.name === 'Electronic')
  const rock = genres.find((entry) => entry.name === 'Rock')
  const rockAlbum = genreAlbums(rock)[0]
  assert.deepEqual(
    resolveLibraryReturnLocation({
      route: { view: 'category', categoryId: 'genre' },
      currentPath: '/music/cnblue/392/01.flac',
      songs,
      activeFolderPaths: ['/music'],
      locations: { ...emptyLocations, genreLocation: { genreKey: electronic.key, view: 'album', albumKey: genreAlbums(electronic)[0].key } },
    }),
    { categoryId: 'genre', location: { genreKey: rock.key, view: 'album', albumKey: rockAlbum.key } },
  )

  const years = yearEntries(songs, yearEffectiveYears(songs, allAlbums))
  const y2023 = years.find((entry) => entry.year === 2023)
  const y2011 = years.find((entry) => entry.year === 2011)
  const y2011Album = yearAlbums(allAlbums, 2011)[0]
  assert.deepEqual(
    resolveLibraryReturnLocation({
      route: { view: 'category', categoryId: 'year' },
      currentPath: '/music/cnblue/392/01.flac',
      songs,
      activeFolderPaths: ['/music'],
      locations: { ...emptyLocations, yearLocation: { year: y2023.year, view: 'album', albumKey: yearAlbums(allAlbums, 2023)[0].key } },
    }),
    { categoryId: 'year', location: { year: y2011.year, view: 'album', albumKey: y2011Album.key } },
  )

  assert.deepEqual(
    resolveLibraryReturnLocation({
      route: { view: 'category', categoryId: 'folder' },
      currentPath: '/music/cnblue/392/01.flac',
      songs,
      activeFolderPaths: ['/music'],
      locations: { ...emptyLocations, flatFolderLocation: { rootPath: '/music', directoryPath: '/music/prey' } },
    }),
    { categoryId: 'folder', location: { rootPath: '/music', directoryPath: '/music/cnblue/392' } },
  )

  assert.deepEqual(
    resolveLibraryReturnLocation({
      route: { view: 'category', categoryId: 'folders' },
      currentPath: '/music/cnblue/392/01.flac',
      songs,
      activeFolderPaths: ['/music'],
      locations: { ...emptyLocations, folderLocation: { rootPath: '/music', directoryPath: '/music/prey' } },
    }),
    { categoryId: 'folders', location: { rootPath: '/music', directoryPath: '/music/cnblue/392' } },
  )
})
