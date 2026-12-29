//! 虾米音乐 `.xm` 容器解密。

use std::{
    fs::File,
    io::{self, Read},
};

use super::{invalid_data, unsupported, Cipher, DecryptedAudio, DecryptedReader};

const HEADER_LEN: usize = 16;

pub(crate) struct XmCipher {
    mask: u8,
    encrypt_start_at: u64,
}

impl XmCipher {
    #[inline]
    pub(crate) fn decrypt(&self, offset: u64, buf: &mut [u8]) {
        if offset >= self.encrypt_start_at {
            for byte in buf.iter_mut() {
                *byte ^= self.mask;
            }
            return;
        }
        let skip = (self.encrypt_start_at - offset) as usize;
        if skip < buf.len() {
            for byte in &mut buf[skip..] {
                *byte ^= self.mask;
            }
        }
    }
}

pub(super) fn open(mut file: File, file_len: u64) -> io::Result<DecryptedAudio> {
    if file_len < HEADER_LEN as u64 {
        return Err(invalid_data("XM 文件过短"));
    }
    let mut header = [0u8; HEADER_LEN];
    file.read_exact(&mut header)?;

    if &header[..4] != b"ifmt" || &header[8..12] != &[0xfe, 0xfe, 0xfe, 0xfe] {
        return Err(invalid_data("XM 文件头魔数不匹配"));
    }
    let inner_extension = match &header[4..8] {
        b" WAV" => "wav",
        b"FLAC" => "flac",
        b" MP3" => "mp3",
        b" A4M" => "m4a",
        other => {
            return Err(unsupported(format!(
                "不支持的 XM 内层音频格式：{}",
                String::from_utf8_lossy(other)
            )));
        }
    };
    let encrypt_start_at =
        u32::from(header[12]) | (u32::from(header[13]) << 8) | (u32::from(header[14]) << 16);
    let mask = header[15];

    let data_offset = HEADER_LEN as u64;
    let data_len = file_len - data_offset;
    let reader = DecryptedReader::new(
        file,
        Cipher::Xm(XmCipher {
            mask,
            encrypt_start_at: u64::from(encrypt_start_at),
        }),
        data_offset,
        data_len,
    )?;

    Ok(DecryptedAudio {
        reader,
        inner_extension: Some(inner_extension.to_owned()),
        fallback_meta: None,
    })
}
