use lofty::file::AudioFile;
use serde::Deserialize;
use std::{collections::HashMap, fs, path::PathBuf};
use std::{
    fs::{File, OpenOptions},
    io::{self, Write},
    path::Path,
};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Filters {
    #[serde(skip)]
    pub cache_dir: Option<PathBuf>,
    #[serde(default)]
    startup: bool,
    minimum_seconds: u64,
    ignore_video: bool,
    #[serde(default)]
    pub parse_cue: bool,
    #[serde(default)]
    pub keep_image: bool,
    pub encoding: Option<String>,
}

// This cache only answers the short-track filter. Never use rounded seconds
// for playback, seeking, or library totals.
pub(crate) struct ScanFilter<'a> {
    options: &'a Filters,
    file: Option<PathBuf>,
    previous: HashMap<String, u64>,
    current: HashMap<String, u64>,
}

impl<'a> ScanFilter<'a> {
    pub fn new(root: &Path, options: &'a Filters) -> Self {
        let file = options
            .cache_dir
            .as_ref()
            .filter(|_| options.minimum_seconds > 0)
            .map(|dir| {
                let id = blake3::hash(root.as_os_str().as_encoded_bytes());
                dir.join(format!("scan-seconds-v1-{id}.json"))
            });
        let previous = file
            .as_ref()
            .filter(|_| options.startup)
            .and_then(|path| fs::read(path).ok())
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default();
        Self {
            options,
            file,
            previous,
            current: HashMap::new(),
        }
    }

    pub fn accepts(&mut self, path: &Path, metadata: &fs::Metadata) -> bool {
        if self.options.ignore_video
            && path.extension().and_then(|e| e.to_str()).is_some_and(|e| {
                matches!(e.to_lowercase().as_str(), "mp4" | "m4a" | "mkv" | "webm")
            })
            && has_video(path)
        {
            return false;
        }
        if self.options.minimum_seconds == 0 {
            return true;
        }
        let key = self.file.as_ref().and_then(|_| {
            let modified = metadata
                .modified()
                .ok()?
                .duration_since(std::time::UNIX_EPOCH)
                .ok()?;
            let mut hash = blake3::Hasher::new();
            hash.update(path.as_os_str().as_encoded_bytes());
            hash.update(&metadata.len().to_le_bytes());
            hash.update(&modified.as_nanos().to_le_bytes());
            Some(hash.finalize().to_hex().to_string())
        });
        let seconds = key
            .as_ref()
            .and_then(|k| self.previous.get(k).copied())
            .or_else(|| {
                let (tagged, fallback_meta, _) = crate::audio::metadata::read_tagged_file_with_options(
                    path,
                    lofty::config::ParseOptions::new().read_tags(false),
                    crate::audio::encrypted::OpenOptions::playback(),
                )
                .ok()?;
                let duration = tagged
                    .map(|file| file.properties().duration())
                    .filter(|d| !d.is_zero())
                    .or_else(|| {
                        fallback_meta
                            .and_then(|m| m.duration_ms)
                            .filter(|&ms| ms > 0)
                            .map(std::time::Duration::from_millis)
                    })?;
                (!duration.is_zero()).then(|| duration.as_secs())
            });
        let Some(seconds) = seconds else { return true };
        if let Some(key) = key {
            self.current.insert(key, seconds);
        }
        seconds >= self.options.minimum_seconds
    }

    pub fn finish(self) {
        let Some(file) = self.file else { return };
        if self.options.startup && self.current == self.previous {
            return;
        }
        let save = || -> io::Result<()> {
            if let Some(parent) = file.parent() {
                fs::create_dir_all(parent)?;
            }
            let tmp = file.with_extension(format!("{}.tmp", std::process::id()));
            let mut writer = OpenOptions::new().write(true).create_new(true).open(&tmp)?;
            let result = writer.write_all(&serde_json::to_vec(&self.current)?);
            drop(writer);
            if let Err(error) = result.and_then(|_| fs::rename(&tmp, &file)) {
                let _ = fs::remove_file(tmp);
                return Err(error);
            }
            Ok(())
        };
        if let Err(error) = save() {
            tracing::warn!(%error, "cannot save library scan cache");
        }
    }
}

#[test]
fn startup_filter_reuses_only_unchanged_successful_duration_probes() {
    fn one_second_wav() -> Vec<u8> {
        let data_len = 16_000_u32;
        let mut bytes = Vec::with_capacity(44 + data_len as usize);
        bytes.extend_from_slice(b"RIFF");
        bytes.extend_from_slice(&(36 + data_len).to_le_bytes());
        bytes.extend_from_slice(b"WAVEfmt ");
        bytes.extend_from_slice(&16_u32.to_le_bytes());
        bytes.extend_from_slice(&1_u16.to_le_bytes());
        bytes.extend_from_slice(&1_u16.to_le_bytes());
        bytes.extend_from_slice(&8_000_u32.to_le_bytes());
        bytes.extend_from_slice(&16_000_u32.to_le_bytes());
        bytes.extend_from_slice(&2_u16.to_le_bytes());
        bytes.extend_from_slice(&16_u16.to_le_bytes());
        bytes.extend_from_slice(b"data");
        bytes.extend_from_slice(&data_len.to_le_bytes());
        bytes.resize(44 + data_len as usize, 0);
        bytes
    }
    let root = std::env::temp_dir().join(format!("spmusic-filter-{}", std::process::id()));
    fs::create_dir_all(&root).unwrap();
    let path = root.join("song.wav");
    fs::write(&path, one_second_wav()).unwrap();
    let mut options: Filters = serde_json::from_value(serde_json::json!({
        "minimumSeconds": 2, "ignoreVideo": true
    }))
    .unwrap();
    options.cache_dir = Some(root.clone());
    let mut cold = ScanFilter::new(&root, &options);
    assert!(!cold.accepts(&path, &fs::metadata(&path).unwrap()));
    let cache = cold.file.clone().unwrap();
    cold.finish();

    options.startup = true;
    options.minimum_seconds = 1;
    let mut warm = ScanFilter::new(&root, &options);
    assert_eq!(warm.previous.len(), 1);
    assert!(warm.accepts(&path, &fs::metadata(&path).unwrap()));
    assert_eq!(warm.previous, warm.current);
    drop(warm);
    options.minimum_seconds = 2;
    fs::write(&path, b"unreadable audio").unwrap();
    let mut changed = ScanFilter::new(&root, &options);
    assert!(changed.accepts(&path, &fs::metadata(&path).unwrap()));
    assert!(changed.current.is_empty());
    options.startup = false;
    assert!(ScanFilter::new(&root, &options).previous.is_empty());
    fs::write(&cache, b"{").unwrap();
    options.startup = true;
    assert!(ScanFilter::new(&root, &options).previous.is_empty());
    fs::remove_file(cache).unwrap();
    fs::remove_file(path).unwrap();
    fs::remove_dir(root).unwrap();
}

fn has_video(path: &Path) -> bool {
    use symphonia::core::{io::MediaSourceStream, probe::Hint};
    let Ok(file) = File::open(path) else {
        return false;
    };
    let stream = MediaSourceStream::new(Box::new(file), Default::default());
    let Ok(probe) = symphonia::default::get_probe().format(
        &Hint::new(),
        stream,
        &Default::default(),
        &Default::default(),
    ) else {
        return false;
    };
    probe.format.tracks().iter().any(|t| {
        t.codec_params.codec == symphonia::core::codecs::CODEC_TYPE_NULL
            && t.codec_params.sample_rate.is_none()
    })
}

#[derive(Deserialize)]
pub(crate) struct ExportList {
    name: String,
    tracks: Vec<(String, u8)>,
}

fn export(dir: &Path, list: ExportList) -> io::Result<()> {
    let name: String = list
        .name
        .chars()
        .take(90)
        .map(|c| {
            if c.is_control() || r#"<>:"/\|?*"#.contains(c) {
                '_'
            } else {
                c
            }
        })
        .collect();
    let mut content = String::from("#EXTM3U\n");
    for (path, rating) in list.tracks {
        if path.contains(['\r', '\n', '\0']) {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "无效的歌曲路径",
            ));
        }
        if (1..=5).contains(&rating) {
            content.push_str(&format!("#EXT-X-SPMUSIC-RATING:{rating}\n"))
        }
        content.push_str(&crate::audio::virtual_track::physical(Path::new(&path)).to_string_lossy());
        content.push('\n');
    }
    for i in 0..10000 {
        let suffix = if i == 0 {
            String::new()
        } else {
            format!(" ({i})")
        };
        let path = dir.join(format!("{name}{suffix}.m3u8"));
        match OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(mut file) => {
                let result = file
                    .write_all(content.as_bytes())
                    .and_then(|_| file.flush());
                if result.is_err() {
                    drop(file);
                    let _ = std::fs::remove_file(path);
                }
                return result;
            }
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(e),
        }
    }
    Err(io::Error::new(io::ErrorKind::AlreadyExists, "同名文件过多"))
}

async fn save_backup_bytes(bytes: &[u8]) -> Result<bool, String> {
    #[cfg(desktop)]
    {
        let Some(file) = rfd::AsyncFileDialog::new()
            .set_title("导出设置和数据")
            .add_filter("SpMusic", &["spmusic-backup"])
            .set_file_name("SpMusic.spmusic-backup")
            .save_file()
            .await
        else {
            return Ok(false);
        };
        if file.path().extension().and_then(|s| s.to_str()) != Some("spmusic-backup") {
            return Err("请使用 .spmusic-backup 扩展名".into());
        }
        file.write(bytes).await.map_err(|e| e.to_string())?;
        Ok(true)
    }
    #[cfg(not(desktop))]
    {
        let _ = bytes;
        Err("移动端暂不支持导出本地备份文件".into())
    }
}

#[tauri::command]
pub(crate) async fn save_settings_backup(contents: String) -> Result<bool, String> {
    save_backup_bytes(contents.as_bytes()).await
}

#[tauri::command]
pub(crate) async fn save_settings_backup_bytes(bytes: Vec<u8>) -> Result<bool, String> {
    if bytes.len() > 128 * 1024 * 1024 {
        return Err("备份超过 128 MB，请分批导出".into());
    }
    save_backup_bytes(&bytes).await
}

#[tauri::command]
pub(crate) async fn library_export_playlists(
    lists: Vec<ExportList>,
) -> Result<Option<usize>, String> {
    if lists.is_empty() {
        return Ok(Some(0));
    }
    #[cfg(desktop)]
    {
        let Some(dir) = rfd::AsyncFileDialog::new()
            .set_title("导出播放列表")
            .pick_folder()
            .await
        else {
            return Ok(None);
        };
        tauri::async_runtime::spawn_blocking(move || {
            let count = lists.len();
            for (i, list) in lists.into_iter().enumerate() {
                export(dir.path(), list).map_err(|e| format!("已导出 {i} 个，{e}"))?;
            }
            Ok(Some(count))
        })
        .await
        .map_err(|e| e.to_string())?
    }
    #[cfg(not(desktop))]
    {
        Err("移动端暂不支持导出播放列表到外部目录".into())
    }
}

#[test]
fn export_preserves_existing_files_and_sanitizes_names() {
    let dir = std::env::temp_dir().join(format!("spmusic-export-{}", std::process::id()));
    std::fs::create_dir(&dir).unwrap();
    let list = || ExportList {
        name: "a/b".into(),
        tracks: vec![("音乐.mp3".into(), 5)],
    };
    export(&dir, list()).unwrap();
    export(&dir, list()).unwrap();
    for name in ["a_b.m3u8", "a_b (1).m3u8"] {
        assert_eq!(
            std::fs::read_to_string(dir.join(name)).unwrap(),
            "#EXTM3U\n#EXT-X-SPMUSIC-RATING:5\n音乐.mp3\n"
        );
        std::fs::remove_file(dir.join(name)).unwrap();
    }
    std::fs::remove_dir(dir).unwrap();
}

#[tauri::command]
pub(crate) async fn library_folder_versions(
    window: tauri::WebviewWindow,
    registry: tauri::State<'_, crate::library_folders::LibraryFolderRegistry>,
) -> Result<std::collections::BTreeMap<String, Option<String>>, String> {
    use std::hash::{Hash, Hasher};
    use tauri::Manager;
    let dir = window
        .path()
        .app_local_data_dir()
        .map_err(|e| e.to_string())?
        .join("library");
    let roots = registry.get().map_err(|e| e.message)?.roots;
    tauri::async_runtime::spawn_blocking(move || {
        let locate = crate::library_catalog::identity::relocation::monitor(&dir)?;
        Ok(roots
            .into_iter()
            .filter(|root| root.selected || root.directory_rules.iter().any(|r| r.selected))
            .map(|root| {
                let Some(path) = locate(&root.path) else {
                    return (root.path, None);
                };
                if path != root.path && Path::new(&path).is_dir() {
                    return (root.path, Some(format!("remount:{path}")));
                }
                let version = crate::audio::load_library_folder(Path::new(&path))
                    .ok()
                    .map(|source| {
                        let mut hash = std::collections::hash_map::DefaultHasher::new();
                        source.directory_modified_at_ms.hash(&mut hash);
                        for track in source.tracks {
                            track.source_path.hash(&mut hash);
                            track.file_modified_at_ms.hash(&mut hash);
                        }
                        hash.finish().to_string()
                    });
                (root.path, version)
            })
            .collect())
    })
    .await
    .map_err(|e| e.to_string())?
}
