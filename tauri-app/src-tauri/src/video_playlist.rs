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

pub(crate) async fn load_remote(address: &str) -> Result<Vec<RemoteEntry>, AppError> {
    let invalid = || AppError::new("VIDEO_URL", "请输入有效的 HTTP 或 HTTPS 播放地址", false);
    let url = Url::parse(address).map_err(|_| invalid())?;
    if !accepts_url(&url) || address.len() > 4096 {
        return Err(invalid());
    }
    let hls_or_video = || RemoteEntry {
        title: remote_name(&url).to_owned(),
        url: url.clone(),
    };
    if !matches(Path::new(url.path())) {
        return Ok(vec![hls_or_video()]);
    }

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
        return Err(unavailable());
    }
    let base = response.url().clone();
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| unavailable())? {
        if bytes.len() + chunk.len() > MAX_BYTES as usize {
            return Err(AppError::new(
                "VIDEO_PLAYLIST_LIMIT",
                "播放列表文件过大",
                false,
            ));
        }
        bytes.extend_from_slice(&chunk);
    }
    let text = std::str::from_utf8(&bytes).map_err(|_| {
        AppError::new(
            "VIDEO_PLAYLIST_FORMAT",
            "播放列表需要使用 UTF-8 编码",
            false,
        )
    })?;
    Ok(parse_remote(text, &base)?.unwrap_or_else(|| vec![hls_or_video()]))
}

fn remote_name(url: &Url) -> &str {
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
