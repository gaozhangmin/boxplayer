//! Independent audio-only mpv client. Never reuses the video's player session.
use crate::{
    commands::Backend,
    player::{self, ffi::Mpv},
    settings::AppError,
};
use serde::{Deserialize, Serialize};
use std::{
    sync::{atomic::{AtomicU64, Ordering}, mpsc, Mutex, OnceLock},
    time::Duration,
};
use tauri::{Manager, State};
#[path = "music_audio_decks.rs"]
mod decks;
const SPECTRUM_SAMPLE_RATE: f64 = 48000.0;
// One small video frame carries FFT columns plus a 24-bit quantized linear RMS scalar.
// Both derive from the same current decode branch; no metadata polling/read-ahead race.
const SPECTRUM_GRAPH: &str = "[aid1]asplit=2[ao][analysis];[analysis]aresample=48000,asplit=2[s][r];[s]showspectrum=s=2x1024:fscale=lin:orientation=vertical:mode=combined:color=intensity:scale=log:slide=replace:overlap=0.5:win_func=hann:fps=20:drange=70:limit=0,format=rgba[f];[r]asetnsamples=n=2400:p=0,astats=metadata=1:reset=1:measure_perchannel=none:measure_overall=RMS_level,adrawgraph=m1=lavfi.astats.Overall.RMS_level:min=-120:max=0:bg=black:fg1='0xff000001+floor(pow(10,VAL/20)*16777214)*gt(VAL,-120)':mode=dot:slide=replace:s=1x1024:r=20[rms];[f][rms]hstack=inputs=2:shortest=1,format=rgba[vo]";
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Spectrum {
    session_id: String,
    sample_rate: f64,
    bins: Vec<u8>,
    rms: Option<f64>,
    position: f64,
}
#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub session_id: String,
    pub position: f64,
    pub duration: f64,
    pub playing: bool,
    pub paused: bool,
    pub ended: bool,
    pub volume: f64,
    pub loading: bool,
    pub buffering: bool,
    pub prepared_session_id: Option<String>,
    pub prepared_ready: bool,
    pub transitioning: bool,
}
#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Input {
    pub session_id: String,
    pub action: String,
    pub value: Option<f64>,
    pub property: Option<String>,
    pub property_value: Option<String>,
    pub next_session_id: Option<String>,
}
enum LoadIntent {
    Primary(u64),
    Prepared { owner: String, revision: u64 },
}

impl LoadIntent {
    fn prepared_owner(&self, latest_primary: u64) -> Result<Option<(&str, u64)>, AppError> {
        match self {
            Self::Primary(revision) if *revision == latest_primary => Ok(None),
            Self::Primary(_) => Err(err("SESSION_STALE", "音乐播放会话已变化")),
            Self::Prepared { owner, revision } => Ok(Some((owner.as_str(), *revision))),
        }
    }
}

static LATEST_PRIMARY_LOAD: AtomicU64 = AtomicU64::new(0);

enum Request {
    Load(String, String, String, LoadIntent, mpsc::Sender<Result<(), AppError>>),
    PrepareVersion(String, mpsc::Sender<Result<u64, AppError>>),
    Control(Input, mpsc::Sender<Result<(), AppError>>),
    Status(mpsc::Sender<Status>),
    Spectrum(mpsc::Sender<Option<Spectrum>>),
    Stop,
}
fn sender() -> &'static Mutex<Option<mpsc::Sender<Request>>> {
    static WORKER: OnceLock<Mutex<Option<mpsc::Sender<Request>>>> = OnceLock::new();
    WORKER.get_or_init(Default::default)
}
fn err(code: &'static str, msg: &str) -> AppError {
    AppError::new(code, msg, false)
}
fn owns_music_window(label:&str,detached:bool)->bool { label==if detached{"music"}else{"main"} }
// core-idle is also true for an ordinary user pause; it is not a load flag.
fn playback_flags(paused: bool, ended: bool, core_idle: bool, cache_wait: bool) -> (bool, bool, bool) {
    let active = !paused && !ended;
    (active && !core_idle && !cache_wait, active && core_idle && !cache_wait, active && cache_wait)
}
fn handle(app: &tauri::AppHandle) -> Result<mpsc::Sender<Request>, AppError> {
    let mut lock = sender()
        .lock()
        .map_err(|_| err("MUSIC_AUDIO", "音频线程锁定失败"))?;
    if let Some(sender) = lock.as_ref() {
        return Ok(sender.clone());
    }
    let path = player::runtime_directory(app);
    let (tx, rx) = mpsc::channel();
    let (ready, result) = mpsc::channel();
    std::thread::Builder::new()
        .name("boxplayer-music".into())
        .spawn(move || {
            let mut owner = match decks::AudioOwner::<decks::MpvDeck>::new(path) {
                Ok(owner) => { let _ = ready.send(Ok(())); owner }
                Err(error) => { let _ = ready.send(Err(error)); return }
            };
            let mut previous = std::time::Instant::now();
            loop {
                let request = if owner.transitioning() {
                    match rx.recv_timeout(Duration::from_millis(25)) {
                        Ok(request) => Some(request),
                        Err(mpsc::RecvTimeoutError::Timeout) => None,
                        Err(mpsc::RecvTimeoutError::Disconnected) => break,
                    }
                } else { match rx.recv() { Ok(request) => Some(request), Err(_) => break } };
                let now = std::time::Instant::now();
                if owner.tick(now.duration_since(previous)).is_err() { let _ = owner.control(&Input { session_id:owner.status().session_id, action:"cancelTransition".into(), value:None, property:None, property_value:None, next_session_id:None }); }
                previous = now;
                match request {
                    Some(Request::Stop) => break,
                    Some(Request::Load(label, id, url, intent, reply)) => {
                        let result=if owns_music_window(&label,crate::media_windows::music_is_detached()) {
                            intent.prepared_owner(LATEST_PRIMARY_LOAD.load(Ordering::Relaxed))
                                .and_then(|prepared_owner| owner.load(id, &url, prepared_owner))
                        }else{Err(err("SESSION_STALE","音乐播放窗口已变化"))};
                        if let Err(error)=&result {log::warn!("Music load failed: owner={} code={}",label,error.code);}
                        let _ = reply.send(result);
                    }
                    Some(Request::PrepareVersion(id, reply)) => { let _ = reply.send(owner.reserve_prepare(&id)); }
                    Some(Request::Control(input, reply)) => { let _ = reply.send(owner.control(&input)); }
                    Some(Request::Status(reply)) => { let _ = reply.send(owner.status()); }
                    Some(Request::Spectrum(reply)) => { let _ = reply.send(owner.spectrum()); }
                    None => {}
                }
            }
        })
        .map_err(|_| err("MUSIC_AUDIO", "无法创建音频线程"))?;
    result
        .recv_timeout(Duration::from_secs(10))
        .map_err(|_| err("MUSIC_AUDIO", "音频引擎启动超时"))??;
    *lock = Some(tx.clone());
    Ok(tx)
}
fn valid_control(input: &Input) -> Result<(), AppError> {
    if input.session_id.is_empty() || input.session_id.len() > 128 {
        return Err(err("MUSIC_CONTROL", "音乐会话无效"));
    }
    if let Some(v) = input.value {
        if !v.is_finite() {
            return Err(err("MUSIC_CONTROL", "音乐参数无效"));
        }
    }
    match input.action.as_str() {
        "play" | "pause" | "stop" | "cancelTransition" => {}
        "activatePrepared" => {
            if !input.next_session_id.as_ref().is_some_and(|id| !id.is_empty() && id.len() <= 128) { return Err(err("MUSIC_CONTROL", "下一首音乐会话无效")) }
        }
        "seek" | "setVolume" | "setSpeed" => {
            if input.value.is_none() {
                return Err(err("MUSIC_CONTROL", "音乐参数缺失"));
            }
        }
        "setVideoProperty" => {
            let value = input.property_value.as_deref().unwrap_or("");
            if input.property.as_deref() != Some("af")
                || value.len() > 2048
                || !value
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || "=,.:;[]+-_ ".contains(c))
            {
                return Err(err("MUSIC_CONTROL", "音效参数无效"));
            }
        }
        _ => return Err(err("MUSIC_CONTROL", "不支持的音乐控制")),
    }
    Ok(())
}
fn apply(mpv: &mut Mpv, input: &Input) -> Result<(), AppError> {
    valid_control(input)?;
    let value = input.value.unwrap_or(0.0);
    match input.action.as_str() {
        "play" => mpv.set("pause", "no"),
        "pause" => mpv.set("pause", "yes"),
        "stop" => mpv.command(&["stop"]),
        "seek" => mpv.command(&["seek", &value.max(0.0).to_string(), "absolute+exact"]),
        "setVolume" => mpv.set("volume", &value.clamp(0.0, 100.0).to_string()),
        "setSpeed" => mpv.set("speed", &value.clamp(0.25, 4.0).to_string()),
        "setVideoProperty" => mpv.set("af", input.property_value.as_deref().unwrap_or("")),
        _ => unreachable!(),
    }
}
#[tauri::command]
pub async fn music_audio_capability(app: tauri::AppHandle, window: tauri::WebviewWindow) -> Result<bool, AppError> {
    if !matches!(window.label(), "main" | "music") { return Err(err("MUSIC_OWNER", "不是音乐窗口")) }
    handle(&app)?;
    Ok(true)
}
#[tauri::command]
pub async fn music_audio_validate_source(
    window: tauri::WebviewWindow,
    state: State<'_, Backend>,
    url: String,
) -> Result<(), AppError> {
    owned_music_path(window.label(), &state.gateway, &url).await.map(|_| ()).map_err(|error| {
        log::warn!("Music source validation failed: owner={} code={}",window.label(),error.code);
        error
    })
}

async fn owned_music_path(owner: &str, gateway: &crate::gateway::Gateway, url: &str) -> Result<String, AppError> {
    if !matches!(owner, "main" | "music") {
        return Err(err("MUSIC_OWNER", "音乐窗口无效"));
    }
    let local = url::Url::parse(url).is_ok_and(|target| {
        matches!((target.scheme(), target.host_str()), ("mediafile", Some("localhost")) | ("http", Some("mediafile.localhost")))
            && target.username().is_empty() && target.password().is_none() && target.port().is_none()
            && target.query().is_none() && target.fragment().is_none()
    });
    if local {
        return crate::media_assets::audio_path(owner, url)
            .ok_or_else(|| err("MUSIC_SOURCE", "音乐地址不属于已授权媒体"));
    }
    if crate::media_assets::owns_remote(owner, url) && gateway.owns_url(url).await {
        Ok(url.to_owned())
    } else {
        Err(err("MUSIC_SOURCE", "音乐地址不属于已授权媒体"))
    }
}

#[tauri::command]
pub async fn music_audio_load(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    state: State<'_, Backend>,
    session_id: String,
    url: String,
    prepare: Option<bool>,
    owner_session_id: Option<String>,
) -> Result<(), AppError> {
    if !matches!(window.label(), "main" | "music")
        || session_id.is_empty()
        || session_id.len() > 128
    {
        return Err(err("MUSIC_OWNER", "音乐窗口或会话无效"));
    }
    if !owns_music_window(window.label(), crate::media_windows::music_is_detached()) {
        return Err(err("SESSION_STALE", "音乐播放窗口已变化"));
    }
    let preparing = prepare.unwrap_or(false);
    // Record selection order before media ownership lookup can yield.
    let primary_revision = if preparing {
        None
    } else {
        Some(LATEST_PRIMARY_LOAD.fetch_add(1, Ordering::Relaxed).wrapping_add(1))
    };
    let tx = handle(&app)?;
    let intent = if let Some(revision) = primary_revision {
        LoadIntent::Primary(revision)
    } else {
        let id = owner_session_id.filter(|id| !id.is_empty() && id.len() <= 128).ok_or_else(||err("MUSIC_OWNER", "预载音乐会话无效"))?;
        let (send,recv) = mpsc::channel();
        tx.send(Request::PrepareVersion(id.clone(),send)).map_err(|_|err("MUSIC_AUDIO","音乐线程已退出"))?;
        let revision = tauri::async_runtime::spawn_blocking(move||recv.recv_timeout(Duration::from_secs(5))).await
            .map_err(|_|err("MUSIC_AUDIO","预载线程失败"))?.map_err(|_|err("MUSIC_AUDIO","预载请求超时"))??;
        LoadIntent::Prepared { owner: id, revision }
    };
    let path = owned_music_path(window.label(), &state.gateway, &url).await.map_err(|error| {
        log::warn!("Music load source failed: owner={} code={}",window.label(),error.code);
        error
    })?;
    let (send, recv) = mpsc::channel();
    tx.send(Request::Load(window.label().to_owned(),session_id, path, intent, send))
        .map_err(|_| err("MUSIC_AUDIO", "音乐线程已退出"))?;
    tauri::async_runtime::spawn_blocking(move || recv.recv_timeout(Duration::from_secs(10)))
        .await
        .map_err(|_| err("MUSIC_AUDIO", "音乐载入线程失败"))?
        .map_err(|_| err("MUSIC_AUDIO", "音乐载入超时"))?
}
#[tauri::command]
pub async fn music_audio_control(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    input: Input,
) -> Result<(), AppError> {
    if !matches!(window.label(), "main" | "music") {
        return Err(err("MUSIC_OWNER", "不是音乐窗口"));
    }
    valid_control(&input)?;
    let action=input.action.clone();
    let (send, recv) = mpsc::channel();
    handle(&app)?
        .send(Request::Control(input, send))
        .map_err(|_| err("MUSIC_AUDIO", "音乐线程已退出"))?;
    tauri::async_runtime::spawn_blocking(move || recv.recv_timeout(Duration::from_secs(5)))
        .await
        .map_err(|_| err("MUSIC_AUDIO", "音乐控制线程失败"))?
        .map_err(|_| err("MUSIC_AUDIO", "音乐控制超时"))?
        .map_err(|error| {log::warn!("Music control failed: owner={} action={} code={}",window.label(),action,error.code);error})
}
#[tauri::command]
pub async fn music_audio_status(app: tauri::AppHandle) -> Result<Status, AppError> {
    let (send, recv) = mpsc::channel();
    handle(&app)?
        .send(Request::Status(send))
        .map_err(|_| err("MUSIC_AUDIO", "音乐线程已退出"))?;
    tauri::async_runtime::spawn_blocking(move || recv.recv_timeout(Duration::from_secs(5)))
        .await
        .map_err(|_| err("MUSIC_AUDIO", "音乐状态线程失败"))?
        .map_err(|_| err("MUSIC_AUDIO", "音乐状态超时"))
}
#[tauri::command]
pub async fn music_audio_spectrum(app: tauri::AppHandle, window: tauri::WebviewWindow) -> Result<Option<Spectrum>, AppError> {
    let owner = if crate::media_windows::music_is_detached() { "music" } else { "main" };
    if window.label() != owner { return Err(err("MUSIC_OWNER", "不是当前音乐窗口")) }
    let (send, recv) = mpsc::channel();
    handle(&app)?.send(Request::Spectrum(send)).map_err(|_| err("MUSIC_AUDIO", "音乐线程已退出"))?;
    tauri::async_runtime::spawn_blocking(move || recv.recv_timeout(Duration::from_secs(1))).await
        .map_err(|_| err("MUSIC_AUDIO", "音乐频谱线程失败"))?
        .map_err(|_| err("MUSIC_AUDIO", "音乐频谱读取超时"))
}
pub fn stop() {
    if let Ok(mut worker) = sender().lock() {
        if let Some(tx) = worker.take() {
            let _ = tx.send(Request::Stop);
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn ignores_an_old_primary_load_that_reaches_the_worker_after_a_new_selection() {
        let first = LoadIntent::Primary(1);
        let latest = LoadIntent::Primary(2);
        assert!(first.prepared_owner(1).unwrap().is_none());
        assert!(latest.prepared_owner(2).unwrap().is_none());
        assert_eq!(first.prepared_owner(2).unwrap_err().code, "SESSION_STALE");

        let prepared = LoadIntent::Prepared { owner: "latest".into(), revision: 7 };
        assert_eq!(prepared.prepared_owner(2).unwrap(), Some(("latest", 7)));
    }
    #[test]
    fn only_the_current_music_window_can_replace_the_native_session() {
        assert!(owns_music_window("main",false));assert!(!owns_music_window("main",true));
        assert!(owns_music_window("music",true));assert!(!owns_music_window("music",false));
        assert!(!owns_music_window("preview",false));assert!(!owns_music_window("preview",true));
    }
    #[tokio::test]
    async fn music_sources_require_an_existing_window_owned_grant() {
        let gateway = crate::gateway::Gateway::new(std::sync::Arc::new(|media| Box::pin(async move { Ok(media) }))).unwrap();
        for url in ["https://catalog.example/song.flac", "http://127.0.0.1:12345/unowned", "mediafile://localhost/unselected", "file:///unselected.flac", "blob:unselected"] {
            assert!(owned_music_path("main", &gateway, url).await.is_err());
        }
        let directory = std::sync::Arc::new(tempfile::tempdir().unwrap());
        let path = directory.path().join("owned.wav");
        std::fs::write(&path, b"owned audio fixture").unwrap();
        let url = crate::media_assets::temporary("music", path.clone(), directory).unwrap();
        let token = url.rsplit('/').next().unwrap();
        for forged in [format!("https://catalog.example/{token}"), format!("http://127.0.0.1:12345/{token}"), format!("file:///{token}")] {
            assert!(owned_music_path("music", &gateway, &forged).await.is_err(), "unowned URL reused a local token");
        }
        assert_eq!(owned_music_path("music", &gateway, &url).await.unwrap(), path.to_string_lossy());
        assert!(owned_music_path("main", &gateway, &url).await.is_err());
        assert!(owned_music_path("reader", &gateway, &url).await.is_err());
        crate::media_assets::discard_temporary("music", &url);
    }
    #[test]
    fn user_pause_is_not_loading_or_buffering() {
        assert_eq!(playback_flags(true, false, true, false), (false, false, false));
        assert_eq!(playback_flags(true, false, true, true), (false, false, false));
        assert_eq!(playback_flags(false, false, false, false), (true, false, false));
        assert_eq!(playback_flags(false, false, true, false), (false, true, false));
        assert_eq!(playback_flags(false, false, true, true), (false, false, true));
        assert_eq!(playback_flags(false, true, true, true), (false, false, false));
    }
    #[test]
    fn controls_reject_unbounded_properties_and_nonfinite_values() {
        let make = |action: &str, value| Input {
            session_id: "s".into(),
            action: action.into(),
            value,
            property: None,
            property_value: None,
            next_session_id: None,
        };
        assert!(valid_control(&make("setVolume", Some(40.0))).is_ok());
        assert!(valid_control(&make("seek", Some(f64::NAN))).is_err());
        assert!(valid_control(&make("run", None)).is_err());
        let bad = Input {
            property: Some("script".into()),
            property_value: Some("run".into()),
            ..make("setVideoProperty", None)
        };
        assert!(valid_control(&bad).is_err());
    }
}

#[cfg(test)]
#[path = "music_audio_network_tests.rs"]
mod network_tests;

#[cfg(test)]
mod engine_tests {
    use super::*;
    #[test]
    #[ignore = "requires bundled libmpv and macOS audio output"]
    fn native_audio_engine_loads_controls_and_stays_independent() {
        let runtime =
            std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.local/runtime/macos");
        let sample = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../tests/assets/m7/sample.wav");
        let mut music = Mpv::audio(&runtime).unwrap();
        let mut video = Mpv::new(&runtime, None).unwrap();
        for engine in [&mut music, &mut video] {
            engine.set("volume", "0").unwrap();
            engine.set("pause", "yes").unwrap();
            engine
                .command(&["loadfile", sample.to_str().unwrap(), "replace"])
                .unwrap();
            let deadline = std::time::Instant::now() + Duration::from_secs(8);
            while engine.number("duration").unwrap_or(0.0) < 19.0
                && std::time::Instant::now() < deadline
            {
                engine.wait(0.05);
            }
            assert!(engine.number("duration").unwrap_or(0.0) >= 19.0);
            assert_eq!(playback_flags(
                engine.flag("pause").unwrap(), engine.flag("eof-reached").unwrap_or(false),
                engine.flag("core-idle").unwrap(), engine.flag("paused-for-cache").unwrap_or(false),
            ), (false, false, false));
        }
        let input = |action: &str, value| Input {
            session_id: "fixture".into(),
            action: action.into(),
            value,
            property: None,
            property_value: None,
            next_session_id: None,
        };
        apply(&mut music, &input("setSpeed", Some(1.25))).unwrap();
        assert!((music.number("speed").unwrap() - 1.25).abs() < 0.01);
        apply(&mut music, &input("seek", Some(5.0))).unwrap();
        let deadline = std::time::Instant::now() + Duration::from_secs(3);
        while music.number("time-pos").unwrap_or(0.0) < 4.9 && std::time::Instant::now() < deadline
        {
            music.wait(0.05);
        }
        assert!(music.number("time-pos").unwrap_or(0.0) >= 4.9);
        assert!(video.number("time-pos").unwrap_or(0.0) < 1.0);
        apply(&mut music, &input("stop", None)).unwrap();
    }
}
