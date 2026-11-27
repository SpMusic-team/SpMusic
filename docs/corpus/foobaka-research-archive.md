---
doc_id: "ARCH-FOOBAKA-RESEARCH-ARCHIVE"
title: "foobar2000 与 foobaka 逆向研究归档"
doc_type: "index"
status: "active"
owner_agent: "lead"
version_scope: "corpus"
created: "2026-11-26"
updated: "2026-11-27"
source_documents:
  - "recover/foobaka-research-2026-11-15@c20ff0c27b0c907655a83039b8405be86c7af70a"
  - "docs/corpus/foobar2000-research.md"
---

# foobar2000 与 foobaka 逆向研究归档

> 归档口径：原适用范围：2026-11-15 研究分支文档同步。

本索引收录从研究分支 `recover/foobaka-research-2026-11-15` 提交 `c20ff0c` 同步的 14 个文本文件。原报告中的版本、摘要、观测数据和实施状态都以该研究快照为准。研究分支仍可查阅原始正文及对应实现。`develop` 保留自己的后续分期研究，相关介绍和索引见 [foobar2000 研究](./foobar2000-research.md) 与 [证据索引](./foobar2000-evidence-index.md)。

## 同步内容

| 内容 | 文档 |
| --- | --- |
| 研究交接与候选进展 | [交接清单](../architecture/foobaka-handover.md)、[发现与候选](../architecture/foobaka-findings-backlog.md) |
| 核心机制与版本演进 | [官方核心机制](./foobar2000-core-mechanisms.md)、[2.26 研究](./foobar2000-2-26-research.md) |
| 改版差异 | [与同版本原版的差异](./foobaka-delta-from-vanilla.md)、[综合对照研究](./foobar2000-foobaka-comparative-research.md) |
| 研究分支的契约资料 | [降级与失效隔离](../architecture/degradation-and-failure-isolation.md)、[PCM 精度](../architecture/pcm-precision-contract.md)、[重采样选项](../architecture/resampler-options.md)、[分轨身份](../architecture/subsong-identity-contract.md) |
| 实验记录 | [逐轮对照](./foobar2000-foobaka-comparison.md)、[工具能力实测](./foobar2000-foobaka-ds-capabilities.md) |
| 样本与静态证据 | [样本盘点](../../.rea-analysis/foobaka-sample-inventory.md)、[首批定点分析](../../.rea-analysis/foobaka-reverse-findings-01.md) |

## 证据范围

归档包含报告内的样本大小、版本、SHA-256、实验数据表及已有证据定位信息。归档时将个人目录和曲库示例改为相对路径或占位名，样本哈希和测量值照原记录保存。报告内的研究分支实现记录须随来源版本解读，本次同步范围限于上表文档。

| 研究数据 | 条目 | 归档处理 | 归档文件 SHA-256 |
| --- | ---: | --- | --- |
| [样本文件清单](../test/evidence/foobaka-research/foobaka-manifest.csv) | 1,202 | 相对路径、字节数、文件 SHA-256 和修改时间保持原值 | `1e1f1b2735fd38e9d2db92334bd67e7ef543281438b3c2497a29b91539c81678` |
| [从安装日志导出的文件清单](../test/evidence/foobaka-research/foobaka-installed-from-log.csv) | 320 | 16 条安装临时路径使用占位名，保留文件名、顺序、重复项和原始大小字段，其中 14 条原始大小为空 | `379c441e8fa70c69798f8dbc56fded9b5bca6a037d4da14a9c18657b6b3c6f07` |

两份清单的原件、截图、主题转码副本、接缝音频夹具与隔离样本备份仍在原机的 `.rea-analysis/`。第三方安装包、解包目录、运行状态和应用实现均未纳入本次文档同步。
