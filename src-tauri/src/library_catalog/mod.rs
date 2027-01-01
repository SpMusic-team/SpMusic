pub(crate) mod identity;
pub(crate) mod restore;
mod shadow;
#[cfg(test)]
mod tests;

use crate::{
    app_paths::AppPaths, library_folders::LibraryFolderRegistry,
    library_playlists::LibraryPlaylistRegistry, library_streams::LibraryStreamRegistry,
};
use rusqlite::{Connection, OpenFlags};
use serde::Serialize;
use std::{collections::BTreeMap, fs, io::Write, path::Path, sync::Mutex};
use tauri::Manager;

type Result<T> = std::result::Result<T, String>;
type Storage = BTreeMap<String, Option<String>>;
const KEYS: [&str; 12] = [
    "custom-playlists",
    "playlist.aliases",
    "library-added-times",
    "track-ratings",
    "most-played",
    "recently-played",
    "bookmarks",
    "library-queue",
    "song-manual-order",
    "library.positions",
    "player.session",
    "player.session.position",
];
const REGISTRIES: [&str; 3] = [
    "library-folders.v1.json",
    "library-playlists.v1.json",
    "library-streams.v1.json",
];
static RUN: Mutex<()> = Mutex::new(());

#[derive(Serialize, serde::Deserialize, Default, Debug)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Report {
    format: u32,
    app_version: String,
    folder: String,
    files: BTreeMap<String, String>,
    missing: Vec<String>,
    domains: BTreeMap<String, usize>,
    unavailable_roots: usize,
    songs: usize,
    matched_ratings: usize,
    candidate_ratings: usize,
    unresolved_ratings: usize,
    history_rounds: i64,
    history_ms: i64,
    play_count: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    ticket: Option<String>,
}

#[tauri::command]
pub(crate) async fn library_identity_rehearse(
    window: tauri::WebviewWindow,
    paths: tauri::State<'_, AppPaths>,
    storage: Storage,
    prepare: Option<bool>,
) -> Result<Option<Report>> {
    if window.label() != "main" {
        return Err("仅主窗口可导出媒体库".into());
    }
    let data = paths.data_dir.clone();
    let local = window
        .path()
        .app_local_data_dir()
        .map_err(|e| e.to_string())?;
    let history = local.join("listening/history.sqlite3");
    let Some(dir) = rfd::AsyncFileDialog::new()
        .set_title("选择私人备份目录（包含播放历史和流地址）")
        .pick_folder()
        .await
    else {
        return Ok(None);
    };
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = RUN.try_lock().map_err(|_| "已有演练正在运行")?;
        let mut report = export(&data, &history, dir.path(), &storage)?;
        restore::record(&local.join("library"), &report)?;
        if prepare.unwrap_or_default() {
            identity::prepare(dir.path(), &storage, &mut report)?;
        }
        Ok(Some(report))
    })
    .await
    .map_err(|_| "演练任务中断".to_string())?
}

fn save(path: &Path, bytes: &[u8]) -> Result<()> {
    let mut f = fs::File::create_new(path).map_err(|e| e.to_string())?;
    f.write_all(bytes)
        .and_then(|_| f.sync_all())
        .map_err(|e| e.to_string())
}
fn digest(path: &Path) -> Result<String> {
    let mut hash = blake3::Hasher::new();
    hash.update_reader(fs::File::open(path).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    Ok(hash.finalize().to_hex().to_string())
}
fn sql(e: rusqlite::Error) -> String {
    format!("数据库核验失败：{e}")
}
fn readonly(path: &Path) -> Result<Connection> {
    Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(sql)
}
fn check(db: &Connection) -> Result<()> {
    let result: String = db
        .query_row("PRAGMA integrity_check", [], |r| r.get(0))
        .map_err(sql)?;
    if result != "ok"
        || db
            .prepare("PRAGMA foreign_key_check")
            .map_err(sql)?
            .exists([])
            .map_err(sql)?
    {
        return Err("数据库完整性检查未通过".into());
    }
    Ok(())
}
fn history_totals(db: &Connection) -> Result<(i64, i64)> {
    db.query_row(
        "SELECT (SELECT count(*) FROM rounds),coalesce(sum(ms),0) FROM parts",
        [],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )
    .map_err(sql)
}
fn backup_history(source: &Path, target: &Path) -> Result<(i64, i64)> {
    let mut db = readonly(source)?;
    let tx = db.transaction().map_err(sql)?;
    let version: i64 = tx
        .query_row("PRAGMA user_version", [], |r| r.get(0))
        .map_err(sql)?;
    if !(1..=2).contains(&version) {
        return Err("不支持的播放历史版本".into());
    }
    let expected = history_totals(&tx)?;
    tx.backup("main", target, None).map_err(sql)?;
    let copy = readonly(target)?;
    check(&copy)?;
    if history_totals(&copy)? != expected {
        return Err("播放历史对账失败".into());
    }
    Ok(expected)
}
fn export(data: &Path, history: &Path, parent: &Path, storage: &Storage) -> Result<Report> {
    if storage.len() != KEYS.len()
        || KEYS
            .iter()
            .any(|k| !storage.contains_key(&format!("spmusic.{k}.v1")))
    {
        return Err("本地存储清单不完整".into());
    }
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|e| e.to_string())?
        .as_nanos();
    let name = format!("SpMusic-{stamp}");
    let dir = parent.join(format!("{name}.partial"));
    fs::create_dir(&dir).map_err(|e| e.to_string())?;
    let mut report = Report {
        format: 1,
        app_version: env!("CARGO_PKG_VERSION").into(),
        folder: name.clone(),
        ..Default::default()
    };
    let result = (|| -> Result<()> {
        for file in REGISTRIES {
            let path = data.join(file);
            if !path.try_exists().map_err(|e| e.to_string())? {
                report.missing.push(file.into());
                continue;
            }
            let bytes = fs::read(path).map_err(|e| e.to_string())?;
            save(&dir.join(file), &bytes)?;
            report
                .files
                .insert(file.into(), blake3::hash(&bytes).to_hex().to_string());
        }
        let raw = serde_json::to_vec(storage).map_err(|e| e.to_string())?;
        save(&dir.join("storage.json"), &raw)?;
        report.files.insert(
            "storage.json".into(),
            blake3::hash(&raw).to_hex().to_string(),
        );
        if history.try_exists().map_err(|e| e.to_string())? {
            let copy = dir.join("history.sqlite3");
            (report.history_rounds, report.history_ms) = backup_history(history, &copy)?;
            report
                .files
                .insert("history.sqlite3".into(), digest(&copy)?);
        } else {
            report.missing.push("history.sqlite3".into())
        }
        let settings = LibraryFolderRegistry::new(&dir)
            .get()
            .map_err(|e| e.message)?;
        LibraryPlaylistRegistry::new(&dir)
            .validate_snapshot()
            .map_err(|e| e.message)?;
        let streams = LibraryStreamRegistry::new(&dir)
            .get()
            .map_err(|e| e.message)?;
        report
            .domains
            .insert("streams".into(), streams.tracks.len());
        shadow::build(&dir, &settings, storage, &mut report)?;
        report.files.insert(
            "shadow.sqlite3".into(),
            digest(&dir.join("shadow.sqlite3"))?,
        );
        for (file, hash) in &report.files {
            if digest(&dir.join(file))? != *hash {
                return Err(format!("{file} 副本校验失败"));
            }
        }
        for file in REGISTRIES {
            let path = data.join(file);
            if path.try_exists().map_err(|e| e.to_string())? != report.files.contains_key(file)
                || (report.files.contains_key(file) && digest(&path)? != report.files[file])
            {
                return Err("演练期间媒体库发生更改，请重试".into());
            }
        }
        save(
            &dir.join("report.json"),
            &serde_json::to_vec_pretty(&report).map_err(|e| e.to_string())?,
        )?;
        fs::rename(&dir, parent.join(&name)).map_err(|e| e.to_string())
    })();
    result.map_err(|e| format!("{e}。未发布备份，请检查并清理 {name}.partial 中的私人数据"))?;
    Ok(report)
}
