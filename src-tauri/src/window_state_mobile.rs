use std::path::Path;

use tauri::WebviewWindow;

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct WindowMode;

pub struct StartupWindowReveal;

impl StartupWindowReveal {
    pub fn new(_mode: WindowMode) -> Self {
        Self
    }

    pub fn show_when_ready(&self, _window: &WebviewWindow) -> Result<(), String> {
        Ok(())
    }
}

#[derive(Default)]
pub struct WindowStateTracker;

impl WindowStateTracker {
    pub fn from_window(_window: &WebviewWindow) -> Self {
        Self
    }
}

pub fn restore(_window: &WebviewWindow, _config_dir: &Path) -> WindowMode {
    WindowMode
}
