use super::*;
use std::collections::HashMap;
use std::io::{Seek, SeekFrom};

pub(super) type Proof = (String, u64);
pub(super) type Position = (String, String, Option<Proof>);
struct Previous {
    path: String,
    item: Item,
    proof: Option<Proof>,
    active: bool,
}
pub(super) struct Plan {
    pub positions: Vec<Position>,
    pub moved: usize,
}

pub(super) fn digest(file: &mut fs::File) -> Result<Proof> {
    file.seek(SeekFrom::Start(0)).map_err(io)?;
    let mut h = blake3::Hasher::new();
    h.update_reader(file).map_err(io)?;
    Ok((h.finalize().to_hex().to_string(), h.count()))
}
fn reusable(source: &Source, item: &Item) -> bool {
    item.length.is_some()
        && if source.phone {
            item.version.contains(":Some(")
        } else {
            item.version.starts_with('"') && item.version.ends_with('"')
        }
}
impl Store {
    pub(super) fn enabled(&self, id: &str) -> Result<bool> {
        self.db
            .prepare("SELECT 1 FROM recognition WHERE root=?")
            .map_err(sql)?
            .exists([id])
            .map_err(sql)
    }
    pub(super) fn plan(
        &self,
        source: &Source,
        files: &[Item],
        enabled: bool,
        password: Option<&str>,
    ) -> Result<Plan> {
        let folder = source.folder(&self.base);
        let id = source.id();
        let mut old = Vec::new();
        {
            let mut q=self.db.prepare("SELECT t.path,t.item,e.digest,e.bytes,1 FROM tracks t LEFT JOIN evidence e ON t.root=e.root AND t.path=e.path AND t.item=e.item WHERE t.root=?1
            UNION ALL SELECT path,item,digest,bytes,0 FROM evidence e WHERE root=?1 AND NOT EXISTS(SELECT 1 FROM tracks WHERE path=e.path)").map_err(sql)?;
            let mut rows = q.query([&id]).map_err(sql)?;
            while let Some(row) = rows.next().map_err(sql)? {
                let path: String = row.get(0).map_err(sql)?;
                if !Path::new(&path).starts_with(&folder)
                    || !crate::file_deletion::validate_path(Path::new(&path))
                {
                    return Err("来源历史位置不安全".into());
                }
                let json: String = row.get(1).map_err(sql)?;
                let hash: Option<String> = row.get(2).map_err(sql)?;
                let proof = match hash {
                    Some(hash) => Some((hash, row.get(3).map_err(sql)?)),
                    None => None,
                };
                old.push(Previous {
                    path,
                    item: serde_json::from_str(&json).map_err(|_| "来源索引无效")?,
                    proof,
                    active: row.get(4).map_err(sql)?,
                });
            }
        }
        let mut secret = None;
        let mut done = 0;
        let mut last = std::time::Instant::now();
        reconcile(&folder, files, old, enabled, |item, previous| {
            self.progress.check()?;
            if done == 0 || last.elapsed().as_millis() >= 150 {
                self.progress.report("verify", done, files.len())?;
                last = std::time::Instant::now();
            }
            done += 1;
            if reusable(source, item) {
                if let Some(p) = previous.filter(|p| p.active && p.item == *item) {
                    if let Some(proof) = &p.proof {
                        return Ok(proof.clone());
                    }
                }
            }
            if item.length.is_some_and(|n| n == 0 || n > MAX_FILE) {
                return Err("内容识别要求单曲非空且不超过 512 MiB".into());
            }
            let mut file = tempfile::tempfile().map_err(io)?;
            if source.phone {
                #[cfg(windows)]
                phone::read(
                    source.root.clone(),
                    item.clone(),
                    file.try_clone().map_err(io)?,
                )?;
                #[cfg(not(windows))]
                return Err("当前平台不支持 MTP".into());
            } else {
                if secret.is_none() {
                    secret = Some(match password {
                        Some(s) => s.to_owned(),
                        None => source.password()?,
                    });
                }
                webdav::read(source, item, secret.as_deref().unwrap(), &mut file)?;
            }
            let proof = digest(&mut file)?;
            if proof.1 == 0 || proof.1 > MAX_FILE || item.length.is_some_and(|n| n != proof.1) {
                return Err("音频读取不完整，已取消识别".into());
            }
            Ok(proof)
        })
    }
}

fn reconcile(
    folder: &Path,
    files: &[Item],
    old: Vec<Previous>,
    enabled: bool,
    mut read: impl FnMut(&Item, Option<&Previous>) -> Result<Proof>,
) -> Result<Plan> {
    let mut live = HashMap::new();
    let mut reserved = HashSet::new();
    let mut previous = HashMap::<Proof, Vec<usize>>::new();
    for (i, p) in old.iter().enumerate() {
        reserved.insert(p.path.to_lowercase());
        if p.active {
            live.insert(&p.item.parts, i);
        }
        if let Some(proof) = &p.proof {
            previous.entry(proof.clone()).or_default().push(i);
        }
    }
    let mut proofs = Vec::with_capacity(files.len());
    let mut counts = HashMap::new();
    let mut assigned = vec![None; files.len()];
    let mut taken = HashSet::new();
    for (index, f) in files.iter().enumerate() {
        let same = live.get(&f.parts).copied();
        let proof = if enabled {
            Some(read(f, same.map(|i| &old[i]))?)
        } else {
            None
        };
        if let Some(p) = &proof {
            *counts.entry(p.clone()).or_insert(0usize) += 1;
        }
        if let Some(i) = same {
            let p = &old[i];
            if p.proof.is_none() || proof == p.proof || (!enabled && p.item == *f) {
                assigned[index] = Some(i);
                taken.insert(i);
            }
        }
        proofs.push(proof);
    }
    let mut positions = Vec::with_capacity(files.len());
    let mut moved = 0;
    for (index, (item, proof)) in files.iter().zip(proofs).enumerate() {
        let real = folder
            .join(item.parts.iter().collect::<PathBuf>())
            .to_string_lossy()
            .into_owned();
        let matched = assigned[index].or_else(|| {
            let p = proof.as_ref()?;
            let ids = previous.get(p)?;
            (ids.len() == 1 && counts.get(p) == Some(&1) && !taken.contains(&ids[0]))
                .then(|| ids[0])
        });
        let path = if let Some(i) = matched {
            if item.parts != old[i].item.parts {
                moved += 1;
            }
            old[i].path.clone()
        } else if reserved.insert(real.to_lowercase()) {
            real.clone()
        } else {
            let ext = Path::new(&real)
                .extension()
                .and_then(|s| s.to_str())
                .ok_or("歌曲扩展名无效")?;
            let mut n = 0;
            loop {
                n += 1;
                let key = blake3::hash(format!("{real}/{n}").as_bytes());
                let path = folder
                    .join(format!("spm-{key}.{ext}"))
                    .to_string_lossy()
                    .into_owned();
                if reserved.insert(path.to_lowercase()) {
                    break path;
                }
            }
        };
        positions.push((path, real, proof));
    }
    Ok(Plan { positions, moved })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn phone_rename_after_absence_and_ambiguous_copies() {
        let folder = Path::new("phone");
        let item = |name: &str| Item {
            parts: vec![name.into()],
            version: format!("{name}:Some(1)"),
            length: Some(6),
        };
        let old = |name: &str| Previous {
            item: item(name),
            path: folder.join(name).to_string_lossy().into_owned(),
            proof: Some(("digest".into(), 6)),
            active: false,
        };
        let read = |_: &Item, _: Option<&Previous>| Ok(("digest".to_string(), 6));
        let next = [item("new.mp3")];
        let moved = reconcile(folder, &next, vec![old("old.mp3")], true, read).unwrap();
        assert_eq!(moved.moved, 1);
        assert_eq!(moved.positions[0].0, old("old.mp3").path);
        let ambiguous = reconcile(
            folder,
            &next,
            vec![old("old.mp3"), old("other.mp3")],
            true,
            read,
        )
        .unwrap();
        assert_eq!(ambiguous.moved, 0);
        let copies = reconcile(
            folder,
            &[item("a.mp3"), item("b.mp3")],
            vec![old("old.mp3")],
            true,
            read,
        )
        .unwrap();
        assert_eq!(copies.moved, 0);
        let disabled = reconcile(folder, &next, vec![old("old.mp3")], false, |_, _| {
            panic!("no download")
        })
        .unwrap();
        assert_eq!(disabled.moved, 0);
    }
}
