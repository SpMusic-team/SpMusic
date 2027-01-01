import { identityCount } from '../model/songIdentity'
import { useEffect } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { useLibraryPreferences } from './useLibraryPreferences'

export function useFolderMonitor(paths: readonly string[], busy:boolean, rescan:(background:boolean)=>Promise<void>, resolve:()=>Promise<unknown>) {
  const settings = useLibraryPreferences()
  const watch = settings['扫描器/监视音乐文件夹变化'] !== false
  const reconnect = !!settings['扫描器/可移动磁盘接入时扫描']
  const delay = parseInt(String(settings['扫描器/批量变更等待时间'] ?? '3')) * 1000
  const resolveLists = settings['播放列表/解析播放列表条目'] !== false
  useEffect(() => {
    if (!isTauri() || busy || !paths.length || !(watch || reconnect)) return
    let cancelled = false
    let timer:number
    let previous:Record<string,string|null> | undefined
    let pending = false
    async function poll() {
      try {
        const versions = await invoke<Record<string,string|null>>('library_folder_versions')
        if (cancelled) return
        if (paths.some(path => versions[path]?.startsWith('remount:') && previous?.[path] !== versions[path])
          || previous && paths.some(path => versions[path] != null && (previous![path] === null
          ? reconnect || watch : watch && versions[path] !== previous![path]))) pending = true
        else if (pending) {
          pending = false
          await rescan(true)
          if (resolveLists && identityCount() === undefined) await resolve()
        }
        previous = versions
      } catch (error) { console.warn('监视音乐文件夹失败',error) }
      if (!cancelled) timer = window.setTimeout(poll,pending ? delay : 15000)
    }
    void poll()
    return () => { cancelled = true; window.clearTimeout(timer) }
  },[paths,busy,watch,reconnect,delay,resolveLists,rescan,resolve])
}
