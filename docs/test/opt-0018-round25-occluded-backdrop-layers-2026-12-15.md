---
doc_id: "TEST-OPT-0018-ROUND25-2026-12-15"
title: "OPT-0018 Round 25 渲染器瓦片剖析与遮挡背景层隐藏消融（r25a 回滚记录）"
doc_type: "test"
status: "done"
owner_agent: "lead"
version_scope: "project"
created: "2026-12-15"
updated: "2026-12-15"
source_documents:
  - "docs/test/opt-0018-round24-dense-predecode-overlap-ablation-2026-12-15.md"
  - "docs/test/opt-0018-round23-composited-solid-progress-bar-2026-12-15.md"
  - "src/features/player/styles/player/shell.css"
  - "src/features/player/styles/player/media-library.css"
  - "src/features/player/styles/player/window-bar.css"
---

# OPT-0018 Round 25 渲染器瓦片剖析与遮挡背景层隐藏消融（r25a 回滚记录）

## 验收口径

沿用 [Round 23](opt-0018-round23-composited-solid-progress-bar-2026-12-15.md) 隔离 Release 真机口令：`2560 × 1440`、`14` 列、`1807` 首 M3U8 快照，`-CacheSeed cold -Probe light -PreDragMs 3000 -PostIdleMs 15000 -Warmup 2`（低内存 `-Laps 2`，普通模式 `-Laps 6`；`-MemoryInfra` 诊断为 `-Laps 2 -PostIdleMs 5000`），`$env:SPMUSIC_FIRST_SCREEN = '1'`。临时产物位于 `.local-handoff/opt-0018-demand/drag-500mb/round25/`（未纳入仓库提交）；`r25a-bin` 冻结二进制 SHA256 为 `b4892de9ca345cd48733d7bfe72a0d867d043eb0af5c314694bd7c778d288791`。`r25a` 已按实证结果彻底回滚，工作区恢复干净且已用干净 `r23a` 源码重建 `dist/`。

## 一、`cc/tile_memory` 瓦片结构剖析与 `r25a` 实验设计

对 `r23a-R6-mem` 执行渲染进程瓦片直方图统计显示：`preDrag` 阶段持有 63 块 `cc/tile_memory` 瓦片共 `92.84 MiB`（`gpu/shared_images/client_0x5 = 93.11 MiB`、`gpu/dawn = 103.25 MiB`），`L1` 峰值持有 33 块瓦片共 `57.47 MiB`（核心由 13–15 块单块 `3.75 MiB` 全屏级瓦片构成）。

`r25a` 验证在 `data-playlist-detail-settled="true"`（此时 `window-bar` 与不透明 `.playlist-panel` 已覆盖整屏 `2560 × 1440`）时隐藏底层 `.player-shell::before`、`.player-shell::after`（[shell.css](../../src/features/player/styles/player/shell.css)）以及 `.library-navigation-background`（[media-library.css](../../src/features/player/styles/player/media-library.css)）：

| `MemoryInfra` 指标 | `r23a-R6-mem` (`preDrag` / `L1`) | `r25a-R6-mem` (`preDrag` / `L1`) | 变化量 |
| --- | --- | --- | --- |
| 渲染器 `tileCount` | `63` / `33` | `61` / `29` | `-2` / `-4` |
| 渲染器 `cc/tile_memory` | `92.84` / `57.47 MiB` | **`88.66`** / **`49.80 MiB`** | `-4.18` / **`-7.67 MiB`** |
| GPU `gpu/shared_images/client_0x5` | `93.11` / `57.74 MiB` | **`85.64`** / **`50.06 MiB`** | `-7.47` / **`-7.68 MiB`** |
| GPU `gpu/dawn` | `103.25` / `66.78 MiB` | **`96.05`** / **`59.11 MiB`** | `-7.20` / **`-7.67 MiB`** |

## 二、4 场全矩阵真实 `WorkingSetPrivate` 实测（对比 `r23a` 基线）

| 版本与场景 | `valid` | 首屏 `ms` | 组峰值 `MB` | `peakExclApp` `MB` | 全程 `maxRen / maxGpu` `MB` | `preDrag` / `post15` `MB` | `L0` 中位/最慢 `ms` | 暖落点中位 `ms` | 拖动 `>50ms`% (`P95`) | `relMax` `ms` |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `r23a-R6`（保留基线） | true | 304 | 296.19 | 271.8 | 157.8 / 80.9 | 210.9 / 207.5 | 723.5 / 829 | 122.5 | 0% (`25.1`) | 90.5 |
| `r23a-R6-v2`（保留基线） | true | **213** | 296.78 | 272.2 | 156.3 / 80.3 | 202.7 / 198.5 | 695.5 / 822 | 124 | 0% (`25.1`) | 87.5 |
| `r23a-R6-browse`（保留基线） | true | 216 | **282.82** | **260.3** | 134.1 / 84.3 | 190.9 / 189.9 | 684 / 803 | 117 | 0.08% (`25.0`) | 90.6 |
| `r23a-LowR6-browse`（保留基线） | true | 268 | **288.31** | **265.4** | 131.6 / 89.3 | 184.1 / 162.4 | 742 / 811 | 156.5 | 0% (`28.1`) | 96.9 |
| `r25a-R6`（已回滚） | true | 257 | **304.46** | **285.6** | 158.4 / 84.6 | **238.1** / 190.7 | 714.5 / 885 | 121.5 | 0% (`25.1`) | 96.8 |
| `r25a-R6-v2`（已回滚） | true | 270 | 295.20 | 269.2 | 159.3 / **87.4** | 206.2 / 194.5 | 745.5 / 874 | 141.5 | 0% (`28.2`) | **106.3** |
| `r25a-R6-browse`（已回滚） | true | 270 | **291.20** | **269.4** | 142.9 / 81.2 | **214.1** / 181.3 | 739.5 / 824 | 123 | 0.09% (`25.1`) | 90.5 |
| `r25a-LowR6-browse`（已回滚） | true | 211 | **298.68** | **280.0** | 144.8 / 87.1 | **220.8** / 162.2 | 708 / 829 | 120 | 0% (`28.1`) | 84.3 |

## 三、根因分析与结论

1. **为什么 `cc/tile_memory` 下降 `-7.67 MiB` 却导致真实工作集全组反升**：
   - 歌单详情主瓦片区绝大多数（29/33 块 `3.75 MiB` 瓦片）实际由 `.playlist-panel` 自身长滚动层产生（Chromium 按视口前后多屏预分配光栅瓦片），被遮挡的背景伪元素与 `.library-navigation-background` 合计仅占其中 ~4 块瓦片。
   - 反之，在进入歌单稳态瞬间用 `data-playlist-detail-settled="true"` 切换根容器 `.player-shell::before/::after { content: none }` 与 `.library-navigation-background { display: none }`，触发了 `.player-shell` 根子树与合成层树的二次重排/重建，导致 `preDrag` 期渲染器 `WorkingSetPrivate` 反而冲高 `+16 ~ +36 MB`（`214.1 / 220.8 / 238.1 MB`），整体峰值回退至 `291.20–304.46 MB`（`R6` 再度突破 `300 MB`、`LowR6-browse` 升 `+10.4 MB`、`R6-browse` 升 `+8.4 MB`）。
2. **结论**：按实证纪律 **彻底回滚 `r25a`** 并使用干净 `r23a` 源码重编 `dist/`，不保留 `MemoryInfra` 省层但真实 `WorkingSetPrivate` 退步的变更。
