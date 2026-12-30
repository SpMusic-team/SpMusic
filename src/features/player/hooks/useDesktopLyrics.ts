import { useEffect, useState } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { emitTo, listen } from '@tauri-apps/api/event'
import { toast } from 'sonner'
import { useAppearance } from '@/features/appearance/hooks/useAppearance'
import { resolveLyricsFontFamily } from '@/features/appearance/model/appearanceCss'
import { desktopLyricLine } from '../model/lyricTimeline'
import type { PlayerTimelineViewModel } from '../model/playerUiViewModel'
import type { Track } from '../model/playerTypes'

export type DesktopLine = {
  original: string
  translation: string
  primary?: string
  fontFamily?: string
  fontWeight?: number
}

function reportFailure(error: unknown) {
  toast.error('无法同步桌面歌词', { description: String(error) })
}

export function useDesktopLyrics(track: Track | null, { positionSeconds, visualClock }: PlayerTimelineViewModel, offsetMs: number) {
  const { appearance, resolvedColorScheme } = useAppearance()
  const primary = appearance.colorSchemes[resolvedColorScheme].accent
  const fontFamily = resolveLyricsFontFamily(appearance.typography)
  const fontWeight = Math.min(800, appearance.typography.lyricsWeight + 200)
  const [enabled, setEnabled] = useState(false)
  const [busy, setBusy] = useState(false)
  const [ready, setReady] = useState(0)

  useEffect(() => {
    if (!isTauri()) return
    const listeners = [
      listen('desktop-lyrics-ready', () => setReady(value => value + 1)),
      listen('desktop-lyrics-closed', () => {
        setEnabled(false)
        setReady(0)
      }),
    ]
    for (const listener of listeners) void listener.catch(reportFailure)
    return () => {
      for (const listener of listeners) void listener.then(stop => stop(), () => {})
    }
  }, [])

  useEffect(() => {
    if (!enabled || !ready) return
    let previous: DesktopLine | undefined
    const publish = () => {
      const line = desktopLyricLine(track, visualClock?.getPositionSeconds() ?? positionSeconds, offsetMs)
      if (previous?.original === line.original && previous.translation === line.translation) return
      previous = line
      void emitTo('desktop-lyrics', 'desktop-lyrics-line', { ...line, primary, fontFamily, fontWeight }).catch(reportFailure)
    }
    publish()
    return visualClock?.subscribe(publish)
  }, [enabled, ready, track, visualClock, positionSeconds, offsetMs, primary, fontFamily, fontWeight])

  async function toggle() {
    if (!isTauri()) return toast.info('请在桌面应用中打开桌面歌词')
    if (busy) return
    setBusy(true)
    try {
      await invoke('desktop_lyrics_set_visible', { visible: !enabled })
      setEnabled(!enabled)
    } catch (error) {
      reportFailure(error)
    } finally {
      setBusy(false)
    }
  }

  return { enabled, busy, toggle }
}
