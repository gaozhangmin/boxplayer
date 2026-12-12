//! Process-owned scheduler. Browsing windows never own task lifetimes.
use super::{
    download::{Downloads, Status, Task},
    limits::Limiter,
};
use crate::{gateway::ResolvedMedia, settings::AppError};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    future::Future,
    path::Path,
    pin::Pin,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, Mutex,
    },
};
use tauri::Emitter;
use tokio_util::sync::CancellationToken;
fn error(code: &'static str, message: &'static str) -> AppError {
    AppError::new(code, message, true)
}
pub(super) type Resolve = Arc<
    dyn Fn(Task) -> Pin<Box<dyn Future<Output = Result<ResolvedMedia, AppError>> + Send>>
        + Send
        + Sync,
>;
pub(super) type Release =
    Arc<dyn Fn(String) -> Pin<Box<dyn Future<Output = ()> + Send>> + Send + Sync>;
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Config {
    pub schema_version: u32,
    pub revision: u64,
    pub down_file_max: usize,
    pub down_thread_max: u32,
    pub down_global_speed: u64,
    pub down_task_speed: u64,
    #[serde(default = "upload_max")]
    pub upload_file_max: usize,
    #[serde(default)]
    pub upload_global_speed: u64,
    #[serde(default)]
    pub upload_task_speed: u64,
    pub notify: bool,
    pub prevent_sleep: bool,
    pub shutdown_when_finished: bool,
}
fn upload_max() -> usize {
    3
}
impl Default for Config {
    fn default() -> Self {
        Self {
            schema_version: 1,
            revision: 0,
            down_file_max: 3,
            down_thread_max: 4,
            down_global_speed: 0,
            down_task_speed: 0,
            upload_file_max: 3,
            upload_global_speed: 0,
            upload_task_speed: 0,
            notify: true,
            prevent_sleep: true,
            shutdown_when_finished: false,
        }
    }
}
impl Config {
    fn validate(&self) -> Result<(), AppError> {
        if self.schema_version != 1
            || !(1..=32).contains(&self.down_file_max)
            || !(1..=32).contains(&self.down_thread_max)
            || !(1..=32).contains(&self.upload_file_max)
            || self.upload_global_speed > 1024 * 1024 * 1024 * 100
            || self.upload_task_speed > 1024 * 1024 * 1024 * 100
            || self.down_global_speed > 1024 * 1024 * 1024 * 100
            || self.down_task_speed > 1024 * 1024 * 1024 * 100
        {
            return Err(error("TRANSFER_CONFIG", "传输设置无效"));
        }
        Ok(())
    }
}
struct Running {
    limit: Arc<Limiter>,
    cancel: CancellationToken,
    finished: CancellationToken,
}
#[derive(Clone, Copy)]
struct SystemSummary {
    sequence: u64,
    busy: bool,
    total: u64,
    offset: u64,
    complete: bool,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Snapshot {
    pub sequence: u64,
    pub shutdown_at: Option<u64>,
    pub downloads: Vec<Task>,
    pub uploads: Vec<super::upload::Job>,
    pub config: Config,
}
pub(crate) struct Service {
    awake: Mutex<Option<super::system::Awake>>,
    was_busy: AtomicBool,
    shutdown_blocked: AtomicBool,
    shutdown_token: Mutex<Option<CancellationToken>>,
    shutdown_at: AtomicU64,
    system_summary: Mutex<Option<SystemSummary>>,
    system_refresh: Mutex<()>,
    pub downloads: Arc<Downloads>,
    pub uploads: Arc<super::upload::Uploads>,
    destinations: Mutex<std::collections::HashSet<std::path::PathBuf>>,
    config: Mutex<Config>,
    jobs: Mutex<HashMap<String, Running>>,
    control: tokio::sync::Mutex<()>,
    resolve: Resolve,
    release: Release,
    global: Arc<Limiter>,
    upload_global: Arc<Limiter>,
    exiting: AtomicBool,
    app: Option<tauri::AppHandle>,
}
impl Service {
    pub fn open(
        directory: &Path,
        resolve: Resolve,
        release: Release,
        app: Option<tauri::AppHandle>,
    ) -> Result<Arc<Self>, AppError> {
        let downloads = Arc::new(Downloads::open(directory)?);
        let uploads = super::upload::Uploads::new(directory, downloads.clone())?;
        let config: Config = {
            let db = downloads.database.lock().unwrap();
            use rusqlite::OptionalExtension;
            let json: Option<String> = db
                .query_row(
                    "SELECT value FROM transfer_meta WHERE key='config'",
                    [],
                    |row| row.get(0),
                )
                .optional()
                .map_err(|_| error("TRANSFER_STORAGE", "无法读取传输设置"))?;
            json.map(|v| {
                serde_json::from_str(&v)
                    .map_err(|_| error("TRANSFER_CONFIG", "传输设置损坏，未覆盖原文件"))
            })
            .transpose()?
            .unwrap_or_default()
        };
        config.validate()?;
        let service = Arc::new(Self {
            awake: Default::default(),
            was_busy: AtomicBool::new(false),
            shutdown_blocked: AtomicBool::new(false),
            shutdown_token: Default::default(),
            shutdown_at: AtomicU64::new(0),
            system_summary: Mutex::new(None),
            system_refresh: Mutex::new(()),
            downloads,
            uploads,
            destinations: Default::default(),
            global: Arc::new(Limiter::new(config.down_global_speed)),
            upload_global: Arc::new(Limiter::new(config.upload_global_speed)),
            config: Mutex::new(config),
            jobs: Default::default(),
            control: Default::default(),
            resolve,
            release,
            exiting: AtomicBool::new(false),
            app,
        });
        if service.app.is_some() {
            let weak = Arc::downgrade(&service);
            tauri::async_runtime::spawn(async move {
                loop {
                    tokio::time::sleep(std::time::Duration::from_secs(1)).await;
                    let Some(service) = weak.upgrade() else { break };
                    if service.exiting.load(Ordering::SeqCst) {
                        break;
                    }
                    service.refresh_system();
                }
            });
        }
        Ok(service)
    }
    pub fn grant_destination(&self, path: std::path::PathBuf) {
        if let Ok(path) = path.canonicalize() {
            if path.is_dir() {
                self.destinations.lock().unwrap().insert(path);
            }
        }
    }
    pub fn destination_allowed(&self, path: &Path) -> bool {
        path.canonicalize()
            .is_ok_and(|path| self.destinations.lock().unwrap().contains(&path))
    }
    pub fn snapshot(&self) -> Result<Snapshot, AppError> {
        let config = self.config.lock().unwrap().clone();
        let db = self
            .downloads
            .database
            .lock()
            .map_err(super::download::disk)?;
        let sequence = db
            .query_row(
                "SELECT CAST(value AS INTEGER) FROM transfer_meta WHERE key='sequence'",
                [],
                |row| row.get(0),
            )
            .map_err(super::download::disk)?;
        let mut query = db
            .prepare("SELECT kind,record FROM transfer_tasks ORDER BY rowid")
            .map_err(super::download::disk)?;
        let records = query
            .query_map([], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
            })
            .map_err(super::download::disk)?;
        let mut downloads = Vec::new();
        let mut uploads = Vec::new();
        for record in records {
            let (kind, value) = record.map_err(super::download::disk)?;
            match kind.as_str() {
                "download" => {
                    downloads.push(serde_json::from_str(&value).map_err(super::download::disk)?)
                }
                "upload" => {
                    uploads.push(serde_json::from_str(&value).map_err(super::download::disk)?)
                }
                _ => return Err(error("TRANSFER_SCHEMA", "任务类型无效，未修改原记录")),
            }
        }
        Ok(Snapshot {
            sequence,
            shutdown_at: match self.shutdown_at.load(Ordering::SeqCst) {
                0 => None,
                value => Some(value),
            },
            downloads,
            uploads,
            config,
        })
    }
    pub async fn configure(self: &Arc<Self>, mut next: Config) -> Result<Config, AppError> {
        next.validate()?;
        {
            let mut current = self.config.lock().unwrap();
            if next.revision != current.revision {
                return Err(error("REVISION_CONFLICT", "传输设置已变化，请重新加载"));
            }
            next.revision = next
                .revision
                .checked_add(1)
                .ok_or_else(|| error("TRANSFER_CONFIG", "传输设置版本溢出"))?;
            self.downloads.database.lock().unwrap().execute("INSERT INTO transfer_meta(key,value) VALUES ('config',?1) ON CONFLICT(key) DO UPDATE SET value=excluded.value",[serde_json::to_string(&next).unwrap()]).map_err(|_|error("TRANSFER_STORAGE","无法保存传输设置"))?;
            *current = next.clone();
        }
        if !next.shutdown_when_finished {
            self.cancel_shutdown();
        } else {
            self.shutdown_blocked.store(false, Ordering::SeqCst);
        }
        self.global.set(next.down_global_speed);
        self.upload_global.set(next.upload_global_speed);
        let download_ids: std::collections::HashSet<_> = self
            .downloads
            .list()?
            .into_iter()
            .map(|task| task.id)
            .collect();
        for (id, job) in self.jobs.lock().unwrap().iter() {
            job.limit.set(if download_ids.contains(id) {
                next.down_task_speed
            } else {
                next.upload_task_speed
            });
        }
        self.kick().await?;
        Ok(next)
    }
    pub async fn kick(self: &Arc<Self>) -> Result<(), AppError> {
        let _control = self.control.lock().await;
        if self.exiting.load(Ordering::SeqCst) {
            return Ok(());
        }
        let max = self.config.lock().unwrap().down_file_max;
        let mut tasks = self.downloads.list()?;
        tasks.sort_by_key(|task| std::cmp::Reverse(task.priority));
        let download_ids: std::collections::HashSet<_> =
            tasks.iter().map(|task| task.id.clone()).collect();
        for task in tasks
            .into_iter()
            .filter(|task| matches!(task.status, Status::Queued | Status::Committing))
        {
            let mut jobs = self.jobs.lock().unwrap();
            if jobs.keys().filter(|id| download_ids.contains(*id)).count() >= max {
                break;
            }
            if jobs.contains_key(&task.id) {
                continue;
            }
            let limit = Arc::new(Limiter::new(self.config.lock().unwrap().down_task_speed));
            let cancel = CancellationToken::new();
            let finished = CancellationToken::new();
            jobs.insert(
                task.id.clone(),
                Running {
                    limit: limit.clone(),
                    cancel: cancel.clone(),
                    finished: finished.clone(),
                },
            );
            drop(jobs);
            let service = self.clone();
            tokio::spawn(async move {
                let result = tokio::select! {_=cancel.cancelled()=>Err(error("TRANSFER_PAUSED","下载已暂停")),result=(service.resolve)(task.clone())=>result};
                match result {
                    Ok(media) => {
                        let config = service.config.lock().unwrap().clone();
                        let url = media.url.clone();
                        let result = service
                            .downloads
                            .run_controlled(
                                &task.id,
                                &media,
                                cancel.clone(),
                                limit,
                                Some(service.global.clone()),
                                config.down_thread_max,
                            )
                            .await;
                        if let Err(error) = result {
                            if let Ok(mut current) = service.downloads.get(&task.id) {
                                current.status = Status::Failed;
                                current.error_code = Some(error.code.to_owned());
                                let _ = service.downloads.save(&current);
                            }
                        }
                        (service.release)(url).await;
                    }
                    Err(error) => {
                        if let Ok(mut task) = service.downloads.get(&task.id) {
                            task.status = if cancel.is_cancelled() {
                                Status::Paused
                            } else {
                                Status::Failed
                            };
                            task.error_code =
                                (!cancel.is_cancelled()).then(|| error.code.to_owned());
                            let _ = service.downloads.save(&task);
                        }
                    }
                }
                service.jobs.lock().unwrap().remove(&task.id);
                finished.cancel();
                service.changed();
                // Use a detached boxed future to avoid recursive Send inference for kick -> spawn -> kick.
                let again = service.clone();
                tokio::spawn(Service::schedule_again(again));
            });
        }
        if let Some(app) = self.app.clone() {
            let pending = self.uploads.list()?;
            let pending_by_id: std::collections::HashMap<_, _> = pending.iter().map(|job| (job.id.as_str(), job)).collect();
            for mut job in pending
                .iter()
                .filter(|job| job.status == Status::Queued)
                .cloned()
            {
                let mut parent = job.parent_job.as_ref();
                let mut blocked = false;
                for _ in 0..101 {
                    let Some(id) = parent else { break };
                    match pending_by_id.get(id.as_str()).copied() {
                        Some(ancestor)
                            if matches!(
                                ancestor.status,
                                Status::Queued | Status::Running | Status::Completed
                            ) =>
                        {
                            parent = ancestor.parent_job.as_ref()
                        }
                        _ => {
                            blocked = true;
                            break;
                        }
                    }
                }
                if blocked {
                    job.status = Status::Paused;
                    job.error_code = Some("UPLOAD_PARENT".into());
                    self.uploads.save(&job)?;
                }
            }
            let uploads = self.uploads.list()?;
            let upload_ids: std::collections::HashSet<_> =
                uploads.iter().map(|job| job.id.clone()).collect();
            let completed_directories: std::collections::HashSet<_> = uploads.iter()
                .filter(|job| job.status == Status::Completed)
                .map(|job| job.id.as_str()).collect();
            let max = self.config.lock().unwrap().upload_file_max;
            for job in uploads.iter().filter(|job| {
                job.status == Status::Queued
                    && job.error_code.as_deref() != Some("UPLOAD_UNKNOWN")
                    && job.parent_job.as_ref().is_none_or(|parent| completed_directories.contains(parent.as_str()))
            }) {
                let mut jobs = self.jobs.lock().unwrap();
                if jobs.keys().filter(|id| upload_ids.contains(*id)).count() >= max {
                    break;
                }
                if jobs.contains_key(&job.id) {
                    continue;
                }
                let limit = Arc::new(Limiter::new(self.config.lock().unwrap().upload_task_speed));
                let cancel = CancellationToken::new();
                let finished = CancellationToken::new();
                jobs.insert(
                    job.id.clone(),
                    Running {
                        limit: limit.clone(),
                        cancel: cancel.clone(),
                        finished: finished.clone(),
                    },
                );
                drop(jobs);
                let service = self.clone();
                let app = app.clone();
                let job = job.clone();
                tokio::spawn(async move {
                    let result = service
                        .uploads
                        .run(
                            app,
                            job.clone(),
                            cancel.clone(),
                            service.upload_global.clone(),
                            limit,
                        )
                        .await;
                    if let Err(error) = result {
                        if let Ok(mut current) = service.uploads.get(&job.id) {
                            if current.status != Status::Completed {
                                current.status =
                                    if cancel.is_cancelled() && error.code != "UPLOAD_UNKNOWN" {
                                        Status::Paused
                                    } else {
                                        Status::Failed
                                    };
                                current.error_code = Some(error.code.into());
                                let _ = service.uploads.save(&current);
                            }
                        }
                    }
                    service.jobs.lock().unwrap().remove(&job.id);
                    finished.cancel();
                    service.changed();
                    let again = service.clone();
                    tokio::spawn(Service::schedule_again(again));
                });
            }
        }
        self.changed();
        Ok(())
    }
    fn schedule_again(service: Arc<Self>) -> Pin<Box<dyn Future<Output = ()> + Send>> {
        Box::pin(async move {
            let _ = service.kick().await;
        })
    }
    fn changed(self: &Arc<Self>) {
        self.refresh_system();
        if let Some(app) = &self.app {
            if let Ok(sequence) = self.downloads.sequence() {
                let _ = app.emit_to("main", "transfer:changed", sequence);
            }
        }
    }
    pub async fn command(
        self: &Arc<Self>,
        command: &str,
        ids: &[String],
        all: bool,
    ) -> Result<bool, AppError> {
        if !matches!(command, "start" | "pause" | "remove" | "prioritize")
            || ids.len() > 10000
            || all && !ids.is_empty()
            || !all && ids.is_empty()
        {
            return Err(error("TRANSFER_COMMAND", "传输任务操作无效"));
        }
        if matches!(command, "pause" | "remove") {
            self.cancel_shutdown();
        }
        // Serialize user commands; pausing waits for a durable worker checkpoint.
        let _control = self.control.lock().await;
        let tasks = self.downloads.list()?;
        let selected: Vec<_> = tasks
            .into_iter()
            .filter(|task| {
                if all {
                    task.status != Status::Completed && task.status != Status::Cancelled
                } else {
                    ids.contains(&task.id)
                }
            })
            .collect();
        if !all
            && (selected.len() != ids.len()
                || ids.iter().collect::<std::collections::HashSet<_>>().len() != ids.len())
        {
            return Err(error("TRANSFER_NOT_FOUND", "部分任务已移除，请刷新"));
        }
        for mut task in selected {
            if command != "prioritize" {
                let finished = {
                    let jobs = self.jobs.lock().unwrap();
                    jobs.get(&task.id).map(|job| {
                        job.cancel.cancel();
                        job.finished.clone()
                    })
                };
                if let Some(finished) = finished {
                    finished.cancelled().await;
                }
                task = self.downloads.get(&task.id)?;
            }
            match command {
                "start" if !matches!(task.status, Status::Completed | Status::Cancelled) => {
                    task.status = if task.status == Status::Committing {
                        Status::Committing
                    } else {
                        Status::Queued
                    };
                    task.error_code = None;
                }
                "pause"
                    if !matches!(
                        task.status,
                        Status::Completed | Status::Cancelled | Status::Committing
                    ) =>
                {
                    task.status = Status::Paused
                }
                "remove" => {
                    task.status = Status::Cancelled;
                    self.downloads.save(&task)?;
                    self.downloads.forget(&task.id)?;
                    continue;
                }
                "prioritize" if !self.jobs.lock().unwrap().contains_key(&task.id) => {
                    task.priority = std::time::SystemTime::now()
                        .duration_since(std::time::UNIX_EPOCH)
                        .unwrap_or_default()
                        .as_millis() as i64;
                }
                _ => {}
            }
            self.downloads.save(&task)?;
        }
        drop(_control);
        self.kick().await?;
        Ok(true)
    }
    pub fn cancel_shutdown(&self) {
        if let Some(app) = &self.app {
            let _ = app.emit_to("main", "transfer:shutdown-cancelled", ());
        }
        self.shutdown_blocked.store(true, Ordering::SeqCst);
        self.shutdown_at.store(0, Ordering::SeqCst);
        if let Some(token) = self.shutdown_token.lock().unwrap().take() {
            token.cancel();
        }
    }
    fn system_summary(&self) -> Result<SystemSummary, AppError> {
        let mut cached = self.system_summary.lock().unwrap();
        let db = self.downloads.database.lock().map_err(super::download::disk)?;
        let sequence = db
            .query_row(
                "SELECT CAST(value AS INTEGER) FROM transfer_meta WHERE key='sequence'",
                [],
                |row| row.get(0),
            )
            .map_err(super::download::disk)?;
        if let Some(summary) = *cached {
            if summary.sequence == sequence { return Ok(summary); }
        }
        let mut query = db.prepare("SELECT kind, json_extract(record,'$.status'), json_extract(record,'$.size'), json_extract(record,'$.offset') FROM transfer_tasks").map_err(super::download::disk)?;
        let rows = query.query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?, row.get::<_, u64>(2)?, row.get::<_, u64>(3)?))).map_err(super::download::disk)?;
        let (mut busy, mut total, mut offset, mut complete, mut count) = (false, 0u64, 0u64, true, 0usize);
        for row in rows {
            let (kind, status, size, received) = row.map_err(super::download::disk)?;
            if !matches!(kind.as_str(), "download" | "upload") || !matches!(status.as_str(), "queued" | "running" | "paused" | "failed" | "committing" | "completed" | "cancelled") {
                return Err(error("TRANSFER_SCHEMA", "任务类型或状态无效，未修改原记录"));
            }
            count += 1;
            busy |= matches!(status.as_str(), "queued" | "running") || kind == "download" && status == "committing";
            complete &= status == "completed";
            if !matches!(status.as_str(), "completed" | "cancelled") {
                total = total.checked_add(size).ok_or_else(|| error("TRANSFER_STORAGE", "传输统计超出范围"))?;
                offset = offset.checked_add(received).ok_or_else(|| error("TRANSFER_STORAGE", "传输统计超出范围"))?;
            }
        }
        complete &= count > 0;
        let summary = SystemSummary { sequence, busy, total, offset, complete };
        *cached = Some(summary);
        Ok(summary)
    }

    fn refresh_system(self: &Arc<Self>) {
        use tauri::Manager;
        let Some(app) = &self.app else { return };
        let _refresh = self.system_refresh.lock().unwrap();
        if self.exiting.load(Ordering::SeqCst) {
            return;
        }
        let Ok(SystemSummary { busy, total, offset, complete, .. }) = self.system_summary() else { return };
        // A terminal record can be visible before its worker has released the gateway.
        let busy = busy || !self.jobs.lock().unwrap().is_empty();
        let config = self.config.lock().unwrap().clone();
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.set_progress_bar(tauri::window::ProgressBarState {
                status: Some(if busy {
                    tauri::window::ProgressBarStatus::Normal
                } else {
                    tauri::window::ProgressBarStatus::None
                }),
                progress: Some(if total > 0 {
                    ((offset as f64 / total as f64) * 100.0).clamp(0.0, 100.0) as u64
                } else {
                    0
                }),
            });
        }
        {
            let mut awake = self.awake.lock().unwrap();
            if busy && config.prevent_sleep && !self.exiting.load(Ordering::SeqCst) {
                if awake.is_none() {
                    match super::system::Awake::start() {
                        Ok(guard) => *awake = Some(guard),
                        Err(error) => {
                            let _ = app.emit_to("main", "transfer:system-error", error);
                        }
                    }
                }
            } else {
                awake.take();
            }
        }
        let was_busy = self.was_busy.swap(busy, Ordering::SeqCst);
        if busy && !was_busy {
            self.cancel_shutdown();
            self.shutdown_blocked.store(false, Ordering::SeqCst);
        }
        if was_busy && !busy && complete && !self.shutdown_blocked.load(Ordering::SeqCst) {
            if config.notify {
                use tauri_plugin_notification::NotificationExt;
                if app
                    .notification()
                    .builder()
                    .title("BoxPlayer")
                    .body("传输任务已完成 · Transfers completed")
                    .show()
                    .is_err()
                {
                    let _ = app.emit_to(
                        "main",
                        "transfer:system-error",
                        error(
                            "TRANSFER_NOTIFICATION",
                            "无法显示系统通知，请检查系统通知设置",
                        ),
                    );
                }
            }
            if config.shutdown_when_finished && !self.exiting.load(Ordering::SeqCst) {
                let token = CancellationToken::new();
                self.shutdown_at.store(
                    std::time::SystemTime::now()
                        .duration_since(std::time::UNIX_EPOCH)
                        .unwrap_or_default()
                        .as_secs()
                        + 60,
                    Ordering::SeqCst,
                );
                *self.shutdown_token.lock().unwrap() = Some(token.clone());
                let service = self.clone();
                let app = app.clone();
                let _ = app.emit_to("main", "transfer:shutdown-pending", 60);
                tokio::spawn(async move {
                    tokio::select! {_=token.cancelled()=>{},_=tokio::time::sleep(std::time::Duration::from_secs(60))=>{service.shutdown_at.store(0,Ordering::SeqCst);let ready=service.snapshot().is_ok_and(|snapshot|snapshot.config.shutdown_when_finished&&(!snapshot.downloads.is_empty()||!snapshot.uploads.is_empty())&&snapshot.downloads.iter().all(|job|job.status==Status::Completed)&&snapshot.uploads.iter().all(|job|job.status==Status::Completed));if !ready||token.is_cancelled()||service.exiting.load(Ordering::SeqCst)||service.shutdown_blocked.load(Ordering::SeqCst){return}if let Err(error)=super::system::shutdown().await{let _=app.emit_to("main","transfer:system-error",error);}}}
                });
            }
        }
    }
    pub async fn cancel_account(self: &Arc<Self>, account: &str) -> Result<(), AppError> {
        let upload_ids = self
            .uploads
            .list()?
            .into_iter()
            .filter(|job| {
                job.account_id == account
                    && !matches!(job.status, Status::Completed | Status::Cancelled)
            })
            .map(|job| job.task_id)
            .collect::<Vec<_>>();
        if !upload_ids.is_empty() {
            self.upload_command("pause", -1, &upload_ids, false).await?;
        }
        let ids = self
            .downloads
            .list()?
            .into_iter()
            .filter(|task| {
                task.account_id == account
                    && !matches!(task.status, Status::Completed | Status::Cancelled)
            })
            .map(|task| task.id)
            .collect::<Vec<_>>();
        if !ids.is_empty() {
            self.command("pause", &ids, false).await?;
        }
        Ok(())
    }
    pub async fn upload_command(
        self: &Arc<Self>,
        command: &str,
        task_id: i64,
        ids: &[i64],
        all: bool,
    ) -> Result<bool, AppError> {
        if !matches!(command, "start" | "pause" | "clear" | "toggle")
            || ids.len() > 10000
            || all && !ids.is_empty()
            || !all
                && (ids.is_empty()
                    || ids.iter().collect::<std::collections::HashSet<_>>().len() != ids.len())
        {
            return Err(error("TRANSFER_COMMAND", "上传任务操作无效"));
        }
        if matches!(command, "pause" | "clear") {
            self.cancel_shutdown();
        }
        let _control = self.control.lock().await;
        let jobs = self.uploads.list()?;
        let requested_ids: std::collections::HashSet<i64> = ids.iter().copied().collect();
        let mut selected: Vec<_> = jobs
            .iter()
            .filter(|job| {
                if all {
                    (task_id <= 0 || job.group_id == task_id)
                        && !matches!(job.status, Status::Completed | Status::Cancelled)
                } else if task_id == 0 {
                    requested_ids.contains(&job.group_id)
                } else {
                    (task_id < 0 || job.group_id == task_id) && requested_ids.contains(&job.task_id)
                }
            })
            .cloned()
            .collect();
        let found_ids: std::collections::HashSet<i64> = selected.iter().map(|job| {
            if task_id == 0 { job.group_id } else { job.task_id }
        }).collect();
        if !all && !requested_ids.is_subset(&found_ids) {
            return Err(error("TRANSFER_NOT_FOUND", "部分上传任务已移除，请刷新"));
        }
        if command == "clear" {
            let mut selected_ids: std::collections::HashSet<_> =
                selected.iter().map(|job| job.id.clone()).collect();
            loop {
                let before = selected_ids.len();
                for job in &jobs {
                    if job
                        .parent_job
                        .as_ref()
                        .is_some_and(|parent| selected_ids.contains(parent))
                    {
                        selected_ids.insert(job.id.clone());
                    }
                }
                if selected_ids.len() == before {
                    break;
                }
            }
            selected = jobs
                .iter()
                .filter(|job| selected_ids.contains(&job.id))
                .cloned()
                .collect();
        }
        let command = if command == "toggle" {
            if selected
                .iter()
                .any(|job| matches!(job.status, Status::Queued | Status::Running))
            {
                "pause"
            } else {
                "start"
            }
        } else {
            command
        };
        if command == "start"
            && selected
                .iter()
                .any(|job| job.error_code.as_deref() == Some("UPLOAD_UNKNOWN"))
        {
            return Err(error(
                "UPLOAD_UNKNOWN",
                "有上传请求结果未确认，请先核对网盘",
            ));
        }
        if command == "start" {
            for job in &selected {
                if job.provider_id == "123" && job.has_state && job.status != Status::Completed {
                    let state = self.uploads.state(job)?;
                    let message = state["info"]["failedMessage"].as_str().unwrap_or("");
                    if super::upload::cloud123_completion_unconfirmed(&job.provider_id, message) {
                        return Err(error("UPLOAD_UNKNOWN", "123 上传完成结果未确认，请先检查网盘，未重复提交"));
                    }
                }
            }
        }
        for mut job in selected {
            let finished = {
                let active = self.jobs.lock().unwrap();
                active.get(&job.id).map(|active| {
                    active.cancel.cancel();
                    active.finished.clone()
                })
            };
            if let Some(finished) = finished {
                finished.cancelled().await;
            }
            job = self.uploads.get(&job.id)?;
            match command {
                "clear" => {
                    job.status = Status::Cancelled;
                    self.uploads.save(&job)?;
                    self.uploads.forget(&job.id)?;
                }
                "start" if !matches!(job.status, Status::Completed | Status::Cancelled) => {
                    self.uploads.restart_expired(&mut job)?;
                    job.status = Status::Queued;
                    self.uploads.save(&job)?;
                }
                "pause" if !matches!(job.status, Status::Completed | Status::Cancelled | Status::Failed) => {
                    job.status = Status::Paused;
                    self.uploads.save(&job)?;
                }
                _ => {}
            }
        }
        drop(_control);
        self.kick().await?;
        Ok(true)
    }
    pub async fn shutdown(&self) {
        self.exiting.store(true, Ordering::SeqCst);
        {
            let _refresh = self.system_refresh.lock().unwrap();
            self.cancel_shutdown();
            self.awake.lock().unwrap().take();
        }
        let _control = self.control.lock().await;
        let finished: Vec<_> = self
            .jobs
            .lock()
            .unwrap()
            .values()
            .map(|job| {
                job.cancel.cancel();
                job.finished.clone()
            })
            .collect();
        for done in finished {
            done.cancelled().await;
        }
    }
}

fn browser_window(window: &tauri::Window) -> Result<(), AppError> {
    if !matches!(window.label(),"main"|"sources") {
        return Err(error("TRANSFER_WINDOW", "只能在文件浏览窗口操作传输任务"));
    }
    Ok(())
}
fn task_window_label(label:&str)->Result<(),AppError>{
 if !matches!(label,"main"|"sources"){return Err(error("TRANSFER_WINDOW","只能在主窗口或传输窗口操作传输任务"))}Ok(())
}
fn task_window(window:&tauri::Window)->Result<(),AppError>{task_window_label(window.label())}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct DownloadInput {
    account_id: String,
    files: Vec<DownloadFile>,
    destination: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct DownloadFile {
    id: String,
    path: Vec<String>,
    size: u64,
    #[serde(default)]
    is_directory: bool,
}
#[tauri::command]
pub(crate) fn transfer_snapshot(
    window: tauri::Window,
    state: tauri::State<'_, crate::commands::Backend>,
) -> Result<Snapshot, AppError> {
    task_window(&window)?;
    state.transfers.snapshot()
}
#[tauri::command]
pub(crate) fn transfer_snapshot_if_changed(
    window: tauri::Window,
    state: tauri::State<'_, crate::commands::Backend>,
    sequence: u64,
    revision: u64,
    shutdown_at: Option<u64>,
) -> Result<Option<Snapshot>, AppError> {
    task_window(&window)?;
    let service = &state.transfers;
    let current_revision = service.config.lock().unwrap().revision;
    let current_shutdown = match service.shutdown_at.load(Ordering::SeqCst) {
        0 => None,
        value => Some(value),
    };
    if service.downloads.sequence()? == sequence && current_revision == revision && current_shutdown == shutdown_at {
        return Ok(None);
    }
    service.snapshot().map(Some)
}
#[tauri::command]
pub(crate) fn transfer_downloads_snapshot(
    window: tauri::Window,
    state: tauri::State<'_, crate::commands::Backend>,
) -> Result<Vec<Task>, AppError> {
    task_window(&window)?;
    state.transfers.downloads.list()
}
#[tauri::command]
pub(crate) async fn transfer_download_create(
    window: tauri::Window,
    state: tauri::State<'_, crate::commands::Backend>,
    input: DownloadInput,
) -> Result<Vec<String>, AppError> {
    browser_window(&window)?;
    if input.files.is_empty() || input.files.len() > 10000 {
        return Err(error("TRANSFER_LIMIT", "请选择最多一万个文件下载"));
    }
    let account = state
        .accounts
        .list()?
        .into_iter()
        .find(|account| account.id == input.account_id && account.provider_id != "boxplayer")
        .ok_or_else(|| error("ACCOUNT_MISSING", "下载来源账号不存在"))?;
    let destination = std::path::PathBuf::from(input.destination)
        .canonicalize()
        .map_err(|_| error("TRANSFER_DESTINATION", "下载目录不存在"))?;
    if !state.transfers.destination_allowed(&destination) {
        return Err(error(
            "TRANSFER_DESTINATION",
            "请通过文件选择窗口重新选择下载目录",
        ));
    }
    if !destination.is_dir() {
        return Err(error("TRANSFER_DESTINATION", "下载目标不是文件夹"));
    }
    let mut paths = std::collections::HashSet::new();
    let mut plan = Vec::new();
    for file in input.files {
        if file.id.is_empty()
            || file.id.len() > 8192
            || file.path.is_empty()
            || file.path.len() > 100
            || file.path.iter().any(|name| {
                name.is_empty()
                    || name == "."
                    || name == ".."
                    || name.len() > 255
                    || name.contains(['/', '\\'])
                    || name.chars().any(char::is_control)
            })
        {
            return Err(error("TRANSFER_INVALID", "下载文件名或路径无效"));
        }
        let target = file
            .path
            .iter()
            .fold(destination.clone(), |path, name| path.join(name));
        if !paths.insert(target.clone()) {
            return Err(error("TRANSFER_CONFLICT", "本次下载有重名目标，请分别下载"));
        }
        if target.symlink_metadata().is_ok() {
            return Err(error(
                "TRANSFER_CONFLICT",
                "下载目标已存在，请选择其他名称或目录",
            ));
        }
        plan.push((file, target));
    }
    let mut accepted = Vec::new();
    for (file, target) in plan {
        let result = (|| {
            let parent = target.parent().unwrap();
            let relative = parent
                .strip_prefix(&destination)
                .map_err(|_| error("TRANSFER_DESTINATION", "下载目录无效"))?;
            let mut current = destination.clone();
            for component in relative.components() {
                current.push(component);
                match current.symlink_metadata() {
                    Ok(meta) if meta.is_dir() && !meta.file_type().is_symlink() => {}
                    Ok(_) => {
                        return Err(error(
                            "TRANSFER_DESTINATION",
                            "下载路径包含符号链接或非目录项目",
                        ))
                    }
                    Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                        std::fs::create_dir(&current).map_err(AppError::io)?
                    }
                    Err(error) => return Err(AppError::io(error)),
                }
            }
            if !parent
                .canonicalize()
                .map_err(AppError::io)?
                .starts_with(&destination)
            {
                return Err(error("TRANSFER_DESTINATION", "下载路径越过所选目录"));
            }
            state
                .transfers
                .downloads
                .enqueue(
                    &input.account_id,
                    &input.account_id,
                    &file.id,
                    &target,
                    file.size,
                    None,
                )
                .and_then(|mut task| {
                    task.is_directory = file.is_directory;
                    task.account_identity = Some(super::account_identity(&account)?);
                    state.transfers.downloads.save(&task)?;
                    Ok(task)
                })
        })();
        match result {
            Ok(task) => accepted.push(task.id),
            Err(failure) => {
                for id in &accepted {
                    if let Ok(mut task) = state.transfers.downloads.get(id) {
                        task.status = Status::Cancelled;
                        let _ = state.transfers.downloads.save(&task);
                        let _ = state.transfers.downloads.forget(id);
                    }
                }
                return Err(failure);
            }
        }
    }
    state.transfers.kick().await?;
    Ok(accepted)
}
#[tauri::command]
pub(crate) async fn transfer_command(
    window: tauri::Window,
    state: tauri::State<'_, crate::commands::Backend>,
    command: String,
    ids: Vec<String>,
    all: bool,
) -> Result<bool, AppError> {
    task_window(&window)?;
    state.transfers.command(&command, &ids, all).await
}
#[tauri::command]
pub(crate) async fn transfer_configure(
    window: tauri::Window,
    state: tauri::State<'_, crate::commands::Backend>,
    config: Config,
) -> Result<Config, AppError> {
    if !matches!(window.label(), "main" | "settings") {
        return Err(error("TRANSFER_WINDOW", "无法修改传输设置"));
    }
    state.transfers.configure(config).await
}
#[tauri::command]
pub(crate) fn transfer_open(
    app: tauri::AppHandle,
    window: tauri::Window,
    state: tauri::State<'_, crate::commands::Backend>,
    id: String,
    directory: bool,
) -> Result<bool, AppError> {
    task_window(&window)?;
    let task = state.transfers.downloads.get(&id)?;
    if task.status != Status::Completed
        || !(if task.is_directory {
            task.destination.is_dir()
        } else {
            task.destination.is_file()
        })
    {
        return Err(error("TRANSFER_NOT_FOUND", "已下载文件不存在"));
    }
    use tauri_plugin_opener::OpenerExt;
    if directory {
        app.opener()
            .reveal_item_in_dir(&task.destination)
            .map_err(|_| error("TRANSFER_OPEN", "无法显示下载位置"))?;
    } else {
        app.opener()
            .open_path(task.destination.to_string_lossy(), None::<&str>)
            .map_err(|_| error("TRANSFER_OPEN", "无法打开已下载文件"))?;
    }
    Ok(true)
}
#[tauri::command]
pub(crate) fn transfer_remove_completed(
    window: tauri::Window,
    state: tauri::State<'_, crate::commands::Backend>,
    id: String,
    remove_files: bool,
) -> Result<bool, AppError> {
    task_window(&window)?;
    remove_completed_record(&state.transfers.downloads, &id, remove_files)
}

fn remove_completed_record(downloads: &Downloads, id: &str, remove_files: bool) -> Result<bool, AppError> {
    let task = downloads.get(id)?;
    if task.status != Status::Completed {
        return Err(error("TRANSFER_STATE", "下载尚未完成"));
    }
    let mut file_removed = false;
    // Original UI supplies its existing per-operation confirmation. Refuse to delete a replaced file.
    if remove_files && task.destination.exists() && task.is_directory {
        let metadata = task.destination.symlink_metadata().map_err(AppError::io)?;
        if metadata.file_type().is_symlink()
            || task.local_identity.as_deref() != Some(&super::download::path_identity(&metadata))
        {
            return Err(error("TRANSFER_CHANGED", "下载文件夹已变化，未删除"));
        }
        std::fs::remove_dir(&task.destination).map_err(AppError::io)?;
        file_removed = true;
    } else if remove_files && task.destination.exists() {
        use sha2::{Digest, Sha256};
        use std::io::Read;
        let mut file = std::fs::File::open(&task.destination).map_err(AppError::io)?;
        let mut hash = Sha256::new();
        let mut bytes = [0; 65536];
        loop {
            let length = file.read(&mut bytes).map_err(AppError::io)?;
            if length == 0 {
                break;
            }
            hash.update(&bytes[..length]);
        }
        if Some(format!("{:x}", hash.finalize())) != task.actual_sha256 {
            return Err(error("TRANSFER_CHANGED", "已下载文件已变化，未删除文件"));
        }
        std::fs::remove_file(&task.destination).map_err(AppError::io)?;
        file_removed = true;
    }
    downloads.forget(id).map_err(|cause| if file_removed {
        AppError::new("TRANSFER_FILE_REMOVED_RECORD_UNKNOWN",
            "本地文件已删除，但未确认下载记录是否已移除。请刷新后检查；若记录仍在，仅移除记录。", false)
    } else { cause })?;
    Ok(true)
}

#[tauri::command]
pub(crate) fn transfer_destination_allowed(
    window: tauri::Window,
    state: tauri::State<'_, crate::commands::Backend>,
    path: String,
) -> Result<bool, AppError> {
    browser_window(&window)?;
    Ok(state.transfers.destination_allowed(Path::new(&path)))
}

#[cfg(test)]
mod tests {
    #[test]
    fn task_window_scope_allows_the_native_task_window_without_opening_other_windows(){
      for label in ["main","sources"]{assert!(super::task_window_label(label).is_ok())}
      for label in ["settings","player","","transfer","transfers","sources-child"]{assert!(super::task_window_label(label).is_err())}
    }

    use super::*;
    use std::sync::atomic::AtomicUsize;
    #[test]
    fn failed_history_write_distinguishes_a_removed_file_from_an_untouched_one() {
        use sha2::{Digest, Sha256};
        let folder = tempfile::tempdir().unwrap();
        let dl = Downloads::open(&folder.path().join("state")).unwrap();
        let file = folder.path().join("clip");
        let mut task = dl.enqueue("qa", "qa", "a", &file, 3, None).unwrap();
        std::fs::write(&file, b"abc").unwrap();
        task.status = Status::Completed; task.offset = 3;
        task.actual_sha256 = Some(format!("{:x}", Sha256::digest(b"abc")));
        dl.save(&task).unwrap();
        dl.database.lock().unwrap().execute_batch("CREATE TRIGGER qa_keep BEFORE DELETE ON transfer_tasks BEGIN SELECT RAISE(ABORT,'qa'); END;").unwrap();
        assert_eq!(remove_completed_record(&dl,&task.id,false).unwrap_err().code, "TRANSFER_STORAGE");
        assert_eq!(std::fs::read(&file).unwrap(), b"abc");
        let failure = remove_completed_record(&dl,&task.id,true).unwrap_err();
        assert_eq!(failure.code, "TRANSFER_FILE_REMOVED_RECORD_UNKNOWN");
        assert!(!failure.retryable);
        assert!(!file.exists());
        assert!(dl.get(&task.id).is_ok());
        dl.database.lock().unwrap().execute_batch("DROP TRIGGER qa_keep").unwrap();
        // A replacement at the same path must survive a record-only recovery.
        std::fs::write(&file, b"replacement").unwrap();
        assert!(remove_completed_record(&dl,&task.id,false).unwrap());
        assert_eq!(std::fs::read(&file).unwrap(), b"replacement");
    }
    #[test]
    fn system_summary_refreshes_when_transfer_sequence_changes() {
        let directory = tempfile::tempdir().unwrap();
        let service = Service::open(&directory.path().join("state"),
            Arc::new(|_| Box::pin(async { Err(error("TEST", "unused")) })),
            Arc::new(|_| Box::pin(async {})), None).unwrap();
        let empty = service.system_summary().unwrap();
        assert!(!empty.busy && !empty.complete);
        let mut task = service.downloads.enqueue("account", "source", "file", &directory.path().join("file"), 6, None).unwrap();
        let queued = service.system_summary().unwrap();
        assert!(queued.busy && !queued.complete);
        assert_eq!(queued.total, 6);
        assert_ne!(queued.sequence, empty.sequence);
        task.status = Status::Paused;
        task.offset = 2;
        service.downloads.save(&task).unwrap();
        let paused = service.system_summary().unwrap();
        assert!(!paused.busy && !paused.complete);
        assert_eq!((paused.total, paused.offset), (6, 2));
        task.status = Status::Completed;
        task.offset = 6;
        service.downloads.save(&task).unwrap();
        let completed = service.system_summary().unwrap();
        assert!(!completed.busy && completed.complete);
        assert_ne!(completed.sequence, queued.sequence);
        assert_eq!(service.system_summary().unwrap().sequence, completed.sequence);
        task.status = Status::Cancelled;
        service.downloads.save(&task).unwrap();
        let cancelled = service.system_summary().unwrap();
        assert!(!cancelled.busy && !cancelled.complete);
        assert_eq!((cancelled.total, cancelled.offset), (0, 0));
    }
    #[tokio::test]
    async fn idle_scheduler_followup_preserves_countdown_until_explicit_cancel() {
        let directory = tempfile::tempdir().unwrap();
        let service = Service::open(
            &directory.path().join("state"),
            Arc::new(|_| Box::pin(std::future::pending())),
            Arc::new(|_| Box::pin(async {})),
            None,
        ).unwrap();
        let token = CancellationToken::new();
        *service.shutdown_token.lock().unwrap() = Some(token.clone());
        service.shutdown_at.store(60, Ordering::SeqCst);

        service.kick().await.unwrap();
        assert_eq!(service.snapshot().unwrap().shutdown_at, Some(60));
        assert!(!token.is_cancelled());

        service.cancel_shutdown();
        assert_eq!(service.snapshot().unwrap().shutdown_at, None);
        assert!(token.is_cancelled());
    }

    async fn wait(service: &Service, predicate: impl Fn(&Snapshot) -> bool) {
        for _ in 0..300 {
            if predicate(&service.snapshot().unwrap()) {
                return;
            }
            tokio::time::sleep(std::time::Duration::from_millis(5)).await;
        }
        panic!("scheduler did not reach expected state")
    }
    #[tokio::test]
    async fn owns_jobs_across_browser_lifetimes_and_enforces_concurrency() {
        let directory = tempfile::tempdir().unwrap();
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/", listener.local_addr().unwrap());
        let router = axum::Router::new().route(
            "/",
            axum::routing::get(|| async {
                axum::http::Response::builder()
                    .header("etag", "\"v1\"")
                    .body(axum::body::Body::from("abcdef"))
                    .unwrap()
            }),
        );
        let server = tokio::spawn(async { axum::serve(listener, router).await.unwrap() });
        let active = Arc::new(AtomicUsize::new(0));
        let peak = Arc::new(AtomicUsize::new(0));
        let count = active.clone();
        let maximum = peak.clone();
        let service = Service::open(
            &directory.path().join("state"),
            Arc::new(move |task| {
                let url = url.clone();
                let count = count.clone();
                let peak = maximum.clone();
                Box::pin(async move {
                    let now = count.fetch_add(1, Ordering::SeqCst) + 1;
                    peak.fetch_max(now, Ordering::SeqCst);
                    tokio::time::sleep(std::time::Duration::from_millis(40)).await;
                    count.fetch_sub(1, Ordering::SeqCst);
                    Ok(ResolvedMedia {
                        schema_version: 1,
                        source_id: task.source_id,
                        account_id: task.account_id,
                        file_id: task.file_id,
                        url,
                        headers: Default::default(),
                        expires_at: None,
                    })
                })
            }),
            Arc::new(|_| Box::pin(async {})),
            None,
        )
        .unwrap();
        let mut config = service.snapshot().unwrap().config;
        config.down_file_max = 2;
        service.configure(config).await.unwrap();
        for index in 0..5 {
            service
                .downloads
                .enqueue(
                    "account",
                    "source",
                    &format!("file{index}"),
                    &directory.path().join(format!("file{index}")),
                    6,
                    None,
                )
                .unwrap();
        }
        service.kick().await.unwrap();
        wait(&service, |snapshot| {
            snapshot
                .downloads
                .iter()
                .all(|task| task.status == Status::Completed)
        })
        .await;
        assert_eq!(peak.load(Ordering::SeqCst), 2);
        assert!(service.snapshot().unwrap().sequence >= 5);
        server.abort();
    }
    #[tokio::test]
    async fn pause_during_resolution_persists_without_resurrecting_or_hanging() {
        let directory = tempfile::tempdir().unwrap();
        let service = Service::open(
            &directory.path().join("state"),
            Arc::new(|_| Box::pin(std::future::pending())),
            Arc::new(|_| Box::pin(async {})),
            None,
        )
        .unwrap();
        let task = service
            .downloads
            .enqueue(
                "account",
                "source",
                "file",
                &directory.path().join("file"),
                6,
                None,
            )
            .unwrap();
        service.kick().await.unwrap();
        tokio::time::timeout(
            std::time::Duration::from_secs(2),
            service.command("pause", &[task.id.clone()], false),
        )
        .await
        .unwrap()
        .unwrap();
        assert_eq!(
            service.downloads.get(&task.id).unwrap().status,
            Status::Paused
        );
        assert!(service.jobs.lock().unwrap().is_empty());
        service
            .command("remove", &[task.id.clone()], false)
            .await
            .unwrap();
        assert!(service.downloads.get(&task.id).is_err());
    }
    #[tokio::test]
    async fn remove_waits_for_gateway_revocation_and_clears_partial_file() {
        use std::time::Duration;
        use tokio::sync::Notify;

        let directory = tempfile::tempdir().unwrap();
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/", listener.local_addr().unwrap());
        let request_started = Arc::new(Notify::new());
        let started = request_started.clone();
        let router = axum::Router::new().route(
            "/",
            axum::routing::get(move || async move {
                started.notify_one();
                std::future::pending::<axum::http::StatusCode>().await
            }),
        );
        let upstream = tokio::spawn(async { axum::serve(listener, router).await.unwrap() });
        let gateway = crate::gateway::Gateway::new(Arc::new(|media| Box::pin(async move {
            Ok(media)
        }))).unwrap();
        let resolver = gateway.clone();
        let revoker = gateway.clone();
        let release_started = Arc::new(Notify::new());
        let allow_release = Arc::new(Notify::new());
        let started = release_started.clone();
        let allow = allow_release.clone();
        let service = Service::open(
            &directory.path().join("state"),
            Arc::new(move |task| {
                let gateway = resolver.clone();
                let url = url.clone();
                Box::pin(async move {
                    let mut media = ResolvedMedia {
                        schema_version: 1,
                        source_id: task.source_id,
                        account_id: task.account_id,
                        file_id: task.file_id,
                        url,
                        headers: Default::default(),
                        expires_at: None,
                    };
                    media.url = gateway.register(media.clone()).await?;
                    Ok(media)
                })
            }),
            Arc::new(move |url| {
                let gateway = revoker.clone();
                let started = started.clone();
                let allow = allow.clone();
                Box::pin(async move {
                    started.notify_one();
                    allow.notified().await;
                    gateway.revoke(&url).await;
                })
            }),
            None,
        ).unwrap();
        let task = service.downloads.enqueue(
            "account", "source", "file", &directory.path().join("output"), 6, None,
        ).unwrap();
        service.kick().await.unwrap();
        tokio::time::timeout(Duration::from_secs(5), request_started.notified())
            .await.unwrap();

        let ids = [task.id.clone()];
        let removal = service.command("remove", &ids, false);
        tokio::pin!(removal);
        tokio::select! {
            result = &mut removal => panic!("remove returned before revocation: {result:?}"),
            result = tokio::time::timeout(Duration::from_secs(5), release_started.notified()) => {
                result.unwrap();
            }
        }
        assert_eq!(gateway.test_resource_count().await, 1);
        assert!(service.downloads.part(&task.id).exists());
        assert!(service.jobs.lock().unwrap().contains_key(&task.id));

        allow_release.notify_one();
        tokio::time::timeout(Duration::from_secs(5), removal).await.unwrap().unwrap();
        assert_eq!(gateway.test_resource_count().await, 0);
        assert!(!service.downloads.part(&task.id).exists());
        assert!(!task.destination.exists());
        assert!(service.downloads.list().unwrap().is_empty());
        assert!(service.jobs.lock().unwrap().is_empty());
        assert!(!service.system_summary().unwrap().busy);
        service.shutdown().await;
        upstream.abort();
        let _ = upstream.await;
    }

    #[tokio::test]
    async fn config_revisions_and_destination_grants_are_enforced() {
        let directory = tempfile::tempdir().unwrap();
        let service = Service::open(
            &directory.path().join("state"),
            Arc::new(|_| Box::pin(std::future::pending())),
            Arc::new(|_| Box::pin(async {})),
            None,
        )
        .unwrap();
        assert!(!service.destination_allowed(directory.path()));
        service.grant_destination(directory.path().into());
        assert!(service.destination_allowed(directory.path()));
        let original = service.snapshot().unwrap().config;
        let mut next = original.clone();
        next.down_file_max = 1;
        assert_eq!(service.configure(next).await.unwrap().revision, 1);
        assert!(service.configure(original).await.is_err());
        let mut invalid = service.snapshot().unwrap().config;
        invalid.down_file_max = 0;
        assert!(service.configure(invalid).await.is_err());
        service.shutdown().await;
    }
    #[tokio::test]
    async fn clearing_upload_directory_removes_descendants_and_rejects_stale_ids() {
        let directory = tempfile::tempdir().unwrap();
        let service = Service::open(
            &directory.path().join("state"),
            Arc::new(|_| Box::pin(std::future::pending())),
            Arc::new(|_| Box::pin(async {})),
            None,
        )
        .unwrap();
        let source = directory.path().join("folder");
        std::fs::create_dir(&source).unwrap();
        std::fs::write(source.join("child"), b"abc").unwrap();
        service.uploads.grant(source.clone());
        let account = crate::accounts::Account {
            id: "account".into(),
            provider_id: "google".into(),
            name: "fixture".into(),
            base_url: String::new(),
            auth_origins: vec![],
            user_id: "subject".into(),
            device_id: String::new(),
        };
        let jobs = service
            .uploads
            .create(&account, "root", vec![source.clone()], "refuse")
            .unwrap();
        let root = jobs[0].task_id;
        let mut child = jobs.iter().find(|job| job.task_id != root).unwrap().clone();
        child.status = Status::Failed;
        child.error_code = Some("UPLOAD_PROTOCOL".into());
        service.uploads.save(&child).unwrap();
        service.upload_command("pause", root, &[], true).await.unwrap();
        let after_pause = service.uploads.get(&child.id).unwrap();
        assert_eq!(after_pause.status, Status::Failed);
        assert_eq!(after_pause.error_code.as_deref(), Some("UPLOAD_PROTOCOL"));
        assert!(service
            .upload_command("clear", root, &[999], false)
            .await
            .is_err());
        assert!(service
            .upload_command("clear", 0, &[root, root], false)
            .await
            .is_err());
        assert_eq!(service.uploads.list().unwrap().len(), 2);
        service
            .upload_command("clear", root, &[root], false)
            .await
            .unwrap();
        assert!(service.uploads.list().unwrap().is_empty());
        assert_eq!(std::fs::read(source.join("child")).unwrap(), b"abc");
    }
}

#[tauri::command]
pub(crate) async fn transfer_upload_create(
    window: tauri::Window,
    state: tauri::State<'_, crate::commands::Backend>,
    account_id: String,
    parent: String,
    paths: Vec<String>,
    conflict: String,
) -> Result<Vec<String>, AppError> {
    browser_window(&window)?;
    let account = state
        .accounts
        .list()?
        .into_iter()
        .find(|account| account.id == account_id)
        .ok_or_else(|| error("ACCOUNT_MISSING", "上传来源账号已移除"))?;
    let jobs = state.transfers.uploads.create(
        &account,
        &parent,
        paths.into_iter().map(Into::into).collect(),
        &conflict,
    )?;
    state.transfers.kick().await?;
    Ok(jobs.into_iter().map(|job| job.id).collect())
}
#[tauri::command]
pub(crate) async fn transfer_upload_command(
    window: tauri::Window,
    state: tauri::State<'_, crate::commands::Backend>,
    command: String,
    task_id: i64,
    ids: Vec<i64>,
    all: bool,
) -> Result<bool, AppError> {
    task_window(&window)?;
    state
        .transfers
        .upload_command(&command, task_id, &ids, all)
        .await
}

#[tauri::command]
pub(crate) fn transfer_upload_open(
    app: tauri::AppHandle,
    window: tauri::Window,
    state: tauri::State<'_, crate::commands::Backend>,
    task_id: i64,
    target: String,
) -> Result<bool, AppError> {
    task_window(&window)?;
    let job = state
        .transfers
        .uploads
        .list()?
        .into_iter()
        .find(|job| job.task_id == task_id)
        .ok_or_else(|| error("TRANSFER_NOT_FOUND", "上传记录不存在"))?;
    if target == "pan" {
        if job.status != Status::Completed || job.file_id.is_empty() {
            return Err(error("TRANSFER_STATE", "上传记录尚未完成"));
        }
        app.emit_to("main","transfer:reveal-source",serde_json::json!({"accountId":job.account_id,"fileId":job.file_id,"parentId":job.parent_id,"isDirectory":job.is_directory,"name":job.name,"providerId":job.provider_id})).map_err(|_|error("TRANSFER_OPEN","无法打开上传来源"))?;
        return Ok(true);
    }
    if !matches!(target.as_str(), "file" | "dir") || !job.source.exists() {
        return Err(error("TRANSFER_NOT_FOUND", "上传的本机文件不存在"));
    }
    use tauri_plugin_opener::OpenerExt;
    if target == "dir" {
        app.opener()
            .reveal_item_in_dir(&job.source)
            .map_err(|_| error("TRANSFER_OPEN", "无法显示上传文件位置"))?;
    } else {
        app.opener()
            .open_path(job.source.to_string_lossy(), None::<&str>)
            .map_err(|_| error("TRANSFER_OPEN", "无法打开上传文件"))?;
    }
    Ok(true)
}

#[tauri::command]
pub(crate) fn transfer_config(
    window: tauri::Window,
    state: tauri::State<'_, crate::commands::Backend>,
) -> Result<Config, AppError> {
    if !matches!(window.label(), "main" | "settings") {
        return Err(error("TRANSFER_WINDOW", "无法读取传输设置"));
    }
    Ok(state.transfers.config.lock().unwrap().clone())
}
#[tauri::command]
pub(crate) fn transfer_cancel_shutdown(
    window: tauri::Window,
    state: tauri::State<'_, crate::commands::Backend>,
) -> Result<(), AppError> {
    if !matches!(window.label(), "main" | "settings") {
        return Err(error("TRANSFER_WINDOW", "无法取消关机"));
    }
    state.transfers.cancel_shutdown();
    Ok(())
}

#[tauri::command]
pub(crate) async fn transfer_zip_create(
    window: tauri::Window,
    state: tauri::State<'_, crate::commands::Backend>,
    account_id: String,
    destination: String,
    spec: super::zip::Spec,
) -> Result<Vec<String>, AppError> {
    browser_window(&window)?;
    let account = state
        .accounts
        .list()?
        .into_iter()
        .find(|account| account.id == account_id)
        .ok_or_else(|| error("ACCOUNT_MISSING", "来源账号已移除"))?;
    spec.validate(&account.provider_id)?;
    let directory = std::path::PathBuf::from(destination)
        .canonicalize()
        .map_err(AppError::io)?;
    if !state.transfers.destination_allowed(&directory) {
        return Err(error("TRANSFER_DESTINATION", "请重新选择下载目录"));
    }
    let mut task = state.transfers.downloads.enqueue(
        &account_id,
        &account_id,
        &format!("zip:{}", uuid::Uuid::new_v4()),
        &directory.join(&spec.name),
        0,
        None,
    )?;
    task.zip = Some(spec);
    task.size_known = false;
    task.account_identity = Some(super::account_identity(&account)?);
    state.transfers.downloads.save(&task)?;
    let id = task.id;
    state.transfers.kick().await?;
    Ok(vec![id])
}
