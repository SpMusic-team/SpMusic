import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const shellCss = readFileSync(new URL('./player/shell.css', import.meta.url), 'utf8')

function readRuleBlock(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = css.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`))
  assert.ok(match, `expected CSS rule for ${selector}`)
  return match[1]
}

test('track card deck keeps perspective without preserve-3d plane intersection clipping', () => {
  const deckBlock = readRuleBlock(shellCss, '.track-card-deck')
  const planeBlock = readRuleBlock(shellCss, '.track-card-plane')

  assert.match(deckBlock, /perspective:\s*var\(--player-track-card-perspective\);/)
  assert.doesNotMatch(deckBlock, /transform-style:\s*preserve-3d/)
  assert.doesNotMatch(planeBlock, /transform-style:\s*preserve-3d/)
})
