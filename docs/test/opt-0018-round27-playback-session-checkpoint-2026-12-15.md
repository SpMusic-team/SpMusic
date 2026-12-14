---
doc_id: "TEST-OPT-0018-ROUND27-2026-12-15"
title: "OPT-0018 Round 27 播放会话轻量级位置检查点优化与首屏主线程剖析（r27a 回滚、r27b 留存）"
doc_type: "test"
status: "done"
owner_agent: "lead"
version_scope: "project"
created: "2026-12-15"
updated: "2026-12-15"
source_documents:
  - "docs/test/opt-0018-round23-composited-solid-progress-bar-2026-12-15.md"
  - "docs/test/opt-0018-round26-inplace-cover-image-reuse-ablation-2026-12-15.md"
  - "src/features/player/model/playbackSessionStorage.ts"
  - "src/features/player/model/playbackSessionStorage.test.ts"
  - "src/features/player/hooks/useAudioPlayer.ts"
---

# OPT-0018 Round 27 播放会话轻量级位置检查点优化与首屏主线程剖析（`r27a` 回滚、`r27b` 留存）

## 验收口径

沿用 [Round 23](opt-0018-round23-composited-solid-progress-bar-2026-12-15.md) 隔离 Release 真机口径：`2560 × 1440`、`14` 列、`1807` 首 M3U8 快照，`-CacheSeed cold -Probe light -PreDragMs 3000 -PostIdleMs 15000 -Warmup 2`（低内存 `-Laps 2`，普通模式 `-Laps 6`；`-MemoryInfra` 诊断采集窗口覆盖 `preDrag` 与拖动/释放后），`$env:SPMUSIC_FIRST_SCREEN = '1'`。临时产物与 Trace 位于 `.local-handoff/opt-0018-demand/drag-500mb/round27/`（不纳入提交）；留存版本 `r27b-bin`（`spmusic_bench.exe`）SHA256 为 `3d1977bc634142bb5a919675ceb012fb0ec3569ea6358f5cfa9e66d72920c9ce`。

## 一、阶段一双路径实证剖析

### 1. 诊断 A：`R6` 播放态 vs `R6-browse` 浏览态 `MemoryInfra` 与静止期内存漂移

对比 [Round 23](opt-0018-round23-composited-solid-progress-bar-2026-12-15.md) `r23a-R6`（播放态）与 `r23a-R6-browse`（仅浏览）及本轮补测的 `r27-base-R6-browse-mem`：
- 实测真机 `WorkingSetPrivate`：`r23a-R6` 在完全静止的 `t=30s -> t=60s` 阶段 Renderer PWS 持续从 `119.4–121.1 MB` 攀升至 `141.2–146.3 MB`（`t=50s` 达 `149.5–150.3 MB`），而 `r23a-R6-browse` 同期维持/回落至 `105.1–126.9 MB`。
- `MemoryInfra` 分配器差值（`r23a-R6-mem` `22.9s` vs `r27-base-R6-browse-mem` `72.2s`）：
  - `Renderer malloc`：`77.28 vs 61.59 MiB`（**`+15.69 MiB`**，`allocated_objects`: `45.58 vs 39.99 MiB`）；
  - `malloc/partitions/allocator/thread_cache`：**`15.93 vs 5.02 MiB`（`+10.91 MiB`）**；
  - `partition_alloc/.../bucket_0917504`：**`5.25 vs 0.00 MiB`**，与 `malloc/.../bucket_0917504`（**`2.63 vs 0.00 MiB`**）合计多出 **`+7.88 MiB`**（~900 KiB 级大字符串/IPC 缓冲区滞留）。
- 源码根因定位：[useAudioPlayer.ts](../../src/features/player/hooks/useAudioPlayer.ts) 的 `1000 ms` 定时检查点每秒无条件调用 `persistCurrentSession()`，对 1000+ 首曲目的 `customPlaylist` 做全量扫描并经 `JSON.stringify` 生成约 `900 KiB`（UTF-16 对应 `bucket_0917504`）会话字符串写入 `localStorage`，在播放可见期间以 `1 Hz` 持续制造大块内存分配与 Storage IPC 压力。

### 2. 诊断 B：`firstScreen` 首屏点击主线程 Trace 拆解与 `r27a` 单变量消融（已回滚）

在 `r23a-bin` 冷启录制点击 `"网易-我喜欢"` -> 84 张封面 `shown` 全程 Chrome Trace + V8 CPU Profile（`35,197` 事件，`firstScreen = [108, 153, 197, 239] ms`，首张 `img` 始于 `122.3 ms`）：
- Wave-1 24 个 `audio_load_track_thumbnail_path` `fetch` IPC 在 `t = 1..15 ms` 内已全部返回；
- 但 `[12.9 .. 91.6] ms` 发生单一连续 `78.63 ms` `RunMicrotasks` 阻塞主线程（`UpdateLayoutTree` `9.27 ms` + `Layout` `29.17 ms` = **`38.44 ms`**，`MinorGC+MajorGC` `12.24 ms`），其中 V8 CPU 热点有 `38/248` 样本停在 `usePlaylistTileRenderWindow.ts` 的 `gridTop`（`zG`）；另 `70–81 ms` 加载的 3 条目实为 Geist `.woff2` 字体文件，非阻塞样式表。
- **`r27a` 消融实验**：尝试在 [usePlaylistTileRenderWindow.ts](../../src/features/player/hooks/usePlaylistTileRenderWindow.ts) 缓存 Commit 1 `measure()` 已测得的视口键，跳过 Commit 2 的冗余 `refresh()`（以及 `onResize` 内重复调用）。但同口径 Trace 复测（`r27a-bin` vs `r23a-bin`）显示：
  - `[0, 125ms]` `UpdateLayoutTree + Layout` 仍为 `9.22 + 28.34 = 37.56 ms`（原 `38.44 ms`，仍命中完全相同的 `el=464, dirty=682` 强制布局）；
  - `RunMicrotasks` 为 `90.22 ms`（`firstImgStartMs = 125.8 ms`，`doneMs = 244.03 ms`），原热点只是从 `gridTop` 顺移至 `.playlist-hero-artwork` 读取 `clientWidth` 的 `TB`（`33/238` CPU 样本）与侧边栏 `ResizeObserver` `useLayoutEffect`。
- **结论**：首次进入歌单 Commit 期间 `el=464 / dirty=682` 的初次布局开销由后续多个几何读取/渲染共享且无法靠跳过单次 `refresh()` 消除。**未跑重型压测即彻底回滚 `r27a`**。

## 二、`r27b` 优化设计（Keep）

1. [playbackSessionStorage.ts](../../src/features/player/model/playbackSessionStorage.ts)：
   - 新增独立轻量键 `spmusic.player.session.position.v1` 与 `persistPlaybackPosition({ sourcePath, playlistSourcePath, positionMs })`（约 `100 B` JSON），仅保存曲目与来源路径校对及当前毫秒进度。
   - `readPlaybackSession()` 在恢复并校验 `spmusic.player.session.v1` 后合并同一曲目与来源列表的轻量进度；`persistPlaybackSession()` 与 `clearPlaybackSession()` 写入/清除时同步移除 `POSITION_STORAGE_KEY`，确保完整会话覆盖与清理语义不变。
2. [useAudioPlayer.ts](../../src/features/player/hooks/useAudioPlayer.ts)：
   - 新增 `clearSavedPlaybackSession` 统一复位身份缓存并清理会话；`persistCurrentSession` 记录当前已落盘会话的曲目、列表引用、`selectedIndex`、播放/暂停状态、队列开关与音量。
   - 定时检查点改为 `persistCurrentPositionCheckpoint()`（仅在 `playing` 态或页面隐藏/卸载 flush 时触发）：当身份与列表引用未变且进度变化时，只写入 ~`100 B` 的 `persistPlaybackPosition`；仅当状态或播放列表真实变化时才执行完整 `persistCurrentSession()`。
3. 单元测试同步更新：[playbackSessionStorage.test.ts](../../src/features/player/model/playbackSessionStorage.test.ts) 新增轻量检查点合并、跨曲目/跨列表忽略、完整会话覆盖清理及双键清除测试；[playerArtworkRecovery.test.mjs](../../src/features/player/hooks/playerArtworkRecovery.test.mjs) 补充 `persistPlaybackPosition` stub。

## 三、实测验证与对比（`r27b` vs `r23a`）

### 1. `MemoryInfra` 对比（`r23a-R6-mem` vs `r27b-R6-mem`）

| `MemoryInfra` 指标（`preDrag` / 拖动中） | `r23a-R6-mem` | `r27b-R6-mem` | 变化量 |
| --- | --- | --- | --- |
| `Renderer malloc`（总分配） | `45.60` / `77.28 MiB` | **`43.43`** / **`59.42 MiB`** | `-2.17` / **`-17.86 MiB`** |
| `Renderer malloc/allocated_objects` | `29.36` / `45.58 MiB` | **`27.95`** / **`38.31 MiB`** | `-1.41` / **`-7.27 MiB`** |
| `malloc/thread_cache` | `7.47` / `15.93 MiB` | **`4.92`** / **`3.18 MiB`** | `-2.55` / **`-12.75 MiB`** |
| `bucket_0917504`（`malloc` + `partition_alloc` 合计） | `7.88` / `7.88 MiB` | **`0.88`** / **`1.76 MiB`** | **`-7.00`** / **`-6.12 MiB`** |

### 2. 串行无追踪冷压测全表（`WorkingSetPrivate`）

以下包含所有已执行轮次；`r27b-R6-browse` 与 `r27b-LowR6-browse` 首测各出现 `1/140` 次 CDP 终点偏差（`valid=false`），已如实保留数据并各自补测一轮取得 `valid=true` 样本：

| 轮次与模式 | `valid` | 首屏 `ms` (`s0/done`) | 组峰值 `MB` | `peakExclApp` `MB` | 全程 `maxRen / maxGpu` `MB` | `t=20 / t=30 / t=50 / t=60` Ren `MB` | `post15` `MB` | `L0` 中位/最慢 `ms` | 暖落点中位/最慢 `ms` | 拖动 `P95 / P99 / >50%` | `rel0_500.max` `ms` |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `r23a-R6` | `true` | `113 / 304` | `296.19` | `269.57` | `157.82 / 80.94` | `126.0 / 119.4 / 149.5 / 141.2` | `207.50` | `726 / 829` | `123 / 181` | `25.1 / 31.3 / 0%` | `90.5` |
| `r23a-R6-v2` | `true` | `88 / 213` | `296.78` | `258.29` | `156.34 / 80.27` | `128.9 / 121.1 / 150.3 / 146.3` | `198.51` | `738 / 822` | `125 / 179` | `25.1 / 31.3 / 0%` | `87.5` |
| `r23a-R6-browse` | `true` | `91 / 216` | `282.82` | `260.31` | `134.09 / 84.33` | `116.8 / 109.0 / 126.9 / 105.1` | `189.86` | `700 / 803` | `117 / 173` | `25.0 / 31.2 / 0.08%` | `90.6` |
| `r23a-LowR6-browse` | `true` | `99 / 268` | `288.31` | `265.42` | `131.64 / 89.33` | `114.2 / 95.4 / - / -` | `162.39` | `748 / 811` | `158 / 174` | `28.1 / 31.3 / 0%` | `96.9` |
| **`r27b-R6`** | `true` | `109 / 237` | **`283.06`** | `264.37` | `163.74 / 79.09` | `85.8 / 107.6 / 151.4 / 145.3` | `209.38` | **`585 / 640`** | **`110 / 180`** | **`21.9 / 28.1 / 0%`** | `93.8` |
| **`r27b-R6-v2`** | `true` | `79 / 201` | **`290.88`** | `270.62` | `165.07 / 80.90` | `92.8 / 104.7 / 150.2 / 141.1` | `215.56` | **`569 / 649`** | **`113 / 169`** | **`21.9 / 28.1 / 0%`** | **`81.2`** |
| `r27b-R6-browse`（首测异常） | `false` (`bad=1`, 48.44 行) | `83 / 206` | `265.12` | `245.98` | `151.01 / 80.86` | `94.5 / 105.1 / 127.9 / 123.4` | `207.20` | `557 / 650` | `111 / 174` | `21.8 / 25.1 / 0%` | `81.3` |
| **`r27b-R6-browse-v2`** | `true` | `87 / 248` | **`272.22`** | **`252.50`** | `139.34 / 79.58` | `83.7 / 95.6 / 121.9 / 121.0` | `206.70` | `658 / 805` | `170 / 187` | `34.4 / 37.6 / 0%` | `118.7` |
| `r27b-LowR6-browse`（首测异常） | `false` (`bad=1`, 0.98 行) | `85 / 209` | `263.81` | `248.13` | `138.58 / 89.52` | `80.8 / 100.5 / 124.0 / 121.7` | `204.33` | `551 / 627` | `111 / 178` | `21.9 / 25.2 / 0%` | `84.4` |
| **`r27b-LowR6-browse-v2`** | `true` | `86 / 213` | **`265.03`** | **`249.68`** | `152.38 / 86.00` | `81.5 / 101.5 / 127.0 / 122.2` | `207.03` | **`558 / 635`** | **`110 / 179`** | **`21.9 / 28.0 / 0.04%`** | **`78.1`** |

核心观察与下一步方向（Round 28）：
1. 去掉 `1 Hz` 全量 `customPlaylist` JSON 序列化后，`R6` 播放态冷落点 **`L0` 中位直降 `~155 ms`（`726–738 -> 569–585 ms`）**、最慢落点压进 `640–649 ms`、拖动 `moveP95` 由 `25.1` 降至 `21.9 ms`，两轮播放组峰值均值为 **`286.97 MB`**（较 `r23a` `296.49 MB` 降 **`-9.52 MB`**），低内存浏览降至 **`265.03 MB`**、普通浏览有效轮 **`272.22 MB`**。
2. `r27b-R6-mem` 中 **`Renderer malloc` 已降至 `59.42 MiB`（低于 `R6-browse`）**，但播放态 `t=40..60s` Renderer PWS 仍有 `+20–30 MB` 增量（`141–165 MB`），对应 `r27b-R6-mem` 在 `70s` 时 `blink_gc` 升至 `67.29 MiB`——Round 28 建议重点排查 [ControlDock.tsx](../../src/features/player/components/ControlDock.tsx)（`500 ms` `sampleSemanticPosition` 定时触发进度条 `<Slider>` 重渲染，即使 `PlaylistPlaybackDock` `showTimes={false}`）与 [useAudioPlayer.ts](../../src/features/player/hooks/useAudioPlayer.ts)（`500 ms` `getAudioState()` 轮询、`100 ms` `updateVisualClock`）。

## 四、回归测试结果

- `npm run lint`：0 errors，0 warnings；
- `npm test`：全部单元测试通过（含 [playbackSessionStorage.test.ts](../../src/features/player/model/playbackSessionStorage.test.ts) 新增轻量检查点用例）；
- `npm run build`：`tsc -b && vite build` 通过（`vite v8.1.3`）；
- `10` 组 Playwright 浏览器回归（基于 `http://127.0.0.1:5173` 串行全过）：
  - `progressMotion`（`7 passed`）、`streamPlayerFixes`（`6` scenarios passed）、`playlistDockCanvas`、`playlistWheelReadiness`、`playlistTileContentWindow`、`playlistCoverPlaceholder`、`playlistCoverLoadingLatency`、`playlistCoverPreload`、`heroTierBrowse`（`3 passed`）、`previewReadiness`（`2 passed`）。
