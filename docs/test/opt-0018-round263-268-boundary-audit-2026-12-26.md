---
doc_id: "TEST-OPT-0018-R263-268-2026-12-26"
title: "OPT-0018 第 263 至 268 轮实证深挖、Skia 裁剪突破与零视觉差边界验收"
doc_type: "test"
status: "done"
owner_agent: "lead"
version_scope: "v0.2"
created: "2026-12-26"
updated: "2026-12-26"
source_documents:
  - "docs/test/opt-0018-round248-262-ipc-batching-and-trace-2026-12-26.md"
  - "docs/architecture/playlist-artwork-loading.md"
  - "src/features/player/hooks/usePlaylistTileRenderWindow.ts"
  - "src/features/player/styles/player/playlist-panel.css"
  - "src/features/player/components/PlaylistCoverImage.tsx"
  - "src-tauri/src/webview_gestures.rs"
  - "tools/drag-memory-500mb/summarize-cpu.mjs"
---

# OPT-0018 第 263 至 268 轮实证深挖、Skia 裁剪突破与零视觉差边界验收

## 范围与硬约束

在**用户可见视觉效果 100% 保持一致**（保留所有可见 `backdrop-filter: blur(10px)`、圆角、阴影、脉冲占位、清晰图淡入/淡出、键盘/焦点轮廓、测试断言及 JPEG 4:4:4 `11/11/11`）的前提下，基于分支 `feature/opt-0018-round66-cold500`（起点 `6d24636`，未修改、未合并或推送 `develop` 的 `5c8a5a4`），围绕 `round254/trace` 全线程热点开展 R263–R268 单变量实证实验与边界验证。

- 压测配置：隔离 Release 包 `spmusic_bench.exe`，网易-我喜欢歌单，`2560×1439`、主屏 **`320 Hz`**，冷缓存（`-CacheSeed cold -Probe light -SampleCpu -PreDragMs 3000 -PostIdleMs 15000`），`R6` 开启 `-ShiftTargets`，开启 `SPMUSIC_FIRST_SCREEN=1`，每场运行前执行 2 秒主机空闲门禁（`<= 20%`）。
- 指标口径：CPU 峰值来自 `tools/drag-memory-500mb/summarize-cpu.mjs`（20 逻辑线程归一化、右对齐约 1 秒窗口代理峰值）；整场 CPU 总秒数为 `cpu.csv` 各角色 `max(cpuMs) - min(cpuMs)` 折算秒数；内存为进程组私有工作集（十进制 MB）。

## 本批保留提交（`6d24636..f320ecc`）

| 提交 | 轮次 | 文件 | 改动与零视觉差保证 |
| --- | --- | --- | --- |
| `7436143` | **R265** | `src/features/player/hooks/usePlaylistTileRenderWindow.ts` | 在 `measure()`、非滚动 `refresh()` 与 `getVisibleTrackBands()` 中缓存 `grid.offsetTop` 与 `panel.clientHeight`，供滚动热路径复用；面板/视图失效或尺寸变更时立即刷新缓存 |
| `f320ecc` | **R267** | `src/features/player/styles/player/playlist-panel.css` | 对 `level=2` 非选区且可用卡片（该选择器原本已设 `overflow: visible` 以避免祖先圆角裁剪）追加 `contain: layout style;` 移除默认 `contain: paint` 导致的 Skia 逐卡矩形裁剪开销 |

## 单轮实验、证伪与回滚记录

| 轮次 | 假设与方案 | 关键实测结果 | 结论 |
| --- | --- | --- | --- |
| **R263** | 新建 `src-tauri/src/thumb_http.rs`，用 `127.0.0.1` HTTP/1.1 `keep-alive` + `Cache-Control: public, max-age=31536000, immutable` 替代 `SetVirtualHostNameToFolderMapping` | `browser` CPU 大降（`low-20: 28.38→17.84 s`、`normal-20: 27.52→18.64 s`）且 `L10-19` `app` 仅 `0.28–1.08 s`（证实缓存命中）；但 Chromium NetworkService HTTP 缓存在 `utility` 进程引入 **`19.56 / 19.72 s`** 新开销，总 CPU 反升（`low-20: 187.44 s`、`normal-20: 195.39 s`、`R2-20: 44.19 s`），`low-20` 峰值升至 **`289.15 MB`**、`lap0Max=421 ms` | **证伪并彻底回滚**（删除 `thumb_http.rs`，还原 `lib.rs`、`webview_gestures.rs`） |
| **R264** | `PlaylistCoverImage.tsx` 仅在 `loaded === false` 时挂 JSX `onLoad`（`loaded === true` 改用 `!element.complete` 时原生 `{ once: true }` 兜底）以消除 `EventDispatch:load` | 通过 `lint`/`npm test`/3 组封面测试；5 圈 Trace 显示 `EventDispatch:load` 仅 `16,034/1,222.9 ms → 15,873/1,192.6 ms`（`-161` 次 / `-30.3 ms`），证实约 `8,000` 次 DOM `load` 系虚拟主机 `fromCache: false` 重挂载加载所致；`low-20` 峰值升至 **`291.83 MB`**、`tot=178.89 s` | **证伪并彻底回滚** |
| R265a | `useLibraryArtwork.ts` `replacementObserver` 过滤 `.playlist-grid` | `round254/trace` 仅占 `37.1 ms`（20 圈约 `0.15 s`，`< 0.1%`） | 收益过小，跳过 |
| **R265** | `usePlaylistTileRenderWindow.ts` 缓存 `grid.offsetTop` 与 `panel.clientHeight` | 5 圈 `scroll` 内 `Layout` 未归零（`36/117.6 ms`，系 `flushSync` 重挂载约 800 节点），但 4 场全量实测可复现改善：`low-20` `173.89 s`（`cpuAll 18.95%`、`lap0Med 211 ms`）、`normal-20` `176.97 s`（`cpuAll 18.50%`、`lap0Med 205.5 ms`、`lap0Max 321 ms`）、`low-rep` `175.23 s`、`R2-20` **`33.31 s`**（回访 **`10.69%`**） | **保留提交**（`7436143`） |
| **R266** | 给 `level=2` 非聚焦卡片加 `contain: size layout style paint;` 缩小 `playlist-panel` 重绘区 | 5 圈 **`Paint` 暴降 `-696.7 ms`（`-32.3%`）**、`SECTION.playlist-panel` 重绘降 **`-51.7%`**（`650.0→313.8 ms`）；但逐卡裁剪使 **`RasterTask` 暴涨 `+1,395.4 ms`（`+25.6%`）**，总 CPU 全线上涨（`low-20: 185.89 s`、`normal-20: 189.83 s`、`R2-20: 35.75 s`） | **证伪并彻底回滚**（暴露了 Skia 逐卡裁剪代价） |
| **R267** | 反向利用 R266 实证结论：对 `level=2` 非选区/可用 `.playlist-card-cover` 移除默认 `contain: paint`（改 `contain: layout style;`） | 5 圈 **`RasterTask` 创历史新低 `5,190.9 ms`**（较 R254 `-261.1 ms`、较 R265 `-409.0 ms`、较 R266 **`-1,656.5 ms`**），`Paint` `-32.3 ms`、`Layerize` `-33.9 ms`；`low-20` **`peakMB=265.01 MB`**、`tot=172.50 s`；`normal-20` **`peakMB=268.57 MB`** | **保留提交**（`f320ecc`） |

## 5 圈 `ChromeTrace` 演进（`R209 → R244 → R254 → R267`）

| 事件 | `R209` (`a43f091`) | `R244` (`2ca4d12`) | `R254` (`ba72091`) | **`R267` (`f320ecc`)** | `R209 → R267` 变化 |
| --- | ---: | ---: | ---: | ---: | ---: |
| **`RasterTask`** | `19,699 / 5,773.6 ms` | `19,271 / 5,734.8 ms` | `18,952 / 5,452.0 ms` | **`19,096 / 5,190.9 ms`** | **`-582.7 ms` (`-10.1%`)** |
| **`Paint`** | `19,902 / 2,360.0 ms` | `18,480 / 2,218.4 ms` | `18,419 / 2,155.5 ms` | **`18,401 / 2,123.2 ms`** | **`-236.8 ms` (`-10.0%`)** |
| **`#document` Paint** | `3,848 / 1,235.1 ms` | `2,421 / 1,098.4 ms` | `2,433 / 1,068.0 ms` | **`2,438 / 1,046.9 ms`** | **`-188.2 ms` (`-15.2%`)** |
| **`Layerize`** | `7,993 / 1,761.3 ms` | `11,639 / 1,797.9 ms` | `11,242 / 1,718.6 ms` | **`11,361 / 1,684.7 ms`** | **`-76.6 ms`** |
| `UpdateLayoutTree` | `8,656 / 2,175.2 ms` | `2,988 / 1,500.2 ms` | `2,881 / 1,425.2 ms` | `3,018 / 1,499.7 ms` | 次数 `-65.1%` / `-675.5 ms` |
| `Layout` | `727 / 745.6 ms` | `729 / 748.1 ms` | `710 / 724.5 ms` | `721 / 721.2 ms` | `-24.4 ms` |
| `ipc.localhost` 请求数 | 1,034 | 1,062 | **670** | —（未改 IPC） | `-35.2%` |

> 说明：`R254` 中静止期 `s29..s42` 仍存在 `320 Hz` `onRaf`（`BeginMainFrame=320/s`、`Layerize~260/s`），经源码核查来自压测驱动 `tools/drag-memory-500mb/drive-trajectories.mjs:194`，并非产品代码空闲开销。

## R268 全量回归门禁（`f320ecc`）

- `npm run lint`：通过（0 errors）。
- `npm test`：通过（全量单元测试通过）。
- **7/7 核心浏览器测试全部通过**（临时 Vite 已在 `finally` 清理）：
  - `collectionQuickIndexOverlay.browser.test.mjs`
  - `playlistCoverPlaceholder.browser.test.mjs`
  - `playlistCoverPreload.browser.test.mjs`
  - `playlistCoverReveal.browser.test.mjs`（`9 passed`）
  - `playlistManagementMotion.browser.test.mjs`
  - `playlistTileContentWindow.browser.test.mjs`
  - `playlistWheelReadiness.browser.test.mjs`
- Rust 源码自 `ba72091`（R256）起无改动，既有结果：`audio::cover` `111 passed; 0 failed; 2 ignored`、`playlist` `143 passed; 0 failed; 4 ignored`。

## R268 最终 `320 Hz` 验收（`f320ecc`，`round267/bin/spmusic_bench.exe`）

| 样本（全部 `valid=true`） | 宿主空闲 | **峰值 MB** | L19 / `gpuL19` MB | 首屏 / 中位 / 最慢 ms | `gt500` / 松手最长 | `cpuAll` / 回访 % | 整场总 CPU 秒 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `R267/low-20`（同包） | 11.60% | **265.01** | 242.22 / **39.64** | **166** / 216 / **368** | 0 / **28.2(0)** | 19.55 / 14.04 | **172.50** |
| `R268-final/normal-20` | 10.59% | **264.62** | 251.08 / 45.03 | **164** / 214.5 / 380 | 0 / 37.4(0) | 21.95 / 15.35 | 178.86 |
| `R268-final/low-repeat` | 14.34% | **268.23** | **240.82** / 42.10 | 191 / **190.5** / 416 | 0 / 31.2(0) | **19.45** / 14.12 | **175.55** |
| `R268-final/low-r2-20-r2` | 13.98% | **257.77** | — | 195 / — / — | 0 / **12.5(0)** | 21.60 / **12.08** | 43.19（宿主 `gpu` 波动 `6.78%`） |

### 三场有效 `R6` 均值对比（`R245-final` → `R257-final` → `R267/R268-final`）

| 指标 | `R245-final` (`2ca4d12`) | `R257-final` (`ba72091`) | **`R267/R268-final` (`f320ecc`)** | 较 `R257` | 较 `R245` |
| --- | ---: | ---: | ---: | ---: | ---: |
| **进程组峰值 MB** | 284.94 | 277.43 | **265.95** | **`-11.48 MB`** | **`-18.99 MB`** |
| **点击歌单首屏 ms** | 198.67 | 194.00 | **173.67** | **`-20.33 ms`** | **`-25.00 ms`** |
| **冷落点中位 ms** | 236.67 | 228.67 | **207.00** | **`-21.67 ms`** | **`-29.67 ms`** |
| **整场总 CPU 秒** | 176.40 | 181.08 | **175.64** | **`-5.44 s`** | **`-0.76 s`** |

### 被排除的无效样本与编码审计（诚实记录）

- 无效样本（均无内存/延迟超限）：`R268-final/low-20`（`maxIntervalMs=172`，`peakMB=275.05`、`lap0Med=210.5 ms`、`lap0Max=364 ms`、`tot=176.50 s`）；`R268-final/low-r2-20`（`criticalZeros=1`，`peakMB=253.61`、`rel0Max=12.5(0)`、`cpuAll=15.89%`、`tot=34.78 s`）；`R267/low-r2-20`（`criticalZeros=1`，`peakMB=256.32`、`rel0Max=9.4(0)`、`cpuAll=14.13%`、`tot=35.31 s`）。
- **JPEG 4:4:4 SOF0 审计（`R268-final/low-2-j2check`）**：`1,651 / 1,651` 份 `-j2.jpg` 全为 `11/11/11`（`bad = 0`），`ISO_ROOT_CLEANED = true`（短覆盖 `1.98 s` 为预期落盘审计行为）。

## 实证确认的零视觉差物理/契约边界

经过 R263–R267 逐项消融与证伪，在**不改变产品视觉、画质与现有测试契约**的前提下，当前剩余主要开销均已触及明确边界：

1. **资源读取通道边界（`browser ~26–29 s`）**：R263 实证表明，绕过 `SetVirtualHostNameToFolderMapping` 改用 `127.0.0.1` HTTP `immutable` 缓存虽减 `browser ~9–11 s`，却在 Chromium NetworkService `utility` 进程增加 `+19.6 s`，总 CPU 反升 `+7.4~12.0 s`、峰值反升 `+14.2 MB`；WebView2 现有虚拟主机路径已是更优解。
2. **软光栅化与重解码下限（5 圈 `RasterTask 5.19 s`）**：去掉 `level=2` 冗余 `contain: paint`（R267）后已压至 `5,190.9 ms`（R266 证明额外加裁剪会暴涨 `+1,395 ms`）。剩余部分由约 `2.09 s` 的 `256×256 → 128×128` 重复软解缩放与约 `3.10 s` 的圆角/阴影/文字/脉冲光栅化构成，进一步压缩需改变缩略图尺寸档位、视觉效果或启用高内存 GPU 光栅化（历史实测 `388 MB` 超 `300 MB` 红线）。
3. **测试契约边界（`R237`）**：复用 `<img>` 而非销毁重建受 `playlistCoverReveal.browser.test.mjs:192` 的旧节点断连断言约束，未放宽断言。
4. **视觉取舍项（`R180a`）**：移除 Hero 3 处高不透明背景上的 `backdrop-filter: blur(10px)` 历史消融可再降 `peakMB -9.52 MB`、`gpu CPU -15.3%`、总 CPU `-10.18 s`，需用户决策是否允许视觉变更，当前未合入。
