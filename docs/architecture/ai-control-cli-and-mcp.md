---
doc_id: "ARCH-AI-CONTROL-CLI-MCP"
title: "接入 AI 操作（CLI 与 MCP）架构契约"
doc_type: "architecture"
status: "active"
owner_agent: "lead"
version_scope: "project"
created: "2026-12-29"
updated: "2026-12-30"
source_documents:
  - "docs/architecture/index.md"
  - "src-tauri/src/lib.rs"
  - "src-tauri/src/app_paths.rs"
---

# 接入 AI 操作（CLI 与 MCP）架构契约

## 目标

为 SpMusic 提供可由用户自由开启、关闭并按细项授权的本地 AI 控制能力，使对话式 AI（MCP 客户端）、终端 Agent 与 Computer Use 工具都能通过统一、结构化、低风险的本地接口操作播放器，同时保持现有单实例桌面架构、音频线程安全与加密音频只读边界不变。

## Dot 与本地调用约定

Dot 具备本地命令执行能力时可直接使用同版本播放器旁的 spm.exe。Dot 是否发现 MCP 工具取决于当前会话实际提供的工具，其他客户端的注册不会改变此会话。具体操作见 [Dot 本地操作](#dot-本地操作)。

- library.search 返回截断前的 totalTracks。tracks 按 limit 截取，不能根据返回数组的长度判断全库唯一性。
- queue.play_track 接受一个非空 path 或 id。可选 scope 按搜索结果原值限定来源。不同路径共用同一个 ID 时返回 AMBIGUOUS_TRACK，未找到返回 NOT_FOUND，播放器未能载入返回 PLAYBACK_FAILED。命令只请求指定曲目，最终状态需通过 status.get 核对。
- 既有回环连接、令牌认证、主开关、CLI 与 MCP (Stdio) 开关及各项能力授权继续生效。示例不自动启动桌面端，不打印认证信息。

## Dot 本地操作

### 构建与发现

在仓库根目录安装项目依赖后运行 `npm run build:desktop`。该命令执行前端构建和锁定 Cargo 依赖的 Tauri 构建，跳过安装包。一起分发 `src-tauri/target/release/app.exe` 和同目录的 `spm.exe`。调试版用 `npm run build:desktop:debug`，输出目录换成 `debug`。仅运行 `npm run build` 只生成前端，日常开发启动也不要假定已更新 CLI。常规 Tauri 发布构建会编译两个二进制文件，安装包是否包含 CLI 需另验。运行时在播放器旁查找 CLI，无需修改 PATH。

用户手动启动对应播放器，在「设置 → 行为 → 接入 AI 操作」明确开启「启用 AI 操作」和「允许 CLI 与 MCP (Stdio)」。查询需「读取播放状态」「搜索与浏览媒体库」，指定曲目和暂停另需「播放控制」。保持令牌认证和本机回环限制，不需要打开 HTTP MCP、队列管理、写入或删除权限。未获授权时停止并告知缺少哪项权限。不要读取、粘贴或记录令牌。

### Dot 通过本机命令执行

仅在 Dot 有本机执行权限时使用。可从「CLI / Dot / Agent」复制 PowerShell 示例，或把下方路径换成当前播放器旁的绝对路径。逐条检查退出码，失败即停止。传参时将关键词和路径作为独立参数，勿将搜索结果拼成可执行代码。

```powershell
$spm = 'D:\spmusic\src-tauri\target\release\spm.exe'
& $spm --no-launch config print-mcp --client dot
& $spm --no-launch --json status
& $spm --no-launch --json search '歌曲关键词' --limit 20
```

成功时标准输出是数据本身。仅当用户要求播放、`totalTracks` 为 1 且唯一结果符合要求时直接选用。零首报告未找到。多首展示歌名、歌手、专辑和路径，等待用户指定，必要时缩小搜索范围。不得用第一项、模糊歌名或猜测的 ID 播放。未知意图先澄清。

```powershell
# $selected 是已确认的搜索结果对象。以下两种播放方式只选一种。
& $spm --no-launch --json play-track --path $selected.sourcePath
# & $spm --no-launch --json play-track --id $selected.id
& $spm --no-launch --json status
# 用户要求暂停时执行
& $spm --no-launch --json pause
& $spm --no-launch --json status
```

核对 `currentTrack.sourcePath` 和 `phase`（playing 或 paused），未确认就报告未确认。错误看 `$LASTEXITCODE` 和标准错误的 `error.code`。4 / APP_NOT_RUNNING 表示本机控制服务不可达，请用户确认播放器和主开关。3 表示认证、通道或权限受限，2 表示参数或操作无效。NOT_FOUND、AMBIGUOUS_TRACK、PLAYBACK_FAILED 分别报告未找到、需明确路径、载入失败，不能自动改播其他歌曲。

### Dot 通过 MCP

只有 Dot 会话实际提供对应工具时才能直接调用。其他客户端注册、生成配置、列出工具均不能证明 Dot 已连接播放器。支持 stdio 的宿主可使用上述绝对路径及参数数组 `["--no-launch","mcp"]`。每行一条 UTF-8 JSON-RPC 消息，依次发送 `initialize`、`notifications/initialized`、`tools/list`、`tools/call`。列表受权限过滤。用 `spmusic_get_status` 查询，`spmusic_search_library` 传 query 和 limit，按相同确认规则向 `spmusic_play_track` 传 path 或 id 与原始 scope，暂停用 `spmusic_playback_control` 传 `{"command":"pause"}`。检查协议错误与 `result.isError`，成功读取 `result.structuredContent` 并回查状态。

### 隔离验收

```powershell
node tools/check-dot.mjs --offline
$fixture = node tools/check-dot.mjs --prepare
```

离线检查仅对无服务的本机端口使用临时凭据。准备命令在 .local-handoff/dot-check 下新建三个 20 秒静音 WAV。两条命令均不启动播放器。实机验收只在用户明确同意的独立 Windows 测试账户或虚拟机中完成，不能仅靠复制 exe 隔离用户配置。在该环境运行准备命令，手动启动同版播放器，按上文授权，仅将 $fixture 指向的目录加入空测试库，等待扫描结束并保持空闲。

```powershell
node tools/check-dot.mjs --live "$fixture"
```

实机模式检查两端曲库、路径、静音文件内容及初始状态。验证空结果与重名截断不触发播放，再由 CLI 按路径播放唯一曲目、MCP 暂停，由 MCP 按 ID 与 scope 播放预先指定的 twins-B、CLI 暂停，每步双方回读。该模式会改变测试账户的播放状态和历史，不得在日常曲库运行。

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
