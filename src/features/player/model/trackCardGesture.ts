export type TrackCardInteractionPhase = 'idle' | 'dragging' | 'settling'

export type TrackCardPointerState = {
  latestX: number
  latestAt: number
  viewportPosition: number
}

export type TrackCardPointerSample = {
  clientX: number
  at: number
}

export const TRACK_CARD_MAX_RELEASE_VELOCITY = 3200
export const TRACK_CARD_MAX_VIEWPORT_POSITION = 0.96

// Distances are fractions of the cover captured at pointerdown. Velocity
// is signed along the selected direction, so braking and holding differ.
export const TRACK_CARD_TRAVEL_WIDTH = 0.94

export function shouldCommitTrackCardSwipe(distance: number, coverWidth: number, forwardVelocity: number) {
  if (!(coverWidth > 0)) return false
  const speed = forwardVelocity / coverWidth
  const threshold = speed >= 0.6 ? 0.09 : speed <= -0.6 ? 0.24 : 0.18
  return distance >= coverWidth * threshold
}

// Average the final 60ms of physical motion. Event timestamps are unaffected
// by preview rendering, and interpolation keeps sparse and dense input alike.
export function recordTrackCardVelocity(history: TrackCardPointerSample[], sample: TrackCardPointerSample) {
  const cutoff = sample.at - 60
  while (history.length > 1 && history[1].at <= cutoff) history.shift()
  const first = history[0]
  history.push(sample)
  if (!first) return 0
  const second = history[1]
  const startX = first.at < cutoff
    ? first.clientX + (second.clientX - first.clientX) * (cutoff - first.at) / (second.at - first.at)
    : first.clientX
  const elapsed = Math.max(1, sample.at - Math.max(first.at, cutoff))
  const speed = (sample.clientX - startX) * 1000 / elapsed
  return Math.max(-TRACK_CARD_MAX_RELEASE_VELOCITY, Math.min(TRACK_CARD_MAX_RELEASE_VELOCITY, speed))
}

// Fit the measured release times at equal travel. Retain the theme's easing
// and remaining-distance curve, including when another swipe takes over.
export function trackCardReleaseTimeScale(forwardWidthsPerSecond: number) {
  const speed = Math.max(0, forwardWidthsPerSecond)
  return Math.max(0.67, 1.68 / (1 + 0.17 * speed + 0.08 * speed * speed))
}

export function integrateTrackCardPointer(
  state: TrackCardPointerState,
  sample: TrackCardPointerSample,
  coverWidth: number,
  resistance = 1,
  maxPosition = TRACK_CARD_MAX_VIEWPORT_POSITION,
): TrackCardPointerState {
  const deltaX = sample.clientX - state.latestX
  const nextPosition = state.viewportPosition - (deltaX * resistance) / (Math.max(1, coverWidth) * TRACK_CARD_TRAVEL_WIDTH)

  return {
    latestX: sample.clientX,
    latestAt: sample.at,
    // Excess distance is deliberately discarded. Reversing the pointer starts
    // reducing the position immediately instead of paying back hidden overrun.
    viewportPosition: Math.min(
      maxPosition,
      Math.max(-maxPosition, nextPosition),
    ),
  }
}

export function trackCardDirection(
  viewportPosition: number,
  coverWidth: number,
  lockPixels: number,
): -1 | 1 | null {
  const lockProgress = lockPixels / (Math.max(1, coverWidth) * TRACK_CARD_TRAVEL_WIDTH)
  if (Math.abs(viewportPosition) <= lockProgress) return null
  return viewportPosition > 0 ? 1 : -1
}

// The outgoing layer of the old pair is the incoming layer on reversal.
// Keep its visible travel separate from the new gesture's commit distance.
export function reverseTrackCardProgress(start: number, travel: number) {
  if (start <= 0) return travel
  if (start >= 1) return 1
  // Start at pointer speed, tapering smoothly into the remaining space.
  return start + travel * (1 - start) / (1 - start + start * travel)
}

// A -> B -> C shares a single coordinate. Negative values are the rest
// of A -> B, positive values are B -> C. B passes through zero just once.
export function joinedTrackCardProgress(previous: number, travel: number) {
  return travel - (1 - previous) * (1 - travel)
}
