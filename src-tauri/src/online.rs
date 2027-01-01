use crate::app_paths::AppPaths;
use reqwest::{blocking::Client, Url};
use serde_json::Value;
use std::{
    fs,
    io::Read,
    path::{Path, PathBuf},
    time::Duration,
};

pub(crate) fn browser(url: Url) -> Result<(), String> {
    if url.scheme() != "https"
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.as_str().len() > 4096
    {
        return Err("仅支持不含登录信息的 HTTPS 网址".into());
    }
    #[cfg(windows)]
    {
        use windows::{core::HSTRING, Foundation::Uri, System::Launcher};
        let opened = Uri::CreateUri(&HSTRING::from(url.as_str()))
            .and_then(|uri| Launcher::LaunchUriAsync(&uri))
            .and_then(|task| task.get())
            .unwrap_or(false);
        if opened {
            return Ok(());
        }
    }
    #[cfg(not(windows))]
    {
        let command = if cfg!(target_os = "macos") {
            "open"
        } else {
            "xdg-open"
        };
        if std::process::Command::new(command)
            .arg(url.as_str())
            .status()
            .is_ok_and(|s| s.success())
        {
            return Ok(());
        }
    }
    Err("无法打开默认浏览器".into())
}

fn lyric_url(template: &str, artist: &str, title: &str) -> Result<Url, String> {
    let bad = "搜索网址须为 HTTPS，且路径或查询中包含 %TITLE%";
    let rest = template.strip_prefix("https://").ok_or(bad)?;
    let start = rest.find(['/', '?']).ok_or(bad)?;
    if rest[..start].contains('%')
        || !rest[start..].contains("%TITLE%")
        || template.contains('\\')
        || template.chars().any(char::is_control)
    {
        return Err(bad.into());
    }
    let encode = |s: &str| -> String {
        s.bytes()
            .map(|b| {
                if b.is_ascii_alphanumeric() {
                    (b as char).to_string()
                } else {
                    format!("%{b:02X}")
                }
            })
            .collect()
    };
    let url = Url::parse(
        &template
            .replace("%ARTIST%", &encode(artist))
            .replace("%TITLE%", &encode(title)),
    )
    .map_err(|_| bad)?;
    if url.scheme() != "https" || !url.username().is_empty() || url.password().is_some() {
        return Err(bad.into());
    }
    Ok(url)
}

#[tauri::command]
pub(crate) async fn online_search_lyrics(
    template: String,
    artist: String,
    title: String,
) -> Result<(), String> {
    let url = lyric_url(&template, &artist, &title)?;
    tauri::async_runtime::spawn_blocking(move || browser(url))
        .await
        .map_err(|_| "无法启动搜索")?
}

pub(crate) fn client() -> Result<Client, String> {
    Client::builder()
        .user_agent("SpMusic/0.1")
        .timeout(Duration::from_secs(15))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| "无法建立网络连接".into())
}

#[cfg(any(target_os = "linux", test))]
fn parse_linux_nmcli_metered(stdout: &str) -> Option<bool> {
    let mut saw_unmetered = false;
    for raw in stdout.lines() {
        let value = raw
            .split_once(':')
            .map(|(_, right)| right)
            .unwrap_or(raw)
            .trim()
            .to_ascii_lowercase();
        if value.starts_with("yes") {
            return Some(false);
        }
        if value.starts_with("no") {
            saw_unmetered = true;
        }
    }
    saw_unmetered.then_some(true)
}

fn unmetered() -> bool {
    #[cfg(windows)]
    {
        use windows::Networking::Connectivity::{NetworkCostType, NetworkInformation};
        NetworkInformation::GetInternetConnectionProfile()
            .and_then(|profile| profile.GetConnectionCost())
            .is_ok_and(|cost| {
                cost.NetworkCostType() == Ok(NetworkCostType::Unrestricted)
                    && cost.Roaming() == Ok(false)
                    && cost.OverDataLimit() == Ok(false)
            })
    }
    #[cfg(target_os = "linux")]
    {
        let output = std::process::Command::new("nmcli")
            .args(["-t", "-f", "GENERAL.METERED", "dev", "show"])
            .output();
        match output {
            Ok(out) if out.status.success() => {
                let text = String::from_utf8_lossy(&out.stdout);
                parse_linux_nmcli_metered(&text).unwrap_or(true)
            }
            _ => true,
        }
    }
    #[cfg(not(any(windows, target_os = "linux")))]
    {
        true
    }
}

#[derive(serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Picture {
    artist: String,
    album: String,
    title: String,
    portrait: bool,
    high: bool,
}

fn same(field: &Value, text: &str) -> bool {
    field
        .as_str()
        .is_some_and(|s| s.trim().to_lowercase() == text.trim().to_lowercase())
}

fn candidate(data: &Value, p: &Picture) -> Option<Url> {
    let rows = data[if p.portrait { "data" } else { "results" }].as_array()?;
    for row in rows {
        let raw = if p.portrait {
            if !same(&row["name"], &p.artist) {
                continue;
            }
            row[if p.high { "picture_xl" } else { "picture_big" }]
                .as_str()
                .map(String::from)
        } else {
            if !same(&row["artistName"], &p.artist)
                || !(if p.album.is_empty() {
                    same(&row["trackName"], &p.title)
                } else {
                    same(&row["collectionName"], &p.album)
                })
            {
                continue;
            }
            row["artworkUrl100"].as_str().map(|src| {
                src.replace(
                    "100x100bb",
                    if p.high { "2400x2400bb" } else { "1000x1000bb" },
                )
            })
        };
        if let Some(url) = raw.and_then(|s| Url::parse(&s).ok()) {
            let suffix = if p.portrait {
                ".dzcdn.net"
            } else {
                ".mzstatic.com"
            };
            if url.scheme() == "https"
                && url.host_str().is_some_and(|h| h.ends_with(suffix))
                && url.username().is_empty()
                && url.password().is_none()
            {
                return Some(url);
            }
        }
    }
    None
}

fn fetch_picture(p: &Picture) -> Result<Option<Vec<u8>>, String> {
    let mut url = Url::parse(if p.portrait {
        "https://api.deezer.com/search/artist"
    } else {
        "https://itunes.apple.com/search"
    })
    .unwrap();
    if p.portrait {
        url.query_pairs_mut().append_pair("q", &p.artist);
    } else {
        let (entity, term) = if p.album.is_empty() {
            ("song", &p.title)
        } else {
            ("album", &p.album)
        };
        url.query_pairs_mut()
            .append_pair("entity", entity)
            .append_pair("term", &format!("{} {}", p.artist, term));
    }
    url.query_pairs_mut().append_pair("limit", "12");
    let client = client()?;
    let get = |url| {
        client
            .get(url)
            .send()
            .and_then(|r| r.error_for_status())
            .map_err(|_| "在线图片请求失败")
    };
    let data: Value =
        serde_json::from_reader(get(url)?.take(512 * 1024)).map_err(|_| "图片搜索结果无效")?;
    if !data[if p.portrait { "data" } else { "results" }].is_array() {
        return Err("图片服务暂不可用".into());
    }
    let Some(url) = candidate(&data, p) else {
        return Ok(None);
    };
    let mut bytes = Vec::new();
    const LIMIT: u64 = 8 * 1024 * 1024;
    get(url)?
        .take(LIMIT + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "下载图片失败")?;
    if bytes.len() as u64 > LIMIT
        || !matches!(
            image::guess_format(&bytes),
            Ok(image::ImageFormat::Jpeg | image::ImageFormat::Png | image::ImageFormat::WebP)
        )
    {
        return Err("图片过大或格式不支持".into());
    }
    let (w, h) = image::ImageReader::new(std::io::Cursor::new(&bytes))
        .with_guessed_format()
        .map_err(|_| "图片格式无效")?
        .into_dimensions()
        .map_err(|_| "无法读取图片尺寸")?;
    if w > 4096 || h > 4096 {
        return Err("图片尺寸过大".into());
    }
    Ok(Some(bytes))
}

static CACHE: std::sync::Mutex<u64> = std::sync::Mutex::new(0);
fn trim_cache(dir: &Path, incoming: u64) -> Result<(), String> {
    const MAX_BYTES: u64 = 256 * 1024 * 1024;
    let mut used = incoming;
    let mut entries = Vec::new();
    for item in fs::read_dir(dir).map_err(|_| "无法读取图片缓存")?.flatten() {
        let Ok(meta) = item.metadata() else { continue };
        if !meta.is_file() {
            continue;
        }
        used += meta.len();
        entries.push((meta.modified().ok(), item.path(), meta.len()));
    }
    if used <= MAX_BYTES && entries.len() < 2048 {
        return Ok(());
    }
    entries.sort_unstable();
    let mut count = entries.len();
    for (_, path, len) in entries {
        if used <= MAX_BYTES && count < 2048 {
            break;
        }
        fs::remove_file(path).map_err(|_| "无法释放图片缓存空间")?;
        used -= len;
        count -= 1;
    }
    Ok(())
}

fn cached_picture(dir: &Path, p: Picture, only_unmetered: bool) -> Result<Option<PathBuf>, String> {
    if p.artist.trim().is_empty() || p.artist.len() + p.album.len() + p.title.len() > 1024 {
        return Ok(None);
    }
    let key = blake3::hash(&serde_json::to_vec(&p).unwrap())
        .to_hex()
        .to_string();
    let path = dir.join(&key);
    let miss = path.with_extension("miss");
    let epoch = *CACHE.lock().unwrap_or_else(|e| e.into_inner());
    if path.is_file() {
        return Ok(Some(path));
    }
    if miss
        .metadata()
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.elapsed().ok())
        .is_some_and(|age| age < Duration::from_secs(86400))
    {
        return Ok(None);
    }
    if only_unmetered && !unmetered() {
        return Ok(None);
    }
    let bytes = fetch_picture(&p)?;
    let guard = CACHE.lock().unwrap_or_else(|e| e.into_inner());
    if epoch != *guard {
        return Ok(None);
    }
    fs::create_dir_all(dir).map_err(|_| "无法创建图片缓存")?;
    if path.is_file() {
        return Ok(Some(path));
    }
    trim_cache(dir, bytes.as_ref().map_or(0, |data| data.len() as u64))?;
    let Some(bytes) = bytes else {
        fs::write(miss, []).map_err(|_| "无法记录图片搜索结果")?;
        return Ok(None);
    };
    let tmp = path.with_extension("tmp");
    fs::write(&tmp, bytes)
        .and_then(|_| fs::rename(tmp, &path))
        .map_err(|_| "无法写入图片缓存")?;
    Ok(Some(path))
}

#[tauri::command]
pub(crate) async fn online_artwork(
    state: tauri::State<'_, AppPaths>,
    picture: Picture,
    only_unmetered: bool,
) -> Result<Option<PathBuf>, String> {
    let dir = state.cache_dir.join("online-art-v1");
    tauri::async_runtime::spawn_blocking(move || cached_picture(&dir, picture, only_unmetered))
        .await
        .map_err(|_| "图片任务未完成")?
}

#[tauri::command]
pub(crate) async fn online_clear_artwork(
    state: tauri::State<'_, AppPaths>,
    misses_only: bool,
) -> Result<(), String> {
    let dir = state.cache_dir.join("online-art-v1");
    tauri::async_runtime::spawn_blocking(move || {
        let mut generation = CACHE.lock().unwrap_or_else(|e| e.into_inner());
        *generation += 1;
        if !dir.exists() {
            return Ok(());
        }
        for entry in fs::read_dir(dir).map_err(|_| "无法读取图片缓存")? {
            let path = entry.map_err(|_| "无法读取图片缓存")?.path();
            if !misses_only || path.extension().is_some_and(|s| s == "miss") {
                fs::remove_file(path).map_err(|_| "清理图片缓存失败")?;
            }
        }
        Ok(())
    })
    .await
    .map_err(|_| "图片清理任务未完成")?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn lyrics_encode_metadata_without_changing_destination() {
        let url = lyric_url("https://example.org/?q=%ARTIST% %TITLE%", "B & C", "你好?#").unwrap();
        assert_eq!(url.query_pairs().count(), 1);
        assert_eq!(url.query_pairs().next().unwrap().1, "B & C 你好?#");
        for bad in [
            "file:///tmp/%TITLE%",
            "https://%TITLE%.example.org/",
            "https://user:pw@example.org/%TITLE%",
            "https://example.org/",
        ] {
            assert!(lyric_url(bad, "", "song").is_err());
        }
    }
    #[test]
    #[ignore = "reaches public artwork endpoints"]
    fn live_images_and_cache_hit() {
        let dir = std::env::temp_dir().join(format!("spmusic-online-art-{}", std::process::id()));
        for portrait in [false, true] {
            let picture = || Picture {
                artist: "Daft Punk".into(),
                album: if portrait {
                    String::new()
                } else {
                    "Discovery".into()
                },
                title: String::new(),
                portrait,
                high: false,
            };
            let path = cached_picture(&dir, picture(), false)
                .unwrap()
                .expect("no matching picture");
            assert!(path.metadata().unwrap().len() > 1000);
            assert_eq!(
                cached_picture(&dir, picture(), true).unwrap(),
                Some(path.clone())
            );
            fs::remove_file(path).unwrap();
        }
        fs::remove_dir(dir).unwrap();
    }

    #[test]
    fn exact_match_and_image_host_are_required() {
        let p = Picture {
            artist: "Artist".into(),
            album: "Record".into(),
            title: String::new(),
            portrait: false,
            high: true,
        };
        let row = |artist: &str, url: &str| serde_json::json!({"artistName":artist,"collectionName":"Record","artworkUrl100":url});
        let data = serde_json::json!({"results":[row("other","https://a.mzstatic.com/other"),row("artist","https://a.mzstatic.com.example.org/100x100bb"),row("artist","https://a.mzstatic.com/100x100bb")]});
        assert_eq!(candidate(&data, &p).unwrap().path(), "/2400x2400bb");
    }

    #[test]
    fn parses_linux_nmcli_metered_output() {
        assert_eq!(parse_linux_nmcli_metered("GENERAL.METERED:no (guessed)\n"), Some(true));
        assert_eq!(parse_linux_nmcli_metered("GENERAL.METERED:no\n"), Some(true));
        assert_eq!(parse_linux_nmcli_metered("GENERAL.METERED:yes\n"), Some(false));
        assert_eq!(
            parse_linux_nmcli_metered("GENERAL.METERED:no\nGENERAL.METERED:yes (guessed)\n"),
            Some(false)
        );
        assert_eq!(parse_linux_nmcli_metered("GENERAL.METERED:unknown\n"), None);
        assert_eq!(parse_linux_nmcli_metered(""), None);
    }
}
