import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { defaultAppearance } from './defaultAppearance.ts'

function luminance(hex: string): number {
  const clean = hex.replace('#', '')
  const r = Number.parseInt(clean.slice(0, 2), 16) / 255
  const g = Number.parseInt(clean.slice(2, 4), 16) / 255
  const b = Number.parseInt(clean.slice(4, 6), 16) / 255
  const toLinear = (channel: number) => channel <= 0.03928
    ? channel / 12.92
    : ((channel + 0.055) / 1.055) ** 2.4
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b)
}

function contrastRatio(first: string, second: string): number {
  const a = luminance(first)
  const b = luminance(second)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

function extractBuiltinDarkSchemes() {
  const source = readFileSync(new URL('./builtinAppearances.ts', import.meta.url), 'utf8')
  const blocks = [...source.matchAll(/id:\s*'([^']+)'[\s\S]*?dark:\s*\{([\s\S]*?)\n\s*\},/g)]
  assert.ok(blocks.length >= 2, 'expected midnight-blue and blossom-mist dark schemes')
  return blocks.map(([, id, body]) => {
    const overrides: Record<string, string> = {}
    for (const [, key, value] of body.matchAll(/(\w+):\s*'(#[0-9a-fA-F]{6})'/g)) {
      overrides[key] = value
    }
    return {
      id,
      dark: { ...defaultAppearance.colorSchemes.dark, ...overrides },
    }
  })
}

test('built-in dark schemes use tonal dark elevation and pass WCAG AA contrast on surfaces', () => {
  const themes = [
    { id: defaultAppearance.id, dark: defaultAppearance.colorSchemes.dark },
    ...extractBuiltinDarkSchemes(),
  ]

  for (const { id, dark } of themes) {
    assert.ok(luminance(dark.background) < 0.05, `${id}: dark background should be deep`)
    assert.ok(luminance(dark.playerDock) > luminance(dark.background), `${id}: dock should elevate above background`)
    assert.ok(luminance(dark.surface) > luminance(dark.playerDock), `${id}: surface should elevate above dock`)
    assert.ok(luminance(dark.playerSurfaceVariant) < 0.08, `${id}: hover surfaceVariant must stay dark`)
    assert.ok(luminance(dark.playerSecondaryContainer) < 0.08, `${id}: secondaryContainer must stay dark`)
    assert.ok(luminance(dark.playerProgressUnplayed) < 0.1, `${id}: unplayed progress track/divider must stay subtle`)

    assert.ok(contrastRatio(dark.playerInk, dark.playerDock) >= 10, `${id}: ink on dock`)
    assert.ok(contrastRatio(dark.playerInk, dark.playerSurfaceVariant) >= 7, `${id}: ink on hover surface`)
    assert.ok(contrastRatio(dark.playerBlueInk, dark.playerSecondaryContainer) >= 7, `${id}: blue ink on secondary container`)
    assert.ok(contrastRatio(dark.playerBlue, dark.playerDock) >= 4.5, `${id}: accent blue on dock`)
    assert.ok(contrastRatio(dark.text, dark.surface) >= 7, `${id}: body text on surface`)
  }
})
