use super::*;
use percent_encoding::percent_decode_str;
use reqwest::{
    blocking::{Client, RequestBuilder},
    redirect::Policy,
    Url,
};
use std::io::Read;
use std::time::Duration;

#[derive(Deserialize)]
struct Listing {
    #[serde(rename = "response", default)]
    entries: Vec<Response>,
}
#[derive(Deserialize)]
struct Response {
    href: String,
    #[serde(default)]
    propstat: Vec<Stat>,
}
#[derive(Deserialize)]
struct Stat {
    status: String,
    prop: Properties,
}
#[derive(Deserialize)]
struct Properties {
    resourcetype: Option<Resource>,
    getcontentlength: Option<String>,
    getetag: Option<String>,
    getlastmodified: Option<String>,
}
#[derive(Deserialize)]
struct Resource {
    collection: Option<()>,
}

pub(super) fn root(value: &str) -> Result<Url> {
    let mut url = Url::parse(value.trim()).map_err(|_| "请输入完整的 HTTPS 目录地址")?;
    let secure = url.scheme() == "https";
    #[cfg(test)]
    let secure = secure || (url.scheme() == "http" && url.host_str() == Some("127.0.0.1"));
    if !secure || url.host_str().is_none() || !clean(&url) {
        return Err("仅支持 HTTPS 地址，请单独填写账号和密码，不要携带查询参数".into());
    }
    if !url.path().ends_with('/') {
        url.path_segments_mut()
            .map_err(|_| "目录地址无效")?
            .push("");
    }
    Ok(url)
}
fn clean(url: &Url) -> bool {
    url.username().is_empty()
        && url.password().is_none()
        && url.query().is_none()
        && url.fragment().is_none()
}
fn segments(url: &Url) -> Result<Vec<String>> {
    url.path_segments()
        .ok_or("无效的服务器路径")?
        .filter(|s| !s.is_empty())
        .map(|s| {
            let part = percent_decode_str(s)
                .decode_utf8()
                .map_err(|_| "目录名称不是 UTF-8")?
                .into_owned();
            if part.contains(['/', '\\', '\0']) || part == "." || part == ".." {
                return Err("目录响应含无效路径".into());
            }
            Ok(part)
        })
        .collect()
}
fn children(base: &Url, xml: &[u8]) -> Result<Vec<(String, bool, Option<u64>, String)>> {
    let parsed: Listing = quick_xml::de::from_reader(xml).map_err(|_| "WebDAV 目录响应格式错误")?;
    let prefix = segments(base)?;
    let mut out = Vec::new();
    let mut self_seen = false;
    for entry in parsed.entries {
        let child = base.join(&entry.href).map_err(|_| "WebDAV 文件地址无效")?;
        if !clean(&child) || child.origin() != base.origin() {
            return Err("拒绝跨站 WebDAV 文件地址".into());
        }
        let parts = segments(&child)?;
        let props = entry
            .propstat
            .into_iter()
            .filter(|s| s.status.split_whitespace().nth(1) == Some("200"))
            .map(|s| s.prop)
            .find(|p| p.resourcetype.is_some())
            .ok_or("WebDAV 目录部分不可读取，已保留原索引")?;
        let folder = props.resourcetype.is_some_and(|r| r.collection.is_some());
        if parts == prefix {
            if !folder {
                return Err("WebDAV 地址必须指向目录".into());
            }
            self_seen = true;
            continue;
        }
        if !parts.starts_with(&prefix) || parts.len() != prefix.len() + 1 {
            return Err("WebDAV 返回了所选目录之外的条目".into());
        }
        let name = parts.last().unwrap().clone();
        let length = props.getcontentlength.and_then(|s| s.parse().ok());
        let version = props
            .getetag
            .filter(|e| !e.is_empty())
            .or(props.getlastmodified)
            .unwrap_or_default();
        out.push((name, folder, length, version));
    }
    if !self_seen {
        return Err("WebDAV 目录未完整返回".into());
    }
    Ok(out)
}

fn client() -> Result<Client> {
    let builder = Client::builder();
    #[cfg(test)]
    let builder = builder.no_proxy();
    builder
        .redirect(Policy::none())
        .connect_timeout(Duration::from_secs(8))
        .timeout(Duration::from_secs(120))
        .build()
        .map_err(|_| "无法初始化 WebDAV".into())
}
fn request(
    builder: RequestBuilder,
    source: &Source,
    password: &str,
) -> Result<reqwest::blocking::Response> {
    let builder = if source.user.is_empty() {
        builder
    } else {
        builder.basic_auth(&source.user, Some(password))
    };
    let response = builder.send().map_err(|e| {
        if e.is_timeout() {
            "WebDAV 连接超时"
        } else {
            "无法连接 WebDAV，请检查网络和证书"
        }
    })?;
    match response.status().as_u16() {
        401 | 403 => Err("WebDAV 认证失败或目录无权访问，请重新填写凭据".into()),
        404 => Err("WebDAV 位置已失效，请检查目录并重新扫描".into()),
        _ => Ok(response),
    }
}
fn target(source: &Source, parts: &[String], directory: bool) -> Result<Url> {
    let mut url = root(&source.root)?;
    let mut path = url.path_segments_mut().map_err(|_| "无效目录")?;
    path.pop_if_empty();
    for part in parts {
        check_name(part)?;
        path.push(part);
    }
    if directory {
        path.push("");
    }
    drop(path);
    Ok(url)
}
pub(super) fn probe(source: &Source) -> Result<()> {
    let method = reqwest::Method::from_bytes(b"PROPFIND").unwrap();
    let response = request(
        client()?
            .request(method, root(&source.root)?)
            .timeout(Duration::from_secs(12))
            .header("Depth", "0")
            .header("Content-Type", "application/xml; charset=utf-8")
            .body(r#"<D:propfind xmlns:D="DAV:"><D:prop><D:resourcetype/></D:prop></D:propfind>"#),
        source,
        &source.password()?,
    )?;
    if response.status().as_u16() != 207 {
        return Err("WebDAV 目录当前不可用".into());
    }
    Ok(())
}

pub(super) fn scan(source: &Source, password: &str, progress: &Progress) -> Result<Vec<Item>> {
    let client = client()?;
    let mut files = Vec::new();
    let mut queue = vec![Vec::new()];
    let start = std::time::Instant::now();
    let mut visited = 0;
    while let Some(parts) = queue.pop() {
        visited += 1;
        progress.report("directory", visited, files.len())?;
        if start.elapsed().as_secs() > 180 || visited > 4096 || parts.len() > 48 {
            return Err("目录过大或扫描超时，请选择更小的目录".into());
        }
        let url = target(source, &parts, true)?;
        let method = reqwest::Method::from_bytes(b"PROPFIND").unwrap();
        let result=request(client.request(method,url.clone()).timeout(Duration::from_secs(25))
            .header("Depth","1").header("Content-Type","application/xml; charset=utf-8")
            .body(r#"<D:propfind xmlns:D="DAV:"><D:prop><D:resourcetype/><D:getcontentlength/><D:getetag/><D:getlastmodified/></D:prop></D:propfind>"#),source,password)?;
        if result.status().as_u16() != 207 {
            return Err(format!("无法列出 WebDAV 目录（HTTP {}）", result.status()));
        }
        let mut xml = Vec::new();
        result
            .take(16 * 1024 * 1024 + 1)
            .read_to_end(&mut xml)
            .map_err(|_| "WebDAV 目录读取中断")?;
        if xml.len() > 16 * 1024 * 1024 {
            return Err("单个 WebDAV 目录过大".into());
        }
        for (name, folder, length, version) in children(&url, &xml)? {
            if !folder && !audio::has_supported_audio_extension(Path::new(&name)) {
                continue;
            }
            check_name(&name)?;
            let mut next = parts.clone();
            next.push(name);
            if folder {
                queue.push(next)
            } else {
                files.push(Item {
                    parts: next,
                    length,
                    version,
                });
            }
            if files.len() > MAX_FILES || queue.len() > 4096 {
                return Err("来源过大，请选择更小的目录".into());
            }
        }
    }
    Ok(files)
}
pub(super) fn read(
    source: &Source,
    item: &Item,
    password: &str,
    file: &mut fs::File,
) -> Result<()> {
    let mut get = client()?.get(target(source, &item.parts, false)?);
    if item.version.starts_with('"') {
        get = get.header("If-Match", &item.version)
    }
    let response = request(get, source, password)?;
    if response.status().as_u16() != 200 {
        return Err("文件已更改或无法下载，请重新扫描".into());
    }
    if response.content_length().is_some_and(|n| n > MAX_FILE) {
        return Err("文件超过缓存上限".into());
    }
    std::io::copy(&mut response.take(MAX_FILE + 1), file).map_err(|_| "下载中断或缓存空间不足")?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn dav_depth_one_names_and_boundaries() {
        let xml = r#"<d:multistatus xmlns:d="DAV:"><d:response><d:href>/Music/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>
        <d:response><d:href>/Music/a%20b.mp3</d:href><d:propstat><d:prop><d:resourcetype/><d:getcontentlength>128</d:getcontentlength><d:getetag>&quot;v1&quot;</d:getetag></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response></d:multistatus>"#;
        let url = root("https://example.org/Music").unwrap();
        assert_eq!(
            children(&url, xml.as_bytes()).unwrap(),
            vec![("a b.mp3".into(), false, Some(128), "\"v1\"".into())]
        );
        for bad in [
            "https://other.example/Music/z.mp3",
            "/Outside/a.mp3",
            "/Music/x%2fy.mp3",
            "/Music/%2e%2e/a.mp3",
        ] {
            assert!(children(&url, xml.replace("/Music/a%20b.mp3", bad).as_bytes()).is_err());
        }
        assert!(root("http://example.org").is_err());
        assert!(root("https://user:secret@example.org").is_err());
    }
}
