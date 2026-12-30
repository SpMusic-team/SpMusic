---
doc_id: "ARCH-AI-CONTROL-CLI-MCP"
title: "接入 AI 操作（CLI 与 MCP）架构契约"
doc_type: "architecture"
status: "active"
owner_agent: "lead"
version_scope: "project"
created: "2026-12-29"
updated: "2026-12-29"
source_documents:
  - "docs/architecture/index.md"
  - "src-tauri/src/lib.rs"
  - "src-tauri/src/app_paths.rs"
---

# 接入 AI 操作（CLI 与 MCP）架构契约

## 目标

为 SpMusic 提供可由用户自由开启、关闭并按细项授权的本地 AI 控制能力，使对话式 AI（MCP 客户端）、终端 Agent 与 Computer Use 工具都能通过统一、结构化、低风险的本地接口操作播放器，同时保持现有单实例桌面架构、音频线程安全与加密音频只读边界不变。

## 分层架构

1. **桌面端内嵌本地控制面（`src-tauri/src/ai_control/`）**
   - 仅绑定 `127.0.0.1:<port>`，运行在独立后台线程，不阻塞 WebView IPC 线程或音频线程。
   - 提供 `GET /health`、`POST /rpc`（CLI 与 `spm mcp` 内部通道）和可独立开关的 `POST /mcp`（本地 Streamable HTTP MCP 入口）。
   - 维护内存审计环缓冲（最多保留 50 条），记录时间、来源、动作、权限和结果。
2. **前端请求-响应桥接（`src/features/player/hooks/useAiControlBridge.ts`）**
   - 桌面端后端通过定向事件 `spmusic://ai-control-request` 向 `main` 窗口下发需要前端队列、搜索、切歌、评分、均衡器或视图状态协同的请求，携带唯一 `requestId`。
   - 前端执行后调用 `ai_control_bridge_reply` 回传 JSON 结果或错误；超时或窗口不可用时返回明确错误并安全清理等待句柄。
   - 后端直连写操作（添加目录/流、保存标签、删除文件）完成后通知前端刷新对应快照。
3. **独立 CLI 二进制 `spm`（`src-tauri/src/bin/spm.rs`）**
   - 同一 Cargo 工程声明 `default-run = "app"` 与独立控制台二进制 `spm`，保留标准 stdin/stdout/stderr。
   - 提供完整命令集（支持 `--json`、`--pretty`、`--launch` / `--no-launch`），以及 `spm mcp`（MCP JSON-RPC 2.0 over stdio）和 `spm config print-mcp`（生成客户端配置模板）。

## 持久化与运行态文件边界

所有路径沿用 `directories::ProjectDirs::from("app", "SpMusic", "SpMusic")`：

| 文件 | 位置 | 用途 |
| --- | --- | --- |
| `ai-control-settings.json` | `config_dir` | 主开关、协议开关、端口、鉴权开关与 13 个细项权限（原子写入） |
| `ai-control-token` | `config_dir` | 64 位十六进制本地 Bearer 令牌（Unix 下权限 `0600`） |
| `ai-control-runtime.json` | `data_dir` | 桌面端运行中写入的实际监听 URL、端口、PID、可执行文件路径与能力摘要；退出时清理 |

## 安全边界

- **默认关闭**：主开关 `enabled` 默认为 `false`；高风险文件写入权限（`writeTags`、`embedLyrics`、`deleteFiles`）与 `manageFolders` 默认均为 `false`，即使开启主开关也需用户逐项放开。
- **仅本机回环**：服务端严格绑定 `127.0.0.1`，不对外网网卡监听。
- **令牌鉴权**：默认启用 `requireAuthToken`，`/rpc` 与 `/mcp` 校验 `Authorization: Bearer <token>`（使用常量时间字节比较）。
- **DNS Rebinding 防护**：`/mcp` 路由校验 `Origin` 头，若存在非 `http(s)://localhost` / `http(s)://127.0.0.1` / `http(s)://[::1]` 来源则直接返回 `403`。
- **只读与破坏性隔离**：`audio_save_tags` 与 `audio_embed_lyrics` 继续拦截全部加密音频，返回只读错误。常规查询默认不返回封面 Base64，歌词按需单独查询。
- **MCP 动态工具面**：`tools/list` 按当前已开启权限动态暴露工具，并始终保留 `spmusic_get_capabilities`，便于 AI 明确提示用户需要开启哪项权限。

## 权限小项与 Action / MCP Tool 映射

| 分组 | 权限键 | 默认值 | 对应 Action | 对应 MCP Tool |
| --- | --- | --- | --- | --- |
| 读取与查询 | `readStatus` | 开启 | `status.get` | `spmusic_get_status` |
| 读取与查询 | `readLibrary` | 开启 | `library.search`, `library.tracks`, `library.folders.list`, `library.playlists.list`, `library.streams.list`, `queue.get` | `spmusic_search_library`, `spmusic_list_tracks`, `spmusic_list_playlists` |
| 读取与查询 | `readDetails` | 开启 | `track.info`, `track.lyrics`, `track.analyze`, `equalizer.get` | `spmusic_get_track_info`, `spmusic_get_lyrics`, `spmusic_analyze_track` |
| 播放与音效 | `controlPlayback` | 开启 | `playback.*`, `queue.play_track`, `library.playlists.play` | `spmusic_playback_control`, `spmusic_play_track` |
| 播放与音效 | `controlQueue` | 开启 | `queue.add`, `queue.clear`, `queue.mode` | `spmusic_manage_queue` |
| 播放与音效 | `controlEqualizer` | 开启 | `equalizer.set` | `spmusic_equalizer` |
| 播放与音效 | `controlWindow` | 开启 | `window.control` | `spmusic_window_control` |
| 媒体库整理 | `writeRatings` | 开启 | `track.rating.set` | `spmusic_set_rating` |
| 媒体库整理 | `managePlaylists` | 开启 | `library.playlists.add_tracks`, `library.playlists.delete`, `library.streams.add`, `library.streams.remove` | `spmusic_manage_playlists`, `spmusic_manage_streams` |
| 媒体库整理 | `manageFolders` | 关闭 | `library.folders.add`, `library.folders.scan` | `spmusic_manage_folders` |
| 高风险写入 | `writeTags` | 关闭 | `track.tags.save` | `spmusic_save_tags` |
| 高风险写入 | `embedLyrics` | 关闭 | `track.lyrics.embed` | `spmusic_embed_lyrics` |
| 高风险写入 | `deleteFiles` | 关闭 | `library.tracks.delete` | `spmusic_delete_files` |

`capabilities.get`（MCP Tool：`spmusic_get_capabilities`）在主开关开启时始终可用。

## Tauri 命令与事件契约

- 命令：
  - `ai_control_get_settings`：返回 `{ settings, tokenPreview, token }`
  - `ai_control_update_settings`：校验端口与字段，持久化并即时启停/重启本地 HTTP 服务
  - `ai_control_get_status`：返回监听状态、端口、实际地址、运行时路径、CLI 状态与已启用权限数
  - `ai_control_regenerate_token`：重新生成并持久化 Bearer 令牌
  - `ai_control_reset_settings`：恢复默认配置并同步服务端状态
  - `ai_control_get_audit_log` / `ai_control_clear_audit_log`：读取或清空最近操作记录
  - `ai_control_bridge_reply`：前端回传桥接执行结果
- 事件：
  - `spmusic://ai-control-request`（后端 → 主窗口）：payload 为 `{ requestId, action, params }`
