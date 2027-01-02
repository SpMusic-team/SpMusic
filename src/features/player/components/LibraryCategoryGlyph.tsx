import { useAppearance, useSystemIcons } from '@/features/appearance/hooks/useAppearance'
import type { MediaLibraryCategoryId } from '../model/mediaLibraryCategories'
import { memo } from 'react'
import { CustomSvgGlyph, sanitizeCustomSvg, type SystemIconSlot } from '@/icons/svgSanitizer'

const libraryCategoryIconSlot: Record<MediaLibraryCategoryId, SystemIconSlot> = {
  songs: 'libSongs',
  folder: 'libFolder',
  folders: 'libFolders',
  album: 'libAlbum',
  artist: 'libArtist',
  'album-artist': 'libAlbumArtist',
  genre: 'libGenre',
  year: 'libYear',
  composer: 'libComposer',
  playlists: 'libPlaylists',
  streams: 'libStreams',
  queue: 'libQueue',
  bookmarks: 'libBookmarks',
  'most-played': 'libMostPlayed',
  'highest-rated': 'libHighestRated',
  'lowest-rated': 'libLowestRated',
  'recent-played': 'libRecentPlayed',
  'recent-added': 'libRecentAdded',
  'long-tracks': 'libLongTracks',
}

type CategoryGlyphSource = {
  id: MediaLibraryCategoryId
  icon: string
  overviewIcon: string
  glyphWidth: number
  glyphHeight: number
}

// The sidebar mounts during the first navigation. Inline the original vector
// paths so WebView2 need not initialize a separate SVG image for each mask.
const SidebarGlyph = memo(function SidebarGlyph({ source, size }: { source: string; size: number }) {
  const data = sanitizeCustomSvg(source)
  return <span className="playlist-library-category-glyph" data-icon-svg="true" style={{ width: size, height: size }}>
    {data && <CustomSvgGlyph data={data} width={size} height={size} />}
  </span>
})

export function LibraryCategoryGlyph({
  category,
  variant,
}: {
  category: CategoryGlyphSource
  variant: 'sidebar' | 'overview'
}) {
  const { appearance } = useAppearance()
  const systemIcons = useSystemIcons()
  const slot = libraryCategoryIconSlot[category.id]
  const hasCustom = Boolean(appearance.icons.customSlots[slot])
  const useVectorPack = hasCustom || (appearance.icons.provider !== 'default' && appearance.icons.provider !== 'windows')
  const className = variant === 'sidebar' ? 'playlist-library-category-glyph' : 'media-library-category-glyph'

  if (useVectorPack) {
    const Icon = systemIcons[slot]
    const size = variant === 'sidebar' ? 30 : Math.max(category.glyphWidth, 48)
    return (
      <span
        className={className}
        data-icon-svg="true"
        style={{ width: size, height: size }}
      >
        <Icon className="size-full" width={size} height={size} aria-hidden="true" />
      </span>
    )
  }

  if (variant === 'sidebar') return <SidebarGlyph source={category.icon} size={category.id === 'songs' ? 24 : 32} />
  const { overviewIcon: maskUrl, glyphWidth: width, glyphHeight: height } = category
  return (
    <span
      className={className}
      style={{
        width,
        height,
        maskImage: `url("${maskUrl}")`,
        WebkitMaskImage: `url("${maskUrl}")`,
      }}
    />
  )
}
