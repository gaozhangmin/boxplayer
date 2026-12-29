use crate::{storage, AppError};
use std::collections::HashSet;
use std::fs::File;
use std::io::Read;
use std::path::{Component, Path, PathBuf};
use std::time::Duration;
use url::Url;

const MAX_BYTES: u64 = 1024 * 1024;
const MAX_ENTRIES: usize = 500;

pub(crate) fn matches(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case("m3u") || ext.eq_ignore_ascii_case("m3u8"))
}

pub(crate) struct Entry {
    pub path: PathBuf,
    pub title: Option<String>,
}

#[derive(Debug)]
pub(crate) struct RemoteEntry {
    pub url: Url,
    pub title: String,
}

fn accepts_url(url: &Url) -> bool {
    matches!(url.scheme(), "http" | "https")
        && url.host().is_some()
        && url.username().is_empty()
        && url.password().is_none()
}

pub(crate) fn remote_url(address: &str) -> Result<Url, AppError> {
    let invalid = || AppError::new("VIDEO_URL", "请输入有效的 HTTP 或 HTTPS 播放地址", false);
    let url = Url::parse(address).map_err(|_| invalid())?;
    if !accepts_url(&url) || address.len() > 4096 {
        return Err(invalid());
    }
    Ok(url)
}

pub(crate) async fn load_remote(address: &str) -> Result<Vec<RemoteEntry>, AppError> {
    let url = remote_url(address)?;
    let single_video = || vec![RemoteEntry {
        title: remote_name(&url).to_owned(),
        url: url.clone(),
    }];
    if !matches(Path::new(url.path())) {
        return Ok(single_video());
    }
    Ok(fetch_remote_manifest(&url, true).await?.unwrap_or_else(single_video))
}

// A filename or Content-Type cannot distinguish HLS from a direct media URL.
// Require a binary ftyp box and a known MP4 brand even across HTTP chunks.
pub(crate) fn mp4_prefix(prefix: &[u8]) -> bool {
    let Some(header) = prefix.get(..12) else { return false };
    let length = u32::from_be_bytes(header[..4].try_into().unwrap());
    (16..=4096).contains(&length) && length % 4 == 0 && &header[4..8] == b"ftyp"
        && matches!(&header[8..12], b"isom" | b"iso2" | b"iso5" | b"iso6" | b"mp41" | b"mp42" | b"avc1" | b"M4V ")
}

pub(crate) async fn read_remote_manifest(url: &Url) -> Result<Option<Vec<RemoteEntry>>, AppError> {
    fetch_remote_manifest(url, false).await
}

fn has_hls_tags(bytes: &[u8]) -> bool {
    bytes.strip_prefix(b"\xef\xbb\xbf").unwrap_or(bytes)
        .split(|&b| b == b'\n' || b == b'\r')
        .any(|line| line.trim_ascii_start().starts_with(b"#EXT-X-"))
}

fn declared_chinese_m3u(url: &Url, response: &reqwest::Response, bytes: &[u8]) -> bool {
    if !url.path().to_ascii_lowercase().ends_with(".m3u")
        || response.url().path().to_ascii_lowercase().ends_with(".m3u8")
        || bytes.starts_with(b"\xef\xbb\xbf") || has_hls_tags(bytes)
    {
        return false;
    }
    let Some(mime) = response.headers().get("content-type")
        .and_then(|header| header.to_str().ok())
        .and_then(|value| value.parse::<mime::Mime>().ok()) else { return false };
    mime.get_param(mime::CHARSET).is_some_and(|charset| {
        ["gbk", "gb18030", "gb2312", "cp936"].iter()
            .any(|label| charset.as_str().eq_ignore_ascii_case(label))
    })
}

async fn fetch_remote_manifest(url: &Url, playback: bool) -> Result<Option<Vec<RemoteEntry>>, AppError> {
    let unavailable = || AppError::new("VIDEO_PLAYLIST_NETWORK", "无法读取远程播放列表", true);
    let client = crate::network_proxy::builder()
        .timeout(Duration::from_secs(12))
        .redirect(reqwest::redirect::Policy::custom(|attempt| {
            if attempt.previous().len() >= 5 || !accepts_url(attempt.url()) {
                attempt.stop()
            } else {
                attempt.follow()
            }
        }))
        .build()
        .map_err(|_| unavailable())?;
    let mut response = client
        .get(url.clone())
        .send()
        .await
        .map_err(|_| unavailable())?;
    if !response.status().is_success() {
        return Err(unavailable().with_source_status(response.status().as_u16()));
    }
    let base = response.url().clone();
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| unavailable())? {
        if playback && bytes.len() < 12 && bytes.len() + chunk.len() >= 12 {
            let mut header = [0u8; 12];
            header[..bytes.len()].copy_from_slice(&bytes);
            header[bytes.len()..].copy_from_slice(&chunk[..12 - bytes.len()]);
            if mp4_prefix(&header) { return Ok(None); }
        }
        if bytes.len() + chunk.len() > MAX_BYTES as usize {
            // A stream manifest belongs to the authenticated HLS rewriter,
            // not the 1 MiB queue parser. Keep the original URL and never
            // expand a partial queue or bypass the gateway's manifest limit.
            bytes.extend_from_slice(&chunk[..MAX_BYTES as usize - bytes.len()]);
            let prefix = bytes.strip_prefix(b"\xef\xbb\xbf").unwrap_or(&bytes);
            if playback && crate::gateway::hls_response(&response)
                && prefix.starts_with(b"#EXTM3U") && has_hls_tags(prefix)
            {
                return Ok(None);
            }
            return Err(AppError::new(
                "VIDEO_PLAYLIST_LIMIT",
                "播放列表文件过大",
                false,
            ));
        }
        bytes.extend_from_slice(&chunk);
    }
    // Some GBK byte pairs are valid UTF-8 for unrelated characters. Honor an
    // explicit legacy declaration first, without guessing or lossy decoding.
    if declared_chinese_m3u(url, &response, &bytes) {
        let decoded = encoding_rs::GB18030.decode_without_bom_handling_and_without_replacement(&bytes)
            .ok_or_else(|| AppError::new("VIDEO_PLAYLIST_FORMAT", "播放列表内容与声明的编码不符", false))?;
        return parse_remote(&decoded, &base);
    }
    let text = std::str::from_utf8(&bytes).map_err(|_| {
        AppError::new(
            "VIDEO_PLAYLIST_FORMAT",
            "播放列表需要使用 UTF-8 编码",
            false,
        )
    })?;
    parse_remote(text, &base)
}

pub(crate) fn remote_name(url: &Url) -> &str {
    url.path_segments()
        .and_then(|mut path| path.next_back())
        .filter(|value| !value.is_empty())
        .unwrap_or("Video")
}

fn parse_remote(text: &str, base: &Url) -> Result<Option<Vec<RemoteEntry>>, AppError> {
    let lines = text.trim_start_matches('\u{feff}').lines().map(str::trim);
    if lines.clone().any(|line| line.starts_with("#EXT-X-")) {
        return Ok(None);
    }
    let mut entries = Vec::new();
    let mut seen = HashSet::new();
    let mut title = None;
    for line in lines.filter(|line| !line.is_empty()) {
        if let Some(info) = line.strip_prefix("#EXTINF:") {
            title = entry_title(info);
        }
        if line.starts_with('#') {
            continue;
        }
        let item_title = title.take();
        if line.len() > 4096 {
            continue;
        }
        let Ok(mut url) = base.join(line) else {
            continue;
        };
        url.set_fragment(None);
        let path = Path::new(url.path());
        let hls = path
            .extension()
            .and_then(|ext| ext.to_str())
            .is_some_and(|ext| ext.eq_ignore_ascii_case("m3u8"));
        if !accepts_url(&url) || (!storage::is_video(path) && !hls) || !seen.insert(url.clone()) {
            continue;
        }
        if entries.len() == MAX_ENTRIES {
            return Err(AppError::new(
                "VIDEO_PLAYLIST_LIMIT",
                "播放列表最多支持 500 个视频",
                false,
            ));
        }
        let title = item_title.unwrap_or_else(|| remote_name(&url).to_owned());
        entries.push(RemoteEntry { url, title });
    }
    if entries.is_empty() {
        return Err(AppError::new(
            "VIDEO_PLAYLIST_EMPTY",
            "播放列表中没有可播放的视频",
            false,
        ));
    }
    Ok(Some(entries))
}

fn entry_title(info: &str) -> Option<String> {
    info.split_once(',')
        .map(|(_, value)| value.trim())
        .filter(|value| !value.is_empty())
        .map(|value| value.chars().take(512).collect())
}

#[derive(Debug, serde::Serialize)]
pub(crate) struct MountedReference {
    parts: Vec<String>,
    title: Option<String>,
}

pub(crate) fn parse_mounted(bytes: &[u8]) -> Result<Vec<MountedReference>, AppError> {
    if bytes.len() > MAX_BYTES as usize {
        return Err(AppError::new("VIDEO_PLAYLIST_LIMIT", "播放列表文件过大", false));
    }
    let text = std::str::from_utf8(bytes)
        .map_err(|_| AppError::new("VIDEO_PLAYLIST_FORMAT", "播放列表需要使用 UTF-8 编码", false))?;
    let lines = text.trim_start_matches('\u{feff}').split(['\r', '\n']).map(str::trim);
    if lines.clone().any(|line| line.starts_with("#EXT-X-")) {
        return Err(AppError::new("VIDEO_PLAYLIST_HLS", "这是 HLS 串流清单，请通过原串流地址播放", false));
    }
    let mut title = None;
    let mut seen = HashSet::new();
    let mut result = Vec::new();
    for line in lines.filter(|line| !line.is_empty()) {
        if let Some(info) = line.strip_prefix("#EXTINF:") {
            title = entry_title(info);
        }
        if line.starts_with('#') {
            continue;
        }
        let title = title.take();
        if line.len() > 4096 || line.contains([':', '\\']) || line.chars().any(char::is_control) {
            continue;
        }
        let parts: Vec<_> = line.split('/').filter(|&part| part != ".").collect();
        if parts.is_empty() || parts.len() > 32 || parts.iter().any(|&part| part.is_empty() || part == "..") {
            continue;
        }
        let path = Path::new(parts.last().unwrap_or(&""));
        if !storage::is_video(path) || matches(path) || !seen.insert(parts.clone()) {
            continue;
        }
        if result.len() >= MAX_ENTRIES {
            return Err(AppError::new("VIDEO_PLAYLIST_LIMIT", "播放列表最多支持 500 个视频", false));
        }
        result.push(MountedReference { parts: parts.into_iter().map(str::to_owned).collect(), title });
    }
    Ok(result)
}

pub(crate) async fn load_mounted(
    state: &crate::commands::Backend,
    account_id: &str,
    file_id: &str,
) -> Result<Vec<MountedReference>, AppError> {
    let invalid = || AppError::new("VIDEO_PLAYLIST_SOURCE", "此来源无法读取播放列表", false);
    let account = state.accounts.list()?.into_iter()
        .find(|account| account.id == account_id).ok_or_else(invalid)?;
    let bytes = if matches!(account.provider_id.as_str(), "smb" | "nfs" | "ftp") {
        if !matches(Path::new(file_id)) {
            return Err(invalid());
        }
        crate::network_share::read_file_bounded(state, account_id, file_id, MAX_BYTES as usize).await?
    } else if matches!(account.provider_id.as_str(), "webdav" | "alist") {
        let webdav_url = (account.provider_id == "webdav").then(|| Url::parse(file_id)).transpose().map_err(|_| invalid())?;
        let path = webdav_url.as_ref().map_or(file_id, Url::path);
        if !matches(Path::new(path)) {
            return Err(invalid());
        }
        let media = state.gateway.resolve_queue_item(crate::gateway::ResolvedMedia {
            schema_version: 1,
            source_id: account_id.into(),
            account_id: account_id.into(),
            file_id: file_id.into(),
            url: "boxplayer-queue:".into(),
            headers: Default::default(),
            expires_at: None,
        }).await?;
        let client = crate::network_proxy::builder().timeout(Duration::from_secs(15))
            .build().map_err(|_| invalid())?;
        let mut response = state.gateway.send(&client, reqwest::Method::GET, media.url, media.headers, None, false).await?;
        if response.status() != reqwest::StatusCode::OK {
            return Err(invalid());
        }
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(|_| invalid())? {
            if bytes.len() + chunk.len() > MAX_BYTES as usize {
                return Err(AppError::new("VIDEO_PLAYLIST_LIMIT", "播放列表文件过大", false));
            }
            bytes.extend_from_slice(&chunk);
        }
        bytes
    } else {
        return Err(invalid());
    };
    parse_mounted(&bytes)
}

pub(crate) fn read(path: &Path, authorized_root: &Path) -> Result<Vec<Entry>, AppError> {
    let mut bytes = Vec::new();
    File::open(path)
        .map_err(AppError::io)?
        .take(MAX_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(AppError::io)?;
    if bytes.len() as u64 > MAX_BYTES {
        return Err(AppError::new(
            "VIDEO_PLAYLIST_LIMIT",
            "播放列表文件过大",
            false,
        ));
    }
    let text = std::str::from_utf8(&bytes).map_err(|_| {
        AppError::new(
            "VIDEO_PLAYLIST_FORMAT",
            "播放列表需要使用 UTF-8 编码",
            false,
        )
    })?;
    let dir = path
        .parent()
        .ok_or_else(|| AppError::new("LOCAL_PATH", "播放列表路径无效", false))?;
    let mut entries = Vec::new();
    let mut seen = HashSet::new();
    let mut title = None;
    for line in text.trim_start_matches('\u{feff}').lines().map(str::trim) {
        if line.is_empty() {
            continue;
        }
        if line.starts_with("#EXT-X-") {
            return Err(AppError::new(
                "VIDEO_PLAYLIST_HLS",
                "这是 HLS 串流清单，请通过原串流地址播放",
                false,
            ));
        }
        if let Some(info) = line.strip_prefix("#EXTINF:") {
            title = entry_title(info);
        }
        if line.starts_with('#') {
            continue;
        }
        let item_title = title.take();
        let relative = Path::new(line);
        if line.contains("://")
            || !relative
                .components()
                .all(|part| matches!(part, Component::Normal(_) | Component::CurDir))
        {
            continue;
        }
        let Ok(target) = dir.join(relative).canonicalize() else {
            continue;
        };
        if target.starts_with(authorized_root)
            && target.is_file()
            && storage::is_video(&target)
            && seen.insert(target.clone())
        {
            if entries.len() == MAX_ENTRIES {
                return Err(AppError::new(
                    "VIDEO_PLAYLIST_LIMIT",
                    "播放列表最多支持 500 个视频",
                    false,
                ));
            }
            entries.push(Entry {
                path: target,
                title: item_title,
            });
        }
    }
    if entries.is_empty() {
        return Err(AppError::new(
            "VIDEO_PLAYLIST_EMPTY",
            "播放列表中没有可访问的本地视频",
            false,
        ));
    }
    Ok(entries)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mounted_references_remain_relative_and_hls_is_reported() {
        let parsed = parse_mounted(b"#EXTM3U\r#EXTINF:2,First, with comma\r./sub/A.mkv\rsub/A.mkv\r../escape.mp4\rhttps://example.invalid/x.mp4\rnested.m3u8\rB.mp4").unwrap();
        assert_eq!(parsed.len(), 2);
        assert_eq!(parsed[0].parts, ["sub", "A.mkv"]);
        assert_eq!(parsed[0].title.as_deref(), Some("First, with comma"));
        assert_eq!(parsed[1].parts, ["B.mp4"]);
        assert_eq!(parse_mounted(b"#EXTM3U\n#EXT-X-VERSION:3\nchunk.ts").unwrap_err().code, "VIDEO_PLAYLIST_HLS");
        assert_eq!(parse_mounted(&[0xff]).unwrap_err().code, "VIDEO_PLAYLIST_FORMAT");
    }

    #[test]
    fn remote_entries_are_relative_to_the_final_manifest_and_keep_hls_separate() {
        let base = Url::parse("https://example.invalid/video/list.m3u8?key=list").unwrap();
        let text = "#EXTM3U\n#EXTINF:12,Part one\nseason/one.mkv\n./season/one.mkv\n\
                    file:///tmp/a.mp4\nhttp://user:pass@example.invalid/a.mp4\nhttps://other.invalid/one.m3u8?key=video";
        let entries = parse_remote(text, &base).unwrap().unwrap();
        assert_eq!(entries.len(), 2);
        assert_eq!(
            entries[0].url.as_str(),
            "https://example.invalid/video/season/one.mkv"
        );
        assert_eq!(entries[0].title, "Part one");
        assert_eq!(
            entries[1].url.as_str(),
            "https://other.invalid/one.m3u8?key=video"
        );
        assert!(parse_remote("#EXTM3U\n#EXT-X-VERSION:3\n1.ts", &base)
            .unwrap()
            .is_none());
    }

    #[tokio::test]
    async fn ordinary_m3u_honors_declared_chinese_charset_but_hls_stays_utf8() {
        use axum::{response::Redirect, routing::get, Router};
        const GBK: &str = "audio/x-mpegurl; charset=\"GBK\"";
        const LEGACY: &[u8] = b"#EXTM3U\n#EXTINF:1,\xd6\xd0\xce\xc4\nvideo.mp4";
        let app = Router::new()
            .route("/legacy.m3u", get(|| async { ([("content-type", GBK)], LEGACY) }))
            .route("/ambiguous.m3u", get(|| async {
                ([("content-type", "audio/x-mpegurl; charset=gb18030")],
                 &b"#EXTM3U\n#EXTINF:1,\xd3\xb0\xc6\xac\nvideo.mp4"[..])
            }))
            .route("/bom.m3u", get(|| async {
                ([("content-type", GBK)], "\u{feff}#EXTM3U\n#EXTINF:1,中文\nvideo.mp4")
            }))
            .route("/gb2312.m3u", get(|| async { ([("content-type", "audio/mpegurl; charset=gb2312")], LEGACY) }))
            .route("/cp936.m3u", get(|| async { ([("content-type", "audio/mpegurl; charset=cp936")], LEGACY) }))
            .route("/malformed.m3u", get(|| async { ([("content-type", GBK)], &b"#EXTM3U\nvideo.mp4\n#\xd6"[..]) }))
            .route("/undeclared.m3u", get(|| async { LEGACY }))
            .route("/hls.m3u", get(|| async {
                ([("content-type", GBK)], &b"#EXTM3U\n#EXT-X-VERSION:3\n#\xd6\xd0\xce\xc4\nchunk.ts"[..])
            }))
            .route("/redirect.m3u", get(|| async { Redirect::temporary("/strict.m3u8") }))
            .route("/strict.m3u8", get(|| async { ([("content-type", GBK)], LEGACY) }));
        let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let task = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        for (name, title) in [("legacy", "中文"), ("ambiguous", "影片"), ("bom", "中文"),
            ("gb2312", "中文"), ("cp936", "中文")] {
            let entries = load_remote(&format!("{base}/{name}.m3u")).await.unwrap();
            assert_eq!(entries[0].title, title);
        }
        for file in ["malformed.m3u", "undeclared.m3u", "hls.m3u", "redirect.m3u", "strict.m3u8"] {
            assert_eq!(load_remote(&format!("{base}/{file}")).await.unwrap_err().code, "VIDEO_PLAYLIST_FORMAT");
        }
        task.abort();
    }

    #[test]
    fn binary_mp4_requires_a_supported_box_length_and_video_brand() {
        assert!(mp4_prefix(b"\0\0\0\x18ftypmp42"));
        assert!(!mp4_prefix(b"\0\0\0\x18ftyp"));
        assert!(!mp4_prefix(b"\0\0\0\x08ftypmp42"));
        assert!(!mp4_prefix(b"\0\0\0\x18ftypavif"));
        assert!(!mp4_prefix(b"testftypisom"));
        assert!(!mp4_prefix(b"#EXTM3U\n#EXT-X-VERSION:3"));
    }

    #[tokio::test]
    async fn public_mp4_with_playlist_suffix_keeps_all_bytes_and_range_seeks() {
        use axum::{http::{HeaderMap, StatusCode}, routing::get, Router};
        static MEDIA: &[u8] = b"\0\0\0\x18ftypisom\0\0\x02\0isommp42\0\0\0\x0cmdat\xff\xfe\xfd\xfc";
        let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let app = Router::new().route("/file.m3u8", get(|headers: HeaderMap| async move {
            assert!(!headers.contains_key("authorization"));
            if headers.contains_key("range") {
                assert_eq!(headers["range"], "bytes=32-");
                (StatusCode::PARTIAL_CONTENT, [("content-range", "bytes 32-35/36")], &MEDIA[32..])
            } else {
                (StatusCode::OK, [("content-type", "application/vnd.apple.mpegurl")], MEDIA)
            }
        }));
        let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let original = format!("{base}/file.m3u8");
        assert_eq!(read_remote_manifest(&Url::parse(&original).unwrap()).await.unwrap_err().code, "VIDEO_PLAYLIST_FORMAT");
        let entries = load_remote(&original).await.unwrap();
        assert_eq!(entries[0].url.as_str(), original);
        let gateway = crate::gateway::Gateway::new(std::sync::Arc::new(|_| panic!("no refresh"))).unwrap();
        let mut media = crate::gateway::tests::media(&base, "/file.m3u8");
        media.account_id = "public".into();
        media.source_id = "public".into();
        media.headers.clear();
        let proxy = gateway.register_public(media).await.unwrap();
        let initial = reqwest::get(&proxy).await.unwrap().error_for_status().unwrap();
        assert_eq!(initial.headers()["content-type"], "video/mp4");
        assert_eq!(initial.bytes().await.unwrap().as_ref(), MEDIA);
        let next = reqwest::Client::new().get(&proxy).header("range", "bytes=32-").send().await.unwrap();
        assert_eq!(next.status(), StatusCode::PARTIAL_CONTENT);
        assert_eq!(next.bytes().await.unwrap().as_ref(), &MEDIA[32..]);
        let diag = gateway.last_diagnostic_snapshot(&proxy).await.unwrap();
        assert_eq!(diag.opening_body, Some("mp4"));
        assert!(!diag.response.unwrap().is_hls);
        gateway.revoke(&proxy).await;
        server.abort();
    }

    #[tokio::test]
    async fn long_hls_reaches_the_rewriting_gateway_but_large_queues_stay_bounded() {
        use axum::{routing::get, Router};
        let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let app = Router::new()
            .route("/movie.m3u8", get(|| async {
                format!("#EXTM3U\n#EXT-X-VERSION:3\n#{}\n#EXTINF:2,\nsegment.ts\n#EXT-X-ENDLIST\n",
                    "a".repeat(MAX_BYTES as usize))
            }))
            .route("/list.m3u8", get(|| async {
                format!("#EXTM3U\n#{}\npart.mp4", "a".repeat(MAX_BYTES as usize))
            }));
        let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let queue = load_remote(&format!("{base}/list.m3u8")).await.unwrap_err();
        assert_eq!(queue.code, "VIDEO_PLAYLIST_LIMIT");
        let original = format!("{base}/movie.m3u8?keep=1");
        assert_eq!(read_remote_manifest(&Url::parse(&original).unwrap()).await.unwrap_err().code, "VIDEO_PLAYLIST_LIMIT");
        let entries = load_remote(&original).await.unwrap();
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].url.as_str(), original);
        let gateway = crate::gateway::Gateway::new(std::sync::Arc::new(|_| panic!("no refresh"))).unwrap();
        let mut media = crate::gateway::tests::media(&base, "/movie.m3u8?keep=1");
        media.account_id = "public".into();
        media.source_id = "public".into();
        media.headers.clear();
        let proxy = gateway.register_public(media).await.unwrap();
        let rewritten = reqwest::get(&proxy).await.unwrap().error_for_status().unwrap().text().await.unwrap();
        assert!(rewritten.starts_with("#EXTM3U") && !rewritten.contains("segment.ts"));
        assert!(rewritten.contains("/media/"));
        gateway.revoke(&proxy).await;
        server.abort();
    }

    #[tokio::test]
    async fn follows_redirects_for_playlist_paths_and_preserves_an_hls_url() {
        use axum::{response::Redirect, routing::get, Router};
        let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0))
            .await
            .unwrap();
        let address = listener.local_addr().unwrap();
        let app = Router::new()
            .route(
                "/original.m3u",
                get(|| async { Redirect::temporary("/movies/list.m3u8") }),
            )
            .route(
                "/movies/list.m3u8",
                get(|| async { "#EXTM3U\n#EXTINF:2,Film\npart.mkv" }),
            )
            .route(
                "/stream.m3u8",
                get(|| async { "#EXTM3U\n#EXT-X-VERSION:3\nsegment.ts" }),
            );
        let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let redirected = load_remote(&format!("http://{address}/original.m3u"))
            .await
            .unwrap();
        assert_eq!(redirected[0].url.path(), "/movies/part.mkv");
        assert_eq!(redirected[0].title, "Film");
        let hls = load_remote(&format!("http://{address}/stream.m3u8"))
            .await
            .unwrap();
        assert_eq!(hls[0].url.path(), "/stream.m3u8");
        server.abort();
    }

    #[test]
    fn resolves_relative_videos_in_order_without_duplicates_or_absolute_paths() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().canonicalize().unwrap();
        std::fs::create_dir(dir.join("sub")).unwrap();
        for name in ["B.mp4", "sub/A.mkv"] {
            std::fs::write(dir.join(name), []).unwrap();
        }
        let playlist = dir.join("films.m3u8");
        std::fs::write(&playlist, "\u{feff}#EXTM3U\r\n#EXTINF:2,First, with comma\r\nsub/A.mkv\r\n./sub/A.mkv\r\n/missing.mp4\r\n../outside.mp4\r\nB.mp4").unwrap();
        let entries = read(&playlist, &dir).unwrap();
        assert_eq!(entries.len(), 2);
        assert_eq!(entries[0].path, dir.join("sub/A.mkv"));
        assert_eq!(entries[0].title.as_deref(), Some("First, with comma"));
        assert_eq!(entries[1].path, dir.join("B.mp4"));
        assert_eq!(entries[1].title, None);
    }

    #[test]
    fn rejects_hls_even_when_its_segments_are_video_files() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().canonicalize().unwrap();
        std::fs::write(dir.join("chunk.ts"), []).unwrap();
        let playlist = dir.join("stream.m3u8");
        std::fs::write(
            &playlist,
            "#EXTM3U\n#EXT-X-TARGETDURATION:10\n#EXTINF:10,\nchunk.ts",
        )
        .unwrap();
        assert_eq!(
            read(&playlist, &dir).err().unwrap().code,
            "VIDEO_PLAYLIST_HLS"
        );
    }
}
