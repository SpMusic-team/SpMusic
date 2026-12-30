//! 透明只读加密音频容器解密层。
//!
//! 仅在内存中按逻辑音频偏移实时解密，绝不修改原始文件，也不产生明文磁盘副本。
//! 所有受支持的容器均支持 O(1) 随机寻址（`Read + Seek + symphonia::core::io::MediaSource`），
//! 并通过 `OpenOptions` 按需跳过元数据或封面解析以降低播放冷启动延迟。

use std::{
    fs::File,
    io::{self, ErrorKind, Read, Seek, SeekFrom},
    path::Path,
};

mod kgm;
mod kwm;
mod ncm;
mod qmc;
mod reader;
mod tm;
mod ximalaya;
mod xm;

#[cfg(test)]
mod tests;

pub(crate) use reader::{Cipher, DecryptedReader};

/// 受支持的加密音频容器扩展名（小写、不含前导点）。
pub(crate) const ENCRYPTED_AUDIO_EXTENSIONS: &[&str] = &[
    // NetEase Cloud Music
    "ncm",
    // QQ Music QMCv1 / QMCv2 / Moo Music / Weiyun
    "qmc0", "qmc2", "qmc3", "qmc4", "qmc6", "qmc8", "qmcflac", "qmcogg", "tkm", "mflac",
    "mflac0", "mflac1", "mflaca", "mflach", "mflacl", "mflacm", "mgg", "mgg0", "mgg1", "mgga",
    "mggh", "mggl", "mggm", "mmp4", "bkcmp3", "bkcm4a", "bkcflac", "bkcwav", "bkcape", "bkcogg",
    "bkcwma", "666c6163", "6d7033", "6f6767", "6d3461", "776176",
    // QQ Music iOS TM variants
    "tm0", "tm2", "tm3", "tm6",
    // Kuwo Music
    "kwm",
    // Kugou / Viper Music
    "kgm", "kgma", "vpr",
    // Xiami Music
    "xm",
    // Ximalaya Android
    "x2m", "x3m",
];

pub(crate) const READ_ONLY_ENCRYPTED_ERROR: &str =
    "加密音频格式仅支持只读播放，不支持修改内嵌标签或写入歌词";

/// 控制打开加密容器时解析的头信息粒度，避免播放/时长路径做无用解析。
#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct OpenOptions {
    pub(crate) read_meta: bool,
    pub(crate) read_cover: bool,
}

impl OpenOptions {
    /// 播放与时长探测：跳过元数据 JSON 与封面字节读取。
    pub(crate) const fn playback() -> Self {
        Self {
            read_meta: false,
            read_cover: false,
        }
    }

    /// 播放列表摘要：按需解析容器文本元数据，跳过封面字节读取。
    pub(crate) const fn summary() -> Self {
        Self {
            read_meta: true,
            read_cover: false,
        }
    }

    /// 完整详情与封面读取。
    pub(crate) const fn full() -> Self {
        Self {
            read_meta: true,
            read_cover: true,
        }
    }
}

/// 加密容器外层携带的回退元数据（例如 NCM JSON 元数据与内嵌封面）。
#[derive(Debug, Clone, Default)]
pub(crate) struct ContainerMetadata {
    pub(crate) title: Option<String>,
    pub(crate) artist: Option<String>,
    pub(crate) album: Option<String>,
    pub(crate) format: Option<String>,
    pub(crate) bitrate_kbps: Option<u32>,
    pub(crate) duration_ms: Option<u64>,
    pub(crate) cover_bytes: Option<Vec<u8>>,
    pub(crate) cover_mime: Option<String>,
}

pub(crate) struct DecryptedAudio {
    pub(crate) reader: DecryptedReader,
    pub(crate) inner_extension: Option<String>,
    pub(crate) fallback_meta: Option<ContainerMetadata>,
}

pub(crate) fn is_encrypted_audio_extension(path: &Path) -> bool {
    normalized_extension(path)
        .is_some_and(|ext| ENCRYPTED_AUDIO_EXTENSIONS.contains(&ext.as_str()))
}

/// 按扩展名与魔数打开加密音频的透明解密流。
/// 普通明文音频直接返回 `Ok(None)`，保持零额外开销。
pub(crate) fn open_decrypted_audio(
    path: &Path,
    options: OpenOptions,
) -> io::Result<Option<DecryptedAudio>> {
    let Some(ext) = normalized_extension(path) else {
        return Ok(None);
    };
    if !ENCRYPTED_AUDIO_EXTENSIONS.contains(&ext.as_str()) {
        return Ok(None);
    }

    let mut file = File::open(path)?;
    let file_len = file.metadata()?.len();

    let opened = match ext.as_str() {
        "ncm" => ncm::open(file, file_len, options)?,
        "kwm" => kwm::open(file, file_len)?,
        "kgm" | "kgma" | "vpr" => kgm::open(file, file_len)?,
        "xm" => open_xm_or_ximalaya(&mut file, file_len).and_then(|res| match res {
            XmKind::Xiami => xm::open(file, file_len),
            XmKind::Ximalaya => ximalaya::open(file, file_len),
        })?,
        "x2m" | "x3m" => ximalaya::open(file, file_len)?,
        "tm0" | "tm2" | "tm3" | "tm6" => tm::open(file, file_len)?,
        _ => qmc::open(file, file_len, &ext)?,
    };

    Ok(Some(finalize_audio(opened)?))
}

enum XmKind {
    Xiami,
    Ximalaya,
}

fn open_xm_or_ximalaya(file: &mut File, file_len: u64) -> io::Result<XmKind> {
    if file_len >= 12 {
        let mut magic = [0u8; 12];
        file.read_exact(&mut magic)?;
        file.seek(SeekFrom::Start(0))?;
        if &magic[..4] == b"ifmt" && &magic[8..12] == &[0xfe, 0xfe, 0xfe, 0xfe] {
            return Ok(XmKind::Xiami);
        }
    }
    Ok(XmKind::Ximalaya)
}

fn finalize_audio(mut audio: DecryptedAudio) -> io::Result<DecryptedAudio> {
    if audio.inner_extension.is_none() {
        let mut probe = [0u8; 64];
        let n = audio.reader.read(&mut probe)?;
        audio.reader.seek(SeekFrom::Start(0))?;
        audio.inner_extension = sniff_audio_extension(&probe[..n]).map(str::to_owned);
    }
    Ok(audio)
}

fn normalized_extension(path: &Path) -> Option<String> {
    path.extension()
        .and_then(|ext| ext.to_str())
        .map(str::to_ascii_lowercase)
}

/// 根据解密后音频头部字节嗅探真实容器格式扩展名（不含前导点）。
pub(crate) fn sniff_audio_extension(header: &[u8]) -> Option<&'static str> {
    if header.len() < 4 {
        return None;
    }
    if header.starts_with(b"fLaC") {
        return Some("flac");
    }
    if header.starts_with(b"ID3") {
        return Some("mp3");
    }
    if header.starts_with(b"OggS") {
        return Some("ogg");
    }
    if header.len() >= 12 && header.starts_with(b"RIFF") && &header[8..12] == b"WAVE" {
        return Some("wav");
    }
    if header.len() >= 8 && &header[4..8] == b"ftyp" {
        return Some("m4a");
    }
    if header.len() >= 12
        && header.starts_with(b"FORM")
        && (&header[8..12] == b"AIFF" || &header[8..12] == b"AIFC")
    {
        return Some("aiff");
    }
    if header.starts_with(b"caff") {
        return Some("caf");
    }
    if header.starts_with(&[0x1a, 0x45, 0xdf, 0xa3]) {
        return Some("mka");
    }
    // MPEG-1/2/2.5 Audio (MP3) 帧同步 vs ADTS AAC 帧同步
    if header[0] == 0xff {
        let layer = (header[1] >> 1) & 0b11;
        if header[1] & 0xf6 == 0xf0 && layer == 0 {
            return Some("aac");
        }
        if header[1] & 0xe0 == 0xe0 && layer != 0 {
            return Some("mp3");
        }
    }
    if header.starts_with(b"MAC ") {
        return Some("ape");
    }
    if header.starts_with(b"wvpk") {
        return Some("wv");
    }
    if header.len() >= 16
        && header[..16]
            == [
                0x30, 0x26, 0xb2, 0x75, 0x8e, 0x66, 0xcf, 0x11, 0xa6, 0xd9, 0x00, 0xaa, 0x00, 0x62,
                0xce, 0x6c,
            ]
    {
        return Some("wma");
    }
    None
}

/// 根据图片头部魔数识别 MIME 类型。
pub(crate) fn sniff_image_mime(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        Some("image/jpeg")
    } else if bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a]) {
        Some("image/png")
    } else if bytes.len() >= 12 && bytes.starts_with(b"RIFF") && &bytes[8..12] == b"WEBP" {
        Some("image/webp")
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        Some("image/gif")
    } else if bytes.starts_with(b"BM") {
        Some("image/bmp")
    } else {
        None
    }
}

pub(crate) fn invalid_data(message: impl Into<String>) -> io::Error {
    io::Error::new(ErrorKind::InvalidData, message.into())
}

pub(crate) fn unsupported(message: impl Into<String>) -> io::Error {
    io::Error::new(ErrorKind::Unsupported, message.into())
}
