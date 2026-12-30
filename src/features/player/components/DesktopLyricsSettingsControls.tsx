import { Lock, LockOpen, RotateCcw, Tv } from 'lucide-react'
import { useSyncExternalStore } from 'react'
import type { DesktopLyricsController } from '../hooks/useDesktopLyrics'
import {
  DESKTOP_LYRICS_COLOR_PRESETS,
  readDesktopLyricsPreferences,
  resetDesktopLyricsPreferences,
  saveDesktopLyricsPreferences,
  subscribeDesktopLyricsPreferences,
  type DesktopLyricsAlign,
  type DesktopLyricsBackgroundMode,
  type DesktopLyricsLayout,
  type DesktopLyricsOutlineStyle,
  type DesktopLyricsPreferences,
} from '../model/desktopLyricsPreferences'
import { ColorPickerPopover } from './ColorPicker'

const LAYOUT_OPTIONS: ReadonlyArray<{ value: DesktopLyricsLayout; label: string }> = [
  { value: 'single', label: '单行' },
  { value: 'double', label: '双行预告' },
]

const ALIGN_OPTIONS: ReadonlyArray<{ value: DesktopLyricsAlign; label: string }> = [
  { value: 'left', label: '居左' },
  { value: 'center', label: '居中' },
  { value: 'right', label: '居右' },
]

const BACKGROUND_OPTIONS: ReadonlyArray<{ value: DesktopLyricsBackgroundMode; label: string }> = [
  { value: 'hover', label: '悬停微底' },
  { value: 'frosted', label: '常驻磨砂' },
  { value: 'none', label: '极简无底' },
]

const OUTLINE_OPTIONS: ReadonlyArray<{ value: DesktopLyricsOutlineStyle; label: string }> = [
  { value: 'soft-shadow', label: '柔和阴影' },
  { value: 'crisp-stroke', label: '清晰描边' },
  { value: 'none', label: '无描边' },
]

export function DesktopLyricsSettingsControl({
  controller,
  onChanged,
}: {
  controller?: DesktopLyricsController
  onChanged?: () => void
}) {
  const localPrefs = useSyncExternalStore(
    subscribeDesktopLyricsPreferences,
    readDesktopLyricsPreferences,
    readDesktopLyricsPreferences,
  )
  const prefs = controller?.prefs ?? localPrefs

  function update(patch: Partial<DesktopLyricsPreferences>) {
    if (controller) controller.updatePrefs(patch)
    else saveDesktopLyricsPreferences(patch)
    onChanged?.()
  }

  function resetAll() {
    if (controller) controller.resetPrefs()
    else resetDesktopLyricsPreferences()
    onChanged?.()
  }

  return (
    <div className="dl-settings-block">
      {controller && !controller.enabled && (
        <div className="dl-settings-notice" role="status">
          当前未开启桌面歌词窗口；下方布局、对齐、配色与字号仅作用于悬浮桌面歌词，点击下方「开启桌面歌词」即可实时预览。
        </div>
      )}

      <div className="dl-settings-actions" role="group" aria-label="桌面歌词窗口操作">
        <button
          type="button"
          className="dl-settings-action-btn"
          data-active={controller?.enabled || undefined}
          disabled={!controller || controller.busy}
          onClick={() => void controller?.toggle()}
        >
          <Tv size={16} />
          <span>{controller?.enabled ? '关闭桌面歌词' : '开启桌面歌词'}</span>
        </button>

        <button
          type="button"
          className="dl-settings-action-btn"
          data-active={controller?.locked || undefined}
          disabled={!controller || (!controller.enabled && !controller.locked)}
          onClick={() => void controller?.setLocked(!controller.locked)}
        >
          {controller?.locked ? <LockOpen size={16} /> : <Lock size={16} />}
          <span>{controller?.locked ? '解锁穿透' : '锁定穿透'}</span>
        </button>

        <button
          type="button"
          className="dl-settings-action-btn"
          disabled={!controller}
          onClick={() => void controller?.resetPosition()}
        >
          <RotateCcw size={15} />
          <span>重置位置</span>
        </button>
      </div>

      <button
        type="button"
        className="appearance-line"
        role="switch"
        aria-checked={prefs.alwaysOnTop}
        onClick={() => update({ alwaysOnTop: !prefs.alwaysOnTop })}
      >
        <span className="appearance-label">
          <span className="appearance-title">固定在最顶层</span>
          <small>
            {controller?.waylandTopLimited
              ? '当前为 Linux Wayland 会话，桌面环境可能拦截自动置顶；可对歌词窗口按 Alt+Space 选「总在最前」，或用 GDK_BACKEND=x11 启动'
              : '保持桌面歌词悬浮在其他应用窗口之上（快捷键 Ctrl+Alt+L 可一键锁定/解锁穿透）'}
          </small>
        </span>
        <i />
      </button>

      <div className="appearance-choice">
        <div className="appearance-title">显示模式</div>
        <small>双行模式在当前句下方同步预告下一句歌词</small>
        <div role="group" aria-label="桌面歌词显示模式">
          {LAYOUT_OPTIONS.map(option => (
            <button
              key={option.value}
              type="button"
              aria-pressed={prefs.layout === option.value}
              onClick={() => update({ layout: option.value })}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>

      <button
        type="button"
        className="appearance-line"
        role="switch"
        aria-checked={prefs.showTranslation}
        onClick={() => update({ showTranslation: !prefs.showTranslation })}
      >
        <span className="appearance-label">
          <span className="appearance-title">桌面歌词显示译文</span>
          <small>在当前句下方显示双语歌词译文</small>
        </span>
        <i />
      </button>

      <button
        type="button"
        className="appearance-line"
        role="switch"
        aria-checked={prefs.karaokeSweep}
        onClick={() => update({ karaokeSweep: !prefs.karaokeSweep })}
      >
        <span className="appearance-label">
          <span className="appearance-title">逐字卡拉 OK 扫色</span>
          <small>歌词含逐字时间戳（ELRC / YRC 等）时，按真实语速逐字推进高亮</small>
        </span>
        <i />
      </button>

      {prefs.karaokeSweep && (
        <button
          type="button"
          className="appearance-line"
          role="switch"
          aria-checked={prefs.lineSweepFallback}
          onClick={() => update({ lineSweepFallback: !prefs.lineSweepFallback })}
        >
          <span className="appearance-label">
            <span className="appearance-title">普通 LRC 模拟扫色</span>
            <small>无逐字时间戳时改为整行匀速推进；关闭则保持干净整行高亮</small>
          </span>
          <i />
        </button>
      )}

      <div className="appearance-choice">
        <div className="appearance-title">对齐方式</div>
        <div role="group" aria-label="桌面歌词对齐方式">
          {ALIGN_OPTIONS.map(option => (
            <button
              key={option.value}
              type="button"
              aria-pressed={prefs.align === option.value}
              onClick={() => update({ align: option.value })}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>

      <div className="appearance-choice">
        <div className="appearance-title">背景底板</div>
        <small>悬停微底平时完全透明；常驻磨砂适合在复杂画面上阅读</small>
        <div role="group" aria-label="桌面歌词背景底板">
          {BACKGROUND_OPTIONS.map(option => (
            <button
              key={option.value}
              type="button"
              aria-pressed={prefs.backgroundMode === option.value}
              onClick={() => update({ backgroundMode: option.value })}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>

      <div className="appearance-choice">
        <div className="appearance-title">文字描边</div>
        <div role="group" aria-label="桌面歌词文字描边">
          {OUTLINE_OPTIONS.map(option => (
            <button
              key={option.value}
              type="button"
              aria-pressed={prefs.outlineStyle === option.value}
              onClick={() => update({ outlineStyle: option.value })}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>

      <div className="dl-settings-presets">
        <div className="appearance-title">桌面歌词配色方案</div>
        <small className="dl-settings-preset-hint">「自适应防融合」自动结合高亮度核心、深色护边轮廓与 WCAG 亮度校准，压在纯白微信或深色终端上都能清晰辨认</small>
        <div className="dl-preset-grid" role="group" aria-label="桌面歌词配色方案">
          {DESKTOP_LYRICS_COLOR_PRESETS.map(preset => (
            <button
              key={preset.id}
              type="button"
              className="dl-preset-card"
              aria-pressed={prefs.colorPreset === preset.id}
              onClick={() => update({ colorPreset: preset.id })}
            >
              <span className="dl-preset-swatch" style={{ background: preset.swatch }} aria-hidden="true" />
              <span>{preset.label}</span>
            </button>
          ))}
        </div>

        {prefs.colorPreset === 'custom' && (
          <div className="dl-custom-colors">
            <div className="dl-custom-color-row">
              <span>主文字颜色</span>
              <ColorPickerPopover
                ariaLabel="桌面歌词主文字颜色"
                showHexLabel
                allowAlpha={false}
                value={prefs.customPrimaryColor}
                onChange={hex => update({ customPrimaryColor: hex })}
              />
            </div>
            <div className="dl-custom-color-row">
              <span>扫色与译文强调色</span>
              <ColorPickerPopover
                ariaLabel="桌面歌词扫色与译文强调色"
                showHexLabel
                allowAlpha={false}
                value={prefs.customSecondaryColor}
                onChange={hex => update({ customSecondaryColor: hex })}
              />
            </div>
          </div>
        )}
      </div>

      <div className="dl-settings-sliders">
        <label className="dl-settings-slider">
          <span>字号大小</span>
          <output>{prefs.fontSize}px</output>
          <input
            type="range"
            min={20}
            max={56}
            step={2}
            value={prefs.fontSize}
            onChange={event => update({ fontSize: event.target.valueAsNumber })}
          />
        </label>

        <label className="dl-settings-slider">
          <span>整体不透明度</span>
          <output>{prefs.opacity}%</output>
          <input
            type="range"
            min={40}
            max={100}
            step={5}
            value={prefs.opacity}
            onChange={event => update({ opacity: event.target.valueAsNumber })}
          />
        </label>

        <label className="dl-settings-slider">
          <span>窗口宽度</span>
          <output>{prefs.width}px</output>
          <input
            type="range"
            min={480}
            max={1360}
            step={20}
            value={prefs.width}
            onChange={event => update({ width: event.target.valueAsNumber })}
          />
        </label>
      </div>

      <div className="dl-settings-footer">
        <button type="button" className="dl-settings-reset-btn" onClick={resetAll}>
          恢复桌面歌词默认样式
        </button>
      </div>
    </div>
  )
}
