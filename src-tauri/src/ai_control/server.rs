use std::{
    collections::HashMap,
    io::{Read, Write},
    net::{TcpListener, TcpStream},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    thread::{self, JoinHandle},
    time::Duration,
};

use serde_json::{json, Value};

use crate::ai_control::{
    mcp,
    protocol::{RpcError, RpcRequest, RpcResponse},
    settings::{constant_time_eq, AiControlSettings},
};

pub const MAX_BODY_BYTES: usize = 2 * 1024 * 1024;
const MAX_HEADER_BYTES: usize = 32 * 1024;
const IO_TIMEOUT: Duration = Duration::from_secs(15);

pub struct HttpRequest {
    pub method: String,
    pub path: String,
    pub headers: HashMap<String, String>,
    pub body: Vec<u8>,
}

pub struct HttpResponse {
    pub status: u16,
    pub reason: &'static str,
    pub content_type: &'static str,
    pub extra_headers: Vec<(String, String)>,
    pub body: Vec<u8>,
}

impl HttpResponse {
    pub fn json(status: u16, reason: &'static str, value: &Value) -> Self {
        Self {
            status,
            reason,
            content_type: "application/json; charset=utf-8",
            extra_headers: Vec::new(),
            body: serde_json::to_vec(value).unwrap_or_else(|_| b"{}".to_vec()),
        }
    }

    pub fn empty(status: u16, reason: &'static str) -> Self {
        Self {
            status,
            reason,
            content_type: "text/plain; charset=utf-8",
            extra_headers: Vec::new(),
            body: Vec::new(),
        }
    }

    pub fn with_header(mut self, name: impl Into<String>, value: impl Into<String>) -> Self {
        self.extra_headers.push((name.into(), value.into()));
        self
    }
}

pub struct ControlServerHandle {
    pub port: u16,
    stop: Arc<AtomicBool>,
    join: Option<JoinHandle<()>>,
}

impl ControlServerHandle {
    pub fn stop(mut self) {
        self.stop.store(true, Ordering::Release);
        let _ = TcpStream::connect(("127.0.0.1", self.port));
        if let Some(join) = self.join.take() {
            let _ = join.join();
        }
    }
}

pub trait ServerBackend: Send + Sync + 'static {
    fn snapshot_settings(&self) -> AiControlSettings;
    fn current_token(&self) -> String;
    fn execute_rpc(&self, request: RpcRequest) -> Result<Value, RpcError>;
}

pub fn start_server(port: u16, backend: Arc<dyn ServerBackend>) -> Result<ControlServerHandle, String> {
    let listener = TcpListener::bind(("127.0.0.1", port))
        .map_err(|error| format!("无法监听本机端口 127.0.0.1:{port}：{error}"))?;
    let actual_port = listener
        .local_addr()
        .map_err(|error| format!("读取监听地址失败：{error}"))?
        .port();
    let stop = Arc::new(AtomicBool::new(false));
    let stop_flag = Arc::clone(&stop);

    let join = thread::Builder::new()
        .name("spmusic-ai-server".to_string())
        .spawn(move || {
            for incoming in listener.incoming() {
                if stop_flag.load(Ordering::Acquire) {
                    break;
                }
                let Ok(stream) = incoming else {
                    continue;
                };
                let backend = Arc::clone(&backend);
                let _ = thread::Builder::new()
                    .name("spmusic-ai-conn".to_string())
                    .spawn(move || handle_connection(stream, backend));
            }
        })
        .map_err(|error| format!("启动 AI 本地控制线程失败：{error}"))?;

    Ok(ControlServerHandle {
        port: actual_port,
        stop,
        join: Some(join),
    })
}

fn handle_connection(mut stream: TcpStream, backend: Arc<dyn ServerBackend>) {
    let _ = stream.set_read_timeout(Some(IO_TIMEOUT));
    let _ = stream.set_write_timeout(Some(IO_TIMEOUT));
    let response = match read_http_request(&mut stream) {
        Ok(request) => route_request(request, backend.as_ref()),
        Err(response) => response,
    };
    let _ = write_http_response(&mut stream, response);
}

fn route_request(request: HttpRequest, backend: &dyn ServerBackend) -> HttpResponse {
    let path = request.path.split('?').next().unwrap_or(&request.path);
    let settings = backend.snapshot_settings();
    let token = backend.current_token();

    if request.method == "GET" && path == "/health" {
        return HttpResponse::json(
            200,
            "OK",
            &json!({
                "ok": true,
                "service": "spmusic-ai-control",
                "enabled": settings.enabled,
                "cliAndStdioEnabled": settings.cli_and_stdio_enabled,
                "httpMcpEnabled": settings.http_mcp_enabled,
                "version": env!("CARGO_PKG_VERSION"),
            }),
        );
    }

    if path == "/rpc" {
        if request.method != "POST" {
            return HttpResponse::json(
                405,
                "Method Not Allowed",
                &json!(RpcResponse::failure(RpcError::new("METHOD_NOT_ALLOWED", "仅支持 POST /rpc"))),
            );
        }
        if !settings.enabled || !settings.cli_and_stdio_enabled {
            return HttpResponse::json(
                403,
                "Forbidden",
                &json!(RpcResponse::failure(RpcError::new(
                    "CHANNEL_DISABLED",
                    "CLI 与 MCP (Stdio) 通道未开启，请在设置 → 行为 → 接入 AI 操作中启用"
                ))),
            );
        }
        if settings.require_auth_token && !verify_bearer(&request.headers, &token) {
            return HttpResponse::json(
                401,
                "Unauthorized",
                &json!(RpcResponse::failure(RpcError::new(
                    "UNAUTHORIZED",
                    "无效或缺失的 Bearer 令牌"
                ))),
            );
        }
        let Ok(rpc_req) = serde_json::from_slice::<RpcRequest>(&request.body) else {
            return HttpResponse::json(
                400,
                "Bad Request",
                &json!(RpcResponse::failure(RpcError::invalid_params("无效的 RPC JSON 请求体"))),
            );
        };
        return match backend.execute_rpc(rpc_req) {
            Ok(data) => HttpResponse::json(200, "OK", &json!(RpcResponse::success(data))),
            Err(error) => {
                let status = if error.code == "AI_CONTROL_DISABLED" || error.code == "PERMISSION_DISABLED" {
                    403
                } else {
                    200
                };
                let reason = if status == 403 { "Forbidden" } else { "OK" };
                HttpResponse::json(status, reason, &json!(RpcResponse::failure(error)))
            }
        };
    }

    if path == "/mcp" {
        if let Some(origin) = request.headers.get("origin") {
            if !is_allowed_origin(origin) {
                return HttpResponse::json(
                    403,
                    "Forbidden",
                    &json!({
                        "jsonrpc": "2.0",
                        "error": { "code": -32003, "message": "拒绝非本机 Origin 请求" }
                    }),
                );
            }
        }
        if !settings.enabled || !settings.http_mcp_enabled {
            return HttpResponse::json(
                403,
                "Forbidden",
                &json!({
                    "jsonrpc": "2.0",
                    "error": { "code": -32003, "message": "本地 Streamable HTTP MCP 服务未开启" }
                }),
            );
        }
        if settings.require_auth_token && !verify_bearer(&request.headers, &token) {
            return HttpResponse::json(
                401,
                "Unauthorized",
                &json!({
                    "jsonrpc": "2.0",
                    "error": { "code": -32001, "message": "无效或缺失的 Bearer 令牌" }
                }),
            );
        }
        if request.method == "DELETE" {
            return HttpResponse::empty(204, "No Content");
        }
        if request.method == "GET" {
            return HttpResponse::json(
                405,
                "Method Not Allowed",
                &json!({
                    "jsonrpc": "2.0",
                    "error": { "code": -32600, "message": "请使用 POST /mcp 发送 JSON-RPC 请求" }
                }),
            );
        }
        if request.method != "POST" {
            return HttpResponse::empty(405, "Method Not Allowed");
        }
        let Ok(payload) = serde_json::from_slice::<Value>(&request.body) else {
            return HttpResponse::json(
                400,
                "Bad Request",
                &json!({
                    "jsonrpc": "2.0",
                    "id": null,
                    "error": { "code": -32700, "message": "无效的 JSON 请求" }
                }),
            );
        };
        let session_id = request
            .headers
            .get("mcp-session-id")
            .cloned()
            .unwrap_or_else(|| format!("spmusic-http-{}", std::process::id()));
        let response = mcp::handle_json_rpc(&payload, Some(&settings), |action, params| {
            backend.execute_rpc(RpcRequest {
                action: action.to_string(),
                params,
                source: "mcp-http".to_string(),
            })
        });
        return match response {
            Some(body) => HttpResponse::json(200, "OK", &body).with_header("Mcp-Session-Id", session_id),
            None => HttpResponse::empty(202, "Accepted").with_header("Mcp-Session-Id", session_id),
        };
    }

    HttpResponse::json(
        404,
        "Not Found",
        &json!({ "ok": false, "error": { "code": "NOT_FOUND", "message": "未知路径" } }),
    )
}

pub fn is_allowed_origin(origin: &str) -> bool {
    let trimmed = origin.trim();
    if trimmed.is_empty() || trimmed == "null" {
        return false;
    }
    let rest = trimmed
        .strip_prefix("http://")
        .or_else(|| trimmed.strip_prefix("https://"));
    let Some(authority) = rest else {
        return false;
    };
    let host = if let Some(after_bracket) = authority.strip_prefix('[') {
        after_bracket
            .split(']')
            .next()
            .unwrap_or_default()
            .to_ascii_lowercase()
    } else {
        authority
            .split(':')
            .next()
            .unwrap_or_default()
            .split('/')
            .next()
            .unwrap_or_default()
            .to_ascii_lowercase()
    };
    matches!(host.as_str(), "localhost" | "127.0.0.1" | "::1")
}

fn verify_bearer(headers: &HashMap<String, String>, expected: &str) -> bool {
    if expected.is_empty() {
        return false;
    }
    let Some(value) = headers.get("authorization") else {
        return false;
    };
    let Some(token) = value
        .strip_prefix("Bearer ")
        .or_else(|| value.strip_prefix("bearer "))
    else {
        return false;
    };
    constant_time_eq(token.trim(), expected)
}

fn read_http_request(stream: &mut TcpStream) -> Result<HttpRequest, HttpResponse> {
    let mut buffer = Vec::with_capacity(4096);
    let mut chunk = [0u8; 4096];
    let header_end = loop {
        if let Some(pos) = find_header_end(&buffer) {
            break pos;
        }
        if buffer.len() >= MAX_HEADER_BYTES {
            return Err(HttpResponse::empty(431, "Request Header Fields Too Large"));
        }
        let read = stream
            .read(&mut chunk)
            .map_err(|_| HttpResponse::empty(400, "Bad Request"))?;
        if read == 0 {
            return Err(HttpResponse::empty(400, "Bad Request"));
        }
        buffer.extend_from_slice(&chunk[..read]);
    };

    let header_text = String::from_utf8_lossy(&buffer[..header_end]);
    let mut lines = header_text.split("\r\n");
    let request_line = lines.next().unwrap_or_default();
    let mut parts = request_line.split_whitespace();
    let method = parts
        .next()
        .ok_or_else(|| HttpResponse::empty(400, "Bad Request"))?
        .to_ascii_uppercase();
    let path = parts
        .next()
        .ok_or_else(|| HttpResponse::empty(400, "Bad Request"))?
        .to_string();

    let mut headers = HashMap::new();
    for line in lines {
        if let Some((name, value)) = line.split_once(':') {
            headers.insert(name.trim().to_ascii_lowercase(), value.trim().to_string());
        }
    }

    let content_length: usize = headers
        .get("content-length")
        .and_then(|value| value.parse::<usize>().ok())
        .unwrap_or(0);
    if content_length > MAX_BODY_BYTES {
        return Err(HttpResponse::empty(413, "Payload Too Large"));
    }

    let body_start = header_end + 4;
    let mut body = buffer[body_start..].to_vec();
    while body.len() < content_length {
        let remaining = content_length - body.len();
        let to_read = remaining.min(chunk.len());
        let read = stream
            .read(&mut chunk[..to_read])
            .map_err(|_| HttpResponse::empty(400, "Bad Request"))?;
        if read == 0 {
            break;
        }
        body.extend_from_slice(&chunk[..read]);
    }
    body.truncate(content_length);

    Ok(HttpRequest {
        method,
        path,
        headers,
        body,
    })
}

fn find_header_end(buf: &[u8]) -> Option<usize> {
    buf.windows(4).position(|window| window == b"\r\n\r\n")
}

fn write_http_response(stream: &mut TcpStream, response: HttpResponse) -> std::io::Result<()> {
    let mut head = format!(
        "HTTP/1.1 {} {}\r\nContent-Type: {}\r\nContent-Length: {}\r\nConnection: close\r\nCache-Control: no-store\r\n",
        response.status,
        response.reason,
        response.content_type,
        response.body.len()
    );
    for (name, value) in response.extra_headers {
        head.push_str(&format!("{name}: {value}\r\n"));
    }
    head.push_str("\r\n");
    stream.write_all(head.as_bytes())?;
    if !response.body.is_empty() {
        stream.write_all(&response.body)?;
    }
    stream.flush()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    struct MockBackend {
        settings: Mutex<AiControlSettings>,
        token: String,
    }

    impl ServerBackend for MockBackend {
        fn snapshot_settings(&self) -> AiControlSettings {
            self.settings.lock().unwrap().clone()
        }

        fn current_token(&self) -> String {
            self.token.clone()
        }

        fn execute_rpc(&self, request: RpcRequest) -> Result<Value, RpcError> {
            let settings = self.snapshot_settings();
            settings.check_action(&request.action)?;
            Ok(json!({ "action": request.action, "echo": request.params }))
        }
    }

    fn send_raw(port: u16, method: &str, path: &str, headers: &[(&str, &str)], body: &str) -> (u16, String) {
        let mut stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
        let mut req = format!("{method} {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Length: {}\r\nConnection: close\r\n", body.len());
        for (k, v) in headers {
            req.push_str(&format!("{k}: {v}\r\n"));
        }
        req.push_str("\r\n");
        req.push_str(body);
        stream.write_all(req.as_bytes()).unwrap();
        let mut resp = String::new();
        stream.read_to_string(&mut resp).unwrap();
        let status = resp
            .lines()
            .next()
            .and_then(|line| line.split_whitespace().nth(1))
            .and_then(|code| code.parse::<u16>().ok())
            .unwrap_or(0);
        let body = resp.split("\r\n\r\n").nth(1).unwrap_or("").to_string();
        (status, body)
    }

    #[test]
    fn enforces_auth_origin_and_permission_gates() {
        let mut settings = AiControlSettings::default();
        settings.enabled = true;
        settings.http_mcp_enabled = true;
        let backend = Arc::new(MockBackend {
            settings: Mutex::new(settings),
            token: "a".repeat(64),
        });
        let handle = start_server(0, backend).unwrap();
        let port = handle.port;
        let auth = format!("Bearer {}", "a".repeat(64));

        // 1. /health accessible without token
        let (code, body) = send_raw(port, "GET", "/health", &[], "");
        assert_eq!(code, 200);
        assert!(body.contains("spmusic-ai-control"));

        // 2. /rpc rejects missing token
        let (code, _) = send_raw(port, "POST", "/rpc", &[], r#"{"action":"status.get","params":{}}"#);
        assert_eq!(code, 401);

        // 3. /rpc accepts valid token
        let (code, body) = send_raw(
            port,
            "POST",
            "/rpc",
            &[("Authorization", &auth)],
            r#"{"action":"status.get","params":{}}"#,
        );
        assert_eq!(code, 200);
        assert!(body.contains(r#""ok":true"#));

        // 4. /rpc blocks default-off high risk action
        let (code, body) = send_raw(
            port,
            "POST",
            "/rpc",
            &[("Authorization", &auth)],
            r#"{"action":"library.tracks.delete","params":{"paths":[]}}"#,
        );
        assert_eq!(code, 403);
        assert!(body.contains("PERMISSION_DISABLED"));

        // 5. /mcp rejects cross-site Origin
        let (code, _) = send_raw(
            port,
            "POST",
            "/mcp",
            &[("Authorization", &auth), ("Origin", "https://evil.example")],
            r#"{"jsonrpc":"2.0","id":1,"method":"ping"}"#,
        );
        assert_eq!(code, 403);

        // 6. /mcp accepts localhost Origin & valid token
        let (code, body) = send_raw(
            port,
            "POST",
            "/mcp",
            &[("Authorization", &auth), ("Origin", "http://127.0.0.1:3000")],
            r#"{"jsonrpc":"2.0","id":1,"method":"tools/list"}"#,
        );
        assert_eq!(code, 200);
        assert!(body.contains("spmusic_get_status"));
        assert!(!body.contains("spmusic_delete_files"));

        handle.stop();
    }

    #[test]
    fn origin_validation_allows_only_loopback() {
        assert!(is_allowed_origin("http://localhost:5173"));
        assert!(is_allowed_origin("http://127.0.0.1:19268"));
        assert!(is_allowed_origin("https://[::1]:8080"));
        assert!(!is_allowed_origin("https://example.com"));
        assert!(!is_allowed_origin("http://localhost.evil.com"));
        assert!(!is_allowed_origin("null"));
    }
}
