---
doc_id: "TEST-OPT-0018-R227-247-2026-12-26"
title: "OPT-0018 第 227 至 247 轮 Codex 续接、离屏脉冲根治与 320Hz 终测"
doc_type: "test"
status: "done"
owner_agent: "lead"
version_scope: "v0.2"
created: "2026-12-26"
updated: "2026-12-26"
source_documents:
  - "docs/test/opt-0018-round211-226-320hz-commit-pacing-and-audit-2026-12-26.md"
  - "src/features/player/components/CollectionHero.tsx"
  - "src/features/player/components/AlbumLibraryPanel.tsx"
  - "src/features/player/components/FolderHierarchyPanel.tsx"
  - "src/features/player/components/PlaylistPanel.tsx"
  - "src/features/player/components/PlaylistCard.tsx"
  - "src/features/player/styles/player/playlist-panel.css"
  - "src/features/player/hooks/useAudioPlayer.ts"
  - "src/features/player/hooks/playerArtworkRecovery.test.mjs"
  - "src-tauri/src/audio/playlist_cover.rs"
  - "tools/drag-memory-500mb/summarize-cpu.mjs"
---

# OPT-0018 第 227 至 247 轮 Codex 续接、离屏脉冲根治与 320Hz 终测

## 范围与硬约束

在**用户可见视觉效果 100% 保持一致**（保留所有可见磨砂玻璃 `backdrop-filter: blur(10px)`、圆角、阴影、脉冲占位、清晰图淡入/淡出、键盘/焦点无障碍顺序及 JPEG 4:4:4 `11/11/11`）的前提下，接手 Codex 因限额中断的 `round227–round236` 现场（分支 `feature/opt-0018-round66-cold500`，基线 `25c302a`，未修改、未合并或推送 `develop` 的 `5c8a5a4`），完成复核提交并继续推进 R237–R245 单变量优化与终测验收。

- 压测配置：隔离 Release 包 `spmusic_bench.exe`，网易-我喜欢歌单（1,809 首），`2560×1439`、主屏 **`320 Hz`**（`frames.refreshRateHz = 320`），冷缓存（`-CacheSeed cold -Probe light -SampleCpu -PreDragMs 3000 -PostIdleMs 15000`），`R6` 均开启 `-ShiftTargets`，开启 `SPMUSIC_FIRST_SCREEN=1`，每场运行前执行 2 秒主机空闲门禁（`<= 20%`）。
- 指标口径：CPU 峰值来自 `tools/drag-memory-500mb/summarize-cpu.mjs`（20 逻辑线程归一化、右对齐约 1 秒窗口代理峰值）；整场 CPU 总秒数为 `cpu.csv` 各角色 `max(cpuMs) - min(cpuMs)` 折算秒数；内存为进程组私有工作集（十进制 MB）。账本见 `.local-handoff/opt-0018-demand/drag-500mb/r236-ledger.jsonl`。

## 本批保留提交（`25c302a..2ca4d12`）

| 提交 | 来源 / 轮次 | 文件 | 改动与零视觉差保证 |
| --- | --- | --- | --- |
| `1c9ea5c` | Codex R236 | `CollectionHero.tsx`、`AlbumLibraryPanel.tsx`、`FolderHierarchyPanel.tsx`、`PlaylistPanel.tsx` | 将 `offscreen={heroOffscreen}` 从 `localProjection` 拆分，修复减弱动态下专辑/文件夹可见 Hero 误套用 `data-hero-offscreen="true"` 的缺陷 |
| `73557ff` | Codex R236 | `useAudioPlayer.ts`、`playerArtworkRecovery.test.mjs` | 用 `WeakMap` 缓存 `artworkSourcePath`，用结构化数组快照替代拼接整屏大字符串 `windowKey`，并合并单次淘汰循环（附新单测） |
| `b5d461e` | R240 | `src-tauri/src/audio/playlist_cover.rs` | FLAC 快速封面读取手动维护 `cur_pos` 消除每元数据块 4 次 `stream_position` 系统调用与冗余 `seek`，ID3v2 APIC 前缀改用 `[u8; 512]` 栈缓冲 |
| `2ca4d12` | **R244** | `PlaylistCard.tsx`、`PlaylistPanel.tsx`、`playlist-panel.css` | 仅对视口外挂载（锚点行/缓冲行）且处于 `loading` 状态的卡片加 `data-pulse-suppressed="true"` 抑制离屏 `cover-placeholder-pulse`；所有可见卡片脉冲与 `playlistCoverPlaceholder` 契约 100% 不变 |

## 单轮实验、阻塞与回滚记录

| 轮次 | 方案 | 有效 / 空闲 | 峰值 / L19 MB | `gpuL5` / `gpuL19` MB | 首屏 / 中位 / 最慢 ms | `cpuAll` / 回访 % | 整场 CPU 秒 (`app`/`ren`/`gpu`/`brw`) | 结论 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| R236 `low-20` | Codex 6 文件 | 是 / — | 286.80 / 266.39 | 34.38 / 51.74 | 179 / 250.5 / 356 | 26.59 / **11.10** | 190.06 (`18.47`/`105.45`/`37.83`/`27.55`) | 含偶发 `12.44s` `POST-IDLE` 突发，活跃 `L10-19` 仅 `67.02s` |
| R236 `normal-20` | Codex 6 文件 | 是 / — | 276.78 / 268.32 | 34.04 / 56.55 | 186 / 233 / **333** | 20.00 / 15.48 | **174.16** (`18.09`/`94.81`/`34.06`/`26.58`) | **保留**（`1c9ea5c` + `73557ff`） |
| R236 `r2-low` | Codex 6 文件 | 是 / — | **269.21** / — | — / — | 178 / — / — | 17.52 / 12.32 | **35.31** (`14.91`/`13.70`/`4.89`/`1.66`) | **保留**（较 R208 `45.00s` 降 `-21.5%`） |
| R236 `low-rep` | Codex 6 文件复跑 | 是 / 11.05% | 284.84 / 260.31 | 32.69 / 50.91 | **169** / 239.5 / 334 | 21.02 / 14.35 | 180.36 (`19.45`/`96.38`/`35.16`/`28.78`) | 复跑通过，`playerArtworkRecovery` 19/19 通过 |
| R237 | `PlaylistCard` 去掉 `<PlaylistCoverImage key={track.id}>` 复用 `<img>` | — | — | — | — | — | — | **阻塞未改**（`playlistCoverReveal.browser.test.mjs:192` 显式断言切槽位后旧 `<img>` `!el.isConnected && !el.hasAttribute('src')`，未放宽断言） |
| R238 | `IconButton` 增加 `tooltipDisabled` 并移除停靠栏 `<nav key>` | 是 / 12.70% | 292.04 / 252.33 | 32.05 / 49.79 | 186 / 243.5 / 404 | 20.96 / 15.98 | 182.59 (`20.58`/`97.83`/`34.80`/`28.50`) | **回滚**（峰值升至 `292.04 MB`、`lap0Max=404 ms`、活跃期 `167.29s` 高于 R236 `159.05–164.66s`） |
| R240 `low-20` | `playlist_cover.rs` 消除 `stream_position` 与堆缓冲 | 是 / 11.09% | 276.03 / 256.30 | 36.30 / 54.39 | 177 / **222.5** / 381 | 20.37 / 13.88 | 185.20 (`19.13`/`99.45`/`37.72`/`28.36`) | **保留**（`b5d461e`，`PRE app` `6.48→5.69s`、冷中位 `222.5 ms`、Rust 111+20 全过） |
| R240 `r2-low` | 同上 `round240/bin` | 是 / 16.45% | 272.33 / — | — / — | 232 / — / — | **15.84** / 11.96 | 38.97 (`15.06`/`14.77`/`7.42`/`1.50`) | `cpuApp 6.12→4.63%`、`appLap0Sec 3.36→3.03s`（`-9.8%`） |
| R242 | `playlist-panel.css` 将脉冲迁至 `::before` `opacity`（父级 `opacity: 1`） | 是 / — | **264.08** / 243.10 | 25.66 / 33.39 | 234 / 261 / 395 | 27.15 / 13.90 | 209.72 (`20.47`/`117.61`/`42.31`/`28.70`) | **回滚**（清除了 8s 拖尾与 `Paint#doc -47%`，但 `overflow: hidden; border-radius: 20px` 内合成层翻倍致 `Layerize 1,852→3,719 ms`、`rel0Max=53.2 ms`） |
| R242b | 父级改 `0%,100% { --cover-pulse-noop: 0; }` + `::before` `opacity` | 是 / 12.07% | 280.90 / 253.53 | 26.01 / 34.08 | 193 / 301.5 / 414 | 20.08 / 15.26 | 206.77 (`18.86`/`120.00`/`37.89`/`29.36`) | **回滚**（`Layerize` 仍为 `3,871 ms`，未注册自定义属性动画致 `UpdateLayoutTree` 暴涨至 `6,159 ms`） |
| **R244** | 抑制离屏挂载卡片的 `cover-placeholder-pulse` | 是 / — | 279.69 / 245.86 | **24.63 / 34.06** | 211 / **218.5** / 375 | 20.41 / 15.07 | **179.48** (`20.86`/`95.61`/`34.84`/`27.42`) | **保留**（`2ca4d12`，Trace `UpdateLayoutTree -69.7%` / `-830.8 ms`，静止尾部 `320→12 次/秒`） |

## 回归门禁验证

- **`b5d461e`（R243 全栈门禁）**：`npm run lint`、`npm test`、`npm run build`、6/6 核心浏览器测试及隔离 `.manifest` Rust 测试（`audio::cover` `111 passed / 0 failed / 2 ignored`、`playlist` `143 passed / 0 failed / 4 ignored`）全部通过。
- **`2ca4d12`（R244 前端全量门禁，Rust 未变动）**：`npm run lint`（0 errors / 0 warnings）、`npm test`（全量通过）、`npm run build`（通过）、6/6 核心浏览器测试（临时 Vite 已在 `finally` 清理）全部通过：`playlistWheelReadiness`、`playlistTileContentWindow`、`playlistCoverPlaceholder`、`playlistCoverPreload`、`playlistCoverReveal`（9/9）、`playlistManagementMotion`。

## R245 最终 `320 Hz` 验收套件（对比 `R208-final`）

运行二进制：`.local-handoff/opt-0018-demand/drag-500mb/round244/bin/spmusic_bench.exe`（对应精确提交 `2ca4d12`）。

| 指标 | R208 `low-20` | **R245 `low-20`** | R208 `normal-20` | **R245 `normal-20`** | R208 `low-rep` | **R245 `low-rep`** | R208 `R2-20` | **R245 `R2-20`** |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 有效 / 宿主空闲 | 是 / 11.13% | **是 / 13.32%** | 是 / 11.09% | **是 / 10.90%** | 是 / 11.02% | 是 / — | 是 / 11.64% | 是 / — |
| 进程组峰值 MB | 275.34 | 285.53 | 278.28 | 281.48 | 272.87 | 287.80 | 262.80 | 273.22 |
| L19 / `gpuL19` MB | 246.14 / 38.81 | 252.33 / 47.42 | 249.90 / 41.32 | 252.34 / 44.73 | 253.25 / 39.85 | 253.45 / 49.91 | — | — |
| `moveP95 / P99` ms | 6.3 / 9.4 | **6.3 / 9.4** | 6.3 / 9.5 | **6.3 / 9.4** | 6.3 / 9.4 | 6.3 / — | 6.3 / 12.6 | **6.3 / 12.5** |
| 首屏 / 中位 / 最慢 ms | 238 / 239 / 336 | **197 / 235 / 333** | 180 / 238.5 / 346 | **176 / 237.5** / 380 | 200 / 231 / 397 | 223 / 237.5 / **341** | 165 | 247 |
| `gt500` / 松手最长(超50ms) | 0 / 28.2(0) | **0 / 31.2(0)** | 0 / 34.3(0) | **0 / 34.3(0)** | 0 / 28.1(0) | **0 / 31.2(0)** | 0 / 15.7(0) | **0 / 15.7(0)** |
| **CPU 全程 / 回访 %** | 20.16 / 13.96 | **19.29** / 15.06 | 19.92 / 13.65 | 20.27 / **13.12** | 20.99 / 12.64 | **19.67** / 14.81 | 15.91 / 12.59 | **14.92** / 12.85 |
| **整场总 CPU 秒** | 179.22 | **176.75** | 176.11 | 177.95 | 182.69 | **174.50** | 45.00 | **36.27** |
| **`renderer` 总秒** | 96.86 | **93.19** | 95.81 | **92.77** | 96.39 | **93.48** | 18.38 | **11.50** |
| `app` / `gpu` / `brw` 秒 | 19.50 / 34.59 / 27.58 | 20.14 / 34.88 / 27.84 | 18.53 / 34.69 / 26.38 | 19.30 / 35.78 / 29.56 | 19.00 / 35.88 / 30.97 | 18.81 / 34.80 / 26.75 | 16.41 / — / — | 16.16 / 7.02 / 1.34 |
| `appLap0Sec` | 9.91 | 10.17 | 9.53 | **9.33** | 9.81 | **9.41** | 3.50 | **3.17** |

### 3 场 `R6` 20 圈均值变化（`R208-final` → `R245-final`）

- **`renderer` 总 CPU**：`96.35s → 93.15s`（**`-3.20s` / `-3.3%`**，三场全部稳定下降；`R2-20` **`18.38s → 11.50s`，`-37.4%`**）。
- **整场总 CPU**：`179.34s → 176.40s`（**`-2.94s`**；`R2-20` **`45.00s → 36.27s`，`-19.4%`**）。
- **代理 CPU 峰值**：`low-20` 与 `low-repeat` 双双压破 20%（`19.29% / 19.67%`），`R2-20` 降至 **`14.92%`**。
- **冷缓存最慢落点**：`333–380 ms`（`gt500 = 0`，`rel0Over50 = 0`）。
- **诚实观测（内存波动）**：本批终测峰值 `281.48–287.80 MB`（仍距 `300 MB` 上限留出 `12.2–18.5 MB` 安全余量），较 `R208-final`（`272.87–278.28 MB`）偏高约 `~9 MB`，主因是从 `R218/R236` 起 `gpuL19` 稳定从 `~39–41 MB` 上移至 `44.7–49.9 MB`（`R244` 单场本身 `gpuL19=34.06 MB`、`L19=245.86 MB`，证明非 `2ca4d12` 代码引入）。

### JPEG 4:4:4 审计（`round245-final/low-2-j2check`）

- 核验 `1,651 / 1,651` 份 `-j2.jpg` 缩略图：`100%` 为 `11/11/11`（JPEG 4:4:4），`bad = 0`，`ISO_ROOT_CLEANED = true`（该短跑本身仅用于落盘审计，`PostIdleMs=5000` 因 `coverageActualSec=2.01` 被分析器标为短覆盖，不影响缩略图编码审计）。

## 三代 ChromeTrace 对比（5 圈 70 落点）

| 事件 | `R209` (`a43f091`) | `R241` (`b5d461e`) | **`R244` (`2ca4d12`)** | `R209 → R244` 变化 |
| --- | ---: | ---: | ---: | ---: |
| **`UpdateLayoutTree`** | `8,656 / 2,175.2 ms` | `9,862 / 2,331.0 ms` | **`2,988 / 1,500.2 ms`** | **次数 `-65.5%` / `-675.0 ms`** |
| **`Paint#doc`** | `3,848 / 1,235.1 ms` | `3,919 / 1,258.4 ms` | **`2,421 / 1,098.4 ms`** | **次数 `-37.1%` / `-136.7 ms`** |
| **`Paint`** | `19,902 / 2,360.0 ms` | `20,045 / 2,390.0 ms` | **`18,480 / 2,218.4 ms`** | **次数 `-7.1%` / `-141.6 ms`** |
| `RasterTask` | `19,699 / 5,773.6 ms` | `19,788 / 5,885.9 ms` | `19,271 / 5,734.8 ms` | `-38.8 ms` |
| `Layerize` | `7,993 / 1,761.3 ms` | `8,980 / 1,852.4 ms` | `11,639 / 1,797.9 ms` | 较 R241 `-54.5 ms`（含更长窗口多出的 `rAF` 帧） |
| `Layout` | `727 / 745.6 ms` | `737 / 771.1 ms` | `729 / 748.1 ms` | 持平 |
| `SoftwareImageDecodeCache` | `11,881 / 2,078.7 ms` | `11,827 / 2,052.9 ms` | `12,010 / 2,048.7 ms` | `-30.0 ms` |
| `FunctionCall` | `64,670 / 3,477.3 ms` | `66,137 / 3,636.1 ms` | `68,387 / 3,646.9 ms` | 基本持平 |
| 静止尾部 `ult/s` | `~320/s` | `320/s`（`s29..s33`） | **`12/s`（`s36..s42`）** | **`-96.3%`** |

## 剩余风险与后续可选决策

1. **仍在零视觉差内可继续研究但需改测试契约的方向**：`R237`（槽位复用 `<img>` 而非 `key={track.id}` 销毁重建）需同步确认 `playlistCoverReveal.browser.test.mjs:192` 的 DOM 断连断言是否仍要求物理新节点，当前未改动。
2. **需视觉/画质权衡的剩余大头**（均未合入）：
   - 移除 Hero 3 处高不透明背景上的 `backdrop-filter: blur(10px)`（历史消融 `R180a`：`peakMB -9.52 MB`、`gpu CPU -15.3%`、总 CPU `-10.18s`）；
   - 解耦 `2560×1440` level 2 网格的 `256×256 → 128×128` 重复软解缩放（5 圈 `2,049 ms`）。
