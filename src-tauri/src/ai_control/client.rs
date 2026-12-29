use std::{
    fs,
    io::{Read, Write},
    net::TcpStream,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    thread,
    time::{Duration, Instant},
};

use serde_json::Value;

use crate::ai_control::{
    protocol::{resolve_runtime_paths, runtime_file_path, RpcError, RpcRequest, RpcResponse, RuntimeDescriptor},
    settings::{load_settings, token_path},
};

const CONNECT_TIMEOUT: Duration = Duration::from_secs(2);
const READ_TIMEOUT: Duration = Duration::from_secs(65);
const LAUNCH_WAIT_TIMEOUT: Duration = Duration::from_secs(10);

#[derive(Debug, Clone, Default)]
pub struct ClientOptions {
    pub url_override: Option<String>,
    pub token_override: Option<String>,
    pub auto_launch: Option<bool>,
}

pub struct ConnectionInfo {
    pub rpc_url: String,
    pub mcp_url: String,
    pub token: Option<String>,
    pub port: Option<u16>,
    pub runtime: Option<RuntimeDescriptor>,
}

pub fn load_runtime_descriptor() -> Option<RuntimeDescriptor> {
    let paths = resolve_runtime_paths()?;
    let raw = fs::read_to_string(runtime_file_path(&paths.data_dir)).ok()?;
    serde_json::from_str(&raw).ok()
}

pub fn load_saved_token() -> Option<String> {
    let paths = resolve_runtime_paths()?;
    let raw = fs::read_to_string(token_path(&paths.config_dir)).ok()?;
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed.to_string())
    }
}

pub fn should_auto_launch(options: &ClientOptions) -> bool {
    if let Some(explicit) = options.auto_launch {
        return explicit;
    }
    if let Some(paths) = resolve_runtime_paths() {
        return load_settings(&paths.config_dir).auto_launch_app;
    }
    false
}

pub fn resolve_connection(options: &ClientOptions) -> Result<ConnectionInfo, RpcError> {
    let env_url = std::env::var("SPMUSIC_RPC_URL").ok().filter(|s| !s.trim().is_empty());
    let env_token = std::env::var("SPMUSIC_TOKEN").ok().filter(|s| !s.trim().is_empty());
    let token = options
        .token_override
        .clone()
        .or(env_token)
        .or_else(load_saved_token);

    if let Some(rpc_url) = options.url_override.clone().or(env_url) {
        let mcp_url = rpc_url.replace("/rpc", "/mcp");
        return Ok(ConnectionInfo {
            rpc_url,
            mcp_url,
            token,
            port: parse_url_port(&options.url_override.clone().unwrap_or_default()),
            runtime: None,
        });
    }

    if let Some(runtime) = load_runtime_descriptor() {
        return Ok(ConnectionInfo {
            rpc_url: runtime.rpc_url.clone(),
            mcp_url: runtime.mcp_url.clone(),
            token: if runtime.require_auth_token { token } else { None },
            port: Some(runtime.port),
            runtime: Some(runtime),
        });
    }

    Err(RpcError::new(
        "APP_NOT_RUNNING",
        "未检测到正在运行的 SpMusic 桌面端，或「接入 AI 操作」未开启",
    ))
}

pub fn call_rpc(
    options: &ClientOptions,
    action: &str,
    params: Value,
    source: &str,
) -> Result<Value, RpcError> {
    let conn = match resolve_connection(options) {
        Ok(conn) => conn,
        Err(error) => {
            if should_auto_launch(options) {
                launch_desktop_app(None)?;
                resolve_connection(options)?
            } else {
                return Err(error);
            }
        }
    };

    let request = RpcRequest {
        action: action.to_string(),
        params,
        source: source.to_string(),
    };
    let body = serde_json::to_vec(&request)
        .map_err(|error| RpcError::internal(format!("序列化请求失败：{error}")))?;

    match post_json(&conn.rpc_url, conn.token.as_deref(), &body) {
        Ok((_status, response_bytes)) => parse_rpc_response(&response_bytes),
        Err(connect_error) => {
            if should_auto_launch(options) && options.url_override.is_none() {
                let exe_hint = conn.runtime.as_ref().and_then(|item| item.app_exe_path.as_deref());
                launch_desktop_app(exe_hint)?;
                let refreshed = resolve_connection(options)?;
                let (_status, response_bytes) = post_json(&refreshed.rpc_url, refreshed.token.as_deref(), &body)?;
                return parse_rpc_response(&response_bytes);
            }
            Err(connect_error)
        }
    }
}

fn parse_rpc_response(bytes: &[u8]) -> Result<Value, RpcError> {
    let parsed = serde_json::from_slice::<RpcResponse>(bytes)
        .map_err(|error| RpcError::internal(format!("无法解析 SpMusic 响应：{error}")))?;
    if parsed.ok {
        Ok(parsed.data.unwrap_or(Value::Null))
    } else {
        Err(parsed
            .error
            .unwrap_or_else(|| RpcError::internal("SpMusic 返回了未知错误")))
    }
}

pub fn discover_desktop_executable(hint: Option<&str>) -> Option<PathBuf> {
    if let Some(hint) = hint {
        let candidate = PathBuf::from(hint);
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    if let Ok(current) = std::env::current_exe() {
        if let Some(dir) = current.parent() {
            #[cfg(windows)]
            let names = ["app.exe", "SpMusic.exe", "spmusic.exe"];
            #[cfg(not(windows))]
            let names = ["app", "spmusic", "SpMusic"];
            for name in names {
                let candidate = dir.join(name);
                if candidate.is_file() {
                    return Some(candidate);
                }
            }
        }
    }
    None
}

fn launch_desktop_app(exe_hint: Option<&str>) -> Result<(), RpcError> {
    let exe = discover_desktop_executable(exe_hint).ok_or_else(|| {
        RpcError::new(
            "APP_NOT_RUNNING",
            "未找到 SpMusic 桌面程序可执行文件，请先手动启动 SpMusic",
        )
    })?;
    let mut cmd = Command::new(&exe);
    cmd.stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const DETACHED_PROCESS: u32 = 0x0000_0008;
        const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
        cmd.creation_flags(DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP);
    }
    cmd.spawn()
        .map_err(|error| RpcError::new("APP_NOT_RUNNING", format!("启动 SpMusic 失败：{error}")))?;

    let deadline = Instant::now() + LAUNCH_WAIT_TIMEOUT;
    while Instant::now() < deadline {
        if let Some(runtime) = load_runtime_descriptor() {
            if check_health(runtime.port) {
                return Ok(());
            }
        }
        thread::sleep(Duration::from_millis(200));
    }
    Err(RpcError::new(
        "AI_CONTROL_DISABLED",
        "SpMusic 已尝试启动，但本地控制服务尚未就绪；请确认「设置 → 行为 → 接入 AI 操作」已开启",
    ))
}

fn check_health(port: u16) -> bool {
    let addr = std::net::SocketAddr::from(([127, 0, 0, 1], port));
    let Ok(mut stream) = TcpStream::connect_timeout(&addr, Duration::from_millis(300)) else {
        return false;
    };
    let _ = stream.set_read_timeout(Some(Duration::from_millis(500)));
    let req = format!("GET /health HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n");
    if stream.write_all(req.as_bytes()).is_err() {
        return false;
    }
    let mut buf = [0u8; 256];
    let Ok(read) = stream.read(&mut buf) else {
        return false;
    };
    std::str::from_utf8(&buf[..read])
        .map(|text| text.contains("200 OK") && text.contains("spmusic-ai-control"))
        .unwrap_or(false)
}

fn post_json(url: &str, token: Option<&str>, body: &[u8]) -> Result<(u16, Vec<u8>), RpcError> {
    let (host, port, path) = parse_loopback_http_url(url)?;
    let addr: std::net::SocketAddr = format!("{host}:{port}")
        .parse()
        .map_err(|_| RpcError::invalid_params(format!("仅支持本机回环地址：{url}")))?;
    if !addr.ip().is_loopback() {
        return Err(RpcError::invalid_params("出于安全限制，spm 仅允许连接本机回环地址"));
    }

    let mut stream = TcpStream::connect_timeout(&addr, CONNECT_TIMEOUT).map_err(|_| {
        RpcError::new(
            "APP_NOT_RUNNING",
            "无法连接 SpMusic 本地控制服务，请确认播放器正在运行且已开启「接入 AI 操作」",
        )
    })?;
    let _ = stream.set_read_timeout(Some(READ_TIMEOUT));
    let _ = stream.set_write_timeout(Some(CONNECT_TIMEOUT));

    let mut head = format!(
        "POST {path} HTTP/1.1\r\nHost: {host}:{port}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n",
        body.len()
    );
    if let Some(token) = token.filter(|value| !value.is_empty()) {
        head.push_str(&format!("Authorization: Bearer {token}\r\n"));
    }
    head.push_str("\r\n");

    stream
        .write_all(head.as_bytes())
        .and_then(|_| stream.write_all(body))
        .and_then(|_| stream.flush())
        .map_err(|error| RpcError::internal(format!("发送请求到 SpMusic 失败：{error}")))?;

    let mut raw = Vec::new();
    stream
        .read_to_end(&mut raw)
        .map_err(|error| RpcError::internal(format!("读取 SpMusic 响应失败：{error}")))?;
    let Some(split) = raw.windows(4).position(|w| w == b"\r\n\r\n") else {
        return Err(RpcError::internal("SpMusic 返回了无效的 HTTP 响应"));
    };
    let head_str = String::from_utf8_lossy(&raw[..split]);
    let status = head_str
        .lines()
        .next()
        .and_then(|line| line.split_whitespace().nth(1))
        .and_then(|code| code.parse::<u16>().ok())
        .unwrap_or(0);
    Ok((status, raw[split + 4..].to_vec()))
}

fn parse_url_port(url: &str) -> Option<u16> {
    parse_loopback_http_url(url).ok().map(|(_, port, _)| port)
}

pub fn parse_loopback_http_url(url: &str) -> Result<(String, u16, String), RpcError> {
    let trimmed = url.trim();
    let rest = trimmed
        .strip_prefix("http://")
        .ok_or_else(|| RpcError::invalid_params(format!("仅支持 http:// 本机地址：{url}")))?;
    let (authority, path) = match rest.find('/') {
        Some(idx) => (&rest[..idx], rest[idx..].to_string()),
        None => (rest, "/rpc".to_string()),
    };
    let (host, port_str) = authority
        .rsplit_once(':')
        .ok_or_else(|| RpcError::invalid_params(format!("URL 缺少端口：{url}")))?;
    let port = port_str
        .parse::<u16>()
        .map_err(|_| RpcError::invalid_params(format!("URL 端口无效：{url}")))?;
    let normalized_host = match host {
        "localhost" => "127.0.0.1",
        other => other,
    };
    Ok((normalized_host.to_string(), port, path))
}

pub fn settings_snapshot_for_mcp() -> Option<crate::ai_control::settings::AiControlSettings> {
    let paths = resolve_runtime_paths()?;
    let settings = load_settings(&paths.config_dir);
    if Path::new(&paths.config_dir).exists() {
        Some(settings)
    } else {
        None
    }
}
