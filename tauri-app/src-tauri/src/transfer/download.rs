use crate::{gateway::ResolvedMedia, settings::AppError};
use futures_util::StreamExt;
use reqwest::header::{CONTENT_LENGTH, CONTENT_RANGE, ETAG, IF_RANGE, RANGE};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::HashSet,
    fs::{self, File, OpenOptions},
    io::{Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
    sync::{Arc, Mutex, OnceLock},
    time::Duration,
};
use tokio_util::sync::CancellationToken;

pub(super) fn failure(code: &'static str, message: &'static str) -> AppError {
    AppError::new(code, message, true)
}
pub(super) fn disk(_: impl std::fmt::Display) -> AppError {
    failure("TRANSFER_STORAGE", "无法读写传输任务或临时文件")
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Status {
    Queued,
    Running,
    Paused,
    Failed,
    Committing,
    Completed,
    Cancelled,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Task {
    pub id: String,
    pub account_id: String,
    pub source_id: String,
    pub file_id: String,
    pub destination: PathBuf,
    pub size: u64,
    #[serde(default = "known_size")]
    pub size_known: bool,
    #[serde(default)]
    pub is_directory: bool,
    #[serde(default)]
    pub local_identity: Option<String>,
    #[serde(default)]
    pub zip: Option<super::zip::Spec>,
    pub offset: u64,
    pub etag: Option<String>,
    pub expected_sha256: Option<String>,
    pub actual_sha256: Option<String>,
    pub status: Status,
    pub error_code: Option<String>,
    #[serde(default)]
    pub priority: i64,
    #[serde(default)]
    pub preferred_source_id: Option<String>,
    #[serde(default)]
    pub account_identity: Option<String>,
}

pub(super) fn path_identity(metadata: &std::fs::Metadata) -> String {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        format!("{}:{}", metadata.dev(), metadata.ino())
    }
    #[cfg(not(unix))]
    {
        format!("{:?}", metadata.created().ok())
    }
}
fn known_size() -> bool {
    true
}
static ACTIVE: OnceLock<Mutex<HashSet<PathBuf>>> = OnceLock::new();

pub(crate) struct Downloads {
    pub(super) database: Mutex<Connection>,
    spool: PathBuf,
}
impl Downloads {
    pub fn open(directory: &Path) -> Result<Self, AppError> {
        fs::create_dir_all(directory).map_err(disk)?;
        let database = Connection::open(directory.join("transfers.sqlite3")).map_err(disk)?;
        let schema: i64 = database
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .map_err(disk)?;
        if schema > 2 {
            return Err(failure(
                "TRANSFER_SCHEMA",
                "传输数据库来自较新版本，未修改原文件",
            ));
        }
        database.execute_batch("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS transfer_tasks (id TEXT PRIMARY KEY, record TEXT NOT NULL); CREATE TABLE IF NOT EXISTS transfer_chunks (task_id TEXT NOT NULL, part_index INTEGER NOT NULL, start_byte INTEGER NOT NULL, length INTEGER NOT NULL, done INTEGER NOT NULL, PRIMARY KEY(task_id,part_index)); CREATE TABLE IF NOT EXISTS transfer_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL); INSERT OR IGNORE INTO transfer_meta VALUES ('sequence','0'); PRAGMA user_version=1;").map_err(disk)?;
        let has_kind: i64 = database
            .query_row(
                "SELECT COUNT(*) FROM pragma_table_info('transfer_tasks') WHERE name='kind'",
                [],
                |row| row.get(0),
            )
            .map_err(disk)?;
        if has_kind == 0 {
            database.execute_batch("BEGIN IMMEDIATE; ALTER TABLE transfer_tasks ADD COLUMN kind TEXT NOT NULL DEFAULT 'download'; PRAGMA user_version=2; COMMIT;").map_err(disk)?;
        } else {
            database
                .pragma_update(None, "user_version", 2)
                .map_err(disk)?;
        }
        let spool = directory.join("download-parts");
        fs::create_dir_all(&spool).map_err(disk)?;
        let spool = spool.canonicalize().map_err(disk)?;
        let result = Self {
            database: Mutex::new(database),
            spool,
        };
        // Opening happens once during process initialization. Never restart jobs automatically.
        for mut task in result.list()? {
            if task.status == Status::Running {
                task.status = Status::Paused;
                result.save(&task)?;
            }
        }
        Ok(result)
    }
    pub fn enqueue(
        &self,
        account_id: &str,
        source_id: &str,
        file_id: &str,
        destination: &Path,
        size: u64,
        sha256: Option<String>,
    ) -> Result<Task, AppError> {
        self.enqueue_bound(
            account_id,
            source_id,
            file_id,
            destination,
            size,
            sha256,
            None,
        )
    }

    // The first durable/visible record must already carry relay's source identity;
    // saving it after enqueue lets a concurrent scheduler observe an unbound task.
    pub(crate) fn enqueue_bound(
        &self,
        account_id: &str,
        source_id: &str,
        file_id: &str,
        destination: &Path,
        size: u64,
        sha256: Option<String>,
        account_identity: Option<String>,
    ) -> Result<Task, AppError> {
        if [account_id, source_id, file_id]
            .iter()
            .any(|v| v.is_empty() || v.len() > 8192)
            || size > i64::MAX as u64
            || !destination.is_absolute()
            || destination.file_name().is_none()
            || sha256
                .as_ref()
                .is_some_and(|v| v.len() != 64 || !v.bytes().all(|b| b.is_ascii_hexdigit()))
        {
            return Err(failure(
                "TRANSFER_INVALID",
                "下载标识、目标、长度或校验值无效",
            ));
        }
        let parent = destination
            .parent()
            .ok_or_else(|| failure("TRANSFER_INVALID", "下载目录无效"))?
            .canonicalize()
            .map_err(disk)?;
        let destination = parent.join(destination.file_name().unwrap());
        if !parent.is_dir() || destination.symlink_metadata().is_ok() {
            return Err(failure(
                "TRANSFER_CONFLICT",
                "下载目标已存在，请选择其他名称",
            ));
        }
        let mut database = self.database.lock().map_err(disk)?;
        let transaction = database.transaction().map_err(disk)?;
        {
            let mut statement = transaction
                .prepare("SELECT record FROM transfer_tasks WHERE kind='download'")
                .map_err(disk)?;
            let rows = statement
                .query_map([], |row| row.get::<_, String>(0))
                .map_err(disk)?;
            for row in rows {
                let task: Task = serde_json::from_str(&row.map_err(disk)?).map_err(disk)?;
                if task.destination == destination
                    && !matches!(task.status, Status::Completed | Status::Cancelled)
                {
                    return Err(failure("TRANSFER_CONFLICT", "该目标已有下载任务"));
                }
            }
        }
        let task = Task {
            id: uuid::Uuid::new_v4().to_string(),
            account_id: account_id.into(),
            source_id: source_id.into(),
            file_id: file_id.into(),
            destination,
            size,
            size_known: true,
            zip: None,
            is_directory: false,
            local_identity: None,
            offset: 0,
            etag: None,
            expected_sha256: sha256.map(|v| v.to_ascii_lowercase()),
            actual_sha256: None,
            status: Status::Queued,
            error_code: None,
            priority: 0,
            preferred_source_id: None,
            account_identity,
        };
        transaction
            .execute(
                "INSERT INTO transfer_tasks (id,record) VALUES (?1,?2)",
                params![task.id, serde_json::to_string(&task).map_err(disk)?],
            )
            .map_err(disk)?;
        transaction
            .execute(
                "UPDATE transfer_meta SET value=CAST(value AS INTEGER)+1 WHERE key='sequence'",
                [],
            )
            .map_err(disk)?;
        transaction.commit().map_err(disk)?;
        Ok(task)
    }
    pub fn list(&self) -> Result<Vec<Task>, AppError> {
        let database = self.database.lock().map_err(disk)?;
        let mut query = database
            .prepare("SELECT record FROM transfer_tasks WHERE kind='download' ORDER BY rowid")
            .map_err(disk)?;
        let rows = query
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(disk)?;
        rows.map(|r| serde_json::from_str(&r.map_err(disk)?).map_err(disk))
            .collect()
    }
    pub fn get(&self, id: &str) -> Result<Task, AppError> {
        self.list()?
            .into_iter()
            .find(|t| t.id == id)
            .ok_or_else(|| failure("TRANSFER_NOT_FOUND", "下载任务不存在"))
    }
    pub(crate) fn save(&self, task: &Task) -> Result<(), AppError> {
        let mut db = self.database.lock().map_err(disk)?;
        let tx = db.transaction().map_err(disk)?;
        let changed = tx
            .execute(
                "UPDATE transfer_tasks SET record=?2 WHERE id=?1",
                params![task.id, serde_json::to_string(task).map_err(disk)?],
            )
            .map_err(disk)?;
        if changed != 1 {
            return Err(failure("TRANSFER_NOT_FOUND", "下载任务不存在"));
        }
        tx.execute(
            "UPDATE transfer_meta SET value=CAST(value AS INTEGER)+1 WHERE key='sequence'",
            [],
        )
        .map_err(disk)?;
        tx.commit().map_err(disk)?;
        Ok(())
    }
    pub(super) fn forget(&self, id: &str) -> Result<(), AppError> {
        let task = self.get(id)?;
        if !matches!(task.status, Status::Completed | Status::Cancelled) {
            return Err(failure("TRANSFER_STATE", "任务仍在运行"));
        }
        let mut db = self.database.lock().map_err(disk)?;
        let tx = db.transaction().map_err(disk)?;
        tx.execute("DELETE FROM transfer_tasks WHERE id=?1", [id])
            .map_err(disk)?;
        tx.execute("DELETE FROM transfer_chunks WHERE task_id=?1", [id])
            .map_err(disk)?;
        tx.execute(
            "UPDATE transfer_meta SET value=CAST(value AS INTEGER)+1 WHERE key='sequence'",
            [],
        )
        .map_err(disk)?;
        tx.commit().map_err(disk)?;
        let _ = fs::remove_file(self.part(id));
        Ok(())
    }
    pub(super) fn sequence(&self) -> Result<u64, AppError> {
        self.database
            .lock()
            .map_err(disk)?
            .query_row(
                "SELECT CAST(value AS INTEGER) FROM transfer_meta WHERE key='sequence'",
                [],
                |row| row.get(0),
            )
            .map_err(disk)
    }
    pub(super) fn part(&self, id: &str) -> PathBuf {
        self.spool.join(format!("{id}.part"))
    }

    /// One task lease per process; token controls pause. Cancellation never deletes output.
    /// The provider must resolve a fresh, native-only media identity before each run.
    pub async fn run(
        &self,
        id: &str,
        media: &ResolvedMedia,
        cancel: CancellationToken,
        bytes_per_second: Option<u64>,
    ) -> Result<Task, AppError> {
        self.run_limited(id, media, cancel, bytes_per_second, None)
            .await
    }
    pub(super) async fn run_limited(
        &self,
        id: &str,
        media: &ResolvedMedia,
        cancel: CancellationToken,
        bytes_per_second: Option<u64>,
        global: Option<Arc<super::limits::Limiter>>,
    ) -> Result<Task, AppError> {
        self.run_configured(id, media, cancel, bytes_per_second, global, 1)
            .await
    }
    pub(super) async fn run_configured(
        &self,
        id: &str,
        media: &ResolvedMedia,
        cancel: CancellationToken,
        bytes_per_second: Option<u64>,
        global: Option<Arc<super::limits::Limiter>>,
        threads: u32,
    ) -> Result<Task, AppError> {
        if bytes_per_second == Some(0) {
            return Err(failure("TRANSFER_INVALID", "下载限速必须大于零"));
        }
        self.run_controlled(
            id,
            media,
            cancel,
            Arc::new(super::limits::Limiter::new(bytes_per_second.unwrap_or(0))),
            global,
            threads,
        )
        .await
    }
    pub(super) async fn run_controlled(
        &self,
        id: &str,
        media: &ResolvedMedia,
        cancel: CancellationToken,
        limit: Arc<super::limits::Limiter>,
        global: Option<Arc<super::limits::Limiter>>,
        threads: u32,
    ) -> Result<Task, AppError> {
        // The existing single-instance shell owns the store. In-memory leases vanish on crash.
        let lease_path = self.spool.join(format!("{id}.lease"));
        // Validate ID against DB before using it in a filesystem path.
        let mut task = self.get(id)?;
        if task.id != id || uuid::Uuid::parse_str(id).is_err() {
            return Err(failure("TRANSFER_INVALID", "下载任务标识无效"));
        }
        if matches!(task.status, Status::Completed | Status::Cancelled) {
            return Err(failure("TRANSFER_STATE", "该下载任务已结束"));
        }
        if media.schema_version != 1
            || media.account_id != task.account_id
            || media.source_id != task.source_id
            || media.file_id != task.file_id
        {
            return Err(failure("TRANSFER_IDENTITY", "下载来源或账号已变化"));
        }
        if !ACTIVE
            .get_or_init(Default::default)
            .lock()
            .map_err(disk)?
            .insert(lease_path.clone())
        {
            return Err(failure("TRANSFER_BUSY", "下载任务正在运行"));
        }
        struct Lease(PathBuf);
        impl Drop for Lease {
            fn drop(&mut self) {
                if let Ok(mut active) = ACTIVE.get_or_init(Default::default).lock() {
                    active.remove(&self.0);
                }
            }
        }
        let _lease = Lease(lease_path);
        if task.status == Status::Committing {
            return self.commit(&mut task);
        }
        if task.is_directory {
            if cancel.is_cancelled() {
                return Err(failure("TRANSFER_PAUSED", "下载已暂停"));
            }
            fs::create_dir(&task.destination).map_err(disk)?;
            task.local_identity = Some(path_identity(
                &fs::symlink_metadata(&task.destination).map_err(disk)?,
            ));
            task.status = Status::Completed;
            self.save(&task)?;
            return Ok(task);
        }
        task.status = Status::Running;
        task.error_code = None;
        self.save(&task)?;
        let result = async {
            let has_segments = self.database.lock().map_err(disk)?
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM transfer_chunks WHERE task_id=?1)",
                    [&task.id],
                    |row| row.get::<_, bool>(0),
                )
                .map_err(disk)?;
            // A segmented offset counts bytes across disjoint ranges. Keep using
            // the manifest even when the new concurrency limit is one.
            let start_segmented =
                threads > 1 && task.size_known && task.size >= 1024 * 1024 && task.offset == 0;
            if has_segments || start_segmented {
                if super::segments::copy(
                    self,
                    &mut task,
                    media,
                    &cancel,
                    limit.clone(),
                    global.clone(),
                    threads,
                )
                .await?
                {
                    return self.verify(&mut task, &self.part(id));
                }
            }
            self.copy(&mut task, media, &cancel, limit, global).await
        }
        .await;
        match result {
            Ok(()) => self.commit(&mut task),
            Err(error) => {
                task.status = if cancel.is_cancelled() {
                    Status::Paused
                } else {
                    Status::Failed
                };
                task.error_code = if cancel.is_cancelled() {
                    None
                } else {
                    Some(error.code.to_owned())
                };
                self.save(&task)?;
                if cancel.is_cancelled() {
                    Ok(task)
                } else {
                    Err(error)
                }
            }
        }
    }
    async fn copy(
        &self,
        task: &mut Task,
        media: &ResolvedMedia,
        cancel: &CancellationToken,
        limit: Arc<super::limits::Limiter>,
        global: Option<Arc<super::limits::Limiter>>,
    ) -> Result<(), AppError> {
        let path = self.part(&task.id);
        if path
            .symlink_metadata()
            .is_ok_and(|m| !m.file_type().is_file())
        {
            return Err(failure("TRANSFER_STORAGE", "下载临时文件类型无效"));
        }
        let mut file = OpenOptions::new()
            .create(true)
            .truncate(false)
            .read(true)
            .write(true)
            .open(&path)
            .map_err(disk)?;
        let length = file.metadata().map_err(disk)?.len();
        // Bytes not durably checkpointed may exist after a crash; never trust them.
        if !task.size_known
            || length < task.offset
            || task.offset > task.size
            || task.etag.is_none()
        {
            task.offset = 0;
            task.etag = None;
        }
        file.set_len(task.offset).map_err(disk)?;
        file.seek(SeekFrom::Start(task.offset)).map_err(disk)?;
        self.save(task)?;
        if cancel.is_cancelled() {
            return Err(failure("TRANSFER_PAUSED", "下载已暂停"));
        }
        if task.size_known && task.offset == task.size {
            return self.verify(task, &path);
        }
        let response = open_http(
            media,
            (task.offset > 0).then(|| format!("bytes={}-", task.offset)),
            task.etag.as_deref(),
            cancel,
        )
        .await?;
        let status = response.status().as_u16();
        if matches!(status, 401 | 403) {
            return Err(failure(
                "TRANSFER_LINK_EXPIRED",
                "下载地址或授权已过期，需要重新取链",
            ));
        }
        let etag = response
            .headers()
            .get(ETAG)
            .and_then(|v| v.to_str().ok())
            .filter(|v| strong_etag(v))
            .map(str::to_owned);
        let remaining = if status == 206 {
            let (start, end, total) = parse_range(
                response
                    .headers()
                    .get(CONTENT_RANGE)
                    .and_then(|v| v.to_str().ok())
                    .unwrap_or(""),
            )?;
            if !task.size_known {
                task.size = total;
                task.size_known = true;
            }
            if start != task.offset
                || total != task.size
                || end != total.saturating_sub(1)
                || task.offset > 0 && etag != task.etag
            {
                return Err(failure("TRANSFER_RANGE", "下载分段或文件版本不一致"));
            }
            total - start
        } else if status == 200 {
            task.offset = 0;
            file.set_len(0).map_err(disk)?;
            file.seek(SeekFrom::Start(0)).map_err(disk)?;
            if !task.size_known {
                if let Some(length) = response.content_length() {
                    task.size = length;
                    task.size_known = true;
                }
            }
            task.size
        } else {
            return Err(failure("TRANSFER_HTTP", "下载服务返回异常状态"));
        };
        if response
            .headers()
            .get("content-encoding")
            .is_some_and(|v| v != "identity")
        {
            return Err(failure(
                "TRANSFER_ENCODING",
                "下载返回压缩内容，无法校验字节偏移",
            ));
        }
        if let Some(value) = response
            .headers()
            .get(CONTENT_LENGTH)
            .filter(|_| task.size_known)
        {
            if value.to_str().ok().and_then(|v| v.parse::<u64>().ok()) != Some(remaining) {
                return Err(failure("TRANSFER_LENGTH", "下载响应长度不一致"));
            }
        }
        task.etag = etag;
        self.save(task)?;
        let mut stream = response.bytes_stream();
        loop {
            let next = tokio::select! {_=cancel.cancelled()=>return Err(failure("TRANSFER_PAUSED","下载已暂停")),r=tokio::time::timeout(Duration::from_secs(30),stream.next())=>r.map_err(|_|failure("TRANSFER_TIMEOUT","下载读取超时"))?};
            let Some(chunk) = next else { break };
            let chunk = chunk.map_err(|_| failure("TRANSFER_NETWORK", "下载中断，可重试续传"))?;
            if task.size_known && chunk.len() as u64 > task.size - task.offset {
                return Err(failure("TRANSFER_LENGTH", "下载内容超过预期长度"));
            }
            if let Some(global) = &global {
                if !global.consume(chunk.len(), cancel).await {
                    return Err(failure("TRANSFER_PAUSED", "下载已暂停"));
                }
            }
            if !limit.consume(chunk.len(), cancel).await {
                return Err(failure("TRANSFER_PAUSED", "下载已暂停"));
            }
            file.write_all(&chunk).map_err(disk)?;
            file.sync_data().map_err(disk)?;
            task.offset += chunk.len() as u64;
            self.save(task)?;
        }
        if !task.size_known {
            task.size = task.offset;
            task.size_known = true;
            self.save(task)?;
        }
        if task.offset != task.size {
            return Err(failure("TRANSFER_LENGTH", "下载内容不完整，可重试续传"));
        }
        file.sync_all().map_err(disk)?;
        self.verify(task, &path)
    }
    fn verify(&self, task: &mut Task, path: &Path) -> Result<(), AppError> {
        let hash = sha256(path)?;
        if task
            .expected_sha256
            .as_ref()
            .is_some_and(|expected| expected != &hash)
        {
            task.offset = 0;
            task.etag = None;
            return Err(failure("TRANSFER_HASH", "下载校验失败，需要重新下载"));
        }
        task.actual_sha256 = Some(hash);
        task.status = Status::Committing;
        self.save(task)?;
        Ok(())
    }
    fn commit(&self, task: &mut Task) -> Result<Task, AppError> {
        if task.status != Status::Committing
            || task.offset != task.size
            || task.actual_sha256.is_none()
        {
            return Err(failure("TRANSFER_STATE", "下载尚未完成校验"));
        }
        let part = self.part(&task.id);
        if sha256(&part)? != *task.actual_sha256.as_ref().unwrap() {
            return Err(failure("TRANSFER_HASH", "下载临时文件校验失败"));
        }
        // Publish on the destination volume so external disks work too. persist_noclobber
        // refuses to overwrite files/symlinks. A crash leaves only a hidden temporary copy.
        let parent = task.destination.parent().unwrap();
        let mut staging = tempfile::Builder::new()
            .prefix(".boxplayer-download-")
            .tempfile_in(parent)
            .map_err(disk)?;
        let mut input = File::open(&part).map_err(disk)?;
        if std::io::copy(&mut input, &mut staging).map_err(disk)? != task.size {
            return Err(failure("TRANSFER_LENGTH", "下载发布长度不一致"));
        }
        staging.as_file().sync_all().map_err(disk)?;
        if sha256(staging.path())? != *task.actual_sha256.as_ref().unwrap() {
            return Err(failure("TRANSFER_HASH", "下载发布校验失败"));
        }
        match staging.persist_noclobber(&task.destination) {
            Ok(_) => {}
            Err(error) if error.error.kind() == std::io::ErrorKind::AlreadyExists => {
                if !task
                    .destination
                    .symlink_metadata()
                    .map_err(disk)?
                    .file_type()
                    .is_file()
                    || sha256(&task.destination)? != *task.actual_sha256.as_ref().unwrap()
                {
                    return Err(failure("TRANSFER_CONFLICT", "下载目标已存在，未覆盖文件"));
                }
            }
            Err(error) => return Err(disk(error.error)),
        }
        #[cfg(unix)]
        File::open(task.destination.parent().unwrap())
            .and_then(|directory| directory.sync_all())
            .map_err(disk)?;
        task.status = Status::Completed;
        task.error_code = None;
        self.save(task)?;
        // Keep the verified part as a recovery anchor until a later explicit cleanup operation.
        Ok(task.clone())
    }
}
pub(super) async fn open_http(
    media: &ResolvedMedia,
    range: Option<String>,
    validator: Option<&str>,
    cancel: &CancellationToken,
) -> Result<reqwest::Response, AppError> {
    let mut url =
        url::Url::parse(&media.url).map_err(|_| failure("TRANSFER_URL", "下载地址无效"))?;
    if !matches!(url.scheme(), "http" | "https")
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err(failure("TRANSFER_URL", "下载地址无效"));
    }
    let client = crate::network_proxy::builder()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(15))
        .build()
        .map_err(|_| failure("TRANSFER_NETWORK", "无法建立下载连接"))?;
    let mut credentials = true;
    let mut retain_provider_headers = true;
    let mut response = None;
    for hop in 0..6 {
        let mut request = client
            .get(url.clone())
            .header("Accept-Encoding", "identity");
        for (name, value) in &media.headers {
            if header_allowed_for_hop(name, credentials, retain_provider_headers) {
                request = request.header(name, value);
            }
        }
        if let Some(range) = &range {
            request = request.header(RANGE, range);
            if let Some(validator) = validator {
                request = request.header(IF_RANGE, validator);
            }
        }
        let next = tokio::select! {_ = cancel.cancelled()=>return Err(failure("TRANSFER_PAUSED","下载已暂停")),r=tokio::time::timeout(Duration::from_secs(30),request.send())=>r.map_err(|_|failure("TRANSFER_TIMEOUT","下载连接超时"))?.map_err(|_|failure("TRANSFER_NETWORK","下载连接失败"))?};
        if next.status().is_redirection() {
            let location = next
                .headers()
                .get("location")
                .and_then(|v| v.to_str().ok())
                .ok_or_else(|| failure("TRANSFER_REDIRECT", "下载跳转无效"))?;
            let target = url
                .join(location)
                .map_err(|_| failure("TRANSFER_REDIRECT", "下载跳转无效"))?;
            if !matches!(target.scheme(), "http" | "https")
                || !target.username().is_empty()
                || target.password().is_some()
                || url.scheme() == "https" && target.scheme() != "https"
            {
                return Err(failure("TRANSFER_REDIRECT", "下载跳转无效"));
            }
            if target.origin() != url.origin() {
                credentials = false;
                retain_provider_headers =
                    retain_provider_headers && is_trusted_cdn_redirect(&url, &target);
            }
            url = target;
            continue;
        }
        if matches!(next.status().as_u16(), 401 | 403) {
            log::warn!(
                "download response rejected: status={} redirects={} credentials_retained={} provider_headers_retained={}",
                next.status().as_u16(),
                hop,
                credentials,
                retain_provider_headers
            );
        }
        response = Some(next);
        break;
    }
    response.ok_or_else(|| failure("TRANSFER_REDIRECT", "下载跳转次数过多"))
}
fn host_matches_suffix(host: &str, suffix: &str) -> bool {
    let host = host.to_ascii_lowercase();
    host == suffix || host.ends_with(&format!(".{suffix}"))
}
pub(super) fn is_trusted_cdn_redirect(from: &url::Url, to: &url::Url) -> bool {
    let (Some(from_host), Some(to_host)) = (from.host_str(), to.host_str()) else {
        return false;
    };
    let from_baidu = host_matches_suffix(from_host, "baidu.com")
        || host_matches_suffix(from_host, "baidupcs.com");
    let to_baidu =
        host_matches_suffix(to_host, "baidupcs.com") || host_matches_suffix(to_host, "baidu.com");
    from_baidu && to_baidu
}
pub(super) fn header_allowed_for_hop(
    name: &str,
    same_origin: bool,
    retain_provider_headers: bool,
) -> bool {
    let lower = name.to_ascii_lowercase();
    if matches!(
        lower.as_str(),
        "range" | "if-range" | "accept-encoding" | "host" | "content-length"
    ) {
        return false;
    }
    if same_origin {
        return true;
    }
    retain_provider_headers && matches!(lower.as_str(), "user-agent" | "referer")
}
pub(super) fn strong_etag(value: &str) -> bool {
    value.len() >= 2
        && value.starts_with('"')
        && value.ends_with('"')
        && !value.chars().any(char::is_control)
}
pub(super) fn parse_range(value: &str) -> Result<(u64, u64, u64), AppError> {
    let invalid = || failure("TRANSFER_RANGE", "下载分段响应无效");
    let value = value.strip_prefix("bytes ").ok_or_else(invalid)?;
    let (range, total) = value.split_once('/').ok_or_else(invalid)?;
    let (start, end) = range.split_once('-').ok_or_else(invalid)?;
    let (start, end, total) = (
        start.parse::<u64>().map_err(|_| invalid())?,
        end.parse::<u64>().map_err(|_| invalid())?,
        total.parse::<u64>().map_err(|_| invalid())?,
    );
    if start > end || end >= total {
        return Err(invalid());
    }
    Ok((start, end, total))
}
fn sha256(path: &Path) -> Result<String, AppError> {
    let mut file = File::open(path).map_err(disk)?;
    let mut buffer = [0u8; 65536];
    let mut hash = Sha256::new();
    loop {
        let length = file.read(&mut buffer).map_err(disk)?;
        if length == 0 {
            break;
        }
        hash.update(&buffer[..length]);
    }
    Ok(format!("{:x}", hash.finalize()))
}

#[cfg(test)]
mod tests;
