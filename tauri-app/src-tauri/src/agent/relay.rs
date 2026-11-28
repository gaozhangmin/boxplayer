//! NA-P4.2 Cross-drive / cross-account relay orchestrator (A14).
//! Pipeline: source cloud streaming download to controlled staging cache -> size & SHA-256 verification
//! -> target cloud upload (M6 native upload engine) -> staging cache cleanup.
//! Survives disconnects & restarts via SQLite checkpoints; rejects upload-incapable targets.

use super::ledger::{now_ms, AgentLedger};
use crate::{
    accounts::Accounts, commands::Backend, settings::AppError,
    transfer::download::Status as TransferStatus,
};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fs::{self, File},
    io::Read,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, OnceLock, Weak},
};

fn db_error(_: rusqlite::Error) -> AppError {
    AppError::new("AGENT_RELAY_DB", "无法读写跨盘搬运任务状态", true)
}

pub fn supports_relay_target_provider(provider_id: &str) -> bool {
    crate::transfer::upload::PROVIDERS.contains(&provider_id)
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateRelayJobInput {
    pub source_account_id: String,
    pub source_file_id: String,
    pub source_name: String,
    pub expected_size: i64,
    pub expected_sha256: Option<String>,
    pub target_account_id: String,
    pub target_parent_id: String,
    pub conflict: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AgentRelayJob {
    pub id: String,
    pub source_account_id: String,
    #[serde(skip)]
    pub source_account_identity: Option<String>,
    #[serde(skip)]
    pub target_account_identity: Option<String>,
    pub source_provider_id: String,
    pub source_file_id: String,
    pub source_name: String,
    pub expected_size: i64,
    pub expected_sha256: Option<String>,
    pub target_account_id: String,
    pub target_provider_id: String,
    pub target_parent_id: String,
    pub conflict: String,
    pub stage: String,
    pub staging_path: String,
    pub download_task_id: Option<String>,
    pub upload_job_id: Option<String>,
    pub verified_size: Option<i64>,
    pub verified_sha256: Option<String>,
    pub error_message: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TransferPollState {
    InProgress,
    Completed,
    Paused(Option<String>),
    Failed(String),
    Cancelled,
}

/// Abstract transport driver so relay orchestration uses M6 `TransferService` in production
/// and deterministic fault-injection simulators in unit tests.
pub trait RelayDriver {
    fn verify_identities(&self, job: &AgentRelayJob) -> Result<(), AppError>;
    fn start_download(
        &self,
        source_account_id: &str,
        source_file_id: &str,
        expected_identity: &str,
        expected_size: u64,
        destination: &Path,
    ) -> Result<String, AppError>;

    fn poll_download(&self, download_task_id: &str) -> Result<TransferPollState, AppError>;
    fn resume_download(&self, download_task_id: &str) -> Result<(), AppError>;
    fn pause_download(&self, download_task_id: &str) -> Result<(), AppError>;

    fn start_upload(
        &self,
        target_account_id: &str,
        target_parent_id: &str,
        expected_identity: &str,
        local_file: &Path,
        conflict: &str,
    ) -> Result<String, AppError>;

    fn poll_upload(&self, upload_job_id: &str) -> Result<TransferPollState, AppError>;
    fn resume_upload(&self, upload_job_id: &str) -> Result<(), AppError>;
    fn pause_upload(&self, upload_job_id: &str) -> Result<(), AppError>;
}

/// Production M6 TransferService-backed relay driver (invoked from `spawn_blocking` / async handle).
pub struct RealRelayDriver<'a> {
    backend: &'a Backend,
    runtime: tokio::runtime::Handle,
}

impl<'a> RealRelayDriver<'a> {
    pub fn new(backend: &'a Backend, runtime: tokio::runtime::Handle) -> Self {
        Self { backend, runtime }
    }
}

fn map_transfer_status(status: &TransferStatus, err: Option<&str>) -> TransferPollState {
    match status {
        TransferStatus::Queued | TransferStatus::Running | TransferStatus::Committing => {
            TransferPollState::InProgress
        }
        TransferStatus::Completed => TransferPollState::Completed,
        TransferStatus::Paused => TransferPollState::Paused(err.map(str::to_string)),
        TransferStatus::Failed => {
            TransferPollState::Failed(err.unwrap_or("底层传输失败").to_string())
        }
        TransferStatus::Cancelled => TransferPollState::Cancelled,
    }
}

impl<'a> RelayDriver for RealRelayDriver<'a> {
    fn verify_identities(&self, job: &AgentRelayJob) -> Result<(), AppError> {
        verify_account_identities(&self.backend.accounts, job)?;
        if let Some(id) = &job.download_task_id {
            let task = self.backend.transfers.downloads.get(id)?;
            if task.account_id != job.source_account_id
                || task.account_identity != job.source_account_identity
            {
                return Err(identity_error());
            }
        }
        if let Some(id) = &job.upload_job_id {
            let task = self.backend.transfers.uploads.get(id)?;
            if task.account_id != job.target_account_id
                || task.provider_id != job.target_provider_id
                || Some(task.account_identity) != job.target_account_identity
            {
                return Err(identity_error());
            }
        }
        Ok(())
    }

    fn start_download(
        &self,
        source_account_id: &str,
        source_file_id: &str,
        expected_identity: &str,
        expected_size: u64,
        destination: &Path,
    ) -> Result<String, AppError> {
        let account = self
            .backend
            .accounts
            .list()?
            .into_iter()
            .find(|a| a.id == source_account_id && a.provider_id != "boxplayer")
            .ok_or_else(|| AppError::new("RELAY_SOURCE_MISSING", "搬运源账号不存在", false))?;
        if let Some(parent) = destination.parent() {
            fs::create_dir_all(parent).map_err(AppError::io)?;
            self.backend
                .transfers
                .grant_destination(parent.to_path_buf());
        }
        if !crate::transfer::identity_matches(expected_identity, &account) {
            return Err(identity_error());
        }
        let task = self.backend.accounts.with_current(&account, || {
            self.backend.transfers.downloads.enqueue_bound(
                source_account_id,
                source_account_id,
                source_file_id,
                destination,
                expected_size,
                None,
                Some(expected_identity.to_string()),
            )
        })?;
        let transfers = self.backend.transfers.clone();
        self.runtime
            .block_on(async move { transfers.kick().await })?;
        Ok(task.id)
    }

    fn poll_download(&self, download_task_id: &str) -> Result<TransferPollState, AppError> {
        let task = self.backend.transfers.downloads.get(download_task_id)?;
        Ok(map_transfer_status(
            &task.status,
            task.error_code.as_deref(),
        ))
    }

    fn resume_download(&self, download_task_id: &str) -> Result<(), AppError> {
        let transfers = self.backend.transfers.clone();
        let id = download_task_id.to_string();
        self.runtime.block_on(async move {
            transfers.command("start", &[id], false).await?;
            Ok(())
        })
    }

    fn pause_download(&self, download_task_id: &str) -> Result<(), AppError> {
        let transfers = self.backend.transfers.clone();
        let id = download_task_id.to_string();
        self.runtime.block_on(async move {
            transfers.command("pause", &[id], false).await?;
            Ok(())
        })
    }

    fn start_upload(
        &self,
        target_account_id: &str,
        target_parent_id: &str,
        expected_identity: &str,
        local_file: &Path,
        conflict: &str,
    ) -> Result<String, AppError> {
        let account = self
            .backend
            .accounts
            .list()?
            .into_iter()
            .find(|a| a.id == target_account_id && a.provider_id != "boxplayer")
            .ok_or_else(|| AppError::new("RELAY_TARGET_MISSING", "搬运目标账号不存在", false))?;
        if !supports_relay_target_provider(&account.provider_id) {
            return Err(AppError::new(
                "RELAY_TARGET_UNSUPPORTED",
                "目标网盘不支持上传能力，禁止作为跨盘搬运目标",
                false,
            ));
        }
        self.backend
            .transfers
            .uploads
            .grant(local_file.to_path_buf());
        if !crate::transfer::identity_matches(expected_identity, &account) {
            return Err(identity_error());
        }
        let jobs = self.backend.accounts.with_current(&account, || {
            self.backend.transfers.uploads.create(
                &account,
                target_parent_id,
                vec![local_file.to_path_buf()],
                conflict,
            )
        })?;
        let job_id =
            jobs.into_iter().next().map(|j| j.id).ok_or_else(|| {
                AppError::new("RELAY_UPLOAD_CREATE", "未能创建目标盘上传任务", true)
            })?;
        let transfers = self.backend.transfers.clone();
        self.runtime
            .block_on(async move { transfers.kick().await })?;
        Ok(job_id)
    }

    fn poll_upload(&self, upload_job_id: &str) -> Result<TransferPollState, AppError> {
        let job = self.backend.transfers.uploads.get(upload_job_id)?;
        Ok(map_transfer_status(&job.status, job.error_code.as_deref()))
    }

    fn resume_upload(&self, upload_job_id: &str) -> Result<(), AppError> {
        let job = self.backend.transfers.uploads.get(upload_job_id)?;
        let transfers = self.backend.transfers.clone();
        self.runtime.block_on(async move {
            transfers
                .upload_command("start", job.group_id, &[job.task_id], false)
                .await?;
            Ok(())
        })
    }

    fn pause_upload(&self, upload_job_id: &str) -> Result<(), AppError> {
        let job = self.backend.transfers.uploads.get(upload_job_id)?;
        let transfers = self.backend.transfers.clone();
        self.runtime.block_on(async move {
            transfers
                .upload_command("pause", job.group_id, &[job.task_id], false)
                .await?;
            Ok(())
        })
    }
}

fn sanitize_relay_filename(raw: &str) -> Result<String, AppError> {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed == "."
        || trimmed == ".."
        || trimmed.len() > 240
        || trimmed.contains(['/', '\\', '\0'])
        || trimmed.chars().any(char::is_control)
    {
        return Err(AppError::new("AGENT_INPUT", "跨盘搬运文件名无效", false));
    }
    Ok(trimmed.to_string())
}

fn staging_root(ledger: &AgentLedger) -> Result<PathBuf, AppError> {
    let base = ledger
        .path
        .parent()
        .ok_or_else(|| AppError::new("AGENT_RELAY_CACHE", "临时缓存目录不可用", true))?
        .join("agent-relay-cache");
    fs::create_dir_all(&base).map_err(AppError::io)?;
    Ok(base)
}

fn compute_file_size_and_sha256(path: &Path) -> Result<(u64, String), AppError> {
    let mut file = File::open(path)
        .map_err(|_| AppError::new("RELAY_STAGING_MISSING", "临时缓存文件缺失，无法校验", true))?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 64 * 1024];
    let mut total = 0u64;
    loop {
        let n = file.read(&mut buf).map_err(AppError::io)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
        total += n as u64;
    }
    let mut hex = String::with_capacity(64);
    for b in hasher.finalize() {
        use std::fmt::Write;
        let _ = write!(&mut hex, "{b:02x}");
    }
    Ok((total, hex))
}

fn cleanup_staging_file(staging_path: &Path) -> Result<(), AppError> {
    let remove = |result: std::io::Result<()>| match result {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(_) => Err(AppError::new(
            "RELAY_CLEANUP",
            "搬运缓存清理失败，保留检查点等待重试",
            true,
        )),
    };
    remove(fs::remove_file(staging_path))?;
    if let Some(parent) = staging_path.parent() {
        remove(fs::remove_dir(parent))?;
    }

    Ok(())
}

fn identity_error() -> AppError {
    AppError::new(
        "RELAY_IDENTITY",
        "搬运任务账号身份缺失或已变化，请取消后以正确账号重新创建",
        false,
    )
}

fn verify_account_identities(accounts: &Accounts, job: &AgentRelayJob) -> Result<(), AppError> {
    let live = accounts.list()?;
    for (id, provider, expected) in [
        (
            &job.source_account_id,
            &job.source_provider_id,
            &job.source_account_identity,
        ),
        (
            &job.target_account_id,
            &job.target_provider_id,
            &job.target_account_identity,
        ),
    ] {
        let expected = expected
            .as_deref()
            .filter(|v| !v.is_empty())
            .ok_or_else(identity_error)?;
        if !live.iter().any(|a| {
            a.id == *id
                && a.provider_id == *provider
                && crate::transfer::identity_matches(expected, a)
        }) {
            return Err(identity_error());
        }
    }
    Ok(())
}

fn pause_for_identity_error(
    ledger: &AgentLedger,
    driver: &dyn RelayDriver,
    mut job: AgentRelayJob,
    error: AppError,
) -> Result<AgentRelayJob, AppError> {
    // Do not claim paused until the already-bound local workers really stop.
    if let Some(id) = &job.download_task_id {
        driver.pause_download(id)?;
    }
    if let Some(id) = &job.upload_job_id {
        driver.pause_upload(id)?;
    }
    // Keep a pending cleanup's intended terminal outcome across identity blocks;
    // resuming it as an upload could otherwise turn a failed/cancelled job into success.
    if !matches!(
        job.stage.as_str(),
        "cleaning" | "cleaning_failed" | "cleaning_cancelled"
    ) {
        job.stage = "paused".into();
    }
    job.error_message = Some(error.message);
    save_relay_job(ledger, &job)
}

fn checked_job_identity(driver: &dyn RelayDriver, job: &AgentRelayJob) -> Result<(), AppError> {
    if job
        .source_account_identity
        .as_deref()
        .is_none_or(str::is_empty)
        || job
            .target_account_identity
            .as_deref()
            .is_none_or(str::is_empty)
    {
        return Err(identity_error());
    }
    driver.verify_identities(job)
}

// All transition entry points (IPC and background ticker) share one lease,
// including independently opened ledgers referring to the same SQLite file.
fn relay_job_lock(ledger: &AgentLedger, id: &str) -> Result<Arc<Mutex<()>>, AppError> {
    type Locks = HashMap<(PathBuf, String), Weak<Mutex<()>>>;
    static LOCKS: OnceLock<Mutex<Locks>> = OnceLock::new();
    let key = (
        ledger.path.canonicalize().map_err(AppError::io)?,
        id.to_string(),
    );
    let mut locks = LOCKS
        .get_or_init(Default::default)
        .lock()
        .map_err(|_| db_error(rusqlite::Error::InvalidQuery))?;
    locks.retain(|_, lock| lock.strong_count() > 0);
    if let Some(lock) = locks.get(&key).and_then(Weak::upgrade) {
        return Ok(lock);
    }
    let lock = Arc::new(Mutex::new(()));
    locks.insert(key, Arc::downgrade(&lock));
    Ok(lock)
}

fn finish_cleanup(
    ledger: &AgentLedger,
    mut job: AgentRelayJob,
    final_stage: &str,
) -> Result<AgentRelayJob, AppError> {
    job.stage = match final_stage {
        "failed" => "cleaning_failed",
        "cancelled" => "cleaning_cancelled",
        _ => "cleaning",
    }
    .into();
    // Persist intent before touching disk, so a restart retries the same outcome.
    save_relay_job(ledger, &job)?;
    if let Err(error) = cleanup_staging_file(Path::new(&job.staging_path)) {
        job.error_message = Some(error.message);
        return save_relay_job(ledger, &job);
    }
    job.stage = final_stage.into();
    if final_stage != "failed" {
        job.error_message = None;
    }
    save_relay_job(ledger, &job)
}

fn map_relay_job(row: &rusqlite::Row<'_>) -> rusqlite::Result<AgentRelayJob> {
    Ok(AgentRelayJob {
        id: row.get(0)?,
        source_account_id: row.get(1)?,
        source_provider_id: row.get(2)?,
        source_file_id: row.get(3)?,
        source_name: row.get(4)?,
        expected_size: row.get(5)?,
        expected_sha256: row.get(6)?,
        target_account_id: row.get(7)?,
        target_provider_id: row.get(8)?,
        target_parent_id: row.get(9)?,
        conflict: row.get(10)?,
        stage: row.get(11)?,
        staging_path: row.get(12)?,
        download_task_id: row.get(13)?,
        upload_job_id: row.get(14)?,
        verified_size: row.get(15)?,
        verified_sha256: row.get(16)?,
        error_message: row.get(17)?,
        created_at: row.get(18)?,
        updated_at: row.get(19)?,
        source_account_identity: row.get(20)?,
        target_account_identity: row.get(21)?,
    })
}

pub fn create_relay_job(
    ledger: &AgentLedger,
    accounts: &Accounts,
    input: &CreateRelayJobInput,
) -> Result<AgentRelayJob, AppError> {
    let list = accounts.list()?;
    let source = list
        .iter()
        .find(|a| a.id == input.source_account_id && a.provider_id != "boxplayer")
        .ok_or_else(|| AppError::new("RELAY_SOURCE_MISSING", "搬运源账号不存在", false))?;
    let target = list
        .iter()
        .find(|a| a.id == input.target_account_id && a.provider_id != "boxplayer")
        .ok_or_else(|| AppError::new("RELAY_TARGET_MISSING", "搬运目标账号不存在", false))?;
    create_relay_job_bound(
        ledger,
        &source.provider_id,
        &target.provider_id,
        input,
        Some(&crate::transfer::account_identity(source)?),
        Some(&crate::transfer::account_identity(target)?),
    )
}

#[cfg(test)]
fn create_relay_job_with_providers(
    ledger: &AgentLedger,
    source_provider_id: &str,
    target_provider_id: &str,
    input: &CreateRelayJobInput,
) -> Result<AgentRelayJob, AppError> {
    create_relay_job_bound(
        ledger,
        source_provider_id,
        target_provider_id,
        input,
        Some("fixture-source"),
        Some("fixture-target"),
    )
}

fn create_relay_job_bound(
    ledger: &AgentLedger,
    source_provider_id: &str,
    target_provider_id: &str,
    input: &CreateRelayJobInput,
    source_identity: Option<&str>,
    target_identity: Option<&str>,
) -> Result<AgentRelayJob, AppError> {
    if !supports_relay_target_provider(target_provider_id) {
        return Err(AppError::new(
            "RELAY_TARGET_UNSUPPORTED",
            &format!("目标网盘（{target_provider_id}）不支持上传，禁止接入跨盘搬运"),
            false,
        ));
    }
    if input.source_file_id.trim().is_empty() {
        return Err(AppError::new("AGENT_INPUT", "源文件 ID 不能为空", false));
    }
    let safe_name = sanitize_relay_filename(&input.source_name)?;
    let conflict = input.conflict.as_deref().unwrap_or("ignore");
    if !matches!(conflict, "refuse" | "overwrite" | "ignore" | "auto_rename") {
        return Err(AppError::new("AGENT_INPUT", "无效的上传冲突策略", false));
    }

    let id = format!("rly_{}", uuid::Uuid::new_v4());
    let job_dir = staging_root(ledger)?.join(&id);
    fs::create_dir_all(&job_dir).map_err(AppError::io)?;
    let staging_path = job_dir.join(&safe_name);
    let now = now_ms();

    let expected_sha256 = input
        .expected_sha256
        .as_deref()
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| !s.is_empty());

    ledger
        .connect()?
        .execute(
            "INSERT INTO agent_relay_jobs
              (id, source_account_id, source_provider_id, source_file_id, source_name,
               expected_size, expected_sha256, target_account_id, target_provider_id,
               target_parent_id, conflict, stage, staging_path, created_at, updated_at, source_account_identity, target_account_identity)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 'queued', ?12, ?13, ?13, ?14, ?15)",
            params![
                id,
                input.source_account_id,
                source_provider_id,
                input.source_file_id,
                safe_name,
                input.expected_size.max(0),
                expected_sha256,
                input.target_account_id,
                target_provider_id,
                input.target_parent_id,
                conflict,
                staging_path.to_string_lossy().to_string(),
                now,
                source_identity, target_identity,
            ],
        )
        .map_err(db_error)?;

    get_relay_job(ledger, &id)?
        .ok_or_else(|| AppError::new("AGENT_RELAY_DB", "无法读取已创建的跨盘搬运任务", true))
}

pub fn get_relay_job(ledger: &AgentLedger, id: &str) -> Result<Option<AgentRelayJob>, AppError> {
    ledger
        .connect()?
        .query_row(
            "SELECT id, source_account_id, source_provider_id, source_file_id, source_name,
                    expected_size, expected_sha256, target_account_id, target_provider_id,
                    target_parent_id, conflict, stage, staging_path, download_task_id,
                    upload_job_id, verified_size, verified_sha256, error_message, created_at, updated_at, source_account_identity, target_account_identity
             FROM agent_relay_jobs WHERE id = ?1",
            params![id],
            map_relay_job,
        )
        .optional()
        .map_err(db_error)
}

pub fn list_relay_jobs(ledger: &AgentLedger) -> Result<Vec<AgentRelayJob>, AppError> {
    let db = ledger.connect()?;
    let mut stmt = db
        .prepare(
            "SELECT id, source_account_id, source_provider_id, source_file_id, source_name,
                    expected_size, expected_sha256, target_account_id, target_provider_id,
                    target_parent_id, conflict, stage, staging_path, download_task_id,
                    upload_job_id, verified_size, verified_sha256, error_message, created_at, updated_at, source_account_identity, target_account_identity
             FROM agent_relay_jobs
             ORDER BY updated_at DESC
             LIMIT 100",
        )
        .map_err(db_error)?;
    let rows = stmt.query_map([], map_relay_job).map_err(db_error)?;
    rows.collect::<Result<Vec<_>, _>>().map_err(db_error)
}

fn save_relay_job(ledger: &AgentLedger, job: &AgentRelayJob) -> Result<AgentRelayJob, AppError> {
    let now = now_ms();
    ledger
        .connect()?
        .execute(
            "UPDATE agent_relay_jobs
             SET stage = ?2,
                 download_task_id = ?3,
                 upload_job_id = ?4,
                 verified_size = ?5,
                 verified_sha256 = ?6,
                 error_message = ?7,
                 updated_at = ?8
             WHERE id = ?1",
            params![
                job.id,
                job.stage,
                job.download_task_id,
                job.upload_job_id,
                job.verified_size,
                job.verified_sha256,
                job.error_message,
                now,
            ],
        )
        .map_err(db_error)?;
    get_relay_job(ledger, &job.id)?
        .ok_or_else(|| AppError::new("AGENT_RELAY_DB", "无法读取更新后的搬运任务", true))
}

/// Advance a single relay job by one durable checkpoint transition.
pub fn step_relay_job(
    ledger: &AgentLedger,
    driver: &dyn RelayDriver,
    job_id: &str,
) -> Result<AgentRelayJob, AppError> {
    let lease = relay_job_lock(ledger, job_id)?;
    let _guard = lease
        .lock()
        .map_err(|_| db_error(rusqlite::Error::InvalidQuery))?;
    let mut job = get_relay_job(ledger, job_id)?
        .ok_or_else(|| AppError::new("RELAY_NOT_FOUND", "跨盘搬运任务不存在", false))?;
    if !matches!(job.stage.as_str(), "completed" | "cancelled" | "failed") {
        if let Err(error) = checked_job_identity(driver, &job) {
            return pause_for_identity_error(ledger, driver, job, error);
        }
    }

    let staging_path = PathBuf::from(&job.staging_path);

    match job.stage.as_str() {
        "queued" => {
            if let Some(parent) = staging_path.parent() {
                fs::create_dir_all(parent).map_err(AppError::io)?;
            }
            match driver.start_download(
                &job.source_account_id,
                &job.source_file_id,
                job.source_account_identity
                    .as_deref()
                    .ok_or_else(identity_error)?,
                job.expected_size.max(0) as u64,
                &staging_path,
            ) {
                Ok(dl_id) => {
                    job.download_task_id = Some(dl_id);
                    job.stage = "downloading".into();
                    job.error_message = None;
                }
                Err(err) => {
                    job.stage = "paused".into();
                    job.error_message = Some(err.message);
                }
            }
            save_relay_job(ledger, &job)
        }
        "downloading" => {
            let Some(dl_id) = job.download_task_id.clone() else {
                job.stage = "queued".into();
                return save_relay_job(ledger, &job);
            };
            match driver.poll_download(&dl_id)? {
                TransferPollState::InProgress => Ok(job),
                TransferPollState::Completed => {
                    job.stage = "verifying".into();
                    job.error_message = None;
                    save_relay_job(ledger, &job)
                }
                TransferPollState::Paused(msg) => {
                    job.stage = "paused".into();
                    job.error_message = msg.or_else(|| Some("源盘下载已暂停，可断点续传".into()));
                    save_relay_job(ledger, &job)
                }
                TransferPollState::Failed(msg) => {
                    // Retain download_task_id so disconnect/restart resumes from checkpoint.
                    job.stage = "paused".into();
                    job.error_message = Some(format!("源盘下载中断（可断点继续）：{msg}"));
                    save_relay_job(ledger, &job)
                }
                TransferPollState::Cancelled => finish_cleanup(ledger, job, "cancelled"),
            }
        }
        "verifying" => {
            let (actual_size, actual_sha256) = match compute_file_size_and_sha256(&staging_path) {
                Ok(res) => res,
                Err(err) => {
                    job.stage = "failed".into();
                    job.error_message = Some(err.message);
                    return save_relay_job(ledger, &job);
                }
            };
            if job.expected_size > 0 && actual_size as i64 != job.expected_size {
                job.stage = "failed".into();
                job.error_message = Some(format!(
                    "临时缓存大小校验失败（期望 {} 字节，实际 {} 字节），已拒绝上传并清理缓存",
                    job.expected_size, actual_size
                ));
                return finish_cleanup(ledger, job, "failed");
            }
            if let Some(expected_hash) = &job.expected_sha256 {
                if !expected_hash.eq_ignore_ascii_case(&actual_sha256) {
                    job.stage = "failed".into();
                    job.error_message =
                        Some("临时缓存 SHA-256 校验不匹配，已拒绝上传并清理缓存".into());
                    return finish_cleanup(ledger, job, "failed");
                }
            }
            job.verified_size = Some(actual_size as i64);
            job.verified_sha256 = Some(actual_sha256);

            if let Err(error) = checked_job_identity(driver, &job) {
                return pause_for_identity_error(ledger, driver, job, error);
            }
            match driver.start_upload(
                &job.target_account_id,
                &job.target_parent_id,
                job.target_account_identity
                    .as_deref()
                    .ok_or_else(identity_error)?,
                &staging_path,
                &job.conflict,
            ) {
                Ok(up_id) => {
                    job.upload_job_id = Some(up_id);
                    job.stage = "uploading".into();
                    job.error_message = None;
                }
                Err(err) => {
                    job.stage = "paused".into();
                    job.error_message =
                        Some(format!("目标盘上传启动中断（可续传）：{}", err.message));
                }
            }
            save_relay_job(ledger, &job)
        }
        "uploading" => {
            let Some(up_id) = job.upload_job_id.clone() else {
                job.stage = "verifying".into();
                return save_relay_job(ledger, &job);
            };
            match driver.poll_upload(&up_id)? {
                TransferPollState::InProgress => Ok(job),
                TransferPollState::Completed => {
                    job.stage = "cleaning".into();
                    job.error_message = None;
                    save_relay_job(ledger, &job)
                }
                TransferPollState::Paused(msg) => {
                    job.stage = "paused".into();
                    job.error_message = msg.or_else(|| Some("目标盘上传已暂停，可断点续传".into()));
                    save_relay_job(ledger, &job)
                }
                TransferPollState::Failed(msg) => {
                    // Keep staging cache + upload_job_id so disconnect/restart resumes upload without re-downloading.
                    job.stage = "paused".into();
                    job.error_message =
                        Some(format!("目标盘上传中断（已保留本地缓存可续传）：{msg}"));
                    save_relay_job(ledger, &job)
                }
                TransferPollState::Cancelled => finish_cleanup(ledger, job, "cancelled"),
            }
        }
        "cleaning" => finish_cleanup(ledger, job, "completed"),
        "cleaning_failed" => finish_cleanup(ledger, job, "failed"),
        "cleaning_cancelled" => finish_cleanup(ledger, job, "cancelled"),
        _ => Ok(job),
    }
}

/// Resume a paused/interrupted relay job from its exact persisted checkpoint (never re-downloading verified cache).
pub fn resume_relay_job(
    ledger: &AgentLedger,
    driver: &dyn RelayDriver,
    job_id: &str,
) -> Result<AgentRelayJob, AppError> {
    let lease = relay_job_lock(ledger, job_id)?;
    let _guard = lease
        .lock()
        .map_err(|_| db_error(rusqlite::Error::InvalidQuery))?;
    let mut job = get_relay_job(ledger, job_id)?
        .ok_or_else(|| AppError::new("RELAY_NOT_FOUND", "跨盘搬运任务不存在", false))?;
    if !matches!(job.stage.as_str(), "completed" | "cancelled" | "failed") {
        if let Err(error) = checked_job_identity(driver, &job) {
            return pause_for_identity_error(ledger, driver, job, error);
        }
    }

    if !matches!(job.stage.as_str(), "paused" | "queued") {
        return Ok(job);
    }
    let staging_path = PathBuf::from(&job.staging_path);

    if let Some(up_id) = job.upload_job_id.clone() {
        driver.resume_upload(&up_id)?;
        job.stage = "uploading".into();
        job.error_message = None;
        return save_relay_job(ledger, &job);
    }
    if job.verified_sha256.is_some() && staging_path.is_file() {
        job.stage = "verifying".into();
        job.error_message = None;
        return save_relay_job(ledger, &job);
    }
    if let Some(dl_id) = job.download_task_id.clone() {
        driver.resume_download(&dl_id)?;
        job.stage = "downloading".into();
        job.error_message = None;
        return save_relay_job(ledger, &job);
    }
    job.stage = "queued".into();
    job.error_message = None;
    save_relay_job(ledger, &job)
}

pub fn pause_relay_job(
    ledger: &AgentLedger,
    driver: &dyn RelayDriver,
    job_id: &str,
) -> Result<AgentRelayJob, AppError> {
    let lease = relay_job_lock(ledger, job_id)?;
    let _guard = lease
        .lock()
        .map_err(|_| db_error(rusqlite::Error::InvalidQuery))?;
    let mut job = get_relay_job(ledger, job_id)?
        .ok_or_else(|| AppError::new("RELAY_NOT_FOUND", "跨盘搬运任务不存在", false))?;
    if !matches!(job.stage.as_str(), "completed" | "cancelled" | "failed") {
        if let Err(error) = checked_job_identity(driver, &job) {
            return pause_for_identity_error(ledger, driver, job, error);
        }
    }

    if job.stage == "downloading" {
        let dl_id = job.download_task_id.as_deref().ok_or_else(|| {
            AppError::new("RELAY_CHECKPOINT", "下载检查点缺失，无法确认暂停", false)
        })?;
        driver.pause_download(dl_id)?;
        job.stage = "paused".into();
    } else if job.stage == "uploading" {
        let up_id = job.upload_job_id.as_deref().ok_or_else(|| {
            AppError::new("RELAY_CHECKPOINT", "上传检查点缺失，无法确认暂停", false)
        })?;
        driver.pause_upload(up_id)?;
        job.stage = "paused".into();
    }
    save_relay_job(ledger, &job)
}

pub fn cancel_relay_job(
    ledger: &AgentLedger,
    driver: &dyn RelayDriver,
    job_id: &str,
) -> Result<AgentRelayJob, AppError> {
    let lease = relay_job_lock(ledger, job_id)?;
    let _guard = lease
        .lock()
        .map_err(|_| db_error(rusqlite::Error::InvalidQuery))?;
    let job = get_relay_job(ledger, job_id)?
        .ok_or_else(|| AppError::new("RELAY_NOT_FOUND", "跨盘搬运任务不存在", false))?;
    if matches!(job.stage.as_str(), "completed" | "cancelled" | "failed") {
        return Ok(job);
    }
    // Cancellation may stop local workers and remove only the controlled cache
    // even after account removal. It never adopts a new account or submits work.
    let _identity = checked_job_identity(driver, &job);
    if let Some(dl_id) = &job.download_task_id {
        driver.pause_download(dl_id)?;
    }
    if let Some(up_id) = &job.upload_job_id {
        driver.pause_upload(up_id)?;
    }
    finish_cleanup(ledger, job, "cancelled")
}

/// Poll all non-terminal active relay jobs once (invoked from app background ticker).
pub fn step_active_relay_jobs(
    ledger: &AgentLedger,
    driver: &dyn RelayDriver,
) -> Result<Vec<AgentRelayJob>, AppError> {
    let jobs = list_relay_jobs(ledger)?;
    let mut updated = Vec::new();
    for job in jobs {
        if matches!(
            job.stage.as_str(),
            "queued"
                | "downloading"
                | "verifying"
                | "uploading"
                | "cleaning"
                | "cleaning_failed"
                | "cleaning_cancelled"
        ) {
            let prev = job.stage.clone();
            let next = step_relay_job(ledger, driver, &job.id)?;
            if next.stage != prev || next.error_message != job.error_message {
                updated.push(next);
            }
        }
    }
    Ok(updated)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    struct FakeRelayDriver {
        accounts: Option<Arc<Accounts>>,
        pause_fails: std::sync::atomic::AtomicBool,
        start_gate: Mutex<Option<(std::sync::mpsc::Sender<()>, std::sync::mpsc::Receiver<()>)>>,
        payload: Vec<u8>,
        download_starts: Mutex<usize>,
        upload_starts: Mutex<usize>,
        upload_resumes: Mutex<usize>,
        download_state: Mutex<TransferPollState>,
        upload_state: Mutex<TransferPollState>,
    }

    impl FakeRelayDriver {
        fn new(payload: &[u8]) -> Self {
            Self {
                accounts: None,
                pause_fails: std::sync::atomic::AtomicBool::new(false),
                start_gate: Mutex::new(None),
                payload: payload.to_vec(),
                download_starts: Mutex::new(0),
                upload_starts: Mutex::new(0),
                upload_resumes: Mutex::new(0),
                download_state: Mutex::new(TransferPollState::Completed),
                upload_state: Mutex::new(TransferPollState::Completed),
            }
        }
    }

    impl RelayDriver for FakeRelayDriver {
        fn verify_identities(&self, job: &AgentRelayJob) -> Result<(), AppError> {
            if let Some(accounts) = &self.accounts {
                return verify_account_identities(accounts, job);
            }
            if job.source_account_identity.as_deref() != Some("fixture-source")
                || job.target_account_identity.as_deref() != Some("fixture-target")
            {
                return Err(identity_error());
            }
            Ok(())
        }

        fn start_download(
            &self,
            _source_account_id: &str,
            _source_file_id: &str,
            _expected_identity: &str,
            _expected_size: u64,
            destination: &Path,
        ) -> Result<String, AppError> {
            *self.download_starts.lock().unwrap() += 1;
            if let Some((entered, release)) = self.start_gate.lock().unwrap().take() {
                entered.send(()).unwrap();
                release.recv().unwrap();
            }
            fs::write(destination, &self.payload).unwrap();
            Ok("dl_sim_1".into())
        }
        fn poll_download(&self, _id: &str) -> Result<TransferPollState, AppError> {
            Ok(self.download_state.lock().unwrap().clone())
        }
        fn resume_download(&self, _id: &str) -> Result<(), AppError> {
            *self.download_state.lock().unwrap() = TransferPollState::Completed;
            Ok(())
        }
        fn pause_download(&self, _id: &str) -> Result<(), AppError> {
            if self.pause_fails.load(std::sync::atomic::Ordering::SeqCst) {
                return Err(AppError::new("FIXTURE_PAUSE", "pause failed", true));
            }
            *self.download_state.lock().unwrap() = TransferPollState::Paused(None);
            Ok(())
        }
        fn start_upload(
            &self,
            _target_account_id: &str,
            _target_parent_id: &str,
            _expected_identity: &str,
            local_file: &Path,
            _conflict: &str,
        ) -> Result<String, AppError> {
            assert!(local_file.is_file());
            *self.upload_starts.lock().unwrap() += 1;
            Ok("up_sim_1".into())
        }
        fn poll_upload(&self, _id: &str) -> Result<TransferPollState, AppError> {
            Ok(self.upload_state.lock().unwrap().clone())
        }
        fn resume_upload(&self, _id: &str) -> Result<(), AppError> {
            *self.upload_resumes.lock().unwrap() += 1;
            *self.upload_state.lock().unwrap() = TransferPollState::Completed;
            Ok(())
        }
        fn pause_upload(&self, _id: &str) -> Result<(), AppError> {
            if self.pause_fails.load(std::sync::atomic::Ordering::SeqCst) {
                return Err(AppError::new("FIXTURE_PAUSE", "pause failed", true));
            }
            *self.upload_state.lock().unwrap() = TransferPollState::Paused(None);
            Ok(())
        }
    }

    #[test]
    fn rejects_unsupported_upload_target_providers() {
        let dir = tempfile::tempdir().unwrap();
        let ledger = AgentLedger::open(dir.path()).unwrap();
        for forbidden_target in ["webdav", "alist", "emby", "jellyfin", "plex", "pikpak"] {
            let err = create_relay_job_with_providers(
                &ledger,
                "115",
                forbidden_target,
                &CreateRelayJobInput {
                    source_account_id: "acc-115".into(),
                    source_file_id: "f1".into(),
                    source_name: "movie.mkv".into(),
                    expected_size: 1024,
                    expected_sha256: None,
                    target_account_id: "acc-ro".into(),
                    target_parent_id: "0".into(),
                    conflict: None,
                },
            )
            .unwrap_err();
            assert_eq!(err.code, "RELAY_TARGET_UNSUPPORTED");
        }
    }

    #[test]
    fn full_relay_pipeline_verifies_sha256_uploads_and_cleans_staging_cache() {
        let dir = tempfile::tempdir().unwrap();
        let ledger = AgentLedger::open(dir.path()).unwrap();
        let content = b"BoxPlayer cross-drive relay test bytes 2026";
        let expected_hash = {
            let mut h = Sha256::new();
            h.update(content);
            h.finalize()
                .iter()
                .map(|b| format!("{b:02x}"))
                .collect::<String>()
        };
        let driver = FakeRelayDriver::new(content);

        let job = create_relay_job_with_providers(
            &ledger,
            "115",
            "aliyun",
            &CreateRelayJobInput {
                source_account_id: "acc-115".into(),
                source_file_id: "f1".into(),
                source_name: "Episode.S01E01.mkv".into(),
                expected_size: content.len() as i64,
                expected_sha256: Some(expected_hash.clone()),
                target_account_id: "acc-ali".into(),
                target_parent_id: "root".into(),
                conflict: Some("ignore".into()),
            },
        )
        .unwrap();

        let j1 = step_relay_job(&ledger, &driver, &job.id).unwrap();
        assert_eq!(j1.stage, "downloading");
        let j2 = step_relay_job(&ledger, &driver, &job.id).unwrap();
        assert_eq!(j2.stage, "verifying");
        let j3 = step_relay_job(&ledger, &driver, &job.id).unwrap();
        assert_eq!(j3.stage, "uploading");
        assert_eq!(j3.verified_size, Some(content.len() as i64));
        assert_eq!(j3.verified_sha256.as_deref(), Some(expected_hash.as_str()));
        let j4 = step_relay_job(&ledger, &driver, &job.id).unwrap();
        assert_eq!(j4.stage, "cleaning");
        let j5 = step_relay_job(&ledger, &driver, &job.id).unwrap();
        assert_eq!(j5.stage, "completed");
        // Staging cache file must be cleaned after completion
        assert!(!Path::new(&j5.staging_path).exists());
    }

    #[test]
    fn resumes_from_checkpoint_after_disconnect_and_restart_without_redownloading() {
        let dir = tempfile::tempdir().unwrap();
        let ledger = AgentLedger::open(dir.path()).unwrap();
        let content = b"resumable relay stream payload";
        let driver = FakeRelayDriver::new(content);
        // Simulate network disconnect during upload
        *driver.upload_state.lock().unwrap() = TransferPollState::Failed("network reset".into());

        let job = create_relay_job_with_providers(
            &ledger,
            "quark",
            "123",
            &CreateRelayJobInput {
                source_account_id: "acc-quark".into(),
                source_file_id: "qf1".into(),
                source_name: "Backup.zip".into(),
                expected_size: content.len() as i64,
                expected_sha256: None,
                target_account_id: "acc-123".into(),
                target_parent_id: "0".into(),
                conflict: Some("auto_rename".into()),
            },
        )
        .unwrap();

        step_relay_job(&ledger, &driver, &job.id).unwrap(); // -> downloading
        step_relay_job(&ledger, &driver, &job.id).unwrap(); // -> verifying
        step_relay_job(&ledger, &driver, &job.id).unwrap(); // -> uploading
        let paused = step_relay_job(&ledger, &driver, &job.id).unwrap(); // -> paused on upload failure
        assert_eq!(paused.stage, "paused");
        assert_eq!(paused.upload_job_id.as_deref(), Some("up_sim_1"));
        assert!(Path::new(&paused.staging_path).is_file());

        // Reopen SQLite ledger (simulating app restart) and resume from checkpoint
        let reopened = AgentLedger::open(dir.path()).unwrap();
        let resumed = resume_relay_job(&reopened, &driver, &job.id).unwrap();
        assert_eq!(resumed.stage, "uploading");
        assert_eq!(*driver.download_starts.lock().unwrap(), 1); // NEVER re-downloaded!
        assert_eq!(*driver.upload_resumes.lock().unwrap(), 1);

        let cleaning = step_relay_job(&reopened, &driver, &job.id).unwrap();
        assert_eq!(cleaning.stage, "cleaning");
        let done = step_relay_job(&reopened, &driver, &job.id).unwrap();
        assert_eq!(done.stage, "completed");
        assert!(!Path::new(&done.staging_path).exists());
    }

    #[test]
    fn aborts_and_cleans_cache_when_sha256_verification_fails() {
        let dir = tempfile::tempdir().unwrap();
        let ledger = AgentLedger::open(dir.path()).unwrap();
        let driver = FakeRelayDriver::new(b"corrupted bytes");

        let job = create_relay_job_with_providers(
            &ledger,
            "115",
            "aliyun",
            &CreateRelayJobInput {
                source_account_id: "acc-115".into(),
                source_file_id: "f-bad".into(),
                source_name: "corrupt.bin".into(),
                expected_size: 15,
                expected_sha256: Some(
                    "0000000000000000000000000000000000000000000000000000000000000000".into(),
                ),
                target_account_id: "acc-ali".into(),
                target_parent_id: "root".into(),
                conflict: None,
            },
        )
        .unwrap();

        step_relay_job(&ledger, &driver, &job.id).unwrap(); // -> downloading
        step_relay_job(&ledger, &driver, &job.id).unwrap(); // -> verifying
        let failed = step_relay_job(&ledger, &driver, &job.id).unwrap(); // -> failed on SHA-256 mismatch
        assert_eq!(failed.stage, "failed");
        assert!(failed.error_message.unwrap_or_default().contains("SHA-256"));
        assert_eq!(*driver.upload_starts.lock().unwrap(), 0); // NEVER uploaded!
        assert!(!Path::new(&failed.staging_path).exists());
    }
    fn relay_input(source: &str, target: &str) -> CreateRelayJobInput {
        CreateRelayJobInput {
            source_account_id: source.into(),
            source_file_id: "fixture-file".into(),
            source_name: "relay-fixture.bin".into(),
            expected_size: 4,
            expected_sha256: None,
            target_account_id: target.into(),
            target_parent_id: "/m7/relay-fixture".into(),
            conflict: Some("refuse".into()),
        }
    }

    struct NoSecretsVault;
    impl crate::accounts::Vault for NoSecretsVault {
        fn put(&self, _: &str, _: &str) -> Result<(), AppError> {
            Ok(())
        }
        fn get(&self, _: &str) -> Result<String, AppError> {
            Err(identity_error())
        }
        fn remove(&self, _: &str) -> Result<(), AppError> {
            Ok(())
        }
    }

    fn fixture_account(accounts: &Accounts, provider: &str) -> crate::accounts::Account {
        accounts
            .save(
                crate::accounts::Account {
                    id: String::new(),
                    provider_id: provider.into(),
                    name: "Relay fixture".into(),
                    base_url: "https://fixture.example".into(),
                    user_id: "owner-original".into(),
                    device_id: String::new(),
                    auth_origins: vec!["https://fixture.example".into()],
                },
                crate::accounts::Credentials::default(),
            )
            .unwrap()
    }

    #[test]
    fn identity_snapshots_survive_reopen_and_block_either_real_account_replacement_at_every_stage()
    {
        for stage_steps in 0..=4 {
            for replace_target in [false, true] {
                let dir = tempfile::tempdir().unwrap();
                let ledger = AgentLedger::open(dir.path()).unwrap();
                let accounts =
                    Arc::new(Accounts::with_vault(dir.path(), Box::new(NoSecretsVault)).unwrap());
                let source = fixture_account(&accounts, "quark");
                let target = fixture_account(&accounts, "baidu");
                let job =
                    create_relay_job(&ledger, &accounts, &relay_input(&source.id, &target.id))
                        .unwrap();
                let mut driver = FakeRelayDriver::new(b"data");
                driver.accounts = Some(accounts.clone());
                for _ in 0..stage_steps {
                    step_relay_job(&ledger, &driver, &job.id).unwrap();
                }
                let before = get_relay_job(&ledger, &job.id).unwrap().unwrap();
                let mut replacement = if replace_target { target } else { source };
                replacement.user_id = "different-owner".into();
                accounts
                    .save(replacement, crate::accounts::Credentials::default())
                    .unwrap();
                let reopened = AgentLedger::open(dir.path()).unwrap();
                let paused = step_relay_job(&reopened, &driver, &job.id).unwrap();
                assert_eq!(
                    paused.stage,
                    if stage_steps == 4 {
                        "cleaning"
                    } else {
                        "paused"
                    },
                    "steps={stage_steps}, target={replace_target}"
                );
                assert_eq!(paused.source_account_identity, job.source_account_identity);
                assert_eq!(paused.target_account_identity, job.target_account_identity);
                assert_eq!(paused.download_task_id, before.download_task_id);
                assert_eq!(paused.upload_job_id, before.upload_job_id);
                let counts = (
                    *driver.download_starts.lock().unwrap(),
                    *driver.upload_starts.lock().unwrap(),
                );
                let still_paused = resume_relay_job(&reopened, &driver, &job.id).unwrap();
                assert_eq!(
                    still_paused.stage,
                    if stage_steps == 4 {
                        "cleaning"
                    } else {
                        "paused"
                    }
                );
                assert_eq!(
                    counts,
                    (
                        *driver.download_starts.lock().unwrap(),
                        *driver.upload_starts.lock().unwrap()
                    )
                );
                assert_eq!(*driver.upload_resumes.lock().unwrap(), 0);
                if stage_steps > 0 {
                    assert!(Path::new(&job.staging_path).is_file());
                }
            }
        }
    }

    #[test]
    fn legacy_schema_migrates_to_unbound_paused_without_adopting_live_accounts() {
        let dir = tempfile::tempdir().unwrap();
        let ledger = AgentLedger::open(dir.path()).unwrap();
        let job =
            create_relay_job_with_providers(&ledger, "quark", "baidu", &relay_input("q", "b"))
                .unwrap();
        ledger.connect().unwrap().execute_batch("ALTER TABLE agent_relay_jobs DROP COLUMN source_account_identity; ALTER TABLE agent_relay_jobs DROP COLUMN target_account_identity;").unwrap();
        let reopened = AgentLedger::open(dir.path()).unwrap();
        let driver = FakeRelayDriver::new(b"data");
        let old = get_relay_job(&reopened, &job.id).unwrap().unwrap();
        assert_eq!(old.stage, "paused");
        assert!(old.source_account_identity.is_none() && old.target_account_identity.is_none());
        let paused = resume_relay_job(&reopened, &driver, &job.id).unwrap();
        assert_eq!(paused.stage, "paused");
        assert!(
            paused.source_account_identity.is_none() && paused.target_account_identity.is_none()
        );
        assert_eq!(*driver.download_starts.lock().unwrap(), 0);
        assert_eq!(*driver.upload_starts.lock().unwrap(), 0);
        assert_eq!(
            cancel_relay_job(&reopened, &driver, &job.id).unwrap().stage,
            "cancelled"
        );
    }

    #[test]
    fn pause_failure_never_persists_fake_paused_for_download_or_upload() {
        for steps in [1, 3] {
            let dir = tempfile::tempdir().unwrap();
            let ledger = AgentLedger::open(dir.path()).unwrap();
            let driver = FakeRelayDriver::new(b"data");
            let job =
                create_relay_job_with_providers(&ledger, "quark", "baidu", &relay_input("q", "b"))
                    .unwrap();
            for _ in 0..steps {
                step_relay_job(&ledger, &driver, &job.id).unwrap();
            }
            let before = get_relay_job(&ledger, &job.id).unwrap().unwrap();
            driver
                .pause_fails
                .store(true, std::sync::atomic::Ordering::SeqCst);
            assert_eq!(
                pause_relay_job(&ledger, &driver, &job.id).unwrap_err().code,
                "FIXTURE_PAUSE"
            );
            let reopened = AgentLedger::open(dir.path()).unwrap();
            assert_eq!(
                get_relay_job(&reopened, &job.id).unwrap().unwrap().stage,
                before.stage
            );
            driver
                .pause_fails
                .store(false, std::sync::atomic::Ordering::SeqCst);
            assert_eq!(
                pause_relay_job(&reopened, &driver, &job.id).unwrap().stage,
                "paused"
            );
        }
    }

    #[test]
    fn real_cleanup_failure_survives_reopen_and_retries_without_duplicate_transfers() {
        for cancel in [false, true] {
            let dir = tempfile::tempdir().unwrap();
            let ledger = AgentLedger::open(dir.path()).unwrap();
            let driver = FakeRelayDriver::new(b"data");
            let job =
                create_relay_job_with_providers(&ledger, "quark", "baidu", &relay_input("q", "b"))
                    .unwrap();
            for _ in 0..4 {
                step_relay_job(&ledger, &driver, &job.id).unwrap();
            }
            let blocker = Path::new(&job.staging_path)
                .parent()
                .unwrap()
                .join("external-file");
            fs::write(&blocker, b"must not delete").unwrap();
            let cleaning = if cancel {
                cancel_relay_job(&ledger, &driver, &job.id)
            } else {
                step_relay_job(&ledger, &driver, &job.id)
            }
            .unwrap();
            assert_eq!(
                cleaning.stage,
                if cancel {
                    "cleaning_cancelled"
                } else {
                    "cleaning"
                }
            );
            assert!(cleaning
                .error_message
                .as_deref()
                .unwrap()
                .contains("清理失败"));
            assert!(blocker.is_file());
            let reopened = AgentLedger::open(dir.path()).unwrap();
            assert_ne!(
                get_relay_job(&reopened, &job.id).unwrap().unwrap().stage,
                "completed"
            );
            fs::remove_file(blocker).unwrap();
            let done = step_relay_job(&reopened, &driver, &job.id).unwrap();
            assert_eq!(done.stage, if cancel { "cancelled" } else { "completed" });
            assert!(!Path::new(&job.staging_path).parent().unwrap().exists());
            assert_eq!(*driver.download_starts.lock().unwrap(), 1);
            assert_eq!(*driver.upload_starts.lock().unwrap(), 1);
        }
    }

    #[test]
    fn concurrent_step_and_pause_on_reopened_ledger_never_overwrite_newer_pause() {
        use std::sync::mpsc;
        let dir = tempfile::tempdir().unwrap();
        let ledger = AgentLedger::open(dir.path()).unwrap();
        let other = AgentLedger::open(dir.path()).unwrap();
        let driver = Arc::new(FakeRelayDriver::new(b"data"));
        let job =
            create_relay_job_with_providers(&ledger, "quark", "baidu", &relay_input("q", "b"))
                .unwrap();
        let (entered, started) = mpsc::channel();
        let (release, wait) = mpsc::channel();
        *driver.start_gate.lock().unwrap() = Some((entered, wait));
        let d = driver.clone();
        let l = ledger.clone();
        let id = job.id.clone();
        let worker = std::thread::spawn(move || step_relay_job(&l, &*d, &id));
        started
            .recv_timeout(std::time::Duration::from_secs(2))
            .unwrap();
        let d = driver.clone();
        let id = job.id.clone();
        let (attempting, attempted) = mpsc::channel();
        let (finished, done) = mpsc::channel();
        let pause = std::thread::spawn(move || {
            attempting.send(()).unwrap();
            let result = pause_relay_job(&other, &*d, &id);
            finished.send(()).unwrap();
            result
        });
        attempted.recv().unwrap();
        // While start is still blocked inside the driver, pause must wait on the
        // same lease; without it pause reads old queued state and returns early.
        let returned_early = done
            .recv_timeout(std::time::Duration::from_millis(100))
            .is_ok();
        release.send(()).unwrap();
        worker.join().unwrap().unwrap();
        let paused = pause.join().unwrap().unwrap();
        assert!(!returned_early);
        assert_eq!(paused.stage, "paused");
        assert_eq!(
            get_relay_job(&ledger, &job.id).unwrap().unwrap().stage,
            "paused"
        );
        assert_eq!(*driver.download_starts.lock().unwrap(), 1);
        assert_eq!(
            *driver.download_state.lock().unwrap(),
            TransferPollState::Paused(None)
        );
    }
    #[test]
    fn failed_cleanup_keeps_its_failure_intent_across_account_replacement_and_restart() {
        let dir = tempfile::tempdir().unwrap();
        let ledger = AgentLedger::open(dir.path()).unwrap();
        let accounts =
            Arc::new(Accounts::with_vault(dir.path(), Box::new(NoSecretsVault)).unwrap());
        let source = fixture_account(&accounts, "quark");
        let target = fixture_account(&accounts, "baidu");
        let mut input = relay_input(&source.id, &target.id);
        input.expected_sha256 = Some("0".repeat(64));
        let job = create_relay_job(&ledger, &accounts, &input).unwrap();
        let mut driver = FakeRelayDriver::new(b"data");
        driver.accounts = Some(accounts.clone());
        step_relay_job(&ledger, &driver, &job.id).unwrap();
        step_relay_job(&ledger, &driver, &job.id).unwrap();
        let blocker = Path::new(&job.staging_path)
            .parent()
            .unwrap()
            .join("external");
        fs::write(&blocker, b"must keep").unwrap();
        assert_eq!(
            step_relay_job(&ledger, &driver, &job.id).unwrap().stage,
            "cleaning_failed"
        );
        let mut changed = target.clone();
        changed.user_id = "another-owner".into();
        accounts
            .save(changed, crate::accounts::Credentials::default())
            .unwrap();
        let reopened = AgentLedger::open(dir.path()).unwrap();
        assert_eq!(
            step_relay_job(&reopened, &driver, &job.id).unwrap().stage,
            "cleaning_failed"
        );
        assert_eq!(
            resume_relay_job(&reopened, &driver, &job.id).unwrap().stage,
            "cleaning_failed"
        );
        accounts
            .save(target, crate::accounts::Credentials::default())
            .unwrap();
        fs::remove_file(blocker).unwrap();
        assert_eq!(
            step_relay_job(&reopened, &driver, &job.id).unwrap().stage,
            "failed"
        );
        assert_eq!(*driver.upload_starts.lock().unwrap(), 0);
        assert_eq!(*driver.upload_resumes.lock().unwrap(), 0);
    }
    #[test]
    fn bound_download_identity_is_present_in_the_first_record_visible_to_another_connection() {
        use std::sync::{
            atomic::{AtomicBool, Ordering},
            Barrier,
        };
        let dir = tempfile::tempdir().unwrap();
        let downloads = crate::transfer::download::Downloads::open(dir.path()).unwrap();
        let database = dir.path().join("transfers.sqlite3");
        let start = Arc::new(Barrier::new(2));
        let finished = Arc::new(AtomicBool::new(false));
        let gate = start.clone();
        let done = finished.clone();
        let observer = std::thread::spawn(move || {
            let db = rusqlite::Connection::open_with_flags(
                database,
                rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
            )
            .unwrap();
            let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
            let mut observed = std::collections::HashSet::new();
            gate.wait();
            loop {
                let mut query = db
                    .prepare("SELECT id,record FROM transfer_tasks WHERE kind='download'")
                    .unwrap();
                let rows = query
                    .query_map([], |row| {
                        Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
                    })
                    .unwrap();
                for row in rows {
                    let (id, body) = row.unwrap();
                    let task: crate::transfer::download::Task =
                        serde_json::from_str(&body).unwrap();
                    assert_eq!(
                        task.account_identity.as_deref(),
                        Some("bound-before-publication")
                    );
                    observed.insert(id);
                }
                if done.load(Ordering::SeqCst) && observed.len() == 32 {
                    return observed.len();
                }
                assert!(
                    std::time::Instant::now() < deadline,
                    "producer or SQLite reader stalled"
                );
                std::thread::yield_now();
            }
        });
        start.wait();
        for n in 0..32 {
            downloads
                .enqueue_bound(
                    "fixture-account",
                    "fixture-source",
                    &format!("f{n}"),
                    &dir.path().join(format!("fixture-{n}.bin")),
                    4,
                    None,
                    Some("bound-before-publication".into()),
                )
                .unwrap();
        }
        finished.store(true, Ordering::SeqCst);
        assert_eq!(observer.join().unwrap(), 32);
    }
}
