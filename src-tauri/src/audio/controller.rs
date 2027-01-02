use std::{
    collections::HashSet,
    path::PathBuf,
    sync::{
        mpsc::{self, Receiver, RecvTimeoutError, Sender},
        Arc, Mutex,
    },
    thread,
    time::{Duration, Instant},
};

use tauri::{AppHandle, Emitter, Manager};

use super::{
    device::{
        current_output_device_signature, start_audio_device_watcher, AudioDeviceEvent,
        AudioDeviceWatcherHandle,
    },
    duration_cache::DurationCache,
    error::{audio_error, superseded_error, unavailable_state, AudioCommandError, AudioErrorCode},
    lyrics_cache::LyricsCache,
    playlist::load_folder_playlist,
    runtime::{
        start_track_parser, AudioRuntime, AudioRuntimeRequest, LatestLoadAndPlayIntent,
        TrackParsePurpose, TrackParseRequest,
    },
    source::{hydrate_track_ref, input_path, validate_existing_file},
    tag_writer,
    types::{
        AudioEmbedLyricsInput, AudioFolderPlaylist, AudioFolderPlaylistInput,
        AudioLoadAndPlayInput, AudioLoadAndPlayResult, AudioLoadFileInput, AudioOpenSourceResult,
        AudioPlayInput, AudioPlaybackState, AudioSeekInput, AudioSetVolumeInput,
        AudioTrackDetailsChanged, AudioTrackRef, AudioTransitionPlaybackInput,
    },
    visualization::{run_visualization_bridge, VisualizationSession},
    AUDIO_STATE_CHANGED_EVENT, AUDIO_TRACK_DETAILS_CHANGED_EVENT,
};

const OUTPUT_DEVICE_EVENT_DEBOUNCE: Duration = Duration::from_millis(350);
const OUTPUT_DEVICE_EVENT_MAX_COALESCE: Duration = Duration::from_millis(1_500);

struct PendingLoad {
    generation: u64,
    path: PathBuf,
    reply: Sender<Result<AudioTrackRef, AudioCommandError>>,
}

struct PendingLoadAndPlay {
    path: PathBuf,
    request_id: u64,
    initial_position_ms: u64,
    reply: Sender<Result<AudioLoadAndPlayResult, AudioCommandError>>,
}

#[derive(Default)]
struct LoadAndPlayQueueState {
    pending: Option<PendingLoadAndPlay>,
    wake_scheduled: bool,
}

#[derive(Default)]
struct LoadAndPlayQueue {
    latest_intent: LatestLoadAndPlayIntent,
    state: Mutex<LoadAndPlayQueueState>,
}

impl LoadAndPlayQueue {
    fn lock_state(&self) -> std::sync::MutexGuard<'_, LoadAndPlayQueueState> {
        self.state
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    fn register(&self, pending: PendingLoadAndPlay) -> Result<bool, AudioCommandError> {
        self.latest_intent.register(pending.request_id)?;

        let request_id = pending.request_id;
        let (replaced, needs_wake) = {
            let mut state = self.lock_state();
            super::network::cancel_all();
            let replaced = state.pending.replace(pending);
            let needs_wake = !state.wake_scheduled;
            if needs_wake {
                state.wake_scheduled = true;
            }
            (replaced, needs_wake)
        };

        if let Some(replaced) = replaced {
            let _ = replaced
                .reply
                .send(Err(superseded_error(replaced.request_id, request_id)));
        }
        Ok(needs_wake)
    }

    fn take_next_or_idle(&self) -> Option<PendingLoadAndPlay> {
        let mut state = self.lock_state();
        match state.pending.take() {
            Some(pending) => Some(pending),
            None => {
                state.wake_scheduled = false;
                None
            }
        }
    }

    fn fail_pending(&self, error: AudioCommandError) {
        let pending = {
            let mut state = self.lock_state();
            state.wake_scheduled = false;
            state.pending.take()
        };
        if let Some(pending) = pending {
            let _ = pending.reply.send(Err(error));
        }
    }
}

struct LoadAndPlayQueueShutdownGuard(Arc<LoadAndPlayQueue>);

impl Drop for LoadAndPlayQueueShutdownGuard {
    fn drop(&mut self) {
        self.0.fail_pending(audio_error(
            AudioErrorCode::InternalError,
            "Audio runtime stopped before processing the latest load-and-play request",
            true,
        ));
    }
}

pub struct AudioController {
    tx: Mutex<Sender<AudioRuntimeRequest>>,
    known_track_paths: Mutex<HashSet<String>>,
    file_mutation_lock: Arc<Mutex<()>>,
    // Held for the process lifetime so the parser worker keeps receiving
    // requests; the worker itself owns the receiving side.
    _parser_tx: Mutex<Sender<TrackParseRequest>>,
    cover_cache_dir: PathBuf,
    // Shared sidecar-lyrics cache: cloned into the parser worker thread and
    // invalidated after a successful `audio_embed_lyrics`.
    lyrics_cache: Arc<LyricsCache>,
    // Process-local playlist duration cache. It follows the controller
    // lifetime, holds no file handles and never writes to disk; the duration
    // command is its only reader and writer.
    duration_cache: Arc<DurationCache>,
    load_and_play_queue: Arc<LoadAndPlayQueue>,
    _device_watcher: AudioDeviceWatcherHandle,
}

impl AudioController {
    pub fn new(app_handle: AppHandle, cache_dir: PathBuf) -> Self {
        tracing::info!(
            operation = "audio.controller.start",
            "starting audio controller",
        );
        let (tx, rx) = mpsc::channel::<AudioRuntimeRequest>();
        let (device_tx, device_rx) = mpsc::channel::<AudioDeviceEvent>();
        let device_watcher = start_audio_device_watcher(device_tx, tx.clone());
        let runtime_tx = tx.clone();

        let device_app = app_handle.clone();
        thread::spawn(move || {
            run_audio_device_bridge(device_rx, runtime_tx, device_app);
        });

        let cover_cache_dir = cache_dir.join("audio");
        let runtime_cover_cache_dir = cover_cache_dir.clone();
        let lyrics_cache = Arc::new(LyricsCache::new(LyricsCache::MAX_LYRICS_CACHE_ENTRIES));
        let parser_lyrics_cache = Arc::clone(&lyrics_cache);
        let duration_cache = Arc::new(DurationCache::new());
        let (parser_tx, parser_rx) = mpsc::channel::<TrackParseRequest>();
        let parser_runtime_tx = tx.clone();
        let parser_cover_cache_dir = runtime_cover_cache_dir.clone();
        let parser_app_handle = app_handle.clone();
        let stream_metadata_cache = Arc::new(move |url: &str, discovered: Option<&str>| {
            let Some(registry) =
                parser_app_handle.try_state::<crate::library_streams::LibraryStreamRegistry>()
            else {
                return None;
            };
            match registry.remember_station_name(url, discovered) {
                Ok(cached) => cached,
                Err(error) => {
                    tracing::warn!(operation = "audio.stream.station_cache", error = %error.message, "station metadata could not be saved; playback remains available");
                    None
                }
            }
        });
        // start_track_parser spawns the worker thread itself; dropping the
        // returned join handle detaches it for the process lifetime.
        let _parser_handle = start_track_parser(
            parser_rx,
            parser_runtime_tx,
            parser_cover_cache_dir,
            parser_lyrics_cache,
            stream_metadata_cache,
        );

        let runtime_parser_tx = parser_tx.clone();
        let (visualization_tx, visualization_rx) = mpsc::sync_channel(2);
        let visualization_session = Arc::new(VisualizationSession::default());
        let bridge_session = Arc::clone(&visualization_session);
        let bridge_app_handle = app_handle.clone();
        thread::spawn(move || {
            run_visualization_bridge(bridge_app_handle, visualization_rx, bridge_session);
        });
        let load_and_play_queue = Arc::new(LoadAndPlayQueue::default());
        let runtime_load_and_play_queue = Arc::clone(&load_and_play_queue);
        let file_mutation_lock = Arc::new(Mutex::new(()));
        let runtime_file_mutation_lock = Arc::clone(&file_mutation_lock);
        let runtime_lyrics_cache = Arc::clone(&lyrics_cache);

        thread::spawn(move || {
            crate::wait_for_android_ndk_context();
            tracing::info!(
                operation = "audio.controller.runtime_thread",
                "started audio runtime thread",
            );
            let mut runtime = AudioRuntime::default();
            let mut interruptions = super::interruption::Interruptions::default();
            runtime.set_visualization(visualization_tx, visualization_session);
            let mut pending_load: Option<PendingLoad> = None;
            let _load_and_play_shutdown_guard =
                LoadAndPlayQueueShutdownGuard(Arc::clone(&runtime_load_and_play_queue));

            loop {
                let request = if runtime.has_transport_transition() {
                    match rx.recv_timeout(super::runtime::TRANSPORT_TRANSITION_TICK) {
                        Ok(request) => request,
                        Err(RecvTimeoutError::Timeout) => {
                            if runtime.advance_transport_transition(Instant::now()) {
                                emit_state_changed(&app_handle, runtime.get_state());
                            }
                            continue;
                        }
                        Err(RecvTimeoutError::Disconnected) => break,
                    }
                } else {
                    match rx.recv() {
                        Ok(request) => request,
                        Err(_) => break,
                    }
                };
                if matches!(&request, AudioRuntimeRequest::Play { .. } | AudioRuntimeRequest::Pause { .. }
                    | AudioRuntimeRequest::TransitionPlayback { .. } | AudioRuntimeRequest::Stop { .. }
                    | AudioRuntimeRequest::LoadFile { .. }) {
                    interruptions.cancel_resume();
                }
                match request {
                    AudioRuntimeRequest::Interrupt(event) => {
                        if interruptions.handle(event, &mut runtime) {
                            emit_state_changed(&app_handle, runtime.get_state());
                        }
                    }
                    #[cfg(windows)]
                    AudioRuntimeRequest::EndpointsChanged { previous, current, route } => {
                        use super::device::EndpointKind;
                        use super::interruption::Event;
                        let disconnected = runtime.selected_endpoint().and_then(|name| {
                            previous.active.iter().find(|endpoint| {
                                if name.is_empty() {
                                    previous.default_id.as_deref() == Some(&endpoint.id)
                                } else {
                                    endpoint.name == name
                                }
                            })
                        }).is_some_and(|endpoint| {
                            endpoint.kind != EndpointKind::Other
                                && !current.active.iter().any(|active| active.id == endpoint.id)
                        });
                        if disconnected {
                            interruptions.handle(Event::DeviceDisconnected, &mut runtime);
                        }
                        let connected = |kind| current.active.iter().any(|endpoint| {
                            endpoint.kind == kind
                                && !previous.active.iter().any(|old| old.id == endpoint.id)
                        });
                        let selected_connection = |name: &str, kind| {
                            current.active.iter().any(|endpoint| {
                                endpoint.kind == kind
                                    && if name.is_empty() {
                                        current.default_id.as_deref() == Some(&endpoint.id)
                                    } else {
                                        endpoint.name == name
                                    }
                                    && !previous.active.iter().any(|old| old.id == endpoint.id)
                            })
                        };
                        if connected(EndpointKind::Usb) {
                            interruptions.handle(Event::DevicesConnected {
                                wired: false, bluetooth: false, usb: true,
                            }, &mut runtime);
                        }
                        if disconnected || route.is_some() {
                            runtime.handle_output_device_interruption();
                            runtime.handle_output_device_change(route.unwrap_or_else(current_output_device_signature));
                        }
                        let selected = runtime.selected_endpoint();
                        let wired = selected.is_some_and(|name| selected_connection(name, EndpointKind::Wired));
                        let bluetooth = selected.is_some_and(|name| selected_connection(name, EndpointKind::Bluetooth));
                        interruptions.handle(Event::DevicesConnected {
                            wired,
                            bluetooth,
                            usb: false,
                        }, &mut runtime);
                        emit_state_changed(&app_handle, runtime.get_state());
                    }
                    AudioRuntimeRequest::LoadFile { path, reply } => {
                        tracing::info!(
                            operation = "audio.load_file",
                            path = %path.display(),
                            "runtime load request received",
                        );
                        if let Some(previous) = pending_load.take() {
                            tracing::info!(
                                operation = "audio.load_file.superseded",
                                previous_path = %previous.path.display(),
                                "superseding previous in-flight load",
                            );
                            let superseded_error = audio_error(
                                AudioErrorCode::InternalError,
                                format!(
                                    "Audio load superseded by a newer request: {}",
                                    previous.path.display()
                                ),
                                true,
                            );
                            let _ = previous.reply.send(Err(superseded_error));
                        }
                        let generation = runtime.start_load(&path);
                        pending_load = Some(PendingLoad {
                            generation,
                            path: path.clone(),
                            reply,
                        });
                        emit_state_changed(&app_handle, runtime.get_state());
                        if let Err(error) = runtime_parser_tx.send(TrackParseRequest {
                            generation,
                            path,
                            purpose: TrackParsePurpose::LegacyLoad,
                        }) {
                            tracing::error!(
                                operation = "audio.load_file",
                                error = %error,
                                "track parser channel is unavailable",
                            );
                            if let Some(pending) = pending_load.take() {
                                let parser_error = audio_error(
                                    AudioErrorCode::InternalError,
                                    "Audio parser is unavailable",
                                    true,
                                );
                                runtime.complete_load(
                                    pending.generation,
                                    pending.path.clone(),
                                    &Err(parser_error.clone()),
                                );
                                let _ = pending.reply.send(Err(parser_error));
                            }
                            emit_state_changed(&app_handle, runtime.get_state());
                        }
                    }
                    AudioRuntimeRequest::ProcessLatestLoadAndPlay => {
                        while let Some(pending) = runtime_load_and_play_queue.take_next_or_idle() {
                            let PendingLoadAndPlay {
                                path,
                                request_id,
                                initial_position_ms,
                                reply,
                            } = pending;
                            if let Some(previous) = pending_load.take() {
                                let superseded_error = audio_error(
                                    AudioErrorCode::InternalError,
                                    format!(
                                        "Audio load superseded by a newer request: {}",
                                        previous.path.display()
                                    ),
                                    true,
                                );
                                let _ = previous.reply.send(Err(superseded_error));
                            }

                            let result = runtime.load_and_play(
                                path.clone(),
                                request_id,
                                initial_position_ms,
                                &runtime_load_and_play_queue.latest_intent,
                            );
                            let superseded = result
                                .as_ref()
                                .is_err_and(|error| error.code == AudioErrorCode::Superseded);
                            if !superseded {
                                let _ = runtime_load_and_play_queue.latest_intent.commit_if_latest(
                                    request_id,
                                    || {
                                        let state = match &result {
                                            Ok(result) => result.state.clone(),
                                            Err(_) => runtime.get_state(),
                                        };
                                        emit_state_changed(&app_handle, state);

                                        if let Ok(result) = &result {
                                            let generation = result.generation;
                                            let track_id = result.track_id.clone();
                                            let details_request = TrackParseRequest {
                                                generation,
                                                path: path.clone(),
                                                purpose: TrackParsePurpose::Details {
                                                    request_id,
                                                    track_id: track_id.clone(),
                                                    station_name: runtime
                                                        .get_current_track()
                                                        .and_then(|track| track.station_name),
                                                },
                                            };
                                            tracing::info!(
                                                operation = "audio.track_details.begin",
                                                request_id,
                                                generation,
                                                track_id = %track_id,
                                                path = %path.display(),
                                                "audio track details hydration started",
                                            );
                                            if let Some(transfer) = crate::library_sources::progressive::active(&path) {
                                                let parser = runtime_parser_tx.clone();
                                                tauri::async_runtime::spawn_blocking(move || {
                                                    transfer.wait();
                                                    let _ = parser.send(details_request);
                                                });
                                            } else if runtime_parser_tx.send(details_request).is_err() {
                                                let error = audio_error(
                                                    AudioErrorCode::InternalError,
                                                    "Audio parser is unavailable",
                                                    true,
                                                );
                                                if runtime.apply_track_details(
                                                    generation,
                                                    &track_id,
                                                    &Err(error.clone()),
                                                ) {
                                                    emit_track_details_changed(
                                                        &app_handle,
                                                        AudioTrackDetailsChanged::Error {
                                                            request_id,
                                                            generation,
                                                            track_id,
                                                            error,
                                                        },
                                                    );
                                                }
                                            }
                                        }
                                    },
                                );
                            }
                            let _ = reply.send(result);
                        }
                    }
                    AudioRuntimeRequest::TrackParsed {
                        generation,
                        path,
                        result,
                    } => {
                        let started_at = Instant::now();
                        let result = *result;
                        let is_current = pending_load
                            .as_ref()
                            .is_some_and(|pending| pending.generation == generation);
                        if is_current {
                            let applied = runtime.complete_load(generation, path, &result);
                            if !applied {
                                tracing::warn!(
                                    operation = "audio.track_parsed",
                                    generation,
                                    "runtime rejected parse result despite matching pending load",
                                );
                            }
                            let state = runtime.get_state();
                            log_track_result("audio.load_file", started_at, &result);
                            if let Some(pending) = pending_load.take() {
                                let _ = pending.reply.send(result);
                            }
                            emit_state_changed(&app_handle, state);
                        } else {
                            tracing::debug!(
                                operation = "audio.track_parsed",
                                generation,
                                "ignored stale track parse result",
                            );
                        }
                    }
                    AudioRuntimeRequest::TrackDetailsHydrated {
                        request_id,
                        generation,
                        track_id,
                        result,
                    } => {
                        let result = *result;
                        let applied = runtime_load_and_play_queue
                            .latest_intent
                            .commit_if_latest(request_id, || {
                                if !runtime.apply_track_details(generation, &track_id, &result) {
                                    return false;
                                }
                                let event = match result {
                                    Ok(track) => AudioTrackDetailsChanged::Ready {
                                        request_id,
                                        generation,
                                        track: runtime.get_current_track().unwrap_or(track),
                                    },
                                    Err(error) => AudioTrackDetailsChanged::Error {
                                        request_id,
                                        generation,
                                        track_id: track_id.clone(),
                                        error,
                                    },
                                };
                                emit_track_details_changed(&app_handle, event);
                                true
                            })
                            .unwrap_or(false);
                        if !applied {
                            tracing::info!(
                                operation = "audio.track_details.end",
                                request_id,
                                generation,
                                track_id = %track_id,
                                status = "stale_suppressed",
                                "audio track details hydration completed without emission",
                            );
                        }
                    }
                    AudioRuntimeRequest::Play {
                        input,
                        reply,
                        network_epoch,
                    } => {
                        tracing::info!(
                            operation = "audio.play",
                            restart = input.as_ref().and_then(|value| value.restart),
                            "runtime play request received",
                        );
                        dispatch_state_request(
                            &app_handle,
                            &mut runtime,
                            "audio.play",
                            reply,
                            |runtime| {
                                runtime.set_network_intent(network_epoch)?;
                                runtime.play(input)
                            },
                        );
                    }
                    AudioRuntimeRequest::Pause { reply } => {
                        tracing::info!(operation = "audio.pause", "runtime pause request received");
                        dispatch_state_request(
                            &app_handle,
                            &mut runtime,
                            "audio.pause",
                            reply,
                            AudioRuntime::pause,
                        );
                    }
                    AudioRuntimeRequest::TransitionPlayback {
                        input,
                        reply,
                        network_epoch,
                    } => {
                        tracing::info!(
                            operation = "audio.transition_playback",
                            request_id = input.request_id,
                            expected_track_id = %input.expected_track_id,
                            target = ?input.target,
                            duration_ms = input.duration_ms,
                            "runtime playback transition request received",
                        );
                        dispatch_state_request(
                            &app_handle,
                            &mut runtime,
                            "audio.transition_playback",
                            reply,
                            |runtime| {
                                runtime.set_network_intent(network_epoch)?;
                                runtime.transition_playback(input)
                            },
                        );
                    }
                    AudioRuntimeRequest::Stop { reply } => {
                        tracing::info!(operation = "audio.stop", "runtime stop request received");
                        dispatch_state_request(
                            &app_handle,
                            &mut runtime,
                            "audio.stop",
                            reply,
                            AudioRuntime::stop,
                        );
                    }
                    AudioRuntimeRequest::DeleteFiles { paths, reply } => {
                        let pending_matches = pending_load.as_ref().is_some_and(|pending| {
                            paths.iter().any(|(_, path)| {
                                crate::file_deletion::path_key(&pending.path.to_string_lossy())
                                    == crate::file_deletion::path_key(&path.to_string_lossy())
                            })
                        });
                        if pending_matches {
                            if let Some(pending) = pending_load.take() {
                                let _ = pending.reply.send(Err(audio_error(
                                    AudioErrorCode::Superseded,
                                    "Audio load cancelled for file deletion",
                                    true,
                                )));
                            }
                        }
                        let unloaded = runtime.unload_for_deletion(&paths, pending_matches);
                        let _guard = runtime_file_mutation_lock
                            .lock()
                            .unwrap_or_else(|poison| poison.into_inner());
                        let mut removed = Vec::new();
                        let mut failures = Vec::new();
                        for (source, path) in paths {
                            match crate::file_deletion::recycle_file(&path) {
                                Ok(()) => {
                                    runtime_lyrics_cache.invalidate(&path);
                                    removed.push(source);
                                }
                                Err(error) => {
                                    failures.push(crate::file_deletion::DeleteFailure::new(
                                        &source,
                                        "TRASH_FAILED",
                                        error,
                                    ))
                                }
                            }
                        }
                        let state = runtime.get_state();
                        if unloaded {
                            emit_state_changed(&app_handle, state.clone());
                        }
                        let _ = reply.send((removed, failures, state));
                    }
                    AudioRuntimeRequest::Seek { input, reply } => {
                        tracing::info!(
                            operation = "audio.seek",
                            requested_ms = input.position_ms,
                            "runtime seek request received",
                        );
                        dispatch_state_request(
                            &app_handle,
                            &mut runtime,
                            "audio.seek",
                            reply,
                            |runtime| runtime.seek(input),
                        );
                    }
                    AudioRuntimeRequest::Gapless { generation, reply } => {
                        let _ = reply.send(runtime.gapless_target(generation));
                    }
                    AudioRuntimeRequest::SetEqualizer { input, reply } => {
                        let result = runtime.set_equalizer(*input);
                        if matches!(result, Ok(true)) {
                            emit_state_changed(&app_handle, runtime.get_state());
                        }
                        let _ = reply.send(result.map(|_| ()));
                    }
                    AudioRuntimeRequest::SetVolume { input, reply } => {
                        tracing::info!(
                            operation = "audio.set_volume",
                            requested_volume = input.volume,
                            "runtime volume request received",
                        );
                        dispatch_state_request(
                            &app_handle,
                            &mut runtime,
                            "audio.set_volume",
                            reply,
                            |runtime| runtime.set_volume(input),
                        );
                    }
                    AudioRuntimeRequest::GetState { reply } => {
                        tracing::debug!(operation = "audio.get_state", "runtime state requested");
                        let state = runtime.get_state();
                        if let Some((request_id, generation, track)) = runtime.refresh_stream_artist() {
                            emit_track_details_changed(&app_handle, AudioTrackDetailsChanged::Ready {
                                request_id, generation, track,
                            });
                        }
                        let _ = reply.send(state);
                    }
                    AudioRuntimeRequest::GetCurrentTrack { reply } => {
                        tracing::debug!(
                            operation = "audio.get_current_track",
                            "runtime current track requested",
                        );
                        if let Some((request_id, generation, track)) = runtime.refresh_stream_artist() {
                            emit_track_details_changed(&app_handle, AudioTrackDetailsChanged::Ready {
                                request_id, generation, track,
                            });
                        }
                        let _ = reply.send(runtime.get_current_track());
                    }
                    AudioRuntimeRequest::OutputDeviceInterrupted => {
                        let started_at = Instant::now();
                        let state = runtime.handle_output_device_interruption();
                        tracing::info!(
                            operation = "audio.device.output_interrupted",
                            elapsed_ms = started_at.elapsed().as_millis() as u64,
                            phase = ?state.phase,
                            position_ms = state.position_ms,
                            "handled output device interruption",
                        );
                        emit_state_changed(&app_handle, state);
                    }
                    AudioRuntimeRequest::OutputDeviceChanged { signature } => {
                        let started_at = Instant::now();
                        let state = runtime.handle_output_device_change(signature);
                        tracing::info!(
                            operation = "audio.device.output_changed",
                            elapsed_ms = started_at.elapsed().as_millis() as u64,
                            phase = ?state.phase,
                            position_ms = state.position_ms,
                            "handled output device change",
                        );
                        emit_state_changed(&app_handle, state);
                    }
                }
            }
            tracing::info!(
                operation = "audio.controller.runtime_thread",
                "audio runtime thread stopped",
            );
        });

        Self {
            tx: Mutex::new(tx),
            known_track_paths: Mutex::new(HashSet::new()),
            file_mutation_lock,
            _parser_tx: Mutex::new(parser_tx),
            cover_cache_dir,
            lyrics_cache,
            duration_cache,
            load_and_play_queue,
            _device_watcher: device_watcher,
        }
    }

    /// Shared handle to the process-local playlist duration cache.
    ///
    /// The Tauri duration command clones this `Arc`, so the cache lives exactly
    /// as long as the controller and is dropped with it.
    pub(crate) fn duration_cache(&self) -> Arc<DurationCache> {
        Arc::clone(&self.duration_cache)
    }

    pub(crate) fn lock_tag_write(&self) -> std::sync::MutexGuard<'_, ()> {
        self.file_mutation_lock.lock().unwrap_or_else(|p| p.into_inner())
    }

    pub(crate) fn known_track_paths(&self) -> Vec<String> {
        self.known_track_paths
            .lock()
            .unwrap_or_else(|poison| poison.into_inner())
            .iter()
            .cloned()
            .collect()
    }

    pub(crate) fn remember_playlist(&self, playlist: &AudioFolderPlaylist) {
        let mut known = self
            .known_track_paths
            .lock()
            .unwrap_or_else(|poison| poison.into_inner());
        known.extend(
            playlist
                .tracks
                .iter()
                .map(|track| track.source_path.clone()),
        );
    }

    pub(crate) fn delete_files(
        &self,
        paths: Vec<(String, PathBuf)>,
    ) -> Result<
        (
            Vec<String>,
            Vec<crate::file_deletion::DeleteFailure>,
            AudioPlaybackState,
        ),
        AudioCommandError,
    > {
        let (reply, rx) = mpsc::channel();
        self.send(AudioRuntimeRequest::DeleteFiles { paths, reply })?;
        rx.recv().map_err(|_| {
            audio_error(
                AudioErrorCode::InternalError,
                "Audio runtime did not return deletion result",
                true,
            )
        })
    }

    pub(crate) fn load_source_path(
        &self,
        path: PathBuf,
    ) -> Result<AudioOpenSourceResult, AudioCommandError> {
        if path
            .extension()
            .and_then(|extension| extension.to_str())
            .is_some_and(|extension| {
                extension.eq_ignore_ascii_case("m3u8") || extension.eq_ignore_ascii_case("m3u")
            })
        {
            return load_folder_playlist(&path).map(|playlist| {
                self.remember_playlist(&playlist);
                AudioOpenSourceResult::Playlist { playlist }
            });
        }

        self.load_file_path(path)
            .map(|track| AudioOpenSourceResult::Track {
                track: Box::new(track),
            })
    }

    pub fn load_file(&self, input: AudioLoadFileInput) -> Result<AudioTrackRef, AudioCommandError> {
        tracing::info!(
            operation = "audio.load_file_command",
            path = %input.path,
            "load file command received",
        );
        self.load_file_path(input_path(&input.path)?)
    }

    pub fn hydrate_track(
        &self,
        input: AudioLoadFileInput,
    ) -> Result<AudioTrackRef, AudioCommandError> {
        tracing::info!(
            operation = "audio.hydrate_track_command",
            path = %input.path,
            "hydrate track command received",
        );
        hydrate_track_ref(
            &input_path(&input.path)?,
            Some(&self.cover_cache_dir),
            Some(&self.lyrics_cache),
        )
    }

    pub fn load_and_play(
        &self,
        input: AudioLoadAndPlayInput,
    ) -> Result<AudioLoadAndPlayResult, AudioCommandError> {
        let path = input_path(&input.path)?;
        let (reply, rx) = mpsc::channel();
        let needs_wake = self.load_and_play_queue.register(PendingLoadAndPlay {
            path,
            request_id: input.request_id,
            initial_position_ms: input.initial_position_ms.unwrap_or(0),
            reply,
        })?;
        if needs_wake {
            if let Err(error) = self.send(AudioRuntimeRequest::ProcessLatestLoadAndPlay) {
                self.load_and_play_queue.fail_pending(error);
            }
        }
        let result = rx.recv().map_err(|_| {
            audio_error(
                AudioErrorCode::InternalError,
                "Audio runtime did not return load-and-play result",
                true,
            )
        })?;
        if result.is_ok() {
            let known_path = std::path::Path::new(&input.path)
                .canonicalize()
                .unwrap_or_else(|_| PathBuf::from(&input.path));
            self.known_track_paths
                .lock()
                .unwrap_or_else(|poison| poison.into_inner())
                .insert(known_path.to_string_lossy().into_owned());
        }
        result
    }

    pub fn list_folder_tracks(
        &self,
        input: AudioFolderPlaylistInput,
    ) -> Result<AudioFolderPlaylist, AudioCommandError> {
        tracing::info!(
            operation = "audio.list_folder_tracks_command",
            selected_path = %input.selected_path,
            "folder playlist command received",
        );
        let playlist = load_folder_playlist(&input_path(&input.selected_path)?)?;
        self.remember_playlist(&playlist);
        Ok(playlist)
    }

    /// Explicitly embeds `lyrics` into the audio file's primary tag — the
    /// single production lyrics write entry point (via `tag_writer::embed_lyrics`).
    /// Runs synchronously on the command thread and never enters the runtime
    /// state machine. On success the lyrics cache is invalidated and the
    /// track is re-hydrated so the returned `AudioTrackRef` carries the new
    /// embedded lyrics.
    pub fn embed_lyrics(
        &self,
        input: AudioEmbedLyricsInput,
    ) -> Result<AudioTrackRef, AudioCommandError> {
        let _guard = self
            .file_mutation_lock
            .lock()
            .unwrap_or_else(|poison| poison.into_inner());
        let path = input_path(&input.path)?;
        validate_existing_file(&path)?;
        // Mirror `safe_update_tag`'s own path requirements up front so they
        // surface as a stable INVALID_PATH instead of an unmapped message.
        if path.parent().is_none() || path.extension().is_none() {
            tracing::warn!(
                operation = "audio.lyrics.embed",
                path = %path.display(),
                "audio path has no parent directory or extension",
            );
            return Err(audio_error(
                AudioErrorCode::InvalidPath,
                "Audio path has no parent directory or extension",
                true,
            ));
        }

        let started_at = Instant::now();
        let result = tag_writer::embed_lyrics(&path, &input.lyrics)
            .map_err(|message| map_embed_lyrics_error(&message));

        match &result {
            Ok(()) => {
                tracing::info!(
                    operation = "audio.lyrics.embed",
                    path = %path.display(),
                    lyric_byte_len = input.lyrics.len(),
                    elapsed_ms = started_at.elapsed().as_millis() as u64,
                    "lyrics embedded into audio file",
                );
                // Only invalidate after a successful, transactional write.
                self.lyrics_cache.invalidate(&path);
            }
            Err(error) => {
                tracing::warn!(
                    operation = "audio.lyrics.embed",
                    path = %path.display(),
                    error_code = ?error.code,
                    recoverable = error.recoverable,
                    error = %error.message,
                    elapsed_ms = started_at.elapsed().as_millis() as u64,
                    "lyrics embedding failed",
                );
            }
        }

        result?;
        hydrate_track_ref(&path, Some(&self.cover_cache_dir), Some(&self.lyrics_cache))
    }

    pub(crate) fn play_with_epoch(
        &self,
        input: Option<AudioPlayInput>,
        network_epoch: u64,
    ) -> Result<AudioPlaybackState, AudioCommandError> {
        self.request_state("audio.controller.play_round_trip", |reply| {
            AudioRuntimeRequest::Play {
                input,
                reply,
                network_epoch,
            }
        })
    }

    pub fn pause(&self) -> Result<AudioPlaybackState, AudioCommandError> {
        self.request_state("audio.controller.pause_round_trip", |reply| {
            AudioRuntimeRequest::Pause { reply }
        })
    }

    pub(crate) fn transition_playback_with_epoch(
        &self,
        input: AudioTransitionPlaybackInput,
        network_epoch: u64,
    ) -> Result<AudioPlaybackState, AudioCommandError> {
        self.request_state("audio.controller.transition_playback_round_trip", |reply| {
            AudioRuntimeRequest::TransitionPlayback {
                input,
                reply,
                network_epoch,
            }
        })
    }

    pub fn stop(&self) -> Result<AudioPlaybackState, AudioCommandError> {
        self.load_and_play_queue.latest_intent.cancel();
        super::network::cancel_all();
        self.request_state("audio.controller.stop_round_trip", |reply| {
            AudioRuntimeRequest::Stop { reply }
        })
    }

    pub fn seek(&self, input: AudioSeekInput) -> Result<AudioPlaybackState, AudioCommandError> {
        self.request_state("audio.controller.seek_round_trip", |reply| {
            AudioRuntimeRequest::Seek { input, reply }
        })
    }

    pub(crate) fn gapless_next(
        &self,
        generation: u64,
        revision: u64,
        path: Option<String>,
    ) -> Result<(), AudioCommandError> {
        let (reply, rx) = mpsc::channel();
        self.send(AudioRuntimeRequest::Gapless { generation, reply })?;
        let Some((target, prefs)) = rx
            .recv()
            .map_err(|_| audio_error(AudioErrorCode::InternalError, "播放线程不可用", true))?
        else {
            return Ok(());
        };
        target.schedule(revision, None);
        if let Some(path) = path {
            let path = std::path::Path::new(&path);
            super::source::validate_existing_file(path)?;
            let path = path
                .canonicalize()
                .map_err(|e| audio_error(AudioErrorCode::UnreadableFile, e.to_string(), true))?;
            match super::render::Clip::open(&path, std::time::Duration::ZERO, &prefs) {
                Ok(clip) => target.schedule(revision, Some(clip)),
                Err(e) => super::preferences::record(format!("下一首无法连续输出：{e}")),
            }
        }
        Ok(())
    }

    pub(crate) fn set_equalizer(&self, input: super::dsp::Input) -> Result<(), AudioCommandError> {
        let (reply, rx) = mpsc::channel();
        self.send(AudioRuntimeRequest::SetEqualizer { input: Box::new(input), reply })?;
        rx.recv().map_err(|_| audio_error(AudioErrorCode::InternalError, "音效线程不可用", true))?
    }

    pub(crate) fn interrupt(&self, event: super::interruption::Event) -> Result<(), AudioCommandError> {
        self.send(AudioRuntimeRequest::Interrupt(event))
    }

    pub fn set_volume(
        &self,
        input: AudioSetVolumeInput,
    ) -> Result<AudioPlaybackState, AudioCommandError> {
        self.request_state("audio.controller.set_volume_round_trip", |reply| {
            AudioRuntimeRequest::SetVolume { input, reply }
        })
    }

    pub fn get_state(&self) -> AudioPlaybackState {
        let (reply, rx) = mpsc::channel();
        if self.send(AudioRuntimeRequest::GetState { reply }).is_err() {
            return unavailable_state("Audio runtime is unavailable");
        }
        rx.recv()
            .unwrap_or_else(|_| unavailable_state("Audio runtime did not return state"))
    }

    pub fn get_current_track(&self) -> Result<Option<AudioTrackRef>, AudioCommandError> {
        let (reply, rx) = mpsc::channel();
        self.send(AudioRuntimeRequest::GetCurrentTrack { reply })?;
        rx.recv().map_err(|_| {
            tracing::warn!(
                operation = "audio.controller.get_current_track",
                "audio runtime did not return current track",
            );
            audio_error(
                AudioErrorCode::InternalError,
                "Audio runtime did not return current track",
                true,
            )
        })
    }

    fn load_file_path(&self, path: PathBuf) -> Result<AudioTrackRef, AudioCommandError> {
        self.load_and_play_queue.latest_intent.cancel();
        super::network::cancel_all();
        let (reply, rx) = mpsc::channel();
        self.send(AudioRuntimeRequest::LoadFile { path, reply })?;
        let result = self.recv_track(rx)?;
        self.known_track_paths
            .lock()
            .unwrap_or_else(|poison| poison.into_inner())
            .insert(result.source_path.clone());
        Ok(result)
    }

    fn send(&self, request: AudioRuntimeRequest) -> Result<(), AudioCommandError> {
        let tx = self.tx.lock().map_err(|_| {
            tracing::warn!(
                operation = "audio.controller.send",
                "audio controller mutex is poisoned",
            );
            audio_error(
                AudioErrorCode::InternalError,
                "Audio controller mutex is poisoned",
                true,
            )
        })?;
        tx.send(request).map_err(|_| {
            tracing::warn!(
                operation = "audio.controller.send",
                "audio runtime channel is unavailable",
            );
            audio_error(
                AudioErrorCode::InternalError,
                "Audio runtime is unavailable",
                true,
            )
        })
    }

    fn recv_track(
        &self,
        rx: mpsc::Receiver<Result<AudioTrackRef, AudioCommandError>>,
    ) -> Result<AudioTrackRef, AudioCommandError> {
        rx.recv().map_err(|_| {
            tracing::warn!(
                operation = "audio.controller.recv_track",
                "audio runtime did not return track",
            );
            audio_error(
                AudioErrorCode::InternalError,
                "Audio runtime did not return track",
                true,
            )
        })?
    }

    fn recv_state(
        &self,
        rx: mpsc::Receiver<Result<AudioPlaybackState, AudioCommandError>>,
    ) -> Result<AudioPlaybackState, AudioCommandError> {
        rx.recv().map_err(|_| {
            tracing::warn!(
                operation = "audio.controller.recv_state",
                "audio runtime did not return state",
            );
            audio_error(
                AudioErrorCode::InternalError,
                "Audio runtime did not return state",
                true,
            )
        })?
    }

    fn request_state(
        &self,
        operation: &'static str,
        build_request: impl FnOnce(
            Sender<Result<AudioPlaybackState, AudioCommandError>>,
        ) -> AudioRuntimeRequest,
    ) -> Result<AudioPlaybackState, AudioCommandError> {
        let started_at = Instant::now();
        let (reply, rx) = mpsc::channel();
        let result = self
            .send(build_request(reply))
            .and_then(|()| self.recv_state(rx));
        log_state_result(operation, started_at, &result);
        result
    }
}

fn dispatch_state_request(
    app_handle: &AppHandle,
    runtime: &mut AudioRuntime,
    operation: &'static str,
    reply: Sender<Result<AudioPlaybackState, AudioCommandError>>,
    execute: impl FnOnce(&mut AudioRuntime) -> Result<AudioPlaybackState, AudioCommandError>,
) {
    let started_at = Instant::now();
    let result = execute(runtime);
    log_state_result(operation, started_at, &result);
    let state = state_for_audio_result(runtime, &result);
    let _ = reply.send(result);
    emit_state_changed(app_handle, state);
}

fn emit_state_changed(app_handle: &AppHandle, state: AudioPlaybackState) {
    let started_at = Instant::now();
    tracing::debug!(
        operation = "audio.controller.emit_state",
        event = AUDIO_STATE_CHANGED_EVENT,
        phase = ?state.phase,
        generation = state.generation,
        position_ms = state.position_ms,
        duration_ms = state.duration_ms,
        volume = state.volume,
        track_id = state.current_track_id.as_deref(),
        "emitting audio state changed",
    );
    crate::system_tray::sync_playback_state(
        app_handle,
        state.phase == super::types::AudioPlaybackPhase::Playing,
    );
    if let Err(error) = app_handle.emit(AUDIO_STATE_CHANGED_EVENT, state) {
        tracing::warn!(
            operation = "audio.controller.emit_state",
            event = AUDIO_STATE_CHANGED_EVENT,
            error = %error,
            "failed to emit audio state",
        );
    }
    tracing::debug!(
        operation = "audio.controller.emit_state",
        event = AUDIO_STATE_CHANGED_EVENT,
        elapsed_ms = started_at.elapsed().as_millis() as u64,
        "audio state event emission completed",
    );
}

fn emit_track_details_changed(app_handle: &AppHandle, event: AudioTrackDetailsChanged) {
    let (request_id, generation, track_id, status) = match &event {
        AudioTrackDetailsChanged::Ready {
            request_id,
            generation,
            track,
        } => (*request_id, *generation, track.id.clone(), "ready"),
        AudioTrackDetailsChanged::Error {
            request_id,
            generation,
            track_id,
            ..
        } => (*request_id, *generation, track_id.clone(), "error"),
    };
    tracing::info!(
        operation = "audio.track_details.end",
        event = AUDIO_TRACK_DETAILS_CHANGED_EVENT,
        request_id,
        generation,
        track_id = %track_id,
        status,
        "audio track details hydration completed",
    );
    if let Err(error) = app_handle.emit(AUDIO_TRACK_DETAILS_CHANGED_EVENT, event) {
        tracing::warn!(
            operation = "audio.controller.emit_track_details",
            event = AUDIO_TRACK_DETAILS_CHANGED_EVENT,
            request_id,
            generation,
            track_id = %track_id,
            error = %error,
            "failed to emit audio track details",
        );
    }
}

fn run_audio_device_bridge(
    device_rx: Receiver<AudioDeviceEvent>,
    runtime_tx: Sender<AudioRuntimeRequest>,
    _app: AppHandle,
) {
    tracing::info!(
        operation = "audio.controller.device_bridge",
        debounce_ms = OUTPUT_DEVICE_EVENT_DEBOUNCE.as_millis() as u64,
        max_coalesce_ms = OUTPUT_DEVICE_EVENT_MAX_COALESCE.as_millis() as u64,
        "started audio device watcher bridge thread",
    );

    #[cfg(windows)]
    let mut endpoints = None;

    while let Ok(event) = device_rx.recv() {
        #[cfg(windows)]
        if let AudioDeviceEvent::EndpointBaseline(snapshot) = event {
            endpoints = Some(snapshot);
            continue;
        }
        let batch_started_at = Instant::now();
        let mut event_count = 1_u64;
        log_raw_device_event(event_count, &event);
        let mut route_changed = is_route_event(&event);
        let mut interrupted = route_changed;
        #[cfg(windows)]
        { interrupted &= endpoints.is_none(); }
        if interrupted && runtime_tx
            .send(AudioRuntimeRequest::OutputDeviceInterrupted)
            .is_err()
        {
            tracing::warn!(
                operation = "audio.controller.device_bridge",
                "audio runtime channel closed while forwarding immediate device interruption",
            );
            break;
        }

        loop {
            let elapsed = batch_started_at.elapsed();
            if elapsed >= OUTPUT_DEVICE_EVENT_MAX_COALESCE {
                break;
            }

            let max_remaining = OUTPUT_DEVICE_EVENT_MAX_COALESCE.saturating_sub(elapsed);
            let timeout = max_remaining.min(OUTPUT_DEVICE_EVENT_DEBOUNCE);
            if timeout.is_zero() {
                break;
            }

            match device_rx.recv_timeout(timeout) {
                Ok(event) => {
                    event_count += 1;
                    log_raw_device_event(event_count, &event);
                    route_changed |= is_route_event(&event);
                }
                Err(RecvTimeoutError::Timeout) => break,
                Err(RecvTimeoutError::Disconnected) => {
                    tracing::info!(
                        operation = "audio.controller.device_bridge",
                        "audio device watcher bridge thread stopped",
                    );
                    return;
                }
            }
        }

        #[cfg(windows)]
        if let Some(current) = super::device::endpoint_snapshot() {
            if let Some(previous) = endpoints.replace(current) {
                let current = endpoints.as_ref().expect("snapshot just inserted");
                if current.active.iter().any(|endpoint| {
                    endpoint.kind == super::device::EndpointKind::Bluetooth
                        && !previous.active.iter().any(|old| old.id == endpoint.id)
                }) {
                    let timestamp = std::time::SystemTime::now()
                        .duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis() as u64;
                    let _ = _app.emit_to("main", "spmusic://bluetooth-audio-connected", timestamp);
                }
                if runtime_tx.send(AudioRuntimeRequest::EndpointsChanged {
                    previous,
                    current: current.clone(),
                    route: route_changed.then(current_output_device_signature),
                }).is_err() {
                    break;
                }
                continue;
            }
        }
        if route_changed {
            if !interrupted && runtime_tx.send(AudioRuntimeRequest::OutputDeviceInterrupted).is_err() {
                break;
            }
            let signature = current_output_device_signature();
            if runtime_tx.send(AudioRuntimeRequest::OutputDeviceChanged { signature }).is_err() {
                break;
            }
        }
    }

    tracing::info!(
        operation = "audio.controller.device_bridge",
        "audio device watcher bridge thread stopped",
    );
}

fn is_route_event(event: &AudioDeviceEvent) -> bool {
    matches!(event, AudioDeviceEvent::DefaultOutputChanged | AudioDeviceEvent::DefaultOutputUnavailable)
}

fn log_raw_device_event(event_count: u64, event: &AudioDeviceEvent) {
    match event {
        AudioDeviceEvent::DefaultOutputChanged => tracing::debug!(
            operation = "audio.controller.device_bridge",
            event = "default_output_changed",
            event_count,
            "received default output changed event",
        ),
        AudioDeviceEvent::DefaultOutputUnavailable => tracing::debug!(
            operation = "audio.controller.device_bridge",
            event = "default_output_unavailable",
            event_count,
            "received default output unavailable event",
        ),
        #[cfg(windows)]
        AudioDeviceEvent::EndpointListChanged | AudioDeviceEvent::EndpointBaseline(_) => {}
    }
}

fn state_for_audio_result(
    runtime: &mut AudioRuntime,
    result: &Result<AudioPlaybackState, AudioCommandError>,
) -> AudioPlaybackState {
    result
        .as_ref()
        .cloned()
        .unwrap_or_else(|_| runtime.get_state())
}

fn log_track_result(
    operation: &'static str,
    started_at: Instant,
    result: &Result<AudioTrackRef, AudioCommandError>,
) {
    let elapsed_ms = started_at.elapsed().as_millis() as u64;

    match result {
        Ok(track) => tracing::info!(
            operation,
            elapsed_ms,
            track_id = %track.id,
            file_name = %track.file_name,
            duration_ms = track.duration_ms,
            metadata_title = track.metadata.title.as_deref(),
            has_cover = track.metadata.cover_art.is_some(),
            has_lyrics = track.metadata.lyrics.is_some(),
            "audio track request completed",
        ),
        Err(error) => tracing::warn!(
            operation,
            elapsed_ms,
            error_code = ?error.code,
            recoverable = error.recoverable,
            error = %error.message,
            "audio track request failed",
        ),
    }
}

fn log_state_result(
    operation: &'static str,
    started_at: Instant,
    result: &Result<AudioPlaybackState, AudioCommandError>,
) {
    let elapsed_ms = started_at.elapsed().as_millis() as u64;

    match result {
        Ok(state) => tracing::info!(
            operation,
            elapsed_ms,
            phase = ?state.phase,
            position_ms = state.position_ms,
            duration_ms = state.duration_ms,
            volume = state.volume,
            generation = state.generation,
            track_id = state.current_track_id.as_deref(),
            "audio state request completed",
        ),
        Err(error) => tracing::warn!(
            operation,
            elapsed_ms,
            error_code = ?error.code,
            recoverable = error.recoverable,
            error = %error.message,
            "audio state request failed",
        ),
    }
}

/// Maps a `tag_writer` error message to the stable `AudioErrorCode` contract
/// from the OPT-0002 architecture (see
/// `docs/architecture/lyrics-cache-and-embed-boundary.md`, command error
/// table). `tag_writer` returns a `String`, so classification is
/// message-content based; the mapping must stay stable:
///
/// | scenario | code | recoverable |
/// | --- | --- | --- |
/// | no parent dir / no extension | INVALID_PATH | true |
/// | copy / write / staging / cleanup I/O failure | UNREADABLE_FILE | true |
/// | tag parse (lofty) / rewrite validation failure | UNSUPPORTED_FORMAT | true |
/// | install failed and rollback failed (atomicity broken) | INTERNAL_ERROR | false |
fn map_embed_lyrics_error(message: &str) -> AudioCommandError {
    let lower = message.to_ascii_lowercase();
    let (code, recoverable) = if lower.contains("failed to install rewritten audio") {
        if message.contains("rollback=Err") {
            // The original file could not be restored: atomicity is broken.
            (AudioErrorCode::InternalError, false)
        } else {
            (AudioErrorCode::UnreadableFile, true)
        }
    } else if lower.contains("no parent directory") || lower.contains("no extension") {
        (AudioErrorCode::InvalidPath, true)
    } else if lower.contains("failed to create tag update copy")
        || lower.contains("failed to write tag update copy")
        || lower.contains("failed to stage original audio file")
        || lower.contains("backup cleanup failed")
    {
        (AudioErrorCode::UnreadableFile, true)
    } else if lower.contains("failed to read tag update copy")
        || lower.contains("rewritten audio failed validation")
    {
        (AudioErrorCode::UnsupportedFormat, true)
    } else {
        // Unknown writer failure: surface as a recoverable format error
        // rather than claiming broken atomicity.
        (AudioErrorCode::UnsupportedFormat, true)
    };
    audio_error(
        code,
        format!("Failed to embed lyrics: {message}"),
        recoverable,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pending_load_and_play(
        request_id: u64,
        path: &str,
    ) -> (
        PendingLoadAndPlay,
        Receiver<Result<AudioLoadAndPlayResult, AudioCommandError>>,
    ) {
        let (reply, rx) = mpsc::channel();
        (
            PendingLoadAndPlay {
                path: PathBuf::from(path),
                request_id,
                initial_position_ms: 0,
                reply,
            },
            rx,
        )
    }

    #[test]
    fn rapid_a_b_c_keeps_only_executing_and_latest_pending_intents() {
        let queue = LoadAndPlayQueue::default();
        let (a, _a_rx) = pending_load_and_play(1, "a.flac");
        assert!(queue.register(a).expect("A should schedule the actor"));
        let executing_a = queue.take_next_or_idle().expect("A should execute");

        let (b, b_rx) = pending_load_and_play(2, "b.flac");
        assert!(!queue.register(b).expect("the actor is already scheduled"));
        let (c, _c_rx) = pending_load_and_play(3, "c.flac");
        assert!(!queue.register(c).expect("the actor is already scheduled"));

        let b_error = b_rx
            .recv()
            .expect("B should be settled when C replaces it")
            .expect_err("B should be superseded");
        assert_eq!(b_error.code, AudioErrorCode::Superseded);

        let mut committed_request = None;
        let a_commit = queue
            .latest_intent
            .commit_if_latest(executing_a.request_id, || {
                committed_request = Some(executing_a.request_id);
            });
        assert_eq!(
            a_commit.expect_err("A must not commit").code,
            AudioErrorCode::Superseded
        );
        assert_eq!(committed_request, None);

        let executing_c = queue.take_next_or_idle().expect("C should replace B");
        assert_eq!(executing_c.request_id, 3);
        assert_eq!(executing_c.path, PathBuf::from("c.flac"));
        queue
            .latest_intent
            .commit_if_latest(executing_c.request_id, || {
                committed_request = Some(executing_c.request_id);
            })
            .expect("C should commit");
        assert_eq!(committed_request, Some(3));
        assert!(queue.take_next_or_idle().is_none());
        assert!(!queue.lock_state().wake_scheduled);
    }

    #[test]
    fn rapid_a_b_a_uses_request_order_instead_of_path_identity() {
        let queue = LoadAndPlayQueue::default();
        let (first_a, _first_a_rx) = pending_load_and_play(10, "a.flac");
        assert!(queue.register(first_a).expect("first A should schedule"));
        let executing_first_a = queue.take_next_or_idle().expect("first A should execute");

        let (b, b_rx) = pending_load_and_play(11, "b.flac");
        assert!(!queue
            .register(b)
            .expect("B should share the scheduled wake"));
        let (second_a, _second_a_rx) = pending_load_and_play(12, "a.flac");
        assert!(!queue.register(second_a).expect("second A should replace B"));

        assert_eq!(
            b_rx.recv()
                .expect("B should settle")
                .expect_err("B should be stale")
                .code,
            AudioErrorCode::Superseded,
        );
        assert_eq!(
            queue
                .latest_intent
                .commit_if_latest(executing_first_a.request_id, || ())
                .expect_err("the first A should be stale")
                .code,
            AudioErrorCode::Superseded,
        );
        let executing_second_a = queue.take_next_or_idle().expect("second A should execute");
        assert_eq!(executing_second_a.request_id, 12);
        assert_eq!(executing_second_a.path, PathBuf::from("a.flac"));
    }

    #[test]
    fn stale_failure_cannot_run_its_error_state_commit() {
        let latest_intent = LatestLoadAndPlayIntent::default();
        latest_intent
            .register(20)
            .expect("old request should register");
        latest_intent
            .register(21)
            .expect("new request should register");
        let mut error_state_written = false;

        let result = latest_intent.commit_if_latest(20, || {
            error_state_written = true;
            audio_error(AudioErrorCode::UnsupportedFormat, "old failure", true)
        });

        assert_eq!(
            result.expect_err("old failure must be superseded").code,
            AudioErrorCode::Superseded,
        );
        assert!(!error_state_written);
    }

    #[test]
    fn closed_actor_settles_the_single_pending_request_and_reopens_the_wake_slot() {
        let queue = LoadAndPlayQueue::default();
        let (pending, rx) = pending_load_and_play(30, "closing.flac");
        assert!(queue.register(pending).expect("request should schedule"));
        let unavailable = audio_error(
            AudioErrorCode::InternalError,
            "Audio runtime is unavailable",
            true,
        );

        queue.fail_pending(unavailable);

        let error = rx
            .recv()
            .expect("closed queue should settle the caller")
            .expect_err("closed queue should fail the request");
        assert_eq!(error.code, AudioErrorCode::InternalError);
        assert!(queue.lock_state().pending.is_none());
        assert!(!queue.lock_state().wake_scheduled);

        let (next, _next_rx) = pending_load_and_play(31, "next.flac");
        assert!(queue
            .register(next)
            .expect("a later request should schedule a new wake"));
    }

    #[test]
    fn embed_error_mapping_covers_copy_write_staging_and_cleanup_io_failures() {
        for message in [
            "failed to create tag update copy: permission denied",
            "failed to write tag update copy: disk full",
            "failed to stage original audio file: access denied",
            "tag update succeeded but backup cleanup failed: file locked",
        ] {
            let error = map_embed_lyrics_error(message);
            assert_eq!(error.code, AudioErrorCode::UnreadableFile, "{message}");
            assert!(error.recoverable, "{message}");
        }
    }

    #[test]
    fn embed_error_mapping_covers_tag_parse_and_rewrite_validation_failures() {
        for message in [
            "failed to read tag update copy: the file format could not be determined",
            "rewritten audio failed validation: unsupported codec",
        ] {
            let error = map_embed_lyrics_error(message);
            assert_eq!(error.code, AudioErrorCode::UnsupportedFormat, "{message}");
            assert!(error.recoverable, "{message}");
        }
    }

    #[test]
    fn embed_error_mapping_marks_broken_atomicity_as_non_recoverable_internal_error() {
        let broken = map_embed_lyrics_error(
            "failed to install rewritten audio: disk full; rollback=Err(Os { code: 5, kind: PermissionDenied, message: \"Access is denied.\" })",
        );
        assert_eq!(broken.code, AudioErrorCode::InternalError);
        assert!(!broken.recoverable);

        let restored = map_embed_lyrics_error(
            "failed to install rewritten audio: interrupted; rollback=Ok(())",
        );
        assert_eq!(restored.code, AudioErrorCode::UnreadableFile);
        assert!(restored.recoverable);
    }

    #[test]
    fn embed_error_mapping_keeps_path_validation_codes() {
        for message in [
            "audio path has no parent directory",
            "audio path has no extension",
        ] {
            let error = map_embed_lyrics_error(message);
            assert_eq!(error.code, AudioErrorCode::InvalidPath, "{message}");
            assert!(error.recoverable, "{message}");
        }
    }

    #[test]
    fn embed_error_mapping_falls_back_to_recoverable_format_error_for_unknown_messages() {
        let error = map_embed_lyrics_error("unexpected writer failure");
        assert_eq!(error.code, AudioErrorCode::UnsupportedFormat);
        assert!(error.recoverable);
        assert!(error.message.contains("unexpected writer failure"));
    }
}
