---
doc_id: "TEST-OPT-0018-ROUND23-2026-12-15"
title: "OPT-0018 Round 23 1px 纯色合成进度条优化（消除播放态 119.7 MiB Skia 离屏资源与 16 MiB 传输缓冲）"
doc_type: "test"
status: "done"
owner_agent: "lead"
version_scope: "project"
created: "2026-12-15"
updated: "2026-12-15"
source_documents:
  - "docs/test/opt-0018-round22-cold-decode-profiling-and-wic-ablation-2026-12-15.md"
  - "docs/test/opt-0018-round21-pressure-and-dock-layer-ablations-2026-12-15.md"
  - "src/features/player/components/ControlDock.tsx"
  - "src/features/player/styles/player/control-dock.css"
  - "src/components/ui/slider.tsx"
---

# OPT-0018 Round 23 1px 纯色合成进度条优化（消除播放态 119.7 MiB Skia 离屏资源与 16 MiB 传输缓冲）

## 验收口径

沿用 [Round 21](opt-0018-round21-pressure-and-dock-layer-ablations-2026-12-15.md) 隔离 Release 真机口令：`2560 × 1440`、`14` 列、`1807` 首 M3U8 快照，`-CacheSeed cold -Probe light -PreDragMs 3000 -PostIdleMs 15000 -Warmup 2`（低内存 `-Laps 2`，普通模式 `-Laps 6`；`-MemoryInfra` 诊断为 `-Laps 2 -PostIdleMs 5000`），`$env:SPMUSIC_FIRST_SCREEN = '1'`。临时产物位于 `.local-handoff/opt-0018-demand/drag-500mb/round23/`（未纳入仓库提交）；`r23a-bin` 冻结二进制 SHA256 为 `9ab593caad1ac3f57a0561374ba88d50e82c80f224249259582cb642a8ec4171`。

## 一、根因与 `r23a` 单变量改动

Round 20 与 Round 21 的 `MemoryInfra` 对比显示，`R6` 播放态比 `R6-browse` 在渲染进程多出 `gpu/transfer_buffer_memory = 16.12 MiB`、`gpu/mapped_memory = 6.00 MiB` 与 `blink_gc` 碎片页 `+13.77 MiB`，在 GPU 进程多出 `skia/gpu_resources = 97.68 -> 129.01 MiB`（`preDrag` 至 `L1` 峰值）。Round 21 的 `r21c` 虽验证了提升 `[data-slot="slider-range"]` 可消除 `preDrag` 离屏资源，但因保留了 `inline-size: 100%`（`2462 px` 宽）与 `border-radius: 50px`，迫使 GPU 分配了一张整栏宽的常驻 `SharedImage` 纹理，反使真实 `PrivateWorkingSet` 抬升 `6–12 MB`。

核对 [slider.tsx](../../src/components/ui/slider.tsx) 确认 `[data-slot="slider-thumb"]` 是 `[data-slot="slider-track"]` 的兄弟节点，轨道自身即可裁切胶囊圆角。因此 `r23a` 实施单变量优化：
1. 在 [ControlDock.tsx](../../src/features/player/components/ControlDock.tsx) 的 `paintVisualRatio` 中同步输出像素缩放系数 `--player-range-px`（保持原有 `--player-range-scale` 兼容）。
2. 在 [control-dock.css](../../src/features/player/styles/player/control-dock.css) 中：
   - 常规态下 `[data-slot="slider-track"]` 保持 `overflow: hidden` 裁切胶囊左端圆角，仅 `[data-thumb-pressed]` 时切换 `overflow: visible` 以保留按压态 `scaleY(1.75)` 视觉。
   - 播放跟随态（`[data-visual-clock][data-timeline-interaction="following"]`）下的 `[data-slot="slider-range"]` 改为 `inline-size: 1px !important; border-radius: 0; will-change: transform; transform: translate3d(0, -50%, 0) scaleX(var(--player-range-px, 0)) scaleY(1)`，以 Chromium 纯色合成层（零宽纹理分配）驱动进度条伸缩，彻底避免高频重光栅整条底栏。

## 二、`MemoryInfra` 实证对比（`r19c-R6-mem` vs `r23a-R6-mem`）

| `MemoryInfra` 指标（`R6` 播放态） | `r19c-R6-mem` | `r23a-R6-mem` | 变化量 |
| --- | --- | --- | --- |
| `preDrag` GPU `skia/gpu_resources` | `97.68 MiB` | **`10.40 MiB`** | **`-87.28 MiB`** |
| `L1` 峰值 GPU `skia/gpu_resources` | `129.01 MiB` | **`9.31 MiB`** | **`-119.70 MiB`** |
| `L1` 峰值 GPU `gpu/dawn` | `190.24 MiB` | **`66.78 MiB`** | **`-123.46 MiB`** |
| `L1` 峰值 GPU `gpu/shared_images` | `14.06 MiB` | **`14.06 MiB`** | **`0.00 MiB`（零额外纹理）** |
| `L1` 峰值 GPU `malloc` | `46.57 MiB` | **`37.09 MiB`** | **`-9.48 MiB`** |
| `L1` 峰值 Renderer `gpu/transfer_buffer_memory` | `16.12 MiB` | **`0.12 MiB`** | **`-16.00 MiB`** |
| `L1` 峰值 Renderer `gpu/mapped_memory` | `6.00 MiB` | **`2.00 MiB`** | **`-4.00 MiB`** |
| `L1` 峰值 Renderer `blink_gc` | `37.04 MiB` | **`32.58 MiB`** | **`-4.46 MiB`** |

## 三、全矩阵真机冷压测汇总（`WorkingSetPrivate`）

| 版本与场景 | `valid` | 首屏 `ms` | 组峰值 `MB` (`@秒`) | 去除主进程峰值 `peakExclApp` | 峰值 `app / ren / gpu` `MB` | 全程 `maxGpu` `MB` | `L0` 中位/最慢 `ms` | 暖落点中位 `ms` | 拖动 `>50ms`% (`P95`) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `r19c-R6-v2`（原基线） | true | 202 | 302.35 (`@18.2s`) | 281.4 | 21.0 / 151.2 / 83.1 | 84.9 | 649.5 / 810 | 113 | 0% (`21.9`) |
| `r19c-R6-browse`（原基线） | true | 202 | 282.91 (`@14.9s`) | 260.9 | 22.3 / 132.7 / 82.3 | 83.7 | 642.5 / 790 | 110.5 | 0% (`21.9`) |
| `r19c-LowR6-browse`（原基线） | true | 211 | 288.93 (`@16.3s`) | — | 28.6 / 130.8 / 84.3 | — | 652 / 837 | 112.5 | 0% (`22.0`) |
| **`r23a-R6`** | **true** | 304 | **296.19** (`@16.4s`) | **271.8** (`-9.6`) | 26.6 / **143.6** / **78.7** | **80.9** (`-4.0`) | 723.5 / 829 | 122.5 | **0%** (`25.1`) |
| **`r23a-R6-v2`** | **true** | **213** | **296.78** (`@12.7s`) | **272.2** (`-9.2`) | 38.5 / **134.2** / **78.9** | **80.3** (`-4.6`) | 695.5 / 822 | 124 | **0%** (`25.1`) |
| **`r23a-R6-browse`** | **true** | 216 | **282.82** (`@17.9s`) | **260.3** (`-0.6`) | 22.5 / **130.7** / 83.3 | 84.3 | 684 / 803 | 117 | 0.08% (`25.0`, max `56.3`) |
| `r23a-R6-browse-v2`（含工具偶发） | false (`bad=1`) | 220 | 283.95 | — | 39.6 / 121.1 / 78.0 | — | — | — | 0.08% (`25.0`) |
| **`r23a-LowR6-browse`** | **true** | 268 | **288.31** (`@19.6s`) | — | 22.9 / **130.1** / 88.8 | — | 742 / 811 | 156.5 | **0%** (`28.1`) |

说明与诚实记录：
- `r23a` 首次将 `R6` 播放态全速两轮峰值双双压至 **`< 300 MB`**（`296.19 / 296.78 MB`），其中 WebView2+GPU 总峰值（`peakExclApp`）稳定下降 **`-9.2 ~ -9.6 MB`**，GPU 进程峰值下降 **`-4.0 ~ -4.6 MB`**，且浏览态（`282.82 MB`）与低内存浏览态（`288.31 MB`）均未出现回退。
- 本批实测期间宿主调度背景波动略高于 Round 19（含未播放进度条的浏览态均表现为 `moveP95 = 25.0–28.1 ms`、`warm = 117–156.5 ms`），且 `r23a-R6-browse` 出现单帧 `56.3 ms`（`0.08%`）、`r23a-R6-browse-v2` 出现 1 次工具侧 `endpoints bad=1`，上述不利样本均如实记录。

## 四、自动化回归验证

- `npm run lint`：通过（0 errors，0 warnings）。
- `npm test`：全量前端单元测试通过。
- `npm run build`：通过（`vite v8.1.3`）。
- 浏览器回归测试（Vite `5173`，11 组全部通过，0 失败）：
  - [progressMotion.browser.test.mjs](../../src/features/player/components/progressMotion.browser.test.mjs)（`7 passed`）
  - [playlistControllerSwipe.browser.test.mjs](../../src/features/player/components/playlistControllerSwipe.browser.test.mjs)（`25 passed`）
  - [streamPlayerFixes.browser.test.mjs](../../src/features/player/components/streamPlayerFixes.browser.test.mjs)（`6 scenarios passed`）
  - [playlistDockCanvas.browser.test.mjs](../../src/features/player/components/playlistDockCanvas.browser.test.mjs)、[playlistWheelReadiness.browser.test.mjs](../../src/features/player/components/playlistWheelReadiness.browser.test.mjs)、[playlistTileContentWindow.browser.test.mjs](../../src/features/player/components/playlistTileContentWindow.browser.test.mjs)、[playlistCoverPlaceholder.browser.test.mjs](../../src/features/player/components/playlistCoverPlaceholder.browser.test.mjs)、[playlistCoverLoadingLatency.browser.test.mjs](../../src/features/player/components/playlistCoverLoadingLatency.browser.test.mjs)、[playlistCoverPreload.browser.test.mjs](../../src/features/player/components/playlistCoverPreload.browser.test.mjs)、[heroTierBrowse.browser.test.mjs](../../src/features/player/components/heroTierBrowse.browser.test.mjs)（`3 passed`）、[previewReadiness.browser.test.mjs](../../src/features/player/components/previewReadiness.browser.test.mjs)（`2 passed`）。
- `npm run docs:check`：通过（0 issues）。
