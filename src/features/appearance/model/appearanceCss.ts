import type { AppearanceCssVars, AppearancePreset, AppearanceTypography, ResolvedColorScheme } from './appearanceTypes'

const presetFontStacks: Record<AppearanceTypography['fontFamily'], { head: readonly string[]; generic: string }> = {
  geist: { head: ["'Geist Variable'"], generic: 'sans-serif' },
  system: { head: ['system-ui', '-apple-system', "'Segoe UI'"], generic: 'sans-serif' },
  serif: { head: ['Georgia', "'Times New Roman'"], generic: 'serif' },
  monospace: { head: ['ui-monospace', "'Cascadia Code'", 'Consolas'], generic: 'monospace' },
}

export function quoteFontFamily(name: string): string {
  const cleaned = name.replace(/[\r\n\t"'\\;{}]/g, '').trim().slice(0, 80)
  return cleaned ? `"${cleaned}"` : ''
}

function dedupeStack(parts: string[]): string {
  const seen = new Set<string>()
  const result: string[] = []
  for (const part of parts) {
    if (!part) continue
    const key = part.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    result.push(part)
  }
  return result.join(', ')
}

export function resolveUiFontFamily(typography: AppearanceTypography): string {
  const preset = presetFontStacks[typography.fontFamily] ?? presetFontStacks.geist
  const latin = quoteFontFamily(typography.latinFont)
  const cjk = quoteFontFamily(typography.cjkFont)
  if (latin) {
    return dedupeStack([latin, cjk, ...preset.head, preset.generic])
  }
  if (cjk) {
    if (typography.fontFamily === 'geist') {
      return dedupeStack([...preset.head, cjk, preset.generic])
    }
    return dedupeStack([cjk, ...preset.head, preset.generic])
  }
  return dedupeStack([...preset.head, preset.generic])
}

export function resolveLyricsFontFamily(typography: AppearanceTypography): string {
  const ui = resolveUiFontFamily(typography)
  const lyrics = quoteFontFamily(typography.lyricsFont)
  return lyrics ? dedupeStack([lyrics, ...ui.split(', ')]) : ui
}

const presetDisplayNames: Record<AppearanceTypography['fontFamily'], string> = {
  geist: 'Geist',
  system: '系统字体',
  serif: '衬线字体',
  monospace: '等宽字体',
}

export function summarizeTypography(typography: Pick<AppearanceTypography, 'fontFamily' | 'latinFont' | 'cjkFont' | 'lyricsFont'>): string {
  const uiParts = [
    typography.latinFont || presetDisplayNames[typography.fontFamily] || 'Geist',
    typography.cjkFont || null,
  ].filter(Boolean)
  const uiLabel = uiParts.join(' + ')
  const lyricsLabel = typography.lyricsFont ? `歌词：${typography.lyricsFont}` : '歌词跟随界面'
  return `${uiLabel} · ${lyricsLabel}`
}

const iconPackDisplayNames: Record<string, string> = {
  default: 'SpMusic',
  fluent: 'Fluent',
  ios: 'iOS',
  minimal: '极简细线',
  rounded: '柔和实心',
  sharp: '锐利几何',
  windows: 'SpMusic',
  fallback: 'Fluent',
}

const libraryIconStyleDisplayNames: Record<string, string> = {
  colorful: '原版多彩',
  tinted: '柔和单色',
  monochrome: '中性纯色',
  minimal: '极简无底',
}

export function summarizeIcons(icons: AppearancePreset['icons']): string {
  const packName = iconPackDisplayNames[icons.provider] ?? 'SpMusic'
  const libraryName = libraryIconStyleDisplayNames[icons.libraryStyle] ?? '原版多彩'
  const customCount = Object.keys(icons.customSlots ?? {}).length
  return customCount > 0
    ? `${packName} · ${libraryName} · ${customCount} 个自定义图标`
    : `${packName} · ${libraryName}`
}

function compactNumber(value: number) {
  return Number(value.toFixed(3))
}

function prototypeLength(value: number) {
  return value === 0 ? '0px' : `calc(${compactNumber(value)} * var(--prototype-unit))`
}

function controlLength(value: number) {
  return value === 0 ? '0px' : `calc(${compactNumber(value)} * var(--control-unit, var(--prototype-unit)))`
}

function playerCoverShadow(value: number, responsive = false) {
  if (value === 0) return 'none'
  const scale = value / 50
  const x = compactNumber(-6 * scale)
  const y = compactNumber(6 * scale)
  const blur = compactNumber(4 * scale ** 3)
  const alpha = compactNumber(Math.min(0.5, 0.25 * scale))
  return responsive
    ? `${x}px ${y}px ${blur}px rgba(0, 0, 0, ${alpha})`
    : `${prototypeLength(x)} ${prototypeLength(y)} ${prototypeLength(blur)} rgba(0, 0, 0, ${alpha})`
}

function scaleDuration(baseMs: number, scale: number) {
  return scale === 0 ? '0ms' : `${Math.max(1, Math.round(baseMs * scale))}ms`
}

export function createAppearanceCssVars(appearance: AppearancePreset, resolvedColorScheme: ResolvedColorScheme): AppearanceCssVars {
  const durationScale = appearance.motion.level === 'off' ? 0 : appearance.motion.durationScale
  const colors = appearance.colorSchemes[resolvedColorScheme]
  const coverRadius = prototypeLength(appearance.player.coverRadius * 0.75)
  const coverRadiusResponsive = `${compactNumber(appearance.player.coverRadius * 0.6)}px`
  const coverShadow = playerCoverShadow(appearance.player.coverShadow)
  const coverShadowResponsive = playerCoverShadow(appearance.player.coverShadow, true)
  const lyricEmphasis = appearance.player.activeLyricEmphasis
  const darkScheme = resolvedColorScheme === 'dark'
  // Placeholder covers are objects, not wireframes: they drop the hairline
  // stroke and instead reuse the exact material of a real cover (the same drop
  // shadow, plus a 1px top sheen on the placeholder only). The fill is
  // accent-soft in both schemes (pale mint in light, deep teal in dark) so the
  // placeholder stays one flat surface. The glyph carries the signal through
  // the app's own empty-state language (player-blue-soft disc + player-blue-ink
  // icon), never a generic "missing image" note.
  const coverPlaceholderSurface = colors.accentSoft
  // 1px inner highlight along the top edge. Light needs a visible sheen; on the
  // dark fill 62% white would blow out, so dark drops to 10%.
  const coverPlaceholderSheen = darkScheme ? 'rgb(255 255 255 / 10%)' : 'rgb(255 255 255 / 62%)'
  // The pulse peak mixes accent into the fill itself. The previous formula
  // mixed accent into `surface`, which is invisible once the fill is
  // accent-soft (13% mix reads at contrast ratio 1.02 on the light fill) and
  // collapses back onto the fill in dark (24% mix). Mixing inside the fill
  // stays even across all six themes x light/dark: 16% lands at CR 1.20-1.34.
  const coverPlaceholderPulse = `color-mix(in srgb, ${colors.accent} 16%, ${colors.accentSoft})`

  return {
    '--selection-controls-duration': scaleDuration(appearance.motion.selection.controlsDurationMs, durationScale),
    '--selection-controls-easing': appearance.motion.selection.controlsEasing,
    '--selection-background-duration': scaleDuration(appearance.motion.selection.backgroundDurationMs, durationScale),
    '--selection-check-fill-duration': scaleDuration(appearance.motion.selection.checkFillDurationMs, durationScale),
    '--selection-check-draw-delay': scaleDuration(appearance.motion.selection.checkDrawDelayMs, durationScale),
    '--selection-check-draw-duration': scaleDuration(appearance.motion.selection.checkDrawDurationMs, durationScale),
    '--selection-check-easing': appearance.motion.selection.checkEasing,
    '--selection-dock-enter-duration': scaleDuration(appearance.motion.selection.dockEnterDurationMs, durationScale),
    '--selection-dock-enter-easing': appearance.motion.selection.dockEnterEasing,
    '--selection-dock-crossfade-duration': scaleDuration(appearance.motion.selection.dockCrossfadeDurationMs, durationScale),
    '--selection-dock-exit-duration': scaleDuration(appearance.motion.selection.dockExitDurationMs, durationScale),
    '--selection-dock-exit-easing': appearance.motion.selection.dockExitEasing,
    '--playlist-controller-swipe-page-gap': `${appearance.player.controllerSwipe.pageGap}px`,
    '--playlist-controller-toggle-width': `${appearance.player.controllerSwipe.toggleWidth}px`,
    '--playlist-controller-toggle-height': `${appearance.player.controllerSwipe.toggleHeight}px`,
    '--playlist-controller-toggle-radius': `${appearance.player.controllerSwipe.toggleRadius}px`,
    '--playlist-controller-toggle-feedback': `color-mix(in srgb, ${colors.playerSurfaceVariant} ${appearance.player.controllerSwipe.toggleFeedbackOpacity * 100}%, transparent)`,
    '--playlist-controller-swipe-radius': `${appearance.player.controllerSwipe.radius}px`,
    '--playlist-controller-swipe-highlight': colors.playerSurfaceVariant,
    '--library-icon': colors.libraryIcon,
    '--playlist-category-songs': colors.librarySongs,
    '--playlist-category-folder': colors.libraryFolder,
    '--playlist-category-folders': colors.libraryFolders,
    '--playlist-category-album': colors.libraryAlbum,
    '--playlist-category-artist': colors.libraryArtist,
    '--playlist-category-album-artist': colors.libraryAlbumArtist,
    '--playlist-category-genre': colors.libraryGenre,
    '--playlist-category-year': colors.libraryYear,
    '--playlist-category-composer': colors.libraryComposer,
    '--playlist-category-playlists': colors.libraryPlaylists,
    '--playlist-category-streams': colors.libraryStreams,
    '--playlist-category-queue': colors.libraryQueue,
    '--playlist-category-bookmarks': colors.libraryBookmarks,
    '--playlist-category-most-played': colors.libraryMostPlayed,
    '--playlist-category-highest-rated': colors.libraryHighestRated,
    '--playlist-category-lowest-rated': colors.libraryLowestRated,
    '--playlist-category-recent-played': colors.libraryRecentPlayed,
    '--playlist-category-recent-added': colors.libraryRecentAdded,
    '--playlist-category-long-tracks': colors.libraryLongTracks,
    '--prototype-unit': 'min(0.0390625vw, 0.0694444svh)',
    '--app-bg': colors.background,
    '--app-surface': colors.surface,
    '--app-surface-muted': colors.surfaceMuted,
    '--app-text': colors.text,
    '--app-text-muted': colors.textMuted,
    '--app-text-strong': colors.textStrong,
    '--app-border': colors.border,
    '--app-accent': colors.accent,
    '--app-accent-soft': colors.accentSoft,
    '--app-accent-contrast': colors.accentContrast,
    '--app-radius-sm': appearance.radii.sm,
    '--app-radius-md': appearance.radii.md,
    '--app-radius-lg': appearance.radii.lg,
    '--app-radius-pill': appearance.radii.pill,
    '--app-motion-fast': scaleDuration(160, durationScale),
    '--app-motion-standard': scaleDuration(240, durationScale),
    '--app-motion-slow': scaleDuration(820, durationScale),
    '--app-motion-prototype-press': scaleDuration(200, durationScale),
    '--app-motion-prototype-smart': scaleDuration(300, durationScale),
    '--app-motion-duration-scale': durationScale,
    '--app-motion-easing': appearance.motion.easing,
    '--app-font-family': resolveUiFontFamily(appearance.typography),
    '--app-font-scale': appearance.typography.fontScale,
    '--app-font-weight': appearance.typography.uiWeight,
    '--app-icon-scale': compactNumber(appearance.icons.scale),
    '--app-icon-stroke-scale': appearance.icons.strokeWeight === 'thin' ? 0.78 : appearance.icons.strokeWeight === 'bold' ? 1.28 : 1,
    '--player-lyrics-font-family': resolveLyricsFontFamily(appearance.typography),
    '--player-lyrics-font-weight': appearance.typography.lyricsWeight,
    '--player-lyrics-active-font-weight': Math.min(800, appearance.typography.lyricsWeight + 200),
    '--player-blue': colors.playerBlue,
    '--player-blue-soft': colors.playerBlueSoft,
    '--player-blue-ink': colors.playerBlueInk,
    '--player-outline-variant': colors.playerOutlineVariant,
    '--player-ink': colors.playerInk,
    '--player-muted': colors.playerMuted,
    '--player-lyrics-color': colors.playerLyrics,
    '--player-overlay': colors.playerOverlay,
    '--player-dock': colors.playerDock,
    '--player-surface-variant': colors.playerSurfaceVariant,
    '--player-secondary-container': colors.playerSecondaryContainer,
    '--player-secondary-fix': colors.playerSecondaryFix,
    '--player-controls-radius': controlLength(appearance.player.controls.radius * 0.6),
    '--player-controls-radius-short': `${compactNumber(appearance.player.controls.radius * 0.52)}px`,
    '--player-controls-shadow': appearance.player.controls.shadow / 200,
    '--player-primary-size-scale': appearance.player.controls.primaryButton.sizeScale / 100,
    '--player-progress-played': colors.playerProgressPlayed,
    '--player-progress-unplayed': colors.playerProgressUnplayed,
    '--player-progress-track-thickness': controlLength(appearance.player.controls.progress.trackThickness),
    '--player-progress-thumb-size': controlLength(appearance.player.controls.progress.thumbSize),
    '--player-background-blur': prototypeLength(appearance.player.backgroundBlur * 0.9),
    '--player-background-brightness': `${appearance.player.backgroundBrightness}%`,
    '--player-background-saturation': `${appearance.player.backgroundSaturation}%`,
    '--player-background-mask-opacity': appearance.player.backgroundMaskOpacity / 100,
    '--player-background-vignette-opacity': appearance.player.backgroundVignette / 100,
    '--player-cover-radius': coverRadius,
    '--player-cover-radius-responsive': coverRadiusResponsive,
    '--player-cover-shadow': coverShadow,
    '--player-cover-shadow-responsive': coverShadowResponsive,
    '--player-lyrics-font-scale': appearance.player.lyricsFontScale,
    '--player-lyrics-tight-spacing': appearance.player.lyricsTightSpacing,
    '--player-lyrics-normal-spacing': appearance.player.lyricsNormalSpacing,
    '--player-lyrics-overscroll-distance': `${appearance.player.lyricsOverscrollDistance}px`,
    '--player-lyrics-item-height': `calc(${84 * appearance.player.lyricsFontScale} * var(--prototype-unit))`,
    '--player-lyrics-font-size': `calc(${24 * appearance.player.lyricsFontScale} * var(--prototype-unit))`,
    '--player-lyrics-line-height': `calc(${32 * appearance.player.lyricsFontScale} * var(--prototype-unit))`,
    '--player-lyrics-translation-font-size': `calc(${20 * appearance.player.lyricsFontScale} * var(--prototype-unit))`,
    '--player-lyrics-translation-line-height': `calc(${28 * appearance.player.lyricsFontScale} * var(--prototype-unit))`,
    '--player-active-lyric-color': lyricEmphasis === 'accent' ? colors.playerBlue : colors.playerInk,
    '--player-active-lyric-font-weight': lyricEmphasis === 'bold' || lyricEmphasis === 'combined'
      ? (appearance.typography.lyricsWeight === 400 ? 500 : Math.min(800, appearance.typography.lyricsWeight + 100))
      : appearance.typography.lyricsWeight,
    '--player-active-lyric-scale': lyricEmphasis === 'scale' || lyricEmphasis === 'combined' ? 1.08 : 1,
    '--player-track-title-max-width': prototypeLength(appearance.player.trackMetadata.titleMaxWidth),
    '--player-track-details-max-width': prototypeLength(appearance.player.trackMetadata.detailsMaxWidth),
    '--player-theme-gradient': `linear-gradient(145deg, ${colors.accent}, ${colors.accentSoft} 48%, ${colors.surfaceMuted})`,
    '--cover-placeholder-surface': coverPlaceholderSurface,
    '--cover-placeholder-sheen': coverPlaceholderSheen,
    '--cover-placeholder-pulse': coverPlaceholderPulse,
    '--background': colors.background,
    '--foreground': colors.textStrong,
    '--card': colors.surface,
    '--card-foreground': colors.text,
    '--popover': colors.surface,
    '--popover-foreground': colors.text,
    '--primary': colors.accent,
    '--primary-foreground': colors.accentContrast,
    '--secondary': colors.surfaceMuted,
    '--secondary-foreground': colors.textStrong,
    '--muted': colors.surfaceMuted,
    '--muted-foreground': colors.textMuted,
    '--accent': colors.accentSoft,
    '--accent-foreground': colors.textStrong,
    '--border': colors.border,
    '--input': colors.border,
    '--ring': colors.accent,
    '--radius': appearance.radii.md,
  }
}
