use std::{
    fs,
    path::{Path, PathBuf},
};

use lofty::{
    file::AudioFile,
    file::TaggedFileExt,
    tag::{Accessor, ItemKey, Tag},
};

use super::{
    cover_cache::{cover_art_from_tag, directory_cover_from_bytes},
    encrypted::{open_decrypted_audio, ContainerMetadata, OpenOptions},
    lyrics_cache::LyricsCache,
    types::{AudioFormatMetadata, AudioTrackMetadata},
};

const REPLAY_GAIN_MIN_DB: f32 = -24.0;
const REPLAY_GAIN_MAX_DB: f32 = 12.0;

pub(super) fn configured_gain(
    path: &Path,
    prefs: &super::preferences::Settings,
    stream: bool,
) -> f32 {
    configured_gain64(path, prefs, stream) as f32
}
pub(super) fn configured_gain64(
    path: &Path,
    prefs: &super::preferences::Settings,
    stream: bool,
) -> f64 {
    let mode = prefs.text("播放增益（RG）/播放增益", "不应用");
    if mode == "不应用" {
        return 1.;
    }
    let album = prefs.text("播放增益（RG）/来源", "专辑") == "专辑";
    let tagged = if stream {
        None
    } else {
        read_tagged_file(path).ok()
    };
    let values = tagged
        .as_ref()
        .and_then(|file| file.primary_tag().or_else(|| file.first_tag()))
        .and_then(|tag| {
            [album, !album].into_iter().find_map(|album| {
                let (db, peak) = if album {
                    (ItemKey::ReplayGainAlbumGain, ItemKey::ReplayGainAlbumPeak)
                } else {
                    (ItemKey::ReplayGainTrackGain, ItemKey::ReplayGainTrackPeak)
                };
                let text = tag_text(tag, db)?;
                let gain = text
                    .trim()
                    .trim_end_matches(|c: char| c.is_ascii_alphabetic())
                    .trim()
                    .parse::<f64>()
                    .ok()
                    .filter(|v| v.is_finite())?;
                let peak = tag_text(tag, peak)
                    .and_then(|s| s.trim().parse::<f64>().ok())
                    .filter(|p| p.is_finite() && *p > 0.);
                Some((gain, peak))
            })
        });
    let (db, peak) = match values {
        Some((db, peak)) => (
            db + prefs.number("播放增益（RG）/RG前置放大器", 0., -16., 16.) as f64,
            peak,
        ),
        None => (
            prefs.number("播放增益（RG）/无增益信息使用前置放大器", 0., -16., 16.) as f64,
            None,
        ),
    };
    let mut gain = 10f64.powf(db.clamp(-40., 28.) / 20.);
    if mode == "应用增益/根据峰值防止削波失真" {
        gain = gain.min(1. / peak.unwrap_or(1.));
    }
    gain
}

pub(super) fn replay_gain_multiplier(path: &Path) -> Option<f32> {
    let tagged_file = read_tagged_file(path).ok()?;
    let tag = tagged_file
        .primary_tag()
        .or_else(|| tagged_file.first_tag())?;
    let gain_db = [ItemKey::ReplayGainTrackGain, ItemKey::ReplayGainAlbumGain]
        .into_iter()
        .find_map(|key| tag_text(tag, key).and_then(|value| parse_replay_gain_db(&value)))?;
    let peak = [ItemKey::ReplayGainTrackPeak, ItemKey::ReplayGainAlbumPeak]
        .into_iter()
        .find_map(|key| tag_text(tag, key).and_then(|value| value.trim().parse::<f32>().ok()))
        .filter(|peak| peak.is_finite() && *peak > 0.0);

    Some(bounded_replay_gain_multiplier(gain_db, peak))
}

pub(super) fn bounded_replay_gain_multiplier(gain_db: f32, peak: Option<f32>) -> f32 {
    let mut bounded_db = gain_db.clamp(REPLAY_GAIN_MIN_DB, REPLAY_GAIN_MAX_DB);
    if let Some(peak) = peak {
        let peak_limited_db = -20.0 * peak.log10();
        if peak_limited_db.is_finite() {
            bounded_db = bounded_db.min(peak_limited_db);
        }
    }
    10.0_f32.powf(bounded_db / 20.0)
}

pub(super) fn parse_replay_gain_db(value: &str) -> Option<f32> {
    let number = value
        .trim()
        .strip_suffix("dB")
        .or_else(|| value.trim().strip_suffix("DB"))
        .or_else(|| value.trim().strip_suffix("db"))
        .unwrap_or(value.trim())
        .trim()
        .parse::<f32>()
        .ok()?;
    number.is_finite().then_some(number)
}

/// Reads embedded metadata and an optional sidecar `.lrc` without modifying
/// the audio file. Embedded lyrics are always read live from the tag; only
/// when they are absent is the sidecar resolved, through `lyrics_cache` when
/// one is provided (tests and read-only paths pass `None`).
pub(crate) fn read_metadata(
    path: &Path,
    cover_cache_dir: Option<&Path>,
    lyrics_cache: Option<&LyricsCache>,
) -> AudioTrackMetadata {
    let started_at = std::time::Instant::now();
    let mut metadata = match read_embedded_metadata(path, cover_cache_dir) {
        Ok(mut metadata) => {
            let had_embedded_lyrics = metadata.lyrics.is_some();
            if metadata.lyrics.is_none() {
                metadata.lyrics = resolve_sidecar_lyrics(path, lyrics_cache);
            }

            tracing::debug!(
                operation = "audio.source.metadata",
                path = %path.display(),
                title = metadata.title.as_deref(),
                artist = metadata.artist.as_deref(),
                album = metadata.album.as_deref(),
                has_embedded_lyrics = had_embedded_lyrics,
                has_lyrics = metadata.lyrics.is_some(),
                lyrics_cache_enabled = lyrics_cache.is_some(),
                has_cover_art = metadata.cover_art.is_some(),
                cover_mime_type = metadata.cover_art.as_ref().map(|cover| cover.mime_type.as_str()),
                cover_byte_len = metadata.cover_art.as_ref().map(|cover| cover.byte_len),
                elapsed_ms = started_at.elapsed().as_millis(),
                "audio metadata read succeeded",
            );
            metadata
        }
        Err(error) => {
            tracing::debug!(
                operation = "audio.source.metadata",
                path = %path.display(),
                error = %error,
                lyrics_cache_enabled = lyrics_cache.is_some(),
                elapsed_ms = started_at.elapsed().as_millis(),
                "lofty metadata read failed, returning empty metadata",
            );
            AudioTrackMetadata {
                lyrics: resolve_sidecar_lyrics(path, lyrics_cache),
                ..Default::default()
            }
        }
    };
    if metadata.cover_art.is_none() {
        // The existing hydration cache argument is the audio cache root.
        // Without it the validated image uses the bounded dataURL fallback.
        match super::folder_cover::sibling_cover_art(&path.to_string_lossy(), cover_cache_dir) {
            Ok(cover) => metadata.cover_art = cover,
            Err(error) => tracing::debug!(path = %path.display(), code = ?error.code,
                "directory artwork unavailable while reading metadata"),
        }
    }
    metadata
}

/// Resolves sidecar lyrics through the cache when available, otherwise reads
/// the sidecar directly (identical to the pre-cache behavior).
fn resolve_sidecar_lyrics(path: &Path, lyrics_cache: Option<&LyricsCache>) -> Option<String> {
    match lyrics_cache {
        Some(cache) => cache.get_or_load(path),
        None => read_sidecar_lyrics(path),
    }
}

pub(super) fn read_embedded_metadata(
    path: &Path,
    cover_cache_dir: Option<&Path>,
) -> Result<AudioTrackMetadata, lofty::error::LoftyError> {
    let (tagged_opt, fallback_meta, inner_ext) = read_tagged_file_with_options(
        path,
        lofty::config::ParseOptions::default(),
        OpenOptions::full(),
    )?;

    let mut metadata = if let Some(tagged_file) = tagged_opt {
        let codec = inner_ext
            .as_deref()
            .or_else(|| fallback_meta.as_ref().and_then(|m| m.format.as_deref()))
            .or_else(|| path.extension().and_then(|extension| extension.to_str()))
            .map(|extension| extension.to_ascii_uppercase());
        let audio_format = Some(AudioFormatMetadata {
            bit_depth: tagged_file.properties().bit_depth(),
            sample_rate_hz: tagged_file.properties().sample_rate(),
            bitrate_kbps: tagged_file.properties().audio_bitrate(),
            codec,
        });

        if let Some(tag) = tagged_file
            .primary_tag()
            .or_else(|| tagged_file.first_tag())
        {
            let mut m = metadata_from_tag(tag, cover_cache_dir);
            m.audio_format = audio_format;
            if m.lyrics.is_none() {
                m.lyrics = tagged_file.tags().iter().find_map(lyrics_from_tag);
            }
            m
        } else {
            AudioTrackMetadata {
                audio_format,
                ..Default::default()
            }
        }
    } else {
        AudioTrackMetadata {
            audio_format: inner_ext
                .as_deref()
                .or_else(|| fallback_meta.as_ref().and_then(|m| m.format.as_deref()))
                .map(|ext| AudioFormatMetadata {
                    bit_depth: None,
                    sample_rate_hz: None,
                    bitrate_kbps: fallback_meta.as_ref().and_then(|m| m.bitrate_kbps),
                    codec: Some(ext.to_ascii_uppercase()),
                }),
            ..Default::default()
        }
    };

    if let Some(fallback) = fallback_meta {
        apply_fallback_metadata(&mut metadata, fallback, cover_cache_dir);
    }

    Ok(metadata)
}

fn apply_fallback_metadata(
    metadata: &mut AudioTrackMetadata,
    fallback: ContainerMetadata,
    cover_cache_dir: Option<&Path>,
) {
    if metadata
        .title
        .as_deref()
        .is_none_or(|v| v.trim().is_empty())
    {
        metadata.title = fallback.title;
    }
    if metadata
        .artist
        .as_deref()
        .is_none_or(|v| v.trim().is_empty())
    {
        metadata.artist = fallback.artist;
    }
    if metadata
        .album
        .as_deref()
        .is_none_or(|v| v.trim().is_empty())
    {
        metadata.album = fallback.album;
    }
    if metadata.cover_art.is_none() {
        if let Some(bytes) = fallback.cover_bytes.as_deref() {
            let mime = fallback.cover_mime.as_deref().unwrap_or("image/jpeg");
            metadata.cover_art = directory_cover_from_bytes(bytes, mime, cover_cache_dir);
        }
    }
    if let Some(format) = metadata.audio_format.as_mut() {
        if format.bitrate_kbps.is_none() {
            format.bitrate_kbps = fallback.bitrate_kbps;
        }
        if format.codec.is_none() {
            format.codec = fallback.format.map(|f| f.to_ascii_uppercase());
        }
    }
}

fn metadata_from_tag(tag: &Tag, cover_cache_dir: Option<&Path>) -> AudioTrackMetadata {
    AudioTrackMetadata {
        title: tag.title().map(cow_to_string),
        artist: tag.artist().map(cow_to_string),
        album: tag.album().map(cow_to_string),
        album_artist: tag_text(tag, ItemKey::AlbumArtist),
        composer: tag_text(tag, ItemKey::Composer),
        genre: tag.genre().map(cow_to_string),
        year: tag.date().map(|timestamp| u32::from(timestamp.year)),
        track_number: tag.track(),
        disc_number: tag.disk(),
        comment: tag.comment().map(cow_to_string),
        lyrics: lyrics_from_tag(tag),
        cover_art: cover_art_from_tag(tag, cover_cache_dir),
        audio_format: None,
    }
}

fn lyrics_from_tag(tag: &Tag) -> Option<String> {
    [ItemKey::Lyrics, ItemKey::UnsyncLyrics]
        .into_iter()
        .filter_map(|key| tag_text(tag, key))
        .find(|lyrics| !lyrics.trim().is_empty())
}

pub(super) fn tag_text(tag: &Tag, key: ItemKey) -> Option<String> {
    tag.get_string(key).map(ToOwned::to_owned)
}

pub(super) fn read_tagged_file(
    path: &Path,
) -> Result<lofty::file::TaggedFile, lofty::error::LoftyError> {
    let (tagged, _, _) = read_tagged_file_with_options(
        path,
        lofty::config::ParseOptions::default(),
        OpenOptions::playback(),
    )?;
    tagged.ok_or_else(|| lofty::error::LoftyError::new(lofty::error::ErrorKind::UnknownFormat))
}

/// 统一读取音频文件的 lofty 标签结果，对加密容器透明解密并返回外层回退元数据与内层扩展名。
/// 当加密音频主体不含 lofty 标签但容器外层携带元数据（如 NCM）时，返回 `Ok((None, Some(meta), ext))`。
pub(crate) fn read_tagged_file_with_options(
    path: &Path,
    parse_options: lofty::config::ParseOptions,
    open_options: OpenOptions,
) -> Result<
    (
        Option<lofty::file::TaggedFile>,
        Option<ContainerMetadata>,
        Option<String>,
    ),
    lofty::error::LoftyError,
> {
    let Some(decrypted) = open_decrypted_audio(path, open_options)? else {
        let tagged = lofty::probe::Probe::open(path)?
            .guess_file_type()?
            .options(parse_options)
            .read()?;
        return Ok((Some(tagged), None, None));
    };

    let fallback_meta = decrypted.fallback_meta;
    let inner_ext = decrypted.inner_extension;
    let probe_result = (|| -> Result<lofty::file::TaggedFile, lofty::error::LoftyError> {
        let mut probe = lofty::probe::Probe::new(decrypted.reader).guess_file_type()?;
        if probe.file_type().is_none() {
            if let Some(ft) = inner_ext.as_deref().and_then(file_type_from_extension) {
                probe = probe.set_file_type(ft);
            }
        }
        probe.options(parse_options).read()
    })();

    match probe_result {
        Ok(tagged) => Ok((Some(tagged), fallback_meta, inner_ext)),
        Err(_) if fallback_meta.is_some() => Ok((None, fallback_meta, inner_ext)),
        Err(error) => Err(error),
    }
}

fn file_type_from_extension(ext: &str) -> Option<lofty::file::FileType> {
    use lofty::file::FileType;
    match ext.to_ascii_lowercase().as_str() {
        "mp3" => Some(FileType::Mpeg),
        "flac" => Some(FileType::Flac),
        "wav" => Some(FileType::Wav),
        "aif" | "aiff" => Some(FileType::Aiff),
        "m4a" | "m4b" | "mp4" => Some(FileType::Mp4),
        "ogg" | "oga" => Some(FileType::Vorbis),
        "opus" => Some(FileType::Opus),
        "aac" => Some(FileType::Aac),
        "ape" => Some(FileType::Ape),
        "wv" => Some(FileType::WavPack),
        _ => None,
    }
}

/// Reads sidecar `.lrc` lyrics, returning only the content (thin wrapper
/// around [`read_sidecar_lyrics_with_source`] for callers that do not need
/// the source path; kept for test compatibility).
pub(super) fn read_sidecar_lyrics(path: &Path) -> Option<String> {
    read_sidecar_lyrics_with_source(path).map(|(lyrics, _)| lyrics)
}

/// Reads sidecar `.lrc` lyrics and returns them together with the actual
/// `.lrc` path that was read. When a case-variant directory scan finds the
/// sidecar, the real path (e.g. `SONG.LRC`) is what gets reported so the
/// lyrics cache can fingerprint the exact file. Pure read — never writes to
/// any file.
pub(super) fn read_sidecar_lyrics_with_source(path: &Path) -> Option<(String, PathBuf)> {
    let lyrics_path = sidecar_lyrics_path(path)?;
    tracing::debug!(
        operation = "audio.source.lyrics.sidecar",
        path = %path.display(),
        lyrics_path = %lyrics_path.display(),
        "sidecar lyrics candidate found",
    );
    let bytes = match fs::read(&lyrics_path) {
        Ok(bytes) => bytes,
        Err(error) => {
            tracing::debug!(
                operation = "audio.source.lyrics.sidecar",
                path = %lyrics_path.display(),
                error = %error,
                "sidecar lyrics read failed",
            );
            return None;
        }
    };
    let lyrics = String::from_utf8_lossy(&bytes).trim().to_string();
    tracing::debug!(
        operation = "audio.source.lyrics.sidecar",
        path = %lyrics_path.display(),
        byte_len = bytes.len(),
        is_empty = lyrics.is_empty(),
        "sidecar lyrics read succeeded",
    );

    (!lyrics.is_empty()).then(|| (lyrics, lyrics_path))
}

fn sidecar_lyrics_path(path: &Path) -> Option<PathBuf> {
    let direct_path = path.with_extension("lrc");
    if direct_path.exists() {
        tracing::debug!(
            operation = "audio.source.lyrics.sidecar",
            path = %path.display(),
            lyrics_path = %direct_path.display(),
            "matched direct sidecar lyrics path",
        );
        return Some(direct_path);
    }

    let parent = path.parent()?;
    let file_stem = path.file_stem()?.to_string_lossy();

    fs::read_dir(parent)
        .ok()?
        .filter_map(Result::ok)
        .map(|entry| entry.path())
        .find(|candidate| {
            let candidate_stem = candidate.file_stem().and_then(|value| value.to_str());
            let candidate_extension = candidate.extension().and_then(|value| value.to_str());

            candidate_stem.is_some_and(|value| value.eq_ignore_ascii_case(&file_stem))
                && candidate_extension.is_some_and(|value| value.eq_ignore_ascii_case("lrc"))
        })
}

fn cow_to_string(value: std::borrow::Cow<'_, str>) -> String {
    value.into_owned()
}
