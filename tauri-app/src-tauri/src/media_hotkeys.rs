use crate::settings::AppError;
use serde::{Deserialize, Serialize};
use tauri::{Emitter, EventTarget};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};
#[derive(Deserialize)]
pub struct Binding {
    action: String,
    accelerator: String,
    #[serde(default)]
    enabled: bool,
}
#[derive(Serialize)]
pub struct Registration {
    registered: Vec<String>,
    failed: Vec<String>,
}
fn allowed(action: &str) -> bool {
    matches!(
        action,
        "toggle"
            | "prev"
            | "next"
            | "seekBack"
            | "seekForward"
            | "volUp"
            | "volDown"
            | "immersiveExit"
            | "fullscreen"
            | "desktopLyrics"
    )
}
fn owns_music_hotkeys(label: &str, detached: bool) -> bool {
    label == if detached { "music" } else { "main" }
}
#[tauri::command]
pub fn media_hotkeys_configure(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    bindings: Vec<Binding>,
) -> Result<Registration, AppError> {
    if !owns_music_hotkeys(window.label(), crate::media_windows::music_is_detached())
        || bindings.len() > 32
        || bindings
            .iter()
            .any(|b| !allowed(&b.action) || b.accelerator.len() > 128)
    {
        return Err(AppError::new("MUSIC_HOTKEY", "音乐快捷键配置无效", false));
    }
    let manager = app.global_shortcut();
    manager
        .unregister_all()
        .map_err(|_| AppError::new("MUSIC_HOTKEY", "无法释放原快捷键", true))?;
    let mut result = Registration {
        registered: vec![],
        failed: vec![],
    };
    let mut active: Vec<(String, String)> = bindings
        .into_iter()
        .filter(|b| b.enabled)
        .map(|b| (b.action, b.accelerator))
        .collect();
    active.extend([
        ("toggle".into(), "MediaPlayPause".into()),
        ("next".into(), "MediaTrackNext".into()),
        ("prev".into(), "MediaTrackPrevious".into()),
    ]);
    for (action, key) in active {
        let Ok(shortcut) = key.parse::<Shortcut>() else {
            result.failed.push(key);
            continue;
        };
        let selected = action.clone();
        if manager
            .on_shortcut(shortcut, move |app, _, event| {
                if event.state == ShortcutState::Pressed {
                    let owner = if crate::media_windows::music_is_detached() {
                        "music"
                    } else {
                        "main"
                    };
                    let _ = app.emit_to(
                        EventTarget::webview_window(owner),
                        "music:hotkey",
                        serde_json::json!({ "action": selected }),
                    );
                }
            })
            .is_ok()
        {
            result.registered.push(key)
        } else {
            result.failed.push(key)
        }
    }
    Ok(result)
}
pub fn clear(app: &tauri::AppHandle) {
    let _ = app.global_shortcut().unregister_all();
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_supported_music_actions_and_original_accelerators_are_accepted() {
        assert!(owns_music_hotkeys("main", false));
        assert!(owns_music_hotkeys("music", true));
        assert!(!owns_music_hotkeys("main", true));
        assert!(!owns_music_hotkeys("music", false));
        assert!(!owns_music_hotkeys("preview", false));
        assert!(allowed("fullscreen"));
        assert!(allowed("desktopLyrics"));
        assert!(!allowed("toggleDesktopInteraction"));
        assert!(!allowed("run"));
        for value in ["Control+Alt+Space", "Control+Alt+Left", "Control+Alt+F", "Control+Alt+L", "Super+L"] {
            assert!(value.parse::<Shortcut>().is_ok());
        }
    }
}
