use super::{
    ledger::{AgentActionReceipt, AgentLedger, AgentPlanAction, AgentResourceHandle},
    middleware::{check_provider_capability, redact_secrets, RunBudgetTracker},
    sandbox,
};
use crate::{accounts::Accounts, settings::AppError, storage::Library};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LiveItemStat {
    pub file_id: String,
    pub parent_id: String,
    pub name: String,
    pub is_dir: bool,
    pub size: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ExecOutcome {
    Succeeded {
        verification_json: Option<String>,
        created_id: Option<String>,
        relocated_id: Option<String>,
    },
    TimeoutReconcile { reason: String },
}

pub trait DriveOpBackend {
    /// A complete live read, not a cached listing. Unknown/unavailable is an
    /// error: successful mkdir receipts must not authorize deleting later files.
    fn directory_is_empty(&self, _handle: &AgentResourceHandle) -> Result<bool, AppError> {
        Err(AppError::new("AGENT_UNDO_VERIFY_UNAVAILABLE", "无法实时确认新建目录为空，已停止撤销", false))
    }
    fn verify_content_snapshot(&self, _handle: &AgentResourceHandle, _expected_sha256: &str) -> Result<bool, AppError> {
        Err(AppError::new("AGENT_CONTENT_VERIFY_UNAVAILABLE", "此来源暂不能实时复核文档 SHA-256，已阻止执行旧内容生成的命名建议", false))
    }
    fn verify_duplicate_snapshot(&self, _handle: &AgentResourceHandle, _sha256: &str) -> Result<bool, AppError> {
        Err(AppError::new("AGENT_CONTENT_VERIFY_UNAVAILABLE", "无法实时复核重复副本，已阻止清理", false))
    }
    fn stat_item(&self, handle: &AgentResourceHandle) -> Result<Option<LiveItemStat>, AppError>;
    fn execute_action(
        &self,
        action: &AgentPlanAction,
        handle: Option<&AgentResourceHandle>,
    ) -> Result<ExecOutcome, AppError>;
    fn verify_action_landed(
        &self,
        action: &AgentPlanAction,
        handle: Option<&AgentResourceHandle>,
    ) -> Result<bool, AppError>;
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanExecutionReport {
    pub plan_id: String,
    pub run_id: String,
    pub run_status: String,
    pub receipts: Vec<AgentActionReceipt>,
}

pub fn execute_approved_plan(
    ledger: &AgentLedger,
    accounts: &Accounts,
    library: &Library,
    budget: &RunBudgetTracker,
    backend: &dyn DriveOpBackend,
    plan_id: &str,
    expected_hash: &str,
    selected_action_ids: &[String],
) -> Result<PlanExecutionReport, AppError> {
    let (plan, _) = ledger
        .get_plan_with_actions(plan_id)?
        .ok_or_else(|| AppError::new("AGENT_PLAN_MISSING", "计划不存在", false))?;

    ledger.approve_plan(plan_id, expected_hash, selected_action_ids)?;
    let (_plan, actions) = ledger
        .get_plan_with_actions(plan_id)?
        .ok_or_else(|| AppError::new("AGENT_PLAN_MISSING", "计划不存在", false))?;

    let locked = sandbox::verify_run_identities(ledger, accounts, library, &plan.run_id)?;
    if ledger.get_run(&plan.run_id)?.is_some_and(|run|run.subagent_kind=="mcp_external") {
        for action in actions.iter().filter(|a|a.selected_by_user&&a.kind=="mkdir") {
            let scope:Value=serde_json::from_str(action.target_scope_json.as_deref().unwrap_or("{}")).map_err(|_|AppError::new("AGENT_SOURCE_UNBOUND","外部提案来源无效",false))?;
            if scope["sourceId"].as_str().is_none_or(|id|!locked.contains_key(id)){return Err(AppError::new("AGENT_SOURCE_UNBOUND","旧外部提案未绑定账号身份，请重新提交审批",false));}
        }
    }
    let _ = ledger.update_run_status(&plan.run_id, "executing", None, None)?;

    let mut has_reconciling = false;
    let mut has_failure = false;
    let mut created_dirs: HashMap<String, String> = HashMap::new();
    let mut relocated_handles: HashMap<String, (String, String, String)> = HashMap::new();

    for action in &actions {
        // Previously verified effects still exist even if the next approval selects only a dependent action.
        if let Some(existing) = ledger.find_receipt_by_idempotency(&action.idempotency_key)? {
            if existing.status == "succeeded" {
                if let Err(err) = restore_successful_effect(ledger, accounts, library, &plan.run_id, action, &existing, &mut created_dirs, &mut relocated_handles) {
                    // Identity failures already set a sticky stale status in the sandbox.
                    if err.code == "AGENT_RECEIPT_CHAIN_INVALID" {
                        ledger.update_run_status(&plan.run_id, "failed", Some(&err.code), Some(&err.message))?;
                    }
                    return Err(err);
                }
                continue;
            }
            if matches!(existing.status.as_str(), "running" | "reconciling") {
                ledger.update_run_status(&plan.run_id, "reconciling", Some("AGENT_ACTION_UNSETTLED"), Some("此前动作仍待核销，已停止后续写入"))?;
                return Err(AppError::new("AGENT_ACTION_UNSETTLED", "此前动作仍待核销，不能重复写入或继续依赖动作", true));
            }
        }
        if !action.selected_by_user { continue; }
        if !sandbox::is_allowed_action_kind(&action.kind) {
            let _ = ledger.update_run_status(
                &plan.run_id,
                "failed",
                Some("AGENT_FORBIDDEN_OPERATION"),
                Some("包含 L4 禁止操作"),
            );
            return Err(AppError::new(
                "AGENT_FORBIDDEN_OPERATION",
                "动作不在允许清单内（L4 永久禁止操作）",
                false,
            ));
        }

        let raw_handle = match &action.source_handle_id {
            Some(hid) => Some(sandbox::resolve_handle(ledger, accounts, library, &plan.run_id, hid)?),
            None => None,
        };
        let handle = raw_handle.as_ref().map(|h| apply_handle_redirect(h, &relocated_handles));

        if let Some(h) = &handle {
            if let Err(err) = check_provider_capability(&h.provider_id, &action.kind) {
                let _ = ledger.upsert_receipt(
                    &action.id,
                    &plan.run_id,
                    &action.idempotency_key,
                    "failed",
                    None,
                    None,
                    Some(&err.message),
                );
                let _ = ledger.update_run_status(
                    &plan.run_id,
                    "failed",
                    Some(&err.code),
                    Some(&err.message),
                );
                return Err(err);
            }
            let live = backend.stat_item(h).map_err(|err| {
                let _ = ledger.update_run_status(&plan.run_id, "failed", Some(&err.code), Some(&redact_secrets(&err.message)));
                err
            })?;
            let matches_snapshot = live.as_ref().is_some_and(|st| matches_snapshot(h, st));
            let content_matches = if matches_snapshot { verify_action_content(backend, h, &action.params_json, &action.kind).map_err(|err| {
                let _ = ledger.update_run_status(&plan.run_id, "failed", Some(&err.code), Some(&redact_secrets(&err.message)));
                err
            })? } else { true };
            if !matches_snapshot || !content_matches {
                let reason = if !matches_snapshot {
                    "Pre-flight 检查发现远端文件状态已变化或文件已移除"
                } else {
                    "Pre-flight 检查发现远端文件内容摘要已变化"
                };
                let _ = ledger.upsert_receipt(
                    &action.id,
                    &plan.run_id,
                    &action.idempotency_key,
                    "failed",
                    None,
                    None,
                    Some(reason),
                );
                let _ = ledger.update_run_status(
                    &plan.run_id,
                    "stale",
                    Some("AGENT_PREFLIGHT_STALE"),
                    Some("目标文件在执行前已变化，计划已中止"),
                );
                return Err(AppError::new(
                    "AGENT_PREFLIGHT_STALE",
                    "目标文件在执行前已变化，计划已标为 stale",
                    false,
                ));
            }
        }

        if let Err(err) = budget.consume_write_budget(&plan.run_id) {
            let _ = ledger.upsert_receipt(
                &action.id,
                &plan.run_id,
                &action.idempotency_key,
                "failed",
                None,
                None,
                Some(&err.message),
            );
            let _ = ledger.update_run_status(
                &plan.run_id,
                "failed",
                Some(&err.code),
                Some(&err.message),
            );
            return Err(err);
        }

        let preflight_json = handle
            .as_ref()
            .map(|h| {
                json!({
                    "fileId": h.file_id,
                    "parentId": h.parent_id,
                    "name": h.name,
                    "isDir": h.is_dir,
                    "size": h.size,
                })
                .to_string()
            });

        let resolved_action = match resolve_dynamic_action_params(action, &created_dirs) {
            Ok(act) => act,
            Err(err) => {
                has_failure = true;
                ledger.upsert_receipt(
                    &action.id,
                    &plan.run_id,
                    &action.idempotency_key,
                    "failed",
                    preflight_json.as_deref(),
                    None,
                    Some(&err.message),
                )?;
                continue;
            }
        };

        if action.inverse_op_json.is_none() {
            if let Some(inv) = build_inverse_op(&resolved_action, handle.as_ref(), None) {
                ledger.update_action_inverse_op(&action.id, &inv)?;
            }
        }

        ledger.upsert_receipt(
            &action.id,
            &plan.run_id,
            &action.idempotency_key,
            "running",
            preflight_json.as_deref(),
            None,
            None,
        )?;

        // Budget throttling and ledger writes can yield to external changes. Recheck before dispatch.
        sandbox::verify_run_identities(ledger, accounts, library, &plan.run_id)?;
        if let Some(h) = &handle {
            let final_live = backend.stat_item(h).map_err(|err| {
                let safe = redact_secrets(&err.message);
                let _ = ledger.upsert_receipt(&action.id, &plan.run_id, &action.idempotency_key, "failed", None, None, Some(&safe));
                let _ = ledger.update_run_status(&plan.run_id, "failed", Some(&err.code), Some(&safe));
                err
            })?;
            if !final_live.as_ref().is_some_and(|live| matches_snapshot(h, live)) {
                ledger.upsert_receipt(&action.id, &plan.run_id, &action.idempotency_key, "failed", None, None, Some("写入前复查发现文件已变化"))?;
                ledger.update_run_status(&plan.run_id, "stale", Some("AGENT_PREFLIGHT_STALE"), Some("写入前文件已变化，已停止执行"))?;
                return Err(AppError::new("AGENT_PREFLIGHT_STALE", "写入前文件已变化，已停止执行", false));
            }
        }

        // Re-read duplicate and retained copy AFTER budget throttling and ledger work,
        // immediately before the write; neither the listing nor the scan hash is a live check.
        if let Some(h) = &handle {
            let verified = verify_empty_cleanup(backend, &resolved_action, h)
                .and_then(|_| verify_duplicate_pair(ledger, accounts, library, backend, &plan.run_id, &resolved_action, h, &actions));
            if !matches!(verified, Ok(true)) {
                let err = verified.err().unwrap_or_else(|| AppError::new("AGENT_PREFLIGHT_STALE", "重复副本或保留副本内容已变化，已阻止清理", false));
                let _ = ledger.upsert_receipt(&action.id, &plan.run_id, &action.idempotency_key, "failed", preflight_json.as_deref(), None, Some(&err.message));
                let _ = ledger.update_run_status(&plan.run_id, "stale", Some(&err.code), Some(&err.message));
                return Err(err);
            }
        }

        sandbox::verify_run_identities(ledger, accounts, library, &plan.run_id)?;
        match backend.execute_action(&resolved_action, handle.as_ref()) {
            Ok(ExecOutcome::Succeeded {
                verification_json,
                created_id,
                relocated_id,
            }) => {
                // This marks provider acknowledgement, not completion: postflight and
                // the durable success receipt still have to be verified below.
                log::info!("agent write acknowledged: action_id={} kind={}", action.id, action.kind);
                if resolved_action.kind == "mkdir" {
                    if let Some(cid) = &created_id {
                        created_dirs.insert(action.id.clone(), cid.clone());
                        if let Ok(p) = serde_json::from_str::<Value>(&resolved_action.params_json) {
                            if let Some(dir_key) = p["dirKey"].as_str().filter(|s| !s.is_empty()) {
                                created_dirs.insert(dir_key.to_string(), cid.clone());
                            }
                        }
                        let inv = json!({
                            "kind": "trash",
                            "fileId": cid,
                        })
                        .to_string();
                        let _ = ledger.update_action_inverse_op(&action.id, &inv);
                    }
                }
                let mut verification = verification_json.as_deref()
                    .and_then(|raw| serde_json::from_str::<Value>(raw).ok()).unwrap_or_else(|| json!({}));
                if !verification.is_object() { verification = json!({"backendResult":verification}); }
                if let Some(h) = handle.as_ref().filter(|_| matches!(resolved_action.kind.as_str(), "rename" | "move")) {
                    // Cloud IDs commonly stay unchanged. The expected transition comes from the approved
                    // action, never from adopting whatever the current listing happens to contain.
                    let next = handle_after_op(&resolved_action, h, relocated_id.as_deref().unwrap_or(&h.file_id));
                    if let Some(inv) = build_inverse_op(&resolved_action, Some(h), Some(&next.file_id)) {
                        ledger.update_action_inverse_op(&action.id, &inv)?;
                    }
                    let mut postflight = backend.stat_item(&next);
                    // A completed Quark move can briefly precede its file-info/parent-list
                    // view. Only reread: never submit the acknowledged write again, and
                    // never replace the approved expected state with observed metadata.
                    if resolved_action.kind == "move" && matches!(next.provider_id.as_str(), "quark" | "guangya") {
                        for delay_ms in [250, 500, 1000, 1500] {
                            if postflight.as_ref().ok().and_then(|live| live.as_ref()).is_some_and(|live| matches_snapshot(&next, live)) { break; }
                            std::thread::sleep(std::time::Duration::from_millis(delay_ms));
                            sandbox::verify_run_identities(ledger, accounts, library, &plan.run_id)?;
                            postflight = backend.stat_item(&next);
                        }
                    }
                    if !postflight.as_ref().ok().and_then(|live| live.as_ref()).is_some_and(|live| matches_snapshot(&next, live)) {
                        // The write was acknowledged, but its resulting state is unknown/changed. Do not
                        // let a dependent action run or claim an unverified snapshot as succeeded.
                        ledger.upsert_receipt(&action.id, &plan.run_id, &action.idempotency_key, "reconciling", None, Some(&verification.to_string()), Some("写入已返回，但无法核对预期结果，已停止依赖动作"))?;
                        ledger.update_run_status(&plan.run_id, "reconciling", Some("AGENT_POSTFLIGHT_UNVERIFIED"), Some("写入结果需要核销，已停止依赖动作"))?;
                        return Err(AppError::new("AGENT_POSTFLIGHT_UNVERIFIED", "写入结果需要核销，已停止依赖动作", true));
                    }
                    verification["agentVerifiedSnapshot"] = snapshot_json(&next);
                    relocated_handles.insert(h.handle_id.clone(), (next.file_id, next.parent_id, next.name));
                }
                ledger.upsert_receipt(
                    &action.id,
                    &plan.run_id,
                    &action.idempotency_key,
                    "succeeded",
                    None,
                    Some(&verification.to_string()),
                    None,
                )?;
            }
            Ok(ExecOutcome::TimeoutReconcile { reason }) => {
                has_reconciling = true;
                let safe_reason = redact_secrets(&reason);
                ledger.upsert_receipt(
                    &action.id,
                    &plan.run_id,
                    &action.idempotency_key,
                    "reconciling",
                    None,
                    None,
                    Some(&safe_reason),
                )?;
                break; // Never dispatch dependent actions while an earlier result remains unknown.
            }
            Err(err) => {
                has_failure = true;
                let safe_err = redact_secrets(&err.message);
                ledger.upsert_receipt(
                    &action.id,
                    &plan.run_id,
                    &action.idempotency_key,
                    "failed",
                    None,
                    None,
                    Some(&safe_err),
                )?;
            }
        }
    }

    let final_status = if has_reconciling {
        "reconciling"
    } else if has_failure {
        "partial"
    } else {
        "completed"
    };
    let _ = ledger.update_run_status(&plan.run_id, final_status, None, None)?;
    let receipts = ledger.list_plan_receipts(plan_id)?;
    Ok(PlanExecutionReport {
        plan_id: plan_id.to_string(),
        run_id: plan.run_id,
        run_status: final_status.to_string(),
        receipts,
    })
}

pub fn reconcile_plan_actions(
    ledger: &AgentLedger,
    accounts: &Accounts,
    library: &Library,
    backend: &dyn DriveOpBackend,
    plan_id: &str,
) -> Result<PlanExecutionReport, AppError> {
    let (plan, actions) = ledger
        .get_plan_with_actions(plan_id)?
        .ok_or_else(|| AppError::new("AGENT_PLAN_MISSING", "计划不存在", false))?;

    let mut all_ok = true;
    let mut unresolved = false;
    let mut created_dirs = HashMap::new();
    let mut redirects = HashMap::new();
    for action in actions {
        let Some(rcpt) = ledger.find_receipt_by_idempotency(&action.idempotency_key)? else {
            if action.selected_by_user { all_ok = false; }
            continue;
        };
        if rcpt.status != "reconciling" {
            if rcpt.status == "succeeded" {
                restore_successful_effect(ledger, accounts, library, &plan.run_id, &action, &rcpt, &mut created_dirs, &mut redirects)?;
            }
            if action.selected_by_user && rcpt.status != "succeeded" {
                all_ok = false;
            }
            continue;
        }
        let original = match &action.source_handle_id {
            Some(hid) => Some(sandbox::resolve_handle(ledger, accounts, library, &plan.run_id, hid)?),
            None => None,
        };
        let handle = original.as_ref().map(|h| apply_handle_redirect(h, &redirects));
        let resolved = resolve_dynamic_action_params(&action, &created_dirs)?;
        let expected = handle.as_ref().filter(|_| matches!(resolved.kind.as_str(), "rename" | "move")).map(|h| {
            let inverse: Value = serde_json::from_str(action.inverse_op_json.as_deref().unwrap_or("{}")).unwrap_or(Value::Null);
            let id = if h.provider_id == "local" { inverse["fileId"].as_str().unwrap_or(&h.file_id) } else { &h.file_id };
            handle_after_op(&resolved, h, id)
        });
        let snapshot_ok = match &expected {
            Some(h) => backend.stat_item(h)?.as_ref().is_some_and(|live| matches_snapshot(h, live)) && verify_action_content(backend, h, &resolved.params_json, &resolved.kind)?,
            None => true,
        };
        if snapshot_ok && backend.verify_action_landed(&resolved, handle.as_ref())? {
            let mut verification: Value = serde_json::from_str(rcpt.verification_json.as_deref().unwrap_or("{}")).unwrap_or_else(|_| json!({}));
            if !verification.is_object() { verification = json!({}); }
            verification["reconciled"] = json!(true);
            if let Some(h) = &expected {
                verification["agentVerifiedSnapshot"] = snapshot_json(h);
                redirects.insert(h.handle_id.clone(), (h.file_id.clone(), h.parent_id.clone(), h.name.clone()));
            }
            ledger.upsert_receipt(
                &action.id,
                &plan.run_id,
                &action.idempotency_key,
                "succeeded",
                None,
                Some(&verification.to_string()),
                None,
            )?;
        } else {
            all_ok = false;
            unresolved = true;
            ledger.upsert_receipt(
                &action.id,
                &plan.run_id,
                &action.idempotency_key,
                "reconciling",
                None,
                None,
                Some("回读尚不能确认写入结果，请稍后重新核销；不会重复写入"),
            )?;
        }
    }

    let final_status = if unresolved { "reconciling" } else if all_ok { "completed" } else { "partial" };
    let _ = ledger.update_run_status(&plan.run_id, final_status, None, None)?;
    let receipts = ledger.list_plan_receipts(plan_id)?;
    Ok(PlanExecutionReport {
        plan_id: plan_id.to_string(),
        run_id: plan.run_id,
        run_status: final_status.to_string(),
        receipts,
    })
}

pub fn undo_plan_execution(
    ledger: &AgentLedger,
    accounts: &Accounts,
    library: &Library,
    backend: &dyn DriveOpBackend,
    plan_id: &str,
) -> Result<PlanExecutionReport, AppError> {
    let (plan, mut actions) = ledger
        .get_plan_with_actions(plan_id)?
        .ok_or_else(|| AppError::new("AGENT_PLAN_MISSING", "计划不存在", false))?;
    for action in &actions {
        if ledger.find_receipt_by_idempotency(&action.idempotency_key)?
            .is_some_and(|receipt| matches!(receipt.status.as_str(), "running" | "pending" | "reconciling")) {
            return Err(AppError::new("AGENT_ACTION_UNSETTLED", "存在尚未核销的动作，请先确认云端结果，再安全撤销", true));
        }
    }
    let locked = sandbox::verify_run_identities_for_undo(ledger, accounts, library, &plan.run_id)?;

    let mut reverted_any = false;
    let mut inverse_move_acknowledged = false;
    actions.sort_by(|a, b| b.seq.cmp(&a.seq));
    for action in actions {
        let Some(rcpt) = ledger.find_receipt_by_idempotency(&action.idempotency_key)? else {
            continue;
        };
        if rcpt.status != "succeeded" {
            if rcpt.status == "reverted" && action.kind == "move" {
                inverse_move_acknowledged = true;
            }
            continue;
        }
        if rcpt.action_id != action.id || rcpt.run_id != plan.run_id {
            return Err(AppError::new("AGENT_UNDO_STALE", "撤销回执与原动作不匹配", false));
        }
        let Some(inv_raw) = &action.inverse_op_json else {
            continue;
        };
        let inv: Value = serde_json::from_str(inv_raw)
            .map_err(|_| AppError::new("AGENT_DATABASE", "反向操作账本损坏", false))?;
        let inv_kind = inv["kind"].as_str().unwrap_or("");
        if !matches!((action.kind.as_str(), inv_kind), ("mkdir", "trash") | ("rename", "rename") | ("move", "move")) {
            return Err(AppError::new("AGENT_UNDO_STALE", "反向操作与原动作不匹配，已停止撤销", false));
        }
        let mut handle = if action.kind == "mkdir" {
            Some(created_directory_undo_handle(accounts, library, &plan.run_id, &action, &rcpt, &inv, &locked)?)
        } else { match &action.source_handle_id {
            Some(hid) => Some(sandbox::resolve_handle_for_undo(ledger, accounts, library, &plan.run_id, hid)?),
            None => return Err(AppError::new("AGENT_UNDO_STALE", "撤销动作缺少原始资源句柄", false)),
        }};
        if let Some(h) = &handle {
            if locked.get(&h.source_id) != Some(&h.account_identity) {
                return Err(AppError::new("AGENT_IDENTITY_STALE", "撤销来源不属于任务锁定的账号范围", false));
            }
            if let Some(raw) = &action.target_scope_json {
                let scope: Value = serde_json::from_str(raw).map_err(|_| AppError::new("AGENT_UNDO_STALE", "撤销范围格式无效", false))?;
                if scope["sourceId"].as_str() != Some(&h.source_id)
                    || scope.get("providerId").is_some_and(|p| p.as_str() != Some(&h.provider_id))
                    || scope.get("driveId").is_some_and(|p| p.as_str() != Some(&h.drive_id)) {
                    return Err(AppError::new("AGENT_UNDO_STALE", "撤销范围与原资源不匹配", false));
                }
            }
        }
        // Recheck the actual account generation before every inverse write.
        sandbox::verify_run_identities_for_undo(ledger, accounts, library, &plan.run_id)?;
        if let Some(h) = &handle {
            let mut expected = h.clone();
            if action.kind != "mkdir" {
                expected.file_id = inv["fileId"].as_str().unwrap_or(&h.file_id).to_string();
                expected.name = inv["expected"]["name"].as_str()
                    .map(str::to_string).unwrap_or_else(|| next_name_after_op(&action, h));
                expected.parent_id = inv["expected"]["parentId"].as_str()
                    .map(str::to_string).unwrap_or_else(|| next_parent_after_op(&action, h, &expected.file_id));
                expected.size = inv["expected"]["size"].as_i64().unwrap_or(h.size);
                expected.is_dir = inv["expected"]["isDir"].as_bool().unwrap_or(h.is_dir);
            }
            check_provider_capability(&expected.provider_id, inv_kind)?;
            let mut live = backend.stat_item(&expected);
            if inverse_move_acknowledged && matches!(expected.provider_id.as_str(), "quark" | "guangya") {
                for delay_ms in [250, 500, 1000, 1500] {
                    if live.as_ref().ok().and_then(|value|value.as_ref()).is_some_and(|value|matches_snapshot(&expected,value)) { break; }
                    std::thread::sleep(std::time::Duration::from_millis(delay_ms));
                    sandbox::verify_run_identities_for_undo(ledger, accounts, library, &plan.run_id)?;
                    live = backend.stat_item(&expected);
                }
            }
            let live_matches = live.map_err(|err| {
                let _ = ledger.update_run_status(&plan.run_id, "failed", Some(&err.code), Some(&redact_secrets(&err.message)));
                err
            })?.as_ref().is_some_and(|live| matches_snapshot(&expected, live));
            let content_matches = if live_matches { verify_action_content(backend, &expected, inv_raw, inv_kind).map_err(|err| {
                let _ = ledger.update_run_status(&plan.run_id, "failed", Some(&err.code), Some(&redact_secrets(&err.message)));
                err
            })? } else { true };
            if !live_matches || !content_matches {
                ledger.update_run_status(&plan.run_id, "stale", Some("AGENT_UNDO_STALE"),
                    Some("文件在执行后已被外部修改或移除，已停止撤销"))?;
                return Err(AppError::new("AGENT_UNDO_STALE", "文件在执行后已变化，无法安全撤销，请重新检查目录", false));
            }
            if action.kind == "mkdir" && !backend.directory_is_empty(&expected)? {
                ledger.update_run_status(&plan.run_id, "stale", Some("AGENT_UNDO_STALE"), Some("新建目录包含内容，已停止撤销"))?;
                return Err(AppError::new("AGENT_UNDO_STALE", "新建目录已非空，无法安全撤销", false));
            }
            if action.kind == "mkdir" && !backend.stat_item(&expected)?.as_ref().is_some_and(|live| matches_snapshot(&expected, live)) {
                ledger.update_run_status(&plan.run_id, "stale", Some("AGENT_UNDO_STALE"), Some("新建目录在空性检查后已变化，已停止撤销"))?;
                return Err(AppError::new("AGENT_UNDO_STALE", "新建目录已变化，无法安全撤销", false));
            }
            handle = Some(expected);
        }
        let undo_action = AgentPlanAction {
            id: format!("{}_undo", action.id),
            plan_id: action.plan_id.clone(),
            seq: action.seq,
            kind: inv_kind.to_string(),
            permission_level: action.permission_level.clone(),
            selected_by_user: true,
            source_handle_id: action.source_handle_id.clone(),
            target_scope_json: action.target_scope_json.clone(),
            params_json: inv_raw.clone(),
            inverse_op_json: None,
            idempotency_key: format!("{}:undo", action.idempotency_key),
        };
        sandbox::verify_run_identities_for_undo(ledger, accounts, library, &plan.run_id)?;
        match backend.execute_action(&undo_action, handle.as_ref())? {
            ExecOutcome::Succeeded { verification_json, .. } => {
                inverse_move_acknowledged = inv_kind == "move";
                reverted_any = true;
                ledger.upsert_receipt(
                    &action.id,
                    &plan.run_id,
                    &action.idempotency_key,
                    "reverted",
                    None,
                    verification_json.as_deref(),
                    None,
                )?;
            }
            ExecOutcome::TimeoutReconcile { reason } => {
                return Err(AppError::new("AGENT_UNDO_TIMEOUT", &reason, true));
            }
        }
    }

    if reverted_any {
        let _ = ledger.update_run_status(&plan.run_id, "undone", None, None)?;
    }
    let final_status = ledger.get_run(&plan.run_id)?.ok_or_else(|| AppError::new("AGENT_RUN_MISSING", "运行记录不存在", false))?.status;
    let receipts = ledger.list_plan_receipts(plan_id)?;
    Ok(PlanExecutionReport {
        plan_id: plan_id.to_string(),
        run_id: plan.run_id,
        run_status: final_status,
        receipts,
    })
}

fn created_directory_undo_handle(
    accounts: &Accounts, library: &Library, run_id: &str, action: &AgentPlanAction,
    receipt: &AgentActionReceipt, inverse: &Value,
    locked: &std::collections::BTreeMap<String, String>,
) -> Result<AgentResourceHandle, AppError> {
    let invalid = || AppError::new("AGENT_UNDO_STALE", "新建目录缺少可核对的成功回执或原始范围，已停止撤销", false);
    let scope: Value = serde_json::from_str(action.target_scope_json.as_deref().ok_or_else(invalid)?).map_err(|_| invalid())?;
    let params: Value = serde_json::from_str(&action.params_json).map_err(|_| invalid())?;
    let verification: Value = serde_json::from_str(receipt.verification_json.as_deref().ok_or_else(invalid)?).map_err(|_| invalid())?;
    let source_id = scope["sourceId"].as_str().filter(|s| !s.is_empty()).ok_or_else(invalid)?;
    let drive_id = scope["driveId"].as_str().filter(|s| !s.is_empty()).ok_or_else(invalid)?;
    let file_id = inverse["fileId"].as_str().filter(|s| !s.is_empty()).ok_or_else(invalid)?;
    let created_id = verification["createdId"].as_str().or_else(|| verification["path"].as_str()).ok_or_else(invalid)?;
    let name = params["name"].as_str().filter(|s| !s.is_empty()).ok_or_else(invalid)?;
    let parent = params["parentId"].as_str().or_else(|| scope["parentId"].as_str()).ok_or_else(invalid)?;
    if created_id != file_id || verification["existed"] == true { return Err(invalid()); }
    if scope["parentId"].as_str().is_some_and(|p| p != parent) { return Err(invalid()); }
    let (provider_id, account_identity) = sandbox::current_source_identity(accounts, library, source_id)?;
    if locked.get(source_id) != Some(&account_identity) { return Err(AppError::new("AGENT_IDENTITY_STALE", "新建目录的账号身份已变化，已停止撤销", false)); }
    if scope.get("providerId").is_some_and(|p| p.as_str() != Some(&provider_id)) { return Err(invalid()); }
    Ok(AgentResourceHandle {
        handle_id: format!("undo_created:{}", action.id), run_id: run_id.into(), source_id: source_id.into(),
        account_id: source_id.into(), account_identity, provider_id, drive_id: drive_id.into(), file_id: file_id.into(),
        parent_id: parent.into(), name: name.into(), is_dir: true, size: 0, modified: None, content_hash: None,
        issued_at: receipt.executed_at,
    })
}

#[cfg(test)]
#[path = "executor_chain_tests.rs"]
mod chain_tests;

#[cfg(test)]
#[path = "executor_undo_tests.rs"]
mod undo_tests;

fn snapshot_json(h: &AgentResourceHandle) -> Value {
    json!({"fileId":h.file_id,"parentId":h.parent_id,"name":h.name,"isDir":h.is_dir,"size":h.size})
}

fn handle_after_op(action: &AgentPlanAction, h: &AgentResourceHandle, file_id: &str) -> AgentResourceHandle {
    let mut next = h.clone();
    next.file_id = file_id.into();
    next.parent_id = next_parent_after_op(action, h, file_id);
    next.name = next_name_after_op(action, h);
    next
}

fn restore_successful_effect(
    ledger: &AgentLedger, accounts: &Accounts, library: &Library, run_id: &str,
    action: &AgentPlanAction, receipt: &AgentActionReceipt,
    created_dirs: &mut HashMap<String, String>, redirects: &mut HashMap<String, (String, String, String)>,
) -> Result<(), AppError> {
    let invalid = || AppError::new("AGENT_RECEIPT_CHAIN_INVALID", "成功回执与计划预期状态不一致，已停止依赖动作", false);
    if receipt.action_id != action.id || receipt.run_id != run_id { return Err(invalid()); }
    let verification: Value = serde_json::from_str(receipt.verification_json.as_deref().unwrap_or("{}"))
        .map_err(|_| invalid())?;
    if action.kind == "mkdir" {
        let id = verification["createdId"].as_str().or_else(|| verification["path"].as_str()).ok_or_else(invalid)?;
        let params: Value = serde_json::from_str(&action.params_json).map_err(|_| invalid())?;
        created_dirs.insert(action.id.clone(), id.into());
        if let Some(key) = params["dirKey"].as_str().filter(|key| !key.is_empty()) { created_dirs.insert(key.into(), id.into()); }
    } else if matches!(action.kind.as_str(), "rename" | "move") {
        let hid = action.source_handle_id.as_deref().ok_or_else(invalid)?;
        let original = sandbox::resolve_handle(ledger, accounts, library, run_id, hid)?;
        let before = apply_handle_redirect(&original, redirects);
        let preflight: Value = serde_json::from_str(receipt.preflight_snapshot_json.as_deref().ok_or_else(invalid)?).map_err(|_| invalid())?;
        // Old receipts contain only these three fields. Compare them, never substitute a live listing.
        if preflight["fileId"] != before.file_id || preflight["parentId"] != before.parent_id || preflight["name"] != before.name { return Err(invalid()); }
        let inverse: Value = serde_json::from_str(action.inverse_op_json.as_deref().ok_or_else(invalid)?).map_err(|_| invalid())?;
        let resolved = resolve_dynamic_action_params(action, created_dirs)?;
        let file_id = if before.provider_id == "local" {
            inverse["fileId"].as_str().ok_or_else(invalid)?
        } else { &before.file_id };
        let after = handle_after_op(&resolved, &before, file_id);
        let expected_inverse: Value = serde_json::from_str(&build_inverse_op(&resolved, Some(&before), Some(file_id)).ok_or_else(invalid)?).map_err(|_| invalid())?;
        if inverse != expected_inverse { return Err(invalid()); }
        if verification.get("agentVerifiedSnapshot").is_some_and(|post| post != &snapshot_json(&after)) { return Err(invalid()); }
        redirects.insert(hid.into(), (after.file_id, after.parent_id, after.name));
    }
    Ok(())
}

fn apply_handle_redirect(
    handle: &AgentResourceHandle,
    redirects: &HashMap<String, (String, String, String)>,
) -> AgentResourceHandle {
    let Some((file_id, parent_id, name)) = redirects.get(&handle.handle_id) else {
        return handle.clone();
    };
    let mut cloned = handle.clone();
    cloned.file_id = file_id.clone();
    cloned.parent_id = parent_id.clone();
    cloned.name = name.clone();
    cloned
}

fn resolve_dynamic_action_params(
    action: &AgentPlanAction,
    created_dirs: &HashMap<String, String>,
) -> Result<AgentPlanAction, AppError> {
    let mut params: Value = serde_json::from_str(&action.params_json).unwrap_or_else(|_| json!({}));
    if let Some(dir_ref) = params["targetDirRef"].as_str().filter(|s| !s.is_empty()) {
        let resolved_dir = created_dirs.get(dir_ref).ok_or_else(|| {
            AppError::new(
                "AGENT_DEPENDENCY_SKIPPED",
                &format!("前置新建目录（{dir_ref}）未勾选或未创建，已跳过依赖移动"),
                false,
            )
        })?;
        if let Some(obj) = params.as_object_mut() {
            obj.insert("targetParentId".into(), json!(resolved_dir));
        }
        let mut cloned = action.clone();
        cloned.params_json = params.to_string();
        return Ok(cloned);
    }
    Ok(action.clone())
}

fn next_parent_after_op(action: &AgentPlanAction, handle: &AgentResourceHandle, new_id: &str) -> String {
    if action.kind == "move" {
        if let Ok(params) = serde_json::from_str::<Value>(&action.params_json) {
            if let Some(p) = params["targetParentId"].as_str() {
                return p.to_string();
            }
        }
        if handle.provider_id == "local" {
            return std::path::Path::new(new_id).parent()
                .map(|p| p.to_string_lossy().replace('\\', "/")).unwrap_or_default();
        }
    }
    handle.parent_id.clone()
}

fn next_name_after_op(action: &AgentPlanAction, handle: &AgentResourceHandle) -> String {
    if action.kind == "rename" {
        if let Ok(params) = serde_json::from_str::<Value>(&action.params_json) {
            if let Some(n) = params["newName"].as_str() {
                return n.to_string();
            }
        }
    }
    handle.name.clone()
}

fn verify_empty_cleanup(backend: &dyn DriveOpBackend, action: &AgentPlanAction, handle: &AgentResourceHandle) -> Result<(), AppError> {
    let params: Value = serde_json::from_str(&action.params_json)
        .map_err(|_| AppError::new("AGENT_INPUT", "清理参数无效", false))?;
    if action.kind != "trash" || params["reason"] != "empty_directory" { return Ok(()); }
    if !handle.is_dir || params["fileId"].as_str() != Some(handle.file_id.as_str()) {
        return Err(AppError::new("AGENT_INPUT", "空目录清理身份无效", false));
    }
    if !backend.directory_is_empty(handle)? {
        return Err(AppError::new("AGENT_PREFLIGHT_STALE", "目录已不为空，已阻止空目录清理", false));
    }
    Ok(())
}

// A duplicate trash must retain a distinct, live copy in the same scoped run.
fn verify_duplicate_pair(
    ledger: &AgentLedger, accounts: &Accounts, library: &Library,
    backend: &dyn DriveOpBackend, run_id: &str, action: &AgentPlanAction,
    duplicate: &AgentResourceHandle, actions: &[AgentPlanAction],
) -> Result<bool, AppError> {
    let params: Value = serde_json::from_str(&action.params_json)
        .map_err(|_| AppError::new("AGENT_INPUT", "清理参数无效", false))?;
    if action.kind != "trash" || params["reason"] != "exact_hash_duplicate" { return Ok(true); }
    let invalid = || AppError::new("AGENT_DUPLICATE_UNVERIFIED", "重复清理缺少有效的双副本 SHA-256 快照", false);
    let kept_id = params["keptHandleId"].as_str().ok_or_else(invalid)?;
    let expected = params["contentSha256"].as_str().filter(|v| v.len() == 64 && v.bytes().all(|b| b.is_ascii_hexdigit())).ok_or_else(invalid)?;
    if params["fileId"].as_str().is_some_and(|id| id != duplicate.file_id) { return Err(invalid()); }
    let kept = sandbox::resolve_handle(ledger, accounts, library, run_id, kept_id)?;
    if duplicate.provider_id != kept.provider_id || duplicate.account_id != kept.account_id || duplicate.account_identity != kept.account_identity || duplicate.is_dir || kept.is_dir
        || duplicate.source_id != kept.source_id || duplicate.file_id == kept.file_id
        || duplicate.size != kept.size || duplicate.size < 0 || duplicate.size as u64 > super::hashing::MAX_FILE_BYTES {
        return Err(invalid());
    }
    // Do not allow a selected action (including a different handle for the same path
    // or an ancestor folder) to remove/move the promised retained copy later.
    for other in actions.iter().filter(|a| a.selected_by_user && matches!(a.kind.as_str(), "trash" | "move" | "rename")) {
        if let Some(id) = &other.source_handle_id {
            let target = sandbox::resolve_handle(ledger, accounts, library, run_id, id)?;
            if target.source_id == kept.source_id && (target.file_id == kept.file_id
                || (target.is_dir && kept.file_id.starts_with(&format!("{}/", target.file_id.trim_end_matches('/'))))) {
                return Err(AppError::new("AGENT_DUPLICATE_KEEP_SELECTED", "保留副本或其目录也被选为修改/清理，已阻止执行", false));
            }
        }
    }
    if !backend.stat_item(&kept)?.as_ref().is_some_and(|live| matches_snapshot(&kept, live)) { return Ok(false); }
    Ok(backend.verify_duplicate_snapshot(duplicate, expected)? && backend.verify_duplicate_snapshot(&kept, expected)?)
}

fn verify_action_content(backend: &dyn DriveOpBackend, handle: &AgentResourceHandle, params_json: &str, kind: &str) -> Result<bool, AppError> {
    let params: Value = serde_json::from_str(params_json)
        .map_err(|_| AppError::new("AGENT_INPUT", "动作参数无效", false))?;
    if kind == "trash" && params["reason"] == "exact_hash_duplicate" { return Ok(true); } // Checked against both live copies by verify_duplicate_pair.
    let Some(expected) = params.get("contentSha256").filter(|value| !value.is_null()) else { return Ok(true) };
    let hash = expected.as_str().filter(|value| value.len() == 64 && value.bytes().all(|b| b.is_ascii_hexdigit()))
        .ok_or_else(|| AppError::new("AGENT_INPUT", "文档 SHA-256 快照无效", false))?;
    backend.verify_content_snapshot(handle, hash)
}

fn matches_snapshot(handle: &AgentResourceHandle, live: &LiveItemStat) -> bool {
    live.file_id == handle.file_id && live.name == handle.name
        && live.parent_id == handle.parent_id && live.is_dir == handle.is_dir
        && (handle.is_dir || live.size == handle.size)
}

fn build_inverse_op(
    action: &AgentPlanAction,
    handle: Option<&AgentResourceHandle>,
    override_file_id: Option<&str>,
) -> Option<String> {
    let h = handle?;
    let target_file_id = override_file_id.unwrap_or(&h.file_id);
    let content_sha256 = serde_json::from_str::<Value>(&action.params_json).ok()
        .and_then(|params| params["contentSha256"].as_str().map(str::to_string));
    let expected = json!({
        "name": next_name_after_op(action, h),
        "parentId": next_parent_after_op(action, h, target_file_id),
        "isDir": h.is_dir,
        "size": h.size,
    });
    match action.kind.as_str() {
        "rename" => Some(
            json!({
                "kind": "rename",
                "fileId": target_file_id,
                "newName": h.name,
                "expected": expected,
                "contentSha256": content_sha256,
            })
            .to_string(),
        ),
        "move" => Some(
            json!({
                "kind": "move",
                "fileId": target_file_id,
                "targetParentId": h.parent_id,
                "expected": expected,
                "contentSha256": content_sha256,
            })
            .to_string(),
        ),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agent::sandbox::HandleIssueItem;
    use std::{
        collections::HashMap,
        sync::Mutex,
        time::Duration,
    };

    struct FaultBackend {
        files: Mutex<HashMap<String, LiveItemStat>>,
        timeout_once: Mutex<bool>,
        landed_on_timeout: bool,
        exec_calls: Mutex<usize>,
    }

    impl FaultBackend {
        fn new(initial: Vec<LiveItemStat>, timeout_once: bool, landed_on_timeout: bool) -> Self {
            let map = initial.into_iter().map(|s| (s.file_id.clone(), s)).collect();
            Self {
                files: Mutex::new(map),
                timeout_once: Mutex::new(timeout_once),
                landed_on_timeout,
                exec_calls: Mutex::new(0),
            }
        }
    }

    impl DriveOpBackend for FaultBackend {
        fn directory_is_empty(&self, handle: &AgentResourceHandle) -> Result<bool, AppError> {
            Ok(!self.files.lock().unwrap().values().any(|item| item.parent_id == handle.file_id))
        }
        fn stat_item(&self, handle: &AgentResourceHandle) -> Result<Option<LiveItemStat>, AppError> {
            Ok(self.files.lock().unwrap().get(&handle.file_id).cloned())
        }

        fn execute_action(
            &self,
            action: &AgentPlanAction,
            handle: Option<&AgentResourceHandle>,
        ) -> Result<ExecOutcome, AppError> {
            *self.exec_calls.lock().unwrap() += 1;
            let mut to = self.timeout_once.lock().unwrap();
            if *to {
                *to = false;
                if self.landed_on_timeout {
                    if let Some(h) = handle {
                        let params: Value = serde_json::from_str(&action.params_json).unwrap();
                        let current = self.files.lock().unwrap().get(&h.file_id).cloned();
                        if let Some(mut st) = current {
                            if let Some(new_name) = params["newName"].as_str() {
                                st.name = new_name.to_string();
                            }
                            self.files.lock().unwrap().insert(h.file_id.clone(), st);
                        }
                    }
                }
                return Ok(ExecOutcome::TimeoutReconcile {
                    reason: "gateway timeout Bearer tok_secret_123".into(),
                });
            }
            if let Some(h) = handle {
                let params: Value = serde_json::from_str(&action.params_json).unwrap();
                let mut map = self.files.lock().unwrap();
                if let Some(st) = map.get_mut(&h.file_id) {
                    if action.kind == "rename" {
                        if let Some(n) = params["newName"].as_str() {
                            st.name = n.to_string();
                        }
                    } else if action.kind == "move" {
                        if let Some(p) = params["targetParentId"].as_str() {
                            st.parent_id = p.to_string();
                        }
                    }
                }
            }
            Ok(ExecOutcome::Succeeded {
                verification_json: Some("{\"ok\":true}".into()),
                created_id: None,
                relocated_id: None,
            })
        }

        fn verify_action_landed(
            &self,
            action: &AgentPlanAction,
            handle: Option<&AgentResourceHandle>,
        ) -> Result<bool, AppError> {
            let Some(h) = handle else { return Ok(false) };
            let params: Value = serde_json::from_str(&action.params_json).unwrap();
            let map = self.files.lock().unwrap();
            let Some(st) = map.get(&h.file_id) else { return Ok(false) };
            if action.kind == "rename" {
                return Ok(params["newName"].as_str() == Some(st.name.as_str()));
            }
            if action.kind == "move" {
                return Ok(params["targetParentId"].as_str() == Some(st.parent_id.as_str()));
            }
            Ok(false)
        }
    }

    fn setup_env() -> (tempfile::TempDir, AgentLedger, Accounts, Library, String) {
        let dir = tempfile::tempdir().unwrap();
        let ledger = AgentLedger::open(dir.path()).unwrap();
        let accounts = Accounts::open(dir.path()).unwrap();
        let library = Library::open(dir.path()).unwrap();
        let local_root = dir.path().join("media_root");
        std::fs::create_dir_all(&local_root).unwrap();
        let src = library.add_source(&local_root).unwrap();
        (dir, ledger, accounts, library, src.id)
    }

    #[test]
    fn empty_directory_cleanup_rechecks_children_immediately_before_trash() {
        for populated in [false, true] {
            let (_dir, ledger, accounts, library, source_id) = setup_env();
            let session = ledger.create_session("empty cleanup", "workspace", None, false).unwrap();
            let identities = sandbox::snapshot_account_identities(&accounts, &library, &[source_id.clone()]).unwrap();
            let run = ledger.begin_run(&session.id, None, "organize_diff", &serde_json::to_string(&identities).unwrap()).unwrap();
            let handles = sandbox::issue_handles(&ledger, &accounts, &library, &run.id, &[HandleIssueItem {
                source_id, drive_id: "local".into(), file_id: "empty".into(), parent_id: "root".into(),
                name: "Empty".into(), is_dir: true, size: 0, modified: None, content_hash: None,
            }]).unwrap();
            let (plan, actions) = ledger.save_plan(&run.id, "empty-hash", "cleanup", "empty directory", "L3", &[AgentPlanAction {
                id: String::new(), plan_id: String::new(), seq: 1, kind: "trash".into(), permission_level: "L3".into(),
                selected_by_user: true, source_handle_id: Some(handles[0].handle_id.clone()), target_scope_json: None,
                params_json: json!({"fileId":"empty","reason":"empty_directory"}).to_string(), inverse_op_json: None,
                idempotency_key: "empty-cleanup".into(),
            }]).unwrap();
            let mut files = vec![LiveItemStat {file_id:"empty".into(),parent_id:"root".into(),name:"Empty".into(),is_dir:true,size:0}];
            if populated { files.push(LiveItemStat {file_id:"new-child".into(),parent_id:"empty".into(),name:"New.txt".into(),is_dir:false,size:1}); }
            let backend = FaultBackend::new(files, false, false);
            let budget = RunBudgetTracker::new(10, Duration::ZERO);
            let result = execute_approved_plan(&ledger, &accounts, &library, &budget, &backend, &plan.id, "empty-hash", &[actions[0].id.clone()]);
            if populated {
                assert_eq!(result.unwrap_err().code, "AGENT_PREFLIGHT_STALE");
                assert_eq!(*backend.exec_calls.lock().unwrap(), 0);
                assert_eq!(ledger.get_run(&run.id).unwrap().unwrap().status, "stale");
            } else {
                result.unwrap();
                assert_eq!(*backend.exec_calls.lock().unwrap(), 1);
            }
        }
    }

    #[test]
    fn preflight_detects_external_modification_and_marks_run_stale() {
        let (_dir, ledger, accounts, library, src_id) = setup_env();
        let sess = ledger.create_session("test", "workspace", None, false).unwrap();
        let snap = sandbox::snapshot_account_identities(&accounts, &library, &[src_id.clone()]).unwrap();
        let run = ledger
            .begin_run(&sess.id, None, "organize_diff", &serde_json::to_string(&snap).unwrap())
            .unwrap();
        let handles = sandbox::issue_handles(
            &ledger,
            &accounts,
            &library,
            &run.id,
            &[HandleIssueItem {
                source_id: src_id,
                drive_id: "local".into(),
                file_id: "f1".into(),
                parent_id: "root".into(),
                name: "old.mkv".into(),
                is_dir: false,
                size: 100,
                modified: None,
                content_hash: None,
            }],
        )
        .unwrap();
        let (plan, actions) = ledger
            .save_plan(
                &run.id,
                "h1",
                "重命名",
                "重命名 1 项",
                "L2",
                &[AgentPlanAction {
                    id: String::new(),
                    plan_id: String::new(),
                    seq: 1,
                    kind: "rename".into(),
                    permission_level: "L2".into(),
                    selected_by_user: true,
                    source_handle_id: Some(handles[0].handle_id.clone()),
                    target_scope_json: None,
                    params_json: "{\"newName\":\"S01E01.mkv\"}".into(),
                    inverse_op_json: None,
                    idempotency_key: "k1".into(),
                }],
            )
            .unwrap();

        // Simulate external rename before execution
        let backend = FaultBackend::new(
            vec![LiveItemStat {
                file_id: "f1".into(),
                parent_id: "root".into(),
                name: "externally_changed.mkv".into(),
                is_dir: false,
                size: 100,
            }],
            false,
            false,
        );
        let budget = RunBudgetTracker::new(10, Duration::ZERO);
        let err = execute_approved_plan(
            &ledger,
            &accounts,
            &library,
            &budget,
            &backend,
            &plan.id,
            "h1",
            &[actions[0].id.clone()],
        )
        .unwrap_err();
        assert_eq!(err.code, "AGENT_PREFLIGHT_STALE");
        assert_eq!(ledger.get_run(&run.id).unwrap().unwrap().status, "stale");
    }

    #[test]
    fn preflight_detects_in_place_size_change_before_any_write() {
        let (_dir, ledger, accounts, library, src_id) = setup_env();
        let sess = ledger.create_session("test", "workspace", None, false).unwrap();
        let snap = sandbox::snapshot_account_identities(&accounts, &library, &[src_id.clone()]).unwrap();
        let run = ledger
            .begin_run(&sess.id, None, "organize_diff", &serde_json::to_string(&snap).unwrap())
            .unwrap();
        let handles = sandbox::issue_handles(
            &ledger,
            &accounts,
            &library,
            &run.id,
            &[HandleIssueItem {
                source_id: src_id,
                drive_id: "local".into(),
                file_id: "f1".into(),
                parent_id: "root".into(),
                name: "old.mkv".into(),
                is_dir: false,
                size: 100,
                modified: None,
                content_hash: None,
            }],
        )
        .unwrap();
        let (plan, actions) = ledger
            .save_plan(
                &run.id,
                "h1",
                "重命名",
                "重命名 1 项",
                "L2",
                &[AgentPlanAction {
                    id: String::new(),
                    plan_id: String::new(),
                    seq: 1,
                    kind: "rename".into(),
                    permission_level: "L2".into(),
                    selected_by_user: true,
                    source_handle_id: Some(handles[0].handle_id.clone()),
                    target_scope_json: None,
                    params_json: "{\"newName\":\"S01E01.mkv\"}".into(),
                    inverse_op_json: None,
                    idempotency_key: "k1".into(),
                }],
            )
            .unwrap();

        // Same ID/name, but contents grew after the approved snapshot.
        let backend = FaultBackend::new(
            vec![LiveItemStat {
                file_id: "f1".into(),
                parent_id: "root".into(),
                name: "old.mkv".into(),
                is_dir: false,
                size: 101,
            }],
            false,
            false,
        );
        let budget = RunBudgetTracker::new(10, Duration::ZERO);
        let err = execute_approved_plan(
            &ledger,
            &accounts,
            &library,
            &budget,
            &backend,
            &plan.id,
            "h1",
            &[actions[0].id.clone()],
        )
        .unwrap_err();
        assert_eq!(err.code, "AGENT_PREFLIGHT_STALE");
        assert_eq!(*backend.exec_calls.lock().unwrap(), 0);
        assert_eq!(ledger.get_run(&run.id).unwrap().unwrap().status, "stale");
    }

    #[test]
    fn timeout_enters_reconciling_and_reconciler_settles_and_supports_undo() {
        let (_dir, ledger, accounts, library, src_id) = setup_env();
        let sess = ledger.create_session("test", "workspace", None, false).unwrap();
        let snap = sandbox::snapshot_account_identities(&accounts, &library, &[src_id.clone()]).unwrap();
        let run = ledger
            .begin_run(&sess.id, None, "organize_diff", &serde_json::to_string(&snap).unwrap())
            .unwrap();
        let handles = sandbox::issue_handles(
            &ledger,
            &accounts,
            &library,
            &run.id,
            &[HandleIssueItem {
                source_id: src_id,
                drive_id: "local".into(),
                file_id: "f1".into(),
                parent_id: "root".into(),
                name: "old.mkv".into(),
                is_dir: false,
                size: 100,
                modified: None,
                content_hash: None,
            }],
        )
        .unwrap();
        let (plan, actions) = ledger
            .save_plan(
                &run.id,
                "h2",
                "重命名",
                "重命名 1 项",
                "L2",
                &[AgentPlanAction {
                    id: String::new(),
                    plan_id: String::new(),
                    seq: 1,
                    kind: "rename".into(),
                    permission_level: "L2".into(),
                    selected_by_user: true,
                    source_handle_id: Some(handles[0].handle_id.clone()),
                    target_scope_json: None,
                    params_json: "{\"newName\":\"S01E01.mkv\"}".into(),
                    inverse_op_json: None,
                    idempotency_key: "k2".into(),
                }],
            )
            .unwrap();

        let backend = FaultBackend::new(
            vec![LiveItemStat {
                file_id: "f1".into(),
                parent_id: "root".into(),
                name: "old.mkv".into(),
                is_dir: false,
                size: 100,
            }],
            true,
            true,
        );
        let budget = RunBudgetTracker::new(10, Duration::ZERO);
        let exec = execute_approved_plan(
            &ledger,
            &accounts,
            &library,
            &budget,
            &backend,
            &plan.id,
            "h2",
            &[actions[0].id.clone()],
        )
        .unwrap();
        assert_eq!(exec.run_status, "reconciling");
        assert_eq!(exec.receipts[0].status, "reconciling");
        assert!(!exec.receipts[0].error_message.as_deref().unwrap_or("").contains("tok_secret_123"));

        let reconciled = reconcile_plan_actions(&ledger, &accounts, &library, &backend, &plan.id).unwrap();
        assert_eq!(reconciled.run_status, "completed");
        assert_eq!(reconciled.receipts[0].status, "succeeded");
        assert_eq!(backend.files.lock().unwrap().get("f1").unwrap().name, "S01E01.mkv");

        let undone = undo_plan_execution(&ledger, &accounts, &library, &backend, &plan.id).unwrap();
        assert_eq!(undone.receipts[0].status, "reverted");
        assert_eq!(backend.files.lock().unwrap().get("f1").unwrap().name, "old.mkv");
    }

    #[test]
    fn inconclusive_reconciliation_keeps_receipt_unsettled_and_blocks_retry() {
        let (_dir, ledger, accounts, library, _src_id) = setup_env();
        let session = ledger.create_session("uncertain mkdir", "workspace", None, false).unwrap();
        let run = ledger.begin_run(&session.id, None, "organize_diff", "{}").unwrap();
        let (plan, actions) = ledger.save_plan(&run.id, "uncertain-hash", "test", "test", "L2", &[
            AgentPlanAction { id: String::new(), plan_id: String::new(), seq: 1, kind: "mkdir".into(), permission_level: "L2".into(), selected_by_user: true, source_handle_id: None, target_scope_json: None, params_json: "{}".into(), inverse_op_json: None, idempotency_key: "uncertain-mkdir".into() },
        ]).unwrap();
        ledger.upsert_receipt(&actions[0].id, &run.id, "uncertain-mkdir", "reconciling", None, None, None).unwrap();
        let backend = FaultBackend::new(vec![], false, false);
        let report = reconcile_plan_actions(&ledger, &accounts, &library, &backend, &plan.id).unwrap();
        assert_eq!(report.run_status, "reconciling");
        assert_eq!(report.receipts[0].status, "reconciling");
        assert_eq!(ledger.approve_plan(&plan.id, "uncertain-hash", &[actions[0].id.clone()]).unwrap_err().code, "AGENT_ACTION_UNSETTLED");
        assert_eq!(undo_plan_execution(&ledger, &accounts, &library, &backend, &plan.id).unwrap_err().code, "AGENT_ACTION_UNSETTLED");
        assert_eq!(*backend.exec_calls.lock().unwrap(), 0);
    }

    #[test]
    fn unsettled_receipt_preserves_original_approval_selection() {
        let (_dir, ledger, _accounts, _library, _src_id) = setup_env();
        let session = ledger.create_session("interrupted", "workspace", None, false).unwrap();
        let run = ledger.begin_run(&session.id, None, "organize_diff", "{}").unwrap();
        let make_action = |seq, key: &str| AgentPlanAction {
            id: String::new(), plan_id: String::new(), seq, kind: "mkdir".into(),
            permission_level: "L2".into(), selected_by_user: true, source_handle_id: None,
            target_scope_json: None, params_json: "{}".into(), inverse_op_json: None,
            idempotency_key: key.into(),
        };
        let (plan, actions) = ledger.save_plan(&run.id, "approval-hash", "test", "test", "L2", &[
            make_action(1, "approval-first"), make_action(2, "approval-second"),
        ]).unwrap();
        ledger.approve_plan(&plan.id, "approval-hash", &[actions[0].id.clone()]).unwrap();
        ledger.upsert_receipt(&actions[0].id, &run.id, "approval-first", "running", None, None, None).unwrap();
        let error = ledger.approve_plan(&plan.id, "approval-hash", &[actions[1].id.clone()]).unwrap_err();
        assert_eq!(error.code, "AGENT_ACTION_UNSETTLED");
        let (_, persisted) = ledger.get_plan_with_actions(&plan.id).unwrap().unwrap();
        assert!(persisted[0].selected_by_user);
        assert!(!persisted[1].selected_by_user);
    }

    #[test]
    fn reconciliation_does_not_complete_selected_actions_without_receipts() {
        let (_dir, ledger, accounts, library, _src_id) = setup_env();
        let session = ledger.create_session("interrupted", "workspace", None, false).unwrap();
        let run = ledger.begin_run(&session.id, None, "organize_diff", "{}").unwrap();
        let (plan, _) = ledger.save_plan(&run.id, "interrupted-hash", "test", "test", "L2", &[
            AgentPlanAction { id: String::new(), plan_id: String::new(), seq: 1, kind: "mkdir".into(), permission_level: "L2".into(), selected_by_user: true, source_handle_id: None, target_scope_json: None, params_json: "{}".into(), inverse_op_json: None, idempotency_key: "missing-receipt".into() },
        ]).unwrap();
        let backend = FaultBackend::new(vec![], false, false);
        let report = reconcile_plan_actions(&ledger, &accounts, &library, &backend, &plan.id).unwrap();
        assert_eq!(report.run_status, "partial");
        assert!(report.receipts.is_empty());
    }

    #[test]
    fn idempotent_reexecution_skips_already_succeeded_action_and_move_undo_restores_parent() {
        let (_dir, ledger, accounts, library, src_id) = setup_env();
        let sess = ledger.create_session("idem", "workspace", None, false).unwrap();
        let snap = sandbox::snapshot_account_identities(&accounts, &library, &[src_id.clone()]).unwrap();
        let run = ledger
            .begin_run(&sess.id, None, "organize_diff", &serde_json::to_string(&snap).unwrap())
            .unwrap();
        let handles = sandbox::issue_handles(
            &ledger,
            &accounts,
            &library,
            &run.id,
            &[HandleIssueItem {
                source_id: src_id,
                drive_id: "local".into(),
                file_id: "f_move".into(),
                parent_id: "inbox".into(),
                name: "ep01.mkv".into(),
                is_dir: false,
                size: 512,
                modified: None,
                content_hash: None,
            }],
        )
        .unwrap();
        let (plan, actions) = ledger
            .save_plan(
                &run.id,
                "h_move",
                "整理归档",
                "移动 1 项",
                "L2",
                &[AgentPlanAction {
                    id: String::new(),
                    plan_id: String::new(),
                    seq: 1,
                    kind: "move".into(),
                    permission_level: "L2".into(),
                    selected_by_user: true,
                    source_handle_id: Some(handles[0].handle_id.clone()),
                    target_scope_json: None,
                    params_json: "{\"targetParentId\":\"season_1\"}".into(),
                    inverse_op_json: None,
                    idempotency_key: "k_move_once".into(),
                }],
            )
            .unwrap();
        let backend = FaultBackend::new(
            vec![LiveItemStat {
                file_id: "f_move".into(),
                parent_id: "inbox".into(),
                name: "ep01.mkv".into(),
                is_dir: false,
                size: 512,
            }],
            false,
            false,
        );
        let budget = RunBudgetTracker::new(10, Duration::ZERO);
        let first = execute_approved_plan(
            &ledger,
            &accounts,
            &library,
            &budget,
            &backend,
            &plan.id,
            "h_move",
            &[actions[0].id.clone()],
        )
        .unwrap();
        assert_eq!(first.run_status, "completed");
        assert_eq!(*backend.exec_calls.lock().unwrap(), 1);
        assert_eq!(backend.files.lock().unwrap().get("f_move").unwrap().parent_id, "season_1");

        // Re-running same plan must skip succeeded idempotency_key without calling backend again
        let second = execute_approved_plan(
            &ledger,
            &accounts,
            &library,
            &budget,
            &backend,
            &plan.id,
            "h_move",
            &[actions[0].id.clone()],
        )
        .unwrap();
        assert_eq!(second.run_status, "completed");
        assert_eq!(*backend.exec_calls.lock().unwrap(), 1);

        let undone = undo_plan_execution(&ledger, &accounts, &library, &backend, &plan.id).unwrap();
        assert_eq!(undone.receipts[0].status, "reverted");
        assert_eq!(backend.files.lock().unwrap().get("f_move").unwrap().parent_id, "inbox");
    }

    #[test]
    fn undo_refuses_external_move_of_stable_file_id_before_any_write() {
        let (_dir, ledger, accounts, library, src_id) = setup_env();
        let sess = ledger.create_session("idem", "workspace", None, false).unwrap();
        let snap = sandbox::snapshot_account_identities(&accounts, &library, &[src_id.clone()]).unwrap();
        let run = ledger
            .begin_run(&sess.id, None, "organize_diff", &serde_json::to_string(&snap).unwrap())
            .unwrap();
        let handles = sandbox::issue_handles(
            &ledger,
            &accounts,
            &library,
            &run.id,
            &[HandleIssueItem {
                source_id: src_id,
                drive_id: "local".into(),
                file_id: "f_move".into(),
                parent_id: "inbox".into(),
                name: "ep01.mkv".into(),
                is_dir: false,
                size: 512,
                modified: None,
                content_hash: None,
            }],
        )
        .unwrap();
        let (plan, actions) = ledger
            .save_plan(
                &run.id,
                "h_move",
                "整理归档",
                "移动 1 项",
                "L2",
                &[AgentPlanAction {
                    id: String::new(),
                    plan_id: String::new(),
                    seq: 1,
                    kind: "move".into(),
                    permission_level: "L2".into(),
                    selected_by_user: true,
                    source_handle_id: Some(handles[0].handle_id.clone()),
                    target_scope_json: None,
                    params_json: "{\"targetParentId\":\"season_1\"}".into(),
                    inverse_op_json: None,
                    idempotency_key: "k_move_once".into(),
                }],
            )
            .unwrap();
        let backend = FaultBackend::new(
            vec![LiveItemStat {
                file_id: "f_move".into(),
                parent_id: "inbox".into(),
                name: "ep01.mkv".into(),
                is_dir: false,
                size: 512,
            }],
            false,
            false,
        );
        let budget = RunBudgetTracker::new(10, Duration::ZERO);
        let first = execute_approved_plan(
            &ledger,
            &accounts,
            &library,
            &budget,
            &backend,
            &plan.id,
            "h_move",
            &[actions[0].id.clone()],
        )
        .unwrap();
        assert_eq!(first.run_status, "completed");
        assert_eq!(*backend.exec_calls.lock().unwrap(), 1);
        assert_eq!(backend.files.lock().unwrap().get("f_move").unwrap().parent_id, "season_1");

        // Re-running same plan must skip succeeded idempotency_key without calling backend again
        let second = execute_approved_plan(
            &ledger,
            &accounts,
            &library,
            &budget,
            &backend,
            &plan.id,
            "h_move",
            &[actions[0].id.clone()],
        )
        .unwrap();
        assert_eq!(second.run_status, "completed");
        assert_eq!(*backend.exec_calls.lock().unwrap(), 1);

        // Stable provider IDs survive outside moves; Undo must not touch that item.
        backend.files.lock().unwrap().get_mut("f_move").unwrap().parent_id = "external".into();
        let before_undo = *backend.exec_calls.lock().unwrap();
        let err = undo_plan_execution(&ledger, &accounts, &library, &backend, &plan.id).unwrap_err();
        assert_eq!(err.code, "AGENT_UNDO_STALE");
        assert_eq!(*backend.exec_calls.lock().unwrap(), before_undo);
    }

    #[test]
    fn rejects_readonly_webdav_write_and_enforces_budget_during_plan_execution() {
        use crate::accounts::{Account, Credentials, Vault};
        use crate::gateway::Headers;
        use std::collections::BTreeMap;

        #[derive(Default)]
        struct TestVault(Mutex<BTreeMap<String, String>>);
        impl Vault for TestVault {
            fn put(&self, id: &str, value: &str) -> Result<(), AppError> {
                self.0.lock().unwrap().insert(id.into(), value.into());
                Ok(())
            }
            fn get(&self, id: &str) -> Result<String, AppError> {
                self.0.lock().unwrap().get(id).cloned().ok_or_else(|| AppError::new("M", "m", false))
            }
            fn remove(&self, id: &str) -> Result<(), AppError> {
                self.0.lock().unwrap().remove(id);
                Ok(())
            }
        }

        let dir = tempfile::tempdir().unwrap();
        let ledger = AgentLedger::open(dir.path()).unwrap();
        let accounts = Accounts::with_vault(dir.path(), Box::<TestVault>::default()).unwrap();
        let library = Library::open(dir.path()).unwrap();
        let dav = accounts
            .save(
                Account {
                    id: String::new(),
                    provider_id: "webdav".into(),
                    name: "MyWebDAV".into(),
                    base_url: "https://dav.example.com".into(),
                    user_id: "alice".into(),
                    device_id: String::new(),
                    auth_origins: vec!["https://dav.example.com".into()],
                },
                Credentials {
                    headers: Headers::from([("Authorization".into(), "Basic eA==".into())]),
                    ..Default::default()
                },
            )
            .unwrap();
        let snap = sandbox::snapshot_account_identities(&accounts, &library, std::slice::from_ref(&dav.id)).unwrap();
        let run1 = ledger
            .begin_run(
                &ledger.create_session("dav", "workspace", None, false).unwrap().id,
                None,
                "organize_diff",
                &serde_json::to_string(&snap).unwrap(),
            )
            .unwrap();
        let dav_handles = sandbox::issue_handles(
            &ledger,
            &accounts,
            &library,
            &run1.id,
            &[HandleIssueItem {
                source_id: dav.id.clone(),
                drive_id: dav.id,
                file_id: "/a.mkv".into(),
                parent_id: "/".into(),
                name: "a.mkv".into(),
                is_dir: false,
                size: 10,
                modified: None,
                content_hash: None,
            }],
        )
        .unwrap();
        let (plan_dav, actions_dav) = ledger
            .save_plan(
                &run1.id,
                "h_dav",
                "dav rename",
                "rename on webdav",
                "L2",
                &[AgentPlanAction {
                    id: String::new(),
                    plan_id: String::new(),
                    seq: 1,
                    kind: "rename".into(),
                    permission_level: "L2".into(),
                    selected_by_user: true,
                    source_handle_id: Some(dav_handles[0].handle_id.clone()),
                    target_scope_json: None,
                    params_json: "{\"newName\":\"b.mkv\"}".into(),
                    inverse_op_json: None,
                    idempotency_key: "k_dav".into(),
                }],
            )
            .unwrap();
        let backend = FaultBackend::new(vec![], false, false);
        let budget = RunBudgetTracker::new(1, Duration::ZERO);
        let err = execute_approved_plan(
            &ledger,
            &accounts,
            &library,
            &budget,
            &backend,
            &plan_dav.id,
            "h_dav",
            &[actions_dav[0].id.clone()],
        )
        .unwrap_err();
        assert_eq!(err.code, "AGENT_CAPABILITY_DENIED");

        // Now verify RunBudgetTracker cap blocks 2nd write action
        let local_root = dir.path().join("local");
        std::fs::create_dir_all(&local_root).unwrap();
        let local_src = library.add_source(&local_root).unwrap();
        let snap2 = sandbox::snapshot_account_identities(&accounts, &library, &[local_src.id.clone()]).unwrap();
        let run2 = ledger
            .begin_run(
                &ledger.create_session("budget", "workspace", None, false).unwrap().id,
                None,
                "organize_diff",
                &serde_json::to_string(&snap2).unwrap(),
            )
            .unwrap();
        let h2 = sandbox::issue_handles(
            &ledger,
            &accounts,
            &library,
            &run2.id,
            &[
                HandleIssueItem {
                    source_id: local_src.id.clone(),
                    drive_id: "local".into(),
                    file_id: "f1".into(),
                    parent_id: "root".into(),
                    name: "1.mkv".into(),
                    is_dir: false,
                    size: 10,
                    modified: None,
                    content_hash: None,
                },
                HandleIssueItem {
                    source_id: local_src.id,
                    drive_id: "local".into(),
                    file_id: "f2".into(),
                    parent_id: "root".into(),
                    name: "2.mkv".into(),
                    is_dir: false,
                    size: 10,
                    modified: None,
                    content_hash: None,
                },
            ],
        )
        .unwrap();
        let (plan_b, actions_b) = ledger
            .save_plan(
                &run2.id,
                "hb",
                "budget",
                "2 actions",
                "L2",
                &[
                    AgentPlanAction {
                        id: String::new(),
                        plan_id: String::new(),
                        seq: 1,
                        kind: "rename".into(),
                        permission_level: "L2".into(),
                        selected_by_user: true,
                        source_handle_id: Some(h2[0].handle_id.clone()),
                        target_scope_json: None,
                        params_json: "{\"newName\":\"1b.mkv\"}".into(),
                        inverse_op_json: None,
                        idempotency_key: "kb1".into(),
                    },
                    AgentPlanAction {
                        id: String::new(),
                        plan_id: String::new(),
                        seq: 2,
                        kind: "rename".into(),
                        permission_level: "L2".into(),
                        selected_by_user: true,
                        source_handle_id: Some(h2[1].handle_id.clone()),
                        target_scope_json: None,
                        params_json: "{\"newName\":\"2b.mkv\"}".into(),
                        inverse_op_json: None,
                        idempotency_key: "kb2".into(),
                    },
                ],
            )
            .unwrap();
        let backend_b = FaultBackend::new(
            vec![
                LiveItemStat { file_id: "f1".into(), parent_id: "root".into(), name: "1.mkv".into(), is_dir: false, size: 10 },
                LiveItemStat { file_id: "f2".into(), parent_id: "root".into(), name: "2.mkv".into(), is_dir: false, size: 10 },
            ],
            false,
            false,
        );
        let budget_err = execute_approved_plan(
            &ledger,
            &accounts,
            &library,
            &budget,
            &backend_b,
            &plan_b.id,
            "hb",
            &[actions_b[0].id.clone(), actions_b[1].id.clone()],
        )
        .unwrap_err();
        assert_eq!(budget_err.code, "AGENT_BUDGET_EXCEEDED");
    }
}
