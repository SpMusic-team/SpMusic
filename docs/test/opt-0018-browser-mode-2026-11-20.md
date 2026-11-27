---
doc_id: "TEST-OPT-0018-BROWSER-MODE-2026-11-20"
title: "低端设备模式：独立复现结果"
doc_type: "test"
status: "active"
owner_agent: "lead"
version_scope: "project"
created: "2026-11-20"
updated: "2026-11-27"
source_documents:
  - "docs/test/opt-0018-width-concurrency-2026-11-20.md"
  - "D:/SpMusic-opt0018-r2-diag/codex-runs.md"
  - "D:/SpMusic-opt0018-r2-diag/current-browser-mode-evidence/comparison.json"
---

# 低端设备模式：独立复现结果

> 归档口径：原状态：未复现 codex 报告的降幅；标志经 argv 核实已生效；原适用范围：Windows Release / WebView2 157.0.4341.60 / 播放列表 110px 卡片视图。

## 0. 背景

codex 在 `codex-runs.md`「当前一屏实现的浏览器缓存对照」一节记录：
只切换浏览器的低内存设备标志时，整组峰值由 674–714 MB 降到 417–481 MB，
回访 renderer 自身峰值由 442–463 MB 降到 160–171 MB（四次运行）。

这是目前唯一被记录为能把整组推进 300–500 MB 量级的手段，但**从未接入产品码**。
本报告是在独立分支上对该结论的复核。

## 1. 复现方法

复用 codex 的私有桌面与原生滚动条协议，只改一处变量：

| 项 | 值 |
| --- | --- |
| 可执行文件 | `bench-tile-overscan-flip/app.exe`（两臂同一个，SHA-256 一致） |
| 注入方式 | `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--enable-low-end-device-mode` |
| 其余 | 六落点首访 + 回访同六处、每站 2 s、原生播放、暖盘同一种子、独立 profile |

**关键前提：先证明标志真的进去了。** 仅设环境变量不等于浏览器接收（WebView2 只在
创建浏览器进程时读该变量，且 wry 的 `additionalBrowserArgs` 是整体替换语义）。

### 1.1 argv 核验（决定性）

启动应用后抓 `msedgewebview2.exe` 主进程命令行：

```
# 实验臂
--noerrdialogs --embedded-browser-webview-dpi-awareness=2
--autoplay-policy=no-user-gesture-required
--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection
--enable-low-end-device-mode          <-- 已注入，wry 默认参数完整保留
--lang=zh-CN ...

# 对照臂：同一条命令行，但没有 --enable-low-end-device-mode
```

两臂 argv 逐项相同，**唯一差异就是这一个标志**。因此下面的比较可以归因于它。

## 2. 结果

| 臂 | 轮次 | 整组峰值 | renderer | app | gpu | 500 ms 就绪 |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 对照 | 首访 | **585.0** | 355.4 | 78.3 | 89.0 | 360 |
| 对照 | 回访 | **641.8** | 368.3 | 71.8 | 152.9 | 356 |
| 低端 | 首访 | **581.3** | 376.2 | 61.4 | 95.7 | 378 |
| 低端 | 回访 | **655.4** | 401.9 | 59.1 | 144.6 | 374 |

`identicalReadyAfterDwell = true`，两臂最终封面就绪数一致。

### 2.1 差值（低端 − 对照）

| 指标 | 首访 | 回访 |
| --- | ---: | ---: |
| 整组峰值 | **−3.7** | **+13.6** |
| renderer | +20.8 | +33.6 |
| app | −16.9 | −12.7 |
| GPU | +6.7 | −8.3 |
| 500 ms 就绪 | +18 | +18 |

**单位 MB。整组峰值在首访几乎不变、回访反而变差；renderer 两轮都升高。**

## 3. 结论

### 3.1 未复现

codex 报告的「整组降 234–238 MB、renderer 降 271–303 MB」在本机上
**没有出现**。观察到的方向甚至相反：renderer 升高 21–34 MB。

### 3.2 与既有噪声门槛对比

并发宽度试验已测得本协议的 A/A 噪声为：首访峰值 ±22.6 MB、回访 ±2.2 MB。
本次低端模式的差值是 −3.7 / +13.6 MB，**落在噪声带内或仅略超**，
不能判定为有效益，更不能判定为有害。

### 3.3 一个必须记录的限定

我**没有**用 codex 当时那个隔离包（`loading-current-warm` 语境下的二进制）。
本报告用的是同一个 `bench-tile-overscan-flip/app.exe` 跑两臂，
所以**两臂之间可比**，但**与 codex 那批绝对数值不可直接相减**。

如果要彻底判定，需要拿到 codex 当时的构建再跑一遍。不过即便数值不可比，
「同一 exe 下切换该标志、两臂差值为零」本身已经说明：
**在这个构建上，该标志不是有效杠杆。**

### 3.4 对决策的意义

不建议接入产品码。理由：
1. 本机复现无收益；
2. 且 codex 自己已记录它会让冷盘 2 秒就绪从 577 降到 543（补图变慢）；
3. 它是浏览器全局解码预算变更，影响面大于列表页。

## 4. 待办

- 若要彻底关闭此方向，需要 codex 当时的确切二进制做一次同包复跑；
- 300 MB 目标的剩余空间必须换方向，见并发宽度报告的 §3.4。

## 5. 复现命令

```powershell
cd D:/SpMusic-opt0018-r2-diag
powershell -NoProfile -ExecutionPolicy Bypass -File tools/loading-test-browsermode-arm.ps1 `
  -Mode normal -Group bm-normal-a -Port 21101
powershell -NoProfile -ExecutionPolicy Bypass -File tools/loading-test-browsermode-arm.ps1 `
  -Mode lowend -Group bm-lowend-a -Port 21102
cd tools
node compare-native-memory.mjs ../private-loading-evidence/bm-normal-a ../private-loading-evidence/bm-lowend-a
```

argv 核验脚本：`.local-handoff/argv-probe.ps1`（`lowend` / `normal` 各跑一次）。
