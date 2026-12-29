use std::{
    fs,
    io::{Read, Write},
    net::TcpStream,
    path::PathBuf,
    sync::{Arc, Mutex},
    time::{SystemTime, UNIX_EPOCH},
};

use app_lib::ai_control::{
    client::{call_rpc, ClientOptions},
    protocol::RpcError,
    server::{is_allowed_origin, start_server, ServerBackend},
    settings::{
        constant_time_eq, load_or_create_token, load_settings, regenerate_token, save_settings,
        AiControlSettings, PermissionKey, DEFAULT_HTTP_PORT,
    },
};
use serde_json::{json, Value};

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

    fn execute_rpc(&self, request: app_lib::ai_control::protocol::RpcRequest) -> Result<Value, RpcError> {
        let settings = self.snapshot_settings();
        settings.check_action(&request.action)?;
        Ok(json!({
            "action": request.action,
            "source": request.source,
            "params": request.params,
        }))
    }
}

fn temp_dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "spmusic-ai-int-{name}-{}-{}",
        std::process::id(),
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    fs::create_dir_all(&dir).unwrap();
    dir
}

fn send_raw(port: u16, method: &str, path: &str, headers: &[(&str, &str)], body: &str) -> (u16, String) {
    let mut stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
    let mut req = format!(
        "{method} {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Length: {}\r\nConnection: close\r\n",
        body.len()
    );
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
fn settings_defaults_persistence_and_tokens() {
    let defaults = AiControlSettings::default();
    assert!(!defaults.enabled);
    assert!(defaults.cli_and_stdio_enabled);
    assert!(!defaults.http_mcp_enabled);
    assert_eq!(defaults.http_port, DEFAULT_HTTP_PORT);
    assert!(!defaults.permissions.manage_folders);
    assert!(!defaults.permissions.write_tags);
    assert!(!defaults.permissions.embed_lyrics);
    assert!(!defaults.permissions.delete_files);

    let dir = temp_dir("persist");
    let mut updated = defaults.clone();
    updated.enabled = true;
    updated.http_mcp_enabled = true;
    updated.http_port = 19512;
    updated.permissions.write_tags = true;
    save_settings(&dir, &updated).unwrap();
    assert_eq!(load_settings(&dir), updated);

    let t1 = load_or_create_token(&dir).unwrap();
    assert_eq!(t1.len(), 64);
    assert_eq!(load_or_create_token(&dir).unwrap(), t1);
    let t2 = regenerate_token(&dir).unwrap();
    assert_ne!(t1, t2);
    assert!(constant_time_eq(&t2, &t2));
    assert!(!constant_time_eq(&t1, &t2));
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn permission_matrix_enforces_master_and_item_gates() {
    let mut settings = AiControlSettings::default();
    assert_eq!(
        settings.check_action("status.get").unwrap_err().code,
        "AI_CONTROL_DISABLED"
    );
    settings.enabled = true;
    assert_eq!(settings.check_action("capabilities.get").unwrap(), None);
    assert_eq!(
        settings.check_action("status.get").unwrap(),
        Some(PermissionKey::ReadStatus)
    );
    for high_risk in [
        "library.folders.add",
        "track.tags.save",
        "track.lyrics.embed",
        "library.tracks.delete",
    ] {
        assert_eq!(
            settings.check_action(high_risk).unwrap_err().code,
            "PERMISSION_DISABLED"
        );
    }
    settings.permissions.delete_files = true;
    assert_eq!(
        settings.check_action("library.tracks.delete").unwrap(),
        Some(PermissionKey::DeleteFiles)
    );
}

#[test]
fn loopback_server_rpc_mcp_and_client_end_to_end() {
    assert!(is_allowed_origin("http://localhost:5173"));
    assert!(is_allowed_origin("http://127.0.0.1:19268"));
    assert!(!is_allowed_origin("https://evil.example"));

    let mut settings = AiControlSettings::default();
    settings.enabled = true;
    settings.http_mcp_enabled = true;
    let token = "c".repeat(64);
    let auth = format!("Bearer {token}");
    let backend = Arc::new(MockBackend {
        settings: Mutex::new(settings),
        token: token.clone(),
    });
    let handle = start_server(0, backend).unwrap();
    let port = handle.port;

    let (code, health) = send_raw(port, "GET", "/health", &[], "");
    assert_eq!(code, 200);
    assert!(health.contains("spmusic-ai-control"));

    let (code, _) = send_raw(port, "POST", "/rpc", &[], r#"{"action":"status.get","params":{}}"#);
    assert_eq!(code, 401);

    let (code, body) = send_raw(
        port,
        "POST",
        "/mcp",
        &[("Authorization", &auth), ("Origin", "https://evil.example")],
        r#"{"jsonrpc":"2.0","id":1,"method":"ping"}"#,
    );
    assert_eq!(code, 403);
    assert!(!body.is_empty());

    let (code, init_body) = send_raw(
        port,
        "POST",
        "/mcp",
        &[("Authorization", &auth), ("Origin", "http://127.0.0.1:3000")],
        r#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26"}}"#,
    );
    assert_eq!(code, 200);
    assert!(init_body.contains("2025-03-26"));

    let (code, tools_body) = send_raw(
        port,
        "POST",
        "/mcp",
        &[("Authorization", &auth), ("Origin", "http://127.0.0.1:3000")],
        r#"{"jsonrpc":"2.0","id":2,"method":"tools/list"}"#,
    );
    assert_eq!(code, 200);
    assert!(tools_body.contains("spmusic_get_status"));
    assert!(!tools_body.contains("spmusic_delete_files"));

    let (code, call_body) = send_raw(
        port,
        "POST",
        "/mcp",
        &[("Authorization", &auth), ("Origin", "http://127.0.0.1:3000")],
        r#"{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"spmusic_playback_control","arguments":{"command":"pause"}}}"#,
    );
    assert_eq!(code, 200);
    assert!(call_body.contains("playback.pause"));

    let (code, res_body) = send_raw(
        port,
        "POST",
        "/mcp",
        &[("Authorization", &auth), ("Origin", "http://127.0.0.1:3000")],
        r#"{"jsonrpc":"2.0","id":4,"method":"resources/list"}"#,
    );
    assert_eq!(code, 200);
    assert!(res_body.contains("spmusic://now-playing"));

    let options = ClientOptions {
        url_override: Some(format!("http://127.0.0.1:{port}/rpc")),
        token_override: Some(token),
        auto_launch: Some(false),
    };
    let rpc_data = call_rpc(&options, "status.get", json!({}), "cli").unwrap();
    assert_eq!(rpc_data["action"], "status.get");

    let denied = call_rpc(&options, "library.tracks.delete", json!({"paths": []}), "cli").unwrap_err();
    assert_eq!(denied.code, "PERMISSION_DISABLED");
    assert_eq!(denied.exit_code(), 3);

    handle.stop();
}
