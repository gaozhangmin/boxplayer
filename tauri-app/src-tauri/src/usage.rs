use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    path::PathBuf,
    sync::{Arc, Mutex},
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::Manager;
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

const DAY: u64 = 86_400_000;

// A closed set of existing native error codes; never send a provider response,
// error message, or arbitrary string. Older queued events can omit this field.
fn media_server_source_add_failure_code(code: &str) -> &str {
    match code {
        "LOGIN_BUSY"
        | "LOGIN_BAD_REQUEST"
        | "LOGIN_AUTH_REQUIRED"
        | "LOGIN_FORBIDDEN"
        | "LOGIN_ENDPOINT"
        | "LOGIN_RATE_LIMITED"
        | "LOGIN_SERVER_ERROR"
        | "LOGIN_RESPONSE_INVALID"
        | "LOGIN_FAILED"
        | "INVALID_USER_AGENT"
        | "URL_INVALID"
        | "HTTP_NETWORK"
        | "HTTP_BODY"
        | "BODY_LIMIT"
        | "TIMEOUT"
        | "PROXY_INVALID"
        | "REDIRECT_INVALID"
        | "REDIRECT_LIMIT"
        | "REDIRECT_ORIGIN"
        | "HEADER_INVALID"
        | "ACCOUNT_INVALID"
        | "ACCOUNT_STORAGE"
        | "CREDENTIAL_STORE" => code,
        _ => "UNKNOWN",
    }
}
fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}
#[derive(Default, Serialize, Deserialize)]
struct Data {
    install: Option<Uuid>,
    #[serde(default)]
    opt_out: bool,
    events: Vec<Value>,
    day: u64,
    opened: bool,
    started: bool,
    elapsed: u64,
    #[serde(skip)]
    progress: u64,
    #[serde(default)]
    features: std::collections::HashSet<String>,
    #[serde(skip)]
    profile: Option<(u64, Option<String>)>,
    // Native failures can precede the player WebView, or race its final snapshot.
    // Keep only process-local UUIDs, independent of the upload queue draining.
    #[serde(skip)]
    terminal_sessions: std::collections::VecDeque<Uuid>,
    #[serde(skip)]
    generation: u64,
    #[serde(skip)]
    upload: CancellationToken,
}

struct PendingBatch {
    rows: Vec<Value>,
    generation: u64,
    cancel: CancellationToken,
}

impl PendingBatch {
    async fn deliver(&self, send: impl std::future::Future<Output = bool>) -> bool {
        // A disabled batch must not even poll a ready send after re-enabling.
        tokio::select! {
            biased;
            _ = self.cancel.cancelled() => false,
            sent = send => sent,
        }
    }
}

impl Data {
    fn disable(&mut self) {
        self.upload.cancel();
        *self = Self {
            opt_out: true,
            generation: self.generation.wrapping_add(1),
            ..Default::default()
        };
    }

    fn batch(&mut self) -> PendingBatch {
        let cutoff = now().saturating_sub(29 * DAY);
        self.events.retain(|e| e["occurred_at_ms"].as_u64().unwrap_or_default() > cutoff);
        let server = self.events.iter().any(requires_server);
        PendingBatch {
            generation: self.generation,
            cancel: self.upload.clone(),
            rows: self.events.iter().filter(|row| requires_server(row) == server)
                .take(20).cloned().collect(),
        }
    }

    fn emit(&mut self, name: &str, mut event: Value, at: u64) {
        let Some(id) = self.install else { return };
        let device = match std::env::consts::OS {
            "windows" => "windows",
            "macos" => "tauri_mac",
            _ => "linux",
        };
        event["event_id"] = json!(Uuid::new_v4());
        event["install_id"] = json!(id);
        event["device"] = json!(device);
        event["app_version"] = json!(env!("CARGO_PKG_VERSION"));
        event["event_name"] = json!(name);
        event["occurred_at_ms"] = json!(at);
        if self.events.len() >= 256 {
            self.events.remove(0);
        }
        self.events.push(event);
    }
    fn activity(&mut self, at: u64, ms: Option<u64>) -> bool {
        if self.install.is_none() {
            return false;
        }
        let day = (at + 28800000) / DAY;
        if self.day != day {
            self.features.clear();
            self.day = day;
            self.opened = false;
            self.started = false;
            self.elapsed = 0;
            self.progress = 0;
        }
        let Some(delta) = ms else {
            if self.opened {
                return false;
            }
            self.opened = true;
            self.emit("app_open", json!({}), at);
            return true;
        };
        if delta == 0 || delta > 2000 {
            self.progress = 0;
            return false;
        }
        let old = self.elapsed;
        self.elapsed += delta;
        self.progress += delta;
        let mut changed = old / 15000 != self.elapsed / 15000;
        if !self.started && self.progress >= 2000 {
            self.started = true;
            self.emit("play_start", json!({}), at);
            changed = true;
        }
        if old < 600000 && self.elapsed >= 600000 {
            self.emit("play_10min", json!({}), at);
            changed = true;
        }
        changed
    }
    fn snapshot(&mut self, token: Option<&str>, at: u64) -> bool {
        let proof = token
            .filter(|t| t.starts_with("bp_"))
            .map(|t| format!("{:x}", Sha256::digest(Sha256::digest(t.as_bytes()))));
        let key = ((at + 28800000) / DAY, proof.clone());
        if self.profile.as_ref() == Some(&key) {
            return false;
        }
        self.profile = Some(key);
        let mut event = json!({"cohort": if proof.is_some() {"unknown"} else {"free"}});
        if let Some(value) = proof {
            event["session_proof"] = json!(value);
        }
        self.emit("profile_snapshot", event, at);
        true
    }

    fn detail(
        &mut self,
        action: &str,
        source: &str,
        view: Option<&str>,
        ms: Option<u64>,
        failure_code: Option<&str>,
        at: u64,
    ) -> bool {
        if action == "feature_used" {
            if !matches!(
                source,
                "playback_speed" | "subtitles" | "audio_track" | "media_library" | "music" | "hdr"
            ) || !self.features.insert(source.to_owned())
            {
                return false;
            }
            self.emit(action, json!({"source":source}), at);
            return true;
        }
        let provider = match source {
            "drive115" | "drive123" | "aliyun" | "baidu" | "quark" | "onedrive" | "google"
            | "box" | "dropbox" | "webdav" | "smb" | "ftp" | "nfs" | "emby" | "jellyfin"
            | "plex" | "local" | "media_server" | "web" | "cloud" | "nas" => source,
            "115" => "drive115",
            "123" => "drive123",
            "alipan" => "aliyun",
            _ => "unknown",
        };
        match action {
            "source_add_start" | "source_add_success" | "source_add_failed" | "source_add_cancelled" => {
                let Some(id) = view.and_then(|id| Uuid::parse_str(id).ok()) else {
                    return false;
                };
                let mut props = json!({"attempt_id":id,"source":provider});
                if action == "source_add_failed" && matches!(provider, "emby" | "jellyfin") {
                    if let Some(code) = failure_code {
                        props["failure_code"] = json!(media_server_source_add_failure_code(code));
                    }
                }
                self.emit(action, props, at);
            }
            "success" | "player_failed" | "source_failed" => {
                let latency = match ms {
                    None => "unknown",
                    Some(0..=999) => "under_1s",
                    Some(1000..=2999) => "1_3s",
                    Some(3000..=4999) => "3_5s",
                    Some(5000..=9999) => "5_10s",
                    _ => "over_10s",
                };
                let mut props = json!({"source":provider,"cohort":latency,"outcome":action,
                    "failure_scope": quality_scope(action, failure_code)});
                if let Some(id) = view.and_then(|id| Uuid::parse_str(id).ok()).filter(|id| id.get_version_num() == 4) {
                    if self.terminal_sessions.contains(&id) { return false; }
                    if self.terminal_sessions.len() >= 256 { self.terminal_sessions.pop_front(); }
                    self.terminal_sessions.push_back(id);
                    props["attempt_id"] = json!(id);
                }
                self.emit("play_quality", props, at);
            }
            _ => return false,
        }
        true
    }

    fn wall(&mut self, view: Uuid, at: u64, entry: &str) {
        for outcome in ["shown", "ready"] {
            self.emit(
                "paywall_view",
                json!({"view_id":view,"entry":entry,"outcome":outcome}),
                at,
            );
        }
    }
    fn tap(&mut self, view: Uuid, at: u64) -> Uuid {
        let attempt = Uuid::new_v4();
        let fields = json!({"attempt_id":attempt,"view_id":view,"product_id":"desktop_web"});
        self.emit("purchase_click", fields, at);
        attempt
    }
}
pub struct Usage {
    file: PathBuf,
    data: Mutex<Data>,
    wake: tokio::sync::Notify,
}
impl Usage {
    pub fn open(file: PathBuf, enabled_by_default: bool) -> Arc<Self> {
        let mut data: Data = std::fs::read(&file)
            .ok()
            .and_then(|v| serde_json::from_slice(&v).ok())
            .unwrap_or_default();
        let mut changed = false;
        if !enabled_by_default || data.opt_out {
            if !data.opt_out || data.install.is_some() || !data.events.is_empty() {
                data.disable();
                changed = true;
            }
        } else if !data.opt_out && data.install.is_none() {
            data.install = Some(Uuid::new_v4());
            data.emit("first_open", json!({"cohort":"unknown"}), now());
            changed = true;
        }
        let queue = Arc::new(Self {
            file,
            data: Mutex::new(data),
            wake: Default::default(),
        });
        if changed {
            if let Ok(d) = queue.data.lock() {
                let _ = queue.save(&d);
            }
        }
        if !cfg!(debug_assertions) {
            let q = queue.clone();
            tauri::async_runtime::spawn(async move {
                q.run().await;
            });
        }
        queue
    }
    pub fn set_enabled(&self, enabled: bool) -> Result<(), String> {
        let mut d = self.data.lock().map_err(|_| "storage".to_string())?;
        if enabled {
            d.opt_out = false;
            if d.install.is_none() {
                let at = now();
                d.install = Some(Uuid::new_v4());
                d.emit("first_open", json!({"cohort":"unknown"}), at);
                d.activity(at, None);
            }
        } else {
            d.disable();
        }
        self.save(&d).map_err(|_| "storage".to_string())
    }
    fn save(&self, d: &Data) -> std::io::Result<()> {
        let mut tmp = tempfile::NamedTempFile::new_in(self.file.parent().unwrap())?;
        serde_json::to_writer(&mut tmp, d)?;
        tmp.persist(&self.file)?;
        self.wake.notify_one();
        Ok(())
    }
    async fn run(&self) {
        let Ok(client) = reqwest::Client::builder()
            .timeout(Duration::from_secs(12))
            .build()
        else {
            return;
        };
        loop {
            let batch = {
                let Ok(mut d) = self.data.lock() else { return };
                d.batch()
            };
            if batch.rows.is_empty() {
                self.wake.notified().await;
                continue;
            }
            if !batch.deliver(send(&client, &batch.rows)).await {
                tokio::select! {
                    _ = batch.cancel.cancelled() => {}
                    _ = tokio::time::sleep(Duration::from_secs(60)) => {}
                }
                continue;
            }
            if let Ok(mut d) = self.data.lock() {
                if d.generation != batch.generation || d.opt_out { continue; }
                d.events
                    .retain(|row| !batch.rows.iter().any(|e| e["event_id"] == row["event_id"]));
                let _ = self.save(&d);
            }
        }
    }
}
fn requires_server(row: &Value) -> bool {
    matches!(
        row["event_name"].as_str(),
        Some("profile_snapshot")
    )
}

fn quality_scope(outcome: &str, scope: Option<&str>) -> &'static str {
    if matches!(outcome, "success" | "recovered") { return "none"; }
    match scope {
        Some("client") => "client",
        Some("auth") => "auth",
        Some("upstream") => "upstream",
        Some("resource") => "resource",
        Some("network") => "network",
        _ => "unknown",
    }
}

fn capture(row: &Value, verification: bool) -> Option<Value> {
    if requires_server(row) || row["event_name"] == "purchase_link" {
        return None;
    }
    let name = match (row["event_name"].as_str()?, row["outcome"].as_str()) {
        ("purchase_click", _) => "purchase_tap",
        ("paywall_view", Some("ready")) => "paywall_ready",
        ("paywall_view", Some("unavailable")) => "paywall_unavailable",
        (name, _) => name,
    };
    let mut props = json!({"bp_scope":if verification {"verification"} else {"production"},
        "$geoip_disable":true, "$process_person_profile":false});
    for key in [
        "device",
        "app_version",
        "entry",
        "view_id",
        "attempt_id",
        "source",
        "cohort",
        "product_id",
        "outcome",
    ] {
        if row[key].is_null() {
            continue;
        }
        let target = match (name, key) {
            ("play_quality", "cohort") => "startup_bucket",
            ("feature_used", "source") => "feature",
            _ => key,
        };
        props[target] = row[key].clone();
    }
    if name == "play_quality" {
        // Historical queued events predate attribution. Do not relabel them
        // as classified observations or mix them into the new denominator.
        if let (Some(outcome), Some(scope)) = (row["outcome"].as_str(), row["failure_scope"].as_str()) {
            if matches!(outcome, "success" | "recovered" | "player_failed" | "source_failed")
                && scope == quality_scope(outcome, Some(scope))
            {
                props["failure_scope"] = json!(scope);
            }
        }
    }
    if name == "source_add_failed" && matches!(row["source"].as_str(), Some("emby" | "jellyfin")) {
        if let Some(code) = row["failure_code"].as_str() {
            props["failure_code"] = json!(media_server_source_add_failure_code(code));
        }
    }
    let timestamp = chrono::DateTime::from_timestamp_millis(row["occurred_at_ms"].as_i64()?)?;
    Some(json!({"event":format!("bp_{name}"),"uuid":row["event_id"],
        "timestamp":timestamp.to_rfc3339(),"properties":props,
        "distinct_id":format!("bp:{}",row["install_id"].as_str()?)}))
}

async fn send(client: &reqwest::Client, batch: &[Value]) -> bool {
    let server: Vec<_> = batch.iter().filter(|v| requires_server(v)).collect();
    let direct: Vec<_> = batch
        .iter()
        .filter_map(|v| capture(v, cfg!(test)))
        .collect();
    if !server.is_empty()
        && !client
            .post("https://api.boxplayer.cc/v1/telemetry/events")
            .json(&json!({"events":server}))
            .send()
            .await
            .is_ok_and(|r| r.status().is_success())
    {
        return false;
    }
    direct.is_empty() || client.post("https://us.i.posthog.com/batch/")
        .json(&json!({"api_key":"phc_rtGwLryjWwocGSPCSPXcV4nQTpf3fvdgSAS9zVb8Zugn","batch":direct}))
        .send().await.is_ok_and(|r| r.status().is_success())
}
#[tauri::command]
pub fn usage_event(
    app: tauri::AppHandle,
    action: String,
    ms: Option<u64>,
    view: Option<String>,
    source: Option<String>,
    failure_code: Option<String>,
) -> Result<String, String> {
    if cfg!(debug_assertions) {
        return Ok(String::new());
    }
    let q = app.state::<Arc<Usage>>();
    let mut d = q.data.lock().map_err(|_| "storage")?;
    let at = now();
    let mut result = String::new();
    let profile = |data: &mut Data| {
        let Some(backend) = app.try_state::<crate::commands::Backend>() else {
            return false;
        };
        let Ok(site) = crate::provider_config::site_url() else {
            return false;
        };
        let Ok(current) = crate::boxplayer_account::current_session_at(&backend.accounts, &site)
        else {
            return false;
        };
        data.snapshot(current.as_ref().map(|(_, token, _)| token.as_str()), at)
    };
    match action.as_str() {
        "status" => {
            return Ok(if !d.opt_out && d.install.is_some() {
                "enabled"
            } else {
                "disabled"
            }
            .into())
        }
        "disable" => d.disable(),
        "enable" => {
            d.opt_out = false;
            if d.install.is_none() {
                d.install = Some(Uuid::new_v4());
                d.emit("first_open", json!({"cohort":"unknown"}), at);
                d.activity(at, None);
                profile(&mut d);
            }
        }
        _ if d.opt_out || d.install.is_none() => return Ok(result),
        "open" | "progress" => {
            let changed = action == "open" && profile(&mut d);
            if !d.activity(
                at,
                if action == "open" {
                    None
                } else {
                    Some(ms.unwrap_or(0))
                },
            ) && !changed
            {
                return Ok(result);
            }
        }
        "wall" | "hosted_ai" | "limit" => {
            let id = Uuid::new_v4();
            d.wall(
                id,
                at,
                match action.as_str() {
                    "limit" => "playback_limit",
                    "hosted_ai" => "hosted_ai",
                    _ => "settings",
                },
            );
            result = id.to_string()
        }
        "tap" => {
            let id = view.and_then(|s| Uuid::parse_str(&s).ok()).ok_or("view")?;
            result = d.tap(id, at).to_string()
        }
        _ => {
            if !d.detail(
                &action,
                source.as_deref().unwrap_or("unknown"),
                view.as_deref(),
                ms,
                failure_code.as_deref(),
                at,
            ) {
                return Ok(result);
            }
        }
    }
    q.save(&d).map_err(|_| "storage")?;
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn separate_attribution_and_capture() {
        let mut d = Data::default();
        d.install = Some(Uuid::new_v4());
        d.snapshot(Some("bp_private"), 1);
        let attempt = d.tap(Uuid::new_v4(), 2);
        assert!(capture(&d.events[0], true).is_none());
        assert_eq!(d.events.len(), 2);
        assert!(!requires_server(&d.events[1]));
        let direct = capture(&d.events[1], true).unwrap();
        assert_eq!(direct["event"], "bp_purchase_tap");
        assert_eq!(direct["properties"]["attempt_id"], attempt.to_string());
        assert_eq!(direct["uuid"], d.events[1]["event_id"]);
        assert_eq!(direct["properties"]["bp_scope"], "verification");
    }
    #[test]
    fn consent_and_daily_limits() {
        let mut d = Data::default();
        d.activity(0, None);
        assert!(d.events.is_empty());
        d.install = Some(Uuid::new_v4());
        d.activity(0, None);
        d.activity(0, None);
        for _ in 0..601 {
            d.activity(1000, Some(1000));
        }
        assert_eq!(d.events.len(), 3);
        d.activity(DAY - 28800000, None);
        assert_eq!(d.events.len(), 4);
    }
    #[test]
    fn source_failure_uses_one_session_and_single_terminal() {
        let mut d = Data::default();
        d.install = Some(Uuid::new_v4());
        let session = Uuid::new_v4().to_string();
        assert!(d.detail("source_failed", "nas", Some(&session), None, Some("auth"), 1));
        assert!(!d.detail("player_failed", "nas", Some(&session), None, Some("unknown"), 2));
        let event = capture(&d.events[0], true).unwrap();
        assert_eq!(event["event"], "bp_play_quality");
        assert_eq!(event["properties"]["attempt_id"], session);
        assert_eq!(event["properties"]["failure_scope"], "auth");
        assert_eq!(event["properties"]["outcome"], "source_failed");
        assert_eq!(d.events.len(), 1);
    }

    #[test]
    fn quality_success_wins_after_queue_drain_and_legacy_errors_are_bounded() {
        let mut d = Data::default();
        d.install = Some(Uuid::new_v4());
        let id = Uuid::new_v4().to_string();
        assert!(d.detail("success", "cloud", Some(&id), Some(800), Some("client"), 1));
        assert_eq!(capture(&d.events.remove(0), true).unwrap()["properties"]["failure_scope"], "none");
        assert!(!d.detail("player_failed", "cloud", Some(&id), None, Some("client"), 2));
        let next = Uuid::new_v4().to_string();
        assert!(d.detail("player_failed", "cloud", Some(&next), None, Some("private"), 3));
        let mut event = d.events.remove(0);
        event["failure_scope"] = json!("private");
        assert!(capture(&event, true).unwrap()["properties"].get("failure_scope").is_none());
        event.as_object_mut().unwrap().remove("failure_scope");
        assert!(capture(&event, true).unwrap()["properties"].get("failure_scope").is_none());
        assert!(!serde_json::to_string(&d).unwrap().contains(&id));
    }

    #[test]
    fn quality_attempt_is_the_native_session_or_absent() {
        let mut d = Data::default();
        d.install = Some(Uuid::new_v4());
        let id = Uuid::new_v4().to_string();
        assert!(d.detail("player_failed", "cloud", Some(&id), None, None, 1));
        assert!(d.detail("success", "web", Some("private"), Some(42), None, 2));
        assert_eq!(capture(&d.events[0], true).unwrap()["properties"]["attempt_id"], id);
        assert!(capture(&d.events[1], true).unwrap()["properties"].get("attempt_id").is_none());
    }

    #[test]
    fn private_values_never_reach_events() {
        let mut d = Data::default();
        d.install = Some(Uuid::new_v4());
        assert!(d.snapshot(Some("bp_private"), 1));
        assert!(!d.snapshot(Some("bp_private"), 2));
        assert!(!d.detail("feature_used", "private", None, None, None, 1));
        d.detail("success", "private", None, Some(500), None, 1);
        assert!(!serde_json::to_string(&d.events)
            .unwrap()
            .contains("private"));
        assert_eq!(d.events[1]["source"], "unknown");
    }

    #[test]
    fn source_cancellation_has_separate_private_terminal_event() {
        let mut d = Data::default();
        d.install = Some(Uuid::new_v4());
        let attempt = Uuid::new_v4().to_string();
        assert!(d.detail("source_add_start", "emby", Some(&attempt), None, None, 1));
        assert!(d.detail("source_add_cancelled", "emby", Some(&attempt), None, None, 2));
        assert!(!d.detail("source_add_cancelled", "emby", Some("not-a-uuid"), None, None, 3));
        assert_eq!(d.events.len(), 2);
        assert!(!requires_server(&d.events[1]));
        let direct = capture(&d.events[1], true).unwrap();
        assert_eq!(direct["event"], "bp_source_add_cancelled");
        assert_eq!(direct["properties"]["attempt_id"], attempt);
        assert_eq!(direct["properties"]["source"], "emby");
        assert!(direct["properties"]["outcome"].is_null());
        assert!(direct["properties"]["url"].is_null());
        assert!(direct["properties"]["error"].is_null());
        assert!(direct["properties"]["credentials"].is_null());
    }


    #[test]
    fn media_server_failure_code_is_closed_and_exclusive() {
        let mut d = Data::default();
        d.install = Some(Uuid::new_v4());
        let id = Uuid::new_v4().to_string();
        assert!(d.detail("source_add_start", "emby", Some(&id), None, Some("LOGIN_FORBIDDEN"), 1));
        assert!(d.detail("source_add_success", "emby", Some(&id), None, Some("LOGIN_FORBIDDEN"), 2));
        assert!(d.detail("source_add_cancelled", "emby", Some(&id), None, Some("LOGIN_FORBIDDEN"), 3));
        assert!(d.detail("source_add_failed", "emby", Some(&id), None, Some("LOGIN_FORBIDDEN"), 4));
        assert!(d.detail("source_add_failed", "jellyfin", Some(&id), None, Some("CREDENTIAL_STORE"), 5));
        assert!(d.detail("source_add_failed", "emby", Some(&id), None, Some("https://synthetic.invalid/PRIVATE"), 6));
        assert!(d.detail("source_add_failed", "webdav", Some(&id), None, Some("LOGIN_FORBIDDEN"), 7));
        assert!(d.detail("source_add_failed", "emby", Some(&id), None, None, 8));
        let values: Vec<_> = d.events.iter().map(|event| capture(event, true).unwrap()["properties"]["failure_code"].clone()).collect();
        assert_eq!(values, vec![Value::Null, Value::Null, Value::Null, json!("LOGIN_FORBIDDEN"),
            json!("CREDENTIAL_STORE"), json!("UNKNOWN"), Value::Null, Value::Null]);
        assert!(!serde_json::to_string(&d.events).unwrap().contains("PRIVATE"));
        assert_eq!(d.events[3]["attempt_id"], id);
        // A malformed previously queued row still cannot leak an arbitrary code.
        let mut row = d.events[3].clone();
        row["failure_code"] = json!("SYNTHETIC_PRIVATE");
        let event = capture(&row, true).unwrap();
        assert_eq!(event["properties"]["failure_code"], "UNKNOWN");
        assert!(!serde_json::to_string(&event).unwrap().contains("SYNTHETIC_PRIVATE"));
        row["event_name"] = json!("source_add_success");
        assert!(capture(&row, true).unwrap()["properties"].get("failure_code").is_none());
    }

    #[tokio::test]
    async fn disabling_cancels_taken_batches_and_reenable_does_not_revive_them() {
        let dir = tempfile::tempdir().unwrap();
        let usage = Usage::open(dir.path().join("usage.json"), true);
        let old = usage.data.lock().unwrap().batch();
        assert!(!old.rows.is_empty());
        usage.set_enabled(false).unwrap();
        assert!(usage.data.lock().unwrap().batch().rows.is_empty());
        usage.set_enabled(true).unwrap();
        let mut attempted = false;
        assert!(!old.deliver(async { attempted = true; true }).await);
        assert!(!attempted);
        let current = usage.data.lock().unwrap().batch();
        assert!(current.deliver(async { true }).await);
        assert_ne!(current.rows[0]["install_id"], old.rows[0]["install_id"]);
    }

    #[tokio::test]
    async fn disabling_aborts_a_pending_delivery_and_drops_stale_disk_rows() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("usage.json");
        let usage = Usage::open(path.clone(), true);
        let batch = usage.data.lock().unwrap().batch();
        let (started, received) = tokio::sync::oneshot::channel();
        let request = batch.deliver(async {
            started.send(()).unwrap();
            std::future::pending().await
        });
        let toggle = async {
            received.await.unwrap();
            usage.set_enabled(false).unwrap();
            usage.set_enabled(true).unwrap();
        };
        let (sent, ()) = tokio::time::timeout(Duration::from_secs(2),
            async { tokio::join!(request, toggle) }).await.unwrap();
        assert!(!sent);
        assert_ne!(batch.generation, usage.data.lock().unwrap().generation);
        let mut stale: Data = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
        stale.opt_out = true;
        std::fs::write(&path, serde_json::to_vec(&stale).unwrap()).unwrap();
        let reopened = Usage::open(path, true);
        let d = reopened.data.lock().unwrap();
        assert!(d.opt_out && d.install.is_none() && d.events.is_empty());
    }

    #[test]
    fn unified_switch_defaults_on_and_opt_out_clears_usage() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("usage.json");
        let usage = Usage::open(path.clone(), true);
        {
            let d = usage.data.lock().unwrap();
            assert!(!d.opt_out);
            assert!(d.install.is_some());
            assert_eq!(d.events.len(), 1);
            assert_eq!(d.events[0]["event_name"], "first_open");
        }
        {
            let mut d = usage.data.lock().unwrap();
            let id = Uuid::new_v4().to_string();
            assert!(d.detail("source_add_failed", "emby", Some(&id), None, Some("TIMEOUT"), 1));
            assert_eq!(d.events.last().unwrap()["failure_code"], "TIMEOUT");
        }
        usage.set_enabled(false).unwrap();
        {
            let d = usage.data.lock().unwrap();
            assert!(d.opt_out);
            assert!(d.install.is_none());
            assert!(d.events.is_empty());
        }
        let reopened = Usage::open(path, true);
        let d = reopened.data.lock().unwrap();
        assert!(d.opt_out);
        assert!(d.install.is_none());
    }

    #[tokio::test]
    #[ignore = "requires pre-registered verification installation"]
    async fn activation_smoke() {
        let mut d = Data::default();
        d.install = Some(std::env::var("BP_VERIFY_INSTALL").unwrap().parse().unwrap());
        d.snapshot(None, now());
        let id = Uuid::new_v4().to_string();
        for a in ["source_add_start", "source_add_success"] {
            assert!(d.detail(a, "webdav", Some(&id), None, None, now()));
        }
        assert!(d.detail("success", "nas", None, Some(1430), None, now()));
        assert!(d.detail("feature_used", "playback_speed", None, None, None, now()));
        assert!(!d.detail("feature_used", "playback_speed", None, None, None, now()));
        assert!(send(&reqwest::Client::new(), &d.events).await);
    }
    #[tokio::test]
    #[ignore = "requires a pre-registered verification installation"]
    async fn smoke() {
        let mut d = Data::default();
        d.install = Some(std::env::var("BP_VERIFY_INSTALL").unwrap().parse().unwrap());
        d.activity(now(), None);
        d.activity(now(), None);
        d.activity(now(), Some(1000));
        d.activity(now(), Some(1000));
        let view = Uuid::new_v4();
        d.wall(view, now(), "settings");
        d.tap(view, now());
        assert_eq!(d.events.len(), 6);
        assert!(send(&reqwest::Client::new(), &d.events).await)
    }
}
