use super::*;
use crate::library_folders::{track_is_selected, LibraryFolderSettings, ReplaceFoldersInput};
use crate::listening_history::History;
use std::collections::{HashMap, HashSet};
use tauri::Manager;
pub(crate) mod profiles;
#[cfg(test)]
mod tests;
mod volume;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Change {
    from: String,
    to: String,
    old_id: String,
    new_id: String,
    song_id: String,
}
#[derive(Serialize)]
struct Duplicate {
    digest: String,
    bytes: u64,
    members: Vec<Binding>,
}

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Delta {
    batch: Option<String>,
    changes: Vec<Change>,
    blocked: Vec<String>,
    conflicts: Vec<String>,
    unavailable: usize,
    hashed: usize,
    duplicates: Vec<Duplicate>,
    singles: Vec<(String, u64, Binding)>,
    replay: bool,
    rows: Vec<Binding>,
    settings: LibraryFolderSettings,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
struct Evidence {
    native: String,
    object: Option<String>,
    volume: String,
    bytes: u64,
    modified: u128,
    hash: String,
}
fn key(path: &str) -> String {
    path.replace('\\', "/")
}

pub(super) fn schema(db: &Connection) -> Result<()> {
    for schema in ["main", "recovery"] {
        db.execute_batch(&format!(
            "CREATE TABLE IF NOT EXISTS {schema}.observations(path TEXT PRIMARY KEY,data TEXT NOT NULL);
             CREATE TABLE IF NOT EXISTS {schema}.mounts(path TEXT PRIMARY KEY,data TEXT NOT NULL);
             CREATE TABLE IF NOT EXISTS {schema}.position_batch(batch TEXT PRIMARY KEY,data TEXT NOT NULL);"
        )).map_err(sql)?;
    }
    for table in ["observations", "mounts", "position_batch"] {
        let mismatch = db
            .prepare(&format!(
                "SELECT * FROM main.{table} EXCEPT SELECT * FROM recovery.{table}"
            ))
            .map_err(sql)?
            .exists([])
            .map_err(sql)?
            || db
                .prepare(&format!(
                    "SELECT * FROM recovery.{table} EXCEPT SELECT * FROM main.{table}"
                ))
                .map_err(sql)?
                .exists([])
                .map_err(sql)?;
        if mismatch {
            return Err("文件位置记录与恢复副本不一致".into());
        }
    }
    Ok(())
}
fn entries(db: &Connection, table: &str) -> Result<HashMap<String, String>> {
    let mut stmt = db
        .prepare(&format!("SELECT path,data FROM main.{table}"))
        .map_err(sql)?;
    let rows = stmt
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
        .map_err(sql)?;
    rows.collect::<rusqlite::Result<_>>().map_err(sql)
}
pub(super) fn has_pending(dir: &Path) -> Result<bool> {
    let db = readonly(&dir.join(PRIMARY))?;
    if !db
        .prepare("SELECT 1 FROM sqlite_master WHERE name='position_batch'")
        .map_err(sql)?
        .exists([])
        .map_err(sql)?
    {
        return Ok(false);
    }
    let mut stmt = db.prepare("SELECT 1 FROM position_batch").map_err(sql)?;
    stmt.exists([]).map_err(sql)
}
fn pending(db: &Connection) -> Result<Option<(String, Vec<Change>)>> {
    use rusqlite::OptionalExtension;
    let item: Option<(String, String)> = db
        .query_row("SELECT batch,data FROM position_batch", [], |r| {
            Ok((r.get(0)?, r.get(1)?))
        })
        .optional()
        .map_err(sql)?;
    item.map(|(batch, data)| {
        Ok((
            batch,
            serde_json::from_str(&data).map_err(|e| e.to_string())?,
        ))
    })
    .transpose()
}
fn ack(dir: &Path, batch: &str) -> Result<()> {
    let mut db = pair(dir)?;
    let tx = db.transaction().map_err(sql)?;
    for schema in ["main", "recovery"] {
        if tx
            .execute(
                &format!("DELETE FROM {schema}.position_batch WHERE batch=?"),
                [batch],
            )
            .map_err(sql)?
            != 1
        {
            return Err("位置变更批次已过期".into());
        }
    }
    tx.commit().map_err(sql)
}

fn attributes(file: &fs::File) -> Option<(u64, u128, Option<String>)> {
    let meta = file.metadata().ok()?;
    if !meta.is_file() {
        return None;
    }
    Some((
        meta.len(),
        meta.modified()
            .ok()?
            .duration_since(std::time::UNIX_EPOCH)
            .ok()?
            .as_nanos(),
        volume::object(file),
    ))
}

fn inspect(
    native: &str,
    vol: &str,
    old: Option<&Evidence>,
    hashed: &mut usize,
) -> Option<Evidence> {
    let mut file = fs::File::open(native).ok()?;
    let before = attributes(&file)?;
    let (bytes, modified, object) = before.clone();
    if let Some(prev) = old {
        if object.is_some()
            && prev.object == object
            && prev.volume == vol
            && prev.bytes == bytes
            && prev.modified == modified
            && prev.native == native
        {
            return Some(prev.clone());
        }
    }
    let mut hash = blake3::Hasher::new();
    hash.update_reader(&mut file).ok()?;
    if hash.count() != bytes
        || attributes(&file)? != before
        || attributes(&fs::File::open(native).ok()?)? != before
    {
        return None;
    }
    *hashed += 1;
    Some(Evidence {
        native: native.into(),
        volume: vol.into(),
        bytes,
        modified,
        object,
        hash: hash.finalize().to_hex().to_string(),
    })
}

pub(crate) fn monitor(dir: &Path) -> Result<impl Fn(&str) -> Option<String>> {
    let mut saved = HashMap::new();
    if enabled(dir)? {
        let db = readonly(&dir.join(PRIMARY))?;
        if db
            .prepare("SELECT 1 FROM sqlite_master WHERE name='mounts'")
            .map_err(sql)?
            .exists([])
            .map_err(sql)?
        {
            saved = entries(&db, "mounts")?;
        }
    }
    let drives = volume::mounts();
    Ok(move |path: &str| {
        volume::locate(
            path,
            saved.get(&key(path)).map(String::as_str).unwrap_or(""),
            &drives,
        )
    })
}

fn roots(
    registry: &LibraryFolderRegistry,
    db: &Connection,
    drives: &volume::Mounts,
    delta: &mut Delta,
) -> Result<HashMap<String, String>> {
    let mut settings = registry.get().map_err(|e| e.message)?;
    let saved = entries(db, "mounts")?;
    let mut mounted = HashMap::new();
    let mut changed = false;
    let originals: HashSet<_> = settings.roots.iter().map(|r| key(&r.path)).collect();
    for root in &mut settings.roots {
        let old = key(&root.path);
        let expected = saved.get(&old).map(String::as_str).unwrap_or("");
        let Some(path) = volume::locate(&root.path, expected, drives) else {
            delta.blocked.push(root.path.clone());
            mounted.insert(old, expected.to_owned());
            continue;
        };
        if path != root.path {
            if originals.contains(&key(&path)) || !Path::new(&path).is_dir() {
                delta.blocked.push(root.path.clone());
                mounted.insert(old, expected.to_owned());
                continue;
            }
            root.path = path;
            changed = true;
        }
        if let Some(vol) = volume::volume(&root.path, drives) {
            mounted.insert(key(&root.path), vol.into());
        }
    }
    if changed {
        settings = registry
            .replace(ReplaceFoldersInput {
                expected_revision: settings.revision,
                roots: settings.roots,
            })
            .map_err(|e| e.message)?;
    }
    delta.settings = settings;
    Ok(mounted)
}

fn missing(prev: &Evidence, drives: &volume::Mounts, seen: &HashSet<String>) -> bool {
    let Some(path) = volume::locate(&prev.native, &prev.volume, drives) else {
        return false;
    };
    if path != prev.native {
        return true;
    }
    if seen.contains(&key(&path)) {
        return false;
    }
    matches!(fs::metadata(&path),Err(e) if e.kind()==std::io::ErrorKind::NotFound)
}

fn sync(dir: &Path, registry: &LibraryFolderRegistry) -> Result<Delta> {
    if !enabled(dir)? {
        return Err("歌曲身份已停用".into());
    }
    let mut db = pair(dir)?;
    let mut delta = Delta::default();
    let drives = volume::mounts();
    let mounted = roots(registry, &db, &drives, &mut delta)?;
    if let Some((batch, changes)) = pending(&db)? {
        delta.replay = true;
        delta.batch = Some(batch);
        delta.changes = changes;
        delta.rows = bindings(&db, "identities")?;
        return Ok(delta);
    }
    let old = entries(&db, "observations")?
        .into_iter()
        .map(|(p, data)| {
            serde_json::from_str::<Evidence>(&data)
                .map(|v| (p, v))
                .map_err(|e| e.to_string())
        })
        .collect::<Result<HashMap<_, _>>>()?;
    let known: HashMap<_, _> = bindings(&db, "identities")?
        .into_iter()
        .map(|(p, s, id)| (p, (s, id)))
        .collect();
    let mut seen = HashSet::new();
    let mut files = HashMap::new();
    for root in &delta.settings.roots {
        if delta.blocked.contains(&root.path)
            || (!root.selected && !root.directory_rules.iter().any(|r| r.selected))
        {
            continue;
        }
        if root.path.starts_with(r"\\") && !root.path.starts_with(r"\\?\")
            || root.path.starts_with(r"\\?\UNC\")
        {
            continue;
        }
        #[cfg(windows)]
        if volume::volume(&root.path, &drives).is_none() {
            continue;
        }
        let Ok(list) = crate::audio::load_library_folder(Path::new(&root.path)) else {
            delta.unavailable += 1;
            continue;
        };
        let vol = volume::volume(&root.path, &drives).unwrap_or("");
        for track in list.tracks {
            if !track_is_selected(
                root,
                Path::new(&list.source_path),
                Path::new(&track.source_path),
            ) {
                continue;
            }
            let path = key(&track.source_path);
            if !seen.insert(path.clone()) {
                continue;
            }
            if let Some(e) = inspect(&track.source_path, vol, old.get(&path), &mut delta.hashed) {
                files.insert(path, (e, track.id));
            } else {
                delta.unavailable += 1
            }
        }
    }
    if registry.get().map_err(|e| e.message)?.revision != delta.settings.revision
        || drives != volume::mounts()
    {
        return Err("扫描期间设备或目录选择发生变化，请重试".into());
    }
    // Match over the complete set before writing. A still-present original is a
    // copy, and multiple equivalent missing/new candidates are ambiguous.
    let mut lost: HashMap<&str, Vec<&String>> = HashMap::new();
    let mut found: HashMap<&str, usize> = HashMap::new();
    let mut replaced = HashSet::new();
    let spellings: HashSet<_> = files.keys().map(|s| s.to_lowercase()).collect();
    for (path, e) in &old {
        // A new recording at the original path is not evidence that the old
        // recording is still there. Preserve the old evidence until resolved.
        let changed = files.get(path).is_some_and(|(now, _)| now.hash != e.hash);
        if changed {
            replaced.insert(path.clone());
        }
        let renamed_case = cfg!(windows) && spellings.contains(&path.to_lowercase());
        if changed || (!seen.contains(path) && (renamed_case || missing(e, &drives, &seen))) {
            lost.entry(&e.hash).or_default().push(path);
        }
    }
    for (path, (e, _)) in &files {
        if !old.contains_key(path) {
            *found.entry(&e.hash).or_default() += 1;
        }
    }
    let mut legacy_counts = HashMap::new();
    for (_, id) in known.values() {
        if let Some(id) = id {
            *legacy_counts.entry(id).or_insert(0usize) += 1;
        }
    }
    let mut changes = Vec::new();
    let mut moving = HashSet::new();
    for (path, (e, id)) in &files {
        if old.contains_key(path) || known.contains_key(path) || e.bytes == 0 {
            continue;
        }
        let Some(candidates) = lost.get(e.hash.as_str()) else {
            continue;
        };
        let object_match: Vec<_> = candidates
            .iter()
            .copied()
            .filter(|source| {
                let prev = &old[*source];
                prev.object.is_some() && prev.object == e.object && prev.volume == e.volume
            })
            .collect();
        let source = if object_match.len() == 1 {
            object_match[0]
        } else if candidates.len() == 1 && found[e.hash.as_str()] == 1 {
            candidates[0]
        } else {
            continue;
        };
        let Some((song, Some(old_id))) = known.get(source) else {
            continue;
        };
        if legacy_counts.get(old_id) != Some(&1) || (old_id != id && legacy_counts.contains_key(id))
        {
            continue;
        }
        if !moving.insert(song) {
            return Err("移动目标不唯一".into());
        }
        changes.push(Change {
            from: old[source].native.clone(),
            to: e.native.clone(),
            old_id: old_id.clone(),
            new_id: id.clone(),
            song_id: song.clone(),
        });
    }
    // Playlist repeats have a stable entry ID and a virtual child path.
    // Move those bindings with their parent without changing the entry ID.
    let by_path: HashMap<_, _> = changes.iter().map(|c| (key(&c.from), &c.to)).collect();
    let mut repeats = Vec::new();
    for (path, (song, legacy)) in &known {
        let Some(id) = legacy else { continue };
        let p = Path::new(path);
        let Some(parent) = crate::audio::virtual_track::entry_parent(p) else {
            continue;
        };
        let Some(dest) = by_path.get(parent.to_string_lossy().as_ref()) else {
            continue;
        };
        let Some(ext) = Path::new(dest).extension() else {
            continue;
        };
        let new_path = Path::new(dest)
            .join(p.file_name().unwrap())
            .with_extension(ext);
        let to = new_path.to_string_lossy().into_owned();
        if known.contains_key(&key(&to)) {
            return Err("重复条目的目标已有记录".into());
        }
        repeats.push(Change {
            from: path.clone(),
            to,
            old_id: id.clone(),
            new_id: id.clone(),
            song_id: song.clone(),
        });
    }
    changes.extend(repeats);
    let vacated: HashSet<_> = changes.iter().map(|c| key(&c.from)).collect();
    let targets: HashSet<_> = changes.iter().map(|c| key(&c.to)).collect();
    let tx = db
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(sql)?;
    for c in &changes {
        for schema in ["main", "recovery"] {
            let updated=tx.execute(
                &format!("UPDATE {schema}.identities SET path=?,legacy_id=? WHERE song_id=? AND path=?"),
                params![key(&c.to),c.new_id,c.song_id,key(&c.from)]
            ).map_err(sql)?;
            if updated != 1 {
                return Err("歌曲身份发生变化".into());
            }
            tx.execute(
                &format!("DELETE FROM {schema}.observations WHERE path=?"),
                [key(&c.from)],
            )
            .map_err(sql)?;
        }
    }
    let mut new_rows = 0;
    for (path, (e, id)) in &files {
        if old.get(path) == Some(e) {
            continue;
        }
        if replaced.contains(path) && !vacated.contains(path) {
            delta.conflicts.push(path.clone());
            continue;
        }
        if known.get(path).is_some_and(|(_, legacy)| legacy.is_none()) && !vacated.contains(path) {
            for schema in ["main", "recovery"] {
                tx.execute(&format!("UPDATE {schema}.identities SET legacy_id=? WHERE path=? AND legacy_id IS NULL"),params![id,path]).map_err(sql)?;
            }
            new_rows += 1;
        }
        if (!known.contains_key(path) || vacated.contains(path)) && !targets.contains(path) {
            let song: String = tx
                .query_row("SELECT 'song-'||lower(hex(randomblob(16)))", [], |r| {
                    r.get(0)
                })
                .map_err(sql)?;
            for statement in [
                "INSERT INTO main.identities VALUES(?,?,?)",
                "INSERT INTO recovery.identities VALUES(?,?,?)",
            ] {
                tx.prepare_cached(statement)
                    .map_err(sql)?
                    .execute(params![path, song, id])
                    .map_err(sql)?;
            }
            new_rows += 1;
        }
        let data = serde_json::to_string(e).map_err(|err| err.to_string())?;
        for statement in [
            "INSERT OR REPLACE INTO main.observations VALUES(?,?)",
            "INSERT OR REPLACE INTO recovery.observations VALUES(?,?)",
        ] {
            tx.prepare_cached(statement)
                .map_err(sql)?
                .execute(params![path, data])
                .map_err(sql)?;
        }
    }
    if !changes.is_empty() {
        let batch = stamp()?.to_string();
        let data = serde_json::to_string(&changes).map_err(|e| e.to_string())?;
        for schema in ["main", "recovery"] {
            tx.execute(
                &format!("INSERT INTO {schema}.position_batch VALUES(?,?)"),
                params![batch, data],
            )
            .map_err(sql)?;
        }
        delta.batch = Some(batch);
        delta.changes = changes;
    }
    for schema in ["main", "recovery"] {
        tx.execute(&format!("DELETE FROM {schema}.mounts"), [])
            .map_err(sql)?;
        for (path, vol) in &mounted {
            tx.execute(
                &format!("INSERT INTO {schema}.mounts VALUES(?,?)"),
                params![path, vol],
            )
            .map_err(sql)?;
        }
    }
    // Only use this scan's verified physical files. A historical observation
    // alone cannot establish current availability or ownership of a path.
    let conflicts: HashSet<_> = delta.conflicts.iter().collect();
    let mut groups = BTreeMap::new();
    for (path, (e, id)) in &files {
        if e.bytes == 0 || conflicts.contains(path) || !id.starts_with("local-") {
            continue;
        }
        groups
            .entry((&e.hash, e.bytes))
            .or_insert_with(Vec::new)
            .push((path, id));
    }
    {
        let mut lookup = tx
            .prepare(
                "SELECT song_id FROM identities WHERE path=?1 AND legacy_id=?2 AND
            (SELECT count(*) FROM identities WHERE legacy_id=?2)=1",
            )
            .map_err(sql)?;
        use rusqlite::OptionalExtension;
        for ((digest, bytes), paths) in groups {
            let single = paths.len() == 1;
            let mut members: Vec<Binding> = Vec::new();
            for (path, id) in paths {
                if let Some(song) = lookup
                    .query_row(params![path, id], |r| r.get(0))
                    .optional()
                    .map_err(sql)?
                {
                    members.push((path.clone(), song, Some(id.clone())));
                }
            }
            if single && members.len() == 1 {
                delta
                    .singles
                    .push((digest.clone(), bytes, members.pop().unwrap()));
            } else if members.len() > 1 {
                members.sort_unstable_by(|a, b| a.1.cmp(&b.1));
                delta.duplicates.push(Duplicate {
                    digest: digest.clone(),
                    bytes,
                    members,
                });
            }
        }
    }
    tx.commit().map_err(sql)?;
    if new_rows > 0 || !delta.changes.is_empty() {
        delta.rows = bindings(&db, "identities")?;
    }
    Ok(delta)
}

fn history_paths(db: &mut Connection, changes: &[Change]) -> Result<()> {
    let tx = db.transaction().map_err(sql)?;
    for c in changes {
        let next = key(&c.to);
        tx.execute("UPDATE tracks SET path=?1 WHERE path IN (?2,?3) AND path<>?1 AND NOT EXISTS(SELECT 1 FROM tracks WHERE path=?1)",
            params![next,c.from,key(&c.from)]).map_err(sql)?;
    }
    tx.commit().map_err(sql)
}

#[tauri::command]
pub(crate) async fn library_identity_sync(
    window: tauri::WebviewWindow,
    history: tauri::State<'_, History>,
) -> Result<Delta> {
    let dir = root(&window)?;
    let app = window.app_handle().clone();
    let delta = tauri::async_runtime::spawn_blocking(move || {
        let _guard = RUN.lock().map_err(|_| "身份服务不可用")?;
        let result = sync(&dir, &app.state::<LibraryFolderRegistry>())?;
        if !result.changes.is_empty() {
            let paths = result
                .changes
                .iter()
                .map(|c| (key(&c.from), c.to.clone()))
                .collect();
            app.state::<LibraryPlaylistRegistry>()
                .relocate_tracks(&paths)
                .map_err(|e| e.message)?;
        }
        Ok::<_, String>(result)
    })
    .await
    .map_err(|_| "位置识别中断")??;
    if !delta.changes.is_empty() {
        let changes = delta.changes.clone();
        history.write(move |db| history_paths(db, &changes)).await?;
    }
    Ok(delta)
}
#[tauri::command]
pub(crate) async fn library_identity_ack(
    window: tauri::WebviewWindow,
    batch: String,
) -> Result<()> {
    let dir = root(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = RUN.lock().map_err(|_| "身份服务不可用")?;
        ack(&dir, &batch)
    })
    .await
    .map_err(|_| "位置确认中断")?
}
