//! Per-play local history. Nothing here runs on the audio runtime thread.
use rusqlite::{params, Connection, OpenFlags, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::{
    path::{Path, PathBuf},
    sync::mpsc,
    time::Duration,
};
use tauri::{State, WebviewWindow};

type Result<T> = std::result::Result<T, String>;
type Work = Box<dyn FnOnce(&mut Connection) + Send>;
pub mod listenbrainz;
pub mod recap;

pub struct History {
    reports: std::sync::Mutex<std::sync::Arc<recap::Reports>>,
    file: PathBuf,
    writer: mpsc::SyncSender<Work>,
}

fn failure(error: rusqlite::Error) -> String {
    tracing::warn!(operation="history.database", code=?error.sqlite_error_code(), "history operation failed");
    format!("播放历史数据库操作失败（{:?}）", error.sqlite_error_code())
}

fn open(file: &Path) -> Result<Connection> {
    std::fs::create_dir_all(file.parent().ok_or("历史目录不可用")?)
        .map_err(|_| "无法创建历史目录")?;
    let db = Connection::open(file).map_err(failure)?;
    db.busy_timeout(Duration::from_millis(750))
        .map_err(failure)?;
    let version: i64 = db
        .pragma_query_value(None, "user_version", |r| r.get(0))
        .map_err(failure)?;
    if version > 4 {
        return Err("历史库版本过高，已停止写入".into());
    }
    db.execute_batch("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON;")
        .map_err(failure)?;
    if version == 0 {
        db.execute_batch(include_str!("listening_history.sql"))
            .map_err(failure)?;
    }
    if version < 2 {
        db.execute_batch(
            "BEGIN IMMEDIATE;
            CREATE TABLE recap_versions(year INTEGER PRIMARY KEY, revision INTEGER NOT NULL);
            DROP INDEX parts_day;
            CREATE INDEX parts_day ON parts(day,hour,ms);
            DROP INDEX rounds_day;
            CREATE INDEX rounds_day ON rounds(qualified_day,track,tag);
            PRAGMA user_version=2;
            COMMIT;",
        )
        .map_err(failure)?;
    }
    if version < 3 {
        db.execute_batch(include_str!("listening_history/listenbrainz.sql"))
            .map_err(failure)?;
    }
    if version < 4 {
        db.execute_batch(include_str!("listening_history/listenbrainz/sync.sql"))
            .map_err(failure)?;
    }
    // Explicit enable/disable and clear operations always advance the epoch.
    db.execute(
        "UPDATE meta SET enabled=1 WHERE id=1 AND enabled=0 AND epoch=0",
        [],
    )
    .map_err(failure)?;
    Ok(db)
}

impl History {
    pub fn start(file: PathBuf) -> Self {
        let (writer, rx) = mpsc::sync_channel::<Work>(16);
        let path = file.clone();
        let spawn = std::thread::Builder::new()
            .name("history-write".into())
            .spawn(move || {
                let mut connection = None;
                for job in rx {
                    let db = connection.get_or_insert_with(|| open(&path));
                    match db {
                        Ok(db) => job(db),
                        Err(_) => {
                            connection = None;
                        }
                    }
                }
            });
        if let Err(e) = spawn {
            tracing::warn!("history worker unavailable: {e}");
        }
        Self {
            file,
            writer,
            reports: Default::default(),
        }
    }
    pub(crate) async fn write<T: Send + 'static>(
        &self,
        op: impl FnOnce(&mut Connection) -> Result<T> + Send + 'static,
    ) -> Result<T> {
        let (tx, rx) = tokio::sync::oneshot::channel();
        self.writer
            .try_send(Box::new(move |db| {
                let _ = tx.send(op(db));
            }))
            .map_err(|_| "历史写入队列不可用，请重试")?;
        rx.await
            .map_err(|_| "播放历史数据库无法打开，请检查存储或应用版本")?
    }
}

#[derive(Serialize, Debug)]
pub struct Status {
    enabled: bool,
    epoch: i64,
}
fn status(db: &Connection) -> Result<Status> {
    db.query_row("SELECT enabled,epoch FROM meta WHERE id=1", [], |r| {
        Ok(Status {
            enabled: r.get(0)?,
            epoch: r.get(1)?,
        })
    })
    .map_err(failure)
}
fn check(db: &Connection, epoch: i64) -> Result<Status> {
    let current = status(db)?;
    if current.epoch != epoch {
        return Err("播放历史已变更，请刷新后重试".into());
    }
    Ok(current)
}
fn enable(db: &mut Connection, epoch: i64, enabled: bool) -> Result<Status> {
    let tx = db.transaction().map_err(failure)?;
    check(&tx, epoch)?;
    tx.execute(
        "UPDATE meta SET enabled=?,epoch=epoch+1 WHERE id=1",
        [enabled],
    )
    .map_err(failure)?;
    tx.commit().map_err(failure)?;
    status(db)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Part {
    day: String,
    hour: u8,
    offset: i32,
    start: i64,
    end: i64,
    ms: i64,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    key: String,
    revision: i64,
    path: String,
    title: String,
    artist: String,
    album: String,
    genre: String,
    threshold: i32,
    qualified_at: Option<i64>,
    qualified_day: Option<String>,
    parts: Vec<Part>,
}

fn day(value: &str) -> Result<()> {
    if value.len() != 10
        || chrono::NaiveDate::parse_from_str(value, "%Y-%m-%d")
            .map(|d| d.to_string())
            .as_deref()
            != Ok(value)
    {
        return Err("无效的历史日期".into());
    }
    Ok(())
}

fn commit(db: &mut Connection, epoch: i64, items: Vec<Snapshot>) -> Result<()> {
    if items.is_empty() || items.len() > 32 {
        return Err("历史批次大小无效".into());
    }
    let tx = db.transaction().map_err(failure)?;
    if !check(&tx, epoch)?.enabled {
        return Err("播放历史已停用".into());
    }
    let mut years = std::collections::BTreeSet::new();
    for s in items {
        if s.key.is_empty()
            || s.key.len() > 128
            || s.revision < 1
            || s.path.is_empty()
            || s.path.contains("://")
            || s.path.len() > 32768
            || [&s.title, &s.artist, &s.album, &s.genre]
                .iter()
                .any(|v| v.len() > 8192)
            || !(0..=100).contains(&s.threshold)
            || s.parts.is_empty()
            || s.parts.len() > 1024
            || s.qualified_at.is_some() != s.qualified_day.is_some()
        {
            return Err("历史记录格式无效".into());
        }
        if let Some(d) = &s.qualified_day {
            day(d)?;
        }
        let prior = tx.query_row(
            "SELECT r.revision,t.path,r.qualified_day FROM rounds r JOIN tracks t ON t.id=r.track WHERE r.token=?",
            [&s.key], |r| Ok((r.get::<_,i64>(0)?, r.get::<_,String>(1)?, r.get::<_,Option<String>>(2)?))
        ).optional().map_err(failure)?;
        if let Some((rev, path, old_day)) = prior {
            if path != s.path {
                return Err("播放轮次与曲目不符".into());
            }
            if rev >= s.revision {
                continue;
            }
            if let Some(d) = old_day {
                years.insert(d[..4].to_owned());
            }
        }
        if let Some(d) = &s.qualified_day {
            years.insert(d[..4].to_owned());
        }
        tx.execute("INSERT OR IGNORE INTO tracks(path) VALUES(?)", [&s.path])
            .map_err(failure)?;
        let track: i64 = tx
            .query_row("SELECT id FROM tracks WHERE path=?", [&s.path], |r| {
                r.get(0)
            })
            .map_err(failure)?;
        let tags = params![track, s.title, s.artist, s.album, s.genre];
        tx.execute(
            "INSERT OR IGNORE INTO tags(track,title,artist,album,genre) VALUES(?,?,?,?,?)",
            tags,
        )
        .map_err(failure)?;
        let tag:i64=tx.query_row("SELECT id FROM tags WHERE track=? AND title=? AND artist=? AND album=? AND genre=?",tags,|r|r.get(0)).map_err(failure)?;
        let id:i64=tx.query_row("INSERT INTO rounds(token,revision,track,tag,threshold,qualified_at,qualified_day)
            VALUES(?,?,?,?,?,?,?) ON CONFLICT(token) DO UPDATE SET revision=excluded.revision,tag=excluded.tag,
            threshold=excluded.threshold,qualified_at=excluded.qualified_at,qualified_day=excluded.qualified_day RETURNING id",
            params![s.key,s.revision,track,tag,s.threshold,s.qualified_at,s.qualified_day],|r|r.get(0)).map_err(failure)?;
        for (idx, p) in s.parts.iter().enumerate() {
            day(&p.day)?;
            years.insert(p.day[..4].to_owned());
            if p.hour > 23
                || !(-840..=840).contains(&p.offset)
                || !(1..=3600000).contains(&p.ms)
                || p.start < 1
                || p.end < p.start
                || p.end > 8640000000000000
            {
                return Err("实听分段无效".into());
            }
            tx.execute("INSERT INTO parts(round_id,seq,day,hour,offset,start,end,ms) VALUES(?,?,?,?,?,?,?,?)
                ON CONFLICT(round_id,seq) DO UPDATE SET end=excluded.end,ms=excluded.ms",
                params![id,idx,p.day,p.hour,p.offset,p.start,p.end,p.ms]).map_err(failure)?;
        }
    }
    for year in years {
        tx.execute(
            "INSERT INTO recap_versions VALUES (?,1)
            ON CONFLICT(year) DO UPDATE SET revision=revision+1",
            [year],
        )
        .map_err(failure)?;
    }
    tx.commit().map_err(failure)
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Scope {
    Listenbrainz { enabled: bool },
    UndoImport { batch: i64 },
    All,
    Track { path: String },
    Range { from: String, to: String },
}
fn clear(db: &mut Connection, epoch: i64, scope: Scope) -> Result<Status> {
    let tx = db.transaction().map_err(failure)?;
    check(&tx, epoch)?;
    if matches!(
        scope,
        Scope::All | Scope::Range { .. } | Scope::UndoImport { .. }
    ) {
        tx.execute("UPDATE lb_sync SET paused=1, revision=revision+1, notice='清理后已暂停，恢复同步可能重新导入已删除的记录'",[]).map_err(failure)?;
    }
    match scope {
        Scope::Listenbrainz { enabled } => {
            tx.execute("UPDATE lb_settings SET enabled=?", [enabled])
                .map_err(failure)?;
            tx.execute("UPDATE meta SET epoch=epoch+1 WHERE id=1", [])
                .map_err(failure)?;
            tx.commit().map_err(failure)?;
            return status(db);
        }
        Scope::UndoImport { batch } => {
            tx.execute("DELETE FROM lb_batches WHERE id=?", [batch])
                .map_err(failure)?;
        }
        Scope::All => {
            tx.execute("DELETE FROM lb_batches", []).map_err(failure)?;
            tx.execute("DELETE FROM rounds", []).map_err(failure)?;
        }
        Scope::Track { path } => {
            tx.execute(
                "DELETE FROM rounds WHERE track=(SELECT id FROM tracks WHERE path=?)",
                [path],
            )
            .map_err(failure)?;
        }
        Scope::Range { from, to } => {
            day(&from)?;
            day(&to)?;
            if from > to {
                return Err("起止日期倒置".into());
            }
            tx.execute("DELETE FROM parts WHERE day BETWEEN ? AND ?", [&from, &to])
                .map_err(failure)?;
            tx.execute(
                "DELETE FROM lb_events WHERE day BETWEEN ? AND ?",
                [&from, &to],
            )
            .map_err(failure)?;
            tx.execute("UPDATE rounds SET qualified_at=NULL,qualified_day=NULL WHERE qualified_day BETWEEN ? AND ?",[&from,&to]).map_err(failure)?;
            tx.execute(
                "DELETE FROM rounds WHERE NOT EXISTS(SELECT 1 FROM parts WHERE round_id=rounds.id)",
                [],
            )
            .map_err(failure)?;
        }
    }
    tx.execute_batch(
        "DELETE FROM lb_events WHERE NOT EXISTS(SELECT 1 FROM lb_members WHERE event=lb_events.id);
        DELETE FROM lb_batches WHERE NOT EXISTS(SELECT 1 FROM lb_members WHERE batch=lb_batches.id);
        DELETE FROM lb_songs WHERE NOT EXISTS(SELECT 1 FROM lb_events WHERE song=lb_songs.id);
        DELETE FROM tags WHERE NOT EXISTS(SELECT 1 FROM rounds WHERE tag=tags.id);
        DELETE FROM tracks WHERE NOT EXISTS(SELECT 1 FROM rounds WHERE track=tracks.id);
        UPDATE meta SET epoch=epoch+1 WHERE id=1;",
    )
    .map_err(failure)?;
    tx.commit().map_err(failure)?;
    status(db)
}

#[derive(Deserialize)]
pub struct Filter {
    from: Option<String>,
    to: Option<String>,
    path: Option<String>,
    before: Option<i64>,
}
#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    id: i64,
    path: String,
    title: String,
    artist: String,
    album: String,
    genre: String,
    start: i64,
    ms: i64,
    qualified: bool,
    threshold: i32,
    offset: i32,
}
#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Page {
    epoch: i64,
    ms: i64,
    qualified: i64,
    entries: Vec<Entry>,
    next: Option<i64>,
}

fn query(db: &mut Connection, filter: Filter) -> Result<Page> {
    let from = filter.from.as_deref().unwrap_or("0001-01-01");
    let to = filter.to.as_deref().unwrap_or("9999-12-31");
    day(from)?;
    day(to)?;
    if from > to {
        return Err("起止日期倒置".into());
    }
    let tx = db.transaction().map_err(failure)?;
    let epoch = status(&tx)?.epoch;
    let track = match filter.path {
        None => None,
        Some(path) => Some(
            tx.query_row("SELECT id FROM tracks WHERE path=?", [path], |r| {
                r.get::<_, i64>(0)
            })
            .optional()
            .map_err(failure)?
            .unwrap_or(-1),
        ),
    };
    let args = params![from, to, track];
    let ms = tx
        .query_row(
            "SELECT coalesce(sum(p.ms),0) FROM parts p JOIN rounds r ON r.id=p.round_id
        WHERE p.day BETWEEN ?1 AND ?2 AND (?3 IS NULL OR r.track=?3)",
            args,
            |r| r.get(0),
        )
        .map_err(failure)?;
    // Count qualified rounds separately: a round may span many hours or qualify exactly at midnight.
    let qualified=tx.query_row("SELECT count(*) FROM rounds WHERE qualified_day BETWEEN ?1 AND ?2 AND (?3 IS NULL OR track=?3)",args,|r|r.get(0)).map_err(failure)?;
    let mut stmt=tx.prepare("WITH selected AS (
        SELECT id FROM rounds WHERE id < ?4 AND (?3 IS NULL OR track=?3)
        AND (qualified_day BETWEEN ?1 AND ?2 OR EXISTS(SELECT 1 FROM parts WHERE round_id=rounds.id AND day BETWEEN ?1 AND ?2))
        ORDER BY id DESC LIMIT 51)
        SELECT r.id,t.path,g.title,g.artist,g.album,g.genre,coalesce(min(p.start),r.qualified_at),
            coalesce(sum(p.ms),0),coalesce(r.qualified_day BETWEEN ?1 AND ?2,0),r.threshold,coalesce(p.offset,0)
        FROM selected s JOIN rounds r ON r.id=s.id JOIN tracks t ON t.id=r.track JOIN tags g ON g.id=r.tag
        LEFT JOIN parts p ON p.round_id=s.id AND p.day BETWEEN ?1 AND ?2 GROUP BY r.id ORDER BY r.id DESC").map_err(failure)?;
    let mut entries = stmt
        .query_map(
            params![from, to, track, filter.before.unwrap_or(i64::MAX)],
            |r| {
                Ok(Entry {
                    id: r.get(0)?,
                    path: r.get(1)?,
                    title: r.get(2)?,
                    artist: r.get(3)?,
                    album: r.get(4)?,
                    genre: r.get(5)?,
                    start: r.get(6)?,
                    ms: r.get(7)?,
                    qualified: r.get(8)?,
                    threshold: r.get(9)?,
                    offset: r.get(10)?,
                })
            },
        )
        .map_err(failure)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(failure)?;
    let next = if entries.len() > 50 {
        entries.pop();
        entries.last().map(|e| e.id)
    } else {
        None
    };
    Ok(Page {
        epoch,
        ms,
        qualified,
        entries,
        next,
    })
}

fn main_only(window: &WebviewWindow) -> Result<()> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err("仅主窗口可访问播放历史".into())
    }
}
#[tauri::command]
pub async fn listening_history_status(
    window: WebviewWindow,
    history: State<'_, History>,
) -> Result<Status> {
    main_only(&window)?;
    history.write(|db| status(db)).await
}
#[tauri::command]
pub async fn listening_history_set_enabled(
    window: WebviewWindow,
    history: State<'_, History>,
    epoch: i64,
    enabled: bool,
) -> Result<Status> {
    main_only(&window)?;
    history.write(move |db| enable(db, epoch, enabled)).await
}
#[tauri::command]
pub async fn listening_history_commit(
    window: WebviewWindow,
    history: State<'_, History>,
    epoch: i64,
    items: Vec<Snapshot>,
) -> Result<()> {
    main_only(&window)?;
    history.write(move |db| commit(db, epoch, items)).await
}
#[tauri::command]
pub async fn listening_history_clear(
    window: WebviewWindow,
    history: State<'_, History>,
    epoch: i64,
    scope: Scope,
) -> Result<Status> {
    main_only(&window)?;
    history.release_reports();
    let result = history.write(move |db| clear(db, epoch, scope)).await;
    history.release_reports();
    result
}
#[tauri::command]
pub async fn listening_history_query(
    window: WebviewWindow,
    history: State<'_, History>,
    filter: Filter,
) -> Result<Page> {
    main_only(&window)?;
    let file = history.file.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut db =
            Connection::open_with_flags(file, OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(failure)?;
        db.busy_timeout(Duration::from_millis(750))
            .map_err(failure)?;
        query(&mut db, filter)
    })
    .await
    .map_err(|_| "播放历史查询任务失败".to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    fn sample(key: &str, path: &str) -> Snapshot {
        Snapshot {
            key: key.into(),
            revision: 1,
            path: path.into(),
            title: "歌曲".into(),
            artist: "甲".into(),
            album: "专辑".into(),
            genre: "流派".into(),
            threshold: 50,
            qualified_at: Some(1798761601000),
            qualified_day: Some("2027-01-01".into()),
            parts: vec![
                Part {
                    day: "2026-12-31".into(),
                    hour: 23,
                    offset: 480,
                    start: 1798761599000,
                    end: 1798761600000,
                    ms: 1000,
                },
                Part {
                    day: "2027-01-01".into(),
                    hour: 0,
                    offset: 480,
                    start: 1798761600000,
                    end: 1798761601000,
                    ms: 1000,
                },
            ],
        }
    }
    fn filter() -> Filter {
        Filter {
            from: None,
            to: None,
            path: None,
            before: None,
        }
    }
    fn test_file(name: &str) -> PathBuf {
        std::env::temp_dir().join(format!(
            "spmusic-{}-{}-{}.sqlite3",
            name,
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ))
    }
    #[test]
    fn restart_revision_delete_and_disabled() {
        let file = test_file("history");
        let db = open(&file).unwrap();
        assert!(status(&db).unwrap().enabled);
        db.execute("UPDATE meta SET enabled=0", []).unwrap();
        drop(db);
        let mut db = open(&file).unwrap();
        assert!(status(&db).unwrap().enabled);
        commit(&mut db, 0, vec![sample("a", "a")]).unwrap();
        enable(&mut db, 0, true).unwrap();
        let write = |db: &mut Connection| commit(db, 1, vec![sample("a", "a")]);
        write(&mut db).unwrap();
        write(&mut db).unwrap();
        let mut newer = sample("a", "a");
        newer.revision = 2;
        newer.parts[1].ms = 1500;
        newer.parts[1].end += 500;
        commit(&mut db, 1, vec![newer]).unwrap();
        write(&mut db).unwrap();
        drop(db);
        let mut db = open(&file).unwrap();
        let page = query(&mut db, filter()).unwrap();
        assert_eq!((page.ms, page.qualified, page.entries.len()), (2500, 1, 1));
        let d = "2027-01-01".to_string();
        let page = query(
            &mut db,
            Filter {
                from: Some(d.clone()),
                ..filter()
            },
        )
        .unwrap();
        assert_eq!((page.ms, page.qualified), (1500, 1));
        clear(
            &mut db,
            1,
            Scope::Range {
                from: d.clone(),
                to: d,
            },
        )
        .unwrap();
        assert!(write(&mut db).is_err());
        let page = query(&mut db, filter()).unwrap();
        assert_eq!((page.ms, page.qualified), (1000, 0));
        enable(&mut db, 2, false).unwrap();
        drop(db);
        let mut db = open(&file).unwrap();
        assert!(!status(&db).unwrap().enabled);
        assert!(commit(&mut db, 3, vec![sample("late", "a")]).is_err());
        clear(&mut db, 3, Scope::All).unwrap();
        assert_eq!(query(&mut db, filter()).unwrap().ms, 0);
        drop(db);
        std::fs::remove_file(file).unwrap();
    }
    #[test]
    fn atomic_batch_filter_pagination_and_track_clear() {
        let file = test_file("pages");
        let mut db = open(&file).unwrap();
        enable(&mut db, 0, true).unwrap();
        let mut invalid = sample("b", "b");
        invalid.parts[0].day = "2026-02-30".into();
        assert!(commit(&mut db, 1, vec![sample("a", "a"), invalid]).is_err());
        assert_eq!(query(&mut db, filter()).unwrap().ms, 0);
        for i in 0..52 {
            commit(
                &mut db,
                1,
                vec![sample(&i.to_string(), if i == 0 { "a" } else { "b" })],
            )
            .unwrap();
        }
        let first = query(&mut db, filter()).unwrap();
        let second = query(
            &mut db,
            Filter {
                before: first.next,
                ..filter()
            },
        )
        .unwrap();
        assert_eq!(
            (first.entries.len(), second.entries.len(), second.next),
            (50, 2, None)
        );
        assert_eq!(
            query(
                &mut db,
                Filter {
                    path: Some("a".into()),
                    ..filter()
                }
            )
            .unwrap()
            .ms,
            2000
        );
        clear(&mut db, 1, Scope::Track { path: "b".into() }).unwrap();
        assert_eq!(query(&mut db, filter()).unwrap().entries.len(), 1);
        drop(db);
        std::fs::remove_file(file).unwrap();
    }
}
