---
doc_id: "TEST-OPT-0018-ROUND28-2026-12-15"
title: "OPT-0018 Round 28 空闲 Oilpan 回收节流与进度条 4 Hz 重渲染消除消融（r28a、r28b 均已回滚）"
doc_type: "test"
status: "done"
owner_agent: "lead"
version_scope: "project"
created: "2026-12-15"
updated: "2026-12-15"
source_documents:
  - "docs/test/opt-0018-round27-playback-session-checkpoint-2026-12-15.md"
  - "src/features/player/hooks/usePlaylistMemoryTarget.ts"
  - "src/features/player/hooks/usePlaylistMemoryTarget.test.mjs"
  - "src/features/player/components/ControlDock.tsx"
---

# OPT-0018 Round 28 空闲 Oilpan 回收节流与进度条 4 Hz 重渲染消除消融（`r28a`、`r28b` 均已回滚）

## 验收口径

沿用 [Round 27](opt-0018-round27-playback-session-checkpoint-2026-12-15.md) 隔离 Release 真机口径：`2560 × 1440`、`14` 列、`1807` 首 M3U8 快照，`-CacheSeed cold -Probe light -PreDragMs 3000 -PostIdleMs 15000 -Warmup 2`（普通模式 `-Laps 6`，低内存 `-Laps 2`），`$env:SPMUSIC_FIRST_SCREEN = '1'`。临时压测与冻结二进制位于 `.local-handoff/opt-0018-demand/drag-500mb/round28/`（不纳入提交；`r28a-bin` SHA256 `de7bf3d2c47dd3e36580bed8d8d2c88f5f51c4505bb183476c159c046be40224`，`r28b-bin` SHA256 `a9c88618f4111d9553bb43fe535b46b8a0a6c709b4a7daafb6b0ba3dfda1b0ba`）。两轮实验均已按实证准则彻底回滚，工作区恢复至干净 `r27b`（并重建干净 `dist/`）。

## 一、`r28a`：`useIdlePlaylistCollection` 回收防抖缩窄（已回滚）

### 1. 根因假设与改动

解析 `r27b-R6-mem`（`70.4s`）与 `r27-base-R6-browse-mem`（`72.2s`）显示：
- `blink_gc` 分别高达 `67.29 MiB` / `55.17 MiB`，而活跃 `blink_objects` 仅 `9.25 MiB` / `17.57 MiB`（存在 `38–58 MiB` 已释放未归还的死 Oilpan 页）；
- 源码中 [usePlaylistMemoryTarget.ts](../../src/features/player/hooks/usePlaylistMemoryTarget.ts) 原本使用 `420 ms` 防抖与 `Math.max(420, lastRun + 6500 - performance.now())` 定时器，在单站回访 `< 420 ms` 的连续跳站过程中不断被重置，整个 70 秒测试期间几乎从未触发 `release_idle_playlist_nodes`（`HeapProfiler.collectGarbage`）。

`r28a` 在单文件（及对应单测 [usePlaylistMemoryTarget.test.mjs](../../src/features/player/hooks/usePlaylistMemoryTarget.test.mjs)）尝试改为：累计距离 `>= 16 × clientHeight` 且距离上次回收满 `6500 ms` 后，在落地 `100 ms` 窗口（仍保留 `.playlist-card[data-cover-state="loading"]` 退避与 `requestIdleCallback`）触发一次空闲回收。

### 2. 真机首轮实测与淘汰依据

| 轮次 | `valid` | 首屏 `ms` | 组峰值 `MB` | `peakExclApp` `MB` | `maxRen / maxGpu` `MB` | `t=50 / t=60 / t=70 / t=80` Ren `MB` | 拖动 `P95 / >50%` |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `r27b-R6`（基线） | `true` | `237` | `283.06` | `264.37` | `163.74 / 79.09` | `151.4 / 145.3 / 148.8 / 152.7` | `21.9 / 0%` |
| `r27b-R6-v2`（基线） | `true` | `201` | `290.88` | `270.62` | `165.07 / 80.90` | `150.2 / 141.1 / 145.9 / 144.5` | `21.9 / 0%` |
| **`r28a-R6`** | **`false`** (`bad=6/140`, 最大 `114.92` 行) | `233` | `289.87` | `266.33` | `157.19 / 71.73` | `160.9 / 136.0 / 151.1 / 156.1` | `21.9 / 0.04%` |

- **负效果实证**：`bad=6` 精确发生在 `t = 47.84s、57.72s、67.47s、68.81s、82.42s、82.83s`——恰对应约 `6.5–10s` 触发周期，同步 `HeapProfiler.collectGarbage` 在刚落地衔接下一次拖动按下的瞬态停顿主线程导致滚动条断触；且即使 `t=60s` 瞬时回落至 `136.0 MB`，`t=70..80s` 立即回弹至 `151.1–156.1 MB`，总峰值仍达 `289.87 MB`。当场停止后续 4 组并彻底回滚 `r28a`。

## 二、`r28b`：`ProgressControl` 消除 4 Hz 双进度条 React 重渲染（已回滚）

### 1. 根因假设与改动

对比同在 `15s preDrag` 静止状态下的 `MemoryInfra`（`r27b-R6-mem` vs `r27-base-R6-browse-mem`）：播放态尚未发生任何拖动，仅稳态播放就已经在 Renderer 多出 **`+13.66 MiB` `blink_gc`**（其中 `CustomSpace0` **`14.38 vs 2.38 MiB`，`+12.00 MiB`**）与 **`+5.72 MiB` `malloc`**；对应源码里隐藏后台 [ControlDock.tsx](../../src/features/player/components/ControlDock.tsx)（`line 551`）与可见底栏 [PlaylistPlaybackDock.tsx](../../src/features/player/components/PlaylistPlaybackDock.tsx)（`line 546`）同时挂载了两份 `<ProgressControl>`，各运行一个 `500 ms` `setInterval(sampleSemanticPosition, 500)` 每秒触发 4 次 Base UI `<Slider>` React 重渲染。

`r28b` 在 [ControlDock.tsx](../../src/features/player/components/ControlDock.tsx) 移除 `500 ms` 定时器，改为仅在焦点/键盘/指针交互前按需同步 `semanticPosition`、`paintVisualRatio` 不可见时直接早退、整数秒变化时通过 `input[type="range"]` ref 原位刷新 `aria-valuenow`（`npm run lint`、`npm test` 及 `progressMotion.browser.test.mjs` 7/7 通过）。

### 2. `MemoryInfra` 与真机实测对比

1. **`MemoryInfra` 对比（`r27b-R6-mem` vs `r28b-R6-mem`）**：
   - `preDrag`（`t=15s`）：`blink_gc` 由 `31.72` 降至 **`24.59 MiB`（`-7.13 MiB`）**，`CustomSpace0` 由 `14.38` 降至 **`8.88 MiB`（`-5.50 MiB`）**，`Renderer malloc` 由 `43.43` 降至 **`40.06 MiB`（`-3.37 MiB`）**；
   - 拖动末期（`t~70s`）：`blink_gc` `67.29 -> 64.83 MiB`（`-2.46 MiB`），`Renderer malloc` `59.42 -> 53.44 MiB`（`-5.98 MiB`）。
2. **真机 `WorkingSetPrivate`（未达标）**：

| 轮次 | `valid` | 首屏 `ms` | 组峰值 `MB` | `peakExclApp` `MB` | `maxRen / maxGpu` `MB` | `preDragMed` / `post15` `MB` | `L0` 中位/最慢 `ms` | 暖中位 `ms` | 拖动 `P95 / >50%` / `relMax` |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `r27b-R6`（基线） | `true` | `237` | `283.06` | `264.37` | `163.74 / 79.09` | `192.97 / 209.38` | `585 / 640` | `110` | `21.9 / 0% / 93.8` |
| `r27b-R6-v2`（基线） | `true` | `201` | `290.88` | `270.62` | `165.07 / 80.90` | `195.87 / 215.56` | `569 / 649` | `113` | `21.9 / 0% / 81.2` |
| **`r28b-R6`** | `false` (`bad=2`, `61.97` 行) | `204` | `285.39` | `266.86` | `166.29 / 77.49` | `195.14 / 214.59` | `557 / 621` | `110` | `21.8 / 0% / 87.6` |
| **`r28b-R6-v2`** | `false` (`bad=1`, `53.07` 行) | `208` | `285.04` | `268.91` | `179.81 / 77.58` | `197.01 / 211.82` | `568 / 631` | `111` | `25.0 / 0% / 84.3` |

- **淘汰判定**：虽然 `MemoryInfra` 证实消除了约 `5.5–7.1 MiB` 进度条自身产生的 `CustomSpace0`/`blink_gc` 碎片，但在真机 Windows `WorkingSetPrivate` 口径下 `peakExclApp`（`266.86 / 268.91 MB` vs `r27b` `264.37 / 270.62 MB`）并无净改善，`maxRen` 反升至 `166.29 / 179.81 MB`，且两轮均出现 `1–2` 次拖拽终点滑脱（`r28b-R6-mem` 更出现 `bad=29`）。按严谨纪律撤回 `ControlDock.tsx` 改动并重建干净 `dist/`，保持工作区留在经过完整回归验证的 `r27b`。

## 三、后续主攻方向洞察

结合 Round 27–28 的实证差值，后续压低整机内存峰值（当前 `r27b` 播放 `283–291 MB`、浏览 `265–272 MB`）与无缓存真冷首访（当前 `L0` 中位 `558–585 ms`、最慢 `635–649 ms`）最值得跟进的靶点为：
1. **整机主动资源预算下探（目标从结构上削减 `cc/image_memory ~98 MiB`、`cc/tile_memory ~57 MiB` 与 `preDrag` 播放期音频/画布内存）**：`r28b` 排除了进度条定时器这一小头之后，`preDrag` 静止播放态仍多出 `~15 MB`、`L4–L7` 拖动峰值仍主要由 `cc/image_memory`（`98 MiB` GPU 解码图池，此前已知受限于前端预解码与 LRU 上限）与播放态常驻解码/DOM 层贡献；
2. **无缓存真冷首访 `L0` 拆分**：从 6 站 Rust 解码耗时与前端冷批处理瀑布继续排查 `558–649 ms` 冷落点长尾。
