use super::*;
struct Temp(PathBuf);
impl Temp {
    fn new() -> Self {
        let dir = std::env::temp_dir().join(format!(
            "spmusic-id-{}-{:?}-{}",
            std::process::id(),
            std::thread::current().id(),
            stamp().unwrap()
        ));
        fs::create_dir(&dir).unwrap();
        Self(dir)
    }
}
impl Drop for Temp {
    fn drop(&mut self) {
        fs::remove_dir_all(&self.0).unwrap()
    }
}
fn batch(path: &str) -> Pending {
    Pending {
        ticket: "one".into(),
        folder: PathBuf::new(),
        storage_hash: fingerprint(&Storage::new()).unwrap(),
        registries: BTreeMap::new(),
        rows: vec![(path.into(), String::new(), Some("old".into()))],
    }
}
fn start(dir: &Path) {
    activate(dir, dir, &Storage::new(), batch("D:/a.flac")).unwrap()
}
#[test]
fn migration_repeat_restart_rollback_and_recovery_preserve_ids() {
    let tmp = Temp::new();
    let dir = &tmp.0;
    assert!(!state(dir).unwrap().enabled);
    start(dir);
    let original = state(dir).unwrap().rows;
    assert!(original[0].1.starts_with("song-"));
    start(dir);
    assert_eq!(original, state(dir).unwrap().rows);
    let second = merge(
        dir,
        vec![("D:/b.mp3".into(), String::new(), Some("b".into()))],
    )
    .unwrap();
    assert_ne!(original[0].1, second[0].1);
    let both = state(dir).unwrap().rows;
    switch(dir, false).unwrap();
    assert!(!state(dir).unwrap().enabled);
    recover(dir).unwrap();
    assert_eq!(state(dir).unwrap().rows, both);
    fs::write(dir.join(PRIMARY), b"broken").unwrap();
    assert!(state(dir).is_err());
    recover(dir).unwrap();
    assert_eq!(state(dir).unwrap().rows, both);
    fs::remove_file(dir.join(MIRROR)).unwrap();
    recover(dir).unwrap();
    assert_eq!(state(dir).unwrap().rows, both);
}
#[test]
fn conflict_aborts_both_copies_and_future_schema_is_not_replaced() {
    let tmp = Temp::new();
    let dir = &tmp.0;
    start(dir);
    let original = state(dir).unwrap().rows;
    assert!(merge(
        dir,
        vec![
            ("new".into(), String::new(), None),
            ("D:/a.flac".into(), String::new(), Some("other".into()))
        ]
    )
    .is_err());
    assert_eq!(state(dir).unwrap().rows, original);
    Connection::open(dir.join(PRIMARY))
        .unwrap()
        .execute_batch("PRAGMA user_version=90")
        .unwrap();
    let before = digest(&dir.join(PRIMARY)).unwrap();
    assert!(recover(dir).is_err());
    assert_eq!(before, digest(&dir.join(PRIMARY)).unwrap());
    switch(dir, false).unwrap();
    assert!(!state(dir).unwrap().enabled);
}
#[test]
fn stale_input_or_registry_blocks_publication() {
    let tmp = Temp::new();
    let dir = &tmp.0;
    let mut storage = Storage::new();
    storage.insert("new".into(), None);
    assert!(activate(dir, dir, &storage, batch("p")).is_err());
    let mut damaged = batch("p");
    damaged.folder = dir.to_owned();
    damaged
        .registries
        .insert("storage.json".into(), "different".into());
    save(&dir.join("storage.json"), b"tampered").unwrap();
    assert!(activate(dir, dir, &Storage::new(), damaged).is_err());
    save(&dir.join(REGISTRIES[0]), b"changed").unwrap();
    assert!(activate(dir, dir, &Storage::new(), batch("p")).is_err());
    assert!(!dir.join(PRIMARY).exists());
    assert!(!enabled(dir).unwrap());
}
#[test]
fn rehearsal_promotes_only_local_rows_and_preserves_original_bytes() {
    let tmp = Temp::new();
    let dir = &tmp.0;
    let mut storage: Storage = KEYS
        .iter()
        .map(|key| (format!("spmusic.{key}.v1"), None))
        .collect();
    storage.insert("spmusic.most-played.v1".into(),Some(r#"{"version":1,"entries":[{"sourcePath":"D:/a.flac","playCount":128,"lastPlayedAt":5},{"sourcePath":"https://example.org/live","playCount":2,"lastPlayedAt":1}]}"#.into()));
    let mut report = export(dir, &dir.join("absent"), dir, &storage).unwrap();
    prepare(dir, &storage, &mut report).unwrap();
    let pending = PENDING.lock().unwrap().take().unwrap();
    let id = pending.rows[0].1.clone();
    activate(dir, dir, &storage, pending).unwrap();
    assert_eq!(
        state(dir).unwrap().rows,
        vec![("D:/a.flac".into(), id, None)]
    );
    let saved: Storage =
        serde_json::from_slice(&fs::read(dir.join(&report.folder).join("storage.json")).unwrap())
            .unwrap();
    assert_eq!(saved, storage);
}
