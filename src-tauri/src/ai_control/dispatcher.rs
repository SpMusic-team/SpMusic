use std::{
    collections::{BTreeMap, VecDeque},
    path::Path,
    sync::{
        atomic::{AtomicU64, Ordering},
        Mutex,
    },
    time::Duration,
};

use serde_json::{json, Value};
use tauri::{AppHandle, Manager};

use crate::{
    ai_control::{
        bridge::AiControlBridge,
        protocol::{now_ms, AiAuditEntry, RpcError, RpcRequest},
        settings::{AiControlSettings, PermissionKey},
    },
    audio::{
        current_output_info, AudioController, AudioEmbedLyricsInput, AudioLoadAndPlayInput,
        AudioSeekInput, AudioSetVolumeInput,
    },
    desktop_lyrics,
    library_deletion::{delete_tracks, DeleteMode, DeleteTracksInput},
    library_folders::LibraryFolderRegistry,
    library_playlists::{DeletePlaylistsInput, DeletePlaylistsMode, LibraryPlaylistRegistry},
    library_streams::{AddStreamInput, LibraryStreamRegistry, RemoveStreamsInput},
    system_tray,
};

const MAX_AUDIT_ENTRIES: usize = 50;
const DEFAULT_BRIDGE_TIMEOUT: Duration = Duration::from_secs(10);
const SCAN_BRIDGE_TIMEOUT: Duration = Duration::from_secs(60);

pub struct AiAuditLog {
    next_id: AtomicU64,
    entries: Mutex<VecDeque<AiAuditEntry>>,
}

impl Default for AiAuditLog {
    fn default() -> Self {
        Self {
            next_id: AtomicU64::new(1),
            entries: Mutex::new(VecDeque::with_capacity(MAX_AUDIT_ENTRIES)),
        }
    }
}

impl AiAuditLog {
    pub fn record(
        &self,
        source: &str,
        action: &str,
        permission: Option<PermissionKey>,
        ok: bool,
        summary: impl Into<String>,
    ) {
        let entry = AiAuditEntry {
            id: self.next_id.fetch_add(1, Ordering::Relaxed),
            timestamp_ms: now_ms(),
            source: source.to_string(),
            action: action.to_string(),
            permission: permission.map(|item| item.as_str().to_string()),
            ok,
            summary: summary.into(),
        };
        if let Ok(mut entries) = self.entries.lock() {
            if entries.len() >= MAX_AUDIT_ENTRIES {
                entries.pop_front();
            }
            entries.push_back(entry);
        }
    }

    pub fn list(&self) -> Vec<AiAuditEntry> {
        self.entries
            .lock()
            .map(|entries| entries.iter().rev().cloned().collect())
            .unwrap_or_default()
    }

    pub fn clear(&self) {
        if let Ok(mut entries) = self.entries.lock() {
            entries.clear();
        }
    }
}

pub fn dispatch(
    app: &AppHandle,
    settings: &AiControlSettings,
    bridge: &AiControlBridge,
    audit: &AiAuditLog,
    request: &RpcRequest,
) -> Result<Value, RpcError> {
    let action = request.action.as_str();
    let source = if request.source.is_empty() {
        "cli"
    } else {
        request.source.as_str()
    };

    let permission = match settings.check_action(action) {
        Ok(permission) => permission,
        Err(error) => {
            audit.record(source, action, None, false, format!("拒绝：{}", error.message));
            return Err(error);
        }
    };

    let result = execute_action(app, settings, bridge, action, &request.params);
    match &result {
        Ok(_) => audit.record(source, action, permission, true, "执行成功"),
        Err(error) => audit.record(
            source,
            action,
            permission,
            false,
            format!("失败：{}", error.message),
        ),
    }
    result
}

fn execute_action(
    app: &AppHandle,
    settings: &AiControlSettings,
    bridge: &AiControlBridge,
    action: &str,
    params: &Value,
) -> Result<Value, RpcError> {
    match action {
        "capabilities.get" => Ok(build_capabilities(settings)),

        "status.get" => handle_status_get(app, bridge),

        "playback.play" => {
            if let Some(path) = opt_str(params, "path").or_else(|| opt_str(params, "url")) {
                let audio = app.state::<AudioController>();
                let result = audio
                    .load_and_play(AudioLoadAndPlayInput {
                        path: path.to_string(),
                        request_id: now_ms(),
                        initial_position_ms: opt_u64(params, "initialPositionMs"),
                    })
                    .map_err(|error| RpcError::new("AUDIO_ERROR", error.message))?;
                AiControlBridge::notify_frontend(
                    app,
                    "sync.audio_state",
                    json!({ "path": path, "trackId": result.track_id }),
                );
                return Ok(json!({
                    "trackId": result.track_id,
                    "fileName": result.file_name,
                    "phase": result.state.phase,
                    "positionMs": result.state.position_ms,
                    "durationMs": result.state.duration_ms,
                    "volume": result.state.volume,
                }));
            }
            bridge_or_audio_playback(app, bridge, action, params)
        }

        "playback.pause" | "playback.stop" | "playback.seek" | "playback.volume" => {
            bridge_or_audio_playback(app, bridge, action, params)
        }

        "playback.toggle"
        | "playback.next"
        | "playback.previous"
        | "queue.play_track"
        | "queue.get"
        | "queue.add"
        | "queue.clear"
        | "queue.mode"
        | "library.search"
        | "library.tracks"
        | "library.playlists.play"
        | "library.playlists.add_tracks"
        | "track.rating.set"
        | "equalizer.get"
        | "equalizer.set" => bridge.call_frontend(app, action, params.clone(), DEFAULT_BRIDGE_TIMEOUT),

        "library.folders.list" => {
            let folders = app
                .state::<LibraryFolderRegistry>()
                .get()
                .map_err(|error| RpcError::internal(error.message))?;
            serde_json::to_value(folders).map_err(|error| RpcError::internal(error.to_string()))
        }

        "library.folders.add" => {
            let path = req_str(params, "path")?;
            let result = app
                .state::<LibraryFolderRegistry>()
                .add(path)
                .map_err(|error| RpcError::invalid_params(error.message))?;
            AiControlBridge::notify_frontend(
                app,
                "sync.folders_changed",
                json!({ "path": path }),
            );
            serde_json::to_value(result).map_err(|error| RpcError::internal(error.to_string()))
        }

        "library.folders.scan" => {
            bridge.call_frontend(app, action, params.clone(), SCAN_BRIDGE_TIMEOUT)
        }

        "library.playlists.list" => {
            if let Ok(value) =
                bridge.call_frontend(app, action, params.clone(), DEFAULT_BRIDGE_TIMEOUT)
            {
                return Ok(value);
            }
            let playlists = app
                .state::<LibraryPlaylistRegistry>()
                .get()
                .map_err(|error| RpcError::internal(error.message))?;
            let summary: Vec<Value> = playlists
                .into_iter()
                .map(|playlist| {
                    json!({
                        "name": playlist.directory_name,
                        "sourcePath": playlist.source_path,
                        "sourceKind": playlist.source_kind,
                        "trackCount": playlist.tracks.len(),
                    })
                })
                .collect();
            Ok(json!({ "playlists": summary }))
        }

        "library.playlists.delete" => {
            let source_paths = req_string_array(params, "sourcePaths")?;
            let result = app
                .state::<LibraryPlaylistRegistry>()
                .delete_playlists(DeletePlaylistsInput {
                    mode: DeletePlaylistsMode::List,
                    source_paths,
                })
                .map_err(|error| RpcError::new("LIBRARY_ERROR", error.message))?;
            AiControlBridge::notify_frontend(app, "sync.playlists_changed", Value::Null);
            serde_json::to_value(result).map_err(|error| RpcError::internal(error.to_string()))
        }

        "library.streams.list" => {
            let streams = app
                .state::<LibraryStreamRegistry>()
                .get()
                .map_err(|error| RpcError::internal(error.message))?;
            let items: Vec<Value> = streams
                .tracks
                .into_iter()
                .map(|track| {
                    json!({
                        "id": track.id,
                        "url": track.source_path,
                        "title": track.title.unwrap_or(track.file_name),
                        "stationName": track.station_name,
                    })
                })
                .collect();
            Ok(json!({ "streams": items }))
        }

        "library.streams.add" => {
            let url = req_str(params, "url")?.to_string();
            let title = opt_str(params, "title").map(str::to_string);
            let playlist = app
                .state::<LibraryStreamRegistry>()
                .add(AddStreamInput { url, title })
                .map_err(|error| RpcError::invalid_params(error.message))?;
            AiControlBridge::notify_frontend(app, "sync.streams_changed", Value::Null);
            Ok(json!({ "count": playlist.tracks.len() }))
        }

        "library.streams.remove" => {
            let ids = req_string_array(params, "ids")?;
            let playlist = app
                .state::<LibraryStreamRegistry>()
                .remove(RemoveStreamsInput { ids })
                .map_err(|error| RpcError::invalid_params(error.message))?;
            AiControlBridge::notify_frontend(app, "sync.streams_changed", Value::Null);
            Ok(json!({ "count": playlist.tracks.len() }))
        }

        "track.info" => handle_track_info(app, params),
        "track.lyrics" => handle_track_lyrics(app, bridge, params),
        "track.analyze" => handle_track_analyze(app, params),

        "window.control" => handle_window_control(app, params),

        "track.tags.save" => handle_save_tags(app, params),
        "track.lyrics.embed" => handle_embed_lyrics(app, params),
        "library.tracks.delete" => handle_delete_tracks(app, params),

        _ => Err(RpcError::new(
            "UNKNOWN_ACTION",
            format!("未知的操作：{action}"),
        )),
    }
}

pub fn build_capabilities(settings: &AiControlSettings) -> Value {
    let permissions: Vec<Value> = PermissionKey::ALL
        .iter()
        .map(|key| {
            json!({
                "key": key.as_str(),
                "label": key.label(),
                "enabled": settings.enabled && settings.permissions.is_enabled(*key),
                "configured": settings.permissions.is_enabled(*key),
            })
        })
        .collect();
    json!({
        "enabled": settings.enabled,
        "cliAndStdioEnabled": settings.cli_and_stdio_enabled,
        "httpMcpEnabled": settings.http_mcp_enabled,
        "httpPort": settings.http_port,
        "permissions": permissions,
        "enabledPermissionCount": settings.permissions.enabled_count(),
        "totalPermissionCount": PermissionKey::ALL.len(),
    })
}

fn handle_status_get(app: &AppHandle, bridge: &AiControlBridge) -> Result<Value, RpcError> {
    let audio = app.state::<AudioController>();
    let state = audio.get_state();
    let current_track = audio
        .get_current_track()
        .map_err(|error| RpcError::new("AUDIO_ERROR", error.message))?;
    let output = current_output_info();
    let frontend = bridge
        .call_frontend(app, "status.get", Value::Object(Default::default()), Duration::from_secs(3))
        .ok();
    let desktop_lyrics_visible = app.get_webview_window("desktop-lyrics").is_some();
    #[cfg(desktop)]
    let main_window_visible = app
        .get_webview_window("main")
        .and_then(|window| window.is_visible().ok())
        .unwrap_or(false);
    #[cfg(not(desktop))]
    let main_window_visible = app.get_webview_window("main").is_some();

    let track_json = current_track.map(|track| {
        json!({
            "id": track.id,
            "fileName": track.file_name,
            "sourcePath": track.source_path,
            "title": track.metadata.title,
            "artist": track.metadata.artist,
            "album": track.metadata.album,
            "durationMs": track.duration_ms,
            "hasEmbeddedLyrics": track.metadata.lyrics.as_deref().is_some_and(|s| !s.trim().is_empty()),
        })
    });

    Ok(json!({
        "phase": state.phase,
        "positionMs": state.position_ms,
        "durationMs": state.duration_ms,
        "volume": state.volume,
        "playbackRate": state.playback_rate,
        "currentTrack": track_json,
        "output": output.map(|info| json!({
            "method": info.method,
            "deviceName": info.device_name,
            "bitDepth": info.bit_depth,
            "sampleRateHz": info.sample_rate_hz,
        })),
        "mainWindowVisible": main_window_visible,
        "desktopLyricsVisible": desktop_lyrics_visible,
        "shuffleMode": frontend.as_ref().and_then(|value| value.get("shuffleMode")).cloned().unwrap_or(Value::Null),
        "repeatMode": frontend.as_ref().and_then(|value| value.get("repeatMode")).cloned().unwrap_or(Value::Null),
        "playlistName": frontend.as_ref().and_then(|value| value.get("playlistName")).cloned().unwrap_or(Value::Null),
        "queueCount": frontend.as_ref().and_then(|value| value.get("queueCount")).cloned().unwrap_or(json!(0)),
        "rating": frontend.as_ref().and_then(|value| value.get("rating")).cloned().unwrap_or(Value::Null),
        "feedback": frontend.as_ref().and_then(|value| value.get("feedback")).cloned().unwrap_or(Value::Null),
    }))
}

fn bridge_or_audio_playback(
    app: &AppHandle,
    bridge: &AiControlBridge,
    action: &str,
    params: &Value,
) -> Result<Value, RpcError> {
    if let Ok(value) = bridge.call_frontend(app, action, params.clone(), Duration::from_secs(5)) {
        return Ok(value);
    }
    let audio = app.state::<AudioController>();
    let state = match action {
        "playback.play" => {
            let restart = params.get("restart").and_then(Value::as_bool);
            let epoch = crate::audio::network::cancellation_epoch();
            audio.play_with_epoch(Some(crate::audio::AudioPlayInput { restart }), epoch)
        }
        "playback.pause" => audio.pause(),
        "playback.stop" => audio.stop(),
        "playback.seek" => {
            let position_ms = req_u64(params, "positionMs")?;
            audio.seek(AudioSeekInput { position_ms })
        }
        "playback.volume" => {
            let volume = params
                .get("volume")
                .and_then(Value::as_f64)
                .ok_or_else(|| RpcError::invalid_params("缺少有效的 volume 参数（0..=1）"))?;
            let clamped = volume.clamp(0.0, 1.0) as f32;
            audio.set_volume(AudioSetVolumeInput { volume: clamped })
        }
        _ => return Err(RpcError::invalid_params(format!("不支持的播放操作：{action}"))),
    }
    .map_err(|error| RpcError::new("AUDIO_ERROR", error.message))?;

    Ok(json!({
        "phase": state.phase,
        "positionMs": state.position_ms,
        "durationMs": state.duration_ms,
        "volume": state.volume,
    }))
}

fn resolve_target_path(app: &AppHandle, params: &Value) -> Result<String, RpcError> {
    if let Some(path) = opt_str(params, "path") {
        return Ok(path.to_string());
    }
    let audio = app.state::<AudioController>();
    let current = audio
        .get_current_track()
        .map_err(|error| RpcError::new("AUDIO_ERROR", error.message))?
        .ok_or_else(|| RpcError::new("NO_TRACK", "当前没有正在加载的歌曲，请指定 path 参数"))?;
    Ok(current.source_path)
}

fn handle_track_info(app: &AppHandle, params: &Value) -> Result<Value, RpcError> {
    let raw_path = resolve_target_path(app, params)?;
    let path = crate::audio::info::authorized(app, &raw_path)
        .map_err(|message| RpcError::invalid_params(message))?;
    let info = crate::audio::info::read(&path)
        .map_err(|message| RpcError::new("TRACK_INFO_ERROR", message))?;
    let mut value = serde_json::to_value(info).map_err(|error| RpcError::internal(error.to_string()))?;
    if let Some(obj) = value.as_object_mut() {
        obj.insert("path".to_string(), json!(path.to_string_lossy().into_owned()));
    }
    Ok(value)
}

fn handle_track_lyrics(
    app: &AppHandle,
    bridge: &AiControlBridge,
    params: &Value,
) -> Result<Value, RpcError> {
    let has_path = opt_str(params, "path").is_some();
    if !has_path {
        if let Ok(value) = bridge.call_frontend(app, "track.lyrics", params.clone(), Duration::from_secs(3)) {
            if value.get("lyrics").and_then(Value::as_str).is_some_and(|s| !s.is_empty()) {
                return Ok(value);
            }
        }
    }
    let raw_path = resolve_target_path(app, params)?;
    let path = crate::audio::info::authorized(app, &raw_path)
        .map_err(|message| RpcError::invalid_params(message))?;
    let audio = app.state::<AudioController>();
    let current = audio.get_current_track().ok().flatten();
    if let Some(track) = current {
        if crate::file_deletion::path_key(&track.source_path)
            == crate::file_deletion::path_key(&path.to_string_lossy())
        {
            if let Some(lyrics) = track.metadata.lyrics.filter(|s| !s.trim().is_empty()) {
                return Ok(json!({
                    "path": path.to_string_lossy().into_owned(),
                    "source": "embedded",
                    "lyrics": lyrics,
                }));
            }
        }
    }
    let lrc_path = path.with_extension("lrc");
    if lrc_path.is_file() {
        if let Ok(content) = std::fs::read_to_string(&lrc_path) {
            return Ok(json!({
                "path": path.to_string_lossy().into_owned(),
                "source": "sidecar",
                "lyrics": content,
            }));
        }
    }
    if let Ok(hydrated) = audio.hydrate_track(crate::audio::AudioLoadFileInput {
        path: path.to_string_lossy().into_owned(),
    }) {
        if let Some(lyrics) = hydrated.metadata.lyrics.filter(|s| !s.trim().is_empty()) {
            return Ok(json!({
                "path": path.to_string_lossy().into_owned(),
                "source": "embedded",
                "lyrics": lyrics,
            }));
        }
    }
    Ok(json!({
        "path": path.to_string_lossy().into_owned(),
        "source": "none",
        "lyrics": "",
    }))
}

fn handle_track_analyze(app: &AppHandle, params: &Value) -> Result<Value, RpcError> {
    let raw_path = resolve_target_path(app, params)?;
    let path = crate::audio::info::authorized(app, &raw_path)
        .map_err(|message| RpcError::invalid_params(message))?;
    static RUN: Mutex<()> = Mutex::new(());
    let _guard = RUN
        .try_lock()
        .map_err(|_| RpcError::new("BUSY", "已有音频分析正在进行"))?;
    let analysis = crate::audio::analysis::analyze(&path)
        .map_err(|message| RpcError::new("ANALYSIS_ERROR", message))?;
    let mut value =
        serde_json::to_value(analysis).map_err(|error| RpcError::internal(error.to_string()))?;
    // 去掉体量较大的频谱矩阵，保持 CLI / MCP 上下文精简
    if let Some(obj) = value.as_object_mut() {
        obj.remove("spectra");
        obj.remove("levels");
        obj.insert("path".to_string(), json!(path.to_string_lossy().into_owned()));
    }
    Ok(value)
}

fn handle_window_control(app: &AppHandle, params: &Value) -> Result<Value, RpcError> {
    #[cfg(not(desktop))]
    {
        let _ = (app, params);
        return Err(RpcError::new("UNSUPPORTED", "移动端不支持桌面窗口控制"));
    }
    #[cfg(desktop)]
    {
        let target = opt_str(params, "target").unwrap_or("main");
        let command = req_str(params, "action")?;
        let Some(main) = app.get_webview_window("main") else {
            return Err(RpcError::new("UNAVAILABLE", "主窗口不可用"));
        };
        match (target, command) {
            ("main", "show") => {
                system_tray::show_main_window(app);
                Ok(json!({ "target": "main", "visible": true }))
            }
            ("main", "hide") => {
                let _ = main.hide();
                system_tray::sync_window_visibility(app, false);
                Ok(json!({ "target": "main", "visible": false }))
            }
            ("main", "toggle") => {
                let visible = main.is_visible().unwrap_or(false);
                if visible {
                    let _ = main.hide();
                    system_tray::sync_window_visibility(app, false);
                } else {
                    system_tray::show_main_window(app);
                }
                Ok(json!({ "target": "main", "visible": !visible }))
            }
            ("desktopLyrics", "show") => {
                desktop_lyrics::set_visible(main, true)
                    .map_err(|error| RpcError::internal(error.to_string()))?;
                Ok(json!({ "target": "desktopLyrics", "visible": true }))
            }
            ("desktopLyrics", "hide") => {
                desktop_lyrics::set_visible(main, false)
                    .map_err(|error| RpcError::internal(error.to_string()))?;
                Ok(json!({ "target": "desktopLyrics", "visible": false }))
            }
            ("desktopLyrics", "toggle") => {
                let currently_visible = app.get_webview_window("desktop-lyrics").is_some();
                desktop_lyrics::set_visible(main, !currently_visible)
                    .map_err(|error| RpcError::internal(error.to_string()))?;
                Ok(json!({ "target": "desktopLyrics", "visible": !currently_visible }))
            }
            _ => Err(RpcError::invalid_params(format!(
                "不支持的窗口控制参数：target={target}, action={command}"
            ))),
        }
    }
}

fn handle_save_tags(app: &AppHandle, params: &Value) -> Result<Value, RpcError> {
    let raw_path = req_str(params, "path")?;
    let changes_obj = params
        .get("changes")
        .and_then(Value::as_object)
        .ok_or_else(|| RpcError::invalid_params("缺少 changes 对象参数"))?;
    let mut changes = BTreeMap::new();
    for (key, value) in changes_obj {
        let text = value
            .as_str()
            .ok_or_else(|| RpcError::invalid_params(format!("标签字段 {key} 必须为字符串")))?;
        changes.insert(key.clone(), text.to_string());
    }
    let path = crate::audio::info::authorized(app, raw_path)
        .map_err(|message| RpcError::invalid_params(message))?;
    let version = match opt_str(params, "version") {
        Some(v) if !v.is_empty() => v.to_string(),
        _ => crate::audio::info::read(&path)
            .map_err(|message| RpcError::new("TRACK_INFO_ERROR", message))?
            .version,
    };
    let audio = app.state::<AudioController>();
    let _guard = audio.lock_tag_write();
    let updated = crate::audio::info::save(&path, &version, changes)
        .map_err(|message| RpcError::new("TAG_WRITE_ERROR", message))?;
    AiControlBridge::notify_frontend(
        app,
        "sync.track_edited",
        json!({ "path": path.to_string_lossy().into_owned() }),
    );
    serde_json::to_value(updated).map_err(|error| RpcError::internal(error.to_string()))
}

fn handle_embed_lyrics(app: &AppHandle, params: &Value) -> Result<Value, RpcError> {
    let path = req_str(params, "path")?.to_string();
    let lyrics = req_str(params, "lyrics")?.to_string();
    let authorized = crate::audio::info::authorized(app, &path)
        .map_err(|message| RpcError::invalid_params(message))?;
    if crate::audio::encrypted::is_encrypted_audio_extension(&authorized) {
        return Err(RpcError::new(
            "READ_ONLY_ENCRYPTED",
            crate::audio::encrypted::READ_ONLY_ENCRYPTED_ERROR,
        ));
    }
    let audio = app.state::<AudioController>();
    let track = audio
        .embed_lyrics(AudioEmbedLyricsInput {
            path: authorized.to_string_lossy().into_owned(),
            lyrics,
        })
        .map_err(|error| RpcError::new("LYRICS_EMBED_ERROR", error.message))?;
    AiControlBridge::notify_frontend(
        app,
        "sync.track_edited",
        json!({ "path": track.source_path }),
    );
    Ok(json!({
        "id": track.id,
        "path": track.source_path,
        "fileName": track.file_name,
    }))
}

fn handle_delete_tracks(app: &AppHandle, params: &Value) -> Result<Value, RpcError> {
    let paths = req_string_array(params, "paths")?;
    let keep_playlist_entries = params
        .get("keepPlaylistEntries")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    for raw in &paths {
        if !Path::new(raw).is_absolute() {
            return Err(RpcError::invalid_params("删除文件需要传入绝对路径"));
        }
    }
    let audio = app.state::<AudioController>();
    let folders = app.state::<LibraryFolderRegistry>();
    let playlists = app.state::<LibraryPlaylistRegistry>();
    let result = delete_tracks(
        DeleteTracksInput {
            mode: DeleteMode::Files,
            source_path: None,
            track_paths: paths,
            keep_playlist_entries,
        },
        &audio,
        &folders,
        &playlists,
    )
    .map_err(|error| RpcError::new("DELETE_ERROR", error.message))?;
    AiControlBridge::notify_frontend(
        app,
        "sync.tracks_deleted",
        json!({ "removedPaths": result.removed_paths }),
    );
    serde_json::to_value(result).map_err(|error| RpcError::internal(error.to_string()))
}

fn opt_str<'a>(params: &'a Value, key: &str) -> Option<&'a str> {
    params.get(key).and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty())
}

fn req_str<'a>(params: &'a Value, key: &str) -> Result<&'a str, RpcError> {
    opt_str(params, key).ok_or_else(|| RpcError::invalid_params(format!("缺少参数 {key}")))
}

fn opt_u64(params: &Value, key: &str) -> Option<u64> {
    params.get(key).and_then(Value::as_u64)
}

fn req_u64(params: &Value, key: &str) -> Result<u64, RpcError> {
    opt_u64(params, key).ok_or_else(|| RpcError::invalid_params(format!("缺少数值参数 {key}")))
}

fn req_string_array(params: &Value, key: &str) -> Result<Vec<String>, RpcError> {
    let items = params
        .get(key)
        .and_then(Value::as_array)
        .ok_or_else(|| RpcError::invalid_params(format!("缺少数组参数 {key}")))?;
    let mut result = Vec::with_capacity(items.len());
    for item in items {
        let text = item
            .as_str()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .ok_or_else(|| RpcError::invalid_params(format!("{key} 中包含无效路径或标识")))?;
        result.push(text.to_string());
    }
    if result.is_empty() {
        return Err(RpcError::invalid_params(format!("{key} 不能为空")));
    }
    Ok(result)
}
