import { useEffect, useRef, useState, type PointerEvent, type MouseEvent } from 'react'
import type { PositionTool } from '../model/selectionActions'

export type Menu = { tool: PositionTool; x: number; y: number }
export function useInsertionMenu() {
  const [menu, setMenu] = useState<Menu>()
  const held = useRef(false)
  const press = useRef<{ timer: number; x: number; y: number } | null>(null)
  const cancel = () => {
    if (press.current) window.clearTimeout(press.current.timer)
    press.current = null
  }
  useEffect(() => cancel, [])
  function handlers(tool: PositionTool) {
    const show = (button: HTMLElement) => {
      const rect = button.getBoundingClientRect()
      held.current = true
      setMenu({ tool, x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 })
    }
    return {
      onContextMenu(event: MouseEvent<HTMLButtonElement>) {
        event.preventDefault()
        cancel()
        if (!event.currentTarget.disabled) show(event.currentTarget)
      },
      onPointerDown(event: PointerEvent<HTMLButtonElement>) {
        cancel()
        held.current = false
        if (event.button !== 0 || !event.isPrimary) return
        const button = event.currentTarget
        press.current = { x: event.clientX, y: event.clientY, timer: window.setTimeout(() => show(button), 500) }
      },
      onPointerMove(event: PointerEvent<HTMLButtonElement>) {
        const down = press.current
        if (down && Math.hypot(event.clientX - down.x, event.clientY - down.y) > 10) cancel()
      },
      onPointerLeave: cancel, onPointerCancel: cancel, onPointerUp: cancel,
    }
  }
  return { menu, handlers, close: () => setMenu(undefined), consumed: (detail: number) => detail > 0 && held.current }
}
