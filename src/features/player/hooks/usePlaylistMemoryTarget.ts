import { invoke, isTauri } from '@tauri-apps/api/core'
import { useEffect, useRef, useState, type RefObject } from 'react'

// Route intent can change again before the native UI thread applies the hint.
let latest = 0
let pending = Promise.resolve()

function reportVisible(visible: boolean) {
  const revision = ++latest
  pending = pending.then(async () => {
    if (revision === latest) await invoke('set_playlist_list_visible', { visible })
  }).catch(error => console.warn('播放列表内存模式切换失败', error))
}

export function useHighResolutionDragTarget(highResolution: boolean) {
  const [normal, setNormal] = useState(false)
  useEffect(() => {
    if (!highResolution || !isTauri()) return
    let cancelled = false
    // The running WebView keeps its startup policy until the next launch.
    // Avoid stacking a drag hint on the compact high-resolution renderer.
    void invoke<{ activeLowMemory: boolean } | null>('get_webview_memory_mode').then(mode => {
      if (!cancelled) setNormal(mode?.activeLowMemory === false)
    }).catch(error => console.warn('读取播放页内存模式失败', error))
    return () => { cancelled = true }
  }, [highResolution])
  return highResolution && normal
}

export function usePlaylistMemoryTarget(visible: boolean, routeKey?: string) {
  const wasVisibleRef = useRef(false)
  const lastRouteKeyRef = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (!isTauri()) return
    const wasVisible = wasVisibleRef.current
    const lastRouteKey = lastRouteKeyRef.current
    wasVisibleRef.current = visible
    lastRouteKeyRef.current = routeKey
    if (!visible) {
      reportVisible(false)
      return
    }
    const routeSwitched = wasVisible && routeKey !== undefined && lastRouteKey !== undefined && lastRouteKey !== routeKey
    let timer: number | undefined
    let collectTimer: number | undefined
    let idle: number | undefined
    const cancelCollection = () => {
      if (collectTimer !== undefined) {
        window.clearTimeout(collectTimer)
        collectTimer = undefined
      }
      if (idle !== undefined && window.cancelIdleCallback) {
        window.cancelIdleCallback(idle)
      }
      idle = undefined
      window.removeEventListener('pointerdown', cancelCollection, true)
      window.removeEventListener('keydown', cancelCollection, true)
      window.removeEventListener('wheel', cancelCollection, true)
    }
    if (routeSwitched) {
      // Bounce through Normal briefly when moving between heavy library views
      // (such as All Songs -> a playlist detail) so WebView2 compacts the
      // unmounted route before list interaction starts.
      reportVisible(false)
      timer = window.setTimeout(() => {
        timer = undefined
        reportVisible(true)
        // The player may still be animating the shared cover. Leave collection
        // to WebView2 instead of forcing a playlist GC during that transition.
        if (routeKey === 'player') return
        // Schedule one idle GC after the route transition settles so detached
        // V8/Blink objects from the unmounted view are reclaimed before dragging.
        window.addEventListener('pointerdown', cancelCollection, true)
        window.addEventListener('keydown', cancelCollection, true)
        window.addEventListener('wheel', cancelCollection, true)
        collectTimer = window.setTimeout(() => {
          collectTimer = undefined
          const runCollect = () => {
            idle = undefined
            cancelCollection()
            if (!document.hasFocus()) return
            void invoke('release_idle_playlist_nodes').catch(error => console.warn('路由切换空闲回收失败', error))
          }
          if (window.requestIdleCallback) idle = window.requestIdleCallback(runCollect)
          else runCollect()
        }, 350)
      }, 80)
    } else {
      reportVisible(true)
    }
    return () => {
      if (timer !== undefined) window.clearTimeout(timer)
      cancelCollection()
      if (visible) reportVisible(false)
    }
  }, [visible, routeKey])
}

// Repeated distant landings can leave detached Blink image and layout objects
// waiting for collection even while the JS heap stays small. A short wheel
// step or a single jump should never initiate a collection.
export function useIdlePlaylistCollection(panelRef: RefObject<HTMLElement | null>, enabled: boolean) {
  useEffect(() => {
    const panel = panelRef.current
    if (!enabled || !panel || !isTauri() || !window.requestIdleCallback) return
    let lastTop = panel.scrollTop
    let distance = 0
    let lastRun = performance.now()
    let timer: number | undefined
    let idle: number | undefined
    const cancel = () => {
      window.clearTimeout(timer)
      if (idle !== undefined) window.cancelIdleCallback(idle)
      idle = undefined
    }
    const onScroll = () => {
      cancel()
      const top = panel.scrollTop
      distance += Math.abs(top - lastTop)
      lastTop = top
      if (!panel.clientHeight || distance < panel.clientHeight * 28) return
      timer = window.setTimeout(() => {
        const scheduleIdle = (retriesLeft: number) => {
          const hasLoadingCards = typeof panel.querySelector === 'function'
            && panel.querySelector('.playlist-card[data-cover-state="loading"]') !== null
          if (hasLoadingCards && retriesLeft > 0) {
            timer = window.setTimeout(() => scheduleIdle(retriesLeft - 1), 120)
            return
          }
          idle = window.requestIdleCallback(() => {
            idle = undefined
            if (!document.hasFocus() || !panel.isConnected || panel.scrollTop !== lastTop) return
            if (typeof panel.querySelector === 'function'
              && panel.querySelector('.playlist-card[data-cover-state="loading"]') !== null) return
            distance = 0
            lastRun = performance.now()
            void invoke('release_idle_playlist_nodes').catch(error => console.warn('播放列表空闲回收失败', error))
          })
        }
        scheduleIdle(8)
      }, Math.max(420, lastRun + 6500 - performance.now()))
    }
    panel.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('pointerdown', cancel, true)
    window.addEventListener('keydown', cancel, true)
    window.addEventListener('wheel', cancel, true)
    return () => {
      cancel()
      panel.removeEventListener('scroll', onScroll)
      window.removeEventListener('pointerdown', cancel, true)
      window.removeEventListener('keydown', cancel, true)
      window.removeEventListener('wheel', cancel, true)
    }
  }, [panelRef, enabled])
}
