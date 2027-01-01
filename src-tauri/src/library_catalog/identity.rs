use super::*;
use rusqlite::params;
use serde::Deserialize;
use std::path::PathBuf;
pub(crate) mod relocation;
#[cfg(test)]
mod tests;

const PRIMARY: &str = "catalog.sqlite3";
const MIRROR: &str = "identity-recovery.sqlite3";
const ENABLED: &str = "identity.enabled";
const SCHEMA: &str = "CREATE TABLE identities(
    path TEXT PRIMARY KEY NOT NULL,
    song_id TEXT UNIQUE NOT NULL CHECK(length(song_id)=37 AND substr(song_id,1,5)='song-'),
    legacy_id TEXT
);
CREATE INDEX legacy_id_index ON identities(legacy_id);
PRAGMA application_id=1397770573;
PRAGMA user_version=1;";
type Binding = (String, String, Option<String>);

struct Pending {
    ticket: String,
    folder: PathBuf,
    storage_hash: String,
    registries: BTreeMap<String, String>,
    rows: Vec<Binding>,
}
static PENDING: Mutex<Option<Pending>> = Mutex::new(None);

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub(crate) struct State {
    enabled: bool,
    rows: Vec<Binding>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Track {
    source_path: String,
    id: String,
}

fn fingerprint(storage: &Storage) -> Result<String> {
    Ok(
        blake3::hash(&serde_json::to_vec(storage).map_err(|e| e.to_string())?)
            .to_hex()
            .to_string(),
    )
}
fn bindings(db: &Connection, table: &str) -> Result<Vec<Binding>> {
    let mut stmt = db
        .prepare(&format!(
            "SELECT path,song_id,legacy_id FROM {table} ORDER BY path"
        ))
        .map_err(sql)?;
    let rows = stmt
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .map_err(sql)?;
    rows.collect::<rusqlite::Result<_>>().map_err(sql)
}
pub(super) fn prepare(parent: &Path, storage: &Storage, report: &mut Report) -> Result<()> {
    let path = parent.join(&report.folder).join("shadow.sqlite3");
    if digest(&path)? != report.files["shadow.sqlite3"] {
        return Err("演练文件已改变".into());
    }
    let db = readonly(&path)?;
    let mut rows = bindings(&db, "songs")?;
    rows.retain(|(path, _, _)| !crate::audio::network::is_stream(path));
    let ticket: String = db
        .query_row("SELECT lower(hex(randomblob(16)))", [], |r| r.get(0))
        .map_err(sql)?;
    *PENDING.lock().map_err(|_| "迁移准备状态不可用")? = Some(Pending {
        ticket: ticket.clone(),
        folder: parent.join(&report.folder),
        storage_hash: fingerprint(storage)?,
        registries: report.files.clone(),
        rows,
    });
    report.ticket = Some(ticket);
    Ok(())
}
fn exists(path: &Path) -> Result<bool> {
    path.try_exists().map_err(|e| e.to_string())
}
fn enabled(dir: &Path) -> Result<bool> {
    let path = dir.join(ENABLED);
    if !exists(&path)? {
        return Ok(false);
    }
    if fs::read(path).map_err(|e| e.to_string())? != b"1" {
        return Err("身份开关损坏，请回滚".into());
    }
    Ok(true)
}
fn switch(dir: &Path, on: bool) -> Result<()> {
    let flag = dir.join(ENABLED);
    if !on {
        if exists(&flag)? {
            fs::remove_file(flag).map_err(|e| e.to_string())?
        }
    } else if !enabled(dir)? {
        let temp = dir.join(format!("enable-{}.tmp", stamp()?));
        save(&temp, b"1")?;
        fs::rename(temp, flag).map_err(|e| e.to_string())?;
    }
    Ok(())
}
fn stamp() -> Result<u128> {
    Ok(std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|e| e.to_string())?
        .as_nanos())
}

fn validate(db: &Connection) -> Result<()> {
    let app: i64 = db
        .query_row("PRAGMA application_id", [], |r| r.get(0))
        .map_err(sql)?;
    let version: i64 = db
        .query_row("PRAGMA user_version", [], |r| r.get(0))
        .map_err(sql)?;
    if app != 1397770573 || version != 1 {
        return Err("歌曲身份库版本不兼容，已停止写入".into());
    }
    check(db)?;
    db.prepare("SELECT path,song_id,legacy_id FROM identities")
        .map_err(sql)?;
    Ok(())
}
fn create_pair(dir: &Path) -> Result<()> {
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let main = dir.join(PRIMARY);
    let other = dir.join(MIRROR);
    if exists(&main)? || exists(&other)? || enabled(dir)? {
        return Ok(());
    }
    let tmp = dir.join(format!("new-{}.sqlite3", stamp()?));
    let db = Connection::open(&tmp).map_err(sql)?;
    db.execute_batch(SCHEMA).map_err(sql)?;
    validate(&db)?;
    db.backup("main", &other, None).map_err(sql)?;
    drop(db);
    fs::rename(tmp, main).map_err(|e| e.to_string())
}

// SQLite's atomic multi-file commit requires a disk-backed main database and
// rollback journals (not WAL). Both files live on the same local volume.
fn pair(dir: &Path) -> Result<Connection> {
    let main = dir.join(PRIMARY);
    let other = dir.join(MIRROR);
    if !exists(&main)? || !exists(&other)? {
        return Err("身份库或恢复副本缺失，已停止写入".into());
    }
    let db = Connection::open_with_flags(main, OpenFlags::SQLITE_OPEN_READ_WRITE).map_err(sql)?;
    validate(&db)?;
    validate(&readonly(&other)?)?;
    db.execute(
        "ATTACH DATABASE ? AS recovery",
        [other.to_str().ok_or("身份目录路径无效")?],
    )
    .map_err(sql)?;
    db.execute_batch(
        "PRAGMA main.journal_mode=DELETE; PRAGMA recovery.journal_mode=DELETE;
        PRAGMA main.synchronous=FULL; PRAGMA recovery.synchronous=FULL;",
    )
    .map_err(sql)?;
    consistent(&db)?;
    relocation::schema(&db)?;
    Ok(db)
}
fn consistent(db: &Connection) -> Result<()> {
    if db
        .prepare("SELECT * FROM main.identities EXCEPT SELECT * FROM recovery.identities")
        .map_err(sql)?
        .exists([])
        .map_err(sql)?
        || db
            .prepare("SELECT * FROM recovery.identities EXCEPT SELECT * FROM main.identities")
            .map_err(sql)?
            .exists([])
            .map_err(sql)?
    {
        return Err("身份库与恢复副本不一致，已停止写入".into());
    }
    Ok(())
}

fn merge(dir: &Path, rows: Vec<Binding>) -> Result<Vec<Binding>> {
    let mut db = pair(dir)?;
    let tx = db
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(sql)?;
    let mut result = Vec::with_capacity(rows.len());
    {
        let mut primary=tx.prepare("INSERT INTO main.identities(path,song_id,legacy_id)
          VALUES(?1,coalesce(nullif(?2,''),'song-'||lower(hex(randomblob(16)))),?3)
          ON CONFLICT(path) DO UPDATE SET legacy_id=coalesce(identities.legacy_id,excluded.legacy_id)
          RETURNING song_id,legacy_id").map_err(sql)?;
        let mut mirror = tx
            .prepare(
                "INSERT INTO recovery.identities VALUES(?,?,?)
          ON CONFLICT(path) DO UPDATE SET legacy_id=excluded.legacy_id",
            )
            .map_err(sql)?;
        for (path, proposed, legacy) in rows {
            if path.trim().is_empty()
                || path.contains('\0')
                || crate::audio::network::is_stream(&path)
            {
                return Err("不支持的本地曲目路径".into());
            }
            let (id, old): (String, Option<String>) = primary
                .query_row(params![path, proposed, legacy], |r| {
                    Ok((r.get(0)?, r.get(1)?))
                })
                .map_err(sql)?;
            if legacy.is_some() && old != legacy {
                return Err("旧歌曲标识存在冲突，已取消本批次".into());
            }
            mirror.execute(params![path, id, old]).map_err(sql)?;
            result.push((path, id, old));
        }
    }
    consistent(&tx)?;
    tx.commit().map_err(sql)?;
    Ok(result)
}

fn activate(dir: &Path, data: &Path, storage: &Storage, pending: Pending) -> Result<()> {
    if fingerprint(storage)? != pending.storage_hash {
        return Err("备份期间播放记录或设置发生变化，请暂停播放后重试".into());
    }
    for (filename, expected) in &pending.registries {
        if digest(&pending.folder.join(filename))? != *expected {
            return Err(format!("备份中的 {filename} 已变化，未启用"));
        }
    }
    for file in REGISTRIES {
        let path = data.join(file);
        if exists(&path)? != pending.registries.contains_key(file)
            || (pending.registries.contains_key(file) && digest(&path)? != pending.registries[file])
        {
            return Err("媒体库已更改，请重新备份".into());
        }
    }
    create_pair(dir)?;
    merge(dir, pending.rows)?;
    switch(dir, true)
}

fn recover(dir: &Path) -> Result<()> {
    let a = dir.join(PRIMARY);
    let b = dir.join(MIRROR);
    let usable = |file: &Path| -> Result<bool> {
        if !exists(file)? {
            return Ok(false);
        }
        let db = readonly(file)?;
        // A busy database, an I/O error and a future schema must not be
        // mistaken for damage. Only repair confirmed corruption or absence.
        match db.query_row("PRAGMA integrity_check", [], |r| r.get::<_, String>(0)) {
            Ok(result) if result != "ok" => return Ok(false),
            Err(rusqlite::Error::SqliteFailure(e, _))
                if matches!(
                    e.code,
                    rusqlite::ErrorCode::DatabaseCorrupt | rusqlite::ErrorCode::NotADatabase
                ) =>
            {
                return Ok(false)
            }
            Err(error) => return Err(sql(error)),
            _ => {}
        }
        validate(&db)?;
        Ok(true)
    };
    let (from, to) = match (usable(&a)?, usable(&b)?) {
        (true, true) => {
            pair(dir)?;
            return switch(dir, true);
        }
        (true, false) => (a, b),
        (false, true) => (b, a),
        _ => return Err("找不到可用的身份副本，保留原文件".into()),
    };
    if exists(&to)? {
        for suffix in ["-journal", "-wal", "-shm"] {
            if exists(&to.with_file_name(format!(
                "{}{suffix}",
                to.file_name().unwrap().to_string_lossy()
            )))? {
                return Err("身份库存在待恢复事务，请关闭其他实例后重试".into());
            }
        }
    }
    let tmp = dir.join(format!("restore-{}.sqlite3", stamp()?));
    readonly(&from)?.backup("main", &tmp, None).map_err(sql)?;
    validate(&readonly(&tmp)?)?;
    if exists(&to)? {
        fs::rename(&to, dir.join(format!("damaged-{}.sqlite3", stamp()?)))
            .map_err(|e| e.to_string())?;
    }
    fs::rename(tmp, &to).map_err(|e| e.to_string())?;
    pair(dir)?;
    switch(dir, true)
}

fn state(dir: &Path) -> Result<State> {
    if !enabled(dir)? {
        return Ok(State::default());
    }
    let db = pair(dir)?;
    Ok(State {
        enabled: true,
        rows: bindings(&db, "identities")?,
    })
}
fn root(window: &tauri::WebviewWindow) -> Result<PathBuf> {
    if window.label() != "main" {
        return Err("仅主窗口可管理歌曲身份".into());
    }
    Ok(window
        .path()
        .app_local_data_dir()
        .map_err(|e| e.to_string())?
        .join("library"))
}

#[tauri::command]
pub(crate) async fn library_identity_control(
    window: tauri::WebviewWindow,
    paths: tauri::State<'_, AppPaths>,
    action: String,
    storage: Option<Storage>,
    ticket: Option<String>,
) -> Result<State> {
    let dir = root(&window)?;
    let data = paths.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = RUN.try_lock().map_err(|_| "媒体库备份或身份操作进行中")?;
        match action.as_str() {
            "status" => {}
            "activate" => {
                let pending = PENDING
                    .lock()
                    .map_err(|_| "准备状态不可用")?
                    .take()
                    .ok_or("请重新备份")?;
                if ticket.as_ref() != Some(&pending.ticket) {
                    return Err("迁移批次已过期".into());
                }
                activate(&dir, &data, &storage.ok_or("缺少本地快照")?, pending)?;
            }
            "rollback" => {
                if enabled(&dir).unwrap_or(false) && relocation::has_pending(&dir)? {
                    return Err("文件位置变更尚未完成，请先重新扫描".into());
                }
                PENDING.lock().map_err(|_| "准备状态不可用")?.take();
                switch(&dir, false)?;
            }
            "recover" => recover(&dir)?,
            _ => return Err("未知的身份操作".into()),
        }
        state(&dir)
    })
    .await
    .map_err(|_| "身份操作中断，请重新检查状态".to_string())?
}

#[tauri::command]
pub(crate) async fn library_identity_register(
    window: tauri::WebviewWindow,
    tracks: Vec<Track>,
) -> Result<Vec<Binding>> {
    let dir = root(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = RUN.lock().map_err(|_| "身份服务不可用")?;
        if !enabled(&dir)? {
            return Err("歌曲身份已停用".into());
        }
        let rows = tracks
            .into_iter()
            .map(|t| (t.source_path.replace('\\', "/"), String::new(), Some(t.id)))
            .collect();
        merge(&dir, rows)
    })
    .await
    .map_err(|_| "登记歌曲中断".to_string())?
}
