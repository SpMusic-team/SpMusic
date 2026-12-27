---
doc_id: "TEST-OPT-0018-ROUND83-85-2026-12-25"
title: "OPT-0018 第 83 至 85 轮 Chrome Trace 光栅化剖析、引擎边界与合批实验报告"
doc_type: "test"
status: "done"
owner_agent: "lead"
version_scope: "project"
created: "2026-12-25"
updated: "2026-12-25"
source_documents:
  - "docs/test/opt-0018-round81-82-acceptance-fixes-2026-12-25.md"
  - "docs/decisions/2026-07-09-document-metadata-standard.md"
  - "tools/drag-memory-500mb/run-single.ps1"
---

# OPT-0018 第 83 至 85 轮 Chrome Trace 光栅化剖析、引擎边界与合批实验报告

## 目标与纪律

在独立分支 `feature/opt-0018-round66-cold500` 上基于 Round 81（`14ca695` / 报告 `54e037e`）继续在不引入任何回归的前提下推进优化。严格遵守“先 Trace 定位根因 → 单变量实验 → 同口径真机 A/B 对照 → 任意硬指标或正式 280 落点回退即彻底回滚”纪律，未修改或推送 `develop`。

所有对照实验均在同一台机器（2560 × 1440 / 320 Hz / 14 列真实歌单 `网易-我喜欢` 1,807 曲播放中，真 4:4:4 `-j2.jpg`）串行执行，统一使用 `-CacheSeed cold -ShiftTargets -SampleCpu -PreDragMs 3000 -PostIdleMs 15000` 与 **1000 进制 MB** 口径。原始产物位于 `.local-handoff/opt-0018-demand/drag-500mb/round83-trace/`、`round83/`、`round84/`、`round85/` 与 `round85-formal/`。

## 一、Chrome Trace 根因剖析（`round83-trace/low-3-trace`）

在 `round81/bin/spmusic_bench.exe` 上录制 3 圈完整 Trace（共 `1,553,111` 条事件，时钟对齐误差 `-0.9 ms`）：

### 1.1 温回访 CPU 第一大来源：CPU 软件光栅化（而非解码或 React JS）

对 `Lap 1 + Lap 2` 共 28 次温回访手势（`MOVE: tPageStart..tRelease` 与 `SETTLE: tRelease..+450ms`）按线程与事件汇总（inclusive 耗时）：

- **线程总耗时**：`Renderer/ThreadPoolForegroundWorker` **`33,210.1 ms`**、`Renderer/CrRendererMain` `18,342.1 ms`、`Renderer/Compositor` `5,895.4 ms`。
- **关键事件分桶（按 `MOVE` 与 `SETTLE` 并集去重后口径，均为包含子事件的时长，不可直接相加等同进程 CPU 时间）**：
  - *勘误*：本报告初版曾分别统计 `MOVE` 与 `SETTLE (tRelease..+450ms)` 两个重叠窗口，导致上一站 `SETTLE` 覆盖下一站 `MOVE` 造成重复计数（例如 `DisplayItemList::Raster` 原报 `16,899.1 ms`、`68,987` 次；其中 `7,424.05 ms`、`30,278` 次为重复计入）。经独立复核脚本按事件起点去重后的真实数据如下：
  - `DisplayItemList::Raster`：**`9,475.25 ms`（38,711 次）**；
  - `ZeroCopyRasterBuffer::Playback`：**`6,871.75 ms`（21,709 次）**；
  - `RasterTask`：**`6,910.68 ms`（21,709 次）**；
  - `Layerize`：**`2,034.20 ms`（1,713 次）**；
  - `SoftwareImageDecodeCache::DecodeImageInTask`：**`1,045.10 ms`（9,647 次）**（约为 `DisplayItemList::Raster` 的 1/9）。
- **图层归属（`RasterTask`）**：
  - `layerId=45`（`SECTION.playlist-panel` 主滚动列表）：**`6,321.05 / 6,910.68 ms`（占总光栅化 `91.5%`）**；
  - `layerId=1636`（`ASIDE.playlist-playback-dock` 底栏）：`487.8 ms`；
  - 其余图层合计 `< 100 ms`。
- **320 Hz 持续 `BeginMainFrame + Layerize` 来源**：反查 `dist/assets/sonner-DFXMZyK7.js:10:39236`（`h -> Z`）确认为 `motion`（Framer Motion）全局帧调度器；在 `burst-1-55.66` 封面已全部就绪（`68 ms`、`decode=0`）后的 `[+50..+150ms]` 内，`usePlaylistControllerMotion` 仍以 3.1 ms 间隔（320 fps）驱动 `offsetY`，触发 `UpdateLayoutTree(el=18) → Paint #document → Paint ASIDE.playlist-playback-dock → Layerize(1.42ms)`；`PlaylistPlaybackDock.tsx` 自身无额外每帧写脏 DOM 缺陷。

### 1.2 `burst-0-7` 松手 `81.2 / 75.0 ms` 慢帧真相

- 在 `burst-0-7` 的 `[-20ms..+420ms]` 窗口内，`CrRendererMain` 最长单事件仅 `12.85 ms`（`+212.9ms`），无任何 JS 长任务。
- `Compositor` 时间线出现两段约 **69 ms** 的绝对空白（`+60.9ms commit → +130.9ms Draw`、`+138.0ms commit → +206.8ms Draw`），证实慢帧发生在 Renderer 主线程之外的合成/GPU 提交管线。

## 二、Round 83–85 单变量实验全量对照（均已诚实记录并回滚未胜出项）

### 2.1 同口径 42 落点筛测（`Laps 3`，`-PreDragMs 3000 -PostIdleMs 15000`）

| 轮次 / 实验 | 模式 | 组峰值 MB | `gpu` MB | `Lap0` med / max ms | `allGrabsMax` ms | `moveP95 / P99` ms | `release p95 / max` ms | CPU 峰值（全程 / 温回访） | 结论 |
| --- | --- | ---: | ---: | --- | ---: | --- | --- | --- | --- |
| 基线 `ctrl-r81-low-3`（2T 软光栅化，`batch=28`，`timer=16ms`） | `low` | 281.53 | 46.04 | 341.5 / 398 | 37.6 | 18.9 / 25.0 | 15.6 / 81.2 | 25.29% / 19.78% | 正式基线 |
| **Round 83** `.playlist-playback-dock` 加 `will-change: transform; contain: layout style;` | `low` | 286.73 | 53.03 | 315.5 / 402 | — | 21.9 / 31.2 | 15.7 / 84.4 | 25.65% / 21.24% | 内存与帧率均劣化，**已回滚** |
| **Round 84A-1** 启用 GPU 光栅化（`--enable-gpu-rasterization`） | `low` | **388.31** | **147.71** | 328.5 / 397 | 31.3 | **15.6 / 22.0** | **12.4 / 78.1** | 22.13% / **15.69%** | 超 `300 MB` 上限 `+88.31 MB`，**已复原** |
| **Round 84A-2** 单线程软光栅化（`--num-raster-threads=1`） | `low` | **270.89** | 47.21 | 332.0 / 479 | 43.7 | 31.3 / 40.6 | 25.0 / 90.6 | 23.52% / **16.29%** | `moveP95/P99` 与尾帧明显劣化，**已复原** |
| **Round 84B** `denseGrid` 合批阈值 `28 → 64`（`7e5a662`） | `low` | 280.62 | 45.20 | 290.0 / 401 | 25.1 | 18.8 / 22.0 | 15.6 / 75.0 | 25.83% / 19.29% | 小样本短暂向好，**20 圈正式超限后已 `git revert`** |
| **Round 84B** `denseGrid` 合批阈值 `28 → 64`（`7e5a662`） | `normal` | 283.34 | 46.17 | 334.0 / 415 | 31.3 | 18.8 / 25.0 | 15.6 / 84.3 | 26.54% / 20.31% | 同上 |
| **Round 85A** `denseGrid` 合批阈值 `64 → 128` | `low` | 274.78 | 45.93 | 310.0 / 400 | 28.1 | 18.8 / 21.9 | 15.6 / 84.3 | 25.66% / **23.43%** | 温回访 CPU 飙升 `+4.14 pp`，**已回滚** |
| **Round 85A** `denseGrid` 合批阈值 `64 → 128` | `normal` | 287.06 | 46.56 | 317.0 / 421 | 34.5 | 18.8 / 25.0 | 15.6 / 78.1 | 25.24% / 19.43% | 内存与 `Lap0 max` 劣化，**已回滚** |
| **Round 85B** `batch=64` + 尾批 timer `16 → 32 ms` | `low` | 291.89 | 62.44 | 315.5 / 418 | 40.7 | 21.8 / 25.1 | 15.7 / 75.0 | 25.02% / 19.39% | 内存 `+11.27 MB` 且帧率劣化，**已回滚** |

### 2.2 决定性否定证据：Round 84B（`batch=64`）正式 280 落点验收失守 `300 MB`

| 正式 280 落点样本 | 有效 | `L0` MB | `L1` MB | `L2` MB | 全程峰值 MB（MiB） | `Lap0` med / max ms | `release max` ms | CPU（全程 / 温回访） |
| --- | --- | ---: | ---: | ---: | ---: | --- | ---: | --- |
| Round 81 `normal-20b`（`batch=28`，`14ca695`） | `true` | 272.50 | — | 284.53 | **284.76** (271.57) | **313.5 / 416** | **78.1** | 26.63% / 20.88% |
| Round 84B `normal-20`（`batch=64`，`7e5a662`） | `true` | 294.60 | **302.34** | **302.31** | **302.34** (288.34) | 339.0 / 419 | 87.4 | 26.29% / 19.86% |

`batch=64` 在 `L1`（`gpu 66.20 MB`）和 `L2`（`ren 185.01 MB`, `gpu 63.79 MB`）连续两圈突破 `300 MB` 硬上限（较 Round 81 `normal-20b` 高 `+17.58 MB`），同时 `Lap0` 中位与松手最长帧均变慢。但需诚实补充：独立验收（`.local-handoff/accept-r82-20261225/验收.md`）对 Round 81 基线（`14ca695`）的 280 落点复测中，`low2`（完全有效）同样在第 4 圈出现连续 5 个采样点（持续约 `235 ms`）超限，峰值 **`311.27 MB`**（`renderer 189.46 MB + gpu 66.69 MB`），`normal` 峰值为 `292.29 MB`。因此**不能**仅凭单场对比断言 `batch=64` 必然导致超限，而是现有基线本身在前 4 圈（Trim 触发前）仍存在突破 `300 MB` 的风险。基于小样本未带来明确收益且单场超限，`batch=64` 已通过 `git revert --no-edit 7e5a662` 回滚至 Round 81（`14ca695`）。

## 三、阶段结论与待排查方向

1. **已实证的取舍关系（尚不能认定达到引擎极限）**：
   - 对比 `84A-1`（GPU 光栅化：`revisitOnly CPU 15.69%`、`renderer 7.11%`、`moveP95 15.6 ms`，但 `gpu` 进程内存暴涨 `+101.67 MB` 至 `147.71 MB`、组峰值 **`388.31 MB`**）与 `84A-2`（1T 软光栅化：`revisitOnly CPU 16.29%`、`renderer 7.31%`、峰值 `270.89 MB`，但 `moveP95/P99` 退至 `31.3 / 40.6 ms`、`Lap0 max 479 ms`），已定量证明：当前 2T 软光栅化下多出的约 **`4%` 1 s `renderer` CPU** 与两条 CPU 光栅化线程直接相关。
   - 目前能证明的是**上述几种参数和渲染开关的取舍都无法同时满足全部目标**；列表本身的重复绘制、光栅化面积、以及前 4 圈（`low2` `311.27 MB`）内存余量**仍有进一步根因排查与优化空间**，暂不宣布 OPT-0018 完成。
2. **后续优先排查方向**：
   - 查明 `low2` 第 4 圈 `renderer 189.46 MB + gpu 66.69 MB` 峰值的来源及 `L3 → L4` 骤降 `-72 MB` 的触发机制，争取在前 4 圈留出稳定 `≤ 285 MB` 安全余量；
   - 按去重帧级 Trace 拆解主列表层（`layerId=45`）的重复光栅化来源，并针对 `usePlaylistControllerMotion` 的 320 Hz `Layerize` / `#document` 重绘寻找不损失观感与流畅度的减负方案；
   - 继续排查 `burst-0-7` 松手约 `78–87 ms` 尾帧在 Compositor/GPU 侧的触发条件。

## 四、回滚后校验结果

- `git diff 14ca695..HEAD -- src/ src-tauri/`：为空（产品代码与已通过 280 落点、475 项 Rust 单测与 12 项核心浏览器回归的 Round 81 完全一致）。
- `npm run lint`、`npm test`、`npm run build` 与 `npm run docs:check`：将在提交前完整跑通验证。
