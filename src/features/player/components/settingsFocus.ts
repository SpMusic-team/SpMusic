import type { KeyboardEvent } from 'react'

const controls = 'button,input:not([type=hidden]),textarea,select,a[href],[role=slider]'
const horizontal = '.settings-toolbar,.settings-tags,.settings-popup-nav,.settings-history,[role=group],[data-slot=field],footer,.media-categories > div,.folder-selection-row,.desktop-selection'
const selected = '[aria-pressed=true],[aria-checked=true]'

export function available(element?: HTMLElement | null): boolean {
  return !!element?.isConnected && !element.matches(':disabled,[aria-disabled=true]') &&
    !element.closest('[hidden],[inert],[aria-hidden=true]') && element.getClientRects().length > 0 &&
    getComputedStyle(element).visibility === 'visible'
}

function items(root: Element) {
  return Array.from(root.querySelectorAll<HTMLElement>(controls)).filter(available)
}

function group(element: HTMLElement) {
  return element.closest(horizontal) ?? element
}

function preferred(row: HTMLElement[]) {
  return row.find(el=>el.matches(selected)) ?? row[0]
}

export function firstSetting(container: Element | null) {
  if (!container) return
  const list = items(container)
  if (!list.length) return
  const row = group(list[0])
  return preferred(list.filter(el=>group(el)===row))
}

export function focusSetting(target?: HTMLElement | null, center = false) {
  if (!target || !available(target)) return
  target.focus({preventScroll:true})
  const scroll = target.closest('.settings-scroll,.appearance-sheet-list,.media-scroll')
  const row = target.closest<HTMLElement>('[data-setting],.settings-history')
  const block = row && scroll && row.offsetHeight < scroll.clientHeight ? row : target
  block.scrollIntoView({block:center?'center':'nearest',inline:'nearest',behavior:'instant'})
}

// Group only horizontal choices. Long vertical lists of radio buttons remain
// individually reachable and moving focus never confirms a dialog.
export function moveSettingsFocus(event: KeyboardEvent<HTMLElement>, scope: HTMLElement) {
  const target = event.target as HTMLElement
  const key = event.key
  if (event.defaultPrevented || event.nativeEvent.isComposing || event.ctrlKey || event.altKey ||
      event.metaKey || event.shiftKey || !scope.contains(target) ||
      !['ArrowDown','ArrowUp','ArrowLeft','ArrowRight','Home','End','PageDown','PageUp'].includes(key)) return
  const search = target.matches('.settings-search input')
  // Vertical arrows always leave a slider, even at its minimum or maximum.
  // Keep horizontal arrows, Home/End and Page keys available for adjustment.
  const slider = target.matches('input[type=range],[role=slider]')
  const singleLine = target.matches('input:not([type]),input[type=text],input[type=url],input[type=search]')
  if (search || slider || singleLine) {
    if (key !== 'ArrowDown' && key !== 'ArrowUp') return
  } else if (target.matches('input,textarea,select,[contenteditable=true]')) return
  const list = items(scope)
  const rows: HTMLElement[][] = []
  for (const el of list) {
    const last = rows.at(-1)
    if (last && group(el)===group(last[0])) last.push(el)
    else rows.push([el])
  }
  const index = rows.findIndex(row=>row.includes(target))
  let next: HTMLElement | undefined
  if (search) {
    const results = rows.filter(row=>row[0].closest('.settings-scroll'))
    next = key==='ArrowDown'?results[0]?.[0]:results.at(-1)?.[0]
  } else if (key==='ArrowLeft' || key==='ArrowRight') {
    const row = rows[index]
    if (!row) return
    next = row[row.indexOf(target)+(key==='ArrowRight'?1:-1)]
    if (!next && target.matches('[role=radio]')) next = rows[index+(key==='ArrowRight'?1:-1)]?.[0]
  } else {
    const direction = key==='ArrowUp'||key==='PageUp'?-1:1
    let i = index + direction
    if (key==='Home') i = rows.findIndex(row=>!row[0].closest('.settings-toolbar,form'))
    if (key==='End') i = rows.length-1
    if (key.startsWith('Page')) {
      const height = (target.closest('.settings-scroll,.appearance-sheet-list,.media-scroll') ?? scope).clientHeight
      const top = target.getBoundingClientRect().top
      while (rows[i+direction] && Math.abs(rows[i+direction][0].getBoundingClientRect().top-top)<height) i+=direction
    }
    if (rows[i]) {
      const grips = target.matches('.media-grip') && rows[i].find(el=>el.matches('.media-grip'))
      next = grips || preferred(rows[i])
    }
    if (key==='ArrowUp' && target.closest('.settings-scroll') && rows[i]?.[0].closest('form'))
      next = scope.querySelector<HTMLInputElement>('input') ?? undefined
  }
  event.preventDefault()
  event.stopPropagation()
  focusSetting(next)
}

export function settingsTab(event: KeyboardEvent<HTMLElement>, scope: HTMLElement) {
  const list = items(scope)
  if (!list.length) return
  const index = list.indexOf(event.target as HTMLElement)
  const next = event.shiftKey ? (index<=0?list.length-1:index-1) : (index+1)%list.length
  event.preventDefault()
  focusSetting(list[next])
}
