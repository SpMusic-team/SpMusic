use crate::app_paths::AppPaths;
use serde::Serialize;
use tauri::State;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WebviewMemoryMode {
    low_memory: bool,
    active_low_memory: bool,
    forced_by_host: bool,
}

#[cfg(windows)]
mod windows {
    use super::{AppPaths, WebviewMemoryMode};
    use std::{fs, io, path::Path, sync::OnceLock};

    const NORMAL_MODE_MARKER: &str = "webview-normal-memory";
    const BROWSER_ARGUMENTS: &str = "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS";
    const LOW_MEMORY_SWITCH: &str = "--enable-low-end-device-mode";

    struct StartupMode {
        low_memory: bool,
        forced_by_host: bool,
    }

    static STARTUP_MODE: OnceLock<StartupMode> = OnceLock::new();

    fn read_preference(config_dir: &Path) -> io::Result<bool> {
        match fs::metadata(config_dir.join(NORMAL_MODE_MARKER)) {
            Ok(metadata) if metadata.is_file() => Ok(false),
            Ok(_) => Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "expected a file",
            )),
            Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(true),
            Err(error) => Err(error),
        }
    }

    fn write_preference(config_dir: &Path, low_memory: bool) -> io::Result<()> {
        let marker = config_dir.join(NORMAL_MODE_MARKER);
        if low_memory {
            match fs::remove_file(marker) {
                Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
                result => result,
            }
        } else {
            match fs::File::create_new(marker) {
                Ok(_) => Ok(()),
                Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {
                    read_preference(config_dir).map(|_| ())
                }
                Err(error) => Err(error),
            }
        }
    }

    const SIZE_SWITCH: &str = "--js-flags=--optimize-for-size";

    fn startup_switch(args: &str, low_memory: bool) -> (Option<&'static str>, bool) {
        let tokens = args
            .split_ascii_whitespace()
            .map(|arg| arg.trim_matches('"'));
        if tokens.clone().any(|arg| arg == LOW_MEMORY_SWITCH) {
            return (None, true);
        }
        if low_memory {
            return (Some(LOW_MEMORY_SWITCH), false);
        }
        // Keep normal WebView device capabilities and respect host V8 tuning.
        let supplied = tokens
            .clone()
            .any(|arg| arg == "--js-flags" || arg.starts_with("--js-flags="));
        ((!supplied).then_some(SIZE_SWITCH), false)
    }

    pub(crate) fn configure_startup() {
        STARTUP_MODE.get_or_init(|| {
            let low_memory = AppPaths::resolve()
                .map_err(|error| error.to_string())
                .and_then(|paths| {
                    read_preference(&paths.config_dir).map_err(|error| error.to_string())
                })
                .unwrap_or_else(|error| {
                    tracing::warn!(%error, "could not read WebView2 memory mode preference");
                    true
                });
            let mut args = std::env::var_os(BROWSER_ARGUMENTS).unwrap_or_default();
            let (extra, forced_by_host) = startup_switch(&args.to_string_lossy(), low_memory);
            if let Some(extra) = extra {
                if !args.is_empty() {
                    args.push(" ");
                }
                args.push(extra);
                std::env::set_var(BROWSER_ARGUMENTS, args);
            }
            StartupMode {
                low_memory: low_memory || forced_by_host,
                forced_by_host,
            }
        });
    }

    pub(crate) fn normal_mode_active() -> bool {
        STARTUP_MODE.get().is_some_and(|startup| !startup.low_memory)
    }

    pub(super) fn get(paths: &AppPaths) -> Result<WebviewMemoryMode, String> {
        let startup = STARTUP_MODE.get().ok_or("尚未初始化 WebView2 内存模式")?;
        let low_memory = read_preference(&paths.config_dir)
            .map_err(|error| format!("读取低内存设置失败：{error}"))?;
        Ok(WebviewMemoryMode {
            low_memory,
            active_low_memory: startup.low_memory,
            forced_by_host: startup.forced_by_host,
        })
    }

    pub(super) fn set(paths: &AppPaths, low_memory: bool) -> Result<WebviewMemoryMode, String> {
        write_preference(&paths.config_dir, low_memory)
            .map_err(|error| format!("保存低内存设置失败：{error}"))?;
        get(paths)
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn startup_preserves_device_mode_and_host_flags() {
            assert_eq!(startup_switch("", true), (Some(LOW_MEMORY_SWITCH), false));
            assert_eq!(startup_switch("--other", false), (Some(SIZE_SWITCH), false));
            assert_eq!(startup_switch(LOW_MEMORY_SWITCH, false), (None, true));
            assert_eq!(startup_switch(LOW_MEMORY_SWITCH, true), (None, true));
            assert_eq!(startup_switch("--js-flags=existing", false), (None, false));
            assert_eq!(startup_switch(SIZE_SWITCH, false), (None, false));
        }

        #[test]
        fn preference_defaults_to_low_memory_and_round_trips() {
            let dir =
                std::env::temp_dir().join(format!("spmusic-memory-mode-{}", std::process::id()));
            fs::create_dir(&dir).unwrap();
            assert!(read_preference(&dir).unwrap());
            write_preference(&dir, false).unwrap();
            write_preference(&dir, false).unwrap();
            assert!(!read_preference(&dir).unwrap());
            write_preference(&dir, true).unwrap();
            write_preference(&dir, true).unwrap();
            assert!(read_preference(&dir).unwrap());
            fs::remove_dir(dir).unwrap();
        }
    }
}

#[cfg(windows)]
pub(crate) use windows::configure_startup;

#[cfg(windows)]
pub(crate) use windows::normal_mode_active;

#[tauri::command]
pub(crate) fn get_webview_memory_mode(
    paths: State<'_, AppPaths>,
) -> Result<Option<WebviewMemoryMode>, String> {
    #[cfg(windows)]
    return windows::get(&paths).map(Some);
    #[cfg(not(windows))]
    {
        let _ = paths;
        Ok(None)
    }
}

#[tauri::command]
pub(crate) fn set_webview_memory_mode(
    paths: State<'_, AppPaths>,
    low_memory: bool,
) -> Result<WebviewMemoryMode, String> {
    #[cfg(windows)]
    return windows::set(&paths, low_memory);
    #[cfg(not(windows))]
    {
        let _ = (paths, low_memory);
        Err("低内存模式仅适用于 Windows".into())
    }
}
