import { useCallback, type RefObject } from 'react'

// Use the visible page heading only for its own toolbar, never the floating controls.
export function useMenuHeadingMotion(trigger: RefObject<HTMLButtonElement | null>) {
  return useCallback((header: HTMLElement | null) => connectMenuHeading(trigger, header), [trigger])
}

function connectMenuHeading(trigger: RefObject<HTMLButtonElement | null>, header: HTMLElement | null) {
  const toolbar = trigger.current?.closest('.playlist-management-toolbar')
  const heading = toolbar?.previousElementSibling
  const source = heading?.querySelector('.playlist-management-category')
  const title = heading?.querySelector('h2')
  const menu = header?.closest<HTMLElement>('.folder-root-menu')
  const icon = header?.querySelector<HTMLElement>('.folder-root-menu-category')
  const label = header?.querySelector<HTMLElement>('.folder-root-menu-title')
  if (!menu || !heading || !source || !title || !icon || !label || title.textContent !== label.textContent) return
  if (getComputedStyle(menu).getPropertyValue('--app-motion-duration-scale').trim() === '0'
    || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

  const origin = source.getBoundingClientRect()
  if (!origin.width || origin.top < 0 || origin.bottom > window.innerHeight) return
  // Layout offsets exclude the popup's in-flight transform.
  const x = origin.left + origin.width / 2 - (menu.offsetLeft - menu.offsetWidth / 2 + icon.offsetLeft + icon.offsetWidth / 2)
  const y = origin.top + origin.height / 2 - (menu.offsetTop - menu.offsetHeight / 2 + icon.offsetTop + icon.offsetHeight / 2)
  const gap = title.getBoundingClientRect().left - origin.left - origin.width / 2
  menu.style.setProperty('--menu-x', x + 'px')
  menu.style.setProperty('--menu-y', y + 'px')
  menu.style.setProperty('--menu-title-x', (gap - (label.offsetLeft - icon.offsetLeft - icon.offsetWidth / 2)) + 'px')
  menu.style.setProperty('--menu-title-scale', String(parseFloat(getComputedStyle(title).fontSize) / parseFloat(getComputedStyle(label).fontSize)))
  menu.style.setProperty('--menu-icon-scale', String(origin.width / icon.offsetWidth))
  menu.dataset.fromHeading = ''
  heading.setAttribute('data-menu-heading', '')
  return () => {
    heading.removeAttribute('data-menu-heading')
    delete menu.dataset.fromHeading
  }
}
