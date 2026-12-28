import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { emitTo, listen } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { X } from 'lucide-react'
import type { DesktopLine } from '../hooks/useDesktopLyrics'
import '../styles/player/desktop-lyrics.css'

export function DesktopLyrics() {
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

  return <main className="desktop-lyrics" onMouseDown={event => {
    if (event.button === 0) void getCurrentWindow().startDragging()
  }}>
    <div ref={text}>
      <strong>{line?.original}</strong>
      {line?.translation && <span>{line.translation}</span>}
    </div>
    <button type="button" aria-label="关闭桌面歌词" onMouseDown={event => event.stopPropagation()}
      onClick={() => void getCurrentWindow().close()}><X size={18} /></button>
  </main>
}
