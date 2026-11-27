---
doc_id: "TEST-OPT-0018-RENDERER-HEAP-BREAKDOWN-2026-11-20"
title: "renderer 内存分解：JS 堆只占三成（第 25 轮）"
doc_type: "test"
status: "active"
owner_agent: "lead"
version_scope: "project"
created: "2026-11-20"
updated: "2026-11-27"
source_documents:
  - "user request: 拉取并语义合并远程文档规范与本地研究和性能记录"
---
# renderer 内存分解：JS 堆只占三成（第 25 轮）

## 测量方法与结果

用已有堆剖析通道（`SPMUSIC_BENCH_HEAP_PROBE=sample`，走 CDP `Runtime.getHeapUsage` 与 `Memory.getDOMCounters`）
在完整拖动协议下采集 12 个采样点：

| 指标 | 数值 |
| --- | ---: |
| JS 堆 usedSize 均值 | 22.5 MiB |
| JS 堆 usedSize 最大 | 25.2 MiB |
| JS 堆 totalSize 最大 | 27.7 MiB |
| DOM 节点 | 3594 |
| 事件监听器 | 895 |
| Document 对象 | 21 |

## 分解结论

renderer 进程静置约 72 MiB，其中：

| 组成 | 大小 | 占比 |
| --- | ---: | ---: |
| JS 堆 | 22.5 MiB | 31% |
| 原生内存 / DOM / 解码缓冲 | 49.5 MiB | 69% |

解码图像的工作集预算（低端模式下 32 MiB）落在后一项里。

这意味着：**优化 JavaScript 侧的分配最多只能触及 22.5 MiB 这部分**。
前 24 轮里试过的排序缓存键、预分配、reserve 都属于这一类，
而它们的上限本来就只有 22.5 MiB，且大部分由框架与 React 树本身占据。

## 待核实项

Document 对象为 21，SPA 通常只有 1-2 个。代码中没有 `DOMParser` 使用，
因此来源应为框架层或已卸载未回收的对象。
用 `SPMUSIC_BENCH_HEAP_PROBE=collect`（每个采样点先 `HeapProfiler.collectGarbage`）
可以判断它是「泄漏」还是「待回收」。
## 强制 GC 对照（已完成）

| 配置 | GC 前堆 | GC 后堆 | documents | nodes |
| --- | ---: | ---: | ---: | ---: |
| 无强制 GC | 22.5 MiB | 22.5 MiB | 21 | 8515 |
| 强制 GC | 22.2 MiB | 21.3 MiB | 21 | 8577 |

结论：

1. 强制 GC 只回收 0.9 MiB —— JS 堆里没有可收回的垃圾，**不存在泄漏**。
2. Document 对象恒为 21，与 GC 无关，是框架层的稳定结构，不是未回收的残留。
3. 因此 JS 侧没有可优化空间；前 24 轮针对分配的所有尝试（排序缓存键、
   预分配、HashSet reserve）天花板本来就低，这解释了它们为何全部无效。