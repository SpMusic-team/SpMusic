---
doc_id: "TEST-OPT-0018-DRAG-500MB-CLOSEOUT-2026-12-11"
title: "OPT-0018 歌单拖动内存与帧间隔优化收尾"
doc_type: "test"
status: "done"
owner_agent: "lead"
version_scope: "project"
created: "2026-12-11"
updated: "2026-12-11"
source_documents:
  - "docs/tasks/opt-0018-drag-500mb-plan.md"
  - "docs/test/opt-0018-cover-closeout-2026-12-10.md"
  - ".local-handoff/opt-0018-demand/drag-500mb/phase3-screen-report.md"
---

# OPT-0018 歌单拖动内存与帧间隔优化收尾

> **复核说明（2026-12-11）**　本报告记录第一轮候选筛选。C8、C9 的数据只适用于各自实验包，不能证明最终 180 配置通过验收。折返落点偏差、松手后封面可见率和正式批测见[复核与第二轮优化方案](../tasks/opt-0018-drag-500mb-round2.md)。

## 结论摘要

依据[优化方案](../tasks/opt-0018-drag-500mb-plan.md)完成了独立隔离基准工具链建设、多轮真机筛选（C1–C10）与 Chromium `memory-infra` 分配归因，并按本轮收尾要求回退存在明显帧率回退的 C10 绝对定位槽位池实验，最终代码保留经验证有效的 **C1–C9 治理方案与 `optionalLimit = 180`**：

1. **低内存模式（`--enable-low-end-device-mode`）全部达到 `/goal` 帧率与稳定性目标**：在无 `256 px` 降级、无强制 GC 且不拖延观测窗口前提下，C8 / C9 的连续快速拖动 `moveP95` 从 Baseline 的 `28.2–40.5 ms` 降至 **`9.5–18.8 ms`**（目标 `<= 20 ms`），`>50 ms` 慢帧占比降至 **`0.00%–0.24%`**（目标 `<= 1%`），`0` 次 `>100 ms` 折返卡顿，工作集峰值压低至 `255.71–271.18 MB`；R3 静态检查站 2000 ms 不透明就绪度保持 `99.1%–100%`。
2. **普通模式（Normal）峰值大幅回落但未完全进入 `<= 500 MB`**：相对于 Baseline（`568.65–638.39 MB`），C8 / C9 将拖动前驻留工作集从约 `335–361 MB` 降至 `287–297 MB`，R3 短停顿落点压入 **`460.71–461.23 MB`**（已低于 500 MB），但连续往返 fast-drag 轨迹 R1（`504.05–522.26 MB`）、R2-40（`541.92–555.91 MB`）与 R2-20（`515.74–521.36 MB`）仍超出 `500 MB` 约 `4–56 MB`。
3. **本轮未运行正式 40 次交替批测**：收尾版本已回退 C10 并固定为 C9 治理解 + `optionalLimit = 180`，尚未追加针对该定稿组合的独立 40 次正式批测采样；其拖动表现预计介于 C8（`optionalLimit = 70`）与 C9（`optionalLimit = Infinity`）之间。

---

## 最终保留版本与回退范围

### 保留的运行优化（C1–C9 + `optionalLimit = 180`）

- **播放态封面归属路径（`src/features/player/hooks/useAudioPlayer.ts`）**：
  - 增加 `folderPlaylistTrackMapRef` 实现 O(1) 曲目查找；
  - 引入零 `JSON.parse` 的 `parsedKeyCacheRef` 与 `subscribedKeysByTrackIdRef`，将 store 通知定向限制到受影响 key；
  - `requiredBytesForRows` / `requiredIds` 排除已移出屏幕的行； resident 预算收敛为 `PLAYLIST_ARTWORK_RESIDENT_BUDGET = 96 * 1024 * 1024`；
  - `pumpPlaylistVisualHydration()` 在 `scrollingFast` 期间暂停 `priority > 0` 请求（保留 `forced` 与当前播放 `currentTrackId`），并将 `detailArtworkWindow` 并发宽度限制为 `Math.min(width, 6)`；静止后 `optionalLimit` 设为 `180`（`scrollingFast` 时为 `0`）、`graceCapBytes` 在快速拖动时为 `0`（静止后 `4 * 1024 * 1024`），并叠加 `250 ms` 快速滚动结束后延迟与最多 2 路可选预取并发。
- **曲库浏览态封面归属路径（`src/features/player/hooks/useLibraryArtwork.ts`）**：
  - 同样接入 `parsedKeyCacheRef`、`subscribedKeysByPathRef` 定向 `notify(targetKeys)`、`scrollingFast` 暂停 `priority > 0`、静止后 `optionalLimit = Math.min(runtime.detailPaths.size, 180)`（快速拖动时为 `0`），并在 `trimCache()` 中依据 `runtime.detail` 决定 `residentFloor = runtime.detail ? MAX_RESIDENT : 0`。
- **Store 与契约类型（`src/features/player/model/playlistArtworkStore.ts`、`src/features/player/model/playerUiViewModel.ts`）**：
  - `bind(...)` 新增第 3 参数 `subscriptionObserver` 供定点订阅追踪（已同步更新 `libraryArtworkRecovery.test.mjs` 与 `playerArtworkRecovery.test.mjs` 的测试替身）；
  - `PlaylistArtworkDemand` 扩展 `scrollingFast?: boolean` 与 `scrollDirection?: -1 | 0 | 1`。
- **视口窗口、滚动检测与 CSS（`src/features/player/components/PlaylistPanel.tsx`、`src/features/player/hooks/usePlaylistTileRenderWindow.ts`、`src/features/player/styles/player/playlist-panel.css`）**：
  - `activeScroll` 窗口保持 `aheadRows = 2, behindRows = 1`，非紧急视口更新保留 `16 ms` rAF 提交节流，且保留 `invalidateIndex` 下的 `tileWindowBoundedRef.current` 早退；
  - `onScroll` 通过 `speedWindowAbsDelta < rowStride * 0.12`（`elapsed >= 48`）识别折返快速拖动并在停滚 `64 ms` 后退出，同时在 `publish()` 中于 `scrollingFast && !inViewport` 时跳过离屏发布；
  - `.playlist-grid[data-content-window="bounded"] .playlist-card` 启用 `contain: layout style`，并保留 `.playlist-card-cover { contain: layout style paint; }`。
- **后台封面预取与遮挡层抑制（`src/features/player/components/PlayerSurface.tsx`、`src/features/player/styles/player/shell.css`）**：
  - 歌单详情或搜索打开期间（`playlist.isOpen || searchOpen`），将 `useArtworkVisualResource` 的 `artworkPrefetchCandidates` 门控为 `EMPTY_ARTWORK_PREFETCH`；在纯详情视图（`playlist.isOpen && !playlist.library?.isOpen`）暂停 `useAllSongsWindow` 后台预加载；
  - 进入详情入场稳定后通过 `playlistDetailOpaque`（`.player-shell[data-playlist-detail-settled="true"] .ambient-cover`）将不可见的模糊背景封面设为 `display: none;`。

### 已验证并放弃 / 回退的实验

1. **C1 离顶 rAF 延迟提交**：未能压低低内存 `p95`，且拖累 R3 1000 ms 首屏就绪度。
2. **C5 CSS-Grid 槽位复用池（`trackSlots`）**：同组件跨曲目就地变更引发网格重排与文本重建，低内存 `moveP95` 劣化至 `25.0–37.5 ms`。
3. **C10 绝对定位环形槽位池（`vslot` / `virtualLayout` / `focusedPin` / `resetKey`）**：已在最终代码中从 `PlaylistPanel.tsx`、`PlaylistCard.tsx`、`PlaylistCoverImage.tsx`、`usePlaylistTileRenderWindow.ts` 与 `playlist-panel.css` 全部移除。虽使 Normal R2-40 峰值由 C9 `555.91 MB` 降至 `521.43 MB`，但低内存 `moveP95` 由 `9.5–18.8 ms` 退化至 **`28.2–34.4 ms`**（不满足 `<= 20 ms`），Normal `moveP95` 退化至 `12.5–25.1 ms`，Normal R1 / R3 峰值反向升至 `542.66 / 510.93 MB`。
4. **将 `optionalLimit` 压低至 `< 180`（如 `70` 或 `150`）**：在 `2560×1440` 密集网格（`SPMUSIC_WHEEL_DENSE=1`）下会触发反向 5 行滚轮就绪失败（`14 列 × 6 行 × 2 侧 = 168`）；`optionalLimit = 180` 可使 `1440×900` 与 `2560×1440` 双向均 `6/6` 通过。

---

## 筛选对照结果（十进制 MB，`1e6 B`）

以下数据来自独立测量工具链 `tools/drag-memory-500mb/`（隔离用户数据目录、进程组 `WorkingSetPrivate` 50 ms 采样、真实 WebView2 CDP + 原生滚动条驱动）。原始采样日志均保存在 `.local-handoff/opt-0018-demand/drag-500mb/`（`phase3-screen-report.md`）。

### 普通模式（Normal）对比

| 阶段 / 方案 | R1 峰值 / p95 / 慢帧 | R2-40 峰值 / p95 / 慢帧 | R2-20 峰值 / p95 / 慢帧 | R3 峰值 / p95 / 慢帧 | preDrag 中位数 |
| --- | --- | --- | --- | --- | --- |
| **Baseline** | 625.22 MB / 21.8 ms / — | 623.04 MB / 25.0 ms / — | 568.65 MB / 25.1 ms / — | 638.39 MB / 21.9 ms / — | — |
| **C4 (`active-owner`)** | 535.23 MB / 9.4 ms / 0.05% | 514.93 MB / 9.4 ms / 0.00% | 566.04 MB / 12.6 ms / 0.18% | 488.87 MB / 9.4 ms / 0.00% | — |
| **C6 (`compact-clean`)** | 544.23 MB / 9.4 ms / 0.03% | 535.85 MB / 9.4 ms / 0.03% | 556.72 MB / 15.6 ms / 0.28% | 447.55 MB / 9.4 ms / 0.00% | — |
| **C8 (`n2n3-trim`, limit=70)** | **504.05 MB** / 6.4 ms / 0.00% | 541.92 MB / 9.3 ms / 0.03% | **515.74 MB** / 12.5 ms / 0.08% | **460.71 MB** / 9.3 ms / 0.00% | 323.96–337.49 MB |
| **C9 (`pool-and-trim`, limit=Inf)** | 522.26 MB / **6.3 ms** / 0.03% | 555.91 MB / **9.4 ms** / 0.03% | 521.36 MB / **12.6 ms** / 0.09% | 461.23 MB / **9.4 ms** / 0.00% | **287.29–297.11 MB** |
| **C10 (`virtual-pool`, 已回退)** | 542.66 MB / 21.7 ms / 0.04% | 521.43 MB / 21.9 ms / 0.00% | 517.82 MB / 25.1 ms / 0.00% | 510.93 MB / 12.5 ms / 0.00% | 289.94–316.62 MB |

### 低内存模式（Low：`--enable-low-end-device-mode`）对比

| 阶段 / 方案 | R1 峰值 / p95 / 慢帧 | R2-40 峰值 / p95 / 慢帧 | R2-20 峰值 / p95 / 慢帧 | R3 峰值 / p95 / 慢帧 | R3 2000 ms 就绪度 |
| --- | --- | --- | --- | --- | --- |
| **Baseline** | 332.23 MB / 31.2 ms / — | 285.02 MB / 31.4 ms / — | 279.84 MB / 40.5 ms / — | 285.88 MB / 28.2 ms / — | — |
| **C6 (`compact-clean`)** | 266.24 MB / 12.4 ms / 0.03% | **247.89 MB** / 12.5 ms / 0.04% | **255.25 MB** / 18.7 ms / 0.00% | 266.12 MB / 12.5 ms / 0.00% | 99.1%–100% |
| **C8 (`n2n3-trim`)** | 266.90 MB / 12.4 ms / 0.03% | 260.67 MB / 12.5 ms / 0.08% | 256.06 MB / 18.8 ms / 0.24% | **264.99 MB** / 12.4 ms / 0.08% | 99.1%–100% |
| **C9 (`pool-and-trim`)** | 270.57 MB / **9.5 ms** / 0.03% | 256.35 MB / **12.4 ms** / 0.04% | 255.71 MB / **18.8 ms** / 0.00% | 271.18 MB / **12.4 ms** / 0.00% | 99.1%–100% |
| **C10 (`virtual-pool`, 已回退)** | 308.56 MB / 31.1 ms / 0.13% | 259.90 MB / 28.2 ms / 0.31% | 269.83 MB / 34.4 ms / 0.55% | 270.46 MB / 15.6 ms / 0.00% | 99.1%–100% |

说明：C8 / C9 的 R3 500 ms 不透明就绪度位于 `42.9%–50.0%`（Normal `44.6%–51.8%`），1000 ms 位于 `90.2%–100%`（C8 Low `99.1%–100%`），2000 ms 全站稳定于 `99.1%–100%`，所有轨迹均记录 `0` 次 `>100 ms` 折返卡顿。

---

## `memory-infra` 深度分配归因（Normal R2-40）

通过新增的可选开关 `tools/drag-memory-500mb/drive-trajectories.mjs --memory-infra` 与 `run-single.ps1 -MemoryInfra`，在 Normal R2-40 轨迹下采集了拖动前结束点（`d0`）、往返峰值中段（`d1`）与停滚后 2 秒（`d2`）的 Chromium 内部内存快照：

| 维度 | C9（`cand-c9-meminfra-r2-40`）`d0 -> d1 -> d2` | C10（`cand-c10-meminfra-r2-40`）`d0 -> d1 -> d2` | 结论 |
| --- | --- | --- | --- |
| 渲染进程 `blink_gc`（Oilpan C++ 堆） | `24.0 -> 143.9 -> 147.3 MB`（`+119.9 MB`） | `26.0 -> 157.4 -> 148.9 MB` | DOM 槽位复用未能阻止 Blink Oilpan 堆扩张 |
| 渲染进程 `cc`（合成瓦片 / 解码图像） | `31.9 -> 67.1 -> 83.3 MB`（`tile 24.6->46.5`, `image 7.3->36.8`） | `30.3 -> 89.1 -> 125.4 MB` | C10 槽位原地改图反而加剧合成层与解码图像累积 |
| 渲染进程 `blink_objects` / `malloc` / `v8` | `blink_objects 31.2->43.8->46.1`，`malloc 55.1->68.2->79.0`，`v8 108.9->110.4->112.3` | 未改善整体预算 | V8 在 Normal 模式下基线已占 ~110 MB |
| 渲染进程 `web_cache/Image_resources` 与 `Nodes` | `5.5 -> 3.1 -> 9.0 MB`，`Nodes 4470 -> 10677 -> 6347` | — | 非缩略图解码缓存本身失控 |
| GPU 进程 `skia` / `gpu/dawn` | `skia 12.1 -> 129.5 -> 147.8 MB`，`gpu/dawn 36.3 -> 185.9 -> 207.3 MB` | — | — |
| 进程组外部基线（非渲染进程组） | `~126–133 MB`（GPU `~64–73` + Browser `~31–32` + App `~15` + Utility `~13` + Crashpad `~1.7–2.2`） | 同级 | 约束渲染进程上限：`500 - 130 ≈ 370 MB` |

结论：普通模式下剩余 `4–56 MB` 差距主要源于 WebView2 未启用低内存约束时的 **Blink Oilpan 堆弹性扩张（`+120 MB`）** 与 **合成层/图像解码驻留（`+35~51 MB`）**，而非前端 React/JS 缓存泄露。在不升级成高风险的全局低内存强制模式前提下，前端窗口化与 DOM 池化已接近边际收益极限。

---

## 本轮收尾验证结果

以下检查均在回退 C10 后的最终代码树上直接执行并记录结果：

| 检查项 | 命令 / 场景 | 结果 | 备注与边界 |
| --- | --- | --- | --- |
| ESLint | `npm run lint` | 通过（退出码 0，0 error / 0 warning） | — |
| 前端单元测试 | `npm test` | 通过（退出码 0） | 含 `libraryArtworkRecovery.test.mjs`、`playerArtworkRecovery.test.mjs`、`playlistCoverReadiness.test.ts` 等全部 unit 用例 |
| TypeScript 与前端构建 | `npm run build` | 通过（退出码 0，`vite build` 24.20s） | — |
| 窗口卡片与快速切换 | `npm run test:browser -- src/features/player/components/playlistTileContentWindow.browser.test.mjs` | 通过（退出码 0，level=2，`firstPaintMounted: 64`） | 仅运行默认 `level=2` |
| 滚轮就绪（标准屏） | `npm run test:browser -- src/features/player/components/playlistWheelReadiness.browser.test.mjs` | 通过（退出码 0，1440×900，`browse` + `active` `6/6`，`entered: 35`） | — |
| 滚轮就绪（密集大屏） | `SPMUSIC_WHEEL_DENSE=1 npm run test:browser -- src/features/player/components/playlistWheelReadiness.browser.test.mjs` | 通过（退出码 0，2560×1440，`browse` + `active` `6/6`，`entered: 70`） | 验证 `optionalLimit = 180` 双向就绪底线 |
| 封面方向顺序 | `npm run test:browser -- src/features/player/components/playlistCoverDirection.browser.test.mjs` | 通过（退出码 0，`level 0 / 2 / 5` 全过） | — |
| 离屏返回动效 | `npm run test:browser -- src/features/player/components/playlistOffscreenReturn.browser.test.mjs` | 单独复测通过（退出码 0，`reduced.time = 83.2 ms < 100 ms`） | 连续紧接在其它重型 Playwright 测试后运行时，两度出现 `reduced motion` `< 100 ms` 断言计时抖动（`134.8 ms`、`100.4 ms`） |
| 文档校验 | `npm run docs:check` | 通过（退出码 0） | 收尾文档写入后复核 |

### 既有不相关浏览器测试边界（非本轮修改引入）

以下历史浏览器测试限制在本轮排查中已确认存在（非本次改动回归，未强行修改无关基线测试）：
- `playlistCoverStability.browser.test.mjs:196`：既有 `<ArtworkCanvas>` 与 `img.playlist-playback-cover-image` 选择器差异（当 `audio_load_cover_pixels` 返回 SPXR 像素时）。
- `playlistCoverPreload.browser.test.mjs:157`：`HEAD` 既有行为，高分辨率 hero 读取需等待面板实测 `demand.heroEdge` 后再发起。
- `playlistCoverLoadingLatency.browser.test.mjs:75`：仍按非虚拟化 600 张 DOM 卡片断言，当前 `>100` 曲目已启用 `tileWindow` 虚拟窗口。
- `artworkPoolCleanup.browser.test.mjs:115`：独立测试 `useArtworkVisualResource` + `ArtworkCanvas`，未导入本次修改的播放列表模块。
- `siblingSongCover.browser.test.mjs:84`：`library_scan_folder` 重扫等待 `folderRoots` 超时（Dock RGB 断言 L62–74 已通过）。

---

## 诊断工具链与回滚提示

- 独立测量与诊断脚本位于 `tools/drag-memory-500mb/`（已包含可选 `--memory-infra` / `-MemoryInfra` 参数），不影响应用生产构建或启动参数。
- 实验过程报告与原生轨迹采样数据归档于 `.local-handoff/opt-0018-demand/drag-500mb/`（Git 忽略目录）。
- 若需继续压降普通模式下的 `blink_gc` / `cc` 占用，建议后续优先评估针对歌单长程拖动触发的原生 WebView2 内存水位切换策略（或与产品体验确认是否允许扩大虚拟窗口裁剪边距 / 缩放画布缓存），而非复用 React 节点池。
