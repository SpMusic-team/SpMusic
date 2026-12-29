use super::{tag_writer, AudioController};
use crate::{
    file_deletion::{checked_regular_file, path_key},
    library_folders::{track_is_selected, LibraryFolderRegistry},
    library_playlists::LibraryPlaylistRegistry,
};
use lofty::{
    file::{AudioFile, TaggedFileExt},
    tag::{ItemKey, Tag},
};
use serde::Serialize;
use std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
    time::UNIX_EPOCH,
};
use tauri::Manager;

type Fields = BTreeMap<String, String>;
const KEYS: [(&str, ItemKey); 10] = [
    ("title", ItemKey::TrackTitle),
    ("track", ItemKey::TrackNumber),
    ("disc", ItemKey::DiscNumber),
    ("year", ItemKey::RecordingDate),
    ("genre", ItemKey::Genre),
    ("artist", ItemKey::TrackArtist),
    ("album", ItemKey::AlbumTitle),
    ("albumArtist", ItemKey::AlbumArtist),
    ("composer", ItemKey::Composer),
    ("comment", ItemKey::Comment),
];

#[derive(Serialize)]
pub(crate) struct Info {
    pub(super) tags: Fields,
    pub(super) version: String,
    size: u64,
    duration: f64,
    rate: Option<u32>,
    bits: Option<u8>,
    channels: Option<u8>,
    bitrate: Option<u32>,
    cover: String,
    gain: Option<f32>,
}

pub(crate) fn authorized(app: &tauri::AppHandle, input: &str) -> Result<PathBuf, String> {
    let path = checked_regular_file(Path::new(input))?;
    if !super::playlist::has_supported_audio_extension(&path)
        || path_key(input) != path_key(&path.to_string_lossy())
    {
        return Err("歌曲文件路径已改变或格式不支持".into());
    }
    for root in app
        .state::<LibraryFolderRegistry>()
        .get()
        .map_err(|e| e.message)?
        .roots
    {
        if let Ok(base) = Path::new(&root.path).canonicalize() {
            if track_is_selected(&root, &base, &path) {
                return Ok(path);
            }
        }
    }
    let key = path_key(input);
    if app
        .state::<AudioController>()
        .known_track_paths()
        .iter()
        .any(|p| path_key(p) == key)
        || app
            .state::<LibraryPlaylistRegistry>()
            .get()
            .map_err(|e| e.message)?
            .iter()
            .any(|p| p.tracks.iter().any(|t| path_key(&t.source_path) == key))
    {
        return Ok(path);
    }
    Err("歌曲不属于已加载的本地音乐来源".into())
}

fn version(path: &Path) -> Result<String, String> {
    let m = path.metadata().map_err(|e| e.to_string())?;
    let time = m
        .modified()
        .map_err(|e| e.to_string())?
        .duration_since(UNIX_EPOCH)
        .map_err(|e| e.to_string())?;
    Ok(format!("{}:{}", m.len(), time.as_nanos()))
}

fn year_key(tag: &Tag) -> ItemKey {
    if tag.get_string(ItemKey::RecordingDate).is_none() && tag.get_string(ItemKey::Year).is_some() {
        ItemKey::Year
    } else {
        ItemKey::RecordingDate
    }
}

pub(super) fn read(path: &Path) -> Result<Info, String> {
    let version = version(path)?;
    let (file_opt, fallback_meta, _) = super::metadata::read_tagged_file_with_options(
        path,
        lofty::config::ParseOptions::default(),
        super::encrypted::OpenOptions::full(),
    )
    .map_err(|e| e.to_string())?;

    let (mut tags, duration, rate, bits, channels, bitrate, mut cover, gain) =
        if let Some(file) = file_opt {
            let p = file.properties();
            let tag = file.primary_tag().or_else(|| file.first_tag());
            let tags: Fields = KEYS
                .into_iter()
                .map(|(name, key)| {
                    let value = tag
                        .and_then(|t| t.get_string(if name == "year" { year_key(t) } else { key }))
                        .unwrap_or_default();
                    (name.to_owned(), value.to_owned())
                })
                .collect();
            let cover = file
                .tags()
                .iter()
                .flat_map(|t| t.pictures())
                .next()
                .map(|pic| {
                    let mime = pic
                        .mime_type()
                        .map(|m| m.as_str().trim_start_matches("image/").to_uppercase())
                        .unwrap_or_default();
                    describe_cover(pic.data(), &mime)
                })
                .unwrap_or_default();
            (
                tags,
                p.duration().as_secs_f64(),
                p.sample_rate(),
                p.bit_depth(),
                p.channels(),
                p.audio_bitrate().or(p.overall_bitrate()),
                cover,
                tag.and_then(|t| t.get_string(ItemKey::ReplayGainTrackGain))
                    .and_then(super::metadata::parse_replay_gain_db),
            )
        } else {
            let tags: Fields = KEYS
                .into_iter()
                .map(|(name, _)| (name.to_owned(), String::new()))
                .collect();
            (tags, 0.0, None, None, None, None, String::new(), None)
        };

    let mut final_duration = duration;
    let mut final_bitrate = bitrate;
    if let Some(fallback) = fallback_meta {
        for (field, value) in [
            ("title", fallback.title),
            ("artist", fallback.artist),
            ("album", fallback.album),
        ] {
            if let Some(value) = value {
                let entry = tags.entry(field.to_owned()).or_default();
                if entry.trim().is_empty() {
                    *entry = value;
                }
            }
        }
        if cover.is_empty() {
            if let Some(bytes) = fallback.cover_bytes.as_deref() {
                let mime = fallback
                    .cover_mime
                    .as_deref()
                    .unwrap_or("image/jpeg")
                    .trim_start_matches("image/")
                    .to_uppercase();
                cover = describe_cover(bytes, &mime);
            }
        }
        if final_duration <= 0.0 {
            if let Some(ms) = fallback.duration_ms {
                final_duration = ms as f64 / 1000.0;
            }
        }
        if final_bitrate.is_none() {
            final_bitrate = fallback.bitrate_kbps;
        }
    }

    Ok(Info {
        version,
        tags,
        size: path.metadata().map_err(|e| e.to_string())?.len(),
        duration: final_duration,
        rate,
        bits,
        channels,
        bitrate: final_bitrate,
        gain,
        cover,
    })
}

fn describe_cover(bytes: &[u8], kind: &str) -> String {
    let dim = image::ImageReader::new(std::io::Cursor::new(bytes))
        .with_guessed_format()
        .ok()
        .and_then(|r| r.into_dimensions().ok())
        .map(|(w, h)| format!("{w}×{h} "))
        .unwrap_or_default();
    format!("{dim}{kind} 已嵌入专辑封面 ({} 字节)", bytes.len())
}

pub(super) fn save(path: &Path, expected: &str, changes: Fields) -> Result<Info, String> {
    if super::encrypted::is_encrypted_audio_extension(path) {
        return Err(super::encrypted::READ_ONLY_ENCRYPTED_ERROR.to_string());
    }
    let check = || {
        if version(path)? == expected {
            Ok(())
        } else {
            Err("文件已改变，请重新打开信息/标签".to_string())
        }
    };
    check()?;
    if changes.is_empty()
        || changes.iter().any(|(name, value)| {
            !KEYS.iter().any(|(n, _)| n == name)
                || name == "disc"
                || value.contains('\0')
                || value.len() > 1048576
        })
    {
        return Err("无效的标签字段".into());
    }
    tag_writer::checked_update_tag(
        path,
        |tag, _| {
            for (name, key) in KEYS {
                if let Some(value) = changes.get(name) {
                    let key = if name == "year" { year_key(tag) } else { key };
                    tag.remove_key(key);
                    if !value.is_empty() {
                        tag.insert_text(key, value.clone());
                    }
                }
            }
        },
        |copy| {
            let result = read(copy)?;
            if changes
                .iter()
                .any(|(name, value)| result.tags.get(name) != Some(value))
            {
                return Err("此格式无法完整保存所填标签，原文件未更改".into());
            }
            check()
        },
    )?;
    read(path)
}

#[tauri::command]
pub(crate) async fn audio_track_info(app: tauri::AppHandle, path: String) -> Result<Info, String> {
    tauri::async_runtime::spawn_blocking(move || read(&authorized(&app, &path)?))
        .await
        .map_err(|e| e.to_string())?
}
#[tauri::command]
pub(crate) async fn audio_save_tags(
    app: tauri::AppHandle,
    path: String,
    version: String,
    changes: Fields,
) -> Result<Info, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let audio = app.state::<AudioController>();
        let _guard = audio.lock_tag_write();
        save(&authorized(&app, &path)?, &version, changes)
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub(crate) async fn audio_analyze_track(
    app: tauri::AppHandle,
    path: String,
) -> Result<super::analysis::Analysis, String> {
    tauri::async_runtime::spawn_blocking(move || {
        static RUN: std::sync::Mutex<()> = std::sync::Mutex::new(());
        let _guard = RUN.try_lock().map_err(|_| "已有音频分析正在进行")?;
        super::analysis::analyze(&authorized(&app, &path)?)
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub(crate) async fn audio_folder_pictures(
    app: tauri::AppHandle,
    path: String,
) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let audio = authorized(&app, &path)?;
        folder_pictures(audio.parent().ok_or("找不到歌曲目录")?)
    })
    .await
    .map_err(|e| e.to_string())?
}

fn folder_pictures(dir: &Path) -> Result<Vec<String>, String> {
    use base64::{engine::general_purpose::STANDARD, Engine};
    use std::io::Read;
    let mut images = Vec::new();
    let mut remaining = 16 * 1024 * 1024;
    for entry in std::fs::read_dir(dir).map_err(|e| e.to_string())?.flatten() {
        let path = entry.path();
        let ext = path
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or_default()
            .to_ascii_lowercase();
        let mime = match ext.as_str() {
            "jpg" | "jpeg" => "jpeg",
            "png" => "png",
            "webp" => "webp",
            _ => continue,
        };
        if !entry.file_type().is_ok_and(|t| t.is_file()) || checked_regular_file(&path).is_err() {
            continue;
        }
        let Ok(file) = std::fs::File::open(path) else {
            continue;
        };
        let mut bytes = Vec::new();
        if file.take(remaining + 1).read_to_end(&mut bytes).is_err()
            || bytes.len() as u64 > remaining
        {
            break;
        }
        remaining -= bytes.len() as u64;
        if image::guess_format(&bytes).is_ok() {
            images.push(format!(
                "data:image/{mime};base64,{}",
                STANDARD.encode(bytes)
            ));
        }
        if images.len() >= 12 {
            break;
        }
    }
    Ok(images)
}

#[tauri::command]
pub(crate) async fn audio_search_pictures(
    query: String,
    high: bool,
) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || search_albums(&query, high))
        .await
        .map_err(|e| e.to_string())?
}

pub(super) fn search_albums(query: &str, high: bool) -> Result<Vec<String>, String> {
    use std::io::Read;
    if query.trim().is_empty() || query.chars().count() > 150 {
        return Err("无效搜索词".into());
    }
    let mut url = reqwest::Url::parse("https://itunes.apple.com/search").unwrap();
    url.query_pairs_mut()
        .append_pair("entity", "album")
        .append_pair("limit", "16")
        .append_pair("term", query);
    let response = reqwest::blocking::Client::builder()
        .timeout(std::time::Duration::from_secs(12))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .and_then(|client| client.get(url).send())
        .and_then(|res| res.error_for_status())
        .map_err(|_| "在线搜图请求失败".to_owned())?;
    let json: serde_json::Value = serde_json::from_reader(response.take(512 * 1024))
        .map_err(|_| "无法解析搜索结果".to_owned())?;
    let mut urls = vec![];
    for row in json["results"].as_array().into_iter().flatten() {
        let Some(raw) = row["artworkUrl100"].as_str() else {
            continue;
        };
        let Ok(url) = reqwest::Url::parse(raw) else {
            continue;
        };
        if url.scheme() == "https"
            && url.host_str().is_some_and(|h| h.ends_with(".mzstatic.com"))
        {
            let src = raw.replace(
                "100x100bb",
                if high { "2400x2400bb" } else { "1000x1000bb" },
            );
            if !urls.contains(&src) {
                urls.push(src);
            }
        }
    }
    Ok(urls)
}

#[test]
fn folder_pictures_reads_only_local_images_and_caps_count() {
    let dir = std::env::temp_dir().join(format!("spmusic-artwork-{}", std::process::id()));
    std::fs::create_dir(&dir).unwrap();
    std::fs::write(dir.join("broken.jpg"), b"not an image").unwrap();
    std::fs::write(dir.join("other.txt"), b"not an image").unwrap();
    let picture = image::RgbImage::new(2, 2);
    picture.save(dir.join("front.PNG")).unwrap();
    let result = folder_pictures(&dir).unwrap();
    assert_eq!(result.len(), 1);
    assert!(result[0].starts_with("data:image/png;base64,iVBOR"));
    for index in 0..14 {
        picture.save(dir.join(format!("{index}.png"))).unwrap();
    }
    assert_eq!(folder_pictures(&dir).unwrap().len(), 12);
    std::fs::remove_dir_all(dir).unwrap();
}
