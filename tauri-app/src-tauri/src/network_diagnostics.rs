use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet, HashMap},
    net::{Ipv4Addr, Ipv6Addr},
    sync::{Arc, Mutex},
    time::{Instant, SystemTime, UNIX_EPOCH},
};
use tauri::State;
use url::Url;
use uuid::Uuid;

const ENDPOINT: &str = "https://o4511756642484224.ingest.de.sentry.io/api/4512627456409680/envelope/?sentry_key=d194eb32d5a87ba8a0b82e1c6dde50b6&sentry_version=7";

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NetworkFailureInput {
    pub service: String,
    pub method: String,
    pub url: Option<String>,
    pub operation: Option<String>,
    pub status_code: Option<u16>,
    pub retry_status_code: Option<u16>,
    pub user_agent_retry: Option<String>,
    pub configured_user_agent_class: Option<String>,
    pub access_phase: Option<String>,
    pub content_type: Option<String>,
    pub body_bytes: Option<usize>,
    pub server_header: Option<String>,
    pub decoding_kind: Option<String>,
    pub coding_path: Option<String>,
    pub expected_type: Option<String>,
    pub actual_type: Option<String>,
    #[serde(default)]
    pub response_top_keys: Vec<String>,
    pub failed_node_shape: Option<String>,
    pub decoding_hint: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NetworkFailureReport {
    pub kind: String,
    pub title: String,
    pub metadata: BTreeMap<String, String>,
    pub fingerprint: Vec<String>,
}

#[derive(Clone, Debug, Default)]
pub struct JsonFailureSummary {
    pub decoding_kind: &'static str,
    pub actual_type: String,
    pub response_top_keys: Vec<String>,
    pub failed_node_shape: Option<String>,
    pub decoding_hint: Option<String>,
}

pub struct NetworkDiagnostics {
    diagnostics: Arc<crate::playback_diagnostics::Diagnostics>,
    version: String,
    salt: String,
    http: reqwest::Client,
    dedupe: Mutex<HashMap<String, Instant>>,
}

impl NetworkDiagnostics {
    pub fn new(
        diagnostics: Arc<crate::playback_diagnostics::Diagnostics>,
        version: String,
    ) -> Arc<Self> {
        Arc::new(Self {
            diagnostics,
            version,
            salt: Uuid::new_v4().to_string(),
            http: reqwest::Client::builder()
                .timeout(std::time::Duration::from_secs(10))
                .build()
                .unwrap_or_else(|_| reqwest::Client::new()),
            dedupe: Mutex::new(HashMap::new()),
        })
    }

    pub fn is_enabled(&self) -> bool {
        self.diagnostics.settings().enabled
    }

    pub fn clear_dedupe(&self) {
        if let Ok(mut map) = self.dedupe.lock() {
            map.clear();
        }
    }

    pub fn record(&self, input: NetworkFailureInput) {
        if !self.is_enabled() {
            self.clear_dedupe();
            return;
        }
        let Some(report) = self.make_report(input) else {
            return;
        };
        let now = Instant::now();
        let interval = match report.kind.as_str() {
            "emby_ua_whitelist_candidate" => 21_600,
            _ if report.metadata.get("feature").map(String::as_str) == Some("extras") => 3_600,
            _ => 300,
        };
        let sig = report
            .metadata
            .get("server_signature")
            .map(String::as_str)
            .unwrap_or("");
        let dedupe_key = format!("{}|{}", report.fingerprint.join("|"), sig);
        {
            let Ok(mut map) = self.dedupe.lock() else {
                return;
            };
            if map.get(&dedupe_key).is_some_and(|exp| now < *exp) {
                return;
            }
            if map.len() >= 256 {
                map.retain(|_, exp| now < *exp);
                if map.len() >= 256 {
                    if let Some(oldest) = map.iter().min_by_key(|(_, e)| *e).map(|(k, _)| k.clone()) {
                        map.remove(&oldest);
                    }
                }
            }
            map.insert(
                dedupe_key,
                now + std::time::Duration::from_secs(interval),
            );
        }
        if cfg!(debug_assertions) || cfg!(test) {
            return;
        }
        let Some(body) = envelope(&report, &self.version) else {
            return;
        };
        let http = self.http.clone();
        let diagnostics = self.diagnostics.clone();
        tauri::async_runtime::spawn(async move {
            if !diagnostics.settings().enabled {
                return;
            }
            let _ = http
                .post(ENDPOINT)
                .header("Content-Type", "application/x-sentry-envelope")
                .body(body)
                .send()
                .await;
        });
    }

    pub fn make_report(&self, input: NetworkFailureInput) -> Option<NetworkFailureReport> {
        let service_lower = input.service.trim().to_ascii_lowercase();
        let is_emby = service_lower == "emby";
        let is_media_server = matches!(service_lower.as_str(), "emby" | "jellyfin" | "plex");
        let parsed_url = input.url.as_deref().and_then(|u| Url::parse(u).ok());
        let route = redacted_route(parsed_url.as_ref());
        if route.contains("/images/")
            || input
                .content_type
                .as_deref()
                .is_some_and(|c| c.to_ascii_lowercase().starts_with("image/"))
            || input.operation.as_deref() == Some("Image")
        {
            return None;
        }
        if let Some(url) = parsed_url.as_ref() {
            if let Some(ext) = url.path().rsplit('.').next() {
                if matches!(
                    ext.to_ascii_lowercase().as_str(),
                    "png" | "jpg" | "jpeg" | "gif" | "webp" | "svg" | "ico" | "avif"
                ) {
                    return None;
                }
            }
        }

        let status = input.status_code.unwrap_or(0);
        let is_recovered_ua = is_emby && input.user_agent_retry.as_deref() == Some("recovered");
        let kind = if is_recovered_ua {
            "emby_ua_whitelist_candidate"
        } else if is_emby && matches!(status, 403 | 418 | 451) {
            "emby_access_denied"
        } else if ((200..300).contains(&status) || status == 0) && input.decoding_kind.is_some() {
            "response_decode"
        } else {
            return None;
        };

        let service = safe_identifier(&service_lower, "unknown");
        let operation = input
            .operation
            .as_deref()
            .map(|o| safe_identifier(o, "request"))
            .unwrap_or_else(|| route.clone());
        let mut metadata = BTreeMap::new();
        metadata.insert("service".into(), service.clone());
        metadata.insert("method".into(), safe_identifier(&input.method, "GET"));
        metadata.insert("operation".into(), operation.clone());
        metadata.insert("route".into(), route);
        if status != 0 {
            metadata.insert("status_code".into(), status.to_string());
        }
        if let Some(retry_status) = input.retry_status_code {
            metadata.insert("retry_status_code".into(), retry_status.to_string());
        }
        let query_keys = safe_query_keys(parsed_url.as_ref());
        if !query_keys.is_empty() {
            metadata.insert("query_keys".into(), query_keys.join(","));
        }
        if let Some(header) = input.server_header.as_deref().filter(|s| !s.is_empty()) {
            metadata.insert("server_header".into(), header.chars().take(160).collect());
        }
        if kind == "emby_ua_whitelist_candidate" {
            metadata.insert("possible_cause".into(), "emby_requires_senplayer_ua".into());
            metadata.insert("user_agent_retry".into(), "recovered".into());
            metadata.insert("retry_user_agent_class".into(), "senplayer".into());
        } else if kind == "emby_access_denied" {
            metadata.insert("possible_cause".into(), "user_agent_or_access_policy".into());
            if let Some(retry) = input.user_agent_retry.as_deref() {
                metadata.insert("user_agent_retry".into(), safe_identifier(retry, "unknown"));
                if retry == "failed" {
                    metadata.insert("retry_user_agent_class".into(), "senplayer".into());
                }
            }
        }
        if is_emby {
            if let Some(agent) = input.configured_user_agent_class.as_deref() {
                if matches!(agent, "system" | "senplayer" | "boxplayer" | "custom") {
                    metadata.insert("configured_user_agent_class".into(), agent.into());
                }
            }
            let phase = match operation.as_str() {
                "AuthenticateUserByName" => "login",
                "Playback" => "playback",
                _ => input.access_phase.as_deref().unwrap_or("api"),
            };
            metadata.insert("access_phase".into(), safe_identifier(phase, "api"));
        }

        let endpoint = classify_media_server_endpoint(parsed_url.as_ref(), is_media_server);
        if is_media_server {
            metadata.insert("server_host_kind".into(), endpoint.kind.clone());
            if let Some(host) = endpoint.host.as_ref() {
                metadata.insert("server_host".into(), host.clone());
            }
            if let Some(port) = endpoint.port {
                metadata.insert("server_port".into(), port.to_string());
            }
        }
        if let Some(url) = parsed_url.as_ref() {
            if let Some(host) = url.host_str() {
                let port = url.port_or_known_default().unwrap_or(80);
                let raw = format!("{}{}://{}:{}", self.salt, url.scheme(), host.to_ascii_lowercase(), port);
                let hash = Sha256::digest(raw.as_bytes());
                let hex = hash.iter().take(6).map(|b| format!("{b:02x}")).collect::<String>();
                metadata.insert("server_signature".into(), hex);
            }
        }
        if let Some(bytes) = input.body_bytes {
            metadata.insert("response_bytes".into(), bytes.to_string());
        }
        if let Some(ct) = input.content_type.as_deref() {
            let clean = ct.split(';').next().unwrap_or("").trim().to_ascii_lowercase();
            if !clean.is_empty() && clean.len() <= 100 && clean.contains('/') {
                metadata.insert("content_type".into(), clean);
            }
        }
        if kind == "response_decode" {
            let decoding_kind = input
                .decoding_kind
                .as_deref()
                .map(|k| safe_identifier(k, "response_shape"))
                .unwrap_or_else(|| "response_shape".into());
            let coding_path = input
                .coding_path
                .as_deref()
                .filter(|p| !p.is_empty())
                .map(|p| {
                    p.split('.')
                        .take(16)
                        .map(|seg| if seg == "$" { "$".into() } else { safe_identifier(seg, ":key") })
                        .collect::<Vec<_>>()
                        .join(".")
                })
                .unwrap_or_else(|| "$".into());
            metadata.insert("decoding_kind".into(), decoding_kind.clone());
            metadata.insert("coding_path".into(), coding_path.clone());
            metadata.insert(
                "expected_type".into(),
                input
                    .expected_type
                    .as_deref()
                    .unwrap_or("unknown")
                    .chars()
                    .take(100)
                    .collect(),
            );
            metadata.insert(
                "actual_type".into(),
                input
                    .actual_type
                    .as_deref()
                    .unwrap_or(if input.body_bytes == Some(0) { "empty" } else { "unknown" })
                    .chars()
                    .take(64)
                    .collect(),
            );
            if !input.response_top_keys.is_empty() {
                let top = input
                    .response_top_keys
                    .iter()
                    .take(20)
                    .map(|k| safe_schema_key(k))
                    .collect::<Vec<_>>()
                    .join(",");
                metadata.insert("response_top_keys".into(), top);
            }
            if let Some(shape) = input.failed_node_shape.as_deref().filter(|s| !s.is_empty()) {
                metadata.insert("failed_node_shape".into(), shape.chars().take(240).collect());
            }
            if let Some(hint) = input.decoding_hint.as_deref().filter(|s| !s.is_empty()) {
                metadata.insert("decoding_hint".into(), hint.chars().take(120).collect());
            }
        }

        let host_bucket = endpoint.host.unwrap_or(endpoint.kind);
        let (fingerprint, title) = match kind {
            "emby_ua_whitelist_candidate" => (
                vec!["boxplayer-emby-ua-candidate".into(), host_bucket.clone()],
                format!("Emby UA recovered (senplayer): {host_bucket} [{operation}]"),
            ),
            "emby_access_denied" => {
                let phase = metadata.get("access_phase").cloned().unwrap_or_else(|| "api".into());
                (
                    vec!["boxplayer-emby-access-denied".into(), host_bucket.clone(), phase, status.to_string()],
                    format!("Emby access denied ({status}, {host_bucket}): {operation}"),
                )
            }
            "response_decode" => {
                let dk = metadata.get("decoding_kind").cloned().unwrap_or_default();
                let cp = metadata.get("coding_path").cloned().unwrap_or_default();
                let hint = metadata.get("decoding_hint").cloned().unwrap_or_default();
                (
                    vec!["boxplayer-decode".into(), service.clone(), operation.clone(), dk.clone(), cp.clone(), hint],
                    format!("Decode failed ({service} {operation}): {dk} at {cp}"),
                )
            }
            _ => unreachable!(),
        };

        Some(NetworkFailureReport {
            kind: kind.into(),
            title,
            metadata,
            fingerprint,
        })
    }
}

pub fn extract_server_header(headers: &BTreeMap<String, String>) -> Option<String> {
    let mut parts = Vec::new();
    for (k, v) in headers {
        let lower = k.to_ascii_lowercase();
        let trimmed = v.trim();
        if trimmed.is_empty() {
            continue;
        }
        let clipped: String = trimmed.chars().take(64).collect();
        match lower.as_str() {
            "server" => parts.push(format!("server={clipped}")),
            "x-application" => parts.push(format!("app={clipped}")),
            "cf-mitigated" => parts.push(format!("cf={clipped}")),
            "cf-ray" => parts.push("cf=ray".into()),
            _ => {}
        }
    }
    (!parts.is_empty()).then(|| parts.join("; "))
}

pub fn extract_server_header_map(headers: &reqwest::header::HeaderMap) -> Option<String> {
    let mut map = BTreeMap::new();
    for name in ["server", "x-application", "cf-mitigated", "cf-ray"] {
        if let Some(val) = headers.get(name).and_then(|v| v.to_str().ok()) {
            map.insert(name.into(), val.into());
        }
    }
    extract_server_header(&map)
}

pub fn summarize_json_failure(bytes: &[u8]) -> JsonFailureSummary {
    let bytes = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(bytes);
    if bytes.is_empty() {
        return JsonFailureSummary {
            decoding_kind: "unexpected_format",
            actual_type: "empty".into(),
            response_top_keys: vec![],
            failed_node_shape: Some("<empty>".into()),
            decoding_hint: Some("empty_body".into()),
        };
    }
    let prefix = String::from_utf8_lossy(&bytes[..bytes.len().min(512)]);
    let trimmed = prefix.trim();
    let lower = trimmed.to_ascii_lowercase();
    if lower.starts_with("<!doctype")
        || lower.starts_with("<html")
        || lower.starts_with("<head")
        || lower.starts_with("<body")
    {
        let cf = lower.contains("just a moment")
            || lower.contains("cloudflare")
            || lower.contains("cf-chl");
        return JsonFailureSummary {
            decoding_kind: "unexpected_format",
            actual_type: "html".into(),
            response_top_keys: vec![],
            failed_node_shape: Some("<html>".into()),
            decoding_hint: Some(if cf { "cloudflare_html_challenge" } else { "html_body" }.into()),
        };
    }
    if lower.starts_with("<?xml") || lower.starts_with('<') {
        return JsonFailureSummary {
            decoding_kind: "unexpected_format",
            actual_type: "xml".into(),
            response_top_keys: vec![],
            failed_node_shape: Some("<xml>".into()),
            decoding_hint: Some("xml_or_markup_body".into()),
        };
    }
    match serde_json::from_slice::<Value>(bytes) {
        Ok(root) => {
            let top_keys = match &root {
                Value::Object(map) => map.keys().take(20).map(|k| safe_schema_key(k)).collect(),
                Value::Array(arr) => vec![format!("$array(len={})", arr.len())],
                _ => vec![],
            };
            JsonFailureSummary {
                decoding_kind: "response_shape",
                actual_type: json_type_name(&root).into(),
                response_top_keys: top_keys,
                failed_node_shape: Some(describe_value(&root, 0)),
                decoding_hint: None,
            }
        }
        Err(_) => {
            let start = match trimmed.chars().next() {
                Some('{') => "brace",
                Some('[') => "bracket",
                Some('"') => "quote",
                Some(c) if c.is_ascii_digit() => "digit",
                Some(c) if c.is_alphabetic() => "alpha",
                _ => "other",
            };
            JsonFailureSummary {
                decoding_kind: "data_corrupted",
                actual_type: "non_json".into(),
                response_top_keys: vec![],
                failed_node_shape: Some(format!("non_json(bytes={},start={start})", bytes.len())),
                decoding_hint: Some("invalid_json_syntax".into()),
            }
        }
    }
}

fn json_type_name(value: &Value) -> &'static str {
    match value {
        Value::Null => "null",
        Value::Bool(_) => "bool",
        Value::Number(n) if n.is_i64() || n.is_u64() => "int",
        Value::Number(_) => "double",
        Value::String(_) => "string",
        Value::Array(_) => "array",
        Value::Object(_) => "object",
    }
}

fn describe_value(value: &Value, depth: usize) -> String {
    match value {
        Value::Null => "null".into(),
        Value::Bool(_) => "bool".into(),
        Value::Number(n) => {
            if n.is_i64() || n.is_u64() { "int".into() } else { "double".into() }
        }
        Value::String(s) => {
            if s.is_empty() {
                "string(empty)".into()
            } else if s.chars().all(|c| c.is_ascii_digit()) {
                format!("string(digits:{})", s.len())
            } else {
                format!("string(len:{})", s.len())
            }
        }
        Value::Array(arr) => {
            if depth >= 1 || arr.is_empty() {
                format!("array(len:{})", arr.len())
            } else {
                format!("array(len:{},first:{})", arr.len(), describe_value(&arr[0], depth + 1))
            }
        }
        Value::Object(map) => {
            if depth >= 1 {
                return format!("object(keys:{})", map.len());
            }
            let fields = map
                .iter()
                .take(12)
                .map(|(k, v)| format!("{}:{}", safe_schema_key(k), describe_value(v, depth + 1)))
                .collect::<Vec<_>>();
            format!("{{{}}}", fields.join(","))
        }
    }
}

struct EndpointInfo {
    host: Option<String>,
    kind: String,
    port: Option<u16>,
}

fn classify_media_server_endpoint(url: Option<&Url>, include_domain: bool) -> EndpointInfo {
    let Some(url) = url.filter(|_| include_domain) else {
        return EndpointInfo { host: None, kind: "redacted".into(), port: None };
    };
    let Some(raw_host) = url.host_str().map(|h| h.trim().to_ascii_lowercase()).filter(|h| !h.is_empty()) else {
        return EndpointInfo { host: None, kind: "redacted".into(), port: None };
    };
    let host = raw_host.trim_matches(|c| c == '[' || c == ']').to_string();
    let port = url.port_or_known_default();
    if let Ok(ip) = host.parse::<Ipv4Addr>() {
        let kind = if ip.is_private() || ip.is_loopback() || ip.is_link_local() {
            "lan"
        } else {
            "public_ip"
        };
        return EndpointInfo { host: None, kind: kind.into(), port };
    }
    if let Ok(ip) = host.parse::<Ipv6Addr>() {
        let kind = if ip.is_loopback() { "lan" } else { "public_ip" };
        return EndpointInfo { host: None, kind: kind.into(), port };
    }
    if host == "localhost"
        || host.ends_with(".local")
        || host.ends_with(".lan")
        || host.ends_with(".home")
        || host.ends_with(".internal")
        || !host.contains('.')
    {
        return EndpointInfo { host: None, kind: "lan".into(), port };
    }
    EndpointInfo { host: Some(host), kind: "domain".into(), port }
}

fn safe_schema_key(key: &str) -> String {
    if key.len() >= 24 && key.chars().all(|c| c.is_ascii_hexdigit() || c == '-') {
        return ":id".into();
    }
    safe_identifier(key, ":key")
}

fn safe_identifier(value: &str, fallback: &str) -> String {
    let mut chars = value.chars();
    let valid_first = chars.next().is_some_and(|c| c.is_ascii_alphabetic() || c == '_');
    let valid_rest = chars.all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | '-'));
    if value.len() <= 80 && valid_first && valid_rest {
        value.to_string()
    } else {
        fallback.into()
    }
}

fn safe_query_keys(url: Option<&Url>) -> Vec<String> {
    let Some(url) = url else { return vec![] };
    let mut keys = BTreeSet::new();
    for (k, _) in url.query_pairs() {
        let lower = k.to_ascii_lowercase();
        if matches!(
            lower.as_str(),
            "api_key" | "token" | "access_token" | "x-emby-token" | "x-plex-token" | "password" | "pw" | "sign" | "sig"
        ) {
            continue;
        }
        let clean = safe_identifier(&k, "");
        if !clean.is_empty() {
            keys.insert(clean);
        }
    }
    keys.into_iter().take(12).collect()
}

fn redacted_route(url: Option<&Url>) -> String {
    let Some(url) = url else { return "/".into() };
    let segments = url
        .path()
        .split('/')
        .filter(|s| !s.is_empty())
        .take(16)
        .map(|seg| {
            let lower = seg.to_ascii_lowercase();
            if matches!(
                lower.as_str(),
                "api" | "v1" | "v2" | "v3" | "emby" | "users" | "items" | "system" | "info"
                    | "public" | "authenticatebyname" | "authenticatewithquickconnect" | "sessions"
                    | "playbackinfo" | "images" | "library" | "sections" | "search" | "views"
                    | "latest" | "resume" | "nextup" | "playlists" | "playing" | "progress" | "stopped"
                    | "videos" | "stream" | "live" | "persons" | "genres" | "studios"
            ) {
                lower
            } else {
                ":id".into()
            }
        })
        .collect::<Vec<_>>();
    format!("/{}", segments.join("/"))
}

fn envelope(report: &NetworkFailureReport, version: &str) -> Option<String> {
    let id = Uuid::new_v4().simple().to_string();
    let now_sec = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs_f64();
    let device = match std::env::consts::OS {
        "macos" => "tauri_macos",
        "windows" => "tauri_windows",
        _ => "tauri_linux",
    };
    let mut tags = serde_json::Map::new();
    tags.insert("network.failure_kind".into(), json!(report.kind));
    for (tag_key, meta_key) in [
        ("network.service", "service"),
        ("network.operation", "operation"),
        ("network.status_code", "status_code"),
        ("emby.ua_retry", "user_agent_retry"),
        ("decode.kind", "decoding_kind"),
        ("decode.coding_path", "coding_path"),
    ] {
        if let Some(v) = report.metadata.get(meta_key) {
            tags.insert(tag_key.into(), json!(v));
        }
    }
    if let Some(host) = report
        .metadata
        .get("server_host")
        .or_else(|| report.metadata.get("server_host_kind"))
    {
        tags.insert("emby.server".into(), json!(host));
    }
    if let Some(sh) = report.metadata.get("server_header") {
        tags.insert("server.header".into(), json!(sh.chars().take(64).collect::<String>()));
    }

    let payload = json!({
        "event_id": id,
        "platform": "other",
        "logger": "network",
        "environment": "production",
        "timestamp": now_sec,
        "level": if report.kind == "emby_ua_whitelist_candidate" { "warning" } else { "error" },
        "release": format!("boxplayer-{device}@{version}"),
        "message": report.title,
        "fingerprint": report.fingerprint,
        "tags": tags,
        "contexts": { "network_failure": report.metadata },
    });
    Some(format!(
        "{}\n{}\n{}\n",
        json!({"event_id": id}),
        json!({"type": "event"}),
        payload
    ))
}

#[tauri::command]
pub fn report_network_diagnostic(
    reporter: State<'_, Arc<NetworkDiagnostics>>,
    input: NetworkFailureInput,
) {
    reporter.record(input);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn reporter() -> Arc<NetworkDiagnostics> {
        let dir = tempfile::tempdir().unwrap();
        let diag = crate::playback_diagnostics::Diagnostics::open(
            dir.path().join("diag.json"),
            "6.0.6".into(),
        );
        NetworkDiagnostics::new(diag, "6.0.6".into())
    }

    #[test]
    fn emby_login_reports_phase_without_exposing_header_values() {
        let reporter = reporter();
        for class in ["custom", "private-agent/1"] {
            let report = reporter.make_report(NetworkFailureInput {
                service: "emby".into(),
                operation: Some("AuthenticateUserByName".into()),
                access_phase: Some("api".into()),
                configured_user_agent_class: Some(class.into()),
                status_code: Some(403),
                ..Default::default()
            }).unwrap();
            assert_eq!(report.metadata["access_phase"], "login");
            assert_eq!(report.metadata.contains_key("configured_user_agent_class"), class == "custom");
            assert!(!report.metadata.contains_key("user_agent_retry"));
        }
    }

    #[test]
    fn reports_recovered_403_and_masks_lan_hosts() {
        let r = reporter();
        let pub_rep = r
            .make_report(NetworkFailureInput {
                service: "emby".into(),
                method: "GET".into(),
                url: Some("https://emby.example.com:8920/emby/Users/u1/Items?api_key=secret&ParentId=1".into()),
                operation: Some("GetItems".into()),
                status_code: Some(403),
                retry_status_code: Some(200),
                user_agent_retry: Some("recovered".into()),
                configured_user_agent_class: Some("boxplayer".into()),
                server_header: Some("server=cloudflare".into()),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(pub_rep.kind, "emby_ua_whitelist_candidate");
        assert_eq!(pub_rep.metadata.get("server_host").unwrap(), "emby.example.com");
        assert_eq!(pub_rep.metadata.get("query_keys").unwrap(), "ParentId");
        assert!(!format!("{:?}", pub_rep.metadata).contains("secret"));

        let lan_rep = r
            .make_report(NetworkFailureInput {
                service: "emby".into(),
                method: "GET".into(),
                url: Some("http://192.168.1.50:8096/emby/Videos/1/stream".into()),
                operation: Some("Playback".into()),
                status_code: Some(403),
                access_phase: Some("playback".into()),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(lan_rep.kind, "emby_access_denied");
        assert_eq!(lan_rep.metadata.get("server_host_kind").unwrap(), "lan");
        assert!(!lan_rep.metadata.contains_key("server_host"));
    }

    #[test]
    fn summarizes_json_decode_failure_without_raw_values() {
        let summary = summarize_json_failure(br#"{"Items":[{"Name":"secret-title","RunTimeTicks":"123456"}]}"#);
        assert_eq!(summary.response_top_keys, vec!["Items"]);
        let shape = summary.failed_node_shape.unwrap();
        assert!(shape.contains("Items:array(len:1"));
        assert!(!shape.contains("secret-title"));
        assert!(!shape.contains("123456"));
    }
}
