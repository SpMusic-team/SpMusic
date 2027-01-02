import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { animate, AnimatePresence, motion, useMotionValue } from 'motion/react'
import { Check, Clock, Lock, Settings, SkipForward, ArrowDownAZ } from 'lucide-react'
import { useSystemIcons } from '@/features/appearance/hooks/useAppearance'
import { VisualizationMenu } from './VisualizationMenu'
import { showPlaybackModeToast } from './playbackModePresentation'
import { AudioVisualization } from './AudioVisualization'
import { useAvailablePresets, type VisualizationOptions } from './visualizationOptions'
import { immersive, presetTitle, orders, presets as builtins, type Preset, readVisualization, storageKey, type Order } from './spectrum'

type Props = {
  options: VisualizationOptions
  screen: 'player'|'library'
  stage: RefObject<HTMLElement | null>
  fullscreen: boolean
  trackId: string | null
  still: boolean
  close: () => void
  settings: () => void
}

export function EqualizerSpectrum({options, trackId, still}: {options: VisualizationOptions, trackId: string, still: boolean}) {
  if (options.equalizer === '已禁用') return null
  const circular = options.equalizer === '圆形'
  return <div className="visualization-equalizer" aria-hidden>
    <AudioVisualization preset={circular ? builtins[0] : builtins[6]} circular={circular}
      trackId={trackId} still={still} options={options} />
  </div>
}

export function VisualizationLayer(props: Props) {
  const {screen, options, trackId} = props
  const available = useAvailablePresets(options)
  if (!available) return null
  if (!available.length) return screen === 'player' && trackId ?
    <button className="visualization-empty" onClick={props.settings}>没有可用预设，打开可视化设置</button> : null
  return <ActiveVisualization {...props} key={available.map(p=>p.name).join('|')} available={available} />
}

function ActiveVisualization({ stage, fullscreen, trackId, still, close, settings, available, options, screen }: Props & {available: Preset[]}) {
  const icons = useSystemIcons()
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const drag = useRef<{ id: number, x: number, y: number } | null>(null)
  const suppressClick = useRef(false)
  const titleX = useMotionValue(0)
  const [selection, select] = useState(() => readVisualization(available))
  const { order, likes, dislikes } = selection
  const [expanded, expand] = useState(false)
  const [query, search] = useState('')
  const [sorted, sort] = useState(false)
  // Keep a row in place while rating it. Apply the filter when the list closes.
  const [openingDislikes, setOpeningDislikes] = useState(dislikes)
  const excluded = expanded ? openingDislikes : dislikes
  const presets = useMemo(() => options.hideDisliked
    ? available.filter(p => !excluded.includes(p.name)) : available, [available,excluded,options.hideDisliked])
  const preset = presets.includes(selection.preset) ? selection.preset : presets[0] ?? available[0]
  const [idle, setIdle] = useState(fullscreen && options.autoHide)
  const hidden = idle && !!trackId && !expanded
  const confined = options.confine && !immersive(preset)
  const shadeCover = confined && !fullscreen && options.cover
  const hidePanel = !trackId || (hidden && fullscreen)
  const previousTrack = useRef(trackId)
  const duration = still ? 0 : .32

  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify({ fullscreen, preset: preset.name, order, likes, dislikes }))
    } catch (error) { console.error('无法保存可视化预设', error) }
  }, [fullscreen, preset, order, likes, dislikes])

  useEffect(() => {
    if (!trackId) return
    const changed = previousTrack.current && previousTrack.current !== trackId
    previousTrack.current = trackId
    if (expanded || order === '锁定' || presets.length < 2) return
    const next = () => {
      if (drag.current) return
      const offset = order === '随机播放' ? 1 + Math.floor(Math.random() * (presets.length - 1)) : 1
      select(current => ({ ...current, preset: presets[(Math.max(0,presets.indexOf(current.preset)) + offset) % presets.length] }))
    }
    if (order === '根据曲目变化') {
      if (changed) next()
      return
    }
    const timer = window.setInterval(next, options.interval)
    return () => clearInterval(timer)
  }, [expanded, order, trackId, presets, options.interval])

  useLayoutEffect(() => {
    const layer = root.current
    if (!layer || !trackId || screen !== 'player') return
    let frame = 0
    let last = ''
    let measuredAt = -Infinity
    function measure(now: number) {
      frame = requestAnimationFrame(measure)
      if (now - measuredAt < 30) return
      measuredAt = now
      // The input region stays at rest while incoming and outgoing cards rotate.
      // Keep the last bounds while the more menu temporarily removes it.
      const rect = stage.current?.querySelector('.cover-input-region')?.getBoundingClientRect()
      if (rect && rect.width > 0 && layer) {
        const bounds = [rect.left, rect.top, rect.width, rect.height].map(Math.round)
        if (last !== bounds.join()) {
          last = bounds.join()
          bounds.forEach((value, i) => layer.style.setProperty('--viz-' + ['left','top','width','height'][i], value + 'px'))
        }
      }
    }
    measure(performance.now())
    return () => cancelAnimationFrame(frame)
  }, [stage, trackId, screen])

  useEffect(() => {
    if (!trackId || screen !== 'player') return
    let timer = 0
    function wake() {
      clearTimeout(timer)
      setIdle(false)
      if (!expanded) timer = window.setTimeout(() => {
        if (!drag.current && !document.querySelector('[data-slot="dropdown-menu-content"][data-open], [role="dialog"]:not([data-closed])')
          && !root.current?.querySelector(':focus-visible')) setIdle(true)
        else wake()
      }, options.timeout)
    }
    function key(event: KeyboardEvent) {
      wake()
      if (event.key !== 'Escape' || document.querySelector('[data-slot="dropdown-menu-content"][data-open], [role="dialog"]:not([data-closed])')) return
      event.preventDefault()
      event.stopPropagation()
      if (expanded) {
        expand(false)
        requestAnimationFrame(() => trigger.current?.focus())
      } else close()
    }
    if (fullscreen && options.autoHide && !expanded) timer = window.setTimeout(() => setIdle(true), 0)
    else wake()
    window.addEventListener('keydown', key, true)
    window.addEventListener('pointermove', wake)
    window.addEventListener('pointerdown', wake, true)
    window.addEventListener('wheel', wake, true)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('keydown', key, true)
      window.removeEventListener('pointermove', wake)
      window.removeEventListener('pointerdown', wake, true)
      window.removeEventListener('wheel', wake, true)
    }
  }, [close, expanded, fullscreen, trackId, screen, options.autoHide, options.timeout])

  useLayoutEffect(() => {
    const host = stage.current
    if (!host || screen !== 'player' || !trackId) return
    host.setAttribute('data-viz-active','true')
    host.style.setProperty('--viz-art',options.cover ? '1' : '0')
    host.style.setProperty('--viz-track',String(hidden && !fullscreen ? options.trackOpacity : 1))
    host.style.setProperty('--viz-cover',String(hidden && !fullscreen && !shadeCover ? options.trackOpacity : 1))
    host.style.setProperty('--viz-controls',String(hidden && !fullscreen ? options.controlsOpacity : 1))
    return () => {
      host.removeAttribute('data-viz-active')
      for (const key of ['--viz-art','--viz-track','--viz-cover','--viz-controls']) host.style.removeProperty(key)
    }
  },[stage,screen,trackId,hidden,fullscreen,options,shadeCover])
  if (screen === 'library') return trackId && presets.length > 0 && <div className="visualization-library" aria-hidden>
    <AudioVisualization key={preset.name} options={options} preset={preset} trackId={trackId} still={still} />
  </div>
  const orderIcons = { 锁定: Lock, 根据曲目变化: SkipForward, 按持续时间: Clock, 随机播放: icons.shuffle }
  const OrderIcon = orderIcons[order]
  const ordered = sorted ? [...presets].sort((a,b) => presetTitle(a).localeCompare(presetTitle(b))) : presets
  const filtered = ordered.filter(p => (presetTitle(p) + p.label).includes(query.trim().toLowerCase()))

  return <motion.div className="visualization-layer" ref={root} data-fullscreen={fullscreen} data-immersive={!confined} data-idle={hidden}
    initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration }}>
    <motion.div className="visualization-wash" animate={{ opacity: hidden || expanded ? fullscreen ? 1 : .25 : 0 }}
      transition={{ duration: hidden ? duration * 1.6 : duration * .6 }} />
    <AnimatePresence>
    {trackId && presets.length > 0 && <motion.div className="visualization-stage" layout transition={{ duration }} initial={{ opacity: 0 }} exit={{ opacity: 0 }}
      data-shaded={shadeCover && (hidden || expanded) && options.trackOpacity <= .5}
      animate={{ opacity: hidden || expanded ? 1 : fullscreen || immersive(preset) ? .24 : .46 }}>
      {shadeCover && <motion.div className="visualization-cover-shade" initial={false}
        animate={{ opacity: hidden || expanded ? 1 - options.trackOpacity : 0 }} transition={{ duration }} />}
      <AnimatePresence initial={false}>
        <AudioVisualization key={preset.name} options={options} preset={preset} trackId={trackId} still={still} />
      </AnimatePresence>
    </motion.div>}
    </AnimatePresence>
    {hidden && options.firstTap && <div className="visualization-dismiss" />}
    {expanded && trackId && <div className="visualization-dismiss" onPointerDown={() => expand(false)} />}
    {options.panel && <motion.section className="visualization-panel" aria-label="频谱预设" data-expanded={expanded}
      inert={hidePanel} transition={{ duration: duration * .75 }}
      animate={{
        opacity: hidePanel ? 0 : 1,
        '--viz-panel-opacity': hidden && !fullscreen ? options.panelOpacity : 1,
        y: hidePanel ? -16 : 0,
      }}>
      <div className="visualization-toolbar">
        {expanded ? <>
          <input className="visualization-search" placeholder="搜索预设" value={query} onChange={e => search(e.target.value)} />
          <button type="button" aria-label="按名称排序" aria-pressed={sorted} onClick={() => sort(!sorted)}><ArrowDownAZ /></button>
          <button type="button" aria-label="可视化设置" onClick={settings}><Settings /></button>
        </> : <>
        <button type="button" className="visualization-title" ref={trigger} aria-expanded={expanded}
          aria-label={'选择预设 ' + presetTitle(preset)} title="左右拖动切换预设，单击打开列表"
          onPointerDown={event => {
            if (!event.isPrimary || event.button !== 0) return
            event.currentTarget.setPointerCapture(event.pointerId)
            drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY }
            suppressClick.current = false
            titleX.stop()
            titleX.set(0)
          }}
          onPointerMove={event => {
            const start = drag.current
            if (start?.id !== event.pointerId) return
            const dx = event.clientX - start.x
            const dy = event.clientY - start.y
            if (Math.hypot(dx, dy) > 6) suppressClick.current = true
            if (!still && suppressClick.current && Math.abs(dx) > Math.abs(dy)) {
              titleX.set(Math.max(-80, Math.min(80, dx)))
            }
          }}
          onPointerUp={event => {
            const start = drag.current
            if (start?.id !== event.pointerId) return
            drag.current = null
            const dx = event.clientX - start.x
            const dy = event.clientY - start.y
            if (ordered.length && Math.abs(dx) >= 32 && Math.abs(dx) > Math.abs(dy)) {
              suppressClick.current = true
              const step = dx < 0 ? 1 : -1
              const index = (ordered.indexOf(preset) + step + ordered.length) % ordered.length
              select(current => ({ ...current, preset: ordered[index] }))
              if (!still) titleX.set(step * 48)
            }
            animate(titleX, 0, { duration: still ? 0 : .2, ease: 'easeOut' })
          }}
          onLostPointerCapture={event => {
            if (drag.current?.id !== event.pointerId) return
            drag.current = null
            titleX.set(0)
          }}
          onClick={event => {
            if (event.detail && suppressClick.current) return
            search('')
            setOpeningDislikes(dislikes)
            expand(true)
          }}>
          <icons.audioWave />
          <span><motion.span style={{ x: titleX }}>{presets.length ? presetTitle(preset) : '全部预设已隐藏'}<small>{preset.milk ? '第三方 · MilkDrop' : '内置 · ' + preset.label}</small></motion.span></span>
        </button>
        <VisualizationMenu<Order>
          trigger={<button type="button" aria-label={'切换预设方式 · ' + order} title={order + ' · 长按或右键查看更多'}><OrderIcon /></button>}
          value={order}
          choices={orders.map(value => {
            const Icon = orderIcons[value]
            return { value, label: value, icon: <Icon /> }
          })}
          change={value => select({ ...selection, order: value })}
          cycle={() => {
            const next = orders[(orders.indexOf(order) + 1) % orders.length]
            select({ ...selection, order: next })
            showPlaybackModeToast({ icon: orderIcons[next], pressed: true, label: next })
          }} />
        </>}
        <button type="button" aria-label={expanded ? '收起预设' : '关闭可视化'} onClick={() => expanded ? expand(false) : close()}>
          <icons.close />
        </button>
      </div>
      <AnimatePresence>
      {expanded && <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }}
        exit={{ height: 0, opacity: 0 }} transition={{ duration: duration * .75 }}>
        <div className="visualization-list">
          {!filtered.length && <p>{presets.length ? '没有匹配的预设' : '全部预设已隐藏，可在设置中关闭隐藏不喜欢的预设'}</p>}
          {filtered.map(p => {
            const liked = likes.includes(p.name)
            const disliked = dislikes.includes(p.name)
            return <div key={p.name} className="visualization-row">
              <button type="button" aria-pressed={preset === p} onClick={() => select({ ...selection, preset: p })}>
                <icons.audioWave /><span>{presetTitle(p)}<small>{p.milk ? '第三方 · MilkDrop' : '内置 · ' + p.label}</small></span>{p === preset && <Check />}
              </button>
              <button type="button" aria-label={'喜欢 ' + p.label} aria-pressed={liked}
                onClick={() => select({ ...selection, dislikes: dislikes.filter(n => n !== p.name), likes: liked ? likes.filter(n => n !== p.name) : [...likes, p.name] })}>
                {liked ? <icons.likeSelected /> : <icons.like />}
              </button>
              <button type="button" aria-label={'不喜欢 ' + p.label} aria-pressed={disliked}
                onClick={() => select({ ...selection, likes: likes.filter(n => n !== p.name),
                  dislikes: disliked ? dislikes.filter(n => n !== p.name) : [...dislikes,p.name] })}>
                {disliked ? <icons.dislikeSelected /> : <icons.dislike />}
              </button>
            </div>
          })}
        </div>
      </motion.div>}
      </AnimatePresence>
    </motion.section>}
  </motion.div>
}
