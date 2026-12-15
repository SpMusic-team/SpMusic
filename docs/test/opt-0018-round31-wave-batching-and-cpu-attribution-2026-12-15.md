---
doc_id: "TEST-OPT-0018-ROUND31-2026-12-15"
title: "OPT-0018 Round 31 封面合批刷新、监听释放与 320Hz 线程级 CPU 归因"
doc_type: "test"
status: "done"
owner_agent: "lead"
version_scope: "project"
created: "2026-12-15"
updated: "2026-12-15"
source_documents:
  - "docs/test/opt-0018-round30-sweep-reorder-and-predecode-ablation-2026-12-15.md"
  - "docs/test/opt-0018-cpu-regression-audit-2026-12-15.md"
  - "src/features/player/hooks/useLibraryArtwork.ts"
  - "src/features/player/hooks/useAudioPlayer.ts"
  - "src/features/player/components/PlaylistCoverImage.tsx"
---

# OPT-0018 Round 31 封面合批刷新、监听释放与 320Hz 线程级 CPU 归因

## 验收口径与执行摘要

本轮基于 Round 30 / `r27b`（`0001e7d`）开展首轮面向 **20 逻辑线程任务管理器等效 CPU < 10%** 的攻坚，沿用相同隔离 Release 真机测试矩阵（`12th Gen Intel(R) Core(TM) i7-12700KF` `20` 逻辑线程、`2560 × 1440` @ `320 Hz`、`14` 列、`1807` 首 M3U8、`SPMUSIC_FIRST_SCREEN=1`，临时压测产物保存于 `.local-handoff/opt-0018-demand/drag-500mb/round31/`，不纳入版本库）。

本轮按实证推进了 2 组诊断消融（`diag-noanim`、`diag-nobackdrop`）与 4 个工程候选版（`r31a`、`r31b`、`r31c`、`r31d`），最终**彻底回退了被证伪的 `r31c` 与 `r31d`，以修复完备且通过全部前后端回归测试的 `r31b` 封口 Round 31**：

- **保留改动**：[useLibraryArtwork.ts](../../src/features/player/hooks/useLibraryArtwork.ts) 与 [useAudioPlayer.ts](../../src/features/player/hooks/useAudioPlayer.ts) 的 `64 ms / 28 卡` 密集网格波次合批发布、全可见就绪立即刷新、按需连接 `MutationObserver` 及 `.closest('.playlist-grid')` 跳过守卫；[PlaylistCoverImage.tsx](../../src/features/player/components/PlaylistCoverImage.tsx) 的 `animationend` 零 React 重渲染属性清理（命中或无动效分支即及时卸载监听器，满足 [playlistCoverReveal.browser.test.mjs](../../src/features/player/components/playlistCoverReveal.browser.test.mjs)）与重复 `loaded` 上报去重。
- **核心收益（`r31a` / `r31b` 对比基线 `r29-base` / `r27b-cur`）**：
  - `L0` 冷落点明显加快：由 `571 / 640 ms` 降至 **`508–521 / 577–616 ms`**（`-50` 到 `-63 ms`）；
  - `r31a-R6-warm-trace` 显示 `Layerize` 由 `5,588.9 ms` 降至 `4,168.3 ms`（`-25.4%`，`withPaint` 均耗时 `2.17 -> 1.43 ms/f`）、`Layout` 次数由 `1,820` 降至 `732`（`-59.8%`）、`V8.GC` 由 `10,128.4 ms (151 MajorGC)` 降至 `8,526.4 ms (120 MajorGC)`、React 提交显著降低（`FunctionCall 50,551 -> 41,356`）；
  - 拖动全段均值 CPU（同滑动窗口 Delta 口径）由 `r29-base` `14.75%` / `r31a` `13.91%`–`14.24%`，P95 `~20%`、max `~22–24%`，**尚未压入 `< 10%`**，并在 Chrome Trace 线程级 `tdur` 与手势峰值窗拆解中精确锁定了 Round 32 破局主因。

---

## 一、阶段 1 消融诊断（均已完整还原 CSS）

| 消融版本 | 变量改变 | `valid` | `L0 med/max` | `peakGroupMB` | `moveP95` | 拖动 CPU（均值 / P95 / max） | `L1+` CPU | 核心观测（vs `r29-base`） |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `diag-noanim-5lap` | 停用 `playlist-card-cover-reveal` 与 `cover-placeholder-pulse` | `false` (`coverage_short`) | `525 / 617 ms` | `276.02 MB` | `21.9 ms` | `15.99% / 25.30% / 27.39%` | `18.30%` | 证明脉冲与渐显动画虽影响 `Layerize`/`DecodeImage`，但**温态高 CPU 主因不是 CSS 动画** |
| `diag-noanim-trace` | 同上 + `-ChromeTrace` | `true` | `564 / 634 ms` | `840.79 MB`（含 Trace 缓冲） | `25.1 ms` | `13.23% / 24.43% / 25.81%` | `21.39%` | `Layerize 5,589 -> 4,352 ms`（`-22.1%`）、`ULT 1,713 -> 987 ms`、`DecodeImage 7,845 -> 5,348`，但 `V8.GC` 仍 `9,838 ms` |
| `diag-nobackdrop-5lap` | 移除 3 处 `backdrop-filter: blur(10px)` 与 `.playlist-card-cover` `contain: paint` | `false` (`coverage_short`) | `696 / 758 ms` | `287.65 MB` | `21.8 ms` | `14.12% / 23.12% / 24.64%` | `16.26%` | `nobackdrop-trace` 将 `Layerize` 压至 `3,952 ms`（`-29.3%`）、`gpu 2.50 -> 1.92%`，但移除 `contain: paint` 使内存增加 `+4.6 MB` |

---

## 二、`r31a` 与 `r31b`（最终保留版本）改动、回归与实测结果

### 1. 最终保留的代码改动（3 个前端文件）

1. [useLibraryArtwork.ts](../../src/features/player/hooks/useLibraryArtwork.ts)：
   - 密集网格（`detailVisiblePaths.size >= 64`）采用 `64 ms` 定时 + `28` 卡波次合批发布，并在所有当前可见卡片就绪（`allVisibleReady`）或首开补缺完成（`openingComplete`）时立即刷新；
   - 修复 `.closest('.playlist-grid')` 跳过守卫并将全局 `replacementObserver` 改为按需连接/断开。
2. [useAudioPlayer.ts](../../src/features/player/hooks/useAudioPlayer.ts)：
   - 密集网格（`playlistVisualRequiredIdsRef.current.size >= 64`）同步采用 `64 ms / 28 卡` 合批与 `allVisibleReady` 立即刷新，并将 `playlistPendingReplacement` `MutationObserver` 改为仅在存在待退休替换 URL 时挂载。
3. [PlaylistCoverImage.tsx](../../src/features/player/components/PlaylistCoverImage.tsx)：
   - `animationend` / `animationcancel` 触发时通过原生 DOM `element.removeAttribute('data-reveal')` 并**立刻 `removeEventListener`**（仅保留单次触发，免除 React `setRevealOnLoad(false)` 重渲染）；同时为无动效或已呈现路径增加 `element.getAttribute('data-reveal') !== 'new'` 守卫防止泄漏监听，并用 `reportedSourceRef` 对重复 `loaded` 上报去重。
4. **明确取舍记录**：
   - 在 `r31a` 曾临时把 [playlist-panel.css](../../src/features/player/styles/player/playlist-panel.css) 第 431 行 `.playlist-card-cover` 的 `contain: layout style paint;` 改为 `contain: layout style;`，但实测使 `LowR6` 内存升至 `279.08 MB`，故在 `r31b` 已恢复 `contain: layout style paint;`；
   - 评估过将 `cover-placeholder-pulse`（`background-color` 关键帧）迁移到 `::before` 伪元素以期合成器化，但经核对 `::before` 会遮挡容器原有 `1px inset` 顶部高光且 [playlistCoverPlaceholder.browser.test.mjs](../../src/features/player/components/playlistCoverPlaceholder.browser.test.mjs#L69) 直接检查 `.playlist-card-cover` 的 `animationName === 'none'`，为不修改测试断言并 100% 保持视觉细节，按计划跳过该项。

### 2. 自动化回归验证（`r31b` 最终状态全量通过）

- `npm run lint`：`0` errors、`0` warnings；
- `npm test`：全部单元测试通过；
- `npm run test:rust`：`457 passed, 0 failed, 10 ignored`；
- 6 组歌单封面浏览器测试（`npx vite --host 127.0.0.1 --port 5173 --strictPort`，全过且测后已清理服务进程）：
  - [playlistTileContentWindow.browser.test.mjs](../../src/features/player/components/playlistTileContentWindow.browser.test.mjs)：通过（`firstPaintMounted: 29, initialMounted: 64, farMounted: 71`）；
  - [playlistWheelReadiness.browser.test.mjs](../../src/features/player/components/playlistWheelReadiness.browser.test.mjs)：通过（`browse` 与 `active` 均 `ready: true`）；
  - [playlistCoverLoadingLatency.browser.test.mjs](../../src/features/player/components/playlistCoverLoadingLatency.browser.test.mjs)：通过（`thumbnails: 136`, `cardRects: 0`, `resizedIrregularGrid: "passed"`）；
  - [playlistCoverPlaceholder.browser.test.mjs](../../src/features/player/components/playlistCoverPlaceholder.browser.test.mjs)：通过；
  - [playlistCoverPreload.browser.test.mjs](../../src/features/player/components/playlistCoverPreload.browser.test.mjs)：通过（12 项回归契约全过）；
  - [playlistCoverReveal.browser.test.mjs](../../src/features/player/components/playlistCoverReveal.browser.test.mjs)：通过（`PLAYLIST_COVER_REVEAL_RESULT 6 passed`，含 `r31a` 暴露的无动效分支监听释放回归修正）。
- `npm run build` + `build-isolated-bench.mjs`：最终冻结二进制 `.local-handoff/opt-0018-demand/drag-500mb/round31/r31b-final-bin/spmusic_bench.exe`（`exeSha256: 4E7FF0CE480A95A3637F2D06C19CBF8D99EA57B9BB95C92D348C4F7C0CC778A5`）。

### 3. `r31a` 与 `r31b` 隔离真机实测对照（含不利样本与局限）

> 注：下表“拖动 CPU”与 `L1+` CPU 均按每 `250 ms` 采集的累计 `cpuMs` 在 4 步（`~1 s`）窗口差分除以 `dt * 20` 逻辑线程计算；`r29-base-R6-cold-cpu` 与 `round31` 全系使用同一只读聚合脚本口径统计以保证可比性。

| 实验名（包 SHA 前缀） | 模式 / 场景 / 圈数 | `valid` 与失效项 | `L0 med / max` | `moveP95` / `>50ms%` | `peakGroupMB`（分项：`ren / gpu / app`） | 拖动 CPU（均值 / P95 / max） | `L0` CPU / `L1+` CPU（均值 / max） |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `r29-base-R6-cold-cpu` | normal / `R6-browse` / cold 10 | `true` | `571 / 640 ms` | `21.8 ms` | `268.35 MB` | `14.75% / 20.86% / 22.81%` | `- / 15.43% (22.81%)` |
| `r31a-R6-browse-cold` (`BFC11497`) | normal / `R6-browse` / cold 10 | `true` | `521 / 616 ms` | `21.8 ms` / `0.04%` | `271.90 MB` (`118.06 / 84.81 / 24.47`) | `13.91% / 20.29% / 24.04%` | `9.95% / 14.71% (24.04%)` |
| `r31a-LowR6-browse-cold` (`BFC11497`) | low / `R6-browse` / cold 10 | `true` | `512 / 576 ms` | `21.8 ms` / `0.04%` | `279.08 MB` (`116.19 / 86.45 / 31.19`) | `14.99% / 21.83% / 25.37%` | `16.09% / 14.78% (21.41%)` |
| `r31a-5lap` (`BFC11497`) | normal / `R6-browse` / warm 5 | `false` (`coverage_short: 2013/5000`) | `638 / 715 ms` | `21.9 ms` / `0%` | `287.57 MB` (`134.50 / 82.54 / 24.15`) | `15.34% / 27.53% / 30.74%` | `12.19% / 16.93% (30.74%)` |
| `r31b-R6-browse-cold` (`444CF9DA`) | normal / `R6-browse` / cold 10 | `false` (`sampler maxIntervalMs=998, helperZeros=46`；140/140 落点正常) | `514 / 586 ms` | `18.8 ms` / `0.04%` | `277.50 MB` (`114.01 / 84.54 / 34.05`) | `14.24% / 19.92% / 22.24%` | `10.70% / 14.95% (22.24%)` |
| `r31b-LowR6-browse-cold` (`444CF9DA`) | low / `R6-browse` / cold 10 | `false` (`sampler helperZeros=50` + `bad=38, maxErr=95.4`) | `252 / 725 ms`（含未移位卡点） | `18.8 ms` / `0%` | `269.54 MB` (`111.91 / 84.32 / 28.21`) | `13.45% / 17.46% / 23.35%` | `11.69% / 13.73% (23.35%)` |
| `r31b-final-R6-browse-cold` (`4E7FF0CE`) | normal / `R6-browse` / cold 10 | `false` (`bad=13, maxErr=115.99`) | `508 / 577 ms` | `22.0 ms` / `0.04%` | `270.38 MB` (`104.89 / 81.33 / 40.68`) | `14.06% / 20.80% / 23.48%` | `- / 14.71% (23.48%)` |
| `r31b-final-LowR6-browse-cold` (`4E7FF0CE`) | low / `R6-browse` / cold 10 | `false` (`bad=6, maxErr=63.99`) | `545 / 754 ms` | `21.9 ms` / `0.04%` | `270.73 MB` (`109.13 / 81.97 / 33.47`) | `14.60% / 21.44% / 26.53%` | `- / 15.27% (26.53%)` |
| `r31b-final-R6-warm` (`4E7FF0CE`) | normal / `R6` 播放 / warm 6 | `false` (`coverage_short: 2059/10000` + `bad=9, maxErr=106.06`) | `713 / 823 ms` | `25.1 ms` / `0%` | `297.52 MB` (`144.81 / 77.85 / 27.44`) | `15.02% / 24.85% / 27.04%` | `- / 17.04% (27.04%)` |

**诚实局限与不利样本说明**：

1. **`r31b-final` 三组在活动桌面期间均录得 `endpoints_invalid`**：坐标取证显示问题并非掉帧阻塞（`moveP95 = 21.9–22.0 ms`, `maxDispatchJitterMs = 0.9–2.0 ms`），而是滚动条抓拖偶发丢失目标或停滞——例如 `r31b-final-LowR6-browse-cold` 中 `burst-0-63`（`grabY=263.4, scroll=3521`）完全未抓取滑块导致闭环拉到 `relY=4157.2`，仅 `500 ms` 后相同源码与近似坐标的 `burst-0-21`（`grabY=263.4, scroll=3521 -> 5282`）即以 `err=0.11` 精准命中；同时 `r31b-R6-browse-cold` 曾在正常环境完成 `140/140` 全命中、`r31a` 四组全部 `endpointsOk=true`。后续回归真机基准时需保持桌面静置避免光标/焦点干扰，再补测完全 `valid=true` 的长跑样本。
2. **`r31b-final-R6-warm` 播放态内存与 `app` 波动**：`r31b-final-R6-warm` 录得 `peakGroupMB = 297.52 MB`（其中 `renderer = 144.81 MB`, `gpu = 77.85 MB`），在 `r31b-final-R6-browse-cold` 中 `app` 进程曾短暂波动至 `40.68 MB`（虽 `renderer` 降至 `104.89 MB` 使整组仅 `270.38 MB`）。

---

## 三、两项被证伪并彻底回退的降 CPU 实验

### 1. `r31c`：前端+后端 `MAX_PLAYLIST_DECODE_PERMITS = 3` 并发限流（已回退）

- **假设**：由于 `r31b-R6-browse-cold` Top 12 峰值 1 秒窗中，热回访仅用 `108–174 ms` 使 `1` 秒内最多涌入 `3` 个 burst（约 `336` 张封面）且 `openingPathLimit(width, 'viewport')` 在 `width >= 4` 时把并发放大到 `12`，因此把 [cover_pixels.rs](../../src-tauri/src/audio/cover_pixels.rs) 的 `MAX_PLAYLIST_DECODE_PERMITS` 从 `6` 降为 `3`（`width = 3 < 4` 将自动同时将前端 `viewport` 并发降至 `3`，且不破坏既有前端契约测试），预期可消峰并压降 CPU。
- **隔离产物与实测**（`r31c-bin` `exeSha256: 1FB2128BF327C0706CFBD67716F4370A64CE1DC772B3DAD0DE264C073F3D040D`）：
  - `r31c-5lap`（normal / `R6-browse` / warm 5）：`peakGroupMB` 由 `r31a-5lap` 的 `287.57 MB` 降至 **`260.01 MB`**（`ren 118.40 + gpu 71.87 + app 22.46`），峰值 CPU 由 `30.74%` 降至 `26.30%`（P95 `27.53 -> 21.40%`）；
  - **但 `L0` 延迟大幅恶化突破 `< 1000 ms` 红线**：`med 1023 ms / max 1265 ms`（`r31a-5lap` 为 `638 / 715 ms`），且 **`L1–L4` 均值 CPU 几乎未降**（`16.47%` vs `r31a-5lap` `16.93%`，其中 `ren` `7.83%` vs `7.69%`、`gpu` `3.20%` vs `2.73%`、`app` `3.60%` vs `4.55%`），并出现 `bad=17, maxErr=61.90`。
- **结论**：单纯缩小并发池只是拉长排队等待时间（反而推高慢落点风险并造成高延迟滑块失配），并未真正减少每圈的解码/渲染总计算量；已彻底回退 `cover_pixels.rs`。

### 2. `r31d`：`skipVerifiedPredecode` + 真实 DOM 展示背压（已回退）

- **假设**：`r31a-R6-warm-trace` 显示 `predecodeCoverImage` 离屏 `<img>` 引发 `3,795` 次 `r.onload`，与真实 DOM `<img>` 合计 `7,388` 次 `EventDispatch("load")`；为避免 `r30b` 无背压导致 `519 MB` 内存爆炸，新增 `waitForCoverPresentation(token)` 让 `skipVerifiedPredecode` 跳过离屏 `new Image()` 后仍占用 `runtime.active` / `playlistVisualHydrationActiveRef` 并发槽，直至真实 DOM `<PlaylistCoverImage>` 触发 `'loaded' | 'failed'`（带视口离开即时解除和防 64ms 死锁刷新）。
- **隔离产物与实测**（`r31d-bin` `exeSha256: FE4F5DEDA78C307B2AC400D06044A073E2C902D9394A7B631C1ABD2478A086BA`，虽然全部单测与 6 组浏览器测试均绿，且成功避免内存爆炸）：
  - `r31d-5lap`（warm 5）：`70/70 endpointsOk=true`，`peakGroupMB = 282.80 MB`（`ren+gpu = 198.07` vs `r31a 217.04`），`L0 = 660 / 782 ms`，drag CPU `14.69%`、`L1–L4` **`17.53%`**（高于 `r31a` `16.93%`）；
  - `r31d-R6-browse-cold`（normal cold 10）：`valid=false`（`bad=2, maxErr=30.47`），`moveP95` 恶化至 **`34.3 ms`**（`>50ms 0.11%`），`peakGroupMB = 273.08 MB`，drag CPU 反升至 **`15.20%`**（`L1+ 15.85%`）；
  - `r31d-LowR6-browse-cold`（low cold 10）：`valid=false`（`bad=5, maxErr=53.09`），`L0 = 522 / 594 ms`，`peakGroupMB = 273.96 MB`，drag CPU `14.05%`；
  - `r31d-R6-warm-trace`（`22.81s`, `bad=1`）：虽把 `r.onload` 从 `3,795` 减到 `2,372`（仅 `-37.5%`，因 `fast` 拖动与 `overscan` 仍走 `predecodeCoverImage`）、`V8.GC` 从 `8,526` 减到 `7,638 ms`，但 `DecodeImage` 仍不降反升（**`7,037 -> 7,510`**）、`EventDispatch("load")` 耗时从 `1,550.5 ms` 升至 **`1,848.1 ms`**、`CrRendererMain` top-level `tdur` 从 `13,855 ms` 升至 **`14,536 ms`**。
- **结论**：只要温态浏览仍对 off-screen 封面反复驱逐并在回滑时重建 DOM `<img>`，WebView2 的 `GpuImageDecodeCache` 与 `load` 派发开销就无法靠绕开离屏预解码消除，反因槽位受 DOM 帧周期牵连而抬高主线程等待与掉帧；已彻底回退 `r31d`。

---

## 四、320Hz 多核线程级 `tdur` CPU 归因与 Round 32 主攻路线

对 `r31a-R6-warm-trace`（`21.91s`, `1,276,229` 条事件）按非重叠顶层 `tdur` 统计并结合 250ms 进程级采样，明确了当前温态 `~14.7–17.0%`（以及冷态 `~14%`）20 线程 CPU 的真实账本：

1. **进程与线程构成（320Hz 显示器）**：
   - **`Renderer CrRendererMain`**：`13,855 ms`（20 线程占比 `3.16%`，在 Windows 进程汇总占 ~`4.35%`+含 GC/V8 背景辅助），驱动 `4,081` 次 `BeginMainFrame`（约 `186 Hz`）、`Layerize 3,933 ms`、`FunctionCall 3,755 ms`（`41,356` 次）、`EventDispatch 3,117 ms`；
   - **主线程内部 Top JS / Event 热点**：
     1. `scroll` 事件（`n=292`）内触发 `PlaylistPanel` 同步窗口/布局计算 `l()`：**`1,386.4 ms`** + `D()`（React 同步 commit）：**`1,020.8 ms`**（合计主线程热点第一位）；
     2. `EventDispatch("load")`（`n=7,388`）：**`1,550.5 ms`**（由温态循环驱逐+重新加载触发）；
     3. `ASIDE.playlist-playback-dock` 播放态高频 `Paint`（`n=1,345`，`~60 Hz`）与 `motion` 动画回调 `h()`（`n=1,796`, `151.8 ms`）；
   - **`Renderer Compositor` + `gpu` 进程**：`Compositor` `3,340 ms`（`6,884` 次 `MainFrame.Draw`，约 `314 FPS`），配合 `gpu` 进程在 320Hz 下占整机 `2.7–3.2%` CPU；
   - **`Renderer 16× ThreadPoolForegroundWorker`**：合计消耗 `~7,800 ms tdur`（`~1.8–2.5%` 20T CPU），几乎全部耗在 **`GpuImageDecodeCache::DecodeImage`（`~7,000+` 次）** 与 **`V8.GC_MC_BACKGROUND_MARKING`（`8.53s`）**；
   - **`app`（Rust 后端）+ `browser`**：冷态 `L0` 时 `app` 占 `~4.1%`（峰值 `9.24%`）、温态 `1.8–4.4%`、`browser` `1.4–1.6%`。

2. **Round 32（突破 `< 10%` 峰值与均值）明确优先级**：
   1. **消除 `scroll` 同步重排/重绘热点（`1,386 ms + 1,020 ms`）**：检查 [usePlaylistTileRenderWindow.ts](../../src/features/player/hooks/usePlaylistTileRenderWindow.ts) 与 [PlaylistPanel.tsx](../../src/features/player/components/PlaylistPanel.tsx)，剖析 `scrollingFast` 下究竟哪些滚动同步计算仍在触发 `flushSync` / 布局重算与全页 `.playlist-panel` Paint，在不引发 `playlistTileContentWindow` 首帧空白或滑块脱轨的前提下压缩主线程 `scroll` 单帧工作量。
   2. **隔离播放态 `ProgressControl` 60Hz `dockPaint`（`1,345` 次）**：定位 [ControlDock.tsx](../../src/features/player/components/ControlDock.tsx#L133-L147) 中 `paintVisualRatio` 逐帧更新 `--player-range-scale`/`--player-thumb-x` 导致整条 `<aside class="playlist-playback-dock">` 重绘的问题，把重绘隔离到进度条独立合成层（保留半透明模糊背景视觉）。
   3. **抑制温态重复回滑驱逐与 320Hz 合成帧频率放大**：在保住冷访与总内存 `≤ 270–290 MB` 下，重新审视密集网格全驱逐（`residentFloor = 0`）与 `PRESENTED_URL_LIMIT = 512` 引起的每圈几千次 `DecodeImage` / `V8.GC` / `animationend`，探索真正减少每圈工作总量的温态轻量驻留与动画合并策略。
