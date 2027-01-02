import { createContext, useContext, useSyncExternalStore } from 'react'
import type { InfoTarget } from './openTrackInfo'
import type { AlbumEntry } from '../model/albumLibrary'
import type { AllSongsItem } from '../model/playerUiViewModel'

export type ArtTarget = { key: string; title: string; query?: string; path?: string; members?: string[] }
export type ArtRequest = ArtTarget | InfoTarget
export const ArtPickerContext = createContext<{
  target: ArtTarget
  close: () => void
  save: (image?: Blob | null) => Promise<void>
} | null>(null)

export const readHighResolution = () => localStorage.getItem('spmusic.art.high') === '1'
const resolutionChanges = new EventTarget()
function subscribeResolution(listener: () => void) {
  resolutionChanges.addEventListener('change', listener)
  return () => resolutionChanges.removeEventListener('change', listener)
}
const skipResolution = () => () => {}
const defaultResolution = () => false
export const useHighResolution = (enabled = true) => useSyncExternalStore(
  enabled ? subscribeResolution : skipResolution, enabled ? readHighResolution : defaultResolution,
)
export function setHighResolution(high: boolean) {
  localStorage.setItem('spmusic.art.high', high ? '1' : '0')
  resolutionChanges.dispatchEvent(new Event('change'))
}

export const OpenArtwork = createContext<((target: ArtRequest) => void) | null>(null)
export const ArtPaths = createContext<ReadonlyMap<string, string>>(new Map())
export const Choices = createContext<ReadonlyMap<string, string | null>>(new Map())
export const useChoice = (key: string) => useContext(Choices).get(key)
export const shareSong = (song: AllSongsItem) => ({ id: song.trackId, title: song.track.title, path: song.sourcePath })
export const playlistArt = (scope: string, title: string) => ({ key: 'playlist:' + scope, title })
export function collectionArt(entry: AlbumEntry, kind: string): ArtTarget {
  const album = kind === 'album'
  return { key: kind + ':' + entry.key, title: entry.name, query: album ? (entry.artist + ' ' + entry.name).trim() : entry.name,
    path: album ? entry.songs.find(song => song.available)?.sourcePath : undefined,
    members: album ? entry.songs.map(song => song.sourcePath) : undefined }
}

export type Choice = { key: string; members?: string[]; image: Blob | null }
export async function choices(change?: Choice | string | readonly Choice[], overwrite = false): Promise<Choice[]> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('spmusic-artwork', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('choices', { keyPath: 'key' })
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  try {
    return await new Promise<Choice[]>((resolve, reject) => {
      const tx = db.transaction('choices', change ? 'readwrite' : 'readonly')
      const store = tx.objectStore('choices')
      if (typeof change === 'string') store.delete(change)
      else if (Array.isArray(change)) {
        if (overwrite) {
          for (const item of change) store.put(item)
          tx.oncomplete = () => resolve([...change])
          tx.onabort = () => reject(tx.error)
          return
        }
        // Check and add inside the same transaction. A later manual choice always wins.
        const added: Choice[] = []
        for (const item of change) {
          const request = store.getKey(item.key)
          request.onsuccess = () => {
            if (request.result !== undefined) return
            store.put(item)
            added.push(item)
          }
        }
        tx.oncomplete = () => resolve(added)
        tx.onabort = () => reject(tx.error)
        return
      } else if (change) store.put(change)
      const result = store.getAll()
      tx.oncomplete = () => resolve(result.result)
      tx.onabort = () => reject(tx.error)
    })
  } finally { db.close() }
}
