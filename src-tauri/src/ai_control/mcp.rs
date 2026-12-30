use serde_json::{json, Value};

use crate::ai_control::{
    protocol::RpcError,
    settings::{AiControlPermissions, AiControlSettings, PermissionKey},
};

pub const SUPPORTED_PROTOCOL_VERSION: &str = "2025-03-26";

pub struct ToolSpec {
    pub name: &'static str,
    pub description: &'static str,
    pub permission: Option<PermissionKey>,
    pub read_only: bool,
    pub destructive: bool,
    pub schema: fn() -> Value,
}

fn schema_empty() -> Value {
    json!({
        "type": "object",
        "properties": {},
        "additionalProperties": false
    })
}

fn schema_playback() -> Value {
    json!({
        "type": "object",
        "properties": {
            "command": {
                "type": "string",
                "enum": ["play", "pause", "toggle", "stop", "next", "previous", "seek", "volume"]
            },
            "path": { "type": "string", "description": "可选：要播放的本地音频路径或流 URL" },
            "positionMs": { "type": "integer", "minimum": 0, "description": "seek 目标位置（毫秒）" },
            "volume": { "type": "number", "minimum": 0, "maximum": 1, "description": "音量（0.0 到 1.0）" },
            "restart": { "type": "boolean", "description": "是否从头播放" }
        },
        "required": ["command"]
    })
}

fn schema_search() -> Value {
    json!({
        "type": "object",
        "properties": {
            "query": { "type": "string", "description": "搜索关键词（歌名、艺人、专辑、文件名）" },
            "limit": { "type": "integer", "minimum": 1, "maximum": 100, "default": 20 }
        },
        "required": ["query"]
    })
}

fn schema_tracks() -> Value {
    json!({
        "type": "object",
        "properties": {
            "limit": { "type": "integer", "minimum": 1, "maximum": 200, "default": 50 },
            "offset": { "type": "integer", "minimum": 0, "default": 0 }
        }
    })
}

fn schema_play_track() -> Value {
    json!({
        "type": "object",
        "properties": {
            "path": { "type": "string", "description": "歌曲本地路径或流 URL" },
            "id": { "type": "string", "description": "曲目 ID" },
            "scope": { "type": "string", "description": "可选：所属播放列表 scope" }
        }
    })
}

fn schema_queue() -> Value {
    json!({
        "type": "object",
        "properties": {
            "action": { "type": "string", "enum": ["get", "add", "clear", "mode"] },
            "paths": { "type": "array", "items": { "type": "string" } },
            "position": { "type": "string", "enum": ["next", "end"] },
            "shuffle": { "type": "string", "enum": ["off", "songs", "all", "cycle"] },
            "repeat": { "type": "string", "enum": ["off", "all", "one", "cycle"] }
        },
        "required": ["action"]
    })
}

fn schema_manage_playlists() -> Value {
    json!({
        "type": "object",
        "properties": {
            "action": { "type": "string", "enum": ["play", "addTracks", "delete"] },
            "name": { "type": "string", "description": "播放列表名称" },
            "sourcePath": { "type": "string", "description": "播放列表来源路径或 scope" },
            "trackPaths": { "type": "array", "items": { "type": "string" } },
            "sourcePaths": { "type": "array", "items": { "type": "string" } }
        },
        "required": ["action"]
    })
}

fn schema_manage_streams() -> Value {
    json!({
        "type": "object",
        "properties": {
            "action": { "type": "string", "enum": ["list", "add", "remove"] },
            "url": { "type": "string" },
            "title": { "type": "string" },
            "ids": { "type": "array", "items": { "type": "string" } }
        },
        "required": ["action"]
    })
}

fn schema_manage_folders() -> Value {
    json!({
        "type": "object",
        "properties": {
            "action": { "type": "string", "enum": ["list", "add", "scan"] },
            "path": { "type": "string" },
            "full": { "type": "boolean" }
        },
        "required": ["action"]
    })
}

fn schema_optional_path() -> Value {
    json!({
        "type": "object",
        "properties": {
            "path": { "type": "string", "description": "可选：歌曲绝对路径，默认当前播放曲目" }
        }
    })
}

fn schema_rating() -> Value {
    json!({
        "type": "object",
        "properties": {
            "path": { "type": "string" },
            "id": { "type": "string" },
            "stars": { "type": "integer", "minimum": 0, "maximum": 5 },
            "feedback": { "type": "string", "enum": ["like", "dislike", "none"] }
        }
    })
}

fn schema_equalizer() -> Value {
    json!({
        "type": "object",
        "properties": {
            "action": { "type": "string", "enum": ["get", "set"] },
            "enabled": { "type": "boolean" },
            "preset": { "type": "string" },
            "gain": { "type": "number" },
            "bass": { "type": "number" },
            "treble": { "type": "number" },
            "speed": { "type": "number" },
            "reverb": { "type": "boolean" }
        },
        "required": ["action"]
    })
}

fn schema_window() -> Value {
    json!({
        "type": "object",
        "properties": {
            "target": { "type": "string", "enum": ["main", "desktopLyrics"], "default": "main" },
            "action": { "type": "string", "enum": ["show", "hide", "toggle"] }
        },
        "required": ["action"]
    })
}

fn schema_save_tags() -> Value {
    json!({
        "type": "object",
        "properties": {
            "path": { "type": "string" },
            "version": { "type": "string" },
            "changes": { "type": "object", "additionalProperties": { "type": "string" } }
        },
        "required": ["path", "changes"]
    })
}

fn schema_embed_lyrics() -> Value {
    json!({
        "type": "object",
        "properties": {
            "path": { "type": "string" },
            "lyrics": { "type": "string" }
        },
        "required": ["path", "lyrics"]
    })
}

fn schema_delete_files() -> Value {
    json!({
        "type": "object",
        "properties": {
            "paths": { "type": "array", "items": { "type": "string" } },
            "keepPlaylistEntries": { "type": "boolean", "default": false }
        },
        "required": ["paths"]
    })
}

pub const TOOLS: &[ToolSpec] = &[
    ToolSpec {
        name: "spmusic_get_capabilities",
        description: "查看 SpMusic 当前已开启的 AI 控制权限与可用能力。",
        permission: None,
        read_only: true,
        destructive: false,
        schema: schema_empty,
    },
    ToolSpec {
        name: "spmusic_get_status",
        description: "获取 SpMusic 当前播放状态、进度、音量、播放模式和当前曲目摘要。",
        permission: Some(PermissionKey::ReadStatus),
        read_only: true,
        destructive: false,
        schema: schema_empty,
    },
    ToolSpec {
        name: "spmusic_playback_control",
        description: "控制播放：play/pause/toggle/stop/next/previous/seek/volume。",
        permission: Some(PermissionKey::ControlPlayback),
        read_only: false,
        destructive: false,
        schema: schema_playback,
    },
    ToolSpec {
        name: "spmusic_search_library",
        description: "按关键词搜索媒体库中的歌曲、艺人、专辑或播放列表。",
        permission: Some(PermissionKey::ReadLibrary),
        read_only: true,
        destructive: false,
        schema: schema_search,
    },
    ToolSpec {
        name: "spmusic_list_tracks",
        description: "分页列出 SpMusic 媒体库歌曲摘要。",
        permission: Some(PermissionKey::ReadLibrary),
        read_only: true,
        destructive: false,
        schema: schema_tracks,
    },
    ToolSpec {
        name: "spmusic_play_track",
        description: "立即播放指定的歌曲（按 path 或 id）。",
        permission: Some(PermissionKey::ControlPlayback),
        read_only: false,
        destructive: false,
        schema: schema_play_track,
    },
    ToolSpec {
        name: "spmusic_manage_queue",
        description: "查看、添加、清空播放队列或切换随机/循环模式。",
        permission: Some(PermissionKey::ControlQueue),
        read_only: false,
        destructive: false,
        schema: schema_queue,
    },
    ToolSpec {
        name: "spmusic_list_playlists",
        description: "列出 SpMusic 已注册的播放列表摘要。",
        permission: Some(PermissionKey::ReadLibrary),
        read_only: true,
        destructive: false,
        schema: schema_empty,
    },
    ToolSpec {
        name: "spmusic_manage_playlists",
        description: "播放指定播放列表、向歌单添加歌曲或移除歌单。",
        permission: Some(PermissionKey::ManagePlaylists),
        read_only: false,
        destructive: false,
        schema: schema_manage_playlists,
    },
    ToolSpec {
        name: "spmusic_manage_streams",
        description: "查看、添加或移除网络电台/音频流。",
        permission: Some(PermissionKey::ManagePlaylists),
        read_only: false,
        destructive: false,
        schema: schema_manage_streams,
    },
    ToolSpec {
        name: "spmusic_manage_folders",
        description: "查看、添加音乐文件夹或触发媒体库扫描。",
        permission: Some(PermissionKey::ManageFolders),
        read_only: false,
        destructive: false,
        schema: schema_manage_folders,
    },
    ToolSpec {
        name: "spmusic_get_track_info",
        description: "读取歌曲的标签元数据与音频格式属性（不含封面二进制数据）。",
        permission: Some(PermissionKey::ReadDetails),
        read_only: true,
        destructive: false,
        schema: schema_optional_path,
    },
    ToolSpec {
        name: "spmusic_get_lyrics",
        description: "按需读取当前歌曲或指定路径歌曲的歌词。",
        permission: Some(PermissionKey::ReadDetails),
        read_only: true,
        destructive: false,
        schema: schema_optional_path,
    },
    ToolSpec {
        name: "spmusic_analyze_track",
        description: "分析歌曲的响度、动态范围、峰值与采样统计。",
        permission: Some(PermissionKey::ReadDetails),
        read_only: true,
        destructive: false,
        schema: schema_optional_path,
    },
    ToolSpec {
        name: "spmusic_set_rating",
        description: "设置歌曲的星级评分（0-5）或赞/踩反馈。",
        permission: Some(PermissionKey::WriteRatings),
        read_only: false,
        destructive: false,
        schema: schema_rating,
    },
    ToolSpec {
        name: "spmusic_equalizer",
        description: "读取或调整均衡器与音效参数。",
        permission: Some(PermissionKey::ControlEqualizer),
        read_only: false,
        destructive: false,
        schema: schema_equalizer,
    },
    ToolSpec {
        name: "spmusic_window_control",
        description: "显示、隐藏或切换主窗口与桌面歌词浮窗。",
        permission: Some(PermissionKey::ControlWindow),
        read_only: false,
        destructive: false,
        schema: schema_window,
    },
    ToolSpec {
        name: "spmusic_save_tags",
        description: "修改本地音频文件标签（高风险，默认关闭，加密音频只读）。",
        permission: Some(PermissionKey::WriteTags),
        read_only: false,
        destructive: true,
        schema: schema_save_tags,
    },
    ToolSpec {
        name: "spmusic_embed_lyrics",
        description: "将歌词写入本地音频文件（高风险，默认关闭，加密音频只读）。",
        permission: Some(PermissionKey::EmbedLyrics),
        read_only: false,
        destructive: true,
        schema: schema_embed_lyrics,
    },
    ToolSpec {
        name: "spmusic_delete_files",
        description: "删除本地音乐文件（高风险，默认关闭）。",
        permission: Some(PermissionKey::DeleteFiles),
        read_only: false,
        destructive: true,
        schema: schema_delete_files,
    },
];

pub fn build_tools_list(permissions: Option<&AiControlPermissions>) -> Vec<Value> {
    TOOLS
        .iter()
        .filter(|spec| match (spec.permission, permissions) {
            (None, _) => true,
            (Some(key), Some(perms)) => perms.is_enabled(key),
            (Some(_), None) => true,
        })
        .map(|spec| {
            json!({
                "name": spec.name,
                "description": spec.description,
                "inputSchema": (spec.schema)(),
                "annotations": {
                    "readOnlyHint": spec.read_only,
                    "destructiveHint": spec.destructive,
                }
            })
        })
        .collect()
}

pub fn build_resources_list() -> Vec<Value> {
    vec![
        json!({
            "uri": "spmusic://capabilities",
            "name": "SpMusic AI Capabilities",
            "description": "当前已开启的 AI 操作权限列表",
            "mimeType": "application/json"
        }),
        json!({
            "uri": "spmusic://now-playing",
            "name": "Now Playing",
            "description": "当前播放状态与曲目信息",
            "mimeType": "application/json"
        }),
        json!({
            "uri": "spmusic://queue",
            "name": "Playback Queue",
            "description": "当前播放队列",
            "mimeType": "application/json"
        }),
        json!({
            "uri": "spmusic://playlists",
            "name": "Playlists",
            "description": "已注册的播放列表摘要",
            "mimeType": "application/json"
        }),
    ]
}

pub fn map_tool_to_rpc(name: &str, args: &Value) -> Result<(String, Value), RpcError> {
    let params = if args.is_null() {
        json!({})
    } else {
        args.clone()
    };
    match name {
        "spmusic_get_capabilities" => Ok(("capabilities.get".into(), json!({}))),
        "spmusic_get_status" => Ok(("status.get".into(), json!({}))),
        "spmusic_playback_control" => {
            let cmd = params
                .get("command")
                .and_then(Value::as_str)
                .ok_or_else(|| RpcError::invalid_params("缺少 command 参数"))?;
            let action = match cmd {
                "play" => "playback.play",
                "pause" => "playback.pause",
                "toggle" => "playback.toggle",
                "stop" => "playback.stop",
                "next" => "playback.next",
                "previous" => "playback.previous",
                "seek" => "playback.seek",
                "volume" => "playback.volume",
                _ => return Err(RpcError::invalid_params(format!("未知播放命令：{cmd}"))),
            };
            Ok((action.into(), params))
        }
        "spmusic_search_library" => Ok(("library.search".into(), params)),
        "spmusic_list_tracks" => Ok(("library.tracks".into(), params)),
        "spmusic_play_track" => Ok(("queue.play_track".into(), params)),
        "spmusic_manage_queue" => {
            let action = match params.get("action").and_then(Value::as_str) {
                Some("get") => "queue.get",
                Some("add") => "queue.add",
                Some("clear") => "queue.clear",
                Some("mode") => "queue.mode",
                _ => return Err(RpcError::invalid_params("action 必须是 get/add/clear/mode")),
            };
            Ok((action.into(), params))
        }
        "spmusic_list_playlists" => Ok(("library.playlists.list".into(), json!({}))),
        "spmusic_manage_playlists" => {
            let action = match params.get("action").and_then(Value::as_str) {
                Some("play") => "library.playlists.play",
                Some("addTracks") => "library.playlists.add_tracks",
                Some("delete") => "library.playlists.delete",
                _ => return Err(RpcError::invalid_params("action 必须是 play/addTracks/delete")),
            };
            Ok((action.into(), params))
        }
        "spmusic_manage_streams" => {
            let action = match params.get("action").and_then(Value::as_str) {
                Some("list") => "library.streams.list",
                Some("add") => "library.streams.add",
                Some("remove") => "library.streams.remove",
                _ => return Err(RpcError::invalid_params("action 必须是 list/add/remove")),
            };
            Ok((action.into(), params))
        }
        "spmusic_manage_folders" => {
            let action = match params.get("action").and_then(Value::as_str) {
                Some("list") => "library.folders.list",
                Some("add") => "library.folders.add",
                Some("scan") => "library.folders.scan",
                _ => return Err(RpcError::invalid_params("action 必须是 list/add/scan")),
            };
            Ok((action.into(), params))
        }
        "spmusic_get_track_info" => Ok(("track.info".into(), params)),
        "spmusic_get_lyrics" => Ok(("track.lyrics".into(), params)),
        "spmusic_analyze_track" => Ok(("track.analyze".into(), params)),
        "spmusic_set_rating" => Ok(("track.rating.set".into(), params)),
        "spmusic_equalizer" => {
            let action = match params.get("action").and_then(Value::as_str) {
                Some("get") => "equalizer.get",
                Some("set") => "equalizer.set",
                _ => return Err(RpcError::invalid_params("action 必须是 get/set")),
            };
            Ok((action.into(), params))
        }
        "spmusic_window_control" => Ok(("window.control".into(), params)),
        "spmusic_save_tags" => Ok(("track.tags.save".into(), params)),
        "spmusic_embed_lyrics" => Ok(("track.lyrics.embed".into(), params)),
        "spmusic_delete_files" => Ok(("library.tracks.delete".into(), params)),
        _ => Err(RpcError::new("UNKNOWN_TOOL", format!("未知的 MCP 工具：{name}"))),
    }
}

pub fn map_resource_to_action(uri: &str) -> Result<&'static str, RpcError> {
    match uri {
        "spmusic://capabilities" => Ok("capabilities.get"),
        "spmusic://now-playing" => Ok("status.get"),
        "spmusic://queue" => Ok("queue.get"),
        "spmusic://playlists" => Ok("library.playlists.list"),
        _ => Err(RpcError::new("NOT_FOUND", format!("未知的资源：{uri}"))),
    }
}

pub fn handle_json_rpc<F>(
    message: &Value,
    settings: Option<&AiControlSettings>,
    mut execute: F,
) -> Option<Value>
where
    F: FnMut(&str, Value) -> Result<Value, RpcError>,
{
    let id = message.get("id").cloned();
    let method = message.get("method").and_then(Value::as_str).unwrap_or("");
    let params = message.get("params").cloned().unwrap_or_else(|| json!({}));

    // 通知类消息没有 id，不需要回复
    if method.starts_with("notifications/") || (id.is_none() && method == "initialized") {
        return None;
    }

    let response_id = id.unwrap_or(Value::Null);
    match method {
        "initialize" => {
            let requested = params
                .get("protocolVersion")
                .and_then(Value::as_str)
                .unwrap_or(SUPPORTED_PROTOCOL_VERSION);
            let version = match requested {
                "2024-11-05" | "2025-03-26" => requested,
                _ => SUPPORTED_PROTOCOL_VERSION,
            };
            Some(json!({
                "jsonrpc": "2.0",
                "id": response_id,
                "result": {
                    "protocolVersion": version,
                    "capabilities": {
                        "tools": { "listChanged": true },
                        "resources": { "subscribe": false, "listChanged": false }
                    },
                    "serverInfo": {
                        "name": "spmusic",
                        "version": env!("CARGO_PKG_VERSION")
                    }
                }
            }))
        }
        "ping" => Some(json!({ "jsonrpc": "2.0", "id": response_id, "result": {} })),
        "tools/list" => {
            let perms = settings.map(|item| &item.permissions);
            Some(json!({
                "jsonrpc": "2.0",
                "id": response_id,
                "result": { "tools": build_tools_list(perms) }
            }))
        }
        "tools/call" => {
            let Some(name) = params.get("name").and_then(Value::as_str) else {
                return Some(jsonrpc_error(response_id, -32602, "缺少工具名称 name"));
            };
            let args = params.get("arguments").cloned().unwrap_or_else(|| json!({}));
            match map_tool_to_rpc(name, &args).and_then(|(action, rpc_params)| execute(&action, rpc_params)) {
                Ok(data) => Some(json!({
                    "jsonrpc": "2.0",
                    "id": response_id,
                    "result": {
                        "content": [{
                            "type": "text",
                            "text": serde_json::to_string_pretty(&data).unwrap_or_else(|_| data.to_string())
                        }],
                        "structuredContent": data,
                        "isError": false
                    }
                })),
                Err(error) => Some(json!({
                    "jsonrpc": "2.0",
                    "id": response_id,
                    "result": {
                        "content": [{
                            "type": "text",
                            "text": format!("[{}] {}", error.code, error.message)
                        }],
                        "isError": true
                    }
                })),
            }
        }
        "resources/list" => Some(json!({
            "jsonrpc": "2.0",
            "id": response_id,
            "result": { "resources": build_resources_list() }
        })),
        "resources/read" => {
            let Some(uri) = params.get("uri").and_then(Value::as_str) else {
                return Some(jsonrpc_error(response_id, -32602, "缺少资源 uri"));
            };
            match map_resource_to_action(uri).and_then(|action| execute(action, json!({}))) {
                Ok(data) => Some(json!({
                    "jsonrpc": "2.0",
                    "id": response_id,
                    "result": {
                        "contents": [{
                            "uri": uri,
                            "mimeType": "application/json",
                            "text": serde_json::to_string_pretty(&data).unwrap_or_else(|_| data.to_string())
                        }]
                    }
                })),
                Err(error) => Some(jsonrpc_error(response_id, -32000, &error.message)),
            }
        }
        _ => Some(jsonrpc_error(
            response_id,
            -32601,
            &format!("不支持的 MCP 方法：{method}"),
        )),
    }
}

fn jsonrpc_error(id: Value, code: i32, message: &str) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "error": { "code": code, "message": message }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tools_list_reflects_enabled_permissions() {
        let mut perms = AiControlPermissions::default();
        let default_tools = build_tools_list(Some(&perms));
        assert!(default_tools.iter().any(|t| t["name"] == "spmusic_get_status"));
        assert!(!default_tools.iter().any(|t| t["name"] == "spmusic_delete_files"));
        assert!(!default_tools.iter().any(|t| t["name"] == "spmusic_save_tags"));

        perms.delete_files = true;
        let expanded = build_tools_list(Some(&perms));
        assert!(expanded.iter().any(|t| t["name"] == "spmusic_delete_files"));
    }

    #[test]
    fn handle_initialize_and_tool_call() {
        let init = handle_json_rpc(
            &json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize", "params": { "protocolVersion": "2025-03-26" } }),
            None,
            |_, _| Ok(json!({})),
        )
        .unwrap();
        assert_eq!(init["result"]["protocolVersion"], "2025-03-26");

        let called = handle_json_rpc(
            &json!({
                "jsonrpc": "2.0",
                "id": 2,
                "method": "tools/call",
                "params": { "name": "spmusic_playback_control", "arguments": { "command": "pause" } }
            }),
            None,
            |action, _| {
                assert_eq!(action, "playback.pause");
                Ok(json!({ "phase": "paused" }))
            },
        )
        .unwrap();
        assert_eq!(called["result"]["isError"], false);
        assert_eq!(called["result"]["structuredContent"]["phase"], "paused");
    }
}
