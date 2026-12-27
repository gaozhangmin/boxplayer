use crate::settings::AppError;
use serde_json::Value;
use std::{
    collections::HashMap,
    sync::{Mutex, OnceLock, atomic::{AtomicBool, Ordering}},
};
use tauri::{Emitter, Manager};
// Serialize media-window IPC requests now that they run on the command pool.
// No UI callback, close handler or media_window_state acquires this lock.
static MEDIA_OPEN: Mutex<()> = Mutex::new(());
static MUSIC_DETACHED: AtomicBool = AtomicBool::new(false);
pub fn music_is_detached() -> bool { MUSIC_DETACHED.load(Ordering::SeqCst) }
pub fn music_closed(app: &tauri::AppHandle) -> bool {
    if !MUSIC_DETACHED.swap(false, Ordering::SeqCst) { return false; }
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.emit("main:media", serde_json::json!({"view":"musicLibrary","musicDetached":false}));
    }
    true
}
fn music_destination(source: &str, payload: &Value, detached: bool) -> Result<&'static str, AppError> {
    let mode = payload.get("windowMode").and_then(Value::as_str);
    if mode.is_some() && !matches!(source, "main" | "music") {
        return Err(AppError::new("MEDIA_WINDOW", "音乐窗口切换来源无效", false));
    }
    match mode {
        Some("detached") => Ok("music"),
        Some("embedded") => Ok("main"),
        Some("recall") if source == "main" => Ok("recall"),
        Some(_) => Err(AppError::new("MEDIA_WINDOW", "音乐窗口模式无效", false)),
        None => Ok(if detached { "music" } else { "main" }),
    }
}
fn payloads() -> &'static Mutex<HashMap<String, Value>> {
    static VALUES: OnceLock<Mutex<HashMap<String, Value>>> = OnceLock::new();
    VALUES.get_or_init(Default::default)
}
#[tauri::command]
pub fn media_window_state(window: tauri::WebviewWindow) -> Value {
    payloads()
        .lock()
        .ok()
        .and_then(|v| v.get(window.label()).cloned())
        .unwrap_or(Value::Null)
}
// Like window_open, this IPC entry point must dispatch off the UI thread on Windows.
// A direct Rust call to window_open does not run its command wrapper.
#[tauri::command(async)]
pub fn media_window_open(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    kind: String,
    payload: Value,
) -> Result<(), AppError> {
    if !matches!(
        window.label(),
        "main" | "sources" | "music" | "reader" | "preview"
    ) || !matches!(kind.as_str(), "music" | "reader" | "preview" | "lyrics")
    {
        return Err(AppError::new("MEDIA_WINDOW", "媒体窗口来源无效", false));
    }
    if payload.to_string().len() > 1024 * 1024 {
        return Err(AppError::new("MEDIA_WINDOW", "媒体窗口数据过大", false));
    }
    // Keep payload publication, creation/reuse and event ordering together.
    // emit() queues delivery; it does not await a frontend handler. Payload locks
    // remain scoped to their individual statements, never the window builder.
    let _open = MEDIA_OPEN.lock().map_err(|_| AppError::new("MEDIA_WINDOW", "媒体窗口锁定失败", true))?;
    if kind == "music" {
        let destination = music_destination(window.label(), &payload, MUSIC_DETACHED.load(Ordering::SeqCst))?;
        if destination == "recall" {
            let music = app.get_webview_window("music").ok_or_else(|| AppError::new("MEDIA_WINDOW", "独立播放器不可用", true))?;
            music.emit("media:music-return", ()).map_err(|_| AppError::new("MEDIA_WINDOW", "无法返回主窗口", true))?;
            return Ok(());
        }
        if destination == "music" {
            if payload.get("showOnly").and_then(Value::as_bool) != Some(true) {
                payloads().lock().map_err(|_| AppError::new("MEDIA_WINDOW", "媒体窗口锁定失败", true))?.insert(kind.clone(), payload.clone());
            }
            let previous=MUSIC_DETACHED.swap(true, Ordering::SeqCst);
            if let Err(error)=crate::window_open(app.clone(), kind.clone(), None) {
                MUSIC_DETACHED.store(previous, Ordering::SeqCst);
                return Err(error);
            }
            if payload.get("showOnly").and_then(Value::as_bool) != Some(true) {
                if let Some(target) = app.get_webview_window("music") { let _ = target.emit("media:view", payload); }
            }
            return Ok(());
        }
    }
    if kind == "music" || (kind == "reader" && payload.get("view").and_then(Value::as_str) == Some("bookLibrary"))
    {
        if let Some(main) = app.get_webview_window("main") {
            main.show()
                .map_err(|_| AppError::new("MEDIA_WINDOW", "无法显示主窗口", true))?;
            let _ = main.unminimize();
            let _ = main.set_focus();
            let previous=if kind=="music"{Some(MUSIC_DETACHED.swap(false,Ordering::SeqCst))}else{None};
            if main.emit("main:media", payload).is_err() {
                if let Some(previous)=previous{MUSIC_DETACHED.store(previous,Ordering::SeqCst);}
                return Err(AppError::new("MEDIA_WINDOW", "无法切换媒体页面", true));
            }
            if kind == "music" {
                MUSIC_DETACHED.store(false, Ordering::SeqCst);
                if window.label() == "music" { let _ = window.hide(); }
            }
            return Ok(());
        }
        return Err(AppError::new("MEDIA_WINDOW", "主窗口不可用", true));
    }
    payloads()
        .lock()
        .map_err(|_| AppError::new("MEDIA_WINDOW", "媒体窗口锁定失败", true))?
        .insert(kind.clone(), payload.clone());
    crate::window_open(app.clone(), kind.clone(), None)?;
    if let Some(target) = app.get_webview_window(&kind) {
        let _ = target.emit("media:view", payload);
    }
    Ok(())
}
#[tauri::command]
pub fn media_lyric_send(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    data: Value,
) -> Result<(), AppError> {
    if !matches!(window.label(), "main" | "music") || data.to_string().len() > 256 * 1024 {
        return Err(AppError::new("LYRIC_OWNER", "歌词来源无效", false));
    }
    payloads()
        .lock()
        .map_err(|_| AppError::new("LYRIC_OWNER", "歌词状态锁定失败", true))?
        .insert("lyrics".into(), data.clone());
    if let Some(target) = app.get_webview_window("lyrics") {
        if let Some(value) = data.get("clickThrough").and_then(Value::as_bool) {
            let _ = target.set_ignore_cursor_events(value);
        }
        let _ = target.emit("media:lyric", data);
    }
    Ok(())
}

#[tauri::command]
pub fn media_lyrics_close(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> Result<(), AppError> {
    if !matches!(window.label(), "main" | "music" | "lyrics") {
        return Err(AppError::new("LYRIC_OWNER", "歌词窗口来源无效", false));
    }
    if let Some(lyrics) = app.get_webview_window("lyrics") {
        lyrics
            .close()
            .map_err(|_| AppError::new("LYRIC_WINDOW", "无法关闭歌词窗口", true))?;
    }
    Ok(())
}

#[cfg(test)]
mod music_window_tests {
 use super::*;
 #[test]
 fn music_routes_are_explicit_and_other_media_sources_cannot_change_window_mode() {
  use serde_json::json;
  assert_eq!(music_destination("main",&json!({}),false).unwrap(),"main");
  assert_eq!(music_destination("sources",&json!({}),true).unwrap(),"music");
  assert_eq!(music_destination("main",&json!({"windowMode":"detached"}),false).unwrap(),"music");
  assert_eq!(music_destination("music",&json!({"windowMode":"embedded"}),true).unwrap(),"main");
  assert_eq!(music_destination("main",&json!({"windowMode":"recall"}),true).unwrap(),"recall");
  for source in ["sources","reader","preview"] { assert!(music_destination(source,&json!({"windowMode":"detached"}),false).is_err()); }
  assert!(music_destination("music",&json!({"windowMode":"recall"}),true).is_err());
  assert!(music_destination("main",&json!({"windowMode":"invalid"}),false).is_err());
 }
}
