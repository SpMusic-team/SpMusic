use std::{
    fs::{self, OpenOptions},
    io::Write,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Mutex,
    },
    time::Duration,
};

#[cfg(target_os = "linux")]
use std::{
    io::{BufRead, BufReader},
    process::{Child, ChildStdin, Command, Stdio},
    sync::Arc,
};

use serde::{Deserialize, Serialize};
use tauri::{
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, WindowEvent,
};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut};

const LABEL: &str = "desktop-lyrics";
const STATE_FILE: &str = "desktop-lyrics-state.json";
const DEFAULT_WIDTH: f64 = 860.0;
const DEFAULT_HEIGHT: f64 = 184.0;
const MIN_WIDTH: f64 = 480.0;
const MAX_WIDTH: f64 = 1360.0;
const MIN_HEIGHT: f64 = 124.0;
const MAX_HEIGHT: f64 = 280.0;

#[cfg(target_os = "linux")]
const HELPER_ARG: &str = "--desktop-lyrics-helper";
#[cfg(target_os = "linux")]
const HELPER_INIT_ENV: &str = "SPMUSIC_DESKTOP_LYRICS_INIT";
#[cfg(target_os = "linux")]
const HELPER_IPC_PREFIX: &str = "SPMUSIC_DL_IPC:";

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedBounds {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[cfg(target_os = "linux")]
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct HelperInitConfig {
    saved_bounds: Option<SavedBounds>,
    always_on_top: bool,
}

#[cfg(target_os = "linux")]
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
enum MainToHelperMessage {
    Line {
        payload: serde_json::Value,
    },
    SetLocked {
        locked: bool,
    },
    SetAlwaysOnTop {
        #[serde(rename = "alwaysOnTop")]
        always_on_top: bool,
    },
    ResetPosition,
    SetWidth {
        width: f64,
    },
    Close,
}

#[cfg(target_os = "linux")]
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
enum HelperToMainMessage {
    Ready,
    Closed,
    BoundsChanged { bounds: SavedBounds },
    Command { payload: serde_json::Value },
    TrayAction { payload: serde_json::Value },
}

#[cfg(target_os = "linux")]
struct HelperConnection {
    generation: u64,
    stdin: ChildStdin,
    child: Arc<Mutex<Child>>,
}

pub struct DesktopLyricsState {
    config_path: PathBuf,
    locked: AtomicBool,
    always_on_top: AtomicBool,
    unlock_shortcut_registered: AtomicBool,
    bounds_seq: AtomicU64,
    bounds: Mutex<Option<SavedBounds>>,
    #[cfg(target_os = "linux")]
    helper_seq: AtomicU64,
    #[cfg(target_os = "linux")]
    helper: Mutex<Option<HelperConnection>>,
}

impl DesktopLyricsState {
    pub fn initialize(config_dir: &Path) -> Self {
        let config_path = config_dir.join(STATE_FILE);
        let bounds = load_bounds(&config_path);
        Self {
            config_path,
            locked: AtomicBool::new(false),
            always_on_top: AtomicBool::new(true),
            unlock_shortcut_registered: AtomicBool::new(false),
            bounds_seq: AtomicU64::new(0),
            bounds: Mutex::new(bounds),
            #[cfg(target_os = "linux")]
            helper_seq: AtomicU64::new(0),
            #[cfg(target_os = "linux")]
            helper: Mutex::new(None),
        }
    }

    fn next_bounds_seq(&self) -> u64 {
        self.bounds_seq.fetch_add(1, Ordering::AcqRel) + 1
    }

    fn current_bounds_seq(&self) -> u64 {
        self.bounds_seq.load(Ordering::Acquire)
    }

    pub fn is_locked(&self) -> bool {
        self.locked.load(Ordering::Acquire)
    }

    pub fn is_always_on_top(&self) -> bool {
        self.always_on_top.load(Ordering::Acquire)
    }

    fn set_locked_flag(&self, locked: bool) {
        self.locked.store(locked, Ordering::Release);
    }

    fn set_always_on_top_flag(&self, always_on_top: bool) {
        self.always_on_top.store(always_on_top, Ordering::Release);
    }

    fn saved_bounds(&self) -> Option<SavedBounds> {
        self.bounds.lock().ok().and_then(|guard| *guard)
    }

    fn update_bounds(&self, next: SavedBounds) {
        let clamped = SavedBounds {
            x: next.x.round(),
            y: next.y.round(),
            width: next.width.clamp(MIN_WIDTH, MAX_WIDTH).round(),
            height: next.height.clamp(MIN_HEIGHT, MAX_HEIGHT).round(),
        };
        if let Ok(mut guard) = self.bounds.lock() {
            if *guard == Some(clamped) {
                return;
            }
            *guard = Some(clamped);
        }
        let _ = persist_bounds(&self.config_path, clamped);
    }

    fn clear_bounds(&self) {
        if let Ok(mut guard) = self.bounds.lock() {
            *guard = None;
        }
        let _ = fs::remove_file(&self.config_path);
    }

    #[cfg(target_os = "linux")]
    fn next_helper_generation(&self) -> u64 {
        self.helper_seq.fetch_add(1, Ordering::AcqRel) + 1
    }

    #[cfg(target_os = "linux")]
    fn has_active_helper(&self) -> bool {
        self.helper
            .lock()
            .ok()
            .is_some_and(|guard| guard.is_some())
    }

    #[cfg(target_os = "linux")]
    fn send_helper_message(&self, message: &MainToHelperMessage) -> Result<bool, String> {
        let mut guard = self
            .helper
            .lock()
            .map_err(|_| "桌面歌词进程锁已损坏".to_string())?;
        let Some(conn) = guard.as_mut() else {
            return Ok(false);
        };
        let encoded = serde_json::to_string(message).map_err(|error| error.to_string())?;
        if let Err(error) = writeln!(conn.stdin, "{encoded}").and_then(|()| conn.stdin.flush()) {
            *guard = None;
            return Err(format!("写入桌面歌词进程失败：{error}"));
        }
        Ok(true)
    }

    #[cfg(target_os = "linux")]
    fn take_helper(&self) -> Option<HelperConnection> {
        self.helper.lock().ok().and_then(|mut guard| guard.take())
    }

    #[cfg(target_os = "linux")]
    fn take_helper_if_generation(&self, generation: u64) -> Option<HelperConnection> {
        let mut guard = self.helper.lock().ok()?;
        if guard.as_ref().is_some_and(|conn| conn.generation == generation) {
            guard.take()
        } else {
            None
        }
    }
}

fn load_bounds(path: &Path) -> Option<SavedBounds> {
    let bytes = fs::read(path).ok()?;
    let parsed = serde_json::from_slice::<SavedBounds>(&bytes).ok()?;
    if !parsed.x.is_finite()
        || !parsed.y.is_finite()
        || !parsed.width.is_finite()
        || !parsed.height.is_finite()
    {
        return None;
    }
    Some(SavedBounds {
        x: parsed.x,
        y: parsed.y,
        width: parsed.width.clamp(MIN_WIDTH, MAX_WIDTH),
        height: parsed.height.clamp(MIN_HEIGHT, MAX_HEIGHT),
    })
}

fn persist_bounds(path: &Path, bounds: SavedBounds) -> Result<(), String> {
    let bytes = serde_json::to_vec_pretty(&bounds).map_err(|error| error.to_string())?;
    let temporary = path.with_extension("json.tmp");
    let result = (|| -> std::io::Result<()> {
        let mut file = OpenOptions::new()
            .create(true)
            .truncate(true)
            .write(true)
            .open(&temporary)?;
        file.write_all(&bytes)?;
        drop(file);
        fs::rename(&temporary, path)
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temporary);
    }
    result.map_err(|error| error.to_string())
}

fn clamp_bounds_to_work_area(
    bounds: SavedBounds,
    area_x: f64,
    area_y: f64,
    area_w: f64,
    area_h: f64,
) -> SavedBounds {
    let width = bounds.width.clamp(MIN_WIDTH, (area_w * 0.96).clamp(MIN_WIDTH, MAX_WIDTH));
    let height = bounds.height.clamp(MIN_HEIGHT, (area_h * 0.5).clamp(MIN_HEIGHT, MAX_HEIGHT));
    let max_x = (area_x + area_w - width).max(area_x);
    let max_y = (area_y + area_h - height).max(area_y);
    SavedBounds {
        x: bounds.x.clamp(area_x, max_x),
        y: bounds.y.clamp(area_y, max_y),
        width,
        height,
    }
}

fn default_bounds_for_work_area(
    area_x: f64,
    area_y: f64,
    area_w: f64,
    area_h: f64,
    preferred_width: Option<f64>,
) -> SavedBounds {
    let width = preferred_width
        .unwrap_or(DEFAULT_WIDTH)
        .clamp(MIN_WIDTH, MAX_WIDTH)
        .min((area_w * 0.92).max(MIN_WIDTH));
    let height = DEFAULT_HEIGHT;
    let bottom_gap = (area_h * 0.18).min(210.0);
    SavedBounds {
        x: area_x + ((area_w - width) / 2.0).max(0.0),
        y: area_y + (area_h - bottom_gap - height).max(0.0),
        width,
        height,
    }
}

fn monitor_work_area_logical(window: &WebviewWindow) -> Option<(f64, f64, f64, f64)> {
    let monitor = window.current_monitor().ok()??;
    let scale = monitor.scale_factor();
    let area = monitor.work_area();
    Some((
        area.position.x as f64 / scale,
        area.position.y as f64 / scale,
        area.size.width as f64 / scale,
        area.size.height as f64 / scale,
    ))
}

fn capture_logical_bounds(window: &WebviewWindow) -> Option<SavedBounds> {
    let scale = window.scale_factor().ok()?;
    let pos = window.outer_position().ok()?;
    let size = window.inner_size().ok()?;
    if size.width == 0 || size.height == 0 || scale <= 0.0 {
        return None;
    }
    Some(SavedBounds {
        x: pos.x as f64 / scale,
        y: pos.y as f64 / scale,
        width: size.width as f64 / scale,
        height: size.height as f64 / scale,
    })
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct LockChangedPayload {
    locked: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AlwaysOnTopStatus {
    pub always_on_top: bool,
    pub wayland_limited: bool,
}

fn is_wayland_session() -> bool {
    #[cfg(target_os = "linux")]
    {
        let has_wayland = std::env::var_os("WAYLAND_DISPLAY").is_some_and(|v| !v.is_empty())
            || std::env::var("XDG_SESSION_TYPE")
                .map(|value| value.eq_ignore_ascii_case("wayland"))
                .unwrap_or(false);
        has_wayland
    }
    #[cfg(not(target_os = "linux"))]
    {
        false
    }
}

#[cfg(target_os = "linux")]
fn is_forced_x11_backend() -> bool {
    std::env::var("GDK_BACKEND")
        .map(|value| value.eq_ignore_ascii_case("x11"))
        .unwrap_or(false)
}

#[cfg(target_os = "linux")]
fn has_x11_display() -> bool {
    std::env::var_os("DISPLAY").is_some_and(|value| !value.is_empty())
}

#[cfg(target_os = "linux")]
fn should_use_x11_helper_for(has_wayland: bool, has_display: bool, forced_x11: bool) -> bool {
    has_wayland && has_display && !forced_x11
}

#[cfg(target_os = "linux")]
fn should_use_x11_helper() -> bool {
    should_use_x11_helper_for(is_wayland_session(), has_x11_display(), is_forced_x11_backend())
}

#[cfg(target_os = "linux")]
pub fn is_helper_process_args() -> bool {
    std::env::args().any(|arg| arg == HELPER_ARG)
}

fn is_wayland_without_x11_backend() -> bool {
    #[cfg(target_os = "linux")]
    {
        is_wayland_session() && !is_forced_x11_backend() && !has_x11_display()
    }
    #[cfg(not(target_os = "linux"))]
    {
        false
    }
}

pub fn is_visible(app: &AppHandle) -> bool {
    if app.get_webview_window(LABEL).is_some() {
        return true;
    }
    #[cfg(target_os = "linux")]
    {
        if app
            .try_state::<DesktopLyricsState>()
            .is_some_and(|state| state.has_active_helper())
        {
            return true;
        }
    }
    false
}

pub fn shutdown(app: &AppHandle) {
    #[cfg(target_os = "linux")]
    {
        if let Some(state) = app.try_state::<DesktopLyricsState>() {
            if let Some(conn) = state.take_helper() {
                terminate_helper_connection(conn, true);
            }
        }
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = app;
    }
}

#[cfg(target_os = "linux")]
fn terminate_helper_connection(mut conn: HelperConnection, wait_synchronously: bool) {
    if let Ok(encoded) = serde_json::to_string(&MainToHelperMessage::Close) {
        let _ = writeln!(conn.stdin, "{encoded}");
        let _ = conn.stdin.flush();
    }
    drop(conn.stdin);
    let child = conn.child;
    let cleanup = move || {
        let deadline = std::time::Instant::now() + Duration::from_millis(600);
        loop {
            let exited = child
                .lock()
                .ok()
                .and_then(|mut guard| guard.try_wait().ok())
                .flatten()
                .is_some();
            if exited {
                return;
            }
            if std::time::Instant::now() >= deadline {
                if let Ok(mut guard) = child.lock() {
                    let _ = guard.kill();
                    let _ = guard.wait();
                }
                return;
            }
            std::thread::sleep(Duration::from_millis(25));
        }
    };
    if wait_synchronously {
        cleanup();
    } else {
        std::thread::spawn(cleanup);
    }
}

fn unlock_shortcut() -> Shortcut {
    Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::KeyL)
}

fn sync_unlock_shortcut(app: &AppHandle, active: bool) {
    let Some(state) = app.try_state::<DesktopLyricsState>() else {
        return;
    };
    let shortcut = unlock_shortcut();
    if active {
        if state
            .unlock_shortcut_registered
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .is_ok()
        {
            if app.global_shortcut().is_registered(shortcut)
                || app.global_shortcut().register(shortcut).is_err()
            {
                state
                    .unlock_shortcut_registered
                    .store(false, Ordering::Release);
            }
        }
    } else if state.unlock_shortcut_registered.swap(false, Ordering::AcqRel) {
        let _ = app.global_shortcut().unregister(shortcut);
    }
}

pub fn handle_unlock_shortcut(app: &AppHandle, shortcut: &Shortcut) -> bool {
    if *shortcut != unlock_shortcut() {
        return false;
    }
    let locked = app
        .try_state::<DesktopLyricsState>()
        .is_some_and(|state| state.is_locked());
    if !locked {
        return false;
    }
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        let _ = set_locked(&handle, false);
    });
    true
}

fn broadcast_lock_state(app: &AppHandle, visible: bool, locked: bool) {
    sync_unlock_shortcut(app, visible && locked);
    crate::system_tray::sync_desktop_lyrics_lock(app, visible, locked);
    let payload = LockChangedPayload { locked };
    let _ = app.emit_to("main", "desktop-lyrics-lock-changed", payload.clone());
    let _ = app.emit_to(LABEL, "desktop-lyrics-lock-changed", payload);
}

#[tauri::command]
pub async fn desktop_lyrics_set_visible(
    window: WebviewWindow,
    visible: bool,
) -> Result<(), String> {
    set_visible(window, visible).map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn desktop_lyrics_set_locked(app: AppHandle, locked: bool) -> Result<bool, String> {
    set_locked(&app, locked)
}

#[tauri::command]
pub async fn desktop_lyrics_set_always_on_top(
    app: AppHandle,
    always_on_top: bool,
) -> Result<AlwaysOnTopStatus, String> {
    if let Some(state) = app.try_state::<DesktopLyricsState>() {
        state.set_always_on_top_flag(always_on_top);
        #[cfg(target_os = "linux")]
        {
            let _ = state.send_helper_message(&MainToHelperMessage::SetAlwaysOnTop {
                always_on_top,
            })?;
        }
    }
    if let Some(overlay) = app.get_webview_window(LABEL) {
        overlay
            .set_always_on_top(always_on_top)
            .map_err(|error| format!("设置桌面歌词置顶失败：{error}"))?;
    }
    let status = AlwaysOnTopStatus {
        always_on_top,
        wayland_limited: is_wayland_without_x11_backend(),
    };
    let _ = app.emit_to("main", "desktop-lyrics-always-on-top-changed", status.clone());
    let _ = app.emit_to(LABEL, "desktop-lyrics-always-on-top-changed", status.clone());
    Ok(status)
}

#[tauri::command]
pub async fn desktop_lyrics_reset_position(window: WebviewWindow) -> Result<(), String> {
    let app = window.app_handle();
    if let Some(state) = app.try_state::<DesktopLyricsState>() {
        state.clear_bounds();
        #[cfg(target_os = "linux")]
        {
            if state.send_helper_message(&MainToHelperMessage::ResetPosition)? {
                return Ok(());
            }
        }
    }
    if let Some(overlay) = app.get_webview_window(LABEL) {
        if let Some((ax, ay, aw, ah)) = monitor_work_area_logical(&window) {
            let target = default_bounds_for_work_area(ax, ay, aw, ah, None);
            let _ = overlay.set_size(LogicalSize::new(target.width, target.height));
            let _ = overlay.set_position(LogicalPosition::new(target.x, target.y));
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn desktop_lyrics_set_width(app: AppHandle, width: f64) -> Result<(), String> {
    let clamped = width.clamp(MIN_WIDTH, MAX_WIDTH).round();
    #[cfg(target_os = "linux")]
    if let Some(state) = app.try_state::<DesktopLyricsState>() {
        if state.send_helper_message(&MainToHelperMessage::SetWidth { width: clamped })? {
            return Ok(());
        }
    }
    if let Some(overlay) = app.get_webview_window(LABEL) {
        let current = capture_logical_bounds(&overlay);
        let height = current.map(|b| b.height).unwrap_or(DEFAULT_HEIGHT);
        overlay
            .set_size(LogicalSize::new(clamped, height))
            .map_err(|error| error.to_string())?;
        if let (Some(prev), Some((ax, ay, aw, ah))) =
            (current, monitor_work_area_logical(&overlay))
        {
            let center_x = prev.x + prev.width / 2.0;
            let next = clamp_bounds_to_work_area(
                SavedBounds {
                    x: center_x - clamped / 2.0,
                    y: prev.y,
                    width: clamped,
                    height,
                },
                ax,
                ay,
                aw,
                ah,
            );
            let _ = overlay.set_position(LogicalPosition::new(next.x, next.y));
            if let Some(state) = app.try_state::<DesktopLyricsState>() {
                state.update_bounds(next);
            }
        }
    } else if let Some(state) = app.try_state::<DesktopLyricsState>() {
        if let Some(mut saved) = state.saved_bounds() {
            saved.width = clamped;
            state.update_bounds(saved);
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn desktop_lyrics_publish_line(
    app: AppHandle,
    payload: serde_json::Value,
) -> Result<(), String> {
    #[cfg(target_os = "linux")]
    if let Some(state) = app.try_state::<DesktopLyricsState>() {
        if state.send_helper_message(&MainToHelperMessage::Line {
            payload: payload.clone(),
        })? {
            return Ok(());
        }
    }
    if app.get_webview_window(LABEL).is_some() {
        app.emit_to(LABEL, "desktop-lyrics-line", payload)
            .map_err(|error| error.to_string())?;
    }
    Ok(())
}

pub fn set_locked(app: &AppHandle, locked: bool) -> Result<bool, String> {
    #[cfg(target_os = "linux")]
    let helper_visible = if let Some(state) = app.try_state::<DesktopLyricsState>() {
        state.send_helper_message(&MainToHelperMessage::SetLocked { locked })?
    } else {
        false
    };
    #[cfg(not(target_os = "linux"))]
    let helper_visible = false;

    let visible = if helper_visible {
        true
    } else if let Some(overlay) = app.get_webview_window(LABEL) {
        overlay
            .set_ignore_cursor_events(locked)
            .map_err(|error| format!("设置桌面歌词鼠标穿透失败：{error}"))?;
        true
    } else {
        false
    };
    let effective_locked = visible && locked;
    if let Some(state) = app.try_state::<DesktopLyricsState>() {
        state.set_locked_flag(effective_locked);
    }
    broadcast_lock_state(app, visible, effective_locked);
    Ok(effective_locked)
}

pub fn toggle_lock(app: &AppHandle) {
    let currently_locked = app
        .try_state::<DesktopLyricsState>()
        .map(|state| state.is_locked())
        .unwrap_or(false);
    let _ = set_locked(app, !currently_locked);
}

#[cfg(target_os = "linux")]
fn set_visible_x11_helper(app: &AppHandle, visible: bool) -> tauri::Result<()> {
    let Some(state) = app.try_state::<DesktopLyricsState>() else {
        return Ok(());
    };
    if !visible {
        if let Some(conn) = state.take_helper() {
            terminate_helper_connection(conn, false);
        }
        state.set_locked_flag(false);
        broadcast_lock_state(app, false, false);
        return Ok(());
    }
    if state.has_active_helper() {
        return Ok(());
    }

    let exe = std::env::current_exe().map_err(tauri::Error::Io)?;
    let init = HelperInitConfig {
        saved_bounds: state.saved_bounds(),
        always_on_top: state.is_always_on_top(),
    };
    let init_json = serde_json::to_string(&init)
        .map_err(|error| tauri::Error::Io(std::io::Error::other(error)))?;

    let mut command = Command::new(exe);
    command
        .arg(HELPER_ARG)
        .env("GDK_BACKEND", "x11")
        .env(HELPER_INIT_ENV, init_json)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::inherit());
    if std::path::Path::new("/proc/driver/nvidia/version").exists()
        && std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none()
    {
        command.env("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
    }

    let mut child = command.spawn().map_err(tauri::Error::Io)?;
    let stdin = child.stdin.take().ok_or_else(|| {
        tauri::Error::Io(std::io::Error::other("无法获取桌面歌词子进程标准输入"))
    })?;
    let stdout = child.stdout.take().ok_or_else(|| {
        tauri::Error::Io(std::io::Error::other("无法获取桌面歌词子进程标准输出"))
    })?;

    let generation = state.next_helper_generation();
    let child_arc = Arc::new(Mutex::new(child));
    if let Ok(mut guard) = state.helper.lock() {
        *guard = Some(HelperConnection {
            generation,
            stdin,
            child: Arc::clone(&child_arc),
        });
    }
    state.set_locked_flag(false);
    broadcast_lock_state(app, true, false);

    let app_handle = app.clone();
    std::thread::spawn(move || {
        let reader = BufReader::new(stdout);
        for line in reader.lines() {
            let Ok(line) = line else {
                break;
            };
            let Some(payload) = line.strip_prefix(HELPER_IPC_PREFIX) else {
                continue;
            };
            let Ok(message) = serde_json::from_str::<HelperToMainMessage>(payload) else {
                tracing::warn!(
                    operation = "desktop_lyrics.helper.ipc_parse",
                    raw = %payload,
                    "failed to parse desktop lyrics helper IPC message"
                );
                continue;
            };
            match message {
                HelperToMainMessage::Ready => {
                    let _ = app_handle.emit_to("main", "desktop-lyrics-ready", ());
                }
                HelperToMainMessage::BoundsChanged { bounds } => {
                    if let Some(state) = app_handle.try_state::<DesktopLyricsState>() {
                        state.update_bounds(bounds);
                    }
                }
                HelperToMainMessage::Command { payload } => {
                    let _ = app_handle.emit_to("main", "desktop-lyrics-command", payload);
                }
                HelperToMainMessage::TrayAction { payload } => {
                    let _ = app_handle.emit_to("main", "spmusic://tray-action", payload);
                }
                HelperToMainMessage::Closed => {
                    break;
                }
            }
        }

        if let Ok(mut guard) = child_arc.lock() {
            let _ = guard.wait();
        }
        let was_active = app_handle
            .try_state::<DesktopLyricsState>()
            .and_then(|state| state.take_helper_if_generation(generation))
            .is_some();
        if was_active {
            if let Some(state) = app_handle.try_state::<DesktopLyricsState>() {
                state.set_locked_flag(false);
            }
            broadcast_lock_state(&app_handle, false, false);
            let _ = app_handle.emit_to("main", "desktop-lyrics-closed", ());
        }
    });

    Ok(())
}

pub(crate) fn set_visible(main: WebviewWindow, visible: bool) -> tauri::Result<()> {
    let app = main.app_handle();
    #[cfg(target_os = "linux")]
    if should_use_x11_helper() {
        return set_visible_x11_helper(app, visible);
    }

    if let Some(overlay) = app.get_webview_window(LABEL) {
        if !visible {
            if let (Some(bounds), Some(state)) = (
                capture_logical_bounds(&overlay),
                app.try_state::<DesktopLyricsState>(),
            ) {
                state.update_bounds(bounds);
            }
            overlay.destroy()?;
            if let Some(state) = app.try_state::<DesktopLyricsState>() {
                state.set_locked_flag(false);
            }
            broadcast_lock_state(app, false, false);
        }
        return Ok(());
    }
    if !visible {
        return Ok(());
    }

    let saved = app
        .try_state::<DesktopLyricsState>()
        .and_then(|state| state.saved_bounds());
    let always_on_top = app
        .try_state::<DesktopLyricsState>()
        .map(|state| state.is_always_on_top())
        .unwrap_or(true);

    let mut builder = WebviewWindowBuilder::new(
        app,
        LABEL,
        WebviewUrl::App("index.html#desktop-lyrics".into()),
    )
    .title("SPMusic · 桌面歌词")
    .transparent(true)
    .decorations(false)
    .shadow(false)
    .resizable(true)
    .min_inner_size(MIN_WIDTH, MIN_HEIGHT)
    .max_inner_size(MAX_WIDTH, MAX_HEIGHT)
    .always_on_top(always_on_top)
    .skip_taskbar(true)
    .focused(false)
    .visible(false)
    .inner_size(DEFAULT_WIDTH, DEFAULT_HEIGHT);

    if let Some((ax, ay, aw, ah)) = monitor_work_area_logical(&main) {
        let target = match saved {
            Some(bounds) => clamp_bounds_to_work_area(bounds, ax, ay, aw, ah),
            None => default_bounds_for_work_area(ax, ay, aw, ah, None),
        };
        builder = builder
            .inner_size(target.width, target.height)
            .position(target.x, target.y);
    }

    let overlay = builder.build()?;
    if let Some(state) = app.try_state::<DesktopLyricsState>() {
        state.set_locked_flag(false);
    }
    broadcast_lock_state(app, true, false);

    let app_handle = app.clone();
    overlay.on_window_event(move |event| match event {
        WindowEvent::Moved(_) | WindowEvent::Resized(_) => {
            let Some(seq) = app_handle
                .try_state::<DesktopLyricsState>()
                .map(|state| state.next_bounds_seq())
            else {
                return;
            };
            let handle = app_handle.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_millis(250)).await;
                let still_latest = handle
                    .try_state::<DesktopLyricsState>()
                    .is_some_and(|state| state.current_bounds_seq() == seq);
                if !still_latest {
                    return;
                }
                if let (Some(overlay), Some(state)) = (
                    handle.get_webview_window(LABEL),
                    handle.try_state::<DesktopLyricsState>(),
                ) {
                    if let Some(bounds) = capture_logical_bounds(&overlay) {
                        state.update_bounds(bounds);
                    }
                }
            });
        }
        WindowEvent::Destroyed => {
            if let Some(state) = app_handle.try_state::<DesktopLyricsState>() {
                state.set_locked_flag(false);
            }
            let handle = app_handle.clone();
            let main_handle = main.clone();
            tauri::async_runtime::spawn(async move {
                broadcast_lock_state(&handle, false, false);
                let _ = main_handle.emit_to("main", "desktop-lyrics-closed", ());
            });
        }
        _ => {}
    });
    Ok(())
}

#[cfg(target_os = "linux")]
struct HelperStdout(Mutex<std::io::Stdout>);

#[cfg(target_os = "linux")]
impl HelperStdout {
    fn new() -> Self {
        Self(Mutex::new(std::io::stdout()))
    }

    fn send(&self, message: &HelperToMainMessage) {
        let Ok(encoded) = serde_json::to_string(message) else {
            return;
        };
        if let Ok(mut stdout) = self.0.lock() {
            let _ = writeln!(stdout, "{HELPER_IPC_PREFIX}{encoded}");
            let _ = stdout.flush();
        }
    }
}

#[cfg(target_os = "linux")]
#[tauri::command]
fn desktop_lyrics_helper_emit(
    ipc: tauri::State<'_, HelperStdout>,
    event: String,
    payload: serde_json::Value,
) -> Result<(), String> {
    let message = match event.as_str() {
        "desktop-lyrics-ready" => HelperToMainMessage::Ready,
        "desktop-lyrics-command" => HelperToMainMessage::Command { payload },
        "spmusic://tray-action" => HelperToMainMessage::TrayAction { payload },
        _ => return Ok(()),
    };
    ipc.send(&message);
    Ok(())
}

#[cfg(target_os = "linux")]
fn helper_monitor_work_area(app: &AppHandle) -> Option<(f64, f64, f64, f64)> {
    let monitor = app
        .primary_monitor()
        .ok()
        .flatten()
        .or_else(|| app.available_monitors().ok()?.into_iter().next())?;
    let scale = monitor.scale_factor();
    let area = monitor.work_area();
    Some((
        area.position.x as f64 / scale,
        area.position.y as f64 / scale,
        area.size.width as f64 / scale,
        area.size.height as f64 / scale,
    ))
}

#[cfg(target_os = "linux")]
pub fn run_x11_helper() {
    std::env::set_var("GDK_BACKEND", "x11");
    if std::path::Path::new("/proc/driver/nvidia/version").exists()
        && std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none()
    {
        std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
    }

    let init = std::env::var(HELPER_INIT_ENV)
        .ok()
        .and_then(|raw| serde_json::from_str::<HelperInitConfig>(&raw).ok())
        .unwrap_or(HelperInitConfig {
            saved_bounds: None,
            always_on_top: true,
        });

    let mut context = tauri::generate_context!();
    context.config_mut().app.windows.clear();

    let bounds_seq = Arc::new(AtomicU64::new(0));
    let closed_sent = Arc::new(AtomicBool::new(false));

    tauri::Builder::default()
        .manage(HelperStdout::new())
        .invoke_handler(tauri::generate_handler![
            desktop_lyrics_helper_emit,
            crate::fonts::fonts_list_custom,
            crate::fonts::fonts_read_custom_bytes,
        ])
        .setup(move |app| {
            let mut builder = WebviewWindowBuilder::new(
                app,
                LABEL,
                WebviewUrl::App("index.html#desktop-lyrics?helper=1".into()),
            )
            .title("SPMusic · 桌面歌词")
            .transparent(true)
            .decorations(false)
            .shadow(false)
            .resizable(true)
            .min_inner_size(MIN_WIDTH, MIN_HEIGHT)
            .max_inner_size(MAX_WIDTH, MAX_HEIGHT)
            .always_on_top(init.always_on_top)
            .skip_taskbar(true)
            .focused(false)
            .visible(false)
            .inner_size(DEFAULT_WIDTH, DEFAULT_HEIGHT);

            if let Some((ax, ay, aw, ah)) = helper_monitor_work_area(app.handle()) {
                let target = match init.saved_bounds {
                    Some(bounds) => clamp_bounds_to_work_area(bounds, ax, ay, aw, ah),
                    None => default_bounds_for_work_area(ax, ay, aw, ah, None),
                };
                builder = builder
                    .inner_size(target.width, target.height)
                    .position(target.x, target.y);
            }

            let overlay = builder.build()?;

            let handle_for_events = app.handle().clone();
            let seq_for_events = Arc::clone(&bounds_seq);
            let closed_for_events = Arc::clone(&closed_sent);
            overlay.on_window_event(move |event| match event {
                WindowEvent::Moved(_) | WindowEvent::Resized(_) => {
                    let seq = seq_for_events.fetch_add(1, Ordering::AcqRel) + 1;
                    let handle = handle_for_events.clone();
                    let seq_check = Arc::clone(&seq_for_events);
                    tauri::async_runtime::spawn(async move {
                        tokio::time::sleep(Duration::from_millis(250)).await;
                        if seq_check.load(Ordering::Acquire) != seq {
                            return;
                        }
                        if let Some(overlay) = handle.get_webview_window(LABEL) {
                            if let Some(bounds) = capture_logical_bounds(&overlay) {
                                handle
                                    .state::<HelperStdout>()
                                    .send(&HelperToMainMessage::BoundsChanged { bounds });
                            }
                        }
                    });
                }
                WindowEvent::Destroyed => {
                    if !closed_for_events.swap(true, Ordering::AcqRel) {
                        handle_for_events
                            .state::<HelperStdout>()
                            .send(&HelperToMainMessage::Closed);
                    }
                    handle_for_events.exit(0);
                }
                _ => {}
            });

            let handle_for_stdin = app.handle().clone();
            let closed_for_stdin = Arc::clone(&closed_sent);
            std::thread::spawn(move || {
                let stdin = std::io::stdin();
                for line in stdin.lock().lines() {
                    let Ok(line) = line else {
                        break;
                    };
                    if line.trim().is_empty() {
                        continue;
                    }
                    let Ok(message) = serde_json::from_str::<MainToHelperMessage>(&line) else {
                        continue;
                    };
                    match message {
                        MainToHelperMessage::Line { payload } => {
                            let _ = handle_for_stdin.emit_to(LABEL, "desktop-lyrics-line", payload);
                        }
                        MainToHelperMessage::SetLocked { locked } => {
                            if let Some(overlay) = handle_for_stdin.get_webview_window(LABEL) {
                                let _ = overlay.set_ignore_cursor_events(locked);
                            }
                            let _ = handle_for_stdin.emit_to(
                                LABEL,
                                "desktop-lyrics-lock-changed",
                                LockChangedPayload { locked },
                            );
                        }
                        MainToHelperMessage::SetAlwaysOnTop { always_on_top } => {
                            if let Some(overlay) = handle_for_stdin.get_webview_window(LABEL) {
                                let _ = overlay.set_always_on_top(always_on_top);
                            }
                            let _ = handle_for_stdin.emit_to(
                                LABEL,
                                "desktop-lyrics-always-on-top-changed",
                                AlwaysOnTopStatus {
                                    always_on_top,
                                    wayland_limited: false,
                                },
                            );
                        }
                        MainToHelperMessage::ResetPosition => {
                            if let Some(overlay) = handle_for_stdin.get_webview_window(LABEL) {
                                if let Some((ax, ay, aw, ah)) = monitor_work_area_logical(&overlay) {
                                    let target = default_bounds_for_work_area(ax, ay, aw, ah, None);
                                    let _ = overlay
                                        .set_size(LogicalSize::new(target.width, target.height));
                                    let _ = overlay
                                        .set_position(LogicalPosition::new(target.x, target.y));
                                }
                            }
                        }
                        MainToHelperMessage::SetWidth { width } => {
                            let clamped = width.clamp(MIN_WIDTH, MAX_WIDTH).round();
                            if let Some(overlay) = handle_for_stdin.get_webview_window(LABEL) {
                                let current = capture_logical_bounds(&overlay);
                                let height = current.map(|b| b.height).unwrap_or(DEFAULT_HEIGHT);
                                let _ = overlay.set_size(LogicalSize::new(clamped, height));
                                if let (Some(prev), Some((ax, ay, aw, ah))) =
                                    (current, monitor_work_area_logical(&overlay))
                                {
                                    let center_x = prev.x + prev.width / 2.0;
                                    let next = clamp_bounds_to_work_area(
                                        SavedBounds {
                                            x: center_x - clamped / 2.0,
                                            y: prev.y,
                                            width: clamped,
                                            height,
                                        },
                                        ax,
                                        ay,
                                        aw,
                                        ah,
                                    );
                                    let _ = overlay
                                        .set_position(LogicalPosition::new(next.x, next.y));
                                    handle_for_stdin
                                        .state::<HelperStdout>()
                                        .send(&HelperToMainMessage::BoundsChanged { bounds: next });
                                }
                            }
                        }
                        MainToHelperMessage::Close => {
                            if let Some(overlay) = handle_for_stdin.get_webview_window(LABEL) {
                                if let Some(bounds) = capture_logical_bounds(&overlay) {
                                    handle_for_stdin
                                        .state::<HelperStdout>()
                                        .send(&HelperToMainMessage::BoundsChanged { bounds });
                                }
                                let _ = overlay.destroy();
                            }
                            if !closed_for_stdin.swap(true, Ordering::AcqRel) {
                                handle_for_stdin
                                    .state::<HelperStdout>()
                                    .send(&HelperToMainMessage::Closed);
                            }
                            handle_for_stdin.exit(0);
                            return;
                        }
                    }
                }
                handle_for_stdin.exit(0);
            });

            Ok(())
        })
        .build(context)
        .expect("error while building desktop lyrics X11 helper")
        .run(|_, _| {});
}

#[cfg(test)]
mod tests {
    use super::{clamp_bounds_to_work_area, default_bounds_for_work_area, SavedBounds};
    #[cfg(target_os = "linux")]
    use super::{should_use_x11_helper_for, HelperToMainMessage, MainToHelperMessage};

    #[test]
    fn clamps_offscreen_bounds_into_monitor_work_area() {
        let clamped = clamp_bounds_to_work_area(
            SavedBounds {
                x: 4000.0,
                y: -200.0,
                width: 900.0,
                height: 170.0,
            },
            0.0,
            0.0,
            1920.0,
            1040.0,
        );
        assert_eq!(clamped.x, 1020.0);
        assert_eq!(clamped.y, 0.0);
        assert_eq!(clamped.width, 900.0);
        assert_eq!(clamped.height, 170.0);
    }

    #[test]
    fn computes_centered_default_bounds() {
        let bounds = default_bounds_for_work_area(0.0, 0.0, 1920.0, 1040.0, None);
        assert_eq!(bounds.width, 860.0);
        assert_eq!(bounds.x, 530.0);
        assert!(bounds.y > 600.0 && bounds.y < 800.0);
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn uses_x11_helper_only_on_wayland_with_xwayland_and_without_forced_x11() {
        assert!(should_use_x11_helper_for(true, true, false));
        assert!(!should_use_x11_helper_for(true, true, true));
        assert!(!should_use_x11_helper_for(true, false, false));
        assert!(!should_use_x11_helper_for(false, true, false));
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn helper_ipc_messages_round_trip() {
        let to_helper = MainToHelperMessage::SetAlwaysOnTop {
            always_on_top: true,
        };
        let encoded = serde_json::to_string(&to_helper).unwrap();
        let decoded: MainToHelperMessage = serde_json::from_str(&encoded).unwrap();
        assert_eq!(decoded, to_helper);

        let to_main = HelperToMainMessage::BoundsChanged {
            bounds: SavedBounds {
                x: 120.0,
                y: 800.0,
                width: 860.0,
                height: 184.0,
            },
        };
        let encoded = serde_json::to_string(&to_main).unwrap();
        let decoded: HelperToMainMessage = serde_json::from_str(&encoded).unwrap();
        assert_eq!(decoded, to_main);
    }
}
