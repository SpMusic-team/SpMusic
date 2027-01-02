use crate::online::{browser, client};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{collections::BTreeMap, io::Read, sync::Mutex};

#[derive(Clone, Copy, Deserialize)]
pub(crate) enum Service {
    #[serde(rename = "Last.fm")]
    Last,
    #[serde(rename = "Libre.fm")]
    Libre,
}

impl Service {
    fn api(self) -> &'static str {
        match self {
            Self::Last => "https://ws.audioscrobbler.com/2.0/",
            Self::Libre => "https://libre.fm/2.0/",
        }
    }
    fn auth(self) -> &'static str {
        match self {
            Self::Last => "https://www.last.fm/api/auth/",
            Self::Libre => "https://libre.fm/api/auth/",
        }
    }
    fn index(self) -> usize {
        self as usize
    }
}

#[derive(Clone, Serialize, Deserialize)]
struct Credentials {
    key: String,
    secret: String,
    session: String,
    name: String,
}

#[cfg(windows)]
mod vault {
    use super::*;
    use windows::{
        core::{PCWSTR, PWSTR},
        Win32::{Foundation::ERROR_NOT_FOUND, Security::Credentials::*},
    };
    fn target(service: Option<Service>) -> Vec<u16> {
        format!(
            "SpMusic/scrobble/{}\0",
            service.map(Service::api).unwrap_or("listenbrainz")
        )
        .encode_utf16()
        .collect()
    }
    pub(super) fn read(service: impl Into<Option<Service>>) -> Result<Option<Credentials>, String> {
        let target = target(service.into());
        let mut ptr = std::ptr::null_mut();
        // CredRead allocates one native buffer. Deserialize owned strings before freeing it.
        unsafe {
            if let Err(error) = CredReadW(PCWSTR(target.as_ptr()), CRED_TYPE_GENERIC, 0, &mut ptr) {
                return if error.code() == ERROR_NOT_FOUND.to_hresult() {
                    Ok(None)
                } else {
                    Err("无法读取系统凭据".into())
                };
            }
            let entry = &*ptr;
            let data = if entry.CredentialBlob.is_null() {
                &[][..]
            } else {
                std::slice::from_raw_parts(entry.CredentialBlob, entry.CredentialBlobSize as usize)
            };
            let result = serde_json::from_slice(data);
            CredFree(ptr.cast());
            result
                .map(Some)
                .map_err(|_| "账户信息无效，请断开后重新授权".into())
        }
    }
    pub(super) fn write(
        service: impl Into<Option<Service>>,
        value: Option<&Credentials>,
    ) -> Result<(), String> {
        let mut target = target(service.into());
        let Some(value) = value else {
            if let Err(error) =
                unsafe { CredDeleteW(PCWSTR(target.as_ptr()), CRED_TYPE_GENERIC, 0) }
            {
                if error.code() != ERROR_NOT_FOUND.to_hresult() {
                    return Err("无法清除系统凭据".into());
                }
            }
            return Ok(());
        };
        let mut data = serde_json::to_vec(value).map_err(|_| "无法保存账户")?;
        let mut name: Vec<_> = value.name.encode_utf16().chain([0]).collect();
        let entry = CREDENTIALW {
            Type: CRED_TYPE_GENERIC,
            TargetName: PWSTR(target.as_mut_ptr()),
            UserName: PWSTR(name.as_mut_ptr()),
            Persist: CRED_PERSIST_LOCAL_MACHINE,
            CredentialBlob: data.as_mut_ptr(),
            CredentialBlobSize: data.len() as u32,
            ..Default::default()
        };
        // All pointers are backed by live local buffers until CredWriteW returns.
        unsafe { CredWriteW(&entry, 0) }.map_err(|_| "无法写入系统凭据管理器".into())
    }
}

#[cfg(not(windows))]
mod vault {
    use super::*;
    static ACCOUNTS: Mutex<[Option<Credentials>; 3]> = Mutex::new([None, None, None]);
    pub(super) fn read(service: impl Into<Option<Service>>) -> Result<Option<Credentials>, String> {
        Ok(ACCOUNTS.lock().unwrap()[service.into().map_or(2, Service::index)].clone())
    }
    pub(super) fn write(
        service: impl Into<Option<Service>>,
        value: Option<&Credentials>,
    ) -> Result<(), String> {
        ACCOUNTS.lock().unwrap()[service.into().map_or(2, Service::index)] = value.cloned();
        Ok(())
    }
}

pub(crate) fn listenbrainz_token(name: &str) -> Result<String, String> {
    vault::read(None)?
        .filter(|c| c.name == name)
        .map(|c| c.session)
        .ok_or_else(|| "请重新连接 ListenBrainz 账户".into())
}

pub(crate) fn store_listenbrainz(value: Option<(String, String)>) -> Result<(), String> {
    let credentials = value.map(|(name, session)| Credentials {
        name,
        session,
        key: String::new(),
        secret: String::new(),
    });
    vault::write(None, credentials.as_ref())
}

static PENDING: Mutex<[Option<Credentials>; 2]> = Mutex::new([None, None]);

#[derive(Serialize)]
pub(crate) struct Status {
    name: Option<String>,
    pending: bool,
}

fn signed<'a>(params: &mut BTreeMap<&'a str, String>, secret: &str) {
    // Last.fm signs sorted UTF-8 fields before form encoding. format is excluded.
    let mut hash = md5::Context::new();
    for (k, v) in params.iter() {
        hash.consume(k.as_bytes());
        hash.consume(v.as_bytes());
    }
    hash.consume(secret.as_bytes());
    params.insert("api_sig", format!("{:x}", hash.finalize()));
    params.insert("format", "json".into());
}

fn request(
    service: Service,
    creds: &Credentials,
    method: &str,
    mut fields: BTreeMap<&str, String>,
) -> Result<Value, String> {
    fields.insert("method", method.into());
    fields.insert("api_key", creds.key.clone());
    signed(&mut fields, &creds.secret);
    let client = client()?;
    let req = if method == "track.scrobble" {
        client.post(service.api()).form(&fields)
    } else {
        let mut url = reqwest::Url::parse(service.api()).unwrap();
        url.query_pairs_mut().extend_pairs(&fields);
        client.get(url)
    };
    let response = req.send().map_err(|_| "无法连接播放记录服务")?;
    let status = response.status();
    let data: Value = serde_json::from_reader(response.take(128 * 1024))
        .map_err(|_| format!("播放记录服务响应无效（HTTP {}）", status.as_u16()))?;
    if let Some(code) = data.get("error") {
        let code = code
            .as_u64()
            .or_else(|| code.as_str()?.parse().ok())
            .unwrap_or(0);
        return Err(match code {
            9 => "授权已失效，请断开并重新授权".into(),
            10 | 13 => "应用凭据有误，请检查 API Key 和 Shared Secret".into(),
            14 => "尚未授权，请在浏览器中确认后重试".into(),
            15 => "授权请求已过期，请取消后重新连接".into(),
            _ => format!("播放记录服务拒绝了请求（错误码 {code}）"),
        });
    }
    if !status.is_success() {
        return Err(format!("播放记录服务返回 HTTP {}", status.as_u16()));
    }
    Ok(data)
}

fn field(data: &Value, key: &str) -> Result<String, String> {
    data[key]
        .as_str()
        .filter(|s| !s.is_empty() && s.len() <= 512)
        .map(String::from)
        .ok_or_else(|| "授权响应不完整，请重新连接".into())
}

#[tauri::command]
pub(crate) async fn scrobble_account(
    service: Service,
    action: String,
    key: Option<String>,
    secret: Option<String>,
) -> Result<Status, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let index = service.index();
        let pending = || PENDING.lock().unwrap_or_else(|e| e.into_inner());
        match action.as_str() {
            "status" => (),
            "register" if matches!(service, Service::Last) => {
                browser(reqwest::Url::parse("https://www.last.fm/api/account/create").unwrap())?;
            }
            "disconnect" => {
                pending()[index] = None;
                vault::write(service, None)?;
            }
            "begin" => {
                let (key, secret) = match service {
                    Service::Last => (key.unwrap_or_default(), secret.unwrap_or_default()),
                    Service::Libre => ("SpMusic".to_string(), String::new()),
                };
                if matches!(service, Service::Last)
                    && [&key, &secret]
                        .iter()
                        .any(|s| s.len() != 32 || !s.bytes().all(|b| b.is_ascii_hexdigit()))
                {
                    return Err("请输入 Last.fm 应用的 32 位 API Key 和 Shared Secret".to_string());
                }
                let mut creds = Credentials {
                    key,
                    secret,
                    session: String::new(),
                    name: String::new(),
                };
                let data = request(service, &creds, "auth.getToken", BTreeMap::new())?;
                creds.session = field(&data, "token")?;
                let mut url = reqwest::Url::parse(service.auth()).unwrap();
                url.query_pairs_mut()
                    .append_pair("api_key", &creds.key)
                    .append_pair("token", &creds.session);
                browser(url)?;
                pending()[index] = Some(creds);
            }
            "finish" => {
                let mut creds = pending()[index].clone().ok_or("请先连接账户")?;
                let token = creds.session.clone();
                let data = request(
                    service,
                    &creds,
                    "auth.getSession",
                    BTreeMap::from([("token", token.clone())]),
                )?;
                creds.session = field(&data["session"], "key")?;
                creds.name = field(&data["session"], "name")?;
                let mut guard = pending();
                if guard[index].as_ref().is_none_or(|c| c.session != token) {
                    return Err("已取消授权".into());
                }
                vault::write(service, Some(&creds))?;
                guard[index] = None;
            }
            _ => return Err("无效的账户操作".into()),
        }
        Ok(Status {
            name: vault::read(service)?.map(|c| c.name),
            pending: pending()[index].is_some(),
        })
    })
    .await
    .map_err(|_| "账户操作未完成")?
}

#[derive(Deserialize)]
pub(crate) struct Listen {
    artist: String,
    title: String,
    album: String,
    duration: u64,
    timestamp: u64,
}

fn accepted(data: &Value) -> bool {
    let count = &data["scrobbles"]["@attr"]["accepted"];
    count.as_str() == Some("1") || count.as_u64() == Some(1)
}

#[tauri::command]
pub(crate) async fn scrobble_submit(service: Service, listen: Listen) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let creds = vault::read(service)?.ok_or("请先授权播放记录同步")?;
        if listen.artist.trim().is_empty() || listen.title.trim().is_empty() || listen.duration < 30
        {
            return Err("曲目不符合提交条件".into());
        }
        let mut params = BTreeMap::from([
            ("sk", creds.session.clone()),
            ("artist", listen.artist),
            ("track", listen.title),
            ("timestamp", listen.timestamp.to_string()),
            ("duration", listen.duration.to_string()),
        ]);
        if !listen.album.is_empty() {
            params.insert("album", listen.album);
        }
        let data = request(service, &creds, "track.scrobble", params)?;
        if !accepted(&data) {
            return Err("服务未接收此条播放记录".into());
        }
        Ok(())
    })
    .await
    .map_err(|_| "播放记录同步失败")?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn signature_precedes_encoding_and_format() {
        let mut params =
            BTreeMap::from([("track", "A & B".to_owned()), ("artist", "乐队".to_owned())]);
        signed(&mut params, "secret");
        assert_eq!(
            params["api_sig"],
            format!("{:x}", md5::compute("artist乐队trackA & Bsecret"))
        );
        assert_eq!(params["format"], "json");
    }
    #[test]
    fn ignored_records_are_not_success() {
        for n in [serde_json::json!("1"), serde_json::json!(1)] {
            assert!(accepted(
                &serde_json::json!({"scrobbles":{"@attr":{"accepted":n}}})
            ));
        }
        assert!(!accepted(
            &serde_json::json!({"scrobbles":{"@attr":{"accepted":"0","ignored":"1"}}})
        ));
        assert!(!accepted(&Value::Null));
    }
}
