//! Quark share import control plane. Public manifests only; share tokens stay in the
//! private host. This module is intentionally not registered during the build freeze.
use super::{
    commands::{CreatePlanInput, PlanCreateActionInput, PlanCreateReceipt},
    executor::ExecOutcome,
    ledger::{now_ms, AgentLedger, AgentPlan, AgentPlanAction},
    operator::RealDriveOpBackend,
    sandbox, AgentState,
};
use crate::{boxplayer::BoxPlayer, commands::Backend, gateway::HttpRequest, settings::AppError};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tauri::{Emitter, Manager, State};

fn fail(message: &str) -> AppError {
    AppError::new("AGENT_SHARE_IMPORT", message, false)
}
fn database(_: rusqlite::Error) -> AppError {
    fail("无法持久化分享转存状态；已阻止提交")
}
fn rejection_message(rejection: Option<(i64, Option<i64>)>) -> String {
    match rejection {
        Some((http, Some(code))) => format!("分享提交被提供商拒绝（HTTP {http}，提供商代码 {code}）；未确认成功，请核对原计划"),
        Some((http, None)) => format!("分享提交失败（HTTP {http}）；未确认成功，请核对原计划"),
        None => "分享读取、前置检查或转存失败；未确认成功，请核对原计划".into(),
    }
}
fn main_only(label: &str) -> Result<(), AppError> {
    if label == "main" {
        Ok(())
    } else {
        Err(fail("仅主窗口允许准备和审批分享转存"))
    }
}
/// Quark directory root is 0; opaque file/directory identifiers are 32 hex.
fn valid_id(value: &str) -> bool {
    value == "0" || value.len() == 32 && value.bytes().all(|b| b.is_ascii_hexdigit())
}

fn digest(value: &str) -> String {
    format!("{:x}", Sha256::digest(value.as_bytes()))
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Item {
    pub id: String,
    pub parent_id: String,
    pub name: String,
    pub is_dir: bool,
    pub size: i64,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Record {
    pub reference: String,
    pub run_id: String,
    pub source_id: String,
    pub identity: String,
    pub share_id: String,
    pub parent_id: String,
    pub target_name: String,
    pub items: Vec<Item>,
    pub baseline: Vec<Item>,
    pub state: String,
    pub task: Option<String>,
    pub plan_id: Option<String>,
    pub action_id: Option<String>,
    pub intent: Option<String>,
    pub created_at: i64,
}
fn connection(ledger: &AgentLedger) -> Result<rusqlite::Connection, AppError> {
    let db = ledger.connect()?;
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS agent_share_imports (
      reference TEXT PRIMARY KEY, record_json TEXT NOT NULL, intent TEXT UNIQUE,
      state TEXT NOT NULL, task TEXT, plan_id TEXT, action_id TEXT, landed_json TEXT);
      CREATE TABLE IF NOT EXISTS agent_share_import_file_claims (
        source_id TEXT NOT NULL, share_id TEXT NOT NULL, parent_id TEXT NOT NULL,
        file_id TEXT NOT NULL, reference TEXT NOT NULL,
        PRIMARY KEY(source_id,share_id,parent_id,file_id));
      CREATE TABLE IF NOT EXISTS agent_share_import_task_bindings (
        reference TEXT PRIMARY KEY, task_id TEXT, bindings_json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS agent_share_import_rejections (
        reference TEXT PRIMARY KEY, http_status INTEGER NOT NULL, provider_code INTEGER);
      INSERT OR IGNORE INTO agent_share_import_file_claims(source_id,share_id,parent_id,file_id,reference)
        SELECT json_extract(i.record_json,'$.sourceId'),json_extract(i.record_json,'$.shareId'),
          json_extract(i.record_json,'$.parentId'),json_extract(item.value,'$.id'),i.reference
        FROM agent_share_imports i,json_each(i.record_json,'$.items') item
        WHERE i.state IN ('submitting','polling','submitted_sync','verified');",
    )
    .map_err(database)?;
    Ok(db)
}
fn insert(ledger: &AgentLedger, record: &Record) -> Result<(), AppError> {
    connection(ledger)?
        .execute(
            "INSERT INTO agent_share_imports(reference,record_json,state) VALUES(?1,?2,?3)",
            params![
                record.reference,
                serde_json::to_string(record).map_err(|_| fail("分享快照无效"))?,
                record.state
            ],
        )
        .map_err(database)?;
    Ok(())
}
fn load(ledger: &AgentLedger, reference: &str) -> Result<Record, AppError> {
    let row = connection(ledger)?.query_row("SELECT record_json,state,task,plan_id,action_id,intent FROM agent_share_imports WHERE reference=?1",[reference],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?,r.get::<_,Option<String>>(2)?,r.get::<_,Option<String>>(3)?,r.get::<_,Option<String>>(4)?,r.get::<_,Option<String>>(5)?))).optional().map_err(database)?.ok_or_else(||fail("分享准备记录不存在"))?;
    let mut record: Record = serde_json::from_str(&row.0).map_err(|_| fail("分享准备记录无效"))?;
    record.state = row.1;
    record.task = row.2;
    record.plan_id = row.3;
    record.action_id = row.4;
    record.intent = row.5;
    Ok(record)
}
fn checked_identity(app: &tauri::AppHandle, record: &Record) -> Result<(), AppError> {
    let backend = app.state::<Backend>();
    let agent = app.state::<AgentState>();
    let identities = sandbox::verify_run_identities(
        &agent.ledger,
        &backend.accounts,
        &backend.library,
        &record.run_id,
    )?;
    if !identities.contains_key(&record.source_id) {
        return Err(fail("分享来源未绑定当前运行"));
    }
    let accounts = backend.accounts.list()?;
    let account = accounts
        .iter()
        .find(|a| a.id == record.source_id && a.provider_id == "quark")
        .ok_or_else(|| fail("夸克账号不可用"))?;
    if !crate::transfer::identity_matches(&record.identity, account) {
        return Err(fail("夸克账号已变化，请重新准备"));
    }
    let run = agent
        .ledger
        .get_run(&record.run_id)?
        .ok_or_else(|| fail("运行不存在"))?;
    if matches!(run.status.as_str(), "cancelled" | "stale") {
        return Err(fail("运行已取消或失效"));
    }
    Ok(())
}
fn public(record: &Record) -> Value {
    json!({"reference":record.reference,"runId":record.run_id,"sourceId":record.source_id,"parentId":record.parent_id,"targetName":record.target_name,"items":record.items})
}
fn params_for(record: &Record) -> String {
    json!({"importRef":record.reference,"manifestHash":digest(&serde_json::to_string(&record.items).unwrap_or_default()),"items":record.items,"targetParentId":record.parent_id,"targetName":record.target_name,"conflictPolicy":"fail"}).to_string()
}
fn scope_for(record: &Record) -> String {
    json!({"sourceId":record.source_id,"driveId":record.source_id,"parentId":record.parent_id})
        .to_string()
}
fn validate_items(items: &[Item]) -> Result<(), AppError> {
    let mut ids = std::collections::BTreeSet::new();
    if items.len() > 10000 {
        return Err(fail("分享目录超过完整读取上限"));
    }
    for item in items {
        if !valid_id(&item.id)
            || item.id == "0"
            || !valid_id(&item.parent_id)
            || item.name.is_empty()
            || item.name.len() > 1024
            || item.size < 0
            || !ids.insert(&item.id)
        {
            return Err(fail("分享条目无效或重复"));
        }
    }
    Ok(())
}
async fn host(app: &tauri::AppHandle, args: Value) -> Result<Value, AppError> {
    app.state::<BoxPlayer>()
        .call_native(Some(app), "agentShareImport", args)
        .await
}

#[tauri::command]
pub async fn agent_share_import_inspect(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    run_id: String,
    source_id: String,
    parent_id: String,
    url: String,
    password: Option<String>,
    reference: Option<String>,
    folder_id: Option<String>,
) -> Result<Value, AppError> {
    main_only(window.label())?;
    if !valid_id(&parent_id) || parent_id == "0" {
        return Err(fail("请选择现有专用目标子目录，不能退回根目录"));
    }
    let ledger = &app.state::<AgentState>().ledger;
    let mut record = if let Some(reference) = reference {
        let record = load(ledger, &reference)?;
        if record.run_id != run_id
            || record.source_id != source_id
            || record.parent_id != parent_id
            || record.state != "inspecting"
        {
            return Err(fail("分享上下文已变化，请重新打开"));
        }
        record
    } else {
        let parsed = url::Url::parse(&url).map_err(|_| fail("请输入有效夸克分享链接"))?;
        if parsed.scheme() != "https"
            || parsed.host_str() != Some("pan.quark.cn")
            || !parsed.username().is_empty()
            || parsed.password().is_some()
            || parsed.port().is_some()
        {
            return Err(fail("仅支持 HTTPS 夸克分享链接"));
        }
        let share_id = parsed
            .path()
            .strip_prefix("/s/")
            .filter(|s| {
                !s.is_empty() && s.len() <= 128 && s.bytes().all(|b| b.is_ascii_alphanumeric())
            })
            .ok_or_else(|| fail("夸克分享标识无效"))?
            .to_string();
        let accounts = app.state::<Backend>().accounts.list()?;
        let account = accounts
            .iter()
            .find(|a| a.id == source_id && a.provider_id == "quark")
            .ok_or_else(|| fail("请选择已登录夸克来源"))?;
        let record = Record {
            reference: uuid::Uuid::new_v4().to_string(),
            run_id,
            source_id,
            identity: crate::transfer::account_identity(account)?,
            share_id,
            parent_id,
            target_name: String::new(),
            items: vec![],
            baseline: vec![],
            state: "inspecting".into(),
            task: None,
            plan_id: None,
            action_id: None,
            intent: None,
            created_at: now_ms(),
        };
        checked_identity(&app, &record)?;
        insert(ledger, &record)?;
        record
    };
    checked_identity(&app, &record)?;
    let folder = folder_id.unwrap_or_else(|| "0".into());
    if !valid_id(&folder)
        || folder != "0"
            && !record
                .items
                .iter()
                .any(|item| item.id == folder && item.is_dir)
    {
        return Err(fail("请从已读取的分享目录展开"));
    }
    let parsed = url::Url::parse(&url).ok();
    let pass = password
        .filter(|p| !p.is_empty())
        .or_else(|| {
            parsed.and_then(|p| {
                p.query_pairs()
                    .find(|(k, _)| k == "pwd")
                    .map(|(_, v)| v.into_owned())
            })
        })
        .unwrap_or_default();
    if pass.len() > 256 {
        return Err(fail("提取码过长"));
    }
    let result=host(&app,json!({"op":"inspect","ref":record.reference,"shareId":record.share_id,"password":pass,"folder":folder,"parent":record.parent_id})).await?;
    checked_identity(&app, &record)?;
    let items: Vec<Item> =
        serde_json::from_value(result["items"].clone()).map_err(|_| fail("分享列表无效"))?;
    validate_items(&items)?;
    if items.iter().any(|item| item.parent_id != folder) {
        return Err(fail("分享目录不匹配"));
    }
    record.items.retain(|item| item.parent_id != folder);
    record.items.extend(items.clone());
    record.target_name = result["target"]["name"]
        .as_str()
        .unwrap_or(&record.parent_id)
        .to_string();
    connection(ledger)?.execute("UPDATE agent_share_imports SET record_json=?2 WHERE reference=?1 AND state='inspecting'",params![record.reference,serde_json::to_string(&record).map_err(|_|fail("分享快照无效"))?]).map_err(database)?;
    let mut dto = public(&record);
    dto["items"] = json!(items);
    dto["folderId"] = json!(folder);
    Ok(dto)
}

#[tauri::command]
pub async fn agent_share_import_propose(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, AgentState>,
    backend: State<'_, Backend>,
    reference: String,
    selected_ids: Vec<String>,
) -> Result<PlanCreateReceipt, AppError> {
    main_only(window.label())?;
    let mut record = load(&state.ledger, &reference)?;
    checked_identity(&app, &record)?;
    if record.state != "inspecting" || now_ms() - record.created_at > 30 * 60 * 1000 {
        return Err(fail("分享选择已过期，请重新打开"));
    }
    if selected_ids.is_empty()
        || selected_ids.len() > 100
        || selected_ids
            .iter()
            .collect::<std::collections::BTreeSet<_>>()
            .len()
            != selected_ids.len()
    {
        return Err(fail("请选择最多100个不重复文件"));
    }
    let mut selected = Vec::new();
    for id in &selected_ids {
        selected.push(
            record
                .items
                .iter()
                .find(|item| &item.id == id && !item.is_dir)
                .cloned()
                .ok_or_else(|| fail("只能选择已读取的文件；目录请展开"))?,
        );
    }
    selected.sort_by(|a, b| a.id.cmp(&b.id));
    let result=host(&app,json!({"op":"prepare","ref":reference,"parent":record.parent_id,"selectedIds":selected.iter().map(|i|&i.id).collect::<Vec<_>>()})).await?;
    checked_identity(&app, &record)?;
    let live: Vec<Item> =
        serde_json::from_value(result["items"].clone()).map_err(|_| fail("分享快照无效"))?;
    if live != selected {
        return Err(fail("分享选择已变化，请重新查看"));
    }
    let baseline: Vec<Item> =
        serde_json::from_value(result["baseline"].clone()).map_err(|_| fail("目标快照无效"))?;
    validate_items(&baseline)?;
    let names = selected
        .iter()
        .map(|i| &i.name)
        .collect::<std::collections::BTreeSet<_>>();
    if names.len() != selected.len() || baseline.iter().any(|item| names.contains(&item.name)) {
        return Err(fail("同名冲突，已阻止覆盖"));
    }
    record.items = selected;
    record.baseline = baseline;
    record.state = "prepared".into();
    let intent = digest(
        &json!([
            record.source_id,
            record.share_id,
            record.parent_id,
            record.items.iter().map(|item| &item.id).collect::<Vec<_>>()
        ])
        .to_string(),
    );
    record.intent = Some(intent.clone());
    let mut db = connection(&state.ledger)?;
    let tx = db.transaction().map_err(database)?;
    // A genuinely unsubmitted old lease may be superseded. An in-flight/unknown
    // or verified intent retains its UNIQUE claim across fresh runs and restart.
    tx.execute("UPDATE agent_share_imports SET state='superseded',intent=NULL WHERE intent=?1 AND state IN ('prepared','rejected')",[&intent]).map_err(database)?;
    let changed=tx.execute("UPDATE agent_share_imports SET record_json=?2,state='prepared',intent=?3 WHERE reference=?1 AND state='inspecting'",params![reference,serde_json::to_string(&record).map_err(|_|fail("分享快照无效"))?,intent]).map_err(|_|fail("该选择已有已提交或未知转存意图，请核对原计划；禁止重复提交"))?;
    tx.commit().map_err(database)?;
    drop(db);
    if changed != 1 {
        return Err(fail("分享选择已被其他请求冻结"));
    }
    let action = PlanCreateActionInput {
        kind: "import_share".into(),
        permission_level: "L2".into(),
        selected_by_user: Some(true),
        source_handle_id: None,
        target_scope_json: Some(scope_for(&record)),
        params_json: params_for(&record),
        idempotency_key: Some(format!("share:{}", record.reference)),
    };
    let input = CreatePlanInput {
        run_id: record.run_id.clone(),
        title: "夸克分享转存".into(),
        summary: format!(
            "严格转存所选{}个文件到{}",
            record.items.len(),
            record.target_name
        ),
        risk_summary: "真实网盘写入；同名冲突即停止；暂无自动撤销；超时必须核验恢复，禁止重复转存"
            .into(),
        actions: vec![action],
    };
    super::commands::agent_plan_create(window, app, state, backend, input)
}

/// Called by generic plan creation BEFORE hashing; external callers cannot invent a lease.
pub fn validate_action(
    ledger: &AgentLedger,
    run: &str,
    action: &AgentPlanAction,
) -> Result<(), AppError> {
    if action.kind != "import_share" {
        return Ok(());
    }
    let p: Value = serde_json::from_str(&action.params_json).map_err(|_| fail("分享参数无效"))?;
    let record = load(
        ledger,
        p["importRef"]
            .as_str()
            .ok_or_else(|| fail("必须先在主窗选择真实分享文件"))?,
    )?;
    if record.run_id != run
        || record.state != "prepared"
        || record.plan_id.is_some()
        || action.permission_level != "L2"
        || action.source_handle_id.is_some()
        || action.params_json != params_for(&record)
        || action.target_scope_json.as_deref() != Some(scope_for(&record).as_str())
    {
        return Err(fail("分享动作与原生冻结快照不一致"));
    }
    Ok(())
}
pub fn bind_plan(
    ledger: &AgentLedger,
    plan: &AgentPlan,
    actions: &[AgentPlanAction],
) -> Result<(), AppError> {
    for action in actions.iter().filter(|a| a.kind == "import_share") {
        let p: Value =
            serde_json::from_str(&action.params_json).map_err(|_| fail("分享参数无效"))?;
        let changed=connection(ledger)?.execute("UPDATE agent_share_imports SET plan_id=?2,action_id=?3 WHERE reference=?1 AND state='prepared' AND plan_id IS NULL",params![p["importRef"].as_str(),plan.id,action.id]).map_err(database)?;
        if changed != 1 {
            return Err(fail("分享已绑定其他计划"));
        }
    }
    Ok(())
}
fn approved(ledger: &AgentLedger, record: &Record) -> Result<AgentPlanAction, AppError> {
    let (plan, actions) = ledger
        .get_plan_with_actions(
            record
                .plan_id
                .as_deref()
                .ok_or_else(|| fail("分享尚未绑定计划"))?,
        )?
        .ok_or_else(|| fail("分享计划不存在"))?;
    let action = actions
        .into_iter()
        .find(|a| Some(&a.id) == record.action_id.as_ref())
        .ok_or_else(|| fail("分享动作不存在"))?;
    if plan.status != "approved"
        || plan.approved_at.is_none()
        || plan.run_id != record.run_id
        || !action.selected_by_user
        || action.kind != "import_share"
        || action.permission_level != "L2"
        || action.params_json != params_for(record)
        || action.target_scope_json.as_deref() != Some(scope_for(record).as_str())
    {
        return Err(fail("分享计划未经主窗批准或已变化"));
    }
    Ok(action)
}
/// Supported target-set schema. Actual cloud shape still requires real acceptance.
/// No ordering-based source/target pairing and no metadata-only fallback.
fn extract_task_targets(data: &Value, count: usize) -> Option<Vec<String>> {
    for part in [data, &data["task_resp"]] {
        if part.get("code").is_some_and(|v| v != 0 && v != 200)
            || part
                .get("status")
                .is_some_and(|v| v == 3 || v.as_i64().is_some_and(|n| n >= 400 || n < 0))
        {
            return None;
        }
    }

    let raw = data
        .pointer("/save_as/save_as_top_fids")
        .or_else(|| data.pointer("/task_resp/save_as/save_as_top_fids"))?;
    let ids: Vec<String> = serde_json::from_value(raw.clone()).ok()?;
    if ids.len() != count
        || ids.iter().any(|id| id == "0" || !valid_id(id))
        || ids.iter().collect::<std::collections::BTreeSet<_>>().len() != count
    {
        return None;
    }
    Some(ids)
}
fn store_task_targets(
    ledger: &AgentLedger,
    record: &Record,
    ids: &[String],
) -> Result<(), AppError> {
    if ids.len() != record.items.len()
        || ids.iter().any(|id| id == "0" || !valid_id(id))
        || ids.iter().collect::<std::collections::BTreeSet<_>>().len() != ids.len()
    {
        return Err(fail("任务目标集合不完整或无效"));
    }
    let db = connection(ledger)?;
    let existing: Option<(Option<String>, String)> = db
        .query_row(
            "SELECT task_id,bindings_json FROM agent_share_import_task_bindings WHERE reference=?1",
            [&record.reference],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()
        .map_err(database)?;
    let mut canonical = ids.to_vec();
    canonical.sort();
    let encoded = serde_json::to_string(&canonical).map_err(|_| fail("任务关联无效"))?;
    if let Some((task, stored)) = existing {
        if task != record.task || stored != encoded {
            return Err(fail("任务落地关联已变化，保留待核验"));
        }
        return Ok(());
    }
    db.execute("INSERT INTO agent_share_import_task_bindings(reference,task_id,bindings_json) VALUES(?1,?2,?3)",params![record.reference,record.task,encoded]).map_err(database)?;
    Ok(())
}
fn load_task_targets(
    ledger: &AgentLedger,
    record: &Record,
) -> Result<Option<Vec<String>>, AppError> {
    let row: Option<(Option<String>, String)> = connection(ledger)?
        .query_row(
            "SELECT task_id,bindings_json FROM agent_share_import_task_bindings WHERE reference=?1",
            [&record.reference],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()
        .map_err(database)?;
    match row {
        Some((task, body)) if task == record.task => Ok(Some(
            serde_json::from_str(&body).map_err(|_| fail("任务关联损坏"))?,
        )),
        Some(_) => Err(fail("任务关联与已持久任务不匹配")),
        None => Ok(None),
    }
}
fn finish(ledger: &AgentLedger, record: &Record, result: &Value) -> Result<String, AppError> {
    let persisted = load(ledger, &record.reference)?;
    let associated = load_task_targets(ledger, &persisted)?
        .ok_or_else(|| fail("任务没有已支持的完整目标fid关联，保留待核验"))?;
    if persisted.state != "submitted_sync"
        && !(persisted.state == "polling"
            && persisted.task.as_deref().is_some_and(|id| !id.is_empty()))
    {
        return Err(fail("缺少可信提交回执，不能仅凭目标同名文件认定成功"));
    }
    let landed: Vec<Item> =
        serde_json::from_value(result["landed"].clone()).map_err(|_| fail("缺少目标落地证据"))?;
    validate_items(&landed)?;
    if landed.len() != record.items.len()
        || record.items.iter().any(|item| {
            landed
                .iter()
                .filter(|l| {
                    associated.contains(&l.id)
                        && l.parent_id == record.parent_id
                        && l.name == item.name
                        && l.size == item.size
                        && !l.is_dir
                        && !record.baseline.iter().any(|b| b.id == l.id)
                })
                .count()
                != 1
        })
    {
        return Err(fail("目标落地证据不完整或有歧义"));
    }
    let verification=json!({"sourceId":record.source_id,"targetParentId":record.parent_id,"importRef":record.reference,"landed":landed,"taskTargetIds":associated,"verifiedAt":now_ms()}).to_string();
    connection(ledger)?
        .execute(
            "UPDATE agent_share_imports SET state='verified',landed_json=?2 WHERE reference=?1",
            params![record.reference, verification],
        )
        .map_err(database)?;
    Ok(verification)
}
fn execute_inner(
    backend: &RealDriveOpBackend<'_>,
    action: &AgentPlanAction,
    recovery: bool,
) -> Result<ExecOutcome, AppError> {
    let app = backend
        .app
        .ok_or_else(|| fail("分享执行需要原生主窗运行环境"))?;
    let agent = app.state::<AgentState>();
    let p: Value = serde_json::from_str(&action.params_json).map_err(|_| fail("分享参数无效"))?;
    let record = load(
        &agent.ledger,
        p["importRef"]
            .as_str()
            .ok_or_else(|| fail("缺少分享准备引用"))?,
    )?;
    checked_identity(app, &record)?;
    let bound = approved(&agent.ledger, &record)?;
    if bound.id != action.id
        || bound.plan_id != action.plan_id
        || bound.params_json != action.params_json
    {
        return Err(fail("分享动作绑定不一致"));
    }
    if record.state == "verified" {
        let saved: String = connection(&agent.ledger)?
            .query_row(
                "SELECT landed_json FROM agent_share_imports WHERE reference=?1",
                [&record.reference],
                |r| r.get(0),
            )
            .map_err(database)?;
        return Ok(ExecOutcome::Succeeded {
            verification_json: Some(saved),
            created_id: None,
            relocated_id: None,
        });
    }
    if !matches!(
        record.state.as_str(),
        "prepared" | "submitting" | "polling" | "submitted_sync"
    ) {
        return Err(fail("原分享准备已失效、被替代或拒绝，请核对原计划"));
    }
    let submitted = matches!(
        record.state.as_str(),
        "submitting" | "polling" | "submitted_sync"
    );
    if missing_submission_receipt(&record) {
        return Ok(ExecOutcome::TimeoutReconcile{reason:"原请求已发出但缺少可信任务回执，保持未知状态；不能仅凭目标同名文件自动核销，禁止重发".into()});
    }
    if recovery && !submitted {
        return Err(fail("该分享尚未提交，不能从目录同名文件推断转存成功"));
    }
    if !submitted && now_ms() - record.created_at > 30 * 60 * 1000 {
        return Err(fail("分享审批已过期，请重新准备"));
    }
    let result = tauri::async_runtime::block_on(host(
        app,
        json!({"op":if recovery||submitted {"verify"}else{"execute"},"ref":record.reference,"parent":record.parent_id,"manifest":record.items,"baseline":record.baseline,"targetName":record.target_name,"task":record.task,"taskTargets":load_task_targets(&agent.ledger,&record)?,"submitted":submitted}),
    ));
    match result.and_then(|value| finish(&agent.ledger, &record, &value)) {
        Ok(verification) => {
            let _=app.emit_to("main","agent:directory-dirty",json!({"sourceId":record.source_id,"driveId":record.source_id,"affectedParentIds":[record.parent_id]}));
            Ok(ExecOutcome::Succeeded {
                verification_json: Some(verification),
                created_id: None,
                relocated_id: None,
            })
        }
        Err(_)
            if matches!(
                load(&agent.ledger, &record.reference)?.state.as_str(),
                "submitting" | "polling" | "submitted_sync"
            ) =>
        {
            Ok(ExecOutcome::TimeoutReconcile {
                reason: "分享已提交或提交结果未知；请使用核验恢复，不会重复转存".into(),
            })
        }
        Err(_) => {
            let rejection: Option<(i64, Option<i64>)> = connection(&agent.ledger)?
                .query_row("SELECT http_status,provider_code FROM agent_share_import_rejections WHERE reference=?1",
                    [&record.reference], |row| Ok((row.get(0)?, row.get(1)?)))
                .optional().map_err(database)?;
            Err(fail(&rejection_message(rejection)))
        },
    }
}
pub fn execute(
    backend: &RealDriveOpBackend<'_>,
    action: &AgentPlanAction,
) -> Result<ExecOutcome, AppError> {
    execute_inner(backend, action, false)
}
pub fn verify(
    backend: &RealDriveOpBackend<'_>,
    action: &AgentPlanAction,
) -> Result<bool, AppError> {
    match execute_inner(backend, action, true)? {
        ExecOutcome::Succeeded { .. } => Ok(true),
        ExecOutcome::TimeoutReconcile { .. } => {
            Err(fail("分享结果仍未知，保留待核验状态，禁止重发"))
        }
    }
}
/// Reconcile's generic boolean backend writes a short receipt; restore the full
/// public landing proof before the command emits/returns its execution report.
pub fn restore_reconciled_receipts(
    ledger: &AgentLedger,
    report: &mut super::executor::PlanExecutionReport,
) -> Result<(), AppError> {
    if let Some((_, actions)) = ledger.get_plan_with_actions(&report.plan_id)? {
        for action in actions.iter().filter(|a| a.kind == "import_share") {
            let p: Value =
                serde_json::from_str(&action.params_json).map_err(|_| fail("分享参数无效"))?;
            let record = load(
                ledger,
                p["importRef"]
                    .as_str()
                    .ok_or_else(|| fail("分享引用缺失"))?,
            )?;
            if record.state == "verified" && record.action_id.as_deref() == Some(action.id.as_str())
            {
                let proof: String = connection(ledger)?
                    .query_row(
                        "SELECT landed_json FROM agent_share_imports WHERE reference=?1",
                        [&record.reference],
                        |row| row.get(0),
                    )
                    .map_err(database)?;
                ledger.upsert_receipt(
                    &action.id,
                    &report.run_id,
                    &action.idempotency_key,
                    "succeeded",
                    None,
                    Some(&proof),
                    None,
                )?;
            }
        }
        for receipt in &mut report.receipts {
            if let Some(current) = ledger.find_receipt_by_idempotency(&receipt.idempotency_key)? {
                *receipt = current;
            }
        }
    }
    Ok(())
}

fn validate_save(record: &Record, payload: &Value) -> Result<(), AppError> {
    const KEYS: &[&str] = &[
        "pwd_id",
        "stoken",
        "fid_list",
        "fid_token_list",
        "to_pdir_fid",
        "pdir_fid",
        "scene",
        "pdir_save_all",
        "exclude_fids",
    ];
    if payload
        .as_object()
        .is_none_or(|p| p.len() != KEYS.len() || p.keys().any(|k| !KEYS.contains(&k.as_str())))
    {
        return Err(fail("转存请求包含未批准字段"));
    }
    let ids: Vec<String> = serde_json::from_value(payload["fid_list"].clone())
        .map_err(|_| fail("转存文件集合无效"))?;
    let expected: Vec<_> = record.items.iter().map(|i| i.id.clone()).collect();
    if ids != expected
        || payload["pwd_id"] != record.share_id
        || payload["to_pdir_fid"] != record.parent_id
        || payload["pdir_fid"] != "0"
        || payload["scene"] != "link"
        || payload["pdir_save_all"] != false
        || payload["exclude_fids"] != json!([])
        || payload["fid_token_list"].as_array().is_none_or(|t| {
            t.len() != ids.len() || t.iter().any(|v| v.as_str().is_none_or(str::is_empty))
        })
        || payload["stoken"].as_str().is_none_or(str::is_empty)
    {
        return Err(fail("转存请求与批准集合不一致"));
    }
    Ok(())
}
fn claim_submission(ledger: &AgentLedger, reference: &str) -> Result<(), AppError> {
    let mut db = connection(ledger)?;
    let tx = db.transaction().map_err(database)?;
    let body: String = tx
        .query_row(
            "SELECT record_json FROM agent_share_imports WHERE reference=?1 AND state='prepared'",
            [reference],
            |row| row.get(0),
        )
        .map_err(|_| fail("已提交或结果未知，禁止再次转存"))?;
    let record: Record = serde_json::from_str(&body).map_err(|_| fail("分享记录无效"))?;
    for item in &record.items {
        tx.execute("INSERT INTO agent_share_import_file_claims(source_id,share_id,parent_id,file_id,reference) VALUES(?1,?2,?3,?4,?5)",params![record.source_id,record.share_id,record.parent_id,item.id,reference]).map_err(|_|fail("所选集合与已提交或未知任务重叠，整批停止；不会重复转存"))?;
    }
    let changed=tx.execute("UPDATE agent_share_imports SET state='submitting' WHERE reference=?1 AND state='prepared'",[reference]).map_err(database)?;
    if changed != 1 {
        return Err(fail("已提交或结果未知，禁止再次转存"));
    }
    tx.commit().map_err(database)?;
    Ok(())
}

fn missing_submission_receipt(record: &Record) -> bool {
    record.state == "submitting" && record.task.is_none()
}
fn validate_query(path: &str, query: &Value) -> Result<(), AppError> {
    let allowed: &[&str] = match path {
        "share/sharepage/token" | "share/sharepage/save" => &[],
        "share/sharepage/detail" => &[
            "pwd_id",
            "stoken",
            "pdir_fid",
            "_page",
            "_size",
            "_fetch_total",
            "_sort",
        ],
        "file/sort" => &["pdir_fid", "_page", "_size", "_fetch_total", "_sort"],
        "file/info" => &["fid"],
        "task" => &["task_id", "retry_index"],
        _ => return Err(fail("分享端点未授权")),
    };
    if query
        .as_object()
        .is_none_or(|q| q.keys().any(|key| !allowed.contains(&key.as_str())))
    {
        return Err(fail("分享请求包含未批准查询字段"));
    }
    if matches!(path, "share/sharepage/detail" | "file/sort")
        && (query["_size"] != 100
            || query["_page"]
                .as_i64()
                .is_none_or(|p| !(1..=100).contains(&p))
            || query["_fetch_total"] != 1
            || query["_sort"] != "file_type:asc,updated_at:desc")
    {
        return Err(fail("分享分页或排序范围不匹配"));
    }
    Ok(())
}
/// PRIVATE sidecar reverse-RPC only. Not a Tauri command, never registered for WebViews.
pub async fn private_port(app: &tauri::AppHandle, args: Value) -> Result<Value, AppError> {
    let agent = app.state::<AgentState>();
    let backend = app.state::<Backend>();
    let reference = args["ref"]
        .as_str()
        .ok_or_else(|| fail("分享请求缺少范围"))?;
    let record = load(&agent.ledger, reference)?;
    checked_identity(app, &record)?;
    let path = args["path"].as_str().unwrap_or("");
    let payload = &args["payload"];
    let query = &args["params"];
    validate_query(path, query)?;
    let write = path == "share/sharepage/save";
    let post = matches!(path, "share/sharepage/token" | "share/sharepage/save");
    if !matches!(
        path,
        "share/sharepage/token"
            | "share/sharepage/detail"
            | "share/sharepage/save"
            | "file/info"
            | "file/sort"
            | "task"
    ) {
        return Err(fail("分享端点未授权"));
    }
    if matches!(path, "share/sharepage/token")
        && (payload["pwd_id"] != record.share_id
            || payload["support_visit_limit_private_share"] != true
            || payload["passcode"].as_str().is_none_or(|p| p.len() > 256))
    {
        return Err(fail("分享访问范围不匹配"));
    }
    if path == "share/sharepage/detail"
        && (query["pwd_id"] != record.share_id
            || query["pdir_fid"].as_str().is_none_or(|s| !valid_id(s))
            || query["stoken"]
                .as_str()
                .is_none_or(|s| s.is_empty() || s.len() > 8192))
    {
        return Err(fail("分享列表范围不匹配"));
    }
    if path == "file/info" && query["fid"] != record.parent_id
        || path == "file/sort" && query["pdir_fid"] != record.parent_id
    {
        return Err(fail("目标目录范围不匹配"));
    }
    if path == "task"
        && (record.task.is_none() || query["task_id"].as_str() != record.task.as_deref())
    {
        return Err(fail("任务核验范围不匹配"));
    }
    if write {
        approved(&agent.ledger, &record)?;
        validate_save(&record, payload)?;
    }
    let mut url = url::Url::parse(if path == "task" || path.starts_with("file/") {
        "https://drive-pc.quark.cn/1/clouddrive/"
    } else {
        "https://drive.quark.cn/1/clouddrive/"
    })
    .map_err(|_| fail("分享请求无效"))?
    .join(path)
    .map_err(|_| fail("分享请求无效"))?;
    {
        let mut pairs = url.query_pairs_mut();
        pairs.append_pair("pr", "ucpro").append_pair("fr", "pc");
        if let Some(params) = query.as_object() {
            for (k, v) in params {
                if k.len() > 64 {
                    return Err(fail("分享参数无效"));
                }
                let value = if let Some(s) = v.as_str() {
                    s.to_string()
                } else if let Some(n) = v.as_i64() {
                    n.to_string()
                } else {
                    return Err(fail("分享参数无效"));
                };
                if value.len() > 8192 {
                    return Err(fail("分享参数过长"));
                }
                pairs.append_pair(k, &value);
            }
        }
    }
    let mut request = HttpRequest {
        request_id: uuid::Uuid::new_v4().to_string(),
        provider_id: "quark".into(),
        account_id: record.source_id.clone(),
        method: if post { "POST" } else { "GET" }.into(),
        url: url.to_string(),
        headers: std::collections::BTreeMap::from([
            ("Content-Type".into(), "application/json".into()),
            (
                "Referer".into(),
                format!("https://pan.quark.cn/s/{}", record.share_id),
            ),
        ]),
        body: if post {
            Some(serde_json::to_vec(payload).map_err(|_| fail("分享请求无效"))?)
        } else {
            None
        },
        timeout_ms: Some(60000),
        proxy: None,
    };
    // Authorize once, then freeze the existing native cookie header before a
    // second identity check. Backend::request would re-authorize by id and could
    // pick up a different login between the grant check and credential injection.
    backend.accounts.authorize(&mut request)?;
    let credentials = backend.accounts.credentials(&record.source_id)?;
    backend
        .gateway
        .cookies
        .ensure(&record.source_id, credentials.cookie_store.as_deref())?;
    let cookie = backend
        .gateway
        .cookies
        .headers(&record.source_id, &request.url)?;
    if !cookie.is_empty() {
        request
            .headers
            .retain(|key, _| !key.eq_ignore_ascii_case("cookie"));
        request.headers.insert("Cookie".into(), cookie);
    }
    checked_identity(app, &record)?;
    if write {
        approved(&agent.ledger, &record)?;
        // Durable per-file claim is the last checkpoint before the HTTP send.
        claim_submission(&agent.ledger, reference)?;
    }
    let response = backend.gateway.request(request).await?;
    if response.body.len() > 900000 {
        return Err(fail("分享响应过大"));
    }
    let value: Value = serde_json::from_slice(&response.body).map_err(|_| fail("分享响应无效"))?;
    if write {
        if !(200..300).contains(&response.status)
            || value["status"] == "error"
            || value["code"].as_i64().is_some_and(|n| n != 0 && n != 200)
        {
            if value["data"]["task_id"].as_str().is_none_or(str::is_empty)
                && value["data"]["task_sync"] != true
                && (response.status >= 400 && response.status < 500 && response.status != 408
                    || (200..300).contains(&response.status)
                        && value["code"].as_i64().is_some_and(|n| n != 0 && n != 200))
            {
                connection(&agent.ledger)?
                    .execute(
                        "UPDATE agent_share_imports SET state='rejected' WHERE reference=?1",
                        [reference],
                    )
                    .map_err(database)?;
                connection(&agent.ledger)?
                    .execute(
                        "DELETE FROM agent_share_import_file_claims WHERE reference=?1",
                        [reference],
                    )
                    .map_err(database)?;
            }
            // Persist only numeric diagnostics. Provider messages can echo private URLs/tokens.
            connection(&agent.ledger)?.execute(
                "INSERT OR REPLACE INTO agent_share_import_rejections(reference,http_status,provider_code) VALUES(?1,?2,?3)",
                params![reference, i64::from(response.status), value["code"].as_i64()],
            ).map_err(database)?;
            return Err(fail("分享提交未确认成功，请核对原计划"));
        }
        if let Some(task) = value["data"]["task_id"]
            .as_str()
            .filter(|t| !t.is_empty() && t.len() < 256)
        {
            connection(&agent.ledger)?
                .execute(
                    "UPDATE agent_share_imports SET state='polling',task=?2 WHERE reference=?1",
                    params![reference, task],
                )
                .map_err(database)?;
        } else if value["data"]["task_sync"] == true {
            connection(&agent.ledger)?
                .execute(
                    "UPDATE agent_share_imports SET state='submitted_sync' WHERE reference=?1",
                    [reference],
                )
                .map_err(database)?;
        } else {
            return Err(fail("提交结果未知，禁止重发；请核验恢复"));
        }
    }
    if (200..300).contains(&response.status)
        && value["status"] != "error"
        && value["code"]
            .as_i64()
            .is_none_or(|code| code == 0 || code == 200)
        && (path == "task" && value["data"]["status"] == 2
            || write && value["data"]["task_sync"] == true)
    {
        let current = load(&agent.ledger, reference)?;
        if let Some(ids) = extract_task_targets(&value["data"], current.items.len()) {
            store_task_targets(&agent.ledger, &current, &ids)?;
        }
    }
    checked_identity(app, &record)?;
    if !(200..300).contains(&response.status) {
        return Err(fail("分享读取失败"));
    }
    Ok(value)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejected_submission_diagnostics_survive_reopen_without_private_response() {
        let dir = tempfile::tempdir().unwrap();
        let ledger = AgentLedger::open(dir.path()).unwrap();
        connection(&ledger).unwrap().execute(
            "INSERT INTO agent_share_import_rejections(reference,http_status,provider_code) VALUES('test-ref',200,41017)", [],
        ).unwrap();
        drop(ledger);
        let ledger = AgentLedger::open(dir.path()).unwrap();
        let rejection = connection(&ledger).unwrap().query_row(
            "SELECT http_status,provider_code FROM agent_share_import_rejections WHERE reference='test-ref'",
            [], |row| Ok((row.get(0)?, row.get(1)?)),
        ).unwrap();
        assert!(rejection_message(Some(rejection)).contains("提供商代码 41017"));
        assert!(rejection_message(Some((403, None))).contains("HTTP 403"));
        assert!(rejection_message(None).contains("未确认成功"));
    }
    fn record() -> Record {
        Record {
            reference: "native-ref".into(),
            run_id: "run".into(),
            source_id: "c55caa1b-82ca-4cc9-9fc5-8a2f2f73a001".into(),
            identity: "native-identity".into(),
            share_id: "ShareQA7a".into(),
            parent_id: "cdaf0000000000000000000000000001".into(),
            target_name: "QA".into(),
            items: vec![Item {
                id: "a1111111111111111111111111111111".into(),
                parent_id: "0".into(),
                name: "movie.mkv".into(),
                is_dir: false,
                size: 7,
            }],
            baseline: vec![],
            state: "prepared".into(),
            task: None,
            plan_id: None,
            action_id: None,
            intent: None,
            created_at: now_ms(),
        }
    }
    fn action(record: &Record) -> AgentPlanAction {
        AgentPlanAction {
            id: "action".into(),
            plan_id: "plan".into(),
            seq: 1,
            kind: "import_share".into(),
            permission_level: "L2".into(),
            selected_by_user: true,
            source_handle_id: None,
            target_scope_json: Some(scope_for(record)),
            params_json: params_for(record),
            inverse_op_json: None,
            idempotency_key: "test".into(),
        }
    }
    #[test]
    fn share_import_requires_bound_approved_selected_unchanged_plan() {
        let dir = tempfile::tempdir().unwrap();
        let ledger = AgentLedger::open(dir.path()).unwrap();
        let session = ledger
            .create_session("share test", "workspace", None, false)
            .unwrap();
        let run = ledger
            .begin_run(&session.id, None, "planner", "{}")
            .unwrap();
        let mut record = record();
        record.run_id = run.id.clone();
        insert(&ledger, &record).unwrap();
        let input = action(&record);
        let (plan, actions) = ledger
            .save_plan(
                &run.id,
                "frozen-hash",
                "share",
                "selected only",
                "L2",
                &[input],
            )
            .unwrap();
        bind_plan(&ledger, &plan, &actions).unwrap();
        record = load(&ledger, &record.reference).unwrap();
        assert!(approved(&ledger, &record).is_err());
        assert!(ledger
            .approve_plan(&plan.id, "old-hash", &[actions[0].id.clone()])
            .is_err());
        ledger.approve_plan(&plan.id, "frozen-hash", &[]).unwrap();
        assert!(approved(&ledger, &record).is_err());
        ledger
            .approve_plan(&plan.id, "frozen-hash", &[actions[0].id.clone()])
            .unwrap();
        assert_eq!(approved(&ledger, &record).unwrap().id, actions[0].id);
        assert!(validate_action(&ledger, &run.id, &actions[0]).is_err());
        ledger
            .connect()
            .unwrap()
            .execute(
                "UPDATE agent_plan_actions SET params_json='{}' WHERE id=?1",
                [&actions[0].id],
            )
            .unwrap();
        assert!(approved(&ledger, &record).is_err());
    }
    #[test]
    fn share_import_native_gate_rejects_extra_files_other_target_and_extra_fields() {
        let record = record();
        let payload = json!({"pwd_id":record.share_id,"stoken":"private-test-token","fid_list":[record.items[0].id],"fid_token_list":["private-file-token"],"to_pdir_fid":record.parent_id,"pdir_fid":"0","scene":"link","pdir_save_all":false,"exclude_fids":[]});
        validate_save(&record, &payload).unwrap();
        let mut p = payload.clone();
        p["fid_list"] = json!([record.items[0].id, "b2222222222222222222222222222222"]);
        assert!(validate_save(&record, &p).is_err());
        let mut p = payload.clone();
        p["to_pdir_fid"] = json!("0");
        assert!(validate_save(&record, &p).is_err());
        let mut p = payload.clone();
        p["pdir_save_all"] = json!(true);
        assert!(validate_save(&record, &p).is_err());
        let mut p = payload.clone();
        p["url"] = json!("https://untrusted.invalid");
        assert!(validate_save(&record, &p).is_err());
        let mut p = payload;
        p["fid_token_list"] = json!([]);
        assert!(validate_save(&record, &p).is_err());
        let q = json!({"pdir_fid":record.parent_id,"_page":1,"_size":100,"_fetch_total":1,"_sort":"file_type:asc,updated_at:desc"});
        validate_query("file/sort", &q).unwrap();
        let mut bad = q.clone();
        bad["_page"] = json!(101);
        assert!(validate_query("file/sort", &bad).is_err());
        let mut bad = q;
        bad["url"] = json!("https://untrusted.invalid");
        assert!(validate_query("file/sort", &bad).is_err());
        assert!(validate_query("file/delete", &json!({})).is_err());
    }
    #[test]
    fn share_import_concurrent_claim_allows_exactly_one_submitter_across_connections() {
        let dir = tempfile::tempdir().unwrap();
        let ledger = AgentLedger::open(dir.path()).unwrap();
        let record = record();
        insert(&ledger, &record).unwrap();
        let barrier = std::sync::Arc::new(std::sync::Barrier::new(2));
        let workers: Vec<_> = (0..2)
            .map(|_| {
                let ledger = ledger.clone();
                let reference = record.reference.clone();
                let barrier = barrier.clone();
                std::thread::spawn(move || {
                    barrier.wait();
                    claim_submission(&ledger, &reference).is_ok()
                })
            })
            .collect();
        assert_eq!(
            workers
                .into_iter()
                .filter_map(|worker| worker.join().ok())
                .filter(|ok| *ok)
                .count(),
            1
        );
        assert_eq!(
            load(&ledger, &record.reference).unwrap().state,
            "submitting"
        );
    }
    #[test]
    fn share_import_unknown_without_provider_receipt_cannot_be_inferred_from_matching_target() {
        let dir = tempfile::tempdir().unwrap();
        let ledger = AgentLedger::open(dir.path()).unwrap();
        let mut record = record();
        record.state = "submitting".into();
        insert(&ledger, &record).unwrap();
        let mut landed = record.items[0].clone();
        landed.parent_id = record.parent_id.clone();
        landed.id = "f1111111111111111111111111111111".into();
        assert!(missing_submission_receipt(&record));
        assert!(finish(&ledger, &record, &json!({"landed":[landed]})).is_err());
        assert_eq!(
            load(&ledger, &record.reference).unwrap().state,
            "submitting"
        );
        connection(&ledger)
            .unwrap()
            .execute(
                "UPDATE agent_share_imports SET state='submitted_sync' WHERE reference=?1",
                [&record.reference],
            )
            .unwrap();
        let current = load(&ledger, &record.reference).unwrap();
        store_task_targets(&ledger, &current, &[landed.id.clone()]).unwrap();
        let proof = finish(&ledger, &record, &json!({"landed":[landed]})).unwrap();
        assert!(!proof.contains("identity"));
        assert!(!proof.contains("token"));
    }
    #[test]
    fn share_import_overlapping_batch_after_unknown_and_restart_cannot_resubmit_any_file() {
        let dir = tempfile::tempdir().unwrap();
        let ledger = AgentLedger::open(dir.path()).unwrap();
        let first = record();
        insert(&ledger, &first).unwrap();
        let mut save_calls = 0;
        claim_submission(&ledger, &first.reference).unwrap();
        save_calls += 1;
        drop(ledger);
        let ledger = AgentLedger::open(dir.path()).unwrap();
        let mut overlap = record();
        overlap.reference = "new-reference".into();
        overlap.run_id = "new-run".into();
        let mut b = overlap.items[0].clone();
        b.id = "b2222222222222222222222222222222".into();
        b.name = "subtitle.srt".into();
        // Acquire B first to prove that detecting A rolls the WHOLE new batch back.
        overlap.items.insert(0, b.clone());
        insert(&ledger, &overlap).unwrap();
        if claim_submission(&ledger, &overlap.reference).is_ok() {
            save_calls += 1;
        }
        assert_eq!(save_calls, 1);
        assert_eq!(load(&ledger, &overlap.reference).unwrap().state, "prepared");
        let count: i64 = connection(&ledger)
            .unwrap()
            .query_row(
                "SELECT count(*) FROM agent_share_import_file_claims WHERE reference=?1",
                [&overlap.reference],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(count, 0);
        let mut independent = record();
        independent.reference = "b-only".into();
        independent.items = vec![b];
        insert(&ledger, &independent).unwrap();
        claim_submission(&ledger, &independent.reference).unwrap();
        let mut duplicate = record();
        duplicate.reference = "a-again".into();
        insert(&ledger, &duplicate).unwrap();
        assert!(claim_submission(&ledger, &duplicate.reference).is_err());
        // Legacy whole-set rows are conservatively backfilled on reopen too.
        connection(&ledger)
            .unwrap()
            .execute(
                "DELETE FROM agent_share_import_file_claims WHERE reference=?1",
                [&first.reference],
            )
            .unwrap();
        let reopened = AgentLedger::open(dir.path()).unwrap();
        assert!(claim_submission(&reopened, &duplicate.reference).is_err());
    }
    #[test]
    fn share_import_explicit_provider_target_set_survives_restart_and_rejects_unrelated_y() {
        let dir = tempfile::tempdir().unwrap();
        let ledger = AgentLedger::open(dir.path()).unwrap();
        let mut record = record();
        record.state = "polling".into();
        insert(&ledger, &record).unwrap();
        connection(&ledger)
            .unwrap()
            .execute(
                "UPDATE agent_share_imports SET task='provider-task' WHERE reference=?1",
                [&record.reference],
            )
            .unwrap();
        record = load(&ledger, &record.reference).unwrap();
        assert!(extract_task_targets(&json!({"status":2}), 1).is_none());
        let x = "f1111111111111111111111111111111".to_string();
        let y = "eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";
        // This fixture declares the locally supported schema, not a live-Quark assertion.
        let raw = json!({"status":2,"save_as":{"save_as_top_fids":[x]}});
        store_task_targets(&ledger, &record, &extract_task_targets(&raw, 1).unwrap()).unwrap();
        drop(ledger);
        let ledger = AgentLedger::open(dir.path()).unwrap();
        assert_eq!(
            load_task_targets(&ledger, &record).unwrap(),
            Some(vec![x.clone()])
        );
        let mut unrelated = record.items[0].clone();
        unrelated.id = y.into();
        unrelated.parent_id = record.parent_id.clone();
        assert!(finish(&ledger, &record, &json!({"landed":[unrelated]})).is_err());
        let mut actual = unrelated;
        actual.id = x;
        let proof = finish(&ledger, &record, &json!({"landed":[actual]})).unwrap();
        assert!(proof.contains("taskTargetIds"));
    }
    #[test]
    fn share_import_initial_submit_uses_fresh_task_but_preserves_frozen_manifest() {
        let dir = tempfile::tempdir().unwrap();
        let ledger = AgentLedger::open(dir.path()).unwrap();
        let frozen = record();
        insert(&ledger, &frozen).unwrap();
        assert!(frozen.task.is_none());
        claim_submission(&ledger, &frozen.reference).unwrap();
        connection(&ledger).unwrap().execute("UPDATE agent_share_imports SET state='polling',task='new-task-T' WHERE reference=?1",[&frozen.reference]).unwrap();
        let acknowledged = load(&ledger, &frozen.reference).unwrap();
        let target = "f1111111111111111111111111111111".to_string();
        store_task_targets(&ledger, &acknowledged, &[target.clone()]).unwrap();
        let mut landed = frozen.items[0].clone();
        landed.id = target;
        landed.parent_id = frozen.parent_id.clone();
        let proof = finish(&ledger, &frozen, &json!({"landed":[landed]})).unwrap();
        assert!(proof.contains("taskTargetIds"));
        assert!(frozen.task.is_none());
        assert_eq!(
            load(&ledger, &frozen.reference).unwrap().items,
            frozen.items
        );
    }
    #[test]
    fn quark_ids_accept_root_and_real_format_hex_but_not_source_uuid_or_share_id() {
        assert!(valid_id("0"));
        assert!(valid_id("cdaf7915d50e4ccc8c90a88ccc8661c8"));
        assert!(valid_id("50a3d3b035a24264ad3caa5d5ee5bf15"));
        assert!(!valid_id("99"));
        assert!(!valid_id("g1111111111111111111111111111111"));
        assert!(!valid_id("c55caa1b-82ca-4cc9-9fc5-8a2f2f73a001"));
        assert!(!valid_id("ShareQA7a"));
        let mut fixture = record();
        validate_items(&fixture.items).unwrap();
        fixture.items[0].id = "0".into();
        assert!(validate_items(&fixture.items).is_err());
    }
    #[test]
    fn share_import_forged_reference_manifest_scope_level_and_run_are_rejected() {
        let dir = tempfile::tempdir().unwrap();
        let ledger = AgentLedger::open(dir.path()).unwrap();
        let record = record();
        insert(&ledger, &record).unwrap();
        let valid = action(&record);
        validate_action(&ledger, "run", &valid).unwrap();
        let mut forged = valid.clone();
        forged.params_json = forged.params_json.replace("native-ref", "fake-ref");
        assert!(validate_action(&ledger, "run", &forged).is_err());
        let mut forged = valid.clone();
        forged.params_json = forged.params_json.replace("movie.mkv", "different.mkv");
        assert!(validate_action(&ledger, "run", &forged).is_err());
        let mut forged = valid.clone();
        forged.permission_level = "L1".into();
        assert!(validate_action(&ledger, "run", &forged).is_err());
        let mut forged = valid.clone();
        forged.target_scope_json = Some("{}".into());
        assert!(validate_action(&ledger, "run", &forged).is_err());
        assert!(validate_action(&ledger, "different-run", &valid).is_err());
    }
    #[test]
    fn share_import_submitting_claim_and_task_survive_reopen_and_block_second_claim() {
        let dir = tempfile::tempdir().unwrap();
        let ledger = AgentLedger::open(dir.path()).unwrap();
        let record = record();
        insert(&ledger, &record).unwrap();
        let db = connection(&ledger).unwrap();
        claim_submission(&ledger, &record.reference).unwrap();
        drop(db);
        drop(ledger);
        let ledger = AgentLedger::open(dir.path()).unwrap();
        assert_eq!(
            load(&ledger, &record.reference).unwrap().state,
            "submitting"
        );
        assert_eq!(connection(&ledger).unwrap().execute("UPDATE agent_share_imports SET state='submitting' WHERE reference=?1 AND state='prepared'",[&record.reference]).unwrap(),0);
        connection(&ledger).unwrap().execute("UPDATE agent_share_imports SET state='polling',task='task-from-provider' WHERE reference=?1",[&record.reference]).unwrap();
        let reopened = AgentLedger::open(dir.path()).unwrap();
        let saved = load(&reopened, &record.reference).unwrap();
        assert_eq!(saved.state, "polling");
        assert_eq!(saved.task.as_deref(), Some("task-from-provider"));
    }
    #[test]
    fn share_import_does_not_mark_existing_ambiguous_or_missing_files_successful() {
        let dir = tempfile::tempdir().unwrap();
        let ledger = AgentLedger::open(dir.path()).unwrap();
        let mut record = record();
        record.state = "submitted_sync".into();
        insert(&ledger, &record).unwrap();
        store_task_targets(
            &ledger,
            &record,
            &["f1111111111111111111111111111111".into()],
        )
        .unwrap();
        assert!(finish(&ledger, &record, &json!({"landed":[]})).is_err());
        let mut item = record.items[0].clone();
        item.parent_id = "cdaf0000000000000000000000000001".into();
        item.id = "f1111111111111111111111111111111".into();
        record.baseline = vec![item.clone()];
        assert!(finish(&ledger, &record, &json!({"landed":[item]})).is_err());
        record.baseline.clear();
        assert!(finish(&ledger, &record, &json!({"landed":[item,item]})).is_err());
        let current = load(&ledger, &record.reference).unwrap();
        store_task_targets(&ledger, &current, &[item.id.clone()]).unwrap();
        let proof = finish(&ledger, &record, &json!({"landed":[item]})).unwrap();
        assert!(proof.contains("verifiedAt"));
        assert_eq!(load(&ledger, &record.reference).unwrap().state, "verified");
    }
}
