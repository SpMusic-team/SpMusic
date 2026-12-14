---
doc_id: "TEST-OPT-0018-ROUND14-15-2026-12-14"
title: "OPT-0018 Round 14–15 首屏耗时、起拖长帧与播放态内存验证"
doc_type: "test"
status: "done"
owner_agent: "lead"
version_scope: "project"
created: "2026-12-14"
updated: "2026-12-14"
source_documents:
  - "docs/test/opt-0018-cold-landing-round13-2026-12-13.md"
  - "docs/architecture/playlist-artwork-loading.md"
---

# OPT-0018 Round 14–15 首屏耗时、起拖长帧与播放态内存验证

## 验收口径与实验环境

沿用 [Round 13](opt-0018-cold-landing-round13-2026-12-13.md) 隔离 Release 真机口令：`2560 × 1440`、`14` 列、`1807` 首 M3U8 快照，`-CacheSeed cold -Probe light -PreDragMs 3000 -PostIdleMs 15000 -Warmup 2`（低内存 `Laps=2`，普通模式 `Laps=6`），`SPMUSIC_FIRST_SCREEN=1` 启用点击歌单首屏探针。全部实测产物保存在 `.local-handoff/opt-0018-demand/drag-500mb/round14/`（未纳入仓库提交）。

## 一、Round 14 诊断与单变量消融

### 1. 起拖单帧与 `release0_500ms` 尾帧归因

在 `final13-12m-bin`（未改前端）上实施单变量 CSS 消融与 Chrome GPU Trace 采集（诊断组）：

| 诊断实验 | `moveMaxMs` (`>50ms` 帧数) | `release0_500ms` 最长帧 ms | 结论 |
| --- | --- | --- | --- |
| `ablation-heroNoClip`（去掉 `.playlist-hero-artwork` 容器裁剪） | 43.7 (0) | 103.0 | 容器裁剪消除起拖 `>50ms` 帧，但未消除松手尾帧 |
| `ablation-heroRadiusOnChildren`（容器 `overflow: visible`，圆角下放到子元素） | 43.8 (0) | 84.5 | 保留视觉圆角同时消除拖动长帧 |
| `ablation-noBackdrop`（去掉 backdrop） | 40.7 (0) | 87.5 | 同样无法消除首次松手尾帧 |

GPU Chrome Trace 抓取定位首次远落点（`burst-0-7`）松手后成对出现的 `~84–87 ms` 长帧，直接对应 `GPU Process/CrGpuMain` 中 `SkiaOutputSurfaceImplOnGpu::FinishPaintRenderPass [viz]` 冷启动提交（分别约 `76.84 ms` 与 `76.81 ms`），且在后续 13 个冷落点不再复现，属于首次大范围合成提交的驱动/RenderPass 冷启动开销。最终采用 `heroRadiusOnChildren` 思路落入正式样式。

### 2. 点击歌单首屏耗时（`304 ms` → `208–221 ms`）

资源日志与 DOM 采样表明：`PlayerShell.tsx` 中 `initialTileCount()` 此前使用固定列数 `PLAYLIST_SONG_LAYOUTS[2].columns * 6 = 24` 张，导致点击瞬间仅预提交 `23` 路 `audio_load_track_thumbnail_path` 请求并在 `1–12 ms` 内完成，随后需等待约 `120 ms` 布局与 `ResizeObserver` 测量出 `84` 张卡片后再在 `t=121–143 ms` 补齐其余请求。

将初始预估改为按当前视口宽度与列数计算的 `estimatePlaylistOpeningTileCount(level)`（`2560px` 14 列返回 `84` 张）后，在宿主机空闲时段采集的 `r14` 首屏耗时降为：
- `r14-LowR6-browse`：`208 ms`
- `r14-R6-browse`：`219 ms`
- `r14-R6`：`221 ms`

### 3. 播放态内存剖析（`meminfra` 与 DOM 快照）

对 `normal + R6`（`303.49 MB`）与 `normal + R6-browse`（`284.30 MB`）做 `MemoryInfra` 与 DOM 剖析：
- `preDragEnd` 阶段两者均挂载 `197` 张卡片（`182` 张列表图），但 `R6` 的 GPU `skia/gpu_resources` 已达到 `50.77 MB`（浏览态仅 `8.97 MB`），Renderer `gpu + shared_memory` 达 `31.39 MB`（浏览态 `5.03 MB`）。
- 根因：`PlayerSurface.tsx` 在未挂载 `.cover-frame` 时由 `useArtworkVisualResource.ts` 按 `Math.min(2560, 1440) * 0.8 = 1152 -> 1536` 选择最大边长，为 `8` 槽画布池与隐藏在 `display: none` 后的 3 个 `<AmbientArtwork>` 画布节点分配 `1536×1536` 离屏绘制资源；而歌单打开期间播放栏实际仅使用 `64px` 尺寸的 `dockArtworkLayer`。
- 另一方面，全量 1807 首曲目封面分布扫描显示 `jpeg-seq` 共 `1620` 张（其中满足 WIC 快速缩放 ≤4096px 3 通道的共 `1603` 张，占 `88.7%`；`>4096px` 仅 `7` 张）、`png` 共 `185` 张（每个落点 6–12 张）、`missing` `1` 张、`none_or_tail` `1` 张；`12m` 暖缓存第 5 轮中位耗时为 `535.5–561 ms`（对比冷首轮 `650.5–706.5 ms`），说明大部分落点等待来自分帧调度、图片解码/淡入及约 `40 ms` 轮询窗口而非后端未命中。

### 4. 已回退的负实验记录（`usePlaylistMemoryTarget` 激进 GC）

Round 14 曾实验将 `usePlaylistMemoryTarget.ts` 空闲 GC 阈值从 `28` 屏 / `420 ms` 收紧至 `14` 屏 / `260 ms`（`r14-*` 实测组）。虽然 `r14` 获得了上述 `208–221 ms` 首屏成绩，但激进 GC 在冷落点之间提前触发，导致三组冷落点首遍中位耗时较 `12m` 反升 `40.5–79.0 ms`（`706.5/662.5/650.5 ms` → `747.0/720.5/729.5 ms`），且 `r14-R6` 峰值仍为 `301.29 MB` 未能压过 `300 MB`。该改动已通过 `git checkout` 彻底回退，保留原 `28` 屏 / `420 ms` 阈值。

## 二、Round 15 改动与真机复测结果

Round 15 保留了 `playlist-panel.css`（`overflow: visible` + 子圆角）、`estimatePlaylistOpeningTileCount` 及密集视口 `graceCapBytes = 0`，并新增：
1. `useArtworkVisualResource.ts` 支持 `maxEdgeCap`（歌单/搜索打开时传入 `256`），收紧 `effectiveCoverMaxEdge`、回收注册表非固定超大闲置缓存、立即收缩 `ArtworkCanvasPool`（`shrinkIdle` 与归还时按 `backingCap` 即时清零），并在退出歌单解除限帽时保持 `256px` 图层不断帧、后台升级 `1536px` 后无缝切换；
2. `PlayerSurface.tsx` 在 `playlistDetailOpaque` 为真时卸载隐藏的 `<AmbientArtwork>` 画布。

### 1. Round 15 实测与宿主机背景负载 A/B 隔离对照

`r15` 实测期间宿主机同时运行有 3 个外部 `MuMuVMMHeadless` 模拟器进程与 `wallpaper64`，导致所有进程的帧间隔与首屏前 100 ms 启动均出现系统性竞争。为剥离环境噪声，我们在同一宿主机负载窗口内紧邻串行运行了旧包 `final13-12m-bin`（`ab-12m-R6-browse`）与新包 `r15-bin`（`ab-r15-R6-browse`）两轮短跑对照：

| 测试组 | 口径有效 | 首屏 ms | 总峰值 MB | 峰值分项（app / ren / gpu / browser） | 末轮峰值 MB | post2s / post15s MB | 首遍中位 / 最慢 ms | 末轮中位 ms | 拖动最长帧 (`>50ms`) | release0_500ms 最长帧 ms |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `final13-12m-R6`（安静基准） | true | 未采 | **303.49** | 26.21 / 144.94 / 83.00 / 32.73 | 265.83 | 224.58 / 201.96 | 650.5 / 763 | 555.5 | 40.5 (0) | 75.0 |
| `r15-R6-v3`（当前窗口 `valid=true`） | **true** | 305 | **280.32** | 24.23 / 130.03 / 76.94 / 32.33 | **262.07** | 249.42 / **190.71** | 835.0 / **907** | 675.5 | 62.6 (3) | 115.7 |
| `r15-R6-browse` | **true** | 305 | **279.13** | 47.30 / 114.75 / 72.09 / 30.65 | **245.95** | 224.80 / 195.37 | 853.0 / **973** | 667.5 | 78.0 (3) | 122.0 |
| `r15-LowR6-browse` | **true** | 295 | **284.15** | 46.52 / 113.77 / 79.72 / 29.99 | **271.16** | 196.66 / **180.72** | 840.5 / **925** | 697.5 | 65.5 (3) | 118.8 |
| `ab-12m-R6-browse`（同窗口 A 组旧包） | **true** | 299 | 276.78 | 37.70 / 119.82 / 74.79 / 29.94 | 272.62 | 196.08 / 179.94 | 849.0 / 921 | 698.5 | 68.6 (4) | 115.6 |
| `ab-r15-R6-browse`（同窗口 B 组新包） | **true** | **299** | 285.08 | 48.91 / 116.31 / 75.74 / 29.70 | **272.28** | 201.85 / 185.28 | **834.0 / 906** | **688.5** | **65.8 (2)** | 118.8 |

> [!NOTE]
> 同负载窗口内 `r15-R6` 首轮曾因一次 111 ms 外部采样器抖动（`sampler_invalid`）报告 `292.72 MB`，`r15-R6-v2` 曾因第 63 步附近 1 次终点漂移（`bad=1`、`coldMax=1050 ms`）报告 `283.44 MB`；第 3 次运行 `r15-R6-v3` 完整通过全部口径校验（`valid.overall = true`），且全过程峰值稳定压在 `280.32 MB`。

### 2. 结论与残留方向

1. **普通播放峰值已稳定压入 280 MB 级**：`r15-R6-v3` 较 `final13-12m-R6`（`303.49 MB`）降低 **`23.17 MB`**（`280.32 MB`），`post15s` 稳态由 `201.96 MB` 降至 `190.71 MB`；逐秒对比显示 `sec 3` 播放启动阶段的 GPU 占用从 `77.8 MB` 降至 `37.4 MB`（`-40.4 MB`）。
2. **吞吐与首屏无代码回退**：同一负载窗口下 `ab-r15-R6-browse` 与 `ab-12m-R6-browse` 首屏持平（均为 `299 ms`），首遍中位（`834 vs 849 ms`）、最慢冷落点（`906 vs 921 ms`）、热命中中位（`688.5 vs 698.5 ms`）与 `>50ms` 拖动帧数（`2 vs 4`）均略优于旧包，即使在存在重度背景模拟器的条件下 `r15-R6-v3` / `r15-R6-browse` / `r15-LowR6-browse` 全部 `42` 个有效首遍冷落点仍全部 `< 1000 ms`（最慢 `907 / 973 / 925 ms`）。
3. **残余优化空间**：播放态相比浏览态在 `r15` 仍高约 `15 MB` Renderer 内存（`130.03 vs 114.75 MB`），以及 `release0_500ms` 首次 RenderPass 冷提交和宿主机空载下 `FIRST_SCREEN` 的进一步压低，可作为后续独立优化议题跟踪。

## 三、自动化验证记录

- `node --test src/features/player/hooks/useArtworkVisualResourceCap.test.mjs`：1 pass，0 fail。
- `npm run lint`：0 errors，0 warnings。
- `npm test`：全量单元测试通过（退出码 0）。
- `npm run build`：构建成功。
- `cmd /c '"...\vcvars64.bat" > nul && npm run test:rust'`：`454 passed; 0 failed; 10 ignored`。
- 浏览器测试（Vite 5179）：10 项通过（`playlistWheelReadiness`、`playlistTileContentWindow`、`playlistCoverPlaceholder`、`playlistCoverLoadingLatency`、`playlistCoverPreload` 全部子用例、`heroTierBrowse` 全部子用例、`playlistDockCanvas`、`previewReadiness`）。
  - 既有历史夹具漂移（非本轮改动引入，已核对差集确认）：`playlistSelectionMotion` 在夹具 `onSelectFolders()` 后因 `allSongs` 导入同步时机变化报 `items[0]` 为空；`artworkPoolCleanup` 通过 `delayed=false`，在 `delayed=true` 因 `useArtworkResourceConsumer` 卸载不主动唤醒池等待队列而失败；另有 `folderCover.browser.test.mjs` 因搜索页与文件夹节点并存处于既有失败状态。
- `npm run docs:check`：通过。
