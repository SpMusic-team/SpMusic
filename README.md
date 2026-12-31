---
doc_id: "README"
title: "SpMusic"
doc_type: "index"
status: "active"
owner_agent: "lead"
version_scope: "project"
created: "2026-07-08"
updated: "2026-12-31"
source_documents:
  - "package.json"
  - "src-tauri/Cargo.toml"
  - "src-tauri/tauri.conf.json"
  - "RELEASE_WORKFLOW.md"
  - "docs/architecture/index.md"
---

<div align="center">

<img src="src-tauri/icons/128x128@2x.png" alt="SpMusic Logo" width="108" height="108" />

# SpMusic

**A local-first, high-fidelity desktop music player built with Tauri, Rust, and React.**

<p>
  <strong>English</strong> · <a href="./README.zh-CN.md">简体中文</a>
</p>

<p>
  <a href="https://github.com/SpMusic-team/SpMusic/releases">
    <img src="https://img.shields.io/github/v/release/SpMusic-team/SpMusic?include_prereleases&style=flat-square&label=preview&color=2563eb" alt="Latest Preview Release" />
  </a>
  <a href="https://github.com/SpMusic-team/SpMusic/actions/workflows/ci.yml">
    <img src="https://img.shields.io/github/actions/workflow/status/SpMusic-team/SpMusic/ci.yml?branch=develop&style=flat-square&label=CI" alt="CI Status" />
  </a>
  <a href="https://github.com/SpMusic-team/SpMusic/releases">
    <img src="https://img.shields.io/badge/platform-Windows%20%7C%20Linux-0ea5e9?style=flat-square" alt="Platforms" />
  </a>
  <img src="https://img.shields.io/badge/stack-Tauri%202%20%2B%20Rust%20%2B%20React%2019-1e293b?style=flat-square" alt="Tech Stack" />
  <a href="./LICENSE">
    <img src="https://img.shields.io/github/license/SpMusic-team/SpMusic?style=flat-square&color=16a34a" alt="License" />
  </a>
</p>

<p>
  <a href="#-preview">Preview</a> •
  <a href="#-key-features">Features</a> •
  <a href="#-screenshots">Screenshots</a> •
  <a href="#-download--installation">Download</a> •
  <a href="#-architecture">Architecture</a> •
  <a href="#-development">Development</a>
</p>

</div>

---

> **Local-first by design:** SpMusic is dedicated to playing, organizing, and enjoying your own local music collection with native audio precision and expressive motion. It does not bundle online streaming catalogs or copyright music services.

## 🎬 Preview

<p align="center">
  <img src="docs/assets/showcase/demo.gif" alt="SpMusic Interactive Demo" width="90%" />
</p>

## ✨ Key Features

- **🎵 High-Fidelity Rust Audio Engine**
  Native decoding via Symphonia & rodio (`FLAC`, `WAV`, `ALAC`, `MP3`, `AAC`, `OGG`, `Opus`, `CUE` split tracks), Windows WASAPI exclusive strict mode, 64-bit float DSP pipeline, gapless transitions, ReplayGain, and zero-copy read-only streaming decryption for common encrypted local formats.
- **🎨 Expressive UI & Theme Studio**
  Adaptive artwork-blurred backdrop, fluid shared-element transitions, customizable rounded skins, built-in & custom theme editor, custom typography (`ttf`/`otf`/`woff2` font loading), and flexible icon packs.
- **💬 Synced & Floating Desktop Lyrics**
  Supports `LRC`, `ELRC`, `YRC`, and `QRC` word-by-word karaoke sweep, translations, double-line preview, click-through lock (`Ctrl+Alt+L`), and floating controls. On Linux Wayland sessions, the main window runs natively on Wayland while desktop lyrics runs on demand in an isolated X11 helper to keep native always-on-top pinning without NVIDIA XWayland glitches.
- **🎛️ Parametric Equalizer & Visualizations**
  Up to 32-band graphic/parametric EQ, tone controls, reverb, limiter, independent tempo/speed controls, built-in spectrum visualizers, and projectM `.milk` external preset support.
- **📚 Fast Library, Backups & Poweramp Import**
  Multi-folder indexing with smart categories, playlists, queue snapshots, ratings, bookmarks, full `.spmusic-backup` export/restore, and Poweramp backup migration.
- **🤖 AI Control (CLI & MCP) & Signed Auto-Updates**
  Optional local-only (`127.0.0.1`) JSON-RPC & Streamable HTTP MCP server with standalone `spm` CLI, plus Ed25519-signed in-app update checks and one-click upgrades.

## 🖼️ Screenshots

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/showcase/player-main.png" alt="Player View" />
      <br /><sub><strong>Now Playing</strong> — Adaptive backdrop, synced lyrics & audio output badge</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/showcase/library-view.png" alt="Library View" />
      <br /><sub><strong>Music Library</strong> — Fast folder/category browsing with mini playback bar</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/showcase/equalizer-view.png" alt="Equalizer View" />
      <br /><sub><strong>Equalizer & DSP</strong> — Parametric / graphic EQ, tone, reverb & limiter</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/showcase/settings-view.png" alt="Settings View" />
      <br /><sub><strong>Customization</strong> — Appearance, audio output, visualizations & updater</sub>
    </td>
  </tr>
</table>

## 📦 Download & Installation

> [!NOTE]
> SpMusic is currently in active **desktop preview** (`0.x.y-preview.N`). Pre-1.0.0 releases ship for **Windows (x64)** and **Linux (x64)** only; Android is not included prior to `1.0.0`.

Download the latest preview build from [GitHub Releases](https://github.com/SpMusic-team/SpMusic/releases):

| Platform | Package | Auto-Update Behavior |
| --- | --- | --- |
| **Windows (x64)** | `spmusic_<version>_x64-setup.exe` | Signed in-app download, verify & relaunch |
| **Linux AppImage (x64)** | `spmusic_<version>_amd64.AppImage` | Signed in-app download, verify & relaunch |
| **Linux Debian / Ubuntu (x64)** | `spmusic_<version>_amd64.deb` | In-app update detection + direct release link |
| **Checksums** | `SHA256SUMS.txt` | Verify binary integrity via `sha256sum -c` |

### Quick Install on Linux

```bash
# AppImage (portable, supports one-click in-app updates)
chmod +x spmusic_*_amd64.AppImage && ./spmusic_*_amd64.AppImage

# Debian / Ubuntu (.deb package)
sudo dpkg -i spmusic_*_amd64.deb
```

## 🏗️ Architecture

<details>
<summary>View SpMusic module architecture diagram & interactive explorer</summary>

<br />

![SpMusic Architecture](docs/architecture/spmusic-architecture.png)

- Interactive diagram (Light/Dark, zoom, search, SVG/PNG export): [spmusic-architecture.html](docs/architecture/spmusic-architecture.html)
- Architecture index & cross-layer contracts: [docs/architecture/index.md](docs/architecture/index.md)
- Audio format capability matrix: [docs/audio-compatibility/format-capability-matrix.md](docs/audio-compatibility/format-capability-matrix.md)

</details>

## 🛠️ Development

### Prerequisites

- **Node.js** `24+` (`vite 8` requires `^20.19.0 || >=22.12.0`)
- **Rust** `1.89+`
- Platform build dependencies for [Tauri v2](https://v2.tauri.app/start/prerequisites/)

### Common Commands

```bash
# Install frontend dependencies
npm install

# Run desktop app in dev mode
npm run tauri dev

# Quality checks
npm run lint
npm test
npm run build
npm run test:rust

# Build desktop release packages
npm run tauri -- build
```

<details>
<summary>More development tools (CLI bundle, docs workbench, audio fixtures, release scripts)</summary>

| Task | Command |
| --- | --- |
| Build desktop app + `spm` CLI together | `npm run build:desktop` |
| Start local docs workbench (`http://127.0.0.1:4175`) | `npm run docs` |
| Check documentation metadata & links | `npm run docs:check` |
| Run docs workbench tests | `npm run docs:test` |
| Generate / verify CC0 audio test fixtures | `node tools/audio-compatibility/generate-fixtures.mjs verify` |
| Prepare next preview release & changelog draft | `npm run release:prepare -- 0.1.0-preview.2` |
| Verify version files & `CHANGELOG.md` consistency | `npm run release:verify -- v0.1.0-preview.2` |

</details>

## 📚 Documentation & Workflows

- **Changelog**: [CHANGELOG.md](./CHANGELOG.md)
- **Release Workflow**: [RELEASE_WORKFLOW.md](./RELEASE_WORKFLOW.md)
- **Git Workflow**: [GIT_WORKFLOW.md](./GIT_WORKFLOW.md)
- **Full Docs Index**: [docs/README.md](docs/README.md) · [Architecture](docs/architecture/index.md) · [Implementation](docs/implementation/index.md) · [AI Control (CLI & MCP)](docs/architecture/ai-control-cli-and-mcp.md)

## 📄 License

Released under the [MIT License](./LICENSE).
