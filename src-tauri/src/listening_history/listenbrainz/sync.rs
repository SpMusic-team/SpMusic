//! One scheduler per desktop process. All network work runs outside the history writer.
use super::*;
use tauri::Manager;
mod api;
#[cfg(test)]
mod tests;

static WAKE: tokio::sync::Notify = tokio::sync::Notify::const_new();
fn now() -> i64 {
    chrono::Utc::now().timestamp()
}

#[derive(Serialize, Clone)]
pub struct Job {
    id: i64,
    revision: i64,
    username: String,
    account: Option<i64>,
    cursor: Option<i64>,
    export_id: Option<i64>,
    paused: bool,
    next_at: i64,
    last_ok: Option<i64>,
    refresh: Option<i64>,
    attempts: u32,
    notice: String,
    epoch: i64,
    available: bool,
}
fn read(db: &Connection) -> Result<Option<Job>> {
    db.query_row(
        "SELECT s.id,s.revision,s.username,s.account,s.cursor,s.job,s.paused,s.next_at,
        s.last_ok,s.refresh,s.attempts,s.notice,m.epoch,m.enabled AND p.enabled
        FROM lb_sync s CROSS JOIN meta m CROSS JOIN lb_settings p",
        [],
        |r| {
            Ok(Job {
                id: r.get(0)?,
                revision: r.get(1)?,
                username: r.get(2)?,
                account: r.get(3)?,
                cursor: r.get(4)?,
                export_id: r.get(5)?,
                paused: r.get(6)?,
                next_at: r.get(7)?,
                last_ok: r.get(8)?,
                refresh: r.get(9)?,
                attempts: r.get(10)?,
                notice: r.get(11)?,
                epoch: r.get(12)?,
                available: r.get(13)?,
            })
        },
    )
    .optional()
    .map_err(failure)
}

enum Step {
    Wait(Option<i64>),
    Download(i64),
    Data(Import, i64),
    Rebuild,
}
#[derive(Debug)]
struct Failure {
    message: String,
    delay: Option<i64>,
}
type Fetch<T> = std::result::Result<T, Failure>;
impl Failure {
    fn stop(message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
            delay: None,
        }
    }
    fn retry(message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
            delay: Some(60),
        }
    }
}
fn current(db: &Connection, job: &Job) -> Result<bool> {
    Ok(read(db)?.is_some_and(|s| {
        s.id == job.id
            && s.revision == job.revision
            && s.epoch == job.epoch
            && s.available
            && !s.paused
    }))
}

fn apply(db: &mut Connection, job: &Job, result: Fetch<Step>, time: i64) -> Result<()> {
    let tx = db.transaction().map_err(failure)?;
    if !current(&tx, job)? {
        return Ok(());
    }
    match result {
        Ok(Step::Wait(id)) => {
            let delay = (30i64 << job.attempts.min(2)) + time.rem_euclid(7);
            let notice = if id.is_some() {
                "正在等待 ListenBrainz 生成全量导出包"
            } else {
                "正在等待其他导出任务完成"
            };
            tx.execute(
                "UPDATE lb_sync SET job=?,notice=?,next_at=?,attempts=attempts+1",
                params![id, notice, time + delay],
            )
            .map_err(failure)?;
        }
        Ok(Step::Download(id)) => {
            tx.execute(
                "UPDATE lb_sync SET job=?,notice='正在下载全量历史',next_at=0,attempts=0",
                [id],
            )
            .map_err(failure)?;
        }
        Ok(Step::Rebuild) => {
            tx.execute(
                "UPDATE lb_sync SET refresh=?,next_at=0,notice='增量较多，改为全量核对'",
                [time],
            )
            .map_err(failure)?;
        }
        Ok(Step::Data(data, cursor)) => {
            let account = data.account;
            let p = &data.preview;
            let skipped = p.existing + p.local;
            let invalid = p.collisions + p.invalid;
            let added = persist(&tx, data, true)?;
            let text = format!("新增 {added} 次，已有 {skipped} 次，冲突或无效 {invalid} 条");
            // Catch up after an older export. Never move the incremental window backwards on clock drift.
            let next = if time - cursor > 3600 {
                time + 30
            } else {
                time + 3600
            };
            tx.execute("UPDATE lb_sync SET account=?,cursor=?,last_ok=?,next_at=?,job=NULL,refresh=NULL,attempts=0,notice=?",
                params![account,cursor,time,next,text]).map_err(failure)?;
        }
        Err(err) => {
            let retry = err
                .delay
                .map(|s| s.max((60i64 << job.attempts.min(6)).min(3600)));
            let next = retry.map_or(0, |delay| time.saturating_add(delay));
            tx.execute(
                "UPDATE lb_sync SET notice=?,next_at=?,paused=?,attempts=attempts+1",
                params![err.message, next, retry.is_none()],
            )
            .map_err(failure)?;
        }
    }
    tx.commit().map_err(failure)
}

fn fetch(job: &Job, path: PathBuf) -> Fetch<Step> {
    let token = crate::scrobble::listenbrainz_token(&job.username).map_err(Failure::stop)?;
    let mut api = api::Api::new(&token).map_err(Failure::stop)?;
    let guard = Connection::open_with_flags(&path, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|_| Failure::retry("无法检查同步状态"))?;
    api.guard = Some((guard, job.clone()));
    let step = api.fetch(job, now())?;
    prepare_step(job, path, step)
}

fn prepare_step(job: &Job, path: PathBuf, step: Step) -> Fetch<Step> {
    let Step::Data(mut data, cursor) = step else {
        return Ok(step);
    };
    if data.events.is_empty() {
        data.epoch = job.epoch;
    } else {
        let mut db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)
            .map_err(|_| Failure::retry("无法读取播放历史"))?;
        let tx = db
            .transaction()
            .map_err(|_| Failure::retry("无法读取历史快照"))?;
        data = prepare(&tx, data, job.epoch, 0).map_err(Failure::retry)?;
    }
    Ok(Step::Data(data, cursor))
}

async fn tick(history: &History) -> Result<u64> {
    let Some(job) = history.write(|db| read(db)).await? else {
        return Ok(60);
    };
    if job.paused || !job.available {
        return Ok(60);
    }
    let wait = job.next_at.saturating_sub(now());
    if wait > 0 {
        return Ok(wait.min(60) as u64);
    }
    let path = history.file.clone();
    let copy = job.clone();
    let result = tauri::async_runtime::spawn_blocking(move || fetch(&copy, path))
        .await
        .unwrap_or_else(|_| Err(Failure::retry("同步任务意外中断")));
    let copy = job.clone();
    if let Err(error) = history
        .write(move |db| apply(db, &copy, result, now()))
        .await
    {
        history
            .write(move |db| apply(db, &job, Err(Failure::retry(error)), now()))
            .await?;
    }
    Ok(1)
}

pub(crate) fn start(app: tauri::AppHandle) {
    tauri::async_runtime::spawn(async move {
        loop {
            let seconds = tick(&app.state::<History>()).await.unwrap_or(60);
            let _ = tokio::time::timeout(Duration::from_secs(seconds), WAKE.notified()).await;
        }
    });
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Action {
    Status,
    Connect,
    Disconnect,
    Pause,
    Resume,
    Now,
    Full,
}

fn control(
    db: &mut Connection,
    action: Action,
    credentials: Option<(String, String, i64)>,
) -> Result<Option<Job>> {
    let tx = db.transaction().map_err(failure)?;
    match action {
        Action::Status => return read(&tx),
        Action::Connect => {
            let (name, token, epoch) = credentials.ok_or("缺少授权信息")?;
            ensure_enabled(&tx, epoch)?;
            if read(&tx)?.is_some() {
                return Err("请先断开现有账户".into());
            }
            tx.execute("INSERT INTO lb_sync(username) VALUES(?)", [&name])
                .map_err(failure)?;
            crate::scrobble::store_listenbrainz(Some((name, token)))?;
        }
        Action::Disconnect => {
            tx.execute("DELETE FROM lb_sync", []).map_err(failure)?;
            crate::scrobble::store_listenbrainz(None)?;
        }
        Action::Pause => {
            tx.execute(
                "UPDATE lb_sync SET revision=revision+1,paused=1,notice='已暂停自动同步'",
                [],
            )
            .map_err(failure)?;
        }
        Action::Now | Action::Resume | Action::Full => {
            let job = read(&tx)?.ok_or("请先连接 ListenBrainz")?;
            ensure_enabled(&tx, job.epoch)?;
            let full = matches!(action, Action::Full);
            if job.attempts > 0 && job.next_at > now() {
                return Err("请等到下次重试时间再操作".into());
            }
            tx.execute("UPDATE lb_sync SET revision=revision+1,paused=0,next_at=0,attempts=0,
                refresh=CASE WHEN ?1 THEN ?2 ELSE refresh END,job=CASE WHEN ?1 THEN NULL ELSE job END,
                notice='等待同步'",params![full,now()]).map_err(failure)?;
        }
    }
    tx.commit().map_err(failure)?;
    WAKE.notify_one();
    read(db)
}

#[tauri::command]
pub async fn listenbrainz_sync(
    window: WebviewWindow,
    history: State<'_, History>,
    action: Action,
    token: Option<String>,
) -> Result<Option<Job>> {
    main_only(&window)?;
    let credentials = if matches!(action, Action::Connect) {
        let epoch = history
            .write(|db| {
                let epoch = status(db)?.epoch;
                ensure_enabled(db, epoch)?;
                if read(db)?.is_some() {
                    return Err("请先断开现有账户".into());
                }
                Ok(epoch)
            })
            .await?;
        let token = token.ok_or("请填写 ListenBrainz Token")?.trim().to_owned();
        Some(
            tauri::async_runtime::spawn_blocking(move || -> Result<_> {
                let name = api::Api::new(&token)?.username().map_err(|e| e.message)?;
                Ok((name, token, epoch))
            })
            .await
            .map_err(|_| "无法校验 ListenBrainz 账户")??,
        )
    } else {
        None
    };
    history
        .write(move |db| control(db, action, credentials))
        .await
}
