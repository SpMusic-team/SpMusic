import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'

export const TOOL_VERSION = 'round2-v2'

export function burstTargets(lap, shift = false) {
  const targets = [7, 56, 14, 63, 21, 70, 28, 77, 35, 84, 42, 91, 49, 98]
  if (!shift) return targets
  if (!Number.isInteger(lap) || lap < 0 || lap >= 20) throw RangeError('Shifted lap must be in 0..19')
  return targets.map(base => base - lap / 3)
}

export function sha256Buffer(buf) {
  return createHash('sha256').update(buf).digest('hex')
}

export function sha256File(filePath) {
  return sha256Buffer(readFileSync(filePath))
}

export function collectFileHashes(rootDir, options = {}) {
  const { exclude = () => false, baseDir = rootDir } = options
  if (!existsSync(rootDir)) return []
  const out = []
  const walk = (dir) => {
    const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      const fullPath = join(dir, entry.name)
      const relPath = relative(baseDir, fullPath).replace(/\\/g, '/')
      if (exclude(relPath, entry)) continue
      if (entry.isDirectory()) {
        walk(fullPath)
      } else if (entry.isFile()) {
        out.push({ path: relPath, sha256: sha256File(fullPath) })
      }
    }
  }
  walk(rootDir)
  return out
}

export function hashFileList(fileHashes) {
  const h = createHash('sha256')
  const sorted = [...fileHashes].sort((a, b) => a.path.localeCompare(b.path))
  for (const item of sorted) {
    h.update(`${item.path}:${item.sha256}\n`)
  }
  return h.digest('hex')
}

export function hashDirectory(dirPath, exclude = () => false) {
  const files = collectFileHashes(dirPath, { exclude, baseDir: dirPath })
  return {
    files,
    treeSha256: hashFileList(files),
  }
}

export function computeRunIdentityKey({
  exeSha256,
  toolVersion = TOOL_VERSION,
  mode,
  cacheSeed,
  trajectory,
  preDragMs,
  postIdleMs,
  laps,
  warmup,
  repeatIndex = 1,
}) {
  const payload = {
    exeSha256: String(exeSha256 || '').toLowerCase(),
    toolVersion: String(toolVersion || TOOL_VERSION),
    mode: String(mode || ''),
    cacheSeed: String(cacheSeed || ''),
    trajectory: String(trajectory || ''),
    preDragMs: Number(preDragMs),
    postIdleMs: Number(postIdleMs),
    laps: Number(laps),
    warmup: Number(warmup),
    repeatIndex: Number(repeatIndex),
  }
  return sha256Buffer(JSON.stringify(payload))
}
