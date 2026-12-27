---
doc_id: "TEST-OPT-0018-ROUND96-101-2026-12-25"
title: "OPT-0018 第 96 至 101 轮解码并发上限、GPU 着色器编译根因与节流复核"
doc_type: "test"
status: "done"
owner_agent: "lead"
version_scope: "project"
created: "2026-12-25"
updated: "2026-12-25"
source_documents:
  - "docs/test/opt-0018-round92-95-row-raster-2026-12-25.md"
  - "src-tauri/src/audio/cover_pixels.rs"
  - "src/features/player/hooks/usePlaylistTileRenderWindow.ts"
  - "src/features/player/components/PlaylistPanel.tsx"
  - "tools/drag-memory-500mb/run-single.ps1"
---

# OPT-0018 第 96 至 101 轮解码并发上限、GPU 着色器编译根因与节流复核

## 测量口径与保留基线

基于分支 `feature/opt-0018-round66-cold500` 的 `17ae245`（第 95 轮）。所有正式真机测试使用隔离 Release 包（`build-isolated-bench.mjs --variant baseline`，每次改前端后先执行 `npm run build`），在 `网易-我喜欢`（1,807 首）播放中、`2560×1440`、`320 Hz`、14 列、`R6` 冷缩略图缓存、`-ShiftTargets -SampleCpu -PreDragMs 3000 -PostIdleMs 15000` 并开启 `SPMUSIC_FIRST_SCREEN=1` 串行运行。组私有工作集按十进制 `MB`（`1e6` bytes），CPU 按 20 逻辑处理器约 1 秒窗口折算。

本阶段**唯一保留并提交**的代码改动为第 96 轮（提交 `127fe25`）：将 `src-tauri/src/audio/cover_pixels.rs` 中的高核并发解码上限 `MAX_PLAYLIST_DECODE_PERMITS` 由 `8` 收紧至 `5`（`parallelism >= 12` 生效，低核主机不变），保留全部视觉与画质约定（JPEG 4:4:4 `-j2.jpg`、圆角、阴影、脉冲占位与清晰图淡入）。

| 指标（280 站，低内存 / 普通） | Codex R81 (`accept-r82`) | Codex R95 (`17ae245`) | 第 96 轮 (`127fe25`) |
| --- | --- | --- | --- |
| `valid.overall` | true / true | true / true | true / true |
| 进程组峰值 `MB` | 311.27 / 292.29 | 295.75 / 286.61 | 284.58 / 290.57 |
| 首圈 `app` 峰值 `MB` | 36 / 16 | 43 / 41 | 25 / 29 |
| 第 20 圈末段 `MB` | 267.3 / 265.9 | 260.7 / 258.3 | 253.2 / 250.8 |
| 点击歌单首屏 `ms` | 182 / 237 | 208 / 231 | 254 / 251 |
| 冷首圈中位 / 最慢 `ms` | 359 / 400 ； 311 / 405 | 271 / 399 ； 288 / 418 | 255 / 378 ； 286 / 434 |
| 全程 `> 500 ms` 落点 | 0 / 0 | 0 / 0 | 0 / 0 |
| `move p50/p95/p99/max` `ms` | 6.3/18.7/22/40.6 ； 6.3/18.7/25/37.6 | 3.1/12.3/15.6/31.2 ； 3.1/9.5/15.6/31.3 | 3.1/9.5/15.6/31.2 ； 3.1/12.4/15.6/37.6 |
| `release0_500ms` 最慢 (`>50 ms`) | 78.1 (2) / 87.5 (2) | 74.9 (3) / 81.3 (3) | 75.0 (2) / 78.0 (2) |
| 拖动 / 回访峰值 CPU | 25.47% / 22.24% ； 25.74% / 20.56% | 27.22% / 16.09% ； 26.09% / 16.03% | 25.20% / 15.31% ； 26.04% / 16.74% |
| `lateTop3(relS>30)` CPU | 18.0–18.2% / 19.3–20.6% | 14.1–14.3% / 15.4–16.0% | 13.33–13.81% / 13.29–13.66% |

第 96 轮 `low-20` 与 `normal-20` 原始数据分别位于 `.local-handoff/opt-0018-demand/drag-500mb/round96/low-20` 与 `normal-20`；Rust 单元测试 `cover_pixels` 100 项通过。

## GPU / Viz / Skia Trace 根因定位

在 `.local-handoff/opt-0018-demand/drag-500mb/round96-gpu-trace/low-3-trace`（1,627,256 条事件）上执行了跨线程分析（脚本位于同级 `analyze-gpu-trace.mjs` 与 `analyze-begin-access.mjs`）：

1. **首拖松手 `75–88 ms` 双长帧根因 100% 确认**：全量 42 站中仅有 4 次 `SkiaOutputSurfaceImplOnGpu::FinishPaintRenderPass >= 15 ms`，均发生在冷启动首圈：
   - `g[0] burst-0-7`：`+56.5 ms` 耗时 `71.76 ms`（`BeginAccessImages` 仅 `1.22 ms`）、`+137.8 ms` 耗时 `72.57 ms`、`+226.3 ms` 耗时 `35.26 ms`；
   - `g[2] burst-0-14`：`+191.5 ms` 耗时 `37.63 ms`。
   - 仅存在主渲染通道 `DrawRenderPass(id=1)`，无 `CopyOutputRequest` 或次级离屏通道；4 次卡顿全部 1:1 对应冷 WebView2 Profile 下的 `GpuPersistentCache::DiskCache::Load` 未命中及随后的 D3D11/ANGLE 着色器编译写入（例如 `10.8 KB + 8.9 KB` 两段耗时约 `49.3 + 21.4 = 70.7 ms`）。一旦着色器写入缓存，`g[1]` 与 `g[3]..g[41]` 全程均 `< 15 ms`。
2. **稳态回访 `BeginAccessImages` 时间分布（第 2–3 圈共 28 次回访）**：
   - `MOVE` 阶段呈现双峰：`0–50 ms` `13.8 ms (n=23)`、`50–100 ms` `244.2 ms (n=211)`、`100–150 ms` `61.5 ms (n=263)`、`150–200 ms` `156.1 ms (n=210)`、`200+ ms` `46.5 ms (n=161)`，与 `FAST_SWEEP_COMMIT_MS = 72 ms` 节流周期吻合；
   - `SETTLE` 阶段约 90% 集中在松手后前 `100 ms`：`0–30 ms` `204.0 ms (n=82)`、`30–60 ms` `116.8 ms (n=90)`、`60–100 ms` `98.6 ms (n=90)`、`100–150 ms` `38.2 ms (n=47)`、`150–240 ms` `3.9 ms (n=5)`、`240+ ms` `8.7 ms (n=5)`。

## 第 97 至 101B 轮实验与回滚记录

以下实验均在独立隔离包上验证，未满足门限者已全部干净回滚至 `127fe25`。

| 轮次 | 单变量方案 | 关键实测结果 | 结论 |
| --- | --- | --- | --- |
| 第 97 轮 | `MAX_PLAYLIST_DECODE_PERMITS: 5 → 4` | `low-3` 首屏退化至 `358 ms`、`normal-3` 峰值 `302.75 MB` | 回滚（`5` 为最优） |
| 第 98 轮（诊断） | 临时给密集淡入设 `animation: none` | `low-3` `release0_500ms` 从 `75.0 ms (2)` 降至 `37.5 ms (0)` | 诊断后立即回滚 |
| 第 99A 轮 | 顶层固定位置 `4×4` 不透明 PNG 预热 | 未命中真实缩放封面着色器键：`normal-3` 仍 `97.0/84.4 ms (2)`、`low-3` `87.4/75.1 ms (2)`（`low-3` 另有 `lap=2` 2 次偏移无效） | 回滚 |
| 第 100 轮 | `FAST_SWEEP_COMMIT_MS: 72 → 108 ms` | `normal-3` `revisitOnly` 降 `1.62%p`（`15.63% → 14.01%`），但 `low-3` 仅降 `0.21%p`（`14.92% → 14.71%`）且峰值升至 `297.24 MB`（`+14.08 MB`），`normal-3` 松手超 `50 ms` 帧增至 `3` | 回滚 |
| 第 101 轮 | 首屏后 `+700 ms` 对 4 张真实封面执行 `opacity: 0.992 → 1`（`60 ms`）预热 | 4/4 场松手 `>50 ms` 清零（`low-3: 50.0 (0)`、`normal-3: 43.7 (0)`、`low-20: 43.8 (0)`、`normal-20: 47.0 (0)`），编译帧（`68.6–71.9 ms`）移入起拖前空闲期；但 `low-20` 峰值升至 `297.61 MB`（`preGpu 66.2 MB`），`normal-3` `303.26 MB`（`app 38.24 MB`），`normal-20` 第 10 圈起 51 次偏移判无效 | 暂不保留 |
| 第 101B 轮 | 收窄为仅 1 张真实封面（`pool[0]`）预热 | 2/2 场松手 `>50 ms` 清零（`low-3: 46.8 (0)`、`normal-3: 40.7 (0)`），编译帧（`75.2–78.2 ms`）均位于空闲期 `~2082–2087 ms`；但 `low-3` `preGpu` 仍达 `66.8 MB`（`peakGpu 71.29 MB`）、`normal-3` 峰值 `299.10 MB` | 回滚至 `127fe25` |

对比 `round95` / `round96` 与 `round101` / `round101b` 可见，无预热时起拖前 `preGpu` 稳定在 `44.8–54.4 MB`，而第 101 / 101B 轮即使仅预热 1 张真实封面，仍会在 `low` 模式下于 WebView2 的 27.4 秒系统回收前把 `preGpu` 推高约 `15–21 MB`（回收后 `L4` 回落至 `221.9 MB`、`L19` 回落至 `251.4 MB`）。第 101 与 101B 轮在全部 6/6 场复测中 100% 消除了冷启动首拖松手 `>50 ms` 卡顿（包括 5 组浏览器测试全通过），属于清晰的**“首拖零卡顿”与“27.4 秒前 `~15 MB` GPU 驻留”权衡**；按当前严守 `< 300 MB` 安全余量的门限回滚至 `127fe25`，保留该方案记录供产品决策。

## 遗留差距与未覆盖项

1. **稳态回访 CPU**：第 96 轮 `lateTop3(relS>30)` 仍为 `13.33%–13.81% / 13.29%–13.66%`（冷首圈 `25.20%–26.04%`），距 `< 10%` 目标仍有约 `3.5%p` 差距，核心热点为 `renderer` 封面更新绘制与 `gpu` `BeginAccessImages`。
2. **冷启动首拖松手尾帧**：在 `127fe25` 上，冷 WebView2 Profile 首次拖动松手仍会出现 2 帧 `75–78 ms`（着色器编译）；热 Profile 后续拖动不再出现。
3. **偶发首圈解码尖峰**：`round101/normal-3`（42 站）曾采到单点 `app: 38.24 MB` 与渲染进程重叠推高总峰值至 `303.26 MB`，说明 `MAX_PLAYLIST_DECODE_PERMITS = 5` 在极端并发窗口下仍存在逼近 `300 MB` 的可能性。
4. **未覆盖回归**：多小时连续使用（内存长期收敛）、播放页切换及非播放列表的其它列表页拖动回归本批次未重跑。
