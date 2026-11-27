import { toast } from 'sonner'
import type { useSystemIcons } from '@/features/appearance/hooks/useAppearance'
import { appCopy } from '@/features/player/model/playerCopy'
import type { ShuffleMode } from '@/features/player/model/playbackModes'
import type { SystemIcon } from '@/icons/systemIcons'

export type PlaybackModePresentation = {
  icon: SystemIcon
  label: string
  pressed: boolean
}

const playbackModeToastId = 'player-playback-mode'
let pagePlaybackToastSequence = 0
let pagePlaybackToastId: string | undefined

export function getShuffleModePresentation(
  mode: ShuffleMode,
  systemIcons: ReturnType<typeof useSystemIcons>,
): PlaybackModePresentation {
  const presentations: Record<ShuffleMode, PlaybackModePresentation> = {
    none: { icon: systemIcons.shuffleOff, label: appCopy.controls.shuffleOff, pressed: false },
    'shuffle-all': { icon: systemIcons.shuffle, label: appCopy.controls.shuffleAll, pressed: true },
    'shuffle-category-order': { icon: systemIcons.shuffleCategoryOrder, label: appCopy.controls.shuffleCategoryOrder, pressed: true },
    'shuffle-category-random': { icon: systemIcons.shuffleCategoryRandom, label: appCopy.controls.shuffleCategoryRandom, pressed: true },
    'shuffle-songs-and-categories': { icon: systemIcons.shuffleSongsAndCategories, label: appCopy.controls.shuffle, pressed: true },
  }
  return presentations[mode]
}

export function showPlaybackModeToast({ icon: ModeIcon, label }: PlaybackModePresentation, options?: { replay?: boolean }) {
  let id = playbackModeToastId
  if (options?.replay) {
    if (pagePlaybackToastId) toast.dismiss(pagePlaybackToastId)
    id = `player-page-shuffle-${++pagePlaybackToastSequence}`
    pagePlaybackToastId = id
  }
  toast.custom(
    () => (
      <div className="playback-mode-toast">
        <ModeIcon aria-hidden="true" />
        <span>{label}</span>
      </div>
    ),
    {
      id,
      className: 'playback-mode-toast-shell',
      duration: 2500,
      position: 'top-center',
      unstyled: true,
    },
  )
}
