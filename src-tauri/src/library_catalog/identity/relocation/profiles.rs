use super::*;
use std::io::{Seek, SeekFrom};
use symphonia::core::{audio::SampleBuffer, io::MediaSourceStream, probe::Hint};

use rustfft::{num_complex::Complex32, FftPlanner};
use symphonia::core::formats::{SeekMode, SeekTo};
use symphonia::core::units::Time;

#[derive(Serialize)]
pub(crate) struct Profile {
    pub(super) seconds: f64,
    pub(super) levels: Vec<i16>,
    spectrum: Vec<i8>,
    windows: usize,
}

const FFT: usize = 2048;
const BANDS: [usize; 12] = [
    90, 140, 210, 310, 460, 680, 1000, 1480, 2200, 3200, 4700, 7000,
];

pub(super) fn decode(file: fs::File) -> Option<Profile> {
    let source = MediaSourceStream::new(Box::new(file), Default::default());
    let mut reader = symphonia::default::get_probe()
        .format(
            &Hint::new(),
            source,
            &Default::default(),
            &Default::default(),
        )
        .ok()?
        .format;
    let track = reader.default_track()?;
    let id = track.id;
    let params = &track.codec_params;
    let tb = params.time_base?;
    let time = tb.calc_time(params.n_frames?);
    let seconds = time.seconds as f64 + time.frac;
    if !(12.0..=7200.0).contains(&seconds) {
        return None;
    }
    let mut decoder = symphonia::default::get_codecs()
        .make(params, &Default::default())
        .ok()?;
    // Container padding can move otherwise identical samples across a
    // window boundary. Align anchors independently of the reported duration.
    let timeline = (seconds * 100.0).round() / 100.0;
    let windows = if timeline >= 36.0 { 3 } else { 1 };
    let per = if windows == 3 {
        50
    } else {
        ((timeline * 5.0).floor() as usize).saturating_sub(2)
    };
    let mut levels = Vec::new();
    let mut spectrum = Vec::new();
    let fft = FftPlanner::new().plan_fft_forward(FFT);
    let hann: Vec<_> = (0..FFT)
        .map(|i| 0.5 - 0.5 * (std::f32::consts::TAU * i as f32 / FFT as f32).cos())
        .collect();
    let mut buf = vec![Complex32::default(); FFT];
    for section in 0..windows {
        let start = match section {
            0 => 0.0,
            1 => timeline * 0.5 - 5.0,
            _ => timeline - 11.0,
        };
        let target = if section == 0 {
            0
        } else {
            let pos = reader
                .seek(
                    SeekMode::Accurate,
                    SeekTo::Time {
                        time: Time::from(start),
                        track_id: Some(id),
                    },
                )
                .ok()?;
            decoder.reset();
            pos.required_ts
        };
        let mut energy = 0.0_f64;
        let mut mono = Vec::new();
        let mut bands = [0.0f32; 12];
        let stop = levels.len() + per;
        for _ in 0..20000 {
            let packet = reader.next_packet().ok()?;
            if packet.track_id() != id {
                continue;
            }
            let audio = decoder.decode(&packet).ok()?;
            let spec = *audio.spec();
            let channels = spec.channels.count();
            if channels == 0
                || !(8000..=384000).contains(&spec.rate)
                || audio.capacity() > 2_000_000
            {
                return None;
            }
            let mut samples = SampleBuffer::<f32>::new(audio.capacity() as u64, spec);
            samples.copy_interleaved_ref(audio);
            let skip = tb.calc_time(target.saturating_sub(packet.ts()));
            let skip = ((skip.seconds as f64 + skip.frac) * spec.rate as f64).round() as usize;
            for frame in samples.samples().chunks_exact(channels).skip(skip) {
                let x = frame.iter().sum::<f32>() / channels as f32;
                if !x.is_finite() {
                    return None;
                }
                energy += f64::from(x).powi(2);
                mono.push(x);
                if mono.len() != spec.rate as usize / 5 {
                    continue;
                }
                levels
                    .push((100.0 * (energy / mono.len() as f64).max(1e-7).log10()).round() as i16);
                // Three Hann frames per window bound the FFT cost at high rates.
                for k in 0..3 {
                    let offset = k * mono.len().saturating_sub(FFT) / 2;
                    for (i, v) in buf.iter_mut().enumerate() {
                        *v = Complex32::new(
                            mono.get(offset + i).copied().unwrap_or_default() * hann[i],
                            0.0,
                        );
                    }
                    fft.process(&mut buf);
                    let mut band = 0;
                    for (i, value) in buf.iter().enumerate().take(FFT / 2).skip(1) {
                        let hz = i * spec.rate as usize / FFT;
                        while band < 12 && hz > BANDS[band] {
                            band += 1;
                        }
                        if band == 12 {
                            break;
                        }
                        bands[band] += value.norm_sqr();
                    }
                }
                let peak = bands.iter().copied().fold(1e-9, f32::max);
                spectrum.extend(bands.map(|p| (10.0 * (p / peak).max(1e-5).log10()).round() as i8));
                bands.fill(0.0);
                mono.clear();
                energy = 0.0;
                if levels.len() == stop {
                    break;
                }
            }
            if levels.len() == stop {
                break;
            }
        }
        if levels.len() != stop {
            return None;
        }
    }
    let active = levels.iter().filter(|&&v| v > -600).count();
    (active >= 40).then_some(Profile {
        seconds,
        levels,
        spectrum,
        windows,
    })
}

pub(super) fn checked(e: &Evidence) -> Option<Profile> {
    let mut file = fs::File::open(&e.native).ok()?;
    let before = attributes(&file)?;
    if before != (e.bytes, e.modified, e.object.clone()) {
        return None;
    }
    let mut hash = blake3::Hasher::new();
    hash.update_reader(&mut file).ok()?;
    if hash.finalize().to_hex().as_str() != e.hash {
        return None;
    }
    file.seek(SeekFrom::Start(0)).ok()?;
    let result = decode(file)?;
    (attributes(&fs::File::open(&e.native).ok()?)? == before).then_some(result)
}

pub(super) fn inputs(
    dir: &Path,
    settings: &LibraryFolderSettings,
    files: Vec<(String, String)>,
) -> Result<Vec<Option<Evidence>>> {
    if !enabled(dir)? {
        return Err("歌曲身份已停用".into());
    }
    let db = readonly(&dir.join(PRIMARY))?;
    let mut statement = db
        .prepare("SELECT data FROM observations WHERE path=?")
        .map_err(sql)?;
    use rusqlite::OptionalExtension;
    files
        .into_iter()
        .map(|(path, hash)| {
            let data: Option<String> = statement
                .query_row([&path], |row| row.get(0))
                .optional()
                .map_err(sql)?;
            let Some(data) = data else { return Ok(None) };
            let e: Evidence = serde_json::from_str(&data).map_err(|e| e.to_string())?;
            Ok((e.hash == hash
                && key(&e.native) == path
                && settings
                    .roots
                    .iter()
                    .any(|r| track_is_selected(r, Path::new(&r.path), Path::new(&e.native))))
            .then_some(e))
        })
        .collect()
}

#[tauri::command]
pub(crate) async fn library_audio_profiles(
    window: tauri::WebviewWindow,
    files: Vec<(String, String)>,
) -> Result<Vec<Option<Profile>>> {
    let dir = root(&window)?;
    if files.len() > 8 {
        return Err("单次最多比对八份文件".into());
    }
    let settings = window
        .state::<LibraryFolderRegistry>()
        .get()
        .map_err(|e| e.message)?;
    tauri::async_runtime::spawn_blocking(move || {
        let items = inputs(&dir, &settings, files)?;
        Ok(items
            .iter()
            .map(|item| item.as_ref().and_then(checked))
            .collect())
    })
    .await
    .map_err(|_| "音频比对中断")?
}
