---
doc_id: "TEST-OPT-0018-BENCH-TOOLKIT-GUIDE"
title: "SpMusic 播放列表拖动内存 · 测试工具包使用说明"
doc_type: "test"
status: "active"
owner_agent: "lead"
version_scope: "project"
created: "2026-11-26"
updated: "2026-11-27"
source_documents:
  - "user request: 拉取并语义合并远程文档规范与本地研究和性能记录"
---
# SpMusic 播放列表拖动内存 · 测试工具包使用说明

这套工具用于复现和验收 OPT-0018（播放列表拖动内存）的测量。
它解决了两个最大的工业化障碍：**文件选择器弹窗**和**测量环境不隔离**。

## 1. 为什么不会弹出文件选择器

应用启动时会读取两个环境变量（未设置时完全惰性，不影响正常使用）：

| 变量 | 作用 |
| --- | --- |
| `THUMB_UI_PLAYLIST` | 直接注入播放列表文件路径，跳过原生的打开对话框 |
| `THUMB_UI_ROOT` | 把所有配置/缓存目录重定向到隔离根，避免污染真实用户数据 |

注入点：`src-tauri/src/lib.rs:120`、`src-tauri/src/app_paths.rs:36`。

因此**任何自动化运行都应同时设置这两个变量**，应用会直接加载指定播放列表，
不会出现系统文件选择窗口。

## 2. 测量环境隔离

`loading-test-private-desktop.ps1` 通过 Win32 `CreateDesktop` 创建一个私有的
`WinSta0\SpMusicBench-<guid>` 桌面，然后在该桌面上启动测量脚本。效果：

- 被测窗口不出现在用户桌面上，不会干扰用户操作
- 窗口自动最大化到诊断几何（2560x1440），且强制校验 `innerWidth >= 2400`
- 真实使用即为 2560x1440 最大化，所以这个几何是**真实场景而非合成最坏情况**

## 3. 工具链依赖

```
loading-test-branch-arm.ps1          # 入口：参数化的单轮测量
  └─ loading-test-private-desktop.ps1 # 创建私有桌面
      └─ loading-test-browsermode.ps1 # 设置环境并调用 node
          └─ browser-mode-native.generated.mjs  # 实际测量（CDP 驱动）
```

另有 `drag-rounds-native.mjs` 为等价的可读版本，含区域清单（regionInventory）、
遮挡检测（occlusion）、堆剖析（SPMUSIC_BENCH_HEAP_PROBE）等探针。

## 4. 单轮测量用法

```powershell
cd D:/SpMusic-opt0018-r2-diag
powershell -NoProfile -ExecutionPolicy Bypass -File tools/loading-test-branch-arm.ps1 `
  -Group v1 `
  -Port 26001 `
  -BrowserMode lowend
```

参数：

| 参数 | 取值 | 说明 |
| --- | --- | --- |
| `-Group` | 任意名 | 结果目录名，在 `$env:LOCALAPPDATA/spmusic-opt0018-private/<Group>` |
| `-Port` | 如 26001 | CDP 端口，多轮并行时需各不相同 |
| `-BrowserMode` | `lowend` / `normal` | 是否注入 `--enable-low-end-device-mode` |
| `-Overscan` | `0` / `1` | 渲染窗口外扩屏数（默认 1，实测最优） |
| `-Sticky` `-Motion` `-BoundedCv` `-MountTrim` | `0` / `1` | 各实验开关，默认 0 |

## 5. 20 轮验证脚本

`run-final20.ps1` 的做法值得复用：

1. **先校验 exe 的 SHA-256**，不匹配直接抛错（防止测错二进制）
2. 每轮用独立 `-Group` 和 `-Port`
3. 每轮前删除该 Group 的旧 profile，保证冷启动
4. 每轮后 `Start-Sleep 3`，让进程完全退出
5. 进度写入 `final20.log`（exit code / json 是否生成 / 耗时）

```powershell
cd D:/SpMusic-opt0018-r2-diag
powershell -NoProfile -ExecutionPolicy Bypass -File tools/run-final20.ps1
```

## 6. 结果文件

每轮在 `$env:LOCALAPPDATA/spmusic-opt0018-private/<Group>/` 产生：

| 文件 | 内容 |
| --- | --- |
| `tm.csv` | 时间序列内存采样：`时间戳,?,?,角色,私有工作集,工作集,私有字节` |
| `drag-rounds-native.json` | 完整的拖动证据（站点、就绪率、堆、区域清单等） |
| `window.json` | 窗口几何 |

`tm.csv` 的采样间隔为 80ms，按角色（app / renderer / gpu / browser / utility）分行。
**统计任意进程的内存必须取峰值或分布，不能取单点**（这点在实测中误导过一次）。

## 7. 关键指标的计算方式

```js
// 绝对峰：整轮所有时刻的最大总和
// 拖动增量：拖动期峰值 - 静置中位（OPT-0018 文档口径）
// 落点就绪率：drag-rounds-native.json 的 rounds[].probes[].readiness[]
//   采样点 50/100/250/500/750/1000/1500 ms
```

## 8. 环境变量开关汇总

| 变量 | 作用 |
| --- | --- |
| `THUMB_UI_PLAYLIST` | 播放列表路径（**避免文件选择器**） |
| `THUMB_UI_ROOT` | 隔离根目录 |
| `SPMUSIC_TRIAL_WIDTH=4\|8\|16` | 覆盖解码并发上限 |
| `SPMUSIC_TRIAL_PROBE_REQUESTS` | 覆盖封面探测并发 |
| `SPMUSIC_BENCH_HEAP_PROBE=sample\|collect` | CDP 堆剖析 |
| `SPMUSIC_BENCH_BROWSER_LOW_END=1` | 注入低端设备模式 |

## 9. 注意事项

1. **每次改动后必须重新 `npm run tauri -- build --no-bundle`**，
   并用 SHA-256 校验 `bench-branch-7b5cf55/app.exe`，否则会测到旧二进制。
2. `cargo build` 产物是 dev 模式（指向 localhost:5173），测量只接受 `tauri build` 产物。
3. 多轮之间务必等待进程退出；残留的 app 进程会与下一轮争抢 CDP 端口。
4. 测试套件请在 `cargo test --lib -- --test-threads=1` 下计分：
   并行模式有 1-2 个既有的负载敏感用例会抖动（每次失败的用例不同，单独跑全通过）。