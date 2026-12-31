use std::{
    collections::{BTreeMap, HashSet},
    fs,
    path::{Path, PathBuf},
    process::Command,
    time::{SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};
use tauri::ipc::Response;

use crate::app_paths::AppPaths;

const MAX_CUSTOM_FONT_BYTES: u64 = 32 * 1024 * 1024;
const MANIFEST_FILE_NAME: &str = "manifest.json";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemFontEntry {
    pub family: String,
    pub display_name: String,
    pub category: String,
    pub supports_cjk: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomFontEntry {
    pub id: String,
    pub family: String,
    pub file_name: String,
    pub format: String,
    pub size_bytes: u64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RestoreCustomFontInput {
    pub id: String,
    pub family: String,
    pub file_name: String,
    pub format: String,
    pub bytes: Vec<u8>,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct CustomFontManifest {
    version: u32,
    fonts: Vec<CustomFontEntry>,
}

fn fonts_dir() -> Result<PathBuf, String> {
    let paths = AppPaths::prepare().map_err(|error| error.to_string())?;
    let dir = paths.data_dir.join("fonts");
    fs::create_dir_all(&dir).map_err(|error| format!("无法创建字体目录：{error}"))?;
    Ok(dir)
}

fn is_valid_font_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 96
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_')
}

fn classify_font_category(name: &str) -> &'static str {
    let lower = name.to_ascii_lowercase();
    if lower.contains("mono")
        || lower.contains("code")
        || lower.contains("consolas")
        || lower.contains("courier")
        || lower.contains("menlo")
        || lower.contains("hack")
        || lower.contains("sarasa term")
        || lower.contains("sarasa fixed")
        || lower.contains("等宽")
    {
        return "mono";
    }
    if lower.contains("serif")
        || lower.contains("song")
        || lower.contains("ming")
        || lower.contains("kai")
        || lower.contains("georgia")
        || lower.contains("times")
        || lower.contains("garamond")
        || lower.contains("宋体")
        || lower.contains("明体")
        || lower.contains("楷")
        || lower.contains("仿宋")
        || lower.contains("文楷")
    {
        return "serif";
    }
    if lower.contains("sans")
        || lower.contains("hei")
        || lower.contains("gothic")
        || lower.contains("yahei")
        || lower.contains("pingfang")
        || lower.contains("inter")
        || lower.contains("geist")
        || lower.contains("ubuntu")
        || lower.contains("roboto")
        || lower.contains("segoe")
        || lower.contains("arial")
        || lower.contains("helvetica")
        || lower.contains("misans")
        || lower.contains("harmony")
        || lower.contains("黑体")
        || lower.contains("雅黑")
        || lower.contains("圆体")
    {
        return "sans";
    }
    "other"
}

fn looks_like_cjk_name(name: &str) -> bool {
    if name.chars().any(|ch| {
        ('\u{4E00}'..='\u{9FFF}').contains(&ch)
            || ('\u{3400}'..='\u{4DBF}').contains(&ch)
            || ('\u{3040}'..='\u{30FF}').contains(&ch)
    }) {
        return true;
    }
    let lower = name.to_ascii_lowercase();
    [
        "cjk",
        "han",
        "yahei",
        "simsun",
        "simhei",
        "kaiti",
        "fangsong",
        "pingfang",
        "wenkai",
        "lxgw",
        "sarasa",
        "misans",
        "harmonyos",
        "source han",
        "noto sans sc",
        "noto serif sc",
        "microsoft jhenghei",
        "dengxian",
        "youyuan",
        "stheiti",
        "stsong",
        "stkaiti",
        "wqy",
        "wenquanyi",
    ]
    .iter()
    .any(|token| lower.contains(token))
}

#[cfg(any(not(target_os = "windows"), test))]
fn is_cjk_lang_list(langs: &str) -> bool {
    langs.split('|').any(|tag| {
        let lower = tag.trim().to_ascii_lowercase();
        lower == "zh" || lower.starts_with("zh-")
    })
}

#[cfg(any(not(target_os = "windows"), test))]
pub(crate) fn parse_fc_list_output(output: &str) -> Vec<SystemFontEntry> {
    let mut entries: BTreeMap<String, SystemFontEntry> = BTreeMap::new();
    for raw_line in output.lines() {
        let line = raw_line.trim();
        if line.is_empty() {
            continue;
        }
        let mut parts = line.split('\t');
        let families_raw = parts.next().unwrap_or("").trim();
        let family_langs_raw = parts.next().unwrap_or("").trim();
        let langs_raw = parts.next().unwrap_or("").trim();
        if families_raw.is_empty() {
            continue;
        }
        let families: Vec<&str> = families_raw
            .split(',')
            .map(str::trim)
            .filter(|name| !name.is_empty())
            .collect();
        if families.is_empty() {
            continue;
        }
        let family_langs: Vec<&str> = family_langs_raw.split(',').map(str::trim).collect();
        let canonical = families[0].to_string();
        let zh_display = families
            .iter()
            .enumerate()
            .find_map(|(index, name)| {
                let lang = family_langs.get(index).copied().unwrap_or("");
                let lower = lang.to_ascii_lowercase();
                if lower == "zh" || lower.starts_with("zh-") || lower.starts_with("zh_") {
                    Some((*name).to_string())
                } else {
                    None
                }
            })
            .or_else(|| {
                families
                    .iter()
                    .find(|name| {
                        name.chars()
                            .any(|ch| ('\u{4E00}'..='\u{9FFF}').contains(&ch))
                    })
                    .map(|name| (*name).to_string())
            })
            .unwrap_or_else(|| canonical.clone());

        let supports_cjk =
            is_cjk_lang_list(langs_raw) || looks_like_cjk_name(&canonical) || looks_like_cjk_name(&zh_display);
        let category = classify_font_category(&format!("{canonical} {zh_display}")).to_string();
        let key = canonical.to_ascii_lowercase();

        entries
            .entry(key)
            .and_modify(|existing| {
                if supports_cjk {
                    existing.supports_cjk = true;
                }
                if existing.display_name == existing.family && zh_display != canonical {
                    existing.display_name = zh_display.clone();
                }
            })
            .or_insert(SystemFontEntry {
                family: canonical,
                display_name: zh_display,
                category,
                supports_cjk,
            });
    }

    let mut list: Vec<SystemFontEntry> = entries.into_values().collect();
    list.sort_by(|a, b| {
        b.supports_cjk
            .cmp(&a.supports_cjk)
            .then_with(|| a.display_name.to_ascii_lowercase().cmp(&b.display_name.to_ascii_lowercase()))
    });
    list
}

#[allow(dead_code)]
pub(crate) fn parse_windows_reg_fonts(output: &str) -> Vec<SystemFontEntry> {
    let mut entries: BTreeMap<String, SystemFontEntry> = BTreeMap::new();
    for raw_line in output.lines() {
        let line = raw_line.trim();
        let Some((name_part, _rest)) = line.split_once("REG_SZ") else {
            continue;
        };
        let cleaned = name_part
            .trim()
            .replace("(TrueType)", "")
            .replace("(OpenType)", "")
            .replace("(All res)", "");
        for segment in cleaned.split('&') {
            let trimmed = strip_windows_style_suffix(segment.trim());
            if trimmed.is_empty() {
                continue;
            }
            let key = trimmed.to_ascii_lowercase();
            let supports_cjk = looks_like_cjk_name(&trimmed);
            let category = classify_font_category(&trimmed).to_string();
            entries.entry(key).or_insert(SystemFontEntry {
                family: trimmed.clone(),
                display_name: trimmed,
                category,
                supports_cjk,
            });
        }
    }
    let mut list: Vec<SystemFontEntry> = entries.into_values().collect();
    list.sort_by(|a, b| {
        b.supports_cjk
            .cmp(&a.supports_cjk)
            .then_with(|| a.display_name.to_ascii_lowercase().cmp(&b.display_name.to_ascii_lowercase()))
    });
    list
}

#[allow(dead_code)]
fn strip_windows_style_suffix(name: &str) -> String {
    let mut current = name.trim();
    const SUFFIXES: &[&str] = &[
        " Bold Italic",
        " Bold Oblique",
        " SemiBold Italic",
        " SemiBold",
        " Semibold",
        " ExtraBold",
        " ExtraLight",
        " Light Italic",
        " Medium Italic",
        " Regular",
        " Bold",
        " Italic",
        " Oblique",
        " Light",
        " Medium",
        " Semilight",
        " Black",
        " Thin",
    ];
    loop {
        let mut stripped = false;
        for suffix in SUFFIXES {
            if let Some(prefix) = current.strip_suffix(suffix) {
                current = prefix.trim();
                stripped = true;
                break;
            }
        }
        if !stripped {
            break;
        }
    }
    current.to_string()
}

pub fn list_system_fonts() -> Result<Vec<SystemFontEntry>, String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let mut combined = String::new();
        for key in [
            r"HKLM\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Fonts",
            r"HKCU\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Fonts",
        ] {
            if let Ok(output) = Command::new("reg")
                .args(["query", key])
                .creation_flags(CREATE_NO_WINDOW)
                .output()
            {
                if output.status.success() {
                    combined.push_str(&String::from_utf8_lossy(&output.stdout));
                    combined.push('\n');
                }
            }
        }
        return Ok(parse_windows_reg_fonts(&combined));
    }

    #[cfg(not(target_os = "windows"))]
    {
        let output = Command::new("fc-list")
            .arg("--format=%{family}\t%{familylang}\t%{lang}\n")
            .output()
            .map_err(|error| format!("无法调用 fc-list 枚举系统字体：{error}"))?;
        if !output.status.success() {
            return Err("系统字体列表查询失败".to_string());
        }
        let stdout = String::from_utf8_lossy(&output.stdout);
        Ok(parse_fc_list_output(&stdout))
    }
}

pub(crate) fn detect_font_format(ext: &str, bytes: &[u8]) -> Result<(&'static str, &'static str), String> {
    if bytes.len() < 12 {
        return Err("字体文件为空或已损坏".to_string());
    }
    let magic = &bytes[0..4];
    let lower_ext = ext.to_ascii_lowercase();
    match lower_ext.as_str() {
        "ttf" => {
            if magic == [0x00, 0x01, 0x00, 0x00] || magic == b"true" {
                Ok(("ttf", "truetype"))
            } else {
                Err("不是有效的 TrueType (.ttf) 字体文件".to_string())
            }
        }
        "otf" => {
            if magic == b"OTTO" || magic == [0x00, 0x01, 0x00, 0x00] {
                Ok(("otf", "opentype"))
            } else {
                Err("不是有效的 OpenType (.otf) 字体文件".to_string())
            }
        }
        "woff2" => {
            if magic == b"wOF2" {
                Ok(("woff2", "woff2"))
            } else {
                Err("不是有效的 WOFF2 (.woff2) 字体文件".to_string())
            }
        }
        _ => Err("仅支持导入 .ttf、.otf 或 .woff2 字体文件".to_string()),
    }
}

pub(crate) fn parse_ttf_family_name(bytes: &[u8]) -> Option<String> {
    if bytes.len() < 12 {
        return None;
    }
    let magic = &bytes[0..4];
    if magic != [0x00, 0x01, 0x00, 0x00] && magic != b"OTTO" && magic != b"true" {
        return None;
    }
    let num_tables = u16::from_be_bytes([bytes[4], bytes[5]]) as usize;
    let table_dir_end = 12usize.checked_add(num_tables.checked_mul(16)?)?;
    if table_dir_end > bytes.len() {
        return None;
    }

    let mut name_offset = None;
    let mut name_length = None;
    for index in 0..num_tables {
        let entry = 12 + index * 16;
        if &bytes[entry..entry + 4] == b"name" {
            name_offset = Some(u32::from_be_bytes([
                bytes[entry + 8],
                bytes[entry + 9],
                bytes[entry + 10],
                bytes[entry + 11],
            ]) as usize);
            name_length = Some(u32::from_be_bytes([
                bytes[entry + 12],
                bytes[entry + 13],
                bytes[entry + 14],
                bytes[entry + 15],
            ]) as usize);
            break;
        }
    }

    let offset = name_offset?;
    let length = name_length?;
    let table_end = offset.checked_add(length)?;
    if table_end > bytes.len() || length < 6 {
        return None;
    }
    let table = &bytes[offset..table_end];
    let count = u16::from_be_bytes([table[2], table[3]]) as usize;
    let string_offset = u16::from_be_bytes([table[4], table[5]]) as usize;
    let records_end = 6usize.checked_add(count.checked_mul(12)?)?;
    if records_end > table.len() || string_offset > table.len() {
        return None;
    }

    let mut preferred_windows = None;
    let mut preferred_mac = None;
    let mut family_windows = None;
    let mut family_mac = None;

    for index in 0..count {
        let rec = 6 + index * 12;
        let platform_id = u16::from_be_bytes([table[rec], table[rec + 1]]);
        let name_id = u16::from_be_bytes([table[rec + 6], table[rec + 7]]);
        if name_id != 1 && name_id != 16 {
            continue;
        }
        let str_len = u16::from_be_bytes([table[rec + 8], table[rec + 9]]) as usize;
        let str_off = u16::from_be_bytes([table[rec + 10], table[rec + 11]]) as usize;
        let start = string_offset.checked_add(str_off)?;
        let end = start.checked_add(str_len)?;
        if end > table.len() {
            continue;
        }
        let raw = &table[start..end];
        let decoded = match platform_id {
            3 | 0 => {
                if raw.len() % 2 != 0 {
                    continue;
                }
                let units: Vec<u16> = raw
                    .chunks_exact(2)
                    .map(|pair| u16::from_be_bytes([pair[0], pair[1]]))
                    .collect();
                String::from_utf16(&units).ok()
            }
            1 => Some(String::from_utf8_lossy(raw).into_owned()),
            _ => None,
        };
        let Some(text) = decoded.map(|value| sanitize_family_name(&value)).filter(|value| !value.is_empty()) else {
            continue;
        };
        match (name_id, platform_id) {
            (16, 3 | 0) if preferred_windows.is_none() => preferred_windows = Some(text),
            (16, 1) if preferred_mac.is_none() => preferred_mac = Some(text),
            (1, 3 | 0) if family_windows.is_none() => family_windows = Some(text),
            (1, 1) if family_mac.is_none() => family_mac = Some(text),
            _ => {}
        }
    }

    preferred_windows
        .or(preferred_mac)
        .or(family_windows)
        .or(family_mac)
}

fn sanitize_family_name(raw: &str) -> String {
    raw.chars()
        .filter(|ch| !ch.is_control() && *ch != '"' && *ch != '\'' && *ch != ';' && *ch != '\\')
        .collect::<String>()
        .trim()
        .chars()
        .take(80)
        .collect()
}

fn read_manifest(dir: &Path) -> CustomFontManifest {
    let path = dir.join(MANIFEST_FILE_NAME);
    let Ok(bytes) = fs::read(path) else {
        return CustomFontManifest {
            version: 1,
            fonts: Vec::new(),
        };
    };
    let mut manifest = serde_json::from_slice::<CustomFontManifest>(&bytes).unwrap_or(CustomFontManifest {
        version: 1,
        fonts: Vec::new(),
    });
    manifest
        .fonts
        .retain(|entry| is_valid_font_id(&entry.id) && dir.join(&entry.file_name).is_file());
    manifest
}

fn write_manifest(dir: &Path, manifest: &CustomFontManifest) -> Result<(), String> {
    let payload = serde_json::to_vec_pretty(manifest)
        .map_err(|error| format!("无法序列化字体清单：{error}"))?;
    let target = dir.join(MANIFEST_FILE_NAME);
    let temp = dir.join("manifest.json.tmp");
    fs::write(&temp, payload).map_err(|error| format!("写入字体清单失败：{error}"))?;
    fs::rename(&temp, &target).map_err(|error| format!("保存字体清单失败：{error}"))?;
    Ok(())
}

pub(crate) fn import_custom_font_from_path(dir: &Path, source: &Path) -> Result<CustomFontEntry, String> {
    let metadata = fs::metadata(source).map_err(|error| format!("无法读取字体文件：{error}"))?;
    if metadata.len() == 0 {
        return Err("字体文件为空".to_string());
    }
    if metadata.len() > MAX_CUSTOM_FONT_BYTES {
        return Err("字体文件超过 32 MB 限制".to_string());
    }
    let ext = source
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("");
    let bytes = fs::read(source).map_err(|error| format!("读取字体文件失败：{error}"))?;
    let (canonical_ext, format) = detect_font_format(ext, &bytes)?;

    let stem = source
        .file_stem()
        .and_then(|value| value.to_str())
        .map(sanitize_family_name)
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| "CustomFont".to_string());
    let base_family = parse_ttf_family_name(&bytes).unwrap_or(stem);

    let mut manifest = read_manifest(dir);
    let existing_families: HashSet<String> = manifest
        .fonts
        .iter()
        .map(|entry| entry.family.to_ascii_lowercase())
        .collect();
    let mut family = base_family.clone();
    let mut suffix = 2u32;
    while existing_families.contains(&family.to_ascii_lowercase()) {
        family = format!("{base_family} ({suffix})");
        suffix += 1;
    }

    let now_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis())
        .unwrap_or(0);
    let hash = blake3::hash(&bytes);
    let short_hash = &hash.to_hex()[..10];
    let id = format!("font-{now_ms}-{short_hash}");
    let file_name = format!("{id}.{canonical_ext}");
    fs::write(dir.join(&file_name), &bytes).map_err(|error| format!("保存字体文件失败：{error}"))?;

    let entry = CustomFontEntry {
        id,
        family,
        file_name,
        format: format.to_string(),
        size_bytes: bytes.len() as u64,
    };
    manifest.version = 1;
    manifest.fonts.push(entry.clone());
    write_manifest(dir, &manifest)?;
    Ok(entry)
}

pub(crate) fn delete_custom_font_in_dir(dir: &Path, id: &str) -> Result<bool, String> {
    if !is_valid_font_id(id) {
        return Err("无效的字体标识".to_string());
    }
    let mut manifest = read_manifest(dir);
    let Some(position) = manifest.fonts.iter().position(|entry| entry.id == id) else {
        return Ok(false);
    };
    let removed = manifest.fonts.remove(position);
    let file_path = dir.join(&removed.file_name);
    if file_path.is_file() {
        let _ = fs::remove_file(file_path);
    }
    write_manifest(dir, &manifest)?;
    Ok(true)
}

pub(crate) fn read_custom_font_bytes_in_dir(dir: &Path, id: &str) -> Result<Vec<u8>, String> {
    if !is_valid_font_id(id) {
        return Err("无效的字体标识".to_string());
    }
    let manifest = read_manifest(dir);
    let entry = manifest
        .fonts
        .into_iter()
        .find(|candidate| candidate.id == id)
        .ok_or_else(|| "找不到指定的已导入字体".to_string())?;
    let path = dir.join(entry.file_name);
    fs::read(path).map_err(|error| format!("读取已导入字体失败：{error}"))
}

fn is_safe_single_file_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 160
        && !name.contains('/')
        && !name.contains('\\')
        && !name.contains("..")
        && !name.contains('\0')
        && Path::new(name).file_name().and_then(|v| v.to_str()) == Some(name)
}

pub(crate) fn restore_custom_fonts_in_dir(
    dir: &Path,
    inputs: Vec<RestoreCustomFontInput>,
) -> Result<Vec<CustomFontEntry>, String> {
    if inputs.len() > 64 {
        return Err("自定义字体数量超过限制".to_string());
    }
    let mut validated: Vec<(CustomFontEntry, Vec<u8>)> = Vec::with_capacity(inputs.len());
    let mut seen_ids = HashSet::new();
    let mut total_bytes: u64 = 0;

    for input in inputs {
        if !is_valid_font_id(&input.id) {
            return Err("备份中包含无效的字体标识".to_string());
        }
        if !seen_ids.insert(input.id.clone()) {
            return Err("备份中包含重复的字体标识".to_string());
        }
        if !is_safe_single_file_name(&input.file_name) {
            return Err("备份中包含非法的字体文件名".to_string());
        }
        if input.bytes.is_empty() || input.bytes.len() as u64 > MAX_CUSTOM_FONT_BYTES {
            return Err("字体文件为空或超过 32 MB 限制".to_string());
        }
        total_bytes = total_bytes
            .checked_add(input.bytes.len() as u64)
            .ok_or_else(|| "自定义字体总大小超过限制".to_string())?;
        if total_bytes > 128 * 1024 * 1024 {
            return Err("自定义字体总大小超过 128 MB 限制".to_string());
        }
        let ext = Path::new(&input.file_name)
            .extension()
            .and_then(|value| value.to_str())
            .unwrap_or("");
        let (canonical_ext, detected_format) = detect_font_format(ext, &input.bytes)?;
        if !input.format.is_empty() && input.format != detected_format {
            return Err("字体格式与文件内容不匹配".to_string());
        }
        let family = sanitize_family_name(&input.family);
        if family.is_empty() {
            return Err("备份中包含无效的字体名称".to_string());
        }
        let file_name = format!("{}.{}", input.id, canonical_ext);
        let size_bytes = input.bytes.len() as u64;
        validated.push((
            CustomFontEntry {
                id: input.id,
                family,
                file_name,
                format: detected_format.to_string(),
                size_bytes,
            },
            input.bytes,
        ));
    }

    fs::create_dir_all(dir).map_err(|error| format!("无法创建字体目录：{error}"))?;
    let mut manifest = read_manifest(dir);
    let mut restored = Vec::with_capacity(validated.len());

    for (entry, bytes) in validated {
        let target = dir.join(&entry.file_name);
        let temp = dir.join(format!("{}.tmp", entry.file_name));
        fs::write(&temp, &bytes).map_err(|error| format!("写入字体文件失败：{error}"))?;
        if let Err(error) = fs::rename(&temp, &target) {
            let _ = fs::remove_file(&temp);
            return Err(format!("保存字体文件失败：{error}"));
        }
        if let Some(existing) = manifest.fonts.iter_mut().find(|item| item.id == entry.id) {
            if existing.file_name != entry.file_name {
                let old_path = dir.join(&existing.file_name);
                if old_path.is_file() {
                    let _ = fs::remove_file(old_path);
                }
            }
            *existing = entry.clone();
        } else {
            manifest.fonts.push(entry.clone());
        }
        restored.push(entry);
    }

    manifest.version = 1;
    write_manifest(dir, &manifest)?;
    Ok(restored)
}

#[tauri::command]
pub async fn fonts_restore_custom(
    fonts: Vec<RestoreCustomFontInput>,
) -> Result<Vec<CustomFontEntry>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = fonts_dir()?;
        restore_custom_fonts_in_dir(&dir, fonts)
    })
    .await
    .map_err(|error| format!("恢复字体任务中断：{error}"))?
}

#[tauri::command]
pub async fn fonts_list_system() -> Result<Vec<SystemFontEntry>, String> {
    tauri::async_runtime::spawn_blocking(list_system_fonts)
        .await
        .map_err(|error| format!("系统字体枚举任务中断：{error}"))?
}

#[tauri::command]
pub fn fonts_list_custom() -> Result<Vec<CustomFontEntry>, String> {
    let dir = fonts_dir()?;
    Ok(read_manifest(&dir).fonts)
}

#[tauri::command]
pub async fn fonts_import_custom() -> Result<Option<CustomFontEntry>, String> {
    #[cfg(desktop)]
    {
        let picked = rfd::AsyncFileDialog::new()
            .set_title("选择本地字体文件")
            .add_filter("字体文件", &["ttf", "otf", "woff2"])
            .pick_file()
            .await;
        let Some(file) = picked else {
            return Ok(None);
        };
        let source = file.path().to_path_buf();
        tauri::async_runtime::spawn_blocking(move || {
            let dir = fonts_dir()?;
            import_custom_font_from_path(&dir, &source).map(Some)
        })
        .await
        .map_err(|error| format!("导入字体任务中断：{error}"))?
    }
    #[cfg(not(desktop))]
    {
        Err("移动端暂不支持导入本地字体文件".into())
    }
}

#[tauri::command]
pub fn fonts_read_custom_bytes(id: String) -> Result<Response, String> {
    let dir = fonts_dir()?;
    let bytes = read_custom_font_bytes_in_dir(&dir, &id)?;
    Ok(Response::new(bytes))
}

#[tauri::command]
pub fn fonts_delete_custom(id: String) -> Result<bool, String> {
    let dir = fonts_dir()?;
    delete_custom_font_in_dir(&dir, &id)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("spmusic-fonts-test-{name}-{now}"));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn minimal_ttf_with_name(family: &str) -> Vec<u8> {
        let utf16: Vec<u8> = family
            .encode_utf16()
            .flat_map(|unit| unit.to_be_bytes())
            .collect();
        let mut name_table = Vec::new();
        name_table.extend_from_slice(&0u16.to_be_bytes()); // format 0
        name_table.extend_from_slice(&1u16.to_be_bytes()); // count 1
        name_table.extend_from_slice(&18u16.to_be_bytes()); // stringOffset (6 + 12)
        // NameRecord: platform 3 (Windows), encoding 1, lang 0x0409, nameID 16
        name_table.extend_from_slice(&3u16.to_be_bytes());
        name_table.extend_from_slice(&1u16.to_be_bytes());
        name_table.extend_from_slice(&0x0409u16.to_be_bytes());
        name_table.extend_from_slice(&16u16.to_be_bytes());
        name_table.extend_from_slice(&(utf16.len() as u16).to_be_bytes());
        name_table.extend_from_slice(&0u16.to_be_bytes());
        name_table.extend_from_slice(&utf16);

        let mut font = Vec::new();
        font.extend_from_slice(&[0x00, 0x01, 0x00, 0x00]); // TTF magic
        font.extend_from_slice(&1u16.to_be_bytes()); // numTables
        font.extend_from_slice(&[0u8; 6]); // searchRange/entrySelector/rangeShift
        font.extend_from_slice(b"name");
        font.extend_from_slice(&0u32.to_be_bytes()); // checksum
        font.extend_from_slice(&28u32.to_be_bytes()); // offset (12 + 16)
        font.extend_from_slice(&(name_table.len() as u32).to_be_bytes());
        font.extend_from_slice(&name_table);
        font
    }

    #[test]
    fn parses_fc_list_deduplicates_and_detects_cjk_names() {
        let sample = "\
Noto Sans CJK SC,思源黑体 CN\ten,zh-cn\ten|zh-cn|ja
Noto Sans CJK SC\ten\ten|zh-cn
Liberation Mono\ten\ten
Ubuntu\ten\ten
";
        let list = parse_fc_list_output(sample);
        assert_eq!(list.len(), 3);
        assert_eq!(list[0].family, "Noto Sans CJK SC");
        assert_eq!(list[0].display_name, "思源黑体 CN");
        assert!(list[0].supports_cjk);
        assert_eq!(list[0].category, "sans");
        assert_eq!(
            list.iter().find(|f| f.family == "Liberation Mono").unwrap().category,
            "mono"
        );
    }

    #[test]
    fn parses_windows_registry_fonts_and_strips_style_suffixes() {
        let sample = "\
HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Fonts
    Microsoft YaHei & Microsoft YaHei UI (TrueType)    REG_SZ    msyh.ttc
    Microsoft YaHei Bold & Microsoft YaHei UI Bold (TrueType)    REG_SZ    msyhbd.ttc
    Cascadia Code Regular (TrueType)    REG_SZ    CascadiaCode.ttf
";
        let list = parse_windows_reg_fonts(sample);
        assert!(list.iter().any(|f| f.family == "Microsoft YaHei" && f.supports_cjk));
        assert!(list.iter().any(|f| f.family == "Microsoft YaHei UI" && f.supports_cjk));
        assert!(list.iter().any(|f| f.family == "Cascadia Code" && f.category == "mono"));
        assert_eq!(list.len(), 3);
    }

    #[test]
    fn imports_reads_and_deletes_custom_ttf_font() {
        let dir = temp_dir("store");
        let source = dir.join("LXGW.ttf");
        fs::write(&source, minimal_ttf_with_name("LXGW WenKai")).unwrap();

        let imported = import_custom_font_from_path(&dir, &source).unwrap();
        assert_eq!(imported.family, "LXGW WenKai");
        assert_eq!(imported.format, "truetype");
        assert_eq!(read_manifest(&dir).fonts.len(), 1);

        let bytes = read_custom_font_bytes_in_dir(&dir, &imported.id).unwrap();
        assert_eq!(&bytes[0..4], &[0x00, 0x01, 0x00, 0x00]);

        assert!(delete_custom_font_in_dir(&dir, &imported.id).unwrap());
        assert!(read_manifest(&dir).fonts.is_empty());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn restores_custom_fonts_and_rejects_invalid_inputs_without_mutating_manifest() {
        let dir = temp_dir("restore");
        let original = minimal_ttf_with_name("Original Font");
        let restored = restore_custom_fonts_in_dir(
            &dir,
            vec![RestoreCustomFontInput {
                id: "font-123-abc".into(),
                family: "Original Font".into(),
                file_name: "font-123-abc.ttf".into(),
                format: "truetype".into(),
                bytes: original.clone(),
            }],
        )
        .unwrap();
        assert_eq!(restored.len(), 1);
        assert_eq!(read_custom_font_bytes_in_dir(&dir, "font-123-abc").unwrap(), original);

        // Overwrite same ID with updated family name.
        let updated = minimal_ttf_with_name("Updated Font");
        restore_custom_fonts_in_dir(
            &dir,
            vec![RestoreCustomFontInput {
                id: "font-123-abc".into(),
                family: "Updated Font".into(),
                file_name: "font-123-abc.ttf".into(),
                format: "truetype".into(),
                bytes: updated,
            }],
        )
        .unwrap();
        let manifest = read_manifest(&dir);
        assert_eq!(manifest.fonts.len(), 1);
        assert_eq!(manifest.fonts[0].family, "Updated Font");

        // Path traversal and invalid magic must fail before writing anything.
        assert!(restore_custom_fonts_in_dir(
            &dir,
            vec![RestoreCustomFontInput {
                id: "font-bad".into(),
                family: "Bad".into(),
                file_name: "../evil.ttf".into(),
                format: "truetype".into(),
                bytes: original.clone(),
            }],
        )
        .is_err());
        assert!(restore_custom_fonts_in_dir(
            &dir,
            vec![RestoreCustomFontInput {
                id: "font-bad2".into(),
                family: "Bad2".into(),
                file_name: "font-bad2.ttf".into(),
                format: "truetype".into(),
                bytes: b"not a font file at all".to_vec(),
            }],
        )
        .is_err());
        assert_eq!(read_manifest(&dir).fonts.len(), 1);
        let _ = fs::remove_dir_all(dir);
    }
}
