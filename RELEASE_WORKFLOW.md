# SpMusic 发版规范（Release Workflow）

本规范定义 SpMusic 的版本号策略、发版节奏、更新日志写法、自动化发布流程与紧急回滚预案，与 [GIT_WORKFLOW.md](./GIT_WORKFLOW.md) 配套使用。

---

## 1. 核心原则

- **小步快跑**：预览期不憋大版本，完成一批体验修复或一个完整小功能即可发布新的 `preview` 版本，让测试用户尽快拿到改进。
- **严守 `1.0.0` 门槛**：在项目维护者明确决定进入正式版之前，**绝不发布 `1.0.0`**。所有早期版本均锁定为 `0.x.y-preview.N`，且 GitHub Release 强制标记为 **Pre-release**。
- **1.0.0 前专注桌面端**：在 `1.0.0` 正式版发布前，统一发版范围**仅包含桌面端（Windows x64 + Linux x64）**，暂不将 Android 纳入桌面发版流水线与更新清单。
- **单一真相源**：版本号与更新说明以仓库文件（`package.json`、`src-tauri/tauri.conf.json`、`src-tauri/Cargo.toml`、`CHANGELOG.md`）为准，CI 与应用内「关于 → 更新日志」以及自动更新弹窗共享同一份内容。

---

## 2. 版本号规则（SemVer 2.0）

| 阶段 | 版本号示例 | Git Tag | GitHub Release 类型 | 说明 |
| --- | --- | --- | --- | --- |
| 早期预览（当前） | `0.1.0-preview.1` → `0.1.0-preview.2` | `v0.1.0-preview.2` | **Pre-release** | 小步快跑日常发版，随时迭代修复与新特性 |
| 阶段里程碑预览 | `0.2.0-preview.1` | `v0.2.0-preview.1` | **Pre-release** | 合入较大阶段性功能模块时抬升次版本号 |
| 正式版候选 | `1.0.0-rc.1` → `1.0.0-rc.2` | `v1.0.0-rc.1` | **Pre-release** | 冻结新功能，仅修缺陷与稳定性回归 |
| 正式版（需明确拍板） | `1.0.0` → `1.0.1` / `1.1.0` | `v1.0.0` | **Latest Release** | 进入严格 SemVer：`PATCH` 修缺陷、`MINOR` 加兼容功能、`MAJOR` 不兼容变更 |

### 防误发 `1.0.0` 硬护栏

1. `npm run release:prepare` 默认拦截任何 `>= 1.0.0` 的非预发布版本号；仅在显式传入 `--allow-stable` 时才允许准备正式版。
2. `.github/workflows/release.yml` 自动判定：凡 `0.x` 或包含 `-preview` / `-beta` / `-alpha` / `-rc` 后缀的标签，一律以 `--prerelease` 发布。

---

## 3. 发版内容规范（五段式 Release Notes）

所有版本更新说明维护在根目录 [CHANGELOG.md](./CHANGELOG.md)，采用用户视角的精炼中文，过滤掉内部重构、测试调整等开发噪音：

1. **✨ 重点亮点**：人工提炼 2~5 条用户最直观可感知的变化（优先写「解决了什么体验问题 / 带来什么新能力」）。
2. **🚀 新增功能**：用户可见的新特性（按平台或模块简短标注，如 `[Linux]`、`[Windows]`）。
3. **🐛 问题修复**：已修复的缺陷，说明触发场景与修复结果。
4. **⚡ 体验与性能优化**：流畅度、内存、动画、交互手感等优化。
5. **⚠️ 已知限制 / 升级提示**（按需）：坦诚说明已知边界或升级注意事项。

GitHub Release 发布时，流水线会自动组合为专业图文双语发布页：
- 顶部版本通道横幅（中英文清晰标注预览版边界与 `1.0.0` 前不含 Android 声明）+ 实机展示头图
- 从 `CHANGELOG.md` 提取的五段式中文更新说明
- **📦 下载与安装 / Downloads**（中英双语安装包直链选择表：Windows `.exe` / Linux `.AppImage` / Linux `.deb`）
- **🔒 完整性校验**（自动生成的 `SHA256SUMS.txt`）与双语 README 入口

---

## 4. 小步快跑发版流程（4 步完成）

### 第 1 步：确认主干就绪

```bash
git status --short
npm run lint && npm test && npm run build
npm run test:rust
```

### 第 2 步：一键准备版本号与更新日志草稿

```bash
npm run release:prepare -- 0.1.0-preview.2
```

脚本会自动完成：
- 同步更新 `package.json`、`package-lock.json`、`src-tauri/tauri.conf.json`、`src-tauri/Cargo.toml`；
- 提取上一版 Tag 到当前 `HEAD` 的 Conventional Commits，按类别自动生成草稿插入 `CHANGELOG.md` 顶部；
- 保留 `### ✨ 重点亮点` 区域供人工用 1 分钟润色为清晰易懂的用户说明。

### 第 3 步：提交发版准备并核验

```bash
npm run release:verify -- v0.1.0-preview.2
git add CHANGELOG.md package.json package-lock.json src-tauri/Cargo.toml src-tauri/Cargo.lock src-tauri/tauri.conf.json
git commit -m "chore(release): 准备发布 v0.1.0-preview.2"
git push origin develop
```

### 第 4 步：打标签并触发云端双端构建发布

```bash
git tag -a v0.1.0-preview.2 -m "SPMusic v0.1.0-preview.2"
git push origin v0.1.0-preview.2
```

推送标签后，`.github/workflows/release.yml` 自动完成：
1. 校验仓库版本文件与 `CHANGELOG.md` 一致性；
2. 并行在 `windows-latest`（NSIS `.exe` + `.sig`）与 `ubuntu-22.04`（`.deb` + `.AppImage` + `.sig`）完成构建与 Ed25519 签名；
3. 生成 `SHA256SUMS.txt` 与跨平台 `latest.json`（含 `CHANGELOG.md` 提取的真实更新说明）；
4. 创建/更新 GitHub Pre-release 并上传全部产物；
5. 自动将 `latest.json` 同步到 `updates` 分支，已安装旧版预览版的用户即可收到自动更新提示。

---

## 5. 更新通道与紧急回滚（熔断预案）

### 5.1 更新通道设计

- **预览期（当前）**：桌面客户端统一读取 `https://raw.githubusercontent.com/SpMusic-team/SpMusic/updates/latest.json`。
- **未来 `1.0.0` 正式版**：启用 `main` 分支后，可在 `updates` 分支拆分为 `stable.json` 与 `preview.json`，在设置页提供「接收预览版更新」开关，实现像 Zed / VS Code 一样的双通道演进。

### 5.2 问题版本 10 秒熔断回滚

如果某个刚发布的版本被发现存在严重崩溃或兼容性回归：

1. **立即熔断自动更新推送**：将 `updates` 分支回退到上一个健康版本的提交并推送（几十秒内生效，老用户不再收到问题版本推送）：
   ```bash
   git fetch origin updates:updates
   git checkout updates
   git revert --no-edit HEAD
   git push origin updates
   git checkout develop
   ```
2. **标注或撤回问题 Release**：在 GitHub Releases 页面为问题版本加上醒目警示说明或先转为 Draft，随后发布修复版 `0.1.0-preview.(N+1)`。

---

## 6. 签名密钥安全约定

- Ed25519 公钥写入 `src-tauri/tauri.conf.json`，用于客户端强校验下载包完整性。
- Ed25519 私钥**严禁提交到仓库**，仅存于 GitHub Repository Secret `TAURI_SIGNING_PRIVATE_KEY` 及维护者本机安全备份（`~/.tauri/spmusic-updater.key`）。
- 后续所有预览版与正式版必须继续使用同一把私钥签名，旧版客户端才能无缝校验升级。
