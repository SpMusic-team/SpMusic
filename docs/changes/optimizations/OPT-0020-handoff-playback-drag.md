---
doc_id: "TEST-OPT-0020-HANDOFF-PLAYBACK-DRAG"
title: "播放拖动优化交接文档"
doc_type: "change"
status: "active"
owner_agent: "lead"
version_scope: "project"
created: "2026-11-21"
updated: "2026-11-27"
source_documents:
  - "user request: 拉取并语义合并远程文档规范与本地研究和性能记录"
---
# 播放拖动优化交接文档

> 生成时间：2026-11-21
> 分支：`feat/playback-drag-stutter`
> 基线：`develop` @ `f2e7e90`

---

## 一、分支结构

```
develop (f2e7e90)
  ├─ fix/opt-0018-playlist-drag-memory   34 个提交   ← 播放列表页内存优化
  └─ fix/opt-0017-decode-permits-regression  158 个提交 ← 播放页(OPT-0019)内存优化

feat/playback-drag-stutter   ← 两者合并，当前工作分支
  ├─ ab43775  opt-0018（全部视图虚拟化 + 面板按实测列数）
  └─ 1143c81  merge opt-0017（零冲突）
```

**注意**：两个分支的 `additionalBrowserArgs` 互相覆盖，我已合并为一行：
```
--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --enable-low-end-device-mode --js-flags=--max-old-space-size=384
```

---

## 二、opt-0018：播放列表页内存优化

### 优化前后指标

**核心修复**（`PlaylistPanel.tsx` 一行）：
```diff
- const tileWindowEnabled = layout.level === 2 && displayedTracks.length > 100
+ const tileWindowEnabled = displayedTracks.length > 100
```

| 视图 | 挂载卡片 | renderer 均值 |
| --- | ---: | ---: |
| **level 0 两列（宽屏默认）** | 500 → **96** | 107.6 → **48.0 MB** |
| level 3 单列（窄屏默认）| 全部 → **25** | — → 41.5 MB |
| level 5 单列小封面 | 500 → **46** | 122.0 → **51.3 MB** |
| level 6 详细文本 | 200 → **63** | 91.4 → **43.0 MB** |

其余六视图（1/2/4/7/8/9）同样启用虚拟化，实测挂载量降 50–95%。

**第二处修复**（`useAllSongsRenderWindow.ts`）——六个面板（专辑库/搜索/书签/文件夹层级/播放列表库）在封面视图下不再全量渲染。根因是**列数**不是行高：tile 布局 `auto-fill` 在 1600px 下实际渲染 **12 列**，而代码用描述符声明的 **4 列**算行数，偏差 2.9 倍。

| 项 | 声明列数(4) | 实测列数(12) | 浏览器实际 |
| --- | ---: | ---: | ---: |
| 卡片 #60 位置 | 2550 px ❌ | **850 px** ✅ | 850 px |
| spacer 高度 | 8500 px ❌ | **2890 px** ✅ | 2870 px |

### 已验证项
- 默认路径（真实首启，250 首）：level 0、挂载 96、renderer 48.0 MB、就绪 35/35 于 50ms
- 首访/回访落点 60/60；回访无累积（差异全 0）；静置主动收缩 96→54
- 滚动就绪率六站点 50ms 即 100%
- 调参扫描（已定最优）：overscan 0/1/2→**1**；解码档位 256/128→**256**；解码并发 4/5/6/8/16→**6**；常驻上限 40/60/80→**80**

### 未完成 / 已知限制
- 六面板 tile 视图缺真实界面端到端滚动测试：`allSongs.browser.test.mjs` 被 `dialog-overlay` 拦截点击，**回退到改动前代码同样失败**，该测试不可用于对照
- 选择/拖拽排序模式仍全量渲染。**这是功能必需**：`usePlaylistSongReorder.ts:142` 需要遍历全部卡片的 `getBoundingClientRect()` 驱动 FLIP 动画，卡片不渲染就没有坐标

---

## 三、opt-0017：播放页（OPT-0019）内存优化

### 优化前后指标（官方结论文档 `docs/changes/optimizations/OPT-0019-conclusion.md`）

| 指标 | 起点 | 现状 | 变化 |
| --- | ---: | ---: | --- |
| 稳态内存 WorkingSet | ~1056 MB | **~690 MB** | **−35%** |
| 稳态内存**专用内存** | — | **~440 MB** | — |
| over50 掉帧 | 17 次 | **0–1 次** | **−94%** |
| 背景层 canvas | 4.73 MB | **0.47 MB** | **−90%** |
| canvas 合计 | 13.33 MB | **9.07 MB** | −32% |
| 视觉变化 | — | **零** | ✅ |

**关键口径提醒**：该文档明确指出此前全程只报 `WorkingSet64`，与用户观察不一致；**后续请以 `PrivateMemorySize64`（任务管理器"内存"列）为准**。

### 该分支已知缺陷（我已修复，未提交）
分支自身编译不过。提交 `888510b`（标题是"修正文档结论"）夹带了 `cover_pixels.rs` 149 行改动，误引入只存在于 opt-0018 的两个符号。

| 层 | 问题 | 我的修复 |
| --- | --- | --- |
| 编译 | `zune_jpeg::JpegDecoder`、`probe_thumbnail_cover_bytes` 不存在 | 补回 opt-0018 的只读实现 |
| 语义 | 改回 develop 写法会**多写一份原始封面**到 `audio/covers` | 保留只读路径不发布 |

未提交改动（3 文件 +85/−16）：
```
src-tauri/src/audio/cover_cache.rs    +35   新增 take_playlist_cover_bytes 等 3 个函数
src-tauri/src/audio/cover_pixels.rs   −20/  换回只读探测
src-tauri/src/audio/playlist_cover.rs +46   新增 probe_thumbnail_cover_bytes / read_cover_tag
```
`cargo test --lib`：**439 通过 / 0 失败**。

---

## 四、当前优化方向（卡顿问题）

### 用户报告
> 播放界面在随机模式下拖动歌曲封面切换歌曲会有明显的卡顿
> 好像是 develop 就存在此问题，而早先版本没这个问题

### 已确认的事实

**1. 与 opt-0018 无关**：`PlayerSurface.tsx` 我一行没改；实测虚拟化让切歌重渲染更快。

| 配置 | 卡片数 | 5 次切歌重渲染 |
| --- | ---: | ---: |
| 全部渲染 | 500 | 10.8 ms |
| 虚拟化 | 96 | **0.8 ms** |

**2. BUG-0021 的结论已被作者自己推翻**（`docs/changes/bugs/BUG-0021.md` 后半部分）。同机同库 120 次拖动对照：

| 指标 | 16 槽 | 4 槽 |
| --- | ---: | ---: |
| 帧 p95 最差 | 59.4 ms | **46.9 ms（更好）** |
| 超 33ms 帧 | 164 | **148（更好）** |
| 超 50ms 帧 | 17 | **8（更好）** |
| renderer 峰值 | 645 MiB | **615 MiB（更少）** |

**「4 槽与 16 槽在掉帧上没有显著差异，4 槽甚至还略好」** → 调槽数**不是**解药。

文档给出的真方向：手势到提交链路的主线程工作量，候选是 **React 重渲染 / canvas 像素写入 / 转场合成**。

**3. 我的实测（真实屏幕，非虚拟桌面）**：

每次切歌 Long Task 50–71 ms（12 次共 669 ms）。成本分解：

| 候选 | 实测 | 占比 |
| --- | ---: | ---: |
| canvas `putImageData` | **0.03 ms** | **0.05%** |
| DOM 变更 | 415–556 次/切歌 | 主要 |

**canvas 写入不是瓶颈** —— 推翻了 BUG-0021 的头号候选。

每次切歌的 DOM 变更来源（5 次重复采样，模式稳定）：

| 目标 | 次数 | 来源 |
| --- | ---: | --- |
| `ambient` 环境封面层 | 108–164 | `PlayerSurface.tsx:355` AmbientArtwork |
| `svg` | 84 | 图标重建 |
| `progress` 进度条 | 72–85 | `ControlDock.tsx:433` 的 Slider |
| `search` 搜索页 | **60** | 隐藏的搜索页 input 仍在重建 |
| `card` 列表卡片 | **4** | 虚拟化生效 ✅ |

消融实验（隐藏后测 Long Task）**结论不稳定**：首轮显示组合隐藏降 45%，交叉验证后单项隐藏无收益、组合降 30%，但 baseline 样本离散度达 2.3 倍（46–104 ms）。**Long Task API 有 50ms 截断，不足以支撑优化决策。**

---

## 五、工具链

### A. opt-0018 工具（播放列表拖动，**已验证可用**）

位置：`D:/SpMusic-opt0018-r2-diag/tools/`

| 文件 | 用途 |
| --- | --- |
| `loading-test-private-desktop.ps1` | **核心**：`CreateDesktop` + `CreateProcess(lpDesktop)` 把整条链放到私有桌面 |
| `loading-test-branch-arm.ps1` | 私有桌面入口，设 group/port/exe |
| `loading-test-browsermode.ps1` | 实际跑测量，生成 `browser-mode-native.generated.mjs` |
| `drag-rounds-native.mjs` | **主测量器**：六站点拖动 + 80ms 内存采样 |
| `view-read.cjs` | 读取结果摘要 |

运行方式（在 `D:/SpMusic-opt0018-r2-diag` 目录下）：
```powershell
$env:SPMUSIC_BENCH_EXE='D:/SpMusic/src-tauri/target/release/app.exe'
& powershell -NoProfile -ExecutionPolicy Bypass `
    -File tools/loading-test-branch-arm.ps1 -Group G1 -Port 26500 -BrowserMode lowend
```

环境变量旋钮：`SPMUSIC_BENCH_LAYOUT_LEVEL`、`SPMUSIC_BENCH_KEEP_LAYOUT=1`（保持产品默认布局）、`SPMUSIC_BENCH_PLAYLIST`、`SPMUSIC_BENCH_RESIDENT_CAP`

输入夹具：`D:/SpMusic-opt0018-r2-diag/inputs/list-{120,200,250,500,600,1000}.m3u8`

### B. opt-0017 工具（播放页拖动）

位置：`D:/SpMusic/tools/opt-0017-drag-memory/`

| 文件 | 用途 |
| --- | --- |
| `spm-run.ps1` | 完整编排（护栏→启动→采样→驱动→收尾→复算），**ValidateSet 只有 smoke/window/regression** |
| `spm-measure.ps1` | 同上但**支持 burst 协议**（BUG-0021 用的就是这个）。参数用 `-RunRoot` 不是 `-Root` |
| `spm-load-library.mjs` | **装载曲库（已验证可用）**：`node spm-load-library.mjs <cdp> <libraryRoot>` |
| `spm-drive.mjs` | 拖动驱动，支持 burst 协议 |
| `spm-analyze.mjs` | 结果分析 |
| `spm-launch.ps1` / `spm-sample.ps1` | 启动 / 采样 |

burst 用法：
```powershell
& ./tools/opt-0017-drag-memory/spm-measure.ps1 -Exe <exe> -Arm A -RunRoot <dir> -Protocol burst -Library 'E:/Music'
```

### C. 我新做的双维度工具（**未跑通，需继续调试**）

位置：`D:/SpMusic-opt0018-r2-diag/tools/`

| 文件 | 用途 | 状态 |
| --- | --- | --- |
| `dual-run.mjs` | node 侧：`spawn` 启应用 → 装载曲库 → 帧采样 + 进程树内存采样 | ⚠️ 卡片未挂载 |
| `loading-test-dual.ps1` | PowerShell 包装，保持桌面继承 | ✅ 参数已改为可选 |

**已知踩坑记录**（省得重走）：
1. **桌面继承**：必须 `spawn`，**不能 `Start-Process`**（会丢 `lpDesktop`，窗口跑到真实屏幕）
2. **CDP 端口**：需 `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=N`，范围必须 **10000–30000**
3. `library_reload` **命令不存在**，必须 `page.reload()`（前端只在启动时读 `library_get_folders`）
4. 装载后要点「播放列表」→「所有歌曲」，否则 `cards=0`
5. `audio_import_playlist` **内部是 `rfd::FileDialog`**，会弹原生文件框，不可用
6. `child.kill()` 杀不掉 WebView2 子进程，要 `taskkill /PID <pid> /T /F`
7. 内存采样不要每个 tick 起一个 powershell（会饿死采样器），改单次全表 CIM 查询

---

## 六、建议的下一步

1. **先跑通双维度工具**（`dual-run.mjs` 的卡片挂载问题，按上面踩坑记录 3/4 修）
2. **重新定位瓶颈**。已知：
   - canvas 写入 < 0.1%，排除
   - Long Task 噪声太大，改用**页内同步耗时**度量（`click()` + 强制 layout 前后时间差）
   - 隐藏的搜索页每次切歌有固定 60 次 DOM 变更，是纯浪费
3. **优化候选**（按预期收益/风险排序）：
   - 让隐藏搜索页不参与更新（低风险）
   - 环境封面层减少重建（中风险，注意已有 245→108 的优化注释）
   - 进度条 Slider 减少重建（涉及交互，需谨慎）
4. **每条改动都必须同时验证两个维度**：内存峰值不能退化、帧时间必须改善

---

## 七、文档资产现状（重要）

本工作分支上**没有** opt-0018 的完整测试记录。我曾写过三份（`opt-0018-all-views`、
`opt-0018-final-delivery`、`opt-0018-view-comparison`），但它们是在 `git stash` 之后
才创建、切换分支时未提交，**已丢失**。本文档第二节的 opt-0018 数字来自当时的实测
会话记录，可靠但无法再回溯原始日志。

仍在的 opt-0018 文档（`docs/test/`）：
- `opt-0018-drag-memory-r2-diag-2026-11-18.md`（51.8 KB，最完整）
- `opt-0018-drag-memory-r1-2026-11-17.md`（48.5 KB）
- `opt-0018-drag-formal-ab-2026-11-15.md`、`opt-0018-drag-memory-observation-2026-11-15.md`

opt-0017 的结论完整保留：`OPT-0019-conclusion.md`（129 轮）+ `OPT-0019.md`（过程数据）。

---

## 八、约束

- `develop` 不得直接修改，改动一律在分支
- 观感不得牺牲（"只要给用户的观感相同就允许"）
- 封面保留 256 px，不动画质
- 实际使用分辨率 2560×1440
- 端出成品前跑 20 轮验证
- 测量口径以**专用内存（PrivateMemorySize64）**为准
