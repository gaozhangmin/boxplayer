use crate::settings::AppError;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

fn db_error(_: rusqlite::Error) -> AppError {
    AppError::new(
        "AGENT_DATABASE",
        "无法读写网盘助手状态账本",
        true,
    )
}

pub fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

#[derive(Clone)]
pub struct AgentLedger {
    pub path: PathBuf,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AgentSession {
    pub id: String,
    pub title: String,
    pub preferred_mode: String,
    pub bound_context_json: Option<String>,
    pub context_locked: bool,
    pub created_at: i64,
    pub updated_at: i64,
    pub archived_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AgentMessage {
    pub id: String,
    pub session_id: String,
    pub parent_id: Option<String>,
    pub role: String,
    pub parts_json: String,
    pub model_id: Option<String>,
    pub token_usage_json: Option<String>,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AgentRun {
    pub id: String,
    pub session_id: String,
    pub recipe_id: Option<String>,
    pub subagent_kind: String,
    pub status: String,
    pub account_identities_json: String,
    pub error_code: Option<String>,
    pub error_message: Option<String>,
    pub started_at: i64,
    pub finished_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AgentResourceHandle {
    pub handle_id: String,
    pub run_id: String,
    pub source_id: String,
    pub account_id: String,
    pub account_identity: String,
    pub provider_id: String,
    pub drive_id: String,
    pub file_id: String,
    pub parent_id: String,
    pub name: String,
    pub is_dir: bool,
    pub size: i64,
    pub modified: Option<i64>,
    pub content_hash: Option<String>,
    pub issued_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AgentPlan {
    pub id: String,
    pub run_id: String,
    pub plan_hash: String,
    pub title: String,
    pub summary: String,
    pub risk_summary: String,
    pub status: String,
    pub created_at: i64,
    pub approved_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AgentPlanAction {
    pub id: String,
    pub plan_id: String,
    pub seq: i64,
    pub kind: String,
    pub permission_level: String,
    pub selected_by_user: bool,
    pub source_handle_id: Option<String>,
    pub target_scope_json: Option<String>,
    pub params_json: String,
    pub inverse_op_json: Option<String>,
    pub idempotency_key: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AgentActionReceipt {
    pub id: String,
    pub action_id: String,
    pub run_id: String,
    pub idempotency_key: String,
    pub status: String,
    pub preflight_snapshot_json: Option<String>,
    pub verification_json: Option<String>,
    pub error_message: Option<String>,
    pub executed_at: i64,
    pub settled_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentSessionDetail {
    pub session: AgentSession,
    pub messages: Vec<AgentMessage>,
    pub runs: Vec<AgentRun>,
    pub plans: Vec<AgentPlan>,
    pub actions: Vec<AgentPlanAction>,
    pub receipts: Vec<AgentActionReceipt>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AgentRecoverySummary {
    pub reconciling_runs: usize,
    pub partial_runs: usize,
    pub interrupted_planning_runs: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AgentActiveSummary {
    pub awaiting_approval_plans: usize,
    pub reconciling_runs: usize,
    pub planning_runs: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AgentRecipe {
    pub id: String,
    pub slug: String,
    pub title: String,
    pub description: String,
    pub schema_json: String,
    pub default_model_tier: String,
    pub provider_id: Option<String>,
    pub allowed_tools_json: String,
    pub is_builtin: bool,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AgentSchedule {
    pub id: String,
    pub recipe_id: String,
    pub scope_json: String,
    pub cron_slots_json: String,
    pub enabled: bool,
    pub last_run_at: Option<i64>,
    pub next_run_at: Option<i64>,
    pub last_slot_key: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpsertRecipeInput {
    pub id: Option<String>,
    pub slug: String,
    pub title: String,
    pub description: String,
    pub schema_json: String,
    pub default_model_tier: Option<String>,
    pub provider_id: Option<String>,
    pub allowed_tools_json: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpsertScheduleInput {
    pub id: Option<String>,
    pub recipe_id: String,
    pub scope_json: String,
    pub cron_slots_json: String,
    pub enabled: Option<bool>,
}

impl AgentLedger {
    pub fn open(directory: &Path) -> Result<Self, AppError> {
        fs::create_dir_all(directory).map_err(AppError::io)?;
        let ledger = Self {
            path: directory.join("agent_ledger.db"),
        };
        let db = ledger.connect()?;
        crate::storage::enable_incremental_auto_vacuum_for_new_db(&db);
        db.execute_batch(
            "PRAGMA journal_mode=WAL;
            PRAGMA foreign_keys=ON;
            CREATE TABLE IF NOT EXISTS agent_sessions (
              id TEXT PRIMARY KEY,
              title TEXT NOT NULL,
              preferred_mode TEXT NOT NULL DEFAULT 'drawer',
              bound_context_json TEXT,
              context_locked INTEGER NOT NULL DEFAULT 0,
              created_at INTEGER NOT NULL,
              updated_at INTEGER NOT NULL,
              archived_at INTEGER
            );
            CREATE TABLE IF NOT EXISTS agent_messages (
              id TEXT PRIMARY KEY,
              session_id TEXT NOT NULL REFERENCES agent_sessions(id) ON DELETE CASCADE,
              parent_id TEXT,
              role TEXT NOT NULL,
              parts_json TEXT NOT NULL,
              model_id TEXT,
              token_usage_json TEXT,
              created_at INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_agent_messages_session ON agent_messages(session_id, created_at);
            CREATE TABLE IF NOT EXISTS agent_runs (
              id TEXT PRIMARY KEY,
              session_id TEXT NOT NULL REFERENCES agent_sessions(id) ON DELETE CASCADE,
              recipe_id TEXT,
              subagent_kind TEXT NOT NULL DEFAULT 'planner',
              status TEXT NOT NULL,
              account_identities_json TEXT NOT NULL,
              error_code TEXT,
              error_message TEXT,
              started_at INTEGER NOT NULL,
              finished_at INTEGER
            );
            CREATE INDEX IF NOT EXISTS idx_agent_runs_session ON agent_runs(session_id, started_at DESC);
            CREATE TABLE IF NOT EXISTS agent_resource_handles (
              handle_id TEXT PRIMARY KEY,
              run_id TEXT NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE,
              source_id TEXT NOT NULL,
              account_id TEXT NOT NULL,
              account_identity TEXT NOT NULL,
              provider_id TEXT NOT NULL,
              drive_id TEXT NOT NULL,
              file_id TEXT NOT NULL,
              parent_id TEXT NOT NULL,
              name TEXT NOT NULL,
              is_dir INTEGER NOT NULL,
              size INTEGER NOT NULL,
              modified INTEGER,
              content_hash TEXT,
              issued_at INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_agent_handles_run ON agent_resource_handles(run_id);
            CREATE TABLE IF NOT EXISTS agent_plans (
              id TEXT PRIMARY KEY,
              run_id TEXT NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE,
              plan_hash TEXT NOT NULL,
              title TEXT NOT NULL,
              summary TEXT NOT NULL,
              risk_summary TEXT NOT NULL,
              status TEXT NOT NULL,
              created_at INTEGER NOT NULL,
              approved_at INTEGER
            );
            CREATE TABLE IF NOT EXISTS agent_plan_actions (
              id TEXT PRIMARY KEY,
              plan_id TEXT NOT NULL REFERENCES agent_plans(id) ON DELETE CASCADE,
              seq INTEGER NOT NULL,
              kind TEXT NOT NULL,
              permission_level TEXT NOT NULL,
              selected_by_user INTEGER NOT NULL DEFAULT 1,
              source_handle_id TEXT REFERENCES agent_resource_handles(handle_id),
              target_scope_json TEXT,
              params_json TEXT NOT NULL,
              inverse_op_json TEXT,
              idempotency_key TEXT NOT NULL UNIQUE
            );
            CREATE INDEX IF NOT EXISTS idx_agent_actions_plan ON agent_plan_actions(plan_id, seq);
            CREATE TABLE IF NOT EXISTS agent_action_receipts (
              id TEXT PRIMARY KEY,
              action_id TEXT NOT NULL REFERENCES agent_plan_actions(id) ON DELETE CASCADE,
              run_id TEXT NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE,
              idempotency_key TEXT NOT NULL UNIQUE,
              status TEXT NOT NULL,
              preflight_snapshot_json TEXT,
              verification_json TEXT,
              error_message TEXT,
              executed_at INTEGER NOT NULL,
              settled_at INTEGER
            );
            CREATE TABLE IF NOT EXISTS agent_recipes (
              id TEXT PRIMARY KEY,
              slug TEXT NOT NULL UNIQUE,
              title TEXT NOT NULL,
              description TEXT NOT NULL,
              schema_json TEXT NOT NULL,
              default_model_tier TEXT NOT NULL DEFAULT 'balanced',
              provider_id TEXT,
              allowed_tools_json TEXT NOT NULL,
              is_builtin INTEGER NOT NULL DEFAULT 0,
              updated_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS agent_schedules (
              id TEXT PRIMARY KEY,
              recipe_id TEXT NOT NULL REFERENCES agent_recipes(id) ON DELETE CASCADE,
              scope_json TEXT NOT NULL,
              cron_slots_json TEXT NOT NULL,
              enabled INTEGER NOT NULL DEFAULT 1,
              last_run_at INTEGER,
              next_run_at INTEGER,
              last_slot_key TEXT
            );
            CREATE TABLE IF NOT EXISTS drive_index_entries (
              entry_key TEXT PRIMARY KEY,
              source_id TEXT NOT NULL,
              drive_id TEXT NOT NULL,
              file_id TEXT NOT NULL,
              parent_id TEXT NOT NULL,
              name TEXT NOT NULL,
              ext TEXT NOT NULL,
              is_dir INTEGER NOT NULL,
              size INTEGER NOT NULL,
              modified INTEGER,
              content_hash TEXT,
              indexed_at INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_drive_index_source ON drive_index_entries(source_id);
            CREATE INDEX IF NOT EXISTS idx_drive_index_parent ON drive_index_entries(source_id, drive_id, parent_id);
            CREATE INDEX IF NOT EXISTS idx_drive_index_hash ON drive_index_entries(content_hash);
            CREATE VIRTUAL TABLE IF NOT EXISTS drive_index_fts USING fts5(
              name, ext, content='drive_index_entries', content_rowid='rowid', tokenize='unicode61'
            );
            CREATE TRIGGER IF NOT EXISTS trg_drive_index_ai AFTER INSERT ON drive_index_entries BEGIN
              INSERT INTO drive_index_fts(rowid, name, ext) VALUES (new.rowid, new.name, new.ext);
            END;
            CREATE TRIGGER IF NOT EXISTS trg_drive_index_ad AFTER DELETE ON drive_index_entries BEGIN
              INSERT INTO drive_index_fts(drive_index_fts, rowid, name, ext) VALUES('delete', old.rowid, old.name, old.ext);
            END;
            CREATE TRIGGER IF NOT EXISTS trg_drive_index_au AFTER UPDATE ON drive_index_entries BEGIN
              INSERT INTO drive_index_fts(drive_index_fts, rowid, name, ext) VALUES('delete', old.rowid, old.name, old.ext);
              INSERT INTO drive_index_fts(rowid, name, ext) VALUES (new.rowid, new.name, new.ext);
            END;
            CREATE TABLE IF NOT EXISTS agent_relay_jobs (
              id TEXT PRIMARY KEY,
              source_account_id TEXT NOT NULL,
              source_provider_id TEXT NOT NULL,
              source_file_id TEXT NOT NULL,
              source_name TEXT NOT NULL,
              expected_size INTEGER NOT NULL,
              expected_sha256 TEXT,
              target_account_id TEXT NOT NULL,
              target_provider_id TEXT NOT NULL,
              target_parent_id TEXT NOT NULL,
              conflict TEXT NOT NULL DEFAULT 'ignore',
              stage TEXT NOT NULL,
              staging_path TEXT NOT NULL,
              download_task_id TEXT,
              upload_job_id TEXT,
              verified_size INTEGER,
              verified_sha256 TEXT,
              error_message TEXT,
              created_at INTEGER NOT NULL,
              updated_at INTEGER NOT NULL
            );",
        )
        .map_err(db_error)?;
        // Relay identities are immutable creation snapshots. Legacy rows remain
        // unbound and must never silently adopt whichever account is live now.
        db.execute_batch("BEGIN IMMEDIATE;").map_err(db_error)?;
        for column in ["source_account_identity", "target_account_identity"] {
            let present: i64 = db.query_row(
                "SELECT COUNT(*) FROM pragma_table_info('agent_relay_jobs') WHERE name=?1",
                [column], |row| row.get(0),
            ).map_err(db_error)?;
            if present == 0 {
                db.execute(&format!("ALTER TABLE agent_relay_jobs ADD COLUMN {column} TEXT"), [])
                    .map_err(db_error)?;
            }
        }
        db.execute("UPDATE agent_relay_jobs SET stage='paused', error_message='旧搬运任务缺少创建时账号身份，请取消后重新创建；不会自动认领当前账号' WHERE (source_account_identity IS NULL OR target_account_identity IS NULL) AND stage NOT IN ('completed','cancelled','failed')", []).map_err(db_error)?;
        db.execute_batch("COMMIT;").map_err(db_error)?;
        seed_builtin_recipes(&db)?;
        Ok(ledger)
    }

    pub fn connect(&self) -> Result<Connection, AppError> {
        let db = Connection::open(&self.path).map_err(db_error)?;
        db.busy_timeout(std::time::Duration::from_secs(5))
            .map_err(db_error)?;
        db.execute_batch("PRAGMA foreign_keys=ON;")
            .map_err(db_error)?;
        Ok(db)
    }

    /// Startup crash recovery: transition leftover `executing` runs to `reconciling` or `partial`,
    /// and leftover `planning` runs to `failed` so interrupted sessions never remain stuck.
    pub fn recover_interrupted_runs(&self) -> Result<AgentRecoverySummary, AppError> {
        let mut db = self.connect()?;
        let now = now_ms();
        let tx = db.transaction().map_err(db_error)?;
        let mut summary = AgentRecoverySummary::default();

        let executing_ids: Vec<String> = {
            let mut stmt = tx
                .prepare("SELECT id FROM agent_runs WHERE status = 'executing'")
                .map_err(db_error)?;
            let rows = stmt
                .query_map([], |row| row.get::<_, String>(0))
                .map_err(db_error)?;
            rows.collect::<Result<Vec<_>, _>>().map_err(db_error)?
        };

        for run_id in executing_ids {
            tx.execute(
                "UPDATE agent_action_receipts SET status = 'reconciling' WHERE run_id = ?1 AND status IN ('pending', 'running')",
                params![run_id],
            )
            .map_err(db_error)?;
            let total_receipts: i64 = tx
                .query_row(
                    "SELECT COUNT(*) FROM agent_action_receipts WHERE run_id = ?1",
                    params![run_id],
                    |r| r.get(0),
                )
                .map_err(db_error)?;
            let unresolved_receipts: i64 = tx
                .query_row(
                    "SELECT COUNT(*) FROM agent_action_receipts WHERE run_id = ?1 AND status IN ('pending', 'reconciling')",
                    params![run_id],
                    |r| r.get(0),
                )
                .map_err(db_error)?;

            if total_receipts > 0 && unresolved_receipts == 0 {
                tx.execute(
                    "UPDATE agent_runs SET status = 'partial', error_code = 'CRASH_RECOVERY', error_message = '应用在执行期间重启，部分动作已完成', finished_at = ?2 WHERE id = ?1",
                    params![run_id, now],
                )
                .map_err(db_error)?;
                summary.partial_runs += 1;
            } else {
                tx.execute(
                    "UPDATE agent_runs SET status = 'reconciling', error_code = 'CRASH_RECOVERY', error_message = '应用在执行期间重启，待回读定态' WHERE id = ?1",
                    params![run_id],
                )
                .map_err(db_error)?;
                summary.reconciling_runs += 1;
            }
        }

        let interrupted = tx
            .execute(
                "UPDATE agent_runs SET status = 'failed', error_code = 'INTERRUPTED', error_message = '上次规划在应用关闭前中断', finished_at = ?1 WHERE status = 'planning'",
                params![now],
            )
            .map_err(db_error)?;
        summary.interrupted_planning_runs = interrupted;
        tx.commit().map_err(db_error)?;
        Ok(summary)
    }

    pub fn list_sessions(&self, include_archived: bool) -> Result<Vec<AgentSession>, AppError> {
        let db = self.connect()?;
        let sql = if include_archived {
            "SELECT id, title, preferred_mode, bound_context_json, context_locked, created_at, updated_at, archived_at FROM agent_sessions ORDER BY updated_at DESC, created_at DESC"
        } else {
            "SELECT id, title, preferred_mode, bound_context_json, context_locked, created_at, updated_at, archived_at FROM agent_sessions WHERE archived_at IS NULL ORDER BY updated_at DESC, created_at DESC"
        };
        let mut stmt = db.prepare(sql).map_err(db_error)?;
        let rows = stmt
            .query_map([], map_session)
            .map_err(db_error)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(db_error)
    }

    pub fn create_session(
        &self,
        title: &str,
        preferred_mode: &str,
        bound_context_json: Option<&str>,
        context_locked: bool,
    ) -> Result<AgentSession, AppError> {
        validate_mode(preferred_mode)?;
        if let Some(ctx) = bound_context_json {
            if ctx.len() > 256 * 1024 {
                return Err(AppError::new("AGENT_INPUT", "会话上下文过大", false));
            }
        }
        let clean_title = title.trim();
        let final_title = if clean_title.is_empty() {
            "新网盘助手会话"
        } else if clean_title.len() > 200 {
            &clean_title[..clean_title.char_indices().take_while(|(i, _)| *i < 200).last().map(|(i, c)| i + c.len_utf8()).unwrap_or(0)]
        } else {
            clean_title
        };
        let now = now_ms();
        let id = format!("sess_{}", uuid::Uuid::new_v4());
        let db = self.connect()?;
        db.execute(
            "INSERT INTO agent_sessions (id, title, preferred_mode, bound_context_json, context_locked, created_at, updated_at, archived_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, NULL)",
            params![id, final_title, preferred_mode, bound_context_json, i64::from(context_locked), now, now],
        )
        .map_err(db_error)?;
        self.get_session(&id)?
            .ok_or_else(|| AppError::new("AGENT_DATABASE", "无法读取刚创建的会话", true))
    }

    pub fn get_session(&self, session_id: &str) -> Result<Option<AgentSession>, AppError> {
        let db = self.connect()?;
        db.query_row(
            "SELECT id, title, preferred_mode, bound_context_json, context_locked, created_at, updated_at, archived_at FROM agent_sessions WHERE id = ?1",
            params![session_id],
            map_session,
        )
        .optional()
        .map_err(db_error)
    }

    pub fn archive_session(&self, session_id: &str, archived: bool) -> Result<AgentSession, AppError> {
        let db = self.connect()?;
        let now = now_ms();
        let archived_at = if archived { Some(now) } else { None };
        let changed = db
            .execute(
                "UPDATE agent_sessions SET archived_at = ?2, updated_at = ?3 WHERE id = ?1",
                params![session_id, archived_at, now],
            )
            .map_err(db_error)?;
        if changed == 0 {
            return Err(AppError::new("AGENT_SESSION_MISSING", "会话不存在", false));
        }
        self.get_session(session_id)?
            .ok_or_else(|| AppError::new("AGENT_SESSION_MISSING", "会话不存在", false))
    }

    pub fn update_session_context(
        &self,
        session_id: &str,
        title: Option<&str>,
        preferred_mode: Option<&str>,
        bound_context_json: Option<Option<&str>>,
        context_locked: Option<bool>,
    ) -> Result<AgentSession, AppError> {
        let existing = self
            .get_session(session_id)?
            .ok_or_else(|| AppError::new("AGENT_SESSION_MISSING", "会话不存在", false))?;
        let next_mode = preferred_mode.unwrap_or(&existing.preferred_mode);
        validate_mode(next_mode)?;
        if let Some(Some(ctx)) = bound_context_json {
            if ctx.len() > 256 * 1024 {
                return Err(AppError::new("AGENT_INPUT", "会话上下文过大", false));
            }
        }
        let next_title = title
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(&existing.title);
        let next_ctx = match bound_context_json {
            Some(v) => v.map(str::to_owned),
            None => existing.bound_context_json,
        };
        let next_locked = context_locked.unwrap_or(existing.context_locked);
        let now = now_ms();
        self.connect()?
            .execute(
                "UPDATE agent_sessions SET title = ?2, preferred_mode = ?3, bound_context_json = ?4, context_locked = ?5, updated_at = ?6 WHERE id = ?1",
                params![session_id, next_title, next_mode, next_ctx, i64::from(next_locked), now],
            )
            .map_err(db_error)?;
        self.get_session(session_id)?
            .ok_or_else(|| AppError::new("AGENT_SESSION_MISSING", "会话不存在", false))
    }

    pub fn append_message(
        &self,
        session_id: &str,
        parent_id: Option<&str>,
        role: &str,
        parts_json: &str,
        model_id: Option<&str>,
        token_usage_json: Option<&str>,
    ) -> Result<AgentMessage, AppError> {
        if !matches!(role, "user" | "assistant" | "system_note") {
            return Err(AppError::new("AGENT_INPUT", "无效的消息角色", false));
        }
        if parts_json.len() > 2 * 1024 * 1024 {
            return Err(AppError::new("AGENT_INPUT", "消息内容超出长度限制", false));
        }
        let mut db = self.connect()?;
        let tx = db.transaction().map_err(db_error)?;
        let session_exists: bool = tx
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM agent_sessions WHERE id = ?1)",
                params![session_id],
                |r| r.get(0),
            )
            .map_err(db_error)?;
        if !session_exists {
            return Err(AppError::new("AGENT_SESSION_MISSING", "会话不存在", false));
        }
        if let Some(pid) = parent_id {
            let parent_same_session: bool = tx
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM agent_messages WHERE id = ?1 AND session_id = ?2)",
                    params![pid, session_id],
                    |r| r.get(0),
                )
                .map_err(db_error)?;
            if !parent_same_session {
                return Err(AppError::new("AGENT_INPUT", "父消息不存在或不属于当前会话", false));
            }
        }
        let id = format!("msg_{}", uuid::Uuid::new_v4());
        let now = now_ms();
        tx.execute(
            "INSERT INTO agent_messages (id, session_id, parent_id, role, parts_json, model_id, token_usage_json, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![id, session_id, parent_id, role, parts_json, model_id, token_usage_json, now],
        )
        .map_err(db_error)?;
        tx.execute(
            "UPDATE agent_sessions SET updated_at = ?2 WHERE id = ?1",
            params![session_id, now],
        )
        .map_err(db_error)?;
        tx.commit().map_err(db_error)?;
        self.connect()?
            .query_row(
                "SELECT id, session_id, parent_id, role, parts_json, model_id, token_usage_json, created_at FROM agent_messages WHERE id = ?1",
                params![id],
                map_message,
            )
            .map_err(db_error)
    }

    pub fn begin_run(
        &self,
        session_id: &str,
        recipe_id: Option<&str>,
        subagent_kind: &str,
        account_identities_json: &str,
    ) -> Result<AgentRun, AppError> {
        if !matches!(
            subagent_kind,
            "planner" | "media_scout" | "organize_diff" | "doc_insight" | "mcp_external"
        ) {
            return Err(AppError::new("AGENT_INPUT", "无效的 Subagent 类型", false));
        }
        let mut db = self.connect()?;
        let tx = db.transaction().map_err(db_error)?;
        let session_exists: bool = tx
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM agent_sessions WHERE id = ?1)",
                params![session_id],
                |r| r.get(0),
            )
            .map_err(db_error)?;
        if !session_exists {
            return Err(AppError::new("AGENT_SESSION_MISSING", "会话不存在", false));
        }
        let busy: bool = tx
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM agent_runs WHERE session_id = ?1 AND status IN ('planning', 'executing', 'reconciling'))",
                params![session_id],
                |r| r.get(0),
            )
            .map_err(db_error)?;
        if busy {
            return Err(AppError::new(
                "AGENT_RUN_CONFLICT",
                "当前会话仍有进行中的任务，请等待完成或先停止后再发起",
                false,
            ));
        }
        let id = format!("run_{}", uuid::Uuid::new_v4());
        let now = now_ms();
        tx.execute(
            "INSERT INTO agent_runs (id, session_id, recipe_id, subagent_kind, status, account_identities_json, error_code, error_message, started_at, finished_at) VALUES (?1, ?2, ?3, ?4, 'planning', ?5, NULL, NULL, ?6, NULL)",
            params![id, session_id, recipe_id, subagent_kind, account_identities_json, now],
        )
        .map_err(db_error)?;
        tx.execute(
            "UPDATE agent_sessions SET updated_at = ?2 WHERE id = ?1",
            params![session_id, now],
        )
        .map_err(db_error)?;
        tx.commit().map_err(db_error)?;
        log::info!(target: "netdisk_agent", "event=run_started run_id={} status=planning", id);
        self.get_run(&id)?
            .ok_or_else(|| AppError::new("AGENT_DATABASE", "无法读取刚创建的运行记录", true))
    }

    pub fn get_run(&self, run_id: &str) -> Result<Option<AgentRun>, AppError> {
        self.connect()?
            .query_row(
                "SELECT id, session_id, recipe_id, subagent_kind, status, account_identities_json, error_code, error_message, started_at, finished_at FROM agent_runs WHERE id = ?1",
                params![run_id],
                map_run,
            )
            .optional()
            .map_err(db_error)
    }

    pub fn update_run_status(
        &self,
        run_id: &str,
        status: &str,
        error_code: Option<&str>,
        error_message: Option<&str>,
    ) -> Result<AgentRun, AppError> {
        if !matches!(
            status,
            "planning"
                | "awaiting_approval"
                | "executing"
                | "reconciling"
                | "completed"
                | "partial"
                | "failed"
                | "cancelled"
                | "stale"
                | "undone"
        ) {
            return Err(AppError::new("AGENT_INPUT", "无效的运行状态", false));
        }
        let terminal = matches!(status, "completed" | "partial" | "failed" | "cancelled" | "stale" | "undone");
        let finished_at = if terminal { Some(now_ms()) } else { None };
        let changed = self
            .connect()?
            .execute(
                "UPDATE agent_runs SET status = ?2, error_code = ?3, error_message = ?4, finished_at = COALESCE(?5, finished_at) WHERE id = ?1",
                params![run_id, status, error_code, error_message, finished_at],
            )
            .map_err(db_error)?;
        if changed == 0 {
            return Err(AppError::new("AGENT_RUN_MISSING", "运行记录不存在", false));
        }
        log::info!(target: "netdisk_agent", "event=run_status status={}", status);
        self.get_run(run_id)?
            .ok_or_else(|| AppError::new("AGENT_RUN_MISSING", "运行记录不存在", false))
    }

    pub fn get_session_detail(&self, session_id: &str) -> Result<AgentSessionDetail, AppError> {
        let session = self
            .get_session(session_id)?
            .ok_or_else(|| AppError::new("AGENT_SESSION_MISSING", "会话不存在", false))?;
        let db = self.connect()?;

        let messages = {
            let mut stmt = db
                .prepare("SELECT id, session_id, parent_id, role, parts_json, model_id, token_usage_json, created_at FROM agent_messages WHERE session_id = ?1 ORDER BY created_at ASC, rowid ASC")
                .map_err(db_error)?;
            let rows = stmt.query_map(params![session_id], map_message).map_err(db_error)?;
            rows.collect::<Result<Vec<_>, _>>().map_err(db_error)?
        };

        let runs = {
            let mut stmt = db
                .prepare("SELECT id, session_id, recipe_id, subagent_kind, status, account_identities_json, error_code, error_message, started_at, finished_at FROM agent_runs WHERE session_id = ?1 ORDER BY started_at DESC")
                .map_err(db_error)?;
            let rows = stmt.query_map(params![session_id], map_run).map_err(db_error)?;
            rows.collect::<Result<Vec<_>, _>>().map_err(db_error)?
        };

        let plans = {
            let mut stmt = db
                .prepare(
                    "SELECT p.id, p.run_id, p.plan_hash, p.title, p.summary, p.risk_summary, p.status, p.created_at, p.approved_at
                     FROM agent_plans p
                     JOIN agent_runs r ON r.id = p.run_id
                     WHERE r.session_id = ?1
                     ORDER BY p.created_at DESC",
                )
                .map_err(db_error)?;
            let rows = stmt.query_map(params![session_id], map_plan).map_err(db_error)?;
            rows.collect::<Result<Vec<_>, _>>().map_err(db_error)?
        };

        let actions = {
            let mut stmt = db
                .prepare(
                    "SELECT a.id, a.plan_id, a.seq, a.kind, a.permission_level, a.selected_by_user, a.source_handle_id, a.target_scope_json, a.params_json, a.inverse_op_json, a.idempotency_key
                     FROM agent_plan_actions a
                     JOIN agent_plans p ON p.id = a.plan_id
                     JOIN agent_runs r ON r.id = p.run_id
                     WHERE r.session_id = ?1
                     ORDER BY p.created_at DESC, a.seq ASC",
                )
                .map_err(db_error)?;
            let rows = stmt.query_map(params![session_id], map_plan_action).map_err(db_error)?;
            rows.collect::<Result<Vec<_>, _>>().map_err(db_error)?
        };

        let receipts = {
            let mut stmt = db
                .prepare(
                    "SELECT rc.id, rc.action_id, rc.run_id, rc.idempotency_key, rc.status, rc.preflight_snapshot_json, rc.verification_json, rc.error_message, rc.executed_at, rc.settled_at
                     FROM agent_action_receipts rc
                     JOIN agent_runs r ON r.id = rc.run_id
                     WHERE r.session_id = ?1
                     ORDER BY rc.executed_at DESC",
                )
                .map_err(db_error)?;
            let rows = stmt.query_map(params![session_id], map_receipt).map_err(db_error)?;
            rows.collect::<Result<Vec<_>, _>>().map_err(db_error)?
        };

        Ok(AgentSessionDetail {
            session,
            messages,
            runs,
            plans,
            actions,
            receipts,
        })
    }

    pub fn active_summary(&self) -> Result<AgentActiveSummary, AppError> {
        let db = self.connect()?;
        let awaiting_approval_plans: i64 = db
            .query_row(
                "SELECT COUNT(*) FROM agent_plans p JOIN agent_runs r ON r.id = p.run_id JOIN agent_sessions s ON s.id = r.session_id WHERE p.status = 'draft' AND r.status = 'awaiting_approval' AND s.archived_at IS NULL",
                [],
                |r| r.get(0),
            )
            .map_err(db_error)?;
        let reconciling_runs: i64 = db
            .query_row(
                "SELECT COUNT(*) FROM agent_runs r JOIN agent_sessions s ON s.id = r.session_id WHERE r.status = 'reconciling' AND s.archived_at IS NULL",
                [],
                |r| r.get(0),
            )
            .map_err(db_error)?;
        let planning_runs: i64 = db
            .query_row(
                "SELECT COUNT(*) FROM agent_runs r JOIN agent_sessions s ON s.id = r.session_id WHERE r.status IN ('planning', 'executing') AND s.archived_at IS NULL",
                [],
                |r| r.get(0),
            )
            .map_err(db_error)?;
        Ok(AgentActiveSummary {
            awaiting_approval_plans: awaiting_approval_plans as usize,
            reconciling_runs: reconciling_runs as usize,
            planning_runs: planning_runs as usize,
        })
    }

    pub fn save_plan(
        &self,
        run_id: &str,
        plan_hash: &str,
        title: &str,
        summary: &str,
        risk_summary: &str,
        actions: &[AgentPlanAction],
    ) -> Result<(AgentPlan, Vec<AgentPlanAction>), AppError> {
        let mut db = self.connect()?;
        let tx = db.transaction().map_err(db_error)?;
        let plan_id = format!("plan_{}", uuid::Uuid::new_v4());
        let now = now_ms();
        tx.execute(
            "INSERT INTO agent_plans (id, run_id, plan_hash, title, summary, risk_summary, status, created_at, approved_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'draft', ?7, NULL)",
            params![plan_id, run_id, plan_hash, title, summary, risk_summary, now],
        )
        .map_err(db_error)?;

        let mut saved_actions = Vec::with_capacity(actions.len());
        for (idx, item) in actions.iter().enumerate() {
            let action_id = if item.id.is_empty() {
                format!("act_{}", uuid::Uuid::new_v4())
            } else {
                item.id.clone()
            };
            let seq = (idx + 1) as i64;
            tx.execute(
                "INSERT INTO agent_plan_actions (id, plan_id, seq, kind, permission_level, selected_by_user, source_handle_id, target_scope_json, params_json, inverse_op_json, idempotency_key) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
                params![
                    action_id,
                    plan_id,
                    seq,
                    item.kind,
                    item.permission_level,
                    i64::from(item.selected_by_user),
                    item.source_handle_id,
                    item.target_scope_json,
                    item.params_json,
                    item.inverse_op_json,
                    item.idempotency_key,
                ],
            )
            .map_err(db_error)?;
            let mut next = item.clone();
            next.id = action_id;
            next.plan_id = plan_id.clone();
            next.seq = seq;
            saved_actions.push(next);
        }
        tx.commit().map_err(db_error)?;
        let plan = AgentPlan {
            id: plan_id,
            run_id: run_id.to_string(),
            plan_hash: plan_hash.to_string(),
            title: title.to_string(),
            summary: summary.to_string(),
            risk_summary: risk_summary.to_string(),
            status: "draft".to_string(),
            created_at: now,
            approved_at: None,
        };
        Ok((plan, saved_actions))
    }

    pub fn get_plan_with_actions(
        &self,
        plan_id: &str,
    ) -> Result<Option<(AgentPlan, Vec<AgentPlanAction>)>, AppError> {
        let db = self.connect()?;
        let plan = db
            .query_row(
                "SELECT id, run_id, plan_hash, title, summary, risk_summary, status, created_at, approved_at FROM agent_plans WHERE id = ?1",
                params![plan_id],
                map_plan,
            )
            .optional()
            .map_err(db_error)?;
        let Some(plan) = plan else {
            return Ok(None);
        };
        let mut stmt = db
            .prepare(
                "SELECT id, plan_id, seq, kind, permission_level, selected_by_user, source_handle_id, target_scope_json, params_json, inverse_op_json, idempotency_key FROM agent_plan_actions WHERE plan_id = ?1 ORDER BY seq ASC",
            )
            .map_err(db_error)?;
        let rows = stmt
            .query_map(params![plan_id], map_plan_action)
            .map_err(db_error)?;
        let actions = rows.collect::<Result<Vec<_>, _>>().map_err(db_error)?;
        Ok(Some((plan, actions)))
    }

    pub fn approve_plan(
        &self,
        plan_id: &str,
        expected_hash: &str,
        selected_action_ids: &[String],
    ) -> Result<(), AppError> {
        let mut db = self.connect()?;
        let tx = db.transaction().map_err(db_error)?;
        let current_hash: Option<String> = tx
            .query_row(
                "SELECT plan_hash FROM agent_plans WHERE id = ?1",
                params![plan_id],
                |r| r.get(0),
            )
            .optional()
            .map_err(db_error)?;
        let Some(hash) = current_hash else {
            return Err(AppError::new("AGENT_PLAN_MISSING", "计划不存在", false));
        };
        if hash != expected_hash {
            return Err(AppError::new(
                "AGENT_PLAN_HASH_MISMATCH",
                "计划内容已变化，请重新预览确认",
                false,
            ));
        }
        let unsettled: bool = tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM agent_plan_actions a JOIN agent_action_receipts r ON r.action_id = a.id WHERE a.plan_id = ?1 AND r.status IN ('running', 'reconciling'))",
            params![plan_id],
            |r| r.get(0),
        ).map_err(db_error)?;
        if unsettled {
            return Err(AppError::new("AGENT_ACTION_UNSETTLED", "此前动作仍待核销，不能更改审批选择或重复写入", true));
        }
        tx.execute(
            "UPDATE agent_plans SET status = 'approved', approved_at = ?2 WHERE id = ?1",
            params![plan_id, now_ms()],
        )
        .map_err(db_error)?;
        tx.execute(
            "UPDATE agent_plan_actions SET selected_by_user = 0 WHERE plan_id = ?1",
            params![plan_id],
        )
        .map_err(db_error)?;
        for action_id in selected_action_ids {
            tx.execute(
                "UPDATE agent_plan_actions SET selected_by_user = 1 WHERE plan_id = ?1 AND id = ?2",
                params![plan_id, action_id],
            )
            .map_err(db_error)?;
        }
        tx.commit().map_err(db_error)?;
        Ok(())
    }

    pub fn update_action_inverse_op(&self, action_id: &str, inverse_op_json: &str) -> Result<(), AppError> {
        self.connect()?
            .execute(
                "UPDATE agent_plan_actions SET inverse_op_json = ?2 WHERE id = ?1",
                params![action_id, inverse_op_json],
            )
            .map_err(db_error)?;
        Ok(())
    }

    pub fn find_receipt_by_idempotency(&self, idempotency_key: &str) -> Result<Option<AgentActionReceipt>, AppError> {
        self.connect()?
            .query_row(
                "SELECT id, action_id, run_id, idempotency_key, status, preflight_snapshot_json, verification_json, error_message, executed_at, settled_at FROM agent_action_receipts WHERE idempotency_key = ?1",
                params![idempotency_key],
                map_receipt,
            )
            .optional()
            .map_err(db_error)
    }

    pub fn upsert_receipt(
        &self,
        action_id: &str,
        run_id: &str,
        idempotency_key: &str,
        status: &str,
        preflight_snapshot_json: Option<&str>,
        verification_json: Option<&str>,
        error_message: Option<&str>,
    ) -> Result<AgentActionReceipt, AppError> {
        let now = now_ms();
        let settled_at = if matches!(status, "succeeded" | "failed" | "reverted") {
            Some(now)
        } else {
            None
        };
        let existing = self.find_receipt_by_idempotency(idempotency_key)?;
        let receipt_id = existing
            .map(|r| r.id)
            .unwrap_or_else(|| format!("rcpt_{}", uuid::Uuid::new_v4()));
        self.connect()?
            .execute(
                "INSERT INTO agent_action_receipts (id, action_id, run_id, idempotency_key, status, preflight_snapshot_json, verification_json, error_message, executed_at, settled_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
                 ON CONFLICT(idempotency_key) DO UPDATE SET
                   status = excluded.status,
                   preflight_snapshot_json = COALESCE(excluded.preflight_snapshot_json, agent_action_receipts.preflight_snapshot_json),
                   verification_json = COALESCE(excluded.verification_json, agent_action_receipts.verification_json),
                   error_message = excluded.error_message,
                   settled_at = COALESCE(excluded.settled_at, agent_action_receipts.settled_at)",
                params![
                    receipt_id,
                    action_id,
                    run_id,
                    idempotency_key,
                    status,
                    preflight_snapshot_json,
                    verification_json,
                    error_message,
                    now,
                    settled_at,
                ],
            )
            .map_err(db_error)?;
        // Deliberately omit paths, error messages, parameters and credentials.
        let logged_status = match status {
            "running" | "pending" | "succeeded" | "failed" | "reconciling" | "reverted" => status,
            _ => "unknown",
        };
        log::info!(target: "netdisk_agent", "event=action_receipt status={}", logged_status);
        self.find_receipt_by_idempotency(idempotency_key)?
            .ok_or_else(|| AppError::new("AGENT_DATABASE", "无法读取执行回执", true))
    }

    pub fn list_plan_receipts(&self, plan_id: &str) -> Result<Vec<AgentActionReceipt>, AppError> {
        let db = self.connect()?;
        let mut stmt = db
            .prepare(
                "SELECT rc.id, rc.action_id, rc.run_id, rc.idempotency_key, rc.status, rc.preflight_snapshot_json, rc.verification_json, rc.error_message, rc.executed_at, rc.settled_at
                 FROM agent_action_receipts rc
                 JOIN agent_plan_actions pa ON pa.id = rc.action_id
                 WHERE pa.plan_id = ?1
                 ORDER BY pa.seq ASC",
            )
            .map_err(db_error)?;
        let rows = stmt.query_map(params![plan_id], map_receipt).map_err(db_error)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(db_error)
    }

    pub fn list_recipes(&self) -> Result<Vec<AgentRecipe>, AppError> {
        let db = self.connect()?;
        let mut stmt = db
            .prepare(
                "SELECT id, slug, title, description, schema_json, default_model_tier, provider_id, allowed_tools_json, is_builtin, updated_at
                 FROM agent_recipes
                 ORDER BY is_builtin DESC, updated_at DESC",
            )
            .map_err(db_error)?;
        let rows = stmt.query_map([], map_recipe).map_err(db_error)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(db_error)
    }

    pub fn get_recipe(&self, recipe_id: &str) -> Result<Option<AgentRecipe>, AppError> {
        self.connect()?
            .query_row(
                "SELECT id, slug, title, description, schema_json, default_model_tier, provider_id, allowed_tools_json, is_builtin, updated_at
                 FROM agent_recipes WHERE id = ?1",
                params![recipe_id],
                map_recipe,
            )
            .optional()
            .map_err(db_error)
    }

    pub fn upsert_recipe(&self, input: &UpsertRecipeInput) -> Result<AgentRecipe, AppError> {
        let slug = input.slug.trim();
        let title = input.title.trim();
        if slug.is_empty() || slug.len() > 64 || !slug.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_')) {
            return Err(AppError::new("AGENT_INPUT", "Recipe slug 仅允许字母、数字、- 和 _", false));
        }
        if title.is_empty() || title.len() > 120 {
            return Err(AppError::new("AGENT_INPUT", "Recipe 标题不能为空且不超过 120 字符", false));
        }
        let tier = input.default_model_tier.as_deref().unwrap_or("balanced");
        if !matches!(tier, "fast" | "balanced" | "strong") {
            return Err(AppError::new("AGENT_INPUT", "无效的模型档位，仅支持 fast / balanced / strong", false));
        }
        if input.schema_json.len() > 64 * 1024 || serde_json::from_str::<serde_json::Value>(&input.schema_json).is_err() {
            return Err(AppError::new("AGENT_INPUT", "Recipe schema 必须是有效 JSON", false));
        }
        if input.allowed_tools_json.len() > 16 * 1024 || serde_json::from_str::<Vec<String>>(&input.allowed_tools_json).is_err() {
            return Err(AppError::new("AGENT_INPUT", "allowedTools 必须是字符串数组 JSON", false));
        }
        let provider_id = input
            .provider_id
            .as_deref()
            .map(str::trim)
            .filter(|v| !v.is_empty())
            .map(str::to_string);
        if let Some(pid) = &provider_id {
            if pid.len() > 128 || pid.chars().any(|c| c.is_control()) {
                return Err(AppError::new("AGENT_INPUT", "Recipe 指定的供应商标识无效", false));
            }
        }
        let now = now_ms();
        let existing = match input.id.as_deref().filter(|s| !s.trim().is_empty()) {
            Some(id) => self.get_recipe(id)?,
            None => None,
        };
        let recipe_id = existing
            .as_ref()
            .map(|r| r.id.clone())
            .unwrap_or_else(|| format!("rcp_{}", uuid::Uuid::new_v4()));
        let is_builtin = existing.as_ref().map(|r| r.is_builtin).unwrap_or(false);
        let db = self.connect()?;
        if existing.is_some() {
            db.execute(
                "UPDATE agent_recipes
                 SET title = ?2, description = ?3, schema_json = ?4, default_model_tier = ?5, provider_id = ?6, allowed_tools_json = ?7, updated_at = ?8
                 WHERE id = ?1",
                params![
                    recipe_id,
                    title,
                    input.description.trim(),
                    input.schema_json,
                    tier,
                    provider_id,
                    input.allowed_tools_json,
                    now,
                ],
            )
            .map_err(db_error)?;
        } else {
            db.execute(
                "INSERT INTO agent_recipes (id, slug, title, description, schema_json, default_model_tier, provider_id, allowed_tools_json, is_builtin, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
                params![
                    recipe_id,
                    slug,
                    title,
                    input.description.trim(),
                    input.schema_json,
                    tier,
                    provider_id,
                    input.allowed_tools_json,
                    if is_builtin { 1 } else { 0 },
                    now,
                ],
            )
            .map_err(db_error)?;
        }
        self.get_recipe(&recipe_id)?
            .ok_or_else(|| AppError::new("AGENT_DATABASE", "无法读取已保存的 Recipe", true))
    }

    pub fn delete_recipe(&self, recipe_id: &str) -> Result<bool, AppError> {
        let Some(existing) = self.get_recipe(recipe_id)? else {
            return Ok(false);
        };
        if existing.is_builtin {
            return Err(AppError::new("AGENT_INPUT", "内置 Recipe 不允许删除", false));
        }
        let affected = self
            .connect()?
            .execute("DELETE FROM agent_recipes WHERE id = ?1", params![recipe_id])
            .map_err(db_error)?;
        Ok(affected > 0)
    }

    pub fn list_schedules(&self) -> Result<Vec<AgentSchedule>, AppError> {
        let db = self.connect()?;
        let mut stmt = db
            .prepare(
                "SELECT id, recipe_id, scope_json, cron_slots_json, enabled, last_run_at, next_run_at, last_slot_key
                 FROM agent_schedules
                 ORDER BY enabled DESC, id ASC",
            )
            .map_err(db_error)?;
        let rows = stmt.query_map([], map_schedule).map_err(db_error)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(db_error)
    }

    pub fn get_schedule(&self, schedule_id: &str) -> Result<Option<AgentSchedule>, AppError> {
        self.connect()?
            .query_row(
                "SELECT id, recipe_id, scope_json, cron_slots_json, enabled, last_run_at, next_run_at, last_slot_key
                 FROM agent_schedules WHERE id = ?1",
                params![schedule_id],
                map_schedule,
            )
            .optional()
            .map_err(db_error)
    }

    pub fn upsert_schedule(
        &self,
        input: &UpsertScheduleInput,
        next_run_at: Option<i64>,
    ) -> Result<AgentSchedule, AppError> {
        if self.get_recipe(&input.recipe_id)?.is_none() {
            return Err(AppError::new("AGENT_INPUT", "定时任务关联的 Recipe 不存在", false));
        }
        if input.scope_json.len() > 32 * 1024 || serde_json::from_str::<serde_json::Value>(&input.scope_json).is_err() {
            return Err(AppError::new("AGENT_INPUT", "定时任务作用域必须是合法 JSON", false));
        }
        let enabled = input.enabled.unwrap_or(true);
        let existing = match input.id.as_deref().filter(|s| !s.trim().is_empty()) {
            Some(id) => self.get_schedule(id)?,
            None => None,
        };
        let schedule_id = existing
            .as_ref()
            .map(|s| s.id.clone())
            .unwrap_or_else(|| format!("sch_{}", uuid::Uuid::new_v4()));
        let db = self.connect()?;
        if existing.is_some() {
            db.execute(
                "UPDATE agent_schedules
                 SET recipe_id = ?2, scope_json = ?3, cron_slots_json = ?4, enabled = ?5, next_run_at = ?6
                 WHERE id = ?1",
                params![
                    schedule_id,
                    input.recipe_id,
                    input.scope_json,
                    input.cron_slots_json,
                    if enabled { 1 } else { 0 },
                    next_run_at,
                ],
            )
            .map_err(db_error)?;
        } else {
            db.execute(
                "INSERT INTO agent_schedules (id, recipe_id, scope_json, cron_slots_json, enabled, last_run_at, next_run_at, last_slot_key)
                 VALUES (?1, ?2, ?3, ?4, ?5, NULL, ?6, NULL)",
                params![
                    schedule_id,
                    input.recipe_id,
                    input.scope_json,
                    input.cron_slots_json,
                    if enabled { 1 } else { 0 },
                    next_run_at,
                ],
            )
            .map_err(db_error)?;
        }
        self.get_schedule(&schedule_id)?
            .ok_or_else(|| AppError::new("AGENT_DATABASE", "无法读取已保存的定时任务", true))
    }

    pub fn delete_schedule(&self, schedule_id: &str) -> Result<bool, AppError> {
        let affected = self
            .connect()?
            .execute("DELETE FROM agent_schedules WHERE id = ?1", params![schedule_id])
            .map_err(db_error)?;
        Ok(affected > 0)
    }

    /// Atomically claim a Beijing-time slot so restarts or overlapping polls never emit duplicates.
    pub fn claim_due_schedule_slot(
        &self,
        schedule_id: &str,
        slot_key: &str,
        triggered_at: i64,
        next_run_at: Option<i64>,
    ) -> Result<bool, AppError> {
        let affected = self
            .connect()?
            .execute(
                "UPDATE agent_schedules
                 SET last_run_at = ?3, next_run_at = ?4, last_slot_key = ?2
                 WHERE id = ?1 AND enabled = 1 AND (last_slot_key IS NULL OR last_slot_key != ?2)",
                params![schedule_id, slot_key, triggered_at, next_run_at],
            )
            .map_err(db_error)?;
        Ok(affected == 1)
    }

    pub fn update_schedule_next_run(
        &self,
        schedule_id: &str,
        next_run_at: Option<i64>,
    ) -> Result<(), AppError> {
        self.connect()?
            .execute(
                "UPDATE agent_schedules SET next_run_at = ?2 WHERE id = ?1",
                params![schedule_id, next_run_at],
            )
            .map_err(db_error)?;
        Ok(())
    }
}

fn seed_builtin_recipes(db: &Connection) -> Result<(), AppError> {
    let now = now_ms();
    let builtins: &[(&str, &str, &str, &str, &str, &str, &str)] = &[
        (
            "builtin_organize_tv",
            "organize-tv",
            "剧集按季整理",
            "按季建文件夹并标准化 SxxExx 命名（生成待审批 Diff）",
            r#"{"directAction":"recipe_organize_tv","prompt":"对当前目录执行剧集按季整理并生成可审批 Staging Diff"}"#,
            "balanced",
            r#"["source_list_directory","organize_generate_diff"]"#,
        ),
        (
            "builtin_archive_movies",
            "archive-movies",
            "电影归档",
            "识别片名与年份并按独立文件夹归档（生成待审批 Diff）",
            r#"{"directAction":"recipe_archive_movies","prompt":"对当前目录执行电影归档并生成可审批 Staging Diff"}"#,
            "balanced",
            r#"["source_list_directory","organize_generate_diff"]"#,
        ),
        (
            "builtin_doc_insight",
            "doc-insight",
            "文档摘要与智能命名",
            "读取所选/当前目录 PDF/DOCX/EPUB/TXT/MD（200 MiB 限额 + SHA-256 校验），生成摘要与规范重命名 Diff",
            r#"{"directAction":"doc_insight","prompt":"阅读当前目录或所选文档，生成摘要与规范命名 Diff"}"#,
            "fast",
            r#"["source_list_directory","doc_insight_analyze"]"#,
        ),
        (
            "builtin_asset_hygiene",
            "asset-hygiene",
            "资产体检与去重",
            "按内容哈希检测重复文件、审计大文件与空目录，仅对支持回收站的网盘生成默认未勾选 L3 预览",
            r#"{"directAction":"recipe_hygiene","prompt":"对当前目录执行资产体检、重复文件检测与空目录审计"}"#,
            "fast",
            r#"["source_list_directory","recipe_hygiene_scan"]"#,
        ),
        (
            "builtin_media_repair",
            "media-repair",
            "媒体库未匹配自愈",
            "检索媒体库 unmatched 条目，核对 TMDB 元数据生成规范重命名 Diff，批准执行后自动触发单目录重扫",
            r#"{"directAction":"recipe_media_repair","prompt":"检查媒体库未匹配条目并结合 TMDB 生成修复重命名 Diff"}"#,
            "strong",
            r#"["tmdb_search","recipe_media_repair"]"#,
        ),
        (
            "builtin_incremental_upload",
            "incremental-upload",
            "增量去重上传",
            "通过系统选择器授权本地文件/目录，对比远端已有文件跳过重复项，仅将差量交由原生上传引擎处理",
            r#"{"directAction":"plan_upload","prompt":"对比本地与目标网盘目录并执行增量去重上传"}"#,
            "fast",
            r#"["transfer_plan_upload"]"#,
        ),
    ];
    for (id, slug, title, desc, schema_json, tier, tools_json) in builtins {
        db.execute(
            "INSERT OR IGNORE INTO agent_recipes (id, slug, title, description, schema_json, default_model_tier, provider_id, allowed_tools_json, is_builtin, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, NULL, ?7, 1, ?8)",
            params![id, slug, title, desc, schema_json, tier, tools_json, now],
        )
        .map_err(db_error)?;
    }
    Ok(())
}

fn validate_mode(mode: &str) -> Result<(), AppError> {
    if matches!(mode, "drawer" | "workspace") {
        Ok(())
    } else {
        Err(AppError::new("AGENT_INPUT", "无效的工作模式", false))
    }
}

fn map_session(row: &rusqlite::Row<'_>) -> rusqlite::Result<AgentSession> {
    Ok(AgentSession {
        id: row.get(0)?,
        title: row.get(1)?,
        preferred_mode: row.get(2)?,
        bound_context_json: row.get(3)?,
        context_locked: row.get::<_, i64>(4)? != 0,
        created_at: row.get(5)?,
        updated_at: row.get(6)?,
        archived_at: row.get(7)?,
    })
}

fn map_message(row: &rusqlite::Row<'_>) -> rusqlite::Result<AgentMessage> {
    Ok(AgentMessage {
        id: row.get(0)?,
        session_id: row.get(1)?,
        parent_id: row.get(2)?,
        role: row.get(3)?,
        parts_json: row.get(4)?,
        model_id: row.get(5)?,
        token_usage_json: row.get(6)?,
        created_at: row.get(7)?,
    })
}

fn map_run(row: &rusqlite::Row<'_>) -> rusqlite::Result<AgentRun> {
    Ok(AgentRun {
        id: row.get(0)?,
        session_id: row.get(1)?,
        recipe_id: row.get(2)?,
        subagent_kind: row.get(3)?,
        status: row.get(4)?,
        account_identities_json: row.get(5)?,
        error_code: row.get(6)?,
        error_message: row.get(7)?,
        started_at: row.get(8)?,
        finished_at: row.get(9)?,
    })
}

fn map_plan(row: &rusqlite::Row<'_>) -> rusqlite::Result<AgentPlan> {
    Ok(AgentPlan {
        id: row.get(0)?,
        run_id: row.get(1)?,
        plan_hash: row.get(2)?,
        title: row.get(3)?,
        summary: row.get(4)?,
        risk_summary: row.get(5)?,
        status: row.get(6)?,
        created_at: row.get(7)?,
        approved_at: row.get(8)?,
    })
}

fn map_plan_action(row: &rusqlite::Row<'_>) -> rusqlite::Result<AgentPlanAction> {
    Ok(AgentPlanAction {
        id: row.get(0)?,
        plan_id: row.get(1)?,
        seq: row.get(2)?,
        kind: row.get(3)?,
        permission_level: row.get(4)?,
        selected_by_user: row.get::<_, i64>(5)? != 0,
        source_handle_id: row.get(6)?,
        target_scope_json: row.get(7)?,
        params_json: row.get(8)?,
        inverse_op_json: row.get(9)?,
        idempotency_key: row.get(10)?,
    })
}

fn map_receipt(row: &rusqlite::Row<'_>) -> rusqlite::Result<AgentActionReceipt> {
    Ok(AgentActionReceipt {
        id: row.get(0)?,
        action_id: row.get(1)?,
        run_id: row.get(2)?,
        idempotency_key: row.get(3)?,
        status: row.get(4)?,
        preflight_snapshot_json: row.get(5)?,
        verification_json: row.get(6)?,
        error_message: row.get(7)?,
        executed_at: row.get(8)?,
        settled_at: row.get(9)?,
    })
}

fn map_recipe(row: &rusqlite::Row<'_>) -> rusqlite::Result<AgentRecipe> {
    Ok(AgentRecipe {
        id: row.get(0)?,
        slug: row.get(1)?,
        title: row.get(2)?,
        description: row.get(3)?,
        schema_json: row.get(4)?,
        default_model_tier: row.get(5)?,
        provider_id: row.get(6)?,
        allowed_tools_json: row.get(7)?,
        is_builtin: row.get::<_, i64>(8)? != 0,
        updated_at: row.get(9)?,
    })
}

fn map_schedule(row: &rusqlite::Row<'_>) -> rusqlite::Result<AgentSchedule> {
    Ok(AgentSchedule {
        id: row.get(0)?,
        recipe_id: row.get(1)?,
        scope_json: row.get(2)?,
        cron_slots_json: row.get(3)?,
        enabled: row.get::<_, i64>(4)? != 0,
        last_run_at: row.get(5)?,
        next_run_at: row.get(6)?,
        last_slot_key: row.get(7)?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn creates_branched_messages_and_enforces_single_active_run_per_session() {
        let dir = tempfile::tempdir().unwrap();
        let ledger = AgentLedger::open(dir.path()).unwrap();
        let session = ledger
            .create_session("整理测试", "drawer", Some("{\"origin\":\"files_dir\"}"), true)
            .unwrap();
        assert_eq!(session.preferred_mode, "drawer");
        assert!(session.context_locked);

        let root_msg = ledger
            .append_message(&session.id, None, "user", "[{\"type\":\"text\",\"text\":\"整理一下\"}]", None, None)
            .unwrap();
        let branch_a = ledger
            .append_message(
                &session.id,
                Some(&root_msg.id),
                "assistant",
                "[{\"type\":\"text\",\"text\":\"方案 A\"}]",
                Some("model-a"),
                None,
            )
            .unwrap();
        let branch_b = ledger
            .append_message(
                &session.id,
                Some(&root_msg.id),
                "assistant",
                "[{\"type\":\"text\",\"text\":\"方案 B\"}]",
                Some("model-b"),
                None,
            )
            .unwrap();

        let other = ledger.create_session("另一会话", "workspace", None, false).unwrap();
        assert!(ledger
            .append_message(&session.id, Some("missing_msg"), "user", "[]", None, None)
            .is_err());
        let other_msg = ledger
            .append_message(&other.id, None, "user", "[]", None, None)
            .unwrap();
        assert!(ledger
            .append_message(&session.id, Some(&other_msg.id), "user", "[]", None, None)
            .is_err());

        let run1 = ledger.begin_run(&session.id, None, "planner", "{}").unwrap();
        assert!(ledger.begin_run(&session.id, None, "planner", "{}").is_err());
        ledger.update_run_status(&run1.id, "completed", None, None).unwrap();
        let run2 = ledger.begin_run(&session.id, None, "organize_diff", "{}").unwrap();
        assert_ne!(run1.id, run2.id);

        let detail = ledger.get_session_detail(&session.id).unwrap();
        assert_eq!(detail.messages.len(), 3);
        assert_eq!(branch_a.parent_id.as_deref(), Some(root_msg.id.as_str()));
        assert_eq!(branch_b.parent_id.as_deref(), Some(root_msg.id.as_str()));
        assert_eq!(detail.runs.len(), 2);
    }

    #[test]
    fn startup_recovery_transitions_executing_runs_to_reconciling_or_partial() {
        let dir = tempfile::tempdir().unwrap();
        let ledger = AgentLedger::open(dir.path()).unwrap();
        let s1 = ledger.create_session("崩溃恢复-1", "workspace", None, false).unwrap();
        let s2 = ledger.create_session("崩溃恢复-2", "workspace", None, false).unwrap();
        let s3 = ledger.create_session("崩溃恢复-3", "workspace", None, false).unwrap();
        let run_unresolved = ledger.begin_run(&s1.id, None, "planner", "{}").unwrap();
        ledger.update_run_status(&run_unresolved.id, "executing", None, None).unwrap();

        let run_partial = ledger.begin_run(&s2.id, None, "planner", "{}").unwrap();
        ledger.update_run_status(&run_partial.id, "executing", None, None).unwrap();

        let run_planning = ledger.begin_run(&s3.id, None, "planner", "{}").unwrap();

        {
            let db = ledger.connect().unwrap();
            let now = now_ms();
            db.execute(
                "INSERT INTO agent_plans (id, run_id, plan_hash, title, summary, risk_summary, status, created_at) VALUES ('plan_u', ?1, 'h1', 'p1', 's', 'r', 'approved', ?2)",
                params![run_unresolved.id, now],
            ).unwrap();
            db.execute(
                "INSERT INTO agent_plan_actions (id, plan_id, seq, kind, permission_level, params_json, idempotency_key) VALUES ('act_u', 'plan_u', 1, 'rename', 'L2', '{}', 'idk_u')",
                [],
            ).unwrap();
            db.execute(
                "INSERT INTO agent_action_receipts (id, action_id, run_id, idempotency_key, status, executed_at) VALUES ('rec_u', 'act_u', ?1, 'idk_u', 'running', ?2)",
                params![run_unresolved.id, now],
            ).unwrap();

            db.execute(
                "INSERT INTO agent_plans (id, run_id, plan_hash, title, summary, risk_summary, status, created_at) VALUES ('plan_p', ?1, 'h2', 'p2', 's', 'r', 'approved', ?2)",
                params![run_partial.id, now],
            ).unwrap();
            db.execute(
                "INSERT INTO agent_plan_actions (id, plan_id, seq, kind, permission_level, params_json, idempotency_key) VALUES ('act_p', 'plan_p', 1, 'rename', 'L2', '{}', 'idk_p')",
                [],
            ).unwrap();
            db.execute(
                "INSERT INTO agent_action_receipts (id, action_id, run_id, idempotency_key, status, executed_at, settled_at) VALUES ('rec_p', 'act_p', ?1, 'idk_p', 'succeeded', ?2, ?2)",
                params![run_partial.id, now],
            ).unwrap();
        }

        let reopened = AgentLedger::open(dir.path()).unwrap();
        let summary = reopened.recover_interrupted_runs().unwrap();
        assert_eq!(summary.reconciling_runs, 1);
        assert_eq!(summary.partial_runs, 1);
        assert_eq!(summary.interrupted_planning_runs, 1);

        assert_eq!(reopened.get_run(&run_unresolved.id).unwrap().unwrap().status, "reconciling");
        assert_eq!(reopened.get_run(&run_partial.id).unwrap().unwrap().status, "partial");
        assert_eq!(reopened.get_run(&run_planning.id).unwrap().unwrap().status, "failed");
        let detail = reopened.get_session_detail(&s1.id).unwrap();
        let rec_u = detail.receipts.iter().find(|r| r.id == "rec_u").unwrap();
        assert_eq!(rec_u.status, "reconciling");
    }
}
