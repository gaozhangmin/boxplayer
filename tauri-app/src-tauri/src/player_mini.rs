use crate::settings::AppError;
use std::sync::{Mutex, OnceLock};
use tauri::Manager;
fn previous() -> &'static Mutex<Option<tauri::PhysicalSize<u32>>> {
    static VALUE: OnceLock<Mutex<Option<tauri::PhysicalSize<u32>>>> = OnceLock::new();
    VALUE.get_or_init(Default::default)
}
#[tauri::command]
pub fn player_mini(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    enabled: bool,
) -> Result<(), AppError> {
    if window.label() != "player" {
        return Err(AppError::new("PLAYER_MINI", "不是播放器窗口", false));
    }
    let mut old = previous()
        .lock()
        .map_err(|_| AppError::new("PLAYER_MINI", "小窗状态锁定失败", true))?;
    let _ = app;
    let error = |_| AppError::new("PLAYER_MINI", "无法调整播放器小窗", true);
    if enabled {
        if old.is_none() {
            *old = Some(window.inner_size().map_err(error)?)
        }
        window.set_fullscreen(false).map_err(error)?;
        window
            .set_min_size(Some(tauri::LogicalSize::new(320., 180.)))
            .map_err(error)?;
        window
            .set_size(tauri::LogicalSize::new(480., 270.))
            .map_err(error)?;
        window.set_always_on_top(true).map_err(error)?;
    } else {
        window.set_always_on_top(false).map_err(error)?;
        window
            .set_min_size(Some(tauri::LogicalSize::new(600., 440.)))
            .map_err(error)?;
        if let Some(size) = old.take() {
            window.set_size(size).map_err(error)?;
        }
    }
    Ok(())
}
pub fn reset() {
    if let Ok(mut value) = previous().lock() {
        *value = None;
    }
}
#[tauri::command]
pub fn player_always_on_top(window: tauri::WebviewWindow, enabled: bool) -> Result<(), AppError> {
    if window.label() != "player" {
        return Err(AppError::new("PLAYER_PIN", "不是播放器窗口", false));
    }
    window
        .set_always_on_top(enabled)
        .map_err(|_| AppError::new("PLAYER_PIN", "无法切换窗口置顶", true))
}
