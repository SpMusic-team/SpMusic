---
doc_id: "README"
title: "SpMusic"
doc_type: "index"
status: "active"
owner_agent: "lead"
version_scope: "project"
created: "2026-07-08"
updated: "2026-11-27"
source_documents:
  - "docs/requirements.md"
  - "docs/roadmap.md"
  - "docs/sprint-plan.md"
  - "docs/release-plan.md"
  - "docs/tasks/sp-010-readme-current-capabilities-and-limits.md"
  - "docs/decisions/2026-07-24-v0-1-real-audio-scope.md"
  - "docs/decisions/2026-07-27-v0-1-implemented-capabilities-boundary.md"
  - "docs/decisions/2026-07-27-v0-1-local-m3u8-temporary-queue.md"
  - "docs/audio-compatibility/format-capability-matrix.md"
  - "docs/implementation/real-audio-backend.md"
  - "package.json"
  - "src-tauri/Cargo.toml"
  - "src-tauri/tauri.conf.json"
  - "tools/docs-manager/server.mjs"
  - "src/features/player/components/PlayerShell.tsx"
  - "src/features/player/hooks/useAudioPlayer.ts"
  - "src/features/player/hooks/useLibraryArtwork.ts"
  - "src-tauri/src/library_folders.rs"
  - "src-tauri/src/library_playlists.rs"
  - "user request: 区分音乐文件夹曲库与播放列表，持久化 M3U8 并独立加载封面"
---
# SpMusic

SpMusic 是一个本地优先的桌面音乐播放器项目，目标是构建轻量、稳定、可维护、体验良好的本地音乐播放与管理工具。项目使用 Tauri + Rust + React + TypeScript + Vite，播放器界面基于 shadcn/ui 与 Tailwind CSS 构建。

项目不提供在线音乐平台、在线曲库搜索、内容推荐或版权音乐服务；核心价值是播放和管理用户自有的本地音频内容。

## 模块架构

![SpMusic 模块架构](docs/architecture/spmusic-architecture.png)

- 交互式架构图（深 / 浅主题切换、缩放、搜索、关系追踪、PNG/SVG 导出）：[spmusic-architecture.html](docs/architecture/spmusic-architecture.html)
- 图规范文件（Archify JSON）：[spmusic-architecture.json](docs/architecture/spmusic-architecture.json)

## 当前能力

SpMusic 支持本地音频播放与输出设备切换，提供音乐文件夹扫描、曲库分类、播放列表、队列、歌曲评级、封面、歌词及外观定制。系统能力通过 Tauri 后端提供。各功能的行为和验证证据见 [实现索引](docs/implementation/index.md)、[测试记录](docs/test/index.md) 和 [格式能力矩阵](docs/audio-compatibility/format-capability-matrix.md)。

开发测试、真实设备验证和正式发布分别记录。2026 年早期 Sprint 和发布计划是历史快照，详见 [文档总索引](docs/README.md)。

## 本地开发

本地命令示例使用 Windows PowerShell（pwsh）。

安装依赖：

```powershell
npm install
```

启动前端开发服务器：

```powershell
npm run dev
```

启动 Tauri 桌面应用：

```powershell
npm run tauri dev
```

执行代码检查：

```powershell
npm run lint
```

构建前端产物：

```powershell
npm run build
```

预览前端构建结果：

```powershell
npm run preview
```

构建 Tauri 桌面制品：

```powershell
npm run tauri build
```

需要同时交付播放器和本地 CLI 时，运行 `npm run build:desktop`，从 `src-tauri/target/release/` 一起取出 `app.exe` 和 `spm.exe`。见 [Dot 本地操作和隔离验收](docs/architecture/ai-control-cli-and-mcp.md#dot-本地操作)。

后端（Rust）检查与测试：

```powershell
cd src-tauri
cargo fmt -- --check
cargo check
cargo test
```

音频语料生成与验证（FFmpeg 仅用于生成 CC0 测试语料，不进入应用运行时）：

```powershell
node tools/audio-compatibility/generate-fixtures.mjs generate
node tools/audio-compatibility/generate-fixtures.mjs verify
node tools/audio-compatibility/generate-fixtures.mjs self-check
```

## 本地文档工作台

开发模式启动：

```powershell
npm run docs
```

浏览器访问 `http://127.0.0.1:4175`。可通过环境变量 `DOCS_MANAGER_PORT` 修改端口。

构建并运行独立产物：

```powershell
npm run docs:build
npm run docs:start
```

执行文档服务的边界测试：

```powershell
npm run docs:test
```

工作台索引 `docs/`、根说明文件和项目技能。实验归档请直接打开归档中的 README。列表和数量由工作台动态计算。保存使用内容版本检查，避免覆盖外部编辑器的修改。

常用验证命令：

| 改动 | 命令 |
| --- | --- |
| 前端单元测试 | `npm test`，也可用 `npm test -- src/...test.mjs` |
| 浏览器测试 | 启动 `npm run dev`，设置 `SPMUSIC_PLAYWRIGHT` 指向已安装的 Playwright 模块，运行 `npm run test:browser -- src/...browser.test.mjs` |
| Rust 单元测试 | `npm run test:rust` |
| 文档 | `npm run docs:check -- docs/文件.md`，省略文件会检查全部正式文档 |

浏览器截图默认保存在 `.local-handoff/test-output/`。可用 `SPMUSIC_TEST_ORIGIN` 指定测试用 Vite 地址。

## 文档入口

全量索引见 [docs/README.md](docs/README.md)，那里按目录列出全部文档与「想做什么该读哪篇」。

- [总体架构](docs/architecture/overall-architecture.md)
- [真实音频播放架构](docs/architecture/real-audio-playback.md)
- [播放列表曲目标签摘要契约](docs/architecture/playlist-track-summaries.md)
- [播放列表时长缓存契约](docs/architecture/playlist-duration-cache.md)
- [播放器界面 UI 规格](docs/ui/player-shell.md)
- [前端架构实现说明](docs/implementation/frontend-architecture.md)
- [真实音频后端实现说明](docs/implementation/real-audio-backend.md)
- [音频格式能力矩阵](docs/audio-compatibility/format-capability-matrix.md)
- [解码兼容性基线](docs/audio-compatibility/decoder-baseline.md)
- [v0.1 历史需求](docs/requirements/v0-1-foundation.md)（部分内容已被 2026-07 范围决策覆盖）
- [v0.2 播放列表 UI 候选需求](docs/requirements/v0-2-playlist-ui-prototype.md)
- [变更记录](docs/changes/index.md)（bug 与优化记录）
- [需求索引](docs/requirements.md) / [路线图](docs/roadmap.md) / [Sprint 计划](docs/sprint-plan.md) / [发布计划](docs/release-plan.md)（已归档的历史规划快照）

## 项目结构

```text
.
├── .agents/             # 可复用的项目 skill（shadcn、Radix→Base UI 迁移）
├── docs/                # 需求、路线图、计划、任务、架构、UI、实现与变更记录
├── public/              # 前端静态资源
├── src/                 # React 前端源码（播放器、外观、UI 组件、文档工作台）
├── src-tauri/           # Tauri / Rust 桌面应用与音频后端
├── test-fixtures/       # 确定性合成音频语料
├── tools/               # 文档工作台与音频语料工具
├── GIT_WORKFLOW.md      # Git 工作流约定
├── package.json         # npm 脚本和前端依赖
└── README.md            # 项目说明
```

## 协作约定

- 开发规范与行为约束见 [AGENTS.md](AGENTS.md)。
- Git 工作流约定见 [GIT_WORKFLOW.md](GIT_WORKFLOW.md)。
