<div align="center">

<img src="src-tauri/icons/128x128@2x.png" alt="SpMusic Logo" width="108" height="108" />

# SpMusic

**A local-first desktop music player designed for your own music collection.**

<p>
  <strong>English</strong> · <a href="./README.zh-CN.md">简体中文</a>
</p>

<p>
  <a href="https://github.com/SpMusic-team/SpMusic/releases">
    <img src="https://img.shields.io/github/v/release/SpMusic-team/SpMusic?include_prereleases&style=flat-square&label=preview&color=2563eb" alt="Latest Preview Release" />
  </a>
  <a href="https://github.com/SpMusic-team/SpMusic/releases">
    <img src="https://img.shields.io/badge/platform-Windows%20%7C%20Linux-0ea5e9?style=flat-square" alt="Platforms" />
  </a>
  <a href="./LICENSE">
    <img src="https://img.shields.io/github/license/SpMusic-team/SpMusic?style=flat-square&color=16a34a" alt="License" />
  </a>
</p>

<p>
  <a href="#preview">Preview</a> ·
  <a href="#features">Features</a> ·
  <a href="#screenshots">Screenshots</a> ·
  <a href="#download--installation">Download</a>
</p>

</div>

---

SpMusic focuses entirely on playing and organizing local audio files on your computer. It does not bundle online music catalogs, recommendations, or streaming platform accounts.

## Preview

<p align="center">
  <img src="docs/assets/showcase/demo.gif" alt="SpMusic Preview" width="100%" />
</p>

## Features

- **High-Fidelity Local Playback** — Plays common lossless and lossy audio formats (`FLAC`, `WAV`, `ALAC`, `MP3`, `AAC`, `OGG`, `Opus`) as well as `CUE` split albums and common locally encrypted music files (read-only playback without modifying originals). Supports gapless transitions, ReplayGain, output device selection, and Windows WASAPI exclusive output.
- **Equalizer, DSP & Visualizations** — Includes graphic and parametric equalizers (up to 32 bands), tone controls, reverb, limiter, tempo and speed adjustments, built-in spectrum visualizers, and `.milk` visualization presets.
- **Synced & Floating Desktop Lyrics** — Displays synchronized lyrics with word-by-word highlight (`LRC`, `ELRC`, `YRC`, `QRC`), translations, next-line preview, customizable colors and fonts, and a floating always-on-top desktop lyrics bar with click-through lock.
- **Clean Library & Playlists** — Scans your selected music folders and organizes tracks by songs, folders, albums, artists, genres, years, playlists, ratings, and bookmarks. Supports importing and exporting M3U/M3U8 playlists and listening to custom internet radio streams.
- **Personalization & Themes** — Adapts the player backdrop to album artwork, provides light and dark modes, customizable themes and accent colors, custom local fonts (`ttf`, `otf`, `woff2`), and selectable icon styles.
- **Backup, Migration & Auto-Updates** — Exports and restores your settings, playlists, artwork choices, and custom fonts in a single `.spmusic-backup` file, supports importing settings and playlists from Poweramp backups, and checks for signed updates inside the app.

## Screenshots

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/showcase/player-main.png" alt="Now Playing" />
      <br /><sub><strong>Now Playing</strong> — Adaptive artwork backdrop, synced lyrics and output indicator</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/showcase/library-view.png" alt="Music Library" />
      <br /><sub><strong>Music Library</strong> — Browse by songs, folders, albums, artists and playlists</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/showcase/equalizer-view.png" alt="Equalizer and DSP" />
      <br /><sub><strong>Equalizer & Sound Effects</strong> — Parametric and graphic EQ, tone, reverb and limiter</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/showcase/settings-view.png" alt="Settings" />
      <br /><sub><strong>Settings</strong> — Appearance, audio output, visualizations, library and updates</sub>
    </td>
  </tr>
</table>

## Download & Installation

> [!NOTE]
> SpMusic is currently available as a **desktop preview** for **Windows (x64)** and **Linux (x64)**.

Download the latest release from [GitHub Releases](https://github.com/SpMusic-team/SpMusic/releases):

| Platform | File | Notes |
| --- | --- | --- |
| **Windows (x64)** | `spmusic_<version>_x64-setup.exe` | Installer with built-in signed automatic updates |
| **Linux AppImage (x64)** | `spmusic_<version>_amd64.AppImage` | Portable package with built-in signed automatic updates |
| **Linux Debian / Ubuntu (x64)** | `spmusic_<version>_amd64.deb` | System package; notifies you inside the app when a new version is available |

### Linux Quick Start

```bash
# AppImage
chmod +x spmusic_*_amd64.AppImage && ./spmusic_*_amd64.AppImage

# Debian / Ubuntu (.deb)
sudo dpkg -i spmusic_*_amd64.deb
```

### Checking for Updates

SpMusic checks for updates automatically in the background after launch. You can also check manually at any time via **Settings > About > Check for Updates**.

## License

SpMusic is open-source software licensed under the [MIT License](./LICENSE).
