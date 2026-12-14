---
doc_id: "TEST-OPT-0018-ROUND20-2026-12-15"
title: "OPT-0018 Round 20 深度诊断（MSAA/cc 图像与帧Trace）及四组负实验（r20a/b/c/d）实证回滚报告"
doc_type: "test"
status: "done"
owner_agent: "lead"
version_scope: "project"
created: "2026-12-15"
updated: "2026-12-15"
source_documents:
  - "docs/test/opt-0018-round19-pipeline-latency-and-publish-batching-2026-12-14.md"
  - "docs/architecture/playlist-artwork-loading.md"
  - "src-tauri/src/webview_memory.rs"
  - "src-tauri/src/webview_memory_mode.rs"
  - "src-tauri/src/audio/cover_pixels.rs"
  - "src/features/player/hooks/useLibraryArtwork.ts"
---

# OPT-0018 Round 20 深度诊断（MSAA/cc 图像与帧Trace）及四组负实验（r20a/b/c/d）实证回滚报告

## 验收口径

沿用 [Round 19](opt-0018-round19-pipeline-latency-and-publish-batching-2026-12-14.md) 隔离 Release 真机口令：`2560 × 1440`、`14` 列、`1807` 首 M3U8 快照，`-CacheSeed cold -Probe light -PreDragMs 3000 -PostIdleMs 15000 -Warmup 2`（低内存 `Laps=2`，普通模式 `Laps=6`；诊断采样为 `Laps=2, PostIdleMs=5000`），`$env:SPMUSIC_FIRST_SCREEN = '1'`。临时产物位于 `.local-handoff/opt-0018-demand/drag-500mb/round20/`（未纳入仓库提交）。本轮未达预期净收益的改动已全部回滚至干净基线（`2e8c16e`）。

## 一、深度剖析诊断结论（基于冻结 `r19c-bin`）

### 1. `MemoryInfra` 全过程分配器拆解（`R6` vs `R6-browse`）

- **`diag-r19c-R6-mem`**（`valid=true`，`peak=312.29 MB` [`ren 150.04 / gpu 81.23 / br 34.19 / app 23.36 / ut 21.24 / cr 2.22`]）：
  - **`preDrag`**：GPU 进程 `gpu = 210.63 MiB`（`gpu/dawn = 194.63 MiB`，**`skia/gpu_resources = 97.68 MiB`**，含 `resource_2287/2288` 各 `24 MiB` `3072×512` 4× MSAA 纹理）；渲染器 `cc/tile_memory = 89.31 MiB`、`cc/image_memory = 6.84 MiB`、`blink_gc = 11.80 MiB`、`gpu = 11.25 MiB`。
  - **`L1` 峰值**：渲染器 **`cc/image_memory = 97.87 MiB`**、`cc/tile_memory = 49.94 MiB`、**`blink_gc = 37.04 MiB`**、**`gpu = 23.25 MiB`**（含 `gpu/transfer_buffer_memory = 16.12 MiB`）、`v8 = 23.05 MiB`；GPU 进程 `gpu = 206.27 MiB`（`gpu/dawn = 190.24 MiB`，**`skia/gpu_resources = 129.01 MiB`**，其中 **`90 MiB`** 为 100% `purgeable_size` 的 `3072×{512,256,128,64}` 4× MSAA `DiscardableMSAAAttachment` + `DepthStencilAttachment`）。
- **`diag-r19c-R6-browse-mem`**（`valid=true`，`peak=294.38 MB` [`ren 131.78 / gpu 84.97`]）：
  - **`preDrag`**：GPU 进程 `gpu = 116.24 MiB`（`gpu/dawn = 101.45 MiB`，**`skia/gpu_resources = 8.56 MiB`**）。
  - **`L1` 峰值**：渲染器 `cc/image_memory = 97.81 MiB`、`cc/tile_memory = 50.61 MiB`、`blink_gc = 23.27 MiB`、`v8 = 23.07 MiB`；GPU 进程 `gpu = 69.98 MiB`（`gpu/dawn = 53.34 MiB`，**`skia/gpu_resources = 2.11 MiB`**）。

### 2. `ChromeTrace` 关键帧与首屏路径拆解（`diag-r19c-R6-trace`）

- **主线程无 JS 长阻塞**：全程 `CrRendererMain` 最长单次 `X` 事件仅 **`34.75 ms`**（`BeginMainFrame`），`scroll` 事件派发最长 `28.92 ms`，`V8 MajorGC` `9.23 ms`；`release0_500ms` 最长 `78.1 ms`（在 `320 Hz` 显示采样下源于合成/GPU 上传节奏而非主线程 JS 阻塞）。
- **首屏链路（`220 ms`）**：点击进入歌单后 `1..18 ms` 内即完成首批 `24` 路 `audio_load_track_thumbnail_path` IPC，`73–83 ms` 加载 3 份 CSS，剩余 60 张卡片直到详情视图测量挂载完毕才经受限 `12` 路视口窗口与 `batchSize = 40` 分批提交陆续呈现（`95 ms: 1 -> 137 ms: 1 -> 179 ms: 41 -> 220 ms: 84`）。

## 二、四组单变量消融实测数据与回滚结论

| 实验分支（均已回滚） | 变量说明 | `valid` | 首屏 `ms` | 总峰值 `MB` | `ren / gpu` `MB` | `L0` 中位/最慢 `ms` | 暖中位 `ms` | 拖动 `>50ms`% (`P95`) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `r20a-R6` | 启动即设 `MemoryTarget::Low` | true | 209 | **317.10** | 166.66 / 86.47 | 712 / 790 | 113 (`L5=112`) | 0% (`21.9`) |
| `r20a-R6-v2` | 启动即设 `MemoryTarget::Low` | true | 209 | **319.51** | 167.94 / 81.50 | 666 / 804 | 116 (`L5=116`) | 0% (`25.0`) |
| `r20a-R6-browse` | 启动即设 `MemoryTarget::Low` | true | 203 | **307.04** | 154.04 / 82.61 | 718 / 775 | 113 (`L5=115`) | 0.08% (`21.9`) |
| `r20a-LowR6-browse` | 启动即设 `MemoryTarget::Low` | **false** (`bad=1`) | 208 | **306.34** | 152.14 / 89.90 | 675 / 768 | 115 (`L1=115`) | 0% (`25.0`) |
| `r20b-R6` | `--force-gpu-mem-available-mb=64` | **false** (`bad=1`) | 229 | 296.44 | 142.04 / 81.00 | 694 / 797 | 119 (`L5=118`) | 0% (`25.1`) |
| `r20b-R6-v2` | `--force-gpu-mem-available-mb=64` | true | 212 | 302.21 | 153.95 / 78.87 | 672 / 816 | 118 (`L5=116`) | 0% (`25.0`) |
| `r20b-R6-browse` | `--force-gpu-mem-available-mb=64` | true | 225 | 283.77 | 136.77 / 79.52 | 694 / 797 | 114 (`L5=151`) | 0.08% (`24.9`) |
| `r20b-LowR6-browse` | `--force-gpu-mem-available-mb=64` | true | 221 | 286.57 | 116.94 / 78.79 | 797 / 855 | 172 (`L1=172`) | **0.69%** (`37.6`) |
| `r20c-R6` | 批量查磁盘缓存（单线程，128 上限） | true | 230 | 297.15 | 142.45 / 76.58 | 719 / 870 | 174 (`L5=176`) | 0.44% (`37.4`) |
| `r20c-R6-v2` | 批量查磁盘缓存（单线程，128 上限） | true | **178** | 303.65 | 157.69 / 78.31 | 683 / 780 | 113 (`L5=115`) | 0% (`21.9`) |
| `r20c-R6-browse` | 批量查磁盘缓存（单线程，128 上限） | true | 268 | 280.27 | 117.90 / 72.03 | 799 / 904 | 171 (`L5=173`) | 0.69% (`37.5`) |
| `r20c-LowR6-browse` | 批量查磁盘缓存（单线程，128 上限） | true | 215 (`174ms:81`) | 291.73 | 133.36 / 89.70 | 704 / 797 | 120 (`L1=120`) | 0.24% (`25.1`) |
| `r20d-R6` | 批量查磁盘缓存（4 线程并行分块） | true | 238 | **307.59** | 150.54 / 80.33 | 683 / 849 | 119 (`L5=159`) | 0% (`28.1`) |
| `r20d-R6-v2` | 批量查磁盘缓存（4 线程并行分块） | **false** (`bad=1`) | 252 | 302.56 | 148.68 / 80.51 | 727 / 886 | 176 (`L5=179`) | 0.11% (`37.5`) |
| `r20d-R6-browse` | 批量查磁盘缓存（4 线程并行分块） | true | 252 | 283.64 | 115.20 / 77.12 | 802 / 860 | 171 (`L5=173`) | 0.35% (`37.5`) |
| `r20d-LowR6-browse` | 批量查磁盘缓存（4 线程并行分块） | **false** (`bad=5`) | **181** | 293.03 | 133.85 / 86.97 | 580 / 803 | 118 (`L1=118`) | 0% (`25.0`) |

### 回滚原因汇总
1. **`r20a`**：启动即设 `MemoryTarget::Low` 未前移 `t ≈ 27.3–27.7s` 系统裁剪点，反而使 `preDrag` 升高 `25–45 MB`、峰值恶化至 `317–319 MB`；反向证明 `Normal -> Low` 跃迁本身才会激发 WebView2 裁剪逻辑。
2. **`r20b`**：WebView2 Skia Graphite 后端未响应 `--force-gpu-mem-available-mb=64`，峰值维持 `302.21 MB`，低内存拖动掉帧反升至 `0.69%`。
3. **`r20c`/`r20d`**：有界只读批量查缓存成功将首屏单条路径 IPC 从 `~92` 次降为 `24–38` 次，并行 4 线程将批量查询耗时从 `48–86 ms` 压至 `31–35 ms`，个别轮次将首屏拉低至 `178–181 ms`；但仍受 `73–83 ms` CSS 加载与 `batchSize = 40` 批提交门限制约未能全量稳定，且 `r20d` 出现落点失效（`bad=1/5`）与 `307.59 MB` 峰值，故一并回滚。

## 三、后续推进切入点（Round 21+）

依据本轮 `MemoryInfra` 确证的 `97.87 MiB` `cc/image_memory` 与 `90 MiB` 100% `purgeable_size` `skia/gpu_resources`，Round 21 起直接验证通过受控 CDP `Memory.simulatePressureNotification` 与缩减 `R6` 播放态不必要 `4× MSAA` 渲染源回收上述可释放缓存，并进一步治理 `L0` 冷解码长尾。
