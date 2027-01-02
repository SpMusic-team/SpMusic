import { isTauri } from '@tauri-apps/api/core'
import { useEffect, useSyncExternalStore } from 'react'
import { librarySources, bindExternalTracks, type AudioFolderPlaylist, type ExternalSource, type SourceAction, type SourceChanges, type ExternalPosition } from './audioCommands'
import { setExternalLocations } from '../model/folderHierarchy'
import { refreshExternalDuplicates } from './duplicateLibrary'
import { cancelSourceScan, sourceProgress, type SourceProgress } from './audioCommands'

const positions = new WeakMap<AudioFolderPlaylist,ExternalPosition[]>()
export function bindOnlineSources() {
  return bindExternalTracks(current.folders)
}

function projectSources(folders:AudioFolderPlaylist[]) {
  const locations=new Map<string,string>()
  const verified:[string,number,string,string][]=[]
  for (const folder of folders) {
    const entries=positions.get(folder)
    if (!entries?.length) continue
    const tracks=new Map(folder.tracks.map(t=>[t.sourcePath,t.id]))
    for (const [stable,actual,proof] of entries) {
      const id=tracks.get(stable)
      if (!id) continue
      const path=stable.replaceAll('\\','/')
      if (stable!==actual) locations.set(path,actual.replaceAll('\\','/'))
      if (proof) verified.push([proof[0],proof[1],path,id])
    }
  }
  setExternalLocations(locations)
  refreshExternalDuplicates(verified)
}

type Snapshot = {
  job?:number, progress?:SourceProgress, stopping?:boolean
  sources:ExternalSource[], folders:AudioFolderPlaylist[], errors:Record<string,string>,
  busy:boolean, failure?:string
  changes:Record<string,SourceChanges>
}
let current:Snapshot = {sources:[],folders:[],errors:{},changes:{},busy:false}
const listeners = new Set<() => void>()
function subscribe(callback:()=>void) {
  listeners.add(callback)
  return () => { listeners.delete(callback) }
}
function publish(next:Partial<Snapshot>) {
  if (next.folders && next.folders!==current.folders) projectSources(next.folders)
  current = {...current,...next}
  for (const callback of listeners) callback()
}
export function useSourceSnapshot() {
  return useSyncExternalStore(subscribe,()=>current)
}
let sequence=Date.now()
export async function stopSourceScan() {
  const job=current.job
  if (!job || current.stopping) return
  publish({stopping:true})
  try { await cancelSourceScan(job) }
  catch (error) { if (current.job===job) publish({stopping:false,failure:String(error)}) }
}
export async function changeSource(input:SourceAction) {
  if (current.busy) throw new Error('音乐来源正在更新，请稍候')
  const job=(input.action==='scan'||input.action==='webdav'||input.action==='phone'||input.action==='recognition'&&input.enabled) ? ++sequence : undefined
  publish({busy:true,failure:undefined,job,progress:undefined,stopping:false})
  let unlisten:(()=>void)|undefined
  try {
    if (job) unlisten=await sourceProgress(progress=>{
      if (progress[0]===current.job) publish({progress})
    }).catch(()=>undefined)
    let request = input
    if (input.action === 'scan') {
      const source = current.sources.find(s=>s.id===input.id && s.revision===input.revision)
      const reuse = !!source && current.folders.some(folder=>folder.sourcePath===source.path)
      request = {...input,reuse}
    }
    const {sources,playlist,changes:delta,positions:entries} = await librarySources(request,job)
    const changes = {...current.changes}
    if (delta) changes[delta.id] = delta
    for (const id of Object.keys(changes)) if (!sources.some(s=>s.id===id)) delete changes[id]
    const keep = new Set(sources.map(s=>s.path))
    const errors = {...current.errors}
    let folders = current.folders.every(f=>keep.has(f.sourcePath))
      ? current.folders : current.folders.filter(f=>keep.has(f.sourcePath))
    if (input.action==='recognition' && !input.enabled && !playlist) {
      const path=sources.find(s=>s.id===input.id)?.path
      const folder=folders.find(f=>f.sourcePath===path)
      if (folder) {
        const aliases:ExternalPosition[]=[]
        for (const [stable,actual] of positions.get(folder)??[]) {
          if (stable!==actual) aliases.push([stable,actual,null])
        }
        positions.set(folder,aliases)
        folders=[...folders]
      }
    }
    if (playlist && keep.has(playlist.sourcePath)) {
      positions.set(playlist,entries??[])
      folders = [...folders.filter(f=>f.sourcePath!==playlist.sourcePath),playlist]
      const order = new Map(sources.map((s,i)=>[s.path,i]))
      folders.sort((a,b)=>order.get(a.sourcePath)!-order.get(b.sourcePath)!)
      delete errors[playlist.sourcePath]
    }
    for (const path of Object.keys(errors)) if (!keep.has(path)) delete errors[path]
    publish({sources,folders,errors,changes})
  } catch (error) {
    const source = (input.action === 'scan' || input.action === 'probe') && current.sources.find(s=>s.id===input.id)
    const message = error instanceof Error ? error.message : String(error)
    if (message.includes('扫描已取消')) {
      publish({failure:message})
    } else if (source) {
      publish({folders:current.folders.filter(f=>f.sourcePath!==source.path),
        errors:{...current.errors,[source.path]:message}})
    } else publish({failure:message})
    throw error
  } finally { unlisten?.(); publish({busy:false,job:undefined,progress:undefined,stopping:false}) }
}

export async function scanSources(reconnect=false) {
  for (const source of [...current.sources]) {
    if (current.busy) return
    if (reconnect && /认证失败|凭据/.test(current.errors[source.path] ?? '')) continue
    if (!current.sources.some(s=>s.id===source.id && s.revision===source.revision)) continue
    const online = current.folders.some(folder=>folder.sourcePath === source.path)
    try { await changeSource({action:reconnect && online ? 'probe' : 'scan',id:source.id,revision:source.revision}) }
    catch (error) { if (String(error).includes('扫描已取消')) return }
  }
}

export function externalTrackReady(path:string) {
  return current.folders.some(folder => folder.tracks.some(track => track.sourcePath === path))
}

export function externalFolder(path:string) {
  const source = current.folders.find(f => f.sourcePath === path)
  if (!source) throw new Error('外部音乐来源尚未就绪')
  return source
}

export function useExternalFolders() {
  const {folders} = useSourceSnapshot()
  useEffect(()=>{
    if (!isTauri()) return
    let disposed=false
    let timer:number
    async function run(initial:boolean) {
      if (disposed) return
      try {
        if (initial && !current.busy) await changeSource({action:'list'})
        if (!disposed) await scanSources(!initial)
      } catch { /* Local folder restore must not depend on the external registry. */ }
      if (!disposed) timer=window.setTimeout(()=>void run(false),60_000)
    }
    // StrictMode's short-lived mount must not launch a second scan.
    queueMicrotask(()=>void run(true))
    return ()=>{disposed=true;window.clearTimeout(timer)}
  },[])
  return folders
}
