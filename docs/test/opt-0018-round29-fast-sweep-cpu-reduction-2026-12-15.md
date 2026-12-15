---
doc_id: "TEST-OPT-0018-ROUND29-2026-12-15"
title: "OPT-0018 Round 29 CPU 基线建立与快速扫屏节流消融（r29a、r29b 均已回滚）"
doc_type: "test"
status: "done"
owner_agent: "lead"
version_scope: "project"
created: "2026-12-15"
updated: "2026-12-15"
source_documents:
  - "docs/test/opt-0018-round27-playback-session-checkpoint-2026-12-15.md"
  - "docs/test/opt-0018-round28-progress-render-and-idle-gc-2026-12-15.md"
  - "src/features/player/hooks/usePlaylistTileRenderWindow.ts"
  - "src/features/player/components/PlaylistPanel.tsx"
---

# OPT-0018 Round 29 CPU 基线建立与快速扫屏节流消融（`r29a`、`r29b` 均已回滚）

## 验收口径与 CPU 采样体系

在 `12th Gen Intel(R) Core(TM) i7-12700KF`（`20` 逻辑线程）主机上新增任务管理器等效 CPU 采样器（`.local-handoff/opt-0018-demand/drag-500mb/round29/sample-cpu.ps1` 与 `run-cpu-bench.ps1`）：每 `250 ms` 读取进程树内全部 PID 的 `GetProcessTimes` 累计内核+用户态毫秒，以 1 秒滑动窗口折算至 `20` 逻辑线程百分比（与任务管理器“进程总 CPU%”同口径），并按 `drive.json` 的 `grabUtc..releaseUtc` 精确划分 `L0`（首访冷盘/首次拖动）、`L1–L9`（缓存在列连续拖动）与 `idle`（静置期）。目标：拖动峰值 CPU `<= 5%`（即全进程树合计 `<= 1.0` 个逻辑核），同时不牺牲任何视觉效果与首访延迟。

压测沿用 `2560 × 1440`、`14` 列、`1807` 首 M3U8 隔离 Release 包；长测为 `-PreDragMs 15000 -PostIdleMs 60000 -Laps 10`，Chrome Trace 剖析为 `-Trajectory R6 -CacheSeed warm -PreDragMs 3000 -PostIdleMs 3000 -Laps 2 -ChromeTrace`，`$env:SPMUSIC_FIRST_SCREEN = '1'`。临时压测与冻结二进制位于 `.local-handoff/opt-0018-demand/drag-500mb/round29/`（不纳入提交）。`r29a` 与 `r29b` 均已按实证门禁彻底回滚至干净 `r27b`（`61df58c`）。

## 一、Round 29 基线剖析（`r29-base`，即 `r27b`）

| 场景 | `valid` | 首屏 / `L0` 中位 / 最慢 | `moveP95` / `>50ms` | 峰值内存 (`peakGroupMB`) | 拖动全段 CPU 均值 / P95 / 峰值 | `L1–L9` CPU 均值 / P95 / 峰值 | 静置 CPU 均值 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `r29-base-R6-cold-cpu` (`R6-browse` 冷盘) | `true` | `255 ms` / `571 ms` / `640 ms` | `21.8 ms` / `0.04%` | `268.35 MB` | `15.48%` / `20.84%` / `22.22%` | `15.03%` / `20.51%` / `22.22%` | `0.02%` |

- **角色构成**：即使完全不播放音频且进入缓存复拖 `L1–L9`，全段平均 CPU 构成仍高达 `8.71% Renderer + 2.89% GPU + 1.98% App + 1.45% Browser`，即 `Renderer + GPU` 独占拖动 CPU 的 **85% 以上**。
- **`r29-base-R6-warm-trace`（`23.41s`，`valid=true`）主线程焦点**：
  - `ProxyMain::BeginMainFrame`: `3,412` 次（`145.7 Hz`），`14,002.7 ms`；
  - `Layerize`: `3,399` 次，`5,588.9 ms`（平均 `1.64 ms/帧`）；
  - `V8.GC` 后台+主线程累计：`10,128.4 ms`（含 `151` 次 `MajorGC`）；
  - `UpdateLayoutTree + Layout + Paint + PrePaint`: `1,712.6 + 988.0 + 1,893.3 + 415.0 = 5,008.9 ms`；
  - `FunctionCall`: `50,551` 次，`4,913.7 ms`，其中首位是 [usePlaylistTileRenderWindow.ts](../../src/features/player/hooks/usePlaylistTileRenderWindow.ts) 的滚动同步 `flushSync`（`270` 次，`1,331.5 ms`）；
  - `GpuImageDecodeCache::DecodeImage`: `7,845` 次，`3,419.4 ms`。

## 二、`r29a` 与 `r29b` 消融对比（均已回滚）

1. **`r29a`**：保留顶行/首跳 `flushSync` 以保障瞬跳首帧可见，在连续 `compactSweep` 中以 `requestAnimationFrame`（`scheduleSweepFrame`）做 `64 ms` 节流；同时在 [PlaylistPanel.tsx](../../src/features/player/components/PlaylistPanel.tsx) level 2 快速扫屏期间合并 `publish()` 并传 `sweepIds: undefined`。
2. **`r29b`**：用单次 `setTimeout` + `window` 捕获阶段释放监听（`pointerup` / `pointercancel` / `mouseup`）替代 `r29a` 的递归 `rAF` 轮询，试图恢复 `L0` 松手延迟。

| 变体与用例 | `valid` | 首屏 / `L0` 中位 / 最慢 | `moveP95` / `>50ms` | 峰值内存 (`peakGroupMB`) | 拖动全段 CPU 均值 / P95 / 峰值 | `L1–L9` CPU 均值 / P95 / 峰值 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `r29a-R6-browse-cold` (`normal`) | `true` | `265 ms` / `627 ms` / `692 ms` | `15.6 ms` / `0.02%` | `259.46 MB` | `13.77%` / `20.83%` / `24.40%` | `12.92%` / `14.96%` / `16.52%` |
| `r29a-LowR6-browse-cold` (`low`) | `true` | `206 ms` / `610 ms` / `684 ms` | `15.6 ms` / `0.02%` | `261.14 MB` | `14.29%` / `18.40%` / `21.35%` | `13.87%` / `17.24%` / `21.35%` |
| `r29b-R6-browse-cold` (`normal`) | `false` (`bad=2`, `maxErrRows=35.72`) | `268 ms` / `615 ms` / `698 ms` | `12.6 ms` / `0%` | `264.87 MB` | `14.11%` / `18.91%` / `21.48%` | `13.62%` / `17.83%` / `19.49%` |
| `r29b-LowR6-browse-cold` (`low`) | `false` (`bad=1`, `maxErrRows=44.04`) | `252 ms` / `612 ms` / `670 ms` | `15.6 ms` / `0%` | `266.70 MB` | `13.99%` / `17.66%` / `21.02%` | `13.62%` / `16.78%` / `20.30%` |
| `r29b-R6-warm` (`6 Laps`) | `false` (`sampler_invalid` / `coverage_short`) | `233 ms` / — | `15.6 ms` / `0%` | `285.98 MB` | `15.94%` / `24.93%` / `25.99%` | `14.24%` / `20.42%` / `24.17%` |

说明：`r29a-R6-cold` / `r29a-R6-cold-v2`（`-PreDragMs 15000 -Laps 10`）虽跑完 10 圈并录得 `moveP95=15.6 ms`、`0` 超帧、拖动 CPU `13.80%`，但因冷盘默认首曲 `local-767bce548a8487eb` 时长短于 `~75s`而在第 10 圈前自动切歌触发 `playback_invalid`；`r29b` 的 `window` 捕获阶段释放期 `flushSync` 则直接干扰了滚动条拖块释放导致 `35–44` 行端点脱轨，且 `L0` 中位仍滞留在 `612–615 ms`（较基线 `571 ms` 慢 `+41–44 ms`）。

### Chrome Trace 对比与 Round 30 根因锁定

| Trace (`R6 warm`, `Laps=2`) | 时长 | `BeginMainFrame` | `Layerize` | `UpdateLayoutTree+Layout+Paint+PrePaint` | `FunctionCall` | `DecodeImage` | `V8.GC` (`MajorGC`) |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `r29-base-R6-warm-trace` | `23.41s` | `3,412` (`145.7 Hz`) | `5,588.9 ms` (`1.64 ms/帧`) | `5,008.9 ms` | `4,913.7 ms` | `7,845` (`3,419.4 ms`) | `10,128.4 ms` (`151`) |
| `r29a-R6-warm-trace` | `23.61s` | `4,127` (`174.8 Hz`) | `5,981.2 ms` (`1.46 ms/帧`) | `4,499.8 ms` | `3,739.3 ms` | `7,384` (`3,218.6 ms`) | `8,016.8 ms` (`118`) |
| `r29b-R6-warm-trace` | `27.60s` | `4,058` (`147.0 Hz`) | `5,932.6 ms` (`1.47 ms/帧`) | `4,584.9 ms` | `3,708.4 ms` | `7,416` (`3,224.6 ms`) | `7,860.8 ms` (`115`) |

对 `r29b-R6-warm-trace` 按 `mouseup`/`pointerup` 后每 `100 ms` 分桶并拆解 JS 调用栈，证实仅抑制滚动中更新无法跨过 `5%` 目标的真正原因：

1. **松手后 `200–400 ms` 二次挂载与解码波峰**：[PlaylistPanel.tsx](../../src/features/player/components/PlaylistPanel.tsx) 在停滚后延后 `SWEEP_REUSE_MS = 240 ms` 才执行 `setSweepRows(0)` 将 `.playlist-sweep-band` 切为 `.playlist-static-band`，导致已落点可见行在解码完毕后发生 `insertBefore()` 重排与二次附着（`settle_220_500ms` 单独触发 `2,670` 次 `DecodeImage` 与 `2.03s` `Layerize`；松手后累计 `7,244` 次 `DecodeImage`，均摊每站 `84` 张卡约 `259` 次解码）。
2. **`useLibraryArtwork.ts` 失效的 `playlist-grid` 跳过守卫**：`mutations` 观察器仅检查 `record.target.classList.contains('playlist-grid')`，引入 `.playlist-sweep-band` / `.playlist-static-row` 后每次网格提交均穿透守卫执行全子树扫描（Trace 中占 `1,225` 次）；同时 `useLibraryArtwork.ts` 与 `useAudioPlayer.ts` 中的全局 `document.body` `MutationObserver` 常驻监听全部 `[src]` 变更。
3. **高帧率驱动与合成重绘**：拖动与落点淡入后 `BeginMainFrame` 维持 `150–260 Hz`（`Layerize` 单帧 `1.70–2.37 ms`，静置无卡动画时仅 `0.05 ms`），导致单 `Layerize` 阶段仍占用近 `6.0s` 主线程 CPU。

因此 Round 29 未保留任何代码改动，全部经验指标转入 Round 30 直接清理上述三项结构性波峰。
