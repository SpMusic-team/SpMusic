import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { toast } from 'sonner'
import { useAppearance } from '@/features/appearance/hooks/useAppearance'
import { useLocale } from '@/features/i18n/useI18n'
import type { LocaleCode } from '@/features/i18n/types'
import { resolveLyricsFontFamily } from '@/features/appearance/model/appearanceCss'
import {
  readDesktopLyricsPreferences,
  resetDesktopLyricsPreferences,
  saveDesktopLyricsPreferences,
  subscribeDesktopLyricsPreferences,
  type DesktopLyricsPreferences,
} from '../model/desktopLyricsPreferences'
import {
  persistPlayerSettingsPreferences,
  readPlayerSettingsPreferences,
} from '../model/playerSettingsPreferences'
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
  locale?: LocaleCode
  prefs?: DesktopLyricsPreferences
}

export type DesktopLyricsCommand =
  | { type: 'patchPrefs'; patch: Partial<DesktopLyricsPreferences> }
  | { type: 'nudgeOffset'; deltaMs: number }
  | { type: 'setLocked'; locked: boolean }
  | { type: 'setAlwaysOnTop'; alwaysOnTop: boolean }

export type DesktopLyricsController = {
  enabled: boolean
  busy: boolean
  locked: boolean
  waylandTopLimited: boolean
  prefs: DesktopLyricsPreferences
  toggle: () => Promise<void>
  setLocked: (locked: boolean) => Promise<void>
  setAlwaysOnTop: (alwaysOnTop: boolean) => Promise<void>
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
  onNudgeLyricsOffset?: (deltaMs: number) => void,
): DesktopLyricsController {
  const { appearance, resolvedColorScheme, motion: { disabled: motionDisabled } } = useAppearance()
  const locale = useLocale()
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
  const [waylandTopLimited, setWaylandTopLimited] = useState(false)
  const [ready, setReady] = useState(0)

  const setLocked = useCallback(async (nextLocked: boolean) => {
    if (!isTauri()) return
    try {
      const applied = await invoke<boolean>('desktop_lyrics_set_locked', { locked: nextLocked })
      setLockedState(applied)
      if (applied) {
        toast.info('桌面歌词已锁定鼠标穿透', {
          description: '按 Ctrl+Alt+L、点击底栏解锁图标，或在托盘菜单中一键解锁',
        })
      }
    } catch (error) {
      reportFailure(error)
    }
  }, [])

  const setAlwaysOnTop = useCallback(async (alwaysOnTop: boolean, silent = false) => {
    saveDesktopLyricsPreferences({ alwaysOnTop })
    if (!isTauri()) return
    try {
      const status = await invoke<{ alwaysOnTop: boolean; waylandLimited: boolean }>(
        'desktop_lyrics_set_always_on_top',
        { alwaysOnTop },
      )
      setWaylandTopLimited(Boolean(status?.waylandLimited))
      if (!silent && alwaysOnTop && status?.waylandLimited) {
        toast.info('已开启置顶偏好（Wayland 提示）', {
          description: '当前 Wayland 桌面可能会拦截自动置顶；可对歌词窗口按 Alt+Space 选「总在最前」，或用 GDK_BACKEND=x11 启动',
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
    if (patch.alwaysOnTop !== undefined && isTauri()) {
      void setAlwaysOnTop(next.alwaysOnTop)
    }
  }, [setAlwaysOnTop])

  const resetPrefs = useCallback(() => {
    const next = resetDesktopLyricsPreferences()
    if (isTauri()) {
      void invoke('desktop_lyrics_set_width', { width: next.width }).catch(reportFailure)
      void setAlwaysOnTop(next.alwaysOnTop, true)
    }
  }, [setAlwaysOnTop])

  useEffect(() => {
    if (!isTauri()) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!enabled) return
      const isCtrlAltL = event.ctrlKey && event.altKey && !event.shiftKey && !event.metaKey && event.code === 'KeyL'
      const isAltShiftL = event.altKey && event.shiftKey && !event.ctrlKey && !event.metaKey && event.code === 'KeyL'
      if (!isCtrlAltL && !isAltShiftL) return
      event.preventDefault()
      void setLocked(!locked)
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [enabled, locked, setLocked])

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
      listen<{ alwaysOnTop?: boolean; waylandLimited?: boolean }>('desktop-lyrics-always-on-top-changed', event => {
        if (typeof event.payload?.waylandLimited === 'boolean') {
          setWaylandTopLimited(event.payload.waylandLimited)
        }
      }),
      listen<DesktopLyricsCommand>('desktop-lyrics-command', event => {
        const command = event.payload
        if (!command) return
        if (command.type === 'patchPrefs') {
          updatePrefs(command.patch)
        } else if (command.type === 'setLocked') {
          void setLocked(command.locked)
        } else if (command.type === 'setAlwaysOnTop') {
          void setAlwaysOnTop(command.alwaysOnTop)
        } else if (command.type === 'nudgeOffset') {
          if (onNudgeLyricsOffset) {
            onNudgeLyricsOffset(command.deltaMs)
          } else {
            const current = readPlayerSettingsPreferences()
            const nextOffset = Math.max(-5000, Math.min(5000, current.lyricsOffsetMs + command.deltaMs))
            persistPlayerSettingsPreferences({ ...current, lyricsOffsetMs: nextOffset })
          }
        }
      }),
    ]
    for (const listener of listeners) void listener.catch(reportFailure)
    return () => {
      for (const listener of listeners) void listener.then(stop => stop(), () => {})
    }
  }, [onNudgeLyricsOffset, setAlwaysOnTop, setLocked, updatePrefs])

  useEffect(() => {
    if (!enabled || !ready) return
    let previousKey = ''
    const publish = () => {
      const line = desktopLyricSnapshot(track, visualClock?.getPositionSeconds() ?? positionSeconds, offsetMs)
      const useWordSweep = prefs.karaokeSweep && line.hasWordTiming
      const useLineSweep = prefs.karaokeSweep && prefs.lineSweepFallback && !line.hasWordTiming && line.hasLyrics
      const quantizedTime = useWordSweep ? Math.round(line.lyricTimeSeconds * 40) / 40 : 0
      const quantizedProgress = useLineSweep ? Math.round(line.progress * 50) / 50 : 0
      const key = `${line.lineKey}|${line.original}|${line.translation}|${line.nextOriginal}|${line.hasWordTiming}|${quantizedTime}|${quantizedProgress}|${isPlaying}|${offsetMs}|${locale}`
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
        locale,
        prefs,
      }
      void invoke('desktop_lyrics_publish_line', { payload }).catch(reportFailure)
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
    locale,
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
      if (!enabled) {
        await setAlwaysOnTop(prefs.alwaysOnTop, true)
      }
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
    waylandTopLimited,
    prefs,
    toggle,
    setLocked,
    setAlwaysOnTop,
    resetPosition,
    updatePrefs,
    resetPrefs,
  }
}
