---
doc_id: "TEST-OPT-0018-ROUND17-2026-12-14"
title: "OPT-0018 Round 17 大图 PNG 全覆盖流式预降采样与播放态落点并发对齐"
doc_type: "test"
status: "done"
owner_agent: "lead"
version_scope: "project"
created: "2026-12-14"
updated: "2026-12-14"
source_documents:
  - "docs/test/opt-0018-round16-fallback-pinning-and-path-cache-ablation-2026-12-14.md"
  - "docs/architecture/playlist-artwork-loading.md"
  - "src-tauri/src/audio/cover_pixels/playlist_resize.rs"
  - "src-tauri/src/audio/cover_pixels.rs"
  - "src/features/player/hooks/useAudioPlayer.ts"
---

# OPT-0018 Round 17 大图 PNG 全覆盖流式预降采样与播放态落点并发对齐

## 验收口径与背景

沿用 [Round 16](opt-0018-round16-fallback-pinning-and-path-cache-ablation-2026-12-14.md) 隔离 Release 真机口径：`2560 × 1440`、`14` 列、`1807` 首 M3U8 快照，`-CacheSeed cold -Probe light -PreDragMs 3000 -PostIdleMs 15000 -Warmup 2`（低内存 `Laps=2`，普通模式 `Laps=6`），`SPMUSIC_FIRST_SCREEN=1`。全部临时压测与冻结二进制位于 `.local-handoff/opt-0018-demand/drag-500mb/round17/`（不纳入仓库提交）。

## 一、高峰值站点素材与调用链实证排查

针对 Round 16 期间 Rust `app` 进程峰值达 `47.26–52.05 MB` 的高耗站（`burst-0-56` / `63` / `70` / `77` / `84` / `91`），逐一扫描基准曲库 1807 首内嵌封面字节头：

- **JPEG 末尾与渐进编码排查**：`>= 1024px` 缺乏 `FF D9` 尾标记的 JPEG 为 **`0` 首**，`>= 4 MiB` 的渐进式 JPEG（`SOF2`）为 **`0` 首**，确认 `native_scaled_jpeg` 无尾部零填充漏检。
- **PNG 尺寸与像素门槛缺口**：高尖峰站点集中分布多张 `1024..2047px` 静态 PNG——含 `burst-0-77`/`84`/`91` 中的 **6 张 `2000×2000 RGBA8`（`15.3 MiB` 解码帧）**、`1500×1500 RGBA8`（`8.6 MiB`）、`1500×1500 RGB8`（`6.4 MiB`），以及 **`1417×1417` / `1425×1425` / `1440×1440 RGBA8`（`7.66–7.91 MiB`）**。此前：
  1. `playlist_pre_dimensions` 要求 `target * 4 * 2`（`>= 2048px`），使 `1024..2047px` PNG 全部跳过流式缩图；
  2. `reduce_rgba_png` 仅支持 `RGBA8` 与整除尺寸（且 `decode_image` 仅对 `>= 8 MiB` 解码帧触发），导致上述 `6.4–15.3 MiB` 静态 PNG 退回 `DynamicImage::from_decoder` 整帧分配后再缩放。
- **播放态与浏览态并发不对称**：[useAudioPlayer.ts](../../src/features/player/hooks/useAudioPlayer.ts) 在播放详情落点阶段仍把 `effectiveWidth` 上限限制在 `Math.min(width, 6)` 且未传递 `openingTile: 'viewport'`，而 [useLibraryArtwork.ts](../../src/features/player/hooks/useLibraryArtwork.ts) 在 `visible >= 64` 落点已采用 `openingPathLimit(width, 'viewport')`（12 并发）。

## 二、分层改动与消融对比

### 1. 杠杆一演进（`r17a` → `r17a2`）：流式 PNG 覆盖 4 MiB 与奇数边界

- **`r17a` 初版**：在 [playlist_resize.rs](../../src-tauri/src/audio/cover_pixels/playlist_resize.rs) 将 `reduce_rgba_png` 泛化为 `reduce_png_blocks<const CHANNELS: usize>` + `reduce_png`（支持 `RGBA8` 与 `RGB8`），并在 [cover_pixels.rs](../../src-tauri/src/audio/cover_pixels.rs) 增加 `playlist_streaming_png_pre_dimensions`（仅 `max_edge <= 256` 且偶数尺寸 `>= 2× target`），同时在中途释放多余 `FrameBudget`。`r17a-R6` 将全过程 `maxApp` 从 `47.26–47.86 MB` 压到 **`40.98 MB`**，但 `1425×1425`（奇数、`7.74 MiB < 8 MiB`）等封面与提前释放锁仍导致 `burst-0-91` 出现 `40.98 MB` 尖峰。
- **`r17a2` 完善版**：
  - 将 `reduce_png_blocks` 改写为支持 `div_ceil` 尾行/尾像素变宽块的整数均值（精确倍数输入与原 `thumbnail_exact` 逐字节一致，奇数尺寸无裁切）；
  - 将触发门槛由 `8 MiB` 放宽至 `STREAMING_PNG_MIN_BYTES = 4 MiB` 且取消偶数整除限制，并移除流式分支内过早调用的 `guard.reduce_to(...)` 以保留 `FrameBudget` 独占至最终缩放结束。
  - `r17a2-R6` 单变量实测：全过程 `maxApp` 降至 **`38.33 MB`**，整机总峰值降至 **`286.80 MB`**（峰值瞬间 `app` 仅 **`23.40 MB`**）；但 4–8 MiB 互斥串行后 `R6` 首遍中位偏慢至 `780 ms`（最慢 `906 ms`）。

### 2. 杠杆二（`r17b`）：`useAudioPlayer` 密集落点并发对齐

- 在 [useAudioPlayer.ts](../../src/features/player/hooks/useAudioPlayer.ts) 引入 `openingPathLimit`，在 `detailOpen && width >= 4 && !scrollingFast && requiredIds.size >= 64` 时将可见必要请求的并发上限对齐到 `openingPathLimit(width, 'viewport')`（12 并发），并对优先级-1 的 256 px 非强制路径请求标记 `openingTile: 'viewport'`；后台预取、快拖与 `<= 6` 小宽端限制保持不变。
- 在 [playerArtworkRecovery.test.mjs](../../src/features/player/hooks/playerArtworkRecovery.test.mjs) 补充单元回归用例，验证 12 并发与 `openingTile: 'viewport'` 透传。

## 三、Round 16 与 Round 17 实测汇总表

> 注：全程未篡改或放松任何分析器/测试断言；`r17a`/`r17a2` 阶段因宿主机后台进程（`MuMuVMMHeadless` 与 `wallpaper64`）抢占出现 1–4 处 CDP 拖拽终点断触（`r17a-LowR6-browse` 与一次 `r16-clean` 对照均出现环境拖拽丢步），而定型包 `r17b` 的全部 4 组基准（`R6`×2、`R6-browse`、`LowR6-browse`）均完整通过 `valid.overall = true`。

| 测试组 | 有效口径 | 首屏 ms | 总峰值 MB | 峰值分项（app / ren / gpu） | 全程 maxApp MB | 首遍中位 / 最慢 ms | 末轮暖中位 ms | 拖动 `>50ms` 占比% (P95 / P99 ms) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `r16-clean-R6`（旧基线） | false (`bad=3`) | 220 | 292.57 | 47.26 / 121.83 / 77.90 | 47.26 | 733 / 816 | 588 | — |
| `r16-clean-R6-v2`（旧基线） | false (`bad=2`) | 215 | 298.11 | 47.86 / 128.03 / 75.63 | 47.86 | 710 / 825 | 584 | — |
| `r16-clean-LowR6-browse`（旧基线） | **true** | 216 | 285.43 | 44.19 / 114.63 / 81.52 | 44.59 | 740 / 865 | 579 | — |
| `r17a-R6`（PNG 偶数 `>=8M`） | false (`bad=2`) | 220 | 294.27 | 40.98 / 130.63 / 76.40 | 40.98 | 745 / 860 | 595 | 0% (`28.1 / 34.3`) |
| `r17a-R6-browse` | false (`bad=4`) | 215 | 296.39 | 40.28 / 126.69 / 83.17 | 41.01 | 760 / 887 | 574 | 0% (`25.0 / 31.3`) |
| `r17a2-R6`（PNG 全尺寸 `>=4M`） | false (`bad=1`) | 274 | **286.80** | **23.40** / 139.28 / 76.84 | **38.33** | 780 / 906 | 585 | 0.09% (`28.2 / 34.5`) |
| **`r17b-R6`（`r17a2` + 并发对齐）** | **true** | **218** | **291.66** | 44.06 / 126.26 / 75.94 | 44.06 | **726 / 813** | **570** | 0.08% (`25.0 / 34.2`) |
| **`r17b-R6-v2`（复测）** | **true** | **212** | **293.26** | **23.97** / 142.50 / 79.27 | **39.90** | **692 / 848** | **568** | **0%** (`25.0 / 31.1`) |
| **`r17b-R6-browse`** | **true** | **217** | **285.18** | **24.81** / 129.73 / 84.29 | **38.87** | **723 / 791** | **561** | 0.08% (`22.0 / 28.2`) |
| **`r17b-LowR6-browse`** | **true** | **231** | **281.37** | **37.01** / 118.60 / 80.79 | **37.01** | **716 / 770** | **556** | 0.24% (`25.2 / 34.3`) |

> 备注：表中 `r17b` 首屏耗时直接来自 `run-single.ps1` 标准输出 `FIRST_SCREEN` 日志与各次 `drive.json`；`r16-clean` 的首屏记录来自 [Round 16 报告](opt-0018-round16-fallback-pinning-and-path-cache-ablation-2026-12-14.md)。

### 结论与保留判定

1. **两个杠杆均通过准入门槛并保留**：
   - 对比 `r16-clean`，`r17b` 在 **低内存浏览（`LowR6-browse`）** 总峰值由 `285.43 MB` 降至 **`281.37 MB`**（`maxApp 44.59 → 37.01 MB`），冷落点中位 `740 → 716 ms`、最慢 `865 → 770 ms`（`-95 ms`）、暖中位 `579 → 556 ms`；
   - **普通浏览（`R6-browse`）** 总峰值 `285.18 MB`（`maxApp 38.87 MB`），首屏 `217 ms`，冷落点全 `< 800 ms`（最慢 `791 ms`）；
   - **普通播放（`R6`×2，均 `valid=true`）** 峰值收敛到 **`291.66 / 293.26 MB`**（稳定低于 `300 MB` 上限，且消除了 Round 16 最高 `298.11 MB` 的边缘逼近），首屏 **`212–218 ms`**（远低于 `250 ms` 目标），冷/暖落点中位 **`692–726 ms / 568–570 ms`**，彻底抹平了播放态相对浏览态（`723 ms / 561 ms`）的 `+35–43 ms` 滞后。
2. **诚实余项**：普通播放模式下两轮峰值 `291.66–293.26 MB` 距离长期 `<= 280 MB` 探索目标仍有约 `12–13 MB` 差距，其决定因素不再是 `app` PNG 尖峰（峰值时刻 `app` 在 `r17b-R6-v2` 与 `r17b-R6-browse` 仅占 `23.97–24.81 MB`），而是 `renderer` 播放态工作集（`126.26–142.50 MB`，最高瞬时 `155.69 MB`）与 `gpu` 纹理驻留（`75.94–79.27 MB`）；另外 `r17b-R6` 偶发一拍非 PNG 并行 `lofty`/WIC 解码将 `app` 推至 `44.06 MB`。

## 四、自动化验证记录

- `npm run lint`：0 errors，0 warnings。
- `npm test`：全量前端单元测试通过（含 `playerArtworkRecovery.test.mjs` 18/18 通过）。
- `npm run build`：通过（`vite 8.1.3`，`51.78s`）。
- `npm run test:rust`（MSVC 环境）：`457 passed; 0 failed; 10 ignored`（含 `streaming_rgb_png_matches_thumbnail_exact`、`streaming_png_handles_odd_dimensions_without_cropping` 与 `playlist_streaming_png_pre_reduction_covers_2000px_and_1500px_tiles`）。
- 浏览器回归测试（Vite 5179）：8 组核心测试 **`10 pass; 0 fail`**（`playlistWheelReadiness`、`playlistTileContentWindow`、`playlistCoverPlaceholder`、`playlistCoverLoadingLatency`、`playlistCoverPreload`、`heroTierBrowse`、`playlistDockCanvas`、`previewReadiness`）。
- `npm run docs:check`：通过（0 issues）。
