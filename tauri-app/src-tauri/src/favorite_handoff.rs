use crate::settings::AppError;
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    sync::{Mutex, OnceLock},
    time::Duration,
};
use tauri::{Emitter, Manager, WebviewWindow};
use tokio::sync::oneshot;

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FavoriteRequest {
    source_id: String,
    path: String,
    name: String,
    local: bool,
    expected: bool,
    #[serde(default)]
    rescan: bool,
}

struct Pending {
    request: FavoriteRequest,
    claimed: bool,
    response: oneshot::Sender<Result<(), String>>,
}
static PENDING: OnceLock<Mutex<HashMap<String, Pending>>> = OnceLock::new();
fn pending() -> &'static Mutex<HashMap<String, Pending>> {
    PENDING.get_or_init(|| Mutex::new(HashMap::new()))
}
struct PendingGuard(String);
impl Drop for PendingGuard {
    fn drop(&mut self) {
        if let Ok(mut jobs) = pending().lock() {
            if jobs.get(&self.0).is_some_and(|job| !job.claimed) {
                jobs.remove(&self.0);
            }
        }
    }
}
fn error(message: &str) -> AppError {
    AppError::new("FAVORITE_HANDOFF", message, false)
}
fn allowed(label: &str, expected: &str) -> Result<(), AppError> {
    if label == expected {
        Ok(())
    } else {
        Err(error("当前窗口不能执行此收藏操作"))
    }
}
fn claim(jobs: &mut HashMap<String, Pending>, id: &str) -> Result<FavoriteRequest, AppError> {
    let job = jobs.get_mut(id).ok_or_else(|| error("收藏请求已失效"))?;
    if job.claimed {
        return Err(error("收藏请求已处理"));
    }
    job.claimed = true;
    Ok(job.request.clone())
}

#[tauri::command]
pub async fn favorite_handoff_request(
    window: WebviewWindow,
    request: FavoriteRequest,
) -> Result<(), AppError> {
    allowed(window.label(), "sources")?;
    if request.source_id.is_empty()
        || request.source_id.len() > 512
        || request.path.len() > 8192
        || request.name.len() > 1024
    {
        return Err(error("收藏请求无效"));
    }
    let id = uuid::Uuid::new_v4().to_string();
    let (send, receive) = oneshot::channel();
    {
        let mut jobs = pending().lock().map_err(|_| error("收藏交接不可用"))?;
        if jobs.values().any(|job| {
            job.request.source_id == request.source_id && job.request.path == request.path
        }) {
            return Err(error("该目录的收藏操作正在进行"));
        }
        jobs.insert(
            id.clone(),
            Pending {
                request,
                claimed: false,
                response: send,
            },
        );
    }
    let _guard = PendingGuard(id.clone());
    if window
        .app_handle()
        .emit_to("main", "files:favorite-request", &id)
        .is_err()
    {
        pending().lock().ok().map(|mut jobs| jobs.remove(&id));
        return Err(error("无法联系主窗口"));
    }
    let result = tokio::time::timeout(Duration::from_secs(300), receive).await;
    // Once claimed, an elapsed timeout does not prove the main-window scan stopped.
    // Keep its scope reserved until completion so a retry cannot toggle it again.
    match result {
        Ok(Ok(Ok(()))) => Ok(()),
        Ok(Ok(Err(message))) => Err(error(&message)),
        _ => Err(error("主窗口操作结果未确认，请先检查收藏状态再重试")),
    }
}

#[tauri::command]
pub fn favorite_handoff_claim(
    window: WebviewWindow,
    id: String,
) -> Result<FavoriteRequest, AppError> {
    allowed(window.label(), "main")?;
    let mut jobs = pending().lock().map_err(|_| error("收藏交接不可用"))?;
    claim(&mut jobs, &id)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_expected_windows_can_submit_or_claim() {
        assert!(allowed("sources", "sources").is_ok());
        assert!(allowed("player", "sources").is_err());
        assert!(allowed("main", "main").is_ok());
        assert!(allowed("sources", "main").is_err());
    }
    #[test]
    fn native_ticket_binds_content_and_is_claimed_once() {
        let (response, _) = oneshot::channel();
        let mut jobs = HashMap::new();
        jobs.insert(
            "ticket".into(),
            Pending {
                request: FavoriteRequest {
                    source_id: "source".into(),
                    path: "original".into(),
                    name: "name".into(),
                    local: false,
                    expected: true,
                    rescan: true,
                },
                claimed: false,
                response,
            },
        );
        assert!(claim(&mut jobs, "forged").is_err());
        let request = claim(&mut jobs, "ticket").expect("valid ticket");
        assert_eq!(request.path, "original");
        assert!(request.expected && request.rescan);
        assert!(claim(&mut jobs, "ticket").is_err());
    }
    #[test]
    fn cancelled_unclaimed_request_is_removed_but_claimed_scope_stays_reserved() {
        let (response, _) = oneshot::channel();
        let id = uuid::Uuid::new_v4().to_string();
        pending().lock().unwrap().insert(
            id.clone(),
            Pending {
                request: FavoriteRequest {
                    source_id: "s".into(),
                    path: "p".into(),
                    name: "n".into(),
                    local: false,
                    expected: false,
                    rescan: false,
                },
                claimed: false,
                response,
            },
        );
        drop(PendingGuard(id.clone()));
        assert!(!pending().lock().unwrap().contains_key(&id));
        let (response, _) = oneshot::channel();
        pending().lock().unwrap().insert(
            id.clone(),
            Pending {
                request: FavoriteRequest {
                    source_id: "s".into(),
                    path: "p".into(),
                    name: "n".into(),
                    local: false,
                    expected: false,
                    rescan: false,
                },
                claimed: true,
                response,
            },
        );
        drop(PendingGuard(id.clone()));
        assert!(pending().lock().unwrap().remove(&id).is_some());
    }
}

#[tauri::command]
pub fn favorite_handoff_complete(
    window: WebviewWindow,
    id: String,
    message: Option<String>,
) -> Result<(), AppError> {
    allowed(window.label(), "main")?;
    let mut jobs = pending().lock().map_err(|_| error("收藏交接不可用"))?;
    if !jobs.get(&id).is_some_and(|job| job.claimed) {
        return Err(error("收藏请求未被主窗口接收"));
    }
    let job = jobs.remove(&id).ok_or_else(|| error("收藏请求已失效"))?;
    let _ = job.response.send(message.map_or(Ok(()), Err));
    Ok(())
}
