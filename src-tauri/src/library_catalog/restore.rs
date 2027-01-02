use super::*;
use crate::listening_history::History;
use std::path::PathBuf;

static SELECTED: Mutex<Option<(String, PathBuf)>> = Mutex::new(None);

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Outcome {
    ticket: Option<String>,
    storage: Storage,
    registries: usize,
    history: bool,
}

pub(super) fn record(local: &Path, report: &Report) -> Result<()> {
    let receipts = local.join("receipts");
    fs::create_dir_all(&receipts).map_err(|e| e.to_string())?;
    // Pin our original manifest, never a potentially edited copy from the export location.
    let bytes = serde_json::to_vec_pretty(report).map_err(|e| e.to_string())?;
    let hash = blake3::hash(&bytes).to_hex().to_string();
    save(&receipts.join(hash), b"1")
}
fn manifest(local: &Path, dir: &Path) -> Result<Report> {
    let bytes =
        fs::read(dir.join("report.json")).map_err(|_| "请选中包含 report.json 的备份目录")?;
    let hash = blake3::hash(&bytes).to_hex().to_string();
    if fs::read(local.join("receipts").join(hash)).ok().as_deref() != Some(b"1") {
        return Err("此副本未在本机登记，或备份清单已被改动".into());
    }
    let report: Report = serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
    if report.format != 1 {
        return Err("备份版本不兼容".into());
    }
    Ok(report)
}
fn verified(dir: &Path, report: &Report, key: &str) -> Result<Vec<u8>> {
    let bytes = fs::read(dir.join(key)).map_err(|e| format!("{key} 无法读取：{e}"))?;
    if report.files.get(key) != Some(&blake3::hash(&bytes).to_hex().to_string()) {
        return Err(format!("{key} 校验失败"));
    }
    Ok(bytes)
}
struct Temp(PathBuf);
impl Drop for Temp {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

fn restore_files(local: &Path, data: &Path, dir: &Path) -> Result<(Outcome, Option<Temp>)> {
    let report = manifest(local, dir)?;
    let nonce = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|e| e.to_string())?
        .as_nanos();
    let storage: Storage = serde_json::from_slice(&verified(dir, &report, "storage.json")?)
        .map_err(|e| e.to_string())?;
    if storage.len() != KEYS.len()
        || KEYS
            .iter()
            .any(|k| !storage.contains_key(&format!("spmusic.{k}.v1")))
    {
        return Err("本地记录清单不完整".into());
    }
    let mut registries = Vec::new();
    for name in REGISTRIES {
        if report.files.contains_key(name) {
            registries.push((name, verified(dir, &report, name)?))
        }
    }
    let history = if let Some(expected) = report.files.get("history.sqlite3") {
        // Never attach an external database or its unverified WAL.
        let file = local.join(format!("restore-{nonce}.sqlite3"));
        let mut dest = fs::File::create_new(&file).map_err(|e| e.to_string())?;
        let temp = Temp(file);
        let mut src = fs::File::open(dir.join("history.sqlite3")).map_err(|e| e.to_string())?;
        std::io::copy(&mut src, &mut dest)
            .and_then(|_| dest.sync_all())
            .map_err(|e| e.to_string())?;
        drop(dest);
        if digest(&temp.0)? != *expected {
            return Err("历史备份已更改".into());
        }
        let db = readonly(&temp.0)?;
        check(&db)?;
        if history_totals(&db)? != (report.history_rounds, report.history_ms) {
            return Err("历史数据对账失败".into());
        }
        Some(temp)
    } else {
        None
    };
    let mut result = Outcome {
        storage,
        ..Default::default()
    };
    for (name, bytes) in registries {
        let target = data.join(name);
        if target.try_exists().map_err(|e| e.to_string())? {
            continue;
        }
        let tmp = data.join(format!(".{nonce}-{name}.tmp"));
        save(&tmp, &bytes)?;
        let guard = Temp(tmp);
        // Hard-link publishes a complete file without replacing a racing writer.
        match fs::hard_link(&guard.0, target) {
            Ok(()) => result.registries += 1,
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(e) => return Err(format!("无法恢复 {name}：{e}")),
        }
    }
    Ok((result, history))
}

fn restore_history(db: &mut Connection, source: &Path) -> Result<bool> {
    db.execute(
        "ATTACH DATABASE ? AS saved",
        [source.to_str().ok_or("历史目录编码无效")?],
    )
    .map_err(sql)?;
    let outcome = (|| -> Result<bool> {
        let tx = db
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(sql)?;
        let has_imports = |schema: &str| -> Result<bool> {
            let version: i64 = tx
                .query_row(&format!("PRAGMA {schema}.user_version"), [], |r| r.get(0))
                .map_err(sql)?;
            if version < 3 {
                return Ok(false);
            }
            tx.query_row(
                &format!("SELECT EXISTS(SELECT 1 FROM {schema}.lb_events)"),
                [],
                |r| r.get(0),
            )
            .map_err(sql)
        };
        let restore_imports = has_imports("saved")?;
        let skip: bool = tx
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM main.tracks)
          OR EXISTS(SELECT 1 FROM main.rounds) OR (NOT ? AND NOT EXISTS(SELECT 1 FROM saved.rounds))",
                [restore_imports],
                |r| r.get(0),
            )
            .map_err(sql)?;
        if skip || has_imports("main")? {
            return Ok(false);
        }
        tx.execute_batch(
            "INSERT INTO main.tracks SELECT * FROM saved.tracks;
            INSERT INTO main.tags SELECT * FROM saved.tags;
            INSERT INTO main.rounds SELECT * FROM saved.rounds;
            INSERT INTO main.parts SELECT * FROM saved.parts;
            UPDATE main.meta SET epoch=epoch+1 WHERE id=1;
            UPDATE main.recap_versions SET revision=revision+1;",
        )
        .map_err(sql)?;
        if restore_imports {
            tx.execute_batch(
                "INSERT INTO main.lb_songs SELECT * FROM saved.lb_songs;
                INSERT INTO main.lb_events SELECT * FROM saved.lb_events;
                INSERT INTO main.lb_batches SELECT * FROM saved.lb_batches;
                INSERT INTO main.lb_members SELECT * FROM saved.lb_members;",
            )
            .map_err(sql)?;
        }
        tx.commit().map_err(sql)?;
        Ok(true)
    })();
    db.execute("DETACH DATABASE saved", []).map_err(sql)?;
    outcome
}

#[tauri::command]
pub(crate) async fn library_identity_restore(
    window: tauri::WebviewWindow,
    paths: tauri::State<'_, AppPaths>,
    history: tauri::State<'_, History>,
    ticket: Option<String>,
) -> Result<Option<Outcome>> {
    if window.label() != "main" {
        return Err("仅主窗口可恢复媒体库".into());
    }
    let local = window
        .path()
        .app_local_data_dir()
        .map_err(|e| e.to_string())?
        .join("library");
    let data = paths.data_dir.clone();
    let Some(ticket) = ticket else {
        let Some(folder) = rfd::AsyncFileDialog::new()
            .set_title("选择本机导出的 SpMusic 备份目录")
            .pick_folder()
            .await
        else {
            return Ok(None);
        };
        let dir = folder.path().to_owned();
        let report = manifest(&local, &dir)?;
        let code = report.folder;
        *SELECTED.lock().map_err(|_| "恢复状态不可用")? = Some((code.clone(), dir));
        return Ok(Some(Outcome {
            ticket: Some(code),
            ..Default::default()
        }));
    };
    let (selected, dir) = SELECTED
        .lock()
        .map_err(|_| "恢复状态不可用")?
        .take()
        .ok_or("恢复请求已过期，请重新选择")?;
    if ticket != selected || manifest(&local, &dir)?.folder != selected {
        return Err("备份选择已更改".into());
    }
    let (mut result, source) = tauri::async_runtime::spawn_blocking(move || {
        let _guard = RUN.try_lock().map_err(|_| "备份任务尚未结束")?;
        restore_files(&local, &data, &dir)
    })
    .await
    .map_err(|_| "恢复任务中断".to_string())??;
    if let Some(source) = source {
        result.history = history
            .write(move |db| restore_history(db, &source.0))
            .await?;
    }
    Ok(Some(result))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn recovery_is_missing_only_verified_and_repeatable() {
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("spmusic-restore-{stamp}"));
        let data = dir.join("data");
        fs::create_dir_all(&data).unwrap();
        let mut storage: Storage = KEYS
            .iter()
            .map(|key| (format!("spmusic.{key}.v1"), None))
            .collect();
        storage.insert("spmusic.custom-playlists.v1".into(),Some(r#"{"version":1,"playlists":[{"tracks":[{"sourcePath":"D:/a.wav"},{"sourcePath":"D:/a.wav"}]}]}"#.into()));
        storage.insert(
            "spmusic.library-added-times.v1".into(),
            Some(r#"[["D:/a.wav",1000]]"#.into()),
        );
        storage.insert(
            "spmusic.playlist.aliases.v1".into(),
            Some(r#"{"list":"mine"}"#.into()),
        );
        save(&dir.join(REGISTRIES[0]), br#"{"version":1,"folders":[]}"#).unwrap();
        let report = export(&dir, &dir.join("absent"), &dir, &storage).unwrap();
        let backup = dir.join(&report.folder);
        assert!(manifest(&dir, &backup).is_err());
        record(&dir, &report).unwrap();
        let (first, _) = restore_files(&dir, &data, &backup).unwrap();
        assert_eq!(first.storage, storage);
        assert_eq!(first.registries, 1);
        fs::write(data.join(REGISTRIES[0]), b"current").unwrap();
        assert_eq!(restore_files(&dir, &data, &backup).unwrap().0.registries, 0);
        assert_eq!(fs::read(data.join(REGISTRIES[0])).unwrap(), b"current");
        fs::write(backup.join("storage.json"), b"{}").unwrap();
        assert!(restore_files(&dir, &data, &backup).is_err());
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn restore_external_only_into_empty_history() {
        let path =
            std::env::temp_dir().join(format!("spmusic-lb-restore-{}.db", std::process::id()));
        let tmp = Temp(path);
        let source = Connection::open(&tmp.0).unwrap();
        let mut db = Connection::open_in_memory().unwrap();
        for connection in [&source, &db] {
            connection
                .execute_batch(include_str!("../listening_history.sql"))
                .unwrap();
            connection
                .execute_batch(
                    "CREATE TABLE recap_versions(year INTEGER PRIMARY KEY,revision INTEGER);",
                )
                .unwrap();
            connection
                .execute_batch(include_str!("../listening_history/listenbrainz.sql"))
                .unwrap();
        }
        source
            .execute_batch(
                "INSERT INTO lb_songs VALUES(1,'id','T','A','',NULL);
            INSERT INTO lb_batches VALUES(1,'fixture');
            INSERT INTO lb_events VALUES(1,1,1,1,'2024-01-01');
            INSERT INTO lb_members VALUES(1,1);",
            )
            .unwrap();
        drop(source);
        assert!(restore_history(&mut db, &tmp.0).unwrap());
        assert!(!restore_history(&mut db, &tmp.0).unwrap());
        assert_eq!(
            db.query_row("SELECT count(*) FROM lb_members", [], |r| r
                .get::<_, i64>(0))
                .unwrap(),
            1
        );
    }
    #[test]
    fn history_restore_skips_populated_db_and_preserves_epoch() {
        let path =
            std::env::temp_dir().join(format!("spmusic-history-restore-{}.db", std::process::id()));
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch(include_str!("../listening_history.sql"))
            .unwrap();
        db.execute_batch(
            "CREATE TABLE recap_versions(year INTEGER PRIMARY KEY,revision INTEGER);
             UPDATE meta SET epoch=9,enabled=0;",
        )
        .unwrap();
        save(&path, &[]).unwrap();
        let tmp = Temp(path);
        let source = Connection::open(&tmp.0).unwrap();
        source
            .execute_batch(include_str!("../listening_history.sql"))
            .unwrap();
        source
            .execute_batch(
                "INSERT INTO tracks VALUES(1,'x');
            INSERT INTO tags VALUES(1,1,'a','b','c','d');
            INSERT INTO rounds VALUES(1,'token',1,1,1,50,10,'2027-01-01');
            INSERT INTO parts VALUES(1,0,'2027-01-01',0,0,0,5000,5000);",
            )
            .unwrap();
        drop(source);
        assert!(restore_history(&mut db, &tmp.0).unwrap());
        assert!(!restore_history(&mut db, &tmp.0).unwrap());
        assert_eq!(history_totals(&db).unwrap(), (1, 5000));
        assert_eq!(
            db.query_row("SELECT enabled,epoch FROM meta", [], |r| Ok((
                r.get::<_, bool>(0)?,
                r.get::<_, i64>(1)?
            )))
            .unwrap(),
            (false, 10)
        );
    }
}
