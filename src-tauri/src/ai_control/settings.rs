use std::{
    fs::{self, OpenOptions},
    io::Write,
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};

use crate::ai_control::protocol::RpcError;

pub const DEFAULT_HTTP_PORT: u16 = 19268;
pub const MIN_HTTP_PORT: u16 = 1024;
pub const MAX_HTTP_PORT: u16 = 65535;
pub const SETTINGS_FILE_NAME: &str = "ai-control-settings.json";
pub const TOKEN_FILE_NAME: &str = "ai-control-token";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiControlPermissions {
    // 读取与查询
    #[serde(default = "default_true")]
    pub read_status: bool,
    #[serde(default = "default_true")]
    pub read_library: bool,
    #[serde(default = "default_true")]
    pub read_details: bool,
    // 播放与音效控制
    #[serde(default = "default_true")]
    pub control_playback: bool,
    #[serde(default = "default_true")]
    pub control_queue: bool,
    #[serde(default = "default_true")]
    pub control_equalizer: bool,
    #[serde(default = "default_true")]
    pub control_window: bool,
    // 媒体库整理与偏好
    #[serde(default = "default_true")]
    pub write_ratings: bool,
    #[serde(default = "default_true")]
    pub manage_playlists: bool,
    #[serde(default)]
    pub manage_folders: bool,
    // 高风险文件写入（默认全部关闭）
    #[serde(default)]
    pub write_tags: bool,
    #[serde(default)]
    pub embed_lyrics: bool,
    #[serde(default)]
    pub delete_files: bool,
}

fn default_true() -> bool {
    true
}

fn default_port() -> u16 {
    DEFAULT_HTTP_PORT
}

impl Default for AiControlPermissions {
    fn default() -> Self {
        Self {
            read_status: true,
            read_library: true,
            read_details: true,
            control_playback: true,
            control_queue: true,
            control_equalizer: true,
            control_window: true,
            write_ratings: true,
            manage_playlists: true,
            manage_folders: false,
            write_tags: false,
            embed_lyrics: false,
            delete_files: false,
        }
    }
}

impl AiControlPermissions {
    pub fn is_enabled(&self, key: PermissionKey) -> bool {
        match key {
            PermissionKey::ReadStatus => self.read_status,
            PermissionKey::ReadLibrary => self.read_library,
            PermissionKey::ReadDetails => self.read_details,
            PermissionKey::ControlPlayback => self.control_playback,
            PermissionKey::ControlQueue => self.control_queue,
            PermissionKey::ControlEqualizer => self.control_equalizer,
            PermissionKey::ControlWindow => self.control_window,
            PermissionKey::WriteRatings => self.write_ratings,
            PermissionKey::ManagePlaylists => self.manage_playlists,
            PermissionKey::ManageFolders => self.manage_folders,
            PermissionKey::WriteTags => self.write_tags,
            PermissionKey::EmbedLyrics => self.embed_lyrics,
            PermissionKey::DeleteFiles => self.delete_files,
        }
    }

    pub fn enabled_count(&self) -> usize {
        PermissionKey::ALL
            .iter()
            .filter(|key| self.is_enabled(**key))
            .count()
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiControlSettings {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default = "default_true")]
    pub cli_and_stdio_enabled: bool,
    #[serde(default)]
    pub http_mcp_enabled: bool,
    #[serde(default = "default_port")]
    pub http_port: u16,
    #[serde(default = "default_true")]
    pub auto_launch_app: bool,
    #[serde(default = "default_true")]
    pub require_auth_token: bool,
    #[serde(default)]
    pub permissions: AiControlPermissions,
}

impl Default for AiControlSettings {
    fn default() -> Self {
        Self {
            enabled: false,
            cli_and_stdio_enabled: true,
            http_mcp_enabled: false,
            http_port: DEFAULT_HTTP_PORT,
            auto_launch_app: true,
            require_auth_token: true,
            permissions: AiControlPermissions::default(),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PermissionKey {
    ReadStatus,
    ReadLibrary,
    ReadDetails,
    ControlPlayback,
    ControlQueue,
    ControlEqualizer,
    ControlWindow,
    WriteRatings,
    ManagePlaylists,
    ManageFolders,
    WriteTags,
    EmbedLyrics,
    DeleteFiles,
}

impl PermissionKey {
    pub const ALL: [Self; 13] = [
        Self::ReadStatus,
        Self::ReadLibrary,
        Self::ReadDetails,
        Self::ControlPlayback,
        Self::ControlQueue,
        Self::ControlEqualizer,
        Self::ControlWindow,
        Self::WriteRatings,
        Self::ManagePlaylists,
        Self::ManageFolders,
        Self::WriteTags,
        Self::EmbedLyrics,
        Self::DeleteFiles,
    ];

    pub fn label(self) -> &'static str {
        match self {
            Self::ReadStatus => "读取播放状态",
            Self::ReadLibrary => "搜索与浏览媒体库",
            Self::ReadDetails => "读取歌词与音频详情",
            Self::ControlPlayback => "播放控制",
            Self::ControlQueue => "管理播放队列与模式",
            Self::ControlEqualizer => "调整均衡器与音效",
            Self::ControlWindow => "窗口与桌面歌词控制",
            Self::WriteRatings => "修改评分与赞踩",
            Self::ManagePlaylists => "管理歌单与网络流",
            Self::ManageFolders => "管理音乐文件夹与扫描",
            Self::WriteTags => "修改音频文件标签",
            Self::EmbedLyrics => "内嵌歌词到音频文件",
            Self::DeleteFiles => "删除本地音乐文件",
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::ReadStatus => "readStatus",
            Self::ReadLibrary => "readLibrary",
            Self::ReadDetails => "readDetails",
            Self::ControlPlayback => "controlPlayback",
            Self::ControlQueue => "controlQueue",
            Self::ControlEqualizer => "controlEqualizer",
            Self::ControlWindow => "controlWindow",
            Self::WriteRatings => "writeRatings",
            Self::ManagePlaylists => "managePlaylists",
            Self::ManageFolders => "manageFolders",
            Self::WriteTags => "writeTags",
            Self::EmbedLyrics => "embedLyrics",
            Self::DeleteFiles => "deleteFiles",
        }
    }
}

pub fn permission_for_action(action: &str) -> Option<PermissionKey> {
    match action {
        "capabilities.get" => None,
        "status.get" => Some(PermissionKey::ReadStatus),
        "library.search"
        | "library.tracks"
        | "library.folders.list"
        | "library.playlists.list"
        | "library.streams.list"
        | "queue.get" => Some(PermissionKey::ReadLibrary),
        "track.info" | "track.lyrics" | "track.analyze" | "equalizer.get" => {
            Some(PermissionKey::ReadDetails)
        }
        "playback.play"
        | "playback.pause"
        | "playback.toggle"
        | "playback.stop"
        | "playback.next"
        | "playback.previous"
        | "playback.seek"
        | "playback.volume"
        | "queue.play_track"
        | "library.playlists.play" => Some(PermissionKey::ControlPlayback),
        "queue.add" | "queue.clear" | "queue.mode" => Some(PermissionKey::ControlQueue),
        "equalizer.set" => Some(PermissionKey::ControlEqualizer),
        "window.control" => Some(PermissionKey::ControlWindow),
        "track.rating.set" => Some(PermissionKey::WriteRatings),
        "library.playlists.add_tracks"
        | "library.playlists.delete"
        | "library.streams.add"
        | "library.streams.remove" => Some(PermissionKey::ManagePlaylists),
        "library.folders.add" | "library.folders.scan" => Some(PermissionKey::ManageFolders),
        "track.tags.save" => Some(PermissionKey::WriteTags),
        "track.lyrics.embed" => Some(PermissionKey::EmbedLyrics),
        "library.tracks.delete" => Some(PermissionKey::DeleteFiles),
        _ => None,
    }
}

impl AiControlSettings {
    pub fn validate(&self) -> Result<(), String> {
        if self.http_port < MIN_HTTP_PORT {
            return Err(format!(
                "本地服务端口必须在 {MIN_HTTP_PORT} 到 {MAX_HTTP_PORT} 之间"
            ));
        }
        Ok(())
    }

    pub fn should_run_server(&self) -> bool {
        self.enabled && (self.cli_and_stdio_enabled || self.http_mcp_enabled)
    }

    pub fn check_action(&self, action: &str) -> Result<Option<PermissionKey>, RpcError> {
        if !self.enabled {
            return Err(RpcError::new(
                "AI_CONTROL_DISABLED",
                "「接入 AI 操作」总开关未开启，请在设置 → 行为 → 接入 AI 操作中启用",
            ));
        }
        let Some(permission) = permission_for_action(action) else {
            if action == "capabilities.get" {
                return Ok(None);
            }
            return Err(RpcError::new(
                "UNKNOWN_ACTION",
                format!("未知的操作：{action}"),
            ));
        };
        if !self.permissions.is_enabled(permission) {
            return Err(RpcError::new(
                "PERMISSION_DISABLED",
                format!(
                    "权限「{}」未开启，请在设置 → 行为 → 接入 AI 操作中允许",
                    permission.label()
                ),
            ));
        }
        Ok(Some(permission))
    }
}

pub fn settings_path(config_dir: &Path) -> PathBuf {
    config_dir.join(SETTINGS_FILE_NAME)
}

pub fn token_path(config_dir: &Path) -> PathBuf {
    config_dir.join(TOKEN_FILE_NAME)
}

pub fn load_settings(config_dir: &Path) -> AiControlSettings {
    let path = settings_path(config_dir);
    let Ok(raw) = fs::read_to_string(&path) else {
        return AiControlSettings::default();
    };
    let Ok(settings) = serde_json::from_str::<AiControlSettings>(&raw) else {
        tracing::warn!(
            operation = "ai_control.settings.load",
            path = %path.display(),
            "failed to parse AI control settings; falling back to defaults"
        );
        return AiControlSettings::default();
    };
    if settings.validate().is_err() {
        return AiControlSettings {
            http_port: DEFAULT_HTTP_PORT,
            ..settings
        };
    }
    settings
}

pub fn save_settings(config_dir: &Path, settings: &AiControlSettings) -> Result<(), String> {
    settings.validate()?;
    let bytes = serde_json::to_vec_pretty(settings)
        .map_err(|error| format!("序列化 AI 操作设置失败：{error}"))?;
    atomic_write(&settings_path(config_dir), &bytes, false)
        .map_err(|error| format!("保存 AI 操作设置失败：{error}"))
}

pub fn generate_token() -> String {
    let mut hasher = blake3::Hasher::new();
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_nanos())
        .unwrap_or(0);
    hasher.update(&nanos.to_le_bytes());
    hasher.update(&std::process::id().to_le_bytes());
    let mut os_entropy = [0u8; 32];
    if fill_os_random(&mut os_entropy) {
        hasher.update(&os_entropy);
    } else {
        let addr = &os_entropy as *const _ as usize;
        hasher.update(&addr.to_le_bytes());
        static COUNTER: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
        hasher.update(
            &COUNTER
                .fetch_add(1, std::sync::atomic::Ordering::Relaxed)
                .to_le_bytes(),
        );
    }
    hasher.finalize().to_hex().to_string()
}

#[cfg(unix)]
fn fill_os_random(buf: &mut [u8]) -> bool {
    use std::io::Read;
    fs::File::open("/dev/urandom")
        .and_then(|mut file| file.read_exact(buf))
        .is_ok()
}

#[cfg(windows)]
fn fill_os_random(buf: &mut [u8]) -> bool {
    use std::collections::hash_map::RandomState;
    use std::hash::{BuildHasher, Hasher};
    // Combine multiple SipHash RandomState seeds (backed by OS CSPRNG in std)
    for chunk in buf.chunks_mut(8) {
        let value = RandomState::new().build_hasher().finish().to_le_bytes();
        let len = chunk.len();
        chunk.copy_from_slice(&value[..len]);
    }
    true
}

#[cfg(not(any(unix, windows)))]
fn fill_os_random(_buf: &mut [u8]) -> bool {
    false
}

pub fn load_or_create_token(config_dir: &Path) -> Result<String, String> {
    let path = token_path(config_dir);
    if let Ok(existing) = fs::read_to_string(&path) {
        let trimmed = existing.trim();
        if is_valid_token(trimmed) {
            return Ok(trimmed.to_string());
        }
    }
    regenerate_token(config_dir)
}

pub fn regenerate_token(config_dir: &Path) -> Result<String, String> {
    let token = generate_token();
    atomic_write(&token_path(config_dir), token.as_bytes(), true)
        .map_err(|error| format!("保存 AI 访问令牌失败：{error}"))?;
    Ok(token)
}

pub fn is_valid_token(token: &str) -> bool {
    token.len() >= 32 && token.bytes().all(|byte| byte.is_ascii_alphanumeric())
}

pub fn mask_token(token: &str) -> String {
    if token.len() <= 10 {
        return "••••".to_string();
    }
    format!("{}••••{}", &token[..6], &token[token.len() - 4..])
}

pub fn constant_time_eq(left: &str, right: &str) -> bool {
    let a = left.as_bytes();
    let b = right.as_bytes();
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

pub fn atomic_write(path: &Path, bytes: &[u8], secret: bool) -> std::io::Result<()> {
    let parent = path
        .parent()
        .ok_or_else(|| std::io::Error::new(std::io::ErrorKind::InvalidInput, "missing parent"))?;
    fs::create_dir_all(parent)?;
    let tmp = parent.join(format!(
        ".{}.{}.tmp",
        path.file_name()
            .and_then(|name| name.to_str())
            .unwrap_or("ai-control"),
        std::process::id()
    ));
    let mut options = OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    if secret {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let _ = secret;
    let mut file = options.open(&tmp)?;
    file.write_all(bytes)?;
    file.sync_all()?;
    drop(file);
    #[cfg(windows)]
    if path.exists() {
        let _ = fs::remove_file(path);
    }
    fs::rename(&tmp, path)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "spmusic-ai-settings-{name}-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn defaults_keep_master_and_high_risk_permissions_off() {
        let settings = AiControlSettings::default();
        assert!(!settings.enabled);
        assert!(settings.cli_and_stdio_enabled);
        assert!(!settings.http_mcp_enabled);
        assert_eq!(settings.http_port, DEFAULT_HTTP_PORT);
        assert!(settings.permissions.read_status);
        assert!(settings.permissions.control_playback);
        assert!(!settings.permissions.manage_folders);
        assert!(!settings.permissions.write_tags);
        assert!(!settings.permissions.embed_lyrics);
        assert!(!settings.permissions.delete_files);
    }

    #[test]
    fn permission_matrix_blocks_disabled_master_and_sub_items() {
        let mut settings = AiControlSettings::default();
        assert_eq!(
            settings.check_action("status.get").unwrap_err().code,
            "AI_CONTROL_DISABLED"
        );
        settings.enabled = true;
        assert!(settings.check_action("capabilities.get").is_ok());
        assert_eq!(
            settings.check_action("status.get").unwrap(),
            Some(PermissionKey::ReadStatus)
        );
        assert_eq!(
            settings.check_action("library.tracks.delete").unwrap_err().code,
            "PERMISSION_DISABLED"
        );
        assert_eq!(
            settings.check_action("track.tags.save").unwrap_err().code,
            "PERMISSION_DISABLED"
        );
        assert_eq!(
            settings.check_action("track.lyrics.embed").unwrap_err().code,
            "PERMISSION_DISABLED"
        );
        settings.permissions.delete_files = true;
        assert_eq!(
            settings.check_action("library.tracks.delete").unwrap(),
            Some(PermissionKey::DeleteFiles)
        );
    }

    #[test]
    fn persists_settings_and_token_atomically() {
        let dir = temp_dir("persist");
        let mut settings = AiControlSettings::default();
        settings.enabled = true;
        settings.http_mcp_enabled = true;
        settings.http_port = 19500;
        save_settings(&dir, &settings).unwrap();
        let loaded = load_settings(&dir);
        assert_eq!(loaded, settings);

        let token = load_or_create_token(&dir).unwrap();
        assert_eq!(token.len(), 64);
        assert_eq!(load_or_create_token(&dir).unwrap(), token);
        let regenerated = regenerate_token(&dir).unwrap();
        assert_ne!(regenerated, token);
        assert!(constant_time_eq(&regenerated, &regenerated));
        assert!(!constant_time_eq(&regenerated, &token));
        let _ = fs::remove_dir_all(&dir);
    }
}
