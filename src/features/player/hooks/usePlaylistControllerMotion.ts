import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { animate, useMotionValue, type AnimationPlaybackControls, type Transition } from 'motion/react'
import type { PlaylistControllerMode } from '@/features/player/model/playlistControllerMode'

const CONTROLLER_MOTION_STEP_MS = 16
const NAMED_BEZIERS: Record<string, readonly [number, number, number, number]> = {
  linear: [0, 0, 1, 1],
  ease: [0.25, 0.1, 0.25, 1],
  easeIn: [0.42, 0, 1, 1],
  easeOut: [0, 0, 0.58, 1],
  easeInOut: [0.42, 0, 0.58, 1],
}

function resolveBezier(ease: unknown): readonly [number, number, number, number] | null {
  if (ease === undefined) return NAMED_BEZIERS.easeOut
  if (typeof ease === 'string') return NAMED_BEZIERS[ease] ?? null
  if (Array.isArray(ease) && ease.length === 4 && ease.every((n) => typeof n === 'number' && Number.isFinite(n))) {
    return [ease[0], ease[1], ease[2], ease[3]]
  }
  return null
}

function sampleCubic(p1: number, p2: number, u: number) {
  const inv = 1 - u
  return 3 * inv * inv * u * p1 + 3 * inv * u * u * p2 + u * u * u
}

function sampleCubicDerivative(p1: number, p2: number, u: number) {
  const inv = 1 - u
  return 3 * inv * inv * p1 + 6 * inv * u * (p2 - p1) + 3 * u * u * (1 - p2)
}

function evalCubicBezier(bezier: readonly [number, number, number, number], t: number) {
  if (t <= 0) return 0
  if (t >= 1) return 1
  const [x1, y1, x2, y2] = bezier
  if (x1 === y1 && x2 === y2) return t
  let low = 0
  let high = 1
  let u = t
  for (let i = 0; i < 8; i += 1) {
    const x = sampleCubic(x1, x2, u)
    const err = x - t
    if (Math.abs(err) < 1e-5) break
    if (err < 0) low = u
    else high = u
    const dx = sampleCubicDerivative(x1, x2, u)
    const next = Math.abs(dx) > 1e-6 ? u - err / dx : (low + high) * 0.5
    u = next >= low && next <= high ? next : (low + high) * 0.5
  }
  return sampleCubic(y1, y2, u)
}

export function usePlaylistControllerMotion(
  panelRef: RefObject<HTMLElement | null>,
  dockRef: RefObject<HTMLElement | null>,
  mode: PlaylistControllerMode,
  seeking: boolean,
  layoutKey: string,
  heroPassed: boolean,
  transition: Transition,
  enabled = true,
  extraMovingRef?: RefObject<HTMLElement | null>,
) {
  const offsetY = useMotionValue(0)
  const [hidden, setHidden] = useState(false)
  const hiddenRef = useRef(false)
  const baselineRef = useRef(0)
  const travelRef = useRef(0)
  const seekingRef = useRef(seeking)
  const heroPassedRef = useRef(heroPassed)
  const transitionRef = useRef(transition)
  const directionRef = useRef(0)
  const animationRef = useRef<AnimationPlaybackControls | null>(null)
  const targetRef = useRef<number | null>(null)
  const syncHeroRef = useRef<(() => void) | null>(null)

  const setControllerMoving = useCallback((moving: boolean) => {
    const dock = dockRef.current
    const extra = extraMovingRef?.current
    if (moving) {
      if (dock) dock.dataset.controllerMoving = 'true'
      extra?.setAttribute('data-controller-moving', 'true')
    } else {
      if (dock) delete dock.dataset.controllerMoving
      extra?.removeAttribute('data-controller-moving')
    }
  }, [dockRef, extraMovingRef])

  const stop = useCallback(() => {
    animationRef.current?.stop()
    animationRef.current = null
    targetRef.current = null
    setControllerMoving(false)
  }, [setControllerMoving])

  const readTop = useCallback(() => {
    const panel = panelRef.current
    return panel ? Math.max(0, Math.min(panel.scrollTop, panel.scrollHeight - panel.clientHeight)) : 0
  }, [panelRef])

  const rebase = useCallback((options?: { reveal?: boolean }) => {
    stop()
    directionRef.current = 0
    baselineRef.current = readTop()
    if (options?.reveal || baselineRef.current === 0) offsetY.set(0)
  }, [offsetY, readTop, stop])

  useLayoutEffect(() => {
    transitionRef.current = transition
    if (Number(transition.duration ?? 0) === 0 && targetRef.current !== null) {
      const target = targetRef.current
      stop()
      offsetY.set(target)
    }
  }, [transition, offsetY, stop])

  useLayoutEffect(() => {
    seekingRef.current = seeking
    rebase()
  }, [seeking, rebase])

  useLayoutEffect(() => { rebase() }, [layoutKey, rebase])

  useLayoutEffect(() => {
    const panel = panelRef.current
    const dock = dockRef.current
    if (!enabled || !panel || !dock) return
    let pressedPointer: number | null = null
    let keyboardFocus = false
    let disposed = false
    let panelWidth = 0
    let panelHeight = 0

    const locked = () => pressedPointer !== null || keyboardFocus || seekingRef.current
    const moveTo = (target: number) => {
      if (targetRef.current === target) return
      stop()
      targetRef.current = target
      const transition = transitionRef.current
      const duration = typeof transition.duration === 'number' && Number.isFinite(transition.duration)
        ? transition.duration : 0
      const from = offsetY.get()
      if (duration <= 0 || from === target) {
        offsetY.set(target)
        return
      }
      const type = 'type' in transition ? transition.type : undefined
      const ease = 'ease' in transition ? transition.ease : undefined
      const bezier = (type === undefined || type === 'tween') ? resolveBezier(ease) : null
      setControllerMoving(true)
      if (!bezier) {
        // Fall back to Framer Motion for spring or custom easing transitions.
        animationRef.current = animate(offsetY, target, {
          ...transition,
          onComplete: () => {
            setControllerMoving(false)
          },
        })
        return
      }
      // Pace the dock/controller tween at ~60 Hz instead of the display's 320 Hz
      // rAF loop so alternating drags do not trigger redundant 3.125 ms paints.
      const durationMs = duration * 1000
      const startAt = performance.now()
      let stopped = false
      let rafId: number | undefined
      let timerId: number | undefined
      const step = () => {
        rafId = undefined
        timerId = undefined
        if (stopped || disposed) return
        const elapsed = performance.now() - startAt
        if (elapsed >= durationMs) {
          offsetY.set(target)
          animationRef.current = null
          setControllerMoving(false)
          return
        }
        const progress = evalCubicBezier(bezier, elapsed / durationMs)
        offsetY.set(from + (target - from) * progress)
        // The action buttons fade on the display clock. A last timer tick can
        // miss that fade's final frame, leaving the dock a few pixels behind.
        // Keep the bulk of the tween paced and sync only its tail to paint.
        if (durationMs - elapsed <= 2 * CONTROLLER_MOTION_STEP_MS) {
          rafId = window.requestAnimationFrame(step)
        } else {
          timerId = window.setTimeout(step, CONTROLLER_MOTION_STEP_MS)
        }
      }
      // Respond on the very next paint frame, then pace subsequent steps at ~60 Hz.
      rafId = window.requestAnimationFrame(step)
      animationRef.current = {
        stop: () => {
          stopped = true
          if (rafId !== undefined) {
            window.cancelAnimationFrame(rafId)
            rafId = undefined
          }
          if (timerId !== undefined) {
            window.clearTimeout(timerId)
            timerId = undefined
          }
        },
      } as AnimationPlaybackControls
    }
    syncHeroRef.current = () => {
      if (mode === 'fixed' || locked()) return
      if (!heroPassedRef.current) moveTo(0)
      else if (directionRef.current > 0) moveTo(travelRef.current)
    }

    const updateHidden = () => {
      if (disposed) return
      const offscreen = travelRef.current > 0 && offsetY.get() >= travelRef.current
      if (offscreen && dock.contains(document.activeElement)) panel.focus({ preventScroll: true })
      if (hiddenRef.current !== offscreen) {
        hiddenRef.current = offscreen
        setHidden(offscreen)
      }
    }
    const measure = () => {
      const bottom = Number.parseFloat(getComputedStyle(dock).bottom)
      const travel = dock.offsetHeight + (Number.isFinite(bottom) ? bottom : 0)
      if (travel === travelRef.current && panelWidth === panel.clientWidth && panelHeight === panel.clientHeight) return
      travelRef.current = travel
      panelWidth = panel.clientWidth
      panelHeight = panel.clientHeight
      offsetY.set(mode === 'fixed' ? 0 : Math.min(offsetY.get(), travelRef.current))
      rebase()
      updateHidden()
    }
    const scroll = () => {
      const top = readTop()
      const delta = top - baselineRef.current
      baselineRef.current = top
      if (mode === 'fixed' || top === 0) {
        stop()
        directionRef.current = 0
        offsetY.set(0)
      } else if (locked()) {
        rebase()
      } else if (delta !== 0) {
        const direction = Math.sign(delta)
        const changed = directionRef.current !== direction
        directionRef.current = direction
        if (!heroPassedRef.current) moveTo(0)
        else if (changed) moveTo(direction > 0 ? travelRef.current : 0)
      }
    }
    const pointerDown = (event: PointerEvent) => {
      keyboardFocus = false
      if (dock.contains(event.target as Node)) pressedPointer = event.pointerId
      rebase()
    }
    const pointerUp = (event: PointerEvent) => {
      if (pressedPointer === event.pointerId) {
        pressedPointer = null
        rebase()
      }
    }
    const focusIn = (event: FocusEvent) => {
      const target = event.target
      if (target instanceof HTMLElement && dock.contains(target) && target.matches(':focus-visible')) {
        keyboardFocus = true
        rebase({ reveal: true })
      } else {
        rebase()
      }
    }
    const focusOut = (event: FocusEvent) => {
      if (!dock.contains(event.relatedTarget as Node | null)) keyboardFocus = false
      rebase()
    }
    const blur = () => { pressedPointer = null; keyboardFocus = false; rebase() }

    offsetY.set(0)
    measure()
    const unsubscribe = offsetY.on('change', updateHidden)
    const resizeObserver = new ResizeObserver(measure)
    resizeObserver.observe(dock)
    resizeObserver.observe(panel)
    panel.addEventListener('scroll', scroll, { passive: true })
    panel.addEventListener('focusin', focusIn)
    dock.addEventListener('focusin', focusIn)
    dock.addEventListener('focusout', focusOut)
    window.addEventListener('pointerdown', pointerDown, true)
    window.addEventListener('pointerup', pointerUp, true)
    window.addEventListener('pointercancel', pointerUp, true)
    window.addEventListener('blur', blur)
    return () => {
      disposed = true
      stop()
      directionRef.current = 0
      syncHeroRef.current = null
      unsubscribe()
      resizeObserver.disconnect()
      panel.removeEventListener('scroll', scroll)
      panel.removeEventListener('focusin', focusIn)
      dock.removeEventListener('focusin', focusIn)
      dock.removeEventListener('focusout', focusOut)
      window.removeEventListener('pointerdown', pointerDown, true)
      window.removeEventListener('pointerup', pointerUp, true)
      window.removeEventListener('pointercancel', pointerUp, true)
      window.removeEventListener('blur', blur)
    }
  }, [dockRef, enabled, mode, offsetY, panelRef, readTop, rebase, setControllerMoving, stop])

  useLayoutEffect(() => {
    heroPassedRef.current = heroPassed
    // Observer notifications alone never manufacture scroll intent: initial
    // song positioning and resize establish eligibility without hiding.
    syncHeroRef.current?.()
  }, [heroPassed, mode])

  return { offsetY, hidden, rebase }
}
