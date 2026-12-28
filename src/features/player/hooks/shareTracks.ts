import { createContext } from 'react'
import type { InfoTarget } from './openTrackInfo'

export type ShareTarget = Pick<InfoTarget, 'id' | 'title' | 'path'>
export const ShareTracks = createContext<((tracks: readonly ShareTarget[]) => void) | null>(null)
