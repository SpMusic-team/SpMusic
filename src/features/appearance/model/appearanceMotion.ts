import type { Easing, Transition, Variants } from 'motion/react'
import type { AppearanceEasing, AppearanceMotion } from './appearanceTypes'

export const appearanceEasingMap: Record<AppearanceEasing, Easing> = {
  linear: 'linear',
  ease: [0.25, 0.1, 0.25, 1],
  'ease-in': [0.42, 0, 1, 1],
  'ease-out': [0, 0, 0.58, 1],
  'ease-in-out': [0.42, 0, 0.58, 1],
  'cubic-bezier(.65, 0, .35, 1)': [0.65, 0, 0.35, 1],
  'cubic-bezier(.4, 0, .2, 1)': [0.4, 0, 0.2, 1],
  'cubic-bezier(.2, 0, 0, 1)': [0.2, 0, 0, 1],
  'cubic-bezier(.25, 1, .5, 1)': [0.25, 1, 0.5, 1],
}

export type AppearanceMotionRuntime = {
  disabled: boolean
  reducedMotion: 'always' | 'never'
  transition: Transition
  layoutTransition: Transition
  playerViewTransition: Transition
  trackCardCommitEase: Easing
  trackCardCommitDurationSeconds: number
  trackDragDurationScale: number
  selection: {
    controls: Transition
    dockEnter: Transition
    dockCrossfade: Transition
    dockExit: Transition
  }
  reorder: {
    activationDistancePx: number
    liftScale: number
    lift: Transition
    neighbor: Transition
    settle: Transition
    easing: string
    edgeZonePx: number
    maxScrollViewportPerSecond: number
  }
  libraryNavigation: {
    transition: Transition
    chrome: Variants
    toolbar: Variants
    cover: Variants
    detailReturn: { incoming: Variants; outgoing: Variants; controllerOutgoing: Variants }
    sidebar: Variants
    expansion: number
    columnTravel: number
  }
  layoutZoom: {
    enterScale: {
      zoomIn: number
      zoomOut: number
    }
  }
  variants: {
    backdrop: Variants
    track: Variants
    panel: Variants
    glyph: Variants
    controllerActions: Variants
  }
}

// Motion can subtract numeric displacement from a shared child's layout
// snapshot, but cannot invert vw. Resolve it at navigation time after resizes.
export function libraryCoverStart() {
  return { x: window.innerWidth * 0.6, scale: 0.56, opacity: 0, originX: 0, originY: 0 }
}

export function createAppearanceMotionRuntime(
  motion: AppearanceMotion,
  systemReducedMotion: boolean,
): AppearanceMotionRuntime {
  const disabled = systemReducedMotion || motion.level === 'off'
  const selectionTransition = (duration: number, easing: AppearanceEasing): Transition => ({
    type: 'tween', duration: disabled ? 0 : duration / 1000 * motion.durationScale, ease: appearanceEasingMap[easing],
  })
  const selection = {
    controls: selectionTransition(motion.selection.controlsDurationMs, motion.selection.controlsEasing),
    dockEnter: selectionTransition(motion.selection.dockEnterDurationMs, motion.selection.dockEnterEasing),
    dockCrossfade: selectionTransition(motion.selection.dockCrossfadeDurationMs, motion.selection.controlsEasing),
    dockExit: selectionTransition(motion.selection.dockExitDurationMs, motion.selection.dockExitEasing),
  }
  const reorder = {
    activationDistancePx: motion.reorder.activationDistancePx,
    liftScale: disabled ? 1 : motion.reorder.liftScale,
    lift: selectionTransition(motion.reorder.liftDurationMs, motion.reorder.easing),
    neighbor: selectionTransition(motion.reorder.neighborDurationMs, motion.reorder.easing),
    settle: selectionTransition(motion.reorder.settleDurationMs, motion.reorder.easing),
    easing: motion.reorder.easing,
    edgeZonePx: motion.reorder.edgeZonePx,
    maxScrollViewportPerSecond: motion.reorder.maxScrollViewportPerSecond,
  }

  if (disabled) {
    return {
      disabled: true,
      selection,
      reorder,
      reducedMotion: 'always',
      transition: { duration: 0 },
      layoutTransition: { duration: 0 },
      playerViewTransition: { duration: 0 },
      trackCardCommitEase: appearanceEasingMap[motion.trackSwitchEasing],
      trackCardCommitDurationSeconds: motion.trackSwitchDurationMs / 1000,
      trackDragDurationScale: motion.trackDragDurationScale,
      libraryNavigation: {
        transition: { duration: 0 },
        chrome: { initial: { opacity: 1 }, animate: { opacity: 1 }, exit: { opacity: 1 } },
        toolbar: { initial: { x: 0, y: 0, opacity: 1 }, animate: { x: 0, y: 0, opacity: 1 }, exit: { x: 0, y: 0, opacity: 1 } },
        cover: { initial: { x: 0, scale: 1, opacity: 1 }, animate: { x: 0, scale: 1, opacity: 1 }, exit: { x: 0, scale: 1, opacity: 1 } },
        detailReturn: {
          incoming: { initial: { x: 0, y: 0, scale: 1, opacity: 1 }, animate: { x: 0, y: 0, scale: 1, opacity: 1 }, exit: { x: 0, y: 0, scale: 1, opacity: 1 } },
          outgoing: { initial: { x: 0, y: 0, scale: 1, opacity: 1 }, animate: { x: 0, y: 0, scale: 1, opacity: 1 }, exit: { x: 0, y: 0, scale: 1, opacity: 1 } },
          controllerOutgoing: { exit: { x: 0, scale: 1, opacity: 1 } },
        },
        sidebar: { initial: { x: 0, opacity: 1 }, animate: { x: 0, opacity: 1 }, exit: { x: 0, opacity: 1 } },
        expansion: 0,
        columnTravel: 0,
      },
      layoutZoom: {
        enterScale: {
          zoomIn: 1,
          zoomOut: 1,
        },
      },
      variants: {
        backdrop: { initial: { opacity: 1 }, animate: { opacity: 1 }, exit: { opacity: 1 } },
        track: { initial: { opacity: 1 }, animate: { opacity: 1 }, exit: { opacity: 1 } },
        panel: { initial: { opacity: 1 }, animate: { opacity: 1 }, exit: { opacity: 1 } },
        glyph: { initial: { opacity: 1 }, animate: { opacity: 1 }, exit: { opacity: 1 } },
        controllerActions: { hidden: { opacity: 0, x: 0, scale: 1 }, visible: { opacity: 1, x: 0, scale: 1 } },
      },
    }
  }

  const expressive = motion.level === 'expressive'
  const durationScale = motion.durationScale
  const contentDistance = expressive ? 18 : 10
  const panelDistance = expressive ? 22 : 14
  const trackScale = expressive ? 0.975 : 0.988
  const glyphScale = expressive ? 0.78 : 0.88
  const detailReturnTravel = 0.5
  const detailReturnScale = 0.5
  const prototypeSmartTransition: Transition = {
    type: 'tween',
    duration: 0.3 * durationScale,
    ease: appearanceEasingMap['ease-out'],
  }

  return {
    disabled: false,
    selection,
    reorder,
    reducedMotion: 'never',
    layoutTransition: prototypeSmartTransition,
    // Keep shared player controls and the navigation backdrop on one timeline.
    playerViewTransition: { ...prototypeSmartTransition, duration: Math.min(0.2 * durationScale, 0.5) },
    trackCardCommitEase: appearanceEasingMap[motion.trackSwitchEasing],
    trackCardCommitDurationSeconds: motion.trackSwitchDurationMs / 1000,
    trackDragDurationScale: motion.trackDragDurationScale,
    libraryNavigation: {
      transition: prototypeSmartTransition,
      expansion: 0.7,
      columnTravel: 0.55,
      chrome: {
        initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 },
      },
      toolbar: {
        initial: (offset: () => { x: number; y: number }) => ({ ...offset(), opacity: 0 }),
        animate: { x: 0, y: 0, opacity: 1 },
        exit: (offset: () => { x: number; y: number }) => ({ ...offset(), opacity: 0 }),
      },
      cover: {
        initial: libraryCoverStart,
        animate: { x: 0, scale: 1, opacity: 1, originX: 0, originY: 0 },
        exit: libraryCoverStart,
      },
      sidebar: {
        initial: { x: '-100%', opacity: 0 },
        animate: { x: '0%', opacity: 1 },
        exit: { x: '-100%', opacity: 0 },
      },
      detailReturn: {
        incoming: {
          initial: { x: '-75%', y: 0, scale: 1.5, opacity: 0, transformOrigin: 'left top' },
          animate: { x: 0, y: 0, scale: 1, opacity: 1, transformOrigin: 'left top' },
          exit: { x: 0, y: 0, scale: 1, opacity: 0, transformOrigin: 'left top' },
        },
        outgoing: {
          initial: { x: 0, y: 0, scale: 1, opacity: 1, transformOrigin: 'center center' },
          animate: { x: 0, y: 0, scale: 1, opacity: 1, transformOrigin: 'center center' },
          exit: { x: `${detailReturnTravel * 100}%`, y: 0, scale: detailReturnScale, opacity: 0, transformOrigin: 'center center' },
        },
        controllerOutgoing: {
          exit: (measure: () => { width: number; originX: number; originY: number }) => {
            const geometry = measure()
            return { x: geometry.width * detailReturnTravel, scale: detailReturnScale, opacity: 0,
              transformOrigin: `${geometry.originX}px ${geometry.originY}px` }
          },
        },
      },
    },
    layoutZoom: {
      enterScale: {
        zoomIn: 0.86,
        zoomOut: 1.14,
      },
    },
    transition: {
      default: {
        type: 'spring',
        visualDuration: 0.38 * durationScale,
        bounce: expressive ? 0.16 : 0.08,
      },
      opacity: {
        type: 'tween',
        duration: 0.2 * durationScale,
        ease: appearanceEasingMap[motion.easing],
      },
    },
    variants: {
      controllerActions: {
        hidden: { opacity: 0, x: expressive ? 64 : 48, scale: 1 },
        visible: { opacity: 1, x: 0, scale: 1 },
      },
      backdrop: {
        initial: { opacity: 0 },
        animate: { opacity: 1 },
        exit: { opacity: 0 },
      },
      track: {
        initial: { opacity: 0, scale: trackScale, x: contentDistance },
        animate: { opacity: 1, scale: 1, x: 0 },
        exit: { opacity: 0, scale: trackScale, x: -contentDistance },
      },
      panel: {
        initial: { opacity: 0, scale: 0.96, y: panelDistance },
        animate: { opacity: 1, scale: 1, y: 0 },
        exit: { opacity: 0, scale: 0.98, y: panelDistance / 2 },
      },
      glyph: {
        initial: { opacity: 0, scale: glyphScale },
        animate: { opacity: 1, scale: 1, transition: prototypeSmartTransition },
        exit: { opacity: 0, scale: glyphScale, transition: prototypeSmartTransition },
      },
    },
  }
}
