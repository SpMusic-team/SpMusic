use super::*;

fn safe_parent(base: &Path, path: &Path) -> Result<()> {
    let parent = path.parent().ok_or("无效缓存位置")?;
    if !path.starts_with(base) || !crate::file_deletion::validate_path(path) {
        return Err("拒绝来源目录之外的位置".into());
    }
    for dir in parent
        .ancestors()
        .take_while(|d| d.starts_with(base))
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
    {
        if !dir.try_exists().map_err(io)? {
            fs::create_dir(dir).map_err(io)?;
        }
        let meta = fs::symlink_metadata(dir).map_err(io)?;
        if !meta.is_dir() || meta.is_symlink() || dir.canonicalize().map_err(io)? != dir {
            return Err("缓存目录不允许链接或重定向".into());
        }
    }
    Ok(())
}
impl Store {
    fn reserve(&self, keep: &Path, bytes: u64) -> Result<()> {
        let mut q = self
            .db
            .prepare("SELECT path FROM cached ORDER BY used")
            .map_err(sql)?;
        let rows = q.query_map([], |r| r.get::<_, String>(0)).map_err(sql)?;
        let mut used = bytes;
        let mut candidates = Vec::new();
        for row in rows {
            let path = PathBuf::from(row.map_err(sql)?);
            if path == keep || !path.starts_with(&self.base) {
                continue;
            }
            if let Ok(meta) = fs::symlink_metadata(&path) {
                used = used.saturating_add(meta.len());
                candidates.push((path, meta.len()));
            }
        }
        for (p, size) in candidates {
            if used <= QUOTA {
                break;
            }
            if p.canonicalize().as_deref().ok() != Some(&p)
                || !crate::file_deletion::validate_path(&p)
            {
                continue;
            }
            if fs::remove_file(&p).is_ok() {
                self.db
                    .execute("DELETE FROM cached WHERE path=?", [p.to_string_lossy()])
                    .map_err(sql)?;
                used = used.saturating_sub(size);
            }
        }
        if used > QUOTA {
            return Err("来源缓存已满，请稍后重试".into());
        }
        Ok(())
    }
    #[cfg(test)]
    pub(super) fn prepare(&mut self, path: &Path) -> Result<()> {
        self.download(path, None)
    }
    fn download(
        &mut self,
        path: &Path,
        transfer: Option<&std::sync::Arc<progressive::Transfer>>,
    ) -> Result<()> {
        let native = path.to_str().ok_or("无效的来源路径")?;
        let (id,revision,json):(String,i64,String)=self.db.query_row(
            "SELECT t.root,r.revision,t.item FROM tracks t JOIN roots r ON t.root=r.id WHERE t.path=? AND r.active=1",
            [native],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).optional().map_err(sql)?.ok_or("来源未添加或歌曲已失效")?;
        let source = self.load(&id, revision)?;
        let item: Item = serde_json::from_str(&json).map_err(|_| "歌曲索引损坏")?;
        verify(std::slice::from_ref(&item))?;
        if !path.starts_with(source.folder(&self.base))
            || !audio::has_supported_audio_extension(path)
        {
            return Err("来源位置校验失败".into());
        }
        if item.length.is_some_and(|n| n == 0 || n > MAX_FILE) {
            return Err("歌曲为空或超过单曲缓存上限 512 MiB".into());
        }
        safe_parent(&self.base, path)?;
        let proof: Option<identity::Proof> = self
            .db
            .query_row(
                "SELECT digest,bytes FROM evidence WHERE path=? AND root=? AND item=?",
                params![native, id, json],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()
            .map_err(sql)?;
        let version = proof
            .as_ref()
            .map(|(hash, _)| format!("content:{hash}"))
            .unwrap_or_else(|| blake3::hash(json.as_bytes()).to_hex().to_string());
        if let Ok(meta) = fs::symlink_metadata(path) {
            if !meta.is_file() || meta.is_symlink() || path.canonicalize().map_err(io)? != path {
                return Err("缓存文件类型不受支持".into());
            }
            if !item.version.is_empty()
                && !item.version.ends_with(":None")
                && self
                    .db
                    .execute(
                        "UPDATE cached SET used=unixepoch() WHERE path=? AND version=? AND bytes=?",
                        params![native, version, meta.len()],
                    )
                    .map_err(sql)?
                    == 1
            {
                return Ok(());
            }
        }
        let mut temp = tempfile::NamedTempFile::new_in(path.parent().unwrap()).map_err(io)?;
        if let Some(t) = transfer.filter(|_| proof.is_none() && !path.exists()) {
            if let Ok(file) = temp.reopen() {
                t.attach(file)
            }
        }
        if source.phone {
            #[cfg(windows)]
            phone::read(
                source.root,
                item.clone(),
                temp.as_file().try_clone().map_err(io)?,
            )?;
            #[cfg(not(windows))]
            return Err("当前平台不支持 MTP".into());
        } else {
            webdav::read(&source, &item, &source.password()?, temp.as_file_mut())?;
        }
        let bytes = temp.as_file().metadata().map_err(io)?.len();
        if bytes == 0 || bytes > MAX_FILE || item.length.is_some_and(|n| n != bytes) {
            return Err("来源文件不完整或超出上限，未替换已有缓存".into());
        }
        if let Some(expected) = proof {
            if identity::digest(temp.as_file_mut())? != expected {
                return Err("来源内容已变化，请重新扫描后播放".into());
            }
        }
        temp.as_file().sync_all().map_err(io)?;
        self.reserve(path, bytes)?;
        let tx = self
            .db
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(sql)?;
        if !tx
            .prepare("SELECT 1 FROM roots WHERE id=? AND active=1 AND revision=?")
            .map_err(sql)?
            .exists(params![id, revision])
            .map_err(sql)?
        {
            return Err("下载期间来源已变更，请重新播放".into());
        }
        temp.persist(path).map_err(|e| io(e.error))?;
        tx.execute(
            "INSERT OR REPLACE INTO cached VALUES(?,?,?,unixepoch())",
            params![native, version, bytes],
        )
        .map_err(sql)?;
        tx.commit().map_err(sql)
    }
}

#[tauri::command]
pub(crate) async fn library_prepare_source(
    window: tauri::WebviewWindow,
    paths: tauri::State<'_, AppPaths>,
    path: String,
    progressive: Option<bool>,
) -> Result<()> {
    if window.label() != "main" {
        return Err("仅主窗口可请求来源文件".into());
    }
    let paths = paths.inner().clone();
    #[cfg(windows)]
    let path = path.replace('/', "\\");
    let path = audio::virtual_track::physical(Path::new(&path)).to_owned();
    let ext = path
        .extension()
        .and_then(|v| v.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    let stream = progressive.unwrap_or(false)
        && !audio::preferences::direct_enabled()
        && matches!(ext.as_str(), "mp3" | "flac" | "wav" | "ogg");
    let transfer = progressive::Transfer::new(&path);
    let writer = transfer.clone();
    let task = tauri::async_runtime::spawn_blocking(move || {
        let _guard = PREPARE.lock().map_err(|_| "无法准备来源文件")?;
        let result = Store::open(&paths)?.download(&path, stream.then_some(&writer));
        writer.finish(result.is_ok());
        result
    });
    let mut task = Box::pin(task);
    if stream {
        loop {
            match tokio::time::timeout(std::time::Duration::from_millis(40), &mut task).await {
                Ok(result) => return result.map_err(|_| "缓存任务中断")?,
                Err(_) if transfer.buffered() => return Ok(()),
                Err(_) => {}
            }
        }
    }
    task.await.map_err(|_| "缓存任务中断")?
}
