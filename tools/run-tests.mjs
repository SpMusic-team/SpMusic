import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { readdirSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const root = fileURLToPath(new URL("../", import.meta.url))
const [mode, ...requested] = process.argv.slice(2)
const browserOnly = /(?:\.browser\.test\.|(?:playlistHeroDisplayLease|manualSongOrderStorage)\.test\.mjs$)/

if (mode !== "unit" && mode !== "browser") {
  console.error("请选择 unit 或 browser 测试组。")
  process.exit(1)
}

function discover(directory) {
  return readdirSync(path.join(root, directory), { withFileTypes: true }).flatMap((entry) => {
    const relative = path.join(directory, entry.name)
    if (entry.isDirectory()) return discover(relative)
    return entry.isFile() && /\.test\.(mjs|ts)$/.test(entry.name) ? [relative] : []
  })
}

if (mode === "browser") {
  const require = createRequire(import.meta.url)
  try {
    require.resolve(process.env.SPMUSIC_PLAYWRIGHT || "playwright")
  } catch {
    console.error("浏览器测试需要 Playwright。请设置 SPMUSIC_PLAYWRIGHT 指向项目内已安装的 Playwright 模块。")
    process.exit(1)
  }
}

const candidates = discover("src").sort()
const matching = candidates.filter((file) => browserOnly.test(file) === (mode === "browser"))
const files = requested.length ? requested.map((file) => path.normalize(file)) : matching
if (!files.length || files.some((file) => !matching.includes(file))) {
  console.error("请指定对应测试组内的 src 测试文件。")
  process.exit(1)
}

const result = spawnSync(process.execPath, [
  "--test",
  ...(requested.length ? [] : ["--test-reporter=dot"]),
  ...(mode === "browser" ? ["--test-concurrency=1"] : []),
  ...files,
], { cwd: root, stdio: "inherit" })
if (result.error) console.error(result.error)
process.exitCode = result.status ?? 1
