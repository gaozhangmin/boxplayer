use crate::settings::{AppError, NetworkFailure};
use axum::{
    body::Body,
    extract::{Path, State},
    http::{HeaderMap, Method, StatusCode},
    response::Response,
    routing::get,
    Router,
};
use futures_util::StreamExt;
use reqwest::{redirect::Policy, Client};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, HashMap, VecDeque},
    future::Future,
    pin::Pin,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};
use tokio::sync::{Mutex as AsyncMutex, RwLock};
use tokio_util::sync::CancellationToken;
use url::Url;

pub type Headers = BTreeMap<String, String>;
const EMBY_COMPAT_USER_AGENT: &str = "senplayer";
const MEDIA_RANGE_RETRY_DELAYS: [Duration; 3] = [
    Duration::from_millis(150),
    Duration::from_millis(500),
    Duration::from_secs(1),
];
const MEDIA_RANGE_RECOVERY_WINDOW: Duration = Duration::from_secs(3);
// Match OpenList's quark_uc native proxy profile (Concurrency: 3, PartSize: 10 MiB).
const QUARK_PROXY_CONCURRENCY: usize = 3;
const QUARK_PROXY_PART_SIZE: u64 = 10 * 1024 * 1024;
const CONCURRENT_PREFETCH_THRESHOLD: u64 = 256 * 1024;
const CONCURRENT_QUEUE_CAPACITY: usize = 32;
const EARLY_CANCEL_TTL: Duration = Duration::from_secs(30);
const MAX_EARLY_CANCEL_IDS: usize = 1024;

#[derive(Clone, Copy, PartialEq, Eq)]
struct MediaByteRange {
    start: u64,
    end: u64,
    total: u64,
}

impl MediaByteRange {
    fn from_response(response: &reqwest::Response) -> Option<Self> {
        let headers = response.headers();
        if headers.get_all("content-encoding").iter().any(|value| value != "identity") {
            return None;
        }
        let length = headers.get("content-length")?.to_str().ok()?.parse::<u64>().ok()?;
        match response.status() {
            StatusCode::OK if headers.get("accept-ranges")? == "bytes" && length > 0 => {
                Some(Self { start: 0, end: length - 1, total: length })
            }
            StatusCode::PARTIAL_CONTENT => {
                let value = headers.get("content-range")?.to_str().ok()?.strip_prefix("bytes ")?;
                let (bounds, total) = value.split_once('/')?;
                let (start, end) = bounds.split_once('-')?;
                let start = start.parse::<u64>().ok()?;
                let end = end.parse::<u64>().ok()?;
                let total = total.parse::<u64>().ok()?;
                if start <= end && end < total && end - start + 1 == length {
                    Some(Self { start, end, total })
                } else {
                    None
                }
            }
            _ => None,
        }
    }
}

fn retry_after_delay(headers: &HeaderMap) -> Option<Duration> {
    let raw = headers.get("retry-after")?.to_str().ok()?.trim();
    let seconds = raw.parse::<u64>().ok()?;
    Some(Duration::from_secs(seconds.min(5)))
}

fn strong_etag(headers: &HeaderMap) -> Option<&str> {
    let mut values = headers.get_all("etag").iter();
    let value = values.next()?.to_str().ok()?;
    let tag = value.strip_prefix('"')?.strip_suffix('"')?;
    (values.next().is_none() && !tag.contains('"')).then_some(value)
}

fn uses_emby_compat_user_agent(url: &Url) -> bool {
    url.host_str().is_some_and(|host| {
        host == "drivemby.com" || host.ends_with(".drivemby.com")
            || host.contains("younoyes") || host.contains("onatoshi")
    })
}

pub(crate) fn apply_server_media_user_agent(url: &str, headers: &mut Headers) {
    if !headers.keys().any(|k| k.eq_ignore_ascii_case("user-agent"))
        && Url::parse(url).is_ok_and(|url| uses_emby_compat_user_agent(&url)) {
        headers.insert("User-Agent".into(), EMBY_COMPAT_USER_AGENT.into());
    }
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ResolvedMedia {
    pub schema_version: u32,
    pub source_id: String,
    pub account_id: String,
    pub file_id: String,
    pub url: String,
    #[serde(default)]
    pub headers: Headers,
    pub expires_at: Option<u64>,
}
impl ResolvedMedia {
    pub fn key(&self) -> String {
        crate::storage::identity(
            &serde_json::to_string(&(&self.source_id, &self.account_id, &self.file_id)).unwrap(),
        )
    }
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct HttpRequest {
    pub request_id: String,
    pub provider_id: String,
    pub account_id: String,
    pub method: String,
    pub url: String,
    #[serde(default)]
    pub headers: Headers,
    pub body: Option<Vec<u8>>,
    pub timeout_ms: Option<u64>,
    pub proxy: Option<String>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpResponse {
    pub status: u16,
    pub headers: Headers,
    pub body: Vec<u8>,
    pub final_url: String,
}
pub type RefreshFuture = Pin<Box<dyn Future<Output = Result<ResolvedMedia, AppError>> + Send>>;
pub type RefreshHook = Arc<dyn Fn(ResolvedMedia) -> RefreshFuture + Send + Sync>;
type SourceRefreshHook = Arc<dyn Fn(ResolvedMedia, bool) -> RefreshFuture + Send + Sync>;
pub type IdentityHook = Arc<dyn Fn(&ResolvedMedia) -> Result<ResolvedMedia, AppError> + Send + Sync>;
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum ProxyFailure {
    HttpStatus(u16, &'static str),
    Error {
        code: &'static str,
        message: String,
        network_failure: Option<NetworkFailure>,
        source_http_status: Option<u16>,
    },
}

impl ProxyFailure {
    fn describe(&self) -> String {
        match self {
            Self::HttpStatus(401, _) => {
                "媒体源未授权访问（HTTP 401），请重新登录或刷新账号授权".into()
            }
            Self::HttpStatus(status @ (403 | 418 | 451), _) => {
                format!("媒体源拒绝访问（HTTP {status}），可能是登录态失效、链接过期或触发风控")
            }
            Self::HttpStatus(status @ (404 | 410), _) => {
                format!("媒体文件不存在或直链已失效（HTTP {status}）")
            }
            Self::HttpStatus(416, _) => "媒体分段请求范围无效（HTTP 416）".into(),
            Self::HttpStatus(429, _) => "媒体源请求过于频繁，已被限流（HTTP 429），请稍后重试".into(),
            Self::HttpStatus(status, _) if *status >= 500 => {
                format!("媒体服务器返回错误（HTTP {status}），请稍后重试")
            }
            Self::HttpStatus(status, _) => format!("媒体源请求失败（HTTP {status}）"),
            Self::Error { message, .. } => message.clone(),
        }
    }
}

// Only fixed classes from a real, already issued root request. No values
// from URLs, header fields or response text are copied into the trace.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct RootRequestTrace {
    pub route: String,
    #[serde(alias = "auth")]
    pub access_mode: AccessMode,
    pub user_agent: String,
    pub crossed_origin: bool,
    pub signed_expiry: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ua_retry_from: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub link_refresh: Option<LinkRefresh>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub share_failure: Option<crate::network_share::ShareFailure>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum AccessMode {
    HeaderAndQuery,
    Header,
    Query,
    NoneObserved,
    #[default]
    #[serde(other)]
    Unknown,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct LinkRefresh {
    pub denied_at_ms: u64,
    pub denied_status: u16,
    pub denied_route: String,
    pub denied_expiry: String,
    pub retry_at_ms: u64,
    pub target_route: String,
    pub target_expiry: String,
    pub retry_status: u16,
}

fn request_route(url: &Url) -> &'static str {
    let path = url.path().to_ascii_lowercase();
    let host = url.host_str().unwrap_or_default();
    if host.ends_with(".aliyuncs.com") && host.split('.').any(|c| c == "oss" || c.starts_with("oss-")) {
        "oss"
    } else if host.ends_with(".aliyundrive.com") || host.ends_with(".alipan.com") {
        "aliyun_drive"
    } else if path.ends_with(".m3u8") {
        "playlist"
    } else if path.contains("/videos/") && path.contains("/stream") {
        "video_stream"
    } else if path.contains("/items/") && path.ends_with("/download") {
        "download"
    } else {
        "unknown"
    }
}

// An expiry hint is not signature validation. Reject conflicting or ambiguous
// values and never infer freshness from an unsigned URL or an opaque token.
fn signed_expiry(url: &Url, now: u64) -> &'static str {
    let mut signed = false;
    let mut expires = None;
    for (key, value) in url.query_pairs() {
        if key.eq_ignore_ascii_case("signature") && !value.is_empty() {
            if signed { return "unknown"; }
            signed = true;
        } else if key.eq_ignore_ascii_case("expires") {
            if expires.is_some() || value.len() != 10 { return "unknown"; }
            let Ok(seconds) = value.parse::<u64>() else { return "unknown"; };
            expires = Some(seconds);
        }
    }
    match (signed, expires) {
        (true, Some(t)) if t <= now => "expired_by_clock",
        (true, Some(t)) if t - now <= 60 => "within_minute",
        (true, Some(_)) => "future_by_clock",
        _ => "unknown",
    }
}

fn root_request_trace(url: &Url, headers: &Headers, compat: bool, crossed_origin: bool) -> RootRequestTrace {
    let header = headers.iter().any(|(k, v)| !v.is_empty() && matches!(k.to_ascii_lowercase().as_str(),
        "authorization" | "cookie" | "x-emby-token" | "x-emby-authorization" | "x-mediabrowser-token" | "x-api-key"));
    let query = url.query_pairs().any(|(k, v)| !v.is_empty() && matches!(k.to_ascii_lowercase().as_str(),
        "api_key" | "access_token" | "token" | "x-emby-token" | "x-mediabrowser-token" | "signature" | "x-oss-signature"));
    let agent = headers.iter().find(|(k, _)| k.eq_ignore_ascii_case("user-agent")).map(|(_, v)| v);
    let user_agent = if compat { "compat" } else if agent.is_some() { "explicit" } else { "default" };
    RootRequestTrace {
        route: request_route(url).into(),
        access_mode: match (header, query) {
            (true, true) => AccessMode::HeaderAndQuery,
            (true, false) => AccessMode::Header,
            (false, true) => AccessMode::Query,
            (false, false) => AccessMode::NoneObserved,
        },
        user_agent: user_agent.into(),
        crossed_origin,
        signed_expiry: signed_expiry(url, crate::playback_diagnostics::now_ms() / 1000).into(),
        ..Default::default()
    }
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(crate) struct ProxyResponseMeta {
    pub request: Option<RootRequestTrace>,
    pub status: u16,
    pub content_category: Option<&'static str>,
    pub redirect_count: u8,
    pub response_ms: u32,
    pub range_supported: Option<bool>,
    pub range_result: Option<&'static str>,
    pub is_hls: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(crate) struct GatewayDiagnostic {
    pub http_status: Option<u16>,
    pub http_status_source: Option<&'static str>,
    pub first_upstream_failure: Option<(u16, &'static str)>,
    pub gateway_error: Option<String>,
    pub network_failure: Option<NetworkFailure>,
    pub response: Option<ProxyResponseMeta>,
    pub opening_body: Option<&'static str>,
    pub last_auth_refresh: Option<&'static str>,
}

pub(crate) fn content_category(content_type: Option<&str>) -> Option<&'static str> {
    let raw = content_type?.trim();
    if raw.is_empty() {
        return None;
    }
    let mime = raw.split(';').next().unwrap_or(raw).trim().to_ascii_lowercase();
    if mime.contains("html") {
        Some("html")
    } else if mime.contains("json") {
        Some("json")
    } else if mime.contains("mpegurl") || mime.contains("dash+xml") {
        Some("playlist")
    } else if mime.starts_with("video/") {
        Some("video")
    } else if mime.starts_with("audio/") {
        Some("audio")
    } else if mime.starts_with("text/") {
        Some("text")
    } else {
        Some("other")
    }
}

const OPENING_LIMIT: usize = 64;

// Transport chunks may split a signature, even inside a UTF-8 BOM. This
// scratch space is private to one outgoing stream. Never wait for a second
// chunk before forwarding the first, or combine independent playback requests.
struct OpeningProbe<'a> {
    label: Option<&'a std::sync::OnceLock<&'static str>>,
    prefix: Vec<u8>,
}

impl<'a> OpeningProbe<'a> {
    fn new(slot: &'a std::sync::OnceLock<&'static str>, opening: bool) -> Self {
        let label = (opening && slot.get().is_none()).then_some(slot);
        Self { label, prefix: Vec::new() }
    }

    fn observe(&mut self, chunk: &[u8]) {
        let Some(label) = self.label else { return };
        if chunk.is_empty() { return; }
        let count = chunk.len().min(OPENING_LIMIT - self.prefix.len());
        self.prefix.extend_from_slice(&chunk[..count]);
        let shape = opening_shape(&self.prefix);
        if shape != "other" || self.prefix.len() == OPENING_LIMIT {
            let _ = label.set(shape);
            self.label = None;
            self.prefix = Vec::new();
        }
    }
}

impl Drop for OpeningProbe<'_> {
    fn drop(&mut self) {
        if let Some(label) = self.label {
            if !self.prefix.is_empty() {
                let _ = label.set("other");
            }
        }
    }
}

// Only fixed categories are retained on the resource.
fn opening_shape(bytes: &[u8]) -> &'static str {
    if bytes.is_empty() {
        return "empty";
    }
    let prefix = &bytes[..bytes.len().min(OPENING_LIMIT)];
    if prefix.get(4..8) == Some(b"ftyp") {
        return "mp4";
    }
    if prefix.starts_with(&[0x1a, 0x45, 0xdf, 0xa3]) {
        return "ebml";
    }
    let mut text = prefix.strip_prefix(b"\xef\xbb\xbf").unwrap_or(prefix).trim_ascii_start();
    while text.starts_with(b"<!--") {
        let Some(end) = text.windows(3).position(|part| part == b"-->") else { return "other" };
        text = text[end + 3..].trim_ascii_start();
    }
    let tag = |name: &[u8]| {
        text.get(..name.len()).is_some_and(|p| p.eq_ignore_ascii_case(name))
            && text.get(name.len()).is_some_and(|c| *c == b'>' || c.is_ascii_whitespace())
    };
    if tag(b"<html") || tag(b"<!doctype html") || tag(b"<head") || tag(b"<body") {
        "html"
    } else if text.starts_with(b"{") {
        "json_object"
    } else if text.starts_with(b"[") {
        "json_array"
    } else if text.starts_with(b"#EXTM3U") {
        "playlist"
    } else {
        "other"
    }
}

fn hls_url(url: &str) -> bool {
    let lower = url.to_ascii_lowercase();
    lower.contains(".m3u8") || lower.contains("type=hls") || lower.contains("format=hls")
}

fn hls_playlist_path(url: &Url) -> bool {
    url.path().to_ascii_lowercase().ends_with(".m3u8")
}

pub(crate) fn hls_response(response: &reqwest::Response) -> bool {
    hls_playlist_path(response.url()) || response.headers().get("content-type")
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.to_ascii_lowercase().contains("mpegurl"))
}

// A manifest must be fetched in full before its URLs can be rewritten. Only
// known playlists use this rule; byte ranges remain valid for HLS resources.
fn stream_range_headers(headers: &mut Headers, incoming: &HeaderMap, playlist: bool) {
    if playlist {
        headers.retain(|name, _| {
            !name.eq_ignore_ascii_case("range") && !name.eq_ignore_ascii_case("if-range")
        });
    } else {
        for name in ["range", "if-range"] {
            if let Some(value) = incoming.get(name).and_then(|v| v.to_str().ok()) {
                headers.insert(name.into(), value.into());
            }
        }
    }
}

struct Resource {
    is_hls: AtomicBool,
    // Never base range handling on a best-effort diagnostic category.
    public_mp4: AtomicBool,
    recovery_pending: AtomicBool,
    startup_retryable: AtomicBool,
    startup_retried: AtomicBool,
    refresh_allowed: bool,
    variant_refresh: Option<RefreshHook>,
    hls: crate::hls::HlsKey,
    media: AsyncMutex<ResolvedMedia>,
    refresh_lock: AsyncMutex<()>,
    last_failure: Mutex<Option<ProxyFailure>>,
    // An HLS sibling may succeed after an earlier failure. Keep that first
    // observed upstream rejection as context, never as the terminal cause.
    first_upstream_failure: std::sync::OnceLock<(u16, &'static str)>,
    last_response: Mutex<Option<ProxyResponseMeta>>,
    opening_body: std::sync::OnceLock<&'static str>,
    last_auth_refresh: Mutex<Option<&'static str>>,
    cancel: CancellationToken,
}
struct RequestCancellation {
    account_id: String,
    cancel: CancellationToken,
}

#[derive(Default)]
struct RequestRegistry {
    active: HashMap<String, RequestCancellation>,
    early_cancel: VecDeque<(String, Instant)>,
}

impl RequestRegistry {
    fn expire_early_cancellations(&mut self) {
        while self
            .early_cancel
            .front()
            .is_some_and(|(_, at)| at.elapsed() >= EARLY_CANCEL_TTL)
        {
            self.early_cancel.pop_front();
        }
    }
}

pub(crate) struct ActiveRequest<'a> {
    owner: &'a Gateway,
    id: String,
    cancel: CancellationToken,
}

impl ActiveRequest<'_> {
    pub(crate) async fn cancelled(&self) -> AppError {
        self.cancel.cancelled().await;
        failure("CANCELLED", "Request cancelled")
    }

    pub(crate) fn check_cancelled(&self) -> Result<(), AppError> {
        if self.cancel.is_cancelled() {
            return Err(failure("CANCELLED", "Request cancelled"));
        }
        Ok(())
    }

    pub(crate) async fn send(
        &self,
        request: HttpRequest,
        flow: Option<crate::transfer::upload::UploadFlow>,
    ) -> Result<HttpResponse, AppError> {
        self.owner.send_request_attempt(request, flow, self).await
    }
}

impl Drop for ActiveRequest<'_> {
    fn drop(&mut self) {
        self.owner.requests.lock().unwrap().active.remove(&self.id);
    }
}

pub struct Gateway {
    subtitles: Mutex<HashMap<String, (std::time::Instant, ResolvedMedia, Vec<crate::player::Subtitle>)>>,
    pub cookies: crate::cookie_sessions::CookieSessions,
    server_selections: Mutex<HashMap<String, (std::time::Instant, Arc<crate::server_playback::Selection>)>>,
    requests: Mutex<RequestRegistry>,
    resources: RwLock<HashMap<String, Arc<Resource>>>,
    refresh: SourceRefreshHook,
    identity: IdentityHook,
    base: tokio::sync::OnceCell<String>,
    network_diagnostics: Mutex<Option<Arc<crate::network_diagnostics::NetworkDiagnostics>>>,
    emby_accounts: Mutex<std::collections::HashSet<String>>,
    emby_senplayer_hosts: Mutex<std::collections::HashSet<String>>,
}
fn failure(code: &'static str, message: &'static str) -> AppError {
    AppError::new(code, message, true)
}
// Classify before discarding reqwest's source chain. Never format errors, which
// can contain the signed URL, an address or proxy configuration.
fn request_failure(error: reqwest::Error) -> AppError {
    use std::error::Error;
    use std::io::ErrorKind;
    let mut result = failure("HTTP_NETWORK", if error.is_timeout() {
        "网络请求超时，请检查代理设置"
    } else if error.is_connect() {
        "无法连接服务器，请检查网络与代理设置"
    } else {
        "网络请求失败，请检查代理设置"
    });
    let mut source = error.source();
    let mut category = match (error.is_connect(), error.is_timeout()) {
        (true, true) => NetworkFailure::ConnectTimeout,
        (false, true) => NetworkFailure::RequestTimeout,
        (true, false) => NetworkFailure::Connect,
        (false, false) => NetworkFailure::Request,
    };
    while let Some(cause) = source {
        source = cause.source();
        let Some(io) = cause.downcast_ref::<std::io::Error>() else { continue };
        category = match io.kind() {
            ErrorKind::ConnectionRefused => NetworkFailure::ConnectionRefused,
            ErrorKind::ConnectionReset => NetworkFailure::ConnectionReset,
            ErrorKind::ConnectionAborted => NetworkFailure::ConnectionAborted,
            ErrorKind::NetworkUnreachable | ErrorKind::HostUnreachable => NetworkFailure::Unreachable,
            ErrorKind::BrokenPipe => NetworkFailure::BrokenPipe,
            ErrorKind::UnexpectedEof => NetworkFailure::UnexpectedEof,
            ErrorKind::TimedOut if error.is_connect() => NetworkFailure::ConnectTimeout,
            ErrorKind::TimedOut => NetworkFailure::RequestTimeout,
            _ => continue,
        };
        break;
    }
    result.network_failure = Some(category);
    result
}

fn parsed_url(value: &str) -> Result<Url, AppError> {
    let u = Url::parse(value).map_err(|_| failure("URL_INVALID", "Invalid HTTP URL"))?;
    if !matches!(u.scheme(), "http" | "https") || !u.username().is_empty() || u.password().is_some()
    {
        return Err(failure(
            "URL_INVALID",
            "Only HTTP(S) URLs without embedded credentials are supported",
        ));
    }
    Ok(u)
}
fn redirect_target(base: &Url, location: Option<&reqwest::header::HeaderValue>) -> Result<Url, AppError> {
    // Media servers sometimes return an unescaped UTF-8 file name. HeaderValue::to_str
    // rejects it. Let Url encode the path without decoding signed query parameters.
    let value = location
        .and_then(|header| std::str::from_utf8(header.as_bytes()).ok())
        .map(str::trim)
        .filter(|value| !value.is_empty() && !value.chars().any(char::is_control))
        .ok_or_else(|| failure("REDIRECT_INVALID", "Missing or invalid redirect location"))?;
    let next = base
        .join(value)
        .map_err(|_| failure("REDIRECT_INVALID", "Invalid redirect location"))?;
    parsed_url(next.as_str())
}

fn same_origin(a: &Url, b: &Url) -> bool {
    a.scheme() == b.scheme()
        && a.host_str() == b.host_str()
        && a.port_or_known_default() == b.port_or_known_default()
}
fn strip_credentials(headers: &mut Headers) {
    headers.retain(|k, _| {
        !matches!(
            k.to_ascii_lowercase().as_str(),
            "authorization"
                | "cookie"
                | "proxy-authorization"
                | "x-api-key"
                | "x-emby-token"
                | "x-emby-authorization"
                | "x-mediabrowser-token"
                | "x-plex-token"
                | "sessionkey"
                | "signature"
                | "x-signature"
                | "x-captcha-token"
                | "x-urlp"
                | "x-device-id"
                | "client-id"
                | "did"
                | "dt"
                | "mcloud-sign"
                | "x-plex-client-identifier"
        )
    });
}
impl Gateway {
    fn server_selection_key(media: &ResolvedMedia) -> String {
        crate::storage::identity(&format!("{}\n{}", media.key(), media.url))
    }

    pub(crate) fn set_server_selection(&self, media: &ResolvedMedia, selection: crate::server_playback::Selection) {
        let mut entries = self.server_selections.lock().unwrap();
        entries.retain(|_, (at, _)| at.elapsed() < Duration::from_secs(120));
        if entries.len() >= 128 {
            if let Some(key) = entries.iter().min_by_key(|(_, (at, _))| *at).map(|(key, _)| key.clone()) {
                entries.remove(&key);
            }
        }
        entries.insert(Self::server_selection_key(media), (std::time::Instant::now(), Arc::new(selection)));
    }

    pub(crate) fn server_selection(&self, media: &ResolvedMedia) -> Option<Arc<crate::server_playback::Selection>> {
        self.server_selections.lock().unwrap().get(&Self::server_selection_key(media))
            .filter(|(at, _)| at.elapsed() < Duration::from_secs(120))
            .map(|(_, selection)| selection.clone())
    }

    pub fn set_subtitles(&self, media: &ResolvedMedia, subtitles: Vec<crate::player::Subtitle>) {
        let mut pending = self.subtitles.lock().unwrap();
        pending.retain(|_, (time, _, _)| time.elapsed() < Duration::from_secs(120));
        if pending.len() >= 128 {
            pending.clear();
        }
        pending.insert(media.key(), (std::time::Instant::now(), media.clone(), subtitles));
    }
    pub fn take_subtitles(&self, media: &ResolvedMedia) -> Vec<crate::player::Subtitle> {
        let Ok(current)=self.canonical_media(media) else{return vec![]};
        let mut pending=self.subtitles.lock().unwrap();
        pending.retain(|_,(time,_,_)|time.elapsed()<Duration::from_secs(120));
        // Old cache keys are retained until consumption, but match only a proven
        // source/account/file alias and canonicalize each subtitle before use.
        let keys:Vec<_>=pending.iter().filter_map(|(key,(time,root,_))|self.canonical_media(root).ok().filter(|root|root.key()==current.key()).map(|_|(key.clone(),*time))).collect();
        let newest=keys.iter().max_by_key(|(_,time)|time).map(|(key,_)|key.clone());
        let selected=newest.and_then(|key|pending.remove(&key));
        for (key,_) in keys {pending.remove(&key);}
        selected.map(|(_,_,list)|list.into_iter().filter_map(|mut subtitle|{subtitle.media=self.canonical_media(&subtitle.media).ok()?;Some(subtitle)}).collect()).unwrap_or_default()
    }
    pub async fn resolve_queue_item(
        &self,
        original: ResolvedMedia,
    ) -> Result<ResolvedMedia, AppError> {
        self.resolve_media(original, None, false).await
    }
    async fn resolve_media(&self, original: ResolvedMedia, variant: Option<&RefreshHook>, access_denied: bool) -> Result<ResolvedMedia, AppError> {
        let original=self.canonical_media(&original)?;
        // A configured share may try its primary and four alternate addresses.
        // The refresh hook applies the account-specific deadline.
        let pending = match variant {
            Some(resolve) => resolve(original.clone()),
            None => (self.refresh)(original.clone(), access_denied),
        };
        let resolved =
            tokio::time::timeout(Duration::from_secs(35), pending)
                .await
                .map_err(|_| failure("REFRESH_TIMEOUT", "Queue resolver timed out"))??;
        if resolved.account_id != original.account_id
            || resolved.source_id != original.source_id
            || resolved.file_id != original.file_id
        {
            return Err(failure("REFRESH_IDENTITY", "Queue item identity changed"));
        }
        parsed_url(&resolved.url)?;
        if self.canonical_media(&resolved)?.file_id != resolved.file_id {
            return Err(failure("REFRESH_IDENTITY", "File moved while resolving media; retry with current identity"));
        }
        Ok(resolved)
    }
    pub fn canonical_media(&self, media:&ResolvedMedia)->Result<ResolvedMedia,AppError>{
        let resolved=(self.identity)(media)?;
        if resolved.source_id!=media.source_id||resolved.account_id!=media.account_id {
            return Err(failure("REFRESH_IDENTITY","Identity resolver changed source or account"));
        }
        Ok(resolved)
    }
    pub fn new(refresh: RefreshHook) -> Result<Arc<Self>, AppError> {
        Self::with_identity(refresh,Arc::new(|media|Ok(media.clone())))
    }
    pub fn with_identity(refresh:RefreshHook,identity:IdentityHook)->Result<Arc<Self>,AppError>{
        Self::with_source_refresh(Arc::new(move |media, _| refresh(media)), identity)
    }
    pub(crate) fn with_source_refresh(refresh: SourceRefreshHook, identity: IdentityHook) -> Result<Arc<Self>, AppError> {
        crate::network_proxy::client()?;
        Ok(Arc::new(Self {
            subtitles: Default::default(),
            cookies: Default::default(),
            server_selections: Default::default(),
            requests: Mutex::new(RequestRegistry::default()),
            resources: RwLock::new(HashMap::new()),
            refresh,
            identity,
            base: tokio::sync::OnceCell::new(),
            network_diagnostics: Mutex::new(None),
            emby_accounts: Mutex::new(std::collections::HashSet::new()),
            emby_senplayer_hosts: Mutex::new(std::collections::HashSet::new()),
        }))
    }

    fn host_key(value: &str) -> Option<String> {
        let parsed = Url::parse(value).ok()?;
        let host = parsed.host_str()?.to_ascii_lowercase();
        match parsed.port() {
            Some(port) => Some(format!("{host}:{port}")),
            None => Some(host),
        }
    }

    pub(crate) fn mark_emby_account(&self, account_id: &str) {
        if account_id.is_empty() {
            return;
        }
        if let Ok(mut set) = self.emby_accounts.lock() {
            if set.len() >= 128 {
                set.clear();
            }
            set.insert(account_id.to_owned());
        }
    }

    fn is_emby_account(&self, account_id: &str) -> bool {
        !account_id.is_empty()
            && self
                .emby_accounts
                .lock()
                .ok()
                .is_some_and(|set| set.contains(account_id))
    }

    fn remember_senplayer_host(&self, url: &str) {
        let Some(key) = Self::host_key(url) else {
            return;
        };
        if let Ok(mut set) = self.emby_senplayer_hosts.lock() {
            if set.len() >= 128 {
                set.clear();
            }
            set.insert(key);
        }
    }

    fn host_requires_senplayer(&self, url: &str) -> bool {
        let Some(key) = Self::host_key(url) else {
            return false;
        };
        self.emby_senplayer_hosts
            .lock()
            .ok()
            .is_some_and(|set| set.contains(&key))
    }

    pub fn attach_network_diagnostics(&self, reporter: Arc<crate::network_diagnostics::NetworkDiagnostics>) {
        if let Ok(mut slot) = self.network_diagnostics.lock() {
            *slot = Some(reporter);
        }
    }

    pub fn network_diagnostics(&self) -> Option<Arc<crate::network_diagnostics::NetworkDiagnostics>> {
        self.network_diagnostics.lock().ok().and_then(|g| g.clone())
    }
    pub async fn start(self: &Arc<Self>) -> Result<String, AppError> {
        let base = self
            .base
            .get_or_try_init(|| async {
                let listener = tokio::net::TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, 0))
                    .await
                    .map_err(AppError::io)?;
                let base = format!(
                    "http://127.0.0.1:{}",
                    listener.local_addr().map_err(AppError::io)?.port()
                );
                let app = Router::new()
                    .route("/media/{token}", get(proxy))
                    .route("/media/{token}/hls/{sealed}", get(proxy_hls))
                    .with_state(self.clone())
                    .layer(axum::middleware::from_fn(webview_media_cors));
                tokio::spawn(async move {
                    if axum::serve(listener, app).await.is_err() {
                        log::error!("Local media proxy stopped");
                    }
                });
                Ok::<String, AppError>(base)
            })
            .await?;
        Ok(base.clone())
    }
    pub async fn register(self: &Arc<Self>, media: ResolvedMedia) -> Result<String, AppError> {
        self.register_mode(media, true, None, CancellationToken::new()).await
    }
    pub(crate) async fn register_variant(self: &Arc<Self>, media: ResolvedMedia, refresh: RefreshHook) -> Result<String, AppError> {
        self.register_mode(media, true, Some(refresh), CancellationToken::new()).await
    }
    // Public streams have no account credentials or refresh hook.
    pub(crate) async fn register_public(
        self: &Arc<Self>,
        media: ResolvedMedia,
    ) -> Result<String, AppError> {
        self.register_public_mode(media, CancellationToken::new()).await
    }
    async fn register_public_mode(
        self: &Arc<Self>,
        media: ResolvedMedia,
        cancel: CancellationToken,
    ) -> Result<String, AppError> {
        if media.account_id != "public" || media.source_id != "public" || !media.headers.is_empty() {
            return Err(failure("PUBLIC_MEDIA", "Invalid public media identity"));
        }
        self.register_mode(media, false, None, cancel).await
    }
    pub(crate) async fn register_for_playback(
        self: &Arc<Self>,
        media: ResolvedMedia,
        owner: &CancellationToken,
    ) -> Result<String, AppError> {
        if media.account_id == "public" && media.source_id == "public" {
            self.register_public_mode(media, owner.child_token()).await
        } else {
            self.register_scoped(media, owner).await
        }
    }
    pub(crate) async fn register_scoped(
        self: &Arc<Self>,
        media: ResolvedMedia,
        owner: &CancellationToken,
    ) -> Result<String, AppError> {
        self.register_mode(media, true, None, owner.child_token()).await
    }
    pub(crate) async fn register_test(
        self: &Arc<Self>,
        media: ResolvedMedia,
    ) -> Result<String, AppError> {
        self.register_mode(media, false, None, CancellationToken::new()).await
    }
    async fn register_mode(
        self: &Arc<Self>,
        media: ResolvedMedia,
        refresh_allowed: bool,
        variant_refresh: Option<RefreshHook>,
        cancel: CancellationToken,
    ) -> Result<String, AppError> {
        if cancel.is_cancelled() {
            return Err(failure("CANCELLED", "Media cancelled"));
        }
        let canonical=self.canonical_media(&media)?;
        let media=if canonical.file_id!=media.file_id||canonical.url=="boxplayer-queue:" {
            self.resolve_media(canonical, variant_refresh.as_ref(), false).await?
        }else{media};
        parsed_url(&media.url)?;
        if media.schema_version != 1
            || media.source_id.is_empty()
            || media.account_id.is_empty()
            || media.file_id.is_empty()
        {
            return Err(failure(
                "MEDIA_INVALID",
                "Missing media account or file identity",
            ));
        }
        let base = self.start().await?;
        let token = uuid::Uuid::new_v4().simple().to_string();
        let mut resources = self.resources.write().await;
        if cancel.is_cancelled() {
            return Err(failure("CANCELLED", "Media cancelled"));
        }
        if resources.len() >= 64 {
            return Err(failure("MEDIA_LIMIT", "Too many active media resources"));
        }
        resources.insert(
            token.clone(),
            Arc::new(Resource {
                is_hls: AtomicBool::new(hls_url(&media.url)),
                public_mp4: AtomicBool::new(false),
                recovery_pending: AtomicBool::new(false),
                startup_retryable: AtomicBool::new(false),
                startup_retried: AtomicBool::new(false),
                refresh_allowed,
                variant_refresh,
                hls: crate::hls::HlsKey::new()?,
                media: AsyncMutex::new(media),
                refresh_lock: AsyncMutex::new(()),
                last_failure: Mutex::new(None),
                first_upstream_failure: Default::default(),
                last_response: Mutex::new(None),
                opening_body: Default::default(),
                last_auth_refresh: Default::default(),
                cancel,
            }),
        );
        Ok(format!("{base}/media/{token}"))
    }
    #[cfg(test)]
    pub(crate) async fn test_resource_count(&self) -> usize {
        self.resources.read().await.len()
    }
    async fn resource_for_url(&self, url: &str) -> Option<Arc<Resource>> {
        let base = self.base.get()?;
        let token = url.strip_prefix(&format!("{base}/media/"))?;
        if token.contains('/') {
            return None;
        }
        self.resources.read().await.get(token).cloned()
    }
    pub(crate) async fn is_hls(&self, url: &str) -> bool {
        hls_url(url) || self.resource_for_url(url).await
            .is_some_and(|resource| resource.is_hls.load(Ordering::Relaxed))
    }
    pub(crate) async fn owns_url(&self, value: &str) -> bool {
        self.resource_for_url(value).await.is_some()
    }
    pub(crate) async fn last_failure_reason(&self, url: &str) -> Option<String> {
        let resource = self.resource_for_url(url).await?;
        let failure = resource.last_failure.lock().unwrap().clone()?;
        Some(failure.describe())
    }
    pub(crate) async fn last_failure_diagnostic(&self, url: &str) -> Option<(Option<u16>, Option<String>)> {
        let diag = self.last_diagnostic_snapshot(url).await?;
        Some((diag.http_status, diag.gateway_error))
    }
    pub(crate) async fn last_diagnostic_snapshot(&self, url: &str) -> Option<GatewayDiagnostic> {
        let resource = self.resource_for_url(url).await?;
        let failure = resource.last_failure.lock().unwrap().clone();
        let (http_status, http_status_source, gateway_error, network_failure) = match failure {
            Some(ProxyFailure::HttpStatus(status, role)) => (Some(status), Some(role), None, None),
            Some(ProxyFailure::Error { code, network_failure, source_http_status, .. }) => (
                source_http_status, source_http_status.map(|_| "source_api"), Some(code.to_owned()), network_failure,
            ),
            None => (None, None, None, None),
        };
        let mut response = resource.last_response.lock().unwrap().clone();
        if let Some(meta) = &mut response {
            if resource.is_hls.load(Ordering::Relaxed) {
                meta.is_hls = true;
            } else if resource.public_mp4.load(Ordering::Relaxed) {
                meta.is_hls = false;
            }
        }
        if http_status.is_none() && gateway_error.is_none() && response.is_none() {
            return None;
        }
        let last_auth_refresh = *resource.last_auth_refresh.lock().unwrap();
        Some(GatewayDiagnostic {
            http_status,
            http_status_source,
            first_upstream_failure: resource.first_upstream_failure.get().copied(),
            gateway_error,
            network_failure,
            response,
            opening_body: resource.opening_body.get().copied(),
            last_auth_refresh,
        })
    }
    pub async fn revoke(&self, url: &str) {
        if let Some(token) = url.rsplit('/').next() {
            if let Some(resource) = self.resources.write().await.remove(token) {
                resource.cancel.cancel();
            }
        }
    }
    pub(crate) async fn refresh_failed_start(&self, url: &str) -> Result<bool, AppError> {
        let Some(base) = self.base.get() else { return Ok(false) };
        let Some(token) = url.strip_prefix(&format!("{base}/media/")) else { return Ok(false) };
        let Some(resource) = self.resources.read().await.get(token).cloned() else { return Ok(false) };
        if !resource.refresh_allowed || !resource.startup_retryable.load(Ordering::SeqCst)
            || resource.startup_retried.swap(true, Ordering::SeqCst)
        {
            return Ok(false);
        }
        tokio::select! {
            biased;
            _ = resource.cancel.cancelled() => Ok(false),
            result = async {
                let _guard = resource.refresh_lock.lock().await;
                let original = resource.media.lock().await.clone();
                let resolved = self.resolve_media(original, resource.variant_refresh.as_ref(), false).await?;
                let mut current = resource.media.lock().await;
                if resource.cancel.is_cancelled() {
                    return Ok(false);
                }
                if resolved.url != current.url {
                    resource.hls.invalidate_session();
                }
                *resource.last_failure.lock().unwrap() = None;
                *current = resolved;
                Ok(true)
            } => result,
        }
    }

    pub async fn take_hls_recovery(&self, url: &str) -> bool {
        let Some(token) = url.rsplit('/').next() else {
            return false;
        };
        let resources = self.resources.read().await;
        resources.get(token).is_some_and(|resource| {
            !resource.cancel.is_cancelled()
                && resource.recovery_pending.swap(false, Ordering::SeqCst)
        })
    }
    pub async fn revoke_account(&self, account_id: &str) {
        self.subtitles.lock().unwrap().retain(|_, (_, root, list)| {
            if root.account_id==account_id{return false;}
            !list
                .iter()
                .any(|subtitle| subtitle.media.account_id == account_id)
        });
        self.cookies.remove(account_id);
        if let Ok(mut set) = self.emby_accounts.lock() {
            set.remove(account_id);
        }
        let requests: Vec<_> = self
            .requests
            .lock()
            .unwrap()
            .active
            .values()
            .filter(|r| r.account_id == account_id)
            .map(|r| r.cancel.clone())
            .collect();
        for cancel in requests {
            cancel.cancel();
        }
        let resources: Vec<_> = self
            .resources
            .read()
            .await
            .iter()
            .map(|(key, value)| (key.clone(), value.clone()))
            .collect();
        for (key, resource) in resources {
            let matches = resource.media.lock().await.account_id == account_id;
            if matches {
                resource.cancel.cancel();
                self.resources.write().await.remove(&key);
            }
        }
    }
    pub fn cancel(&self, id: &str) -> bool {
        let mut requests = self.requests.lock().unwrap();
        if let Some(token) = requests.active.get(id) {
            token.cancel.cancel();
            return true;
        }
        // The webview can deliver cancellation before the invocation reaches the gateway.
        if uuid::Uuid::parse_str(id).is_ok_and(|id| id.get_version_num() == 4) {
            requests.expire_early_cancellations();
            if !requests.early_cancel.iter().any(|(pending, _)| pending == id) {
                if requests.early_cancel.len() == MAX_EARLY_CANCEL_IDS {
                    requests.early_cancel.pop_front();
                }
                requests.early_cancel.push_back((id.to_owned(), Instant::now()));
            }
        }
        false
    }
    pub async fn request(self: &Arc<Self>,request:HttpRequest)->Result<HttpResponse,AppError>{self.request_controlled(request,None).await}
    pub(crate) async fn request_controlled(self: &Arc<Self>, request: HttpRequest,flow:Option<crate::transfer::upload::UploadFlow>) -> Result<HttpResponse, AppError> {
        let active = self.start_request(&request)?;
        active.send(request, flow).await
    }

    pub(crate) fn start_request(&self, request: &HttpRequest) -> Result<ActiveRequest<'_>, AppError> {
        self.start_child_request(request, None)
    }

    pub(crate) fn start_child_request(
        &self,
        request: &HttpRequest,
        parent: Option<&CancellationToken>,
    ) -> Result<ActiveRequest<'_>, AppError> {
        self.start_account_request(&request.request_id, &request.account_id, parent)
    }

    pub(crate) fn start_account_request(
        &self,
        id: &str,
        account_id: &str,
        parent: Option<&CancellationToken>,
    ) -> Result<ActiveRequest<'_>, AppError> {
        if id.is_empty() {
            return Err(failure("REQUEST_INVALID", "Request ID is required"));
        }
        let mut requests = self.requests.lock().unwrap();
        if requests.active.contains_key(id) {
            return Err(failure("REQUEST_DUPLICATE", "Request ID is already active"));
        }
        requests.expire_early_cancellations();
        if let Some(index) = requests.early_cancel.iter().position(|(pending, _)| pending == id) {
            requests.early_cancel.remove(index);
            return Err(failure("CANCELLED", "Request cancelled"));
        }
        let cancel = parent.map_or_else(CancellationToken::new, CancellationToken::child_token);
        requests.active.insert(
            id.to_owned(),
            RequestCancellation { account_id: account_id.to_owned(), cancel: cancel.clone() },
        );
        Ok(ActiveRequest { owner: self, id: id.to_owned(), cancel })
    }

    async fn send_request_attempt(
        &self,
        request: HttpRequest,
        flow: Option<crate::transfer::upload::UploadFlow>,
        active: &ActiveRequest<'_>,
    ) -> Result<HttpResponse, AppError> {
        let timeout = if flow.is_some(){Duration::from_secs(86400)}else{Duration::from_millis(request.timeout_ms.unwrap_or(30000).clamp(1,120000))};
        let future = async {
            let method = Method::from_bytes(request.method.as_bytes())
                .map_err(|_| failure("METHOD_INVALID", "Invalid HTTP method"))?;
            let mut headers = request.headers;
            provider_headers(&request.provider_id, &request.url, &mut headers);
            let client = if flow.as_ref().is_some_and(|flow| flow.reject_redirects) {
                // Signed data-storage upload uses the non-account client, with no cookie jar.
                crate::network_proxy::client()?
            } else if let Some(proxy) = request.proxy {
                let parsed = Url::parse(&proxy)
                    .map_err(|_| failure("PROXY_INVALID", "Invalid proxy URL"))?;
                if !matches!(parsed.scheme(), "http" | "https" | "socks5" | "socks5h") {
                    return Err(failure("PROXY_INVALID", "Unsupported proxy protocol"));
                }
                let mut builder = Client::builder().redirect(Policy::none());
                if let Some(jar) = self.cookies.jar(&request.account_id) {
                    builder = builder.cookie_provider(jar);
                }
                builder
                    .proxy(
                        reqwest::Proxy::all(&proxy)
                            .map_err(|_| failure("PROXY_INVALID", "Invalid proxy URL"))?,
                    )
                    .build()
                    .map_err(|_| failure("PROXY_INVALID", "Unable to initialize proxy"))?
            } else {
                self.cookies
                    .client(&request.account_id)
                    .unwrap_or(crate::network_proxy::client()?)
            };
            let is_emby_api = request.provider_id == "emby";
            if is_emby_api {
                self.mark_emby_account(&request.account_id);
            }
            let response = self
                .send_controlled(
                    &client,
                    method,
                    request.url,
                    headers,
                    request.body,
                    flow,
                    is_emby_api,
                    is_emby_api.then_some("api"),
                )
                .await?;
            let status = response.status().as_u16();
            let final_url = response.url().to_string();
            let headers = response
                .headers()
                .iter()
                .filter(|(k, _)| k.as_str() != "set-cookie")
                .filter_map(|(k, v)| v.to_str().ok().map(|v| (k.to_string(), v.into())))
                .collect();
            let mut body = Vec::new();
            let mut stream = response.bytes_stream();
            while let Some(chunk) = stream.next().await {
                let chunk =
                    chunk.map_err(|_| failure("HTTP_BODY", "Unable to read response body"))?;
                if body.len() + chunk.len() > 8 * 1024 * 1024 {
                    return Err(failure(
                        "BODY_LIMIT",
                        "Response exceeds the API response limit",
                    ));
                }
                body.extend_from_slice(&chunk)
            }
            Ok(HttpResponse {
                status,
                headers,
                body,
                final_url,
            })
        };
        tokio::select! {
            biased;
            error = active.cancelled() => Err(error),
            result = tokio::time::timeout(timeout, future) => {
                result.map_err(|_| failure("TIMEOUT", "Request timed out"))?
            }
        }
    }
    pub(crate) async fn send(&self,client:&Client,method:Method,url:String,headers:Headers,body:Option<Vec<u8>>,emby_compat:bool)->Result<reqwest::Response,AppError>{
        let is_emby_stream = headers.keys().any(|k| matches!(k.to_ascii_lowercase().as_str(), "x-emby-token" | "x-emby-authorization"))
            || url.to_ascii_lowercase().contains("/emby/");
        self.send_stream(client, method, url, headers, body, emby_compat, is_emby_stream).await
    }
    async fn send_stream(
        &self,
        client: &Client,
        method: Method,
        url: String,
        headers: Headers,
        body: Option<Vec<u8>>,
        emby_compat: bool,
        is_emby: bool,
    ) -> Result<reqwest::Response, AppError> {
        self.send_stream_with_meta(client, method, url, headers, body, emby_compat, is_emby, None)
            .await
    }
    #[allow(clippy::too_many_arguments)]
    async fn send_stream_with_meta(
        &self,
        client: &Client,
        method: Method,
        url: String,
        headers: Headers,
        body: Option<Vec<u8>>,
        emby_compat: bool,
        is_emby: bool,
        response_meta: Option<(&Mutex<Option<ProxyResponseMeta>>, Option<LinkRefresh>)>,
    ) -> Result<reqwest::Response, AppError> {
        self.send_controlled_with_meta(
            client,
            method,
            url,
            headers,
            body,
            None,
            emby_compat,
            is_emby.then_some("playback"),
            response_meta,
        )
        .await
    }
    async fn send_controlled(
        &self,
        client: &Client,
        method: Method,
        url: String,
        headers: Headers,
        body: Option<Vec<u8>>,
        flow: Option<crate::transfer::upload::UploadFlow>,
        emby_compat: bool,
        emby_report_phase: Option<&str>,
    ) -> Result<reqwest::Response, AppError> {
        self.send_controlled_with_meta(
            client,
            method,
            url,
            headers,
            body,
            flow,
            emby_compat,
            emby_report_phase,
            None,
        )
        .await
    }
    #[allow(clippy::too_many_arguments)]
    async fn send_controlled_with_meta(
        &self,
        client: &Client,
        method: Method,
        url: String,
        headers: Headers,
        body: Option<Vec<u8>>,
        flow: Option<crate::transfer::upload::UploadFlow>,
        emby_compat: bool,
        emby_report_phase: Option<&str>,
        response_meta: Option<(&Mutex<Option<ProxyResponseMeta>>, Option<LinkRefresh>)>,
    ) -> Result<reqwest::Response, AppError> {
        // Explicit headers take precedence over host rules, cached hints and 403 retries.
        let has_agent = headers.keys().any(|k| k.eq_ignore_ascii_case("user-agent"));
        let emby_compat = emby_compat && !has_agent;
        let initial_compat = emby_compat
            && (Url::parse(&url)
                .ok()
                .is_some_and(|u| uses_emby_compat_user_agent(&u))
                || (emby_report_phase.is_some() && self.host_requires_senplayer(&url)));
        let configured_ua = if initial_compat {
            "senplayer"
        } else {
            headers
                .iter()
                .find(|(k, _)| k.eq_ignore_ascii_case("user-agent"))
                .map(|(_, v)| {
                    let lower = v.to_ascii_lowercase();
                    if lower.contains("senplayer") {
                        "senplayer"
                    } else if lower.contains("boxplayer") {
                        "boxplayer"
                    } else {
                        "custom"
                    }
                })
                .unwrap_or("boxplayer")
        };
        let started = Instant::now();
        let (response, initial_hops, request) = self
            .send_controlled_once_with_hops(
                client,
                method.clone(),
                url.clone(),
                headers.clone(),
                body.clone(),
                flow.clone(),
                emby_compat,
                emby_report_phase.is_some(),
                false,
                response_meta.is_some(),
            )
            .await?;
        let requested_range = headers.iter().find(|(name, _)| name.eq_ignore_ascii_case("range"))
            .map(|(_, value)| value.as_str());
        record_response_meta(response_meta.as_ref(), &response, initial_hops, started.elapsed(), requested_range, request);
        let status = response.status().as_u16();
        let initial_server_header = crate::network_diagnostics::extract_server_header_map(response.headers());
        let initial_ct = response
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .map(str::to_owned);
        if emby_report_phase.is_some() && !has_agent && !initial_compat && status == 403 && flow.is_none() {
            let retry_started = Instant::now();
            let (retry, retry_hops, mut request) = self
                .send_controlled_once_with_hops(
                    client,
                    method.clone(),
                    url.clone(),
                    headers.clone(),
                    body,
                    None,
                    emby_compat,
                    emby_report_phase.is_some(),
                    true,
                    response_meta.is_some(),
                )
                .await?;
            if let Some(trace) = &mut request { trace.ua_retry_from = Some(status); }
            record_response_meta(response_meta.as_ref(), &retry, retry_hops, retry_started.elapsed(), requested_range, request);
            let retry_status = retry.status().as_u16();
            if (200..300).contains(&retry_status) {
                self.remember_senplayer_host(&url);
                self.remember_senplayer_host(retry.url().as_str());
            }
            let retry_header = crate::network_diagnostics::extract_server_header_map(retry.headers())
                .or(initial_server_header);
            let retry_ct = retry
                .headers()
                .get(reqwest::header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok())
                .map(str::to_owned)
                .or(initial_ct);
            if let Some(reporter) = self.network_diagnostics() {
                let phase = emby_report_phase.unwrap_or("api").to_string();
                let op = if phase == "playback" { "Playback" } else if url.contains("AuthenticateByName") { "AuthenticateUserByName" } else { "EmbyRequest" };
                if (200..300).contains(&retry_status) {
                    reporter.record(crate::network_diagnostics::NetworkFailureInput {
                        service: "emby".into(),
                        method: method.to_string(),
                        url: Some(url),
                        operation: Some(op.into()),
                        status_code: Some(403),
                        retry_status_code: Some(retry_status),
                        user_agent_retry: Some("recovered".into()),
                        configured_user_agent_class: Some(configured_ua.into()),
                        access_phase: Some(phase),
                        server_header: retry_header,
                        ..Default::default()
                    });
                } else if matches!(retry_status, 403 | 418 | 451) {
                    reporter.record(crate::network_diagnostics::NetworkFailureInput {
                        service: "emby".into(),
                        method: method.to_string(),
                        url: Some(url),
                        operation: Some(op.into()),
                        status_code: Some(403),
                        retry_status_code: Some(retry_status),
                        user_agent_retry: Some("failed".into()),
                        configured_user_agent_class: Some(configured_ua.into()),
                        access_phase: Some(phase),
                        content_type: retry_ct,
                        server_header: retry_header,
                        ..Default::default()
                    });
                }
            }
            return Ok(retry);
        }
        if let Some(phase) = emby_report_phase {
            if matches!(status, 403 | 418 | 451) {
                if let Some(reporter) = self.network_diagnostics() {
                    let op = if phase == "playback" { "Playback" } else if url.contains("AuthenticateByName") { "AuthenticateUserByName" } else { "EmbyRequest" };
                    reporter.record(crate::network_diagnostics::NetworkFailureInput {
                        service: "emby".into(),
                        method: method.to_string(),
                        url: Some(url),
                        operation: Some(op.into()),
                        status_code: Some(status),
                        configured_user_agent_class: Some(configured_ua.into()),
                        access_phase: Some(phase.into()),
                        content_type: initial_ct,
                        server_header: initial_server_header,
                        ..Default::default()
                    });
                }
            }
        }
        Ok(response)
    }
    #[allow(clippy::too_many_arguments)]
    async fn send_controlled_once_with_hops(
        &self,
        client: &Client,
        mut method: Method,
        url: String,
        mut headers: Headers,
        mut body: Option<Vec<u8>>,
        flow: Option<crate::transfer::upload::UploadFlow>,
        emby_compat: bool,
        use_cached_senplayer_host: bool,
        force_senplayer_ua: bool,
        trace_root: bool,
    ) -> Result<(reqwest::Response, u8, Option<RootRequestTrace>), AppError> {
        let mut url = parsed_url(&url)?;
        let mut crossed_origin = false;
        for hop in 0..=5 {
            let mut builder = client.request(method.clone(), url.clone());
            let compat = force_senplayer_ua
                || (emby_compat
                    && (uses_emby_compat_user_agent(&url)
                        || (use_cached_senplayer_host && self.host_requires_senplayer(url.as_str()))));
            if compat {
                builder = builder.header(reqwest::header::USER_AGENT, EMBY_COMPAT_USER_AGENT);
            }
            for (name, value) in &headers {
                if compat && name.eq_ignore_ascii_case("user-agent") {
                    continue;
                }
                let key = reqwest::header::HeaderName::from_bytes(name.as_bytes())
                    .map_err(|_| failure("HEADER_INVALID", "Invalid header name"))?;
                let val = reqwest::header::HeaderValue::from_str(value)
                    .map_err(|_| failure("HEADER_INVALID", "Invalid header value"))?;
                if !matches!(
                    key.as_str(),
                    "host" | "connection" | "content-length" | "transfer-encoding"
                ) {
                    builder = builder.header(key, val)
                }
            }
            if let Some(body) = &body {
                if let Some(flow)=flow.clone(){
                    let length=body.len();let bytes=std::sync::Arc::new(body.clone());
                    let stream=futures_util::stream::try_unfold((bytes,0usize,flow),|(bytes,offset,flow)|async move{
                        if offset>=bytes.len(){return Ok::<_,std::io::Error>(None)}let end=(offset+16384).min(bytes.len());
                        if !flow.consume(end-offset).await{return Err(std::io::Error::new(std::io::ErrorKind::Interrupted,"upload cancelled"))}
                        Ok(Some((bytes[offset..end].to_vec(),(bytes,end,flow))))
                    });builder=builder.header(reqwest::header::CONTENT_LENGTH,length).body(reqwest::Body::wrap_stream(stream));
                }else{builder = builder.body(body.clone());}
            }
            let response = builder
                .send()
                .await
                .map_err(request_failure)?;
            if flow.as_ref().is_some_and(|flow| flow.reject_redirects)
                && matches!(response.status().as_u16(), 301 | 302 | 303 | 307 | 308)
            {
                return Err(failure("REDIRECT_ORIGIN", "Cannot redirect a signed storage upload"));
            }
            // Google resumable upload uses 308 as a range acknowledgement, without Location.
            if flow.is_some()&&response.status().as_u16()==308&&response.headers().get("location").is_none(){return Ok((response, hop as u8, None))}
            if !matches!(response.status().as_u16(), 301 | 302 | 303 | 307 | 308) {
                if emby_compat && matches!(response.status().as_u16(), 401 | 403) {
                    let auth = headers.keys().any(|name| matches!(name.to_ascii_lowercase().as_str(), "authorization" | "x-emby-token" | "x-mediabrowser-token"));
                    log::warn!("Media upstream rejected: status={} redirects={} auth_header={}", response.status().as_u16(), hop, auth);
                }
                if matches!(response.status().as_u16(), 401 | 403)
                    && headers.iter().any(|(name, value)| name.eq_ignore_ascii_case("user-agent") && value == crate::drive115::DOWN_AGENT)
                {
                    log::warn!("115 media upstream rejected: status={} redirects={} emby_compat={}", response.status().as_u16(), hop, compat);
                }
                let trace = trace_root.then(|| root_request_trace(&url, &headers, compat, crossed_origin));
                return Ok((response, hop as u8, trace));
            }
            if hop == 5 {
                return Err(failure("REDIRECT_LIMIT", "Too many HTTP redirects"));
            }
            let next = redirect_target(&url, response.headers().get("location"))?;
            if !same_origin(&url, &next) {
                crossed_origin = true;
                strip_credentials(&mut headers);
                if matches!(response.status().as_u16(), 307 | 308) && body.is_some() {
                    return Err(failure(
                        "REDIRECT_ORIGIN",
                        "Cannot redirect a private request body to another origin",
                    ));
                }
            }
            if response.status().as_u16() == 303
                || (matches!(response.status().as_u16(), 301 | 302) && method == Method::POST)
            {
                method = Method::GET;
                body = None;
                headers.retain(|k, _| {
                    !matches!(
                        k.to_ascii_lowercase().as_str(),
                        "content-type" | "content-length"
                    )
                });
            }
            url = next;
        }
        unreachable!()
    }
    async fn stream(
        self: &Arc<Self>,
        resource: Arc<Resource>,
        method: Method,
        incoming: HeaderMap,
        token: &str,
        target: Option<(String, u64, &'static str)>,
    ) -> Result<Response, AppError> {
        let child = target.is_some();
        // The role was authenticated with the sealed child URL and assigned by
        // the HLS parser, not by the player or an extension/MIME heuristic.
        let playlist_child = target.as_ref().is_some_and(|(_, _, role)| *role == "hls_playlist");
        let (root_media, mut generation) = {
            let media = resource.media.lock().await;
            (media.clone(), resource.hls.generation())
        };
        let mut original = root_media.clone();
        if let Some((target, expected, _)) = target {
            if expected != generation {
                return Err(failure("HLS_SESSION_CHANGED", "HLS child session expired"));
            }
            let root = parsed_url(&original.url)?;
            let target = parsed_url(&target)?;
            if !same_origin(&root, &target) {
                strip_credentials(&mut original.headers);
            }
            original.url = target.into();
        }
        let public_root = !child && original.account_id == "public" && original.source_id == "public";
        let known_mp4 = public_root && resource.public_mp4.load(Ordering::Relaxed);
        let mut headers = original.headers.clone();
        stream_range_headers(
            &mut headers, &incoming, playlist_child || (!known_mp4 && hls_playlist_path(&parsed_url(&original.url)?)),
        );
        let is_emby_stream = self.is_emby_account(&root_media.account_id)
            || headers
                .keys()
                .any(|k| matches!(k.to_ascii_lowercase().as_str(), "x-emby-token" | "x-emby-authorization"))
            || original.url.to_ascii_lowercase().contains("/emby/");
        let mut request_url = original.url.clone();
        let client = crate::network_proxy::client()?;
        let mut response = self
            .send_stream_with_meta(
                &client,
                method.clone(),
                request_url.clone(),
                headers.clone(),
                None,
                true,
                is_emby_stream,
                (!child).then_some((&resource.last_response, None)),
            )
            .await?;
        let auth_denied = matches!(response.status(), StatusCode::FORBIDDEN | StatusCode::UNAUTHORIZED);
        if !child && auth_denied && !resource.refresh_allowed {
            *resource.last_auth_refresh.lock().unwrap() = Some("disabled");
        }
        if resource.refresh_allowed && auth_denied
            && (!child || same_origin(&parsed_url(&root_media.url)?, &parsed_url(&original.url)?))
        {
            let denied_at_ms = crate::playback_diagnostics::now_ms();
            let _refresh = resource.refresh_lock.lock().await;
            let mut refreshed = resource.media.lock().await.clone();
            if refreshed.url == root_media.url && refreshed.headers == root_media.headers {
                refreshed = self.resolve_media(root_media.clone(), resource.variant_refresh.as_ref(), !child)
                    .await.inspect_err(|_| {
                        if !child {
                            *resource.last_auth_refresh.lock().unwrap() = Some("resolve_failed");
                        }
                    })?;
                parsed_url(&refreshed.url)?;
                let mut current = resource.media.lock().await;
                if refreshed.url != root_media.url {
                    resource.hls.invalidate_session();
                }
                *current = refreshed.clone();
            }
            // Only classify the root retry. Never retain links, headers or account data.
            if !child {
                let outcome = if !same_origin(&parsed_url(&root_media.url)?, &parsed_url(&refreshed.url)?) {
                    "origin_changed"
                } else if refreshed.url != root_media.url {
                    "url_changed"
                } else if refreshed.headers != root_media.headers {
                    "headers_changed"
                } else {
                    "unchanged"
                };
                *resource.last_auth_refresh.lock().unwrap() = Some(outcome);
            }
            // Existing sealed child links belong to this exact HLS session. A new
            // root may use different segment timestamps/keys; never guess paths.
            if child && refreshed.url != root_media.url {
                resource.recovery_pending.store(true, Ordering::SeqCst);
                return Err(failure(
                    "HLS_SESSION_CHANGED",
                    "HLS session changed; reopen media",
                ));
            }
            request_url = if child {
                original.url.clone()
            } else {
                refreshed.url.clone()
            };
            generation = resource.hls.generation();
            headers = refreshed.headers;
            stream_range_headers(
                &mut headers, &incoming, playlist_child || hls_playlist_path(&parsed_url(&request_url)?),
            );
            let retry_at_ms = crate::playback_diagnostics::now_ms();
            let refresh = (!child).then(|| Url::parse(&request_url).ok().map(|url| LinkRefresh {
                denied_at_ms,
                denied_status: response.status().as_u16(),
                denied_route: request_route(response.url()).into(),
                denied_expiry: signed_expiry(response.url(), denied_at_ms / 1000).into(),
                retry_at_ms,
                target_route: request_route(&url).into(),
                target_expiry: signed_expiry(&url, retry_at_ms / 1000).into(),
                retry_status: 0,
            })).flatten();
            response = self
                .send_stream_with_meta(
                    &client,
                    method.clone(),
                    request_url.clone(),
                    headers.clone(),
                    None,
                    true,
                    is_emby_stream,
                    (!child).then_some((&resource.last_response, refresh)),
                )
                .await?;
        }
        // A seek into an arbitrary part of a file cannot identify its prefix.
        let opening = !child && method == Method::GET
            && (response.status() == StatusCode::OK
                || (response.status() == StatusCode::PARTIAL_CONTENT
                    && MediaByteRange::from_response(&response).is_some_and(|r| r.start == 0)));
        if opening && response.content_length() == Some(0) {
            resource.opening_body.get_or_init(|| "empty");
        }
        let mut mp4 = known_mp4 && !opening && response.status() == StatusCode::PARTIAL_CONTENT
            && incoming.contains_key("range") && MediaByteRange::from_response(&response).is_some();
        let mut manifest = response.status().is_success()
            && method != Method::HEAD
            && !mp4
            && (playlist_child || hls_response(&response));
        // The public URL preflight and the actual stream may return different
        // data. Verify a binary prefix on this response, without a second GET.
        // Never bypass the rewriter for sealed playlist children.
        let mut leading = Vec::new();
        if public_root && manifest && opening {
            let mut prefix = Vec::with_capacity(12);
            while prefix.len() < 12 {
                let Some(chunk) = response.chunk().await
                    .map_err(|_| failure("HLS_BODY", "Unable to read HLS manifest"))? else { break };
                prefix.extend_from_slice(&chunk[..chunk.len().min(12 - prefix.len())]);
                leading.push(chunk);
            }
            mp4 = crate::video_playlist::mp4_prefix(&prefix);
            resource.public_mp4.store(mp4, Ordering::Relaxed);
            if mp4 {
                manifest = false;
                resource.is_hls.store(false, Ordering::Relaxed);
                resource.opening_body.get_or_init(|| "mp4");
            }
        }
        if manifest {
            // Even an unsolicited partial response must not become a 200
            // response containing a truncated or re-based manifest.
            if response.status() == StatusCode::PARTIAL_CONTENT
                && !MediaByteRange::from_response(&response)
                    .is_some_and(|range| range.start == 0 && range.end + 1 == range.total)
            {
                return Err(failure("HLS_MANIFEST", "Incomplete HLS manifest"));
            }
            resource.is_hls.store(true, Ordering::Relaxed);
            let upstream = response.url().clone();
            let mut bytes = Vec::new();
            let mut stream = futures_util::stream::iter(leading.into_iter().map(Ok)).chain(response.bytes_stream());
            while let Some(chunk) = stream.next().await {
                let chunk =
                    chunk.map_err(|_| failure("HLS_BODY", "Unable to read HLS manifest"))?;
                if bytes.len() + chunk.len() > 8 * 1024 * 1024 {
                    return Err(failure("BODY_LIMIT", "HLS manifest exceeds limit"));
                }
                bytes.extend(chunk);
            }
            let base = format!(
                "{}/media/{token}",
                self.base
                    .get()
                    .ok_or_else(|| failure("PROXY_RESPONSE", "Media proxy unavailable"))?
            );
            if opening {
                resource.opening_body.get_or_init(|| opening_shape(&bytes));
            }
            let rewritten = resource
                .hls
                .rewrite_at(&bytes, &upstream, &base, generation)?;
            return Response::builder()
                .status(200)
                .header("content-type", "application/vnd.apple.mpegurl")
                .header("cache-control", "no-store")
                .body(Body::from(rewritten))
                .map_err(|_| failure("PROXY_RESPONSE", "Unable to build HLS response"));
        }
        let status = response.status();
        let mut builder = Response::builder().status(status);
        for name in [
            "content-type",
            "content-length",
            "content-range",
            "accept-ranges",
            "etag",
            "last-modified",
        ] {
            if name == "content-type" && mp4 {
                builder = builder.header(name, "video/mp4");
            } else if let Some(value) = response.headers().get(name) {
                builder = builder.header(name, value);
            }
        }
        let cancel = resource.cancel.clone();
        let can_resume = leading.is_empty() && !child && method == Method::GET
            && response.headers().get("content-type").and_then(|value| value.to_str().ok())
                .is_some_and(|value| value.starts_with("video/") || value.starts_with("audio/")
                    || value.split(';').next() == Some("application/octet-stream"));
        let body = if let (true, Some(range), Some(etag)) = (
            can_resume,
            MediaByteRange::from_response(&response),
            strong_etag(response.headers()),
        ) {
            let gateway = self.clone();
            let response_url = response.url().clone();
            let etag = etag.to_owned();
            headers.retain(|name, _| !name.eq_ignore_ascii_case("range") && !name.eq_ignore_ascii_case("if-range"));
            headers.insert("if-range".into(), etag.clone());
            if let Some((concurrency, part_size)) = concurrent_range_config(&response_url)
                .filter(|(c, p)| *c > 1 && *p > 0 && range.end - range.start + 1 > *p)
            {
                let ctx = RangeFetchCtx {
                    gateway,
                    client,
                    resource,
                    request_url,
                    response_url,
                    headers,
                    etag,
                    generation,
                    is_emby_stream,
                    cancel: cancel.child_token(),
                };
                concurrent_range_body(ctx, response, range, concurrency, part_size)
            } else {
            let stream = async_stream::stream! {
                let mut upstream = response.bytes_stream();
                let mut probe = OpeningProbe::new(&resource.opening_body, opening);
                let mut offset = range.start;
                let mut retry_delays = MEDIA_RANGE_RETRY_DELAYS.into_iter();
                'transfer: while offset <= range.end {
                    match upstream.next().await {
                        Some(Ok(chunk)) if chunk.len() as u64 <= range.end - offset + 1 => {
                            probe.observe(&chunk);
                            offset += chunk.len() as u64;
                            yield Ok(chunk);
                            continue;
                        }
                        Some(Ok(_)) => {
                            record_body_failure(
                                &resource,
                                "RANGE_EXCEEDED",
                                "媒体源返回的字节范围超出请求长度",
                            );
                            log::warn!("Media proxy stream exceeded requested byte range");
                            yield Err(std::io::Error::other("Upstream exceeded the media range"));
                            return;
                        }
                        _ => (),
                    }
                    let resumed_range = MediaByteRange { start: offset, ..range };
                    headers.insert("range".into(), format!("bytes={offset}-{}", range.end));
                    let deadline = tokio::time::Instant::now() + MEDIA_RANGE_RECOVERY_WINDOW;
                    let mut extra_wait = Duration::ZERO;
                    for delay in retry_delays.by_ref() {
                        let wait = delay.max(extra_wait);
                        extra_wait = Duration::ZERO;
                        let retry_at = tokio::time::Instant::now() + wait;
                        if retry_at >= deadline || resource.hls.generation() != generation {
                            break;
                        }
                        tokio::time::sleep_until(retry_at).await;
                        if tokio::time::Instant::now() >= deadline || resource.hls.generation() != generation {
                            break;
                        }
                        let next = match tokio::time::timeout_at(deadline, gateway.send_stream(
                            &client, Method::GET, request_url.clone(), headers.clone(), None, true, is_emby_stream,
                        )).await {
                            Ok(Ok(next)) => next,
                            Ok(Err(_)) => continue,
                            Err(_) => break,
                        };
                        if matches!(
                            next.status(),
                            StatusCode::TOO_MANY_REQUESTS
                                | StatusCode::BAD_GATEWAY
                                | StatusCode::SERVICE_UNAVAILABLE
                                | StatusCode::GATEWAY_TIMEOUT
                        ) {
                            if next.status() == StatusCode::TOO_MANY_REQUESTS {
                                extra_wait = retry_after_delay(next.headers()).unwrap_or(Duration::ZERO);
                            }
                            continue;
                        }
                        if next.status() != StatusCode::PARTIAL_CONTENT || next.url() != &response_url
                            || MediaByteRange::from_response(&next) != Some(resumed_range)
                            || strong_etag(next.headers()) != Some(etag.as_str())
                            || resource.hls.generation() != generation
                        {
                            record_body_failure(
                                &resource,
                                "RANGE_CHANGED",
                                "媒体源分段内容发生变化，无法继续续传",
                            );
                            log::warn!("Media proxy stream range changed during resume");
                            yield Err(std::io::Error::other("Upstream changed the media range"));
                            return;
                        }
                        upstream = next.bytes_stream();
                        continue 'transfer;
                    }
                    record_body_failure(
                        &resource,
                        "STREAM_INTERRUPTED",
                        "媒体传输中断且续传重试失败，请检查网络或稍后重试",
                    );
                    log::warn!("Media proxy stream failed to resume after retries");
                    yield Err(std::io::Error::other("Unable to resume the media range"));
                    return;
                }
            };
            Body::from_stream(stream.take_until(cancel.cancelled_owned()))
            }
        } else {
            let stream = async_stream::stream! {
                let mut upstream = futures_util::stream::iter(leading.into_iter().map(Ok)).chain(response.bytes_stream());
                let mut probe = OpeningProbe::new(&resource.opening_body, opening);
                while let Some(item) = upstream.next().await {
                    match item {
                        Ok(chunk) => {
                            probe.observe(&chunk);
                            yield Ok(chunk);
                        }
                        Err(err) => {
                            let is_timeout = err.is_timeout();
                            let code = if is_timeout { "TIMEOUT" } else { "STREAM_INTERRUPTED" };
                            let message = if is_timeout {
                                "媒体传输超时，请检查网络或代理设置"
                            } else {
                                "媒体传输中断，请检查网络或稍后重试"
                            };
                            let err = err.without_url();
                            record_body_failure(&resource, code, message);
                            log::warn!("Media proxy stream failed: code={} err={}", code, err);
                            yield Err(err);
                            return;
                        }
                    }
                }
            };
            Body::from_stream(stream.take_until(cancel.cancelled_owned()))
        };
        builder
            .body(body)
            .map_err(|_| failure("PROXY_RESPONSE", "Unable to build media response"))
    }
}
async fn webview_media_cors(request: axum::extract::Request, next: axum::middleware::Next) -> Response {
    let origin = request.headers().get("origin").filter(|value| {
        value.to_str().is_ok_and(|origin| {
            matches!(origin, "tauri://localhost" | "http://tauri.localhost" | "https://tauri.localhost")
                || cfg!(debug_assertions) && origin == "http://127.0.0.1:1428"
        })
    }).cloned();
    let preflight = request.method() == Method::OPTIONS;
    let mut response = if origin.is_some() && preflight {
        Response::builder().status(StatusCode::NO_CONTENT).body(Body::empty()).unwrap()
    } else { next.run(request).await };
    if let Some(origin) = origin {
        let headers = response.headers_mut();
        headers.insert("access-control-allow-origin", origin);
        headers.append("vary", axum::http::HeaderValue::from_static("Origin"));
        headers.insert("access-control-expose-headers", axum::http::HeaderValue::from_static("content-range, content-length, accept-ranges, content-type, etag, last-modified"));
        if preflight {
            headers.insert("access-control-allow-methods", axum::http::HeaderValue::from_static("GET, HEAD"));
            headers.insert("access-control-allow-headers", axum::http::HeaderValue::from_static("range, if-range, content-type"));
        }
    }
    response
}

async fn proxy(
    State(gateway): State<Arc<Gateway>>,
    Path(token): Path<String>,
    method: Method,
    headers: HeaderMap,
) -> Response {
    let resource = gateway.resources.read().await.get(&token).cloned();
    let Some(resource) = resource else {
        return Response::builder().status(404).body(Body::empty()).unwrap();
    };
    let cancelled = resource.cancel.clone();
    let result = tokio::select! {
        biased;
        _ = cancelled.cancelled() => Err(failure("CANCELLED", "Media cancelled")),
        result = tokio::time::timeout(Duration::from_secs(45), gateway.stream(resource.clone(), method, headers, &token, None)) =>
            result.map_err(|_| failure("TIMEOUT", "Media request timed out")).and_then(|r| r),
    };
    // A 2xx response can still fail during demuxer startup if its body
    // is truncated. Keep a terminal HTTP rejection distinct from that case.
    let retryable = match &result {
        Ok(response) => response.status().is_success() || matches!(
            response.status(),
            StatusCode::REQUEST_TIMEOUT | StatusCode::TOO_MANY_REQUESTS
                | StatusCode::INTERNAL_SERVER_ERROR | StatusCode::BAD_GATEWAY
                | StatusCode::SERVICE_UNAVAILABLE | StatusCode::GATEWAY_TIMEOUT
        ),
        Err(error) => matches!(error.code, "HTTP_NETWORK" | "TIMEOUT" | "HLS_BODY"),
    };
    resource.startup_retryable.store(retryable, Ordering::SeqCst);
    record_proxy_outcome(&resource, "gateway_root", &result);
    match result {
        Ok(response) => {
            if !response.status().is_success() {
                log::warn!("Media upstream returned HTTP {}", response.status().as_u16());
            }
            response
        },
        Err(error) => {
            if error.code != "CANCELLED" {
                log::warn!("Media proxy failed: {}", error.code);
            }
            Response::builder()
            .status(if error.code == "CANCELLED" { 410 } else { 502 })
            .header("content-type", "text/plain")
            .body(Body::from(error.code))
            .unwrap()
        },
    }
}
async fn proxy_hls(
    State(gateway): State<Arc<Gateway>>,
    Path((token, sealed)): Path<(String, String)>,
    method: Method,
    headers: HeaderMap,
) -> Response {
    let resource = gateway.resources.read().await.get(&token).cloned();
    let Some(resource) = resource else {
        return Response::builder().status(404).body(Body::empty()).unwrap();
    };
    let generation = resource.hls.generation();
    let (target, role) = match resource.hls.open(&sealed) {
        Ok(value) => value,
        Err(_) => return Response::builder().status(404).body(Body::empty()).unwrap(),
    };
    let cancelled = resource.cancel.clone();
    let result = tokio::select! {
        biased;
        _ = cancelled.cancelled() => Err(failure("CANCELLED", "Media cancelled")),
        result = tokio::time::timeout(Duration::from_secs(45), gateway.stream(resource.clone(), method, headers, &token, Some((target, generation, role)))) =>
            result.map_err(|_| failure("TIMEOUT", "Media request timed out")).and_then(|value| value),
    };
    record_proxy_outcome(&resource, role, &result);
    match result {
        Ok(response) => response,
        Err(error) => Response::builder()
            .status(502)
            .header("content-type", "text/plain")
            .body(Body::from(error.code))
            .unwrap(),
    }
}

// Classify only the observed root request. Never store offsets, sizes or URLs.
fn range_result(request: Option<&str>, status: StatusCode, content_range: Option<&str>) -> Option<&'static str> {
    let Some(request) = request else {
        return (status == StatusCode::RANGE_NOT_SATISFIABLE).then_some("no_range");
    };
    let Some(bounds) = request.trim().strip_prefix("bytes=") else { return Some("other"); };
    if bounds.contains(',') { return Some("multiple"); }
    let Some((start, end)) = bounds.split_once('-') else { return Some("malformed"); };
    if start.is_empty() {
        return Some(if end.parse::<u64>().is_ok_and(|v| v > 0) { "suffix" } else { "malformed" });
    }
    let Ok(start) = start.parse::<u64>() else { return Some("malformed"); };
    if !end.is_empty() && !end.parse::<u64>().is_ok_and(|v| v >= start) { return Some("malformed"); }
    let origin = start == 0;
    Some(match status {
        StatusCode::RANGE_NOT_SATISFIABLE => match content_range
            .and_then(|v| v.strip_prefix("bytes */")).and_then(|v| v.parse::<u64>().ok()) {
            Some(0) => "empty_resource",
            Some(total) if start >= total => "past_end",
            Some(_) => "in_bounds_rejected",
            None if origin => "initial_rejected",
            None => "seek_rejected",
        },
        StatusCode::OK if origin => "initial_full",
        StatusCode::OK => "seek_full",
        StatusCode::PARTIAL_CONTENT => match content_range.and_then(|v| v.strip_prefix("bytes "))
            .and_then(|v| v.split_once('-')).and_then(|(v, _)| v.parse::<u64>().ok()) {
            Some(actual) if actual != start => "wrong_start",
            Some(_) if origin => "initial_partial",
            Some(_) => "seek_partial",
            None => "missing_start",
        },
        _ if origin => "initial",
        _ => "seek",
    })
}

fn record_response_meta(
    slot: Option<&(&Mutex<Option<ProxyResponseMeta>>, Option<LinkRefresh>)>,
    response: &reqwest::Response,
    hops: u8,
    elapsed: Duration,
    requested_range: Option<&str>,
    mut request: Option<RootRequestTrace>,
) {
    let Some((slot, refresh)) = slot else { return };
    if let Some(trace) = &mut request {
        if hops == 0 {
            trace.share_failure = crate::network_share::observed_share_failure(response);
        }
        trace.link_refresh = refresh.clone().map(|mut retry| {
            retry.retry_status = response.status().as_u16();
            retry
        });
    }
    let ct = response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok());
    let category = content_category(ct);
    let range_supported = response
        .headers()
        .get(reqwest::header::ACCEPT_RANGES)
        .and_then(|v| v.to_str().ok())
        .map(|v| v.eq_ignore_ascii_case("bytes"));
    let is_hls = category == Some("playlist")
        || response.url().path().to_ascii_lowercase().ends_with(".m3u8");
    let meta = ProxyResponseMeta {
        request,
        status: response.status().as_u16(),
        content_category: category,
        redirect_count: hops,
        response_ms: elapsed.as_millis().min(u32::MAX as u128) as u32,
        range_supported,
        range_result: range_result(requested_range, response.status(),
            response.headers().get("content-range").and_then(|v| v.to_str().ok())),
        is_hls,
    };
    *slot.lock().unwrap() = Some(meta);
}

fn record_proxy_outcome(resource: &Resource, role: &'static str, result: &Result<Response, AppError>) {
    let mut guard = resource.last_failure.lock().unwrap();
    match result {
        Ok(response) if response.status().is_success() => *guard = None,
        Ok(response) => {
            let status = response.status();
            if status.is_client_error() || status.is_server_error() {
                resource.first_upstream_failure.get_or_init(|| (status.as_u16(), role));
            }
            *guard = Some(ProxyFailure::HttpStatus(status.as_u16(), role));
        }
        Err(error) if error.code == "CANCELLED" => {}
        Err(error) => {
            *guard = Some(ProxyFailure::Error {
                code: error.code,
                message: error.message.clone(),
                network_failure: error.network_failure,
                source_http_status: error.source_http_status,
            })
        }
    }
}

fn concurrent_range_config(url: &Url) -> Option<(usize, u64)> {
    url.host_str()
        .is_some_and(|host| host == "quark.cn" || host.ends_with(".quark.cn"))
        .then_some((QUARK_PROXY_CONCURRENCY, QUARK_PROXY_PART_SIZE))
}

struct CancelOnDrop(CancellationToken);
impl Drop for CancelOnDrop {
    fn drop(&mut self) {
        self.0.cancel();
    }
}

type PrefetchChunk = Result<axum::body::Bytes, (&'static str, &'static str, std::io::Error)>;

#[derive(Clone)]
struct RangeFetchCtx {
    gateway: Arc<Gateway>,
    client: Client,
    resource: Arc<Resource>,
    request_url: String,
    response_url: Url,
    headers: Headers,
    etag: String,
    generation: u64,
    is_emby_stream: bool,
    cancel: CancellationToken,
}

async fn send_resumed_range(
    ctx: &RangeFetchCtx,
    range: MediaByteRange,
    retry_delays: &mut std::array::IntoIter<Duration, 3>,
    immediate: bool,
) -> Result<reqwest::Response, (&'static str, &'static str, std::io::Error)> {
    let mut req_headers = ctx.headers.clone();
    req_headers.insert("range".into(), format!("bytes={}-{}", range.start, range.end));
    let deadline = tokio::time::Instant::now() + MEDIA_RANGE_RECOVERY_WINDOW;
    let mut extra_wait = Duration::ZERO;
    let mut first = immediate;
    loop {
        if ctx.cancel.is_cancelled() {
            return Err(("CANCELLED", "Media cancelled", std::io::Error::new(std::io::ErrorKind::Interrupted, "cancelled")));
        }
        let wait = if first {
            first = false;
            Duration::ZERO
        } else {
            let Some(delay) = retry_delays.next() else { break; };
            delay.max(extra_wait)
        };
        extra_wait = Duration::ZERO;
        let retry_at = tokio::time::Instant::now() + wait;
        if retry_at >= deadline || ctx.resource.hls.generation() != ctx.generation {
            break;
        }
        if !wait.is_zero() {
            tokio::select! {
                biased;
                _ = ctx.cancel.cancelled() => {
                    return Err(("CANCELLED", "Media cancelled", std::io::Error::new(std::io::ErrorKind::Interrupted, "cancelled")));
                }
                _ = tokio::time::sleep_until(retry_at) => {}
            }
        }
        if tokio::time::Instant::now() >= deadline || ctx.resource.hls.generation() != ctx.generation {
            break;
        }
        let next = match tokio::select! {
            biased;
            _ = ctx.cancel.cancelled() => {
                return Err(("CANCELLED", "Media cancelled", std::io::Error::new(std::io::ErrorKind::Interrupted, "cancelled")));
            }
            res = tokio::time::timeout_at(
                deadline,
                ctx.gateway.send_stream(
                    &ctx.client,
                    Method::GET,
                    ctx.request_url.clone(),
                    req_headers.clone(),
                    None,
                    true,
                    ctx.is_emby_stream,
                ),
            ) => res,
        } {
            Ok(Ok(next)) => next,
            Ok(Err(_)) => continue,
            Err(_) => break,
        };
        if matches!(
            next.status(),
            StatusCode::TOO_MANY_REQUESTS
                | StatusCode::BAD_GATEWAY
                | StatusCode::SERVICE_UNAVAILABLE
                | StatusCode::GATEWAY_TIMEOUT
        ) {
            if next.status() == StatusCode::TOO_MANY_REQUESTS {
                extra_wait = retry_after_delay(next.headers()).unwrap_or(Duration::ZERO);
            }
            continue;
        }
        if next.status() != StatusCode::PARTIAL_CONTENT
            || next.url() != &ctx.response_url
            || MediaByteRange::from_response(&next) != Some(range)
            || strong_etag(next.headers()) != Some(ctx.etag.as_str())
            || ctx.resource.hls.generation() != ctx.generation
        {
            return Err((
                "RANGE_CHANGED",
                "媒体源分段内容发生变化，无法继续续传",
                std::io::Error::other("Upstream changed the media range"),
            ));
        }
        return Ok(next);
    }
    Err((
        "STREAM_INTERRUPTED",
        "媒体传输中断且续传重试失败，请检查网络或稍后重试",
        std::io::Error::other("Unable to resume the media range"),
    ))
}

fn spawn_range_part(
    ctx: RangeFetchCtx,
    part: MediaByteRange,
) -> tokio::sync::mpsc::Receiver<PrefetchChunk> {
    let (tx, rx) = tokio::sync::mpsc::channel(CONCURRENT_QUEUE_CAPACITY);
    tokio::spawn(async move {
        let mut offset = part.start;
        let mut retry_delays = MEDIA_RANGE_RETRY_DELAYS.into_iter();
        let mut current = match send_resumed_range(&ctx, part, &mut retry_delays, true).await {
            Ok(resp) => resp.bytes_stream(),
            Err(err) => {
                if err.0 != "CANCELLED" {
                    let _ = tx.send(Err(err)).await;
                }
                return;
            }
        };
        while offset <= part.end {
            let next_item = tokio::select! {
                biased;
                _ = ctx.cancel.cancelled() => return,
                item = current.next() => item,
            };
            match next_item {
                Some(Ok(chunk)) => {
                    let remaining = part.end - offset + 1;
                    if chunk.len() as u64 > remaining {
                        let _ = tx
                            .send(Err((
                                "RANGE_EXCEEDED",
                                "媒体源返回的字节范围超出请求长度",
                                std::io::Error::other("Upstream exceeded the media range"),
                            )))
                            .await;
                        return;
                    }
                    offset += chunk.len() as u64;
                    tokio::select! {
                        biased;
                        _ = ctx.cancel.cancelled() => return,
                        sent = tx.send(Ok(chunk)) => {
                            if sent.is_err() {
                                return;
                            }
                        }
                    }
                }
                _ => {
                    let resumed = MediaByteRange { start: offset, ..part };
                    match send_resumed_range(&ctx, resumed, &mut retry_delays, false).await {
                        Ok(resp) => current = resp.bytes_stream(),
                        Err(err) => {
                            if err.0 != "CANCELLED" {
                                let _ = tx.send(Err(err)).await;
                            }
                            return;
                        }
                    }
                }
            }
        }
    });
    rx
}

fn concurrent_range_body(
    ctx: RangeFetchCtx,
    initial: reqwest::Response,
    range: MediaByteRange,
    concurrency: usize,
    part_size: u64,
) -> Body {
    let max_prefetch = concurrency.saturating_sub(1);
    let stream_cancel = ctx.cancel.clone();
    let outer_cancel = ctx.cancel.clone();
    let stream = async_stream::stream! {
        let _guard = CancelOnDrop(stream_cancel.clone());
        let chunk0_end = (range.start + part_size - 1).min(range.end);
        let mut next_start = chunk0_end + 1;
        let mut inflight: VecDeque<tokio::sync::mpsc::Receiver<PrefetchChunk>> = VecDeque::new();
        let mut bytes_yielded = 0u64;
        let mut prefetch_started = false;

        let enqueue_prefetches = |next_start: &mut u64,
                                  inflight: &mut VecDeque<tokio::sync::mpsc::Receiver<PrefetchChunk>>| {
            while inflight.len() < max_prefetch && *next_start <= range.end {
                let end = (*next_start + part_size - 1).min(range.end);
                let part = MediaByteRange {
                    start: *next_start,
                    end,
                    total: range.total,
                };
                *next_start = end + 1;
                inflight.push_back(spawn_range_part(ctx.clone(), part));
            }
        };

        // Stream chunk 0 from the already-opened response to avoid extra TTFB.
        {
            let mut upstream = initial.bytes_stream();
            let mut probe = OpeningProbe::new(&ctx.resource.opening_body, range.start == 0);
            let mut offset = range.start;
            let mut retry_delays = MEDIA_RANGE_RETRY_DELAYS.into_iter();
            while offset <= chunk0_end {
                match upstream.next().await {
                    Some(Ok(chunk)) => {
                        probe.observe(&chunk);
                        let remaining = chunk0_end - offset + 1;
                        let part_end = chunk.len() as u64;
                        if part_end <= remaining {
                            offset += part_end;
                            bytes_yielded += part_end;
                            if !prefetch_started && bytes_yielded >= CONCURRENT_PREFETCH_THRESHOLD {
                                prefetch_started = true;
                                enqueue_prefetches(&mut next_start, &mut inflight);
                            }
                            yield Ok(chunk);
                            continue;
                        }
                        // The initial open-ended response continues past chunk 0:
                        // slice the boundary cleanly, drop the open stream, and switch to prefetched parts.
                        let slice_len = remaining as usize;
                        yield Ok(chunk.slice(..slice_len));
                        break;
                    }
                    _ => {
                        let resumed = MediaByteRange {
                            start: offset,
                            end: chunk0_end,
                            total: range.total,
                        };
                        match send_resumed_range(&ctx, resumed, &mut retry_delays, false).await {
                            Ok(resp) => upstream = resp.bytes_stream(),
                            Err((code, message, io_err)) => {
                                if code != "CANCELLED" {
                                    record_body_failure(&ctx.resource, code, message);
                                    log::warn!("Media concurrent chunk0 failed: code={code}");
                                }
                                yield Err(io_err);
                                return;
                            }
                        }
                    }
                }
            }
        }

        if !prefetch_started {
            enqueue_prefetches(&mut next_start, &mut inflight);
        }

        while let Some(mut rx) = inflight.pop_front() {
            enqueue_prefetches(&mut next_start, &mut inflight);
            while let Some(item) = rx.recv().await {
                match item {
                    Ok(chunk) => yield Ok(chunk),
                    Err((code, message, io_err)) => {
                        if code != "CANCELLED" {
                            record_body_failure(&ctx.resource, code, message);
                            log::warn!("Media concurrent prefetch chunk failed: code={code}");
                        }
                        yield Err(io_err);
                        return;
                    }
                }
            }
            if rx.is_closed() && next_start <= range.end {
                enqueue_prefetches(&mut next_start, &mut inflight);
            }
        }
    };
    Body::from_stream(stream.take_until(outer_cancel.cancelled_owned()))
}

fn record_body_failure(resource: &Resource, code: &'static str, message: &'static str) {
    if resource.cancel.is_cancelled() {
        return;
    }
    let mut guard = resource.last_failure.lock().unwrap();
    *guard = Some(ProxyFailure::Error {
        code,
        message: message.into(),
        network_failure: None,
        source_http_status: None,
    });
}

pub fn provider_headers(provider: &str, url: &str, headers: &mut Headers) {
    // Auth remains account-scoped at the caller; never use a global selected-account token.
    let host = Url::parse(url)
        .ok()
        .and_then(|u| u.host_str().map(str::to_owned))
        .unwrap_or_default();
    let mut default_header = |name: &str, value: &str| {
        if !headers.keys().any(|key| key.eq_ignore_ascii_case(name)) {
            headers.insert(name.into(), value.into());
        }
    };
    if provider == "guangya" && host == "api.guangyapan.com" {
        let trace = uuid::Uuid::new_v4().simple().to_string();
        let span = uuid::Uuid::new_v4().simple().to_string();
        default_header("traceparent", &format!("00-{trace}-{}-01", &span[..16]));
    }
    if provider == "baidu" && (host.ends_with(".baidupcs.com") || host == "pan.baidu.com") {
        default_header("user-agent", "pan.baidu.com");
        default_header("referer", "https://pan.baidu.com/");
    }
    if provider == "123" {
        default_header("user-agent", "BoxPlayer/6.0");
    }
    if provider == "trakt" {
        default_header("user-agent", concat!("BoxPlayer/", env!("CARGO_PKG_VERSION")));
    }
    if matches!(provider, "aliyun" | "alipan-open")
        && (host.ends_with(".aliyundrive.com") || host.ends_with(".alipan.com"))
    {
        default_header("referer", "https://www.aliyundrive.com/");
        default_header("origin", "https://www.aliyundrive.com");
        default_header("x-canary", "client=windows,app=adrive,version=v4.12.0");
        default_header("user-agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36 Edg/121.0.0.0");
    }
}
#[cfg(test)]
#[path = "gateway_tests.rs"]
pub(crate) mod tests;
