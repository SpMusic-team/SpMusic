import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { emitTo, listen } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import {
  GripHorizontal,
  Languages,
  Layers,
  Lock,
  Minus,
  Palette,
  Pause,
  Pin,
  PinOff,
  Play,
  Rows2,
  SkipBack,
  SkipForward,
  X,
} from 'lucide-react'
import { syncCustomFontFaces } from '@/features/appearance/services/customFonts'
import { LocaleBridge } from '@/features/i18n/LocaleBridge'
import type { DesktopLine, DesktopLyricsCommand } from '../hooks/useDesktopLyrics'
import { computeWordProgress } from '../model/lyricTimeline'
import {
  computeAdaptiveDesktopAccent,
  DEFAULT_DESKTOP_LYRICS_PREFERENCES,
  nextDesktopLyricsBackgroundMode,
  nextDesktopLyricsColorPreset,
  type DesktopLyricsPreferences,
} from '../model/desktopLyricsPreferences'
import { SYSTEM_TRAY_ACTION_EVENT, type SystemTrayAction } from '../model/systemTray'
import '../styles/player/desktop-lyrics.css'

function isDesktopLyricsHelperProcess(): boolean {
  if (typeof window === 'undefined') return false
  const { hash } = window.location
  if (!hash.startsWith('#desktop-lyrics?')) return false
  return new URLSearchParams(hash.slice('#desktop-lyrics?'.length)).get('helper') === '1'
}

function emitToMainWindow(event: string, payload?: unknown) {
  if (isDesktopLyricsHelperProcess()) {
    return invoke('desktop_lyrics_helper_emit', {
      event,
      payload: payload ?? null,
    })
  }
  return payload === undefined ? emitTo('main', event) : emitTo('main', event, payload)
}

function controlPlayback(action: SystemTrayAction) {
  void emitToMainWindow(SYSTEM_TRAY_ACTION_EVENT, { action }).catch(error => {
    console.error('桌面歌词播放控制失败', error)
  })
}

function sendDesktopLyricsCommand(command: DesktopLyricsCommand) {
  void emitToMainWindow('desktop-lyrics-command', command).catch(error => {
    console.error('桌面歌词命令发送失败', error)
  })
}

function formatOffsetBadge(offsetMs: number): string {
  if (offsetMs === 0) return '0.0s'
  const seconds = (offsetMs / 1000).toFixed(1)
  return offsetMs > 0 ? `+${seconds}s` : `${seconds}s`
}

export function DesktopLyrics() {
  const dragOrigin = useRef<{ x: number; y: number; target: Element } | null>(null)
  const [line, setLine] = useState<DesktopLine>()
  const [locked, setLocked] = useState(false)
  const [controlsVisible, setControlsVisible] = useState(false)
  const [offsetToast, setOffsetToast] = useState<string>('')
  const [smoothTime, setSmoothTime] = useState(0)
  const clockAnchorRef = useRef<{ lyricTime: number; perfMs: number } | null>(null)
  const offsetTimerRef = useRef<number | undefined>(undefined)
  const hideTimerRef = useRef<number | undefined>(undefined)
  const toolbarHoverRef = useRef(false)
  const shown = useRef(false)
  const stageRef = useRef<HTMLDivElement>(null)
  const textRef = useRef<HTMLDivElement>(null)
  const groupRef = useRef<HTMLDivElement>(null)

  const clearHideTimer = useCallback(() => {
    window.clearTimeout(hideTimerRef.current)
    hideTimerRef.current = undefined
  }, [])

  const hideControlsNow = useCallback(() => {
    clearHideTimer()
    toolbarHoverRef.current = false
    setControlsVisible(false)
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur()
    }
  }, [clearHideTimer])

  const scheduleHideControls = useCallback((delayMs: number) => {
    clearHideTimer()
    hideTimerRef.current = window.setTimeout(() => {
      if (toolbarHoverRef.current) return
      setControlsVisible(false)
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur()
      }
    }, delayMs)
  }, [clearHideTimer])

  const revealControls = useCallback((idleDelayMs = 2200) => {
    if (locked) return
    setControlsVisible(true)
    if (!toolbarHoverRef.current) {
      scheduleHideControls(idleDelayMs)
    } else {
      clearHideTimer()
    }
  }, [clearHideTimer, locked, scheduleHideControls])

  useEffect(() => {
    if (locked) {
      clearHideTimer()
      toolbarHoverRef.current = false
      return
    }
    const handleWindowBlur = () => hideControlsNow()
    const handleDocLeave = () => {
      toolbarHoverRef.current = false
      scheduleHideControls(220)
    }
    window.addEventListener('blur', handleWindowBlur)
    document.documentElement.addEventListener('mouseleave', handleDocLeave)
    return () => {
      clearHideTimer()
      window.removeEventListener('blur', handleWindowBlur)
      document.documentElement.removeEventListener('mouseleave', handleDocLeave)
    }
  }, [clearHideTimer, hideControlsNow, locked, scheduleHideControls])

  useEffect(() => {
    let active = true
    const lineSub = listen<DesktopLine>('desktop-lyrics-line', event => {
      if (!active) return
      setLine(event.payload)
      if (typeof event.payload.lyricTimeSeconds === 'number') {
        clockAnchorRef.current = {
          lyricTime: event.payload.lyricTimeSeconds,
          perfMs: performance.now(),
        }
        setSmoothTime(event.payload.lyricTimeSeconds)
      }
      if (typeof event.payload.locked === 'boolean') {
        setLocked(event.payload.locked)
      }
    })
    const lockSub = listen<{ locked?: boolean }>('desktop-lyrics-lock-changed', event => {
      if (!active) return
      const nextLocked = Boolean(event.payload?.locked)
      setLocked(nextLocked)
      if (nextLocked) {
        setControlsVisible(false)
        setOffsetToast('已锁定穿透 · 按 Ctrl+Alt+L 或点播放器底栏解锁按钮解除')
        window.clearTimeout(offsetTimerRef.current)
        offsetTimerRef.current = window.setTimeout(() => setOffsetToast(''), 2800)
      }
    })
    void Promise.all([lineSub, lockSub]).then(() => {
      if (active) return emitToMainWindow('desktop-lyrics-ready')
    }).catch(error => {
      console.error(error)
      setLine({ original: '无法连接播放器', translation: '' })
    })
    return () => {
      active = false
      window.clearTimeout(offsetTimerRef.current)
      void lineSub.then(stop => stop(), () => {})
      void lockSub.then(stop => stop(), () => {})
    }
  }, [])

  useEffect(() => {
    void syncCustomFontFaces()
  }, [line?.fontFamily])

  const prefs: DesktopLyricsPreferences = line?.prefs ?? DEFAULT_DESKTOP_LYRICS_PREFERENCES
  const baseFontSize = prefs.fontSize
  const showDoubleNext = prefs.layout === 'double' && Boolean(line?.nextOriginal)
  const showTranslation = prefs.showTranslation && Boolean(line?.translation)
  const words = line?.words?.length ? line.words : undefined
  const showWordSweep = prefs.karaokeSweep && Boolean(words)
  const showLineSweep = prefs.karaokeSweep && prefs.lineSweepFallback && !words && Boolean(line?.hasLyrics) && typeof line?.progress === 'number'
  const progress = Math.min(1, Math.max(0, line?.progress ?? 0))

  useEffect(() => {
    if (!showWordSweep || !line?.isPlaying || line.still) return
    let rafId = 0
    const tick = () => {
      const anchor = clockAnchorRef.current
      if (anchor) {
        setSmoothTime(anchor.lyricTime + (performance.now() - anchor.perfMs) / 1000)
      }
      rafId = window.requestAnimationFrame(tick)
    }
    rafId = window.requestAnimationFrame(tick)
    return () => window.cancelAnimationFrame(rafId)
  }, [showWordSweep, line?.isPlaying, line?.still, line?.lineKey])

  useLayoutEffect(() => {
    const block = textRef.current
    const stage = stageRef.current
    if (!block || !line) return

    const fit = () => {
      let size = baseFontSize
      block.style.fontSize = `${size}px`
      const group = groupRef.current
      const availHeight = stage ? stage.clientHeight - 16 : 0
      if (group && availHeight >= 40) {
        while (group.offsetHeight > availHeight && size > 18) {
          size -= 1
          block.style.fontSize = `${size}px`
        }
      }
    }

    fit()
    if (!shown.current) {
      shown.current = true
      void getCurrentWindow().show()
    }

    if (!stage || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(fit)
    observer.observe(stage)
    return () => observer.disconnect()
  }, [line, baseFontSize, prefs.layout, prefs.showTranslation])

  function patchPrefs(patch: Partial<DesktopLyricsPreferences>) {
    setLine(prev => prev ? { ...prev, prefs: { ...(prev.prefs ?? DEFAULT_DESKTOP_LYRICS_PREFERENCES), ...patch } } : prev)
    sendDesktopLyricsCommand({ type: 'patchPrefs', patch })
  }

  function nudgeOffset(deltaMs: number) {
    const nextOffset = Math.max(-5000, Math.min(5000, (line?.offsetMs ?? 0) + deltaMs))
    setLine(prev => prev ? { ...prev, offsetMs: nextOffset } : prev)
    setOffsetToast(`偏移 ${formatOffsetBadge(nextOffset)}`)
    window.clearTimeout(offsetTimerRef.current)
    offsetTimerRef.current = window.setTimeout(() => setOffsetToast(''), 1400)
    sendDesktopLyricsCommand({ type: 'nudgeOffset', deltaMs })
  }

  const presetLabelMap: Record<DesktopLyricsPreferences['colorPreset'], string> = {
    'auto-contrast': '自适应防融合',
    'pure-white': '纯净柔白',
    'theme-accent': '跟随主题色',
    'warm-gold': '暖金微光',
    aurora: '极光渐彩',
    'ink-dark': '深墨浅底',
    custom: '自定义',
  }
  const adaptiveAccent = computeAdaptiveDesktopAccent(line?.primary ?? '#38bdf8')

  const bgLabelMap: Record<DesktopLyricsPreferences['backgroundMode'], string> = {
    hover: '悬停微底',
    frosted: '常驻磨砂',
    none: '极简无底',
  }

  return (
    <main
      className="desktop-lyrics"
      data-preset={prefs.colorPreset}
      data-bg-mode={prefs.backgroundMode}
      data-outline={prefs.outlineStyle}
      data-align={prefs.align}
      data-layout={prefs.layout}
      data-locked={locked || undefined}
      data-controls-visible={(controlsVisible && !locked) || undefined}
      data-still={line?.still || undefined}
      style={{
        '--primary': line?.primary ?? '#38bdf8',
        '--dl-adaptive-accent': adaptiveAccent,
        '--desktop-lyrics-font-family': line?.fontFamily,
        '--desktop-lyrics-font-weight': line?.fontWeight,
        '--desktop-lyrics-translation-weight': line?.fontWeight ? Math.max(400, line.fontWeight - 100) : undefined,
        '--dl-custom-primary': prefs.customPrimaryColor,
        '--dl-custom-secondary': prefs.customSecondaryColor,
        '--dl-opacity': prefs.opacity / 100,
        '--dl-progress': progress,
      } as CSSProperties}
      onPointerEnter={() => revealControls(2200)}
      onPointerLeave={() => {
        toolbarHoverRef.current = false
        scheduleHideControls(240)
      }}
      onFocusCapture={event => {
        if (event.target instanceof HTMLElement && event.target.matches(':focus-visible')) {
          revealControls(3200)
        }
      }}
      onPointerDown={event => {
        if (locked) return
        revealControls(2200)
        const target = event.target as Element
        if (event.button !== 0 || target.closest('button')) return
        dragOrigin.current = { x: event.clientX, y: event.clientY, target }
        target.setPointerCapture(event.pointerId)
      }}
      onPointerMove={event => {
        revealControls(2200)
        const origin = dragOrigin.current
        if (!origin || !(event.buttons & 1)) return
        if (Math.hypot(event.clientX - origin.x, event.clientY - origin.y) < 4) return
        dragOrigin.current = null
        origin.target.releasePointerCapture(event.pointerId)
        scheduleHideControls(1600)
        void getCurrentWindow().startDragging()
      }}
      onLostPointerCapture={() => { dragOrigin.current = null }}
    >
      <LocaleBridge forcedLocale={line?.locale} />
      {!locked && (
        <div
          className="dl-toolbar"
          role="toolbar"
          aria-label="桌面歌词控制栏"
          onPointerEnter={() => {
            toolbarHoverRef.current = true
            clearHideTimer()
            setControlsVisible(true)
          }}
          onPointerLeave={() => {
            toolbarHoverRef.current = false
            scheduleHideControls(1200)
          }}
        >
          <span className="dl-drag-grip" aria-hidden="true" title="按住空白处拖动位置">
            <GripHorizontal size={15} />
          </span>

          <button type="button" className="dl-btn previous" aria-label="上一首" title="上一首" onClick={() => controlPlayback('previous')}>
            <SkipBack size={14} />
          </button>
          <button
            type="button"
            className="dl-btn dl-play-btn"
            aria-label={line?.isPlaying ? '暂停' : '播放'}
            title={line?.isPlaying ? '暂停' : '播放'}
            onClick={() => controlPlayback('togglePlayback')}
          >
            {line?.isPlaying ? <Pause size={14} /> : <Play size={14} />}
          </button>
          <button type="button" className="dl-btn next" aria-label="下一首" title="下一首" onClick={() => controlPlayback('next')}>
            <SkipForward size={14} />
          </button>

          <span className="dl-sep" aria-hidden="true" />

          <button
            type="button"
            className="dl-btn dl-text-btn"
            aria-label="减小字号"
            title={`减小字号（当前 ${prefs.fontSize}px）`}
            disabled={prefs.fontSize <= 20}
            onClick={() => patchPrefs({ fontSize: Math.max(20, prefs.fontSize - 2) })}
          >
            A-
          </button>
          <button
            type="button"
            className="dl-btn dl-text-btn"
            aria-label="增大字号"
            title={`增大字号（当前 ${prefs.fontSize}px）`}
            disabled={prefs.fontSize >= 56}
            onClick={() => patchPrefs({ fontSize: Math.min(56, prefs.fontSize + 2) })}
          >
            A+
          </button>

          <button
            type="button"
            className="dl-btn dl-text-btn"
            aria-label="歌词提前 0.5 秒"
            title={`提前 0.5 秒（当前 ${formatOffsetBadge(line?.offsetMs ?? 0)}）`}
            onClick={() => nudgeOffset(500)}
          >
            -0.5s
          </button>
          <button
            type="button"
            className="dl-btn dl-text-btn"
            aria-label="歌词延后 0.5 秒"
            title={`延后 0.5 秒（当前 ${formatOffsetBadge(line?.offsetMs ?? 0)}）`}
            onClick={() => nudgeOffset(-500)}
          >
            +0.5s
          </button>

          <span className="dl-sep" aria-hidden="true" />

          <button
            type="button"
            className="dl-btn"
            aria-label={prefs.layout === 'double' ? '切换为单行歌词' : '切换为双行预告'}
            aria-pressed={prefs.layout === 'double'}
            title={prefs.layout === 'double' ? '当前双行预告，点击切单行' : '当前单行，点击切双行预告'}
            onClick={() => patchPrefs({ layout: prefs.layout === 'double' ? 'single' : 'double' })}
          >
            {prefs.layout === 'double' ? <Rows2 size={14} /> : <Minus size={14} />}
          </button>
          <button
            type="button"
            className="dl-btn"
            aria-label={prefs.showTranslation ? '隐藏译文' : '显示译文'}
            aria-pressed={prefs.showTranslation}
            title={prefs.showTranslation ? '隐藏译文' : '显示译文'}
            onClick={() => patchPrefs({ showTranslation: !prefs.showTranslation })}
          >
            <Languages size={14} />
          </button>
          <button
            type="button"
            className="dl-btn"
            aria-label="切换歌词配色"
            title={`配色：${presetLabelMap[prefs.colorPreset]}（点击切换）`}
            onClick={() => patchPrefs({ colorPreset: nextDesktopLyricsColorPreset(prefs.colorPreset) })}
          >
            <Palette size={14} />
          </button>
          <button
            type="button"
            className="dl-btn"
            aria-label="切换歌词底板模式"
            title={`底板：${bgLabelMap[prefs.backgroundMode]}（点击切换）`}
            onClick={() => patchPrefs({ backgroundMode: nextDesktopLyricsBackgroundMode(prefs.backgroundMode) })}
          >
            <Layers size={14} />
          </button>

          <span className="dl-sep" aria-hidden="true" />

          <button
            type="button"
            className="dl-btn"
            aria-label={prefs.alwaysOnTop ? '取消固定最顶层' : '固定在最顶层'}
            aria-pressed={prefs.alwaysOnTop}
            title={prefs.alwaysOnTop ? '已固定最顶层（点击取消）' : '固定在最顶层'}
            onClick={() => {
              const next = !prefs.alwaysOnTop
              setLine(prev => prev ? { ...prev, prefs: { ...(prev.prefs ?? DEFAULT_DESKTOP_LYRICS_PREFERENCES), alwaysOnTop: next } } : prev)
              sendDesktopLyricsCommand({ type: 'setAlwaysOnTop', alwaysOnTop: next })
            }}
          >
            {prefs.alwaysOnTop ? <Pin size={14} /> : <PinOff size={14} />}
          </button>
          <button
            type="button"
            className="dl-btn"
            aria-label="锁定桌面歌词"
            title="锁定鼠标穿透（按 Ctrl+Alt+L 或点播放器底栏解锁按钮解除）"
            onClick={() => sendDesktopLyricsCommand({ type: 'setLocked', locked: true })}
          >
            <Lock size={14} />
          </button>
          <button
            type="button"
            className="dl-btn dl-close-btn close"
            aria-label="关闭桌面歌词"
            title="关闭桌面歌词"
            onClick={() => void getCurrentWindow().close()}
          >
            <X size={15} />
          </button>
        </div>
      )}

      {offsetToast && (
        <div className="dl-toast" role="status">{offsetToast}</div>
      )}

      <div ref={stageRef} className="dl-stage">
        <div
          ref={textRef}
          className="dl-lines"
          onDoubleClick={() => { if (!locked) controlPlayback('togglePlayback') }}
        >
          <div ref={groupRef} key={line?.lineKey ?? 'empty'} className="dl-line-group">
            <strong className="dl-primary" data-sweep={(showWordSweep || showLineSweep) || undefined}>
              {showWordSweep && words ? (
                <span className="dl-word-line">
                  {words.map((word, index) => {
                    const wp = computeWordProgress(word, smoothTime)
                    const state = wp <= 0 ? 'idle' : wp >= 1 ? 'done' : 'active'
                    return (
                      <span
                        key={`${index}-${word.startSeconds}`}
                        className="dl-word"
                        data-word-state={state}
                        style={{ '--dl-wp': wp } as CSSProperties}
                      >
                        <span className="dl-word-shadow" aria-hidden="true">{word.text}</span>
                        <span className="dl-word-fill">{word.text}</span>
                      </span>
                    )
                  })}
                </span>
              ) : showLineSweep ? (
                <span className="dl-sweep-stack">
                  <span className="dl-sweep-shadow" aria-hidden="true">{line?.original}</span>
                  <span className="dl-sweep-fill">{line?.original}</span>
                </span>
              ) : (
                line?.original
              )}
            </strong>

            {showTranslation && (
              <span className="dl-translation">{line?.translation}</span>
            )}

            {showDoubleNext && (
              <span className="dl-next">{line?.nextOriginal}</span>
            )}
          </div>
        </div>
      </div>
    </main>
  )
}
