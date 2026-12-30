//! 网易云音乐 `.ncm` 容器解密。
//!
//! 优化点：
//! - 按 `OpenOptions` 跳过元数据 Base64/JSON 解密与封面字节读取，加速播放冷启动；
//! - 兼容 `artist` 为 `[["Name", id]]`、`["Name"]`、`string` 及 `dj` 节目格式；
//! - 封面区音频起点取 `cover_frame_start + 4 + cover_frame_len.max(cover_len)`（并防越界）。

use std::{
    fs::File,
    io::{self, Read, Seek, SeekFrom},
};

use aes::{
    cipher::{generic_array::GenericArray, BlockDecrypt, KeyInit},
    Aes128,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::Value;

use super::{
    invalid_data, sniff_image_mime, ContainerMetadata, DecryptedAudio, DecryptedReader,
    OpenOptions, Cipher,
};

const MAGIC: &[u8; 8] = b"CTENFDAM";
const KEY_CORE: [u8; 16] = [
    0x68, 0x7a, 0x48, 0x52, 0x41, 0x6d, 0x73, 0x6f, 0x35, 0x6b, 0x49, 0x6e, 0x62, 0x61, 0x78, 0x57,
];
const KEY_META: [u8; 16] = [
    0x23, 0x31, 0x34, 0x6c, 0x6a, 0x6b, 0x5f, 0x21, 0x5c, 0x5d, 0x26, 0x30, 0x55, 0x3c, 0x27, 0x28,
];
const MAX_HEADER_SECTION_BYTES: u64 = 16 * 1024 * 1024;
const MAX_COVER_BYTES: u64 = 24 * 1024 * 1024;

pub(crate) struct NcmCipher {
    box_: [u8; 256],
}

impl NcmCipher {
    pub(super) fn from_key(key: &[u8]) -> io::Result<Self> {
        if key.is_empty() {
            return Err(invalid_data("NCM key is empty"));
        }
        let mut s = [0u8; 256];
        for (i, slot) in s.iter_mut().enumerate() {
            *slot = i as u8;
        }
        let mut j: u8 = 0;
        for i in 0..256 {
            j = s[i].wrapping_add(j).wrapping_add(key[i % key.len()]);
            s.swap(i, j as usize);
        }
        let mut box_ = [0u8; 256];
        for (i, slot) in box_.iter_mut().enumerate() {
            let idx = (i as u8).wrapping_add(1);
            let si = s[idx as usize];
            let sj = s[idx.wrapping_add(si) as usize];
            *slot = s[si.wrapping_add(sj) as usize];
        }
        Ok(Self { box_ })
    }

    #[inline]
    pub(crate) fn decrypt(&self, offset: u64, buf: &mut [u8]) {
        for (i, byte) in buf.iter_mut().enumerate() {
            *byte ^= self.box_[((offset.wrapping_add(i as u64)) & 0xff) as usize];
        }
    }
}

pub(super) fn open(mut file: File, file_len: u64, options: OpenOptions) -> io::Result<DecryptedAudio> {
    let mut magic = [0u8; 8];
    file.read_exact(&mut magic)?;
    if &magic != MAGIC {
        return Err(invalid_data("NCM 文件头魔数不匹配"));
    }
    // 2-byte gap after magic
    file.seek(SeekFrom::Current(2))?;

    // 1. Key block
    let key_len = read_u32_le(&mut file)? as u64;
    if key_len == 0 || key_len > MAX_HEADER_SECTION_BYTES {
        return Err(invalid_data("NCM 密钥段长度无效"));
    }
    let mut key_raw = vec![0u8; key_len as usize];
    file.read_exact(&mut key_raw)?;
    for byte in &mut key_raw {
        *byte ^= 0x64;
    }
    let key_plain = decrypt_aes128_ecb_pkcs7(&mut key_raw, &KEY_CORE)?;
    if key_plain.len() <= 17 {
        return Err(invalid_data("NCM 解密后的密钥过短"));
    }
    let cipher = NcmCipher::from_key(&key_plain[17..])?;

    // 2. Metadata block
    let meta_len = read_u32_le(&mut file)? as u64;
    if meta_len > MAX_HEADER_SECTION_BYTES {
        return Err(invalid_data("NCM 元数据段长度异常"));
    }
    let mut meta = if options.read_meta && meta_len > 0 {
        let mut meta_raw = vec![0u8; meta_len as usize];
        file.read_exact(&mut meta_raw)?;
        parse_meta_block(&mut meta_raw)
    } else {
        if meta_len > 0 {
            file.seek(SeekFrom::Current(meta_len as i64))?;
        }
        None
    };

    // 3. 4-byte CRC32 + 5-byte gap (total 9 bytes wait: unlock-music skips 5 then reads 4-byte coverFrameLen)
    // Exact layout after metadata:
    //   [4B crc32][1B gap] = 5 bytes -> [4B cover_frame_len] -> [4B cover_len] -> [cover bytes]
    file.seek(SeekFrom::Current(5))?;

    let cover_frame_len = read_u32_le(&mut file)? as u64;
    let cover_frame_start = file.stream_position()?;
    let cover_len = read_u32_le(&mut file)? as u64;

    if options.read_cover && cover_len > 0 && cover_len <= MAX_COVER_BYTES {
        let current = file.stream_position()?;
        if current.saturating_add(cover_len) <= file_len {
            let mut cover_bytes = vec![0u8; cover_len as usize];
            file.read_exact(&mut cover_bytes)?;
            let cover_mime = sniff_image_mime(&cover_bytes).map(str::to_owned);
            let target = meta.get_or_insert_with(ContainerMetadata::default);
            target.cover_bytes = Some(cover_bytes);
            target.cover_mime = cover_mime;
        }
    }

    let audio_offset_by_frame = cover_frame_start
        .saturating_add(cover_frame_len)
        .saturating_add(4);
    let audio_offset_by_cover = cover_frame_start
        .saturating_add(4)
        .saturating_add(cover_len);
    let data_offset = if audio_offset_by_frame <= file_len
        && audio_offset_by_frame > audio_offset_by_cover
    {
        // 兼容部分非标 NCM 封面帧长度字段：优先验证按 frame 对齐的音频头，
        // 若不命中已知音频魔数而按 cover_len 对齐命中，则自动纠偏。
        if sniff_at(&mut file, &cipher, audio_offset_by_frame, file_len).is_some() {
            audio_offset_by_frame
        } else if sniff_at(&mut file, &cipher, audio_offset_by_cover, file_len).is_some() {
            audio_offset_by_cover
        } else {
            audio_offset_by_frame
        }
    } else if audio_offset_by_frame <= file_len {
        audio_offset_by_frame.max(audio_offset_by_cover)
    } else {
        audio_offset_by_cover
    };
    if data_offset >= file_len {
        return Err(invalid_data("NCM 文件不包含有效音频数据"));
    }

    let inner_extension = meta
        .as_ref()
        .and_then(|m| m.format.clone())
        .filter(|ext| !ext.is_empty());
    let data_len = file_len - data_offset;
    let reader = DecryptedReader::new(file, Cipher::Ncm(cipher), data_offset, data_len)?;

    Ok(DecryptedAudio {
        reader,
        inner_extension,
        fallback_meta: meta,
    })
}

fn sniff_at(
    file: &mut File,
    cipher: &NcmCipher,
    offset: u64,
    file_len: u64,
) -> Option<&'static str> {
    if offset >= file_len {
        return None;
    }
    let len = ((file_len - offset).min(16)) as usize;
    let mut probe = [0u8; 16];
    file.seek(SeekFrom::Start(offset)).ok()?;
    file.read_exact(&mut probe[..len]).ok()?;
    cipher.decrypt(0, &mut probe[..len]);
    super::sniff_audio_extension(&probe[..len])
}

fn read_u32_le(file: &mut File) -> io::Result<u32> {
    let mut buf = [0u8; 4];
    file.read_exact(&mut buf)?;
    Ok(u32::from_le_bytes(buf))
}

pub(super) fn decrypt_aes128_ecb_pkcs7<'a>(
    data: &'a mut [u8],
    key: &[u8; 16],
) -> io::Result<&'a [u8]> {
    if data.is_empty() || data.len() % 16 != 0 {
        return Err(invalid_data("NCM AES 数据长度不是 16 的倍数"));
    }
    let cipher = Aes128::new(GenericArray::from_slice(key));
    for chunk in data.chunks_exact_mut(16) {
        cipher.decrypt_block(GenericArray::from_mut_slice(chunk));
    }
    let pad = *data.last().unwrap_or(&0) as usize;
    if pad == 0 || pad > 16 || pad > data.len() {
        return Err(invalid_data("NCM AES PKCS7 填充无效"));
    }
    if !data[data.len() - pad..].iter().all(|&b| b as usize == pad) {
        return Err(invalid_data("NCM AES PKCS7 填充校验失败"));
    }
    Ok(&data[..data.len() - pad])
}

fn parse_meta_block(raw: &mut [u8]) -> Option<ContainerMetadata> {
    if raw.len() <= 22 {
        return None;
    }
    let payload = &mut raw[22..]; // skip "163 key(Don't modify):"
    for byte in payload.iter_mut() {
        *byte ^= 0x63;
    }
    let mut decoded = STANDARD.decode(&*payload).ok()?;
    let plain = decrypt_aes128_ecb_pkcs7(&mut decoded, &KEY_META).ok()?;
    let sep = plain.iter().position(|&b| b == b':')?;
    let meta_type = std::str::from_utf8(&plain[..sep]).ok()?;
    let json: Value = serde_json::from_slice(&plain[sep + 1..]).ok()?;

    match meta_type {
        "music" => Some(parse_music_meta(&json)),
        "dj" => Some(parse_dj_meta(&json)),
        _ => None,
    }
}

fn parse_music_meta(json: &Value) -> ContainerMetadata {
    let title = non_empty_str(json.get("musicName"));
    let artist = parse_artists(json.get("artist"));
    let album = non_empty_str(json.get("album"));
    let format = non_empty_str(json.get("format")).map(|f| f.to_ascii_lowercase());
    let bitrate_kbps = json
        .get("bitrate")
        .and_then(Value::as_u64)
        .filter(|&b| b > 0)
        .map(|b| (b / 1000).max(1) as u32);
    let duration_ms = json.get("duration").and_then(Value::as_u64).filter(|&d| d > 0);
    ContainerMetadata {
        title,
        artist,
        album,
        format,
        bitrate_kbps,
        duration_ms,
        cover_bytes: None,
        cover_mime: None,
    }
}

fn parse_dj_meta(json: &Value) -> ContainerMetadata {
    let mut main = json
        .get("mainMusic")
        .map(parse_music_meta)
        .unwrap_or_default();
    if let Some(program) = non_empty_str(json.get("programName")) {
        main.title = Some(program);
    }
    if let Some(dj) = non_empty_str(json.get("djName")) {
        main.artist = Some(dj);
    }
    if let Some(brand) = non_empty_str(json.get("brand")) {
        main.album = Some(brand);
    }
    main
}

fn parse_artists(value: Option<&Value>) -> Option<String> {
    let value = value?;
    if let Some(s) = value.as_str() {
        let trimmed = s.trim();
        return (!trimmed.is_empty()).then(|| trimmed.to_owned());
    }
    let arr = value.as_array()?;
    let mut names = Vec::new();
    for item in arr {
        if let Some(name) = item.as_str().map(str::trim).filter(|s| !s.is_empty()) {
            names.push(name.to_owned());
        } else if let Some(pair) = item.as_array() {
            if let Some(name) = pair
                .first()
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                names.push(name.to_owned());
            }
        }
    }
    (!names.is_empty()).then(|| names.join(" / "))
}

fn non_empty_str(value: Option<&Value>) -> Option<String> {
    value
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
}
