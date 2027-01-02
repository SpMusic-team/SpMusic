import { clearArtThumbnails, artworkQuery, downloadPicture } from '../services/audioCommands'
import { useContext, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { useLibraryPreferences } from './useLibraryPreferences'
import type { TrackSummary } from '../model/playerTypes'
import { ArtPaths, useChoice, useHighResolution } from './artChoices'

export const useArtPreferences = useLibraryPreferences
const changes = new EventTarget()
let revision = 0
const skipChanges = () => () => {}
const currentRevision = () => revision
const inactiveRevision = () => 0
function subscribe(listener: () => void) {
  changes.addEventListener('change', listener)
  return () => changes.removeEventListener('change', listener)
}

type Store = 'images' | 'misses'
let database: Promise<IDBDatabase> | undefined
async function transaction<T>(name: Store, mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>) {
  database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('spmusic-auto-art', 1)
    request.onupgradeneeded = () => {
      request.result.createObjectStore('images')
      request.result.createObjectStore('misses')
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => { database = undefined; reject(request.error) }
  })
  const db = await database
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(name, mode)
    const request = action(tx.objectStore(name))
    tx.oncomplete = () => resolve(request.result)
    tx.onabort = () => reject(tx.error)
  })
}

export async function clearAutomaticArt(name: Store) {
  if (name === 'images') await clearArtThumbnails()
  revision++
  await transaction(name, 'readwrite', store => store.clear())
  changes.dispatchEvent(new Event('change'))
}

type Pending = { listeners: Array<() => boolean>; task: Promise<Blob | undefined> }
const pending = new Map<string, Pending>()
const probes = new Map<string, Promise<string | null>>()
function localQuery(path: string, fallback: boolean, prefer: boolean) {
  const key = JSON.stringify([path, fallback, prefer])
  const existing = probes.get(key)
  if (existing) return existing
  const task = artworkQuery(path, fallback, prefer).finally(() => probes.delete(key))
  probes.set(key, task)
  return task
}
let queue = Promise.resolve()
function resolveArt(query: string, artist: boolean, high: boolean, policy: string, version: number, active: () => boolean) {
  const key = JSON.stringify([artist, query, high])
  const id = JSON.stringify([key, policy, version])
  const existing = pending.get(id)
  if (existing) {
    existing.listeners.push(active)
    return existing.task
  }
  const listeners = [active]
  const task = (async () => {
    const cached: Blob | undefined = await transaction('images', 'readonly', store => store.get(key))
    if (cached || policy === '关闭' || await transaction('misses', 'readonly', store => store.get(key))) return cached
    const download = queue.then(async () => {
      if (!listeners.some(isActive => isActive()) || version !== revision) return
      const data = await downloadPicture(query, artist, high, policy !== '允许所有网络')
      if (version !== revision) return
      if (data === null) {
        await transaction('misses', 'readwrite', store => store.put(true, key))
        return
      }
      const image = await (await fetch(data)).blob()
      const bitmap = await createImageBitmap(image)
      bitmap.close()
      if (version !== revision) return
      await transaction('images', 'readwrite', store => store.put(image, key))
      return image
    })
    queue = download.then(() => {}, () => {})
    return download
  })().finally(() => pending.delete(id))
  pending.set(id, { listeners, task })
  return task
}

export function useDisplayedArt(key: string, track?: TrackSummary, artistName?: string, visible = true) {
  const manual = useChoice(key)
  const paths = useContext(ArtPaths)
  const prefs = useArtPreferences()
  const force = prefs['专辑封面/强制默认图像'] === true
  const artist = !!artistName && prefs['专辑封面/下载艺术家图像'] === true
  const fallbackChoice = useChoice(!artist && artistName && track ? 'id:' + track.id : '')
  const override = manual === undefined ? fallbackChoice : manual
  const enabled = visible && !force && override === undefined &&
    prefs[artist ? '专辑封面/下载艺术家图像' : '专辑封面/下载专辑封面'] === true
  // A local or manually chosen image needs neither a storage read per
  // snapshot nor listeners for automatic download cache invalidation.
  const high = useHighResolution(enabled)
  const version = useSyncExternalStore(enabled ? subscribe : skipChanges, enabled ? currentRevision : inactiveRevision)
  const policy = String(prefs['专辑封面/封面自动下载'] ?? '仅非计量网络')
  const fallback = prefs['专辑封面/可按标题/文件名搜索'] !== false
  const prefer = prefs['专辑封面/优先使用已下载的专辑封面'] === true
  const stream = track?.stream
  const useTitle = prefs['专辑封面/流媒体优先使用音轨的封面'] === true
  const title = stream?.stationName && track?.title.startsWith(stream.stationName + ' - ')
    ? track.title.slice(stream.stationName.length + 3) : track?.title
  const direct = (artist && artistName) || (stream && (useTitle && title && title !== stream.stationName && !title.includes('://')
    ? [track.artist, title].filter(Boolean).join(' ') : stream.stationName)) || ''
  const path = !artist && !stream && track && paths.get(track.id)
  // A re-enabled request must never reuse a URL revoked by an earlier mount.
  const request = useMemo(() => enabled && (direct || path)
    ? { path, direct, artist, high, policy, fallback, prefer, version } : undefined,
  [enabled, path, direct, artist, high, policy, fallback, prefer, version])
  const [result, setResult] = useState<{ request: NonNullable<typeof request>; url: string }>()
  useEffect(() => {
    if (!request) return
    let live = true
    let url: string | undefined
    async function load() {
      const query = direct || (path && await localQuery(path, fallback, prefer))
      if (!live || !query || query.includes('://') || /^未知(专辑|艺术家|作曲家)$/.test(query)) return
      const image = await resolveArt(query, artist, high, policy, version, () => live)
      if (!live || !image) return
      url = URL.createObjectURL(image)
      if (request) setResult({ request, url })
    }
    const timer = window.setTimeout(() => void load().catch(error => console.warn('自动获取封面失败', error)), 350)
    return () => {
      live = false
      window.clearTimeout(timer)
      if (url) URL.revokeObjectURL(url)
    }
  }, [request, direct, path, fallback, prefer, artist, high, policy, version])
  if (force) return null
  return override !== undefined ? override : request && result?.request === request ? result.url : undefined
}
