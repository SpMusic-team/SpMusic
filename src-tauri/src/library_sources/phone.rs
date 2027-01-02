//! The shell picker is the only grant. No caller-provided parsing names.
use super::*;
use std::io::Write;
use windows::{
    core::{w, Interface, HSTRING},
    Win32::{
        Foundation::ERROR_CANCELLED,
        Storage::EnhancedStorage::{PKEY_DateModified, PKEY_FileName, PKEY_Size},
        System::{
            Com::*,
            SystemServices::{SFGAO_FILESYSTEM, SFGAO_FOLDER},
        },
        UI::Shell::*,
    },
};

const OFFLINE: &str = "无法读取手机，请解锁、选择 USB 文件传输并确认访问权限";
struct Apartment;
impl Drop for Apartment {
    fn drop(&mut self) {
        unsafe { CoUninitialize() }
    }
}
// Each apartment owns its interfaces through the last stream read.
fn run<T: Send + 'static>(job: impl FnOnce() -> Result<T> + Send + 'static) -> Result<T> {
    let (tx, rx) = std::sync::mpsc::sync_channel(1);
    std::thread::Builder::new()
        .name("spm-phone".into())
        .spawn(move || {
            let work = || {
                unsafe {
                    CoInitializeEx(None, COINIT_APARTMENTTHREADED)
                        .ok()
                        .map_err(|_| OFFLINE)?;
                }
                let _apartment = Apartment;
                job()
            };
            let _ = tx.send(work());
        })
        .map_err(|_| OFFLINE)?;
    rx.recv_timeout(std::time::Duration::from_secs(180))
        .map_err(|_| "手机响应超时，请重新连接")?
}
fn text(value: windows::core::PWSTR) -> Result<String> {
    unsafe {
        let result = value.to_string().map_err(|_| OFFLINE.to_string());
        CoTaskMemFree(Some(value.0.cast()));
        result
    }
}
fn parsing(item: &IShellItem) -> Result<String> {
    text(unsafe { item.GetDisplayName(SIGDN_DESKTOPABSOLUTEPARSING) }.map_err(|_| OFFLINE)?)
}
fn portable(path: &str) -> bool {
    let name = path.to_ascii_lowercase();
    (name.starts_with("::{20d04fe0-3aea-1069-a2d8-08002b30309d}") || name.starts_with(r"\\?\usb#"))
        && (name.contains("usb#") || name.contains("6ac27878-a6fa-4155-ba85-f98f491d4f33"))
}
pub(super) fn pick() -> Result<Option<(String, String)>> {
    run(|| unsafe {
        let dialog: IFileOpenDialog =
            CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER).map_err(|_| OFFLINE)?;
        dialog
            .SetTitle(w!("此电脑 → 手机 → 存储空间 → 音乐文件夹"))
            .map_err(|_| OFFLINE)?;
        dialog
            .SetOptions(
                FOS_PICKFOLDERS
                    | FOS_PATHMUSTEXIST
                    | FOS_DONTADDTORECENT
                    | FOS_NOCHANGEDIR
                    | FOS_NODEREFERENCELINKS,
            )
            .map_err(|_| OFFLINE)?;
        if let Err(e) = dialog.Show(None) {
            if e.code() == ERROR_CANCELLED.to_hresult() {
                return Ok(None);
            }
            return Err(OFFLINE.into());
        }
        let item = dialog.GetResult().map_err(|_| OFFLINE)?;
        let path = parsing(&item)?;
        if !portable(&path) || item.GetAttributes(SFGAO_FILESYSTEM).map_err(|_| OFFLINE)?.0 != 0 {
            return Err("请选择此电脑下的 USB 手机文件夹，有盘符的磁盘请使用音乐文件夹".into());
        }
        let label = text(
            item.GetDisplayName(SIGDN_NORMALDISPLAY)
                .map_err(|_| OFFLINE)?,
        )?;
        Ok(Some((path, label)))
    })
}
fn open(path: &str) -> Result<IShellItem> {
    if !portable(path) {
        return Err(OFFLINE.into());
    }
    let item: IShellItem =
        unsafe { SHCreateItemFromParsingName(&HSTRING::from(path), None) }.map_err(|_| OFFLINE)?;
    if parsing(&item)? != path {
        return Err("手机目录标识已改变，请重新选择".into());
    }
    Ok(item)
}
fn children(parent: &IShellItem) -> Result<Vec<(String, IShellItem, bool)>> {
    let mut entries = Vec::new();
    unsafe {
        let items: IEnumShellItems = parent
            .BindToHandler(None, &BHID_EnumItems)
            .map_err(|_| OFFLINE)?;
        loop {
            let mut batch = [None];
            let mut count = 0;
            items
                .Next(&mut batch, Some(&mut count))
                .map_err(|_| OFFLINE)?;
            if count == 0 {
                break;
            }
            let item = batch[0].take().ok_or(OFFLINE)?;
            let folder = item.GetAttributes(SFGAO_FOLDER).map_err(|_| OFFLINE)?.0 != 0;
            let name = item
                .cast::<IShellItem2>()
                .ok()
                .and_then(|i| i.GetString(&PKEY_FileName).ok())
                .or_else(|| item.GetDisplayName(SIGDN_PARENTRELATIVEEDITING).ok())
                .ok_or(OFFLINE)?;
            let name = text(name)?;
            if folder || audio::has_supported_audio_extension(Path::new(&name)) {
                check_name(&name)?;
                entries.push((name, item, folder));
            }
            if entries.len() > MAX_FILES {
                return Err("手机目录过大".into());
            }
        }
    }
    Ok(entries)
}
fn describe(parts: Vec<String>, item: &IShellItem) -> Result<Item> {
    let props = item.cast::<IShellItem2>().map_err(|_| OFFLINE)?;
    let length = unsafe { props.GetUInt64(&PKEY_Size) }.ok();
    let modified = unsafe { props.GetFileTime(&PKEY_DateModified) }
        .ok()
        .map(|v| (v.dwHighDateTime as u64) << 32 | v.dwLowDateTime as u64);
    let version = format!("{}:{modified:?}", blake3::hash(parsing(item)?.as_bytes()));
    Ok(Item {
        parts,
        length,
        version,
    })
}
pub(super) fn probe(root: String) -> Result<()> {
    run(move || open(&root).map(|_| ()))
}

pub(super) fn scan(root: String, progress: Progress) -> Result<Vec<Item>> {
    run(move || {
        let mut queue = vec![(Vec::new(), open(&root)?)];
        let mut files = Vec::new();
        let mut dirs = 0;
        while let Some((parts, parent)) = queue.pop() {
            dirs += 1;
            progress.report("directory", dirs, files.len())?;
            if dirs > 4096 || parts.len() > 48 {
                return Err("手机目录层级过深，请选择更小的目录".into());
            }
            for (name, child, is_folder) in children(&parent)? {
                let mut next = parts.clone();
                next.push(name);
                if is_folder {
                    queue.push((next, child))
                } else {
                    files.push(describe(next, &child)?);
                }
                if files.len() > MAX_FILES || queue.len() > 4096 {
                    return Err("手机目录过大，请选择更小的目录".into());
                }
            }
        }
        Ok(files)
    })
}
pub(super) fn read(root: String, entry: Item, mut file: fs::File) -> Result<()> {
    run(move || {
        let mut item = open(&root)?;
        for name in &entry.parts {
            let mut matching = children(&item)?.into_iter().filter(|(n, _, _)| n == name);
            item = matching.next().ok_or(OFFLINE)?.1;
            if matching.next().is_some() {
                return Err("手机文件名不唯一".into());
            }
        }
        if describe(entry.parts.clone(), &item)? != entry {
            return Err("手机文件已变化，请重新扫描".into());
        }
        let stream: IStream =
            unsafe { item.BindToHandler(None, &BHID_Stream) }.map_err(|_| OFFLINE)?;
        let mut buf = vec![0u8; 128 * 1024];
        let mut total = 0u64;
        loop {
            let mut count = 0;
            unsafe {
                stream
                    .Read(buf.as_mut_ptr().cast(), buf.len() as u32, Some(&mut count))
                    .ok()
            }
            .map_err(|_| OFFLINE)?;
            if count == 0 {
                break;
            }
            total += count as u64;
            if total > MAX_FILE {
                return Err("文件超过缓存上限".into());
            }
            file.write_all(&buf[..count as usize]).map_err(io)?;
        }
        Ok(())
    })
}
