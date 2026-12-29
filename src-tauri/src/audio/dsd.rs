//! Uncompressed stereo DSD. Canonical bytes are MSB first, oldest bit first.
use super::error::{audio_error, AudioCommandError, AudioErrorCode};
use std::{
    fs::File,
    io::{self, Read, Seek, SeekFrom},
    path::Path,
    time::Duration,
};
pub(super) fn is_dsd(path: &Path) -> bool {
    path.extension()
        .and_then(|x| x.to_str())
        .is_some_and(|x| matches!(x.to_ascii_lowercase().as_str(), "dsf" | "dff" | "dsdiff"))
}
fn invalid() -> io::Error {
    io::Error::new(
        io::ErrorKind::InvalidData,
        "需要完整的双声道 DSF 或未压缩 DSDIFF 文件",
    )
}
fn bytes<const N: usize>(r: &mut impl Read) -> io::Result<[u8; N]> {
    let mut b = [0; N];
    r.read_exact(&mut b)?;
    Ok(b)
}
pub(super) struct Dsd {
    file: File,
    start: u64,
    per_channel: u64,
    pos: u64,
    planar: bool,
    reverse: bool,
    pub rate: u32,
    block: Vec<u8>,
    cached: Option<u64>,
}
impl Dsd {
    pub fn open(path: &Path) -> Result<Self, AudioCommandError> {
        Self::parse(
            File::open(path)
                .map_err(|e| audio_error(AudioErrorCode::UnreadableFile, e.to_string(), true))?,
        )
        .map_err(|e| audio_error(AudioErrorCode::UnsupportedFormat, e.to_string(), true))
    }
    fn parse(mut f: File) -> io::Result<Self> {
        let len = f.metadata()?.len();
        let header = bytes::<12>(&mut f)?;
        let (start, count, rate, planar, reverse) = match &header[..4] {
            b"DSD " => {
                f.rewind()?;
                let h = bytes::<92>(&mut f)?;
                let u32at = |i| u32::from_le_bytes(h[i..i + 4].try_into().unwrap());
                let u64at = |i| u64::from_le_bytes(h[i..i + 8].try_into().unwrap());
                if u64at(4) != 28
                    || u64at(12) != len
                    || &h[28..32] != b"fmt "
                    || u64at(32) != 52
                    || u32at(40) != 1
                    || u32at(44) != 0
                    || u32at(48) != 2
                    || u32at(52) != 2
                    || !matches!(u32at(60), 1 | 8)
                    || u32at(72) != 4096
                    || &h[80..84] != b"data"
                {
                    return Err(invalid());
                }
                let samples = u64at(64);
                let size = u64at(84);
                if samples % 8 != 0
                    || size < 12
                    || size > len - 80
                    || size - 12 != (samples / 8).div_ceil(4096) * 8192
                {
                    return Err(invalid());
                }
                (92, samples / 8, u32at(56), true, u32at(60) == 1)
            }
            b"FRM8" => {
                if u64::from_be_bytes(header[4..].try_into().unwrap()) != len - 12
                    || bytes::<4>(&mut f)? != *b"DSD "
                {
                    return Err(invalid());
                }
                let mut rate = 0;
                let mut stereo = false;
                let mut raw = false;
                let mut payload = None;
                let mut pos = 16;
                while pos < len {
                    let (tag, size, end) = chunk(&mut f, pos, len)?;
                    match &tag {
                        b"PROP" if size >= 4 && bytes::<4>(&mut f)? == *b"SND " => {
                            let mut at = pos + 16;
                            while at < end {
                                let (key, n, next) = chunk(&mut f, at, end)?;
                                match &key {
                                    b"FS  " if n == 4 => rate = u32::from_be_bytes(bytes(&mut f)?),
                                    b"CHNL" if n == 10 => {
                                        let channels = bytes::<10>(&mut f)?;
                                        stereo = channels == *b"\0\x02SLFTSRGT"
                                            || channels == *b"\0\x02MLFTMRGT";
                                    }
                                    b"CMPR" if n >= 4 => raw = bytes::<4>(&mut f)? == *b"DSD ",
                                    _ => {}
                                }
                                at = next + (n % 2);
                            }
                        }
                        b"DSD " if size % 2 == 0 && payload.is_none() => {
                            payload = Some((pos + 12, size / 2))
                        }
                        b"DST " | b"DSD " => return Err(invalid()),
                        _ => {}
                    }
                    pos = end + (size % 2);
                }
                if !stereo || !raw {
                    return Err(invalid());
                }
                let (start, count) = payload.ok_or_else(invalid)?;
                (start, count, rate, false, false)
            }
            _ => return Err(invalid()),
        };
        if count == 0
            || ![
                2822400, 3072000, 5644800, 6144000, 11289600, 12288000, 22579200, 24576000,
            ]
            .contains(&rate)
        {
            return Err(invalid());
        }
        Ok(Self {
            file: f,
            start,
            per_channel: count,
            pos: 0,
            planar,
            reverse,
            rate,
            block: vec![0; 8192],
            cached: None,
        })
    }
    pub fn aligned(&self) -> bool {
        self.per_channel % 2 == 0
    }
    pub fn duration(&self) -> Duration {
        Duration::from_secs_f64(self.per_channel as f64 * 8. / self.rate as f64)
    }
    pub fn seek(&mut self, time: Duration) {
        self.pos = ((time.as_secs_f64() * self.rate as f64 / 16.).floor() as u64)
            .saturating_mul(2)
            .min(self.per_channel);
    }
    pub fn pairs(&mut self, out: &mut Vec<[u8; 2]>) -> io::Result<()> {
        out.clear();
        if self.pos >= self.per_channel {
            return Ok(());
        }
        self.prime()?;
        let page = self.pos / 4096;
        self.copy_pairs(page, out);
        Ok(())
    }
    pub fn prime(&mut self) -> io::Result<()> {
        if self.pos >= self.per_channel {
            return Err(invalid());
        }
        let page = self.pos / 4096;
        if self.cached != Some(page) {
            self.file.seek(SeekFrom::Start(self.start + page * 8192))?;
            let n = if self.planar {
                8192
            } else {
                (self.per_channel - page * 4096).min(4096) as usize * 2
            };
            self.file.read_exact(&mut self.block[..n])?;
            self.cached = Some(page);
        }
        Ok(())
    }
    fn copy_pairs(&mut self, page: u64, out: &mut Vec<[u8; 2]>) {
        let end = ((page + 1) * 4096).min(self.per_channel);
        while self.pos < end {
            let i = (self.pos % 4096) as usize;
            let pair = if self.planar {
                [self.block[i], self.block[4096 + i]]
            } else {
                [self.block[i * 2], self.block[i * 2 + 1]]
            };
            out.push(if self.reverse {
                pair.map(u8::reverse_bits)
            } else {
                pair
            });
            self.pos += 1;
        }
    }
}
fn chunk(f: &mut File, pos: u64, limit: u64) -> io::Result<([u8; 4], u64, u64)> {
    if limit.saturating_sub(pos) < 12 {
        return Err(invalid());
    }
    f.seek(SeekFrom::Start(pos))?;
    let tag = bytes(f)?;
    let size = u64::from_be_bytes(bytes(f)?);
    if size > limit - pos - 12 {
        return Err(invalid());
    }
    Ok((tag, size, pos + 12 + size))
}
// DoP 1.1: byte 2 carries the oldest eight bits, byte 1 the newest.
// The marker belongs to the output stream, never to a file or packet.
pub(super) fn dop(pairs: &[[u8; 2]], marker: &mut u8, out: &mut Vec<i32>) {
    for pair in pairs.chunks(2) {
        let second = pair.get(1).copied().unwrap_or([0x69; 2]);
        for ch in 0..2 {
            out.push(i32::from_le_bytes([0, second[ch], pair[0][ch], *marker]));
        }
        *marker = !*marker;
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn stereo_files_normalize_to_identical_bytes() {
        let path = std::env::temp_dir().join(format!("spmusic-{}-dsd.dsf", std::process::id()));
        let mut b = vec![0u8; 92 + 8192];
        for (at, key) in [(0, b"DSD "), (28, b"fmt "), (80, b"data")] {
            b[at..at + 4].copy_from_slice(key);
        }
        for (at, value) in [
            (4, 28u32),
            (12, 8284),
            (32, 52),
            (40, 1),
            (48, 2),
            (52, 2),
            (56, 2822400),
            (60, 1),
            (64, 16),
            (72, 4096),
            (84, 8204),
        ] {
            b[at..at + 4].copy_from_slice(&value.to_le_bytes());
        }
        b[92..94].copy_from_slice(&[1, 2]);
        b[4188..4190].copy_from_slice(&[4, 8]);
        fn chunk(id: &[u8], data: &[u8]) -> Vec<u8> {
            [id, &(data.len() as u64).to_be_bytes(), data].concat()
        }
        let prop = [
            b"SND ".to_vec(),
            chunk(b"FS  ", &2822400u32.to_be_bytes()),
            chunk(b"CHNL", b"\0\x02SLFTSRGT"),
            chunk(b"CMPR", b"DSD "),
        ]
        .concat();
        let dff = chunk(
            b"FRM8",
            &[
                b"DSD ".to_vec(),
                chunk(b"PROP", &prop),
                chunk(b"DSD ", &[128, 32, 64, 16]),
            ]
            .concat(),
        );
        for file in [b, dff] {
            std::fs::write(&path, &file).unwrap();
            let mut reader = Dsd::open(&path).unwrap();
            let mut pairs = vec![];
            reader.pairs(&mut pairs).unwrap();
            assert_eq!(pairs, [[128, 32], [64, 16]]);
            reader.pairs(&mut pairs).unwrap();
            assert!(pairs.is_empty());
            drop(reader);
            use crate::audio::{
                preferences::Settings,
                render::{Clip, Pipeline, Shared},
            };
            use std::sync::Arc;
            let settings = Settings::test(serde_json::json!({
                "音频输出/输出设备":"USB DAC","USB DAC/绑定设备":"TP55",
                "USB DAC/输出驱动":"WASAPI 独占","USB DAC/WASAPI 独占/DSD 输出":"DoP",
                "USB DAC/WASAPI 独占/DoP 确认设备":"TP55"
            }));
            assert!(Clip::open(&path, Duration::ZERO, &Settings::default()).is_err());
            let first = Clip::open(&path, Duration::ZERO, &settings).unwrap();
            assert_eq!(first.spec.rate, 176400);
            let shared = Arc::new(Shared::new(Arc::default(), first.spec, 1.));
            shared.schedule(
                1,
                Some(Clip::open(&path, Duration::ZERO, &settings).unwrap()),
            );
            let mut pipeline = Pipeline::new(first, shared, &settings);
            for marker in [5, 250] {
                assert!(pipeline.next(24, 0).unwrap());
                assert_eq!(
                    pipeline.words,
                    [
                        i32::from_le_bytes([0, 64, 128, marker]),
                        i32::from_le_bytes([0, 16, 32, marker])
                    ]
                );
            }
            assert!(!pipeline.next(24, 0).unwrap());
            drop(pipeline);
            std::fs::write(&path, &file[..file.len() - 1]).unwrap();
            assert!(Dsd::open(&path).is_err());
        }
        std::fs::remove_file(path).unwrap();
    }
    #[test]
    fn dop_preserves_chronology_and_phase() {
        let mut m = 5;
        let mut out = vec![];
        dop(&[[0x80, 1], [2, 3]], &mut m, &mut out);
        dop(&[[4, 5], [6, 7]], &mut m, &mut out);
        assert_eq!(
            out.iter().map(|s| s.to_le_bytes()).collect::<Vec<_>>(),
            [[0, 2, 128, 5], [0, 3, 1, 5], [0, 6, 4, 250], [0, 7, 5, 250]]
        );
    }
}
