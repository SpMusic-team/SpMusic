#[cfg(any(target_os = "linux", target_os = "macos", test))]
use std::path::PathBuf;
use std::{fs, path::Path};

use serde::Serialize;
use tauri::State;

use crate::app_paths::AppPaths;

#[cfg(target_os = "linux")]
const LINUX_AUTOSTART_FILE: &str = "app.spmusic.desktop.desktop";
#[cfg(target_os = "windows")]
const WINDOWS_RUN_SUBKEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
#[cfg(target_os = "windows")]
const WINDOWS_RUN_VALUE_NAME: &str = "SpMusic";
#[cfg(target_os = "macos")]
const MACOS_PLIST_FILE: &str = "app.spmusic.desktop.plist";

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppAutostartStatus {
    pub supported: bool,
    pub enabled: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppStorageInfo {
    pub config_dir: String,
    pub data_dir: String,
    pub cache_dir: String,
    pub data_bytes: u64,
    pub cache_bytes: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClearCacheResult {
    pub freed_bytes: u64,
    pub cache_bytes: u64,
}

#[cfg(target_os = "linux")]
fn linux_autostart_path() -> Result<PathBuf, String> {
    if let Some(xdg) = std::env::var_os("XDG_CONFIG_HOME").filter(|v| !v.is_empty()) {
        return Ok(PathBuf::from(xdg).join("autostart").join(LINUX_AUTOSTART_FILE));
    }
    let home = std::env::var_os("HOME")
        .filter(|v| !v.is_empty())
        .ok_or_else(|| "无法定位用户配置目录".to_string())?;
    Ok(PathBuf::from(home)
        .join(".config")
        .join("autostart")
        .join(LINUX_AUTOSTART_FILE))
}

#[cfg(target_os = "linux")]
fn escape_desktop_exec_path(path: &Path) -> String {
    let raw = path.to_string_lossy();
    let mut escaped = String::with_capacity(raw.len() + 2);
    escaped.push('"');
    for ch in raw.chars() {
        if matches!(ch, '"' | '\\' | '$' | '`') {
            escaped.push('\\');
        }
        escaped.push(ch);
    }
    escaped.push('"');
    escaped
}

#[cfg(target_os = "linux")]
fn render_linux_autostart_entry(exec_path: &Path) -> String {
    let exec = escape_desktop_exec_path(exec_path);
    format!(
        "[Desktop Entry]\nType=Application\nVersion=1.0\nName=SpMusic\nExec={exec}\nTerminal=false\nX-GNOME-Autostart-enabled=true\n"
    )
}

#[cfg(target_os = "linux")]
fn resolve_linux_launch_executable() -> Result<PathBuf, String> {
    if let Some(appimage) = std::env::var_os("APPIMAGE").filter(|v| !v.is_empty()) {
        return Ok(PathBuf::from(appimage));
    }
    std::env::current_exe().map_err(|error| format!("无法获取当前程序路径：{error}"))
}

#[cfg(target_os = "macos")]
fn macos_launch_agent_path() -> Result<PathBuf, String> {
    let home = std::env::var_os("HOME")
        .filter(|v| !v.is_empty())
        .ok_or_else(|| "无法定位用户主目录".to_string())?;
    Ok(PathBuf::from(home)
        .join("Library")
        .join("LaunchAgents")
        .join(MACOS_PLIST_FILE))
}

fn read_autostart_status() -> Result<AppAutostartStatus, String> {
    #[cfg(target_os = "linux")]
    {
        let path = linux_autostart_path()?;
        return Ok(AppAutostartStatus {
            supported: true,
            enabled: path.is_file(),
        });
    }
    #[cfg(target_os = "windows")]
    {
        use winreg::{enums::HKEY_CURRENT_USER, RegKey};
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let enabled = hkcu
            .open_subkey(WINDOWS_RUN_SUBKEY)
            .ok()
            .and_then(|key| key.get_value::<String, _>(WINDOWS_RUN_VALUE_NAME).ok())
            .is_some_and(|value| !value.trim().is_empty());
        return Ok(AppAutostartStatus {
            supported: true,
            enabled,
        });
    }
    #[cfg(target_os = "macos")]
    {
        let path = macos_launch_agent_path()?;
        return Ok(AppAutostartStatus {
            supported: true,
            enabled: path.is_file(),
        });
    }
    #[cfg(not(any(target_os = "linux", target_os = "windows", target_os = "macos")))]
    {
        Ok(AppAutostartStatus {
            supported: false,
            enabled: false,
        })
    }
}

fn write_autostart_enabled(enabled: bool) -> Result<AppAutostartStatus, String> {
    #[cfg(target_os = "linux")]
    {
        let path = linux_autostart_path()?;
        if enabled {
            let exec = resolve_linux_launch_executable()?;
            if let Some(parent) = path.parent() {
                fs::create_dir_all(parent)
                    .map_err(|error| format!("无法创建自启动目录：{error}"))?;
            }
            fs::write(&path, render_linux_autostart_entry(&exec))
                .map_err(|error| format!("无法写入自启动配置：{error}"))?;
        } else if path.exists() {
            fs::remove_file(&path).map_err(|error| format!("无法移除自启动配置：{error}"))?;
        }
        return Ok(AppAutostartStatus {
            supported: true,
            enabled,
        });
    }
    #[cfg(target_os = "windows")]
    {
        use winreg::{enums::HKEY_CURRENT_USER, RegKey};
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let (key, _) = hkcu
            .create_subkey(WINDOWS_RUN_SUBKEY)
            .map_err(|error| format!("无法访问开机自启注册表：{error}"))?;
        if enabled {
            let exe = std::env::current_exe()
                .map_err(|error| format!("无法获取当前程序路径：{error}"))?;
            let command = format!("\"{}\"", exe.to_string_lossy());
            key.set_value(WINDOWS_RUN_VALUE_NAME, &command)
                .map_err(|error| format!("无法写入开机自启项：{error}"))?;
        } else if let Err(error) = key.delete_value(WINDOWS_RUN_VALUE_NAME) {
            if error.kind() != std::io::ErrorKind::NotFound {
                return Err(format!("无法移除开机自启项：{error}"));
            }
        }
        return Ok(AppAutostartStatus {
            supported: true,
            enabled,
        });
    }
    #[cfg(target_os = "macos")]
    {
        let path = macos_launch_agent_path()?;
        if enabled {
            let exe = std::env::current_exe()
                .map_err(|error| format!("无法获取当前程序路径：{error}"))?;
            if let Some(parent) = path.parent() {
                fs::create_dir_all(parent)
                    .map_err(|error| format!("无法创建 LaunchAgents 目录：{error}"))?;
            }
            let escaped = exe
                .to_string_lossy()
                .replace('&', "&amp;")
                .replace('<', "&lt;")
                .replace('>', "&gt;");
            let plist = format!(
                "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">\n<plist version=\"1.0\">\n<dict>\n  <key>Label</key>\n  <string>app.spmusic.desktop</string>\n  <key>ProgramArguments</key>\n  <array>\n    <string>{escaped}</string>\n  </array>\n  <key>RunAtLoad</key>\n  <true/>\n</dict>\n</plist>\n"
            );
            fs::write(&path, plist).map_err(|error| format!("无法写入自启动配置：{error}"))?;
        } else if path.exists() {
            fs::remove_file(&path).map_err(|error| format!("无法移除自启动配置：{error}"))?;
        }
        return Ok(AppAutostartStatus {
            supported: true,
            enabled,
        });
    }
    #[cfg(not(any(target_os = "linux", target_os = "windows", target_os = "macos")))]
    {
        let _ = enabled;
        Err("当前平台不支持开机自启动".to_string())
    }
}

fn directory_size_bytes(root: &Path) -> u64 {
    let mut total = 0u64;
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(entries) = fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let Ok(metadata) = entry.metadata() else {
                continue;
            };
            if metadata.file_type().is_symlink() {
                continue;
            }
            if metadata.is_dir() {
                stack.push(entry.path());
            } else if metadata.is_file() {
                total = total.saturating_add(metadata.len());
            }
        }
    }
    total
}

fn clear_directory_contents(root: &Path) -> Result<u64, String> {
    if !root.exists() {
        fs::create_dir_all(root).map_err(|error| format!("无法准备缓存目录：{error}"))?;
        return Ok(0);
    }
    let before = directory_size_bytes(root);
    let entries = fs::read_dir(root).map_err(|error| format!("无法读取缓存目录：{error}"))?;
    for entry in entries.flatten() {
        let path = entry.path();
        let Ok(metadata) = entry.metadata() else {
            continue;
        };
        if metadata.is_dir() {
            let _ = fs::remove_dir_all(&path);
        } else {
            let _ = fs::remove_file(&path);
        }
    }
    let _ = fs::create_dir_all(root.join("audio").join("thumbnails"));
    let after = directory_size_bytes(root);
    Ok(before.saturating_sub(after))
}

fn resolve_target_dir<'a>(paths: &'a AppPaths, target: &str) -> Result<&'a Path, String> {
    match target {
        "data" => Ok(paths.data_dir.as_path()),
        "config" => Ok(paths.config_dir.as_path()),
        "cache" => Ok(paths.cache_dir.as_path()),
        _ => Err(format!("不支持的目录标识：{target}")),
    }
}

#[tauri::command]
pub async fn app_autostart_get() -> Result<AppAutostartStatus, String> {
    tauri::async_runtime::spawn_blocking(read_autostart_status)
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn app_autostart_set(enabled: bool) -> Result<AppAutostartStatus, String> {
    tauri::async_runtime::spawn_blocking(move || write_autostart_enabled(enabled))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn app_storage_info(state: State<'_, AppPaths>) -> Result<AppStorageInfo, String> {
    let paths = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let config_bytes = directory_size_bytes(&paths.config_dir);
        let data_bytes = if paths.data_dir == paths.config_dir {
            config_bytes
        } else {
            config_bytes.saturating_add(directory_size_bytes(&paths.data_dir))
        };
        let cache_bytes = directory_size_bytes(&paths.cache_dir);
        AppStorageInfo {
            config_dir: paths.config_dir.to_string_lossy().into_owned(),
            data_dir: paths.data_dir.to_string_lossy().into_owned(),
            cache_dir: paths.cache_dir.to_string_lossy().into_owned(),
            data_bytes,
            cache_bytes,
        }
    })
    .await
    .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn app_storage_open_dir(
    state: State<'_, AppPaths>,
    target: String,
) -> Result<(), String> {
    let dir = resolve_target_dir(state.inner(), &target)?.to_path_buf();
    fs::create_dir_all(&dir).map_err(|error| format!("无法创建目录：{error}"))?;
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer")
            .arg(&dir)
            .spawn()
            .map_err(|error| format!("无法打开文件夹：{error}"))?;
        Ok(())
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&dir)
            .spawn()
            .map_err(|error| format!("无法打开文件夹：{error}"))?;
        Ok(())
    }
    #[cfg(target_os = "linux")]
    {
        std::process::Command::new("xdg-open")
            .arg(&dir)
            .spawn()
            .map_err(|error| format!("无法打开文件夹：{error}"))?;
        Ok(())
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
    {
        let _ = dir;
        Err("当前平台不支持打开本地文件夹".to_string())
    }
}

#[tauri::command]
pub async fn app_storage_clear_cache(
    state: State<'_, AppPaths>,
) -> Result<ClearCacheResult, String> {
    crate::library_cover_warmup::cancel();
    let cache_dir = state.cache_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let freed_bytes = clear_directory_contents(&cache_dir)?;
        let cache_bytes = directory_size_bytes(&cache_dir);
        Ok(ClearCacheResult {
            freed_bytes,
            cache_bytes,
        })
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_root(prefix: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "{prefix}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn computes_and_clears_cache_directory_while_preserving_thumbnails_mount() {
        let root = temp_root("spmusic-cache-clear");
        let thumbs = root.join("audio").join("thumbnails");
        fs::create_dir_all(&thumbs).unwrap();
        fs::write(thumbs.join("a.jpg"), vec![1u8; 4096]).unwrap();
        fs::write(root.join("scan-seconds.json"), b"{}").unwrap();

        assert_eq!(directory_size_bytes(&root), 4098);
        let freed = clear_directory_contents(&root).unwrap();
        assert_eq!(freed, 4098);
        assert_eq!(directory_size_bytes(&root), 0);
        assert!(thumbs.is_dir(), "thumbnails dir should be recreated for virtual host safety");

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn rejects_unknown_storage_target() {
        let paths = AppPaths {
            config_dir: PathBuf::from("/tmp/cfg"),
            data_dir: PathBuf::from("/tmp/data"),
            cache_dir: PathBuf::from("/tmp/cache"),
        };
        assert_eq!(resolve_target_dir(&paths, "data").unwrap(), Path::new("/tmp/data"));
        assert_eq!(resolve_target_dir(&paths, "config").unwrap(), Path::new("/tmp/cfg"));
        assert_eq!(resolve_target_dir(&paths, "cache").unwrap(), Path::new("/tmp/cache"));
        assert!(resolve_target_dir(&paths, "../etc").is_err());
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn formats_linux_autostart_desktop_entry_safely() {
        let content = render_linux_autostart_entry(Path::new("/home/user/My Apps/SpMusic.AppImage"));
        assert!(content.contains("Type=Application"));
        assert!(content.contains("Name=SpMusic"));
        assert!(content.contains("Exec=\"/home/user/My Apps/SpMusic.AppImage\""));
        assert!(content.contains("X-GNOME-Autostart-enabled=true"));
    }
}
