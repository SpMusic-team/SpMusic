import { useActiveAccent } from '@/features/plugins/useAccentPlugins'
import { useMemo, type CSSProperties } from 'react'
import { useAppearance } from '@/features/appearance/hooks/useAppearance'
import { createAppearanceCssVars } from '@/features/appearance/model/appearanceCss'

// Portals and the settings preview may use a different scheme from the player.
// Only scope the theme's colors here, leaving motion and sizing inherited.
export function useSettingsPalette(theme: string) {
  const { appearance, resolvedColorScheme } = useAppearance()
  const pack = useActiveAccent()
  const scheme = theme === '暗色' ? 'dark' : theme === '亮色' ? 'light' : resolvedColorScheme
  return useMemo(() => {
    const vars = createAppearanceCssVars(appearance, scheme)
    if (pack) vars['--player-blue'] = pack[scheme]
    const keys = [
      '--player-dock', '--player-ink', '--player-muted', '--player-blue', '--player-blue-soft',
      '--player-blue-ink', '--player-progress-unplayed', '--player-outline-variant', '--player-surface-variant',
      '--app-surface', '--app-text', '--app-text-muted', '--app-text-strong', '--app-border',
    ] as const
    return { colorScheme: scheme, ...Object.fromEntries(keys.map(key => [key, vars[key]])) } as CSSProperties
  }, [appearance, scheme, pack])
}
