---
doc_id: "TEST-OPT-0018-MOTION-2026-11-20"
title: "磁贴窗口粘性与封面节奏节流"
doc_type: "test"
status: "done"
owner_agent: "lead"
version_scope: "project"
created: "2026-11-20"
updated: "2026-11-27"
source_documents:
  - "docs/test/opt-0018-width-concurrency-2026-11-20.md"
  - "docs/test/opt-0018-browser-mode-2026-11-20.md"
  - "D:/SpMusic-opt0018-r2-diag/native-allocation-evidence/normal-keyed-profile/summary.json"
---

# 磁贴窗口粘性与封面节奏节流

> 归档口径：原状态：已完成；两个候选均未降低整组峰值，回访反而恶化；原适用范围：Windows Release / WebView2 / 播放列表 110px 卡片视图。

## 0. 为什么要测这两个

codex 的 renderer 分配栈采样（`native-allocation-evidence/normal-keyed-profile`）
给出真实拖动期间按源码帧归因的累计采样字节，前两位是：

| 归属帧 | 累计采样字节 |
| --- | ---: |
| `usePlaylistTileRenderWindow` 的同步更新入口 | 123.8 MB |
| `useLibraryArtwork` 的订阅键解析 | 94.3 MB |

第一名说明：**每次 scroll 事件都会同步提交窗口重渲染**。这直接对应一个候选——
滚动时若已挂载范围仍覆盖视口与缓冲，就不重渲染；停稳后再恢复完整预取带。

第二个候选是对称的：高速滚动时把封面需求按约 64 ms 合并，停稳补发。

两者都来自 codex 的 `Motion-worktree`，均为默认关闭的 localStorage 开关。

## 1. 协议

| 项 | 值 |
| --- | --- |
| 可执行文件 | 本分支 `7b5cf55` 的 tauri release 构建，SHA-256 `E1F78B1C…` |
| 曲库 | 1821 首 |
| 视口 | 最大化 2560×1440，DPR 1，110px 卡片视图，实测 14 列 |
| 落点 | 六处互不重叠视口；首访后回访同一批六处 |
| 停留 | 每站 2 s |
| 播放 | 原生播放中，输出静音 |
| 缓存 | 暖盘同一份种子，各臂独立 WebView2 profile |
| 桌面 | 独立 WinSta 桌面 + 私有 CDP 端口 |

**开关生效性由 runner 直接核验**（读 `data-*` 属性并与请求值比对，不一致即判该次无效）：

```
br-A  sticky=false  motion=false   <- 对照
br-B  sticky=true   motion=false
br-D  sticky=true   motion=true
```

## 2. 结果（MB）

| 臂 | 轮次 | 整组峰值 | renderer | app | GPU | 500 ms 就绪 |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| A 对照 | 首访 | **765.9** | 342.3 | 265.7 | 109.9 | 562 |
| A 对照 | 回访 | **804.4** | 348.6 | 270.1 | 135.6 | 646 |
| B 粘性 | 首访 | 777.5 | 372.3 | 230.2 | 125.7 | 584 |
| B 粘性 | 回访 | **862.7** | 377.5 | 284.7 | 150.5 | 613 |
| D 叠加 | 首访 | 807.3 | 380.6 | 260.8 | 117.2 | 566 |
| D 叠加 | 回访 | **877.5** | 375.0 | 211.6 | 115.8 | 628 |

三组配对 `identicalReadyAfterDwell` 均为 true，可直接比较。

### 2.1 差值（相对对照 A）

| 臂 | 首访 | 回访 | renderer 首访 | renderer 回访 |
| --- | ---: | ---: | ---: | ---: |
| B 粘性 | +11.6 | **+58.3** | +30.0 | +28.9 |
| D 叠加 | +41.4 | **+73.1** | +38.3 | +26.4 |

**两个候选都让回访恶化，且幅度远超噪声**（本协议 A/A 噪声：首访 ±22.6、回访 ±2.2）。

### 2.2 补图速度也没有换来补偿

500 ms 就绪在 B 与 D 上都没有提升（562→584/566，646→613/628），
属于噪声范围内。也就是说：**没有以速度换内存的取舍，是纯亏。**

## 3. 为什么与预期相反

候选的意图是「少提交一次同步渲染」。但实际机制是：

1. **粘性窗口把重渲染推迟而不是消除**。滚动期间保留旧窗口，停稳后仍要一次性
   提交新窗口；同时旧窗口的卡片（含其封面订阅与 DOM 节点）在这段时间里持续存活，
   renderer 因此抬高。
2. **合并需求让在途解码与已挂载卡片重叠更久**。这正是我们此前在
   并发宽度试验里见过的移峰现象：把工作往后推，峰值出现在"新旧叠加"的时刻。

这与并发宽度试验的结论同源：**任何"推迟提交"的改动都会让新旧状态重叠，
从而抬高整组峰值**。

## 4. 与已有结论的关系

| 手段 | 方向 | 结果 |
| --- | --- | --- |
| 解码并发宽度 16→4 | 减少同时在途解码 | 整组 −93~173 MB，但移到 renderer |
| 低端设备模式 | 压低浏览器解码预算 | 本机未复现 |
| **粘性窗口** | 推迟窗口提交 | **回访 +58.3 MB** |
| **需求节流** | 推迟需求提交 | **叠加后 +73.1 MB** |

四条都指向同一个结构性事实：**在 renderer 主导的场景里，"推迟"几乎总会抬高峰值**，
因为旧状态不退场而新状态已经在申请。

## 5. 处置

- 两个开关**保留在代码中但默认关闭**，作为测量工具；
- **不接入产品**；
- 分配栈第一名的 123.8 MB 不能靠"少提交"解决，需要"提交时更少工作"
  （更小的窗口、更少的卡片节点，或让已卸载卡片不再持有封面订阅）。

## 6. 复现

```powershell
cd D:/SpMusic-opt0018-r2-diag
powershell -NoProfile -ExecutionPolicy Bypass -File tools/loading-test-branch-arm.ps1 `
  -Group br-A -Port 21201 -Sticky 0 -Motion 0
powershell -NoProfile -ExecutionPolicy Bypass -File tools/loading-test-branch-arm.ps1 `
  -Group br-B -Port 21202 -Sticky 1 -Motion 0
cd tools
node compare-native-memory.mjs ../private-loading-evidence/br-A ../private-loading-evidence/br-B
```
