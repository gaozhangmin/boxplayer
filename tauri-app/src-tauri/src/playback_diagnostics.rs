use crate::{player::Snapshot, settings::AppError};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::Write,
    path::PathBuf,
    sync::{Arc, Mutex},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Manager};
use tokio_util::sync::CancellationToken;

const ENDPOINT: &str = "https://o4511756642484224.ingest.de.sentry.io/api/4512627456409680/envelope/?sentry_key=d194eb32d5a87ba8a0b82e1c6dde50b6&sentry_version=7";
const LIMIT: usize = 120;
const MAX_AGE_MS: u64 = 29 * 86_400_000;

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
pub struct MediaFormat {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub file_ext: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub container: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub video_codec: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub video_profile: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pix_fmt: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bit_depth: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hdr: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub color_transfer: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub color_primaries: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub interlaced: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub width: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub height: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fps: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bitrate_bucket: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub audio_codec: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub audio_channels: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub audio_sample_rate: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub audio_passthrough: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub subtitle_codec: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub decoder: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hw_decode: Option<bool>,
}

impl MediaFormat {
    pub fn merge_from(&mut self, other: &Self, overwrite: bool) {
        macro_rules! merge_opt {
            ($field:ident) => {
                if other.$field.is_some() && (overwrite || self.$field.is_none()) {
                    self.$field = other.$field.clone();
                }
            };
        }
        merge_opt!(file_ext);
        merge_opt!(container);
        merge_opt!(video_codec);
        merge_opt!(video_profile);
        merge_opt!(pix_fmt);
        merge_opt!(bit_depth);
        merge_opt!(hdr);
        merge_opt!(color_transfer);
        merge_opt!(color_primaries);
        merge_opt!(interlaced);
        merge_opt!(width);
        merge_opt!(height);
        merge_opt!(fps);
        merge_opt!(bitrate_bucket);
        merge_opt!(audio_codec);
        merge_opt!(audio_channels);
        merge_opt!(audio_sample_rate);
        merge_opt!(audio_passthrough);
        merge_opt!(subtitle_codec);
        merge_opt!(decoder);
        merge_opt!(hw_decode);
    }

    pub fn from_jellyfin_source(
        source: &serde_json::Value,
        preferred_audio: Option<i32>,
        preferred_subtitle: Option<i32>,
    ) -> Self {
        let mut fmt = Self::default();
        fmt.file_ext = source["Path"].as_str().and_then(file_extension);
        fmt.container = source["Container"]
            .as_str()
            .and_then(|raw| normalize_container(raw, fmt.file_ext.as_deref()));
        if let Some(bitrate) = source["Bitrate"].as_u64() {
            fmt.bitrate_bucket = bitrate_bucket(bitrate);
        }
        let Some(streams) = source["MediaStreams"].as_array() else {
            return fmt;
        };
        let mut video = None;
        let mut audio = None;
        let mut subtitle = None;
        for stream in streams {
            let idx = stream["Index"].as_i64().and_then(|n| i32::try_from(n).ok());
            match stream["Type"].as_str().unwrap_or("") {
                "Video" if video.is_none() => video = Some(stream),
                "Audio" => {
                    if preferred_audio.is_some() && idx == preferred_audio {
                        audio = Some(stream);
                    } else if audio.is_none()
                        || (preferred_audio.is_none() && stream["IsDefault"].as_bool() == Some(true))
                    {
                        audio = Some(stream);
                    }
                }
                "Subtitle" => {
                    if preferred_subtitle.is_some() && idx == preferred_subtitle {
                        subtitle = Some(stream);
                    } else if subtitle.is_none()
                        && preferred_subtitle.is_none()
                        && stream["IsDefault"].as_bool() == Some(true)
                    {
                        subtitle = Some(stream);
                    }
                }
                _ => {}
            }
        }
        if let Some(v) = video {
            fmt.video_codec = v["Codec"].as_str().and_then(normalize_video_codec);
            fmt.video_profile = v["Profile"].as_str().and_then(normalize_profile);
            fmt.pix_fmt = v["PixelFormat"].as_str().and_then(normalize_pix_fmt);
            fmt.bit_depth = infer_bit_depth(
                v["BitDepth"].as_u64().and_then(|d| u8::try_from(d).ok()),
                fmt.pix_fmt.as_deref(),
                fmt.video_profile.as_deref(),
            );
            let trc = v["ColorTransfer"].as_str();
            fmt.color_transfer = trc.and_then(normalize_color_transfer);
            fmt.color_primaries = v["ColorPrimaries"].as_str().and_then(normalize_color_primaries);
            fmt.interlaced = v["IsInterlaced"].as_bool();
            let dv_profile = v["DvProfile"]
                .as_u64()
                .and_then(|p| u8::try_from(p).ok())
                .filter(|p| *p > 0);
            let range_type = v["VideoRangeType"]
                .as_str()
                .filter(|s| !s.is_empty())
                .or_else(|| v["VideoRange"].as_str());
            let mut hdr = normalize_hdr(range_type, dv_profile, v["CodecTag"].as_str(), trc);
            if hdr.is_none() || hdr.as_deref() == Some("dv") {
                if let Some(title) = v["DisplayTitle"].as_str().filter(|s| !s.is_empty()) {
                    if let Some(refined) = normalize_hdr(Some(title), dv_profile, None, None) {
                        if refined.starts_with("dv_p") || hdr.is_none() {
                            hdr = Some(refined);
                        }
                    }
                }
            }
            fmt.hdr = hdr;
            fmt.width = v["Width"]
                .as_u64()
                .and_then(|w| u32::try_from(w).ok())
                .filter(|w| (1..=16384).contains(w));
            fmt.height = v["Height"]
                .as_u64()
                .and_then(|h| u32::try_from(h).ok())
                .filter(|h| (1..=16384).contains(h));
            let rate = v["AverageFrameRate"]
                .as_f64()
                .filter(|r| *r > 0.5)
                .or_else(|| v["RealFrameRate"].as_f64());
            fmt.fps = rate.and_then(normalize_fps);
            if fmt.bitrate_bucket.is_none() {
                if let Some(vbr) = v["BitRate"].as_u64() {
                    fmt.bitrate_bucket = bitrate_bucket(vbr);
                }
            }
        }
        if let Some(a) = audio {
            fmt.audio_codec = a["Codec"].as_str().and_then(normalize_audio_codec);
            fmt.audio_channels = a["Channels"]
                .as_u64()
                .and_then(|c| u8::try_from(c).ok())
                .filter(|c| (1..=16).contains(c));
            fmt.audio_sample_rate = a["SampleRate"]
                .as_u64()
                .and_then(|sr| u32::try_from(sr).ok())
                .and_then(normalize_sample_rate);
        }
        if let Some(s) = subtitle {
            fmt.subtitle_codec = s["Codec"].as_str().and_then(normalize_subtitle_codec);
        }
        fmt
    }

    pub fn from_plex_media(media: &serde_json::Value, part: &serde_json::Value) -> Self {
        fn plex_u64(v: &serde_json::Value) -> Option<u64> {
            v.as_u64().or_else(|| v.as_str()?.parse().ok())
        }
        fn plex_f64(v: &serde_json::Value) -> Option<f64> {
            v.as_f64().or_else(|| v.as_str()?.parse().ok())
        }
        let mut fmt = Self::default();
        fmt.file_ext = part["file"].as_str().and_then(file_extension);
        fmt.container = part["container"]
            .as_str()
            .or_else(|| media["container"].as_str())
            .and_then(|raw| normalize_container(raw, fmt.file_ext.as_deref()));
        fmt.video_codec = media["videoCodec"].as_str().and_then(normalize_video_codec);
        fmt.video_profile = media["videoProfile"].as_str().and_then(normalize_profile);
        fmt.audio_codec = media["audioCodec"].as_str().and_then(normalize_audio_codec);
        fmt.audio_channels = plex_u64(&media["audioChannels"])
            .and_then(|c| u8::try_from(c).ok())
            .filter(|c| (1..=16).contains(c));
        fmt.width = plex_u64(&media["width"])
            .and_then(|w| u32::try_from(w).ok())
            .filter(|w| (1..=16384).contains(w));
        fmt.height = plex_u64(&media["height"])
            .and_then(|h| u32::try_from(h).ok())
            .filter(|h| (1..=16384).contains(h));
        if let Some(kbps) = plex_u64(&media["bitrate"]).filter(|b| *b > 0) {
            fmt.bitrate_bucket = bitrate_bucket(kbps.saturating_mul(1000));
        }
        let Some(streams) = part["Stream"].as_array() else {
            return fmt;
        };
        let mut audio_selected = false;
        for s in streams {
            let kind = plex_u64(&s["streamType"]);
            let selected = s["selected"].as_bool() == Some(true) || plex_u64(&s["selected"]) == Some(1);
            match kind {
                Some(1) => {
                    if let Some(vc) = s["codec"].as_str().and_then(normalize_video_codec) {
                        fmt.video_codec = Some(vc);
                    }
                    if let Some(vp) = s["profile"].as_str().and_then(normalize_profile) {
                        fmt.video_profile = Some(vp);
                    }
                    let trc = s["colorTrc"].as_str();
                    if let Some(ct) = trc.and_then(normalize_color_transfer) {
                        fmt.color_transfer = Some(ct);
                    }
                    if let Some(cp) = s["colorPrimaries"].as_str().and_then(normalize_color_primaries) {
                        fmt.color_primaries = Some(cp);
                    }
                    if let Some(scan) = s["scanType"].as_str() {
                        let lower = scan.trim().to_ascii_lowercase();
                        if lower.contains("interlaced") {
                            fmt.interlaced = Some(true);
                        } else if lower.contains("progressive") {
                            fmt.interlaced = Some(false);
                        }
                    }
                    let dv = plex_u64(&s["DOVIProfile"])
                        .and_then(|p| u8::try_from(p).ok())
                        .filter(|p| *p > 0);
                    fmt.hdr = normalize_hdr(s["displayTitle"].as_str(), dv, None, trc);
                    fmt.bit_depth = infer_bit_depth(
                        plex_u64(&s["bitDepth"]).and_then(|d| u8::try_from(d).ok()),
                        None,
                        fmt.video_profile.as_deref(),
                    );
                    if let Some(w) = plex_u64(&s["width"])
                        .and_then(|w| u32::try_from(w).ok())
                        .filter(|w| (1..=16384).contains(w))
                    {
                        fmt.width = Some(w);
                    }
                    if let Some(h) = plex_u64(&s["height"])
                        .and_then(|h| u32::try_from(h).ok())
                        .filter(|h| (1..=16384).contains(h))
                    {
                        fmt.height = Some(h);
                    }
                    if let Some(fps) = plex_f64(&s["frameRate"]).and_then(normalize_fps) {
                        fmt.fps = Some(fps);
                    }
                }
                Some(2) if selected || !audio_selected => {
                    if selected {
                        audio_selected = true;
                    }
                    if let Some(ac) = s["codec"].as_str().and_then(normalize_audio_codec) {
                        fmt.audio_codec = Some(ac);
                    }
                    if let Some(ch) = plex_u64(&s["channels"])
                        .and_then(|c| u8::try_from(c).ok())
                        .filter(|c| (1..=16).contains(c))
                    {
                        fmt.audio_channels = Some(ch);
                    }
                    if let Some(sr) = plex_u64(&s["samplingRate"])
                        .and_then(|r| u32::try_from(r).ok())
                        .and_then(normalize_sample_rate)
                    {
                        fmt.audio_sample_rate = Some(sr);
                    }
                }
                Some(3) if selected => {
                    if let Some(sc) = s["codec"].as_str().and_then(normalize_subtitle_codec) {
                        fmt.subtitle_codec = Some(sc);
                    }
                }
                _ => {}
            }
        }
        fmt
    }
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum LinkRefreshResult {
    Disabled,
    ResolveFailed,
    OriginChanged,
    UrlChanged,
    HeadersChanged,
    Unchanged,
    #[serde(other)]
    Unknown,
}

#[derive(Clone, Default, Deserialize, Serialize)]
#[serde(default)]
struct Event {
    diagnostic_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    playback_session_id: Option<uuid::Uuid>,
    #[serde(skip_serializing_if = "Option::is_none")]
    output_dropped_frames: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    decoder_dropped_frames: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    av_sync_ms: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    cache_duration_ms: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    timing: Option<PlaybackTiming>,
    #[serde(skip_serializing_if = "Option::is_none")]
    root_request: Option<crate::gateway::RootRequestTrace>,
    #[serde(skip_serializing_if = "Option::is_none")]
    retry_kind: Option<String>,
    step: u8,
    occurred_at_ms: u64,
    event: String,
    app_version: String,
    device: String,
    source: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    provider: Option<String>,
    engine: String,
    stage: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    error_domain: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    worker_error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    what: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    http_status: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    http_status_source: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    first_upstream_status: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    first_upstream_role: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    last_http_status: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    last_range_result: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    gateway_error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    network_failure: Option<crate::settings::NetworkFailure>,
    #[serde(skip_serializing_if = "Option::is_none")]
    content_category: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    opening_body: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(alias = "last_auth_refresh")]
    link_refresh_result: Option<LinkRefreshResult>,
    #[serde(skip_serializing_if = "Option::is_none")]
    redirect_count: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    response_ms: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    range_supported: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    play_method: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    is_hls: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    elapsed_ms: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    url_scheme: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    url_length_bucket: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    file_ext: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    container: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    width: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    height: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    fps: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    bitrate_bucket: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    position_seconds: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    buffering: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    first_frame: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    video_codec: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    video_profile: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pix_fmt: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    bit_depth: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    hdr: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    color_transfer: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    color_primaries: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    interlaced: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    audio_codec: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    audio_channels: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    audio_sample_rate: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    audio_passthrough: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    subtitle_codec: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    decoder: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    hw_decode: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    engine_version: Option<String>,
}

#[derive(Deserialize, Serialize)]
#[serde(default)]
struct Stored {
    enabled: bool,
    events: Vec<Event>,
}
impl Default for Stored {
    fn default() -> Self {
        Self {
            enabled: true,
            events: Vec::new(),
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticSettings {
    pub enabled: bool,
}

struct Inner {
    stored: Stored,
    generation: u64,
    upload: Option<CancellationToken>,
    last_sent: Option<Instant>,
}

pub struct Diagnostics {
    path: PathBuf,
    version: String,
    http: reqwest::Client,
    inner: Mutex<Inner>,
}

impl Diagnostics {
    pub fn open(path: PathBuf, version: String) -> Arc<Self> {
        let (stored, migrate) = fs::read(&path)
            .ok()
            .and_then(|bytes| serde_json::from_slice::<serde_json::Value>(&bytes).ok())
            .and_then(|data| {
                // Older clients kept display history even after upload. Drop it on
                // open without waiting for another playback or touching pending events.
                let legacy = data.get("recent_failures").is_some() || data.get("last_id").is_some();
                if data["enabled"] == false {
                    let pending = data["events"].as_array().is_some_and(|rows| !rows.is_empty());
                    return Some((Stored { enabled: false, events: Vec::new() }, legacy || pending));
                }
                serde_json::from_value::<Stored>(data).ok().map(|stored| (stored, legacy))
            })
            .unwrap_or_default();
        let diagnostics = Arc::new(Self {
            path,
            version,
            http: reqwest::Client::builder()
                .timeout(Duration::from_secs(12))
                .redirect(reqwest::redirect::Policy::none())
                .build()
                .unwrap_or_default(),
            inner: Mutex::new(Inner {
                stored,
                upload: None,
                last_sent: None,
                generation: 0,
            }),
        });
        if migrate {
            let state = diagnostics.inner.lock().unwrap();
            let _ = diagnostics.persist(&state.stored);
        }
        diagnostics
    }

    fn persist(&self, data: &Stored) -> Result<(), AppError> {
        let parent = self.path.parent().ok_or_else(|| {
            AppError::new(
                "DIAGNOSTICS_STORAGE",
                "Diagnostic storage unavailable",
                false,
            )
        })?;
        let mut temporary = tempfile::NamedTempFile::new_in(parent).map_err(AppError::io)?;
        serde_json::to_writer(&mut temporary, data).map_err(|_| {
            AppError::new(
                "DIAGNOSTICS_STORAGE",
                "Diagnostic storage unavailable",
                true,
            )
        })?;
        temporary.flush().map_err(AppError::io)?;
        temporary
            .persist(&self.path)
            .map_err(|error| AppError::io(error.error))?;
        Ok(())
    }

    pub fn settings(&self) -> DiagnosticSettings {
        let state = self.inner.lock().unwrap();
        DiagnosticSettings {
            enabled: state.stored.enabled,
        }
    }

    fn enable(self: &Arc<Self>, enabled: bool) -> Result<DiagnosticSettings, AppError> {
        {
            let mut state = self.inner.lock().unwrap();
            if state.stored.enabled != enabled {
                let updated = Stored {
                    enabled,
                    events: Vec::new(),
                };
                self.persist(&updated)?;
                state.stored = updated;
                state.generation += 1;
                if let Some(upload) = state.upload.take() {
                    upload.cancel();
                }
            }
        }
        self.schedule();
        Ok(self.settings())
    }

    fn append(self: &Arc<Self>, epoch: u64, row: Event) {
        {
            let mut state = self.inner.lock().unwrap();
            if !state.stored.enabled || epoch != state.generation {
                return;
            }
            if state.stored.events.iter().any(|e| e.diagnostic_id == row.diagnostic_id && e.step == row.step) {
                return;
            }
            while state.stored.events.len() >= LIMIT {
                let oldest = state.stored.events[0].diagnostic_id.clone();
                state
                    .stored
                    .events
                    .retain(|event| event.diagnostic_id != oldest);
            }
            state.stored.events.push(row);
            let _ = self.persist(&state.stored);
        }
        self.schedule();
    }

    pub fn schedule(self: &Arc<Self>) {
        let mut state = self.inner.lock().unwrap();
        if !state.stored.enabled || state.upload.is_some() || state.stored.events.is_empty() {
            return;
        }
        let token = CancellationToken::new();
        state.upload = Some(token.clone());
        let owner = self.clone();
        let generation = state.generation;
        tauri::async_runtime::spawn(async move { owner.upload(generation, token).await });
    }

    async fn upload(self: Arc<Self>, generation: u64, token: CancellationToken) {
        let mut delay = 15;
        loop {
            let batch = {
                let mut state = self.inner.lock().unwrap();
                if generation != state.generation {
                    return;
                }
                let cutoff = now_ms().saturating_sub(MAX_AGE_MS);
                state
                    .stored
                    .events
                    .retain(|row| row.occurred_at_ms >= cutoff);
                let Some(end) = state.stored.events.iter().find(|row| {
                    matches!(row.event.as_str(), "failed" | "recovered" | "interrupted")
                }) else {
                    state.upload = None;
                    let _ = self.persist(&state.stored);
                    return;
                };
                state
                    .stored
                    .events
                    .iter()
                    .filter(|row| row.diagnostic_id == end.diagnostic_id)
                    .cloned()
                    .collect::<Vec<_>>()
            };
            let code = if let Some(body) = envelope(&batch, cfg!(test)) {
                let last_sent = self.inner.lock().unwrap().last_sent;
                if let Some(last) = last_sent {
                    tokio::select! {
                        _ = token.cancelled() => return,
                        _ = tokio::time::sleep(Duration::from_secs(10).saturating_sub(last.elapsed())) => {}
                    }
                }
                self.inner.lock().unwrap().last_sent = Some(Instant::now());
                let request = self
                    .http
                    .post(ENDPOINT)
                    .header("Content-Type", "application/x-sentry-envelope")
                    .body(body);
                tokio::select! {
                    _ = token.cancelled() => return,
                    response = request.send() => response.ok().map(|response| response.status().as_u16()),
                }
            } else {
                Some(204)
            };
            if matches!(code, Some(200..=299 | 400 | 413 | 415)) {
                let mut state = self.inner.lock().unwrap();
                if generation != state.generation {
                    return;
                }
                state.stored.events.retain(|row| {
                    !batch
                        .iter()
                        .any(|old| old.diagnostic_id == row.diagnostic_id && old.step == row.step)
                });
                let _ = self.persist(&state.stored);
                delay = 15;
            } else {
                tokio::select! {
                    _ = token.cancelled() => return,
                    _ = tokio::time::sleep(Duration::from_secs(delay)) => {},
                }
                delay = (delay * 2).min(300);
            }
        }
    }
}

fn sanitize_token(raw: &str, max_len: usize) -> Option<String> {
    let cleaned: String = raw
        .chars()
        .filter(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, '_' | '.' | '+' | '-'))
        .take(max_len)
        .collect();
    (!cleaned.is_empty()).then_some(cleaned)
}

pub fn file_extension(name_or_url: &str) -> Option<String> {
    let clean = name_or_url.trim().split(['?', '#']).next()?;
    let authority = clean.split_once("://").map(|(_, rest)| rest).or_else(|| clean.strip_prefix("//"));
    if authority.is_some_and(|rest| !rest.contains('/')) {
        return None;
    }
    let tail = clean.rsplit(['/', '\\']).next()?;
    let (_, ext) = tail.rsplit_once('.')?;
    let ext = ext.to_ascii_lowercase();
    if ext.is_empty()
        || ext.len() > 10
        || !ext.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
        || matches!(
            ext.as_str(),
            "html" | "htm" | "php" | "asp" | "aspx" | "jsp" | "json" | "xml" | "js" | "css" | "txt" | "cgi"
        )
    {
        return None;
    }
    Some(ext)
}

pub fn normalize_container(raw: &str, file_ext: Option<&str>) -> Option<String> {
    let lower = raw.trim().to_ascii_lowercase();
    if lower.is_empty() {
        return None;
    }
    if lower.contains("matroska") || lower == "mkv" {
        return Some("matroska".into());
    }
    if lower.contains("mov,mp4") || lower.contains("mp4,m4a") {
        return Some(if file_ext == Some("mov") { "mov" } else { "mp4" }.into());
    }
    if lower.contains("hls") || lower.contains("applehttp") || lower == "m3u8" {
        return Some("hls".into());
    }
    if lower == "ts" || lower == "m2ts" || lower.contains("mpegts") {
        return Some("mpegts".into());
    }
    let first = lower.split(',').next().unwrap_or(&lower);
    sanitize_token(first, 24)
}

pub fn normalize_video_codec(raw: &str) -> Option<String> {
    let lower = raw.trim().to_ascii_lowercase();
    let lower = lower.strip_prefix("video/").unwrap_or(&lower);
    if lower.is_empty() || matches!(lower, "boxd" | "unknown" | "none") {
        return None;
    }
    if lower == "x-vnd.on2.vp9" {
        return Some("vp9".into());
    }
    if lower == "x-vnd.on2.vp8" {
        return Some("vp8".into());
    }
    let head = lower.split('.').next().unwrap_or(lower);
    let mapped = match head {
        "hevc" | "h265" | "hvc1" | "hev1" | "dvhe" | "dvh1" | "dolby-vision" => return Some("hevc".into()),
        "avc" | "avc1" | "avc3" | "h264" | "x264" | "dvav" => return Some("h264".into()),
        "av01" | "av1" | "dav1" => return Some("av1".into()),
        "vp09" | "vp9" => return Some("vp9".into()),
        "vp08" | "vp8" => return Some("vp8".into()),
        "mp4v" | "mp4v-es" => return Some("mpeg4".into()),
        "mpeg2" | "mp2v" => return Some("mpeg2video".into()),
        "wvc1" | "vc-1" => return Some("vc1".into()),
        "x-ms-wmv" => return Some("wmv3".into()),
        _ => head,
    };
    sanitize_token(mapped, 24)
}

pub fn normalize_audio_codec(raw: &str) -> Option<String> {
    let lower = raw.trim().to_ascii_lowercase();
    let lower = lower.strip_prefix("audio/").unwrap_or(&lower);
    if lower.is_empty() || matches!(lower, "boxd" | "unknown" | "none") {
        return None;
    }
    if lower == "vnd.dts.hd" || lower.starts_with("vnd.dts.hd") {
        return Some("dts_hd".into());
    }
    if lower == "vnd.dts" {
        return Some("dts".into());
    }
    let head = lower.split('.').next().unwrap_or(lower);
    let mapped = match head {
        "mp4a" | "mp4a-latm" | "aac" => return Some("aac".into()),
        "eac3" | "eac-3" | "ec-3" | "eac3-joc" => return Some("eac3".into()),
        "ac3" | "ac-3" => return Some("ac3".into()),
        "ac4" | "ac-4" => return Some("ac4".into()),
        "true-hd" | "truehd" => return Some("truehd".into()),
        "dts-hd" | "dtshd" => return Some("dts_hd".into()),
        "dca" | "dts" => return Some("dts".into()),
        "mpeg" | "mp3" => return Some("mp3".into()),
        "raw" | "lpcm" => return Some("pcm".into()),
        "x-ms-wma" => return Some("wma".into()),
        _ if head.starts_with("pcm") => return Some("pcm".into()),
        _ => head,
    };
    sanitize_token(mapped, 24)
}

pub fn normalize_subtitle_codec(raw: &str) -> Option<String> {
    let lower = raw.trim().to_ascii_lowercase();
    let lower = lower
        .strip_prefix("application/")
        .or_else(|| lower.strip_prefix("text/"))
        .unwrap_or(&lower);
    if lower.is_empty() {
        return None;
    }
    let mapped = match lower {
        "pgs" | "hdmv_pgs_subtitle" | "pgssub" => return Some("pgs".into()),
        "x-subrip" | "subrip" | "srt" => return Some("subrip".into()),
        "x-ssa" | "ssa" => return Some("ssa".into()),
        "ass" => return Some("ass".into()),
        "dvbsubs" | "dvb_subtitle" | "dvbsub" => return Some("dvb_subtitle".into()),
        "vobsub" | "dvd_subtitle" | "dvdsub" => return Some("dvd_subtitle".into()),
        "vtt" | "webvtt" => return Some("webvtt".into()),
        "x-quicktime-tx3g" | "tx3g" | "mov_text" => return Some("mov_text".into()),
        _ => lower,
    };
    sanitize_token(mapped, 24)
}

pub fn normalize_profile(raw: &str) -> Option<String> {
    let lower = raw.trim().to_ascii_lowercase().replace([' ', '/'], "_");
    sanitize_token(&lower, 32)
}

pub fn normalize_pix_fmt(raw: &str) -> Option<String> {
    let cleaned: String = raw
        .trim()
        .to_ascii_lowercase()
        .chars()
        .filter(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == '_')
        .take(24)
        .collect();
    (!cleaned.is_empty()).then_some(cleaned)
}

pub fn infer_bit_depth(explicit: Option<u8>, pix_fmt: Option<&str>, profile: Option<&str>) -> Option<u8> {
    if let Some(depth) = explicit.filter(|d| (6..=16).contains(d)) {
        return Some(depth);
    }
    if let Some(pix) = pix_fmt {
        let p = pix.to_ascii_lowercase();
        if p.starts_with("p010") || p.contains("p10") || p.contains("10le") || p.contains("10be") {
            return Some(10);
        }
        if p.starts_with("p012") || p.contains("p12") || p.contains("12le") || p.contains("12be") {
            return Some(12);
        }
        if p.starts_with("p016") || p.contains("p16") || p.contains("16le") || p.contains("16be") {
            return Some(16);
        }
        if matches!(p.as_str(), "yuv420p" | "yuvj420p" | "yuv422p" | "yuv444p" | "nv12" | "nv21") {
            return Some(8);
        }
    }
    if let Some(prof) = profile {
        let p = prof.to_ascii_lowercase();
        if p.contains("10") && (p.contains("main") || p.contains("high") || p.contains("rext")) {
            return Some(10);
        }
        if p.contains("12") && (p.contains("main") || p.contains("high") || p.contains("rext")) {
            return Some(12);
        }
    }
    None
}

pub fn normalize_color_transfer(raw: &str) -> Option<String> {
    let lower = raw.trim().to_ascii_lowercase();
    if lower.is_empty() {
        return None;
    }
    if lower.contains("2084") || lower == "pq" || lower == "st2084" {
        return Some("pq".into());
    }
    if lower.contains("b67") || lower == "hlg" {
        return Some("hlg".into());
    }
    if lower.contains("709") || lower.contains("1886") || lower == "sdr" || lower == "srgb" {
        return Some("sdr".into());
    }
    sanitize_token(&lower, 24)
}

pub fn normalize_color_primaries(raw: &str) -> Option<String> {
    let lower = raw.trim().to_ascii_lowercase();
    if lower.is_empty() || matches!(lower.as_str(), "unknown" | "unspecified" | "auto") {
        return None;
    }
    if lower.contains("2020") {
        return Some("bt2020".into());
    }
    if lower.contains("709") {
        return Some("bt709".into());
    }
    if lower.contains("p3") || lower.contains("432") || lower.contains("431") {
        return Some("display_p3".into());
    }
    if lower.contains("601") || lower.contains("170m") || lower.contains("470bg") || lower.contains("smpte_c") {
        return Some("bt601".into());
    }
    sanitize_token(&lower, 24)
}

pub fn normalize_sample_rate(hz: u32) -> Option<u32> {
    (8_000..=384_000).contains(&hz).then_some(hz)
}

pub fn normalize_hdr(
    explicit_range: Option<&str>,
    dv_profile: Option<u8>,
    codecs: Option<&str>,
    color_transfer: Option<&str>,
) -> Option<String> {
    if let Some(p) = dv_profile.filter(|p| (1..=30).contains(p)) {
        return Some(format!("dv_p{p}"));
    }
    if let Some(c) = codecs {
        let lower = c.trim().to_ascii_lowercase();
        if lower.starts_with("dvhe.")
            || lower.starts_with("dvh1.")
            || lower.starts_with("dvav.")
            || lower.starts_with("dav1.")
        {
            if let Some(p) = lower
                .split('.')
                .nth(1)
                .and_then(|s| s.parse::<u8>().ok())
                .filter(|p| (1..=30).contains(p))
            {
                return Some(format!("dv_p{p}"));
            }
            return Some("dv".into());
        }
    }
    if let Some(range) = explicit_range {
        let lower = range.trim().to_ascii_lowercase();
        if !lower.is_empty() {
            if lower.contains("dovi") || lower.contains("dolby") {
                for p in [20u8, 10, 9, 8, 7, 5, 4] {
                    if lower.contains(&format!("p{p}"))
                        || lower.contains(&format!("profile{p}"))
                        || lower.contains(&format!("profile {p}"))
                    {
                        return Some(format!("dv_p{p}"));
                    }
                }
                return Some("dv".into());
            }
            if lower.contains("hdr10+") || lower.contains("hdr10plus") {
                return Some("hdr10plus".into());
            }
            if lower.contains("hdr10") {
                return Some("hdr10".into());
            }
            if lower.contains("hlg") {
                return Some("hlg".into());
            }
            if lower.contains("hdr") {
                return Some("hdr".into());
            }
            if lower.contains("sdr") {
                return Some("sdr".into());
            }
        }
    }
    match color_transfer.and_then(normalize_color_transfer).as_deref() {
        Some("hlg") => Some("hlg".into()),
        Some("pq") => Some("hdr10".into()),
        Some("sdr") => Some("sdr".into()),
        _ => None,
    }
}

pub fn normalize_fps(value: f64) -> Option<u16> {
    (value.is_finite() && value > 0.5 && value <= 240.5).then(|| value.round().clamp(1.0, 240.0) as u16)
}

pub fn bitrate_bucket(bps: u64) -> Option<String> {
    if bps == 0 {
        return None;
    }
    Some(
        match bps {
            0..5_000_000 => "lt_5m",
            5_000_000..15_000_000 => "5_15m",
            15_000_000..30_000_000 => "15_30m",
            30_000_000..60_000_000 => "30_60m",
            _ => "gt_60m",
        }
        .into(),
    )
}

pub fn capture_mpv_format(mpv: &crate::player::ffi::Mpv, snapshot: &Snapshot) -> MediaFormat {
    let mut fmt = MediaFormat::default();
    if let Some(raw_container) = mpv.string("file-format") {
        fmt.container = normalize_container(&raw_container, file_extension(&snapshot.display_path).as_deref());
    }
    if let Some(params) = mpv.json("video-params") {
        fmt.pix_fmt = params["pixelformat"].as_str().and_then(normalize_pix_fmt);
        let gamma = params["gamma"].as_str();
        fmt.color_transfer = gamma.and_then(normalize_color_transfer);
        fmt.color_primaries = params["primaries"].as_str().and_then(normalize_color_primaries);
        fmt.interlaced = params["interlaced"].as_bool();
        let dolby_vision = params["colormatrix"].as_str() == Some("dolbyvision")
            || params["sig-peak"].as_f64().is_some() && params["primaries"].as_str() == Some("bt.2020");
        fmt.hdr = if params["colormatrix"].as_str() == Some("dolbyvision") {
            Some("dv".into())
        } else {
            normalize_hdr(
                if dolby_vision && gamma.is_none() { Some("hdr") } else { None },
                None,
                None,
                gamma,
            )
        };
        fmt.bit_depth = infer_bit_depth(None, fmt.pix_fmt.as_deref(), None);
        fmt.width = params["w"]
            .as_u64()
            .and_then(|v| u32::try_from(v).ok())
            .filter(|v| (1..=16384).contains(v));
        fmt.height = params["h"]
            .as_u64()
            .and_then(|v| u32::try_from(v).ok())
            .filter(|v| (1..=16384).contains(v));
    }
    if fmt.interlaced.is_none() {
        fmt.interlaced = mpv
            .json("video-frame-info")
            .and_then(|info| info["interlaced"].as_bool());
    }
    if let Some(list) = mpv.json("track-list").and_then(|v| v.as_array().cloned()) {
        let mut video = None;
        let mut audio = None;
        let mut sub = None;
        for track in &list {
            let selected = track["selected"].as_bool() == Some(true);
            match track["type"].as_str().unwrap_or("") {
                "video" if track["albumart"].as_bool() != Some(true) => {
                    if selected || video.is_none() {
                        video = Some(track);
                    }
                }
                "audio" => {
                    if selected || audio.is_none() {
                        audio = Some(track);
                    }
                }
                "sub" => {
                    if selected || sub.is_none() {
                        sub = Some(track);
                    }
                }
                _ => {}
            }
        }
        if let Some(v) = video {
            fmt.video_codec = v["codec"].as_str().and_then(normalize_video_codec);
            fmt.video_profile = v["codec-profile"]
                .as_str()
                .or_else(|| v["profile"].as_str())
                .and_then(normalize_profile);
            if fmt.width.is_none() {
                fmt.width = v["demux-w"]
                    .as_u64()
                    .and_then(|n| u32::try_from(n).ok())
                    .filter(|n| (1..=16384).contains(n));
            }
            if fmt.height.is_none() {
                fmt.height = v["demux-h"]
                    .as_u64()
                    .and_then(|n| u32::try_from(n).ok())
                    .filter(|n| (1..=16384).contains(n));
            }
            fmt.fps = v["demux-fps"].as_f64().and_then(normalize_fps);
        }
        if let Some(a) = audio {
            fmt.audio_codec = a["codec"].as_str().and_then(normalize_audio_codec);
            fmt.audio_channels = a["demux-channel-count"]
                .as_u64()
                .and_then(|c| u8::try_from(c).ok())
                .filter(|c| (1..=16).contains(c));
            fmt.audio_sample_rate = a["demux-samplerate"]
                .as_u64()
                .and_then(|sr| u32::try_from(sr).ok())
                .and_then(normalize_sample_rate);
        }
        if let Some(s) = sub {
            fmt.subtitle_codec = s["codec"].as_str().and_then(normalize_subtitle_codec);
        }
    }
    if fmt.audio_sample_rate.is_none() {
        fmt.audio_sample_rate = mpv
            .json("audio-params")
            .and_then(|p| p["samplerate"].as_u64())
            .and_then(|sr| u32::try_from(sr).ok())
            .and_then(normalize_sample_rate);
    }
    if fmt.fps.is_none() {
        fmt.fps = mpv.number("container-fps").and_then(normalize_fps);
    }
    if let Some(vbr) = mpv.number("video-bitrate").filter(|v| v.is_finite() && *v > 0.0) {
        fmt.bitrate_bucket = bitrate_bucket(vbr as u64);
    }
    if let Some(hwdec) = mpv.string("hwdec-current").filter(|s| !s.is_empty()) {
        let lower = hwdec.to_ascii_lowercase();
        if lower == "no" {
            fmt.hw_decode = Some(false);
            fmt.decoder = Some("software".into());
        } else {
            fmt.hw_decode = Some(true);
            fmt.decoder = sanitize_token(&lower, 48);
        }
    }
    if let Some(out_fmt) = snapshot.audio_output_format.as_deref() {
        let lower = out_fmt.to_ascii_lowercase();
        fmt.audio_passthrough = Some(!lower.contains("pcm"));
    }
    fmt
}

// libmpv reports both "mpv 0.41.0" and "mpv v0.41.0". Discard build
// suffixes and never include the raw version string in diagnostics.
fn normalized_engine_version(raw: &str) -> Option<String> {
    let version = raw.strip_prefix("mpv ").unwrap_or(raw);
    let version = version.strip_prefix('v').unwrap_or(version).split('-').next()?;
    (version.len() <= 24
        && version.contains('.')
        && version.split('.').all(|part| !part.is_empty() && part.bytes().all(|b| b.is_ascii_digit())))
        .then(|| version.to_owned())
}

fn codec(snapshot: Option<&Snapshot>, kind: &str) -> Option<String> {
    let tracks = &snapshot?.tracks;
    let track = tracks
        .iter()
        .find(|t| t.selected && t.kind == kind && !t.albumart)
        .or_else(|| tracks.iter().find(|t| t.kind == kind && !t.albumart))?;
    match kind {
        "video" => normalize_video_codec(&track.codec),
        "audio" => normalize_audio_codec(&track.codec),
        "sub" => normalize_subtitle_codec(&track.codec),
        _ => None,
    }
}

fn failure_priority(row: &Event) -> u8 {
    if row.http_status.is_some() {
        40
    } else if row.gateway_error.is_some() {
        30
    } else if matches!(row.what, Some(-17 | -15 | -14 | -13)) {
        20
    } else if row.what.unwrap_or(0) != 0 {
        10
    } else {
        0
    }
}

fn failure_cause(root: &Event) -> String {
    if let Some(status) = root.http_status {
        format!("http_{status}")
    } else if let Some(err) = &root.gateway_error {
        err.clone()
    } else if root.error_domain.as_deref() == Some("player_worker") {
        root.worker_error.clone().unwrap_or_else(|| "worker_failed".into())
    } else {
        match root.what {
            Some(-17) => "unknown_format".into(),
            Some(-13) => "load_failed".into(),
            Some(-14) => "audio_output_init_failed".into(),
            Some(-15) => "video_output_init_failed".into(),
            Some(code) => format!("mpv_{code}"),
            None => "unknown".into(),
        }
    }
}

fn failure_step(row: &Event) -> &'static str {
    if row.stage == "resolve_source" { return "resolve_source"; }
    if row.error_domain.as_deref() == Some("player_worker") {
        return match row.worker_error.as_deref() {
            Some("mpv_library_missing" | "mpv_renderer_missing" | "mpv_runtime" | "mpv_runtime_inaccessible"
                 | "mpv_runtime_load_failed") => "load_runtime",
            Some("render_platform") => "render_host",
            _ => "worker",
        };
    }
    if row.http_status.is_some() {
        return match row.http_status_source.as_deref() {
            Some("hls_playlist") => "hls_playlist",
            Some("hls_key") => "hls_key",
            Some("hls_segment") => "hls_segment",
            Some("hls_init") => "hls_init",
            Some("hls_child") => "hls_child",
            Some("gateway_root") if row.root_request.as_ref().and_then(|r| r.link_refresh.as_ref())
                .is_some_and(|r| Some(r.retry_status) == row.http_status) => "refreshed_stream",
            Some("gateway_root") => "root_stream",
            Some("source_api") => "resolve_source",
            Some("mpv_log") => "mpv_http",
            _ => "unknown",
        };
    }
    if row.gateway_error.as_deref() == Some("HTTP_NETWORK") {
        use crate::settings::NetworkFailure::*;
        return match row.network_failure {
            Some(Connect | ConnectionRefused | ConnectTimeout | Unreachable) => "network_connect",
            Some(RequestTimeout) => "network_timeout",
            _ => "network_request",
        };
    }
    if matches!(row.gateway_error.as_deref(), Some("STREAM_INTERRUPTED" | "RANGE_CHANGED")) {
        return "read_stream";
    }
    match row.what {
        Some(-17 | -13) if row.opening_body.as_deref() == Some("html") => "html_body",
        Some(-17 | -13) if row.opening_body.as_deref() == Some("empty") => "empty_body",
        Some(-17) => "probe_format",
        Some(-14) => "audio_output",
        Some(-15) => "video_output",
        Some(-13) if row.stage == "open_input" => "open_input",
        _ => "unknown",
    }
}

fn breadcrumbs(rows: &[Event]) -> Vec<serde_json::Value> {
    use serde_json::json;
    let mut crumbs = Vec::new();
    let mut seen = std::collections::HashSet::new();
    let mut push = |at: u64, message: &str, data: serde_json::Value| {
        if seen.insert((at, message.to_owned(), data["step"].as_u64())) {
            crumbs.push((at, json!({"category":"playback","message":message,
                "timestamp":at as f64 / 1000.0,"data":data})));
        }
    };
    for row in rows {
        if let Some(timing) = &row.timing {
            push(timing.resolve_at_ms, "resolve_source", json!({}));
            if let Some(at) = timing.open_at_ms { push(at, "open_input", json!({})); }
            if let Some(at) = timing.restart_at_ms { push(at, "playback_restart", json!({})); }
        }
        if let Some(retry) = row.root_request.as_ref().and_then(|r| r.link_refresh.as_ref()) {
            push(retry.denied_at_ms, "access_denied", json!({"status":retry.denied_status,
                "route":retry.denied_route,"signed_expiry":retry.denied_expiry}));
            push(retry.retry_at_ms, "link_refresh", json!({"target_route":retry.target_route,
                "signed_expiry":retry.target_expiry,"link_refresh_result":row.link_refresh_result,"retry_status":retry.retry_status}));
        }
        let mut data = json!(row);
        if row.event == "failure" { data["failure_step"] = json!(failure_step(row)); }
        push(row.occurred_at_ms, &row.event, data);
    }
    crumbs.sort_by_key(|(at, _)| *at);
    crumbs.into_iter().map(|(_, value)| value).collect()
}

fn root_failure<'a>(rows: impl Iterator<Item = &'a Event>) -> Option<&'a Event> {
    // Keep the first failure at equal evidence priority, including after retry.
    rows.filter(|row| row.event == "failure")
        .min_by_key(|row| std::cmp::Reverse(failure_priority(row)))
}

// Only direct observations can assign responsibility. A log hint, body MIME
// or generic demux/decoder error is never sufficient to blame the client.
fn failure_scope<'a>(rows: impl Iterator<Item = &'a Event>) -> &'static str {
    let mut local = false;
    for row in rows.filter(|row| row.event == "failure") {
        let direct = matches!(row.http_status_source.as_deref(),
            Some("gateway_root" | "hls_playlist" | "hls_key" | "hls_segment" | "hls_init" | "hls_child" | "source_api"));
        // SMB/NFS/FTP are served by a local adapter. Its HTTP status alone
        // does not tell us what the remote share returned.
        let adapter = row.provider.as_deref().is_some_and(crate::network_share::supported);
        if adapter {
            use crate::network_share::ShareFailure;
            match row.root_request.as_ref().and_then(|request| request.share_failure) {
                Some(ShareFailure::Auth) => return "auth",
                Some(ShareFailure::Resource) => return "resource",
                Some(ShareFailure::Network) => return "network",
                None => {}
            }
        }
        let status = row.http_status.filter(|_| direct).or(row.first_upstream_status).filter(|_| !adapter);
        match status {
            Some(401) => return "auth",
            Some(404 | 410) => return "resource",
            Some(408) => return "network",
            Some(403 | 418 | 429 | 451 | 500..=599) => return "upstream",
            _ => {}
        }
        if matches!(row.opening_body.as_deref(), Some("html" | "json_array" | "json_object" | "empty")) {
            return "resource";
        }
        if row.network_failure.is_some() { return "network"; }
        match row.gateway_error.as_deref() {
            Some("AUTH_EXPIRED" | "auth_expired"
                | "SMB_ACCESS_DENIED" | "NFS_ACCESS_DENIED" | "smb_access_denied" | "nfs_access_denied") => return "auth",
            Some("share_missing" | "video_missing" | "video_empty") => return "resource",
            Some("HTTP_NETWORK" | "TIMEOUT" | "REFRESH_TIMEOUT"
                | "http_network" | "timeout" | "refresh_timeout") => return "network",
            _ => {}
        }
        local |= matches!(row.worker_error.as_deref(),
            Some("mpv_library_missing" | "mpv_renderer_missing" | "mpv_runtime_load_failed" | "player_identity"));
    }
    if local { "client" } else { "unknown" }
}

fn envelope(rows: &[Event], verification: bool) -> Option<String> {
    use serde_json::json;
    let end = rows.last()?;
    let id = uuid::Uuid::parse_str(&end.diagnostic_id).ok()?;
    if end.event != "failed" && !(end.event == "recovered" && id.as_bytes()[0] < 13) {
        return None;
    }
    let root = root_failure(rows.iter())?;
    let cause = failure_cause(root);
    let step = failure_step(root);
    let crumbs = breadcrumbs(rows);
    let provider = root.provider.as_deref().filter(|p| crate::accounts::PROVIDERS.contains(p));
    let id = id.simple().to_string();
    let mut tags = json!({"engine":root.engine,"device":root.device,"stage":root.stage,"source":root.source,
        "result":end.event,"cause":cause,"playback_schema":"2","failure_step":step});
    tags["failure_scope"] = json!(if end.event == "recovered" { "none" } else { failure_scope(rows.iter()) });
    let mut failures = rows.iter().filter(|row| row.event == "failure");
    tags["failure_count"] = json!(failures.clone().count().to_string());
    tags["fallback_used"] = json!(rows.iter().any(|row| row.event == "fallback_started").to_string());
    if let Some(last) = failures.next_back() {
        tags["last_failure_engine"] = json!(last.engine);
        tags["last_failure_cause"] = json!(failure_cause(last));
    }
    if let Some(source) = &root.http_status_source {
        tags["http_status_source"] = json!(source);
    }
    if let (Some(status), Some(role)) = (root.first_upstream_status, &root.first_upstream_role) {
        tags["first_upstream_status"] = json!(status.to_string());
        tags["first_upstream_role"] = json!(role);
    }
    if let Some(kind) = root.network_failure {
        tags["network_failure"] = json!(kind);
    }
    if let Some(range) = &root.last_range_result {
        tags["last_range_result"] = json!(range);
    }
    if let Some(outcome) = root.link_refresh_result {
        tags["link_refresh_result"] = json!(outcome);
        tags["last_auth_refresh"] = json!(outcome);
    }
    if let Some(shape) = &root.opening_body {
        tags["opening_body"] = json!(shape);
    }
    if let Some(provider) = provider {
        tags["provider"] = json!(provider);
    }
    if let Some(video_codec) = &root.video_codec {
        tags["video_codec"] = json!(video_codec);
    }
    if let Some(audio_codec) = &root.audio_codec {
        tags["audio_codec"] = json!(audio_codec);
    }
    if let Some(container) = &root.container {
        tags["container"] = json!(container);
    }
    if let Some(file_ext) = &root.file_ext {
        tags["file_ext"] = json!(file_ext);
    }
    if let Some(hdr) = &root.hdr {
        tags["hdr"] = json!(hdr);
    }
    if let Some(category) = &root.content_category {
        tags["content_category"] = json!(category);
    }
    if let Some(play_method) = &root.play_method {
        tags["play_method"] = json!(play_method);
    }
    let payload = json!({
        "event_id":id,"platform":"other","logger":"playback",
        "environment":if verification {"verification"} else {"production"},
        "timestamp":end.occurred_at_ms as f64 / 1000.0,
        "level":if end.event=="failed" {"error"} else {"info"},
        "release":format!("boxplayer-{}@{}",end.device,end.app_version),
        "message":format!("Playback {} at {}: {}",end.event,root.stage,cause),
        "fingerprint":[if verification { "playback-verification" } else { "playback" },
            "v2",end.device,end.event,root.source,provider.unwrap_or("none"),root.engine,root.stage,step,cause],
        "tags":tags,
        "contexts":{"playback":root},"breadcrumbs":{"values":crumbs}
    });
    Some(format!(
        "{}\n{}\n{}\n",
        json!({"event_id":id}),
        json!({"type":"event"}),
        payload
    ))
}

pub(crate) fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

fn device() -> &'static str {
    match std::env::consts::OS {
        "macos" => "tauri_macos",
        "windows" => "tauri_windows",
        _ => "tauri_linux",
    }
}

pub fn url_scheme(url: &str) -> Option<String> {
    let scheme = url.split(':').next()?.to_ascii_lowercase();
    match scheme.as_str() {
        "http" | "https" | "file" | "smb" | "nfs" | "ftp" | "webdav" | "dav" | "davs" | "rtsp" | "rtmp" => {
            Some(scheme)
        }
        _ => None,
    }
}

pub fn url_length_bucket(url: &str) -> Option<String> {
    let len = url.len();
    if len == 0 {
        return None;
    }
    Some(match len {
        0..=255 => "lt_256",
        256..=511 => "256_512",
        512..=1023 => "512_1024",
        1024..=2047 => "1024_2048",
        _ => "gt_2048",
    }.into())
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub(crate) struct PlaybackTiming {
    pub resolve_at_ms: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub open_at_ms: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub restart_at_ms: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cache_wait_count: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub longest_cache_wait_ms: Option<u32>,
    #[serde(skip)]
    waiting_since: Option<Instant>,
}

impl PlaybackTiming {
    pub(crate) fn started(resolve_at_ms: u64) -> Self {
        Self { resolve_at_ms, ..Default::default() }
    }

    // Reuse the existing paused-for-cache observation. It is not a decoder hang.
    pub(crate) fn observe_wait(&mut self, waiting: bool, now: Instant) {
        if !waiting {
            self.waiting_since = None;
        } else if let Some(start) = self.waiting_since {
            let ms = now.saturating_duration_since(start).as_millis().min(u32::MAX as u128) as u32;
            self.longest_cache_wait_ms = Some(self.longest_cache_wait_ms.unwrap_or(0).max(ms));
        } else {
            self.waiting_since = Some(now);
            self.cache_wait_count = Some(self.cache_wait_count.unwrap_or(0).saturating_add(1));
        }
    }
}

pub struct Incident {
    session: Option<uuid::Uuid>,
    diagnostics: Arc<Diagnostics>,
    generation: u64,
    id: String,
    step: u8,
    source: &'static str,
    worker_error: Option<&'static str>,
    provider: Option<String>,
    url_scheme: Option<String>,
    url_length_bucket: Option<String>,
    file_ext: Option<String>,
    terminal: bool,
    last_position: Option<(f64, Instant)>,
    progress: f64,
}

// Never send AppError.message, which may contain file names or signed URLs.
pub fn resolve_error_code(code: &str) -> String {
    let cleaned: String = code
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '_')
        .take(40)
        .collect();
    if cleaned.is_empty() {
        "RESOLVE_FAILED".into()
    } else {
        cleaned.to_ascii_lowercase()
    }
}

#[derive(Clone, Debug, Default)]
pub struct FailureContext {
    pub(crate) root_request: Option<crate::gateway::RootRequestTrace>,
    pub(crate) retry_kind: Option<&'static str>,
    pub(crate) output_dropped_frames: Option<u64>,
    pub(crate) decoder_dropped_frames: Option<u64>,
    pub(crate) av_sync_ms: Option<i32>,
    pub(crate) cache_duration_ms: Option<u32>,
    pub http_status: Option<u16>,
    pub http_status_source: Option<&'static str>,
    pub first_upstream_failure: Option<(u16, &'static str)>,
    pub last_http_status: Option<u16>,
    pub last_range_result: Option<String>,
    pub gateway_error: Option<String>,
    pub network_failure: Option<crate::settings::NetworkFailure>,
    pub content_category: Option<String>,
    pub opening_body: Option<String>,
    pub(crate) link_refresh_result: Option<LinkRefreshResult>,
    pub redirect_count: Option<u8>,
    pub response_ms: Option<u32>,
    pub range_supported: Option<bool>,
    pub is_hls: Option<bool>,
    pub elapsed_ms: Option<u32>,
}

impl FailureContext {
    pub fn from_resolution(error: &AppError, elapsed_ms: u64) -> Self {
        Self {
            http_status: error.source_http_status,
            http_status_source: error.source_http_status.map(|_| "source_api"),
            gateway_error: Some(resolve_error_code(error.code)),
            network_failure: error.network_failure,
            elapsed_ms: Some(elapsed_ms.min(u32::MAX as u64) as u32),
            ..Self::default()
        }
    }

    pub(crate) fn capture_output(&mut self, mpv: &crate::player::ffi::Mpv) {
        self.output_dropped_frames = mpv.json("frame-drop-count").and_then(|n| n.as_u64());
        self.decoder_dropped_frames = mpv.json("decoder-frame-drop-count").and_then(|n| n.as_u64());
        self.av_sync_ms = mpv.number("avsync").filter(|v| v.is_finite()).map(|v| (v * 1000.0).round() as i32);
        self.cache_duration_ms = mpv.number("demuxer-cache-duration")
            .filter(|v| v.is_finite() && *v >= 0.0).map(|v| (v * 1000.0).round() as u32);
    }

    pub(crate) fn supplement_mpv_error(&mut self, class: Option<&'static str>) {
        let Some(class) = class else { return };
        if self.gateway_error.is_some() || self.http_status.is_some() { return; }
        if let Some(status) = class.strip_prefix("http_").and_then(|s| s.parse::<u16>().ok()) {
            self.http_status = Some(status);
            self.http_status_source = Some("mpv_log");
        } else {
            self.gateway_error = Some(class.to_owned());
        }
    }

    pub fn from_gateway(
        diag: Option<crate::gateway::GatewayDiagnostic>,
        elapsed_ms: Option<u32>,
    ) -> Self {
        let mut ctx = Self {
            elapsed_ms,
            ..Self::default()
        };
        if let Some(diag) = diag {
            ctx.http_status = diag.http_status;
            ctx.http_status_source = diag.http_status_source;
            ctx.first_upstream_failure = diag.first_upstream_failure;
            ctx.gateway_error = diag.gateway_error;
            ctx.network_failure = diag.network_failure;
            ctx.opening_body = diag.opening_body.map(str::to_owned);
            ctx.link_refresh_result = diag.last_auth_refresh.map(|label| match label {
                "disabled" => LinkRefreshResult::Disabled,
                "resolve_failed" => LinkRefreshResult::ResolveFailed,
                "origin_changed" => LinkRefreshResult::OriginChanged,
                "url_changed" => LinkRefreshResult::UrlChanged,
                "headers_changed" => LinkRefreshResult::HeadersChanged,
                "unchanged" => LinkRefreshResult::Unchanged,
                _ => LinkRefreshResult::Unknown,
            });
            if let Some(resp) = diag.response {
                ctx.root_request = resp.request;
                ctx.last_http_status = Some(resp.status);
                ctx.last_range_result = resp.range_result.map(str::to_owned);
                ctx.content_category = resp.content_category.map(str::to_owned);
                ctx.redirect_count = Some(resp.redirect_count);
                ctx.response_ms = Some(resp.response_ms);
                ctx.range_supported = resp.range_supported;
                ctx.is_hls = Some(resp.is_hls);
            }
        }
        ctx
    }
}

// Never send AppError.message, which may contain file names or signed URLs.
fn worker_cause(code: &str) -> &'static str {
    match code {
        "MPV_RUNTIME" => "mpv_runtime",
        "MPV_LIBRARY_MISSING" => "mpv_library_missing",
        "MPV_RENDERER_MISSING" => "mpv_renderer_missing",
        "MPV_RUNTIME_INACCESSIBLE" => "mpv_runtime_inaccessible",
        "MPV_RUNTIME_LOAD_FAILED" => "mpv_runtime_load_failed",
        "RENDER_PLATFORM" => "render_platform",
        "MPV_INPUT" => "mpv_input",
        "MPV_ERROR" => "mpv_error",
        "STORAGE_IO" => "storage_io",
        "PLAYER_IDENTITY" => "player_identity",
        _ => "worker_failed",
    }
}

impl Incident {
    pub fn source_failure(app: &AppHandle, snapshot: &Snapshot, media_url: &str, error: &AppError) {
        if matches!(error.code, "CANCELLED" | "PLAYER_STOPPED" | "APP_CLOSING" | "PLAYBACK_LIMIT") { return; }
        let ctx = FailureContext::from_resolution(error, now_ms().saturating_sub(snapshot.timing.resolve_at_ms));
        if let Some(report) = Self::start_with_context(app, snapshot, media_url, "resolve_source", None, ctx) {
            report.finish_failure(app, "resolve_source");
        }
    }

    pub fn worker_failure(app: &AppHandle, snapshot: &Snapshot, media_url: &str, code: &str) {
        let stage = if snapshot.video_ready { "during_playback" } else { "open_input" };
        if let Some(report) = Self::start_detailed(
            app,
            snapshot,
            media_url,
            stage,
            None,
            FailureContext::default(),
            Some(worker_cause(code)),
        ) {
            report.finish_failure(app, stage);
        }
    }

    pub fn record_failure(
        incident: &mut Option<Self>,
        app: &AppHandle,
        snapshot: &Snapshot,
        media_url: &str,
        stage: &str,
        code: Option<i32>,
    ) {
        Self::record_failure_with_context(
            incident,
            app,
            snapshot,
            media_url,
            stage,
            code,
            FailureContext::default(),
        );
    }

    pub fn record_failure_with_context(
        incident: &mut Option<Self>,
        app: &AppHandle,
        snapshot: &Snapshot,
        media_url: &str,
        stage: &str,
        code: Option<i32>,
        ctx: FailureContext,
    ) {
        if let Some(report) = incident {
            report.record_detailed("failure", stage, code, Some(snapshot), ctx);
        } else {
            *incident = Self::start_detailed(app, snapshot, media_url, stage, code, ctx, None);
        }
    }

    pub fn start(
        app: &AppHandle,
        snapshot: &Snapshot,
        media_url: &str,
        stage: &str,
        code: Option<i32>,
    ) -> Option<Self> {
        Self::start_detailed(app, snapshot, media_url, stage, code, FailureContext::default(), None)
    }

    pub fn start_with_context(
        app: &AppHandle,
        snapshot: &Snapshot,
        media_url: &str,
        stage: &str,
        code: Option<i32>,
        ctx: FailureContext,
    ) -> Option<Self> {
        Self::start_detailed(app, snapshot, media_url, stage, code, ctx, None)
    }

    fn start_detailed(
        app: &AppHandle,
        snapshot: &Snapshot,
        media_url: &str,
        stage: &str,
        code: Option<i32>,
        ctx: FailureContext,
        worker_error: Option<&'static str>,
    ) -> Option<Self> {
        let diagnostics = app.try_state::<Arc<Diagnostics>>()?.inner().clone();
        let mut incident = Self::for_snapshot(diagnostics, snapshot, media_url, worker_error)?;
        incident.record_detailed("failure", stage, code, Some(snapshot), ctx);
        Some(incident)
    }

    fn for_snapshot(
        diagnostics: Arc<Diagnostics>,
        snapshot: &Snapshot,
        media_url: &str,
        worker_error: Option<&'static str>,
    ) -> Option<Self> {
        let generation = {
            let state = diagnostics.inner.lock().unwrap();
            if !state.stored.enabled {
                return None;
            }
            state.generation
        };
        use crate::player::PlaybackSource;
        let provider = snapshot.diagnostic_provider.clone();
        let source = match snapshot.playback_source {
            PlaybackSource::MediaServer => "media_server",
            PlaybackSource::Web => "web",
            PlaybackSource::Local => "local",
            PlaybackSource::Cloud => "cloud",
            PlaybackSource::Nas => "nas",
            PlaybackSource::Unknown if snapshot.server_playback.is_some() => "media_server",
            PlaybackSource::Unknown => "unknown",
        };
        Some(Self {
            session: uuid::Uuid::parse_str(&snapshot.session_id).ok(),
            diagnostics,
            generation,
            id: uuid::Uuid::new_v4().to_string(),
            step: 0,
            source,
            worker_error,
            provider,
            url_scheme: url_scheme(media_url),
            url_length_bucket: url_length_bucket(media_url),
            file_ext: file_extension(&snapshot.display_path)
                .or_else(|| file_extension(media_url)),
            terminal: false,
            last_position: None,
            progress: 0.0,
        })
    }

    fn record(&mut self, event: &str, stage: &str, code: Option<i32>, snapshot: Option<&Snapshot>) {
        self.record_detailed(event, stage, code, snapshot, FailureContext::default());
    }

    fn record_detailed(
        &mut self,
        event: &str,
        stage: &str,
        code: Option<i32>,
        snapshot: Option<&Snapshot>,
        ctx: FailureContext,
    ) {
        if self.step >= 8 || (!self.terminal && self.step >= 7) {
            return;
        }
        self.step += 1;
        let mut media = MediaFormat::default();
        if let Some(ext) = &self.file_ext {
            media.file_ext = Some(ext.clone());
        }
        if let Some(hint) = snapshot
            .and_then(|s| s.server_selection.as_ref())
            .and_then(|sel| sel.media_format.as_ref())
        {
            media.merge_from(hint, true);
        }
        if let Some(hint) = snapshot
            .and_then(|s| s.server_playback.as_ref())
            .and_then(|ctx| ctx.media_format.as_ref())
        {
            media.merge_from(hint, true);
        }
        if let Some(runtime) = snapshot.and_then(|s| s.diagnostic_format.as_ref()) {
            media.merge_from(runtime, true);
        }
        if media.video_codec.is_none() {
            media.video_codec = codec(snapshot, "video");
        }
        if media.audio_codec.is_none() {
            media.audio_codec = codec(snapshot, "audio");
        }
        if media.subtitle_codec.is_none() {
            media.subtitle_codec = codec(snapshot, "sub");
        }
        if media.container.is_none() {
            media.container = media
                .file_ext
                .as_deref()
                .and_then(|ext| normalize_container(ext, Some(ext)));
        }
        if media.width.is_none() {
            media.width = snapshot
                .map(|value| value.video_width)
                .filter(|value| (1..=16384).contains(value));
        }
        if media.height.is_none() {
            media.height = snapshot
                .map(|value| value.video_height)
                .filter(|value| (1..=16384).contains(value));
        }
        self.diagnostics.append(
            self.generation,
            Event {
                diagnostic_id: self.id.clone(),
                playback_session_id: self.session,
                output_dropped_frames: ctx.output_dropped_frames,
                decoder_dropped_frames: ctx.decoder_dropped_frames,
                av_sync_ms: ctx.av_sync_ms,
                cache_duration_ms: ctx.cache_duration_ms,
                timing: snapshot.map(|s| s.timing.clone()).filter(|timing| timing.resolve_at_ms > 0),
                root_request: ctx.root_request,
                retry_kind: ctx.retry_kind.map(str::to_owned),
                step: self.step,
                occurred_at_ms: now_ms(),
                event: event.into(),
                app_version: self.diagnostics.version.clone(),
                device: device().into(),
                source: self.source.into(),
                provider: self.provider.clone(),
                engine: "mpv".into(),
                stage: stage.into(),
                worker_error: self.worker_error.map(str::to_owned),
                error_domain: self.worker_error.map(|_| "player_worker".to_owned())
                    .or_else(|| code.map(|_| "mpv".to_owned())),
                what: code,
                http_status: ctx.http_status,
                http_status_source: ctx.http_status_source.map(str::to_owned),
                first_upstream_status: ctx.first_upstream_failure.map(|(status, _)| status),
                first_upstream_role: ctx.first_upstream_failure.map(|(_, role)| role.to_owned()),
                last_http_status: ctx.last_http_status,
                last_range_result: ctx.last_range_result,
                gateway_error: ctx.gateway_error,
                network_failure: ctx.network_failure,
                content_category: ctx.content_category,
                opening_body: ctx.opening_body,
                link_refresh_result: ctx.link_refresh_result,
                redirect_count: ctx.redirect_count,
                response_ms: ctx.response_ms,
                range_supported: ctx.range_supported,
                play_method: snapshot
                    .and_then(|s| s.server_playback.as_ref())
                    .map(|c| c.normalized_play_method().to_owned()),
                is_hls: ctx.is_hls,
                elapsed_ms: ctx.elapsed_ms,
                url_scheme: self.url_scheme.clone(),
                url_length_bucket: self.url_length_bucket.clone(),
                file_ext: media.file_ext,
                container: media.container,
                position_seconds: snapshot
                    .filter(|s| s.position.is_finite() && s.position >= 0.0)
                    .map(|s| s.position as u64),
                buffering: snapshot.map(|s| s.buffering),
                first_frame: snapshot.map(|s| s.video_ready),
                video_codec: media.video_codec,
                video_profile: media.video_profile,
                pix_fmt: media.pix_fmt,
                bit_depth: media.bit_depth,
                hdr: media.hdr,
                color_transfer: media.color_transfer,
                color_primaries: media.color_primaries,
                interlaced: media.interlaced,
                audio_codec: media.audio_codec,
                audio_channels: media.audio_channels,
                audio_sample_rate: media.audio_sample_rate,
                audio_passthrough: media.audio_passthrough,
                subtitle_codec: media.subtitle_codec,
                decoder: media.decoder,
                hw_decode: media.hw_decode,
                fps: media.fps,
                bitrate_bucket: media.bitrate_bucket,
                engine_version: snapshot.and_then(|s| normalized_engine_version(&s.engine_version)),
                width: media.width,
                height: media.height,
            },
        );
    }

    pub fn retry(&mut self, kind: &'static str) {
        self.last_position = None;
        self.progress = 0.0;
        self.record_detailed("fallback_started", "restart", None, None, FailureContext {
            retry_kind: Some(kind), ..Default::default()
        });
    }

    pub fn refresh_rejected(&mut self, snapshot: &Snapshot, error: &AppError, elapsed: Duration) {
        if error.source_http_status.is_none() { return; }
        self.retry("refresh_link");
        let ctx = FailureContext::from_resolution(error, elapsed.as_millis() as u64);
        self.record_detailed("failure", "resolve_source", None, Some(snapshot), ctx);
    }

    pub fn recovered(mut self, snapshot: &Snapshot, ctx: FailureContext) {
        self.terminal = true;
        self.record_detailed("recovered", "during_playback", None, Some(snapshot), ctx);
    }

    // Preflight can fail before a player window exists. Use the same pending
    // evidence and native session as the diagnostic, without a second attempt.
    pub fn finish_failure(self, app: &AppHandle, stage: &str) {
        if let Some(session) = self.session {
            let scope = {
                let inner = self.diagnostics.inner.lock().unwrap();
                if inner.generation != self.generation || !inner.stored.enabled { return; }
                failure_scope(inner.stored.events.iter().filter(|row| row.diagnostic_id == self.id))
            };
            let outcome = if stage == "resolve_source" { "source_failed" } else { "player_failed" };
            let _ = crate::usage::usage_event(
                app.clone(), outcome.into(), None, Some(session.to_string()), Some(self.source.into()), Some(scope.into()),
            );
        }
        self.finish("failed", stage);
    }

    pub fn finish(mut self, event: &str, stage: &str) {
        self.terminal = true;
        self.record(event, stage, None, None);
    }

    pub fn observes_recovery(&mut self, snapshot: &Snapshot) -> bool {
        if !snapshot.video_ready
            || snapshot.state != "playing"
            || snapshot.buffering
            || !snapshot.position.is_finite()
        {
            self.last_position = None;
            self.progress = 0.0;
            return false;
        }
        let now = Instant::now();
        if let Some((position, last)) = self.last_position {
            let elapsed = now.duration_since(last).as_secs_f64();
            let step = snapshot.position - position;
            if elapsed <= 2.0 && step > 0.0 && step <= elapsed * snapshot.speed.max(1.0) + 0.3 {
                self.progress += elapsed.min(step);
            } else if step != 0.0 || elapsed > 2.0 {
                self.progress = 0.0;
            }
        }
        self.last_position = Some((snapshot.position, now));
        self.progress >= 2.0
    }
}

impl Drop for Incident {
    fn drop(&mut self) {
        if !self.terminal {
            self.terminal = true;
            self.record("interrupted", "restart", None, None);
        }
    }
}

#[tauri::command]
pub fn playback_diagnostics_settings(
    state: tauri::State<'_, Arc<Diagnostics>>,
) -> DiagnosticSettings {
    state.settings()
}

#[tauri::command]
pub fn playback_diagnostics_set_enabled(
    state: tauri::State<'_, Arc<Diagnostics>>,
    usage: tauri::State<'_, Arc<crate::usage::Usage>>,
    enabled: bool,
) -> Result<DiagnosticSettings, AppError> {
    let settings = state.inner().enable(enabled)?;
    if let Err(err) = usage.inner().set_enabled(enabled) {
        return Err(AppError::io(std::io::Error::other(err)));
    }
    Ok(settings)
}

#[cfg(test)]
#[path = "playback_verification.rs"]
mod verification;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scope_needs_direct_evidence_and_prefers_external_errors() {
        let row = Event { event: "failure".into(), ..Default::default() };
        let classify = |e: Event| failure_scope([&e].into_iter());
        for (status, expected) in [(401, "auth"), (403, "upstream"), (404, "resource"),
            (410, "resource"), (408, "network"), (418, "upstream"), (429, "upstream"), (451, "upstream"), (500, "upstream")] {
            assert_eq!(classify(Event { http_status: Some(status),
                http_status_source: Some("gateway_root".into()), ..row.clone() }), expected);
        }
        for shape in ["html", "json_object", "json_array", "empty"] {
            assert_eq!(classify(Event { opening_body: Some(shape.into()), ..row.clone() }), "resource");
        }
        let mut share = Event { provider: Some("smb".into()), http_status: Some(502),
            http_status_source: Some("gateway_root".into()), ..row.clone() };
        assert_eq!(classify(share.clone()), "unknown");
        share.root_request = Some(crate::gateway::RootRequestTrace { share_failure: Some(crate::network_share::ShareFailure::Auth),
            ..Default::default() });
        assert_eq!(classify(share), "auth");
        let api = Event { http_status: Some(401), http_status_source: Some("source_api".into()),
            stage: "open_input".into(), ..row.clone() };
        assert_eq!(failure_step(&api), "resolve_source");
        assert_eq!(classify(api), "auth");
        let local = Event { worker_error: Some("mpv_library_missing".into()), ..row.clone() };
        assert_eq!(classify(local.clone()), "client");
        let upstream = Event { http_status: Some(503), http_status_source: Some("hls_key".into()), ..row.clone() };
        assert_eq!(failure_scope([&local, &upstream].into_iter()), "upstream");
        for code in ["mpv_error", "mpv_input", "video_decode", "mpv_runtime", "worker_failed"] {
            assert_eq!(classify(Event { worker_error: Some(code.into()), what: Some(-17), ..row.clone() }), "unknown");
        }
        assert_eq!(classify(Event { http_status: Some(401), http_status_source: Some("mpv_log".into()),
            content_category: Some("html".into()), ..row.clone() }), "unknown");
        assert_eq!(classify(Event { network_failure: Some(crate::settings::NetworkFailure::ConnectTimeout),
            ..row.clone() }), "network");
    }

    #[test]
    fn engine_version_keeps_only_nonempty_numeric_components() {
        for raw in ["mpv v0.41.0", "mpv 0.41.0", "v0.41.0", "0.41.0", "mpv v0.41.0-27-gabc123"] {
            assert_eq!(normalized_engine_version(raw).as_deref(), Some("0.41.0"));
        }
        assert_eq!(normalized_engine_version("mpv 0.40").as_deref(), Some("0.40"));
        for raw in ["", "mpv v", "mpv v0", "mpv .", "mpv .41.0", "mpv v0..0", "0.41.",
                    "mpv vv0.41.0", "mpv mpv 0.41.0", "mpv v0.41.0 private", "private.0",
                    "mpv v０.41.0", "mpv v0.41.0/private", "v12345678901234567890123.0"] {
            assert_eq!(normalized_engine_version(raw), None);
        }
    }

    #[test]
    fn worker_errors_are_bounded_and_grouped_without_fake_mpv_codes() {
        for (code, expected) in [("RENDER_PLATFORM", "render_platform"), ("MPV_RUNTIME", "mpv_runtime"),
                                 ("MPV_LIBRARY_MISSING", "mpv_library_missing"),
                                 ("MPV_RENDERER_MISSING", "mpv_renderer_missing"),
                                 ("MPV_RUNTIME_INACCESSIBLE", "mpv_runtime_inaccessible"),
                                 ("MPV_RUNTIME_LOAD_FAILED", "mpv_runtime_load_failed"),
                                 ("private", "worker_failed")] {
            let mut row = Event {
                diagnostic_id: uuid::Uuid::new_v4().to_string(),
                event: "failure".into(), stage: "open_input".into(),
                error_domain: Some("player_worker".into()),
                worker_error: Some(worker_cause(code).into()), ..Default::default()
            };
            let mut rows = vec![row.clone()];
            row.event = "failed".into();
            rows.push(row);
            let data = envelope(&rows, true).unwrap();
            assert!(data.contains(&format!("at open_input: {expected}")));
            assert!(!data.contains("private") && !data.contains("unknown_0"));
        }
    }

    #[test]
    fn preserves_initial_failure_and_filters_unknown_fields() {
        let mut row: Event = serde_json::from_value(serde_json::json!({
            "diagnostic_id": uuid::Uuid::new_v4().to_string(), "step":1, "occurred_at_ms":now_ms(),
            "event":"failure","app_version":"0.1","device":device(),"source":"web",
            "engine":"mpv","stage":"open_input","what":-17,"url":"private"
        }))
        .unwrap();
        let mut rows = vec![row.clone()];
        assert!(envelope(&rows, true).is_none());
        row.step = 2;
        row.event = "failed".into();
        rows.push(row);
        let data = envelope(&rows, true).unwrap();
        assert!(data.contains("unknown_format") && !data.contains("private"));
    }

    #[tokio::test]
    #[ignore = "sends a verification event to the playback project"]
    async fn sends_complete_incident_and_drains_queue() {
        let dir = tempfile::tempdir().unwrap();
        let diagnostics = Diagnostics::open(dir.path().join("queue.json"), "0.1".into());
        let id = uuid::Uuid::new_v4();
        let mut row: Event = serde_json::from_value(serde_json::json!({
            "diagnostic_id":id,"step":1,"occurred_at_ms":now_ms(),"event":"failure",
            "app_version":"0.1","device":device(),"source":"local","engine":"mpv",
            "stage":"open_input","what":-17,"error_domain":"mpv"
        }))
        .unwrap();
        let token = CancellationToken::new();
        {
            let mut state = diagnostics.inner.lock().unwrap();
            state.upload = Some(token.clone());
            state.stored.events.push(row.clone());
            row.step = 2;
            row.event = "failed".into();
            state.stored.events.push(row);
        }
        tokio::time::timeout(
            Duration::from_secs(20),
            diagnostics.clone().upload(0, token),
        )
        .await
        .unwrap();
        assert!(diagnostics.inner.lock().unwrap().stored.events.is_empty());
        println!("verification_id={}", id.simple());
    }

    #[test]
    fn diagnostics_default_to_enabled_and_keep_explicit_opt_out() {
        assert!(serde_json::from_str::<Stored>("{}").unwrap().enabled);
        assert!(
            !serde_json::from_str::<Stored>(r#"{"enabled":false}"#)
                .unwrap()
                .enabled
        );
    }

    #[test]
    fn prefers_gateway_http_status_and_buckets_url_safely() {
        let id = uuid::Uuid::new_v4().to_string();
        let step1: Event = serde_json::from_value(serde_json::json!({
            "diagnostic_id": id,
            "step": 1,
            "occurred_at_ms": now_ms(),
            "event": "failure",
            "app_version": "6.0.7",
            "device": device(),
            "source": "cloud",
            "provider": "115",
            "engine": "mpv",
            "stage": "open_input",
            "what": -13,
            "url_scheme": "https",
            "url_length_bucket": "512_1024"
        }))
        .unwrap();
        let step2: Event = serde_json::from_value(serde_json::json!({
            "diagnostic_id": id,
            "step": 2,
            "occurred_at_ms": now_ms(),
            "event": "failure",
            "app_version": "6.0.7",
            "device": device(),
            "source": "cloud",
            "provider": "115",
            "engine": "mpv",
            "stage": "open_input",
            "what": -13,
            "http_status": 403,
            "url_scheme": "https",
            "url_length_bucket": "512_1024"
        }))
        .unwrap();
        let mut terminal = step2.clone();
        terminal.step = 3;
        terminal.event = "failed".into();
        let payload = envelope(&[step1, step2, terminal], true).unwrap();
        assert!(payload.contains("\"cause\":\"http_403\""));
        assert!(payload.contains("\"provider\":\"115\""));
        assert!(payload.contains("512_1024"));
        assert_eq!(url_scheme("smb://secret-host/share/file.mkv").as_deref(), Some("smb"));
        assert_eq!(url_length_bucket("https://example.com/a").as_deref(), Some("lt_256"));
    }

    #[test]
    fn hls_gateway_and_mpv_log_statuses_stay_distinct() {
        let mut ctx = FailureContext::from_gateway(Some(crate::gateway::GatewayDiagnostic {
            http_status: Some(500),
            http_status_source: Some("hls_key"),
            first_upstream_failure: Some((503, "hls_playlist")),
            response: Some(crate::gateway::ProxyResponseMeta { status: 200, ..Default::default() }),
            ..Default::default()
        }), None);
        ctx.supplement_mpv_error(Some("http_502"));
        let failure = Event {
            diagnostic_id: uuid::Uuid::new_v4().to_string(),
            event: "failure".into(),
            http_status: ctx.http_status,
            http_status_source: ctx.http_status_source.map(str::to_owned),
            first_upstream_status: ctx.first_upstream_failure.map(|(status, _)| status),
            first_upstream_role: ctx.first_upstream_failure.map(|(_, role)| role.to_owned()),
            last_http_status: ctx.last_http_status,
            ..Default::default()
        };
        let mut terminal = failure.clone();
        terminal.event = "failed".into();
        let payload = envelope(&[failure, terminal], true).unwrap();
        let event: serde_json::Value = serde_json::from_str(payload.lines().nth(2).unwrap()).unwrap();
        assert_eq!(event["tags"]["cause"], "http_500");
        assert_eq!(event["tags"]["http_status_source"], "hls_key");
        assert_eq!(event["tags"]["first_upstream_status"], "503");
        assert_eq!(event["tags"]["first_upstream_role"], "hls_playlist");
        assert_eq!(event["contexts"]["playback"]["last_http_status"], 200);
        let mut log_only = FailureContext::default();
        log_only.supplement_mpv_error(Some("http_500"));
        assert_eq!(log_only.http_status, Some(500));
        assert_eq!(log_only.http_status_source, Some("mpv_log"));
        assert!(log_only.first_upstream_failure.is_none());
    }

    #[test]
    fn network_failure_preserves_the_gateway_cause() {
        let failure = Event {
            diagnostic_id: uuid::Uuid::new_v4().to_string(),
            event: "failure".into(),
            engine: "mpv".into(),
            stage: "open_input".into(),
            gateway_error: Some("HTTP_NETWORK".into()),
            network_failure: Some(crate::settings::NetworkFailure::ConnectionRefused),
            ..Default::default()
        };
        let mut terminal = failure.clone();
        terminal.event = "failed".into();
        terminal.network_failure = None;
        let payload = envelope(&[failure, terminal], true).unwrap();
        let event: serde_json::Value = serde_json::from_str(payload.lines().nth(2).unwrap()).unwrap();
        assert_eq!(event["tags"]["network_failure"], "connection_refused");
        assert_eq!(event["tags"]["cause"], "HTTP_NETWORK");
        assert_eq!(event["fingerprint"].as_array().unwrap().last().unwrap(), "HTTP_NETWORK");
    }

    #[test]
    fn encodes_response_metadata_play_method_and_resolve_error_code() {
        let id = uuid::Uuid::new_v4().to_string();
        let ctx = FailureContext::from_gateway(
            Some(crate::gateway::GatewayDiagnostic {
                http_status: None,
                http_status_source: None,
                first_upstream_failure: None,
                gateway_error: Some("STREAM_INTERRUPTED".into()),
                network_failure: None,
                opening_body: Some("mp4"),
                last_auth_refresh: Some("headers_changed"),
                response: Some(crate::gateway::ProxyResponseMeta {
                    request: None,
                    status: 206,
                    content_category: Some("video"),
                    redirect_count: 1,
                    response_ms: 420,
                    range_supported: Some(true),
                    range_result: Some("seek_partial"),
                    is_hls: false,
                }),
            }),
            Some(43_120),
        );
        let failure: Event = serde_json::from_value(serde_json::json!({
            "diagnostic_id": id,
            "step": 1,
            "occurred_at_ms": now_ms(),
            "event": "failure",
            "app_version": "6.0.9",
            "device": device(),
            "source": "media_server",
            "provider": "emby",
            "engine": "mpv",
            "stage": "open_input",
            "what": -13,
            "http_status": ctx.http_status,
            "last_http_status": ctx.last_http_status,
            "last_range_result": ctx.last_range_result,
            "gateway_error": ctx.gateway_error,
            "content_category": ctx.content_category,
            "opening_body": ctx.opening_body,
            "last_auth_refresh": ctx.link_refresh_result,
            "redirect_count": ctx.redirect_count,
            "response_ms": ctx.response_ms,
            "range_supported": ctx.range_supported,
            "play_method": "transcode",
            "is_hls": ctx.is_hls,
            "elapsed_ms": ctx.elapsed_ms,
        }))
        .unwrap();
        let mut terminal = failure.clone();
        terminal.step = 2;
        terminal.event = "failed".into();
        let payload = envelope(&[failure, terminal], true).unwrap();
        assert!(payload.contains("\"cause\":\"STREAM_INTERRUPTED\""));
        assert!(payload.contains("\"last_http_status\":206"));
        assert!(payload.contains("\"last_range_result\":\"seek_partial\""));
        assert!(payload.contains("\"opening_body\":\"mp4\""));
        assert!(payload.contains("\"last_auth_refresh\":\"headers_changed\""));
        assert!(payload.contains("\"last_failure_cause\":\"STREAM_INTERRUPTED\""));
        assert!(payload.contains("\"content_category\":\"video\""));
        assert!(payload.contains("\"redirect_count\":1"));
        assert!(payload.contains("\"response_ms\":420"));
        assert!(payload.contains("\"range_supported\":true"));
        assert!(payload.contains("\"play_method\":\"transcode\""));
        assert!(payload.contains("\"elapsed_ms\":43120"));
        assert_eq!(resolve_error_code("QUARK"), "quark");
        assert_eq!(resolve_error_code("HTTP/403 secret!"), "http403secret");
        assert_eq!(resolve_error_code("!!!"), "RESOLVE_FAILED");
    }

    #[test]
    fn preserves_unsupported_codecs_and_emits_unified_format_tags() {
        // Unsupported / rare codecs must NOT be dropped
        assert_eq!(normalize_video_codec("rv40").as_deref(), Some("rv40"));
        assert_eq!(normalize_video_codec("wmv3").as_deref(), Some("wmv3"));
        assert_eq!(normalize_video_codec("WVC1").as_deref(), Some("vc1"));
        assert_eq!(normalize_video_codec("dvhe.08.06").as_deref(), Some("hevc"));
        assert_eq!(normalize_video_codec("video/dolby-vision").as_deref(), Some("hevc"));
        assert_eq!(normalize_video_codec("video/x-vnd.on2.vp9").as_deref(), Some("vp9"));
        assert_eq!(normalize_video_codec("boxd"), None);
        assert_eq!(normalize_audio_codec("truehd").as_deref(), Some("truehd"));
        assert_eq!(normalize_audio_codec("mlp").as_deref(), Some("mlp"));
        assert_eq!(normalize_audio_codec("ac-4").as_deref(), Some("ac4"));
        assert_eq!(normalize_audio_codec("audio/vnd.dts.hd").as_deref(), Some("dts_hd"));
        assert_eq!(normalize_audio_codec("wmav2").as_deref(), Some("wmav2"));
        assert_eq!(normalize_subtitle_codec("hdmv_pgs_subtitle").as_deref(), Some("pgs"));
        assert_eq!(normalize_color_primaries("bt.2020").as_deref(), Some("bt2020"));
        assert_eq!(normalize_color_primaries("bt.709").as_deref(), Some("bt709"));
        assert_eq!(normalize_sample_rate(48_000), Some(48_000));
        assert_eq!(normalize_sample_rate(0), None);

        // Pre-playback Plex media parsing
        let plex_media = serde_json::json!({
            "container": "mkv",
            "bitrate": 52_000u64,
            "videoCodec": "hevc",
            "videoProfile": "main 10",
            "audioCodec": "dca",
            "audioChannels": 6,
            "width": 3840,
            "height": 2160
        });
        let plex_part = serde_json::json!({
            "file": "/volume1/private/Secret.Remux.2026.mkv",
            "container": "mkv",
            "Stream": [
                {
                    "streamType": 1, "codec": "hevc", "profile": "main 10", "bitDepth": 10,
                    "colorTrc": "smpte2084", "colorPrimaries": "bt2020", "DOVIProfile": 7,
                    "scanType": "progressive", "width": 3840, "height": 2160, "frameRate": 23.976
                },
                { "streamType": 2, "codec": "truehd", "channels": 8, "samplingRate": 48000, "selected": true },
                { "streamType": 3, "codec": "pgs", "selected": true }
            ]
        });
        let pfmt = MediaFormat::from_plex_media(&plex_media, &plex_part);
        assert_eq!(pfmt.file_ext.as_deref(), Some("mkv"));
        assert_eq!(pfmt.container.as_deref(), Some("matroska"));
        assert_eq!(pfmt.video_codec.as_deref(), Some("hevc"));
        assert_eq!(pfmt.video_profile.as_deref(), Some("main_10"));
        assert_eq!(pfmt.bit_depth, Some(10));
        assert_eq!(pfmt.hdr.as_deref(), Some("dv_p7"));
        assert_eq!(pfmt.color_transfer.as_deref(), Some("pq"));
        assert_eq!(pfmt.color_primaries.as_deref(), Some("bt2020"));
        assert_eq!(pfmt.interlaced, Some(false));
        assert_eq!(pfmt.fps, Some(24));
        assert_eq!(pfmt.bitrate_bucket.as_deref(), Some("30_60m"));
        assert_eq!(pfmt.audio_codec.as_deref(), Some("truehd"));
        assert_eq!(pfmt.audio_channels, Some(8));
        assert_eq!(pfmt.audio_sample_rate, Some(48_000));
        assert_eq!(pfmt.subtitle_codec.as_deref(), Some("pgs"));

        // Sanitized file extension ignores path/query and web scripts
        assert_eq!(
            file_extension("https://secret.example/movies/Private.rmvb?token=abc").as_deref(),
            Some("rmvb")
        );
        assert_eq!(file_extension("challenge.html"), None);
        assert_eq!(file_extension("https://media.top?name=/test.mp4"), None);
        assert_eq!(file_extension("//media.one#clip.mkv"), None);
        assert_eq!(file_extension("https://media.work/"), None);
        assert_eq!(file_extension("https://media.work/archive.mkv/"), None);

        // Pre-playback Jellyfin MediaSource parsing
        let source = serde_json::json!({
            "Path": "/mnt/private/Secret.Movie.mkv",
            "Container": "mkv",
            "Bitrate": 48_000_000u64,
            "MediaStreams": [
                {
                    "Type": "Video", "Index": 0, "Codec": "hevc", "Profile": "Main 10",
                    "PixelFormat": "yuv420p10le", "BitDepth": 10, "VideoRangeType": "DOVIWithHDR10",
                    "DvProfile": 8, "ColorTransfer": "smpte2084", "Width": 3840, "Height": 2160,
                    "AverageFrameRate": 23.976
                },
                { "Type": "Audio", "Index": 1, "Codec": "truehd", "Channels": 8, "IsDefault": true },
                { "Type": "Subtitle", "Index": 2, "Codec": "pgssub", "IsDefault": true }
            ]
        });
        let fmt = MediaFormat::from_jellyfin_source(&source, Some(1), Some(2));
        assert_eq!(fmt.file_ext.as_deref(), Some("mkv"));
        assert_eq!(fmt.container.as_deref(), Some("matroska"));
        assert_eq!(fmt.video_codec.as_deref(), Some("hevc"));
        assert_eq!(fmt.video_profile.as_deref(), Some("main_10"));
        assert_eq!(fmt.pix_fmt.as_deref(), Some("yuv420p10le"));
        assert_eq!(fmt.bit_depth, Some(10));
        assert_eq!(fmt.hdr.as_deref(), Some("dv_p8"));
        assert_eq!(fmt.color_transfer.as_deref(), Some("pq"));
        assert_eq!(fmt.fps, Some(24));
        assert_eq!(fmt.bitrate_bucket.as_deref(), Some("30_60m"));
        assert_eq!(fmt.audio_codec.as_deref(), Some("truehd"));
        assert_eq!(fmt.audio_channels, Some(8));
        assert_eq!(fmt.subtitle_codec.as_deref(), Some("pgs"));

        // Verify envelope includes unified fields and tags without leaking file names
        let id = uuid::Uuid::new_v4().to_string();
        let mut row: Event = serde_json::from_value(serde_json::json!({
            "diagnostic_id": id, "step": 1, "occurred_at_ms": now_ms(),
            "event": "failure", "app_version": "6.0.8", "device": device(),
            "source": "media_server", "provider": "emby", "engine": "mpv",
            "stage": "open_input", "what": -17,
            "file_ext": fmt.file_ext, "container": fmt.container,
            "video_codec": fmt.video_codec, "video_profile": fmt.video_profile,
            "pix_fmt": fmt.pix_fmt, "bit_depth": fmt.bit_depth, "hdr": fmt.hdr,
            "color_transfer": fmt.color_transfer, "fps": fmt.fps,
            "bitrate_bucket": fmt.bitrate_bucket, "audio_codec": fmt.audio_codec,
            "audio_channels": fmt.audio_channels, "subtitle_codec": fmt.subtitle_codec
        }))
        .unwrap();
        let mut end = row.clone();
        end.step = 2;
        end.event = "failed".into();
        let payload = envelope(&[row, end], true).unwrap();
        assert!(payload.contains("\"video_profile\":\"main_10\""));
        assert!(payload.contains("\"pix_fmt\":\"yuv420p10le\""));
        assert!(payload.contains("\"hdr\":\"dv_p8\""));
        assert!(payload.contains("\"audio_codec\":\"truehd\""));
        assert!(payload.contains("\"subtitle_codec\":\"pgs\""));
        assert!(payload.contains("\"file_ext\":\"mkv\""));
        assert!(!payload.contains("Secret"));
    }
}
