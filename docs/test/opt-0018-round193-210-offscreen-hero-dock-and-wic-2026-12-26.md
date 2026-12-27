---
doc_id: "TEST-OPT-0018-R193-210-2026-12-26"
title: "OPT-0018 第 193 至 210 轮零视觉差离屏 Hero/停靠栏治理与 WIC 工厂直建终测"
doc_type: "test"
status: "done"
owner_agent: "lead"
version_scope: "v0.2"
created: "2026-12-26"
updated: "2026-12-26"
source_documents:
  - "docs/test/opt-0018-round173-192-progress-throttle-and-rust-cache-2026-12-26.md"
  - "src/features/player/components/CollectionHero.tsx"
  - "src/features/player/styles/player/playlist-panel.css"
  - "src/features/player/styles/player/playlist-playback-dock.css"
  - "src-tauri/src/audio/cover_pixels/playlist_resize.rs"
  - "tools/drag-memory-500mb/summarize-cpu.mjs"
---

# OPT-0018 第 193 至 210 轮零视觉差离屏 Hero/停靠栏治理与 WIC 工厂直建终测

## 范围与硬约束

在**用户可见视觉效果 100% 保持一致**的前提下（不弱化任何可见元素的磨砂玻璃 `backdrop-filter`、圆角、阴影、脉冲占位、清晰图淡入、动效节奏与无障碍顺序），接续基线 `d84e965`（分支 `feature/opt-0018-round66-cold500`，未修改、未合并或推送 `develop` 的 `5c8a5a4`），完成第 193–210 轮实证优化、回归验证、`320 Hz` 串行终测、100% JPEG 4:4:4 审计与三代 ChromeTrace 对比。

- 压测配置：隔离 Release 包 `spmusic_bench.exe`，网易-我喜欢歌单（1,809 首），`2560×1439`/`2560×1440`，14 列，主屏 **`320 Hz`**（`frames.refreshRateHz = 320`），冷缓存（`-CacheSeed cold -Probe light -SampleCpu -PreDragMs 3000 -PostIdleMs 15000`），`R6` 均开启 `-ShiftTargets`，开启 `SPMUSIC_FIRST_SCREEN=1`。
- 指标口径：CPU 峰值来自 `tools/drag-memory-500mb/summarize-cpu.mjs`（20 逻辑线程归一化、右对齐约 1 秒窗口代理峰值）；整场 CPU 总秒数为 `cpu.csv` 各角色 `max(cpuMs) - min(cpuMs)` 折算秒数；内存为进程组私有工作集（十进制 MB）。账本见 `.local-handoff/opt-0018-demand/drag-500mb/r193-ledger.jsonl`。
- 进程安全：经用户明确授权后结束了阻挡 `process-guard.ps1` 的后台 `app.exe pid=13740`；未触碰 `MuMuVMMHeadless`、`wallpaper64`、`adb` 等无关用户进程。

## 本批保留提交（`d84e965..a43f091`）

| 提交 | 轮次 | 文件 | 改动与零视觉差保证 |
| --- | --- | --- | --- |
| `11469a7` | R194 | `CollectionHero.tsx`、`playlist-panel.css` | 将既有 `localProjection={heroOffscreen}` 透传为 `data-hero-offscreen="true"`；仅当 Hero **完全滚出视口**时禁用其内部 5 类元素的 `backdrop-filter`，只要有 1 像素回到视口即刻恢复 `blur(10px)` |
| `3b16365` | R200 | `src-tauri/src/audio/cover_pixels/playlist_resize.rs` | 将 WIC 解码与 4:4:4 编码路径中的 `CoCreateInstance(&CLSID_WICJpegDecoder/Encoder)` 替换为复用线程局部工厂的 `factory.CreateDecoder/CreateEncoder(&GUID_ContainerFormatJpeg, std::ptr::null())`（二进制体积 `-68 KB`，100% JPEG 4:4:4 等价） |
| `05b81ef` | R201 | `playlist-panel.css` | 为 `.playlist-hero[data-hero-offscreen="true"]:not(:focus-within)` 增加 `visibility: hidden;`，保留盒模型与 `scrollTop` 不变、保护焦点无障碍，跳过完全离屏子树绘制 |
| `a43f091` | R202 | `playlist-playback-dock.css` | 为 `.playlist-playback-dock[data-controller-hidden="true"]:not(:focus-within)` 增加 `visibility: hidden;`，仅在滑出动画结束且焦点不在停靠栏内时跳过绘制 |

## 单轮实验与回滚记录

| 轮次 | 方案 | 有效 | 宿主空闲 | 峰值 / L19 MB | `gpuL19` MB | 首屏 / 中位 / 最慢 ms | `cpuAll` / 回访 % | 整场 CPU 秒 (`app` / `ren` / `gpu` / `brw`) | 结论 |
| --- | --- | --- | ---: | --- | ---: | --- | --- | --- | --- |
| R194 | 离屏 Hero `backdrop-filter: none` | 是 | 15.94% | **273.81 / 243.83** | 37.95 | **169 / 214 / 374** | 20.47 / 13.02 | 185.81 (`19.27 / 100.81 / 36.56 / 28.56`) | **保留**（`11469a7`，`L0 -14.44 MB`、`L19 -5.98 MB`） |
| R195 | `PRELOADER_CAPACITY 24 → 48` | — | — | — | — | — | — | — | **回滚**（触发 `playlistCoverPathLane.test.mjs:909,927,947` 断言，未放宽测试） |
| R199 | `source_fingerprint_matches` 省二次祖先目录校验 | 是 | 11.05% | 283.11 / 250.29 | 44.79 | 195 / 247 / 378 | 22.81 / 13.26 | 184.77 (`19.95 / 96.64 / 37.64 / 29.75`) | **回滚**（较 `R194` 无净收益且 `app` 升至 `19.95s`） |
| R200 | WIC `factory.CreateDecoder/CreateEncoder` | 是 | 16.91% | 279.54 / 260.58 | 40.35 | 219 / 235.5 / 379 | 20.36 / **12.66** | 191.45 (`18.66 / 105.41 / 39.14 / 27.52`) | **保留**（`3b16365`，高噪声下 `app` 仍降 `-0.61s`、`appLap0Sec 10.19→9.78s`、`exeBytes -68 KB`） |
| **R201** | 离屏 Hero `visibility: hidden` | 是 | 10.94% | **273.07** / 254.79 | 39.09 | 200 / 233 / **335** | 20.15 / 14.31 | **176.61** (`18.89 / 94.77 / 35.80 / 26.45`) | **保留**（`05b81ef`，`tot -5.41s`、`ren -6.06s`、`lap0Max -61 ms`） |
| R202 | 隐藏停靠栏 `visibility: hidden` | 是 | 15.23% | 275.12 / 245.47 | 40.20 | 237 / 236.5 / 341 | **19.37** / 13.60 | 192.59 (`20.36 / 104.97 / 39.67 / 26.80`) | **保留**（`a43f091`，`cpuAll` 首次破 20%，`cpuGpu=1.03%`，由 `R208` 安静环境验证叠加效果） |

## R207 全量回归门禁

- `npm run lint`：通过（0 errors，0 warnings）。
- `npm test`：全量单元测试通过。
- `npm run build`：通过。
- 浏览器测试：
  - **6/6 核心歌单与停靠栏动效测试全部通过**（临时 Vite 已在 `finally` 清理）：`playlistWheelReadiness`、`playlistTileContentWindow`、`playlistCoverPlaceholder`、`playlistCoverPreload`、`playlistCoverReveal`、`playlistManagementMotion`。
  - 既有无关失败记录：`controllerActions.browser.test.mjs:199` 在点击进入选择态后尝试再次点击 `.playlist-controller-actions .playlist-select-toggle`，因既有逻辑 `PlaylistPanel.tsx:1447` 在 `selectMode` 下将该容器设为 `inert` 而超时（前 3 项检查均通过）；未放宽或改动该断言。
- Rust 单测（隔离 `.manifest` 副本执行并清理）：
  - `audio::cover`：`113` 项运行（含 `native_scaled_jpeg_bgr_pipeline_preserves_channels_and_444`、`native_wic_jpeg_encoder_matches_dimensions_quality_and_size`），`0 failed`；
  - `playlist`：全部通过，`0 failed`。

## R208 最终 `320 Hz` 验收套件（对比 `R171-final` 与 `R190-final`）

冻结包：`.local-handoff/opt-0018-demand/drag-500mb/round208-final/bin/spmusic_bench.exe`（`gitHead = a43f091`，`exeBytes = 27,636,224`）。

| 指标 | R171 `low-20` | R190 `low-20` | **R208 `low-20`** | R190 `normal-20` | **R208 `normal-20`** | R190 `low-rep` | **R208 `low-rep`** | R171 `R2-20` | R190 `R2-20` | **R208 `R2-20`** |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 有效 / 宿主空闲 | 是 / 11.60% | 是 / 14.61% | **是 / 11.13%** | 是 / 11.13% | **是 / 11.09%** | 是 / 10.70% | **是 / 11.02%** | 是 / — | 是 / 10.82% | **是 / 11.64%** |
| 进程组峰值 MB | 284.66 | 276.55 | **275.34** | 279.24 | **278.28** | 282.08 | **272.87** | 268.91 | 273.75 | **262.80** |
| L19 / `gpuL19` MB | 249.10 / 37.68 | 249.81 / 37.37 | **246.14** / 38.81 | 246.86 / 38.31 | 249.90 / 41.32 | 248.96 / 36.42 | 253.25 / 39.85 | — | — | — |
| `moveP95 / P99` ms | 6.3 / 9.5 | 6.3 / 9.5 | **6.3 / 9.4** | 6.3 / 9.4 | **6.3 / 9.5** | 6.3 / 9.4 | **6.3 / 9.4** | 6.3 / 12.5 | 6.3 / 12.5 | 6.3 / 12.6 |
| 首屏 / 中位 / 最慢 ms | 215 / 241.5 / 385 | 216 / 234.5 / 396 | 238 / 239 / **336** | 194 / 236.5 / 383 | **180** / 238.5 / **346** | 220 / 237.5 / 400 | **200 / 231 / 397** | — | 184 | **165** |
| `gt500` / 松手最长(超50ms) | 0 / 28.2(0) | 0 / 31.3(0) | **0 / 28.2(0)** | 0 / 31.2(0) | **0 / 34.3(0)** | 0 / 28.1(0) | **0 / 28.1(0)** | 0 / 18.7(0) | 0 / 31.3(0) | **0 / 15.7(0)** |
| **CPU 全程 / 回访 %** | 21.66 / 15.70 | 21.12 / 13.66 | **20.16** / 13.96 | 21.29 / 14.96 | **19.92 / 13.65** | 19.93 / 14.39 | 20.99 / **12.64** | 20.45 / 12.15 | 17.22 / 11.73 | **15.91** / 12.59 |
| 整场总 CPU 秒 | 183.64 | 182.02 | **179.22** | 181.81 | **176.11** | 181.31 | 182.69 | 42.17 | 39.84 | 45.00 |
| `app` / `ren` 总秒 | 21.75 / 98.06 | 17.86 / 100.83 | 19.50 / **96.86** | 18.92 / 99.05 | **18.53 / 95.81** | 18.33 / 97.72 | 19.00 / **96.39** | 15.73 / 15.95 | 16.02 / 15.69 | 16.41 / 18.38 |
| `appLap0Sec` | 11.23 | 9.95 | **9.91** | 9.17 | 9.53 | 8.70 | 9.81 | — | 3.56 | **3.50** |

### 跨两批累计提升（3 场 `R6` 20 圈均值：`R171-final` → `R208-final`）

- 进程组内存峰值：`280.38 → 275.50 MB`（**`-4.88 MB`**，距 300 MB 上限留出 `21.7–27.1 MB` 余量；`R2-20` 降至 **`262.80 MB`**）；
- 冷首圈最慢落点：`403.0 → 359.7 ms`（**`-43.3 ms`**，`low-20` 降至 **`336 ms`**，`normal-20` 降至 **`346 ms`**）；
- `cpuAll` 峰值：`22.03% → 20.36%`（**`-1.67%p`**，`normal-20` 破 20% 至 **`19.92%`**，`R2-20` 降至 **`15.91%`**）；
- `cpuRevisitOnly` 峰值：`15.37% → 13.42%`（**`-1.95%p`**，`low-repeat` 低至 **`12.64%`**）；
- 整场总 CPU 秒数：`183.62 → 179.34s`（**`-4.28s`**，`normal-20` 低至 **`176.11s`**）；其中 `app` 冷解码 `21.14 → 19.01s`（**`-2.13s`, `-10.1%`**）、`renderer` `98.33 → 96.35s`（**`-1.98s`**）；
- **100% JPEG 4:4:4 审计**（`round208-final/low-2-j2check`，`-KeepIsoRoot`）：扫描 `1,651` 张 `-j2.jpg`，**`1,651 / 1,651`（100%）采样因子为 `11/11/11`（4:4:4）**，`bad = 0`；临时 `isoRoot` 已删除（`ISO_ROOT_CLEANED=true`）。

## 三代诊断 ChromeTrace 对比（`R169` → `R178` → `R209`，5 圈 70 站，`ACTIVE + IDLE`）

| 指标 | `R169` (`75f5413`) | `R178` (`d1ebe84`) | **`R209` (`a43f091`)** | 累计变化 (`R169 → R209`) |
| --- | ---: | ---: | ---: | ---: |
| `Layerize` 次数 / 耗时 | 11,590 / 1,929.4 ms | 7,991 / 1,930.2 ms | **7,993 / 1,761.3 ms** | **-31.0% / -168.1 ms (-8.7%)** |
| `Paint#doc`（全屏） | 5,627 | 3,929 | **3,848** | **-1,779 (-31.6%)** |
| `Paint` 次数 / 耗时 | 21,903 / 2,496.1 ms | 20,279 / 2,382.2 ms | **19,902 / 2,360.0 ms** | **-2,001 / -136.1 ms (-5.5%)** |
| `FunctionCall` 次数 / 耗时 | 77,923 / 3,516.8 ms | 65,956 / 3,422.5 ms | **64,670 / 3,477.3 ms** | **-13,253 (-17.0%)** |
| `PrePaint` 次数 / 耗时 | 13,340 / 406.3 ms | 9,128 / 384.7 ms | **9,039 / 384.9 ms** | **-4,301 (-32.2%)** |
| `UpdateLayoutTree` 次数 | 9,651 | 8,753 | **8,656** | **-995 (-10.3%)** |
| `FireAnimationFrame` 次数 | 15,223 | 11,147 | **10,976** | **-4,247 (-27.9%)** |
| `RasterTask` 次数 / 耗时 | 19,767 / 5,655.7 ms | 20,093 / 5,785.8 ms | 19,699 / 5,773.6 ms | 基本持平 |
| `heroPaint` / `dockPaint` | 789 / 1,158 | 817 / 1,153 | **766** / 1,161 | 见下说明 |

> 注：`heroPaint` 中的 `playlist-hero-shuffle/play-button`（各约 360 次）大部分来自视口顶部可见的紧凑操作栏 `.playlist-controller-actions`（复用同一按钮类名，拖动期随滚动显隐）；`dockPaint` 主要发生在滑入/滑出动画途中（`controllerHidden` 尚未为 `true` 时）。

## 剩余边界说明

在**完全不改变可见视觉效果、画质与无障碍顺序**的约束下，当前已将 `peakMB` 压稳至 `272.87–278.28 MB`、`lap0Max` 压至 `336–397 ms`、`cpuRevisitOnly` 压至 `12.64%–13.96%`、`cpuAll` 压至 `19.92%–20.99%`（`R2-20` `15.91%`）。进一步将 `cpuAll` 压向 `10%` 的主要剩余来源为：
1. 可见 `RasterTask`（5 圈约 `5,774 ms`）、`UpdateLayoutTree`（`2,175 ms`）与 `EventDispatch:load`（`16,069` 次 / `1,472 ms`）；
2. 前批已量化的两处**需改变实现/材质**的选项（仍未擅自动改）：`R180a`（可见 `hero` / 顶部操作栏 3 处 `92%–94%` 不透明胶囊的 `backdrop-filter: blur(10px)`，消融实测 `-9.52 MB` 峰值 / `-15.3%` GPU CPU / `-10.18s` 总 CPU）与 `R174a`（含 CSS 变量的 `cover-placeholder-pulse` 主线程 `320 Hz` 动画，约 `2.7–4.6s` renderer CPU）。
