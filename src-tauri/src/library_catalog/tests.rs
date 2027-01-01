use super::*;
use serde_json::json;
use std::path::PathBuf;

struct Fixture(PathBuf);
impl Fixture {
    fn new() -> Self {
        let path = std::env::temp_dir().join(format!(
            "spmusic-rehearse-{}-{:?}-{}",
            std::process::id(),
            std::thread::current().id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir(&path).unwrap();
        Self(path)
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        fs::remove_dir_all(&self.0).unwrap()
    }
}
fn empty() -> Storage {
    KEYS.iter()
        .map(|k| (format!("spmusic.{k}.v1"), None))
        .collect()
}

#[test]
fn offline_legacy_key_is_a_candidate_only_and_tampered_rows_fail_verification() {
    let tmp = Fixture::new();
    let path = "D:/Music/EXAMPLE.mp3";
    let id = "local-1b26aa82a7930c3c";
    assert_eq!(crate::audio::legacy_path_id(Path::new(path)), id);
    let mut storage = empty();
    for (key, value) in [
        (
            "track-ratings",
            json!({"version":1,"entries":[{"trackId":id,"rating":5}]}),
        ),
        (
            "recently-played",
            json!({"version":1,"entries":[{"sourcePath":path,"lastPlayedAt":1}]}),
        ),
        (
            "library.positions",
            json!({(path):{"time":1200,"duration":5000}}),
        ),
        (
            "song-manual-order",
            json!({"version":1,"orders":[{"scope":null,"paths":[path]}]}),
        ),
        (
            "bookmarks",
            json!({"version":1,"entries":[{"id":"a","positionMs":1000,"sourcePath":path,"createdAt":100,"sort":0}]}),
        ),
        (
            "library-queue",
            json!({"version":1,"entries":[{"entryId":"q","sourcePath":path,"descriptor":{"id":id,"sourcePath":path,"fileName":"EXAMPLE.mp3","available":true},"createdAt":100,"playedAt":null}]}),
        ),
        (
            "player.session",
            json!({"version":1,"sourcePath":path,"positionMs":12,"playlist":{"sourcePath":"D:/Music","sourceKind":"folder"}}),
        ),
        (
            "player.session.position",
            json!({"version":1,"sourcePath":path,"playlistSourcePath":"D:/Music","positionMs":13}),
        ),
    ] {
        storage.insert(format!("spmusic.{key}.v1"), Some(value.to_string()));
    }
    let report = export(&tmp.0, &tmp.0.join("absent"), &tmp.0, &storage).unwrap();
    assert_eq!(
        (
            report.matched_ratings,
            report.candidate_ratings,
            report.unresolved_ratings
        ),
        (0, 1, 1)
    );
    let dir = tmp.0.join(&report.folder);
    let db = Connection::open(dir.join("shadow.sqlite3")).unwrap();
    db.execute(
        "UPDATE records SET payload='{}' WHERE domain='bookmarks'",
        [],
    )
    .unwrap();
    assert!(shadow::verify_records(&db, &dir, &report).is_err());
}

#[test]
#[ignore = "manual P0.1 synthetic storage benchmark"]
fn large_baseline() {
    let tmp = Fixture::new();
    for size in [10_000, 100_000] {
        let mut storage = empty();
        let entries:Vec<_>=(0..size).map(|n|json!({"sourcePath":format!("D:/Music/{n}.flac"),"playCount":2,"lastPlayedAt":100})).collect();
        storage.insert(
            "spmusic.most-played.v1".into(),
            Some(json!({"version":1,"entries":entries}).to_string()),
        );
        let start = std::time::Instant::now();
        let report = export(&tmp.0, &tmp.0.join("absent"), &tmp.0, &storage).unwrap();
        assert_eq!(report.play_count, size * 2);
        println!("P0.1 {size} rows: {:?}", start.elapsed());
    }
}

#[test]
fn wal_snapshot_replays_without_mutating_sources_or_doubling_counts() {
    let tmp = Fixture::new();
    let data = &tmp.0;
    let music = data.join("Music");
    fs::create_dir(&music).unwrap();
    fs::write(music.join("a.mp3"), []).unwrap();
    let track = crate::audio::load_library_folder(&music)
        .unwrap()
        .tracks
        .remove(0);
    let roots = json!({"version":1,"folders":[music,data.join("absent")]}).to_string();
    let lists = json!({"version":1,"playlists":[{
        "sourceKind":"m3u8","sourceName":"mix","sourcePath":data.join("mix.m3u8"),
        "directoryName":"music","directoryPath":data,
        "tracks":[{"sourcePath":track.source_path},{"sourcePath":data.join("missing.mp3")}]
    }]})
    .to_string();
    save(&data.join(REGISTRIES[0]), roots.as_bytes()).unwrap();
    save(&data.join(REGISTRIES[1]), lists.as_bytes()).unwrap();
    let history = data.join("history.sqlite3");
    let live = Connection::open(&history).unwrap();
    live.execute_batch("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0;")
        .unwrap();
    live.execute_batch(include_str!("../listening_history.sql"))
        .unwrap();
    live.execute("INSERT INTO tracks VALUES(1,?)", [&track.source_path])
        .unwrap();
    live.execute_batch(
        "INSERT INTO tags VALUES(1,1,'a','b','c','d');
        INSERT INTO rounds VALUES(1,'token',1,1,1,50,10,'2027-01-01');
        INSERT INTO parts VALUES(1,0,'2027-01-01',0,0,0,5000,5000);",
    )
    .unwrap();
    let mut storage = empty();
    storage.insert(
        "spmusic.track-ratings.v1".into(),
        Some(
            json!({"version":1,"entries":[
        {"trackId":track.id,"rating":5},{"trackId":"orphan","rating":3}]})
            .to_string(),
        ),
    );
    storage.insert(
        "spmusic.most-played.v1".into(),
        Some(
            json!({"version":1,"entries":[
        {"sourcePath":track.source_path,"lastPlayedAt":2,"playCount":128},
        {"sourcePath":track.source_path.replace('\\',"/"),"lastPlayedAt":1,"playCount":10}]})
            .to_string(),
        ),
    );
    let report = export(data, &history, data, &storage).unwrap();
    assert_eq!(
        (
            report.matched_ratings,
            report.unresolved_ratings,
            report.unavailable_roots
        ),
        (1, 1, 1)
    );
    assert_eq!(
        (report.play_count, report.history_rounds, report.history_ms),
        (128, 1, 5000)
    );
    let backup = data.join(&report.folder);
    for dir in [data, &backup] {
        assert_eq!(fs::read_to_string(dir.join(REGISTRIES[0])).unwrap(), roots);
        assert_eq!(fs::read_to_string(dir.join(REGISTRIES[1])).unwrap(), lists);
    }
    let restored: Storage =
        serde_json::from_slice(&fs::read(backup.join("storage.json")).unwrap()).unwrap();
    assert_eq!(restored, storage);
    let replay = export(&backup, &backup.join("history.sqlite3"), data, &restored).unwrap();
    assert_eq!(report.domains, replay.domains);
    assert_eq!(replay.play_count, 128);
    assert_eq!(history_totals(&live).unwrap(), (1, 5000));
    let shadow = readonly(&backup.join("shadow.sqlite3")).unwrap();
    let rows: Vec<String> = shadow
        .prepare("SELECT path FROM records WHERE domain='playlist:0' ORDER BY ordinal")
        .unwrap()
        .query_map([], |r| r.get(0))
        .unwrap()
        .collect::<rusqlite::Result<_>>()
        .unwrap();
    assert_eq!(rows.len(), 2);
    assert!(rows[0].ends_with("a.mp3") && rows[1].ends_with("missing.mp3"));
}

#[test]
fn invalid_input_is_never_published_and_next_run_is_independent() {
    let tmp = Fixture::new();
    let dir = &tmp.0;
    let source = dir.join("absent");
    let run = |storage: &Storage| export(dir, &source, dir, storage);
    assert!(run(&Storage::new()).is_err());
    for raw in [
        "{",
        r#"{"version":2,"entries":[]}"#,
        r#"{"version":1,"entries":[{"rating":9}]}"#,
    ] {
        let mut storage = empty();
        storage.insert("spmusic.track-ratings.v1".into(), Some(raw.into()));
        assert!(run(&storage).is_err());
    }
    assert!(fs::read_dir(dir)
        .unwrap()
        .all(|item| item.unwrap().path().extension().unwrap() == "partial"));
    let ok = run(&empty()).unwrap();
    assert_eq!(ok.songs, 0);
    assert!(dir.join(ok.folder).join("report.json").exists());
    assert!(!source.exists());
}

#[test]
fn future_history_and_corrupt_registry_block_export() {
    let tmp = Fixture::new();
    let dir = &tmp.0;
    let history = dir.join("history.sqlite3");
    Connection::open(&history)
        .unwrap()
        .execute_batch("PRAGMA user_version=99")
        .unwrap();
    let original = digest(&history).unwrap();
    assert!(export(dir, &history, dir, &empty())
        .unwrap_err()
        .contains("版本"));
    assert_eq!(original, digest(&history).unwrap());
    save(&dir.join(REGISTRIES[0]), b"broken").unwrap();
    assert!(export(dir, &dir.join("absent"), dir, &empty()).is_err());
    assert_eq!(fs::read(dir.join(REGISTRIES[0])).unwrap(), b"broken");
}
