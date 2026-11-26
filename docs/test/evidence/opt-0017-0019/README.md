---
doc_id: "TEST-OPT-0017-0019-EVIDENCE"
title: "列表与播放页性能测试证据"
doc_type: "test"
status: "active"
owner_agent: "lead"
version_scope: "project"
created: "2026-11-26"
updated: "2026-11-27"
source_documents:
  - "../../opt-0018-0019-integration-2026-11-26.md"
  - "../../opt-0018-independent-list-2026-11-25.md"
  - "fix/opt-0017-decode-permits-regression@e8aade2"
  - "fix/opt-0018-playlist-drag-memory@700104b"
  - "feat/playback-drag-stutter@1143c81"
---

# 列表与播放页性能测试证据

> 归档口径：原适用范围：OPT-0017 / OPT-0018 / OPT-0019 Windows 桌面归档。

归档保留与整合报告、早期实验和独立播放分支对应的测量。历史配置、探针和候选结论适用于各自记录的构建及输入条件。当前交付选择见[整合测试报告](../../opt-0018-0019-integration-2026-11-26.md)。

| 档案 | 内容 | 入口 |
| --- | --- | --- |
| [native-runs.zip](native-runs.zip) | 207 项近期证据，包括独立列表、LOW、低端、集成宽度、播放探针和未通过对照 | `private-loading-evidence/`、`spmusic-opt0018-r2-diag/bench-codex-integrated/manifest.json` |
| [historical-data.zip](historical-data.zip) | 669 项历史测量和摘要，包含 DS 播放分支的宽度、画布、预取、快速手势实验，以及旧列表档位和候选对照 | `spm-opt0017-runs/<run>/evidence/`、`private-loading-evidence/`、`spmusic-opt0018-r2-diag/` |
| [historical-tools.tar.gz](historical-tools.tar.gz) | 播放独立分支 `e8aade2` 的 `tools/opt-0017-drag-memory` 完整 Git 快照 | `e8aade2/tools/opt-0017-drag-memory/` |
| [diagnostic-tools.zip](diagnostic-tools.zip) | 32 项调试、测量、对照工具或历史测试源码，包括未纳入产品的候选 | `external-tools/` |
| [manifest.json](manifest.json) | 档案 SHA-256、有清单的条目原始及归档 SHA-256、脱敏数量 | 使用校验值核对归档 |

近期证据常用入口均位于 `native-runs.zip` 的 `private-loading-evidence/`。

- `strategy1126-ab.json`、`strategy1126-ba.json` 和 `strategy1126-{normal,lowend}-{a,b}/` 保存低端设备模式对照。
- `integrated-list1126-ab.json` 和 `integrated-list1126-w{4,6}-b/` 保存集成包的 4/6 槽对照。
- `policy1126-ab.json`、`policy1126-ba.json`、`policy1126-readback.jsonl` 和四臂原生回读保存列表 LOW 对照。
- `codex1125-l0-a.json`、`codex1125-l2-a.json` 和对应原生手势目录保存默认档与密集档对照。
- `library1126-{ab,ba}.json` 和 `prefetch1126-*/` 保存离屏预取试验与发布者归因。
- `pbench-integration-inspect-before/gesture-report.json` 和 `pbench-integration-sequential-inspect/gesture-report.json` 保存合并前后指针捕获丢失的诊断。`pbench-integrated-ready-inconclusive.json` 记录未形成同等切歌负载的对照。

JSON 与 JSONL 中的本机绝对路径、URL 和曲目文本字段经过脱敏，文本日志中的路径行也作了脱敏。工作集 CSV 保留采样字节数、时间和进程角色。音频、歌单输入、封面、可执行文件、浏览器用户目录及未经过筛选的日志留在原始本机目录。历史独立播放记录中已有汇总的轮次保留对应 CSV 与轨迹，其余轮次保留可找到的启动元数据。历史分析脚本含原机器路径约定，重跑时需提供自己的等价环境。

归档时检查 ZIP CRC 与每条入档 SHA-256，并从包内数据重新汇总低端和解码槽对照。早期文档引用的本机目录可用于查找这次归档以外的素材。
