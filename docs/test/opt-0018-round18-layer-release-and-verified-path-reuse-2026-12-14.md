---
doc_id: "TEST-OPT-0018-ROUND18-2026-12-14"
title: "OPT-0018 Round 18 被遮挡合成层负实验回滚与 256px 路径复用将暖落点压至 ~115–170 ms"
doc_type: "test"
status: "done"
owner_agent: "lead"
version_scope: "project"
created: "2026-12-14"
updated: "2026-12-14"
source_documents:
  - "docs/test/opt-0018-round17-large-png-streaming-and-playback-landing-2026-12-14.md"
  - "docs/architecture/playlist-artwork-loading.md"
  - "src/features/player/services/playlistCoverPathLane.ts"
  - "src/features/player/hooks/useLibraryArtwork.ts"
  - "src/features/player/hooks/useAudioPlayer.ts"
---

# OPT-0018 Round 18 被遮挡合成层负实验回滚与 256px 路径复用将暖落点压至 ~115–170 ms

## 验收口径与推进目标

沿用 [Round 17](opt-0018-round17-large-png-streaming-and-playback-landing-2026-12-14.md) 隔离 Release 真机口令：`2560 × 1440`、`14` 列、`1807` 首 M3U8 快照，`-CacheSeed cold -Probe light -PreDragMs 3000 -PostIdleMs 15000 -Warmup 2`（低内存 `Laps=2`，普通模式 `Laps=6`），`SPMUSIC_FIRST_SCREEN=1`。本轮针对下一阶段 **`~250 ms` 落点与 `~250 MB` 内存** 探索目标先做全链路分解，再分两阶段单变量验证：临时产物位于 `.local-handoff/opt-0018-demand/drag-500mb/round18/`（未纳入仓库提交）。

## 一、全链路分解与负实验排查（Stage 1 `r18a` 回滚）

### 1. 内存与延迟拆解结论

- 解析 `round14` 历史 Chromium `MemoryInfra` 快照与 `r17b` 分段曲线证实：拖拽期间 V8 `jsHeap` 几乎不增长（`20–26 MB`），渲染器侧主力占用来自分配器的 `cc/image_memory`（`96.8–97.7 MiB`）、`cc/tile_memory`（`53.6–89.1 MiB`）、`malloc`（`75.3–76.7 MiB`）与 `blink_gc` 滞留（`R6` `35.1 MiB`，活跃对象仅 `10.9 MiB`）。
- 延迟方面，`FIRST_SCREEN` 已证明含 160 ms 淡入动画的 84 卡片首屏可稳定落在 `212–231 ms`，而暖落点仍耗 `556–578 ms` 的主因是离屏驱逐后仅百字节的已校验文件路径也被一并丢弃，导致每次回访重走 84–120 次受限宽 `12` 的 Tauri `audio_load_track_thumbnail_path` IPC 阶梯（仅 IPC 与调度队列即耗 `~300–400 ms`）。

### 2. Stage 1 负实验（`r18a`：取消被遮挡舞台 `will-change` 导致拖动掉帧）

曾在 [shell.css](../../src/features/player/styles/player/shell.css) 尝试在 `.player-shell[data-playlist-detail-settled="true"]` 期间将后台被遮挡的 `.track-card-plane` / `.track-card-content` 改为 `will-change: auto`，并取消 `.track-card-category-boundary-pill` 的 `backdrop-filter`。虽然确实压低了刚开歌单的 GPU（`74.7 → 47.7 MB`）与 `r18a-R6-browse` 峰值（`276.15 MB`），但 3 组实测均触发明显卡顿；紧邻同负载窗口对照冻结基线 `r17b-bin`（`ab-r17b-LowR6-browse`）立即证实卡顿由 CSS 改动本身诱发（Chromium 合成层压缩/重栅格化）：

- `r18a-LowR6-browse`：`FIRST_SCREEN = 308 ms`、`moveP95 = 37.5 ms`、`moveOver50Pct = 0.64%`、`L0/L1` 分别升至 `815 / 698 ms`。
- 紧邻对照 `ab-r17b-LowR6-browse`：`FIRST_SCREEN = 226 ms`、`moveP95 = 25.0 ms`、`moveOver50Pct = 0%`、`L0/L1` 为 `701 / 580 ms`。

按实证纪律彻底 `git checkout -- src/features/player/styles/player/shell.css` 回滚 Stage 1。

## 二、Stage 2 演进（`r18b` → `r18b2` → `r18c`）

### 1. 路径复用与池容量实验对比

1. **`r18b` 初版**：在 [playlistCoverPathLane.ts](../../src/features/player/services/playlistCoverPathLane.ts) 新增会话级有界 LRU `verifiedTrackPaths`（上限 `4096` 项纯 `{ src, width, height, encodedBytes }`）与 `invalidateVerifiedTrackThumbnailPath`，在 [useLibraryArtwork.ts](../../src/features/player/hooks/useLibraryArtwork.ts) 和 [useAudioPlayer.ts](../../src/features/player/hooks/useAudioPlayer.ts) 分别以 `${key}\u0000${revision}\u0000256` 与 `${scope}\u0000${sourcePath}\u0000${revision}\u0000256` 关联复用（注意避开在 `useLibraryArtwork` 调度路径再次调用 `artworkIdentity` 以免重复递增 `rowIdentities`），并将 `idlePreloaders` 复用池上限由 `12` 升至 `24`。
   - **实测表现**：暖落点由 `556–578 ms` 断崖降至 **`117 ms`**（`L1–L5` 中位 **`114–158 ms`**）；但因 `L1` 在 `~3.5s` 内高速连续扫过 14 站、叠加 WebView2 `t=26s` 裁减窗口尚未触发，`r18b-R6-browse` 与 `r18b-LowR6-browse` 峰值分别抬升至 `295.88 MB` / `293.18 MB`。
2. **`r18b2` 消融**：将 [useLibraryArtwork.ts](../../src/features/player/hooks/useLibraryArtwork.ts) 在密集视口（`detailVisiblePaths.size >= 64`）下的 `residentFloor` 从 `80` 降为 `0`，同时曾把 `idlePreloaders` 池压回 `12`。
   - **实测发现**：浏览态成功降回 **`281.05 MB`**（`R6-browse`）与 **`282.52 MB`**（`LowR6-browse`）；但因 `ownerLimit` 最高达 `14`（`12 + 2`），`12` 上限池在每波 14 并发时溢出 2 个 `HTMLImageElement` 并反复通过 `inactiveDocument.adoptNode` 销毁与新建，推高 `blink_gc` 与主线程开销，使 `r18b2-R6` 与 `r18b2-R6-v2` 峰值反升至 **`303.08 MB` / `306.37 MB`**、暖落点回弹 `+45 ms`（`161–167 ms`）。
3. **`r18c` 定型版**：保留 `verifiedTrackPaths`（`4096`）、`residentFloor = 0`（密集视口）并**将 `idlePreloaders` 复用池恢复为 `24`**。

### 2. 全矩阵实测汇总

| 测试组 | 口径有效 | 首屏 ms | 总峰值 MB | 峰值分项（app / ren / gpu） | `post2s / post15s` MB | `L0` 冷中位 / 最慢 ms | `L1` 暖中位 ms | 全暖中位 (`L1..L5`) ms | 拖动 `>50ms`% (`P95 ms`) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `r17b-R6`（上轮基线） | true | 218 | 291.66 | 44.06 / 126.26 / 75.94 | 245.5 / 192.7 | 726 / 813 | 559 | 570 | 0.08% (`25.0`) |
| `r17b-R6-v2`（上轮基线） | true | 212 | 293.26 | 23.97 / 142.50 / 79.27 | 247.5 / 200.1 | 692 / 848 | 575 | 568 | 0% (`25.0`) |
| `r17b-R6-browse` | true | 217 | 285.18 | 24.81 / 129.73 / 84.29 | 233.1 / 192.2 | 723 / 791 | 554 | 561 | 0.08% (`22.0`) |
| `r17b-LowR6-browse` | true | 231 | 281.37 | 37.01 / 118.60 / 80.79 | 187.6 / 184.1 | 716 / 770 | 556 | 556 | 0.24% (`25.2`) |
| `r18a-R6-browse`（回滚） | true | 298 | 276.15 | 41.21 / 115.52 / 74.82 | 202.4 / 180.9 | 833 / 942 | 666 | 659 | **0.43% (`37.4`)** |
| `ab-r17b-LowR6-browse` | true | 226 | 291.23 | 48.29 / 118.44 / 80.51 | 195.2 / 186.4 | 701 / 762 | 580 | 580 | 0% (`25.0`) |
| `r18b-R6` | true | 252 | 294.13 | 26.07 / 138.78 / 81.19 | 234.6 / 195.6 | 763 / 887 | **157** | **117** | **0% (`25.1`)** |
| `r18b-R6-browse` | true | 265 | 295.88 | 25.35 / 139.40 / 83.91 | 212.3 / 181.5 | 710 / 786 | **123** | **117** | **0% (`25.0`)** |
| `r18b2-R6`（池 12） | true | 280 | **303.08** | 25.49 / 147.98 / 82.11 | 239.4 / 200.3 | 737 / 820 | 167 | 162 | 0.19% (`31.2`) |
| `r18b2-R6-v2`（池 12） | true | 222 | **306.37** | 26.78 / 145.42 / 86.82 | 237.4 / 201.1 | 708 / 823 | 165 | 161 | 0% (`28.1`) |
| `r18b2-R6-browse`（池 12） | true | 294 | **281.05** | 27.70 / 127.05 / 79.75 | 196.2 / 172.0 | 768 / 872 | 166 | 155 | 0.18% (`28.2`) |
| `r18b2-LowR6-browse`（池 12） | true | 273 | **282.52** | 21.35 / 129.97 / 85.29 | 173.0 / 164.3 | 722 / 794 | 163 | 163 | 0.92% (`31.4`) |
| **`r18c-R6`（定型）** | **true** | 270 | **299.51** | 27.93 / 146.69 / 78.14 | 236.5 / 201.7 | 768 / 859 | **159** | **117**（L5 **112**） | 0.09% (`28.1`) |
| **`r18c-R6-v2`（定型复测）** | **true** | 295 | **286.60** | 27.80 / 135.69 / 75.08 | 243.9 / 202.0 | 749 / 850 | **168** | **170** | 0.11% (`34.4`) |
| **`r18c-R6-browse`（定型）** | **true** | **212** | **287.20** | 26.52 / 136.94 / 77.44 | 215.8 / 185.8 | **688** / 867 | **120** | **121**（L5 **115**） | 0.17% (`25.0`) |
| **`r18c-LowR6-browse`（定型）** | **true** | **222** | **290.14** | 23.23 / 134.84 / 86.28 | **166.4 / 162.9** | 718 / 806 | **157** | **157** | **0% (`28.1`)** |

> 备注：表中 `FIRST_SCREEN` 来自各次运行控制台输出与 `drive.json`；`r18c` 在 WebView2 `t=26s` 低内存目标回收触发之后，第 2–5 圈全速回访工作集长期维持在 **`210.6–267.5 MB`**（`r18c-R6` `L2–L5` 峰值分别为 `246.5 / 259.9 / 262.2 / 267.5 MB`，`r18c-R6-browse` `L2–L5` 分别为 `210.6 / 237.4 / 239.8 / 246.6 MB`，低内存 `post15s` 稳态低至 **`162.87 MB`**）。

### 结论与物理边界分析

1. **回访暖落点直接击穿 `<= 250 ms` 目标（实测 `112–170 ms`）**：`r18c` 全部 4 组完整压测均为 `valid.overall = true`（`maxLandingErrRows < 0.1`），暖落点较 Round 17（`556–579 ms`）提速 **3.3–5.0 倍**（净省 `400–460 ms`），在保留全部 `160 ms` 淡入与视觉效果的前提下把整场 6 圈 84 次手势总耗时从 `~1m47s` 缩短至 `~1m20s`，拖动掉帧 `0%–0.17%`。
2. **诚实余项（冲击 `250 MB` 峰值与 `250 ms` 首次冷落点的客观屏障）**：
   - **`250 ms` 首次冷落点 (`L0`: `688–768 ms`)**：首遍每一站有 84 张未曾生成的 256 px 封面必须现场从 FLAC/MP3 音频抽图解码并做 Lanczos 缩放落盘（受限于原生 `12 MiB` 源帧配额与前端 `160 ms` 淡入动画下限），在零预缓存条件下无法绕开纯首解耗时。
   - **`250 MB` 全程硬峰值（当前 `L1` 峰值 `286.6–299.51 MB`，而 `L2–L5` 稳态已在 `210–267 MB`）**：全过程唯一超过 `270 MB` 的区间均集中在 `t=18..25s`（`L1` 高速连跳 14 站、且 WebView2 尚未触发 `t=26s` 系统低目标裁剪之前），主因是 `r18c` 首圈后仅 `3.5s` 便横扫 14 站、叠加 `renderer`（`135–147 MB`）与 `gpu`（`75–86 MB`）Chromium 自身解码/瓦片缓存回收滞后；其中 `r18c-R6` 首轮触及 `299.51 MB` 接近 `300 MB` 红线。下一轮若继续冲刺 `<= 250 MB` 峰值，需重点治理 **Windows WebView2 低内存目标在快速跳站窗口的更早裁剪时机与 Blink/CC 纹理缓存上限**。

## 三、自动化验证记录

- `npm run lint`：0 errors，0 warnings。
- `npm test`：全量前端单元测试通过（含 [playlistCoverPathLane.test.mjs](../../src/features/player/services/playlistCoverPathLane.test.mjs) 新增路径复用/失效/自愈用例）。
- `npm run build`：通过（`vite 8.1.3`，`53.67s`）。
- `npm run test:rust`（MSVC 环境）：`457 passed; 0 failed; 10 ignored`。
- 浏览器测试（Vite 5179）：8 组核心测试 **`10 pass; 0 fail`**（`playlistWheelReadiness`、`playlistTileContentWindow`、`playlistCoverPlaceholder`、`playlistCoverLoadingLatency`、`playlistCoverPreload` 全部 12 条子用例、`heroTierBrowse`、`playlistDockCanvas`、`previewReadiness`）。
- `npm run docs:check`：通过（0 issues）。
