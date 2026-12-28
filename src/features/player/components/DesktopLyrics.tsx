import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { emitTo, listen } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { X } from 'lucide-react'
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
    <img src="/icons/spmusic-icon-1024.png" alt="SPMusic" draggable={false} />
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
