// A child of a regular audio file cannot collide with a real directory entry.
// Only read-side audio paths may unwrap these identifiers.
use super::{
    cue::parse_cue,
    error::{audio_error, AudioCommandError, AudioErrorCode},
    playlist::has_supported_audio_extension,
    source::{track_id, AudioSource},
    types::AudioFolderPlaylist,
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use rodio::Source;
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    fs,
    path::{Path, PathBuf},
    time::Duration,
};

const CUE: &str = ".spmusic-cue-";
const ENTRY: &str = ".spmusic-entry-";
const FPS: u64 = 75;

#[derive(Serialize, Deserialize, Debug)]
pub(super) struct Chapter {
    pub number: u32,
    pub title: String,
    pub artist: Option<String>,
    pub album: Option<String>,
    start: u64,
    end: Option<u64>,
}

fn token<'a>(path: &'a Path, prefix: &str) -> Option<&'a str> {
    let stem = path.file_stem()?.to_str()?.strip_prefix(prefix)?;
    let parent = path.parent()?;
    if !parent.is_absolute()
        || !has_supported_audio_extension(parent)
        || parent.extension() != path.extension()
    {
        return None;
    }
    Some(stem)
}
pub(crate) fn entry_parent(path: &Path) -> Option<&Path> {
    let id = token(path, ENTRY)?;
    (id.len() == 32 && id.bytes().all(|b| b.is_ascii_hexdigit())).then(|| path.parent().unwrap())
}
pub(super) fn entry_id(path: &Path) -> Option<String> {
    entry_parent(path)?;
    Some(format!("entry-{}", token(path, ENTRY)?))
}
pub(super) fn chapter(path: &Path) -> Option<Chapter> {
    let path = entry_parent(path).unwrap_or(path);
    let encoded = token(path, CUE)?;
    if encoded.len() > 8192 {
        return None;
    }
    let info: Chapter = serde_json::from_slice(&URL_SAFE_NO_PAD.decode(encoded).ok()?).ok()?;
    if info.start > FPS * 86400 * 365
        || info
            .end
            .is_some_and(|end| end <= info.start || end > FPS * 86400 * 365)
    {
        return None;
    }
    Some(info)
}
pub(crate) fn physical(path: &Path) -> &Path {
    let path = entry_parent(path).unwrap_or(path);
    if chapter(path).is_some() {
        path.parent().unwrap()
    } else {
        path
    }
}
fn timestamp(frames: u64) -> Duration {
    Duration::new(frames / FPS, ((frames % FPS) * 1_000_000_000 / FPS) as u32)
}
impl Chapter {
    pub(super) fn duration(&self, total: Option<Duration>) -> Option<Duration> {
        let end = match (self.end.map(timestamp), total) {
            (Some(a), Some(b)) => Some(a.min(b)),
            (a, b) => a.or(b),
        }?;
        Some(end.saturating_sub(timestamp(self.start)))
    }
    pub(super) fn wrap(&self, mut source: AudioSource) -> Result<AudioSource, AudioCommandError> {
        let start = timestamp(self.start);
        let length = self.duration(source.total_duration());
        if length == Some(Duration::ZERO) {
            return Err(audio_error(
                AudioErrorCode::InvalidPath,
                "CUE 分轨超出音频时长",
                true,
            ));
        }
        if !start.is_zero() {
            source
                .try_seek(start)
                .map_err(|e| audio_error(AudioErrorCode::PlaybackFailed, e.to_string(), true))?
        }
        let mut slice = Slice {
            source,
            start,
            length,
            remaining: None,
        };
        slice.limit(Duration::ZERO);
        Ok(Box::new(slice))
    }
}
struct Slice {
    source: AudioSource,
    start: Duration,
    length: Option<Duration>,
    remaining: Option<u64>,
}
impl Slice {
    fn limit(&mut self, offset: Duration) {
        self.remaining = self.length.map(|length| {
            let frames = (length.saturating_sub(offset).as_nanos() * self.sample_rate() as u128
                + 500_000_000)
                / 1_000_000_000;
            (frames as u64).saturating_mul(self.channels() as u64)
        })
    }
}
impl Iterator for Slice {
    type Item = i16;
    fn next(&mut self) -> Option<i16> {
        if let Some(left) = &mut self.remaining {
            if *left == 0 {
                return None;
            }
            *left -= 1;
        }
        self.source.next()
    }
}
impl Source for Slice {
    fn current_frame_len(&self) -> Option<usize> {
        match (self.source.current_frame_len(), self.remaining) {
            (Some(a), Some(b)) => Some(a.min(b as usize)),
            (a, _) => a,
        }
    }
    fn channels(&self) -> u16 {
        self.source.channels()
    }
    fn sample_rate(&self) -> u32 {
        self.source.sample_rate()
    }
    fn total_duration(&self) -> Option<Duration> {
        self.length
    }
    fn try_seek(&mut self, pos: Duration) -> Result<(), rodio::source::SeekError> {
        let offset = self.length.map_or(pos, |length| pos.min(length));
        self.source.try_seek(self.start.saturating_add(offset))?;
        self.limit(offset);
        Ok(())
    }
}

pub(crate) fn expand(
    playlist: &mut AudioFolderPlaylist,
    sheets: &[PathBuf],
    keep_image: bool,
    encoding: Option<&str>,
) {
    if sheets.is_empty() {
        return;
    }
    let by_path: HashMap<_, _> = playlist
        .tracks
        .iter()
        .map(|track| (PathBuf::from(&track.source_path), track))
        .collect();
    let mut replaced = HashSet::new();
    let mut virtual_tracks = Vec::new();
    for path in sheets {
        let Ok(bytes) = fs::read(path) else { continue };
        let decoder = encoding
            .and_then(|label| encoding_rs::Encoding::for_label(label.as_bytes()))
            .unwrap_or(encoding_rs::UTF_8);
        let (text, _, errors) = decoder.decode(&bytes);
        if errors {
            continue;
        }
        let Ok(sheet) = parse_cue(&text, path) else {
            continue;
        };
        let expected_count = sheet.tracks.len();
        if expected_count < 2 {
            continue;
        }
        let mut last = HashMap::new();
        let mut rows = Vec::new();
        for track in sheet.tracks {
            // Resolve only direct, local references already enumerated by the scanner.
            if track.source_path.parent() != path.parent() {
                break;
            }
            let Ok(image) = track.source_path.canonicalize() else {
                break;
            };
            let Some(base) = by_path.get(&image) else {
                break;
            };
            if replaced.contains(&image)
                || last
                    .insert(image.clone(), track.start_frame)
                    .is_some_and(|prev| prev >= track.start_frame)
            {
                break;
            }
            let chapter = Chapter {
                number: track.number,
                title: track
                    .title
                    .filter(|s| !s.is_empty())
                    .unwrap_or_else(|| format!("音轨 {:02}", track.number)),
                artist: track.performer.or_else(|| sheet.performer.clone()),
                album: sheet.title.clone(),
                start: track.start_frame,
                end: track.end_frame,
            };
            let data = URL_SAFE_NO_PAD.encode(serde_json::to_vec(&chapter).unwrap());
            let ext = image.extension().unwrap().to_string_lossy();
            let key = image.join(format!("{CUE}{data}.{ext}"));
            if self::chapter(&key).is_none() {
                break;
            }
            let mut row = (*base).clone();
            row.id = track_id(&key);
            row.source_path = key.to_string_lossy().into_owned();
            row.file_name = format!("{:02} {}.{ext}", chapter.number, chapter.title);
            row.title = Some(chapter.title);
            rows.push(row);
        }
        if rows.len() != expected_count {
            continue;
        }
        for image in last.into_keys() {
            if let Some(dirs) = &mut playlist.directory_paths {
                dirs.push(image.to_string_lossy().into_owned())
            }
            replaced.insert(image);
        }
        virtual_tracks.extend(rows);
    }
    if !keep_image {
        playlist
            .tracks
            .retain(|row| !replaced.contains(Path::new(&row.source_path)))
    }
    playlist.tracks.extend(virtual_tracks);
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::audio::{
        playlist::scan_library_tree,
        source::{load_track_ref, open_source},
    };
    #[test]
    fn cue_segments_are_independently_addressable_and_bounded() {
        let root = std::env::temp_dir().join(format!("spmusic-cue-{}", std::process::id()));
        fs::create_dir(&root).unwrap();
        let file = root.join("disc.wav");
        let mut wav = b"RIFF".to_vec();
        wav.extend(32036u32.to_le_bytes());
        wav.extend(b"WAVEfmt ");
        wav.extend(16u32.to_le_bytes());
        wav.extend(1u16.to_le_bytes());
        wav.extend(1u16.to_le_bytes());
        wav.extend(8000u32.to_le_bytes());
        wav.extend(16000u32.to_le_bytes());
        wav.extend(2u16.to_le_bytes());
        wav.extend(16u16.to_le_bytes());
        wav.extend(b"data");
        wav.extend(32000u32.to_le_bytes());
        wav.resize(32044, 0);
        fs::write(&file, wav).unwrap();
        let cue = root.join("disc.cue");
        fs::write(
            &cue,
            r#"TITLE "合辑"
FILE "disc.wav" WAVE
TRACK 01 AUDIO
TITLE "上"
INDEX 01 00:00:00
TRACK 02 AUDIO
TITLE "下"
INDEX 01 00:01:00"#,
        )
        .unwrap();
        let scan =
            |enabled: bool, keep: bool| {
                scan_library_tree(&root,Some(serde_json::from_value(serde_json::json!({
            "minimumSeconds":0,"ignoreVideo":true,"parseCue":enabled,"keepImage":keep
        })).unwrap())).unwrap()
            };
        assert_eq!(scan(false, false).tracks.len(), 1);
        assert_eq!(scan(true, true).tracks.len(), 3);
        let list = scan(true, false);
        assert_eq!(list.tracks.len(), 2);
        assert_ne!(list.tracks[0].id, list.tracks[1].id);
        let first = Path::new(&list.tracks[0].source_path);
        let last = Path::new(&list.tracks[1].source_path);
        assert_eq!(
            load_track_ref(last).unwrap().metadata.title.as_deref(),
            Some("下")
        );
        assert_eq!(open_source(first).unwrap().count(), 8000);
        let mut source = open_source(last).unwrap();
        assert_eq!(source.total_duration(), Some(Duration::from_secs(1)));
        source.try_seek(Duration::from_millis(500)).unwrap();
        assert_eq!(source.count(), 4000);
        let copy = last.join(".spmusic-entry-0123456789abcdef0123456789abcdef.wav");
        let track = load_track_ref(&copy).unwrap();
        assert_eq!(track.id, "entry-0123456789abcdef0123456789abcdef");
        assert_eq!(track.duration_ms, Some(1000));
        assert!(super::super::playlist::restore_playlist_track(copy.to_str().unwrap()).available);
        let list_path = root.join("test.m3u8");
        fs::write(&list_path, "#EXTM3U\ndisc.wav\ndisc.wav\n").unwrap();
        for (enabled, count) in [(false, 1), (true, 2)] {
            let imported = super::super::playlist::import_configured_playlist(
                &list_path,
                None,
                &mut Default::default(),
                enabled,
            )
            .unwrap();
            assert_eq!(imported.tracks.len(), count);
            assert_eq!(
                imported
                    .tracks
                    .iter()
                    .map(|t| &t.id)
                    .collect::<HashSet<_>>()
                    .len(),
                count
            );
            assert!(imported.tracks.iter().all(|t| t.available));
        }
        fs::remove_file(list_path).unwrap();
        fs::remove_file(cue).unwrap();
        fs::remove_file(file).unwrap();
        fs::remove_dir(root).unwrap();
    }
}
