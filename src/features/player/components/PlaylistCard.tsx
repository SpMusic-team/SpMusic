import { useDisplayedArt } from '../hooks/useDisplayedArt'
import pendingQueueGlyph from '@/assets/selection-panel/queue.svg'
import { playlistCardContentShape } from '../model/playlistTrackSummary'
import type { TrackRating } from '../model/playerTypes'
import type { RatingMode } from '../model/trackRating'
import { SongRatingBadge } from './SongRating'
import { useSongRating, visibleSongRating } from '../hooks/useSongRating'
import { memo, useCallback, useLayoutEffect, useSyncExternalStore, type CSSProperties, type SyntheticEvent } from 'react'
import { EqualIcon } from 'lucide-react'
import { useSystemIcons } from '@/features/appearance/hooks/useAppearance'
import { PlaylistCoverImage } from '@/features/player/components/PlaylistCoverImage'
import { usePlaylistCardLongPress } from '@/features/player/hooks/usePlaylistCardLongPress'
import { appCopy } from '@/features/player/model/playerCopy'
import type { PlaylistTrackItemViewModel } from '@/features/player/model/playerUiViewModel'
import type { PlaylistArtworkSource } from '@/features/player/model/playlistArtworkStore'
import type { CoverPresentation } from '@/features/player/model/playlistCoverReadiness'
import checkbox from '@/assets/song-card/checkbox-unchecked.svg'
import arrowMove from '@/assets/song-card/arrow-move.svg'
import streamGlyph from '@/assets/media-library/streams-root.svg'

type PlaylistCardProps = {
  queued?: boolean
  hideRating?: boolean
  rating?: TrackRating
  ratingMode?: RatingMode
  playCount?: number
  track: PlaylistTrackItemViewModel
  artworkSource?: PlaylistArtworkSource
  fallbackArtworkSource?: PlaylistArtworkSource
  positionMs?: number
  songKey?: string
  coverUrl?: string
  /**
   * The owner's published snapshot for `coverUrl`.
   *
   * Without it a card renders the URL but its load/error reports carry no token,
   * which means the owner cannot verify that the report describes the presentation
   * it committed. The store-backed callers therefore pass the presentation, not
   * just its URL.
   */
  coverPresentation?: CoverPresentation
  index?: number
  current: boolean
  unavailable: boolean
  canSelectUnavailable?: boolean
  canActivate: boolean
  selectMode: boolean
  showReorderHandle?: boolean
  selected: boolean
  artworkVisible: boolean
  pulseAllowed?: boolean
  denseTile?: boolean
  showExtendedMetadata: boolean
  showAudioFormatOnly?: boolean
  contentVisible: boolean
  contentRepresentative: boolean
  contentShape?: number
  coverFailed: boolean
  onCoverFailed: (trackId: string, source: string) => void
  onActivate: (trackId: string) => void
  onToggleSelect: (trackId: string) => void
  onEnterSelectMode?: (trackId: string) => void
}

// `idle` is off-window (nothing requested yet), `loading` waits for local
// artwork, `empty` has no artwork at all, `error` exhausted the fallback chain.
type PlaylistCardCoverState = 'ready' | 'loading' | 'empty' | 'idle' | 'error'

const COVER_STAGGER_STEP_MS = 120
const COVER_STAGGER_PHASES = 7

// Dense cards mount in batches. Share the wake-up, but preserve each
// placeholder's original 350 ms lead-in and stagger with elapsed time.
const pendingPulses = new Map<HTMLButtonElement, number>()
let pulseTimer: number | undefined
function preparePendingPulses() {
  pulseTimer = undefined
  const now = performance.now()
  for (const [button, start] of pendingPulses) {
    const elapsed = now - start
    // Map order is mount order. Prepare a frame's worth of cards together.
    if (elapsed < 234) {
      pulseTimer = window.setTimeout(preparePendingPulses, 250 - elapsed)
      break
    }
    pendingPulses.delete(button)
    button.style.setProperty('--cover-pulse-elapsed', `${elapsed}ms`)
    delete button.dataset.pulsePending
  }
}

function prepareCoverPulse(button: HTMLButtonElement | null) {
  if (!button) return
  button.dataset.pulsePending = 'true'
  pendingPulses.set(button, performance.now())
  pulseTimer ??= window.setTimeout(preparePendingPulses, 250)
  return () => {
    if (pendingPulses.delete(button)) {
      if (!pendingPulses.size) {
        window.clearTimeout(pulseTimer)
        pulseTimer = undefined
      }
      delete button.dataset.pulsePending
    } else {
      button.style.removeProperty('--cover-pulse-elapsed')
    }
  }
}

const cardStyles = Array.from({ length: 32 }, (_, shape) => Array.from({ length: COVER_STAGGER_PHASES }, (_, phase) => ({
  '--cover-placeholder-stagger': `${phase * COVER_STAGGER_STEP_MS}ms`,
  '--playlist-card-slot-min-height': `var(--playlist-content-height-${shape}, 0px)`,
}) as CSSProperties))

function SongCardGlyph({ src, className }: { src: string; className: string }) {
  return <span className={`playlist-card-glyph ${className}`} style={{ maskImage: `url("${src}")` }} />
}

export function SongCardCheckbox() {
  return <span className="playlist-card-checkbox" aria-hidden="true">
    <SongCardGlyph className="playlist-card-checkbox-icon" src={checkbox} />
    <span className="playlist-card-checkbox-fill" />
    <svg className="playlist-card-checkbox-check" viewBox="0 0 24 24" fill="none"><path pathLength="1" d="m6 12 4 4 8-8" /></svg>
  </span>
}

function formatTrackClock(durationSeconds?: number): string | null {
  if (durationSeconds == null || !Number.isFinite(durationSeconds) || durationSeconds <= 0) return null
  const seconds = Math.floor(durationSeconds)
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

function useCardArtwork(source: PlaylistArtworkSource | undefined, trackId: string) {
  const key = source?.keyByTrackId.get(trackId)
  const subscribe = useCallback((listener: () => void) => key && source
    ? source.store.subscribe(key, listener) : () => {}, [key, source])
  const snapshot = useCallback(() => key && source ? source.store.getSnapshot(key) : undefined, [key, source])
  return useSyncExternalStore(subscribe, snapshot, () => undefined)
}

export const PlaylistCard = memo(function PlaylistCard({
  queued: suppliedQueued, hideRating = false, rating: suppliedRating, ratingMode: suppliedRatingMode, playCount,
  track,
  artworkSource,
  fallbackArtworkSource,
  songKey,
  positionMs,
  coverUrl,
  coverPresentation,
  index = 0,
  current,
  unavailable,
  canSelectUnavailable = false,
  canActivate,
  selectMode,
  showReorderHandle = true,
  selected,
  artworkVisible,
  pulseAllowed = true,
  denseTile,
  showExtendedMetadata,
  showAudioFormatOnly,
  contentVisible,
  contentRepresentative,
  contentShape = playlistCardContentShape(track),
  coverFailed,
  onCoverFailed,
  onActivate,
  onToggleSelect,
  onEnterSelectMode,
}: PlaylistCardProps) {
  const queued = suppliedQueued ?? false
  const inheritedRating = useSongRating(track.id)
  const ratingMode = suppliedRatingMode ?? inheritedRating.mode
  const rating = hideRating || playCount !== undefined ? undefined : visibleSongRating(suppliedRating ?? inheritedRating.rating, ratingMode)
  const visual = useCardArtwork(artworkSource, track.id)
  const fallback = useCardArtwork(fallbackArtworkSource, track.id)
  const fallbackKey = fallbackArtworkSource?.keyByTrackId.get(track.id)
  const choice = useDisplayedArt('id:' + track.id, track, undefined, contentVisible && artworkVisible && !unavailable)
  const hasArtworkOverride = choice !== undefined
  useLayoutEffect(() => {
    if (hasArtworkOverride || !contentVisible || !artworkVisible || visual?.coverThumbnail || !fallback?.coverThumbnail
      || !fallbackKey || !fallbackArtworkSource) return
    // A newly displayed fallback needs a lease before paint even when its
    // owner deliberately skips a shell-wide render for this thumbnail.
    return fallbackArtworkSource.store.retain(fallbackKey)
  }, [hasArtworkOverride, contentVisible, artworkVisible, visual?.coverThumbnail, fallback, fallbackKey, fallbackArtworkSource])
  // Most recycled tiles only read the image and its presentation token.
  // Materialize the full track projection only for the richer card below.
  const thumbnail = hasArtworkOverride ? undefined : artworkSource
    ? visual?.coverThumbnail ?? fallback?.coverThumbnail : track.coverThumbnail
  const hasLocalArtwork = hasArtworkOverride ? Boolean(choice) : artworkSource
    ? visual?.hasLocalArtwork ?? track.hasLocalArtwork ?? fallback?.hasLocalArtwork
    : track.hasLocalArtwork
  const presentation = hasArtworkOverride ? undefined : artworkSource
    ? visual?.presentation ?? fallback?.presentation : track.coverPresentation
  if (hasArtworkOverride) {
    coverUrl = choice ?? undefined
    coverPresentation = undefined
  }
  const disabled = (unavailable && !(selectMode && canSelectUnavailable)) || (!selectMode && !canActivate)
  const longPress = usePlaylistCardLongPress({ identity: songKey ?? track.id,
    disabled: disabled || !contentVisible, selectMode, onEnterSelectMode })
  const handleClick = (event: React.MouseEvent<HTMLButtonElement>) => {
    if (longPress.consumeClick(event)) return
    if (selectMode) onToggleSelect(songKey ?? track.id)
    else onActivate(songKey ?? track.id)
  }
  const title = track.title
  const label = unavailable
    ? title ? `${title} · ${appCopy.playlistPage.moreUnavailable}` : appCopy.playlistPage.moreUnavailable
    : title
  // `hasLocalArtwork` is only written once metadata hydration lands, so an
  // undefined value means "not known yet" rather than "no artwork". Treating it
  // as missing flashed the note glyph on every card during fast scrolling and
  // then removed it again when hydration arrived. Unknown stays quiet: no glyph
  // and no pulse until we actually know which state the track is in.
  //
  // `error` currently has no producer in the real pipeline: artwork that never
  // arrives (retry budget spent, or a cover that only exists as a data URL and
  // never requests a thumbnail) is indistinguishable from artwork that is still
  // coming, so the card keeps the quiet surface instead of claiming there is no
  // cover. The state stays in the machine for the moment the visual pipeline can
  // report a dropped entry, and `error` outranks `loading` for that case.
  const coverState: PlaylistCardCoverState = coverUrl || thumbnail
    ? 'ready'
    : artworkVisible
      ? coverFailed
        ? 'error'
        : hasLocalArtwork === true
          ? 'loading'
          : hasLocalArtwork === false ? 'empty' : 'idle'
    : 'idle'

  // Keep the button's text and cover box mounted when a thumbnail arrives.
  // Only the image owns per-track reveal and error state.
  const plainTile = denseTile && contentVisible && !selectMode && !unavailable
    && !track.stream && !queued && rating === undefined && playCount === undefined
    && (coverState === 'idle' || coverState === 'loading'
      || (thumbnail && !coverUrl && !showExtendedMetadata && !showAudioFormatOnly && positionMs === undefined))

  return (
    <button
      ref={denseTile && pulseAllowed && coverState === 'loading' ? prepareCoverPulse : undefined}
      type="button"
      className="playlist-card"
      data-source-kind={track.stream ? 'stream' : undefined}
      data-playlist-track-id={track.id}
      data-has-play-count={(playCount !== undefined || rating !== undefined || queued) || undefined}
      data-song-key={songKey}
      data-cover-state={coverState}
      data-pulse-suppressed={!pulseAllowed && coverState === 'loading' ? 'true' : undefined}
      data-content-visible={contentVisible ? 'true' : 'false'}
      data-content-representative={contentRepresentative ? 'true' : undefined}
      data-content-shape={contentShape}
      style={cardStyles[contentShape]![Math.abs(index) % COVER_STAGGER_PHASES]}
      data-current={current ? 'true' : undefined}
      data-unavailable={unavailable ? 'true' : undefined}
      data-selected={selected ? 'true' : undefined}
      data-select-mode={selectMode ? 'true' : undefined}
      aria-current={current ? 'true' : undefined}
      aria-pressed={selectMode ? selected : undefined}
      disabled={disabled}
      title={label}
      aria-label={rating !== undefined ? `${label} · ${rating} 星` : playCount === undefined ? label : `${label} · 累计播放 ${playCount} 次`}
      onClick={handleClick}
      onPointerDown={longPress.onPointerDown}
      onContextMenu={longPress.onContextMenu}
    >
      {plainTile ? <>
        <span className="playlist-card-cover" aria-hidden="true">
          {thumbnail && <PlaylistCoverImage key={track.id} className="playlist-card-cover-image"
            image={thumbnail} reveal presentation={presentation} />}
        </span>
        <span className="playlist-card-title">{title}</span>
        {track.artist?.trim() ? <span className="playlist-card-artist">{track.artist.trim()}</span> : null}
      </> : contentVisible ? <PlaylistCardContent key={track.id}
        track={hasArtworkOverride ? {
          ...track, coverThumbnail: undefined, coverImage: undefined, coverImageFallback: undefined,
          hasLocalArtwork, coverPresentation: undefined,
        } : artworkSource ? {
          ...track, coverTone: visual?.coverTone ?? track.coverTone,
          coverThumbnail: thumbnail, hasLocalArtwork, coverPresentation: presentation,
        } : track}
        queued={queued} rating={rating} ratingMode={ratingMode} playCount={playCount} positionMs={positionMs} songKey={songKey} coverUrl={coverUrl} coverPresentation={coverPresentation} artworkVisible={artworkVisible}
        selectMode={selectMode} showReorderHandle={showReorderHandle} unavailable={unavailable} showExtendedMetadata={showExtendedMetadata} showAudioFormatOnly={showAudioFormatOnly}
        coverState={coverState} coverFailed={coverFailed} onCoverFailed={onCoverFailed} /> : null}
    </button>
  )
})

function PlaylistCardContent({ queued, rating, ratingMode, playCount, track, positionMs, songKey, coverUrl, coverPresentation, artworkVisible, selectMode, showReorderHandle, unavailable, showExtendedMetadata, showAudioFormatOnly, coverState, coverFailed, onCoverFailed }: Pick<PlaylistCardProps, 'queued' | 'rating' | 'ratingMode' | 'playCount' | 'track' | 'positionMs' | 'songKey' | 'coverUrl' | 'coverPresentation' | 'artworkVisible' | 'selectMode' | 'showReorderHandle' | 'unavailable' | 'showExtendedMetadata' | 'showAudioFormatOnly' | 'coverFailed' | 'onCoverFailed'> & { coverState: PlaylistCardCoverState }) {
  const systemIcons = useSystemIcons()
  // A tile shows the count only inside the cover. Its grid already centers
  // the number, so it needs neither the flex wrapper nor a second row badge.
  const tileCount = playCount !== undefined && !queued && !showExtendedMetadata && !showAudioFormatOnly
  const badge = tileCount ? playCount : rating !== undefined || playCount !== undefined || queued ? <span className="playlist-card-badges">{rating !== undefined ? <SongRatingBadge rating={rating} mode={ratingMode ?? 'thumbs'} /> : playCount}{queued ? <span className={ratingMode === 'stars' ? 'playlist-card-glyph playlist-card-queue-mark is-stars' : 'playlist-card-glyph playlist-card-queue-mark'} aria-label="队列未播放" style={{ maskImage: `url("${pendingQueueGlyph}")` }} /> : null}</span> : undefined
  const coverSource = coverUrl ?? track.coverImage ?? track.coverImageFallback
  const coverMarkVisible = Boolean(track.stream && coverState !== 'ready') || coverState === 'empty' || coverState === 'error'
  // Empty text means "unknown", so a missing artist/album must not leave an
  // empty line behind. `playlistCardContentShape` already counts these bits.
  const artistText = track.artist?.trim() ?? ''
  const albumText = track.album?.trim() ?? ''
  const artistAlbum = showExtendedMetadata && albumText && albumText !== artistText
    ? artistText ? `${artistText} - ${albumText}` : albumText
    : artistText
  const bitDepth = track.audioFormat?.bitDepth
  const showAudioFormat = showExtendedMetadata || showAudioFormatOnly
  const formatBadge = showAudioFormat ? badge : undefined
  const formatParts = showAudioFormat ? [formatTrackClock(track.durationSeconds), track.fileExtension?.toLowerCase()].filter((part): part is string => Boolean(part)) : []
  if (positionMs !== undefined) formatParts.unshift(formatTrackClock(positionMs / 1000) ?? '0:00')
  if (showAudioFormat && bitDepth != null && Number.isFinite(bitDepth) && bitDepth >= 24) formatParts.push(`${bitDepth}bit`)
  const handleCoverError = (event: SyntheticEvent<HTMLImageElement>) => {
    const image = event.currentTarget
    const fallback = track.coverImageFallback
    if (fallback && image.dataset.fallbackAttempted !== 'true' && image.src !== new URL(fallback, window.location.href).href) {
      image.dataset.fallbackAttempted = 'true'
      image.src = fallback
    } else {
      image.hidden = true
      if (coverSource) onCoverFailed(songKey ?? track.id, `${coverSource}\0${fallback ?? ''}`)
    }
  }
  return <>
      <span className="playlist-card-cover" aria-hidden="true">
        {coverUrl ? (
          <PlaylistCoverImage className="playlist-card-cover-image" src={coverUrl} reveal presentation={coverPresentation} onError={handleCoverError} />
        ) : track.coverThumbnail ? (
          <PlaylistCoverImage className="playlist-card-cover-image" image={track.coverThumbnail} reveal presentation={track.coverPresentation} />
        ) : !coverFailed && artworkVisible && track.hasLocalArtwork === false && coverSource ? (
          <PlaylistCoverImage key={`${coverSource}\0${track.coverImageFallback ?? ''}`} className="playlist-card-cover-image" src={coverSource} reveal onError={handleCoverError} />
        ) : null}
        {coverMarkVisible ? (
          <span className="playlist-card-cover-mark">
            {track.stream ? <SongCardGlyph className="playlist-card-stream-cover-mark" src={streamGlyph} /> : <systemIcons.music />}
          </span>
        ) : null}
        {badge != null ? <span className="playlist-card-play-count playlist-card-cover-play-count">{badge}</span> : null}
        {unavailable ? <span className="playlist-card-cover-state">{appCopy.playlistPage.moreUnavailable}</span> : null}
        {/* Selection controls are structurally bound to selection mode: outside it
            a card mounts no mask-image glyph and no per-card SVG, which is what kept
            a non-virtualized list at two extra subtree layers per row. The reorder
            handle lives here too, and both of its readers resolve it at event time
            (`usePlaylistSongReorder` reads `event.target.closest('[data-reorder-handle]')`,
            `useCollectionLayout` marks a gesture invalid the same way), so the mount
            is mounted only when selection mode and the current view allow it. */}
        {selectMode ? <span className="playlist-card-cover-selection" aria-hidden="true">
          <SongCardCheckbox />
          {showReorderHandle ? <span className="playlist-card-move" data-reorder-handle><SongCardGlyph className="playlist-card-move-icon" src={arrowMove} /></span> : null}
        </span> : null}
      </span>
      <span className="playlist-card-copy">
        <span className="playlist-card-title">{track.title}</span>
        {!tileCount && badge != null ? <span className="playlist-card-play-count playlist-card-compact-play-count" aria-hidden="true">{badge}</span> : null}
        {track.stream ? <>
          <span className="playlist-card-stream-url" title={artistText || track.stream.url}>{artistText || track.stream.url}</span>
          <span className="playlist-card-stream-source"><systemIcons.music aria-hidden="true" /><span>流</span>{badge != null ? <span className="playlist-card-play-count playlist-card-stream-rating">{badge}</span> : null}</span>
        </> : artistAlbum ? <span className="playlist-card-artist">{artistAlbum}</span> : null}
        {!track.stream && (formatParts.length || formatBadge != null) ? (
          <span className="playlist-card-format">
            {formatParts.length ? <systemIcons.music aria-hidden="true" /> : null}
            {formatParts.map((part, index) => (
              <span key={`${part}-${index}`}>
                {index > 0 ? <span className="playlist-card-format-separator" aria-hidden="true"> | </span> : null}
                {part}
              </span>
            ))}
            {formatBadge != null ? <span className="playlist-card-play-count" aria-hidden="true">{badge}</span> : null}
          </span>
        ) : null}
      </span>
      {selectMode ? <span className="playlist-card-selection-actions" aria-hidden="true">
        {showReorderHandle ? <span className="playlist-card-row-move" data-reorder-handle><EqualIcon aria-hidden="true" strokeWidth={3} /></span> : null}
        <SongCardCheckbox />
      </span> : null}
  </>
}
