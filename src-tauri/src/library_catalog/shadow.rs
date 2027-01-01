use super::*;
use crate::library_folders::{track_is_selected, LibraryFolderSettings};
use rusqlite::params;
use serde_json::Value;

fn path_key(value: &str) -> String {
    if crate::audio::network::is_stream(value) {
        value.to_owned()
    } else {
        value.replace('\\', "/")
    }
}

fn insert_path(db: &Connection, path: &str, id: Option<&str>) -> Result<()> {
    let key = path_key(path);
    if key.trim().is_empty() {
        return Err("曲目路径为空".into());
    }
    db.prepare_cached(
        "INSERT INTO songs(path,legacy_id) VALUES(?1,?2)
        ON CONFLICT(path) DO UPDATE SET legacy_id=excluded.legacy_id
        WHERE songs.legacy_id IS NULL AND excluded.legacy_id IS NOT NULL",
    )
    .map_err(sql)?
    .execute(params![key, id])
    .map_err(sql)?;
    if id.is_none() && !crate::audio::network::is_stream(path) {
        // A lexical match alone is a hint, never a confirmed transfer of ownership.
        let mut stmt = db
            .prepare_cached("INSERT OR IGNORE INTO candidates VALUES(?,?)")
            .map_err(sql)?;
        let legacy = crate::audio::legacy_path_id(Path::new(path));
        stmt.execute(params![legacy, key]).map_err(sql)?;
        #[cfg(windows)]
        if path.contains('/') {
            let windows = crate::audio::legacy_path_id(Path::new(&path.replace('/', "\\")));
            stmt.execute(params![windows, key]).map_err(sql)?;
        }
    }
    Ok(())
}

fn storage_rows(domain: &str, value: &Value) -> Result<Vec<Value>> {
    let invalid = || format!("{domain} 格式或版本无效");
    if domain == "library-added-times" {
        return value
            .as_array()
            .ok_or_else(invalid)?
            .iter()
            .map(|pair| {
                let path = pair[0].as_str().ok_or_else(invalid)?;
                if !pair[1].is_number() {
                    return Err(invalid());
                }
                Ok(serde_json::json!({"sourcePath":path,"original":pair}))
            })
            .collect();
    }
    if domain == "playlist.aliases" {
        return Ok(value
            .as_object()
            .ok_or_else(invalid)?
            .iter()
            .map(|(key, name)| serde_json::json!([key, name]))
            .collect());
    }
    if domain == "library.positions" {
        return Ok(value
            .as_object()
            .ok_or_else(invalid)?
            .iter()
            .map(|(path, position)| serde_json::json!({"sourcePath":path,"position":position}))
            .collect());
    }
    if value["version"].as_i64() != Some(1) {
        return Err(invalid());
    }
    match domain {
        "custom-playlists" => Ok(value["playlists"].as_array().ok_or_else(invalid)?.clone()),
        "player.session" | "player.session.position" => Ok(vec![value.clone()]),
        "song-manual-order" => Ok(value["orders"].as_array().ok_or_else(invalid)?.clone()),
        _ => Ok(value["entries"].as_array().ok_or_else(invalid)?.clone()),
    }
}

fn stage(db: &Connection, domain: &str, index: usize, row: &Value) -> Result<()> {
    let invalid = || format!("{domain} 第 {} 项无效", index + 1);
    let path = row["sourcePath"].as_str();
    let mut legacy = None;
    let mut plays = None;
    let mut time = None;
    match domain {
        "playlist.aliases" => {}
        "custom-playlists" => {
            for track in row["tracks"].as_array().ok_or_else(invalid)? {
                insert_path(db, track["sourcePath"].as_str().ok_or_else(invalid)?, None)?;
            }
        }
        "track-ratings" => {
            legacy = Some(
                row["trackId"]
                    .as_str()
                    .filter(|v| !v.trim().is_empty())
                    .ok_or_else(invalid)?,
            );
            if !matches!(row["rating"].as_i64(), Some(1..=5)) {
                return Err(invalid());
            }
        }
        "song-manual-order" => {
            for p in row["paths"].as_array().ok_or_else(invalid)? {
                insert_path(db, p.as_str().ok_or_else(invalid)?, None)?;
            }
        }
        _ => {
            insert_path(db, path.ok_or_else(invalid)?, None)?;
            if matches!(domain, "most-played" | "recently-played") {
                time = Some(
                    row["lastPlayedAt"]
                        .as_f64()
                        .filter(|n| *n > 0.)
                        .ok_or_else(invalid)?,
                );
            }
            if domain == "most-played" {
                plays = Some(
                    row["playCount"]
                        .as_i64()
                        .filter(|n| (1..=9_007_199_254_740_991).contains(n))
                        .ok_or_else(invalid)?,
                );
            }
            if domain == "player.session" {
                if let Some(tracks) = row
                    .pointer("/playlist/customPlaylist/tracks")
                    .and_then(Value::as_array)
                {
                    for track in tracks {
                        insert_path(db, track["sourcePath"].as_str().ok_or_else(invalid)?, None)?
                    }
                }
            }
        }
    }
    db.prepare_cached("INSERT INTO records(domain,ordinal,payload,path,legacy_id,plays,played_at) VALUES(?,?,?,?,?,?,?)")
        .map_err(sql)?.execute(params![domain,index,row.to_string(),path.map(path_key),legacy,plays,time]).map_err(sql)?;
    Ok(())
}

pub(super) fn build(
    dir: &Path,
    settings: &LibraryFolderSettings,
    storage: &Storage,
    report: &mut Report,
) -> Result<()> {
    let file = dir.join("shadow.sqlite3");
    let mut catalog = Connection::open(&file).map_err(sql)?;
    catalog
        .execute_batch("PRAGMA foreign_keys=ON; PRAGMA synchronous=FULL;")
        .map_err(sql)?;
    let db = catalog.transaction().map_err(sql)?;
    db.execute_batch(include_str!("shadow.sql")).map_err(sql)?;
    report.domains.insert("roots".into(), settings.roots.len());
    for root in &settings.roots {
        if !root.selected && !root.directory_rules.iter().any(|r| r.selected) {
            continue;
        }
        let Ok(list) = crate::audio::load_library_folder(Path::new(&root.path)) else {
            report.unavailable_roots += 1;
            continue;
        };
        for track in list.tracks {
            if track_is_selected(
                root,
                Path::new(&list.source_path),
                Path::new(&track.source_path),
            ) {
                insert_path(&db, &track.source_path, Some(&track.id))?;
            }
        }
    }
    if report.files.contains_key(REGISTRIES[1]) {
        let raw = fs::read(dir.join(REGISTRIES[1])).map_err(|e| e.to_string())?;
        let value: Value = serde_json::from_slice(&raw).map_err(|e| e.to_string())?;
        let lists = value["playlists"].as_array().ok_or("歌单清单无效")?;
        report.domains.insert("playlists".into(), lists.len());
        for (n, list) in lists.iter().enumerate() {
            let name = format!("playlist:{n}");
            let tracks = list["tracks"].as_array().ok_or("歌单曲目无效")?;
            report.domains.insert(name.clone(), tracks.len());
            for (i, track) in tracks.iter().enumerate() {
                stage(&db, &name, i, track)?
            }
        }
    }
    if report.files.contains_key("history.sqlite3") {
        let history = readonly(&dir.join("history.sqlite3"))?;
        let mut stmt = history.prepare("SELECT path FROM tracks").map_err(sql)?;
        let mut count = 0;
        for path in stmt.query_map([], |r| r.get::<_, String>(0)).map_err(sql)? {
            let path = path.map_err(sql)?;
            insert_path(&db, &path, None)?;
            count += 1;
        }
        report.domains.insert("historyTracks".into(), count);
    }
    for domain in KEYS {
        let key = format!("spmusic.{domain}.v1");
        let Some(raw) = &storage[&key] else {
            report.missing.push(key);
            continue;
        };
        let value: Value = serde_json::from_str(raw).map_err(|_| format!("{key} 无法解析"))?;
        let rows = storage_rows(domain, &value)?;
        report.domains.insert(domain.into(), rows.len());
        for (i, row) in rows.iter().enumerate() {
            stage(&db, domain, i, row)?
        }
    }
    db.execute_batch("UPDATE records SET song_id=(SELECT song_id FROM songs WHERE songs.path=records.path)
        WHERE path IS NOT NULL;
        UPDATE records SET song_id=(SELECT min(song_id) FROM songs WHERE songs.legacy_id=records.legacy_id HAVING count(*)=1)
        WHERE domain='track-ratings';").map_err(sql)?;
    db.commit().map_err(sql)?;
    drop(catalog);
    let copy = readonly(&file)?;
    check(&copy)?;
    verify_records(&copy, dir, report)?;
    report.songs = copy
        .query_row("SELECT count(*) FROM songs", [], |r| r.get(0))
        .map_err(sql)?;
    (report.matched_ratings,report.unresolved_ratings)=copy.query_row(
        "SELECT count(song_id), count(*)-count(song_id) FROM records WHERE domain='track-ratings'",[],|r|Ok((r.get(0)?,r.get(1)?))).map_err(sql)?;
    report.candidate_ratings = copy
        .query_row(
            "SELECT count(*) FROM records r WHERE domain='track-ratings' AND song_id IS NULL
         AND EXISTS(SELECT 1 FROM candidates c WHERE c.legacy_id=r.legacy_id)",
            [],
            |r| r.get(0),
        )
        .map_err(sql)?;
    report.play_count = copy
        .query_row("SELECT coalesce(sum(plays),0) FROM baseline", [], |r| {
            r.get(0)
        })
        .map_err(sql)?;
    Ok(())
}

// Reopen the exported inputs, independently of the read/write transaction. A count
// alone would miss swapped playlist entries and silently changed user data.
pub(super) fn verify_records(db: &Connection, dir: &Path, report: &Report) -> Result<()> {
    let mut query = db
        .prepare("SELECT ordinal,payload FROM records WHERE domain=? ORDER BY ordinal")
        .map_err(sql)?;
    let mut verify = |domain: &str, expected: &[Value]| -> Result<()> {
        let mut rows = query.query([domain]).map_err(sql)?;
        for (n, original) in expected.iter().enumerate() {
            let row = rows
                .next()
                .map_err(sql)?
                .ok_or_else(|| format!("{domain} 记录缺失"))?;
            if row.get::<_, usize>(0).map_err(sql)? != n
                || row.get::<_, String>(1).map_err(sql)? != original.to_string()
            {
                return Err(format!("{domain} 第 {} 条对账失败", n + 1));
            }
        }
        if rows.next().map_err(sql)?.is_some() {
            return Err(format!("{domain} 记录重复"));
        }
        Ok(())
    };
    let read = |file: &str| fs::read(dir.join(file)).map_err(|e| e.to_string());
    let storage: Storage =
        serde_json::from_slice(&read("storage.json")?).map_err(|e| e.to_string())?;
    for domain in KEYS {
        let key = format!("spmusic.{domain}.v1");
        if let Some(raw) = storage.get(&key).ok_or("本地存储副本缺项")? {
            let value: Value = serde_json::from_str(raw).map_err(|e| e.to_string())?;
            verify(domain, &storage_rows(domain, &value)?)?;
        }
    }
    if report.files.contains_key(REGISTRIES[1]) {
        let value: Value =
            serde_json::from_slice(&read(REGISTRIES[1])?).map_err(|e| e.to_string())?;
        for (n, list) in value["playlists"]
            .as_array()
            .ok_or("歌单清单无效")?
            .iter()
            .enumerate()
        {
            verify(
                &format!("playlist:{n}"),
                list["tracks"].as_array().ok_or("歌单曲目无效")?,
            )?;
        }
    }
    Ok(())
}
