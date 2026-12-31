<div align="center">

<img src="src-tauri/icons/128x128@2x.png" alt="SpMusic Logo" width="108" height="108" />

# SpMusic

**基于 Tauri、Rust 与 React 打造的本地优先高保真桌面音乐播放器。**

<p>
  <a href="./README.md">English</a> · <strong>简体中文</strong>
</p>

<p>
  <a href="https://github.com/SpMusic-team/SpMusic/releases">
    <img src="https://img.shields.io/github/v/release/SpMusic-team/SpMusic?include_prereleases&style=flat-square&label=preview&color=2563eb" alt="最新预览版" />
  </a>
  <a href="https://github.com/SpMusic-team/SpMusic/actions/workflows/ci.yml">
    <img src="https://img.shields.io/github/actions/workflow/status/SpMusic-team/SpMusic/ci.yml?branch=develop&style=flat-square&label=CI" alt="CI 状态" />
  </a>
  <a href="https://github.com/SpMusic-team/SpMusic/releases">
    <img src="https://img.shields.io/badge/platform-Windows%20%7C%20Linux-0ea5e9?style=flat-square" alt="支持平台" />
  </a>
  <img src="https://img.shields.io/badge/stack-Tauri%202%20%2B%20Rust%20%2B%20React%2019-1e293b?style=flat-square" alt="技术栈" />
  <a href="./LICENSE">
    <img src="https://img.shields.io/github/license/SpMusic-team/SpMusic?style=flat-square&color=16a34a" alt="开源协议" />
  </a>
</p>

<p>
  <a href="#-动态预览">动态预览</a> •
  <a href="#-核心特性">核心特性</a> •
  <a href="#-界面截图">界面截图</a> •
  <a href="#-下载与安装">下载安装</a> •
  <a href="#-模块架构">模块架构</a> •
  <a href="#-本地开发">本地开发</a>
</p>

</div>

---

> **本地优先原则**：SpMusic 专注于播放、管理与欣赏你自己的本地音乐收藏，追求轻快、稳定与细腻的交互质感；不提供在线曲库搜索、音乐平台账号同步或版权流媒体服务。

## 🎬 动态预览

<p align="center">
  <img src="docs/assets/showcase/demo.gif" alt="SpMusic 交互动效演示" width="90%" />
</p>

## ✨ 核心特性

- **🎵 高保真 Rust 本地音频引擎**
  基于 Symphonia 与 rodio 原生解码（支持 `FLAC`、`WAV`、`ALAC`、`MP3`、`AAC`、`OGG`、`Opus` 与 `CUE` 分轨），支持 Windows WASAPI 独占严格模式、64 位浮点 DSP 处理、无缝切歌衔接、ReplayGain，以及常见本地加密音频的零副本只读流式解密播放。
- **🎨 细腻视觉动效与主题工作室**
  自适应专辑封面模糊背景、共享元素丝滑切歌动效、圆角与控件风格自定义、多套内置主题与自定义主题色板、本地字体导入（`ttf`/`otf`/`woff2`）及图标风格系统。
- **💬 同步歌词与悬浮桌面歌词**
  支持 `LRC`、`ELRC`、`YRC`、`QRC` 逐字卡拉 OK 扫色、双语译文、双行预告、鼠标穿透锁定（`Ctrl+Alt+L`）与悬浮微控条。Linux Wayland 环境下主窗口原生运行于 Wayland，桌面歌词按需拆分至独立 X11 进程，兼顾零花屏流畅度与原生置顶。
- **🎛️ 专业均衡器与实时频谱可视化**
  提供最高 32 段参数/图形均衡器、音调、混响、压限、变速不变调，以及内建频谱与 projectM `.milk` 外部可视化预设。
- **📚 高速媒体库、全量备份与 Poweramp 迁移**
  多目录监听扫描、多维分类视图、自建歌单与队列快照、曲目评级与长音轨书签、`.spmusic-backup` 全量打包备份，以及 Poweramp 设置/歌单/封面导入兼容。
- **🤖 本地 AI 控制（CLI & MCP）与签名自动更新**
  内置仅监听 `127.0.0.1` 的 JSON-RPC 与 Streamable HTTP MCP 控制服务及独立 `spm` CLI；集成 Ed25519 签名校验自动更新，启动静默检测并在设置页提供清晰升级进度。

## 🖼️ 界面截图

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/showcase/player-main.png" alt="播放主界面" />
      <br /><sub><strong>播放主界面</strong> — 自适应封面背景、同步歌词与输出参数指示</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/showcase/library-view.png" alt="媒体库界面" />
      <br /><sub><strong>媒体库视图</strong> — 分类导航、快速检索与底部悬浮播控条</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/showcase/equalizer-view.png" alt="均衡器与音效" />
      <br /><sub><strong>均衡器与实时音效</strong> — 参数 / 图形均衡、音调、混响与压限</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/showcase/settings-view.png" alt="设置与外观定制" />
      <br /><sub><strong>外观与系统设置</strong> — 主题配色、音频输出、可视化与自动更新</sub>
    </td>
  </tr>
</table>

## 📦 下载与安装

> [!NOTE]
> SpMusic 当前处于高频迭代的**桌面端预览阶段**（`0.x.y-preview.N`）。在正式 `1.0.0` 发布前，仅提供 **Windows (x64)** 与 **Linux (x64)** 安装包，暂不包含 Android 端。

前往 [GitHub Releases](https://github.com/SpMusic-team/SpMusic/releases) 下载最新预览版：

| 平台 | 安装包文件 | 自动更新方式 |
| --- | --- | --- |
| **Windows (x64)** | `spmusic_<version>_x64-setup.exe` | 应用内签名校验、下载并重启升级 |
| **Linux AppImage (x64)** | `spmusic_<version>_amd64.AppImage` | 应用内签名校验、下载并重启升级 |
| **Linux Debian / Ubuntu (x64)** | `spmusic_<version>_amd64.deb` | 应用内检测新版本并一键跳转下载覆盖 |
| **完整性校验** | `SHA256SUMS.txt` | 可使用 `sha256sum -c` 核对文件完整性 |

### Linux 快速安装

```bash
# AppImage（免安装便携运行，支持应用内一键自动更新）
chmod +x spmusic_*_amd64.AppImage && ./spmusic_*_amd64.AppImage

# Debian / Ubuntu（.deb 系统安装包）
sudo dpkg -i spmusic_*_amd64.deb
```

## 🏗️ 模块架构

<details>
<summary>展开查看 SpMusic 模块架构图与交互式架构浏览器</summary>

<br />

![SpMusic 模块架构](docs/architecture/spmusic-architecture.png)

- 交互式架构图（明暗主题切换、缩放、搜索、PNG/SVG 导出）：[spmusic-architecture.html](docs/architecture/spmusic-architecture.html)
- 架构索引与跨层契约：[docs/architecture/index.md](docs/architecture/index.md)
- 音频格式能力矩阵：[docs/audio-compatibility/format-capability-matrix.md](docs/audio-compatibility/format-capability-matrix.md)

</details>

## 🛠️ 本地开发

### 环境要求

- **Node.js** `24+`（`vite 8` 要求 `^20.19.0 || >=22.12.0`）
- **Rust** `1.89+`
- 对应系统的 [Tauri v2 构建依赖](https://v2.tauri.app/start/prerequisites/)

### 常用开发命令

```bash
# 安装前端依赖
npm install

# 启动 Tauri 桌面端开发模式
npm run tauri dev

# 代码检查、单测与构建
npm run lint
npm test
npm run build
npm run test:rust

# 打包桌面端 Release 产物
npm run tauri -- build
```

<details>
<summary>更多工具命令（CLI 联合构建、文档工作台、音频测试语料、一键发版脚本）</summary>

| 用途 | 命令 |
| --- | --- |
| 同时构建播放器与 `spm` CLI | `npm run build:desktop` |
| 启动本地文档工作台（`http://127.0.0.1:4175`） | `npm run docs` |
| 检查文档元数据与链接完整性 | `npm run docs:check` |
| 运行文档工作台边界测试 | `npm run docs:test` |
| 校验 CC0 确定性音频测试语料 | `node tools/audio-compatibility/generate-fixtures.mjs verify` |
| 一键准备下一预览版版本号与更新日志草稿 | `npm run release:prepare -- 0.1.0-preview.2` |
| 校验各版本文件与 `CHANGELOG.md` 一致性 | `npm run release:verify -- v0.1.0-preview.2` |

</details>

## 📚 项目文档与协作流程

- **更新日志**：[CHANGELOG.md](./CHANGELOG.md)
- **发版规范**：[RELEASE_WORKFLOW.md](./RELEASE_WORKFLOW.md)
- **Git 协作规范**：[GIT_WORKFLOW.md](./GIT_WORKFLOW.md)
- **完整文档索引**：[docs/README.md](docs/README.md) · [架构索引](docs/architecture/index.md) · [实现索引](docs/implementation/index.md) · [AI 操作（CLI 与 MCP）](docs/architecture/ai-control-cli-and-mcp.md)

## 📄 开源协议

本项目基于 [MIT License](./LICENSE) 开源。
