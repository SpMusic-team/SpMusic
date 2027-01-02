//! Shared offline and online ListenBrainz importer. No archive paths cross IPC.
use super::*;
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    sync::{
        atomic::{AtomicU64, Ordering},
        Mutex,
    },
};
mod archive;
pub mod sync;
#[cfg(test)]
mod tests;

type Key = (i64, String);
struct Song {
    day: String,
    title: String,
    artist: String,
    album: String,
    local_track: Option<i64>,
}
#[derive(Default)]
struct Import {
    account: i64,
    epoch: i64,
    qualified: i64,
    range: (i64, i64),
    events: BTreeMap<Key, Song>,
    preview: Preview,
}
#[derive(Default, Serialize, Clone)]
pub struct Preview {
    id: u64,
    username: String,
    first: String,
    last: String,
    added: usize,
    existing: usize,
    local: usize,
    invalid: usize,
    collisions: usize,
}
#[derive(Default)]
pub struct Pending {
    generation: AtomicU64,
    data: Mutex<Option<Import>>,
}
#[derive(Serialize)]
pub struct PluginStatus {
    enabled: bool,
    batches: Vec<Batch>,
}
#[derive(Serialize)]
struct Batch {
    id: i64,
    username: String,
    first: String,
    last: String,
    count: i64,
}

fn identity(artist: &str, title: &str) -> String {
    let normalize = |s: &str| {
        s.split_whitespace()
            .collect::<Vec<_>>()
            .join(" ")
            .to_lowercase()
    };
    format!("{}\0{}", normalize(artist), normalize(title))
}

fn enabled(db: &Connection) -> Result<bool> {
    db.query_row("SELECT enabled FROM lb_settings", [], |r| r.get(0))
        .map_err(failure)
}

fn ensure_enabled(db: &Connection, epoch: i64) -> Result<()> {
    if !check(db, epoch)?.enabled {
        return Err("播放历史已停用".into());
    }
    if !enabled(db)? {
        return Err("请先启用 ListenBrainz 插件".into());
    }
    Ok(())
}

fn plugin_status(db: &Connection) -> Result<PluginStatus> {
    let mut stmt = db
        .prepare(
            "SELECT b.id,b.username,min(e.day),max(e.day),count(*)
        FROM lb_batches b JOIN lb_members m ON m.batch=b.id JOIN lb_events e ON e.id=m.event
        GROUP BY b.id ORDER BY b.id DESC",
        )
        .map_err(failure)?;
    let batches = stmt
        .query_map([], |r| {
            Ok(Batch {
                id: r.get(0)?,
                username: r.get(1)?,
                first: r.get(2)?,
                last: r.get(3)?,
                count: r.get(4)?,
            })
        })
        .map_err(failure)?
        .collect::<rusqlite::Result<_>>()
        .map_err(failure)?;
    Ok(PluginStatus {
        enabled: enabled(db)?,
        batches,
    })
}

fn prepare(db: &Connection, mut data: Import, epoch: i64, id: u64) -> Result<Import> {
    ensure_enabled(db, epoch)?;
    data.epoch = epoch;
    let p = &mut data.preview;
    p.id = id;
    p.first = data.events.first_key_value().unwrap().1.day.clone();
    p.last = data.events.last_key_value().unwrap().1.day.clone();
    let mut existing = HashSet::new();
    let mut stmt=db.prepare("SELECT e.stamp,s.identity FROM lb_events e JOIN lb_songs s ON s.id=e.song WHERE e.account=? AND e.stamp BETWEEN ? AND ?").map_err(failure)?;
    let (&(start, _), _) = data.events.first_key_value().unwrap();
    let (&(end, _), _) = data.events.last_key_value().unwrap();
    data.range = (start - 5000, end + 5000);
    let mut rows = stmt
        .query(params![data.account, start, end])
        .map_err(failure)?;
    while let Some(r) = rows.next().map_err(failure)? {
        existing.insert((
            r.get::<_, i64>(0).map_err(failure)?,
            r.get::<_, String>(1).map_err(failure)?,
        ));
    }
    // Qualified time is later than the start timestamp used by scrobblers.
    let mut tracks: HashMap<String, Option<i64>> = HashMap::new();
    let mut matches = HashMap::<Key, Vec<i64>>::new();
    let mut uses = HashMap::<i64, usize>::new();
    let mut local = db
        .prepare(
            "SELECT r.id,r.track,g.artist,g.title,p.start FROM rounds r
        JOIN tags g ON g.id=r.tag JOIN parts p ON p.round_id=r.id AND p.seq=0
        WHERE r.qualified_day IS NOT NULL",
        )
        .map_err(failure)?;
    let mut rows = local.query([]).map_err(failure)?;
    while let Some(r) = rows.next().map_err(failure)? {
        let track: i64 = r.get(1).map_err(failure)?;
        let key = identity(
            &r.get::<_, String>(2).map_err(failure)?,
            &r.get::<_, String>(3).map_err(failure)?,
        );
        tracks
            .entry(key.clone())
            .and_modify(|v| {
                if *v != Some(track) {
                    *v = None
                }
            })
            .or_insert(Some(track));
        let stamp: i64 = r.get(4).map_err(failure)?;
        if stamp < start - 5000 || stamp > end + 5000 {
            continue;
        }
        data.qualified += 1;
        let round: i64 = r.get(0).map_err(failure)?;
        for (k, _) in data
            .events
            .range((stamp - 5000, String::new())..(stamp + 5001, String::new()))
        {
            if k.1 == key {
                matches.entry(k.clone()).or_default().push(round);
                *uses.entry(round).or_default() += 1;
            }
        }
    }
    data.events.retain(|key, song| {
        song.local_track = tracks.get(&key.1).copied().flatten();
        if existing.contains(key) {
            p.existing += 1;
            return true;
        }
        if let Some(candidates) = matches.get(key) {
            if candidates.len() == 1 && uses[&candidates[0]] == 1 {
                p.local += 1
            } else {
                p.collisions += 1
            }
            return false;
        }
        p.added += 1;
        true
    });
    Ok(data)
}

fn save(db: &mut Connection, data: Import) -> Result<usize> {
    let tx = db.transaction().map_err(failure)?;
    let added = persist(&tx, data, false)?;
    tx.commit().map_err(failure)?;
    Ok(added)
}

fn persist(tx: &Connection, data: Import, online: bool) -> Result<usize> {
    ensure_enabled(tx, data.epoch)?;
    if data.preview.added == 0 {
        return Ok(0);
    }
    let qualified: i64 = tx
        .query_row(
            "SELECT count(*) FROM rounds r JOIN parts p ON p.round_id=r.id AND p.seq=0
         WHERE r.qualified_day IS NOT NULL AND p.start BETWEEN ? AND ?",
            [data.range.0, data.range.1],
            |r| r.get(0),
        )
        .map_err(failure)?;
    if data.qualified != qualified {
        return Err("预览后本机播放次数已变更，请重新选择文件比对".into());
    }
    tx.execute(
        "INSERT INTO lb_batches(username) VALUES(?)",
        [data.preview.username],
    )
    .map_err(failure)?;
    let batch = tx.last_insert_rowid();
    let mut years = HashSet::new();
    let mut ids = HashMap::new();
    let mut added = 0;
    {
        let mut song = tx
            .prepare(
                "INSERT INTO lb_songs(identity,title,artist,album,local_track) VALUES(?,?,?,?,?)
            ON CONFLICT(identity) DO UPDATE SET identity=excluded.identity RETURNING id",
            )
            .map_err(failure)?;
        let mut event = tx
            .prepare(
                "INSERT INTO lb_events(account,stamp,song,day) VALUES(?,?,?,?)
            ON CONFLICT(account,stamp,song) DO NOTHING RETURNING id",
            )
            .map_err(failure)?;
        let mut find = tx
            .prepare("SELECT id FROM lb_events WHERE account=? AND stamp=? AND song=?")
            .map_err(failure)?;
        let mut link = tx
            .prepare("INSERT INTO lb_members(batch,event) VALUES(?,?)")
            .map_err(failure)?;
        for ((stamp, key), s) in data.events {
            let track = match ids.get(&key) {
                Some(&id) => id,
                None => {
                    let id: i64 = song
                        .query_row(
                            params![key, s.title, s.artist, s.album, s.local_track],
                            |r| r.get(0),
                        )
                        .map_err(failure)?;
                    ids.insert(key, id);
                    id
                }
            };
            let id: i64 = match event
                .query_row(params![data.account, stamp, track, s.day], |r| r.get(0))
                .optional()
                .map_err(failure)?
            {
                Some(id) => {
                    added += 1;
                    years.insert(s.day[..4].to_owned());
                    id
                }
                None if online => continue,
                None => find
                    .query_row(params![data.account, stamp, track], |r| r.get(0))
                    .map_err(failure)?,
            };
            link.execute([batch, id]).map_err(failure)?;
        }
    }
    if added != data.preview.added {
        return Err("记录已变化，请重新预览".into());
    }
    for year in years {
        tx.execute("INSERT INTO recap_versions VALUES(?,1) ON CONFLICT(year) DO UPDATE SET revision=revision+1",[year]).map_err(failure)?;
    }
    Ok(added)
}

#[tauri::command]
pub async fn listenbrainz_status(
    window: WebviewWindow,
    history: State<'_, History>,
) -> Result<PluginStatus> {
    main_only(&window)?;
    history.write(|db| plugin_status(db)).await
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn select() -> Result<Option<Import>> {
    let Some(path) = rfd::FileDialog::new()
        .set_title("选择 ListenBrainz 历史导出包")
        .add_filter("ListenBrainz ZIP", &["zip"])
        .pick_file()
    else {
        return Ok(None);
    };
    let file = std::fs::File::open(path).map_err(|_| "无法打开导出包")?;
    if file.metadata().map_err(|_| "无法读取文件大小")?.len() > 256 * 1024 * 1024 {
        return Err("文件超过 256 MiB，请按年导出".into());
    }
    archive::parse(std::io::BufReader::new(file)).map(Some)
}
#[cfg(any(target_os = "android", target_os = "ios"))]
fn select() -> Result<Option<Import>> {
    Err("请使用桌面版导入".into())
}

#[tauri::command]
pub async fn listenbrainz_preview(
    window: WebviewWindow,
    history: State<'_, History>,
    pending: State<'_, Pending>,
    epoch: i64,
) -> Result<Option<Preview>> {
    main_only(&window)?;
    history.write(move |db| ensure_enabled(db, epoch)).await?;
    let id = pending.generation.fetch_add(1, Ordering::SeqCst) + 1;
    pending.data.lock().unwrap().take();
    let path = history.file.clone();
    let result = tauri::async_runtime::spawn_blocking(move || -> Result<Option<Import>> {
        let Some(data) = select()? else {
            return Ok(None);
        };
        let mut db =
            Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(failure)?;
        let tx = db.transaction().map_err(failure)?;
        prepare(&tx, data, epoch, id).map(Some)
    })
    .await
    .map_err(|_| "导入预览失败")??;
    let mut guard = pending.data.lock().unwrap();
    if pending.generation.load(Ordering::SeqCst) != id {
        return Err("已打开新的预览".into());
    }
    let info = result.as_ref().map(|d| d.preview.clone());
    *guard = result;
    Ok(info)
}

#[tauri::command]
pub async fn listenbrainz_finish(
    window: WebviewWindow,
    history: State<'_, History>,
    pending: State<'_, Pending>,
    id: u64,
    confirm: bool,
) -> Result<usize> {
    main_only(&window)?;
    let data = pending
        .data
        .lock()
        .unwrap()
        .take_if(|d| d.preview.id == id)
        .ok_or("预览已过期，请重新选择文件")?;
    if !confirm {
        return Ok(0);
    }
    history.write(move |db| save(db, data)).await
}
