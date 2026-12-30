import { unzipSync } from 'fflate'
import initSqlJs from 'sql.js'
import wasm from 'sql.js/dist/sql-wasm.wasm?url'
import type { PowerampData } from './poweramp'

async function read(bytes: Uint8Array): Promise<PowerampData> {
  let encryptedSettings = false, size = 0, skipped = 0
  const seen = new Set<string>()
  const archive = unzipSync(bytes, { filter(entry) {
    if (entry.name === 'settings-export') encryptedSettings = true
    const database = entry.name === 'lists-export'
    if (!database && !/^selected_(aa|playlist)\/[^/\\]+\.(jpe?g|png|webp)$/i.test(entry.name)) return false
    if (seen.has(entry.name)) throw Error('备份存在重复条目')
    seen.add(entry.name)
    if (!database && (entry.originalSize > 8 * 1024 * 1024 || seen.size > 1001)) { skipped++; return false }
    size += entry.originalSize
    if (size > 64 * 1024 * 1024) throw Error('解压后的备份内容超过 64 MB')
    return true
  } })
  const covers:PowerampData['covers'] = []
  for (const [path,bytes] of Object.entries(archive)) {
    if (path === 'lists-export') continue
    const [folder,file] = path.split('/')
    const mime = file.toLowerCase().endsWith('.png') ? 'image/png' : file.toLowerCase().endsWith('.webp') ? 'image/webp' : 'image/jpeg'
    const image = new Blob([new Uint8Array(bytes)],{type:mime})
    try {
      const bitmap = await createImageBitmap(image)
      const pixels = bitmap.width * bitmap.height
      bitmap.close()
      if (pixels > 25000000) { skipped++; continue }
      covers.push({playlist:folder.toLowerCase()==='selected_playlist',name:file.replace(/\.[^.]+$/,''),image})
    } catch { skipped++ }
  }
  const media = {covers,skipped,encryptedSettings}
  if (!archive['lists-export']) return {...media,lists:[],tracks:[]}
  const SQL = await initSqlJs({ locateFile: () => wasm })
  const db = new SQL.Database(archive['lists-export'])
  try {
    db.run('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON;')
    const rows = (sql: string) => db.exec(sql)[0]?.values ?? []
    if (rows("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('tracks','playlists')").length !== 2)
      throw Error('Poweramp 数据表不完整')
    const lists = rows('SELECT _id,name FROM playlists ORDER BY _id LIMIT 5001')
    const columns = new Set(rows("PRAGMA table_info('tracks')").map(row=>row[1]))
    const optional = ['rating','played_at','played_times','total_played_times','last_pos'].map(key=>columns.has(key)?key:'NULL')
    const tracks = rows('SELECT playlist_id,path,'+optional.join(',')+' FROM tracks ORDER BY _id LIMIT 100001')
    if (lists.length > 5000 || tracks.length > 100000) throw Error('备份条目过多')
    return {
      ...media,
      lists: lists.map(([id,name]) => ({id:Number(id),name:String(name)})),
      tracks: tracks.map(([list,path,rating,time,count,total,position]) => {
        if (typeof path !== 'string' || !path || path.includes('\0')) throw Error('无效的歌曲路径')
        return { position:Number(position), list:list === null ? null : Number(list), path, rating:Number(rating), time:Number(time), count:Math.max(Number(count),Number(total)) }
      }),
    }
  } finally { db.close() }
}

self.onmessage = async ({data}) => {
  try { self.postMessage({result:await read(data)}) }
  catch (error) { self.postMessage({error:String(error)}) }
}
