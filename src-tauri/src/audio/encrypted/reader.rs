//! 静态分发解密器与零全文件拷贝随机寻址读取器。

use std::{
    fs::File,
    io::{self, ErrorKind, Read, Seek, SeekFrom},
};

use symphonia::core::io::MediaSource;

use super::{kgm::KgmV3Cipher, kwm::KwmCipher, ncm::NcmCipher, qmc::QmcCipher, xm::XmCipher};

pub(crate) enum Cipher {
    Identity,
    /// 将逻辑偏移 `0..prefix.len()` 的字节替换为预解密头部，其余原样透传（TM2/TM6、X2M/X3M）。
    HeaderOverride(Box<[u8]>),
    Ncm(NcmCipher),
    Qmc(QmcCipher),
    Kwm(KwmCipher),
    KgmV3(KgmV3Cipher),
    Xm(XmCipher),
}

impl Cipher {
    #[inline]
    pub(crate) fn decrypt(&mut self, offset: u64, buf: &mut [u8]) {
        match self {
            Self::Identity => {}
            Self::HeaderOverride(prefix) => {
                let prefix_len = prefix.len() as u64;
                if offset < prefix_len {
                    let start = offset as usize;
                    let count = buf.len().min(prefix.len() - start);
                    buf[..count].copy_from_slice(&prefix[start..start + count]);
                }
            }
            Self::Ncm(cipher) => cipher.decrypt(offset, buf),
            Self::Qmc(cipher) => cipher.decrypt(offset, buf),
            Self::Kwm(cipher) => cipher.decrypt(offset, buf),
            Self::KgmV3(cipher) => cipher.decrypt(offset, buf),
            Self::Xm(cipher) => cipher.decrypt(offset, buf),
        }
    }
}

/// 封装底层文件与私有解密状态，支持无锁 O(1) 随机寻址。
pub(crate) struct DecryptedReader {
    file: File,
    cipher: Cipher,
    data_offset: u64,
    data_len: u64,
    pos: u64,
}

impl DecryptedReader {
    pub(crate) fn new(
        mut file: File,
        cipher: Cipher,
        data_offset: u64,
        data_len: u64,
    ) -> io::Result<Self> {
        file.seek(SeekFrom::Start(data_offset))?;
        Ok(Self {
            file,
            cipher,
            data_offset,
            data_len,
            pos: 0,
        })
    }
}

impl Read for DecryptedReader {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        if self.pos >= self.data_len || buf.is_empty() {
            return Ok(0);
        }
        let remaining = self.data_len - self.pos;
        let max_read = (buf.len() as u64).min(remaining) as usize;
        let n = self.file.read(&mut buf[..max_read])?;
        if n > 0 {
            self.cipher.decrypt(self.pos, &mut buf[..n]);
            self.pos += n as u64;
        }
        Ok(n)
    }
}

impl Seek for DecryptedReader {
    fn seek(&mut self, style: SeekFrom) -> io::Result<u64> {
        let base_pos = match style {
            SeekFrom::Start(offset) => offset as i128,
            SeekFrom::Current(delta) => self.pos as i128 + delta as i128,
            SeekFrom::End(delta) => self.data_len as i128 + delta as i128,
        };
        if base_pos < 0 {
            return Err(io::Error::new(
                ErrorKind::InvalidInput,
                "invalid seek to a negative position in decrypted audio",
            ));
        }
        let target = base_pos.min(i64::MAX as i128) as u64;
        let physical = self.data_offset.saturating_add(target);
        self.file.seek(SeekFrom::Start(physical))?;
        self.pos = target;
        Ok(target)
    }
}

impl MediaSource for DecryptedReader {
    fn is_seekable(&self) -> bool {
        true
    }

    fn byte_len(&self) -> Option<u64> {
        Some(self.data_len)
    }
}
