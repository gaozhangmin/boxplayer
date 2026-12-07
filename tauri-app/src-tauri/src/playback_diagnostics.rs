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

const ENDPOINT: &str = "https://api.boxplayer.cc/v1/telemetry/events";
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
    enabled: bool,
    last_id: Option<String>,
}

struct Inner {
    stored: Stored,
    generation: u64,
    upload: Option<CancellationToken>,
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

    fn settings(&self) -> DiagnosticSettings {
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
        let mut count = 20;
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
                if state.stored.events.is_empty() {
                    state.upload = None;
                    let _ = self.persist(&state.stored);
                    return;
                }
                state
                    .stored
                    .events
                    .iter()
                    .take(count)
                    .cloned()
                    .collect::<Vec<_>>()
            };
            let request = self.http.post(ENDPOINT).json(&serde_json::json!({
                "kind": "playback_diagnostics", "events": &batch,
            }));
            let code = tokio::select! {
                _ = token.cancelled() => return,
                response = request.send() => response.ok().map(|response| response.status().as_u16()),
            };
            let invalid = matches!(code, Some(400 | 413 | 415));
            if code == Some(204) || (invalid && count == 1) {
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
                count = 20;
            } else if invalid {
                count = 1;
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
    enabled: bool,
) -> Result<DiagnosticSettings, AppError> {
    state.inner().enable(enabled)
}

#[cfg(test)]
mod tests {
    use super::Stored;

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
