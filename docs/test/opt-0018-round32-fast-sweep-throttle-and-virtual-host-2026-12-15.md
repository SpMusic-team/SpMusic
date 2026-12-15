---
doc_id: "TEST-OPT-0018-ROUND32-2026-12-15"
title: "OPT-0018 Round 32 快拖节流与 WebView2 虚拟主机映射实证报告"
doc_type: "test"
status: "done"
owner_agent: "lead"
version_scope: "project"
created: "2026-12-15"
updated: "2026-12-15"
source_documents:
  - "docs/test/opt-0018-round31-wave-batching-and-cpu-attribution-2026-12-15.md"
  - "docs/architecture/playlist-artwork-loading.md"
  - "src/features/player/hooks/usePlaylistTileRenderWindow.ts"
  - "src-tauri/src/webview_gestures.rs"
  - "src-tauri/src/lib.rs"
  - "src/features/player/services/audioCommands.ts"
  - "src/features/player/services/audioThumbnailPathUrl.test.mjs"
---

# OPT-0018 Round 32 快拖节流与 WebView2 虚拟主机映射实证报告

## 验收口径与执行摘要

本轮基于 Round 31（`9c2171c`）继续推进 **20 逻辑线程任务管理器等效 CPU < 10%** 目标，严格保持既有视觉（圆角、阴影、3 处 `backdrop-filter: blur(10px)`、脉冲占位、`160 ms` 渐显、键盘/选区/无障碍）与测试断言不放松。全部真机验证均在同机隔离 Release 环境完成（`12th Gen Intel(R) Core(TM) i7-12700KF` `20` 逻辑线程、`2560 × 1440` @ `320 Hz`、`14` 列、`1807` 首 M3U8、`SPMUSIC_FIRST_SCREEN=1`，临时产物位于 `.local-handoff/opt-0018-demand/drag-500mb/round32/`，不纳入版本库）。

本轮按实证推进了 4 个候选版（`r32a`、`r32b`、`r32c`、`r32d`），**保留胜出的 `r32a + r32d`（彻底回退被证伪的 `r32b` 与 `r32c`）**：

- **`r32a`（保留）**：[usePlaylistTileRenderWindow.ts](../../src/features/player/hooks/usePlaylistTileRenderWindow.ts) 在密集快拖（`level === 2 && grid.dataset.scrollingFast === 'true' && compactSweep.current`）下，对不足 `36 ms` 的连续视口提交启用尾随定时器节流。实测使 `scroll` 主线程事件总耗时下降 **`50.5%`**（`1,447.0 -> 715.8 ms`），冷浏览 `moveP95` 由 `21.8 ms` 降至 **`15.7 ms`**（`-28%`）。
- **`r32b`（证伪回滚）**：尝试在 [useLibraryArtwork.ts](../../src/features/player/hooks/useLibraryArtwork.ts) 上调 `MAX_ASSET_RESIDENT = 2048` 以期减少离屏重复请求，直接违反 `libraryArtworkRecovery.test.mjs` 视口驱逐契约（`:896` 与 `:917`），已完整回滚。
- **`r32c`（证伪回滚）**：尝试注册异步自定义协议 `coverthumb://` 并返回 `Cache-Control: public, max-age=31536000, immutable`，经 Chrome Trace 实测 `5,580/5,580` 次 `200 OK` 仍 **`fromCache = 0`**，证明 WebView2 `WebResourceRequested` 自定义协议完全绕过 Chromium HTTP 缓存，且 `r32c-5lap` 拖动 CPU 反升至 `17.45%`（`L1+ 14.85%`），已完整删除并回滚。
- **`r32d`（保留）**：改用 Windows WebView2 原生 [ICoreWebView2_3::SetVirtualHostNameToFolderMapping](../../src-tauri/src/webview_gestures.rs) 将 `cache_dir/audio/thumbnails` 只读映射至 `https://coverthumb.localhost`，经由 [audioThumbnailPathUrl](../../src/features/player/services/audioCommands.ts) 与严格单段路径校验 [resolveVirtualHostThumbnailUrl](../../src/features/player/services/audioCommands.ts) 接入（挂载失败或不匹配自动回退 `convertFileSrc`）。实测彻底消除热态与稳态 `app` / `utility` 进程的跨进程回调开销：
  - 普通冷浏览 10 圈（`r32d-R6-browse-cold`，`valid = true`，**140/140**）：全段拖动 CPU 均值由 Round 31 `14.84%` 降至 **`13.40%`**（`L1+` 由 `14.28%` 降至 **`12.37%`**，Laps 3–9 仅 **`11.28%–13.02%`**，其中 `app` 仅 `0.00%–0.01%`、`utility` 仅 `0.00%–0.03%`）；`L0 med/max = 496 / 628 ms`，`peakGroupMB = 272.29 MB`，`idle = 181.24 MB`，`moveP95 = 15.8 ms`，`>50ms = 0.05%`。
  - 低内存冷浏览 10 圈（`r32d-LowR6-browse-cold`，`valid = true`，**140/140**）：全段拖动 CPU 均值由 Round 31 `15.36%–15.38%` 降至 **`13.57%`**（`P95 19.40%`、`max 22.04%`，`L1+` 由 `14.59%–14.77%` 降至 **`12.84%`**，Laps 2–9 **`11.74%–13.82%`**）；`L0 med/max = 514 / 559 ms`，`peakGroupMB = 273.83 MB`，`idle = 178.50 MB`，`moveP95 = 15.7 ms`，`>50ms = 0.08%`。

---

## 一、Round 32 实验台账与对照汇总

> 口径说明：本表全部 CPU 数据由统一脚本 `round32/summarize-cpu.mjs` 对 `cpu.csv` 按 `1000 ms` 滑动窗口（`dt >= 750 ms`、`20` 逻辑线程）在 `drive.json` 首末手势区间（`gestures[0].tPageStart .. gestures.at(-1).tPageEnd`）统计，因此对 Round 31 与 Round 32 严格同口径可比（该口径下 `r31a-R6-browse-cold` 均值为 `14.84%`，与前文按另一段统计的 `13.91%` 口径差异已标注，不混用比较）。

| 实验版本（SHA 前缀） | 场景 / 模式 / 圈数 | `valid`（失效项） | `peakGroupMB` / `idleMB` | `L0 med / max` | `warm P95 / max` | `moveP95` / `>50ms%` | 全段 CPU（均值 / P95 / max） | `L1+` CPU（均值 / P95 / max） | 结论 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `r31a` (`BFC11497`) | `R6-browse` / normal / cold 10 | `true` | `271.90` / `196.06` | `521 / 616 ms` | `173 / 190 ms` | `21.8 ms` / `0.04%` | `14.84% / 20.45% / 24.01%` | `14.28% / 18.62% / 21.33%` | Round 31 对照 |
| `r31b-final` (`4E7FF0CE`) | `R6-browse` / normal / cold 10 | `false` (`bad=13`) | `270.38` / `189.77` | `508 / 577 ms` | `195 / 524 ms` | `22.0 ms` / `0.04%` | `14.84% / 20.76% / 23.52%` | `14.19% / 18.85% / 22.84%` | Round 31 封口 |
| `r32a` (`7671A92E`) | `R6-browse` / normal / cold 10 | `false` (`bad=1, 1.04行`) | `272.54` / `186.29` | `502 / 661 ms` | `173 / 198 ms` | `15.7 ms` / `0.03%` | `14.55% / 20.21% / 22.60%` | `13.94% / 16.80% / 19.77%` | **胜出保留** |
| **`r32d` (`97A129FB`)** | **`R6-browse` / normal / cold 10** | **`true` (140/140)** | **`272.29` / `181.24`** | **`496 / 628 ms`** | **`161 / 179 ms`** | **`15.8 ms` / `0.05%`** | **`13.40% / 21.11% / 24.14%`** | **`12.37% / 17.27% / 20.31%`** | **最终保留** |
| `r31a` (`BFC11497`) | `R6-browse` / low / cold 10 | `true` | `279.08` / `203.33` | `512 / 576 ms` | `173 / 218 ms` | `21.8 ms` / `0.04%` | `15.36% / 21.79% / 25.30%` | `14.59% / 16.93% / 18.26%` | Round 31 对照 |
| `r31b-final` (`4E7FF0CE`) | `R6-browse` / low / cold 10 | `false` (`bad=6`) | `270.73` / `188.92` | `545 / 754 ms` | `182 / 475 ms` | `21.9 ms` / `0.04%` | `15.38% / 21.54% / 26.37%` | `14.77% / 18.53% / 21.54%` | Round 31 封口 |
| `r32a` (`7671A92E`) | `R6-browse` / low / cold 10 | `false` (`bad=1, 53.0行`) | `267.11` / `178.59` | `535 / 598 ms` | `171 / 178 ms` | `18.7 ms` / `0.03%` | `15.50% / 20.76% / 23.58%` | `14.80% / 19.57% / 22.42%` | 过渡胜出 |
| **`r32d` (`97A129FB`)** | **`R6-browse` / low / cold 10** | **`true` (140/140)** | **`273.83` / `178.50`** | **`514 / 559 ms`** | **`167 / 177 ms`** | **`15.7 ms` / `0.08%`** | **`13.57% / 19.40% / 22.04%`** | **`12.84% / 16.29% / 20.14%`** | **最终保留** |
| `r31a-5lap` | `R6-browse` / normal / warm 5 | `false` (`coverage_short`) | `287.57` | — | — | — | `16.86% / 27.47% / 30.20%` | `14.07% / 18.37% / 19.55%` | 5 圈快筛对照 |
| `r32a-5lap` | `R6-browse` / normal / warm 5 | `false` (`coverage_short`, `bad=1`) | `277.78` | — | — | — | `16.35% / 24.43% / 27.87%` | `13.87% / 16.86% / 22.50%` | 5 圈对照 |
| `r32c-5lap` (`0B4B5875`) | `R6-browse` / normal / warm 5 | `false` (`coverage_short`, `bad=1`) | `283.33` | — | — | — | `17.45% / 26.66% / 29.37%` | `14.85% / 18.66% / 20.85%` | **证伪已回滚** |
| **`r32d-5lap` (`97A129FB`)** | **`R6-browse` / normal / warm 5** | `false` (`coverage_short`, **70/70准**) | **`280.56`** | — | — | **`18.7 ms` / `0.05%`** | **`16.06% / 24.77% / 26.02%`** | **`13.45% / 19.34% / 22.94%`** | **第4圈 `11.55%`** |

> 注：以上全部运行中 `notReady = 0`、`missingTotal = 0`。`5lap` 快筛设定 `-PreDragMs 5000 -PostIdleMs 5000` 均按预期仅触发 `coverage_short: actualMs~2021 < 5000`。

---

## 二、分进程与分圈 CPU 深度归因（为什么稳态降到 `11.28–13.02%`）

以 10 圈冷缓存普通模式（`R6-browse-cold`）与低内存模式（`LowR6-browse-cold`）对比关键节点进程均值（百分比为占整机 20 线程比例）：

| 阶段 / 版本 | `totAvg` | `renAvg` | `gpuAvg` | `brAvg` | `appAvg` | `utilAvg` | 解读 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `r31a-R6-browse-cold`（全段 / `L1+`） | `14.84%` / `14.28%` | `7.83%` / `7.96%` | `3.02%` / `3.03%` | `1.45%` / `1.44%` | `2.06%` / `1.37%` | `0.49%` / `0.49%` | `asset://` 每图跨 `utility` 与 `app` |
| `r32a-R6-browse-cold`（全段 / `L1+`） | `14.55%` / `13.94%` | `7.60%` / `7.74%` | `2.62%` / `2.71%` | `1.59%` / `1.54%` | `2.24%` / `1.45%` | `0.50%` / `0.49%` | `Lap 0/1 app` `6.14%`/`3.30%`，稳态 `app ~1.2%` |
| **`r32d-R6-browse-cold`（全段 / `L1+`）** | **`13.40%` / `12.37%`** | `8.00%` / `8.09%` | **`2.62%` / `2.39%`** | `1.67%` / `1.65%` | **`1.06%` / `0.23%`** | **`0.05%` / `0.01%`** | **`L1+` `app+util` 由 `1.94%` 压到 `0.24%`** |
| `r32d-R6-browse-cold` `Lap 3..9` 区间 | **`11.28%–13.02%`** | `7.68%–9.12%` | `1.89%–2.45%` | `1.36%–1.80%` | **`0.00%–0.01%`** | **`0.00%–0.03%`** | 热态仅存 `ren (~8%) + gpu (~2.2%) + br (~1.6%)` |
| **`r32d-LowR6-browse-cold`（全段 / `L1+`）** | **`13.57%` / `12.84%`** | **`7.50%` / `7.58%`** | `3.22%` / `3.31%` | `1.74%` / `1.72%` | **`1.07%` / `0.22%`** | **`0.05%` / `0.00%`** | `Lap 5/6/7` 低至 **`11.74% / 11.75% / 12.18%`** |
| `r32d-5lap` 第 4 圈 | **`11.55%`** (`max 13.76%`) | `7.58%` | `1.89%` | `2.08%` | **`0.00%`** | **`0.00%`** | `app` 与 `utility` 均彻底清零 |

### Chrome Trace 对照（`R6-warm-trace`，`valid = true`，`28` gestures）

| 指标 | `r31a-R6-warm-trace` | `r32a-R6-warm-trace` | `r32c-R6-warm-trace` | **`r32d-R6-warm-trace`** |
| --- | --- | --- | --- | --- |
| 缩略图协议请求 | `http://asset.localhost` (`3,959`) | `http://asset.localhost` (`3,932`) | `coverthumb://localhost` (`3,868`) | **`https://coverthumb.localhost` (`3,961`, `asset=0`)** |
| HTTP `200` / `fromCache=true` | 全部 `200` / `0` | `5,649` / `0` | `5,580` / `0` | **`5,679` / `0`** |
| `EventDispatch("scroll")` `tdur` | `1,447.0 ms` | `715.8 ms` (`-50.5%`) | — | **`590.7 ms`**（再 `-17.5%`） |
| `Layout`（次数 / `tdur`） | `732` / `669.0 ms` | `637` / `582.7 ms` | — | `639` / **`538.9 ms`** |
| `Layerize`（次数 / `tdur`） | `4,168.3 ms` | `4,250.5 ms` | — | **`4,120.3 ms`** |
| `V8.GC` `tdur` | `7,366.9 ms` (`120` MajorGC) | `7,186.8 ms` (`220` 计次*) | — | `7,198.0 ms` (`216` 计次*) |
| `moveP95` / `>50ms%` | `25.0 ms` / `0%` | `21.9 ms` / `0%` | `25.0 ms` / `0%` | `22.0 ms` / `0%` |

> *注：`r32a`/`r32d` 的 Trace 统计脚本将 `V8.GC_MC_MARK` 一并计入 `majorGc` 计数，故按同一脚本重新扫描 `r32a`（`220`）与 `r32d`（`216`）同口径比较，不可直接与 `r31a` 仅计 `MajorGC` 的 `120` 混比；`tdur` 合计均为全 `V8.GC*` 事件总时长。Trace 启动 `chrome-trace.json` 会额外触发 `utility` 进程 `~854 MB` 追踪内存，不代表常规使用内存。

---

## 三、不利样本、未解决项与 Round 33 建议

1. **未完成 `< 10%` CPU 硬目标**：当前冷浏览全段均值已降至 `13.40%`（普通）/ `13.57%`（低内存），稳态第 3–9 圈稳定在 **`11.28%–13.02%`**，**距离 `< 10%` 仍差 `1.3–3.6` 个百分点**。
2. **`fromCache = 0` 仍然存在**：即使通过 WebView2 原生 `SetVirtualHostNameToFolderMapping` 将 `app` 与 `utility` 在稳态降为 `0.00%`，每次滑入视口仍产生 `3,961` 次 `https://coverthumb.localhost` 资源加载请求（`fromCache = 0`）与渲染器图片解码，导致稳态下 **`ren` 仍占 `~7.5–8.1%`、`gpu ~2.2–3.3%`、`br ~1.6–1.7%`**。
3. **`Lap 0–1` 仍有 `app` 突发（`5.17–5.26%` / `2.07–2.10%`）**：冷启动首两圈需生成未落盘缩略图并配合后台预热，致使 `allCpu`（`13.40–13.57%`）显著高于 `L1+`（`12.37–12.84%`）与第 3–9 圈稳态。
4. **后续 Round 33 优先方向（实证线索已在 Round 32 锁定）**：
   - **渲染端 `ren ~8%` 与 `gpu ~2.4%`**：排查 [PlaylistPlaybackDock.tsx](../../src/features/player/components/PlaylistPlaybackDock.tsx#L573) 的 `<nav key={controllerHidden ? 'hidden' : 'visible'}>` 与 [usePlaylistControllerMotion.ts](../../src/features/player/hooks/usePlaylistControllerMotion.ts) 在方向翻转时触发的高频 `dockPaint`（此前在 `r32a-R6-warm-trace` 观测为 `1,294` 次）；验证进一步放宽 `36 ms` 快拖节流窗（如 `48–64 ms`）或收窄快拖期非必要预取请求对 `Layerize`、`DecodeImage` 与 `V8.GC` 的削减上限。
   - **冷期 `Lap 0–1` `app` 峰值**：审计 `library_cover_warmup` 在活跃拖曳窗口期间的让路/延迟策略，消除高并发背景预热与前台冷拖的 `app` 叠加尖峰。

---

## 四、最终回归验证（保留代码：`r32a + r32d`）

- 修改与新增代码文件：
  - [usePlaylistTileRenderWindow.ts](../../src/features/player/hooks/usePlaylistTileRenderWindow.ts)（`r32a`：`36 ms` 快速拖曳 `flushSync` 节流与尾随提交清理）
  - [webview_gestures.rs](../../src-tauri/src/webview_gestures.rs) 与 [lib.rs](../../src-tauri/src/lib.rs)（`r32d`：Windows `ICoreWebView2_3::SetVirtualHostNameToFolderMapping` 挂载 `https://coverthumb.localhost` 与初始化脚本注入）
  - [audioCommands.ts](../../src/features/player/services/audioCommands.ts) 与 [audioThumbnailPathUrl.test.mjs](../../src/features/player/services/audioThumbnailPathUrl.test.mjs)（`r32d`：单段安全文件名映射、路径穿越/特殊定界符拒绝与回退单测）
- 验证结果：
  - `npm run lint`：`0` errors、`0` warnings；
  - `npm test`：全部单元测试通过（含 `audioThumbnailPathUrl.test.mjs`）；
  - `npm run test:rust`：`458 passed, 0 failed, 10 ignored`（含 `webview_gestures::tests::virtual_host_init_script_normalizes_slashes_and_escapes_json`）；
  - 6 组歌单浏览器测试（IPv4 Vite `127.0.0.1:5173`，测完立即终止守护进程）：`playlistTileContentWindow`、`playlistWheelReadiness`、`playlistCoverLoadingLatency`（`1616.6 ms`, `cardRects: 0`, `thumbnails: 132`）、`playlistCoverPlaceholder`、`playlistCoverPreload`（12 项契约）、`playlistCoverReveal`（`6 passed`）全部通过；
  - `npm run build` + `build-isolated-bench.mjs`：冻结包 `r32d-bin/spmusic_bench.exe`（`SHA256: 97A129FB71B88FAFD4AED9B406BC44E195718741893130CDA26EFB0FFA31D184`）。
