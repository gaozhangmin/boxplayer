//! Opaque, bounded preview access. Local paths and cloud authorization remain native.
use crate::{commands::Backend, gateway::ResolvedMedia, settings::AppError};
use std::{
    collections::{HashMap, HashSet},
    io::{Read, Seek, SeekFrom},
    path::PathBuf,
    sync::{Mutex, OnceLock},
};
use tauri::{Manager, State};
#[derive(Clone)]
struct Asset {
    owners: HashSet<String>,
    path: PathBuf,
    _directory: Option<std::sync::Arc<tempfile::TempDir>>,
}
fn assets() -> &'static Mutex<HashMap<String, Asset>> {
    static MAP: OnceLock<Mutex<HashMap<String, Asset>>> = OnceLock::new();
    MAP.get_or_init(Default::default)
}
fn leases() -> &'static Mutex<HashMap<String, String>> {
    static MAP: OnceLock<Mutex<HashMap<String, String>>> = OnceLock::new();
    MAP.get_or_init(Default::default)
}
pub fn owns_remote(owner: &str, url: &str) -> bool {
    leases()
        .lock()
        .ok()
        .and_then(|m| m.get(url).cloned())
        .is_some_and(|value| value == owner)
}
fn fail(message: &str) -> AppError {
    AppError::new("MEDIA_ASSET", message, false)
}
fn trusted(label: &str) -> Result<(), AppError> {
    if matches!(
        label,
        "main" | "sources" | "music" | "reader" | "preview" | "player"
    ) {
        Ok(())
    } else {
        Err(fail("此窗口不能访问媒体"))
    }
}
#[tauri::command]
pub async fn media_prepare(
    window: tauri::WebviewWindow,
    state: State<'_, Backend>,
    source_id: String,
    file_id: String,
) -> Result<String, AppError> {
    trusted(window.label())?;
    if state.library.sources()?.iter().any(|s| s.id == source_id) {
        let path = state.library.resolve(&source_id, &file_id)?;
        if !path.is_file() {
            return Err(fail("媒体文件不存在"));
        }
        let token = uuid::Uuid::new_v4().simple().to_string();
        let mut map = assets().lock().map_err(|_| fail("预览资源锁定失败"))?;
        if map.len() >= 128 {
            return Err(fail("预览资源过多，请关闭旧窗口"));
        }
        map.insert(
            token.clone(),
            Asset {
                owners: HashSet::from([window.label().to_owned()]),
                path,
                _directory: None,
            },
        );
        return Ok(if cfg!(target_os = "windows") {
            format!("http://mediafile.localhost/{token}")
        } else {
            format!("mediafile://localhost/{token}")
        });
    }
    let account = state
        .accounts
        .list()?
        .into_iter()
        .find(|a| a.id == source_id)
        .ok_or_else(|| fail("媒体来源账号已移除"))?;
    let mut media = if matches!(account.provider_id.as_str(), "plex" | "jellyfin" | "emby") {
        crate::server_playback::file_media(
            &state.accounts,
            &state.gateway,
            &state.prepared_media,
            &source_id,
            &file_id,
        )
        .await?
    } else {
        state
            .gateway
            .resolve_queue_item(ResolvedMedia {
                schema_version: 1,
                source_id: source_id.clone(),
                account_id: source_id,
                file_id,
                url: "boxplayer-queue:".into(),
                headers: Default::default(),
                expires_at: None,
            })
            .await?
    };
    state.accounts.media_headers(&mut media)?;
    let url = state.gateway.register(media).await?;
    leases()
        .lock()
        .map_err(|_| fail("媒体租约锁定失败"))?
        .insert(url.clone(), window.label().into());
    Ok(url)
}
#[tauri::command]
pub async fn media_release(
    window: tauri::WebviewWindow,
    state: State<'_, Backend>,
    url: String,
) -> Result<(), AppError> {
    trusted(window.label())?;
    discard_temporary(window.label(), &url);
    let owned = leases().lock().ok().is_some_and(|mut m| {
        if m.get(&url).is_some_and(|o| o == window.label()) {
            m.remove(&url);
            true
        } else {
            false
        }
    });
    if owned {
        state.gateway.revoke(&url).await;
    }
    Ok(())
}
pub fn audio_path(owner: &str, value: &str) -> Option<String> {
    let token = value.rsplit('/').next()?;
    assets()
        .lock()
        .ok()?
        .get(token)
        .filter(|a| a.owners.contains(owner))
        .map(|a| a.path.to_string_lossy().into_owned())
}
pub fn close(app: &tauri::AppHandle, owner: &str) {
    if let Ok(mut map) = assets().lock() {
        map.retain(|_, a| { a.owners.remove(owner); !a.owners.is_empty() })
    }
    let urls = if let Ok(mut map) = leases().lock() {
        let urls = map
            .iter()
            .filter(|(_, o)| o.as_str() == owner)
            .map(|(url, _)| url.clone())
            .collect::<Vec<_>>();
        for url in &urls {
            map.remove(url);
        }
        urls
    } else {
        vec![]
    };
    if let Some(state) = app.try_state::<Backend>() {
        let gateway = state.gateway.clone();
        tauri::async_runtime::spawn(async move {
            for url in urls {
                gateway.revoke(&url).await;
            }
        });
    }
}
fn mime(path: &std::path::Path) -> &'static str {
    match path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
        .as_str()
    {
        "mp3" => "audio/mpeg",
        "flac" => "audio/flac",
        "wav" => "audio/wav",
        "m4a" | "aac" => "audio/mp4",
        "ogg" | "opus" => "audio/ogg",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "pdf" => "application/pdf",
        "epub" => "application/epub+zip",
        "txt" | "md" | "srt" | "ass" | "vtt" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}
fn reply(request: tauri::http::Request<Vec<u8>>) -> tauri::http::Response<Vec<u8>> {
    use tauri::http::Response;
    let error = |status| Response::builder().status(status).body(Vec::new()).unwrap();
    if !matches!(request.method().as_str(), "GET" | "HEAD") {
        return error(405);
    }
    let origin = request
        .headers()
        .get("origin")
        .and_then(|v| v.to_str().ok());
    if origin.is_some_and(|o| {
        !matches!(
            o,
            "tauri://localhost"
                | "http://tauri.localhost"
                | "https://tauri.localhost"
                | "http://127.0.0.1:1428"
        )
    }) {
        return error(403);
    }
    let token = request.uri().path().trim_start_matches('/');
    let asset = assets().lock().ok().and_then(|m| m.get(token).cloned());
    let Some(asset) = asset else {
        return error(404);
    };
    let Ok(mut file) = std::fs::File::open(&asset.path) else {
        return error(404);
    };
    let Ok(metadata) = file.metadata() else {
        return error(500);
    };
    let size = metadata.len();
    let range = request.headers().get("range").and_then(|v| v.to_str().ok());
    let (start, end) = match byte_range(range, size) {
        Ok(v) => v,
        Err(_) => {
            return Response::builder()
                .status(416)
                .header("Content-Range", format!("bytes */{size}"))
                .body(vec![])
                .unwrap()
        }
    };
    let length = if size == 0 { 0 } else { end - start + 1 };
    if length > 128 * 1024 * 1024 {
        return error(413);
    }
    let mut body = vec![];
    if request.method() != "HEAD" {
        if file.seek(SeekFrom::Start(start)).is_err()
            || file.take(length).read_to_end(&mut body).is_err()
        {
            return error(500);
        }
    }
    let stamp = metadata.modified().ok().and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok()).map(|value| value.as_nanos()).unwrap_or(0);
    let mut response = Response::builder()
        .status(if range.is_some() { 206 } else { 200 })
        .header("ETag", format!("\"{size}-{stamp}\""))
        .header("Access-Control-Expose-Headers", "Content-Range, Content-Length, ETag")
        .header("Content-Type", mime(&asset.path))
        .header("Accept-Ranges", "bytes")
        .header("Content-Length", length)
        .header("Cache-Control", "no-store");
    if range.is_some() {
        response = response.header("Content-Range", format!("bytes {start}-{end}/{size}"))
    }
    if let Some(origin) = origin {
        response = response.header("Access-Control-Allow-Origin", origin)
    }
    response.body(body).unwrap()
}
pub fn byte_range(value: Option<&str>, size: u64) -> Result<(u64, u64), ()> {
    let Some(value) = value else {
        return Ok((0, size.saturating_sub(1)));
    };
    let text = value.strip_prefix("bytes=").ok_or(())?;
    if text.contains(',') || size == 0 {
        return Err(());
    }
    let (start, end) = text.split_once('-').ok_or(())?;
    if start.is_empty() {
        let suffix: u64 = end.parse().map_err(|_| ())?;
        if suffix == 0 {
            return Err(());
        }
        return Ok((size.saturating_sub(suffix), size - 1));
    }
    let start: u64 = start.parse().map_err(|_| ())?;
    let end = if end.is_empty() {
        size - 1
    } else {
        end.parse::<u64>().map_err(|_| ())?.min(size - 1)
    };
    if start >= size || end < start {
        return Err(());
    }
    Ok((start, end))
}
pub fn register<R: tauri::Runtime>(builder: tauri::Builder<R>) -> tauri::Builder<R> {
    builder.register_uri_scheme_protocol("mediafile", |_, request| reply(request))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn ranges_cover_full_suffix_and_invalid_requests() {
        assert_eq!(byte_range(None, 12), Ok((0, 11)));
        assert_eq!(byte_range(Some("bytes=2-5"), 12), Ok((2, 5)));
        assert_eq!(byte_range(Some("bytes=-4"), 12), Ok((8, 11)));
        assert_eq!(byte_range(Some("bytes=9-100"), 12), Ok((9, 11)));
        assert!(byte_range(Some("bytes=12-"), 12).is_err());
        assert!(byte_range(Some("bytes=0-1,3-4"), 12).is_err());
    }
}

pub fn discard_temporary(owner: &str, url: &str) {
    if let Some(token) = url.rsplit('/').next() {
        if let Ok(mut map) = assets().lock() {
            if let Some(asset) = map.get_mut(token) { asset.owners.remove(owner); }
            if map.get(token).is_some_and(|asset| asset.owners.is_empty()) { map.remove(token); }
        }
    }
}
pub fn temporary(
    owner: &str,
    path: PathBuf,
    directory: std::sync::Arc<tempfile::TempDir>,
) -> Result<String, AppError> {
    let token = uuid::Uuid::new_v4().simple().to_string();
    let mut map = assets().lock().map_err(|_| fail("临时资源锁定失败"))?;
    if map.len() >= 128 {
        return Err(fail("临时资源过多，请关闭旧窗口"));
    }
    map.insert(
        token.clone(),
        Asset {
            owners: HashSet::from([owner.to_owned()]),
            path,
            _directory: Some(directory),
        },
    );
    Ok(if cfg!(target_os = "windows") {
        format!("http://mediafile.localhost/{token}")
    } else {
        format!("mediafile://localhost/{token}")
    })
}

#[tauri::command]
pub async fn media_public_prepare(
    window: tauri::WebviewWindow,
    state: State<'_, Backend>,
    url: String,
) -> Result<String, AppError> {
    trusted(window.label())?;
    let target = url::Url::parse(&url).map_err(|_| fail("公开媒体地址无效"))?;
    if !matches!(target.scheme(), "https" | "http")
        || !target.username().is_empty()
        || target.password().is_some()
    {
        return Err(fail("公开媒体地址无效"));
    }
    let media = ResolvedMedia {
        schema_version: 1,
        source_id: "public".into(),
        account_id: "public".into(),
        file_id: crate::storage::identity(&url),
        url,
        headers: Default::default(),
        expires_at: None,
    };
    let url = state.gateway.register_public(media).await?;
    leases()
        .lock()
        .map_err(|_| fail("媒体租约锁定失败"))?
        .insert(url.clone(), window.label().into());
    Ok(url)
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChosenFile {
    name: String,
    url: String,
    size: u64,
}
#[tauri::command]
pub async fn media_choose_audio(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    files: State<'_, crate::local_music_files::LocalMusicFiles>,
) -> Result<Vec<ChosenFile>, AppError> {
    use tauri_plugin_dialog::DialogExt;
    if !matches!(window.label(), "main" | "music") {
        return Err(fail("不是音乐窗口"));
    }
    let selected = tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .add_filter(
                "Audio",
                &[
                    "mp3", "flac", "wav", "m4a", "aac", "ogg", "opus", "ape", "aiff", "wma", "ac3",
                    "dts",
                ],
            )
            .blocking_pick_files()
    })
    .await
    .map_err(|_| fail("音乐文件选择失败"))?;
    let mut result = vec![];
    for item in selected.unwrap_or_default().into_iter().take(64) {
        let path = item
            .into_path()
            .map_err(|_| fail("不是本地文件"))?
            .canonicalize()
            .map_err(AppError::io)?;
        let metadata = path.metadata().map_err(AppError::io)?;
        if !metadata.is_file() {
            return Err(fail("不是音频文件"));
        }
        let name = path
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned();
        let token = files.register(&path)?;
        restore_selected_audio(window.label(), token.clone(), path)?;
        result.push(ChosenFile {
            name,
            size: metadata.len(),
            url: if cfg!(target_os = "windows") {
                format!("http://mediafile.localhost/{token}")
            } else {
                format!("mediafile://localhost/{token}")
            },
        })
    }
    Ok(result)
}

#[tauri::command]
pub fn media_restore_audio(window:tauri::WebviewWindow,files:State<'_,crate::local_music_files::LocalMusicFiles>,url:String)->Result<(),AppError>{
    if !matches!(window.label(),"main"|"music"){return Err(fail("不是音乐窗口"));}
    let token=crate::local_music_files::audio_token(&url)?;
    if audio_path(window.label(),&url).is_some(){return Ok(());}
    let path=files.resolve(&token)?;
    restore_selected_audio(window.label(), token, path)
}
// A persisted picker grant can be restored independently by both music windows.
// One window's metadata read or teardown must not steal/revoke the other's grant.
fn restore_selected_audio(owner: &str, token: String, path: PathBuf) -> Result<(), AppError> {
    if !matches!(owner, "main" | "music") { return Err(fail("不是音乐窗口")); }
    let mut map=assets().lock().map_err(|_|fail("预览资源锁定失败"))?;
    if let Some(asset) = map.get_mut(&token) {
        if asset.path != path || asset._directory.is_some() { return Err(fail("本地音乐授权不匹配")); }
        asset.owners.insert(owner.to_owned());
    } else {
        if map.len()>=128 { return Err(fail("预览资源过多")); }
        map.insert(token,Asset{owners:HashSet::from([owner.to_owned()]),path,_directory:None});
    }
    Ok(())
}

#[cfg(test)]
mod request_tests {
    use super::*;
    #[test]
    fn selected_audio_restores_do_not_steal_other_music_window_grants() {
        let dir=tempfile::tempdir().unwrap();let path=dir.path().join("owned.flac");
        std::fs::write(&path,b"audio").unwrap();
        let token=uuid::Uuid::new_v4().simple().to_string();let url=format!("mediafile://localhost/{token}");
        restore_selected_audio("main",token.clone(),path.clone()).unwrap();
        restore_selected_audio("music",token.clone(),path.clone()).unwrap();
        restore_selected_audio("main",token.clone(),path.clone()).unwrap();
        assert!(audio_path("main",&url).is_some());assert!(audio_path("music",&url).is_some());
        assert!(audio_path("reader",&url).is_none());
        assert!(restore_selected_audio("reader",token.clone(),path.clone()).is_err());
        assert!(restore_selected_audio("music",token.clone(),dir.path().join("other.flac")).is_err());
        discard_temporary("main",&url);
        assert!(audio_path("main",&url).is_none());assert!(audio_path("music",&url).is_some());
        discard_temporary("music",&url);assert!(audio_path("music",&url).is_none());
    }
    #[test]
    fn opaque_assets_enforce_origins_ranges_and_revocation() {
        let dir = std::sync::Arc::new(tempfile::tempdir().unwrap());
        let path = dir.path().join("test.txt");
        std::fs::write(&path, b"0123456789").unwrap();
        let url = temporary("reader", path, dir).unwrap();
        let request = |method: &str, origin: &str, range: Option<&str>| {
            let mut r = tauri::http::Request::builder()
                .uri(&url)
                .method(method)
                .header("Origin", origin);
            if let Some(range) = range {
                r = r.header("Range", range)
            }
            reply(r.body(vec![]).unwrap())
        };
        let response = request("GET", "tauri://localhost", Some("bytes=2-5"));
        assert_eq!(response.status(), 206);
        assert_eq!(response.body(), b"2345");
        assert!(request("HEAD", "tauri://localhost", None).body().is_empty());
        assert_eq!(
            request("GET", "https://foreign.invalid", None).status(),
            403
        );
        assert_eq!(request("POST", "tauri://localhost", None).status(), 405);
        discard_temporary("music", &url);
        assert_eq!(request("GET", "tauri://localhost", None).status(), 200);
        discard_temporary("reader", &url);
        assert_eq!(request("GET", "tauri://localhost", None).status(), 404);
    }
}

#[derive(serde::Serialize)]
pub struct ChosenBook {
    name: String,
    base64: String,
}
#[tauri::command]
pub async fn media_choose_books(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> Result<Vec<ChosenBook>, AppError> {
    use base64::Engine;
    use tauri_plugin_dialog::DialogExt;
    if !matches!(window.label(), "main" | "reader") {
        return Err(fail("不是阅读窗口"));
    }
    tauri::async_runtime::spawn_blocking(move || {
        let selected = app
            .dialog()
            .file()
            .add_filter(
                "Books",
                &[
                    "epub", "pdf", "txt", "mobi", "azw3", "fb2", "cbz", "cbr", "docx", "md", "html",
                ],
            )
            .blocking_pick_files();
        let mut result = vec![];
        let mut total = 0u64;
        for item in selected.unwrap_or_default().into_iter().take(16) {
            let path = item.into_path().map_err(|_| fail("不是本地图书"))?;
            let mut file = std::fs::File::open(&path).map_err(AppError::io)?;
            let size = file.metadata().map_err(AppError::io)?.len();
            total = total.saturating_add(size);
            if total > 20 * 1024 * 1024 {
                return Err(fail("单次本地图书导入限20MB；较大图书请从本地文件源打开"));
            }
            let mut bytes = vec![];
            file.by_ref()
                .take(size + 1)
                .read_to_end(&mut bytes)
                .map_err(AppError::io)?;
            if bytes.len() as u64 > size {
                return Err(fail("图书文件在导入时发生变化"));
            }
            result.push(ChosenBook {
                name: path
                    .file_name()
                    .unwrap_or_default()
                    .to_string_lossy()
                    .into_owned(),
                base64: base64::engine::general_purpose::STANDARD.encode(bytes),
            })
        }
        Ok(result)
    })
    .await
    .map_err(|_| fail("图书导入线程失败"))?
}

/// Pin an owned temporary asset while a native save dialog is open.
pub(crate) fn temporary_snapshot(owner:&str,url:&str)->Option<(PathBuf,std::sync::Arc<tempfile::TempDir>)>{
 let token=url.rsplit('/').next()?;
 let map=assets().lock().ok()?;let asset=map.get(token).filter(|asset|asset.owners.contains(owner))?;
 Some((asset.path.clone(),asset._directory.clone()?))
}
