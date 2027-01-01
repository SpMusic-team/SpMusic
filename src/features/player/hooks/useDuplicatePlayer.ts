import { useCallback, useMemo } from 'react'
import { toast } from 'sonner'
import type { useAudioPlayer } from './useAudioPlayer'
import { decideGroup, useDuplicates } from '../services/duplicateLibrary'
import { indexGroups, projectPlays, projectRatings } from '../model/duplicates'
import type { TrackFeedback, TrackRating } from '../model/playerTypes'

// Keep the underlying player and all write-side counters per location.
export function useDuplicatePlayer(raw: ReturnType<typeof useAudioPlayer>) {
  const {groups} = useDuplicates()
  const {byPath,byTrack} = useMemo(() => indexGroups(groups),[groups])
  const ratingsByTrackId = useMemo(() => byTrack.size ? projectRatings(raw.ratingsByTrackId,groups)
    : raw.ratingsByTrackId,[byTrack,groups,raw.ratingsByTrackId])
  const feedbackByTrackId = useMemo(() => {
    if (!byTrack.size) return raw.feedbackByTrackId
    const feedback = {...raw.feedbackByTrackId}
    for (const id of byTrack.keys()) {
      const rating = ratingsByTrackId[id]
      if (rating === 5 || rating === 1) feedback[id] = rating === 5 ? 'liked' : 'disliked'
      else delete feedback[id]
    }
    return feedback
  },[byTrack,ratingsByTrackId,raw.feedbackByTrackId])
  const mostPlayed = useMemo(() => byTrack.size ? projectPlays(raw.mostPlayed,groups) : raw.mostPlayed,
    [byTrack,groups,raw.mostPlayed])
  const recentlyPlayed = useMemo(() => byTrack.size ? projectPlays(raw.recentlyPlayed,groups) : raw.recentlyPlayed,
    [byTrack,groups,raw.recentlyPlayed])
  const write = raw.setTrackRating
  const setTrackRating = useCallback((id:string,rating:TrackRating) => {
    const group = byTrack.get(id)
    if (!group) return write(id,rating)
    try {
      decideGroup(group,'rate',group.representative)
      write(group.representative[2],rating)
    } catch (error) { toast.error('未更改组评分',{description:String(error)}) }
  },[byTrack,write])
  const toggleTrackFeedback = useCallback((id:string,feedback:TrackFeedback) => {
    const rating = feedback === 'liked' ? 5 : 1
    setTrackRating(id,ratingsByTrackId[id] === rating ? 0 : rating)
  },[ratingsByTrackId,setTrackRating])
  return {...raw,byPath,ratingsByTrackId,feedbackByTrackId,mostPlayed,recentlyPlayed,setTrackRating,toggleTrackFeedback,
    currentFeedback:raw.track ? feedbackByTrackId[raw.track.id] : undefined}
}
