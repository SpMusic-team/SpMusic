import type { PlayerMoreActions } from '@/features/player/model/playerUiViewModel'
import { memo, useCallback, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { motion } from 'motion/react'
import { Button } from '@/components/ui/button'
import { useAppearanceMotion, useSystemIcons } from '@/features/appearance/hooks/useAppearance'
import { appCopy } from '@/features/player/model/playerCopy'
import { StarRating } from './StarRating'
import type { RatingMode } from '../model/trackRating'
import type { TrackRating } from '../model/playerTypes'
import type { SystemIcon } from '@/icons/systemIcons'
import type { ArtworkVisualLayer } from '@/features/player/hooks/useArtworkVisualResource'
import { playerViewTransitionLayoutId } from '@/features/player/model/playerViewTransition'
import { ArtworkCanvas } from './ArtworkCanvas'
import { IconButton } from './IconButton'
import { MoreActionsMenu } from './MoreActionsMenu'

type CoverPanelProps = {
  canvasHost: HTMLDivElement
  layer: ArtworkVisualLayer | null
  likeIcon: SystemIcon
  dislikeIcon: SystemIcon
  ratingMode?: RatingMode
  rating?: TrackRating
  onRatingChange?: (rating: TrackRating) => void
  liked: boolean
  disliked: boolean
  onLike: () => void
  onDislike: () => void
  onReady: () => void
  onLoadError: () => void
  ownsPlayerViewTransition: boolean
  onMoreOpenChange?: (open: boolean) => void
  moreActions?: PlayerMoreActions
  moreOpen?: boolean
  onCollapse: () => void
}

export const CoverPanel = memo(function CoverPanel({
  canvasHost,
  layer,
  likeIcon,
  dislikeIcon,
  ratingMode = 'thumbs',
  rating = 0,
  onRatingChange,
  liked,
  disliked,
  onLike,
  onDislike,
  onReady,
  onLoadError,
  ownsPlayerViewTransition,
  onMoreOpenChange,
  moreActions,
  moreOpen,
  onCollapse,
}: CoverPanelProps) {
  const systemIcons = useSystemIcons()
  const appearanceMotion = useAppearanceMotion()
  const track = layer?.track
  const artwork = layer?.artwork
  const phase = layer?.phase
  const coverSource = layer?.resource.view
  // Motion needs a new projection node when the shared layout owner changes.
  // Keep the painted canvas with the card across those remounts. The ref runs
  // before the sibling portal's layout effect measures the visible canvas.
  const attachCanvas = useCallback((node: HTMLDivElement | null) => {
    if (node) node.appendChild(canvasHost)
  }, [canvasHost])
  const sharedLayoutId = ownsPlayerViewTransition
    ? playerViewTransitionLayoutId('cover', track?.id)
    : undefined
  const coverFrameKey = sharedLayoutId ?? 'unshared-cover'

  useEffect(() => {
    if (phase === 'incoming' && !coverSource) onReady()
  }, [coverSource, onReady, phase])

  return (
    <article
      className="cover-column"
    >
      <motion.div
        key={coverFrameKey}
        className="cover-frame"
        layoutId={sharedLayoutId}
        transition={{ layout: appearanceMotion.playerViewTransition }}
      >
        <div
          className="cover-art"
          data-has-image={Boolean(coverSource)}
        >
          <div ref={attachCanvas} hidden={!coverSource} />
          {layer && track && artwork ? <>
            {!coverSource ? <div className="cover-mark"><systemIcons.music /><strong>{appCopy.productName}</strong><span>LOCAL LISTENING</span></div> : null}
            <Button
              className="cover-collapse-button"
              variant="ghost"
              type="button"
              aria-label={appCopy.controls.playlistPage}
              onClick={(event) => {
                if (event.detail === 0) onCollapse()
              }}
            />
            <div className="cover-actions">
              <div className="cover-feedback" data-rating-mode={ratingMode}>
                {ratingMode === 'stars' ? <StarRating key={track.id} value={rating} onChange={value => onRatingChange?.(value)} disabled={!onRatingChange || phase !== 'active'} /> : <>
                <IconButton animated pressFeedback icon={likeIcon} label={appCopy.controls.like} selected={liked} onClick={onLike} />
                <IconButton animated pressFeedback icon={dislikeIcon} label={appCopy.controls.dislike} selected={disliked} onClick={onDislike} />
                </>}
              </div>
              <MoreActionsMenu
                coverHost={canvasHost}
                track={track}
                coverSource={artwork.id === track.id ? coverSource : undefined}
                likeIcon={likeIcon}
                dislikeIcon={dislikeIcon}
                ratingMode={ratingMode}
                rating={rating}
                onRatingChange={phase === 'active' ? onRatingChange : undefined}
                liked={liked}
                disliked={disliked}
                onLike={onLike}
                onDislike={onDislike}
                onOpenChange={onMoreOpenChange}
                actions={moreActions}
                open={moreOpen}
              />
            </div>
          </> : null}
        </div>
      </motion.div>
      {createPortal(
        <ArtworkCanvas
          className="cover-image"
          standby={layer?.phase === 'preview'}
          source={coverSource}
          repaintKey={coverFrameKey}
          label={artwork && track && artwork.id === track.id ? `${track.title} 封面` : undefined}
          onReady={onReady}
          onError={onLoadError}
        />,
        canvasHost,
      )}
    </article>
  )
})
