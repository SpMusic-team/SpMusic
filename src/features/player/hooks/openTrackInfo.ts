import { createContext } from 'react'
import type { LibraryDockSelection } from './useLibraryDockBinding'

export type InfoTarget = NonNullable<LibraryDockSelection['infoTrack']>
export const OpenTrackInfo = createContext<((target: InfoTarget) => void) | null>(null)
