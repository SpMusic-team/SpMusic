import { useRef } from 'react'
import { gesture, holdDelay, type GestureName } from '../model/playerGestures'
import { useLibraryPreferences } from './useLibraryPreferences'
import { usePlaylistCardLongPress } from './usePlaylistCardLongPress'
import type { PlayerTimelineViewModel } from '../model/playerUiViewModel'

// A hold may move focus to a popup or replace the pressed button before click.
function consumeRelease({ pointerId }: { pointerId: number }) {
  const clear = () => {
    window.removeEventListener('click', click, true)
    window.removeEventListener('pointerdown', clear, true)
    window.removeEventListener('blur', clear)
  }
  const click = (event: MouseEvent) => {
    if (!event.detail || ('pointerId' in event && event.pointerId !== pointerId)) return
    clear()
    event.preventDefault()
    event.stopImmediatePropagation()
  }
  window.addEventListener('pointerdown', clear, true)
  window.addEventListener('click', click, true)
  window.addEventListener('blur', clear)
}

export function usePlayerHold(name: GestureName, identity: string, disabled: boolean,
  execute: (action: string) => void, end?: (commit: boolean) => void) {
  const settings = useLibraryPreferences()
  const action = gesture(settings, name)
  const hold = usePlaylistCardLongPress({
    identity, selectMode: false, disabled: disabled || action === '禁用',
    onConsumedPointer: consumeRelease, delay: holdDelay(settings), onEnterSelectMode: () => execute(action), onHoldEnd: end,
  })
  return {
    onPointerDownCapture: hold.onPointerDown,
    onClickCapture: hold.consumeClick,
    onContextMenu: hold.onContextMenu,
  }
}

export function useSeekHold(timeline: PlayerTimelineViewModel, trackId: string, direction: 1 | -1, disabled: boolean) {
  const preview = useRef<{ timer: number; seconds: number } | null>(null)
  return usePlayerHold('长按上一曲和下一曲', trackId, disabled || !timeline.durationSeconds, () => {
    const current = timeline.visualClock?.getPositionSeconds() ?? timeline.positionSeconds
    timeline.onPreviewStart()
    const step = () => {
      if (!preview.current) return
      const seconds = Math.max(0, Math.min(timeline.durationSeconds, preview.current.seconds + direction * 5))
      preview.current.seconds = seconds
      timeline.onPreview(seconds)
    }
    preview.current = { seconds: current, timer: window.setInterval(step, 250) }
    step()
  }, commit => {
    if (!preview.current) return
    const { timer, seconds } = preview.current
    preview.current = null
    window.clearInterval(timer)
    if (commit) timeline.onCommit(seconds)
    else timeline.onCancelPreview()
  })
}
