---
doc_id: "TEST-OPT-0018-R144-153-2026-12-26"
title: "OPT-0018 第 144 至 153 轮解码并发收敛、预热归因与 320 Hz 终测"
doc_type: "test"
status: "done"
owner_agent: "lead"
version_scope: "v0.2"
created: "2026-12-26"
updated: "2026-12-26"
source_documents:
  - "docs/test/opt-0018-round115-139-fullstack-perf-2026-12-25.md"
  - "docs/test/opt-0018-round140-143-preloader-wic-2026-12-26.md"
  - "src-tauri/src/audio/cover_pixels.rs"
  - "src-tauri/src/library_cover_warmup.rs"
  - "src/features/player/components/PlaylistCoverImage.tsx"
  - "src/features/player/hooks/usePlaylistTileRenderWindow.ts"
  - "src/features/player/services/playlistCoverScheduler.ts"
  - "src/features/player/styles/player/playlist-panel.css"
  - "tools/drag-memory-500mb/summarize-cpu.mjs"
---

# OPT-0018 第 144 至 153 轮解码并发收敛、预热归因与 320 Hz 终测

## 范围与统一口径

接续 Codex 第 140–143 轮工作区并提交为 `3eedd12`（分支 `feature/opt-0018-round66-cold500`，未修改、未合并或推送 `develop` 的 `5c8a5a4`），完成第 144–153 轮实证归因、单变量实验、全量回归及 `320 Hz` 串行终测。

- 测试环境：隔离 Release 包 `spmusic_bench.exe`，网易-我喜欢歌单（1,809 首），`2560×1440`，14 列，主屏 **`320 Hz`**（`frames.refreshRateHz = 320`），`R6` 冷缓存（`-ShiftTargets -Probe light -SampleCpu -PreDragMs 3000 -PostIdleMs 15000`），开启 `SPMUSIC_FIRST_SCREEN=1`。
- 指标口径：统一由仓库 `tools/drag-memory-500mb/summarize-cpu.mjs` 计算右对齐约 1 秒窗口 CPU 代理（20 逻辑线程归一化），未直接采集任务管理器曲线；内存为进程组私有工作集（十进制 MB）。数据与账本保存在 `.local-handoff/opt-0018-demand/drag-500mb/r144-ledger.jsonl`。
- 画质约束：保留 JPEG 4:4:4（`11/11/11`，`-j2.jpg`）、256 px 缩略图、圆角、阴影、脉冲占位、清晰图淡入与键盘/选区无障碍行为。

## 本批提交（`45bc3f8..8faee02`）

| 提交 | 轮次 | 内容 |
| --- | --- | --- |
| `3eedd12` | R140–R143 | 提交 Codex 预加载器复用屏障与 4096 px 以上基线 JPEG WIC 1/8 IDCT 改动及报告 |
| `59542cf` | R146B | `MAX_PLAYLIST_DECODE_PERMITS` 从 `5` 收敛至 `4`（与前端默认并发宽度对齐） |
| `8faee02` | R146B | 同步更新 `playlist_decode_width_matches_the_documented_core_count_table` 单测表上限 `5→4` |

## 根因归因发现（R144）

1. **静置期 `~4.3%` 主进程 CPU 来源实证**：`round143` 在 `t = -2.06s..0s`（界面完全静置、`ren ≈ 0.24%`、`gpu = 0%`）期间 `app` 持续占用 `~4.1–4.5%` CPU。检查 `src-tauri/src/audio/cover_pixels.rs:2362` 确认 `try_warm_track_thumbnail_path` 仅瞬时检查 `coordinator.requests == 0`：一有空隙就触发 `library_cover_warmup::warm` 后台预热。
   - **关键反转（R145 证实）**：引入 `2000 ms` 冷却期后，`t = -2.42s..-1.93s` 静置期 `app` 精确归零（`0.00%`），回访 CPU 降至 `12.47%`；但也中断了静置期对 `row 21–49`（第 300–700 首）的提前预热，导致 `burst-0-21/28/35/42/49` 慢了 `94–169 ms`、`appLap0Sec` 从 `11.98` 升至 `15.78 s`、纯前台 5 并发冷解码尖峰反而升至 `app = 13.08%`（`cpuAll = 26.09%`）。因此**预热在用户短停顿后主动拖动的场景下实际有益**，已回滚 R145。
2. **回访 GPU `6–8%` 单秒尖峰特征**：`round143/low-20`（`t = 58.43s`，`lap=10`，`gpu = 7.92%`）与 `normal-20`（`t = 33.71s`，`lap=5`，`gpu = 6.48%`）处 GPU 私有工作集均基本持平（`41.1 MB`、`33.1→34.6 MB`），非突增分配所致。
3. **`L5 → L19` 稳定增长分解**：`R143`（`permits = 5`）每场 `browser` 均稳定增长 `+9.9..+10.3 MB`（`12 → 22 MB`）、`renderer` `+7.9..+14.0 MB`、`gpu` `+20.0..+23.1 MB`（`32–34 → 54.6–55.7 MB`）。

## 第 144–150 轮实验账本（统一 `summarize-cpu.mjs` 口径，`320 Hz`）

| 轮次 | 模式 | 有效 | 保留 | 峰值 / L19 MB | `gpuL5 → gpuL19` | 首屏 / 中位 / 最慢 ms | `gt500` | `appLap0Sec` | CPU 全程 / 回访 % | 说明 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| R143-low | low-20 | 是 | 是 | 281.63 / 266.58 | 32.99 → 55.71 | 218 / 253.5 / 428 | 0 | 11.98 | 23.33 / 15.12 | Codex `3eedd12` 基准 |
| R143-norm | normal-20 | 是 | 是 | 287.24 / 258.05 | 34.51 → 54.55 | 193 / 269.5 / 382 | 0 | 12.09 | 23.34 / 14.06 | 同上 |
| R143-rep | low-repeat | 是 | 是 | 277.25 / 263.71 | 32.17 → 55.31 | 206 / 258.0 / 381 | 0 | 11.17 | 22.53 / 13.73 | 同上 |
| R138-ctrl | low-control | 是 | 是 | 287.63 / 262.83 | 34.64 → 55.01 | 216 / 249.5 / 389 | 0 | 10.25 | 20.25 / 15.24 | R138 同环境对照 |
| R145 | low-5 | 是 | **否** | 274.80 / — | — | 273 / 342.0 / 420 | 0 | 15.78 | 26.09 / 12.47 | 预热 2s 冷却+150ms 睡，延误预热已回滚 |
| R146 | low-5 | 是 | **否** | 267.20 / — | — | 258 / 331.5 / 643 | **4** | 10.64 | 18.71 / 14.56 | `permits=3` 破 500ms 门槛，已回滚 |
| R146B-screen | low-5 | 是 | — | 279.51 / — | — | 228 / 244.0 / 377 | 0 | 10.67 | 28.10* / 12.31 | `permits=4` 短测（*含单秒 GPU 7.28% 尖峰） |
| **R146B-low20** | **low-20** | **是** | **是** | **275.73 / 249.47** | **26.15 → 37.97** | 226 / 258.0 / 394 | **0** | **11.20** | **20.41 / 15.55** | **`permits 5→4`，提交 `59542cf`** |
| R147 | low-20 | 是 | **否** | 274.61 / 248.69 | 25.25 → 37.19 | 235 / 249.5 / 385 | 0 | 11.02 | 22.56 / 15.69 | `SWEEP_MARGIN_ROWS 2→1`，`cpuRen` 升至 8.27%，已回滚 |
| R148 | 浏览器测试 | 否 | **否** | — | — | — | — | — | — | `slotKey` 原位复用 `<img>` 触发 `playlistCoverReveal.browser.test.mjs:191` 卸载断言，已回滚 |
| R149 | low-20 | 是 | **否** | 283.30 / 247.54 | 29.15 → 37.84 | 178 / 255.0 / 402 | 0 | 11.11 | 27.76* / 14.40 | `will-change` 仅留 `.playlist-sweep-row`（*含 L0 GPU 7.14% 尖峰），已回滚 |
| R150 | low-20 | 是 | **否** | 283.73 / 252.17 | 30.56 → 46.43 | 220 / 250.5 / 421 | 0 | 10.83 | 20.71 / 14.94 | `openingPathLimit 24/12→12/8` 峰值/最慢回退，已回滚 |

## 第 152 轮终测与多样本均值对比（`8faee02`，`permits = 4`，`320 Hz`）

全部 5 组终测均 **`valid = true`**，全部 `< 300 MB`，`gt500 = 0`，`rel0Over50 = 0`。

| 场次 | 宿主 2s 空闲 | 峰值 / L19 MB | `gpuL5 → gpuL19` | `renL5 → renL19` | `brwL5 → brwL19` | 首屏 / 中位 / 最慢 ms | 移动 / 松手最长帧 ms | `appLap0Sec` | CPU 全程 / 回访 % |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| R152 `low-20` | 7.73% | 274.37 / 255.80 | 29.15 → 48.79 | 156.48 → 168.86 | 12.18 → 22.07 | 247 / 241.5 / 403 | 28.1 / 28.1 | 10.92 | 26.76 / 15.61 |
| R152 `normal-20` | **25.9–33.0%*** | 292.86 / 253.21 | 29.78 → 44.97 | 156.05 → 169.10 | 11.63 → 22.38 | 253 / 246.5 / 372 | 31.2 / 34.4 | 11.25 | 21.25 / 18.68 |
| R152 `low-repeat` | 5.12% | 277.87 / 257.68 | 29.13 → 49.40 | 160.66 → 170.11 | 11.55 → 22.13 | 198 / 252.5 / 411 | 34.4 / 34.4 | 11.33 | 23.29 / 15.85 |
| R152 `low-r2-20` | 7.73% | 267.92 / — | — | — | — | 207 / — / — | 22.0 / 15.5 | 3.39 | 16.55 / 12.96 |
| R152 `low-2-j2check` | 11.80% | 278.19 / — | — | — | — | 213 / — / — | — | — | — |

- `low-r2-20` 最大终点误差 `0.0479` 行，最大换向延迟 `14.57 ms`，`0` 次超 `100 ms` 停顿。
- `*` `R152 normal-20` 启动前 3 次宿主空闲检查均在 `25.94–33.01%`（高于 `20%` 门禁），其 `cpuRevisitOnly = 18.68%` 与 `peakMB = 292.86 MB` 需结合后台噪声看待。

### 多样本均值：`permits = 5`（R143）vs `permits = 4`（R146B + R152）

| 指标 | R143 `low`（2 场） | **`permits=4` `low`（3 场）** | 变化 |
| --- | --- | --- | --- |
| 组峰值 MB | 279.44 | **275.99** | **-3.45 MB** |
| L19 总内存 MB | 265.15 | **254.32** | **-10.83 MB** |
| `gpuL19` MB | 55.51 | **45.39** | **-10.12 MB** |
| 首圈中位 `lap0Med` ms | 255.8 | **250.7** | **-5.1 ms** |
| `appLap0Sec`（含 normal） | 11.75 s | **11.18 s** | **-0.57 s** |
| CPU 全程峰值 %（含 normal） | 23.07% | 22.93%（中位 22.27%） | **-0.14%p（基本持平）** |

说明：`permits = 4` 对 **L19 总内存（`-10.83 MB`）、`gpuL19`（`-10.12 MB`）及 `low` 峰值（`-3.45 MB`）** 有跨多场可复现收益，且不拉慢冷落点（`lap0Med` 反而略快、`gt500 = 0`）；`cpuAll` 均值基本持平（受单秒 GPU/浏览器尖峰波动主导），**未宣称压低了 `cpuAll` 上限**。

## 正确性与回归验证（R151–R152）

- **前端全量**：`npm run lint`、`npm test`、`npm run build` 全过（构建仍提示 `> 500 kB` 分块）。
- **5 组核心封面浏览器测试**：`playlistWheelReadiness`、`playlistTileContentWindow`、`playlistCoverPlaceholder`、`playlistCoverPreload`、`playlistCoverReveal`（9/9 子场景）全部通过。
- **Rust 单元测试（39 项全通过）**：以 `cargo test --lib --no-run` 编译后，复制至 `.local-handoff/` 并附带 `src-tauri/build.rs` 同款 Common Controls v6 `.manifest` 隔离执行（直跑仍遇 Windows `0xc0000139`）：`playlist_resize` 12/12、`playlist_cover` 20/20（+3 ignored）、`windows_reduced_jpeg` 1/1、`windows_large_baseline` 1/1、`scaled_jpeg_keeps` 1/1、`library_cover_warmup` 1/1、`background_warmup_keeps_a_foreground_slot_free` 1/1、`playlist_decode_width` 2/2。
- **真实 `-j2.jpg` 采样审计**：`round152-final/low-2-j2check`（`-KeepIsoRoot`）扫描隔离目录全部 **1,651 张** `-j2.jpg` 缩略图，**1,651/1,651（100%）为 `11/11/11`（JPEG 4:4:4）**（另 4 张非 `-j2` 文件）；核验后已清理临时 `isoRoot`。

## 局限与后续方向

1. **CPU 峰值仍高于 `<= 10%` 目标**：`320 Hz` 下回访阶段（零解码）本身即需 `~13.0–15.9%`（`ren` + `gpu` + `brw`），冷首圈叠加上 `app` 解码后在 `20.4–26.8%` 区间波动；尚未直接录制任务管理器数值。
2. **后程内存仍存在缓升**：`L5 → L19` 期间 `browser` 仍稳定 `+9.7..+10.8 MB`、`renderer` `+9.5..+13.1 MB`、`gpu` `+11.8..+20.3 MB`；本批未重跑 `soak-35`（受播放曲目时长限制），多小时稳态仍未证明。
3. **`R152 normal-20` 宿主噪声**：测试前宿主 CPU 门禁为 `25.94–33.01%`，未达到 `<= 20%` 理想条件，建议空闲时补充复测。
4. **既有未改问题**：Windows 直跑 `npm run test:rust --lib` 仍报 `0xc0000139`；`controllerMotion.browser.test.mjs:149` 与 `playlistCoverLoadingLatency.browser.test.mjs:115` 既有失败本批未重测。
5. 未覆盖完整播放页进出、切歌流程及其他列表页面本轮真机复测。
