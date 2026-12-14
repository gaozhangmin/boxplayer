use crate::{commands::Backend, settings::AppError};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use tauri::{Manager, State};
use tauri_plugin_dialog::DialogExt;

const MAX_SUBTITLE_BYTES: u64 = 32 * 1024 * 1024;
const SUPPORTED_SUBTITLE_EXTENSIONS: &[&str] = &[
    "srt", "subrip", "ass", "ssa", "vtt", "webvtt", "sub", "sup",
    "smi", "sami", "lrc", "sbv", "ttml", "dfxp", "scc", "stl", "idx", "txt",
];

fn is_supported_subtitle_ext(ext: &str) -> bool {
    SUPPORTED_SUBTITLE_EXTENSIONS.contains(&ext.to_ascii_lowercase().as_str())
}

fn resolved_subtitle_ext(name: &str, url: Option<&url::Url>) -> String {
    if let Some(ext) = Path::new(name)
        .extension()
        .and_then(|v| v.to_str())
        .map(|e| e.to_ascii_lowercase())
        .filter(|e| is_supported_subtitle_ext(e))
    {
        return ext;
    }
    if let Some(url) = url {
        if let Some(ext) = Path::new(url.path())
            .extension()
            .and_then(|v| v.to_str())
            .map(|e| e.to_ascii_lowercase())
            .filter(|e| is_supported_subtitle_ext(e))
        {
            return ext;
        }
    }
    "srt".to_owned()
}

fn path_valid(path: &Path) -> Result<(), AppError> {
    let ext = path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if !is_supported_subtitle_ext(&ext)
        || !path.is_file()
        || std::fs::metadata(path).map_err(AppError::io)?.len() > MAX_SUBTITLE_BYTES
    {
        return Err(AppError::new(
            "SUBTITLE_FORMAT",
            "请选择32MB以内的常见字幕文件（SRT/ASS/SSA/VTT/SUP/SUB/SMI/LRC/TTML等）",
            false,
        ));
    }
    Ok(())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct SavedSubtitleEntry {
    title: String,
    file_name: String,
}

fn catalog_dir(app: &tauri::AppHandle) -> Option<PathBuf> {
    app.path()
        .app_data_dir()
        .ok()
        .map(|dir| dir.join("user-subtitles"))
}

fn media_catalog_key(source_id: &str, file_id: &str) -> String {
    crate::storage::identity(&format!("{source_id}\0{file_id}"))
}

fn persist_user_subtitle_in_dir(
    root: &Path,
    source_id: &str,
    file_id: &str,
    title: &str,
    ext: &str,
    data: &[u8],
) -> Result<PathBuf, AppError> {
    if source_id.is_empty() || file_id.is_empty() {
        return Err(AppError::new("SUBTITLE_SAVE", "缺少当前媒体标识", false));
    }
    std::fs::create_dir_all(root).map_err(AppError::io)?;
    let key = media_catalog_key(source_id, file_id);
    let entry_id = crate::storage::identity(&format!("{key}\0{title}\0{}", data.len()));
    let file_name = format!("{entry_id}.{ext}");
    let dest = root.join(&file_name);
    std::fs::write(&dest, data).map_err(AppError::io)?;

    let index_path = root.join("index.json");
    let mut index: HashMap<String, Vec<SavedSubtitleEntry>> = std::fs::read(&index_path)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default();
    let entries = index.entry(key).or_default();
    entries.retain(|entry| entry.file_name != file_name && entry.title != title);
    entries.push(SavedSubtitleEntry {
        title: title.to_owned(),
        file_name,
    });
    if let Ok(bytes) = serde_json::to_vec(&index) {
        let _ = std::fs::write(&index_path, bytes);
    }
    Ok(dest)
}

fn saved_user_subtitles_in_dir(
    root: &Path,
    source_id: &str,
    file_id: &str,
) -> Vec<(String, PathBuf)> {
    if source_id.is_empty() || file_id.is_empty() {
        return Vec::new();
    }
    let index_path = root.join("index.json");
    let Some(index): Option<HashMap<String, Vec<SavedSubtitleEntry>>> = std::fs::read(&index_path)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
    else {
        return Vec::new();
    };
    let key = media_catalog_key(source_id, file_id);
    index
        .get(&key)
        .into_iter()
        .flatten()
        .filter_map(|entry| {
            let path = root.join(&entry.file_name);
            path.is_file().then_some((entry.title.clone(), path))
        })
        .collect()
}

pub(crate) fn saved_user_subtitles(
    app: &tauri::AppHandle,
    source_id: &str,
    file_id: &str,
) -> Vec<(String, PathBuf)> {
    let Some(root) = catalog_dir(app) else {
        return Vec::new();
    };
    saved_user_subtitles_in_dir(&root, source_id, file_id)
}

#[tauri::command]
pub async fn player_choose_subtitle(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    session_id: String,
    timeline_revision: Option<u64>,
) -> Result<bool, AppError> {
    if window.label() != "player" {
        return Err(AppError::new("SUBTITLE_OWNER", "不是播放窗口", false));
    }
    let player = app.state::<Backend>().player.clone();
    let target = player.capture_timeline(session_id, timeline_revision)?;
    let identity = player.current_media_identity();
    let picker = app.clone();
    let chosen = tauri::async_runtime::spawn_blocking(move || {
        picker
            .dialog()
            .file()
            .add_filter("Subtitle", SUPPORTED_SUBTITLE_EXTENSIONS)
            .blocking_pick_file()
    })
    .await
    .map_err(|_| AppError::new("SUBTITLE_PICKER", "字幕选择失败", true))?;
    let Some(file) = chosen else { return Ok(false) };
    let path = file
        .into_path()
        .map_err(|_| AppError::new("SUBTITLE_PATH", "不是本地字幕文件", false))?
        .canonicalize()
        .map_err(AppError::io)?;
    path_valid(&path)?;
    let title = path
        .file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .into_owned();
    let final_path = if let (Some((source_id, file_id)), Some(root)) = (identity, catalog_dir(&app)) {
        let ext = resolved_subtitle_ext(&title, None);
        if let Ok(bytes) = std::fs::read(&path) {
            persist_user_subtitle_in_dir(&root, &source_id, &file_id, &title, &ext, &bytes)
                .unwrap_or(path)
        } else {
            path
        }
    } else {
        path
    };
    tauri::async_runtime::spawn_blocking(move || player.add_subtitle(target, title, final_path))
        .await
        .map_err(|_| AppError::new("SUBTITLE_ADD", "字幕添加线程失败", true))??;
    Ok(true)
}
#[tauri::command]
pub async fn player_subtitle_appearance(
    state: State<'_, Backend>,
    window: tauri::WebviewWindow,
    session_id: String,
    key: String,
    value: String,
) -> Result<(), AppError> {
    if window.label() != "player" {
        return Err(AppError::new("SUBTITLE_OWNER", "不是播放窗口", false));
    }
    let player = state.player.clone();
    tauri::async_runtime::spawn_blocking(move || player.subtitle_appearance(session_id, key, value))
        .await
        .map_err(|_| AppError::new("SUBTITLE_STYLE", "字幕设置线程失败", true))?
}
#[tauri::command]
pub async fn player_download_subtitle(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    session_id: String,
    url: String,
    name: String,
    timeline_revision: Option<u64>,
) -> Result<(), AppError> {
    use futures_util::StreamExt;
    if window.label() != "player" || name.len() > 2048 {
        return Err(AppError::new("SUBTITLE_OWNER", "字幕来源无效", false));
    }
    let parsed =
        url::Url::parse(&url).map_err(|_| AppError::new("SUBTITLE_URL", "字幕地址无效", false))?;
    if parsed.scheme() != "https" || !parsed.username().is_empty() || parsed.password().is_some() {
        return Err(AppError::new("SUBTITLE_URL", "在线字幕仅支持HTTPS", false));
    }
    let player = app.state::<Backend>().player.clone();
    let target = player.capture_timeline(session_id, timeline_revision)?;
    let identity = player.current_media_identity();
    let ext = resolved_subtitle_ext(&name, Some(&parsed));
    let response = crate::network_proxy::client()?
        .get(parsed)
        .timeout(std::time::Duration::from_secs(30))
        .send()
        .await
        .map_err(|_| AppError::new("SUBTITLE_HTTP", "字幕下载失败", true))?;
    if !response.status().is_success() {
        return Err(AppError::new("SUBTITLE_HTTP", "字幕服务返回错误", true));
    }
    let mut data = vec![];
    let mut stream = response.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|_| AppError::new("SUBTITLE_HTTP", "字幕下载中断", true))?;
        if (data.len() + chunk.len()) as u64 > MAX_SUBTITLE_BYTES {
            return Err(AppError::new("SUBTITLE_LIMIT", "字幕超过32MB", false));
        }
        data.extend_from_slice(&chunk);
    }
    let trimmed_head = data
        .iter()
        .skip_while(|b| b.is_ascii_whitespace())
        .take(16)
        .map(|b| b.to_ascii_lowercase())
        .collect::<Vec<_>>();
    if data.is_empty() || trimmed_head.starts_with(b"<!doctype") || trimmed_head.starts_with(b"<html") {
        return Err(AppError::new("SUBTITLE_CONTENT", "下载内容不是字幕", false));
    }
    if let (Some((source_id, file_id)), Some(root)) = (identity, catalog_dir(&app)) {
        if let Ok(persisted) = persist_user_subtitle_in_dir(&root, &source_id, &file_id, &name, &ext, &data) {
            path_valid(&persisted)?;
            return tauri::async_runtime::spawn_blocking(move || player.add_subtitle(target, name, persisted))
                .await
                .unwrap_or_else(|_| Err(AppError::new("SUBTITLE_ADD", "字幕添加线程失败", true)));
        }
    }
    let directory = std::sync::Arc::new(
        tempfile::Builder::new()
            .prefix("boxplayer-subtitle-")
            .tempdir()
            .map_err(AppError::io)?,
    );
    let path = directory.path().join(format!("subtitle.{ext}"));
    std::fs::write(&path, data).map_err(AppError::io)?;
    path_valid(&path)?;
    let lease = crate::media_assets::temporary("player", path.clone(), directory)?;
    let result = tauri::async_runtime::spawn_blocking(move || player.add_subtitle(target, name, path))
        .await
        .unwrap_or_else(|_| Err(AppError::new("SUBTITLE_ADD", "字幕添加线程失败", true)));
    if result.is_err() {
        crate::media_assets::discard_temporary("player", &lease);
    }
    result
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_existing_bounded_subtitle_files_are_accepted() {
        let dir = tempfile::tempdir().unwrap();
        for ext in ["srt", "ASS", "vtt", "sup", "sub", "smi", "lrc", "ttml"] {
            let path = dir.path().join(format!("s.{ext}"));
            std::fs::write(&path, b"1\n00:00:00,000 --> 00:00:01,000\nfixture").unwrap();
            assert!(path_valid(&path).is_ok(), "expected {ext} to be accepted");
        }
        let wrong = dir.path().join("x.html");
        std::fs::write(&wrong, b"html").unwrap();
        assert!(path_valid(&wrong).is_err());
        assert!(path_valid(&dir.path().join("missing.ass")).is_err());
        assert_eq!(resolved_subtitle_ext("Track.ASS", None), "ass");
        assert_eq!(
            resolved_subtitle_ext("ReleaseNameNoExt", Some(&url::Url::parse("https://example.test/sub.vtt").unwrap())),
            "vtt"
        );
    }

    #[test]
    fn persisted_user_subtitles_are_restored_for_same_media() {
        let dir = tempfile::tempdir().unwrap();
        let saved = persist_user_subtitle_in_dir(
            dir.path(),
            "src_1",
            "file_42",
            "Chinese.ass",
            "ass",
            b"[Script Info]\nTitle: test",
        )
        .unwrap();
        assert!(saved.is_file());
        let restored = saved_user_subtitles_in_dir(dir.path(), "src_1", "file_42");
        assert_eq!(restored.len(), 1);
        assert_eq!(restored[0].0, "Chinese.ass");
        assert_eq!(restored[0].1, saved);
        assert!(saved_user_subtitles_in_dir(dir.path(), "src_1", "other").is_empty());
    }
}
