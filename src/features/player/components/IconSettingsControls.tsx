import { useEffect, useMemo, useRef, useState } from 'react'
import { Dialog } from '@base-ui/react/dialog'
import { toast } from 'sonner'
import { useAppearance, useSystemIcons } from '@/features/appearance/hooks/useAppearance'
import { cloneAppearance } from '@/features/appearance/model/appearanceThemeCodec'
import type {
  CustomSvgColorMode,
  CustomSvgIconData,
  CustomSvgStrokeCap,
} from '@/features/appearance/model/appearanceTypes'
import { defaultSystemIcons } from '@/icons/providers/defaultIcons'
import {
  BUILTIN_ICON_PACKS,
  loadIconProvider,
  type IconPackMeta,
  type SystemIconProvider,
} from '@/icons/systemIcons'
import {
  createCustomIconPackTemplate,
  CustomSvgGlyph,
  parseCustomIconPackJson,
  sanitizeCustomIconData,
  sanitizeCustomSvg,
  SYSTEM_ICON_SLOTS,
  type IconSlotMeta,
  type SystemIconSlot,
} from '@/icons/svgSanitizer'
import { ColorPickerPanel } from './ColorPicker'
import { moveSettingsFocus } from './settingsFocus'
import { useSettingsPalette } from './useSettingsPalette'

const PREVIEW_SLOTS: readonly SystemIconSlot[] = [
  'previous',
  'play',
  'next',
  'shuffle',
  'repeat',
  'like',
  'libSongs',
  'libFolder',
]

const GROUP_FILTERS = ['全部', '媒体库分类', '播放控制', '播放模式', '音量与状态', '窗口与菜单', '已自定义'] as const
type GroupFilter = (typeof GROUP_FILTERS)[number]

function normalizeActivePackId(provider: string): IconPackMeta['id'] {
  if (provider === 'windows') return 'default'
  if (provider === 'fallback') return 'fluent'
  if (BUILTIN_ICON_PACKS.some((pack) => pack.id === provider)) {
    return provider as IconPackMeta['id']
  }
  return 'default'
}

export function IconPackGalleryControl({ onSelect }: { onSelect: () => void }) {
  const { appearance, saveAndApplyAppearance } = useAppearance()
  const activeId = normalizeActivePackId(appearance.icons.provider)
  const [loadedPacks, setLoadedPacks] = useState<Partial<Record<IconPackMeta['id'], SystemIconProvider>>>({
    default: defaultSystemIcons,
  })

  useEffect(() => {
    let active = true
    void Promise.all(
      BUILTIN_ICON_PACKS.map(async (pack) => [pack.id, await loadIconProvider(pack.id)] as const),
    )
      .then((entries) => {
        if (!active) return
        setLoadedPacks(Object.fromEntries(entries))
      })
      .catch((error: unknown) => {
        console.warn('Unable to preload icon packs for gallery', error)
      })
    return () => { active = false }
  }, [])

  function choosePack(id: IconPackMeta['id']) {
    if (appearance.icons.provider === id) return
    const draft = cloneAppearance(appearance)
    draft.icons.provider = id
    saveAndApplyAppearance(draft)
    onSelect()
  }

  return (
    <div className="icon-pack-section">
      <div className="appearance-title">内置图标包</div>
      <div className="icon-pack-grid" role="radiogroup" aria-label="内置图标包">
        {BUILTIN_ICON_PACKS.map((pack) => {
          const provider = loadedPacks[pack.id] ?? defaultSystemIcons
          const selected = activeId === pack.id
          return (
            <button
              key={pack.id}
              type="button"
              role="radio"
              aria-checked={selected}
              className="icon-pack-card"
              onClick={() => choosePack(pack.id)}
            >
              <div className="icon-pack-preview-strip" aria-hidden="true">
                {PREVIEW_SLOTS.map((slot) => {
                  const Icon = provider[slot]
                  return (
                    <span key={slot} className="icon-pack-preview-cell">
                      <Icon width={20} height={20} />
                    </span>
                  )
                })}
              </div>
              <div className="icon-pack-card-meta">
                <span className="icon-pack-card-header">
                  <strong className="icon-pack-card-name">{pack.name}</strong>
                  {selected && <span className="theme-preset-badge" data-active="true">✓ 当前</span>}
                </span>
                <small className="icon-pack-card-desc">{pack.description}</small>
              </div>
            </button>
          )
        })}
      </div>
    </div>
  )
}

function SlotEditorSheet({
  meta,
  theme,
  still,
  onChanged,
  onClose,
}: {
  meta: IconSlotMeta
  theme: string
  still: boolean
  onChanged: () => void
  onClose: () => void
}) {
  const { appearance, resolvedColorScheme, saveAndApplyAppearance } = useAppearance()
  const icons = useSystemIcons()
  const [palette] = useState(theme)
  const colors = useSettingsPalette(palette)
  const popup = useRef<HTMLDivElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const builtinProbeRef = useRef<HTMLSpanElement>(null)
  const [open, setOpen] = useState(true)
  const existing = appearance.icons.customSlots[meta.key]

  const [baseSvg, setBaseSvg] = useState<{ viewBox: string; body: string } | null>(
    existing ? { viewBox: existing.viewBox, body: existing.body } : null,
  )
  const [scale, setScale] = useState(Math.round((existing?.scale ?? 1) * 100))
  const [offsetX, setOffsetX] = useState(existing?.offsetX ?? 0)
  const [offsetY, setOffsetY] = useState(existing?.offsetY ?? 0)
  const [rotate, setRotate] = useState(existing?.rotate ?? 0)
  const [flipX, setFlipX] = useState(Boolean(existing?.flipX))
  const [flipY, setFlipY] = useState(Boolean(existing?.flipY))
  const [colorMode, setColorMode] = useState<CustomSvgColorMode>(existing?.colorMode ?? 'currentColor')
  const [customColor, setCustomColor] = useState(existing?.customColor ?? '#e11d48')
  const [strokeWidthScale, setStrokeWidthScale] = useState(Math.round((existing?.strokeWidthScale ?? 1) * 100))
  const [strokeCap, setStrokeCap] = useState<CustomSvgStrokeCap>(existing?.strokeCap ?? 'inherit')
  const [opacity, setOpacity] = useState(Math.round((existing?.opacity ?? 1) * 100))
  const [previewBg, setPreviewBg] = useState<'light' | 'dark'>(resolvedColorScheme)
  const [sourceOpen, setSourceOpen] = useState(false)
  const [svgInput, setSvgInput] = useState(
    existing ? `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${existing.viewBox}">${existing.body}</svg>` : '',
  )
  const [error, setError] = useState('')
  const ActiveIcon = icons[meta.key]

  function ensureBaseSvg(): { viewBox: string; body: string } | null {
    if (baseSvg) return baseSvg
    const svgNode = builtinProbeRef.current?.querySelector('svg')
    if (!svgNode) return null
    const captured = sanitizeCustomSvg(svgNode.outerHTML, { preserveColors: true })
    if (captured) {
      setBaseSvg({ viewBox: captured.viewBox, body: captured.body })
      setSvgInput(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${captured.viewBox}">${captured.body}</svg>`)
      return { viewBox: captured.viewBox, body: captured.body }
    }
    return null
  }

  const draftData: CustomSvgIconData | null = useMemo(() => {
    if (!baseSvg) return null
    return {
      viewBox: baseSvg.viewBox,
      body: baseSvg.body,
      scale: Number((scale / 100).toFixed(2)),
      offsetX,
      offsetY,
      rotate,
      flipX,
      flipY,
      colorMode,
      customColor: colorMode === 'custom' ? customColor : undefined,
      strokeWidthScale: Number((strokeWidthScale / 100).toFixed(2)),
      strokeCap,
      opacity: Number((opacity / 100).toFixed(2)),
    }
  }, [baseSvg, scale, offsetX, offsetY, rotate, flipX, flipY, colorMode, customColor, strokeWidthScale, strokeCap, opacity])

  function withBase(apply: () => void) {
    ensureBaseSvg()
    apply()
  }

  function stepRotate(delta: number) {
    withBase(() => {
      setRotate((prev) => {
        let next = prev + delta
        if (next > 180) next -= 360
        if (next < -180) next += 360
        return next
      })
    })
  }

  function resetTransforms() {
    setScale(100)
    setOffsetX(0)
    setOffsetY(0)
    setRotate(0)
    setFlipX(false)
    setFlipY(false)
    setColorMode('currentColor')
    setStrokeWidthScale(100)
    setStrokeCap('inherit')
    setOpacity(100)
  }

  function loadRawSvg(raw: string) {
    const clean = sanitizeCustomSvg(raw, { preserveColors: true })
    if (!clean) {
      setError('未能识别有效的 SVG 图形（支持含 path/circle/rect/line/polygon 等基础图形，上限 64 KB）')
      return false
    }
    setError('')
    setBaseSvg({ viewBox: clean.viewBox, body: clean.body })
    setSvgInput(raw)
    return true
  }

  function commitSave() {
    const resolvedBase = baseSvg ?? ensureBaseSvg()
    if (!resolvedBase) {
      setError('请先选择本地 .svg 文件，或展开源码粘贴 SVG 内容')
      return
    }
    const sanitized = sanitizeCustomIconData({
      viewBox: resolvedBase.viewBox,
      body: resolvedBase.body,
      scale: scale / 100,
      offsetX,
      offsetY,
      rotate,
      flipX,
      flipY,
      colorMode,
      customColor: colorMode === 'custom' ? customColor : undefined,
      strokeWidthScale: strokeWidthScale / 100,
      strokeCap,
      opacity: opacity / 100,
    })
    if (!sanitized) {
      setError('当前 SVG 内容无效，请检查源码')
      return
    }
    const draft = cloneAppearance(appearance)
    draft.icons.customSlots = { ...draft.icons.customSlots, [meta.key]: sanitized }
    saveAndApplyAppearance(draft)
    onChanged()
    toast.success(`已更新“${meta.label}”图标`)
    setOpen(false)
  }

  function restoreSlot() {
    const draft = cloneAppearance(appearance)
    const next = { ...draft.icons.customSlots }
    delete next[meta.key]
    draft.icons.customSlots = next
    saveAndApplyAppearance(draft)
    onChanged()
    toast.success(`已还原“${meta.label}”图标`)
    setOpen(false)
  }

  async function handleFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    if (file.size > 64 * 1024) {
      setError('单个 SVG 文件不能超过 64 KB')
      return
    }
    try {
      const content = await file.text()
      loadRawSvg(content)
    } catch (reason) {
      setError(`读取 SVG 文件失败：${String(reason)}`)
    }
  }

  return (
    <Dialog.Root open={open} onOpenChange={setOpen} onOpenChangeComplete={(shown) => { if (!shown) onClose() }}>
      <Dialog.Portal>
        <Dialog.Backdrop data-slot="dialog-overlay" className="appearance-scrim folder-root-menu-overlay" style={colors} data-still={still || undefined} />
        <Dialog.Popup
          ref={popup}
          data-slot="dialog-content"
          className="appearance-sheet icon-slot-sheet"
          style={colors}
          data-theme={palette}
          data-dialog={meta.label}
          data-still={still || undefined}
          aria-describedby={undefined}
          onKeyDown={(event) => { moveSettingsFocus(event, event.currentTarget); event.stopPropagation() }}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <Dialog.Title data-slot="dialog-title" className="playlist-selection-delete-title">
            自定义图标：{meta.label}（{meta.key}）
          </Dialog.Title>
          <span ref={builtinProbeRef} className="sr-only" aria-hidden="true">
            <ActiveIcon width={24} height={24} />
          </span>

          <div className="icon-slot-sheet-body">
            <div className="icon-editor-stage" data-preview-bg={previewBg}>
              <div className="icon-editor-canvas" aria-label="放大居中参考预览">
                {draftData
                  ? <CustomSvgGlyph data={draftData} strokeWeight={appearance.icons.strokeWeight} width={52} height={52} />
                  : <ActiveIcon width={52} height={52} />}
              </div>
              <div className="icon-editor-real">
                <span className="icon-editor-real-btn" aria-label="实际按钮尺寸预览">
                  {draftData
                    ? <CustomSvgGlyph data={draftData} strokeWeight={appearance.icons.strokeWeight} width={22} height={22} />
                    : <ActiveIcon width={22} height={22} />}
                </span>
                <small>实寸预览</small>
              </div>
              <div className="icon-editor-stage-meta">
                <strong>{existing ? '已自定义' : baseSvg ? '微调预览中' : '当前使用内置图标'}</strong>
                <small>可直接调整下方参数，或导入本地 .svg 替换</small>
                <div className="icon-editor-stage-tools">
                  <button type="button" aria-pressed={previewBg === 'light'} onClick={() => setPreviewBg('light')}>
                    浅底
                  </button>
                  <button type="button" aria-pressed={previewBg === 'dark'} onClick={() => setPreviewBg('dark')}>
                    深底
                  </button>
                  <button type="button" onClick={() => fileRef.current?.click()}>
                    导入 .svg
                  </button>
                  {existing && (
                    <button type="button" onClick={restoreSlot}>
                      还原默认
                    </button>
                  )}
                </div>
              </div>
            </div>

            <input
              ref={fileRef}
              type="file"
              hidden
              accept=".svg,image/svg+xml"
              onChange={(event) => void handleFileChange(event)}
            />

            <div className="icon-editor-controls">
              <div className="icon-editor-sliders">
                <label className="icon-editor-slider">
                  <span>缩放比例</span>
                  <output>{scale}%</output>
                  <input
                    type="range"
                    min={50}
                    max={140}
                    step={5}
                    value={scale}
                    onChange={(event) => withBase(() => setScale(event.target.valueAsNumber))}
                  />
                </label>
                <label className="icon-editor-slider">
                  <span>水平偏移 X</span>
                  <output>{offsetX > 0 ? `+${offsetX}%` : `${offsetX}%`}</output>
                  <input
                    type="range"
                    min={-25}
                    max={25}
                    step={1}
                    value={offsetX}
                    onChange={(event) => withBase(() => setOffsetX(event.target.valueAsNumber))}
                  />
                </label>
                <label className="icon-editor-slider">
                  <span>垂直偏移 Y</span>
                  <output>{offsetY > 0 ? `+${offsetY}%` : `${offsetY}%`}</output>
                  <input
                    type="range"
                    min={-25}
                    max={25}
                    step={1}
                    value={offsetY}
                    onChange={(event) => withBase(() => setOffsetY(event.target.valueAsNumber))}
                  />
                </label>
                <label className="icon-editor-slider">
                  <span>旋转角度</span>
                  <output>{rotate}°</output>
                  <input
                    type="range"
                    min={-180}
                    max={180}
                    step={5}
                    value={rotate}
                    onChange={(event) => withBase(() => setRotate(event.target.valueAsNumber))}
                  />
                </label>
              </div>

              <div className="icon-editor-row">
                <span className="icon-editor-row-label">方向与翻转</span>
                <div className="icon-editor-pills" role="group" aria-label="方向与翻转">
                  <button type="button" onClick={() => stepRotate(-90)}>左转 90°</button>
                  <button type="button" onClick={() => stepRotate(90)}>右转 90°</button>
                  <button type="button" aria-pressed={flipX} onClick={() => withBase(() => setFlipX((v) => !v))}>
                    水平翻转
                  </button>
                  <button type="button" aria-pressed={flipY} onClick={() => withBase(() => setFlipY((v) => !v))}>
                    垂直翻转
                  </button>
                  <button type="button" onClick={resetTransforms}>重置参数</button>
                </div>
              </div>

              <div className="icon-editor-row">
                <span className="icon-editor-row-label">颜色模式</span>
                <div className="icon-editor-pills" role="group" aria-label="颜色模式">
                  <button type="button" aria-pressed={colorMode === 'currentColor'} onClick={() => withBase(() => setColorMode('currentColor'))}>
                    跟随主题色
                  </button>
                  <button type="button" aria-pressed={colorMode === 'original'} onClick={() => withBase(() => setColorMode('original'))}>
                    保留原色
                  </button>
                  <button type="button" aria-pressed={colorMode === 'custom'} onClick={() => withBase(() => setColorMode('custom'))}>
                    指定颜色
                  </button>
                  {colorMode === 'custom' && (
                    <span className="icon-editor-color-badge" aria-hidden="true">
                      <span
                        className="icon-editor-color-dot"
                        style={{ backgroundColor: /^#[0-9a-f]{6}$/i.test(customColor) ? customColor : '#e11d48' }}
                      />
                      <span>{customColor}</span>
                    </span>
                  )}
                </div>
                {colorMode === 'custom' && (
                  <div className="cp-inline-card">
                    <ColorPickerPanel
                      compact
                      allowAlpha={false}
                      inputAriaLabel="指定图标颜色"
                      value={customColor}
                      onChange={(nextHex) => withBase(() => setCustomColor(nextHex))}
                    />
                  </div>
                )}
              </div>

              <div className="icon-editor-sliders">
                <label className="icon-editor-slider">
                  <span>描边粗细</span>
                  <output>{(strokeWidthScale / 100).toFixed(2)}×</output>
                  <input
                    type="range"
                    min={50}
                    max={200}
                    step={5}
                    value={strokeWidthScale}
                    onChange={(event) => withBase(() => setStrokeWidthScale(event.target.valueAsNumber))}
                  />
                </label>
                <label className="icon-editor-slider">
                  <span>不透明度</span>
                  <output>{opacity}%</output>
                  <input
                    type="range"
                    min={30}
                    max={100}
                    step={5}
                    value={opacity}
                    onChange={(event) => withBase(() => setOpacity(event.target.valueAsNumber))}
                  />
                </label>
              </div>

              <div className="icon-editor-row">
                <span className="icon-editor-row-label">线条端点</span>
                <div className="icon-editor-pills" role="group" aria-label="线条端点">
                  <button type="button" aria-pressed={strokeCap === 'inherit'} onClick={() => withBase(() => setStrokeCap('inherit'))}>
                    跟随原样
                  </button>
                  <button type="button" aria-pressed={strokeCap === 'round'} onClick={() => withBase(() => setStrokeCap('round'))}>
                    圆润
                  </button>
                  <button type="button" aria-pressed={strokeCap === 'square'} onClick={() => withBase(() => setStrokeCap('square'))}>
                    锐利
                  </button>
                  <button
                    type="button"
                    aria-expanded={sourceOpen}
                    onClick={() => {
                      if (!sourceOpen && !svgInput) ensureBaseSvg()
                      setSourceOpen((v) => !v)
                    }}
                  >
                    {sourceOpen ? '收起 SVG 源码' : '展开 SVG 源码'}
                  </button>
                </div>
              </div>
            </div>

            {sourceOpen && (
              <label className="icon-slot-svg-input">
                <span>SVG 源码（粘贴后自动解析预览）</span>
                <textarea
                  rows={4}
                  spellCheck={false}
                  placeholder='<svg viewBox="0 0 24 24"><path d="..." fill="currentColor"/></svg>'
                  value={svgInput}
                  onChange={(event) => {
                    const text = event.target.value
                    setSvgInput(text)
                    if (!text.trim()) {
                      setError('')
                      return
                    }
                    loadRawSvg(text)
                  }}
                />
              </label>
            )}
            {error && <p className="font-picker-status" role="alert">{error}</p>}
          </div>

          <footer>
            <Dialog.Close>取消</Dialog.Close>
            <button type="button" onClick={commitSave}>
              应用更改
            </button>
          </footer>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

export function IconSlotGridControl({
  theme,
  still,
  onChanged,
}: {
  theme: string
  still: boolean
  onChanged: () => void
}) {
  const { appearance } = useAppearance()
  const icons = useSystemIcons()
  const [group, setGroup] = useState<GroupFilter>('全部')
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState<IconSlotMeta | null>(null)
  const customSlots = appearance.icons.customSlots
  const customCount = Object.keys(customSlots).length

  const filteredSlots = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    return SYSTEM_ICON_SLOTS.filter((slot) => {
      if (group === '已自定义' && !customSlots[slot.key]) return false
      if (group !== '全部' && group !== '已自定义' && slot.group !== group) return false
      if (!keyword) return true
      return slot.label.toLowerCase().includes(keyword) || slot.key.toLowerCase().includes(keyword)
    })
  }, [group, query, customSlots])

  return (
    <div className="icon-slot-section">
      <div className="icon-preview-strip" aria-label="当前图标实时预览">
        {PREVIEW_SLOTS.map((slot) => {
          const Icon = icons[slot]
          return (
            <span key={slot} className="icon-preview-slot" title={slot}>
              <Icon width={24} height={24} />
            </span>
          )
        })}
      </div>
      <div className="icon-slot-toolbar">
        <input
          type="search"
          aria-label="筛选图标槽位"
          placeholder="搜索 60 个图标槽位（如 播放 / 所有歌曲 / 文件夹 / 设置）…"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <div className="icon-slot-filters" role="group" aria-label="图标分类">
          {GROUP_FILTERS.map((item) => (
            <button
              key={item}
              type="button"
              aria-pressed={group === item}
              onClick={() => setGroup(item)}
            >
              {item === '已自定义' ? `已自定义 (${customCount})` : item}
            </button>
          ))}
        </div>
      </div>

      {filteredSlots.length === 0 ? (
        <p className="font-picker-status">当前筛选下没有图标槽位</p>
      ) : (
        <div className="icon-slot-grid" role="list" aria-label="系统图标槽位列表">
          {filteredSlots.map((slot) => {
            const Icon = icons[slot.key]
            const overridden = Boolean(customSlots[slot.key])
            return (
              <button
                key={slot.key}
                type="button"
                className="icon-slot-tile"
                data-custom={overridden || undefined}
                onClick={() => setEditing(slot)}
              >
                <span className="icon-preview-slot">
                  <Icon width={24} height={24} />
                </span>
                <span className="icon-slot-label">{slot.label}</span>
                {overridden && <span className="icon-slot-dot" aria-label="已自定义" />}
              </button>
            )
          })}
        </div>
      )}

      {editing && (
        <SlotEditorSheet
          meta={editing}
          theme={theme}
          still={still}
          onChanged={onChanged}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  )
}

export function IconPackTransferControl({ onChanged }: { onChanged: () => void }) {
  const { appearance, saveAndApplyAppearance } = useAppearance()
  const fileRef = useRef<HTMLInputElement>(null)
  const customCount = Object.keys(appearance.icons.customSlots).length

  async function handleImportJson(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    if (file.size > 2 * 1024 * 1024) {
      toast.error('图标包文件超过 2 MB 限制')
      return
    }
    try {
      const { slots, importedCount, skippedCount } = parseCustomIconPackJson(await file.text())
      if (importedCount === 0) {
        toast.error('未在文件中找到可导入的有效 SVG 槽位')
        return
      }
      const draft = cloneAppearance(appearance)
      draft.icons.customSlots = { ...draft.icons.customSlots, ...slots }
      saveAndApplyAppearance(draft)
      onChanged()
      toast.success(
        skippedCount > 0
          ? `已导入 ${importedCount} 个自定义图标（跳过 ${skippedCount} 个无效项）`
          : `已导入 ${importedCount} 个自定义图标`,
      )
    } catch (error) {
      toast.error('导入自定义图标包失败', { description: String(error) })
    }
  }

  function handleExportJson() {
    const content = createCustomIconPackTemplate(appearance.icons.customSlots, `${appearance.name} Icons`)
    const blob = new Blob([content], { type: 'application/json;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `spmusic-icons-${appearance.id}.json`
    link.click()
    URL.revokeObjectURL(url)
    toast.success('已导出自定义图标包模板 (.json)')
  }

  function handleClearAll() {
    if (customCount === 0) return
    const draft = cloneAppearance(appearance)
    draft.icons.customSlots = {}
    saveAndApplyAppearance(draft)
    onChanged()
    toast.success('已清除全部自定义单图标覆盖')
  }

  return (
    <>
      <input
        ref={fileRef}
        type="file"
        hidden
        accept=".json,application/json"
        onChange={(event) => void handleImportJson(event)}
      />
      <button type="button" className="appearance-line" onClick={() => fileRef.current?.click()}>
        <span className="appearance-label">
          <span className="appearance-title">导入自定义图标包 (.json)</span>
          <small>批量导入多槽位 SVG 图标包，自动安全清洗并转为跟随主题配色</small>
        </span>
      </button>
      <button type="button" className="appearance-line" onClick={handleExportJson}>
        <span className="appearance-label">
          <span className="appearance-title">导出图标包模板 (.json)</span>
          <small>导出当前自定义图标及全部 60 个槽位键名模板，便于自行制作整套图标包</small>
        </span>
      </button>
      <button type="button" className="appearance-line" disabled={customCount === 0} onClick={handleClearAll}>
        <span className="appearance-label">
          <span className="appearance-title">清除全部自定义图标</span>
          <small>
            {customCount > 0 ? `当前已覆盖 ${customCount} 个图标槽位，点击一键还原` : '当前没有自定义单图标覆盖'}
          </small>
        </span>
      </button>
    </>
  )
}
