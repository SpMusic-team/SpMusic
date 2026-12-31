use std::path::Path;

use serde::Serialize;
use tauri::{AppHandle, WebviewWindow};

pub struct DesktopLyricsState;

impl DesktopLyricsState {
    pub fn initialize(_config_dir: &Path) -> Self {
        Self
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AlwaysOnTopStatus {
    pub always_on_top: bool,
    pub wayland_limited: bool,
}

#[tauri::command]
pub async fn desktop_lyrics_set_visible(
    _window: WebviewWindow,
    visible: bool,
) -> Result<(), String> {
    if visible {
        Err("移动端暂不支持悬浮桌面歌词".into())
    } else {
        Ok(())
    }
}

#[tauri::command]
pub async fn desktop_lyrics_set_locked(_app: AppHandle, _locked: bool) -> Result<bool, String> {
    Ok(false)
}

#[tauri::command]
pub async fn desktop_lyrics_set_always_on_top(
    _app: AppHandle,
    _always_on_top: bool,
) -> Result<AlwaysOnTopStatus, String> {
    Ok(AlwaysOnTopStatus {
        always_on_top: false,
        wayland_limited: false,
    })
}

#[tauri::command]
pub async fn desktop_lyrics_reset_position(_window: WebviewWindow) -> Result<(), String> {
    Ok(())
}

#[tauri::command]
pub async fn desktop_lyrics_set_width(_app: AppHandle, _width: f64) -> Result<(), String> {
    Ok(())
}

#[tauri::command]
pub async fn desktop_lyrics_publish_line(
    _app: AppHandle,
    _payload: serde_json::Value,
) -> Result<(), String> {
    Ok(())
}

pub fn is_visible(_app: &AppHandle) -> bool {
    false
}

pub fn shutdown(_app: &AppHandle) {}
