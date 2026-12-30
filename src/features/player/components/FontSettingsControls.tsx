import { useEffect, useMemo, useRef, useState } from 'react'
import { Dialog } from '@base-ui/react/dialog'
import { isTauri } from '@tauri-apps/api/core'
import { toast } from 'sonner'
import { useAppearance } from '@/features/appearance/hooks/useAppearance'
import {
  quoteFontFamily,
  resolveLyricsFontFamily,
  resolveUiFontFamily,
} from '@/features/appearance/model/appearanceCss'
import { cloneAppearance } from '@/features/appearance/model/appearanceThemeCodec'
import {
  deleteCustomFont,
  importCustomFont,
  listCustomFonts,
  listSystemFonts,
  subscribeCustomFonts,
  syncCustomFontFaces,
  type CustomFontEntry,
  type SystemFontEntry,
} from '@/features/appearance/services/customFonts'
import { moveSettingsFocus } from './settingsFocus'
import { useSettingsPalette } from './useSettingsPalette'

type FontSlot = 'latinFont' | 'cjkFont' | 'lyricsFont'
type FilterMode = 'all' | 'cjk' | 'custom' | 'sans' | 'serif' | 'mono'

const slotMeta: Record<FontSlot, { title: string; emptyLabel: string; description: string; defaultFilter: FilterMode }> = {
  latinFont: {
    title: '界面西文与主字体',
    emptyLabel: '跟随基础预设',
    description: '优先用于英文、数字与主界面；留空则使用上方基础字族预设',
    defaultFilter: 'all',
  },
  cjkFont: {
    title: '中文字体（混排回退）',
    emptyLabel: '跟随系统默认',
    description: '与西文字体搭配混排，例如 Geist 搭配思源黑体或霞鹜文楷',
    defaultFilter: 'cjk',
  },
  lyricsFont: {
    title: '歌词独立字体',
    emptyLabel: '跟随界面字体',
    description: '同时作用于主屏歌词与桌面浮窗歌词，可单独选用更具氛围感的字形',
    defaultFilter: 'cjk',
  },
}

const filterOptions: Array<{ id: FilterMode; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'cjk', label: '中文' },
  { id: 'custom', label: '已导入' },
  { id: 'sans', label: '无衬线' },
  { id: 'serif', label: '衬线' },
  { id: 'mono', label: '等宽' },
]

function formatBytes(bytes: number) {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`
  return `${bytes} B`
}

export function FontPreviewCard() {
  const { appearance } = useAppearance()
  const { typography } = appearance
  const uiFamily = resolveUiFontFamily(typography)
  const lyricsFamily = resolveLyricsFontFamily(typography)
  const activeWeight = Math.min(800, typography.lyricsWeight + 200)

  return (
    <div className="font-preview-section">
      <div className="font-preview-card" aria-label="字体实时预览">
        <div
          className="font-preview-header"
          style={{ fontFamily: uiFamily, fontWeight: typography.uiWeight }}
        >
          <div className="font-preview-track">
            <strong className="font-preview-title">小步舞曲 · Waltz</strong>
            <span className="font-preview-artist">陈绮贞 — Groupies 吉他手</span>
          </div>
          <span
            className="font-preview-time"
            style={{ fontVariantNumeric: typography.tabularNums ? 'tabular-nums' : 'normal' }}
          >
            02:38 / 04:19
          </span>
        </div>
        <div className="font-preview-lyrics" style={{ fontFamily: lyricsFamily }}>
          <p className="font-preview-lyric-active" style={{ fontWeight: activeWeight }}>
            天空突然下起倾盆大雨 · Sudden Rain
          </p>
          <p className="font-preview-lyric-next" style={{ fontWeight: typography.lyricsWeight }}>
            恋人在屋檐下相偎相依 · Sheltering Together
          </p>
        </div>
      </div>
    </div>
  )
}

function FontPickerSheet({
  slot,
  currentValue,
  theme,
  still,
  onSelect,
  onClose,
}: {
  slot: FontSlot
  currentValue: string
  theme: string
  still: boolean
  onSelect: (family: string) => void
  onClose: () => void
}) {
  const meta = slotMeta[slot]
  const [palette] = useState(theme)
  const colors = useSettingsPalette(palette)
  const popup = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(true)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<FilterMode>(meta.defaultFilter)
  const [systemFonts, setSystemFonts] = useState<SystemFontEntry[]>([])
  const [customFonts, setCustomFonts] = useState<CustomFontEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    void Promise.all([listSystemFonts(), listCustomFonts()])
      .then(([sys, custom]) => {
        if (!active) return
        setSystemFonts(sys)
        setCustomFonts(custom)
        setLoading(false)
      })
      .catch((reason: unknown) => {
        if (!active) return
        setError(String(reason))
        setLoading(false)
      })
    return () => { active = false }
  }, [])

  const normalizedQuery = query.trim().toLowerCase()

  const candidates = useMemo(() => {
    const customItems: Array<{ family: string; displayName: string; badge: string; category: string; supportsCjk: boolean; isCustom: boolean }> =
      customFonts.map((font) => ({
        family: font.family,
        displayName: font.family,
        badge: '已导入',
        category: 'other',
        supportsCjk: true,
        isCustom: true,
      }))
    const customNames = new Set(customItems.map((item) => item.family.toLowerCase()))
    const systemItems = systemFonts
      .filter((font) => !customNames.has(font.family.toLowerCase()))
      .map((font) => ({
        family: font.family,
        displayName: font.displayName,
        badge: font.supportsCjk ? '中文' : font.category === 'mono' ? '等宽' : font.category === 'serif' ? '衬线' : '',
        category: font.category,
        supportsCjk: font.supportsCjk,
        isCustom: false,
      }))
    const merged = [...customItems, ...systemItems]
    return merged.filter((item) => {
      if (filter === 'custom' && !item.isCustom) return false
      if (filter === 'cjk' && !item.supportsCjk) return false
      if ((filter === 'sans' || filter === 'serif' || filter === 'mono') && item.category !== filter) return false
      if (!normalizedQuery) return true
      return item.family.toLowerCase().includes(normalizedQuery)
        || item.displayName.toLowerCase().includes(normalizedQuery)
    })
  }, [customFonts, systemFonts, filter, normalizedQuery])

  const visibleCandidates = candidates.slice(0, 150)

  function choose(family: string) {
    onSelect(family)
    setOpen(false)
  }

  return (
    <Dialog.Root open={open} onOpenChange={setOpen} onOpenChangeComplete={(shown) => { if (!shown) onClose() }}>
      <Dialog.Portal>
        <Dialog.Backdrop data-slot="dialog-overlay" className="appearance-scrim folder-root-menu-overlay" style={colors} data-still={still || undefined} />
        <Dialog.Popup
          ref={popup}
          initialFocus={() => popup.current?.querySelector<HTMLElement>('input') ?? true}
          data-slot="dialog-content"
          className="appearance-sheet font-picker-sheet"
          style={colors}
          data-theme={palette}
          data-dialog={meta.title}
          data-still={still || undefined}
          aria-describedby={undefined}
          onKeyDown={(event) => { moveSettingsFocus(event, event.currentTarget); event.stopPropagation() }}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <Dialog.Title data-slot="dialog-title" className="playlist-selection-delete-title">
            {meta.title}
          </Dialog.Title>
          <div className="font-picker-controls">
            <input
              type="search"
              aria-label="搜索字体"
              placeholder="搜索系统或已导入字体…"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            <div className="font-picker-filters" role="group" aria-label="字体筛选">
              {filterOptions.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={filter === option.id}
                  onClick={() => setFilter(option.id)}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>

          <div className="appearance-sheet-list font-picker-list" role="radiogroup" aria-label={meta.title}>
            <button
              type="button"
              role="radio"
              aria-checked={!currentValue}
              onClick={() => choose('')}
            >
              <span className="font-picker-item-copy">
                <span>{meta.emptyLabel}</span>
                <small>使用默认回退规则</small>
              </span>
            </button>
            {loading && <p className="font-picker-status">正在读取本机字体列表…</p>}
            {error && <p className="font-picker-status" role="alert">{error}</p>}
            {!loading && !error && visibleCandidates.length === 0 && (
              <p className="font-picker-status">没有匹配的字体</p>
            )}
            {visibleCandidates.map((item) => (
              <button
                key={item.family}
                type="button"
                role="radio"
                aria-checked={currentValue === item.family}
                onClick={() => choose(item.family)}
              >
                <span className="font-picker-item-copy">
                  <span className="font-picker-item-name" style={{ fontFamily: quoteFontFamily(item.family) }}>
                    {item.displayName}
                    {item.badge && <em className="font-picker-badge">{item.badge}</em>}
                  </span>
                  <small style={{ fontFamily: quoteFontFamily(item.family) }}>
                    听歌 · Music 01:23{item.displayName !== item.family ? ` (${item.family})` : ''}
                  </small>
                </span>
              </button>
            ))}
            {candidates.length > visibleCandidates.length && (
              <p className="font-picker-status">
                已显示前 {visibleCandidates.length} / {candidates.length} 款字体，输入关键字可快速定位
              </p>
            )}
          </div>

          <footer>
            <Dialog.Close>关闭</Dialog.Close>
          </footer>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

export function FontSlotControl({
  slot,
  theme,
  still,
  onChanged,
}: {
  slot: FontSlot
  theme: string
  still: boolean
  onChanged: () => void
}) {
  const { appearance, saveAndApplyAppearance } = useAppearance()
  const [open, setOpen] = useState(false)
  const meta = slotMeta[slot]
  const current = appearance.typography[slot]

  function handleSelect(family: string) {
    if (family === current) return
    const draft = cloneAppearance(appearance)
    draft.typography[slot] = family
    saveAndApplyAppearance(draft)
    onChanged()
  }

  return (
    <>
      <button
        type="button"
        className="appearance-line"
        aria-label={meta.title}
        onClick={() => setOpen(true)}
      >
        <span className="appearance-label">
          <span className="appearance-title">{meta.title}</span>
          <small style={current ? { fontFamily: quoteFontFamily(current) } : undefined}>
            {current || meta.emptyLabel}
          </small>
          <small>{meta.description}</small>
        </span>
      </button>
      {open && (
        <FontPickerSheet
          slot={slot}
          currentValue={current}
          theme={theme}
          still={still}
          onSelect={handleSelect}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  )
}

export function CustomFontManagerControl({ onChanged }: { onChanged: () => void }) {
  const { appearance, saveAndApplyAppearance } = useAppearance()
  const [fonts, setFonts] = useState<CustomFontEntry[]>([])
  const [busy, setBusy] = useState(false)
  const desktopAvailable = isTauri()

  useEffect(() => {
    let active = true
    const load = () => {
      void syncCustomFontFaces()
        .then((list) => {
          if (active) setFonts(list)
        })
        .catch((error: unknown) => {
          console.warn('Unable to list custom fonts', error)
        })
    }
    load()
    const unsubscribe = subscribeCustomFonts(load)
    return () => {
      active = false
      unsubscribe()
    }
  }, [])

  function applyImportedTo(family: string, slot: FontSlot) {
    const draft = cloneAppearance(appearance)
    draft.typography[slot] = family
    saveAndApplyAppearance(draft)
    onChanged()
    const label = slot === 'cjkFont' ? '中文字体' : slot === 'lyricsFont' ? '歌词字体' : '界面主字体'
    toast.success(`已将“${family}”设为${label}`)
  }

  async function handleImport() {
    if (!desktopAvailable) {
      toast.info('请在桌面应用中导入本地字体文件')
      return
    }
    setBusy(true)
    try {
      const imported = await importCustomFont()
      if (!imported) return
      setFonts(await syncCustomFontFaces())
      toast.success(`已导入字体“${imported.family}”`)
    } catch (error) {
      toast.error('导入字体失败', { description: String(error) })
    } finally {
      setBusy(false)
    }
  }

  async function handleDelete(entry: CustomFontEntry) {
    setBusy(true)
    try {
      const removed = await deleteCustomFont(entry.id)
      if (!removed) return
      if (
        appearance.typography.latinFont === entry.family
        || appearance.typography.cjkFont === entry.family
        || appearance.typography.lyricsFont === entry.family
      ) {
        const draft = cloneAppearance(appearance)
        if (draft.typography.latinFont === entry.family) draft.typography.latinFont = ''
        if (draft.typography.cjkFont === entry.family) draft.typography.cjkFont = ''
        if (draft.typography.lyricsFont === entry.family) draft.typography.lyricsFont = ''
        saveAndApplyAppearance(draft)
        onChanged()
      }
      setFonts(await syncCustomFontFaces())
      toast.success(`已移除本地字体“${entry.family}”`)
    } catch (error) {
      toast.error('移除字体失败', { description: String(error) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="custom-font-manager">
      <button
        type="button"
        className="appearance-line"
        disabled={busy || !desktopAvailable}
        onClick={() => void handleImport()}
      >
        <span className="appearance-label">
          <span className="appearance-title">导入本地字体文件</span>
          <small>
            {desktopAvailable
              ? '选择 .ttf、.otf 或 .woff2 文件并保存到本地，导入后可在界面、中文混排与歌词中选用'
              : '仅桌面版支持导入本地字体文件'}
          </small>
        </span>
      </button>

      {fonts.length > 0 && (
        <div className="custom-font-list" role="list" aria-label="已导入的本地字体">
          {fonts.map((entry) => (
            <div key={entry.id} className="custom-font-item" role="listitem">
              <div className="custom-font-info">
                <strong style={{ fontFamily: quoteFontFamily(entry.family) }}>
                  {entry.family}
                </strong>
                <small style={{ fontFamily: quoteFontFamily(entry.family) }}>
                  听歌 · Music 01:23 · {entry.format.toUpperCase()} · {formatBytes(entry.sizeBytes)}
                </small>
              </div>
              <div className="custom-font-actions">
                <button type="button" disabled={busy} onClick={() => applyImportedTo(entry.family, 'latinFont')}>
                  设为界面
                </button>
                <button type="button" disabled={busy} onClick={() => applyImportedTo(entry.family, 'cjkFont')}>
                  设为中文
                </button>
                <button type="button" disabled={busy} onClick={() => applyImportedTo(entry.family, 'lyricsFont')}>
                  设为歌词
                </button>
                <button type="button" disabled={busy} onClick={() => void handleDelete(entry)}>
                  移除
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
