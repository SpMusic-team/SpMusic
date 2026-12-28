use crate::audio::AudioFolderPlaylist;
use lofty::{file::AudioFile, probe::Probe};
use serde::Deserialize;
use std::{
    fs::{File, OpenOptions},
    io::{self, Write},
    path::Path,
};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Filters {
    minimum_seconds: u64,
    ignore_video: bool,
    #[serde(default)]
    pub parse_cue:bool,
    #[serde(default)]
    pub keep_image:bool,
    pub encoding:Option<String>,
}

pub(crate) fn filter(playlist: &mut AudioFolderPlaylist, options: &Filters) {
    playlist.tracks.retain(|track| {
        let path = Path::new(&track.source_path);
        if options.ignore_video
            && path.extension().and_then(|e| e.to_str()).is_some_and(|e| {
                matches!(e.to_lowercase().as_str(), "mp4" | "m4a" | "mkv" | "webm")
            })
            && has_video(path)
        {
            return false;
        }
        if options.minimum_seconds == 0 {
            return true;
        }
        let Ok(file) = Probe::open(path).and_then(|p| {
            p.options(lofty::config::ParseOptions::new().read_tags(false))
                .read()
        }) else {
            return true;
        };
        let duration = file.properties().duration();
        duration.is_zero() || duration.as_secs() >= options.minimum_seconds
    });
    playlist.selected_index = 0;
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

#[tauri::command]
pub(crate) async fn library_export_playlists(
    lists: Vec<ExportList>,
) -> Result<Option<usize>, String> {
    if lists.is_empty() {
        return Ok(Some(0));
    }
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
    registry: tauri::State<'_, crate::library_folders::LibraryFolderRegistry>,
) -> Result<std::collections::BTreeMap<String, Option<String>>, String> {
    use std::hash::{Hash, Hasher};
    let roots = registry.get().map_err(|e| e.message)?.roots;
    tauri::async_runtime::spawn_blocking(move || {
        roots
            .into_iter()
            .filter(|root| root.selected || root.directory_rules.iter().any(|r| r.selected))
            .map(|root| {
                let version = crate::audio::load_library_folder(Path::new(&root.path))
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
            .collect()
    })
    .await
    .map_err(|e| e.to_string())
}
