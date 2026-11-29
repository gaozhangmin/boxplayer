use crate::{
    gateway::{Gateway, Headers, HttpRequest},
    settings::AppError,
};
use serde::Serialize;
use serde_json::Value;
use std::{cmp::Ordering, sync::Arc};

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
    pub release_url: String,
    pub release_notes: String,
    pub published_at: String,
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
        release_url,
        release_notes,
        published_at,
    })
}

pub async fn check_latest(gateway: &Arc<Gateway>) -> Result<AppUpdateInfo, AppError> {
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
        assert_eq!(info.release_url, GITHUB_LATEST_RELEASE_URL);
    }
}
