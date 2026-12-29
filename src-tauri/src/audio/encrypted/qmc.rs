//! QQ 音乐 QMCv1 / QMCv2 容器解密。
//!
//! 优化点：
//! - `MapCipher` 在构造时预计算旋转后的查找表，热点路径仅做索引 XOR；
//! - `RC4Cipher` 缓存最近一个 5120B 分片的密钥流并复用 S-box scratch 缓冲，
//!   消除小块连续读取时反复分配与重复 RC4 PRGA 空跑，同时保持 O(1) 随机 Seek。

use std::{
    fs::File,
    io::{self, Read, Seek, SeekFrom},
};

use base64::{engine::general_purpose::STANDARD, Engine};

use super::{
    invalid_data, sniff_audio_extension, unsupported, Cipher, DecryptedAudio, DecryptedReader,
};

const RC4_SEGMENT_SIZE: usize = 5120;
const RC4_FIRST_SEGMENT_SIZE: usize = 128;
const MAX_KEY_FOOTER_LEN: u64 = 0xFFFF;
const EKEY_V2_PREFIX: &[u8] = b"QQMusic EncV2,Key:";

const DERIVE_V2_KEY1: [u8; 16] = [
    0x33, 0x38, 0x36, 0x5a, 0x4a, 0x59, 0x21, 0x40, 0x23, 0x2a, 0x24, 0x25, 0x5e, 0x26, 0x29, 0x28,
];
const DERIVE_V2_KEY2: [u8; 16] = [
    0x2a, 0x2a, 0x23, 0x21, 0x28, 0x23, 0x24, 0x25, 0x26, 0x5e, 0x61, 0x31, 0x63, 0x5a, 0x2c, 0x54,
];

const STATIC_CIPHER_BOX: [u8; 256] = [
    0x77, 0x48, 0x32, 0x73, 0xde, 0xf2, 0xc0, 0xc8, 0x95, 0xec, 0x30, 0xb2, 0x51, 0xc3, 0xe1, 0xa0,
    0x9e, 0xe6, 0x9d, 0xcf, 0xfa, 0x7f, 0x14, 0xd1, 0xce, 0xb8, 0xdc, 0xc3, 0x4a, 0x67, 0x93, 0xd6,
    0x28, 0xc2, 0x91, 0x70, 0xca, 0x8d, 0xa2, 0xa4, 0xf0, 0x08, 0x61, 0x90, 0x7e, 0x6f, 0xa2, 0xe0,
    0xeb, 0xae, 0x3e, 0xb6, 0x67, 0xc7, 0x92, 0xf4, 0x91, 0xb5, 0xf6, 0x6c, 0x5e, 0x84, 0x40, 0xf7,
    0xf3, 0x1b, 0x02, 0x7f, 0xd5, 0xab, 0x41, 0x89, 0x28, 0xf4, 0x25, 0xcc, 0x52, 0x11, 0xad, 0x43,
    0x68, 0xa6, 0x41, 0x8b, 0x84, 0xb5, 0xff, 0x2c, 0x92, 0x4a, 0x26, 0xd8, 0x47, 0x6a, 0x7c, 0x95,
    0x61, 0xcc, 0xe6, 0xcb, 0xbb, 0x3f, 0x47, 0x58, 0x89, 0x75, 0xc3, 0x75, 0xa1, 0xd9, 0xaf, 0xcc,
    0x08, 0x73, 0x17, 0xdc, 0xaa, 0x9a, 0xa2, 0x16, 0x41, 0xd8, 0xa2, 0x06, 0xc6, 0x8b, 0xfc, 0x66,
    0x34, 0x9f, 0xcf, 0x18, 0x23, 0xa0, 0x0a, 0x74, 0xe7, 0x2b, 0x27, 0x70, 0x92, 0xe9, 0xaf, 0x37,
    0xe6, 0x8c, 0xa7, 0xbc, 0x62, 0x65, 0x9c, 0xc2, 0x08, 0xc9, 0x88, 0xb3, 0xf3, 0x43, 0xac, 0x74,
    0x2c, 0x0f, 0xd4, 0xaf, 0xa1, 0xc3, 0x01, 0x64, 0x95, 0x4e, 0x48, 0x9f, 0xf4, 0x35, 0x78, 0x95,
    0x7a, 0x39, 0xd6, 0x6a, 0xa0, 0x6d, 0x40, 0xe8, 0x4f, 0xa8, 0xef, 0x11, 0x1d, 0xf3, 0x1b, 0x3f,
    0x3f, 0x07, 0xdd, 0x6f, 0x5b, 0x19, 0x30, 0x19, 0xfb, 0xef, 0x0e, 0x37, 0xf0, 0x0e, 0xcd, 0x16,
    0x49, 0xfe, 0x53, 0x47, 0x13, 0x1a, 0xbd, 0xa4, 0xf1, 0x40, 0x19, 0x60, 0x0e, 0xed, 0x68, 0x09,
    0x06, 0x5f, 0x4d, 0xcf, 0x3d, 0x1a, 0xfe, 0x20, 0x77, 0xe4, 0xd9, 0xda, 0xf9, 0xa4, 0x2b, 0x76,
    0x1c, 0x71, 0xdb, 0x00, 0xbc, 0xfd, 0x0c, 0x6c, 0xa5, 0x47, 0xf7, 0xf6, 0x00, 0x79, 0x4a, 0x11,
];

pub(crate) enum QmcCipher {
    Static,
    Map(MapCipher),
    Rc4(Box<Rc4Cipher>),
}

impl QmcCipher {
    pub(super) fn from_decoded_key(key: Vec<u8>) -> io::Result<Self> {
        if key.len() > 300 {
            Ok(Self::Rc4(Box::new(Rc4Cipher::new(key)?)))
        } else if !key.is_empty() {
            Ok(Self::Map(MapCipher::new(&key)?))
        } else {
            Ok(Self::Static)
        }
    }

    #[inline]
    pub(crate) fn decrypt(&mut self, offset: u64, buf: &mut [u8]) {
        match self {
            Self::Static => {
                for (i, byte) in buf.iter_mut().enumerate() {
                    let mut pos = offset.wrapping_add(i as u64);
                    if pos > 0x7fff {
                        pos %= 0x7fff;
                    }
                    let idx = (pos.wrapping_mul(pos).wrapping_add(27) & 0xff) as usize;
                    *byte ^= STATIC_CIPHER_BOX[idx];
                }
            }
            Self::Map(cipher) => cipher.decrypt(offset, buf),
            Self::Rc4(cipher) => cipher.decrypt(offset, buf),
        }
    }
}

pub(crate) struct MapCipher {
    table: Box<[u8]>,
}

impl MapCipher {
    fn new(key: &[u8]) -> io::Result<Self> {
        if key.is_empty() {
            return Err(invalid_data("QMC MapCipher 密钥为空"));
        }
        // 预计算每个索引对应的旋转掩码（保留精确的非循环移位语义 `(v << r) | (v >> r)`）。
        let table: Vec<u8> = key
            .iter()
            .enumerate()
            .map(|(idx, &value)| {
                let r = ((idx as u32 & 0x7) + 4) % 8;
                value.wrapping_shl(r) | value.wrapping_shr(r)
            })
            .collect();
        Ok(Self {
            table: table.into_boxed_slice(),
        })
    }

    #[inline]
    fn decrypt(&self, offset: u64, buf: &mut [u8]) {
        let size = self.table.len() as u64;
        for (i, byte) in buf.iter_mut().enumerate() {
            let mut pos = offset.wrapping_add(i as u64);
            if pos > 0x7fff {
                pos %= 0x7fff;
            }
            let idx = (pos.wrapping_mul(pos).wrapping_add(71214) % size) as usize;
            *byte ^= self.table[idx];
        }
    }
}

pub(crate) struct Rc4Cipher {
    key: Box<[u8]>,
    base_box: Box<[u8]>,
    hash: u32,
    scratch: Box<[u8]>,
    cached_segment: Option<u64>,
    cached_stream: Box<[u8; RC4_SEGMENT_SIZE]>,
}

impl Rc4Cipher {
    fn new(key: Vec<u8>) -> io::Result<Self> {
        let n = key.len();
        if n == 0 {
            return Err(invalid_data("QMC RC4 密钥为空"));
        }
        let mut base_box: Vec<u8> = (0..n).map(|i| i as u8).collect();
        let mut j = 0usize;
        for i in 0..n {
            j = (j + base_box[i] as usize + key[i % n] as usize) % n;
            base_box.swap(i, j);
        }

        let mut hash: u32 = 1;
        for &v in &key {
            if v == 0 {
                continue;
            }
            let next_hash = hash.wrapping_mul(u32::from(v));
            if next_hash == 0 || next_hash <= hash {
                break;
            }
            hash = next_hash;
        }

        Ok(Self {
            key: key.into_boxed_slice(),
            base_box: base_box.into_boxed_slice(),
            hash,
            scratch: vec![0u8; n].into_boxed_slice(),
            cached_segment: None,
            cached_stream: Box::new([0u8; RC4_SEGMENT_SIZE]),
        })
    }

    #[inline]
    fn get_segment_skip(&self, id: u64) -> usize {
        let n = self.key.len();
        let seed = self.key[(id as usize) % n] as f64;
        if seed == 0.0 {
            return 0;
        }
        let denom = (id.wrapping_add(1) as f64) * seed;
        let idx = (f64::from(self.hash) / denom * 100.0) as i64;
        (idx.rem_euclid(n as i64)) as usize
    }

    fn ensure_segment(&mut self, seg_id: u64) {
        if self.cached_segment == Some(seg_id) {
            return;
        }
        let n = self.base_box.len();
        self.scratch.copy_from_slice(&self.base_box);
        let skip_len = self.get_segment_skip(seg_id);
        let mut j = 0usize;
        let mut k = 0usize;
        for _ in 0..skip_len {
            j = (j + 1) % n;
            k = (self.scratch[j] as usize + k) % n;
            self.scratch.swap(j, k);
        }
        for out in self.cached_stream.iter_mut() {
            j = (j + 1) % n;
            k = (self.scratch[j] as usize + k) % n;
            self.scratch.swap(j, k);
            *out = self.scratch[(self.scratch[j] as usize + self.scratch[k] as usize) % n];
        }
        self.cached_segment = Some(seg_id);
    }

    fn decrypt(&mut self, mut offset: u64, mut buf: &mut [u8]) {
        if buf.is_empty() {
            return;
        }
        // 首段 0..128 字节使用直接密钥跳过表，与后续 5120B 分段规则不同。
        if offset < RC4_FIRST_SEGMENT_SIZE as u64 {
            let take = buf
                .len()
                .min(RC4_FIRST_SEGMENT_SIZE - offset as usize);
            let (head, tail) = buf.split_at_mut(take);
            for (i, byte) in head.iter_mut().enumerate() {
                *byte ^= self.key[self.get_segment_skip(offset + i as u64)];
            }
            offset += take as u64;
            buf = tail;
        }

        while !buf.is_empty() {
            let seg_id = offset / RC4_SEGMENT_SIZE as u64;
            let seg_off = (offset % RC4_SEGMENT_SIZE as u64) as usize;
            let take = buf.len().min(RC4_SEGMENT_SIZE - seg_off);
            self.ensure_segment(seg_id);
            let keystream = &self.cached_stream[seg_off..seg_off + take];
            let (chunk, rest) = buf.split_at_mut(take);
            for (b, &k) in chunk.iter_mut().zip(keystream.iter()) {
                *b ^= k;
            }
            offset += take as u64;
            buf = rest;
        }
    }
}

pub(super) fn open(mut file: File, file_len: u64, _ext: &str) -> io::Result<DecryptedAudio> {
    if file_len < 16 {
        return Err(invalid_data("QMC 文件过短"));
    }
    let (data_len, decoded_key, allow_static_fallback) = parse_footer_and_key(&mut file, file_len)?;
    if data_len == 0 {
        return Err(invalid_data("QMC 文件不包含有效音频数据"));
    }

    let mut cipher = QmcCipher::from_decoded_key(decoded_key)?;
    if let Some(sniffed) = verify_cipher_header(&mut file, &mut cipher, data_len)? {
        let reader = DecryptedReader::new(file, Cipher::Qmc(cipher), 0, data_len)?;
        return Ok(DecryptedAudio {
            reader,
            inner_extension: Some(sniffed.to_owned()),
            fallback_meta: None,
        });
    }

    // QMCv1 静态加密文件没有 footer，文件末尾 4 字节偶然落在 1..=0xFFFF 时
    // 不能误判为无效 QMCv2 EKey，需回退尝试静态密钥并校验音频头魔数。
    if allow_static_fallback {
        let mut static_cipher = QmcCipher::Static;
        if let Some(sniffed) = verify_cipher_header(&mut file, &mut static_cipher, file_len)? {
            let reader = DecryptedReader::new(file, Cipher::Qmc(static_cipher), 0, file_len)?;
            return Ok(DecryptedAudio {
                reader,
                inner_extension: Some(sniffed.to_owned()),
                fallback_meta: None,
            });
        }
    }

    Err(invalid_data(
        "QMC 解密校验失败：文件头不是受支持的音频格式",
    ))
}

fn verify_cipher_header(
    file: &mut File,
    cipher: &mut QmcCipher,
    data_len: u64,
) -> io::Result<Option<&'static str>> {
    let mut probe = [0u8; 64];
    let probe_len = (data_len as usize).min(probe.len());
    file.seek(SeekFrom::Start(0))?;
    file.read_exact(&mut probe[..probe_len])?;
    cipher.decrypt(0, &mut probe[..probe_len]);
    Ok(sniff_audio_extension(&probe[..probe_len]))
}

fn parse_footer_and_key(file: &mut File, file_len: u64) -> io::Result<(u64, Vec<u8>, bool)> {
    file.seek(SeekFrom::Start(file_len - 4))?;
    let mut suffix = [0u8; 4];
    file.read_exact(&mut suffix)?;

    match &suffix {
        b"QTag" => read_qtag_footer(file, file_len).map(|(len, key)| (len, key, false)),
        b"STag" => Err(unsupported(
            "该 QQ 音乐加密文件（STag）未内嵌密钥，暂不支持直接解密播放",
        )),
        b"cex\0" => Err(unsupported(
            "该 QQ 音乐加密文件（musicex）未内嵌密钥，暂不支持直接解密播放",
        )),
        _ => {
            let size = u32::from_le_bytes(suffix) as u64;
            if size > 0 && size <= MAX_KEY_FOOTER_LEN && size + 4 < file_len {
                match read_raw_key_footer(file, file_len, size) {
                    Ok((len, key)) => Ok((len, key, true)),
                    // 末尾 4 字节只是偶然小于 0xFFFF 的 QMCv1 音频数据时，回退静态密钥。
                    Err(_) => Ok((file_len, Vec::new(), false)),
                }
            } else {
                // QMCv1 静态密钥无 footer
                Ok((file_len, Vec::new(), false))
            }
        }
    }
}

fn read_raw_key_footer(file: &mut File, file_len: u64, key_len: u64) -> io::Result<(u64, Vec<u8>)> {
    let data_len = file_len - 4 - key_len;
    file.seek(SeekFrom::Start(data_len))?;
    let mut raw = vec![0u8; key_len as usize];
    file.read_exact(&mut raw)?;
    while raw.last() == Some(&0) {
        raw.pop();
    }
    let key = derive_key(&raw)?;
    Ok((data_len, key))
}

fn read_qtag_footer(file: &mut File, file_len: u64) -> io::Result<(u64, Vec<u8>)> {
    if file_len < 8 {
        return Err(invalid_data("QMC QTag 文件过短"));
    }
    file.seek(SeekFrom::Start(file_len - 8))?;
    let mut len_buf = [0u8; 4];
    file.read_exact(&mut len_buf)?;
    let meta_len = u32::from_be_bytes(len_buf) as u64;
    if meta_len == 0 || meta_len + 8 >= file_len {
        return Err(invalid_data("QMC QTag 元数据长度无效"));
    }
    let data_len = file_len - 8 - meta_len;
    file.seek(SeekFrom::Start(data_len))?;
    let mut raw = vec![0u8; meta_len as usize];
    file.read_exact(&mut raw)?;
    let text = std::str::from_utf8(&raw).map_err(|_| invalid_data("QMC QTag 编码无效"))?;
    let first = text
        .split(',')
        .next()
        .ok_or_else(|| invalid_data("QMC QTag 字段缺失"))?;
    let key = derive_key(first.as_bytes())?;
    Ok((data_len, key))
}

pub(super) fn derive_key(raw_key: &[u8]) -> io::Result<Vec<u8>> {
    let mut decoded = STANDARD
        .decode(raw_key)
        .map_err(|e| invalid_data(format!("QMC EKey Base64 解码失败：{e}")))?;

    if let Some(v2_payload) = decoded.strip_prefix(EKEY_V2_PREFIX) {
        decoded = derive_key_v2(v2_payload)?;
    }
    derive_key_v1(&decoded)
}

fn derive_key_v1(raw_key_dec: &[u8]) -> io::Result<Vec<u8>> {
    if raw_key_dec.len() < 16 {
        return Err(invalid_data("QMC EKey 长度不足"));
    }
    let mut simple_key = [0u8; 8];
    for (i, slot) in simple_key.iter_mut().enumerate() {
        let tmp = (106.0_f64 + (i as f64) * 0.1).tan();
        *slot = (tmp.abs() * 100.0) as u8;
    }
    let mut tea_key = [0u8; 16];
    for i in 0..8 {
        tea_key[i * 2] = simple_key[i];
        tea_key[i * 2 + 1] = raw_key_dec[i];
    }
    let body = decrypt_tencent_tea(&raw_key_dec[8..], &tea_key)?;
    let mut out = Vec::with_capacity(8 + body.len());
    out.extend_from_slice(&raw_key_dec[..8]);
    out.extend_from_slice(&body);
    Ok(out)
}

fn derive_key_v2(raw: &[u8]) -> io::Result<Vec<u8>> {
    let stage1 = decrypt_tencent_tea(raw, &DERIVE_V2_KEY1)?;
    let stage2 = decrypt_tencent_tea(&stage1, &DERIVE_V2_KEY2)?;
    let trimmed = match stage2.iter().position(|&b| b == 0) {
        Some(pos) => &stage2[..pos],
        None => &stage2,
    };
    STANDARD
        .decode(trimmed)
        .map_err(|e| invalid_data(format!("QMC V2 EKey Base64 解码失败：{e}")))
}

/// 纯 Rust 32 轮（16 双轮）大端序 TEA 单块解密，与 Go `golang.org/x/crypto/tea` 等价。
fn tea_decrypt_block(src: &[u8], key: &[u8; 16]) -> [u8; 8] {
    let mut v0 = u32::from_be_bytes([src[0], src[1], src[2], src[3]]);
    let mut v1 = u32::from_be_bytes([src[4], src[5], src[6], src[7]]);
    let k0 = u32::from_be_bytes([key[0], key[1], key[2], key[3]]);
    let k1 = u32::from_be_bytes([key[4], key[5], key[6], key[7]]);
    let k2 = u32::from_be_bytes([key[8], key[9], key[10], key[11]]);
    let k3 = u32::from_be_bytes([key[12], key[13], key[14], key[15]]);

    const DELTA: u32 = 0x9e37_79b9;
    let mut sum: u32 = DELTA.wrapping_mul(16);
    for _ in 0..16 {
        v1 = v1.wrapping_sub(
            v0.wrapping_shl(4)
                .wrapping_add(k2)
                ^ v0.wrapping_add(sum)
                ^ v0.wrapping_shr(5).wrapping_add(k3),
        );
        v0 = v0.wrapping_sub(
            v1.wrapping_shl(4)
                .wrapping_add(k0)
                ^ v1.wrapping_add(sum)
                ^ v1.wrapping_shr(5).wrapping_add(k1),
        );
        sum = sum.wrapping_sub(DELTA);
    }
    let mut dst = [0u8; 8];
    dst[0..4].copy_from_slice(&v0.to_be_bytes());
    dst[4..8].copy_from_slice(&v1.to_be_bytes());
    dst
}

fn decrypt_tencent_tea(in_buf: &[u8], key: &[u8; 16]) -> io::Result<Vec<u8>> {
    const SALT_LEN: usize = 2;
    const ZERO_LEN: usize = 7;

    if in_buf.len() < 16 || in_buf.len() % 8 != 0 {
        return Err(invalid_data("QMC TEA 密文长度无效"));
    }

    let mut dest = tea_decrypt_block(&in_buf[0..8], key);
    let pad_len = (dest[0] & 0x7) as usize;
    let header_len = 1 + pad_len + SALT_LEN + ZERO_LEN;
    if in_buf.len() < header_len {
        return Err(invalid_data("QMC TEA 填充长度越界"));
    }
    let out_len = in_buf.len() - header_len;
    let mut out = vec![0u8; out_len];

    let mut iv_prev = [0u8; 8];
    let mut iv_cur: [u8; 8] = in_buf[0..8].try_into().unwrap();
    let mut in_pos = 8usize;
    let mut dest_idx = 1 + pad_len;

    let next_block = |dest: &mut [u8; 8],
                      iv_prev: &mut [u8; 8],
                      iv_cur: &mut [u8; 8],
                      in_pos: &mut usize,
                      dest_idx: &mut usize|
     -> io::Result<()> {
        if *in_pos + 8 > in_buf.len() {
            return Err(invalid_data("QMC TEA 解密越界"));
        }
        *iv_prev = *iv_cur;
        iv_cur.copy_from_slice(&in_buf[*in_pos..*in_pos + 8]);
        for i in 0..8 {
            dest[i] ^= in_buf[*in_pos + i];
        }
        *dest = tea_decrypt_block(dest, key);
        *in_pos += 8;
        *dest_idx = 0;
        Ok(())
    };

    let mut salt_read = 0usize;
    while salt_read < SALT_LEN {
        if dest_idx < 8 {
            dest_idx += 1;
            salt_read += 1;
        } else {
            next_block(&mut dest, &mut iv_prev, &mut iv_cur, &mut in_pos, &mut dest_idx)?;
        }
    }

    let mut out_pos = 0usize;
    while out_pos < out_len {
        if dest_idx < 8 {
            out[out_pos] = dest[dest_idx] ^ iv_prev[dest_idx];
            dest_idx += 1;
            out_pos += 1;
        } else {
            next_block(&mut dest, &mut iv_prev, &mut iv_cur, &mut in_pos, &mut dest_idx)?;
        }
    }

    for _ in 0..ZERO_LEN {
        if dest_idx < 8 {
            if dest[dest_idx] != iv_prev[dest_idx] {
                return Err(invalid_data("QMC TEA 零校验失败"));
            }
            dest_idx += 1;
        } else {
            next_block(&mut dest, &mut iv_prev, &mut iv_cur, &mut in_pos, &mut dest_idx)?;
        }
    }

    Ok(out)
}
