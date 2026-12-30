use std::path::Path;

use serde::{Deserialize, Serialize};
use tauri::AppHandle;

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShortcutBindings {
    previous: Option<String>,
    next: Option<String>,
    volume_up: Option<String>,
    volume_down: Option<String>,
    toggle_playback: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct ShortcutSettings {
    bindings: ShortcutBindings,
    issues: Vec<String>,
    suspended: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct ShortcutError {
    code: &'static str,
    message: String,
}

#[derive(Deserialize)]
pub struct UpdateShortcutsInput {
    #[allow(dead_code)]
    bindings: ShortcutBindings,
}

pub struct GlobalShortcuts;

impl GlobalShortcuts {
    pub fn initialize(_app: &AppHandle, _config_dir: &Path) {}
}

pub fn shutdown(_app: &AppHandle) {}

#[tauri::command]
pub async fn global_shortcuts_get_settings(
    _app: AppHandle,
) -> Result<ShortcutSettings, ShortcutError> {
    Ok(ShortcutSettings {
        bindings: ShortcutBindings::default(),
        issues: Vec::new(),
        suspended: true,
    })
}

#[tauri::command]
pub async fn global_shortcuts_update_settings(
    _app: AppHandle,
    _input: UpdateShortcutsInput,
) -> Result<ShortcutSettings, ShortcutError> {
    Err(ShortcutError {
        code: "UNSUPPORTED",
        message: "移动端不支持全局快捷键".into(),
    })
}

#[tauri::command]
pub async fn global_shortcuts_set_suspended(
    _app: AppHandle,
    _suspended: bool,
) -> Result<ShortcutSettings, ShortcutError> {
    Ok(ShortcutSettings {
        bindings: ShortcutBindings::default(),
        issues: Vec::new(),
        suspended: true,
    })
}
