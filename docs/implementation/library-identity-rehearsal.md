---
doc_id: "IMPL-LIBRARY-IDENTITY-REHEARSAL"
title: "P0.1 媒体库备份与歌曲身份迁移演练"
doc_type: "implementation"
status: "active"
owner_agent: "lead"
version_scope: "project"
created: "2027-01-01"
updated: "2027-01-01"
source_documents:
  - "docs/architecture/song-identity.md"
  - "src-tauri/src/library_catalog/mod.rs"
  - "src-tauri/src/library_catalog/shadow.rs"
  - "src/features/player/model/libraryRehearsal.ts"
---

# P0.1 媒体库备份与歌曲身份迁移演练

## 操作与数据边界

在主窗口打开「设置 → 媒体库 → 备份并演练歌曲迁移」。暂停播放、扫描和编辑，选择私人目录。每次创建独立的 SpMusic-时间戳 目录。取消目录选择不落盘。只有全部检查成功后才将 .partial 目录改为最终名称。失败或中断留下的 .partial 可能含私人数据，不能用于恢复。重新运行会从头生成另一份副本。

副本包含明文路径、可能带签名的流地址和历史，需自行保管。清空应用历史不会删除用户导出的副本。音乐文件、封面缓存、其他应用设置及登录凭据存储不在备份范围内。没有自动导出、覆盖原库、回写旧注册表、合并歌曲或修改标签的流程。

## 文件与核对

| 文件 | 用途 |
|---|---|
| library-folders.v1.json、library-playlists.v1.json、library-streams.v1.json | 存在时按原始字节保存。使用原注册表校验逻辑。旧歌单校验跳过自动补写登记时间。发布前对照源文件摘要 |
| storage.json | P0.2 起保存十二个键的字符串原文，覆盖自建歌单、歌单别名、入库时间、评分、最常、最近、书签、队列、手动排序、长音轨进度、会话及位置。缺失记 null，访问失败终止。演练返回后前端检查键值是否变化 |
| history.sqlite3 | 源库存在时在只读事务中调用 SQLite 在线备份，包含已提交的 WAL 数据，核对轮次数、分段总毫秒数、完整性和外键 |
| shadow.sqlite3 | 仅用于演练的 SQLite 库。songs 为候选路径字典，records 保留域、原顺序、负载和关联，candidates 保存可能的旧键，baseline 按原统计规则去重。重新打开数据库并逐项对照备份中的存储记录和歌单曲目 |
| report.json | 格式版本、应用版本、各文件 BLAKE3 摘要、缺失来源、各域条数、扫描失败根数、评分关联情况及统计总量 |

songs 包含历史路径、流引用及缺失路径，不能当作当前可播放歌曲数。matchedRatings 只计算本次所选目录扫描中旧 ID 唯一匹配的评分记录，不能排除同路径换歌。candidateRatings 是 unresolvedRatings 的子集，表示只有路径推算证据。未识别的评分完整保留。playCount 按规范化路径取最近记录，同一时刻取较大值，历史轮次单独计数。

## 恢复演练与后续限制

[隔离测试](../../src-tauri/src/library_catalog/tests.rs) 用临时目录构造旧版选择、歌单、评分和带 WAL 的历史库。将导出的旧注册表、历史库和 storage.json 重新作为输入，验证重复处理的统计、顺序和原始字节。用损坏数据、未来版本、部分目录和被篡改的演练行验证失败边界。大样本用例可显式运行 `cargo test --manifest-path src-tauri/Cargo.toml --lib library_catalog::tests::large_baseline -- --ignored --nocapture`，仅测模拟统计记录的导出与校验。

各存储域分别取快照，没有跨窗口、跨存储的全局写入冻结。演练 ID 每次重新生成，演练成功仅证明本次副本通过已实现的检查。选择[正式启用永久歌曲 ID](./library-identity.md)时才将新增路径的映射写入正式库，已有身份继续沿用。
