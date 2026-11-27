---
doc_id: "ARCH-LIBRARY-PLAYLIST-PLAYBACK"
title: "媒体库播放列表与播放模式契约"
doc_type: "architecture"
status: "active"
owner_agent: "lead"
version_scope: "project"
created: "2026-11-27"
updated: "2026-11-27"
source_documents:
  - "src-tauri/src/library_playlist_resolution.rs"
  - "src/features/player/model/customPlaylistsStorage.ts"
  - "src/features/player/model/playbackModes.ts"
---

# 媒体库播放列表与播放模式契约

## 自建播放列表

前端在浏览器本地存储的 `spmusic.custom-playlists.v1` 键中保存 `{ version: 1, playlists }`。列表使用 `sourceKind: 'custom'` 和 `custom:` 开头的唯一 `sourcePath` 标识，按顺序保存曲目引用。读到损坏数据、未知版本或重复列表时报告错误，保存前再次校验原数据，避免覆盖仍可恢复的记录。

## 导入列表重新扫描

Tauri 命令 `library_rescan_playlists` 接收 `{ input: { sourcePath?: string } }`。指定规范绝对路径时扫描对应的已导入列表，省略时扫描全部已导入列表。命令跳过仍可访问的本地文件和网络音频，尝试为缺失条目查找替代路径。

匹配依次使用已注册库目录中的三段路径后缀、两段后缀、播放列表自身目录内的候选路径，以及库目录中同名文件。库目录有多个候选时优先选择公共后缀更长的路径，同分按规范路径字典序确定。候选路径须避开列表中已占用的曲目路径。

命令保留条目顺序，将成功替换的路径写入导入列表注册表。原始 M3U8 文件由用户管理。返回 `playlists`、`scannedPlaylists`、`updatedPlaylists`、`resolvedEntries` 和 `unresolvedEntries`，其中 `playlists` 是写入后的全部导入列表。

## 播放模式

随机与重复模式继续使用已有的版本化本地存储键。新增的 `shuffle-songs-and-categories` 同时支持随机歌曲和分类，`repeat-all-categories` 允许跨分类继续循环，`single-song` 在当前曲目自然结束时停止。手动切歌和自然结束走各自的导航规则。
