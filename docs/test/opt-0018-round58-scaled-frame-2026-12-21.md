---
doc_id: "TEST-OPT-0018-ROUND58-2026-12-21"
title: "OPT-0018 第 58 轮缩放 JPEG 帧配额"
doc_type: "test"
status: "done"
owner_agent: "lead"
version_scope: "project"
created: "2026-12-21"
updated: "2026-12-21"
source_documents:
  - "docs/test/opt-0018-round57-index-overlap-2026-12-21.md"
  - "src-tauri/src/audio/cover_pixels.rs"
  - "src-tauri/src/audio/cover_pixels/playlist_resize.rs"
---

# OPT-0018 第 58 轮缩放 JPEG 帧配额

第 57 轮第 10 站 9375 px JPEG 使用顺序缩放 IDCT 解出约 1172 px 中间图，原本按原图独占 12 MiB 帧配额。实验让 jpeg-decoder 在通过格式、尺寸、顺序编码与超大图安全检查后按协商宽高乘 3 计费，失败释放后回退前重申请整帧。保留 WIC、Lanczos3、压缩质量、原图路径与所有像素上限。

候选包 SHA-256 为 7D75052BF04795763747085767948723B918B8ED5D2533FBBBFDB1E1448088A9。网易-我喜欢播放，2560 × 1440、320 Hz、14 列，R6 ShiftTargets 冷缓存，前 3 后 15 秒，42 站两场均有效。

|模式|组峰值 MB|主程序峰值 MB|点击 ms|首圈中位 ms|第 4 站 ms|第 10 站 ms|CPU 代理峰值 %|
|---|---:|---:|---:|---:|---:|---:|---:|
|低内存|299.57|50.36|239|347|503|525|26.09|
|普通|276.55|36.04|257|386.5|533|488|26.77|

低内存峰值时渲染 / GPU / 主程序为 147.71 / 59.29 / 50.36 MB，余量仅 0.43 MB。第 10 站改善不一致，最慢时间两场都高于上一轮，放松独占没有形成稳定收益。撤回候选及专用测试改动，未将其用于长测。原始数据和候选在 .local-handoff/opt-0018-demand/drag-500mb/round58。
