import { useCallback, useLayoutEffect, useRef } from 'react'

// A callback memoized inside the player can capture other callbacks from
// older renders, keeping entire playback queues alive. Dispatch pointer and
// navigation events through the latest committed render only.
export function usePlayerEvent<Args extends unknown[]>(handler: (...args: Args) => void) {
  const current = useRef(handler)
  useLayoutEffect(() => { current.current = handler }, [handler])
  return useCallback((...args: Args) => current.current(...args), [])
}
