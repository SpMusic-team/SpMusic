#[cfg(windows)]
mod platform {
    use windows::{
        core::{PCWSTR, PWSTR},
        Win32::{Foundation::ERROR_NOT_FOUND, Security::Credentials::*},
    };
    fn target(id: &str) -> Vec<u16> {
        format!("SpMusic/webdav/{id}\0").encode_utf16().collect()
    }
    pub fn get(id: &str) -> Result<String, String> {
        let key = target(id);
        let mut ptr = std::ptr::null_mut();
        unsafe {
            CredReadW(PCWSTR(key.as_ptr()), CRED_TYPE_GENERIC, 0, &mut ptr)
                .map_err(|_| "请重新添加 WebDAV 凭据")?;
            let record = &*ptr;
            let bytes = if record.CredentialBlob.is_null() {
                &[][..]
            } else {
                std::slice::from_raw_parts(
                    record.CredentialBlob,
                    record.CredentialBlobSize as usize,
                )
            };
            let result = String::from_utf8(bytes.to_vec());
            CredFree(ptr.cast());
            result.map_err(|_| "系统凭据无效".into())
        }
    }
    pub fn set(id: &str, value: Option<&str>) -> Result<(), String> {
        let mut key = target(id);
        if let Some(value) = value {
            let mut bytes = value.as_bytes().to_vec();
            let record = CREDENTIALW {
                Type: CRED_TYPE_GENERIC,
                TargetName: PWSTR(key.as_mut_ptr()),
                Persist: CRED_PERSIST_LOCAL_MACHINE,
                CredentialBlob: bytes.as_mut_ptr(),
                CredentialBlobSize: bytes.len() as u32,
                ..Default::default()
            };
            unsafe { CredWriteW(&record, 0) }.map_err(|_| "无法保存 WebDAV 系统凭据".into())
        } else {
            if let Err(err) = unsafe { CredDeleteW(PCWSTR(key.as_ptr()), CRED_TYPE_GENERIC, 0) } {
                if err.code() != ERROR_NOT_FOUND.to_hresult() {
                    return Err("无法清除 WebDAV 系统凭据".into());
                }
            }
            Ok(())
        }
    }
}
#[cfg(not(windows))]
mod platform {
    use std::{
        collections::HashMap,
        sync::{LazyLock, Mutex},
    };
    static SESSION: LazyLock<Mutex<HashMap<String, String>>> = LazyLock::new(Default::default);
    pub fn get(id: &str) -> Result<String, String> {
        SESSION
            .lock()
            .map_err(|_| "会话凭据不可用")?
            .get(id)
            .cloned()
            .ok_or("请重新添加 WebDAV 凭据".into())
    }
    pub fn set(id: &str, value: Option<&str>) -> Result<(), String> {
        let mut map = SESSION.lock().map_err(|_| "会话凭据不可用")?;
        if let Some(v) = value {
            map.insert(id.into(), v.into());
        } else {
            map.remove(id);
        }
        Ok(())
    }
}
pub(super) use platform::{get, set};
