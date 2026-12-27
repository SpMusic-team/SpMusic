---
doc_id: "TEST-OPT-0018-R115-139-2026-12-25"
title: "OPT-0018 第 115 至 139 轮全栈解码、渲染 CPU 与 320 Hz 实测总结"
doc_type: "test"
status: "done"
owner_agent: "lead"
version_scope: "v0.2"
created: "2026-12-25"
updated: "2026-12-25"
source_documents:
  - "docs/test/opt-0018-round102-108-cpu-and-longframe-2026-12-25.md"
  - "docs/test/opt-0018-round109-111-sweep-cache-reveal-2026-12-25.md"
  - "docs/test/opt-0018-round112-114-artwork-admission-2026-12-25.md"
  - "src-tauri/src/audio/playlist_cover.rs"
  - "src-tauri/src/audio/cover_pixels.rs"
  - "src-tauri/src/audio/cover_pixels/playlist_resize.rs"
  - "src/features/player/services/playlistCoverPathLane.ts"
  - "src/features/player/hooks/useLibraryArtwork.ts"
  - "src/features/player/components/PlaylistCoverImage.tsx"
  - "src/features/player/styles/player/playlist-panel.css"
  - "tools/drag-memory-500mb/run-single.ps1"
---

# OPT-0018 第 115 至 139 轮全栈解码、渲染 CPU 与 320 Hz 实测总结

## 测试范围与显示环境

接续第 114 轮基线提交 `1f7baad`（工作分支 `feature/opt-0018-round66-cold500`，未修改、未合并、未推送 `develop` 的 `5c8a5a4`），完成第 115–139 轮实证优化、单元测试、真实缩略图采样审计与 `320 Hz` 串行终测。

- 压测配置：隔离 Release 包（`spmusic_bench.exe`），网易-我喜欢歌单（1,809 首：`.flac` 1,349 / 74.6%，`.mp3` 455 / 25.2%，`.m4a` 4，`.ogg` 1），`2560×1440`，14 列，`R6` 冷缓存（`-CacheSeed cold -PreDragMs 3000 -PostIdleMs 15000 -SampleCpu`），开启 `SPMUSIC_FIRST_SCREEN=1`。
- 刷新率说明：用户确认主屏（`NVIDIA GeForce RTX 4060 Ti`）为 **`320 Hz`**，副屏（`Meta Virtual Monitor`）为 `165 Hz`。全部 `R114-base`–`R138-final` 数据均实测自 `frames.refreshRateHz = 320`（历史目录名 `round114-165hz` 实际存放 `320 Hz` 样本）。
- 指标口径：内存为进程组私有工作集（十进制 MB）；CPU 为 20 个逻辑处理器上约 1 秒窗口进程组 CPU 时间折算峰值（`cpuRev` 排除首圈，`appLap0Sec` 为首圈主进程累计 CPU 秒数）；每次压测前通过 2 秒 `Get-Process` CPU 增量门禁（`<= 20%`）。原始数据位于 `.local-handoff/opt-0018-demand/drag-500mb/` 与账本 `r115-139-ledger.jsonl`。
- 画质与视觉约束：保留 JPEG 4:4:4（`11/11/11`，`-j2.jpg`）、256 px 缩略图、圆角、阴影、脉冲占位、清晰图淡入、键盘/选区/无障碍行为及 `DEFAULT_STARTUP_PAGE = 'all-songs'`。

## 提交与关键改动（`1f7baad..d174ebc`）

共 12 笔保留提交：

| 提交 | 轮次 | 内容 |
| --- | --- | --- |
| `c1f99f5` | R115–R117 | FLAC block-6 流式快路径、WIC JPEG `8x/4x/2x` IDCT 预缩放、BGR 零交换解码-缩放-编码管道 |
| `2cd5c88` | R118–R119 | `STREAMING_PNG_MIN_BYTES` 由 `4 MiB` 降至 `1 MiB`；无 EXIF 基线 SOF0 JPEG 跳过 `ImageReader` |
| `8081375` | R120 | MP3 ID3v2.3/v2.4 APIC 流式快路径（非标准标志回退 `lofty`） |
| `52006fb` | R121B | 零拷贝 `IWICStream::InitializeFromMemory`、线程局部 `IWICImagingFactory`、直建 `CLSID_WICJpegDecoder` 并跳过重复扫描 |
| `d111120` | R124 | 密集网格 `@property --playlist-tile-alpha` 淡入按 `steps(5, end)` 节流 |
| `42bb829` | R125 | `PlaylistCoverImage` 在 `revealOnLoad = false` 时跳过 `closest` 动效查询 |
| `383a827` | R126 | `playlistCoverPathLane` 同步命中预加载器归还定时器合并为单宏任务 |
| `96ee62a` | R127 | `coverAbsoluteUrl` 规范 URL 快路径并跳过空闲态 `onImageLoad` 扫描（保留事件契约） |
| `51ff58e` | R128 | 密集网格非首屏 `batchSize` 从 `28` 提升至 `42` |
| `a0a8e7e` | R131 | 密集网格淡入节流进一步收紧为 `steps(3, end)` |
| `9d41fe4` | R134 | `inactiveDocument` 每 `64` 次 `adoptNode` 轮转以协助 Blink Oilpan 回收 |
| `d174ebc` | R137 | 补充 WIC BGR 4:4:4 管道与 FLAC/ID3 快路径单元测试，修复 `cover_pixels.rs` 两处旧单测元组解构及 1 处 `unused_mut` |

## 第 114–138 轮实验账本（全部 `320 Hz`）

| 轮次 | 模式 | 有效 | 保留 | 峰值 MB | 首屏 ms | `appLap0Sec` | CPU 全程 / 回访 % | 松手最长帧(超50ms次数) | 说明 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| R114-base | low-5 | 是 | 是 | 284.54 | 245 | 13.50 | 24.32 / 13.13 | 31.3(0) | Codex `1f7baad` 基线 |
| R114-base | low-20 | 是 | 是 | 270.22 | 275 | 14.23 | 25.36 / 15.46 | 34.5(0) | 同上 |
| R114-base | normal-20 | 是 | 是 | 283.36 | 180 | 13.52 | 24.86 / 13.05 | 34.4(0) | 同上 |
| R115 | low-5 | 是 | 是 | 283.16 | 204 | 13.16 | 24.81 / 12.56 | 31.2(0) | FLAC block-6 快路径 |
| R116 | low-5 | 是 | 是 | 277.82 | 241 | 12.48 | 25.09 / 14.25 | 28.2(0) | WIC `8x/4x/2x` IDCT |
| R117 | low-5 | 是 | 是 | 268.16 | 239 | 12.67 | 24.38 / 14.04 | 31.2(0) | BGR 零交换管道 |
| R118 | low-5 | 是 | 是 | 274.93 | 235 | 12.47 | 23.62 / 12.85 | 28.2(0) | 流式 PNG 阈值 4M→1M |
| R119 | low-5 | 是 | 是 | 277.84 | 186 | 12.75 | 23.94 / 11.31 | 25.0(0) | 无 EXIF JPEG 跳过 `ImageReader` |
| R120 | low-5 | 是 | 是 | 282.28 | 229 | 11.09 | 23.84 / 15.04 | 34.4(0) | ID3v2 APIC 快路径 |
| R121 | low-5 | 是 | **否** | 280.15 | 243 | 12.11 | 23.51 / 12.58 | 31.3(0) | 注册表嗅探导致 +1.02s，由 R121B 替代 |
| R121B | low-5 | 是 | 是 | 278.11 | 222 | 11.42 | 23.47 / 13.39 | 28.1(0) | 零拷贝流 + 直建 `CLSID_WICJpegDecoder` |
| R122 | low-5 | 是 | **否** | 281.79 | 196 | 11.92 | 24.20 / 13.31 | 31.3(0) | 解码并发 `5→4` 回退 CPU 与耗时，已回滚 |
| R123 | low-20 | 是 | 是 | 278.11 | 174 | 11.05 | 26.88 / 13.66 | 34.3(0) | 阶段 1 检查点（含单次 GPU 7.49% 尖峰） |
| R123 | normal-20 | 是 | 是 | 279.14 | 203 | 11.38 | 23.20 / 14.43 | 28.2(0) | 阶段 1 检查点 |
| R124 | low-5 | 是 | 是 | 282.96 | 220 | 10.58 | 21.34 / 12.84 | 25.1(0) | 淡入 `steps(5, end)` |
| R125 | low-5 | 是 | 是 | 286.72 | 215 | 11.70 | 21.26 / 12.88 | 25.0(0) | `!revealOnLoad` 跳过 `closest` |
| R126 | low-5 | 是 | 是 | 286.11 | 202 | 11.16 | 20.34 / 14.18 | 31.3(0) | 合并预加载器归还定时器 |
| R127 | low-5 | 是 | 是 | 282.13 | 197 | 12.63 | 22.14 / 12.77 | 28.0(0) | `coverAbsoluteUrl` + `onImageLoad` 早退 |
| R128 | low-5 | 是 | 是 | 269.73 | 209 | 12.48 | 21.68 / 12.73 | 25.0(0) | 密集网格 `batchSize 28→42` |
| R131 | low-5 | 是 | 是 | 277.57 | 225 | 11.47 | 19.79 / 13.74 | 28.2(0) | 淡入 `steps(3, end)` |
| R132 | low-5 | 是 | **否** | 279.92 | 217 | 12.98 | 24.37 / 14.13 | 28.1(0) | `batchSize 42→56` CPU 回退 +4.58%p，已回滚 |
| R133 | low-20 | **否** | 是 | 291.35 | 207 | 12.50 | 20.96 / 15.30 | 31.2(0) | `sampler_invalid`（`maxIntervalMs=102`） |
| R133 | normal-20 | 是 | 是 | 277.68 | 240 | 12.61 | 21.30 / 14.45 | 31.2(0) | 阶段 2 检查点 |
| R134 | low-20 | 是 | 是 | 272.99 | 243 | 11.84 | 21.90 / 15.94 | 31.2(0) | `inactiveDocument` 每 64 次轮转 |
| R135 | low-20 | 是 | **否** | 278.27 | 225 | 12.58 | 22.78 / 15.19 | 28.2(0) | `SWEEP_REUSE_MS 240→120` 峰值/CPU 回退，已回滚 |
| R136 | low-20 | 是 | **否** | 282.69 | 197 | 11.33 | 20.12 / 15.03 | 34.3(0) | `inactiveDocument` 阈值 `64→16` 峰值 +9.70 MB / L19 +4.00 MB，已回滚 |

全表中所有场次冷落点超 `500 ms` 次数（`gt500`）均为 **`0`**。

## R114 基线 vs R138 终测对比（`320 Hz`，`d174ebc`）

终测前宿主 2 秒空闲率：`low-20` 4.02%、`normal-20` 2.97%、`low-r2-20` 2.89%、`low-soak-35` 8.79%。

| 场次 | 有效 | 峰值 MB | `L5 → L19` MB | `post15s` MB | 首屏 ms | `appLap0Sec` | CPU 全程 / 回访 % | `renPeak` / `appPeak` / `gpuPeak` / `brwPeak` | 移动 P95 / P99 / Max ms | 松手最长帧(超50ms) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| R114 `low-20` | 是 | 270.22 | 218.14 → 246.92 | 196.40 | 275 | 14.23 | 25.36 / 15.46 | 9.64 / 10.25 / 3.42 / 1.67 | — | 34.5(0) |
| **R138 `low-20`** | **是** | **290.84** | 209.78 → 268.19 | 225.77 | **173** | **11.09 (-22.1%)** | **20.45 (-4.91%p) / 14.36** | 8.42 / 8.27 / 1.50 / 1.88 | 9.4 / 12.6 / 28.1 | **28.1(0)** |
| R114 `normal-20` | 是 | 283.36 | 213.07 → 259.49 | 203.38 | 180 | 13.52 | 24.86 / 13.05 | 9.65 / 9.34 / 3.24 / 2.39 | — | 34.4(0) |
| **R138 `normal-20`** | **是** | **287.29** | 215.40 → 270.61 | 229.06 | **175** | **11.44 (-15.4%)** | **20.21 (-4.65%p) / 14.85** | **6.92** / 9.70 / 1.79 / 1.61 | 9.4 / 12.6 / 28.1 | **31.3(0)** |
| **R138 `low-r2-20`** | **是** | **271.74** | — | — | 230 | 3.98 | 16.35 / 14.30 | 6.36 / 6.29 / 2.65 / 0.80 | 9.4 / 15.5 / 21.9 | **18.7(0)** |
| R138 `low-soak-35` | 否* | 280.29 | 217.74 → 245.04 | 211.57 | 184 | 10.52 | 19.65 / 14.22 | 8.04 / 7.74 / 1.24 / 2.32 | 9.4 / 12.6 / 34.4 | 56.2(1)* |

- `R138 low-r2-20` 最大终点误差 `0.0479` 行，最大换向延迟 `11.37 ms`，`0` 次超 `100 ms` 停顿。
- `R138 low-20` 与 `normal-20` 终点最大误差均为 `0.3732` 行，`gt500 = 0`，`peakPrivateBytesGroupMB` 分别为 `483.22 MB` 与 `476.96 MB`。
- `*` `R138 low-soak-35`（490 手势 / 35 圈 / 200.5 s，无 `-ShiftTargets`）已跑完全部 35 圈，但在尾段因播放曲目自然切换触发 `Track changed unexpectedly during drag` 判无效，且出现 1 帧松手 `56.2 ms`，如实保留不计入正式通过。

### 35 圈长测内存曲线（`R138 low-soak-35`，十进制 MB）

| 圈次 | L0 | L4 | L5 | L10 | L15 | L19 | L20 | L25 | L29 | L30 | L34 | 末段静置 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 峰值 | 280.29 | 213.32 | 217.74 | 235.40 | 240.80 | 245.04 | 243.43 | 252.04 | 259.89 | 260.09 | 262.52 | 211.57 |
| 中位 | 253.21 | 195.91 | 199.56 | 221.28 | 222.57 | 226.23 | 227.76 | 234.34 | 245.12 | 245.14 | 248.99 | — |

整场峰值 `280.29 MB` 出现在冷启动首圈 `L0`，随后 `L5 → L34` 增长 `+44.78 MB`（末段静置回落至 `211.57 MB`）。

## 根因剖析：数据分布、Trace 与 MemoryInfra

1. **真实输入分布**（网易-我喜欢 141 张采样 FLAC 内嵌封面）：`90.8%` 为基线顺序 RGB24 JPEG（`0%` 渐进式、`0` 张 `> 2 MiB`、`0` 张 `> 4096 px`；大小 `p50=313 / p90=774 / max=1,722 KB`；边长 `p50=1600 / p90=3000 / max=3000`），`9.2%` 为 PNG。
2. **Rust 阶段剖面**（R115 后、R116–R121B 前）：`PROF_DEC_WIC = 6,514 ms`（`n=1,250`，`5.21 ms/img`，占比约 75%），`Lanczos3 resize = 951 ms`，`WIC 4:4:4 encode = 690 ms`，`FLAC fast probe = 291 ms`，`lofty MP3 probe = 205 ms`。完成 R116–R121B 后 `appLap0Sec` 从 `14.23 → 11.09 s`（`low-20`，`-22.1%`）及 `13.52 → 11.44 s`（`normal-20`，`-15.4%`）。
3. **`320 Hz` Chrome Trace 对比（`R114 → R130`）**：
   - `ProxyMain::BeginMainFrame`：`9,180.2 → 8,801.6 ms`（`-378.6 ms`）
   - `Layerize`：`1,962.2 → 1,708.4 ms`（`-253.8 ms`，`-12.9%`）
   - `EventDispatch`：`1,809.1 → 1,722.9 ms`（`load`：`1,068.5 → 998.5 ms`；`scroll`：`603.6 → 580.0 ms`）
   - `Layout`：`626.5 (n=641) → 605.0 ms (n=583)`
   - `FireAnimationFrame`：`615.6 → 550.1 ms`
   - `TimerFire`：`n = 2,426 → 2,184`
4. **`MemoryInfra` 增量分解（`round114-165hz/low-20-meminfra`，63 次周期转储，111.7 s）**：
   - 渲染进程：`blink_gc/main +13.93 MB`（`50.99 → 64.92`）、`malloc/partitions +10.85 MB`（`42.91 → 53.76`）、`blink_objects/blink_gc +8.57 MB`（`18.99 → 27.55`）。
   - GPU 进程：`gpu/dawn +7.13 MB`、`skia/gpu_resources +4.93 MB`、`gpu/shared_images +4.39 MB`、`cc/resource_memory +3.28 MB`。
   - 据此引入 R134（每 64 次 `adoptNode` 轮转 `inactiveDocument`），使 `low-20` 对比 R133 的峰值由 `291.35 → 272.99 MB`、`L5→L19` 由 `+44.81 → +38.60 MB`；但 `R138` 终测单次样本显示 `L5→L19` 仍有明显 GC 周期波动（见“局限与剩余问题”）。

## 正确性与回归验证

- **Rust 单元测试（34 项全通过）**：Windows 直接运行 `cargo test --lib` 仍因缺少 Common Controls v6 清单报 `0xc0000139`。将编译后的测试二进制复制到 `.local-handoff/` 并附带与 `src-tauri/build.rs` 一致的同名 `.manifest` 后全部执行通过：
  - `playlist_resize`：12/12 通过（含 `probe_sequential_rgb24_jpeg_no_exif_filters_exif_progressive_and_grayscale` 与 `native_scaled_jpeg_bgr_pipeline_preserves_channels_and_444` 覆盖 `512/1024/2048 px` 的 `2x/4x/8x` IDCT 缩放、零 R/B 交换与 4:4:4 采样）。
  - `playlist_cover`：20/20 通过、3 ignored（含 `try_read_flac_picture_fast_matches_lofty_and_prefers_cover_front` 与 `try_read_id3v2_apic_fast_matches_lofty_for_v23_and_v24` 与 `lofty` 逐字节一致）。
  - `windows_reduced_jpeg_checks_size_channels_and_rotation`：1/1 通过。
  - `scaled_jpeg_keeps_original_dimensions_and_orientation`：1/1 通过。
- **真实 `-j2.jpg` 采样审计（`round137/low-2-j2check`，`valid=true`，`peakMB=264.91`）**：`-KeepIsoRoot` 扫描隔离目录全部 **1,651 张** `-j2.jpg` 缩略图，**1,651/1,651（100%）** 为 SOF0 `11/11/11`（JPEG 4:4:4）；另 4 张为非 `-j2` 文件。核验后已清理临时 `isoRoot`。
- **前端回归**：`npm run lint`、`npm test`、`npm run build` 均通过（构建仍有 `> 500 kB` 分块提示）。5 组核心封面浏览器测试全过：`playlistWheelReadiness`、`playlistTileContentWindow`、`playlistCoverPlaceholder`、`playlistCoverPreload`、`playlistCoverReveal`（9/9 子场景）。

## 局限与剩余问题

1. **CPU 全程峰值仍高于 10% 目标**：`R138` 在 `320 Hz` 下将全程峰值从 `25.36% / 24.86%` 压至 `20.45% / 20.21%`（`-4.91%p / -4.65%p`），冷首圈 `app` 解码占 `~8.3–9.7%`、渲染占 `~6.9–8.4%`，距任务管理器 `<= 10%` 仍有差距；且未直接录制任务管理器曲线。
2. **后程内存波动与多小时稳定性未证明**：虽然 `R138` 三场有效运行均低于 `300 MB` 且 `low-soak-35` 全程 `<= 280.29 MB`（静置 `211.57 MB`），但 `R138 low-20` / `normal-20` 的 `L5 → L19` 增量分别为 `+58.41 MB` / `+54.89 MB`（峰值 `290.84` / `287.29 MB`，受 Blink Oilpan / V8 GC 周期影响，高于 `R134` 的 `+38.60 MB` / `272.99 MB`），`low-soak-35` 的 `L5 → L34` 仍有 `+44.78 MB` 上升。不能据此断言多小时连续使用稳态不超 `300 MB`。
3. **长测脚本边界**：`low-soak-35` 受当前测试曲目约 3.3 分钟时长限制，尾段切歌导致 `valid = false`，且本场出现 1 帧松手 `56.2 ms`；有效终测 3 场松手均 `<= 31.3 ms`（`0` 帧超 `50 ms`）。
4. **已知既有问题（未在本批修改）**：Windows `npm run test:rust --lib` 直接运行仍触发 `0xc0000139`；既有浏览器测试 `controllerMotion.browser.test.mjs:149` 与 `playlistCoverLoadingLatency.browser.test.mjs:115` 沿用 R111 复核结论（基线 `a8a45f5` 已复现），本次未重跑。
5. 未覆盖完整播放页进出、切歌交互及其他列表页面本轮真机复测。
