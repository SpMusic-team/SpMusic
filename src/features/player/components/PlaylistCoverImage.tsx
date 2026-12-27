import { useCallback, useLayoutEffect, useRef, useState, type SyntheticEvent } from 'react'
import type { PlaylistCoverImage as PlaylistCoverImageResource } from '@/features/player/model/playerUiViewModel'
import {
  COVER_IMAGE_ERROR_EVENT,
  COVER_IMAGE_LOAD_EVENT,
  forgetPlaylistCoverDecoded,
  isPlaylistCoverDecoded,
  isPlaylistCoverPresented,
  markPlaylistCoverDecoded,
  markPlaylistCoverPresented,
  reportCoverPresentation,
  type CoverPresentation,
} from '@/features/player/model/playlistCoverReadiness'

type PlaylistCoverImageProps = ({ image: PlaylistCoverImageResource; src?: never } | { image?: never; src: string }) & {
  className?: string
  reveal?: boolean
  /**
   * The owner's published snapshot for this element.
   *
   * When present, the load/error events carry its token so the owner can verify
   * that the report describes the presentation it actually committed. Without it
   * the events still fire with their URL, which keeps the URL-based listeners
   * working, but a report that cannot be verified is never accepted as current.
   */
  presentation?: CoverPresentation
  onError?: (event: SyntheticEvent<HTMLImageElement>) => void
}

let reducedMotionQuery: MediaQueryList | undefined
let reducedMotionMatches = false
function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  if (!reducedMotionQuery) {
    reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)')
    reducedMotionMatches = reducedMotionQuery.matches
    reducedMotionQuery.addEventListener?.('change', (event) => {
      reducedMotionMatches = event.matches
    })
  }
  return reducedMotionMatches
}

export function PlaylistCoverImage({ image, src, className, reveal = false, presentation, onError }: PlaylistCoverImageProps) {
  const source = image ? image.src : src!
  const imageRef = useRef<HTMLImageElement>(null)
  const presentedInThisElement = useRef(false)
  const reportedSourceRef = useRef<string | undefined>(undefined)
  const [loaded, setLoaded] = useState(() => image ? isPlaylistCoverDecoded(image) : isPlaylistCoverPresented(source))
  const [revealOnLoad] = useState(() => reveal && !isPlaylistCoverPresented(image ?? source))
  const report = useCallback((element: HTMLImageElement, outcome: 'loaded' | 'failed') => {
    if (outcome === 'loaded') {
      const current = element.currentSrc || element.src || source
      if (reportedSourceRef.current === current) return
      reportedSourceRef.current = current
    } else {
      reportedSourceRef.current = undefined
    }
    if (presentation) reportCoverPresentation(presentation.token, element, outcome)
    else {
      // Legacy URL-only report for consumers that did not opt into the token
      // protocol. It stays URL-shaped so their existing listeners keep working.
      const url = element.currentSrc || element.src
      if (url) window.dispatchEvent(new CustomEvent(outcome === 'loaded' ? COVER_IMAGE_LOAD_EVENT : COVER_IMAGE_ERROR_EVENT, { detail: url }))
    }
  }, [presentation, source])
  const acceptLoadedImage = useCallback((element: HTMLImageElement) => {
    if (!element.complete || element.naturalWidth === 0) return
    const actualSource = element.currentSrc || element.src
    if (image) markPlaylistCoverDecoded(image)
    if (reveal) {
      // A fallback may change element.src without changing the original prop.
      // Consume only the source which actually succeeded, after DOM commit.
      const originalSucceeded = actualSource === source
        || actualSource === new URL(source, window.location.href).href
      const identity = image && originalSucceeded ? image : actualSource
      if (!presentedInThisElement.current) {
        if (!revealOnLoad) {
          if (element.hasAttribute('data-reveal')) element.removeAttribute('data-reveal')
        } else {
          const motionDisabled = prefersReducedMotion()
            || Boolean(element.closest('.spmusic-app[data-motion="off"], .playlist-grid[data-cover-motion="off"]'))
          if (motionDisabled || isPlaylistCoverPresented(identity)) element.removeAttribute('data-reveal')
          else element.setAttribute('data-reveal', 'new')
        }
      }
      markPlaylistCoverPresented(identity)
      if (!image && originalSucceeded) markPlaylistCoverPresented(source)
    }
    presentedInThisElement.current = true
    setLoaded(true)
  }, [image, reveal, revealOnLoad, source])

  // `onLoad` is the primary trigger, but it is not guaranteed to fire before
  // React attaches it: a cached thumbnail (an object URL over the BMP bytes)
  // can already be complete at commit. Check before paint so a cached raw URL
  // also appears immediately when motion is disabled.
  //
  // Deliberately one-way. When the artwork is later upgraded (SP-022 swaps the
  // thumbnail for a larger maxEdge in place, on this same element) the browser
  // keeps painting the previous bitmap until the new one decodes - measured:
  // the old frame stays on screen for the whole request. Resetting `loaded`
  // here would hide that frame behind the placeholder and turn every layout or
  // DPR change into a flash, so the cross-dissolve covers first appearance and
  // upgrades keep the seamless in-place sharpen.
  useLayoutEffect(() => {
    const element = imageRef.current
    if (!element) return
    if (reportedSourceRef.current && reportedSourceRef.current !== source) reportedSourceRef.current = undefined
    if (!element.getAttribute('src') && source) element.setAttribute('src', source)
    acceptLoadedImage(element)
    // A cached resource can already be complete before React attaches `onLoad`, so
    // both outcomes must be decided here rather than waiting for an event that is
    // not coming. `complete && naturalWidth > 0` is a success that needs to reach
    // the owner; `complete && naturalWidth === 0` is a failed resource whose bytes
    // are gone (deleted or corrupted managed file) and has no `error` event.
    if (element.complete && element.src) {
      if (element.naturalWidth > 0) report(element, 'loaded')
      else {
        setLoaded(false)
        report(element, 'failed')
      }
    }
  }, [acceptLoadedImage, report, source])

  useLayoutEffect(() => {
    const element = imageRef.current
    if (!loaded || !revealOnLoad || !element || element.getAttribute('data-reveal') !== 'new') return
    const finishReveal = (event: AnimationEvent) => {
      if (event.animationName !== 'playlist-card-cover-reveal' && event.animationName !== 'playlist-tile-cover-reveal') return
      element.removeAttribute('data-reveal')
      element.removeEventListener('animationend', finishReveal)
      element.removeEventListener('animationcancel', finishReveal)
    }
    element.addEventListener('animationend', finishReveal)
    element.addEventListener('animationcancel', finishReveal)
    return () => {
      element.removeEventListener('animationend', finishReveal)
      element.removeEventListener('animationcancel', finishReveal)
    }
  }, [loaded, revealOnLoad])

  useLayoutEffect(() => () => {
    const element = imageRef.current
    if (!element) return
    element.onload = null
    element.onerror = null
    element.removeAttribute('src')
  }, [])

  return (
    <img
      ref={imageRef}
      className={className}
      src={source}
      width={image?.width}
      height={image?.height}
      alt=""
      aria-hidden="true"
      // On WebView2, forcing another asynchronous decode on already
      // prepared tiles retains native allocations after each viewport.
      // Leave scheduling to the browser for these thumbnails only.
      decoding={image ? 'auto' : 'async'}
      data-loaded={loaded ? 'true' : 'false'}
      data-reveal={revealOnLoad ? 'new' : undefined}
      onLoad={(event) => {
        if (!presentedInThisElement.current) acceptLoadedImage(event.currentTarget)
        report(event.currentTarget, 'loaded')
      }}
      onError={(event) => {
        if (image) forgetPlaylistCoverDecoded(image)
        // `data-loaded` must not keep claiming readiness for a resource that has
        // just failed; the placeholder/fallback chain owns the visible state.
        setLoaded(false)
        report(event.currentTarget, 'failed')
        onError?.(event)
      }}
    />
  )
}
