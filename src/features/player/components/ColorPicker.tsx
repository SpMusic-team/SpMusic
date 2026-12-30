import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { Popover } from '@base-ui/react/popover'
import { Check, Copy } from 'lucide-react'
import {
  CURATED_COLOR_SWATCHES,
  clamp,
  hsvaToCssRgba,
  hsvaToHex,
  hsvaToRgba,
  hueToHex,
  loadRecentColors,
  normalizeHexColor,
  parseHexColor,
  recordRecentColor,
  rgbToHsva,
  type HexAlphaMode,
  type Hsva,
} from '../model/colorMath'
import '../styles/player/color-picker.css'

const FALLBACK_HSVA: Hsva = { h: 347, s: 87, v: 88, a: 1 }

function syncExternalHsva(previous: Hsva, externalValue: string, allowAlpha: boolean): Hsva {
  const parsed = parseHexColor(externalValue)
  if (!parsed) return previous
  const a = allowAlpha ? parsed.a : 1
  // Preserve current hue when external color is achromatic (black/white/gray)
  // so dragging into corners never snaps the hue slider to red (0 deg).
  const preserveHue = parsed.s === 0 || parsed.v === 0
  return {
    h: preserveHue ? previous.h : parsed.h,
    s: parsed.s,
    v: parsed.v,
    a,
  }
}

function resolveAlphaMode(allowAlpha: boolean, currentText: string): HexAlphaMode {
  if (!allowAlpha) return 'never'
  const clean = currentText.trim().replace(/^#/, '')
  return clean.length === 8 || clean.length === 4 ? 'always' : 'auto'
}

export type ColorPickerPanelProps = {
  value: string
  onChange: (nextValue: string) => void
  allowAlpha?: boolean
  inputAriaLabel?: string
  compact?: boolean
  className?: string
}

export function ColorPickerPanel({
  value,
  onChange,
  allowAlpha = false,
  inputAriaLabel = '十六进制颜色值',
  compact = false,
  className,
}: ColorPickerPanelProps) {
  const [hsva, setHsva] = useState<Hsva>(() => {
    const parsed = parseHexColor(value)
    if (!parsed) return FALLBACK_HSVA
    return { ...parsed, a: allowAlpha ? parsed.a : 1 }
  })
  const [lastExternalValue, setLastExternalValue] = useState(value)
  const [hexDraft, setHexDraft] = useState(value)
  const [inputMode, setInputMode] = useState<'hex' | 'rgb'>('hex')
  const [copied, setCopied] = useState(false)
  const [recentColors, setRecentColors] = useState<string[]>(() => loadRecentColors())
  const copyTimerRef = useRef<number | undefined>(undefined)

  if (value !== lastExternalValue) {
    setLastExternalValue(value)
    setHexDraft(value)
    const parsed = parseHexColor(value)
    if (parsed) {
      const currentHex = hsvaToHex(hsva, allowAlpha ? 'always' : 'never')
      const incomingHex = hsvaToHex({ ...parsed, a: allowAlpha ? parsed.a : 1 }, allowAlpha ? 'always' : 'never')
      if (currentHex !== incomingHex) {
        setHsva((prev) => syncExternalHsva(prev, value, allowAlpha))
      }
    }
  }

  useEffect(() => () => window.clearTimeout(copyTimerRef.current), [])

  const alphaMode = resolveAlphaMode(allowAlpha, value)
  const currentHex = hsvaToHex(hsva, alphaMode)
  const opaqueHex = hsvaToHex(hsva, 'never')
  const previewCss = hsvaToCssRgba(hsva)
  const rgba = hsvaToRgba(hsva)
  const isHexValid = normalizeHexColor(hexDraft, allowAlpha) !== null

  function emitHsva(next: Hsva, recordRecent = false) {
    const clamped: Hsva = {
      h: ((next.h % 360) + 360) % 360,
      s: clamp(next.s, 0, 100),
      v: clamp(next.v, 0, 100),
      a: allowAlpha ? clamp(next.a, 0, 1) : 1,
    }
    const mode: HexAlphaMode = !allowAlpha
      ? 'never'
      : Math.round(clamped.a * 255) < 255
        ? 'always'
        : alphaMode
    const nextHex = hsvaToHex(clamped, mode)
    setHsva(clamped)
    setHexDraft(nextHex)
    setLastExternalValue(nextHex)
    onChange(nextHex)
    if (recordRecent) {
      setRecentColors(recordRecentColor(nextHex))
    }
  }

  function updateSvFromClient(el: HTMLDivElement, clientX: number, clientY: number) {
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return
    const s = clamp(((clientX - rect.left) / rect.width) * 100, 0, 100)
    const v = clamp((1 - (clientY - rect.top) / rect.height) * 100, 0, 100)
    emitHsva({ ...hsva, s, v })
  }

  function handleSvPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    updateSvFromClient(event.currentTarget, event.clientX, event.clientY)
  }

  function handleSvPointerMove(event: PointerEvent<HTMLDivElement>) {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
    updateSvFromClient(event.currentTarget, event.clientX, event.clientY)
  }

  function handleSvPointerUp(event: PointerEvent<HTMLDivElement>) {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
      setRecentColors(recordRecentColor(currentHex))
    }
  }

  function handleSvKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const step = event.shiftKey ? 10 : 2
    if (event.key === 'ArrowLeft') {
      event.preventDefault()
      emitHsva({ ...hsva, s: hsva.s - step }, true)
    } else if (event.key === 'ArrowRight') {
      event.preventDefault()
      emitHsva({ ...hsva, s: hsva.s + step }, true)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      emitHsva({ ...hsva, v: hsva.v + step }, true)
    } else if (event.key === 'ArrowDown') {
      event.preventDefault()
      emitHsva({ ...hsva, v: hsva.v - step }, true)
    }
  }

  function updateHueFromClient(el: HTMLDivElement, clientX: number) {
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0) return
    const ratio = clamp((clientX - rect.left) / rect.width, 0, 1)
    const h = ratio >= 1 ? 359.9 : ratio * 360
    emitHsva({ ...hsva, h })
  }

  function handleHuePointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    updateHueFromClient(event.currentTarget, event.clientX)
  }

  function handleHuePointerMove(event: PointerEvent<HTMLDivElement>) {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
    updateHueFromClient(event.currentTarget, event.clientX)
  }

  function handleHuePointerUp(event: PointerEvent<HTMLDivElement>) {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
      setRecentColors(recordRecentColor(currentHex))
    }
  }

  function handleHueKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const step = event.shiftKey ? 15 : 3
    if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
      event.preventDefault()
      emitHsva({ ...hsva, h: hsva.h - step }, true)
    } else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
      event.preventDefault()
      emitHsva({ ...hsva, h: hsva.h + step }, true)
    }
  }

  function updateAlphaFromClient(el: HTMLDivElement, clientX: number) {
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0) return
    const a = clamp((clientX - rect.left) / rect.width, 0, 1)
    emitHsva({ ...hsva, a })
  }

  function handleAlphaPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    updateAlphaFromClient(event.currentTarget, event.clientX)
  }

  function handleAlphaPointerMove(event: PointerEvent<HTMLDivElement>) {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
    updateAlphaFromClient(event.currentTarget, event.clientX)
  }

  function handleAlphaPointerUp(event: PointerEvent<HTMLDivElement>) {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
      setRecentColors(recordRecentColor(currentHex))
    }
  }

  function handleAlphaKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const step = event.shiftKey ? 0.1 : 0.02
    if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
      event.preventDefault()
      emitHsva({ ...hsva, a: hsva.a - step }, true)
    } else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
      event.preventDefault()
      emitHsva({ ...hsva, a: hsva.a + step }, true)
    }
  }

  function handleHexInputChange(nextRaw: string) {
    setHexDraft(nextRaw)
    const parsed = parseHexColor(nextRaw)
    if (parsed) {
      setHsva((prev) => syncExternalHsva(prev, nextRaw, allowAlpha))
    }
    setLastExternalValue(nextRaw)
    onChange(nextRaw)
  }

  function handleHexBlur() {
    const normalized = normalizeHexColor(hexDraft, allowAlpha)
    if (normalized) {
      setHexDraft(normalized)
      setLastExternalValue(normalized)
      onChange(normalized)
      setRecentColors(recordRecentColor(normalized))
    }
  }

  function handleRgbChannelChange(channel: 'r' | 'g' | 'b' | 'a', rawNumber: number) {
    if (!Number.isFinite(rawNumber)) return
    const nextRgba = {
      ...rgba,
      [channel]: channel === 'a' ? clamp(rawNumber, 0, 100) / 100 : clamp(Math.round(rawNumber), 0, 255),
    }
    const nextHsva = rgbToHsva(nextRgba)
    emitHsva(
      {
        ...nextHsva,
        h: nextHsva.s === 0 || nextHsva.v === 0 ? hsva.h : nextHsva.h,
      },
      true,
    )
  }

  function applySwatch(swatchHex: string) {
    const parsed = parseHexColor(swatchHex)
    if (!parsed) return
    emitHsva({ ...parsed, a: allowAlpha ? parsed.a : 1 }, true)
  }

  async function copyCurrentHex() {
    try {
      await navigator.clipboard?.writeText(currentHex)
      setCopied(true)
      window.clearTimeout(copyTimerRef.current)
      copyTimerRef.current = window.setTimeout(() => setCopied(false), 1200)
    } catch {
      // Clipboard may be unavailable in restricted contexts.
    }
  }

  const normalizedRecent = recentColors
    .map((item) => normalizeHexColor(item, allowAlpha))
    .filter((item): item is string => item !== null)
    .filter((item, index, arr) => arr.indexOf(item) === index)

  return (
    <div className={className ? `cp-root ${className}` : 'cp-root'} data-compact={compact ? 'true' : undefined}>
      <div
        className="cp-sv-board"
        role="slider"
        tabIndex={0}
        aria-label="饱和度与明度"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(hsva.s)}
        aria-valuetext={`饱和度 ${Math.round(hsva.s)}%，明度 ${Math.round(hsva.v)}%`}
        style={{ backgroundColor: hueToHex(hsva.h) }}
        onPointerDown={handleSvPointerDown}
        onPointerMove={handleSvPointerMove}
        onPointerUp={handleSvPointerUp}
        onKeyDown={handleSvKeyDown}
      >
        <div className="cp-sv-white" />
        <div className="cp-sv-black" />
        <div
          className="cp-sv-thumb"
          style={{
            left: `${hsva.s}%`,
            top: `${100 - hsva.v}%`,
            backgroundColor: opaqueHex,
          }}
        />
      </div>

      <div className="cp-sliders">
        <div
          className="cp-slider-track cp-hue-track"
          role="slider"
          tabIndex={0}
          aria-label="色相"
          aria-valuemin={0}
          aria-valuemax={360}
          aria-valuenow={Math.round(hsva.h)}
          onPointerDown={handleHuePointerDown}
          onPointerMove={handleHuePointerMove}
          onPointerUp={handleHuePointerUp}
          onKeyDown={handleHueKeyDown}
        >
          <div
            className="cp-slider-thumb"
            style={{
              left: `${(hsva.h / 360) * 100}%`,
              backgroundColor: hueToHex(hsva.h),
            }}
          />
        </div>

        {allowAlpha && (
          <div
            className="cp-slider-track cp-alpha-track"
            role="slider"
            tabIndex={0}
            aria-label="不透明度"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(hsva.a * 100)}
            aria-valuetext={`${Math.round(hsva.a * 100)}%`}
            onPointerDown={handleAlphaPointerDown}
            onPointerMove={handleAlphaPointerMove}
            onPointerUp={handleAlphaPointerUp}
            onKeyDown={handleAlphaKeyDown}
          >
            <div
              className="cp-alpha-fill"
              style={{
                background: `linear-gradient(to right, transparent, ${opaqueHex})`,
              }}
            />
            <div
              className="cp-slider-thumb"
              style={{
                left: `${hsva.a * 100}%`,
                backgroundColor: previewCss,
              }}
            />
          </div>
        )}
      </div>

      <div className="cp-controls-row">
        <div className="cp-preview-swatch" aria-hidden="true">
          <span style={{ backgroundColor: previewCss }} />
        </div>

        <button
          type="button"
          className="cp-mode-btn"
          title="切换 HEX / RGB 输入"
          onClick={() => setInputMode((prev) => (prev === 'hex' ? 'rgb' : 'hex'))}
        >
          {inputMode === 'hex' ? 'HEX' : 'RGB'}
        </button>

        {inputMode === 'hex' ? (
          <input
            type="text"
            className="cp-hex-input"
            aria-label={inputAriaLabel}
            aria-invalid={!isHexValid}
            spellCheck={false}
            maxLength={allowAlpha ? 9 : 7}
            placeholder={allowAlpha ? '#e11d48ff' : '#e11d48'}
            value={hexDraft}
            onChange={(event) => handleHexInputChange(event.target.value)}
            onBlur={handleHexBlur}
          />
        ) : (
          <div className="cp-rgb-grid" data-alpha={allowAlpha ? 'true' : undefined}>
            <label className="cp-rgb-field">
              <span>R</span>
              <input
                type="number"
                aria-label="红通道"
                min={0}
                max={255}
                value={rgba.r}
                onChange={(event) => handleRgbChannelChange('r', event.target.valueAsNumber)}
              />
            </label>
            <label className="cp-rgb-field">
              <span>G</span>
              <input
                type="number"
                aria-label="绿通道"
                min={0}
                max={255}
                value={rgba.g}
                onChange={(event) => handleRgbChannelChange('g', event.target.valueAsNumber)}
              />
            </label>
            <label className="cp-rgb-field">
              <span>B</span>
              <input
                type="number"
                aria-label="蓝通道"
                min={0}
                max={255}
                value={rgba.b}
                onChange={(event) => handleRgbChannelChange('b', event.target.valueAsNumber)}
              />
            </label>
            {allowAlpha && (
              <label className="cp-rgb-field">
                <span>A</span>
                <input
                  type="number"
                  aria-label="不透明度百分比"
                  min={0}
                  max={100}
                  value={Math.round(rgba.a * 100)}
                  onChange={(event) => handleRgbChannelChange('a', event.target.valueAsNumber)}
                />
              </label>
            )}
          </div>
        )}

        <button
          type="button"
          className="cp-copy-btn"
          aria-label={copied ? '已复制色值' : '复制色值'}
          title={copied ? '已复制色值' : '复制色值'}
          onClick={() => void copyCurrentHex()}
        >
          {copied ? <Check /> : <Copy />}
        </button>
      </div>

      <div className="cp-swatches-group">
        <div className="cp-swatches-row" role="group" aria-label="快捷预设色">
          {CURATED_COLOR_SWATCHES.map((swatch) => (
            <button
              key={swatch}
              type="button"
              className="cp-swatch-btn"
              aria-label={`选择颜色 ${swatch}`}
              aria-pressed={currentHex.toLowerCase() === swatch}
              title={swatch}
              onClick={() => applySwatch(swatch)}
            >
              <span style={{ backgroundColor: swatch }} />
            </button>
          ))}
        </div>

        {normalizedRecent.length > 0 && (
          <>
            <span className="cp-swatches-label">最近使用</span>
            <div className="cp-swatches-row" role="group" aria-label="最近使用的颜色">
              {normalizedRecent.map((swatch) => (
                <button
                  key={swatch}
                  type="button"
                  className="cp-swatch-btn"
                  aria-label={`最近颜色 ${swatch}`}
                  aria-pressed={currentHex.toLowerCase() === swatch.toLowerCase()}
                  title={swatch}
                  onClick={() => applySwatch(swatch)}
                >
                  <span style={{ backgroundColor: swatch }} />
                </button>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  )
}

export type ColorPickerPopoverProps = {
  value: string
  onChange: (nextValue: string) => void
  allowAlpha?: boolean
  ariaLabel: string
  showHexLabel?: boolean
  compact?: boolean
  className?: string
}

export function ColorPickerPopover({
  value,
  onChange,
  allowAlpha = false,
  ariaLabel,
  showHexLabel = false,
  compact = true,
  className,
}: ColorPickerPopoverProps) {
  const parsed = parseHexColor(value)
  const displayCss = parsed ? hsvaToCssRgba({ ...parsed, a: allowAlpha ? parsed.a : 1 }) : '#000000'
  const displayHex = parsed ? hsvaToHex({ ...parsed, a: allowAlpha ? parsed.a : 1 }, allowAlpha ? 'auto' : 'never') : value

  return (
    <Popover.Root>
      <Popover.Trigger
        type="button"
        className={className ? `cp-trigger-btn ${className}` : 'cp-trigger-btn'}
        data-with-label={showHexLabel ? 'true' : undefined}
        aria-label={ariaLabel}
      >
        <span className="cp-trigger-chip" aria-hidden="true">
          <span style={{ backgroundColor: displayCss }} />
        </span>
        {showHexLabel && <span className="cp-trigger-hex">{displayHex}</span>}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner className="cp-popover-positioner" sideOffset={8} align="end">
          <Popover.Popup className="cp-popover-popup">
            <ColorPickerPanel
              value={value}
              onChange={onChange}
              allowAlpha={allowAlpha}
              compact={compact}
            />
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
