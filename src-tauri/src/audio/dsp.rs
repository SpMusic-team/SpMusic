//! Per-source DSP. Only the parameter mailbox is shared between tracks.
use super::{
    error::{audio_error, AudioCommandError, AudioErrorCode},
    source::AudioSource,
};
use rodio::Source;
use serde::Deserialize;
use std::{
    f64::consts::PI,
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};

mod tempo;
type Frame = [f64; 2];

#[derive(Deserialize, Clone, Copy, Default, Debug)]
struct Band {
    hz: f64,
    gain: f64,
    q: f64,
    channel: u8,
    filter: u8,
}
#[derive(Deserialize, Default, Debug)]
struct Curve {
    graphic: bool,
    gain: f64,
    bass: f64,
    treble: f64,
    bands: Vec<Band>,
}
#[derive(Deserialize, Default, Debug)]
struct Mix {
    balance: f64,
    stereo: f64,
    mono: bool,
    tempo: bool,
    speed: f64,
}
#[derive(Deserialize, Default, Debug)]
pub(crate) struct Input {
    curve: Curve,
    eq: bool,
    tone: bool,
    limiter: bool,
    mix: Mix,
    reverb: bool,
    room: [f64; 7],
}

impl Input {
    pub(super) fn speed(&self) -> f64 {
        if self.mix.tempo {
            self.mix.speed
        } else {
            1.0
        }
    }
    fn valid(&self) -> bool {
        let c = &self.curve;
        (-15.0..=15.0).contains(&c.gain)
            && (0.0..=100.0).contains(&c.bass)
            && (0.0..=100.0).contains(&c.treble)
            && (0.5..=2.0).contains(&self.mix.speed)
            && (-1.0..=1.0).contains(&self.mix.balance)
            && (0.0..=100.0).contains(&self.mix.stereo)
            && self.room.iter().all(|v| (0.0..=1.0).contains(v))
            && c.bands.len() <= 32
            && (!c.graphic || !c.bands.is_empty())
            && c.bands.iter().all(|b| {
                (10.0..=24000.0).contains(&b.hz)
                    && (-15.0..=15.0).contains(&b.gain)
                    && (0.1..=20.0).contains(&b.q)
                    && b.channel <= 2
                    && b.filter <= 6
            })
    }
}
#[derive(Default)]
pub(super) struct Bus {
    version: AtomicU64,
    input: Mutex<Input>,
}
impl Bus {
    pub(super) fn publish(&self, input: Input) -> Result<(), AudioCommandError> {
        if !input.valid() {
            return Err(audio_error(
                AudioErrorCode::UnsupportedOperation,
                "音效参数超出允许范围",
                true,
            ));
        }
        let mut slot = self
            .input
            .lock()
            .map_err(|_| audio_error(AudioErrorCode::InternalError, "音效参数不可用", true))?;
        *slot = input;
        self.version.fetch_add(1, Ordering::Release);
        Ok(())
    }
}

// Normalized transposed direct form II. Filter IDs follow the editor's ordering.
// Parameter mode's 带通 is a peaking equalizer, so adding a 0 dB band is neutral.
#[derive(Clone, Copy, Default)]
struct Section {
    b: [f64; 3],
    a: [f64; 2],
    memory: [Frame; 2],
    channel: u8,
}
impl Section {
    fn design(band: Band, rate: f64) -> Self {
        let Band {
            hz,
            q,
            gain,
            filter,
            channel,
        } = band;
        let w = 2.0 * PI * hz.min(rate * 0.485) / rate;
        let (sn, cs) = w.sin_cos();
        let a = 10f64.powf(gain / 40.0);
        let alpha = sn / (2.0 * q);
        let v = a + 1.0;
        let u = a - 1.0;
        let k = 2.0 * a.sqrt() * alpha;
        let [b0, b1, b2, a0, a1, a2] = match filter {
            0 | 1 => {
                let sign = if filter == 0 { 1.0 } else { -1.0 };
                let b = (1.0 - sign * cs) * 0.5 * a * a;
                [b, 2.0 * sign * b, b, 1.0 + alpha, -2.0 * cs, 1.0 - alpha]
            }
            4 => [
                a * (v - u * cs + k),
                2.0 * a * (u - v * cs),
                a * (v - u * cs - k),
                v + u * cs + k,
                -2.0 * (u + v * cs),
                v + u * cs - k,
            ],
            5 => [
                a * (v + u * cs + k),
                -2.0 * a * (u + v * cs),
                a * (v + u * cs - k),
                v - u * cs + k,
                2.0 * (u - v * cs),
                v - u * cs - k,
            ],
            _ => {
                let width = match filter {
                    3 => sn * ((2f64.ln() / 2.0) * q * w / sn).min(8.0).sinh(),
                    6 => alpha,
                    _ => alpha * a.min(1.0 / a),
                };
                [
                    1.0 + width * a,
                    -2.0 * cs,
                    1.0 - width * a,
                    1.0 + width / a,
                    -2.0 * cs,
                    1.0 - width / a,
                ]
            }
        };
        Self {
            b: [b0 / a0, b1 / a0, b2 / a0],
            a: [a1 / a0, a2 / a0],
            channel,
            ..Self::default()
        }
    }
    #[inline]
    fn process(&mut self, x: &mut Frame) {
        for (i, s) in x.iter_mut().enumerate() {
            if self.channel != 0 && self.channel as usize != i + 1 {
                continue;
            }
            let y = self.b[0] * *s + self.memory[0][i];
            self.memory[0][i] = self.b[1] * *s - self.a[0] * y + self.memory[1][i];
            self.memory[1][i] = self.b[2] * *s - self.a[1] * y;
            *s = y;
        }
    }
}
#[derive(Clone)]
struct Chain {
    filters: [Section; 34],
    len: usize,
    gain: Frame,
    width: f64,
}
impl Default for Chain {
    fn default() -> Self {
        Self {
            filters: [Section::default(); 34],
            len: 0,
            gain: [1.0; 2],
            width: 1.0,
        }
    }
}
impl Chain {
    fn build(input: &Input, rate: f64, tuning: &Tuning) -> Self {
        let mut out = Self::default();
        let c = &input.curve;
        let m = &input.mix;
        let gain = if input.eq && !tuning.disabled {
            10f64.powf((c.gain + tuning.headroom) / 20.0)
        } else {
            1.0
        };
        out.gain = [
            gain * (1.0 - m.balance.max(0.0)),
            gain * (1.0 + m.balance.min(0.0)),
        ];
        out.width = if m.mono { 0.0 } else { 1.0 + m.stereo / 100.0 };
        let mut push = |b: Band| {
            if b.gain != 0.0 || b.filter < 2 {
                out.filters[out.len] = Section::design(b, rate);
                out.len += 1;
            }
        };
        if input.eq && !tuning.disabled {
            for &b in &c.bands {
                if c.graphic {
                    if b.hz < rate * 0.5 {
                        let ratio = 800f64.powf(1.0 / (c.bands.len().max(2) - 1) as f64);
                        push(Band {
                            filter: 6,
                            channel: 0,
                            q: ratio.sqrt() / (ratio - 1.0),
                            ..b
                        })
                    }
                } else {
                    push(b)
                }
            }
        }
        if input.tone && !tuning.disabled {
            for (filter, (hz, q), level) in [(4, tuning.bass, c.bass), (5, tuning.treble, c.treble)]
            {
                if hz >= rate / 2. {
                    continue;
                }
                push(Band {
                    filter,
                    hz,
                    gain: level * 0.15,
                    q,
                    channel: 0,
                })
            }
        }
        out
    }
    fn process(&mut self, mut x: Frame) -> Frame {
        for filter in &mut self.filters[..self.len] {
            filter.process(&mut x)
        }
        let side = (x[0] - x[1]) * 0.5 * (self.width - 1.0);
        [(x[0] + side) * self.gain[0], (x[1] - side) * self.gain[1]]
    }
}

// Four decorrelated feedback delays with a damped orthogonal mixing matrix.
struct Room {
    ring: Vec<[f64; 4]>,
    early: Vec<Frame>,
    pos: usize,
    written: usize,
    damp: [f64; 4],
    rate: f64,
}
impl Room {
    fn new(rate: f64) -> Self {
        let n = (rate * 0.22) as usize + 2;
        Self {
            ring: vec![[0.; 4]; n],
            early: vec![[0.; 2]; n],
            pos: 0,
            written: 0,
            damp: [0.; 4],
            rate,
        }
    }
    fn reset(&mut self) {
        self.written = 0;
        self.damp = [0.; 4]
    }
    fn process(&mut self, x: Frame, p: [f64; 7]) -> Frame {
        let [wet, delay, filter, early_mix, decay, size, mix] = p;
        if mix == 0.0 {
            self.reset();
            return x;
        }
        let n = self.ring.len();
        let read = |lag: usize| (self.pos + n - lag) % n;
        let lag = (delay * self.rate * 0.2) as usize;
        let early = if lag == 0 {
            x
        } else if self.written >= lag {
            self.early[read(lag)]
        } else {
            [0.; 2]
        };
        let mut y = [0.; 4];
        for (i, ms) in [29.7, 37.1, 41.1, 43.7].iter().enumerate() {
            let d = (self.rate * ms * 0.001 * (0.45 + size * 2.0)) as usize;
            let sample = if self.written >= d {
                self.ring[read(d)][i]
            } else {
                0.
            };
            self.damp[i] += (sample - self.damp[i]) * (1.0 - filter * 0.94);
            y[i] = self.damp[i];
        }
        let sum = y.iter().sum::<f64>() * 0.5;
        for i in 0..4 {
            self.ring[self.pos][i] = early[i % 2] + (sum - y[i]) * (0.15 + decay * 0.8)
        }
        self.early[self.pos] = x;
        self.written = (self.written + 1).min(n);
        self.pos = (self.pos + 1) % n;
        std::array::from_fn(|i| {
            x[i] * (1.0 - mix) + mix * (early[i] * early_mix + wet * (y[i] + y[i + 2]) * 0.5)
        })
    }
}

#[derive(Default)]
struct Tuning {
    disabled: bool,
    bass: (f64, f64),
    treble: (f64, f64),
    headroom: f64,
}
struct DspSource {
    inner: AudioSource,
    pending: Option<i16>,
    processor: Processor,
}
pub(super) struct Processor {
    tuning: Tuning,
    bus: Arc<Bus>,
    revision: u64,
    countdown: u8,

    chain: Chain,
    previous: Chain,
    fade: usize,
    fade_len: usize,
    rate: f64,
    speed: f64,
    tempo: tempo::Tempo,
    room: Room,
    params: [f64; 7],
    limiter: bool,
    level: f64,
    release: f64,
}
#[cfg(test)]
pub(super) fn wrap(inner: AudioSource, bus: Arc<Bus>) -> AudioSource {
    configured(inner, bus, &super::preferences::Settings::default())
}
pub(super) fn configured(
    inner: AudioSource,
    bus: Arc<Bus>,
    prefs: &super::preferences::Settings,
) -> AudioSource {
    let processor = Processor::new(inner.sample_rate(), bus, prefs);
    Box::new(DspSource {
        inner,
        processor,
        pending: None,
    })
}
impl Processor {
    pub(super) fn new(hz: u32, bus: Arc<Bus>, prefs: &super::preferences::Settings) -> Self {
        let tuning = Tuning {
            disabled: prefs.flag(&prefs.key("禁用 均衡器/音调 效果"), false),
            bass: (
                prefs.number("音调/低音频率", 90., 20., 500.),
                prefs.number("音调/低音 Q", 0.8, 0.1, 3.),
            ),
            treble: (
                prefs.number("音调/高音频率", 10000., 1000., 20000.),
                prefs.number("音调/高音 Q", 0.6, 0.1, 3.),
            ),
            headroom: prefs.number("均衡器/前级预留余量", 0., -10., 0.),
        };
        let rate = hz.clamp(1000, 768000) as f64;
        Self {
            tuning,
            bus,
            revision: u64::MAX,
            countdown: 0,

            chain: Chain::default(),
            previous: Chain::default(),
            fade: 0,
            fade_len: (rate * 0.005) as usize,
            rate,
            speed: 1.0,
            tempo: tempo::Tempo::new(rate),
            room: Room::new(rate),
            params: [0.; 7],
            limiter: false,
            level: 1.,
            release: 1.0 - (-1. / (0.08 * rate)).exp(),
        }
    }
    fn update(&mut self) {
        let version = self.bus.version.load(Ordering::Acquire);
        if self.revision == version || self.fade > 0 {
            return;
        }
        // Never wait for the command thread, even on a live stream.
        let Ok(input) = self.bus.input.try_lock() else {
            return;
        };
        self.speed = input.speed();
        self.limiter = input.limiter;
        self.params = if input.reverb { input.room } else { [0.; 7] };
        let mut next = Chain::build(&input, self.rate, &self.tuning);
        for (a, b) in self.chain.filters[..self.chain.len]
            .iter()
            .zip(&mut next.filters[..next.len])
        {
            if a.channel == b.channel && a.a == b.a && a.b == b.b {
                b.memory = a.memory
            }
        }
        self.previous = std::mem::replace(&mut self.chain, next);
        self.fade = if self.revision == u64::MAX {
            0
        } else {
            self.fade_len
        };
        self.revision = version;
    }
    pub(super) fn frame(&mut self, pull: impl FnMut() -> Option<Frame>) -> Option<Frame> {
        if self.countdown == 0 {
            self.update();
            self.countdown = 64
        }
        self.countdown -= 1;
        let raw = self.tempo.next(pull, self.speed)?;
        let mut x = self.chain.process(raw);
        if self.fade > 0 {
            let old = self.previous.process(raw);
            let t = self.fade as f64 / self.fade_len as f64;
            for i in 0..2 {
                x[i] += (old[i] - x[i]) * t
            }
            self.fade -= 1;
        }
        x = self.room.process(x, self.params);
        if self.limiter {
            // Signed PCM has one more negative value. Preserve both full-scale
            // endpoints without unnecessarily attenuating the other channel.
            let peak = (x[0].max(x[1]) / 32767.0).max(-x[0].min(x[1]) / 32768.0);
            self.level = (self.level + (1.0 - self.level) * self.release).min(1.0 / peak.max(1.0));
        } else {
            self.level = 1.0
        }
        Some(x.map(|sample| sample * self.level))
    }
}
impl Iterator for DspSource {
    type Item = i16;
    fn next(&mut self) -> Option<i16> {
        if let Some(right) = self.pending.take() {
            return Some(right);
        }
        let [l, r] = self
            .processor
            .frame(|| tempo::read(&mut self.inner))?
            .map(|s| s.round() as i16);
        self.pending = Some(r);
        Some(l)
    }
}
impl Source for DspSource {
    fn channels(&self) -> u16 {
        2
    }
    fn sample_rate(&self) -> u32 {
        self.inner.sample_rate()
    }
    fn current_frame_len(&self) -> Option<usize> {
        None
    }
    fn total_duration(&self) -> Option<Duration> {
        self.inner.total_duration()
    }
    fn try_seek(&mut self, position: Duration) -> Result<(), rodio::source::SeekError> {
        self.inner.try_seek(position)?;
        self.pending = None;
        self.processor.tempo.reset();
        self.processor.room.reset();
        self.processor.level = 1.;
        self.processor.countdown = 0;
        self.processor.fade = 0;
        self.processor.revision = u64::MAX;
        self.processor.chain = Chain::default();
        Ok(())
    }
}

#[cfg(test)]
mod tests;
