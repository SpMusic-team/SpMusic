import type { RefObject } from 'react'
import { useCollectionRenderWindow } from './useCollectionRenderWindow'
import type { PlaylistSongLayoutDescriptor } from '@/features/player/model/playlistSongLayouts'

export function useAllSongsRenderWindow(
  count: number,
  layout: PlaylistSongLayoutDescriptor,
  panelRef: RefObject<HTMLElement | null>,
  listRef: RefObject<HTMLDivElement | null>,
  spaceRef: RefObject<HTMLDivElement | null>,
  loading: boolean,
  options?: { threshold?: number; measureKey?: string; prioritizeViewport?: boolean },
) {
  const enabled = count > (options?.threshold ?? 100)
  const minHeight = Number.parseFloat(String(layout.style['--playlist-card-min-height' as keyof typeof layout.style] ?? 0))
  const cover = Number.parseFloat(String(layout.style['--playlist-cover-size' as keyof typeof layout.style] ?? 0))
  const gap = layout.level <= 4 ? 20 : layout.level === 5 ? 8 : layout.level === 6 ? 6 : layout.level === 7 ? 3 : 1
  const estimatedStride = Math.max(minHeight, layout.showArtwork ? cover + (layout.flow === 'tile' ? 90 : 30) : 0) + gap

  return useCollectionRenderWindow(panelRef, listRef, spaceRef, {
    enabled, count, level: layout.level, estimatedStride, initialColumns: layout.columns,
    prioritizeViewport: options?.prioritizeViewport, sampleTiles: layout.flow === 'tile', loading, measureKey: options?.measureKey ?? '', songs: true,
  })
}
