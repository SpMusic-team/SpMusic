import {
  APPEARANCE_STORAGE_KEY,
  loadAppearanceStorage,
} from '../../appearance/model/appearanceStorage'
import { createAppearanceThemeDocument } from '../../appearance/model/appearanceThemeCodec'
import { findBuiltinAppearance } from '../../appearance/model/builtinAppearances'
import { defaultAppearance } from '../../appearance/model/defaultAppearance'
import { defaults, spaces, readEqualizer, storageKey as EQ_KEY } from '../model/equalizer'
import { LONG_TRACKS_MIN_DURATION_STORAGE_KEY, isLongTracksMinDurationMs } from '../model/longTracks'
import { MOST_PLAYED_OPTIONS_STORAGE_KEY, readMostPlayedOptions } from '../model/mostPlayed'
import {
  PLAYER_SETTINGS_PREFERENCES_STORAGE_KEY,
  readPlayerSettingsPreferences,
  type SettingsFontChoice,
} from '../model/playerSettingsPreferences'
import { mergePowerampPresets, resolvePresetName, parsePowerampEqBlob, parsePowerampEqText, parsePowerampReverb } from './powerampEq'
import type { PowerampData } from './poweramp'

const AUDIO_KEY = 'spmusic.audio.v1'
const LIBRARY_KEY = 'spmusic.library.preferences.v1'
const NETWORK_KEY = 'spmusic.network.v1'
const ART_HIGH_KEY = 'spmusic.art.high'
const STARTUP_PAGE_KEY = 'spmusic.player.startup-page.v1'
const RATING_MODE_KEY = 'spmusic.player.rating-mode.v1'

class PrefMap extends Map<string, PowerampData['prefs'][number]> {
  readonly recognized = new Set<string>()

  read(name: string) {
    const entry = this.get(name)
    if (entry) this.recognized.add(name)
    return entry
  }
}

function getBool(map: PrefMap, name: string): boolean | undefined {
  const entry = map.read(name)
  if (!entry) return undefined
  if (entry.value === '1' || entry.value === 'true') return true
  if (entry.value === '0' || entry.value === 'false') return false
  return undefined
}

function getNum(map: PrefMap, name: string): number | undefined {
  const entry = map.read(name)
  if (!entry?.value.trim()) return undefined
  const n = Number(entry.value)
  return Number.isFinite(n) ? n : undefined
}

function getInt(map: PrefMap, name: string): number | undefined {
  const n = getNum(map, name)
  return Number.isSafeInteger(n) ? n : undefined
}

function getStr(map: PrefMap, name: string): string | undefined {
  const entry = map.read(name)
  return entry && typeof entry.value === 'string' ? entry.value : undefined
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function pick<T extends string>(options: readonly T[], index: number | undefined): T | undefined {
  if (index === undefined || !Number.isInteger(index) || index < 0 || index >= options.length) return undefined
  return options[index]
}

function stepRound(value: number, step: number): number {
  return Math.round(value / step) * step
}

function choice<T extends string>(prefs: PrefMap, key: string, options: Record<number, T>) {
  const value = getInt(prefs, key)
  return value === undefined ? undefined : options[value]
}

function parseSplitTokens(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined
  const parts = raw.split('|').map(s => s.trim()).filter(Boolean)
  if (!parts.length) return ''
  return parts.join(', ')
}

const VALID_BAND_COUNTS = new Set(['5', '8', '10', '12', '15', '16', '24', '31', '32'])
const VALID_SHORT_DURATIONS = [2, 5, 6, 10, 15, 20, 30, 60]
const VALID_TAG_ENCODINGS = new Map<string, string>([
  ['_default_', '默认'],
  ['utf-8', 'UTF-8'],
  ['utf8', 'UTF-8'],
  ['gb18030', 'GB18030'],
  ['gbk', 'GB18030'],
  ['big5', 'Big5'],
  ['shift_jis', 'Shift_JIS'],
  ['windows-1252', 'Windows-1252'],
  ['iso-8859-1', 'ISO-8859-1'],
])

export type MappedPowerampSettings = {
  values: Record<string, string>
  counts: {
    settings: number
    eqPresets: number
    reverbPresets: number
    audioPrefs: number
    unsupported: number
    conflicts: number
    reused: number
    skipped: number
    extraReverb: number
  }
}

export function mapPowerampSettings(data: PowerampData): MappedPowerampSettings {
  const values: Record<string, string> = {}
  const prefs = new PrefMap()
  // File 2 (live DSP/EQ state) overrides file 1 if keys collide.
  for (const row of data.prefs) {
    if (!prefs.has(row.name) || row.file >= (prefs.get(row.name)?.file ?? 0)) {
      prefs.set(row.name, row)
    }
  }

  const audio: Record<string, string | number | boolean> = {}
  const library: Record<string, string | number | boolean> = {}
  const network: Record<string, string | number | boolean> = {}
  const put = (target: Record<string, string | number | boolean>, key: string, val: string | number | boolean | undefined) => {
    if (val !== undefined) target[key] = val
  }

  // ---- Audio preferences (spmusic.audio.v1) ----
  const fade = '交叉淡入淡出、淡入淡出与无间隙'
  put(audio, `${fade}/自动前进淡入淡出`, pick(['无淡入淡出', '为所有歌曲应用交叉淡入淡出 (除了CUE列表歌曲)', '交叉淡入淡出所有歌曲'], getInt(prefs, 'crossfade_auto_advance')))
  put(audio, `${fade}/手动改变音轨时淡入淡出`, pick(['无淡入淡出', '短时交叉渐隐', '交叉淡入淡出'], getInt(prefs, 'fade_manual_advance')))
  put(audio, `${fade}/播放/暂停/停止时淡入淡出`, getBool(prefs, 'fade_play_pause'))
  put(audio, `${fade}/调整播放进度时启用淡入淡出效果`, getBool(prefs, 'fade_seek'))
  const preload = getInt(prefs, 'gapless_preload_ms')
  if (preload !== undefined) put(audio, `${fade}/预先加载无间隙音轨`, clamp(stepRound(preload, 100), 0, 5000))
  const endSilence = getInt(prefs, 'track_end_silence_ms')
  if (endSilence !== undefined) put(audio, `${fade}/音轨间静音`, clamp(stepRound(endSilence, 100), 0, 5000))
  const xfadeLen = getInt(prefs, 'crossfade_length_ms')
  if (xfadeLen !== undefined) put(audio, `${fade}/交叉淡入淡出的长度`, clamp(stepRound(xfadeLen, 50), 100, 15000))
  const shortXfade = getInt(prefs, 'fade_short_xfade_ms')
  if (shortXfade !== undefined) put(audio, `${fade}/短时手动交叉淡入淡出长度`, clamp(stepRound(shortXfade, 10), 10, 1000))
  const shortFade = getInt(prefs, 'fade_short_ms')
  if (shortFade !== undefined) put(audio, `${fade}/播放/暂停/停止 时的淡入淡出长度`, clamp(stepRound(shortFade, 1), 10, 1000))
  const seekFade = getInt(prefs, 'fade_seek_ms')
  if (seekFade !== undefined) put(audio, `${fade}/调整歌曲进度时的淡入淡出长度`, clamp(stepRound(seekFade, 10), 10, 500))

  const rg = '播放增益（RG）'
  put(audio, `${rg}/播放增益`, pick(['不应用', '应用增益', '应用增益/根据峰值防止削波失真'], getInt(prefs, 'rg_type')))
  put(audio, `${rg}/来源`, pick(['专辑', '音轨'], getInt(prefs, 'rg_source')))
  const rgPreamp = getNum(prefs, 'rg_preamp_mb')
  if (rgPreamp !== undefined) put(audio, `${rg}/RG前置放大器`, Math.round(clamp(rgPreamp / 100, -16, 16) * 10) / 10)
  const rgDefault = getNum(prefs, 'rg_default_mb')
  if (rgDefault !== undefined) put(audio, `${rg}/无增益信息使用前置放大器`, Math.round(clamp(rgDefault / 100, -16, 16) * 10) / 10)

  put(audio, '均衡器/均衡器值', pick(['隐藏', '分贝', '%'], getInt(prefs, 'eq_labels')))
  put(audio, '均衡器/音调值', pick(['隐藏', '分贝', '%'], getInt(prefs, 'tone_labels')))
  put(audio, '均衡器/自动保存', getBool(prefs, 'eq_autosave'))
  put(audio, '均衡器/平滑 均衡器/音调 增益', getBool(prefs, 'dsp_border_gain'))
  put(audio, '均衡器/推荐 AutoEq 预设', getBool(prefs, 'suggest_autoeq'))
  const headroomMb = getNum(prefs, 'no_dvc_gain_mb')
  if (headroomMb !== undefined && headroomMb <= 0) {
    put(audio, '均衡器/前级预留余量', Math.round(clamp(headroomMb / 100, -10, 0) * 2) / 2)
  }

  const bandNum = getInt(prefs, 'equ_bands_num')
  if (bandNum !== undefined && VALID_BAND_COUNTS.has(String(bandNum))) put(audio, '图形均衡器频段/频段数量', String(bandNum))
  put(audio, '图形均衡器频段/自定义频段', getBool(prefs, 'equ_custom_bands'))
  const customBandNum = getInt(prefs, 'equ_custom_bands_num')
  if (customBandNum !== undefined) put(audio, '图形均衡器频段/自定义频段数量', clamp(customBandNum, 5, 32))
  const startFr = getInt(prefs, 'equ_custom_bands_first_fr')
  if (startFr !== undefined) put(audio, '图形均衡器频段/起始频率', clamp(startFr, 10, 200))
  const endFr = getInt(prefs, 'equ_custom_bands_last_fr')
  if (endFr !== undefined) put(audio, '图形均衡器频段/结束频率', clamp(stepRound(endFr, 500), 14000, 20000))

  const bassFreq = getInt(prefs, 'tone_bass_freq')
  if (bassFreq !== undefined && bassFreq > 0) put(audio, '音调/低音频率', clamp(bassFreq, 20, 500))
  const bassQ = getNum(prefs, 'tone_bass_q')
  if (bassQ !== undefined && bassQ > 0) put(audio, '音调/低音 Q', Math.round(clamp(bassQ, 0.1, 3) * 100) / 100)
  const trebleFreq = getInt(prefs, 'tone_treble_freq')
  if (trebleFreq !== undefined && trebleFreq > 0) put(audio, '音调/高音频率', clamp(stepRound(trebleFreq, 100), 1000, 20000))
  const trebleQ = getNum(prefs, 'tone_treble_q')
  if (trebleQ !== undefined && trebleQ > 0) put(audio, '音调/高音 Q', Math.round(clamp(trebleQ, 0.1, 3) * 100) / 100)

  // Poweramp's software/SoX selection does not identify a SpMusic interpolation algorithm.
  const cutoff = getNum(prefs, 'resampler_cutoff')
  if (cutoff !== undefined) put(audio, '重采样/重采样频率截止比率', Math.round(clamp(cutoff / 10, 80, 99) * 10) / 10)
  put(audio, '重采样/抖动', pick(['无抖动（最快）', '矩形抖动（快）', '三角抖动（快）', '三角高通滤波抖动（快）'], getInt(prefs, 'dither')))

  put(audio, '比特完美/极致比特完美', getBool(prefs, 'global_perfect_bit_perfect'))
  put(audio, '比特完美/64-bit 音频输出链路', getBool(prefs, 'global_pipeline64'))
  put(audio, '高级选项/音量面板', getBool(prefs, 'volume_popup'))
  put(audio, '高级选项/根据音量暂停/恢复', getBool(prefs, 'pause_on_volume'))

  // ---- Network & album art download preferences (spmusic.network.v1 / spmusic.art.high) ----
  const streamTimeoutMs = getInt(prefs, 'stream_timeout_ms')
  if (streamTimeoutMs !== undefined) put(network, '网络与串流/网络串流超时', clamp(Math.round(streamTimeoutMs / 1000), 0, 60))
  const streamBufferBytes = getInt(prefs, 'stream_buffer_bytes')
  if (streamBufferBytes !== undefined) put(network, '网络与串流/网络流缓冲区', Math.round(clamp(streamBufferBytes / (1024 * 1024), 0.5, 4) * 100) / 100)
  // An Android app broadcast preference must not change desktop account synchronization.
  const customLyricsUrl = getStr(prefs, 'lyrics_custom_url')
  if (customLyricsUrl !== undefined && /^https:\/\//i.test(customLyricsUrl.trim())) {
    put(network, '歌词/自定义网址', customLyricsUrl.trim())
  }
  const downloadAa = getBool(prefs, 'download_album_art')
  const downloadArtist = getBool(prefs, 'download_artist_art')
  const wifiOnly = getBool(prefs, 'download_aa_wifi_only')
  put(network, '专辑封面/下载专辑封面', downloadAa)
  put(network, '专辑封面/下载艺术家图像', downloadArtist)
  if (wifiOnly !== undefined) put(network, '专辑封面/封面自动下载', wifiOnly ? '仅非计量网络' : '允许所有网络')
  put(network, '专辑封面/优先使用已下载的专辑封面', getBool(prefs, 'prefer_downloaded_aa'))
  put(network, '专辑封面/可按标题/文件名搜索', getBool(prefs, 'download_if_no_tags'))

  const higherRes = getBool(prefs, 'aa_higher_res')
  const downloadHd = getBool(prefs, 'aa_download_hd')
  if (higherRes !== undefined) put(library, '专辑封面/封面显示质量', higherRes ? '高分辨率' : '标准')
  if (downloadHd !== undefined) values[ART_HIGH_KEY] = downloadHd ? '1' : '0'

  // ---- Library & UI preferences (spmusic.library.preferences.v1) ----
  // Only keys matching libraryPreferences.ts select() allowlist are written.
  put(library, '专辑封面/强制默认图像', getBool(prefs, 'aa_force_default'))
  put(library, '专辑封面/纵横比', pick(['默认', '保持纵横比', '正方形'], getInt(prefs, 'aa_aspect')))
  put(library, '专辑封面/流媒体优先使用音轨的封面', getBool(prefs, 'aa_per_stream_track'))

  // Background (main screen effect/blur/brightness/saturation live in spmusic.appearance.v2)
  const bgEnabled = getBool(prefs, 'aa_blur_enabled')
  put(library, '背景/列表背景', getBool(prefs, 'list_aa_blur_enabled'))
  const bgGrad = getInt(prefs, 'aa_bg_gradient')
  if (bgGrad !== undefined) put(library, '背景/渐变背景', clamp(bgGrad, 0, 10))
  const bgGradColor = getStr(prefs, 'aa_bg_gradient_color')
  if (bgGradColor && /^#([0-9a-f]{6}|[0-9a-f]{8})$/i.test(bgGradColor.trim())) {
    const hex = bgGradColor.trim()
    put(library, '背景/背景渐变色', hex.length === 9 ? '#' + hex.slice(3) : hex)
  }
  put(library, '背景/渐变背景列表', getBool(prefs, 'aa_bg_gradient_for_list'))
  const blur = getInt(prefs, 'aa_blur')
  const blurScale = getInt(prefs, 'aa_blur_scale')
  if (blurScale !== undefined) put(library, '背景/背景细节设定', clamp(blurScale, 0, 10))
  const blurIntensity = getInt(prefs, 'aa_blur_intensity')
  const blurSat = getInt(prefs, 'aa_blur_saturation')

  if (bgEnabled !== undefined || blur !== undefined || blurIntensity !== undefined || blurSat !== undefined) {
    const storage = loadAppearanceStorage()
    const active = storage.userThemes.find(theme => theme.id === storage.currentThemeId)
      ?? findBuiltinAppearance(storage.currentThemeId)
      ?? defaultAppearance
    const nextTheme = structuredClone(active)
    if (bgEnabled !== undefined) {
      nextTheme.player.backgroundEffect = bgEnabled
        ? (nextTheme.player.backgroundEffect === 'off' ? 'cover-ambient' : nextTheme.player.backgroundEffect)
        : 'off'
    }
    if (blur !== undefined) {
      nextTheme.player.backgroundBlur = Math.round((clamp(blur, 0, 15) / 15) * 100)
    }
    if (blurIntensity !== undefined) {
      nextTheme.player.backgroundBrightness = clamp(blurIntensity, 0, 200)
    }
    if (blurSat !== undefined) {
      nextTheme.player.backgroundSaturation = clamp(blurSat, 0, 200)
    }
    const existingIndex = storage.userThemes.findIndex(theme => theme.id === nextTheme.id)
    const userThemes = existingIndex >= 0
      ? storage.userThemes.map((theme, idx) => (idx === existingIndex ? nextTheme : theme))
      : [...storage.userThemes, nextTheme]
    values[APPEARANCE_STORAGE_KEY] = JSON.stringify({
      schemaVersion: 5,
      currentThemeId: nextTheme.id,
      colorSchemePreference: storage.colorSchemePreference,
      userThemes: userThemes.map(createAppearanceThemeDocument),
    })
  }

  // Visualization
  put(library, '可视化/媒体库界面的可视化', getBool(prefs, 'vis_in_lib'))
  put(library, '可视化/均衡器屏幕频谱', pick(['已禁用', '经典', '圆形'], getInt(prefs, 'vis_frs_type')))
  const force30 = getBool(prefs, 'milk_30_fps')
  if (force30 !== undefined) put(library, '可视化/帧率限制', force30 ? '30 FPS' : '自动')
  const visInterval = getInt(prefs, 'vis_preset_change_sec')
  if (visInterval !== undefined) put(library, '可视化/预设间隔', clamp(visInterval, 3, 120))
  const visPanelAlpha = getInt(prefs, 'vis_panel_faded_alpha')
  if (visPanelAlpha !== undefined) put(library, '可视化/顶部可视化面板透明度', clamp(visPanelAlpha, 0, 100))
  const visControlsAlpha = getInt(prefs, 'vis_controls_faded_alpha')
  if (visControlsAlpha !== undefined) put(library, '可视化/半透明界面透明度', clamp(visControlsAlpha, 0, 100))
  const visTimeout = getInt(prefs, 'vis_temp_ui_ms')
  if (visTimeout !== undefined) put(library, '可视化/用户界面超时', clamp(stepRound(visTimeout, 100), 500, 15000))
  put(library, '可视化/显示专辑封面', getBool(prefs, 'vis_aa_visible'))
  put(library, '可视化/首次点击只显示控件', getBool(prefs, 'vis_ignore_touch_faded'))
  const visListAlpha = getNum(prefs, 'vis_list_faded_alpha')
  if (visListAlpha !== undefined) put(library, '可视化/音轨相关界面不透明度', clamp(Math.round(visListAlpha <= 1 ? visListAlpha * 100 : visListAlpha), 0, 100))
  put(library, '可视化/全屏自动隐藏控件', getBool(prefs, 'vis_fs_hide_bars'))
  put(library, '可视化/半透明界面下的柱状频谱可视化', getBool(prefs, 'vis_use_compact_bars'))
  put(library, '可视化/高清显示', getBool(prefs, 'milk_hd'))
  put(library, '可视化/裁剪比率', getBool(prefs, 'milk_crop_aspect'))
  put(library, '可视化/严格', getBool(prefs, 'milk_strict'))
  put(library, '可视化/隐藏不喜欢的预设', getBool(prefs, 'milk_hide_unliked'))

  // Library
  const minTrackSec = getInt(prefs, 'scan_min_track_duration')
  if (minTrackSec !== undefined) {
    if (minTrackSec <= 0) put(library, '媒体库/忽略短音频', '已禁用')
    else {
      const closest = VALID_SHORT_DURATIONS.reduce((best, cur) => Math.abs(cur - minTrackSec) < Math.abs(best - minTrackSec) ? cur : best, 6)
      put(library, '媒体库/忽略短音频', `长度小于 ${closest} 秒`)
    }
  }
  put(library, '媒体库/忽略视频曲目', getBool(prefs, 'skip_video'))
  put(library, '媒体库/音轨进度保存与恢复', getBool(prefs, 'restore_pos'))
  put(library, '媒体库/长音轨前后跳转 10 秒', getBool(prefs, 'long_skip_rewind'))
  const restoreMinDur = getInt(prefs, 'restore_pos_min_dur')
  if (restoreMinDur !== undefined) put(library, '媒体库/音轨进度与 -10/+10秒按钮的触发时长', clamp(restoreMinDur, 0, 60))
  const playedDur = getInt(prefs, 'played_dur')
  if (playedDur !== undefined) put(library, '媒体库/计入播放次数', clamp(playedDur, 0, 100))

  // Lists
  put(library, '列表/播放控制器进度条', getBool(prefs, 'navbar_seekbar'))
  put(library, '列表/顶部显示信息', getBool(prefs, 'headers_meta'))
  put(library, '列表/首字母滚动', getBool(prefs, 'az_scroll'))
  put(library, '列表/头部按钮', pick(['已禁用', '已启用'], getInt(prefs, 'list_header_buttons')))
  put(library, '列表/底部按钮', pick(['已禁用', '半透明', '已启用'], getInt(prefs, 'list_bottom_toolbar')))
  put(library, '列表/显示音轨号', pick(['已禁用', '分开数字（相关分类）', '在元数据（相关分类）', '在标题中（每一处）'], getInt(prefs, 'track_num_type')))
  put(library, '列表/显示碟片编号', getBool(prefs, 'track_disc_meta'))
  put(library, '列表/将文件名作为标题', getBool(prefs, 'title_filename'))
  put(library, '列表/点击重播', getBool(prefs, 'list_action_resets'))
  put(library, '列表/列表项目单击操作', choice(prefs, 'list_item_action', { 1: '播放并回到主界面', 2: '播放并停留在列表', 3: '加入队列并停留在列表' }))
  put(library, '列表/删除操作', getBool(prefs, 'enable_deletion'))
  put(library, '列表/加入专辑', getBool(prefs, 'join_albums'))
  put(library, '列表/音轨使用专辑艺术家标签', getBool(prefs, 'use_albumartist'))
  put(library, '列表/专辑使用专辑艺术家标签', getBool(prefs, 'use_albumartist_albums'))
  put(library, '列表/专辑艺术家曲目显示专辑艺术家标签', getBool(prefs, 'use_albumartist_albumartists'))
  put(library, '列表/隐藏未知专辑', getBool(prefs, 'hide_unknown_album'))
  put(library, '列表/隐藏未知艺术家', getBool(prefs, 'hide_unknown_artist'))
  put(library, '列表/显示未拆分的组合分类', getBool(prefs, 'show_unsplit_cats'))
  put(library, '列表/没有“播放所有类别”的层级文件夹', getBool(prefs, 'hier_no_advance'))
  put(library, '列表/文件夹层次结构直接显示根目录', getBool(prefs, 'root_hier_immediate'))
  put(library, '列表/文件结构缩放级别', getBool(prefs, 'hier_files_zoom'))
  put(library, '列表/排序时不要忽略冠词', getBool(prefs, 'no_sort_field'))
  put(library, '列表/显示 CUE 光盘镜像文件', getBool(prefs, 'show_cue_source'))
  put(library, '列表/在标题中显示流名称', getBool(prefs, 'stream_name_in_title'))

  // Search
  put(library, '搜索/仅播放曲目', getBool(prefs, 'search_play_tracks'))
  put(library, '搜索/搜索音轨标题', getBool(prefs, 'search_track_titles_only'))

  // Queue
  put(library, '队列/开始播放队列', choice(prefs, 'queue_start', { 1: '立即', 2: '当前歌曲之后', 3: '当前分类之后（文件夹、专辑、播放列表等）' }))
  put(library, '队列/队列结束时', pick(['停留在队列/重复队列', '返回到上一个分类'], getInt(prefs, 'queue_end')))
  put(library, '队列/下一首播放：开始队列', getBool(prefs, 'q_next_forces_after_song'))
  put(library, '队列/添加时总是清空', getBool(prefs, 'queue_clear_on_add'))
  put(library, '队列/添加时从不清空', getBool(prefs, 'queue_never_clear_on_add'))
  put(library, '队列/忽略随机播放', getBool(prefs, 'queue_no_shuffle'))

  // Playlists
  put(library, '播放列表/导入评分', getBool(prefs, 'pl_import_ratings'))
  put(library, '播放列表/删除曲目时删除播放列表条目', getBool(prefs, 'pl_del_entry_w_track'))
  put(library, '播放列表/解析播放列表条目', getBool(prefs, 'pl_auto_resolve'))
  put(library, '播放列表/不要添加重复项', getBool(prefs, 'pl_no_dups'))
  // Poweramp stores explicit values, independent of the order in the UI.
  const plInsert = choice(prefs, 'playlist_insert_pos', { 1: 'start', 0: 'end', 2: 'random' })
  if (plInsert) {
    values['spmusic.selection.position.播放列表'] = plInsert
    put(library, '播放列表/播放列表插入位置', { start: '在开头插入', end: '添加到末尾', random: '随机' }[plInsert])
  }
  for (const [key, tool] of [['queue_insert_pos', '队列'], ['play_next_insert_pos', '下一首播放']] as const) {
    const position = choice(prefs, key, { 0: 'end', 2: 'random' })
    if (!position) continue
    values['spmusic.selection.position.' + tool] = position
    put(library, '队列/' + tool + '插入位置', position === 'random' ? '随机' : '正常')
  }

  // Shuffle
  put(library, '随机播放/分类项目随机播放', choice(prefs, 'category_shuffle', { 4: '随机歌曲/分类', 3: '随机分类', 2: '随机播放歌曲' }))
  const shuffleFactor = getNum(prefs, 'shuffle_random_factor')
  if (shuffleFactor !== undefined) put(library, '随机播放/随机播放取样', clamp(Math.round(shuffleFactor <= 1 ? shuffleFactor * 6 : shuffleFactor), 0, 6))
  put(library, '随机播放/不随机播放', getBool(prefs, 'no_reshuffle'))
  put(library, '随机播放/大型列表无需重新随机化', getBool(prefs, 'no_reshuffle_for_large_lists'))
  put(library, '随机播放/随机播放文件夹层次结构中的所有歌曲', getBool(prefs, 'hier_flat_shf'))

  // Scanner
  put(library, '扫描器/监视音乐文件夹变化', getBool(prefs, 'auto_scan'))
  put(library, '扫描器/启动时扫描', getBool(prefs, 'initial_scan'))
  put(library, '扫描器/可移动磁盘接入时扫描', getBool(prefs, 'scan_post_usb_mount'))
  const artistSplit = parseSplitTokens(getStr(prefs, 'artists_split_chars'))
  if (artistSplit !== undefined) put(library, '扫描器/使用下列符号来分隔多个艺术家', artistSplit)
  const artistIgnore = parseSplitTokens(getStr(prefs, 'artists_split_ignore'))
  if (artistIgnore !== undefined) put(library, '扫描器/下列艺术家不进行拆分', artistIgnore)
  const composerSplit = parseSplitTokens(getStr(prefs, 'composers_split_chars'))
  if (composerSplit !== undefined) put(library, '扫描器/使用下列符号来分隔多个作曲家', composerSplit)
  put(library, '扫描器/使用下列符号分隔多个流派', parseSplitTokens(getStr(prefs, 'genres_split_chars')))
  const rawEnc = getStr(prefs, 'tag_encoding')?.trim().toLowerCase()
  if (rawEnc && VALID_TAG_ENCODINGS.has(rawEnc)) put(library, '扫描器/标签编码', VALID_TAG_ENCODINGS.get(rawEnc))
  put(library, '扫描器/.m3u 总是使用 UTF-8', getBool(prefs, 'm3u_utf8'))
  put(library, '扫描器/解析 CUE 文件', getBool(prefs, 'process_cues'))

  // Player UI & gestures
  put(library, '播放器界面/专辑封面动画', getBool(prefs, 'aa_anim'))
  put(library, '播放器界面/长文本动画显示', getBool(prefs, 'anim_long_labels'))
  put(library, '手势操作/显示菜单按钮', getBool(prefs, 'hide_menu') === undefined ? undefined : !getBool(prefs, 'hide_menu'))
  put(library, '歌词/桌面歌词按钮', pick(['隐藏', '有歌词时显示', '总是显示'], getInt(prefs, 'main_lyrics_button')))

  // Headset and startup
  put(library, '耳机与设备/连接有线耳机时恢复', getBool(prefs, 'resume_on_headset'))
  put(library, '耳机与设备/连接蓝牙耳机时恢复', getBool(prefs, 'resume_on_bt'))
  put(library, '耳机与设备/耳机断开时暂停', getBool(prefs, 'pause_on_headset'))
  put(library, '耳机与设备/USB DAC 连接时暂停', getBool(prefs, 'pause_on_usb_connection'))
  const ignoreBt = getInt(prefs, 'ignore_bt_sec')
  if (ignoreBt !== undefined) put(library, '耳机与设备/忽略蓝牙命令', clamp(ignoreBt, 0, 20))
  put(library, '耳机与设备/忽略重复/随机', getBool(prefs, 'bt_ignore_repeat_shuffle'))
  put(library, '耳机与设备/媒体键操作提示音', getBool(prefs, 'headset_beep'))
  put(library, '启动与恢复/启动时恢复播放', getBool(prefs, 'resume_on_start'))
  put(library, '启动与恢复/从托盘恢复时继续播放', getBool(prefs, 'resume_on_resume'))
  put(library, '启动与恢复/等待存储就绪', getBool(prefs, 'resume_on_mount'))

  // ---- Standalone keys ----
  const staticNavbar = getBool(prefs, 'static_navbar')
  if (staticNavbar !== undefined) values['spmusic.player.playlist-controller-mode.v1'] = staticNavbar ? 'fixed' : 'movable'
  const startAtLib = getBool(prefs, 'start_at_lib')
  if (startAtLib !== undefined) values[STARTUP_PAGE_KEY] = startAtLib ? 'media-library' : 'player'

  const ratingType = getInt(prefs, 'rating_type')
  const ratingLabel = pick(['已禁用', '顶/踩', '5 星级总分评价', '5 星（仅菜单和列表）'], ratingType)
  if (ratingLabel) {
    values[RATING_MODE_KEY] = ratingType === 2 || ratingType === 3 ? 'stars' : 'thumbs'
    put(library, '播放器界面/评价类型', ratingLabel)
  }

  const longMin = getInt(prefs, 'long_files_min_duration')
  if (longMin !== undefined && isLongTracksMinDurationMs(longMin)) {
    values[LONG_TRACKS_MIN_DURATION_STORAGE_KEY] = JSON.stringify(longMin)
  }

  const mpLimit = getInt(prefs, 'most_played_files_limit')
  const mpFrom = getInt(prefs, 'most_played_ts_from')
  const validLimit = mpLimit !== undefined && mpLimit >= 2
  const validFrom = mpFrom !== undefined && mpFrom >= 0 && mpFrom <= 253_402_214_399_999
  if (validLimit || validFrom) {
    const options = readMostPlayedOptions()
    if (validLimit) options.limit = mpLimit
    if (validFrom) options.from = mpFrom
    values[MOST_PLAYED_OPTIONS_STORAGE_KEY] = JSON.stringify(options)
  }

  // Player settings preferences (replay previous, lyrics offset, font)
  const settingsPrefs = { ...readPlayerSettingsPreferences() }
  let settingsPrefsChanged = false
  const visMode = getInt(prefs, 'vis_mode')
  if (visMode !== undefined) { settingsPrefs.showVisualizationOnHome = visMode !== 0; settingsPrefsChanged = true }
  const prevResets = getBool(prefs, 'previous_resets')
  if (prevResets !== undefined) { settingsPrefs.replayCurrentOnPrevious = prevResets; settingsPrefsChanged = true }
  const lyricsOffset = getInt(prefs, 'lyrics_offset')
  if (lyricsOffset !== undefined) {
    settingsPrefs.lyricsOffsetMs = Math.round(clamp(lyricsOffset, -5000, 5000) / 50) * 50
    settingsPrefsChanged = true
  }
  const settingsFontIdx = getInt(prefs, 'settings_font')
  const fontChoice = pick<SettingsFontChoice>(['默认', '备选字体', '粗体', '粗体+'], settingsFontIdx)
  if (fontChoice) { settingsPrefs.settingsFont = fontChoice; settingsPrefsChanged = true }
  if (settingsPrefsChanged) values[PLAYER_SETTINGS_PREFERENCES_STORAGE_KEY] = JSON.stringify(settingsPrefs)

  // ---- Equalizer & reverb presets (spmusic.equalizer.v1) ----
  const currentEq = readEqualizer()
  const parsedRows = data.eqPresets.flatMap(row => {
    const preset = parsePowerampEqBlob(row.blob, row.name, row.parametric)
      ?? parsePowerampEqText(row.data, row.name, row.parametric)
    return preset ? [{ id: row.id, preset }] : []
  })
  const merged = mergePowerampPresets(currentEq.bank, parsedRows.map(row => row.preset))
  const byId = new Map(parsedRows.map((row, i) => [row.id, merged.resolved[i]]))
  const nextRooms = { ...currentEq.rooms }
  const rooms = new Map(Object.entries({ ...spaces, ...nextRooms }))
  let reverbCount = 0
  let extraReverb = 0
  let skipped = data.eqPresets.length - parsedRows.length
  let { conflicts, reused } = merged
  for (const row of data.reverbPresets) {
    const parsed = parsePowerampReverb(row.data)
    if (!parsed) { skipped++; continue }
    if (row.data.split(';').some(part => Number(part.split('=')[0]) > 7)) extraReverb++
    const { name, existing, renamed } = resolvePresetName(row.name, rooms,
      room => room.length === parsed.length && room.every((v, i) => v === parsed[i]))
    if (existing) { reused++; continue }
    if (renamed) conflicts++
    rooms.set(name, parsed)
    nextRooms[name] = parsed
    reverbCount++
  }

  const eqPatch: Record<string, unknown> = {}
  const eqEnabled = getBool(prefs, 'eq_eq_bands_enabled')
  if (eqEnabled !== undefined) eqPatch.eq = eqEnabled
  const eqAuto = getBool(prefs, 'eq_autosave')
  if (eqAuto !== undefined) eqPatch.auto = eqAuto
  const toneEnabled = getBool(prefs, 'eq_tone_bands_enabled')
  if (toneEnabled !== undefined) eqPatch.tone = toneEnabled
  const limiterEnabled = getBool(prefs, 'eq_limiter_enabled')
  if (limiterEnabled !== undefined) eqPatch.limiter = limiterEnabled

  const activeUserId = getInt(prefs, 'eq_user_preset_id')
  const activePresetId = getInt(prefs, 'eq_preset_id')
  const selectedCurve = (activeUserId ? byId.get(activeUserId) : undefined)
    ?? (activePresetId ? byId.get(activePresetId) : undefined)
  if (merged.added.length) eqPatch.bank = [...merged.added, ...currentEq.bank]
  if (selectedCurve) eqPatch.curve = selectedCurve
  if (reverbCount) eqPatch.rooms = nextRooms

  const mixPatch = { ...currentEq.mix }
  let mixChanged = false
  const balance = getNum(prefs, 'dsp_balance')
  if (balance !== undefined) { mixPatch.balance = clamp(balance, -1, 1); mixChanged = true }
  const stereo = getNum(prefs, 'dsp_stereowide')
  if (stereo !== undefined) { mixPatch.stereo = clamp(stereo <= 1 ? stereo * 100 : stereo, 0, 100); mixChanged = true }
  const mono = getBool(prefs, 'dsp_mix_to_mono')
  if (mono !== undefined) { mixPatch.mono = mono; mixChanged = true }
  const speed = getNum(prefs, 'dsp_speed')
  if (speed !== undefined) { mixPatch.speed = clamp(speed, 0.5, 2); mixChanged = true }
  const tempo = getBool(prefs, 'dsp_tempo')
  if (tempo !== undefined) { mixPatch.tempo = tempo; mixChanged = true }
  if (mixChanged) eqPatch.mix = mixPatch

  if (Object.keys(eqPatch).length) {
    // Only write if the merged equalizer snapshot passes strict readEqualizer validation.
    const candidate = JSON.stringify({ ...defaults, ...currentEq, ...eqPatch })
    if (readEqualizer(candidate) !== defaults) {
      values[EQ_KEY] = JSON.stringify(eqPatch)
    }
  }

  if (Object.keys(audio).length) {
    values[AUDIO_KEY] = JSON.stringify(audio)
  }
  if (Object.keys(library).length) {
    values[LIBRARY_KEY] = JSON.stringify(library)
  }
  if (Object.keys(network).length) {
    values[NETWORK_KEY] = JSON.stringify(network)
  }

  return {
    values,
    counts: {
      settings: Object.keys(library).length + Object.keys(network).length
        + Object.keys(values).filter(key => ![LIBRARY_KEY, NETWORK_KEY, AUDIO_KEY, EQ_KEY].includes(key)).length,
      unsupported: prefs.size - prefs.recognized.size,
      conflicts, reused, skipped, extraReverb,
      eqPresets: merged.added.length,
      reverbPresets: reverbCount,
      audioPrefs: Object.keys(audio).length + (mixChanged ? 1 : 0) + (toneEnabled !== undefined ? 1 : 0) + (limiterEnabled !== undefined ? 1 : 0),
    },
  }
}
