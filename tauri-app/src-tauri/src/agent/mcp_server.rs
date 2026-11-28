//! NA-P4.3 Opt-in Local MCP Server (A15) for Claude Code / Cursor / Goose interoperability.
//! Security boundaries:
//! - Disabled by default: listens on ZERO local ports when turned off.
//! - Loopback-only (`127.0.0.1`), requires per-session pairing bearer token (constant-time verify),
//!   and rejects browser `Origin` headers to prevent cross-site / DNS-rebinding abuse.
//! - L0 tools expose only public snapshot/source metadata (tokens & credentials NEVER leave BoxPlayer).
//! - L2/L3 write proposals ALWAYS persist to `agent_ledger.db` as `draft` and wake BoxPlayer desktop
//!   approval UI (`agent:mcp-approval-requested`), NEVER executing writes autonomously.

use super::{
    indexer::{self, IndexSearchQuery},
    ledger::{AgentLedger, AgentPlanAction},
    sandbox,
};
use crate::{commands::Backend, settings::AppError};
use tauri::Manager;
use axum::{
    extract::State,
    http::{HeaderMap, StatusCode},
    response::IntoResponse,
    routing::{get, post},
    Json, Router,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::sync::{Arc, Mutex};
use tokio::sync::oneshot;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpServerStatus {
    pub enabled: bool,
    pub running: bool,
    pub bind_addr: Option<String>,
    pub port: Option<u16>,
    pub pairing_token: Option<String>,
    pub pending_approvals: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpApprovalRequestedEvent {
    pub session_id: String,
    pub run_id: String,
    pub plan_id: String,
    pub plan_hash: String,
    pub title: String,
    pub summary: String,
    pub action_count: usize,
    pub client_name: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PublicSourceView {
    pub id: String,
    pub name: String,
    pub provider_id: String,
}

pub type ApprovalWakeupHook = Arc<dyn Fn(McpApprovalRequestedEvent) + Send + Sync>;
type SourcesList = Arc<dyn Fn() -> Result<Vec<PublicSourceView>, AppError> + Send + Sync>;
type ProposalSnapshotProvider = Arc<dyn Fn(&AgentLedger, &str, Option<&str>, &mut [AgentPlanAction]) -> Result<(), AppError> + Send + Sync>;

// Both callbacks are owned by the app, never supplied by an MCP request.
pub struct PublicSourcesProvider {
    list: SourcesList,
    prepare_actions: ProposalSnapshotProvider,
}

struct McpSharedState {
    ledger: AgentLedger,
    token: Arc<Mutex<String>>,
    sources_provider: PublicSourcesProvider,
    approval_hook: ApprovalWakeupHook,
}

struct RunningServer {
    port: u16,
    shutdown_tx: oneshot::Sender<()>,
    task: tokio::task::JoinHandle<()>,
}

pub struct McpServerController {
    token: Arc<Mutex<String>>,
    running: Mutex<Option<RunningServer>>,
}

impl Default for McpServerController {
    fn default() -> Self {
        Self::new()
    }
}

impl McpServerController {
    pub fn new() -> Self {
        Self {
            token: Arc::new(Mutex::new(generate_pairing_token())),
            running: Mutex::new(None),
        }
    }

    pub fn current_token(&self) -> String {
        self.token
            .lock()
            .map(|guard| guard.clone())
            .unwrap_or_default()
    }

    pub fn rotate_token(&self) -> String {
        let fresh = generate_pairing_token();
        if let Ok(mut guard) = self.token.lock() {
            *guard = fresh.clone();
        }
        fresh
    }

    pub fn status(&self, ledger: &AgentLedger, enabled_setting: bool) -> McpServerStatus {
        let (running, port) = self
            .running
            .lock()
            .ok()
            .and_then(|guard| guard.as_ref().map(|r| (true, Some(r.port))))
            .unwrap_or((false, None));
        let pending_approvals = ledger
            .active_summary()
            .map(|s| s.awaiting_approval_plans)
            .unwrap_or(0);
        McpServerStatus {
            enabled: enabled_setting || running,
            running,
            bind_addr: port.map(|p| format!("http://127.0.0.1:{p}/mcp")),
            port,
            pairing_token: if running {
                Some(self.current_token())
            } else {
                None
            },
            pending_approvals,
        }
    }

    pub async fn start(
        &self,
        ledger: AgentLedger,
        requested_port: u16,
        sources_provider: PublicSourcesProvider,
        approval_hook: ApprovalWakeupHook,
    ) -> Result<McpServerStatus, AppError> {
        // If already running on the requested port (or any port when requested_port == 0), reuse cleanly.
        if let Ok(guard) = self.running.lock() {
            if let Some(existing) = guard.as_ref() {
                if requested_port == 0 || existing.port == requested_port {
                    let port = existing.port;
                    drop(guard);
                    return Ok(McpServerStatus {
                        enabled: true,
                        running: true,
                        bind_addr: Some(format!("http://127.0.0.1:{port}/mcp")),
                        port: Some(port),
                        pairing_token: Some(self.current_token()),
                        pending_approvals: ledger
                            .active_summary()
                            .map(|s| s.awaiting_approval_plans)
                            .unwrap_or(0),
                    });
                }
            }
        }
        self.stop().await;

        let addr = format!("127.0.0.1:{requested_port}");
        let listener = tokio::net::TcpListener::bind(&addr).await.map_err(|_| {
            AppError::new(
                "MCP_BIND_FAILED",
                &format!("无法在 127.0.0.1:{requested_port} 启动本地 MCP 服务，请更换端口"),
                true,
            )
        })?;
        let actual_port = listener
            .local_addr()
            .map_err(AppError::io)?
            .port();

        let shared = Arc::new(McpSharedState {
            ledger: ledger.clone(),
            token: self.token.clone(),
            sources_provider,
            approval_hook,
        });

        let app = Router::new()
            .route("/health", get(handle_health))
            .route("/mcp", post(handle_mcp_rpc))
            .with_state(shared);

        let (shutdown_tx, shutdown_rx) = oneshot::channel::<()>();
        let task = tokio::spawn(async move {
            let _ = axum::serve(listener, app)
                .with_graceful_shutdown(async move {
                    let _ = shutdown_rx.await;
                })
                .await;
        });

        if let Ok(mut guard) = self.running.lock() {
            *guard = Some(RunningServer {
                port: actual_port,
                shutdown_tx,
                task,
            });
        }
        Ok(self.status(&ledger, true))
    }

    pub async fn stop(&self) {
        let prev = self
            .running
            .lock()
            .ok()
            .and_then(|mut guard| guard.take());
        if let Some(server) = prev {
            let _ = server.shutdown_tx.send(());
            let _ = tokio::time::timeout(std::time::Duration::from_secs(2), server.task).await;
        }
    }
}

pub fn make_app_sources_provider(app: tauri::AppHandle) -> PublicSourcesProvider {
    let snapshot_app = app.clone();
    PublicSourcesProvider {
        list: Arc::new(move || {
            let backend = app.state::<Backend>();
            let mut sources: Vec<PublicSourceView> = backend.accounts.list()?.into_iter()
                .filter(|a| a.provider_id != "boxplayer")
                .map(|a| PublicSourceView { id: a.id, name: a.name, provider_id: a.provider_id })
                .collect();
            sources.extend(backend.library.sources()?.into_iter().map(|s| PublicSourceView {
                id: s.id, name: s.name, provider_id: "local".into(),
            }));
            Ok(sources)
        }),
        prepare_actions: Arc::new(move |ledger, run_id, source_id, actions| {
            let backend = snapshot_app.state::<Backend>();
            let boxplayer = snapshot_app.state::<crate::boxplayer::BoxPlayer>();
            let driver = super::operator::RealDriveOpBackend::new(&backend.accounts, &backend.library, Some(&boxplayer), Some(&snapshot_app));
            prepare_proposal_actions(ledger, &backend.accounts, &backend.library, run_id, source_id, actions, Some(&|source, file, parent| driver.mcp_quark_snapshot(source, file, parent)))
        }),
    }
}

/// Materialize authoritative snapshots before hashing/persisting the proposal.
/// Remote reads are supplied only by the application, never by the MCP client.
#[cfg(test)]
fn prepare_local_proposal_actions(
    ledger: &AgentLedger,
    accounts: &crate::accounts::Accounts,
    library: &crate::storage::Library,
    run_id: &str,
    default_source_id: Option<&str>,
    actions: &mut [AgentPlanAction],
) -> Result<(), AppError> {
    prepare_proposal_actions(ledger, accounts, library, run_id, default_source_id, actions, None)
}

fn prepare_proposal_actions(
    ledger: &AgentLedger,
    accounts: &crate::accounts::Accounts,
    library: &crate::storage::Library,
    run_id: &str,
    default_source_id: Option<&str>,
    actions: &mut [AgentPlanAction],
    remote: Option<&dyn Fn(&str, &str, &str) -> Result<super::executor::LiveItemStat, AppError>>,
) -> Result<(), AppError> {
    use super::{middleware::resolve_local_scoped_path, sandbox::HandleIssueItem};
    let mut snapshots = Vec::new();
    let mut action_indices = Vec::new();
    let mut snapshot_indices = std::collections::BTreeMap::new();
    let mut snapshot_identities = Vec::new();
    let mut mkdir_sources=Vec::new();
    for (idx, action) in actions.iter_mut().enumerate() {
        if action.kind=="mkdir" {
            if action.permission_level!="L2"{return Err(AppError::new("MCP_INPUT","mkdir 必须为 L2",false));}
            let mut scope:Value=match action.target_scope_json.as_deref(){Some(raw)=>serde_json::from_str(raw).map_err(|_|AppError::new("MCP_INPUT","目标范围必须为JSON对象",false))?,None=>json!({})};
            let source=scope["sourceId"].as_str().filter(|s|!s.is_empty()).or(default_source_id).ok_or_else(||AppError::new("MCP_INPUT","新建目录必须提供来源",false))?.to_owned();
            let (provider,_)=sandbox::current_source_identity(accounts,library,&source)?;
            if !scope.is_object(){return Err(AppError::new("MCP_INPUT","目标范围必须为JSON对象",false));}
            let params: Value = serde_json::from_str(&action.params_json).map_err(|_| AppError::new("MCP_INPUT", "新建目录参数无效", false))?;
            if let (Some(actual), Some(approved)) = (params["parentId"].as_str(), scope["parentId"].as_str()) {
                if actual != approved { return Err(AppError::new("MCP_INPUT", "新建目录父目录与审批范围不一致", false)); }
            }
            scope["sourceId"]=json!(source);scope["providerId"]=json!(provider);
            if scope["driveId"].as_str().is_none_or(str::is_empty){scope["driveId"]=json!(if provider=="local"{"local"}else{&source});}
            action.target_scope_json=Some(scope.to_string());mkdir_sources.push(source);
            continue;
        }
        if !matches!(action.kind.as_str(), "rename" | "move" | "trash") { continue; }
        if (action.kind == "trash" && action.permission_level != "L3")
            || (action.kind != "trash" && action.permission_level != "L2") {
            return Err(AppError::new("MCP_INPUT", "rename/move 必须为 L2，trash 必须为 L3", false));
        }
        let mut scope: Value = match action.target_scope_json.as_deref() {
            Some(raw) => serde_json::from_str(raw).map_err(|_| AppError::new("MCP_INPUT", "目标范围必须为 JSON 对象", false))?,
            None => json!({}),
        };
        if !scope.is_object() { return Err(AppError::new("MCP_INPUT", "目标范围必须为 JSON 对象", false)); }
        let source_id = scope["sourceId"].as_str().filter(|s| !s.is_empty())
            .or(default_source_id.filter(|s| !s.is_empty()))
            .ok_or_else(|| AppError::new("MCP_INPUT", "文件操作必须提供 sourceId", false))?.to_string();
        let local_source = library.sources()?.into_iter().find(|s| s.id == source_id);
        let mut params: Value = serde_json::from_str(&action.params_json)
            .map_err(|_| AppError::new("MCP_INPUT", "paramsJson 必须为 JSON 对象", false))?;
        let file_id = params["fileId"].as_str().filter(|s| !s.is_empty())
            .ok_or_else(|| AppError::new("MCP_INPUT", "文件操作必须提供 fileId", false))?.to_owned();
        if local_source.is_none() {
            let driver = remote.ok_or_else(|| AppError::new("MCP_SNAPSHOT_UNSUPPORTED", "来源缺少可信实时快照执行器", false))?;
            let (provider, identity) = sandbox::current_source_identity(accounts, library, &source_id)?;
            if provider != "quark" {
                return Err(AppError::new("MCP_SNAPSHOT_UNSUPPORTED", "该网盘尚未接入 MCP 文件实时快照", false));
            }
            // Client must state an explicit non-root parent; verify it against a fresh provider read.
            let parent = scope["parentId"].as_str().ok_or_else(|| AppError::new("MCP_INPUT", "夸克文件提案必须明确非根父目录", false))?.to_owned();
            if !quark_file_id(&parent) || !quark_file_id(&file_id) {
                return Err(AppError::new("MCP_INPUT", "夸克文件和父目录 ID 无效或为根目录", false));
            }
            let item = driver(&source_id, &file_id, &parent)?;
            if item.parent_id != parent {
                return Err(AppError::new("MCP_SNAPSHOT_STALE", "文件实际父目录与提案不一致", false));
            }
            if action.kind == "move" {
                let target = params["targetParentId"].as_str().filter(|id| quark_file_id(id))
                    .ok_or_else(|| AppError::new("MCP_INPUT", "移动必须提供非根目标目录 ID", false))?;
                let target_stat = driver(&source_id, target, "0")?;
                if !target_stat.is_dir || target == file_id {
                    return Err(AppError::new("MCP_INPUT", "移动目标必须为其他已存在目录", false));
                }
            }
            let key = (source_id.clone(), file_id.clone());
            let snapshot_idx = if let Some(existing) = snapshot_indices.get(&key) {
                let previous: &HandleIssueItem = &snapshots[*existing];
                if previous.parent_id != item.parent_id || previous.name != item.name || previous.size != item.size || previous.is_dir != item.is_dir {
                    return Err(AppError::new("MCP_SNAPSHOT_STALE", "读取期间文件发生变化，请重新提案", false));
                }
                *existing
            } else {
                let next = snapshots.len();
                snapshot_indices.insert(key, next);
                snapshot_identities.push(identity);
                snapshots.push(HandleIssueItem { source_id: source_id.clone(), drive_id: source_id.clone(),
                    file_id: item.file_id, parent_id: item.parent_id, name: item.name, is_dir: item.is_dir,
                    size: item.size, modified: None, content_hash: None });
                next
            };
            let obj = params.as_object_mut().expect("fileId requires object");
            obj.remove("fileId"); obj.remove("targetFolderName");
            obj.insert("beforeName".into(), json!(snapshots[snapshot_idx].name));
            action.params_json = params.to_string();
            scope["sourceId"] = json!(source_id); scope["providerId"] = json!(provider);
            scope["driveId"] = json!(source_id); scope["parentId"] = json!(parent);
            action.target_scope_json = Some(scope.to_string());
            action_indices.push((idx, snapshot_idx));
            continue;
        }
        let source = local_source.expect("checked above");
        let root = std::path::Path::new(&source.path);
        let path = resolve_local_scoped_path(root, &file_id, false)?;
        let meta = std::fs::symlink_metadata(&path).map_err(AppError::io)?;
        let parent_id = std::path::Path::new(&file_id).parent()
            .and_then(|p| p.to_str()).unwrap_or("").to_string();
        let name = path.file_name().and_then(|n| n.to_str())
            .ok_or_else(|| AppError::new("MCP_INPUT", "本地文件名不是有效 UTF-8", false))?.to_string();
        let key = (source_id.clone(), file_id.to_string());
        let snapshot_idx = *snapshot_indices.entry(key).or_insert_with(|| {
            let snapshot_idx = snapshots.len();
            snapshot_identities.push(format!("local:{}", crate::storage::identity(&source.path)));
            snapshots.push(HandleIssueItem {
                source_id: source_id.clone(), drive_id: "local".into(), file_id: file_id.clone(),
                parent_id: parent_id.clone(), name, is_dir: meta.is_dir(), size: meta.len() as i64,
                modified: None, content_hash: None,
            });
            snapshot_idx
        });
        action_indices.push((idx, snapshot_idx));
        // Use the trusted handle as the sole source path. This also permits executor redirects
        // when the same resource is renamed and then moved within one approved plan.
        let params_object = params.as_object_mut().expect("fileId requires object");
        params_object.remove("fileId");
        params_object.remove("targetFolderName");
        params_object.insert("beforeName".into(), json!(snapshots[snapshot_idx].file_id));
        action.params_json = params.to_string();
        scope["sourceId"] = json!(source_id);
        scope["providerId"] = json!("local");
        scope["driveId"] = json!("local");
        scope["parentId"] = json!(parent_id);
        action.target_scope_json = Some(scope.to_string());
    }
    sandbox::bind_planning_sources(ledger,accounts,library,run_id,&mkdir_sources)?;
    let handles = sandbox::issue_handles(ledger, accounts, library, run_id, &snapshots)?;
    if handles.iter().zip(&snapshot_identities).any(|(handle, expected)| &handle.account_identity != expected) {
        return Err(AppError::new("AGENT_IDENTITY_STALE", "读取快照期间来源已变化，请重新发起提案", false));
    }
    for (idx, snapshot_idx) in action_indices {
        actions[idx].source_handle_id = Some(handles[snapshot_idx].handle_id.clone());
    }
    Ok(())
}

fn quark_file_id(id: &str) -> bool {
    id.len() == 32 && id.bytes().all(|c| c.is_ascii_hexdigit())
}

fn generate_pairing_token() -> String {
    let a = uuid::Uuid::new_v4().simple().to_string();
    let b = uuid::Uuid::new_v4().simple().to_string();
    format!("bp_mcp_{a}{b}")
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

async fn handle_health() -> impl IntoResponse {
    Json(json!({
        "status": "ok",
        "service": "boxplayer-local-mcp",
        "authRequired": true
    }))
}

#[derive(Debug, Deserialize)]
struct JsonRpcRequest {
    #[allow(dead_code)]
    jsonrpc: Option<String>,
    id: Option<Value>,
    method: String,
    #[serde(default)]
    params: Value,
}

fn rpc_ok(id: Value, result: Value) -> (StatusCode, Json<Value>) {
    (
        StatusCode::OK,
        Json(json!({ "jsonrpc": "2.0", "id": id, "result": result })),
    )
}

fn rpc_err(id: Value, code: i64, message: &str) -> (StatusCode, Json<Value>) {
    (
        StatusCode::OK,
        Json(json!({
            "jsonrpc": "2.0",
            "id": id,
            "error": { "code": code, "message": message }
        })),
    )
}

async fn handle_mcp_rpc(
    State(state): State<Arc<McpSharedState>>,
    headers: HeaderMap,
    Json(req): Json<JsonRpcRequest>,
) -> impl IntoResponse {
    // Reject browser Origin headers to eliminate cross-site / DNS rebinding attacks.
    if headers.contains_key("origin") {
        return (
            StatusCode::FORBIDDEN,
            Json(json!({ "error": "Origin header is forbidden on local MCP endpoint" })),
        );
    }

    let expected = state
        .token
        .lock()
        .map(|g| g.clone())
        .unwrap_or_default();
    let supplied = headers
        .get("authorization")
        .and_then(|v| v.to_str().ok())
        .and_then(|raw| raw.strip_prefix("Bearer "))
        .map(str::trim)
        .unwrap_or("");
    if expected.is_empty() || !constant_time_eq(expected.as_bytes(), supplied.as_bytes()) {
        return (
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": "Invalid or missing BoxPlayer MCP pairing token" })),
        );
    }

    let id = req.id.unwrap_or(Value::Null);
    match req.method.as_str() {
        "initialize" => rpc_ok(
            id,
            json!({
                "protocolVersion": "2024-11-05",
                "serverInfo": {
                    "name": "boxplayer-netdisk-agent",
                    "version": "1.0.0"
                },
                "capabilities": {
                    "tools": {}
                }
            }),
        ),
        "notifications/initialized" => rpc_ok(id, json!({})),
        "tools/list" => rpc_ok(id, json!({ "tools": mcp_tool_catalog() })),
        "tools/call" => {
            let tool_name = req.params["name"].as_str().unwrap_or("");
            let args = req.params.get("arguments").cloned().unwrap_or_else(|| json!({}));
            let tool_name = tool_name.to_owned();
            let result = tokio::task::spawn_blocking(move || dispatch_mcp_tool(&state, &tool_name, &args)).await
                .unwrap_or_else(|_| Err(AppError::new("MCP_INTERNAL", "本地 MCP 请求处理失败", true)));
            match result {
                Ok(payload) => rpc_ok(
                    id,
                    json!({
                        "content": [{ "type": "text", "text": serde_json::to_string_pretty(&payload).unwrap_or_default() }],
                        "structuredContent": payload,
                        "isError": false
                    }),
                ),
                Err(err) => rpc_ok(
                    id,
                    json!({
                        "content": [{ "type": "text", "text": err.message }],
                        "isError": true
                    }),
                ),
            }
        }
        _ => rpc_err(id, -32601, "Method not found"),
    }
}

fn mcp_tool_catalog() -> Value {
    json!([
        {
            "name": "boxplayer_index_search",
            "description": "[L0 只读] 在 BoxPlayer 本地 SQLite FTS5 目录快照索引中毫秒级搜索网盘文件（不含凭据；写前需桌面实时核对）。",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "query": { "type": "string" },
                    "sourceId": { "type": "string" },
                    "ext": { "type": "string" },
                    "limit": { "type": "integer" }
                },
                "required": ["query"]
            }
        },
        {
            "name": "boxplayer_list_sources",
            "description": "[L0 只读] 列出已连接的网盘来源元数据（id/name/providerId；严禁导出任何 Token/Cookie）。",
            "inputSchema": { "type": "object", "properties": {} }
        },
        {
            "name": "boxplayer_list_sessions",
            "description": "[L0 只读] 查看网盘助手历史会话与待审批任务概览。",
            "inputSchema": { "type": "object", "properties": {} }
        },
        {
            "name": "boxplayer_get_plan_status",
            "description": "[L0 只读] 查询已提交至桌面确认流的 Plan 审批状态与执行回执。",
            "inputSchema": {
                "type": "object",
                "properties": { "planId": { "type": "string" } },
                "required": ["planId"]
            }
        },
        {
            "name": "boxplayer_propose_plan",
            "description": "[L2/L3 桌面审批] 向 BoxPlayer 桌面端提交待审批写方案并唤醒确认窗（绝不直接写盘；严禁 L4 永久删除）。",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "clientName": { "type": "string" },
                    "title": { "type": "string" },
                    "summary": { "type": "string" },
                    "sourceId": { "type": "string" },
                    "actions": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "properties": {
                                "kind": { "type": "string" },
                                "permissionLevel": { "type": "string", "enum": ["L1", "L2", "L3"] },
                                "paramsJson": { "type": "string", "description": "JSON 对象字符串。本地 rename/move/trash 必须提供已注册来源内的相对路径 fileId；rename 提供 newName，move 提供 targetParentId。夸克文件操作提供 fileId 和 targetScopeJson.parentId（非根目录32位十六进制ID）；move目标必须为已存在目录。资源快照与 handle 由桌面实时读取签发，其它远端文件操作暂拒绝。" },
                                "targetScopeJson": { "type": "string" }
                            },
                            "required": ["kind", "permissionLevel", "paramsJson"]
                        }
                    }
                },
                "required": ["title", "summary", "actions"]
            }
        }
    ])
}

fn dispatch_mcp_tool(
    state: &McpSharedState,
    tool_name: &str,
    args: &Value,
) -> Result<Value, AppError> {
    match tool_name {
        "boxplayer_index_search" => {
            let query = IndexSearchQuery {
                query: args["query"].as_str().unwrap_or("").to_string(),
                source_id: args["sourceId"].as_str().map(str::to_string),
                ext: args["ext"].as_str().map(str::to_string),
                min_size: args["minSize"].as_i64(),
                only_dirs: args["onlyDirs"].as_bool(),
                limit: args["limit"].as_u64().map(|n| n as usize),
            };
            let result = indexer::search_fts(&state.ledger, &query)?;
            serde_json::to_value(result).map_err(|_| AppError::new("MCP_ENCODE", "索引结果序列化失败", false))
        }
        "boxplayer_list_sources" => {
            let sources = (state.sources_provider.list)()?;
            Ok(json!({ "sources": sources }))
        }
        "boxplayer_list_sessions" => {
            let sessions = state.ledger.list_sessions(false)?;
            let summary = state.ledger.active_summary()?;
            Ok(json!({ "summary": summary, "sessions": sessions }))
        }
        "boxplayer_get_plan_status" => {
            let plan_id = args["planId"]
                .as_str()
                .filter(|s| !s.trim().is_empty())
                .ok_or_else(|| AppError::new("MCP_INPUT", "必须提供 planId", false))?;
            let (plan, actions) = state
                .ledger
                .get_plan_with_actions(plan_id)?
                .ok_or_else(|| AppError::new("AGENT_NOT_FOUND", "计划不存在", false))?;
            let receipts = state.ledger.list_plan_receipts(plan_id)?;
            Ok(json!({ "plan": plan, "actions": actions, "receipts": receipts }))
        }
        "boxplayer_propose_plan" => {
            let client_name = args["clientName"]
                .as_str()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or("External MCP Client");
            let title = args["title"]
                .as_str()
                .filter(|s| !s.trim().is_empty())
                .ok_or_else(|| AppError::new("MCP_INPUT", "方案标题不能为空", false))?;
            let summary = args["summary"].as_str().unwrap_or("外部 MCP 客户端提交的待审批方案");
            let source_id = args["sourceId"].as_str();
            let raw_actions = args["actions"]
                .as_array()
                .filter(|arr| !arr.is_empty() && arr.len() <= 100)
                .ok_or_else(|| AppError::new("MCP_INPUT", "方案必须包含 1 至 100 条动作", false))?;

            let mut parsed_actions = Vec::with_capacity(raw_actions.len());
            for (idx, item) in raw_actions.iter().enumerate() {
                let kind = item["kind"].as_str().unwrap_or("");
                if kind == "import_share" { return Err(AppError::new("MCP_SHARE_PREPARE_REQUIRED", "分享转存必须在主窗打开分享选择卡并生成审批方案", false)); }
                let level = item["permissionLevel"].as_str().unwrap_or("L2");
                // Hard safety boundary: reject all L4 destructive/privileged kinds before persisting!
                if level == "L4" || !sandbox::is_allowed_action_kind(kind) {
                    return Err(AppError::new(
                        "AGENT_FORBIDDEN_ACTION",
                        &format!("拒绝高危或不支持的动作类型：{kind} ({level})"),
                        false,
                    ));
                }
                if !matches!(level, "L1" | "L2" | "L3") {
                    return Err(AppError::new("AGENT_INPUT", "权限等级仅允许 L1/L2/L3", false));
                }
                let params_json = item["paramsJson"]
                    .as_str()
                    .map(str::to_string)
                    .unwrap_or_else(|| item["paramsJson"].to_string());
                parsed_actions.push(AgentPlanAction {
                    id: String::new(),
                    plan_id: String::new(),
                    seq: (idx + 1) as i64,
                    kind: kind.to_string(),
                    permission_level: level.to_string(),
                    // External MCP writes default to unchecked for L3 and require desktop confirmation for all.
                    selected_by_user: level != "L3",
                    source_handle_id: None,
                    target_scope_json: item["targetScopeJson"].as_str().map(str::to_string),
                    params_json,
                    inverse_op_json: None,
                    idempotency_key: format!("mcp:{}:{idx}", uuid::Uuid::new_v4()),
                });
            }

            let bound_ctx = json!({
                "kind": "files_root",
                "sourceId": source_id,
                "providerId": Value::Null,
                "folderId": Value::Null,
                "folderName": format!("MCP · {client_name}"),
                "selectedItems": [],
                "updatedAt": chrono::Utc::now().to_rfc3339()
            })
            .to_string();
            let session = state.ledger.create_session(
                &format!("[MCP] {title}"),
                "workspace",
                Some(&bound_ctx),
                true,
            )?;
            let run = state.ledger.begin_run(&session.id, None, "mcp_external", "{}")?;
            if let Err(err) = (state.sources_provider.prepare_actions)(
                &state.ledger, &run.id, source_id, &mut parsed_actions,
            ) {
                let _ = state.ledger.update_run_status(&run.id, "failed", Some(&err.code), Some(&err.message));
                return Err(err);
            }
            let canonical = serde_json::to_string(&parsed_actions)
                .map_err(|_| AppError::new("MCP_ENCODE", "无法序列化待审批方案", false))?;
            let plan_hash = sandbox::compute_plan_hash(&run.id, &canonical);
            let (plan, actions) = state.ledger.save_plan(
                &run.id,
                &plan_hash,
                title,
                summary,
                &format!("来源：外部 MCP 客户端（{client_name}）— 必须经 BoxPlayer 桌面端人工核验并批准后才能执行"),
                &parsed_actions,
            )?;
            let _ = state
                .ledger
                .update_run_status(&run.id, "awaiting_approval", None, None);
            let _ = state.ledger.append_message(
                &session.id,
                None,
                "assistant",
                &json!([{
                    "type": "text",
                    "text": format!("外部 MCP 客户端「{client_name}」提交了待审批方案：**{title}**（共 {} 项，planHash `{}`）。请在右侧「方案 Diff」核验后手动批准执行。", actions.len(), &plan.plan_hash[..12.min(plan.plan_hash.len())])
                }])
                .to_string(),
                Some("local-mcp"),
                None,
            );

            // Wake BoxPlayer desktop approval flow immediately (never executes writes here!)
            (state.approval_hook)(McpApprovalRequestedEvent {
                session_id: session.id.clone(),
                run_id: run.id.clone(),
                plan_id: plan.id.clone(),
                plan_hash: plan.plan_hash.clone(),
                title: plan.title.clone(),
                summary: plan.summary.clone(),
                action_count: actions.len(),
                client_name: client_name.to_string(),
            });

            Ok(json!({
                "status": "awaiting_desktop_approval",
                "sessionId": session.id,
                "runId": run.id,
                "planId": plan.id,
                "planHash": plan.plan_hash,
                "actionCount": actions.len(),
                "message": "已在 BoxPlayer 桌面端登记待审批方案并唤醒确认窗口；未经桌面人工点击批准不会执行任何写操作。"
            }))
        }
        _ => Err(AppError::new("MCP_TOOL_UNKNOWN", &format!("未知 MCP 工具：{tool_name}"), false)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agent::indexer::IndexEntryInput;

    // No test may touch the OS vault or real accounts.
    struct NoCredentials;
    impl crate::accounts::Vault for NoCredentials {
        fn put(&self, _: &str, _: &str) -> Result<(), AppError> { panic!("unexpected credential write") }
        fn get(&self, _: &str) -> Result<String, AppError> { panic!("unexpected credential read") }
        fn remove(&self, _: &str) -> Result<(), AppError> { panic!("unexpected credential removal") }
    }

    struct LocalFixture {
        _dir: tempfile::TempDir,
        root: std::path::PathBuf,
        accounts: Arc<crate::accounts::Accounts>,
        library: crate::storage::Library,
        source_id: String,
        state: McpSharedState,
        wakeups: Arc<Mutex<Vec<McpApprovalRequestedEvent>>>,
    }
    impl LocalFixture {
        fn new() -> Self {
            let dir = tempfile::tempdir().unwrap();
            let root = dir.path().join("media");
            std::fs::create_dir_all(root.join("dest")).unwrap();
            std::fs::write(root.join("raw.txt"), b"real fixture bytes").unwrap();
            let accounts = Arc::new(crate::accounts::Accounts::with_vault(dir.path(), Box::new(NoCredentials)).unwrap());
            let library = crate::storage::Library::open(dir.path()).unwrap();
            let source_id = library.add_source(&root).unwrap().id;
            let ledger = AgentLedger::open(dir.path()).unwrap();
            let wakeups = Arc::new(Mutex::new(Vec::new()));
            let hook_wakeups = wakeups.clone();
            let snapshot_accounts = accounts.clone();
            let snapshot_library = library.clone();
            let state = McpSharedState {
                ledger, token: Arc::new(Mutex::new("fixture-only".into())),
                sources_provider: PublicSourcesProvider {
                    list: Arc::new(|| Ok(Vec::new())),
                    prepare_actions: Arc::new(move |ledger, run_id, source_id, actions| {
                        prepare_local_proposal_actions(ledger, &snapshot_accounts, &snapshot_library, run_id, source_id, actions)
                    }),
                },
                approval_hook: Arc::new(move |event| hook_wakeups.lock().unwrap().push(event)),
            };
            Self { _dir: dir, root, accounts, library, source_id, state, wakeups }
        }
        fn submit(&self, actions: Value) -> Result<Value, AppError> {
            dispatch_mcp_tool(&self.state, "boxplayer_propose_plan", &json!({
                "title": "MCP local regression", "summary": "fixture", "sourceId": self.source_id,
                "actions": actions,
            }))
        }
        fn execute(&self, response: &Value, select: bool) -> Result<super::super::executor::PlanExecutionReport, AppError> {
            let plan_id = response["planId"].as_str().unwrap();
            let (plan, actions) = self.state.ledger.get_plan_with_actions(plan_id).unwrap().unwrap();
            let selected = if select { actions.iter().map(|a| a.id.clone()).collect() } else { vec![] };
            let backend = super::super::operator::RealDriveOpBackend::new(&self.accounts, &self.library, None, None);
            super::super::executor::execute_approved_plan(
                &self.state.ledger, &self.accounts, &self.library,
                &super::super::middleware::RunBudgetTracker::new(10, std::time::Duration::ZERO),
                &backend, &plan.id, &plan.plan_hash, &selected,
            )
        }
    }
    fn file_action(kind: &str, path: &str, extra: Value) -> Value {
        let mut params = extra;
        params["fileId"] = json!(path);
        json!({ "kind": kind, "permissionLevel": if kind == "trash" { "L3" } else { "L2" },
            "paramsJson": params.to_string(), "sourceHandleId": "forged-client-handle" })
    }

    #[test]
    fn quark_proposal_uses_live_snapshot_and_rejects_wrong_parent_root_and_target() {
        use crate::accounts::{Account, Credentials};
        struct FixtureVault;
        impl crate::accounts::Vault for FixtureVault {
            fn put(&self, _: &str, _: &str) -> Result<(), AppError> { Ok(()) }
            fn get(&self, _: &str) -> Result<String, AppError> { panic!("snapshot must not read credentials") }
            fn remove(&self, _: &str) -> Result<(), AppError> { Ok(()) }
        }
        let dir=tempfile::tempdir().unwrap();
        let accounts=crate::accounts::Accounts::with_vault(dir.path(),Box::new(FixtureVault)).unwrap();
        let source=accounts.save(Account { id:String::new(),provider_id:"quark".into(),name:"Synthetic".into(),
            base_url:"https://drive-pc.quark.cn".into(),user_id:"fixture".into(),device_id:String::new(),auth_origins:vec!["https://drive-pc.quark.cn".into()] },Credentials::default()).unwrap();
        let library=crate::storage::Library::open(dir.path()).unwrap();
        let ledger=AgentLedger::open(dir.path()).unwrap();
        let file="aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"; let parent="bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
        let target="cccccccccccccccccccccccccccccccc";
        for (kind, claimed_parent, target_id, valid) in [
            ("rename",parent,None,true), ("trash",parent,None,true),
            ("rename","dddddddddddddddddddddddddddddddd",None,false), ("rename","0",None,false),
            ("move",parent,Some(target),true), ("move",parent,Some(file),false), ("move",parent,Some("0"),false),
        ] {
            let session=ledger.create_session("fixture","workspace",None,false).unwrap();
            let run=ledger.begin_run(&session.id,None,"mcp_external","{}").unwrap();
            let mut params=json!({"fileId":file,"newName":"renamed.txt","size":999999,"beforeName":"forged.txt"});
            if let Some(t)=target_id { params["targetParentId"]=json!(t); }
            let mut actions=vec![AgentPlanAction { id:String::new(),plan_id:String::new(),seq:1,kind:kind.into(),
                permission_level:if kind=="trash" {"L3"}else{"L2"}.into(),selected_by_user:false,source_handle_id:None,
                target_scope_json:Some(json!({"sourceId":source.id,"providerId":"forged","parentId":claimed_parent}).to_string()),
                params_json:params.to_string(),inverse_op_json:None,idempotency_key:uuid::Uuid::new_v4().to_string() }];
            let live=|_:&str,id:&str,_:&str| Ok(super::super::executor::LiveItemStat { file_id:id.into(),parent_id:parent.into(),
                name:"actual.txt".into(),is_dir:id==target,size:17 });
            let result=prepare_proposal_actions(&ledger,&accounts,&library,&run.id,Some(&source.id),&mut actions,Some(&live));
            assert_eq!(result.is_ok(),valid,"{kind}/{claimed_parent}/{target_id:?}");
            if valid {
                let handle=sandbox::resolve_handle(&ledger,&accounts,&library,&run.id,actions[0].source_handle_id.as_ref().unwrap()).unwrap();
                assert_eq!(handle.name,"actual.txt"); assert_eq!(handle.size,17); assert_eq!(handle.provider_id,"quark");
                let params:Value=serde_json::from_str(&actions[0].params_json).unwrap();
                assert!(params.get("fileId").is_none()); assert_eq!(params["beforeName"],"actual.txt");
            }
        }
    }

    #[test]
    fn mcp_local_rename_move_bind_real_snapshot_before_hash_and_undo() {
        let f = LocalFixture::new();
        let response = f.submit(json!([
            file_action("rename", "raw.txt", json!({"newName":"renamed.txt", "size":9999, "beforeName":"forged display"})),
            file_action("move", "raw.txt", json!({"targetParentId":"dest"})),
        ])).unwrap();
        assert!(f.root.join("raw.txt").exists()); // Proposal never writes.
        assert_eq!(f.wakeups.lock().unwrap().len(), 1);
        let (plan, actions) = f.state.ledger.get_plan_with_actions(response["planId"].as_str().unwrap()).unwrap().unwrap();
        assert_eq!(plan.status, "draft");
        let id = actions[0].source_handle_id.as_ref().unwrap();
        assert_ne!(id, "forged-client-handle");
        assert_eq!(actions[1].source_handle_id.as_ref(), Some(id));
        let handle = sandbox::resolve_handle(&f.state.ledger, &f.accounts, &f.library, &plan.run_id, id).unwrap();
        assert_eq!(handle.size, 18);
        assert_eq!(handle.name, "raw.txt");
        assert_eq!(handle.parent_id, "");
        assert_eq!(handle.provider_id, "local");
        let params = serde_json::from_str::<Value>(&actions[0].params_json).unwrap();
        assert!(params["fileId"].is_null());
        assert_eq!(params["beforeName"], "raw.txt");
        let mut unhashed = actions.clone();
        // save_plan assigns IDs; restore their pre-save values to verify the actual canonical payload.
        for action in &mut unhashed { action.id.clear(); action.plan_id.clear(); }
        assert_eq!(plan.plan_hash, sandbox::compute_plan_hash(&plan.run_id, &serde_json::to_string(&unhashed).unwrap()));
        assert_eq!(f.execute(&response, true).unwrap().run_status, "completed");
        assert_eq!(std::fs::read(f.root.join("dest/renamed.txt")).unwrap(), b"real fixture bytes");
        let backend = super::super::operator::RealDriveOpBackend::new(&f.accounts, &f.library, None, None);
        let undone = super::super::executor::undo_plan_execution(&f.state.ledger, &f.accounts, &f.library, &backend, &plan.id).unwrap();
        assert_eq!(undone.run_status, "undone");
        assert!(f.root.join("raw.txt").exists());
        assert!(!f.root.join("dest/renamed.txt").exists());
    }

    #[test]
    fn mcp_local_preflight_rejects_changed_file() {
        let f = LocalFixture::new();
        let response = f.submit(json!([file_action("rename", "raw.txt", json!({"newName":"renamed.txt"}))])).unwrap();
        std::fs::write(f.root.join("raw.txt"), b"changed length").unwrap();
        assert!(f.execute(&response, true).is_err());
        assert!(!f.root.join("renamed.txt").exists());
        assert_eq!(f.state.ledger.get_run(response["runId"].as_str().unwrap()).unwrap().unwrap().status, "stale");
    }

    #[test]
    fn mcp_local_handle_cannot_be_resolved_for_another_run() {
        let f = LocalFixture::new();
        let action = file_action("rename", "raw.txt", json!({"newName":"renamed.txt"}));
        let one = f.submit(json!([action.clone()])).unwrap();
        let two = f.submit(json!([action])).unwrap();
        let (_, actions) = f.state.ledger.get_plan_with_actions(one["planId"].as_str().unwrap()).unwrap().unwrap();
        assert!(sandbox::resolve_handle(&f.state.ledger, &f.accounts, &f.library, two["runId"].as_str().unwrap(), actions[0].source_handle_id.as_ref().unwrap()).is_err());
    }

    #[test]
    fn mcp_local_rejects_missing_traversal_absolute_and_symlink_without_plan() {
        let f = LocalFixture::new();
        let mut paths = vec!["missing.txt".to_string(), "../outside.txt".into(), f.root.join("raw.txt").to_string_lossy().to_string(), "".into()];
        #[cfg(unix)] {
            std::os::unix::fs::symlink(f.root.join("raw.txt"), f.root.join("link.txt")).unwrap();
            paths.push("link.txt".into());
        }
        for path in paths {
            assert!(f.submit(json!([file_action("rename", &path, json!({"newName":"bad.txt"}))])).is_err(), "{path}");
        }
        assert!(f.wakeups.lock().unwrap().is_empty());
        assert_eq!(f.state.ledger.active_summary().unwrap().awaiting_approval_plans, 0);
        assert!(f.root.join("raw.txt").exists());
    }

    #[test]
    fn mcp_remote_and_forged_snapshots_are_rejected_without_plan() {
        let f = LocalFixture::new();
        let mut action = file_action("rename", "raw.txt", json!({"newName":"bad.txt"}));
        action["targetScopeJson"] = json!(json!({"sourceId":"remote-source", "providerId":"local", "driveId":"local"}).to_string());
        action["snapshot"] = json!({"name":"raw.txt", "size":18, "isDir":false});
        let err = f.submit(json!([action])).unwrap_err();
        assert_eq!(err.code, "MCP_SNAPSHOT_UNSUPPORTED");
        assert!(f.wakeups.lock().unwrap().is_empty());
        assert_eq!(f.state.ledger.active_summary().unwrap().awaiting_approval_plans, 0);
        assert_eq!(f.state.ledger.list_sessions(false).unwrap().len(), 1);
        let session = &f.state.ledger.list_sessions(false).unwrap()[0];
        assert_eq!(f.state.ledger.get_session_detail(&session.id).unwrap().runs[0].status, "failed");
    }

    #[test]
    fn mcp_local_trash_requires_l3_and_explicit_selection() {
        let f = LocalFixture::new();
        let mut lower = file_action("trash", "raw.txt", json!({}));
        lower["permissionLevel"] = json!("L2");
        assert!(f.submit(json!([lower])).is_err());
        let response = f.submit(json!([file_action("trash", "raw.txt", json!({}))])).unwrap();
        let (_, actions) = f.state.ledger.get_plan_with_actions(response["planId"].as_str().unwrap()).unwrap().unwrap();
        assert!(!actions[0].selected_by_user);
        assert!(actions[0].source_handle_id.is_some());
        assert!(f.root.join("raw.txt").exists());
        f.execute(&response, false).unwrap();
        assert!(f.root.join("raw.txt").exists());
        // A fresh plan explicitly selects the L3 item through the normal approval executor.
        let selected = f.submit(json!([file_action("trash", "raw.txt", json!({}))])).unwrap();
        assert_eq!(f.execute(&selected, true).unwrap().run_status, "completed");
        assert!(!f.root.join("raw.txt").exists());
    }

    #[test]
    fn mcp_scope_only_source_uses_real_nested_parent_and_provider() {
        let f = LocalFixture::new();
        std::fs::write(f.root.join("dest/nested.txt"), b"nested").unwrap();
        let mut action = file_action("rename", "dest/nested.txt", json!({"newName":"renamed.txt"}));
        action["targetScopeJson"] = json!(json!({
            "sourceId": f.source_id, "providerId":"forged", "driveId":"forged", "parentId":"forged"
        }).to_string());
        let response = dispatch_mcp_tool(&f.state, "boxplayer_propose_plan", &json!({
            "title":"scope-only", "summary":"existing API", "actions":[action],
        })).unwrap();
        let (plan, actions) = f.state.ledger.get_plan_with_actions(response["planId"].as_str().unwrap()).unwrap().unwrap();
        let handle = sandbox::resolve_handle(&f.state.ledger, &f.accounts, &f.library,
            &plan.run_id, actions[0].source_handle_id.as_ref().unwrap()).unwrap();
        assert_eq!(handle.parent_id, "dest");
        assert_eq!(handle.provider_id, "local");
        assert_eq!(handle.drive_id, "local");
        assert_eq!(handle.size, 6);
        assert_eq!(f.execute(&response, true).unwrap().run_status, "completed");
        assert!(f.root.join("dest/renamed.txt").exists());
    }

    #[test]
    fn mcp_mkdir_rejects_parent_outside_approved_scope() {
        let f = LocalFixture::new();
        let scope = json!({"sourceId":f.source_id,"parentId":"approved"});
        let result = f.submit(json!([{"kind":"mkdir","permissionLevel":"L2","paramsJson":"{\"name\":\"created\",\"parentId\":\"other\"}","targetScopeJson":scope.to_string()}]));
        assert!(result.is_err());
        assert!(!f.root.join("other/created").exists());
    }

    #[test]
    fn mcp_existing_mkdir_contract_needs_no_resource_handle() {
        let f = LocalFixture::new();
        let scope = json!({"sourceId":f.source_id,"providerId":"local","driveId":"local","parentId":""});
        let response = f.submit(json!([{"kind":"mkdir","permissionLevel":"L2","paramsJson":"{\"name\":\"created\"}","targetScopeJson":scope.to_string()}])).unwrap();
        assert_eq!(f.execute(&response, true).unwrap().run_status, "completed");
        assert!(f.root.join("created").is_dir());
        let run=f.state.ledger.get_run(response["runId"].as_str().unwrap()).unwrap().unwrap();
        let identities:std::collections::BTreeMap<String,String>=serde_json::from_str(&run.account_identities_json).unwrap();
        assert!(identities.contains_key(&f.source_id));
        assert!(sandbox::bind_planning_sources(&f.state.ledger,&f.accounts,&f.library,&run.id,&[f.source_id.clone()]).is_err());
        let backend=super::super::operator::RealDriveOpBackend::new(&f.accounts,&f.library,None,None);
        let outcome=super::super::executor::undo_plan_execution(&f.state.ledger,&f.accounts,&f.library,&backend,response["planId"].as_str().unwrap());
        assert!(outcome.is_ok());
        assert!(!f.root.join("created").exists());
    }

    #[test]
    fn legacy_unbound_mcp_mkdir_cannot_adopt_current_account_or_write(){
        let f=LocalFixture::new();
        let scope=json!({"sourceId":f.source_id,"providerId":"local","driveId":"local","parentId":""});
        let proposal=f.submit(json!([{"kind":"mkdir","permissionLevel":"L2","paramsJson":"{\"name\":\"legacy-unbound\"}","targetScopeJson":scope.to_string()}])).unwrap();
        f.state.ledger.connect().unwrap().execute("UPDATE agent_runs SET account_identities_json='{}' WHERE id=?1",[proposal["runId"].as_str().unwrap()]).unwrap();
        assert_eq!(f.execute(&proposal,true).unwrap_err().code,"AGENT_SOURCE_UNBOUND");
        assert!(!f.root.join("legacy-unbound").exists());
    }

    #[tokio::test]
    async fn mcp_http_local_rename_waits_for_approval_executes_and_undoes() {
        let f = LocalFixture::new();
        let controller = McpServerController::new();
        let provider = PublicSourcesProvider {
            list: f.state.sources_provider.list.clone(),
            prepare_actions: f.state.sources_provider.prepare_actions.clone(),
        };
        let status = controller.start(f.state.ledger.clone(), 0, provider, f.state.approval_hook.clone()).await.unwrap();
        let client = reqwest::Client::new();
        let response: Value = client.post(status.bind_addr.as_ref().unwrap())
            .bearer_auth(status.pairing_token.as_ref().unwrap())
            .json(&json!({"jsonrpc":"2.0", "id":1, "method":"tools/call", "params":{
                "name":"boxplayer_propose_plan", "arguments":{
                    "title":"HTTP local rename", "summary":"temporary fixture", "sourceId":f.source_id,
                    "actions":[file_action("rename", "raw.txt", json!({"newName":"renamed.txt"}))]
                }
            }})).send().await.unwrap().json().await.unwrap();
        assert_eq!(response["result"]["isError"], false);
        let proposal = &response["result"]["structuredContent"];
        assert_eq!(proposal["status"], "awaiting_desktop_approval");
        assert!(f.root.join("raw.txt").exists());
        assert!(!f.root.join("renamed.txt").exists());
        assert_eq!(f.wakeups.lock().unwrap().len(), 1);
        // Simulate the authorized desktop approval through the unchanged real executor, not an MCP write shortcut.
        assert_eq!(f.execute(proposal, true).unwrap().run_status, "completed");
        let readback: Value = client.post(status.bind_addr.as_ref().unwrap())
            .bearer_auth(status.pairing_token.as_ref().unwrap())
            .json(&json!({"jsonrpc":"2.0", "id":2, "method":"tools/call", "params":{
                "name":"boxplayer_get_plan_status", "arguments":{"planId":proposal["planId"]}
            }})).send().await.unwrap().json().await.unwrap();
        assert_eq!(readback["result"]["structuredContent"]["receipts"][0]["status"], "succeeded");
        assert!(f.root.join("renamed.txt").exists());
        let backend = super::super::operator::RealDriveOpBackend::new(&f.accounts, &f.library, None, None);
        assert_eq!(super::super::executor::undo_plan_execution(&f.state.ledger, &f.accounts, &f.library,
            &backend, proposal["planId"].as_str().unwrap()).unwrap().run_status, "undone");
        assert!(f.root.join("raw.txt").exists());
        controller.stop().await;
    }

    #[tokio::test]
    async fn closed_by_default_and_enforces_token_origin_l0_reads_and_desktop_approval_for_writes() {
        let dir = tempfile::tempdir().unwrap();
        let ledger = AgentLedger::open(dir.path()).unwrap();
        let controller = McpServerController::new();

        // 1. Default state: NOT listening on any port
        let initial = controller.status(&ledger, false);
        assert!(!initial.running);
        assert!(initial.port.is_none());
        assert!(initial.pairing_token.is_none());

        // Populate FTS5 index
        indexer::upsert_entries(
            &ledger,
            &[IndexEntryInput {
                source_id: "src-115".into(),
                drive_id: "src-115".into(),
                file_id: "f-mcp-1".into(),
                parent_id: "0".into(),
                name: "Dune.Part.Two.2024.2160p.mkv".into(),
                is_dir: false,
                size: 9_000_000,
                modified: Some(1_700_000_000),
                content_hash: None,
            }],
        )
        .unwrap();

        let wakeups = Arc::new(Mutex::new(Vec::<McpApprovalRequestedEvent>::new()));
        let wakeups_clone = wakeups.clone();
        let sources_provider = PublicSourcesProvider { list: Arc::new(|| {
            Ok(vec![PublicSourceView {
                id: "src-115".into(),
                name: "我的 115".into(),
                provider_id: "115".into(),
            }])
        }), prepare_actions: Arc::new(|_, _, _, actions| {
            assert!(actions.iter().all(|a| a.kind == "mkdir"));
            Ok(())
        }) };
        let hook: ApprovalWakeupHook = Arc::new(move |evt| {
            wakeups_clone.lock().unwrap().push(evt);
        });

        // 2. Start on loopback ephemeral port
        let started = controller
            .start(ledger.clone(), 0, sources_provider, hook)
            .await
            .unwrap();
        assert!(started.running);
        let url = started.bind_addr.clone().unwrap();
        assert!(url.starts_with("http://127.0.0.1:"));
        let token = started.pairing_token.clone().unwrap();

        let client = reqwest::Client::new();

        // 3. Unauthorized without token -> 401; browser Origin header -> 403
        let no_auth = client
            .post(&url)
            .json(&json!({"jsonrpc":"2.0","id":1,"method":"tools/list"}))
            .send()
            .await
            .unwrap();
        assert_eq!(no_auth.status(), StatusCode::UNAUTHORIZED);

        let with_origin = client
            .post(&url)
            .header("Authorization", format!("Bearer {token}"))
            .header("Origin", "https://evil.invalid")
            .json(&json!({"jsonrpc":"2.0","id":2,"method":"tools/list"}))
            .send()
            .await
            .unwrap();
        assert_eq!(with_origin.status(), StatusCode::FORBIDDEN);

        // 4. L0 read works & exports zero credentials/tokens
        let search_res: Value = client
            .post(&url)
            .header("Authorization", format!("Bearer {token}"))
            .json(&json!({
                "jsonrpc": "2.0",
                "id": 3,
                "method": "tools/call",
                "params": { "name": "boxplayer_index_search", "arguments": { "query": "Dune 2160p" } }
            }))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(search_res["result"]["isError"], false);
        assert_eq!(search_res["result"]["structuredContent"]["entries"][0]["fileId"], "f-mcp-1");
        assert!(!search_res.to_string().contains(&token));

        // 5. L4 permanent delete is rejected even via MCP
        let l4_res: Value = client
            .post(&url)
            .header("Authorization", format!("Bearer {token}"))
            .json(&json!({
                "jsonrpc": "2.0",
                "id": 4,
                "method": "tools/call",
                "params": {
                    "name": "boxplayer_propose_plan",
                    "arguments": {
                        "title": "危险删除",
                        "summary": "bad",
                        "actions": [{ "kind": "delete_permanently", "permissionLevel": "L4", "paramsJson": "{}" }]
                    }
                }
            }))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(l4_res["result"]["isError"], true);

        // 6. Valid L2 proposal records draft plan in agent_ledger.db and wakes desktop approval UI
        let write_res: Value = client
            .post(&url)
            .header("Authorization", format!("Bearer {token}"))
            .json(&json!({
                "jsonrpc": "2.0",
                "id": 5,
                "method": "tools/call",
                "params": {
                    "name": "boxplayer_propose_plan",
                    "arguments": {
                        "clientName": "Claude Code",
                        "title": "整理沙丘目录",
                        "summary": "按片名年份规范命名",
                        "sourceId": "src-115",
                        "actions": [{ "kind": "mkdir", "permissionLevel": "L2", "paramsJson": "{\"name\":\"Dune Part Two (2024)\"}" }]
                    }
                }
            }))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(write_res["result"]["isError"], false);
        assert_eq!(
            write_res["result"]["structuredContent"]["status"],
            "awaiting_desktop_approval"
        );
        let plan_id = write_res["result"]["structuredContent"]["planId"]
            .as_str()
            .unwrap();
        let (persisted_plan, _) = ledger.get_plan_with_actions(plan_id).unwrap().unwrap();
        assert_eq!(persisted_plan.status, "draft");
        assert_eq!(wakeups.lock().unwrap().len(), 1);
        assert_eq!(wakeups.lock().unwrap()[0].client_name, "Claude Code");

        // 7. Token rotation invalidates previous token immediately
        let rotated = controller.rotate_token();
        assert_ne!(rotated, token);
        let stale = client
            .post(&url)
            .header("Authorization", format!("Bearer {token}"))
            .json(&json!({"jsonrpc":"2.0","id":6,"method":"tools/list"}))
            .send()
            .await
            .unwrap();
        assert_eq!(stale.status(), StatusCode::UNAUTHORIZED);

        // 8. Stop closes listener cleanly
        controller.stop().await;
        assert!(!controller.status(&ledger, false).running);
    }
}
