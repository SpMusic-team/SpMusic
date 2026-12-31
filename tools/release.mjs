#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/

function normalizeVersion(raw) {
  const trimmed = String(raw ?? '').trim().replace(/^v/, '')
  const match = trimmed.match(SEMVER_RE)
  if (!match) {
    throw new Error(`非法版本号 "${raw}"：请使用 SemVer 格式，例如 0.1.0-preview.2`)
  }
  const major = Number(match[1])
  const minor = Number(match[2])
  const patch = Number(match[3])
  const prerelease = match[4] ?? null
  return {
    version: trimmed,
    tag: `v${trimmed}`,
    major,
    minor,
    patch,
    prerelease,
    isPrerelease: Boolean(prerelease) || major === 0,
  }
}

function readJson(relPath) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, relPath), 'utf8'))
}

function writeJson(relPath, data) {
  fs.writeFileSync(path.join(ROOT, relPath), JSON.stringify(data, null, 2) + '\n')
}

function readCargoVersion() {
  const content = fs.readFileSync(path.join(ROOT, 'src-tauri/Cargo.toml'), 'utf8')
  const match = content.match(/^version\s*=\s*"([^"]+)"/m)
  return match ? match[1] : null
}

function updateCargoVersion(version) {
  const filePath = path.join(ROOT, 'src-tauri/Cargo.toml')
  const content = fs.readFileSync(filePath, 'utf8')
  const updated = content.replace(/^version\s*=\s*"[^"]+"/m, `version = "${version}"`)
  if (updated === content && readCargoVersion() !== version) {
    throw new Error('未能更新 src-tauri/Cargo.toml 中的 version 字段')
  }
  fs.writeFileSync(filePath, updated)
}

function updatePackageLockVersion(version) {
  const lockPath = path.join(ROOT, 'package-lock.json')
  if (!fs.existsSync(lockPath)) return
  const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'))
  lock.version = version
  if (lock.packages && lock.packages['']) {
    lock.packages[''].version = version
  }
  fs.writeFileSync(lockPath, JSON.stringify(lock, null, 2) + '\n')
}

function getLatestVersionTag() {
  try {
    const out = execFileSync(
      'git',
      ['tag', '--list', 'v*', '--sort=-v:refname'],
      { cwd: ROOT, encoding: 'utf8' },
    ).trim()
    const tags = out
      .split('\n')
      .map(item => item.trim())
      .filter(item => /^v\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(item))
    return tags[0] ?? null
  } catch {
    return null
  }
}

function collectCommitsSince(previousTag) {
  const range = previousTag ? `${previousTag}..HEAD` : 'HEAD'
  try {
    const raw = execFileSync(
      'git',
      ['log', range, '--no-merges', '--pretty=format:%s'],
      { cwd: ROOT, encoding: 'utf8' },
    ).trim()
    if (!raw) return []
    return raw.split('\n').map(line => line.trim()).filter(Boolean)
  } catch {
    return []
  }
}

const SCOPE_LABELS = {
  linux: 'Linux',
  windows: 'Windows',
  win: 'Windows',
  macos: 'macOS',
  player: '播放器',
  lyrics: '歌词',
  audio: '音频',
  library: '媒体库',
  playlist: '播放列表',
  settings: '设置',
  backup: '备份',
  theme: '主题',
  ui: '界面',
  release: '更新',
  updater: '更新',
  tray: '托盘',
  shortcuts: '快捷键',
  'ai-control': 'AI 控制',
  ai: 'AI 控制',
}

function formatCommitBullet(subject) {
  const match = subject.match(/^([a-z]+)(?:\(([^)]+)\))?(!)?:\s*(.+)$/i)
  if (!match) return null
  const type = match[1].toLowerCase()
  const rawScope = match[2]?.trim().toLowerCase() ?? ''
  const desc = match[4].trim()
  if (!desc) return null
  if (['chore', 'docs', 'test', 'ci', 'style', 'build', 'refactor'].includes(type)) {
    return null
  }
  const scopeLabel = rawScope ? (SCOPE_LABELS[rawScope] ?? rawScope) : ''
  const bullet = scopeLabel ? `- \`[${scopeLabel}]\` ${desc}` : `- ${desc}`
  return { type, bullet }
}

function buildChangelogSection(version, dateStr, commitSubjects) {
  const groups = {
    feat: [],
    fix: [],
    perf: [],
    other: [],
  }
  const seen = new Set()
  for (const subject of commitSubjects) {
    const parsed = formatCommitBullet(subject)
    if (!parsed || seen.has(parsed.bullet)) continue
    seen.add(parsed.bullet)
    if (parsed.type === 'feat') groups.feat.push(parsed.bullet)
    else if (parsed.type === 'fix') groups.fix.push(parsed.bullet)
    else if (parsed.type === 'perf') groups.perf.push(parsed.bullet)
    else groups.other.push(parsed.bullet)
  }

  const lines = [
    `## [${version}] - ${dateStr}`,
    '',
    '### 重点亮点',
    '',
    '- （发布前请用 1~3 句用户视角的话总结本次最直观的变化）',
    '',
  ]

  if (groups.feat.length) {
    lines.push('### 新增功能', '', ...groups.feat, '')
  }
  if (groups.fix.length) {
    lines.push('### 问题修复', '', ...groups.fix, '')
  }
  if (groups.perf.length) {
    lines.push('### 体验与性能优化', '', ...groups.perf, '')
  }
  if (groups.other.length) {
    lines.push('### 其他改动', '', ...groups.other, '')
  }
  if (!groups.feat.length && !groups.fix.length && !groups.perf.length && !groups.other.length) {
    lines.push('### 变更说明', '', '- 常规体验优化与维护更新。', '')
  }
  return lines.join('\n').trimEnd()
}

export function extractChangelogSection(markdown, rawVersion) {
  const { version } = normalizeVersion(rawVersion)
  const escaped = version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const headingRe = new RegExp(`^## \\[${escaped}\\](?:\\s*-\\s*.*)?$`, 'm')
  const match = markdown.match(headingRe)
  if (!match || match.index === undefined) return null
  const afterHeading = markdown.slice(match.index + match[0].length)
  const nextHeadingMatch = afterHeading.match(/^## \[/m)
  const body = nextHeadingMatch && nextHeadingMatch.index !== undefined
    ? afterHeading.slice(0, nextHeadingMatch.index)
    : afterHeading
  return body.trim()
}

function insertChangelogSection(version, sectionMarkdown) {
  const changelogPath = path.join(ROOT, 'CHANGELOG.md')
  const existing = fs.existsSync(changelogPath)
    ? fs.readFileSync(changelogPath, 'utf8')
    : '# 更新日志（Changelog）\n\n## [Unreleased]\n'

  if (extractChangelogSection(existing, version) !== null) {
    return false
  }

  const unreleasedRe = /^## \[Unreleased\]\s*$/m
  const match = existing.match(unreleasedRe)
  let updated
  if (match && match.index !== undefined) {
    const insertAt = match.index + match[0].length
    const before = existing.slice(0, insertAt)
    const after = existing.slice(insertAt).replace(/^\n*/, '\n\n')
    updated = `${before}\n\n${sectionMarkdown}${after}`
  } else {
    updated = `${sectionMarkdown}\n\n${existing}`
  }
  fs.writeFileSync(changelogPath, updated)
  return true
}

function cmdPrepare(args) {
  const flags = new Set(args.filter(arg => arg.startsWith('--')))
  const positional = args.filter(arg => !arg.startsWith('--'))
  const rawVersion = positional[0]
  if (!rawVersion) {
    throw new Error('用法：npm run release:prepare -- <version> [--allow-stable] [--dry-run]')
  }
  const info = normalizeVersion(rawVersion)
  if (!info.isPrerelease && !flags.has('--allow-stable')) {
    throw new Error(
      `已拦截正式版本号 ${info.version}：在明确决定发布正式版前请使用 0.x.y-preview.N（如 0.1.0-preview.2）；若确认要发布正式版，请显式追加 --allow-stable`,
    )
  }

  const previousTag = getLatestVersionTag()
  const commits = collectCommitsSince(previousTag)
  const today = new Date().toISOString().slice(0, 10)
  const section = buildChangelogSection(info.version, today, commits)

  if (flags.has('--dry-run')) {
    console.log(`Dry run for ${info.tag} (since ${previousTag ?? 'initial commit'}):`)
    console.log('\n' + section)
    return
  }

  const pkg = readJson('package.json')
  pkg.version = info.version
  writeJson('package.json', pkg)
  updatePackageLockVersion(info.version)

  const tauriConf = readJson('src-tauri/tauri.conf.json')
  tauriConf.version = info.version
  writeJson('src-tauri/tauri.conf.json', tauriConf)

  updateCargoVersion(info.version)
  const inserted = insertChangelogSection(info.version, section)

  console.log(`[OK] 已将版本号同步为 ${info.version}`)
  console.log(`  - package.json / package-lock.json`)
  console.log(`  - src-tauri/tauri.conf.json`)
  console.log(`  - src-tauri/Cargo.toml`)
  if (inserted) {
    console.log(`[OK] 已基于 ${previousTag ?? '初始提交'}..HEAD（${commits.length} 条提交）生成 CHANGELOG.md 草稿`)
    console.log('下一步：请先打开 CHANGELOG.md 润色「重点亮点」，确认无误后再提交并打 Tag：')
  } else {
    console.log(`[INFO] CHANGELOG.md 中已存在 [${info.version}] 段落，已保留现有内容`)
  }
  console.log(`  git tag -a ${info.tag} -m "SPMusic ${info.tag}" && git push origin ${info.tag}`)
}

function cmdNotes(args) {
  const rawVersion = args[0]
  if (!rawVersion) {
    throw new Error('用法：npm run release:notes -- <version-or-tag>')
  }
  const changelog = fs.readFileSync(path.join(ROOT, 'CHANGELOG.md'), 'utf8')
  const section = extractChangelogSection(changelog, rawVersion)
  if (!section) {
    throw new Error(`在 CHANGELOG.md 中未找到版本 [${normalizeVersion(rawVersion).version}] 的更新说明`)
  }
  process.stdout.write(section + '\n')
}

function cmdVerify(args) {
  const rawVersion = args[0]
  if (!rawVersion) {
    throw new Error('用法：npm run release:verify -- <version-or-tag>')
  }
  const { version } = normalizeVersion(rawVersion)
  const pkgVersion = readJson('package.json').version
  const tauriVersion = readJson('src-tauri/tauri.conf.json').version
  const cargoVersion = readCargoVersion()
  const changelog = fs.readFileSync(path.join(ROOT, 'CHANGELOG.md'), 'utf8')
  const notes = extractChangelogSection(changelog, version)

  const errors = []
  if (pkgVersion !== version) errors.push(`package.json version (${pkgVersion}) != ${version}`)
  if (tauriVersion !== version) errors.push(`src-tauri/tauri.conf.json version (${tauriVersion}) != ${version}`)
  if (cargoVersion !== version) errors.push(`src-tauri/Cargo.toml version (${cargoVersion}) != ${version}`)
  if (!notes) errors.push(`CHANGELOG.md 缺少 ## [${version}] 更新日志段落`)

  if (errors.length) {
    throw new Error('发布校验未通过：\n- ' + errors.join('\n- '))
  }
  console.log(`[OK] 版本 ${version} 在 package.json / tauri.conf.json / Cargo.toml / CHANGELOG.md 全部一致`)
}

const isCli = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))
if (isCli) {
  const [command, ...rest] = process.argv.slice(2)
  try {
    if (command === 'prepare') cmdPrepare(rest)
    else if (command === 'notes') cmdNotes(rest)
    else if (command === 'verify') cmdVerify(rest)
    else {
      throw new Error('未知子命令，支持：prepare | notes | verify')
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  }
}
