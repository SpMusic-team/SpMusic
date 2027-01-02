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
#[cfg(windows)]
mod phone;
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
    fn scan(&self, provided: Option<&str>) -> Result<Vec<Item>> {
        if self.phone {
            #[cfg(windows)]
            return phone::scan(self.root.clone());
            #[cfg(not(windows))]
            return Err("当前平台不支持 MTP".into());
        }
        match provided {
            Some(p) => webdav::scan(self, p),
            None => webdav::scan(self, &self.password()?),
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
    id: String,
    path: String,
    label: String,
    phone: bool,
    count: usize,
    revision: i64,
}
#[derive(Serialize)]
pub(crate) struct Snapshot {
    sources: Vec<Info>,
    playlist: Option<AudioFolderPlaylist>,
    changes: Option<Changes>,
}
#[derive(Default, Serialize)]
struct Changes {
    id: String,
    added: usize,
    updated: usize,
    removed: usize,
    unchanged: usize,
}
#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase", deny_unknown_fields)]
pub(crate) enum Request {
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
struct Store {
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
        CREATE TABLE IF NOT EXISTS cached(path TEXT PRIMARY KEY,version TEXT NOT NULL,bytes INTEGER NOT NULL,used INTEGER NOT NULL);").map_err(sql)?;
        let base = paths.cache_dir.canonicalize().map_err(io)?.join(MARKER);
        Ok(Self { db, base })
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
        verify(files)?;
        let id = source.id();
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
            for f in files {
                let path = folder.join(f.parts.iter().collect::<PathBuf>());
                let native = path.to_str().ok_or("来源路径不可表示")?;
                let item = serde_json::to_string(f).map_err(|_| "文件索引无效")?;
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
        if let Some(p) = password.filter(|_| !source.user.is_empty()) {
            vault::set(&id, Some(p))?;
        }
        tx.commit().map_err(sql)?;
        let playlist = if reuse && changes.added + changes.updated + changes.removed == 0 {
            None
        } else {
            let mut tracks = Vec::with_capacity(files.len());
            let mut dirs = std::collections::BTreeSet::from([root.clone()]);
            for f in files {
                let path = folder.join(f.parts.iter().collect::<PathBuf>());
                for p in path
                    .ancestors()
                    .skip(1)
                    .take_while(|p| p.starts_with(&folder))
                {
                    dirs.insert(p.to_string_lossy().into_owned());
                }
                let native = path.to_str().ok_or("来源路径不可表示")?;
                let mut track = audio::restore_playlist_track(native);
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
        Ok(Snapshot {
            sources: self.list()?,
            playlist,
            changes: Some(changes),
        })
    }
    fn remove(&mut self, id: &str, revision: i64) -> Result<()> {
        let source = self.load(id, revision)?;
        let tx = self.db.transaction().map_err(sql)?;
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
                let files = s.scan(None)?;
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
                let files = source.scan(Some(&password))?;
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
                    let files = source.scan(None)?;
                    return self.commit(&source, rev, &files, None, false);
                }
                #[cfg(not(windows))]
                return Err("仅 Windows 支持 USB 手机目录".into());
            }
        }
        Ok(Snapshot {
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
) -> Result<Snapshot> {
    if window.label() != "main" {
        return Err("仅主窗口可管理音乐来源".into());
    }
    let paths = paths.inner().clone();
    tauri::async_runtime::spawn_blocking(move || Store::open(&paths)?.request(input))
        .await
        .map_err(|_| "来源操作中断")?
}
