//! Desktop system tray, close-to-tray policy, and single-instance window reveal.
//! Native tray and close interception stay in Rust; playback queue ownership remains in frontend.

use std::{
    fs::{self, OpenOptions},
    io::Write,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, AtomicU8, Ordering},
        Mutex,
    },
};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};

use crate::{app_paths::AppPaths, window_state::WindowStateTracker};

pub const TRAY_ACTION_EVENT: &str = "spmusic://tray-action";

const SETTINGS_FILE: &str = "window-close-behavior.json";

#[cfg(desktop)]
const TRAY_ID: &str = "spmusic-tray";
#[cfg(desktop)]
const MENU_TOGGLE_WINDOW: &str = "tray_toggle_window";
#[cfg(desktop)]
const MENU_TOGGLE_PLAYBACK: &str = "tray_toggle_playback";
#[cfg(desktop)]
const MENU_PREVIOUS: &str = "tray_previous";
#[cfg(desktop)]
const MENU_NEXT: &str = "tray_next";
#[cfg(desktop)]
const MENU_TOGGLE_DESKTOP_LYRICS_LOCK: &str = "tray_toggle_desktop_lyrics_lock";
#[cfg(desktop)]
const MENU_QUIT: &str = "tray_quit";

const STATE_UNKNOWN: u8 = 0;
const STATE_FALSE: u8 = 1;
const STATE_TRUE: u8 = 2;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum WindowCloseBehavior {
    #[default]
    MinimizeToTray,
    Exit,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowCloseBehaviorSettings {
    pub close_behavior: WindowCloseBehavior,
    pub tray_available: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum SystemTrayAction {
    TogglePlayback,
    Previous,
    Next,
    Restored,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct StoredCloseBehavior {
    close_behavior: WindowCloseBehavior,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrayMenuLabels {
    pub hide_window: String,
    pub show_window: String,
    pub play: String,
    pub pause: String,
    pub previous: String,
    pub next: String,
    pub lock_desktop_lyrics: String,
    pub unlock_desktop_lyrics: String,
    pub quit: String,
}

impl Default for TrayMenuLabels {
    fn default() -> Self {
        Self {
            hide_window: "隐藏主窗口".to_string(),
            show_window: "显示主窗口".to_string(),
            play: "播放".to_string(),
            pause: "暂停".to_string(),
            previous: "上一首".to_string(),
            next: "下一首".to_string(),
            lock_desktop_lyrics: "锁定桌面歌词".to_string(),
            unlock_desktop_lyrics: "解锁桌面歌词".to_string(),
            quit: "退出 SpMusic".to_string(),
        }
    }
}

impl TrayMenuLabels {
    fn sanitize(self) -> Self {
        let defaults = Self::default();
        let clean = |value: String, fallback: String| {
            let trimmed = value.trim();
            if trimmed.is_empty() {
                fallback
            } else {
                trimmed.chars().take(120).collect()
            }
        };
        Self {
            hide_window: clean(self.hide_window, defaults.hide_window),
            show_window: clean(self.show_window, defaults.show_window),
            play: clean(self.play, defaults.play),
            pause: clean(self.pause, defaults.pause),
            previous: clean(self.previous, defaults.previous),
            next: clean(self.next, defaults.next),
            lock_desktop_lyrics: clean(self.lock_desktop_lyrics, defaults.lock_desktop_lyrics),
            unlock_desktop_lyrics: clean(self.unlock_desktop_lyrics, defaults.unlock_desktop_lyrics),
            quit: clean(self.quit, defaults.quit),
        }
    }

    fn toggle_window(&self, window_visible: bool) -> &str {
        if window_visible {
            &self.hide_window
        } else {
            &self.show_window
        }
    }

    fn toggle_playback(&self, playing: bool) -> &str {
        if playing {
            &self.pause
        } else {
            &self.play
        }
    }

    fn toggle_desktop_lyrics_lock(&self, locked: bool) -> &str {
        if locked {
            &self.unlock_desktop_lyrics
        } else {
            &self.lock_desktop_lyrics
        }
    }
}

pub struct SystemTrayState {
    config_path: PathBuf,
    close_behavior: Mutex<WindowCloseBehavior>,
    labels: Mutex<TrayMenuLabels>,
    tray_available: AtomicBool,
    exiting: AtomicBool,
    last_window_visible: AtomicU8,
    last_playing: AtomicU8,
    last_desktop_lyrics_locked: AtomicBool,
    #[cfg(desktop)]
    toggle_window_item: Mutex<Option<tauri::menu::MenuItem<tauri::Wry>>>,
    #[cfg(desktop)]
    toggle_playback_item: Mutex<Option<tauri::menu::MenuItem<tauri::Wry>>>,
    #[cfg(desktop)]
    previous_item: Mutex<Option<tauri::menu::MenuItem<tauri::Wry>>>,
    #[cfg(desktop)]
    next_item: Mutex<Option<tauri::menu::MenuItem<tauri::Wry>>>,
    #[cfg(desktop)]
    toggle_desktop_lyrics_lock_item: Mutex<Option<tauri::menu::MenuItem<tauri::Wry>>>,
    #[cfg(desktop)]
    quit_item: Mutex<Option<tauri::menu::MenuItem<tauri::Wry>>>,
}

impl SystemTrayState {
    fn new(config_path: PathBuf, close_behavior: WindowCloseBehavior) -> Self {
        Self {
            config_path,
            close_behavior: Mutex::new(close_behavior),
            labels: Mutex::new(TrayMenuLabels::default()),
            tray_available: AtomicBool::new(false),
            exiting: AtomicBool::new(false),
            last_window_visible: AtomicU8::new(STATE_UNKNOWN),
            last_playing: AtomicU8::new(STATE_UNKNOWN),
            last_desktop_lyrics_locked: AtomicBool::new(false),
            #[cfg(desktop)]
            toggle_window_item: Mutex::new(None),
            #[cfg(desktop)]
            toggle_playback_item: Mutex::new(None),
            #[cfg(desktop)]
            previous_item: Mutex::new(None),
            #[cfg(desktop)]
            next_item: Mutex::new(None),
            #[cfg(desktop)]
            toggle_desktop_lyrics_lock_item: Mutex::new(None),
            #[cfg(desktop)]
            quit_item: Mutex::new(None),
        }
    }

    fn current_labels(&self) -> TrayMenuLabels {
        self.labels
            .lock()
            .map(|guard| guard.clone())
            .unwrap_or_default()
    }

    fn settings(&self) -> Result<WindowCloseBehaviorSettings, String> {
        let close_behavior = *self
            .close_behavior
            .lock()
            .map_err(|_| "关闭行为设置锁不可用".to_string())?;
        Ok(WindowCloseBehaviorSettings {
            close_behavior,
            tray_available: self.tray_available.load(Ordering::Acquire),
        })
    }

    fn set_close_behavior(
        &self,
        close_behavior: WindowCloseBehavior,
    ) -> Result<WindowCloseBehaviorSettings, String> {
        let mut guard = self
            .close_behavior
            .lock()
            .map_err(|_| "关闭行为设置锁不可用".to_string())?;
        persist(&self.config_path, close_behavior)
            .map_err(|error| format!("保存关闭窗口设置失败：{error}"))?;
        *guard = close_behavior;
        Ok(WindowCloseBehaviorSettings {
            close_behavior,
            tray_available: self.tray_available.load(Ordering::Acquire),
        })
    }

    fn should_minimize_on_close(&self) -> bool {
        let exiting = self.exiting.load(Ordering::SeqCst);
        let tray_available = self.tray_available.load(Ordering::Acquire);
        let behavior = self
            .close_behavior
            .lock()
            .map(|guard| *guard)
            .unwrap_or_default();
        should_minimize_on_close_policy(exiting, tray_available, behavior)
    }

    fn mark_exiting(&self) {
        self.exiting.store(true, Ordering::SeqCst);
    }
}

fn should_minimize_on_close_policy(
    exiting: bool,
    tray_available: bool,
    behavior: WindowCloseBehavior,
) -> bool {
    !exiting && tray_available && behavior == WindowCloseBehavior::MinimizeToTray
}

fn toggle_window_label(window_visible: bool) -> &'static str {
    if window_visible {
        "隐藏主窗口"
    } else {
        "显示主窗口"
    }
}

fn toggle_playback_label(playing: bool) -> &'static str {
    if playing {
        "暂停"
    } else {
        "播放"
    }
}

fn load_close_behavior(path: &Path) -> WindowCloseBehavior {
    match fs::read(path) {
        Ok(bytes) => match serde_json::from_slice::<StoredCloseBehavior>(&bytes) {
            Ok(stored) => stored.close_behavior,
            Err(error) => {
                tracing::warn!(
                    operation = "system_tray.load_settings",
                    path = %path.display(),
                    error = %error,
                    "ignoring unreadable close behavior settings; using default minimizeToTray",
                );
                WindowCloseBehavior::default()
            }
        },
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            WindowCloseBehavior::default()
        }
        Err(error) => {
            tracing::warn!(
                operation = "system_tray.load_settings",
                path = %path.display(),
                error = %error,
                "failed to read close behavior settings; using default minimizeToTray",
            );
            WindowCloseBehavior::default()
        }
    }
}

fn persist(path: &Path, close_behavior: WindowCloseBehavior) -> Result<(), String> {
    let bytes = serde_json::to_vec_pretty(&StoredCloseBehavior { close_behavior })
        .map_err(|error| error.to_string())?;
    let temporary = path.with_extension("json.tmp");
    let result = (|| -> std::io::Result<()> {
        let mut file = OpenOptions::new()
            .create(true)
            .truncate(true)
            .write(true)
            .open(&temporary)?;
        file.write_all(&bytes)?;
        file.sync_all()?;
        drop(file);
        replace_file(&temporary, path)
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temporary);
    }
    result.map_err(|error| error.to_string())
}

#[cfg(target_os = "windows")]
fn replace_file(source: &Path, destination: &Path) -> std::io::Result<()> {
    use std::os::windows::ffi::OsStrExt;
    use windows::{
        core::PCWSTR,
        Win32::Storage::FileSystem::{
            MoveFileExW, MOVEFILE_REPLACE_EXISTING, MOVEFILE_WRITE_THROUGH,
        },
    };
    let source: Vec<u16> = source.as_os_str().encode_wide().chain(Some(0)).collect();
    let destination: Vec<u16> = destination
        .as_os_str()
        .encode_wide()
        .chain(Some(0))
        .collect();
    unsafe {
        MoveFileExW(
            PCWSTR(source.as_ptr()),
            PCWSTR(destination.as_ptr()),
            MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH,
        )
    }
    .map_err(std::io::Error::other)
}

#[cfg(not(target_os = "windows"))]
fn replace_file(source: &Path, destination: &Path) -> std::io::Result<()> {
    fs::rename(source, destination)
}

pub fn initialize(app: &tauri::App, config_dir: &Path) {
    let config_path = config_dir.join(SETTINGS_FILE);
    let close_behavior = load_close_behavior(&config_path);
    let state = SystemTrayState::new(config_path, close_behavior);

    #[cfg(desktop)]
    {
        match install_desktop_tray(app) {
            Ok(items) => {
                state.tray_available.store(true, Ordering::Release);
                if let Ok(mut guard) = state.toggle_window_item.lock() {
                    *guard = Some(items.toggle_window);
                }
                if let Ok(mut guard) = state.toggle_playback_item.lock() {
                    *guard = Some(items.toggle_playback);
                }
                if let Ok(mut guard) = state.previous_item.lock() {
                    *guard = Some(items.previous);
                }
                if let Ok(mut guard) = state.next_item.lock() {
                    *guard = Some(items.next);
                }
                if let Ok(mut guard) = state.toggle_desktop_lyrics_lock_item.lock() {
                    *guard = Some(items.toggle_desktop_lyrics_lock);
                }
                if let Ok(mut guard) = state.quit_item.lock() {
                    *guard = Some(items.quit);
                }
                tracing::info!(
                    operation = "system_tray.init",
                    close_behavior = ?close_behavior,
                    "initialized desktop system tray",
                );
            }
            Err(error) => {
                tracing::warn!(
                    operation = "system_tray.init",
                    error = %error,
                    "system tray unavailable; closing the main window will exit the application",
                );
            }
        }
    }

    app.manage(state);
}

#[cfg(desktop)]
struct InstalledTrayItems {
    toggle_window: tauri::menu::MenuItem<tauri::Wry>,
    toggle_playback: tauri::menu::MenuItem<tauri::Wry>,
    previous: tauri::menu::MenuItem<tauri::Wry>,
    next: tauri::menu::MenuItem<tauri::Wry>,
    toggle_desktop_lyrics_lock: tauri::menu::MenuItem<tauri::Wry>,
    quit: tauri::menu::MenuItem<tauri::Wry>,
}

#[cfg(desktop)]
fn install_desktop_tray(app: &tauri::App) -> Result<InstalledTrayItems, String> {
    use tauri::{
        menu::{MenuBuilder, MenuItem, PredefinedMenuItem},
        tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    };

    let toggle_window =
        MenuItem::with_id(app, MENU_TOGGLE_WINDOW, "隐藏主窗口", true, None::<&str>)
            .map_err(|error| format!("create toggle window item: {error}"))?;
    let sep_top = PredefinedMenuItem::separator(app)
        .map_err(|error| format!("create top separator: {error}"))?;
    let toggle_playback = MenuItem::with_id(app, MENU_TOGGLE_PLAYBACK, "播放", true, None::<&str>)
        .map_err(|error| format!("create toggle playback item: {error}"))?;
    let previous = MenuItem::with_id(app, MENU_PREVIOUS, "上一首", true, None::<&str>)
        .map_err(|error| format!("create previous item: {error}"))?;
    let next = MenuItem::with_id(app, MENU_NEXT, "下一首", true, None::<&str>)
        .map_err(|error| format!("create next item: {error}"))?;
    let toggle_desktop_lyrics_lock = MenuItem::with_id(
        app,
        MENU_TOGGLE_DESKTOP_LYRICS_LOCK,
        "锁定桌面歌词",
        false,
        None::<&str>,
    )
    .map_err(|error| format!("create desktop lyrics lock item: {error}"))?;
    let sep_bottom = PredefinedMenuItem::separator(app)
        .map_err(|error| format!("create bottom separator: {error}"))?;
    let quit = MenuItem::with_id(app, MENU_QUIT, "退出 SpMusic", true, None::<&str>)
        .map_err(|error| format!("create quit item: {error}"))?;

    let menu = MenuBuilder::new(app)
        .items(&[
            &toggle_window,
            &sep_top,
            &toggle_playback,
            &previous,
            &next,
            &toggle_desktop_lyrics_lock,
            &sep_bottom,
            &quit,
        ])
        .build()
        .map_err(|error| format!("build tray menu: {error}"))?;

    let icon = tray_image(app.handle(), TrayStyle::Default)?;

    TrayIconBuilder::with_id(TRAY_ID)
        .icon(icon)
        .tooltip("SpMusic")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            MENU_TOGGLE_WINDOW => toggle_main_window(app),
            MENU_TOGGLE_PLAYBACK => emit_tray_action(app, SystemTrayAction::TogglePlayback),
            MENU_PREVIOUS => emit_tray_action(app, SystemTrayAction::Previous),
            MENU_NEXT => emit_tray_action(app, SystemTrayAction::Next),
            MENU_TOGGLE_DESKTOP_LYRICS_LOCK => crate::desktop_lyrics::toggle_lock(app),
            MENU_QUIT => quit_application(app),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                restore_from_tray(tray.app_handle());
            }
        })
        .build(app)
        .map_err(|error| format!("build tray icon: {error}"))?;

    Ok(InstalledTrayItems {
        toggle_window,
        toggle_playback,
        previous,
        next,
        toggle_desktop_lyrics_lock,
        quit,
    })
}

#[cfg(desktop)]
fn emit_tray_action(app: &AppHandle, action: SystemTrayAction) {
    #[derive(Clone, Serialize)]
    struct TrayActionPayload {
        action: SystemTrayAction,
    }
    if let Err(error) = app.emit_to("main", TRAY_ACTION_EVENT, TrayActionPayload { action }) {
        tracing::warn!(
            operation = "system_tray.emit_action",
            action = ?action,
            error = %error,
            "could not deliver system tray playback action",
        );
    }
}

#[cfg(desktop)]
fn restore_from_tray(app: &AppHandle) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let was_hidden = !window.is_visible().unwrap_or(true) || window.is_minimized().unwrap_or(false);
    show_main_window(app);
    if was_hidden && window.is_visible().unwrap_or(false) && !window.is_minimized().unwrap_or(true)
    {
        emit_tray_action(app, SystemTrayAction::Restored);
    }
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TrayStyle {
    Default,
    Light,
    Dark,
}

fn tray_image(app: &AppHandle, style: TrayStyle) -> Result<tauri::image::Image<'static>, String> {
    use tauri::image::Image;
    let icon = match app.default_window_icon() {
        Some(icon) => icon.clone().to_owned(),
        None => Image::from_bytes(include_bytes!("../icons/32x32.png"))
            .map_err(|error| format!("decode tray icon: {error}"))?,
    };
    let base = match style {
        TrayStyle::Default => return Ok(icon),
        TrayStyle::Light => 128,
        TrayStyle::Dark => 0,
    };
    let mut rgba = icon.rgba().to_vec();
    for pixel in rgba.chunks_exact_mut(4) {
        let luminance = (54 * pixel[0] as u32 + 183 * pixel[1] as u32 + 19 * pixel[2] as u32) >> 9;
        pixel[..3].fill(base + luminance as u8);
    }
    Ok(Image::new_owned(rgba, icon.width(), icon.height()))
}

#[tauri::command]
pub async fn tray_icon_set(app: AppHandle, style: TrayStyle) -> Result<(), String> {
    #[cfg(desktop)]
    {
        let tray = app.tray_by_id(TRAY_ID).ok_or("系统托盘不可用")?;
        tray.set_icon(Some(tray_image(&app, style)?))
            .map_err(|e| e.to_string())
    }
    #[cfg(not(desktop))]
    {
        let _ = (app, style);
        Err("系统托盘不可用".into())
    }
}

pub fn show_main_window(app: &AppHandle) {
    #[cfg(desktop)]
    {
        let Some(window) = app.get_webview_window("main") else {
            return;
        };
        if window.is_minimized().unwrap_or(false) {
            if let Err(error) = window.unminimize() {
                tracing::warn!(
                    operation = "system_tray.unminimize",
                    error = %error,
                    "failed to unminimize main window",
                );
            }
        }
        if let Err(error) = window.show() {
            tracing::warn!(
                operation = "system_tray.show",
                error = %error,
                "failed to show main window",
            );
            return;
        }
        if let Err(error) = window.set_focus() {
            tracing::debug!(
                operation = "system_tray.focus",
                error = %error,
                "failed to focus main window",
            );
        }
        sync_window_visibility(app, true);
    }
    #[cfg(not(desktop))]
    let _ = app;
}

#[cfg(desktop)]
fn hide_main_window(app: &AppHandle) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    save_visible_window_state(app, &window);
    match window.hide() {
        Ok(()) => {
            sync_window_visibility(app, false);
        }
        Err(error) => {
            tracing::warn!(
                operation = "system_tray.hide",
                error = %error,
                "failed to hide main window to system tray",
            );
        }
    }
}

#[cfg(desktop)]
fn toggle_main_window(app: &AppHandle) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let visible = window.is_visible().unwrap_or(false);
    let minimized = window.is_minimized().unwrap_or(false);
    if visible && !minimized {
        hide_main_window(app);
    } else {
        restore_from_tray(app);
    }
}

#[cfg(desktop)]
fn save_visible_window_state(app: &AppHandle, window: &tauri::WebviewWindow) {
    if !window.is_visible().unwrap_or(false) {
        return;
    }
    if let (Some(paths), Some(tracker)) = (
        app.try_state::<AppPaths>(),
        app.try_state::<WindowStateTracker>(),
    ) {
        tracker.save(window, &paths.config_dir);
    }
}

#[cfg(desktop)]
pub fn handle_close_requested(window: &tauri::Window, api: &tauri::CloseRequestApi) {
    let app_handle = window.app_handle();
    let webview = app_handle.get_webview_window("main");
    if let Some(webview) = webview.as_ref() {
        save_visible_window_state(app_handle, webview);
    }
    let should_minimize = app_handle
        .try_state::<SystemTrayState>()
        .is_some_and(|state| state.should_minimize_on_close());
    if !should_minimize {
        return;
    }
    if let Some(webview) = webview {
        match webview.hide() {
            Ok(()) => {
                api.prevent_close();
                sync_window_visibility(app_handle, false);
                tracing::info!(
                    operation = "system_tray.minimize_on_close",
                    "hid main window to system tray on close request",
                );
            }
            Err(error) => {
                tracing::warn!(
                    operation = "system_tray.minimize_on_close",
                    error = %error,
                    "failed to hide main window on close request; allowing application to exit",
                );
            }
        }
    }
}

#[cfg(desktop)]
fn quit_application(app: &AppHandle) {
    if let Some(state) = app.try_state::<SystemTrayState>() {
        state.mark_exiting();
    }
    if let Some(webview) = app.get_webview_window("main") {
        save_visible_window_state(app, &webview);
    }
    tracing::info!(
        operation = "system_tray.quit",
        "exiting application from system tray menu",
    );
    app.exit(0);
}

#[tauri::command]
pub async fn tray_labels_set(
    state: State<'_, SystemTrayState>,
    labels: TrayMenuLabels,
) -> Result<(), String> {
    let sanitized = labels.sanitize();
    {
        let mut guard = state
            .labels
            .lock()
            .map_err(|_| "托盘语言设置锁不可用".to_string())?;
        *guard = sanitized.clone();
    }

    #[cfg(desktop)]
    {
        let window_visible = state.last_window_visible.load(Ordering::Acquire) != STATE_FALSE;
        let playing = state.last_playing.load(Ordering::Acquire) == STATE_TRUE;
        let locked = state.last_desktop_lyrics_locked.load(Ordering::Acquire);

        if let Ok(guard) = state.toggle_window_item.lock() {
            if let Some(item) = guard.as_ref() {
                let _ = item.set_text(sanitized.toggle_window(window_visible));
            }
        }
        if let Ok(guard) = state.toggle_playback_item.lock() {
            if let Some(item) = guard.as_ref() {
                let _ = item.set_text(sanitized.toggle_playback(playing));
            }
        }
        if let Ok(guard) = state.previous_item.lock() {
            if let Some(item) = guard.as_ref() {
                let _ = item.set_text(&sanitized.previous);
            }
        }
        if let Ok(guard) = state.next_item.lock() {
            if let Some(item) = guard.as_ref() {
                let _ = item.set_text(&sanitized.next);
            }
        }
        if let Ok(guard) = state.toggle_desktop_lyrics_lock_item.lock() {
            if let Some(item) = guard.as_ref() {
                let _ = item.set_text(sanitized.toggle_desktop_lyrics_lock(locked));
            }
        }
        if let Ok(guard) = state.quit_item.lock() {
            if let Some(item) = guard.as_ref() {
                let _ = item.set_text(&sanitized.quit);
            }
        }
    }

    Ok(())
}

pub fn sync_desktop_lyrics_lock(app: &AppHandle, visible: bool, locked: bool) {
    let Some(state) = app.try_state::<SystemTrayState>() else {
        return;
    };
    state
        .last_desktop_lyrics_locked
        .store(locked, Ordering::Release);
    #[cfg(desktop)]
    {
        let item = state
            .toggle_desktop_lyrics_lock_item
            .lock()
            .ok()
            .and_then(|guard| guard.clone());
        if let Some(item) = item {
            let label = state
                .current_labels()
                .toggle_desktop_lyrics_lock(locked)
                .to_string();
            let enabled = visible || locked;
            tauri::async_runtime::spawn(async move {
                let _ = item.set_text(&label);
                let _ = item.set_enabled(enabled);
            });
        }
    }
    #[cfg(not(desktop))]
    let _ = (state, visible, locked);
}

pub fn sync_window_visibility(app: &AppHandle, visible: bool) {
    let Some(state) = app.try_state::<SystemTrayState>() else {
        return;
    };
    let next = if visible { STATE_TRUE } else { STATE_FALSE };
    if state.last_window_visible.swap(next, Ordering::AcqRel) == next {
        return;
    }
    #[cfg(desktop)]
    if let Ok(guard) = state.toggle_window_item.lock() {
        if let Some(item) = guard.as_ref() {
            let labels = state.current_labels();
            if let Err(error) = item.set_text(labels.toggle_window(visible)) {
                tracing::debug!(
                    operation = "system_tray.sync_window_label",
                    error = %error,
                    "failed to update tray window toggle label",
                );
            }
        }
    };
}

pub fn sync_playback_state(app: &AppHandle, playing: bool) {
    let Some(state) = app.try_state::<SystemTrayState>() else {
        return;
    };
    let next = if playing { STATE_TRUE } else { STATE_FALSE };
    if state.last_playing.swap(next, Ordering::AcqRel) == next {
        return;
    }
    #[cfg(desktop)]
    if let Ok(guard) = state.toggle_playback_item.lock() {
        if let Some(item) = guard.as_ref() {
            let labels = state.current_labels();
            if let Err(error) = item.set_text(labels.toggle_playback(playing)) {
                tracing::debug!(
                    operation = "system_tray.sync_playback_label",
                    error = %error,
                    "failed to update tray playback label",
                );
            }
        }
    };
}

#[tauri::command]
pub fn window_close_behavior_get(
    state: State<'_, SystemTrayState>,
) -> Result<WindowCloseBehaviorSettings, String> {
    state.settings()
}

#[tauri::command]
pub fn window_close_behavior_set(
    state: State<'_, SystemTrayState>,
    close_behavior: WindowCloseBehavior,
) -> Result<WindowCloseBehaviorSettings, String> {
    state.set_close_behavior(close_behavior)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicU64;

    struct TempDir(PathBuf);
    impl TempDir {
        fn new() -> Self {
            static NEXT: AtomicU64 = AtomicU64::new(0);
            let path = std::env::temp_dir().join(format!(
                "spmusic-tray-{}-{}",
                std::process::id(),
                NEXT.fetch_add(1, Ordering::Relaxed)
            ));
            fs::create_dir_all(&path).unwrap();
            Self(path)
        }
        fn file(&self) -> PathBuf {
            self.0.join(SETTINGS_FILE)
        }
    }
    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn missing_and_corrupted_settings_default_to_minimize_to_tray() {
        let dir = TempDir::new();
        assert_eq!(
            load_close_behavior(&dir.file()),
            WindowCloseBehavior::MinimizeToTray
        );

        fs::write(dir.file(), b"{not json").unwrap();
        assert_eq!(
            load_close_behavior(&dir.file()),
            WindowCloseBehavior::MinimizeToTray
        );

        fs::write(dir.file(), br#"{"closeBehavior":"unknown"}"#).unwrap();
        assert_eq!(
            load_close_behavior(&dir.file()),
            WindowCloseBehavior::MinimizeToTray
        );

        fs::write(dir.file(), br#"{"closeBehavior":"exit","extra":1}"#).unwrap();
        assert_eq!(
            load_close_behavior(&dir.file()),
            WindowCloseBehavior::MinimizeToTray
        );
    }

    #[test]
    fn settings_persist_and_round_trip() {
        let dir = TempDir::new();
        let state = SystemTrayState::new(dir.file(), load_close_behavior(&dir.file()));
        state.tray_available.store(true, Ordering::Release);

        let initial = state.settings().unwrap();
        assert_eq!(
            initial,
            WindowCloseBehaviorSettings {
                close_behavior: WindowCloseBehavior::MinimizeToTray,
                tray_available: true,
            }
        );

        let updated = state.set_close_behavior(WindowCloseBehavior::Exit).unwrap();
        assert_eq!(updated.close_behavior, WindowCloseBehavior::Exit);
        assert_eq!(load_close_behavior(&dir.file()), WindowCloseBehavior::Exit);

        let restored = state
            .set_close_behavior(WindowCloseBehavior::MinimizeToTray)
            .unwrap();
        assert_eq!(restored.close_behavior, WindowCloseBehavior::MinimizeToTray);
        assert_eq!(
            load_close_behavior(&dir.file()),
            WindowCloseBehavior::MinimizeToTray
        );
    }

    #[test]
    fn close_policy_only_minimizes_when_tray_available_and_not_exiting() {
        assert!(should_minimize_on_close_policy(
            false,
            true,
            WindowCloseBehavior::MinimizeToTray
        ));
        assert!(!should_minimize_on_close_policy(
            false,
            false,
            WindowCloseBehavior::MinimizeToTray
        ));
        assert!(!should_minimize_on_close_policy(
            true,
            true,
            WindowCloseBehavior::MinimizeToTray
        ));
        assert!(!should_minimize_on_close_policy(
            false,
            true,
            WindowCloseBehavior::Exit
        ));
    }

    #[test]
    fn tray_labels_reflect_visibility_and_playback_state() {
        assert_eq!(toggle_window_label(true), "隐藏主窗口");
        assert_eq!(toggle_window_label(false), "显示主窗口");
        assert_eq!(toggle_playback_label(true), "暂停");
        assert_eq!(toggle_playback_label(false), "播放");

        let english = TrayMenuLabels {
            hide_window: "Hide Window".to_string(),
            show_window: "Show Window".to_string(),
            play: "Play".to_string(),
            pause: "Pause".to_string(),
            previous: "Previous".to_string(),
            next: "Next".to_string(),
            lock_desktop_lyrics: "Lock Desktop Lyrics".to_string(),
            unlock_desktop_lyrics: "Unlock Desktop Lyrics".to_string(),
            quit: "Quit SpMusic".to_string(),
        }
        .sanitize();
        assert_eq!(english.toggle_window(true), "Hide Window");
        assert_eq!(english.toggle_window(false), "Show Window");
        assert_eq!(english.toggle_playback(true), "Pause");
        assert_eq!(english.toggle_playback(false), "Play");
        assert_eq!(english.toggle_desktop_lyrics_lock(false), "Lock Desktop Lyrics");
        assert_eq!(english.toggle_desktop_lyrics_lock(true), "Unlock Desktop Lyrics");

        let fallback = TrayMenuLabels {
            hide_window: "   ".to_string(),
            show_window: "".to_string(),
            play: "  Play  ".to_string(),
            pause: "".to_string(),
            previous: "".to_string(),
            next: "".to_string(),
            lock_desktop_lyrics: "".to_string(),
            unlock_desktop_lyrics: "".to_string(),
            quit: "".to_string(),
        }
        .sanitize();
        assert_eq!(fallback.hide_window, "隐藏主窗口");
        assert_eq!(fallback.show_window, "显示主窗口");
        assert_eq!(fallback.play, "Play");
        assert_eq!(fallback.quit, "退出 SpMusic");
    }

    #[test]
    fn json_contract_uses_camel_case() {
        let settings = WindowCloseBehaviorSettings {
            close_behavior: WindowCloseBehavior::MinimizeToTray,
            tray_available: true,
        };
        let value = serde_json::to_value(settings).unwrap();
        assert_eq!(value["closeBehavior"], "minimizeToTray");
        assert_eq!(value["trayAvailable"], true);

        let action = serde_json::to_value(SystemTrayAction::TogglePlayback).unwrap();
        assert_eq!(action, "togglePlayback");
        assert_eq!(
            serde_json::to_value(SystemTrayAction::Restored).unwrap(),
            "restored"
        );
        for style in ["default", "light", "dark"] {
            assert!(serde_json::from_value::<TrayStyle>(style.into()).is_ok());
        }
        assert!(serde_json::from_value::<TrayStyle>("custom".into()).is_err());
    }
}
