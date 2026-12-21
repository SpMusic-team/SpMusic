---
doc_id: "TEST-OPT-0018-ROUND59-2026-12-21"
title: "OPT-0018 第 59 轮单项 IPC 与源索引重叠"
doc_type: "test"
status: "done"
owner_agent: "lead"
version_scope: "project"
created: "2026-12-21"
updated: "2026-12-21"
source_documents:
  - "docs/test/opt-0018-round57-index-overlap-2026-12-21.md"
  - "docs/test/opt-0018-round58-scaled-frame-2026-12-21.md"
---

# OPT-0018 第 59 轮单项 IPC 与源索引重叠

撤回第 58 轮后，以第 57 轮为基线再移除第 56 轮的双项 IPC 及其新增契约，保留索引写入与单写者重叠。重新构建前端与隔离 release，SHA-256 为 90DC54739D53DAC58D53415B163999AFB8E35E0EBEA5AFFF66EAEE9C18BC1273。

网易-我喜欢播放，2560 × 1440、320 Hz、14 列，R6 ShiftTargets 冷缓存，前 3 后 15 秒，42 站两场均有效。低内存 / 普通组峰值 281.92 / 292.41 MB，主程序峰值 39.07 / 35.70 MB，点击 237 / 231 ms，首圈中位 379.5 / 382.5 ms，最慢 559 / 522 ms，超 500 ms 站数 2 / 4，CPU 代理峰值 27.72% / 26.48%。移动无超过 50 ms 的帧。

第 57 轮同长度双项短测只有 2 站超时限，本次两场合计 6 站。当前单项版本没有显示速度优势。保留它作为下一轮隔离磁盘写入改动的对照，原始记录在 .local-handoff/opt-0018-demand/drag-500mb/round59。
