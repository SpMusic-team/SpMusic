import type { RefObject } from 'react'
import { useCollectionRenderWindow } from './useCollectionRenderWindow'

export function useAlbumRenderWindow(
  count: number,
  level: number,
  panelRef: RefObject<HTMLElement | null>,
  listRef: RefObject<HTMLDivElement | null>,
  spaceRef: RefObject<HTMLDivElement | null>,
  options?: { threshold?: number; measureKey?: string },
) {
  const threshold = options?.threshold ?? 100
  const measureKey = options?.measureKey ?? ''
  const enabled = count > threshold
  const estimated = [340, 255, 220, 195, 137, 94, 88, 56, 56, 56][level] ?? 137
  return useCollectionRenderWindow(panelRef, listRef, spaceRef, {
    enabled, count, level, estimatedStride: estimated, initialColumns: 1,
    sampleTiles: level <= 4, loading: false, measureKey, songs: false,
  })
}
