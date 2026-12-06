use crate::{commands::Backend, settings::AppError};
use tauri::{Manager, State};
use tauri_plugin_dialog::DialogExt;
fn path_valid(path: &std::path::Path) -> Result<(), AppError> {
    let ext = path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if !matches!(ext.as_str(), "srt" | "ass" | "ssa" | "vtt")
        || !path.is_file()
        || std::fs::metadata(path).map_err(AppError::io)?.len() > 8 * 1024 * 1024
    {
        return Err(AppError::new(
            "SUBTITLE_FORMAT",
            "请选择8MB以内的SRT/ASS/SSA/VTT字幕",
            false,
        ));
    }
    Ok(())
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
    let picker = app.clone();
    let chosen = tauri::async_runtime::spawn_blocking(move || {
        picker
            .dialog()
            .file()
            .add_filter("Subtitle", &["srt", "ass", "ssa", "vtt"])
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
    tauri::async_runtime::spawn_blocking(move || player.add_subtitle(target, title, path))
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
    let directory = std::sync::Arc::new(
        tempfile::Builder::new()
            .prefix("boxplayer-subtitle-")
            .tempdir()
            .map_err(AppError::io)?,
    );
    let ext = std::path::Path::new(&name)
        .extension()
        .and_then(|v| v.to_str())
        .filter(|e| matches!(*e, "srt" | "ass" | "ssa" | "vtt"))
        .unwrap_or("srt");
    let path = directory.path().join(format!("subtitle.{ext}"));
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
        if data.len() + chunk.len() > 8 * 1024 * 1024 {
            return Err(AppError::new("SUBTITLE_LIMIT", "字幕超过8MB", false));
        }
        data.extend_from_slice(&chunk);
    }
    if data.is_empty() || data.starts_with(b"<!DOCTYPE") || data.starts_with(b"<html") {
        return Err(AppError::new("SUBTITLE_CONTENT", "下载内容不是字幕", false));
    }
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
        let path = dir.path().join("s.srt");
        std::fs::write(&path, b"1\n00:00:00,000 --> 00:00:01,000\nfixture").unwrap();
        assert!(path_valid(&path).is_ok());
        let wrong = dir.path().join("x.html");
        std::fs::write(&wrong, b"html").unwrap();
        assert!(path_valid(&wrong).is_err());
        assert!(path_valid(&dir.path().join("missing.ass")).is_err());
    }
}
