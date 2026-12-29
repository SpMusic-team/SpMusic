import { useEffect, useEffectEvent, useRef } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { toast } from 'sonner'
import { devicePolicy, mediaAction, mediaPolicy, mediaSnapshot } from '../model/systemMedia'
import { recordMediaCommand } from '../model/mediaCommandHistory'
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

function playKeySound(context: AudioContext) {
  const tone = context.createOscillator()
  const gain = context.createGain()
  const start = context.currentTime
  tone.frequency.value = 740
  gain.gain.setValueAtTime(0, start)
  gain.gain.linearRampToValueAtTime(.045, start + .007)
  gain.gain.exponentialRampToValueAtTime(.0001, start + .07)
  tone.connect(gain).connect(context.destination)
  tone.onended = () => { tone.disconnect(); gain.disconnect() }
  tone.start(start)
  tone.stop(start + .075)
}

export function useSystemMedia(playback: PlayerPlaybackViewModel, layer: ArtworkVisualLayer | null,
  toggle: () => void, previous: () => void, playing: boolean, navigate: (playlist: boolean) => void) {
  const values = useLibraryPreferences()
  const { track, isPlaying } = playback
  const { pauseLocked, resumeUnlocked, call, percent } = mediaPolicy(values)
  const { resumeWired, resumeBluetooth, pauseDisconnect, pauseUsb } = devicePolicy(values)
  const keys = values['系统媒体控制/响应媒体键'] !== false
  const soundEnabled = keys && values['耳机与设备/媒体键操作提示音'] === true
  const bluetoothConnected = useRef(-Infinity)
  const sound = useRef<AudioContext | null>(null)
  useEffect(() => {
    if (!supported() || !soundEnabled) return
    const unlock = () => {
      sound.current ??= new AudioContext()
      void sound.current.resume().catch(report)
    }
    window.addEventListener('pointerdown', unlock, { once: true })
    window.addEventListener('keydown', unlock, { once: true })
    return () => {
      window.removeEventListener('pointerdown', unlock)
      window.removeEventListener('keydown', unlock)
      void sound.current?.close().catch(report)
      sound.current = null
    }
  }, [soundEnabled])
  const key = useEffectEvent((action: string) => {
    const record = (result: string) => recordMediaCommand(action, result)
    if (!keys || !track) {
      record(keys ? '没有当前曲目' : '媒体键已关闭')
      return
    }
    const timeout = Math.max(0, Math.min(20, Number(values['耳机与设备/忽略蓝牙命令'] ?? 1)))
    if (action === 'play' && Date.now() - bluetoothConnected.current < timeout * 1000) {
      record('蓝牙连接过滤')
      return
    }
    if (action.startsWith('repeat-') || action.startsWith('shuffle-')) {
      if (values['耳机与设备/忽略重复/随机'] === true) {
        record('重复/随机过滤')
        return
      }
      if (action === 'repeat-track') playback.onMediaRepeat?.('repeat-one')
      if (action === 'repeat-list') playback.onMediaRepeat?.('list-loop')
      if (action === 'repeat-none') playback.onMediaRepeat?.('sequential')
      if (action === 'shuffle-on' && playback.shuffleMode === 'none') playback.onMediaShuffle?.('shuffle-all')
      if (action === 'shuffle-off' && playback.shuffleMode !== 'none') playback.onMediaShuffle?.('none')
    } else {
      switch (mediaAction(action, keys, playing, values['耳机与设备/严格区分播放和暂停'] !== false)) {
        case 'previous': previous(); break
        case 'next': playback.onNext(); break
        case 'toggle': toggle(); break
        default: record('无需切换'); return
      }
    }
    record('已处理')
    if (soundEnabled) {
      try {
        sound.current ??= new AudioContext()
        const context = sound.current
        if (context.state === 'running') playKeySound(context)
        else void context.resume().then(() => {
          if (sound.current === context) playKeySound(context)
        }).catch(report)
      } catch (error) { report(error) }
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
    const bluetooth = listen<number>('spmusic://bluetooth-audio-connected', event => {
      if (active) bluetoothConnected.current = event.payload
    })
    void notification.catch(report)
    void subscription.catch(report)
    void bluetooth.catch(report)
    return () => {
      active = false
      void notification.then(stop => stop(), () => {})
      void subscription.then(stop => stop(), () => {})
      void bluetooth.then(stop => stop(), () => {})
    }
  }, [])

  useEffect(() => {
    if (!supported()) return
    void invoke('system_media_policy', { policy: {
      pauseLocked, resumeUnlocked, call, percent, resumeWired, resumeBluetooth, pauseDisconnect, pauseUsb,
    } }).catch(report)
  }, [pauseLocked, resumeUnlocked, call, percent, resumeWired, resumeBluetooth, pauseDisconnect, pauseUsb])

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
    const snapshot = { active, playing: active && isPlaying, keys, title, artist, album,
      shuffle: playback.shuffleMode !== 'none', repeat: playback.repeatMode, cover: cover === null ? null : image }
    let current = true
    // Serialize native updates, dropping superseded snapshots before crossing IPC.
    publishing.current = publishing.current.then(async () => {
      if (current) await invoke('system_media_update', { snapshot })
    }).catch(error => { if (current) report(error) })
    return () => { current = false }
  }, [trackId, active, isPlaying, keys, title, artist, album, cover, view, revision, playback.shuffleMode, playback.repeatMode])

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
