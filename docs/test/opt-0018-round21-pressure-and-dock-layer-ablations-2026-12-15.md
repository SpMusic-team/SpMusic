---
doc_id: "TEST-OPT-0018-ROUND21-2026-12-15"
title: "OPT-0018 Round 21 CDP 内存压力模拟与进度条合成层消融（含 MemoryInfra 与真实工作集背离验证）"
doc_type: "test"
status: "done"
owner_agent: "lead"
version_scope: "project"
created: "2026-12-15"
updated: "2026-12-15"
source_documents:
  - "docs/test/opt-0018-round20-diagnostics-and-negative-ablations-2026-12-15.md"
  - "docs/architecture/playlist-artwork-loading.md"
  - "src-tauri/src/webview_memory.rs"
  - "src/features/player/hooks/usePlaylistMemoryTarget.ts"
  - "src/features/player/styles/player/control-dock.css"
  - "src/features/player/components/ControlDock.tsx"
---

# OPT-0018 Round 21 CDP 内存压力模拟与进度条合成层消融（含 MemoryInfra 与真实工作集背离验证）

## 验收口径

沿用 [Round 20](opt-0018-round20-diagnostics-and-negative-ablations-2026-12-15.md) 隔离 Release 真机口令：`2560 × 1440`、`14` 列、`1807` 首 M3U8 快照，`-CacheSeed cold -Probe light -PreDragMs 3000 -PostIdleMs 15000 -Warmup 2`（低内存 `Laps=2`，普通模式 `Laps=6`；`-MemoryInfra` 诊断为 `Laps=2, PostIdleMs=5000`），`$env:SPMUSIC_FIRST_SCREEN = '1'`。临时产物位于 `.local-handoff/opt-0018-demand/drag-500mb/round21/`（未纳入仓库提交）。本轮 4 组试验全部按实证结果回滚，工作区恢复干净。

## 一、CDP 内存压力消融（`r21a`、`r21b`、`r21b2`）

1. **`r21a`（在既有 `collect_idle` 中追加 `Memory.simulatePressureNotification("moderate")` 并把加载重试改 `40 ms`）**：
   - `r21a-R6-mem`（`-MemoryInfra`）仍保持 `cc/image_memory = 97.81 MiB`、`skia/gpu_resources = 122.84 MiB`（`peak=316.36 MB`），证实 `useIdlePlaylistCollection`（`420 ms` 防抖 + `6500 ms` 冷却且任意 `pointerdown` 即取消）在连续 `L0`/`L1` 拖拽中从未真正触发。
   - 4 组全跑出现 `r21a-R6`（`valid=false, bad=1, 295.01 MB`）、`r21a-R6-v2`（`303.51 MB`）、`r21a-R6-browse`（`valid=false, bad=2, 292.45 MB`）、`r21a-LowR6-browse`（`291.89 MB`）。
2. **`r21b` (`"moderate"`) 与 `r21b2` (`"critical"`)（独立 6s 节流 `trim_playlist_memory_caches` + 扫屏 ≥18 屏停稳 `80 ms` 触发）**：
   - 50 秒 `MemoryInfra` 快速探针证实即便立即触发 `"moderate"`（`r21b-R6-mem`: `valid=false (bad=1)`, `326.84 MB`, `cc/image_memory = 98.46 MiB`, `skia/gpu_resources = 198.76 MiB`）或 `"critical"`（`r21b2-R6-mem`: `valid=true`, `311.76 MB`, `cc/image_memory = 97.88 MiB`, `skia/gpu_resources = 128.60 MiB`, 含 `app = 50.46 MB` 瞬间波动），均**无法驱逐** Edge WebView2 内已存在的 `cc::GpuImageDecodeCache` 与 Skia Graphite 纹理缓存，彻底回滚。

## 二、进度条合成层消融（`r21c`：`slider-range` `translate3d` + `will-change: transform` & `2000 ms` 隐藏时间语义更新）

1. **`MemoryInfra` 显著改善但真实 Windows `PrivateWorkingSet` 反向升高**：
   - 在 `r21c-R6-mem` 中，将 `control-dock.css` 里 `2462 px` 宽的 `[data-slot="slider-range"]` 提升为独立合成层后，成功消除了 `R6` 独有的 `preDrag` 阶段 `90 MiB` 4× MSAA `skia/gpu_resources`（从 `97.68 MiB` 降为 **`10.92 MiB`**，降幅 `-86.76 MiB`），渲染器 `gpu` 从 `23.25 MiB` 降至 **`3.19 MiB`**（`gpu/transfer_buffer_memory` `16.12 -> 0.12 MiB`），且 `L1` 峰值 `skia/gpu_resources` 降低 **`-21.53 MiB`**（`129.01 -> 107.48 MiB`、`gpu/dawn = 158.82 MiB`）。
   - 然而 4 组完整冷缓存基准显示，常驻 `2462 px` 宽的独立 `SharedImage` 合成层反而增加了真实 GPU 进程 `PrivateWorkingSet`（`87.75–88.29 MB` vs `r19c` `78–83 MB`），导致全组峰值全面抬升 `6–12 MB`，故按实证纪律回滚 `control-dock.css` 与 `ControlDock.tsx`。

## 三、全矩阵实测汇总

| 实验分支（均已回滚） | `valid` | 首屏 `ms` | 总峰值 `MB` | `ren / gpu` `MB` | `preDrag` `MB` | `L0` 中位/最慢 `ms` | 暖中位 `ms` (`末圈`) | 拖动 `>50ms`% (`P95`) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `r21a-R6` | **false** (`bad=1`) | 219 | 295.01 | 143.94 / 80.52 | 204.16 | 683 / 829 | 115 (`L5=113`) | 0.08% (`24.9`) |
| `r21a-R6-v2` | true | 324 | 303.51 | 147.39 / 80.89 | 207.47 | 691 / 806 | 115 (`L5=116`) | 0% (`21.9`) |
| `r21a-R6-browse` | **false** (`bad=2`) | 217 | 292.45 | 135.09 / 86.21 | 189.22 | 674 / 757 | 115 (`L5=119`) | 0% (`21.9`) |
| `r21a-LowR6-browse` | true | 212 | 291.89 | 130.45 / 89.36 | 182.10 | 687 / 774 | 117 (`L1=117`) | 0.23% (`24.9`) |
| `r21c-R6` | true | 207 | **308.47** | 148.25 / 87.75 | 208.73 | 683 / 806 | 114 (`L5=111`) | 0.08% (`25.0`) |
| `r21c-R6-v2` | true | 213 | **314.50** | 155.34 / **88.29** | 211.89 | 665 / 773 | 113 (`L5=112`) | 0% (`25.0`) |
| `r21c-R6-browse` | true | 214 | 290.90 | 135.84 / 80.93 | 192.97 | 682 / 767 | 114 (`L5=128`) | 0% (`21.9`) |
| `r21c-LowR6-browse` | true | 211 | 293.92 | 133.59 / 86.75 | 190.72 | 679 / 782 | 118 (`L1=118`) | 0.24% (`25.0`) |
