use super::{
    subtitle_container::{
        self, is_bitmap_subtitle_codec, strip_ass_markup, strip_srt_vtt_markup, ContainerLocation,
        ExtractedCue,
    },
    PlaybackTarget,
};
use crate::{
    accounts::Account,
    commands::Backend,
    gateway::ResolvedMedia,
    settings::AppError,
    storage::{CachedSubtitleTranslation, Library},
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    future::Future,
    io::Read,
    path::{Path, PathBuf},
    pin::Pin,
    sync::Arc,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, State, WebviewWindow};
use tokio_util::sync::CancellationToken;

const DEFAULT_CLOUD_AI_BASE_URL: &str = "https://api.boxplayer.cc";
const DEFAULT_CLOUD_AI_MODEL: &str = "deepseek/deepseek-v4-pro";
const MAX_SUBTITLE_BYTES: usize = 16 * 1024 * 1024;
const BATCH_MAX_CUES: usize = 25;
const BATCH_MAX_CHARS: usize = 3500;
const CONTEXT_CUE_COUNT: usize = 3;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SubtitleTranslationMode {
    #[default]
    Bilingual,
    TranslatedOnly,
    OriginalOnly,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SubtitleCue {
    pub index: usize,
    pub start_ms: u64,
    pub end_ms: u64,
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub translated: Option<String>,
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SubtitleTranslationState {
    pub status: String,
    pub mode: SubtitleTranslationMode,
    pub source_lang: Option<String>,
    pub target_lang: Option<String>,
    pub completed_cues: usize,
    pub total_cues: usize,
    pub cached: bool,
    pub pro_required: bool,
    pub bilingual_track_id: Option<i64>,
    pub translated_track_id: Option<i64>,
    pub original_track_id: Option<i64>,
    pub source_track_id: Option<i64>,
    pub error: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SubtitleTranslationResult {
    pub status: String,
    pub reason: Option<String>,
    pub mode: SubtitleTranslationMode,
    pub source_lang: String,
    pub target_lang: String,
    pub cue_count: usize,
    pub cached: bool,
    pub bilingual_track_id: Option<i64>,
    pub translated_track_id: Option<i64>,
    pub original_track_id: Option<i64>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SubtitleAiStatus {
    pub signed_in: bool,
    pub is_pro: bool,
    pub provider_mode: String,
}

#[derive(Clone, Debug)]
pub(crate) struct CapturedSubtitleTrack {
    pub track_id: i64,
    pub codec: String,
    pub language: String,
    #[allow(dead_code)]
    pub title: String,
    pub external: bool,
    pub external_filename: Option<String>,
    pub src_id: Option<i64>,
    pub sub_ordinal: usize,
    pub media_url: Option<String>,
    pub sidecar_media: Option<ResolvedMedia>,
}

#[derive(Clone, Debug)]
pub(crate) enum SubtitleSourceOrigin {
    LocalFile(PathBuf),
    NetworkShare { account_id: String, file_id: String },
    HttpUrl(String),
    EmbeddedContainer { location: ContainerLocation, src_id: Option<i64>, sub_ordinal: usize },
}

fn error(code: &'static str, message: impl Into<String>, retryable: bool) -> AppError {
    AppError::new(code, message, retryable)
}

fn authorize_player(window: &WebviewWindow) -> Result<(), AppError> {
    if window.label() == "player" {
        Ok(())
    } else {
        Err(error("PLAYER_WINDOW", "仅播放器窗口可使用 AI 字幕翻译", false))
    }
}

// ---------------------------------------------------------------------------
// Pro Entitlement Gate & Routing
// ---------------------------------------------------------------------------

#[derive(Clone)]
pub(crate) struct AuthorizedCloudAccount {
    #[allow(dead_code)]
    pub account: Account,
    pub authorization_header: String,
}

pub(crate) trait ProEntitlementChecker: Send + Sync {
    fn verify<'a>(
        &'a self,
        backend: &'a Backend,
        preferred_account_id: Option<&'a str>,
    ) -> Pin<Box<dyn Future<Output = Result<AuthorizedCloudAccount, AppError>> + Send + 'a>>;
}

pub(crate) struct LiveProEntitlementChecker;

impl ProEntitlementChecker for LiveProEntitlementChecker {
    fn verify<'a>(
        &'a self,
        backend: &'a Backend,
        preferred_account_id: Option<&'a str>,
    ) -> Pin<Box<dyn Future<Output = Result<AuthorizedCloudAccount, AppError>> + Send + 'a>> {
        Box::pin(async move {
            let accounts = backend.accounts.list()?;
            let boxplayer_accounts: Vec<Account> = accounts
                .into_iter()
                .filter(|a| a.provider_id == "boxplayer")
                .collect();
            let selected = if let Some(id) = preferred_account_id.filter(|s| !s.is_empty()) {
                boxplayer_accounts
                    .into_iter()
                    .find(|a| a.id == id)
                    .ok_or_else(|| {
                        error(
                            "PRO_REQUIRED",
                            "AI 字幕翻译为 BoxPlayer Pro 专属功能，请先登录 BoxPlayer 账号",
                            false,
                        )
                    })?
            } else {
                let site = crate::provider_config::site_url().ok();
                let by_site = site.as_deref().and_then(|s| {
                    boxplayer_accounts
                        .iter()
                        .find(|a| a.base_url == s)
                        .cloned()
                });
                by_site
                    .or_else(|| boxplayer_accounts.into_iter().next())
                    .ok_or_else(|| {
                        error(
                            "PRO_REQUIRED",
                            "AI 字幕翻译为 BoxPlayer Pro 专属功能，请先登录 BoxPlayer 账号",
                            false,
                        )
                    })?
            };
            verify_account_pro(backend, selected).await
        })
    }
}

async fn verify_account_pro(
    backend: &Backend,
    selected: Account,
) -> Result<AuthorizedCloudAccount, AppError> {
    let _refresh = backend.token_refresh.lock().await;
    let subscription =
        crate::boxplayer_account::subscription(&backend.gateway, &backend.accounts, &selected.id)
            .await
            .map_err(|cause| {
                if cause.message.contains("登录") {
                    error(
                        "PRO_REQUIRED",
                        "BoxPlayer 登录已失效，请重新登录 Pro 账号以使用 AI 字幕翻译",
                        false,
                    )
                } else {
                    cause
                }
            })?;
    if !subscription.allows_cloud_ai() {
        return Err(error(
            "PRO_REQUIRED",
            "AI 字幕翻译为 BoxPlayer Pro 专属功能，请升级 Pro 后使用",
            false,
        ));
    }
    let credentials = backend.accounts.credentials(&selected.id)?;
    let auth = credentials
        .headers
        .into_iter()
        .find(|(k, _)| k.eq_ignore_ascii_case("authorization"))
        .map(|(_, v)| v)
        .ok_or_else(|| {
            error(
                "PRO_REQUIRED",
                "BoxPlayer 登录凭据已失效，请重新登录",
                false,
            )
        })?;
    Ok(AuthorizedCloudAccount {
        account: selected,
        authorization_header: auth,
    })
}

#[derive(Clone, Debug)]
pub(crate) enum AiRoute {
    BoxPlayerCloud {
        base_url: String,
        authorization_header: String,
        model: String,
    },
    CustomByok {
        provider_name: String,
        model: String,
    },
}

pub(crate) fn resolve_ai_route(
    config: &Value,
    authorized: &AuthorizedCloudAccount,
    cloud_base_url: &str,
) -> AiRoute {
    let provider = config["settings"]["apiAIModelProvider"]
        .as_str()
        .unwrap_or("")
        .trim();
    if !provider.is_empty()
        && provider != "boxplayer-cloud"
        && crate::ai_gateway::selected(config).is_ok()
    {
        let model = crate::ai_gateway::selected(config)
            .ok()
            .and_then(|p| p["modelId"].as_str().map(str::to_owned))
            .unwrap_or_default();
        return AiRoute::CustomByok {
            provider_name: provider.to_string(),
            model,
        };
    }
    let model = config["settings"]["apiAIModelId"]
        .as_str()
        .filter(|s| !s.is_empty())
        .unwrap_or(DEFAULT_CLOUD_AI_MODEL)
        .to_string();
    AiRoute::BoxPlayerCloud {
        base_url: cloud_base_url.trim_end_matches('/').to_string(),
        authorization_header: authorized.authorization_header.clone(),
        model,
    }
}

// ---------------------------------------------------------------------------
// Cloud AI / SSE + JSON Completion & Retry / Quota Mapping
// ---------------------------------------------------------------------------

pub(crate) fn map_cloud_ai_error(raw: &str, status: Option<u16>) -> String {
    let table: &[(&str, &str)] = &[
        ("missing_auth_token", "请先登录 BoxPlayer 账号"),
        ("invalid_auth_token", "登录已过期，请重新登录"),
        ("daily_request_quota_exceeded", "今日 AI 请求次数已用完"),
        ("daily_char_quota_exceeded", "今日 AI 字符额度已用完"),
        ("monthly_request_quota_exceeded", "本月 AI 请求次数已用完"),
        ("monthly_char_quota_exceeded", "本月 AI 字符额度已用完"),
        (
            "monthly_ai_credit_quota_exceeded",
            "本月内置 AI 额度已用完。你可以等待下月重置，或在设置中改用自己的 AI API Key。",
        ),
        (
            "ai_provider_quota_exceeded",
            "Cloudflare Unified Billing 余额不足，请先充值后再试",
        ),
        ("ai_upstream_timeout", "AI 翻译服务超时，请稍后重试"),
        ("input_too_large", "字幕单批输入过长"),
        ("text_too_large", "字幕文本过长"),
    ];
    for (needle, msg) in table {
        if raw.contains(needle) {
            return (*msg).to_string();
        }
    }
    match status {
        Some(401) => "BoxPlayer 登录已失效，请重新登录".to_string(),
        Some(403) => "当前账号不可使用内置 AI（需要有效的 BoxPlayer Pro）".to_string(),
        Some(429) => {
            "本月内置 AI 额度已用完。你可以等待下月重置，或在设置中改用自己的 AI API Key。"
                .to_string()
        }
        Some(s) if s >= 500 => "内置 AI 模型服务执行失败，请稍后重试".to_string(),
        _ if raw.trim().is_empty() => "AI 翻译请求失败，请稍后重试".to_string(),
        _ => raw.trim().chars().take(240).collect(),
    }
}

pub(crate) fn extract_completion_text(body: &str) -> Result<String, AppError> {
    let trimmed = body.trim();
    if trimmed.is_empty() {
        return Err(error("AI_EMPTY", "AI 没有返回翻译内容", true));
    }
    // Check SSE stream format first if lines start with `data:` or `event:`
    let is_sse = trimmed
        .lines()
        .any(|line| line.trim_start().starts_with("data:"));
    if is_sse {
        let mut combined = String::new();
        for line in trimmed.lines() {
            let line = line.trim();
            let Some(payload) = line.strip_prefix("data:") else {
                continue;
            };
            let payload = payload.trim();
            if payload.is_empty() || payload == "[DONE]" {
                continue;
            }
            if let Ok(val) = serde_json::from_str::<Value>(payload) {
                if let Some(err_msg) = val["error"]["message"]
                    .as_str()
                    .or_else(|| val["error"].as_str())
                {
                    return Err(error("AI_ERROR", map_cloud_ai_error(err_msg, None), true));
                }
                if let Some(delta) = val["choices"][0]["delta"]["content"]
                    .as_str()
                    .or_else(|| val["choices"][0]["message"]["content"].as_str())
                    .or_else(|| val["choices"][0]["text"].as_str())
                    .or_else(|| val["response"].as_str())
                    .or_else(|| val["text"].as_str())
                {
                    combined.push_str(delta);
                }
            }
        }
        if !combined.trim().is_empty() {
            return Ok(combined);
        }
    }

    let val: Value = serde_json::from_str(trimmed)
        .map_err(|_| error("AI_PARSE", "AI 返回格式无效", true))?;
    if let Some(err_msg) = val["error"]["message"]
        .as_str()
        .or_else(|| val["error"].as_str())
    {
        return Err(error("AI_ERROR", map_cloud_ai_error(err_msg, None), true));
    }
    if let Some(text) = val["choices"][0]["message"]["content"]
        .as_str()
        .or_else(|| val["choices"][0]["text"].as_str())
        .or_else(|| val["response"].as_str())
        .or_else(|| val["text"].as_str())
    {
        return Ok(text.to_string());
    }
    if let Some(parts) = val["choices"][0]["message"]["content"].as_array() {
        let joined: String = parts
            .iter()
            .filter_map(|p| p["text"].as_str())
            .collect::<Vec<_>>()
            .join("");
        if !joined.trim().is_empty() {
            return Ok(joined);
        }
    }
    Err(error("AI_EMPTY", "AI 没有返回有效翻译文本", true))
}

async fn send_cloud_completion(
    client: &reqwest::Client,
    base_url: &str,
    auth_header: &str,
    payload: &Value,
    cancel: &CancellationToken,
) -> Result<String, AppError> {
    let url = format!("{}/v1/chat/completions", base_url.trim_end_matches('/'));
    let backoffs = [Duration::from_millis(300), Duration::from_millis(800)];
    let mut last_err: Option<AppError> = None;

    for attempt in 0..=backoffs.len() {
        if cancel.is_cancelled() {
            return Err(error("CANCELLED", "字幕翻译已取消", false));
        }
        let resp_res = tokio::select! {
            biased;
            _ = cancel.cancelled() => return Err(error("CANCELLED", "字幕翻译已取消", false)),
            r = client.post(&url).header("authorization", auth_header).json(payload).send() => r,
        };
        match resp_res {
            Ok(response) => {
                let status = response.status();
                let body = response
                    .text()
                    .await
                    .map_err(|_| error("AI_NETWORK", "读取 AI 响应失败", true))?;
                if status.is_success() {
                    return extract_completion_text(&body);
                }
                let raw_code = serde_json::from_str::<Value>(&body)
                    .ok()
                    .and_then(|v| {
                        v["error"]["message"]
                            .as_str()
                            .or_else(|| v["error"].as_str())
                            .or_else(|| v["message"].as_str())
                            .map(str::to_owned)
                    })
                    .unwrap_or(body);
                let msg = map_cloud_ai_error(&raw_code, Some(status.as_u16()));
                let code = match status.as_u16() {
                    401 => "AI_AUTH",
                    403 => {
                        if raw_code.contains("pro") || raw_code.contains("subscription") {
                            "PRO_REQUIRED"
                        } else {
                            "AI_FORBIDDEN"
                        }
                    }
                    429 => "AI_QUOTA",
                    _ => "AI_HTTP",
                };
                let retryable = status.as_u16() >= 500 || status.as_u16() == 408;
                let app_err = error(code, msg, retryable);
                if !retryable || attempt == backoffs.len() {
                    return Err(app_err);
                }
                last_err = Some(app_err);
            }
            Err(_) => {
                let app_err = error("AI_NETWORK", "AI 服务连接失败或超时", true);
                if attempt == backoffs.len() {
                    return Err(app_err);
                }
                last_err = Some(app_err);
            }
        }
        tokio::select! {
            biased;
            _ = cancel.cancelled() => return Err(error("CANCELLED", "字幕翻译已取消", false)),
            _ = tokio::time::sleep(backoffs[attempt]) => {}
        }
    }
    Err(last_err.unwrap_or_else(|| error("AI_NETWORK", "AI 翻译请求失败", true)))
}

async fn send_byok_completion(
    backend: &Backend,
    payload: &Value,
    cancel: &CancellationToken,
) -> Result<String, AppError> {
    if cancel.is_cancelled() {
        return Err(error("CANCELLED", "字幕翻译已取消", false));
    }
    let empty_headers = BTreeMap::new();
    let result = tokio::select! {
        biased;
        _ = cancel.cancelled() => return Err(error("CANCELLED", "字幕翻译已取消", false)),
        r = crate::ai_gateway::native_response(
            backend,
            "/v1/chat/completions",
            "POST",
            Some(payload.to_string()),
            &empty_headers,
        ) => r?,
    };
    let status = result["status"].as_u64().unwrap_or(500) as u16;
    let body = result["body"].as_str().unwrap_or("");
    if !(200..300).contains(&status) {
        let msg = map_cloud_ai_error(body, Some(status));
        return Err(error("AI_BYOK", msg, status >= 500));
    }
    extract_completion_text(body)
}

fn build_batch_prompt(
    batch: &[&SubtitleCue],
    context: &[&SubtitleCue],
    source_lang: &str,
    target_lang: &str,
) -> Value {
    let target_label = language_display_name(target_lang);
    let source_label = language_display_name(source_lang);
    let system = format!(
        "You are a professional subtitle translator. Translate the cues from {source_label} into {target_label} ({target_lang}).\n\
         Rules:\n\
         1. Keep translations natural, concise, and idiomatic for film/TV subtitles.\n\
         2. Context cues are provided ONLY for narrative continuity; do NOT translate or include context cues in the output.\n\
         3. Preserve line breaks (\\n) only when natural.\n\
         4. Return ONLY valid JSON with exact schema: {{\"translations\":[{{\"idx\":0,\"text\":\"...\"}}]}} matching every cue idx in \"cues\"."
    );
    let ctx_json: Vec<Value> = context
        .iter()
        .map(|c| json!({"idx": c.index, "text": c.text}))
        .collect();
    let cues_json: Vec<Value> = batch
        .iter()
        .map(|c| json!({"idx": c.index, "text": c.text}))
        .collect();
    let user = json!({
        "targetLang": target_lang,
        "context": ctx_json,
        "cues": cues_json,
    })
    .to_string();
    json!({
        "feature": "reader_translate",
        "stream": false,
        "temperature": 0.2,
        "thinking": { "type": "disabled" },
        "messages": [
            { "role": "system", "content": system },
            { "role": "user", "content": user }
        ]
    })
}

pub(crate) fn parse_translation_batch_json(
    raw: &str,
    expected_indices: &[usize],
) -> Result<std::collections::HashMap<usize, String>, AppError> {
    let mut cleaned = raw.trim();
    if let Some(stripped) = cleaned.strip_prefix("```") {
        let stripped = stripped
            .strip_prefix("json")
            .or_else(|| stripped.strip_prefix("JSON"))
            .unwrap_or(stripped)
            .trim_start_matches(['\r', '\n']);
        cleaned = stripped.rsplit_once("```").map(|(a, _)| a).unwrap_or(stripped).trim();
    }
    let parsed: Value = serde_json::from_str(cleaned).or_else(|_| {
        // Fallback: find outermost JSON object or array
        if let (Some(s), Some(e)) = (cleaned.find('{'), cleaned.rfind('}')) {
            if s < e {
                if let Ok(v) = serde_json::from_str::<Value>(&cleaned[s..=e]) {
                    return Ok(v);
                }
            }
        }
        if let (Some(s), Some(e)) = (cleaned.find('['), cleaned.rfind(']')) {
            if s < e {
                if let Ok(v) = serde_json::from_str::<Value>(&cleaned[s..=e]) {
                    return Ok(v);
                }
            }
        }
        Err(error("AI_PARSE", "AI 翻译结果不是有效 JSON", true))
    })?;

    let list = parsed
        .as_array()
        .or_else(|| parsed["translations"].as_array())
        .or_else(|| parsed["items"].as_array())
        .or_else(|| parsed["results"].as_array())
        .or_else(|| parsed["cues"].as_array())
        .ok_or_else(|| error("AI_PARSE", "AI 翻译结果缺少 translations 列表", true))?;

    let mut map = std::collections::HashMap::new();
    for (pos, item) in list.iter().enumerate() {
        let idx = item["idx"]
            .as_u64()
            .map(|n| n as usize)
            .or_else(|| expected_indices.get(pos).copied());
        let text = item["text"]
            .as_str()
            .or_else(|| item["translated"].as_str())
            .or_else(|| item["translation"].as_str());
        if let (Some(idx), Some(text)) = (idx, text) {
            if expected_indices.contains(&idx) {
                map.insert(idx, text.trim().to_string());
            }
        }
    }
    if map.is_empty() && !expected_indices.is_empty() {
        return Err(error("AI_PARSE", "AI 未返回任何匹配的字幕译文", true));
    }
    Ok(map)
}

pub(crate) async fn translate_cues_with_route(
    backend: Option<&Backend>,
    route: &AiRoute,
    cues: &mut [SubtitleCue],
    source_lang: &str,
    target_lang: &str,
    cancel: &CancellationToken,
    mut on_progress: impl FnMut(usize, usize),
) -> Result<(), AppError> {
    let total = cues.len();
    if total == 0 {
        return Ok(());
    }
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(120))
        .build()
        .map_err(|_| error("AI_NETWORK", "无法初始化 AI 请求连接", true))?;

    let mut pos = 0usize;
    while pos < total {
        if cancel.is_cancelled() {
            return Err(error("CANCELLED", "字幕翻译已取消", false));
        }
        let mut end = pos;
        let mut chars = 0usize;
        while end < total && (end - pos) < BATCH_MAX_CUES {
            let len = cues[end].text.chars().count();
            if end > pos && chars + len > BATCH_MAX_CHARS {
                break;
            }
            chars += len;
            end += 1;
        }
        let ctx_start = pos.saturating_sub(CONTEXT_CUE_COUNT);
        let context: Vec<&SubtitleCue> = cues[ctx_start..pos].iter().collect();
        let batch: Vec<&SubtitleCue> = cues[pos..end].iter().collect();
        let expected_indices: Vec<usize> = batch.iter().map(|c| c.index).collect();

        let mut payload = build_batch_prompt(&batch, &context, source_lang, target_lang);
        let raw_reply = match route {
            AiRoute::BoxPlayerCloud {
                base_url,
                authorization_header,
                model,
            } => {
                payload["model"] = json!(model);
                send_cloud_completion(&client, base_url, authorization_header, &payload, cancel).await?
            }
            AiRoute::CustomByok { model, .. } => {
                let backend = backend.ok_or_else(|| error("AI_BYOK", "BYOK 上下文不可用", false))?;
                if !model.is_empty() {
                    payload["model"] = json!(model);
                }
                send_byok_completion(backend, &payload, cancel).await?
            }
        };

        let translated_map = parse_translation_batch_json(&raw_reply, &expected_indices)?;
        for cue in &mut cues[pos..end] {
            let text = translated_map
                .get(&cue.index)
                .filter(|s| !s.is_empty())
                .cloned()
                .unwrap_or_else(|| cue.text.clone());
            cue.translated = Some(text);
        }
        pos = end;
        on_progress(pos, total);
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Subtitle Parsing, Charset Detection, Language Detection
// ---------------------------------------------------------------------------

pub(crate) fn decode_subtitle_bytes(bytes: &[u8]) -> Result<String, AppError> {
    if bytes.is_empty() {
        return Err(error("SUBTITLE_EMPTY", "字幕内容为空", false));
    }
    if bytes.len() > MAX_SUBTITLE_BYTES {
        return Err(error("SUBTITLE_LIMIT", "字幕文件超过 16MB 限制", false));
    }
    // Check UTF-16 BOMs first
    if bytes.starts_with(&[0xFF, 0xFE]) {
        let words: Vec<u16> = bytes[2..]
            .chunks_exact(2)
            .map(|c| u16::from_le_bytes([c[0], c[1]]))
            .collect();
        return String::from_utf16(&words)
            .map_err(|_| error("SUBTITLE_ENCODING", "UTF-16LE 字幕编码无效", false));
    }
    if bytes.starts_with(&[0xFE, 0xFF]) {
        let words: Vec<u16> = bytes[2..]
            .chunks_exact(2)
            .map(|c| u16::from_be_bytes([c[0], c[1]]))
            .collect();
        return String::from_utf16(&words)
            .map_err(|_| error("SUBTITLE_ENCODING", "UTF-16BE 字幕编码无效", false));
    }
    // Reject obvious binary/image payloads (many NUL bytes without UTF-16 BOM)
    if bytes.iter().take(1024).filter(|&&b| b == 0).count() > 8 {
        return Err(error(
            "IMAGE_SUBTITLE_UNSUPPORTED",
            "该字幕文件不是文本字幕，无法进行 AI 翻译",
            false,
        ));
    }
    let slice = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(bytes);
    match std::str::from_utf8(slice) {
        Ok(text) => Ok(text.to_string()),
        Err(_) => Ok(String::from_utf8_lossy(slice).into_owned()),
    }
}

fn parse_timestamp_ms(raw: &str) -> Option<u64> {
    let trimmed = raw.trim().split_whitespace().next()?;
    let parts: Vec<&str> = trimmed.split(':').collect();
    let (h, m, sec_part) = match parts.as_slice() {
        [m, s] => (0u64, m.parse::<u64>().ok()?, *s),
        [h, m, s] => (h.parse::<u64>().ok()?, m.parse::<u64>().ok()?, *s),
        _ => return None,
    };
    let (s, frac) = sec_part
        .split_once(',')
        .or_else(|| sec_part.split_once('.'))
        .unwrap_or((sec_part, "0"));
    let sec = s.parse::<u64>().ok()?;
    let ms = match frac.len() {
        0 => 0,
        1 => frac.parse::<u64>().ok()? * 100,
        2 => frac.parse::<u64>().ok()? * 10,
        _ => frac[..3].parse::<u64>().ok()?,
    };
    Some(((h * 3600 + m * 60 + sec) * 1000) + ms)
}

fn parse_srt_or_vtt(content: &str) -> Vec<SubtitleCue> {
    let normalized = content.replace("\r\n", "\n").replace('\r', "\n");
    let mut cues = Vec::new();
    for block in normalized.split("\n\n") {
        let lines: Vec<&str> = block.lines().map(str::trim_end).collect();
        let Some(arrow_pos) = lines.iter().position(|l| l.contains("-->")) else {
            continue;
        };
        let timing = lines[arrow_pos];
        let Some((left, right)) = timing.split_once("-->") else {
            continue;
        };
        let (Some(start_ms), Some(end_ms)) = (parse_timestamp_ms(left), parse_timestamp_ms(right)) else {
            continue;
        };
        let text = strip_srt_vtt_markup(&lines[arrow_pos + 1..].join("\n"));
        if text.is_empty() {
            continue;
        }
        cues.push(SubtitleCue {
            index: cues.len(),
            start_ms,
            end_ms: end_ms.max(start_ms + 250),
            text,
            translated: None,
        });
    }
    cues
}

fn parse_ass_or_ssa(content: &str) -> Vec<SubtitleCue> {
    let normalized = content.replace("\r\n", "\n").replace('\r', "\n");
    let mut in_events = false;
    let mut format_cols: Vec<String> = Vec::new();
    let mut cues = Vec::new();

    for line in normalized.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with('[') && trimmed.ends_with(']') {
            in_events = trimmed.eq_ignore_ascii_case("[Events]");
            continue;
        }
        if !in_events {
            continue;
        }
        if let Some(fmt) = trimmed
            .strip_prefix("Format:")
            .or_else(|| trimmed.strip_prefix("format:"))
        {
            format_cols = fmt.split(',').map(|c| c.trim().to_ascii_lowercase()).collect();
            continue;
        }
        let Some(rest) = trimmed
            .strip_prefix("Dialogue:")
            .or_else(|| trimmed.strip_prefix("dialogue:"))
        else {
            continue;
        };
        let col_count = if format_cols.is_empty() { 10 } else { format_cols.len() };
        let fields: Vec<&str> = rest.splitn(col_count, ',').collect();
        let start_idx = format_cols.iter().position(|c| c == "start").unwrap_or(1);
        let end_idx = format_cols.iter().position(|c| c == "end").unwrap_or(2);
        let text_idx = format_cols
            .iter()
            .position(|c| c == "text")
            .unwrap_or(col_count.saturating_sub(1));
        let (Some(s_raw), Some(e_raw), Some(t_raw)) = (
            fields.get(start_idx),
            fields.get(end_idx),
            fields.get(text_idx),
        ) else {
            continue;
        };
        let (Some(start_ms), Some(end_ms)) = (parse_timestamp_ms(s_raw), parse_timestamp_ms(e_raw)) else {
            continue;
        };
        let text = strip_ass_markup(t_raw);
        if text.is_empty() {
            continue;
        }
        cues.push(SubtitleCue {
            index: cues.len(),
            start_ms,
            end_ms: end_ms.max(start_ms + 250),
            text,
            translated: None,
        });
    }
    cues
}

pub(crate) fn parse_subtitle_cues(
    content: &str,
    hint_ext: Option<&str>,
) -> Result<Vec<SubtitleCue>, AppError> {
    let trimmed = content.trim_start_matches('\u{FEFF}').trim();
    let is_ass = hint_ext.is_some_and(|e| matches!(e.to_ascii_lowercase().as_str(), "ass" | "ssa"))
        || trimmed.contains("[Events]")
        || trimmed.contains("[Script Info]");
    let cues = if is_ass {
        parse_ass_or_ssa(trimmed)
    } else {
        parse_srt_or_vtt(trimmed)
    };
    if cues.is_empty() {
        return Err(error("SUBTITLE_EMPTY", "字幕不包含可翻译的文本对白", false));
    }
    Ok(cues)
}

pub(crate) fn from_extracted_cues(extracted: Vec<ExtractedCue>) -> Result<Vec<SubtitleCue>, AppError> {
    let cues: Vec<SubtitleCue> = extracted
        .into_iter()
        .enumerate()
        .filter(|(_, c)| !c.text.trim().is_empty())
        .map(|(index, c)| SubtitleCue {
            index,
            start_ms: c.start_ms,
            end_ms: c.end_ms,
            text: c.text,
            translated: None,
        })
        .collect();
    if cues.is_empty() {
        return Err(error("SUBTITLE_EMPTY", "内嵌字幕不包含可翻译的文本对白", false));
    }
    Ok(cues)
}

// ---------------------------------------------------------------------------
// On-device Language Detection & Normalization
// ---------------------------------------------------------------------------

pub(crate) fn normalize_lang_code(raw: &str) -> String {
    let cleaned = raw.trim().replace('_', "-").to_ascii_lowercase();
    if cleaned.is_empty() {
        return String::new();
    }
    match cleaned.as_str() {
        "zh" | "zh-cn" | "zh-sg" | "zh-hans" | "chi" | "zho" | "chs" | "sc" => "zh-Hans".into(),
        "zh-tw" | "zh-hk" | "zh-mo" | "zh-hant" | "cht" | "tc" => "zh-Hant".into(),
        "en" | "en-us" | "en-gb" | "en-au" | "eng" => "en".into(),
        "ja" | "ja-jp" | "jpn" | "jp" => "ja".into(),
        "ko" | "ko-kr" | "kor" | "kr" => "ko".into(),
        "fr" | "fr-fr" | "fr-ca" | "fra" | "fre" => "fr".into(),
        "de" | "de-de" | "de-at" | "deu" | "ger" => "de".into(),
        "es" | "es-es" | "es-mx" | "es-419" | "spa" => "es".into(),
        "pt" | "pt-br" | "pt-pt" | "por" => "pt".into(),
        "it" | "it-it" | "ita" => "it".into(),
        "ru" | "ru-ru" | "rus" => "ru".into(),
        "uk" | "uk-ua" | "ukr" => "uk".into(),
        "ar" | "ar-sa" | "ara" => "ar".into(),
        "th" | "th-th" | "tha" => "th".into(),
        "hi" | "hi-in" | "hin" => "hi".into(),
        "he" | "he-il" | "heb" => "he".into(),
        "el" | "el-gr" | "ell" | "gre" => "el".into(),
        "vi" | "vi-vn" | "vie" => "vi".into(),
        "id" | "id-id" | "ind" => "id".into(),
        "nl" | "nl-nl" | "nld" | "dut" => "nl".into(),
        "pl" | "pl-pl" | "pol" => "pl".into(),
        "tr" | "tr-tr" | "tur" => "tr".into(),
        other => other.split('-').next().unwrap_or(other).to_string(),
    }
}

pub(crate) fn language_display_name(code: &str) -> &'static str {
    match code {
        "zh-Hans" => "简体中文",
        "zh-Hant" => "繁體中文",
        "en" => "English",
        "ja" => "日本語",
        "ko" => "한국어",
        "fr" => "Français",
        "de" => "Deutsch",
        "es" => "Español",
        "pt" => "Português",
        "it" => "Italiano",
        "ru" => "Русский",
        "uk" => "Українська",
        "ar" => "العربية",
        "th" => "ไทย",
        "hi" => "हिन्दी",
        "he" => "עברית",
        "el" => "Ελληνικά",
        "vi" => "Tiếng Việt",
        "id" => "Bahasa Indonesia",
        "nl" => "Nederlands",
        "pl" => "Polski",
        "tr" => "Türkçe",
        _ => "Target Language",
    }
}

pub(crate) fn resolve_target_language(
    explicit: Option<&str>,
    subtitle_lang_pref: &str,
    metadata_lang: &str,
) -> String {
    for candidate in [
        explicit.unwrap_or(""),
        subtitle_lang_pref,
        metadata_lang,
        "zh-CN",
    ] {
        let norm = normalize_lang_code(candidate);
        if !norm.is_empty() {
            return norm;
        }
    }
    "zh-Hans".to_string()
}

fn is_clean_dialogue_sample(text: &str) -> bool {
    let trimmed = text.trim();
    if trimmed.len() < 2 {
        return false;
    }
    if (trimmed.starts_with('[') && trimmed.ends_with(']'))
        || (trimmed.starts_with('(') && trimmed.ends_with(')'))
    {
        return false;
    }
    trimmed.chars().any(|c| c.is_alphabetic())
}

pub(crate) fn detect_subtitle_language(cues: &[SubtitleCue]) -> String {
    let sample: Vec<&str> = cues
        .iter()
        .map(|c| c.text.as_str())
        .filter(|t| is_clean_dialogue_sample(t))
        .take(30)
        .collect();
    let sample_text = if sample.is_empty() {
        cues.iter().take(30).map(|c| c.text.as_str()).collect::<Vec<_>>().join(" ")
    } else {
        sample.join(" ")
    };

    let mut han = 0usize;
    let mut kana = 0usize;
    let mut hangul = 0usize;
    let mut cyrillic = 0usize;
    let mut ukrainian_clues = 0usize;
    let mut arabic = 0usize;
    let mut thai = 0usize;
    let mut devanagari = 0usize;
    let mut hebrew = 0usize;
    let mut greek = 0usize;
    let mut latin = 0usize;
    let mut simp_hits = 0usize;
    let mut trad_hits = 0usize;

    const SIMP_ONLY: &str = "这为们说时会対没来还经过车门问听书见现让给认觉话语变关东边应该点从开动发国学实际后面样爱对长张体";
    const TRAD_ONLY: &str = "這為們說時會對沒來還經過車門問聽書見現讓給認覺話語變關東邊應該點從開動發國學實際後裡麵樣愛長張體";

    for ch in sample_text.chars() {
        let cp = ch as u32;
        if (0x3040..=0x30FF).contains(&cp) || (0x31F0..=0x31FF).contains(&cp) {
            kana += 1;
        } else if (0xAC00..=0xD7AF).contains(&cp)
            || (0x1100..=0x11FF).contains(&cp)
            || (0x3130..=0x318F).contains(&cp)
        {
            hangul += 1;
        } else if (0x4E00..=0x9FFF).contains(&cp) || (0x3400..=0x4DBF).contains(&cp) {
            han += 1;
            if SIMP_ONLY.contains(ch) {
                simp_hits += 1;
            } else if TRAD_ONLY.contains(ch) {
                trad_hits += 1;
            }
        } else if (0x0400..=0x04FF).contains(&cp) {
            cyrillic += 1;
            if matches!(ch, 'і' | 'ї' | 'є' | 'ґ' | 'І' | 'Ї' | 'Є' | 'Ґ') {
                ukrainian_clues += 1;
            }
        } else if (0x0600..=0x06FF).contains(&cp) {
            arabic += 1;
        } else if (0x0E00..=0x0E7F).contains(&cp) {
            thai += 1;
        } else if (0x0900..=0x097F).contains(&cp) {
            devanagari += 1;
        } else if (0x0590..=0x05FF).contains(&cp) {
            hebrew += 1;
        } else if (0x0370..=0x03FF).contains(&cp) {
            greek += 1;
        } else if ch.is_ascii_alphabetic() || (0x00C0..=0x024F).contains(&cp) {
            latin += 1;
        }
    }

    if kana >= 3 || (kana > 0 && kana * 4 >= han) {
        return "ja".into();
    }
    if hangul >= 3 && hangul >= han {
        return "ko".into();
    }
    if han >= 4 && han >= latin {
        return if trad_hits > simp_hits {
            "zh-Hant".into()
        } else {
            "zh-Hans".into()
        };
    }
    if cyrillic >= 4 {
        return if ukrainian_clues > 0 { "uk".into() } else { "ru".into() };
    }
    if arabic >= 4 {
        return "ar".into();
    }
    if thai >= 4 {
        return "th".into();
    }
    if devanagari >= 4 {
        return "hi".into();
    }
    if hebrew >= 4 {
        return "he".into();
    }
    if greek >= 4 {
        return "el".into();
    }

    // Latin stopword + diacritic scoring
    let lower = sample_text.to_ascii_lowercase();
    let words: Vec<&str> = lower
        .split(|c: char| !c.is_alphabetic() && c != '\'')
        .filter(|w| !w.is_empty())
        .collect();
    let score = |stops: &[&str]| -> usize {
        words.iter().filter(|w| stops.contains(w)).count()
    };
    let mut best = ("en", score(&["the", "and", "is", "you", "that", "to", "of", "in", "it", "for", "we", "are", "not", "this", "have", "what"]));
    let mut es_score = score(&["el", "la", "los", "las", "de", "que", "y", "en", "un", "una", "es", "por", "con", "para", "no", "como"]);
    if sample_text.chars().any(|c| matches!(c, 'ñ' | 'Ñ' | '¿' | '¡')) {
        es_score += 3;
    }
    let mut fr_score = score(&["le", "la", "les", "de", "des", "un", "une", "est", "que", "et", "dans", "pour", "pas", "je", "nous", "vous"]);
    if sample_text.chars().any(|c| matches!(c, 'œ' | 'Œ' | 'à' | 'è' | 'ê')) {
        fr_score += 2;
    }
    let mut de_score = score(&["der", "die", "das", "und", "ist", "ein", "eine", "nicht", "ich", "du", "wir", "sie", "zu", "mit", "auf"]);
    if sample_text.chars().any(|c| matches!(c, 'ß' | 'ä' | 'ö' | 'ü' | 'Ä' | 'Ö' | 'Ü')) {
        de_score += 3;
    }
    let mut pt_score = score(&["o", "a", "os", "as", "de", "do", "da", "que", "e", "em", "um", "uma", "não", "para", "com", "você"]);
    if sample_text.chars().any(|c| matches!(c, 'ã' | 'õ' | 'Ã' | 'Õ')) {
        pt_score += 3;
    }
    let it_score = score(&["il", "lo", "la", "gli", "di", "che", "e", "in", "un", "una", "per", "non", "con", "sono", "questo"]);

    for (code, val) in [
        ("es", es_score),
        ("fr", fr_score),
        ("de", de_score),
        ("pt", pt_score),
        ("it", it_score),
    ] {
        if val > best.1 {
            best = (code, val);
        }
    }
    best.0.to_string()
}

// ---------------------------------------------------------------------------
// Dual-Style ASS Rendering & Escaping
// ---------------------------------------------------------------------------

pub(crate) fn escape_ass_text(text: &str) -> String {
    let normalized = text.replace("\r\n", "\n").replace('\r', "\n");
    let mut out = String::with_capacity(normalized.len() + 8);
    let mut chars = normalized.chars().peekable();
    while let Some(ch) = chars.next() {
        match ch {
            '\n' => out.push_str("\\N"),
            '{' => out.push('｛'),
            '}' => out.push('｝'),
            '\\' => {
                out.push('\\');
                if matches!(chars.peek(), Some('N' | 'n' | 'h')) {
                    out.push('\u{200B}');
                }
            }
            _ => out.push(ch),
        }
    }
    out
}

pub(crate) fn format_ass_timestamp(ms: u64) -> String {
    let total_cs = (ms + 5) / 10;
    let cs = total_cs % 100;
    let total_sec = total_cs / 100;
    let sec = total_sec % 60;
    let total_min = total_sec / 60;
    let min = total_min % 60;
    let hour = total_min / 60;
    format!("{hour}:{min:02}:{sec:02}.{cs:02}")
}

fn ass_header(
    font: &str,
    primary_size: u32,
    include_original_style: bool,
    translated_on_top: bool,
) -> String {
    let font_name = if font.trim().is_empty() {
        "PingFang SC"
    } else {
        font.trim()
    };
    let primary_size = primary_size.clamp(24, 120);
    let secondary_size = ((f64::from(primary_size) * 0.78).round() as u32).max(18);
    let (translated_margin_v, original_margin_v) = if translated_on_top { (42, 34) } else { (34, 42) };
    let mut out = format!(
        "[Script Info]\n\
         ScriptType: v4.00+\n\
         PlayResX: 1920\n\
         PlayResY: 1080\n\
         WrapStyle: 0\n\
         ScaledBorderAndShadow: yes\n\n\
         [V4+ Styles]\n\
         Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n\
         Style: Translated,{font_name},{primary_size},&H00FFFFFF,&H000000FF,&H00000000,&H80000000,0,0,0,0,100,100,0,0,1,2.2,1.0,2,40,40,{translated_margin_v},1\n"
    );
    if include_original_style {
        out.push_str(&format!(
            "Style: Original,{font_name},{secondary_size},&H00C8C8C8,&H000000FF,&H00000000,&H80000000,0,0,0,0,100,100,0,0,1,1.8,0.8,2,40,40,{original_margin_v},1\n"
        ));
    }
    out.push_str(
        "\n[Events]\n\
         Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n",
    );
    out
}

pub(crate) fn render_bilingual_ass(
    cues: &[SubtitleCue],
    font: &str,
    primary_size: u32,
    translated_on_top: bool,
) -> String {
    let mut out = ass_header(font, primary_size, true, translated_on_top);
    for cue in cues {
        let start = format_ass_timestamp(cue.start_ms);
        let end = format_ass_timestamp(cue.end_ms.max(cue.start_ms + 200));
        let original = escape_ass_text(&cue.text);
        let translated = escape_ass_text(cue.translated.as_deref().unwrap_or(&cue.text));
        // On Alignment=2 Layer 0, libass places the first line at bottom and stacks the second above it.
        if translated_on_top {
            if !original.is_empty() {
                out.push_str(&format!(
                    "Dialogue: 0,{start},{end},Original,,0,0,0,,{original}\n"
                ));
            }
            if !translated.is_empty() {
                out.push_str(&format!(
                    "Dialogue: 0,{start},{end},Translated,,0,0,0,,{translated}\n"
                ));
            }
        } else {
            if !translated.is_empty() {
                out.push_str(&format!(
                    "Dialogue: 0,{start},{end},Translated,,0,0,0,,{translated}\n"
                ));
            }
            if !original.is_empty() {
                out.push_str(&format!(
                    "Dialogue: 0,{start},{end},Original,,0,0,0,,{original}\n"
                ));
            }
        }
    }
    out
}

pub(crate) fn render_translated_ass(
    cues: &[SubtitleCue],
    font: &str,
    primary_size: u32,
) -> String {
    let mut out = ass_header(font, primary_size, false, true);
    for cue in cues {
        let start = format_ass_timestamp(cue.start_ms);
        let end = format_ass_timestamp(cue.end_ms.max(cue.start_ms + 200));
        let translated = escape_ass_text(cue.translated.as_deref().unwrap_or(&cue.text));
        if !translated.is_empty() {
            out.push_str(&format!(
                "Dialogue: 0,{start},{end},Translated,,0,0,0,,{translated}\n"
            ));
        }
    }
    out
}

// ---------------------------------------------------------------------------
// Hashing & SQLite Cache
// ---------------------------------------------------------------------------

pub(crate) fn subtitle_source_hash(cues: &[SubtitleCue]) -> String {
    let mut hasher = Sha256::new();
    for cue in cues {
        hasher.update(cue.start_ms.to_le_bytes());
        hasher.update(cue.end_ms.to_le_bytes());
        hasher.update(cue.text.as_bytes());
        hasher.update(b"\x00");
    }
    format!("{:x}", hasher.finalize())
}

pub(crate) fn subtitle_cache_key(source_hash: &str, target_lang: &str) -> String {
    format!("{source_hash}:{target_lang}")
}

fn load_cached_cues(
    library: &Library,
    source_hash: &str,
    target_lang: &str,
) -> Result<Option<Vec<SubtitleCue>>, AppError> {
    let key = subtitle_cache_key(source_hash, target_lang);
    let Some(entry) = library.get_subtitle_translation(&key)? else {
        return Ok(None);
    };
    let cues = serde_json::from_str::<Vec<SubtitleCue>>(&entry.cues_json).ok();
    Ok(cues)
}

fn save_cached_cues(
    library: &Library,
    source_hash: &str,
    source_lang: &str,
    target_lang: &str,
    provider: &str,
    cues: &[SubtitleCue],
) -> Result<(), AppError> {
    let key = subtitle_cache_key(source_hash, target_lang);
    let cues_json = serde_json::to_string(cues)
        .map_err(|_| error("SUBTITLE_CACHE", "字幕缓存序列化失败", false))?;
    let updated_at = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    library.save_subtitle_translation(&CachedSubtitleTranslation {
        cache_key: key,
        source_hash: source_hash.to_string(),
        target_lang: target_lang.to_string(),
        source_lang: source_lang.to_string(),
        provider: provider.to_string(),
        cues_json,
        updated_at,
    })
}

// ---------------------------------------------------------------------------
// Source Fetching (External / NetworkShare / Gateway / Embedded)
// ---------------------------------------------------------------------------

pub(crate) fn resolve_subtitle_origin(
    track: &CapturedSubtitleTrack,
) -> Result<SubtitleSourceOrigin, AppError> {
    if is_bitmap_subtitle_codec(&track.codec) {
        return Err(error(
            "IMAGE_SUBTITLE_UNSUPPORTED",
            "当前轨道为图形字幕（PGS/DVD/DVB/VobSub），暂不支持 AI 文字翻译，请选择文本字幕或加载外置字幕",
            false,
        ));
    }
    if track.external {
        if let Some(media) = &track.sidecar_media {
            if media.file_id.starts_with("network:/") && !media.account_id.is_empty() {
                return Ok(SubtitleSourceOrigin::NetworkShare {
                    account_id: media.account_id.clone(),
                    file_id: media.file_id.clone(),
                });
            }
        }
        let loc = track
            .external_filename
            .as_deref()
            .filter(|s| !s.is_empty())
            .ok_or_else(|| error("SUBTITLE_SOURCE", "无法定位外置字幕文件", false))?;
        if let Some(rest) = loc.strip_prefix("file://") {
            let path = url::Url::parse(loc)
                .ok()
                .and_then(|u| u.to_file_path().ok())
                .unwrap_or_else(|| PathBuf::from(rest));
            return Ok(SubtitleSourceOrigin::LocalFile(path));
        }
        if loc.starts_with("http://127.0.0.1:") || loc.starts_with("http://localhost:") {
            return Ok(SubtitleSourceOrigin::HttpUrl(loc.to_string()));
        }
        if loc.starts_with("http://") || loc.starts_with("https://") {
            return Ok(SubtitleSourceOrigin::HttpUrl(loc.to_string()));
        }
        return Ok(SubtitleSourceOrigin::LocalFile(PathBuf::from(loc)));
    }

    let media_url = track
        .media_url
        .as_deref()
        .filter(|s| !s.is_empty())
        .ok_or_else(|| error("SUBTITLE_SOURCE", "无法读取当前媒体路径以提取内嵌字幕", false))?;
    let location = if media_url.starts_with("http://") || media_url.starts_with("https://") {
        ContainerLocation::Http(media_url.to_string())
    } else if media_url.starts_with("file://") {
        let path = url::Url::parse(media_url)
            .ok()
            .and_then(|u| u.to_file_path().ok())
            .ok_or_else(|| error("SUBTITLE_SOURCE", "本地视频路径无效", false))?;
        ContainerLocation::Local(path)
    } else {
        ContainerLocation::Local(PathBuf::from(media_url))
    };
    Ok(SubtitleSourceOrigin::EmbeddedContainer {
        location,
        src_id: track.src_id,
        sub_ordinal: track.sub_ordinal,
    })
}

async fn load_cues_from_origin(
    backend: &Backend,
    origin: SubtitleSourceOrigin,
    hint_ext: Option<&str>,
) -> Result<Vec<SubtitleCue>, AppError> {
    match origin {
        SubtitleSourceOrigin::LocalFile(path) => {
            let ext = hint_ext.map(str::to_owned).or_else(|| {
                path.extension()
                    .and_then(|s| s.to_str())
                    .map(str::to_owned)
            });
            tauri::async_runtime::spawn_blocking(move || {
                let meta = std::fs::metadata(&path).map_err(|_| {
                    error("SUBTITLE_SOURCE", "无法访问外置字幕文件", false)
                })?;
                if !meta.is_file() || meta.len() > MAX_SUBTITLE_BYTES as u64 {
                    return Err(error("SUBTITLE_LIMIT", "字幕文件超过 16MB 或不存在", false));
                }
                let mut data = Vec::with_capacity((meta.len() as usize).min(MAX_SUBTITLE_BYTES));
                std::fs::File::open(&path)
                    .map_err(AppError::io)?
                    .take((MAX_SUBTITLE_BYTES + 1) as u64)
                    .read_to_end(&mut data)
                    .map_err(AppError::io)?;
                let text = decode_subtitle_bytes(&data)?;
                parse_subtitle_cues(&text, ext.as_deref())
            })
            .await
            .map_err(|_| error("SUBTITLE_READ", "读取字幕线程失败", true))?
        }
        SubtitleSourceOrigin::NetworkShare { account_id, file_id } => {
            let ext = Path::new(&file_id)
                .extension()
                .and_then(|s| s.to_str())
                .map(str::to_owned);
            let bytes =
                crate::network_share::read_file_bounded(backend, &account_id, &file_id, MAX_SUBTITLE_BYTES)
                    .await?;
            let text = decode_subtitle_bytes(&bytes)?;
            parse_subtitle_cues(&text, ext.as_deref().or(hint_ext))
        }
        SubtitleSourceOrigin::HttpUrl(url) => {
            let client = reqwest::Client::builder()
                .no_proxy()
                .timeout(Duration::from_secs(30))
                .build()
                .map_err(|_| error("SUBTITLE_HTTP", "无法初始化字幕下载连接", true))?;
            let response = client
                .get(&url)
                .send()
                .await
                .map_err(|_| error("SUBTITLE_HTTP", "读取远程字幕失败", true))?;
            if !response.status().is_success() {
                return Err(error("SUBTITLE_HTTP", "字幕服务返回错误", true));
            }
            let bytes = response
                .bytes()
                .await
                .map_err(|_| error("SUBTITLE_HTTP", "读取字幕响应中断", true))?;
            if bytes.len() > MAX_SUBTITLE_BYTES {
                return Err(error("SUBTITLE_LIMIT", "字幕超过 16MB 限制", false));
            }
            let text = decode_subtitle_bytes(&bytes)?;
            parse_subtitle_cues(&text, hint_ext)
        }
        SubtitleSourceOrigin::EmbeddedContainer {
            location,
            src_id,
            sub_ordinal,
        } => {
            let extracted = tauri::async_runtime::spawn_blocking(move || {
                subtitle_container::extract_embedded_subtitles(&location, src_id, sub_ordinal)
            })
            .await
            .map_err(|_| error("SUBTITLE_CONTAINER", "内嵌字幕提取线程失败", true))??;
            from_extracted_cues(extracted)
        }
    }
}

pub(crate) fn write_temporary_ass_files(
    cues: &[SubtitleCue],
    font: &str,
    primary_size: u32,
    translated_on_top: bool,
) -> Result<(PathBuf, PathBuf, Vec<String>), AppError> {
    let dir = Arc::new(
        tempfile::Builder::new()
            .prefix("boxplayer-ai-sub-")
            .tempdir()
            .map_err(AppError::io)?,
    );
    let bilingual_path = dir.path().join("bilingual.ass");
    let translated_path = dir.path().join("translated.ass");
    std::fs::write(
        &bilingual_path,
        render_bilingual_ass(cues, font, primary_size, translated_on_top),
    )
    .map_err(AppError::io)?;
    std::fs::write(
        &translated_path,
        render_translated_ass(cues, font, primary_size),
    )
    .map_err(AppError::io)?;
    let lease_bi = crate::media_assets::temporary("player", bilingual_path.clone(), dir.clone())?;
    let lease_tr = match crate::media_assets::temporary("player", translated_path.clone(), dir) {
        Ok(lease) => lease,
        Err(cause) => {
            crate::media_assets::discard_temporary("player", &lease_bi);
            return Err(cause);
        }
    };
    Ok((bilingual_path, translated_path, vec![lease_bi, lease_tr]))
}

// ---------------------------------------------------------------------------
// End-to-End Orchestration & Tauri Commands
// ---------------------------------------------------------------------------

pub(crate) async fn translate_subtitle_core(
    backend: &Backend,
    entitlement: &dyn ProEntitlementChecker,
    cloud_base_url: &str,
    target: PlaybackTarget,
    track_id: Option<i64>,
    target_lang_override: Option<String>,
    mode: SubtitleTranslationMode,
    force: bool,
    preferences: &crate::settings::PlaybackPreferences,
    metadata_language: &str,
) -> Result<SubtitleTranslationResult, AppError> {
    let config = crate::ai_gateway::load_config(backend).unwrap_or_default();
    let preferred_account = config["settings"]["apiAICloudAccountId"].as_str();

    // 1. Strict Pro Entitlement Gate (before any AI or BYOK translation).
    let authorized = match entitlement.verify(backend, preferred_account).await {
        Ok(acc) => acc,
        Err(cause) => {
            if cause.code == "PRO_REQUIRED" {
                let _ = backend.player.update_subtitle_translation_state(
                    target.session.clone(),
                    Some(SubtitleTranslationState {
                        status: "error".into(),
                        mode,
                        pro_required: true,
                        error: Some(cause.message.clone()),
                        ..Default::default()
                    }),
                );
            }
            return Err(cause);
        }
    };

    // 2. Capture active subtitle track & source from player worker.
    let captured = backend
        .player
        .capture_subtitle_source(target.clone(), track_id)
        .await?;

    let _ = backend.player.update_subtitle_translation_state(
        target.session.clone(),
        Some(SubtitleTranslationState {
            status: "extracting".into(),
            mode,
            source_track_id: Some(captured.track_id),
            original_track_id: Some(captured.track_id),
            ..Default::default()
        }),
    );

    let origin = match resolve_subtitle_origin(&captured) {
        Ok(o) => o,
        Err(cause) => {
            let _ = backend.player.update_subtitle_translation_state(
                target.session.clone(),
                Some(SubtitleTranslationState {
                    status: "error".into(),
                    mode,
                    source_track_id: Some(captured.track_id),
                    original_track_id: Some(captured.track_id),
                    error: Some(cause.message.clone()),
                    ..Default::default()
                }),
            );
            return Err(cause);
        }
    };

    let hint_ext = match captured.codec.as_str() {
        "ass" | "ssa" => Some("ass"),
        "webvtt" | "vtt" => Some("vtt"),
        "subrip" | "srt" => Some("srt"),
        _ => None,
    };

    let mut cues = match load_cues_from_origin(backend, origin, hint_ext).await {
        Ok(c) => c,
        Err(cause) => {
            let _ = backend.player.update_subtitle_translation_state(
                target.session.clone(),
                Some(SubtitleTranslationState {
                    status: "error".into(),
                    mode,
                    source_track_id: Some(captured.track_id),
                    original_track_id: Some(captured.track_id),
                    error: Some(cause.message.clone()),
                    ..Default::default()
                }),
            );
            return Err(cause);
        }
    };

    // 3. Language detection & target resolution.
    let detected = detect_subtitle_language(&cues);
    let source_lang = if detected.is_empty() {
        normalize_lang_code(&captured.language)
    } else {
        detected
    };
    let target_lang = resolve_target_language(
        target_lang_override.as_deref(),
        &preferences.subtitle_language,
        metadata_language,
    );

    if !force && !source_lang.is_empty() && source_lang == target_lang {
        let _ = backend.player.update_subtitle_translation_state(
            target.session.clone(),
            Some(SubtitleTranslationState {
                status: "skipped".into(),
                mode,
                source_lang: Some(source_lang.clone()),
                target_lang: Some(target_lang.clone()),
                total_cues: cues.len(),
                source_track_id: Some(captured.track_id),
                original_track_id: Some(captured.track_id),
                error: Some(format!(
                    "当前字幕已是{}，已跳过重复翻译",
                    language_display_name(&target_lang)
                )),
                ..Default::default()
            }),
        );
        return Ok(SubtitleTranslationResult {
            status: "skipped".into(),
            reason: Some("same_language".into()),
            mode,
            source_lang,
            target_lang,
            cue_count: cues.len(),
            cached: false,
            bilingual_track_id: None,
            translated_track_id: None,
            original_track_id: Some(captured.track_id),
        });
    }

    // 4. SQLite cache lookup.
    let source_hash = subtitle_source_hash(&cues);
    let mut cached = false;
    if let Some(cached_cues) = load_cached_cues(&backend.library, &source_hash, &target_lang)? {
        if cached_cues.len() == cues.len() {
            cues = cached_cues;
            cached = true;
        }
    }

    // 5. Translate via Cloud AI or configured BYOK if not cached.
    if !cached {
        let route = resolve_ai_route(&config, &authorized, cloud_base_url);
        let provider_label = match &route {
            AiRoute::BoxPlayerCloud { .. } => "boxplayer-cloud".to_string(),
            AiRoute::CustomByok { provider_name, .. } => provider_name.clone(),
        };
        let total = cues.len();
        let _ = backend.player.update_subtitle_translation_state(
            target.session.clone(),
            Some(SubtitleTranslationState {
                status: "translating".into(),
                mode,
                source_lang: Some(source_lang.clone()),
                target_lang: Some(target_lang.clone()),
                completed_cues: 0,
                total_cues: total,
                source_track_id: Some(captured.track_id),
                original_track_id: Some(captured.track_id),
                ..Default::default()
            }),
        );

        let cancel = backend
            .player
            .begin_subtitle_translation(&target.session)
            .unwrap_or_default();
        let session_id = target.session.clone();
        let source_lang_progress = source_lang.clone();
        let target_lang_progress = target_lang.clone();
        let player = backend.player.clone();
        let translate_res = translate_cues_with_route(
            Some(backend),
            &route,
            &mut cues,
            &source_lang,
            &target_lang,
            &cancel,
            move |done, total_cues| {
                let _ = player.update_subtitle_translation_state(
                    session_id.clone(),
                    Some(SubtitleTranslationState {
                        status: "translating".into(),
                        mode,
                        source_lang: Some(source_lang_progress.clone()),
                        target_lang: Some(target_lang_progress.clone()),
                        completed_cues: done,
                        total_cues,
                        source_track_id: Some(captured.track_id),
                        original_track_id: Some(captured.track_id),
                        ..Default::default()
                    }),
                );
            },
        )
        .await;

        if let Err(cause) = translate_res {
            if cause.code == "CANCELLED" || cancel.is_cancelled() {
                let _ = backend
                    .player
                    .update_subtitle_translation_state(target.session.clone(), None);
            } else {
                let _ = backend.player.update_subtitle_translation_state(
                    target.session.clone(),
                    Some(SubtitleTranslationState {
                        status: "error".into(),
                        mode,
                        source_lang: Some(source_lang.clone()),
                        target_lang: Some(target_lang.clone()),
                        total_cues: total,
                        pro_required: cause.code == "PRO_REQUIRED",
                        source_track_id: Some(captured.track_id),
                        original_track_id: Some(captured.track_id),
                        error: Some(cause.message.clone()),
                        ..Default::default()
                    }),
                );
            }
            return Err(cause);
        }

        let _ = save_cached_cues(
            &backend.library,
            &source_hash,
            &source_lang,
            &target_lang,
            &provider_label,
            &cues,
        );
    }

    // 6. Generate bilingual & translated-only ASS files and attach to libmpv.
    let (bi_path, tr_path, leases) = write_temporary_ass_files(
        &cues,
        &preferences.subtitle_font,
        preferences.subtitle_size,
        preferences.ai_subtitle_translated_on_top,
    )?;
    let cache_key = subtitle_cache_key(&source_hash, &target_lang);
    let lang_label = language_display_name(&target_lang);
    let bi_title = format!("AI 双语 · {lang_label}");
    let tr_title = format!("AI 译文 · {lang_label}");
    let cue_count = cues.len();
    let pending_state = SubtitleTranslationState {
        status: "ready".into(),
        mode,
        source_lang: Some(source_lang.clone()),
        target_lang: Some(target_lang.clone()),
        completed_cues: cue_count,
        total_cues: cue_count,
        cached,
        pro_required: false,
        bilingual_track_id: None,
        translated_track_id: None,
        original_track_id: Some(captured.track_id),
        source_track_id: Some(captured.track_id),
        error: None,
    };

    let installed = match backend
        .player
        .install_translated_subtitles(
            target,
            bi_path,
            bi_title,
            tr_path,
            tr_title,
            captured.track_id,
            mode,
            preferences.subtitle_font.clone(),
            preferences.subtitle_size,
            preferences.ai_subtitle_translated_on_top,
            cache_key,
            cues,
            leases.clone(),
            pending_state,
        )
        .await
    {
        Ok(ids) => ids,
        Err(cause) => {
            for lease in leases {
                crate::media_assets::discard_temporary("player", &lease);
            }
            return Err(cause);
        }
    };

    Ok(SubtitleTranslationResult {
        status: "ready".into(),
        reason: None,
        mode,
        source_lang,
        target_lang,
        cue_count,
        cached,
        bilingual_track_id: Some(installed.0),
        translated_track_id: Some(installed.1),
        original_track_id: Some(captured.track_id),
    })
}

#[tauri::command]
pub async fn player_translate_subtitle(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, Backend>,
    session_id: String,
    track_id: Option<i64>,
    target_lang: Option<String>,
    mode: Option<SubtitleTranslationMode>,
    force: Option<bool>,
    timeline_revision: Option<u64>,
) -> Result<SubtitleTranslationResult, AppError> {
    authorize_player(&window)?;
    let target = state.player.capture_timeline(session_id, timeline_revision)?;
    let preferences = super::preferences::current(&app)?;
    let metadata_language = crate::commands::catalog_metadata_language::current(&app, None)
        .unwrap_or_else(|_| "zh-CN".to_string());
    translate_subtitle_core(
        &state,
        &LiveProEntitlementChecker,
        DEFAULT_CLOUD_AI_BASE_URL,
        target,
        track_id,
        target_lang,
        mode.unwrap_or(SubtitleTranslationMode::Bilingual),
        force.unwrap_or(false),
        &preferences,
        &metadata_language,
    )
    .await
}

#[tauri::command]
pub async fn player_set_subtitle_translation_mode(
    state: State<'_, Backend>,
    window: WebviewWindow,
    session_id: String,
    mode: SubtitleTranslationMode,
    translated_on_top: Option<bool>,
    timeline_revision: Option<u64>,
) -> Result<(), AppError> {
    authorize_player(&window)?;
    let target = state.player.capture_timeline(session_id, timeline_revision)?;
    state
        .player
        .set_subtitle_translation_mode(target, mode, translated_on_top)
        .await
}

#[tauri::command]
pub async fn player_cancel_subtitle_translation(
    state: State<'_, Backend>,
    window: WebviewWindow,
    session_id: String,
) -> Result<(), AppError> {
    authorize_player(&window)?;
    state.player.cancel_subtitle_translation(&session_id);
    Ok(())
}

#[tauri::command]
pub async fn player_clear_subtitle_translation(
    state: State<'_, Backend>,
    window: WebviewWindow,
    session_id: String,
    timeline_revision: Option<u64>,
) -> Result<(), AppError> {
    authorize_player(&window)?;
    let target = state.player.capture_timeline(session_id, timeline_revision)?;
    if let Some(cache_key) = state.player.clear_subtitle_translation(target).await? {
        state.library.delete_subtitle_translation(&cache_key)?;
    }
    Ok(())
}

#[tauri::command]
pub async fn player_subtitle_ai_status(
    window: WebviewWindow,
    state: State<'_, Backend>,
) -> Result<SubtitleAiStatus, AppError> {
    authorize_player(&window)?;
    let accounts = state.accounts.list()?;
    let boxplayer_accounts: Vec<Account> = accounts
        .into_iter()
        .filter(|a| a.provider_id == "boxplayer")
        .collect();
    let config = crate::ai_gateway::load_config(&state).unwrap_or_default();
    let provider = config["settings"]["apiAIModelProvider"]
        .as_str()
        .unwrap_or("")
        .trim();
    let provider_mode = if !provider.is_empty()
        && provider != "boxplayer-cloud"
        && crate::ai_gateway::selected(&config).is_ok()
    {
        "byok".to_string()
    } else {
        "boxplayer-cloud".to_string()
    };
    if boxplayer_accounts.is_empty() {
        return Ok(SubtitleAiStatus {
            signed_in: false,
            is_pro: false,
            provider_mode,
        });
    }
    let checker = LiveProEntitlementChecker;
    let preferred = config["settings"]["apiAICloudAccountId"].as_str();
    match checker.verify(&state, preferred).await {
        Ok(_) => Ok(SubtitleAiStatus {
            signed_in: true,
            is_pro: true,
            provider_mode,
        }),
        Err(cause) if cause.code == "PRO_REQUIRED" => Ok(SubtitleAiStatus {
            signed_in: !cause.message.contains("请先登录") && !cause.message.contains("重新登录"),
            is_pro: false,
            provider_mode,
        }),
        Err(_) => Ok(SubtitleAiStatus {
            signed_in: true,
            is_pro: false,
            provider_mode,
        }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{routing::post, Json, Router};
    use std::sync::atomic::{AtomicUsize, Ordering};
    use tokio::sync::Mutex as AsyncMutex;

    #[test]
    fn parses_srt_vtt_and_ass_with_clean_markup_stripping() {
        let srt = "\u{FEFF}1\r\n00:00:01,000 --> 00:00:03,500\r\n<i>Hello</i>\r\nworld\r\n\r\n2\r\n00:00:04,000 --> 00:00:06,000\r\nSecond line\r\n";
        let cues = parse_subtitle_cues(srt, Some("srt")).unwrap();
        assert_eq!(cues.len(), 2);
        assert_eq!(cues[0].start_ms, 1000);
        assert_eq!(cues[0].end_ms, 3500);
        assert_eq!(cues[0].text, "Hello\nworld");

        let vtt = "WEBVTT\n\n00:01.200 --> 00:03.400 align:start\n<c>First</c> cue\n";
        let vtt_cues = parse_subtitle_cues(vtt, Some("vtt")).unwrap();
        assert_eq!(vtt_cues.len(), 1);
        assert_eq!(vtt_cues[0].start_ms, 1200);
        assert_eq!(vtt_cues[0].text, "First cue");

        let ass = "[Script Info]\nScriptType: v4.00+\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:02.10,0:00:05.00,Default,,0,0,0,,{\\an8\\i1}Line1\\NLine2\nDialogue: 0,0:00:05.00,0:00:06.00,Default,,0,0,0,,{\\p1}m 0 0 l 10 10{\\p0}\n";
        let ass_cues = parse_subtitle_cues(ass, Some("ass")).unwrap();
        assert_eq!(ass_cues.len(), 1);
        assert_eq!(ass_cues[0].start_ms, 2100);
        assert_eq!(ass_cues[0].end_ms, 5000);
        assert_eq!(ass_cues[0].text, "Line1\nLine2");
    }

    #[test]
    fn detects_languages_including_simplified_vs_traditional_chinese() {
        let cue = |text: &str| SubtitleCue {
            index: 0,
            start_ms: 0,
            end_ms: 1000,
            text: text.into(),
            translated: None,
        };
        assert_eq!(
            detect_subtitle_language(&[cue("这是我们的电影，说话的时候请听清楚。")]),
            "zh-Hans"
        );
        assert_eq!(
            detect_subtitle_language(&[cue("這是我們的電影，說話的時候請聽清楚。")]),
            "zh-Hant"
        );
        assert_eq!(
            detect_subtitle_language(&[cue("これはテストです。おはようございます。")]),
            "ja"
        );
        assert_eq!(
            detect_subtitle_language(&[cue("안녕하세요. 오늘 날씨가 정말 좋네요.")]),
            "ko"
        );
        assert_eq!(
            detect_subtitle_language(&[cue("This is the story of how we got here and what happened.")]),
            "en"
        );
        assert_eq!(
            detect_subtitle_language(&[cue("¿Qué estás haciendo aquí con los amigos para la fiesta?")]),
            "es"
        );
        assert_eq!(
            resolve_target_language(None, "zh-TW", "en-US"),
            "zh-Hant"
        );
        assert_eq!(resolve_target_language(Some("ja-JP"), "zh-CN", "en-US"), "ja");
        assert_eq!(resolve_target_language(None, "", "zh-CN"), "zh-Hans");
    }

    #[test]
    fn generates_dual_style_ass_with_escaping_and_collision_stacking() {
        let cues = vec![SubtitleCue {
            index: 0,
            start_ms: 1234,
            end_ms: 4567,
            text: "Hello {world}\nNext\\Nline".into(),
            translated: Some("你好 {世界}\n下一行".into()),
        }];
        let bilingual = render_bilingual_ass(&cues, "PingFang SC", 56, true);
        assert!(bilingual.contains("Style: Translated,PingFang SC,56,&H00FFFFFF"));
        assert!(bilingual.contains("Style: Original,PingFang SC,44,&H00C8C8C8"));
        // Original emitted before Translated on same Layer 0 for bottom-stacked order
        let orig_pos = bilingual.find("Dialogue: 0,0:00:01.23,0:00:04.57,Original").unwrap();
        let trans_pos = bilingual.find("Dialogue: 0,0:00:01.23,0:00:04.57,Translated").unwrap();
        assert!(orig_pos < trans_pos);
        assert!(bilingual.contains("Hello ｛world｝\\NNext\\\u{200B}Nline"));
        assert!(bilingual.contains("你好 ｛世界｝\\N下一行"));

        let original_on_top = render_bilingual_ass(&cues, "PingFang SC", 56, false);
        let orig_pos_2 = original_on_top.find("Dialogue: 0,0:00:01.23,0:00:04.57,Original").unwrap();
        let trans_pos_2 = original_on_top.find("Dialogue: 0,0:00:01.23,0:00:04.57,Translated").unwrap();
        assert!(trans_pos_2 < orig_pos_2);

        let translated_only = render_translated_ass(&cues, "", 56);
        assert!(translated_only.contains("Style: Translated,PingFang SC,56"));
        assert!(!translated_only.contains("Style: Original"));
    }

    #[test]
    fn sqlite_translation_cache_persists_across_reopen() {
        let dir = tempfile::tempdir().unwrap();
        let lib = Library::open(dir.path()).unwrap();
        let cues = vec![SubtitleCue {
            index: 0,
            start_ms: 0,
            end_ms: 1500,
            text: "Hello".into(),
            translated: Some("你好".into()),
        }];
        let hash = subtitle_source_hash(&cues);
        save_cached_cues(&lib, &hash, "en", "zh-Hans", "boxplayer-cloud", &cues).unwrap();

        let reopened = Library::open(dir.path()).unwrap();
        let loaded = load_cached_cues(&reopened, &hash, "zh-Hans").unwrap().unwrap();
        assert_eq!(loaded, cues);
        assert!(load_cached_cues(&reopened, &hash, "ja").unwrap().is_none());
    }

    #[test]
    fn rejects_bitmap_subtitle_codecs_clearly() {
        for codec in ["hdmv_pgs_subtitle", "pgs", "dvd_subtitle", "vobsub", "dvb_subtitle", "xsub"] {
            let track = CapturedSubtitleTrack {
                track_id: 1,
                codec: codec.into(),
                language: "eng".into(),
                title: "PGS".into(),
                external: false,
                external_filename: None,
                src_id: Some(3),
                sub_ordinal: 0,
                media_url: Some("/tmp/movie.mkv".into()),
                sidecar_media: None,
            };
            let err = resolve_subtitle_origin(&track).unwrap_err();
            assert_eq!(err.code, "IMAGE_SUBTITLE_UNSUPPORTED");
        }
    }

    #[tokio::test]
    async fn cloud_route_supports_both_sse_and_json_with_retry_and_quota_mapping() {
        let attempts = Arc::new(AtomicUsize::new(0));
        let seen_bodies = Arc::new(AsyncMutex::new(Vec::<Value>::new()));
        let attempts_srv = attempts.clone();
        let bodies_srv = seen_bodies.clone();

        let app = Router::new().route(
            "/v1/chat/completions",
            post(move |headers: axum::http::HeaderMap, Json(body): Json<Value>| {
                let attempts_srv = attempts_srv.clone();
                let bodies_srv = bodies_srv.clone();
                async move {
                    assert_eq!(
                        headers.get("authorization").and_then(|v| v.to_str().ok()),
                        Some("Bearer test-pro-token")
                    );
                    assert_eq!(body["feature"], "reader_translate");
                    bodies_srv.lock().await.push(body);
                    let n = attempts_srv.fetch_add(1, Ordering::SeqCst);
                    if n == 0 {
                        // Simulate transient 502 on first attempt
                        return (
                            axum::http::StatusCode::BAD_GATEWAY,
                            [("content-type", "application/json")],
                            json!({"error": "upstream_busy"}).to_string(),
                        );
                    }
                    if n == 1 {
                        // SSE response for batch 1
                        let chunk = json!({
                            "choices": [{"delta": {"content": "{\"translations\":[{\"idx\":0,\"text\":\"第一句\"},{\"idx\":1,\"text\":\"第二句\"}]}"}}]
                        });
                        let sse = format!("data: {chunk}\n\ndata: [DONE]\n\n");
                        return (
                            axum::http::StatusCode::OK,
                            [("content-type", "text/event-stream")],
                            sse,
                        );
                    }
                    // JSON response for batch 2 (verifying 3 context cues)
                    (
                        axum::http::StatusCode::OK,
                        [("content-type", "application/json")],
                        json!({
                            "choices": [{
                                "message": {
                                    "content": "{\"translations\":[{\"idx\":2,\"text\":\"第三句\"}]}"
                                }
                            }]
                        })
                        .to_string(),
                    )
                }
            }),
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base_url = format!("http://{}", listener.local_addr().unwrap());
        let srv = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });

        let mut cues = vec![
            SubtitleCue { index: 0, start_ms: 0, end_ms: 1000, text: "First".into(), translated: None },
            SubtitleCue { index: 1, start_ms: 1000, end_ms: 2000, text: "Second".into(), translated: None },
            SubtitleCue { index: 2, start_ms: 2000, end_ms: 3000, text: "Third".into(), translated: None },
        ];
        // Force two batches by testing batching directly or calling with route
        let route = AiRoute::BoxPlayerCloud {
            base_url: base_url.clone(),
            authorization_header: "Bearer test-pro-token".into(),
            model: DEFAULT_CLOUD_AI_MODEL.into(),
        };
        translate_cues_with_route(
            None,
            &route,
            &mut cues[..2],
            "en",
            "zh-Hans",
            &CancellationToken::new(),
            |_, _| {},
        )
        .await
        .unwrap();
        assert_eq!(cues[0].translated.as_deref(), Some("第一句"));
        assert_eq!(cues[1].translated.as_deref(), Some("第二句"));

        // Verify JSON response mode
        let mut single = vec![cues[2].clone()];
        translate_cues_with_route(
            None,
            &route,
            &mut single,
            "en",
            "zh-Hans",
            &CancellationToken::new(),
            |_, _| {},
        )
        .await
        .unwrap();
        assert_eq!(single[0].translated.as_deref(), Some("第三句"));
        assert_eq!(attempts.load(Ordering::SeqCst), 3);

        // Verify 429 quota mapping
        assert!(map_cloud_ai_error("monthly_ai_credit_quota_exceeded", Some(429)).contains("本月内置 AI 额度已用完"));
        assert!(map_cloud_ai_error("", Some(401)).contains("登录已失效"));
        assert!(map_cloud_ai_error("", Some(403)).contains("BoxPlayer Pro"));

        srv.abort();
    }

    #[tokio::test]
    async fn pro_gate_rejects_non_pro_and_unauthenticated_before_translation() {
        struct DenyChecker(&'static str);
        impl ProEntitlementChecker for DenyChecker {
            fn verify<'a>(
                &'a self,
                _backend: &'a Backend,
                _preferred: Option<&'a str>,
            ) -> Pin<Box<dyn Future<Output = Result<AuthorizedCloudAccount, AppError>> + Send + 'a>>
            {
                let msg = self.0;
                Box::pin(async move { Err(error("PRO_REQUIRED", msg, false)) })
            }
        }
        let dir = tempfile::tempdir().unwrap();
        let lib = Library::open(dir.path()).unwrap();
        let accounts = crate::accounts::Accounts::open(dir.path()).unwrap();
        let gateway = crate::gateway::Gateway::new(Arc::new(|_| {
            Box::pin(async { Err(error("UNUSED", "unused", false)) })
        }))
        .unwrap();
        let backend = Backend::for_test(lib, accounts, gateway);
        let target = PlaybackTarget::session("s1".into());
        let prefs = crate::settings::PlaybackPreferences::default();
        let err = translate_subtitle_core(
            &backend,
            &DenyChecker("请升级 Pro"),
            "http://127.0.0.1:1",
            target,
            None,
            None,
            SubtitleTranslationMode::Bilingual,
            false,
            &prefs,
            "zh-CN",
        )
        .await
        .unwrap_err();
        assert_eq!(err.code, "PRO_REQUIRED");
    }

    #[test]
    fn route_selects_custom_byok_only_after_pro_gate_else_defaults_to_boxplayer_cloud() {
        let auth = AuthorizedCloudAccount {
            account: serde_json::from_value(json!({
                "id": "bp-1",
                "providerId": "boxplayer",
                "name": "pro@example.test",
                "baseUrl": "https://boxplayer.cc",
                "authOrigins": ["https://boxplayer.cc"]
            }))
            .unwrap(),
            authorization_header: "Bearer synthetic-token".into(),
        };

        let empty_cfg = json!({});
        match resolve_ai_route(&empty_cfg, &auth, "https://api.boxplayer.cc") {
            AiRoute::BoxPlayerCloud { base_url, model, .. } => {
                assert_eq!(base_url, "https://api.boxplayer.cc");
                assert_eq!(model, DEFAULT_CLOUD_AI_MODEL);
            }
            AiRoute::CustomByok { .. } => panic!("expected cloud route"),
        }

        let byok_cfg = json!({
            "settings": { "apiAIModelProvider": "cc-switch:custom-1" },
            "cc-switch:providers": [{
                "id": "custom-1",
                "baseUrl": "https://byok.example.test/v1",
                "apiKey": "byok-key",
                "modelId": "gpt-4o-mini",
                "apiFormat": "openai_chat"
            }]
        });
        match resolve_ai_route(&byok_cfg, &auth, "https://api.boxplayer.cc") {
            AiRoute::CustomByok { provider_name, model } => {
                assert_eq!(provider_name, "cc-switch:custom-1");
                assert_eq!(model, "gpt-4o-mini");
            }
            AiRoute::BoxPlayerCloud { .. } => panic!("expected custom BYOK route"),
        }
    }

    #[tokio::test]
    async fn live_pro_gate_rejects_unauthenticated_and_enforces_subscription() {
        let dir = tempfile::tempdir().unwrap();
        let lib = Library::open(dir.path()).unwrap();
        let accounts = crate::accounts::Accounts::open(dir.path()).unwrap();
        let gateway = crate::gateway::Gateway::new(Arc::new(|_| {
            Box::pin(async { Err(error("UNUSED", "unused", false)) })
        }))
        .unwrap();
        let backend = Backend::for_test(lib, accounts, gateway);
        let checker = LiveProEntitlementChecker;
        let Err(err) = checker.verify(&backend, None).await else {
            panic!("expected PRO_REQUIRED");
        };
        assert_eq!(err.code, "PRO_REQUIRED");
        assert!(err.message.contains("请先登录"));
    }
}
