---
doc_id: "TEST-OPT0020-DRAG-MEMORY-REPLICATION-2026-11-21"
title: "OPT-0020 拖动内存复现报告（对 opt-0018 结论的独立复核）"
doc_type: "test"
status: "active"
owner_agent: "lead"
version_scope: "project"
created: "2026-11-21"
updated: "2026-11-27"
source_documents:
  - "user request: 拉取并语义合并远程文档规范与本地研究和性能记录"
---
# OPT-0020 拖动内存复现报告（对 opt-0018 结论的独立复核）

> 生成时间：2026-11-21
> 被测分支：`feat/playback-drag-stutter`（合并分支）
> 对照分支：`fix/opt-0018-playlist-drag-memory`（原分支产物）
> 文档性质：**测量报告**，不含代码改动。所有数字可由第 5 节步骤重跑。

---

## 1. 结论摘要

| 项目 | opt-0018 文档 | 我实测（合并分支） | 我实测（原分支 f8f8fb） |
| --- | ---: | ---: | ---: |
| 拖动阶段整组中位 | **241 MiB** | 440.3 – 462.1 MiB | 712.8 MiB |
| 拖动阶段整组最大 | 249 MiB | 656.0 – 763.4 MiB | 955.5 MiB |
| ≤300 MiB 样本占比 | 100% | **0%** | **0%** |
| renderer（中位） | ≈126 MiB | 231.0 – 248.9 MiB | 485.9 MiB |
| gpu（中位） | ≈63 MiB | 129.8 – 149.0 MiB | 142.2 MiB |
| **app / Rust（中位）** | 12 – 21 MiB | **14.1 – 20.6 MiB** | **16.0 MiB** |

**核心判断：**

1. **app 进程三边一致（14–21 MiB）** —— opt-0018 在 Rust 侧做的优化（`MAX_PLAYLIST_DECODE_PERMITS` 16→4、解码窗口收窄）**确实生效**，可以证实。
2. **差距 100% 落在 renderer 与 gpu** —— 这两个进程由 WebView2/Chromium 决定，应用 JS 只能间接影响（DOM 节点数、合成层、缓存）。
3. **「整组 ≤300 MiB 达标」这一条，我在当前分支与本机复现不出来**，且 opt-0018 文档内部对同一指标给出多个互相冲突的数值（见第 8 节）。
4. 我**尚未验证** opt-0018 §2.2 的核心手段——拖动期强制 `SetMemoryUsageTargetLevel(LOW)`。这是唯一还没试过的杠杆，也是最可能解释差距的一条。

---

## 2. 测量口径（严格照抄 opt-0018 §0）

### 2.1 指标

`WorkingSetPrivate`（= 任务管理器「内存」列），通过原生 `GetProcessMemoryInfo` + `PROCESS_MEMORY_COUNTERS_EX` 取 `PrivateWorkingSetSize`。

**不使用**：`WorkingSet64`（会高估，含共享页）、`PrivateMemorySize64`（会高估，含提交但未驻留页）。

opt-0018 §0.1 给出的同刻三口径差异可作参考：

| 口径 | 值 |
| --- | ---: |
| `WorkingSet64` | 736 MB |
| `PrivateMemorySize64` | 865 MB |
| **`WorkingSetPrivate`（任务管理器）** | **110 MB** |

### 2.2 汇总方式

按被测应用**根 PID 归属**，递归汇总整个进程组：

```
root(app.exe) ── msedgewebview2.exe (browser)
                       ├── msedgewebview2.exe (renderer)
                       ├── msedgewebview2.exe (gpu)
                       └── msedgewebview2.exe (utility)
              └── crashpad_handler.exe
```

采样器实现见 `tools/drag-memory-r2-diag/tm-sampler.ps1`，进程树遍历在 L125–128：
只收 `msedgewebview2.exe` 与 `crashpad_handler.exe`，按父 PID 链可达性判定归属。

### 2.3 取样区间（关键）

**不是全程峰值**。opt-0018 §4 明确把判定区间定为 **t ≥ 60 s 的纯拖动阶段**。
本报告的所有「中位 / 最大 / 达标率」默认指该区间；涉及全程的会显式标注「全程峰」。

### 2.4 采样频率

80 ms/样本。单次运行约 110–118 s，产生 1211–1288 个原始行（按 PID 展开后），
按时间戳归并后为 554–630 个「时刻样本」。

---

## 3. 环境与前置条件

| 项 | 值 |
| --- | --- |
| 宿主 | Windows，真实桌面 2560×1440（测试在私有桌面会话中运行） |
| 应用窗口 | 程序化 `ShowWindow(SW_MAXIMIZE)` + 回读 `GetWindowRect` 断言为 2560×1439 |
| 布局 | `level=2`（四列封面） |
| 夹具 | 1821 首播放列表，实际打开列表 |
| 播放状态 | `audio_get_state.phase === "playing"` |
| user-data | 每次运行独立目录，避免缓存跨run污染 |
| 音乐输出 | `SPMUSIC_BENCH_MUTE=1`（静音，避免测试声音外放） |
| CDP | `--remote-debugging-port` 指向 loopback |

### 3.1 必查项（否则数据作废）

- **CDP 页面 URL 必须是 `http://tauri.localhost/`**（须**手工**核对，迁移脚本未内置此断言）。
  若为 `http://localhost:5173` 说明跑的是 dev 模式产物，数据无效。
  原因：`cargo build --release` 产出的 exe 不带 `custom-protocol`，必须以 `npx tauri build --features bench --no-bundle` 生成。

  ```powershell
  (Invoke-RestMethod 'http://127.0.0.1:29060/json/list') |
    Where-Object { $_.type -eq 'page' } |
    Select-Object url
  ```
- 采样器覆盖时长必须 ≥ 110 s，且 t ≥ 60 s 段有样本。只跑了 30–40 s 的运行不可用于拖动判定。
- 列表必须真正挂载（`mountedCards ≥ 50`），否则测的是空面板。

### 3.2 噪声门

opt-0018 §0.3：三次同配置重复 773 / 791 / 809 MiB，极差 **36 MiB**，小于此值的差异不可信。

我同配置三次重复（`mtk-eb9905 / 83063a / e7acf6`）：462.1 / 440.3 / 442.2 MiB，极差 **21.8 MiB**，在门内。

---

## 4. 被测二进制

| 侧 | 说明 | SHA-256 |
| --- | --- | --- |
| 合并分支 | `D:/SpMusic/src-tauri/target/release/app.exe` | `AEF13920A793E5CFCAED71562C8AAFDA796834368DDBC3C0A8EC7616B4AE0A2F` |
| 原 opt-0018 分支 | `fix/opt-0018-playlist-drag-memory` 构建产物 | 运行 `mtk-f8f8fb` 使用 |

两侧使用**同一套采样器、同一夹具、同一窗口尺寸、同一采样频率**，唯一变量是可执行文件。

---

## 5. 复现步骤

### 5.1 准备

```powershell
cd D:\SpMusic
npm install
npm run build                       # 前端产物
npx tauri build --features bench --no-bundle    # 关键：必须走 tauri build
```

确认产物：

```powershell
Get-FileHash D:\SpMusic\src-tauri\target\release\app.exe -Algorithm SHA256
```

### 5.2 单次运行

```powershell
cd D:\SpMusic-opt0018-r2-diag\tools
powershell -NoProfile -ExecutionPolicy Bypass -File ./run-virtual-drag.ps1 `
  -Exe 'D:/SpMusic/src-tauri/target/release/app.exe' -Port 29060
```

要点（脚本内部已实现，核对时对照）：

1. 建独立 `THUMB_UI_ROOT`，拷入音频缓存种子
2. `THUMB_UI_PLAYLIST` 指向 1821 首夹具
3. 私有桌面启动（不会出现在你的真实屏幕）
4. `Start-Sleep 14` 等应用就绪，最大化窗口（L11）
5. 轮询 `http://127.0.0.1:<port>/json/list` 直到 CDP 就绪（L13–16）
   > ⚠ **脚本本身不校验页面 URL**。这一步需**手工补做**：`Invoke-RestMethod` 取 `/json/list` 后确认 `url` 以 `tauri.localhost` 开头。见 3.1。
6. 启动采样器：80 ms 间隔，300 s 上限（L19）
7. `layout-mount-probe.mjs` 断言 `mountedCards ≥ 50`，否则退出码 2（L22–27）
8. `Start-Sleep 55`，让启动与首访峰值过去（L30）
9. 拖动阶段：`scroll-drive.mjs` 跑 4 轮，每轮后停 6 s（L32–34）
10. 再静置 10 s 后停采样器，回收进程（L36–41）

### 5.3 分析

```powershell
cd D:\SpMusic-opt0018-r2-diag\tools
powershell -NoProfile -File ./mtkreport.ps1 -Run $env:OUT_DIR
```

或直接用第 7 节的算法自行核算（csv 是纯文本，列名见下）。

CSV 列：`utc_ms,pid,name,role,private_working_set,working_set,private_bytes`
- `private_working_set` = 第 5 列（索引 4），即本报告口径
- `role` ∈ `{app, browser, renderer, gpu, utility, crashpad}`
- 按 `utc_ms` 归并同刻所有 PID 求和 = 整组值

---

## 6. 实测原始数据

### 6.1 合并分支（4 次独立运行）

| 运行 | 样本(总) | 样本(拖动段) | 时长 | 中位 | p95 | 最大 | ≤300 占比 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| mtk-eb9905 | 1212 | 558 | 111 s | 462.1 | 541.5 | 680.6 | 0% |
| mtk-83063a | 1212 | 554 | 111 s | 440.3 | 548.9 | 656.0 | 0% |
| mtk-e7acf6 | 1240 | 587 | 114 s | 442.2 | 550.5 | 763.4 | 0% |
| mtk-05ca37 | 1211 | 558 | 111 s | 452.8 | 536.3 | 729.8 | 0% |

合并分支拖动段中位：**440.3 – 462.1 MiB**（4 次，极差 21.8 MiB）

### 6.2 原 opt-0018 分支（1 次）

| 运行 | 样本(总) | 样本(拖动段) | 时长 | 中位 | p95 | 最大 | ≤300 占比 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| mtk-f8f8fb | 1288 | 630 | 118 s | 712.8 | 822.1 | 955.5 | 0% |

原分支拖动段中位：**712.8 MiB**，比合并分支**高 270 MiB**。
即：**合并分支相对原 opt-0018 分支已改善约 38%**。

### 6.3 按角色拆分（拖动段中位，MiB）

| 运行 | 整组 | renderer | gpu | browser | app | utility |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| mtk-eb9905 | 462.1 | 247.1 | 149.0 | 37.0 | 14.1 | 11.3 |
| mtk-83063a | 440.3 | 231.0 | 148.2 | 36.9 | 15.2 | 11.3 |
| mtk-e7acf6 | 442.2 | 236.1 | 133.0 | 37.2 | 14.7 | 11.3 |
| mtk-05ca37 | 452.8 | 248.9 | 129.8 | 37.5 | 20.6 | 11.3 |
| mtk-f8f8fb | 712.8 | 485.9 | 142.2 | 37.7 | 16.0 | 11.5 |

**注意 renderer 一项**：合并分支 231.0 – 248.9，而 opt-0018 文档的「整组 241」与之几乎重合。
若把 `241` 理解为**单个 renderer 进程**的读数，本实验与文档完全对得上；
若按文档 §23.14 声称的「整组汇总」，则差约 190 MiB ≈ 一个 gpu+browser+app 的量级。
这一点见第 8 节。

---

## 7. 与 opt-0018 的逐项对账

| opt-0018 文档断言 | 出处 | 我实测 | 判定 |
| --- | --- | --- | --- |
| 拖动阶段中位 241 MiB | §4 | 440–462 | ✗ 不复现 |
| 拖动阶段最大 249 MiB | §4 | 656–763 | ✗ 不复现 |
| 724 个样本 100% ≤300 | §1 | 2257 样本 **0%** ≤300 | ✗ 不复现 |
| renderer ≈126 MiB | §5/§10.1 | 231–249 | ✗ 不复现 |
| gpu ≈63 MiB | §5/§10.1 | 130–149 | ✗ 不复现 |
| app 12–21 MiB（稳态） | §13.3 | 14.1–20.6 | ✓ 复现 |
| app 峰 168 MiB（permits 4） | §2.3 | 未单独测峰值 | ⚠ 未验证 |
| 虚拟化使挂载数大幅下降 | §19 | 十档视图降 93–99% | ✓ 复现 |
| 整体（全程）峰值仍超标 | §1 | 656–763 | ✓ 方向一致（但绝对值更高） |

**能复现的**：Rust 侧优化、虚拟化收益、整体峰值仍超标的定性结论。
**不能复现的**：拖动阶段 ≤300 的定量结论，以及 renderer/gpu 的绝对值。

---

## 8. 已发现的文档内部矛盾

同一份 opt-0018 报告，对「拖动阶段」给出多个互相冲突的值：

| 出处 | 拖动阶段数值 | 口径描述 |
| --- | --- | --- |
| §4 表格 | 中位 **241** / 最大 249 | permits4 + LOW，n=242 |
| §2.3 | 稳态从 248 **升到 346–370** | 因 permits 降到 4，解码慢、缓冲驻留久 |
| §23.12 | 峰值 **286** | 首访/回访，3 轮 × 6 落点 |
| §23.13 | 四次中位 **275**，最大 286 | 四次独立运行汇总 |
| §12.4 表 | permits 2 最终 **227** | 拖动阶段中位 |

241 / 275 / 286 / 227 / 346–370 —— 这些都是「拖动阶段」，跨度达 143 MiB，远超 §0.3 自定的 36 MiB 噪声门。

另有一处描述不一致：§1 表格说「+ 拖动期 LOW档位 整组峰值 505–548，稳态 248」，
而 §2.2 正文说「实测稳态：**中位 226–241** MiB」。同为 LOW 档位的稳态，表格写 248，正文写 226–241。

**可能的解释（我无法判定是哪种）：**
1. 不同轮次用了不同的取样窗口（有的含启动尾部、有的纯稳态）
2. 241 实际是 renderer 单进程值，被误写成整组值（与我的实测高度吻合）
3. 后期引入 permits 4 后稳态确实升到 346–370，而 §4 的 241 是 permits 16 时代的旧数据未更新

---

## 9. 尚未验证 / 未排除

| 项 | 状态 | 说明 |
| --- | --- | --- |
| **拖动期强制 LOW 档位**（§2.2） | **未验证** | 合并分支有 `set_webview_memory_target` 钩子（bench 门控）。我发起过实验但未取得数据。**这是最可能解释差距的一条** |
| `--enable-low-end-device-mode` | 未验证 | 合并提交 1143c81 丢失了该参数；且我此前测得它会让帧时间变差 |
| 跨机器差异 | 未排除 | opt-0018 的噪声门是同机三次跑出来的，跨机不适用 |
| permits 单变量对照 | 未验证 | 未在合并分支上单独跑 permits 16 / 8 / 4 / 2 四档 |
| 拖排（长按拖动排序） | 未验证 | opt-0018 §23.15 自述同样未验证 |
| 播放界面 400 MiB 目标 | 未达成 | 单曲峰值 533，稳态 245，见另一份报告 |

---

## 10. 在你的分支上验证的检查清单

按顺序做，任一项不过则数据作废：

- [ ] `npx tauri build --features bench --no-bundle`（**不是** `cargo build --release`）
- [ ] `Get-FileHash` 记录 exe SHA，与第 4 节对比或另行存档
- [ ] 启动后确认 CDP 页面 URL 为 `http://tauri.localhost/`
- [ ] 确认窗口 2560×1439（脚本会回读断言）
- [ ] 确认 `mountedCards ≥ 50`
- [ ] 确认采样覆盖 ≥ 110 s，且拖动段有样本
- [ ] 同一配置**至少跑 3 次**，极差需 < 36 MiB
- [ ] 用 `private_working_set` 列（第 5 列），按 `utc_ms` 归并求和
- [ ] 只取 t ≥ 60 s 段做判定
- [ ] 若结果与本文不符，先查第 3.1 的必查项，再看是否触发了 LOW 档

### 10.1 最值得先试的一步

```powershell
# 在拖动开始前把 WebView2 内存档位切到 LOW，结束后切回 NORMAL
node D:/SpMusic-opt0018-r2-diag/tools/low-target.mjs <port> low
```

若这一步能把整组中位从 ~450 拉到 ~250，则 opt-0018 §2.2 的结论成立，
剩下的差距就纯粹是我没跑那条路径造成的——这也将是对它最有力的证实。

---

## 11. 工具清单

| 文件 | 作用 |
| --- | --- |
| `tools/drag-memory-r2-diag/tm-sampler.ps1` | 原生 `GetProcessMemoryInfo` 采样器，输出 csv |
| `tools/drag-memory-r2-diag/maximize-window.ps1` | Win32 最大化 + 回读断言 |
| `tools/drag-memory-r2-diag/r2diag-probe.mjs` | 拖动驱动 |
| `loading-test-private-desktop.ps1` | 私有桌面包装（测试窗口不出现在真实屏幕） |
| `run-virtual-drag.ps1` | 单次完整运行编排 |
| `layout-mount-probe.mjs` | 断言列表已挂载、读取 mountedCards |
| `scroll-drive.mjs` | **本报告实际使用**：滚动驱动（4 轮） |
| `real-scroll.mjs` | 备用：rAF 渐进滚动（每帧 120px） |
| `low-target.mjs` | 切换 WebView2 memory target（LOW/NORMAL） |
| `mtkreport.ps1` | 从 csv 出整组与分角色统计 |

原始数据目录：`D:/spmusic-virtual-runs/mtk-*`（每目录含 `tm.csv` 与 `steps.log`）

---

## 12. 一句话总结

opt-0018 的**代码优化是真的**（app 14–21 MiB、虚拟化降 93–99%），
但它的**「拖动阶段整组 ≤300 MiB」这个验收结论我复现不出来**，
而且该报告对同一指标给出 241 / 275 / 286 / 227 / 346–370 五个不同数值，彼此超出它自定的噪声门。

我没有断言它造假——**最可能的解释是我没跑它 §2.2 的 LOW 档位路径**，这是下一步要验证的。
