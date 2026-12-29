use crate::audio::{
    interruption::{Event, Policy},
    AudioController,
};

#[tauri::command]
pub(crate) fn system_media_policy(
    audio: tauri::State<'_, AudioController>,
    policy: Policy,
) -> Result<(), String> {
    audio
        .interrupt(Event::Policy(policy))
        .map_err(|e| e.message)
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Snapshot {
    active: bool,
    playing: bool,
    keys: bool,
    #[serde(default)]
    shuffle: bool,
    #[serde(default)]
    repeat: Option<String>,
    title: Option<String>,
    artist: Option<String>,
    album: Option<String>,
    // None disables publication, an empty image selects the application icon.
    cover: Option<String>,
}

#[tauri::command]
pub(crate) async fn system_media_update(
    app: tauri::AppHandle,
    snapshot: Snapshot,
) -> Result<(), String> {
    #[cfg(windows)]
    return tauri::async_runtime::spawn_blocking(move || platform::publish(app, snapshot))
        .await
        .map_err(|e| e.to_string())?;
    #[cfg(not(windows))]
    {
        let _ = (app, snapshot);
        Err("仅 Windows 支持系统媒体控制".into())
    }
}

#[tauri::command]
pub(crate) async fn system_media_notify(
    app: tauri::AppHandle,
    title: String,
    artist: String,
    cover: Option<String>,
) -> Result<(), String> {
    #[cfg(windows)]
    return tauri::async_runtime::spawn_blocking(move || {
        platform::notify(app, title, artist, cover)
    })
    .await
    .map_err(|e| e.to_string())?;
    #[cfg(not(windows))]
    {
        let _ = (app, title, artist, cover);
        Err("仅 Windows 支持系统通知".into())
    }
}

#[cfg(windows)]
pub(crate) use platform::install;

#[cfg(windows)]
mod platform {
    use super::*;
    use base64::{engine::general_purpose::STANDARD, Engine};
    use std::{
        cell::RefCell,
        sync::atomic::{AtomicBool, Ordering},
    };
    use tauri::{Emitter, Manager};
    use windows::{
        core::{factory, HSTRING},
        Foundation::{EventRegistrationToken, TypedEventHandler},
        Media::{
            AutoRepeatModeChangeRequestedEventArgs, MediaPlaybackAutoRepeatMode as Repeat,
            MediaPlaybackStatus, MediaPlaybackType, SystemMediaTransportControls as Controls,
            ShuffleEnabledChangeRequestedEventArgs,
            SystemMediaTransportControlsButton as Button,
            SystemMediaTransportControlsButtonPressedEventArgs as Args,
        },
        Storage::Streams::{DataWriter, InMemoryRandomAccessStream, RandomAccessStreamReference},
        Win32::{
            Foundation::{HWND, LPARAM, LRESULT, WPARAM},
            System::{
                RemoteDesktop::{WTSRegisterSessionNotification, WTSUnRegisterSessionNotification},
                WinRT::{
                    ISystemMediaTransportControlsInterop, RoInitialize, RoUninitialize,
                    RO_INIT_MULTITHREADED,
                },
            },
            UI::Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass},
        },
    };

    use windows::{
        Data::Xml::Dom::XmlDocument,
        UI::Notifications::{ToastNotification, ToastNotificationManager},
    };

    #[derive(Default)]
    struct Notice(std::sync::Mutex<Option<ToastNotification>>);

    fn xml(text: &str) -> String {
        text.chars()
            .filter(|c| !c.is_control())
            .take(512)
            .collect::<String>()
            .replace('&', "&amp;")
            .replace('<', "&lt;")
            .replace('>', "&gt;")
            .replace('"', "&quot;")
    }

    pub(super) fn notify(
        app: tauri::AppHandle,
        title: String,
        artist: String,
        cover: Option<String>,
    ) -> Result<(), String> {
        unsafe { RoInitialize(RO_INIT_MULTITHREADED) }.map_err(|e| e.to_string())?;
        let _apartment = Apartment;
        let image = cover
            .filter(|s| s.len() <= 512 * 1024)
            .and_then(|data| STANDARD.decode(data).ok())
            .filter(|data| data.starts_with(&[0xff, 0xd8, 0xff]))
            .and_then(|bytes| {
                crate::audio::notification_thumbnail(
                    &app.state::<crate::AppPaths>().cache_dir,
                    &bytes,
                )
            })
            .and_then(|path| reqwest::Url::from_file_path(path).ok())
            .map(|url| {
                format!(
                    r#"<image placement="appLogoOverride" src="{}"/>"#,
                    xml(url.as_str())
                )
            })
            .unwrap_or_default();
        let content = format!(
            r#"<toast><visual><binding template="ToastGeneric">{}<text>{}</text><text>{}</text></binding></visual><audio silent="true"/></toast>"#,
            image,
            xml(&title),
            xml(&artist)
        );
        let send = || -> windows::core::Result<()> {
            let document = XmlDocument::new()?;
            document.LoadXml(&HSTRING::from(content.as_str()))?;
            let toast = ToastNotification::CreateToastNotification(&document)?;
            toast.SetTag(&HSTRING::from("track"))?;
            let owner = app.clone();
            toast.Activated(&TypedEventHandler::new(move |_, _| {
                crate::system_tray::show_main_window(&owner);
                let _ = owner.emit_to("main", "spmusic://media-notification", ());
                Ok(())
            }))?;
            let notifier = ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(
                app.config().identifier.as_str(),
            ))?;
            notifier.Show(&toast)?;
            *app.state::<Notice>()
                .0
                .lock()
                .unwrap_or_else(|e| e.into_inner()) = Some(toast);
            Ok(())
        };
        send().map_err(|e| e.to_string())
    }

    struct Session {
        controls: Controls,
        token: EventRegistrationToken,
        repeat_token: Option<EventRegistrationToken>,
        shuffle_token: Option<EventRegistrationToken>,
    }

    impl Drop for Session {
        fn drop(&mut self) {
            let _ = self.controls.RemoveButtonPressed(self.token);
            if let Some(token) = self.repeat_token {
                let _ = self.controls.RemoveAutoRepeatModeChangeRequested(token);
            }
            if let Some(token) = self.shuffle_token {
                let _ = self.controls.RemoveShuffleEnabledChangeRequested(token);
            }
            let _ = self.controls.SetIsEnabled(false);
        }
    }

    static KEYS: AtomicBool = AtomicBool::new(false);
    thread_local! {
        static OWNER: RefCell<Option<tauri::AppHandle>> = const { RefCell::new(None) };
    }

    unsafe extern "system" fn session_message(
        hwnd: HWND,
        message: u32,
        w: WPARAM,
        l: LPARAM,
        id: usize,
        _: usize,
    ) -> LRESULT {
        const WM_WTSSESSION_CHANGE: u32 = 0x02b1;
        const WM_NCDESTROY: u32 = 0x82;
        const LOCK: usize = 7;
        const UNLOCK: usize = 8;
        if message == WM_WTSSESSION_CHANGE && matches!(w.0, LOCK | UNLOCK) {
            OWNER.with_borrow(|owner| {
                if let Some(audio) = owner
                    .as_ref()
                    .and_then(|app| app.try_state::<AudioController>())
                {
                    let _ = audio.interrupt(Event::Locked(w.0 == LOCK));
                }
            });
        } else if message == WM_NCDESTROY {
            let _ = WTSUnRegisterSessionNotification(hwnd);
            let _ = RemoveWindowSubclass(hwnd, Some(session_message), id);
            OWNER.take();
        }
        DefSubclassProc(hwnd, message, w, l)
    }

    fn attach(hwnd: HWND, app: tauri::AppHandle) -> windows::core::Result<Session> {
        let interop: ISystemMediaTransportControlsInterop = factory::<Controls, _>()?;
        let controls: Controls = unsafe { interop.GetForWindow(hwnd)? };
        let button_app = app.clone();
        let token =
            controls.ButtonPressed(&TypedEventHandler::<Controls, Args>::new(move |_, args| {
                if !KEYS.load(Ordering::Acquire) {
                    return Ok(());
                }
                if let Some(args) = args {
                    let action = match args.Button()? {
                        Button::Play => "play",
                        Button::Pause => "pause",
                        Button::Previous => "previous",
                        Button::Next => "next",
                        _ => return Ok(()),
                    };
                    let _ = button_app.emit_to("main", "spmusic://media-key", action);
                }
                Ok(())
            }))?;
        let repeat_app = app.clone();
        let repeat_token = controls.AutoRepeatModeChangeRequested(&TypedEventHandler::<
            Controls, AutoRepeatModeChangeRequestedEventArgs,
        >::new(move |_, args| {
            if let Some(args) = args.as_ref().filter(|_| KEYS.load(Ordering::Acquire)) {
                let action = match args.RequestedAutoRepeatMode()? {
                    Repeat::None => "repeat-none",
                    Repeat::Track => "repeat-track",
                    Repeat::List => "repeat-list",
                    _ => return Ok(()),
                };
                let _ = repeat_app.emit_to("main", "spmusic://media-key", action);
            }
            Ok(())
        })).map_err(|error| tracing::warn!(%error, "SMTC repeat requests unavailable")).ok();
        let shuffle_token = controls.ShuffleEnabledChangeRequested(&TypedEventHandler::<
            Controls, ShuffleEnabledChangeRequestedEventArgs,
        >::new(move |_, args| {
            if let Some(args) = args.as_ref().filter(|_| KEYS.load(Ordering::Acquire)) {
                let action = if args.RequestedShuffleEnabled()? { "shuffle-on" } else { "shuffle-off" };
                let _ = app.emit_to("main", "spmusic://media-key", action);
            }
            Ok(())
        })).map_err(|error| tracing::warn!(%error, "SMTC shuffle requests unavailable")).ok();
        Ok(Session { controls, token, repeat_token, shuffle_token })
    }

    pub(crate) fn install(window: &tauri::WebviewWindow) {
        let Ok(handle) = window.hwnd() else { return };
        let hwnd = HWND(handle.0 as isize);
        let app = window.app_handle();
        app.manage(Notice::default());
        // Both registrations must use the thread which owns this top-level HWND.
        unsafe {
            if SetWindowSubclass(hwnd, Some(session_message), 0x53504d, 0).as_bool() {
                OWNER.set(Some(app.clone()));
                if let Err(error) = WTSRegisterSessionNotification(hwnd, 0) {
                    tracing::warn!(%error, "lock notification registration failed");
                }
            } else {
                tracing::warn!("window session hook failed");
            }
        }
        match attach(hwnd, app.clone()) {
            Ok(session) => {
                app.manage(session);
            }
            Err(error) => tracing::warn!(%error,"Windows media session unavailable"),
        }
    }

    struct Apartment;
    impl Drop for Apartment {
        fn drop(&mut self) {
            unsafe { RoUninitialize() };
        }
    }

    fn thumbnail(data: &str) -> windows::core::Result<RandomAccessStreamReference> {
        let icon = include_bytes!("../icons/128x128.png");
        let bytes = if data.len() <= 512 * 1024 {
            STANDARD
                .decode(data)
                .ok()
                .filter(|b| b.starts_with(&[0xff, 0xd8, 0xff]))
        } else {
            None
        };
        let stream = InMemoryRandomAccessStream::new()?;
        let writer = DataWriter::CreateDataWriter(&stream)?;
        writer.WriteBytes(bytes.as_deref().unwrap_or(icon))?;
        writer.StoreAsync()?.get()?;
        writer.DetachStream()?;
        stream.Seek(0)?;
        RandomAccessStreamReference::CreateFromStream(&stream)
    }

    fn update(c: &Controls, s: Snapshot) -> windows::core::Result<()> {
        let keys = s.keys && s.active;
        KEYS.store(keys, Ordering::Release);
        c.SetIsPlayEnabled(keys)?;
        c.SetIsPauseEnabled(keys)?;
        c.SetIsNextEnabled(keys)?;
        c.SetIsPreviousEnabled(keys)?;
        if let Err(error) = c.SetShuffleEnabled(s.shuffle) {
            tracing::debug!(%error, "SMTC shuffle state unavailable");
        }
        if let Err(error) = c.SetAutoRepeatMode(match s.repeat.as_deref() {
            Some("repeat-one") => Repeat::Track,
            Some("list-loop" | "repeat-all-categories") => Repeat::List,
            _ => Repeat::None,
        }) {
            tracing::debug!(%error, "SMTC repeat state unavailable");
        }
        let display = c.DisplayUpdater()?;
        display.ClearAll()?;
        if !s.active || (!keys && s.title.is_none()) {
            c.SetPlaybackStatus(MediaPlaybackStatus::Closed)?;
            c.SetIsEnabled(false)?;
            return display.Update();
        }
        c.SetIsEnabled(true)?;
        display.SetType(MediaPlaybackType::Music)?;
        let music = display.MusicProperties()?;
        if let Some(title) = s.title {
            music.SetTitle(&HSTRING::from(title))?;
            music.SetArtist(&HSTRING::from(s.artist.unwrap_or_default()))?;
            music.SetAlbumTitle(&HSTRING::from(s.album.unwrap_or_default()))?;
            if let Some(data) = s.cover {
                display.SetThumbnail(&thumbnail(&data)?)?;
            }
        } else {
            music.SetTitle(&HSTRING::from("SPMusic"))?;
        }
        display.Update()?;
        c.SetPlaybackStatus(if s.playing {
            MediaPlaybackStatus::Playing
        } else {
            MediaPlaybackStatus::Paused
        })
    }

    pub(super) fn publish(app: tauri::AppHandle, snapshot: Snapshot) -> Result<(), String> {
        unsafe { RoInitialize(RO_INIT_MULTITHREADED) }.map_err(|e| e.to_string())?;
        let _apartment = Apartment;
        let session = app.try_state::<Session>().ok_or("系统媒体会话不可用")?;
        update(&session.controls, snapshot).map_err(|e| e.to_string())
    }
}
