pub mod bridge;
pub mod client;
pub mod dispatcher;
pub mod mcp;
pub mod protocol;
pub mod server;
pub mod settings;

use std::{
    fs,
    path::PathBuf,
    sync::{Arc, Mutex},
};

use serde_json::Value;
use tauri::{AppHandle, Manager, State};

use crate::ai_control::{
    bridge::AiControlBridge,
    dispatcher::{dispatch, AiAuditLog},
    protocol::{
        discover_cli_path, now_ms, runtime_file_path, AiAuditEntry, AiBridgeReply,
        AiControlSettingsPayload, AiControlStatus, RpcError, RpcRequest, RuntimeDescriptor,
        PROTOCOL_VERSION,
    },
    server::{start_server, ControlServerHandle, ServerBackend},
    settings::{
        atomic_write, load_or_create_token, load_settings, mask_token, regenerate_token,
        save_settings, token_path, AiControlSettings, PermissionKey,
    },
};

struct StateInner {
    settings: AiControlSettings,
    token: String,
    server: Option<ControlServerHandle>,
    last_error: Option<String>,
}

pub struct AiControlManager {
    app: AppHandle,
    config_dir: PathBuf,
    data_dir: PathBuf,
    inner: Mutex<StateInner>,
    bridge: Arc<AiControlBridge>,
    audit: Arc<AiAuditLog>,
}

struct ManagerBackend {
    app: AppHandle,
}

impl ServerBackend for ManagerBackend {
    fn snapshot_settings(&self) -> AiControlSettings {
        self.app
            .state::<Arc<AiControlManager>>()
            .inner
            .lock()
            .map(|guard| guard.settings.clone())
            .unwrap_or_default()
    }

    fn current_token(&self) -> String {
        self.app
            .state::<Arc<AiControlManager>>()
            .inner
            .lock()
            .map(|guard| guard.token.clone())
            .unwrap_or_default()
    }

    fn execute_rpc(&self, request: RpcRequest) -> Result<Value, RpcError> {
        let manager = self.app.state::<Arc<AiControlManager>>();
        let settings = manager
            .inner
            .lock()
            .map(|guard| guard.settings.clone())
            .unwrap_or_default();
        dispatch(&self.app, &settings, &manager.bridge, &manager.audit, &request)
    }
}

impl AiControlManager {
    fn apply_server_state(&self) {
        let mut inner = match self.inner.lock() {
            Ok(guard) => guard,
            Err(_) => return,
        };
        let desired_running = inner.settings.should_run_server();
        let desired_port = inner.settings.http_port;

        let needs_restart = match &inner.server {
            Some(handle) if !desired_running || handle.port != desired_port => true,
            None if desired_running => true,
            _ => false,
        };

        if needs_restart {
            if let Some(handle) = inner.server.take() {
                handle.stop();
            }
        }

        if desired_running && inner.server.is_none() {
            let backend = Arc::new(ManagerBackend {
                app: self.app.clone(),
            });
            match start_server(desired_port, backend) {
                Ok(handle) => {
                    tracing::info!(
                        operation = "ai_control.server.start",
                        port = handle.port,
                        "started local AI control server"
                    );
                    inner.last_error = None;
                    inner.server = Some(handle);
                }
                Err(error) => {
                    tracing::warn!(
                        operation = "ai_control.server.start",
                        error = %error,
                        "failed to start local AI control server"
                    );
                    inner.last_error = Some(error);
                }
            }
        } else if !desired_running {
            inner.last_error = None;
        }

        self.write_or_remove_runtime_file(&inner);
    }

    fn write_or_remove_runtime_file(&self, inner: &StateInner) {
        let path = runtime_file_path(&self.data_dir);
        if let Some(handle) = &inner.server {
            let descriptor = RuntimeDescriptor {
                protocol_version: PROTOCOL_VERSION.to_string(),
                pid: std::process::id(),
                port: handle.port,
                rpc_url: format!("http://127.0.0.1:{}/rpc", handle.port),
                mcp_url: format!("http://127.0.0.1:{}/mcp", handle.port),
                http_mcp_enabled: inner.settings.http_mcp_enabled,
                cli_and_stdio_enabled: inner.settings.cli_and_stdio_enabled,
                require_auth_token: inner.settings.require_auth_token,
                app_exe_path: std::env::current_exe()
                    .ok()
                    .map(|p| p.to_string_lossy().into_owned()),
                updated_at_ms: now_ms(),
            };
            if let Ok(bytes) = serde_json::to_vec_pretty(&descriptor) {
                if let Err(error) = atomic_write(&path, &bytes, false) {
                    tracing::warn!(
                        operation = "ai_control.runtime.write",
                        error = %error,
                        "failed to write AI control runtime descriptor"
                    );
                }
            }
        } else {
            let _ = fs::remove_file(&path);
        }
    }

    fn settings_payload(&self) -> Result<AiControlSettingsPayload, String> {
        let inner = self
            .inner
            .lock()
            .map_err(|_| "AI 控制设置锁不可用".to_string())?;
        Ok(AiControlSettingsPayload {
            settings: inner.settings.clone(),
            token_preview: mask_token(&inner.token),
            token: inner.token.clone(),
        })
    }

    fn status(&self) -> Result<AiControlStatus, String> {
        let inner = self
            .inner
            .lock()
            .map_err(|_| "AI 控制状态锁不可用".to_string())?;
        let listening_port = inner.server.as_ref().map(|handle| handle.port);
        Ok(AiControlStatus {
            enabled: inner.settings.enabled,
            server_running: inner.server.is_some(),
            listening_port,
            rpc_url: listening_port.map(|port| format!("http://127.0.0.1:{port}/rpc")),
            mcp_url: listening_port.map(|port| format!("http://127.0.0.1:{port}/mcp")),
            http_mcp_enabled: inner.settings.http_mcp_enabled,
            cli_and_stdio_enabled: inner.settings.cli_and_stdio_enabled,
            enabled_permission_count: inner.settings.permissions.enabled_count(),
            total_permission_count: PermissionKey::ALL.len(),
            runtime_file: runtime_file_path(&self.data_dir).to_string_lossy().into_owned(),
            token_file: token_path(&self.config_dir).to_string_lossy().into_owned(),
            cli_path: discover_cli_path(),
            last_error: inner.last_error.clone(),
        })
    }
}

pub fn initialize(app: &AppHandle, config_dir: &std::path::Path, data_dir: &std::path::Path) {
    let settings = load_settings(config_dir);
    let token = load_or_create_token(config_dir).unwrap_or_else(|error| {
        tracing::warn!(operation = "ai_control.token.init", error = %error);
        crate::ai_control::settings::generate_token()
    });
    let manager = Arc::new(AiControlManager {
        app: app.clone(),
        config_dir: config_dir.to_path_buf(),
        data_dir: data_dir.to_path_buf(),
        inner: Mutex::new(StateInner {
            settings,
            token,
            server: None,
            last_error: None,
        }),
        bridge: Arc::new(AiControlBridge::default()),
        audit: Arc::new(AiAuditLog::default()),
    });
    app.manage(Arc::clone(&manager));
    manager.apply_server_state();
}

pub fn shutdown(app: &AppHandle) {
    if let Some(manager) = app.try_state::<Arc<AiControlManager>>() {
        if let Ok(mut inner) = manager.inner.lock() {
            if let Some(handle) = inner.server.take() {
                handle.stop();
            }
            let _ = fs::remove_file(runtime_file_path(&manager.data_dir));
        }
    }
}

#[tauri::command]
pub fn ai_control_get_settings(
    manager: State<'_, Arc<AiControlManager>>,
) -> Result<AiControlSettingsPayload, String> {
    manager.settings_payload()
}

#[tauri::command]
pub fn ai_control_update_settings(
    manager: State<'_, Arc<AiControlManager>>,
    settings: AiControlSettings,
) -> Result<AiControlSettingsPayload, String> {
    settings.validate()?;
    save_settings(&manager.config_dir, &settings)?;
    {
        let mut inner = manager
            .inner
            .lock()
            .map_err(|_| "AI 控制设置锁不可用".to_string())?;
        inner.settings = settings;
    }
    manager.apply_server_state();
    manager.settings_payload()
}

#[tauri::command]
pub fn ai_control_get_status(
    manager: State<'_, Arc<AiControlManager>>,
) -> Result<AiControlStatus, String> {
    manager.status()
}

#[tauri::command]
pub fn ai_control_regenerate_token(
    manager: State<'_, Arc<AiControlManager>>,
) -> Result<AiControlSettingsPayload, String> {
    let token = regenerate_token(&manager.config_dir)?;
    {
        let mut inner = manager
            .inner
            .lock()
            .map_err(|_| "AI 控制设置锁不可用".to_string())?;
        inner.token = token;
    }
    manager.settings_payload()
}

#[tauri::command]
pub fn ai_control_reset_settings(
    manager: State<'_, Arc<AiControlManager>>,
) -> Result<AiControlSettingsPayload, String> {
    let defaults = AiControlSettings::default();
    save_settings(&manager.config_dir, &defaults)?;
    {
        let mut inner = manager
            .inner
            .lock()
            .map_err(|_| "AI 控制设置锁不可用".to_string())?;
        inner.settings = defaults;
    }
    manager.apply_server_state();
    manager.settings_payload()
}

#[tauri::command]
pub fn ai_control_get_audit_log(
    manager: State<'_, Arc<AiControlManager>>,
) -> Vec<AiAuditEntry> {
    manager.audit.list()
}

#[tauri::command]
pub fn ai_control_clear_audit_log(manager: State<'_, Arc<AiControlManager>>) {
    manager.audit.clear();
}

#[tauri::command]
pub fn ai_control_bridge_reply(
    manager: State<'_, Arc<AiControlManager>>,
    reply: AiBridgeReply,
) {
    manager.bridge.complete(reply);
}
