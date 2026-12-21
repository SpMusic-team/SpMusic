import assert from 'node:assert/strict'
import test from 'node:test'
import {
  advanceSearchNavHold,
  createSearchNavHoldState,
  SEARCH_NAV_HOLD_DELAY_MS,
  SEARCH_NAV_MAX_RATE,
  SEARCH_NAV_MIN_RATE,
  SEARCH_NAV_RAMP_MS,
  searchNavVelocityPerSecond,
  stepSearchNavTarget,
} from './searchKeyboardNavigation.ts'

test('empty result list always keeps focus at the search input', () => {
  assert.equal(stepSearchNavTarget(null, 0, 'down', 1), null)
  assert.equal(stepSearchNavTarget(null, 0, 'up', 1), null)
  assert.equal(stepSearchNavTarget(0, 0, 'up', 1), null)
  assert.equal(stepSearchNavTarget(0, 0, 'down', 5), null)
})

test('single-step navigation moves between search input and items and clamps at the end', () => {
  assert.equal(stepSearchNavTarget(null, 5, 'down', 1), 0)
  assert.equal(stepSearchNavTarget(0, 5, 'up', 1), null)
  assert.equal(stepSearchNavTarget(null, 5, 'up', 1), null)
  assert.equal(stepSearchNavTarget(0, 5, 'down', 1), 1)
  assert.equal(stepSearchNavTarget(4, 5, 'down', 1), 4)
  assert.equal(stepSearchNavTarget(3, 5, 'down', 12), 4)
})

test('accelerated upward navigation lands on index 0 before returning to the search input', () => {
  assert.equal(stepSearchNavTarget(5, 20, 'up', 7), 0)
  assert.equal(stepSearchNavTarget(0, 20, 'up', 7), null)
})

test('searchNavVelocityPerSecond ramps smoothly and monotonically without abrupt jumps', () => {
  assert.equal(searchNavVelocityPerSecond(0), SEARCH_NAV_MIN_RATE)
  assert.equal(searchNavVelocityPerSecond(SEARCH_NAV_HOLD_DELAY_MS), SEARCH_NAV_MIN_RATE)

  let previous = SEARCH_NAV_MIN_RATE
  for (let elapsed = SEARCH_NAV_HOLD_DELAY_MS + 50; elapsed <= SEARCH_NAV_HOLD_DELAY_MS + SEARCH_NAV_RAMP_MS; elapsed += 50) {
    const next = searchNavVelocityPerSecond(elapsed)
    assert(next > previous, `expected velocity to increase at ${elapsed}ms: ${next} > ${previous}`)
    assert(next - previous < 3.5, `expected smooth delta at ${elapsed}ms, got ${next - previous}`)
    previous = next
  }

  assert.equal(searchNavVelocityPerSecond(SEARCH_NAV_HOLD_DELAY_MS + SEARCH_NAV_RAMP_MS), SEARCH_NAV_MAX_RATE)
  assert.equal(searchNavVelocityPerSecond(SEARCH_NAV_HOLD_DELAY_MS + SEARCH_NAV_RAMP_MS + 1000), SEARCH_NAV_MAX_RATE)
})

test('advanceSearchNavHold waits through hold delay, smoothly ramps steps at 60fps, and clamps frame spikes', () => {
  const start = 1000
  let state = createSearchNavHoldState('down', start)

  // Before hold delay expires, no extra hold steps are emitted.
  for (const offset of [16, 80, SEARCH_NAV_HOLD_DELAY_MS - 1]) {
    const result = advanceSearchNavHold(state, start + offset)
    assert.equal(result.steps, 0)
    state = result.nextState
  }

  // Simulate 60fps frames across 2.5 seconds and track step counts across 3 windows.
  const frameMs = 1000 / 60
  let earlySteps = 0
  let midSteps = 0
  let lateSteps = 0
  let maxEarlyFrameStep = 0
  let now = start + SEARCH_NAV_HOLD_DELAY_MS

  while (now <= start + 2200) {
    now += frameMs
    const result = advanceSearchNavHold(state, now)
    state = result.nextState
    const elapsed = now - start
    if (elapsed <= 750) {
      earlySteps += result.steps
      maxEarlyFrameStep = Math.max(maxEarlyFrameStep, result.steps)
    } else if (elapsed <= 1350) {
      midSteps += result.steps
    } else {
      lateSteps += result.steps
    }
  }

  assert(earlySteps >= 3, `expected gentle initial hold movement, got ${earlySteps}`)
  assert.equal(maxEarlyFrameStep, 1, 'early hold advances at most 1 item per frame')
  assert(midSteps > earlySteps, `expected mid window (${midSteps}) > early window (${earlySteps})`)
  assert(lateSteps > midSteps, `expected late window (${lateSteps}) > mid window (${midSteps})`)

  // A sudden 500ms frame stall must be clamped by MAX_FRAME_DELTA_MS.
  const stalled = advanceSearchNavHold(state, now + 500)
  assert(stalled.steps <= 6, `expected clamped steps after 500ms stall, got ${stalled.steps}`)
})
