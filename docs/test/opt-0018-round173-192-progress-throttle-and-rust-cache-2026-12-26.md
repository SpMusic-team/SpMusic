---
doc_id: "TEST-OPT-0018-R173-192-2026-12-26"
title: "OPT-0018 第 173 至 192 轮进度条隐藏停刷、Rust 索引与缓存冷路径优化及 320 Hz 终测"
doc_type: "test"
status: "done"
owner_agent: "lead"
version_scope: "v0.2"
created: "2026-12-26"
updated: "2026-12-26"
source_documents:
  - "docs/test/opt-0018-round165-172-row-layer-dock-raster-2026-12-26.md"
  - "src/features/player/components/ControlDock.tsx"
  - "src/features/player/components/PlaylistPlaybackDock.tsx"
  - "src/features/player/styles/player/playlist-panel.css"
  - "src-tauri/src/audio/cover_pixels.rs"
  - "tools/drag-memory-500mb/summarize-cpu.mjs"
---

# OPT-0018 第 173 至 192 轮进度条隐藏停刷、Rust 索引与缓存冷路径优化及 320 Hz 终测

## 范围与统一口径

接续第 165–172 轮基线 `75f5413`（分支 `feature/opt-0018-round66-cold500`，未修改、未合并或推送 `develop` 的 `5c8a5a4`），围绕 `round169/trace-r168` 解剖出的高频重绘与 Rust 冷圈文件系统开销，完成第 173–192 轮实证优化、全量回归、`320 Hz` 串行终测及 100% JPEG 4:4:4 审计。

- 压测配置：隔离 Release 包 `spmusic_bench.exe`，网易-我喜欢歌单（1,809 首），`2560×1440`，14 列，主屏 **`320 Hz`**（`frames.refreshRateHz = 320`），冷缓存（`-CacheSeed cold -Probe light -SampleCpu -PreDragMs 3000 -PostIdleMs 15000`），`R6` 均开启 `-ShiftTargets`，开启 `SPMUSIC_FIRST_SCREEN=1`。
- 指标口径：
  - CPU 峰值：统一由 `tools/drag-memory-500mb/summarize-cpu.mjs` 计算右对齐约 1 秒窗口代理峰值（20 逻辑线程归一化，未直接录制任务管理器）；
  - **整场 CPU 总秒数**（本批新增辅助核验）：直接对 `cpu.csv` 按角色计算 `max(cpuMs) - min(cpuMs)` 折算秒数，避免 `PreDragMs` 或单秒窗口漂移误导判断；
  - 内存：进程组私有工作集（十进制 MB）；账本见 `.local-handoff/opt-0018-demand/drag-500mb/r173-ledger.jsonl`。
- 画质与产品不变量：保留 JPEG 4:4:4（`11/11/11`，`-j2.jpg`）、256 px 缩略图、圆角、阴影、脉冲占位、清晰图淡入与键盘/焦点/选区/顺序 DOM 无障碍契约；严禁放宽断言。

## 本批保留提交（`75f5413..3a6d1ab`）

| 提交 | 轮次 | 文件 | 改动与机理 |
| --- | --- | --- | --- |
| `d1ebe84` | R176 | `ControlDock.tsx`、`PlaylistPlaybackDock.tsx` | `ProgressControl` 增加可选 `hidden?: boolean`（停靠栏滑出时传入 `controllerHidden && !selectionActive`）：隐藏期跳过 `paintVisualRatio` CSS 变量写入并暂停 `sampleSemanticPosition` 定时器（显示时立即同步）；可见期改为 `1000 ms` 并按 `Math.floor` 整秒去重，避免 Base UI `<Slider>` 每 `500 ms` 因浮点变化整树重渲染 |
| `b03d94e` | R185 | `src-tauri/src/audio/cover_pixels.rs` | 拆分 `read_track_index_at` / `write_track_index_at` 并在 `load_track_thumbnail_blocking_with_mode` 与 `load_track_thumbnail_path_step` 中复用单次 `index_path`，索引编码改用 `[u8; 93]` 栈数组消除堆分配；**同时修复** `safe_create_directory` 并发 `create_dir` 命中 `AlreadyExists` 直接报错导致并发线程跳过写索引的真实竞态 Bug |
| `e7eed5a` | R186 | `src-tauri/src/audio/cover_pixels.rs` | 移除 `write_thumbnail_cache_with_limits` 中紧随 `safe_create_directory(cache_dir)` 后的冗余 `fs::symlink_metadata(cache_dir)` 校验；将 `THUMBNAIL_USAGE_RESCAN_WRITES` 从 `256` 提升至 `1024`，降低冷圈持锁全量扫盘频率 |
| `3a6d1ab` | R187 | `src-tauri/src/audio/cover_pixels.rs` | 在 `read_playlist_thumbnail_path_cache` 中先执行 `fs::symlink_metadata(&path).ok()?`，`.jpg` 缓存 miss 时直接返回 `None`，避免冷启动每次 miss 都递归执行 `thumbnail_cache_root(cache_dir)` 校验（仅还原 `read_thumbnail_cache` 以保留旧单测期待目录存在的副作用） |

## R173–R188 完整实验、回滚与消融记录

### 1. 测量口径纠偏与环境备注

- 初测 `R174a` / `R174a-v2` / `R175` 时误传 `-PreDragMs 5000` / `15000`（与 `R171-final` 标准口径 `3000 / 15000` 不一致），导致冷解码提前在拖动前完成、`cpuApp` 出现假性下降（如 `R174a-v2` 报告 `cpuApp=0%`、`appLap0Sec=1.8s`）。经核查 `cpu.csv` 总秒数发现差异后，自 `R175-std` 起全部统一回 `-PreDragMs 3000 -PostIdleMs 15000` 并同时汇报各角色整场总 CPU 秒数。
- 实验期间宿主机常驻 `MuMuVMMHeadless × 3`、`wallpaper64` 等后台进程（未触碰），2 秒空闲率在 `10.16%–18.09%` 之间波动；部分实验场次（`R174a`、`R174a-v2`、`R175-std`）出现偶发 `r6_endpoints_invalid`（`bad=4/7/5`），已如实标为 `valid=false`。

### 2. 已回滚与纯消融轮次

| 轮次 | 方案 | 有效 | `peakMB` / `gpuL19` | `renderer` / `gpu` / `app` 秒 | `cpuAll` / 回访 % | 结论与原因 |
| --- | --- | --- | --- | --- | --- | --- |
| R174a | 消融 `cover-placeholder-pulse → none`（口径 `5s/5s`） | 否 (`bad=4`) | 279.98 / 55.72 | 95.41 / 36.78 / 19.97 | 19.91 / 13.30 | 证实含 CSS 变量的 `background-color` 脉冲在 `320 Hz` 下约耗 `2.7–4.6s` renderer CPU（拖停后仍以 `311 Hz` 跑至 `31.8s`）；因保留视觉及 `playlistCoverPlaceholder.browser.test.mjs` 断言，已还原 |
| R174a-v2 | 同上消融（口径 `15s/15s`） | 否 (`bad=7`) | 280.65 / 57.78 | 93.42 / 35.00 / 17.56 | 15.30 / 15.30 | 同上（口径不同，仅作 `renderer` 总秒数参考），已还原 |
| R175 | `.playlist-playback-dock { will-change: transform; }`（口径 `15s/15s`） | 是 | 282.94 / 58.25 | 92.72 / 33.22 / 18.47 | 14.85 / 14.37 | 口径不对等，对齐重测见下 |
| R175-std | 同上（标准 `3s/15s`, `idle=18.09%`） | 否 (`bad=5`) | **297.78 / 71.86** | **110.16 / 36.84 / 19.83** | 25.94 / 11.64 | 停靠栏 `overflow: visible` + 大 `box-shadow`，强制 `will-change: transform` 反而永久扩出全屏 `2560×1441` GPU 图层，已彻底回滚 |
| R177 | `PlaylistCoverImage` 跳过重复 `new URL` / `closest` | 是 | 277.31 / 43.66 | 99.64 / 35.00 / 20.41 | 21.88 / 14.36 | 较 `R176`（`96.98s`）无净收益，`lap0Max` 升至 `423 ms`，已彻底回滚 |
| R179 | `usePlaylistTileRenderWindow` 高速期缓存 `gridOffsetTop` / `panelH` | 是 | 279.72 / 48.49 | 99.73 / 36.02 / 21.14 | 22.43 / 14.84 | 现有 `grid.offsetParent === panel` 路径已足够快；改动无净收益且新增 1 条 `exhaustive-deps` warning，已彻底回滚 |
| **R180a** | **纯消融**：移除 `playlist-panel.css` 第 142/170/222 行 `backdrop-filter: blur(10px)` | **是** | **266.82 / 35.20** | **95.75 / 30.39 / 19.48** | **20.52 / 13.56** | **重大发现（已还原待用户决策）**：详见下节 |

> **R180a 关键发现（`hero` 3 处 `backdrop-filter: blur(10px)`）**：这 3 处顶部胶囊/按钮背景本身已为 `92%–94%` 不透明（`color-mix(in srgb, var(--player-blue-soft) 92–94%, transparent)`），但临时移除 `backdrop-filter: blur(10px)` 后（`idle=16.68%`, `valid=true`）：对比 `R176` 基线，`peakMB` 由 `276.34 → 266.82 MB`（**`-9.52 MB`**）、`L0` 由 `271.69 → 257.07 MB`（**`-14.62 MB`**）、`gpuPeak` 由 `55.50 → 45.67 MB`（**`-9.83 MB`**）、`gpu` 总 CPU 由 `35.88 → 30.39s`（**`-15.3%`**）、整场总 CPU 由 `182.90 → 172.72s`（**`-10.18s`**）。因遵守不擅自改变视觉效果的约束，已彻底还原 `playlist-panel.css`，未提交；建议由用户决定是否取消该 3 处高不透明胶囊的实时模糊（或改用更高不透明度材质）。

### 3. 单轮保留验证记录（标准 `3s/15s`, `low-20`, `320 Hz`, 全 `valid=true`）

| 轮次 | 提交 | 宿主空闲 | 峰值 / L19 MB | `gpuL19` MB | 首屏 / 中位 / 最慢 ms | `cpuAll` / 回访 % | `app` / `ren` / `gpu` / `brw` 秒 | `appLap0Sec` |
| --- | --- | ---: | --- | ---: | --- | --- | --- | ---: |
| R171 基线 | `c2d118c` | 11.60% | 284.66 / 249.10 | 37.68 | 215 / 241.5 / 385 | 21.66 / 15.70 | 21.75 / 98.06 / 34.48 / 28.59 | 11.23 |
| R176 | `d1ebe84` | 12.23% | 276.34 / 248.35 | 41.04 | 227 / 247.5 / 388 | 23.08 / 13.90 | 21.72 / 96.98 / 35.88 / 27.77 | 11.42 |
| R185 | `b03d94e` | 11.17% | 278.79 / 247.06 | 41.61 | 174 / 245.0 / 428 | 21.20 / 14.81 | 22.17 / 96.91 / 35.72 / 26.89 | 11.44 |
| R186 | `e7eed5a` | 11.88% | 281.67 / 249.59 | 39.67 | 224 / 236.5 / 386 | 22.06 / 14.24 | 21.11 / 98.73 / 34.97 / 28.92 | 11.11 |
| R187 | `3a6d1ab` | 10.16% | 281.52 / 252.76 | 38.12 | 217 / 224.5 / 437 | 20.78 / 14.10 | **18.98** / 96.84 / 35.28 / 26.61 | **10.06** |

## R189 全量回归门禁

所有检查在 `3a6d1ab` 上一次全绿：

- `npm run lint`：通过（0 errors，0 warnings）。
- `npm test`：全量单元测试通过。
- `npm run build`：TypeScript 与 Vite 构建通过。
- 浏览器测试（6/6 通过，临时 Vite 已在 `finally` 清理）：
  - `playlistWheelReadiness.browser.test.mjs`
  - `playlistTileContentWindow.browser.test.mjs`
  - `playlistCoverPlaceholder.browser.test.mjs`
  - `playlistCoverPreload.browser.test.mjs`
  - `playlistCoverReveal.browser.test.mjs`
  - `playlistManagementMotion.browser.test.mjs`
- Rust 单测（隔离 `.manifest` 副本执行并清理）：
  - `audio::cover_pixels::tests`：`90 passed; 0 failed; 2 ignored`（含 R185 修复的 `concurrent_duplicate_cover_hashes_deduplicate_path_decode`）；
  - `audio::cover` 与 `playlist`：`143 passed; 0 failed; 4 ignored`。

## R190 最终 `320 Hz` 验收套件（`3a6d1ab`，对比 `R171-final`）

冻结包：`.local-handoff/opt-0018-demand/drag-500mb/round190-final/bin/spmusic_bench.exe`（`gitHead = 3a6d1ab70d265d63b261b1ad49dff62551d6334c`，`sha256 = a6af0f2fdd97d6c410a64dbb3b5fe0360dd7b5aa67946bd28af3b17d4b43457e`）。

| 指标 | R171 `low-20` | **R190 `low-20`** | R171 `normal-20` | **R190 `normal-20`** | R171 `low-rep` | **R190 `low-rep`** | R171 `R2-20` | **R190 `R2-20`** |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 有效 / 宿主空闲 | 是 / 11.60% | **是 / 14.61%** | 是 / 10.78% | **是 / 11.13%** | 是 / 11.64% | **是 / 10.70%** | 是 / — | **是 / 10.82%** |
| 进程组峰值 MB | 284.66 | **276.55** | 273.71 | 279.24 | 282.76 | **282.08** | 268.91 | 273.75 |
| L19 / `gpuL19` MB | 249.10 / 37.68 | 249.81 / **37.37** | 251.36 / 38.33 | **246.86 / 38.31** | 264.82 / 56.73 | **248.96 / 36.42** | — | — |
| `moveP95 / P99` ms | 6.3 / 9.5 | **6.3 / 9.5** | 6.3 / 9.5 | **6.3 / 9.4** | 6.3 / 9.4 | **6.3 / 9.4** | 6.3 / 12.5 | **6.3 / 12.5** |
| 首屏 / 中位 / 最慢 ms | 215 / 241.5 / 385 | 216 / **234.5** / 396 | 191 / 240.0 / 427 | 194 / **236.5 / 383** | 220 / 238.5 / 397 | 220 / **237.5** / 400 | — / — | 184 / — |
| `gt500` / 松手最长(超50ms) | 0 / 28.2(0) | **0 / 31.3(0)** | 0 / 34.3(0) | **0 / 31.2(0)** | 0 / 28.1(0) | **0 / 28.1(0)** | 0 / 18.7(0) | **0 / 31.3(0)** |
| CPU 全程 / 回访 % | 21.66 / 15.70 | **21.12 / 13.66** | 21.08 / 15.82 | 21.29 / **14.96** | 23.36 / 14.59 | **19.93 / 14.39** | 20.45 / 12.15 | **17.22 / 11.73** |
| 整场总 CPU 秒 | 183.64 | **182.02** | 183.17 | **181.81** | 184.05 | **181.31** | 42.17 | **39.84** |
| `app` 冷解码总秒 | 21.75 | **17.86 (-17.9%)** | 20.91 | **18.92 (-9.5%)** | 20.75 | **18.33 (-11.7%)** | 15.73 | 16.02 |
| `appLap0Sec` | 11.23 | **9.95** | 11.28 | **9.17** | 11.31 | **8.70** | — | 3.56 |

- 3 场 `R6` 20 圈均值对比：`app` 总 CPU 秒数 `21.14 → 18.37s`（**`-2.77s`, `-13.1%`**）、`appLap0Sec` `11.27 → 9.27s`（**`-2.00s`, `-17.7%`**）、`cpuAll` `22.03% → 20.78%`（**`-1.25%p`**）、`cpuRevisitOnly` `15.37% → 14.34%`（**`-1.03%p`**）、`L19` `255.09 → 248.54 MB`（**`-6.55 MB`**）、`gpuL19` `44.25 → 37.37 MB`（**`-6.88 MB`**）。
- **100% JPEG 4:4:4 审计**（`round190-final/low-2-j2check`，`-KeepIsoRoot`）：共扫描 `1,651` 张 `-j2.jpg`，**`1,651 / 1,651`（100%）采样因子为 `11/11/11`（4:4:4）**，`bad = 0`；核验后已删除临时 `isoRoot`（`ISO_ROOT_CLEANED=true`）。

## 诊断 ChromeTrace 对比（`R169` → `R178`）

两组均为 5 圈 70 次落点（`low`, cold, `320 Hz`），总计 `ACTIVE + IDLE`：

| 指标 | `R169` (`75f5413`) | `R178` (`d1ebe84`) | 变化 |
| --- | ---: | ---: | ---: |
| `Paint#doc`（`2560×1440`） | 5,627 | **3,929** | **-1,698 (-30.2%)** |
| `Layerize` 次数 / 耗时 | 11,590 / 1,929.4 ms | **7,991** / 1,930.2 ms | **-3,599 (-31.1%)** |
| `PrePaint` 次数 / 耗时 | 13,340 / 406.3 ms | **9,128** / 384.7 ms | **-4,212 (-31.6%)** |
| `FunctionCall` 次数 / 耗时 | 77,923 / 3,516.8 ms | **65,956** / 3,422.5 ms | **-11,967 (-15.4%)** |
| `UpdateLayoutTree` 次数 / 耗时 | 9,651 / 2,162.6 ms | **8,753** / 2,124.2 ms | **-898 (-9.3%)** |
| `FireAnimationFrame` 次数 / 耗时 | 15,223 / 624.8 ms | **11,147** / 480.7 ms | **-4,076 (-26.8%)** |
| `EventDispatch:scroll` 耗时 | 560.0 ms | **517.1 ms** | **-42.9 ms (-7.7%)** |
| `RasterTask` 次数 / 耗时 | 19,767 / 5,655.7 ms | 20,093 / 5,785.8 ms | 基本持平 |

> 限制说明：`R191` 最终 5 圈 `ChromeTrace` 触发 `process-guard.ps1` 拦截（检测到用户新启动的正式版 `pid=13740`），未强行结束用户进程也未补采 `R191` Trace。由于 `R185–R187` 全部位于 Rust `app` 侧、未修改前端渲染管线，`R178` Trace 已完整覆盖本批前端改动。

## 剩余问题与下一步建议

1. **CPU 峰值仍高于 `10%` 目标**：`R190` 3 场 `R6` 20 圈 `cpuAll` 为 `19.93%–21.29%`（回访 `13.66%–14.96%`），距离 `<= 10%` 仍有约 `2×` 差距。剩余大头仍在 Chromium 侧 `RasterTask` / `Paint` / `UpdateLayoutTree` 与 `EventDispatch:load`。
2. **高性价比待用户决策项**：
   - **`R180a`（`hero` 3 处 `backdrop-filter: blur(10px)`）**：实测移除后可降低 `peakMB -9.52 MB`、`gpuPeak -9.83 MB`、`gpu CPU -15.3%`、总 CPU `-10.18s`，因背景本身已为 `92%–94%` 不透明，值得评估是否取消或仅在静止态保留。
   - **`R174a`（`cover-placeholder-pulse`）**：含 CSS 变量的 `background-color` 脉冲在 `320 Hz` 下回退主线程驱动，约耗 `2.7–4.6s` renderer CPU；若允许调整占位动画实现（如 `::before` `opacity` 合成层脉冲并同步更新测试选择器），可无感回收该部分主线程消耗。
3. **`browser` 进程 `L5 → L19` `+10 MB` 增长（`R188` 排查）**：`src-tauri/tauri.conf.json` 开启 `assetProtocol`（`scope: ["$CACHE/**"]`），该增长与 WebView2 `browser` 进程缓存大量不同 `asset://` 缩略图元数据高度相关，属跨层协议/引擎行为，本批未作激进改动。
