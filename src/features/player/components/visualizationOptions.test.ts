import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'

test('visualizationOptions resolves every referenced 可视化 key against visualizationPages by id or title', () => {
  const optionsSource = fs.readFileSync(
    path.resolve('src/features/player/components/visualizationOptions.ts'),
    'utf8',
  )
  const pagesSource = fs.readFileSync(
    path.resolve('src/features/player/components/visualizationPages.ts'),
    'utf8',
  )

  assert.ok(
    optionsSource.includes('item.id === key || item.title === name'),
    'visualizationOptions should resolve renamed rows via stable id as well as title',
  )
  assert.ok(
    optionsSource.includes('if (!row) return undefined'),
    'visualizationOptions should guard against missing rows instead of throwing on startup',
  )

  const referencedNames = [...optionsSource.matchAll(/value\('([^']+)'\)/g)].map(match => match[1])
  assert.ok(referencedNames.length >= 15, 'expected visualizationOptions to read visualization keys')
  for (const name of referencedNames) {
    const hasTitle = pagesSource.includes(`'${name}'`)
    const hasStableId = pagesSource.includes(`id: '可视化/${name}'`)
    assert.ok(
      hasTitle || hasStableId,
      `visualizationPages.ts is missing definition for 可视化/${name}`,
    )
  }
})
