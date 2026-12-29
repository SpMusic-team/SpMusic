//! Shared output only. Stereo polyphase Blackman-windowed sinc interpolation.
use super::{preferences::Settings, source::AudioSource};
use rodio::Source;
use std::{collections::VecDeque, time::Duration};
const HALF: i64 = 24;
const PHASES: usize = 512;

struct Converter {
    inner: AudioSource,
    rate: u32,
    step: u64,
    position: u64,
    base: i64,
    read: i64,
    frames: VecDeque<[i16; 2]>,
    coefficients: Vec<Vec<f64>>,
    pending: Option<i16>,
    random: u32,
    dither: u8,
    last: [f64; 2],
}
fn kernel(ratio: f64) -> Vec<Vec<f64>> {
    (0..PHASES)
        .map(|p| {
            let mut taps: Vec<_> = (1 - HALF..=HALF)
                .map(|i| {
                    let x = std::f64::consts::PI * (i as f64 - p as f64 / PHASES as f64);
                    let w = x / HALF as f64;
                    let sinc = if x == 0. {
                        ratio
                    } else {
                        (x * ratio).sin() / x
                    };
                    sinc * (0.42 + 0.5 * w.cos() + 0.08 * (2. * w).cos())
                })
                .collect();
            let sum = taps.iter().sum::<f64>();
            for tap in &mut taps {
                *tap /= sum;
            }
            taps
        })
        .collect()
}
pub(super) fn convert(inner: AudioSource, prefs: &Settings, rate: u32) -> AudioSource {
    let input = inner.sample_rate();
    if input == rate
        || rate == 0
        || inner.channels() != 2
        || prefs.text("重采样/重采样类型", "高质量 Sinc") != "高质量 Sinc"
    {
        return inner;
    }
    let cutoff = prefs.number("重采样/重采样频率截止比率", 97., 80., 99.) / 100.;
    let dither = match prefs.text("重采样/抖动", "") {
        "矩形抖动（快）" => 1,
        "三角抖动（快）" => 2,
        "三角高通滤波抖动（快）" => 3,
        _ => 0,
    };
    Box::new(Converter {
        inner,
        rate,
        step: input as u64,
        position: 0,
        base: 0,
        read: 0,
        frames: VecDeque::new(),
        coefficients: kernel(cutoff * (rate as f64 / input as f64).min(1.)),
        pending: None,
        random: 0xb6a533e9,
        dither,
        last: [0.; 2],
    })
}
impl Converter {
    fn noise(&mut self) -> f64 {
        self.random ^= self.random << 13;
        self.random ^= self.random >> 17;
        self.random ^= self.random << 5;
        self.random as f64 / u32::MAX as f64 - 0.5
    }
}
impl Iterator for Converter {
    type Item = i16;
    fn next(&mut self) -> Option<i16> {
        if let Some(r) = self.pending.take() {
            return Some(r);
        }
        let i = (self.position / self.rate as u64) as i64;
        let phase =
            ((self.position % self.rate as u64) * PHASES as u64 / self.rate as u64) as usize;
        while self.read <= i + HALF {
            let Some(l) = self.inner.next() else { break };
            let r = self.inner.next()?;
            self.frames.push_back([l, r]);
            self.read += 1;
        }
        if i >= self.read {
            return None;
        }
        while self.base < i + 1 - HALF {
            self.frames.pop_front();
            self.base += 1;
        }
        let mut frame = [0.; 2];
        for (pair, tap) in self.frames.iter().zip(
            self.coefficients[phase]
                .iter()
                .skip((self.base - i + HALF - 1) as usize),
        ) {
            for ch in 0..2 {
                frame[ch] += pair[ch] as f64 * tap;
            }
        }
        for (ch, x) in frame.iter_mut().enumerate() {
            *x += match self.dither {
                1 => self.noise(),
                2 => self.noise() - self.noise(),
                3 => {
                    let n = self.noise();
                    n - std::mem::replace(&mut self.last[ch], n)
                }
                _ => 0.,
            };
        }
        self.position += self.step;
        self.pending = Some(frame[1].round() as i16);
        Some(frame[0].round() as i16)
    }
}
impl Source for Converter {
    fn channels(&self) -> u16 {
        2
    }
    fn sample_rate(&self) -> u32 {
        self.rate
    }
    fn total_duration(&self) -> Option<Duration> {
        self.inner.total_duration()
    }
    fn current_frame_len(&self) -> Option<usize> {
        None
    }
    fn try_seek(&mut self, pos: Duration) -> Result<(), rodio::source::SeekError> {
        self.inner.try_seek(pos)?;
        self.frames.clear();
        self.base = 0;
        self.position = 0;
        self.read = 0;
        self.pending = None;
        self.last = [0.; 2];
        Ok(())
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn stereo_and_duration() {
        let samples = rodio::buffer::SamplesBuffer::new(2, 44100, [1234i16, -5678].repeat(4410));
        let out: Vec<_> = convert(Box::new(samples), &Settings::default(), 48000).collect();
        assert_eq!(out.len(), 9600);
        assert!(out[100..9500].chunks_exact(2).all(|f| f == [1234, -5678]));
    }
}
