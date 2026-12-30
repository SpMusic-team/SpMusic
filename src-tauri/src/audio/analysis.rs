use super::symphonia_source::SymphoniaAudioSource;
use ebur128::{EbuR128, Mode};
use rodio::Source;
use rustfft::{num_complex::Complex32, FftPlanner};
use serde::Serialize;
use std::path::Path;

const N: usize = 2048;
const HEIGHT: usize = 160;
const WIDTH: usize = 512;

#[derive(Serialize)]
pub(crate) struct Analysis {
    frames: u64,
    rate: u32,
    channels: usize,
    peak: f64,
    peak_time: f64,
    rms: f64,
    dc: f64,
    correlation: f64,
    balance: f64,
    side: f64,
    start: f64,
    end: f64,
    gap: f64,
    bands: [f64; 4],
    cutoff: f64,
    spectra: Vec<Vec<u8>>,
    levels: Vec<[f64; 3]>,
    true_peak: [f64; 2],
    momentary: Option<[f64; 2]>,
    short: Option<[f64; 2]>,
    loudness: Option<f64>,
    range: Option<f64>,
    clipped: u64,
}
fn db(power: f64) -> f64 {
    10.0 * power.max(1e-12).log10()
}

fn maximum(slot: &mut Option<[f64; 2]>, value: f64, time: f64) {
    if value.is_finite() && slot.is_none_or(|old| value > old[0]) {
        *slot = Some([value, time]);
    }
}

// Estimate DR from the loudest fifth of three-second RMS windows.
fn dynamic_range(blocks: &mut [f64], peak: f64) -> f64 {
    blocks.sort_unstable_by(|a, b| b.total_cmp(a));
    let loud = &blocks[..blocks.len().div_ceil(5)];
    (peak - db(2. * loud.iter().sum::<f64>() / loud.len() as f64))
        .max(0.)
        .round()
}

pub(crate) fn analyze(path: &Path) -> Result<Analysis, String> {
    let mut src = SymphoniaAudioSource::open_path(path).map_err(|e| e.to_string())?;
    let channels = src.channels() as usize;
    let rate = src.sample_rate();
    if rate == 0 || channels == 0 {
        return Err("无效的音频格式".into());
    }
    let hz = rate as f64;
    let expected = src
        .total_duration()
        .map(|d| (d.as_secs_f64() * hz) as u64)
        .unwrap_or(0);
    let mut stride = (expected / WIDTH as u64).max(N as u64);
    let mut spectra = vec![Vec::new(); channels.min(2)];
    let mut windows = vec![vec![Complex32::default(); N]; spectra.len()];
    let fft = FftPlanner::new().plan_fft_forward(N);
    let hann: Vec<_> = (0..N)
        .map(|i| 0.5 - 0.5 * (std::f32::consts::TAU * i as f32 / N as f32).cos())
        .collect();
    let mut meter = EbuR128::new(
        channels as u32,
        rate,
        Mode::I | Mode::LRA | Mode::TRUE_PEAK | Mode::HISTOGRAM,
    )
    .map_err(|e| e.to_string())?;
    let hop = (rate / 10).max(1) as usize * channels;
    let mut chunk = Vec::with_capacity(hop);
    let mut true_peak = None;
    let mut momentary = None;
    let mut short = None;
    let mut clipped = 0;
    let mut block_energy = [0.; 2];
    let mut blocks = [Vec::new(), Vec::new()];
    let mut bands = [0.; 4];
    let mut cutoff: f64 = 0.;
    let mut frames = 0u64;
    let mut peak = 0.;
    let mut at = 0;
    let mut sum = 0.;
    let mut energy = [0.; 2];
    let mut cross = 0.;
    let mut first = None;
    let mut last = 0;
    let mut gap = 0;
    'decode: loop {
        let mut pair = [0.; 2];
        let mut full_scale = false;
        for ch in 0..channels {
            let Some(s) = src.next() else { break 'decode };
            chunk.push(s);
            full_scale |= s == i16::MIN || s == i16::MAX;
            if ch < 2 {
                pair[ch] = s as f64 / 32768.;
            }
        }
        if channels == 1 {
            pair[1] = pair[0]
        }
        let pos = (frames % stride) as usize;
        for (ch, &v) in pair.iter().enumerate() {
            if v.abs() > peak {
                peak = v.abs();
                at = frames
            }
            if v.abs() > 0.001 {
                if first.is_some() {
                    gap = gap.max(frames.saturating_sub(last + 1))
                }
                first.get_or_insert(frames);
                last = frames;
            }
            sum += v;
            energy[ch] += v * v;
            block_energy[ch] += v * v;
            if (frames + 1) % (3 * rate as u64) == 0 {
                blocks[ch].push(block_energy[ch] / (3. * hz));
                block_energy[ch] = 0.;
            }
            if ch < windows.len() && pos < N {
                windows[ch][pos] = Complex32::new(v as f32 * hann[pos], 0.)
            }
        }
        cross += pair[0] * pair[1];
        clipped += u64::from(full_scale);
        frames += 1;
        if chunk.len() == hop {
            meter.add_frames_i16(&chunk).map_err(|e| e.to_string())?;
            chunk.clear();
            let time = frames as f64 / hz;
            for ch in 0..channels {
                let p = meter.prev_true_peak(ch as u32).map_err(|e| e.to_string())?;
                maximum(&mut true_peak, db(p * p), time);
            }
            if time >= 0.4 {
                maximum(
                    &mut momentary,
                    meter.loudness_momentary().map_err(|e| e.to_string())?,
                    time,
                );
            }
            if time >= 3. {
                maximum(
                    &mut short,
                    meter.loudness_shortterm().map_err(|e| e.to_string())?,
                    time,
                );
            }
        }
        if pos + 1 != N {
            continue;
        }
        for (samples, columns) in windows.iter_mut().zip(&mut spectra) {
            fft.process(samples);
            let mut column = [0u8; HEIGHT];
            let mut previous = 0;
            for (i, bin) in samples.iter().enumerate().take(N / 2 + 1).skip(1) {
                let freq = i as f64 * hz / N as f64;
                let power = bin.norm_sqr() as f64 * 16.0 / (N * N) as f64;
                let band = if freq < 60. {
                    0
                } else if freq < 250. {
                    1
                } else if freq < 4000. {
                    2
                } else {
                    3
                };
                bands[band] += power;
                let level = db(power);
                if level > -65. {
                    cutoff = cutoff.max(freq)
                }
                let row = ((freq / 20.).ln() / (hz / 40.).ln() * (HEIGHT - 1) as f64) as usize;
                let row = row.min(HEIGHT - 1);
                let intensity = ((level + 120.) * 255. / 120.) as u8;
                if row > previous + 1 {
                    column[previous + 1..row].fill(intensity);
                }
                column[row] = column[row].max(intensity);
                previous = row;
            }
            columns.extend_from_slice(&column);
        }
        // Bound memory even for files with missing or inaccurate duration.
        if spectra[0].len() >= 2 * WIDTH * HEIGHT {
            for columns in &mut spectra {
                for x in 0..WIDTH {
                    columns.copy_within(2 * x * HEIGHT..(2 * x + 1) * HEIGHT, x * HEIGHT)
                }
                columns.truncate(WIDTH * HEIGHT);
            }
            stride *= 2;
        }
    }
    if frames == 0 || frames + (rate as u64) < expected.saturating_mul(95) / 100 {
        return Err("音频解码不完整".into());
    }
    chunk.truncate(chunk.len() / channels * channels);
    if !chunk.is_empty() {
        meter.add_frames_i16(&chunk).map_err(|e| e.to_string())?;
    }
    let mut levels = Vec::new();
    for ch in 0..channels {
        let p = meter.true_peak(ch as u32).map_err(|e| e.to_string())?;
        maximum(&mut true_peak, db(p * p), frames as f64 / hz);
        if ch < 2 {
            let p = meter.sample_peak(ch as u32).map_err(|e| e.to_string())?;
            let channel_peak = db(p * p);
            let mean = energy[ch] / frames as f64;
            if blocks[ch].is_empty() {
                blocks[ch].push(mean)
            }
            levels.push([
                channel_peak,
                db(mean),
                dynamic_range(&mut blocks[ch], channel_peak),
            ]);
        }
    }
    let total = energy[0] + energy[1];
    let power = bands.iter().sum::<f64>().max(1e-12);
    Ok(Analysis {
        frames,
        rate,
        channels,
        levels,
        true_peak: true_peak.unwrap_or([db(peak * peak), at as f64 / hz]),
        momentary,
        short,
        clipped,
        loudness: meter.loudness_global().ok().filter(|v| v.is_finite()),
        range: meter.loudness_range().ok().filter(|v| v.is_finite()),
        peak: db(peak * peak),
        peak_time: at as f64 / hz,
        rms: db(total / (2. * frames as f64)),
        dc: sum * 50. / frames as f64,
        correlation: cross / (energy[0] * energy[1]).sqrt().max(1e-12),
        balance: db(energy[1]) - db(energy[0]),
        side: db(total - 2. * cross) - db(total + 2. * cross),
        start: first.unwrap_or(frames) as f64 / hz,
        end: frames.saturating_sub(last + 1) as f64 / hz,
        gap: gap as f64 / hz,
        bands: bands.map(|v| db(v / power)),
        cutoff,
        spectra,
    })
}
