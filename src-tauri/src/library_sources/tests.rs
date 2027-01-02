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
#[test]
fn read_only_projection_and_remove_during_scan() {
    let (_dir, paths, s, files) = setup();
    let mut db = Store::open(&paths).unwrap();
    let first = db.commit(&s, 0, &files, None).unwrap();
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
    assert!(stale.commit(&s, 1, &files, None).is_err());
    assert!(db.list().unwrap().is_empty());
    assert!(registered(&paths, std::slice::from_ref(&track.source_path))
        .unwrap()
        .is_empty());
    let again = db.commit(&s, 2, &files, None).unwrap();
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
            revision: info.revision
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
    let a = db.commit(&s, 0, &files, None).unwrap();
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
        let row = db.commit(&other, 0, &files, None).unwrap();
        assert_ne!(a.tracks[0].id, row.tracks[0].id);
    }
    assert_eq!(db.list().unwrap().len(), 4);
}
#[test]
fn invalid_or_incomplete_scan_preserves_snapshot() {
    let (_dir, paths, s, files) = setup();
    let mut db = Store::open(&paths).unwrap();
    db.commit(&s, 0, &files, None).unwrap();
    for unsafe_part in ["..", "D:", "con", "a\\b", "x/y", "file:stream", ""] {
        let mut invalid = files.clone();
        invalid[0].parts[0] = unsafe_part.into();
        assert!(db.commit(&s, 1, &invalid, None).is_err());
    }
    let repeated = [files.clone(), files].concat();
    assert!(db.commit(&s, 1, &repeated, None).is_err());
    let snapshot = db.list().unwrap();
    assert_eq!((snapshot[0].revision, snapshot[0].count), (1, 1));
}
