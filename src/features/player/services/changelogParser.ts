export type ChangelogSection = {
  heading: string
  items: string[]
}

export type ChangelogRelease = {
  version: string
  date: string
  sections: ChangelogSection[]
}

export function parseChangelog(markdown: string): ChangelogRelease[] {
  const releases: ChangelogRelease[] = []
  let currentRelease: ChangelogRelease | null = null
  let currentSection: ChangelogSection | null = null

  for (const rawLine of markdown.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line) continue

    const releaseMatch = line.match(/^## \[([^\]]+)\](?:\s*-\s*(.+))?$/)
    if (releaseMatch) {
      const version = releaseMatch[1].trim()
      if (version.toLowerCase() === 'unreleased') {
        currentRelease = null
        currentSection = null
        continue
      }
      currentRelease = {
        version,
        date: releaseMatch[2]?.trim() ?? '',
        sections: [],
      }
      releases.push(currentRelease)
      currentSection = null
      continue
    }

    if (!currentRelease) continue

    const sectionMatch = line.match(/^###\s+(.+)$/)
    if (sectionMatch) {
      currentSection = {
        heading: sectionMatch[1].trim(),
        items: [],
      }
      currentRelease.sections.push(currentSection)
      continue
    }

    const itemMatch = line.match(/^[-*]\s+(.+)$/)
    if (itemMatch) {
      if (!currentSection) {
        currentSection = { heading: '变更说明', items: [] }
        currentRelease.sections.push(currentSection)
      }
      currentSection.items.push(itemMatch[1].trim())
    }
  }

  return releases
}
