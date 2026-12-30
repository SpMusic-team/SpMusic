//! 酷我音乐 `.kwm` 容器解密（支持 v1 32B 循环密钥，无加密文件直通）。

use std::{
    fs::File,
    io::{self, Read},
};

use super::{
    invalid_data, sniff_audio_extension, Cipher, DecryptedAudio, DecryptedReader,
};

const MAGIC_1: &[u8; 16] = b"yeelion-kuwo-tme";
const MAGIC_2: &[u8; 16] = b"yeelion-kuwo\0\0\0\0";
const KEY_PREDEFINED: &[u8; 32] = b"MoOtOiTvINGwd2E6n0E1i7L5t2IoOoNk";
const HEADER_LEN: usize = 0x400;

pub(crate) struct KwmCipher {
    mask: [u8; 32],
}

impl KwmCipher {
    pub(super) fn from_key_bytes(key_bytes: &[u8; 8]) -> Self {
        let key_int = u64::from_le_bytes(*key_bytes);
        let key_str = key_int.to_string();
        let raw = key_str.as_bytes();
        let mut mask = [0u8; 32];
        for (i, slot) in mask.iter_mut().enumerate() {
            let k = if raw.is_empty() { 0 } else { raw[i % raw.len()] };
            *slot = KEY_PREDEFINED[i] ^ k;
        }
        Self { mask }
    }

    #[inline]
    pub(crate) fn decrypt(&self, offset: u64, buf: &mut [u8]) {
        for (i, byte) in buf.iter_mut().enumerate() {
            *byte ^= self.mask[((offset.wrapping_add(i as u64)) & 0x1f) as usize];
        }
    }
}

pub(super) fn open(mut file: File, file_len: u64) -> io::Result<DecryptedAudio> {
    let mut header = [0u8; 64];
    if file_len < HEADER_LEN as u64 {
        let read_len = (file_len as usize).min(header.len());
        file.read_exact(&mut header[..read_len])?;
        if let Some(ext) = sniff_audio_extension(&header[..read_len]) {
            let reader = DecryptedReader::new(file, Cipher::Identity, 0, file_len)?;
            return Ok(DecryptedAudio {
                reader,
                inner_extension: Some(ext.to_owned()),
                fallback_meta: None,
            });
        }
        return Err(invalid_data("KWM 文件过短"));
    }

    file.read_exact(&mut header)?;
    let magic = &header[..16];
    if magic != MAGIC_1 && magic != MAGIC_2 {
        if let Some(ext) = sniff_audio_extension(&header) {
            let reader = DecryptedReader::new(file, Cipher::Identity, 0, file_len)?;
            return Ok(DecryptedAudio {
                reader,
                inner_extension: Some(ext.to_owned()),
                fallback_meta: None,
            });
        }
        return Err(invalid_data("KWM 文件头魔数不匹配"));
    }

    let mut key_bytes = [0u8; 8];
    key_bytes.copy_from_slice(&header[0x18..0x20]);
    let cipher = KwmCipher::from_key_bytes(&key_bytes);
    let inner_extension = parse_format_extension(&header[0x30..0x38]);

    let data_offset = HEADER_LEN as u64;
    let data_len = file_len - data_offset;
    let reader = DecryptedReader::new(file, Cipher::Kwm(cipher), data_offset, data_len)?;
    Ok(DecryptedAudio {
        reader,
        inner_extension,
        fallback_meta: None,
    })
}

pub(super) fn parse_format_extension(field: &[u8]) -> Option<String> {
    let trimmed = field
        .iter()
        .copied()
        .take_while(|&b| b != 0)
        .collect::<Vec<_>>();
    let text = std::str::from_utf8(&trimmed).ok()?;
    let idx = text.find(|c: char| !c.is_ascii_digit())?;
    let mut ext = text[idx..].trim().to_ascii_lowercase();
    if let Some(stripped) = ext.strip_prefix("kbps") {
        ext = stripped.to_owned();
    } else if let Some(stripped) = ext.strip_prefix('k') {
        ext = stripped.to_owned();
    }
    match ext.as_str() {
        "mp3" | "flac" | "wav" | "ogg" | "m4a" | "aac" | "opus" | "ape" | "wma" => Some(ext),
        _ => None,
    }
}
