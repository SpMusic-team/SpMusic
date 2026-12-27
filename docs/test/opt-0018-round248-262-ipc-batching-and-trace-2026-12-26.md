---
doc_id: "TEST-OPT-0018-R248-262-2026-12-26"
title: "OPT-0018 第 248 至 262 轮缩略图 IPC 合批、四代 Trace 对比与 320Hz 终测"
doc_type: "test"
status: "done"
owner_agent: "lead"
version_scope: "v0.2"
created: "2026-12-26"
updated: "2026-12-26"
source_documents:
  - "docs/test/opt-0018-round227-247-offscreen-pulse-and-codex-handoff-2026-12-26.md"
  - "docs/architecture/playlist-artwork-loading.md"
  - "src-tauri/src/lib.rs"
  - "src/features/player/services/audioCommands.ts"
  - "src/features/player/hooks/useAudioPlayer.ts"
  - "src/features/library/hooks/useLibraryArtwork.ts"
  - "src-tauri/src/audio/playlist_resize.rs"
  - "tools/drag-memory-500mb/summarize-cpu.mjs"
---

# OPT-0018 第 248 至 262 轮缩略图 IPC 合批、四代 Trace 对比与 320Hz 终测

## 范围与硬约束

在**用户可见视觉效果 100% 保持一致**（保留全部可见 `backdrop-filter: blur(10px)`、圆角、阴影、脉冲占位、清晰图淡入/淡出、键盘/焦点无障碍顺序及 JPEG 4:4:4 `11/11/11`）的前提下，于分支 `feature/opt-0018-round66-cold500`（基线 `65f589a`，未修改、未合并或推送 `develop` 的 `5c8a5a4`）完成 R248–R262 轮次审计、缩略图路径 IPC 合批（`ba72091`）、四代 `ChromeTrace` 对比、全量回归与 `320 Hz` 终测验收。

- 压测配置：隔离 Release 包 `spmusic_bench.exe`，网易-我喜欢歌单，`2560×1439`、主屏 **`320 Hz`**（`frames.refreshRateHz = 320`），冷缓存（`-CacheSeed cold -Probe light -SampleCpu -PreDragMs 3000 -PostIdleMs 15000`），`R6` 开启 `-ShiftTargets`，开启 `SPMUSIC_FIRST_SCREEN=1`，每场运行前执行 2 秒主机空闲门禁（`<= 20%`）。
- 指标口径：CPU 峰值来自 `tools/drag-memory-500mb/summarize-cpu.mjs`（20 逻辑线程归一化、右对齐约 1 秒窗口代理峰值）；整场 CPU 总秒数为 `cpu.csv` 各角色 `max(cpuMs) - min(cpuMs)` 折算秒数；内存为进程组私有工作集（十进制 MB）。账本见 `.local-handoff/opt-0018-demand/drag-500mb/r248-ledger.jsonl`。

## 本批保留提交（`65f589a..ba72091`）

| 提交 | 轮次 | 文件 | 改动与零视觉差保证 |
| --- | --- | --- | --- |
| `ba72091` | **R251b** | `src-tauri/src/lib.rs`、`src/features/player/services/audioCommands.ts` | 新增向后兼容命令 `audio_load_track_thumbnail_path_batch`（`1..=16`，同 `client_id` / `window_generation` / `max_edge == 256`），前端用 `setTimeout(flushTileBatch, 0)` 在同一宏任务内按窗口合批：1 项走单项，2 项走 `_pair`（保留 `heroPathEdgeContract.test.mjs:207` 契约），3–16 项走 `_batch`，跨窗口/跨代自动退回单项。每项独立并发进入既有有界解码许可队列并按输入顺序返回 `Ok`/`Err` |

## 只读审计与失败/回滚记录

| 轮次 | 检查对象 / 方案 | 结果 | 结论 |
| --- | --- | --- | --- |
| R248 | `useAudioPlayer.ts:5511` 播放态 UI 同步 | 已有 `audioPlaybackUiStateEqual(previousAudioState, nextAudioState)` 守卫 | 无需改动，跳过 |
| R249 | `useLibraryArtwork.ts` `replacementObserver` | 5 圈 `ChromeTrace` 仅占 `36.1 ms`（折合 20 圈约 `0.14 s`，`< 0.1%`） | 收益过小，跳过 |
| R252 | `playlist_resize.rs` `native_scaled_jpeg_inner` / `native_encode_jpeg_with_order` | 已为 `24bppBGR` 零拷贝直通 WIC 解码→编码链路 | 无需改动，跳过 |
| **R251** | `audioCommands.ts` 用 `queueMicrotask` 刷新缩略图批处理 | `low-20` 退化为 `69` 单项 / `0` 对 / `0` 批（首屏 `245 ms`、`peakMB=279.78`、`cpuAll=22.08%`、`tot=188.73 s`）；`low-r2-20` **`valid=false`**（`r2_endpoints_invalid: overHalfRow=1, maxErrRows=3.1536, productLag=true`） | **已修正**（微任务在同帧后续异步请求抵达前即刷新，全部退回单项） |
| **R251b** | 改为 `setTimeout(flushTileBatch, 0)` 合批 `3..=16` 项 | `low-20` `valid=true`、首屏 `186 ms`（`26` 单 + `5` 对 + `8` 批 + `1` 探针 + `2` 可见）、`lap0Med=214 ms`、`peakMB=285.93`、`cpuAll=20.15%`、`tot=178.27 s`；`low-repeat` `valid=true`、首屏 `185 ms`、`lap0Med=216 ms`、`cpuAll=18.69%`、`tot=179.17 s`；`low-r2-20` `valid=true`、`peakMB=266.30`、`appLap0Sec=3.00 s` | **保留**（`ba72091`） |

### 首屏 `ipc.localhost` 路径请求分布（来自 `drive.json.firstScreen.resources` 四元组）

| 样本 | 首屏 ms | 单项 `_path` | 双项 `_pair` | 批处理 `_batch` | 探针 `_probe` | 可见通知 | 合计 IPC |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `round245-final/low-20` | 197 | 26 | 29 | 0 | 0 | 2 | **57** |
| `round245-final/normal-20` | 176 | 27 | 28 | 0 | 0 | 2 | **57** |
| `round245-final/low-repeat` | 223 | 28 | 28 | 0 | 0 | 2 | **58** |
| `round251/low-20`（微任务失败） | 245 | **69** | 0 | 0 | 0 | 2 | **71** |
| `round251b/low-20` | 186 | 26 | 5 | 8 | 1 | 2 | **42** |
| `round251b/low-repeat` | 185 | 30 | 5 | 6 | 0 | 2 | **43** |
| `round257-final/low-20` | 219 | 36 | 5 | 6 | 1 | 2 | **50** |
| `round257-final/normal-20` | 198 | 32 | 5 | 8 | 1 | 2 | **48** |
| `round257-final/low-repeat-2` | **165** | 29 | 7 | 7 | 1 | 2 | **46** |
| `round257-final/low-r2-20` | 217 | 31 | 5 | 7 | 1 | 2 | **46** |
| `round244/trace`（5 圈） | 184 | 29 | 27 | 0 | 0 | 2 | **58** |
| `round254/trace`（5 圈） | **163** | 29 | 6 | 6 | 1 | 2 | **44** |

## 四代 `ChromeTrace` 对比（5 圈 70 落点，流式精确解析）

数据直接来自 `.local-handoff/opt-0018-demand/drag-500mb/{round209/trace-final,round241/trace,round244/trace,round254/trace}/chrome-trace.json`（按括号深度流式解析全部顶层事件，`ipc.localhost` 按 `ResourceSendRequest` 统计）。

| 指标 | `R209` (`a43f091`) | `R241` (`b5d461e`) | `R244` (`2ca4d12`) | **`R254` (`ba72091`)** | `R244 → R254` | `R209 → R254` |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 首屏就绪 ms | 192 | 190 | 184 | **163** | **-21 ms** | **-29 ms** |
| **`ipc.localhost` 请求数** | 1,034 | 1,048 | 1,062 | **670** | **-392 (-36.9%)** | **-364 (-35.2%)** |
| — `_path` / `_pair` / `_batch` | 270 / 690 / 0 | 284 / 683 / 0 | 271 / 690 / 0 | **241 / 186 / 143** | 双项转合批 | 双项转合批 |
| — `audio_get_state` / `warm` | 62 / 12 | 69 / 12 | 88 / 13 | 88 / 12 | 持平 | 采样窗口一致 |
| **`UpdateLayoutTree`** | `8,656 / 2,175.2 ms` | `9,862 / 2,331.0 ms` | `2,988 / 1,500.2 ms` | **`2,881 / 1,425.2 ms`** | **-75.0 ms** | **次数 -66.7% / -750.0 ms** |
| **`Paint#doc`** | `3,848 / 1,235.1 ms` | `3,919 / 1,258.4 ms` | `2,421 / 1,098.4 ms` | **`2,433 / 1,068.0 ms`** | **-30.4 ms** | **次数 -36.8% / -167.1 ms** |
| **`Paint`** | `19,902 / 2,360.0 ms` | `20,045 / 2,390.0 ms` | `18,480 / 2,218.4 ms` | **`18,419 / 2,155.5 ms`** | **-62.9 ms** | **-204.5 ms** |
| **`RasterTask`** | `19,699 / 5,773.6 ms` | `19,788 / 5,885.9 ms` | `19,271 / 5,734.8 ms` | **`18,952 / 5,452.0 ms`** | **-282.8 ms** | **-321.6 ms** |
| **`Layerize`** | `7,993 / 1,761.3 ms` | `8,980 / 1,852.4 ms` | `11,639 / 1,797.9 ms` | **`11,242 / 1,718.6 ms`** | **-79.3 ms** | **-42.7 ms** |
| **`FireAnimationFrame`** | `10,976 / 533.0 ms` | `12,218 / 592.7 ms` | `15,119 / 605.4 ms` | **`15,065 / 521.8 ms`** | **-83.6 ms** | **-11.2 ms** |
| `Layout` | `727 / 745.6 ms` | `737 / 771.1 ms` | `729 / 748.1 ms` | **`710 / 724.5 ms`** | -23.6 ms | -21.1 ms |
| `FunctionCall` | `64,670 / 3,477.3 ms` | `66,137 / 3,636.1 ms` | `68,387 / 3,646.9 ms` | **`64,360 / 3,625.6 ms`** | **-4,027 次** | -310 次 |
| `SoftwareImageDecodeCache` | `19,844 / 2,105.8 ms` | `20,277 / 2,079.1 ms` | `19,073 / 2,074.4 ms` | `18,973 / 2,091.8 ms` | 持平（约 `2.09 s`） | 持平 |

> 说明：本表 `SoftwareImageDecodeCache` 统计包含全部名称含该前缀的 Trace 子事件（计数约 `1.9–2.0 万`，与此前报告按子集过滤的 `1.18–1.20 万` 口径不同，但总耗时均稳定在约 `2.05–2.11 s`）。

## R256 全量回归门禁（`ba72091`）

- `npm run lint`：通过（0 errors）。
- `npm test`：通过（全量单元测试通过）。
- `npm run build`：通过（`tsc -b && vite build`，耗时 `23.00 s`）。
- 6/6 核心浏览器测试（临时 Vite 已在 `finally` 清理）：
  - `playlistWheelReadiness.browser.test.mjs`：通过
  - `playlistTileContentWindow.browser.test.mjs`：通过
  - `playlistCoverPlaceholder.browser.test.mjs`：通过
  - `playlistCoverPreload.browser.test.mjs`：通过
  - `playlistCoverReveal.browser.test.mjs`：通过（`9 passed`）
  - `playlistManagementMotion.browser.test.mjs`：通过
- Rust 隔离 `.manifest` 测试（`--test-threads=4`）：
  - `audio::cover`：`111 passed; 0 failed; 2 ignored`
  - `playlist`：`143 passed; 0 failed; 4 ignored`

## R257 最终 `320 Hz` 验收套件（对比 `R208-final` 与 `R245-final`）

运行二进制：`.local-handoff/opt-0018-demand/drag-500mb/round251b/bin/spmusic_bench.exe`（对应精确提交 `ba72091`）。

| 指标 | R245 `low-20` | **R257 `low-20`** | R245 `normal-20` | **R257 `normal-20`** | R245 `low-rep` | **R257 `low-rep-2`** | R245 `R2-20` | **R257 `R2-20`** |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 有效 / 宿主空闲 | 是 / 13.32% | **是 / 11.76%** | 是 / 10.90% | **是 / 13.36%** | 是 / — | **是 / 12.23%** | 是 / — | **是 / 10.94%** |
| **进程组峰值 MB** | 285.53 | **274.94** | 281.48 | **278.03** | 287.80 | **279.32** | 273.22 | **267.70** |
| L19 / `gpuL19` MB | 252.33 / 47.42 | 253.34 / 54.26 | 252.34 / 44.73 | 261.48 / 52.32 | 253.45 / 49.91 | 260.85 / 49.43 | — | — |
| `moveP95 / P99` ms | 6.3 / 9.4 | **6.3 / 9.4** | 6.3 / 9.4 | 6.3 / 12.4 | 6.3 / 9.5 | **6.3 / 9.4** | 6.3 / 12.5 | **6.3 / 12.5** |
| 首屏 / 中位 / 最慢 ms | 197 / 235 / 333 | 219 / **227** / 376 | 176 / 237.5 / 380 | 198 / **230.5** / 418 | 223 / 237.5 / 341 | **165 / 228.5** / 376 | 247 | **217** |
| `gt500` / 松手最长(超50ms) | 0 / 31.2(0) | **0 / 28.2(0)** | 0 / 34.3(0) | **0 / 28.2(0)** | 0 / 31.2(0) | **0 / 31.2(0)** | 0 / 15.7(0) | **0 / 12.5(0)** |
| CPU 全程 / 回访 % | 19.29 / 15.06 | 21.84 / **13.39** | 20.27 / 13.12 | 20.71 / 14.64 | 19.67 / 14.81 | **19.57** / 15.33 | 14.92 / 12.85 | 17.00 / **12.78** |
| 整场总 CPU 秒 | 176.75 | 180.06 | 177.95 | 183.38 | 174.50 | 179.80 | 36.27 | **35.53** |
| `renderer` / `app` 秒 | 93.19 / 20.14 | 94.31 / 20.70 | 92.77 / 19.30 | 96.19 / 20.00 | 93.48 / 18.81 | 94.98 / 19.73 | 11.50 / 16.16 | 11.72 / 16.22 |
| `gpu` / `brw` 秒 | 34.88 / 27.84 | 36.42 / 28.38 | 35.78 / 29.56 | 39.23 / 27.52 | 34.80 / 26.75 | 35.22 / 29.48 | 7.02 / 1.34 | **5.64** / 1.73 |
| `appLap0Sec` | 10.17 | 11.25 | 9.33 | 10.50 | 9.41 | 9.98 | 3.17 | 3.28 |

### 阶段拆分（`R257-final` `cpu.csv`，单位：秒）

| 样本 | `PRE` (`tot`/`app`/`ren`/`gpu`/`brw`) | `L0` (`tot`/`app`/`ren`/`gpu`/`brw`) | `L1-9` (`tot`/`app`/`ren`/`gpu`/`brw`) | `L10-19` (`tot`/`app`/`ren`/`gpu`/`brw`) | `POST` |
| --- | --- | --- | --- | --- | --- |
| `low-20` | `11.91` (`6.61`/`3.27`/`1.41`/`0.58`) | `26.70` (`11.44`/`9.63`/`2.91`/`2.63`) | `69.50` (`2.09`/`38.63`/`16.72`/`12.02`) | `70.17` (`0.45`/`41.59`/`15.14`/`12.95`) | `1.78` |
| `normal-20` | `11.80` (`6.75`/`2.81`/`1.58`/`0.55`) | `26.98` (`10.66`/`10.73`/`3.19`/`2.23`) | `70.03` (`1.92`/`38.22`/`16.95`/`12.88`) | `72.64` (`0.58`/`43.03`/`17.27`/`11.70`) | `1.92` |
| `low-repeat-2` | `11.83` (`6.73`/`3.03`/`1.48`/`0.45`) | `24.50` (`10.28`/`9.14`/`2.59`/`2.27`) | `70.88` (`2.00`/`40.64`/`15.41`/`12.81`) | `71.05` (`0.55`/`41.20`/`15.59`/`13.69`) | `1.55` |
| `low-r2-20` | `11.44` (`6.44`/`3.09`/`1.31`/`0.52`) | `8.42` (`3.47`/`2.95`/`1.39`/`0.50`) | `12.20` (`4.83`/`4.75`/`2.08`/`0.55`) | `1.27` (`0.44`/`0.48`/`0.28`/`0.03`) | `2.20` |

### 被排除的无效样本（诚实记录）

- `round257-final/low-repeat`（`idle=17.38%`）：因宿主瞬时调度抖动触发 `sampler_invalid: ticks=2250, postPressTicks=2143, maxIntervalMs=157, criticalZeros=0, groupZeros=0, helperZeros=19`（`valid.overall = false`），已排除出正式对比，由 `low-repeat-2` 补跑替代。该样本自身业务指标同样无超限：`peakMB=287.28`、`firstScreen=234 ms`、`lap0Med/Max=191/334 ms`、`gt500=0`、`rel0Max=31.2(0)`、`cpuAll=19.26%`、`tot=176.55 s`。

### 3 场 `R6` 20 圈均值与结论（`R208-final` → `R245-final` → `R257-final`）

- **对比基线参考**（详见上篇报告）：`R208-final`（`a43f091`）3 场 `R6` 峰值 `272.87–278.28 MB`、总 CPU `176.11–182.69 s`、`R2-20` 总 CPU `45.00 s`（`262.80 MB`）。
- **峰值内存**：`R245-final` 均值 `284.94 MB` → `R257-final` 均值 **`277.43 MB`**（**`-7.51 MB`**，3 场全量处于 `274.94–279.32 MB`，距 `300 MB` 上限留出 `20.7–25.1 MB` 余量；`R2-20` 降至 **`267.70 MB`**）。
- **冷落点中位与首屏**：`R245-final` 均值 `236.67 ms` / `198.67 ms` → `R257-final` 均值 **`228.67 ms`**（`-8.00 ms`）/ **`194.00 ms`**（`-4.67 ms`，`low-repeat-2` 首屏 `165 ms`、`round254/trace` `163 ms`）；全程 `gt500 = 0`、`rel0Over50 = 0`，`R2-20` 松手最长帧压至 **`12.5 ms`**。
- **诚实观测（20 圈总 CPU 噪声带）**：`R257-final` 三场 `R6` 整场总 CPU 为 `179.80–183.38 s`（均值 `181.08 s`），较 `R245-final`（`174.50–177.95 s`，均值 `176.40 s`）高 `+4.68 s`，处于宿主/WebView2 噪声带内（同二进制 `round251b` 两场为 `178.27 s / 179.17 s`）；`R2-20` 总 CPU 由 `36.27 s` 降至 **`35.53 s`**（`gpu` `7.02 → 5.64 s`），较 `R208-final`（`45.00 s`）累计降 **`-21.0%`**。合批带来的确定收益体现在 **5 圈 IPC 请求 `-36.9%`（`1,062 → 670`）** 与 **5 圈光栅化/布局/绘制链条全面下降（`RasterTask -282.8 ms`、`FireAnimationFrame -83.6 ms`、`Layerize -79.3 ms`、`UpdateLayoutTree -75.0 ms`、`Paint -62.9 ms`）**。

### JPEG 4:4:4 SOF0 审计（`round257-final/low-2-j2check`）

- 核验 `1,651 / 1,651` 份 `-j2.jpg` 缩略图：`counts = {"11/11/11": 1651}`（**100% JPEG 4:4:4**），`bad = 0`，`ISO_ROOT_CLEANED = true`（该短跑仅用于落盘审计，`PostIdleMs=5000` 实测 `coverageActualSec=1.98` 触发预期短覆盖标记，不影响编码审计）。

## 剩余架构与视觉权衡（未改动）

1. **零视觉差但受契约约束**：`R237`（移除 `PlaylistCard.tsx:257` 的 `key={track.id}` 复用 `<img>`）仍受 `playlistCoverReveal.browser.test.mjs:192` 的旧节点断连断言约束，未擅自放宽测试。
2. **需视觉/画质权衡的剩余大头**（均未合入）：
   - Hero 3 处高不透明背景上的 `backdrop-filter: blur(10px)`（历史消融 `R180a`：`peakMB -9.52 MB`、`gpu CPU -15.3%`、总 CPU `-10.18 s`）；
   - `2560×1440` level 2 网格的 `256×256 → 128×128` 重复软解缩放（5 圈 `SoftwareImageDecodeCache` 稳定在约 `2.09 s`）。
