export type StartupPage = 'all-songs' | 'playlists' | 'media-library' | 'player'

export const DEFAULT_STARTUP_PAGE: StartupPage = 'all-songs'

const STARTUP_PAGE_STORAGE_KEY = 'spmusic.player.startup-page.v1'

export function isStartupPage(value: unknown): value is StartupPage {
  return value === 'all-songs' || value === 'playlists' || value === 'media-library' || value === 'player'
}

export function readStartupPage(): StartupPage {
  if (typeof window === 'undefined') return DEFAULT_STARTUP_PAGE
  try {
    const stored = window.localStorage.getItem(STARTUP_PAGE_STORAGE_KEY)
    return isStartupPage(stored) ? stored : DEFAULT_STARTUP_PAGE
  } catch {
    return DEFAULT_STARTUP_PAGE
  }
}

export function persistStartupPage(page: StartupPage): void {
  try {
    window.localStorage.setItem(STARTUP_PAGE_STORAGE_KEY, page)
  } catch {
    // A blocked or full store must not interrupt the settings interaction.
  }
}
