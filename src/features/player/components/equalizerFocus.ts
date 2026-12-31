import type { KeyboardEvent } from 'react'
import { available, focusSetting } from './settingsFocus'

export function equalizerKey(event: KeyboardEvent<HTMLElement>, navigate: (index: number) => void) {
  const root = event.currentTarget
  const target = event.target as HTMLElement
  const key = event.key
  // Portalled dialogs have their own keyboard scope.
  if (!root.contains(target) || event.defaultPrevented || event.nativeEvent.isComposing ||
      event.altKey || event.metaKey || event.shiftKey || target.matches('input')) return
  const nav = target.closest('.eq-header nav')
  const toolbar = target.closest('.eq-toolbar')
  const horizontal = key === 'ArrowLeft' || key === 'ArrowRight'
  const edge = key === 'Home' || key === 'End'
  const direction = key === 'ArrowLeft' || key === 'PageUp' ? -1 : 1
  const active = root.querySelector<HTMLElement>('.eq-header nav [aria-pressed=true]')
  const switchPage = event.ctrlKey && (key === 'PageUp' || key === 'PageDown')
  if (event.ctrlKey && !switchPage) return
  let next: HTMLElement | undefined | null
  if (switchPage || (nav && (horizontal || edge))) {
    const tabs = Array.from(root.querySelectorAll<HTMLButtonElement>('.eq-header nav button'))
    const current = tabs.findIndex(button => button === active)
    const index = key === 'Home' ? 0 : key === 'End' ? tabs.length-1 :
      (current + direction + tabs.length) % tabs.length
    navigate(index)
    next = tabs[index]
  } else if (nav && key === 'ArrowDown') {
    next = root.querySelector('.eq-toolbar button:enabled')
  } else if (toolbar && key === 'ArrowUp') {
    next = toolbar.matches('.eq-selection') ? root.querySelector('.eq-check') : active
  } else if (toolbar && key === 'ArrowDown') {
    next = root.querySelector('.eq-check') ?? root.querySelector('.eq-view [role=slider][aria-disabled=false], .eq-add button:enabled')
  } else if (target.matches('.eq-check') && key === 'ArrowDown') {
    next = root.querySelector('.eq-selection button:enabled')
  } else if (target.matches('.eq-check') && key === 'ArrowUp') {
    next = root.querySelector('.eq-toolbar button:enabled')
  } else if ((horizontal || edge) && (toolbar || target.matches('.eq-control,.eq-check'))) {
    // Follow the same parameter across bands before leaving the strip.
    const selector = toolbar ? 'button' : target.matches('.eq-check') ? '.eq-check' : '.eq-control'
    const items = Array.from((toolbar ?? root).querySelectorAll<HTMLElement>(selector)).filter(available)
    const index = items.indexOf(target)
    next = key === 'Home' ? items[0] : key === 'End' ? items.at(-1) : items[index+direction]
    if (target.closest('.eq-band') && target.matches('.eq-control')) {
      const candidates = direction > 0 ? items.slice(index+1) : items.slice(0,index).reverse()
      next = candidates.find(el => el.closest('.eq-band') &&
        el.getAttribute('aria-label') === target.getAttribute('aria-label')) ?? next
    }
  } else return
  event.preventDefault()
  event.stopPropagation()
  focusSetting(next)
}
