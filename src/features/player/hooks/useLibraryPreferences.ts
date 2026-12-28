import { useSyncExternalStore } from 'react'
import { libraryPreferences, subscribeLibrary } from '../model/libraryPreferences'

export function useLibraryPreferences() {
  return useSyncExternalStore(subscribeLibrary, libraryPreferences, libraryPreferences)
}
