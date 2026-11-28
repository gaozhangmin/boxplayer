//! CC Switch MIT gateway protocol implementation. Files referenced below are exact upstream copies.
#[path="../../../native/cc-switch/proxy/error.rs"]
pub(crate) mod error;
#[path="../../../native/cc-switch/proxy/json_canonical.rs"]
pub(crate) mod json_canonical;
#[path="../../../native/cc-switch/proxy/tool_media.rs"]
pub(crate) mod tool_media;
#[path="../../../native/cc-switch/proxy/sse.rs"]
pub(crate) mod sse;
#[path="../../../native/cc-switch/proxy/types.rs"]
pub(crate) mod types;
#[path="../../../native/cc-switch/proxy/log_codes.rs"]
pub(crate) mod log_codes;
#[path="../../../native/cc-switch/proxy/thinking_optimizer.rs"]
pub(crate) mod thinking_optimizer;
#[path="../../../native/cc-switch/proxy/circuit_breaker.rs"]
pub(crate) mod circuit_breaker;
pub(crate) mod providers;
pub(crate) mod usage;

#[path="../../../native/cc-switch/services/model_fetch.rs"]
pub(crate) mod model_fetch;
pub(crate) mod model_fetch_host;

pub(crate) mod auth_storage;
pub(crate) mod http_client;
pub(crate) mod codex_auth_host;
#[path="../../../native/cc-switch/services/codex_oauth_models.rs"]
pub(crate) mod codex_oauth_models;
#[path="../../../native/cc-switch/integrated/codex_request_compat.rs"]
pub(crate) mod codex_request_compat;
