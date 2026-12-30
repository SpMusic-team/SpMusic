use crate::AppPaths;
use serde::{Deserialize, Serialize};
use std::{fs, io::Read, path::Path, sync::Mutex, time::UNIX_EPOCH};
use tauri::State;

static SCAN: Mutex<()> = Mutex::new(());
const MAX_PRESET: u64 = 512 * 1024;
const MAX_TOTAL: usize = 24 * 1024 * 1024;

#[derive(Serialize, Deserialize, Default)]
pub(crate) struct Catalog {
    folder: String,
    items: Vec<Item>,
    skipped: usize,
}

#[derive(Serialize, Deserialize)]
struct Item {
    source: String,
    stamp: u128,
    name: String,
    text: String,
}

fn load(file: &Path) -> Result<Catalog, String> {
    match fs::read(file) {
        Ok(bytes) => serde_json::from_slice(&bytes).map_err(|e| e.to_string()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Catalog::default()),
        Err(e) => Err(e.to_string()),
    }
}

fn add(
    catalog: &mut Catalog,
    total: &mut usize,
    source: &str,
    stamp: u128,
    name: &str,
    input: impl Read,
) -> Result<(), String> {
    let mut bytes = vec![];
    if input.take(MAX_PRESET + 1).read_to_end(&mut bytes).is_err()
        || bytes.len() as u64 > MAX_PRESET
    {
        catalog.skipped += 1;
        return Ok(());
    }
    let text = String::from_utf8_lossy(&bytes);
    let text = text.trim_start_matches('\u{feff}').trim();
    if !text.starts_with("[preset") || !text.contains('=') || text.contains('\0') {
        catalog.skipped += 1;
        return Ok(());
    }
    *total += text.len();
    if *total > MAX_TOTAL || catalog.items.len() >= 4096 {
        return Err("预设超过 4096 个或 24 MiB，请选择较小的文件夹".into());
    }
    catalog.items.push(Item {
        source: source.into(),
        stamp,
        name: name.into(),
        text: text.into(),
    });
    Ok(())
}

fn scan(folder: String, previous: Catalog) -> Result<Catalog, String> {
    let mut result = Catalog {
        folder: folder.clone(),
        ..Default::default()
    };
    let mut cache = std::collections::HashMap::new();
    if folder == previous.folder && previous.skipped == 0 {
        for item in previous.items {
            cache
                .entry((item.source.clone(), item.stamp))
                .or_insert_with(Vec::new)
                .push(item);
        }
    }
    let mut total = 0;
    let mut dirs = vec![std::path::PathBuf::from(&folder)];
    while let Some(dir) = dirs.pop() {
        for entry in fs::read_dir(dir).map_err(|e| e.to_string())? {
            let entry = entry.map_err(|e| e.to_string())?;
            let kind = entry.file_type().map_err(|e| e.to_string())?;
            let path = entry.path();
            if kind.is_dir() {
                dirs.push(path);
                continue;
            }
            if !kind.is_file() {
                continue;
            }
            let ext = path
                .extension()
                .unwrap_or_default()
                .to_string_lossy()
                .to_ascii_lowercase();
            if ext != "milk" && ext != "zip" {
                continue;
            }
            let source = path
                .strip_prefix(&folder)
                .unwrap_or(&path)
                .to_string_lossy()
                .into_owned();
            let info = entry.metadata().map_err(|e| e.to_string())?;
            let stamp = info
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_nanos())
                .unwrap_or(0);
            if stamp != 0 {
                if let Some(items) = cache.remove(&(source.clone(), stamp)) {
                    total += items.iter().map(|i| i.text.len()).sum::<usize>();
                    if total > MAX_TOTAL || result.items.len() + items.len() > 4096 {
                        return Err("预设缓存过大，请选择较小的文件夹".into());
                    }
                    result.items.extend(items);
                    continue;
                }
            }
            let Ok(file) = fs::File::open(&path) else {
                result.skipped += 1;
                continue;
            };
            if ext == "milk" {
                add(&mut result, &mut total, &source, stamp, &source, file)?;
            } else {
                if info.len() > 128 * 1024 * 1024 {
                    result.skipped += 1;
                    continue;
                }
                let Ok(mut archive) = zip::ZipArchive::new(file) else {
                    result.skipped += 1;
                    continue;
                };
                if archive.len() > 10000 {
                    result.skipped += 1;
                    continue;
                }
                for i in 0..archive.len() {
                    let Ok(member) = archive.by_index(i) else {
                        result.skipped += 1;
                        continue;
                    };
                    if !member.name().to_ascii_lowercase().ends_with(".milk") {
                        continue;
                    }
                    let name = format!("{source}/{}", member.name());
                    add(&mut result, &mut total, &source, stamp, &name, member)?;
                }
            }
        }
    }
    result.items.sort_by(|a, b| a.name.cmp(&b.name));
    result.items.dedup_by(|a, b| a.name == b.name);
    Ok(result)
}

async fn run(
    state: State<'_, AppPaths>,
    folder: Option<String>,
    full: bool,
    read_only: bool,
) -> Result<Catalog, String> {
    let file = state.data_dir.join("visualization-presets.json");
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = SCAN.lock().map_err(|e| e.to_string())?;
        let old = if folder.is_some() {
            Catalog::default()
        } else {
            load(&file)?
        };
        if read_only {
            return Ok(old);
        }
        let root = folder.unwrap_or_else(|| old.folder.clone());
        let result = if root.is_empty() {
            Catalog::default()
        } else {
            scan(root, if full { Catalog::default() } else { old })?
        };
        let tmp = file.with_extension("tmp");
        fs::write(
            &tmp,
            serde_json::to_vec(&result).map_err(|e| e.to_string())?,
        )
        .map_err(|e| e.to_string())?;
        fs::rename(tmp, file).map_err(|e| e.to_string())?;
        Ok(result)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub(crate) async fn visualization_folder(
    state: State<'_, AppPaths>,
    clear: bool,
) -> Result<Option<Catalog>, String> {
    let folder = if clear {
        String::new()
    } else {
        #[cfg(desktop)]
        {
            let Some(handle) = rfd::AsyncFileDialog::new()
                .set_title("选择可视化预设文件夹")
                .pick_folder()
                .await
            else {
                return Ok(None);
            };
            handle.path().to_string_lossy().into_owned()
        }
        #[cfg(not(desktop))]
        {
            return Err("移动端暂不支持选择外部可视化预设目录".into());
        }
    };
    run(state, Some(folder), true, false).await.map(Some)
}
#[tauri::command]
pub(crate) async fn visualization_scan(
    state: State<'_, AppPaths>,
    full: bool,
) -> Result<Catalog, String> {
    run(state, None, full, false).await
}
#[tauri::command]
pub(crate) async fn visualization_presets(state: State<'_, AppPaths>) -> Result<Catalog, String> {
    run(state, None, false, true).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    #[test]
    fn indexes_milk_and_zip_and_removes_missing_files() {
        let folder = std::env::temp_dir().join(format!(
            "spmusic-viz-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir(&folder).unwrap();
        let milk = b"[preset00]\nfDecay=0.98";
        fs::write(folder.join("a.MILK"), milk).unwrap();
        fs::write(folder.join("bad.milk"), b"invalid").unwrap();
        let mut archive = zip::ZipWriter::new(fs::File::create(folder.join("pack.zip")).unwrap());
        archive
            .start_file("sub/b.milk", zip::write::SimpleFileOptions::default())
            .unwrap();
        archive.write_all(milk).unwrap();
        drop(archive.finish().unwrap());
        let path = folder.to_string_lossy().into_owned();
        let first = scan(path.clone(), Catalog::default()).unwrap();
        assert_eq!((first.items.len(), first.skipped), (2, 1));
        fs::remove_file(folder.join("bad.milk")).unwrap();
        let second = scan(path.clone(), first).unwrap();
        fs::remove_file(folder.join("a.MILK")).unwrap();
        let third = scan(path, second).unwrap();
        assert_eq!(third.items.len(), 1);
        assert_eq!(third.items[0].name, "pack.zip/sub/b.milk");
        fs::remove_dir_all(folder).unwrap();
    }
}
