use std::collections::HashMap;

pub(super) type Mounts = HashMap<char, String>;

#[cfg(windows)]
pub(super) fn mounts() -> Mounts {
    use windows::{
        core::PCWSTR,
        Win32::Storage::FileSystem::{
            GetDriveTypeW, GetLogicalDrives, GetVolumeNameForVolumeMountPointW,
        },
    };
    let mask = unsafe { GetLogicalDrives() };
    let mut out = Mounts::new();
    for letter in b'A'..=b'Z' {
        if mask & (1 << (letter - b'A')) == 0 {
            continue;
        }
        let name = [letter as u16, 58, 92, 0];
        let root = PCWSTR(name.as_ptr());
        if !matches!(unsafe { GetDriveTypeW(root) }, 2 | 3) {
            continue;
        }
        let mut buf = [0u16; 128];
        if unsafe { GetVolumeNameForVolumeMountPointW(root, &mut buf) }.is_ok() {
            let len = buf.iter().position(|n| *n == 0).unwrap_or(buf.len());
            out.insert(
                letter as char,
                String::from_utf16_lossy(&buf[..len]).to_ascii_lowercase(),
            );
        }
    }
    out
}
#[cfg(not(windows))]
pub(super) fn mounts() -> Mounts {
    Mounts::new()
}

fn drive(path: &str) -> Option<(usize, char)> {
    let path = path.as_bytes();
    let offset = if path.starts_with(br"\\?\") || path.starts_with(b"//?/") {
        4
    } else {
        0
    };
    let c = *path.get(offset)?;
    (c.is_ascii_alphabetic() && path.get(offset + 1) == Some(&b':'))
        .then_some((offset, c.to_ascii_uppercase() as char))
}

pub(super) fn volume<'a>(path: &str, mounts: &'a Mounts) -> Option<&'a str> {
    mounts.get(&drive(path)?.1).map(String::as_str)
}

// Never probe the previous letter if another volume now occupies it.
pub(super) fn locate(path: &str, expected: &str, mounts: &Mounts) -> Option<String> {
    if expected.is_empty() {
        return Some(path.to_owned());
    }
    let (pos, letter) = drive(path)?;
    if mounts.get(&letter).is_some_and(|v| v == expected) {
        return Some(path.into());
    }
    let mut matches = mounts.iter().filter(|(_, v)| *v == expected);
    let (new, _) = matches.next()?;
    if matches.next().is_some() {
        return None;
    }
    let mut next = path.to_owned();
    next.replace_range(pos..pos + 1, &new.to_string());
    Some(next)
}

#[cfg(windows)]
pub(super) fn object(file: &std::fs::File) -> Option<String> {
    use std::os::windows::io::AsRawHandle;
    use windows::Win32::{
        Foundation::HANDLE,
        Storage::FileSystem::{GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION},
    };
    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    unsafe { GetFileInformationByHandle(HANDLE(file.as_raw_handle() as isize), &mut info) }.ok()?;
    Some(format!(
        "{:x}-{:08x}{:08x}",
        info.dwVolumeSerialNumber, info.nFileIndexHigh, info.nFileIndexLow
    ))
}
#[cfg(unix)]
pub(super) fn object(file: &std::fs::File) -> Option<String> {
    use std::os::unix::fs::MetadataExt;
    let meta = file.metadata().ok()?;
    Some(format!("{}-{}", meta.dev(), meta.ino()))
}
#[cfg(not(any(unix, windows)))]
pub(super) fn object(_: &std::fs::File) -> Option<String> {
    None
}

#[test]
fn drive_reuse_and_ambiguous_mounts() {
    let old = r"\\?\E:\Music\中文";
    let mut drives = Mounts::from([('E', "other".into())]);
    assert_eq!(locate(old, "saved", &drives), None);
    drives.insert('F', "saved".into());
    assert_eq!(locate(old, "saved", &drives).unwrap(), r"\\?\F:\Music\中文");
    drives.insert('G', "saved".into());
    assert_eq!(locate(old, "saved", &drives), None);
}
