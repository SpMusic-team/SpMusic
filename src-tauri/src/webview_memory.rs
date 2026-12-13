use tauri::WebviewWindow;

#[cfg(target_os = "windows")]
use tauri::WindowEvent;

#[cfg(target_os = "windows")]
mod platform {
    use std::sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    };

    use tauri::WebviewWindow;
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL,
        COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
    };
    use windows_core_061::Interface;

    const E_NOINTERFACE_CODE: i32 = 0x8000_4002_u32 as i32;

    static MEMORY_TARGET_UNSUPPORTED: AtomicBool = AtomicBool::new(false);
    static MEMORY_TARGET_WARNING_RECORDED: AtomicBool = AtomicBool::new(false);

    #[derive(Debug, Clone, Copy, PartialEq, Eq)]
    enum MemoryTarget {
        Normal,
        Low,
    }

    #[derive(Default)]
    pub(super) struct Policy {
        unfocused: AtomicBool,
        playlist_visible: AtomicBool,
        last_collection: std::sync::Mutex<Option<std::time::Instant>>,
    }

    impl Policy {
        fn admit_collection(&self, now: std::time::Instant) -> bool {
            if self.unfocused.load(Ordering::SeqCst)
                || !self.playlist_visible.load(Ordering::SeqCst)
            {
                return false;
            }
            let mut last = self
                .last_collection
                .lock()
                .unwrap_or_else(|e| e.into_inner());
            if last.is_some_and(|time| now.duration_since(time).as_secs() < 6) {
                return false;
            }
            *last = Some(now);
            true
        }

        pub(super) fn set_focused(&self, focused: bool) -> bool {
            self.unfocused.swap(!focused, Ordering::SeqCst) != !focused
        }

        pub(super) fn set_playlist_visible(&self, visible: bool) -> bool {
            self.playlist_visible.swap(visible, Ordering::SeqCst) != visible
        }

        fn target(&self) -> MemoryTarget {
            if self.unfocused.load(Ordering::SeqCst) || self.playlist_visible.load(Ordering::SeqCst)
            {
                MemoryTarget::Low
            } else {
                MemoryTarget::Normal
            }
        }
    }

    impl MemoryTarget {
        fn native(self) -> COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL {
            match self {
                Self::Normal => COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
                Self::Low => COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW,
            }
        }

        fn as_str(self) -> &'static str {
            match self {
                Self::Normal => "normal",
                Self::Low => "low",
            }
        }
    }

    pub(super) fn apply(window: &WebviewWindow, policy: Arc<Policy>) {
        if MEMORY_TARGET_UNSUPPORTED.load(Ordering::Acquire) {
            return;
        }
        let label = window.label();
        let label_for_callback = label.to_owned();
        if let Err(error) = window.with_webview(move |platform_webview| {
            // Both routes and window focus can change before the UI thread runs this callback.
            let target = policy.target();
            let target_name = target.as_str();
            match set_memory_target(&platform_webview, target) {
                Ok(()) => tracing::debug!(
                    operation = "webview.memory_target.set",
                    window = %label_for_callback,
                    target = target_name,
                    "updated WebView2 memory usage target",
                ),
                Err(error) if error.code().0 == E_NOINTERFACE_CODE => {
                    MEMORY_TARGET_UNSUPPORTED.store(true, Ordering::Release);
                    if !MEMORY_TARGET_WARNING_RECORDED.swap(true, Ordering::AcqRel) {
                        tracing::warn!(
                            operation = "webview.memory_target.unsupported",
                            window = %label_for_callback,
                            error_code = error.code().0,
                            "WebView2 runtime does not expose ICoreWebView2_19",
                        );
                    }
                }
                Err(error) => tracing::warn!(
                    operation = "webview.memory_target.set",
                    window = %label_for_callback,
                    target = target_name,
                    error_code = error.code().0,
                    error = %error,
                    "failed to update WebView2 memory usage target",
                ),
            }
        }) {
            tracing::warn!(
                operation = "webview.memory_target.enqueue",
                window = label,
                error = %error,
                "failed to enqueue WebView2 memory usage target update",
            );
        }
    }

    pub(super) fn collect_idle(window: &WebviewWindow, policy: Arc<Policy>) {
        use webview2_com::CallDevToolsProtocolMethodCompletedHandler;
        use windows_core_061::w;
        if !crate::webview_memory_mode::normal_mode_active() {
            return;
        }
        if let Err(error) = window.with_webview(move |view| {
            if !policy.admit_collection(std::time::Instant::now()) {
                return;
            }
            let done = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(|result, _| {
                if let Err(error) = result {
                    tracing::warn!(%error, "WebView2 idle playlist collection failed");
                }
                Ok(())
            }));
            // The fixed operation runs on the controller's COM thread.
            let result = unsafe {
                view.controller().CoreWebView2().and_then(|core| {
                    core.CallDevToolsProtocolMethod(
                        w!("HeapProfiler.collectGarbage"),
                        w!("{}"),
                        &done,
                    )
                })
            };
            if let Err(error) = result {
                tracing::warn!(%error, "WebView2 idle playlist collection unavailable");
            }
        }) {
            tracing::warn!(%error, "unable to enqueue idle playlist collection");
        }
    }

    fn set_memory_target(
        platform_webview: &tauri::webview::PlatformWebview,
        target: MemoryTarget,
    ) -> windows_core_061::Result<()> {
        // This closure runs on the WebView event-loop/COM-apartment thread.
        let core_webview = unsafe { platform_webview.controller().CoreWebView2()? };
        let core_webview_19: ICoreWebView2_19 = core_webview.cast()?;
        unsafe { core_webview_19.SetMemoryUsageTargetLevel(target.native()) }
    }

    #[cfg(test)]
    mod tests {
        use super::{MemoryTarget, Policy};

        #[test]
        fn collection_requires_a_focused_list_and_a_quiet_interval() {
            let policy = Policy::default();
            let now = std::time::Instant::now();
            assert!(!policy.admit_collection(now));
            policy.set_playlist_visible(true);
            policy.set_focused(false);
            assert!(!policy.admit_collection(now));
            policy.set_focused(true);
            assert!(policy.admit_collection(now));
            assert!(!policy.admit_collection(now + std::time::Duration::from_secs(5)));
            assert!(policy.admit_collection(now + std::time::Duration::from_secs(6)));
        }

        #[test]
        fn closing_the_list_uses_the_current_focus() {
            let policy = Policy::default();
            assert_eq!(policy.target(), MemoryTarget::Normal);
            assert!(policy.set_playlist_visible(true));
            assert!(!policy.set_playlist_visible(true));
            assert_eq!(policy.target(), MemoryTarget::Low);
            policy.set_focused(false);
            policy.set_playlist_visible(false);
            assert_eq!(policy.target(), MemoryTarget::Low);
            policy.set_focused(true);
            assert_eq!(policy.target(), MemoryTarget::Normal);
        }

        #[test]
        fn refocusing_the_window_respects_an_open_list() {
            let policy = Policy::default();
            policy.set_focused(false);
            policy.set_playlist_visible(true);
            policy.set_focused(true);
            assert_eq!(policy.target(), MemoryTarget::Low);
            policy.set_playlist_visible(false);
            assert_eq!(policy.target(), MemoryTarget::Normal);
        }
    }
}

#[derive(Default)]
pub struct WebviewMemoryCoordinator {
    #[cfg(target_os = "windows")]
    policy: std::sync::Arc<platform::Policy>,
}

impl WebviewMemoryCoordinator {
    pub fn release_idle_playlist_nodes(&self, window: &WebviewWindow) {
        #[cfg(target_os = "windows")]
        if window.label() == "main" {
            platform::collect_idle(window, self.policy.clone());
        }
        #[cfg(not(target_os = "windows"))]
        let _ = window;
    }

    pub fn install(window: &WebviewWindow) -> Self {
        let coordinator = Self::default();
        #[cfg(target_os = "windows")]
        {
            let focused = window.is_focused().unwrap_or(true);
            let webview = window.clone();
            let policy = coordinator.policy.clone();
            policy.set_focused(focused);
            window.on_window_event(move |event| {
                if let WindowEvent::Focused(focused) = event {
                    if policy.set_focused(*focused) {
                        platform::apply(&webview, policy.clone());
                    }
                }
            });
            platform::apply(window, coordinator.policy.clone());
            tracing::info!(
                operation = "webview.memory_policy.install",
                window = window.label(),
                "installed WebView2 memory-target policy",
            );
        }

        #[cfg(not(target_os = "windows"))]
        {
            let _ = window;
        }

        coordinator
    }

    pub fn set_playlist_visible(&self, window: &WebviewWindow, visible: bool) {
        #[cfg(target_os = "windows")]
        if window.label() == "main" && self.policy.set_playlist_visible(visible) {
            platform::apply(window, self.policy.clone());
        }
        #[cfg(not(target_os = "windows"))]
        let _ = (window, visible);
    }

    pub fn unsupported() -> Self {
        Self::default()
    }
}
