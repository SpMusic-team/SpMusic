//! Local calendar dates come from the recorder, never the query machine's timezone.
use super::*;
use chrono::{Datelike, NaiveDate};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
};

#[derive(Default, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Bucket {
    ms: i64,
    qualified: u64,
}

#[derive(Default, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Rank {
    name: String,
    key: String,
    count: u64,
    days: u32,
    first_day: String,
    #[serde(skip)]
    last_day: u32,
}
type Scores<K> = HashMap<K, Rank>;

fn score<K: Eq + std::hash::Hash + ToOwned + ?Sized>(
    scores: &mut Scores<K::Owned>,
    key: &K,
    name: &str,
    stable: &str,
    date: &str,
    ordinal: u32,
) where
    K::Owned: Eq + std::hash::Hash,
{
    let item = if let Some(item) = scores.get_mut(key) {
        item
    } else {
        scores.entry(key.to_owned()).or_insert_with(|| Rank {
            name: name.into(),
            key: stable.into(),
            first_day: date.into(),
            ..Default::default()
        })
    };
    if item.last_day != ordinal {
        item.days += 1;
        item.last_day = ordinal;
    }
    item.count += 1;
}

#[derive(Default, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Board {
    entries: Vec<Rank>,
    total: usize,
    tied_at_cutoff: usize,
}
fn top<K>(scores: Scores<K>, limit: usize) -> Board {
    let mut entries: Vec<_> = scores.into_values().collect();
    let compare = |a: &Rank, b: &Rank| {
        b.count
            .cmp(&a.count)
            .then(b.days.cmp(&a.days))
            .then_with(|| a.name.cmp(&b.name))
            .then_with(|| a.key.cmp(&b.key))
    };
    let total = entries.len();
    if total > limit {
        entries.select_nth_unstable_by(limit, compare);
    }
    entries[..limit.min(total)].sort_unstable_by(compare);
    let tied_at_cutoff = entries.get(limit - 1).map_or(0, |r| {
        entries[limit..]
            .iter()
            .filter(|x| x.count == r.count)
            .count()
    });
    entries.truncate(limit);
    Board {
        entries,
        total,
        tied_at_cutoff,
    }
}

#[derive(Default, Clone, Serialize)]
struct Season {
    totals: Bucket,
    songs: Board,
    artists: Board,
}
#[derive(Default, Clone, Serialize)]
struct Repeat {
    date: String,
    path: String,
    title: String,
    count: u64,
}
#[derive(Default, Clone, Serialize)]
struct Streak {
    from: String,
    to: String,
    days: u32,
}
#[derive(Clone, Serialize)]
struct Share {
    kind: &'static str,
    name: String,
    weight: f64,
    percent: u32,
}

#[derive(Default, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Year {
    imported: u64,
    year: i32,
    revision: i64,
    coverage_complete: Option<bool>,
    totals: Bucket,
    calendar: BTreeMap<String, Bucket>,
    months: [Bucket; 12],
    active_days: u32,
    longest_recorded_streak: Option<Streak>,
    hours: [i64; 24],
    windows: [i64; 12],
    peak_starts: Vec<usize>,
    seasons: [Season; 4],
    repeat: Option<Repeat>,
    songs: Board,
    artists: Board,
    albums: Board,
    genres: Vec<Share>,
    unknown_artist: u64,
    unknown_album: u64,
}

fn season(m: usize) -> usize {
    ((m + 9) % 12) / 3
} // 1-based month, spring first

fn shares(weights: HashMap<String, f64>, total: u64) -> Vec<Share> {
    if total == 0 {
        return vec![];
    }
    let mut values: Vec<_> = weights.into_iter().collect();
    values.sort_by(|a, b| b.1.total_cmp(&a.1).then(a.0.cmp(&b.0)));
    let mut result = vec![];
    let mut other = 0.;
    let mut known = 0;
    for (name, weight) in values {
        let kind = if name.is_empty() {
            "unknown"
        } else {
            known += 1;
            if known > 5 {
                other += weight;
                continue;
            }
            "genre"
        };
        result.push(Share {
            kind,
            name,
            weight,
            percent: (weight * 100. / total as f64).floor() as u32,
        });
    }
    if other > 0. {
        result.push(Share {
            kind: "other",
            name: String::new(),
            weight: other,
            percent: (other * 100. / total as f64).floor() as u32,
        });
    }
    let remainder = 100 - result.iter().map(|s| s.percent).sum::<u32>();
    let mut order: Vec<_> = (0..result.len()).collect();
    let fraction = |i: usize| (result[i].weight * 100. / total as f64).fract();
    order.sort_by(|&a, &b| fraction(b).total_cmp(&fraction(a)));
    for i in order.into_iter().take(remainder as usize) {
        result[i].percent += 1;
    }
    result
}

struct Tag {
    path: String,
    title: String,
    artists: Vec<String>,
    album: String,
    album_key: String,
    genres: Vec<String>,
}
fn split(value: &str, artist: bool) -> Vec<String> {
    let mut names = Vec::new();
    let mut seen = HashSet::new();
    let mut start = 0;
    let mut i = 0;
    while i < value.len() {
        let rest = &value[i..];
        if artist {
            if let Some(name) = ["AC/DC", "+/-"].iter().find(|s| rest.starts_with(**s)) {
                i += name.len();
                continue;
            }
        }
        let separators: &[&str] = if artist {
            &["/"]
        } else {
            &[";", "；", "//", "$"]
        };
        if let Some(s) = separators.iter().find(|s| rest.starts_with(**s)) {
            let name = value[start..i].trim();
            if !name.is_empty() && seen.insert(name) {
                names.push(name.to_owned());
            }
            i += s.len();
            start = i;
        } else {
            i += rest.chars().next().unwrap().len_utf8();
        }
    }
    let name = value[start..].trim();
    if !name.is_empty() && seen.insert(name) {
        names.push(name.to_owned());
    }
    names
}

fn read_tag(r: &rusqlite::Row) -> rusqlite::Result<Tag> {
    let path: String = r.get(0)?;
    let album = r.get::<_, String>(3)?.trim().to_owned();
    let directory = path.rsplit_once(['/', '\\']).map_or("", |x| x.0);
    let album_key = if path.starts_with("listenbrainz:") {
        format!("listenbrainz:{}\0{album}", r.get::<_, String>(2)?)
    } else {
        format!("{directory}\0{album}")
    };
    Ok(Tag {
        path,
        title: r.get(1)?,
        artists: split(&r.get::<_, String>(2)?, true),
        album,
        album_key,
        genres: split(&r.get::<_, String>(4)?, false),
    })
}

impl Year {
    fn finish_calendar(&mut self) -> Result<()> {
        let mut current = Streak::default();
        let mut next = None;
        for (date, b) in &self.calendar {
            let d = NaiveDate::parse_from_str(date, "%Y-%m-%d").map_err(|_| "无效历史日期")?;
            let m = d.month() as usize;
            for sum in [
                &mut self.totals,
                &mut self.months[m - 1],
                &mut self.seasons[season(m)].totals,
            ] {
                sum.ms += b.ms;
                sum.qualified += b.qualified;
            }
            if b.ms < 60000 {
                continue;
            }
            self.active_days += 1;
            if next != Some(d) {
                current = Streak {
                    from: date.clone(),
                    ..Default::default()
                };
            }
            current.to = date.clone();
            current.days += 1;
            if self
                .longest_recorded_streak
                .as_ref()
                .is_none_or(|s| current.days > s.days)
            {
                self.longest_recorded_streak = Some(current.clone());
            }
            next = d.succ_opt();
        }
        for (i, pair) in self.hours.chunks_exact(2).enumerate() {
            self.windows[i] = pair.iter().sum();
        }
        let max = *self.windows.iter().max().unwrap();
        self.peak_starts = (0..12)
            .filter(|&i| max > 0 && self.windows[i] == max)
            .map(|i| i * 2)
            .collect();
        Ok(())
    }
}

fn aggregate(
    db: &Connection,
    year: i32,
    revision: i64,
    cancel: &AtomicBool,
    tags: &mut HashMap<i64, Tag>,
) -> Result<Year> {
    let mut out = Year {
        year,
        revision,
        ..Default::default()
    };
    let from = format!("{year:04}-01-01");
    let to = format!("{year:04}-12-31");
    let mut parts = db
        .prepare("SELECT day,hour,sum(ms) FROM parts WHERE day BETWEEN ? AND ? GROUP BY day,hour")
        .map_err(failure)?;
    let mut rows = parts.query([&from, &to]).map_err(failure)?;
    while let Some(r) = rows.next().map_err(failure)? {
        let hour: usize = r.get(1).map_err(failure)?;
        let ms: i64 = r.get(2).map_err(failure)?;
        out.calendar
            .entry(r.get(0).map_err(failure)?)
            .or_default()
            .ms += ms;
        *out.hours.get_mut(hour).ok_or("无效小时")? += ms;
    }
    let mut lookup=db.prepare("SELECT path,title,artist,album,genre FROM recap_tags WHERE id=abs(?1) AND external=(?1<0)").map_err(failure)?;
    let mut songs = Scores::new();
    let mut artists = Scores::new();
    let mut albums = Scores::new();
    let mut genres = HashMap::new();
    let mut seasonal_songs: [Scores<i64>; 4] = Default::default();
    let mut seasonal_artists: [Scores<String>; 4] = Default::default();
    // rounds_day supplies this order. Adjacent equal keys represent repeats, even across tag revisions.
    let mut stmt=db.prepare("SELECT qualified_day,track,tag FROM recap_rounds WHERE qualified_day BETWEEN ? AND ? ORDER BY qualified_day,track").map_err(failure)?;
    let mut rows = stmt.query([&from, &to]).map_err(failure)?;
    let mut date = String::new();
    let (mut ordinal, mut index, mut last, mut count) = (0, 0, None, 0);
    let mut qualified = 0;
    while let Some(r) = rows.next().map_err(failure)? {
        if cancel.load(Ordering::Relaxed) {
            return Err("回顾查询已取消".into());
        }
        let d = r
            .get_ref(0)
            .map_err(failure)?
            .as_str()
            .map_err(|_| "日期格式错误")?;
        if date != d {
            if !date.is_empty() {
                out.calendar.entry(date).or_default().qualified = qualified;
            }
            date = d.to_owned();
            qualified = 0;
            let parsed = NaiveDate::parse_from_str(d, "%Y-%m-%d").map_err(|_| "无效达标日期")?;
            ordinal = parsed.ordinal();
            index = season(parsed.month() as usize);
            last = None;
        }
        qualified += 1;
        let track: i64 = r.get(1).map_err(failure)?;
        let tag: i64 = r.get(2).map_err(failure)?;
        if tag < 0 {
            out.imported += 1;
        }
        let t = match tags.entry(tag) {
            std::collections::hash_map::Entry::Occupied(e) => e.into_mut(),
            std::collections::hash_map::Entry::Vacant(e) => {
                e.insert(lookup.query_row([tag], read_tag).map_err(failure)?)
            }
        };
        count = if last == Some(track) { count + 1 } else { 1 };
        last = Some(track);
        if count >= 3
            && out.repeat.as_ref().is_none_or(|p| {
                count > p.count || (count == p.count && d == p.date && t.path < p.path)
            })
        {
            out.repeat = Some(Repeat {
                date: date.clone(),
                path: t.path.clone(),
                title: t.title.clone(),
                count,
            });
        }
        for board in [&mut songs, &mut seasonal_songs[index]] {
            score(board, &track, &t.title, &t.path, d, ordinal);
        }
        if t.artists.is_empty() {
            out.unknown_artist += 1;
        }
        for artist in &t.artists {
            for board in [&mut artists, &mut seasonal_artists[index]] {
                score(board, artist.as_str(), artist, artist, d, ordinal);
            }
        }
        if t.album.is_empty() {
            out.unknown_album += 1;
        } else {
            score(
                &mut albums,
                t.album_key.as_str(),
                &t.album,
                &t.album_key,
                d,
                ordinal,
            );
        }
        if t.genres.is_empty() {
            *genres.entry(String::new()).or_default() += 1.;
        }
        for name in &t.genres {
            let weight = 1. / t.genres.len() as f64;
            if let Some(sum) = genres.get_mut(name) {
                *sum += weight;
            } else {
                genres.insert(name.clone(), weight);
            }
        }
    }
    if !date.is_empty() {
        out.calendar.entry(date).or_default().qualified = qualified;
    }
    out.finish_calendar()?;
    out.songs = top(songs, 10);
    out.artists = top(artists, 10);
    out.albums = top(albums, 10);
    out.genres = shares(genres, out.totals.qualified);
    for ((season, songs), artists) in out
        .seasons
        .iter_mut()
        .zip(seasonal_songs)
        .zip(seasonal_artists)
    {
        season.songs = top(songs, 3);
        season.artists = top(artists, 3);
    }
    Ok(out)
}

#[derive(Serialize)]
pub struct Summary {
    epoch: i64,
    years: Vec<Year>,
}

#[derive(Default)]
pub(super) struct Reports {
    active: Mutex<Option<(String, Arc<AtomicBool>, rusqlite::InterruptHandle)>>,
    cache: Mutex<BTreeMap<i32, (i64, Year)>>,
}
impl Reports {
    fn cancel(&self, id: Option<&str>) {
        let mut active = self.active.lock().unwrap();
        if active
            .as_ref()
            .is_some_and(|a| id.is_none_or(|id| id == a.0))
        {
            let (_, flag, handle) = active.take().unwrap();
            flag.store(true, Ordering::Relaxed);
            handle.interrupt();
        }
    }
    pub(super) fn invalidate(&self) {
        self.cancel(None);
        self.cache.lock().unwrap().clear();
    }

    fn summary(&self, db: &mut Connection, id: String, from: i32, to: i32) -> Result<Summary> {
        if id.is_empty()
            || id.len() > 128
            || !(1..=9999).contains(&from)
            || !(from..=(from + 9).min(9999)).contains(&to)
        {
            return Err("回顾年份或请求标识无效".into());
        }
        let flag = Arc::new(AtomicBool::new(false));
        {
            let mut active = self.active.lock().unwrap();
            if let Some((_, previous, handle)) =
                active.replace((id, flag.clone(), db.get_interrupt_handle()))
            {
                previous.store(true, Ordering::Relaxed);
                handle.interrupt();
            }
        }
        let result = self.read(db, &flag, from, to);
        let mut active = self.active.lock().unwrap();
        if flag.load(Ordering::Relaxed) {
            return Err("回顾查询已取消".into());
        }
        *active = None;
        result
    }

    fn read(&self, db: &mut Connection, flag: &AtomicBool, from: i32, to: i32) -> Result<Summary> {
        let tx = db.transaction().map_err(failure)?;
        let epoch = status(&tx)?.epoch;
        let mut years = Vec::new();
        // Tag IDs are immutable inside this transaction, including across years.
        let mut tags = HashMap::new();
        for year in from..=to {
            if flag.load(Ordering::Relaxed) {
                return Err("回顾查询已取消".into());
            }
            let revision = revision(&tx, year)?;
            let hit = self
                .cache
                .lock()
                .unwrap()
                .get(&year)
                .filter(|(e, y)| *e == epoch && y.revision == revision)
                .map(|(_, y)| y.clone());
            if let Some(y) = hit {
                years.push(y);
                continue;
            }
            if tags.len() > 20000 {
                tags.clear();
            }
            let y = aggregate(&tx, year, revision, flag, &mut tags)?;
            let mut cache = self.cache.lock().unwrap();
            if flag.load(Ordering::Relaxed) {
                return Err("回顾查询已取消".into());
            }
            cache.insert(year, (epoch, y.clone()));
            while cache.len() > 10 {
                let old = *cache.keys().find(|&&k| k < from || k > to).unwrap();
                cache.remove(&old);
            }
            years.push(y);
        }
        Ok(Summary { epoch, years })
    }
}

fn revision(db: &Connection, year: i32) -> Result<i64> {
    Ok(db
        .query_row(
            "SELECT revision FROM recap_versions WHERE year=?",
            [year],
            |r| r.get(0),
        )
        .optional()
        .map_err(failure)?
        .unwrap_or(0))
}
fn reader(file: PathBuf) -> Result<Connection> {
    let db =
        Connection::open_with_flags(file, OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(failure)?;
    db.busy_timeout(Duration::from_millis(750))
        .map_err(failure)?;
    Ok(db)
}

#[tauri::command]
pub async fn listening_recap_summary(
    window: WebviewWindow,
    history: State<'_, History>,
    request_id: String,
    from_year: i32,
    to_year: i32,
) -> Result<Summary> {
    main_only(&window)?;
    let file = history.file.clone();
    let reports = history.reports.lock().unwrap().clone();
    tauri::async_runtime::spawn_blocking(move || {
        reports.summary(&mut reader(file)?, request_id, from_year, to_year)
    })
    .await
    .map_err(|_| "回顾任务失败".to_string())?
}

#[tauri::command]
pub fn listening_recap_cancel(
    window: WebviewWindow,
    history: State<'_, History>,
    request_id: String,
) -> Result<()> {
    main_only(&window)?;
    history.reports.lock().unwrap().cancel(Some(&request_id));
    Ok(())
}

impl History {
    // A queued reader may still own its Arc. It must never populate the next session.
    pub(super) fn release_reports(&self) {
        let old = std::mem::take(&mut *self.reports.lock().unwrap());
        old.invalidate();
    }
}

#[tauri::command]
pub async fn listening_recap_release(
    window: WebviewWindow,
    history: State<'_, History>,
) -> Result<()> {
    main_only(&window)?;
    history.release_reports();
    Ok(())
}

#[derive(Deserialize, Serialize)]
pub struct Cursor {
    count: i64,
    track: i64,
}
#[derive(Deserialize)]
pub struct DayFilter {
    date: String,
    path: Option<String>,
    epoch: i64,
    revision: Option<i64>,
    after: Option<Cursor>,
}
#[derive(Serialize)]
pub struct DayPage {
    revision: i64,
    entries: Vec<Repeat>,
    next: Option<Cursor>,
}
fn daily(db: &mut Connection, filter: DayFilter) -> Result<DayPage> {
    day(&filter.date)?;
    let year = filter.date[..4].parse().map_err(|_| "无效年份")?;
    let tx = db.transaction().map_err(failure)?;
    check(&tx, filter.epoch)?;
    let current = revision(&tx, year)?;
    if filter
        .revision
        .map_or(filter.after.is_some(), |v| v != current)
    {
        return Err("年度记录已更新，请重新查询".into());
    }
    let cursor = filter.after.unwrap_or(Cursor {
        count: i64::MAX,
        track: 0,
    });
    let mut stmt = tx
        .prepare(
            "WITH counts AS (
        SELECT track,count(*) n,tag,min(id) first_id FROM recap_rounds WHERE qualified_day=?1
        AND (?2 IS NULL OR track=(SELECT id FROM tracks WHERE path=?2)
            OR (track<0 AND 'listenbrainz:'||(-track)=?2))
        GROUP BY track HAVING n<?3 OR (n=?3 AND track>?4) ORDER BY n DESC,track LIMIT 51)
        SELECT c.track,c.n,(SELECT path FROM recap_tags WHERE id=abs(c.tag) AND external=(c.tag<0)),
            (SELECT title FROM recap_tags WHERE id=abs(c.tag) AND external=(c.tag<0)) FROM counts c ORDER BY c.n DESC,c.track",
        )
        .map_err(failure)?;
    let mut rows = stmt
        .query(params![
            filter.date,
            filter.path,
            cursor.count,
            cursor.track
        ])
        .map_err(failure)?;
    let mut entries = vec![];
    let mut last = None;
    while let Some(r) = rows.next().map_err(failure)? {
        if entries.len() == 50 {
            return Ok(DayPage {
                revision: current,
                entries,
                next: last,
            });
        }
        last = Some(Cursor {
            track: r.get(0).map_err(failure)?,
            count: r.get(1).map_err(failure)?,
        });
        entries.push(Repeat {
            date: filter.date.clone(),
            path: r.get(2).map_err(failure)?,
            title: r.get(3).map_err(failure)?,
            count: r.get(1).map_err(failure)?,
        });
    }
    Ok(DayPage {
        revision: current,
        entries,
        next: None,
    })
}
#[tauri::command]
pub async fn listening_recap_day(
    window: WebviewWindow,
    history: State<'_, History>,
    filter: DayFilter,
) -> Result<DayPage> {
    main_only(&window)?;
    let file = history.file.clone();
    tauri::async_runtime::spawn_blocking(move || daily(&mut reader(file)?, filter))
        .await
        .map_err(|_| "单日回顾任务失败".to_string())?
}

#[cfg(test)]
mod tests;
