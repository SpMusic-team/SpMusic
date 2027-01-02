use super::*;

#[test]
fn external_days_rank_without_fabricating_time() {
    let mut db = db();
    let reports = Reports::default();
    let before = report(&reports, &mut db, 2024, 2024);
    assert_eq!(before.years[0].totals.qualified, 0);
    db.execute_batch(
        "UPDATE lb_settings SET enabled=1;
        INSERT INTO lb_songs VALUES(1,'identity','External','Artist','Album',NULL);
        INSERT INTO lb_events VALUES(1,10,1,1,'2024-02-29'),(2,10,2,1,'2024-02-29');
        INSERT INTO recap_versions VALUES(2024,1);",
    )
    .unwrap();
    let y = report(&reports, &mut db, 2024, 2024).years.remove(0);
    assert_eq!(
        (y.imported, y.totals.ms, y.active_days, y.totals.qualified),
        (2, 0, 0, 2)
    );
    assert_eq!(y.songs.entries[0].name, "External");
    assert_eq!(y.artists.entries[0].count, 2);
    let page = daily(
        &mut db,
        DayFilter {
            date: "2024-02-29".into(),
            path: None,
            epoch: 1,
            revision: Some(y.revision),
            after: None,
        },
    )
    .unwrap();
    assert_eq!(page.entries[0].path, "listenbrainz:1");
    assert_eq!(page.entries[0].count, 2);
}

fn part(date: &str, hour: u8, ms: i64) -> Part {
    Part {
        day: date.into(),
        hour,
        offset: 480,
        start: 1,
        end: 1 + ms,
        ms,
    }
}
fn song(key: &str, path: &str, date: &str) -> Snapshot {
    Snapshot {
        key: key.into(),
        revision: 1,
        path: path.into(),
        title: "同名曲".into(),
        artist: "甲/乙/甲/AC/DC/+/-".into(),
        album: "同名专辑".into(),
        genre: "摇滚//流行；摇滚".into(),
        threshold: 50,
        qualified_at: Some(1000),
        qualified_day: Some(date.into()),
        parts: vec![part(date, 1, 60000)],
    }
}
fn db() -> Connection {
    let mut db = open(Path::new(":memory:")).unwrap();
    enable(&mut db, 0, true).unwrap();
    db
}
fn report(reports: &Reports, db: &mut Connection, from: i32, to: i32) -> Summary {
    reports.summary(db, "test".into(), from, to).unwrap()
}
#[test]
fn rollover_and_revisions() {
    let mut db = db();
    let reports = Reports::default();
    let mut cross = song("cross", "a", "2027-01-01");
    cross.parts = vec![part("2026-12-31", 23, 60000), part("2027-01-01", 0, 180000)];
    let mut short = song("short", "a", "2027-01-01");
    short.qualified_at = None;
    short.qualified_day = None;
    short.parts = vec![part("2027-01-01", 0, 20000)];
    commit(&mut db, 1, vec![cross, short]).unwrap();
    let s = report(&reports, &mut db, 2026, 2027);
    let (a, b) = (&s.years[0], &s.years[1]);
    assert_eq!(
        (
            a.totals.ms,
            a.totals.qualified,
            b.totals.ms,
            b.totals.qualified
        ),
        (60000, 0, 200000, 1)
    );
    assert_eq!(
        (
            b.artists.total,
            b.artists.entries.iter().map(|r| r.count).sum::<u64>()
        ),
        (4, 4)
    );
    assert_eq!(
        b.genres.iter().map(|g| g.percent).collect::<Vec<_>>(),
        [50, 50]
    );
    assert_eq!(b.songs.total, 1);
    let mut update = song("cross", "a", "2027-01-01");
    update.revision = 2;
    update.parts = vec![part("2026-12-31", 23, 60000), part("2027-01-01", 0, 200000)];
    commit(&mut db, 1, vec![update]).unwrap();
    let s = report(&reports, &mut db, 2026, 2027);
    assert_eq!(s.years[1].totals.ms, 220000);
    clear(
        &mut db,
        1,
        Scope::Range {
            from: "2027-01-01".into(),
            to: "2027-01-01".into(),
        },
    )
    .unwrap();
    let s = report(&reports, &mut db, 2026, 2027);
    assert_eq!(
        (s.epoch, s.years[0].totals.ms, s.years[1].totals.ms),
        (2, 60000, 0)
    );
    assert!(s.years[1].peak_starts.is_empty());
    assert!(s.years[1].genres.is_empty());
    assert!(s.years[1].longest_recorded_streak.is_none());
}

#[test]
fn leap_season_and_missing_days() {
    assert_eq!(
        (1..=12).map(season).collect::<Vec<_>>(),
        [3, 3, 0, 0, 0, 1, 1, 1, 2, 2, 2, 3]
    );
    let mut db = db();
    let mut tracks = vec![];
    for (i, date) in [
        "2024-02-28",
        "2024-02-29",
        "2024-03-01",
        "2024-03-03",
        "2024-06-01",
        "2024-09-01",
    ]
    .into_iter()
    .enumerate()
    {
        let mut t = song(&i.to_string(), "a", date);
        t.parts = vec![part(date, if i % 2 == 0 { 1 } else { 23 }, 60000)];
        if i == 2 {
            t.parts = vec![part("2024-02-29", 23, 1000), part(date, 1, 60000)];
        }
        if i == 3 {
            t.parts[0].ms = 59999;
        }
        if i == 4 {
            t.parts[0].ms = 61000;
        }
        if i == 5 {
            t.parts[0].ms = 60001;
        }
        tracks.push(t);
    }
    commit(&mut db, 1, tracks).unwrap();
    let y = report(&Reports::default(), &mut db, 2024, 2024)
        .years
        .remove(0);
    assert_eq!(y.active_days, 5);
    let s = y.longest_recorded_streak.unwrap();
    assert_eq!(
        (s.from.as_str(), s.to.as_str(), s.days),
        ("2024-02-28", "2024-03-01", 3)
    );
    assert_eq!(y.peak_starts, [0, 22]);
    assert_eq!(
        y.seasons.each_ref().map(|s| s.totals.ms),
        [119999, 61000, 60001, 121000]
    );
    assert_eq!(
        y.seasons.each_ref().map(|s| s.totals.qualified),
        [2, 1, 1, 2]
    );
    assert_eq!(y.totals.ms, y.hours.iter().sum::<i64>());
    assert_eq!(y.totals.ms, y.months.iter().map(|m| m.ms).sum::<i64>());
    assert!(y.repeat.is_none());
}

#[test]
fn day_paging_ties_and_unknown() {
    let mut db = db();
    let date = "2024-01-01";
    for i in 0..52 {
        let path = format!("{i:02}/song");
        let mut items = vec![];
        for j in 0..3 {
            let mut t = song(&format!("{i}-{j}"), &path, date);
            if j == 2 {
                t.artist.clear();
                t.genre.clear();
                t.album.clear();
            }
            items.push(t);
        }
        commit(&mut db, 1, items).unwrap();
    }
    let y = report(&Reports::default(), &mut db, 2024, 2024)
        .years
        .remove(0);
    assert_eq!(
        (y.songs.total, y.songs.tied_at_cutoff, y.albums.total),
        (52, 42, 52)
    );
    assert_eq!((y.unknown_artist, y.unknown_album), (52, 52));
    assert_eq!(y.genres.iter().map(|g| g.percent).sum::<u32>(), 100);
    let r = y.repeat.unwrap();
    assert_eq!((r.path.as_str(), r.count), ("00/song", 3));
    let filter = |after| DayFilter {
        date: date.into(),
        epoch: 1,
        revision: Some(y.revision),
        path: None,
        after,
    };
    let a = daily(&mut db, filter(None)).unwrap();
    let b = daily(&mut db, filter(a.next)).unwrap();
    assert_eq!((a.entries.len(), b.entries.len()), (50, 2));
    assert_eq!(b.entries[0].path, "50/song");
    let one = daily(
        &mut db,
        DayFilter {
            path: Some("01/song".into()),
            ..filter(None)
        },
    )
    .unwrap();
    assert_eq!((one.entries.len(), one.entries[0].count), (1, 3));
    commit(&mut db, 1, vec![song("extra", "a", date)]).unwrap();
    assert!(daily(&mut db, filter(None)).is_err());
    let fresh = daily(
        &mut db,
        DayFilter {
            revision: None,
            ..filter(None)
        },
    )
    .unwrap();
    assert_ne!(fresh.revision, y.revision);
    assert!(daily(
        &mut db,
        DayFilter {
            revision: None,
            ..filter(fresh.next)
        }
    )
    .is_err());
    assert!(Reports::default()
        .summary(&mut db, "x".into(), 2025, 2024)
        .is_err());
}

#[test]
#[ignore = "isolated release benchmark, use --ignored --nocapture"]
fn recap_benchmark() {
    use std::time::Instant;
    let file = std::env::temp_dir().join(format!(
        "spmusic-recap-{}-{}.sqlite3",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    let mut db = open(&file).unwrap();
    enable(&mut db, 0, true).unwrap();
    db.execute_batch(
        "BEGIN;
        WITH RECURSIVE t(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM t WHERE i<10000)
        INSERT INTO tracks SELECT i,printf('D:/artist-%d/song-%d.flac',i%1000,i) FROM t;
        INSERT INTO tags SELECT id,id,'Song '||id,'Artist '||(id%1000)||'/Guest '||(id%70),
            'Album '||(id%500),'Genre '||(id%20)||';Fusion' FROM tracks;
        COMMIT;",
    )
    .unwrap();
    fn p95(times: &mut [f64]) -> f64 {
        times.sort_by(f64::total_cmp);
        times[(times.len() * 95).div_ceil(100) - 1]
    }
    for year in 2020..=2024 {
        db.execute_batch(&format!("BEGIN;
          WITH RECURSIVE t(i) AS (SELECT 0 UNION ALL SELECT i+1 FROM t WHERE i<99999)
          INSERT INTO rounds(token,revision,track,tag,threshold,qualified_at,qualified_day)
          SELECT '{year}-'||i,1,1+i%10000,1+i%10000,50,1,date('{year}-01-01','+'||(i*365/100000)||' days') FROM t;
          INSERT INTO parts SELECT id,0,qualified_day,id%24,480,1,90001,90000 FROM rounds
              WHERE qualified_day BETWEEN '{year}-01-01' AND '{year}-12-31';
          COMMIT; PRAGMA wal_checkpoint(TRUNCATE);")).unwrap();
        if year != 2020 && year != 2024 {
            continue;
        }
        let mut read = reader(file.clone()).unwrap();
        let reports = Reports::default();
        let measure = || {
            let start = Instant::now();
            let result = report(&reports, &mut reader(file.clone()).unwrap(), 2020, year);
            let bytes = serde_json::to_vec(&result).unwrap();
            let elapsed = start.elapsed().as_secs_f64() * 1000.;
            for y in &result.years {
                assert_eq!(
                    (y.totals.ms, y.totals.qualified, y.songs.total),
                    (9000000000, 100000, 10000)
                );
                assert_eq!(y.totals.ms, y.hours.iter().sum::<i64>());
                assert_eq!(
                    y.totals.qualified,
                    y.seasons.iter().map(|s| s.totals.qualified).sum::<u64>()
                );
            }
            (elapsed, bytes)
        };
        let (first, reference) = measure();
        let mut warm = vec![];
        let mut rebuild = vec![];
        for _ in 0..30 {
            let (elapsed, json) = measure();
            assert_eq!(json, reference);
            warm.push(elapsed);
            reports.invalidate();
            let (elapsed, json) = measure();
            assert_eq!(json, reference);
            rebuild.push(elapsed);
        }
        println!(
            "through={year} db={} bytes={} first={first:.2}ms warm_p95={:.2}ms rebuild_p95={:.2}ms",
            file.metadata().unwrap().len(),
            reference.len(),
            p95(&mut warm),
            p95(&mut rebuild)
        );
        if year == 2024 {
            // Bump only the last year's version, mimicking an active listening session.
            let mut partial = vec![];
            for _ in 0..30 {
                db.execute("INSERT INTO recap_versions VALUES (2024,1) ON CONFLICT(year) DO UPDATE SET revision=revision+1",[]).unwrap();
                partial.push(measure().0);
            }
            println!("one_year_dirty_p95={:.2}ms", p95(&mut partial));
            let stop = Arc::new(AtomicBool::new(false));
            let done = stop.clone();
            let handle = std::thread::spawn(move || {
                let mut n = 0;
                while !done.load(Ordering::Relaxed) {
                    reports.invalidate();
                    report(&reports, &mut read, 2020, 2024);
                    n += 1;
                }
                n
            });
            let mut writes = vec![];
            for i in 1..=60 {
                std::thread::sleep(Duration::from_millis(50));
                let mut row = song("writer", "writer", "2025-01-01");
                row.revision = i;
                let start = Instant::now();
                commit(&mut db, 1, vec![row]).unwrap();
                writes.push(start.elapsed().as_secs_f64() * 1000.);
            }
            stop.store(true, Ordering::Relaxed);
            println!(
                "concurrent_reads={} write_p95={:.2}ms",
                handle.join().unwrap(),
                p95(&mut writes)
            );
        }
    }
    drop(db);
    std::fs::remove_file(file).unwrap();
}

#[test]
fn migrate_legacy_rows_and_repeated_hour() {
    let file = std::env::temp_dir().join(format!(
        "spmusic-recap-v1-{}-{}.sqlite3",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    {
        let db = Connection::open(&file).unwrap();
        db.execute_batch(include_str!("../../listening_history.sql"))
            .unwrap();
        db.execute_batch(
            "INSERT INTO tracks VALUES(1,'a');
            INSERT INTO tags VALUES(1,1,'Song','A/B','Album','Jazz;Pop');
            INSERT INTO rounds VALUES(1,'r',1,1,1,50,1,'2024-11-03');
            INSERT INTO parts VALUES(1,0,'2024-11-03',1,-240,1,30001,30000),
                                    (1,1,'2024-11-03',1,-300,3600001,3630001,30000);",
        )
        .unwrap();
    }
    let mut db = open(&file).unwrap();
    let reports = Reports::default();
    let y = report(&reports, &mut db, 2024, 2024).years.remove(0);
    assert_eq!(
        (y.hours[1], y.totals.ms, y.totals.qualified, y.active_days),
        (60000, 60000, 1, 1)
    );
    assert_eq!((y.artists.total, y.genres.len(), y.revision), (2, 2, 0));
    assert_eq!(y.genres[0].weight, 0.5);
    assert_eq!(y.seasons[2].totals.ms, 60000);
    assert!(y.repeat.is_none());
    let cancel = Arc::new(AtomicBool::new(false));
    *reports.active.lock().unwrap() = Some(("r".into(), cancel.clone(), db.get_interrupt_handle()));
    reports.cancel(Some("other"));
    assert!(!cancel.load(Ordering::Relaxed));
    reports.cancel(Some("r"));
    assert!(cancel.load(Ordering::Relaxed));
    assert!(reports.read(&mut db, &cancel, 2024, 2024).is_err());
    drop(db);
    std::fs::remove_file(file).unwrap();
}

#[test]
#[ignore = "isolated distribution and cardinality stress test"]
fn recap_distributions() {
    for (n, unique) in [(10000, 10000), (100000, 1), (100000, 100000)] {
        let mut db = db();
        db.execute_batch(&format!("BEGIN;
          WITH RECURSIVE t(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM t WHERE i<{unique})
          INSERT INTO tracks SELECT i,'D:/'||i||'.wav' FROM t;
          INSERT INTO tags SELECT id,id,'Song '||id,'Artist '||id,'Album '||id,'Jazz;Folk' FROM tracks;
          WITH RECURSIVE t(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM t WHERE i<{n})
          INSERT INTO rounds SELECT i,'r'||i,1,1+(i-1)%{unique},1+(i-1)%{unique},50,
            CASE WHEN i%4!=0 THEN i END,CASE WHEN i%4!=0 THEN '2024-02-29' END FROM t;
          INSERT INTO parts SELECT id,0,'2024-02-29',0,480,1,1001,1000 FROM rounds;
          INSERT INTO parts SELECT id,1,'2024-02-29',1,480,1001,2001,1000 FROM rounds WHERE id%4!=0;
          COMMIT;")).unwrap();
        let start = std::time::Instant::now();
        let y = report(&Reports::default(), &mut db, 2024, 2024)
            .years
            .remove(0);
        let elapsed = start.elapsed();
        let page = query(
            &mut db,
            Filter {
                from: None,
                to: None,
                path: None,
                before: None,
            },
        )
        .unwrap();
        assert_eq!(
            (page.ms, page.qualified as u64),
            (y.totals.ms, y.totals.qualified)
        );
        assert_eq!(y.totals.ms, 1750 * n);
        assert_eq!(y.totals.qualified, (3 * n / 4) as u64);
        if unique == 1 {
            assert_eq!(y.repeat.unwrap().count, 75000);
        } else {
            assert!(y.repeat.is_none());
            assert_eq!(y.songs.total, (3 * n / 4) as usize);
        }
        println!("{n} rounds / {unique} songs, aggregate={elapsed:?}");
    }
}

#[test]
fn closing_report_detaches_cache_without_touching_history() {
    let mut db = db();
    commit(&mut db, 1, vec![song("first", "song", "2024-01-02")]).unwrap();
    let (writer, _rx) = std::sync::mpsc::sync_channel(1);
    let history = History {
        writer,
        file: Default::default(),
        reports: Default::default(),
    };
    let old = history.reports.lock().unwrap().clone();
    let first = report(&old, &mut db, 2024, 2024);
    assert_eq!(old.cache.lock().unwrap().len(), 1);
    history.release_reports();
    assert!(old.cache.lock().unwrap().is_empty());
    let fresh = history.reports.lock().unwrap().clone();
    assert!(!Arc::ptr_eq(&old, &fresh));
    let again = report(&fresh, &mut db, 2024, 2024);
    assert_eq!(
        serde_json::to_vec(&first).unwrap(),
        serde_json::to_vec(&again).unwrap()
    );
    assert!(status(&db).unwrap().enabled);
}
