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
fn profiles_require_selected_unchanged_files_and_reject_silence() {
    compare_containers(13);
    compare_containers(48);
}

fn compare_containers(seconds: u32) {
    let (dir, registry, a, _) = setup();
    fs::remove_file(&a).unwrap();
    let path = a.with_extension("wav");
    let size = seconds * 8000 * 2;
    let mut wav = b"RIFF".to_vec();
    wav.extend((36 + size).to_le_bytes());
    wav.extend(b"WAVEfmt ");
    wav.extend(16u32.to_le_bytes());
    wav.extend([1, 0, 1, 0]);
    wav.extend(8000u32.to_le_bytes());
    wav.extend(16000u32.to_le_bytes());
    wav.extend([2, 0, 16, 0]);
    wav.extend(b"data");
    wav.extend(size.to_le_bytes());
    wav.resize(44 + size as usize, 0);
    fs::write(&path, &wav).unwrap();
    assert!(profiles::decode(fs::File::open(&path).unwrap()).is_none());
    for (i, frame) in wav[44..].chunks_exact_mut(2).enumerate() {
        let amplitude: i16 = if i / 1600 % 2 == 0 { 200 } else { 1000 };
        frame.copy_from_slice(&(if i % 2 == 0 { amplitude } else { -amplitude }).to_le_bytes());
    }
    fs::write(&path, &wav).unwrap();
    let delta = sync(&dir.0, &registry).unwrap();
    let (hash, _, (name, _, _)) = &delta.singles[0];
    let request = vec![(name.clone(), hash.clone())];
    assert!(
        profiles::inputs(&dir.0, &LibraryFolderSettings::default(), request.clone()).unwrap()[0]
            .is_none()
    );
    let items = profiles::inputs(&dir.0, &delta.settings, request).unwrap();
    let evidence = items[0].as_ref().unwrap();
    let reference = profiles::checked(evidence).unwrap();
    assert_eq!(reference.levels.len(), if seconds == 48 { 150 } else { 63 });
    // Encode the same samples as big-endian AIFF, with an 80-bit 8 kHz rate.
    let mut aiff = b"FORM".to_vec();
    aiff.extend((46 + size).to_be_bytes());
    aiff.extend(b"AIFFCOMM");
    aiff.extend(18u32.to_be_bytes());
    aiff.extend(1u16.to_be_bytes());
    aiff.extend((size / 2).to_be_bytes());
    aiff.extend(16u16.to_be_bytes());
    aiff.extend([0x40, 0x0b, 0xfa, 0, 0, 0, 0, 0, 0, 0]);
    aiff.extend(b"SSND");
    aiff.extend((size + 8).to_be_bytes());
    aiff.extend([0; 8]);
    for frame in wav[44..].chunks_exact(2) {
        aiff.extend([frame[1], frame[0]]);
    }
    let alternate = path.with_extension("aiff");
    fs::write(&alternate, aiff).unwrap();
    let other = profiles::decode(fs::File::open(alternate).unwrap()).unwrap();
    // The demuxers report slightly different fractional frame durations.
    assert!((other.seconds - reference.seconds).abs() < 0.001);
    assert_eq!(other.levels, reference.levels);
    fs::write(&path, b"changed").unwrap();
    assert!(profiles::checked(evidence).is_none());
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
