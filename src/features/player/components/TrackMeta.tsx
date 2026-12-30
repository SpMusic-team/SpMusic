import { toast } from 'sonner'
import type { PlayerMoreActions } from '../model/playerUiViewModel'
import { gesture, holdDelay } from '../model/playerGestures'
import { useLibraryPreferences } from '../hooks/useLibraryPreferences'
import { PingPongText } from '@/components/PingPongText'
import { Button } from '@/components/ui/button'
import { usePlaylistCardLongPress } from '../hooks/usePlaylistCardLongPress'
import { motion } from 'motion/react'
import { useAppearanceMotion } from '@/features/appearance/hooks/useAppearance'
import type { ArtworkVisualLayer } from '@/features/player/hooks/useArtworkVisualResource'
import { playerViewTransitionLayoutId } from '@/features/player/model/playerViewTransition'

type TrackMetaProps = {
  layer: ArtworkVisualLayer | null
  ownsPlayerViewTransition: boolean
  interactive?: boolean
  onMore?: () => void
  actions?: PlayerMoreActions
  onConsumedPointer?: (pointer: { pointerId: number; pointerType: string }) => void
}

export function TrackMeta({ layer, ownsPlayerViewTransition, interactive = false, onMore, actions, onConsumedPointer }: TrackMetaProps) {
  const appearanceMotion = useAppearanceMotion()
  const track = layer?.track
  const phase = layer?.phase
  const settings = useLibraryPreferences()
  const scroll = settings['播放器界面/长文本动画显示'] !== false
  const subtitle = settings['外观/曲目副标题']
  const artistText = track?.stream
    ? track.artist.trim() || track.stream.url
    : subtitle === '仅艺术家' ? track?.artist
    : (subtitle === '专辑和艺术家' ? [track?.album, track?.artist] : [track?.artist, track?.album]).filter(Boolean).join(' - ')
  const sharedLayoutId = ownsPlayerViewTransition
    ? playerViewTransitionLayoutId('copy', track?.id)
    : undefined
  function resolve(action: string) {
    if (action === '禁用') return undefined
    if ((action === '专辑' || action === '文件夹') && actions?.onTrackDestination) {
      return () => actions.onTrackDestination?.(action === '专辑' ? 'album' : 'folder')
    }
    const execute = action === '更多操作' ? onMore : action === '艺术家歌曲' ? actions?.onArtistSongs
      : action === '专辑' ? actions?.onAlbum : actions?.onFolder
    return execute ?? (() => toast.info(actions?.navigationUnavailableReason ?? '当前曲目没有对应的媒体库页面'))
  }
  const titleTap = resolve(gesture(settings, '标题点击'))
  const artistTap = resolve(gesture(settings, '第二行点击'))
  const shared = { identity: track?.id ?? '', delay: holdDelay(settings), disabled: !interactive, selectMode: false, onConsumedPointer }
  const titlePress = usePlaylistCardLongPress({ ...shared, onEnterSelectMode: resolve(gesture(settings, '标题长按')) })
  const artistPress = usePlaylistCardLongPress({ ...shared, onEnterSelectMode: resolve(gesture(settings, '第二行长按')) })

  return (
    <motion.div
      // Keep the projection node's mount-time identity in sync with its owner.
      key={sharedLayoutId ?? 'unshared-copy'}
      className="track-pills"
      layoutId={sharedLayoutId}
      transition={{ layout: appearanceMotion.playerViewTransition }}
      aria-live={phase === 'active' ? 'polite' : undefined}
    >
      {track ? <>
        <Button variant="ghost" className="track-pill title-pill" disabled={!interactive} aria-label={`${track.title}，更多操作`}
          onPointerDown={titlePress.onPointerDown} onContextMenu={titlePress.onContextMenu}
          onClick={event => { if (!titlePress.consumeClick(event)) (event.detail === 0 ? onMore : titleTap)?.() }}>
          <PingPongText scroll={scroll} text={track.title} />
        </Button>
        <Button variant="ghost" className="track-pill artist-pill" disabled={!interactive} aria-label={`${artistText}，所有艺术家歌曲`}
          onPointerDown={artistPress.onPointerDown} onContextMenu={artistPress.onContextMenu}
          onClick={event => { if (!artistPress.consumeClick(event)) (event.detail === 0 ? actions?.onArtistSongs : artistTap)?.() }}>
          <PingPongText scroll={scroll} text={artistText ?? ''} />
        </Button>
      </> : null}
    </motion.div>
  )
}
