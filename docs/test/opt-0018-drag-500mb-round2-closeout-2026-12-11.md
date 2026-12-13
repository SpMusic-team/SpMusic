---
doc_id: "TEST-OPT-0018-DRAG-500MB-ROUND2-CLOSEOUT-2026-12-11"
title: "OPT-0018 歌单拖动内存与帧间隔第二轮优化收尾"
doc_type: "test"
status: "done"
owner_agent: "lead"
version_scope: "project"
created: "2026-12-11"
updated: "2026-12-11"
source_documents:
  - "docs/tasks/opt-0018-drag-500mb-round2.md"
  - "docs/test/opt-0018-drag-500mb-closeout-2026-12-11.md"
  - ".local-handoff/opt-0018-demand/drag-500mb/round2/p1-ab/p1-ab-summary.json"
---

# OPT-0018 歌单拖动内存与帧间隔第二轮优化收尾

## 结论摘要与分项判定

按[复核与第二轮优化方案](../tasks/opt-0018-drag-500mb-round2.md)推进了 P0–P4 的工具校准、基线复测、松手后封面就绪回归修复、低内存响应分析与普通模式内存归因定位，并按收尾指令将当前工作区停留在已验证干净的 `cand-p3-2` 状态（已回退实证失败的 `cand-p4-1` 与 `cand-p4-2` 实验）。现按三项核心目标客观给出当前阶段结论：

| 目标维度 | 分项判定 | 关键事实与边界说明 |
| --- | --- | --- |
| **P0 工具校准与严格门禁 (`round2-v2`)** | **通过** | 修正退出进程假 `0` 行与折返极值误判，`analyze-run.test.mjs` 3/3 通过；P1 24 次运行 `toolInputValid = 24/24`，60 秒后置采样全覆盖，`maxActiveIntervalMs <= 96 ms`。 |
| **P2 松手后封面就绪度与双向滚轮** | **通过** | 消除 `scrollTop > 0` 全量 `notifyAll()` 与 `scrollingFast` 驱逐/退出迟滞后，Normal R3 `exclStation0` 500 ms 不透明率回升至 `48.94%`（高于基线 `A` 的 `47.32%`），全 12 站 500/650/1000/2000 ms 达 `49.55% / 70.57% / 98.88% / 99.85%`（`0` 丢图）；`1440×900` 与 `2560×1440 SPMUSIC_WHEEL_DENSE=1` 双向 5 行滚轮全通过。 |
| **P3 低内存模式流畅度 (`--enable-low-end-device-mode`)** | **部分通过（未完全达标）** | `R1`（`15.7 ms`）、`R2-40`（`15.6 ms`，`0` 滞后端点）、`R3`（`12.5–15.6 ms`）满足 `moveP95 <= 20 ms`；但极限快速往返 `R2-20` 仍为 `moveP95 = 28.2 ms`、`moveP99 = 37.5 ms`、`over50Pct = 0.00%`、`3` 次端点滞后（`maxErr = 3.25` 行）。 |
| **P4 普通模式 `<= 500 MB` 峰值** | **未通过** | `Normal Warm R3` 峰值降至 `476.90 MB`（`<= 500 MB`）；`Normal Warm R2-40` 从 `A 604.11 MB` / `B 587.68 MB` 降至 `522.05–532.91 MB`，仍超出 `500 MB` 上限 `22–33 MB`；`Normal Cold R2-40` 达 `618.77 MB`（含 Rust 宿主 `app = 78.51 MB`）。 |
| **P5 正式批测与外围回归** | **证据不足（未执行）** | 尚待 P3/P4 达标后再执行的 `A/A` 噪声对、60 Hz 实测组、历史浏览器测试更新及 40 次正式交替批测均未开展。 |

---

## 第二轮保留改动与回退清单

### 保留的工具链升级（`tools/drag-memory-500mb/`，`TOOL_VERSION = round2-v2`）

- 新增元数据与校准组件：`tool-meta.mjs`、`analyze-run.test.mjs`、`run-round2-batch.ps1`、`run-round2-ab.ps1`、`summarize-round2-p1.mjs`、`analyze-p2-trace.mjs`。
- 更新采样与驱动校验链路：`build-isolated-bench.mjs`（支持 `base-a` / `--freeze-dir` / 完整源树与产物哈希清单）、`sample-50ms.ps1`（跳过已退出 PID，不写假 `0` 行）、`page-probe.js`（rAF 非阻塞滚动时间线与固定顺序无缺失卡片检查）、`drive-trajectories.mjs`（实测校准与 20 趟无间断单调计时折返极值采样）、`analyze-run.mjs`（`toolInputValid` 与 `productLagDetected` 严格解耦校验）。

### 保留的产品运行改动（基于第一轮 `b-180` 增量）

1. **`src/features/player/hooks/useLibraryArtwork.ts`**：
   - `publish(batchCoalesce, dirtyPath)` 在未发生驱逐且 `dirtyPath !== undefined` 时始终走定向 `dirtyPaths` 通知（`L758` 改为 `publish(!forcePixels, key)`），根除 `scrollTop > 0` 下每次封面完成触发的 `artworkStore.notifyAll()` 全量广播风暴。
   - `optionalLimit` 改为 `Math.min(runtime.detailPaths.size, 180)`，停止在 `scrollingFast` 时立即归零驱逐已缓存的邻近封面；并保留 `libraryArtworkRecovery.test.mjs:720` 要求的 `detailAtScrollStart` 预解码 2 槽并发边界契约。
   - `MutationObserver` 跳过 `.playlist-grid` 虚拟窗口内部 `.playlist-card` / `.playlist-tile-spacer` 增删节点，避免每滚动帧全子树扫描及冗余调用 `runtime.refresh()`。
2. **`src/features/player/hooks/useAudioPlayer.ts`**：
   - `L4081` 对齐将 `optionalLimit` 在 `detailArtworkWindow` 设为 `180`（不在 `scrollingFast` 瞬时归零）。
3. **`src/features/player/components/PlaylistPanel.tsx`**：
   - 移除 `elapsed > 96` 孤立单步事件触发 `scrollingFast = true` 的误判（保护 5 行滚轮切换）；
   - 将快速滚动退出迟滞收敛为 `elapsed >= 32 && speedWindowAbsDelta < rowStride * 0.45`，`fastScrollTimer` 缩短至 `32 ms` 并直接调用 `publish()`；同时监听 `window` 捕获 `pointerup`/`mouseup` 以在松手瞬间立即结算视窗需求。
4. **`src/features/player/hooks/usePlaylistTileRenderWindow.ts`**：
   - `refresh(true)` 仅在窗口完全不重叠（`completelyUncovered = committed.end <= visFirst || committed.first >= visEnd`）的远跳场景保留同步 `flushSync`；与当前视窗部分重叠的连续快拖步进改为直接走当帧 `requestAnimationFrame` 提交，将 `Low Warm R2-20` 的 `moveP99` 由 `43.7 ms` 降至 `37.5 ms`、`maxMs` 由 `50.0 ms` 降至 `43.8 ms`。

### 已实证并完全回退的实验（未保留到当前代码树）

1. **`cand-p4-1`（`deferFastCovers` / `deferCoverMount` 延迟挂载新卡片 `<img>`）**：通过 `renderCard` 依赖切换引发全表重渲染叠加校验期驻留图，`Normal Warm R2-40` 峰值反而升至 `534.77–542.18 MB`（`renderer = 397.14–403.47 MB`），且未改善 `Low R2-20`（`28.2 ms`）。已从 `PlaylistPanel.tsx` 与 `PlaylistCard.tsx` 完全回退。
2. **`cand-p4-2`（扩大活动挂载窗为 `aheadRows = 4, behindRows = 3` 与 `behindSlack <= 5` 滞回）**：每次提交触发 14 行重排导致单步开销加重，`Normal Warm R2-40` 峰值升至 `555.59 MB`（`+24.64 MB`），`Low Warm R2-20` 恶化至 `moveP95 = 31.3 ms`、`6` 次端点滞后。已从 `usePlaylistTileRenderWindow.ts` 完全回退。

---

## 核心对照数据汇总（十进制 MB，`1e6 B`）

### 1. P1 冻结基线 `A` vs `B` 24 次对照矩阵（`round2/p1-ab/p1-ab-summary.json`，全部 `toolInputValid = true`）

| 模式 / 温度 / 轨迹 | `A (HEAD)` 峰值 / R3 500ms(all12) / p95 / 慢帧 | `B (b-180)` 峰值 / R3 500ms(all12) / p95 / 慢帧 | `B - A` 关键变化 |
| --- | --- | --- | --- |
| Normal / Warm / R1 | 630.88 MB / — / 21.9 ms / — | 511.95 MB / — / 6.3 ms / — | -118.93 MB |
| Normal / Warm / R2-40 | 604.11 MB / — / 28.2 ms (4 lag) | 587.68 MB / — / 9.4 ms (0 lag) | -16.43 MB（最差轨迹） |
| Normal / Warm / R2-20 | 565.65 MB / — / 34.3 ms (7 lag) | 535.00 MB / — / 15.6 ms (0 lag) | -30.65 MB |
| Normal / Warm / R3 | 621.69 MB / 51.71% / 21.9 ms / — | 483.75 MB / 37.85% / 12.5 ms / — | -137.94 MB；**500ms 降 13.86 pp** |
| Normal / Cold / R2-40 | 705.90 MB / — / 31.3 ms (4 lag) | 542.55 MB / — / 12.5 ms (0 lag) | -163.35 MB |
| Normal / Cold / R3 | 633.64 MB / — / 31.2 ms / 1.23% | 525.89 MB / — / 9.5 ms / 0.00% | -107.75 MB |
| Low / Warm / R1 | 306.10 MB / — / 43.7 ms / 1.27% | 269.52 MB / — / 15.7 ms / 0.09% | -36.58 MB；帧间隔显著下降 |
| Low / Warm / R2-40 | 259.72 MB / — / 40.7 ms (9 lag) | 267.29 MB / — / 15.6 ms (0 lag) | 消除 9 次滞后 |
| Low / Warm / R2-20 | 266.05 MB / — / 84.4 ms / 52.54% (13 lag) | 255.02 MB / — / 25.0 ms (1 lag) | 仍 `> 20 ms` |
| Low / Warm / R3 | 285.34 MB / 45.23% / 40.6 ms / 0.70% | 268.23 MB / 41.58% / 12.5 ms / 0.09% | 500ms 降 3.65 pp |
| Low / Cold / R2-40 | 361.49 MB / — / 34.4 ms (8 lag) | 318.83 MB / — / 15.6 ms (0 lag) | -42.66 MB |
| Low / Cold / R3 | 363.75 MB / — / 40.5 ms / 1.74% | 349.27 MB / — / 15.6 ms / 0.00% | -14.48 MB |

### 2. P2 `cand-p2` 松手后 `R3` 封面就绪修复对比（`PostIdleMs = 60000`）

| 组别 | 模式 | 峰值 MB | `moveP95` | `all12` 500 / 650 / 1000 / 2000ms 不透明% | `exclStation0` 500 / 650 / 1000 / 2000ms 不透明% | Station 0 500ms% | 漏 DOM |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `A` | Normal | 621.69 | 21.9 ms | 51.71 / 69.60 / 98.96 / 99.85 | 47.32 / 66.83 / 98.86 / 99.84 | 100.0 | 0 |
| `B (b-180)` | Normal | 483.75 | 12.5 ms | 37.85 / 54.02 / 89.12 / 99.85 | 38.05 / 53.90 / 90.08 / 99.84 | 35.7 | 0 |
| **`cand-p2`** | Normal | **476.90** | **12.5 ms** | **49.55 / 70.57 / 98.88 / 99.85** | **48.94 / 70.41 / 98.78 / 99.84** | 56.3 | 0 |
| `A` | Low | 285.34 | 40.6 ms | 45.23 / 59.24 / 88.75 / 99.85 | 40.81 / 55.53 / 87.72 / 99.84 | 93.8 | 0 |
| `B (b-180)` | Low | 268.23 | 12.5 ms | 41.58 / 59.24 / 92.10 / 99.85 | 40.65 / 58.29 / 91.38 / 99.84 | 51.8 | 0 |
| **`cand-p2`** | Low | **264.51** | **15.6 ms** | **44.78 / 63.34 / 96.27 / 99.85** | **43.41 / 62.52 / 95.93 / 99.84** | 59.8 | 0 |

### 3. P3 / P4 消融与候选对比（`Normal R2-40` 与 `Low Warm R2-20`，`PostIdleMs = 60000`）

| 候选 / 消融 | Normal `R2-40` 峰值 (MB) | 关键角色 (Renderer / GPU / App) | `idle45_60` | Low `R2-20` `p50 / p95 / p99` (ms) | Low `R2-20` 滞后端点 | 备注 |
| --- | --- | --- | --- | --- | --- | --- |
| `b-180` | 587.68 | 452.86 / 72.47 / 15.89 | 219.14 | — / 25.0 / — | 1 | 基线 B |
| `p4-ablation / p1`（零列表请求 + SVG） | 466.25 | 356.06 / 48.66 / — | 204.44 | — | — | 验证请求非主因 |
| `p4-ablation / p2`（全请求保持 + SVG） | 466.46 | 356.86 / 47.57 / 15.46 | 206.00 | — | — | DOM `<img>` 与伴随重排占 `+121 MB` |
| `cand-p2`（Pair1 / Pair2） | 525.30 / 522.05 | 389.71 / 75.05（P1） | 349.17 / 244.35 | — / 28.1 / — | 2 | 修复 `notifyAll` 即降 ~63 MB |
| `cand-p4-1` [已回退] | 542.18 / 534.77 | 403.47 / 77.08（P1） | 220.68 / 219.51 | — / 28.2 / 46.9 | 2 | 全表状态重渲染反推高 6.6s 峰值 |
| `cand-p3-1`（屏蔽 Grid MO） | 532.91 | 397.72 / 73.39 / 15.34 | 224.01 | 15.7 / 28.0 / 43.7 | 4 | 保留 |
| **`cand-p3-2`（当前定格状态）** | **530.95** | **398.74 / 71.34 / 14.33** | 234.55 | **15.7 / 28.2 / 37.5** | **3** | 保留；`over50 = 0%`，`maxMs = 43.8 ms` |
| `cand-p3-2`（**Normal Cold**） | **618.77** | 424.73 / 67.83 / **78.51** | 250.61 | — | — | 冷缓存 `app` 升至 `78.51 MB` |
| `cand-p4-2` [已回退] | 555.59 | 415.61 / 77.41 / 15.00 | 359.85 | 18.8 / 31.3 / 40.6 | 6 | 放大窗口同时恶化内存与帧率 |

---

## 深层归因证据（`-MemoryInfra` 与 `-ChromeTrace`）

### 1. Normal Warm `R2-40` 分配器明细（`round2/p4-meminfra/normal-R2-40/memory-infra.json`）

在 `cand-p3-1` 采集 `d0 (0.00s 拖动前)` -> `d1 (9.30s)` -> `d2 (19.04s)` 三次 Chromium `memory-infra` 快照：
- **Renderer 进程最大增长项为 Blink Oilpan 对象，并非 V8 JS 堆**：
  - `blink_objects` + `blink_gc`：`31.41 + 24.06 = 55.47 MB` -> `112.36 + 74.01 = 186.37 MB`（**`+130.90 MB`**）-> `97.11 + 102.81 = 199.92 MB`（**`+144.45 MB`**）。
  - 细分核心对象：`blink::GridItemData` 从 `26,073` 个（`4.38 MB`）飙升至 `93,416` 个（`15.69 MB`），`blink::LayoutObject` 升至 `14,601` 个，`blink::Node` 升至 `19,609` 个，`blink::LogicalLineItems` 增至 `6.61 MB`。
  - `cc`：`29.24 -> 81.19 -> 77.57 MB`（`+51.95 MB`，其中 `cc/tile_memory = 23.25 -> 60.56 MB`，`cc/image_memory = 5.99 -> 20.63 -> 31.56 MB`）。
  - `malloc`：`54.16 -> 84.66 -> 93.74 MB`（`+39.58 MB`）；`partition_alloc`（effective）：`25.49 -> 40.16 MB`。
  - `v8/main`：始终稳定于 **`108.15 -> 103.00 -> 103.09 MB`**（`0` 增长）。
- **GPU 进程内部指标**：`gpu/dawn = 34.49 -> 207.52 -> 198.15 MB`，`skia/gpu_resources = 11.24 -> 134.23 -> 138.75 MB`，`gpu/shared_images`（size）`47.45 -> 84.76 MB`。

### 2. Low Warm `R2-20` 主线程与光栅耗时切片（`round2/p3-trace/low-R2-20-trace/chrome-trace.json`）

在 `--enable-low-end-device-mode` 极限往返（单步跨度 `~3.16 行`）有效移动窗内：
- 渲染主线程主导阶段：`FunctionCall`（`3575.5 ms`，p95 `2.47 ms`，max `28.78 ms`）、`Paint`（`1381.9 ms`，p95 `2.58 ms`，max `7.46 ms`）、`Layerize`（`927.9 ms`，p95 `3.86 ms`，max `7.17 ms`）、`Layout`（`715.2 ms`，p95 `3.63 ms`，max `7.41 ms`）、`UpdateLayoutTree`（`607.3 ms`，p95 `2.14 ms`，max `5.43 ms`）、`EventDispatch:scroll`（`604.3 ms`，p95 `5.43 ms`，max `26.20 ms`），叠加 `MajorGC`（`352.4 ms`）与 `MinorGC`（`332.4 ms`）。
- 工作线程光栅开销极低：`ThreadPoolForegroundWorker:RasterTask` 总计仅 `286.3 ms`（`p95 = 0.06 ms`，`max = 0.33 ms`）。
- 结论：`Low R2-20` 在每次 `3.16` 行大步进下触发密集 React 组件挂载/卸载及 CSS Grid 布局重算/分层/绘制，是其 `moveP95 = 28.2 ms` 的直接原因。

---

## 后续推进建议（Round 3）

1. **P3 & P4 共治核心抓手（降低单卡组件与 CSS Grid 重排密度）**：针对 `-MemoryInfra` 与 `-ChromeTrace` 共同指向的 `blink::GridItemData` / `LayoutObject` / `FunctionCall` / `Paint` 膨胀，评估精简单个 `PlaylistCard` DOM 深度与订阅 Hook 开销，或在保持既有布局/无错位契约的前提下用轻量布局方案（如定高行或更浅容器结构）减少每帧重建数量。
2. **P4 剩余峰值切口**：在不通过 React 全列表 state 引发重渲染的前提下，隔离快速拖动期 GPU 纹理/瓦片（`cc/tile_memory`、`cc/image_memory`）与冷缓存 Rust 大图解码字节并发预算（压低 `app = 78.51 MB`）。
3. **达标后补齐 P5 正式验收**：待三项目标均在核心轨迹上达标后，补跑 `A/A` 3 对噪声标定、60 Hz 实测组、历史浏览器测试回归修复以及 40 次正式交替批测。

---

## 最终验证结果

以下检查均在最终保留的 `cand-p3-2` 代码状态（无待处理实验改动）上直接执行并通过：

| 检查项 | 命令 / 场景 | 结果 | 备注与边界 |
| --- | --- | --- | --- |
| 基准分析工具测试 | `node --test tools/drag-memory-500mb/analyze-run.test.mjs` | 通过（3/3，530 ms） | 校验清洁包通过、合成缺陷拒绝与第一轮只读缺陷检测 |
| ESLint | `npm run lint` | 通过（退出码 0） | 0 error / 0 warning |
| 前端单元测试 | `npm test` | 通过（退出码 0） | 全部 unit 测试用例 |
| TypeScript 与构建 | `npm run build` | 通过（退出码 0，`vite build` 55.36s） | — |
| 滚轮就绪（标准屏） | `npm run test:browser -- src/features/player/components/playlistWheelReadiness.browser.test.mjs` | 通过（1440×900，`browse` + `active` `6/6`，`entered: 35`） | 本地 Vite `127.0.0.1:5173` |
| 滚轮就绪（密集大屏） | `SPMUSIC_WHEEL_DENSE=1 npm run test:browser -- src/features/player/components/playlistWheelReadiness.browser.test.mjs` | 通过（2560×1440，`browse` + `active` `6/6`，`entered: 70`） | 验证 `optionalLimit = 180` 与孤立滚轮保护 |
| 封面方向顺序 | `npm run test:browser -- src/features/player/components/playlistCoverDirection.browser.test.mjs` | 通过（`level 0 / 2 / 5`） | — |
| 窗口卡片与快速切换 | `npm run test:browser -- src/features/player/components/playlistTileContentWindow.browser.test.mjs` | 通过（`level=2`，`firstPaintMounted: 64`） | 仅运行默认 `level=2` |
| 文档检查 | `npm run docs:check` | 通过（443 篇，0 项问题） | 终稿写入后已再次复核 |
| 进程清理检查 | `Get-Process` | 通过（`STRAY_SPMUSIC=0`） | 无残留 `spmusic_bench` / Vite 进程 |
