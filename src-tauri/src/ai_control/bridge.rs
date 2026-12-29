use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicU64, Ordering},
        mpsc, Mutex,
    },
    time::Duration,
};

use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager};

use crate::ai_control::protocol::{AiBridgeReply, AiBridgeRequest, RpcError, AI_CONTROL_REQUEST_EVENT};

pub struct AiControlBridge {
    next_id: AtomicU64,
    pending: Mutex<HashMap<String, mpsc::Sender<AiBridgeReply>>>,
}

impl Default for AiControlBridge {
    fn default() -> Self {
        Self {
            next_id: AtomicU64::new(1),
            pending: Mutex::new(HashMap::new()),
        }
    }
}

impl AiControlBridge {
    pub fn call_frontend(
        &self,
        app: &AppHandle,
        action: &str,
        params: Value,
        timeout: Duration,
    ) -> Result<Value, RpcError> {
        if app.get_webview_window("main").is_none() {
            return Err(RpcError::new("UNAVAILABLE", "主窗口当前不可用"));
        }
        let id = format!(
            "ai-{}-{}",
            std::process::id(),
            self.next_id.fetch_add(1, Ordering::Relaxed)
        );
        let (tx, rx) = mpsc::channel();
        {
            let mut pending = self
                .pending
                .lock()
                .map_err(|_| RpcError::internal("AI 桥接锁不可用"))?;
            pending.insert(id.clone(), tx);
        }

        let payload = AiBridgeRequest {
            request_id: id.clone(),
            action: action.to_string(),
            params,
        };
        if let Err(error) = app.emit_to("main", AI_CONTROL_REQUEST_EVENT, payload) {
            if let Ok(mut pending) = self.pending.lock() {
                pending.remove(&id);
            }
            return Err(RpcError::internal(format!("向主窗口派发 AI 请求失败：{error}")));
        }

        match rx.recv_timeout(timeout) {
            Ok(reply) => {
                if reply.ok {
                    Ok(reply.data.unwrap_or(Value::Null))
                } else {
                    Err(reply
                        .error
                        .unwrap_or_else(|| RpcError::internal("前端执行 AI 操作失败")))
                }
            }
            Err(_) => {
                if let Ok(mut pending) = self.pending.lock() {
                    pending.remove(&id);
                }
                Err(RpcError::new(
                    "BRIDGE_TIMEOUT",
                    format!("等待主窗口响应超时（{action}）"),
                ))
            }
        }
    }

    pub fn notify_frontend(app: &AppHandle, action: &str, params: Value) {
        let payload = AiBridgeRequest {
            request_id: String::new(),
            action: action.to_string(),
            params,
        };
        let _ = app.emit_to("main", AI_CONTROL_REQUEST_EVENT, payload);
    }

    pub fn complete(&self, reply: AiBridgeReply) {
        if reply.request_id.is_empty() {
            return;
        }
        let sender = self
            .pending
            .lock()
            .ok()
            .and_then(|mut pending| pending.remove(&reply.request_id));
        if let Some(tx) = sender {
            let _ = tx.send(reply);
        }
    }
}
