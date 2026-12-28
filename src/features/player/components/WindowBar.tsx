import { getCurrentWindow } from '@tauri-apps/api/window'
import { useEffect, useState, type PointerEvent } from 'react'
import { useSystemIcons } from '@/features/appearance/hooks/useAppearance'
import { appCopy } from '@/features/player/model/playerCopy'
import { SettingsIcon } from 'lucide-react'
import { IconButton } from './IconButton'

type TauriWindow = ReturnType<typeof getCurrentWindow>

export type WindowLayoutState = {
  maximized: boolean
  fullscreen: boolean
}

type WindowBarProps = {
  settingsOpen: boolean
  onSettingsClick: (trigger: HTMLButtonElement) => void
  onWindowStateChange: (state: WindowLayoutState) => void
  playlistOpen?: boolean
  libraryOverview?: boolean
  onTogglePlaylist?: () => void
  compactPlaylist?: boolean
  librarySidebarOpen?: boolean
  onOpenLibrarySidebar?: () => void
  hideInFullscreen?: boolean
}

function getTauriWindow(): TauriWindow | null {
  if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) return null
  return getCurrentWindow()
}

export function WindowBar({
  settingsOpen,
  onSettingsClick,
  onWindowStateChange,
  playlistOpen = false,
  libraryOverview = false,
  onTogglePlaylist,
  compactPlaylist = false,
  librarySidebarOpen = false,
  onOpenLibrarySidebar,
  hideInFullscreen = false,
}: WindowBarProps) {
  const systemIcons = useSystemIcons()
  const [maximized, setMaximized] = useState(false)
  const [fullscreen, setFullscreen] = useState(false)

  useEffect(() => {
    const appWindow = getTauriWindow()
    let active = true
    let unlistenResize: (() => void) | undefined
    let unlistenFocus: (() => void) | undefined

    if (!appWindow) return undefined

    const windowRef = appWindow

    async function syncWindowState() {
      try {
        const [isMaximized, isFullscreen] = await Promise.all([
          windowRef.isMaximized(),
          windowRef.isFullscreen(),
        ])

        if (!active) return
        setMaximized(isMaximized)
        setFullscreen(isFullscreen)
        onWindowStateChange({ maximized: isMaximized, fullscreen: isFullscreen })
      } catch (error: unknown) {
        console.error('Window state sync failed', error)
      }
    }

    void syncWindowState()
    void windowRef.onResized(() => {
      void syncWindowState()
    }).then((unlisten) => {
      unlistenResize = unlisten
    }).catch((error: unknown) => {
      console.error('Window resize listener failed', error)
    })
    void windowRef.onFocusChanged(() => {
      void syncWindowState()
    }).then((unlisten) => {
      unlistenFocus = unlisten
    }).catch((error: unknown) => {
      console.error('Window focus listener failed', error)
    })

    return () => {
      active = false
      unlistenResize?.()
      unlistenFocus?.()
    }
  }, [onWindowStateChange])

  function runWindowAction(action: (appWindow: TauriWindow) => Promise<void>) {
    const appWindow = getTauriWindow()

    if (!appWindow) return

    void action(appWindow).catch((error: unknown) => {
      console.error('Window action failed', error)
    })
  }

  function startWindowDrag(event: PointerEvent<HTMLElement>) {
    if (fullscreen) return
    if (event.button !== 0 || event.isPrimary === false) return
    if ((event.target as HTMLElement).closest('button, a, input, select, textarea, [role="button"]')) return

    const appWindow = getTauriWindow()
    if (!appWindow) return

    event.preventDefault()
    void appWindow.startDragging().catch((error: unknown) => {
      console.error('Window drag failed', error)
    })
  }

  function toggleMaximize() {
    runWindowAction(async (windowRef) => {
      await windowRef.toggleMaximize()
      const [isMaximized, isFullscreen] = await Promise.all([
        windowRef.isMaximized(),
        windowRef.isFullscreen(),
      ])
      setMaximized(isMaximized)
      setFullscreen(isFullscreen)
      onWindowStateChange({ maximized: isMaximized, fullscreen: isFullscreen })
    })
  }

  return (
    <header className="window-bar" data-fullscreen={fullscreen} data-hide-in-fullscreen={hideInFullscreen && !settingsOpen ? 'true' : undefined} data-playlist-open={playlistOpen} data-tauri-drag-region={!fullscreen || undefined} onDoubleClick={fullscreen ? undefined : toggleMaximize} onPointerDown={startWindowDrag}>
      <div className="window-leading" onDoubleClick={(event) => event.stopPropagation()} onPointerDown={(event) => event.stopPropagation()}>
        {playlistOpen ? compactPlaylist ? (
          <IconButton
            id="playlist-library-menu"
            icon={systemIcons.queue}
            label="打开媒体库"
            aria-expanded={librarySidebarOpen}
            aria-controls={librarySidebarOpen ? 'playlist-library-overlay' : undefined}
            aria-haspopup="dialog"
            onClick={onOpenLibrarySidebar}
          />
        ) : libraryOverview ? (
          <IconButton icon={systemIcons.collapse} label="返回播放器" onClick={onTogglePlaylist} />
        ) : null : (
          <IconButton icon={systemIcons.collapse} label={appCopy.controls.playlistPage} onClick={onTogglePlaylist} />
        )}
      </div>
      <h1 id="app-title" className="sr-only">{appCopy.appTitle}</h1>
      <div className="window-actions" onDoubleClick={(event) => event.stopPropagation()} onPointerDown={(event) => event.stopPropagation()}>
        <IconButton className="window-settings-trigger" icon={SettingsIcon} label={appCopy.controls.settings}
          selected={settingsOpen} aria-expanded={settingsOpen}
          onClick={event=>onSettingsClick(event.currentTarget)} />
        <IconButton icon={systemIcons.minimize} label={appCopy.controls.minimize} onClick={() => runWindowAction((windowRef) => windowRef.minimize())} />
        <IconButton
          icon={maximized ? systemIcons.restore : systemIcons.maximize}
          label={maximized ? appCopy.controls.restore : appCopy.controls.maximize}
          onClick={toggleMaximize}
        />
        <IconButton icon={systemIcons.close} label={appCopy.controls.close} onClick={() => runWindowAction((windowRef) => windowRef.close())} />
      </div>
    </header>
  )
}
