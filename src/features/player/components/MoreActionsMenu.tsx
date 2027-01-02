import { usePlayerHold } from '../hooks/usePlayerHold'
import { useLibraryPreferences } from '../hooks/useLibraryPreferences'
import { toast as gestureToast } from 'sonner'
import { OpenArtwork } from '../hooks/artChoices'
import { ShareTracks } from '../hooks/shareTracks'
import { OpenTrackInfo } from '../hooks/openTrackInfo'
import { useContext, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { PlaylistAddDialog, PlaylistDeleteDialog } from './PlaylistSongDialogs'
import type { PlayerMoreActions, PlaylistAddRequest, PlaylistDeleteAction, PlaylistDeleteSnapshot } from '../model/playerUiViewModel'
import {
  AddCircle48Regular,
  Bookmark24Regular,
  Cd16Regular,
  CheckmarkCircle48Regular,
  ClosedCaption48Regular,
  DataHistogram24Regular,
  Delete48Regular,
  ErrorCircle48Regular,
  Folder48Regular,
  Guitar24Regular,
  Image48Regular,
  Mic48Regular,
  MusicNote124Regular,
  Share48Regular,
} from '@fluentui/react-icons'
import { PingPongText } from '@/components/PingPongText'
import { buttonVariants } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { Separator } from '@/components/ui/separator'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useSystemIcons } from '@/features/appearance/hooks/useAppearance'
import { IconButton } from '@/features/player/components/IconButton'
import { PressFeedbackButton } from '@/features/player/components/PressFeedbackButton'
import { appCopy } from '@/features/player/model/playerCopy'
import type { ArtworkSourceView } from '@/features/player/hooks/useArtworkVisualResource'
import type { Track } from '@/features/player/model/playerTypes'
import { formatCompactDuration } from '@/features/player/model/trackUtils'
import { StarRating } from './StarRating'
import type { RatingMode } from '../model/trackRating'
import type { TrackRating } from '../model/playerTypes'
import type { SystemIcon } from '@/icons/systemIcons'
import { cn } from '@/lib/utils'
import { ArtworkCanvas } from './ArtworkCanvas'
import { connectMenuCover } from './menuCoverMotion'

type MoreActionsMenuProps = {
  actions?: PlayerMoreActions
  track: Track
  coverSource?: ArtworkSourceView
  coverHost?: HTMLElement
  likeIcon: SystemIcon
  dislikeIcon: SystemIcon
  ratingMode?: RatingMode
  rating?: TrackRating
  onRatingChange?: (rating: TrackRating) => void
  liked: boolean
  disliked: boolean
  onLike: () => void
  onDislike: () => void
  onOpenChange?: (open: boolean) => void
  open?: boolean
}

function MenuAction({ icon: Icon, label, wide = false, onClick, reason, containsTrack, pressed }: {
  icon: SystemIcon
  label: string
  wide?: boolean
  onClick?: () => void
  reason?: string
  containsTrack?: boolean
  pressed?: boolean
}) {
  return <button type="button" className={cn('more-action', wide && 'more-action-wide')} disabled={!onClick}
    aria-label={label} aria-pressed={pressed} data-contains-track={containsTrack} title={!onClick ? reason : undefined} onClick={onClick}>
    <Icon aria-hidden="true" /><span className="more-action-copy"><strong>{label}</strong></span>
  </button>
}

function syncScrollMarker(scroll: HTMLDivElement) {
  const range = scroll.scrollHeight - scroll.clientHeight
  const progress = range > 0 ? scroll.scrollTop / range : 0
  scroll.style.setProperty('--more-scroll-progress', `${Number.isFinite(progress) ? Math.min(1, Math.max(0, progress)) : 0}`)
}

export function MoreActionsMenu({
  actions: suppliedActions,
  track,
  coverSource,
  coverHost,
  likeIcon: LikeIcon,
  dislikeIcon: DislikeIcon,
  ratingMode = 'thumbs',
  rating = 0,
  onRatingChange,
  liked,
  disliked,
  onLike,
  onDislike,
  onOpenChange,
  open,
}: MoreActionsMenuProps) {
  const share = useContext(ShareTracks)
  const openArtwork = useContext(OpenArtwork)
  const openInfo = useContext(OpenTrackInfo)
  const actions = suppliedActions?.trackId === track.id ? suppliedActions : undefined
  const preferences = useLibraryPreferences()
  const showMenuButton = preferences['手势操作/显示菜单按钮'] !== false
  const animateCover = preferences['播放器界面/封面弹窗动画'] !== false
  const menuHold = usePlayerHold('长按菜单按钮', track.id, !!actions?.disabled || !showMenuButton, action => {
    if (action === '添加书签' && actions?.onBookmark) actions.onBookmark()
    else if (action === '歌曲信息' && track.sourcePath && openInfo) openInfo({ ...track, path: track.sourcePath })
    else if (action === '专辑封面' && track.sourcePath && openArtwork) openArtwork({ ...track, path: track.sourcePath })
    else gestureToast.info('当前曲目不支持此操作')
  })
  const [deletion, setDeletion] = useState<{ snapshot: PlaylistDeleteSnapshot; action: PlaylistDeleteAction } | null>(null)
  const [deleteMode, setDeleteMode] = useState<'list' | 'files'>('list')
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const [error, setError] = useState<string | null>(null)
  const [addition, setAddition] = useState<{ request: PlaylistAddRequest; actions: PlayerMoreActions; closing?: boolean } | null>(null)
  const notifyPicker = addition?.actions.onPlaylistPickerOpenChange
  useEffect(() => {
    if (!notifyPicker) return
    notifyPicker(true)
    return () => notifyPicker(false)
  }, [notifyPicker])
  const [membership, setMembership] = useState<{ trackId: string; request: PlaylistAddRequest } | null>(null)
  const prepareAdd = actions?.onPreparePlaylistAdd
  const addScope = actions?.addSnapshot?.scope
  const addKey = actions?.addSnapshot?.songKeys[0]
  // Reuse the picker request as the membership source. Resolve before paint on
  // entry/track changes; never retain a boolean that can drift from its targets.
  const refreshMembership = useCallback(() => {
    if (!prepareAdd || !addKey) return
    const request = prepareAdd({ scope: addScope ?? null, songKeys: [addKey] })
    if (request) setMembership({ trackId: track.id, request })
  }, [prepareAdd, addScope, addKey, track.id])
  useLayoutEffect(() => {
    // A closed menu is mounted for each artwork layer, including rapid track
    // previews. Preparing its picker scans the playlist registry; defer that
    // work until this menu is actually visible. The trigger also refreshes
    // synchronously so the first visible frame retains the membership icon.
    if (!open) return
    let current = true
    queueMicrotask(() => { if (current) refreshMembership() })
    return () => { current = false }
  }, [refreshMembership, open])
  const containsTrack = membership?.trackId === track.id && membership.request.targets.some(target => target.containsAll)
  const beginDelete = () => {
    if (!actions?.deleteSnapshot || !actions.onDeleteSongs || actions.disabled) return
    setDeletion({ snapshot: actions.deleteSnapshot, action: actions.onDeleteSongs })
    setDeleteMode(actions.deleteSnapshot.canRemoveFromList ? 'list' : 'files')
    setError(null)
  }
  const confirmDelete = async () => {
    if (!deletion || busyRef.current) return
    busyRef.current = true
    setBusy(true)
    setError(null)
    try {
      const result = await deletion.action(deletion.snapshot, deleteMode)
      if (!result.failedKeys.length && result.succeededKeys.length && !result.errorMessage) {
        setDeletion(null)
        onOpenChange?.(false)
      } else setError(result.errorMessage || `${result.failedKeys.length} 项未能删除，请重试。`)
    } catch (failure) { setError(failure instanceof Error ? failure.message : '删除失败，请重试。') }
    finally { busyRef.current = false; setBusy(false) }
  }
  const closePicker = () => setAddition(current => current && { ...current, closing: true })
  const menuFocusRef = useRef<HTMLDivElement | null>(null)
  const beginAdd = () => {
    if (!actions?.addSnapshot || actions.disabled) return
    const request = actions.onPreparePlaylistAdd?.(actions.addSnapshot)
    if (!request) { gestureToast.info('暂时无法读取播放列表，请稍后重试'); return }
    onOpenChange?.(false)
    setAddition({ request, actions })
  }
  const navigate = (action: (() => void) | undefined) => action ? () => { onOpenChange?.(false); action() } : undefined
  const captions = actions?.desktopLyrics
  const systemIcons = useSystemIcons()
  const measureMenu = useCallback((menu: HTMLDivElement | null) => {
    menuFocusRef.current = menu
    if (!menu) return
    const leading = menu.querySelector<HTMLElement>('.more-actions-leading')
    const scroll = menu.querySelector<HTMLDivElement>('.more-actions-scroll')
    if (!leading || !scroll) return

    // Measure the actual first two sections, including font metrics and view
    // density, so the scrolling viewport ends exactly at their divider.
    const updateMeasurements = () => {
      menu.style.setProperty('--more-leading-height', `${leading.getBoundingClientRect().height}px`)
      syncScrollMarker(scroll)
    }
    updateMeasurements()
    const observer = new ResizeObserver(updateMeasurements)
    observer.observe(leading)
    observer.observe(scroll)
    const disconnectCover = animateCover ? connectMenuCover(menu, coverHost) : undefined
    return () => {
      disconnectCover?.()
      observer.disconnect()
    }
  }, [animateCover, coverHost])

  return (
    <>
    <Dialog open={open} onOpenChange={next => {
      if (next) { refreshMembership(); actions?.onPrepareNavigation?.() }
      onOpenChange?.(next)
    }}>
      {showMenuButton && <Tooltip>
        <TooltipTrigger
          render={
            <DialogTrigger
              render={
                <PressFeedbackButton
                  {...menuHold}
                  className={cn(
                    buttonVariants({ variant: 'ghost', size: 'icon' }),
                    'cover-press-feedback-button more-button',
                  )}
                  aria-label={appCopy.controls.more}
                  data-slot="button"
                  tone="secondary-container"
                >
                  <systemIcons.more />
                </PressFeedbackButton>
              }
            />
          }
        />
        <TooltipContent>{appCopy.controls.more}</TooltipContent>
      </Tooltip>}

      <DialogContent ref={measureMenu} initialFocus={() => menuFocusRef.current} className="more-actions-menu" overlayClassName="more-actions-overlay menu-motion-overlay" showCloseButton={false}>
        <div className="more-actions-scroll" onScroll={(event) => syncScrollMarker(event.currentTarget)}>
          <DialogTitle className="sr-only">{appCopy.moreMenu.title}</DialogTitle>
          <DialogDescription className="sr-only">{track.title}</DialogDescription>

          <div className="more-actions-leading">
            <section className="more-track-group" aria-label={appCopy.moreMenu.title}>
              <div className="more-track-summary">
                <div className="more-menu-cover">
                  {coverSource
                    ? <ArtworkCanvas source={coverSource} label={`${track.title} 封面`} />
                    : (
                      <span className="more-menu-cover-mark">
                        <systemIcons.music aria-hidden="true" />
                      </span>
                    )}
                </div>
                <div className="more-track-details">
                  <PingPongText as="strong" className="more-track-title" text={track.title} />
                  <PingPongText className="more-track-byline" text={`${track.artist} - ${track.album}`} />
                  <div className="more-track-meta">
                    <span><MusicNote124Regular />{formatCompactDuration(track.durationSeconds)} | {track.fileExtension ?? 'flac'}</span>
                  </div>
                  <div className="more-feedback-actions">
                    {ratingMode === 'stars' ? <StarRating key={track.id} value={rating} onChange={value => onRatingChange?.(value)} disabled={!onRatingChange} /> : <>
                    <IconButton
                      className="more-feedback-action"
                      animated
                      pressFeedback
                      icon={LikeIcon}
                      label={appCopy.controls.like}
                      selected={liked}
                      onClick={onLike}
                    />
                    <IconButton
                      className="more-feedback-action"
                      animated
                      pressFeedback
                      icon={DislikeIcon}
                      label={appCopy.controls.dislike}
                      selected={disliked}
                      onClick={onDislike}
                    />
                    </>}
                  </div>
                </div>
              </div>
            </section>

            <Separator />

            <section className="more-action-grid" aria-label={appCopy.moreMenu.title}>
              <MenuAction icon={Delete48Regular} label={appCopy.moreMenu.delete} wide onClick={actions?.deleteSnapshot && actions.onDeleteSongs && !actions.disabled ? beginDelete : undefined} />
              <MenuAction icon={containsTrack ? CheckmarkCircle48Regular : AddCircle48Regular} label={appCopy.moreMenu.playlist} containsTrack={containsTrack} onClick={actions?.addSnapshot && actions.onPreparePlaylistAdd && actions.onAddToPlaylist && !actions.disabled ? beginAdd : undefined} />
              <MenuAction icon={Bookmark24Regular} label={appCopy.moreMenu.bookmark} onClick={actions?.onBookmark && !actions.disabled ? () => { if (actions.onBookmark?.()) onOpenChange?.(false) } : undefined} />
              <MenuAction icon={Image48Regular} label={appCopy.moreMenu.cover} wide onClick={openArtwork && track.sourcePath ? navigate(() => openArtwork({ ...track, path: track.sourcePath })) : undefined} />
              <MenuAction icon={ErrorCircle48Regular} label={appCopy.moreMenu.info} onClick={openInfo && track.sourcePath ? () => { onOpenChange?.(false); openInfo({ ...track, path: track.sourcePath }) } : undefined} />
              <MenuAction icon={captions?.enabled ? systemIcons.captionsSelected : ClosedCaption48Regular} label={appCopy.controls.desktopLyrics}
                pressed={captions?.enabled} onClick={captions?.busy ? undefined : navigate(captions?.toggle)} />
            </section>

            <Separator />
          </div>

          <section className="more-action-grid more-action-grid-secondary" aria-label={appCopy.moreMenu.title}>
            <MenuAction icon={Mic48Regular} label={appCopy.moreMenu.artist} onClick={navigate(actions?.onArtist)} reason={actions?.navigationUnavailableReason} />
            <MenuAction icon={Cd16Regular} label={appCopy.moreMenu.album} onClick={navigate(actions?.onAlbum)} reason={actions?.navigationUnavailableReason} />
            <MenuAction icon={Guitar24Regular} label={appCopy.moreMenu.genre} onClick={navigate(actions?.onGenre)} reason={actions?.navigationUnavailableReason} />
            <MenuAction icon={Share48Regular} label={appCopy.moreMenu.share}
              onClick={share && track.sourcePath ? navigate(() => share([{ id: track.id, title: track.title, path: track.sourcePath }])) : undefined} />
            <MenuAction icon={Folder48Regular} label={appCopy.moreMenu.folder} onClick={navigate(actions?.onFolder)} reason={actions?.navigationUnavailableReason} />
            <MenuAction icon={DataHistogram24Regular} label={appCopy.moreMenu.listeningHistory} onClick={navigate(actions?.onListeningHistory)} />
          </section>
        </div>
      </DialogContent>
      <PlaylistDeleteDialog snapshot={deletion?.snapshot} open={Boolean(deletion)} mode={deleteMode} canRemoveFromList={deletion?.snapshot.canRemoveFromList ?? false} busy={busy} error={error}
        onCancel={() => { setDeletion(null); setError(null) }} onModeChange={mode => { setDeleteMode(mode); setError(null) }} onConfirm={() => { void confirmDelete() }} />
    </Dialog>
    {addition ? <PlaylistAddDialog request={addition.request} active={!addition.closing} onClosed={() => setAddition(null)}
      selection={{
        onAddToPlaylist: addition.actions.onAddToPlaylist,
        onRemoveFromPlaylist: addition.actions.onRemoveFromPlaylist,
        onRefreshAddToPlaylist: addition.actions.onPreparePlaylistAdd,
        onCreateAddPlaylist: addition.actions.onCreateAddPlaylist,
      }}
      onCancel={closePicker} onDone={closePicker} /> : null}
    </>
  )
}
