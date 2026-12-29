use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::error::AudioCommandError;

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct AudioTrackRef {
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub station_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub source_kind: Option<AudioTrackSourceKind>,
    pub id: String,
    pub source_path: String,
    pub file_name: String,
    #[ts(type = "number | null")]
    pub duration_ms: Option<u64>,
    pub metadata: AudioTrackMetadata,
}

#[derive(Debug, Clone, Default, Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct AudioTrackMetadata {
    pub title: Option<String>,
    pub artist: Option<String>,
    pub album: Option<String>,
    pub album_artist: Option<String>,
    pub composer: Option<String>,
    pub genre: Option<String>,
    pub year: Option<u32>,
    pub track_number: Option<u32>,
    pub disc_number: Option<u32>,
    pub comment: Option<String>,
    pub lyrics: Option<String>,
    pub cover_art: Option<AudioCoverArt>,
    pub audio_format: Option<AudioFormatMetadata>,
}

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct AudioOutputInfo {
    pub method: String,
    pub device_name: String,
    #[ts(type = "number")]
    pub bit_depth: u16,
    #[ts(type = "number")]
    pub sample_rate_hz: u32,
}

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct AudioFormatMetadata {
    #[ts(type = "number | null")]
    pub bit_depth: Option<u8>,
    #[ts(type = "number | null")]
    pub sample_rate_hz: Option<u32>,
    #[ts(type = "number | null")]
    pub bitrate_kbps: Option<u32>,
    pub codec: Option<String>,
}

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct AudioCoverArt {
    pub mime_type: String,
    #[ts(type = "string | null")]
    pub file_path: Option<String>,
    #[ts(type = "string | null")]
    pub data_url: Option<String>,
    #[ts(type = "number")]
    pub byte_len: usize,
}

/// A visual source probe does not assert playback support or hydrate metadata.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct AudioPlaylistCoverSource {
    pub id: String,
    pub source_path: String,
    pub cover_art: Option<AudioCoverArt>,
}

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct AudioPlaybackState {
    pub phase: AudioPlaybackPhase,
    #[ts(type = "number | null")]
    pub generation: Option<u64>,
    pub current_track_id: Option<String>,
    #[ts(type = "number")]
    pub position_ms: u64,
    pub playback_rate: f64,
    pub gapless: bool,
    pub advance_ms: u32,
    pub gap_ms: u32,
    pub preload_ms: u32,
    pub output_delay_ms: u32,
    #[ts(type = "number | null")]
    pub duration_ms: Option<u64>,
    pub volume: f32,
    pub transport_transition: Option<AudioTransportTransition>,
    #[ts(type = "number | null")]
    pub transport_settled_request_id: Option<u64>,
    pub error: Option<AudioCommandError>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
pub struct AudioTransportTransition {
    #[ts(type = "number")]
    pub request_id: u64,
    pub target: AudioTransportTarget,
    #[ts(type = "number")]
    pub duration_ms: u64,
}

#[derive(Debug, Clone, Copy, Deserialize, Serialize, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
pub enum AudioTransportTarget {
    Playing,
    Paused,
}

#[derive(Debug, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct AudioTransitionPlaybackInput {
    #[ts(type = "number")]
    pub request_id: u64,
    pub expected_track_id: String,
    pub target: AudioTransportTarget,
    #[ts(type = "number")]
    pub duration_ms: u64,
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
pub enum AudioPlaybackPhase {
    Idle,
    Loading,
    Ready,
    Playing,
    Paused,
    Stopped,
    Ended,
    Error,
}

#[derive(Debug, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct AudioOpenFileInput {
    pub filters: Option<Vec<AudioFileFilter>>,
}

#[derive(Debug, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct AudioFileFilter {
    pub name: String,
    pub extensions: Vec<String>,
}

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum AudioOpenSourceResult {
    Track { track: Box<AudioTrackRef> },
    Playlist { playlist: AudioFolderPlaylist },
}

#[derive(Debug, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct AudioLoadFileInput {
    pub path: String,
}

#[derive(Debug, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct AudioProbePlaylistDurationsInput {
    pub paths: Vec<String>,
}

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct AudioPlaylistDurationItem {
    pub source_path: String,
    #[ts(type = "number | null")]
    pub duration_ms: Option<u64>,
    pub error: Option<AudioCommandError>,
}

/// Input for the read-only playlist tag summary probe. Each batch is bounded so
/// a playlist import cannot pin the blocking pool with unbounded file I/O.
#[derive(Debug, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct AudioProbePlaylistTrackSummariesInput {
    pub paths: Vec<String>,
}

/// One probe result. `summary` is `Some` whenever the file was readable, even
/// if it carries no tags at all; `error` is `Some` only when the file could not
/// be read, so the two fields are never both populated.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct AudioPlaylistTrackSummaryItem {
    pub source_path: String,
    pub summary: Option<AudioPlaylistTrackTagSummary>,
    pub error: Option<AudioCommandError>,
}

/// Tag-only snapshot of a local audio file. Every field is a JSON `null` when
/// the file has no such tag or property, never an omitted field.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct AudioPlaylistTrackTagSummary {
    pub title: Option<String>,
    pub artist: Option<String>,
    pub album: Option<String>,
    pub album_artist: Option<String>,
    pub composer: Option<String>,
    pub genre: Option<String>,
    #[ts(type = "number | null")]
    pub year: Option<u32>,
    #[ts(type = "number | null")]
    pub track_number: Option<u32>,
    #[ts(type = "number | null")]
    pub disc_number: Option<u32>,
    // Deliberately no duration: playback duration stays authoritative on
    // `audio_probe_playlist_durations` / the hydration path, so a container
    // header estimate can never flip a published playlist total. See
    // docs/architecture/playlist-track-summaries.md (risk R1).
    #[ts(type = "number | null")]
    pub bit_depth: Option<u8>,
    #[ts(type = "number | null")]
    pub sample_rate_hz: Option<u32>,
    #[ts(type = "number | null")]
    pub bitrate_kbps: Option<u32>,
    /// File extension in upper case, matching `AudioFormatMetadata::codec`.
    pub codec: Option<String>,
}

#[derive(Debug, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct AudioLoadAndPlayInput {
    pub path: String,
    #[ts(type = "number")]
    pub request_id: u64,
    /// Position the replacement source before it becomes audible.
    #[serde(default)]
    #[ts(optional, type = "number")]
    pub initial_position_ms: Option<u64>,
}

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct AudioLoadAndPlayResult {
    #[ts(type = "number")]
    pub request_id: u64,
    #[ts(type = "number")]
    pub generation: u64,
    pub track_id: String,
    pub file_name: String,
    pub state: AudioPlaybackState,
}

#[derive(Debug, Clone, Serialize, TS)]
#[serde(
    rename_all = "camelCase",
    tag = "kind",
    rename_all_fields = "camelCase"
)]
pub enum AudioTrackDetailsChanged {
    #[serde(rename = "ready")]
    Ready {
        #[ts(type = "number")]
        request_id: u64,
        #[ts(type = "number")]
        generation: u64,
        track: AudioTrackRef,
    },
    #[serde(rename = "error")]
    Error {
        #[ts(type = "number")]
        request_id: u64,
        #[ts(type = "number")]
        generation: u64,
        track_id: String,
        error: AudioCommandError,
    },
}

#[derive(Debug, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct AudioFolderPlaylistInput {
    pub selected_path: String,
}

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct AudioFolderPlaylist {
    pub directory_path: String,
    pub directory_name: String,
    /// Successfully enumerated directories for a recursive library scan.
    /// Other playlist sources leave this absent.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub directory_paths: Option<Vec<String>>,
    /// Filesystem modification times in Unix epoch milliseconds for enumerated directories.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "Record<string, number>")]
    pub directory_modified_at_ms: Option<BTreeMap<String, u64>>,
    pub source_kind: AudioPlaylistSourceKind,
    pub source_path: String,
    pub source_name: String,
    /// First registration of this playlist in the library, in Unix epoch milliseconds.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "number")]
    pub library_added_at_ms: Option<u64>,
    /// Modification time of the playlist source file, in Unix epoch milliseconds.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "number")]
    pub file_modified_at_ms: Option<u64>,
    #[ts(type = "number")]
    pub selected_index: usize,
    pub tracks: Vec<AudioFolderTrackRef>,
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
pub enum AudioPlaylistSourceKind {
    Folder,
    M3u8,
    Streams,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
pub enum AudioTrackSourceKind {
    File,
    Stream,
}

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct AudioFolderTrackRef {
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub station_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub source_kind: Option<AudioTrackSourceKind>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub title: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "number")]
    pub created_at_ms: Option<u64>,
    pub id: String,
    pub source_path: String,
    pub file_name: String,
    pub available: bool,
    /// Filesystem creation time, never a scan time or modification-time fallback.
    #[ts(type = "number | null")]
    pub file_created_at_ms: Option<u64>,
    /// Filesystem modification time in Unix epoch milliseconds.
    #[ts(type = "number | null")]
    pub file_modified_at_ms: Option<u64>,
}

#[derive(Debug, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct AudioPlayInput {
    pub restart: Option<bool>,
}

#[derive(Debug, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct AudioSeekInput {
    #[ts(type = "number")]
    pub position_ms: u64,
}

#[derive(Debug, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct AudioSetVolumeInput {
    pub volume: f32,
}

/// Input for the explicit `audio_embed_lyrics` command (the only production
/// lyrics write entry point). An empty `lyrics` clears the embedded lyrics.
#[derive(Debug, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct AudioEmbedLyricsInput {
    pub path: String,
    pub lyrics: String,
}

#[cfg(test)]
mod tests {
    use ts_rs::{Config, TS};

    use super::*;

    #[test]
    fn recursive_folder_directories_export_as_optional_paths() {
        let exported = AudioFolderPlaylist::export_to_string(&Config::default()).unwrap();
        assert!(exported.contains("directoryPaths?: Array<string>"));
        assert!(!exported.contains("directoryPaths?: Array<string> | null"));
    }

    #[test]
    fn playlist_cover_source_contract_has_only_identity_and_nullable_artwork() {
        let source = AudioPlaylistCoverSource {
            id: "local-1".into(),
            source_path: "source.wav".into(),
            cover_art: None,
        };
        let serialized = serde_json::to_value(source).unwrap();
        assert_eq!(serialized.as_object().unwrap().len(), 3);
        assert!(serialized["coverArt"].is_null());
        assert_eq!(serialized["sourcePath"], "source.wav");
        let exported = AudioPlaylistCoverSource::export_to_string(&Config::default()).unwrap();
        assert!(exported.contains("coverArt: AudioCoverArt | null"));
        assert!(!exported.contains("durationMs"));
    }

    #[test]
    fn audio_playback_state_can_export_typescript_contract() {
        let exported = AudioPlaybackState::export_to_string(&Config::default())
            .expect("AudioPlaybackState should be exportable to TypeScript");

        assert!(exported.contains("AudioPlaybackState"));
        assert!(exported.contains("currentTrackId: string | null"));
        assert!(exported.contains("generation: number | null"));
        assert!(exported.contains("positionMs: number"));
        assert!(exported.contains("durationMs: number | null"));
        assert!(exported.contains("transportTransition: AudioTransportTransition | null"));
        assert!(exported.contains("transportSettledRequestId: number | null"));
        assert!(!exported.contains("currentTrack: AudioTrackRef"));
    }

    #[test]
    fn audio_playback_state_serializes_as_lightweight_realtime_payload() {
        let state = AudioPlaybackState {
            phase: AudioPlaybackPhase::Playing,
            generation: Some(7),
            current_track_id: Some("local-track".to_owned()),
            position_ms: 1_250,
            playback_rate: 1.5,
            gapless: false,
            advance_ms: 0,
            gap_ms: 0,
            preload_ms: 0,
            output_delay_ms: 0,
            duration_ms: Some(60_000),
            volume: 0.75,
            transport_transition: None,
            transport_settled_request_id: Some(6),
            error: None,
        };

        let serialized =
            serde_json::to_value(state).expect("AudioPlaybackState should serialize to JSON");

        assert_eq!(serialized["currentTrackId"], "local-track");
        assert_eq!(serialized["generation"], 7);
        assert_eq!(serialized["playbackRate"], 1.5);
        assert!(serialized.get("currentTrack").is_none());
        assert!(serialized.get("metadata").is_none());
        assert!(serialized.get("coverArt").is_none());
        assert!(serialized.get("lyrics").is_none());
        assert!(serialized["transportTransition"].is_null());
        assert_eq!(serialized["transportSettledRequestId"], 6);
    }

    #[test]
    fn transition_playback_contract_is_camel_case_and_tag_free() {
        let input = AudioTransitionPlaybackInput::export_to_string(&Config::default())
            .expect("AudioTransitionPlaybackInput should export");
        let transition = AudioTransportTransition::export_to_string(&Config::default())
            .expect("AudioTransportTransition should export");

        assert!(input.contains("requestId: number"));
        assert!(input.contains("expectedTrackId: string"));
        assert!(input.contains("target: AudioTransportTarget"));
        assert!(input.contains("durationMs: number"));
        assert!(transition.contains("requestId: number"));

        let value = serde_json::to_value(AudioTransportTransition {
            request_id: 9,
            target: AudioTransportTarget::Paused,
            duration_ms: 500,
        })
        .expect("transition should serialize");
        assert_eq!(value["requestId"], 9);
        assert_eq!(value["target"], "paused");
        assert_eq!(value["durationMs"], 500);
    }

    #[test]
    fn load_and_play_accepts_optional_initial_position_without_changing_old_callers() {
        let legacy: AudioLoadAndPlayInput = serde_json::from_value(serde_json::json!({
            "path": "song.flac", "requestId": 1
        }))
        .expect("legacy load-and-play input remains valid");
        assert_eq!(legacy.initial_position_ms.unwrap_or(0), 0);
        let bookmark: AudioLoadAndPlayInput = serde_json::from_value(serde_json::json!({
            "path": "song.flac", "requestId": 2, "initialPositionMs": 58_000
        }))
        .expect("bookmark position should deserialize");
        assert_eq!(bookmark.initial_position_ms, Some(58_000));
        for invalid in [
            serde_json::json!(-1),
            serde_json::json!(1.5),
            serde_json::json!("58000"),
        ] {
            assert!(
                serde_json::from_value::<AudioLoadAndPlayInput>(serde_json::json!({
                    "path": "song.flac", "requestId": 3, "initialPositionMs": invalid
                }))
                .is_err()
            );
        }
    }

    #[test]
    fn audio_set_volume_input_exports_normalized_volume_contract() {
        let exported = AudioSetVolumeInput::export_to_string(&Config::default())
            .expect("AudioSetVolumeInput should be exportable to TypeScript");

        assert!(exported.contains("AudioSetVolumeInput"));
        assert!(exported.contains("volume: number"));
    }

    #[test]
    fn audio_embed_lyrics_input_exports_typescript_contract() {
        let exported = AudioEmbedLyricsInput::export_to_string(&Config::default())
            .expect("AudioEmbedLyricsInput should be exportable to TypeScript");

        assert!(exported.contains("AudioEmbedLyricsInput"));
        assert!(exported.contains("path: string"));
        assert!(exported.contains("lyrics: string"));
    }

    #[test]
    fn load_and_play_contract_is_lightweight_and_generation_aware() {
        let input = AudioLoadAndPlayInput::export_to_string(&Config::default())
            .expect("AudioLoadAndPlayInput should be exportable to TypeScript");
        let result = AudioLoadAndPlayResult::export_to_string(&Config::default())
            .expect("AudioLoadAndPlayResult should be exportable to TypeScript");

        assert!(input.contains("requestId: number"));
        assert!(input.contains("initialPositionMs?: number"));
        assert!(result.contains("generation: number"));
        assert!(result.contains("state: AudioPlaybackState"));
        assert!(!result.contains("track: AudioTrackRef"));
    }

    #[test]
    fn track_details_event_serializes_tagged_ready_and_error_variants() {
        let ready = AudioTrackDetailsChanged::Ready {
            request_id: 3,
            generation: 4,
            track: AudioTrackRef {
                station_name: None,
                source_kind: None,
                id: "local-track".to_owned(),
                source_path: "music.flac".to_owned(),
                file_name: "music.flac".to_owned(),
                duration_ms: Some(1_000),
                metadata: AudioTrackMetadata::default(),
            },
        };
        let error = AudioTrackDetailsChanged::Error {
            request_id: 3,
            generation: 4,
            track_id: "local-track".to_owned(),
            error: crate::audio::error::audio_error(
                crate::audio::error::AudioErrorCode::UnreadableFile,
                "details unavailable",
                true,
            ),
        };

        let ready = serde_json::to_value(ready).expect("ready event should serialize");
        let error = serde_json::to_value(error).expect("error event should serialize");
        assert_eq!(ready["kind"], "ready");
        assert_eq!(ready["requestId"], 3);
        assert_eq!(ready["track"]["id"], "local-track");
        assert_eq!(error["kind"], "error");
        assert_eq!(error["trackId"], "local-track");
        assert!(error.get("track").is_none());
    }

    #[test]
    fn audio_track_ref_exports_metadata_contract() {
        let exported = AudioTrackRef::export_to_string(&Config::default())
            .expect("AudioTrackRef should be exportable to TypeScript");

        assert!(exported.contains("metadata: AudioTrackMetadata"));
    }

    #[test]
    fn boxed_open_source_track_keeps_the_frontend_contract() {
        let exported = AudioOpenSourceResult::export_to_string(&Config::default())
            .expect("AudioOpenSourceResult should be exportable to TypeScript");
        assert!(exported.contains("track: AudioTrackRef"));

        let result = AudioOpenSourceResult::Track {
            track: Box::new(AudioTrackRef {
                station_name: None,
                source_kind: None,
                id: "local-track".to_owned(),
                source_path: "music.flac".to_owned(),
                file_name: "music.flac".to_owned(),
                duration_ms: Some(1_000),
                metadata: AudioTrackMetadata::default(),
            }),
        };
        let serialized =
            serde_json::to_value(result).expect("AudioOpenSourceResult should serialize to JSON");

        assert_eq!(serialized["kind"], "track");
        assert_eq!(serialized["track"]["id"], "local-track");
    }

    #[test]
    fn audio_track_metadata_exports_typescript_contract() {
        let exported = AudioTrackMetadata::export_to_string(&Config::default())
            .expect("AudioTrackMetadata should be exportable to TypeScript");

        assert!(exported.contains("title: string | null"));
        assert!(exported.contains("albumArtist: string | null"));
        assert!(exported.contains("composer: string | null"));
        assert!(exported.contains("coverArt: AudioCoverArt | null"));
    }

    #[test]
    fn audio_cover_art_exports_file_path_and_nullable_data_url() {
        let exported = AudioCoverArt::export_to_string(&Config::default())
            .expect("AudioCoverArt should be exportable to TypeScript");

        assert!(exported.contains("filePath: string | null"));
        assert!(exported.contains("dataUrl: string | null"));
    }

    #[test]
    fn audio_track_metadata_defaults_to_empty_values() {
        let metadata = AudioTrackMetadata::default();

        assert!(metadata.title.is_none());
        assert!(metadata.artist.is_none());
        assert!(metadata.album.is_none());
        assert!(metadata.album_artist.is_none());
        assert!(metadata.composer.is_none());
        assert!(metadata.genre.is_none());
        assert!(metadata.year.is_none());
        assert!(metadata.track_number.is_none());
        assert!(metadata.disc_number.is_none());
        assert!(metadata.comment.is_none());
        assert!(metadata.lyrics.is_none());
        assert!(metadata.cover_art.is_none());
        assert!(metadata.audio_format.is_none());
    }
}
