import type { DemoLyricLine, LyricWord } from '@/features/player/model/playerTypes'

export type LyricTimelinePosition = {
  currentIndex: number
  nextIndex: number
  intervalProgress: number
}

function clamp01(value: number) {
  return Math.min(1, Math.max(0, value))
}

export function computeWordProgress(word: LyricWord, timeSeconds: number): number {
  if (timeSeconds <= word.startSeconds) return 0
  if (timeSeconds >= word.endSeconds) return 1
  const span = word.endSeconds - word.startSeconds
  if (span <= 0) return 1
  return clamp01((timeSeconds - word.startSeconds) / span)
}

export function locateLyricTimeline(
  lyrics: readonly DemoLyricLine[],
  positionSeconds: number,
): LyricTimelinePosition | null {
  if (!lyrics.length) return null

  let low = 0
  let high = lyrics.length
  while (low < high) {
    const middle = low + Math.floor((high - low) / 2)
    if (lyrics[middle].timeSeconds <= positionSeconds) low = middle + 1
    else high = middle
  }

  const currentIndex = Math.min(Math.max(low - 1, 0), lyrics.length - 1)
  const nextIndex = Math.min(currentIndex + 1, lyrics.length - 1)
  const currentTime = lyrics[currentIndex].timeSeconds
  const nextTime = lyrics[nextIndex].timeSeconds
  const intervalProgress = nextIndex === currentIndex || nextTime <= currentTime
    ? 0
    : clamp01((positionSeconds - currentTime) / (nextTime - currentTime))

  return { currentIndex, nextIndex, intervalProgress }
}

export function desktopLyricLine(
  track: Pick<import('./playerTypes').Track, 'title' | 'artist' | 'lyrics'> | null,
  positionSeconds: number,
  offsetMs: number,
) {
  if (!track) return { original: '暂无播放', translation: '' }
  const time = Math.max(0, positionSeconds + offsetMs / 1000)
  const timeline = locateLyricTimeline(track.lyrics, time)
  const line = timeline && track.lyrics[timeline.currentIndex]
  return line?.original
    ? { original: line.original, translation: line.translation }
    : { original: track.title, translation: track.artist }
}

export function desktopLyricSnapshot(
  track: Pick<import('./playerTypes').Track, 'id' | 'title' | 'artist' | 'lyrics'> | null,
  positionSeconds: number,
  offsetMs: number,
) {
  if (!track) {
    return {
      original: '暂无播放',
      translation: '',
      nextOriginal: '',
      nextTranslation: '',
      words: undefined as LyricWord[] | undefined,
      hasWordTiming: false,
      lyricTimeSeconds: 0,
      progress: 0,
      lineKey: 'idle',
      hasLyrics: false,
    }
  }
  const time = Math.max(0, positionSeconds + offsetMs / 1000)
  const timeline = locateLyricTimeline(track.lyrics, time)
  const line = timeline && track.lyrics[timeline.currentIndex]
  if (timeline && line?.original) {
    const hasNext = timeline.nextIndex !== timeline.currentIndex
    const nextLine = hasNext ? track.lyrics[timeline.nextIndex] : undefined
    const words = line.words?.length ? line.words : undefined
    return {
      original: line.original,
      translation: line.translation,
      nextOriginal: nextLine?.original ?? '',
      nextTranslation: nextLine?.translation ?? '',
      words,
      hasWordTiming: Boolean(words),
      lyricTimeSeconds: time,
      progress: timeline.intervalProgress,
      lineKey: `${track.id}:${timeline.currentIndex}`,
      hasLyrics: true,
    }
  }
  return {
    original: track.title,
    translation: track.artist,
    nextOriginal: '',
    nextTranslation: '',
    words: undefined as LyricWord[] | undefined,
    hasWordTiming: false,
    lyricTimeSeconds: time,
    progress: 0,
    lineKey: `${track.id}:meta`,
    hasLyrics: false,
  }
}
