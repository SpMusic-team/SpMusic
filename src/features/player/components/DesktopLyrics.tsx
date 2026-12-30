import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { emitTo, listen } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { X } from 'lucide-react'
import { syncCustomFontFaces } from '@/features/appearance/services/customFonts'
import type { DesktopLine } from '../hooks/useDesktopLyrics'
import { SYSTEM_TRAY_ACTION_EVENT, type SystemTrayAction } from '../model/systemTray'
import '../styles/player/desktop-lyrics.css'

function controlPlayback(action: SystemTrayAction) {
  void emitTo('main', SYSTEM_TRAY_ACTION_EVENT, { action }).catch(error => {
    console.error('桌面歌词播放控制失败', error)
  })
}

export function DesktopLyrics() {
  const dragOrigin = useRef<{ x: number; y: number; target: Element } | null>(null)
  const [line, setLine] = useState<DesktopLine>()
  const shown = useRef(false)
  const text = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let active = true
    const subscription = listen<DesktopLine>('desktop-lyrics-line', event => {
      if (active) setLine(event.payload)
    })
    void subscription.then(() => {
      if (active) return emitTo('main', 'desktop-lyrics-ready')
    }).catch(error => {
      console.error(error)
      setLine({ original: '无法连接播放器', translation: '' })
    })
    return () => {
      active = false
      void subscription.then(stop => stop(), () => {})
    }
  }, [])

  useEffect(() => {
    void syncCustomFontFaces()
  }, [line?.fontFamily])

  useLayoutEffect(() => {
    const block = text.current
    if (!block || !line) return
    let size = 34
    block.style.fontSize = size + 'px'
    while (block.scrollHeight > block.clientHeight && size > 15) {
      size -= 1
      block.style.fontSize = size + 'px'
    }
    if (!shown.current) {
      shown.current = true
      void getCurrentWindow().show()
    }
  }, [line])

  return <main className="desktop-lyrics"
    style={{
      '--primary': line?.primary,
      '--desktop-lyrics-font-family': line?.fontFamily,
      '--desktop-lyrics-font-weight': line?.fontWeight,
      '--desktop-lyrics-translation-weight': line?.fontWeight ? Math.max(400, line.fontWeight - 100) : undefined,
    } as CSSProperties}
    onPointerDown={event => {
      const target = event.target as Element
      if (event.button !== 0 || target.closest('button')) return
      dragOrigin.current = { x: event.clientX, y: event.clientY, target }
      target.setPointerCapture(event.pointerId)
    }}
    onPointerMove={event => {
      const origin = dragOrigin.current
      if (!origin || !(event.buttons & 1)) return
      if (Math.hypot(event.clientX - origin.x, event.clientY - origin.y) < 4) return
      dragOrigin.current = null
      origin.target.releasePointerCapture(event.pointerId)
      void getCurrentWindow().startDragging()
    }}
    onLostPointerCapture={() => { dragOrigin.current = null }}
  >
    <svg className="desktop-lyrics-logo" viewBox="48 44 224 224" role="img" aria-label="SPMusic">
      <defs>
        <clipPath id="desktop-lyrics-mark">
          <circle cx="160" cy="156" r="86" />
          <path d="M55 186 A107 107 0 0 1 256 109 Q257 116 248 114 A98 98 0 0 0 65 184 Q64 193 55 186
                   M265 158 A106 106 0 0 1 71 213 Q69 205 78 207 A98 98 0 0 0 257 158 Q261 151 265 158
                   M193 204 Q193 182 213 191 L239 207 Q256 219 239 231 L213 249 Q193 258 193 235 Z" />
        </clipPath>
      </defs>
      <image href="/icons/spmusic-icon-1024.png" width="320" height="320" clipPath="url(#desktop-lyrics-mark)" />
    </svg>
    <button type="button" className="previous" aria-label="上一首" onClick={() => controlPlayback('previous')} />
    <div ref={text} onDoubleClick={() => controlPlayback('togglePlayback')}>
      <strong>{line?.original}</strong>
      {line?.translation && <span>{line.translation}</span>}
    </div>
    <button type="button" className="next" aria-label="下一首" onClick={() => controlPlayback('next')} />
    <button type="button" className="close" aria-label="关闭桌面歌词"
      onClick={() => void getCurrentWindow().close()}><X size={18} /></button>
  </main>
}
