mod accounts;
mod app_update;
mod app_icon;
mod favorite_handoff;
mod agent;
mod transfer_entry;
mod transfer;
mod alipan;
mod alist_auth;
mod aliyun_web;
mod ali_text_protocol;
mod ali_text;
mod guangya_text;
mod baidu;
mod boxplayer_account;
pub mod account_sync;
mod catalog;
mod artwork_cache;
mod file_artwork;
mod catalog_migration;
mod boxplayer;
mod boxplayer_runtime;
mod trakt;
mod cloud139;
mod cloud139_web;
mod cloud189;
mod commands;
mod cookie_sessions;
mod drive115;
mod gateway;
mod media_store;
mod media_assets;
mod music_audio;
mod local_music_files;
mod media_http;
mod intelligence_http;
mod ai_gateway;
mod ai_cloud;
mod ai_vercel;
mod ai_auth;
mod copilot_auth;
mod codex_auth;
mod acquisition_effects;
#[path="cc_gateway/mod.rs"]
mod proxy;
#[path="cc_gateway/provider_types.rs"]
mod provider;
mod intelligence_store;
mod intelligence_reedy;
mod document_reading;
mod pdf_tools;
mod reedy_db;
mod media_windows;
mod media_hotkeys;
mod office_preview;
mod subtitle_tools;
mod web_preview;
mod player_mini;
mod player_window_drag;
mod guangya;
mod hls;
mod network_diagnostics;
mod network_proxy;
mod network_share;
mod oauth;
mod oauth_route;
mod open_requests;
mod community_segments;
mod video_notes;
mod video_playlist;
mod pikpak;
mod player;
mod playback_diagnostics;
mod usage;
mod plex_auth;
mod server_endpoints;
mod prepared_media;
mod provider_config;
mod quark;
mod server_playback;
mod settings;
mod speed_test;
mod storage;
mod file_manager;
mod local_identity;
mod local_journal;
mod remote_identity;
mod vault;
use open_requests::{OpenInbox, OpenRequest};

use serde::Serialize;
use settings::{AppError, Settings, SettingsPatch, SettingsStore, Theme};
use std::{path::PathBuf, sync::Mutex};
use tauri::{Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_autostart::ManagerExt as AutostartExt;
use tauri_plugin_deep_link::DeepLinkExt;
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

struct ShellState {
    store: Mutex<SettingsStore>,
    data_dir: PathBuf,
    pending: Mutex<OpenInbox>,
    settings_window: Mutex<SettingsWindowNavigation>,
}

#[derive(Default)]
struct SettingsWindowNavigation {
    generation: u32,
    listening: bool,
    pending_panel: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RuntimeInfo {
    schema_version: u32,
    platform: &'static str,
    data_directory: String,
    version: &'static str,
    pending_open: Vec<OpenRequest>,
}
fn poisoned() -> AppError {
    AppError::new("STATE_LOCK", "Application state is unavailable", true)
}
fn platform_error(message: &'static str) -> AppError {
    AppError::new("PLATFORM_ERROR", message, true)
}
fn show_main(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
        log::info!("Main window restored");
    }
}
fn theme(value: Theme) -> Option<tauri::Theme> {
    match value {
        Theme::System => None,
        Theme::Light => Some(tauri::Theme::Light),
        Theme::Dark => Some(tauri::Theme::Dark),
    }
}
fn accept_open(app: &tauri::AppHandle, values: impl IntoIterator<Item = String>) {
    let Some(state) = app.try_state::<ShellState>() else {
        return;
    };
    let public_values = values.into_iter().filter_map(|value| {
        if oauth::accept_custom_callback(&value){show_main(app);return None}
        let trakt_callback = url::Url::parse(&value).ok().is_some_and(|url| trakt::is_web_callback(&url) || (url.scheme()=="boxplayer" && url.host_str()==Some("trakt")));
        if trakt_callback {
            // Authorization callbacks stay native even if malformed or no login is pending.
            let handle=app.clone();
            tauri::async_runtime::spawn(async move { if let Some(trakt)=handle.try_state::<trakt::Trakt>() { let _=trakt.callback(&value).await; } });
            None
        } else { Some(value) }
    }).collect::<Vec<_>>();
    let incoming = match state.pending.lock() {
        Ok(mut inbox) => inbox.push(public_values, std::time::Instant::now()),
        Err(_) => {
            log::error!("Open request queue is unavailable");
            return;
        }
    };
    if incoming.is_empty() {
        return;
    }
    // Never log callback URLs or file paths (OAuth payloads may contain secrets).
    log::info!("Received {} open request(s)", incoming.len());
    let _ = app.emit("shell:open", &incoming);
    show_main(app);
}
#[tauri::command]
fn settings_get(state: State<'_, ShellState>) -> Result<Settings, AppError> {
    Ok(state.store.lock().map_err(|_| poisoned())?.current.clone())
}
#[tauri::command]
async fn settings_update(
    app: tauri::AppHandle,
    expected_revision: u64,
    patch: SettingsPatch,
) -> Result<Settings, AppError> {
    if patch.app_icon.is_some_and(settings::AppIcon::requires_pro) {
        let backend = app.state::<commands::Backend>();
        if !boxplayer_account::can_select_pro_app_icon(&backend.gateway, &backend.accounts).await? {
            return Err(AppError::new(
                "APP_ICON_PRO_REQUIRED",
                "This icon requires BoxPlayer Pro for desktop",
                false,
            ));
        }
    }
    let (sender, receiver) = tokio::sync::oneshot::channel();
    let handle = app.clone();
    app.run_on_main_thread(move || {
        let _ = sender.send(commit_settings(&handle, expected_revision, patch));
    })
    .map_err(|_| platform_error("Unable to schedule settings update"))?;
    receiver.await.map_err(|_| platform_error("Unable to finish settings update"))?
}

fn commit_settings(
    app: &tauri::AppHandle,
    expected_revision: u64,
    patch: SettingsPatch,
) -> Result<Settings, AppError> {
    let state = app.state::<ShellState>();
    let mut store = state.store.lock().map_err(|_| poisoned())?;
    let next = store.prepare(expected_revision, patch)?;
    let icons = (next.app_icon != store.current.app_icon)
        .then(|| -> Result<_, AppError> {
            Ok((
                app_icon::PreparedIcon::new(next.app_icon)?,
                app_icon::PreparedIcon::new(store.current.app_icon)?,
            ))
        })
        .transpose()?;
    let previous_autostart = store.current.launch_at_login;
    let changed_autostart = next.launch_at_login != previous_autostart;
    if changed_autostart {
        let launcher = app.autolaunch();
        let result = if next.launch_at_login {
            launcher.enable()
        } else {
            launcher.disable()
        };
        result.map_err(|_| platform_error("Unable to change launch-at-login registration"))?;
    }
    let saved = (|| {
        if let Some((icon, _)) = &icons {
            icon.apply(app)?;
        }
        store.commit(next)
    })();
    let saved = match saved {
        Ok(saved) => saved,
        Err(error) => {
            if let Some((_, previous)) = &icons {
                if let Err(rollback) = previous.apply(app) {
                    log::warn!("Unable to restore the previous app icon: {}", rollback.code);
                }
            }
            if changed_autostart {
                let rollback = if previous_autostart {
                    app.autolaunch().enable()
                } else {
                    app.autolaunch().disable()
                };
                if rollback.is_err() {
                    log::error!("Failed to restore launch-at-login registration after settings save failure");
                }
            }
            return Err(error);
        }
    };
    network_proxy::configure(saved.proxy.clone());
    for window in app.webview_windows().values() {
        if let Err(error) = window.set_theme(theme(saved.theme)) {
            log::warn!("Window theme update failed: {error}");
        }
    }
    // Emit while serialized by the settings lock so revisions are delivered in order.
    if let Err(error) = app.emit("settings:changed", &saved) {
        log::warn!("Settings event delivery failed: {error}");
    }
    Ok(saved)
}
#[cfg(target_os = "macos")]
fn platform_system_fonts() -> Vec<String> {
    use core::ffi::c_void;
    use std::ffi::CStr;
    #[link(name = "CoreText", kind = "framework")]
    extern "C" {
        fn CTFontManagerCopyAvailableFontFamilyNames() -> *const c_void;
    }
    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        fn CFArrayGetCount(array: *const c_void) -> isize;
        fn CFArrayGetValueAtIndex(array: *const c_void, idx: isize) -> *const c_void;
        fn CFStringGetCString(
            string: *const c_void,
            buffer: *mut std::ffi::c_char,
            buffer_size: isize,
            encoding: u32,
        ) -> u8;
        fn CFRelease(cf: *const c_void);
    }
    const K_CF_STRING_ENCODING_UTF8: u32 = 0x0800_0100;
    let mut fonts = std::collections::BTreeSet::new();
    unsafe {
        let array = CTFontManagerCopyAvailableFontFamilyNames();
        if !array.is_null() {
            let count = CFArrayGetCount(array);
            let mut buf = [0 as std::ffi::c_char; 256];
            for idx in 0..count {
                let item = CFArrayGetValueAtIndex(array, idx);
                if !item.is_null()
                    && CFStringGetCString(
                        item,
                        buf.as_mut_ptr(),
                        buf.len() as isize,
                        K_CF_STRING_ENCODING_UTF8,
                    ) != 0
                {
                    if let Ok(name) = CStr::from_ptr(buf.as_ptr()).to_str() {
                        let trimmed = name.trim();
                        if !trimmed.is_empty()
                            && !trimmed.starts_with('.')
                            && trimmed.len() <= 128
                            && !trimmed.chars().any(char::is_control)
                        {
                            fonts.insert(trimmed.to_string());
                        }
                    }
                }
            }
            CFRelease(array);
        }
    }
    fonts.into_iter().collect()
}

#[cfg(target_os = "linux")]
fn platform_system_fonts() -> Vec<String> {
    let mut fonts = std::collections::BTreeSet::new();
    if let Ok(output) = std::process::Command::new("fc-list")
        .args([":", "family"])
        .output()
    {
        if output.status.success() {
            for line in String::from_utf8_lossy(&output.stdout).lines() {
                for part in line.split(',') {
                    let trimmed = part.trim();
                    if !trimmed.is_empty()
                        && !trimmed.starts_with('.')
                        && trimmed.len() <= 128
                        && !trimmed.chars().any(char::is_control)
                    {
                        fonts.insert(trimmed.to_string());
                    }
                }
            }
        }
    }
    fonts.into_iter().collect()
}

#[cfg(not(any(target_os = "macos", target_os = "linux")))]
fn platform_system_fonts() -> Vec<String> {
    Vec::new()
}

#[tauri::command]
fn system_fonts() -> Vec<String> {
    platform_system_fonts()
}

#[tauri::command]
fn runtime_info(state: State<'_, ShellState>) -> Result<RuntimeInfo, AppError> {
    let pending_open = state
        .pending
        .lock()
        .map_err(|_| poisoned())?
        .pending
        .clone();
    Ok(RuntimeInfo {
        schema_version: 1,
        platform: std::env::consts::OS,
        data_directory: state.data_dir.to_string_lossy().into_owned(),
        version: env!("CARGO_PKG_VERSION"),
        pending_open,
    })
}

#[tauri::command]
fn take_open_requests(window: tauri::WebviewWindow, state: State<'_, ShellState>) -> Result<Vec<OpenRequest>, AppError> {
    if window.label() != "main" {
        return Err(AppError::new("WINDOW_NOT_ALLOWED", "此窗口不能领取打开请求", false));
    }
    let mut inbox = state.pending.lock().map_err(|_| poisoned())?;
    Ok(inbox.take_pending())
}
// Creating a WebView2 window from the IPC thread can deadlock on Windows.
#[tauri::command(async)]
fn window_open(app: tauri::AppHandle, kind: String, view: Option<String>) -> Result<(), AppError> {
    if view.as_deref().is_some_and(|v| {
        !((kind == "sources" && matches!(v, "shares" | "transfers"))
            || (kind == "settings"
                && matches!(v, "providers" | "add-provider" | "ai" | "general" | "about" | "account")))
    }) {
        return Err(AppError::new("WINDOW_INVALID", "Unknown source window view", false));
    }
    let (title, file, width, height) = match kind.as_str() {
        "settings" => ("BoxPlayer · Settings", "settings.html", 1040.0, 780.0),
        "sources" => ("BoxPlayer · Sources", "sources.html", 1040.0, 760.0),
        "player" => ("BoxPlayer · Player", "player.html", 960.0, 600.0),
        "music" => ("BoxPlayer · Music", "media.html", 1160.0, 780.0),
        "reader" => ("BoxPlayer · Reader", "media.html", 1040.0, 780.0),
        "preview" => ("BoxPlayer · Preview", "media.html", 1000.0, 760.0),
        "lyrics" => ("BoxPlayer · Lyrics", "media.html", 720.0, 180.0),
        _ => return Err(AppError::new("WINDOW_INVALID", "Unknown window", false)),
    };
    let state = app.state::<ShellState>();
    // Serialize settings creation and panel delivery on the command workers.
    let mut settings_window = if kind == "settings" {
        Some(state.settings_window.lock().map_err(|_| poisoned())?)
    } else {
        None
    };
    if let Some(window) = app.get_webview_window(&kind) {
        if let Some(view) = view.as_deref() {
            if let Some(navigation) = &mut settings_window {
                if navigation.listening {
                    emit_settings_panel(&window, view)?;
                } else {
                    navigation.pending_panel = Some(view.to_owned());
                }
            } else {
                window.emit("sources:view", view)
                    .map_err(|_| platform_error("Unable to switch source view"))?;
            }
        }
        window
            .show()
            .map_err(|_| platform_error("Unable to show window"))?;
        let _ = window.unminimize();
        return window
            .set_focus()
            .map_err(|_| platform_error("Unable to focus window"));
    }
    let selected_theme = state.store.lock().map_err(|_| poisoned())?.current.theme;
    let file = if kind == "sources" {
        format!("{file}?view={}", view.as_deref().unwrap_or("shares"))
    } else if let Some(navigation) = &mut settings_window {
        let generation = navigation.generation.wrapping_add(1);
        **navigation = SettingsWindowNavigation {
            generation,
            ..Default::default()
        };
        if let Some(panel) = view.as_deref() {
            format!("{file}?generation={generation}&panel={panel}")
        } else {
            format!("{file}?generation={generation}")
        }
    } else {
        file.to_owned()
    };
    let builder = WebviewWindowBuilder::new(&app, &kind, WebviewUrl::App(file.into()))
        .title(title)
        .inner_size(width, height)
        .min_inner_size(if kind=="lyrics"{320.0}else if matches!(kind.as_str(),"settings"|"sources"){760.0}else{600.0}, if kind=="lyrics"{100.0}else if matches!(kind.as_str(),"settings"|"sources"){540.0}else{440.0})
        .theme(theme(selected_theme))
        .transparent(kind == "player"||kind=="lyrics")
        .always_on_top(kind=="lyrics")
        .decorations(kind!="lyrics");
    #[cfg(target_os = "macos")]
    let builder = builder.title_bar_style(tauri::TitleBarStyle::Overlay).hidden_title(true);
    #[cfg(target_os = "windows")]
    let builder = builder.decorations(false);
    builder
        .build()
        .map_err(|_| platform_error("Unable to create window"))?;
    Ok(())
}
fn emit_settings_panel(window: &tauri::WebviewWindow, panel: &str) -> Result<(), AppError> {
    window.emit_to(window.label(), "settings:panel", panel)
        .map_err(|_| platform_error("Unable to switch settings panel"))
}

#[tauri::command(async)]
fn settings_window_ready(
    window: tauri::WebviewWindow,
    state: State<'_, ShellState>,
    generation: u32,
) -> Result<(), AppError> {
    if window.label() != "settings" {
        return Err(AppError::new("WINDOW_NOT_ALLOWED", "此窗口不能领取设置页签", false));
    }
    let mut navigation = state.settings_window.lock().map_err(|_| poisoned())?;
    if navigation.generation == generation {
        if let Some(panel) = &navigation.pending_panel {
            emit_settings_panel(&window, panel)?;
        }
        navigation.pending_panel = None;
        navigation.listening = true;
    }
    Ok(())
}

#[tauri::command]
async fn choose_file(app: tauri::AppHandle) -> Result<Option<String>, AppError> {
    let selected =
        tauri::async_runtime::spawn_blocking(move || app.dialog().file().blocking_pick_file())
            .await
            .map_err(|_| platform_error("File dialog failed"))?;
    selected
        .map(|file| {
            file.into_path()
                .map(|path| path.to_string_lossy().into_owned())
                .map_err(|_| platform_error("Selected file is not a local path"))
        })
        .transpose()
}
#[tauri::command]
fn reveal_data_directory(
    app: tauri::AppHandle,
    state: State<'_, ShellState>,
) -> Result<(), AppError> {
    app.opener()
        .open_path(state.data_dir.to_string_lossy().into_owned(), None::<&str>)
        .map_err(|_| platform_error("Unable to open data directory"))
}
#[tauri::command]
async fn app_check_update(
    app: tauri::AppHandle,
    backend: State<'_, commands::Backend>,
    pending: State<'_, app_update::PendingUpdate>,
) -> Result<app_update::AppUpdateInfo, AppError> {
    app_update::check_for_update(&app, &backend.gateway, &pending).await
}
#[tauri::command]
async fn app_install_update(
    app: tauri::AppHandle,
    pending: State<'_, app_update::PendingUpdate>,
) -> Result<(), AppError> {
    app_update::install_pending_update(&app, &pending).await
}
#[tauri::command]
fn open_website(app: tauri::AppHandle, target: String, attempt: Option<String>) -> Result<(), AppError> {
    let attempt = attempt.and_then(|id| uuid::Uuid::parse_str(&id).ok());
    let url = match target.as_str() {
        "desktop-pro" | "pro" if attempt.is_some() => format!(
            "{}/pricing/?source=boxplayer-desktop&funnel_attempt={}#{}",
            provider_config::site_url()?, attempt.unwrap(), target
        ),
        "help" => format!("{}/guides/", provider_config::site_url()?),
        "feedback" => format!("{}/support/", provider_config::site_url()?),
        "download" => format!("{}/download/", provider_config::site_url()?),
        "releases" => "https://github.com/gaozhangmin/boxplayer/releases/latest".to_string(),
        "github" => "https://github.com/gaozhangmin/boxplayer".to_string(),
        "website" => provider_config::site_url()?,
        "changelog" => format!("{}/changelog/", provider_config::site_url()?),
        "changelog-en" => format!("{}/en/changelog/", provider_config::site_url()?),
        "desktop-pro" => format!("{}/pricing/#desktop-pro", provider_config::site_url()?),
        "pro" => format!(
            "{}/login?next=%2Fpricing%2F&source=boxplayer-desktop",
            provider_config::site_url()?
        ),
        _ => return Err(AppError::new("URL_INVALID", "Unknown website", false)),
    };
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|_| platform_error("Unable to open browser"))
}
fn shell_menu(app: &tauri::AppHandle) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
    Menu::with_items(
        app,
        &[
            &MenuItem::with_id(app, "show", "Show BoxPlayer", true, None::<&str>)?,
            &MenuItem::with_id(app, "settings", "Settings…", true, None::<&str>)?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, "quit", "Quit BoxPlayer", true, None::<&str>)?,
        ],
    )
}
#[tauri::command]
async fn show_context_menu(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    x: f64,
    y: f64,
) -> Result<(), AppError> {
    if !x.is_finite() || !y.is_finite() || x < 0.0 || y < 0.0 {
        return Err(AppError::new(
            "POSITION_INVALID",
            "Invalid menu position",
            false,
        ));
    }
    tauri::async_runtime::spawn_blocking(move || {
        let menu = shell_menu(&app).map_err(|_| platform_error("Unable to create context menu"))?;
        window
            .popup_menu_at(&menu, tauri::LogicalPosition::new(x, y))
            .map_err(|_| platform_error("Unable to show context menu"))
    })
    .await
    .map_err(|_| platform_error("Unable to show context menu"))?
}

fn handle_menu(app: &tauri::AppHandle, id: &str) {
    match id {
        "show" => show_main(app),
        "settings" => {
            let app = app.clone();
            tauri::async_runtime::spawn_blocking(move || {
                if let Err(error) = window_open(app, "settings".into(), None) {
                    log::warn!("Unable to open settings from the menu: {error:?}");
                }
            });
        }
        "quit" => app.exit(0),
        _ => {}
    }
}
pub fn run() {
    player::configure_vulkan();
    let builder = media_assets::register(artwork_cache::register(tauri::Builder::default()))
        .plugin(tauri_plugin_single_instance::init(|app, args, _| {
            accept_open(app, args.into_iter().skip(1));
            show_main(app);
        }))
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--autostart"]),
        ))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(app_update::PendingUpdate::default())
        .invoke_handler(tauri::generate_handler![
            web_preview::web_preview_open,
            playback_diagnostics::playback_diagnostics_settings,
            playback_diagnostics::playback_diagnostics_set_enabled,
            network_diagnostics::report_network_diagnostic,
            player_mini::player_mini,
            player_mini::player_always_on_top,
            subtitle_tools::player_choose_subtitle,
            subtitle_tools::player_subtitle_appearance,
            subtitle_tools::player_download_subtitle,
            player::subtitle_translate::player_translate_subtitle,
            player::subtitle_translate::player_set_subtitle_translation_mode,
            player::subtitle_translate::player_cancel_subtitle_translation,
            player::subtitle_translate::player_clear_subtitle_translation,
            player::subtitle_translate::player_subtitle_ai_status,
            pdf_tools::pdf_tools_capability,
            pdf_tools::pdf_tools_choose,
            pdf_tools::pdf_tools_prepare,
            pdf_tools::pdf_tools_forget,
            pdf_tools::pdf_tools_convert,
            pdf_tools::pdf_tools_cancel,
            pdf_tools::pdf_tools_export,
            office_preview::office_preview_capability,
            office_preview::office_convert,
            media_hotkeys::media_hotkeys_configure,
            media_windows::media_lyrics_close,
            media_windows::media_window_open,
            media_windows::media_window_state,
            media_windows::media_lyric_send,
            music_audio::music_audio_load,
            music_audio::music_audio_capability,
            music_audio::music_audio_validate_source,
            music_audio::music_audio_control,
            music_audio::music_audio_status,
            music_audio::music_audio_spectrum,
            intelligence_reedy::intelligence_reedy,
            intelligence_store::intelligence_value,
            intelligence_store::intelligence_config,
            intelligence_http::intelligence_fetch,
            intelligence_http::intelligence_fetch_cancel,
            intelligence_http::intelligence_probe,
            ai_auth::intelligence_auth,
            media_http::media_fetch,
            media_http::media_fetch_cancel,
            media_assets::media_public_prepare,
            media_assets::media_prepare,
            media_assets::media_choose_audio,
            media_assets::media_restore_audio,
            media_assets::media_choose_books,
            media_assets::media_release,
            media_store::media_library_load,
            media_store::media_library_save,
            media_store::media_library_upsert_batch,
            boxplayer::boxplayer_request,
            agent::commands::agent_session_list,
            agent::commands::agent_session_create,
            agent::commands::agent_session_archive,
            agent::commands::agent_session_update_context,
            agent::commands::agent_session_detail,
            agent::commands::agent_run_begin,
            agent::commands::agent_run_append_message,
            agent::commands::agent_run_finish,
            agent::commands::agent_run_cancel,
            agent::commands::agent_issue_handles,
            agent::commands::agent_hygiene_hash_handles,
            agent::commands::agent_resolve_handle,
            agent::commands::agent_wrap_untrusted,
            agent::commands::agent_plan_preview_validate,
            agent::share_import::agent_share_import_inspect,
            agent::share_import::agent_share_import_propose,
            agent::commands::agent_plan_create,
            agent::commands::agent_plan_execute,
            agent::commands::agent_plan_reconcile,
            agent::commands::agent_plan_undo,
            agent::commands::agent_active_summary,
            agent::commands::agent_handoff,
            agent::commands::agent_recipe_list,
            agent::commands::agent_recipe_upsert,
            agent::commands::agent_recipe_delete,
            agent::commands::agent_schedule_list,
            agent::commands::agent_schedule_upsert,
            agent::commands::agent_schedule_delete,
            agent::commands::agent_schedule_trigger_now,
            agent::commands::agent_index_upsert,
            agent::commands::agent_index_replace_folder,
            agent::commands::agent_index_search,
            agent::commands::agent_index_stats,
            agent::commands::agent_index_clear_source,
            agent::commands::agent_relay_create,
            agent::commands::agent_relay_list,
            agent::commands::agent_relay_step,
            agent::commands::agent_relay_pause,
            agent::commands::agent_relay_resume,
            agent::commands::agent_relay_cancel,
            agent::commands::agent_mcp_status,
            agent::commands::agent_mcp_set_enabled,
            agent::commands::agent_mcp_rotate_token,
            settings_get,
            community_segments::community_segment_lookup,
            community_segments::catalog_community_segment_lookup,
            network_proxy::network_proxy_test,
            settings_update,
            system_fonts,
            runtime_info,
            take_open_requests,
            window_open,
            settings_window_ready,
            player_window_drag::player_start_window_drag,
            choose_file,
            transfer_entry::choose_transfer_paths,
            transfer::runtime::transfer_snapshot,
            transfer::runtime::transfer_snapshot_if_changed,
            transfer::runtime::transfer_downloads_snapshot,
            transfer::runtime::transfer_upload_create,
            transfer::runtime::transfer_upload_command,
            transfer::runtime::transfer_upload_open,
            transfer::runtime::transfer_destination_allowed,
            transfer::runtime::transfer_download_create,
            transfer::runtime::transfer_zip_create,
            transfer::runtime::transfer_command,
            transfer::runtime::transfer_configure,
            transfer::runtime::transfer_config,
            transfer::runtime::transfer_cancel_shutdown,
            transfer::runtime::transfer_open,
            transfer::runtime::transfer_remove_completed,
            reveal_data_directory,
            app_check_update,
            app_install_update,
            usage::usage_event,
            open_website,
            show_context_menu,
            commands::local_sources,
            commands::local_thumbnail,
            commands::local_video_preview,
            commands::source_artwork,
            commands::source_thumbnail,
            commands::server_artwork,
            commands::local_remove_source,
            commands::local_rename_source,
            commands::local_add_source,
            commands::local_choose_folder,
            commands::local_save_chosen_source,
            commands::local_cancel_folder,
            commands::local_list,
            commands::local_read_text,
            commands::local_cache_artwork,
            commands::network_share_read_text,
            commands::source_video_playlist_references,
            commands::local_video_playlist_entries,
            commands::remote_video_playlist_snapshot,
            commands::network_share_cache_artwork,
            commands::catalog_cache_artwork_bytes,
            commands::local_operations_recover,
            commands::remote_operations_pending,
            commands::remote_identity_commit,
            commands::remote_operation_ack,
            commands::local_operation_preferences,
            commands::local_operation_ack,
            commands::player_open_local,
            commands::player_open_file,
            commands::player_open_video_url,
            commands::player_open_saved_web_playlist,
            commands::player_open_remote,
            commands::player_open_source_queue,
            commands::player_direct_video_history,
            commands::player_open_catalog_queue,
            commands::player_state,
            commands::player_show_main,
            commands::player_control,
            video_notes::video_notes_list,
            video_notes::video_notes_capture_frame,
            video_notes::video_notes_add,
            video_notes::video_notes_update,
            video_notes::video_notes_delete,
            video_notes::video_notes_thumbnail,
            video_notes::video_notes_reveal_thumbnail,
            video_notes::video_notes_export_markdown,
            video_notes::video_notes_arm_seek,
            player::panel::player_panel_set,
            player::player_coreaudio_dolby,
            player::panel::player_panel_stats,
            player::panel::player_panel_add_track,
            player::quality::player_cloud_qualities,
            player::quality::player_set_cloud_quality,
            player::quality::player_set_server_track,
            commands::player_close,
            commands::accounts_list,
            commands::account_save,
            commands::account_remove,
            commands::account_update_metadata,
            commands::server_login,
            commands::oauth_login,
            commands::oauth_reopen,
            commands::auth_cancel,
            commands::drive115_begin,
            commands::drive115_poll,
            commands::drive115_cancel,
            commands::aliyun_login,
            commands::alipan_begin,
            commands::aliyun_begin,
            commands::alipan_renew,
            commands::alipan_poll,
            commands::alipan_cancel,
            commands::quark_begin,
            commands::boxplayer_begin,
            commands::boxplayer_poll,
            commands::boxplayer_cancel,
            commands::boxplayer_subscription,
            commands::boxplayer_browser,
            commands::account_sync_status,
            commands::account_sync_unlock,
            commands::account_sync_prepare_recovery,
            commands::account_sync_cancel_recovery,
            commands::account_sync_overwrite_cloud,
            commands::account_sync_overwrite_device,
            commands::account_sync_rollback_cloud,
            commands::auto_sign_date,
            commands::choose_cover_image,
            commands::source_download,
            commands::server_download_collection,
            commands::open_media_link,
            commands::catalog_load,
            trakt::trakt_status,
            trakt::trakt_web_start,
            trakt::trakt_account,
            trakt::trakt_connect_device_auth,
            trakt::trakt_poll,
            trakt::trakt_cancel,
            trakt::trakt_disconnect,
            trakt::trakt_settings,
            trakt::trakt_sync,
            trakt::trakt_playback_progress,
            trakt::trakt_open,
            trakt::trakt_public_rating,
            trakt::trakt_personal_ratings,
            commands::catalog_save,
            commands::catalog_scan_begin,
            favorite_handoff::favorite_handoff_request,
            favorite_handoff::favorite_handoff_claim,
            favorite_handoff::favorite_handoff_complete,
            commands::catalog_scan_commit,
            commands::catalog_scan_commit_batch,
            commands::catalog_scan_cancel,
            commands::catalog_metadata,
            commands::catalog_scrape_log,
            commands::quark_poll,
            commands::quark_cancel,
            commands::guangya_sms,
            commands::guangya_login,
            commands::guangya_cancel,
            commands::pikpak_login,
            commands::pikpak_create_share,
            commands::cloud139_web_login,
            commands::cloud189_begin,
            commands::cloud189_poll,
            commands::cloud189_cancel,
            commands::server_resolve,
            commands::server_bitrate_test,
            commands::server_speed_start,
            commands::server_speed_state,
            commands::server_speed_cancel,
            commands::resolve_protected_media,
            commands::pikpak_download_url,
            network_share::network_share_connect,
            network_share::network_share_connection_info,
            network_share::network_share_update_connection,
            network_share::network_share_list,
            network_share::network_share_resolve,
            commands::webdav_connection_info,
            commands::server_connection_info,
            commands::server_update_connection,
            commands::webdav_update_connection,
            commands::server_endpoints,
            commands::plex_login,
            commands::plex_save_resources,
            commands::plex_cancel_resources,
            commands::http_request,
            ali_text::ali_text_create,
            guangya_text::guangya_text_begin,
            guangya_text::guangya_text_step,
            guangya_text::guangya_text_close,
            ali_text::ali_text_cancel,
            commands::http_cancel,
            commands::media_refresh_complete,
            commands::media_refresh_pending,
            commands::media_subtitles_complete,
            commands::migration_export,
            commands::migration_import,
            commands::migration_inspect
        ])
        .on_menu_event(|app, event| handle_menu(app, event.id().as_ref()))
        .on_window_event(|window, event| {
            #[cfg(any(target_os = "linux", target_os = "windows"))]
            if window.label() == "player" {
                if let tauri::WindowEvent::Resized(size) = event {
                    window.state::<commands::Backend>().player.resize(size.width, size.height);
                }
            }
            if matches!(window.label(),"main"|"sources"){if let tauri::WindowEvent::DragDrop(tauri::DragDropEvent::Drop{paths,..})=event{if let Some(backend)=window.app_handle().try_state::<commands::Backend>(){for path in paths{backend.transfers.uploads.grant(path.clone());}}}}

            if let tauri::WindowEvent::Destroyed = event {oauth::close_browser_attempts(window.label());if matches!(window.label(),"main"|"settings"){let app=window.app_handle().clone();let owner=window.label().to_string();tauri::async_runtime::spawn(async move{if let Some(backend)=app.try_state::<commands::Backend>(){backend.ai_auth.close_owner(&owner).await;}});}pdf_tools::close(window.label());media_assets::close(window.app_handle(),window.label());if window.label()=="player"{player_mini::reset();}let stop_music=(window.label()=="music"&&media_windows::music_closed(window.app_handle()))||(window.label()=="main"&&!media_windows::music_is_detached());if stop_music{music_audio::stop();media_hotkeys::clear(window.app_handle());}}
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                oauth::close_browser_attempts(window.label());
                if window.label() == "player" {
                    api.prevent_close();
                    let app = window.app_handle().clone();
                    tauri::async_runtime::spawn(async move {
                        let _ = commands::player_close(app).await;
                    });
                }
                if window.label() == "main" {
                    if let Some(state) = window.app_handle().try_state::<ShellState>() {
                        if let Ok(store) = state.store.lock() {
                            let scanning = window.app_handle().try_state::<commands::Backend>()
                                .is_some_and(|backend| backend.catalog_scans.has_active_scan());
                            if store.current.close_to_tray || scanning {
                                api.prevent_close();
                                let _ = window.hide();
                                log::info!("Main window hidden to tray (scan active: {scanning})");
                            } else {
                                window.app_handle().exit(0);
                            }
                        }
                    }
                }
            }
        })
        .setup(|app| {
            let default_dir = app.path().app_data_dir()?;
            let directory = settings::resolve_data_dir(
                &default_dir,
                std::env::var_os("BOXPLAYER_DATA_DIR")
                    .or_else(|| std::env::var_os("BOXPLAYER_DEV_DATA_DIR"))
                    .map(PathBuf::from),
            )?;
            let store = SettingsStore::open(&directory)?;
            let diagnostics = playback_diagnostics::Diagnostics::open(
                directory.join("playback-diagnostics.json"), app.package_info().version.to_string());
            let diagnostics_enabled = diagnostics.settings().enabled;
            let network_diagnostics = network_diagnostics::NetworkDiagnostics::new(
                diagnostics.clone(),
                app.package_info().version.to_string(),
            );
            app.manage(usage::Usage::open(directory.join("usage.json"), diagnostics_enabled));
            app.manage(diagnostics.clone());
            app.manage(network_diagnostics.clone());
            diagnostics.schedule();
            let saved = store.current.clone();
            network_proxy::configure(saved.proxy.clone());
            app.handle().plugin(
                tauri_plugin_log::Builder::new()
                    .level(log::LevelFilter::Info)
                    .targets([tauri_plugin_log::Target::new(
                        tauri_plugin_log::TargetKind::Folder {
                            path: directory.join("logs"),
                            file_name: Some("shell".into()),
                        },
                    )])
                    .build(),
            )?;
            app.manage(artwork_cache::ArtworkCache::new(directory.join("artwork-cache")));
            app.manage(local_music_files::LocalMusicFiles::new(directory.join("local-music-files.json")));
            app.manage(ShellState {
                store: Mutex::new(store),
                data_dir: directory,
                pending: Mutex::new(OpenInbox::default()),
                settings_window: Mutex::new(SettingsWindowNavigation::default()),
            });
            let backend = commands::Backend::new(
                app.handle().clone(),
                &app.state::<ShellState>().data_dir,
            )?;
            backend.gateway.attach_network_diagnostics(network_diagnostics.clone());
            app.manage(backend);
            let trakt_client = provider_config::client("trakt", String::new(), None).0;
            app.manage(trakt::Trakt::new(&app.state::<ShellState>().data_dir, app.state::<commands::Backend>().gateway.clone(), trakt_client)?);
            app.manage(boxplayer::BoxPlayer::new(&app.state::<ShellState>().data_dir)?);
            app.manage(agent::AgentState::open(&app.state::<ShellState>().data_dir)?);
            // Service polling belongs to the native app lifecycle, not a WebView.
            let acquisition_app=app.handle().clone();
            tauri::async_runtime::spawn(async move{
                loop{
                    tokio::time::sleep(std::time::Duration::from_secs(3)).await;
                    if acquisition_app.state::<commands::Backend>().exiting.load(std::sync::atomic::Ordering::SeqCst){break}
                    let _=acquisition_effects::poll(&acquisition_app).await;
                }
            });
            let schedule_app=app.handle().clone();
            tauri::async_runtime::spawn(async move{
                loop{
                    tokio::time::sleep(std::time::Duration::from_secs(30)).await;
                    if schedule_app.state::<commands::Backend>().exiting.load(std::sync::atomic::Ordering::SeqCst){break}
                    let _=agent::scheduler::poll(&schedule_app).await;
                }
            });
            // NA-P4.2: Advance active cross-drive relay jobs smoothly in background.
            let relay_app=app.handle().clone();
            tauri::async_runtime::spawn(async move{
                loop{
                    tokio::time::sleep(std::time::Duration::from_secs(5)).await;
                    if relay_app.state::<commands::Backend>().exiting.load(std::sync::atomic::Ordering::SeqCst){break}
                    let worker_app=relay_app.clone();
                    let rt=tokio::runtime::Handle::current();
                    if let Ok(Ok(updated))=tauri::async_runtime::spawn_blocking(move||{
                        let agent=worker_app.state::<agent::AgentState>();
                        let backend=worker_app.state::<commands::Backend>();
                        let driver=agent::relay::RealRelayDriver::new(&backend,rt);
                        agent::relay::step_active_relay_jobs(&agent.ledger,&driver)
                    }).await{
                        for job in updated{
                            let _=relay_app.emit_to("main","agent:relay-updated",&job);
                        }
                    }
                }
            });
            // NA-P4.3: Only start Local MCP Server when explicitly opted-in (default: OFF, zero ports bound).
            if saved.local_mcp_enabled{
                let mcp_app=app.handle().clone();
                let mcp_port=saved.local_mcp_port;
                tauri::async_runtime::spawn(async move{
                    let agent=mcp_app.state::<agent::AgentState>();
                    let sources=agent::mcp_server::make_app_sources_provider(mcp_app.clone());
                    let hook=agent::commands::build_mcp_approval_hook(mcp_app.clone());
                    if let Err(err)=agent.mcp.start(agent.ledger.clone(),mcp_port,sources,hook).await{
                        log::warn!("Local MCP server failed to start on startup: {}",err.message);
                    }
                });
            }
            let menu = shell_menu(app.handle())?;
            let icon = tauri::image::Image::from_bytes(include_bytes!("../icons/32x32.png"))?;
            tauri::tray::TrayIconBuilder::with_id("boxplayer")
                .icon(icon)
                .tooltip("BoxPlayer")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_tray_icon_event(|tray, event| {
                    if let tauri::tray::TrayIconEvent::Click {
                        button: tauri::tray::MouseButton::Left,
                        button_state: tauri::tray::MouseButtonState::Up,
                        ..
                    } = event
                    {
                        show_main(tray.app_handle());
                    }
                })
                .build(app)?;
            #[cfg(target_os = "macos")]
            app.set_menu(tauri::menu::Menu::default(app.handle())?)?;
            #[cfg(target_os = "windows")]
            app.deep_link().register_all()?;
            #[cfg(target_os = "linux")]
            if app.deep_link().register_all().is_err() {
                // Desktop integration is optional. On Linux xdg-mime can reject a
                // missing or invalid handler entry; keep the app and URL inbox usable.
                // Do not include local paths or callback values in diagnostics.
                log::warn!("Linux URL handler registration failed; BoxPlayer will continue. Browser sign-in callbacks may require repairing the system URL handler.");
            }
            let handle = app.handle().clone();
            app.deep_link().on_open_url(move |event| {
                accept_open(&handle, event.urls().into_iter().map(|url| url.to_string()));
            });
            if let Some(urls) = app.deep_link().get_current()? {
                accept_open(app.handle(), urls.into_iter().map(|url| url.to_string()));
            }
            accept_open(app.handle(), std::env::args().skip(1));
            let main = app
                .get_webview_window("main")
                .ok_or("Main window missing")?;
            main.set_theme(theme(saved.theme))?;
            if !saved.start_hidden || !std::env::args().any(|arg| arg == "--autostart") {
                main.show()?;
            } else {
                log::info!("Main window remains hidden on automatic startup");
            }
            // Resume jobs that were already queued. Interrupted running jobs are
            // recovered as paused by the stores and must not be retried implicitly.
            let startup_transfers = app.state::<commands::Backend>().transfers.clone();
            tauri::async_runtime::spawn(async move {
                if let Err(error) = startup_transfers.kick().await {
                    log::warn!("Queued transfers could not resume at startup: {}", error.code);
                }
            });
            log::info!("BoxPlayer {} started", env!("CARGO_PKG_VERSION"));
            Ok(())
        });
    builder
        .build(tauri::generate_context!())
        .expect("Unable to initialize BoxPlayer; check settings and logs")
        .run(|app, event| {
            if let tauri::RunEvent::ExitRequested { ref api, .. } = event {
                if let Some(state) = app.try_state::<commands::Backend>() {
                    if !state
                        .exiting
                        .swap(true, std::sync::atomic::Ordering::SeqCst)
                    {
                        api.prevent_exit();
                        let player = state.player.clone();
                        let app = app.clone();
                        tauri::async_runtime::spawn(async move {
                            if let Some(agent)=app.try_state::<agent::AgentState>() { agent.mcp.stop().await; }
                            if let Some(backend)=app.try_state::<commands::Backend>() {backend.transfers.shutdown().await;}
                            if let Some(boxplayer)=app.try_state::<boxplayer::BoxPlayer>() { boxplayer.stop().await; }
                            let _ =
                                tauri::async_runtime::spawn_blocking(move || player.stop()).await;
                            app.exit(0);
                        });
                    }
                }
            }
            match event {
                tauri::RunEvent::Ready => {
                    let state = app.state::<ShellState>();
                    let Ok(store) = state.store.lock() else {
                        return;
                    };
                    if !store.current.app_icon.is_default() {
                        if let Err(error) = app_icon::PreparedIcon::new(store.current.app_icon)
                            .and_then(|icon| icon.apply(app))
                        {
                            log::warn!("Unable to restore the app icon: {}", error.code);
                        }
                    }
                }
                #[cfg(target_os = "macos")]
                tauri::RunEvent::Reopen { .. } => show_main(app),
                #[cfg(target_os = "macos")]
                tauri::RunEvent::Opened { urls } => accept_open(
                    app,
                    urls.into_iter().filter_map(|url| {
                        if url.scheme() == "file" {
                            url.to_file_path()
                                .ok()
                                .map(|p| p.to_string_lossy().into_owned())
                        } else {
                            Some(url.to_string())
                        }
                    }),
                ),
                _ => {}
            }
            #[cfg(not(target_os = "macos"))]
            let _ = (app, event);
        });
}

#[cfg(test)]
mod system_fonts_tests {
    use super::*;

    #[test]
    fn system_fonts_returns_clean_family_names() {
        let fonts = platform_system_fonts();
        #[cfg(target_os = "macos")]
        assert!(!fonts.is_empty(), "macOS CoreText should list installed system font families");
        for name in &fonts {
            assert!(!name.is_empty());
            assert!(!name.starts_with('.'));
            assert!(name.len() <= 128);
            assert!(!name.chars().any(char::is_control));
        }
    }
}
