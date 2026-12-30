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

/// 纯 Rust 32 轮（16 双轮）大端序 TEA 单块加密，用于构造真实 QMCv2 EKey 端到端测试样本。
fn tea_encrypt_block(src: &[u8], key: &[u8; 16]) -> [u8; 8] {
    let mut v0 = u32::from_be_bytes([src[0], src[1], src[2], src[3]]);
    let mut v1 = u32::from_be_bytes([src[4], src[5], src[6], src[7]]);
    let k0 = u32::from_be_bytes([key[0], key[1], key[2], key[3]]);
    let k1 = u32::from_be_bytes([key[4], key[5], key[6], key[7]]);
    let k2 = u32::from_be_bytes([key[8], key[9], key[10], key[11]]);
    let k3 = u32::from_be_bytes([key[12], key[13], key[14], key[15]]);
    const DELTA: u32 = 0x9e37_79b9;
    let mut sum = 0u32;
    for _ in 0..16 {
        sum = sum.wrapping_add(DELTA);
        v0 = v0.wrapping_add(
            v1.wrapping_shl(4).wrapping_add(k0)
                ^ v1.wrapping_add(sum)
                ^ v1.wrapping_shr(5).wrapping_add(k1),
        );
        v1 = v1.wrapping_add(
            v0.wrapping_shl(4).wrapping_add(k2)
                ^ v0.wrapping_add(sum)
                ^ v0.wrapping_shr(5).wrapping_add(k3),
        );
    }
    let mut dst = [0u8; 8];
    dst[0..4].copy_from_slice(&v0.to_be_bytes());
    dst[4..8].copy_from_slice(&v1.to_be_bytes());
    dst
}

fn encrypt_tencent_tea(plain: &[u8], key: &[u8; 16]) -> Vec<u8> {
    let pad_len = (8 - ((plain.len() + 10) % 8)) % 8;
    let mut padded = Vec::with_capacity(1 + pad_len + 2 + plain.len() + 7);
    padded.push(pad_len as u8);
    padded.resize(1 + pad_len + 2, 0x33);
    padded.extend_from_slice(plain);
    padded.resize(padded.len() + 7, 0);

    let mut out = vec![0u8; padded.len()];
    let mut prev_plain = [0u8; 8];
    let mut prev_cipher = [0u8; 8];
    for (i, chunk) in padded.chunks_exact(8).enumerate() {
        let mut xored = [0u8; 8];
        for j in 0..8 {
            xored[j] = chunk[j] ^ prev_cipher[j];
        }
        let mut enc = tea_encrypt_block(&xored, key);
        for j in 0..8 {
            enc[j] ^= prev_plain[j];
        }
        out[i * 8..i * 8 + 8].copy_from_slice(&enc);
        prev_plain = xored;
        prev_cipher = enc;
    }
    out
}

fn pack_qmc2_ekey(decoded_key: &[u8]) -> Vec<u8> {
    assert!(decoded_key.len() >= 8);
    let prefix = &decoded_key[..8];
    let mut simple_key = [0u8; 8];
    for (i, slot) in simple_key.iter_mut().enumerate() {
        let tmp = (106.0_f64 + (i as f64) * 0.1).tan();
        *slot = (tmp.abs() * 100.0) as u8;
    }
    let mut tea_key = [0u8; 16];
    for i in 0..8 {
        tea_key[i * 2] = simple_key[i];
        tea_key[i * 2 + 1] = prefix[i];
    }
    let mut raw = Vec::with_capacity(8 + decoded_key.len() + 16);
    raw.extend_from_slice(prefix);
    raw.extend_from_slice(&encrypt_tencent_tea(&decoded_key[8..], &tea_key));
    STANDARD.encode(raw).into_bytes()
}

fn pack_qmc2_file(audio: &[u8], decoded_key: &[u8], use_qtag: bool) -> Vec<u8> {
    let mut cipher = QmcCipher::from_decoded_key(decoded_key.to_vec()).unwrap();
    let mut out = audio.to_vec();
    cipher.decrypt(0, &mut out);
    let ekey = pack_qmc2_ekey(decoded_key);
    if use_qtag {
        let meta = format!("{},123456,2", std::str::from_utf8(&ekey).unwrap());
        let meta_bytes = meta.as_bytes();
        out.extend_from_slice(meta_bytes);
        out.extend_from_slice(&(meta_bytes.len() as u32).to_be_bytes());
        out.extend_from_slice(b"QTag");
    } else {
        out.extend_from_slice(&ekey);
        out.extend_from_slice(&(ekey.len() as u32).to_le_bytes());
    }
    out
}

#[test]
fn kwm_format_extension_strips_bitrate_unit_prefix() {
    assert_eq!(super::kwm::parse_format_extension(b"128kmp3\0").as_deref(), Some("mp3"));
    assert_eq!(super::kwm::parse_format_extension(b"320kmp3\0").as_deref(), Some("mp3"));
    assert_eq!(super::kwm::parse_format_extension(b"2000kflac").as_deref(), Some("flac"));
    assert_eq!(super::kwm::parse_format_extension(b"128kwav\0").as_deref(), Some("wav"));
    assert_eq!(super::kwm::parse_format_extension(b"320kbpsmp3"), Some("mp3".to_owned()));
    assert_eq!(super::kwm::parse_format_extension(b"invalid\0"), None);
    assert_eq!(super::kwm::parse_format_extension(b"\0\0\0\0\0\0\0\0"), None);
}

#[test]
fn qmcv1_static_falls_back_when_tail_bytes_look_like_key_len() {
    let dir = TempDir::new("qmcv1-tail");
    let mut wav = synth_wav(8_000, 3);
    // Append 4 trailing bytes whose encrypted form decodes to 0x0000_0020 (in 1..=0xFFFF)
    let fake_tail = 0x0000_0020u32.to_le_bytes();
    let mut enc = wav.clone();
    enc.extend_from_slice(&fake_tail);
    let plain_path = dir.write("plain.wav", &wav);
    QmcCipher::Static.decrypt(0, &mut enc);
    // Make sure the encrypted tail literally looks like a small LE u32 length
    let mut tail_override = 0x0000_0020u32.to_le_bytes();
    let tail_offset = (wav.len()) as u64;
    let enc_len = enc.len();
    enc[enc_len - 4..].copy_from_slice(&tail_override);
    QmcCipher::Static.decrypt(tail_offset, &mut tail_override);
    wav.extend_from_slice(&tail_override);
    // Write plain wav without the extra trailing bytes in header data_size (Symphonia stops at data chunk size)
    let qmc_path = dir.write("tail.qmc0", &enc);
    assert_pcm_and_seek_equal(&plain_path, &qmc_path, 1500);
}

#[test]
fn ncm_automatic_art_respects_outer_cover_and_metadata() {
    let dir = TempDir::new("ncm-art");
    let wav = synth_wav(8_000, 2);
    let meta = r#"{"format":"wav","musicName":"无封面测试","artist":[["测试歌手",1]],"album":"测试专辑","bitrate":128000,"duration":2000}"#;

    let with_cover = dir.write("with_cover.ncm", &pack_ncm(&wav, meta, TINY_PNG, 0));
    assert_eq!(
        crate::audio::automatic_art::artwork_query_for_path(&with_cover, true, true).unwrap(),
        None,
        "NCM with outer embedded cover must not trigger online artwork lookup"
    );

    let without_cover = dir.write("no_cover.ncm", &pack_ncm(&wav, meta, &[], 0));
    assert_eq!(
        crate::audio::automatic_art::artwork_query_for_path(&without_cover, true, true).unwrap(),
        Some("测试歌手 测试专辑".to_owned())
    );
}

#[test]
fn qmcv2_tea_map_rc4_and_qtag_roundtrip() {
    let dir = TempDir::new("qmcv2-rt");
    let wav = synth_wav(8_000, 3);
    let plain_path = dir.write("plain.wav", &wav);

    let map_key: Vec<u8> = (1..=64u8).collect();
    let map_path = dir.write("map.mflac", &pack_qmc2_file(&wav, &map_key, false));
    assert_pcm_and_seek_equal(&plain_path, &map_path, 1750);

    let rc4_key: Vec<u8> = (0..320u32).map(|i| ((i * 37 + 13) % 251 + 1) as u8).collect();
    let rc4_path = dir.write("rc4.mflac", &pack_qmc2_file(&wav, &rc4_key, false));
    assert_pcm_and_seek_equal(&plain_path, &rc4_path, 2100);

    let qtag_path = dir.write("qtag.mgg", &pack_qmc2_file(&wav, &map_key, true));
    assert_pcm_and_seek_equal(&plain_path, &qtag_path, 1300);
}

#[test]
fn real_ffmpeg_multi_codec_encrypted_matrix_end_to_end() {
    let samples_dir = Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .join(".local-handoff/encrypted-e2e-samples");
    if !samples_dir.is_dir() {
        return;
    }

    let mp3_tagged = fs::read(samples_dir.join("src_tagged.mp3")).unwrap();
    let mp3_bare = fs::read(samples_dir.join("src_bare.mp3")).unwrap();
    let flac_tagged = fs::read(samples_dir.join("src_tagged.flac")).unwrap();
    let ogg_tagged = fs::read(samples_dir.join("src_tagged.ogg")).unwrap();
    let m4a_tagged = fs::read(samples_dir.join("src_tagged.m4a")).unwrap();
    let cover_png = fs::read(samples_dir.join("cover.png")).unwrap();

    let dir = TempDir::new("real-e2e");
    let plain_mp3_tagged = dir.write("ref_tagged.mp3", &mp3_tagged);
    let plain_mp3_bare = dir.write("ref_bare.mp3", &mp3_bare);
    let plain_flac = dir.write("ref_tagged.flac", &flac_tagged);
    let plain_ogg = dir.write("ref_tagged.ogg", &ogg_tagged);
    let plain_m4a = dir.write("ref_tagged.m4a", &m4a_tagged);

    let cache_dir = dir.0.join("cache");
    let lib_dir = dir.0.join("library");
    fs::create_dir_all(&cache_dir).unwrap();
    fs::create_dir_all(&lib_dir).unwrap();
    let write_lib = |name: &str, bytes: &[u8]| {
        let p = lib_dir.join(name);
        fs::write(&p, bytes).unwrap();
        p
    };

    let map_key: Vec<u8> = (1..=64u8).collect();
    let rc4_key: Vec<u8> = (0..320u32).map(|i| ((i * 29 + 7) % 251 + 1) as u8).collect();

    let mut qmc0 = mp3_tagged.clone();
    QmcCipher::Static.decrypt(0, &mut qmc0);
    let mut qmcflac = flac_tagged.clone();
    QmcCipher::Static.decrypt(0, &mut qmcflac);
    let mut qmcogg = ogg_tagged.clone();
    QmcCipher::Static.decrypt(0, &mut qmcogg);

    let mut tm6 = m4a_tagged.clone();
    tm6[..8].copy_from_slice(b"QQMU\x11\x22\x33\x44");

    let ncm_meta_bare = r#"{"format":"mp3","musicName":"网易云外层曲名","artist":[["林俊杰",3684],["阿信",11127]],"album":"外层专辑","bitrate":128000,"duration":4000}"#;
    let ncm_meta_flac = r#"{"format":"flac","musicName":"外层FLAC名","artist":[["无损歌手",1]],"album":"外层FLAC辑","bitrate":900000,"duration":4000}"#;

    struct Case {
        name: &'static str,
        path: PathBuf,
        plain: PathBuf,
        expected_codec: &'static str,
        expect_cover: bool,
        expected_title: &'static str,
    }

    let cases = vec![
        Case { name: "01_ncm_flac", path: write_lib("01_ncm_flac.ncm", &pack_ncm(&flac_tagged, ncm_meta_flac, &cover_png, 0)), plain: plain_flac.clone(), expected_codec: "FLAC", expect_cover: true, expected_title: "无损测试" },
        Case { name: "02_ncm_bare_mp3_fallback", path: write_lib("02_ncm_bare_mp3.ncm", &pack_ncm(&mp3_bare, ncm_meta_bare, &cover_png, 0)), plain: plain_mp3_bare.clone(), expected_codec: "MP3", expect_cover: true, expected_title: "网易云外层曲名" },
        Case { name: "03_ncm_padded_mp3", path: write_lib("03_ncm_padded.ncm", &pack_ncm(&mp3_tagged, ncm_meta_bare, &cover_png, 64)), plain: plain_mp3_tagged.clone(), expected_codec: "MP3", expect_cover: true, expected_title: "晴天测试" },
        Case { name: "04_qmc0_mp3", path: write_lib("04_qmc0.qmc0", &qmc0), plain: plain_mp3_tagged.clone(), expected_codec: "MP3", expect_cover: true, expected_title: "晴天测试" },
        Case { name: "05_qmcflac", path: write_lib("05_qmcflac.qmcflac", &qmcflac), plain: plain_flac.clone(), expected_codec: "FLAC", expect_cover: true, expected_title: "无损测试" },
        Case { name: "06_qmcogg", path: write_lib("06_qmcogg.qmcogg", &qmcogg), plain: plain_ogg.clone(), expected_codec: "OGG", expect_cover: false, expected_title: "OGG测试" },
        Case { name: "07_mflac_map", path: write_lib("07_mflac_map.mflac", &pack_qmc2_file(&flac_tagged, &map_key, false)), plain: plain_flac.clone(), expected_codec: "FLAC", expect_cover: true, expected_title: "无损测试" },
        Case { name: "08_mflac_rc4", path: write_lib("08_mflac_rc4.mflac", &pack_qmc2_file(&flac_tagged, &rc4_key, false)), plain: plain_flac.clone(), expected_codec: "FLAC", expect_cover: true, expected_title: "无损测试" },
        Case { name: "09_mgg_qtag", path: write_lib("09_mgg_qtag.mgg", &pack_qmc2_file(&ogg_tagged, &map_key, true)), plain: plain_ogg.clone(), expected_codec: "OGG", expect_cover: false, expected_title: "OGG测试" },
        Case { name: "10_kwm_mp3", path: write_lib("10_kwm_mp3.kwm", &pack_kwm(&mp3_tagged, 123456789, "128kmp3")), plain: plain_mp3_tagged.clone(), expected_codec: "MP3", expect_cover: true, expected_title: "晴天测试" },
        Case { name: "11_kwm_flac", path: write_lib("11_kwm_flac.kwm", &pack_kwm(&flac_tagged, 987654321, "2000kflac")), plain: plain_flac.clone(), expected_codec: "FLAC", expect_cover: true, expected_title: "无损测试" },
        Case { name: "12_kgm_flac", path: write_lib("12_kgm_flac.kgm", &pack_kgm_v3(&flac_tagged, false)), plain: plain_flac.clone(), expected_codec: "FLAC", expect_cover: true, expected_title: "无损测试" },
        Case { name: "13_vpr_mp3", path: write_lib("13_vpr_mp3.vpr", &pack_kgm_v3(&mp3_tagged, true)), plain: plain_mp3_tagged.clone(), expected_codec: "MP3", expect_cover: true, expected_title: "晴天测试" },
        Case { name: "14_xm_flac", path: write_lib("14_xm_flac.xm", &pack_xm(&flac_tagged, b"FLAC", 128, 0x7a)), plain: plain_flac.clone(), expected_codec: "FLAC", expect_cover: true, expected_title: "无损测试" },
        Case { name: "15_x2m_m4a", path: write_lib("15_x2m_m4a.x2m", &pack_ximalaya(&m4a_tagged, false)), plain: plain_m4a.clone(), expected_codec: "M4A", expect_cover: false, expected_title: "M4A测试" },
        Case { name: "16_x3m_mp3", path: write_lib("16_x3m_mp3.x3m", &pack_ximalaya(&mp3_tagged, true)), plain: plain_mp3_tagged.clone(), expected_codec: "MP3", expect_cover: true, expected_title: "晴天测试" },
        Case { name: "17_tm6_m4a", path: write_lib("17_tm6_m4a.tm6", &tm6), plain: plain_m4a.clone(), expected_codec: "M4A", expect_cover: false, expected_title: "M4A测试" },
        Case { name: "18_tm0_mp3", path: write_lib("18_tm0_mp3.tm0", &mp3_tagged), plain: plain_mp3_tagged.clone(), expected_codec: "MP3", expect_cover: true, expected_title: "晴天测试" },
    ];

    // 1. Library scan + short-track filter (minimum_seconds = 2)
    let filters: crate::library_settings::Filters =
        serde_json::from_str(r#"{"minimumSeconds":2,"ignoreVideo":true}"#).unwrap();
    let scanned = crate::audio::playlist::scan_library_tree(&lib_dir, Some(filters)).unwrap();
    assert_eq!(scanned.tracks.len(), cases.len(), "all 18 encrypted tracks must pass scan + short filter");

    // 2. Full pipeline checks on every single real encrypted track
    for case in &cases {
        let summary = crate::audio::playlist_summary::read_track_tag_summary(&case.path)
            .unwrap_or_else(|e| panic!("{}: summary failed: {:?}", case.name, e));
        assert_eq!(summary.codec.as_deref(), Some(case.expected_codec), "{}: wrong summary codec", case.name);
        assert_eq!(summary.title.as_deref(), Some(case.expected_title), "{}: wrong summary title", case.name);

        let dur = decode_duration(&case.path)
            .unwrap_or_else(|e| panic!("{}: duration failed: {:?}", case.name, e))
            .expect("expected positive duration");
        assert!(
            (3500..=4500).contains(&dur.as_millis()),
            "{}: unexpected duration {}ms",
            case.name,
            dur.as_millis()
        );

        let thumb = crate::audio::cover_pixels::load_track_thumbnail_blocking(
            &cache_dir,
            case.path.to_str().unwrap(),
            128,
            || true,
        )
        .unwrap_or_else(|e| panic!("{}: thumbnail failed: {:?}", case.name, e));
        if case.expect_cover {
            assert!(!thumb.is_empty(), "{}: expected non-empty thumbnail", case.name);
        }

        // Exact PCM decode + multi-point seek across codecs
        let plain_pcm: Vec<i16> = SymphoniaAudioSource::open_path(&case.plain).unwrap().collect();
        let enc_pcm: Vec<i16> = SymphoniaAudioSource::open_path(&case.path).unwrap().collect();
        assert_eq!(enc_pcm.len(), plain_pcm.len(), "{}: PCM length mismatch", case.name);
        assert_eq!(enc_pcm, plain_pcm, "{}: PCM sample mismatch", case.name);

        for seek_ms in [500u64, 2000, 3200] {
            let mut ps = SymphoniaAudioSource::open_path(&case.plain).unwrap();
            let mut es = SymphoniaAudioSource::open_path(&case.path).unwrap();
            ps.try_seek(Duration::from_millis(seek_ms)).unwrap();
            es.try_seek(Duration::from_millis(seek_ms)).unwrap();
            let pt: Vec<i16> = ps.take(2048).collect();
            let et: Vec<i16> = es.take(2048).collect();
            assert_eq!(et, pt, "{}: seek mismatch at {seek_ms}ms", case.name);
        }

        let track_info = info::read(&case.path)
            .unwrap_or_else(|e| panic!("{}: info::read failed: {e}", case.name));
        assert_eq!(
            track_info.tags.get("title").map(String::as_str),
            Some(case.expected_title),
            "{}: info title mismatch",
            case.name
        );

        let before = fs::read(&case.path).unwrap();
        let mut changes = BTreeMap::new();
        changes.insert("title".to_owned(), "hack".to_owned());
        assert_eq!(
            info::save(&case.path, &track_info.version, changes).err().as_deref(),
            Some(READ_ONLY_ENCRYPTED_ERROR)
        );
        assert_eq!(
            tag_writer::embed_lyrics(&case.path, "[00:00.00]x").err().as_deref(),
            Some(READ_ONLY_ENCRYPTED_ERROR)
        );
        assert_eq!(fs::read(&case.path).unwrap(), before, "{}: file modified!", case.name);
    }

    // 3. EBU R128 loudness & FFT spectrum analysis on representative encrypted formats
    for rel in ["01_ncm_flac.ncm", "08_mflac_rc4.mflac", "06_qmcogg.qmcogg", "12_kgm_flac.kgm"] {
        crate::audio::analysis::analyze(&lib_dir.join(rel))
            .unwrap_or_else(|e| panic!("{rel}: analysis failed: {e}"));
    }

    // 4. Negative / unsupported cases return clean errors without panicking
    let mut stag = flac_tagged.clone();
    stag.extend_from_slice(b"STag");
    assert_eq!(
        open_decrypted_audio(&dir.write("bad_stag.mflac", &stag), OpenOptions::playback())
            .err()
            .unwrap()
            .kind(),
        std::io::ErrorKind::Unsupported
    );
    let mut kgm_v5 = pack_kgm_v3(&flac_tagged, false);
    kgm_v5[0x14..0x18].copy_from_slice(&5u32.to_le_bytes());
    assert_eq!(
        open_decrypted_audio(&dir.write("bad_v5.kgm", &kgm_v5), OpenOptions::playback())
            .err()
            .unwrap()
            .kind(),
        std::io::ErrorKind::Unsupported
    );
    assert!(open_decrypted_audio(&dir.write("corrupt.ncm", b"NOTANCMFILE123456"), OpenOptions::playback()).is_err());

    eprintln!("REAL_E2E_MATRIX_PASSED: {} normal tracks + 4 analysis + 3 negative cases", cases.len());
}
