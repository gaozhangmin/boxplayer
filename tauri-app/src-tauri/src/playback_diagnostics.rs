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

#[derive(Clone, Deserialize, Serialize)]
struct Event {
    diagnostic_id: String,
    step: u8,
    occurred_at_ms: u64,
    event: String,
    app_version: String,
    device: String,
    source: String,
    engine: String,
    stage: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    error_domain: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    what: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    width: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    height: Option<u32>,
    position_seconds: Option<u64>,
    buffering: Option<bool>,
    first_frame: Option<bool>,
    video_codec: Option<String>,
    audio_codec: Option<String>,
    engine_version: Option<String>,
}

#[derive(Deserialize, Serialize)]
#[serde(default)]
struct Stored {
    enabled: bool,
    last_id: Option<String>,
    events: Vec<Event>,
}
impl Default for Stored {
    fn default() -> Self {
        Self {
            enabled: true,
            last_id: None,
            events: Vec::new(),
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticSettings {
    pub enabled: bool,
    last_id: Option<String>,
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
        let stored = fs::read(&path)
            .ok()
            .and_then(|value| serde_json::from_slice::<Stored>(&value).ok())
            .unwrap_or_default();
        Arc::new(Self {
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
        })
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
            last_id: state.stored.last_id.clone(),
        }
    }

    fn enable(self: &Arc<Self>, enabled: bool) -> Result<DiagnosticSettings, AppError> {
        {
            let mut state = self.inner.lock().unwrap();
            if state.stored.enabled != enabled {
                let updated = Stored {
                    enabled,
                    last_id: None,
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
            while state.stored.events.len() >= LIMIT {
                let oldest = state.stored.events[0].diagnostic_id.clone();
                state
                    .stored
                    .events
                    .retain(|event| event.diagnostic_id != oldest);
            }
            if row.step == 1 {
                state.stored.last_id = Some(row.diagnostic_id.clone());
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

fn codec(snapshot: Option<&Snapshot>, kind: &str) -> Option<String> {
    let track = snapshot?
        .tracks
        .iter()
        .find(|t| t.selected && t.kind == kind)?;
    match track.codec.as_str() {
        "h264" | "hevc" | "av1" | "vp9" | "mpeg4" | "mpeg2video" | "aac" | "ac3" | "eac3"
        | "dts" | "opus" | "flac" | "mp3" => Some(track.codec.clone()),
        _ => None,
    }
}

fn envelope(rows: &[Event], verification: bool) -> Option<String> {
    use serde_json::json;
    let end = rows.last()?;
    let id = uuid::Uuid::parse_str(&end.diagnostic_id).ok()?;
    if end.event != "failed" && !(end.event == "recovered" && id.as_bytes()[0] < 13) {
        return None;
    }
    let first = rows.iter().find(|row| row.event == "failure")?;
    let root = rows
        .iter()
        .find(|row| row.event == "failure" && row.what.unwrap_or(0) != 0)
        .unwrap_or(first);
    let cause = match root.what {
        Some(-17) => "unknown_format".into(),
        Some(-13) => "load_failed".into(),
        Some(-14) => "audio_output_init_failed".into(),
        Some(-15) => "video_output_init_failed".into(),
        Some(code) => format!("mpv_{code}"),
        None => "unknown".into(),
    };
    let crumbs: Vec<_> = rows.iter().map(|row| json!({
        "category":"playback","message":row.event,"timestamp":row.occurred_at_ms as f64/1000.0,"data":row
    })).collect();
    let id = id.simple().to_string();
    let payload = json!({
        "event_id":id,"platform":"other","logger":"playback",
        "environment":if verification {"verification"} else {"production"},
        "timestamp":end.occurred_at_ms as f64 / 1000.0,
        "level":if end.event=="failed" {"error"} else {"info"},
        "release":format!("boxplayer-{}@{}",end.device,end.app_version),
        "message":format!("Playback {} at {}: {}",end.event,root.stage,cause),
        "fingerprint":["playback",end.device,end.event,root.engine,root.stage,cause],
        "tags":{"engine":root.engine,"device":root.device,"stage":root.stage,"source":root.source,
            "result":end.event,"cause":cause},
        "contexts":{"playback":root},"breadcrumbs":{"values":crumbs}
    });
    Some(format!(
        "{}\n{}\n{}\n",
        json!({"event_id":id}),
        json!({"type":"event"}),
        payload
    ))
}

fn now_ms() -> u64 {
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

pub struct Incident {
    diagnostics: Arc<Diagnostics>,
    generation: u64,
    id: String,
    step: u8,
    source: &'static str,
    terminal: bool,
    last_position: Option<(f64, Instant)>,
    progress: f64,
}

impl Incident {
    pub fn record_failure(
        incident: &mut Option<Self>,
        app: &AppHandle,
        snapshot: &Snapshot,
        media_url: &str,
        stage: &str,
        code: Option<i32>,
    ) {
        if let Some(report) = incident {
            report.record("failure", stage, code, Some(snapshot));
        } else {
            *incident = Self::start(app, snapshot, media_url, stage, code);
        }
    }

    pub fn start(
        app: &AppHandle,
        snapshot: &Snapshot,
        media_url: &str,
        stage: &str,
        code: Option<i32>,
    ) -> Option<Self> {
        let diagnostics = app.try_state::<Arc<Diagnostics>>()?.inner().clone();
        let generation = {
            let state = diagnostics.inner.lock().unwrap();
            if !state.stored.enabled {
                return None;
            }
            state.generation
        };
        let source = if snapshot.server_playback.is_some() {
            "media_server"
        } else if media_url.starts_with("file://") {
            "local"
        } else if media_url.starts_with("https://") || media_url.starts_with("http://") {
            "web"
        } else {
            "unknown"
        };
        let mut incident = Self {
            diagnostics,
            generation,
            id: uuid::Uuid::new_v4().to_string(),
            step: 0,
            source,
            terminal: false,
            last_position: None,
            progress: 0.0,
        };
        incident.record("failure", stage, code, Some(snapshot));
        Some(incident)
    }

    fn record(&mut self, event: &str, stage: &str, code: Option<i32>, snapshot: Option<&Snapshot>) {
        if self.step >= 8 || (!self.terminal && self.step >= 7) {
            return;
        }
        self.step += 1;
        self.diagnostics.append(
            self.generation,
            Event {
                diagnostic_id: self.id.clone(),
                step: self.step,
                occurred_at_ms: now_ms(),
                event: event.into(),
                app_version: self.diagnostics.version.clone(),
                device: device().into(),
                source: self.source.into(),
                engine: "mpv".into(),
                stage: stage.into(),
                error_domain: code.map(|_| "mpv".to_owned()),
                what: code,
                position_seconds: snapshot
                    .filter(|s| s.position.is_finite() && s.position >= 0.0)
                    .map(|s| s.position as u64),
                buffering: snapshot.map(|s| s.buffering),
                first_frame: snapshot.map(|s| s.video_ready),
                video_codec: codec(snapshot, "video"),
                audio_codec: codec(snapshot, "audio"),
                engine_version: snapshot.and_then(|s| {
                    let version = s
                        .engine_version
                        .trim_start_matches("mpv ")
                        .split('-')
                        .next()?;
                    (version.len() <= 24
                        && version.contains('.')
                        && version.bytes().all(|b| b.is_ascii_digit() || b == b'.'))
                    .then(|| version.to_owned())
                }),
                width: snapshot
                    .map(|value| value.video_width)
                    .filter(|value| (1..=16384).contains(value)),
                height: snapshot
                    .map(|value| value.video_height)
                    .filter(|value| (1..=16384).contains(value)),
            },
        );
    }

    pub fn retry(&mut self) {
        self.last_position = None;
        self.progress = 0.0;
        self.record("fallback_started", "restart", None, None);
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
mod tests {
    use super::*;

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
}
