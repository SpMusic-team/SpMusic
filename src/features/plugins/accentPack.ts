export type AccentPack = { api: 1; id: string; name: string; light: string; dark: string }
export type Palette = Pick<AccentPack, 'light' | 'dark'>
export type InstalledPack = AccentPack & { config?: Palette }
export type Registry = { packages: InstalledPack[]; active: string | null }

export const emptyRegistry: Registry = { packages: [], active: null }
export const fileLimit = 16 * 1024

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

export function color(value: unknown): value is string {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)
}

export function parsePack(value: unknown): AccentPack {
  if (!record(value) || value.api !== 1 || Object.keys(value).length !== 5 ||
    typeof value.id !== 'string' || !/^[a-z][a-z0-9.-]{0,63}$/.test(value.id) ||
    typeof value.name !== 'string' || !value.name.trim() || value.name.trim().length > 40 ||
    /\p{Cc}/u.test(value.name) || !color(value.light) || !color(value.dark)) {
    throw new Error('插件格式不受支持，请检查版本、标识、名称和两种颜色。')
  }
  return { api: 1, id: value.id, name: value.name.trim(), light: value.light, dark: value.dark }
}

export function install(registry: Registry, pack: AccentPack): Registry {
  if (registry.packages.some(item => item.id === pack.id)) throw new Error('该插件已安装，请先卸载旧版。')
  if (registry.packages.length >= 32) throw new Error('最多安装 32 个插件，请先卸载不用的插件。')
  return { ...registry, packages: [...registry.packages, pack] }
}

function parseInstalled(value: unknown): InstalledPack {
  if (!record(value)) throw new Error('无效的插件记录')
  const { config, ...source } = value
  const pack = parsePack(source)
  if (config === undefined) return pack
  if (!record(config) || !color(config.light) || !color(config.dark)) throw new Error('无效的配色')
  return { ...pack, config: { light: config.light, dark: config.dark } }
}

export function configure(registry: Registry, id: string, palette: Palette): Registry {
  const packages = registry.packages.map(pack => {
    if (pack.id !== id) return pack
    if (!color(palette.light) || !color(palette.dark)) throw new Error('请输入六位十六进制颜色。')
    const config = palette.light === pack.light && palette.dark === pack.dark ? undefined : palette
    return { ...pack, config }
  })
  return { ...registry, packages }
}

export function parseRegistry(source: string | null): Registry | null {
  if (source === null) return emptyRegistry
  try {
    const data: unknown = JSON.parse(source)
    if (!record(data) || !Array.isArray(data.packages) || data.packages.length > 32) return null
    const packages = data.packages.map(parseInstalled)
    const ids = new Set(packages.map(pack => pack.id))
    const active = data.active
    if (ids.size !== packages.length || (active !== null && (typeof active !== 'string' || !ids.has(active)))) return null
    return { packages, active }
  } catch {
    return null
  }
}
