---
doc_id: "TEST-OPT-0018-ROUND26-2026-12-15"
title: "OPT-0018 Round 26 渲染进程 CPU 堆差值剖析与封面 DOM 原位复用/行槽位缩容消融（r26a 回滚记录）"
doc_type: "test"
status: "done"
owner_agent: "lead"
version_scope: "project"
created: "2026-12-15"
updated: "2026-12-15"
source_documents:
  - "docs/test/opt-0018-round25-occluded-backdrop-layers-2026-12-15.md"
  - "docs/test/opt-0018-round23-composited-solid-progress-bar-2026-12-15.md"
  - "src/features/player/components/PlaylistCoverImage.tsx"
  - "src/features/player/components/PlaylistCard.tsx"
  - "src/features/player/components/PlaylistPanel.tsx"
---

# OPT-0018 Round 26 渲染进程 CPU 堆差值剖析与封面 DOM 原位复用/行槽位缩容消融（r26a 回滚记录）

## 验收口径

沿用 [Round 23](opt-0018-round23-composited-solid-progress-bar-2026-12-15.md) 隔离 Release 真机口令：`2560 × 1440`、`14` 列、`1807` 首 M3U8 快照，`-CacheSeed cold -Probe light -PreDragMs 3000 -PostIdleMs 15000 -Warmup 2`（低内存 `-Laps 2`，普通模式 `-Laps 6`；`-MemoryInfra` 诊断为 `-Laps 2 -PostIdleMs 5000`），`$env:SPMUSIC_FIRST_SCREEN = '1'`。临时产物位于 `.local-handoff/opt-0018-demand/drag-500mb/round26/`（未纳入仓库提交）；`r26a-bin` 冻结二进制 SHA256 为 `75954586779a4a25b24d66f07f44811bf495148ae2ab2077e1cd83bf215c421b`。`r26a` 已按实证结果彻底回滚，工作区恢复干净且已用干净 `r23a` 源码重建 `dist/`。

## 一、渲染进程 CPU 堆 `preDrag -> L1` 增长差值剖析

对 [Round 23](opt-0018-round23-composited-solid-progress-bar-2026-12-15.md)（`r23a-R6-mem`）与 [Round 20](opt-0018-round20-diagnostics-and-negative-ablations-2026-12-15.md)（`diag-r19c-R6-browse-mem`）执行渲染进程全部分配器 `dump[0] -> dump[1]` 差值分解：
- 除 `cc/image_memory`（`6.98 -> 97.95 MiB`）外，CPU 堆主要增量为 **`Renderer malloc`**（`45.07 -> 76.55 MiB`，`+31.48 MiB`；浏览态 `36.51 -> 73.65 MiB`，`+37.14 MiB`，其中未归还的 `thread_cache` 与 `buckets` 占 `+15.45 ~ +20.16 MiB`）与 **`blink_gc` 碎片页**（`10.90 -> 32.58 MiB`，`+21.67 MiB`，浏览态 `+14.43 MiB`，而活跃 `blink_objects` 仅变动 `-0.37 ~ +1.84 MiB`）。
- 对应源码定位到：[PlaylistPanel.tsx](../../src/features/player/components/PlaylistPanel.tsx) 最小行槽位池写死为 `32`（大于单屏 18–19 行），且 [PlaylistCard.tsx](../../src/features/player/components/PlaylistCard.tsx) `plainTile` 分支给 `<PlaylistCoverImage>` 绑定 `key={track.id}`，每次复用卡片切换曲目都会销毁并重建 `HTMLImageElement`。

## 二、`r26a` 改动内容与实测对比

`r26a` 测试两项联合改动：在 [PlaylistCoverImage.tsx](../../src/features/player/components/PlaylistCoverImage.tsx) 新增 `trackKey` 使复用卡片原位复用 DOM `<img>`（去除 [PlaylistCard.tsx](../../src/features/player/components/PlaylistCard.tsx) 的 `key={track.id}`），并将 [PlaylistPanel.tsx](../../src/features/player/components/PlaylistPanel.tsx) 最小行槽位池从 `32` 收窄为 `20`。

### 1. `MemoryInfra` 对比（`r23a-R6-mem` vs `r26a-R6-mem`）

| `MemoryInfra` 指标（`preDrag` / `L1` 峰值） | `r23a-R6-mem` | `r26a-R6-mem` | 变化量 |
| --- | --- | --- | --- |
| `cc/tile_memory` | `92.84` / `57.47 MiB` | **`85.52`** / **`48.72 MiB`** | `-7.32` / **`-8.75 MiB`** |
| `Renderer malloc` | `45.07` / `76.55 MiB` | **`43.60`** / **`74.23 MiB`** | `-1.47` / **`-2.32 MiB`** |
| `blink_gc` / `blink_objects`（`L1` 峰值） | `32.58` / `9.44 MiB` | `32.01` / **`8.52 MiB`** | `-0.57` / `-0.92 MiB` |

### 2. 4 场完整无追踪冷压测（`WorkingSetPrivate`）

| 版本与场景 | `valid` | 首屏 `ms` | 组峰值 `MB` | `peakExclApp` `MB` | 全程 `maxRen / maxGpu` `MB` | `preDrag` / `post15` `MB` | `L0` 中位/最慢 `ms` | 暖落点中位 `ms` | 拖动 `>50ms`% (`P95` / `max`) | `relMax` `ms` |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `r23a-R6`（保留基线） | true | 304 | 296.19 | 271.8 | 157.8 / 80.9 | 210.9 / 207.5 | 723.5 / 829 | 122.5 | 0% (`25.1 / 49.9`) | 90.5 |
| `r23a-R6-v2`（保留基线） | true | **213** | 296.78 | 272.2 | 156.3 / 80.3 | 202.7 / 198.5 | 695.5 / 822 | 124 | 0% (`25.1 / 40.7`) | 87.5 |
| `r23a-R6-browse`（保留基线） | true | 216 | **282.82** | **260.3** | 134.1 / 84.3 | 190.9 / 189.9 | 684 / 803 | 117 | 0.08% (`25.0 / 56.3`) | 90.6 |
| `r23a-LowR6-browse`（保留基线） | true | 268 | **288.31** | **265.4** | 131.6 / 89.3 | 184.1 / 162.4 | 742 / 811 | 156.5 | 0% (`28.1 / 49.9`) | 96.9 |
| `r26a-R6`（已回滚） | true | 265 | **309.06** | **285.8** | 158.9 / **87.2** | **232.0** / 193.3 | **786** / 871 | **152.5** | **0.19%** (`31.2 / 68.8`) | 90.6 |
| `r26a-R6-v2`（已回滚） | true | 278 | 294.88 | 271.7 | **170.0** / 81.3 | **225.1** / 197.6 | **760** / 906 | **160** | **0.10%** (`31.2 / 62.5`) | **121.8** |
| `r26a-R6-browse`（已回滚） | true | 288 | **302.88** | **275.4** | **147.4** / 85.5 | **214.1** / 183.6 | **743** / 869 | **159.5** | **0.09%** (`28.2 / 53.2`) | **103.1** |
| `r26a-LowR6-browse`（已回滚） | true | 238 | **301.72** | **273.2** | 139.3 / 89.6 | **236.5** / 174.1 | **776** / 860 | **165.5** | 0% (**`31.3`** / 43.7) | 93.7 |

## 三、根因分析与结论

1. **为什么原位复用 `<img>` + `slots = 20` 反而全面拖慢并推高内存**：
   - 将行槽位池从 `32` 砍到 `20` 后，紧贴视口（18–19 行）导致滚动过程中几乎每次跨窗都会发生行槽位模回绕和布局重排；
   - 在已挂载 `<img>` 上就地切换 `src` 并调用 `render-phase setState` + `getAnimations()` 重启 `playlist-card-cover-reveal` 动画与解码管线，比 React 通过 `key={track.id}` 替换干净的新 `<img>` 引发了更严重的主线程布局抖动和解码排队，直接反映为 4 场全线退步：首屏 `238–288 ms`、暖落点由 `117–124 ms` 升至 **`152.5–165.5 ms`**、`L0` 中位升至 **`743–786 ms`**、正常模式全数出现 `0.09%–0.19%` >50ms 掉帧（`moveP95 = 28.2–31.3 ms`），真实组峰值反而上冲至 `301.72–309.06 MB`（`maxRen` 在 `R6-v2` 达 `170.0 MB`）。
2. **结论**：按实证纪律 **彻底回滚 `r26a`** 并用干净 `r23a` 代码重编 `dist/`，保持 `PlaylistCoverImage` 按 `track.id` 挂载新元素及 `slots = 32` 的高顺滑设计不变。
