import { useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuRadioGroup,
  DropdownMenuRadioItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'

type Props<T extends string> = {
  trigger: ReactElement
  value: T
  choices: readonly { value: T, label: string, icon: ReactNode }[]
  change: (value: T) => void
  cycle: () => void
  settings?: () => void
}

export function VisualizationMenu<T extends string>({ trigger, value, choices, change, cycle, settings }: Props<T>) {
  const [open, setOpen] = useState(false)
  const hold = useRef(0)
  const held = useRef(false)
  const cancel = () => clearTimeout(hold.current)
  useEffect(() => () => clearTimeout(hold.current), [])
  return <DropdownMenu open={open} onOpenChange={(next, details) => {
    if (!next || details.reason !== 'trigger-press') setOpen(next)
  }}>
    <DropdownMenuTrigger render={trigger}
      onPointerDown={event => {
        if (event.button !== 0) return
        held.current = false
        hold.current = window.setTimeout(() => {
          held.current = true
          setOpen(true)
        }, 500)
      }}
      onPointerUp={cancel} onPointerCancel={cancel} onPointerLeave={cancel}
      onContextMenu={event => {
        event.preventDefault()
        cancel()
        setOpen(true)
      }}
      onKeyDown={event => {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') setOpen(true)
      }}
      onClick={event => {
        if (!held.current || !event.detail) cycle()
      }} />
    <DropdownMenuContent className="audio-visualization-menu" align="start" sideOffset={12}>
      <DropdownMenuRadioGroup value={value} onValueChange={next => {
        change(next as T)
        setOpen(false)
      }}>
        {choices.map(item => <DropdownMenuRadioItem key={item.value} value={item.value}>
          {item.icon}{item.label}
        </DropdownMenuRadioItem>)}
      </DropdownMenuRadioGroup>
      {settings && <DropdownMenuItem onClick={settings}>可视化设置</DropdownMenuItem>}
    </DropdownMenuContent>
  </DropdownMenu>
}
