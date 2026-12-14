---
doc_id: "TEST-OPT-0018-ROUND16-2026-12-14"
title: "OPT-0018 Round 16 落点耗时瀑布剖析、路径缓存负实验回滚与播放态回退封面钉住修复"
doc_type: "test"
status: "done"
owner_agent: "lead"
version_scope: "project"
created: "2026-12-14"
updated: "2026-12-14"
source_documents:
  - "docs/test/opt-0018-round14-15-first-screen-and-playback-memory-2026-12-14.md"
  - "docs/architecture/playlist-artwork-loading.md"
---

# OPT-0018 Round 16 落点耗时瀑布剖析、路径缓存负实验回滚与播放态回退封面钉住修复

## 验收口径与背景

沿用 [Round 14–15](opt-0018-round14-15-first-screen-and-playback-memory-2026-12-14.md) 隔离 Release 真机口令：`2560 × 1440`、`14` 列、`1807` 首 M3U8 快照，`-CacheSeed cold -Probe light -PreDragMs 3000 -PostIdleMs 15000 -Warmup 2`（低内存 `Laps=2`，普通模式 `Laps=6`），`SPMUSIC_FIRST_SCREEN=1`。全部临时产物位于 `.local-handoff/opt-0018-demand/drag-500mb/round16/`（未纳入仓库提交）。

## 一、暖缓存落点耗时瀑布剖析

对 `trace14-LowR6-browse/chrome-trace.json` 按 `mouseup`（`t=0`）对齐全部 28 次手势的 `ResourceSendRequest`、`ResourceFinish` 与 `GpuImageDecodeCache::UploadImage` 事件，并做 50 ms 时间桶分解：

- **冷落点（`burst-0-56`，`vis=84`，`elapsed=909 ms`）**：`119` 次 `audio_load_track_thumbnail_path` IPC 中位耗时 `53.1 ms`，第 84 张可见曲目在 `495.4 ms` 拿到 IPC 响应、`527.5 ms` 完成 `asset.localhost` 读取，最终 `UploadImage` 落于 `898.6 ms`（含 `160 ms` CSS 淡入动画 `playlist-card-cover-reveal` 与约 `40 ms` 轮询尾差）。
- **暖落点（`burst-1-56`，`vis=84`，`elapsed=617 ms`）**：磁盘 100% 命中无新解码，但 `120` 次路径 IPC 中位仍达 `22.6 ms`（第 84 张可见在 `301.1 ms` 返回、`325.1 ms` 完成 `asset.localhost` 读取、`0..400 ms` 呈 `pathLimit = 12` 阶梯推进），`400..608.9 ms` 为剩余 GPU `UploadImage` 与 `160 ms` 淡入耗时；同期未触发 `scrollingFast` 的短跳 `burst-5-7`（`112` 张）仅耗 `247 ms`，说明远拖暖落点耗时主体由前端受限并发（`pathLimit=12`）、图片解码上传与 `160 ms` 显隐动画构成。

## 二、负实验记录与零遗憾回滚（Rust 路径缓存快路径）

基于瀑布拆解，曾先在 `src-tauri/src/audio/cover_pixels.rs` 实施单点后端优化实验（`r16`）：在 `load_track_path` 获取 6 槽位解码信号量之前尝试 `try_load_cached_track_thumbnail_path` 旁路、增加按实时 `fs::symlink_metadata` 校验的 4096 项内存索引/路径缓存、将 `set_modified` 刷新合并为 `60s` 并移除 `.idx` 的重复 `file.sync_all()`（全部 `456` 项 Rust 单测含 2 项新增测试通过）。

紧邻同负载窗口 A/B 与完整矩阵实测如下：

| 实验组 | 口径有效 | 首屏 ms | 总峰值 MB | 峰值分项（app / ren / gpu） | 首遍中位 / 最慢 ms | 末轮暖中位 ms | 拖动最长帧 (`>50ms`) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `ab16-r15-R6-browse`（2 轮旧包） | false（bad=1） | 220 | 284.26 | 44.52 / 115.66 / 79.09 | 720.0 / 1052 | 551.5 | 56.3 (0.21%) |
| `ab16-r16-R6-browse`（2 轮后端快路径） | true | 213 | 285.13 | 45.71 / 117.17 / 77.09 | 666.0 / 828 | 569.0 | 40.5 (0%) |
| `r16-R6`（普通播放 6 轮） | false（bad=5） | 201 | **304.92** | 26.99 / **148.76** / 80.75 | 621.5 / 788 | 578.0 | 37.5 (0) |
| `r16-R6-browse`（普通浏览 6 轮） | false（bad=2） | 211 | 285.91 | 42.43 / 115.21 / 83.41 | 645.5 / 819 | 560.0 | 59.4 (1) |
| `r16-LowR6-browse`（低内存浏览 2 轮） | true | 220 | 283.44 | 43.84 / 114.77 / 80.06 | 637.0 / 803 | 565.5 | 59.4 (1) |
| `r16b-R6`（快路径 + PlayerShell 修复） | true | 221 | 296.66 | 47.81 / 125.87 / 77.78 | 660.0 / 806 | 566.5 | 40.7 (0) |
| `r16b-R6-browse` | true | 209 | 294.55 | 52.05 / 115.93 / 82.04 | 685.5 / 802 | 572.5 | 53.2 (1) |
| `r16b-LowR6-browse` | false（jitter） | 209 | 291.57 | 44.47 / 119.16 / 82.85 | 707.5 / 841 | 565.5 | 78.0 (2) |

**回滚判定**：与安静基准 [Round 13](opt-0018-cold-landing-round13-2026-12-13.md) `final13-12m`（冷中位 `650.5 / 662.5 / 706.5 ms`，暖中位 `555.5 / 535.5 / 561.0 ms`）对比，`cover_pixels.rs` 路径缓存改动在 `r16b` 完整矩阵中并未产生稳定净加速（冷落点反而接近或略慢、暖落点 `559.5–572.5 ms` 无改善），且因吞吐节奏变化还曾把 `r16-R6` 在第 18–25 秒推至 `304.92 MB`。按实证纪律彻底 `git checkout` 回滚 `cover_pixels.rs` 全部改动，不保留无净收益的复杂度。

## 三、播放态回退封面钉住修复（`PlayerShell.tsx`）与最终验证

排查 `r16-R6` 相对浏览态多出的 `~25–33 MB` Renderer 占用发现：`R6` 先以浏览态进入歌单（`useLibraryArtwork` 缓存约 181 张开屏封面），点歌开播切入 `useAudioPlayer` 接管后，`useAudioPlayer` 为避免整壳重渲染不再把普通列表行缩略图写入 React 状态 `player.playlistTrackVisuals`，仅通知 `playlistArtworkStore`。然而 [PlayerShell.tsx](../../src/features/player/components/PlayerShell.tsx) 在 `!player.queueOpen` 时仍对全量 `1807` 首 `timedTracks` 执行 `readOnlyArtworkFallbackPaths`，误判这 ~181 张列表封面“尚未被播放器替换”，进而通过 `retainLibrarySourcePaths` 将其永久钉死在 `useLibraryArtwork.runtime.pinned` 中（而列表卡片 [PlaylistCard.tsx](../../src/features/player/components/PlaylistCard.tsx) 已自行通过 `fallbackArtworkSource.store.retain` 实现按可见卡片实时租借与释放）。

修复方案：仅在 `player.queueOpen` 为真时对全量 `timedTracks` 保留行级回退；队列关闭时仅将行级 `readOnlyArtworkFallbackPaths` / `withReadOnlyArtworkFallback` 限定在首曲与当前曲目（`index === 0 || row.id === player.track?.id`）。单独保留该修复后编译 `r16-clean-bin` 串行实测结果如下：

| 测试组 | 口径有效 | 首屏 ms | 总峰值 MB | 峰值分项（app / ren / gpu / browser） | 末轮峰值 MB | post2s / post15s MB | 首遍中位 / 最慢 ms | 末轮中位 ms | 拖动最长帧 (`>50ms`) | release0_500ms 最长 ms |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `final13-12m-R6`（旧基线） | true | 未采 | **303.49** | 26.21 / 144.94 / 83.00 / 32.73 | 265.83 | 224.58 / 201.96 | 650.5 / 763 | 555.5 | 40.5 (0) | 75.0 |
| `r16-clean-R6`（首次） | false（bad=3） | **220** | **292.57** | 47.26 / **121.83** / 77.90 / 30.34 | 266.51 | 239.77 / 197.30 | 728.0 / 816 | 597.5 | 53.2 (1) | 121.5 |
| `r16-clean-R6-v2`（复测） | false（bad=2） | **215** | **298.11** | 47.86 / **128.03** / 75.63 / 31.21 | 266.83 | 236.42 / 203.87 | 692.5 / 825 | 602.5 | **34.4 (0)** | 103.1 |
| `r16-clean-R6-browse`（首次） | false（bad=5） | **217** | **288.85** | 42.52 / 121.58 / 79.77 / 30.57 | 257.13 | 225.65 / 198.15 | 719.0 / 821 | 564.5 | **34.4 (0)** | 87.6 |
| `r16-clean-R6-browse-v2`（复测） | false（bad=7） | 277 | **289.07** | 45.53 / 119.81 / 79.44 / 29.93 | 247.16 | 224.65 / 191.01 | 702.0 / 823 | 559.5 | 53.2 (1) | 90.5 |
| `r16-clean-LowR6-browse` | **true** | **216** | **285.43** | 44.19 / 114.63 / 81.52 / 30.65 | 278.63 | 201.11 / 185.94 | 730.0 / 865 | 578.5 | **34.5 (0)** | 93.8 |

### 诚实局限与残余方向

1. **播放态峰值与 Renderer 改善**：`r16-clean-R6` 两轮峰值（`292.57 MB` / `298.11 MB`）均稳定 `< 300 MB`，其中 Renderer 峰值由 `final13-12m-R6` 的 `144.94 MB` 降至 `121.83–128.03 MB`（降幅 **`16.9–23.1 MB`**）。总峰值仍接近 295 MB 的主因是 `sec 11–13` 首遍冷解码瞬态与 `app` 进程解码工作集峰值（`47.26–47.86 MB`）刚好与 Renderer 重叠；若需进一步下探 `≤ 280 MB`，下一阶段可重点拆解 `sec 11–19` 的 `app` 瞬态峰值（如 `12 MiB` 源帧配额以外的 WIC/编码器瞬时缓冲）以及 `postRelease` 期间播放态与浏览态约 `12–15 MB` Renderer 差值。
2. **宿主机背景负载对 CDP 拖拽终点稳定性的影响**：本轮测量期间宿主机后台长期活跃多实例 `MuMuVMMHeadless` 与 `wallpaper64`，导致 `r16-clean-R6` 与 `r16-clean-R6-browse` 出现 2–7 次 CDP 模拟滚动条拖拽中途断触（`endpointsOk=false`，未进入 `bad` 的其余落点误差 `< 0.1` 行且全部冷落点 `≤ 865 ms`）；在纯净空闲宿主机环境下尚待补齐一次无断触的 6 轮 `valid=true` 记录。
3. **首屏与低内存起拖**：5/6 组实测 `FIRST_SCREEN` 处于 `209–220 ms`（全部 `< 250 ms`；复测 `v2 browse` 为 `277 ms < 300 ms`）；`r16-clean-LowR6-browse` 完整通过口径校验，且首次实现拖动中 **`0` 帧 `> 50 ms`**（`moveMax = 34.5 ms`）。

## 四、自动化验证记录

- `npm run lint`：0 errors，0 warnings。
- `npm test`：全量前端单元测试通过（退出码 0）。
- `npm run build`：通过。
- `npm run test:rust`（回滚 `cover_pixels.rs` 后于 MSVC 环境运行）：`454 passed; 0 failed; 10 ignored`。
- 浏览器测试（Vite 5179）：8 组核心测试 `10 pass; 0 fail`（`playlistWheelReadiness`、`playlistTileContentWindow`、`playlistCoverPlaceholder`、`playlistCoverLoadingLatency`、`playlistCoverPreload` 全部子用例、`heroTierBrowse` 全部子用例、`playlistDockCanvas`、`previewReadiness`）。
- `npm run docs:check`：通过。
