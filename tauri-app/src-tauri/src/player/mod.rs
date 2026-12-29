#[cfg(any(target_os = "linux", target_os = "windows"))]
mod soia;
#[cfg(target_os = "linux")]
mod software_linux;
mod disc;
mod dolby;
#[cfg(debug_assertions)]
mod audit;
#[cfg(all(debug_assertions, target_os = "macos"))]
mod audit_macos;
pub(crate) mod ffi;
mod hdr;
pub(crate) mod panel;
pub(crate) mod quality;
mod preferences;
mod queue_load;
mod sidecars;
pub(crate) mod subtitle_container;
pub(crate) mod subtitle_translate;
pub(crate) mod thumbnail;
#[cfg(target_os = "macos")]
mod native_output_macos;
use crate::{
    gateway::{Gateway, ResolvedMedia},
    settings::AppError,
    playback_diagnostics::Incident,
    storage::{Library, Position},
};
use serde::{Deserialize, Serialize};
use sidecars::{Selection as SidecarSelection, Sidecars};
pub(crate) use sidecars::Discovery as SubtitleDiscovery;
use std::{
    future::Future,
    path::PathBuf,
    sync::{mpsc, Arc, Mutex},
    thread::JoinHandle,
    time::{Duration, Instant},
};
use tauri::{Emitter, Manager};
use tokio_util::sync::CancellationToken;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Subtitle {
    pub title: String,
    pub media: ResolvedMedia,
}
#[derive(Clone)]
pub struct PlayItem {
    pub direct_file: bool,
    pub media: ResolvedMedia,
    pub title: String,
    pub subtitles: Vec<Subtitle>,
    pub(crate) subtitle_discovery: Option<SubtitleDiscovery>,
    pub tracks: Option<StreamSelection>,
    pub server_resume: Option<ServerResume>,
}

#[derive(Clone, Copy, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ServerResume {
    position: f64,
    duration: f64,
}

#[derive(Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct StreamChoice {
    index: Option<i64>,
    ordinal: usize,
    external_id: Option<String>,
    #[serde(default)]
    disabled: bool,
}
#[derive(Clone, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct StreamSelection {
    video: Option<StreamChoice>,
    audio: Option<StreamChoice>,
    subtitle: Option<StreamChoice>,
}
impl StreamSelection {
    fn apply_embedded(&self, mpv: &mut ffi::Mpv) -> Result<(), AppError> {
        let Some(list) = mpv.json("track-list") else { return Ok(()) };
        let Some(list) = list.as_array() else { return Ok(()) };
        for (property, kind, selection) in [
            ("vid", "video", &self.video), ("aid", "audio", &self.audio), ("sid", "sub", &self.subtitle),
        ] {
            let Some(selection) = selection else { continue };
            if selection.disabled && property != "vid" {
                mpv.set(property, "no")?;
                continue;
            }
            if selection.external_id.is_some() { continue }
            let candidates = list.iter().filter(|track| {
                track["type"].as_str() == Some(kind) && track["external"].as_bool() != Some(true)
            });
            let track = match selection.index {
                Some(index) => candidates.clone().find(|track| track["ff-index"].as_i64() == Some(index))
                    .or_else(|| candidates.clone().all(|track| track["ff-index"].as_i64().is_none()).then(|| candidates.clone().nth(selection.ordinal)).flatten()),
                None => candidates.clone().nth(selection.ordinal),
            };
            if let Some(id) = track.and_then(|track| track["id"].as_i64()) {
                mpv.set(property, &id.to_string())?;
            }
        }
        Ok(())
    }
}
#[derive(Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Track {
    pub id: i64,
    pub kind: String,
    pub title: String,
    pub language: String,
    pub codec: String,
    pub selected: bool,
    pub width: Option<u64>,
    pub height: Option<u64>,
    pub albumart: bool,
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QueueEntry {
    pub item_id: String,
    pub title: String,
}
/// Fixed analytics category of the selected source, independent of its
/// negotiated URL, media title, playback status or provider credentials.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum PlaybackSource {
    MediaServer,
    Nas,
    Cloud,
    Local,
    Web,
    #[default]
    Unknown,
}

impl PlaybackSource {
    fn classify(media: &ResolvedMedia, provider: Option<&str>) -> Self {
        match provider {
            Some("emby" | "jellyfin" | "plex") => return Self::MediaServer,
            Some("smb" | "nfs" | "ftp" | "webdav" | "alist" | "openlist") => return Self::Nas,
            Some("aliyun" | "alipan-open" | "alipan" | "baidu" | "123" | "drive123"
                | "115" | "drive115" | "quark" | "pikpak" | "onedrive" | "dropbox"
                | "box" | "google" | "139" | "189" | "guangya") => return Self::Cloud,
            _ => {}
        }
        let url = media.url.as_str();
        if ["smb://", "nfs://", "ftp://", "webdav://", "dav://", "davs://"]
            .iter().any(|prefix| url.starts_with(*prefix))
        {
            Self::Nas
        } else if media.account_id == "local" && url.starts_with("file://") {
            Self::Local
        } else if media.account_id == "public"
            && (url.starts_with("http://") || url.starts_with("https://"))
        {
            Self::Web
        } else {
            Self::Unknown
        }
    }

    fn provider(app: &tauri::AppHandle, media: &ResolvedMedia) -> Option<String> {
        // Only one indexed account-metadata read for a newly selected remote
        // item, on the blocking/worker thread. Never access the credential vault.
        let provider = if matches!(media.account_id.as_str(), "local" | "public" | "") {
            None
        } else {
            app.try_state::<crate::commands::Backend>()
                .and_then(|backend| backend.accounts.get(&media.account_id).ok().flatten())
                .map(|account| account.provider_id)
        };
        provider.filter(|p| crate::accounts::PROVIDERS.contains(&p.as_str()))
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub schema_version: u32,
    pub session_id: String,
    pub item_id: String,
    pub source_id: String,
    pub title: String,
    pub display_path: String,
    pub playback_source: PlaybackSource,
    pub state: String,
    pub cloud_quality: Option<String>,
    pub server_playback: Option<crate::server_playback::PlaybackContext>,
    pub server_media_source_id: Option<String>,
    #[serde(skip)]
    pub(crate) server_selection: Option<Arc<crate::server_playback::Selection>>,
    pub position: f64,
    pub duration: f64,
    pub buffered_position: f64,
    pub cached_ranges: Vec<[f64; 2]>,
    pub buffering: bool,
    pub audio_output_format: Option<String>,
    pub volume: f64,
    pub speed: f64,
    pub tracks: Vec<Track>,
    pub(crate) chapters: Vec<panel::Chapter>,
    pub(crate) captions: panel::Captions,
    pub video_ready: bool,
    pub video_width: u32,
    pub video_height: u32,
    pub queue_index: usize,
    pub timeline_revision: u64,
    pub queue_length: usize,
    pub queue_recoverable: bool,
    queue_revision: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    queue: Option<Arc<Vec<QueueEntry>>>,
    pub error: Option<String>,
    /// The worker owns failure reporting, including the decision to skip a cancellation.
    pub native_failure_handled: bool,
    pub runtime: String,
    pub engine_version: String,
    pub embedded: bool,
    pub sequence: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub resumed_from: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub subtitle_translation: Option<subtitle_translate::SubtitleTranslationState>,
    #[serde(skip)]
    note_seek_applied: bool,
    #[serde(skip)]
    pub(crate) diagnostic_format: Option<crate::playback_diagnostics::MediaFormat>,
    #[serde(skip)]
    pub(crate) diagnostic_provider: Option<String>,
    #[serde(skip)]
    pub(crate) timing: crate::playback_diagnostics::PlaybackTiming,
}
impl Default for Snapshot {
    fn default() -> Self {
        Self {
            schema_version: 1,
            session_id: String::new(),
            item_id: String::new(),
            source_id: String::new(),
            title: String::new(),
            display_path: String::new(),
            playback_source: PlaybackSource::Unknown,
            state: "idle".into(),
            cloud_quality: None,
            server_playback: None,
            server_media_source_id: None,
            server_selection: None,
            position: 0.0,
            duration: 0.0,
            buffered_position: 0.0,
            cached_ranges: Vec::new(),
            buffering: false,
            audio_output_format: None,
            volume: 70.0,
            speed: 1.0,
            tracks: Vec::new(),
            chapters: Vec::new(),
            captions: panel::Captions::default(),
            video_ready: false,
            video_width: 0,
            video_height: 0,
            queue_index: 0,
            timeline_revision: 0,
            queue_length: 0,
            queue_recoverable: false,
            queue_revision: String::new(),
            queue: Some(Arc::default()),
            error: None,
            native_failure_handled: false,
            runtime: String::new(),
            engine_version: String::new(),
            embedded: false,
            sequence: 0,
            resumed_from: None,
            subtitle_translation: None,
            note_seek_applied: false,
            diagnostic_format: None,
            diagnostic_provider: None,
            timing: Default::default(),
        }
    }
}

impl Snapshot {
    fn accepts_load_events(&self) -> bool {
        // An HDR routing warning can populate error while playback is still active.
        self.state != "error"
    }

    fn fail_load(&mut self, message: String) {
        self.cached_ranges.clear();
        self.video_ready = false;
        self.buffering = false;
        self.state = "error".into();
        self.native_failure_handled = true;
        self.queue_recoverable = self.queue_length > 1;
        self.error = Some(message);
    }

    pub(crate) fn begin_item(&mut self, app: &tauri::AppHandle, item: &PlayItem, started_ms: u64) {
        self.session_id = uuid::Uuid::new_v4().to_string();
        self.native_failure_handled = false;
        self.timing = crate::playback_diagnostics::PlaybackTiming::started(started_ms);
        self.diagnostic_provider = PlaybackSource::provider(app, &item.media);
        self.set_playback_target(item, PlaybackSource::classify(&item.media, self.diagnostic_provider.as_deref()));
    }

    fn set_playback_target(&mut self, item: &PlayItem, source: PlaybackSource) {
        self.item_id = item.media.file_id.clone();
        self.source_id = item.media.source_id.clone();
        self.title = item.title.clone();
        self.playback_source = source;
    }

    fn replace_queue(&mut self, items: &[PlayItem]) {
        let entries = items.iter().map(|item| QueueEntry {
            item_id: item.media.file_id.clone(),
            title: item.title.clone(),
        }).collect();
        self.queue = Some(Arc::new(entries));
        self.queue_length = items.len();
        self.queue_revision = uuid::Uuid::new_v4().to_string();
    }

    pub(crate) fn without_known_queue(mut self, known_revision: Option<&str>) -> Self {
        if known_revision == Some(self.queue_revision.as_str()) {
            self.queue = None;
        }
        self
    }
}
#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Control {
    pub session_id: String,
    pub action: String,
    pub value: Option<f64>,
    pub track_id: Option<i64>,
    pub expected: Option<ControlTarget>,
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ControlTarget {
    item_id: String,
    source_id: String,
    queue_index: usize,
    server_media_source_id: Option<String>,
    cloud_quality: Option<String>,
    timeline_revision: Option<u64>,
}

impl From<&Snapshot> for ControlTarget {
    fn from(state: &Snapshot) -> Self {
        Self {
            item_id: state.item_id.clone(),
            source_id: state.source_id.clone(),
            queue_index: state.queue_index,
            server_media_source_id: state.server_media_source_id.clone(),
            cloud_quality: state.cloud_quality.clone(),
            timeline_revision: Some(state.timeline_revision),
        }
    }
}

impl Control {
    fn targets_timeline(&self) -> bool {
        matches!(self.action.as_str(),
            "seek" | "seekRelative" | "seekForward" | "seekBackward" | "nextChapter" | "previousChapter"
            | "audio" | "subtitle" | "subtitleSecondary")
    }

    fn matches(&self, state: &Snapshot) -> bool {
        self.session_id == state.session_id && self.expected.as_ref().is_none_or(|expected| {
            expected.item_id == state.item_id && expected.source_id == state.source_id
                && expected.queue_index == state.queue_index
                && expected.server_media_source_id == state.server_media_source_id
                && expected.cloud_quality == state.cloud_quality
                && expected.timeline_revision.is_none_or(|revision| revision == state.timeline_revision)
        })
    }
}

#[derive(Clone)]
pub(crate) struct PlaybackTarget {
    session: String,
    timeline_revision: Option<u64>,
}

impl PlaybackTarget {
    fn session(session: String) -> Self {
        Self { session, timeline_revision: None }
    }

    fn validate(&self, state: &Snapshot) -> Result<(), AppError> {
        if self.session.is_empty() || self.session != state.session_id
            || self.timeline_revision.is_some_and(|revision| revision != state.timeline_revision)
        {
            return Err(AppError::new("SESSION_STALE", "播放会话已变化", true));
        }
        Ok(())
    }
}

async fn wait_for_control(received: tokio::sync::oneshot::Receiver<Result<(), AppError>>, timeout: Duration) -> Result<(), AppError> {
    tokio::time::timeout(timeout, received).await
        .map_err(|_| AppError::new("PLAYER_TIMEOUT", "播放器未确认操作，请检查播放状态", true))?
        .map_err(|_| AppError::new("PLAYER_CLOSED", "播放器已关闭", true))?
}

fn chapter_target(count: i64, current: i64, forward: bool) -> Result<i64, AppError> {
    if count <= 0 { return Err(AppError::new("NO_CHAPTERS", "此媒体没有章节信息", false)); }
    let next = if forward { current.saturating_add(1) } else { current.saturating_sub(1) };
    if !(0..count).contains(&next) {
        return Err(AppError::new("CHAPTER_EDGE", if forward { "已是最后一章" } else { "没有上一章" }, false));
    }
    Ok(next)
}

pub(crate) enum CapturedNoteImage {
    Raw(ffi::RawScreenshot),
    Png(Vec<u8>),
}

enum Message {
    Control(Control, tokio::sync::oneshot::Sender<Result<(), AppError>>),
    Panel { target: PlaybackTarget, request: panel::Request, reply: mpsc::Sender<Result<(), AppError>> },
    PanelStats {
        session: String,
        source: String,
        item: String,
        reply: tokio::sync::oneshot::Sender<Option<panel::PlaybackStats>>,
    },
    CaptureNoteFrame {
        reply: tokio::sync::oneshot::Sender<Option<CapturedNoteImage>>,
    },
    #[cfg(any(target_os = "linux", target_os = "windows"))]
    Resize(u32, u32),
    Reconcile(mpsc::Sender<Result<(), AppError>>),
    SubtitleFile { target: PlaybackTarget, title: String, path: PathBuf, reply: mpsc::Sender<Result<(), AppError>> },
    Appearance{session:String,key:String,value:String,reply:mpsc::Sender<Result<(),AppError>>},
    SwitchStream {
        expected: Box<Snapshot>,
        replacement: StreamReplacement,
        reply: tokio::sync::oneshot::Sender<Result<(), AppError>>,
    },
    CaptureSubtitleSource {
        target: PlaybackTarget,
        track_id: Option<i64>,
        reply: tokio::sync::oneshot::Sender<Result<subtitle_translate::CapturedSubtitleTrack, AppError>>,
    },
    InstallTranslatedSubtitles {
        target: PlaybackTarget,
        bilingual_path: PathBuf,
        bilingual_title: String,
        translated_path: PathBuf,
        translated_title: String,
        original_track_id: i64,
        mode: subtitle_translate::SubtitleTranslationMode,
        bilingual_font: String,
        bilingual_size: u32,
        translated_on_top: bool,
        cache_key: String,
        cues: Vec<subtitle_translate::SubtitleCue>,
        leases: Vec<String>,
        translation: subtitle_translate::SubtitleTranslationState,
        reply: tokio::sync::oneshot::Sender<Result<(i64, i64), AppError>>,
    },
    SetSubtitleTranslationMode {
        target: PlaybackTarget,
        mode: subtitle_translate::SubtitleTranslationMode,
        translated_on_top: Option<bool>,
        reply: tokio::sync::oneshot::Sender<Result<(), AppError>>,
    },
    ClearSubtitleTranslation {
        target: PlaybackTarget,
        reply: tokio::sync::oneshot::Sender<Result<Option<String>, AppError>>,
    },
    UpdateSubtitleTranslation {
        session_id: String,
        translation: Option<subtitle_translate::SubtitleTranslationState>,
    },
    Stop,
}
struct Worker {
    sender: mpsc::Sender<Message>,
    cancel: CancellationToken,
    queue: Arc<queue_load::QueueLoads>,
    thread: JoinHandle<()>,
}
impl Worker {
    fn stop(self) {
        self.cancel.cancel();
        let _ = self.sender.send(Message::Stop);
        if self.thread.join().is_err() {
            log::error!("Player thread terminated unexpectedly");
        }
    }
}
async fn source_or_stop<T>(
    cancel: &CancellationToken,
    source: impl Future<Output = Result<T, AppError>>,
) -> Result<T, AppError> {
    tokio::select! {
        biased;
        _ = cancel.cancelled() => Err(AppError::new("PLAYER_STOPPED", "Playback was stopped", false)),
        result = source => result,
    }
}
pub struct Player {
    snapshot: Mutex<Snapshot>,
    server_switch: tokio::sync::Mutex<()>,
    worker: Mutex<Option<Worker>>,
    ai_translate_cancel: Mutex<Option<(String, CancellationToken)>>,
}
impl Player {
    pub fn new() -> Arc<Self> {
        Arc::new(Self {
            snapshot: Mutex::new(Snapshot::default()),
            server_switch: tokio::sync::Mutex::new(()),
            worker: Mutex::new(None),
            ai_translate_cancel: Mutex::new(None),
        })
    }
    pub fn snapshot(&self) -> Snapshot {
        self.snapshot.lock().unwrap().clone()
    }
    fn publish(&self, app: &tauri::AppHandle, mut snapshot: Snapshot) {
        snapshot.buffering &= snapshot.state == "playing";
        let mut current = self.snapshot.lock().unwrap();
        snapshot.sequence = current.sequence + 1;
        let event = snapshot.clone().without_known_queue(Some(&current.queue_revision));
        *current = snapshot;
        drop(current);
        let _ = app.emit("player:state", event);
    }
    #[cfg(any(target_os = "linux", target_os = "windows"))]
    pub(crate) fn resize(&self, width: u32, height: u32) {
        if let Ok(worker) = self.worker.try_lock() {
            if let Some(worker) = worker.as_ref() {
                let _ = worker.sender.send(Message::Resize(width, height));
            }
        }
    }
    pub fn stop(&self) {
        if let Some(worker) = self.worker.lock().unwrap().take() {
            worker.stop();
        }
    }
    /// Called under the backend playback transition lock after a durable identity commit.
    pub fn reconcile_identities(&self)->Result<(),AppError>{
        let worker=self.worker.lock().unwrap();
        let Some(worker)=worker.as_ref() else{return Ok(())};
        let (send,receive)=mpsc::channel();
        worker.sender.send(Message::Reconcile(send)).map_err(|_|AppError::new("PLAYER_IDENTITY","播放器身份同步通道已关闭",true))?;
        receive.recv_timeout(Duration::from_secs(5)).map_err(|_|AppError::new("PLAYER_IDENTITY","播放器身份同步尚未确认，请重试同步",true))?
    }
    pub async fn control(&self, control: Control) -> Result<(), AppError> {
        let Some(received) = self.dispatch_control(control)? else { return Ok(()) };
        // Do not block the WebView/main thread. A sent message is not proof that mpv applied it.
        wait_for_control(received, Duration::from_secs(5)).await
    }
    fn dispatch_control(&self, mut control: Control)
        -> Result<Option<tokio::sync::oneshot::Receiver<Result<(), AppError>>>, AppError> {
        let current = self.snapshot();
        if !control.matches(&current) {
            return Err(AppError::new(
                "SESSION_STALE",
                "Player session changed",
                true,
            ));
        }
        match control.action.as_str() {
            "pause" | "seek" | "seekRelative" | "volume" | "speed" | "zoom" | "aspect" | "audioDelay"
            | "subDelay" | "brightness" | "contrast" | "saturation" | "gamma" | "hue" | "loop"
            | "queue" | "queueLoop" => {
                if !control.value.is_some_and(|v| v.is_finite()) {
                    return Err(AppError::new(
                        "CONTROL_INVALID",
                        "Player control requires a finite value",
                        false,
                    ));
                }
            }
            "audio" | "subtitle" | "subtitleSecondary" => {
                let id = control.track_id.ok_or_else(|| {
                    AppError::new("CONTROL_INVALID", "Track ID is required", false)
                })?;
                let kind = if control.action == "audio" {
                    "audio"
                } else {
                    "sub"
                };
                if id != -1 && !current.tracks.iter().any(|t| t.id == id && t.kind == kind) {
                    return Err(AppError::new(
                        "TRACK_INVALID",
                        "Track is unavailable",
                        false,
                    ));
                }
            }
            "next" | "previous" | "seekForward" | "seekBackward" | "nextChapter" | "previousChapter" => {}
            _ => {
                return Err(AppError::new(
                    "CONTROL_INVALID",
                    "Unknown player action",
                    false,
                ))
            }
        }
        if control.targets_timeline() {
            if !matches!(current.state.as_str(), "playing" | "paused" | "ended") {
                return Err(AppError::new("PLAYER_LOADING", "请等待当前视频加载完成", true));
            }
            // Legacy callers still need an identity between IPC validation and worker dispatch.
            control.expected = Some(ControlTarget::from(&current));
        }
        let guard = self.worker.lock().unwrap();
        let worker = guard
            .as_ref()
            .ok_or_else(|| AppError::new("PLAYER_IDLE", "Player is not running", false))?;
        use queue_load::Move;
        let direction = match control.action.as_str() {
            "queue" => Some(Move::To(control.value.unwrap_or(0.0).max(0.0) as usize)),
            "next" => Some(Move::Next),
            "previous" => Some(Move::Previous),
            _ => None,
        };
        if let Some(direction) = direction {
            // A different playback worker may have replaced the one whose
            // snapshot was first read, while we waited for its mutex.
            let latest = self.snapshot();
            if latest.queue_revision != current.queue_revision || worker.thread.is_finished() {
                return Err(AppError::new("SESSION_STALE", "Player session changed", true));
            }
            worker.queue.select(direction);
            return Ok(None); // Queue navigation already has separate in-flight/recovery semantics.
        }
        let (reply, received) = tokio::sync::oneshot::channel();
        worker.sender.send(Message::Control(control, reply))
            .map_err(|_| AppError::new("PLAYER_CLOSED", "Player has closed", true))?;
        Ok(Some(received))
    }
    pub(crate) fn capture_timeline(
        &self, session: String, timeline_revision: Option<u64>,
    ) -> Result<PlaybackTarget, AppError> {
        let state = self.snapshot.lock().unwrap();
        let target = PlaybackTarget {
            session,
            timeline_revision: timeline_revision.or(Some(state.timeline_revision)),
        };
        target.validate(&state)?;
        Ok(target)
    }

    pub(crate) fn current_media_identity(&self) -> Option<(String, String)> {
        let state = self.snapshot.lock().unwrap();
        if state.source_id.is_empty() || state.item_id.is_empty() {
            None
        } else {
            Some((state.source_id.clone(), state.item_id.clone()))
        }
    }

    pub(crate) fn add_subtitle(
        &self, target: PlaybackTarget, title: String, path: PathBuf,
    ) -> Result<(), AppError> {
        target.validate(&self.snapshot.lock().unwrap())?;
        let (reply, receive) = mpsc::channel();
        let guard = self.worker.lock().unwrap();
        let worker = guard.as_ref().ok_or_else(|| AppError::new("PLAYER_IDLE", "播放器未运行", false))?;
        worker.sender.send(Message::SubtitleFile { target, title, path, reply })
            .map_err(|_| AppError::new("PLAYER_CLOSED", "播放器已关闭", true))?;
        drop(guard);
        receive.recv_timeout(Duration::from_secs(5))
            .map_err(|_| AppError::new("SUBTITLE_TIMEOUT", "字幕添加未确认", true))?
    }
    pub fn subtitle_appearance(&self,session:String,key:String,value:String)->Result<(),AppError>{
        if !valid_subtitle_appearance(&key,&value){return Err(AppError::new("SUBTITLE_STYLE","字幕外观参数无效",false))}
        let (reply,receive)=mpsc::channel();let guard=self.worker.lock().unwrap();let worker=guard.as_ref().ok_or_else(||AppError::new("PLAYER_IDLE","播放器未运行",false))?;worker.sender.send(Message::Appearance{session,key,value,reply}).map_err(|_|AppError::new("PLAYER_CLOSED","播放器已关闭",true))?;drop(guard);receive.recv_timeout(Duration::from_secs(5)).map_err(|_|AppError::new("SUBTITLE_TIMEOUT","字幕设置未确认",true))?
    }
    fn apply_panel(&self, target: PlaybackTarget, request: panel::Request) -> Result<(), AppError> {
        target.validate(&self.snapshot.lock().unwrap())?;
        let (reply, receive) = mpsc::channel();
        let guard = self.worker.lock().unwrap();
        let worker = guard.as_ref().ok_or_else(|| AppError::new("PLAYER_IDLE", "播放器未运行", false))?;
        worker.sender.send(Message::Panel { target, request, reply })
            .map_err(|_| AppError::new("PLAYER_CLOSED", "播放器已关闭", true))?;
        drop(guard);
        receive.recv_timeout(Duration::from_secs(5))
            .map_err(|_| AppError::new("PLAYER_TIMEOUT", "播放器设置未确认", true))?
    }
    async fn panel_stats(
        &self, session: String, source: String, item: String,
    ) -> Result<Option<panel::PlaybackStats>, AppError> {
        let (reply, received) = tokio::sync::oneshot::channel();
        {
            let guard = self.worker.lock().unwrap();
            let Some(worker) = guard.as_ref() else { return Ok(None) };
            worker.sender.send(Message::PanelStats { session, source, item, reply })
                .map_err(|_| AppError::new("PLAYER_CLOSED", "播放器已关闭", true))?;
        }
        tokio::time::timeout(Duration::from_secs(2), received).await
            .map_err(|_| AppError::new("PLAYER_TIMEOUT", "播放器未响应", true))?
            .map_err(|_| AppError::new("PLAYER_CLOSED", "播放器已关闭", true))
    }
    pub(crate) async fn capture_note_frame(&self) -> Result<Option<CapturedNoteImage>, AppError> {
        let (reply, received) = tokio::sync::oneshot::channel();
        {
            let guard = self.worker.lock().unwrap();
            let Some(worker) = guard.as_ref() else { return Ok(None) };
            worker
                .sender
                .send(Message::CaptureNoteFrame { reply })
                .map_err(|_| AppError::new("PLAYER_CLOSED", "播放器已关闭", true))?;
        }
        tokio::time::timeout(Duration::from_secs(3), received)
            .await
            .map_err(|_| AppError::new("PLAYER_TIMEOUT", "播放器截图超时", true))?
            .map_err(|_| AppError::new("PLAYER_CLOSED", "播放器已关闭", true))
    }
    async fn switch_stream(
        &self,
        expected: Snapshot,
        replacement: StreamReplacement,
    ) -> Result<(), AppError> {
        let (reply, received) = tokio::sync::oneshot::channel();
        {
            let worker = self.worker.lock().unwrap();
            let worker = worker.as_ref().ok_or_else(quality::stale)?;
            worker.sender.send(Message::SwitchStream { expected: Box::new(expected), replacement, reply })
                .map_err(|_| quality::stale())?;
        }
        received.await.map_err(|_| quality::stale())?
    }
    pub(crate) fn session_cancel_token(&self, session: &str) -> Option<CancellationToken> {
        let current = self.snapshot.lock().unwrap();
        if current.session_id != session {
            return None;
        }
        let guard = self.worker.lock().unwrap();
        guard.as_ref().map(|w| w.cancel.child_token())
    }
    pub(crate) fn begin_subtitle_translation(&self, session: &str) -> Option<CancellationToken> {
        let base = self.session_cancel_token(session)?;
        let token = base.child_token();
        let mut active = self.ai_translate_cancel.lock().unwrap();
        if let Some((_, previous)) = active.replace((session.to_string(), token.clone())) {
            previous.cancel();
        }
        Some(token)
    }
    pub(crate) fn cancel_subtitle_translation(&self, session: &str) {
        let mut active = self.ai_translate_cancel.lock().unwrap();
        if active.as_ref().is_some_and(|(s, _)| s == session) {
            if let Some((_, token)) = active.take() {
                token.cancel();
            }
        }
        drop(active);
        let _ = self.update_subtitle_translation_state(session.to_string(), None);
    }
    pub(crate) fn update_subtitle_translation_state(
        &self,
        session_id: String,
        translation: Option<subtitle_translate::SubtitleTranslationState>,
    ) -> Result<(), AppError> {
        let guard = self.worker.lock().unwrap();
        if let Some(worker) = guard.as_ref() {
            let _ = worker.sender.send(Message::UpdateSubtitleTranslation {
                session_id,
                translation,
            });
        }
        Ok(())
    }
    pub(crate) async fn capture_subtitle_source(
        &self,
        target: PlaybackTarget,
        track_id: Option<i64>,
    ) -> Result<subtitle_translate::CapturedSubtitleTrack, AppError> {
        target.validate(&self.snapshot.lock().unwrap())?;
        let (reply, received) = tokio::sync::oneshot::channel();
        {
            let guard = self.worker.lock().unwrap();
            let worker = guard
                .as_ref()
                .ok_or_else(|| AppError::new("PLAYER_IDLE", "播放器未运行", false))?;
            worker
                .sender
                .send(Message::CaptureSubtitleSource {
                    target,
                    track_id,
                    reply,
                })
                .map_err(|_| AppError::new("PLAYER_CLOSED", "播放器已关闭", true))?;
        }
        tokio::time::timeout(Duration::from_secs(5), received)
            .await
            .map_err(|_| AppError::new("PLAYER_TIMEOUT", "读取字幕轨道超时", true))?
            .map_err(|_| AppError::new("PLAYER_CLOSED", "播放器已关闭", true))?
    }
    #[allow(clippy::too_many_arguments)]
    pub(crate) async fn install_translated_subtitles(
        &self,
        target: PlaybackTarget,
        bilingual_path: PathBuf,
        bilingual_title: String,
        translated_path: PathBuf,
        translated_title: String,
        original_track_id: i64,
        mode: subtitle_translate::SubtitleTranslationMode,
        bilingual_font: String,
        bilingual_size: u32,
        translated_on_top: bool,
        cache_key: String,
        cues: Vec<subtitle_translate::SubtitleCue>,
        leases: Vec<String>,
        translation: subtitle_translate::SubtitleTranslationState,
    ) -> Result<(i64, i64), AppError> {
        target.validate(&self.snapshot.lock().unwrap())?;
        let (reply, received) = tokio::sync::oneshot::channel();
        {
            let guard = self.worker.lock().unwrap();
            let worker = guard
                .as_ref()
                .ok_or_else(|| AppError::new("PLAYER_IDLE", "播放器未运行", false))?;
            worker
                .sender
                .send(Message::InstallTranslatedSubtitles {
                    target,
                    bilingual_path,
                    bilingual_title,
                    translated_path,
                    translated_title,
                    original_track_id,
                    mode,
                    bilingual_font,
                    bilingual_size,
                    translated_on_top,
                    cache_key,
                    cues,
                    leases,
                    translation,
                    reply,
                })
                .map_err(|_| AppError::new("PLAYER_CLOSED", "播放器已关闭", true))?;
        }
        tokio::time::timeout(Duration::from_secs(10), received)
            .await
            .map_err(|_| AppError::new("SUBTITLE_TIMEOUT", "挂载译文字幕超时", true))?
            .map_err(|_| AppError::new("PLAYER_CLOSED", "播放器已关闭", true))?
    }
    pub(crate) async fn set_subtitle_translation_mode(
        &self,
        target: PlaybackTarget,
        mode: subtitle_translate::SubtitleTranslationMode,
        translated_on_top: Option<bool>,
    ) -> Result<(), AppError> {
        target.validate(&self.snapshot.lock().unwrap())?;
        let (reply, received) = tokio::sync::oneshot::channel();
        {
            let guard = self.worker.lock().unwrap();
            let worker = guard
                .as_ref()
                .ok_or_else(|| AppError::new("PLAYER_IDLE", "播放器未运行", false))?;
            worker
                .sender
                .send(Message::SetSubtitleTranslationMode {
                    target,
                    mode,
                    translated_on_top,
                    reply,
                })
                .map_err(|_| AppError::new("PLAYER_CLOSED", "播放器已关闭", true))?;
        }
        tokio::time::timeout(Duration::from_secs(5), received)
            .await
            .map_err(|_| AppError::new("SUBTITLE_TIMEOUT", "切换字幕模式超时", true))?
            .map_err(|_| AppError::new("PLAYER_CLOSED", "播放器已关闭", true))?
    }
    pub(crate) async fn clear_subtitle_translation(
        &self,
        target: PlaybackTarget,
    ) -> Result<Option<String>, AppError> {
        target.validate(&self.snapshot.lock().unwrap())?;
        let (reply, received) = tokio::sync::oneshot::channel();
        {
            let guard = self.worker.lock().unwrap();
            let worker = guard
                .as_ref()
                .ok_or_else(|| AppError::new("PLAYER_IDLE", "播放器未运行", false))?;
            worker
                .sender
                .send(Message::ClearSubtitleTranslation { target, reply })
                .map_err(|_| AppError::new("PLAYER_CLOSED", "播放器已关闭", true))?;
        }
        tokio::time::timeout(Duration::from_secs(5), received)
            .await
            .map_err(|_| AppError::new("SUBTITLE_TIMEOUT", "清除翻译字幕超时", true))?
            .map_err(|_| AppError::new("PLAYER_CLOSED", "播放器已关闭", true))?
    }

    pub fn start(
        self: &Arc<Self>,
        app: tauri::AppHandle,
        host: VideoOutput,
        runtime: PathBuf,
        library: Library,
        gateway: Arc<Gateway>,
        queue: Vec<PlayItem>,
        index: usize,
        loop_playback: bool,
        started_ms: u64,
    ) -> Result<(), AppError> {
        if queue.is_empty() || index >= queue.len() {
            return Err(AppError::new(
                "QUEUE_INVALID",
                "Playback queue is empty",
                false,
            ));
        }
        let mut worker = self.worker.lock().unwrap();
        if let Some(old) = worker.take() {
            old.stop();
        }
        let mut initial = Snapshot::default();
        initial.state = "loading".into();
        initial.begin_item(&app, &queue[index], started_ms);
        initial.replace_queue(&queue);
        initial.queue_index = index;
        initial.runtime = runtime.to_string_lossy().into_owned();
        initial.embedded = true;
        self.publish(&app, initial.clone());
        let (sender, receiver) = mpsc::channel();
        let cancel = CancellationToken::new();
        let worker_cancel = cancel.clone();
        let selection = Arc::new(queue_load::QueueLoads::new(cancel.clone(), index, queue.len()));
        let worker_selection = selection.clone();
        let owner = self.clone();
        let thread = std::thread::Builder::new()
            .name("boxplayer-mpv".into())
            .spawn(move || {
                let mut queue = queue;
                let required_renderer = match &host {
                    #[cfg(any(target_os = "linux", target_os = "windows"))]
                    VideoOutput::Soia(_) => Some(soia::LIBRARY_NAME),
                    #[cfg(not(target_os = "windows"))]
                    _ => None,
                };
                let result = run_worker(
                    &owner,
                    &app,
                    host,
                    &runtime,
                    &library,
                    &gateway,
                    &mut queue,
                    index,
                    loop_playback,
                    initial.clone(),
                    receiver,
                    &worker_cancel,
                    &worker_selection,
                );
                if let Err(error) = result {
                    let mut current = owner.snapshot();
                    current.queue_recoverable = false;
                    if worker_cancel.is_cancelled() {
                        current.state = "idle".into();
                        current.video_ready = false;
                        current.error = None;
                    } else {
                        let url = queue.get(current.queue_index).map(|item| item.media.url.as_str()).unwrap_or_default();
                        let diagnostic_code = if error.code == "MPV_RUNTIME" {
                            ffi::runtime_failure_code(&runtime, required_renderer)
                        } else {
                            error.code
                        };
                        Incident::worker_failure(&app, &current, url, diagnostic_code);
                        current.state = "error".into();
                        current.native_failure_handled = true;
                        current.error = Some(match diagnostic_code {
                            "MPV_LIBRARY_MISSING" => format!("缺少播放器运行库 {}，请使用官方安装包修复安装", ffi::RUNTIME_LIBRARY),
                            "MPV_RENDERER_MISSING" => "缺少视频渲染组件，请使用官方安装包修复安装".into(),
                            "MPV_RUNTIME_INACCESSIBLE" => "无法读取播放器运行库，请检查安装目录的访问权限".into(),
                            _ => error.message,
                        });
                    }
                    owner.publish(&app, current);
                }
            })
            .map_err(AppError::io)?;
        *worker = Some(Worker { sender, cancel, queue: selection, thread });
        Ok(())
    }
}
fn save(library: &Library, item: &PlayItem, snapshot: &Snapshot) {
    if item.direct_file {
        if snapshot.state == "loading" { return; }
        let entry = crate::storage::DirectVideoResume {
            source_id: item.media.source_id.clone(),
            file_id: item.media.file_id.clone(),
            title: item.title.clone(),
            position: snapshot.position,
            duration: snapshot.duration,
            updated_at: std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis() as u64,
        };
        if library.save_direct_video(&entry, snapshot.state == "ended").is_err() {
            log::error!("Unable to persist direct video progress");
        }
        return;
    }
    if snapshot.duration > 0.0 {
        if library
            .save_position(&Position {
                key: item.media.key(),
                position: snapshot.position.max(0.0).min(snapshot.duration),
                duration: snapshot.duration,
            })
            .is_err()
        {
            log::error!("Unable to persist playback progress");
        }
    }
}
fn is_remote_disc(item: &PlayItem) -> bool {
    if item.media.url.starts_with("file://") {
        return false;
    }
    let is_iso = |name: &str| {
        std::path::Path::new(name).extension()
            .is_some_and(|extension| extension.eq_ignore_ascii_case("iso"))
    };
    is_iso(&item.title) || is_iso(&item.media.file_id)
        || url::Url::parse(&item.media.url).is_ok_and(|url| is_iso(url.path()))
}

fn canonical_load_item(item: &PlayItem, gateway: &Gateway) -> Result<PlayItem, AppError> {
    // Optional sidecars resolve independently via register_scoped after FILE_LOADED.
    // Never let an unavailable subtitle prevent the main media from opening.
    let mut current = item.clone();
    current.media = gateway.canonical_media(&current.media)?;
    Ok(current)
}

fn load(
    mpv: &mut ffi::Mpv,
    item: &PlayItem,
    gateway: &Arc<Gateway>,
    library: &Library,
    proxies: &mut ProxyLease,
    snapshot: &mut Snapshot,
    app: &tauri::AppHandle,
    cancel: &CancellationToken,
) -> Result<crate::settings::PlaybackPreferences, AppError> {
    let preferences=preferences::current(app)?;
    let current = canonical_load_item(item, gateway)?;
    let original_media = &item.media;
    let item=&current;
    proxies.clear();
    let url = if item.media.url.starts_with("file://") {
        url::Url::parse(&item.media.url)
            .ok()
            .and_then(|u| u.to_file_path().ok())
            .ok_or_else(|| AppError::new("LOCAL_URL", "Invalid local playback URL", false))?
            .to_string_lossy()
            .into_owned()
    } else {
        let media = if item.media.url == "boxplayer-queue:" {
            tauri::async_runtime::block_on(source_or_stop(
                cancel, gateway.resolve_queue_item(item.media.clone()),
            ))?
        } else {
            item.media.clone()
        };
        snapshot.server_selection = gateway.server_selection(&media);
        let url = tauri::async_runtime::block_on(source_or_stop(
            cancel, gateway.register_for_playback(media, cancel),
        ))?;
        proxies.urls.push(url.clone());
        url
    };
    snapshot.display_path = if item.media.url.starts_with("file://") {
        url.clone()
    } else {
        item.title.clone()
    };
    let pending_note_seek = app
        .try_state::<crate::commands::Backend>()
        .and_then(|backend| {
            backend
                .video_notes
                .consume_seek(&item.media.source_id, &item.media.file_id, &item.title)
        });
    let resume = match pending_note_seek {
        Some(position) => position,
        None => resume_position(&preferences, library, item, original_media)?,
    };
    snapshot.note_seek_applied = pending_note_seek.is_some();
    snapshot.item_id = item.media.file_id.clone();
    snapshot.source_id = item.media.source_id.clone();
    let ask_resume = pending_note_seek.is_none() && preferences.resume_mode == "ask" && resume >= 5.0;
    snapshot.resumed_from = if pending_note_seek.is_some() {
        None
    } else {
        (resume >= 5.0).then_some(resume)
    };
    let initial_start = if ask_resume { 0.0 } else { resume };
    snapshot.position = initial_start;
    if resume > 0.0 {
        log::info!("Resuming playback at {:.3} seconds (mode={})", resume, preferences.resume_mode);
    }
    snapshot.cloud_quality = snapshot.server_selection.as_ref().map(|selection| selection.quality.clone());
    snapshot.server_playback = snapshot.server_selection.as_ref().and_then(|selection| selection.context.clone());
    snapshot.server_media_source_id = snapshot.server_selection.as_ref().map(|selection| selection.source_id().to_owned());
    mpv.set("sub-visibility", "yes")?;
    mpv.set("secondary-sub-visibility", "yes")?;
    mpv.set("secondary-sid", "no")?;
    preferences::apply(&preferences,|key,value|mpv.set(key,value))?;
    mpv.set("pause", "yes")?;
    snapshot.audio_output_format = None;
    if cfg!(any(target_os = "windows", target_os = "linux", target_os = "macos")) {
        dolby::configure(mpv, preferences.dolby_passthrough)?;
    }
    mpv.set("start", &initial_start.to_string())?;
    for property in ["vid", "aid", "sid"] {
        mpv.set(property, "auto")?;
    }
    if cancel.is_cancelled() {
        return Err(AppError::new("PLAYER_STOPPED", "Playback was stopped", false));
    }
    snapshot.cached_ranges.clear();
    mpv.set("cache-on-disk", if preferences.disk_cache && url.starts_with("http") && !tauri::async_runtime::block_on(gateway.is_hls(&url)) { "yes" } else { "no" })?;
    let proxy_value = if preferences.use_system_proxy {
        url::Url::parse(&url).ok()
            .filter(|u| matches!(u.scheme(), "http" | "https"))
            .and_then(|u| crate::network_proxy::system_proxy_url(&u))
            .map(|u| u.to_string())
            .unwrap_or_default()
    } else {
        String::new()
    };
    mpv.set("http-proxy", &proxy_value)?;
    snapshot.timing.open_at_ms = Some(crate::playback_diagnostics::now_ms());
    mpv.load_media(&url, is_remote_disc(item))?;
    Ok(preferences)
}
// mpv exposes seekable time spans and a session-wide disk byte count. Do not
// publish memory-only ranges when disk caching is inactive or the file changed.
fn active_disk_ranges(mpv: &ffi::Mpv, duration: f64) -> Vec<[f64; 2]> {
    if mpv.flag("cache-on-disk") != Some(true) {
        return Vec::new();
    }
    disk_ranges(mpv.json("demuxer-cache-state"), duration)
}

fn disk_ranges(state: Option<serde_json::Value>, duration: f64) -> Vec<[f64; 2]> {
    let Some(state) = state else { return Vec::new() };
    if !duration.is_finite() || duration <= 0.0 || state["file-cache-bytes"].as_u64().unwrap_or(0) == 0 {
        return Vec::new();
    }
    let mut ranges: Vec<_> = state["seekable-ranges"].as_array().into_iter().flatten().filter_map(|span| {
        let start = span["start"].as_f64()?.max(0.0);
        let end = span["end"].as_f64()?.min(duration);
        (end > start).then_some([start, end])
    }).collect();
    // mpv may list the active seek range first. CSS gradient stops must be monotonic.
    ranges.sort_by(|a, b| a[0].total_cmp(&b[0]));
    let mut merged: Vec<[f64; 2]> = Vec::new();
    for span in ranges {
        if let Some(last) = merged.last_mut().filter(|last| last[1] >= span[0]) {
            last[1] = last[1].max(span[1]);
        } else {
            merged.push(span);
        }
    }
    merged
}

fn resume_position(
    settings: &crate::settings::PlaybackPreferences,
    library: &Library,
    item: &PlayItem,
    original_media: &ResolvedMedia,
) -> Result<f64, AppError> {
    let saved = if item.direct_file {
        library.direct_video_position(&original_media.source_id, &original_media.file_id)?
    } else {
        library.position(&item.media.key())?.map(|row| (row.position, row.duration))
    };
    Ok(preferences::start_position(settings, saved, item.server_resume))
}

fn refresh_diagnostic_format(mpv: &ffi::Mpv, state: &mut Snapshot) {
    let observed = crate::playback_diagnostics::capture_mpv_format(mpv, state);
    if let Some(existing) = &mut state.diagnostic_format {
        existing.merge_from(&observed, true);
    } else {
        state.diagnostic_format = Some(observed);
    }
}

fn tracks(mpv: &ffi::Mpv) -> Vec<Track> {
    mpv.json("track-list")
        .and_then(|v| v.as_array().cloned())
        .unwrap_or_default()
        .into_iter()
        .filter_map(|v| {
            Some(Track {
                id: v.get("id")?.as_i64()?,
                kind: v.get("type")?.as_str()?.into(),
                title: v.get("title").and_then(|v| v.as_str()).unwrap_or("").into(),
                language: v.get("lang").and_then(|v| v.as_str()).unwrap_or("").into(),
                codec: v.get("codec").and_then(|v| v.as_str()).unwrap_or("").into(),
                selected: v.get("selected").and_then(|v| v.as_bool()).unwrap_or(false),
                width: v.get("demux-w").and_then(|value| value.as_u64()),
                height: v.get("demux-h").and_then(|value| value.as_u64()),
                albumart: v.get("albumart").and_then(|value| value.as_bool()).unwrap_or(false),
            })
        })
        .collect()
}
struct ProxyLease {
    gateway: Arc<Gateway>,
    urls: Vec<String>,
}
async fn retry_initial_load(
    mpv: &mut ffi::Mpv,
    gateway: &Gateway,
    proxy: &str,
    position: f64,
    remote_disc: bool,
) -> Result<bool, AppError> {
    if !gateway.refresh_failed_start(proxy).await? {
        return Ok(false);
    }
    mpv.set("pause", "yes")?;
    mpv.set("start", &position.to_string())?;
    mpv.load_media(proxy, remote_disc)?;
    Ok(true)
}

fn reload_stream(mpv: &mut ffi::Mpv, gateway: &Gateway, disk_cache: bool, url: &str) -> Result<(), AppError> {
    let enabled = disk_cache && url.starts_with("http") && !tauri::async_runtime::block_on(gateway.is_hls(url));
    mpv.set("cache-on-disk", if enabled { "yes" } else { "no" })?;
    reload_hls_session(mpv, url)
}

fn reload_hls_session(mpv: &mut ffi::Mpv, url: &str) -> Result<(), AppError> {
    mpv.set("pause", "yes")?;
    // HLS demuxer start offsets may skip the containing segment. Seek exactly
    // after FILE_LOADED instead, while decoding remains paused.
    mpv.set("start", "none")?;
    mpv.replace_file(url).map(|_| ())
}
struct StreamReplacement {
    quality: String,
    proxy: String,
    context: Option<crate::server_playback::PlaybackContext>,
    subtitles: Option<Vec<Subtitle>>,
    track: Option<crate::server_playback::TrackChange>,
}

struct PendingQuality {
    replacement: StreamReplacement,
    started: Instant,
    reply: tokio::sync::oneshot::Sender<Result<(), AppError>>,
}

impl PendingQuality {
    async fn diagnostic(&self, gateway: &Gateway, current: &Snapshot) -> (Snapshot, crate::playback_diagnostics::FailureContext) {
        // The active proxy and snapshot are not replaced until FILE_LOADED.
        let mut attempt = current.clone();
        attempt.server_playback = self.replacement.context.clone();
        attempt.cloud_quality = Some(self.replacement.quality.clone());
        let elapsed = self.started.elapsed().as_millis().min(u32::MAX as u128) as u32;
        let diag = gateway.last_diagnostic_snapshot(&self.replacement.proxy).await;
        (attempt, crate::playback_diagnostics::FailureContext::from_gateway(diag, Some(elapsed)))
    }
}

#[derive(Default, Clone)]
struct RecoveryTracks {
    audio: Option<String>,
    subtitle: Option<String>,
    secondary_subtitle: Option<String>,
    external_subtitle: Option<SidecarSelection>,
    external_secondary: Option<SidecarSelection>,
}
impl RecoveryTracks {
    fn capture(mpv: &ffi::Mpv, sidecars: &Sidecars) -> Self {
        Self {
            audio: mpv.string("aid"),
            subtitle: mpv.string("sid"),
            secondary_subtitle: mpv.string("secondary-sid"),
            external_subtitle: sidecars.selection(mpv, "sid"),
            external_secondary: sidecars.selection(mpv, "secondary-sid"),
        }
    }
    fn restore(self, mpv: &mut ffi::Mpv) -> Result<(), AppError> {
        let available = tracks(mpv);
        for (property, kind, value) in [
            ("aid", "audio", self.audio),
            ("sid", "sub", self.subtitle),
            ("secondary-sid", "sub", self.secondary_subtitle),
        ]
        {
            if let Some(value) = value {
                if value == "no"
                    || value == "auto"
                    || value.parse::<i64>().ok().is_some_and(|id| {
                        available
                            .iter()
                            .any(|track| track.id == id && track.kind == kind)
                    })
                {
                    mpv.set(property, &value)?
                }
            }
        }
        Ok(())
    }
}
impl ProxyLease {
    fn clear(&mut self) {
        for url in self.urls.drain(..) {
            tauri::async_runtime::block_on(self.gateway.revoke(&url));
        }
    }
}
impl Drop for ProxyLease {
    fn drop(&mut self) { self.clear(); }
}
fn reconcile_queue(queue:&mut Vec<PlayItem>,remote_subtitles:&mut Vec<Subtitle>,state:&mut Snapshot,resolve:impl Fn(&ResolvedMedia)->Result<ResolvedMedia,AppError>)->Result<(),AppError>{
    let mut next=queue.clone();let mut subtitles=remote_subtitles.clone();
    for item in &mut next {
        item.media=resolve(&item.media)?;
        for subtitle in &mut item.subtitles {subtitle.media=resolve(&subtitle.media)?;}
    }
    for subtitle in &mut subtitles {subtitle.media=resolve(&subtitle.media)?;}
    let current=next.get(state.queue_index).ok_or_else(||AppError::new("PLAYER_IDENTITY","播放队列位置无效",false))?;
    state.item_id=current.media.file_id.clone();state.source_id=current.media.source_id.clone();
    state.replace_queue(&next);
    *queue=next;*remote_subtitles=subtitles;Ok(())
}
const TRACK_LIST_OBSERVER: u64 = 1;
const CHAPTER_LIST_OBSERVER: u64 = 2;

struct PendingSeek {
    position: f64,
    issued_at: Instant,
}

impl PendingSeek {
    fn new(position: f64) -> Self {
        Self { position, issued_at: Instant::now() }
    }

    fn position(
        pending: &mut Option<Self>,
        now: Instant,
        seeking: impl FnOnce() -> Option<bool>,
    ) -> Option<f64> {
        let seek = pending.as_ref()?;
        // mpv can defer a precise seek for up to 300 ms after the previous
        // seek starts. During that gap it can still report seeking=false or
        // deliver a restart event for the previous target.
        if now.duration_since(seek.issued_at) < Duration::from_millis(350)
            || seeking() == Some(true)
        {
            Some(seek.position)
        } else {
            *pending = None;
            None
        }
    }
}

fn seek_exact(
    mpv: &mut ffi::Mpv,
    pending: &mut Option<PendingSeek>,
    position: f64,
) -> Result<(), AppError> {
    mpv.command(&["seek", &position.to_string(), "absolute+exact"])?;
    *pending = Some(PendingSeek::new(position));
    Ok(())
}

fn seek_step(
    mpv: &mut ffi::Mpv,
    pending: &mut Option<PendingSeek>,
    snapshot: &Snapshot,
    seconds: f64,
    duration: f64,
) -> Result<(), AppError> {
    let position = PendingSeek::position(pending, Instant::now(), || mpv.flag("seeking"))
        .unwrap_or_else(|| mpv.number("time-pos").unwrap_or(snapshot.position));
    let target = preferences::seek_target(position, seconds, duration);
    seek_exact(mpv, pending, target)
}

fn run_worker(
    owner: &Player,
    app: &tauri::AppHandle,
    host: VideoOutput,
    runtime: &std::path::Path,
    library: &Library,
    gateway: &Arc<Gateway>,
    mut queue: &mut Vec<PlayItem>,
    mut index: usize,
    mut queue_loop: bool,
    mut state: Snapshot,
    receiver: mpsc::Receiver<Message>,
    cancel: &CancellationToken,
    selection: &queue_load::QueueLoads,
) -> Result<(), AppError> {
    let mut mpv = match host {
        #[cfg(target_os = "macos")]
        VideoOutput::Embedded(host) => ffi::Mpv::new(runtime, Some(host))?,
        #[cfg(any(target_os = "linux", target_os = "windows"))]
        VideoOutput::Soia(target) => ffi::Mpv::soia(runtime, target)?,
        #[cfg(target_os = "linux")]
        VideoOutput::Software(target) => ffi::Mpv::software(runtime, target)?,
        #[cfg(not(any(target_os = "macos", target_os = "linux", target_os = "windows")))]
        _ => return Err(AppError::new("RENDER_PLATFORM", "Native video output is unavailable", false)),
    };
    let mut proxies = ProxyLease {
        gateway: gateway.clone(),
        urls: Vec::new(),
    };
    let observes_tracks = mpv.observe_changes("track-list", TRACK_LIST_OBSERVER);
    let observes_chapters = mpv.observe_changes("chapter-list", CHAPTER_LIST_OBSERVER);
    mpv.enable_error_log_classifier();
    let mut tracks_changed = true;
    let mut chapters_changed = true;
    let mut hdr = hdr::HdrOutput::default();
    #[cfg(target_os = "macos")]
    let sdr_cleanup_done = Arc::new(std::sync::atomic::AtomicBool::new(true));
    #[cfg(debug_assertions)]
    let mut audit = audit::Audit::new();
    state.engine_version = mpv.string("mpv-version").unwrap_or_default();
    log::info!("Player engine: {}", state.engine_version);
    let mut playback_defaults = preferences::current(app)?;
    let mut audio_monitor = dolby::Monitor::default();
    let mut first_load = true;
    let mut load_cancel = cancel.child_token();
    let mut published = Instant::now();
    let mut persisted = Instant::now();
    let mut loaded = false;
    let mut capture_captions = false;
    let mut intro_pending = false;
    let mut want_paused = false;
    let mut stopping = false;
    let mut hls_recoveries = 0usize;
    let mut diagnostic: Option<Incident> = None;
    let mut load_started = Instant::now();
    let mut recovery_position: Option<f64> = None;
    let mut pending_seek: Option<PendingSeek> = None;
    let mut remote_subtitles: Vec<Subtitle> = Vec::new();
    let mut sidecars = Sidecars::default();
    let mut ai_sub_leases: Vec<String> = Vec::new();
    let mut ai_bilingual_cues: Vec<subtitle_translate::SubtitleCue> = Vec::new();
    let mut ai_bilingual_path: Option<PathBuf> = None;
    let mut ai_bilingual_title = String::new();
    let mut ai_bilingual_font = String::new();
    let mut ai_bilingual_size: u32 = 55;
    let mut ai_translated_on_top = true;
    let mut ai_translation_cache_key: Option<String> = None;
    let subtitle_queue = state.session_id.clone();
    let mut recovery_tracks: Option<RecoveryTracks> = None;
    let mut last_tracks: Option<RecoveryTracks> = None;
    let mut pending_quality: Option<PendingQuality> = None;
    let quality_unavailable = || AppError::new("PLAYER_QUALITY", "无法播放所选画质，已尝试恢复原播放", true);
    'playback: while !stopping && !cancel.is_cancelled() {
        if let Some(request) = selection.take() {
            drop(diagnostic.take());
            if loaded {
                save(library, &queue[index], &state);
            }
            if let Some(change) = pending_quality.take() {
                let _ = change.reply.send(Err(quality::stale()));
            }
            index = request.index;
            load_cancel = request.cancel;
            if request.automatic { want_paused = false; }
            let new_attempt = !first_load || index != state.queue_index;
            if new_attempt {
                state.begin_item(app, &queue[index], crate::playback_diagnostics::now_ms());
            }
            first_load = false;
            state.queue_index = index;
            state.queue_recoverable = false;
            state.display_path = state.title.clone();
            state.position = 0.0;
            state.duration = 0.0;
            state.buffered_position = 0.0;
            state.cached_ranges.clear();
            state.buffering = false;
            state.video_ready = false;
            state.video_width = 0;
            state.video_height = 0;
            state.tracks.clear();
            state.chapters.clear();
            state.captions = panel::Captions::default();
            state.subtitle_translation = None;
            for lease in ai_sub_leases.drain(..) {
                crate::media_assets::discard_temporary("player", &lease);
            }
            ai_bilingual_cues.clear();
            ai_bilingual_path = None;
            ai_bilingual_title.clear();
            ai_translation_cache_key = None;
            state.cloud_quality = None;
            state.server_playback = None;
            state.server_media_source_id = None;
            state.server_selection = None;
            state.diagnostic_format = None;
            state.state = "loading".into();
            state.error = None;
            loaded = false;
            hls_recoveries = 0;
            recovery_position = None;
            pending_seek = None;
            recovery_tracks = None;
            last_tracks = None;
            remote_subtitles.clear();
            sidecars.reset(&mut mpv);
            owner.publish(app, state.clone());
            load_started = Instant::now();
            let result = load(&mut mpv, &queue[index], gateway, library, &mut proxies,
                &mut state, app, &load_cancel);
            if load_cancel.is_cancelled() {
                continue 'playback;
            }
            match result {
                Ok(defaults) => playback_defaults = defaults,
                Err(error) => {
                    let _ = mpv.command(&["stop"]);
                    proxies.clear();
                    if state.timing.open_at_ms.is_none() {
                        Incident::source_failure(app, &state, &queue[index].media.url, &error);
                    } else if !matches!(error.code, "CANCELLED" | "PLAYER_STOPPED" | "APP_CLOSING" | "PLAYBACK_LIMIT") {
                        let ctx = crate::playback_diagnostics::FailureContext::from_resolution(
                            &error, load_started.elapsed().as_millis() as u64,
                        );
                        if let Some(report) = Incident::start_with_context(
                            app, &state, &queue[index].media.url, "open_input", None, ctx,
                        ) { report.finish_failure(app, "open_input"); }
                    }
                    state.fail_load(error.message);
                    owner.publish(app, state.clone());
                }
            }
        }
        while let Ok(message) = receiver.try_recv() {
            match message {
                Message::SubtitleFile { target, title, path, reply } => {
                    let result = if let Err(error) = target.validate(&state) {
                        Err(error)
                    } else if !loaded {
                        Err(AppError::new("PLAYER_LOADING", "视频加载中，请稍后添加字幕", true))
                    } else {
                        let path_text = path.to_string_lossy();
                        mpv.command(&["sub-add", &path_text, "select", &title]).and_then(|_| {
                            let mut media = queue[index].media.clone();
                            media.file_id = crate::storage::identity(&path_text);
                            media.url = url::Url::from_file_path(&path)
                                .map_err(|_| AppError::new("SUBTITLE_PATH", "字幕路径无效", false))?.to_string();
                            media.headers.clear();
                            sidecars.primary = None;
                            sidecars.remember_local(&mpv, path_text.into_owned(), media.file_id.clone());
                            remote_subtitles.push(Subtitle { title, media });
                            state.tracks = tracks(&mpv);
                            owner.publish(app, state.clone());
                            Ok(())
                        })
                    };
                    let _ = reply.send(result);
                }
                Message::Appearance{session,key,value,reply}=>{let result=if state.session_id!=session{Err(AppError::new("SESSION_STALE","播放会话已变化",true))}else{mpv.set(&key,&value)};let _=reply.send(result);}
                Message::Reconcile(reply)=>{
                    let result=reconcile_queue(&mut queue,&mut remote_subtitles,&mut state,|media|gateway.canonical_media(media));
                    if result.is_ok(){owner.publish(app,state.clone());}
                    let _=reply.send(result);
                }
                #[cfg(any(target_os = "linux", target_os = "windows"))]
                Message::Resize(width, height) => mpv.resize_renderer(width, height),
                Message::Stop => {
                    stopping = true;
                    break;
                }
                Message::Panel { target, request, reply } => {
                    let result = if let Err(error) = target.validate(&state) {
                        Err(error)
                    } else if !loaded {
                        Err(AppError::new("PLAYER_LOADING", "视频加载中，请稍后调整", true))
                    } else {
                        panel::apply(&mut mpv, &state, request, &mut capture_captions)
                    };
                    let _ = reply.send(result);
                }
                Message::PanelStats { session, source, item, reply } => {
                    let result = (loaded && session == state.session_id
                        && source == state.source_id && item == state.item_id)
                        .then(|| panel::playback_stats(&mpv));
                    let _ = reply.send(result);
                }
                Message::CaptureNoteFrame { reply } => {
                    let frame = if loaded {
                        if let Some(raw) = mpv.screenshot_raw_max_side(960) {
                            Some(CapturedNoteImage::Raw(raw))
                        } else {
                            let tmp = std::env::temp_dir()
                                .join(format!("boxplayer-note-{}.png", uuid::Uuid::new_v4()));
                            let captured = tmp
                                .to_str()
                                .and_then(|target| {
                                    mpv.command(&["screenshot-to-file", target, "video"])
                                        .ok()
                                        .and_then(|_| std::fs::read(&tmp).ok())
                                })
                                .filter(|bytes| bytes.starts_with(b"\x89PNG\r\n\x1a\n"));
                            let _ = std::fs::remove_file(&tmp);
                            captured.map(CapturedNoteImage::Png)
                        }
                    } else {
                        None
                    };
                    let _ = reply.send(frame);
                }
                Message::UpdateSubtitleTranslation { session_id, translation } => {
                    if session_id == state.session_id {
                        state.subtitle_translation = translation;
                        owner.publish(app, state.clone());
                    }
                }
                Message::CaptureSubtitleSource { target, track_id, reply } => {
                    let result = if let Err(error) = target.validate(&state) {
                        Err(error)
                    } else if !loaded {
                        Err(AppError::new("PLAYER_LOADING", "请等待当前视频加载完成", true))
                    } else {
                        capture_subtitle_track(
                            &mpv,
                            &sidecars,
                            &queue[index],
                            &remote_subtitles,
                            proxies.urls.first().map(String::as_str),
                            track_id,
                        )
                    };
                    let _ = reply.send(result);
                }
                Message::InstallTranslatedSubtitles {
                    target,
                    bilingual_path,
                    bilingual_title,
                    translated_path,
                    translated_title,
                    original_track_id,
                    mode,
                    bilingual_font,
                    bilingual_size,
                    translated_on_top,
                    cache_key,
                    cues,
                    leases,
                    mut translation,
                    reply,
                } => {
                    let result = if let Err(error) = target.validate(&state) {
                        Err(error)
                    } else if !loaded {
                        Err(AppError::new("PLAYER_LOADING", "请等待当前视频加载完成", true))
                    } else {
                        install_translated_tracks(
                            &mut mpv,
                            &bilingual_path,
                            &bilingual_title,
                            &translated_path,
                            &translated_title,
                            original_track_id,
                            mode,
                        )
                        .map(|(bi_id, tr_id)| {
                            for lease in ai_sub_leases.drain(..) {
                                crate::media_assets::discard_temporary("player", &lease);
                            }
                            ai_sub_leases = leases;
                            ai_bilingual_cues = cues;
                            ai_bilingual_path = Some(bilingual_path);
                            ai_bilingual_title = bilingual_title;
                            ai_bilingual_font = bilingual_font;
                            ai_bilingual_size = bilingual_size;
                            ai_translated_on_top = translated_on_top;
                            ai_translation_cache_key = Some(cache_key);
                            translation.bilingual_track_id = Some(bi_id);
                            translation.translated_track_id = Some(tr_id);
                            translation.original_track_id = Some(original_track_id);
                            state.tracks = tracks(&mpv);
                            state.subtitle_translation = Some(translation);
                            owner.publish(app, state.clone());
                            (bi_id, tr_id)
                        })
                    };
                    let _ = reply.send(result);
                }
                Message::SetSubtitleTranslationMode {
                    target,
                    mode,
                    translated_on_top,
                    reply,
                } => {
                    let result = if let Err(error) = target.validate(&state) {
                        Err(error)
                    } else if !loaded {
                        Err(AppError::new("PLAYER_LOADING", "请等待当前视频加载完成", true))
                    } else if let Some(ref mut tr) = state.subtitle_translation {
                        if let Some(on_top) = translated_on_top {
                            if on_top != ai_translated_on_top {
                                ai_translated_on_top = on_top;
                                if let (Some(bi_path), Some(bi_id)) = (&ai_bilingual_path, tr.bilingual_track_id) {
                                    if !ai_bilingual_cues.is_empty() {
                                        let content = subtitle_translate::render_bilingual_ass(
                                            &ai_bilingual_cues,
                                            &ai_bilingual_font,
                                            ai_bilingual_size,
                                            on_top,
                                        );
                                        let _ = std::fs::write(bi_path, content);
                                        if mpv.command(&["sub-reload", &bi_id.to_string()]).is_err() {
                                            let _ = mpv.command(&["sub-remove", &bi_id.to_string()]);
                                            let bi_str = bi_path.to_string_lossy();
                                            if mpv.command(&["sub-add", &bi_str, "auto", &ai_bilingual_title]).is_ok() {
                                                if let Some(new_id) = find_external_sub_track_id(&mpv, bi_path) {
                                                    tr.bilingual_track_id = Some(new_id);
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                        let chosen_id = match mode {
                            subtitle_translate::SubtitleTranslationMode::Bilingual => tr.bilingual_track_id,
                            subtitle_translate::SubtitleTranslationMode::TranslatedOnly => tr.translated_track_id,
                            subtitle_translate::SubtitleTranslationMode::OriginalOnly => tr.original_track_id,
                        };
                        if let Some(sid) = chosen_id {
                            let _ = mpv.set("secondary-sid", "no");
                            mpv.set("sid", &sid.to_string()).map(|()| {
                                tr.mode = mode;
                            })
                        } else {
                            Err(AppError::new("TRACK_INVALID", "未找到对应的 AI 字幕轨道", false))
                        }
                    } else {
                        Err(AppError::new("SUBTITLE_NOT_TRANSLATED", "请先翻译当前字幕", false))
                    };
                    if result.is_ok() {
                        sidecars.primary = None;
                        state.tracks = tracks(&mpv);
                        owner.publish(app, state.clone());
                    }
                    let _ = reply.send(result);
                }
                Message::ClearSubtitleTranslation { target, reply } => {
                    let result = if let Err(error) = target.validate(&state) {
                        Err(error)
                    } else if !loaded {
                        Err(AppError::new("PLAYER_LOADING", "请等待当前视频加载完成", true))
                    } else {
                        if let Some(tr) = state.subtitle_translation.take() {
                            if let Some(orig_id) = tr.original_track_id {
                                let _ = mpv.set("sid", &orig_id.to_string());
                            }
                            if let Some(bi_id) = tr.bilingual_track_id {
                                let _ = mpv.command(&["sub-remove", &bi_id.to_string()]);
                            }
                            if let Some(tr_id) = tr.translated_track_id {
                                let _ = mpv.command(&["sub-remove", &tr_id.to_string()]);
                            }
                        }
                        for lease in ai_sub_leases.drain(..) {
                            crate::media_assets::discard_temporary("player", &lease);
                        }
                        ai_bilingual_cues.clear();
                        ai_bilingual_path = None;
                        ai_bilingual_title.clear();
                        state.tracks = tracks(&mpv);
                        owner.publish(app, state.clone());
                        Ok(ai_translation_cache_key.take())
                    };
                    let _ = reply.send(result);
                }
                Message::SwitchStream { expected, replacement, reply } => {
                    if expected.session_id != state.session_id || expected.item_id != state.item_id
                        || expected.source_id != state.source_id || expected.queue_index != state.queue_index
                        || expected.cloud_quality != state.cloud_quality || expected.server_playback != state.server_playback
                        || expected.timeline_revision != state.timeline_revision
                    {
                        let _ = reply.send(Err(quality::stale()));
                    } else if !loaded || pending_quality.is_some() || proxies.urls.is_empty() {
                        let _ = reply.send(Err(AppError::new("PLAYER_LOADING", "请等待当前视频加载完成", true)));
                    } else {
                        let position = mpv.number("time-pos").unwrap_or(state.position).max(0.0);
                        let tracks = RecoveryTracks::capture(&mpv, &sidecars);
                        sidecars.cancel_pending(&mut mpv);
                        match reload_stream(&mut mpv, gateway, playback_defaults.disk_cache, &replacement.proxy) {
                            Ok(()) => {
                                pending_quality = Some(PendingQuality {
                                    replacement, reply,
                                    started: Instant::now(),
                                });
                                recovery_position = Some(position);
                                recovery_tracks = Some(tracks);
                                state.position = position;
                                state.video_ready = false;
                                state.state = "loading".into();
                                state.error = None;
                                state.buffered_position = position;
                                state.cached_ranges.clear();
                                loaded = false;
                                pending_seek = None;
                                state.timeline_revision += 1;
                                owner.publish(app, state.clone());
                            }
                            Err(error) => {
                                let _ = mpv.set("pause", if want_paused { "yes" } else { "no" });
                                let _ = reply.send(Err(error));
                            }
                        }
                    }
                }
                Message::Control(control, reply) => {
                    if reply.is_closed() { continue; } // Do not execute an expired request later.
                    if !control.matches(&state) {
                        let _ = reply.send(Err(AppError::new("SESSION_STALE", "播放会话已变化", true)));
                        continue;
                    }
                    if control.targets_timeline() && (!loaded || load_cancel.is_cancelled()) {
                        let _ = reply.send(Err(AppError::new("PLAYER_LOADING", "请等待当前视频加载完成", true)));
                        continue;
                    }
                    let value = control.value.unwrap_or(0.0);
                    let result = match control.action.as_str() {
                        "pause" => {
                            let next = value != 0.0;
                            mpv.set("pause", if next { "yes" } else { "no" }).map(|()| want_paused = next)
                        }
                        "seek" | "seekRelative" | "seekForward" | "seekBackward" => {
                            let duration = if state.duration > 0.0 {
                                state.duration
                            } else {
                                mpv.number("duration").unwrap_or(0.0).max(0.0)
                            };
                            let result = match control.action.as_str() {
                                "seek" => seek_exact(&mut mpv, &mut pending_seek, value.clamp(0.0, duration)),
                                "seekRelative" => seek_step(&mut mpv, &mut pending_seek, &state, value, duration),
                                action => preferences::current(app).and_then(|latest| {
                                    let seconds = if action == "seekForward" {
                                        f64::from(latest.seek_forward_seconds)
                                    } else {
                                        -f64::from(latest.seek_backward_seconds)
                                    };
                                    seek_step(&mut mpv, &mut pending_seek, &state, seconds, duration)
                                }),
                            };
                            if result.is_ok() {
                                intro_pending = false;
                            }
                            result
                        }
                        "volume" => dolby::require_pcm(&mpv).and_then(|_| mpv.set("volume", &value.clamp(0.0, 100.0).to_string())),
                        "speed" => dolby::require_pcm(&mpv).and_then(|_| mpv.set("speed", &value.clamp(0.25, 4.0).to_string())),
                        "zoom" => mpv.set("video-zoom", &value.clamp(-4.0, 2.0).to_string()),
                        "aspect" => mpv.set(
                            "video-aspect-override",
                            if value < 0.0 {
                                "no".into()
                            } else {
                                value.clamp(0.1, 10.0).to_string()
                            }
                            .as_str(),
                        ),
                        "audioDelay" => {
                            mpv.set("audio-delay", &value.clamp(-30.0, 30.0).to_string())
                        }
                        "subDelay" => mpv.set("sub-delay", &value.clamp(-120.0, 120.0).to_string()),
                        "brightness" | "contrast" | "saturation" | "gamma" | "hue" => {
                            mpv.set(&control.action, &value.clamp(-100.0, 100.0).to_string())
                        }
                        "queueLoop" => { queue_loop = value != 0.0; Ok(()) },
                        "loop" => mpv.set("loop-file", if value != 0.0 { "inf" } else { "no" }),
                        "audio" => mpv.set("aid", &control.track_id.unwrap_or(-1).to_string()),
                        "subtitle" | "subtitleSecondary" => {
                            let id = if control.track_id == Some(-1) {
                                "no".to_string()
                            } else {
                                control.track_id.unwrap_or(-1).to_string()
                            };
                            let (property, planned) = if control.action == "subtitleSecondary" {
                                ("secondary-sid", &mut sidecars.secondary)
                            } else {
                                ("sid", &mut sidecars.primary)
                            };
                            let result = mpv.set(property, &id);
                            if result.is_ok() {
                                *planned = None;
                                if control.action == "subtitle" {
                                    if let (Some(tid), Some(ref mut tr)) = (control.track_id, state.subtitle_translation.as_mut()) {
                                        if tr.bilingual_track_id == Some(tid) {
                                            tr.mode = subtitle_translate::SubtitleTranslationMode::Bilingual;
                                        } else if tr.translated_track_id == Some(tid) {
                                            tr.mode = subtitle_translate::SubtitleTranslationMode::TranslatedOnly;
                                        } else if tr.original_track_id == Some(tid) {
                                            tr.mode = subtitle_translate::SubtitleTranslationMode::OriginalOnly;
                                        }
                                    }
                                }
                            }
                            result
                        }
                        "nextChapter" | "previousChapter" => {
                            let count = mpv.number("chapters").map(|n| n as i64).unwrap_or(0);
                            let current = mpv.number("chapter").map(|n| n as i64).unwrap_or(-1);
                            chapter_target(count, current, control.action == "nextChapter").and_then(|target| {
                                let position = mpv.number(&format!("chapter-list/{target}/time"));
                                mpv.set("chapter", &target.to_string()).map(|()| {
                                    pending_seek = position.map(PendingSeek::new);
                                    intro_pending = false;
                                })
                            })
                        }
                        _ => Ok(()),
                    };
                    let _ = reply.send(result);
                }
            }
        }
        if stopping {
            break;
        }
        if loaded {
            sidecars.poll(&mut mpv);
        }
        #[cfg(any(target_os = "linux", target_os = "windows"))]
        mpv.update_renderer();
        if pending_quality.as_ref().is_some_and(|change| change.started.elapsed() >= Duration::from_secs(35)) {
            let change = pending_quality.take().unwrap();
            let (mut attempt, mut ctx) = tauri::async_runtime::block_on(change.diagnostic(gateway, &state));
            ctx.capture_output(&mpv);
            refresh_diagnostic_format(&mpv, &mut attempt);
            Incident::record_failure_with_context(
                &mut diagnostic, app, &attempt, &queue[index].media.url,
                "open_input", None, ctx,
            );
            if let Some(report) = &mut diagnostic { report.retry("quality_rollback"); }
            let _ = change.reply.send(Err(quality_unavailable()));
            reload_stream(&mut mpv, gateway, playback_defaults.disk_cache, &proxies.urls[0])?;
        }
        let event = mpv.wait_playback_event(if cfg!(target_os = "linux") { 0.008 } else { 0.04 });
        if load_cancel.is_cancelled() {
            continue 'playback;
        }
        if !event.is_null() {
            unsafe {
                match (*event).id {
                    ffi::EVENT_PROPERTY_CHANGE => match (*event).userdata {
                        TRACK_LIST_OBSERVER => tracks_changed = true,
                        CHAPTER_LIST_OBSERVER => chapters_changed = true,
                        _ => {}
                    },
                    ffi::EVENT_QUEUE_OVERFLOW => {
                        tracks_changed = true;
                        chapters_changed = true;
                    }
                    ffi::EVENT_COMMAND_REPLY => {
                        sidecars.complete(&mut mpv, (*event).userdata, (*event).error >= 0);
                    }
                    ffi::EVENT_START_FILE if state.accepts_load_events() => {
                        sidecars.reset(&mut mpv);
                        state.video_ready = false;
                        state.timing.observe_wait(false, Instant::now());
                    }
                    ffi::EVENT_PLAYBACK_RESTART if loaded => {
                        #[cfg(any(target_os = "linux", target_os = "windows"))]
                        mpv.update_renderer();
                        state.video_ready = true;
                        state.timing.restart_at_ms.get_or_insert_with(crate::playback_diagnostics::now_ms);
                    }
                    ffi::EVENT_FILE_LOADED if state.accepts_load_events() => {
                        if pending_quality.is_some() {
                            let position = recovery_position.unwrap_or(0.0);
                            if position > 0.0 && seek_exact(&mut mpv, &mut pending_seek, position).is_err() {
                                let change = pending_quality.take().unwrap();
                                let _ = change.reply.send(Err(quality_unavailable()));
                                reload_stream(&mut mpv, gateway, playback_defaults.disk_cache, &proxies.urls[0])?;
                                continue;
                            }
                            recovery_position = None;
                        }
                        let mut completed_quality = pending_quality.take();
                        if let Some(change) = &mut completed_quality {
                            for previous in proxies.urls.drain(..) {
                                tauri::async_runtime::block_on(gateway.revoke(&previous));
                            }
                            proxies.urls.push(change.replacement.proxy.clone());
                            hls_recoveries = 0;
                            if let Some(subtitles) = change.replacement.subtitles.take() {
                                let server_prefix = format!("{}:subtitle:", state.item_id);
                                remote_subtitles.retain(|subtitle| !subtitle.media.file_id.starts_with(&server_prefix));
                                remote_subtitles.extend(subtitles);
                            }
                        }
                        // An opaque source may only reveal its playlist MIME during load.
                        if mpv.string("file-format").is_some_and(|format| format.contains("hls"))
                            || proxies.urls.first().is_some_and(|url| tauri::async_runtime::block_on(gateway.is_hls(url)))
                        {
                            mpv.set("cache-on-disk", "no")?;
                            state.cached_ranges.clear();
                        }
                        audio_monitor = dolby::Monitor::default();
                        loaded = true;
                        state.buffering = false;
                        tracks_changed = true;
                        chapters_changed = true;
                        refresh_diagnostic_format(&mpv, &mut state);
                        if let Some(position) = recovery_position.take() {
                            intro_pending=false; // Recovery restores the session, not per-file start defaults.
                            seek_exact(&mut mpv, &mut pending_seek, position)?;
                        } else { intro_pending=completed_quality.is_none() && !state.note_seek_applied; }
                        let fresh = gateway.take_subtitles(&queue[index].media);
                        if !fresh.is_empty() {
                            remote_subtitles = fresh
                        }
                        let selection = queue[index].tracks.as_ref();
                        let selected_subtitle = selection.and_then(|tracks| tracks.subtitle.as_ref());
                        let subtitle_change = completed_quality.as_ref()
                            .and_then(|change| change.replacement.track)
                            .filter(|track| track.kind == crate::server_playback::TrackKind::Subtitle);
                        let external_id = if let Some(track) = subtitle_change {
                            Some(format!("{}:subtitle:{}", state.item_id, track.index))
                        } else {
                            selected_subtitle.and_then(|track| track.external_id.as_ref())
                                .map(|id| format!("{}:subtitle:{id}", queue[index].media.file_id))
                        };
                        sidecars.primary = external_id.clone().map(SidecarSelection::File)
                            .or_else(|| selected_subtitle.is_none().then_some(SidecarSelection::First));
                        if let Some(mut selection) = recovery_tracks.take() {
                            sidecars.primary = selection.external_subtitle.take();
                            sidecars.secondary = selection.external_secondary.take();
                            if sidecars.primary.is_some() {
                                selection.subtitle = None;
                            }
                            if sidecars.secondary.is_some() {
                                selection.secondary_subtitle = None;
                            }
                            if let Some(track) = completed_quality.as_ref().and_then(|change| change.replacement.track) {
                                match track.kind {
                                    crate::server_playback::TrackKind::Audio => selection.audio = Some("auto".into()),
                                    crate::server_playback::TrackKind::Subtitle => {
                                        sidecars.primary = external_id.filter(|id| track.index >= 0 &&
                                            queue[index].subtitles.iter().chain(remote_subtitles.iter())
                                                .any(|subtitle| subtitle.media.file_id == *id))
                                            .map(SidecarSelection::File);
                                        selection.subtitle = if track.index == -1 {
                                            Some("no".into())
                                        } else if sidecars.primary.is_none() {
                                            Some("auto".into())
                                        } else {
                                            None
                                        };
                                    }
                                }
                            }
                            if completed_quality.as_ref().and_then(|change| change.replacement.context.as_ref())
                                .is_some_and(|context| context.plex_segmented_subtitle) {
                                sidecars.primary = None;
                                selection.subtitle = Some("auto".into());
                            }
                            selection.restore(&mut mpv)?
                        } else if let Some(selection) = selection {
                            selection.apply_embedded(&mut mpv)?;
                        }
                        let discovery = queue[index].subtitle_discovery.clone().map(|hint| {
                            let app = app.clone();
                            let queue_id = subtitle_queue.clone();
                            let media = queue[index].media.clone();
                            Box::pin(async move {
                                crate::commands::discover_media_subtitles(&app, queue_id, media, hint).await
                            }) as sidecars::DiscoveryTask
                        });
                        let mut initial_subtitles: Vec<Subtitle> = queue[index]
                            .subtitles
                            .iter()
                            .chain(remote_subtitles.iter())
                            .cloned()
                            .collect();
                        for (saved_title, saved_path) in crate::subtitle_tools::saved_user_subtitles(
                            app,
                            &queue[index].media.source_id,
                            &queue[index].media.file_id,
                        ) {
                            if let Ok(file_url) = url::Url::from_file_path(&saved_path) {
                                let mut media = queue[index].media.clone();
                                media.file_id = crate::storage::identity(&saved_path.to_string_lossy());
                                media.url = file_url.to_string();
                                media.headers.clear();
                                initial_subtitles.push(Subtitle { title: saved_title, media });
                            }
                        }
                        sidecars.start(
                            gateway.clone(), &load_cancel,
                            initial_subtitles,
                            discovery,
                        );
                        if completed_quality.is_none()
                            && playback_defaults.resume_mode == "ask"
                            && state.resumed_from.is_some()
                        {
                            want_paused = true;
                            intro_pending = false;
                        }
                        mpv.set("pause", if want_paused { "yes" } else { "no" })?;
                        state.state = if want_paused { "paused" } else { "playing" }.into();
                        if let Some(change) = completed_quality {
                            state.cloud_quality = Some(change.replacement.quality);
                            state.server_playback = change.replacement.context;
                            owner.publish(app, state.clone());
                            let _ = change.reply.send(Ok(()));
                        }
                        log::info!("Player file loaded into native view");
                    }
                    ffi::EVENT_END_FILE if state.accepts_load_events() => {
                        if !(*event).data.is_null() {
                            let end = &*((*event).data as *const ffi::EndFile);
                            if pending_quality.is_some() {
                                if end.error < 0 {
                                    let change = pending_quality.take().unwrap();
                                    let (mut attempt, mut ctx) = tauri::async_runtime::block_on(change.diagnostic(gateway, &state));
                                    ctx.supplement_mpv_error(mpv.take_last_error_class());
                                    ctx.capture_output(&mpv);
                                    refresh_diagnostic_format(&mpv, &mut attempt);
                                    Incident::record_failure_with_context(
                                        &mut diagnostic, app, &attempt, &queue[index].media.url,
                                        "open_input", Some(end.error), ctx,
                                    );
                                    if let Some(report) = &mut diagnostic { report.retry("quality_rollback"); }
                                    let _ = change.reply.send(Err(quality_unavailable()));
                                    reload_stream(&mut mpv, gateway, playback_defaults.disk_cache, &proxies.urls[0])?;
                                }
                                continue;
                            }
                            if end.error < 0 {
                                let stage = if loaded { "during_playback" } else { "open_input" };
                                let gw_diag = proxies
                                    .urls
                                    .first()
                                    .and_then(|url| tauri::async_runtime::block_on(gateway.last_diagnostic_snapshot(url)));
                                let elapsed_ms = Some(load_started.elapsed().as_millis().min(u32::MAX as u128) as u32);
                                let mut ctx = crate::playback_diagnostics::FailureContext::from_gateway(gw_diag, elapsed_ms);
                                ctx.supplement_mpv_error(mpv.take_last_error_class());
                                ctx.capture_output(&mpv);
                                let retry_start = can_retry_initial_load(end.error, &ctx);
                                let response_hint = invalid_media_hint(end.error, &ctx);
                                refresh_diagnostic_format(&mpv, &mut state);
                                Incident::record_failure_with_context(
                                    &mut diagnostic, app, &state, &queue[index].media.url,
                                    stage, Some(end.error), ctx,
                                );
                                if !loaded
                                    && ffi::is_iso_fallback_error(end.error)
                                    && mpv.retry_non_bluray_iso(end.playlist_entry_id)?
                                {
                                    if let Some(report) = &mut diagnostic { report.retry("iso_reader"); }
                                    log::info!("Retrying ISO through the regular media reader");
                                    continue;
                                }
                                let recovery = proxies
                                    .urls
                                    .first()
                                    .filter(|_| hls_recoveries < 2)
                                    .filter(|url| {
                                        tauri::async_runtime::block_on(
                                            gateway.take_hls_recovery(url),
                                        )
                                    })
                                    .cloned();
                                if let Some(url) = recovery {
                                    if let Some(report) = &mut diagnostic { report.retry("hls_session"); }
                                    hls_recoveries += 1;
                                    // Reuse the native resource holding the renewed session;
                                    // registering the queue's original URL would revive the expired session.
                                    let position = state.position.max(0.0);
                                    recovery_position = Some(position);
                                    recovery_tracks = Some(
                                        last_tracks
                                            .clone()
                                            .unwrap_or_else(|| RecoveryTracks::capture(&mpv, &sidecars)),
                                    );
                                    sidecars.cancel_pending(&mut mpv);
                                    state.cached_ranges.clear();
                                    loaded = false;
                                    pending_seek = None;
                                    reload_stream(&mut mpv, gateway, playback_defaults.disk_cache, &url)?;
                                    state.timeline_revision += 1;
                                    state.video_ready = false;
                                    state.state = "loading".into();
                                    state.error = None;
                                    owner.publish(app, state.clone());
                                } else {
                                    let mut refresh_failure: Option<String> = None;
                                    if retry_start
                                        && !loaded
                                        && recovery_position.is_none()
                                        && state.cloud_quality.is_none()
                                    {
                                        if let Some(url) = proxies.urls.first() {
                                            let refresh_started = Instant::now();
                                            match tauri::async_runtime::block_on(source_or_stop(
                                                &load_cancel, retry_initial_load(
                                                    &mut mpv, gateway, url, state.position,
                                                    is_remote_disc(&queue[index]),
                                                ),
                                            )) {
                                                Ok(true) => {
                                                    if let Some(report) = &mut diagnostic { report.retry("refresh_link"); }
                                                    log::info!("Retrying initial media load with a refreshed link");
                                                    continue;
                                                }
                                                Ok(false) => {}
                                                Err(_) if cancel.is_cancelled() => break 'playback,
                                                Err(_) if load_cancel.is_cancelled() => continue 'playback,
                                                Err(error) => {
                                                    log::warn!("Initial media refresh failed: {}", error.code);
                                                    if let Some(report) = &mut diagnostic {
                                                        report.refresh_rejected(&state, &error, refresh_started.elapsed());
                                                    }
                                                    refresh_failure = Some(error.message);
                                                }
                                            }
                                        }
                                    }
                                    if let Some(report) = diagnostic.take() { report.finish_failure(app, stage); }
                                    let upstream_reason = proxies.urls.first().and_then(|url| {
                                        tauri::async_runtime::block_on(gateway.last_failure_reason(url))
                                    });
                                    let display_error = format_playback_failure_error(
                                        end.error,
                                        upstream_reason.as_deref().or(response_hint),
                                        refresh_failure.as_deref(),
                                    );
                                    log::warn!("Media playback ended with mpv error {}: {}", end.error, display_error);
                                    // Stop internal playlist retries after recovery is exhausted.
                                    // A new selection clears error and accepts load events again.
                                    state.fail_load(display_error);
                                    loaded = false;
                                    pending_seek = None;
                                    let _ = mpv.command(&["stop"]);
                                    proxies.clear();
                                    owner.publish(app, state.clone());
                                }
                            } else if end.reason == 0 {
                                if loaded && state.video_ready {
                                    if let Some(report) = diagnostic.take() {
                                        let mut ctx = crate::playback_diagnostics::FailureContext::default();
                                        ctx.capture_output(&mpv);
                                        report.recovered(&state, ctx);
                                    }
                                }
                                state.cached_ranges.clear();
                                state.state = "ended".into();
                            }
                        }
                    }
                    1 => stopping = true,
                    _ => {}
                }
            }
        }
        if loaded && published.elapsed() >= Duration::from_millis(250) {
            let _ = PendingSeek::position(&mut pending_seek, Instant::now(), || mpv.flag("seeking"));
            if let Some(v) = mpv.number("time-pos") {
                state.position = v.max(0.0)
            }
            if let Some(v) = mpv.number("duration") {
                state.duration = v.max(0.0)
            }
            if intro_pending {
                let delegates_to_segments = state.server_media_source_id.is_some() || playback_defaults.community_segments;
                if delegates_to_segments {
                    intro_pending = false;
                } else if let Some(target)=preferences::loaded_start_position(&playback_defaults,state.position,state.duration) {
                    intro_pending=false;
                    if (target-state.position).abs()>0.05 {
                        seek_exact(&mut mpv, &mut pending_seek, target)?;
                        state.position=target;
                    }
                }
            }
            state.cached_ranges = if playback_defaults.disk_cache && state.state != "ended" {
                active_disk_ranges(&mpv, state.duration)
            } else {
                Vec::new()
            };
            state.buffered_position = mpv
                .number("demuxer-cache-time")
                .filter(|v| v.is_finite())
                .unwrap_or(state.position)
                .max(state.position)
                .min(state.duration.max(0.0));
            state.audio_output_format = audio_monitor.poll(&mut mpv);
            state.volume = mpv.number("volume").unwrap_or(state.volume);
            state.speed = mpv.number("speed").unwrap_or(state.speed);
            state.video_width = mpv.number("width").unwrap_or(0.0) as u32;
            state.video_height = mpv.number("height").unwrap_or(0.0) as u32;
            if tracks_changed || !observes_tracks {
                state.tracks = tracks(&mpv);
                tracks_changed = false;
            }
            if chapters_changed || !observes_chapters {
                state.chapters = panel::chapters(&mpv);
                chapters_changed = false;
            }
            state.captions = panel::captions(&mpv, capture_captions);
            if capture_captions {
                if let Some(ref tr) = state.subtitle_translation {
                    if tr.mode == subtitle_translate::SubtitleTranslationMode::Bilingual {
                        if let Some(bi_id) = tr.bilingual_track_id {
                            if mpv.number("sid").map(|v| v as i64) == Some(bi_id) {
                                state.captions.primary_bilingual = lookup_active_bilingual_caption(
                                    &ai_bilingual_cues,
                                    &mpv,
                                    state.position,
                                );
                            }
                        }
                    }
                }
            }
            if state.state != "error" {
                last_tracks = Some(RecoveryTracks::capture(&mpv, &sidecars));
            }
            if state.state != "error" {
                state.state = if mpv.flag("eof-reached") == Some(true) {
                    "ended"
                } else if mpv.flag("pause") == Some(true) {
                    "paused"
                } else {
                    "playing"
                }
                .into();
            }
            let delegates_outro_to_segments = state.server_media_source_id.is_some() || playback_defaults.community_segments;
            if !delegates_outro_to_segments && preferences::outro_reached(&playback_defaults,state.position,state.duration,state.state=="playing") {
                // Use the existing ended/queue path and persisted completion semantics.
                // Do not overwrite a user's paused state or skip very short clips in full.
                mpv.set("pause","yes")?;
                seek_exact(&mut mpv, &mut pending_seek, state.duration)?;
                state.position=state.duration;state.state="ended".into();
            }
            state.buffering = state.state == "playing" && mpv.flag("paused-for-cache") == Some(true);
            state.timing.observe_wait(state.buffering, Instant::now());
            if diagnostic.as_mut().is_some_and(|report| report.observes_recovery(&state)) {
                if let Some(report) = diagnostic.take() {
                    let mut ctx = crate::playback_diagnostics::FailureContext::default();
                    ctx.capture_output(&mpv);
                    report.recovered(&state, ctx);
                }
            }
            #[cfg(target_os = "macos")]
            let was_hdr = hdr.enabled();
            if loaded {
                if let Err(error) = hdr.update(&mut mpv) {
                    state.error = Some(format!("HDR output routing failed: {}", error.message));
                }
            }
            #[cfg(target_os = "macos")]
            {
                if loaded && was_hdr && !hdr.enabled() {
                    sdr_cleanup_done.store(false, std::sync::atomic::Ordering::Release);
                }
                if !hdr.enabled() && !sdr_cleanup_done.load(std::sync::atomic::Ordering::Acquire) {
                    native_output_macos::clear_sdr_metadata(app, sdr_cleanup_done.clone());
                }
            }
            #[cfg(debug_assertions)]
            audit.tick(&mpv, &state, app);
            owner.publish(app, state.clone());
            published = Instant::now();
            if let Some(next) = (state.state == "ended").then(|| next_queue_index(index,queue.len(),queue_loop)).flatten() {
                selection.advance(next, &load_cancel);
            }
        }
        if loaded && persisted.elapsed() >= Duration::from_secs(2) {
            save(library, &queue[index], &state);
            persisted = Instant::now();
        }
    }
    if loaded {
        if let Some(position) = mpv.number("time-pos") {
            state.position = position
        }
        if let Some(duration) = mpv.number("duration") {
            state.duration = duration
        }
        save(library, &queue[index], &state);
    }
    sidecars.reset(&mut mpv);
    for lease in ai_sub_leases.drain(..) {
        crate::media_assets::discard_temporary("player", &lease);
    }
    ai_bilingual_cues.clear();
    drop(proxies);
    // Destroy mpv before its host window; native render callbacks can synchronously touch AppKit.
    drop(mpv);
    state.cached_ranges.clear();
    state.state = "idle".into();
    owner.publish(app, state);
    Ok(())
}
fn next_queue_index(index:usize,length:usize,repeat:bool)->Option<usize>{
    if length==0||index>=length{return None}
    if index+1<length{Some(index+1)}else if repeat{Some(0)}else{None}
}

fn capture_subtitle_track(
    mpv: &ffi::Mpv,
    sidecars: &Sidecars,
    item: &PlayItem,
    remote_subtitles: &[Subtitle],
    proxy_url: Option<&str>,
    requested_track_id: Option<i64>,
) -> Result<subtitle_translate::CapturedSubtitleTrack, AppError> {
    let list = mpv
        .json("track-list")
        .and_then(|v| v.as_array().cloned())
        .unwrap_or_default();
    let sub_tracks: Vec<&serde_json::Value> = list
        .iter()
        .filter(|t| t["type"].as_str() == Some("sub"))
        .collect();
    if sub_tracks.is_empty() {
        return Err(AppError::new(
            "SUBTITLE_MISSING",
            "当前视频没有可翻译的字幕轨道，请先加载或搜索文本字幕",
            false,
        ));
    }
    let secondary_sid = mpv.number("secondary-sid").map(|v| v as i64);
    let picked = if let Some(tid) = requested_track_id {
        sub_tracks
            .iter()
            .copied()
            .find(|t| t["id"].as_i64() == Some(tid))
            .ok_or_else(|| AppError::new("TRACK_INVALID", "未找到指定的字幕轨道", false))?
    } else {
        sub_tracks
            .iter()
            .copied()
            .find(|t| {
                t["selected"].as_bool() == Some(true) && t["id"].as_i64() != secondary_sid
            })
            .or_else(|| {
                sub_tracks.iter().copied().find(|t| {
                    !subtitle_container::is_bitmap_subtitle_codec(
                        t["codec"].as_str().unwrap_or(""),
                    )
                })
            })
            .unwrap_or(sub_tracks[0])
    };
    let tid = picked["id"]
        .as_i64()
        .ok_or_else(|| AppError::new("TRACK_INVALID", "字幕轨道标识无效", false))?;
    let external = picked["external"].as_bool() == Some(true);
    let sub_ordinal = sub_tracks
        .iter()
        .filter(|t| t["external"].as_bool() != Some(true))
        .position(|t| t["id"].as_i64() == Some(tid))
        .unwrap_or(0);
    let sidecar_media = if external {
        sidecars.external_file_id(tid).and_then(|fid| {
            item.subtitles
                .iter()
                .chain(remote_subtitles.iter())
                .find(|s| s.media.file_id == fid)
                .map(|s| s.media.clone())
        })
    } else {
        None
    };
    let media_url = proxy_url
        .map(str::to_owned)
        .or_else(|| mpv.string("path"));
    Ok(subtitle_translate::CapturedSubtitleTrack {
        track_id: tid,
        codec: picked["codec"].as_str().unwrap_or("").to_string(),
        language: picked["lang"].as_str().unwrap_or("").to_string(),
        title: picked["title"].as_str().unwrap_or("").to_string(),
        external,
        external_filename: picked["external-filename"].as_str().map(str::to_owned),
        src_id: picked["src-id"].as_i64(),
        sub_ordinal,
        media_url,
        sidecar_media,
    })
}

fn find_external_sub_track_id(mpv: &ffi::Mpv, path: &std::path::Path) -> Option<i64> {
    let list = mpv.json("track-list")?;
    let array = list.as_array()?;
    array
        .iter()
        .rev()
        .filter(|t| t["type"].as_str() == Some("sub"))
        .find(|t| {
            t["external-filename"]
                .as_str()
                .is_some_and(|f| std::path::Path::new(f) == path)
        })
        .or_else(|| {
            array
                .iter()
                .rev()
                .find(|t| t["type"].as_str() == Some("sub") && t["external"].as_bool() == Some(true))
        })?["id"]
        .as_i64()
}

fn install_translated_tracks(
    mpv: &mut ffi::Mpv,
    bilingual_path: &std::path::Path,
    bilingual_title: &str,
    translated_path: &std::path::Path,
    translated_title: &str,
    original_track_id: i64,
    mode: subtitle_translate::SubtitleTranslationMode,
) -> Result<(i64, i64), AppError> {
    let bi_str = bilingual_path.to_string_lossy();
    mpv.command(&["sub-add", &bi_str, "auto", bilingual_title])?;
    let bi_id = find_external_sub_track_id(mpv, bilingual_path)
        .ok_or_else(|| AppError::new("SUBTITLE_ADD", "无法读取双语字幕轨道 ID", true))?;

    let tr_str = translated_path.to_string_lossy();
    mpv.command(&["sub-add", &tr_str, "auto", translated_title])?;
    let tr_id = find_external_sub_track_id(mpv, translated_path)
        .ok_or_else(|| AppError::new("SUBTITLE_ADD", "无法读取译文字幕轨道 ID", true))?;

    let _ = mpv.set("secondary-sid", "no");
    let target_sid = match mode {
        subtitle_translate::SubtitleTranslationMode::Bilingual => bi_id,
        subtitle_translate::SubtitleTranslationMode::TranslatedOnly => tr_id,
        subtitle_translate::SubtitleTranslationMode::OriginalOnly => original_track_id,
    };
    mpv.set("sid", &target_sid.to_string())?;
    Ok((bi_id, tr_id))
}

fn lookup_active_bilingual_caption(
    cues: &[subtitle_translate::SubtitleCue],
    mpv: &ffi::Mpv,
    fallback_pos: f64,
) -> Option<[String; 2]> {
    if cues.is_empty() {
        return None;
    }
    let pos = mpv.number("time-pos").unwrap_or(fallback_pos);
    let delay = mpv.number("sub-delay").unwrap_or(0.0);
    let sub_ms = ((pos - delay).max(0.0) * 1000.0) as u64;
    let active: Vec<&subtitle_translate::SubtitleCue> = cues
        .iter()
        .filter(|c| sub_ms >= c.start_ms && sub_ms <= c.end_ms)
        .collect();
    if active.is_empty() {
        return None;
    }
    let translated = active
        .iter()
        .filter_map(|c| c.translated.as_deref().or(Some(c.text.as_str())))
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("\n");
    let original = active
        .iter()
        .map(|c| c.text.as_str())
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("\n");
    if translated.is_empty() && original.is_empty() {
        None
    } else {
        Some([translated, original])
    }
}
#[cfg(test)]
mod queue_mode_tests {
    use super::next_queue_index;
    #[test]
    fn looping_a_category_advances_then_wraps_instead_of_repeating_the_first_file(){
        assert_eq!(next_queue_index(0,3,true),Some(1));
        assert_eq!(next_queue_index(1,3,true),Some(2));
        assert_eq!(next_queue_index(2,3,true),Some(0));
        assert_eq!(next_queue_index(2,3,false),None);
        assert_eq!(next_queue_index(0,1,true),Some(0));
        assert_eq!(next_queue_index(0,0,true),None);
    }
}
#[tauri::command]
pub async fn player_coreaudio_dolby(app: tauri::AppHandle) -> Option<String> {
    let runtime = runtime_directory(&app);
    tauri::async_runtime::spawn_blocking(move || {
        ffi::Mpv::new(&runtime, None).ok()?.string("coreaudio-dolby-formats")
    }).await.ok().flatten()
}

#[cfg(any(target_os = "windows", test))]
fn windows_runtime_directory(override_dir: Option<PathBuf>, bundled: PathBuf, renderer: Option<&str>) -> PathBuf {
    let complete = |dir: &std::path::Path| {
        dir.join(ffi::RUNTIME_LIBRARY).is_file()
            && renderer.is_none_or(|name| dir.join(name).is_file())
    };
    if let Some(dir) = override_dir {
        // Select one complete runtime. Never mix DLLs or search PATH.
        if complete(&dir) || !complete(&bundled) {
            return dir;
        }
    }
    bundled
}

pub fn runtime_directory(app: &tauri::AppHandle) -> PathBuf {
    runtime_directory_for(app, None)
}

pub fn video_runtime_directory(app: &tauri::AppHandle) -> PathBuf {
    #[cfg(target_os = "windows")]
    return runtime_directory_for(app, Some(soia::LIBRARY_NAME));
    #[cfg(not(target_os = "windows"))]
    runtime_directory(app)
}

fn runtime_directory_for(app: &tauri::AppHandle, _renderer: Option<&str>) -> PathBuf {
    let override_dir = std::env::var_os("BOXPLAYER_MPV_RUNTIME").map(PathBuf::from);
    #[cfg(not(target_os = "windows"))]
    if let Some(path) = override_dir {
        return path;
    }
    let bundled = app
        .path()
        .resource_dir()
        .unwrap_or_default()
        .join("runtime");
    #[cfg(not(target_os = "windows"))]
    if bundled.join(ffi::RUNTIME_LIBRARY).is_file() {
        return bundled;
    }
    #[cfg(target_os = "macos")]
    return PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.local/runtime/macos");
    #[cfg(target_os = "windows")]
    return windows_runtime_directory(override_dir, bundled, _renderer);
    #[cfg(target_os = "linux")]
    PathBuf::new()
}
pub fn configure_vulkan() {
    #[cfg(target_os = "macos")]
    {
        let mut candidates = Vec::new();
        if let Some(path) = std::env::var_os("BOXPLAYER_MPV_RUNTIME") {
            candidates.push(PathBuf::from(path));
        }
        if let Ok(exe) = std::env::current_exe() {
            if let Some(parent) = exe.parent() {
                candidates.push(parent.join("../Resources/runtime"));
            }
        }
        candidates.push(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.local/runtime/macos"));
        if let Some(icd) = candidates
            .into_iter()
            .map(|p| p.join("MoltenVK_icd.json"))
            .find(|p| p.exists())
        {
            std::env::set_var("VK_DRIVER_FILES", &icd);
            std::env::set_var("VK_ICD_FILENAMES", &icd);
        }
    }
}
pub(crate) enum VideoOutput {
    #[cfg(target_os = "macos")]
    Embedded(usize),
    #[cfg(not(any(target_os = "macos", target_os = "linux", target_os = "windows")))]
    Unsupported,
    #[cfg(any(target_os = "linux", target_os = "windows"))]
    Soia(soia::Target),
    #[cfg(target_os = "linux")]
    Software(software_linux::Target),
}

pub async fn render_host(window: tauri::WebviewWindow) -> Result<VideoOutput, AppError> {
    #[cfg(target_os = "macos")]
    {
        let (send, receive) = tokio::sync::oneshot::channel();
        let cloned = window.clone();
        window
            .run_on_main_thread(move || {
                use objc2_app_kit::NSWindow;
                let result = cloned
                    .ns_window()
                    .ok()
                    .and_then(|ptr| unsafe { (&*(ptr as *const NSWindow)).contentView() })
                    .map(|view| (&*view as *const objc2_app_kit::NSView) as usize)
                    .ok_or_else(|| {
                        AppError::new("RENDER_HOST", "Unable to get the native video host", true)
                    });
                let _ = send.send(result);
            })
            .map_err(|_| {
                AppError::new(
                    "RENDER_HOST",
                    "Unable to initialize native video host",
                    true,
                )
            })?;
        receive
            .await
            .map_err(|_| AppError::new("RENDER_HOST", "Native window closed", true))?
            .map(VideoOutput::Embedded)
    }
    #[cfg(any(target_os = "linux", target_os = "windows"))]
    {
        let (send, receive) = tokio::sync::oneshot::channel();
        let target_window = window.clone();
        window.run_on_main_thread(move || {
            #[cfg(target_os = "windows")]
            let target = soia::target(&target_window).map(VideoOutput::Soia);
            #[cfg(target_os = "linux")]
            let target = software_linux::target(&target_window);
            let _ = send.send(target);
        }).map_err(|_| AppError::new("RENDER_HOST", "无法读取播放窗口", true))?;
        receive.await
            .map_err(|_| AppError::new("RENDER_HOST", "播放窗口已关闭", true))?
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux", target_os = "windows")))]
    {
        let _ = window;
        Err(AppError::new(
            "RENDER_PLATFORM",
            "Native embedding on this platform is pending target-platform validation",
            false,
        ))
    }
}
#[cfg(test)]
mod hls_fmp4_test;
#[cfg(test)]
#[path = "integration_tests.rs"]
mod integration_tests;

#[cfg(test)]
mod playback_source_tests {
    use super::*;

    fn media(account: &str, url: &str) -> ResolvedMedia {
        ResolvedMedia {
            schema_version: 1, source_id: "synthetic-source".into(), account_id: account.into(),
            file_id: "synthetic-item".into(), url: url.into(),
            headers: Default::default(), expires_at: None,
        }
    }

    fn item(account: &str, url: &str) -> PlayItem {
        PlayItem {
            direct_file: false, media: media(account, url), title: "Synthetic title".into(),
            subtitles: vec![], subtitle_discovery: None, tracks: None, server_resume: None,
        }
    }

    #[test]
    fn category_uses_original_source_before_resolution() {
        for provider in ["emby", "jellyfin", "plex"] {
            assert_eq!(PlaybackSource::classify(&media("fixture", "boxplayer-queue:"), Some(provider)), PlaybackSource::MediaServer);
        }
        for provider in ["smb", "nfs", "ftp", "webdav", "alist", "openlist"] {
            assert_eq!(PlaybackSource::classify(&media("fixture", "boxplayer-queue:"), Some(provider)), PlaybackSource::Nas);
        }
        for provider in ["aliyun", "alipan-open", "baidu", "123", "115", "quark", "pikpak", "onedrive", "dropbox", "box", "google", "139", "189", "guangya"] {
            assert_eq!(PlaybackSource::classify(&media("fixture", "boxplayer-queue:"), Some(provider)), PlaybackSource::Cloud);
        }
        assert_eq!(PlaybackSource::classify(&media("local", "file:///fixture/movie.mkv"), None), PlaybackSource::Local);
        assert_eq!(PlaybackSource::classify(&media("public", "https://example.invalid/movie"), None), PlaybackSource::Web);
        assert_eq!(PlaybackSource::classify(&media("fixture", "https://example.invalid/movie"), None), PlaybackSource::Unknown);
        assert_eq!(PlaybackSource::classify(&media("fixture", "boxplayer-queue:"), Some("not-a-source")), PlaybackSource::Unknown);
        assert_eq!(PlaybackSource::classify(&media("fixture", "smb://example.invalid/video"), None), PlaybackSource::Nas);
    }

    #[test]
    fn selected_item_category_survives_early_error_and_changes_with_next_item() {
        let mut state = Snapshot::default();
        assert_eq!(state.playback_source, PlaybackSource::Unknown);
        let first = item("fixture-emby", "boxplayer-queue:");
        state.set_playback_target(&first, PlaybackSource::classify(&first.media, Some("emby")));
        state.display_path = first.title.clone();
        state.state = "error".into();
        assert!(state.server_playback.is_none() && state.cloud_quality.is_none());
        let encoded = serde_json::to_value(&state).unwrap();
        assert_eq!(encoded["playbackSource"], "media_server");
        assert_eq!(encoded["state"], "error");
        // Recovery and quality changes need not derive a new category.
        state.state = "loading".into();
        state.timeline_revision += 1;
        assert_eq!(state.playback_source, PlaybackSource::MediaServer);
        let local = item("local", "file:///fixture/movie.mkv");
        state.set_playback_target(&local, PlaybackSource::classify(&local.media, None));
        assert_eq!(serde_json::to_value(&state).unwrap()["playbackSource"], "local");
        let next = item("fixture-drive", "boxplayer-queue:");
        state.set_playback_target(&next, PlaybackSource::classify(&next.media, Some("quark")));
        assert_eq!(serde_json::to_value(&state).unwrap()["playbackSource"], "cloud");
    }
}

#[cfg(test)]
mod identity_tests {
    use super::*;
    fn media(source:&str,id:&str)->ResolvedMedia {ResolvedMedia{schema_version:1,source_id:source.into(),account_id:source.into(),file_id:id.into(),url:"https://example.invalid/old".into(),headers:Default::default(),expires_at:Some(1)}}
    fn item(source:&str,id:&str)->PlayItem {PlayItem{direct_file:false,media:media(source,id),title:format!("Title {id}"),tracks:None,server_resume:None,subtitle_discovery:None,subtitles:vec![Subtitle{title:"Custom subtitle".into(),media:media(source,"sub")}]}}
    fn resolve(value:&ResolvedMedia)->Result<ResolvedMedia,AppError>{let mut next=value.clone();if next.source_id=="ali" {next.file_id=format!("mapped-{}",next.file_id);next.url="boxplayer-queue:".into();next.headers.clear();next.expires_at=None;}Ok(next)}
    #[test]
    fn optional_subtitle_identity_failure_does_not_block_the_primary_media() {
        let gateway = Gateway::with_identity(
            Arc::new(|m| Box::pin(async move { Ok(m) })),
            Arc::new(|m| if m.file_id == "sub" {
                Err(AppError::new("REMOTE_IDENTITY", "unavailable sidecar", false))
            } else { resolve(m) }),
        ).unwrap();
        let video = item("ali", "video");
        let result = canonical_load_item(&video, &gateway).expect("the video remains playable");
        assert_eq!(result.media.file_id, "mapped-video");
        assert_eq!(result.media.url, "boxplayer-queue:");
        assert!(canonical_load_item(&item("ali", "sub"), &gateway).is_err());
    }
    #[test]
    fn remaps_active_queue_and_subtitles_without_restarting_or_losing_controls(){
        let mut queue=vec![item("ali","first"),item("other","foreign"),item("ali","last")];let mut subtitles=vec![Subtitle{title:"Loaded subtitle".into(),media:media("ali","external")}];
        let mut state=Snapshot::default();state.queue_index=2;state.session_id="session".into();state.state="paused".into();state.position=42.;state.volume=31.;state.speed=1.5;state.item_id="last".into();
        reconcile_queue(&mut queue,&mut subtitles,&mut state,resolve).unwrap();
        let entries = state.queue.as_ref().unwrap();
        assert_eq!(state.item_id,"mapped-last");assert_eq!(state.source_id,"ali");assert_eq!(entries[0].item_id,"mapped-first");assert_eq!(entries[1].item_id,"foreign");assert_eq!(entries[2].title,"Title last");assert_eq!(state.session_id,"session");assert_eq!(state.state,"paused");assert_eq!(state.position,42.);assert_eq!(state.volume,31.);assert_eq!(state.speed,1.5);
        assert_eq!(queue[0].subtitles[0].media.file_id,"mapped-sub");assert_eq!(subtitles[0].media.file_id,"mapped-external");assert_eq!(queue[1].media.url,"https://example.invalid/old");
    }
    #[test]
    fn failed_projection_keeps_every_live_reference_unchanged(){
        let mut queue=vec![item("ali","first"),item("ali","last")];let mut subtitles=vec![];let mut state=Snapshot::default();state.item_id="first".into();
        let result=reconcile_queue(&mut queue,&mut subtitles,&mut state,|media|{if media.file_id=="last"{Err(AppError::new("TEST","Fail",false))}else{resolve(media)}});
        assert!(result.is_err());assert_eq!(queue[0].media.file_id,"first");assert_eq!(queue[0].subtitles[0].media.file_id,"sub");assert_eq!(state.item_id,"first");assert!(state.queue.as_ref().unwrap().is_empty());
    }
    #[test]
    fn invalid_queue_position_does_not_publish_partial_identity(){
        let mut queue=vec![item("ali","first")];let mut subtitles=vec![];let mut state=Snapshot::default();state.queue_index=4;
        assert!(reconcile_queue(&mut queue,&mut subtitles,&mut state,resolve).is_err());assert_eq!(queue[0].media.file_id,"first");assert!(state.item_id.is_empty());
    }
    #[test]
    fn coordinator_waits_for_worker_ack_and_idle_player_is_noop(){
        let player=Player::new();player.reconcile_identities().unwrap();let(send,receive)=mpsc::channel();
        let thread=std::thread::spawn(move||match receive.recv().unwrap(){Message::Reconcile(reply)=>reply.send(Ok(())).unwrap(),_=>panic!("wrong message")});
        let cancel = CancellationToken::new();
        let queue = Arc::new(queue_load::QueueLoads::new(cancel.clone(), 0, 1));
        *player.worker.lock().unwrap() = Some(Worker { sender: send, cancel, queue, thread });
        player.reconcile_identities().unwrap();
        player.stop();
    }

    #[test]
    fn sends_the_large_queue_only_to_consumers_that_need_its_revision() {
        let items: Vec<_> = (0..5_000).map(|index| item("nas", &format!("episode-{index:05}"))).collect();
        let mut state = Snapshot::default();
        state.replace_queue(&items);
        let first_revision = state.queue_revision.clone();
        let full = serde_json::to_vec(&state.clone().without_known_queue(None)).unwrap();

        state.session_id = "next-episode".into();
        state.queue_index = 1;
        state.position = 42.0;
        let progress = state.clone().without_known_queue(Some(&first_revision));
        let compact = serde_json::to_vec(&progress).unwrap();
        assert!(full.len() > 100 * compact.len());
        let event: serde_json::Value = serde_json::from_slice(&compact).unwrap();
        assert!(event.get("queue").is_none());
        assert_eq!(event["queueLength"], 5_000);
        assert_eq!(event["queueIndex"], 1);
        assert_eq!(event["position"], 42.0);

        state.replace_queue(&items[..2]);
        let changed = serde_json::to_value(state.without_known_queue(Some(&first_revision))).unwrap();
        assert_eq!(changed["queue"].as_array().unwrap().len(), 2);
        assert_ne!(changed["queueRevision"], first_revision);
        println!("5,000 items: {} bytes full, {} bytes for an unchanged queue", full.len(), compact.len());
    }
}

fn valid_subtitle_appearance(key:&str,value:&str)->bool{match key{"secondary-sub-delay"=>value.parse::<f64>().is_ok_and(|v|v.is_finite()&&(-300.0..=300.0).contains(&v)),"sub-font"=>value.len()<=128&&!value.chars().any(char::is_control),"sub-color"=>value.len()==7&&value.starts_with('#')&&value[1..].chars().all(|c|c.is_ascii_hexdigit()),"sub-font-size"=>value.parse::<f64>().is_ok_and(|v|v.is_finite()&&(8.0..=120.0).contains(&v)),"sub-pos"|"secondary-sub-pos"=>value.parse::<f64>().is_ok_and(|v|v.is_finite()&&(0.0..=100.0).contains(&v)),_=>false}}

#[cfg(test)]
mod playback_appearance_defaults_tests {
    use super::valid_subtitle_appearance;
    #[test]
    fn empty_subtitle_font_can_restore_the_same_default_used_by_persisted_preferences(){
        assert!(valid_subtitle_appearance("sub-font",""));
        assert!(valid_subtitle_appearance("sub-font","Example Font"));
        assert!(!valid_subtitle_appearance("sub-font","line\nbreak"));
        assert!(!valid_subtitle_appearance("sub-font",&"x".repeat(129)));
    }
}

#[cfg(test)]
mod timeline_target_tests {
    use super::{chapter_target, wait_for_control, panel, Control, ControlTarget, Duration, Instant, PendingSeek, PlaybackTarget, Player, Snapshot};
    use serde_json::json;

    #[test]
    fn defers_observing_an_idle_engine_until_a_queued_seek_can_start() {
        let now = Instant::now();
        let mut pending = Some(PendingSeek { position: 15.0, issued_at: now });
        assert_eq!(PendingSeek::position(&mut pending, now + Duration::from_millis(299), || {
            panic!("the engine can still report the previous seek as completed");
        }), Some(15.0));
        assert_eq!(PendingSeek::position(&mut pending, now + Duration::from_secs(2), || Some(true)), Some(15.0));
        assert_eq!(PendingSeek::position(&mut pending, now + Duration::from_secs(3), || Some(false)), None);
        assert!(pending.is_none());
    }

    #[test]
    fn deferred_attachments_keep_the_timeline_that_started_them() {
        let player = Player::new();
        {
            let mut state = player.snapshot.lock().unwrap();
            state.session_id = "session".into();
            state.timeline_revision = 1;
        }
        let subtitle = player.capture_timeline("session".into(), None).unwrap();
        let audio = player.capture_timeline("session".into(), Some(1)).unwrap();
        assert!(subtitle.validate(&player.snapshot()).is_ok());

        player.snapshot.lock().unwrap().timeline_revision = 2;
        assert!(player.capture_timeline("session".into(), Some(1)).is_err());
        assert_eq!(player.add_subtitle(subtitle, "subtitle".into(), "fixture.srt".into()).unwrap_err().code, "SESSION_STALE");
        assert_eq!(player.apply_panel(audio, panel::Request::AddTrack {
            path: "fixture.mka".into(), audio: true,
        }).unwrap_err().code, "SESSION_STALE");
        assert!(player.capture_timeline("session".into(), Some(2)).is_ok());
        assert!(PlaybackTarget::session("session".into()).validate(&player.snapshot()).is_ok());
    }

    #[tokio::test]
    async fn a_control_reports_the_worker_result_and_expires_without_replay() {
        use tokio::sync::oneshot;
        let (reply, received) = oneshot::channel();
        reply.send(Err(crate::settings::AppError::new("TEST_DENIED", "not applied", false))).unwrap();
        assert_eq!(wait_for_control(received, Duration::from_millis(30)).await.unwrap_err().code, "TEST_DENIED");
        let (reply, received) = oneshot::channel();
        assert_eq!(wait_for_control(received, Duration::from_millis(10)).await.unwrap_err().code, "PLAYER_TIMEOUT");
        assert!(reply.is_closed());
        let (reply, received) = oneshot::channel();
        drop(reply);
        assert_eq!(wait_for_control(received, Duration::from_millis(30)).await.unwrap_err().code, "PLAYER_CLOSED");
    }
    #[test]
    fn chapter_selection_is_actionable_or_explains_why_no_change_was_made() {
        assert_eq!(chapter_target(0, -1, true).unwrap_err().code, "NO_CHAPTERS");
        assert_eq!(chapter_target(3, 2, true).unwrap_err().code, "CHAPTER_EDGE");
        assert_eq!(chapter_target(3, 0, false).unwrap_err().code, "CHAPTER_EDGE");
        assert_eq!(chapter_target(3, -1, true).unwrap(), 0);
        assert_eq!(chapter_target(3, 1, false).unwrap(), 0);
        assert_eq!(chapter_target(3, 1, true).unwrap(), 2);
    }
    #[test]
    fn queued_controls_cannot_reach_a_replacement_with_the_same_visible_identity() {
        let mut state = Snapshot {
            session_id: "session".into(), item_id: "movie".into(), source_id: "nas".into(),
            timeline_revision: 1, ..Snapshot::default()
        };
        let mut controls = Vec::new();
        for action in ["seek", "seekRelative", "seekForward", "seekBackward", "nextChapter", "previousChapter",
            "audio", "subtitle", "subtitleSecondary"]
        {
            let mut control: Control = serde_json::from_value(json!({
                "sessionId": "session", "action": action, "value": 20.0, "trackId": 1,
            })).unwrap();
            assert!(control.targets_timeline());
            control.expected = Some(ControlTarget::from(&state));
            assert!(control.matches(&state));
            controls.push(control);
        }
        let pause: Control = serde_json::from_value(json!({
            "sessionId": "session", "action": "pause", "value": 1.0,
        })).unwrap();
        state.timeline_revision += 1;
        assert!(controls.iter().all(|control| !control.matches(&state)));
        assert!(!pause.targets_timeline());
        assert!(pause.matches(&state));
    }

    #[test]
    fn rejects_a_seek_after_advancing_to_the_same_item_again() {
        let control: Control = serde_json::from_value(json!({
            "sessionId": "session", "action": "seek", "value": 20.0,
            "expected": {
                "itemId": "movie", "sourceId": "nas", "queueIndex": 0,
                "serverMediaSourceId": "original", "cloudQuality": null
            }
        })).unwrap();
        let mut state = Snapshot {
            session_id: "session".into(), item_id: "movie".into(), source_id: "nas".into(),
            server_media_source_id: Some("original".into()), ..Snapshot::default()
        };
        assert!(control.matches(&state));
        state.queue_index = 1;
        assert!(!control.matches(&state));
        state.queue_index = 0;
        state.server_media_source_id = Some("alternate".into());
        assert!(!control.matches(&state));

        let old: Control = serde_json::from_value(json!({
            "sessionId": "session", "action": "pause", "value": 1.0
        })).unwrap();
        assert!(old.matches(&state));
        state.session_id = "new-session".into();
        assert!(!old.matches(&state));
    }

    #[tokio::test]
    async fn hls_pending_quality_uses_the_attempted_proxy_and_its_own_timer() {
        use crate::gateway::tests::{fixture, gateway, media};
        let source = fixture().await;
        let gateway = gateway(&source);
        let proxy = gateway.register_test(media(&source.base, "/missing.m3u8")).await.unwrap();
        assert_eq!(reqwest::get(&proxy).await.unwrap().status(), 404);
        let current = Snapshot { cloud_quality: Some("original".into()), ..Default::default() };
        let change = super::PendingQuality {
            replacement: super::StreamReplacement {
                quality: "alternate".into(), proxy: proxy.clone(), context: None, subtitles: None, track: None,
            },
            started: std::time::Instant::now() - std::time::Duration::from_millis(100),
            reply: tokio::sync::oneshot::channel().0,
        };
        let (attempt, ctx) = change.diagnostic(&gateway, &current).await;
        assert_eq!(ctx.http_status, Some(404));
        assert_eq!(ctx.http_status_source, Some("gateway_root"));
        assert!(ctx.elapsed_ms.unwrap() >= 100);
        assert_eq!(attempt.cloud_quality.as_deref(), Some("alternate"));
        assert_eq!(current.cloud_quality.as_deref(), Some("original"));
        gateway.revoke(&proxy).await;
    }

    #[test]
    fn failed_load_keeps_the_first_error_until_a_new_selection() {
        let mut state = super::Snapshot {
            buffering: true, video_ready: true, cached_ranges: vec![[0.0, 1.0]],
            queue_length: 2, ..Default::default()
        };
        state.state = "playing".into();
        state.error = Some("HDR output routing failed".into());
        assert!(state.accepts_load_events());
        for index in 0..64 {
            if state.accepts_load_events() {
                state.fail_load(format!("HTTP 500 attempt {index}"));
            }
        }
        assert_eq!(state.error.as_deref(), Some("HTTP 500 attempt 0"));
        assert_eq!(state.state, "error");
        assert!(state.queue_recoverable && state.cached_ranges.is_empty());
        assert!(!state.buffering && !state.video_ready);
        assert!(!state.accepts_load_events());
        state.state = "loading".into();
        state.error = None;
        state.queue_length = 1;
        assert!(state.accepts_load_events());
        state.fail_load("new load".into());
        assert!(!state.queue_recoverable);
        assert_eq!(state.error.as_deref(), Some("new load"));
    }

    #[test]
    fn windows_video_prefers_a_complete_bundled_pair_over_a_partial_override() {
        let installed = tempfile::tempdir().unwrap();
        let custom = tempfile::tempdir().unwrap();
        for dir in [installed.path(), custom.path()] {
            std::fs::write(dir.join(super::ffi::RUNTIME_LIBRARY), []).unwrap();
        }
        std::fs::write(installed.path().join("libsoia_utils.dll"), []).unwrap();
        let select = || super::windows_runtime_directory(
            Some(custom.path().into()), installed.path().into(), Some("libsoia_utils.dll"),
        );
        assert_eq!(select(), installed.path());
        assert_eq!(super::windows_runtime_directory(
            Some(custom.path().into()), installed.path().into(), None,
        ), custom.path());
        std::fs::write(custom.path().join("libsoia_utils.dll"), []).unwrap();
        assert_eq!(select(), custom.path());
    }

    #[test]
    fn missing_override_uses_only_the_bundled_runtime() {
        let installed = tempfile::tempdir().unwrap();
        let custom = tempfile::tempdir().unwrap();
        let select = || super::windows_runtime_directory(Some(custom.path().into()), installed.path().into(), None);
        std::fs::write(installed.path().join(super::ffi::RUNTIME_LIBRARY), []).unwrap();
        assert_eq!(select(), installed.path());
        std::fs::write(custom.path().join(super::ffi::RUNTIME_LIBRARY), []).unwrap();
        assert_eq!(select(), custom.path());
    }

    #[test]
    fn unknown_format_retries_only_for_a_truncated_media_response() {
        use super::{can_retry_initial_load, ffi};
        use crate::playback_diagnostics::FailureContext;
        let interrupted = FailureContext {
            last_http_status: Some(206),
            gateway_error: Some("STREAM_INTERRUPTED".into()),
            content_category: Some("other".into()),
            ..Default::default()
        };
        let retry = |ctx: &FailureContext| can_retry_initial_load(ffi::ERROR_UNKNOWN_FORMAT, ctx);
        assert!(retry(&interrupted));
        assert!(retry(&FailureContext {
            last_http_status: Some(200), gateway_error: Some("TIMEOUT".into()), ..interrupted.clone()
        }));
        assert!(!retry(&FailureContext { gateway_error: None, ..interrupted.clone() }));
        assert!(!retry(&FailureContext { last_http_status: None, ..interrupted.clone() }));
        assert!(!retry(&FailureContext { http_status: Some(403), ..interrupted.clone() }));
        assert!(!retry(&FailureContext { is_hls: Some(true), ..interrupted.clone() }));
        for kind in ["html", "json", "playlist", "text"] {
            assert!(!retry(&FailureContext { content_category: Some(kind.into()), ..interrupted.clone() }));
        }
        for shape in ["html", "json_array", "json_object", "playlist"] {
            assert!(!retry(&FailureContext { opening_body: Some(shape.into()), ..interrupted.clone() }));
        }
        assert!(can_retry_initial_load(ffi::ERROR_LOADING_FAILED, &FailureContext::default()));
        assert!(!can_retry_initial_load(-16, &interrupted));
    }

    #[test]
    fn invalid_media_hint_respects_media_bytes_and_network_failures() {
        use super::{ffi, invalid_media_hint};
        let mut ctx = crate::playback_diagnostics::FailureContext::default();
        ctx.content_category = Some("html".into());
        ctx.opening_body = Some("other".into());
        let hint = invalid_media_hint(ffi::ERROR_UNKNOWN_FORMAT, &ctx);
        assert_eq!(hint, Some("服务器将响应标记为网页，请检查播放地址"));
        assert!(super::format_playback_failure_error(ffi::ERROR_UNKNOWN_FORMAT, hint, None).contains("标记为网页"));
        ctx.opening_body = Some("html".into());
        assert_eq!(invalid_media_hint(ffi::ERROR_UNKNOWN_FORMAT, &ctx), Some("播放地址返回了网页，请检查链接或登录状态"));
        ctx.opening_body = Some("mp4".into());
        assert!(invalid_media_hint(ffi::ERROR_UNKNOWN_FORMAT, &ctx).is_none());
        ctx.opening_body = Some("playlist".into());
        assert!(invalid_media_hint(ffi::ERROR_UNKNOWN_FORMAT, &ctx).is_none());
        ctx.opening_body = Some("json_object".into());
        assert!(invalid_media_hint(ffi::ERROR_UNKNOWN_FORMAT, &ctx).unwrap().contains("JSON"));
        assert!(invalid_media_hint(ffi::ERROR_LOADING_FAILED, &ctx).is_none());
    }

    #[test]
    fn formats_clear_playback_failure_reasons_from_upstream_and_mpv() {
        use super::{ffi, format_playback_failure_error};
        assert_eq!(
            format_playback_failure_error(
                ffi::ERROR_UNKNOWN_FORMAT,
                Some("媒体源拒绝访问（HTTP 403），可能是登录态失效、链接过期或触发风控"),
                None,
            ),
            "媒体源拒绝访问（HTTP 403），可能是登录态失效、链接过期或触发风控（mpv 错误码 -17）"
        );
        assert_eq!(
            format_playback_failure_error(ffi::ERROR_LOADING_FAILED, None, Some("网盘凭证已过期")),
            "刷新媒体地址失败：网盘凭证已过期（mpv 错误码 -13）"
        );
        assert_eq!(
            format_playback_failure_error(ffi::ERROR_UNKNOWN_FORMAT, None, None),
            "无法识别的媒体格式或内容无效（mpv 错误码 -17）"
        );
        assert_eq!(
            format_playback_failure_error(ffi::ERROR_LOADING_FAILED, None, None),
            "无法加载或打开媒体文件（mpv 错误码 -13）"
        );
    }
}

/// Formats a user-facing playback error combining gateway upstream rejections,
/// initial-link refresh failures, and known libmpv failure codes.
fn can_retry_initial_load(code: i32, ctx: &crate::playback_diagnostics::FailureContext) -> bool {
    // A truncated probe can surface as UNKNOWN_FORMAT even after a successful 206.
    // The gateway still enforces account identity, cancellation and the one-refresh limit.
    code == ffi::ERROR_LOADING_FAILED
        || (code == ffi::ERROR_UNKNOWN_FORMAT
            && ctx.http_status.is_none()
            && matches!(ctx.last_http_status, Some(200 | 206))
            && matches!(ctx.gateway_error.as_deref(), Some("STREAM_INTERRUPTED" | "TIMEOUT"))
            && ctx.is_hls != Some(true)
            && !matches!(ctx.content_category.as_deref(), Some("html" | "json" | "playlist" | "text"))
            && !matches!(ctx.opening_body.as_deref(), Some("html" | "json_object" | "json_array" | "playlist")))
}

fn invalid_media_hint(code: i32, ctx: &crate::playback_diagnostics::FailureContext) -> Option<&'static str> {
    if code != ffi::ERROR_UNKNOWN_FORMAT { return None; }
    match ctx.opening_body.as_deref() {
        Some("html") => Some("播放地址返回了网页，请检查链接或登录状态"),
        Some("json_object" | "json_array") => Some("播放地址返回了 JSON 数据，请检查媒体链接"),
        None | Some("other") if ctx.content_category.as_deref() == Some("html") =>
            Some("服务器将响应标记为网页，请检查播放地址"),
        _ => None,
    }
}

fn format_playback_failure_error(
    mpv_error: i32,
    upstream_reason: Option<&str>,
    refresh_reason: Option<&str>,
) -> String {
    if let Some(upstream) = upstream_reason.map(str::trim).filter(|value| !value.is_empty()) {
        return format!("{upstream}（mpv 错误码 {mpv_error}）");
    }
    if let Some(refresh) = refresh_reason.map(str::trim).filter(|value| !value.is_empty()) {
        return format!("刷新媒体地址失败：{refresh}（mpv 错误码 {mpv_error}）");
    }
    match mpv_error {
        -12 => format!("不支持的媒体格式或编码（mpv 错误码 {mpv_error}）"),
        ffi::ERROR_LOADING_FAILED => format!("无法加载或打开媒体文件（mpv 错误码 {mpv_error}）"),
        -14 => format!("音频输出设备初始化失败（mpv 错误码 {mpv_error}）"),
        -15 => format!("视频渲染器初始化失败（mpv 错误码 {mpv_error}）"),
        -16 => format!("没有可播放的音视频轨道（mpv 错误码 {mpv_error}）"),
        ffi::ERROR_UNKNOWN_FORMAT => format!("无法识别的媒体格式或内容无效（mpv 错误码 {mpv_error}）"),
        -20 => format!("播放器内部错误（mpv 错误码 {mpv_error}）"),
        _ => format!("播放失败（mpv 错误码 {mpv_error}）"),
    }
}
