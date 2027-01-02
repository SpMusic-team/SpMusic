import { libraryCoverStart } from '@/features/appearance/model/appearanceMotion'
import type { Transition } from 'motion/react'
import { useLayoutEffect, useRef, type RefObject } from 'react'

// WAAPI affects presentation without touching the card's inline transform or
// triggering its CSS pressed-state transition when a navigation finishes.
export function useCollectionCardNavigation(listRef: RefObject<HTMLDivElement | null>, panelRef: RefObject<HTMLElement | null>, enabled: boolean, ready: boolean, present: boolean, transition: Transition) {
  const { duration = 0, ease } = transition
  const easing = Array.isArray(ease) ? `cubic-bezier(${ease.join(',')})` : 'ease'
  const interrupted = useRef(new WeakMap<HTMLElement, Keyframe>())
  const entered = useRef(false)
  useLayoutEffect(() => {
    // A new layout measurement (for example after zoom) is not a new route.
    if (!present) entered.current = false
    else if (entered.current) return
    const list = listRef.current, panel = panelRef.current
    const snapshots = interrupted.current
    if (!enabled || !ready || !list || !panel) return
    const first = list.firstElementChild as HTMLElement | null
    if (!first || !duration) return
    const { x, scale, opacity } = libraryCoverStart()
    const transform = `translateX(${x}px) scale(${scale})`
    const columns = getComputedStyle(list).gridTemplateColumns.split(' ').length
    const second = list.children.item(columns) as HTMLElement | null
    const stride = second ? second.offsetTop - first.offsetTop : first.offsetHeight
    if (stride <= 0) return
    const top = panel.getBoundingClientRect().top - first.getBoundingClientRect().top
    const begin = Math.max(0, Math.floor(top / stride) - 1) * columns
    const end = Math.min(list.children.length, (Math.ceil((top + panel.clientHeight) / stride) + 1) * columns)
    const moving: { row: HTMLElement; animation: Animation }[] = []
    for (let index = begin; index < end; index++) {
      const row = list.children.item(index) as HTMLElement
      const baseOpacity = row.dataset.unavailable === 'true' ? 0.5 : 1
      const from = snapshots.get(row) ?? { transform: present ? transform : 'none', opacity: present ? opacity * baseOpacity : baseOpacity }
      snapshots.delete(row)
      const animation = row.animate([{ ...from, transformOrigin: 'left top' }, { transform: present ? 'none' : transform, opacity: present ? baseOpacity : opacity * baseOpacity, transformOrigin: 'left top' }], { duration: duration * 1000, easing, fill: 'both' })
      moving.push({ row, animation })
      if (present) void animation.finished.then(() => {
        entered.current = true
        animation.cancel()
      }).catch(() => {})
    }
    return () => {
      for (const { row, animation } of moving) {
        if (animation.playState === 'running') {
          const style = getComputedStyle(row)
          snapshots.set(row, { transform: style.transform, opacity: style.opacity })
        }
      }
      // Snapshot all interrupted cards before invalidating computed styles.
      for (const { animation } of moving) animation.cancel()
    }
  }, [listRef, panelRef, enabled, ready, present, duration, easing])
}
