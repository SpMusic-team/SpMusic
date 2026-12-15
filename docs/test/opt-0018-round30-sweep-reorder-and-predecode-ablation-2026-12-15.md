---
doc_id: "TEST-OPT-0018-ROUND30-2026-12-15"
title: "OPT-0018 Round 30 停滚立即重排、观察器清理与跳过已校验预解码消融（均已回滚）"
doc_type: "test"
status: "done"
owner_agent: "lead"
version_scope: "project"
created: "2026-12-15"
updated: "2026-12-15"
source_documents:
  - "docs/test/opt-0018-round29-fast-sweep-cpu-reduction-2026-12-15.md"
  - "src/features/player/components/PlaylistPanel.tsx"
  - "src/features/player/services/playlistCoverPathLane.ts"
  - "src/features/player/hooks/useLibraryArtwork.ts"
  - "src/features/player/hooks/useAudioPlayer.ts"
  - "src/features/player/components/PlaylistCoverImage.tsx"
---

# OPT-0018 Round 30 停滚立即重排、观察器清理与跳过已校验预解码消融（均已回滚）

## 验收口径与执行摘要

沿用 [Round 29](opt-0018-round29-fast-sweep-cpu-reduction-2026-12-15.md) CPU 与内存隔离 Release 真机口径（`12th Gen Intel(R) Core(TM) i7-12700KF` `20` 逻辑线程任务管理器等效 CPU%、`2560 × 1440`、`14` 列、`1807` 首 M3U8、`SPMUSIC_FIRST_SCREEN=1`，临时压测产物位于 `.local-handoff/opt-0018-demand/drag-500mb/round30/`，不纳入提交）。本轮共完成 `r30a` 与 `r30b` 两轮独立真机 + Chrome Trace 消融；两轮均因关键指标未过门禁而被彻底回滚至干净 `r27b`（`b8f229c`），并已重建干净 `dist/`。

## 一、`r30a`：松手即时 `setSweepRows(0)` + 观察器/揭幕清理（已回滚）

- **改动与构建**：
  1. [PlaylistPanel.tsx](../../src/features/player/components/PlaylistPanel.tsx)：`syncScrollingFastAttr(false)` 停用 `SWEEP_REUSE_MS = 240 ms` 定时器，松手瞬间立即 `setSweepRows(0)`；
  2. [useLibraryArtwork.ts](../../src/features/player/hooks/useLibraryArtwork.ts)：将失效的 `.classList.contains('playlist-grid')` 跳过守卫修正为 `.closest('.playlist-grid')`，并将全局 `replacementObserver` 改为仅在存在待退休替换 URL 时按需连接；
  3. [useAudioPlayer.ts](../../src/features/player/hooks/useAudioPlayer.ts)：将 `playlistPendingReplacement` 全局 `MutationObserver` 改为按需连接；
  4. [PlaylistCoverImage.tsx](../../src/features/player/components/PlaylistCoverImage.tsx)：`animationend` 时直接通过 `element.removeAttribute('data-reveal')` 清理属性，免除 React `setRevealOnLoad(false)` 重渲染。
  - 冻结产物 `.local-handoff/opt-0018-demand/drag-500mb/round30/r30a-bin`（`exeSha256: 6bef8907d96cfe61cea4124265f956a8b672ee4390fe90ebd2e53b1105ad121c`）。
- **实测结果**：
  - `r30a-R6-browse-cold`（`normal`）：`valid=false`（`bad=2`, `maxErrRows=51.53`），`FS=226 ms`，`L0 med=588 ms / max=636 ms`，`peakGroupMB=265.46 MB`，`moveP95=21.9 ms`，`>50ms=0%`；拖动全段 CPU 均值 `15.47%` / P95 `20.71%` / 峰值 `23.12%`（`L1–L9` 均值 `14.85%` / P95 `19.47%` / 峰值 `22.46%`）。
  - `r30a-LowR6-browse-cold`（`low`）：`valid=false`（`bad=5`, `maxErrRows=53.09`），`FS=206 ms`，`L0 med=593 ms / max=816 ms`，`peakGroupMB=273.82 MB`，`moveP95=21.9 ms`，`>50ms=0.04%`；拖动全段 CPU 均值 `15.13%` / P95 `19.38%` / 峰值 `25.74%`（`L1–L9` 均值 `14.53%` / P95 `17.74%` / 峰值 `19.38%`）。
  - `r30a-R6-warm-trace`（`22.93s`）：`valid=false`（`bad=1`, `maxErrRows=61.97`, `moveP95=25.0 ms`）。`FunctionCall` 由 `50,551` 次（`4,913.7 ms`）降至 `45,266` 次（`4,534.1 ms`），且 `useLibraryArtwork` 1,225 次全树观察回调完全消失；但 `DecodeImage` 仍达 `7,792` 次（`3,398.0 ms`，基线 `7,845` / `3,419.4 ms`），`Layerize` 仍为 `5,423.9 ms`（基线 `5,588.9 ms`），`200–500 ms` 分桶未见下降。
- **结论**：证伪了“`SWEEP_REUSE_MS = 240 ms` 重排是松手后二次解码尖峰主因”的假设；过早销毁 `.playlist-sweep-band` 回收行池会在 `R6` 快速重抓窗口造成 51–62 行拖块终点脱轨。

## 二、`r30b`：保留观察器/揭幕清理 + `skipVerifiedPredecode: true`（已回滚）

- **改动与构建**：回滚 `PlaylistPanel.tsx`，保留上述 3 处无副作用观察器/揭幕修复；在 [playlistCoverPathLane.ts](../../src/features/player/services/playlistCoverPathLane.ts) 为 `AttemptOptions` 新增 `skipVerifiedPredecode?: boolean` 并在 [useAudioPlayer.ts](../../src/features/player/hooks/useAudioPlayer.ts) 与 [useLibraryArtwork.ts](../../src/features/player/hooks/useLibraryArtwork.ts) 启用（[playlistCoverPathLane.test.mjs](../../src/features/player/services/playlistCoverPathLane.test.mjs) 补充新单测并全部通过）；5 组歌单浏览器测试（`playlistTileContentWindow`、`playlistWheelReadiness`、`playlistCoverLoadingLatency`、`playlistCoverPlaceholder`、`playlistCoverPreload`）均一次通过；冻结产物 `.local-handoff/opt-0018-demand/drag-500mb/round30/r30b-bin`（`exeSha256: 26353c5bcccd561b41c2377853f18b8e5a584bfcfa7bbe487e322ef643013242`）。
- **实测结果**：
  - `r30b-R6-browse-cold`（`normal`）：`valid=true`，`FS=221 ms`，`L0 med=609 ms / max=750 ms`（基线 `571 / 640 ms`），`moveP95=28.2 ms`（基线 `21.8 ms`），`>50ms=0.05%`，`peakGroupMB` 由 `268.35 MB` **暴涨至 `519.80 MB`**（Renderer `348.34 MB` + GPU `112.25 MB`），拖动全段 CPU 均值 `15.42%` / P95 `20.71%` / 峰值 `23.59%`（`L1–L9` 均值 `14.98%`）。
  - `r30b-LowR6-browse-cold`（`low`）：`valid=true`，`FS=212 ms`，`L0 med=576 ms / max=696 ms`，`moveP95=28.2 ms`，`>50ms=0.05%`，`peakGroupMB=545.43 MB`（Renderer `355.57 MB` + GPU `134.30 MB`），拖动全段 CPU 均值 `14.78%`（`L1–L9` 均值 `14.52%`）。
  - `r30b-R6-warm-trace`（`25.32s`）：`valid=false`（`bad=1`, `maxErrRows=52.96`, `moveP95=37.5 ms`, `>50ms=0.60%`）。虽然 `r.onload` 从 `3,817` 次降至 `1,540` 次、`app` 进程平均 CPU 由 `1.98%` 降至 `1.54%`，但跳过 `predecodeCoverImage` 使 WebView2 并发解码背压失守，无节制的 DOM `<img>` 上传反推 `Layerize` 至 `6,778.0 ms`、`DecodeImage` 至 `9,300` 次（`4,220.7 ms`）、`V8.GC` 至 `10,839.0 ms`、`FunctionCall` 至 `5,331.1 ms`（React 事件派发 `fp` 由 `13,344` 暴涨至 `29,063` 次）。
- **结论**：彻底回滚（包括 3 处观察器/揭幕改动，保持当前分支代码与 `dist/` 处于严格单变量验证的干净 `r27b` 基线状态）。

## 三、Trace 深度发现与下一阶段（Round 31）切入点

1. **多轮重复解码时间戳归因**：对 `r30a-R6-warm-trace` 中同一 `paint_image_id` 的 3–4 次 `GpuImageDecodeCache::DecodeImage` 触发时间戳提取显示，重复解码集中在 `+0 ms`、`+166..175 ms`、`+312 ms` 与 `+406 ms`——其中 `+166..175 ms` 正好对应单卡 `.playlist-card-cover-image[data-loaded="true"][data-reveal="new"]` `160 ms` `opacity` 淡入动画结束退出 GPU 合成层的时点；动画期间每张卡片独立提升/撤消合成层在 `146–175 Hz` 刷新率下累计引发 `6,449` 次 `RasterTask`、`5.4–5.6s` `Layerize`（`1.7–2.4 ms/帧`）以及大量 `Compositor` 线程算力；而一旦动画完全停止进入 `postIdle`（即便 `BeginMainFrame` 仍达 `320 Hz`），`Layerize` 单帧均值即骤降 `47×` 至 `0.05 ms/帧`、静置 CPU 降至 `0.02%`。
2. **`predecodeCoverImage` 不可绕过但可解耦**：`r30b` 证伪“直接跳过已校验预解码”，因为预解码通道是防止渲染进程/GPU 显存飙升至 `520–545 MB` 的关键背压闸门；后续如需降低 `r.onload` 与跨进程读，应在保持同等级别并发配额/背压闸门前提下优化。
3. **3 处净收益观察器/揭幕补丁待打包**：`useLibraryArtwork.ts`（`.closest('.playlist-grid')` 守卫 + 按需 `replacementObserver`）、`useAudioPlayer.ts`（按需观察器）与 `PlaylistCoverImage.tsx`（DOM 直接 `removeAttribute('data-reveal')`）已实测减少 `-5,285` 次 `FunctionCall` 且无不良影响，可并入 Round 31 `Layerize`/图层提升根治改动一并验收。
