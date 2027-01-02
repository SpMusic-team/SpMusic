import { useContext, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { motion, useIsPresent } from 'motion/react'
import { useAppearanceMotion } from '@/features/appearance/hooks/useAppearance'
import { LibraryChromeTransitionContext, type LibraryNavigationGeometry } from '@/features/player/hooks/useLibraryChromeTransition'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Separator } from '@/components/ui/separator'
import { toast } from 'sonner'
import { CategoryEditor } from './MediaSettingsControls'
import { moveSettingsFocus } from './settingsFocus'
import foldersIcon from '@/assets/folder-root-menu/9b161.svg'
import rescanIcon from '@/assets/folder-root-menu/9b2af.svg'
import settingsIcon from '@/assets/folder-root-menu/e41ce.svg'
import { useLibraryPreferences } from '../hooks/useLibraryPreferences'
import { categoryOptions, saveCategoryOptions } from '../model/libraryPreferences'
import { mediaLibraryCategories } from '@/features/player/model/mediaLibraryCategories'
import { LibraryCategoryGlyph } from './LibraryCategoryGlyph'
import { readLibraryLayoutRect } from '@/features/player/model/libraryNavigationGeometry'
import type { PlayerPlaylistViewModel } from '@/features/player/model/playerUiViewModel'
import logo from '@/assets/playlist-library/f8690.png'
import more from '@/assets/playlist-library/94abf.svg'
import parentIcon from '@/assets/playlist-library/2d425.svg'
import shuffleIcon from '@/assets/playlist-library/ce103.svg'
import playIcon from '@/assets/playlist-library/a31d0.svg'
import searchIcon from '@/assets/playlist-library/514fd.svg'

const MotionButton = motion.create(Button)

function moveOverviewFocus(event: KeyboardEvent<HTMLElement>) {
  const { currentTarget: overview, target, key } = event
  if (event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey ||
      event.metaKey || event.shiftKey || !(target instanceof HTMLButtonElement) || !overview.contains(target)) return
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(key)) return

  const more = overview.querySelector<HTMLButtonElement>('.media-library-more')
  const items = [...overview.querySelectorAll<HTMLButtonElement>('[data-category-id]')]
  const index = items.indexOf(target)
  if (!items.length || (index < 0 && target !== more)) return
  event.preventDefault()
  event.stopPropagation()
  // Layout offsets exclude Motion's transforms during entry and return.
  const newRow = items.findIndex(item => item.offsetTop !== items[0].offsetTop)
  const columns = newRow < 0 ? items.length : newRow
  const column = index % columns
  let next: HTMLButtonElement | null | undefined
  if (key === 'Home') next = items[0]
  else if (key === 'End') next = items.at(-1)
  else if (index < 0) {
    if (key === 'ArrowDown' || key === 'PageDown') next = items[0]
  } else if (key === 'ArrowLeft') {
    if (column > 0) next = items[index - 1]
  } else if (key === 'ArrowRight') {
    if (column < columns - 1) next = items[index + 1]
  } else {
    const direction = key === 'ArrowUp' || key === 'PageUp' ? -1 : 1
    const row = index - column
    let dest = row + direction * columns
    if (key.startsWith('Page')) {
      const height = overview.clientHeight - Math.min(overview.clientHeight / 2, parseFloat(getComputedStyle(overview).paddingBottom))
      const step = direction * columns
      while (items[dest + step] && Math.abs(items[dest + step].offsetTop - target.offsetTop) < height) dest += step
    }
    if (dest < 0) next = more
    else if (dest < items.length) next = items[Math.min(dest + column, items.length - 1)]
  }
  next?.focus({ preventScroll: true })
  next?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}

function captureOverviewGeometry(overview: HTMLElement | null, geometry: LibraryNavigationGeometry | undefined) {
  if (!overview || !geometry) return
  const measured = [...overview.querySelectorAll<HTMLElement>('[data-category-id]')]
    .map((item) => [item.dataset.categoryId!, readLibraryLayoutRect(item)] as const)
  for (const [id, rect] of measured) geometry.items.set(id, rect)
  geometry.items.set('overview-scroll', new DOMRect(overview.scrollLeft, overview.scrollTop, 0, 0))
}

function MediaLibraryCategory({ category, onSelect }: { category: typeof mediaLibraryCategories[number]; onSelect: () => void }) {
  const appearance = useAppearanceMotion()
  const chrome = useContext(LibraryChromeTransitionContext)
  const ref = useRef<HTMLButtonElement>(null)
  const selected = chrome.categoryId === category.id
  useLayoutEffect(() => {
    const node = ref.current
    if (!node || !chrome.geometry) return
    const measure = () => chrome.geometry!.current.items.set(category.id, readLibraryLayoutRect(node))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [category.id, chrome.geometry])
  const departure = () => {
    if (!chrome.overviewBoundary) return { x: 0, y: 0, opacity: appearance.disabled ? 1 : 0 }
    if (appearance.disabled || selected) return { x: 0, y: 0, opacity: 1 }
    const geometry = chrome.geometry?.current
    const item = geometry?.items.get(category.id)
    const anchor = geometry?.items.get(chrome.categoryId ?? '')
    if (!item || !anchor) return { x: 0, y: 0, opacity: 0 }
    const relativeX = item.x - anchor.x
    const relativeY = item.y - anchor.y
    const sameColumn = Math.abs(relativeX) < Math.max(item.width * 0.25, 8)
    const heading = geometry?.items.get(`heading:${chrome.categoryId}`)
    const anchorTravelX = heading ? heading.x - anchor.x : 0
    const anchorTravelY = heading ? heading.y - anchor.y : 0
    return {
      x: anchorTravelX + (sameColumn ? 0 : Math.sign(relativeX) * Math.max(window.innerWidth * appearance.libraryNavigation.columnTravel, Math.abs(relativeX) * 0.8)),
      y: anchorTravelY + relativeY * appearance.libraryNavigation.expansion,
      opacity: 0,
    }
  }
  return <MotionButton ref={ref} variant="ghost" className="media-library-category"
    data-category-id={category.id} data-navigation-anchor={selected || undefined} onClick={event => {
      chrome.categoryFocus?.request(event.detail === 0 ? category.id : null)
      onSelect()
    }}
    variants={{ initial: departure, animate: { x: 0, y: 0, opacity: 1 }, exit: departure }}
    initial={chrome.overviewBoundary && selected ? false : 'initial'} animate="animate" exit="exit"
    transition={appearance.libraryNavigation.transition}>
    <motion.span className="media-library-category-disc" aria-hidden="true"
      layoutId={appearance.disabled ? undefined : `library-category-icon:${category.id}`} layoutCrossfade={false}
      transition={{ layout: appearance.libraryNavigation.transition }}
      style={{ '--media-library-category-color': `var(--playlist-category-${category.id})` } as CSSProperties}>
      <LibraryCategoryGlyph category={category} variant="overview" />
    </motion.span>
    <motion.span className="media-library-category-label"
      layoutId={appearance.disabled ? undefined : `library-category-label:${category.id}`} layoutCrossfade={false}
      transition={{ layout: appearance.libraryNavigation.transition }}>{category.label}</motion.span>
  </MotionButton>
}

function MediaLibraryMenu({ library }: { library: NonNullable<PlayerPlaylistViewModel['library']> }) {
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const busy = library.isImportPending || library.isFolderRestorePending || library.isFolderRescanPending || library.isPlaylistRescanPending
  const actions = [
    { label: '选择文件夹', icon: foldersIcon, run: busy ? undefined : library.onSelectFolders },
    { label: '重新扫描', icon: rescanIcon, run: busy ? undefined : library.onRescanFolders },
    { label: '列表选项', icon: settingsIcon, run: () => setEditing(true), keepOpen: true },
  ]
  return <Dialog open={open} onOpenChange={value => { if (value) setEditing(false); setOpen(value) }}>
    <DialogTrigger render={<Button ref={trigger} variant="outline" className="media-library-more" aria-label="更多媒体库操作"><span aria-hidden="true" style={{ maskImage: `url("${more}")` }} /></Button>} />
    {editing ? <DialogContent key="options" className="media-library-options" showCloseButton={false} aria-describedby={undefined} finalFocus={trigger}
      onKeyDown={event => moveSettingsFocus(event, event.currentTarget)}>
      <DialogTitle>列表选项：媒体库</DialogTitle>
      <CategoryEditor value={JSON.stringify(categoryOptions()) ?? ''} confirm={value => {
        try {
          saveCategoryOptions(value)
          setOpen(false)
        } catch { toast.error('媒体库设置保存失败') }
      }} />
    </DialogContent> : <DialogContent key="menu" className="folder-root-menu media-library-menu" overlayClassName="folder-root-menu-overlay menu-motion-overlay" showCloseButton={false} aria-describedby={undefined}
      onKeyDown={event => moveSettingsFocus(event, event.currentTarget)}>
      <DialogTitle className="folder-root-menu-title">媒体库</DialogTitle>
      <Separator className="folder-root-menu-divider" />
      <div className="folder-root-menu-actions">
        {actions.map(({ label, icon, run, keepOpen }) => <Button key={label} variant="ghost" className="folder-root-menu-action" disabled={!run} onClick={() => {
          if (!keepOpen) setOpen(false)
          run?.()
        }}>
          <img className={icon === settingsIcon ? 'folder-root-menu-settings' : undefined} src={icon} alt="" />
          <span>{label}</span>
        </Button>)}
      </div>
    </DialogContent>}
  </Dialog>
}

// Preload the shared toolbar images only when the overview has idle time.
const preparedIcons = new Map<string, HTMLImageElement>()
function usePrepareNavigationIcons(present: boolean) {
  useEffect(() => {
    if (!present || !window.requestIdleCallback) return
    const sources = [parentIcon, shuffleIcon, playIcon, searchIcon]
    const pending = sources.filter(src => !preparedIcons.has(src))
    if (!pending.length) return
    const idle = window.requestIdleCallback(() => {
      for (const src of pending) {
        const image = new Image()
        image.src = src
        preparedIcons.set(src, image)
      }
    })
    return () => window.cancelIdleCallback(idle)
  }, [present])
}

export function MediaLibraryPanel({ playlist }: { playlist: PlayerPlaylistViewModel }) {
  const appearanceMotion = useAppearanceMotion()
  const chromeTransition = useContext(LibraryChromeTransitionContext)
  const isPresent = useIsPresent()
  usePrepareNavigationIcons(isPresent)
  const overviewRef = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const overview = overviewRef.current
    const scroll = chromeTransition.geometry?.current.items.get('overview-scroll')
    if (overview && scroll) {
      overview.scrollLeft = scroll.x
      overview.scrollTop = scroll.y
    }
    captureOverviewGeometry(overview, chromeTransition.geometry?.current)
  }, [chromeTransition.geometry])
  useLayoutEffect(() => {
    const overview = overviewRef.current
    if (!isPresent || !overview || overview.closest('[hidden],[inert]')) return
    const items = [...overview.querySelectorAll<HTMLButtonElement>('[data-category-id]')]
    const previous = items.find(item => item.dataset.categoryId === chromeTransition.categoryId)
    const target = previous ?? items.find(item => item.offsetTop >= overview.scrollTop) ?? items[0]
      ?? overview.querySelector<HTMLButtonElement>('.media-library-more')
    target?.focus({ preventScroll: true })
    if (target?.matches(':focus-visible')) target.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [isPresent, chromeTransition.categoryId])
  useLibraryPreferences()
  const options = categoryOptions()
  const categories = options ? mediaLibraryCategories.filter(item => !options.hidden.includes(item.label))
    .sort((a,b) => options.order.indexOf(a.label)-options.order.indexOf(b.label)) : mediaLibraryCategories
  const library = playlist.library!
  return <motion.section ref={overviewRef} className="media-library-overview" aria-label="媒体库总览"
    onKeyDown={event => {
      if (!isPresent || !event.currentTarget.contains(event.target as Node)) return
      if (event.key === 'Escape' && !event.defaultPrevented && !event.nativeEvent.isComposing &&
          !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
        event.preventDefault()
        event.stopPropagation()
        playlist.onOpenChange(false)
      } else moveOverviewFocus(event)
    }}
    onScroll={() => captureOverviewGeometry(overviewRef.current, chromeTransition.geometry?.current)}
    inert={!isPresent || undefined} aria-hidden={!isPresent || undefined}>
    <motion.header className="media-library-heading"
      variants={appearanceMotion.libraryNavigation.chrome}
      initial="initial" animate="animate" exit="exit"
      transition={appearanceMotion.libraryNavigation.transition}>
      <div className="media-library-brand"><img src={logo} alt="" /><h2>SPMusic</h2></div>
      <MediaLibraryMenu library={library} />
    </motion.header>
    <nav className="media-library-grid" data-layout={options?.layout} aria-label="媒体库分类">
      {categories.map((category) => <MediaLibraryCategory key={category.id} category={category} onSelect={() => {
        captureOverviewGeometry(overviewRef.current, chromeTransition.geometry?.current)
        library.onSelectCategory?.(category.id)
      }} />)}
    </nav>
  </motion.section>
}
