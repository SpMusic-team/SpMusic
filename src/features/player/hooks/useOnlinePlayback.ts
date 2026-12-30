import { useEffect, useMemo, useRef, useState } from 'react'
import { convertFileSrc, invoke, isTauri } from '@tauri-apps/api/core'
import { toast } from 'sonner'
import type { AudioPlaybackState, AudioTrackRef } from '../services/audioCommands'
import type { Track } from '../model/playerTypes'
import { createListenProgress } from '../model/listenProgress'
import { scrobbleAccount, useNetworkValues } from '../services/networkSettings'
import { useHighResolution } from './artChoices'

export const onlineEvents = new EventTarget()

const label = (s: string) => s === '本地音频' ? '' : s.trim()
export function useOnlinePlayback() {
  const prefs = useNetworkValues()
  const service = String(prefs['网络与串流/播放记录同步'] ?? '关闭')
  const threshold = String(prefs['网络与串流/同步门槛'] ?? '先达到任一条件')
  const [connected, setConnected] = useState('')
  const [tick] = useState(createListenProgress)
  useEffect(() => {
    if (!isTauri() || service === '关闭') return
    let live = true
    const refresh = () => {
      void scrobbleAccount(service, 'status').then(account => {
        if (live) setConnected(account.name ? service + '/' + account.name : '')
      }, () => { if (live) toast.error('无法读取播放记录账户') })
    }
    refresh()
    onlineEvents.addEventListener('account', refresh)
    return () => { live = false; onlineEvents.removeEventListener('account', refresh) }
  }, [service])

  const sample = useRef<(state: AudioPlaybackState, track: AudioTrackRef | null, blocked: boolean) => void>(() => {})
  useEffect(() => {
    sample.current = (state, track, blocked) => {
      const artist = track?.metadata.artist?.trim() || track?.metadata.albumArtist?.trim()
      const title = track?.metadata.title?.trim()
      const valid = artist && title && track && track.id === state.currentTrackId && track.sourceKind !== 'stream'
        && !/^https?:/i.test(track.sourcePath) && connected.startsWith(service + '/') && state.generation !== null
      const identity = valid && !['stopped','ended','idle'].includes(state.phase)
        ? JSON.stringify([connected, track.id, state.generation]) : ''
      const duration = (state.durationMs ?? 0) / 1000
      const timestamp = tick({identity, playing: !blocked && state.phase === 'playing' && !state.transportTransition,
        position: state.positionMs / 1000, duration, now: Date.now(), threshold})
      if (!timestamp || !valid) return
      const listen = {artist, title, album: track.metadata.album ?? '', duration: Math.round(duration), timestamp}
      void invoke('scrobble_submit', {service, listen}).catch(error => toast.error(service + ' 同步失败，' + String(error)))
    }
  }, [connected, service, threshold, tick])
  return sample
}

export function useAutomaticArt(track: Track | null | undefined, playing: boolean, manual: ReadonlyMap<string, string | null>) {
  const prefs = useNetworkValues()
  const high = useHighResolution()
  const [downloaded, setDownloaded] = useState(new Map<string, string>())
  const policy = prefs['专辑封面/封面自动下载'] ?? '仅非计量网络'
  const enabled = policy !== '关闭'
  const cover = prefs['专辑封面/下载专辑封面'] === true
  const portrait = prefs['专辑封面/下载艺术家图像'] === true
  const prefer = prefs['专辑封面/优先使用已下载的专辑封面'] === true
  const byTitle = prefs['专辑封面/可按标题/文件名搜索'] !== false
  const id = track?.id
  const artist = track && !track.stream ? label(track.artist) : ''
  const album = track ? label(track.album) : ''
  const title = track?.title ?? ''
  const hasCover = !!(track?.coverFilePath || track?.coverImage || track?.coverImageFallback)
  const artistKey = 'artist:' + JSON.stringify(['artist', artist])
  const songKey = 'id:' + id
  const manualCover = manual.has(songKey) || manual.has('song:' + track?.sourcePath)
  const manualArtist = manual.has(artistKey)

  useEffect(() => {
    let live = true
    const clear = () => { live = false; setDownloaded(new Map()) }
    onlineEvents.addEventListener('clear', clear)
    async function load(key: string, portrait: boolean) {
      const picture = {artist, album: portrait ? '' : album, title: portrait || album ? '' : title, portrait, high}
      try {
        const path = await invoke<string | null>('online_artwork', {picture, onlyUnmetered: policy !== '允许所有网络'})
        if (!live || !path) return
        const url = convertFileSrc(path)
        setDownloaded(previous => {
          const next = new Map(previous)
          next.set(key, url)
          if (next.size > 512) next.delete(next.keys().next().value!)
          return next
        })
      } catch (error) {
        if (live) toast.error(String(error), {id: 'automatic-art'})
      }
    }
    const timer = window.setTimeout(() => {
      if (!live || !isTauri() || !enabled || !playing || !artist || !id) return
      if (cover && !manualCover && (!hasCover || prefer) && (album || (byTitle && title))) void load(songKey, false)
      if (portrait && !manualArtist) void load(artistKey, true)
    }, 1200)
    return () => { live = false; window.clearTimeout(timer); onlineEvents.removeEventListener('clear', clear) }
  }, [enabled, playing, artist, id, album, title, cover, portrait, high, policy, hasCover, prefer, byTitle, artistKey, songKey, manualCover, manualArtist])

  return useMemo(() => {
    if (!enabled || !downloaded.size) return manual
    const map = new Map(manual)
    for (const [key, url] of downloaded) {
      if (map.has(key) || (key.startsWith('artist:') ? !portrait : !cover)) continue
      if (key === songKey && hasCover && !prefer) continue
      map.set(key, url)
    }
    return map
  }, [manual, downloaded, enabled, cover, portrait, songKey, hasCover, prefer])
}
