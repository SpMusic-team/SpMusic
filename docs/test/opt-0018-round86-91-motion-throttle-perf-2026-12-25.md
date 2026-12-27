---
doc_id: "TEST-OPT-0018-ROUND86-91-2026-12-25"
title: "OPT-0018 第 86 至 91 轮快速拖动节流、控制器 60Hz 降频与回归排查报告"
doc_type: "test"
status: "done"
owner_agent: "lead"
version_scope: "project"
created: "2026-12-25"
updated: "2026-12-25"
source_documents:
  - "docs/test/opt-0018-round83-85-raster-batch-perf-2026-12-25.md"
  - "docs/decisions/2026-07-09-document-metadata-standard.md"
  - "tools/drag-memory-500mb/run-single.ps1"
---

# OPT-0018 第 86 至 91 轮快速拖动节流、控制器 60Hz 降频与回归排查报告

## 目标与纪律

在独立分支 `feature/opt-0018-round66-cold500` 上基于 `1202abd`（产品代码等于 `14ca695`）继续推进 OPT-0018 歌单拖动性能、内存与 CPU 优化，未修改、合并或推送 `develop`。

每轮严格执行“先诊断定位根因 → 单变量实验 → 同机串行 A/B 复测（`2560 × 1440` / `320 Hz` / 14 列真实歌单 `网易-我喜欢` 播放中，真 4:4:4 `-j2.jpg`，`-CacheSeed cold -ShiftTargets -SampleCpu -PreDragMs 3000 -PostIdleMs 15000`，1000 进制 MB）→ 退步或无净收益立即彻底回滚”。所有原始产物位于 `.local-handoff/opt-0018-demand/drag-500mb/round86/`、`round87/`、`round88/`、`round88-verify/`、`round89/`、`round89-v2/`、`round90/`、`round91/` 与 `round91-final/`。

## 一、保留并提交的 3 项改动（`1202abd` → `210a5b7`）

1. **`c160ef1`（第 86 轮）**：`perf(playlist): widen fast thumb sweep DOM throttle to 72ms with immediate release flush`
   - `src/features/player/hooks/usePlaylistTileRenderWindow.ts`：在 `isFastThumbSweep`（仅 `level === 2 && grid.dataset.scrollingFast === 'true' && compactSweep.current`）内新增 `FAST_SWEEP_COMMIT_MS = 72` 替代 `36`，并补充 `window` 的 `pointerup` / `mouseup` 捕获监听，松手时立即取消 `pendingSweepTimerRef` 并刷新视口。
   - `src/features/player/components/PlaylistPanel.tsx`：在 `clearFastScroll(true)`（含原生滚动条无 DOM `pointerup` 释放路径）中调用 `refreshTileWindowRef.current(true)` 后再 `publish()`。
2. **`5d977f2`（第 88 轮）**：`perf(player): pace playlist controller dock motion at 60Hz instead of 320Hz rAF`
   - `src/features/player/hooks/usePlaylistControllerMotion.ts`：将 320 Hz 显示器上每 `3.125 ms` 驱动 `.playlist-playback-dock` 与 `.playlist-controller-actions` 内联 `transform` 的 Framer Motion `animate(offsetY, ...)` 改为三次贝塞尔数值求解（`evalCubicBezier`）：首步由 `requestAnimationFrame` 立即响应（消除启动延迟），后续步骤按 `16 ms`（~60 Hz）定时器步进；保留完整接口、缓动曲线、弹簧回退与 `stop()` 清理。
3. **`210a5b7`（回归修复）**：`fix(playlist): reset fast sweep throttle timestamp on settle and release`
   - 排查第 89 轮浏览器测试时发现 `playlistTileContentWindow.browser.test.mjs` 复现 `backward = await jump(330, first)` 后 3 个 `rAF` 内视口空白：`clearFastScroll(true)` / `measure()` / `settleTimerRef` 更新了 `lastViewportCommitAtRef`，使停稳后 `< 72 ms` 内的新一轮大跳被误节流。
   - 修复为仅在 `grid.dataset.scrollingFast === 'true'` 时记录 `lastViewportCommitAtRef`，在非同步 `refresh`、`measure()`、`settleTimerRef` 与 `onPointerRelease` 时归零。

### 自动化与浏览器回归验证（`210a5b7` 阶段）

- `npm run lint`、`npm test`、`npm run build`：全部退出码 `0`。
- 浏览器回归测试（`127.0.0.1:5173`）：
  - `src/features/player/components/controllerMotion.browser.test.mjs`：`7 passed`（在 `5d977f2` 上验证）
  - `src/features/player/components/playlistTileContentWindow.browser.test.mjs`：`passed`（修复后首次即过）
  - `src/features/player/components/playlistCoverPlaceholder.browser.test.mjs`：`passed`
  - `src/features/player/components/playlistWheelReadiness.browser.test.mjs`：`passed`
  - `src/features/player/components/playlistCoverLoadingLatency.browser.test.mjs`：`passed`（`1490.8 ms`）
  - `src/features/player/components/playlistCoverReveal.browser.test.mjs`：`8 passed`

## 二、双模式 280 落点正式对比（vs Codex 独立验收基线 `accept-r82-20261225`）

| 指标 | `low2` (Codex R81) | `low-20` (`5d977f2`) | `low-20` (`210a5b7` final) | `normal` (Codex R81) | `normal-20` (`5d977f2`) | `normal-20` (`210a5b7` final) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `valid.overall` (maxGap) | true (66 ms) | true (66 ms) | true (67 ms) | true (66 ms) | true (67 ms) | true (66 ms) |
| 进程组峰值 (`MB`) | 311.27 @ 21.4s | 281.32 @ 17.5s | 292.41 @ 5.3s (L0) | 292.29 @ 13.7s | 276.55 @ 21.6s | 287.85 @ 21.5s |
| `L0 / L1 / L2 / L3` 峰值 | 279/291/300/311 | 280/281/281/271 | 292/284/282/281 | 279/292/292/291 | 275/267/274/277 | 275/272/286/288 |
| `L4 / L10 / L15 / L19` 峰值 | 239/259/271/267 | 211/228/239/257 | 241/244/262/266 | 229/251/269/266 | 201/225/230/233 | 222/247/252/263 |
| 冷首圈 `Lap0` 中位/最慢 | 359 / 400 ms | 301 / 422 ms | 328.5 / 466 ms | 311 / 405 ms | 294.5 / 442 ms | 289 / 446 ms |
| 温回访 `L1 / L2` 中位/最慢 | 55.5/121 \| 46.5/86 | 69/118 \| 66.5/105 | 70.5/120 \| 64.5/107 | 50.5/121 \| 27.5/79 | 62.5/105 \| 67/100 | 67.5/113 \| 72/111 |
| 全程 `> 500 ms` 次数 | 0 | 0 | 0 | 0 | 0 | 0 |
| `move` p50/p95/p99/max | 6.3/18.7/22/40.6 | 3.2/12.6/18.8/43.7 | 3.2/15.6/18.8/37.4 | 6.3/18.7/25/37.6 | 3.2/12.6/18.7/34.5 | 3.2/15.6/18.9/34.5 |
| `release0_500ms` max (>50) | 78.1 ms (2) | 96.8 ms (2) | 81.3 ms (2) | 87.5 ms (2) | 90.6 ms (2) | 87.6 ms (2) |
| `maxEndpointErrorRows` | 0.3681 | 0.3681 | 0.3681 | 0.3681 | 0.3681 | 0.3681 |
| `CPU` all / revisitOnly | 25.47% / 22.24% | 25.65% / 16.85% | 26.52% / 19.69% | 25.74% / 20.56% | 26.52% / 19.13% | 27.10% / 18.00% |
| `revisitOnly` (`ren/gpu/brw/app`) | 11.41/4.35/2.30/4.19 | 8.90/2.23/1.75/3.97 | 10.63/3.98/0.94/4.14 | 9.58/7.87/2.96/0.16 | 9.05/6.91/3.18/0.00 | 9.71/1.80/2.27/4.23 |
| 晚期 `relS>30` Top3 峰值 (`app≈0%`) | 18.02%–18.20% | 15.42%–15.98% | 15.70%–16.47% | 19.27%–20.56% | 17.35%–19.13% | 16.76%–17.10% |

说明：

- `round91-final/low-20` 的峰值 `292.41 MB` 出现在 `L0` 第 `5.256 s`（冷解码期 `app = 28.67 MB`、`renderer = 156.18 MB`、`gpu = 64.66 MB`）；此前导致 Codex `low2` 突破 `300 MB` 的 `L3` 峰值已从 `311.27 MB` 降至 `281.4 MB`（`-29.9 MB`）。
- 精确 `210a5b7` 在双模式 280 落点下均满足 `≤ 300 MB`、`0/280 > 500 ms` 与 `move p95/p99` 大幅改善（`18.7/22–25 → 15.6/18.8–18.9 ms`）；晚期纯热回访（`relS > 30`、`app ≈ 0%`）CPU 峰值分别从 `18.20%` 降至 `16.47%`（`low`）、从 `20.56%` 降至 `17.10%`（`normal`）。

## 三、关键实证发现

### 3.1 WebView2 固定 `27.4 s` 工作集修剪与手势间隙测量

- 跨 6 场独立运行（含 `low` 与 `normal`）解析 `memory.csv` 后发现，WebView2 均在进程启动后 `27.38–27.62 s` 固定触发一次 GPU/browser/utility 工作集修剪（`gpu` 从 `60–67 MB` 骤降至 `0.8–31.6 MB`），而 `1.38–1.42 s` 处的早期下降来自路由切换时的 `Normal → Low` 目标切换。
- 解析 `round87/low-20/drive.json` 证实，`L1..L3` 连续快速拖动期间相邻手势间隔（`next.tGrab - prev.tRelease`）中位数仅为 `101–118 ms`，封面就绪后空闲仅 `48–50 ms`（最大 `67 ms`）。因此 `useIdlePlaylistCollection`（`420 ms` 等待、`pointerdown` 取消）在 `L1..L3` 连续拖动期间根本无法触发。

### 3.2 第 88 轮后独立 Chrome Trace 去重剖析（`round88-verify/low-3-trace`）

在 `5d977f2` 上单独录制 3 圈 Trace（`1,750,015` 条事件，时钟对齐误差 `1.0 ms`；`utility` 采集缓冲 `1,080 MB` 不计入内存结论）：

- 严格不重叠 `Lap 1 + Lap 2` 窗口（对比第 83 轮）：
  - `MOVE`（`7.50 s`）：`raster45` 从 `15,538 次 (5,400 ms)` 降至 `12,667 次 (4,386 ms)`（`-18.8%`），`decode` 从 `6,489 次 (609.9 ms)` 降至 `3,577 次 (255 ms)`（`-58.2%`），`layerize` 从 `1,111 ms` 降至 `909 ms`（`-18.2%`）。其中 `L45` 仍占 `MOVE` 期全部 `RasterTask` 的 `98.5%`。
  - `SETTLE_EARLY [0..80ms)`（`2.24 s`）：`raster45 = 2,280 (1,170 ms)`，`decode = 3,707 (645 ms)`。
  - `SETTLE_LATE [80ms..nextGrab)`（`1.33 s`）：`AnimationHost::TickAnimations` 仍在持续驱动 `410` 次 `BeginMainFrame`（`308 FPS`）、`406` 次 `Layerize (161 ms)` 与 `418` 次 `UpdateLayoutTree (66 ms)`。
- `burst-0-7` 双 `~80 ms` 尾帧（`+106.3..+190.8 ms` `84.5 ms` 与 `+190.8..+265.7 ms` `74.9 ms`）：`CrRendererMain` 在 `+113.8..+164.9 ms` 出现 `51 ms` 静默间隙；本次采集参数未捕获 `CrGpuMain` / `VizCompositorThread` 线程事件，无法直接归因 GPU 侧阻塞。

## 四、已彻底回滚的 4 项实验记录

| 轮次 | 单变量方案 | 测试规模 | 关键实证结果（对比基线） | 结论 |
| --- | --- | --- | --- | --- |
| Round 87 | `useIdlePlaylistCollection` 等待 `420 → 120 ms` | `low-3` + `low-20` | `low-3` 峰值升至 `299.72 MB`、`revisitOnly` CPU `23.27%`；`low-20` `L12..L19 renderer` 升至 `183–193 MB`；且实测 `gapReady` 仅 `48–50 ms` | 已回滚 |
| Round 89 | `scrollingFast` 期间延后瞬态 `<img>` 挂载与 `sweepIds` | `low-3`/`normal-3` + 280 落点 `round89-v2` | 42 落点初筛降 CPU（`15.79%`/`16.33%`），但 280 落点全面退步：`low-20` 峰值 `281.32 → 299.18 MB`、晚期 CPU `17.0–17.5%`（`gpu 8.9%`）；`normal-20` `L0` 出现 `661 ms` 超限、`moveMax 46.9 ms` | 已回滚 |
| Round 90 | `FAST_SWEEP_COMMIT_MS` `72 → 144 ms` | `low-3` + `normal-3` | `low-3` `revisitOnly` 飙升至 `20.25%`（`+3.32%p`）、`L2 gpu 69 MB`；双模式峰值升高 `+5.6 ~ +6.9 MB`（`285.13 / 286.38 MB`） | 已回滚 |
| Round 91 | 移除 `.playlist-controller-actions` 6 枚按钮 `backdrop-filter: blur(10px)` | `low-3` + `normal-3` | `release0_500ms` 双尾帧仍在（`low-3` `78.2/71.9 ms`、`normal-3` `96.8/75.1 ms`，均 `2>50`）；`revisitOnly` CPU `18.06% / 17.44%` 与 `gpu` 内存 `62.9 / 60.2 MB` 无改善 | 已回滚 |

## 五、诚实遗留问题与后续建议

1. **CPU 峰值仍高于 `< 10%` 目标**：晚期纯热回访（`relS > 30`、`app ≈ 0%`）已从 `18.2–20.6%` 压至 `15.7–17.1%`（其中 `renderer` `6.9–9.1%`、`gpu` `3.3–7.8%`、`browser` `1.5–4.7%`），在 2560 × 1440 / 320 Hz / 2T 软件光栅化下距 `< 10%` 仍有约 `5.7–7.1%p` 差距。后续需在“捕获 `CrGpuMain`/`VizCompositorThread` 完整 Trace”及排查 `SETTLE_LATE` 308 FPS 驱动源与软件光栅化边界之间继续推进。
2. **`burst-0-7` 首次离顶双 `~75–97 ms` 尾帧仍稳定复现**（已排除 `.playlist-controller-actions` 的 `backdrop-filter`），需启用 GPU/Viz 类别 Trace 后再定位。
3. **内存后程缓慢增长与余量**：`round91-final` 双模式 280 落点已分别守住 `292.41 MB`（`L0` 瞬时峰值，`L3` 为 `281.4 MB`）与 `287.85 MB`，较 Codex 基线明显改善，但 `L4 → L19` 仍有约 `+25 ~ +41 MB` 爬升；数小时连续使用及播放/其他列表页面切换回归仍未覆盖。
4. **未合入 `develop`**：按分支隔离要求保留在 `feature/opt-0018-round66-cold500` 等待审阅。
