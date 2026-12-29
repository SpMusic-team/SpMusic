//! 酷狗音乐 `.kgm` / `.kgma` / `.vpr` 容器解密（支持 v3；v5 需外部客户端数据库，返回清晰提示）。

use std::{
    fs::File,
    io::{self, Read},
};

use super::{invalid_data, unsupported, Cipher, DecryptedAudio, DecryptedReader};

const KGM_MAGIC: [u8; 16] = [
    0x7c, 0xd5, 0x32, 0xeb, 0x86, 0x02, 0x7f, 0x4b, 0xa8, 0xaf, 0xa6, 0x8e, 0x0f, 0xff, 0x99, 0x14,
];
const VPR_MAGIC: [u8; 16] = [
    0x05, 0x28, 0xbc, 0x96, 0xe9, 0xe4, 0x5a, 0x43, 0x91, 0xaa, 0xbd, 0xd0, 0x7a, 0xf5, 0x36, 0x31,
];
const SLOT_1_KEY: [u8; 4] = [0x6c, 0x2c, 0x2f, 0x27];

pub(crate) struct KgmV3Cipher {
    slot_box: [u8; 16],
    file_box: [u8; 17],
}

impl KgmV3Cipher {
    pub(super) fn new(slot: u32, crypto_key: &[u8; 16]) -> io::Result<Self> {
        let slot_key = match slot {
            1 => &SLOT_1_KEY,
            _ => return Err(unsupported(format!("不支持的 KGM v3 密钥槽位：{slot}"))),
        };
        let slot_box = kugou_md5(slot_key);
        let file_md5 = kugou_md5(crypto_key);
        let mut file_box = [0u8; 17];
        file_box[..16].copy_from_slice(&file_md5);
        file_box[16] = 0x6b;
        Ok(Self { slot_box, file_box })
    }

    #[inline]
    pub(crate) fn decrypt(&self, offset: u64, buf: &mut [u8]) {
        for (i, byte) in buf.iter_mut().enumerate() {
            let pos = offset.wrapping_add(i as u64);
            let mut b = *byte;
            b ^= self.file_box[(pos % 17) as usize];
            b ^= b << 4;
            b ^= self.slot_box[(pos & 0x0f) as usize];
            b ^= xor_collapse_u32(pos as u32);
            *byte = b;
        }
    }
}

#[inline]
fn xor_collapse_u32(v: u32) -> u8 {
    (v as u8) ^ ((v >> 8) as u8) ^ ((v >> 16) as u8) ^ ((v >> 24) as u8)
}

fn kugou_md5(input: &[u8]) -> [u8; 16] {
    let digest = md5::compute(input).0;
    let mut out = [0u8; 16];
    let mut i = 0;
    while i < 16 {
        out[i] = digest[14 - i];
        out[i + 1] = digest[15 - i];
        i += 2;
    }
    out
}

pub(super) fn open(mut file: File, file_len: u64) -> io::Result<DecryptedAudio> {
    if file_len < 0x3c {
        return Err(invalid_data("KGM/VPR 文件过短"));
    }
    let mut header = [0u8; 0x3c];
    file.read_exact(&mut header)?;

    let magic: &[u8] = &header[..16];
    if magic != KGM_MAGIC && magic != VPR_MAGIC {
        return Err(invalid_data("KGM/VPR 文件头魔数不匹配"));
    }

    let audio_offset = u32::from_le_bytes(header[0x10..0x14].try_into().unwrap()) as u64;
    let crypto_version = u32::from_le_bytes(header[0x14..0x18].try_into().unwrap());
    let crypto_slot = u32::from_le_bytes(header[0x18..0x1c].try_into().unwrap());
    let crypto_key: [u8; 16] = header[0x2c..0x3c].try_into().unwrap();

    if audio_offset >= file_len {
        return Err(invalid_data("KGM/VPR 音频数据偏移越界"));
    }

    let cipher = match crypto_version {
        3 => KgmV3Cipher::new(crypto_slot, &crypto_key)?,
        5 => {
            return Err(unsupported(
                "该酷狗 v5 (.kgg/.kgm) 文件需要本机酷狗客户端数据库密钥，暂不支持直接解密播放",
            ));
        }
        other => {
            return Err(unsupported(format!(
                "暂不支持的酷狗加密版本：{other}"
            )));
        }
    };

    let data_len = file_len - audio_offset;
    let reader = DecryptedReader::new(file, Cipher::KgmV3(cipher), audio_offset, data_len)?;
    Ok(DecryptedAudio {
        reader,
        inner_extension: None,
        fallback_meta: None,
    })
}
