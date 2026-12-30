import assert from 'node:assert/strict'
import test from 'node:test'
import {
  dispatchSystemTrayAction,
  isSystemTrayAction,
  isWindowCloseBehavior,
  parseWindowCloseBehaviorSettings,
} from './systemTray.ts'

test('window close behavior validation accepts only supported values', () => {
  assert.equal(isWindowCloseBehavior('minimizeToTray'), true)
  assert.equal(isWindowCloseBehavior('exit'), true)
  assert.equal(isWindowCloseBehavior('hide'), false)
  assert.equal(isWindowCloseBehavior(null), false)
})

test('settings parser validates closeBehavior and trayAvailable', () => {
  assert.deepEqual(
    parseWindowCloseBehaviorSettings({ closeBehavior: 'minimizeToTray', trayAvailable: true }),
    { closeBehavior: 'minimizeToTray', trayAvailable: true },
  )
  assert.deepEqual(
    parseWindowCloseBehaviorSettings({ closeBehavior: 'exit', trayAvailable: false }),
    { closeBehavior: 'exit', trayAvailable: false },
  )
  assert.equal(parseWindowCloseBehaviorSettings({ closeBehavior: 'exit' }), null)
  assert.equal(parseWindowCloseBehaviorSettings({ closeBehavior: 'invalid', trayAvailable: true }), null)
  assert.equal(parseWindowCloseBehaviorSettings(null), null)
})

test('tray playback actions dispatch cleanly and avoid opening file picker when no track is loaded', () => {
  assert.equal(isSystemTrayAction('togglePlayback'), true)
  assert.equal(isSystemTrayAction('previous'), true)
  assert.equal(isSystemTrayAction('next'), true)
  assert.equal(isSystemTrayAction('quit'), false)
  assert.equal(isSystemTrayAction('restored'), true)

  const calls: string[] = []
  const emptyPlayer = {
    resumeFromTray: () => calls.push('resume'),
    track: null,
    previous: () => calls.push('previous'),
    next: () => calls.push('next'),
    togglePlayback: () => calls.push('togglePlayback'),
  }

  assert.equal(dispatchSystemTrayAction('restored', emptyPlayer), false)
  assert.equal(dispatchSystemTrayAction('togglePlayback', emptyPlayer), false)
  assert.equal(dispatchSystemTrayAction('previous', emptyPlayer), true)
  assert.equal(dispatchSystemTrayAction('next', emptyPlayer), true)
  assert.equal(dispatchSystemTrayAction('unknown', emptyPlayer), false)
  assert.deepEqual(calls, ['previous', 'next'])

  const activePlayer = { ...emptyPlayer, track: { id: 'track-1' } }
  assert.equal(dispatchSystemTrayAction('togglePlayback', activePlayer), true)
  assert.equal(dispatchSystemTrayAction('restored', activePlayer), true)
  assert.deepEqual(calls, ['previous', 'next', 'togglePlayback', 'resume'])
})
