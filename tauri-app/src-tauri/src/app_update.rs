use crate::{
    gateway::{Gateway, Headers, HttpRequest},
    network_proxy,
    settings::AppError,
};
use serde::Serialize;
use serde_json::Value;
use std::{
    cmp::Ordering,
    sync::{
        atomic::{AtomicU64, Ordering as AtomicOrdering},
        Arc,
    },
    time::Duration,
};
use tauri::Emitter;
use tauri_plugin_updater::UpdaterExt;

const GITHUB_LATEST_RELEASE_API: &str =
    "https://api.github.com/repos/gaozhangmin/boxplayer/releases/latest";
const GITHUB_RELEASES_PREFIX: &str = "https://github.com/gaozhangmin/boxplayer/releases/";
const GITHUB_LATEST_RELEASE_URL: &str = "https://github.com/gaozhangmin/boxplayer/releases/latest";

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AppUpdateInfo {
    pub current_version: String,
    pub latest_version: String,
    pub has_update: bool,
    pub can_install_in_app: bool,
    pub release_url: String,
    pub release_notes: String,
    pub published_at: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AppUpdateProgress {
    pub stage: &'static str,
    pub downloaded: u64,
    pub total: Option<u64>,
    pub percent: Option<u8>,
}

#[derive(Default)]
pub struct PendingUpdate {
    pending: tokio::sync::Mutex<Option<tauri_plugin_updater::Update>>,
    install_lock: tokio::sync::Mutex<()>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct SemVer {
    major: u64,
    minor: u64,
    patch: u64,
    pre: Vec<PreId>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum PreId {
    Numeric(u64),
    Text(String),
}

impl Ord for PreId {
    fn cmp(&self, other: &Self) -> Ordering {
        match (self, other) {
            (PreId::Numeric(a), PreId::Numeric(b)) => a.cmp(b),
            (PreId::Numeric(_), PreId::Text(_)) => Ordering::Less,
            (PreId::Text(_), PreId::Numeric(_)) => Ordering::Greater,
            (PreId::Text(a), PreId::Text(b)) => a.cmp(b),
        }
    }
}

impl PartialOrd for PreId {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

impl Ord for SemVer {
    fn cmp(&self, other: &Self) -> Ordering {
        (self.major, self.minor, self.patch)
            .cmp(&(other.major, other.minor, other.patch))
            .then_with(|| match (self.pre.is_empty(), other.pre.is_empty()) {
                (true, true) => Ordering::Equal,
                (true, false) => Ordering::Greater,
                (false, true) => Ordering::Less,
                (false, false) => self.pre.cmp(&other.pre),
            })
    }
}

impl PartialOrd for SemVer {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

fn update_error(message: &str, retryable: bool) -> AppError {
    AppError::new("UPDATE_CHECK", message, retryable)
}

fn install_error(code: &'static str, message: &str, retryable: bool) -> AppError {
    AppError::new(code, message, retryable)
}

fn normalize_version_str(raw: &str) -> &str {
    let trimmed = raw.trim();
    trimmed
        .strip_prefix('v')
        .or_else(|| trimmed.strip_prefix('V'))
        .unwrap_or(trimmed)
}

fn parse_semver(raw: &str) -> Result<SemVer, AppError> {
    let normalized = normalize_version_str(raw);
    let without_build = normalized.split('+').next().unwrap_or("");
    let (core, pre_raw) = match without_build.split_once('-') {
        Some((c, p)) => (c, Some(p)),
        None => (without_build, None),
    };
    let mut parts = core.split('.');
    let major = parts
        .next()
        .and_then(|v| (!v.is_empty()).then(|| v.parse::<u64>().ok()).flatten())
        .ok_or_else(|| update_error("版本号格式无效", false))?;
    let minor = parts
        .next()
        .and_then(|v| (!v.is_empty()).then(|| v.parse::<u64>().ok()).flatten())
        .ok_or_else(|| update_error("版本号格式无效", false))?;
    let patch = parts
        .next()
        .and_then(|v| (!v.is_empty()).then(|| v.parse::<u64>().ok()).flatten())
        .ok_or_else(|| update_error("版本号格式无效", false))?;
    if parts.next().is_some() {
        return Err(update_error("版本号格式无效", false));
    }
    let mut pre = Vec::new();
    if let Some(pre_raw) = pre_raw {
        if pre_raw.is_empty() {
            return Err(update_error("版本号格式无效", false));
        }
        for id in pre_raw.split('.') {
            if id.is_empty() {
                return Err(update_error("版本号格式无效", false));
            }
            if id.chars().all(|c| c.is_ascii_digit()) {
                let parsed = id
                    .parse::<u64>()
                    .map_err(|_| update_error("版本号格式无效", false))?;
                pre.push(PreId::Numeric(parsed));
            } else {
                pre.push(PreId::Text(id.to_owned()));
            }
        }
    }
    Ok(SemVer {
        major,
        minor,
        patch,
        pre,
    })
}

pub fn is_newer_version(current: &str, latest: &str) -> Result<bool, AppError> {
    let current = parse_semver(current)?;
    let latest = parse_semver(latest)?;
    Ok(latest > current)
}

fn truncate_chars(text: &str, max_chars: usize) -> String {
    let trimmed = text.trim();
    if trimmed.chars().count() <= max_chars {
        return trimmed.to_owned();
    }
    let truncated: String = trimmed.chars().take(max_chars).collect();
    format!("{truncated}…")
}

pub fn parse_github_release(current_version: &str, body: &[u8]) -> Result<AppUpdateInfo, AppError> {
    let payload: Value =
        serde_json::from_slice(body).map_err(|_| update_error("更新服务返回了无效响应", true))?;
    let tag_name = payload["tag_name"]
        .as_str()
        .ok_or_else(|| update_error("未获取到最新版本号", true))?;
    let latest_version = normalize_version_str(tag_name).to_owned();
    let has_update = is_newer_version(current_version, &latest_version)?;
    let release_url = payload["html_url"]
        .as_str()
        .map(str::trim)
        .filter(|url| url.starts_with(GITHUB_RELEASES_PREFIX))
        .unwrap_or(GITHUB_LATEST_RELEASE_URL)
        .to_owned();
    let release_notes = payload["body"]
        .as_str()
        .map(|text| truncate_chars(text, 1500))
        .unwrap_or_default();
    let published_at = payload["published_at"]
        .as_str()
        .map(str::trim)
        .unwrap_or("")
        .to_owned();
    Ok(AppUpdateInfo {
        current_version: normalize_version_str(current_version).to_owned(),
        latest_version,
        has_update,
        can_install_in_app: false,
        release_url,
        release_notes,
        published_at,
    })
}

pub async fn check_latest_github(gateway: &Arc<Gateway>) -> Result<AppUpdateInfo, AppError> {
    let current_version = env!("CARGO_PKG_VERSION");
    let headers = Headers::from([
        ("Accept".into(), "application/vnd.github+json".into()),
        (
            "User-Agent".into(),
            format!("BoxPlayer/{current_version}"),
        ),
    ]);
    let response = gateway
        .request(HttpRequest {
            request_id: uuid::Uuid::new_v4().to_string(),
            provider_id: "boxplayer".into(),
            account_id: String::new(),
            method: "GET".into(),
            url: GITHUB_LATEST_RELEASE_API.into(),
            headers,
            body: None,
            timeout_ms: Some(15000),
            proxy: None,
        })
        .await?;
    if !response.final_url.starts_with("https://api.github.com/") {
        return Err(update_error("更新检查重定向无效", true));
    }
    match response.status {
        200 => parse_github_release(current_version, &response.body),
        404 => Err(update_error("暂未找到公开发行版本，请稍后再试", true)),
        403 | 429 => Err(update_error("更新检查请求过于频繁，请稍后重试", true)),
        status => Err(update_error(
            &format!("检查更新失败（HTTP {status}）"),
            true,
        )),
    }
}

fn build_updater(app: &tauri::AppHandle) -> Result<tauri_plugin_updater::Updater, AppError> {
    let mut builder = app.updater_builder().timeout(Duration::from_secs(20));
    if let Ok(target) = url::Url::parse("https://github.com") {
        if let Some(proxy) = network_proxy::updater_proxy_url(&target) {
            builder = builder.proxy(proxy);
        }
    }
    builder
        .build()
        .map_err(|err| update_error(&format!("初始化更新组件失败：{err}"), false))
}

fn info_from_updater_release(update: &tauri_plugin_updater::Update) -> AppUpdateInfo {
    let version = normalize_version_str(&update.version).to_owned();
    let current = normalize_version_str(&update.current_version).to_owned();
    AppUpdateInfo {
        current_version: current,
        latest_version: version.clone(),
        has_update: true,
        can_install_in_app: true,
        release_url: format!("{GITHUB_RELEASES_PREFIX}tag/v{version}"),
        release_notes: update
            .body
            .as_deref()
            .map(|text| truncate_chars(text, 1500))
            .unwrap_or_default(),
        published_at: update.date.map(|d| d.to_string()).unwrap_or_default(),
    }
}

pub async fn check_for_update(
    app: &tauri::AppHandle,
    gateway: &Arc<Gateway>,
    pending: &PendingUpdate,
) -> Result<AppUpdateInfo, AppError> {
    let updater = build_updater(app)?;
    match updater.check().await {
        Ok(Some(update)) => {
            let info = info_from_updater_release(&update);
            *pending.pending.lock().await = Some(update);
            Ok(info)
        }
        Ok(None) => {
            *pending.pending.lock().await = None;
            let current = normalize_version_str(env!("CARGO_PKG_VERSION")).to_owned();
            Ok(AppUpdateInfo {
                current_version: current.clone(),
                latest_version: current,
                has_update: false,
                can_install_in_app: false,
                release_url: GITHUB_LATEST_RELEASE_URL.to_owned(),
                release_notes: String::new(),
                published_at: String::new(),
            })
        }
        Err(updater_err) => {
            log::warn!("Updater manifest check failed, falling back to GitHub API: {updater_err}");
            *pending.pending.lock().await = None;
            check_latest_github(gateway).await
        }
    }
}

fn emit_progress(app: &tauri::AppHandle, progress: AppUpdateProgress) {
    if let Err(err) = app.emit("app-update:progress", progress) {
        log::warn!("Failed to emit update progress event: {err}");
    }
}

pub async fn install_pending_update(
    app: &tauri::AppHandle,
    pending: &PendingUpdate,
) -> Result<(), AppError> {
    let _guard = pending
        .install_lock
        .try_lock()
        .map_err(|_| install_error("UPDATE_IN_PROGRESS", "更新正在下载或安装中，请勿重复操作", false))?;

    let update = {
        let existing = pending.pending.lock().await.take();
        match existing {
            Some(update) => update,
            None => build_updater(app)?
                .check()
                .await
                .map_err(|err| install_error("UPDATE_CHECK", &format!("检查更新失败：{err}"), true))?
                .ok_or_else(|| install_error("UPDATE_NOT_AVAILABLE", "当前没有可安装的新版本", false))?,
        }
    };

    let downloaded = Arc::new(AtomicU64::new(0));
    let chunk_downloaded = downloaded.clone();
    let last_emitted_bytes = Arc::new(AtomicU64::new(0));
    let last_emitted_pct = Arc::new(AtomicU64::new(u64::MAX));
    let chunk_app = app.clone();
    let finish_app = app.clone();
    let downloaded_for_finish = downloaded.clone();

    emit_progress(
        app,
        AppUpdateProgress {
            stage: "downloading",
            downloaded: 0,
            total: None,
            percent: Some(0),
        },
    );

    if let Err(err) = update
        .download_and_install(
            move |chunk_len, total| {
                let total_bytes = chunk_downloaded.fetch_add(chunk_len as u64, AtomicOrdering::Relaxed)
                    + chunk_len as u64;
                let pct = total.and_then(|size| {
                    (size > 0).then(|| ((total_bytes.saturating_mul(100)) / size).min(100) as u8)
                });
                let prev_bytes = last_emitted_bytes.load(AtomicOrdering::Relaxed);
                let prev_pct = last_emitted_pct.load(AtomicOrdering::Relaxed);
                let pct_changed = pct.is_some_and(|p| u64::from(p) != prev_pct);
                if prev_bytes == 0
                    || pct_changed
                    || total_bytes.saturating_sub(prev_bytes) >= 256 * 1024
                {
                    last_emitted_bytes.store(total_bytes, AtomicOrdering::Relaxed);
                    if let Some(p) = pct {
                        last_emitted_pct.store(u64::from(p), AtomicOrdering::Relaxed);
                    }
                    emit_progress(
                        &chunk_app,
                        AppUpdateProgress {
                            stage: "downloading",
                            downloaded: total_bytes,
                            total,
                            percent: pct,
                        },
                    );
                }
            },
            move || {
                let final_bytes = downloaded_for_finish.load(AtomicOrdering::Relaxed);
                emit_progress(
                    &finish_app,
                    AppUpdateProgress {
                        stage: "installing",
                        downloaded: final_bytes,
                        total: (final_bytes > 0).then_some(final_bytes),
                        percent: Some(100),
                    },
                );
            },
        )
        .await
    {
        return Err(install_error(
            "UPDATE_INSTALL",
            &format!("下载或安装更新失败：{err}"),
            true,
        ));
    }

    let final_bytes = downloaded.load(AtomicOrdering::Relaxed);
    emit_progress(
        app,
        AppUpdateProgress {
            stage: "restarting",
            downloaded: final_bytes,
            total: (final_bytes > 0).then_some(final_bytes),
            percent: Some(100),
        },
    );

    let restart_app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(300)).await;
        restart_app.restart();
    });

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn semver_ordering_handles_releases_and_prereleases() {
        assert!(is_newer_version("6.0.0", "6.0.1").unwrap());
        assert!(is_newer_version("6.0.0", "v6.1.0").unwrap());
        assert!(is_newer_version("5.0.51", "6.0.0").unwrap());
        assert!(is_newer_version("6.0.0-beta.1", "6.0.0").unwrap());
        assert!(is_newer_version("6.0.0-alpha.2", "6.0.0-beta.1").unwrap());
        assert!(!is_newer_version("6.0.0", "5.0.51").unwrap());
        assert!(!is_newer_version("6.0.0", "6.0.0").unwrap());
        assert!(!is_newer_version("6.0.0", "6.0.0-rc.1").unwrap());
        assert!(is_newer_version("6.0.0", "invalid").is_err());
    }

    #[test]
    fn parses_github_release_and_sanitizes_untrusted_url() {
        let json = serde_json::json!({
            "tag_name": "v6.0.1",
            "html_url": "https://github.com/gaozhangmin/boxplayer/releases/tag/v6.0.1",
            "body": "Bug fixes and performance improvements",
            "published_at": "2026-12-01T10:00:00Z"
        });
        let info = parse_github_release("6.0.0", json.to_string().as_bytes()).unwrap();
        assert_eq!(info.current_version, "6.0.0");
        assert_eq!(info.latest_version, "6.0.1");
        assert!(info.has_update);
        assert!(!info.can_install_in_app);
        assert_eq!(
            info.release_url,
            "https://github.com/gaozhangmin/boxplayer/releases/tag/v6.0.1"
        );
        assert_eq!(info.published_at, "2026-12-01T10:00:00Z");

        let untrusted = serde_json::json!({
            "tag_name": "v5.0.51",
            "html_url": "https://evil.example/download",
            "body": "Notes"
        });
        let info = parse_github_release("6.0.0", untrusted.to_string().as_bytes()).unwrap();
        assert!(!info.has_update);
        assert!(!info.can_install_in_app);
        assert_eq!(info.release_url, GITHUB_LATEST_RELEASE_URL);
    }
}
