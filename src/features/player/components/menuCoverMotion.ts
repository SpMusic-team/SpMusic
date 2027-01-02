/** Keep the moving cover outside the scroll clip, using the player's full-resolution pixels. */
export function connectMenuCover(menu: HTMLElement, host?: HTMLElement) {
  const source = host?.querySelector('canvas')
  const card = host?.closest<HTMLElement>('.track-card-content')
  const target = menu.querySelector<HTMLElement>('.more-menu-cover')
  const scroll = menu.querySelector<HTMLElement>('.more-actions-scroll')
  if (!source?.width || !source.height || !card || !target?.querySelector('canvas') || !scroll ||
    matchMedia('(prefers-reduced-motion: reduce)').matches ||
    getComputedStyle(menu).getPropertyValue('--app-motion-duration-scale').trim() === '0') return

  const origin = source.getBoundingClientRect()
  if (!origin.width || !target.offsetWidth) return
  const copy = document.createElement('canvas')
  copy.width = source.width
  copy.height = source.height
  const context = copy.getContext('2d')
  if (!context) return
  context.drawImage(source, 0, 0)
  copy.className = 'more-menu-cover more-cover-flight'
  copy.setAttribute('aria-hidden', 'true')

  // Exclude the generic popup lift before reading the final centred geometry.
  menu.dataset.fromCover = ''
  const bounds = menu.getBoundingClientRect()
  const end = target.getBoundingClientRect()
  const dx = origin.left - end.left
  const dy = origin.top - end.top
  copy.style.left = (end.left - bounds.left) + 'px'
  copy.style.top = (end.top - bounds.top) + 'px'
  copy.style.setProperty('--cover-scale', String(origin.width / end.width))
  const frame = source.closest<HTMLElement>('.cover-frame')
  if (frame) {
    const radius = parseFloat(getComputedStyle(frame).borderTopLeftRadius)
    copy.style.setProperty('--cover-radius', radius * end.width / frame.offsetWidth + 'px')
  }
  menu.style.setProperty('--menu-x', dx + 'px')
  menu.style.setProperty('--menu-y', dy + 'px')
  // The tablet panel contracts from the player bounds while its controls
  // retain their own size. The first row follows the lower edge of the art.
  const left = Math.max(0, bounds.left + dx)
  const top = Math.max(0, bounds.top + dy)
  const extraWidth = Math.max(0, window.innerWidth - 2 * left - bounds.width)
  menu.style.setProperty('--panel-extra', extraWidth + 'px')
  menu.style.setProperty('--panel-width-scale', String(1 + extraWidth / bounds.width))
  menu.style.setProperty('--panel-height-scale', String(Math.max(1, (window.innerHeight - 2 * top) / bounds.height)))
  menu.style.setProperty('--actions-y', Math.max(0, origin.height - end.height) + 'px')
  for (const [pill, label] of [['title-pill', 'more-track-title'], ['artist-pill', 'more-track-byline']]) {
    const from = card.querySelector('.' + pill + ' .ping-pong-text')
    const to = menu.querySelector<HTMLElement>('.' + label)
    if (!from || !to) continue
    const a = from.getBoundingClientRect()
    const b = to.getBoundingClientRect()
    if (!a.height || !b.height) continue
    to.style.setProperty('--label-x', (a.left - b.left - dx) + 'px')
    to.style.setProperty('--label-y', (a.top - b.top - dy) + 'px')
  }
  menu.append(copy)
  card.dataset.menuSource = ''

  // A scrolled summary no longer lines up with the snapshot. Keep the
  // player hidden until dismissal even when falling back to the normal lift.
  const onScroll = () => menu.toggleAttribute('data-from-cover', scroll.scrollTop === 0)
  const reset = () => {
    delete menu.dataset.fromCover
    copy.remove()
    scroll.removeEventListener('scroll', onScroll)
    window.removeEventListener('resize', reset)
  }
  scroll.addEventListener('scroll', onScroll)
  window.addEventListener('resize', reset)
  return () => {
    reset()
    delete card.dataset.menuSource
  }
}
