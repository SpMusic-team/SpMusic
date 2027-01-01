import { useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import { readLibraryAddedTimes } from '../model/allSongsListOptions'
import { readTrackRatings, TRACK_RATINGS_STORAGE_KEY } from '../model/trackRatingStorage'
import { decision, decisionKey, preview, readJournal, type Family, type Group, type Journal, type Member } from '../model/duplicates'

const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
type State = { groups: Group[], journal: Journal, raw: string | null, error?: string }
const initial: State = { groups: [], journal: readJournal(null), raw:null }
let state = initial
function publish(next: State) {
  state = next
  for (const listener of listeners) listener()
}
export function useDuplicates() {
  return useSyncExternalStore(subscribe, () => state)
}

function checkedRatings() {
  const raw = localStorage.getItem(TRACK_RATINGS_STORAGE_KEY)
  const ratings = readTrackRatings()
  if (raw !== null) {
    const data = JSON.parse(raw)
    if (data?.version !== 1 || !Array.isArray(data.entries) || data.entries.length !== Object.keys(ratings).length) {
      throw new Error('评分记录异常，已暂停合并')
    }
  }
  return ratings
}

// One writer (main window), one atomic key. A stale view or failed write
// cannot publish a new group or overwrite a newer decision.
function commit(previous:State, journal:Journal) {
  if (previous.error || previous !== state || localStorage.getItem(decisionKey) !== previous.raw) {
    throw new Error('重复音乐记录已变化，请重新扫描')
  }
  const groups = preview(previous.groups,journal,checkedRatings(),readLibraryAddedTimes())
  const raw = JSON.stringify(journal)
  localStorage.setItem(decisionKey,raw)
  publish({ groups,journal,raw })
}

function automatic(groups:Group[]) {
  return groups.filter(g => !g.merged && !g.conflict && !g.excluded).map(g => decision(g,'auto'))
}

export function refreshDuplicates(families?:Family[]) {
  if (!families) { publish(initial); return }
  try {
    const raw = localStorage.getItem(decisionKey)
    const journal = readJournal(raw)
    const groups = preview(families,journal,checkedRatings(),readLibraryAddedTimes())
    const events = journal.automatic ? automatic(groups) : []
    if (!events.length) { publish({groups,journal,raw}); return }
    const next = { ...journal,revision:journal.revision+1,events:[...journal.events,...events] }
    const projected = preview(groups,next,checkedRatings(),readLibraryAddedTimes())
    if (localStorage.getItem(decisionKey) !== raw) throw new Error('重复音乐设置已更改，请重扫')
    const saved = JSON.stringify(next)
    localStorage.setItem(decisionKey,saved)
    publish({groups:projected,journal:next,raw:saved})
  } catch (error) {
    publish({...initial,error:String(error)})
    toast.error('重复音乐识别暂停，原始记录已保留', {description:String(error)})
  }
}

export function setAutomatic(previous:State, enabled:boolean) {
  const {journal} = previous
  const groups = preview(previous.groups,journal,checkedRatings(),readLibraryAddedTimes())
  commit(previous,{...journal,revision:journal.revision+1,automatic:enabled,
    events:[...journal.events,...(enabled ? automatic(groups) : [])]})
}

export function decideGroup(group:Group, action:'merge'|'split'|'rate', source?:Member) {
  if (!state.groups.includes(group)) throw new Error('候选已更新，请重新确认')
  if (action === 'merge' && group.conflict && !source) throw new Error('请先选择合并后显示的评分')
  const {journal} = state
  const event = decision(group,action,source)
  commit(state,{...journal, revision:journal.revision+1, events:[...journal.events,event]})
}
