use std::sync::Arc;
use tauri::WebviewWindow;
use webview2_com::Microsoft::Web::WebView2::Win32::{
    ICoreWebView2Environment12, ICoreWebView2_17, COREWEBVIEW2_SHARED_BUFFER_ACCESS_READ_ONLY,
};
use windows_core_061::{Interface, HSTRING, PWSTR};

fn post(
    view: tauri::webview::PlatformWebview,
    request_id: u64,
    bytes: &[u8],
) -> windows_core_061::Result<bool> {
    // SAFETY: all COM calls stay on the WebView thread. The newly created
    // mapping owns exactly bytes.len() writable bytes until we post it.
    unsafe {
        let core: ICoreWebView2_17 = view.controller().CoreWebView2()?.cast()?;
        let mut source = PWSTR::null();
        core.Source(&mut source)?;
        let source = webview2_com::take_pwstr(source);
        if !source.starts_with("http://tauri.localhost/")
            && !source.starts_with("https://tauri.localhost/")
        {
            return Ok(false);
        }
        let env: ICoreWebView2Environment12 = core.Environment()?.cast()?;
        let buffer = env.CreateSharedBuffer(bytes.len() as u64)?;
        let mut address = std::ptr::null_mut();
        buffer.Buffer(&mut address)?;
        if address.is_null() {
            return Ok(false);
        }
        std::ptr::copy_nonoverlapping(bytes.as_ptr(), address, bytes.len());
        let metadata = HSTRING::from(format!(r#"{{"spmusicCover":"{request_id}"}}"#));
        core.PostSharedBufferToScript(
            &buffer,
            COREWEBVIEW2_SHARED_BUFFER_ACCESS_READ_ONLY,
            &metadata,
        )?;
    }
    Ok(true)
}

pub(super) async fn deliver(window: &WebviewWindow, request_id: u64, bytes: Vec<u8>) -> Vec<u8> {
    if window.label() != "main" {
        return bytes;
    }
    // Keep ownership for the binary fallback if dispatch fails. Drop the
    // callback's reference before waking the command to avoid a frame copy.
    let bytes = Arc::new(bytes);
    let payload = Arc::clone(&bytes);
    let (tx, rx) = tokio::sync::oneshot::channel();
    let scheduled = window.with_webview(move |view| {
        let sent = post(view, request_id, &payload).unwrap_or(false);
        drop(payload);
        let _ = tx.send(sent);
    });
    if scheduled.is_ok() && rx.await.unwrap_or(false) {
        Vec::new()
    } else {
        Arc::unwrap_or_clone(bytes)
    }
}
