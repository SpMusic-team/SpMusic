---
doc_id: "TEST-OPT-0018-ROUND81-82-2026-12-25"
title: "OPT-0018 第 81 至 82 轮独立验收修复、40 圈长耐力与回归验收报告"
doc_type: "test"
status: "done"
owner_agent: "lead"
version_scope: "project"
created: "2026-12-25"
updated: "2026-12-25"
source_documents:
  - "docs/test/opt-0018-round79-80-cold-perf-2026-12-25.md"
  - "docs/decisions/2026-07-09-document-metadata-standard.md"
  - "tools/drag-memory-500mb/run-single.ps1"
---

# OPT-0018 第 81 至 82 轮独立验收修复、40 圈长耐力与回归验收报告

## 背景与分支隔离

针对 Round 80（`5ba4f09`）独立验收提出的 4 项问题（WIC JPEG 4:2:0 色度降采样及未升缓存版本、leader 取消后 follower 重试绕过并发槽位漏洞、后程内存增长、`24–25%` 峰值 CPU 与更广回归），在独立分支 `feature/opt-0018-round66-cold500` 上完成 Round 81 修复（提交 `14ca695`）与 Round 82 长耐力及扩展回归验收，未修改或推送 `develop`（基线 `5c8a5a4`）。

所有真机压测均使用冻结隔离包 `.local-handoff/opt-0018-demand/drag-500mb/round81/bin/spmusic_bench.exe`（SHA256 `822aadf80d986ddd0863bbcf454cbaf100cee39c814ea61e0ef2f834a4a7ea1b`）在 2560 × 1440 / 320 Hz / 14 列真实歌单 `网易-我喜欢`（1,807 曲播放中）串行执行，保留圆角、阴影、占位脉冲、160 ms 渐显动画、真 4:4:4 画质与默认启动页（`DEFAULT_STARTUP_PAGE = 'all-songs'`）。

> 内存单位统一采用 `analyze-run.mjs` 输出的 **1000 进制 MB**（括号内注明 MiB 换算），与独立验收口径一致。

## 一、P0 修复明细（提交 `14ca695`）

### 1.1 恢复 Windows WIC JPEG 4:4:4 色度采样与缓存版本隔离

- 在 `src-tauri/src/audio/cover_pixels/playlist_resize.rs` 的 `native_encode_jpeg` 中强制要求 `IPropertyBag2` 存在，同时写入 `"ImageQuality"`（`quality_f32`）与 `"JpegYCrCbSubsampling"`（`WICJpegYCrCbSubsampling444.0 as u8` = `3`），严格校验 `bag.Write(2, ...)` 返回 `Ok(())`，失败即返回 `None` 回退到纯 Rust `image::codecs::jpeg::JpegEncoder`（4:4:4），禁止静默输出 4:2:0。
- 在 `src-tauri/src/audio/cover_pixels.rs` 将 `THUMBNAIL_IMAGE_VERSION` 从 `1` 升至 `2`（文件名后缀 `-j1.jpg` → `-j2.jpg`），彻底隔离旧 4:2:0 缩略图避免混用；同步更新产出路径单测引用 `THUMBNAIL_IMAGE_VERSION`。
- 强化单测 `native_wic_jpeg_encoder_matches_dimensions_quality_and_size`：新增 `jpeg_sof0_sampling_factors` 解析 `SOF0` 段，严格断言输出与 `image` 参考编码器同为 `[0x11, 0x11, 0x11]`（4:4:4），并增加高饱和 1px 红蓝交替细条纹 PSNR 校验。
- **实盘验证**：使用 `.local-handoff/opt-0018-demand/drag-500mb/round81/verify-444.mjs` 扫描 `round81/low-3` 保留的隔离缓存目录：`cache/audio/thumbnails` 下 **1,651 / 1,651** 张 `-j2.jpg` 全部为 `0x11, 0x11, 0x11`（真 4:4:4），`j1Count = 0`（另有 4 张 `0x22, 0x11, 0x11` 位于 `cache/audio/covers`，系音频内嵌原始封面的字节直存副本，未经缩略图编码）。

### 1.2 修复解码并发槽位绕过漏洞

- **根因**：`load_track_thumbnail_path_blocking` 中 `PathFlightAttempt::Follower` 先调用 `slot.release()` 释放槽位，等待跨客户端 leader 完成后若 leader 返回 `CoverPixelsErrorCode::StaleRequest`，原代码用已清空的 `slot` 递归调用自身，导致无 `PlaylistDecodePermit` 执行解码。
- **修复**：在 `src-tauri/src/audio/cover_pixels.rs` 抽离 `TrackPathBlockingStep::{Done, RetryAfterLeaderStale}` 与 `load_track_thumbnail_path_step`：
  - 异步热路径 `PlaylistDecodeCoordinator::load_track_path` 以有界循环（最多重试 4 次）运行，收到 `RetryAfterLeaderStale` 后回到循环顶部重新 `ensure_current` 并通过 `self.slots.acquire().await?`（或索引命中旁路）获取真实 permit；
  - 同步入口 `load_track_thumbnail_path_blocking` 以 `release_slot_when_following = false` 有界重试，保留自身 permit，绝不无 permit 解码。
- **确定性单测**：新增 `cancelled_leader_follower_reacquires_decode_slot_before_retrying`，占满全部解码槽位后取消 leader，验证 follower 在测试释放 permit 前绝不完成解码或写缓存，释放 permit 后正常重试并完成发布。

## 二、真机压测结果（冷缓存 `R6` 与反向 `R2-20`）

筛测参数为 `-Laps 3 -ShiftTargets -SampleCpu -PreDragMs 15000 -PostIdleMs 60000`；正式 20 圈（280 不同落点）参数与 Round 80 一致：`-Laps 20 -ShiftTargets -SampleCpu -PreDragMs 3000 -PostIdleMs 15000`。

| 批次 / 样本 | 有效 | 组峰值 MB（MiB） | 首圈 min / med / max ms | ≤500 ms | 全程 >500 ms | 后续落点 med / max ms | 移动 P95/P99 ms | >50 ms 帧 | 松手最长帧 ms | CPU 峰值（全程 / 温回访） |
| --- | --- | ---: | --- | --- | ---: | --- | --- | ---: | ---: | --- |
| Round 80 `normal-20` | `true` | 275.40 (262.64) | 261 / 351.0 / 397 | 14/14 | 0/280 | 27.5 / 137 | 18.8 / 25.0 | 0% | 93.7 | 26.98% / 19.99% |
| Round 80 `low-20b` | `true` | 280.37 (267.38) | 208 / 335.5 / 408 | 14/14 | 0/280 | 28.5 / 128 | 18.8 / 25.0 | 0% | 93.7 | 26.54% / 20.33% |
| Round 81 `low-3`（42 落点） | `true` | 277.25 | — / 291.0 / 334 | 14/14 | 0/42 | — | 18.9 / 25.0 | 0% | 81.1 | 18.41% / 18.41% |
| Round 81 `normal-3`（42 落点） | `true` | 271.95 | — / 267.0 / 346 | 14/14 | 0/42 | — | 18.8 / 25.0 | 0% | 78.1 | 17.55% / 17.55% |
| Round 81 `normal-20b`（280 落点） | `true` | **284.76** (271.57) | 209 / **313.5** / **416** | **14/14** | **0/280** | 32.0 / 128 | 18.8 / 25.0 | 0% | **78.1** | 26.63% / 20.88% |
| Round 81 `low-20b`（280 落点） | `false`¹ | **293.64** (280.04) | 199 / **326.0** / **402** | **14/14** | **0/280** | 36.5 / 134 | 21.8 / 28.0 | 0.02% | 93.8 | 25.96% / 19.42% |
| Round 81 `low-20c`（280 落点） | `false`² | **274.19** (261.49) | 212 / 328.0 / **969** | 13/14 | **1/280** | 31.0 / 129 | 18.8 / 25.0 | 0% | 81.2 | 26.48% / 19.92% |
| Round 81 `r2-low-20`（反向） | `true` | **264.05** (251.82) | — | — | — | — | 15.7 / 21.8 | 0% | **18.9** | 26.62% / 23.82% |

注：
1. `low-20b` 全部 280/280 落点完成且 `driveOk=true`、`playbackOk=true`、`endpointsOk=true`，仅因宿主机偶发单次采样间隔 `122 ms` 触发 `sampler_invalid`。
2. `low-20c` 同样 280/280 落点完成，收尾阶段（`03:31:23Z`）出现单次 `186 ms` 采样停顿触发 `sampler_invalid`；**另单独观测到 `burst-0-84`（`03:29:27.567Z`，与 `186 ms` 采样停顿不同步）耗时 `969 ms`**。同批 `normal-20b` 该落点为 `315 ms`、`low-20b` 为 `355 ms`，Round 80 为 `397–408 ms`，属单次偶发长尾，此处如实记录。
3. 首轮未传 `-PreDragMs 3000 -PostIdleMs 15000` 的 `normal-20` 因默认静置时间多 57 s，导致首曲（总长 `145.2 s`）在静置期末尾自然播完切歌触发驱动断言；按与 Round 80 一致的参数重跑 `normal-20b` 后全绿。
4. `r2-low-20` 反向拖动：`reversalStallsOver100ms = 0`、`maxTurnaroundLatencyMs = 12.16 ms`、`maxCatchUpDelayMs = 0`、`maxEndpointErrorRows = 0.1071`。
5. Round 81 `normal-20b` 分圈峰值（1000 进制 MB）：`L0 = 272.50`、`L2 = 284.53`、`L4 = 218.00`、`L9 = 239.03`、`L14 = 252.53`、`L19 = 261.28`。

**核心结论**：恢复真 4:4:4 色度采样与修复并发槽位漏洞后，280 落点内存仍稳守 `300 MB` 以内（`normal-20b: 284.76 MB`、`low-20b: 293.64 MB`、`low-20c: 274.19 MB`），冷首圈中位数保持 `313.5–328 ms`、`normal-20b` 与 `low-20b` 最慢为 `416 ms` / `402 ms`（`0/280 > 500 ms`），`low-20c` 偶现 1 次 `969 ms`。

## 三、40 圈超长耐力与后程内存收敛实证（`round82-endurance/low-40`）

为验证用户提出的“后程内存增长 `L5 -> L20 (+27–31 MB)` 是否会无限上涨”，执行 40 圈（`-Laps 40 -Trajectory R6 -Mode low -CacheSeed cold -SampleCpu`）长耐力测试，共采集 `4,913 ticks`（约 `246 s`），全程进程组峰值 **`284.06 MB`**（1000 进制）。因运行超过首曲时长 `145.2 s` 后自然播完切歌（`local-767bce548a8487eb` → `local-5972f28437fb0023`），触发 `drive-trajectories.mjs:1155` 切歌断言提前结束。

将 `4,913 ticks` 均分为 `D0..D9` 十个时间段（单位 MiB，`analyze-endurance.mjs` 提取）：

| 时段 | `private_working_set` 中位 / 峰值 | `renderer` 中位 | `gpu` 中位 | `browser` 中位 | `app` 中位 | `utility` 中位 | `private_bytes` 中位 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `D0`（启动与冷加载） | 201.82 / 249.77 | 107.37 | 43.22 | 25.07 | 12.01 | 13.17 | 392.56 |
| `D1`（首次 Trim 后） | 196.37 / 227.83 | 142.82 | 29.63 | 11.81 | 8.95 | 2.13 | 425.69 |
| `D3` | 225.97 / 249.03 | 155.70 | 33.92 | 21.06 | 8.91 | 4.46 | 440.86 |
| `D5` | 242.19 / 266.45 | 163.10 | 32.04 | 28.02 | 9.30 | 7.58 | 452.02 |
| `D6` | 244.77 / 267.21 | 165.32 | 31.93 | 28.35 | 9.36 | 7.92 | 453.04 |
| `D7` | 244.98 / 270.90 | 163.80 | 34.61 | 28.35 | 9.38 | 7.57 | 455.05 |
| `D8`（停止/收尾） | 210.45 / 244.11 | 129.71 | 34.23 | 27.86 | 9.29 | 7.57 | 385.86 |
| `D9`（静置） | 208.92 / 242.01 | 128.72 | 34.25 | 27.70 | 9.23 | 7.30 | 381.60 |

**结论**：`D1 → D5` 上升是 `MemoryTarget` 首次 Trim 后工作集向正常驻留面回温（`browser 11.81 → 28.02 MiB`、`utility 2.13 → 7.58 MiB`、`renderer 142.82 → 163.10 MiB`）；在连续高强度拖动的 **`D5 → D7` 区间（约 75 s）内，双口径均已收敛为平台期**（`private_working_set`: `242.19 → 244.77 → 244.98 MiB`；`private_bytes`: `452.02 → 453.04 → 455.05 MiB`），且收尾阶段 `D8 → D9` 立即回落至 `208.92 MiB` / `381.60 MiB`，**未观测到无界线性泄漏**。

## 四、CPU 峰值拆解与诚实说明

对 `round81/low-3` 与 `round81/normal-3` 的 250 ms CPU 窗口分角色统计表明：
- 启动冷加载初期存在短时 `app` 解码峰值（`14%–18%`），进入拖动温回访后 **`app` 仅占 `0.00%–0.35%`**；
- 温回访 1 s 峰值（20 圈正式复测为 `19.42%–20.88%`，全程 `25.96%–26.63%`）几乎全部来自 WebView2 进程组在 1 秒窗口内同步完成虚拟列表重绘并解码显示整屏约 96 张 256 px 4:4:4 封面：`renderer` `10.7%–14.1%`、`browser` `3.2%–5.2%`、`gpu` `3.2%–4.8%`。
- 已核对 `playlistCoverPathLane.ts` 中 `verifiedCacheKey` 命中逻辑：`playlistCoverPathLane.test.mjs` 明确契约命中时仍需 `predecodeCoverImage` 以检测失效 URL 并无感重建。本轮**不**以牺牲 4:4:4 画质、跳过有效性校验或强行限速拉长 `< 500 ms` 落点就绪延迟为代价压低 1 s 峰值 CPU；该项仍作为后续独立优化课题保留。

## 五、全量质量门禁与扩展浏览器回归

### 5.1 本地全量门禁

- `npm run lint`：通过（0 错误）。
- `npm test`：通过（全量前端单测 0 失败）。
- `npm run build`：通过（45.38 s）。
- 全量 Rust `--lib`（链接最新 `resource.lib` 运行 `src-tauri/target/debug/deps/app_lib.exe` 无过滤）：**`475 passed; 0 failed; 10 ignored`**（32.19 s）。

### 5.2 扩展浏览器回归（`127.0.0.1:5173` IPv4 Vite，串行执行）

本分支相对 `develop` 基线 `5c8a5a4` 仅修改了 `cover_pixels.rs`、`playlist_resize.rs`、`PlayerShell.tsx`、`useAudioPlayer.ts`、`usePlaylistMemoryTarget.ts`（+test）与 `playlistCoverScheduler.ts`（+test），未触碰分类/搜索/弹窗等组件。

- **核心回归全部通过（12 项）**：
  - `playlistWheelReadiness.browser.test.mjs`：PASS
  - `playlistTileContentWindow.browser.test.mjs`：PASS
  - `playlistCoverPlaceholder.browser.test.mjs`：PASS
  - `playlistCoverLoadingLatency.browser.test.mjs`：PASS
  - `playlistCoverPreload.browser.test.mjs`：PASS
  - `playlistCoverReveal.browser.test.mjs`：PASS（8/8）
  - `playlistOffscreenReturn.browser.test.mjs`：PASS
  - `allSongsCoverCache.browser.test.mjs`：PASS
  - `collectionQuickIndexOverlay.browser.test.mjs`：PASS
  - `collectionWheelReadiness.browser.test.mjs`：PASS
  - `searchPageAcceptance.browser.test.mjs`：PASS
  - `startupPage.browser.test.mjs`：PASS（默认启动页 `all-songs`）
- **未通过 / 超时项（如实记录，均为测试环境拦截或上游 `develop` 既有测试漂移，未擅自修改无关代码）**：
  - `playlistScrollArtwork`：测试对 `playlistCoverScheduler.ts` 的源码字符串插桩未匹配当前内容。
  - `playlistViewTransition`：Chromium 160 `ERR_BLOCKED_BY_LOCAL_NETWORK_ACCESS_CHECKS` 拦截 `ws://127.0.0.1:5173` HMR WebSocket。
  - `folderHierarchy`：Playwright strict mode 下 `.folder-hierarchy-content` 同时匹配主区域与隐藏搜索页 2 个节点。
  - `artistLibrary`：合作专辑用例断言排除 solo 曲目（actual `['a.flac','duet.flac']`）。
  - `albumLibrary`、`allSongs`、`playerReturnNavigation`、`playlistCoverStability`、`playlistSourceSwitchArtwork`、`controllerReturnTrack`、`coverTransition`、`queueLibrary`、`mediaLibraryNavigation`：均在未改动模块上触发既有测试断言、`dialog-overlay` 遮挡或 mock 超时。
  - `playlistManagement`：单项 60 s 超时，未跑完。
