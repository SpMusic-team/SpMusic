---
name: dev-workflow
description: SpMusic 日常开发任务的端到端执行流程。凡涉及代码修改、功能开发、Bug 修复、样式或动效调整、重构、配置或文档变更的开发任务，均须激活并按本流程执行（含远端同步、构建运行桌面程序、视觉截图/GIF 验收与本地提交）。
---

# SpMusic 开发流程

执行指定开发任务时，按以下顺序完整走完闭环。仅涉及纯文档或规范文件（如 `docs/`、`.agents/`、`AGENTS.md`、`GIT_WORKFLOW.md` 等，不改动任何应用源码与资源）的任务，可跳过第 3、4 步的桌面构建运行与界面采集，其余步骤仍须执行。

## 1. 任务开始前：检查并同步远端代码

1. 查看当前分支与工作区状态：
   - `git branch -vv`
   - `git status --short`
   - 确认当前位于 `develop` 或对应的 `feature/*` 分支（不要误在未启用的 `main` 分支开发）。
2. 拉取远端最新提交信息并检查是否有更新：
   - `git fetch origin`
   - `git log HEAD..@{u} --oneline`（若未设置上游分支，则对比 `origin/develop`）
3. 若远端有可拉取的提交：
   - 先保护工作区已有未提交改动，严禁执行 `git reset --hard` 或覆盖无关修改。
   - 在安全前提下执行合并（优先 `git merge --ff-only @{u}`，有分叉时用 `git merge @{u}`），再基于最新代码开始本次任务。
   - 若发生冲突，按 [GIT_WORKFLOW.md](../../../GIT_WORKFLOW.md) 第 6 节核对双方改动、手工解决并验证后再继续。

## 2. 开发与快速质量门禁

1. 完成任务改动，保留工作区中属于其他任务的未提交修改。
2. 在触发耗时的 Tauri 构建前，先按改动范围运行快速检查（详见 [AGENTS.md](../../../AGENTS.md)）：
   - 前端改动：`npm run lint`、`npm test`、`npm run build`（涉及界面交互时补跑相关 `npm run test:browser -- <文件>`）
   - Rust 后端改动：`npm run test:rust`（或相关 `cargo test`）
   - 文档改动：`npm run docs:check`（文档工作台改动加 `npm run docs:test`）
3. 修复本次改动引入的全部报错后再进入下一步。

## 3. 构建并运行桌面程序（纯文档/规范改动可跳过）

1. 构建可运行的 release 桌面程序（跳过安装包打包以缩短耗时）：
   ```bash
   npm run tauri -- build --no-bundle
   ```
2. 启动前检查并关闭旧的 SpMusic 桌面进程（本项目启用了 `tauri-plugin-single-instance`，未关闭旧实例会导致新启动命令仅唤起旧窗口，Windows 下还会占用二进制文件）。
3. 运行构建后的桌面程序：
   - Linux：`./src-tauri/target/release/app`
   - Windows（PowerShell）：`.\src-tauri\target\release\app.exe`
4. 确认程序正常启动、窗口可见、本次改动实际生效，且无崩溃、白屏或异常控制台报错。
5. 验收与视觉采集完成后，关闭本次测试启动的桌面进程，避免残留后台进程影响后续构建。

## 4. 视觉变更交付：截图与 GIF（按改动触发）

- **外观改动**（布局、配色、主题、图标、排版、组件样式等）：对运行中的打包桌面程序采集改动后的清晰截图，并在最终回复中展示，注明对应页面/状态/主题。
- **动效或动画改动**（过渡动画、展开收起、微交互、播放动效等）：对运行中的打包桌面程序录制并生成 `.gif`（建议 2~5 秒、15~24 fps、聚焦改动区域），并在最终回复中展示。
- **文件存放**：所有临时截图、原始帧和 GIF 统一输出到 `.local-handoff/`（已在 `.gitignore` 中忽略）或当前会话产物目录；**严禁提交到 Git 仓库**。
- **环境兜底**：若当前运行环境缺少图形界面或录屏/GIF 编码工具（例如缺少 `ffmpeg` 时，可尝试多帧截图合成 GIF），必须如实报告具体限制和已完成的验证，严禁伪造图片或隐瞒未验证项。

## 5. 收尾：本地提交（不推送远端）

必须在检查通过、桌面程序运行验收及视觉采集完成后再提交：

1. 仅暂存本任务修改的文件或改动块，不混入工作区其他未提交改动，也不得包含 `.local-handoff/` 或构建/日志产物。
2. 提交前核对暂存内容：
   - `git status --short`
   - `git diff --cached --stat`
3. 按 [GIT_WORKFLOW.md](../../../GIT_WORKFLOW.md) 第 5 节的 Conventional Commits 规范执行本地提交：
   - 格式：`<type>(<scope>): <subject>`（简体中文祈使句，末尾不加句号）
   - 示例：`git commit -m "feat(player): 调整控制栏按钮间距"`
4. **仅执行本地 `git commit`，默认不执行 `git push`**；仅当用户在当前任务中明确要求推送时才推送到远端。
