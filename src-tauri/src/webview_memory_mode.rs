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

    const SIZE_SWITCH: &str = r#"--js-flags="--optimize-for-size --heap-growing-percent=10 --max-semi-space-size=1""#;
    const TILE_SWITCHES: &str =
        "--disable-gpu-rasterization --enable-zero-copy --num-raster-threads=2";

    // Rasterize tiles separately from compositing. Disabling compositing itself
    // causes persistent stalls when the full player and ambient artwork return.
    fn tile_switches(args: &str) -> Option<&'static str> {
        let host_configured = args.split_ascii_whitespace().any(|token| {
            matches!(
                token.trim_matches('"').split('=').next(),
                Some(
                    "--disable-gpu"
                        | "--disable-gpu-compositing"
                        | "--disable-software-rasterizer"
                        | "--enable-gpu-rasterization"
                        | "--disable-gpu-rasterization"
                        | "--force-gpu-rasterization"
                        | "--num-raster-threads"
                        | "--enable-zero-copy"
                        | "--disable-zero-copy"
                )
            )
        });
        (!host_configured).then_some(TILE_SWITCHES)
    }

    const SKIP_DX12_PROBE: &str = "--disable-gpu-process-for-dx12-info-collection";
    const COMPACT_ALLOCATOR: &str =
        "--disable-features=PartitionAllocLargeThreadCacheSize,PartitionAllocLargeEmptySlotSpanRing";

    // Repeated viewport replacements leave large free spans and per-thread
    // caches in the renderer. Use the smaller allocator defaults. Never
    // replace feature lists supplied by an embedding host.
    fn allocator_switch(args: &str) -> Option<&'static str> {
        let configured = args.split_ascii_whitespace().any(|arg| {
            matches!(
                arg.trim_matches('"').split('=').next(),
                Some("--enable-features" | "--disable-features")
            )
        });
        (!configured).then_some(COMPACT_ALLOCATOR)
    }

    // Chromium can start a second GPU process for capability reporting after
    // two minutes. The player uses the compositor but never requests that report.
    fn gpu_probe_switch(args: &str) -> Option<&'static str> {
        let configured = args.split_ascii_whitespace().any(|arg| {
            matches!(
                arg.trim_matches('"').split('=').next(),
                Some(
                    SKIP_DX12_PROBE
                        | "--no-delay-for-dx12-vulkan-info-collection"
                        | "--disable-gpu"
                )
            )
        });
        (!configured).then_some(SKIP_DX12_PROBE)
    }

    // Limit heap growth between collections during bursts of tile replacement.
    // This sets a growth factor, not a hard cap. Keep host V8 flags intact.
    fn size_switch(args: &str) -> Option<&'static str> {
        let supplied = args
            .split_ascii_whitespace()
            .any(|arg| arg.trim_matches('"').split('=').next() == Some("--js-flags"));
        (!supplied).then_some(SIZE_SWITCH)
    }

    fn startup_switch(args: &str, low_memory: bool) -> (Option<&'static str>, bool) {
        let forced = args
            .split_ascii_whitespace()
            .any(|arg| arg.trim_matches('"') == LOW_MEMORY_SWITCH);
        ((low_memory && !forced).then_some(LOW_MEMORY_SWITCH), forced)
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
            let host = args.to_string_lossy();
            let (extra, forced_by_host) = startup_switch(&host, low_memory);
            let switches = [
                extra,
                size_switch(&host),
                tile_switches(&host),
                gpu_probe_switch(&host),
                allocator_switch(&host),
            ];
            for extra in switches.into_iter().flatten() {
                if !args.is_empty() {
                    args.push(" ");
                }
                args.push(extra);
            }
            if switches.iter().any(Option::is_some) {
                std::env::set_var(BROWSER_ARGUMENTS, args);
            }
            StartupMode {
                low_memory: low_memory || forced_by_host,
                forced_by_host,
            }
        });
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
        fn tile_policy_preserves_compositing_and_host_settings() {
            for args in ["", LOW_MEMORY_SWITCH, SIZE_SWITCH] {
                let tiles = tile_switches(args).unwrap();
                assert!(!tiles.contains("--disable-gpu-compositing"));
                assert_eq!(tile_switches(tiles), None);
            }
            for arg in [
                "--disable-zero-copy",
                "--num-raster-threads=4",
                "--enable-gpu-rasterization",
                "--disable-gpu",
                "--disable-gpu-compositing",
                "--force-gpu-rasterization",
            ] {
                assert_eq!(tile_switches(&format!("--other \"{arg}\"")), None);
            }
        }

        #[test]
        fn allocator_policy_keeps_existing_feature_lists_intact() {
            for args in [
                "",
                TILE_SWITCHES,
                LOW_MEMORY_SWITCH,
                "--remote-debugging-port=9891",
            ] {
                assert_eq!(allocator_switch(args), Some(COMPACT_ALLOCATOR));
            }
            for args in [
                COMPACT_ALLOCATOR,
                "--enable-features=PartitionAllocLargeThreadCacheSize",
                "--disable-features=OtherFeature",
                "--enable-features OtherFeature",
                "--other \"--disable-features=OtherFeature\"",
            ] {
                assert_eq!(allocator_switch(args), None);
            }
        }

        #[test]
        fn skip_only_the_optional_gpu_probe_unless_host_configured_it() {
            for args in ["", TILE_SWITCHES, SIZE_SWITCH, LOW_MEMORY_SWITCH] {
                assert_eq!(gpu_probe_switch(args), Some(SKIP_DX12_PROBE));
            }
            for arg in [
                SKIP_DX12_PROBE,
                "--disable-gpu",
                "--no-delay-for-dx12-vulkan-info-collection",
            ] {
                assert_eq!(gpu_probe_switch(&format!("--other \"{arg}\"")), None);
            }
        }

        #[test]
        fn startup_preserves_device_mode_and_host_flags() {
            assert_eq!(startup_switch("", true), (Some(LOW_MEMORY_SWITCH), false));
            assert_eq!(startup_switch("--other", false), (None, false));
            assert_eq!(startup_switch(LOW_MEMORY_SWITCH, false), (None, true));
            assert_eq!(startup_switch(LOW_MEMORY_SWITCH, true), (None, true));
            assert_eq!(startup_switch("--js-flags=existing", false), (None, false));
            assert_eq!(
                startup_switch(SIZE_SWITCH, true),
                (Some(LOW_MEMORY_SWITCH), false)
            );
            assert_eq!(size_switch(LOW_MEMORY_SWITCH), Some(SIZE_SWITCH));
            assert_eq!(size_switch(""), Some(SIZE_SWITCH));
            for host in [
                SIZE_SWITCH,
                "--js-flags=existing",
                "--js-flags value",
                "--other \"--js-flags=existing\"",
            ] {
                assert_eq!(size_switch(host), None);
            }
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
