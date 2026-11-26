---
doc_id: "TEST-OPT-0018-MEMORY-BREAKDOWN-2026-11-20"
title: "内存开销分解与不可压缩的边界（第 19-21 轮）"
doc_type: "test"
status: "active"
owner_agent: "lead"
version_scope: "project"
created: "2026-11-20"
updated: "2026-11-27"
source_documents:
  - "user request: 拉取并语义合并远程文档规范与本地研究和性能记录"
---
# 内存开销分解与不可压缩的边界（第 19-21 轮）

## 使用的测量手段

给测量工具增加两组探针（保留在 runner 中）：

- `regionInventory`：用 CDP 统计各 UI 区域的 DOM 节点、图片数、canvas 数、元素尺寸
- `occlusion`：判断 playlist panel 是否遮挡 ambient 背景层

## 各区域实测（打开 1817 首列表、2560x1440 最大化）

| 区域 | DOM 节点 | 图片 | 尺寸 |
| --- | ---: | ---: | --- |
| grid（列表） | 550 | 84 | 2196x26010 |
| sidebar | 93 | 2 | 320x1440 |
| hero | 36 | 1 | 2180x320 |
| windowbar | 22 | 0 | 2240x40 |
| ambient（环境背景） | 2 | 0 | 2740x1620 |

列表之外的区域合计只有 153 个节点，不是内存主体。

## GPU 峰值 103.8 MiB 的分解（19 样本，sd 4.2 MiB，变异系数 4%）

| 组成 | 大小 | 说明 |
| --- | ---: | --- |
| ambient 模糊层 | ~22 MiB | 2740x1620 主纹理 16.9 MiB + 两级下采样 5.3 MiB |
| 卡片封面纹理 | ~21 MiB | 84 张 256px RGBA |
| WebView2 基础合成 | ~60 MiB | 2560x1440 窗口的固定开销 |

## 已确认不可压缩的边界

1. **ambient 模糊层**：2740x1620 来自 `inset: -blur` 的采样外扩，去掉会让边缘出现透明渐变。
   实测 panel 为 2240x1400 且不透明，ambient 只在边缘约 15% 面积可见，
   但那 15% 是 grid 布局的一部分，不是浪费。
2. **卡片封面纹理 21 MiB**：降 128px 档位可省 15.8 MiB，但会改变画质。
3. **窗口几何**：用户实际使用为 2560x1440 最大化，不是产品默认的 1120x720，
   因此诊断几何就是真实场景，不能放宽。

## 已否决的手段汇总（15 项）

密集 trim、挂载即 LOW、解码并发 5、2 屏外扩、playlist 预分配、
known_track_paths reserve、预热延迟、分阶段解码、预热限并发、预热拆批、
GPU 显存限制（64MB / 32MB 两档）、ambient 层提升。