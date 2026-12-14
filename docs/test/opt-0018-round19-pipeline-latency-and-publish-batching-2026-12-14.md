---
doc_id: "TEST-OPT-0018-ROUND19-2026-12-14"
title: "OPT-0018 Round 19 衍生缓存去 fsync、同步命中复用与发布合批将首屏压至 ~202–211 ms（含 r19d 回滚记录）"
doc_type: "test"
status: "done"
owner_agent: "lead"
version_scope: "project"
created: "2026-12-14"
updated: "2026-12-14"
source_documents:
  - "docs/test/opt-0018-round18-layer-release-and-verified-path-reuse-2026-12-14.md"
  - "docs/architecture/playlist-artwork-loading.md"
  - "src-tauri/src/audio/cover_pixels.rs"
  - "src-tauri/src/webview_memory.rs"
  - "src-tauri/src/webview_memory_mode.rs"
  - "src/features/player/services/playlistCoverPathLane.ts"
  - "src/features/player/hooks/usePlaylistMemoryTarget.ts"
  - "src/features/player/hooks/useAudioPlayer.ts"
---

# OPT-0018 Round 19 衍生缓存去 fsync、同步命中复用与发布合批将首屏压至 ~202–211 ms（含 r19d 回滚记录）

## 验收口径与推进目标

沿用 [Round 18](opt-0018-round18-layer-release-and-verified-path-reuse-2026-12-14.md) 隔离 Release 真机口径：`2560 × 1440`、`14` 列、`1807` 首 M3U8 快照，`-CacheSeed cold -Probe light -PreDragMs 3000 -PostIdleMs 15000 -Warmup 2`（低内存 `Laps=2`，普通模式 `Laps=6`），`$env:SPMUSIC_FIRST_SCREEN = '1'`。本轮聚焦 **`FIRST_SCREEN` 稳定 `< 250 ms`**、**拖动零掉帧稳定性** 以及 **冲刺 `~250 MB` 内存峰值前移排查**；临时压测产物位于 `.local-handoff/opt-0018-demand/drag-500mb/round19/`（未纳入仓库提交）。

## 一、全链路拆解诊断

1. **落点格式与冷图构成**：核对 `burst-0-*` 样本确认 `top-0..84` 100% 为顺序编码 `jpeg-SOF0`（0 张渐进式 `SOF2`），`burst-0-91` 含 16 张 PNG，`burst-0-49` 含 81/98 个最大 `95.5 MB` 的 FLAC；冷首解成本主要受源音频抽取 + I/O 落盘 + 前端事件/状态调度叠加影响。
2. **进程内存时间线与 `t ≈ 27.3s` 裁剪悬崖**：对比 `r18c` 与 `r19` 各进程分时样本确认 Chromium `SetMemoryUsageTargetLevel(LOW)` 在歌单打开约 23 秒后（`t ≈ 27.1–27.4s`）触发一次系统级大裁剪，将总工作集骤降约 `120–200 MB`；此前 `MemoryInfra` 分桶显示 `cc` 非瓦片 `image_memory = 102.5 MB`、`blink_gc = 38.4–48.2 MB`、`skia/gpu_resources` 最高 `117.9 MB`。因本轮加速了 `L0 + L1`，`L1` 常在 `t ≈ 26.5s` 系统裁剪触发前先一步完成扫屏，致使短瞬峰更容易落在裁剪前窗口。

## 二、分阶段单变量演进与消融（`r19a` → `r19b` → `r19c`，以及负实验 `r19d` 回滚）

1. **`r19a`（缓存去 `sync_all` + 同步命中宏任务归还）**：
   - 在 [cover_pixels.rs](../../src-tauri/src/audio/cover_pixels.rs) 移除衍生缓存写函数（`write_thumbnail_index`、`write_thumbnail_file`）的 `file.sync_all()`，保留独占临时文件与原子重命名校验，并将 `THUMBNAIL_PENDING_BYTES` 从 `32 MiB` 收紧至 `4 MiB`（`THUMBNAIL_PENDING_FILES = 128`）；
   - 在 [playlistCoverPathLane.ts](../../src/features/player/services/playlistCoverPathLane.ts) 为 `predecodeCoverImage` 增加 `pathLaneResetGeneration`，同步 `complete && naturalWidth > 0` 缓存命中不再经由 `inactiveDocument` 淘汰重建，而以 `setTimeout(..., 0)` 宏任务安全归还 `idlePreloaders`。
   - **实测结果**：`FIRST_SCREEN` 立即从 `270–295 ms` 降至 **`203–243 ms`**，`L0` 冷落点中位从 `749–768 ms` 降至 `603–697 ms`，暖落点压至 **`111–114 ms`**；但因速度加快与高并发窗口重叠，`r19a-R6`（`bad=1`）、`r19a-R6-v2`（`bad=7, maxErrRows=57.9`）与 `r19a-LowR6-browse`（`bad=2`）均出现滚轮落点漂移（`valid=false`）。
2. **`r19b`（全模式闲置 GC + 加载中保护窗）**：
   - 在 [webview_memory.rs](../../src-tauri/src/webview_memory.rs) 与 [webview_memory_mode.rs](../../src-tauri/src/webview_memory_mode.rs) 放开 `collect_idle` 对普通模式的独占限制，使普通模式与低内存模式均可执行 6 秒节流的 `HeapProfiler.collectGarbage`（移除不再使用的 `normal_mode_active`）；
   - 在 [usePlaylistMemoryTarget.ts](../../src/features/player/hooks/usePlaylistMemoryTarget.ts) 维持 `clientHeight * 28`、`420 ms`、`6500 ms` 不变，仅增加 `.playlist-card[data-cover-state="loading"]` 侦测，遇加载中卡片时按 `120 ms` 退避延后 `release_idle_playlist_nodes`（最多 `8` 次）。
   - **实测结果**：落点准确性完全恢复（全部 3 组 `valid=true`，`moveOver50Pct = 0%`），`r19b-R6-browse` 峰值降为 **`283.19 MB`**；但 `r19b-R6`（`301.66 MB`）及 `r19b-LowR6-browse`（`@11.3s` 因宿主突发阶段占用 `app = 54.78 MB` 拉高至 `301.13 MB`）仍徘徊 `301 MB`。
3. **`r19c`（定型保留：播放态发布合批 + 作用域失效）**：
   - 在 [useAudioPlayer.ts](../../src/features/player/hooks/useAudioPlayer.ts) 为歌单视觉发布增加 `pendingPlaylistVisualUpdatesRef` / `pendingPlaylistVisualFrameRef`、`clearPendingPlaylistVisualUpdates` 与 `flushPendingPlaylistVisualUpdates`：在 `>= 64` 密集视口按 `rAF` 或每 `12` 条合并提交普通列表发布（`forcePixels`、`firstId`、`currentId` 与小视口保持即时直出），淘汰/错误回退改为按精确 `changedTrackIds` 通知订阅者。
   - **实测结果**：`r19c-R6-browse` 创本轮浏览最优（`282.91 MB`、`FS = 202 ms`、`moveOver50Pct = 0%`），`r19c-LowR6-browse` 稳定 **`288.93 MB`**（`FS = 211 ms`、`moveOver50Pct = 0%`），`r19c-R6`（慢宿主轮次）`286.96 MB`，`r19c-R6-v2`（全速复测）`FS = 202 ms`、`warm = 113 ms`、`moveOver50Pct = 0%`，但 `L1` 结束前仍触发 `302.35 MB` 瞬峰（`@18.2s` `r151.15 / g83.11 / a21.00`）。
4. **`r19d`（Stage 4 负实验 — 已按纪律彻底回滚）**：
   - 曾在 `PlayerSurface.tsx`、`useArtworkVisualResource.ts` 与 `useArtworkVisualResourceCap.test.mjs` 试探歌单开启期间对非冻结舞台停靠区画布同步执行 `1536 -> 256` 在用后备存储降缩。
   - 真机连续两轮证明再生/重上传反而推高 Chromium GPU 纹理抖动：`r19d-R6 = 301.58 MB`、`r19d-R6-v2 = 308.83 MB`（`gpu` 升至 **`92.25 MB`**，`r19c-R6-v2` 为 `83.11 MB`）。已通过 `git checkout --` 彻底回滚上述 3 个文件至干净 `r19c`。

## 三、全矩阵实测汇总

| 测试组 | 口径有效 | 首屏 ms | 总峰值 MB | 峰值分项（app / ren / gpu） | `post2s / post15s` MB | `L0` 冷中位 / 最慢 ms | 全暖中位 ms (`末圈 ms`) | 拖动 `>50ms`% (`P95 ms`) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `r18c-R6-browse`（基线） | true | 212 | 287.20 | 26.52 / 136.94 / 77.44 | 215.84 / 185.83 | 688 / 867 | 121 (`L5=115`) | 0.17% (`25.0`) |
| `r18c-R6`（基线） | true | 270 | 299.51 | 27.93 / 146.69 / 78.14 | 236.54 / 201.70 | 768 / 859 | 117 (`L5=112`) | 0.09% (`28.1`) |
| `r18c-R6-v2`（基线复测） | true | 295 | 286.60 | 27.80 / 135.69 / 75.08 | 243.93 / 202.00 | 749 / 850 | 170 (`L5=171`) | 0.11% (`34.4`) |
| `r18c-LowR6-browse`（基线） | true | 222 | 290.14 | 23.23 / 134.84 / 86.28 | 166.42 / 162.87 | 718 / 806 | 157 (`L1=157`) | 0% (`28.1`) |
| `r19a-R6-browse` | true | 213 | 286.07 | 23.08 / 136.73 / 79.61 | 209.58 / 184.46 | 697 / 769 | 113 (`L5=116`) | 0.07% (`21.8`) |
| `r19a-R6` | **false** (`bad=1`) | 208 | 295.86 | 20.36 / 147.59 / 80.36 | 241.46 / 200.52 | 660 / 779 | 111 (`L5=111`) | 0% (`21.9`) |
| `r19a-R6-v2` | **false** (`bad=7`) | 243 | 305.95 | 25.85 / 143.65 / 88.73 | 236.60 / 198.70 | 603 / 787 | 111 (`L5=116`) | 0% (`21.9`) |
| `r19a-LowR6-browse` | **false** (`bad=2`) | 203 | 296.40 | 23.88 / 134.95 / 91.04 | 106.75 / 128.97 | 631 / 790 | 114 (`L1=114`) | 0.21% (`24.9`) |
| `r19b-R6-browse` | true | 215 | 283.19 | 39.16 / 121.63 / 77.89 | 207.84 / 183.73 | 669 / 766 | 111 (`L5=111`) | **0% (`21.8`)** |
| `r19b-R6` | true | 210 | 301.66 | 24.03 / 151.75 / 79.09 | 247.00 / 190.24 | 679 / 755 | 111 (`L5=115`) | **0% (`21.9`)** |
| `r19b-LowR6-browse` | true | 207 | 301.13 | 54.78 / 116.14 / 85.65 | 109.38 / 134.47 | 678 / 785 | 112 (`L1=112`) | **0% (`21.9`)** |
| **`r19c-R6-browse`（定型）** | **true** | **202** | **282.91** | 22.27 / 132.72 / 82.33 | 215.43 / 179.00 | **669 / 790** | **111 (`L5=113`)** | **0% (`21.9`)** |
| **`r19c-R6`（定型・慢宿主轮）** | **true** | **206** | 286.96 | 42.86 / 120.65 / 76.71 | 243.52 / 216.66 | 761 / 921 | 173 (`L5=173`) | 0.37% (`37.5`) |
| **`r19c-R6-v2`（定型・全速复测）** | **true** | **202** | **302.35** | 21.00 / 151.15 / 83.11 | 255.68 / 190.73 | **685 / 810** | **113 (`L5=112`)** | **0% (`21.9`)** |
| **`r19c-LowR6-browse`（定型）** | **true** | **211** | **288.93** | 28.61 / 130.81 / 84.28 | 135.72 / 134.94 | 685 / 837 | **114 (`L1=114`)** | **0% (`22.0`)** |
| `r19d-R6`（已回滚） | true | 244 | 301.58 | 24.51 / 146.41 / 82.93 | 248.38 / 196.12 | 663 / 782 | 111 (`L5=109`) | 0% (`21.9`) |
| `r19d-R6-v2`（已回滚） | true | 208 | **308.83** | 17.80 / 152.02 / **92.25** | 243.77 / 197.53 | 670 / 789 | 113 (`L5=115`) | 0% (`21.9`) |
| `r19d-R6-browse`（已回滚） | true | 210 | 286.34 | 28.18 / 134.01 / 78.64 | 216.83 / 185.72 | 647 / 771 | 111 (`L5=112`) | 0% (`21.9`) |
| `r19d-LowR6-browse`（已回滚） | true | 210 | 286.18 | 16.17 / 138.05 / 85.69 | 146.73 / 143.11 | 693 / 772 | 125 (`L1=125`) | 0% (`22.0`) |

## 四、结论与 Round 20 目标方向

1. **稳定达标项**：干净的 `r19c` 定型版将播放态与浏览态 `FIRST_SCREEN` 从 Round 18 的 `212–295 ms` 全数压进 **`202–211 ms`**（稳定 `< 250 ms`），暖落点全数落在 **`111–173 ms`**，`L0` 最快中位 `669 ms`，全速轮拖动 `>50 ms` 掉帧降至 **`0%`**（`moveP95 ≈ 21.9–22.0 ms`，`relMax = 71.9–90.7 ms`），浏览态稳态峰值压到 **`282.91 MB`**（`R6-browse`）与 **`288.93 MB`**（`LowR6-browse`，`post15s = 134.94 MB`）。
2. **诚实余项与 Round 20 主攻方向**：`r19c-R6-v2` 在 `t = 18.2s` 仍触及 **`302.35 MB`**（`ren = 151.15 MB`、`gpu = 83.11 MB`），且均出现在 `t ≈ 27.3s` Chromium `SetMemoryUsageTargetLevel(LOW)` 大裁剪之前。Round 20 若继续向 **`<= 250 MB`** 推进，必须集中攻关 `t = 4s → 27.3s` 裁剪前窗口内的 `cc/image_memory` 与 GPU 纹理驻留峰。

## 五、回滚后干净 `r19c` 自动化验证记录

- `npm run lint`：通过（0 errors，0 warnings）。
- `npm test`：通过（全量前端单元测试，含 [playlistCoverPathLane.test.mjs](../../src/features/player/services/playlistCoverPathLane.test.mjs) 新增同步缓存命中归还与世代失效保护用例）。
- `npm run build`：通过（`vite v8.1.3`，`43.47s`）。
- `npm run test:rust`（MSVC 环境）：`457 passed; 0 failed; 10 ignored`。
- 浏览器测试（Vite 5179）：8 组核心测试全部通过（共 `10 pass; 0 fail`：`playlistWheelReadiness`、`playlistTileContentWindow`、`playlistCoverPlaceholder`、`playlistCoverLoadingLatency`、`playlistCoverPreload` 12 条子用例、`heroTierBrowse` 3 条子用例、`playlistDockCanvas`、`previewReadiness`）。
- `npm run docs:check`：通过（0 issues）。
