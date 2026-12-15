use super::{ffi::Mpv, PlaybackTarget, Snapshot};
use crate::{commands::Backend, settings::AppError};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use tauri::{Manager, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

const FREQUENCIES: [u32; 10] = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];

#[derive(Deserialize)]
#[serde(
    rename_all = "camelCase",
    tag = "kind",
    content = "value",
    deny_unknown_fields
)]
pub enum Setting {
    Speed(f64),
    VideoTrack(i64),
    Crop(String),
    Rotation(u16),
    HardwareDecode(bool),
    Deinterlace(bool),
    ToneMapping(bool),
    Equalizer([i8; 10]),
    SubtitleScale(f64),
    SubtitlePosition(f64),
    SubtitleVisibility([bool; 2]),
    PgsAspect(bool),
}

pub(super) enum Request {
    Set(Setting),
    AddTrack { path: PathBuf, audio: bool },
}

#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Captions {
    primary: String,
    secondary: String,
    secondary_id: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) primary_bilingual: Option<[String; 2]>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Chapter {
    start: f64,
    title: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PlaybackStats {
    pub video_bitrate: Option<f64>,
    pub video_fps: Option<f64>,
    pub hardware_decoder: Option<String>,
    pub output_dropped_frames: Option<u64>,
    pub decoder_dropped_frames: Option<u64>,
    pub av_sync_seconds: Option<f64>,
}

pub(super) fn playback_stats(mpv: &Mpv) -> PlaybackStats {
    let count = |key: &str| mpv.json(key).and_then(|value| value.as_u64());
    PlaybackStats {
        video_bitrate: mpv.number("video-bitrate").filter(|value| *value > 0.0),
        video_fps: mpv.number("container-fps").filter(|value| *value > 0.0),
        hardware_decoder: mpv.string("hwdec-current").filter(|value| !value.is_empty()),
        output_dropped_frames: count("frame-drop-count"),
        decoder_dropped_frames: count("decoder-frame-drop-count"),
        av_sync_seconds: mpv.number("avsync"),
    }
}

pub(super) fn chapters(mpv: &Mpv) -> Vec<Chapter> {
    let Some(serde_json::Value::Array(items)) = mpv.json("chapter-list") else {
        return vec![];
    };
    items
        .iter()
        .filter_map(|item| {
            let start = item["time"]
                .as_f64()
                .filter(|time| time.is_finite() && *time >= 0.0)?;
            Some(Chapter {
                start,
                title: item["title"].as_str().unwrap_or_default().to_owned(),
            })
        })
        .collect()
}

pub(super) fn captions(mpv: &Mpv, capture: bool) -> Captions {
    Captions {
        primary: if capture {
            mpv.string("sub-text").unwrap_or_default()
        } else {
            String::new()
        },
        secondary: if capture {
            mpv.string("secondary-sub-text").unwrap_or_default()
        } else {
            String::new()
        },
        secondary_id: mpv
            .number("secondary-sid")
            .map(|id| id as i64)
            .unwrap_or(-1),
        primary_bilingual: None,
    }
}

fn option_error() -> AppError {
    AppError::new("PLAYBACK_OPTION", "播放器设置值无效", false)
}

fn yes_no(enabled: bool) -> &'static str {
    if enabled {
        "yes"
    } else {
        "no"
    }
}

pub(super) fn apply(
    mpv: &mut Mpv,
    snapshot: &Snapshot,
    request: Request,
    capture: &mut bool,
) -> Result<(), AppError> {
    match request {
        Request::AddTrack { path, audio } => mpv.command(&[
            if audio { "audio-add" } else { "sub-add" },
            &path.to_string_lossy(),
            "select",
        ]),
        Request::Set(setting) => match setting {
            Setting::Speed(value) if (0.25..=10.0).contains(&value) => {
                super::dolby::require_pcm(mpv)?;
                mpv.set("speed", &value.to_string())
            }
            Setting::VideoTrack(id)
                if snapshot.tracks.iter().any(|track| track.id == id && track.kind == "video" && !track.albumart) =>
            {
                mpv.set("vid", &id.to_string())
            }
            Setting::Crop(value) => crop(mpv, snapshot.video_width, snapshot.video_height, &value),
            Setting::Rotation(value @ (0 | 90 | 180 | 270)) => {
                mpv.set("video-rotate", &value.to_string())
            }
            Setting::HardwareDecode(enabled) => {
                mpv.set("hwdec", if enabled { "auto-safe" } else { "no" })
            }
            Setting::Deinterlace(enabled) => mpv.set("deinterlace", yes_no(enabled)),
            Setting::ToneMapping(enabled) => {
                mpv.set("tone-mapping", if enabled { "auto" } else { "clip" })
            }
            Setting::Equalizer(bands) if bands.iter().all(|gain| (-12..=12).contains(gain)) => {
                super::dolby::require_pcm(mpv)?;
                let filters: Vec<String> = FREQUENCIES
                    .iter()
                    .zip(bands)
                    .filter(|(_, gain)| *gain != 0)
                    .map(|(frequency, gain)| format!("equalizer=f={frequency}:g={gain}"))
                    .collect();
                if filters.is_empty() {
                    remove_filter(mpv, "af", "boxplayer-equalizer")
                } else {
                    mpv.command(&[
                        "af",
                        "add",
                        &format!("@boxplayer-equalizer:lavfi=[{}]", filters.join(",")),
                    ])
                }
            }
            Setting::SubtitleScale(value) if (0.25..=3.0).contains(&value) => {
                mpv.set("sub-scale", &value.to_string())
            }
            Setting::SubtitlePosition(value) if (0.0..=100.0).contains(&value) => {
                mpv.set("sub-pos", &value.to_string())
            }
            Setting::SubtitleVisibility([primary, secondary]) => {
                mpv.set("sub-visibility", yes_no(primary))?;
                mpv.set("secondary-sub-visibility", yes_no(secondary))?;
                *capture = !primary || !secondary;
                Ok(())
            }
            Setting::PgsAspect(enabled) => {
                mpv.set("stretch-image-subs-to-screen", yes_no(!enabled))
            }
            _ => Err(option_error()),
        },
    }
}

fn remove_filter(mpv: &mut Mpv, property: &str, name: &str) -> Result<(), AppError> {
    if mpv
        .json(property)
        .and_then(|value| value.as_array().cloned())
        .is_some_and(|filters| {
            filters
                .iter()
                .any(|filter| filter["label"].as_str() == Some(name))
        })
    {
        mpv.command(&[property, "remove", &format!("@{name}")])?;
    }
    Ok(())
}

fn crop(mpv: &mut Mpv, width: u32, height: u32, value: &str) -> Result<(), AppError> {
    if value == "no" {
        return mpv.set("video-crop", "");
    }
    let (numerator, denominator) = match value {
        "4:3" => (4, 3),
        "16:9" => (16, 9),
        "16:10" => (16, 10),
        "21:9" => (21, 9),
        "5:4" => (5, 4),
        _ => return Err(option_error()),
    };
    let (width, height) = (u64::from(width), u64::from(height));
    let crop_width = width.min(height * numerator / denominator) / 2 * 2;
    let crop_height = height.min(width * denominator / numerator) / 2 * 2;
    if crop_width < 2 || crop_height < 2 {
        return Err(option_error());
    }
    let x = (width - crop_width) / 2;
    let y = (height - crop_height) / 2;
    mpv.set("video-crop", &format!("{crop_width}x{crop_height}+{x}+{y}"))
}

fn authorize(window: &WebviewWindow) -> Result<(), AppError> {
    if window.label() == "player" {
        Ok(())
    } else {
        Err(AppError::new(
            "PLAYER_WINDOW",
            "仅播放器可以调整播放设置",
            false,
        ))
    }
}

#[tauri::command]
pub(crate) async fn player_panel_stats(
    state: State<'_, Backend>,
    window: WebviewWindow,
    session_id: String,
    source_id: String,
    item_id: String,
) -> Result<Option<PlaybackStats>, AppError> {
    authorize(&window)?;
    state.player.panel_stats(session_id, source_id, item_id).await
}

#[tauri::command]
pub async fn player_panel_set(
    state: State<'_, Backend>,
    window: WebviewWindow,
    session_id: String,
    setting: Setting,
    timeline_revision: Option<u64>,
) -> Result<(), AppError> {
    authorize(&window)?;
    let player = state.player.clone();
    let target = if matches!(setting, Setting::VideoTrack(_) | Setting::Crop(_)) {
        player.capture_timeline(session_id, timeline_revision)?
    } else {
        PlaybackTarget::session(session_id)
    };
    tauri::async_runtime::spawn_blocking(move || {
        player.apply_panel(target, Request::Set(setting))
    })
    .await
    .map_err(|_| option_error())?
}

#[tauri::command]
pub async fn player_panel_add_track(
    window: WebviewWindow,
    session_id: String,
    audio: bool,
    timeline_revision: Option<u64>,
) -> Result<bool, AppError> {
    authorize(&window)?;
    let app = window.app_handle().clone();
    let player = app.state::<Backend>().player.clone();
    let target = player.capture_timeline(session_id, timeline_revision)?;
    let picker = app.clone();
    let chosen = tauri::async_runtime::spawn_blocking(move || {
        let file = picker.dialog().file();
        if audio {
            file.set_title("加载外置音频").add_filter(
                "音频",
                &[
                    "aac", "ac3", "flac", "m4a", "mka", "mp3", "ogg", "opus", "wav", "wma",
                ],
            )
        } else {
            file.set_title("加载字幕")
                .add_filter("字幕", &["ass", "srt", "ssa", "sub", "vtt"])
        }
        .blocking_pick_file()
    })
    .await
    .map_err(|_| option_error())?;
    let Some(file) = chosen else { return Ok(false) };
    let path = file
        .into_path()
        .map_err(|_| option_error())?
        .canonicalize()
        .map_err(AppError::io)?;
    let metadata = std::fs::metadata(&path).map_err(AppError::io)?;
    if !metadata.is_file() || (!audio && metadata.len() > 8 * 1024 * 1024) {
        return Err(option_error());
    }
    tauri::async_runtime::spawn_blocking(move || {
        player.apply_panel(target, Request::AddTrack { path, audio })
    })
    .await
    .map_err(|_| option_error())??;
    Ok(true)
}
