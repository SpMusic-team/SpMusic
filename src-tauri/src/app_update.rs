use serde::Serialize;
use tauri::AppHandle;

const RELEASES_BASE_URL: &str = "https://github.com/SpMusic-team/SpMusic/releases";

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppUpdateRuntimeInfo {
    pub current_version: String,
    pub platform: &'static str,
    pub install_kind: &'static str,
    pub can_auto_install: bool,
    pub releases_url: &'static str,
}

fn current_platform() -> &'static str {
    #[cfg(target_os = "windows")]
    {
        "windows"
    }
    #[cfg(target_os = "linux")]
    {
        "linux"
    }
    #[cfg(target_os = "macos")]
    {
        "macos"
    }
    #[cfg(target_os = "android")]
    {
        "android"
    }
    #[cfg(not(any(
        target_os = "windows",
        target_os = "linux",
        target_os = "macos",
        target_os = "android"
    )))]
    {
        "other"
    }
}

fn detect_install_capability(is_appimage: bool) -> (&'static str, bool) {
    #[cfg(target_os = "windows")]
    {
        let _ = is_appimage;
        ("installer", true)
    }
    #[cfg(target_os = "macos")]
    {
        let _ = is_appimage;
        ("bundle", true)
    }
    #[cfg(target_os = "linux")]
    {
        if is_appimage {
            ("appimage", true)
        } else {
            ("package", false)
        }
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
    {
        let _ = is_appimage;
        ("mobile", false)
    }
}

fn build_releases_url(version: Option<&str>) -> String {
    let Some(raw) = version.map(str::trim).filter(|value| !value.is_empty()) else {
        return RELEASES_BASE_URL.to_string();
    };
    let normalized = raw.strip_prefix('v').unwrap_or(raw);
    let valid = !normalized.is_empty()
        && normalized.len() <= 64
        && normalized
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'-' | b'_'));
    if !valid {
        return RELEASES_BASE_URL.to_string();
    }
    format!("{RELEASES_BASE_URL}/tag/v{normalized}")
}

#[tauri::command]
pub fn app_update_runtime_info(app: AppHandle) -> AppUpdateRuntimeInfo {
    let is_appimage = std::env::var_os("APPIMAGE").is_some_and(|value| !value.is_empty());
    let (install_kind, can_auto_install) = detect_install_capability(is_appimage);
    AppUpdateRuntimeInfo {
        current_version: app.package_info().version.to_string(),
        platform: current_platform(),
        install_kind,
        can_auto_install,
        releases_url: RELEASES_BASE_URL,
    }
}

#[tauri::command]
pub fn app_update_open_releases(version: Option<String>) -> Result<String, String> {
    let url = build_releases_url(version.as_deref());
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("cmd")
            .args(["/C", "start", "", &url])
            .spawn()
            .map_err(|error| format!("无法打开浏览器：{error}"))?;
        Ok(url)
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&url)
            .spawn()
            .map_err(|error| format!("无法打开浏览器：{error}"))?;
        Ok(url)
    }
    #[cfg(target_os = "linux")]
    {
        std::process::Command::new("xdg-open")
            .arg(&url)
            .spawn()
            .map_err(|error| format!("无法打开浏览器：{error}"))?;
        Ok(url)
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
    {
        Err(format!("当前平台暂不支持自动打开浏览器，请手动访问：{url}"))
    }
}

#[cfg(test)]
mod tests {
    #[cfg(target_os = "linux")]
    use super::detect_install_capability;
    use super::{build_releases_url, RELEASES_BASE_URL};

    #[test]
    fn builds_safe_release_urls() {
        assert_eq!(build_releases_url(None), RELEASES_BASE_URL);
        assert_eq!(build_releases_url(Some("   ")), RELEASES_BASE_URL);
        assert_eq!(
            build_releases_url(Some("0.1.0-preview.2")),
            "https://github.com/SpMusic-team/SpMusic/releases/tag/v0.1.0-preview.2"
        );
        assert_eq!(
            build_releases_url(Some("v0.1.0-preview.2")),
            "https://github.com/SpMusic-team/SpMusic/releases/tag/v0.1.0-preview.2"
        );
        assert_eq!(
            build_releases_url(Some("1.0.0;rm -rf /")),
            RELEASES_BASE_URL
        );
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn linux_allows_auto_install_only_for_appimage() {
        assert_eq!(detect_install_capability(true), ("appimage", true));
        assert_eq!(detect_install_capability(false), ("package", false));
    }
}
