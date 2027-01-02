use crate::{
    app_paths::AppPaths,
    audio::{self, AudioFolderPlaylist, AudioPlaylistSourceKind},
};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
};
pub(crate) mod cache;
mod identity;
#[cfg(windows)]
mod phone;
pub(crate) mod progressive;
#[cfg(test)]
mod tests;
mod vault;
mod webdav;

type Result<T> = std::result::Result<T, String>;
const MAX_FILES: usize = 100_000;
const MAX_FILE: u64 = 512 * 1024 * 1024;
const QUOTA: u64 = 2 * 1024 * 1024 * 1024;
const MARKER: &str = "spmusic-source-v1";
static PREPARE: Mutex<()> = Mutex::new(());

fn io(e: std::io::Error) -> String {
    format!("来源缓存不可用：{}", e.kind())
}
fn sql(e: rusqlite::Error) -> String {
    format!("来源注册表不可用：{e}")
}
pub(crate) fn managed(path: &Path) -> bool {
    path.components()
        .any(|p| p.as_os_str().eq_ignore_ascii_case(MARKER))
}
fn check_name(name: &str) -> Result<()> {
    let first = name
        .split('.')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_uppercase();
    if name.is_empty()
        || name.len() > 240
        || name.ends_with([' ', '.'])
        || name
            .chars()
            .any(|c| c.is_control() || "/\\:*?\"<>|".contains(c))
        || matches!(
            first.as_str(),
            "CON" | "NUL" | "PRN" | "AUX" | "CONIN$" | "CONOUT$"
        )
        || ((first.starts_with("COM") || first.starts_with("LPT")) && first.len() == 4)
    {
        return Err("来源包含无法安全映射的名称，请选择其他子目录".into());
    }
    Ok(())
}
#[derive(Clone, Serialize, Deserialize)]
struct Source {
    root: String,
    user: String,
    phone: bool,
    label: String,
}
#[derive(Clone, Serialize, Deserialize, PartialEq, Eq)]
struct Item {
    parts: Vec<String>,
    length: Option<u64>,
    version: String,
}
impl Source {
    fn id(&self) -> String {
        let key = serde_json::to_vec(&(self.phone, &self.root, &self.user)).unwrap();
        blake3::hash(&key).to_hex()[..32].to_owned()
    }
    fn folder(&self, base: &Path) -> PathBuf {
        let kind = if self.phone { "MTP" } else { "WebDAV" };
        base.join(format!("{kind}-{}", self.id()))
    }
    fn password(&self) -> Result<String> {
        if self.user.is_empty() {
            Ok(String::new())
        } else {
            vault::get(&self.id())
        }
    }
    fn scan(&self, provided: Option<&str>, progress: &Progress) -> Result<Vec<Item>> {
        if self.phone {
            #[cfg(windows)]
            return phone::scan(self.root.clone(), progress.clone());
            #[cfg(not(windows))]
            return Err("当前平台不支持 MTP".into());
        }
        match provided {
            Some(p) => webdav::scan(self, p, progress),
            None => webdav::scan(self, &self.password()?, progress),
        }
    }
}
fn verify(files: &[Item]) -> Result<()> {
    let mut paths = HashSet::new();
    for f in files {
        for part in &f.parts {
            check_name(part)?;
        }
        if f.parts.is_empty()
            || !audio::has_supported_audio_extension(Path::new(f.parts.last().unwrap()))
            || !paths.insert(f.parts.join("/").to_lowercase())
        {
            return Err("来源有重名或无效路径，保留上次完整索引".into());
        }
    }
    Ok(())
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Info {
    recognition: bool,
    id: String,
    path: String,
    label: String,
    phone: bool,
    count: usize,
    revision: i64,
}
#[derive(Serialize)]
pub(crate) struct Snapshot {
    positions: Vec<identity::Position>,
    sources: Vec<Info>,
    playlist: Option<AudioFolderPlaylist>,
    changes: Option<Changes>,
}
#[derive(Default, Serialize)]
struct Changes {
    moved: usize,
    id: String,
    added: usize,
    updated: usize,
    removed: usize,
    unchanged: usize,
}
#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase", deny_unknown_fields)]
pub(crate) enum Request {
    Cancel {
        job: u64,
    },
    Recognition {
        id: String,
        revision: i64,
        enabled: bool,
    },
    List,
    Webdav {
        url: String,
        user: String,
        password: String,
    },
    Phone,
    Probe {
        id: String,
        revision: i64,
    },
    Scan {
        id: String,
        revision: i64,
        #[serde(default)]
        reuse: bool,
    },
    Remove {
        id: String,
        revision: i64,
    },
}
use std::sync::atomic::{AtomicU64, Ordering};
static CANCELLED: AtomicU64 = AtomicU64::new(0);

#[derive(Default, Clone)]
struct Progress {
    job: u64,
    window: Option<tauri::WebviewWindow>,
}
impl Progress {
    fn check(&self) -> Result<()> {
        if self.job != 0 && CANCELLED.load(Ordering::Acquire) == self.job {
            return Err("扫描已取消，原索引已保留".into());
        }
        Ok(())
    }
    fn report(&self, phase: &str, done: usize, total: usize) -> Result<()> {
        use tauri::Emitter;
        self.check()?;
        if let Some(window) = &self.window {
            let _ = window.emit("library_source_progress", (self.job, phase, done, total));
        }
        Ok(())
    }
}
struct Store {
    progress: Progress,
    db: Connection,
    base: PathBuf,
}
impl Store {
    fn open(paths: &AppPaths) -> Result<Self> {
        let db = Connection::open(paths.data_dir.join("external-sources.sqlite3")).map_err(sql)?;
        db.busy_timeout(std::time::Duration::from_secs(5))
            .map_err(sql)?;
        db.execute_batch("PRAGMA synchronous=FULL;
        CREATE TABLE IF NOT EXISTS roots(id TEXT PRIMARY KEY,source TEXT NOT NULL,revision INTEGER NOT NULL,active INTEGER NOT NULL,total INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS tracks(path TEXT PRIMARY KEY,root TEXT NOT NULL,item TEXT NOT NULL);
        CREATE INDEX IF NOT EXISTS track_root ON tracks(root);
        CREATE TABLE IF NOT EXISTS recognition(root TEXT PRIMARY KEY);
        CREATE TABLE IF NOT EXISTS evidence(path TEXT PRIMARY KEY,root TEXT NOT NULL,item TEXT NOT NULL,digest TEXT NOT NULL,bytes INTEGER NOT NULL);
        CREATE INDEX IF NOT EXISTS evidence_root ON evidence(root);
        CREATE TABLE IF NOT EXISTS cached(path TEXT PRIMARY KEY,version TEXT NOT NULL,bytes INTEGER NOT NULL,used INTEGER NOT NULL);").map_err(sql)?;
        let base = paths.cache_dir.canonicalize().map_err(io)?.join(MARKER);
        Ok(Self {
            db,
            base,
            progress: Progress::default(),
        })
    }
    fn list(&self) -> Result<Vec<Info>> {
        let mut query = self
            .db
            .prepare("SELECT id,source,revision,total FROM roots WHERE active=1 ORDER BY rowid")
            .map_err(sql)?;
        let rows = query
            .query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get(2)?,
                    r.get(3)?,
                ))
            })
            .map_err(sql)?;
        rows.map(|r| {
            let (id, json, revision, count) = r.map_err(sql)?;
            let source: Source = serde_json::from_str(&json).map_err(|_| "来源注册表格式无效")?;
            if source.id() != id {
                return Err("来源标识不匹配".into());
            }
            let path = source.folder(&self.base).to_string_lossy().into_owned();
            Ok(Info {
                recognition: self.enabled(&id)?,
                id,
                path,
                label: source.label,
                phone: source.phone,
                count,
                revision,
            })
        })
        .collect()
    }
    fn load(&self, id: &str, revision: i64) -> Result<Source> {
        let json: String = self
            .db
            .query_row(
                "SELECT source FROM roots WHERE id=? AND revision=? AND active=1",
                params![id, revision],
                |r| r.get(0),
            )
            .optional()
            .map_err(sql)?
            .ok_or("来源已移除或变更，请刷新")?;
        let source: Source = serde_json::from_str(&json).map_err(|_| "来源配置损坏")?;
        if source.id() != id {
            return Err("来源标识不匹配".into());
        }
        Ok(source)
    }
    fn revision(&self, id: &str) -> Result<i64> {
        Ok(self
            .db
            .query_row("SELECT revision FROM roots WHERE id=?", [id], |r| r.get(0))
            .optional()
            .map_err(sql)?
            .unwrap_or(0))
    }
    fn commit(
        &mut self,
        source: &Source,
        revision: i64,
        files: &[Item],
        password: Option<&str>,
        reuse: bool,
    ) -> Result<Snapshot> {
        self.commit_mode(source, revision, files, password, reuse, None)
    }
    fn commit_mode(
        &mut self,
        source: &Source,
        revision: i64,
        files: &[Item],
        password: Option<&str>,
        reuse: bool,
        mode: Option<bool>,
    ) -> Result<Snapshot> {
        verify(files)?;
        let id = source.id();
        if self.revision(&id)? != revision {
            return Err("来源已更改，请重新扫描".into());
        }
        let enabled = mode.unwrap_or(self.enabled(&id)?);
        let mut plan = self.plan(source, files, enabled, password)?;
        self.progress.report("commit", files.len(), files.len())?;
        let folder = source.folder(&self.base);
        let root = folder.to_string_lossy().into_owned();
        let json = serde_json::to_string(source).map_err(|_| "来源配置无效")?;
        let tx = self
            .db
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(sql)?;
        let changed = tx
            .execute(
                "INSERT INTO roots VALUES(?1,?2,1,1,?3) ON CONFLICT(id) DO UPDATE SET
        source=excluded.source,revision=revision+1,active=1,total=excluded.total WHERE revision=?4",
                params![id, json, files.len(), revision],
            )
            .map_err(sql)?;
        if changed != 1 {
            return Err("扫描期间来源已更改，已丢弃旧结果".into());
        }
        let mut changes = Changes {
            moved: plan.moved,
            id: id.clone(),
            ..Default::default()
        };
        {
            let mut query = tx
                .prepare("SELECT path,item FROM tracks WHERE root=?")
                .map_err(sql)?;
            let mut previous = query
                .query_map([&id], |r| {
                    Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
                })
                .map_err(sql)?
                .collect::<rusqlite::Result<std::collections::HashMap<_, _>>>()
                .map_err(sql)?;
            let mut insert = tx
                .prepare("INSERT INTO tracks VALUES(?,?,?)")
                .map_err(sql)?;
            let mut update = tx
                .prepare("UPDATE tracks SET item=? WHERE path=? AND root=?")
                .map_err(sql)?;
            if mode == Some(true) {
                tx.execute("INSERT OR IGNORE INTO recognition VALUES(?)", [&id])
                    .map_err(sql)?;
            }
            let mut evidence=tx.prepare("INSERT INTO evidence VALUES(?1,?2,?3,?4,?5) ON CONFLICT(path) DO UPDATE SET item=excluded.item WHERE evidence.root=excluded.root AND evidence.digest=excluded.digest AND evidence.bytes=excluded.bytes AND evidence.item<>excluded.item").map_err(sql)?;
            for (f, (native, _, proof)) in files.iter().zip(&plan.positions) {
                let item = serde_json::to_string(f).map_err(|_| "文件索引无效")?;
                if let Some((hash, bytes)) = proof {
                    evidence
                        .execute(params![native, id, item, hash, bytes])
                        .map_err(sql)?;
                }
                match previous.remove(native) {
                    Some(old) if old == item => changes.unchanged += 1,
                    Some(_) => {
                        changes.updated += update.execute(params![item, native, id]).map_err(sql)?
                    }
                    None => {
                        changes.added += insert.execute(params![native, id, item]).map_err(sql)?
                    }
                }
            }
            let mut remove = tx
                .prepare("DELETE FROM tracks WHERE path=? AND root=?")
                .map_err(sql)?;
            for path in previous.keys() {
                changes.removed += remove.execute(params![path, id]).map_err(sql)?;
            }
        }
        self.progress.check()?;
        if let Some(p) = password.filter(|_| !source.user.is_empty()) {
            vault::set(&id, Some(p))?;
        }
        tx.commit().map_err(sql)?;
        let playlist = if reuse && changes.added + changes.updated + changes.removed == 0 {
            None
        } else {
            let mut tracks = Vec::with_capacity(files.len());
            let mut dirs = std::collections::BTreeSet::from([root.clone()]);
            for (native, actual, _) in &plan.positions {
                let path = Path::new(actual);
                for p in path
                    .ancestors()
                    .skip(1)
                    .take_while(|p| p.starts_with(&folder))
                {
                    dirs.insert(p.to_string_lossy().into_owned());
                }
                let mut track = audio::restore_playlist_track(native);
                track.file_name = path.file_name().unwrap().to_string_lossy().into_owned();
                track.available = true;
                tracks.push(track);
            }
            Some(AudioFolderPlaylist {
                source_kind: AudioPlaylistSourceKind::Folder,
                source_path: root.clone(),
                source_name: source.label.clone(),
                directory_path: root,
                directory_name: source.label.clone(),
                directory_paths: Some(dirs.into_iter().collect()),
                directory_modified_at_ms: None,
                library_added_at_ms: None,
                file_modified_at_ms: None,
                selected_index: 0,
                tracks,
            })
        };
        plan.positions.retain(|(path, actual, proof)| {
            playlist.is_some() && (path != actual || proof.is_some())
        });
        Ok(Snapshot {
            positions: plan.positions,
            sources: self.list()?,
            playlist,
            changes: Some(changes),
        })
    }
    fn remove(&mut self, id: &str, revision: i64) -> Result<()> {
        let source = self.load(id, revision)?;
        let tx = self.db.transaction().map_err(sql)?;
        tx.execute("DELETE FROM recognition WHERE root=?", [id])
            .map_err(sql)?;
        if tx.execute("UPDATE roots SET active=0,revision=revision+1 WHERE id=? AND revision=? AND active=1",params![id,revision]).map_err(sql)?!=1 {
            return Err("来源已变更，请刷新".into())
        }
        if !source.user.is_empty() {
            vault::set(id, None)?;
        }
        tx.commit().map_err(sql)
    }
    fn request(&mut self, input: Request) -> Result<Snapshot> {
        match input {
            Request::Cancel { job } => {
                CANCELLED.store(job, Ordering::Release);
            }
            Request::Recognition {
                id,
                revision,
                enabled,
            } => {
                let source = self.load(&id, revision)?;
                // Revoking permission must work without a device, credentials or network.
                if !enabled {
                    let tx = self.db.transaction().map_err(sql)?;
                    if tx.execute("UPDATE roots SET revision=revision+1 WHERE id=? AND revision=? AND active=1", params![id,revision]).map_err(sql)? != 1 {
                        return Err("来源已更改，请刷新".into());
                    }
                    tx.execute("DELETE FROM recognition WHERE root=?", [id])
                        .map_err(sql)?;
                    tx.commit().map_err(sql)?;
                    return Ok(Snapshot {
                        sources: self.list()?,
                        positions: Vec::new(),
                        playlist: None,
                        changes: None,
                    });
                }
                let files = source.scan(None, &self.progress)?;
                return self.commit_mode(&source, revision, &files, None, false, Some(enabled));
            }
            Request::List => {}
            Request::Remove { id, revision } => self.remove(&id, revision)?,
            Request::Probe { id, revision } => {
                let s = self.load(&id, revision)?;
                if s.phone {
                    #[cfg(windows)]
                    phone::probe(s.root)?;
                    #[cfg(not(windows))]
                    return Err("当前平台不支持 MTP".into());
                } else {
                    webdav::probe(&s)?;
                }
            }
            Request::Scan {
                id,
                revision,
                reuse,
            } => {
                let s = self.load(&id, revision)?;
                let files = s.scan(None, &self.progress)?;
                return self.commit(&s, revision, &files, None, reuse);
            }
            Request::Webdav {
                url,
                user,
                password,
            } => {
                let url = webdav::root(&url)?;
                if user.contains(':') || user.is_empty() && !password.is_empty() {
                    return Err("请检查 WebDAV 账号".into());
                }
                let source = Source {
                    root: url.to_string(),
                    label: format!("WebDAV · {}{}", url.host_str().unwrap(), url.path()),
                    user,
                    phone: false,
                };
                let rev = self.revision(&source.id())?;
                let files = source.scan(Some(&password), &self.progress)?;
                return self.commit(&source, rev, &files, Some(&password), false);
            }
            Request::Phone => {
                #[cfg(windows)]
                if let Some((root, name)) = phone::pick()? {
                    let source = Source {
                        root,
                        label: format!("手机 · {name}"),
                        user: String::new(),
                        phone: true,
                    };
                    let rev = self.revision(&source.id())?;
                    let files = source.scan(None, &self.progress)?;
                    return self.commit(&source, rev, &files, None, false);
                }
                #[cfg(not(windows))]
                return Err("仅 Windows 支持 USB 手机目录".into());
            }
        }
        Ok(Snapshot {
            positions: Vec::new(),
            sources: self.list()?,
            playlist: None,
            changes: None,
        })
    }
}

pub(crate) fn registered(paths: &AppPaths, requested: &[String]) -> Result<Vec<String>> {
    if !requested.iter().any(|p| managed(Path::new(p))) {
        return Ok(Vec::new());
    }
    let store = Store::open(paths)?;
    let mut check = store
        .db
        .prepare("SELECT 1 FROM tracks t JOIN roots r ON r.id=t.root WHERE t.path=? AND active=1")
        .map_err(sql)?;
    let mut out = Vec::new();
    for path in requested {
        #[cfg(windows)]
        let path = &path.replace('/', "\\");
        if check.exists([path]).map_err(sql)? {
            out.push(path.clone())
        }
    }
    Ok(out)
}

#[tauri::command]
pub(crate) async fn library_sources(
    window: tauri::WebviewWindow,
    paths: tauri::State<'_, AppPaths>,
    input: Request,
    job: Option<u64>,
) -> Result<Snapshot> {
    if window.label() != "main" {
        return Err("仅主窗口可管理音乐来源".into());
    }
    let paths = paths.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut store = Store::open(&paths)?;
        store.progress = Progress {
            job: job.unwrap_or(0),
            window: Some(window),
        };
        store.request(input)
    })
    .await
    .map_err(|_| "来源操作中断")?
}
