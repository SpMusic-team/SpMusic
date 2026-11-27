use std::{
    collections::{HashMap, HashSet},
    fs,
    path::{Path, PathBuf},
};

use serde::{Deserialize, Serialize};

use crate::{
    audio::{has_supported_audio_extension, AudioController, AudioFolderPlaylist},
    library_folders::{selected_folder_track_paths, LibraryError, LibraryFolderRegistry},
    library_playlists::LibraryPlaylistRegistry,
};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RescanPlaylistsInput {
    #[serde(default)]
    pub source_path: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RescanPlaylistsResult {
    pub playlists: Vec<AudioFolderPlaylist>,
    pub scanned_playlists: usize,
    pub updated_playlists: usize,
    pub resolved_entries: usize,
    pub unresolved_entries: usize,
}

pub fn rescan_playlists(
    input: RescanPlaylistsInput,
    audio: &AudioController,
    folders: &LibraryFolderRegistry,
    registry: &LibraryPlaylistRegistry,
) -> Result<RescanPlaylistsResult, LibraryError> {
    let result = rescan_playlists_core(input, folders, registry)?;
    for playlist in &result.playlists {
        audio.remember_playlist(playlist);
    }
    Ok(result)
}

fn rescan_playlists_core(
    input: RescanPlaylistsInput,
    folders: &LibraryFolderRegistry,
    registry: &LibraryPlaylistRegistry,
) -> Result<RescanPlaylistsResult, LibraryError> {
    let candidate_paths = selected_folder_track_paths(&folders.get()?);
    let index = LibraryTrackIndex::from_paths(candidate_paths);
    let batch = registry.resolve_entries(
        input.source_path.as_deref(),
        |playlist_dir, stale_path, occupied_keys| {
            index.resolve(playlist_dir, stale_path, occupied_keys)
        },
    )?;

    Ok(RescanPlaylistsResult {
        playlists: batch.playlists,
        scanned_playlists: batch.scanned_playlists,
        updated_playlists: batch.updated_playlists,
        resolved_entries: batch.resolved_entries,
        unresolved_entries: batch.unresolved_entries,
    })
}

#[derive(Debug)]
struct CandidateEntry {
    canonical_path: String,
    path_key: String,
    segments_lower: Vec<String>,
}

struct LibraryTrackIndex {
    entries: Vec<CandidateEntry>,
    by_parent_short_name: HashMap<(String, String, String), Vec<usize>>,
    by_short_name: HashMap<(String, String), Vec<usize>>,
    by_file_name: HashMap<String, Vec<usize>>,
}

impl LibraryTrackIndex {
    fn from_paths(paths: Vec<String>) -> Self {
        let mut unique = paths;
        unique.sort();
        unique.dedup_by(|left, right| index_path_key(left) == index_path_key(right));

        let mut entries = Vec::with_capacity(unique.len());
        let mut by_parent_short_name: HashMap<(String, String, String), Vec<usize>> = HashMap::new();
        let mut by_short_name: HashMap<(String, String), Vec<usize>> = HashMap::new();
        let mut by_file_name: HashMap<String, Vec<usize>> = HashMap::new();

        for canonical_path in unique {
            let segments_lower = split_lower_segments(&canonical_path);
            let Some(file_name) = segments_lower.last().cloned() else {
                continue;
            };
            let short_name = trailing_segment(&segments_lower, 1);
            let parent_name = trailing_segment(&segments_lower, 2);
            let entry_index = entries.len();
            let path_key = index_path_key(&canonical_path);

            entries.push(CandidateEntry {
                canonical_path,
                path_key,
                segments_lower,
            });

            if let (Some(parent), Some(short)) = (parent_name, short_name.as_ref()) {
                by_parent_short_name
                    .entry((parent, short.clone(), file_name.clone()))
                    .or_default()
                    .push(entry_index);
            }
            if let Some(short) = short_name {
                by_short_name
                    .entry((short, file_name.clone()))
                    .or_default()
                    .push(entry_index);
            }
            by_file_name.entry(file_name).or_default().push(entry_index);
        }

        Self {
            entries,
            by_parent_short_name,
            by_short_name,
            by_file_name,
        }
    }

    fn resolve(
        &self,
        playlist_directory_path: &str,
        stale_path: &str,
        occupied_keys: &HashSet<String>,
    ) -> Option<String> {
        let stale_segments = split_lower_segments(stale_path);
        let file_name = stale_segments.last()?;
        let short_name = trailing_segment(&stale_segments, 1);
        let parent_name = trailing_segment(&stale_segments, 2);

        // Tier 1: grandparent + parent + file_name (case-insensitive)
        if let (Some(parent), Some(short)) = (parent_name, short_name.as_ref()) {
            let key = (parent, short.clone(), file_name.clone());
            if let Some(indices) = self.by_parent_short_name.get(&key) {
                if let Some(matched) = self.pick_best(indices, &stale_segments, occupied_keys) {
                    return Some(matched);
                }
            }
        }

        // Tier 2: parent + file_name (case-insensitive)
        if let Some(short) = short_name.as_ref() {
            let key = (short.clone(), file_name.clone());
            if let Some(indices) = self.by_short_name.get(&key) {
                if let Some(matched) = self.pick_best(indices, &stale_segments, occupied_keys) {
                    return Some(matched);
                }
            }
        }

        // Tier 3: relative to the playlist's own directory (j3.c1 pass d)
        if let Some(matched) = resolve_in_playlist_directory(
            Path::new(playlist_directory_path),
            short_name.as_deref(),
            file_name,
            occupied_keys,
        ) {
            return Some(matched);
        }

        // Tier 4: filename-only fallback across selected library folders (pswitch_c / j3.c1 pass e)
        if let Some(indices) = self.by_file_name.get(file_name) {
            if let Some(matched) = self.pick_best(indices, &stale_segments, occupied_keys) {
                return Some(matched);
            }
        }

        None
    }

    fn pick_best(
        &self,
        indices: &[usize],
        stale_segments: &[String],
        occupied_keys: &HashSet<String>,
    ) -> Option<String> {
        indices
            .iter()
            .map(|&index| &self.entries[index])
            .filter(|entry| !occupied_keys.contains(&entry.path_key))
            .max_by(|left, right| {
                common_suffix_len(&left.segments_lower, stale_segments)
                    .cmp(&common_suffix_len(&right.segments_lower, stale_segments))
                    // Reverse lexical compare so max_by selects the smallest canonical_path on ties.
                    .then_with(|| right.canonical_path.cmp(&left.canonical_path))
            })
            .map(|entry| entry.canonical_path.clone())
    }
}

fn resolve_in_playlist_directory(
    playlist_dir: &Path,
    short_name: Option<&str>,
    file_name: &str,
    occupied_keys: &HashSet<String>,
) -> Option<String> {
    let canonical_dir = playlist_dir.canonicalize().ok()?;
    if !canonical_dir.is_dir() {
        return None;
    }

    let mut candidates: Vec<PathBuf> = Vec::with_capacity(2);
    if let Some(short) = short_name {
        candidates.push(canonical_dir.join(short).join(file_name));
    }
    candidates.push(canonical_dir.join(file_name));

    for candidate in candidates {
        let Ok(metadata) = fs::symlink_metadata(&candidate) else {
            continue;
        };
        if metadata.file_type().is_symlink() || !metadata.is_file() {
            continue;
        }
        let Ok(canonical) = candidate.canonicalize() else {
            continue;
        };
        if !canonical.starts_with(&canonical_dir) || !has_supported_audio_extension(&canonical) {
            continue;
        }
        let canonical_str = canonical.to_string_lossy().into_owned();
        if !occupied_keys.contains(&index_path_key(&canonical_str)) {
            return Some(canonical_str);
        }
    }

    None
}

fn split_lower_segments(path: &str) -> Vec<String> {
    path.replace('\\', "/")
        .split('/')
        .filter(|segment| !segment.is_empty())
        .map(|segment| segment.to_lowercase())
        .collect()
}

fn trailing_segment(segments: &[String], offset_from_end: usize) -> Option<String> {
    let index = segments.len().checked_sub(1 + offset_from_end)?;
    Some(segments[index].clone())
}

fn common_suffix_len(left: &[String], right: &[String]) -> usize {
    left.iter()
        .rev()
        .zip(right.iter().rev())
        .take_while(|(a, b)| a == b)
        .count()
}

fn index_path_key(value: &str) -> String {
    if crate::audio::network::is_stream(value) {
        return value.to_owned();
    }
    #[cfg(target_os = "windows")]
    {
        value.to_lowercase()
    }
    #[cfg(not(target_os = "windows"))]
    {
        value.to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        audio::import_m3u8_playlist,
        library_folders::{DirectorySelectionRule, RootSelection},
    };
    use std::time::{SystemTime, UNIX_EPOCH};

    struct TempDirGuard {
        root: PathBuf,
    }

    impl TempDirGuard {
        fn new(prefix: &str) -> Self {
            let root = std::env::temp_dir().join(format!(
                "{prefix}-{}-{}",
                std::process::id(),
                SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .unwrap()
                    .as_nanos()
            ));
            fs::create_dir_all(&root).unwrap();
            Self { root }
        }
    }

    impl Drop for TempDirGuard {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.root);
        }
    }

    fn write_file(path: &Path, content: &[u8]) {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).unwrap();
        }
        fs::write(path, content).unwrap();
    }

    fn register_folders(folders: &LibraryFolderRegistry, roots: &[&Path]) {
        for root in roots {
            folders.add(&root.to_string_lossy()).unwrap();
        }
    }

    #[test]
    fn preserves_in_app_edits_even_when_external_m3u_is_modified_or_deleted() {
        let temp = TempDirGuard::new("spmusic-rescan-preserve");
        let data_dir = temp.root.join("data");
        fs::create_dir_all(&data_dir).unwrap();
        let music_dir = temp.root.join("music");
        let song_a = music_dir.join("Album/track-a.mp3");
        let song_b = music_dir.join("Album/track-b.mp3");
        let song_c = music_dir.join("Album/track-c.mp3");
        write_file(&song_a, b"a");
        write_file(&song_b, b"b");
        write_file(&song_c, b"c");

        let m3u_path = temp.root.join("fav.m3u8");
        write_file(&m3u_path, b"music/Album/track-a.mp3\n");

        let imported = import_m3u8_playlist(&m3u_path).unwrap();
        let registry = LibraryPlaylistRegistry::new(&data_dir);
        registry.upsert(&imported).unwrap();
        registry
            .add_tracks(
                &imported.source_path,
                &[song_b.canonicalize().unwrap().to_string_lossy().into_owned()],
                crate::library_playlists::PlaylistInsertPosition::End,
            )
            .unwrap();

        // Modify and then delete external M3U file; rescan must NOT re-read it.
        write_file(&m3u_path, b"music/Album/track-c.mp3\n");
        fs::remove_file(&m3u_path).unwrap();

        let folders = LibraryFolderRegistry::new(&data_dir);
        register_folders(&folders, &[&music_dir]);

        let result = rescan_playlists_core(
            RescanPlaylistsInput { source_path: None },
            &folders,
            &registry,
        )
        .unwrap();

        assert_eq!(result.scanned_playlists, 1);
        assert_eq!(result.updated_playlists, 0);
        assert_eq!(result.resolved_entries, 0);
        assert_eq!(result.unresolved_entries, 0);
        assert_eq!(result.playlists[0].tracks.len(), 2);
        assert_eq!(
            result.playlists[0].tracks[0].source_path,
            song_a.canonicalize().unwrap().to_string_lossy()
        );
        assert_eq!(
            result.playlists[0].tracks[1].source_path,
            song_b.canonicalize().unwrap().to_string_lossy()
        );
    }

    #[test]
    fn resolves_four_tiers_and_disambiguates_and_preserves_streams_and_unresolved() {
        let temp = TempDirGuard::new("spmusic-rescan-tiers");
        let data_dir = temp.root.join("data");
        fs::create_dir_all(&data_dir).unwrap();

        let old_root = temp.root.join("old_drive");
        let new_root = temp.root.join("new_drive");
        let playlist_dir = temp.root.join("playlists_home");

        // Prepare initial tracks so we can import the M3U8 cleanly.
        let t1_old = old_root.join("ArtistA/Album1/song1.flac");
        let t2_old = old_root.join("OldParent/SubDir/song2.mp3");
        let t3_old = old_root.join("MovedOut/LocalSub/song3.ogg");
        let t4_old = old_root.join("GoneA/GoneB/song4.wav");
        let t5_missing = old_root.join("NeverBack/no_match.mp3");
        let t_existing = new_root.join("ExistingDir/dup.mp3");
        write_file(&t1_old, b"1");
        write_file(&t2_old, b"2");
        write_file(&t3_old, b"3");
        write_file(&t4_old, b"4");
        write_file(&t5_missing, b"5");
        write_file(&t_existing, b"existing");

        let m3u_path = playlist_dir.join("mix.m3u8");
        let m3u_body = format!(
            "{}\n{}\n{}\n{}\n{}\n{}\nhttps://radio.example.com/live.aac\n",
            t1_old.display(),
            t2_old.display(),
            t3_old.display(),
            t4_old.display(),
            t5_missing.display(),
            t_existing.display()
        );
        write_file(&m3u_path, m3u_body.as_bytes());

        let imported = import_m3u8_playlist(&m3u_path).unwrap();
        let registry = LibraryPlaylistRegistry::new(&data_dir);
        registry.upsert(&imported).unwrap();

        // Remove old_drive so entries 1..5 become stale.
        fs::remove_dir_all(&old_root).unwrap();

        // Tier 1 target + distractor with same filename elsewhere
        let t1_new = new_root.join("ArtistA/Album1/song1.flac");
        let t1_distractor = new_root.join("OtherArtist/OtherAlbum/song1.flac");
        write_file(&t1_new, b"1");
        write_file(&t1_distractor, b"1x");

        // Tier 2 target: RenamedParent/SubDir/song2.mp3 (and a plain-name distractor)
        let t2_new = new_root.join("RenamedParent/SubDir/song2.mp3");
        let t2_distractor = new_root.join("Elsewhere/OtherDir/song2.mp3");
        write_file(&t2_new, b"2");
        write_file(&t2_distractor, b"2x");

        // Tier 3 target: inside playlist_dir (NOT registered in LibraryFolderRegistry!)
        let t3_new = playlist_dir.join("LocalSub/song3.ogg");
        write_file(&t3_new, b"3");

        // Tier 4 target: completely reorganized folders, disambiguated by longest common suffix / order
        let t4_new = new_root.join("Reorganized/song4.wav");
        write_file(&t4_new, b"4");

        let folders = LibraryFolderRegistry::new(&data_dir);
        register_folders(&folders, &[&new_root]);

        let result = rescan_playlists_core(
            RescanPlaylistsInput { source_path: None },
            &folders,
            &registry,
        )
        .unwrap();

        assert_eq!(result.scanned_playlists, 1);
        assert_eq!(result.updated_playlists, 1);
        assert_eq!(result.resolved_entries, 4);
        assert_eq!(result.unresolved_entries, 1);

        let tracks = &result.playlists[0].tracks;
        assert_eq!(tracks.len(), 7);
        assert_eq!(
            tracks[0].source_path,
            t1_new.canonicalize().unwrap().to_string_lossy()
        );
        assert!(tracks[0].available);
        assert_eq!(
            tracks[1].source_path,
            t2_new.canonicalize().unwrap().to_string_lossy()
        );
        assert!(tracks[1].available);
        assert_eq!(
            tracks[2].source_path,
            t3_new.canonicalize().unwrap().to_string_lossy()
        );
        assert!(tracks[2].available);
        assert_eq!(
            tracks[3].source_path,
            t4_new.canonicalize().unwrap().to_string_lossy()
        );
        assert!(tracks[3].available);
        assert!(!tracks[4].available); // unresolved entry retained
        assert!(tracks[5].available);
        assert_eq!(tracks[6].source_path, "https://radio.example.com/live.aac");
    }

    #[test]
    fn prevents_duplicate_path_collisions_during_resolution() {
        let temp = TempDirGuard::new("spmusic-rescan-dedup");
        let data_dir = temp.root.join("data");
        fs::create_dir_all(&data_dir).unwrap();
        let old_dir = temp.root.join("old");
        let new_dir = temp.root.join("new");

        let stale_one = old_dir.join("A/dup.mp3");
        let stale_two = old_dir.join("B/dup.mp3");
        let already_in_list = new_dir.join("C/dup.mp3");
        write_file(&stale_one, b"1");
        write_file(&stale_two, b"2");
        write_file(&already_in_list, b"3");

        let m3u_path = temp.root.join("list.m3u8");
        write_file(
            &m3u_path,
            format!(
                "{}\n{}\n{}\n",
                already_in_list.display(),
                stale_one.display(),
                stale_two.display()
            )
            .as_bytes(),
        );
        let imported = import_m3u8_playlist(&m3u_path).unwrap();
        let registry = LibraryPlaylistRegistry::new(&data_dir);
        registry.upsert(&imported).unwrap();
        fs::remove_dir_all(&old_dir).unwrap();

        let spare = new_dir.join("D/dup.mp3");
        write_file(&spare, b"4");

        let folders = LibraryFolderRegistry::new(&data_dir);
        register_folders(&folders, &[&new_dir]);

        let result = rescan_playlists_core(
            RescanPlaylistsInput { source_path: None },
            &folders,
            &registry,
        )
        .unwrap();

        // One stale entry binds to `spare`, the other cannot collide with `already_in_list` or `spare`.
        assert_eq!(result.resolved_entries, 1);
        assert_eq!(result.unresolved_entries, 1);
        assert_eq!(result.playlists[0].tracks.len(), 3);
    }

    #[test]
    fn single_playlist_mode_only_scans_target_and_rejects_unknown_target() {
        let temp = TempDirGuard::new("spmusic-rescan-single");
        let data_dir = temp.root.join("data");
        fs::create_dir_all(&data_dir).unwrap();
        let old_dir = temp.root.join("old");
        let new_dir = temp.root.join("new");

        let old_one = old_dir.join("Album1/a.mp3");
        let old_two = old_dir.join("Album2/b.mp3");
        write_file(&old_one, b"1");
        write_file(&old_two, b"2");

        let list_one = temp.root.join("one.m3u8");
        let list_two = temp.root.join("two.m3u8");
        write_file(&list_one, format!("{}\n", old_one.display()).as_bytes());
        write_file(&list_two, format!("{}\n", old_two.display()).as_bytes());

        let registry = LibraryPlaylistRegistry::new(&data_dir);
        let p1 = import_m3u8_playlist(&list_one).unwrap();
        let p2 = import_m3u8_playlist(&list_two).unwrap();
        registry.upsert(&p1).unwrap();
        registry.upsert(&p2).unwrap();
        fs::remove_dir_all(&old_dir).unwrap();

        let new_one = new_dir.join("Album1/a.mp3");
        let new_two = new_dir.join("Album2/b.mp3");
        write_file(&new_one, b"1");
        write_file(&new_two, b"2");

        let folders = LibraryFolderRegistry::new(&data_dir);
        folders
            .replace(crate::library_folders::ReplaceFoldersInput {
                expected_revision: 0,
                roots: vec![RootSelection {
                    path: new_dir.to_string_lossy().into_owned(),
                    selected: true,
                    directory_rules: Vec::<DirectorySelectionRule>::new(),
                }],
            })
            .unwrap();

        let single = rescan_playlists_core(
            RescanPlaylistsInput {
                source_path: Some(p1.source_path.clone()),
            },
            &folders,
            &registry,
        )
        .unwrap();

        assert_eq!(single.scanned_playlists, 1);
        assert_eq!(single.updated_playlists, 1);
        assert_eq!(single.resolved_entries, 1);
        assert!(single.playlists[0].tracks[0].available);
        assert!(!single.playlists[1].tracks[0].available);

        let err = rescan_playlists_core(
            RescanPlaylistsInput {
                source_path: Some(temp.root.join("missing.m3u8").to_string_lossy().into_owned()),
            },
            &folders,
            &registry,
        )
        .unwrap_err();
        assert_eq!(err.code, "INVALID_PATH");
    }
}
