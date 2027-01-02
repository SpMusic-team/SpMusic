use super::*;
use chrono::{Local, TimeZone};
use std::io::{BufRead, BufReader, Read, Seek};

#[derive(Deserialize)]
struct Account {
    user_id: i64,
    username: String,
}
#[derive(Deserialize)]
pub(super) struct Record {
    pub(super) listened_at: f64,
    track_metadata: Metadata,
}
#[derive(Deserialize)]
struct Metadata {
    track_name: String,
    artist_name: String,
    release_name: Option<String>,
}

pub(super) fn event(row: Record) -> Option<(Key, Song)> {
    let stamp = (row.listened_at * 1000.).round() as i64;
    if !(1_033_430_400_000..=Local::now().timestamp_millis() + 86400000).contains(&stamp) {
        return None;
    }
    let m = row.track_metadata;
    let title = m.track_name.trim();
    let artist = m.artist_name.trim();
    let album = m.release_name.as_deref().unwrap_or("").trim();
    if title.is_empty()
        || artist.is_empty()
        || [title, artist, album]
            .iter()
            .any(|s| s.len() > 4096 || s.contains('\0'))
    {
        return None;
    }
    let day = Local
        .timestamp_millis_opt(stamp)
        .single()?
        .format("%Y-%m-%d")
        .to_string();
    Some((
        (stamp, identity(artist, title)),
        Song {
            day,
            title: title.into(),
            artist: artist.into(),
            album: album.into(),
            local_track: None,
        },
    ))
}

fn month(path: &str) -> bool {
    let Some((year, month)) = path
        .strip_prefix("listens/")
        .and_then(|p| p.strip_suffix(".jsonl"))
        .and_then(|p| p.split_once('/'))
    else {
        return false;
    };
    year.len() == 4
        && year.bytes().all(|b| b.is_ascii_digit())
        && month.len() <= 2
        && month.bytes().all(|b| b.is_ascii_digit())
        && matches!(month.parse::<u8>(), Ok(1..=12))
}

pub(super) fn parse(input: impl Read + Seek) -> Result<Import> {
    parse_export(input, false)
}

pub(super) fn parse_export(input: impl Read + Seek, allow_empty: bool) -> Result<Import> {
    const CORRUPT: &str = "ListenBrainz ZIP 损坏或压缩格式不受支持";
    const LIMIT: u64 = 256 * 1024 * 1024;
    const LINE: u64 = 256 * 1024;
    let mut zip = zip::ZipArchive::new(input).map_err(|_| CORRUPT)?;
    if zip.len() > 2048 {
        return Err("压缩包文件数超过 2048".into());
    }
    let mut files = Vec::new();
    let mut total = 0u64;
    for i in 0..zip.len() {
        let f = zip.by_index_raw(i).map_err(|_| CORRUPT)?;
        if f.enclosed_name().is_none()
            || f.name().contains('\\')
            || f.name().split('/').any(|s| s == "..")
        {
            return Err("压缩包包含不安全路径".into());
        }
        if month(f.name()) {
            total = total.saturating_add(f.size());
            if total > LIMIT {
                return Err("解压后记录超过 256 MiB，请按年份导出".into());
            }
            files.push(i);
        } else if allow_empty && f.name().starts_with("listens/") && !f.is_dir() {
            return Err("导出包的播放记录目录格式不受支持".into());
        }
    }
    let user: Account = {
        let f = zip
            .by_name("user.json")
            .map_err(|_| "缺少 user.json，请选择 ListenBrainz 原始导出 ZIP")?;
        if f.size() > 65536 {
            return Err("账户信息过大".into());
        }
        serde_json::from_reader(f.take(65537)).map_err(|_| "无法解析 ListenBrainz 账户信息")?
    };
    if user.user_id <= 0 || user.username.trim().is_empty() || user.username.len() > 256 {
        return Err("账户信息无效".into());
    }
    let mut data = Import {
        account: user.user_id,
        preview: Preview {
            username: user.username,
            ..Default::default()
        },
        ..Default::default()
    };
    let mut line = Vec::new();
    let mut bytes = 0;
    let mut count = 0;
    for i in files {
        let f = zip.by_index(i).map_err(|_| CORRUPT)?;
        let mut reader = BufReader::new(f);
        loop {
            line.clear();
            let n = reader
                .by_ref()
                .take(LINE + 1)
                .read_until(b'\n', &mut line)
                .map_err(|_| CORRUPT)? as u64;
            if n == 0 {
                break;
            }
            bytes += n;
            count += 1;
            if bytes > LIMIT || count > 500_000 {
                return Err("记录过多，请分年导出（上限 50 万行、256 MiB）".into());
            }
            if n > LINE {
                return Err("单条数据超过 256 KiB".into());
            }
            if line.iter().all(u8::is_ascii_whitespace) {
                continue;
            }
            let Some((key, song)) = serde_json::from_slice(&line).ok().and_then(event) else {
                data.preview.invalid += 1;
                continue;
            };
            // A later export can enrich MBIDs or recording_msid without adding a listen.
            if data.events.insert(key, song).is_some() {
                data.preview.collisions += 1;
            }
        }
    }
    if data.events.is_empty() && (!allow_empty || data.preview.invalid > 0) {
        return Err(format!(
            "未找到有效播放记录（无效 {} 条），请选择包含逐次记录的历史导出包",
            data.preview.invalid
        ));
    }
    Ok(data)
}
