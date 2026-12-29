import { useEffect, useEffectEvent, useRef } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { toast } from 'sonner'
import { mediaAction, mediaPolicy, mediaSnapshot } from '../model/systemMedia'
import type { PlayerPlaybackViewModel } from '../model/playerUiViewModel'
import type { ArtworkSourceView, ArtworkVisualLayer } from './useArtworkVisualResource'
import { useLibraryPreferences } from './useLibraryPreferences'

function thumbnail(view: ArtworkSourceView) {
  const canvas = document.createElement('canvas')
  const scale = Math.min(1, 384 / Math.max(view.contentWidth, view.contentHeight))
  canvas.width = Math.max(1, Math.round(view.contentWidth * scale))
  canvas.height = Math.max(1, Math.round(view.contentHeight * scale))
  const context = canvas.getContext('2d')!
  context.drawImage(view.source, view.contentX, view.contentY, view.contentWidth, view.contentHeight,
    0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/jpeg', .86).split(',')[1] ?? ''
}

const supported = () => isTauri() && /Windows/i.test(navigator.userAgent)
const report = (error: unknown) => toast.error('系统媒体控制失败：' + String(error), { id: 'system-media-error' })

export function useSystemMedia(playback: PlayerPlaybackViewModel, layer: ArtworkVisualLayer | null,
  toggle: () => void, previous: () => void, playing: boolean, navigate: (playlist: boolean) => void) {
  const values = useLibraryPreferences()
  const { track, isPlaying } = playback
  const { pauseLocked, resumeUnlocked, call, percent } = mediaPolicy(values)
  const keys = values['系统媒体控制/响应媒体键'] !== false
  const key = useEffectEvent((action: string) => {
    if (!track) return
    switch (mediaAction(action, keys, playing)) {
      case 'previous': previous(); break
      case 'next': playback.onNext(); break
      case 'toggle': toggle(); break
    }
  })

  const activated = useEffectEvent(() => navigate(values['通知/点击通知打开'] === '当前播放列表'))
  useEffect(() => {
    if (!supported()) return
    let active = true
    const subscription = listen<string>('spmusic://media-key', event => {
      if (active) key(event.payload)
    })
    const notification = listen('spmusic://media-notification', () => {
      if (active) activated()
    })
    void notification.catch(report)
    void subscription.catch(report)
    return () => {
      active = false
      void notification.then(stop => stop(), () => {})
      void subscription.then(stop => stop(), () => {})
    }
  }, [])

  useEffect(() => {
    if (!supported()) return
    void invoke('system_media_policy', { policy: { pauseLocked, resumeUnlocked, call, percent } }).catch(report)
  }, [pauseLocked, resumeUnlocked, call, percent])

  const view = track && layer?.track.id === track.id && values['专辑封面/强制默认图像'] !== true
    && values['系统媒体控制/发送歌曲信息'] !== false && values['系统媒体控制/发送专辑封面'] !== false
    ? layer.resource.view : undefined
  const revision = view?.contentRevision
  const publishing = useRef(Promise.resolve())
  const trackId = track?.id
  const { title, artist, album, active, cover } = mediaSnapshot(values, track, isPlaying, '')
  const notify = values['通知/切歌时显示系统通知'] === true
  const noticeCover = values['通知/通知显示封面'] !== false
  const announced = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (!supported()) return
    let image = ''
    if (view) {
      try { image = thumbnail(view) }
      catch (error) { console.warn('无法生成系统媒体缩略图', error) }
    }
    const snapshot = { active, playing: active && isPlaying, keys, title, artist, album, cover: cover === null ? null : image }
    let current = true
    // Serialize native updates, dropping superseded snapshots before crossing IPC.
    publishing.current = publishing.current.then(async () => {
      if (current) await invoke('system_media_update', { snapshot })
    }).catch(error => { if (current) report(error) })
    return () => { current = false }
  }, [trackId, active, isPlaying, keys, title, artist, album, cover, view, revision])

  useEffect(() => {
    if (!supported()) return
    if (!trackId || !notify || !title) {
      announced.current = trackId
      return
    }
    if (!isPlaying || playback.detailsPending || announced.current === trackId) return
    const timer = window.setTimeout(() => {
      announced.current = trackId
      let image: string | null = null
      if (noticeCover && view) {
        try { image = thumbnail(view) } catch (error) { console.warn('通知封面生成失败',error) }
      }
      void invoke('system_media_notify', { title, artist: artist ?? '', cover: image }).catch(report)
    }, noticeCover && !view ? 850 : 250)
    return () => window.clearTimeout(timer)
  }, [trackId, notify, noticeCover, isPlaying, playback.detailsPending, title, artist, view, revision])
}
