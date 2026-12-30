//! 喜马拉雅 `.x2m` / `.x3m` 容器解密（预解密前 1024 字节头，其余零开销直通）。

use std::{
    fs::File,
    io::{self, Read},
    sync::OnceLock,
};

use super::{invalid_data, sniff_audio_extension, Cipher, DecryptedAudio, DecryptedReader};

const HEADER_SIZE: usize = 1024;
const X2M_KEY: [u8; 4] = *b"xmly";
const X3M_KEY: [u8; 32] = *b"3989d111aad5613940f4fc44b639b292";

const X2M_TABLE_BYTES: &[u8; HEADER_SIZE * 2] = include_bytes!("x2m_scramble_table.bin");
const X3M_TABLE_BYTES: &[u8; HEADER_SIZE * 2] = include_bytes!("x3m_scramble_table.bin");

fn parse_table(raw: &[u8; HEADER_SIZE * 2]) -> [u16; HEADER_SIZE] {
    let mut table = [0u16; HEADER_SIZE];
    for (i, slot) in table.iter_mut().enumerate() {
        *slot = u16::from_le_bytes([raw[i * 2], raw[i * 2 + 1]]);
    }
    table
}

fn x2m_table() -> &'static [u16; HEADER_SIZE] {
    static TABLE: OnceLock<[u16; HEADER_SIZE]> = OnceLock::new();
    TABLE.get_or_init(|| parse_table(X2M_TABLE_BYTES))
}

fn x3m_table() -> &'static [u16; HEADER_SIZE] {
    static TABLE: OnceLock<[u16; HEADER_SIZE]> = OnceLock::new();
    TABLE.get_or_init(|| parse_table(X3M_TABLE_BYTES))
}

pub(super) fn decrypt_header(src: &[u8; HEADER_SIZE], table: &[u16; HEADER_SIZE], key: &[u8]) -> [u8; HEADER_SIZE] {
    let mut dst = [0u8; HEADER_SIZE];
    for (dst_idx, slot) in dst.iter_mut().enumerate() {
        let src_idx = table[dst_idx] as usize;
        *slot = src[src_idx] ^ key[dst_idx % key.len()];
    }
    dst
}

pub(super) fn open(mut file: File, file_len: u64) -> io::Result<DecryptedAudio> {
    if file_len < HEADER_SIZE as u64 {
        return Err(invalid_data("喜马拉雅加密文件过短"));
    }
    let mut encrypted = [0u8; HEADER_SIZE];
    file.read_exact(&mut encrypted)?;

    let x2m = decrypt_header(&encrypted, x2m_table(), &X2M_KEY);
    if let Some(ext) = sniff_audio_extension(&x2m) {
        let reader = DecryptedReader::new(file, Cipher::HeaderOverride(Box::new(x2m)), 0, file_len)?;
        return Ok(DecryptedAudio {
            reader,
            inner_extension: Some(ext.to_owned()),
            fallback_meta: None,
        });
    }

    let x3m = decrypt_header(&encrypted, x3m_table(), &X3M_KEY);
    if let Some(ext) = sniff_audio_extension(&x3m) {
        let reader = DecryptedReader::new(file, Cipher::HeaderOverride(Box::new(x3m)), 0, file_len)?;
        return Ok(DecryptedAudio {
            reader,
            inner_extension: Some(ext.to_owned()),
            fallback_meta: None,
        });
    }

    Err(invalid_data("无法识别喜马拉雅 X2M/X3M 音频格式"))
}
