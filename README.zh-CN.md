<div align="center">

<img src="src-tauri/icons/128x128@2x.png" alt="SpMusic Logo" width="108" height="108" />

# SpMusic

**专注于本地音乐收藏的桌面音乐播放器。**

<p>
  <a href="./README.md">English</a> · <strong>简体中文</strong>
</p>

<p>
  <a href="https://github.com/SpMusic-team/SpMusic/releases">
    <img src="https://img.shields.io/github/v/release/SpMusic-team/SpMusic?include_prereleases&style=flat-square&label=preview&color=2563eb" alt="最新预览版" />
  </a>
  <a href="https://github.com/SpMusic-team/SpMusic/releases">
    <img src="https://img.shields.io/badge/platform-Windows%20%7C%20Linux-0ea5e9?style=flat-square" alt="支持平台" />
  </a>
  <a href="./LICENSE">
    <img src="https://img.shields.io/github/license/SpMusic-team/SpMusic?style=flat-square&color=16a34a" alt="开源协议" />
  </a>
</p>

<p>
  <a href="#界面预览">界面预览</a> ·
  <a href="#主要功能">主要功能</a> ·
  <a href="#实机截图">实机截图</a> ·
  <a href="#下载与安装">下载安装</a>
</p>

</div>

---

SpMusic 是一款本地优先的桌面音乐播放器，专注于播放与管理你电脑上的个人音乐收藏。软件不包含在线曲库、内容推荐或音乐平台账号服务。

## 界面预览

<p align="center">
  <img src="docs/assets/showcase/demo.gif" alt="SpMusic 界面动态预览" width="100%" />
</p>

## 主要功能

- **高保真本地播放** — 支持常见无损与有损音频格式（`FLAC`、`WAV`、`ALAC`、`MP3`、`AAC`、`OGG`、`Opus`）、`CUE` 分轨专辑，以及常见本地加密音频的只读播放（不改写原文件）。支持无缝切歌、播放增益、输出设备切换与 Windows WASAPI 独占输出。
- **均衡器、音效与可视化** — 内置最高 32 段图形/参数均衡器、音调调节、混响、压限、独立变速与变调，支持内建频谱动画与 `.milk` 外部可视化预设。
- **同步歌词与桌面歌词** — 支持逐行与逐字卡拉 OK 歌词（`LRC`、`ELRC`、`YRC`、`QRC`）、译文显示、下一句预告、自定义字体配色，以及始终置顶、可锁定鼠标穿透的悬浮桌面歌词。
- **清爽的本地曲库管理** — 按指定音乐文件夹扫描，提供所有歌曲、文件夹、专辑、艺术家、流派、年份、播放列表、曲目评级与长音轨书签等视图，支持 M3U/M3U8 歌单导入导出与自定义网络电台流播放。
- **高度可定制的外观** — 根据专辑封面自适应渲染模糊背景，支持浅色/深色模式、多套主题与自定义配色、导入本地字体（`ttf`、`otf`、`woff2`）及切换图标风格。
- **数据备份、迁移与自动更新** — 支持将设置、歌单、手动封面和自定义字体打包导出为 `.spmusic-backup` 文件，兼容导入 Poweramp 备份中的设置与歌单，并支持应用内签名检测更新。

## 实机截图

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/showcase/player-main.png" alt="播放界面" />
      <br /><sub><strong>播放界面</strong> — 自适应封面背景、同步歌词与音频输出信息</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/showcase/library-view.png" alt="媒体库界面" />
      <br /><sub><strong>媒体库</strong> — 按歌曲、文件夹、专辑、艺术家与播放列表快速浏览</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/showcase/equalizer-view.png" alt="均衡器与音效" />
      <br /><sub><strong>均衡器与音效</strong> — 参数/图形均衡、音调、混响与压限</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/showcase/settings-view.png" alt="系统设置" />
      <br /><sub><strong>设置</strong> — 外观主题、音频输出、可视化、媒体库与软件更新</sub>
    </td>
  </tr>
</table>

## 下载与安装

> [!NOTE]
> SpMusic 当前提供 **Windows (x64)** 与 **Linux (x64)** 桌面预览版。

前往 [GitHub Releases](https://github.com/SpMusic-team/SpMusic/releases) 下载最新版本：

| 平台 | 安装包 | 说明 |
| --- | --- | --- |
| **Windows (x64)** | `spmusic_<version>_x64-setup.exe` | 标准安装程序，支持应用内签名校验自动更新 |
| **Linux AppImage (x64)** | `spmusic_<version>_amd64.AppImage` | 免安装便携运行，支持应用内签名校验自动更新 |
| **Linux Debian / Ubuntu (x64)** | `spmusic_<version>_amd64.deb` | 系统安装包，应用内可检测新版本并一键跳转下载 |

### Linux 快速安装

```bash
# AppImage
chmod +x spmusic_*_amd64.AppImage && ./spmusic_*_amd64.AppImage

# Debian / Ubuntu (.deb)
sudo dpkg -i spmusic_*_amd64.deb
```

### 检查更新

应用启动后会在后台静默检测新版本；你也可以随时在 **设置 → 关于 → 检查更新** 中手动检查与升级。

## 开源协议

本项目基于 [MIT License](./LICENSE) 开源。
