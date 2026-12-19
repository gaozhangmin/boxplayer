use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    path::PathBuf,
    sync::{Arc, Mutex},
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::Manager;
use uuid::Uuid;

const DAY: u64 = 86_400_000;
fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}
#[derive(Default, Serialize, Deserialize)]
struct Data {
    install: Option<Uuid>,
    events: Vec<Value>,
    day: u64,
    opened: bool,
    started: bool,
    elapsed: u64,
    #[serde(skip)]
    progress: u64,
}
impl Data {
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
        self.emit(
            "purchase_tap",
            json!({"attempt_id":attempt,"view_id":view,"product_id":"desktop_web"}),
            at,
        );
        attempt
    }
}
pub struct Usage {
    file: PathBuf,
    data: Mutex<Data>,
    wake: tokio::sync::Notify,
}
impl Usage {
    pub fn open(file: PathBuf) -> Arc<Self> {
        let data = std::fs::read(&file)
            .ok()
            .and_then(|v| serde_json::from_slice(&v).ok())
            .unwrap_or_default();
        let queue = Arc::new(Self {
            file,
            data: Mutex::new(data),
            wake: Default::default(),
        });
        if !cfg!(debug_assertions) {
            let q = queue.clone();
            tauri::async_runtime::spawn(async move {
                q.run().await;
            });
        }
        queue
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
                d.events.retain(|e| {
                    now().saturating_sub(e["occurred_at_ms"].as_u64().unwrap_or_default())
                        < 29 * DAY
                });
                d.events.iter().take(20).cloned().collect::<Vec<_>>()
            };
            if batch.is_empty() {
                self.wake.notified().await;
                continue;
            }
            if !send(&client, &batch).await {
                tokio::time::sleep(Duration::from_secs(60)).await;
                continue;
            }
            if let Ok(mut d) = self.data.lock() {
                d.events
                    .retain(|row| !batch.iter().any(|e| e["event_id"] == row["event_id"]));
                let _ = self.save(&d);
            }
        }
    }
}
async fn send(client: &reqwest::Client, batch: &[Value]) -> bool {
    client
        .post("https://api.boxplayer.cc/v1/telemetry/events")
        .json(&json!({"events":batch}))
        .send()
        .await
        .is_ok_and(|r| r.status().is_success())
}
#[tauri::command]
pub fn usage_event(
    app: tauri::AppHandle,
    action: String,
    ms: Option<u64>,
    view: Option<String>,
) -> Result<String, String> {
    if cfg!(debug_assertions) {
        return Ok(String::new());
    }
    let q = app.state::<Arc<Usage>>();
    let mut d = q.data.lock().map_err(|_| "storage")?;
    let at = now();
    let mut result = String::new();
    match action.as_str() {
        "status" => {
            return Ok(if d.install.is_some() {
                "enabled"
            } else {
                "disabled"
            }
            .into())
        }
        "disable" => *d = Data::default(),
        "enable" if d.install.is_none() => {
            d.install = Some(Uuid::new_v4());
            d.emit("first_open", json!({"cohort":"unknown"}), at);
            d.activity(at, None);
        }
        _ if d.install.is_none() => return Ok(result),
        "open" | "progress" => {
            if !d.activity(
                at,
                if action == "open" {
                    None
                } else {
                    Some(ms.unwrap_or(0))
                },
            ) {
                return Ok(result);
            }
        }
        "wall" | "limit" => {
            let id = Uuid::new_v4();
            d.wall(
                id,
                at,
                if action == "limit" {
                    "playback_limit"
                } else {
                    "settings"
                },
            );
            result = id.to_string()
        }
        "tap" => {
            let id = view.and_then(|s| Uuid::parse_str(&s).ok()).ok_or("view")?;
            result = d.tap(id, at).to_string()
        }
        _ => return Ok(result),
    }
    q.save(&d).map_err(|_| "storage")?;
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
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
        assert_eq!(d.events.len(), 5);
        assert!(send(&reqwest::Client::new(), &d.events).await)
    }
}
