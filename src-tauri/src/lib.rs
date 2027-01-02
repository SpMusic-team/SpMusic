// Load Common Controls v6 before the Windows unit test harness starts.
#[cfg(all(test, windows, target_env = "msvc"))]
#[link(name = "resource", kind = "static", modifiers = "-bundle")]
extern "C" {}

pub mod ai_control;
mod app_general;
mod app_paths;
mod app_update;
mod online;
mod scrobble;
mod audio_share;
mod audio;
#[cfg(desktop)]
mod desktop_lyrics;
#[cfg(not(desktop))]
#[path = "desktop_lyrics_mobile.rs"]
mod desktop_lyrics;
mod file_deletion;
mod fonts;
#[cfg(desktop)]
mod global_shortcuts;
#[cfg(not(desktop))]
#[path = "global_shortcuts_mobile.rs"]
mod global_shortcuts;
mod library_catalog;
mod library_cover_warmup;
mod library_deletion;
mod library_folder_directories;
mod library_folders;
mod library_settings;
mod library_sources;
mod listening_history;
mod visualization_presets;
mod library_playlist_addition;
mod library_playlist_resolution;
mod library_playlists;
mod library_streams;
mod player_drag_diagnostics;
mod system_media;
mod system_tray;
#[cfg(target_os = "windows")]
mod webview_gestures;
mod webview_memory;
mod webview_memory_mode;
#[cfg(windows)]
mod webview_cover;
#[cfg(desktop)]
mod window_state;
#[cfg(not(desktop))]
#[path = "window_state_mobile.rs"]
mod window_state;

use std::sync::Once;

use app_paths::AppPaths;
use audio::{
    audio_error, current_output_info, import_configured_playlist, AudioErrorCode,
};
use audio::{
    begin_playlist_cover_window, load_cover_pixels, load_folder_thumbnail,
    load_folder_thumbnail_path, load_playlist_cover_pixels, load_playlist_cover_thumbnail_path,
    load_track_thumbnail, load_track_thumbnail_path, probe_playlist_cover,
    probe_playlist_durations, probe_playlist_track_summaries, shutdown_playlist_cover_cache,
    AudioBeginPlaylistCoverWindowInput, AudioCommandError, AudioController, AudioEmbedLyricsInput,
    AudioFolderPlaylist, AudioFolderPlaylistInput, AudioLoadAndPlayInput, AudioLoadAndPlayResult,
    AudioLoadCoverPixelsInput, AudioLoadFileInput, AudioLoadFolderThumbnailInput,
    AudioLoadPlaylistCoverPixelsInput, AudioLoadTrackThumbnailInput, AudioOpenFileInput,
    AudioOpenSourceResult, AudioOutputInfo, AudioPlayInput, AudioPlaybackState,
    AudioPlaylistCoverSource, AudioPlaylistDurationItem, AudioPlaylistTrackSummaryItem,
    AudioProbePlaylistDurationsInput, AudioProbePlaylistTrackSummariesInput, AudioSeekInput,
    AudioSetVolumeInput, AudioTrackRef, AudioTransitionPlaybackInput, CoverPixelsError,
    PlaylistThumbnailPath,
};
use global_shortcuts::{
    global_shortcuts_get_settings, global_shortcuts_set_suspended, global_shortcuts_update_settings,
};
use library_cover_warmup::{LibraryCoverWarmupInput, LibraryCoverWarmupResult};
use library_folder_directories::{DirectoryChildren, ListFolderDirectoriesInput};
use library_folders::{
    LibraryError, LibraryFolderRegistry, LibraryFolderSettings, ReplaceFoldersInput,
};
use library_playlists::LibraryPlaylistRegistry;
use tauri::{ipc::Response, Manager, State};
use tracing_subscriber::EnvFilter;
use webview_memory::WebviewMemoryCoordinator;

#[tauri::command]
fn window_show_when_ready(
    window: tauri::WebviewWindow,
    startup: State<'_, window_state::StartupWindowReveal>,
) -> Result<(), String> {
    tracing::info!(
        operation = "window.startup.ready",
        "frontend surface is ready"
    );
    startup.show_when_ready(&window).map_err(|error| {
        tracing::error!(operation = "window.startup.reveal", error = %error);
        error
    })?;
    system_tray::sync_window_visibility(window.app_handle(), true);
    Ok(())
}

#[tauri::command]
async fn audio_open_file(
    app: tauri::AppHandle,
    input: Option<AudioOpenFileInput>,
) -> Result<AudioTrackRef, AudioCommandError> {
    tracing::info!(
        command = "audio_open_file",
        filter_count = input
            .as_ref()
            .and_then(|input| input.filters.as_ref())
            .map(Vec::len),
        "Tauri command invoked",
    );
    let filters = input
        .and_then(|input| input.filters)
        .unwrap_or_else(audio::default_filters);
    let path = pick_audio_file(filters).await?;
    let result = with_audio_controller(app, move |state| {
        state.load_file(AudioLoadFileInput {
            path: path.to_string_lossy().into_owned(),
        })
    })
    .await?;
    log_track_command_result("audio_open_file", &result);
    result
}

#[tauri::command]
async fn audio_open_source(
    app: tauri::AppHandle,
) -> Result<AudioOpenSourceResult, AudioCommandError> {
    tracing::info!(command = "audio_open_source", "Tauri command invoked");
    let path = pick_audio_file(audio::source_filters()).await?;
    with_audio_controller(app, move |state| state.load_source_path(path)).await?
}

async fn pick_audio_file(
    filters: Vec<audio::AudioFileFilter>,
) -> Result<std::path::PathBuf, AudioCommandError> {
    #[cfg(desktop)]
    {
        let mut dialog = rfd::AsyncFileDialog::new();
        for filter in filters {
            if !filter.extensions.is_empty() {
                dialog = dialog.add_filter(filter.name, &filter.extensions);
            }
        }
        dialog
            .pick_file()
            .await
            .map(|file| file.path().to_owned())
            .ok_or_else(|| {
                audio_error(
                    AudioErrorCode::UserCancelled,
                    "User cancelled audio source selection",
                    true,
                )
            })
    }
    #[cfg(not(desktop))]
    {
        let _ = filters;
        Err(audio_error(
            AudioErrorCode::UnsupportedOperation,
            "移动端暂不支持桌面文件选择弹窗",
            true,
        ))
    }
}

#[derive(serde::Serialize)]
struct ImportedPlaylist {
    #[serde(flatten)]
    playlist: AudioFolderPlaylist,
    ratings: std::collections::BTreeMap<String, u8>,
}

#[tauri::command]
fn audio_import_playlist(
    encoding: Option<String>,
    allow_repeats: Option<bool>,
    registry: State<'_, LibraryPlaylistRegistry>,
    streams: State<'_, library_streams::LibraryStreamRegistry>,
    audio: State<'_, AudioController>,
) -> Result<Option<ImportedPlaylist>, AudioCommandError> {
    #[cfg(desktop)]
    {
        let Some(path) = rfd::FileDialog::new()
            .set_title("导入 M3U 播放列表")
            .add_filter("M3U 播放列表", &["m3u", "m3u8"])
            .pick_file()
        else {
            return Ok(None);
        };
        let mut ratings = std::collections::BTreeMap::new();
        let mut playlist = import_configured_playlist(&path, encoding.as_deref(), &mut ratings, allow_repeats.unwrap_or(false))?;
        let library_added_at_ms = registry
            .upsert(&playlist)
            .map_err(|error| AudioCommandError {
                code: audio::AudioErrorCode::InternalError,
                message: format!("保存播放列表失败：{}", error.message),
                recoverable: true,
            })?;
        playlist.library_added_at_ms = library_added_at_ms;
        audio.remember_playlist(&playlist);
        streams
            .import(&playlist)
            .map_err(|e| audio_error(AudioErrorCode::InternalError, e.message, true))?;
        Ok(Some(ImportedPlaylist { playlist, ratings }))
    }
    #[cfg(not(desktop))]
    {
        let _ = (encoding, allow_repeats, registry, streams, audio);
        Err(audio_error(
            AudioErrorCode::UnsupportedOperation,
            "移动端暂不支持导入本地 M3U 播放列表",
            true,
        ))
    }
}

#[tauri::command]
fn library_get_streams(
    state: State<'_, library_streams::LibraryStreamRegistry>,
) -> Result<AudioFolderPlaylist, LibraryError> {
    state.get()
}
#[tauri::command]
fn library_restore_streams(
    state: State<'_, library_streams::LibraryStreamRegistry>,
    streams: Vec<library_streams::AddStreamInput>,
) -> Result<(), LibraryError> {
    state.add_batch(streams).map(|_| ())
}
#[tauri::command]
fn library_add_stream(
    state: State<'_, library_streams::LibraryStreamRegistry>,
    input: library_streams::AddStreamInput,
) -> Result<AudioFolderPlaylist, LibraryError> {
    state.add(input)
}
#[tauri::command]
fn library_edit_stream(
    state: State<'_, library_streams::LibraryStreamRegistry>,
    previous: String,
    url: String,
) -> Result<AudioFolderPlaylist, LibraryError> {
    state.edit(previous, url)
}
#[tauri::command]
fn library_remove_streams(
    state: State<'_, library_streams::LibraryStreamRegistry>,
    input: library_streams::RemoveStreamsInput,
) -> Result<AudioFolderPlaylist, LibraryError> {
    state.remove(input)
}

#[tauri::command]
async fn audio_storage_ready(path: String) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = audio::virtual_track::physical(std::path::Path::new(&path));
        path.is_absolute() && audio::has_supported_audio_extension(path) && path.is_file()
    })
    .await
    .map_err(|error| error.to_string())
}

#[tauri::command]
async fn audio_load_file(
    app: tauri::AppHandle,
    input: AudioLoadFileInput,
) -> Result<AudioTrackRef, AudioCommandError> {
    tracing::info!(
        command = "audio_load_file",
        path = %input.path,
        "Tauri command invoked",
    );
    let result = with_audio_controller(app, move |state| state.load_file(input)).await?;
    log_track_command_result("audio_load_file", &result);
    result
}

#[tauri::command]
async fn audio_load_and_play(
    app: tauri::AppHandle,
    input: AudioLoadAndPlayInput,
) -> Result<AudioLoadAndPlayResult, AudioCommandError> {
    tracing::info!(
        command = "audio_load_and_play",
        path = %input.path,
        request_id = input.request_id,
        "Tauri command invoked",
    );
    let result = with_audio_controller(app, move |state| state.load_and_play(input)).await?;
    match &result {
        Ok(result) => tracing::info!(
            command = "audio_load_and_play",
            request_id = result.request_id,
            generation = result.generation,
            track_id = %result.track_id,
            file_name = %result.file_name,
            phase = ?result.state.phase,
            "Tauri command completed",
        ),
        Err(error) => tracing::warn!(
            command = "audio_load_and_play",
            error_code = ?error.code,
            error = %error.message,
            recoverable = error.recoverable,
            "Tauri command failed",
        ),
    }
    result
}

#[tauri::command]
async fn audio_hydrate_track(
    app: tauri::AppHandle,
    input: AudioLoadFileInput,
) -> Result<AudioTrackRef, AudioCommandError> {
    tracing::info!(
        command = "audio_hydrate_track",
        path = %input.path,
        "Tauri command invoked",
    );
    // Hydration is blocking work: it opens a decoder, and the metadata path may
    // enumerate the containing directory and fully decode folder artwork while
    // waiting on the shared cover decode slots. A plain `#[tauri::command] fn`
    // runs inline on the webview IPC thread (the window main thread on Windows),
    // so it froze the window for every track the playlist pumps through here.
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AudioController>();
        let result = state.hydrate_track(input);
        log_track_command_result("audio_hydrate_track", &result);
        result
    })
    .await
    .map_err(|error| {
        tracing::error!(
            command = "audio_hydrate_track",
            error = %error,
            "track hydration worker failed",
        );
        // The worker was cancelled or panicked, so no track result exists. This
        // is an internal backend fault rather than a property of the file, and
        // it stays recoverable so the caller may retry the same path.
        audio_error(
            AudioErrorCode::InternalError,
            "Track hydration worker failed",
            true,
        )
    })?
}

#[tauri::command]
async fn audio_probe_playlist_cover(
    state: State<'_, AppPaths>,
    input: AudioLoadFileInput,
) -> Result<AudioPlaylistCoverSource, AudioCommandError> {
    probe_playlist_cover(state.cache_dir.clone(), input).await
}

#[tauri::command]
fn audio_list_folder_tracks(
    state: State<'_, AudioController>,
    input: AudioFolderPlaylistInput,
) -> Result<AudioFolderPlaylist, AudioCommandError> {
    tracing::info!(
        command = "audio_list_folder_tracks",
        selected_path = %input.selected_path,
        "Tauri command invoked",
    );
    state.list_folder_tracks(input)
}

#[tauri::command]
fn library_get_folders(
    state: State<'_, LibraryFolderRegistry>,
) -> Result<LibraryFolderSettings, LibraryError> {
    state.get()
}

#[tauri::command]
fn library_replace_folders(
    state: State<'_, LibraryFolderRegistry>,
    input: ReplaceFoldersInput,
) -> Result<LibraryFolderSettings, LibraryError> {
    state.replace(input)
}

#[tauri::command]
async fn library_list_folder_directories(
    input: ListFolderDirectoriesInput,
) -> Result<DirectoryChildren, LibraryError> {
    tauri::async_runtime::spawn_blocking(move || {
        library_folder_directories::list_folder_directories(input)
    })
    .await
    .map_err(|error| LibraryError::directory(format!("Directory listing worker failed: {error}")))?
}

#[tauri::command]
fn library_get_playlists(
    state: State<'_, LibraryPlaylistRegistry>,
    audio: State<'_, AudioController>,
) -> Result<Vec<AudioFolderPlaylist>, LibraryError> {
    let playlists = state.get()?;
    for playlist in &playlists {
        audio.remember_playlist(playlist);
    }
    Ok(playlists)
}

#[tauri::command]
async fn library_add_playlist_tracks(
    input: library_playlist_addition::AddPlaylistTracksInput,
    app: tauri::AppHandle,
) -> Result<library_playlist_addition::AddPlaylistTracksResult, LibraryError> {
    tauri::async_runtime::spawn_blocking(move || {
        let audio = app.state::<AudioController>();
        let folders = app.state::<LibraryFolderRegistry>();
        let playlists = app.state::<LibraryPlaylistRegistry>();
        let external = library_sources::registered(&app.state::<AppPaths>(), &input.track_paths)
            .map_err(LibraryError::storage)?;
        library_playlist_addition::add_playlist_tracks(input, &audio, &folders, &playlists, external)
    })
    .await
    .map_err(|error| LibraryError::storage(format!("添加任务意外中断，请检查播放列表：{error}")))?
}

#[tauri::command]
async fn library_reorder_playlist_tracks(
    input: library_playlists::ReorderPlaylistTracksInput,
    app: tauri::AppHandle,
) -> Result<AudioFolderPlaylist, LibraryError> {
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<LibraryPlaylistRegistry>().reorder_tracks(input)
    })
    .await
    .map_err(|error| LibraryError::storage(format!("排序任务意外中断，请检查播放列表：{error}")))?
}

#[tauri::command]
async fn library_rescan_playlists(
    input: library_playlist_resolution::RescanPlaylistsInput,
    app: tauri::AppHandle,
) -> Result<library_playlist_resolution::RescanPlaylistsResult, LibraryError> {
    tauri::async_runtime::spawn_blocking(move || {
        let audio = app.state::<AudioController>();
        let folders = app.state::<LibraryFolderRegistry>();
        let playlists = app.state::<LibraryPlaylistRegistry>();
        library_playlist_resolution::rescan_playlists(input, &audio, &folders, &playlists)
    })
    .await
    .map_err(|error| LibraryError::storage(format!("播放列表重新扫描任务意外中断：{error}")))?
}

#[tauri::command]
async fn library_delete_playlists(
    input: library_playlists::DeletePlaylistsInput,
    app: tauri::AppHandle,
) -> Result<library_playlists::DeletePlaylistsResult, LibraryError> {
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<LibraryPlaylistRegistry>().delete_playlists(input)
    })
    .await
    .map_err(|error| {
        LibraryError::storage(format!(
            "播放列表删除任务意外中断，结果未知，请检查列表文件：{error}"
        ))
    })?
}

#[tauri::command]
async fn library_delete_tracks(
    input: library_deletion::DeleteTracksInput,
    app: tauri::AppHandle,
) -> Result<library_deletion::DeleteTracksResult, LibraryError> {
    tauri::async_runtime::spawn_blocking(move || {
        let audio = app.state::<AudioController>();
        let folders = app.state::<LibraryFolderRegistry>();
        let playlists = app.state::<LibraryPlaylistRegistry>();
        library_deletion::delete_tracks(input, &audio, &folders, &playlists)
    })
    .await
    .map_err(|error| {
        LibraryError::storage(format!(
            "删除任务意外中断，结果未知，请检查本地文件：{error}"
        ))
    })?
}

#[tauri::command]
fn library_select_folders() -> Result<Option<Vec<String>>, LibraryError> {
    #[cfg(desktop)]
    {
        let Some(paths) = rfd::FileDialog::new()
            .set_title("选择音乐文件夹")
            .pick_folders()
        else {
            return Ok(None);
        };
        let mut folders = Vec::with_capacity(paths.len());
        for path in paths {
            let path = path
                .canonicalize()
                .map_err(|error| LibraryError::invalid(format!("无法访问所选音乐文件夹：{error}")))?;
            if !path.is_dir() {
                return Err(LibraryError::invalid("所选路径不是文件夹"));
            }
            let normalized = path.to_string_lossy().into_owned();
            if !folders.contains(&normalized) {
                folders.push(normalized);
            }
        }
        Ok(Some(folders))
    }
    #[cfg(not(desktop))]
    {
        Err(LibraryError::invalid("移动端暂不支持桌面文件夹选择弹窗"))
    }
}

#[tauri::command]
fn library_add_folder(
    state: State<'_, LibraryFolderRegistry>,
    path: String,
) -> Result<LibraryFolderSettings, LibraryError> {
    state.add(&path)
}

#[tauri::command]
fn library_clear_folders(state: State<'_, LibraryFolderRegistry>) -> Result<(), LibraryError> {
    state.clear()?;
    library_cover_warmup::cancel();
    Ok(())
}

#[tauri::command]
async fn library_scan_folder(
    state: State<'_, AppPaths>,
    path: String,
    mut filters: Option<library_settings::Filters>,
) -> Result<AudioFolderPlaylist, AudioCommandError> {
    if let Some(options) = &mut filters {
        options.cache_dir = Some(state.cache_dir.clone());
    }
    scan_folder(path, filters).await
}

async fn scan_folder(
    path: String,
    filters: Option<library_settings::Filters>,
) -> Result<AudioFolderPlaylist, AudioCommandError> {
    scan_library_folder_in_worker(move || {
        audio::scan_library_tree(std::path::Path::new(&path), filters)
    }).await
}

async fn scan_library_folder_in_worker<F>(work: F) -> Result<AudioFolderPlaylist, AudioCommandError>
where
    F: FnOnce() -> Result<AudioFolderPlaylist, AudioCommandError> + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|error| {
            tracing::error!(
                command = "library_scan_folder",
                error = %error,
                "library folder scan worker failed",
            );
            audio_error(
                AudioErrorCode::InternalError,
                "Library folder scan worker failed",
                false,
            )
        })?
}

#[cfg(test)]
mod library_scan_tests {
    use std::{
        fs,
        sync::{mpsc, Arc, Condvar, Mutex},
        time::Duration,
    };

    use super::*;

    #[test]
    fn scan_command_keeps_folder_result_and_file_errors() {
        let root = std::env::temp_dir().join(format!(
            "spmusic-scan-command-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir(&root).unwrap();
        fs::write(root.join("song.mp3"), b"fixture").unwrap();

        let playlist = tauri::async_runtime::block_on(scan_folder(
            root.to_string_lossy().into_owned(),
            None,
        ))
        .unwrap();
        assert_eq!(playlist.tracks.len(), 1);
        assert_eq!(playlist.tracks[0].file_name, "song.mp3");

        fs::remove_dir_all(&root).unwrap();
        let error = tauri::async_runtime::block_on(scan_folder(
            root.to_string_lossy().into_owned(),
            None,
        ))
        .unwrap_err();
        assert_eq!(error.code, AudioErrorCode::FileNotFound);
        assert!(error.recoverable);
    }

    #[test]
    fn two_blocking_scans_leave_the_async_runtime_responsive() {
        let (started_tx, started_rx) = mpsc::channel();
        let release = Arc::new((Mutex::new(false), Condvar::new()));
        let mut scans = Vec::new();
        for _ in 0..2 {
            let started_tx = started_tx.clone();
            let release = Arc::clone(&release);
            scans.push(tauri::async_runtime::spawn(scan_library_folder_in_worker(
                move || {
                    started_tx.send(()).unwrap();
                    let (lock, ready) = &*release;
                    let mut released = lock.lock().unwrap();
                    while !*released {
                        released = ready.wait(released).unwrap();
                    }
                    Err(audio_error(
                        AudioErrorCode::FileNotFound,
                        "fixture error",
                        true,
                    ))
                },
            )));
        }
        let both_started = started_rx.recv_timeout(Duration::from_secs(5)).is_ok()
            && started_rx.recv_timeout(Duration::from_secs(5)).is_ok();
        let (ping_tx, ping_rx) = mpsc::channel();
        tauri::async_runtime::spawn(async move { ping_tx.send(()).unwrap() });
        let responsive = ping_rx.recv_timeout(Duration::from_secs(2)).is_ok();

        let (lock, ready) = &*release;
        *lock.lock().unwrap() = true;
        ready.notify_all();
        assert!(both_started, "both scan workers should start concurrently");
        assert!(
            responsive,
            "light async work should run while scans are blocked"
        );
        for scan in scans {
            let error = tauri::async_runtime::block_on(scan).unwrap().unwrap_err();
            assert_eq!(error.code, AudioErrorCode::FileNotFound);
            assert_eq!(error.message, "fixture error");
            assert!(error.recoverable);
        }
    }
}

#[tauri::command]
async fn library_warm_cover_thumbnails(
    state: State<'_, AppPaths>,
    input: LibraryCoverWarmupInput,
) -> Result<LibraryCoverWarmupResult, LibraryError> {
    library_cover_warmup::warm(state.cache_dir.clone(), input).await
}

#[tauri::command]
fn library_cancel_cover_warmup() {
    library_cover_warmup::cancel();
}

#[tauri::command]
async fn audio_probe_playlist_durations(
    state: State<'_, AudioController>,
    input: AudioProbePlaylistDurationsInput,
) -> Result<Vec<AudioPlaylistDurationItem>, AudioCommandError> {
    tracing::debug!(
        command = "audio_probe_playlist_durations",
        path_count = input.paths.len(),
        "Tauri command invoked",
    );
    // The process-local duration cache follows the controller lifetime; cloning
    // the `Arc` here adds no state and no disk access.
    probe_playlist_durations(input, state.duration_cache()).await
}

#[tauri::command]
async fn audio_probe_playlist_track_summaries(
    input: AudioProbePlaylistTrackSummariesInput,
) -> Result<Vec<AudioPlaylistTrackSummaryItem>, AudioCommandError> {
    tracing::info!(
        command = "audio_probe_playlist_track_summaries",
        path_count = input.paths.len(),
        "Tauri command invoked",
    );
    let result = probe_playlist_track_summaries(input).await;
    match &result {
        Ok(items) => tracing::debug!(
            command = "audio_probe_playlist_track_summaries",
            item_count = items.len(),
            error_count = items.iter().filter(|item| item.error.is_some()).count(),
            "Tauri command completed",
        ),
        Err(error) => tracing::warn!(
            command = "audio_probe_playlist_track_summaries",
            error_code = ?error.code,
            error = %error.message,
            recoverable = error.recoverable,
            "Tauri command failed",
        ),
    }
    result
}

#[tauri::command]
fn audio_embed_lyrics(
    state: State<'_, AudioController>,
    input: AudioEmbedLyricsInput,
) -> Result<AudioTrackRef, AudioCommandError> {
    tracing::info!(
        command = "audio_embed_lyrics",
        path = %input.path,
        lyric_byte_len = input.lyrics.len(),
        "Tauri command invoked",
    );
    let result = state.embed_lyrics(input);
    log_track_command_result("audio_embed_lyrics", &result);
    result
}

#[tauri::command]
async fn audio_play(
    app: tauri::AppHandle,
    input: Option<AudioPlayInput>,
) -> Result<AudioPlaybackState, AudioCommandError> {
    let epoch = audio::network::cancellation_epoch();
    tracing::info!(
        command = "audio_play",
        restart = input.as_ref().and_then(|input| input.restart),
        "Tauri command invoked",
    );
    let result =
        with_audio_controller(app, move |state| state.play_with_epoch(input, epoch)).await?;
    log_state_command_result("audio_play", &result);
    result
}

#[tauri::command]
async fn audio_pause(app: tauri::AppHandle) -> Result<AudioPlaybackState, AudioCommandError> {
    tracing::info!(command = "audio_pause", "Tauri command invoked");
    let result = with_audio_controller(app, |state| state.pause()).await?;
    log_state_command_result("audio_pause", &result);
    result
}

#[tauri::command]
async fn audio_transition_playback(
    app: tauri::AppHandle,
    input: AudioTransitionPlaybackInput,
) -> Result<AudioPlaybackState, AudioCommandError> {
    let epoch = audio::network::cancellation_epoch();
    tracing::info!(
        command = "audio_transition_playback",
        request_id = input.request_id,
        expected_track_id = %input.expected_track_id,
        target = ?input.target,
        duration_ms = input.duration_ms,
        "Tauri command invoked",
    );
    let result = with_audio_controller(app, move |state| {
        state.transition_playback_with_epoch(input, epoch)
    })
    .await?;
    log_state_command_result("audio_transition_playback", &result);
    result
}

#[tauri::command]
async fn audio_stop(app: tauri::AppHandle) -> Result<AudioPlaybackState, AudioCommandError> {
    tracing::info!(command = "audio_stop", "Tauri command invoked");
    let result = with_audio_controller(app, |state| state.stop()).await?;
    log_state_command_result("audio_stop", &result);
    result
}

#[tauri::command]
async fn audio_seek(
    app: tauri::AppHandle,
    input: AudioSeekInput,
) -> Result<AudioPlaybackState, AudioCommandError> {
    tracing::info!(
        command = "audio_seek",
        requested_ms = input.position_ms,
        "Tauri command invoked",
    );
    let result = with_audio_controller(app, move |state| state.seek(input)).await?;
    log_state_command_result("audio_seek", &result);
    result
}

#[tauri::command]
async fn audio_gapless_next(
    app: tauri::AppHandle,
    generation: u64,
    revision: u64,
    path: Option<String>,
) -> Result<(), AudioCommandError> {
    with_audio_controller(app, move |state| {
        state.gapless_next(generation, revision, path)
    })
    .await?
}

#[tauri::command]
async fn audio_set_equalizer(
    app: tauri::AppHandle,
    input: audio::dsp::Input,
) -> Result<(), AudioCommandError> {
    with_audio_controller(app, move |state| state.set_equalizer(input)).await?
}

#[tauri::command]
async fn audio_set_volume(
    app: tauri::AppHandle,
    input: AudioSetVolumeInput,
) -> Result<AudioPlaybackState, AudioCommandError> {
    tracing::info!(
        command = "audio_set_volume",
        requested_volume = input.volume,
        "Tauri command invoked",
    );
    let result = with_audio_controller(app, move |state| state.set_volume(input)).await?;
    log_state_command_result("audio_set_volume", &result);
    result
}

#[tauri::command]
async fn audio_get_state(app: tauri::AppHandle) -> Result<AudioPlaybackState, AudioCommandError> {
    tracing::debug!(command = "audio_get_state", "Tauri command invoked");
    let state = with_audio_controller(app, |state| state.get_state()).await?;
    tracing::debug!(
        command = "audio_get_state",
        phase = ?state.phase,
        position_ms = state.position_ms,
        duration_ms = state.duration_ms,
        volume = state.volume,
        "Tauri command completed",
    );
    Ok(state)
}

#[tauri::command]
async fn audio_get_current_track(
    app: tauri::AppHandle,
) -> Result<Option<AudioTrackRef>, AudioCommandError> {
    tracing::debug!(command = "audio_get_current_track", "Tauri command invoked");
    let track = with_audio_controller(app, |state| state.get_current_track()).await?;
    tracing::debug!(
        command = "audio_get_current_track",
        track_id = track
            .as_ref()
            .ok()
            .and_then(|track| track.as_ref())
            .map(|track| track.id.as_str()),
        success = track.is_ok(),
        "Tauri command completed",
    );
    track
}

/// Runtime requests wait for a reply; keep every such wait off the webview IPC
/// thread so polling cannot prevent Stop or a newer load from cancelling IO.
async fn with_audio_controller<T: Send + 'static>(
    app: tauri::AppHandle,
    action: impl FnOnce(&AudioController) -> T + Send + 'static,
) -> Result<T, AudioCommandError> {
    tauri::async_runtime::spawn_blocking(move || action(&app.state::<AudioController>()))
        .await
        .map_err(|_| audio_error(AudioErrorCode::InternalError, "音频命令工作线程异常", true))
}

#[derive(Default)]
struct VisualizationPcm(std::sync::atomic::AtomicBool);

#[tauri::command]
fn audio_visualization_pcm(state: State<'_, VisualizationPcm>, enabled: bool) {
    state.0.store(enabled, std::sync::atomic::Ordering::Relaxed);
}

#[tauri::command]
fn audio_get_output_info() -> Option<AudioOutputInfo> {
    tracing::debug!(command = "audio_get_output_info", "Tauri command invoked");
    current_output_info()
}

#[tauri::command]
async fn audio_load_cover_pixels(
    window: tauri::WebviewWindow,
    state: State<'_, AppPaths>,
    input: AudioLoadCoverPixelsInput,
    shared_buffer: Option<bool>,
) -> Result<Response, CoverPixelsError> {
    tracing::debug!(
        command = "audio_load_cover_pixels",
        path = %input.file_path,
        max_edge = input.max_edge,
        request_id = input.request_id,
        "Tauri command invoked",
    );
    let app_cache_dir = state.cache_dir.clone();
    let request_id = input.request_id;
    let response = load_cover_pixels(app_cache_dir, input).await?;
    #[cfg(windows)]
    let response = if shared_buffer == Some(true) && response.len() >= 1024 * 1024 {
        webview_cover::deliver(&window, request_id, response).await
    } else {
        response
    };
    #[cfg(not(windows))]
    let _ = (window, shared_buffer, request_id);
    tracing::debug!(
        command = "audio_load_cover_pixels",
        response_byte_len = response.len(),
        "Tauri command completed",
    );
    Ok(Response::new(response))
}

#[tauri::command]
async fn audio_load_playlist_cover_pixels(
    state: State<'_, AppPaths>,
    input: AudioLoadPlaylistCoverPixelsInput,
) -> Result<Response, CoverPixelsError> {
    tracing::debug!(
        command = "audio_load_playlist_cover_pixels",
        client_id = %input.client_id,
        path = %input.file_path,
        max_edge = input.max_edge,
        window_generation = input.window_generation,
        "Tauri command invoked",
    );
    let app_cache_dir = state.cache_dir.clone();
    let client_id = input.client_id.clone();
    let window_generation = input.window_generation;
    let response = load_playlist_cover_pixels(app_cache_dir, input).await?;
    tracing::debug!(
        command = "audio_load_playlist_cover_pixels",
        client_id,
        window_generation,
        response_byte_len = response.len(),
        "Tauri command completed",
    );
    Ok(Response::new(response))
}

#[tauri::command]
async fn audio_load_track_thumbnail(
    state: State<'_, AppPaths>,
    input: AudioLoadTrackThumbnailInput,
) -> Result<Response, CoverPixelsError> {
    let response = load_track_thumbnail(state.cache_dir.clone(), input).await?;
    Ok(Response::new(response))
}

#[tauri::command]
async fn audio_load_folder_thumbnail(
    state: State<'_, AppPaths>,
    input: AudioLoadFolderThumbnailInput,
) -> Result<Response, CoverPixelsError> {
    let response = load_folder_thumbnail(state.cache_dir.clone(), input).await?;
    Ok(Response::new(response))
}

// Playlist thumbnail *path* lane (decisions 1 and 2).
//
// These are additive commands, not parameters on the three pixel commands above.
// The pixel commands still return `Response` and are byte-for-byte unchanged,
// which is what makes the frontend's fallback structurally safe: a path-lane
// failure can always re-issue the original request.
#[tauri::command]
async fn audio_load_track_thumbnail_path(
    state: State<'_, AppPaths>,
    input: AudioLoadTrackThumbnailInput,
) -> Result<Option<PlaylistThumbnailPath>, CoverPixelsError> {
    tracing::debug!(
        command = "audio_load_track_thumbnail_path",
        path = %input.source_path,
        max_edge = input.max_edge,
        "Tauri command invoked",
    );
    load_track_thumbnail_path(state.cache_dir.clone(), input).await
}

#[tauri::command]
async fn audio_load_track_thumbnail_path_pair(
    state: State<'_, AppPaths>,
    inputs: [AudioLoadTrackThumbnailInput; 2],
) -> Result<[Result<Option<PlaylistThumbnailPath>, CoverPixelsError>; 2], String> {
    let [first, second] = inputs;
    if first.max_edge != 256 || second.max_edge != 256
        || first.client_id != second.client_id || first.window_generation != second.window_generation
    {
        return Err("Expected two tile requests from one playlist window".into());
    }
    let task = tauri::async_runtime::spawn(load_track_thumbnail_path(state.cache_dir.clone(), first));
    let other = load_track_thumbnail_path(state.cache_dir.clone(), second).await;
    Ok([task.await.map_err(|e| e.to_string())?, other])
}

const MAX_TRACK_THUMBNAIL_BATCH: usize = 28;

#[tauri::command]
async fn audio_load_track_thumbnail_path_batch(
    state: State<'_, AppPaths>,
    inputs: Vec<AudioLoadTrackThumbnailInput>,
) -> Result<Vec<Result<Option<PlaylistThumbnailPath>, CoverPixelsError>>, String> {
    if inputs.is_empty() || inputs.len() > MAX_TRACK_THUMBNAIL_BATCH {
        return Err("Expected 1..=28 tile requests in a batch".into());
    }
    let client_id = inputs[0].client_id.as_str();
    let window_generation = inputs[0].window_generation;
    if inputs.iter().any(|item| {
        item.max_edge != 256
            || item.client_id != client_id
            || item.window_generation != window_generation
    }) {
        return Err("Expected tile requests from one playlist window".into());
    }
    let mut handles = Vec::with_capacity(inputs.len());
    for input in inputs {
        let cache_dir = state.cache_dir.clone();
        handles.push(tauri::async_runtime::spawn(load_track_thumbnail_path(
            cache_dir, input,
        )));
    }
    let mut results = Vec::with_capacity(handles.len());
    for handle in handles {
        results.push(handle.await.map_err(|e| e.to_string())?);
    }
    Ok(results)
}

#[tauri::command]
async fn audio_load_folder_thumbnail_path(
    state: State<'_, AppPaths>,
    input: AudioLoadFolderThumbnailInput,
) -> Result<Option<PlaylistThumbnailPath>, CoverPixelsError> {
    tracing::debug!(
        command = "audio_load_folder_thumbnail_path",
        root_path = %input.root_path,
        directory_path = %input.directory_path,
        max_edge = input.max_edge,
        "Tauri command invoked",
    );
    load_folder_thumbnail_path(state.cache_dir.clone(), input).await
}

#[tauri::command]
async fn audio_load_playlist_cover_thumbnail_path(
    state: State<'_, AppPaths>,
    input: AudioLoadPlaylistCoverPixelsInput,
) -> Result<Option<PlaylistThumbnailPath>, CoverPixelsError> {
    tracing::debug!(
        command = "audio_load_playlist_cover_thumbnail_path",
        client_id = %input.client_id,
        path = %input.file_path,
        max_edge = input.max_edge,
        window_generation = input.window_generation,
        "Tauri command invoked",
    );
    load_playlist_cover_thumbnail_path(state.cache_dir.clone(), input).await
}

#[tauri::command]
fn audio_begin_playlist_cover_window(
    input: AudioBeginPlaylistCoverWindowInput,
) -> Result<u64, CoverPixelsError> {
    let window_generation = begin_playlist_cover_window(&input.client_id)?;
    tracing::debug!(
        command = "audio_begin_playlist_cover_window",
        client_id = %input.client_id,
        window_generation,
        "playlist cover window generation allocated",
    );
    Ok(window_generation)
}

#[tauri::command]
fn audio_playlist_decode_permit_width() -> u32 {
    audio::playlist_decode_permit_width()
}

#[tauri::command]
fn set_playlist_list_visible(
    window: tauri::WebviewWindow,
    memory: State<'_, WebviewMemoryCoordinator>,
    visible: bool,
) {
    memory.set_playlist_visible(&window, visible);
}

#[tauri::command]
fn release_idle_playlist_nodes(
    window: tauri::WebviewWindow,
    memory: State<'_, WebviewMemoryCoordinator>,
) {
    memory.release_idle_playlist_nodes(&window);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(target_os = "linux")]
    if desktop_lyrics::is_helper_process_args() {
        desktop_lyrics::run_x11_helper();
        return;
    }
    init_tracing();
    configure_linux_environment();
    tracing::info!(
        operation = "app.start",
        package_name = env!("CARGO_PKG_NAME"),
        package_version = env!("CARGO_PKG_VERSION"),
        debug_assertions = cfg!(debug_assertions),
        "starting SpMusic Tauri backend",
    );
    #[cfg(windows)]
    webview_memory_mode::configure_startup();
    #[allow(unused_mut)]
    let mut context = tauri::generate_context!();
    #[cfg(target_os = "windows")]
    let main_window_config = webview_gestures::defer_main_window(context.config_mut());
    let builder = tauri::Builder::default();
    #[cfg(desktop)]
    let builder = builder
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            system_tray::show_main_window(app);
        }))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(global_shortcuts::handle_event)
                .build(),
        )
        .on_window_event(|window, event| {
            if window.label() == "main" {
                match event {
                    tauri::WindowEvent::Focused(false) => {
                        global_shortcuts::restore_after_focus_loss(window.app_handle());
                    }
                    tauri::WindowEvent::Moved(_)
                    | tauri::WindowEvent::Resized(_)
                    | tauri::WindowEvent::ScaleFactorChanged { .. } => {
                        let app_handle = window.app_handle();
                        if let (Some(tracker), Some(webview)) = (
                            app_handle.try_state::<window_state::WindowStateTracker>(),
                            app_handle.get_webview_window("main"),
                        ) {
                            tracker.observe(&webview);
                        }
                    }
                    tauri::WindowEvent::CloseRequested { api, .. } => {
                        system_tray::handle_close_requested(window, api);
                    }
                    _ => {}
                }
            }
        });
    builder
        .invoke_handler(tauri::generate_handler![
            listening_history::listening_history_status,
            listening_history::listenbrainz::listenbrainz_status,
            listening_history::listenbrainz::listenbrainz_preview,
            listening_history::listenbrainz::listenbrainz_finish,
            listening_history::listenbrainz::sync::listenbrainz_sync,
            listening_history::listening_history_set_enabled,
            listening_history::listening_history_commit,
            listening_history::listening_history_query,
            listening_history::listening_history_clear,
            listening_history::recap::listening_recap_summary,
            listening_history::recap::listening_recap_day,
            listening_history::recap::listening_recap_cancel,
            listening_history::recap::listening_recap_release,
            audio::network::network_configure,
            online::online_artwork,
            online::online_clear_artwork,
            online::online_search_lyrics,
            scrobble::scrobble_account,
            scrobble::scrobble_submit,
            window_show_when_ready,
            app_general::app_autostart_get,
            app_general::app_autostart_set,
            app_general::app_storage_info,
            app_general::app_storage_open_dir,
            app_general::app_storage_clear_cache,
            app_update::app_update_runtime_info,
            app_update::app_update_open_releases,
            desktop_lyrics::desktop_lyrics_set_visible,
            desktop_lyrics::desktop_lyrics_set_locked,
            desktop_lyrics::desktop_lyrics_set_always_on_top,
            desktop_lyrics::desktop_lyrics_reset_position,
            desktop_lyrics::desktop_lyrics_set_width,
            desktop_lyrics::desktop_lyrics_publish_line,
            fonts::fonts_list_system,
            fonts::fonts_list_custom,
            fonts::fonts_import_custom,
            fonts::fonts_read_custom_bytes,
            fonts::fonts_delete_custom,
            fonts::fonts_restore_custom,
            system_tray::tray_icon_set,
            system_tray::tray_labels_set,
            audio_storage_ready,
            system_tray::window_close_behavior_get,
            system_tray::window_close_behavior_set,
            webview_memory_mode::get_webview_memory_mode,
            webview_memory_mode::set_webview_memory_mode,
            player_drag_diagnostics::player_drag_diagnostics_export,
            global_shortcuts_get_settings,
            global_shortcuts_update_settings,
            global_shortcuts_set_suspended,
            ai_control::ai_control_get_settings,
            ai_control::ai_control_update_settings,
            ai_control::ai_control_get_status,
            ai_control::ai_control_regenerate_token,
            ai_control::ai_control_reset_settings,
            ai_control::ai_control_get_audit_log,
            ai_control::ai_control_clear_audit_log,
            ai_control::ai_control_bridge_reply,
            audio_open_file,
            audio_open_source,
            audio_import_playlist,
            library_get_streams,
            library_add_stream,
            library_restore_streams,
            library_edit_stream,
            audio_share::audio_share,
            audio::info::audio_track_info,
            audio::info::audio_folder_pictures,
            system_media::system_media_update,
            system_media::system_media_notify,
            system_media::system_media_policy,
            audio::automatic_art::audio_clear_artwork_thumbnails,
            audio::automatic_art::audio_artwork_query,
            audio::automatic_art::audio_download_picture,
            audio::info::audio_search_pictures,
            audio::info::audio_save_tags,
            audio::info::audio_analyze_track,
            library_remove_streams,
            audio_load_file,
            audio_load_and_play,
            audio_hydrate_track,
            audio_probe_playlist_cover,
            audio_list_folder_tracks,
            library_sources::library_sources,
            library_sources::cache::library_prepare_source,
            library_get_folders,
            library_replace_folders,
            library_catalog::library_identity_rehearse,
            library_catalog::identity::library_identity_control,
            library_catalog::identity::library_identity_register,
            library_catalog::identity::relocation::library_identity_sync,
            library_catalog::identity::relocation::profiles::library_audio_profiles,
            library_catalog::identity::relocation::library_identity_ack,
            library_catalog::restore::library_identity_restore,
            library_list_folder_directories,
            library_get_playlists,
            library_delete_playlists,
            library_delete_tracks,
            library_add_playlist_tracks,
            library_reorder_playlist_tracks,
            library_rescan_playlists,
            library_select_folders,
            visualization_presets::visualization_folder,
            visualization_presets::visualization_scan,
            visualization_presets::visualization_presets,
            library_add_folder,
            library_clear_folders,
            library_scan_folder,
            library_settings::save_settings_backup,
            library_settings::save_settings_backup_bytes,
            library_settings::library_export_playlists,
            library_settings::library_folder_versions,
            library_warm_cover_thumbnails,
            library_cancel_cover_warmup,
            audio_probe_playlist_durations,
            audio_probe_playlist_track_summaries,
            audio_embed_lyrics,
            audio_play,
            audio_pause,
            audio_transition_playback,
            audio_stop,
            audio_seek,
            audio::preferences::audio_preload,
            audio::preferences::audio_preferences,
            audio::preferences::audio_output_info,
            audio::preferences::audio_probe_formats,
            audio_gapless_next,
            audio_set_equalizer,
            audio_set_volume,
            audio_get_state,
            audio_get_current_track,
            audio_get_output_info,
            audio_visualization_pcm,
            audio_load_cover_pixels,
            audio_begin_playlist_cover_window,
            audio_playlist_decode_permit_width,
            set_playlist_list_visible,
            release_idle_playlist_nodes,
            audio_load_playlist_cover_pixels,
            audio_load_track_thumbnail,
            audio_load_folder_thumbnail,
            audio_load_track_thumbnail_path,
            audio_load_track_thumbnail_path_pair,
            audio_load_track_thumbnail_path_batch,
            audio_load_folder_thumbnail_path,
            audio_load_playlist_cover_thumbnail_path,
        ])
        .setup(move |app| {
            audio::preferences::init(app.handle()).map_err(std::io::Error::other)?;
            #[cfg(target_os = "windows")]
            let pending_navigation = main_window_config
                .as_ref()
                .map(|config| webview_gestures::create_main_window(app, config))
                .transpose()?;
            let app_paths = AppPaths::prepare_for_app(app.handle())?;
            app.manage(listening_history::listenbrainz::Pending::default());
            app.manage(listening_history::History::start(
                app.path().app_local_data_dir()?.join("listening/history.sqlite3"),
            ));
            listening_history::listenbrainz::sync::start(app.handle().clone());
            tracing::info!(
                operation = "app.setup",
                config_dir = %app_paths.config_dir.display(),
                data_dir = %app_paths.data_dir.display(),
                cache_dir = %app_paths.cache_dir.display(),
                "prepared app directories",
            );
            let audio_cache_dir = app_paths.cache_dir.clone();
            #[cfg(target_os = "windows")]
            let thumbnails_dir = {
                let dir = app_paths.cache_dir.join("audio").join("thumbnails");
                if let Err(error) = std::fs::create_dir_all(&dir) {
                    tracing::warn!(
                        operation = "webview.thumbnail_virtual_host.prepare_dir",
                        dir = %dir.display(),
                        error = %error,
                        "failed to prepare thumbnail directory before virtual host mount",
                    );
                }
                dir
            };
            global_shortcuts::GlobalShortcuts::initialize(app.handle(), &app_paths.config_dir);
            system_tray::initialize(app, &app_paths.config_dir);
            app.manage(desktop_lyrics::DesktopLyricsState::initialize(
                &app_paths.config_dir,
            ));
            ai_control::initialize(app.handle(), &app_paths.config_dir, &app_paths.data_dir);
            app.manage(LibraryFolderRegistry::new(&app_paths.data_dir));
            app.manage(LibraryPlaylistRegistry::new(&app_paths.data_dir));
            app.manage(library_streams::LibraryStreamRegistry::new(
                &app_paths.data_dir,
            ));
            let (window_state_tracker, restore_mode) =
                if let Some(window) = app.get_webview_window("main") {
                    // The window is configured hidden, so its saved geometry is
                    // applied before the frontend's ready command. Capture its
                    // normal bounds before restoring either expanded mode.
                    let restore_mode = window_state::restore(&window, &app_paths.config_dir);
                    (
                        window_state::WindowStateTracker::from_window(&window),
                        restore_mode,
                    )
                } else {
                    (
                        window_state::WindowStateTracker::default(),
                        window_state::WindowMode::default(),
                    )
                };
            app.manage(window_state_tracker);
            // maximize() may briefly show and re-hide a native Windows window;
            // only restore expanded modes after the frontend reports readiness.
            app.manage(window_state::StartupWindowReveal::new(restore_mode));
            app.manage(app_paths);
            app.manage(VisualizationPcm::default());
            app.manage(AudioController::new(app.handle().clone(), audio_cache_dir));

            if let Some(window) = app.get_webview_window("main") {
                #[cfg(target_os = "android")]
                init_android_ndk_context(&window);
                #[cfg(windows)]
                system_media::install(&window);
                app.manage(WebviewMemoryCoordinator::install(&window));
            } else {
                app.manage(WebviewMemoryCoordinator::unsupported());
                tracing::warn!(
                    operation = "webview.memory_policy.install",
                    window = "main",
                    "main WebView window was not available during setup",
                );
            }

            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }
            // The frontend must not run until both its native gesture policy
            // and all command-managed startup state are ready.
            #[cfg(target_os = "windows")]
            if let Some(pending) = pending_navigation {
                webview_gestures::navigate_main_window(app, pending, &thumbnails_dir)?;
            }
            Ok(())
        })
        .build(context)
        .expect("error while building tauri application")
        .run(|app, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                desktop_lyrics::shutdown(app);
                ai_control::shutdown(app);
                global_shortcuts::shutdown(app);
                shutdown_playlist_cover_cache();
            }
        });
}

#[cfg(target_os = "linux")]
fn should_enable_webkit_skia_cpu_rendering(
    nvidia_driver_present: bool,
    has_skia_cpu_override: bool,
) -> bool {
    nvidia_driver_present && !has_skia_cpu_override
}

#[cfg(target_os = "linux")]
fn configure_linux_environment() {
    // Keep the main window on native Wayland in Wayland sessions: forcing GDK_BACKEND=x11
    // causes WebKitGTK 2.52 DMA-BUF tile corruption on NVIDIA XWayland, while disabling
    // DMA-BUF globally tanks frame rate. Desktop lyrics instead runs on demand in an
    // isolated X11 helper process so always-on-top pinning still works natively.

    // With NVIDIA's proprietary driver on Ubuntu 26.04, WebKitGTK 2.52's SkiaGPUWorker
    // threads rapidly leak sync_file FDs (~2000/min) and crash in libnvidia-eglcore.
    // Disabling DMA-BUF outright (WEBKIT_DISABLE_DMABUF_RENDERER=1) drops compositing
    // to shared memory and causes severe UI stutter during playlist scrolling and track
    // switches. Enabling Skia CPU tile painting keeps GPU DMA-BUF compositing smooth
    // while removing SkiaGPUWorker threads and drastically curbing sync_file growth.
    // Explicit user overrides (WEBKIT_SKIA_ENABLE_CPU_RENDERING / WEBKIT_DISABLE_DMABUF_RENDERER)
    // are always preserved.
    let nvidia_driver_present = std::path::Path::new("/proc/driver/nvidia/version").exists();
    let has_skia_cpu_override = std::env::var_os("WEBKIT_SKIA_ENABLE_CPU_RENDERING").is_some();
    if should_enable_webkit_skia_cpu_rendering(nvidia_driver_present, has_skia_cpu_override) {
        std::env::set_var("WEBKIT_SKIA_ENABLE_CPU_RENDERING", "1");
        tracing::info!(
            operation = "app.linux.webkit_skia_cpu",
            "enabling WebKitGTK Skia CPU tile rendering for NVIDIA driver while keeping DMA-BUF compositing"
        );
    }
}

#[cfg(all(test, target_os = "linux"))]
mod linux_env_tests {
    use super::should_enable_webkit_skia_cpu_rendering;

    #[test]
    fn enables_skia_cpu_rendering_only_on_nvidia_without_override() {
        assert!(should_enable_webkit_skia_cpu_rendering(true, false));
        assert!(!should_enable_webkit_skia_cpu_rendering(true, true));
        assert!(!should_enable_webkit_skia_cpu_rendering(false, false));
        assert!(!should_enable_webkit_skia_cpu_rendering(false, true));
    }
}

#[cfg(not(target_os = "linux"))]
fn configure_linux_environment() {}

#[cfg(target_os = "android")]
mod android_ndk_context {
    use std::sync::{Condvar, Mutex, Once, OnceLock};
    use std::time::Duration;

    static READY: OnceLock<(Mutex<bool>, Condvar)> = OnceLock::new();
    static INIT: Once = Once::new();

    fn gate() -> &'static (Mutex<bool>, Condvar) {
        READY.get_or_init(|| (Mutex::new(false), Condvar::new()))
    }

    fn mark_ready() {
        let (lock, cvar) = gate();
        if let Ok(mut ready) = lock.lock() {
            *ready = true;
            cvar.notify_all();
        }
    }

    pub(crate) fn init(window: &tauri::WebviewWindow) {
        INIT.call_once(|| {
            let result = window.with_webview(|webview| {
                webview.jni_handle().exec(|env, activity, _webview| {
                    match (env.get_java_vm(), env.new_global_ref(activity)) {
                        (Ok(vm), Ok(global_activity)) => {
                            unsafe {
                                ndk_context::initialize_android_context(
                                    vm.get_java_vm_pointer().cast(),
                                    global_activity.as_raw().cast(),
                                );
                            }
                            std::mem::forget(global_activity);
                            tracing::info!(
                                operation = "app.android.ndk_context",
                                "initialized Android ndk-context for audio backend",
                            );
                        }
                        (vm_res, act_res) => {
                            tracing::warn!(
                                operation = "app.android.ndk_context",
                                vm_err = ?vm_res.err(),
                                activity_err = ?act_res.err(),
                                "failed to initialize Android ndk-context",
                            );
                        }
                    }
                    mark_ready();
                });
            });
            if let Err(error) = result {
                tracing::warn!(
                    operation = "app.android.ndk_context",
                    error = %error,
                    "failed to schedule Android ndk-context initialization",
                );
                mark_ready();
            }
        });
    }

    pub(crate) fn wait_ready() {
        let (lock, cvar) = gate();
        if let Ok(guard) = lock.lock() {
            if !*guard {
                let _ = cvar.wait_timeout_while(guard, Duration::from_secs(10), |ready| !*ready);
            }
        }
    }
}

#[cfg(target_os = "android")]
fn init_android_ndk_context(window: &tauri::WebviewWindow) {
    android_ndk_context::init(window);
}

pub(crate) fn wait_for_android_ndk_context() {
    #[cfg(target_os = "android")]
    android_ndk_context::wait_ready();
}

fn init_tracing() {
    static INIT: Once = Once::new();

    INIT.call_once(|| {
        let env_filter =
            EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info"));
        let subscriber = tracing_subscriber::fmt()
            .with_env_filter(env_filter)
            .with_target(true)
            .compact()
            .finish();

        if tracing::subscriber::set_global_default(subscriber).is_err() {
            eprintln!("tracing subscriber was already initialized");
        } else {
            tracing::info!(
                operation = "app.tracing.init",
                "initialized tracing subscriber",
            );
        }
    });
}

fn log_track_command_result(
    command: &'static str,
    result: &Result<AudioTrackRef, AudioCommandError>,
) {
    match result {
        Ok(track) => tracing::info!(
            command,
            track_id = %track.id,
            file_name = %track.file_name,
            duration_ms = track.duration_ms,
            "Tauri command completed",
        ),
        Err(error) => tracing::warn!(
            command,
            error_code = ?error.code,
            error = %error.message,
            recoverable = error.recoverable,
            "Tauri command failed",
        ),
    }
}

fn log_state_command_result(
    command: &'static str,
    result: &Result<AudioPlaybackState, AudioCommandError>,
) {
    match result {
        Ok(state) => tracing::info!(
            command,
            phase = ?state.phase,
            generation = state.generation,
            position_ms = state.position_ms,
            duration_ms = state.duration_ms,
            volume = state.volume,
            track_id = state.current_track_id.as_deref(),
            "Tauri command completed",
        ),
        Err(error) => tracing::warn!(
            command,
            error_code = ?error.code,
            error = %error.message,
            recoverable = error.recoverable,
            "Tauri command failed",
        ),
    }
}
