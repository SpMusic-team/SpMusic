import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { emitTo, listen } from '@tauri-apps/api/event'
import { toast } from 'sonner'
import { useAppearance } from '@/features/appearance/hooks/useAppearance'
import { resolveLyricsFontFamily } from '@/features/appearance/model/appearanceCss'
import {
  readDesktopLyricsPreferences,
  resetDesktopLyricsPreferences,
  saveDesktopLyricsPreferences,
  subscribeDesktopLyricsPreferences,
  type DesktopLyricsPreferences,
} from '../model/desktopLyricsPreferences'
import { libraryPreferences, saveLibraryPreferences } from '../model/libraryPreferences'
import { desktopLyricSnapshot } from '../model/lyricTimeline'
import type { PlayerTimelineViewModel } from '../model/playerUiViewModel'
import type { LyricWord, Track } from '../model/playerTypes'

export type DesktopLine = {
  original: string
  translation: string
  nextOriginal?: string
  nextTranslation?: string
  words?: LyricWord[]
  hasWordTiming?: boolean
  lyricTimeSeconds?: number
  progress?: number
  lineKey?: string
  hasLyrics?: boolean
  isPlaying?: boolean
  offsetMs?: number
  primary?: string
  fontFamily?: string
  fontWeight?: number
  still?: boolean
  locked?: boolean
  prefs?: DesktopLyricsPreferences
}

export type DesktopLyricsCommand =
  | { type: 'patchPrefs'; patch: Partial<DesktopLyricsPreferences> }
  | { type: 'nudgeOffset'; deltaMs: number }
  | { type: 'setLocked'; locked: boolean }

export type DesktopLyricsController = {
  enabled: boolean
  busy: boolean
  locked: boolean
  prefs: DesktopLyricsPreferences
  toggle: () => Promise<void>
  setLocked: (locked: boolean) => Promise<void>
  resetPosition: () => Promise<void>
  updatePrefs: (patch: Partial<DesktopLyricsPreferences>) => void
  resetPrefs: () => void
}

function reportFailure(error: unknown) {
  toast.error('无法同步桌面歌词', { description: String(error) })
}

export function useDesktopLyrics(
  track: Track | null,
  { positionSeconds, visualClock }: PlayerTimelineViewModel,
  offsetMs: number,
  isPlaying = false,
): DesktopLyricsController {
  const { appearance, resolvedColorScheme, motion: { disabled: motionDisabled } } = useAppearance()
  const primary = appearance.colorSchemes[resolvedColorScheme].accent
  const fontFamily = resolveLyricsFontFamily(appearance.typography)
  const fontWeight = Math.min(800, appearance.typography.lyricsWeight + 200)
  const prefs = useSyncExternalStore(
    subscribeDesktopLyricsPreferences,
    readDesktopLyricsPreferences,
    readDesktopLyricsPreferences,
  )
  const [enabled, setEnabled] = useState(false)
  const [busy, setBusy] = useState(false)
  const [locked, setLockedState] = useState(false)
  const [ready, setReady] = useState(0)

  const setLocked = useCallback(async (nextLocked: boolean) => {
    if (!isTauri()) return
    try {
      const applied = await invoke<boolean>('desktop_lyrics_set_locked', { locked: nextLocked })
      setLockedState(applied)
      if (applied) {
        toast.info('桌面歌词已锁定鼠标穿透', {
          description: '可在系统托盘菜单或「外观 → 歌词」中解锁',
        })
      }
    } catch (error) {
      reportFailure(error)
    }
  }, [])

  const resetPosition = useCallback(async () => {
    if (!isTauri()) return
    try {
      await invoke('desktop_lyrics_reset_position')
      toast.success('已重置桌面歌词位置')
    } catch (error) {
      reportFailure(error)
    }
  }, [])

  const updatePrefs = useCallback((patch: Partial<DesktopLyricsPreferences>) => {
    const next = saveDesktopLyricsPreferences(patch)
    if (patch.width !== undefined && isTauri()) {
      void invoke('desktop_lyrics_set_width', { width: next.width }).catch(reportFailure)
    }
  }, [])

  const resetPrefs = useCallback(() => {
    const next = resetDesktopLyricsPreferences()
    if (isTauri()) {
      void invoke('desktop_lyrics_set_width', { width: next.width }).catch(reportFailure)
    }
  }, [])

  useEffect(() => {
    if (!isTauri()) return
    const listeners = [
      listen('desktop-lyrics-ready', () => setReady(value => value + 1)),
      listen('desktop-lyrics-closed', () => {
        setEnabled(false)
        setLockedState(false)
        setReady(0)
      }),
      listen<{ locked?: boolean }>('desktop-lyrics-lock-changed', event => {
        setLockedState(Boolean(event.payload?.locked))
      }),
      listen<DesktopLyricsCommand>('desktop-lyrics-command', event => {
        const command = event.payload
        if (!command) return
        if (command.type === 'patchPrefs') {
          updatePrefs(command.patch)
        } else if (command.type === 'setLocked') {
          void setLocked(command.locked)
        } else if (command.type === 'nudgeOffset') {
          const currentPrefs = libraryPreferences()
          const currentOffset = typeof currentPrefs['歌词/歌词时间偏移'] === 'number'
            ? currentPrefs['歌词/歌词时间偏移']
            : 0
          const nextOffset = Math.max(-5000, Math.min(5000, currentOffset + command.deltaMs))
          saveLibraryPreferences({ ...currentPrefs, '歌词/歌词时间偏移': nextOffset })
        }
      }),
    ]
    for (const listener of listeners) void listener.catch(reportFailure)
    return () => {
      for (const listener of listeners) void listener.then(stop => stop(), () => {})
    }
  }, [setLocked, updatePrefs])

  useEffect(() => {
    if (!enabled || !ready) return
    let previousKey = ''
    const publish = () => {
      const line = desktopLyricSnapshot(track, visualClock?.getPositionSeconds() ?? positionSeconds, offsetMs)
      const useWordSweep = prefs.karaokeSweep && line.hasWordTiming
      const useLineSweep = prefs.karaokeSweep && prefs.lineSweepFallback && !line.hasWordTiming && line.hasLyrics
      const quantizedTime = useWordSweep ? Math.round(line.lyricTimeSeconds * 40) / 40 : 0
      const quantizedProgress = useLineSweep ? Math.round(line.progress * 50) / 50 : 0
      const key = `${line.lineKey}|${line.original}|${line.translation}|${line.nextOriginal}|${line.hasWordTiming}|${quantizedTime}|${quantizedProgress}|${isPlaying}|${offsetMs}`
      if (key === previousKey) return
      previousKey = key
      const payload: DesktopLine = {
        ...line,
        lyricTimeSeconds: useWordSweep ? line.lyricTimeSeconds : 0,
        progress: quantizedProgress,
        isPlaying,
        offsetMs,
        primary,
        fontFamily,
        fontWeight,
        still: motionDisabled,
        locked,
        prefs,
      }
      void emitTo('desktop-lyrics', 'desktop-lyrics-line', payload).catch(reportFailure)
    }
    publish()
    return visualClock?.subscribe(publish)
  }, [
    enabled,
    ready,
    track,
    visualClock,
    positionSeconds,
    offsetMs,
    isPlaying,
    primary,
    fontFamily,
    fontWeight,
    motionDisabled,
    locked,
    prefs,
  ])

  async function toggle() {
    if (!isTauri()) {
      toast.info('请在桌面应用中打开桌面歌词')
      return
    }
    if (busy) return
    setBusy(true)
    try {
      await invoke('desktop_lyrics_set_visible', { visible: !enabled })
      setEnabled(!enabled)
      if (enabled) setLockedState(false)
    } catch (error) {
      reportFailure(error)
    } finally {
      setBusy(false)
    }
  }

  return {
    enabled,
    busy,
    locked,
    prefs,
    toggle,
    setLocked,
    resetPosition,
    updatePrefs,
    resetPrefs,
  }
}
