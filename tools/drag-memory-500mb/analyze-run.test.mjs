import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { analyzeRunDir } from './analyze-run.mjs'
import { computeRunIdentityKey, TOOL_VERSION } from './tool-meta.mjs'

const tempRoots = []
after(() => {
  for (const r of tempRoots) rmSync(r, { recursive: true, force: true })
})

function makeFixture(overrides = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'drag500-fixture-'))
  tempRoots.push(dir)

  const t0Utc = Date.parse('2026-12-11T06:00:00.000Z')
  const mode = overrides.mode ?? 'normal'
  const trajectory = overrides.trajectory ?? 'R2-40'
  const exeSha256 = 'a'.repeat(64)
  const postIdleMs = overrides.postIdleMs ?? 60000

  const launch = {
    mode,
    cacheSeed: 'warm',
    exe: 'C:\\fake\\spmusic_bench.exe',
    exeSha256,
    toolVersion: overrides.toolVersion === undefined ? TOOL_VERSION : overrides.toolVersion,
    repeatIndex: 1,
    hasLowEndBrowserFlag: overrides.hasLowEndBrowserFlag ?? (mode === 'low'),
    runParams: { trajectory, probe: 'light', preDragMs: 15000, postIdleMs, laps: 10, warmup: 2, cacheSeed: 'warm' },
    display: { refreshRateHz: 320 },
  }
  launch.runIdentityKey = computeRunIdentityKey({
    exeSha256, toolVersion: launch.toolVersion || '', mode, cacheSeed: 'warm', trajectory,
    preDragMs: 15000, postIdleMs, laps: 10, warmup: 2, repeatIndex: 1,
  })
  if (overrides.launchPatch) Object.assign(launch, overrides.launchPatch)

  const firstPressMs = t0Utc + 15000
  const dragDurationMs = trajectory === 'R3' ? 28000 : 12800
  const lastReleaseMs = firstPressMs + dragDurationMs
  const coverageMs = overrides.coverageMs ?? 61000
  const endMs = lastReleaseMs + coverageMs

  const ticks = []
  const memRows = []
  const intervalMs = overrides.gapTickIndex !== undefined ? 50 : 50
  const roles = overrides.roles ?? [
    ['app', 15_000_000],
    ['browser', 32_000_000],
    ['renderer', mode === 'low' ? 120_000_000 : 310_000_000],
    ['gpu', 65_000_000],
  ]

  let tickIdx = 0
  let curUtc = t0Utc
  while (curUtc <= endMs) {
    const dt = tickIdx === overrides.gapTickIndex ? 135 : intervalMs
    if (tickIdx > 0) curUtc += dt
    if (curUtc > endMs + 200) break
    const groupPws = roles.reduce((s, [, v]) => s + v, 0)
    const groupPb = groupPws + 20_000_000
    ticks.push([tickIdx, curUtc - t0Utc, curUtc, dt, 3, roles.length, groupPws, groupPb].join(','))
    for (let r = 0; r < roles.length; r++) {
      const [roleName, basePws, basePb] = roles[r]
      const pwsVal = (overrides.zeroRoleTick === tickIdx && r === 0) || (overrides.extraHelperZeroTick === tickIdx && roleName === 'utility') ? 0 : basePws
      const pbVal = basePb ?? (basePws + 5000)
      memRows.push([curUtc - t0Utc, curUtc, 1000 + r, 'proc.exe', roleName, pwsVal, pwsVal + 1000, pbVal, dt, 3, tickIdx].join(','))
    }
    tickIdx += 1
  }

  let gestures = []
  let stations = []
  let r2Calibration = null
  const marks = {
    coldStartUtc: new Date(t0Utc).toISOString(),
    preDragStartUtc: new Date(t0Utc).toISOString(),
    preDragEndUtc: new Date(firstPressMs - 10).toISOString(),
    firstPressUtc: overrides.firstPressUtc === undefined ? new Date(firstPressMs).toISOString() : overrides.firstPressUtc,
    lastReleaseUtc: overrides.lastReleaseUtc === undefined ? new Date(lastReleaseMs).toISOString() : overrides.lastReleaseUtc,
    lastRelease: overrides.missingFinalReleaseMark ? null : { hostSendUtc: new Date(lastReleaseMs).toISOString(), hostAckUtc: new Date(lastReleaseMs + 1).toISOString() },
  }

  if (trajectory === 'R2-40' || trajectory === 'R2-20') {
    r2Calibration = {
      grabX: 2550, yCal25: 360, yCal75: 900, targetTop25: 10000, targetTop75: 30000,
      verifyErr25Rows: 0.12, verifyErr75Rows: 0.15, verified: true,
    }
    if (overrides.calVerified !== undefined) r2Calibration.verified = overrides.calVerified
    gestures.push({ label: 'calibrate-release', phase: 'calibrate', tPageStart: 15000, tPageEnd: 15400, releaseUtc: new Date(firstPressMs + 400).toISOString(), tRelease: 15400, errorRows: 0.1 })
    const legCount = overrides.r2LegCount ?? 20
    for (let i = 0; i < legCount; i++) {
      const isLast = i === legCount - 1
      gestures.push({
        label: `r2-lap-${Math.floor(i / 2) + 1}-${i % 2 === 0 ? 'down' : 'up'}`,
        phase: 'hold-move',
        legIndex: i,
        lap: Math.floor(i / 2) + 1,
        dir: i % 2 === 0 ? 'down' : 'up',
        isReversal: i > 0,
        tPageStart: 16000 + i * 640,
        tPageEnd: 16000 + (i + 1) * 640,
        tReverseStart: i > 0 ? 16000 + i * 640 : undefined,
        scrollTop: i % 2 === 0 ? 18780 : 6260,
        targetTop: i % 2 === 0 ? 18789.75 : 6263.25,
        turnaroundLatencyMs: overrides.badEndpointIndex === i ? 24 : 8,
        errorRows: overrides.badEndpointIndex === i ? 0.62 : 0.18,
        catchUpDelayMs: overrides.badEndpointIndex === i ? 48 : 0,
        releaseUtc: isLast && !overrides.missingFinalRelease ? new Date(lastReleaseMs).toISOString() : null,
        tRelease: isLast && !overrides.missingFinalRelease ? 16000 + legCount * 640 : null,
      })
    }
  } else if (trajectory === 'R3') {
    for (const pass of ['first-visit', 'revisit']) {
      for (let i = 0; i < 6; i++) {
        const gStart = 15500 + (pass === 'revisit' ? 14000 : 0) + i * 2200
        gestures.push({
          label: `${pass}-s${i}`,
          phase: pass,
          tPageStart: gStart,
          tPageEnd: gStart + 480,
          releaseUtc: new Date(t0Utc + gStart + 480).toISOString(),
          tRelease: gStart + 480,
          errorRows: 0.1,
        })
        stations.push({
          pass,
          stationIndex: i,
          fraction: 0.12 + i * 0.14,
          checkpoints: {
            0: { total: 112, loaded: 20, opaque: 15, coverTotal: 111, coverLoaded: 20, coverOpaque: 15 },
            500: { total: 112, loaded: 80, opaque: 72, coverTotal: 111, coverLoaded: 80, coverOpaque: 72 },
            650: { total: 112, loaded: 98, opaque: 90, coverTotal: 111, coverLoaded: 98, coverOpaque: 90 },
            1000: { total: 112, loaded: 111, opaque: 111, coverTotal: 111, coverLoaded: 111, coverOpaque: 111 },
            2000: { total: 112, loaded: 111, opaque: 111, coverTotal: 111, coverLoaded: 111, coverOpaque: 111 },
          },
        })
      }
    }
    marks.r3FirstVisitOverlapCount = overrides.r3Overlap ?? 0
  }

  const frameTimes = []
  for (let t = 14000; t <= 45000; t += 3.125) frameTimes.push(t)

  const drive = {
    trajectory,
    expectedMode: mode,
    probeMode: 'light',
    toolVersion: launch.toolVersion,
    repeatIndex: 1,
    runIdentityKey: launch.runIdentityKey,
    preDragMs: 15000,
    postIdleMs,
    laps: 10,
    warmup: 2,
    finishedAtUtc: new Date(endMs).toISOString(),
    webviewMemoryMode: overrides.webviewMemoryMode ?? { forcedByHost: false, lowMemory: mode === 'low', activeLowMemory: mode === 'low' },
    playbackBefore: { t0: { phase: 'playing', currentTrackId: 'track-1', positionMs: 1000 }, t1: { phase: 'playing', currentTrackId: 'track-1', positionMs: 1600 } },
    playbackAfter: { phase: 'playing', currentTrackId: 'track-1', positionMs: 65000 },
    marks,
    r2Calibration,
    gestures,
    stations,
    probeDump: { frameTimes },
  }
  if (overrides.drivePatch) Object.assign(drive, overrides.drivePatch)

  writeFileSync(join(dir, 'launch.json'), JSON.stringify(launch, null, 2))
  writeFileSync(join(dir, 'drive.json'), JSON.stringify(drive, null, 2))
  writeFileSync(join(dir, 'memory.ticks.csv'), ['tickIndex,monoMs,utcMs,intervalMs,tickCostMs,processCount,groupPrivateWorkingSetBytes,groupPrivateBytes', ...ticks].join('\n'))
  writeFileSync(join(dir, 'memory.csv'), ['monoMs,utcMs,pid,name,role,private_working_set,working_set,private_bytes,intervalMs,tickCostMs,tickIndex', ...memRows].join('\n'))
  return dir
}

test('validates clean R2-40 and R3 fixtures as overall valid', () => {
  const s1 = analyzeRunDir(makeFixture({ trajectory: 'R2-40', mode: 'normal' }), { writeSummary: false })
  assert.equal(s1.valid.overall, true, `unexpected invalidReasons: ${s1.valid.invalidReasons.join('; ')}`)
  assert.equal(s1.valid.coverage60sOk, true)

  const s2 = analyzeRunDir(makeFixture({ trajectory: 'R3', mode: 'low' }), { writeSummary: false })
  assert.equal(s2.valid.overall, true, `unexpected invalidReasons: ${s2.valid.invalidReasons.join('; ')}`)
})

test('rejects all invalid fixture cases cleanly without false defaults', () => {
  const badEndpoint = analyzeRunDir(makeFixture({ badEndpointIndex: 4 }), { writeSummary: false })
  assert.equal(badEndpoint.valid.overall, false)
  assert.equal(badEndpoint.valid.endpointsOk, false)
  assert.equal(badEndpoint.valid.productLagDetected, true)
  assert.equal(badEndpoint.valid.toolInputValid, true)

  const badCalibration = analyzeRunDir(makeFixture({ calVerified: false }), { writeSummary: false })
  assert.equal(badCalibration.valid.overall, false)
  assert.equal(badCalibration.valid.toolInputValid, false)

  const noFinalRel = analyzeRunDir(makeFixture({ missingFinalRelease: true }), { writeSummary: false })
  assert.equal(noFinalRel.valid.overall, false)
  assert.equal(noFinalRel.valid.timestampsOk, false)

  const samplerGap = analyzeRunDir(makeFixture({ gapTickIndex: 350 }), { writeSummary: false })
  assert.equal(samplerGap.valid.overall, false)
  assert.equal(samplerGap.valid.samplerOk, false)

  const modeMismatch = analyzeRunDir(makeFixture({ webviewMemoryMode: { forcedByHost: true, lowMemory: false, activeLowMemory: false } }), { writeSummary: false })
  assert.equal(modeMismatch.valid.overall, false)
  assert.equal(modeMismatch.valid.modeVerified, false)

  const shortCov = analyzeRunDir(makeFixture({ coverageMs: 18000 }), { writeSummary: false })
  assert.equal(shortCov.valid.overall, false)
  assert.equal(shortCov.valid.coverageOk, false)

  const zeroRow = analyzeRunDir(makeFixture({ zeroRoleTick: 320 }), { writeSummary: false })
  assert.equal(zeroRow.valid.overall, false)
  assert.equal(zeroRow.valid.samplerOk, false)
  assert.equal(zeroRow.valid.criticalZeroValueCount, 1)

  const helperZeroOk = analyzeRunDir(makeFixture({
    roles: [['app', 15e6], ['browser', 32e6], ['renderer', 310e6], ['gpu', 65e6], ['utility', 12e6, 14e6]],
    zeroRoleTick: undefined,
    extraHelperZeroTick: 320,
  }), { writeSummary: false })
  assert.equal(helperZeroOk.valid.overall, true)
  assert.equal(helperZeroOk.valid.samplerOk, true)
  assert.equal(helperZeroOk.valid.helperZeroValueCount, 1)

  const missingGpu = analyzeRunDir(makeFixture({ roles: [['app', 15e6], ['browser', 32e6], ['renderer', 300e6]] }), { writeSummary: false })
  assert.equal(missingGpu.valid.overall, false)
  assert.equal(missingGpu.valid.criticalRolesOk, false)

  const r3Overlap = analyzeRunDir(makeFixture({ trajectory: 'R3', r3Overlap: 4 }), { writeSummary: false })
  assert.equal(r3Overlap.valid.overall, false)
  assert.equal(r3Overlap.valid.endpointsOk, false)

  const missingTs = analyzeRunDir(makeFixture({ firstPressUtc: '', lastReleaseUtc: null }), { writeSummary: false })
  assert.equal(missingTs.valid.overall, false)
  assert.equal(missingTs.valid.timestampsOk, false)

  const missingToolVer = analyzeRunDir(makeFixture({ toolVersion: null }), { writeSummary: false })
  assert.equal(missingToolVer.valid.overall, false)
  assert.equal(missingToolVer.valid.identityOk, false)
})

test('detects historical round1 R2-40 defects read-only without touching round1 files', () => {
  const c9R2 = 'D:\\SpMusic\\.local-handoff\\opt-0018-demand\\drag-500mb\\cand-c9-pool-and-trim\\normal\\R2-40\\run-1'
  if (existsSync(c9R2)) {
    const s = analyzeRunDir(c9R2, { writeSummary: false, requiredPostIdleMs: 60000 })
    assert.equal(s.valid.overall, false)
    assert.equal(s.valid.endpointsOk, false)
    assert.equal(s.valid.timestampsOk, false)
    assert.equal(s.valid.coverage60sOk, false)
    assert.equal(s.valid.identityOk, false)
  }
})

test('moving cover diagnostics count missing positions and distinguish unmeasured runs', () => {
  const movingCovers = [
    { expected: 100, opaque: 0, missing: 10 },
    { expected: 80, opaque: 45, missing: 0 },
  ]
  const summary = analyzeRunDir(makeFixture({ drivePatch: { movingCovers } }), { writeSummary: false })
  assert.deepEqual(summary.movingCovers, {
    samples: 2, expected: 180, opaque: 45, missing: 10, emptySamples: 1, opaquePct: 25,
  })
  assert.equal(analyzeRunDir(makeFixture(), { writeSummary: false }).movingCovers, null)
})

test('previews improve motion coverage without being counted as full covers', () => {
  const movingCovers = [
    { expected: 14, opaque: 0, preview: 12, missing: 2 },
    { expected: 14, opaque: 2, preview: 10, missing: 0 },
    { expected: 14, opaque: 0, preview: 0, missing: 0 },
  ]
  const { movingCovers: results } = analyzeRunDir(makeFixture({ drivePatch: { movingCovers } }), { writeSummary: false })
  assert.equal(results.opaquePct, 4.76)
  assert.equal(results.includingPreviewPct, 57.14)
  assert.equal(results.preview, 22)
  assert.equal(results.blankSamples, 1)
  assert.equal(results.emptySamples, 2)
  assert.equal(results.missing, 2)
})

test('R6 requires every landing to finish and distinguishes browsing from playback', () => {
  const gestures = Array.from({ length: 14 }, (_, i) => ({
    phase: 'burst', lap: 0, errorRows: 0.1, tPageStart: 15000 + i * 800, tPageEnd: 15144 + i * 800, releaseUtc: new Date(15144 + i * 800).toISOString(), tRelease: 15144 + i * 800,
    covers: { total: 100, shown: 99, empty: 1, missing: 0, ready: true },
  }))
  const check = (trajectory, patch = {}) => analyzeRunDir(makeFixture({
    trajectory, drivePatch: { gestures, laps: 1, ...patch },
  }), { writeSummary: false }).valid
  assert.deepEqual(check('R6').invalidReasons, [])
  assert.equal(check('R6-browse').playbackOk, false)
  const idle = { phase: 'idle' }
  assert.equal(check('R6-browse', { playbackBefore: { t0: idle }, playbackAfter: idle }).overall, true)
  assert.equal(check('R6', { gestures: gestures.slice(1) }).overall, false)
  gestures[2].covers.shown--
  assert.equal(check('R6').overall, false)
  assert.equal(check('R5').overall, true)
})
