#[cfg(windows)]
mod asio;
mod dsd;
mod render;
mod chapters;
mod controller;
pub(crate) mod automatic_art;
mod cover_cache;
#[cfg(windows)]
pub(crate) use cover_cache::notification_thumbnail;
mod cover_pixels;
mod cue;
pub(crate) mod virtual_track;
mod device;
pub(crate) mod dsp;
mod duration;
// Process-local duration cache for the authoritative playlist duration channel.
// Read and written only by `playlist_duration.rs`; it never persists to disk.
mod duration_cache;
pub(crate) mod encrypted;
mod error;
mod folder_cover;
mod lyrics_cache;
pub(crate) mod metadata;
pub(crate) mod network;
mod network_icy;
mod playlist;
pub(crate) mod playlist_cover;
mod playlist_duration;
mod playlist_summary;
pub(crate) mod preferences;
mod exclusive;
mod resample;
mod runtime;
pub(crate) mod interruption;
mod source;
pub(crate) use source::legacy_path_id;
mod symphonia_source;
// Only explicit lyrics and tag save commands mutate audio files.
mod tag_writer;
pub(crate) mod info;
pub(crate) mod analysis;
mod types;
mod visualization;

#[cfg(test)]
mod source_tests;

pub use controller::AudioController;
pub(crate) use cover_pixels::{playlist_decode_permit_width, try_warm_track_thumbnail_path};
pub use cover_pixels::{
    begin_playlist_cover_window, load_cover_pixels, load_folder_thumbnail,
    load_folder_thumbnail_path, load_playlist_cover_pixels, load_playlist_cover_thumbnail_path,
    load_track_thumbnail, load_track_thumbnail_path, shutdown_playlist_cover_cache,
    AudioBeginPlaylistCoverWindowInput, AudioLoadCoverPixelsInput, AudioLoadFolderThumbnailInput,
    AudioLoadPlaylistCoverPixelsInput, AudioLoadTrackThumbnailInput, CoverPixelsError,
    PlaylistThumbnailPath,
};
pub(crate) use device::current_output_info;
pub use error::AudioCommandError;
pub(crate) use error::{audio_error, AudioErrorCode};
#[cfg(test)]
pub(crate) use playlist::import_m3u8_playlist;
pub(crate) use playlist::{
    default_filters, has_supported_audio_extension, import_configured_playlist, load_library_folder, scan_library_tree,
    playlist_source_modified_at_ms, restore_playlist_track, source_filters, stream_descriptor,
    system_time_millis,
};
pub(crate) use playlist_cover::probe_playlist_cover;
pub use playlist_duration::probe_playlist_durations;
pub use playlist_summary::probe_playlist_track_summaries;
pub(crate) use types::AudioPlaylistSourceKind;
pub use types::{
    AudioEmbedLyricsInput, AudioFileFilter, AudioFolderPlaylist, AudioFolderPlaylistInput,
    AudioLoadAndPlayInput, AudioLoadAndPlayResult, AudioLoadFileInput, AudioOpenFileInput,
    AudioOpenSourceResult, AudioOutputInfo, AudioPlayInput, AudioPlaybackState,
    AudioPlaylistCoverSource, AudioPlaylistDurationItem, AudioPlaylistTrackSummaryItem,
    AudioProbePlaylistDurationsInput, AudioProbePlaylistTrackSummariesInput, AudioSeekInput,
    AudioSetVolumeInput, AudioTrackRef, AudioTransitionPlaybackInput,
};

pub const AUDIO_STATE_CHANGED_EVENT: &str = "audio_state_changed";
pub const AUDIO_TRACK_DETAILS_CHANGED_EVENT: &str = "audio_track_details_changed";
