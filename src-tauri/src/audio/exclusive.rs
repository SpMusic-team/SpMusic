#[cfg(windows)]
use windows::{
    core::GUID,
    Win32::{Media::Audio::*, System::Com::*, UI::Shell::PropertiesSystem::PROPERTYKEY},
};

#[cfg(windows)]
fn endpoint_client(endpoint: &str) -> Result<IAudioClient, Box<dyn std::error::Error>> {
    // Called only from initialized COM apartments.
    unsafe {
        let enumerator: IMMDeviceEnumerator =
            CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
        let device = if endpoint.is_empty() {
            enumerator.GetDefaultAudioEndpoint(eRender, eConsole)?
        } else {
            let list = enumerator.EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE)?;
            let mut found = None;
            for i in 0..list.GetCount()? {
                let d = list.Item(i)?;
                let name = d
                    .OpenPropertyStore(STGM_READ)?
                    .GetValue(&PROPERTYKEY {
                        fmtid: GUID::from_u128(0xa45c254e_df1c_4efd_8020_67d146a850e0),
                        pid: 14,
                    })?
                    .to_string();
                if name == endpoint {
                    if found.is_some() {
                        return Err("存在同名设备".into());
                    }
                    found = Some(d)
                }
            }
            found.ok_or("指定设备不可用")?
        };
        let client: IAudioClient = device.Activate(CLSCTX_ALL, None)?;

        Ok(client)
    }
}

#[cfg(windows)]
fn supported_format(
    client: &IAudioClient,
    rate: u32,
    bits: u16,
    limit: &str,
) -> Option<WAVEFORMATEXTENSIBLE> {
    unsafe {
        let mut chosen = None;
        for width in [16u16, 24, 32] {
            if width < bits || (limit != "自动" && limit != format!("{width} bit")) {
                continue;
            }
            let align = width / 4;
            let mut format = WAVEFORMATEXTENSIBLE {
                Format: WAVEFORMATEX {
                    wFormatTag: 0xfffe,
                    nChannels: 2,
                    nSamplesPerSec: rate,
                    nAvgBytesPerSec: rate * align as u32,
                    nBlockAlign: align,
                    wBitsPerSample: width,
                    cbSize: 22,
                },
                Samples: WAVEFORMATEXTENSIBLE_0 {
                    wValidBitsPerSample: bits,
                },
                dwChannelMask: 3,
                SubFormat: GUID::from_u128(0x00000001_0000_0010_8000_00aa00389b71),
            };
            let ptr = std::ptr::addr_of!(format.Format);
            if client
                .IsFormatSupported(AUDCLNT_SHAREMODE_EXCLUSIVE, ptr, None)
                .0
                == 0
            {
                chosen = Some(format);
                break;
            }
            // Some drivers only accept all container bits marked valid. Zero
            // extension in the least significant positions leaves amplitude exact.
            for valid in [24, 32] {
                if valid <= bits || valid > width {
                    continue;
                }
                format.Samples.wValidBitsPerSample = valid;
                if client
                    .IsFormatSupported(
                        AUDCLNT_SHAREMODE_EXCLUSIVE,
                        std::ptr::addr_of!(format.Format),
                        None,
                    )
                    .0
                    == 0
                {
                    chosen = Some(format);
                    break;
                }
            }
            if chosen.is_some() {
                break;
            }
            if width == 16 {
                format.Format.wFormatTag = 1;
                format.Format.cbSize = 0;
                if client
                    .IsFormatSupported(
                        AUDCLNT_SHAREMODE_EXCLUSIVE,
                        std::ptr::addr_of!(format.Format),
                        None,
                    )
                    .0
                    == 0
                {
                    chosen = Some(format);
                    break;
                }
            }
        }

        chosen
    }
}

#[cfg(windows)]
pub(super) fn probe(endpoint: &str) -> Result<Vec<String>, String> {
    unsafe {
        CoInitializeEx(None, COINIT_MULTITHREADED)
            .ok()
            .map_err(|e| e.to_string())?;
    }
    let result = (|| {
        let client = endpoint_client(endpoint).map_err(|e| e.to_string())?;
        let mut rows = Vec::new();
        for rate in [
            32000, 44100, 48000, 88200, 96000, 176400, 192000, 352800, 384000, 705600, 768000,
        ] {
            let widths: Vec<_> = [16, 24, 32]
                .into_iter()
                .filter(|bits| {
                    supported_format(&client, rate, *bits, &format!("{bits} bit")).is_some()
                })
                .map(|b| b.to_string())
                .collect();
            if !widths.is_empty() {
                rows.push(format!(
                    "{} kHz · {} bit",
                    rate as f64 / 1000.,
                    widths.join(" / ")
                ))
            }
        }
        Ok(rows)
    })();
    unsafe {
        CoUninitialize();
    }
    result
}
use super::preferences::{record, Settings};
use std::{
    path::Path,
    sync::{
        atomic::{AtomicBool, Ordering::SeqCst},
        mpsc, Arc, Mutex,
    },
    thread,
    time::Duration,
};
#[derive(Default)]
struct Control {
    playing: AtomicBool,
    stop: AtomicBool,
    done: AtomicBool,
    error: Mutex<Option<String>>,
}
pub(super) struct Direct(Arc<Control>, Option<thread::JoinHandle<()>>);
impl Drop for Direct {
    fn drop(&mut self) {
        self.0.stop.store(true, SeqCst);
        if let Some(h) = self.1.take() {
            let _ = h.join();
        }
    }
}
impl Direct {
    pub fn play(&self) {
        self.0.playing.store(true, SeqCst)
    }
    pub fn pause(&self) {
        self.0.playing.store(false, SeqCst)
    }
    pub fn done(&self) -> bool {
        self.0.done.load(SeqCst)
    }
    pub fn error(&self) -> Option<String> {
        self.0.error.lock().unwrap().clone()
    }
    #[cfg(not(windows))]
    pub fn open(_: &Path, _: Duration, _: Settings) -> Result<Self, String> {
        Err("仅 Windows 支持 WASAPI 独占输出".into())
    }
    #[cfg(windows)]
    pub fn open(path: &Path, pos: Duration, prefs: Settings) -> Result<Self, String> {
        let path = path.to_owned();
        let control = Arc::new(Control::default());
        let state = control.clone();
        let (tx, rx) = mpsc::channel();
        let worker = thread::Builder::new()
            .name("pcm-exclusive".into())
            .spawn(move || {
                use windows::Win32::System::Com::*;
                let run = || -> Result<(), Box<dyn std::error::Error>> {
                    // COM interfaces are created, used and dropped on this thread.
                    unsafe {
                        CoInitializeEx(None, COINIT_MULTITHREADED).ok()?;
                    }
                    let result = render(&path, pos, &prefs, &state, &tx);
                    unsafe {
                        CoUninitialize();
                    }
                    result
                };
                if let Err(e) = run() {
                    let message = format!("WASAPI 独占失败，已停止输出：{e}");
                    record(message.clone());
                    *state.error.lock().unwrap() = Some(message.clone());
                    let _ = tx.send(Err(message));
                }
                state.done.store(true, SeqCst);
            })
            .map_err(|e| e.to_string())?;
        let direct = Self(control, Some(worker));
        rx.recv().map_err(|_| "独占线程中断")??;
        Ok(direct)
    }
}

// Symphonia signed conversions are left-aligned. Discard padding only.
fn pack(samples: &[i32], bytes: usize, out: &mut Vec<u8>) {
    for sample in samples {
        out.extend_from_slice(&sample.to_le_bytes()[4 - bytes..]);
    }
}
#[cfg(windows)]
fn render(
    path: &Path,
    pos: Duration,
    prefs: &Settings,
    state: &Control,
    ready: &mpsc::Sender<Result<(), String>>,
) -> Result<(), Box<dyn std::error::Error>> {
    use symphonia::core::{
        audio::{AudioBufferRef, SampleBuffer},
        codecs::*,
        formats::{SeekMode, SeekTo},
        io::MediaSourceStream,
        probe::Hint,
    };

    let stream = MediaSourceStream::new(Box::new(std::fs::File::open(path)?), Default::default());
    let mut fmt = symphonia::default::get_probe()
        .format(
            &Hint::new(),
            stream,
            &Default::default(),
            &Default::default(),
        )?
        .format;
    let track = fmt.default_track().ok_or("没有可用音轨")?;
    let id = track.id;
    let params = &track.codec_params;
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
        return Err("仅支持无损 FLAC、ALAC 或有符号整数 PCM".into());
    }
    let rate = params
        .sample_rate
        .filter(|n| (8000..=768000).contains(n))
        .ok_or("采样率无效")?;
    let bits = params
        .bits_per_sample
        .filter(|n| matches!(n, 16 | 24 | 32))
        .ok_or("需要明确的 16、24 或 32 位整数音源")? as u16;
    let layout = params.channels.ok_or("声道布局未知")?;
    if layout.bits() != 3 {
        return Err("严格输出仅支持左右双声道".into());
    }
    let mut decoder = symphonia::default::get_codecs().make(params, &Default::default())?;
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
            .ok_or("定位失败")? as usize;
    }
    let allowed = prefs.text(&prefs.key("允许的采样率"), "");
    if !allowed.is_empty()
        && !allowed.split('|').any(|s| {
            s.parse::<f64>()
                .is_ok_and(|n| (n * 1000.).round() == rate as f64)
        })
    {
        return Err(format!("{rate} Hz 不在允许列表中").into());
    }
    let limit = prefs.text(&prefs.key("采样位数"), "自动");
    let endpoint = prefs.endpoint()?;
    // Each candidate has the original valid precision. Wider containers add only zero LSBs.
    unsafe {
        let client = endpoint_client(endpoint)?;
        let chosen = supported_format(&client, rate, bits, limit);
        let format =
            chosen.ok_or_else(|| format!("设备不支持 {rate} Hz / {bits} bit 双声道独占输出"))?;
        let width = format.Format.wBitsPerSample;
        let stride = width as usize / 4;
        let ms = match prefs.text(&prefs.key("缓冲区大小"), "自动") {
            "低延迟" => 20,
            "大" => 120,
            "超大" => 250,
            _ => 60,
        };
        client.Initialize(
            AUDCLNT_SHAREMODE_EXCLUSIVE,
            0,
            ms * 10000,
            0,
            std::ptr::addr_of!(format.Format),
            None,
        )?;
        let frames = client.GetBufferSize()?;
        let output: IAudioRenderClient = client.GetService()?;
        let mut data = Vec::new();
        let mut cursor = 0;
        let mut eof = false;
        let mut running = false;
        let mut announced = false;
        while !state.stop.load(SeqCst) {
            let queued = client.GetCurrentPadding()?;
            if eof && queued == 0 {
                break;
            }
            // Prime before handing the stream to the playback transaction. A
            // small first packet at 768 kHz is not enough to survive a scheduler tick.
            if !announced && (queued == frames || eof) {
                let name = if endpoint.is_empty() {
                    "系统默认"
                } else {
                    endpoint
                };
                let description = format!(
                    "{name} · {rate} Hz · {bits} 位源 / {width} 位容器 · 2 声道 · {frames} 帧"
                );
                record(format!("WASAPI 独占已协商 · {description}"));
                ready.send(Ok(()))?;
                announced = true;
            }
            if announced && !state.playing.load(SeqCst) {
                if running {
                    client.Stop()?;
                    running = false;
                }
                thread::sleep(Duration::from_millis(3));
                continue;
            }
            if announced && !running {
                client.Start()?;
                running = true;
            }

            let free = (frames - queued) as usize;
            if free == 0 || eof {
                thread::sleep(Duration::from_millis(2));
                continue;
            }
            if cursor == data.len() {
                let packet = match fmt.next_packet() {
                    Ok(p) => p,
                    Err(symphonia::core::errors::Error::IoError(e))
                        if e.kind() == std::io::ErrorKind::UnexpectedEof =>
                    {
                        eof = true;
                        continue;
                    }
                    Err(e) => return Err(e.into()),
                };
                if packet.track_id() != id {
                    continue;
                }
                let buf = decoder.decode(&packet)?;
                let precision = match &buf {
                    AudioBufferRef::S16(_) => 16,
                    AudioBufferRef::S24(_) => 24,
                    AudioBufferRef::S32(_) => 32,
                    _ => 0,
                };
                if precision < bits || buf.spec().rate != rate || buf.spec().channels != layout {
                    return Err("解码格式不匹配".into());
                }
                let mut pcm = SampleBuffer::<i32>::new(buf.frames() as u64, *buf.spec());
                pcm.copy_interleaved_ref(buf);
                let discard = skip.min(pcm.len() / 2);
                skip -= discard;
                let samples = &pcm.samples()[discard * 2..];
                if samples.is_empty() {
                    continue;
                }
                if samples
                    .iter()
                    .any(|x| x.trailing_zeros() < 32 - bits as u32)
                {
                    return Err("解码精度超出标称位深".into());
                }
                data.clear();
                pack(samples, width as usize / 8, &mut data);
                cursor = 0;
            }
            let n = free.min((data.len() - cursor) / stride);
            // GetBuffer grants exactly n writable frames until ReleaseBuffer.
            let dst = output.GetBuffer(n as u32)?;
            std::ptr::copy_nonoverlapping(data[cursor..].as_ptr(), dst, n * stride);
            output.ReleaseBuffer(n as u32, 0)?;
            cursor += n * stride;
        }
        if running {
            client.Stop()?;
        }
        if !announced {
            return Err("没有可输出的 PCM 帧".into());
        }
    }
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn decoded_integer_pcm_roundtrips_without_a_float_intermediate() {
        use symphonia::core::{
            audio::{Channels, SampleBuffer},
            codecs::*,
            formats::Packet,
        };
        for (codec, bytes) in [
            (CODEC_TYPE_PCM_S16LE, 2),
            (CODEC_TYPE_PCM_S24LE, 3),
            (CODEC_TYPE_PCM_S32LE, 4),
        ] {
            let mut params = CodecParameters::new();
            params
                .for_codec(codec)
                .with_sample_rate(48000)
                .with_channels(Channels::FRONT_LEFT | Channels::FRONT_RIGHT)
                .with_bits_per_sample((bytes * 8) as u32)
                .with_max_frames_per_packet(1024);
            let mut decoder = symphonia::default::get_codecs()
                .make(&params, &Default::default())
                .unwrap();
            // Alternate left/right edge cases and a deterministic distribution of low bits.
            let mut samples = vec![0u32, 1, u32::MAX, 0x80000000, 0x7fffffff, 0x12345678];
            samples.extend((0..1024u32).map(|i| i.wrapping_mul(0x9e3779b9)));
            let raw: Vec<u8> = samples
                .iter()
                .flat_map(|n| n.to_le_bytes().into_iter().take(bytes))
                .collect();
            let packet = Packet::new_from_slice(0, 0, (samples.len() / 2) as u64, &raw);
            let decoded = decoder.decode(&packet).unwrap();
            let mut pcm = SampleBuffer::<i32>::new(decoded.frames() as u64, *decoded.spec());
            pcm.copy_interleaved_ref(decoded);
            for container in bytes..=4 {
                let mut rendered = Vec::new();
                pack(pcm.samples(), container, &mut rendered);
                assert_eq!(rendered.len(), samples.len() * container);
                for (expected, actual) in raw
                    .chunks_exact(bytes)
                    .zip(rendered.chunks_exact(container))
                {
                    assert_eq!(expected, &actual[container - bytes..]);
                    assert!(actual[..container - bytes].iter().all(|b| *b == 0));
                }
            }
        }
    }
    #[test]
    fn pcm_padding_preserves_low_bits() {
        for width in 2..=4 {
            let mut out = vec![];
            let shift = 32 - width * 8;
            for x in i16::MIN..=i16::MAX {
                pack(&[(x as i32) << 16], width, &mut out);
            }
            for (x, b) in (i16::MIN..=i16::MAX).zip(out.chunks_exact(width)) {
                let mut word = [0; 4];
                word[shift / 8..].copy_from_slice(b);
                assert_eq!(i32::from_le_bytes(word), (x as i32) << 16);
            }
        }
        let mut out = vec![];
        pack(&[0x12345600, -256, i32::MIN], 3, &mut out);
        assert_eq!(out, [0x56, 0x34, 0x12, 255, 255, 255, 0, 0, 128]);
    }
}

#[cfg(all(test, windows))]
mod integration {
    use super::*;
    #[test]
    #[ignore = "requires an available Windows render endpoint; uses silent PCM; set SPMUSIC_TEST_DRAIN to exercise Start and Stop"]
    fn negotiate_silent_pcm() {
        let path = std::env::temp_dir().join(format!("spmusic-{}-silent.wav", std::process::id()));
        let mut data = Vec::new();
        let mut successes = 0;
        let prefs = std::env::var("SPMUSIC_TEST_ENDPOINT")
            .map(Settings::for_endpoint)
            .unwrap_or_default();
        eprintln!("Endpoint: {:?}", prefs.endpoint());
        for rate in [
            44100u32, 48000, 88200, 96000, 176400, 192000, 352800, 384000, 705600, 768000,
        ] {
            for bits in [16u16, 24, 32] {
                data.clear();
                let align = bits / 4;
                let bytes_per_second = rate * align as u32;
                let size = bytes_per_second / 10;
                data.extend_from_slice(b"RIFF");
                data.extend_from_slice(&(size + 36).to_le_bytes());
                data.extend_from_slice(b"WAVEfmt ");
                data.extend_from_slice(&[16, 0, 0, 0, 1, 0, 2, 0]);
                data.extend_from_slice(&rate.to_le_bytes());
                data.extend_from_slice(&bytes_per_second.to_le_bytes());
                data.extend_from_slice(&align.to_le_bytes());
                data.extend_from_slice(&bits.to_le_bytes());
                data.extend_from_slice(b"data");
                data.extend_from_slice(&size.to_le_bytes());
                data.resize(44 + size as usize, 0);
                std::fs::write(&path, &data).unwrap();
                let direct = Direct::open(&path, Duration::ZERO, prefs.clone());
                std::fs::remove_file(&path).unwrap();
                match direct {
                    Ok(direct) => {
                        assert!(!direct.done());
                        if std::env::var_os("SPMUSIC_TEST_DRAIN").is_some() {
                            direct.play();
                            let start = std::time::Instant::now();
                            while !direct.done() && start.elapsed() < Duration::from_secs(3) {
                                thread::sleep(Duration::from_millis(5));
                            }
                            assert!(direct.done(), "{rate} Hz did not drain");
                            assert_eq!(direct.error(), None);
                        }
                        successes += 1;
                        eprintln!("{rate} Hz / {bits} bit accepted");
                    }
                    Err(e) => eprintln!("{rate} Hz / {bits} bit rejected: {e}"),
                }
            }
        }
        assert!(successes > 0, "No supported format on this endpoint");
    }
}
