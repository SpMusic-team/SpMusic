use super::*;
use std::io::{Seek, SeekFrom};
use symphonia::core::{audio::SampleBuffer, io::MediaSourceStream, probe::Hint};

#[derive(Serialize)]
pub(crate) struct Profile {
    pub(super) seconds: f64,
    pub(super) levels: Vec<i16>,
}

// 200 ms windows. Differences in dB remove uniform gain; compare only
// moving passages so long silences cannot count as strong evidence.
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
    let time = params.time_base?.calc_time(params.n_frames?);
    let seconds = time.seconds as f64 + time.frac;
    if !(12.0..=7200.0).contains(&seconds) {
        return None;
    }
    let mut decoder = symphonia::default::get_codecs()
        .make(params, &Default::default())
        .ok()?;
    let mut energy = 0.0_f64;
    let mut count = 0;
    let mut levels = Vec::new();
    for _ in 0..20000 {
        let Ok(packet) = reader.next_packet() else {
            break;
        };
        if packet.track_id() != id {
            continue;
        }
        let audio = decoder.decode(&packet).ok()?;
        let spec = *audio.spec();
        let window = (spec.rate as usize / 5) * spec.channels.count();
        if window == 0 || audio.capacity() > 2_000_000 {
            return None;
        }
        let mut samples = SampleBuffer::<f32>::new(audio.capacity() as u64, spec);
        samples.copy_interleaved_ref(audio);
        for &x in samples.samples() {
            if !x.is_finite() {
                return None;
            }
            energy += f64::from(x).powi(2);
            count += 1;
            if count == window {
                levels.push((100.0 * (energy / window as f64).max(1e-7).log10()).round() as i16);
                if levels.len() == 150 {
                    break;
                }
                count = 0;
                energy = 0.0;
            }
        }
        if levels.len() == 150 {
            break;
        }
    }
    let active = levels
        .windows(2)
        .filter(|p| p[0] > -600 && p[1] > -600 && p[0].abs_diff(p[1]) >= 5)
        .count();
    (levels.len() >= 59 && active >= 20).then_some(Profile { seconds, levels })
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
