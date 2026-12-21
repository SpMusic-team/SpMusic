---
doc_id: "TEST-OPT-0018-ROUND55-2026-12-21"
title: "OPT-0018 第 55 轮流式 PNG 帧预算对照"
doc_type: "test"
status: "done"
owner_agent: "lead"
version_scope: "project"
created: "2026-12-21"
updated: "2026-12-21"
source_documents:
  - "docs/test/opt-0018-round54-sync-hit-2026-12-21.md"
  - "src-tauri/src/audio/cover_pixels.rs"
---

# OPT-0018 第 55 轮流式 PNG 帧预算对照

[第 22 轮](./opt-0018-round22-cold-decode-profiling-and-wic-ablation-2026-12-15.md)同时修改了 WIC 和 PNG。此次仅让流式 PNG 按中间图、行缓冲及压缩输入之和与原始帧大小的较小者申请预算，回退时重新申请整帧。保持解码算法、动画、并发与播放路径。旧包为第 54 轮 fast/a，新包 SHA-256 为 5F60070FDBA161EAB6FCE8AF28ED13C6F3AC6A439FB41DE82C90CC6CE21B060F。

网易-我喜欢播放中，2560 × 1440、320 Hz、14 列，R6 ShiftTargets 冷缓存，前 3 后 15 秒。以下为按顺序运行的 3 圈 42 站筛选，均有效。峰值为十进制 MB，进程组与主程序各取自己的峰值，CPU 为代理值。

|模式与包|组峰值|主程序峰值|点击 ms|首圈中位 ms|最慢 ms|超 500 ms 站数|CPU 峰值 %|
|---|---:|---:|---:|---:|---:|---:|---:|
|低内存新|281.91|37.04|235|470.5|540|5|28.57|
|低内存旧|277.36|50.57|310|428|543|2|27.18|
|普通旧|268.85|39.62|235|426|520|4|29.75|
|普通新|281.31|42.83|235|439|547|1|28.00|

普通模式超时限站数减少，但最慢一站增加 27 ms。两组首圈中位和进程组峰值都上升，收益不稳定，撤回。保留候选与原始测量在 .local-handoff/opt-0018-demand/drag-500mb/round55。短测不能替代 280 站验收。
