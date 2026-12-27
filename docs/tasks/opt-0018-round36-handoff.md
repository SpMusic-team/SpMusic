---
doc_id: "PLAN-OPT-0018-ROUND36-HANDOFF"
title: "OPT-0018 第 36 轮起的播放列表优化与播放页回归方案"
doc_type: "plan"
status: "superseded"
owner_agent: "lead"
version_scope: "project"
created: "2026-12-18"
updated: "2026-12-27"
source_documents:
  - "用户确定的 300 MB、首访 500 ms、任务管理器 CPU 峰值低于 10% 及播放页修复要求"
  - "docs/test/opt-0018-round35-player-and-cpu-2026-12-18.md"
  - "docs/test/opt-0018-round34-compositing-2026-12-18.md"
  - "docs/test/opt-0018-round33-webview-drag-2026-12-18.md"
  - "docs/architecture/playlist-artwork-loading.md"
---

# OPT-0018 第 36 轮起的播放列表优化与播放页回归方案

> 本阶段已于 2026-12-27 收尾。下文保留当时的计划和执行条件，当前版本与未达目标见[最终验收记录](../test/opt-0018-final-acceptance-2026-12-27.md)。

## 接手第一步

从 D:\SpMusic 的本地 `develop` 工作区继续。交接时 HEAD 为 `e1d3f02`，比 origin/develop 领先 62 个提交。Gemini 的历史已快进到本地 develop，第 33～35 轮代码、工具和文档仍在工作区，**只看 HEAD 会漏掉全部后续优化**。先看 `git status -sb`、`git diff --stat` 以及未跟踪的轮次报告。保留现有改动，不切回 Gemini 分支。未提交、未推送。

先读[第 35 轮实测](../test/opt-0018-round35-player-and-cpu-2026-12-18.md)和[当前加载契约](../architecture/playlist-artwork-loading.md)。旧文档保留实验历史，最终指标以用户本次要求为准。用户已明确有权使用本地歌单「网易-我喜欢」及录音并允许本机测试和播放。继续使用隔离实例，不改用户实际歌单、缓存或偏好。

**建议第一个实验**：用第 35 轮 c 包做两次相同的 280 次错位播放长拖，一次轻探针建立当日基线，另一次仅做内存归因。对齐第 4、12、18 圈同一序号落点，再决定改对象持有、预取还是绘制。先核实本机临时驱动与当前工具的差异，避免把驱动变化误认为产品收益。

## 基线与验收

当前 c 包实测。单位为十进制 MB、ms、全机 CPU 百分比。点击指点击歌单到首屏显示，首圈指前 14 个远距离落点松手到整屏封面可见。每次显示完整后立即拖到下一处。

| 场景 | 拖动 | 组峰值 | 点击 | 首圈中位 / 最慢 | ≤500 ms | CPU 峰值代理 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| playC 普通播放 | 140 | 307.79 | 243 | 471.5 / 577 | 9/14 | 29.18% |
| browseC 普通浏览 | 140 | 294.01 | 245 | 435.5 / 540 | 11/14 | 28.29% |
| lowC 低内存浏览 | 56 | 299.95 | 241 | 465.5 / 542 | 10/14 | 28.44% |
| shiftC2 普通播放错位 | 280 | 333.94 | 231 | 487.5 / 583 | 10/14 | 28.30% |

- **整组内存峰值 ≤300 MB**。播放器与其 WebView2 子进程同一时刻的私有工作集之和，约 50 ms 采样，从首次按下至末次松手后 15 秒观察结束，用原始字节判定。单列点击、拖动前及回落值。任务管理器按用户展开的 SpMusic 进程组核对。禁止用各进程独立峰值相加、只看主进程、清空工作集或延长等待压低读数。
- **首访 ≤500 ms**。点击与松手后整屏均报，逐个检查首圈落点，输出最大值和达标数。目标偏差不超过半行，无缺失卡片和超时。确认无图项可排除，其他图片要加载完成且可见，保留原有占位、脉冲、清晰封面淡入和减少动态效果设置。快拖途中也要尽量有封面，禁止模糊预览、隐藏图片或只报首张。
- **i7-12700KF 的 Windows 任务管理器 CPU 峰值 <10%**。本轮尚未直接核验。现有工具按 20 逻辑线程、每 250 ms 进程 CPU 时间差、约 1 秒滑窗求 totMax，供比较。先核准任务管理器的刷新速度、列名、同组 PID 和时间范围，记录点击、首圈、回访峰值。现场读数与代理值并列，不能把均值、P95 或代理值当作通过。首次采样避免与构建、其他压力测试同时运行。
- **播放和交互不能回退**。c 包普通 / 低内存稳定播放约 5.8 秒，帧回调 P95 均 3.3 ms，最长 8.8 / 6.5 ms。进入播放页前 1.2 秒仍有 96.5 / 134.1 ms 长间隔。起拖前 100 ms、反向迟滞、低内存掉帧分别跟踪。帧回调仅是代理。检查歌词、控件、切歌、封面切换和音频连续性。播放页测试 50 ms 门槛只用于发现严重回归。
- 固定 2560 × 1440、320 Hz、14 列、1807 首，WebView2 159.0.4402.55。环境变化时同机重测 c 包。空缩略图缓存，保留系统缓存和应用预热。每圈 14 个目标百分比为 7、56、14、63、21、70、28、77、35、84、42、91、49、98。错位时每个目标减去从零开始的圈号除以 3 个百分点，20 圈覆盖 1806 个 ID，存在重叠。无效样本保留原因和观察值，重跑。shiftC 采样间隔达到 116 ms，观察到 359.89 MB，正式采用有效的 shiftC2。建议关键场景至少复跑两次，列出各轮峰值。

## 按证据推进

### 1. 查清连续换位置的后程增长

shiftC2 第 4 圈 234.72 MB，第 12 圈 285.50 MB，第 16 圈 302.95 MB，第 18 圈 333.94 MB。峰值时渲染进程 245.37 MB，GPU 41.14 MB，主程序 15.35 MB。只传一次整份 ID 的 cachedCatalog 仍达 344.86 MB。先将首三圈冷启动冲高与后程累加拆成两个问题。

1. 把错位公式和 CPU 采样入口从本机临时目录整理到项目测试工具，作为显式参数，记录到运行标识。先验证普通轨迹不变、280 个目标互异、CPU 样本覆盖和 PID 归属。补普通未播放错位长拖及低内存播放，两者目前缺同版本数据。
2. 在独立诊断运行按落点记录渲染进程图像缓存、Blink 对象、V8、DOM 节点及监听器、GPU 纹理与传输缓存。同时记录当前窗口、保留行、待解码、在途与淘汰数量。参考[第 33 轮的转储方法](../test/opt-0018-round33-webview-drag-2026-12-18.md)。转储会显著增加辅助进程内存，不能参与轻探针验收，分配器数值不能直接加总。
3. 若节点或引用随已访问曲目增加，查 `PlaylistCoverImage.tsx`、`useAudioPlayer.ts` 与封面状态存储中的订阅注销、过期回调、URL 和解码对象释放。若节点已稳而图像内存增长，单独缩短离屏资源保留或削减没有命中的预取。若主要是绘制资源，比较滚动时行复用、重绘面积和同时淡入数量。一次只改一个因素，量化第 4 到 18 圈差值和初始峰值；反向滚动出现空白或错图即撤回该候选。

### 2. 分开处理 CPU 冷峰和热峰

playC 峰值窗口主程序 12.24%、渲染 9.96%、GPU 4.16%、浏览器 2.43%、辅助 0.39%。回访峰值仍有 26.25%。两条路径均需处理。

- 冷峰从 `src-tauri/src/audio/cover_pixels.rs`、`cover_pixels/playlist_resize.rs`、`useAudioPlayer.ts` 入手。区分可见、预取、整库预热、已取消任务，记录探测、读图、解码、缩放、编码和写盘的耗时及并发。先试快拖期间让后台预热让路，验证恢复及当前歌曲优先级。核查同源同尺寸是否重复解码，再试减少重复工作。保留源尺寸校验、方向、内存预约、失败回退及缓存兼容性。
- 热峰用同位置回访和无拖动播放作对照，分别统计每次滚动的 React 提交、挂载卡片数、布局、绘制与栅格耗时。查 `PlaylistPanel.tsx`、`usePlaylistTileRenderWindow.ts`、`PlaylistCard.tsx`。先去掉未改变可见行范围的更新，合并重复发布。最后位置和反向首次更新不得被延后。一次只改一处，在同等拖动节奏下比较 CPU 峰值和起拖 P95。
- 目前 Windows 请求双线程软件栅格化、零拷贝并保留 GPU 合成。第 34 轮全窗口软件合成将稳定播放 P95 拉到 305.5 ms；单栅格线程把拖动 P95 拉到 31.2 ms。不要恢复这些设置。当前设置也有 CPU 代价，待资源增长受控后，再与默认 GPU 栅格化做同版本对照。

### 3. 让最慢一屏也在 500 ms 内

按同一轨迹找反复超时的第 56%、63%、77%、84% 等位置，记录最后一张有效图从松手、窗口发布、开始读取、路径返回、解码、DOM 挂载到淡入完成的时间。先对齐慢图的格式、尺寸、是否复用和等待原因。若队列阻塞，优先释放过时请求占用；若图片已就绪，检查分批发布、布局和淡入。当前密集网格停拖回退 36 ms、非顶部密集可选预取等待 500 ms、正式淡入为主题快速动画的 37.5%。约 40 ms 的轮询会量化结果，诊断可加精确时间戳，正式比较沿用原条件。

### 4. 守住播放页并单独修复切换长帧

先对比播放稳定阶段和点击后 1.2 秒，采样首个长帧的脚本、布局、画布绘制与合成等待。检查 `PlayerSurface.tsx` 的背景重新挂载、`ArtworkCanvas.tsx` 同步绘制和共享布局投影。未定位前不预设成因。任何延迟绘制都要验证第一帧无空白、切歌不串图、歌词和控件可交互。软件合成回归见[第 34 轮](../test/opt-0018-round34-compositing-2026-12-18.md)及第 35 轮播放页对照。

## 本机复现入口

以下 PowerShell 在仓库根目录执行。先用旧包跑基线，改动后另建目录。同一时刻只跑一组，测试时避免操作滚动条。历史工具名中的 500mb 不代表当前验收值。

```powershell
Set-Location D:\SpMusic
$root = '.local-handoff/opt-0018-demand/drag-500mb'
$exe = "$root/round35/c/spmusic_bench.exe"
$batch = "$root/round36/$(Get-Date -Format yyyyMMdd-HHmmss)"
$env:SPMUSIC_FIRST_SCREEN = '1'
$cpu = "$root/round29/run-cpu-bench.ps1"
$shift = '.local-handoff/ab35shiftC2/run-cpu-bench.ps1'
$report = "$root/round32/summarize-cpu.mjs"
Get-FileHash -LiteralPath $exe -Algorithm SHA256
New-Item -ItemType Directory -Path $batch -Force | Out-Null
$base = @{ Exe=$exe; CacheSeed='cold'; PreDragMs=3000; PostIdleMs=15000 }
# 按需逐行执行。每次重跑要给 OutDir 一个新的名字。
& $shift @base -Mode normal -Trajectory R6 -Laps 20 -OutDir "$batch/shift"
node $report "$batch/shift"
& $cpu @base -Mode normal -Trajectory R6 -Laps 10 -OutDir "$batch/play"
& $cpu @base -Mode normal -Trajectory R6-browse -Laps 10 -OutDir "$batch/browse"
& $cpu @base -Mode low -Trajectory R6-browse -Laps 4 -OutDir "$batch/low"
node $report "$batch/play" "$batch/browse" "$batch/low"
foreach ($mode in 'normal','low') {
  & ./tools/drag-memory-500mb/run-single.ps1 @base -PlayerFramesOnly -Mode $mode -Trajectory R6 -Laps 1 -OutDir "$batch/player-$mode"
}
```

- c 包 SHA-256 为 `bcfa534591242fad329d05e78834bc9e919719954a45194ee1d8fa84460adb58`。查看 `launch.json`、`drive.json`、`summary.json`、`memory.csv`、`cpu.csv` 和单独的 `player-frames.json`。先看 valid.overall 和 invalidReasons，再看 r6、memoryMB.peakGroupBytes、allCpu.totMax。首圈中位数采用 r6.firstLapMedianMs；旧汇总器的 l0Med 取上中位数。
- `.local-handoff/` 被 Git 忽略。本机 CPU 包装器依赖同目录的 `sample-cpu.ps1`，普通轨迹调用当前仓库工具，错位包装器调用第 35 轮复制版驱动。工具修订后需要同步或正式纳入仓库。文件缺失时可用 `tools/drag-memory-500mb/run-single.ps1` 复跑标准轨迹及播放页；没有 CPU 采样和错位驱动时应明确缺项。
- 构建候选前执行 `npm run build`，成功后执行 `node tools/drag-memory-500mb/build-isolated-bench.mjs --freeze-dir "$batch/candidate"`。工具会复用已有 dist，前端改动后尤其要注意。切换到新包时重新设置 `$exe` 和 `$base.Exe`，输出使用新目录。记录哈希和工作区差异。
- 按改动执行 `npm run lint`、`npm test`、`npm run build`、`npm run test:rust -- cover_pixels`、`npm run test:rust -- webview_memory_mode`、`node --test tools/drag-memory-500mb/analyze-run.test.mjs` 及 `npm run docs:check`。浏览器测试用 Vite 5173 和本机 Playwright，密集滚轮设置 `$env:SPMUSIC_WHEEL_DENSE='1'`，通过 `npm run test:browser -- src/features/player/components/playlistWheelReadiness.browser.test.mjs` 及同目录 playlistTileContentWindow、playlistCoverReveal、playlistCoverPlaceholder、playlistCoverLoadingLatency、playlistCoverPreload 用例。
- 新报告放在 `docs/test/`，写清基线、唯一改动、复现入口、有效和失败样本、峰值时各进程组成、冷落点逐站结果、播放页回归及取舍。实验产物放在项目内忽略目录。每轮收尾先说明哪些目标仍未达成，再给下一项可验证实验。
