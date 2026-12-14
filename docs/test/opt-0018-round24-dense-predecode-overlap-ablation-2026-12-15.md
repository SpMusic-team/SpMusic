---
doc_id: "TEST-OPT-0018-ROUND24-2026-12-15"
title: "OPT-0018 Round 24 首屏资源时序剖析与密集预解码并发放宽消融（r24a 回滚记录）"
doc_type: "test"
status: "done"
owner_agent: "lead"
version_scope: "project"
created: "2026-12-15"
updated: "2026-12-15"
source_documents:
  - "docs/test/opt-0018-round23-composited-solid-progress-bar-2026-12-15.md"
  - "src/features/player/hooks/useLibraryArtwork.ts"
  - "src/features/player/hooks/useAudioPlayer.ts"
  - "src/features/player/services/playlistCoverPathLane.ts"
  - "src/features/player/services/playlistCoverScheduler.ts"
---

# OPT-0018 Round 24 首屏资源时序剖析与密集预解码并发放宽消融（r24a 回滚记录）

## 验收口径

沿用 [Round 23](opt-0018-round23-composited-solid-progress-bar-2026-12-15.md) 隔离 Release 真机口令：`2560 × 1440`、`14` 列、`1807` 首 M3U8 快照，`-CacheSeed cold -Probe light -PreDragMs 3000 -PostIdleMs 15000 -Warmup 2`（低内存 `-Laps 2`，普通模式 `-Laps 6`），`$env:SPMUSIC_FIRST_SCREEN = '1'`。临时产物位于 `.local-handoff/opt-0018-demand/drag-500mb/round24/`（未纳入仓库提交）；`r24a-bin` 冻结二进制 SHA256 为 `32c9a7497a4af93e28bc81c7fcdfdc709b5f13033bd706c174c474e162a5526d`。`r24a` 已按实证结果彻底回滚，工作区恢复干净且已用干净 `r23a` 源码重建 `dist/`。

## 一、首屏与渲染器资源时间线剖析

解析 `r23a-R6-v2` 与 `r19c-R6-v2` 的 `firstScreen.samples` 与 `firstScreen.resources`（共 176 项资源）显示：
- `r23a-R6-v2` 首屏样本序列为 `88 ms (1/84) -> 130 ms (1/84) -> 172 ms (41/84) -> 213 ms (84/84)`（`r19c-R6-v2` 为 `78 -> 119 -> 161 -> 202 ms`）。
- 第 1 波 24 条 `audio_load_track_thumbnail_path` IPC 在 `t = 2..15 ms` 即全部返回（单次耗时仅 `2–7 ms`，中位 `3 ms`），但样式表在 `t = 66..77 ms` 加载完成，首批 `<img>` 到 `t = 102..126 ms` 才启动加载与预解码，后续约 63 张卡分波完成至 `t = 207..209 ms`。
- 同时 `MemoryInfra`（`r23a-R6-mem`）确认除 `cc/image_memory = 97.95 MiB` 外，渲染进程还固定持有 `cc/tile_memory = 92.84 MiB`（63 个 `3.75 MiB` 瓦片，`preDrag`）→ `57.47 MiB`（`L1` 峰值）。

## 二、`r24a` 改动内容与 4 场串行冷压测全矩阵

`r24a` 测试单变量假设：将密集非快滚视口（`>= 64` 张可见卡）在 [useLibraryArtwork.ts](../../src/features/player/hooks/useLibraryArtwork.ts) 中的 `opening` 宽度保持为 `'navigation'`（`24`），并把 [useLibraryArtwork.ts](../../src/features/player/hooks/useLibraryArtwork.ts) 与 [useAudioPlayer.ts](../../src/features/player/hooks/useAudioPlayer.ts) 的已返回路径 `predecode` 重叠上限从 `2` 提高至 `12`（总前端在途上限从 `14–26` 扩至 `24–36`）：

| 版本与场景 | `valid` | 首屏 `ms` | 组峰值 `MB` (`@秒`) | `app / ren / gpu` `MB` | `preDrag` / `post15` `MB` | `L0` 最快/中位/最慢 `ms` | 暖落点中位 `ms` (`末圈`) | 拖动 `>50ms`% (`P95` / `max`) | `relMax` `ms` |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `r23a-R6`（当前基线） | true | 304 | 296.19 (`@16.4s`) | 26.6 / 143.6 / 78.7 | 210.9 / 207.5 | 297 / 723.5 / 829 | 122.5 (`L5=121`) | 0% (`25.1 / 49.9`) | 90.5 |
| `r23a-R6-v2`（当前基线） | true | **213** | 296.78 (`@12.7s`) | 38.5 / 134.2 / 78.9 | 202.7 / 198.5 | 377 / 695.5 / 822 | 124 (`L5=155.5`) | 0% (`25.1 / 40.7`) | 87.5 |
| `r23a-R6-browse`（当前基线） | true | 216 | 282.82 (`@17.9s`) | 22.5 / 130.7 / 83.3 | 190.9 / 189.9 | 391 / 684 / 803 | 117 (`L5=119.5`) | 0.08% (`25.0 / 56.3`) | 90.6 |
| `r23a-LowR6-browse`（当前基线） | true | 268 | 288.31 (`@19.6s`) | 22.9 / 130.1 / 88.8 | 184.1 / 162.4 | 340 / 742 / 811 | 156.5 (`L1=156.5`) | 0% (`28.1 / 49.9`) | 96.9 |
| `r24a-R6`（已回滚） | true | **233** | 291.96 (`@17.4s`) | 25.6 / 141.0 / 79.0 | 206.3 / 192.7 | 425 / 691.5 / 832 | 119.5 (`L5=118`) | **0.09%** (`28.1 / 68.8`) | 87.6 |
| `r24a-R6-v2`（已回滚） | true | **243** | 296.12 (`@18.2s`) | 24.8 / 145.6 / 78.7 | 205.8 / 207.1 | 401 / 659.5 / 806 | 122 (`L5=122.5`) | **0.09%** (`28.1 / 50.1`) | 84.4 |
| `r24a-R6-browse`（已回滚） | true | **231** | 281.45 (`@19.1s`) | 18.3 / 132.9 / 83.8 | 193.8 / 189.3 | 486 / 722 / 806 | 120 (`L5=122`) | **0.09%** (`28.1 / 50.1`) | 93.8 |
| `r24a-LowR6-browse`（已回滚） | true | **237** | **294.94** (`@18.8s`) | 25.3 / 132.6 / **91.6** | 186.2 / 160.2 | 378 / 662.5 / 801 | 124 (`L1=124`) | **0.27%** (`31.3 / 59.4`) | 81.2 |

## 三、根因分析与结论

1. **为什么放宽 JS 并发至 24–36 反而拖慢首屏并引发掉帧**：Chromium 对同一自定义协议源（`ipc.localhost` 与 `asset.localhost`）硬性限制每源最多 6 条并发连接（`85 × ~5 ms / 6 ≈ 71 ms`、`112 × ~6 ms / 6 ≈ 112 ms` 暖落点）。把 `predecodeOverlapCap` 提到 12 后，在途与挂起 `<img>` 超过 `idlePreloaders`（`24`）池容量并触发额外主线程调度、`inactiveDocument` 节点清理与大批量 React 提交，`FIRST_SCREEN` 全组从 `213–216 ms` 反退到 `231–243 ms`，且 4 场全数出现 `moveOver50Pct = 0.09%–0.27%`（`P95 = 28.1–31.3 ms`，`LowR6-browse` GPU 升至 `91.6 MB`）。
2. **结论**：彻底回滚 `r24a` 源码与测试变更并重建干净的 `r23a` 生产包，保持仓库处于经全套浏览器与单元测试验证的 `r23a` 稳定状态。
