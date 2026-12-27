---
doc_id: "TEST-OPT-0018-R165-172-2026-12-26"
title: "OPT-0018 第 165 至 172 轮进度滑块合成隔离、拖动提交节流与 320 Hz 终测"
doc_type: "test"
status: "done"
owner_agent: "lead"
version_scope: "v0.2"
created: "2026-12-26"
updated: "2026-12-26"
source_documents:
  - "docs/test/opt-0018-round144-153-decode-width-and-render-2026-12-26.md"
  - "docs/test/opt-0018-round154-157-viewport-png-2026-12-26.md"
  - "docs/test/opt-0018-round158-164-row-raster-2026-12-26.md"
  - "src/features/player/styles/player/control-dock.css"
  - "src/features/player/hooks/usePlaylistTileRenderWindow.ts"
  - "src/features/player/components/PlaylistPanel.tsx"
  - "src/features/player/components/PlaylistCard.tsx"
  - "src/features/player/hooks/useLibraryArtwork.ts"
  - "src-tauri/src/audio/cover_pixels/playlist_resize.rs"
  - "tools/drag-memory-500mb/summarize-cpu.mjs"
---

# OPT-0018 第 165 至 172 轮进度滑块合成隔离、拖动提交节流与 320 Hz 终测

## 范围与统一口径

接续 Codex 第 154–164 轮工作区并提交为 `d3ab1e6`（分支 `feature/opt-0018-round66-cold500`，未修改、未合并或推送 `develop` 的 `5c8a5a4`），基于 `round164` 原始 Trace 解剖定位播放栏光栅与拖动中段提交热点，完成第 165–172 轮实证优化、全量回归与 `320 Hz` 串行终测。

- 压测配置：隔离 Release 包 `spmusic_bench.exe`，网易-我喜欢歌单（1,809 首），`2560×1440`，14 列，主屏 **`320 Hz`**（`frames.refreshRateHz = 320`），`R6` 冷缓存（`-ShiftTargets -Probe light -SampleCpu -PreDragMs 3000 -PostIdleMs 15000`），开启 `SPMUSIC_FIRST_SCREEN=1`。
- 指标口径：CPU 统一由仓库 `tools/drag-memory-500mb/summarize-cpu.mjs` 计算右对齐约 1 秒窗口代理峰值（20 逻辑线程归一化，未直接录制任务管理器）；内存为进程组私有工作集（十进制 MB）。完整账本见 `.local-handoff/opt-0018-demand/drag-500mb/r165-ledger.jsonl`。
- 画质与视觉约束：保留 JPEG 4:4:4（`11/11/11`，`-j2.jpg`）、256 px 缩略图、圆角、阴影、脉冲占位、清晰图淡入与键盘/焦点/选区无障碍行为。

## 本批提交（`ed31a11..c2d118c`）

| 提交 | 轮次 | 内容 |
| --- | --- | --- |
| `d3ab1e6` | R154–R164 | 提交 Codex 路径索引复用、完整 2×2 PNG 预缩小与 `PlaylistCard` 按需投影改动及两份报告 |
| `69f4636` | R167 | 为 `control-dock.css` 中 `data-visual-clock` 跟随态 `[data-slot="slider-thumb"]` 补充 `will-change: transform;` |
| `c2d118c` | R168 | 将 `usePlaylistTileRenderWindow.ts` 的 `FAST_SWEEP_COMMIT_MS` 从 `72` 调至 `120` |

## 第 164–169 轮 Trace 归因发现

1. **底部播放栏滑块未独立合成（R164 → R167）**：`round164/trace-baseline` 显示 `node 1723`（`2522×212`，`.playlist-playback-dock`）在 5.3 秒回访 Trace 中触发 `623` 次光栅任务（约每 `16.7–18 ms` 重绘 5 个瓦片）。检查 `control-dock.css:254-262` 确认 `[data-slot="slider-range"]` 已有 `will-change: transform;`，但 `[data-slot="slider-thumb"]` 缺失该声明。
2. **复用行槽位 DOM 重排受无障碍不变量约束（R166 已回滚）**：`round164/trace-baseline` 显示 11 个复用行节点（`backendNodeId` 不变）在 14 站内各产生 `13–15` 个 `layerId`（共 156 个）。尝试在 `PlaylistPanel.tsx` 恒定使用 `rows[slot] = element`（移除停稳后的 `rows.push`），但触发 `playlistTileContentWindow.browser.test.mjs:125` 与 `playlistWheelReadiness.browser.test.mjs:200` 的顺序 DOM/焦点要求，立即回滚、未放宽断言。
3. **静置期 `60 Hz` 底部播放栏重绘新线索（R169 诊断）**：在 `round169/trace-r168`（`-Probe diag -ChromeTrace`，独立诊断不混入正式内存统计）中，即使 `slider-thumb` 已独立合成，`lid=490` 在末尾 10 秒完全静置期间仍触发 `1,143` 次光栅任务。时间线显示每 `16.7 ms` 出现一组 `FunctionCall D (2.34 ms) → UpdateLayoutTree (1.12 ms) → Layout (0.17 ms) → Paint ASIDE.playlist-playback-dock`，留作下一阶段排查重点。
4. **`webview_memory_mode.rs` 复核**：现有启动参数已最小且合理，未发现无副作用的 `browser` 进程参数可进一步压缩 `+10 MB`（`11.5 → 22 MB`）增长，保持未改。

## 第 165–171 轮完整实验账本（`320 Hz`，统一 `summarize-cpu.mjs` 口径）

| 轮次 | 模式 | 宿主空闲 | 有效 | 保留 | 峰值 / L19 MB | `gpuL5 → gpuL19` | `moveP95 / P99` ms | 首屏 / 中位 / 最慢 ms | `gt500` | 松手最长帧(超50ms) | CPU 全程 / 回访 % | `cpuGpu` % | `appLap0Sec` |
| --- | --- | ---: | --- | --- | --- | --- | --- | --- | ---: | --- | --- | ---: | ---: |
| R165-base-low | low-20 | 11.33% | 是 | 是 | 287.29 / 265.61 | 33.40 → 43.05 | 9.3 / 12.5 | 170 / 293.0 / 423 | 0 | 31.3(0) | 24.61 / 14.62 | 2.43 | 13.77 |
| R165-base-norm | normal-20 | 10.98% | 是 | 是 | 283.81 / 252.54 | 27.47 → 37.35 | 9.3 / 12.5 | 195 / 236.5 / 425 | 0 | 28.1(0) | 20.03 / 16.17 | 2.39 | 10.19 |
| R167 | low-20 | 10.82% | 是 | 是 | 273.20 / 243.16 | 26.77 → 38.00 | 9.3 / 12.5 | 190 / 255.5 / 455 | 0 | 40.6(0) | 21.19 / 14.53 | 1.96 | 11.64 |
| R168-inv | low-20 | 10.74% | **否*** | **否** | 286.93 / 250.39 | 27.15 → 38.15 | 6.3 / 9.5 | 226 / 234.5 / 455 | 0 | 31.3(0) | 24.08 / 14.05 | 2.66 | 11.02 |
| R168-r2 | low-20-r2 | 11.29% | 是 | 是 | 283.07 / 253.97 | 26.64 → 37.16 | **6.3 / 9.4** | 177 / 241.5 / 387 | 0 | 31.2(0) | 20.67 / 14.79 | 1.86 | 10.30 |
| **R171-low** | low-20 | 11.60% | **是** | **是** | 284.66 / 249.10 | 27.80 → 37.68 | **6.3 / 9.5** | 215 / 241.5 / 385 | **0** | **28.2(0)** | 21.66 / 15.70 | 2.17 | 11.23 |
| **R171-norm** | normal-20 | 10.78% | **是** | **是** | **273.71** / 251.36 | 25.64 → 38.33 | **6.3 / 9.5** | 191 / 240.0 / 427 | **0** | **34.3(0)** | 21.08 / 15.82 | 1.88 | 11.28 |
| R171-rep | low-repeat | 10.55% | **否*** | — | 279.17 / 258.21 | 27.65 → 36.77 | 6.3 / 9.4 | 211 / 257.5 / 377 | 0 | 40.6(0) | —* | —* | 11.08 |
| **R171-rep-r2** | low-repeat-r2 | 11.64% | **是** | **是** | 282.76 / 264.82 | 32.04 → 56.73 | **6.3 / 9.4** | 220 / 238.5 / 397 | **0** | **28.1(0)** | 23.36 / 14.59 | **1.80** | 11.31 |
| **R171-r2** | low-r2-20 | 14.84% | **是** | **是** | **268.91** / — | — | **6.3 / 12.5** | 229 / — / — | **0** | **18.7(0)** | 20.45 / 12.15 | 6.27* | 3.16 |

- `*` `R168-inv` 因单次采样间隔 `120 ms` 判无效；`R171-rep` 因单次采样间隔 `301 ms` 判无效且 `summarize-cpu.mjs` 拒收 CPU 间隙，已分别干净补跑为 `R168-r2` 与 `R171-rep-r2`。
- `*` `R171-r2` 最大终点误差 `0.1021` 行，最大换向延迟 `12.03 ms`，`0` 次超 `100 ms` 停顿，含单秒 `cpuGpu = 6.27%` 尖峰。
- **最稳定可复现收益**：
  - `moveP95 / moveP99`：在全部 6 场 `R168 / R171` `20 圈 R6` 样本中稳定从 `9.3 / 12.5 ms` 降至 **`6.3 / 9.4–9.5 ms`**（帧数由 `34,518–34,653` 提升至 **`35,254–35,391`**，`-3.0 ms` / `-24%`）。
  - `cpuGpu`：有效 `R6` 场均值由 `R165` 的 `2.41%` 降至 `R167–R171` 的 **`1.93%`**（`-0.48%p` / `-20%`）。
  - 全部有效终测均 `< 285 MB`、`gt500 = 0`、`rel0Over50 = 0`、`lap0Med` 紧聚于 `238.5–241.5 ms`。

## 正确性与回归验证（R170–R171）

- **前端全量**：`npm run lint`、`npm test`、`npm run build` 均通过（构建仍提示 `> 500 kB` 分块）。
- **5 组核心封面浏览器测试**：`playlistWheelReadiness`、`playlistTileContentWindow`、`playlistCoverPlaceholder`、`playlistCoverPreload`、`playlistCoverReveal`（9/9 子场景）全部通过。
- **Rust 单元测试（40 项全通过）**：以 `cargo test --lib --no-run` 编译后，复制至 `.local-handoff/` 并附带 `src-tauri/build.rs` 同款 Common Controls v6 `.manifest` 隔离执行（直跑仍遇 Windows `0xc0000139`）：`playlist_resize` 13/13、`playlist_cover` 20/20（+3 ignored）、`windows_reduced_jpeg` 1/1、`windows_large_baseline` 1/1、`scaled_jpeg_keeps` 1/1、`library_cover_warmup` 1/1、`background_warmup_keeps_a_foreground_slot_free` 1/1、`playlist_decode_width` 2/2。
- **真实 `-j2.jpg` 采样审计**：`round171-final/low-2-j2check`（`valid = true`，`peakMB = 271.49 MB`，`-KeepIsoRoot`）扫描隔离目录全部 **1,651 张** `-j2.jpg` 缩略图，**1,651/1,651（100%）为 `11/11/11`（JPEG 4:4:4）**（另 4 张非 `-j2` 文件）；核验后已清理临时 `isoRoot`。

## 局限与后续方向

1. **CPU 峰值仍高于 `<= 10%` 目标**：有效终测 `cpuAll` 为 `21.08–23.36%`（回访 `14.59–15.82%`），尚未直接采集任务管理器曲线。
2. **后程内存仍存在缓升与 GPU 单场波动**：`R171-rep-r2` 仍出现 `gpuL19 = 56.73 MB`、`L19 = 264.82 MB`（其余两场 `gpuL19` 为 `37.68 / 38.33 MB`），三场 `browser` 均稳定 `+9.4..+10.8 MB`（`11.5–12.2 → 21.1–22.3 MB`）。多小时稳态仍未证明。
3. **待解新线索**：R169 诊断定位的静置期 `60 Hz` `FunctionCall D → UpdateLayoutTree 1.12 ms → Layout → Paint ASIDE.playlist-playback-dock` 触发 `1,143` 次光栅任务，是下一步压低 `cpuRen`/`cpuGpu` 与回访功耗的最明确切入点。
4. **既有未改问题**：Windows 直跑 `npm run test:rust --lib` 仍报 `0xc0000139`；`controllerMotion.browser.test.mjs:149` 与 `playlistCoverLoadingLatency.browser.test.mjs:115` 本批未重跑；未覆盖完整播放页进出及多小时连续压测。
