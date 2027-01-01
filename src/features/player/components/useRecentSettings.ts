import { useCallback, useEffect, useMemo, useState } from 'react'

export type RecentSetting = { page: string, title: string }
type History = { limit: number, entries: RecentSetting[] }
const storageKey = 'spmusic.player.recent-settings.v1'
const maximum = 10

function readHistory(): History {
  try {
    const raw = localStorage.getItem(storageKey)
    if (raw) {
      const { limit, entries } = JSON.parse(raw)
      if (Number.isInteger(limit) && limit>=0 && limit<=maximum && Array.isArray(entries)) {
        return { limit, entries: entries.filter(entry=>typeof entry?.page==='string' &&
          typeof entry.title==='string' && entry.title && entry.page).slice(0,maximum) }
      }
    }
  } catch { /* Settings remain usable with blocked storage. */ }
  return { limit:5, entries:[] }
}

export function useRecentSettings() {
  const [history,setHistory] = useState(readHistory)
  useEffect(()=>{
    if (!history.entries.length && history.limit === 5) return
    try { localStorage.setItem(storageKey,JSON.stringify(history)) } catch { /* session only */ }
  },[history])
  const record = useCallback((page:string,title:string,limit?:number)=>{
    setHistory(previous=>{
      const matches = (entry:RecentSetting)=>entry.page===page && entry.title===title
      const size = limit ?? previous.limit
      if (previous.entries.length && matches(previous.entries[0]) && size===previous.limit) return previous
      return {limit:size,entries:[{page,title},...previous.entries.filter(entry=>!matches(entry))].slice(0,maximum)}
    })
  },[])
  const setLimit = useCallback((limit: number) => {
    setHistory(previous => (previous.limit === limit ? previous : { ...previous, limit }))
  }, [])
  const shortcuts = useMemo(() => history.entries.slice(0, history.limit), [history])
  return {shortcuts,limit:history.limit,record,setLimit}
}
