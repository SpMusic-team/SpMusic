use serde::Serialize;
use thiserror::Error;
use ts_rs::TS;

use super::types::{AudioPlaybackPhase, AudioPlaybackState};

#[derive(Debug, Clone, Error, Serialize, TS)]
#[error("{message}")]
#[serde(rename_all = "camelCase")]
pub struct AudioCommandError {
    pub code: AudioErrorCode,
    pub message: String,
    pub recoverable: bool,
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq, TS)]
#[allow(dead_code)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum AudioErrorCode {
    UserCancelled,
    NoTrackLoaded,
    InvalidVolume,
    InvalidPath,
    FileNotFound,
    UnreadableFile,
    UnsupportedFormat,
    PlaybackInitFailed,
    PlaybackFailed,
    UnsupportedOperation,
    Superseded,
    InternalError,
}

pub(crate) fn audio_error(
    code: AudioErrorCode,
    message: impl Into<String>,
    recoverable: bool,
) -> AudioCommandError {
    AudioCommandError {
        code,
        message: message.into(),
        recoverable,
    }
}

pub(crate) fn superseded_error(request_id: u64, latest_request_id: u64) -> AudioCommandError {
    audio_error(
        AudioErrorCode::Superseded,
        format!(
            "Audio load-and-play request {request_id} was superseded by newer request {latest_request_id}"
        ),
        true,
    )
}

pub(crate) fn unavailable_state(message: impl Into<String>) -> AudioPlaybackState {
    AudioPlaybackState {
        phase: AudioPlaybackPhase::Error,
        generation: None,
        current_track_id: None,
        position_ms: 0,
        playback_rate: 1.0,
        gapless: false,
        advance_ms: 0,
        gap_ms: 0,
        preload_ms: 0,
        output_delay_ms: 0,
        duration_ms: None,
        volume: 1.0,
        transport_transition: None,
        transport_settled_request_id: None,
        error: Some(audio_error(AudioErrorCode::InternalError, message, true)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn invalid_volume_error_code_serializes_for_the_frontend_contract() {
        let serialized = serde_json::to_value(audio_error(
            AudioErrorCode::InvalidVolume,
            "invalid volume",
            true,
        ))
        .expect("audio error should serialize");

        assert_eq!(serialized["code"], "INVALID_VOLUME");
        assert_eq!(serialized["recoverable"], true);
    }

    #[test]
    fn superseded_error_is_recoverable_and_machine_readable() {
        let serialized = serde_json::to_value(superseded_error(4, 7))
            .expect("superseded error should serialize");

        assert_eq!(serialized["code"], "SUPERSEDED");
        assert_eq!(serialized["recoverable"], true);
        assert!(serialized["message"]
            .as_str()
            .is_some_and(|message| message.contains("request 4") && message.contains("request 7")));
    }
}
