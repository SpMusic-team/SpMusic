---
doc_id: "TEST-OPT-0018-AMBIENT-CANVAS-SLOTS-2026-11-20"
title: "三个 ambient canvas slot 的实测（第 26 轮）"
doc_type: "test"
status: "active"
owner_agent: "lead"
version_scope: "project"
created: "2026-11-20"
updated: "2026-11-27"
source_documents:
  - "user request: 拉取并语义合并远程文档规范与本地研究和性能记录"
---
# 三个 ambient canvas slot 的实测（第 26 轮）

## 发现过程

renderer JS 堆只有 22.5 MiB，其余 49.5 MiB 是原生内存。为定位后者，
我逐个检查了页面上的 canvas 元素，发现：

| canvas | 尺寸 | 单个大小 |
| --- | --- | ---: |
| ambient slot 0 | 1024x605 | 2.36 MiB |
| ambient slot 1 | 1024x605 | 2.36 MiB |
| ambient slot 2 | 1024x605 | 2.36 MiB |
| （另有一个 64x64） | 64x64 | 可忽略 |

合计约 7.09 MiB。

`artworkSlots` 是固定的三元组（`[Layer|null, Layer|null, Layer|null]`），
服务于卡片切换的 outgoing/active/incoming 交叉淡出。

## 三个 slot 的实际状态

| slot | hasImage | opacity | canvas |
| --- | --- | ---: | --- |
| 0 | true | **0** | 1024x605 |
| 1 | true | **1** | 1024x605 |
| 2 | true | **0** | 1024x605 |

两个 slot 完全不可见（opacity 0）却各占 2.36 MiB，看起来是 4.4 MiB 的浪费。

## 优化尝试与结果

改动：让不可见 slot 使用 128 的 backing，可见时恢复 1024。

| 轮次 | 绝对峰 | renderer 峰 |
| --- | ---: | ---: |
| 改动后 1 | 292.6e6 | 135.8e6 |
| 改动后 2 | 318.4e6 | 141.3e6 |
| 基线 | 305.6e6（19 样本） | ~99e6 |

**renderer 峰值从约 99 MB 升到 136-141 MB，已回退。**

原因：slot 变为可见、需要恢复全尺寸时，重绘会在小的 backing 仍然存活期间
再分配一个全尺寸缓冲，那一瞬间两个都在。省下的常驻内存远小于切换时的瞬时峰值。

## 结论

三个全尺寸 canvas 不是可以「只留一个」的浪费：它们各自持有一次交叉淡出的端点，
缩小任何一个都会把成本转移到切换瞬间。该结论已写进 `PlayerSurface.tsx` 的注释，
避免后来者重复这个尝试。