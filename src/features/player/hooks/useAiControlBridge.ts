import { useEffect, useEffectEvent } from 'react'
import { isTauri } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { sendAiBridgeReply } from '../services/aiControlCommands'
import { playlistDisplayName } from '../model/audioTrackModel'
import { readEqualizer, storageKey as equalizerStorageKey, presets as equalizerPresets } from '../model/equalizer'
import { setAudioEqualizer, type AudioFolderPlaylist } from '../services/audioCommands'
import { normalizeAudioSourcePath } from '../model/playlistTrackSummary'
import type { Track, TrackFeedback, TrackRating, TrackSummary } from '../model/playerTypes'

export const AI_CONTROL_REQUEST_EVENT = 'spmusic://ai-control-request'

interface BridgeRequestPayload {
  requestId: string
  action: string
  params?: Record<string, unknown>
}

export interface AiBridgePlayer {
  track: Track | null
  playing: boolean
  progress: number
  duration: number
  volume: number
  shuffleMode: string
  repeatMode: string
  playlistName?: string
  queueTracks: readonly TrackSummary[]
  libraryFolderPlaylists: readonly AudioFolderPlaylist[]
  sessionPlaylists: readonly AudioFolderPlaylist[]
  streamPlaylist?: AudioFolderPlaylist | null
  playlistTrackSummariesByScope?: Readonly<Record<string, Readonly<Record<string, { title?: string; artist?: string; album?: string }>>>>
  ratingsByTrackId: Readonly<Record<string, TrackRating>>
  feedbackByTrackId: Readonly<Record<string, TrackFeedback>>
  togglePlayback: () => void
  next: () => void
  previous: () => void
  stopAudioPlayback: () => void
  commitProgress: (ms: number) => void
  changeVolume: (volume: number) => void
  cycleShuffleMode: () => void
  cycleRepeatMode: () => void
  selectQueueTrack: (trackId: string) => void
  selectSessionPlaylistTrack: (scope: string, trackId: string) => Promise<boolean>
  addToLibraryQueue: (paths: readonly string[], position?: 'next' | 'end') => boolean
  clearLibraryQueue: () => void
  setTrackRating: (trackId: string, rating: TrackRating) => void
  toggleTrackFeedback: (trackId: string, feedback: TrackFeedback) => void
  rescanSelectedLibraryFolders: () => Promise<void>
  rescanPlaylists: () => Promise<void>
  refreshStreams: () => Promise<void>
  refreshAudioState: () => Promise<void>
  refreshEditedTrack: (path: string) => Promise<void>
  playlistScope: (playlist: AudioFolderPlaylist) => string
}

function normalizePath(value: string) {
  return normalizeAudioSourcePath(value).toLowerCase()
}

function collectAllTracks(player: AiBridgePlayer) {
  const seen = new Set<string>()
  const result: Array<{ id: string; title: string; artist: string; album: string; sourcePath: string; fileName: string; scope: string; durationMs: number | null }> = []
  const sources = [
    ...player.libraryFolderPlaylists,
    ...player.sessionPlaylists,
    ...(player.streamPlaylist ? [player.streamPlaylist] : []),
  ]
  for (const source of sources) {
    const scope = player.playlistScope(source)
    const summaries = player.playlistTrackSummariesByScope?.[scope]
    for (const item of source.tracks) {
      const key = normalizePath(item.sourcePath)
      if (seen.has(key)) continue
      seen.add(key)
      const summary = summaries?.[item.id]
      result.push({
        id: item.id,
        title: summary?.title?.trim() || item.title || item.fileName,
        artist: summary?.artist?.trim() || '',
        album: summary?.album?.trim() || '',
        sourcePath: item.sourcePath,
        fileName: item.fileName,
        scope,
        durationMs: null,
      })
    }
  }
  return result
}

function findPlaylistMatch(player: AiBridgePlayer, params: Record<string, unknown>) {
  const sourcePath = typeof params.sourcePath === 'string' ? params.sourcePath.trim() : ''
  const name = typeof params.name === 'string' ? params.name.trim().toLowerCase() : ''
  const all = [...player.sessionPlaylists, ...player.libraryFolderPlaylists]
  if (sourcePath) {
    return all.find(
      (item) => normalizePath(item.sourcePath) === normalizePath(sourcePath) || player.playlistScope(item) === sourcePath,
    )
  }
  if (name) {
    return all.find((item) => playlistDisplayName(item).toLowerCase().includes(name))
  }
  return undefined
}

async function executeBridgeAction(player: AiBridgePlayer, action: string, params: Record<string, unknown>) {
  switch (action) {
    case 'status.get':
      return {
        shuffleMode: player.shuffleMode,
        repeatMode: player.repeatMode,
        playlistName: player.playlistName ?? null,
        queueCount: player.queueTracks.length,
        rating: player.track ? player.ratingsByTrackId[player.track.id] ?? null : null,
        feedback: player.track ? player.feedbackByTrackId[player.track.id] ?? null : null,
      }

    case 'playback.play':
      if (!player.playing) player.togglePlayback()
      return { playing: true }

    case 'playback.pause':
      if (player.playing) player.togglePlayback()
      return { playing: false }

    case 'playback.toggle':
      player.togglePlayback()
      return { playing: !player.playing }

    case 'playback.stop':
      player.stopAudioPlayback()
      return { playing: false }

    case 'playback.next':
      player.next()
      return { action: 'next' }

    case 'playback.previous':
      player.previous()
      return { action: 'previous' }

    case 'playback.seek': {
      const positionMs = Number(params.positionMs)
      if (!Number.isFinite(positionMs) || positionMs < 0) {
        throw { code: 'INVALID_PARAMS', message: 'positionMs 必须是非负数' }
      }
      player.commitProgress(positionMs)
      return { positionMs }
    }

    case 'playback.volume': {
      const volume = Number(params.volume)
      if (!Number.isFinite(volume)) {
        throw { code: 'INVALID_PARAMS', message: 'volume 必须是 0 到 1 之间的数字' }
      }
      const clamped = Math.min(1, Math.max(0, volume))
      player.changeVolume(clamped)
      return { volume: clamped }
    }

    case 'library.search': {
      const query = String(params.query ?? '').trim().toLowerCase()
      const limit = Math.min(100, Math.max(1, Number(params.limit) || 20))
      if (!query) throw { code: 'INVALID_PARAMS', message: '搜索关键词不能为空' }
      const matches = collectAllTracks(player)
        .filter((item) => {
          const text = `${item.title} ${item.artist} ${item.album} ${item.fileName}`.toLowerCase()
          return text.includes(query)
        })
      const tracks = matches.slice(0, limit)
      const playlists = [...player.sessionPlaylists, ...player.libraryFolderPlaylists]
        .filter((item) => playlistDisplayName(item).toLowerCase().includes(query))
        .slice(0, limit)
        .map((item) => ({
          name: playlistDisplayName(item),
          sourcePath: item.sourcePath,
          sourceKind: item.sourceKind,
          trackCount: item.tracks.length,
        }))
      return { query, tracks, playlists, totalTracks: matches.length }
    }

    case 'library.tracks': {
      const limit = Math.min(200, Math.max(1, Number(params.limit) || 50))
      const offset = Math.max(0, Number(params.offset) || 0)
      const all = collectAllTracks(player)
      return {
        total: all.length,
        offset,
        limit,
        tracks: all.slice(offset, offset + limit),
      }
    }

    case 'library.playlists.list': {
      const playlists = [...player.sessionPlaylists, ...player.libraryFolderPlaylists].map((item) => ({
        name: playlistDisplayName(item),
        sourcePath: item.sourcePath,
        sourceKind: item.sourceKind,
        scope: player.playlistScope(item),
        trackCount: item.tracks.length,
      }))
      return { playlists }
    }

    case 'library.playlists.play': {
      const playlist = findPlaylistMatch(player, params)
      const firstTrack = playlist?.tracks[0]
      if (!playlist || !firstTrack) {
        throw { code: 'NOT_FOUND', message: '未找到指定的可播放列表' }
      }
      await player.selectSessionPlaylistTrack(player.playlistScope(playlist), firstTrack.id)
      return { name: playlistDisplayName(playlist), sourcePath: playlist.sourcePath, trackCount: playlist.tracks.length }
    }

    case 'library.playlists.add_tracks': {
      const playlist = findPlaylistMatch(player, params)
      const trackPaths = Array.isArray(params.trackPaths) ? params.trackPaths.map(String) : []
      if (!playlist || !trackPaths.length) {
        throw { code: 'INVALID_PARAMS', message: '请指定有效的播放列表和歌曲路径' }
      }
      const { invoke } = await import('@tauri-apps/api/core')
      const result = await invoke('library_add_playlist_tracks', {
        input: { targetSourcePath: playlist.sourcePath, trackPaths },
      })
      await player.rescanPlaylists()
      return result
    }

    case 'queue.get':
      return {
        currentTrackId: player.track?.id ?? null,
        shuffleMode: player.shuffleMode,
        repeatMode: player.repeatMode,
        tracks: player.queueTracks.slice(0, 200).map((item) => ({
          id: item.id,
          title: item.title,
          artist: item.artist,
          album: item.album,
          category: item.category ?? null,
          streamUrl: item.stream?.url ?? null,
        })),
        total: player.queueTracks.length,
      }

    case 'queue.play_track': {
      const targetId = typeof params.id === 'string' ? params.id.trim() : ''
      const targetPath = typeof params.path === 'string' ? params.path.trim() : ''
      const scope = typeof params.scope === 'string' ? params.scope : undefined
      if (Boolean(targetId) === Boolean(targetPath) || (params.scope !== undefined && !scope)) {
        throw { code: 'INVALID_PARAMS', message: '请指定唯一的歌曲 ID 或路径，来源范围不可为空' }
      }
      const sources = [
        ...player.libraryFolderPlaylists,
        ...player.sessionPlaylists,
        ...(player.streamPlaylist ? [player.streamPlaylist] : []),
      ]
      let selected: { id: string; path: string; title: string; scope: string } | undefined
      const pathKey = targetPath && normalizePath(targetPath)
      for (const source of sources) {
        const sourceScope = player.playlistScope(source)
        if (scope && scope !== sourceScope) continue
        for (const item of source.tracks) {
          if (targetId ? item.id !== targetId : normalizePath(item.sourcePath) !== pathKey) continue
          if (selected && normalizePath(selected.path) !== normalizePath(item.sourcePath)) {
            throw { code: 'AMBIGUOUS_TRACK', message: '歌曲 ID 对应多个文件，请确认后使用具体路径' }
          }
          selected ??= { id: item.id, path: item.sourcePath, title: item.title ?? item.fileName, scope: sourceScope }
        }
      }
      if (selected) {
        const loaded = await player.selectSessionPlaylistTrack(selected.scope, selected.id)
        if (!loaded) throw { code: 'PLAYBACK_FAILED', message: '未能载入指定曲目，请检查文件和播放器状态' }
        return { played: selected.id, path: selected.path, title: selected.title }
      }
      if (!scope && targetId && player.queueTracks.some(item => item.id === targetId)) {
        player.selectQueueTrack(targetId)
        return { requested: targetId }
      }
      throw { code: 'NOT_FOUND', message: '未在指定来源、媒体库或当前队列中找到该歌曲' }
    }

    case 'queue.add': {
      const paths = Array.isArray(params.paths) ? params.paths.map(String) : []
      const position = params.position === 'next' ? 'next' : 'end'
      if (!paths.length) throw { code: 'INVALID_PARAMS', message: 'paths 不能为空' }
      const added = player.addToLibraryQueue(paths, position)
      if (!added) throw { code: 'NOT_FOUND', message: '未找到匹配的歌曲或媒体库正在忙碌' }
      return { added: paths.length, position }
    }

    case 'queue.clear':
      player.clearLibraryQueue()
      return { cleared: true }

    case 'queue.mode': {
      if (params.shuffle === 'cycle' || (typeof params.shuffle === 'string' && params.shuffle !== player.shuffleMode)) {
        player.cycleShuffleMode()
      }
      if (params.repeat === 'cycle' || (typeof params.repeat === 'string' && params.repeat !== player.repeatMode)) {
        player.cycleRepeatMode()
      }
      return { shuffleMode: player.shuffleMode, repeatMode: player.repeatMode }
    }

    case 'track.rating.set': {
      const targetId = (typeof params.id === 'string' && params.id.trim()) || player.track?.id
      if (!targetId) throw { code: 'NO_TRACK', message: '请指定歌曲 ID 或先播放一首歌曲' }
      if (typeof params.stars === 'number') {
        const clamped = Math.round(Math.min(5, Math.max(0, params.stars)))
        player.setTrackRating(targetId, clamped as TrackRating)
      }
      if (params.feedback === 'like' || params.feedback === 'liked') {
        player.toggleTrackFeedback(targetId, 'liked')
      } else if (params.feedback === 'dislike' || params.feedback === 'disliked') {
        player.toggleTrackFeedback(targetId, 'disliked')
      }
      return { id: targetId, stars: params.stars ?? null, feedback: params.feedback ?? null }
    }

    case 'track.lyrics': {
      const lyrics = player.track?.lyrics ?? []
      return {
        path: player.track?.sourcePath ?? null,
        source: lyrics.length ? 'player' : 'none',
        lyrics: lyrics.map((line) => line.original).join('\n'),
      }
    }

    case 'equalizer.get': {
      const state = readEqualizer()
      return {
        enabled: state.eq,
        preset: state.curve.name,
        gain: state.curve.gain,
        bass: state.curve.bass,
        treble: state.curve.treble,
        speed: state.mix.speed,
        reverb: state.reverb,
      }
    }

    case 'equalizer.set': {
      const current = readEqualizer()
      const matchedPreset = typeof params.preset === 'string'
        ? [...current.bank, ...equalizerPresets].find((item) => item.name === params.preset)
        : undefined
      const baseCurve = matchedPreset ?? current.curve
      const next = {
        ...current,
        eq: typeof params.enabled === 'boolean' ? params.enabled : current.eq,
        reverb: typeof params.reverb === 'boolean' ? params.reverb : current.reverb,
        curve: {
          ...baseCurve,
          gain: typeof params.gain === 'number' ? Math.min(15, Math.max(-15, params.gain)) : baseCurve.gain,
          bass: typeof params.bass === 'number' ? Math.min(100, Math.max(0, params.bass)) : baseCurve.bass,
          treble: typeof params.treble === 'number' ? Math.min(100, Math.max(0, params.treble)) : baseCurve.treble,
        },
        mix: {
          ...current.mix,
          speed: typeof params.speed === 'number' ? Math.min(2, Math.max(0.5, params.speed)) : current.mix.speed,
        },
      }
      try { localStorage.setItem(equalizerStorageKey, JSON.stringify(next)) } catch { /* Ignore quota errors. */ }
      await setAudioEqualizer(next)
      return {
        enabled: next.eq,
        preset: next.curve.name,
        gain: next.curve.gain,
        bass: next.curve.bass,
        treble: next.curve.treble,
        speed: next.mix.speed,
        reverb: next.reverb,
      }
    }

    case 'library.folders.scan':
      await player.rescanSelectedLibraryFolders()
      if (params.full === true) await player.rescanPlaylists()
      return { scanned: true, full: Boolean(params.full) }

    // 后端写操作后的轻量同步通知
    case 'sync.audio_state':
      await player.refreshAudioState()
      return null
    case 'sync.folders_changed':
      await player.rescanSelectedLibraryFolders()
      return null
    case 'sync.playlists_changed':
      await player.rescanPlaylists()
      return null
    case 'sync.streams_changed':
      await player.refreshStreams()
      return null
    case 'sync.track_edited':
      if (typeof params.path === 'string') await player.refreshEditedTrack(params.path)
      return null
    case 'sync.tracks_deleted':
      await player.rescanSelectedLibraryFolders()
      await player.rescanPlaylists()
      return null

    default:
      throw { code: 'UNKNOWN_ACTION', message: `前端暂不支持的操作：${action}` }
  }
}

export function useAiControlBridge(player: AiBridgePlayer) {
  const handleRequest = useEffectEvent((payload: BridgeRequestPayload) => {
    const requestId = payload?.requestId ?? ''
    const params = payload?.params ?? {}
    void executeBridgeAction(player, payload.action, params)
      .then((data) => {
        if (requestId) void sendAiBridgeReply({ requestId, ok: true, data })
      })
      .catch((error: unknown) => {
        if (!requestId) return
        const formatted =
          error && typeof error === 'object' && 'code' in error && 'message' in error
            ? { code: String(error.code), message: String(error.message) }
            : { code: 'BRIDGE_ERROR', message: error instanceof Error ? error.message : String(error) }
        void sendAiBridgeReply({ requestId, ok: false, error: formatted })
      })
  })

  useEffect(() => {
    if (!isTauri()) return
    let active = true
    let unlisten: (() => void) | undefined
    void listen<BridgeRequestPayload>(AI_CONTROL_REQUEST_EVENT, (event) => {
      if (active && event.payload) handleRequest(event.payload)
    })
      .then((cleanup) => {
        if (active) unlisten = cleanup
        else cleanup()
      })
      .catch((error: unknown) => {
        console.error('AI control bridge listener failed', error)
      })
    return () => {
      active = false
      unlisten?.()
    }
  }, [])
}
