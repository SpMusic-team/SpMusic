import { lazy, Suspense, useId, useRef, useState } from 'react'
import { PaletteIcon, SettingsIcon } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Field, FieldContent, FieldDescription, FieldGroup, FieldLabel, FieldTitle } from '@/components/ui/field'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { IconButton } from '@/features/player/components/IconButton'
import { WebviewMemorySettingsField } from './WebviewMemorySettingsField'
import { WindowCloseBehaviorSettingsField } from './WindowCloseBehaviorSettingsField'
import { appCopy } from '@/features/player/model/playerCopy'
import type { RatingMode } from '../model/trackRating'
import type { PlaylistControllerMode } from '@/features/player/model/playlistControllerMode'
import { isStartupPage, persistStartupPage, readStartupPage, type StartupPage } from '@/features/player/model/startupPageStorage'
import { GlobalShortcutSettings } from '@/features/shortcuts/components/GlobalShortcutSettings'

const ThemeManager = lazy(() => import('@/features/appearance/components/ThemeManager').then((module) => ({
  default: module.ThemeManager,
})))

const DevAudioSettingsField = import.meta.env.DEV
  ? lazy(() => import('@/features/player/components/DevAudioSettingsField').then((module) => ({
      default: module.DevAudioSettingsField,
    })))
  : null

export type SettingsDialogState =
  | { open: boolean; section: 'general' }
  | { open: boolean; section: 'library'; returnFocus: HTMLElement | null }

type SettingsDialogProps = {
  dialogState?: SettingsDialogState
  onOpenChange?: (open: boolean) => void
  ratingMode?: RatingMode
  onRatingModeChange?: (mode: RatingMode) => void
  controllerMode?: PlaylistControllerMode
  onControllerModeChange?: (mode: PlaylistControllerMode) => void
  debugToolsEnabled?: boolean
  debugToolsOpen?: boolean
  onDebugToolsOpenChange?: (open: boolean) => void
  librarySettings?: {
    selectedFolderCount: number
    status: 'loading' | 'ready' | 'clearing' | 'error'
    errors: Readonly<Record<string, string>>
    onClear: () => Promise<void>
  }
}

export function SettingsDialog({
  dialogState,
  onOpenChange,
  ratingMode = 'thumbs',
  onRatingModeChange,
  controllerMode = 'movable',
  onControllerModeChange,
  debugToolsEnabled = false,
  debugToolsOpen = false,
  onDebugToolsOpenChange,
  librarySettings,
}: SettingsDialogProps) {
  const settingsCopy = appCopy.settings
  const settingsTriggerRef = useRef<HTMLButtonElement>(null)
  const libraryTitleRef = useRef<HTMLDivElement>(null)
  const libraryTitleId = useId()
  const [localOpen, setLocalOpen] = useState(false)
  const settingsOpen = dialogState?.open ?? localOpen
  const [themeManagerOpen, setThemeManagerOpen] = useState(false)
  const [startupPage, setStartupPage] = useState<StartupPage>(readStartupPage)
  const startupPageItems = [
    { value: 'all-songs', label: settingsCopy.startupPage.allSongs },
    { value: 'playlists', label: settingsCopy.startupPage.playlists },
    { value: 'media-library', label: settingsCopy.startupPage.mediaLibrary },
    { value: 'player', label: settingsCopy.startupPage.player },
  ]
  const changeOpen = (open: boolean) => {
    if (dialogState === undefined) setLocalOpen(open)
    onOpenChange?.(open)
    if (!open) setThemeManagerOpen(false)
  }

  return (
    <Dialog open={settingsOpen} onOpenChange={changeOpen}>
      <Tooltip>
        <TooltipTrigger render={<DialogTrigger render={<Button ref={settingsTriggerRef} className="window-settings-trigger" aria-label={appCopy.controls.settings} size="icon" type="button" variant="ghost" />} />}>
          <SettingsIcon />
        </TooltipTrigger>
        <TooltipContent>{appCopy.controls.settings}</TooltipContent>
      </Tooltip>
      <DialogContent
        className="player-settings-dialog"
        data-theme-manager-open={themeManagerOpen}
        overlayClassName={themeManagerOpen ? 'player-settings-overlay player-settings-overlay-hidden' : 'player-settings-overlay'}
        initialFocus={dialogState?.section === 'library' && librarySettings ? libraryTitleRef : undefined}
        finalFocus={dialogState?.section === 'library' ? () => {
          const target = dialogState.returnFocus
          if (target?.isConnected && !target.closest('[inert]') && target.getClientRects().length) return target
          return settingsTriggerRef.current
        } : undefined}
      >
        <DialogHeader>
          <DialogTitle>{settingsCopy.title}</DialogTitle>
          <DialogDescription>{settingsCopy.description}</DialogDescription>
        </DialogHeader>

        <FieldGroup className="player-settings-group">
          <Field className="player-settings-row" orientation="horizontal">
            <FieldContent><FieldLabel htmlFor="player-rating-mode">评分模式</FieldLabel><FieldDescription>切换封面及更多操作中的评分方式，保留已有评分。</FieldDescription></FieldContent>
            <Select items={[{value:'thumbs',label:'赞／踩'},{value:'stars',label:'五星评分'}]} value={ratingMode} disabled={!onRatingModeChange} onValueChange={value => { if(value === 'thumbs' || value === 'stars') onRatingModeChange?.(value) }}>
              <SelectTrigger id="player-rating-mode"><SelectValue /></SelectTrigger>
              <SelectContent><SelectGroup><SelectItem value="thumbs">赞／踩</SelectItem><SelectItem value="stars">五星评分</SelectItem></SelectGroup></SelectContent>
            </Select>
          </Field>
          <Field className="player-settings-row" orientation="horizontal">
            <FieldContent>
              <FieldLabel htmlFor="playlist-controller-mode">{settingsCopy.controller.title}</FieldLabel>
              <FieldDescription>{settingsCopy.controller.description}</FieldDescription>
            </FieldContent>
            <Select
              items={[
                { label: settingsCopy.controller.movable, value: 'movable' },
                { label: settingsCopy.controller.fixed, value: 'fixed' },
              ]}
              value={controllerMode}
              disabled={!onControllerModeChange}
              onValueChange={(value) => {
                if (value === 'fixed' || value === 'movable') onControllerModeChange?.(value)
              }}
            >
              <SelectTrigger id="playlist-controller-mode"><SelectValue /></SelectTrigger>
              <SelectContent alignItemWithTrigger={false}>
                <SelectGroup>
                  <SelectItem value="movable">{settingsCopy.controller.movable}</SelectItem>
                  <SelectItem value="fixed">{settingsCopy.controller.fixed}</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </Field>
          <Field className="player-settings-row" orientation="horizontal">
            <FieldContent>
              <FieldLabel htmlFor="startup-page">{settingsCopy.startupPage.title}</FieldLabel>
              <FieldDescription id="startup-page-description">{settingsCopy.startupPage.description}</FieldDescription>
            </FieldContent>
            <Select
              items={startupPageItems}
              value={startupPage}
              onValueChange={(value) => {
                if (!isStartupPage(value)) return
                setStartupPage(value)
                persistStartupPage(value)
              }}
            >
              <SelectTrigger id="startup-page" aria-describedby="startup-page-description">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {startupPageItems.map((item) => (
                    <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </Field>
          {settingsOpen && <WindowCloseBehaviorSettingsField />}
          {settingsOpen && <WebviewMemorySettingsField />}
          {librarySettings ? (
            <Field className="player-settings-row player-settings-library-row" orientation="horizontal" aria-labelledby={libraryTitleId}>
              <FieldContent>
                <FieldTitle ref={libraryTitleRef} id={libraryTitleId} role="heading" aria-level={3} tabIndex={-1}>
                  {settingsCopy.librarySelection.title}
                </FieldTitle>
                <FieldDescription>{settingsCopy.librarySelection.description}</FieldDescription>
                <FieldDescription role="status">
                  {librarySettings.status === 'loading'
                    ? settingsCopy.librarySelection.loading
                    : settingsCopy.librarySelection.count(librarySettings.selectedFolderCount)}
                </FieldDescription>
                {Object.keys(librarySettings.errors).length > 0 ? (
                  <div className="player-settings-library-errors" role="alert">
                    <span>{settingsCopy.librarySelection.errors}</span>
                    <ul>
                      {Object.entries(librarySettings.errors).map(([path, message]) => (
                        <li key={path || 'registry'}>{path ? `${path}：` : ''}{message}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </FieldContent>
              <Button
                type="button"
                variant="outline"
                disabled={librarySettings.status === 'loading' || librarySettings.status === 'clearing'
                  || (librarySettings.selectedFolderCount === 0 && Object.keys(librarySettings.errors).length === 0)}
                onClick={() => { void librarySettings.onClear() }}
              >
                {librarySettings.status === 'clearing'
                  ? settingsCopy.librarySelection.clearing
                  : settingsCopy.librarySelection.clear}
              </Button>
            </Field>
          ) : null}
          {DevAudioSettingsField && debugToolsEnabled ? (
            <Suspense fallback={null}>
              <DevAudioSettingsField
                open={debugToolsOpen}
                onOpenChange={(open) => {
                  onDebugToolsOpenChange?.(open)
                  if (open) changeOpen(false)
                }}
              />
            </Suspense>
          ) : null}
          <Field className="player-settings-row player-settings-theme-row" orientation="horizontal">
            <FieldContent>
              <FieldLabel>{settingsCopy.theme.title}</FieldLabel>
              <FieldDescription>{settingsCopy.theme.description}</FieldDescription>
            </FieldContent>
            <IconButton
              icon={PaletteIcon}
              label="主题管理"
              onClick={() => setThemeManagerOpen(true)}
            />
          </Field>
          {settingsOpen && !themeManagerOpen ? <GlobalShortcutSettings /> : null}
        </FieldGroup>
      </DialogContent>
      {themeManagerOpen ? (
        <Suspense fallback={null}>
          <ThemeManager open onOpenChange={setThemeManagerOpen} />
        </Suspense>
      ) : null}
    </Dialog>
  )
}
