---
doc_id: "TEST-OPT-0018-ROUND22-2026-12-15"
title: "OPT-0018 Round 22 冷落点 Rust 阶段剖析与 WIC/流式 PNG 并发消融（r22a 回滚记录）"
doc_type: "test"
status: "done"
owner_agent: "lead"
version_scope: "project"
created: "2026-12-15"
updated: "2026-12-15"
source_documents:
  - "docs/test/opt-0018-round21-pressure-and-dock-layer-ablations-2026-12-15.md"
  - "docs/architecture/playlist-artwork-loading.md"
  - "src-tauri/src/audio/cover_pixels.rs"
  - "src-tauri/src/audio/cover_pixels/playlist_resize.rs"
---

# OPT-0018 Round 22 冷落点 Rust 阶段剖析与 WIC/流式 PNG 并发消融（r22a 回滚记录）

## 验收口径

沿用 [Round 21](opt-0018-round21-pressure-and-dock-layer-ablations-2026-12-15.md) 隔离 Release 真机口令：`2560 × 1440`、`14` 列、`1807` 首 M3U8 快照，`-CacheSeed cold -Probe light -PreDragMs 3000 -PostIdleMs 15000 -Warmup 2`（低内存 `-Laps 2`，普通模式 `-Laps 6`），`$env:SPMUSIC_FIRST_SCREEN = '1'`。临时压测与剖析产物位于 `.local-handoff/opt-0018-demand/drag-500mb/round22/`（未纳入仓库提交）；`r22a-bin` 冻结二进制 SHA256 为 `2d988ee38975429fc9dd20f792650bda2588cfeb4a69d43ad76e4865b876960a`。`r22a` 已按实证结果彻底回滚，工作区恢复干净。

## 一、6 个冷落点站点的 Release 单线程 CPU 阶段分解

基于 `E:\temp\网易-我喜欢.m3u8` 与种子清单提取 `L0` 最慢及代表性 6 站（每站 112 张封面，全冷盘解码），在 Release 模式下逐张计时 `probe`（`lofty`）、`hash`（`blake3`）、`decode`（`decode_playlist_image` 含 WIC/缩放回退/Lanczos3）、`encode`（`encode_playlist_jpeg`）、`write`（磁盘写入）：

| 站点 | 真机 `L0` (`r19c-R6-v2`) | 单线程 CPU 总和 `ms` | `probe` `ms` | `hash` `ms` | `decode` `ms` (`wic` / 落盘回退) | `encode` `ms` | `write` `ms` | 特殊格式与尺寸分布（共 112 张） |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `burst-0-56` | `810 ms` | `1230.9` | `52.9` | `12.9` | `963.3` (`786.7/88` + `176.6/24`) | `149.7` | `52.0` | WIC=88；`<1024`=12、`>4096`=1（`4320×4320=39.1 ms`）、`L8`=2、PNG=9 |
| `burst-0-49` | `745 ms` | `1227.1` | `50.6` | `12.9` | `962.1` (`785.2/92` + `177.0/20`) | `149.3` | `52.1` | WIC=92；`<1024`=11、`L8`=1、PNG=8 |
| `burst-0-77` | `733 ms` | `1042.8` | `40.8` | `9.7` | `799.0` (`570.7/70` + `228.3/41`) | `139.0` | `54.2` | WIC=70；`<1024`=29、PNG=12（含 `2000×2000=26.9 ms`） |
| `burst-0-63` | `719 ms` | `1113.9` | `38.1` | `9.8` | `863.6` (`653.4/82` + `210.2/30`) | `150.5` | `51.9` | WIC=82；`<1024`=18、`CMYK32`=1、`L8`=1、PNG=11（`3000×3000=49.1 ms`） |
| `burst-0-91` | `685 ms` | `1081.2` | `40.7` | `9.2` | `831.5` (`490.2/58` + `341.3/54`) | `139.0` | `60.8` | WIC=58；`<1024`=38、PNG=16（含 5 张 `2000×2000` 各 `25–28 ms`） |
| `burst-0-7` | `379 ms` | `1232.9` | `57.3` | — | `947.5` (`740.4/88` + `207.1/24`) | `159.3` | `56.4` | — |

关键发现：
1. 在 `cover_pixels.rs` 中，流式 PNG（如 `3000×3000`）原本在进入 `playlist_resize::reduce_png` 前就持有了整幅 `decoded_bytes`（钳位为 `12 MiB`）的 `PLAYLIST_FRAME_GATE` 独占锁，阻塞其余 worker。
2. `native_scaled_jpeg` 仅覆盖 `edge*4..=4096`、`<= 2 MiB`，跳过了 `512–1023 px` JPEG（每站 `11–38` 张）及 `4320×4320`（`39.1 ms`），且 `3000 px` 级图仅做 `1/4` 缩放。
3. 但按 6 核并发（`MAX_PLAYLIST_DECODE_PERMITS = 6`）估算，`1230 ms` 单线程 CPU 的理想后端并行墙钟仅 `~205–260 ms`，说明冷落点长尾的另外 `~450–500 ms` 发生在前后端 IPC 队列、112 次独立 `asset://` 加载与渲染端解码揭示链路。

## 二、`r22a` 改动内容与 4 场串行冷压测全矩阵

`r22a` 测试了以下联合改动：
- 在 [cover_pixels.rs](../../src-tauri/src/audio/cover_pixels.rs) 中把流式 PNG 路径提前到全帧 `PLAYLIST_FRAME_GATE` 之前，仅按流式中间尺寸申请局部预算（`pre.0 * pre.1 * 4 + size.0 * 16`）。
- 在 [playlist_resize.rs](../../src-tauri/src/audio/cover_pixels/playlist_resize.rs) 中将 WIC `native_scaled_jpeg` 覆盖范围扩大到 `edge * 2..=6144`、`<= 6 MiB`，缩放除数收紧为 `>= 11*edge -> 8`、`>= 6*edge -> 4`、`>= 2*edge -> 2`，改用每线程 `thread_local!` COM MTA 初始化，并将 `spans()` 扁平化为连续权重缓冲 + 同尺寸快路径跳过。
- 验证 `cargo test --manifest-path src-tauri/Cargo.toml cover_pixels`（`92 passed; 0 failed; 2 ignored`）后进行 4 场串行冷压测（下表 `L0` 与暖落点中位数均按各轮精确双数均值计算）：

| 版本与场景 | `valid` | 首屏 `ms` | 组峰值 `MB` (`@秒`) | `app / ren / gpu` `MB` | `preDrag` / `post15` `MB` | `L0` 最快/中位/最慢 `ms` | 暖落点中位 `ms` (`末圈`) | 拖动 `>50ms`% (`P95`) | `relMax` `ms` |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `r19c-R6-v2`（干净基线） | true | 202 | 302.35 (`@18.2s`) | 21.0 / 151.2 / 83.1 | 201.5 / 190.73 | 379 / 649.5 / 810 | 113 (`L5=111.5`) | 0% (`21.9`) | 81.3 |
| `r19c-R6-browse`（干净基线） | true | 202 | 282.91 (`@14.9s`) | 22.3 / 132.7 / 82.3 | 185.4 / 179.00 | 368 / 642.5 / 790 | 110.5 (`L5=112.5`) | 0% (`21.9`) | 71.9 |
| `r19c-LowR6-browse`（干净基线） | true | 211 | 288.93 (`@16.3s`) | 28.6 / 130.8 / 84.3 | 187.8 / 134.94 | 433 / 652 / 837 | 112.5 (`L1=112.5`) | 0% (`22.0`) | 90.7 |
| `r22a-R6`（已回滚） | true | 219 | **305.60** (`@18.4s`) | 27.3 / 148.9 / 82.0 | 209.6 / 200.02 | 481 / 625.5 / 761 | 115 (`L5=115.5`) | 0% (`24.9`) | 87.5 |
| `r22a-R6-v2`（已回滚） | true | 208 | **319.73** (`@19.1s`) | 21.0 / 152.1 / 87.8 | 215.8 / 196.56 | 352 / 619.5 / 751 | 113 (`L5=114`) | 0% (`21.9`) | 84.4 |
| `r22a-R6-browse`（已回滚） | true | 210 | **293.83** (`@16.1s`) | 27.7 / 137.4 / 83.4 | 190.4 / 191.56 | 363 / 623.5 / 786 | 112 (`L5=113.5`) | **0.07%** (`21.9`, max `53.0`) | 87.5 |
| `r22a-LowR6-browse`（已回滚） | true | 206 | **293.20** (`@11.0s`) | **46.8** / 116.0 / 85.8 | 187.1 / 117.89 | 306 / 642 / 737 | 112 (`L1=112`) | 0% (`25.0`) | **103.1** |

逐站 `L0` 最明显降幅集中在重站：`burst-0-49`（`745 -> 631–649 ms`）、`burst-0-56`（`810 -> 737–751 ms`）与 `burst-0-91`（`685 -> 633–679 ms`），但整体 14 站 `L0` 中位仅改善 `10–30 ms`。

## 三、根因分析与结论

1. **为什么 `L0` 中位仅下降 `10–30 ms`**：如第一节剖析，Rust 单站点全冷解码总 CPU 耗时 ~1.2s 在 6 并发下仅占 ~210–260 ms 墙钟；其余 `450–500 ms` 瓶颈主要集中在前端 4 并发调度器（`DEFAULT_MAX_CONCURRENT = 4`）串联 112 次单张 `invoke` 往返、112 次 `asset://` 读取与 WebView2 图像解码管线中。
2. **为什么内存峰值与尾帧全面回退**：同时放开 WIC 并发门限（`edge*2..=6144`、`<= 6 MiB`）、常驻线程级 `WIC_COM_MTA` 以及降低流式 PNG 门锁后，更多大尺寸原图解码可在同一 12 MiB `FrameBudget` 窗口内并发进入（`LowR6-browse` 中主进程 `app` 瞬间冲高至 `46.8 MB`），同时更快把大批次像素/文件句柄推入 WebView2，抬高了 `R6-v2`（`319.73 MB`、`ut=24.9 MB`、`gpu=87.8 MB`）与 `R6-browse`（`293.83 MB`）峰值，并触发 `R6-browse` 拖动 `53.0 ms`（`0.07%`）与 `LowR6-browse` 松手 `103.1 ms` 尾帧回退。
3. **结论**：按性能实证纪律 **彻底回滚 `r22a` 代码改动**，保持仓库处于干净已验证的 `r19c` 产品代码状态。
