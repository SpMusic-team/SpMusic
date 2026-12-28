import type { AudioFolderTrackRef } from '../services/audioCommands'

// Match the native entry format. An occurrence of a CUE track keeps its chapter.
export function occurrenceSource(path:string) {
  return path.replace(/[\\/]\.spmusic-entry-[0-9a-f]{32}\.[a-z0-9]+$/i,'')
}
export function physicalTrackPath(path:string) {
  return occurrenceSource(path).replace(/[\\/]\.spmusic-cue-[a-zA-Z0-9_-]+\.[a-z0-9]+$/i,'')
}
export function duplicateOccurrence(track:AudioFolderTrackRef):AudioFolderTrackRef {
  const source = occurrenceSource(track.sourcePath)
  const extension = /\.([a-z0-9]+)$/i.exec(source)?.[1]
  if (!extension || /^https?:/i.test(source)) return track
  const token = crypto.randomUUID().replaceAll('-','')
  const separator = source.includes('\\') ? '\\' : '/'
  return {...track,id:'entry-'+token,sourcePath:source+separator+'.spmusic-entry-'+token+'.'+extension}
}
