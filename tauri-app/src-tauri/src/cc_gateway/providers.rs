#[path="../../../native/cc-switch/proxy/providers/inline_think.rs"]
pub(crate) mod inline_think;
#[path="../../../native/cc-switch/proxy/providers/transform.rs"]
pub(crate) mod transform;
#[path="../../../native/cc-switch/proxy/providers/transform_responses.rs"]
pub(crate) mod transform_responses;
#[path="../../../native/cc-switch/proxy/providers/codex_chat_common.rs"]
pub(crate) mod codex_chat_common;
#[path="../../../native/cc-switch/proxy/providers/codex_compaction.rs"]
pub(crate) mod codex_compaction;
#[path="../../../native/cc-switch/proxy/providers/codex_chat_tool_history.rs"]
pub(crate) mod codex_chat_tool_history;
#[path="../../../native/cc-switch/proxy/providers/transform_codex_chat.rs"]
pub(crate) mod transform_codex_chat;
#[path="../../../native/cc-switch/proxy/providers/transform_codex_anthropic.rs"]
pub(crate) mod transform_codex_anthropic;
#[path="../../../native/cc-switch/proxy/providers/reasoning_bridge.rs"]
pub(crate) mod reasoning_bridge;
#[path="../../../native/cc-switch/proxy/providers/gemini_schema.rs"]
pub(crate) mod gemini_schema;
#[path="../../../native/cc-switch/proxy/providers/gemini_shadow.rs"]
pub(crate) mod gemini_shadow;
#[path="../../../native/cc-switch/proxy/providers/transform_gemini.rs"]
pub(crate) mod transform_gemini;
#[path="../../../native/cc-switch/proxy/providers/codex_responses_sse.rs"]
pub(crate) mod codex_responses_sse;
#[path="../../../native/cc-switch/proxy/providers/streaming_codex_anthropic.rs"]
pub(crate) mod streaming_codex_anthropic;
#[path="../../../native/cc-switch/proxy/providers/streaming_gemini.rs"]
pub(crate) mod streaming_gemini;
#[path="../../../native/cc-switch/proxy/providers/streaming.rs"]
pub(crate) mod streaming;
#[path="../../../native/cc-switch/proxy/providers/responses_late_arguments.rs"]
pub(crate) mod responses_late_arguments;

#[path="../../../native/cc-switch/integrated/copilot_auth.rs"]
pub(crate) mod copilot_auth;
#[path="../../../native/cc-switch/proxy/providers/copilot_model_map.rs"]
pub(crate) mod copilot_model_map;
pub(crate) mod adapter{
 pub fn auth_header_value(value:&str)->Result<http::HeaderValue,super::super::error::ProxyError>{http::HeaderValue::from_str(value).map_err(|_|super::super::error::ProxyError::AuthError("invalid auth header value".into()))}
}
#[path="../../../native/cc-switch/integrated/xai_oauth_auth.rs"]
pub(crate) mod xai_oauth_auth;
#[path="../../../native/cc-switch/integrated/codex_oauth_auth.rs"]
pub(crate) mod codex_oauth_auth;
#[path="../../../native/cc-switch/proxy/providers/transform_codex_responses_namespace.rs"]
pub(crate) mod transform_codex_responses_namespace;
#[path="../../../native/cc-switch/proxy/providers/transform_codex_responses_xai_sanitize.rs"]
pub(crate) mod transform_codex_responses_xai_sanitize;
