import type { PreviewValues } from '../components/settingsPreferences'
import type { TrackSummary } from './playerTypes'

export function mediaPolicy(values: PreviewValues) {
  const call = values['系统媒体控制/通话期间']
  const pauseLocked = values['系统媒体控制/锁定电脑时暂停'] === true
  const percent = values['系统媒体控制/通话时音量']
  return {
    pauseLocked,
    resumeUnlocked: pauseLocked && values['系统媒体控制/解锁后继续播放'] === true,
    call: call === '暂停' ? 'pause' : call === '降低音量' ? 'lower' : 'ignore',
    percent: typeof percent === 'number' ? Math.round(Math.max(0, Math.min(100, percent))) : 25,
  }
}

export function mediaSnapshot(values: PreviewValues, track: TrackSummary | null, playing: boolean, image: string) {
  const info = !!track && values['系统媒体控制/发送歌曲信息'] !== false
  const cover = info && values['系统媒体控制/发送专辑封面'] !== false
  // Never publish a station URL (which may include a private token) as the track title.
  const title = track?.stream && /https?:\/\//i.test(track.title) ? '网络电台' : track?.title
  return {
    active: !!track,
    playing: !!track && playing,
    keys: values['系统媒体控制/响应媒体键'] !== false,
    title: info ? title || 'SPMusic' : null,
    artist: info ? track.artist : null,
    album: info ? track.album : null,
    cover: cover ? values['专辑封面/强制默认图像'] === true ? '' : image : null,
  }
}

export function devicePolicy(values: PreviewValues) {
  return {
    resumeWired: values['耳机与设备/连接有线耳机时恢复'] === true,
    resumeBluetooth: values['耳机与设备/连接蓝牙耳机时恢复'] === true,
    pauseDisconnect: values['耳机与设备/耳机断开时暂停'] !== false,
    pauseUsb: values['耳机与设备/USB DAC 连接时暂停'] !== false,
  }
}

export function mediaAction(action: string, enabled: boolean, playing: boolean, strict = true) {
  if (!enabled) return
  if (action === 'previous' || action === 'next') return action
  if (action === 'play' && (!strict || !playing) || action === 'pause' && (!strict || playing)) return 'toggle'
}
