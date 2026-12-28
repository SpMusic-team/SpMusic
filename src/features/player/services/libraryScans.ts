import type { AudioFolderPlaylist } from './audioCommands'

export async function scanSnapshot(path:string, value?:AudioFolderPlaylist) {
  if (typeof indexedDB === 'undefined') return
  try {
    const db = await new Promise<IDBDatabase>((resolve,reject) => {
      const request = indexedDB.open('spmusic.library.scans.v1',1)
      request.onupgradeneeded = () => request.result.createObjectStore('folders')
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    try {
      return await new Promise<AudioFolderPlaylist | undefined>((resolve,reject) => {
        const tx = db.transaction('folders',value ? 'readwrite' : 'readonly')
        const store = tx.objectStore('folders')
        const request = value ? store.put(value,path) : store.get(path)
        tx.oncomplete = () => resolve(value ? undefined : request.result)
        tx.onabort = () => reject(tx.error)
      })
    } finally { db.close() }
  } catch (error) { console.warn('目录缓存不可用',error) }
}
