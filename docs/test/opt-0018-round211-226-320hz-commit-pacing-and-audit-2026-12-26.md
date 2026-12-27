---
doc_id: "TEST-OPT-0018-R211-226-2026-12-26"
title: "OPT-0018 第 211 至 226 轮零视觉差单变量证伪与 320Hz 热点深剖"
doc_type: "test"
status: "done"
owner_agent: "lead"
version_scope: "v0.2"
created: "2026-12-26"
updated: "2026-12-26"
source_documents:
  - "docs/test/opt-0018-round193-210-offscreen-hero-dock-and-wic-2026-12-26.md"
  - "src-tauri/src/audio/cover_pixels/playlist_resize.rs"
  - "src-tauri/src/audio/playlist_cover.rs"
  - "src-tauri/src/audio/cover_pixels.rs"
  - "src-tauri/src/webview_gestures.rs"
  - "src/features/player/hooks/useAudioPlayer.ts"
  - "src/features/player/services/playlistCoverPathLane.ts"
  - "src/features/player/hooks/usePlaylistTileRenderWindow.ts"
  - "src/features/player/components/PlaylistPanel.tsx"
  - "src/features/player/styles/player/playlist-playback-dock.css"
  - "tools/drag-memory-500mb/summarize-cpu.mjs"
---

# OPT-0018 第 211 至 226 轮零视觉差单变量证伪与 320Hz 热点深剖

## 范围与结论

接续 `feature/opt-0018-round66-cold500` 的已验证零视觉差基线 `4a83668`（未修改、未合并或推送 `develop` 的 `5c8a5a4`），在**用户可见视觉效果 100% 保持一致**（磨砂玻璃、圆角、阴影、脉冲占位、淡入/淡出动画、JPEG 4:4:4 `11/11/11` 与焦点无障碍不变）的硬约束下，执行了第 211–218 轮单变量实证实验与 `round209/trace-final` 全量根因拆解。

- **本批保留提交**：无（`R211`、`R215`、`R216`、`R218` 四轮单变量改动均在真机 `320 Hz` 实测中被证伪并彻底回滚，`HEAD` 维持干净基线 `4a83668`）。
- **早停触发**：`R216` 与 `R218` 连续两轮未取得净收益（`R217` 经源码核实已存在 `16 ms` 合批定时器），按计划早停，不追加无证据的改动，也不为凑数据重复执行 `R208-final` 已验证的终测套件。
- **压测口径**：隔离 Release 包 `spmusic_bench.exe`，网易-我喜欢歌单（1,809 首），`2560×1439`、`320 Hz`（`frames.refreshRateHz = 320`），`-Mode low -Trajectory R6 -Laps 20 -CacheSeed cold -Probe light -ShiftTargets -SampleCpu -PreDragMs 3000 -PostIdleMs 15000`，`SPMUSIC_FIRST_SCREEN=1`，每次运行前执行 2 秒主机空闲门禁（`<= 20%`）。账本见 `.local-handoff/opt-0018-demand/drag-500mb/r211-ledger.jsonl`。

## 单轮实验与回滚汇总（对比 `R208-final`）

| 轮次 / 基线 | 方案 | 宿主空闲 | 峰值 / L19 MB | `gpuL5` / `gpuL19` MB | 首屏 / 中位 / 最慢 ms | `moveP95/P99` / 松手最长(超50ms) | `cpuAll` / 回访 % | 整场 CPU 秒 (`app`/`ren`/`gpu`/`brw`) | 结论 |
| --- | --- | ---: | --- | --- | --- | --- | --- | --- | --- |
| `R208-final low-20` | 基线 `a43f091` | 11.13% | 275.34 / 246.14 | — / 38.81 | 238 / 239 / 336 | 6.3/9.4 / 28.2(0) | 20.16 / 13.96 | 179.22 (`19.50`/`96.86`/`34.59`/`27.58`) | 基线 |
| `R208-final low-rep` | 基线复跑 `a43f091` | 11.02% | 272.87 / 253.25 | — / 39.85 | 200 / 231 / 397 | 6.3/9.4 / 28.1(0) | 20.99 / 12.64 | 182.69 (`19.00`/`96.39`/`35.88`/`30.97`) | 基线 |
| R211 | `playlist_resize.rs` `FlatSpans` 32 项线程缓存 + `ROW_BUF` 复用 | 12.07% | 286.87 / 253.81 | 24.40 / 32.51 | 178 / 237 / 399 | 6.3/12.4 / 28.1(0) | 19.69 / 14.07 | 186.17 (`19.58`/`99.03`/`35.86`/`31.16`) | **回滚**（111/111 Rust 单测通过，但 `appLap0Sec=10.22s`、`tot=186.17s` 均无收益且峰值升至 `286.87 MB`） |
| R215 | `useAudioPlayer.ts` + `playlistCoverPathLane.ts` 回访跳过已呈递路径的离屏 `predecodeCoverImage` | 11.41% | 274.76 / 252.17 | 24.29 / 34.74 | 234 / 240 / 387 | 6.3/9.5 / 28.2(0) | 21.62 / 13.81 | 187.20 (`20.97`/`99.06`/`35.67`/`30.91`) | **回滚**（`lint`、路径/呈递单测与 `build` 通过，但 `brw` 未降且总 CPU 升至 `187.20s`） |
| R216 | `PlaylistPanel.tsx` + `playlist-playback-dock.css` 淡出完成后置 `data-actions-settled-hidden="true"` 并隐藏绘制与 `backdrop-filter` | 11.76% | 279.62 / 240.57 | 24.49 / 34.39 | 175 / 237 / 376 | 6.3/12.5 / 34.5(0) | 20.86 / 15.85 | 186.39 (`20.63`/`99.75`/`35.78`/`29.73`) | **回滚**（`lint` 与 `playlistManagementMotion` 通过，但 `gpu=35.78s`/`tot=186.39s` 与 `R211`/`R215` 同噪声带） |
| R217 | `useAudioPlayer.ts` 核查 `rAF` 视觉合批 | — | — | — | — | — | — | — | **跳过**（核实 `useAudioPlayer.ts:3851` 已是 `setTimeout(flushPendingPlaylistVisualUpdates, 16)`，上限 28 项或可见项全就绪） |
| R218 (第 1 场) | `usePlaylistTileRenderWindow.ts` 已覆盖视口节流由嵌套 `3.125 ms` `rAF` 改为剩余 `<= 16 ms` `setTimeout` | 10.66% | 285.38 / 255.31 | **33.96 / 50.75** | 189 / 234 / 338 | 6.3/9.4 / 28.2(0) | 20.30 / 13.42 | 178.67 (`18.88`/`94.92`/`35.25`/`29.05`) | 初测 CPU 低但 `gpuL5`/`gpuL19` 异常抬高，触发复跑 |
| R218 (复跑) | 同上 `round218/bin` | 11.21% | **290.93** / 261.72 | **35.52 / 55.44** | 227 / 234.5 / 331 | 6.3/9.5 / 31.3(0) | 20.28 / 14.33 | 184.58 (`19.45`/`98.80`/`35.61`/`30.23`) | **回滚**（两场 `gpuL5`/`gpuL19` 稳定升高 `+10–16 MB`，GPU 峰值达 `59.21/65.06 MB`，且复跑 CPU 回弹至 `184.58s`） |

> 所有实验均满足 `valid=true`、`gt500=0`、`rel0Over50=0`、`maxLandingErrRows=0.3732`。`R212`（`playlist_cover.rs`）与 `R213`（`cover_pixels.rs`）仅做只读审计，因下述分圈 CPU 数据证实瓶颈已不在 Rust 端，未做无收益微改。

## 分圈 CPU 构成剖析（为何停止继续微调 Rust）

按 `drive.json` 手势时间戳与 `cpu.csv` 累计毫秒值对齐（`L0`、`L1-9`、`L10-19` 四进程之和为 `sum`）：

| 场次 | `L0` (`app`/`ren`/`gpu`/`brw` = `sum`) | `L1-9` (`app`/`ren`/`gpu`/`brw` = `sum`) | `L10-19` (`app`/`ren`/`gpu`/`brw` = `sum`) |
| --- | --- | --- | --- |
| `R208-final low-20` | `9.91 / 9.80 / 3.20 / 2.67 = 25.58s` | `2.05 / 38.98 / 12.14 / 10.63 = 63.80s` | `0.58 / 44.08 / 17.36 / 13.28 = 75.30s` |
| `R208-final low-rep` | `9.81 / 9.58 / 2.89 / 2.83 = 25.11s` | `1.84 / 40.27 / 15.16 / 13.59 = 70.86s` | `0.39 / 42.05 / 15.09 / 13.72 = 71.25s` |
| `R211 low-20` | `10.22 / 9.41 / 2.52 / 2.86 = 25.00s` | `1.69 / 40.02 / 13.77 / 13.28 = 68.75s` | `0.38 / 45.36 / 17.83 / 14.20 = 77.77s` |
| `R215 low-20` | `10.56 / 10.47 / 2.39 / 2.72 = 26.14s` | `2.38 / 41.92 / 15.13 / 12.50 = 71.92s` | `0.73 / 42.23 / 16.17 / 14.84 = 73.98s` |
| `R216 low-20` | `10.58 / 9.27 / 2.70 / 2.45 = 25.00s` | `2.19 / 42.25 / 15.00 / 11.80 = 71.23s` | `0.55 / 43.19 / 15.91 / 14.70 = 74.34s` |
| `R218 low-20` | `9.59 / 9.94 / 3.42 / 2.92 = 25.88s` | `1.86 / 39.08 / 12.00 / 11.41 = 64.34s` | `0.44 / 41.13 / 18.08 / 13.66 = 73.30s` |
| `R218 low-rep` | `8.97 / 11.61 / 2.36 / 2.97 = 25.91s` | `2.23 / 39.52 / 15.75 / 13.22 = 70.72s` | `0.84 / 41.95 / 15.05 / 13.14 = 70.98s` |

核心事实：在回访期 `L10-19` 中，Rust `app` 进程仅消耗 **`0.38–0.84s`（< 1%）**，而 WebView2 的 `renderer`（`41–45s`）、`gpu`（`15–18s`）与 `browser`（`13–15s`）合计 **`71–78s`**，是决定整场 CPU 开销的绝对主体。

## `round209/trace-final/chrome-trace.json` 深度拆解（5 圈 70 落点）

对 `R209` 原始渲染进程 Trace（`PROCESSES = Renderer pid=10416`）与产物偏移定位结果：

- **资源与软件解码**：
  - `ResourceSendRequest` 共 `8,819` 次，其中 `https://coverthumb.localhost` 虚拟主机（`webview_gestures.rs`）占 **`7,785` 次**（覆盖 `1,562` 个唯一 URL，5 圈平均重复 **`4.98x`**），`http://ipc.localhost` 占 `1,034` 次；
  - `SoftwareImageDecodeCache::DecodeImageInTask` 触发 **`11,881` 次 / `2,078.7 ms`**（样本均表现为 `src_rect[0,0 256x256] → target_size[128x128]`）；
  - `EventDispatch:load` 虽达 `16,069` 次，但对应 JS 回调 `r.onload` 自身耗时仅 **`176.1 ms`**（与 `R215` 回滚相互印证）。
- **Renderer `FunctionCall` 热点反查（`dist/assets/sonner-CRH_9ILt.js`）**：
  - `D @ 2:2101`（React 调度器 `performWorkUntilDeadline`）：`890` 次 / **`1,494.2 ms`**（单次最高 `19.77 ms`，内部含 `MinorGC`、`Layout`、`UpdateLayoutTree`）；
  - `l @ 18:938668`（`usePlaylistTileRenderWindow.ts:409` `onScroll` 回调）：`891` 次 / **`474.9 ms`**（单次最高 `20.84 ms`）；
  - `h @ 10:39236`（Framer Motion `frameloop`）：`1,927` 次 / `111.5 ms`；
  - `fp @ 10:28453`（React 事件委托分发）：`22,266` 次 / `96.5 ms`；
  - `_ @ 18:979322`（`PlaylistPanel.tsx:923` `publish()`）：`826` 次 / `60.7 ms`；
  - `m @ 18:595945`（`usePlaylistControllerMotion.ts` 约 60 Hz 步进）：`1,319` 次 / `58.2 ms`。
- **`Paint` 主体分布**：`#document`（`3,848 / 1,235.1 ms`）、`SECTION.playlist-panel`（`1,105 / 671.7 ms`）、`DIV.playlist-sweep-row`（`2,063 / 230.1 ms`）、`IMG.playlist-card-cover-image`（`9,354 / 92.0 ms`）、`ASIDE.playlist-playback-dock`（`1,161 / 44.1 ms`）、`playlist-hero-shuffle-button`（`363 / 7.0 ms`）、`playlist-hero-more-button`（`363 / 3.3 ms`）。
- **额外观察**：`useLibraryArtwork.ts` 仅服务媒体库详情页（主播放列表走 `useAudioPlayer.ts`），且 `libraryArtworkRecovery.test.mjs:893,937` 显式断言其淘汰行为，未误改。

## 遗留项与需要用户决策的视觉权衡

在严格**零视觉差**约束下，`4a83668`（`R208-final`）仍为当前最优已验证基线：峰值内存 `272.87–278.28 MB`（距 300 MB 余量 `21.7–27.1 MB`）、冷缓存最慢 `336–397 ms`（`gt500=0`）、松手最长 `28.1–34.3 ms`（`rel0Over50=0`）、整场 CPU `176.11–182.69s`（`cpuAll ≈ 19.9–21.0%`、回访 `12.6–14.0%`）。

后续若想进一步把整场 CPU 压向 `<= 10%` 代理目标，实证数据表明必须跨过引擎/视觉权衡边界（以下两项均未合入，待用户拍板）：

1. **Hero 静态磨砂（历史消融 `R180a`）**：移除 `playlist-panel.css` 中背景已 `92%–94%` 不透明的 3 处 `backdrop-filter: blur(10px)`，实测可省 `peakMB -9.52 MB`、`gpu CPU -15.3%`、总 CPU `-10.18s`。
2. **占位脉冲动画（历史消融 `R174a`）**：将 `cover-placeholder-pulse` 改为静态或仅透明度/降频（影响可见脉冲效果且涉及 `playlistCoverPlaceholder.browser.test.mjs`），估计可省 `renderer CPU ~2.7–4.6s`。
3. **128 px 与 256 px 缩略图解耦**：当前 `2560×1440` level 2 网格每次软件解码都执行 `256×256 → 128×128` 降采样（5 圈 `2,079 ms`）；但保持 `256 px`（4:4:4）是既有画质契约，改动前需用户确认清晰度权衡。
