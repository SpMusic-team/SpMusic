//! QQ 音乐 iOS `.tm0` / `.tm2` / `.tm3` / `.tm6` 容器解密。
//!
//! 相对于直接照搬固定 `0x20` 长度的 `ftyp` 替换，本实现会校验紧随 `ftyp`
//! 之后的 ISO BMFF box 边界，自动兼容 `0x18`/`0x1c`/`0x20`/`0x24` 等不同长度的 M4A 文件头。

use std::{
    fs::File,
    io::{self, Read},
};

use super::{invalid_data, sniff_audio_extension, Cipher, DecryptedAudio, DecryptedReader};

const QQMU_MAGIC: [u8; 4] = *b"QQMU";
const DEFAULT_FTYP_SIZE: usize = 0x20;
const KNOWN_FOLLOWING_BOXES: [&[u8; 4]; 8] = [
    b"moov", b"free", b"mdat", b"wide", b"skip", b"uuid", b"meta", b"pnot",
];

fn detect_ftyp_size(header: &[u8], file_len: u64) -> usize {
    let is_valid_at = |size: usize| -> bool {
        if size + 8 > header.len() || (size as u64) + 8 > file_len {
            return false;
        }
        let kind = &header[size + 4..size + 8];
        if !KNOWN_FOLLOWING_BOXES.iter().any(|known| known.as_slice() == kind) {
            return false;
        }
        let box_size = u32::from_be_bytes([
            header[size],
            header[size + 1],
            header[size + 2],
            header[size + 3],
        ]) as u64;
        box_size == 0
            || box_size == 1
            || (box_size >= 8 && (size as u64).saturating_add(box_size) <= file_len)
    };

    if is_valid_at(DEFAULT_FTYP_SIZE) {
        return DEFAULT_FTYP_SIZE;
    }
    for candidate in (0x10..=header.len().saturating_sub(8)).step_by(4) {
        if is_valid_at(candidate) {
            return candidate;
        }
    }
    DEFAULT_FTYP_SIZE
}

pub(super) fn open(mut file: File, file_len: u64) -> io::Result<DecryptedAudio> {
    if file_len < 8 {
        return Err(invalid_data("TM 文件过短"));
    }
    let mut header = [0u8; 128];
    let read_len = (file_len as usize).min(header.len());
    file.read_exact(&mut header[..read_len])?;

    if header[..4] == QQMU_MAGIC {
        let ftyp_size = detect_ftyp_size(&header[..read_len], file_len);
        let mut replacement = [0u8; 8];
        replacement[..4].copy_from_slice(&(ftyp_size as u32).to_be_bytes());
        replacement[4..8].copy_from_slice(b"ftyp");
        let reader = DecryptedReader::new(
            file,
            Cipher::HeaderOverride(Box::new(replacement)),
            0,
            file_len,
        )?;
        return Ok(DecryptedAudio {
            reader,
            inner_extension: Some("m4a".to_owned()),
            fallback_meta: None,
        });
    }

    if let Some(ext) = sniff_audio_extension(&header[..read_len]) {
        let reader = DecryptedReader::new(file, Cipher::Identity, 0, file_len)?;
        return Ok(DecryptedAudio {
            reader,
            inner_extension: Some(ext.to_owned()),
            fallback_meta: None,
        });
    }

    Err(invalid_data("TM 文件头无效"))
}
