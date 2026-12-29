use std::{
    collections::BTreeMap,
    fs,
    io::{Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    sync::atomic::{AtomicU64, Ordering},
    time::Duration,
};

use aes::{
    cipher::{generic_array::GenericArray, BlockEncrypt, KeyInit},
    Aes128,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use rodio::Source;

use super::{
    is_encrypted_audio_extension, open_decrypted_audio, qmc::QmcCipher, ximalaya, OpenOptions,
    READ_ONLY_ENCRYPTED_ERROR,
};
use crate::audio::{
    duration::decode_duration,
    info,
    metadata::read_metadata,
    playlist::{default_filters, has_supported_audio_extension, source_filters},
    playlist_cover,
    symphonia_source::SymphoniaAudioSource,
    tag_writer,
};

static NEXT_ID: AtomicU64 = AtomicU64::new(0);

struct TempDir(PathBuf);

impl TempDir {
    fn new(label: &str) -> Self {
        let dir = std::env::temp_dir().join(format!(
            "spmusic-encrypted-{label}-{}-{}",
            std::process::id(),
            NEXT_ID.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }

    fn write(&self, name: &str, bytes: &[u8]) -> PathBuf {
        let path = self.0.join(name);
        fs::write(&path, bytes).unwrap();
        path
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

/// 生成 3 秒 8 kHz 单声道 16-bit PCM WAV（约 48 KiB，刻意跨越 QMC 0x7fff 与 RC4 5120B 边界）。
fn synth_wav(sample_rate: u32, seconds: u32) -> Vec<u8> {
    let total_frames = sample_rate * seconds;
    let data_bytes = total_frames * 2;
    let mut out = Vec::with_capacity(44 + data_bytes as usize);
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&(36 + data_bytes).to_le_bytes());
    out.extend_from_slice(b"WAVEfmt ");
    out.extend_from_slice(&16u32.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes()); // PCM
    out.extend_from_slice(&1u16.to_le_bytes()); // mono
    out.extend_from_slice(&sample_rate.to_le_bytes());
    out.extend_from_slice(&(sample_rate * 2).to_le_bytes());
    out.extend_from_slice(&2u16.to_le_bytes());
    out.extend_from_slice(&16u16.to_le_bytes());
    out.extend_from_slice(b"data");
    out.extend_from_slice(&data_bytes.to_le_bytes());
    for i in 0..total_frames {
        let phase = (i as f32) * 440.0 * std::f32::consts::TAU / (sample_rate as f32);
        let sample = (phase.sin() * 12_000.0) as i16;
        out.extend_from_slice(&sample.to_le_bytes());
    }
    out
}

/// 最小合法 1x1 PNG 图片字节，用于测试 NCM 内嵌封面提取与描述。
const TINY_PNG: &[u8] = &[
    0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, b'I', b'H', b'D',
    b'R', 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x00, 0x00, 0x00, 0x90,
    0x77, 0x53, 0xde, 0x00, 0x00, 0x00, 0x0c, b'I', b'D', b'A', b'T', 0x08, 0xd7, 0x63, 0xf8,
    0xcf, 0xc0, 0x00, 0x00, 0x03, 0x01, 0x01, 0x00, 0x18, 0xdd, 0x8d, 0xb0, 0x00, 0x00, 0x00,
    0x00, b'I', b'E', b'N', b'D', 0xae, 0x42, 0x60, 0x82,
];

fn encrypt_aes128_ecb_pkcs7(plain: &[u8], key: &[u8; 16]) -> Vec<u8> {
    let pad = 16 - (plain.len() % 16);
    let mut data = plain.to_vec();
    data.resize(plain.len() + pad, pad as u8);
    let cipher = Aes128::new(GenericArray::from_slice(key));
    for chunk in data.chunks_exact_mut(16) {
        cipher.encrypt_block(GenericArray::from_mut_slice(chunk));
    }
    data
}

fn pack_ncm(audio: &[u8], meta_json: &str, cover: &[u8], frame_padding: usize) -> Vec<u8> {
    const KEY_CORE: [u8; 16] = [
        0x68, 0x7a, 0x48, 0x52, 0x41, 0x6d, 0x73, 0x6f, 0x35, 0x6b, 0x49, 0x6e, 0x62, 0x61, 0x78,
        0x57,
    ];
    const KEY_META: [u8; 16] = [
        0x23, 0x31, 0x34, 0x6c, 0x6a, 0x6b, 0x5f, 0x21, 0x5c, 0x5d, 0x26, 0x30, 0x55, 0x3c, 0x27,
        0x28,
    ];
    let raw_key = b"neteasecloudmusic1234567890abcdef";
    let mut key_enc = encrypt_aes128_ecb_pkcs7(raw_key, &KEY_CORE);
    for b in &mut key_enc {
        *b ^= 0x64;
    }

    let meta_plain = format!("music:{meta_json}");
    let meta_enc = encrypt_aes128_ecb_pkcs7(meta_plain.as_bytes(), &KEY_META);
    let mut meta_b64 = STANDARD.encode(meta_enc).into_bytes();
    for b in &mut meta_b64 {
        *b ^= 0x63;
    }
    let mut meta_block = b"163 key(Don't modify):".to_vec();
    meta_block.extend_from_slice(&meta_b64);

    let mut out = Vec::new();
    out.extend_from_slice(b"CTENFDAM");
    out.extend_from_slice(&[0u8; 2]);
    out.extend_from_slice(&(key_enc.len() as u32).to_le_bytes());
    out.extend_from_slice(&key_enc);
    out.extend_from_slice(&(meta_block.len() as u32).to_le_bytes());
    out.extend_from_slice(&meta_block);
    // 4-byte CRC32 + 1-byte gap
    out.extend_from_slice(&[0u8; 5]);
    let cover_frame_len = cover.len() + frame_padding;
    out.extend_from_slice(&(cover_frame_len as u32).to_le_bytes());
    out.extend_from_slice(&(cover.len() as u32).to_le_bytes());
    out.extend_from_slice(cover);
    out.resize(out.len() + frame_padding, 0xaa);

    let cipher = super::ncm::NcmCipher::from_key(&raw_key[17..]).unwrap();
    let mut enc_audio = audio.to_vec();
    cipher.decrypt(0, &mut enc_audio);
    out.extend_from_slice(&enc_audio);
    out
}

fn pack_kwm(audio: &[u8], key: u64, ext_field: &str) -> Vec<u8> {
    let mut header = vec![0u8; 0x400];
    header[..16].copy_from_slice(b"yeelion-kuwo-tme");
    let key_bytes = key.to_le_bytes();
    header[0x18..0x20].copy_from_slice(&key_bytes);
    let field_bytes = ext_field.as_bytes();
    header[0x30..0x30 + field_bytes.len()].copy_from_slice(field_bytes);
    let cipher = super::kwm::KwmCipher::from_key_bytes(&key_bytes);
    let mut enc = audio.to_vec();
    cipher.decrypt(0, &mut enc);
    header.extend_from_slice(&enc);
    header
}

fn pack_kgm_v3(audio: &[u8], is_vpr: bool) -> Vec<u8> {
    let magic = if is_vpr {
        [
            0x05, 0x28, 0xbc, 0x96, 0xe9, 0xe4, 0x5a, 0x43, 0x91, 0xaa, 0xbd, 0xd0, 0x7a, 0xf5,
            0x36, 0x31,
        ]
    } else {
        [
            0x7c, 0xd5, 0x32, 0xeb, 0x86, 0x02, 0x7f, 0x4b, 0xa8, 0xaf, 0xa6, 0x8e, 0x0f, 0xff,
            0x99, 0x14,
        ]
    };
    let crypto_key = *b"0123456789abcdef";
    let mut header = vec![0u8; 0x40];
    header[..16].copy_from_slice(&magic);
    header[0x10..0x14].copy_from_slice(&(0x40u32).to_le_bytes());
    header[0x14..0x18].copy_from_slice(&3u32.to_le_bytes());
    header[0x18..0x1c].copy_from_slice(&1u32.to_le_bytes());
    header[0x2c..0x3c].copy_from_slice(&crypto_key);

    // Construct inverse of KgmV3Cipher::decrypt:
    // dec: b ^= file; b ^= b << 4; b ^= slot; b ^= collapse;
    // Note `b ^= b << 4` is self-inverse in GF(2) (upper nibble flips by lower nibble once)!
    let slot_digest = md5::compute([0x6c, 0x2c, 0x2f, 0x27]).0;
    let file_digest = md5::compute(crypto_key).0;
    let swap_md5 = |d: &[u8]| -> [u8; 16] {
        let mut r = [0u8; 16];
        let mut i = 0;
        while i < 16 {
            r[i] = d[14 - i];
            r[i + 1] = d[15 - i];
            i += 2;
        }
        r
    };
    let slot_box = swap_md5(&slot_digest);
    let file_md5 = swap_md5(&file_digest);
    let mut file_box = [0u8; 17];
    file_box[..16].copy_from_slice(&file_md5);
    file_box[16] = 0x6b;

    let mut enc = audio.to_vec();
    for (i, byte) in enc.iter_mut().enumerate() {
        let pos = i as u32;
        let collapse = (pos as u8) ^ ((pos >> 8) as u8) ^ ((pos >> 16) as u8) ^ ((pos >> 24) as u8);
        let mut b = *byte;
        b ^= collapse;
        b ^= slot_box[i & 0x0f];
        b ^= b << 4;
        b ^= file_box[i % 17];
        *byte = b;
    }
    header.extend_from_slice(&enc);
    header
}

fn pack_xm(audio: &[u8], tag: &[u8; 4], plain_prefix: u32, mask: u8) -> Vec<u8> {
    let mut out = Vec::with_capacity(16 + audio.len());
    out.extend_from_slice(b"ifmt");
    out.extend_from_slice(tag);
    out.extend_from_slice(&[0xfe, 0xfe, 0xfe, 0xfe]);
    out.push(plain_prefix as u8);
    out.push((plain_prefix >> 8) as u8);
    out.push((plain_prefix >> 16) as u8);
    out.push(mask);
    for (i, &b) in audio.iter().enumerate() {
        out.push(if i as u32 >= plain_prefix { b ^ mask } else { b });
    }
    out
}

fn pack_ximalaya(audio: &[u8], is_x3m: bool) -> Vec<u8> {
    assert!(audio.len() >= 1024);
    let (table_bytes, key): (&[u8; 2048], &[u8]) = if is_x3m {
        (
            include_bytes!("x3m_scramble_table.bin"),
            b"3989d111aad5613940f4fc44b639b292",
        )
    } else {
        (include_bytes!("x2m_scramble_table.bin"), b"xmly")
    };
    let mut out = audio.to_vec();
    for dst_idx in 0..1024 {
        let src_idx = u16::from_le_bytes([table_bytes[dst_idx * 2], table_bytes[dst_idx * 2 + 1]]) as usize;
        out[src_idx] = audio[dst_idx] ^ key[dst_idx % key.len()];
    }
    out
}

fn assert_pcm_and_seek_equal(plain_path: &Path, encrypted_path: &Path, seek_ms: u64) {
    let plain_pcm: Vec<i16> = SymphoniaAudioSource::open_path(plain_path)
        .unwrap()
        .collect();
    let mut enc_src = SymphoniaAudioSource::open_path(encrypted_path).unwrap();
    let enc_pcm: Vec<i16> = enc_src.by_ref().collect();
    assert_eq!(
        enc_pcm, plain_pcm,
        "PCM mismatch for {}",
        encrypted_path.display()
    );

    let mut plain_seek = SymphoniaAudioSource::open_path(plain_path).unwrap();
    let mut enc_seek = SymphoniaAudioSource::open_path(encrypted_path).unwrap();
    let target = Duration::from_millis(seek_ms);
    plain_seek.try_seek(target).unwrap();
    enc_seek.try_seek(target).unwrap();
    let plain_tail: Vec<i16> = plain_seek.take(4096).collect();
    let enc_tail: Vec<i16> = enc_seek.take(4096).collect();
    assert_eq!(
        enc_tail, plain_tail,
        "seek mismatch at {seek_ms}ms for {}",
        encrypted_path.display()
    );
}

#[test]
fn extension_filters_include_encrypted_formats() {
    let audio = default_filters();
    let sources = source_filters();
    for ext in ["ncm", "qmc0", "qmcflac", "mflac", "mgg", "kwm", "kgm", "vpr", "xm", "x2m", "x3m", "tm6"] {
        assert!(audio[0].extensions.iter().any(|e| e == ext), "missing {ext} in default_filters");
        assert!(sources[0].extensions.iter().any(|e| e == ext), "missing {ext} in source_filters");
        assert!(has_supported_audio_extension(Path::new(&format!("song.{ext}"))));
        assert!(is_encrypted_audio_extension(Path::new(&format!("SONG.{}", ext.to_ascii_uppercase()))));
    }
    assert!(!is_encrypted_audio_extension(Path::new("song.flac")));
}

#[test]
fn ncm_end_to_end_metadata_cover_seek_and_readonly() {
    let dir = TempDir::new("ncm");
    let wav = synth_wav(8_000, 3);
    let plain_path = dir.write("plain.wav", &wav);
    let meta = r#"{"format":"wav","musicName":"夜曲","artist":[["周杰伦",6452],["合唱团",1]],"album":"十一月的萧邦","bitrate":128000,"duration":3000}"#;

    for (name, padding) in [("song.ncm", 0usize), ("padded.ncm", 37usize)] {
        let ncm_path = dir.write(name, &pack_ncm(&wav, meta, TINY_PNG, padding));
        assert_pcm_and_seek_equal(&plain_path, &ncm_path, 1500);
        assert_eq!(decode_duration(&ncm_path).unwrap(), Some(Duration::from_secs(3)));

        let metadata = read_metadata(&ncm_path, Some(&dir.0), None);
        assert_eq!(metadata.title.as_deref(), Some("夜曲"));
        assert_eq!(metadata.artist.as_deref(), Some("周杰伦 / 合唱团"));
        assert_eq!(metadata.album.as_deref(), Some("十一月的萧邦"));
        assert!(metadata.cover_art.is_some(), "expected NCM cover art");
        assert_eq!(
            metadata.audio_format.as_ref().and_then(|f| f.codec.as_deref()),
            Some("WAV")
        );

        let track_info = info::read(&ncm_path).unwrap();
        assert_eq!(track_info.tags.get("title").map(String::as_str), Some("夜曲"));
        assert_eq!(track_info.tags.get("artist").map(String::as_str), Some("周杰伦 / 合唱团"));

        // Playback option skips meta/cover parsing
        let fast = open_decrypted_audio(&ncm_path, OpenOptions::playback())
            .unwrap()
            .unwrap();
        assert!(fast.fallback_meta.is_none());

        // Cover extraction returns the embedded PNG via playlist_cover path
        let cover_bytes = playlist_cover::probe_thumbnail_cover_bytes(ncm_path.to_str().unwrap())
            .unwrap()
            .expect("NCM thumbnail cover bytes");
        assert_eq!(cover_bytes, TINY_PNG);

        // Strict read-only guard on tag_writer and info::save
        let before = fs::read(&ncm_path).unwrap();
        let err_embed = tag_writer::embed_lyrics(&ncm_path, "[00:00.00]test").unwrap_err();
        assert_eq!(err_embed, READ_ONLY_ENCRYPTED_ERROR);
        let mut changes = BTreeMap::new();
        changes.insert("title".to_owned(), "Modified".to_owned());
        let err_save = info::save(&ncm_path, &track_info.version, changes)
            .err()
            .expect("encrypted save must fail");
        assert_eq!(err_save, READ_ONLY_ENCRYPTED_ERROR);
        assert_eq!(fs::read(&ncm_path).unwrap(), before, "encrypted source must never be mutated");
    }
}

#[test]
fn qmc_kwm_kgm_xm_ximalaya_tm_end_to_end() {
    let dir = TempDir::new("multi");
    let wav = synth_wav(8_000, 3); // ~48 KiB > 0x7fff (32767) and multiple 5120B RC4 segments
    let plain_path = dir.write("plain.wav", &wav);

    // 1. QMCv1 static (> 0x7fff bytes)
    let mut qmc_static = wav.clone();
    QmcCipher::Static.decrypt(0, &mut qmc_static);
    let qmc_path = dir.write("track.qmc0", &qmc_static);
    assert_pcm_and_seek_equal(&plain_path, &qmc_path, 2200);

    // 2. QMCv2 STag returns clear unsupported error
    let mut stag = wav.clone();
    stag.extend_from_slice(b"STag");
    let stag_path = dir.write("locked.mflac", &stag);
    let stag_err = open_decrypted_audio(&stag_path, OpenOptions::playback())
        .err()
        .unwrap();
    assert_eq!(stag_err.kind(), std::io::ErrorKind::Unsupported);

    // 3. KWM v1 + plaintext fallback
    let kwm_path = dir.write("track.kwm", &pack_kwm(&wav, 9_876_543_210, "128kwav"));
    assert_pcm_and_seek_equal(&plain_path, &kwm_path, 1600);
    let plain_kwm = dir.write("plain.kwm", &wav);
    assert_pcm_and_seek_equal(&plain_path, &plain_kwm, 1000);

    // 4. KGM v3 & VPR + v5 unsupported error
    let kgm_path = dir.write("track.kgm", &pack_kgm_v3(&wav, false));
    assert_pcm_and_seek_equal(&plain_path, &kgm_path, 1800);
    let vpr_path = dir.write("track.vpr", &pack_kgm_v3(&wav, true));
    assert_pcm_and_seek_equal(&plain_path, &vpr_path, 1200);
    let mut v5 = pack_kgm_v3(&wav, false);
    v5[0x14..0x18].copy_from_slice(&5u32.to_le_bytes());
    let v5_path = dir.write("v5.kgm", &v5);
    assert_eq!(
        open_decrypted_audio(&v5_path, OpenOptions::playback())
            .err()
            .unwrap()
            .kind(),
        std::io::ErrorKind::Unsupported
    );

    // 5. Xiami XM
    let xm_path = dir.write("track.xm", &pack_xm(&wav, b" WAV", 64, 0x5a));
    assert_pcm_and_seek_equal(&plain_path, &xm_path, 1500);

    // 6. Ximalaya X2M & X3M
    let x2m_path = dir.write("track.x2m", &pack_ximalaya(&wav, false));
    let x3m_path = dir.write("track.x3m", &pack_ximalaya(&wav, true));
    assert_pcm_and_seek_equal(&plain_path, &x2m_path, 1400);
    assert_pcm_and_seek_equal(&plain_path, &x3m_path, 1400);
    assert_eq!(ximalaya::decrypt_header(&[0u8; 1024], &[0u16; 1024], b"x").len(), 1024);

    // 7. TM0 passthrough & TM6 M4A header replace
    let tm0_path = dir.write("track.tm0", &wav);
    assert_pcm_and_seek_equal(&plain_path, &tm0_path, 1000);
    let mut fake_m4a = b"\x00\x00\x00\x20ftypM4A \0\0\0\0M4A ".to_vec();
    fake_m4a.extend_from_slice(&vec![0x42u8; 64]);
    let mut tm6_bytes = fake_m4a.clone();
    tm6_bytes[..8].copy_from_slice(b"QQMU\x11\x22\x33\x44");
    let tm6_path = dir.write("track.tm6", &tm6_bytes);
    let mut tm6_reader = open_decrypted_audio(&tm6_path, OpenOptions::playback())
        .unwrap()
        .unwrap();
    let mut out = Vec::new();
    tm6_reader.reader.read_to_end(&mut out).unwrap();
    assert_eq!(out, fake_m4a);
    // Random seek inside replaced 8-byte header
    tm6_reader.reader.seek(SeekFrom::Start(4)).unwrap();
    let mut ftyp = [0u8; 4];
    tm6_reader.reader.read_exact(&mut ftyp).unwrap();
    assert_eq!(&ftyp, b"ftyp");
}

#[test]
fn qmc_reference_vectors_match_byte_for_byte_when_available() {
    let base = Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .join(".local-handoff/um-ref/unlock-music.dev/cli@v0.2.12/algo/qmc/testdata");
    if !base.is_dir() {
        return;
    }
    let dir = TempDir::new("qmc-ref");
    for (name, ext) in [
        ("mflac0_rc4", "mflac0"),
        ("mflac_rc4", "mflac"),
        ("mflac_map", "mflac"),
        ("mgg_map", "mgg"),
        ("qmc0_static", "qmc0"),
    ] {
        let mut raw = fs::read(base.join(format!("{name}_raw.bin"))).unwrap();
        let suffix = fs::read(base.join(format!("{name}_suffix.bin"))).unwrap();
        let target = fs::read(base.join(format!("{name}_target.bin"))).unwrap();
        raw.extend_from_slice(&suffix);
        let path = dir.write(&format!("{name}.{ext}"), &raw);

        let mut audio = open_decrypted_audio(&path, OpenOptions::playback())
            .unwrap_or_else(|e| panic!("{name} failed to open: {e}"))
            .unwrap();
        let mut decoded = Vec::new();
        audio.reader.read_to_end(&mut decoded).unwrap();
        assert_eq!(decoded, target, "reference vector mismatch for {name}");

        // Random seek into middle verifies RC4/Map O(1) seek accuracy on real vectors
        if target.len() > 256 {
            let off = (target.len() / 2) as u64;
            audio.reader.seek(SeekFrom::Start(off)).unwrap();
            let mut slice = vec![0u8; 128.min(target.len() - off as usize)];
            audio.reader.read_exact(&mut slice).unwrap();
            assert_eq!(slice, &target[off as usize..off as usize + slice.len()], "seek mismatch for {name}");
        }
    }
}
