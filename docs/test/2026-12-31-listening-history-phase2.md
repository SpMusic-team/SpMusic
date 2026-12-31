---
doc_id: "TEST-LISTENING-HISTORY-PHASE2"
title: "逐次播放历史第二阶段验证"
doc_type: "test"
status: "done"
owner_agent: "lead"
version_scope: "project"
created: "2026-12-31"
updated: "2026-12-31"
source_documents:
  - "docs/test/2026-12-31-listening-history-phase1.md"
  - "docs/architecture/listening-history-technical-design.md"
  - "src/features/player/model/recentlyPlayed.ts"
  - "src/features/player/services/listeningHistory.ts"
  - "src-tauri/src/listening_history.rs"
---

# 逐次播放历史第二阶段验证

## 先验证采集

接库前通过 21 项相关模型用例。用第一阶段的真实播放事件回放修正后的前端采集器，拖动场景按已知的命令成功回执重新建立进度基准。实听按墙钟计算，达标百分比按有效媒体进度计算。各场景均只达标一次。

| 场景 | 实听毫秒 | 参考毫秒 |
| --- | ---: | ---: |
| 拖动后 | 4527.8 | 4547.6 |
| 0.5 倍速 | 7694.1 | 7717.1 |
| 1 倍速 | 7618.3 | 7656.0 |
| 2 倍速 | 7739.8 | 7772.2 |

保留前端采集，Rust 负责异步持久化与查询。上述结果是样本回放，不能覆盖所有设备上的事件延迟。

## 接库后

- 独立应用标识和数据目录下运行 Tauri 发布构建，播放 18 秒静音 WAV，拖至 3.5 秒、切到 2 倍速后暂停。查询得到一轮、实听 8418 毫秒、达标一次。关闭后记录保留，全部清除后明细、时长、次数归零。原始输出在本机 `.local-handoff/history-p2/native-report.json`。
- Rust 的两个 listening_history 测试覆盖重开数据库、重复和过期提交、停用、跨日裁剪、分页、指定曲目清除、事务回滚。Windows 直接启动测试程序报 0xc0000139。在本地副本旁附加项目 build.rs 中的 Common Controls v6 清单后运行同一测试程序通过。
- `npm run test:browser -- src/features/player/components/listeningHistory.browser.test.mjs` 在 Edge 中使用模拟命令验证开关、跨年拆分、流媒体排除、查询、取消与确认清除、保存重试和失败后清空。模拟用例不代替原生写库验证。

## 限制

默认关闭，从开启后的下一轮开始记录。正常播放约每 15 秒提交，暂停、切歌、达标及窗口隐藏时尝试提前提交。异常退出可能丢失未提交的尾段。未从旧统计反推明细。

旧用例 recentlyPlayedAcceptance.browser.test.mjs 第 151 行期望重播后最近播放列表为 a、b，实测为 b、a。未修改的 435d554 同样失败。按最近播放排序时原逻辑跳过更新，本阶段保留该行为与测试断言。逐次历史在这一判断之前独立采集。
