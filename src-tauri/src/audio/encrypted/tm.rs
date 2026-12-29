//! QQ 音乐 iOS `.tm0` / `.tm2` / `.tm3` / `.tm6` 容器解密。

use std::{
    fs::File,
    io::{self, Read},
};

use super::{invalid_data, sniff_audio_extension, Cipher, DecryptedAudio, DecryptedReader};

const QQMU_MAGIC: [u8; 4] = *b"QQMU";
const M4A_REPLACE_HEADER: [u8; 8] = [0x00, 0x00, 0x00, 0x20, b'f', b't', b'y', b'p'];

pub(super) fn open(mut file: File, file_len: u64) -> io::Result<DecryptedAudio> {
    if file_len < 8 {
        return Err(invalid_data("TM 文件过短"));
    }
    let mut header = [0u8; 64];
    let read_len = (file_len as usize).min(header.len());
    file.read_exact(&mut header[..read_len])?;

    if header[..4] == QQMU_MAGIC {
        let reader = DecryptedReader::new(
            file,
            Cipher::HeaderOverride(Box::new(M4A_REPLACE_HEADER)),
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
