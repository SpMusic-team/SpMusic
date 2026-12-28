import { CheckIcon } from 'lucide-react'
import { useAppearance } from '@/features/appearance/hooks/useAppearance'
import { builtinAppearanceIds } from '@/features/appearance/model/builtinAppearances'

export function ThemePresetGallery({ onSelect }: { onSelect?: () => void }) {
  const { themes, activeThemeId, resolvedColorScheme, selectTheme } = useAppearance()

  return (
    <div className="theme-preset-section">
      <div className="appearance-title">主题配色</div>
      <div className="theme-preset-grid" role="radiogroup" aria-label="主题预设">
        {themes.map(({ appearance }) => {
          const colors = appearance.colorSchemes[resolvedColorScheme]
          const selected = appearance.id === activeThemeId
          const isBuiltin = builtinAppearanceIds.has(appearance.id)
          const displayName = appearance.id === 'default' && appearance.name === 'SpMusic Default'
            ? 'SpMusic 默认'
            : appearance.name
          return (
            <button
              key={appearance.id}
              type="button"
              role="radio"
              aria-checked={selected}
              className="theme-preset-card"
              onClick={() => {
                if (selected) return
                selectTheme(appearance.id)
                onSelect?.()
              }}
            >
              <span
                className="theme-preset-swatch"
                aria-hidden="true"
                style={{
                  background: colors.background,
                  borderColor: colors.border,
                }}
              >
                <span
                  className="theme-preset-swatch-sidebar"
                  style={{ background: colors.playerDock, borderColor: colors.border }}
                >
                  <span style={{ background: colors.playerBlue }} />
                  <span style={{ background: colors.playerSurfaceVariant }} />
                  <span style={{ background: colors.playerSurfaceVariant }} />
                </span>
                <span className="theme-preset-swatch-main">
                  <span className="theme-preset-swatch-row" style={{ background: colors.surface }}>
                    <span className="theme-preset-swatch-art" style={{ background: colors.accentSoft }}>
                      <span style={{ background: colors.accent }} />
                    </span>
                    <span className="theme-preset-swatch-lines">
                      <span style={{ background: colors.textStrong }} />
                      <span style={{ background: colors.textMuted }} />
                    </span>
                  </span>
                  <span
                    className="theme-preset-swatch-dock"
                    style={{ background: colors.playerDock, borderColor: colors.border }}
                  >
                    <span className="theme-preset-swatch-play" style={{ background: colors.playerBlue }} />
                    <span className="theme-preset-swatch-track" style={{ background: colors.playerProgressUnplayed }}>
                      <span style={{ background: colors.playerProgressPlayed }} />
                    </span>
                  </span>
                </span>
              </span>
              <span className="theme-preset-meta">
                <span className="theme-preset-header">
                  <strong className="theme-preset-name">{displayName}</strong>
                  {selected ? (
                    <span className="theme-preset-badge" data-active="true">
                      <CheckIcon aria-hidden="true" />
                      当前
                    </span>
                  ) : !isBuiltin ? (
                    <span className="theme-preset-badge">自定义</span>
                  ) : null}
                </span>
                {appearance.metadata.description ? (
                  <small className="theme-preset-desc">{appearance.metadata.description}</small>
                ) : null}
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
