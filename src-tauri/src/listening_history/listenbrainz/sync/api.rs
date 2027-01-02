use super::*;
use reqwest::{
    blocking::{Client, Response},
    header::HeaderValue,
    Url,
};
use std::io::{Read, Seek};

const ROOT: &str = "https://api.listenbrainz.org/1/";
const PAGE: usize = 1000;
const OVERLAP: i64 = 48 * 3600;

pub(super) struct Api {
    client: Client,
    root: Url,
    auth: HeaderValue,
    pub(super) guard: Option<(Connection, Job)>,
}

#[derive(Deserialize)]
struct Validation {
    valid: bool,
    user_name: Option<String>,
}
#[derive(Deserialize)]
struct Export {
    export_id: i64,
    status: String,
    created: chrono::DateTime<chrono::FixedOffset>,
    available_until: Option<chrono::DateTime<chrono::FixedOffset>>,
    start_time: Option<i64>,
    end_time: Option<i64>,
}
impl Export {
    fn pending(&self) -> bool {
        matches!(self.status.as_str(), "waiting" | "in_progress")
    }
    fn full(&self) -> bool {
        self.start_time.is_none() && self.end_time.is_none()
    }
}
#[derive(Deserialize)]
struct Page {
    payload: Listens,
}
#[derive(Deserialize)]
struct Listens {
    user_id: String,
    listens: Vec<archive::Record>,
}

impl Api {
    #[cfg(test)]
    pub(super) fn fixture(root: Url) -> Self {
        Self {
            root,
            client: Client::builder().no_proxy().build().unwrap(),
            auth: HeaderValue::from_static("Token fixture"),
            guard: None,
        }
    }
    pub(super) fn new(token: &str) -> Result<Self> {
        if token.is_empty() || token.len() > 256 || !token.bytes().all(|c| c.is_ascii_graphic()) {
            return Err("请输入有效的 ListenBrainz Token".into());
        }
        let mut auth =
            HeaderValue::from_str(&format!("Token {token}")).map_err(|_| "Token 格式无效")?;
        auth.set_sensitive(true);
        Ok(Self {
            client: crate::online::client()?,
            root: Url::parse(ROOT).unwrap(),
            auth,
            guard: None,
        })
    }

    fn send(&self, url: Url, post: bool, download: bool) -> Fetch<Response> {
        // A pause, clear or account switch also stops subsequent pages and export creation.
        if let Some((db, job)) = &self.guard {
            if !current(db, job).map_err(Failure::retry)? {
                return Err(Failure::stop("本轮同步已取消"));
            }
        }
        let request = if post {
            self.client.post(url)
        } else {
            self.client.get(url)
        };
        let response = request
            .header(reqwest::header::AUTHORIZATION, self.auth.clone())
            .timeout(Duration::from_secs(if download { 300 } else { 30 }))
            .send()
            .map_err(|_| Failure::retry("无法连接 ListenBrainz"))?;
        match response.status().as_u16() {
            200..=299 => Ok(response),
            401 | 403 => Err(Failure::stop("令牌无效或授权已失效，请断开后重新连接")),
            429 => {
                let wait = response
                    .headers()
                    .get("X-RateLimit-Reset-In")
                    .and_then(|v| v.to_str().ok())
                    .and_then(|v| v.parse::<i64>().ok())
                    .unwrap_or(120)
                    .max(1);
                Err(Failure {
                    message: "ListenBrainz 请求达到限额".into(),
                    delay: Some(wait),
                })
            }
            404 => Err(Failure::stop("账户或导出包不可用，请检查后重新全量同步")),
            400 if post => Err(Failure::retry("已有导出任务或请求暂不可用")),
            500..=599 | 408 => Err(Failure::retry("ListenBrainz 服务暂不可用")),
            code => Err(Failure::stop(format!(
                "ListenBrainz 请求失败（HTTP {code}）"
            ))),
        }
    }
    fn json<T: serde::de::DeserializeOwned>(&self, path: &str, post: bool) -> Fetch<T> {
        let response = self.send(self.root.join(path).unwrap(), post, false)?;
        decode(response)
    }
    pub(super) fn username(&self) -> Fetch<String> {
        let result: Validation = self.json("validate-token", false)?;
        result
            .user_name
            .filter(|s| result.valid && !s.is_empty() && s.len() <= 256 && s != "." && s != "..")
            .ok_or_else(|| Failure::stop("ListenBrainz Token 无效"))
    }
    pub(super) fn fetch(&self, job: &Job, started: i64) -> Fetch<Step> {
        if let (Some(cursor), Some(id), None) = (job.cursor, job.account, job.refresh) {
            if started < cursor {
                return Err(Failure::retry("系统时间早于同步时间，请检查系统时钟"));
            }
            if started - cursor <= 14 * 86400 {
                if self.username()? != job.username {
                    return Err(Failure::stop("ListenBrainz 账户已变更，请重新连接"));
                }
                return self.incremental(job, id, cursor, started);
            }
        }
        self.full(job, started)
    }

    fn full(&self, job: &Job, started: i64) -> Fetch<Step> {
        let export: Export = if let Some(id) = job.export_id {
            self.json(&format!("export/{id}"), false)?
        } else {
            let list: Vec<Export> = self.json("export/list", false)?;
            let since = job.refresh.unwrap_or(started - 86400);
            if let Some(active) = list.iter().find(|e| e.pending()) {
                if !active.full() || active.created.timestamp() < since {
                    return Ok(Step::Wait(None));
                }
                return Ok(Step::Wait(Some(active.export_id)));
            }
            match list.into_iter().find(|e| {
                e.full()
                    && e.status == "completed"
                    && e.created.timestamp() >= since
                    && e.available_until
                        .is_some_and(|until| until.timestamp() > started)
            }) {
                Some(done) => done,
                None => self.json("export/", true)?,
            }
        };
        if !export.full() || job.export_id.is_some_and(|id| id != export.export_id) {
            return Err(Failure::stop("导出范围不匹配，请重新全量同步"));
        }
        if export.pending() {
            return Ok(Step::Wait(Some(export.export_id)));
        }
        if export.status != "completed" {
            return Err(Failure::stop("远端导出失败，请检查后重新全量同步"));
        }
        if export
            .available_until
            .is_some_and(|until| until.timestamp() <= started)
        {
            return Err(Failure::stop("导出包已过期，请重新全量同步"));
        }
        // Checkpoint the ID first so an interrupted download can reuse the archive.
        if job.export_id.is_none() {
            return Ok(Step::Download(export.export_id));
        }
        let url = self
            .root
            .join(&format!("export/{}/download", export.export_id))
            .unwrap();
        let response = self.send(url, false, true)?;
        const MAX: u64 = 256 * 1024 * 1024;
        let mut file = tempfile::tempfile().map_err(|_| Failure::stop("无法创建同步临时文件"))?;
        let size = std::io::copy(&mut response.take(MAX + 1), &mut file)
            .map_err(|_| Failure::retry("下载中断或临时目录空间不足"))?;
        if size > MAX {
            return Err(Failure::stop("导出包超过 256 MiB，请改用分年离线导入"));
        }
        file.rewind()
            .map_err(|_| Failure::stop("无法读取同步临时文件"))?;
        let import =
            archive::parse_export(std::io::BufReader::new(file), true).map_err(Failure::stop)?;
        if import.preview.username != job.username
            || job.account.is_some_and(|id| id != import.account)
        {
            return Err(Failure::stop("导出包与连接账户不匹配，请重新连接"));
        }
        // The worker may have taken the snapshot well before the download finished.
        Ok(Step::Data(import, export.created.timestamp().min(started)))
    }

    fn incremental(&self, job: &Job, account: i64, cursor: i64, started: i64) -> Fetch<Step> {
        let mut data = Import {
            account,
            preview: Preview {
                username: job.username.clone(),
                ..Default::default()
            },
            ..Default::default()
        };
        let lower = cursor - OVERLAP;
        let mut upper = started + 1;
        for _ in 0..10 {
            let mut url = self.root.clone();
            url.path_segments_mut().unwrap().pop_if_empty().extend([
                "user",
                &job.username,
                "listens",
            ]);
            url.query_pairs_mut()
                .append_pair("count", &PAGE.to_string())
                .append_pair("max_ts", &upper.to_string());
            let page: Page = decode(self.send(url, false, false)?)?;
            if page.payload.user_id != job.username {
                return Err(Failure::stop("增量记录账户不匹配"));
            }
            let count = page.payload.listens.len();
            let mut oldest = upper;
            for row in page.payload.listens {
                let stamp = row.listened_at.floor() as i64;
                if stamp >= upper || stamp < 1_033_430_400 {
                    return Err(Failure::stop("增量记录时间无效"));
                }
                oldest = oldest.min(stamp);
                if stamp < lower {
                    continue;
                }
                let (key, song) = archive::event(row)
                    .ok_or_else(|| Failure::stop("增量记录格式无效，请重新全量核对"))?;
                data.events.insert(key, song);
            }
            if count < PAGE || oldest < lower {
                return Ok(Step::Data(data, started));
            }
            // max_ts is exclusive. Re-read the boundary second for ties.
            if oldest + 1 >= upper {
                break;
            }
            upper = oldest + 1;
        }
        Ok(Step::Rebuild)
    }
}

fn decode<T: serde::de::DeserializeOwned>(response: Response) -> Fetch<T> {
    serde_json::from_reader(response.take(16 * 1024 * 1024))
        .map_err(|_| Failure::retry("ListenBrainz 返回数据不完整或格式不支持"))
}
