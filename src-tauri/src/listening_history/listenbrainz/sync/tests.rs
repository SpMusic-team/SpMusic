use super::*;
use crate::listening_history::listenbrainz::tests::{record, zip};
use std::{
    io::{BufRead, BufReader, Write},
    net::TcpListener,
};
const T: i64 = 1_767_225_600;
fn fixture() -> (tempfile::TempDir, PathBuf, Connection) {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("history");
    let mut db = open(&path).unwrap();
    clear(&mut db, 0, Scope::Listenbrainz { enabled: true }).unwrap();
    db.execute("INSERT INTO lb_sync(username) VALUES('test')", [])
        .unwrap();
    (dir, path, db)
}
fn latest(db: &Connection) -> Job {
    read(db).unwrap().unwrap()
}
fn server(sequence: Vec<(String, u16, Vec<u8>)>) -> (api::Api, std::thread::JoinHandle<()>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let root = format!("http://{}/1/", listener.local_addr().unwrap());
    let handle = std::thread::spawn(move || {
        for (path, code, body) in sequence {
            let (mut conn, _) = listener.accept().unwrap();
            conn.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
            let mut reader = BufReader::new(&conn);
            let mut headers = String::new();
            while !headers.ends_with("\r\n\r\n") {
                assert!(reader.read_line(&mut headers).unwrap() > 0);
            }
            assert!(
                headers.starts_with(&format!("{path} HTTP/1.1")),
                "{headers}"
            );
            assert!(headers
                .to_lowercase()
                .contains("authorization: token fixture"));
            write!(conn,"HTTP/1.1 {code} Test\r\nX-RateLimit-Reset-In: 7200\r\nConnection: close\r\nContent-Length: {}\r\n\r\n",body.len()).unwrap();
            conn.write_all(&body).unwrap();
        }
    });
    (api::Api::fixture(root.parse().unwrap()), handle)
}
fn job_json(state: &str) -> Vec<u8> {
    format!(r#"{{"export_id":42,"status":"{state}","created":"2026-01-01T00:00:00+00:00","start_time":null,"end_time":null,"available_until":"2026-01-31T00:00:00Z"}}"#).into_bytes()
}
fn page(rows: Vec<String>) -> Vec<u8> {
    format!(
        r#"{{"payload":{{"user_id":"test","listens":[{}]}}}}"#,
        rows.join(",")
    )
    .into_bytes()
}
#[test]
fn offline_then_export_restart_and_incremental_overlap() {
    let (_dir, path, mut db) = fixture();
    let offline = archive::parse(zip("listens/2025/12.jsonl", &record(T - 1, ""))).unwrap();
    let input = prepare(&db, offline, 1, 1).unwrap();
    save(&mut db, input).unwrap();
    let bytes = zip(
        "listens/2025/12.jsonl",
        &format!("{}\n{}", record(T - 1, "new"), record(T - 2, "")),
    )
    .into_inner();
    let (api, worker) = server(vec![
        ("GET /1/export/list".into(), 200, b"[]".to_vec()),
        ("POST /1/export/".into(), 200, job_json("waiting")),
        ("GET /1/export/42".into(), 200, job_json("completed")),
        ("GET /1/export/42/download".into(), 200, bytes),
        (
            "GET /1/validate-token".into(),
            200,
            br#"{"valid":true,"user_name":"test"}"#.to_vec(),
        ),
        (
            format!("GET /1/user/test/listens?count=1000&max_ts={}", T + 2001),
            200,
            page((0..1000).map(|i| record(T + 1000 - i, "")).collect()),
        ),
        (
            format!("GET /1/user/test/listens?count=1000&max_ts={}", T + 2),
            200,
            page(vec![
                record(T + 1, ""),
                record(T - 1, ""),
                record(T - 2, ""),
                record(T - 50, ""),
                record(T - 200000, ""),
            ]),
        ),
    ]);
    let job = latest(&db);
    apply(&mut db, &job, api.fetch(&job, T), T).unwrap();
    assert_eq!(latest(&db).export_id, Some(42));
    assert!(latest(&db).next_at >= T + 30);
    drop(db);
    let mut db = open(&path).unwrap();
    for t in [T + 45, T + 2000] {
        let job = latest(&db);
        let step = prepare_step(&job, path.clone(), api.fetch(&job, t).unwrap()).unwrap();
        apply(&mut db, &job, Ok(step), t).unwrap();
    }
    worker.join().unwrap();
    let job = latest(&db);
    assert_eq!(
        (job.account, job.cursor, job.export_id),
        (Some(17), Some(T + 2000), None)
    );
    let count = |db: &Connection| {
        db.query_row("SELECT count(*) FROM recap_rounds", [], |r| {
            r.get::<_, usize>(0)
        })
        .unwrap()
    };
    assert_eq!(count(&db), 1003);
    assert_eq!(plugin_status(&db).unwrap().batches[0].count, 1001);
    clear(&mut db, 1, Scope::UndoImport { batch: 3 }).unwrap();
    assert_eq!(count(&db), 2);
    assert!(latest(&db).paused);
}
#[test]
fn failure_does_not_advance_cursor_or_repeat_failed_export() {
    let (_dir, _path, mut db) = fixture();
    db.execute("UPDATE lb_sync SET job=42", []).unwrap();
    let (api, worker) = server(vec![
        ("GET /1/export/42".into(), 429, vec![]),
        ("GET /1/export/42".into(), 200, job_json("failed")),
    ]);
    let job = latest(&db);
    apply(&mut db, &job, api.fetch(&job, T), T).unwrap();
    let job = latest(&db);
    assert!(!job.paused);
    assert_eq!(job.next_at, T + 7200);
    apply(&mut db, &job, api.fetch(&job, T + 7200), T + 7200).unwrap();
    worker.join().unwrap();
    assert!(latest(&db).paused);
    assert_eq!(latest(&db).cursor, None);
}
#[test]
fn paused_and_cleared_jobs_cannot_commit() {
    let (_dir, _path, mut db) = fixture();
    let old = latest(&db);
    control(&mut db, Action::Pause, None).unwrap();
    apply(&mut db, &old, Ok(Step::Download(1)), T).unwrap();
    assert!(latest(&db).paused);
    control(&mut db, Action::Full, None).unwrap();
    let active = latest(&db);
    assert!(active.refresh.is_some());
    clear(&mut db, 1, Scope::All).unwrap();
    apply(&mut db, &active, Ok(Step::Download(2)), T).unwrap();
    assert_eq!(latest(&db).export_id, None);
}

#[test]
fn empty_export_advances_without_a_batch_and_failed_writes_are_atomic() {
    let (_dir, path, mut db) = fixture();
    let job = latest(&db);
    let empty = archive::parse_export(zip("listens/2026/1.jsonl", ""), true).unwrap();
    let step = prepare_step(&job, path.clone(), Step::Data(empty, T)).unwrap();
    apply(&mut db, &job, Ok(step), T).unwrap();
    let job = latest(&db);
    assert_eq!(
        (job.cursor, job.account, job.next_at),
        (Some(T), Some(17), T + 3600)
    );
    assert!(plugin_status(&db).unwrap().batches.is_empty());
    let data = archive::parse(zip("listens/2026/1.jsonl", &record(T + 60, ""))).unwrap();
    let step = prepare_step(&job, path, Step::Data(data, T + 3600)).unwrap();
    db.execute_batch("CREATE TRIGGER reject_cursor BEFORE UPDATE ON lb_sync BEGIN SELECT raise(ABORT,'test'); END;").unwrap();
    assert!(apply(&mut db, &job, Ok(step), T + 3600).is_err());
    assert_eq!(latest(&db).cursor, Some(T));
    assert!(plugin_status(&db).unwrap().batches.is_empty());
}

#[test]
fn stale_job_cannot_send_another_request() {
    let (_dir, path, mut db) = fixture();
    let job = latest(&db);
    let mut api = api::Api::fixture("http://127.0.0.1:1/".parse().unwrap());
    api.guard = Some((Connection::open(path).unwrap(), job.clone()));
    control(&mut db, Action::Pause, None).unwrap();
    assert_eq!(api.fetch(&job, T).err().unwrap().message, "本轮同步已取消");
}
