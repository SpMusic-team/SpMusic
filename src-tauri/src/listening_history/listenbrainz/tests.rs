use super::*;
use std::io::{Cursor, Write};

pub(super) fn zip(month: &str, lines: &str) -> Cursor<Vec<u8>> {
    let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
    for (path, body) in [
        ("user.json", r#"{"user_id":17,"username":"test"}"#),
        (month, lines),
        ("feedback.jsonl", lines),
        ("pinned_recording.jsonl", lines),
    ] {
        zip.start_file(path, zip::write::SimpleFileOptions::default())
            .unwrap();
        zip.write_all(body.as_bytes()).unwrap();
    }
    let mut data = zip.finish().unwrap();
    data.set_position(0);
    data
}
pub(super) fn record(t: i64, msid: &str) -> String {
    format!(
        r#"{{"listened_at":{t}.0,"inserted_at":1799000000,"recording_msid":"{msid}","track_metadata":{{"artist_name":"Artist","track_name":"Song","release_name":"Album","additional_info":{{"duration_ms":100000}}}}}}"#
    )
}
fn preview(db: &Connection, times: &[i64], msid: &str) -> Import {
    let lines = times
        .iter()
        .map(|t| record(*t, msid))
        .collect::<Vec<_>>()
        .join("\n");
    let data = archive::parse(zip("listens/2021/4.jsonl", &lines)).unwrap();
    prepare(db, data, status(db).unwrap().epoch, 1).unwrap()
}
fn setup() -> Connection {
    let mut db = open(Path::new(":memory:")).unwrap();
    assert!(!enabled(&db).unwrap());
    clear(&mut db, 0, Scope::Listenbrainz { enabled: true }).unwrap();
    db
}
const T: i64 = 1618500000;
#[test]
fn archive_guards_and_invalid_rows() {
    assert!(archive::parse(zip("../unsafe", "x")).is_err());
    assert!(archive::parse(zip("feedback/1.jsonl", "x")).is_err());
    assert!(archive::parse(zip("listens/2021/4.jsonl", &"x".repeat(262145))).is_err());
    let data = archive::parse(zip(
        "listens/2021/04.jsonl",
        &format!(
            "{}\ninvalid\n{}\n{}",
            record(T, ""),
            record(T, "added"),
            record(T * 1000, "")
        ),
    ))
    .unwrap();
    assert_eq!(
        (
            data.events.len(),
            data.preview.invalid,
            data.preview.collisions
        ),
        (1, 2, 1)
    );
}
#[test]
fn enrichment_repeat_overlap_undo_and_clear() {
    let mut db = setup();
    let data = preview(&db, &[T, T + 100], "");
    assert_eq!(save(&mut db, data).unwrap(), 2);
    let enriched = preview(&db, &[T, T + 100], "added");
    assert_eq!(enriched.preview.existing, 2);
    assert_eq!(save(&mut db, enriched).unwrap(), 0);
    let overlap = preview(&db, &[T + 100, T + 200], "added");
    assert_eq!(save(&mut db, overlap).unwrap(), 1);
    let count = |db: &Connection| {
        db.query_row("SELECT count(*) FROM recap_rounds", [], |r| {
            r.get::<_, i64>(0)
        })
        .unwrap()
    };
    assert_eq!(count(&db), 3);
    clear(&mut db, 1, Scope::UndoImport { batch: 1 }).unwrap();
    assert_eq!(count(&db), 2);
    clear(
        &mut db,
        2,
        Scope::Range {
            from: "2024-01-01".into(),
            to: "2024-12-31".into(),
        },
    )
    .unwrap();
    assert_eq!(count(&db), 2);
    let stale = preview(&db, &[T + 300], "");
    clear(&mut db, 3, Scope::Listenbrainz { enabled: false }).unwrap();
    assert_eq!(count(&db), 0);
    assert!(save(&mut db, stale).is_err());
    clear(&mut db, 4, Scope::Listenbrainz { enabled: true }).unwrap();
    assert_eq!(count(&db), 2);
    clear(
        &mut db,
        5,
        Scope::Range {
            from: "2021-01-01".into(),
            to: "2021-12-31".into(),
        },
    )
    .unwrap();
    assert_eq!(count(&db), 0);
    assert!(plugin_status(&db).unwrap().batches.is_empty());
}
#[test]
fn local_start_not_qualification_matches() {
    let mut db = setup();
    let stale = preview(&db, &[T], "");
    db.execute_batch(
        "INSERT INTO tracks VALUES(1,'file.flac');
        INSERT INTO tags VALUES(1,1,'song','ARTIST','Album','');
        INSERT INTO rounds VALUES(1,'local',1,1,1,50,1618500120000,'2021-04-15');
        INSERT INTO parts VALUES(1,0,'2021-04-15',12,0,1618500000000,1618500120000,120000);",
    )
    .unwrap();
    assert!(save(&mut db, stale).is_err());
    let data = preview(&db, &[T + 5, T + 120], "");
    assert_eq!((data.preview.local, data.preview.added), (1, 1));
    save(&mut db, data).unwrap();
    let (plays, tracks): (i64, i64) = db
        .query_row(
            "SELECT count(*),count(distinct track) FROM recap_rounds",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert_eq!((plays, tracks), (2, 1));
    clear(&mut db, 1, Scope::All).unwrap();
    assert!(plugin_status(&db).unwrap().batches.is_empty());
}

#[test]
#[ignore = "set SPMUSIC_LISTENBRAINZ_FIXTURE to an offline ZIP for a full round trip"]
fn zip_roundtrip_on_disk() {
    let path = std::env::var_os("SPMUSIC_LISTENBRAINZ_FIXTURE").unwrap();
    let file = std::env::temp_dir().join(format!(
        "spmusic-lb-{}-{}.sqlite",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    let read = |db: &Connection| {
        let input = std::io::BufReader::new(std::fs::File::open(&path).unwrap());
        prepare(db, archive::parse(input).unwrap(), 1, 1).unwrap()
    };
    let mut db = open(&file).unwrap();
    clear(&mut db, 0, Scope::Listenbrainz { enabled: true }).unwrap();
    let data = read(&db);
    let n = data.preview.added;
    assert!(n > 0);
    assert_eq!(save(&mut db, data).unwrap(), n);
    drop(db);
    let db = open(&file).unwrap();
    let again = read(&db);
    assert_eq!((again.preview.added, again.preview.existing), (0, n));
    let total: i64 = db
        .query_row("SELECT count(*) FROM recap_rounds", [], |r| r.get(0))
        .unwrap();
    assert_eq!(total, n as i64);
    println!("Persisted {n} listens; reimport adds zero");
    drop(db);
    std::fs::remove_file(file).unwrap();
}
