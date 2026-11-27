---
doc_id: "TEST-EXTERNAL-ARTIFACT-CLEANUP-2026-11-27"
title: "项目外协作资料归档与磁盘清理"
doc_type: "test"
status: "done"
owner_agent: "lead"
version_scope: "project"
created: "2026-11-27"
updated: "2026-11-27"
source_documents:
  - "user request: 将项目外协作产生的有用文件移入项目，无用文件删除"
  - "docs/test/opt-0017-0019-archive.md"
---

# 项目外协作资料归档与磁盘清理

本次收回 D 盘根目录中的 SpMusic / spm 实验目录、临时 CDP 浏览器目录，以及 C 盘相关临时文件、实验浏览器配置、Playwright 工具和历史动效取证。先保存源码、未提交差异与证据，再清理原位置；没有把历史实验候选自动合入当前产品代码。

## 结果

- 清理 798 个原目录或零散文件位置，失败 0 项。截图中的 D 盘实验目录均已处理。
- 保存 50,714 份原文件记录，按 SHA-256 去重为 6,132 个内容对象；核心压缩包约 153.41 MiB。
- 保存 36 个外部 Git 工作树的 HEAD 恢复引用、工作区补丁和暂存区补丁，其中 33 个工作树存在未提交内容。另将一个缺少 HEAD 的残留测试仓库原始 Git 目录压缩留存。
- 另提供 166 份可直接浏览的工具、实验结论与零散记录；Playwright 工具环境的 185 个文件已复制并逐文件比对哈希。
- C 盘可用空间净增加 124,833,959,936 字节，D 盘净增加 51,291,344,896 字节，合计约 **164.03 GiB**。这是清理前后盘面读数的净变化，包含同期系统活动。

主工作区原有未提交状态在清理前后相同。剩余注册的 21 个 Git 工作树均位于项目内。正常播放器用户数据、正在运行的播放器、其他软件及 Codex / DSH 共享运行环境未纳入删除范围。

## 资料位置与恢复

资料保存在项目内 `.local-handoff/external-cleanup-2026-11-27/`，受已有忽略规则保护，未将大批历史实验资料加入源码提交。

- [归档说明与恢复用法](../../.local-handoff/external-cleanup-2026-11-27/README.txt)
- [逐文件原路径、哈希与压缩包映射](../../.local-handoff/external-cleanup-2026-11-27/retained-manifest.json)
- [Git 工作树快照与恢复引用](../../.local-handoff/external-cleanup-2026-11-27/git-snapshots.json)
- [逐路径清理结果](../../.local-handoff/external-cleanup-2026-11-27/cleanup-results.json)
- [汇总与空间读数](../../.local-handoff/external-cleanup-2026-11-27/summary.json)

`retained/` 可直接浏览关键文件，`retained-content.zip` 保存全部归档内容。`restore.py` 支持按原路径片段查找、校验并恢复到项目内，拒绝覆盖已有文件。历史脚本中的绝对路径按当时环境保留，重新运行实验时需使用恢复后的目录。

## 工具路径

Playwright 已迁至 `.local-handoff/external-cleanup-2026-11-27/toolchains/spmusic-playwright/`，用户环境变量 `SPMUSIC_PLAYWRIGHT` 同步指向项目内模块。原 `C:\Users\winkeses\.spmusic-playwright` 只保留兼容 junction，使已打开的终端继续可用；文件实际位于项目内，没有在 C 盘保留独立副本。

## 校验

- 压缩包内每个内容对象均验证 SHA-256，并在删除原文件前再次核对源文件哈希。
- 36 个 Git 恢复引用均与记录的原 HEAD 一致；残留仓库压缩包通过 CRC 检查。
- 所有计划清理的原位置已清空，工具兼容 junction 单独登记；删除前检查运行进程并先移除目录连接，未跟随外部工作树的 `node_modules` 连接删除主项目依赖。
- `npm run lint` 通过。
- `albumSongCardMetadata.test.mjs` 的 6 项测试通过。
- 迁移后的 Playwright 可加载；继承旧路径的终端也通过兼容连接加载成功。

归档内另保留了 `status-before.bin`、`leave-supplemental.json` 和 `restore-smoke-check/` 这几份本次盘点/恢复自检产生的小文件。末尾清理它们时被执行工具的自动审批策略拦截，未提供具体原因，因此没有继续尝试删除。这不影响上表中 798 个项目外原位置的清理结果。
