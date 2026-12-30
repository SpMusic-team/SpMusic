import { invoke, isTauri } from '@tauri-apps/api/core'

export type SystemFontCategory = 'sans' | 'serif' | 'mono' | 'other'

export type SystemFontEntry = {
  family: string
  displayName: string
  category: SystemFontCategory
  supportsCjk: boolean
}

export type CustomFontEntry = {
  id: string
  family: string
  fileName: string
  format: string
  sizeBytes: number
}

const fallbackWebFonts: SystemFontEntry[] = [
  { family: 'Noto Sans CJK SC', displayName: '思源黑体 (Noto Sans CJK SC)', category: 'sans', supportsCjk: true },
  { family: 'Noto Serif CJK SC', displayName: '思源宋体 (Noto Serif CJK SC)', category: 'serif', supportsCjk: true },
  { family: 'Microsoft YaHei UI', displayName: '微软雅黑 UI', category: 'sans', supportsCjk: true },
  { family: 'PingFang SC', displayName: '苹方-简', category: 'sans', supportsCjk: true },
  { family: 'Inter', displayName: 'Inter', category: 'sans', supportsCjk: false },
  { family: 'Georgia', displayName: 'Georgia', category: 'serif', supportsCjk: false },
  { family: 'Cascadia Code', displayName: 'Cascadia Code', category: 'mono', supportsCjk: false },
]

let cachedSystemFonts: SystemFontEntry[] | null = null
const loadedFaces = new Map<string, FontFace>()
const customFontListeners = new Set<() => void>()

export function subscribeCustomFonts(listener: () => void) {
  customFontListeners.add(listener)
  return () => {
    customFontListeners.delete(listener)
  }
}

function notifyCustomFontsChanged() {
  customFontListeners.forEach((listener) => listener())
}

export async function listSystemFonts(forceRefresh = false): Promise<SystemFontEntry[]> {
  if (!forceRefresh && cachedSystemFonts) return cachedSystemFonts
  if (!isTauri()) return fallbackWebFonts
  const fonts = await invoke<SystemFontEntry[]>('fonts_list_system')
  cachedSystemFonts = fonts
  return fonts
}

export async function listCustomFonts(): Promise<CustomFontEntry[]> {
  if (!isTauri()) return []
  return invoke<CustomFontEntry[]>('fonts_list_custom')
}

export async function importCustomFont(): Promise<CustomFontEntry | null> {
  if (!isTauri()) return null
  const imported = await invoke<CustomFontEntry | null>('fonts_import_custom')
  if (imported) {
    await loadSingleCustomFontFace(imported)
    notifyCustomFontsChanged()
  }
  return imported
}

export async function deleteCustomFont(id: string): Promise<boolean> {
  if (!isTauri()) return false
  const deleted = await invoke<boolean>('fonts_delete_custom', { id })
  if (deleted) {
    const face = loadedFaces.get(id)
    if (face) {
      document.fonts.delete(face)
      loadedFaces.delete(id)
    }
    notifyCustomFontsChanged()
  }
  return deleted
}

async function loadSingleCustomFontFace(entry: CustomFontEntry): Promise<void> {
  if (typeof FontFace === 'undefined' || !isTauri()) return
  if (loadedFaces.has(entry.id)) return
  try {
    const buffer = await invoke<ArrayBuffer>('fonts_read_custom_bytes', { id: entry.id })
    const face = new FontFace(entry.family, buffer)
    await face.load()
    document.fonts.add(face)
    loadedFaces.set(entry.id, face)
  } catch (error) {
    console.warn(`Failed to load custom font "${entry.family}"`, error)
  }
}

export async function syncCustomFontFaces(entries?: CustomFontEntry[]): Promise<CustomFontEntry[]> {
  const list = entries ?? (await listCustomFonts())
  const activeIds = new Set(list.map((entry) => entry.id))
  for (const [id, face] of loadedFaces.entries()) {
    if (!activeIds.has(id)) {
      document.fonts.delete(face)
      loadedFaces.delete(id)
    }
  }
  await Promise.all(list.map((entry) => loadSingleCustomFontFace(entry)))
  return list
}
