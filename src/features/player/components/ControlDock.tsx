import { usePlayerHold, useSeekHold } from '../hooks/usePlayerHold'
import { usePlayerEvent } from '../hooks/usePlayerEvent'
import { playbackControls } from '../model/desktopAppearance'
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FocusEvent, type KeyboardEvent, type PointerEvent, type ReactNode, type SVGProps } from 'react'
import { AnimatePresence, animate, motion, type Easing } from 'motion/react'
import { ListMusic } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { VisualizationMenu } from './VisualizationMenu'
import { Slider } from '@/components/ui/slider'
import { useAppearance, useAppearanceMotion, useSystemIcons } from '@/features/appearance/hooks/useAppearance'
import { appCopy } from '@/features/player/model/playerCopy'
import {
  nextRepeatMode,
  nextShuffleMode,
  type RepeatMode,
} from '@/features/player/model/playbackModes'
import type { PlayerTimelineViewModel, PlayerUiViewModel } from '@/features/player/model/playerUiViewModel'
import { formatDuration } from '@/features/player/model/trackUtils'
import { IconButton } from './IconButton'
import {
  getShuffleModePresentation,
  showPlaybackModeToast,
  type PlaybackModePresentation,
} from './playbackModePresentation'
import { VolumeControl } from './VolumeControl'

export type VisualizationMode = 'off' | 'fade' | 'fullscreen'

function DesktopLyricsUnlockIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 48 48"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      {...props}
    >
      <rect x="14" y="23" width="20" height="13" rx="3" />
      <path d="M18.5 23v-4.5a5.5 5.5 0 0 1 10.6-2" />
    </svg>
  )
}

type ControlDockProps = Pick<PlayerUiViewModel, 'playback' | 'timeline' | 'volume'> & {
  visualIsPlaying: boolean
  playbackTransitionPending: boolean
  playbackVisualReady: boolean
  onPlayToggle: () => void
  onHoldAction?: (action: string) => void
  queueOpen: boolean
  onQueueToggle: () => void
  desktopLyrics: {
    enabled: boolean
    busy: boolean
    locked?: boolean
    toggle: () => void
    setLocked?: (locked: boolean) => void
  }
  visualizationMode: VisualizationMode
  onVisualizationSettings: () => void
  onVisualizationModeChange: (mode: VisualizationMode) => void
  volumeStep?: number
}
type ProgressPressEndReason = 'pointerup' | 'pointercancel' | 'blur'

type ProgressControlProps = {
  timeline: PlayerTimelineViewModel
  disabled: boolean
  isPlaying: boolean
  holdTrackId?: string
  showTimes?: boolean
  hidden?: boolean
  className?: string
  trackSwitchMotion?: { key: string; startRatio: number; endRatio?: number; bookmark?: boolean; durationSeconds: number; ease: Easing; disabled: boolean; ready: boolean }
}

function usePlaybackModeControls(playback: PlayerUiViewModel['playback']) {
  const systemIcons = useSystemIcons()
  const repeatModePresentations = useMemo<Record<RepeatMode, PlaybackModePresentation>>(() => ({
    'list-loop': { icon: systemIcons.repeat, label: appCopy.controls.repeat, pressed: false },
    'repeat-all-categories': { icon: systemIcons.repeatAllCategories, label: appCopy.controls.repeatAllCategories, pressed: true },
    'repeat-one': { icon: systemIcons.repeatOne, label: appCopy.controls.repeatOne, pressed: true },
    'single-song': { icon: systemIcons.singleSong, label: appCopy.controls.singleSong, pressed: true },
    sequential: { icon: systemIcons.sequential, label: appCopy.controls.sequential, pressed: true },
    'all-categories-until-stop': { icon: systemIcons.playAllCategories, label: appCopy.controls.playAllCategories, pressed: true },
  }), [systemIcons])
  const { shuffleMode, repeatMode, onShuffleCycle, onRepeatCycle } = playback
  const shufflePresentation = getShuffleModePresentation(shuffleMode, systemIcons)
  const repeatPresentation = repeatModePresentations[repeatMode]

  return {
    shufflePresentation,
    repeatPresentation,
    handleShuffleCycle: useCallback(() => {
      const nextMode = nextShuffleMode[shuffleMode]
      onShuffleCycle()
      showPlaybackModeToast(getShuffleModePresentation(nextMode, systemIcons))
    }, [shuffleMode, onShuffleCycle, systemIcons]),
    handleRepeatCycle: useCallback(() => {
      const nextMode = nextRepeatMode[repeatMode]
      onRepeatCycle()
      showPlaybackModeToast(repeatModePresentations[nextMode])
    }, [repeatMode, onRepeatCycle, repeatModePresentations]),
  }
}

type ExternalPlaybackModeControlsProps = {
  playback: PlayerUiViewModel['playback']
  playbackInfo: ReactNode
}

export function ExternalPlaybackModeControls({ playback, playbackInfo }: ExternalPlaybackModeControlsProps) {
  const { shufflePresentation, repeatPresentation, handleShuffleCycle, handleRepeatCycle } = usePlaybackModeControls(playback)
  const disabled = !playback.track
  const { modes } = playbackControls(useLibraryPreferences())

  return (
    <div className="player-external-mode-row">
      {modes ? <IconButton className="external-mode-button" icon={shufflePresentation.icon} label={shufflePresentation.label} selected={shufflePresentation.pressed} disabled={disabled} pressFeedback pressFeedbackTone="secondary-container" onClick={handleShuffleCycle} /> : <span aria-hidden="true" />}
      {playbackInfo}
      {modes ? <IconButton className="external-mode-button" icon={repeatPresentation.icon} label={repeatPresentation.label} selected={repeatPresentation.pressed} disabled={disabled} pressFeedback pressFeedbackTone="secondary-container" onClick={handleRepeatCycle} /> : <span aria-hidden="true" />}
    </div>
  )
}

export const ProgressControl = memo(function ProgressControl({
  timeline,
  disabled,
  isPlaying,
  holdTrackId,
  showTimes = true,
  hidden = false,
  className,
  trackSwitchMotion,
}: ProgressControlProps) {
  const rewind = usePlayerHold('长按已播放时间', holdTrackId ?? '', disabled || !holdTrackId || !timeline.durationSeconds, () => timeline.onCommit(0))
  const [semanticPosition, setSemanticPosition] = useState(timeline.positionSeconds)
  const hiddenRef = useRef(hidden)
  const pointerPreviewRef = useRef(false)
  const keyboardPreviewRef = useRef(false)
  const previewValueRef = useRef(timeline.positionSeconds)
  const progressSliderRef = useRef<HTMLDivElement>(null)
  const progressTimeRef = useRef<HTMLTimeElement>(null)
  const timelineInteractionRef = useRef(timeline.interaction)
  const timelineDurationRef = useRef(timeline.durationSeconds)
  const lastVisualSecondRef = useRef(Math.floor(timeline.positionSeconds))
  const progressRangeRef = useRef<HTMLElement | null>(null)
  const progressThumbRef = useRef<HTMLElement | null>(null)
  const progressTrackWidthRef = useRef(0)
  const progressThumbWidthRef = useRef(0)
  const lastVisualPixelRef = useRef<number | null>(null)
  const switchVisualOwnerRef = useRef(Boolean(trackSwitchMotion && !trackSwitchMotion.disabled))
  const switchVisualRatioRef = useRef<number | null>(trackSwitchMotion && !trackSwitchMotion.disabled ? trackSwitchMotion.startRatio : null)
  const startSwitchAnimationRef = useRef<(() => void) | null>(null)
  const completedSwitchKeyRef = useRef<string | null>(null)
  const [switchVisualState, setSwitchVisualState] = useState({
    key: trackSwitchMotion?.key ?? null,
    active: Boolean(trackSwitchMotion && !trackSwitchMotion.disabled),
  })
  if (switchVisualState.key !== (trackSwitchMotion?.key ?? null)) {
    setSwitchVisualState({ key: trackSwitchMotion?.key ?? null, active: Boolean(trackSwitchMotion && !trackSwitchMotion.disabled) })
  }
  const pressedPointerIdRef = useRef<number | null>(null)
  const pressEndRef = useRef<{ pointerId: number; reason: ProgressPressEndReason } | null>(null)
  const cancelProgressPreviewRef = useRef(timeline.onCancelPreview)
  const progressDisabled = disabled || timeline.durationSeconds <= 0
  const sliderPosition = semanticPosition
  const formattedPosition = formatDuration(sliderPosition)
  const formattedDuration = formatDuration(timeline.durationSeconds)
  const hasHourTime = formattedPosition.split(':').length > 2 || formattedDuration.split(':').length > 2

  const paintVisualRatio = useCallback((ratio: number) => {
    const trackWidth = progressTrackWidthRef.current
    const thumbWidth = progressThumbWidthRef.current
    if (trackWidth > 0 && progressRangeRef.current && progressThumbRef.current) {
      const travelWidth = Math.max(0, trackWidth - thumbWidth)
      const playedPixel = Math.round(travelWidth * ratio)
      if (playedPixel !== lastVisualPixelRef.current) {
        lastVisualPixelRef.current = playedPixel
        const playedRangePx = Math.min(trackWidth, Math.max(0, playedPixel + thumbWidth / 2))
        const rangeScale = trackWidth > 0 ? playedRangePx / trackWidth : 0
        progressRangeRef.current.style.setProperty('--player-range-scale', String(rangeScale))
        progressRangeRef.current.style.setProperty('--player-range-px', String(playedRangePx))
        progressThumbRef.current.style.setProperty('--player-thumb-x', `${thumbWidth / 2 + playedPixel}px`)
      }
      return true
    }
    return false
  }, [])

  const updateVisualProgress = useCallback(() => {
    if (hiddenRef.current || !timeline.visualClock || switchVisualOwnerRef.current) return
    const interaction = timelineInteractionRef.current
    if (interaction === 'previewing') {
      if (pointerPreviewRef.current || keyboardPreviewRef.current) return
      const durationSeconds = timelineDurationRef.current
      const positionSeconds = Math.min(
        Math.max(timeline.visualClock.getPositionSeconds(), 0),
        durationSeconds > 0 ? durationSeconds : 0,
      )
      previewValueRef.current = positionSeconds
      setSemanticPosition((previous) => previous === positionSeconds ? previous : positionSeconds)
      lastVisualSecondRef.current = Math.floor(positionSeconds)
      if (progressTimeRef.current) progressTimeRef.current.textContent = formatDuration(positionSeconds)
      return
    }
    if (interaction !== 'following') return
    const durationSeconds = timelineDurationRef.current
    const positionSeconds = Math.min(
      Math.max(timeline.visualClock.getPositionSeconds(), 0),
      durationSeconds > 0 ? durationSeconds : 0,
    )
    paintVisualRatio(durationSeconds > 0 ? positionSeconds / durationSeconds : 0)
    const wholeSecond = Math.floor(positionSeconds)
    if (wholeSecond === lastVisualSecondRef.current) return
    lastVisualSecondRef.current = wholeSecond
    if (progressTimeRef.current) progressTimeRef.current.textContent = formatDuration(positionSeconds)
  }, [paintVisualRatio, timeline.visualClock])

  function readProgressValue(value: number | readonly number[]) {
    return Array.isArray(value) ? (value[0] ?? 0) : value as number
  }

  function handleProgressChange(value: number | readonly number[], reason: 'input-change' | 'track-press' | 'drag' | 'keyboard' | 'none') {
    if (timeline.interaction === 'seeking') return
    const nextValue = readProgressValue(value)
    previewValueRef.current = nextValue
    setSemanticPosition((previous) => previous === nextValue ? previous : nextValue)
    if (!pointerPreviewRef.current && !keyboardPreviewRef.current) timeline.onPreviewStart()
    if (reason === 'drag' || reason === 'track-press') {
      pointerPreviewRef.current = true
      keyboardPreviewRef.current = false
    } else {
      keyboardPreviewRef.current = true
    }
    timeline.onPreview(nextValue)
  }

  function commitPointerPreview(value: number | readonly number[]) {
    if (!pointerPreviewRef.current) return
    pointerPreviewRef.current = false
    timeline.onCommit(readProgressValue(value))
  }

  function cancelPointerPreview() {
    if (!pointerPreviewRef.current) return
    pointerPreviewRef.current = false
    timeline.onCancelPreview()
  }

  function handleProgressPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (progressDisabled || !event.isPrimary || event.button !== 0 || pressedPointerIdRef.current !== null) return
    const target = event.target
    if (target instanceof Element && target.closest('[data-slot="slider-thumb"]')) {
      pressEndRef.current = null
      pressedPointerIdRef.current = event.pointerId
      progressSliderRef.current?.setAttribute('data-thumb-pressed', '')
    }
  }

  function finishProgressThumbPress(event: PointerEvent<HTMLDivElement>, reason: ProgressPressEndReason) {
    if (pressedPointerIdRef.current !== event.pointerId) return
    pressEndRef.current = { pointerId: event.pointerId, reason }
    pressedPointerIdRef.current = null
    progressSliderRef.current?.removeAttribute('data-thumb-pressed')
    if (reason === 'pointercancel') cancelPointerPreview()
  }

  function handleProgressLostPointerCapture(event: PointerEvent<HTMLDivElement>) {
    if (pressedPointerIdRef.current !== event.pointerId) return
    const endedNormally = pressEndRef.current?.pointerId === event.pointerId
      && pressEndRef.current.reason === 'pointerup'
    pressedPointerIdRef.current = null
    pressEndRef.current = null
    progressSliderRef.current?.removeAttribute('data-thumb-pressed')
    if (!endedNormally) cancelPointerPreview()
  }

  function handleProgressKeyUp(event: KeyboardEvent<HTMLDivElement>) {
    if (!keyboardPreviewRef.current) return
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(event.key)) return
    keyboardPreviewRef.current = false
    timeline.onCommit(previewValueRef.current)
  }

  function handleProgressBlur(event: FocusEvent<HTMLDivElement>) {
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return
    const pressedPointerId = pressedPointerIdRef.current
    if (pressedPointerId !== null) {
      pressEndRef.current = { pointerId: pressedPointerId, reason: 'blur' }
      pressedPointerIdRef.current = null
      progressSliderRef.current?.removeAttribute('data-thumb-pressed')
      cancelPointerPreview()
      return
    }
    if (pointerPreviewRef.current || keyboardPreviewRef.current) {
      pointerPreviewRef.current = false
      keyboardPreviewRef.current = false
      timeline.onCommit(previewValueRef.current)
    }
  }

  useEffect(() => {
    cancelProgressPreviewRef.current = timeline.onCancelPreview
  }, [timeline.onCancelPreview])

  useEffect(() => {
    let cancelled = false
    queueMicrotask(() => {
      if (!cancelled && !pointerPreviewRef.current && !keyboardPreviewRef.current) {
        const nextPosition = timeline.interaction === 'previewing' && timeline.visualClock
          ? Math.min(Math.max(timeline.visualClock.getPositionSeconds(), 0), timeline.durationSeconds > 0 ? timeline.durationSeconds : 0)
          : timeline.positionSeconds
        setSemanticPosition(nextPosition)
      }
    })
    return () => { cancelled = true }
  }, [timeline.durationSeconds, timeline.interaction, timeline.positionSeconds, timeline.visualClock])

  useEffect(() => {
    const visualClock = timeline.visualClock
    if (!visualClock || !isPlaying || timeline.interaction !== 'following' || hidden) return
    const sampleSemanticPosition = () => {
      const nextPosition = Math.min(
        Math.max(visualClock.getPositionSeconds(), 0),
        timeline.durationSeconds > 0 ? timeline.durationSeconds : 0,
      )
      const nextWholeSecond = Math.floor(nextPosition)
      setSemanticPosition((previous) => Math.floor(previous) === nextWholeSecond ? previous : nextWholeSecond)
    }
    sampleSemanticPosition()
    const intervalId = window.setInterval(sampleSemanticPosition, 1000)
    return () => window.clearInterval(intervalId)
  }, [hidden, isPlaying, timeline.durationSeconds, timeline.interaction, timeline.visualClock])

  useLayoutEffect(() => {
    const slider = progressSliderRef.current
    if (!slider) return
    const track = slider.querySelector<HTMLElement>('[data-slot="slider-track"]')
    const range = slider.querySelector<HTMLElement>('[data-slot="slider-range"]')
    const thumb = slider.querySelector<HTMLElement>('[data-slot="slider-thumb"]')
    if (!track || !range || !thumb) return

    progressRangeRef.current = range
    progressThumbRef.current = thumb
    const measure = () => {
      progressTrackWidthRef.current = track.getBoundingClientRect().width
      progressThumbWidthRef.current = thumb.getBoundingClientRect().width
      lastVisualPixelRef.current = null
      if (switchVisualOwnerRef.current) {
        // The switch owner initializes this ratio before starting motion.
        // A new start position does not change the slider's geometry.
        paintVisualRatio(switchVisualRatioRef.current ?? 0)
        startSwitchAnimationRef.current?.()
      } else updateVisualProgress()
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(track)
    observer.observe(thumb)
    return () => {
      observer.disconnect()
      progressRangeRef.current = null
      progressThumbRef.current = null
      progressTrackWidthRef.current = 0
      progressThumbWidthRef.current = 0
      lastVisualPixelRef.current = null
    }
  }, [paintVisualRatio, updateVisualProgress])

  useLayoutEffect(() => {
    const switchKey = trackSwitchMotion?.key
    if (!switchKey) {
      switchVisualOwnerRef.current = false
      switchVisualRatioRef.current = null
      updateVisualProgress()
      return
    }
    if (completedSwitchKeyRef.current === switchKey) return
    if (trackSwitchMotion.disabled || (timeline.interaction !== 'following' && !trackSwitchMotion.bookmark)) {
      completedSwitchKeyRef.current = switchKey
      switchVisualOwnerRef.current = false
      switchVisualRatioRef.current = null
      queueMicrotask(() => setSwitchVisualState((current) => current.key === switchKey ? { key: switchKey, active: false } : current))
      updateVisualProgress()
      return
    }
    switchVisualOwnerRef.current = true
    const startRatio = trackSwitchMotion.bookmark
      ? switchVisualRatioRef.current ?? trackSwitchMotion.startRatio
      : trackSwitchMotion.startRatio
    switchVisualRatioRef.current = startRatio
    paintVisualRatio(startRatio)
    let frame = 0
    let animation: ReturnType<typeof animate> | undefined
    const start = () => {
      if (!trackSwitchMotion.ready || timeline.interaction !== 'following' || frame || animation || !paintVisualRatio(startRatio)) return
      startSwitchAnimationRef.current = null
      frame = window.requestAnimationFrame(() => {
        frame = 0
        animation = animate(startRatio, trackSwitchMotion.endRatio ?? 0, {
          duration: trackSwitchMotion.durationSeconds,
          ease: trackSwitchMotion.ease,
          onUpdate: (ratio) => {
            switchVisualRatioRef.current = ratio
            paintVisualRatio(ratio)
          },
          onComplete: () => {
            completedSwitchKeyRef.current = switchKey
            switchVisualOwnerRef.current = false
            switchVisualRatioRef.current = null
            updateVisualProgress()
            setSwitchVisualState((current) => current.key === switchKey ? { key: switchKey, active: false } : current)
          },
        })
      })
    }
    startSwitchAnimationRef.current = start
    start()
    return () => {
      startSwitchAnimationRef.current = null
      if (frame) window.cancelAnimationFrame(frame)
      animation?.stop()
      // Retain ownership across the pending -> ready handoff. Releasing it
      // here would paint the confirmed target before the new animation starts.
      if (!trackSwitchMotion.bookmark) {
        switchVisualOwnerRef.current = false
        switchVisualRatioRef.current = null
        updateVisualProgress()
      }
    }
  }, [paintVisualRatio, timeline.interaction, trackSwitchMotion?.bookmark, trackSwitchMotion?.endRatio, trackSwitchMotion?.disabled, trackSwitchMotion?.durationSeconds, trackSwitchMotion?.ease, trackSwitchMotion?.key, trackSwitchMotion?.ready, trackSwitchMotion?.startRatio, updateVisualProgress])

  useEffect(() => {
    hiddenRef.current = hidden
    if (!hidden && timeline.visualClock) updateVisualProgress()
  }, [hidden, timeline.visualClock, updateVisualProgress])

  useEffect(() => {
    if (!timeline.visualClock || hidden) return
    updateVisualProgress()
    return timeline.visualClock.subscribe(updateVisualProgress)
  }, [hidden, timeline.visualClock, updateVisualProgress])

  useLayoutEffect(() => {
    // Selection can cancel a preview without unmounting this slider. Drop the
    // old gesture before a delayed keyup/pointerup can seek the newly selected song.
    if (timelineInteractionRef.current === 'previewing' && timeline.interaction === 'following') {
      pointerPreviewRef.current = false
      keyboardPreviewRef.current = false
      pressedPointerIdRef.current = null
      pressEndRef.current = null
      progressSliderRef.current?.removeAttribute('data-thumb-pressed')
    }
    timelineInteractionRef.current = timeline.interaction
    timelineDurationRef.current = timeline.durationSeconds
    if (timeline.interaction !== 'following') lastVisualSecondRef.current = Math.floor(timeline.positionSeconds)
    if (timeline.interaction !== 'following') lastVisualPixelRef.current = null
    updateVisualProgress()
  }, [timeline.durationSeconds, timeline.interaction, timeline.positionSeconds, updateVisualProgress])

  useEffect(() => {
    const progressSliderElement = progressSliderRef.current
    function clearOwnedPointer(pointerId: number, reason: ProgressPressEndReason) {
      if (pressedPointerIdRef.current !== pointerId) return
      pressEndRef.current = { pointerId, reason }
      pressedPointerIdRef.current = null
      progressSliderElement?.removeAttribute('data-thumb-pressed')
      if (reason !== 'pointerup' && pointerPreviewRef.current) {
        pointerPreviewRef.current = false
        cancelProgressPreviewRef.current()
      }
    }
    function handleWindowPointerEnd(event: globalThis.PointerEvent) {
      clearOwnedPointer(event.pointerId, event.type === 'pointercancel' ? 'pointercancel' : 'pointerup')
    }
    function handleWindowBlur() {
      const pointerId = pressedPointerIdRef.current
      if (pointerId !== null) clearOwnedPointer(pointerId, 'blur')
    }
    window.addEventListener('pointerup', handleWindowPointerEnd)
    window.addEventListener('pointercancel', handleWindowPointerEnd)
    window.addEventListener('blur', handleWindowBlur)
    return () => {
      window.removeEventListener('pointerup', handleWindowPointerEnd)
      window.removeEventListener('pointercancel', handleWindowPointerEnd)
      window.removeEventListener('blur', handleWindowBlur)
      pressedPointerIdRef.current = null
      pressEndRef.current = null
      progressSliderElement?.removeAttribute('data-thumb-pressed')
      if (pointerPreviewRef.current || keyboardPreviewRef.current) {
        pointerPreviewRef.current = false
        keyboardPreviewRef.current = false
        cancelProgressPreviewRef.current()
      }
    }
  }, [])

  return (
    <div
      className={`progress-row control-progress${className ? ` ${className}` : ''}`}
      data-long-time={hasHourTime ? '' : undefined}
      data-times-hidden={!showTimes ? '' : undefined}
      aria-label={appCopy.progress.label}
    >
      {showTimes ? <time {...rewind} ref={progressTimeRef} className="control-progress-time control-progress-time-start">{formattedPosition}</time> : null}
      <Slider
        ref={progressSliderRef}
        className="control-progress-slider"
        data-visual-clock={timeline.visualClock || switchVisualState.active ? '' : undefined}
        data-timeline-interaction={timeline.interaction}
        data-seeking={timeline.interaction === 'seeking' ? '' : undefined}
        data-duration-pending={timeline.durationSeconds <= 0 ? '' : undefined}
        disabled={progressDisabled}
        getAriaLabel={() => appCopy.progress.label}
        // Base UI's edge alignment divides by (max - min). An unknown
        // duration must still have a valid internal domain while disabled,
        // otherwise it hides the thumb and indicator until metadata arrives.
        max={timeline.durationSeconds > 0 ? timeline.durationSeconds : 1}
        min={0}
        onBlur={handleProgressBlur}
        onKeyUp={handleProgressKeyUp}
        onLostPointerCapture={handleProgressLostPointerCapture}
        onPointerCancel={(event) => finishProgressThumbPress(event, 'pointercancel')}
        onPointerDown={handleProgressPointerDown}
        onPointerUp={(event) => finishProgressThumbPress(event, 'pointerup')}
        onValueChange={(value, eventDetails) => handleProgressChange(value, eventDetails.reason)}
        onValueCommitted={(value, eventDetails) => {
          if (eventDetails.reason !== 'keyboard') {
            const pressedPointerId = pressedPointerIdRef.current
            if (pressedPointerId !== null) pressEndRef.current = { pointerId: pressedPointerId, reason: 'pointerup' }
            commitPointerPreview(value)
          }
        }}
        step={0.01}
        value={timeline.durationSeconds > 0 ? sliderPosition : 0}
      />
      {showTimes ? <time className="control-progress-time control-progress-time-end">{formattedDuration}</time> : null}
    </div>
  )
})

import { useLibraryPreferences } from '../hooks/useLibraryPreferences'
import { longEnough } from '../model/libraryPreferences'

// Keep the two tooltip/button trees mounted without re-rendering them for
// every timeline update. The hold recognizer still sees each track change.
function useNavigationButton(playback: ControlDockProps['playback'], timeline: PlayerTimelineViewModel,
  direction: -1 | 1, disabled: boolean, jump: boolean) {
  const hold = useSeekHold(timeline, playback.track?.id ?? '', direction, disabled || !!playback.track?.stream)
  const prime = usePlayerEvent(() => playback.onPrimeTrackArtwork?.(direction))
  return {
    onPointerDownCapture: usePlayerEvent(hold.onPointerDownCapture),
    onClickCapture: usePlayerEvent(hold.onClickCapture),
    onContextMenu: usePlayerEvent(hold.onContextMenu),
    onPointerEnter: prime,
    onFocus: prime,
    onPointerDown: prime,
    onClick: usePlayerEvent(() => {
      if (jump) timeline.onCommit(direction < 0 ? Math.max(0, timeline.positionSeconds - 10)
        : Math.min(timeline.durationSeconds, timeline.positionSeconds + 10))
      else if (direction < 0) playback.onPrevious()
      else playback.onNext()
    }),
  }
}

export function ControlDock({
  playback,
  timeline,
  volume,
  desktopLyrics,
  queueOpen,
  onQueueToggle,
  visualIsPlaying,
  playbackTransitionPending,
  playbackVisualReady,
  onPlayToggle,
  onHoldAction,
  visualizationMode,
  onVisualizationModeChange,
  onVisualizationSettings,
  volumeStep,
}: ControlDockProps) {
  const systemIcons = useSystemIcons()
  const { appearance } = useAppearance()
  const appearanceMotion = useAppearanceMotion()
  const selectionIntent = playback.selectionVisualIntent
  const selectionKey = selectionIntent
    ? `${selectionIntent.sequence}:${selectionIntent.requestId}:${selectionIntent.targetTrackId}` : null
  // Observe new requests rather than track IDs: repeat-one keeps the same ID,
  // and mounting the player must not replay an old controller transition.
  const [switchState, setSwitchState] = useState<{ observedKey: string | null; activeKey: string | null }>({
    observedKey: selectionKey,
    activeKey: null,
  })
  const intentOwnsSelection = Boolean(selectionIntent && selectionIntent.sequence === playback.selectionActivitySequence
    && (playback.isSelectionPending || selectionIntent.targetTrackId === playback.track?.id))
  if (selectionKey && selectionKey !== switchState.observedKey && intentOwnsSelection) {
    setSwitchState({ observedKey: selectionKey, activeKey: selectionKey })
  }
  const activeSwitchKey = intentOwnsSelection && switchState.activeKey === selectionKey ? selectionKey : null
  const bookmarkMotion = timeline.bookmarkProgressMotion
  const [bookmarkSwitch, setBookmarkSwitch] = useState({ observed: bookmarkMotion?.key, active: null as string | null, suppressedSelectionKey: bookmarkMotion ? selectionKey : null })
  if (bookmarkMotion?.key !== bookmarkSwitch.observed) {
    setBookmarkSwitch({ observed: bookmarkMotion?.key, active: bookmarkMotion?.key ?? null,
      suppressedSelectionKey: bookmarkMotion ? selectionKey : bookmarkSwitch.suppressedSelectionKey })
  }
  const activeBookmarkMotion = bookmarkSwitch.active === bookmarkMotion?.key ? bookmarkMotion : null
  const settings = useLibraryPreferences()
  const buttons = playbackControls(settings, Boolean(playback.track?.lyrics.length), desktopLyrics.enabled)
  const jump = settings['媒体库/长音轨前后跳转 10 秒'] !== false && longEnough(timeline.durationSeconds * 1000)
  const disabled = !playback.track
  const playbackCommandBusy = playback.isAudioBusy
    || playback.isTransportBusy
    || playback.isSelectionPending
  const navigationBusy = playback.isAudioBusy
    || playback.isTransportBusy
    || playbackTransitionPending
    || timeline.interaction === 'seeking'
  const commandBusy = navigationBusy || playback.isSelectionPending
  const playToggleBusy = playback.isAudioBusy
    || playback.isSelectionPending
    || timeline.interaction === 'seeking'
    || (playback.isTransportBusy && !playbackTransitionPending)
  const trackId = playback.track?.id ?? ''
  const previousButton = useNavigationButton(playback, timeline, -1, disabled || navigationBusy, jump)
  const nextButton = useNavigationButton(playback, timeline, 1, disabled || navigationBusy, jump)
  const playHold = usePlayerHold('长按播放按钮', trackId, disabled || playToggleBusy || !onHoldAction, action => onHoldAction?.(action))
  const volumeControlDisabled = commandBusy
    || disabled
    || (volume.isDisabled && !volume.isBusy)
  const { shufflePresentation, repeatPresentation, handleShuffleCycle, handleRepeatCycle } = usePlaybackModeControls(playback)

  return (
    <motion.footer
      className="control-dock"
      data-playback-stream={playback.track?.stream ? '' : undefined}
      data-playback-state={visualIsPlaying ? 'playing' : 'paused'}
      data-playback-transition-pending={playbackTransitionPending ? '' : undefined}
      data-playback-command-busy={playbackCommandBusy ? '' : undefined}
      data-playback-visual-ready={playbackVisualReady ? 'true' : 'false'}
      data-timeline-seeking={timeline.interaction === 'seeking' ? '' : undefined}
    >
      <motion.div
        className="controller-shared-background"
        layoutId="player-view-controller-background"
        layoutCrossfade
        transition={{ layout: appearanceMotion.playerViewTransition }}
        aria-hidden="true"
      />
      <p className="audio-status" aria-live="polite">{playback.statusText}</p>
      <ProgressControl
        timeline={timeline}
        disabled={commandBusy || disabled}
        holdTrackId={playback.track?.stream ? undefined : trackId}
        isPlaying={playback.isPlaying}
        trackSwitchMotion={activeBookmarkMotion ? {
          key: activeBookmarkMotion.key,
          startRatio: activeBookmarkMotion.startRatio,
          endRatio: timeline.durationSeconds > 0 ? Math.min(1, Math.max(0, activeBookmarkMotion.targetPositionMs / 1000 / timeline.durationSeconds)) : 0,
          bookmark: true,
          durationSeconds: appearanceMotion.trackCardCommitDurationSeconds * appearance.motion.durationScale,
          ease: appearanceMotion.trackCardCommitEase,
          disabled: appearanceMotion.disabled,
          ready: activeBookmarkMotion.ready,
        } : activeSwitchKey && bookmarkSwitch.suppressedSelectionKey !== selectionKey ? {
          key: activeSwitchKey,
          startRatio: selectionIntent?.progressStartRatio ?? 0,
          durationSeconds: appearanceMotion.trackCardCommitDurationSeconds * appearance.motion.durationScale,
          ease: appearanceMotion.trackCardCommitEase,
          disabled: appearanceMotion.disabled,
          ready: selectionIntent?.source !== 'automatic' || !playback.isSelectionPending,
        } : undefined}
      />
      <div className="control-row">
        <div className="control-auxiliary control-auxiliary-start">
          {buttons.visualization && <VisualizationMenu<VisualizationMode>
            trigger={<Button title="单击切换可视化，长按或右键查看更多" data-visualization={visualizationMode}
              aria-label="音频可视化" aria-pressed={visualizationMode !== 'off'} data-selected={visualizationMode !== 'off'} size="icon" variant="ghost">
              <systemIcons.audioWave aria-hidden="true" />
            </Button>}
            choices={[
              { value: 'off', label: '禁用可视化', icon: <systemIcons.audioWave opacity={.4} /> },
              { value: 'fade', label: '可视化 · 淡出', icon: <systemIcons.audioWave /> },
              { value: 'fullscreen', label: '可视化 · 全屏', icon: <systemIcons.fullscreen /> },
            ]}
            value={visualizationMode} change={onVisualizationModeChange} settings={onVisualizationSettings}
            cycle={() => {
              const next = visualizationMode === 'off' ? 'fade' : visualizationMode === 'fade' ? 'fullscreen' : 'off'
              onVisualizationModeChange(next)
              showPlaybackModeToast({ icon: systemIcons.audioWave, pressed: next !== 'off',
                label: { off: '禁用可视化', fade: '可视化 · 淡出', fullscreen: '可视化 · 全屏' }[next] })
            }} />}
        </div>
        <div className="control-primary" data-playback-state={visualIsPlaying ? 'playing' : 'paused'}>
          {buttons.modes && <IconButton className="control-optional" icon={shufflePresentation.icon} label={shufflePresentation.label} selected={shufflePresentation.pressed} disabled={disabled} onClick={handleShuffleCycle} />}
          <div className="control-transport">
            <IconButton
              {...previousButton}
              className="previous-button"
              icon={jump ? systemIcons.seekBackward : systemIcons.previous}
              label={jump ? '快退 10 秒' : appCopy.controls.previous}
              disabled={disabled || navigationBusy}
              pressFeedback
              pressFeedbackTone="surface-variant"
            />
            <Button {...playHold} className="play-button" aria-busy={playback.isTransportBusy || playback.isSelectionPending || playbackTransitionPending} aria-label={visualIsPlaying ? appCopy.controls.pause : appCopy.controls.play} aria-pressed={visualIsPlaying} disabled={playToggleBusy || disabled} size="icon-lg" onClick={onPlayToggle}>
              <span className="player-control-icon-swap">
                <AnimatePresence initial={false}>
                  <motion.span
                    key={visualIsPlaying ? 'pause' : 'play'}
                    className="player-control-icon-frame"
                    variants={appearanceMotion.variants.glyph}
                    initial="initial"
                    animate="animate"
                    exit="exit"
                    aria-hidden="true"
                  >
                    {visualIsPlaying ? <systemIcons.pause /> : <systemIcons.play />}
                  </motion.span>
                </AnimatePresence>
              </span>
            </Button>
            <IconButton
              {...nextButton}
              className="next-button"
              icon={jump ? systemIcons.seekForward : systemIcons.next}
              label={jump ? '快进 10 秒' : appCopy.controls.next}
              disabled={disabled || navigationBusy}
              pressFeedback
              pressFeedbackTone="surface-variant"
            />
          </div>
          {buttons.modes && <IconButton className="control-optional" icon={repeatPresentation.icon} label={repeatPresentation.label} selected={repeatPresentation.pressed} disabled={disabled} onClick={handleRepeatCycle} />}
        </div>
        <div className="control-auxiliary control-auxiliary-end">
          {desktopLyrics.enabled && desktopLyrics.locked && desktopLyrics.setLocked && (
            <IconButton
              className="control-optional desktop-lyrics-unlock-button"
              icon={DesktopLyricsUnlockIcon}
              label="解锁桌面歌词穿透（Ctrl+Alt+L）"
              selected
              onClick={() => desktopLyrics.setLocked?.(false)}
            />
          )}
          {buttons.lyrics && <IconButton
            className="control-optional"
            icon={desktopLyrics.enabled ? systemIcons.captionsSelected : systemIcons.captions}
            label={desktopLyrics.locked ? '桌面歌词（已锁定穿透 · 右键可解锁）' : appCopy.controls.desktopLyrics}
            selected={desktopLyrics.enabled}
            disabled={desktopLyrics.busy}
            onClick={desktopLyrics.toggle}
            onContextMenu={event => {
              if (!desktopLyrics.enabled || !desktopLyrics.setLocked) return
              event.preventDefault()
              desktopLyrics.setLocked(!desktopLyrics.locked)
            }}
          />}
          {buttons.volume && <VolumeControl
            volume={volume.valuePercent}
            step={volumeStep}
            busy={volume.isBusy}
            disabled={volumeControlDisabled}
            onVolumeChange={volume.onChange}
          />}
          <IconButton
            className="control-optional"
            icon={ListMusic}
            label={appCopy.queue.title}
            selected={queueOpen}
            aria-expanded={queueOpen}
            onClick={onQueueToggle}
            pressFeedback
            pressFeedbackTone="surface-variant"
          />
        </div>
      </div>
    </motion.footer>
  )
}
