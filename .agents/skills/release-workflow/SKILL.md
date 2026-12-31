---
name: release-workflow
description: SpMusic 桌面端发版、版本号升级、更新日志（CHANGELOG）、GitHub Release 文案、中英文 README 维护及对外宣传截图/GIF 采集规范。凡涉及发布新版本、维护 README、编写更新日志或更新 Release 页面时，均须激活并按本规范执行。
---

# SpMusic 发版与开源文档规范

## 1. 版本号与发版边界

- **小步快跑**：预览期采用 `0.1.0-preview.N` 高频迭代；合入较大阶段性功能模块时可升至 `0.2.0-preview.1`。
- **严守 `1.0.0` 门槛**：未经维护者明确拍板，**严禁发布 `1.0.0` 正式版**。
  - `npm run release:prepare` 默认硬拦截任何 `>= 1.0.0` 的非预发布版本号（仅显式追加 `--allow-stable` 时放行）。
  - `.github/workflows/release.yml` 对所有 `0.x` 或带预发布后缀的标签一律发布为 GitHub **Pre-release**。
- **`1.0.0` 前仅发桌面端**：在 `1.0.0` 正式版发布前，发版范围仅包含 **Windows (x64 NSIS `.exe`)** 与 **Linux (x64 `.AppImage` + `.deb`)**，**不包含 Android**。

## 2. 文档、README 与发布文案铁律

1. **严禁使用表情符号（Emoji）**：
   - `README.md`、`README.zh-CN.md`、`CHANGELOG.md`、`RELEASE_WORKFLOW.md`、GitHub Release 正文以及发版脚本输出均**不得出现任何表情符号**，保持克制、简洁、专业的排版。
2. **README 严格面向普通使用者**：
   - 同步维护中英文双语：`README.md`（英文主站）与 `README.zh-CN.md`（简体中文），顶部提供 `English · 简体中文` 互切链接。
   - **禁止在 `README.md` 顶部添加 YAML front matter**（防止 GitHub 首页渲染出元数据表格；`tools/docs-manager/lib.mjs` 仅对 `docs/` 目录强制元数据校验）。
   - **只写当前事实**：仅介绍当前版本对普通用户可见的能力、实机预览、下载安装与更新方式；**不写**历史变更、历史规划、开发/编译命令、环境依赖、模块架构图或内部协作约定。
3. **单一更新日志真相源**：
   - 根目录 `CHANGELOG.md` 按「重点亮点 / 新增功能 / 问题修复 / 体验与性能优化 / 已知限制」维护，同时驱动 GitHub Release 正文、自动更新弹窗 `notes` 与应用内「设置 → 关于 → 版本 / 更新日志」。

## 3. 对外展示截图与 GIF 采集规范

- 必须从打包后的 release 桌面程序采集，使用隔离的临时 `XDG_CONFIG_HOME` / `XDG_DATA_HOME` / `XDG_CACHE_HOME` 副本（可复制用户现有曲库与封面缓存以展示真实效果），绝不污染用户真实配置。
- **按真实宽屏分辨率采集**：优先匹配用户本机显示器分辨率（如 `1920×1080`），不得使用 `1280×800` 等偏小尺寸导致界面拥挤或底部按钮折叠。
- 拍摄前先将鼠标移至窗口角落（如 `(6, 6)`），避免误触悬浮提示框（tooltip）。
- 交互动图（`docs/assets/showcase/demo.gif`）保持 16:9 比例，经自适应调色板压缩控制在 4 MB 以内以便 GitHub 快速加载；静图与动图统一存放在 `docs/assets/showcase/`，供双语 README 与 GitHub Release 复用。

## 4. 小步发版执行流程

1. **发版前检查**：
   - 确认 `npm run lint`、`npm test`、`npm run build`、`npm run test:rust` 通过。
   - 确认 `package.json` 中的 `@tauri-apps/*` 与 `src-tauri/Cargo.toml` 中对应 crate 的次版本严格一致。
2. **准备版本号与更新日志草稿**：
   ```bash
   npm run release:prepare -- 0.1.0-preview.2
   ```
   打开 `CHANGELOG.md`，将「重点亮点」润色为 2~5 条用户视角的简明事实描述（无表情符号）。
3. **一致性校验与提交**：
   ```bash
   npm run release:verify -- v0.1.0-preview.2
   git add CHANGELOG.md package.json package-lock.json src-tauri/Cargo.toml src-tauri/Cargo.lock src-tauri/tauri.conf.json
   git commit -m "chore(release): 准备发布 v0.1.0-preview.2"
   ```
4. **推送并触发云端构建发布（仅在用户明确要求发布/推送时执行）**：
   ```bash
   git push origin develop
   git tag -a v0.1.0-preview.2 -m "SPMusic v0.1.0-preview.2"
   git push origin v0.1.0-preview.2
   ```
   等待 `.github/workflows/release.yml` 完成，核对 GitHub Pre-release 资产（`.exe`、`.AppImage`、`.deb`、`.sig`、`SHA256SUMS.txt`、`latest.json`）及 `https://raw.githubusercontent.com/SpMusic-team/SpMusic/updates/latest.json` 已刷新。
5. **问题版本 10 秒熔断回滚**：
   若刚发布版本出现严重回归，立即回退 `updates` 分支至上一个健康提交并推送，停止向旧版用户推送更新，再处理对应 GitHub Release。

## 5. 签名密钥与本机签名打包

- Ed25519 公钥配置在 `src-tauri/tauri.conf.json`，私钥仅保存在本机 `~/.tauri/spmusic-updater.key` 与 GitHub Repository Secret `TAURI_SIGNING_PRIVATE_KEY`；**严禁提交私钥到仓库或输出到日志/对话**。
- Linux 本机打包 `.deb`（带自动更新签名）命令：
  ```bash
  TAURI_SIGNING_PRIVATE_KEY="$(cat "$HOME/.tauri/spmusic-updater.key")" TAURI_SIGNING_PRIVATE_KEY_PASSWORD="" npm run tauri -- build --bundles deb
  ```
