# SpMusic 开发规范

SpMusic 是本地优先的桌面音乐播放器，前端为 React / TypeScript，后端为 Tauri / Rust。默认用简体中文交流。

本地 Windows 终端默认使用 PowerShell（pwsh）。首条命令就按 PowerShell 语法编写，如用 `$env:NAME = 'value'` 设置环境变量，用 `rg` 搜索。只有工具明确要求其他 shell 时才切换。

- 执行开发任务时，必须读取并遵循 [开发流程技能](.agents/skills/dev-workflow/SKILL.md)（任务前拉取合并远端更新，任务后按需构建运行桌面程序、附外观截图或动效 GIF 并完成本地提交，不自动推送）。
- 保留工作区已有改动。只暂存本任务的文件或改动块。[Git 流程](GIT_WORKFLOW.md)
- 前端通过已注册的 Tauri command / event 使用系统能力。新能力、持久化结构或不兼容的跨层契约变化，先在 [架构文档](docs/architecture/index.md) 说明。兼容性修正可随代码、测试更新契约。
- 修复根因，明确报告错误和验证限制。新依赖、权限或外部服务应有具体必要性。
- 先查相关源码、测试和相邻文档。历史实验在需要复现时查阅，产物放到项目内忽略的 `.local-handoff/`。检查成功只报告结果，失败时先看相关错误。
- 按改动验证。前端用 `npm run lint`、`npm test` 和相关用例，影响构建或类型时加 `npm run build`。Rust 用 `npm run test:rust` 或相关 cargo 测试。文档用 `npm run docs:check` 检查改动，工作台改动加 `npm run docs:test`。浏览器测试用 `npm run test:browser -- <文件>`。可直接运行本地检查并修复本次改动引入的失败。
- 写文档时读 [元数据与任务卡约定](docs/decisions/2026-07-09-document-metadata-standard.md)。判断当前能力查源码和 [实现索引](docs/implementation/index.md)。`docs/corpus/` 保存外部研究证据。
