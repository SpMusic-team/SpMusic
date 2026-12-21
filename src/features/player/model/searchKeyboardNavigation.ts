export type SearchNavDirection = 'up' | 'down'

export const SEARCH_NAV_HOLD_DELAY_MS = 200
export const SEARCH_NAV_RAMP_MS = 2400
export const SEARCH_NAV_MIN_RATE = 6.5
export const SEARCH_NAV_MAX_RATE = 85
export const SEARCH_NAV_INITIAL_CARRY = 0.65

const MAX_FRAME_DELTA_MS = 64

export type SearchNavHoldState = {
  direction: SearchNavDirection
  startedAt: number
  lastTickAt: number
  carry: number
  startedMoving: boolean
} | null

export function createSearchNavHoldState(
  direction: SearchNavDirection,
  now: number,
): NonNullable<SearchNavHoldState> {
  return {
    direction,
    startedAt: now,
    lastTickAt: now,
    carry: 0,
    startedMoving: false,
  }
}

/**
 * Continuous velocity curve (items per second) for held ArrowUp / ArrowDown
 * navigation, ramping smoothly from `SEARCH_NAV_MIN_RATE` to
 * `SEARCH_NAV_MAX_RATE` over `SEARCH_NAV_RAMP_MS`.
 */
export function searchNavVelocityPerSecond(holdElapsedMs: number): number {
  const activeMs = Math.max(0, holdElapsedMs - SEARCH_NAV_HOLD_DELAY_MS)
  const progress = Math.min(1, activeMs / SEARCH_NAV_RAMP_MS)
  return SEARCH_NAV_MIN_RATE + (SEARCH_NAV_MAX_RATE - SEARCH_NAV_MIN_RATE) * Math.pow(progress, 2.1)
}

/**
 * Advances a held navigation state for the current animation frame using
 * fractional step accumulation so acceleration feels smooth rather than stepped.
 */
export function advanceSearchNavHold(
  state: NonNullable<SearchNavHoldState>,
  now: number,
): { steps: number; nextState: NonNullable<SearchNavHoldState> } {
  if (now <= state.lastTickAt) {
    return { steps: 0, nextState: state }
  }
  const elapsedMs = Math.max(0, now - state.startedAt)
  if (elapsedMs < SEARCH_NAV_HOLD_DELAY_MS) {
    return {
      steps: 0,
      nextState: { ...state, lastTickAt: now },
    }
  }

  const frameStart = state.startedMoving
    ? state.lastTickAt
    : Math.max(state.lastTickAt, state.startedAt + SEARCH_NAV_HOLD_DELAY_MS)
  const carry = state.startedMoving ? state.carry : SEARCH_NAV_INITIAL_CARRY
  const dtMs = Math.min(Math.max(0, now - frameStart), MAX_FRAME_DELTA_MS)
  const midElapsed = Math.max(SEARCH_NAV_HOLD_DELAY_MS, elapsedMs - dtMs / 2)
  const rate = searchNavVelocityPerSecond(midElapsed)
  const totalCarry = carry + (rate * dtMs) / 1000
  const steps = Math.floor(totalCarry)

  return {
    steps,
    nextState: {
      ...state,
      lastTickAt: now,
      carry: totalCarry - steps,
      startedMoving: true,
    },
  }
}

/**
 * Computes the next item index (`null` means the search input) from `currentIndex`.
 * When stepping upward past index 0 during an accelerated hold, it lands on index 0
 * first so one subsequent ArrowUp returns focus to the search input.
 */
export function stepSearchNavTarget(
  currentIndex: number | null,
  total: number,
  direction: SearchNavDirection,
  step: number,
): number | null {
  if (total <= 0) return null
  const stride = Math.max(1, step)
  if (direction === 'down') {
    return currentIndex === null ? 0 : Math.min(total - 1, currentIndex + stride)
  }
  if (currentIndex === null || currentIndex <= 0) return null
  return Math.max(0, currentIndex - stride)
}
