use std::{
    collections::{BTreeMap, HashSet},
    fs,
    path::{Path, PathBuf},
};

use super::{
    error::{audio_error, AudioCommandError, AudioErrorCode},
    source::{track_id, validate_existing_file},
    types::{AudioFileFilter, AudioFolderPlaylist, AudioFolderTrackRef, AudioPlaylistSourceKind},
};

const SUPPORTED_AUDIO_EXTENSIONS: &[&str] = &[
    "mp3", "wav", "flac", "ogg", "oga", "opus", "aac", "m4a", "m4b", "mp4", "aif", "aiff", "caf",
    "mka", "mkv", "webm", "weba", "dsf", "dff", "dsdiff",
];
const SUPPORTED_M3U8_EXTENSIONS: &[&str] = &["m3u8", "m3u"];

pub(crate) fn default_filters() -> Vec<AudioFileFilter> {
    vec![AudioFileFilter {
        name: "Audio".to_string(),
        extensions: SUPPORTED_AUDIO_EXTENSIONS
            .iter()
            .copied()
            .chain(super::encrypted::ENCRYPTED_AUDIO_EXTENSIONS.iter().copied())
            .map(str::to_string)
            .collect(),
    }]
}

pub(crate) fn source_filters() -> Vec<AudioFileFilter> {
    let mut extensions = SUPPORTED_AUDIO_EXTENSIONS
        .iter()
        .copied()
        .chain(super::encrypted::ENCRYPTED_AUDIO_EXTENSIONS.iter().copied())
        .chain(SUPPORTED_M3U8_EXTENSIONS.iter().copied())
        .map(str::to_string)
        .collect::<Vec<_>>();
    extensions.sort();

    vec![AudioFileFilter {
        name: "Audio or M3U playlist".to_string(),
        extensions,
    }]
}

pub(crate) fn load_folder_playlist(
    selected_path: &Path,
) -> Result<AudioFolderPlaylist, AudioCommandError> {
    validate_existing_file(selected_path)?;
    if has_supported_m3u8_extension(selected_path) {
        return load_m3u8_playlist(selected_path, None, true);
    }

    let directory = selected_path.parent().ok_or_else(|| {
        audio_error(
            AudioErrorCode::InvalidPath,
            "Audio file does not have a parent directory",
            true,
        )
    })?;
    let directory = directory
        .canonicalize()
        .unwrap_or_else(|_| directory.to_path_buf());
    let selected_id = track_id(selected_path);

    if let Some(playlist) =
        load_first_directory_m3u8_playlist(&directory, Some(selected_id.as_str()))?
    {
        return Ok(playlist);
    }

    load_directory_audio_playlist(&directory, Some(selected_id.as_str()))
}

// Importing a list only resolves descriptors. It must not load audio or
// require any entry to be playable right now.
#[cfg(test)]
pub(crate) fn import_m3u8_playlist(path: &Path) -> Result<AudioFolderPlaylist, AudioCommandError> {
    if !has_supported_m3u8_extension(path) {
        return Err(audio_error(
            AudioErrorCode::UnsupportedFormat,
            "请选择 M3U 或 M3U8 播放列表",
            true,
        ));
    }
    load_m3u8_playlist(path, None, true)
}

pub(crate) fn restore_playlist_track(source_path: &str) -> AudioFolderTrackRef {
    if super::network::is_stream(source_path) {
        return stream_descriptor(source_path, None, None);
    }
    folder_track_ref(Path::new(source_path))
}

pub(crate) fn stream_descriptor(
    url: &str,
    title: Option<String>,
    created_at_ms: Option<u64>,
) -> AudioFolderTrackRef {
    let name = title
        .as_deref()
        .filter(|value| !value.trim().is_empty())
        .unwrap_or(url)
        .to_owned();
    AudioFolderTrackRef {
        station_name: None,
        source_kind: Some(super::types::AudioTrackSourceKind::Stream),
        title: Some(name.clone()),
        created_at_ms,
        id: super::network::stream_id(url),
        source_path: url.to_owned(),
        file_name: name,
        available: true,
        file_created_at_ms: None,
        file_modified_at_ms: None,
    }
}

// Saved library folders are directories, not selected audio files. In
// particular, a same-folder M3U8 must not replace the directory's songs.
pub(crate) fn load_library_folder(
    directory: &Path,
) -> Result<AudioFolderPlaylist, AudioCommandError> {
    scan_library_tree(directory, None)
}

pub(crate) fn scan_library_tree(
    directory: &Path,
    filters: Option<crate::library_settings::Filters>,
) -> Result<AudioFolderPlaylist, AudioCommandError> {
    if crate::library_sources::managed(directory) || !directory.is_absolute()
        || directory
            .components()
            .any(|part| matches!(part, std::path::Component::ParentDir))
    {
        return Err(audio_error(
            AudioErrorCode::InvalidPath,
            "Library folder path must be absolute and normalized",
            true,
        ));
    }
    let metadata = fs::metadata(directory).map_err(|error| {
        let code = if error.kind() == std::io::ErrorKind::NotFound {
            AudioErrorCode::FileNotFound
        } else {
            AudioErrorCode::UnreadableFile
        };
        audio_error(code, format!("Cannot access library folder: {error}"), true)
    })?;
    if !metadata.is_dir() {
        return Err(audio_error(
            AudioErrorCode::InvalidPath,
            "Library folder path is not a directory",
            true,
        ));
    }
    let directory = directory.canonicalize().map_err(|error| {
        audio_error(
            AudioErrorCode::UnreadableFile,
            format!("Cannot resolve library folder: {error}"),
            true,
        )
    })?;
    let mut sheets = Vec::new();
    let mut filter = filters
        .as_ref()
        .map(|options| crate::library_settings::ScanFilter::new(&directory, options));
    let mut playlist = load_recursive_library_playlist(
        &directory,
        modified_at_ms(&metadata),
        &mut sheets,
        filter.as_mut(),
    )?;
    if let Some(filter) = filter {
        filter.finish();
    }
    if let Some(options) = filters {
        if options.parse_cue {
            sheets.sort();
            super::virtual_track::expand(
                &mut playlist,
                &sheets,
                options.keep_image,
                options.encoding.as_deref(),
            );
        }
    }
    Ok(playlist)
}

fn load_recursive_library_playlist(
    root: &Path,
    root_modified_at_ms: Option<u64>,
    sheets: &mut Vec<PathBuf>,
    mut filter: Option<&mut crate::library_settings::ScanFilter<'_>>,
) -> Result<AudioFolderPlaylist, AudioCommandError> {
    let mut pending = vec![(root.to_path_buf(), root_modified_at_ms)];
    let mut visited = HashSet::new();
    let mut sources = HashSet::new();
    let mut tracks = Vec::new();
    let mut directory_paths = Vec::new();
    let mut directory_modified_at_ms = BTreeMap::new();
    while let Some((directory, modified)) = pending.pop() {
        if !visited.insert(directory.clone()) {
            continue;
        }
        let entries = match fs::read_dir(&directory) {
            Ok(entries) => entries,
            Err(error) if directory == root => {
                return Err(audio_error(
                    AudioErrorCode::UnreadableFile,
                    format!("Cannot read library folder: {error}"),
                    true,
                ));
            }
            Err(error) => {
                tracing::warn!(path = %directory.display(), %error, "skipping unreadable library subdirectory");
                continue;
            }
        };
        let directory_path = directory.to_string_lossy().into_owned();
        if let Some(modified) = modified {
            directory_modified_at_ms.insert(directory_path.clone(), modified);
        }
        directory_paths.push(directory_path);
        for entry in entries {
            let entry = match entry {
                Ok(entry) => entry,
                Err(error) => {
                    tracing::warn!(path = %directory.display(), %error, "skipping unreadable library entry");
                    continue;
                }
            };
            let path = entry.path();
            let metadata = match fs::symlink_metadata(&path) {
                Ok(metadata) => metadata,
                Err(error) => {
                    tracing::warn!(path = %path.display(), %error, "skipping inaccessible library entry");
                    continue;
                }
            };
            // Do not follow links: a junction can escape the selected root or
            // point back to an ancestor. Check canonical containment before
            // adding any source or subdirectory to this scan.
            if metadata.file_type().is_symlink() || is_directory_reparse_point(&metadata) {
                continue;
            }
            let normalized = match path.canonicalize() {
                Ok(normalized) if normalized.starts_with(root) => normalized,
                Ok(_) => continue,
                Err(error) => {
                    tracing::warn!(path = %path.display(), %error, "skipping unresolved library entry");
                    continue;
                }
            };
            if crate::library_sources::managed(&normalized) { continue; }
            if metadata.is_dir() {
                pending.push((normalized, modified_at_ms(&metadata)));
            } else if metadata.is_file()
                && metadata.len() <= 2_097_152
                && normalized
                    .extension()
                    .is_some_and(|ext| ext.eq_ignore_ascii_case("cue"))
            {
                sheets.push(normalized);
            } else if metadata.is_file()
                && has_supported_audio_extension(&normalized)
                && sources.insert(normalized.clone())
                && filter
                    .as_mut()
                    .is_none_or(|f| f.accepts(&normalized, &metadata))
            {
                tracks.push(folder_track_ref_with_metadata(
                    &normalized,
                    true,
                    Some(&metadata),
                ));
            }
        }
    }
    tracks.sort_by(|left, right| {
        left.file_name
            .to_lowercase()
            .cmp(&right.file_name.to_lowercase())
            .then_with(|| left.file_name.cmp(&right.file_name))
            .then_with(|| left.source_path.cmp(&right.source_path))
    });
    directory_paths.sort();
    let name = directory_display_name(root);
    Ok(AudioFolderPlaylist {
        directory_path: root.to_string_lossy().into_owned(),
        directory_name: name.clone(),
        directory_paths: Some(directory_paths),
        directory_modified_at_ms: Some(directory_modified_at_ms),
        source_kind: AudioPlaylistSourceKind::Folder,
        source_path: root.to_string_lossy().into_owned(),
        source_name: name,
        library_added_at_ms: None,
        file_modified_at_ms: None,
        selected_index: 0,
        tracks,
    })
}

fn is_directory_reparse_point(metadata: &fs::Metadata) -> bool {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
        metadata.is_dir() && metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = metadata;
        false
    }
}

fn load_directory_audio_playlist(
    directory: &Path,
    selected_id: Option<&str>,
) -> Result<AudioFolderPlaylist, AudioCommandError> {
    let entries = fs::read_dir(directory).map_err(|error| {
        tracing::warn!(
            operation = "audio.source.folder_playlist",
            path = %directory.display(),
            error = %error,
            "audio folder could not be read",
        );
        audio_error(
            AudioErrorCode::UnreadableFile,
            "Audio folder could not be read",
            true,
        )
    })?;

    let mut tracks = entries
        .filter_map(Result::ok)
        .map(|entry| entry.path())
        .filter(|path| path.is_file() && has_supported_audio_extension(path))
        .map(|path| {
            let path = path.canonicalize().unwrap_or(path);
            let file_name = path
                .file_name()
                .and_then(|name| name.to_str())
                .unwrap_or("audio")
                .to_string();
            let metadata = fs::metadata(&path).ok();
            AudioFolderTrackRef {
                station_name: None,
                source_kind: None,
                title: None,
                created_at_ms: None,
                id: track_id(&path),
                source_path: path.to_string_lossy().into_owned(),
                file_name,
                available: true,
                file_created_at_ms: metadata.as_ref().and_then(file_created_at_ms),
                file_modified_at_ms: metadata.as_ref().and_then(modified_at_ms),
            }
        })
        .collect::<Vec<_>>();

    tracks.sort_by(|left, right| {
        left.file_name
            .to_lowercase()
            .cmp(&right.file_name.to_lowercase())
            .then_with(|| left.file_name.cmp(&right.file_name))
            .then_with(|| left.source_path.cmp(&right.source_path))
    });

    let selected_index = selected_id
        .map(|selected_id| {
            tracks
                .iter()
                .position(|track| track.id == selected_id)
                .ok_or_else(|| {
                    audio_error(
                        AudioErrorCode::UnsupportedFormat,
                        "Selected audio file is not in the supported folder playlist",
                        true,
                    )
                })
        })
        .transpose()?
        .unwrap_or(0);

    if tracks.is_empty() {
        return Err(audio_error(
            AudioErrorCode::UnsupportedFormat,
            "Folder does not contain supported local audio files",
            true,
        ));
    }

    let directory_name = directory_display_name(directory);

    tracing::info!(
        operation = "audio.source.folder_playlist",
        path = %directory.display(),
        track_count = tracks.len(),
        selected_index,
        "temporary folder playlist loaded",
    );

    Ok(AudioFolderPlaylist {
        directory_path: directory.to_string_lossy().into_owned(),
        directory_name: directory_name.clone(),
        directory_paths: None,
        directory_modified_at_ms: None,
        library_added_at_ms: None,
        file_modified_at_ms: None,
        source_kind: AudioPlaylistSourceKind::Folder,
        source_path: directory.to_string_lossy().into_owned(),
        source_name: directory_name,
        selected_index,
        tracks,
    })
}

fn load_first_directory_m3u8_playlist(
    directory: &Path,
    selected_id: Option<&str>,
) -> Result<Option<AudioFolderPlaylist>, AudioCommandError> {
    let entries = fs::read_dir(directory).map_err(|error| {
        tracing::warn!(
            operation = "audio.source.m3u8.discover",
            path = %directory.display(),
            error = %error,
            "failed to read directory for m3u8 discovery",
        );
        audio_error(
            AudioErrorCode::UnreadableFile,
            "Unable to read selected folder",
            true,
        )
    })?;

    let mut playlists = entries
        .filter_map(Result::ok)
        .map(|entry| entry.path())
        .filter(|path| path.is_file() && has_supported_m3u8_extension(path))
        .collect::<Vec<_>>();

    playlists.sort_by(|left, right| {
        file_name_string(left)
            .to_lowercase()
            .cmp(&file_name_string(right).to_lowercase())
            .then_with(|| file_name_string(left).cmp(&file_name_string(right)))
            .then_with(|| left.to_string_lossy().cmp(&right.to_string_lossy()))
    });

    for playlist_path in playlists {
        match load_m3u8_playlist(&playlist_path, selected_id, false) {
            Ok(playlist) => return Ok(Some(playlist)),
            Err(error)
                if matches!(
                    error.code,
                    AudioErrorCode::UnsupportedFormat | AudioErrorCode::UnreadableFile
                ) =>
            {
                tracing::info!(
                    operation = "audio.source.m3u8.discover",
                    path = %playlist_path.display(),
                    error_code = ?error.code,
                    "skipping unusable m3u8 playlist during folder discovery",
                );
            }
            Err(error) => return Err(error),
        }
    }

    Ok(None)
}

fn load_m3u8_playlist(
    playlist_path: &Path,
    selected_id: Option<&str>,
    allow_external_absolute_paths: bool,
) -> Result<AudioFolderPlaylist, AudioCommandError> {
    parse_playlist(
        playlist_path,
        selected_id,
        allow_external_absolute_paths,
        None,
        &mut BTreeMap::new(),
        false,
    )
}

pub(crate) fn import_configured_playlist(
    path: &Path,
    encoding: Option<&str>,
    ratings: &mut BTreeMap<String, u8>,
    allow_repeats: bool,
) -> Result<AudioFolderPlaylist, AudioCommandError> {
    if !has_supported_m3u8_extension(path) {
        return Err(audio_error(
            AudioErrorCode::UnsupportedFormat,
            "请选择 M3U 或 M3U8 播放列表",
            true,
        ));
    }
    parse_playlist(path, None, true, encoding, ratings, allow_repeats)
}

fn parse_playlist(
    playlist_path: &Path,
    selected_id: Option<&str>,
    allow_external_absolute_paths: bool,
    encoding: Option<&str>,
    ratings: &mut BTreeMap<String, u8>,
    allow_repeats: bool,
) -> Result<AudioFolderPlaylist, AudioCommandError> {
    validate_existing_file(playlist_path)?;

    let playlist_path = playlist_path
        .canonicalize()
        .unwrap_or_else(|_| playlist_path.to_path_buf());
    let directory = playlist_path.parent().ok_or_else(|| {
        audio_error(
            AudioErrorCode::InvalidPath,
            "M3U8 playlist does not have a parent directory",
            true,
        )
    })?;
    let directory = directory
        .canonicalize()
        .unwrap_or_else(|_| directory.to_path_buf());
    let bytes = fs::read(&playlist_path).map_err(|error| {
        tracing::warn!(
            operation = "audio.source.m3u8.read",
            path = %playlist_path.display(),
            error = %error,
            "failed to read m3u8 playlist",
        );
        audio_error(
            AudioErrorCode::UnreadableFile,
            "Unable to read M3U8 playlist",
            true,
        )
    })?;

    let mut seen = HashSet::new();
    let mut tracks = Vec::new();

    let decoder = encoding
        .filter(|_| {
            playlist_path
                .extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case("m3u"))
        })
        .and_then(|label| encoding_rs::Encoding::for_label(label.as_bytes()))
        .unwrap_or(encoding_rs::UTF_8);
    let (contents, errors) = decoder.decode_without_bom_handling(&bytes);
    if errors {
        return Err(audio_error(
            AudioErrorCode::UnreadableFile,
            "播放列表编码无效，请检查扫描器设置",
            true,
        ));
    }
    let mut pending_rating = None;
    let mut pending_title = None;
    for raw_line in contents.lines() {
        let line = raw_line.trim().trim_start_matches('\u{feff}').trim();
        if let Some(value) = line.strip_prefix("#EXT-X-SPMUSIC-RATING:") {
            pending_rating = value.parse::<u8>().ok().filter(|v| (1..=5).contains(v));
            continue;
        }
        if let Some(info) = line.strip_prefix("#EXTINF:") {
            pending_title = info
                .split_once(',')
                .map(|(_, title)| title.trim().to_owned())
                .filter(|title| !title.is_empty());
            continue;
        }
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let rating = pending_rating.take();
        let title = pending_title.take();
        if super::network::is_stream(line) {
            let url = super::network::canonical_url(line)?;
            if let Some(title) = &title {
                if title.len() > 1024 || title.chars().any(char::is_control) {
                    return Err(audio_error(
                        AudioErrorCode::InvalidPath,
                        "播放列表中的流名称无效",
                        true,
                    ));
                }
            }
            let track = stream_descriptor(&url, title, None);
            if let Some(value) = rating {
                ratings.insert(track.id.clone(), value);
            }
            if seen.insert(track.id.clone()) {
                tracks.push(track);
            }
            continue;
        }
        if is_remote_or_unsupported_uri(line) {
            continue;
        }

        let Some(candidate_path) =
            resolve_m3u8_entry_path(&directory, line, allow_external_absolute_paths)
        else {
            continue;
        };

        if !has_supported_audio_extension(&candidate_path) {
            continue;
        }

        let mut track = folder_track_ref(&candidate_path);
        if allow_repeats && seen.contains(&track.id) {
            let key = format!("{}:{}:{}", playlist_path.display(), track.id, tracks.len());
            let token = blake3::hash(key.as_bytes()).to_hex();
            let ext = candidate_path.extension().unwrap().to_string_lossy();
            track = folder_track_ref(
                &candidate_path.join(format!(".spmusic-entry-{}.{ext}", &token[..32])),
            );
        }
        if let Some(value) = rating {
            ratings.insert(track.id.clone(), value);
        }
        if seen.insert(track.id.clone()) {
            tracks.push(track);
        }
    }

    if tracks.is_empty() {
        return Err(audio_error(
            AudioErrorCode::UnsupportedFormat,
            "播放列表中没有受支持的音频文件或 HTTP(S) 流地址",
            true,
        ));
    }

    let selected_index = selected_id
        .and_then(|selected_id| tracks.iter().position(|track| track.id == selected_id))
        .ok_or_else(|| {
            audio_error(
                AudioErrorCode::UnsupportedFormat,
                "Selected audio file is not in the M3U8 playlist",
                true,
            )
        })
        .or_else(|error| {
            if selected_id.is_some() {
                Err(error)
            } else {
                Ok(0)
            }
        })?;
    let directory_name = directory_display_name(&directory);
    let source_name = playlist_path
        .file_stem()
        .and_then(|name| name.to_str())
        .map(str::to_owned)
        .unwrap_or_else(|| file_name_string(&playlist_path));

    tracing::info!(
        operation = "audio.source.m3u8.load",
        path = %playlist_path.display(),
        track_count = tracks.len(),
        selected_index,
        "temporary m3u8 playlist loaded",
    );

    Ok(AudioFolderPlaylist {
        directory_path: directory.to_string_lossy().into_owned(),
        directory_name,
        directory_paths: None,
        directory_modified_at_ms: None,
        source_kind: AudioPlaylistSourceKind::M3u8,
        source_path: playlist_path.to_string_lossy().into_owned(),
        source_name,
        library_added_at_ms: None,
        file_modified_at_ms: playlist_source_modified_at_ms(&playlist_path),
        selected_index,
        tracks,
    })
}

fn resolve_m3u8_entry_path(
    base_dir: &Path,
    entry: &str,
    allow_external_absolute_paths: bool,
) -> Option<PathBuf> {
    let raw_path = if entry.to_ascii_lowercase().starts_with("file://") {
        // URI decoding must precede availability and directory-boundary checks.
        // Malformed file URIs must not fall back to relative filesystem paths.
        local_file_uri_to_path(entry)?
    } else {
        PathBuf::from(entry)
    };
    let is_absolute = raw_path.is_absolute();
    let candidate = if raw_path.is_absolute() {
        raw_path
    } else {
        base_dir.join(raw_path)
    };
    let canonical_base = base_dir.canonicalize().ok()?;
    let canonical_candidate = candidate
        .canonicalize()
        .unwrap_or_else(|_| normalize_path_lexically(&candidate));

    if canonical_candidate.starts_with(&canonical_base)
        || (allow_external_absolute_paths && is_absolute)
    {
        return Some(canonical_candidate);
    }

    None
}

fn normalize_path_lexically(path: &Path) -> PathBuf {
    let mut normalized = PathBuf::new();

    for component in path.components() {
        match component {
            std::path::Component::CurDir => {}
            std::path::Component::ParentDir => {
                normalized.pop();
            }
            other => normalized.push(other.as_os_str()),
        }
    }

    normalized
}

fn local_file_uri_to_path(entry: &str) -> Option<PathBuf> {
    let lower = entry.to_lowercase();
    if !lower.starts_with("file://") {
        return None;
    }

    // Url accepts malformed percent escapes as literal text; reject those so
    // URI-encoded paths cannot accidentally name a different local file.
    let bytes = entry.as_bytes();
    let mut index = 0;
    let mut decoded = Vec::with_capacity(bytes.len());
    while index < bytes.len() {
        if bytes[index] == b'%' {
            if !bytes.get(index + 1)?.is_ascii_hexdigit()
                || !bytes.get(index + 2)?.is_ascii_hexdigit()
            {
                return None;
            }
            let high = char::from(bytes[index + 1]).to_digit(16)?;
            let low = char::from(bytes[index + 2]).to_digit(16)?;
            decoded.push((high * 16 + low) as u8);
            index += 3;
        } else {
            decoded.push(bytes[index]);
            index += 1;
        }
    }
    let decoded = String::from_utf8(decoded).ok()?;
    if decoded.contains('\0') {
        return None;
    }

    let uri = tauri::Url::parse(entry).ok()?;
    let path = uri.to_file_path().ok()?;
    Some(path)
}

fn is_remote_or_unsupported_uri(entry: &str) -> bool {
    let lower = entry.to_lowercase();

    lower.starts_with("http://")
        || lower.starts_with("https://")
        || lower.starts_with("ftp://")
        || lower.starts_with("rtsp://")
        || lower.starts_with("rtmp://")
        || (lower.contains("://") && !lower.starts_with("file://"))
}

fn folder_track_ref(path: &Path) -> AudioFolderTrackRef {
    let metadata = fs::metadata(super::virtual_track::physical(path))
        .ok()
        .filter(fs::Metadata::is_file);
    folder_track_ref_with_metadata(path, metadata.is_some(), metadata.as_ref())
}

fn folder_track_ref_with_metadata(
    path: &Path,
    available: bool,
    metadata: Option<&fs::Metadata>,
) -> AudioFolderTrackRef {
    AudioFolderTrackRef {
        station_name: None,
        source_kind: None,
        title: None,
        created_at_ms: None,
        id: track_id(path),
        source_path: path.to_string_lossy().into_owned(),
        file_name: super::virtual_track::chapter(path)
            .map(|cue| format!("{:02} {}", cue.number, cue.title))
            .unwrap_or_else(|| file_name_string(super::virtual_track::physical(path))),
        available,
        file_created_at_ms: metadata.and_then(file_created_at_ms),
        file_modified_at_ms: metadata.and_then(modified_at_ms),
    }
}

fn file_created_at_ms(metadata: &fs::Metadata) -> Option<u64> {
    system_time_millis(metadata.created().ok()?)
}

fn modified_at_ms(metadata: &fs::Metadata) -> Option<u64> {
    system_time_millis(metadata.modified().ok()?)
}

pub(crate) fn playlist_source_modified_at_ms(path: &Path) -> Option<u64> {
    let metadata = fs::symlink_metadata(path)
        .ok()
        .filter(fs::Metadata::is_file)?;
    modified_at_ms(&metadata)
}

pub(crate) fn system_time_millis(time: std::time::SystemTime) -> Option<u64> {
    safe_timestamp_millis(time.duration_since(std::time::UNIX_EPOCH).ok()?)
}

fn safe_timestamp_millis(since_epoch: std::time::Duration) -> Option<u64> {
    let millis = since_epoch.as_millis();
    // Keep the wire value exactly representable in JavaScript.
    (millis <= 9_007_199_254_740_991).then_some(millis as u64)
}

fn file_name_string(path: &Path) -> String {
    path.file_name()
        .and_then(|file_name| file_name.to_str())
        .map(str::to_owned)
        .unwrap_or_else(|| path.to_string_lossy().into_owned())
}

fn directory_display_name(directory: &Path) -> String {
    directory
        .file_name()
        .and_then(|name| name.to_str())
        .map(str::to_owned)
        .unwrap_or_else(|| directory.to_string_lossy().into_owned())
}

pub(crate) fn has_supported_audio_extension(path: &Path) -> bool {
    path.extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| {
            SUPPORTED_AUDIO_EXTENSIONS
                .iter()
                .chain(super::encrypted::ENCRYPTED_AUDIO_EXTENSIONS.iter())
                .any(|supported| extension.eq_ignore_ascii_case(supported))
        })
}

fn has_supported_m3u8_extension(path: &Path) -> bool {
    path.extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| {
            SUPPORTED_M3U8_EXTENSIONS
                .iter()
                .any(|supported| extension.eq_ignore_ascii_case(supported))
        })
}

#[cfg(test)]
mod recently_added_tests {
    use super::*;
    use std::time::{Duration, SystemTime, UNIX_EPOCH};

    #[test]
    fn filesystem_time_is_safe_unix_millis_without_fallback() {
        assert_eq!(system_time_millis(UNIX_EPOCH), Some(0));
        assert_eq!(
            system_time_millis(UNIX_EPOCH + Duration::from_millis(1234)),
            Some(1234)
        );
        assert_eq!(
            system_time_millis(UNIX_EPOCH - Duration::from_secs(1)),
            None
        );
        assert_eq!(
            safe_timestamp_millis(Duration::from_millis(9_007_199_254_740_992)),
            None
        );
    }

    #[test]
    fn local_descriptors_publish_distinct_filesystem_timestamps() {
        let directory = std::env::temp_dir().join(format!(
            "spmusic-file-times-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir(&directory).unwrap();
        let empty_child = directory.join("empty");
        fs::create_dir(&empty_child).unwrap();
        let path = directory.join("track.flac");
        fs::write(&path, b"descriptor only; no audio decode needed").unwrap();
        let modified_seconds = 1_625_097_600;
        fs::OpenOptions::new()
            .write(true)
            .open(&path)
            .unwrap()
            .set_modified(UNIX_EPOCH + Duration::from_secs(modified_seconds))
            .unwrap();
        let expected_created = file_created_at_ms(&fs::metadata(&path).unwrap());
        let expected_modified = Some(modified_seconds * 1000);
        let playlist = load_library_folder(&directory).unwrap();
        assert_eq!(playlist.tracks.len(), 1);
        let expected_directory_times = [&directory, &empty_child]
            .into_iter()
            .map(|path| {
                let canonical = path.canonicalize().unwrap().to_string_lossy().into_owned();
                let millis = fs::metadata(path)
                    .unwrap()
                    .modified()
                    .unwrap()
                    .duration_since(UNIX_EPOCH)
                    .unwrap()
                    .as_millis() as u64;
                (canonical, millis)
            })
            .collect::<BTreeMap<_, _>>();
        assert_eq!(
            playlist.directory_paths.as_ref().unwrap(),
            &expected_directory_times.keys().cloned().collect::<Vec<_>>()
        );
        assert_eq!(
            serde_json::to_value(&playlist).unwrap()["directoryModifiedAtMs"],
            serde_json::json!(expected_directory_times)
        );
        let flat = load_directory_audio_playlist(&directory, None).unwrap();
        assert_eq!(flat.tracks.len(), 1);
        let playlist_path = directory.join("test.m3u8");
        fs::write(
            &playlist_path,
            b"#EXTM3U\ntrack.flac\nmissing.flac\nhttps://example.invalid/live.mp3\n",
        )
        .unwrap();
        let imported = import_m3u8_playlist(&playlist_path).unwrap();
        assert_eq!(imported.tracks.len(), 3);
        for playlist in [&flat, &imported] {
            let wire = serde_json::to_value(playlist).unwrap();
            assert!(wire.get("directoryModifiedAtMs").is_none());
        }
        for metadata in [
            &playlist.tracks[0],
            &flat.tracks[0],
            &imported.tracks[0],
            &restore_playlist_track(path.to_str().unwrap()),
        ] {
            assert!(metadata.available);
            assert_eq!(metadata.file_created_at_ms, expected_created);
            assert_eq!(metadata.file_modified_at_ms, expected_modified);
            let wire = serde_json::to_value(metadata).unwrap();
            assert_eq!(
                wire.get("fileCreatedAtMs"),
                Some(&serde_json::json!(expected_created))
            );
            assert_eq!(
                wire.get("fileModifiedAtMs"),
                Some(&serde_json::json!(expected_modified))
            );
        }
        fs::remove_file(&path).unwrap();
        let missing = restore_playlist_track(path.to_str().unwrap());
        assert!(!missing.available);
        assert!(!imported.tracks[1].available);
        for metadata in [&missing, &imported.tracks[1], &imported.tracks[2]] {
            assert_eq!(metadata.file_created_at_ms, None);
            let wire = serde_json::to_value(metadata).unwrap();
            assert_eq!(wire.get("fileModifiedAtMs"), Some(&serde_json::Value::Null));
        }
        fs::remove_file(&playlist_path).unwrap();
        fs::remove_dir(&empty_child).unwrap();
        fs::remove_dir(&directory).unwrap();
    }
}
