use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::ai_control::settings::AiControlSettings;
use crate::app_paths::AppPaths;

pub const AI_CONTROL_REQUEST_EVENT: &str = "spmusic://ai-control-request";
pub const RUNTIME_FILE_NAME: &str = "ai-control-runtime.json";
pub const PROTOCOL_VERSION: &str = "1";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RpcError {
    pub code: String,
    pub message: String,
}

impl RpcError {
    pub fn new(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self {
            code: code.into(),
            message: message.into(),
        }
    }

    pub fn invalid_params(message: impl Into<String>) -> Self {
        Self::new("INVALID_PARAMS", message)
    }

    pub fn internal(message: impl Into<String>) -> Self {
        Self::new("INTERNAL_ERROR", message)
    }

    pub fn exit_code(&self) -> i32 {
        match self.code.as_str() {
            "INVALID_PARAMS" | "UNKNOWN_ACTION" => 2,
            "AI_CONTROL_DISABLED" | "PERMISSION_DISABLED" | "CHANNEL_DISABLED" | "UNAUTHORIZED" => {
                3
            }
            "APP_NOT_RUNNING" | "UNAVAILABLE" => 4,
            _ => 1,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RpcRequest {
    pub action: String,
    #[serde(default = "default_params")]
    pub params: Value,
    #[serde(default = "default_source")]
    pub source: String,
}

fn default_params() -> Value {
    Value::Object(Default::default())
}

fn default_source() -> String {
    "cli".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RpcResponse {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub data: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<RpcError>,
}

impl RpcResponse {
    pub fn success(data: Value) -> Self {
        Self {
            ok: true,
            data: Some(data),
            error: None,
        }
    }

    pub fn failure(error: RpcError) -> Self {
        Self {
            ok: false,
            data: None,
            error: Some(error),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiBridgeRequest {
    pub request_id: String,
    pub action: String,
    pub params: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiBridgeReply {
    pub request_id: String,
    pub ok: bool,
    #[serde(default)]
    pub data: Option<Value>,
    #[serde(default)]
    pub error: Option<RpcError>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeDescriptor {
    pub protocol_version: String,
    pub pid: u32,
    pub port: u16,
    pub rpc_url: String,
    pub mcp_url: String,
    pub http_mcp_enabled: bool,
    pub cli_and_stdio_enabled: bool,
    pub require_auth_token: bool,
    #[serde(default)]
    pub app_exe_path: Option<String>,
    pub updated_at_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiControlSettingsPayload {
    pub settings: AiControlSettings,
    pub token: String,
    pub token_preview: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiControlStatus {
    pub enabled: bool,
    pub server_running: bool,
    pub listening_port: Option<u16>,
    pub rpc_url: Option<String>,
    pub mcp_url: Option<String>,
    pub http_mcp_enabled: bool,
    pub cli_and_stdio_enabled: bool,
    pub enabled_permission_count: usize,
    pub total_permission_count: usize,
    pub runtime_file: String,
    pub token_file: String,
    pub cli_path: Option<String>,
    pub last_error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiAuditEntry {
    pub id: u64,
    pub timestamp_ms: u64,
    pub source: String,
    pub action: String,
    pub permission: Option<String>,
    pub ok: bool,
    pub summary: String,
}

pub fn runtime_file_path(data_dir: &Path) -> PathBuf {
    data_dir.join(RUNTIME_FILE_NAME)
}

pub fn resolve_runtime_paths() -> Option<AppPaths> {
    AppPaths::resolve().ok()
}

pub fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}

pub fn discover_cli_path() -> Option<String> {
    let exe = std::env::current_exe().ok()?;
    let dir = exe.parent()?;
    #[cfg(windows)]
    let candidates = ["spm.exe"];
    #[cfg(not(windows))]
    let candidates = ["spm"];
    for name in candidates {
        let candidate = dir.join(name);
        if candidate.is_file() {
            return Some(candidate.to_string_lossy().into_owned());
        }
    }
    None
}
