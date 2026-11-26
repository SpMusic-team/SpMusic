---
doc_id: "DOC-OPT-0017-0019-ARCHIVE"
title: "列表与播放内存优化资料归档"
doc_type: "test-evidence-index"
status: "active"
owner_agent: "Documentation Agent"
version_scope: "OPT-0017、OPT-0018、OPT-0019 的 Windows 验证及分支收尾"
created: "2026-11-26"
updated: "2026-11-26"
source_documents:
  - "docs/test/opt-0018-0019-integration-2026-11-26.md"
  - "docs/test/opt-0018-independent-list-2026-11-25.md"
  - "fix/opt-0017-decode-permits-regression@e8aade26e6ce7b06dd7cd430252f3a8d18829dec"
  - "fix/opt-0018-playlist-drag-memory@700104be3004f68383faad86ab7cf5a348058f59"
  - "feat/playback-drag-stutter@1143c817d7e7ce10755df464909d83c4f0580083"
  - "Git 快照 32c84a2bde5fdfe48a7cfec89b72db5fc82ea597"
  - "Git 快照 6d56f5be90aa2fa07dc8256a7c3bc54fc2c97bd4"
---

# 列表与播放内存优化资料归档

当前交付参数、可复现测试结果和已知限制见[列表与播放页性能整合](opt-0018-0019-integration-2026-11-26.md)。十档窗口化、列表 LOW 策略和延迟预解码候选另见[独立列表分支实测](opt-0018-independent-list-2026-11-25.md)。归档的采样、对照汇总及文件清单见[原始证据索引](evidence/opt-0017-0019/README.md)。

旧分支报告保留原文。报告里的本机路径、工作树名称、构建开关和运行命令描述当时的实验环境。不同报告同时使用过整组绝对峰值、扣除静置中位值的增量、各进程独立峰值和试验中位数。引用数字时连同指标、字节单位、采样范围及构建配置一起引用。

本轮交付保留列表 4 槽、256 px 缩略图、十档窗口化及列表可见期间的 WebView2 LOW。旧交接的其他浏览器启动参数和诊断分支钩子只适用于其各自实验。整合前后播放探针都记录了松手前失去指针捕获，原生成功切歌的等价性能比较仍缺合格样本。列表在低端模式诊断下的 372.7 MB 活动峰值也仅对应该诊断配置。

## 播放页独立分支资料

来源为 `fix/opt-0017-decode-permits-regression` 的 `e8aade2`，同一内容也出现在混合提交 `1143c81`。

- [播放页快速拖动封面卡顿与并发槽复核](../changes/bugs/BUG-0021.md)
- [播放页封面档位与逐轮优化记录](../changes/optimizations/OPT-0019.md)
- [播放页内存阶段性结论](../changes/optimizations/OPT-0019-conclusion.md)

## 列表独立分支资料

来源为 `fix/opt-0018-playlist-drag-memory` 的 `700104b`。

- 路径和窗口实验。[加载流程](opt-0018-loading-flow-2026-11-19.md) · [运动节奏](opt-0018-motion-cadence-2026-11-20.md) · [并发宽度](opt-0018-width-concurrency-2026-11-20.md) · [最终工作点](opt-0018-final-working-point-2026-11-20.md)
- 浏览器策略实验。[浏览器模式](opt-0018-browser-mode-2026-11-20.md) · [Chromium 子系统开关](opt-0018-chromium-switches-2026-11-20.md) · [环境背景模糊](opt-0018-ambient-counterintuitive-2026-11-20.md) · [环境画布槽](opt-0018-ambient-canvas-slots-2026-11-20.md)
- 内存拆分与时序。[内存开销分解](opt-0018-memory-breakdown-2026-11-20.md) · [renderer 堆分解](opt-0018-renderer-heap-breakdown-2026-11-20.md) · [renderer 下界假设](opt-0018-renderer-floor-2026-11-20.md) · [启动期峰值](opt-0018-startup-peak-bottleneck-2026-11-20.md) · [拖动峰值时刻](opt-0018-peak-timing-2026-11-20.md)

## 混合分支交接和勘误

`feat/playback-drag-stutter@1143c81` 的工作树快照为 `6d56f5b`。该快照包含[播放拖动交接文档](../changes/optimizations/OPT-0020-handoff-playback-drag.md)、[拖动复现](OPT0020-drag-memory-replication-2026-11-21.md)、[口径勘误](OPT0021-opt0018-verdict-2026-11-21.md)、[交付配置比选](OPT0022-opt0018-deliverable-best-2026-11-21.md)和[完整核对报告](OPT0023-opt0018-full-verification-2026-11-21.md)。

[带 11 月 21 日勘误的 R2 报告](opt-0018-drag-memory-r2-diag-2026-11-18.md)沿用原路径。此前快照 `32c84a2` 中的不同版本另存为[R2 报告旧稿](archive/opt-0017-0019/opt-0018-drag-memory-r2-diag-mixed-stash.md.txt)，便于按版本追溯结论。

`32c84a2^3` 另存四份当时未提交的资料。[十档视图验证](opt-0018-all-views-2026-11-20.md) · [视图对照](opt-0018-view-comparison-2026-11-20.md) · [诊断工具指南](opt-0018-bench-toolkit-guide.md) · [历史交付记录](opt-0018-final-delivery-2026-11-20.md)
