// Builds isolated Windows Release benchmark binaries from the CURRENT working tree
// (including uncommitted workspace changes), applying ONLY storage isolation
// (THUMB_UI_ROOT in app_paths.rs) plus optional variant instrumentation for
// diag / p1 / p2 runs.
//
// Usage:
//   node tools/drag-memory-500mb/build-isolated-bench.mjs --variant baseline|diag|p1|p2
import { execFileSync, spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { TOOL_VERSION, collectFileHashes, hashFileList, sha256Buffer, sha256File } from './tool-meta.mjs'

const REPO_ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)))
const HANDOFF_ROOT = join(REPO_ROOT, '.local-handoff', 'opt-0018-demand', 'drag-500mb')

const args = process.argv.slice(2)
const arg = (name, fallback) => {
  const index = args.indexOf('--' + name)
  return index >= 0 && args[index + 1] !== undefined ? args[index + 1] : fallback
}
const variant = arg('variant', 'baseline')
const freezeDir = arg('freeze-dir', null)
if (!['baseline', 'base-a', 'diag', 'p1', 'p2', 'p2-trace', 'p2-trace-a'].includes(variant)) {
  throw new Error(`Invalid --variant ${variant}; expected baseline|base-a|diag|p1|p2|p2-trace|p2-trace-a`)
}

const binNameMap = {
  baseline: 'spmusic_bench',
  'base-a': 'spmusic_base_a',
  diag: 'spmusic_diag',
  p1: 'spmusic_p1',
  p2: 'spmusic_p2',
  'p2-trace': 'spmusic_p2_trace',
  'p2-trace-a': 'spmusic_p2_trace_a',
}
const binName = binNameMap[variant]

const benchSrc = join(HANDOFF_ROOT, 'bench-src', variant)
const sharedTarget = join(HANDOFF_ROOT, 'bench-target')
const binOutDir = join(HANDOFF_ROOT, 'bench-bin')
mkdirSync(sharedTarget, { recursive: true })
mkdirSync(binOutDir, { recursive: true })

function run(cmd, cmdArgs, cwd = REPO_ROOT, extraEnv = {}) {
  const res = spawnSync(cmd, cmdArgs, {
    cwd,
    env: { ...process.env, ...extraEnv },
    encoding: 'utf8',
    shell: process.platform === 'win32',
    maxBuffer: 64 * 1024 * 1024,
  })
  if (res.status !== 0) {
    throw new Error(`Command failed (${cmd} ${cmdArgs.join(' ')}):\n${res.stdout}\n${res.stderr}`)
  }
  return res.stdout.trim()
}

const sha = data => sha256Buffer(data)

// Recreate source staging directory cleanly
if (existsSync(benchSrc)) rmSync(benchSrc, { recursive: true, force: true })
mkdirSync(benchSrc, { recursive: true })

if (variant === 'baseline') {
  // Reuse current workspace dist/ if present, otherwise build it first
  if (!existsSync(join(REPO_ROOT, 'dist', 'index.html'))) {
    console.log('[build] building workspace frontend dist/ ...')
    run('npm', ['run', 'build'])
  }
  cpSync(join(REPO_ROOT, 'dist'), join(benchSrc, 'dist'), { recursive: true })
} else {
  // Build variant-specific frontend in benchSrc without touching D:\SpMusic\src
  console.log(`[build] staging frontend for variant=${variant} ...`)
  for (const item of ['package.json', 'tsconfig.json', 'tsconfig.app.json', 'tsconfig.node.json', 'vite.config.ts', 'index.html', 'demo-player.html', 'docs-metadata.json']) {
    if (existsSync(join(REPO_ROOT, item))) cpSync(join(REPO_ROOT, item), join(benchSrc, item))
  }
  cpSync(join(REPO_ROOT, 'public'), join(benchSrc, 'public'), { recursive: true })
  cpSync(join(REPO_ROOT, 'src'), join(benchSrc, 'src'), { recursive: true })
  // Junction node_modules so Vite/tsc resolves dependencies cleanly without copying
  run('cmd', ['/c', 'mklink', '/J', join(benchSrc, 'node_modules'), join(REPO_ROOT, 'node_modules')])

  if (variant === 'base-a') {
    patchBaseAFrontend(benchSrc)
  } else if (variant === 'p2-trace-a') {
    patchBaseAFrontend(benchSrc)
    patchP2TraceFrontend(benchSrc)
  } else if (variant === 'diag') {
    patchDiagFrontend(benchSrc)
  } else if (variant === 'p1') {
    patchPlaceholderFrontend(benchSrc, 'p1')
  } else if (variant === 'p2') {
    patchPlaceholderFrontend(benchSrc, 'p2')
  } else if (variant === 'p2-trace') {
    patchP2TraceFrontend(benchSrc)
  }
  run('npm', ['run', 'build'], benchSrc)
}

// Copy src-tauri (excluding target) into benchSrc/src-tauri
cpSync(join(REPO_ROOT, 'src-tauri'), join(benchSrc, 'src-tauri'), {
  recursive: true,
  filter: (src) => !src.includes(`${join(REPO_ROOT, 'src-tauri', 'target')}`),
})

// Patch Cargo.toml with dedicated [[bin]] name
const cargoTomlPath = join(benchSrc, 'src-tauri', 'Cargo.toml')
writeFileSync(
  cargoTomlPath,
  readFileSync(cargoTomlPath, 'utf8') + `\n[[bin]]\nname = "${binName}"\npath = "src/main.rs"\n`,
)

// Patch app_paths.rs so THUMB_UI_ROOT isolates config/data/cache cleanly while preserving default fallback
const appPathsFile = join(benchSrc, 'src-tauri', 'src', 'app_paths.rs')
const origAppPaths = readFileSync(appPathsFile, 'utf8')
const anchor = '        let project_dirs ='
const anchorIdx = origAppPaths.indexOf(anchor)
if (anchorIdx < 0) throw new Error('Could not find AppPaths::resolve anchor')
const isolatedInjection = `        if let Some(isolated_root) = std::env::var_os("THUMB_UI_ROOT") {
            let root = PathBuf::from(isolated_root);
            return Ok(Self {
                config_dir: root.join("config"),
                data_dir: root.join("data"),
                cache_dir: root.join("cache"),
            });
        }
`
const patchedAppPaths = origAppPaths.slice(0, anchorIdx) + isolatedInjection + origAppPaths.slice(anchorIdx)
writeFileSync(appPathsFile, patchedAppPaths)

console.log(`[build] compiling Release binary ${binName}.exe ...`)
run(
  'cargo',
  ['build', '--release', '--features', 'tauri/custom-protocol', '--manifest-path', join(benchSrc, 'src-tauri', 'Cargo.toml'), '--bin', binName],
  benchSrc,
  { CARGO_TARGET_DIR: sharedTarget },
)

const builtExe = join(sharedTarget, 'release', `${binName}.exe`)
if (!existsSync(builtExe)) throw new Error(`Missing built binary: ${builtExe}`)
const finalExe = join(binOutDir, `${binName}.exe`)
cpSync(builtExe, finalExe)

const gitHead = run('git', ['rev-parse', 'HEAD'])
const gitDiff = run('git', ['diff'])
const gitUntracked = run('git', ['status', '--short'])
const rustcVersion = run('rustc', ['--version'])
const actualSrcDir = existsSync(join(benchSrc, 'src')) ? join(benchSrc, 'src') : join(REPO_ROOT, 'src')
const sourceFiles = [
  ...collectFileHashes(actualSrcDir).map(f => ({ ...f, path: `src/${f.path}` })),
  ...collectFileHashes(join(REPO_ROOT, 'src-tauri', 'src')).map(f => ({ ...f, path: `src-tauri/src/${f.path}` })),
  ...(existsSync(join(REPO_ROOT, 'src-tauri', 'Cargo.toml'))
    ? [{ path: 'src-tauri/Cargo.toml', sha256: sha256File(join(REPO_ROOT, 'src-tauri', 'Cargo.toml')) }]
    : []),
].sort((a, b) => a.path.localeCompare(b.path))
const toolFiles = collectFileHashes(join(REPO_ROOT, 'tools', 'drag-memory-500mb')).map(f => ({ ...f, path: `tools/drag-memory-500mb/${f.path}` }))
const distFiles = collectFileHashes(join(benchSrc, 'dist'))

const manifest = {
  variant,
  binName,
  toolVersion: TOOL_VERSION,
  nodeVersion: process.version,
  rustcVersion,
  exePath: finalExe,
  exeSha256: sha(readFileSync(finalExe)),
  exeBytes: readFileSync(finalExe).length,
  builtAtUtc: new Date().toISOString(),
  gitHead,
  workspaceDiffSha256: sha(gitDiff),
  gitStatusShort: gitUntracked.split(/\r?\n/).filter(Boolean),
  appPathsIsolationPatchSha256: sha(patchedAppPaths),
  distIndexSha256: sha(readFileSync(join(benchSrc, 'dist', 'index.html'))),
  distSha256: hashFileList(distFiles),
  toolsSha256: hashFileList(toolFiles),
  sourceTreeSha256: hashFileList(sourceFiles),
  sourceFileCount: sourceFiles.length,
  sourceFiles,
}
writeFileSync(join(binOutDir, `${binName}.manifest.json`), JSON.stringify(manifest, null, 2))
if (freezeDir) {
  const absFreezeDir = resolve(freezeDir)
  mkdirSync(absFreezeDir, { recursive: true })
  const frozenExe = join(absFreezeDir, `${binName}.exe`)
  const frozenManifest = join(absFreezeDir, `${binName}.manifest.json`)
  cpSync(finalExe, frozenExe)
  const freezePayload = { ...manifest, exePath: frozenExe }
  writeFileSync(frozenManifest, JSON.stringify(freezePayload, null, 2))
}
console.log(JSON.stringify({ ...manifest, sourceFiles: `[${sourceFiles.length} files]` }, null, 2))

function patchBaseAFrontend(root) {
  const headFiles = [
    'src/features/player/components/PlayerSurface.tsx',
    'src/features/player/components/PlaylistCoverImage.tsx',
    'src/features/player/components/PlaylistPanel.tsx',
    'src/features/player/hooks/libraryArtworkRecovery.test.mjs',
    'src/features/player/hooks/playerArtworkRecovery.test.mjs',
    'src/features/player/hooks/useAudioPlayer.ts',
    'src/features/player/hooks/useLibraryArtwork.ts',
    'src/features/player/hooks/usePlaylistTileRenderWindow.ts',
    'src/features/player/model/playerUiViewModel.ts',
    'src/features/player/model/playlistArtworkStore.ts',
    'src/features/player/styles/player/playlist-panel.css',
    'src/features/player/styles/player/shell.css',
  ]
  for (const rel of headFiles) {
    const buf = execFileSync('git', ['show', `HEAD:${rel}`], { cwd: REPO_ROOT, maxBuffer: 16 * 1024 * 1024 })
    writeFileSync(join(root, rel), buf)
  }
}

function patchP2TraceFrontend(root) {
  const pushTrace = (objExpr) => `;((window as unknown as { __P2_COVER_TRACE__?: unknown[] }).__P2_COVER_TRACE__ ??= []).push(${objExpr});`
  const panelPath = join(root, 'src', 'features', 'player', 'components', 'PlaylistPanel.tsx')
  let panel = readFileSync(panelPath, 'utf8')
  const panelAnchor = 'onVisibleTrackIdsChange(orderedIds, true, true, {'
  if (!panel.includes(panelAnchor)) throw new Error('p2-trace anchor not found in PlaylistPanel.tsx')
  const hasScrollingFastVar = panel.includes('scrollingFast,')
  panel = panel.replace(
    panelAnchor,
    `${pushTrace(`{ k: 'publish', t: performance.now(), scrollingFast: ${hasScrollingFastVar ? 'scrollingFast' : 'false'}, direction: ${panel.includes('direction') ? 'direction' : '0'}, visIds: visibleTrackIds, preCount: prefetchTrackIds.length }`)}\n      ${panelAnchor}`,
  )
  writeFileSync(panelPath, panel)

  const libPath = join(root, 'src', 'features', 'player', 'hooks', 'useLibraryArtwork.ts')
  let lib = readFileSync(libPath, 'utf8')
  const libRefreshAnchor = 'if (trimCache()) publish()'
  const libStartAnchor = 'runtime.active += 1'
  const libPathRetAnchor = 'visiblePathsReturned += 1'
  const libPubAnchor = 'if (forcePixels) runtime.recovery.published(key)'
  for (const [label, anc] of [['libRefreshAnchor', libRefreshAnchor], ['libStartAnchor', libStartAnchor], ['libPathRetAnchor', libPathRetAnchor], ['libPubAnchor', libPubAnchor]]) {
    if (!lib.includes(anc)) throw new Error(`p2-trace ${label} not found in useLibraryArtwork.ts`)
  }
  lib = lib
    .replace(libRefreshAnchor, `${pushTrace(`{ k: 'demand', owner: 'library', t: performance.now(), scrollingFast: Boolean((runtime as { scrollingFast?: boolean }).scrollingFast), requiredIds: [...required.keys()].map((p) => runtime.descriptors.get(p)?.id).filter((x): x is string => Boolean(x)), desiredSize: runtime.desired.size, cacheSize: runtime.cache.size, active: runtime.active }`)}\n      ${libRefreshAnchor}`)
    .replace(libStartAnchor, `${libStartAnchor}\n        ${pushTrace(`{ k: 'dispatch', owner: 'library', id: descriptor.id, key, t: performance.now(), priority: priorityFor(key), active: runtime.active }`)}`)
    .replace(libPathRetAnchor, `${libPathRetAnchor}\n                  ${pushTrace(`{ k: 'pathRet', owner: 'library', id: descriptor.id, key, t: performance.now(), priority }`)}`)
    .replace(libPubAnchor, `${libPubAnchor}\n            ${pushTrace(`{ k: 'notified', owner: 'library', id: descriptor.id, key, t: performance.now(), hasThumb: Boolean(thumbnail) }`)}`)
  writeFileSync(libPath, lib)

  const audioPath = join(root, 'src', 'features', 'player', 'hooks', 'useAudioPlayer.ts')
  let audio = readFileSync(audioPath, 'utf8')
  const startAnchor = 'playlistVisualHydrationActiveRef.current += 1'
  const pathRetAnchor = 'playlistVisiblePathsReturnedRef.current += 1'
  const pubAnchor = audio.includes('publishPlaylistVisuals(nextVisuals, [job.trackId])')
    ? 'publishPlaylistVisuals(nextVisuals, [job.trackId])'
    : '            publishPlaylistVisuals(nextVisuals)'
  const queueAnchor = 'playlistVisualHydrationQueueRef.current = jobs'
  for (const [label, anc] of [['startAnchor', startAnchor], ['pubAnchor', pubAnchor], ['queueAnchor', queueAnchor]]) {
    if (!audio.includes(anc)) throw new Error(`p2-trace ${label} not found in useAudioPlayer.ts`)
  }
  const audioFastExpr = audio.includes('playlistScrollingFastRef') ? 'playlistScrollingFastRef.current' : 'false'
  audio = audio
    .replace(startAnchor, `${startAnchor}\n        ${pushTrace(`{ k: 'dispatch', owner: 'player', id: job.trackId, t: performance.now(), optional: job.optional, active: playlistVisualHydrationActiveRef.current }`)}`)
    .replace(pubAnchor, `${pubAnchor}\n            ${pushTrace(`{ k: 'notified', owner: 'player', id: job.trackId, t: performance.now(), hasThumb: Boolean(coverThumbnail) }`)}`)
    .replace(queueAnchor, `${queueAnchor}\n      ${pushTrace(`{ k: 'demand', owner: 'player', t: performance.now(), scrollingFast: ${audioFastExpr}, requiredIds: jobs.filter((j) => !j.optional).map((j) => j.trackId), optionalCount: jobs.filter((j) => j.optional).length, active: playlistVisualHydrationActiveRef.current }`)}`)
  if (audio.includes(pathRetAnchor)) {
    audio = audio.replace(pathRetAnchor, `${pathRetAnchor}\n                  ${pushTrace(`{ k: 'pathRet', owner: 'player', id: job.trackId, t: performance.now(), priority }`)}`)
  }
  writeFileSync(audioPath, audio)

  const imgPath = join(root, 'src', 'features', 'player', 'components', 'PlaylistCoverImage.tsx')
  let img = readFileSync(imgPath, 'utf8')
  const accAnchor = 'presentedInThisElement.current = true'
  if (!img.includes(accAnchor)) throw new Error('p2-trace accAnchor not found in PlaylistCoverImage.tsx')
  img = img.replace(
    accAnchor,
    `${accAnchor}\n    ${pushTrace(`{ k: 'imgAccept', id: element.closest('[data-playlist-track-id]')?.getAttribute('data-playlist-track-id') || null, t: performance.now() }`)}`,
  )
  writeFileSync(imgPath, img)
}

function patchDiagFrontend(root) {
  // Expose read-only ledger snapshot & counters in useLibraryArtwork.ts for diagnostic runs only
  const hookPath = join(root, 'src', 'features', 'player', 'hooks', 'useLibraryArtwork.ts')
  let hook = readFileSync(hookPath, 'utf8')
  const notifyAnchor = `    const notifyRows = () => {\n      pendingVisible = 0\n      notificationFrame = undefined\n      if (runtime.mounted) artworkStore.notifyAll()\n    }`
  const notifyAnchorCrLf = notifyAnchor.replace(/\n/g, '\r\n')
  const useCrLf = hook.includes('\r\n')
  const targetNotify = useCrLf ? notifyAnchorCrLf : notifyAnchor
  if (!hook.includes(targetNotify)) throw new Error('diag anchor notifyRows not found in useLibraryArtwork.ts')
  const nl = useCrLf ? '\r\n' : '\n'
  hook = hook.replace(
    targetNotify,
    [
      `    const diagStats = { notifyAllCalls: 0, notifyAllAtScrollStart: 0, notifyAllWhileScrolling: 0, publishCalls: 0, batchedDefers: 0, predecodeStarted: 0, cacheSets: 0, cacheDeletes: 0 }`,
      `    const notifyRows = () => {`,
      `      pendingVisible = 0`,
      `      notificationFrame = undefined`,
      `      if (runtime.mounted) {`,
      `        diagStats.notifyAllCalls += 1`,
      `        if (runtime.detailAtScrollStart) diagStats.notifyAllAtScrollStart += 1`,
      `        else diagStats.notifyAllWhileScrolling += 1`,
      `        ;(window as unknown as { __SPMUSIC_DIAG_EVENTS__?: unknown[] }).__SPMUSIC_DIAG_EVENTS__?.push({ k: 'notifyAll', t: performance.now(), atStart: runtime.detailAtScrollStart, cacheSize: runtime.cache.size, desiredSize: runtime.desired.size })`,
      `        artworkStore.notifyAll()`,
      `      }`,
      `    }`,
    ].join(nl),
  )

  const publishLine = `      if (batchVisible && !evicted && ++pendingVisible < MAX_VISIBLE_BATCH) {`
  if (!hook.includes(publishLine)) throw new Error('diag anchor publishLine not found')
  hook = hook.replace(
    publishLine,
    `      diagStats.publishCalls += 1${nl}      if (batchVisible && !evicted && ++pendingVisible < MAX_VISIBLE_BATCH) {${nl}        diagStats.batchedDefers += 1`,
  )

  const mountAnchor = `    runtimeRef.current = runtime`
  if (!hook.includes(mountAnchor)) throw new Error('diag anchor runtimeRef not found')
  hook = hook.replace(
    mountAnchor,
    [
      `    runtimeRef.current = runtime`,
      `    ;(window as unknown as Record<string, unknown>).__SPMUSIC_ARTWORK_LEDGER__ = () => {`,
      `      let pendingOlderCount = 0`,
      `      for (const p of runtime.pendingReplacements.values()) pendingOlderCount += p.older.length`,
      `      let cacheMissingThumb = 0`,
      `      for (const e of runtime.cache.values()) if (!e.row.coverThumbnail) cacheMissingThumb += 1`,
      `      const cacheKeys = new Set(runtime.cache.keys())`,
      `      let cacheNotInDesired = 0`,
      `      for (const k of cacheKeys) if (!runtime.desired.has(k)) cacheNotInDesired += 1`,
      `      let pinNotInDesired = 0`,
      `      for (const k of runtime.consumerPins.keys()) if (!runtime.desired.has(k)) pinNotInDesired += 1`,
      `      let pendingKeyInCache = 0`,
      `      for (const p of runtime.pendingReplacements.values()) if (runtime.cache.has(p.key)) pendingKeyInCache += 1`,
      `      return {`,
      `        revision: runtime.revision,`,
      `        active: runtime.active,`,
      `        queued: runtime.queued.size,`,
      `        desired: runtime.desired.size,`,
      `        detailPaths: runtime.detailPaths.size,`,
      `        detailVisiblePaths: runtime.detailVisiblePaths.size,`,
      `        cache: runtime.cache.size,`,
      `        cacheMissingThumb,`,
      `        cacheNotInDesired,`,
      `        consumerPins: runtime.consumerPins.size,`,
      `        pinNotInDesired,`,
      `        pinned: runtime.pinned.size,`,
      `        previews: runtime.previews.size,`,
      `        pendingReplacements: runtime.pendingReplacements.size,`,
      `        pendingOlderCount,`,
      `        pendingKeyInCache,`,
      `        recoveryEntries: Array.from(runtime.recovery.entries()).length,`,
      `        recoveryEdge: runtime.recoveryEdge.size,`,
      `        transientFailures: runtime.transientFailures.size,`,
      `        failedUpgrades: runtime.failedUpgrades.size,`,
      `        publishSequences: runtime.publishSequences.size,`,
      `        diagStats: { ...diagStats },`,
      `      }`,
      `    }`,
    ].join(nl),
  )
  writeFileSync(hookPath, hook)

  // Also add performance marks in PlaylistPanel.tsx publish() to measure layout read vs order vs state update
  const panelPath = join(root, 'src', 'features', 'player', 'components', 'PlaylistPanel.tsx')
  let panel = readFileSync(panelPath, 'utf8')
  const pNl = panel.includes('\r\n') ? '\r\n' : '\n'
  const panelPublishStart = `    const publish = () => {${pNl}      frameId = null${pNl}      if (disposed) return`
  if (!panel.includes(panelPublishStart)) throw new Error('diag anchor panel publish start not found')
  panel = panel.replace(
    panelPublishStart,
    `    const publish = () => {${pNl}      frameId = null${pNl}      if (disposed) return${pNl}      const __diagT0 = performance.now()`,
  )
  const panelEnd = `      onVisibleTrackIdsChange(orderedIds, true, true, {${pNl}        atScrollStart,${pNl}        visibleIds: visibleTrackIds,${pNl}        prefetchIds: prefetchTrackIds,${pNl}        heldIds: [...heldIds],${pNl}        coverCssPixels,${pNl}        dpr,${pNl}        heroEdge: heroTier,${pNl}      })`
  if (!panel.includes(panelEnd)) throw new Error('diag anchor panelEnd not found')
  panel = panel.replace(
    panelEnd,
    `${panelEnd}${pNl}      ;(window as unknown as { __SPMUSIC_DIAG_EVENTS__?: unknown[] }).__SPMUSIC_DIAG_EVENTS__?.push({ k: 'panelPublish', t: __diagT0, dur: performance.now() - __diagT0, vis: visibleTrackIds.length, pre: prefetchTrackIds.length, cards: cards.length, indexHit: Boolean(candidates), dir: direction })`,
  )
  writeFileSync(panelPath, panel)
}

function patchPlaceholderFrontend(root, mode) {
  // Single shared 256x256 opaque SVG data URL placeholder
  const SHARED_PLACEHOLDER = 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="%23334455"/></svg>'
  if (mode === 'p1') {
    // Stop list cover requests in BOTH useLibraryArtwork AND useAudioPlayer (keep hero and playback intact)
    const hookPath = join(root, 'src', 'features', 'player', 'hooks', 'useLibraryArtwork.ts')
    let hook = readFileSync(hookPath, 'utf8')
    const anchor = 'for (const key of runtime.detailPaths.keys()) {'
    const libActiveAnchor = 'runtime.active += 1'
    if (!hook.includes(anchor) || !hook.includes(libActiveAnchor)) throw new Error('p1 anchor not found in useLibraryArtwork.ts')
    hook = hook
      .replace(anchor, `if (true) { runtime.desired = new Map(); startHeroJob(); return }\n      ${anchor}`)
      .replace(libActiveAnchor, `${libActiveAnchor}\n        ;((window as unknown as { __P4_ABLATION__?: { listRequestsDispatched?: number; placeholderCardRenders?: number } }).__P4_ABLATION__ ??= { listRequestsDispatched: 0, placeholderCardRenders: 0 }).listRequestsDispatched! += 1;`)
    writeFileSync(hookPath, hook)

    const audioPath = join(root, 'src', 'features', 'player', 'hooks', 'useAudioPlayer.ts')
    let audio = readFileSync(audioPath, 'utf8')
    const audioJobsAnchor = 'for (const trackId of budgetedIds) {'
    const audioStartAnchor = 'playlistVisualHydrationActiveRef.current += 1'
    if (!audio.includes(audioJobsAnchor) || !audio.includes(audioStartAnchor)) throw new Error('p1 anchor not found in useAudioPlayer.ts')
    audio = audio
      .replace(audioJobsAnchor, `${audioJobsAnchor}\n        if (detailArtworkWindow && trackId !== currentPlaybackTrackId) continue`)
      .replace(audioStartAnchor, `${audioStartAnchor}\n        if (libraryVisibleRef.current && showPlaylistArtworkRef.current && job.trackId !== (logicalCursorTrackIdRef.current ?? presentationTrackRef.current?.id ?? latestAudioStateRef.current?.currentTrackId)) { ((window as unknown as { __P4_ABLATION__?: { listRequestsDispatched?: number; placeholderCardRenders?: number } }).__P4_ABLATION__ ??= { listRequestsDispatched: 0, placeholderCardRenders: 0 }).listRequestsDispatched! += 1 }`)
    writeFileSync(audioPath, audio)

    // Replace card cover image with shared placeholder inside PlaylistCard.tsx
    const cardPath = join(root, 'src', 'features', 'player', 'components', 'PlaylistCard.tsx')
    let card = readFileSync(cardPath, 'utf8')
    const thumbAnchor = 'coverThumbnail: visual?.coverThumbnail ?? fallback?.coverThumbnail,'
    if (!card.includes(thumbAnchor)) throw new Error('p1 anchor coverThumbnail not found in PlaylistCard.tsx')
    card = card.replace(
      thumbAnchor,
      `coverThumbnail: artworkVisible ? (() => { const a = ((window as unknown as { __P4_ABLATION__?: { placeholderCardRenders?: number; listRequestsDispatched?: number } }).__P4_ABLATION__ ??= { placeholderCardRenders: 0, listRequestsDispatched: 0 }); a.placeholderCardRenders = (a.placeholderCardRenders ?? 0) + 1; return { src: '${SHARED_PLACEHOLDER}', width: 256, height: 256, encodedBytes: 0 } })() : undefined,`,
    )
    writeFileSync(cardPath, card)
  } else if (mode === 'p2') {
    // Keep requests, predecode & token confirmation intact, only replace list card <img> src
    const coverImgPath = join(root, 'src', 'features', 'player', 'components', 'PlaylistCoverImage.tsx')
    let coverImg = readFileSync(coverImgPath, 'utf8')
    const reportAnchor = 'if (presentation) reportCoverPresentation(presentation.token, element, outcome)'
    const srcAnchor = 'src={source}'
    if (!coverImg.includes(reportAnchor) || !coverImg.includes(srcAnchor)) {
      throw new Error('p2 anchor not found in PlaylistCoverImage.tsx')
    }
    coverImg = coverImg
      .replace(
        reportAnchor,
        `const isCardCover = Boolean(className?.includes('playlist-card-cover-image'))\n    if (isCardCover) { const a = ((window as unknown as { __P4_ABLATION__?: { placeholderImgMounts?: number } }).__P4_ABLATION__ ??= { placeholderImgMounts: 0 }); a.placeholderImgMounts = (a.placeholderImgMounts ?? 0) + 1 }\n    if (presentation) reportCoverPresentation(presentation.token, isCardCover ? ({ currentSrc: presentation.token.url, src: presentation.token.url } as unknown as HTMLImageElement) : element, outcome)`,
      )
      .replace(
        srcAnchor,
        `src={className?.includes('playlist-card-cover-image') ? '${SHARED_PLACEHOLDER}' : source}`,
      )
    writeFileSync(coverImgPath, coverImg)
  }
}
