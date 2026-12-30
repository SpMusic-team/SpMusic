use super::{encrypted::OpenOptions, folder_cover, info, metadata::read_tagged_file_with_options};
use base64::{engine::general_purpose::STANDARD, Engine};
use lofty::{config::ParseOptions, file::TaggedFileExt, tag::ItemKey};
use reqwest::{blocking::Client, Url};
use std::{io::Read, path::Path};

#[tauri::command]
pub(crate) async fn audio_clear_artwork_thumbnails(
    state: tauri::State<'_, crate::AppPaths>,
) -> Result<(), String> {
    let cache = state.cache_dir.clone();
    tauri::async_runtime::spawn_blocking(move || super::cover_cache::clear_thumbnails(&cache))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub(crate) async fn audio_artwork_query(
    app: tauri::AppHandle,
    path: String,
    fallback: bool,
    prefer: bool,
) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = info::authorized(&app, &path)?;
        artwork_query_for_path(&path, fallback, prefer)
    })
    .await
    .map_err(|e| e.to_string())?
}

pub(super) fn artwork_query_for_path(
    path: &Path,
    fallback: bool,
    prefer: bool,
) -> Result<Option<String>, String> {
    let (file_opt, fallback_meta, _) =
        read_tagged_file_with_options(path, ParseOptions::default(), OpenOptions::full())
            .map_err(|e| e.to_string())?;
    if file_opt
        .as_ref()
        .is_some_and(|file| file.tags().iter().any(|tag| !tag.pictures().is_empty()))
    {
        return Ok(None);
    }
    if fallback_meta
        .as_ref()
        .and_then(|meta| meta.cover_bytes.as_deref())
        .is_some_and(|bytes| !bytes.is_empty())
    {
        return Ok(None);
    }
    if !prefer
        && folder_cover::sibling_cover_art(&path.to_string_lossy(), None)
            .map_err(|_| "无法检查目录封面")?
            .is_some()
    {
        return Ok(None);
    }
    let tag = file_opt
        .as_ref()
        .and_then(|file| file.primary_tag().or_else(|| file.first_tag()));
    let field = |key| {
        tag.and_then(|t| t.get_string(key))
            .map(str::trim)
            .filter(|s| !s.is_empty())
    };
    let album = field(ItemKey::AlbumTitle).or_else(|| {
        fallback_meta
            .as_ref()
            .and_then(|m| m.album.as_deref())
            .map(str::trim)
            .filter(|s| !s.is_empty())
    });
    let title = album.or_else(|| {
        fallback
            .then(|| {
                field(ItemKey::TrackTitle)
                    .or_else(|| {
                        fallback_meta
                            .as_ref()
                            .and_then(|m| m.title.as_deref())
                            .map(str::trim)
                            .filter(|s| !s.is_empty())
                    })
                    .or_else(|| path.file_stem()?.to_str())
            })
            .flatten()
    });
    let artist = field(ItemKey::AlbumArtist)
        .or_else(|| field(ItemKey::TrackArtist))
        .or_else(|| {
            fallback_meta
                .as_ref()
                .and_then(|m| m.artist.as_deref())
                .map(str::trim)
                .filter(|s| !s.is_empty())
        });
    Ok(title.map(|name| {
        format!("{} {}", artist.unwrap_or_default(), name)
            .trim()
            .to_owned()
    }))
}

#[cfg(windows)]
fn unmetered() -> bool {
    use windows::Networking::Connectivity::{NetworkCostType, NetworkInformation};
    NetworkInformation::GetInternetConnectionProfile()
        .and_then(|profile| profile.GetConnectionCost())
        .and_then(|cost| cost.NetworkCostType())
        .is_ok_and(|kind| kind == NetworkCostType::Unrestricted)
}

#[cfg(not(windows))]
fn unmetered() -> bool {
    false
}

fn artist_picture(client: &Client, query: &str, high: bool) -> Result<Option<String>, String> {
    let endpoint = if query.chars().any(|c| ('一'..='鿿').contains(&c)) {
        "https://zh.wikipedia.org/w/api.php"
    } else {
        "https://en.wikipedia.org/w/api.php"
    };
    let mut url = Url::parse(endpoint).unwrap();
    url.query_pairs_mut()
        .append_pair("action", "query")
        .append_pair("format", "json")
        .append_pair("formatversion", "2")
        .append_pair("redirects", "1")
        .append_pair("titles", query)
        .append_pair("prop", "pageimages")
        .append_pair("pithumbsize", if high { "2400" } else { "1000" });
    let response = client
        .get(url)
        .send()
        .and_then(|r| r.error_for_status())
        .map_err(|e| e.to_string())?;
    let json: serde_json::Value =
        serde_json::from_reader(response.take(512 * 1024)).map_err(|e| e.to_string())?;
    let page = json["query"]["pages"].get(0).ok_or("艺术家查询失败")?;
    Ok(page["thumbnail"]["source"].as_str().map(str::to_owned))
}

fn allowed_image(url: &Url, artist: bool) -> bool {
    url.scheme() == "https"
        && url.port().is_none()
        && url.host_str().is_some_and(|host| {
            if artist {
                matches!(host, "upload.wikimedia.org" | "thumb.wikimedia.org")
            } else {
                host.ends_with(".mzstatic.com")
            }
        })
}

#[tauri::command]
pub(crate) async fn audio_download_picture(
    query: String,
    artist: bool,
    high: bool,
    unrestricted_only: bool,
) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if query.trim().is_empty()
            || query.chars().count() > 150
            || query.contains("://")
            || query.contains('\\')
        {
            return Err("无效搜索词".into());
        }
        if unrestricted_only && !unmetered() {
            return Err("网络计费状态不允许自动下载".into());
        }
        let client = Client::builder()
            .user_agent("SpMusic/1.0 (desktop music player; artwork)")
            .timeout(std::time::Duration::from_secs(12))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|e| e.to_string())?;
        let result = if artist {
            artist_picture(&client, &query, high)?
        } else {
            info::search_albums(&query, high)?.into_iter().next()
        };
        let Some(raw) = result else { return Ok(None) };
        let url = Url::parse(&raw).map_err(|e| e.to_string())?;
        if !allowed_image(&url, artist) {
            return Err("图片来源不受支持".into());
        }
        let mut bytes = Vec::new();
        const LIMIT: u64 = 12 * 1024 * 1024;
        client
            .get(url)
            .send()
            .and_then(|r| r.error_for_status())
            .map_err(|e| e.to_string())?
            .take(LIMIT + 1)
            .read_to_end(&mut bytes)
            .map_err(|e| e.to_string())?;
        if bytes.len() as u64 > LIMIT {
            return Err("图片过大".into());
        }
        let format = image::guess_format(&bytes).map_err(|_| "图片格式无效")?;
        if !matches!(
            format,
            image::ImageFormat::Jpeg | image::ImageFormat::Png | image::ImageFormat::WebP
        ) {
            return Err("图片格式不受支持".into());
        }
        let (w, h) = image::ImageReader::with_format(std::io::Cursor::new(&bytes), format)
            .into_dimensions()
            .map_err(|_| "图片尺寸无效")?;
        if w.saturating_mul(h) > 24_000_000 {
            return Err("图片尺寸过大".into());
        }
        Ok(Some(format!(
            "data:{};base64,{}",
            format.to_mime_type(),
            STANDARD.encode(bytes)
        )))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[test]
fn artwork_hosts_are_specific_to_the_provider() {
    for (url, artist, allowed) in [
        ("https://is1.mzstatic.com/a", false, true),
        ("https://upload.wikimedia.org/a", true, true),
        ("https://thumb.wikimedia.org/a", true, true),
        ("https://upload.wikimedia.org/a", false, false),
        ("https://fake-mzstatic.com/a", false, false),
        ("http://is1.mzstatic.com/a", false, false),
    ] {
        assert_eq!(allowed_image(&Url::parse(url).unwrap(), artist), allowed);
    }
}
