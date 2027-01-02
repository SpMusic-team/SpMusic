use super::*;
fn setup() -> (tempfile::TempDir, AppPaths, Source, Vec<Item>) {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().to_path_buf();
    let paths = AppPaths {
        cache_dir: path.clone(),
        config_dir: path.clone(),
        data_dir: path,
    };
    let s = Source {
        root: "https://example.org/Music/".into(),
        user: String::new(),
        phone: false,
        label: "Music".into(),
    };
    let f = Item {
        parts: vec!["专辑".into(), "a.mp3".into()],
        version: "\"one\"".into(),
        length: Some(5),
    };
    (dir, paths, s, vec![f])
}
fn collection(n: usize) -> Vec<Item> {
    (0..n)
        .map(|i| Item {
            parts: vec![format!("album-{}", i / 20), format!("{i}.mp3")],
            version: "original".into(),
            length: Some(50),
        })
        .collect()
}

#[test]
fn reconnect_restores_632_tracks_and_rescans_only_write_differences() {
    let (_dir, paths, source, _) = setup();
    let mut db = Store::open(&paths).unwrap();
    let mut files = collection(632);
    let first = db.commit(&source, 0, &files, None, false).unwrap();
    assert_eq!(first.changes.unwrap().added, 632);
    let old = first.playlist.unwrap();
    let before = db.db.total_changes();
    files.reverse();
    let same = db.commit(&source, 1, &files, None, true).unwrap();
    assert_eq!(db.db.total_changes() - before, 1); // source revision only
    assert!(same.playlist.is_none());
    assert_eq!(same.changes.unwrap().unchanged, 632);
    files.reverse();
    let reconnect = db
        .commit(&source, 2, &files, None, false)
        .unwrap()
        .playlist
        .unwrap();
    assert_eq!(reconnect.tracks.len(), 632);
    assert!(old
        .tracks
        .iter()
        .zip(&reconnect.tracks)
        .all(|(a, b)| a.id == b.id));
    files[0].version = "new".into();
    files[1].parts[1] = "replacement.mp3".into();
    let before = db.db.total_changes();
    let changed = db.commit(&source, 3, &files, None, true).unwrap();
    assert_eq!(db.db.total_changes() - before, 4);
    let c = changed.changes.unwrap();
    assert_eq!((c.added, c.updated, c.removed, c.unchanged), (1, 1, 1, 630));
    assert_eq!(changed.playlist.unwrap().tracks.len(), 632);
    assert!(db.commit(&source, 3, &[], None, true).is_err());
    assert_eq!(db.list().unwrap()[0].count, 632);
}

#[test]
#[ignore = "manual external index scale check"]
fn external_index_scale() {
    for n in [10_000, MAX_FILES] {
        let (_dir, paths, source, _) = setup();
        let mut db = Store::open(&paths).unwrap();
        let files = collection(n);
        let start = std::time::Instant::now();
        let first = db.commit(&source, 0, &files, None, false).unwrap();
        let initial = start.elapsed();
        assert_eq!(first.playlist.unwrap().tracks.len(), n);
        let before = db.db.total_changes();
        let start = std::time::Instant::now();
        let repeat = db.commit(&source, 1, &files, None, true).unwrap();
        let rescan = start.elapsed();
        assert!(repeat.playlist.is_none());
        assert_eq!(repeat.changes.unwrap().unchanged, n);
        assert_eq!(db.db.total_changes() - before, 1);
        eprintln!("tracks={n} initial={initial:?} rescan={rescan:?}");
    }
}

#[test]
fn failed_delta_rolls_back_new_entries_updates_and_revision() {
    let (_dir, paths, source, files) = setup();
    let mut db = Store::open(&paths).unwrap();
    let mut original = collection(2);
    db.commit(&source, 0, &original, None, false).unwrap();
    db.db.execute_batch("CREATE TEMP TRIGGER fail_delete BEFORE DELETE ON tracks BEGIN SELECT RAISE(ABORT,'interrupted'); END;").unwrap();
    let mut next = files;
    next.push(Item {
        version: "new".into(),
        ..original[0].clone()
    });
    assert!(db.commit(&source, 1, &next, None, true).is_err());
    db.db.execute_batch("DROP TRIGGER fail_delete").unwrap();
    let restored = db.commit(&source, 1, &original, None, true).unwrap();
    assert_eq!(restored.changes.unwrap().unchanged, 2);
    assert!(restored.playlist.is_none());
    original.clear();
    let empty = db.commit(&source, 2, &original, None, true).unwrap();
    assert_eq!(empty.changes.unwrap().removed, 2);
    assert!(empty.playlist.unwrap().tracks.is_empty());
}

#[test]
fn webdav_baseline_move_replacement_and_cache_use_correct_resource() {
    use std::io::{Read, Write};
    use std::net::TcpListener;
    let (_dir, paths, mut source, _) = setup();
    let server = TcpListener::bind("127.0.0.1:0").unwrap();
    source.root = format!("http://{}/music/", server.local_addr().unwrap());
    let worker = std::thread::spawn(move || {
        for (url, bytes) in [
            ("/music/old.mp3", "first"),
            ("/music/album/new.mp3", "first"),
            ("/music/old.mp3", "other"),
            ("/music/album/new.mp3", "first"),
            ("/music/old.mp3", "other"),
            ("/music/broken.mp3", "bad"),
        ] {
            let (mut conn, _) = server.accept().unwrap();
            conn.set_read_timeout(Some(std::time::Duration::from_secs(4)))
                .unwrap();
            let mut buf = [0; 1024];
            let mut request = Vec::new();
            while !request.windows(4).any(|w| w == b"\r\n\r\n") {
                let n = conn.read(&mut buf).unwrap();
                assert!(n > 0);
                request.extend_from_slice(&buf[..n]);
            }
            assert!(String::from_utf8(request)
                .unwrap()
                .starts_with(&format!("GET {url} ")));
            write!(
                conn,
                "HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{bytes}",
                bytes.len()
            )
            .unwrap();
        }
    });
    let mut db = Store::open(&paths).unwrap();
    let item = |name: &str, tag: &str| Item {
        parts: name.split('/').map(str::to_string).collect(),
        length: Some(5),
        version: format!("\"{tag}\""),
    };
    let old = [item("old.mp3", "a")];
    let original = db
        .commit(&source, 0, &old, None, false)
        .unwrap()
        .playlist
        .unwrap()
        .tracks
        .remove(0);
    let first = db
        .commit_mode(&source, 1, &old, None, false, Some(true))
        .unwrap();
    assert_eq!(
        first.positions[0].2.as_ref().unwrap().0,
        blake3::hash(b"first").to_hex().to_string()
    );
    assert_eq!(original.id, first.playlist.unwrap().tracks[0].id);
    let same = db.commit(&source, 2, &old, None, true).unwrap();
    assert!(same.playlist.is_none());
    let moved = [item("album/new.mp3", "b"), item("old.mp3", "c")];
    let next = db.commit(&source, 3, &moved, None, false).unwrap();
    assert_eq!(next.changes.unwrap().moved, 1);
    let tracks = next.playlist.unwrap().tracks;
    assert_eq!(tracks[0].file_name, "new.mp3");
    assert_eq!(tracks[0].id, original.id);
    assert_eq!(tracks[0].source_path, original.source_path);
    assert_ne!(tracks[1].id, original.id);
    let mut db = Store::open(&paths).unwrap();
    for (track, bytes) in tracks.iter().zip([b"first", b"other"]) {
        let path = Path::new(&track.source_path);
        db.prepare(path).unwrap();
        assert_eq!(fs::read(path).unwrap(), bytes);
    }
    assert!(db
        .commit(&source, 4, &[item("broken.mp3", "d")], None, false)
        .is_err());
    let info = db.list().unwrap().remove(0);
    assert_eq!((info.revision, info.count, info.recognition), (4, 2, true));
    let off = db
        .request(Request::Recognition {
            id: source.id(),
            revision: 4,
            enabled: false,
        })
        .unwrap();
    assert!(!off.sources[0].recognition);
    assert!(off.playlist.is_none());
    assert_eq!(off.sources[0].count, 2);
    db.remove(&source.id(), 5).unwrap();
    assert!(!db.enabled(&source.id()).unwrap());
    worker.join().unwrap();
}

#[test]
fn read_only_projection_and_remove_during_scan() {
    let (_dir, paths, s, files) = setup();
    let mut db = Store::open(&paths).unwrap();
    let first = db
        .commit(&s, 0, &files, None, false)
        .unwrap()
        .playlist
        .unwrap();
    let track = &first.tracks[0];
    assert!(track.available);
    assert!(!Path::new(&track.source_path).exists());
    assert_eq!(
        registered(&paths, std::slice::from_ref(&track.source_path))
            .unwrap()
            .len(),
        1
    );
    assert_eq!(db.list().unwrap()[0].count, 1);
    let mut stale = Store::open(&paths).unwrap();
    db.remove(&s.id(), 1).unwrap();
    assert!(stale.commit(&s, 1, &files, None, false).is_err());
    assert!(db.list().unwrap().is_empty());
    assert!(registered(&paths, std::slice::from_ref(&track.source_path))
        .unwrap()
        .is_empty());
    let again = db
        .commit(&s, 2, &files, None, false)
        .unwrap()
        .playlist
        .unwrap();
    assert_eq!(track.id, again.tracks[0].id);
    assert_eq!(track.source_path, again.tracks[0].source_path);
    assert_eq!(
        crate::library_folders::LibraryFolderRegistry::new(&paths.data_dir)
            .get()
            .unwrap()
            .roots
            .len(),
        0
    );
}
#[test]
fn webdav_scan_stream_cache_and_auth_failure() {
    use std::{
        io::{Read, Write},
        net::TcpListener,
        time::Duration,
    };
    let server = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/music/", server.local_addr().unwrap());
    let worker = std::thread::spawn(move || {
        let listing = r#"<multistatus xmlns="DAV:"><response><href>/music/</href><propstat><prop><resourcetype><collection/></resourcetype></prop><status>HTTP/1.1 200 OK</status></propstat></response><response><href>/music/a%20b.mp3</href><propstat><prop><resourcetype/><getcontentlength>5</getcontentlength><getetag>"one"</getetag></prop><status>HTTP/1.1 200 OK</status></propstat></response></multistatus>"#;
        for (method, status, body) in [
            ("PROPFIND /music/", "207 Multi-Status", listing),
            ("GET /music/a%20b.mp3", "200 OK", "audio"),
            ("PROPFIND /music/", "401 Unauthorized", ""),
        ] {
            let (mut conn, _) = server.accept().unwrap();
            conn.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
            let mut incoming = Vec::new();
            let mut buf = [0; 1024];
            loop {
                let n = conn.read(&mut buf).unwrap();
                assert!(n > 0);
                incoming.extend_from_slice(&buf[..n]);
                let data = String::from_utf8_lossy(&incoming);
                if data.contains("\r\n\r\n")
                    && (method.starts_with("GET") || data.contains("</D:propfind>"))
                {
                    break;
                }
            }
            let request = String::from_utf8(incoming).unwrap();
            assert!(request.starts_with(method));
            if method.starts_with("GET") {
                assert!(request.to_lowercase().contains("if-match: \"one\""));
            }
            writeln!(
                conn,
                "HTTP/1.1 {status}\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{body}",
                body.len()
            )
            .unwrap();
        }
    });
    let (_dir, paths, _, _) = setup();
    let mut db = Store::open(&paths).unwrap();
    let snapshot = db
        .request(Request::Webdav {
            url,
            user: String::new(),
            password: String::new(),
        })
        .unwrap();
    let info = &snapshot.sources[0];
    let song = PathBuf::from(&snapshot.playlist.unwrap().tracks[0].source_path);
    assert!(!song.exists());
    db.prepare(&song).unwrap();
    db.prepare(&song).unwrap();
    assert_eq!(fs::read(&song).unwrap(), b"audio");
    assert!(db
        .request(Request::Scan {
            id: info.id.clone(),
            revision: info.revision,
            reuse: false
        })
        .is_err());
    assert_eq!(db.list().unwrap()[0].count, 1);
    db.remove(&info.id, info.revision).unwrap();
    assert!(db.prepare(&song).is_err());
    worker.join().unwrap();
}

#[test]
fn account_device_and_root_isolation() {
    let (_dir, paths, s, files) = setup();
    let mut db = Store::open(&paths).unwrap();
    let a = db
        .commit(&s, 0, &files, None, false)
        .unwrap()
        .playlist
        .unwrap();
    for other in [
        Source {
            user: "a".into(),
            ..s.clone()
        },
        Source {
            phone: true,
            root: "device-2".into(),
            ..s.clone()
        },
        Source {
            phone: true,
            root: "device-1".into(),
            ..s.clone()
        },
    ] {
        let row = db
            .commit(&other, 0, &files, None, false)
            .unwrap()
            .playlist
            .unwrap();
        assert_ne!(a.tracks[0].id, row.tracks[0].id);
    }
    assert_eq!(db.list().unwrap().len(), 4);
}
#[test]
fn invalid_or_incomplete_scan_preserves_snapshot() {
    let (_dir, paths, s, files) = setup();
    let mut db = Store::open(&paths).unwrap();
    db.commit(&s, 0, &files, None, false).unwrap();
    for unsafe_part in ["..", "D:", "con", "a\\b", "x/y", "file:stream", ""] {
        let mut invalid = files.clone();
        invalid[0].parts[0] = unsafe_part.into();
        assert!(db.commit(&s, 1, &invalid, None, false).is_err());
    }
    let repeated = [files.clone(), files].concat();
    assert!(db.commit(&s, 1, &repeated, None, false).is_err());
    let snapshot = db.list().unwrap();
    assert_eq!((snapshot[0].revision, snapshot[0].count), (1, 1));
}

#[test]
fn cancellation_preserves_source_snapshot_and_next_job_can_finish() {
    let (_dir, paths, source, files) = setup();
    let mut db = Store::open(&paths).unwrap();
    db.commit(&source, 0, &files, None, false).unwrap();
    db.progress.job = 103;
    db.request(Request::Cancel { job: 103 }).unwrap();
    assert!(db.commit(&source, 1, &[], None, true).is_err());
    assert_eq!(db.list().unwrap()[0].revision, 1);
    db.progress.job = 104;
    assert_eq!(
        db.commit(&source, 1, &files, None, false)
            .unwrap()
            .changes
            .unwrap()
            .unchanged,
        1
    );
}

#[test]
fn progressive_pcm_is_audible_before_publication_and_failure_is_not_eof() {
    use std::io::{Read, Write};
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("track.wav");
    let mut temp = tempfile::NamedTempFile::new_in(dir.path()).unwrap();
    let size = 800_000u32;
    let mut header = b"RIFF".to_vec();
    header.extend((36 + size).to_le_bytes());
    header.extend(b"WAVEfmt ");
    header.extend(16u32.to_le_bytes());
    header.extend([1, 0, 1, 0]);
    header.extend(44100u32.to_le_bytes());
    header.extend(88200u32.to_le_bytes());
    header.extend([2, 0, 16, 0]);
    header.extend(b"data");
    header.extend(size.to_le_bytes());
    let flight = progressive::Transfer::new(&path);
    flight.attach(temp.reopen().unwrap());
    temp.write_all(&header).unwrap();
    assert!(!flight.buffered());
    temp.write_all(&vec![17; 400_000]).unwrap();
    assert!(flight.buffered());
    let (mut pcm, _) =
        audio::network::open_transfer(&path, || false, Some(flight.clone())).unwrap();
    assert!(pcm.by_ref().take(128).any(|s| s != 0));
    assert!(!path.exists());
    temp.write_all(&vec![17; 400_000]).unwrap();
    temp.persist(&path).unwrap();
    flight.finish(true);
    assert!(progressive::active(&path).is_none());
    let failed = progressive::Transfer::new(&path);
    failed.attach(fs::File::open(&path).unwrap());
    let status = std::sync::Arc::new(audio::network::StreamStatus::default());
    let mut reader = failed.reader(status.clone()).unwrap();
    failed.finish(false);
    assert!(reader.read(&mut [0u8; 4]).is_err());
    assert!(status.error().is_some());
}
