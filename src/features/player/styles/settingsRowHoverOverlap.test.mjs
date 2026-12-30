import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const files = {
  desktop: readFileSync(new URL('./player/settings-desktop.css', import.meta.url), 'utf8'),
  appearance: readFileSync(new URL('./player/settings-appearance.css', import.meta.url), 'utf8'),
  additional: readFileSync(new URL('./player/settings-additional.css', import.meta.url), 'utf8'),
  audio: readFileSync(new URL('./player/settings-audio.css', import.meta.url), 'utf8'),
  root: readFileSync(new URL('./player/player-settings.css', import.meta.url), 'utf8'),
  shell: readFileSync(new URL('./player/shell.css', import.meta.url), 'utf8'),
}

function readRuleBlock(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = css.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`))
  assert.ok(match, `expected CSS rule for ${selector}`)
  return match[1]
}

test('settings sibling actions, extras, and headings avoid negative vertical margins that overlap row hover boxes', () => {
  const desktopSelection = readRuleBlock(files.desktop, '.desktop-selection')
  const desktopLine = readRuleBlock(files.desktop, '.appearance-line:has(+ .desktop-selection)')
  assert.doesNotMatch(desktopSelection, /margin-top:\s*-/)
  assert.match(desktopLine, /padding-bottom:\s*\d+px/)

  const toggleExtra = readRuleBlock(files.appearance, '.appearance-toggle > .appearance-extra')
  const toggleLine = readRuleBlock(files.appearance, '.appearance-toggle:has(> .appearance-extra) > .appearance-line')
  assert.doesNotMatch(toggleExtra, /margin-top:\s*-/)
  assert.match(toggleLine, /padding-bottom:\s*\d+px/)

  const mediaDialogExtra = readRuleBlock(files.additional, '[data-media] .appearance-dialog > .appearance-extra')
  const mediaDialogLine = readRuleBlock(files.additional, '[data-media] .appearance-dialog:has(> .appearance-extra) > .appearance-line')
  assert.doesNotMatch(mediaDialogExtra, /margin-top:\s*-/)
  assert.match(mediaDialogLine, /padding-bottom:\s*\d+px/)

  const audioExtra = readRuleBlock(files.audio, '.settings-appearance[data-audio] :is(.appearance-dialog,.appearance-knob) .appearance-extra')
  const audioLine = readRuleBlock(files.audio, '.settings-appearance[data-audio] :is(.appearance-dialog,.appearance-knob):has(> .appearance-extra) > .appearance-line')
  assert.doesNotMatch(audioExtra, /margin-top:\s*-/)
  assert.match(audioLine, /padding-bottom:\s*\d+px/)

  const heading = readRuleBlock(files.root, '.settings-scroll h3')
  assert.doesNotMatch(heading, /margin-bottom:\s*-/)
})

test('player shell and settings panes use overflow clip so focus scrollIntoView never exposes ambient cover bleed', () => {
  const playerShell = readRuleBlock(files.shell, '.player-shell')
  const settingsPane = readRuleBlock(files.appearance, '.settings-pane')
  assert.match(playerShell, /overflow:\s*clip/)
  assert.match(settingsPane, /overflow:\s*clip/)
})
