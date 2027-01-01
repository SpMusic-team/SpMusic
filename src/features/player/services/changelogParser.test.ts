import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { parseChangelog } from './changelogParser.ts'

test('parses real repository CHANGELOG.md releases and skips Unreleased', () => {
  const pkg = JSON.parse(fs.readFileSync(path.resolve('package.json'), 'utf8')) as { version: string }
  const raw = fs.readFileSync(path.resolve('CHANGELOG.md'), 'utf8')
  const releases = parseChangelog(raw)
  assert.ok(releases.length >= 1)
  assert.equal(releases[0].version, pkg.version)
  assert.match(releases[0].date, /^\d{4}-\d{2}-\d{2}$/)
  assert.ok(releases[0].sections.some(section => section.items.length > 0))
  const preview1 = releases.find(release => release.version === '0.1.0-preview.1')
  assert.ok(preview1)
  assert.equal(preview1.date, '2026-12-31')
  assert.ok(preview1.sections.some(section => section.heading.includes('重点亮点') && section.items.length > 0))
  assert.ok(releases.every(release => release.version.toLowerCase() !== 'unreleased'))
})

test('parses bullet items even when no subheading precedes them', () => {
  const releases = parseChangelog('## [0.1.0-preview.2] - 2027-01-02\n\n- 修复一项问题\n')
  assert.equal(releases.length, 1)
  assert.equal(releases[0].sections[0].heading, '变更说明')
  assert.deepEqual(releases[0].sections[0].items, ['修复一项问题'])
})
