//! The exclusive renderer owns the decoder. Strict PCM never enters the DSP bus.
use super::{
    dsd::{self, Dsd},
    dsp::{Bus, Processor},
    preferences::{record, Settings},
};
use std::{
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};
use symphonia::core::{
    audio::{AudioBufferRef, Channels, SampleBuffer},
    codecs::*,
    formats::{FormatOptions, FormatReader, SeekMode, SeekTo},
    io::MediaSourceStream,
    probe::Hint,
};
pub(super) type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Mode {
    Integer,
    Float,
    Dop,
    Native,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) struct Spec {
    pub rate: u32,
    pub bits: u16,
    pub mode: Mode,
}
struct Pcm {
    fmt: Box<dyn FormatReader>,
    decoder: Box<dyn Decoder>,
    id: u32,
    skip: u64,
    channels: Channels,
    samples: Vec<[f64; 2]>,
    cursor: usize,
    gain: f64,
}
enum Source {
    Pcm(Pcm),
    Dsd(Dsd),
}
pub(super) struct Clip {
    pub spec: Spec,
    source: Source,
    path: PathBuf,
    primed: Vec<i32>,
}
impl Clip {
    pub fn open(path: &Path, pos: Duration, prefs: &Settings) -> Result<Self> {
        if super::virtual_track::physical(path) != path
            || super::network::is_stream(&path.to_string_lossy())
        {
            return Err("连续独占输出需要本地完整音轨".into());
        }
        if dsd::is_dsd(path) {
            if !prefs.strict() {
                return Err("DSD 需要严格独占输出".into());
            }
            let mut reader = Dsd::open(path)?;
            let endpoint = if prefs.asio() {
                prefs.text(&format!("{}/ASIO 驱动", prefs.profile()), "")
            } else {
                prefs.endpoint()?
            };
            if endpoint.to_ascii_uppercase().contains("TP55")
                && !matches!(reader.rate, 2822400 | 5644800 | 11289600)
            {
                return Err("TP55 仅接受 DSD64、128 或 256".into());
            }
            reader.seek(pos);
            reader.prime()?;
            let native = prefs.native_dsd();
            if !native && !reader.aligned() {
                return Err("DoP 需要每声道完整的 16 位数据组".into());
            }
            if !native && !prefs.dop_confirmed() {
                return Err(
                    "DSD 需绑定专用设备并明确确认支持 DoP，或选择支持原生 DSD 的 ASIO 驱动".into(),
                );
            }
            let spec = if native {
                Spec {
                    rate: reader.rate / 8,
                    bits: 8,
                    mode: Mode::Native,
                }
            } else {
                Spec {
                    rate: reader.rate / 16,
                    bits: 24,
                    mode: Mode::Dop,
                }
            };
            if !native && spec.rate > 768000 {
                return Err("DoP 载波超过 768 kHz，需原生 DSD".into());
            }
            return Ok(Self {
                primed: vec![],
                spec,
                path: path.to_owned(),
                source: Source::Dsd(reader),
            });
        }
        let stream =
            MediaSourceStream::new(Box::new(std::fs::File::open(path)?), Default::default());
        let mut hint = Hint::new();
        if let Some(ext) = path.extension().and_then(|s| s.to_str()) {
            hint.with_extension(ext);
        }
        let mut fmt = symphonia::default::get_probe()
            .format(
                &hint,
                stream,
                &FormatOptions {
                    enable_gapless: true,
                    ..Default::default()
                },
                &Default::default(),
            )?
            .format;
        let track = fmt.default_track().ok_or("没有可用音轨")?;
        let id = track.id;
        let params = &track.codec_params;
        let rate = params
            .sample_rate
            .filter(|n| (8000..=768000).contains(n))
            .ok_or("采样率无效")?;
        let channels = params.channels.ok_or("声道布局未知")?;
        let (bits, mode, gain) = if prefs.float64() {
            if channels.bits() != 3 && channels.count() != 1 {
                return Err("64 位链路仅支持单声道或双声道".into());
            }
            let width = match prefs.text(&prefs.key("采样位数"), "自动") {
                "16 bit" => 16,
                "24 bit" => 24,
                "32 bit" => 32,
                _ => 16,
            };
            (
                width,
                Mode::Float,
                super::metadata::configured_gain64(path, prefs, false),
            )
        } else {
            if !matches!(
                params.codec,
                CODEC_TYPE_FLAC
                    | CODEC_TYPE_ALAC
                    | CODEC_TYPE_PCM_S16LE
                    | CODEC_TYPE_PCM_S24LE
                    | CODEC_TYPE_PCM_S32LE
                    | CODEC_TYPE_PCM_S16BE
                    | CODEC_TYPE_PCM_S24BE
                    | CODEC_TYPE_PCM_S32BE
            ) {
                return Err("严格模式仅支持无损整数 PCM、FLAC 和 ALAC".into());
            }
            if channels.bits() != 3 {
                return Err("严格输出仅支持左右双声道".into());
            }
            (
                params
                    .bits_per_sample
                    .filter(|n| matches!(n, 16 | 24 | 32))
                    .ok_or("位深未知或不受支持")? as u16,
                Mode::Integer,
                1.,
            )
        };
        let decoder = symphonia::default::get_codecs().make(params, &Default::default())?;
        let mut skip = 0;
        if !pos.is_zero() {
            if params.time_base != Some(symphonia::core::units::TimeBase::new(1, rate)) {
                return Err("无法精确定位此格式".into());
            }
            let seek = fmt.seek(
                SeekMode::Accurate,
                SeekTo::TimeStamp {
                    ts: (pos.as_secs_f64() * rate as f64).round() as u64,
                    track_id: id,
                },
            )?;
            skip = seek
                .required_ts
                .checked_sub(seek.actual_ts)
                .ok_or("定位失败")?;
        }
        let mut p = Pcm {
            fmt,
            decoder,
            id,
            skip,
            channels,
            samples: vec![],
            cursor: 0,
            gain,
        };
        let spec = Spec { rate, bits, mode };
        let mut primed = vec![];
        if !p.decode(spec, &mut primed)? {
            return Err("没有可播放的音频帧".into());
        }
        Ok(Self {
            path: path.to_owned(),
            spec,
            source: Source::Pcm(p),
            primed,
        })
    }
}
impl Pcm {
    fn decode(&mut self, spec: Spec, words: &mut Vec<i32>) -> Result<bool> {
        loop {
            let packet = match self.fmt.next_packet() {
                Ok(p) => p,
                Err(symphonia::core::errors::Error::IoError(e))
                    if e.kind() == std::io::ErrorKind::UnexpectedEof =>
                {
                    return Ok(false)
                }
                Err(e) => return Err(e.into()),
            };
            if packet.track_id() != self.id {
                continue;
            }
            let buf = self.decoder.decode(&packet)?;
            if buf.spec().rate != spec.rate || buf.spec().channels != self.channels {
                return Err("帧格式发生变化，已停止输出".into());
            }
            let discard = self.skip.min(buf.frames() as u64);
            self.skip -= discard;
            if discard == buf.frames() as u64 {
                continue;
            }
            if spec.mode == Mode::Integer {
                let precision = match &buf {
                    AudioBufferRef::S16(_) => 16,
                    AudioBufferRef::S24(_) => 24,
                    AudioBufferRef::S32(_) => 32,
                    _ => 0,
                };
                if precision < spec.bits {
                    return Err("解码精度不匹配".into());
                }
                let mut pcm = SampleBuffer::<i32>::new(buf.frames() as u64, *buf.spec());
                pcm.copy_interleaved_ref(buf);
                let samples = &pcm.samples()[discard as usize * 2..];
                if samples
                    .iter()
                    .any(|x| x.trailing_zeros() < 32 - spec.bits as u32)
                {
                    return Err("解码精度超出标称位深".into());
                }
                words.extend_from_slice(samples);
            } else {
                let mut pcm = SampleBuffer::<f64>::new(buf.frames() as u64, *buf.spec());
                pcm.copy_interleaved_ref(buf);
                self.samples.clear();
                self.cursor = 0;
                for frame in pcm
                    .samples()
                    .chunks_exact(self.channels.count())
                    .skip(discard as usize)
                {
                    let scale = 32768. * self.gain;
                    self.samples
                        .push([frame[0] * scale, frame[frame.len() - 1] * scale]);
                }
            }
            return Ok(true);
        }
    }
}
#[derive(Default)]
pub(super) struct Plan {
    pub next: Option<Clip>,
    pub crossed: Option<(PathBuf, Instant)>,
    pub revision: u64,
}
pub(super) struct Shared {
    pub plan: Mutex<Plan>,
    pub level: AtomicU64,
    pub bus: Arc<Bus>,
    pub spec: Spec,
}
impl Shared {
    pub fn new(bus: Arc<Bus>, spec: Spec, volume: f64) -> Self {
        Self {
            plan: Mutex::default(),
            level: AtomicU64::new(volume.to_bits()),
            bus,
            spec,
        }
    }
    pub fn schedule(&self, revision: u64, next: Option<Clip>) {
        let mut plan = self.plan.lock().unwrap();
        if revision < plan.revision {
            return;
        }
        plan.revision = revision;
        plan.next = next.filter(|clip| clip.spec == self.spec);
    }
}
pub(super) struct Pipeline {
    clip: Clip,
    pub shared: Arc<Shared>,
    processor: Option<Processor>,
    marker: u8,
    pairs: Vec<[u8; 2]>,
    pub words: Vec<i32>,
    rng: u32,
    dither: bool,
}
impl Pipeline {
    pub fn new(clip: Clip, shared: Arc<Shared>, prefs: &Settings) -> Self {
        let processor = (clip.spec.mode == Mode::Float)
            .then(|| Processor::new(clip.spec.rate, shared.bus.clone(), prefs));
        Self {
            clip,
            shared,
            processor,
            marker: 5,
            pairs: vec![],
            words: vec![],
            rng: 0xe4a24721,
            dither: prefs.flag("比特完美/浮点输出抖动", false),
        }
    }
    pub fn next(&mut self, width: u16, queued: u32) -> Result<bool> {
        self.words.clear();
        let spec = self.clip.spec;
        loop {
            match &mut self.clip.source {
                Source::Dsd(d) => {
                    d.pairs(&mut self.pairs)?;
                    if !self.pairs.is_empty() {
                        if spec.mode == Mode::Dop {
                            dsd::dop(&self.pairs, &mut self.marker, &mut self.words);
                        } else {
                            self.words
                                .extend(self.pairs.iter().flatten().map(|&v| (v as i32) << 24));
                        }
                        return Ok(true);
                    }
                }
                Source::Pcm(p) if spec.mode == Mode::Integer => {
                    if !self.clip.primed.is_empty() {
                        self.words.append(&mut self.clip.primed);
                        return Ok(true);
                    }
                    if p.decode(spec, &mut self.words)? {
                        return Ok(true);
                    }
                }
                Source::Pcm(p) => {
                    let processor = self.processor.as_mut().unwrap();
                    let level = f64::from_bits(self.shared.level.load(Ordering::Relaxed));
                    let scale = (1u64 << (width - 1)) as f64;
                    let mut failed = None;
                    let mut scratch = Vec::new();
                    for _ in 0..512 {
                        let frame = processor.frame(|| {
                            if p.cursor >= p.samples.len() {
                                match p.decode(spec, &mut scratch) {
                                    Ok(true) => {}
                                    Ok(false) => return None,
                                    Err(e) => {
                                        failed = Some(e);
                                        return None;
                                    }
                                }
                            }
                            let frame = p.samples[p.cursor];
                            p.cursor += 1;
                            Some(frame)
                        });
                        if let Some(e) = failed {
                            return Err(e);
                        }
                        let Some(frame) = frame else { break };
                        for sample in frame {
                            if !sample.is_finite() {
                                return Err("浮点处理产生非有限样本".into());
                            }
                            let mut noise = || {
                                self.rng ^= self.rng << 13;
                                self.rng ^= self.rng >> 17;
                                self.rng ^= self.rng << 5;
                                self.rng as f64 / u32::MAX as f64
                            };
                            let d = if self.dither && level > 0. {
                                noise() - noise()
                            } else {
                                0.
                            };
                            let v = (sample * level * (scale / 32768.) + d)
                                .round()
                                .clamp(-scale, scale - 1.);
                            self.words.push((v as i32) << (32 - width));
                        }
                    }
                    if !self.words.is_empty() {
                        return Ok(true);
                    }
                }
            }
            let mut plan = self.shared.plan.lock().unwrap();
            let Some(next) = plan.next.take() else {
                return Ok(false);
            };
            plan.crossed = Some((
                next.path.clone(),
                Instant::now() + Duration::from_secs_f64(queued as f64 / spec.rate as f64),
            ));
            drop(plan);
            self.clip = next;
            record(format!("连续输出 · {} Hz · 保持原设备缓冲", spec.rate));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn adjacent_files_preserve_every_word_including_low_bits() {
        let data: Vec<i32> = (1..=6034i32).map(|n| n.wrapping_mul(347681)).collect();
        let paths = [0, 1].map(|i| {
            std::env::temp_dir().join(format!("spmusic-{}-boundary-{i}.wav", std::process::id()))
        });
        for (samples, path) in [&data[..2050], &data[2050..]].into_iter().zip(&paths) {
            let size = samples.len() as u32 * 4;
            let mut b = b"RIFF".to_vec();
            b.extend((36 + size).to_le_bytes());
            b.extend(b"WAVEfmt ");
            b.extend([16, 0, 0, 0, 1, 0, 2, 0]);
            b.extend(44100u32.to_le_bytes());
            b.extend(352800u32.to_le_bytes());
            b.extend([8, 0, 32, 0]);
            b.extend(b"data");
            b.extend(size.to_le_bytes());
            b.extend(samples.iter().flat_map(|v| v.to_le_bytes()));
            std::fs::write(path, b).unwrap();
        }
        for floating in [false, true] {
            let prefs = Settings::test(
                serde_json::json!({"比特完美/64-bit 音频输出链路":floating,"比特完美/极致比特完美":!floating}),
            );
            let [first, next] = paths
                .each_ref()
                .map(|p| Clip::open(p, Duration::ZERO, &prefs).unwrap());
            let shared = Arc::new(Shared::new(
                Arc::default(),
                first.spec,
                if floating { 0.5 } else { 0.1 },
            ));
            shared.schedule(4, Some(next));
            shared.schedule(3, None);
            let mut pipeline = Pipeline::new(first, shared.clone(), &prefs);
            let mut got = vec![];
            while pipeline.next(32, 0).unwrap() {
                got.extend_from_slice(&pipeline.words);
            }
            let expected = data
                .iter()
                .map(|v| {
                    if floating {
                        (*v as f64 * 0.5).round() as i32
                    } else {
                        *v
                    }
                })
                .collect::<Vec<_>>();
            assert_eq!(got.len(), expected.len());
            assert_eq!(got.iter().zip(&expected).position(|(a, b)| a != b), None);
            assert_eq!(
                shared.plan.lock().unwrap().crossed.as_ref().unwrap().0,
                paths[1]
            );
        }
        for path in paths {
            std::fs::remove_file(path).unwrap();
        }
    }
}
