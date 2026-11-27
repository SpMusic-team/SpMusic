---
name: shadcn
description: 新增、升级或排查 shadcn UI 原语、注册表或预设。普通业务逻辑、文案和局部样式调整直接参考项目源码。
user-invocable: false
---

# shadcn/ui

- 先看 `components.json` 和 `src/components/ui`。SpMusic 使用 Base UI，沿用现有组件、语义样式与可访问性约定。
- 修改组件组合时按需查 [组合](rules/composition.md)、[表单](rules/forms.md)、[样式](rules/styling.md)、[图标](rules/icons.md) 或 [Base UI 与 Radix 的差异](rules/base-vs-radix.md)。
- 添加或升级组件时，使用项目安装的 CLI 核对注册表和差异。涉及上游 API 时，查与该版本匹配的文档。注册表存在多个合理来源且会影响结果时，再确认来源。
- 预设、注册表、初始化或升级的细节见 [工作流参考](workflows.md)。聊天界面才读 [聊天组件](rules/chat.md)。
