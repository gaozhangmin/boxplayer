use super::{
    executor::{self, PlanExecutionReport},
    indexer::{self, IndexEntryInput, IndexSearchQuery, IndexSearchResult, SourceIndexStats},
    ledger::{
        now_ms, AgentActiveSummary, AgentMessage, AgentPlan, AgentPlanAction, AgentRecipe, AgentRun,
        AgentSchedule, AgentSession, AgentSessionDetail, UpsertRecipeInput, UpsertScheduleInput,
    },
    mcp_server::{self, ApprovalWakeupHook, McpApprovalRequestedEvent, McpServerStatus},
    operator::{DirtyScope, RealDriveOpBackend},
    relay::{self, AgentRelayJob, CreateRelayJobInput, RealRelayDriver},
    sandbox::{self, HandleIssueItem},
    scheduler::{self, AgentScheduleDueEvent},
    AgentState,
};
use crate::{boxplayer::BoxPlayer, commands::Backend, settings::AppError, ShellState};
use serde::{Deserialize, Serialize};
use tauri::{Emitter, Manager, State};

fn ensure_main_window(label: &str) -> Result<(), AppError> {
    if label == "main" {
        Ok(())
    } else {
        Err(AppError::new(
            "AGENT_WINDOW_FORBIDDEN",
            "仅主窗口允许访问网盘助手控制面",
            false,
        ))
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateSessionInput {
    pub title: String,
    pub preferred_mode: String,
    pub bound_context_json: Option<String>,
    pub context_locked: Option<bool>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateSessionContextInput {
    pub session_id: String,
    pub title: Option<String>,
    pub preferred_mode: Option<String>,
    pub bound_context_json: Option<Option<String>>,
    pub context_locked: Option<bool>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BeginRunInput {
    pub session_id: String,
    pub recipe_id: Option<String>,
    pub subagent_kind: String,
    pub source_ids: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppendMessageInput {
    pub session_id: String,
    pub parent_id: Option<String>,
    pub role: String,
    pub parts_json: String,
    pub model_id: Option<String>,
    pub token_usage_json: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FinishRunInput {
    pub run_id: String,
    pub status: String,
    pub error_code: Option<String>,
    pub error_message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentHandoffSeed {
    pub title: String,
    pub prompt: Option<String>,
    pub preferred_mode: Option<String>,
    pub bound_context_json: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentHandoffReceipt {
    pub session: AgentSession,
    pub prompt: Option<String>,
}

pub fn validate_handoff_seed(seed: &AgentHandoffSeed) -> Result<(), AppError> {
    if seed.bound_context_json.len() > 256 * 1024 {
        return Err(AppError::new("AGENT_INPUT", "接力上下文体积过大", false));
    }
    let parsed: serde_json::Value = serde_json::from_str(&seed.bound_context_json)
        .map_err(|_| AppError::new("AGENT_INPUT", "接力上下文必须是合法 JSON", false))?;
    if !parsed.is_object() {
        return Err(AppError::new("AGENT_INPUT", "接力上下文格式无效", false));
    }
    if let Some(prompt) = &seed.prompt {
        if prompt.len() > 16384 {
            return Err(AppError::new("AGENT_INPUT", "接力指令过长", false));
        }
    }
    Ok(())
}

#[tauri::command]
pub fn agent_session_list(
    window: tauri::WebviewWindow,
    state: State<'_, AgentState>,
    include_archived: Option<bool>,
) -> Result<Vec<AgentSession>, AppError> {
    ensure_main_window(window.label())?;
    state.ledger.list_sessions(include_archived.unwrap_or(false))
}

#[tauri::command]
pub fn agent_session_create(
    window: tauri::WebviewWindow,
    state: State<'_, AgentState>,
    input: CreateSessionInput,
) -> Result<AgentSession, AppError> {
    ensure_main_window(window.label())?;
    state.ledger.create_session(
        &input.title,
        &input.preferred_mode,
        input.bound_context_json.as_deref(),
        input.context_locked.unwrap_or(false),
    )
}

#[tauri::command]
pub fn agent_session_archive(
    window: tauri::WebviewWindow,
    state: State<'_, AgentState>,
    session_id: String,
    archived: bool,
) -> Result<AgentSession, AppError> {
    ensure_main_window(window.label())?;
    state.ledger.archive_session(&session_id, archived)
}

#[tauri::command]
pub fn agent_session_update_context(
    window: tauri::WebviewWindow,
    state: State<'_, AgentState>,
    input: UpdateSessionContextInput,
) -> Result<AgentSession, AppError> {
    ensure_main_window(window.label())?;
    let ctx_arg = input
        .bound_context_json
        .as_ref()
        .map(|inner| inner.as_deref());
    state.ledger.update_session_context(
        &input.session_id,
        input.title.as_deref(),
        input.preferred_mode.as_deref(),
        ctx_arg,
        input.context_locked,
    )
}

#[tauri::command]
pub fn agent_session_detail(
    window: tauri::WebviewWindow,
    state: State<'_, AgentState>,
    session_id: String,
) -> Result<AgentSessionDetail, AppError> {
    ensure_main_window(window.label())?;
    state.ledger.get_session_detail(&session_id)
}

#[tauri::command]
pub fn agent_run_begin(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, AgentState>,
    backend: State<'_, Backend>,
    input: BeginRunInput,
) -> Result<AgentRun, AppError> {
    ensure_main_window(window.label())?;
    let snapshot = sandbox::snapshot_account_identities(
        &backend.accounts,
        &backend.library,
        &input.source_ids,
    )?;
    let identities_json = serde_json::to_string(&snapshot)
        .map_err(|_| AppError::new("AGENT_INPUT", "账号快照序列化失败", false))?;
    let run = state.ledger.begin_run(
        &input.session_id,
        input.recipe_id.as_deref(),
        &input.subagent_kind,
        &identities_json,
    )?;
    let _token = state.register_run_token(&run.id);
    let _ = app.emit_to(
        "main",
        "agent:run-event",
        serde_json::json!({
            "type": "run_status_changed",
            "runId": run.id,
            "sessionId": run.session_id,
            "status": run.status,
        }),
    );
    Ok(run)
}

#[tauri::command]
pub fn agent_run_append_message(
    window: tauri::WebviewWindow,
    state: State<'_, AgentState>,
    input: AppendMessageInput,
) -> Result<AgentMessage, AppError> {
    ensure_main_window(window.label())?;
    state.ledger.append_message(
        &input.session_id,
        input.parent_id.as_deref(),
        &input.role,
        &input.parts_json,
        input.model_id.as_deref(),
        input.token_usage_json.as_deref(),
    )
}

#[tauri::command]
pub fn agent_run_finish(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, AgentState>,
    input: FinishRunInput,
) -> Result<AgentRun, AppError> {
    ensure_main_window(window.label())?;
    let run = state.ledger.update_run_status(
        &input.run_id,
        &input.status,
        input.error_code.as_deref(),
        input.error_message.as_deref(),
    )?;
    if matches!(
        run.status.as_str(),
        "completed" | "partial" | "failed" | "cancelled" | "stale"
    ) {
        state.clear_run_token(&run.id);
    }
    let _ = app.emit_to(
        "main",
        "agent:run-event",
        serde_json::json!({
            "type": "run_status_changed",
            "runId": run.id,
            "sessionId": run.session_id,
            "status": run.status,
        }),
    );
    Ok(run)
}

#[tauri::command]
pub fn agent_run_cancel(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, AgentState>,
    run_id: String,
) -> Result<AgentRun, AppError> {
    ensure_main_window(window.label())?;
    state.cancel_run_token(&run_id);
    let run = state.ledger.update_run_status(
        &run_id,
        "cancelled",
        Some("CANCELLED"),
        Some("用户已停止本次助手运行"),
    )?;
    let _ = app.emit_to(
        "main",
        "agent:run-event",
        serde_json::json!({
            "type": "run_status_changed",
            "runId": run.id,
            "sessionId": run.session_id,
            "status": run.status,
        }),
    );
    Ok(run)
}

#[tauri::command]
pub fn agent_issue_handles(
    window: tauri::WebviewWindow,
    state: State<'_, AgentState>,
    backend: State<'_, Backend>,
    run_id: String,
    items: Vec<HandleIssueItem>,
) -> Result<Vec<super::ledger::AgentResourceHandle>, AppError> {
    ensure_main_window(window.label())?;
    sandbox::issue_handles(&state.ledger, &backend.accounts, &backend.library, &run_id, &items)
}

#[tauri::command]
pub async fn agent_hygiene_hash_handles(
    window: tauri::WebviewWindow, app: tauri::AppHandle,
    run_id: String, handle_ids: Vec<String>,
) -> Result<Vec<super::hashing::DigestResult>, AppError> {
    ensure_main_window(window.label())?;
    tauri::async_runtime::spawn_blocking(move || {
        let agent = app.state::<AgentState>();
        let backend = app.state::<Backend>();
        super::hashing::hash_handles_with_backend(&agent.ledger, &backend, &run_id, &handle_ids)
    }).await.map_err(|_| AppError::new("AGENT_INTERNAL", "摘要线程异常中止", true))?
}

#[tauri::command]
pub fn agent_resolve_handle(
    window: tauri::WebviewWindow,
    state: State<'_, AgentState>,
    backend: State<'_, Backend>,
    run_id: String,
    handle_id: String,
) -> Result<super::ledger::AgentResourceHandle, AppError> {
    ensure_main_window(window.label())?;
    sandbox::resolve_handle(&state.ledger, &backend.accounts, &backend.library, &run_id, &handle_id)
}

#[tauri::command]
pub fn agent_wrap_untrusted(
    window: tauri::WebviewWindow,
    source: String,
    payload: String,
) -> Result<String, AppError> {
    ensure_main_window(window.label())?;
    Ok(sandbox::wrap_untrusted_tool_result(&source, &payload))
}

#[tauri::command]
pub fn agent_active_summary(
    window: tauri::WebviewWindow,
    state: State<'_, AgentState>,
) -> Result<AgentActiveSummary, AppError> {
    ensure_main_window(window.label())?;
    state.ledger.active_summary()
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanPreviewActionInput {
    pub kind: String,
    pub permission_level: String,
    pub source_handle_id: Option<String>,
    pub params_json: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanPreviewReceipt {
    pub run_id: String,
    pub plan_hash: String,
    pub action_count: usize,
}

#[tauri::command]
pub fn agent_plan_preview_validate(
    window: tauri::WebviewWindow,
    state: State<'_, AgentState>,
    backend: State<'_, Backend>,
    run_id: String,
    actions: Vec<PlanPreviewActionInput>,
) -> Result<PlanPreviewReceipt, AppError> {
    ensure_main_window(window.label())?;
    let _locked = sandbox::verify_run_identities(
        &state.ledger,
        &backend.accounts,
        &backend.library,
        &run_id,
    )?;
    for action in &actions {
        if !sandbox::is_allowed_action_kind(&action.kind) {
            return Err(AppError::new(
                "AGENT_FORBIDDEN_OPERATION",
                "动作不在允许清单内（L4 永久禁止操作）",
                false,
            ));
        }
        if let Some(handle_id) = &action.source_handle_id {
            sandbox::resolve_handle(
                &state.ledger,
                &backend.accounts,
                &backend.library,
                &run_id,
                handle_id,
            )?;
        }
    }
    let canonical = serde_json::to_string(
        &actions
            .iter()
            .map(|a| (&a.kind, &a.permission_level, &a.source_handle_id, &a.params_json))
            .collect::<Vec<_>>(),
    )
    .map_err(|_| AppError::new("AGENT_INPUT", "计划预览序列化失败", false))?;
    Ok(PlanPreviewReceipt {
        run_id: run_id.clone(),
        plan_hash: sandbox::compute_plan_hash(&run_id, &canonical),
        action_count: actions.len(),
    })
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanCreateActionInput {
    pub kind: String,
    pub permission_level: String,
    pub selected_by_user: Option<bool>,
    pub source_handle_id: Option<String>,
    pub target_scope_json: Option<String>,
    pub params_json: String,
    pub idempotency_key: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreatePlanInput {
    pub run_id: String,
    pub title: String,
    pub summary: String,
    pub risk_summary: String,
    pub actions: Vec<PlanCreateActionInput>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanCreateReceipt {
    pub plan: AgentPlan,
    pub actions: Vec<AgentPlanAction>,
}

#[tauri::command]
pub fn agent_plan_create(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, AgentState>,
    backend: State<'_, Backend>,
    input: CreatePlanInput,
) -> Result<PlanCreateReceipt, AppError> {
    ensure_main_window(window.label())?;
    if input.actions.is_empty() || input.actions.len() > 500 {
        return Err(AppError::new("AGENT_INPUT", "计划动作数量需在 1 到 500 条之间", false));
    }
    let _ = sandbox::verify_run_identities(
        &state.ledger,
        &backend.accounts,
        &backend.library,
        &input.run_id,
    )?;

    let mut normalized_actions = Vec::with_capacity(input.actions.len());
    for (idx, item) in input.actions.iter().enumerate() {
        if !sandbox::is_allowed_action_kind(&item.kind) {
            return Err(AppError::new(
                "AGENT_FORBIDDEN_OPERATION",
                "动作不在允许清单内（L4 永久禁止操作）",
                false,
            ));
        }
        if !matches!(item.permission_level.as_str(), "L1" | "L2" | "L3") {
            return Err(AppError::new("AGENT_INPUT", "无效的权限等级", false));
        }
        if let Some(hid) = &item.source_handle_id {
            sandbox::resolve_handle(
                &state.ledger,
                &backend.accounts,
                &backend.library,
                &input.run_id,
                hid,
            )?;
        }
        normalized_actions.push(AgentPlanAction {
            id: String::new(),
            plan_id: String::new(),
            seq: (idx + 1) as i64,
            kind: item.kind.clone(),
            permission_level: item.permission_level.clone(),
            selected_by_user: item.selected_by_user.unwrap_or(true),
            source_handle_id: item.source_handle_id.clone(),
            target_scope_json: item.target_scope_json.clone(),
            params_json: item.params_json.clone(),
            inverse_op_json: None,
            idempotency_key: item
                .idempotency_key
                .clone()
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| format!("act_{}_{}", input.run_id, uuid::Uuid::new_v4())),
        });
    }

    for action in &normalized_actions { super::share_import::validate_action(&state.ledger, &input.run_id, action)?; }

    let canonical = serde_json::to_string(
        &normalized_actions
            .iter()
            .map(|a| {
                (
                    &a.kind,
                    &a.permission_level,
                    &a.source_handle_id,
                    &a.target_scope_json,
                    &a.params_json,
                )
            })
            .collect::<Vec<_>>(),
    )
    .map_err(|_| AppError::new("AGENT_INPUT", "计划序列化失败", false))?;
    let plan_hash = sandbox::compute_plan_hash(&input.run_id, &canonical);

    let (plan, actions) = state.ledger.save_plan(
        &input.run_id,
        &plan_hash,
        &input.title,
        &input.summary,
        &input.risk_summary,
        &normalized_actions,
    )?;
    super::share_import::bind_plan(&state.ledger, &plan, &actions)?;
    let _ = state
        .ledger
        .update_run_status(&input.run_id, "awaiting_approval", None, None);
    let _ = app.emit_to(
        "main",
        "agent:run-event",
        serde_json::json!({
            "type": "plan_ready",
            "runId": input.run_id,
            "planId": plan.id,
            "planHash": plan.plan_hash,
            "diffCount": actions.len(),
        }),
    );
    Ok(PlanCreateReceipt { plan, actions })
}

fn emit_dirty_scopes(app: &tauri::AppHandle, dirty: &[DirtyScope]) {
    for scope in dirty { let _ = app.emit_to("main", "agent:directory-dirty", scope); }
}

fn emit_execution_events(app: &tauri::AppHandle, report: &PlanExecutionReport, dirty: &[DirtyScope]) {
    let _ = app.emit_to(
        "main",
        "agent:run-event",
        serde_json::json!({
            "type": "run_status_changed",
            "runId": report.run_id,
            "planId": report.plan_id,
            "status": report.run_status,
        }),
    );
    emit_dirty_scopes(app, dirty);
}

#[tauri::command]
pub async fn agent_plan_execute(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    plan_id: String,
    expected_hash: String,
    selected_action_ids: Vec<String>,
) -> Result<PlanExecutionReport, AppError> {
    ensure_main_window(window.label())?;
    let worker_app = app.clone();
    let (report, dirty) = tauri::async_runtime::spawn_blocking(move || {
        let agent = worker_app.state::<AgentState>();
        let backend = worker_app.state::<Backend>();
        let boxplayer = worker_app.state::<BoxPlayer>();
        let driver = RealDriveOpBackend::new(
            &backend.accounts,
            &backend.library,
            Some(&boxplayer),
            Some(&worker_app),
        );
        let report = executor::execute_approved_plan(
            &agent.ledger,
            &backend.accounts,
            &backend.library,
            &agent.budget,
            &driver,
            &plan_id,
            &expected_hash,
            &selected_action_ids,
        );
        (report, driver.drain_dirty_scopes())
    })
    .await
    .map_err(|_| AppError::new("AGENT_INTERNAL", "计划执行线程异常中止", true))?;
    if report.is_err() { emit_dirty_scopes(&app, &dirty); }
    let report = report?;
    if matches!(report.run_status.as_str(), "completed" | "partial" | "failed" | "stale") {
        app.state::<AgentState>().clear_run_token(&report.run_id);
    }
    emit_execution_events(&app, &report, &dirty);
    Ok(report)
}

#[tauri::command]
pub async fn agent_plan_reconcile(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    plan_id: String,
) -> Result<PlanExecutionReport, AppError> {
    ensure_main_window(window.label())?;
    let worker_app = app.clone();
    let (report, dirty) = tauri::async_runtime::spawn_blocking(move || {
        let agent = worker_app.state::<AgentState>();
        let backend = worker_app.state::<Backend>();
        let boxplayer = worker_app.state::<BoxPlayer>();
        let driver = RealDriveOpBackend::new(
            &backend.accounts,
            &backend.library,
            Some(&boxplayer),
            Some(&worker_app),
        );
        let report = executor::reconcile_plan_actions(
            &agent.ledger,
            &backend.accounts,
            &backend.library,
            &driver,
            &plan_id,
        ).and_then(|mut report| {
            super::share_import::restore_reconciled_receipts(&agent.ledger, &mut report)?;
            Ok(report)
        });
        (report, driver.drain_dirty_scopes())
    })
    .await
    .map_err(|_| AppError::new("AGENT_INTERNAL", "核销回读线程异常中止", true))?;
    if report.is_err() { emit_dirty_scopes(&app, &dirty); }
    let report = report?;
    if matches!(report.run_status.as_str(), "completed" | "partial") {
        app.state::<AgentState>().clear_run_token(&report.run_id);
    }
    emit_execution_events(&app, &report, &dirty);
    Ok(report)
}

#[tauri::command]
pub async fn agent_plan_undo(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    plan_id: String,
) -> Result<PlanExecutionReport, AppError> {
    ensure_main_window(window.label())?;
    let worker_app = app.clone();
    let (report, dirty) = tauri::async_runtime::spawn_blocking(move || {
        let agent = worker_app.state::<AgentState>();
        let backend = worker_app.state::<Backend>();
        let boxplayer = worker_app.state::<BoxPlayer>();
        let driver = RealDriveOpBackend::new(
            &backend.accounts,
            &backend.library,
            Some(&boxplayer),
            Some(&worker_app),
        );
        let report = executor::undo_plan_execution(
            &agent.ledger,
            &backend.accounts,
            &backend.library,
            &driver,
            &plan_id,
        );
        (report, driver.drain_dirty_scopes())
    })
    .await
    .map_err(|_| AppError::new("AGENT_INTERNAL", "撤销回退线程异常中止", true))?;
    if report.is_err() { emit_dirty_scopes(&app, &dirty); }
    let report = report?;
    emit_execution_events(&app, &report, &dirty);
    Ok(report)
}

/// Only `main` and `sources` may trigger metadata handoff; credentials never enter the payload.
#[tauri::command]
pub fn agent_handoff(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, AgentState>,
    seed: AgentHandoffSeed,
) -> Result<AgentHandoffReceipt, AppError> {
    if !matches!(window.label(), "main" | "sources") {
        return Err(AppError::new(
            "AGENT_WINDOW_FORBIDDEN",
            "当前窗口无权发起助手接力",
            false,
        ));
    }
    validate_handoff_seed(&seed)?;
    let mode = seed.preferred_mode.as_deref().unwrap_or("workspace");
    let session = state.ledger.create_session(
        &seed.title,
        mode,
        Some(&seed.bound_context_json),
        true,
    )?;
    let receipt = AgentHandoffReceipt {
        session,
        prompt: seed.prompt,
    };
    // Main handles its own IPC reply; only sources needs an event to cross windows.
    // Emitting to main for a main-origin request races that reply and submits twice.
    if window.label() == "sources" {
        let _ = app.emit_to("main", "agent:handoff", &receipt);
    }
    crate::show_main(&app);
    Ok(receipt)
}

#[tauri::command]
pub fn agent_recipe_list(
    window: tauri::WebviewWindow,
    state: State<'_, AgentState>,
) -> Result<Vec<AgentRecipe>, AppError> {
    ensure_main_window(window.label())?;
    state.ledger.list_recipes()
}

#[tauri::command]
pub fn agent_recipe_upsert(
    window: tauri::WebviewWindow,
    state: State<'_, AgentState>,
    input: UpsertRecipeInput,
) -> Result<AgentRecipe, AppError> {
    ensure_main_window(window.label())?;
    state.ledger.upsert_recipe(&input)
}

#[tauri::command]
pub fn agent_recipe_delete(
    window: tauri::WebviewWindow,
    state: State<'_, AgentState>,
    recipe_id: String,
) -> Result<bool, AppError> {
    ensure_main_window(window.label())?;
    state.ledger.delete_recipe(&recipe_id)
}

#[tauri::command]
pub fn agent_schedule_list(
    window: tauri::WebviewWindow,
    state: State<'_, AgentState>,
) -> Result<Vec<AgentSchedule>, AppError> {
    ensure_main_window(window.label())?;
    state.ledger.list_schedules()
}

#[tauri::command]
pub fn agent_schedule_upsert(
    window: tauri::WebviewWindow,
    state: State<'_, AgentState>,
    input: UpsertScheduleInput,
) -> Result<AgentSchedule, AppError> {
    ensure_main_window(window.label())?;
    let (normalized_slots_json, parsed_slots) =
        scheduler::normalize_beijing_slots_json(&input.cron_slots_json)?;
    let next_run_at = if input.enabled.unwrap_or(true) {
        scheduler::compute_next_slot_ms(&parsed_slots, now_ms())
    } else {
        None
    };
    let normalized = UpsertScheduleInput {
        cron_slots_json: normalized_slots_json,
        ..input
    };
    state.ledger.upsert_schedule(&normalized, next_run_at)
}

#[tauri::command]
pub fn agent_schedule_delete(
    window: tauri::WebviewWindow,
    state: State<'_, AgentState>,
    schedule_id: String,
) -> Result<bool, AppError> {
    ensure_main_window(window.label())?;
    state.ledger.delete_schedule(&schedule_id)
}

#[tauri::command]
pub fn agent_schedule_trigger_now(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, AgentState>,
    schedule_id: String,
) -> Result<AgentScheduleDueEvent, AppError> {
    ensure_main_window(window.label())?;
    let schedule = state
        .ledger
        .get_schedule(&schedule_id)?
        .ok_or_else(|| AppError::new("AGENT_SCHEDULE", "定时任务不存在", false))?;
    let recipe = state
        .ledger
        .get_recipe(&schedule.recipe_id)?
        .ok_or_else(|| AppError::new("AGENT_SCHEDULE", "关联的 Recipe 不存在", false))?;
    let now = now_ms();
    let event = AgentScheduleDueEvent {
        schedule_id: schedule.id,
        recipe_id: recipe.id,
        recipe_slug: recipe.slug,
        recipe_title: recipe.title,
        provider_id: recipe.provider_id,
        default_model_tier: recipe.default_model_tier,
        scope_json: schedule.scope_json,
        slot_key: format!("manual@{now}"),
        triggered_at: now,
        diff_only: true,
        manual: true,
    };
    let _ = app.emit_to("main", "agent:schedule-due", &event);
    Ok(event)
}

fn ensure_main_or_settings_window(label: &str) -> Result<(), AppError> {
    if matches!(label, "main" | "settings") {
        Ok(())
    } else {
        Err(AppError::new(
            "AGENT_WINDOW_FORBIDDEN",
            "仅主窗口或设置窗口允许管理本地 MCP 服务",
            false,
        ))
    }
}

pub fn build_mcp_approval_hook(app: tauri::AppHandle) -> ApprovalWakeupHook {
    std::sync::Arc::new(move |event: McpApprovalRequestedEvent| {
        let _ = app.emit_to("main", "agent:mcp-approval-requested", &event);
        crate::show_main(&app);
    })
}

#[tauri::command]
pub fn agent_index_upsert(
    window: tauri::WebviewWindow,
    state: State<'_, AgentState>,
    entries: Vec<IndexEntryInput>,
) -> Result<usize, AppError> {
    ensure_main_window(window.label())?;
    indexer::upsert_entries(&state.ledger, &entries)
}

#[tauri::command]
pub fn agent_index_replace_folder(
    window: tauri::WebviewWindow,
    state: State<'_, AgentState>,
    source_id: String,
    drive_id: String,
    parent_id: String,
    entries: Vec<IndexEntryInput>,
) -> Result<usize, AppError> {
    ensure_main_window(window.label())?;
    indexer::replace_folder_snapshot(&state.ledger, &source_id, &drive_id, &parent_id, &entries)
}

#[tauri::command]
pub fn agent_index_search(
    window: tauri::WebviewWindow,
    state: State<'_, AgentState>,
    query: IndexSearchQuery,
) -> Result<IndexSearchResult, AppError> {
    ensure_main_window(window.label())?;
    indexer::search_fts(&state.ledger, &query)
}

#[tauri::command]
pub fn agent_index_stats(
    window: tauri::WebviewWindow,
    state: State<'_, AgentState>,
) -> Result<Vec<SourceIndexStats>, AppError> {
    ensure_main_window(window.label())?;
    indexer::list_index_stats(&state.ledger)
}

#[tauri::command]
pub fn agent_index_clear_source(
    window: tauri::WebviewWindow,
    state: State<'_, AgentState>,
    source_id: String,
) -> Result<usize, AppError> {
    ensure_main_window(window.label())?;
    indexer::clear_source_index(&state.ledger, &source_id)
}

#[tauri::command]
pub async fn agent_relay_create(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, AgentState>,
    backend: State<'_, Backend>,
    input: CreateRelayJobInput,
) -> Result<AgentRelayJob, AppError> {
    ensure_main_window(window.label())?;
    let job = relay::create_relay_job(&state.ledger, &backend.accounts, &input)?;
    let job_id = job.id.clone();
    let worker_app = app.clone();
    let rt = tokio::runtime::Handle::current();
    let advanced = tauri::async_runtime::spawn_blocking(move || {
        let agent = worker_app.state::<AgentState>();
        let backend = worker_app.state::<Backend>();
        let driver = RealRelayDriver::new(&backend, rt);
        relay::step_relay_job(&agent.ledger, &driver, &job_id)
    })
    .await
    .map_err(|_| AppError::new("AGENT_INTERNAL", "跨盘搬运调度线程异常", true))??;
    let _ = app.emit_to("main", "agent:relay-updated", &advanced);
    Ok(advanced)
}

#[tauri::command]
pub fn agent_relay_list(
    window: tauri::WebviewWindow,
    state: State<'_, AgentState>,
) -> Result<Vec<AgentRelayJob>, AppError> {
    ensure_main_window(window.label())?;
    relay::list_relay_jobs(&state.ledger)
}

#[tauri::command]
pub async fn agent_relay_step(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    job_id: String,
) -> Result<AgentRelayJob, AppError> {
    ensure_main_window(window.label())?;
    let worker_app = app.clone();
    let rt = tokio::runtime::Handle::current();
    let job = tauri::async_runtime::spawn_blocking(move || {
        let agent = worker_app.state::<AgentState>();
        let backend = worker_app.state::<Backend>();
        let driver = RealRelayDriver::new(&backend, rt);
        relay::step_relay_job(&agent.ledger, &driver, &job_id)
    })
    .await
    .map_err(|_| AppError::new("AGENT_INTERNAL", "跨盘搬运推进线程异常", true))??;
    let _ = app.emit_to("main", "agent:relay-updated", &job);
    Ok(job)
}

#[tauri::command]
pub async fn agent_relay_pause(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    job_id: String,
) -> Result<AgentRelayJob, AppError> {
    ensure_main_window(window.label())?;
    let worker_app = app.clone();
    let rt = tokio::runtime::Handle::current();
    let job = tauri::async_runtime::spawn_blocking(move || {
        let agent = worker_app.state::<AgentState>();
        let backend = worker_app.state::<Backend>();
        let driver = RealRelayDriver::new(&backend, rt);
        relay::pause_relay_job(&agent.ledger, &driver, &job_id)
    })
    .await
    .map_err(|_| AppError::new("AGENT_INTERNAL", "跨盘搬运暂停线程异常", true))??;
    let _ = app.emit_to("main", "agent:relay-updated", &job);
    Ok(job)
}

#[tauri::command]
pub async fn agent_relay_resume(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    job_id: String,
) -> Result<AgentRelayJob, AppError> {
    ensure_main_window(window.label())?;
    let worker_app = app.clone();
    let rt = tokio::runtime::Handle::current();
    let job = tauri::async_runtime::spawn_blocking(move || {
        let agent = worker_app.state::<AgentState>();
        let backend = worker_app.state::<Backend>();
        let driver = RealRelayDriver::new(&backend, rt);
        relay::resume_relay_job(&agent.ledger, &driver, &job_id)
    })
    .await
    .map_err(|_| AppError::new("AGENT_INTERNAL", "跨盘搬运续传线程异常", true))??;
    let _ = app.emit_to("main", "agent:relay-updated", &job);
    Ok(job)
}

#[tauri::command]
pub async fn agent_relay_cancel(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    job_id: String,
) -> Result<AgentRelayJob, AppError> {
    ensure_main_window(window.label())?;
    let worker_app = app.clone();
    let rt = tokio::runtime::Handle::current();
    let job = tauri::async_runtime::spawn_blocking(move || {
        let agent = worker_app.state::<AgentState>();
        let backend = worker_app.state::<Backend>();
        let driver = RealRelayDriver::new(&backend, rt);
        relay::cancel_relay_job(&agent.ledger, &driver, &job_id)
    })
    .await
    .map_err(|_| AppError::new("AGENT_INTERNAL", "跨盘搬运取消线程异常", true))??;
    let _ = app.emit_to("main", "agent:relay-updated", &job);
    Ok(job)
}

#[tauri::command]
pub fn agent_mcp_status(
    window: tauri::WebviewWindow,
    state: State<'_, AgentState>,
    shell: State<'_, ShellState>,
) -> Result<McpServerStatus, AppError> {
    ensure_main_or_settings_window(window.label())?;
    let enabled_setting = shell
        .store
        .lock()
        .map(|s| s.current.local_mcp_enabled)
        .unwrap_or(false);
    Ok(state.mcp.status(&state.ledger, enabled_setting))
}

#[tauri::command]
pub async fn agent_mcp_set_enabled(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, AgentState>,
    shell: State<'_, ShellState>,
    enabled: bool,
    port: Option<u16>,
) -> Result<McpServerStatus, AppError> {
    ensure_main_or_settings_window(window.label())?;
    let requested_port = {
        let mut store = shell
            .store
            .lock()
            .map_err(|_| AppError::new("SETTINGS_LOCK", "设置存储不可用", true))?;
        let target_port = port.unwrap_or(store.current.local_mcp_port);
        let rev = store.current.revision;
        let next = store.prepare(
            rev,
            crate::settings::SettingsPatch {
                local_mcp_enabled: Some(enabled),
                local_mcp_port: Some(target_port),
                ..Default::default()
            },
        )?;
        store.commit(next)?;
        target_port
    };

    if enabled {
        let sources_provider = mcp_server::make_app_sources_provider(app.clone());
        let hook = build_mcp_approval_hook(app);
        state
            .mcp
            .start(state.ledger.clone(), requested_port, sources_provider, hook)
            .await
    } else {
        state.mcp.stop().await;
        Ok(state.mcp.status(&state.ledger, false))
    }
}

#[tauri::command]
pub fn agent_mcp_rotate_token(
    window: tauri::WebviewWindow,
    state: State<'_, AgentState>,
    shell: State<'_, ShellState>,
) -> Result<McpServerStatus, AppError> {
    ensure_main_or_settings_window(window.label())?;
    let _fresh = state.mcp.rotate_token();
    let enabled_setting = shell
        .store
        .lock()
        .map(|s| s.current.local_mcp_enabled)
        .unwrap_or(false);
    Ok(state.mcp.status(&state.ledger, enabled_setting))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn enforces_main_window_isolation() {
        assert!(ensure_main_window("main").is_ok());
        for forbidden in ["sources", "player", "music", "reader", "settings", "preview", "lyrics"] {
            let err = ensure_main_window(forbidden).unwrap_err();
            assert_eq!(err.code, "AGENT_WINDOW_FORBIDDEN");
        }
    }

    #[test]
    fn validates_handoff_seed_metadata() {
        let valid = AgentHandoffSeed {
            title: "搜索结果接力".into(),
            prompt: Some("筛选 4K".into()),
            preferred_mode: Some("workspace".into()),
            bound_context_json: "{\"origin\":\"global_search\"}".into(),
        };
        assert!(validate_handoff_seed(&valid).is_ok());

        let invalid_json = AgentHandoffSeed {
            title: "bad".into(),
            prompt: None,
            preferred_mode: None,
            bound_context_json: "[1,2,3]".into(),
        };
        assert!(validate_handoff_seed(&invalid_json).is_err());
    }
}
