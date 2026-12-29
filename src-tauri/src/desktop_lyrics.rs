use tauri::{Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};

const LABEL: &str = "desktop-lyrics";

#[tauri::command]
pub async fn desktop_lyrics_set_visible(
    window: WebviewWindow,
    visible: bool,
) -> Result<(), String> {
    set_visible(window, visible).map_err(|error| error.to_string())
}

pub(crate) fn set_visible(main: WebviewWindow, visible: bool) -> tauri::Result<()> {
    let app = main.app_handle();
    if let Some(overlay) = app.get_webview_window(LABEL) {
        if !visible {
            overlay.destroy()?;
        }
        return Ok(());
    }
    if !visible {
        return Ok(());
    }

    let mut builder = WebviewWindowBuilder::new(
        app,
        LABEL,
        WebviewUrl::App("index.html#desktop-lyrics".into()),
    )
    .title("SPMusic · 桌面歌词")
    .transparent(true)
    .decorations(false)
    .shadow(false)
    .resizable(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .focused(false)
    .visible(false)
    .inner_size(880., 156.);
    if let Some(monitor) = main.current_monitor()? {
        let scale = monitor.scale_factor();
        let area = monitor.work_area();
        let w = area.size.width as f64 / scale;
        let h = area.size.height as f64 / scale;
        let width = (w * 0.92).min(880.);
        // Leave the lower fifth free for the player transport and progress bar.
        let bottom_gap = (h * 0.21).min(240.);
        builder = builder.inner_size(width, 156.).position(
            area.position.x as f64 / scale + (w - width) / 2.,
            area.position.y as f64 / scale + (h - bottom_gap - 156.).max(0.),
        );
    }
    let overlay = builder.build()?;
    overlay.on_window_event(move |event| {
        if matches!(event, WindowEvent::Destroyed) {
            let _ = main.emit_to("main", "desktop-lyrics-closed", ());
        }
    });
    Ok(())
}
