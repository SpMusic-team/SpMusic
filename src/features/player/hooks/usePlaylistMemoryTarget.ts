import { invoke, isTauri } from '@tauri-apps/api/core'
import { useEffect, type RefObject } from 'react'

// Route intent can change again before the native UI thread applies the hint.
let latest = 0
let pending = Promise.resolve()

function reportVisible(visible: boolean) {
  const revision = ++latest
  pending = pending.then(async () => {
    if (revision === latest) await invoke('set_playlist_list_visible', { visible })
  }).catch(error => console.warn('播放列表内存模式切换失败', error))
}

export function usePlaylistMemoryTarget(visible: boolean) {
  useEffect(() => {
    if (!isTauri()) return
    reportVisible(visible)
    return () => { if (visible) reportVisible(false) }
  }, [visible])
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
