use std::{
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        mpsc::{Receiver, Sender, SyncSender},
        Arc, Mutex, MutexGuard,
    },
    thread,
    time::{Duration, Instant},
};

use super::{
    exclusive::Direct,
    preferences::{self, Settings},
};
use rodio::{cpal::traits::DeviceTrait, OutputStream, OutputStreamHandle, Sink};

use super::{
    device::current_output_device_signature,
    duration::duration_ms,
    error::{audio_error, superseded_error, AudioCommandError, AudioErrorCode},
    lyrics_cache::LyricsCache,
    source::{
        hydrate_track_ref, open_source_fast, playback_track_ref, validate_existing_file,
        AudioSource,
    },
    types::{
        AudioLoadAndPlayResult, AudioPlayInput, AudioPlaybackPhase, AudioPlaybackState,
        AudioSeekInput, AudioSetVolumeInput, AudioTrackRef, AudioTransitionPlaybackInput,
        AudioTransportTarget, AudioTransportTransition,
    },
    visualization::{tap_source, QueuedVisualizationFrame, VisualizationSession},
};

const MAX_TRANSPORT_TRANSITION_MS: u64 = 5_000;
pub(crate) const TRANSPORT_TRANSITION_TICK: Duration = Duration::from_millis(12);

trait RebuiltSink {
    fn pause_for_preparation(&self);
    fn append_source(&self, source: AudioSource);
    fn seek_to(&self, position: Duration) -> Result<(), rodio::source::SeekError>;
    fn start_playback(&self);
}

trait StoppableSink {
    fn stop_sink(&self);
}

trait VolumeSink {
    fn set_sink_volume(&self, volume: f32);
}

impl StoppableSink for Sink {
    fn stop_sink(&self) {
        self.stop();
    }
}

impl VolumeSink for Sink {
    fn set_sink_volume(&self, volume: f32) {
        self.set_volume(volume);
    }
}

fn stop_and_take_sink<S: StoppableSink>(slot: &mut Option<S>) {
    if let Some(sink) = slot.take() {
        sink.stop_sink();
    }
}

fn apply_volume_to_sink<S: VolumeSink>(sink: Option<&S>, volume: f32) {
    if let Some(sink) = sink {
        sink.set_sink_volume(volume);
    }
}

impl RebuiltSink for Sink {
    fn pause_for_preparation(&self) {
        self.pause();
    }

    fn append_source(&self, source: AudioSource) {
        self.append(source);
    }

    fn seek_to(&self, position: Duration) -> Result<(), rodio::source::SeekError> {
        self.try_seek(position)
    }

    fn start_playback(&self) {
        self.play();
    }
}

pub(crate) enum AudioRuntimeRequest {
    Interrupt(super::interruption::Event),
    #[cfg(windows)]
    EndpointsChanged {
        previous: super::device::EndpointSnapshot,
        current: super::device::EndpointSnapshot,
        route: Option<Option<String>>,
    },
    LoadFile {
        path: PathBuf,
        reply: Sender<Result<AudioTrackRef, AudioCommandError>>,
    },
    ProcessLatestLoadAndPlay,
    TrackParsed {
        generation: u64,
        path: PathBuf,
        result: Box<Result<AudioTrackRef, AudioCommandError>>,
    },
    TrackDetailsHydrated {
        request_id: u64,
        generation: u64,
        track_id: String,
        result: Box<Result<AudioTrackRef, AudioCommandError>>,
    },
    Play {
        input: Option<AudioPlayInput>,
        network_epoch: u64,
        reply: Sender<Result<AudioPlaybackState, AudioCommandError>>,
    },
    Pause {
        reply: Sender<Result<AudioPlaybackState, AudioCommandError>>,
    },
    TransitionPlayback {
        input: AudioTransitionPlaybackInput,
        network_epoch: u64,
        reply: Sender<Result<AudioPlaybackState, AudioCommandError>>,
    },
    Stop {
        reply: Sender<Result<AudioPlaybackState, AudioCommandError>>,
    },
    DeleteFiles {
        paths: Vec<(String, PathBuf)>,
        reply: Sender<(
            Vec<String>,
            Vec<crate::file_deletion::DeleteFailure>,
            AudioPlaybackState,
        )>,
    },
    Seek {
        input: AudioSeekInput,
        reply: Sender<Result<AudioPlaybackState, AudioCommandError>>,
    },
    Gapless {
        generation: u64,
        reply: Sender<Option<(Arc<super::render::Shared>, Settings)>>,
    },
    SetEqualizer {
        input: Box<super::dsp::Input>,
        reply: Sender<Result<(), AudioCommandError>>,
    },
    SetVolume {
        input: AudioSetVolumeInput,
        reply: Sender<Result<AudioPlaybackState, AudioCommandError>>,
    },
    GetState {
        reply: Sender<AudioPlaybackState>,
    },
    GetCurrentTrack {
        reply: Sender<Option<AudioTrackRef>>,
    },
    OutputDeviceInterrupted,
    OutputDeviceChanged {
        signature: Option<String>,
    },
}

/// Serializes playback commits against command-entry intent registration.
///
/// Source preparation may run while newer requests arrive. The commit gate makes
/// the final sink swap/start linearizable with registration: either the older
/// request commits first, or it observes the newer request and has no playback
/// state side effects.
pub(crate) struct LatestLoadAndPlayIntent {
    latest_request_id: AtomicU64,
    cancelled: AtomicBool,
    commit_gate: Mutex<()>,
}

impl Default for LatestLoadAndPlayIntent {
    fn default() -> Self {
        Self {
            latest_request_id: AtomicU64::new(0),
            cancelled: AtomicBool::new(false),
            commit_gate: Mutex::new(()),
        }
    }
}

impl LatestLoadAndPlayIntent {
    fn lock_commit_gate(&self) -> MutexGuard<'_, ()> {
        self.commit_gate
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    pub(crate) fn register(&self, request_id: u64) -> Result<(), AudioCommandError> {
        let _gate = self.lock_commit_gate();
        let latest_request_id = self.latest_request_id.load(Ordering::Acquire);
        if request_id == 0 || request_id <= latest_request_id {
            return Err(superseded_error(request_id, latest_request_id));
        }
        self.latest_request_id.store(request_id, Ordering::Release);
        self.cancelled.store(false, Ordering::Release);
        Ok(())
    }

    pub(crate) fn latest_request_id(&self) -> u64 {
        self.latest_request_id.load(Ordering::Acquire)
    }

    pub(crate) fn ensure_latest(&self, request_id: u64) -> Result<(), AudioCommandError> {
        let latest_request_id = self.latest_request_id();
        if latest_request_id == request_id && !self.cancelled.load(Ordering::Acquire) {
            Ok(())
        } else {
            Err(superseded_error(request_id, latest_request_id))
        }
    }

    pub(crate) fn cancel(&self) {
        let _gate = self.lock_commit_gate();
        self.cancelled.store(true, Ordering::Release);
    }

    pub(crate) fn commit_if_latest<T>(
        &self,
        request_id: u64,
        commit: impl FnOnce() -> T,
    ) -> Result<T, AudioCommandError> {
        let _gate = self.lock_commit_gate();
        self.ensure_latest(request_id)?;
        Ok(commit())
    }
}

pub(crate) struct TrackParseRequest {
    pub generation: u64,
    pub path: PathBuf,
    pub purpose: TrackParsePurpose,
}

pub(crate) enum TrackParsePurpose {
    LegacyLoad,
    Details {
        request_id: u64,
        track_id: String,
        station_name: Option<String>,
    },
}

pub(crate) type StreamMetadataCache =
    Arc<dyn Fn(&str, Option<&str>) -> Option<String> + Send + Sync>;

pub(crate) fn start_track_parser(
    rx: Receiver<TrackParseRequest>,
    runtime_tx: Sender<AudioRuntimeRequest>,
    cover_cache_dir: PathBuf,
    lyrics_cache: Arc<LyricsCache>,
    stream_metadata_cache: StreamMetadataCache,
) -> thread::JoinHandle<()> {
    thread::spawn(move || {
        tracing::info!(
            operation = "audio.parser.thread",
            "started track parser worker",
        );
        while let Ok(request) = rx.recv() {
            let started_at = Instant::now();
            tracing::info!(
                operation = "audio.parser.parse",
                path = %request.path.display(),
                generation = request.generation,
                "parsing audio track on worker",
            );
            let mut result =
                hydrate_track_ref(&request.path, Some(&cover_cache_dir), Some(&lyrics_cache));
            if let Ok(track) = &mut result {
                if super::network::is_stream(&track.source_path) {
                    let discovered = match &request.purpose {
                        TrackParsePurpose::Details { station_name, .. } => station_name.clone(),
                        TrackParsePurpose::LegacyLoad => None,
                    }
                    .as_deref()
                    .and_then(super::network::valid_station_name);
                    // Persistence is metadata work: never fsync on the runtime or
                    // while holding its latest-intent commit gate.
                    let cached = stream_metadata_cache(&track.source_path, discovered.as_deref());
                    super::source::apply_station_name(
                        track,
                        discovered.as_deref().or(cached.as_deref()),
                    );
                }
            }
            let elapsed_ms = started_at.elapsed().as_millis() as u64;
            match &result {
                Ok(track) => tracing::info!(
                    operation = "audio.parser.parse",
                    elapsed_ms,
                    path = %request.path.display(),
                    generation = request.generation,
                    track_id = %track.id,
                    duration_ms = track.duration_ms,
                    "audio track parsed",
                ),
                Err(error) => tracing::warn!(
                    operation = "audio.parser.parse",
                    elapsed_ms,
                    path = %request.path.display(),
                    generation = request.generation,
                    error_code = ?error.code,
                    error = %error.message,
                    "audio track parse failed",
                ),
            }
            let message = match request.purpose {
                TrackParsePurpose::LegacyLoad => AudioRuntimeRequest::TrackParsed {
                    generation: request.generation,
                    path: request.path,
                    result: Box::new(result),
                },
                TrackParsePurpose::Details {
                    request_id,
                    track_id,
                    ..
                } => AudioRuntimeRequest::TrackDetailsHydrated {
                    request_id,
                    generation: request.generation,
                    track_id,
                    result: Box::new(result),
                },
            };
            if runtime_tx.send(message).is_err() {
                tracing::warn!(
                    operation = "audio.parser.thread",
                    "audio runtime channel closed while returning parse result",
                );
                break;
            }
        }
        tracing::info!(
            operation = "audio.parser.thread",
            "track parser worker stopped",
        );
    })
}

pub(crate) struct AudioRuntime {
    dsp: Arc<super::dsp::Bus>,
    playback_rate: f64,
    stream: Option<OutputStream>,
    stream_handle: Option<OutputStreamHandle>,
    crossfade: Option<(Option<Sink>, Instant, Duration)>,
    muted_pause: bool,
    direct: Option<Direct>,
    settings: Settings,
    output_rate: u32,
    endpoint: String,
    sink: Option<Sink>,
    current_track: Option<AudioTrackRef>,
    current_path: Option<PathBuf>,
    current_stream_status: Option<Arc<super::network::StreamStatus>>,
    current_stream_request_id: Option<u64>,
    network_epoch: u64,
    phase: AudioPlaybackPhase,
    accumulated: Duration,
    started_at: Option<Instant>,
    volume: f32,
    transport_gain: f32,
    communication_gain: f32,
    transport_envelope: Option<TransportEnvelope>,
    latest_transport_request_id: Option<u64>,
    transport_settled_request_id: Option<u64>,
    error: Option<AudioCommandError>,
    output_device_signature: Option<String>,
    resume_output: bool,
    output_device_change_pending: bool,
    pending_load_generation: Option<u64>,
    load_generation: u64,
    current_generation: Option<u64>,
    visualization_tx: Option<SyncSender<QueuedVisualizationFrame>>,
    visualization_session: Arc<VisualizationSession>,
    visualization_source_revision: Option<Arc<AtomicU64>>,
}

impl Default for AudioRuntime {
    fn default() -> Self {
        Self {
            dsp: Arc::default(),
            playback_rate: 1.0,
            stream: None,
            stream_handle: None,
            crossfade: None,
            muted_pause: false,
            direct: None,
            settings: Settings::default(),
            output_rate: 0,
            endpoint: String::new(),
            sink: None,
            current_track: None,
            current_path: None,
            current_stream_status: None,
            current_stream_request_id: None,
            network_epoch: super::network::cancellation_epoch(),
            phase: AudioPlaybackPhase::Idle,
            accumulated: Duration::ZERO,
            started_at: None,
            volume: 1.0,
            transport_gain: 1.0,
            communication_gain: 1.0,
            transport_envelope: None,
            latest_transport_request_id: None,
            transport_settled_request_id: None,
            error: None,
            output_device_signature: current_output_device_signature(),
            resume_output: false,
            output_device_change_pending: false,
            pending_load_generation: None,
            load_generation: 0,
            current_generation: None,
            visualization_tx: None,
            visualization_session: Arc::new(VisualizationSession::default()),
            visualization_source_revision: None,
        }
    }
}

#[cfg(test)]
#[path = "stream_runtime_tests.rs"]
mod stream_runtime_tests;

#[derive(Debug, Clone)]
struct TransportEnvelope {
    transition: AudioTransportTransition,
    from_gain: f32,
    to_gain: f32,
    started_at: Instant,
    duration: Duration,
}

#[derive(Debug, Clone, Copy, PartialEq)]
struct TransportEnvelopeSample {
    gain: f32,
    completed_target: Option<AudioTransportTarget>,
}

impl TransportEnvelope {
    fn sample_at(&self, now: Instant) -> TransportEnvelopeSample {
        let elapsed = now.saturating_duration_since(self.started_at);
        let progress = if self.duration.is_zero() {
            1.0
        } else {
            (elapsed.as_secs_f64() / self.duration.as_secs_f64()).clamp(0.0, 1.0) as f32
        };
        let gain = self.from_gain + (self.to_gain - self.from_gain) * progress;
        TransportEnvelopeSample {
            gain: gain.clamp(0.0, 1.0),
            completed_target: (progress >= 1.0).then_some(self.transition.target),
        }
    }
}

fn play_transition_start_gain(
    was_already_playing: bool,
    needs_rebuild: bool,
    current_gain: f32,
) -> f32 {
    if needs_rebuild || !was_already_playing {
        0.0
    } else {
        current_gain.clamp(0.0, 1.0)
    }
}

fn scaled_transport_duration_ms(base_duration_ms: u64, from_gain: f32, to_gain: f32) -> u64 {
    ((base_duration_ms as f64) * f64::from((to_gain - from_gain).abs().clamp(0.0, 1.0))).round()
        as u64
}

impl AudioRuntime {
    pub(crate) fn set_visualization(
        &mut self,
        tx: SyncSender<QueuedVisualizationFrame>,
        session: Arc<VisualizationSession>,
    ) {
        self.visualization_tx = Some(tx);
        self.visualization_session = session;
    }

    pub(crate) fn start_load(&mut self, path: &Path) -> u64 {
        let started_at = Instant::now();
        let generation = self.load_generation;
        self.load_generation = self.load_generation.saturating_add(1);
        tracing::info!(
            operation = "audio.runtime.start_load",
            path = %path.display(),
            generation,
            previous_phase = ?self.phase,
            "starting asynchronous audio load",
        );
        self.clear_error();
        // Selecting a new path is a replacement operation, not a speculative
        // probe. Invalidate the previous source before any fallible parsing so
        // a rejected file can never resume the old sink on a later Play call.
        self.invalidate_loaded_audio();
        self.phase = AudioPlaybackPhase::Loading;
        self.pending_load_generation = Some(generation);
        self.current_generation = Some(generation);
        tracing::info!(
            operation = "audio.runtime.start_load",
            path = %path.display(),
            generation,
            elapsed_ms = started_at.elapsed().as_millis() as u64,
            "asynchronous audio load started",
        );
        generation
    }

    pub(crate) fn load_and_play(
        &mut self,
        path: PathBuf,
        request_id: u64,
        initial_position_ms: u64,
        latest_intent: &LatestLoadAndPlayIntent,
    ) -> Result<AudioLoadAndPlayResult, AudioCommandError> {
        let started_at = Instant::now();
        let generation = self.load_generation;
        self.load_generation = self.load_generation.saturating_add(1);
        tracing::info!(
            operation = "audio.transaction.load_and_play.start",
            path = %path.display(),
            request_id,
            generation,
            previous_phase = ?self.phase,
            "audio load-and-play transaction started",
        );

        latest_intent.ensure_latest(request_id)?;

        let preparation = (|| {
            let is_stream = super::network::is_stream(&path.to_string_lossy());
            let progressive = crate::library_sources::progressive::active(&path);
            let normalized_path = if progressive.is_some() {
                path.clone()
            } else if is_stream {
                PathBuf::from(super::network::canonical_url(&path.to_string_lossy())?)
            } else {
                let physical = super::virtual_track::physical(&path);
                validate_existing_file(physical)?;
                if physical != path {
                    path.clone()
                } else {
                    path.canonicalize().map_err(|error| {
                        audio_error(
                            AudioErrorCode::UnreadableFile,
                            format!("Failed to normalize audio path: {error}"),
                            true,
                        )
                    })?
                }
            };
            let prefs = preferences::current();
            let dsd = super::dsd::is_dsd(&normalized_path);
            if (prefs.direct() || dsd)
                && (is_stream || super::virtual_track::physical(&path) != path)
            {
                return Err(output_error("独占模式不支持网络流和虚拟音轨".into()));
            }
            if prefs.direct() || dsd {
                let duration = if dsd {
                    Some(super::dsd::Dsd::open(&normalized_path)?.duration())
                } else {
                    open_source_fast(&normalized_path)?.total_duration()
                };
                let track = playback_track_ref(&normalized_path, duration);
                let mut position = clamp_position_ms(initial_position_ms, track.duration_ms);
                latest_intent.ensure_latest(request_id)?;
                let handoff = self
                    .direct
                    .as_ref()
                    .and_then(Direct::handoff)
                    .filter(|(next, _)| {
                        next == &normalized_path && position.is_zero() && prefs == self.settings
                    });
                let direct = if let Some((_, start)) = handoff {
                    position = start.elapsed();
                    let direct = self.direct.take().unwrap();
                    direct.shared().plan.lock().unwrap().crossed = None;
                    direct
                } else {
                    self.open_direct(&normalized_path, position, &prefs)?
                };
                return Ok((
                    normalized_path,
                    track,
                    None,
                    None,
                    position,
                    None,
                    Some(direct),
                    prefs,
                ));
            }
            let streaming = is_stream || progressive.is_some();
            let (source, stream_status) = if streaming {
                let (source, status) = super::network::open_transfer(
                    &normalized_path,
                    || latest_intent.ensure_latest(request_id).is_err(),
                    progressive,
                )?;
                (
                    shared_source(source, &normalized_path, &prefs, true),
                    Some(status),
                )
            } else {
                (open_source_fast(&normalized_path)?, None)
            };
            let source_duration = source.total_duration();
            let mut track = playback_track_ref(&normalized_path, source_duration);
            if let Some(status) = &stream_status {
                super::source::apply_station_name(&mut track, status.station_name().as_deref());
            }
            let initial_position = if is_stream {
                Duration::ZERO
            } else {
                clamp_position_ms(initial_position_ms, track.duration_ms)
            };
            latest_intent.ensure_latest(request_id)?;
            tracing::info!(
                operation = "audio.transaction.load_and_play.source_ready",
                path = %normalized_path.display(),
                request_id,
                generation,
                track_id = %track.id,
                duration_ms = track.duration_ms,
                elapsed_ms = started_at.elapsed().as_millis() as u64,
                "audio source ready for playback",
            );

            self.direct = None;
            let source = if streaming {
                source
            } else {
                shared_source(source, &normalized_path, &prefs, false)
            };
            let handle = self.ensure_configured_output(&prefs)?;
            let sink = Sink::try_new(handle).map_err(|error| {
                audio_error(
                    AudioErrorCode::PlaybackInitFailed,
                    format!("Failed to create audio sink: {error}"),
                    true,
                )
            })?;
            apply_volume_to_sink(
                Some(&sink),
                self.volume * self.transport_gain * self.communication_gain,
            );
            // Keep the replacement paused until the latest-intent commit point.
            // A superseded preparation can then be dropped without leaking audio.
            let source = super::dsp::configured(source, Arc::clone(&self.dsp), &prefs);
            let source = super::resample::convert(source, &prefs, self.output_rate);
            let (source, visualization_revision) = if let Some(tx) = &self.visualization_tx {
                let revision = self.visualization_session.next_revision();
                let (source, source_revision) =
                    tap_source(source, tx.clone(), generation, track.id.clone(), revision);
                (source, Some((revision, source_revision)))
            } else {
                (source, None)
            };
            configure_rebuilt_sink(&sink, source, initial_position, false).map_err(|error| {
                audio_error(
                    AudioErrorCode::PlaybackFailed,
                    format!("Failed to prepare audio source: {error}"),
                    true,
                )
            })?;
            Ok::<_, AudioCommandError>((
                normalized_path,
                track,
                Some(sink),
                visualization_revision,
                initial_position,
                stream_status,
                None,
                prefs,
            ))
        })();

        latest_intent.commit_if_latest(request_id, || {
            self.clear_error();
            self.pending_load_generation = None;
            self.current_generation = Some(generation);
            let mut outgoing = None;
            if matches!(self.phase, AudioPlaybackPhase::Playing)
                && self.current_stream_status.is_none()
            {
                if let Ok((_, _, Some(_), _, _, None, _, prefs)) = &preparation {
                    let remaining = self
                        .current_track
                        .as_ref()
                        .and_then(|t| t.duration_ms)
                        .unwrap_or(u64::MAX)
                        .saturating_sub(duration_ms(self.position()));
                    let automatic = self.settings.automatic(self.is_segment());
                    let ms = if automatic > 0 && remaining <= automatic as u64 + 300 {
                        remaining as u32
                    } else {
                        prefs.manual()
                    };
                    if ms > 0 && self.sink.is_some() {
                        outgoing = Some((
                            self.sink.take(),
                            Instant::now(),
                            Duration::from_millis(ms as u64),
                        ));
                    }
                }
            }
            self.invalidate_loaded_audio();
            self.crossfade = outgoing;

            let (
                normalized_path,
                track,
                sink,
                visualization_revision,
                initial_position,
                stream_status,
                direct,
                prefs,
            ) = match preparation {
                Ok(prepared) => prepared,
                Err(error) => {
                    self.phase = AudioPlaybackPhase::Error;
                    self.error = Some(error.clone());
                    tracing::warn!(
                        operation = "audio.transaction.load_and_play.end",
                        path = %path.display(),
                        request_id,
                        generation,
                        error_code = ?error.code,
                        error = %error.message,
                        elapsed_ms = started_at.elapsed().as_millis() as u64,
                        "audio load-and-play transaction failed",
                    );
                    return Err(error);
                }
            };

            let track_id = track.id.clone();
            let file_name = track.file_name.clone();
            self.current_path = Some(normalized_path);
            self.current_stream_request_id = stream_status.as_ref().map(|_| request_id);
            self.current_stream_status = stream_status;
            self.network_epoch = super::network::cancellation_epoch();
            self.current_track = Some(track);
            self.settings = prefs;
            self.direct = direct;
            if let Some(direct) = &self.direct {
                direct.play();
            }
            if let Some(sink) = sink {
                self.install_prepared_sink(sink);
            }
            if let Some((revision, source_revision)) = visualization_revision {
                self.visualization_source_revision = Some(source_revision);
                self.visualization_session.activate(revision);
            }
            self.accumulated = initial_position;
            self.started_at = Some(Instant::now());
            self.phase = AudioPlaybackPhase::Playing;
            if let Some(sink) = self.sink.as_ref() {
                sink.start_playback();
            }
            let state = self.state();
            tracing::info!(
                operation = "audio.transaction.load_and_play.playing",
                request_id,
                generation,
                track_id = %track_id,
                phase = ?state.phase,
                elapsed_ms = started_at.elapsed().as_millis() as u64,
                "audio load-and-play transaction entered playing",
            );

            Ok(AudioLoadAndPlayResult {
                request_id,
                generation,
                track_id,
                file_name,
                state,
            })
        })?
    }

    pub(crate) fn apply_track_details(
        &mut self,
        generation: u64,
        track_id: &str,
        result: &Result<AudioTrackRef, AudioCommandError>,
    ) -> bool {
        if self.current_generation != Some(generation)
            || self
                .current_track
                .as_ref()
                .is_none_or(|track| track.id != track_id)
        {
            tracing::debug!(
                operation = "audio.runtime.apply_track_details",
                generation,
                current_generation = self.current_generation,
                track_id,
                current_track_id = self.current_track.as_ref().map(|track| track.id.as_str()),
                "suppressed stale audio track details",
            );
            return false;
        }

        if let Ok(track) = result {
            let mut track = track.clone();
            if track.station_name.is_none() {
                let name = self
                    .current_stream_status
                    .as_ref()
                    .and_then(|status| status.station_name())
                    .or_else(|| {
                        self.current_track
                            .as_ref()
                            .and_then(|current| current.station_name.clone())
                    });
                super::source::apply_station_name(&mut track, name.as_deref());
            }
            // ICY is live session data. A late static metadata result must not
            // erase an observed author, including an explicit author clear.
            if let Some(artist) = self
                .current_stream_status
                .as_ref()
                .and_then(|status| status.artist())
            {
                track.metadata.artist = artist;
            }
            self.current_track = Some(track);
        }
        true
    }

    pub(crate) fn complete_load(
        &mut self,
        generation: u64,
        path: PathBuf,
        result: &Result<AudioTrackRef, AudioCommandError>,
    ) -> bool {
        if self.pending_load_generation != Some(generation) {
            tracing::debug!(
                operation = "audio.runtime.complete_load",
                generation,
                pending_generation = self.pending_load_generation,
                "ignored stale audio parse result",
            );
            return false;
        }
        self.pending_load_generation = None;
        let started_at = Instant::now();
        match result {
            Ok(track) => {
                tracing::info!(
                    operation = "audio.runtime.complete_load",
                    path = %path.display(),
                    generation,
                    track_id = %track.id,
                    file_name = %track.file_name,
                    duration_ms = track.duration_ms,
                    "audio parse completed",
                );
                self.current_path = Some(path);
                self.current_track = Some(track.clone());
                self.phase = AudioPlaybackPhase::Ready;
                self.accumulated = Duration::ZERO;
                self.started_at = None;
            }
            Err(error) => {
                tracing::warn!(
                    operation = "audio.runtime.complete_load",
                    path = %path.display(),
                    generation,
                    error_code = ?error.code,
                    error = %error.message,
                    elapsed_ms = started_at.elapsed().as_millis() as u64,
                    "audio parse failed",
                );
                self.phase = AudioPlaybackPhase::Error;
                self.error = Some(error.clone());
            }
        }
        true
    }

    pub(crate) fn set_network_intent(&mut self, epoch: u64) -> Result<(), AudioCommandError> {
        if super::network::cancellation_epoch() != epoch {
            return Err(audio_error(
                AudioErrorCode::Superseded,
                "播放请求已取消",
                true,
            ));
        }
        self.network_epoch = epoch;
        Ok(())
    }

    pub(crate) fn play(
        &mut self,
        input: Option<AudioPlayInput>,
    ) -> Result<AudioPlaybackState, AudioCommandError> {
        let started_at = Instant::now();
        self.cancel_transport_transition(true);
        self.clear_error();
        let restart = input.and_then(|value| value.restart).unwrap_or(false);
        tracing::info!(
            operation = "audio.runtime.play",
            restart,
            phase = ?self.phase,
            position_ms = duration_ms(self.position()),
            track_id = self.current_track.as_ref().map(|track| track.id.as_str()),
            "play requested",
        );

        if self.current_path.is_none() {
            return self.fail(
                AudioErrorCode::NoTrackLoaded,
                "No audio track is loaded",
                true,
            );
        }

        if restart {
            self.accumulated = Duration::ZERO;
            self.rebuild_sink(self.accumulated, true)?;
        } else if let Some(direct) = &self.direct {
            if !direct.floating() && self.communication_gain < 1. {
                return Err(output_error("通话衰减期间无法恢复独占播放".into()));
            }
            direct.play();
        } else if self.sink.is_none()
            || matches!(
                self.phase,
                AudioPlaybackPhase::Stopped | AudioPlaybackPhase::Ended
            )
        {
            if matches!(
                self.phase,
                AudioPlaybackPhase::Stopped | AudioPlaybackPhase::Ended
            ) {
                self.accumulated = Duration::ZERO;
            }
            self.rebuild_sink(self.accumulated, true)?;
        } else if let Some(sink) = &self.sink {
            sink.play();
        }

        self.phase = AudioPlaybackPhase::Playing;
        self.started_at = Some(Instant::now());
        let state = self.state();
        tracing::info!(
            operation = "audio.runtime.play",
            elapsed_ms = started_at.elapsed().as_millis() as u64,
            phase = ?state.phase,
            position_ms = state.position_ms,
            duration_ms = state.duration_ms,
            "play completed",
        );
        Ok(state)
    }

    pub(crate) fn pause(&mut self) -> Result<AudioPlaybackState, AudioCommandError> {
        let started_at = Instant::now();
        self.cancel_transport_transition(true);
        self.clear_error();
        tracing::info!(
            operation = "audio.runtime.pause",
            phase = ?self.phase,
            position_ms = duration_ms(self.position()),
            track_id = self.current_track.as_ref().map(|track| track.id.as_str()),
            "pause requested",
        );
        if matches!(self.phase, AudioPlaybackPhase::Loading) {
            tracing::debug!(
                operation = "audio.runtime.pause",
                "pause is a no-op while loading",
            );
            return Ok(self.state());
        }
        if self.current_path.is_none() {
            return self.fail(
                AudioErrorCode::NoTrackLoaded,
                "No audio track is loaded",
                true,
            );
        }
        self.accumulated = self.position();
        if let Some(direct) = &self.direct {
            direct.pause();
            if self
                .settings
                .flag(&self.settings.key("暂停时释放独占设备"), true)
            {
                self.direct = None;
            }
        }
        if let Some(sink) = &self.sink {
            sink.pause();
        }
        self.started_at = None;
        self.phase = AudioPlaybackPhase::Paused;
        let state = self.state();
        tracing::info!(
            operation = "audio.runtime.pause",
            elapsed_ms = started_at.elapsed().as_millis() as u64,
            phase = ?state.phase,
            position_ms = state.position_ms,
            "pause completed",
        );
        Ok(state)
    }

    pub(crate) fn transition_playback(
        &mut self,
        input: AudioTransitionPlaybackInput,
    ) -> Result<AudioPlaybackState, AudioCommandError> {
        if input.duration_ms > MAX_TRANSPORT_TRANSITION_MS {
            return Err(audio_error(
                AudioErrorCode::UnsupportedOperation,
                format!(
                    "Playback transition duration must be between 0 and {MAX_TRANSPORT_TRANSITION_MS} ms"
                ),
                true,
            ));
        }
        let current_track_id = self
            .current_track
            .as_ref()
            .map(|track| track.id.as_str())
            .ok_or_else(|| {
                audio_error(
                    AudioErrorCode::NoTrackLoaded,
                    "No audio track is loaded",
                    true,
                )
            })?;
        if current_track_id != input.expected_track_id {
            return Err(audio_error(
                AudioErrorCode::UnsupportedOperation,
                format!(
                    "Playback transition targets stale track '{}' while '{}' is current",
                    input.expected_track_id, current_track_id
                ),
                true,
            ));
        }

        // Request ids are a per-track monotonic fence. An out-of-order reply
        // from the frontend must never rewind a newer audible envelope.
        if self
            .latest_transport_request_id
            .is_some_and(|latest_request_id| input.request_id <= latest_request_id)
        {
            return Ok(self.state());
        }
        self.latest_transport_request_id = Some(input.request_id);

        self.clear_error();
        // Sample the old envelope before replacing it so opposite-direction
        // requests continue from the audible gain without a discontinuity.
        self.advance_transport_transition(Instant::now());
        self.transport_envelope = None;

        if self.direct.is_some()
            || (self.sink.is_none() && preferences::current().direct()
                || self.current_path.as_deref().is_some_and(super::dsd::is_dsd))
        {
            match input.target {
                AudioTransportTarget::Playing => self.play(None)?,
                AudioTransportTarget::Paused => self.pause()?,
            };
            self.settle_transport_request(input.request_id);
            return Ok(self.state());
        }
        let mut input = input;
        let settings = preferences::current();
        let page = "交叉淡入淡出、淡入淡出与无间隙";
        if !settings.flag(&format!("{page}/播放/暂停/停止时淡入淡出"), true) {
            input.duration_ms = 0;
        } else if input.duration_ms > 0 {
            input.duration_ms = settings.number(
                &format!("{page}/播放/暂停/停止 时的淡入淡出长度"),
                input.duration_ms as f64,
                10.,
                1000.,
            ) as u64;
        }
        match input.target {
            AudioTransportTarget::Playing => self.start_play_transition(input),
            AudioTransportTarget::Paused => self.start_pause_transition(input),
        }
    }

    fn start_play_transition(
        &mut self,
        input: AudioTransitionPlaybackInput,
    ) -> Result<AudioPlaybackState, AudioCommandError> {
        if matches!(self.phase, AudioPlaybackPhase::Playing)
            && (self.transport_gain - 1.0).abs() <= f32::EPSILON
        {
            self.settle_transport_request(input.request_id);
            return Ok(self.state());
        }

        let was_already_playing = matches!(self.phase, AudioPlaybackPhase::Playing);
        let previous_gain = self.transport_gain;
        let needs_rebuild = self.sink.is_none()
            || matches!(
                self.phase,
                AudioPlaybackPhase::Stopped | AudioPlaybackPhase::Ended
            );
        if needs_rebuild {
            if matches!(
                self.phase,
                AudioPlaybackPhase::Stopped | AudioPlaybackPhase::Ended
            ) {
                self.accumulated = Duration::ZERO;
            }
            self.transport_gain = 0.0;
            if let Err(error) = self.rebuild_sink(self.accumulated, false) {
                self.transport_gain = 1.0;
                self.apply_effective_volume();
                return Err(error);
            }
        }

        // A stable paused/stopped source always begins a fade-in from silence.
        // Only an opposite-direction replacement while audio is already
        // running inherits the current gain.
        let from_gain =
            play_transition_start_gain(was_already_playing, needs_rebuild, previous_gain);
        self.transport_gain = from_gain;
        self.apply_effective_volume();
        if let Some(sink) = &self.sink {
            // The effective gain is applied before resuming, preventing a
            // full-volume first buffer on a fade-in.
            sink.play();
        } else {
            self.transport_gain = 1.0;
            return Err(audio_error(
                AudioErrorCode::PlaybackInitFailed,
                "Audio sink is unavailable after playback preparation",
                true,
            ));
        }
        self.phase = AudioPlaybackPhase::Playing;
        self.started_at = Some(Instant::now());
        self.install_transport_envelope(input, from_gain, 1.0);
        Ok(self.state())
    }

    fn start_pause_transition(
        &mut self,
        input: AudioTransitionPlaybackInput,
    ) -> Result<AudioPlaybackState, AudioCommandError> {
        if matches!(self.phase, AudioPlaybackPhase::Paused) {
            self.transport_gain = 0.0;
            self.apply_effective_volume();
            self.settle_transport_request(input.request_id);
            return Ok(self.state());
        }
        if !matches!(self.phase, AudioPlaybackPhase::Playing) {
            // Match legacy pause behavior for ready/stopped sources without
            // inventing an audible ramp when no source is advancing.
            if let Some(sink) = &self.sink {
                sink.pause();
            }
            self.started_at = None;
            self.phase = AudioPlaybackPhase::Paused;
            self.transport_gain = 0.0;
            self.apply_effective_volume();
            self.settle_transport_request(input.request_id);
            return Ok(self.state());
        }

        let from_gain = self.transport_gain;
        self.install_transport_envelope(input, from_gain, 0.0);
        Ok(self.state())
    }

    fn install_transport_envelope(
        &mut self,
        input: AudioTransitionPlaybackInput,
        from_gain: f32,
        to_gain: f32,
    ) {
        let actual_duration_ms =
            scaled_transport_duration_ms(input.duration_ms, from_gain, to_gain);
        let transition = AudioTransportTransition {
            request_id: input.request_id,
            target: input.target,
            duration_ms: actual_duration_ms,
        };
        if actual_duration_ms == 0 {
            self.transport_gain = to_gain;
            self.apply_effective_volume();
            self.complete_transport_target(input.target, input.request_id);
            return;
        }
        self.transport_envelope = Some(TransportEnvelope {
            transition,
            from_gain,
            to_gain,
            started_at: Instant::now(),
            duration: Duration::from_millis(actual_duration_ms),
        });
    }

    pub(crate) fn has_transport_transition(&self) -> bool {
        self.transport_envelope.is_some() || self.crossfade.is_some()
    }

    /// Advances the envelope on the runtime owner thread. Returns true only
    /// when a transition completed and callers should emit the final state.
    pub(crate) fn advance_transport_transition(&mut self, now: Instant) -> bool {
        if let Some((_, start, length)) = &self.crossfade {
            if now.saturating_duration_since(*start) >= *length {
                self.crossfade = None;
            }
            self.apply_effective_volume();
        }
        let Some(envelope) = self.transport_envelope.as_ref() else {
            return false;
        };
        if self.latest_transport_request_id != Some(envelope.transition.request_id) {
            self.transport_envelope = None;
            return false;
        }
        let sample = envelope.sample_at(now);
        self.transport_gain = sample.gain;
        self.apply_effective_volume();
        let Some(target) = sample.completed_target else {
            return false;
        };
        let request_id = envelope.transition.request_id;
        self.transport_envelope = None;
        self.complete_transport_target(target, request_id);
        true
    }

    fn complete_transport_target(&mut self, target: AudioTransportTarget, request_id: u64) {
        if self.latest_transport_request_id != Some(request_id) {
            return;
        }
        match target {
            AudioTransportTarget::Playing => {
                self.transport_gain = 1.0;
                self.apply_effective_volume();
                self.phase = AudioPlaybackPhase::Playing;
            }
            AudioTransportTarget::Paused => {
                self.accumulated = self.position();
                if let Some(sink) = &self.sink {
                    sink.pause();
                }
                self.started_at = None;
                self.phase = AudioPlaybackPhase::Paused;
                self.transport_gain = 0.0;
                self.apply_effective_volume();
            }
        }
        self.settle_transport_request(request_id);
    }

    fn settle_transport_request(&mut self, request_id: u64) {
        if self.latest_transport_request_id == Some(request_id) {
            self.transport_settled_request_id = Some(request_id);
        }
    }

    pub(crate) fn stop(&mut self) -> Result<AudioPlaybackState, AudioCommandError> {
        let started_at = Instant::now();
        self.cancel_transport_transition(true);
        self.clear_error();
        tracing::info!(
            operation = "audio.runtime.stop",
            phase = ?self.phase,
            position_ms = duration_ms(self.position()),
            track_id = self.current_track.as_ref().map(|track| track.id.as_str()),
            "stop requested",
        );
        self.visualization_session.clear();
        self.visualization_source_revision = None;
        self.direct = None;
        if let Some(sink) = self.sink.take() {
            let prefs = preferences::current();
            if matches!(self.phase, AudioPlaybackPhase::Playing)
                && self.current_stream_status.is_none()
                && prefs.flag(
                    "交叉淡入淡出、淡入淡出与无间隙/播放/暂停/停止时淡入淡出",
                    true,
                )
            {
                let ms = prefs
                    .fade_ms("播放/暂停/停止 时的淡入淡出长度", 400., 1000.)
                    .max(1);
                self.crossfade =
                    Some((Some(sink), Instant::now(), Duration::from_millis(ms as u64)));
            } else {
                sink.stop();
            }
        }
        self.accumulated = Duration::ZERO;
        self.started_at = None;
        self.phase = if self.current_track.is_some() {
            AudioPlaybackPhase::Stopped
        } else {
            AudioPlaybackPhase::Idle
        };
        let state = self.state();
        tracing::info!(
            operation = "audio.runtime.stop",
            elapsed_ms = started_at.elapsed().as_millis() as u64,
            phase = ?state.phase,
            "stop completed",
        );
        Ok(state)
    }

    pub(crate) fn seek(
        &mut self,
        input: AudioSeekInput,
    ) -> Result<AudioPlaybackState, AudioCommandError> {
        if self.current_path.as_deref().and_then(crate::library_sources::progressive::active).is_some() {
            return Err(audio_error(
                AudioErrorCode::UnsupportedOperation,
                "歌曲正在缓存，完成后可跳转播放位置",
                true,
            ));
        }
        if self
            .current_path
            .as_ref()
            .is_some_and(|path| super::network::is_stream(&path.to_string_lossy()))
        {
            return if input.position_ms == 0 {
                Ok(self.state())
            } else {
                Err(audio_error(
                    AudioErrorCode::UnsupportedOperation,
                    "网络流不支持跳转播放位置",
                    true,
                ))
            };
        }
        let started_at = Instant::now();
        self.cancel_transport_transition(true);
        self.clear_error();
        if matches!(self.phase, AudioPlaybackPhase::Loading) {
            tracing::debug!(
                operation = "audio.runtime.seek",
                "seek is a no-op while loading",
            );
            return Ok(self.state());
        }
        if self.current_path.is_none() {
            return self.fail(
                AudioErrorCode::NoTrackLoaded,
                "No audio track is loaded",
                true,
            );
        }

        let target = clamp_position_ms(
            input.position_ms,
            self.current_track
                .as_ref()
                .and_then(|track| track.duration_ms),
        );
        let should_play = matches!(self.phase, AudioPlaybackPhase::Playing);
        tracing::info!(
            operation = "audio.runtime.seek",
            requested_ms = input.position_ms,
            target_ms = duration_ms(target),
            current_ms = duration_ms(self.position()),
            duration_ms = self.current_track.as_ref().and_then(|track| track.duration_ms),
            track_id = self.current_track.as_ref().map(|track| track.id.as_str()),
            phase = ?self.phase,
            should_play,
            "seek requested",
        );

        if should_play {
            if let Some(sink) = &self.sink {
                self.visualization_session.clear();
                match sink.try_seek(target) {
                    Ok(()) => {
                        if let Some(source_revision) = &self.visualization_source_revision {
                            let revision = self.visualization_session.next_revision();
                            source_revision.store(revision, Ordering::Release);
                            self.visualization_session.activate(revision);
                        }
                        tracing::debug!(
                            operation = "audio.runtime.seek",
                            requested_ms = input.position_ms,
                            target_ms = duration_ms(target),
                            "sink seek succeeded",
                        );
                        sink.play();
                    }
                    Err(error) => {
                        tracing::debug!(
                            operation = "audio.runtime.seek",
                            requested_ms = input.position_ms,
                            target_ms = duration_ms(target),
                            error = %error,
                            "sink seek failed, rebuilding audio source at target position",
                        );
                        self.rebuild_sink(target, true)?;
                    }
                }
            } else {
                self.rebuild_sink(target, true)?;
            }
        } else {
            self.rebuild_sink(target, false)?;
        }

        let prefs = preferences::current();
        if should_play
            && self.direct.is_none()
            && prefs.flag(
                "交叉淡入淡出、淡入淡出与无间隙/调整播放进度时启用淡入淡出效果",
                true,
            )
        {
            let ms = prefs.fade_ms("调整歌曲进度时的淡入淡出长度", 100., 500.);
            if ms > 0 {
                self.crossfade = Some((None, Instant::now(), Duration::from_millis(ms as u64)));
                self.apply_effective_volume();
            }
        }
        self.accumulated = target;
        self.started_at = should_play.then(Instant::now);
        self.phase = if should_play {
            AudioPlaybackPhase::Playing
        } else {
            AudioPlaybackPhase::Paused
        };
        let state = self.state();
        tracing::info!(
            operation = "audio.runtime.seek",
            elapsed_ms = started_at.elapsed().as_millis() as u64,
            requested_ms = input.position_ms,
            target_ms = duration_ms(target),
            result_ms = state.position_ms,
            duration_ms = state.duration_ms,
            phase = ?state.phase,
            "seek completed",
        );
        Ok(state)
    }

    pub(crate) fn set_equalizer(
        &mut self,
        input: super::dsp::Input,
    ) -> Result<bool, AudioCommandError> {
        let speed = input.speed();
        self.dsp.publish(input)?;
        let rate_changed = self.playback_rate != speed;
        if rate_changed {
            if self.started_at.is_some() && matches!(self.phase, AudioPlaybackPhase::Playing) {
                self.accumulated = self.position();
                self.started_at = Some(Instant::now());
            }
            self.playback_rate = speed;
        }
        Ok(rate_changed)
    }

    pub(crate) fn set_volume(
        &mut self,
        input: AudioSetVolumeInput,
    ) -> Result<AudioPlaybackState, AudioCommandError> {
        let volume = input.volume;

        tracing::info!(
            operation = "audio.runtime.set_volume",
            requested_volume = volume,
            previous_volume = self.volume,
            has_sink = self.sink.is_some(),
            "volume change requested",
        );

        if !volume.is_finite() || !(0.0..=1.0).contains(&volume) {
            let error = audio_error(
                AudioErrorCode::InvalidVolume,
                "Volume must be a finite number between 0.0 and 1.0 inclusive",
                true,
            );
            tracing::warn!(
                operation = "audio.runtime.set_volume",
                requested_volume = volume,
                error_code = ?error.code,
                error = %error.message,
                "volume change rejected",
            );
            return Err(error);
        }

        if self.direct.as_ref().is_some_and(|d| !d.floating()) && volume < 1.0 {
            self.pause()?;
            self.direct = None;
            preferences::record("软件音量已更改，独占输出已暂停".into());
        }
        self.volume = volume;
        self.apply_effective_volume();
        if preferences::current().flag("高级选项/根据音量暂停/恢复", false)
            && !self.settings.strict()
        {
            if volume == 0. && matches!(self.phase, AudioPlaybackPhase::Playing) {
                self.pause()?;
                self.muted_pause = true;
            } else if volume > 0.
                && std::mem::take(&mut self.muted_pause)
                && matches!(self.phase, AudioPlaybackPhase::Paused)
            {
                self.play(None)?;
            }
        }
        let state = self.state();
        tracing::info!(
            operation = "audio.runtime.set_volume",
            volume = state.volume,
            phase = ?state.phase,
            "volume change completed",
        );
        Ok(state)
    }

    pub(crate) fn get_state(&mut self) -> AudioPlaybackState {
        self.state()
    }

    pub(crate) fn get_current_track(&self) -> Option<AudioTrackRef> {
        self.current_track.clone()
    }

    /// Polled on the existing runtime owner thread; never from an audio callback.
    pub(crate) fn refresh_stream_artist(&mut self) -> Option<(u64, u64, AudioTrackRef)> {
        if !matches!(
            self.phase,
            AudioPlaybackPhase::Playing | AudioPlaybackPhase::Paused
        ) {
            return None;
        }
        let artist = self.current_stream_status.as_ref()?.artist()?;
        let track = self.current_track.as_mut()?;
        if track.metadata.artist == artist {
            return None;
        }
        track.metadata.artist = artist;
        Some((
            self.current_stream_request_id?,
            self.current_generation?,
            track.clone(),
        ))
    }

    pub(crate) fn unload_for_deletion(
        &mut self,
        paths: &[(String, PathBuf)],
        pending_matches: bool,
    ) -> bool {
        let current_matches = self.current_path.as_ref().is_some_and(|current| {
            paths.iter().any(|(_, path)| {
                crate::file_deletion::path_key(&current.to_string_lossy())
                    == crate::file_deletion::path_key(&path.to_string_lossy())
            })
        });
        if !current_matches && !pending_matches {
            return false;
        }
        self.invalidate_loaded_audio();
        self.pending_load_generation = None;
        self.current_generation = None;
        self.load_generation = self.load_generation.saturating_add(1);
        self.phase = AudioPlaybackPhase::Idle;
        self.clear_error();
        true
    }

    fn invalidate_loaded_audio(&mut self) {
        self.resume_output = false;
        self.muted_pause = false;
        self.visualization_session.clear();
        self.visualization_source_revision = None;
        self.cancel_transport_transition(false);
        self.transport_gain = 1.0;
        self.latest_transport_request_id = None;
        self.transport_settled_request_id = None;
        self.direct = None;
        stop_and_take_sink(&mut self.sink);
        if let Some(status) = self.current_stream_status.take() {
            status.cancel();
        }
        self.current_stream_request_id = None;
        self.current_path = None;
        self.current_track = None;
        self.accumulated = Duration::ZERO;
        self.started_at = None;
    }

    fn install_prepared_sink(&mut self, sink: Sink) {
        self.sink = Some(sink);
        // Preparation may have used the previous track's pause/fade gain.
        // The commit resets transport gain, so synchronize the new sink before play.
        self.apply_effective_volume();
    }

    pub(super) fn set_communication_gain(&mut self, gain: f32) {
        if self.direct.as_ref().is_some_and(|d| !d.floating()) && gain < 1. {
            let _ = self.pause();
        }
        self.communication_gain = gain.clamp(0.0, 1.0);
        self.apply_effective_volume();
    }

    fn apply_effective_volume(&self) {
        let volume = (self.volume * self.transport_gain * self.communication_gain).clamp(0., 1.);
        if let Some(d) = &self.direct {
            if d.floating() {
                d.shared().level.store(
                    (self.volume as f64
                        * self.communication_gain as f64
                        * self.transport_gain as f64)
                        .to_bits(),
                    Ordering::Relaxed,
                )
            }
        }
        let mut gain = 1.;
        if let Some((outgoing, start, length)) = &self.crossfade {
            gain = (start.elapsed().as_secs_f32() / length.as_secs_f32()).min(1.);
            apply_volume_to_sink(outgoing.as_ref(), volume * (1. - gain));
        }
        apply_volume_to_sink(self.sink.as_ref(), volume * gain);
    }

    fn cancel_transport_transition(&mut self, restore_gain: bool) {
        self.crossfade = None;
        self.transport_envelope = None;
        if restore_gain {
            self.transport_gain = 1.0;
            self.apply_effective_volume();
        }
    }

    #[cfg(windows)]
    pub(super) fn selected_endpoint(&self) -> Option<&str> {
        if self.settings.driver() == "ASIO" {
            return None;
        }
        self.settings.endpoint().ok().or_else(|| self.settings.fallback().then_some(""))
    }

    pub(crate) fn handle_output_device_interruption(&mut self) -> AudioPlaybackState {
        let started_at = Instant::now();
        let pausing = self.transport_envelope.as_ref()
            .is_some_and(|envelope| envelope.transition.target == AudioTransportTarget::Paused);
        self.cancel_transport_transition(true);
        let had_output = self.direct.is_some()
            || self.sink.is_some()
            || self.stream_handle.is_some()
            || self.stream.is_some();
        let was_playing = matches!(self.phase, AudioPlaybackPhase::Playing);
        self.resume_output = was_playing && !pausing && self.should_resume_output();
        self.output_device_change_pending = true;
        tracing::info!(
            operation = "audio.runtime.output_device_interrupted",
            phase = ?self.phase,
            position_ms = duration_ms(self.position()),
            had_output,
            "handling immediate output device interruption",
        );

        if had_output || was_playing {
            self.release_output_for_device_change();
        }

        let state = self.state();
        tracing::info!(
            operation = "audio.runtime.output_device_interrupted",
            phase = ?state.phase,
            position_ms = state.position_ms,
            elapsed_ms = started_at.elapsed().as_millis() as u64,
            "handled immediate output device interruption",
        );
        state
    }

    fn should_resume_output(&self) -> bool {
        !self.settings.direct()
            && (self.settings.fallback()
                || (self.settings.profile() == "系统默认"
                    && self
                        .settings
                        .flag("音频输出高级选项/连接新设备时自动切换", false)))
    }

    pub(crate) fn handle_output_device_change(
        &mut self,
        current_signature: Option<String>,
    ) -> AudioPlaybackState {
        let started_at = Instant::now();
        self.cancel_transport_transition(true);
        let previous_signature = self.output_device_signature.clone();
        let interruption_already_handled = std::mem::take(&mut self.output_device_change_pending);
        tracing::info!(
            operation = "audio.runtime.output_device_change",
            previous_signature = previous_signature.as_deref(),
            interruption_already_handled,
            phase = ?self.phase,
            position_ms = duration_ms(self.position()),
            "handling output device change",
        );

        if current_signature == previous_signature && !interruption_already_handled {
            let state = self.state();
            tracing::info!(
                operation = "audio.runtime.output_device_change",
                previous_signature = previous_signature.as_deref(),
                current_signature = current_signature.as_deref(),
                interruption_already_handled,
                phase = ?state.phase,
                position_ms = state.position_ms,
                elapsed_ms = started_at.elapsed().as_millis() as u64,
                "ignored unchanged output device signature",
            );
            return state;
        }

        let resume = std::mem::take(&mut self.resume_output)
            || (matches!(self.phase, AudioPlaybackPhase::Playing) && self.should_resume_output());
        self.output_device_signature = current_signature;
        if !interruption_already_handled
            && (self.direct.is_some()
                || self.sink.is_some()
                || self.stream_handle.is_some()
                || self.stream.is_some())
        {
            self.release_output_for_device_change();
        }
        if resume
            && matches!(self.phase, AudioPlaybackPhase::Paused)
            && !preferences::current().direct()
        {
            if let Err(error) = self.play(None) {
                self.error = Some(error);
            }
        }
        let state = self.state();
        tracing::info!(
            operation = "audio.runtime.output_device_change",
            previous_signature = previous_signature.as_deref(),
            current_signature = self.output_device_signature.as_deref(),
            interruption_already_handled,
            phase = ?state.phase,
            position_ms = state.position_ms,
            elapsed_ms = started_at.elapsed().as_millis() as u64,
            "handled output device change",
        );
        state
    }

    fn release_output_for_device_change(&mut self) {
        let started_at = Instant::now();
        let was_playing = matches!(self.phase, AudioPlaybackPhase::Playing);
        if was_playing {
            self.accumulated = self.position();
            self.started_at = None;
            self.phase = AudioPlaybackPhase::Paused;
        }

        self.visualization_session.clear();
        self.visualization_source_revision = None;
        let sink_release_started_at = Instant::now();
        let had_sink = self.sink.is_some();
        self.direct = None;
        if let Some(sink) = self.sink.take() {
            sink.stop();
        }
        let sink_release_elapsed_ms = sink_release_started_at.elapsed().as_millis() as u64;

        let stream_release_started_at = Instant::now();
        let had_stream = self.stream.is_some();
        self.stream_handle = None;
        self.stream = None;
        let stream_release_elapsed_ms = stream_release_started_at.elapsed().as_millis() as u64;
        tracing::info!(
            operation = "audio.runtime.release_output_for_device_change",
            was_playing,
            had_sink,
            had_stream,
            phase = ?self.phase,
            position_ms = duration_ms(self.accumulated),
            sink_release_elapsed_ms,
            stream_release_elapsed_ms,
            elapsed_ms = started_at.elapsed().as_millis() as u64,
            "released audio output for device change",
        );
    }

    fn open_direct(
        &mut self,
        path: &Path,
        position: Duration,
        prefs: &Settings,
    ) -> Result<Direct, AudioCommandError> {
        if (!prefs.float64() || super::dsd::is_dsd(path))
            && (self.volume != 1.0 || self.communication_gain != 1.0)
        {
            return Err(output_error("独占模式不应用软件音量。请先调低硬件音量，确认无通话衰减后手动将播放器音量设为 100%".into()));
        }
        self.crossfade = None;
        self.direct = None;
        stop_and_take_sink(&mut self.sink);
        self.stream_handle = None;
        self.stream = None;
        thread::sleep(Duration::from_millis(
            prefs.number(&prefs.key("重新配置延迟"), 0., 0., 1000.) as u64,
        ));
        Direct::configured(
            path,
            position,
            prefs.clone(),
            self.dsp.clone(),
            self.volume as f64 * self.communication_gain as f64,
        )
        .map_err(output_error)
    }

    #[cfg(test)]
    fn ensure_output(&mut self) -> Result<&OutputStreamHandle, AudioCommandError> {
        self.ensure_configured_output(&Settings::default())
    }

    fn ensure_configured_output(
        &mut self,
        prefs: &Settings,
    ) -> Result<&OutputStreamHandle, AudioCommandError> {
        let endpoint = prefs.endpoint().map_err(output_error)?;
        if endpoint != self.endpoint {
            self.stream_handle = None;
            self.stream = None;
            self.endpoint = endpoint.to_owned();
        }
        if self.stream_handle.is_none() {
            let started_at = Instant::now();
            tracing::info!(
                operation = "audio.runtime.ensure_output",
                "initializing default output stream",
            );
            let device_lookup_started_at = Instant::now();
            thread::sleep(Duration::from_millis(prefs.number(
                &prefs.key("重新配置延迟"),
                0.,
                0.,
                1000.,
            ) as u64));
            let device = prefs.device().map_err(output_error)?;
            let device_lookup_elapsed_ms = device_lookup_started_at.elapsed().as_millis() as u64;
            let stream_init_started_at = Instant::now();
            let config = device
                .default_output_config()
                .map_err(|e| output_error(e.to_string()))?;
            let (stream, stream_handle) =
                OutputStream::try_from_device_config(&device, config.clone()).map_err(|error| {
                    tracing::warn!(
                        operation = "audio.runtime.ensure_output",
                        elapsed_ms = started_at.elapsed().as_millis() as u64,
                        device_lookup_elapsed_ms,
                        stream_init_elapsed_ms =
                            stream_init_started_at.elapsed().as_millis() as u64,
                        error = %error,
                        "failed to initialize default output stream",
                    );
                    audio_error(
                        AudioErrorCode::PlaybackInitFailed,
                        format!("Failed to initialize audio output: {error}"),
                        true,
                    )
                })?;
            let stream_init_elapsed_ms = stream_init_started_at.elapsed().as_millis() as u64;
            self.output_rate = config.sample_rate().0;
            preferences::record(format!(
                "共享输出 · {} · {} Hz · {} 声道 · {:?}",
                device.name().unwrap_or_default(),
                self.output_rate,
                config.channels(),
                config.sample_format()
            ));
            self.stream = Some(stream);
            self.stream_handle = Some(stream_handle);
            tracing::info!(
                operation = "audio.runtime.ensure_output",
                output_device_signature = self.output_device_signature.as_deref(),
                device_lookup_elapsed_ms,
                stream_init_elapsed_ms,
                elapsed_ms = started_at.elapsed().as_millis() as u64,
                "initialized default output stream",
            );
        }
        self.stream_handle.as_ref().ok_or_else(|| {
            tracing::error!(
                operation = "audio.runtime.ensure_output",
                "audio output handle is unavailable after initialization",
            );
            audio_error(
                AudioErrorCode::InternalError,
                "Audio output handle is unavailable",
                true,
            )
        })
    }

    fn rebuild_sink(&mut self, position: Duration, play: bool) -> Result<(), AudioCommandError> {
        let started_at = Instant::now();
        let path = self.current_path.clone().ok_or_else(|| {
            audio_error(
                AudioErrorCode::NoTrackLoaded,
                "No audio track is loaded",
                true,
            )
        })?;
        let position = if super::network::is_stream(&path.to_string_lossy()) {
            Duration::ZERO
        } else {
            position
        };
        tracing::info!(
            operation = "audio.runtime.rebuild_sink",
            path = %path.display(),
            position_ms = duration_ms(position),
            play,
            "rebuilding audio sink",
        );
        let prefs = if self.direct.is_some() || self.sink.is_some() {
            self.settings.clone()
        } else {
            preferences::current()
        };
        self.settings = prefs.clone();
        if prefs.direct() || super::dsd::is_dsd(&path) {
            if super::network::is_stream(&path.to_string_lossy())
                || super::virtual_track::physical(&path) != path
            {
                return Err(output_error("独占模式不支持网络流和虚拟音轨".into()));
            }
            let direct = self.open_direct(&path, position, &prefs)?;
            if play {
                direct.play();
            }
            self.direct = Some(direct);
            return Ok(());
        }
        let handle = self.ensure_configured_output(&prefs)?;
        let sink = Sink::try_new(handle).map_err(|error| {
            tracing::warn!(
                operation = "audio.runtime.rebuild_sink",
                path = %path.display(),
                error = %error,
                "failed to create audio sink",
            );
            audio_error(
                AudioErrorCode::PlaybackInitFailed,
                format!("Failed to create audio sink: {error}"),
                true,
            )
        })?;
        let (source, stream_status) = if super::network::is_stream(&path.to_string_lossy()) {
            let epoch = self.network_epoch;
            let (source, status) = super::network::open_with_status(&path, || {
                super::network::cancellation_epoch() != epoch
            })?;
            (shared_source(source, &path, &prefs, true), Some(status))
        } else {
            (
                shared_source(open_source_fast(&path)?, &path, &prefs, false),
                None,
            )
        };
        let source = super::dsp::configured(source, Arc::clone(&self.dsp), &prefs);
        let source = super::resample::convert(source, &prefs, self.output_rate);
        let (source, visualization_revision) = if let (Some(tx), Some(generation), Some(track)) = (
            &self.visualization_tx,
            self.current_generation,
            &self.current_track,
        ) {
            let revision = self.visualization_session.next_revision();
            let (source, source_revision) =
                tap_source(source, tx.clone(), generation, track.id.clone(), revision);
            (source, Some((revision, source_revision)))
        } else {
            (source, None)
        };

        self.visualization_session.clear();
        self.visualization_source_revision = None;
        if let Some(previous) = self.sink.take() {
            previous.stop();
        }
        apply_volume_to_sink(
            Some(&sink),
            self.volume * self.transport_gain * self.communication_gain,
        );
        configure_rebuilt_sink(&sink, source, position, play).map_err(|error| {
            tracing::warn!(
                operation = "audio.runtime.rebuild_sink",
                path = %path.display(),
                position_ms = duration_ms(position),
                error = %error,
                "failed to seek rebuilt audio sink",
            );
            audio_error(
                AudioErrorCode::UnsupportedOperation,
                format!("Audio source does not support seeking: {error}"),
                true,
            )
        })?;
        self.sink = Some(sink);
        self.current_stream_status = stream_status;
        if let Some(status) = &self.current_stream_status {
            if status.artist().is_none() {
                // A restarted connection must clear the prior programme's
                // author through the same change event, not silently in Track.
                status.set_artist(None);
            }
        }
        self.accumulated = position;
        if let Some((revision, source_revision)) = visualization_revision {
            self.visualization_source_revision = Some(source_revision);
            self.visualization_session.activate(revision);
        }
        tracing::info!(
            operation = "audio.runtime.rebuild_sink",
            elapsed_ms = started_at.elapsed().as_millis() as u64,
            position_ms = duration_ms(position),
            play,
            "rebuilt audio sink",
        );
        Ok(())
    }

    fn is_segment(&self) -> bool {
        self.current_path
            .as_ref()
            .is_some_and(|path| super::virtual_track::physical(path) != path)
    }

    pub(super) fn gapless_target(
        &self,
        generation: u64,
    ) -> Option<(Arc<super::render::Shared>, Settings)> {
        if self.current_generation != Some(generation) || !self.settings.gapless() {
            return None;
        }
        Some((self.direct.as_ref()?.shared(), self.settings.clone()))
    }
    fn state(&mut self) -> AudioPlaybackState {
        if self.direct.as_ref().and_then(Direct::handoff).is_some() {
            self.accumulated = self
                .current_track
                .as_ref()
                .and_then(|t| t.duration_ms)
                .map(Duration::from_millis)
                .unwrap_or(self.accumulated);
            self.started_at = None;
            self.phase = AudioPlaybackPhase::Ended;
        } else if self.direct.as_ref().is_some_and(Direct::done) {
            self.accumulated = self.position();
            let direct = self.direct.take().unwrap();
            self.started_at = None;
            if let Some(error) = direct.error() {
                self.error = Some(output_error(error));
                self.phase = AudioPlaybackPhase::Error;
            } else {
                self.phase = AudioPlaybackPhase::Ended;
            }
        }
        if matches!(
            self.phase,
            AudioPlaybackPhase::Playing | AudioPlaybackPhase::Paused
        ) {
            let network_error = self
                .current_stream_status
                .as_ref()
                .and_then(|status| status.error());
            if let Some(error) = network_error {
                self.direct = None;
                if let Some(sink) = self.sink.take() {
                    sink.stop();
                }
                self.accumulated = self.position();
                self.started_at = None;
                self.phase = AudioPlaybackPhase::Error;
                self.error = Some(error);
            }
        }
        if matches!(self.phase, AudioPlaybackPhase::Playing) {
            if let Some(sink) = &self.sink {
                if sink.empty() {
                    self.transport_envelope = None;
                    self.transport_gain = 1.0;
                    self.phase = AudioPlaybackPhase::Ended;
                    self.started_at = None;
                    if let Some(duration_ms) = self
                        .current_track
                        .as_ref()
                        .and_then(|track| track.duration_ms)
                    {
                        self.accumulated = Duration::from_millis(duration_ms);
                    }
                }
            }
        }
        let position = self.position();

        AudioPlaybackState {
            phase: self.phase,
            generation: self.current_generation,
            current_track_id: self.current_track.as_ref().map(|track| track.id.clone()),
            position_ms: duration_ms(position),
            gapless: self.direct.is_some() && self.settings.gapless(),
            playback_rate: if self.direct.as_ref().is_some_and(|d| !d.floating()) {
                1.0
            } else {
                self.playback_rate
            },
            advance_ms: self.settings.automatic(self.is_segment()),
            gap_ms: if self.settings.direct() || self.is_segment() {
                0
            } else {
                self.settings.fade_ms("音轨间静音", 0., 5000.)
            },
            preload_ms: if self.settings.direct() {
                0
            } else {
                self.settings.fade_ms("预先加载无间隙音轨", 0., 5000.)
            },
            output_delay_ms: self.settings.number(
                &self.settings.key("可视化、歌词时延"),
                0.,
                0.,
                2500.,
            ) as u32,
            duration_ms: self
                .current_track
                .as_ref()
                .and_then(|track| track.duration_ms),
            volume: self.volume,
            transport_transition: self
                .transport_envelope
                .as_ref()
                .map(|envelope| envelope.transition.clone()),
            transport_settled_request_id: self.transport_settled_request_id,
            error: self.error.clone(),
        }
    }

    fn position(&self) -> Duration {
        let base = self.accumulated;
        let playing_delta = if matches!(self.phase, AudioPlaybackPhase::Playing) {
            self.started_at
                .map(|started_at| {
                    started_at.elapsed().mul_f64(
                        if self.direct.as_ref().is_some_and(|d| !d.floating()) {
                            1.0
                        } else {
                            self.playback_rate
                        },
                    )
                })
                .unwrap_or_default()
        } else {
            Duration::ZERO
        };
        let position = base.saturating_add(playing_delta);
        if let Some(duration_ms) = self
            .current_track
            .as_ref()
            .and_then(|track| track.duration_ms)
        {
            position.min(Duration::from_millis(duration_ms))
        } else {
            position
        }
    }

    fn fail<T>(
        &mut self,
        code: AudioErrorCode,
        message: impl Into<String>,
        recoverable: bool,
    ) -> Result<T, AudioCommandError> {
        let error = audio_error(code, message, recoverable);
        tracing::warn!(
            operation = "audio.runtime.fail",
            error_code = ?error.code,
            recoverable = error.recoverable,
            error = %error.message,
            "audio runtime entered error state",
        );
        self.phase = AudioPlaybackPhase::Error;
        self.error = Some(error.clone());
        Err(error)
    }

    fn clear_error(&mut self) {
        self.error = None;
    }
}

fn output_error(message: String) -> AudioCommandError {
    preferences::record(message.clone());
    audio_error(AudioErrorCode::PlaybackInitFailed, message, true)
}

fn shared_source(source: AudioSource, path: &Path, prefs: &Settings, stream: bool) -> AudioSource {
    use rodio::Source;
    let gain = super::metadata::configured_gain(path, prefs, stream);
    preferences::record(format!(
        "解码 · {} Hz · {} 声道 · 共享链路 16 位 · 增益 {:.2} dB",
        source.sample_rate(),
        source.channels(),
        20. * gain.log10()
    ));
    if gain == 1. {
        source
    } else {
        Box::new(source.amplify(gain))
    }
}

fn configure_rebuilt_sink(
    sink: &impl RebuiltSink,
    source: AudioSource,
    position: Duration,
    play: bool,
) -> Result<(), rodio::source::SeekError> {
    // `rodio::Sink::try_new` starts in the playing state. Pause before
    // appending the source so a paused seek cannot leak samples while the
    // decoder is being positioned. Playing seeks resume only after the seek
    // has completed.
    sink.pause_for_preparation();
    sink.append_source(source);
    if !position.is_zero() {
        sink.seek_to(position)?;
    }
    if play {
        sink.start_playback();
    }
    Ok(())
}

fn clamp_position_ms(position_ms: u64, duration_ms: Option<u64>) -> Duration {
    let target_ms = duration_ms
        .map(|duration_ms| position_ms.min(duration_ms))
        .unwrap_or(position_ms);
    Duration::from_millis(target_ms)
}

#[cfg(test)]
mod tests {
    use std::{
        cell::{Cell, RefCell},
        rc::Rc,
        sync::mpsc,
        time::{SystemTime, UNIX_EPOCH},
    };

    use rodio::source::Zero;

    use super::*;

    #[test]
    fn deletion_unloads_current_and_pending_generations_without_resurrection() {
        let mut runtime = AudioRuntime::default();
        runtime.current_path = Some(PathBuf::from("selected.flac"));
        runtime.current_track = Some(loaded_test_track());
        runtime.current_generation = Some(4);
        runtime.pending_load_generation = Some(5);
        runtime.phase = AudioPlaybackPhase::Playing;
        let paths = vec![("selected.flac".to_string(), PathBuf::from("selected.flac"))];
        assert!(runtime.unload_for_deletion(&paths, false));
        assert!(runtime.current_path.is_none());
        assert!(runtime.current_track.is_none());
        assert!(runtime.current_generation.is_none());
        assert!(runtime.pending_load_generation.is_none());
        assert_eq!(runtime.get_state().phase, AudioPlaybackPhase::Idle);
        assert!(!runtime.complete_load(
            5,
            PathBuf::from("selected.flac"),
            &Ok(loaded_test_track())
        ));
        let generation = runtime.start_load(Path::new("pending.flac"));
        assert!(runtime.unload_for_deletion(&[], true));
        assert!(!runtime.complete_load(
            generation,
            PathBuf::from("pending.flac"),
            &Ok(loaded_test_track())
        ));
        assert!(runtime.current_track.is_none());
    }

    #[test]
    fn deletion_of_another_file_preserves_current_playback_identity() {
        let mut runtime = AudioRuntime::default();
        runtime.current_path = Some(PathBuf::from("playing.flac"));
        runtime.current_track = Some(loaded_test_track());
        runtime.current_generation = Some(4);
        runtime.phase = AudioPlaybackPhase::Paused;
        assert!(!runtime
            .unload_for_deletion(&[("other.flac".into(), PathBuf::from("other.flac"))], false));
        assert_eq!(runtime.current_generation, Some(4));
        assert_eq!(runtime.get_state().phase, AudioPlaybackPhase::Paused);
    }

    #[derive(Debug, PartialEq, Eq)]
    enum SinkAction {
        Pause,
        Append,
        Seek(Duration),
        Play,
    }

    #[derive(Default)]
    struct RecordingSink {
        actions: RefCell<Vec<SinkAction>>,
        fail_seek: Cell<bool>,
    }

    impl RebuiltSink for RecordingSink {
        fn pause_for_preparation(&self) {
            self.actions.borrow_mut().push(SinkAction::Pause);
        }

        fn append_source(&self, source: AudioSource) {
            drop(source);
            self.actions.borrow_mut().push(SinkAction::Append);
        }

        fn seek_to(&self, position: Duration) -> Result<(), rodio::source::SeekError> {
            self.actions.borrow_mut().push(SinkAction::Seek(position));
            if self.fail_seek.get() {
                return Err(rodio::source::SeekError::NotSupported {
                    underlying_source: "test source",
                });
            }
            Ok(())
        }

        fn start_playback(&self) {
            self.actions.borrow_mut().push(SinkAction::Play);
        }
    }

    fn silent_test_source() -> AudioSource {
        Box::new(Zero::<i16>::new_samples(2, 44_100, 2))
    }

    struct RecordingStopSink(Rc<Cell<bool>>);

    impl StoppableSink for RecordingStopSink {
        fn stop_sink(&self) {
            self.0.set(true);
        }
    }

    #[derive(Default)]
    struct RecordingVolumeSink {
        volume: Cell<Option<f32>>,
    }

    #[test]
    fn equalizer_rate_preserves_elapsed_time_on_rebase_and_pause() {
        let mut runtime = AudioRuntime {
            phase: AudioPlaybackPhase::Playing,
            accumulated: Duration::from_secs(4),
            started_at: Some(Instant::now() - Duration::from_secs(2)),
            ..AudioRuntime::default()
        };
        let speed = |speed| {
            serde_json::from_value::<super::super::dsp::Input>(serde_json::json!({
                "curve":{"graphic":false,"gain":0,"bass":0,"treble":0,"bands":[]},
                "mix":{"balance":0,"stereo":0,"mono":false,"tempo":true,"speed":speed},
                "eq":true,"tone":true,"limiter":true,"reverb":false,"room":[0,0,0,0,0,0,0]
            }))
            .unwrap()
        };
        assert!(runtime.set_equalizer(speed(0.5)).unwrap());
        assert!((6000..6200).contains(&runtime.get_state().position_ms));
        runtime.started_at = Some(Instant::now() - Duration::from_secs(4));
        assert!(runtime.set_equalizer(speed(2.0)).unwrap());
        assert!((8000..8300).contains(&runtime.get_state().position_ms));
        runtime.started_at = Some(Instant::now() - Duration::from_secs(1));
        assert!((10000..10400).contains(&runtime.get_state().position_ms));
        runtime.accumulated = runtime.position();
        runtime.phase = AudioPlaybackPhase::Paused;
        let pos = runtime.position();
        assert!(runtime.set_equalizer(speed(1.0)).unwrap());
        assert_eq!(runtime.position(), pos);
        assert!(runtime.set_equalizer(speed(3.0)).is_err());
        assert_eq!(runtime.get_state().playback_rate, 1.0);
    }

    #[test]
    fn runtime_request_does_not_inline_parsed_track_metadata() {
        assert!(
            std::mem::size_of::<AudioRuntimeRequest>() < std::mem::size_of::<AudioTrackRef>(),
            "parsed track results should stay behind indirection in runtime messages"
        );
    }

    impl VolumeSink for RecordingVolumeSink {
        fn set_sink_volume(&self, volume: f32) {
            self.volume.set(Some(volume));
        }
    }

    fn loaded_test_track() -> AudioTrackRef {
        AudioTrackRef {
            station_name: None,
            source_kind: None,
            id: "old-track".to_string(),
            source_path: "old.flac".to_string(),
            file_name: "old.flac".to_string(),
            duration_ms: Some(60_000),
            metadata: crate::audio::types::AudioTrackMetadata::default(),
        }
    }

    #[test]
    fn paused_seek_prepares_sink_without_starting_audio_output() {
        let sink = RecordingSink::default();
        let position = Duration::from_secs(12);

        configure_rebuilt_sink(&sink, silent_test_source(), position, false)
            .expect("paused seek sink should be configured");

        assert_eq!(
            *sink.actions.borrow(),
            vec![
                SinkAction::Pause,
                SinkAction::Append,
                SinkAction::Seek(position),
            ]
        );
    }

    #[test]
    fn bookmark_preparation_positions_source_before_latest_intent_starts_it() {
        for (requested_ms, duration_ms, expected_ms) in [
            (0, Some(60_000), 0),
            (58_000, Some(60_000), 58_000),
            (103_000, Some(60_000), 60_000),
            (103_000, None, 103_000),
        ] {
            let sink = RecordingSink::default();
            let position = clamp_position_ms(requested_ms, duration_ms);
            configure_rebuilt_sink(&sink, silent_test_source(), position, false)
                .expect("bookmark source should prepare before commit");
            assert_eq!(position, Duration::from_millis(expected_ms));
            assert!(!sink.actions.borrow().contains(&SinkAction::Play));
            let latest_intent = LatestLoadAndPlayIntent::default();
            latest_intent.register(5).unwrap();
            latest_intent
                .commit_if_latest(5, || sink.start_playback())
                .unwrap();
            let mut expected = vec![SinkAction::Pause, SinkAction::Append];
            if expected_ms > 0 {
                expected.push(SinkAction::Seek(position));
            }
            expected.push(SinkAction::Play);
            assert_eq!(*sink.actions.borrow(), expected);
        }
    }

    #[test]
    fn bookmark_preparation_seek_failure_never_starts_output() {
        let sink = RecordingSink::default();
        sink.fail_seek.set(true);
        let result =
            configure_rebuilt_sink(&sink, silent_test_source(), Duration::from_secs(58), true);
        assert!(result.is_err());
        assert!(!sink.actions.borrow().contains(&SinkAction::Play));
    }

    #[test]
    fn superseded_commit_does_not_stop_old_sink_or_start_prepared_sink() {
        let latest_intent = LatestLoadAndPlayIntent::default();
        latest_intent.register(1).expect("A should register");
        latest_intent.register(2).expect("B should supersede A");
        let old_sink_stopped = Rc::new(Cell::new(false));
        let mut old_sink = Some(RecordingStopSink(Rc::clone(&old_sink_stopped)));
        let prepared_sink = RecordingSink::default();
        configure_rebuilt_sink(&prepared_sink, silent_test_source(), Duration::ZERO, false)
            .expect("replacement should prepare while paused");

        let result = latest_intent.commit_if_latest(1, || {
            stop_and_take_sink(&mut old_sink);
            prepared_sink.start_playback();
        });

        assert_eq!(
            result.expect_err("A must not cross the commit fence").code,
            AudioErrorCode::Superseded,
        );
        assert!(!old_sink_stopped.get());
        assert_eq!(
            *prepared_sink.actions.borrow(),
            vec![SinkAction::Pause, SinkAction::Append],
        );
    }

    #[test]
    fn playing_seek_starts_only_after_source_is_positioned() {
        let sink = RecordingSink::default();
        let position = Duration::from_secs(12);

        configure_rebuilt_sink(&sink, silent_test_source(), position, true)
            .expect("playing seek sink should be configured");

        assert_eq!(
            *sink.actions.borrow(),
            vec![
                SinkAction::Pause,
                SinkAction::Append,
                SinkAction::Seek(position),
                SinkAction::Play,
            ]
        );
    }

    #[test]
    fn stop_and_take_sink_stops_before_discarding_the_slot() {
        let stopped = Rc::new(Cell::new(false));
        let mut slot = Some(RecordingStopSink(Rc::clone(&stopped)));

        stop_and_take_sink(&mut slot);

        assert!(stopped.get());
        assert!(slot.is_none());
    }

    #[test]
    fn volume_change_is_applied_to_an_existing_sink_immediately() {
        let sink = RecordingVolumeSink::default();

        apply_volume_to_sink(Some(&sink), 0.35);

        assert_eq!(sink.volume.get(), Some(0.35));
    }

    #[test]
    fn set_volume_without_sink_updates_runtime_and_returned_state() {
        let mut runtime = AudioRuntime::default();

        let state = runtime
            .set_volume(AudioSetVolumeInput { volume: 0.4 })
            .expect("valid normalized volume should be accepted");

        assert_eq!(runtime.volume, 0.4);
        assert_eq!(state.volume, 0.4);
        assert_eq!(state.phase, AudioPlaybackPhase::Idle);
    }

    #[test]
    fn stored_volume_is_used_for_a_later_sink_rebuild() {
        let mut runtime = AudioRuntime::default();
        runtime
            .set_volume(AudioSetVolumeInput { volume: 0.25 })
            .expect("valid normalized volume should be accepted");
        let rebuilt_sink = RecordingVolumeSink::default();

        apply_volume_to_sink(Some(&rebuilt_sink), runtime.volume);

        assert_eq!(rebuilt_sink.volume.get(), Some(0.25));
    }

    #[test]
    fn set_volume_accepts_normalized_range_boundaries() {
        let mut runtime = AudioRuntime::default();

        let muted = runtime
            .set_volume(AudioSetVolumeInput { volume: 0.0 })
            .expect("zero volume should be accepted");
        let full = runtime
            .set_volume(AudioSetVolumeInput { volume: 1.0 })
            .expect("full volume should be accepted");

        assert_eq!(muted.volume, 0.0);
        assert_eq!(full.volume, 1.0);
    }

    #[test]
    fn set_volume_rejects_invalid_values_without_mutating_runtime_state() {
        for invalid_volume in [-0.01, 1.01, f32::NAN, f32::INFINITY, f32::NEG_INFINITY] {
            let mut runtime = AudioRuntime {
                phase: AudioPlaybackPhase::Paused,
                volume: 0.6,
                ..AudioRuntime::default()
            };

            let error = runtime
                .set_volume(AudioSetVolumeInput {
                    volume: invalid_volume,
                })
                .expect_err("invalid volume should be rejected");

            assert_eq!(error.code, AudioErrorCode::InvalidVolume);
            assert!(error.recoverable);
            assert_eq!(runtime.volume, 0.6);
            assert_eq!(runtime.phase, AudioPlaybackPhase::Paused);
            assert!(runtime.error.is_none());
        }
    }

    fn transition_input(
        request_id: u64,
        target: AudioTransportTarget,
        duration_ms: u64,
    ) -> AudioTransitionPlaybackInput {
        AudioTransitionPlaybackInput {
            request_id,
            expected_track_id: "old-track".to_owned(),
            target,
            duration_ms,
        }
    }

    #[test]
    fn pause_transition_keeps_playing_until_ramp_deadline() {
        let mut runtime = AudioRuntime {
            current_track: Some(loaded_test_track()),
            phase: AudioPlaybackPhase::Playing,
            started_at: Some(Instant::now()),
            ..AudioRuntime::default()
        };
        let accepted = runtime
            .transition_playback(transition_input(1, AudioTransportTarget::Paused, 500))
            .expect("pause transition should be accepted");
        let started_at = runtime.transport_envelope.as_ref().unwrap().started_at;

        assert_eq!(accepted.phase, AudioPlaybackPhase::Playing);
        assert!(accepted.transport_transition.is_some());
        assert!(!runtime.advance_transport_transition(started_at + Duration::from_millis(499)));
        assert_eq!(runtime.phase, AudioPlaybackPhase::Playing);
        assert!(runtime.advance_transport_transition(started_at + Duration::from_millis(500)));
        assert_eq!(runtime.phase, AudioPlaybackPhase::Paused);
        assert_eq!(runtime.transport_gain, 0.0);
        assert!(runtime.get_state().transport_transition.is_none());
    }

    #[test]
    fn play_envelope_has_no_full_volume_first_frame() {
        let started_at = Instant::now();
        let envelope = TransportEnvelope {
            transition: AudioTransportTransition {
                request_id: 2,
                target: AudioTransportTarget::Playing,
                duration_ms: 500,
            },
            from_gain: 0.0,
            to_gain: 1.0,
            started_at,
            duration: Duration::from_millis(500),
        };

        assert_eq!(envelope.sample_at(started_at).gain, 0.0);
        assert_eq!(play_transition_start_gain(false, false, 1.0), 0.0);
        assert_eq!(play_transition_start_gain(false, true, 1.0), 0.0);
        assert_eq!(play_transition_start_gain(true, false, 0.4), 0.4);
        assert_eq!(
            envelope
                .sample_at(started_at + Duration::from_millis(250))
                .gain,
            0.5
        );
        assert_eq!(
            envelope
                .sample_at(started_at + Duration::from_millis(500))
                .completed_target,
            Some(AudioTransportTarget::Playing)
        );
    }

    #[test]
    fn user_volume_is_not_polluted_by_transport_gain() {
        let mut runtime = AudioRuntime {
            transport_gain: 0.25,
            ..AudioRuntime::default()
        };

        let state = runtime
            .set_volume(AudioSetVolumeInput { volume: 0.6 })
            .expect("volume should remain independently writable during fade");

        assert_eq!(runtime.transport_gain, 0.25);
        assert_eq!(runtime.volume, 0.6);
        assert_eq!(state.volume, 0.6);
    }

    #[test]
    fn replacement_sink_restores_user_volume_after_paused_or_fading_track() {
        for (phase, old_gain) in [
            (AudioPlaybackPhase::Paused, 0.0),
            (AudioPlaybackPhase::Playing, 0.4),
        ] {
            let mut runtime = AudioRuntime {
                phase,
                volume: 0.6,
                transport_gain: old_gain,
                ..AudioRuntime::default()
            };
            let (sink, _queue) = Sink::new_idle();
            // Preparation inherits the outgoing track's gain before the
            // latest-intent commit invalidates that track.
            sink.set_volume(runtime.volume * runtime.transport_gain);

            runtime.invalidate_loaded_audio();
            runtime.install_prepared_sink(sink);

            assert_eq!(runtime.transport_gain, 1.0);
            assert_eq!(runtime.sink.as_ref().unwrap().volume(), 0.6);
        }
    }

    #[test]
    fn zero_duration_pause_is_immediate_and_has_no_transition_state() {
        let mut runtime = AudioRuntime {
            current_track: Some(loaded_test_track()),
            phase: AudioPlaybackPhase::Playing,
            started_at: Some(Instant::now()),
            ..AudioRuntime::default()
        };

        let state = runtime
            .transition_playback(transition_input(3, AudioTransportTarget::Paused, 0))
            .expect("zero duration transition should be accepted");

        assert_eq!(state.phase, AudioPlaybackPhase::Paused);
        assert!(state.transport_transition.is_none());
        assert_eq!(state.transport_settled_request_id, Some(3));
        assert_eq!(runtime.transport_gain, 0.0);
    }

    #[test]
    fn interrupted_envelopes_reverse_continuously_with_remaining_distance_duration() {
        let mut runtime = AudioRuntime {
            current_track: Some(loaded_test_track()),
            phase: AudioPlaybackPhase::Playing,
            started_at: Some(Instant::now()),
            volume: 0.63,
            ..AudioRuntime::default()
        };

        runtime.latest_transport_request_id = Some(10);
        runtime.install_transport_envelope(
            transition_input(10, AudioTransportTarget::Paused, 500),
            1.0,
            0.0,
        );
        let pause_started_at = runtime.transport_envelope.as_ref().unwrap().started_at;
        assert!(
            !runtime.advance_transport_transition(pause_started_at + Duration::from_millis(250))
        );
        assert!((runtime.transport_gain - 0.5).abs() < 0.001);

        runtime.latest_transport_request_id = Some(11);
        runtime.install_transport_envelope(
            transition_input(11, AudioTransportTarget::Playing, 500),
            runtime.transport_gain,
            1.0,
        );
        let play_envelope = runtime.transport_envelope.as_ref().unwrap();
        assert!((play_envelope.from_gain - 0.5).abs() < 0.001);
        assert_eq!(play_envelope.transition.duration_ms, 250);
        assert_eq!(play_envelope.duration, Duration::from_millis(250));
        let play_started_at = play_envelope.started_at;
        assert!(!runtime.advance_transport_transition(play_started_at + Duration::from_millis(125)));
        assert!((runtime.transport_gain - 0.75).abs() < 0.001);

        runtime.latest_transport_request_id = Some(12);
        runtime.install_transport_envelope(
            transition_input(12, AudioTransportTarget::Paused, 500),
            runtime.transport_gain,
            0.0,
        );
        let second_pause = runtime.transport_envelope.as_ref().unwrap();
        assert!((second_pause.from_gain - 0.75).abs() < 0.001);
        assert_eq!(second_pause.transition.duration_ms, 375);
        assert_eq!(runtime.volume, 0.63);
    }

    #[test]
    fn out_of_order_or_duplicate_request_cannot_replace_latest_envelope() {
        let mut runtime = AudioRuntime {
            current_track: Some(loaded_test_track()),
            phase: AudioPlaybackPhase::Playing,
            started_at: Some(Instant::now()),
            ..AudioRuntime::default()
        };
        runtime
            .transition_playback(transition_input(22, AudioTransportTarget::Paused, 500))
            .expect("latest transition should be accepted");
        let started_at = runtime.transport_envelope.as_ref().unwrap().started_at;
        runtime.advance_transport_transition(started_at + Duration::from_millis(100));
        let gain_before_stale_request = runtime.transport_gain;
        let envelope_before_stale_request = runtime.transport_envelope.clone().unwrap();

        for stale_request_id in [21, 22] {
            let state = runtime
                .transition_playback(transition_input(
                    stale_request_id,
                    AudioTransportTarget::Playing,
                    500,
                ))
                .expect("stale transition should be suppressed as a no-op");
            let envelope = runtime.transport_envelope.as_ref().unwrap();
            assert_eq!(envelope.transition.request_id, 22);
            assert_eq!(
                envelope.started_at,
                envelope_before_stale_request.started_at
            );
            assert!((runtime.transport_gain - gain_before_stale_request).abs() < f32::EPSILON);
            assert_eq!(state.transport_transition.unwrap().request_id, 22);
        }
    }

    #[test]
    fn only_latest_completion_updates_settled_request_id() {
        let mut runtime = AudioRuntime {
            current_track: Some(loaded_test_track()),
            phase: AudioPlaybackPhase::Playing,
            started_at: Some(Instant::now()),
            ..AudioRuntime::default()
        };
        runtime.latest_transport_request_id = Some(31);
        runtime.install_transport_envelope(
            transition_input(31, AudioTransportTarget::Paused, 500),
            1.0,
            0.0,
        );
        let started_at = runtime.transport_envelope.as_ref().unwrap().started_at;

        runtime.latest_transport_request_id = Some(32);
        let phase_before_stale_completion = runtime.phase;
        let gain_before_stale_completion = runtime.transport_gain;
        runtime.complete_transport_target(AudioTransportTarget::Paused, 31);
        assert_eq!(runtime.transport_settled_request_id, None);
        assert_eq!(runtime.phase, phase_before_stale_completion);
        assert_eq!(runtime.transport_gain, gain_before_stale_completion);

        runtime.phase = AudioPlaybackPhase::Playing;
        runtime.started_at = Some(Instant::now());
        runtime.transport_gain = 1.0;
        runtime.latest_transport_request_id = Some(31);
        runtime.transport_envelope = Some(TransportEnvelope {
            transition: AudioTransportTransition {
                request_id: 31,
                target: AudioTransportTarget::Paused,
                duration_ms: 500,
            },
            from_gain: 1.0,
            to_gain: 0.0,
            started_at,
            duration: Duration::from_millis(500),
        });
        assert!(runtime.advance_transport_transition(started_at + Duration::from_millis(500)));
        assert_eq!(runtime.transport_settled_request_id, Some(31));
        assert_eq!(runtime.get_state().transport_settled_request_id, Some(31));
    }

    #[test]
    fn cancellation_preserves_request_fence_until_track_is_replaced() {
        let mut runtime = AudioRuntime {
            current_track: Some(loaded_test_track()),
            phase: AudioPlaybackPhase::Playing,
            started_at: Some(Instant::now()),
            ..AudioRuntime::default()
        };
        runtime
            .transition_playback(transition_input(40, AudioTransportTarget::Paused, 500))
            .expect("transition should start");
        runtime.stop().expect("stop should cancel transition");
        let phase_after_stop = runtime.phase;

        runtime
            .transition_playback(transition_input(40, AudioTransportTarget::Playing, 500))
            .expect("duplicate request after cancellation should be ignored");
        assert_eq!(runtime.phase, phase_after_stop);
        assert!(runtime.transport_envelope.is_none());
        assert_eq!(runtime.latest_transport_request_id, Some(40));

        runtime.invalidate_loaded_audio();
        assert_eq!(runtime.latest_transport_request_id, None);
        assert_eq!(runtime.transport_settled_request_id, None);
    }

    #[test]
    fn duration_scales_to_remaining_normalized_gain_distance() {
        assert_eq!(scaled_transport_duration_ms(500, 0.5, 1.0), 250);
        assert_eq!(scaled_transport_duration_ms(500, 0.25, 0.0), 125);
        assert_eq!(scaled_transport_duration_ms(500, 0.333, 1.0), 333);
        assert_eq!(scaled_transport_duration_ms(0, 0.0, 1.0), 0);
        assert_eq!(scaled_transport_duration_ms(500, 0.4, 0.4), 0);
    }

    #[test]
    fn legacy_cancel_restores_transport_gain() {
        let mut runtime = AudioRuntime {
            current_track: Some(loaded_test_track()),
            phase: AudioPlaybackPhase::Playing,
            started_at: Some(Instant::now()),
            ..AudioRuntime::default()
        };
        runtime
            .transition_playback(transition_input(4, AudioTransportTarget::Paused, 500))
            .expect("pause transition should be accepted");
        let started_at = runtime.transport_envelope.as_ref().unwrap().started_at;
        runtime.advance_transport_transition(started_at + Duration::from_millis(250));
        assert!((runtime.transport_gain - 0.5).abs() < 0.001);

        runtime.stop().expect("legacy stop should cancel fade");

        assert_eq!(runtime.transport_gain, 1.0);
        assert!(runtime.transport_envelope.is_none());
    }

    #[test]
    fn latest_same_target_restarts_continuously_from_current_gain() {
        let mut runtime = AudioRuntime {
            current_track: Some(loaded_test_track()),
            phase: AudioPlaybackPhase::Playing,
            started_at: Some(Instant::now()),
            ..AudioRuntime::default()
        };
        runtime
            .transition_playback(transition_input(5, AudioTransportTarget::Paused, 500))
            .expect("first pause transition should be accepted");
        runtime.transport_envelope.as_mut().unwrap().started_at =
            Instant::now() - Duration::from_millis(200);
        runtime.advance_transport_transition(Instant::now());
        let continuous_gain = runtime.transport_gain;

        let state = runtime
            .transition_playback(transition_input(6, AudioTransportTarget::Paused, 500))
            .expect("latest transition should replace the prior request");

        let envelope = runtime.transport_envelope.as_ref().unwrap();
        assert_eq!(envelope.transition.request_id, 6);
        assert!((envelope.from_gain - continuous_gain).abs() < 0.01);
        assert_eq!(state.transport_transition.unwrap().request_id, 6);
    }

    #[test]
    fn stale_track_transition_is_rejected_without_mutating_runtime() {
        let mut runtime = AudioRuntime {
            current_track: Some(loaded_test_track()),
            phase: AudioPlaybackPhase::Playing,
            transport_gain: 0.7,
            ..AudioRuntime::default()
        };
        let before_phase = runtime.phase;
        let before_gain = runtime.transport_gain;
        let mut input = transition_input(7, AudioTransportTarget::Paused, 500);
        input.expected_track_id = "stale-track".to_owned();

        let error = runtime
            .transition_playback(input)
            .expect_err("stale track transition should be rejected");

        assert_eq!(error.code, AudioErrorCode::UnsupportedOperation);
        assert_eq!(runtime.phase, before_phase);
        assert_eq!(runtime.transport_gain, before_gain);
        assert!(runtime.transport_envelope.is_none());
        assert!(runtime.error.is_none());
    }

    #[test]
    fn failed_replacement_invalidates_playing_and_paused_tracks() {
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system clock should be valid")
            .as_nanos();
        let root = std::env::temp_dir().join(format!(
            "spmusic-failed-load-state-{}-{unique}",
            std::process::id()
        ));
        std::fs::create_dir_all(&root).expect("test directory should be created");

        for phase in [AudioPlaybackPhase::Playing, AudioPlaybackPhase::Paused] {
            let path = root.join(format!("unsupported-{phase:?}.mp3"));
            std::fs::write(&path, b"not an audio stream")
                .expect("unsupported fixture should be written");
            let mut runtime = AudioRuntime {
                current_path: Some(PathBuf::from("old.flac")),
                current_track: Some(loaded_test_track()),
                phase,
                accumulated: Duration::from_secs(12),
                started_at: matches!(phase, AudioPlaybackPhase::Playing).then(Instant::now),
                ..AudioRuntime::default()
            };

            let generation = runtime.start_load(&path);
            let unsupported_error = audio_error(
                AudioErrorCode::UnsupportedFormat,
                "unsupported replacement",
                true,
            );
            let applied = runtime.complete_load(generation, path, &Err(unsupported_error));
            assert!(applied, "matching generation should be applied");
            assert_eq!(runtime.phase, AudioPlaybackPhase::Error);
            assert!(runtime.sink.is_none());
            assert!(runtime.current_path.is_none());
            assert!(runtime.current_track.is_none());
            assert_eq!(runtime.accumulated, Duration::ZERO);
            assert!(runtime.started_at.is_none());
            assert_eq!(
                runtime.error.as_ref().map(|error| error.code),
                Some(AudioErrorCode::UnsupportedFormat)
            );
            assert_eq!(runtime.pending_load_generation, None);

            let play_error = runtime
                .play(None)
                .expect_err("failed replacement must leave no playable track");
            assert_eq!(play_error.code, AudioErrorCode::NoTrackLoaded);
            assert!(runtime.sink.is_none());
            assert!(runtime.current_path.is_none());
            assert!(runtime.current_track.is_none());
        }

        std::fs::remove_dir_all(root).expect("test directory should be removed");
    }

    #[test]
    fn start_load_enters_loading_and_invalidates_previous_track() {
        let mut runtime = AudioRuntime {
            current_path: Some(PathBuf::from("old.flac")),
            current_track: Some(loaded_test_track()),
            phase: AudioPlaybackPhase::Paused,
            accumulated: Duration::from_secs(12),
            ..AudioRuntime::default()
        };

        let generation = runtime.start_load(Path::new("new.flac"));

        assert_eq!(generation, 0);
        assert_eq!(runtime.phase, AudioPlaybackPhase::Loading);
        assert!(runtime.current_path.is_none());
        assert!(runtime.current_track.is_none());
        assert_eq!(runtime.accumulated, Duration::ZERO);
        assert_eq!(runtime.pending_load_generation, Some(0));
        assert_eq!(runtime.load_generation, 1);
    }

    #[test]
    fn complete_load_applies_ready_track_for_matching_generation() {
        let mut runtime = AudioRuntime::default();
        let generation = runtime.start_load(Path::new("song.flac"));
        let track = loaded_test_track();

        let applied =
            runtime.complete_load(generation, PathBuf::from("song.flac"), &Ok(track.clone()));

        assert!(applied);
        assert_eq!(runtime.phase, AudioPlaybackPhase::Ready);
        assert_eq!(runtime.current_path, Some(PathBuf::from("song.flac")));
        let stored = runtime
            .current_track
            .as_ref()
            .expect("current track should be set after a successful load");
        assert_eq!(stored.id, track.id);
        assert_eq!(stored.source_path, track.source_path);
        assert_eq!(stored.duration_ms, track.duration_ms);
        assert_eq!(runtime.accumulated, Duration::ZERO);
        assert_eq!(runtime.pending_load_generation, None);
    }

    #[test]
    fn stale_generation_parse_result_is_ignored() {
        let mut runtime = AudioRuntime::default();
        let generation = runtime.start_load(Path::new("song.flac"));

        let applied = runtime.complete_load(
            generation.wrapping_add(1),
            PathBuf::from("song.flac"),
            &Ok(loaded_test_track()),
        );

        assert!(!applied);
        assert_eq!(runtime.phase, AudioPlaybackPhase::Loading);
        assert!(runtime.current_track.is_none());
        assert!(runtime.current_path.is_none());
        assert_eq!(runtime.pending_load_generation, Some(generation));
    }

    #[test]
    fn stale_track_details_are_suppressed_without_changing_playback() {
        let mut runtime = AudioRuntime {
            current_track: Some(loaded_test_track()),
            current_generation: Some(9),
            phase: AudioPlaybackPhase::Playing,
            started_at: Some(Instant::now()),
            ..AudioRuntime::default()
        };
        let mut stale_track = loaded_test_track();
        stale_track.metadata.title = Some("stale title".to_owned());

        let applied = runtime.apply_track_details(8, "old-track", &Ok(stale_track));

        assert!(!applied);
        assert_eq!(runtime.phase, AudioPlaybackPhase::Playing);
        assert_eq!(runtime.current_track.as_ref().unwrap().metadata.title, None);
    }

    #[test]
    fn current_track_details_failure_does_not_interrupt_playback() {
        let mut runtime = AudioRuntime {
            current_track: Some(loaded_test_track()),
            current_generation: Some(9),
            phase: AudioPlaybackPhase::Playing,
            started_at: Some(Instant::now()),
            ..AudioRuntime::default()
        };
        let details_error =
            audio_error(AudioErrorCode::UnreadableFile, "details unavailable", true);

        let applied = runtime.apply_track_details(9, "old-track", &Err(details_error));

        assert!(applied);
        assert_eq!(runtime.phase, AudioPlaybackPhase::Playing);
        assert!(runtime.error.is_none());
        assert!(runtime.current_track.is_some());
    }

    #[test]
    fn pause_during_loading_is_a_noop() {
        let mut runtime = AudioRuntime {
            phase: AudioPlaybackPhase::Loading,
            pending_load_generation: Some(7),
            ..AudioRuntime::default()
        };

        let state = runtime
            .pause()
            .expect("pause during loading should be a no-op");

        assert_eq!(state.phase, AudioPlaybackPhase::Loading);
        assert_eq!(runtime.phase, AudioPlaybackPhase::Loading);
        assert!(runtime.error.is_none());
        assert_eq!(runtime.pending_load_generation, Some(7));
    }

    #[test]
    fn seek_during_loading_is_a_noop() {
        let mut runtime = AudioRuntime {
            phase: AudioPlaybackPhase::Loading,
            pending_load_generation: Some(7),
            ..AudioRuntime::default()
        };

        let state = runtime
            .seek(AudioSeekInput { position_ms: 5_000 })
            .expect("seek during loading should be a no-op");

        assert_eq!(state.phase, AudioPlaybackPhase::Loading);
        assert_eq!(runtime.phase, AudioPlaybackPhase::Loading);
        assert!(runtime.error.is_none());
        assert_eq!(runtime.pending_load_generation, Some(7));
    }

    #[test]
    fn stream_details_worker_persists_before_ready_and_preserves_response_name() {
        let root = std::env::temp_dir().join(format!(
            "spmusic-station-worker-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let registry = Arc::new(crate::library_streams::LibraryStreamRegistry::new(&root));
        let url = "https://127.0.0.1:1/NoNetwork";
        let before = registry
            .add(crate::library_streams::AddStreamInput {
                url: url.into(),
                title: None,
            })
            .unwrap();
        let worker_registry = registry.clone();
        let calling_thread = std::thread::current().id();
        let cache: StreamMetadataCache = Arc::new(move |url, name| {
            assert_ne!(
                std::thread::current().id(),
                calling_thread,
                "storage stays off the caller/control thread"
            );
            worker_registry.remember_station_name(url, name).unwrap()
        });
        let (runtime_tx, runtime_rx) = mpsc::channel();
        let (parser_tx, parser_rx) = mpsc::channel();
        let worker = start_track_parser(
            parser_rx,
            runtime_tx,
            root.join("cache"),
            Arc::new(LyricsCache::new(8)),
            cache,
        );
        parser_tx
            .send(TrackParseRequest {
                generation: 4,
                path: PathBuf::from(url),
                purpose: TrackParsePurpose::Details {
                    request_id: 7,
                    track_id: before.tracks[0].id.clone(),
                    station_name: Some("Station A".into()),
                },
            })
            .unwrap();
        let track = match runtime_rx.recv_timeout(Duration::from_secs(5)).unwrap() {
            AudioRuntimeRequest::TrackDetailsHydrated {
                request_id: 7,
                generation: 4,
                result,
                ..
            } => result.unwrap(),
            _ => panic!("expected current stream details"),
        };
        assert_eq!(track.station_name.as_deref(), Some("Station A"));
        assert_eq!(track.metadata.title.as_deref(), Some("Station A"));
        assert_eq!(track.file_name, "Station A");
        assert_eq!(
            registry.get().unwrap().tracks[0].file_name,
            "Station A",
            "ready cannot race ahead of persistence"
        );
        drop(parser_tx);
        worker.join().unwrap();
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn late_hydration_cannot_erase_current_stream_station_name() {
        let mut runtime = AudioRuntime::default();
        let mut initial = playback_track_ref(Path::new("https://example.invalid/radio"), None);
        super::super::source::apply_station_name(&mut initial, Some("Station A"));
        runtime.current_generation = Some(4);
        runtime.current_track = Some(initial.clone());
        let bare = playback_track_ref(Path::new(&initial.source_path), None);
        assert!(runtime.apply_track_details(4, &initial.id, &Ok(bare.clone())));
        assert_eq!(
            runtime.get_current_track().unwrap().station_name.as_deref(),
            Some("Station A")
        );
        assert!(!runtime.apply_track_details(3, &initial.id, &Ok(bare)));
        assert_eq!(
            runtime
                .get_current_track()
                .unwrap()
                .metadata
                .title
                .as_deref(),
            Some("Station A")
        );
    }

    #[test]
    fn stream_artist_refresh_hydration_clear_and_session_isolation() {
        let status = Arc::new(super::super::network::StreamStatus::default());
        let initial = playback_track_ref(Path::new("https://example.invalid/radio"), None);
        let mut runtime = AudioRuntime {
            phase: AudioPlaybackPhase::Playing,
            current_generation: Some(4),
            current_stream_request_id: Some(7),
            current_track: Some(initial.clone()),
            current_stream_status: Some(status.clone()),
            ..AudioRuntime::default()
        };
        assert!(runtime.refresh_stream_artist().is_none());
        status.set_artist(Some("First artist".into()));
        let (request_id, generation, track) = runtime.refresh_stream_artist().unwrap();
        assert_eq!((request_id, generation), (7, 4));
        assert_eq!(track.metadata.artist.as_deref(), Some("First artist"));
        assert!(
            runtime.refresh_stream_artist().is_none(),
            "unchanged artist cannot emit repeatedly"
        );
        assert!(runtime.apply_track_details(4, &initial.id, &Ok(initial.clone())));
        assert_eq!(
            runtime
                .get_current_track()
                .unwrap()
                .metadata
                .artist
                .as_deref(),
            Some("First artist")
        );
        status.set_artist(Some("Second artist".into()));
        assert_eq!(
            runtime
                .refresh_stream_artist()
                .unwrap()
                .2
                .metadata
                .artist
                .as_deref(),
            Some("Second artist")
        );
        status.set_artist(None);
        assert!(runtime
            .refresh_stream_artist()
            .unwrap()
            .2
            .metadata
            .artist
            .is_none());
        let mut stale = initial.clone();
        stale.metadata.artist = Some("Outdated artist".into());
        assert!(runtime.apply_track_details(4, &initial.id, &Ok(stale.clone())));
        assert!(runtime
            .get_current_track()
            .unwrap()
            .metadata
            .artist
            .is_none());
        assert!(!runtime.apply_track_details(3, &initial.id, &Ok(stale)));
        runtime.phase = AudioPlaybackPhase::Stopped;
        status.set_artist(Some("After stop".into()));
        assert!(runtime.refresh_stream_artist().is_none());
        runtime.invalidate_loaded_audio();
        runtime.current_track = Some(playback_track_ref(
            Path::new("https://example.invalid/other"),
            None,
        ));
        runtime.phase = AudioPlaybackPhase::Playing;
        runtime.current_stream_status =
            Some(Arc::new(super::super::network::StreamStatus::default()));
        assert!(runtime.refresh_stream_artist().is_none());
        assert!(runtime
            .get_current_track()
            .unwrap()
            .metadata
            .artist
            .is_none());
    }

    #[test]
    fn station_response_name_survives_unavailable_metadata_cache() {
        let (runtime_tx, runtime_rx) = mpsc::channel();
        let (parser_tx, parser_rx) = mpsc::channel();
        let worker = start_track_parser(
            parser_rx,
            runtime_tx,
            std::env::temp_dir(),
            Arc::new(LyricsCache::new(8)),
            Arc::new(|_, _| None),
        );
        parser_tx
            .send(TrackParseRequest {
                generation: 8,
                path: PathBuf::from("https://127.0.0.1:1/offline-cache"),
                purpose: TrackParsePurpose::Details {
                    request_id: 9,
                    track_id: "stream".into(),
                    station_name: Some("Live station".into()),
                },
            })
            .unwrap();
        match runtime_rx.recv_timeout(Duration::from_secs(5)).unwrap() {
            AudioRuntimeRequest::TrackDetailsHydrated { result, .. } => {
                let track = result.expect("cache availability cannot fail audio metadata");
                assert_eq!(track.station_name.as_deref(), Some("Live station"));
                assert_eq!(track.metadata.title.as_deref(), Some("Live station"));
            }
            _ => panic!("expected stream details"),
        }
        drop(parser_tx);
        worker.join().unwrap();
    }

    #[test]
    fn track_parser_worker_forwards_results_to_the_runtime_channel() {
        let (runtime_tx, runtime_rx) = mpsc::channel::<AudioRuntimeRequest>();
        let (parser_tx, parser_rx) = mpsc::channel::<TrackParseRequest>();
        let _parser_handle = start_track_parser(
            parser_rx,
            runtime_tx,
            std::env::temp_dir(),
            std::sync::Arc::new(LyricsCache::new(LyricsCache::MAX_LYRICS_CACHE_ENTRIES)),
            Arc::new(|_, _| None),
        );

        let missing = std::env::temp_dir().join(format!(
            "spmusic-parser-missing-{}-{}.mp3",
            std::process::id(),
            line!()
        ));
        parser_tx
            .send(TrackParseRequest {
                generation: 11,
                path: missing.clone(),
                purpose: TrackParsePurpose::LegacyLoad,
            })
            .expect("parser request should send");

        match runtime_rx.recv_timeout(Duration::from_secs(10)) {
            Ok(AudioRuntimeRequest::TrackParsed {
                generation,
                path,
                result,
            }) => {
                assert_eq!(generation, 11);
                assert_eq!(path, missing);
                assert!(matches!(
                    *result,
                    Err(error) if error.code == AudioErrorCode::FileNotFound
                ));
            }
            _ => panic!("expected TrackParsed from parser worker"),
        }
    }

    #[test]
    fn clamp_position_ms_limits_seek_to_track_duration() {
        assert_eq!(
            clamp_position_ms(12_000, Some(5_000)),
            Duration::from_millis(5_000)
        );
    }

    #[test]
    fn clamp_position_ms_keeps_open_ended_track_position() {
        assert_eq!(
            clamp_position_ms(12_000, None),
            Duration::from_millis(12_000)
        );
    }

    #[test]
    fn unchanged_output_device_signature_does_not_pause_playback() {
        let mut runtime = AudioRuntime {
            phase: AudioPlaybackPhase::Playing,
            started_at: Some(Instant::now()),
            output_device_signature: current_output_device_signature(),
            ..AudioRuntime::default()
        };

        let signature = current_output_device_signature();
        let state = runtime.handle_output_device_change(signature);

        assert_eq!(state.phase, AudioPlaybackPhase::Playing);
        assert!(runtime.started_at.is_some());
    }

    #[test]
    fn output_device_interruption_pauses_playback_immediately() {
        let mut runtime = AudioRuntime {
            phase: AudioPlaybackPhase::Playing,
            accumulated: Duration::from_secs(12),
            started_at: Some(Instant::now()),
            ..AudioRuntime::default()
        };

        let state = runtime.handle_output_device_interruption();

        assert_eq!(state.phase, AudioPlaybackPhase::Paused);
        assert!(runtime.started_at.is_none());
        assert!(runtime.output_device_change_pending);
    }

    #[test]
    fn delayed_device_change_settlement_does_not_pause_resumed_playback_again() {
        let mut runtime = AudioRuntime {
            output_device_signature: Some("old-device".to_string()),
            phase: AudioPlaybackPhase::Playing,
            started_at: Some(Instant::now()),
            ..AudioRuntime::default()
        };

        runtime.handle_output_device_interruption();

        // The user may resume while the bridge is still coalescing Windows
        // notifications and probing the new default device.
        runtime.phase = AudioPlaybackPhase::Playing;
        runtime.started_at = Some(Instant::now());
        let state = runtime.handle_output_device_change(Some("new-device".to_string()));

        assert_eq!(state.phase, AudioPlaybackPhase::Playing);
        assert!(runtime.started_at.is_some());
        assert!(!runtime.output_device_change_pending);
    }
}
