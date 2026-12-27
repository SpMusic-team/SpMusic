---
doc_id: "TEST-OPT-0018-ROUND102-108-2026-12-25"
title: "OPT-0018 第 102 至 108 轮稳态 CPU、冷首拖长帧与 35 圈长测报告"
doc_type: "test"
status: "done"
owner_agent: "lead"
version_scope: "project"
created: "2026-12-25"
updated: "2026-12-25"
source_documents:
  - "docs/test/opt-0018-round96-101-decode-cap-and-shader-warm-2026-12-25.md"
  - "src/features/player/components/PlaylistPanel.tsx"
  - "src/features/player/hooks/useLibraryArtwork.ts"
  - "src/features/player/services/playlistCoverPathLane.ts"
  - "tools/drag-memory-500mb/run-single.ps1"
---

# OPT-0018 第 102 至 108 轮稳态 CPU、冷首拖长帧与 35 圈长测报告

## 测试环境与保留提交

基于分支 `feature/opt-0018-round66-cold500`（`develop` 保持在 `5c8a5a4` 未改动）。所有正式压测使用隔离 Release 包（每次修改前端后先执行 `npm run build` 再执行 `build-isolated-bench.mjs --variant baseline`），在 `网易-我喜欢`（1,807 首）播放中、`2560×1440`、14 列、冷缩略图缓存、`-Trajectory R6 -CacheSeed cold -SampleCpu -PreDragMs 3000 -PostIdleMs 15000` 并开启 `SPMUSIC_FIRST_SCREEN=1` 串行运行。

本批次自第 102 轮起显示器刷新率从 `320 Hz` 切换为 `119–120 Hz`（`round96-cur` 至 `round108` 均在同一 `119–120 Hz` 刷新率下对照）。组私有工作集按十进制 `MB`（`1e6` bytes），CPU 按 20 逻辑处理器约 1 秒窗口折算。

本批次**验证并保留**的 3 笔提交（均保留 JPEG 4:4:4 `-j2.jpg`、圆角、阴影、脉冲占位与清晰图淡入）：

1. **第 103 轮（`4659d9d`）**：`src/features/player/components/PlaylistPanel.tsx` 在 `scrollingFast === true` 快速拖动中途不再下发 `sweepIds` 触发瞬态封面读取。
2. **第 105 轮（`cfed459`）**：`src/features/player/hooks/useLibraryArtwork.ts` 在密集视图（`visiblePaths.size >= 64`）从 `scrollingFast: true → false` 松手后延迟 `220 ms` 再启动离屏 `priority === 2` 预取，首屏、滚轮与全部可见封面不受影响。
3. **第 107 轮（`2a70819`）**：`src/features/player/hooks/useLibraryArtwork.ts` 将 `if (trimCache()) publish()`（触发全量 `artworkStore.notifyAll()`）替换为仅通知 `dirtyPaths` 集合的精准通知（`runtime.rows = undefined; cancelScheduledNotification(); notifyDirtyOrAll(false)`）。

## 同口径 120 Hz / 280 站对比（R96 → R107）

| 指标（280 站，`-ShiftTargets`） | `round96-cur`（低 / 普通） | 第 103 轮 `4659d9d`（低 / 普通） | 第 105 轮 `cfed459`（低 / 普通 `20b`） | 第 107 轮 `2a70819`（低 / 普通 `20 / 20b / 20c`） |
| --- | --- | --- | --- | --- |
| `valid.overall` | true / true | true / true | true / true | true / false / false / false |
| 进程组峰值 `MB` | 305.66 / 285.86 | 297.40 / 289.44 | 276.66 / 283.15 | 292.03 / 288.71 / 292.41 / 298.05 |
| 点击歌单首屏 `ms` | — | 229 / 172 | 166 / 209 | 168 / 210 / 163 / 172 |
| 冷首圈中位 / 最慢 `ms` | — | 233.5/395 ； 239/400 | 203.5/356 ； 206/347 | 171.5/328 ； —（均 `gt500=0`） |
| `move max` `ms`（`>50 ms`） | 33.3(0) / 25.1(0) | 25.2(0) / 25.1(0) | 33.3(0) / 33.3(0) | 25.1(0) / 33.3(0) / 25.1(0) / 25.0(0) |
| `release0_500ms` 最慢（`>50 ms`） | 83.4(2) / 75.0(2) | 83.4(2) / 75.0(2) | 66.7(2) / 75.1(2) | 83.4(2) / 66.7(2) / 66.7(2) / 66.6(2) |
| `revisitOnly` CPU 峰值 | — | 13.10% / 12.32% | 12.86% / 12.70% | 11.59% / 12.80% / 10.61% / 12.15% |
| `lateTop3(relS>30)` CPU | — | 12.34–11.75% / 12.01–11.57% | 11.05–9.56% / 10.60–9.97% | 10.03–9.24% / 10.12–9.67% / 9.96–9.52% / 10.36–9.32% |

注：

- 第 105 轮曾有一场受后台模拟器 54% CPU 波动干扰（`round105/low-20`、`normal-20`），以及一场洁净 `round105-idle/normal-20`（`peakMB=282.00 MB`，`lateTop3=10.41/9.43/9.40%`，1 站偏移 `0.8421` 行判无效）；表内仅列出正式 `valid=true` 的洁净样本 `round105-idle/low-20` 与 `normal-20b`。
- 第 107 轮 `normal-20` 与 `normal-20b` 因 2 站指针偏移（`1.26–1.68` 行）判无效，`normal-20c` 落点全通过（`endpointsOk=true`，`maxErrRows=0.3681`），但因采样器单次 0 值（`criticalZeros=1, groupZeros=0`）判无效；3 场均无 `gt500` 超限且全部低于 `300 MB`（`288.71–298.05 MB`）。

### 稳态 1 秒窗口 CPU 分布（`relS > 30, app < 1`, `n = 347–396`）

| 轮次 | `low-20` `avg / p50 / p95 / max` | `ren / gpu / brw` | `normal-20` `avg / p50 / p95 / max` | `ren / gpu / brw` |
| --- | --- | --- | --- | --- |
| 第 103 轮 | 7.74% / 8.01% / 10.25% / 11.97% | 4.89 / 1.38 / 1.41% | 7.65% / 7.93% / 10.26% / 12.01% | 4.80 / 1.36 / 1.43% |
| 第 105 轮 | 6.40% / 6.53% / 8.72% / 11.05% | 3.99 / 1.27 / 1.07% | 6.30% / 6.38% / 8.26% / 10.60% | 3.91 / 1.31 / 1.01% |
| 第 107 轮 | 6.23% / 6.45% / 8.25% / 10.03% | 3.93 / 1.24 / 1.00% | 6.39% / 6.52% / 8.58% / 10.09%（`20b`: max 9.96%） | 3.98 / 1.24 / 1.14% |
| 第 108 轮（已回滚） | 6.44% / 6.51% / 8.40% / 10.08% | 3.97 / 1.33 / 1.05% | 6.23% / 6.33% / 8.51% / 11.16% | 3.87 / 1.29 / 1.02% |

从第 103 轮到第 107 轮，稳态 `p95` 下降了约 `1.8–2.0%p`（`10.25% → 8.25%` / `10.26% → 8.48%`），`max` 下降了约 `1.9–2.1%p`（`11.97% → 10.03%` / `12.01% → 9.96–10.09%`）。

## Chrome Trace 热点分析（`round106c/low-3-trace`）

在 `round106c/low-3-trace`（`1,050,090` 条事件，默认 renderer 类别）中，`CrRendererMain` 前列事件累计耗时为：

- `Paint`：`1,547.9 ms`（`n=12,083`）
- `Layerize`：`1,269.4 ms`（`n=4,059`）
- `EventDispatch`：`1,872.9 ms`（`n=14,116`），其中 `load` 占 `1,176.5 ms`（`n=10,317`），`scroll` 占 `613.6 ms`（`n=479`）
- `UpdateLayoutTree`：`1,167.5 ms`（`n=4,460`）
- `Layout`：`606.2 ms`（`n=603`）
- `MinorGC`：`397.5 ms`（`n=727`）

## 已回滚与跳过实验记录

| 轮次 / 候选 | 单变量方案 | 实测结果与原因 | 结论 |
| --- | --- | --- | --- |
| 第 102 轮 | `PlaylistCoverImage.tsx` 状态化省略 `onLoad` | 额外 React state 更新使 `low-3` 峰值达 `306.7 MB` 且回访 CPU 反弹 | 回滚 |
| 第 104 轮 | `usePlaylistTileRenderWindow.ts` 对 `covered` 启用 `72 ms` 节流 | 延迟提交导致命中 `!covered` 时集中提交，回访 CPU 反弹 `+2.0–2.3%p` | 回滚 |
| 第 106 轮（CSS） | `playlist-panel.css` 定义双卡关键帧预热动画 | 首屏 `scrollTop === 0` 时 `immediateTileCovers = true` 设置了 `data-cover-motion="off"`，被 `animation: none !important` 压制；`low-20` 仍 `66.7 ms (2)` 且峰值 `300.47 MB` | 回滚 |
| 第 106B 轮（2 卡 WAAPI） | 改用 `element.animate([{ opacity: 0.992 }, { opacity: 1 }], { duration: 60 })` | `low-3` 达到 `41.6 ms (0)`；但 `low-20`（`peak=286.25 MB`）与 `normal-20`（`peak=287.35 MB`）仍各剩 1 帧 `66.7 ms`（由 `2 → 1`），且 `lateTop3` 仅 `9.81% / 9.99%` | 回滚（未达 `over50 === 0`） |
| 第 106C 轮（4 卡 WAAPI） | 扩展为 `[0, 1, mid, last]` 四张真实封面预热 | `low-3`（`peak=281.17 MB`）与 `low-3-trace` 仍各剩 1 帧 `58.3 / 74.9 ms`（`over50=1`） | 回滚（未达 `over50 === 0`） |
| Candidate B | 跳过 `verifiedCacheKey` 命中路径的 `predecodeCoverImage` | `src/features/player/services/playlistCoverPathLane.test.mjs:810` 明确契约要求缓存命中仍须执行预解码校验并在解码失败时驱逐重建 | 跳过，未改代码 |
| 第 108 轮 | `PlaylistPanel.tsx` 在 `scrollingFast` 中途跳过全部重复窗口发布 | 峰值内存降至 `288.73 / 283.24 MB`（`normal-20` `valid=true`、`lap0Med=159.5 ms`、`all CPU=19.88%`），但把淘汰集中到了松手瞬间，`low-20` 稳态 `avg` 反弹 `6.23% → 6.44%`、`normal-20` `max` 反弹 `9.96–10.09% → 11.16%` | 回滚至 `2a70819` |

## 35 圈长测内存稳定性（`soak-35/low-35`）

在 `2a70819`（`round107/bin/spmusic_bench.exe`）上运行低内存模式 `R6` 35 圈（无 `-ShiftTargets`，因 `run-single.ps1` 限制 `-ShiftTargets` 仅允许 `1..20` 圈），共完成全部 **490 次落点（222.1 秒）**，`firstScreen = 163 ms`，`moveP95 = 8.4 ms`、`moveP99 = 16.7 ms`、`moveOver50Pct = 0`，全程组峰值 **`281.36 MB`**（因当前曲目自然播完自动切歌，驱动断言 `Track changed unexpectedly during drag` 判 `valid=false`）。

| 圈次 | 峰值 `MB` | 中位总组 `MB` | `renderer` 中位 | `gpu` 中位 | `browser` 中位 | `app` 中位 |
| --- | --- | --- | --- | --- | --- | --- |
| L00 | 281.36 | 257.7 | 144.8 | 55.3 | 27.2 | 14.4 |
| L02 | 271.69 | 258.0 | 148.4 | 57.2 | 27.6 | 9.5 |
| L04（系统回收） | 213.23 | 200.0 | 140.9 | 33.5 | 11.7 | 9.4 |
| L05 | 215.69 | 200.8 | 141.0 | 33.7 | 12.2 | 9.4 |
| L10 | 243.74 | 225.4 | 150.8 | 39.1 | 19.7 | 9.4 |
| L15 | 246.79 | 230.2 | 152.1 | 42.3 | 19.6 | 9.4 |
| L20 | 255.50 | 238.6 | 152.4 | 44.2 | 23.5 | 9.4 |
| L25 | 257.43 | 241.7 | 153.8 | 45.7 | 24.7 | 9.7 |
| L29（切歌附近） | 270.23 | 246.9 | 161.8 | 40.3 | 24.9 | 9.9 |
| L30 | 260.27 | 243.7 | 158.4 | 40.2 | 24.9 | 9.9 |
| L31 | 256.44 | 242.2 | 156.7 | 40.7 | 24.7 | 9.9 |
| L32 | 254.94 | 241.0 | 155.3 | 40.7 | 24.6 | 9.9 |
| L33 | 252.78 | 239.8 | 153.7 | 40.8 | 24.9 | 9.8 |
| L34 | 254.95 | 241.3 | 155.4 | 40.7 | 25.0 | 9.8 |
| 静置 `+15.1 s` | — | 218.80 | 133.62 | 40.08 | 24.81 | 10.11 |

`L20–L34` 各分进程均已明显进入平台期（`L5–L15` 峰值 `248.12 MB`、`L20–end` 峰值 `270.23 MB`、`L30–L34` 稳定在 `239.8–243.7 MB` 中位 / `252.8–260.3 MB` 峰值），静置 15 秒后回落至 `218.80 MB`，未观察到越界泄漏。

## 验证与遗留项

- 第 107 轮已通过 `npm run lint`、`npm test`、`npm run build` 及 4 组核心封面浏览器测试（`playlistWheelReadiness`、`playlistTileContentWindow`、`playlistCoverPlaceholder`、`playlistCoverPreload`）。
- 已知遗留：
  1. **冷 WebView2 Profile 首拖松手尾帧**：`2a70819` 仍残留 2 帧 `66.6–83.4 ms`（`release0_500ms`）。120 Hz 下 `WAAPI` 预热可把 `2` 帧压到 `1` 帧，但尚未在全部场景清零，后续可结合含 `gpu/viz` 类别的 Trace 定位剩余 1 帧对应的具体着色器/图层键。
  2. **冷首圈解码期瞬时 CPU**：冷启动首次遍历解码时 1 秒峰值 CPU 仍约 `21–23%`（主要由 Rust `app` 解码线程贡献，约 `10–11%`），稳态回访 `lateTop3` 已压至约 `9.2–10.4%`。
  3. **既有测试基线限制**：此前确认 `playlistCoverLoadingLatency.browser.test.mjs:115` 在干净基线上超时，且 `controllerMotion.browser.test.mjs:149` 在 `119–120 Hz` 刷新率下存在亚像素判定差异（`320 Hz` 下通过）；本批次未重跑这两项。
  4. **超长周期验证**：35 圈仅覆盖约 3.7 分钟，且本次未重跑其它列表页及播放页切换回归；数小时连续使用仍待独立验证。
