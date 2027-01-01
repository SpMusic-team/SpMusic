use super::*;

struct Temp(PathBuf);
impl Drop for Temp {
    fn drop(&mut self) {
        fs::remove_dir_all(&self.0).unwrap()
    }
}
fn setup() -> (Temp, LibraryFolderRegistry, PathBuf, PathBuf) {
    let dir = std::env::temp_dir().join(format!(
        "spm-move-{}-{:?}-{}",
        std::process::id(),
        std::thread::current().id(),
        stamp().unwrap()
    ));
    create_pair(&dir).unwrap();
    switch(&dir, true).unwrap();
    let registry = LibraryFolderRegistry::new(&dir);
    for name in ["a", "b"] {
        let folder = dir.join(name);
        fs::create_dir(&folder).unwrap();
        registry.add(folder.to_str().unwrap()).unwrap();
    }
    let a = dir.join("a/旧.mp3");
    let b = dir.join("b/new.mp3");
    fs::write(&a, b"original").unwrap();
    (Temp(dir), registry, a, b)
}

#[test]
fn rename_across_roots_replays_until_acknowledged() {
    let (dir, registry, a, b) = setup();
    let scan = || sync(&dir.0, &registry).unwrap();
    let baseline = scan();
    assert_eq!(baseline.hashed, 1);
    assert_eq!(scan().hashed, 0);
    fs::rename(&a, &b).unwrap();
    let moved = scan();
    assert_eq!(moved.changes.len(), 1);
    assert_eq!(moved.rows[0].1, baseline.rows[0].1);
    assert_ne!(moved.rows[0].2, baseline.rows[0].2);
    assert_eq!(moved.batch, scan().batch);
    assert!(has_pending(&dir.0).unwrap());
    assert!(ack(&dir.0, "wrong").is_err());
    let mut db = Connection::open_in_memory().unwrap();
    db.execute_batch("CREATE TABLE tracks(path TEXT UNIQUE, count INTEGER);")
        .unwrap();
    db.execute("INSERT INTO tracks VALUES(?,128)", [&baseline.rows[0].0])
        .unwrap();
    for _ in 0..2 {
        history_paths(&mut db, &moved.changes).unwrap()
    }
    assert_eq!(
        db.query_row(
            "SELECT count FROM tracks WHERE path=?",
            [&moved.rows[0].0],
            |r| r.get::<_, usize>(0)
        )
        .unwrap(),
        128
    );
    ack(&dir.0, moved.batch.as_ref().unwrap()).unwrap();
    assert!(!has_pending(&dir.0).unwrap());
    assert!(scan().changes.is_empty());
    fs::rename(&b, &a).unwrap();
    assert_eq!(scan().rows, baseline.rows);
}

#[test]
fn duplicate_copy_and_ambiguous_missing_files_do_not_steal_identity() {
    let (dir, registry, a, b) = setup();
    let scan = || sync(&dir.0, &registry).unwrap();
    scan();
    fs::copy(&a, &b).unwrap();
    let copy = scan();
    assert!(copy.changes.is_empty());
    assert_ne!(copy.rows[0].1, copy.rows[1].1);
    assert_eq!(copy.duplicates.len(), 1);
    assert_eq!(copy.duplicates[0].bytes, 8);
    assert_eq!(copy.duplicates[0].members.len(), 2);
    assert_eq!(scan().duplicates[0].members, copy.duplicates[0].members);
    fs::copy(&b, b.with_file_name("other.mp3")).unwrap();
    fs::remove_file(&a).unwrap();
    fs::remove_file(&b).unwrap();
    assert!(scan().changes.is_empty());
}

#[cfg(windows)]
#[test]
fn saved_drive_letter_is_projected_before_the_next_scan() {
    let (dir, registry, _, _) = setup();
    let mut settings = registry.get().unwrap();
    settings.roots[0]
        .directory_rules
        .push(crate::library_folders::DirectorySelectionRule {
            relative_path: "excluded".into(),
            selected: false,
        });
    registry
        .replace(ReplaceFoldersInput {
            expected_revision: settings.revision,
            roots: settings.roots,
        })
        .unwrap();
    let baseline = sync(&dir.0, &registry).unwrap();
    let original = &baseline.settings.roots[0].path;
    let current = &original.trim_start_matches(r"\\?\")[..2];
    let saved = if current == "Z:" { "Y:" } else { "Z:" };
    // Only rewrite the persisted fixture. No drive letters are mounted or changed.
    let file = dir.0.join("library-folders.v1.json");
    let contents = fs::read_to_string(&file).unwrap();
    fs::write(file, contents.replace(current, saved)).unwrap();
    let db = pair(&dir.0).unwrap();
    for schema in ["main", "recovery"] {
        db.execute(
            &format!("UPDATE {schema}.mounts SET path=replace(path,?1,?2)"),
            [current, saved],
        )
        .unwrap();
        db.execute(&format!("UPDATE {schema}.observations SET path=replace(path,?1,?2),data=replace(data,?1,?2)"),[current,saved]).unwrap();
        db.execute(
            &format!(
                "UPDATE {schema}.identities SET path=replace(path,?1,?2),legacy_id='previous'"
            ),
            [current, saved],
        )
        .unwrap();
    }
    drop(db);
    let prior = registry.get().unwrap();
    assert_ne!(prior.roots, baseline.settings.roots);
    assert_eq!(
        monitor(&dir.0).unwrap()(&prior.roots[0].path).as_ref(),
        Some(original)
    );
    let remounted = sync(&dir.0, &registry).unwrap();
    assert_eq!(remounted.settings.roots, baseline.settings.roots);
    assert_eq!(remounted.rows, baseline.rows);
    assert_eq!(remounted.changes[0].old_id, "previous");
}

#[test]
fn repeat_entries_keep_their_own_ids_when_parent_moves() {
    let (dir, registry, a, b) = setup();
    let scan = || sync(&dir.0, &registry).unwrap();
    let original = scan();
    let token = "f".repeat(32);
    let entry = format!("entry-{token}");
    let virtual_path = format!("{}/.spmusic-entry-{token}.mp3", original.rows[0].0);
    let registered = merge(
        &dir.0,
        vec![(virtual_path, String::new(), Some(entry.clone()))],
    )
    .unwrap();
    fs::rename(&a, &b).unwrap();
    let moved = scan();
    assert_eq!(moved.changes.len(), 2);
    let repeated = moved.rows.iter().find(|r| r.1 == registered[0].1).unwrap();
    assert_eq!(repeated.2.as_ref(), Some(&entry));
    assert!(repeated.0.contains("/new.mp3/.spmusic-entry-"));
}

#[test]
fn duplicates_ignore_missing_empty_and_changed_locations() {
    let (dir, registry, a, b) = setup();
    let scan = || sync(&dir.0, &registry).unwrap();
    fs::write(a.with_file_name("empty.mp3"), b"").unwrap();
    fs::write(b.with_file_name("empty.mp3"), b"").unwrap();
    fs::copy(&a, &b).unwrap();
    assert_eq!(scan().duplicates.len(), 1);
    fs::write(&b, b"different").unwrap();
    let changed = scan();
    assert_eq!(changed.conflicts.len(), 1);
    assert!(changed.duplicates.is_empty());
    fs::remove_file(&b).unwrap();
    assert!(scan().duplicates.is_empty());
}

#[test]
fn changed_content_is_isolated_until_original_is_found() {
    let (dir, registry, a, b) = setup();
    let scan = || sync(&dir.0, &registry).unwrap();
    let first = scan();
    let outside = dir.0.join("removed.mp3");
    fs::rename(&a, &outside).unwrap();
    fs::write(&a, b"new recording").unwrap();
    assert_eq!(scan().conflicts, vec![first.rows[0].0.clone()]);
    fs::rename(&outside, &b).unwrap();
    let next = scan();
    assert!(next.conflicts.is_empty());
    assert_eq!(next.changes[0].song_id, first.rows[0].1);
    assert_eq!(next.rows.len(), 2);
    assert!(next
        .rows
        .iter()
        .any(|row| row.0 == first.rows[0].0 && row.1 != first.rows[0].1));
}

#[test]
fn unique_digest_can_recover_copy_delete_but_not_a_different_recording() {
    let (dir, registry, a, b) = setup();
    let scan = || sync(&dir.0, &registry).unwrap();
    let original = scan();
    fs::copy(&a, &b).unwrap();
    fs::remove_file(&a).unwrap();
    let moved = scan();
    assert_eq!(moved.changes[0].song_id, original.rows[0].1);
    ack(&dir.0, &moved.batch.unwrap()).unwrap();
    fs::remove_file(&b).unwrap();
    fs::write(&a, b"other content").unwrap();
    assert!(scan().changes.is_empty());
}
