// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    #[cfg(windows)]
    if std::env::args_os().skip(1).any(|arg| arg == "--low-memory") {
        // Set before Tauri creates WebView2. Keep host-supplied switches, including
        // their original quoting, and let Wry supply its normal environment options.
        const KEY: &str = "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS";
        let mut args = std::env::var_os(KEY).unwrap_or_default();
        if !args.is_empty() {
            args.push(" ");
        }
        args.push("--enable-low-end-device-mode");
        std::env::set_var(KEY, args);
    }
    app_lib::run();
}
