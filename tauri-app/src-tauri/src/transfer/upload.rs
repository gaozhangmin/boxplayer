//! Upload records share the native task database. Session/protocol state is vault-only.
use super::{
    download::{disk, failure, Downloads, Status},
    limits::Limiter,
};
use crate::{
    accounts::{Account, Vault},
    gateway::{Headers, HttpRequest},
    settings::AppError,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::HashSet,
    io::{Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::UNIX_EPOCH,
};
use tauri::Manager;
use tokio_util::sync::CancellationToken;

#[derive(Clone)]
pub(crate) struct UploadFlow {
    pub global: Arc<Limiter>,
    pub task: Arc<Limiter>,
    pub cancel: CancellationToken,
    pub reject_redirects: bool,
}
impl UploadFlow {
    pub async fn consume(&self, bytes: usize) -> bool {
        self.global.consume(bytes, &self.cancel).await
            && self.task.consume(bytes, &self.cancel).await
    }
}
pub(crate) const PROVIDERS: &[&str] = &[
    "aliyun", "baidu", "123", "115", "quark", "139", "189", "guangya", "onedrive", "dropbox",
    "box", "google",
];
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Job {
    pub id: String,
    pub task_id: i64,
    pub group_id: i64,
    pub account_id: String,
    pub provider_id: String,
    pub parent_id: String,
    pub parent_job: Option<String>,
    pub source: PathBuf,
    #[serde(default)]
    pub source_identity: Option<String>,
    pub name: String,
    pub size: u64,
    pub modified: String,
    pub mtime: u64,
    pub is_directory: bool,
    pub conflict: String,
    pub status: Status,
    pub offset: u64,
    pub file_id: String,
    pub rapid: bool,
    pub error_code: Option<String>,
    pub account_identity: String,
    #[serde(default)]
    pub has_state: bool,
}
pub(crate) struct Uploads {
    pub(super) downloads: Arc<Downloads>,
    vault: Arc<dyn Vault>,
    grants: Mutex<HashSet<PathBuf>>,
}
impl Uploads {
    pub fn new(directory: &Path, downloads: Arc<Downloads>) -> Result<Arc<Self>, AppError> {
        let vault = Arc::new(crate::vault::SessionVault::new(Box::new(
            crate::vault::SystemVault::new(directory)?,
        )));
        Self::with_vault(downloads, vault)
    }
    fn with_vault(downloads: Arc<Downloads>, vault: Arc<dyn Vault>) -> Result<Arc<Self>, AppError> {
        let store = Arc::new(Self {
            downloads,
            vault,
            grants: Default::default(),
        });
        store.downloads.database.lock().map_err(disk)?.execute("CREATE TABLE IF NOT EXISTS transfer_state_gc(job TEXT NOT NULL,generation TEXT NOT NULL,count INTEGER NOT NULL,PRIMARY KEY(job,generation))",[]).map_err(disk)?;
        for mut job in store.list()? {
            if job.status == Status::Running {
                job.status = Status::Paused;
                store.save(&job)?;
            }
            if job.status != Status::Completed {
                let _ = store.clear_recoverable_unknown(&mut job);
            }
        }
        Ok(store)
    }
    pub fn grant(&self, path: PathBuf) {
        if let Ok(path) = path.canonicalize() {
            self.grants.lock().unwrap().insert(path);
        }
    }
    pub fn list(&self) -> Result<Vec<Job>, AppError> {
        let db = self.downloads.database.lock().map_err(disk)?;
        let mut query = db
            .prepare("SELECT record FROM transfer_tasks WHERE kind='upload' ORDER BY rowid")
            .map_err(disk)?;
        let rows = query
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(disk)?;
        rows.map(|row| serde_json::from_str(&row.map_err(disk)?).map_err(disk))
            .collect()
    }
    pub fn get(&self, id: &str) -> Result<Job, AppError> {
        use rusqlite::OptionalExtension;
        let db = self.downloads.database.lock().map_err(disk)?;
        let record: Option<String> = db.query_row(
            "SELECT record FROM transfer_tasks WHERE id=?1 AND kind='upload'",
            rusqlite::params![id],
            |row| row.get(0),
        ).optional().map_err(disk)?;
        let record = record.ok_or_else(|| failure("TRANSFER_NOT_FOUND", "上传任务不存在"))?;
        serde_json::from_str(&record).map_err(disk)
    }
    pub fn save(&self, job: &Job) -> Result<(), AppError> {
        let mut db = self.downloads.database.lock().map_err(disk)?;
        let tx = db.transaction().map_err(disk)?;
        if tx
            .execute(
                "UPDATE transfer_tasks SET record=?2 WHERE id=?1 AND kind='upload'",
                rusqlite::params![job.id, serde_json::to_string(job).map_err(disk)?],
            )
            .map_err(disk)?
            != 1
        {
            return Err(failure("TRANSFER_NOT_FOUND", "上传任务不存在"));
        }
        tx.execute(
            "UPDATE transfer_meta SET value=CAST(value AS INTEGER)+1 WHERE key='sequence'",
            [],
        )
        .map_err(disk)?;
        tx.commit().map_err(disk)?;
        Ok(())
    }
    pub fn forget(&self, id: &str) -> Result<(), AppError> {
        let job = self.get(id)?;
        if !matches!(job.status, Status::Completed | Status::Cancelled) {
            return Err(failure("TRANSFER_STATE", "上传任务尚未结束"));
        }
        self.remove_state(&job)?;
        let mut db = self.downloads.database.lock().map_err(disk)?;
        let tx = db.transaction().map_err(disk)?;
        tx.execute(
            "DELETE FROM transfer_tasks WHERE id=?1 AND kind='upload'",
            [id],
        )
        .map_err(disk)?;
        tx.execute(
            "UPDATE transfer_meta SET value=CAST(value AS INTEGER)+1 WHERE key='sequence'",
            [],
        )
        .map_err(disk)?;
        tx.commit().map_err(disk)?;
        Ok(())
    }
    fn cleanup_shards(&self, id: &str, keep: Option<&str>) -> Result<(), AppError> {
        let generations = {
            let db = self.downloads.database.lock().map_err(disk)?;
            let mut query = db
                .prepare("SELECT generation,count FROM transfer_state_gc WHERE job=?1")
                .map_err(disk)?;
            let rows = query
                .query_map([id], |row| {
                    Ok((row.get::<_, String>(0)?, row.get::<_, u64>(1)?))
                })
                .map_err(disk)?;
            rows.collect::<Result<Vec<_>, _>>().map_err(disk)?
        };
        for (generation, count) in generations {
            if Some(generation.as_str()) == keep {
                continue;
            }
            if uuid::Uuid::parse_str(&generation).is_err() || count > 256 {
                return Err(failure("UPLOAD_STATE", "上传状态索引无效"));
            }
            for index in 0..count {
                self.vault
                    .remove(&format!("upload-{id}-{generation}-{index}"))?;
            }
            self.downloads
                .database
                .lock()
                .map_err(disk)?
                .execute(
                    "DELETE FROM transfer_state_gc WHERE job=?1 AND generation=?2",
                    rusqlite::params![id, generation],
                )
                .map_err(disk)?;
        }
        Ok(())
    }
    fn remove_state(&self, job: &Job) -> Result<(), AppError> {
        let key = format!("upload-{}", job.id);
        let root = match self.vault.get(&key) {
            Ok(value) => Some(serde_json::from_str::<Value>(&value).map_err(disk)?),
            Err(error) => {
                if job.has_state {
                    return Err(error);
                }
                None
            }
        };
        if let Some(root) = root {
            if let (Some(generation), Some(count)) =
                (root["generation"].as_str(), root["chunks"].as_u64())
            {
                if uuid::Uuid::parse_str(generation).is_err() || count > 256 {
                    return Err(failure("UPLOAD_STATE", "上传状态索引无效"));
                }
                for index in 0..count {
                    self.vault.remove(&format!("{key}-{generation}-{index}"))?;
                }
            }
            self.vault.remove(&key)?;
        }
        self.cleanup_shards(&job.id, None)
    }
    pub fn create(
        &self,
        account: &Account,
        parent: &str,
        paths: Vec<PathBuf>,
        conflict: &str,
    ) -> Result<Vec<Job>, AppError> {
        if !PROVIDERS.contains(&account.provider_id.as_str())
            || !matches!(conflict, "refuse" | "overwrite" | "ignore" | "auto_rename")
            || paths.is_empty()
            || paths.len() > 10000
            || parent.len() > 8192
        {
            return Err(failure("UPLOAD_INVALID", "上传来源、目标或冲突选项无效"));
        }
        let normalized_parent = if account.provider_id == "189" && parent.starts_with('{') {
            let location: Value = serde_json::from_str(parent).map_err(disk)?;
            if location["families"].as_bool() == Some(true) {
                return Err(failure("UPLOAD_PARENT", "请选择实际天翼个人或家庭目录"));
            }
            let raw = location["fileId"]
                .as_str()
                .filter(|v| !v.is_empty())
                .ok_or_else(|| failure("UPLOAD_PARENT", "天翼目录标识无效"))?;
            if let Some(family) = location["familyId"].as_str() {
                format!(
                    "cloud189_family:{}:{}",
                    url::form_urlencoded::byte_serialize(family.as_bytes()).collect::<String>(),
                    url::form_urlencoded::byte_serialize(raw.as_bytes()).collect::<String>()
                )
            } else {
                raw.to_owned()
            }
        } else {
            parent.to_owned()
        };
        let parent = normalized_parent.as_str();
        let mut plan = Vec::<Job>::new();
        let mut visited = HashSet::new();
        for path in paths {
            if path
                .symlink_metadata()
                .map_err(disk)?
                .file_type()
                .is_symlink()
            {
                return Err(failure("UPLOAD_SOURCE", "不能上传符号链接"));
            }
            let path = path.canonicalize().map_err(disk)?;
            if !self.grants.lock().unwrap().contains(&path) {
                return Err(failure(
                    "UPLOAD_SOURCE",
                    "请通过原生文件选择窗口选择上传文件",
                ));
            }
            let mut queue = vec![(path, None, 0usize)];
            let root = uuid::Uuid::new_v4().to_string();
            let mut first = true;
            while let Some((path, parent_job, depth)) = queue.pop() {
                if plan.len() >= 10000 {
                    return Err(failure("UPLOAD_LIMIT", "单次上传最多包含 10000 个条目（包括文件夹），请分批选择"));
                }
                if depth > 100 {
                    return Err(failure("UPLOAD_LIMIT", "上传目录层级超过 100 层，请选择较浅的目录"));
                }
                if !visited.insert(path.clone()) {
                    return Err(failure("UPLOAD_LIMIT", "上传选择包含重复文件或文件夹，请移除重复项"));
                }
                let meta = path.symlink_metadata().map_err(disk)?;
                if meta.file_type().is_symlink() || !meta.is_file() && !meta.is_dir() {
                    return Err(failure("UPLOAD_SOURCE", "上传来源包含不支持的文件类型"));
                }
                let id = if first {
                    first = false;
                    root.clone()
                } else {
                    uuid::Uuid::new_v4().to_string()
                };
                let modified = meta
                    .modified()
                    .map_err(disk)?
                    .duration_since(UNIX_EPOCH)
                    .map_err(disk)?;
                let name = path
                    .file_name()
                    .and_then(|name| name.to_str())
                    .filter(|name| !name.is_empty())
                    .ok_or_else(|| failure("UPLOAD_SOURCE", "上传文件名称无效"))?
                    .to_owned();
                if meta.is_dir() {
                    let mut children = std::fs::read_dir(&path)
                        .map_err(disk)?
                        .map(|entry| entry.map(|entry| entry.path()))
                        .collect::<Result<Vec<_>, _>>()
                        .map_err(disk)?;
                    children.sort();
                    for child in children.into_iter().rev() {
                        queue.push((child, Some(id.clone()), depth + 1));
                    }
                }
                plan.push(Job {
                    id,
                    task_id: 0,
                    group_id: 0,
                    account_id: account.id.clone(),
                    provider_id: account.provider_id.clone(),
                    parent_id: parent.into(),
                    parent_job,
                    source_identity: Some(super::download::path_identity(&meta)),
                    source: path,
                    name,
                    size: if meta.is_file() { meta.len() } else { 0 },
                    modified: modified.as_nanos().to_string(),
                    mtime: modified.as_millis() as u64,
                    is_directory: meta.is_dir(),
                    conflict: conflict.into(),
                    status: Status::Queued,
                    offset: 0,
                    file_id: String::new(),
                    rapid: false,
                    error_code: None,
                    has_state: false,
                    account_identity: super::account_identity(account)?,
                });
            }
        }
        let mut db = self.downloads.database.lock().map_err(disk)?;
        let tx = db.transaction().map_err(disk)?;
        tx.execute("INSERT OR IGNORE INTO transfer_meta(key,value) SELECT 'upload-sequence',COALESCE(MAX(rowid),0) FROM transfer_tasks",[]).map_err(disk)?;
        let mut group = 0;
        for job in &mut plan {
            tx.execute(
                "INSERT INTO transfer_tasks(id,record,kind) VALUES (?1,'{}','upload')",
                [&job.id],
            )
            .map_err(disk)?;
            job.task_id = tx.query_row("UPDATE transfer_meta SET value=CAST(value AS INTEGER)+1 WHERE key='upload-sequence' RETURNING CAST(value AS INTEGER)",[],|row|row.get(0)).map_err(disk)?;
            if job.task_id > 9_007_199_254_740_991 {
                return Err(failure("UPLOAD_LIMIT", "上传任务编号超过安全范围"));
            }
            if job.parent_job.is_none() {
                group = job.task_id;
            }
            job.group_id = group;
            tx.execute(
                "UPDATE transfer_tasks SET record=?2 WHERE id=?1",
                rusqlite::params![job.id, serde_json::to_string(job).map_err(disk)?],
            )
            .map_err(disk)?;
        }
        tx.execute(
            "UPDATE transfer_meta SET value=CAST(value AS INTEGER)+1 WHERE key='sequence'",
            [],
        )
        .map_err(disk)?;
        tx.commit().map_err(disk)?;
        Ok(plan)
    }
    fn validate_source(&self, job: &Job) -> Result<(), AppError> {
        if job.is_directory {
            let meta = job.source.symlink_metadata().map_err(disk)?;
            if !meta.is_dir()
                || meta.file_type().is_symlink()
                || job
                    .source_identity
                    .as_ref()
                    .is_some_and(|identity| identity != &super::download::path_identity(&meta))
            {
                return Err(failure("UPLOAD_SOURCE_CHANGED", "上传文件夹已变化"));
            }
            Ok(())
        } else {
            self.validate_file(job).map(|_| ())
        }
    }
    fn validate_file(&self, job: &Job) -> Result<std::fs::File, AppError> {
        let meta = job.source.symlink_metadata().map_err(disk)?;
        let modified = meta
            .modified()
            .map_err(disk)?
            .duration_since(UNIX_EPOCH)
            .map_err(disk)?
            .as_nanos()
            .to_string();
        if !meta.is_file()
            || meta.file_type().is_symlink()
            || meta.len() != job.size
            || modified != job.modified
        {
            return Err(failure(
                "UPLOAD_SOURCE_CHANGED",
                "上传文件已变化，未继续旧会话",
            ));
        }
        let mut options = std::fs::OpenOptions::new();
        options.read(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.custom_flags(libc::O_NOFOLLOW);
        }
        let file = options.open(&job.source).map_err(disk)?;
        let opened = file.metadata().map_err(disk)?;
        if super::download::path_identity(&opened) != super::download::path_identity(&meta)
            || job
                .source_identity
                .as_ref()
                .is_some_and(|identity| identity != &super::download::path_identity(&opened))
        {
            return Err(failure("UPLOAD_SOURCE_CHANGED", "上传来源文件已被替换"));
        }
        Ok(file)
    }
    pub(super) fn state(&self, job: &Job) -> Result<Value, AppError> {
        let value = match self.vault.get(&format!("upload-{}", job.id)) {
            Ok(value) => value,
            Err(error) => {
                return if job.has_state
                    || job.offset > 0
                    || job.error_code.as_deref() == Some("UPLOAD_UNKNOWN")
                {
                    Err(error)
                } else {
                    Ok(json!({}))
                }
            }
        };
        let root: Value = serde_json::from_str(&value).map_err(disk)?;
        if let Some(count) = root["chunks"].as_u64() {
            let generation = root["generation"]
                .as_str()
                .filter(|s| uuid::Uuid::parse_str(s).is_ok())
                .ok_or_else(|| failure("UPLOAD_STATE", "上传状态索引无效"))?;
            if count > 256 {
                return Err(failure("UPLOAD_STATE", "上传状态超出限制"));
            }
            let mut bytes = Vec::new();
            for index in 0..count {
                let chunk = self
                    .vault
                    .get(&format!("upload-{}-{generation}-{index}", job.id))?;
                bytes.extend(STANDARD.decode(chunk).map_err(disk)?);
            }
            use sha2::Digest;
            if root["sha256"].as_str() != Some(&format!("{:x}", sha2::Sha256::digest(&bytes))) {
                return Err(failure("UPLOAD_STATE", "上传状态校验失败"));
            }
            return serde_json::from_slice(&bytes).map_err(disk);
        }
        Ok(root)
    }
    fn write_state(&self, job: &mut Job, value: &Value) -> Result<(), AppError> {
        use sha2::Digest;
        let bytes = serde_json::to_vec(value).map_err(disk)?;
        if bytes.len() > 64 * 1024 * 1024 {
            return Err(failure("UPLOAD_LIMIT", "上传状态过大"));
        }
        let key = format!("upload-{}", job.id);
        let previous = self
            .vault
            .get(&key)
            .ok()
            .and_then(|v| serde_json::from_str::<Value>(&v).ok());
        let generation = uuid::Uuid::new_v4().to_string();
        let chunks = bytes.chunks(256 * 1024).collect::<Vec<_>>();
        self.cleanup_shards(
            &job.id,
            previous
                .as_ref()
                .and_then(|root| root["generation"].as_str()),
        )?;
        // Older roots may predate the GC journal. Register them before swapping
        // the root so the single cleanup pass below also reclaims legacy shards.
        if let Some((old, count)) = previous.as_ref().and_then(|root| {
            Some((root["generation"].as_str()?, root["chunks"].as_u64()?))
        }) {
            if count <= 256 && uuid::Uuid::parse_str(old).is_ok() {
                self.downloads.database.lock().map_err(disk)?.execute(
                    "INSERT OR IGNORE INTO transfer_state_gc(job,generation,count) VALUES (?1,?2,?3)",
                    rusqlite::params![job.id, old, count],
                ).map_err(disk)?;
            }
        }
        self.downloads
            .database
            .lock()
            .map_err(disk)?
            .execute(
                "INSERT INTO transfer_state_gc(job,generation,count) VALUES (?1,?2,?3)",
                rusqlite::params![job.id, generation, chunks.len() as u64],
            )
            .map_err(disk)?;
        job.has_state = true;
        self.save(job)?;
        let mut written = Vec::new();
        for (index, chunk) in chunks.iter().enumerate() {
            let name = format!("{key}-{generation}-{index}");
            match self.vault.put(&name, &STANDARD.encode(chunk)) {
                Ok(()) => written.push(name),
                Err(error) => {
                    for name in written {
                        let _ = self.vault.remove(&name);
                    }
                    return Err(error);
                }
            }
        }
        let root = json!({"chunks":chunks.len(),"generation":generation,"sha256":format!("{:x}",sha2::Sha256::digest(&bytes))});
        if let Err(error) = self.vault.put(&key, &root.to_string()) {
            for name in written {
                let _ = self.vault.remove(&name);
            }
            return Err(error);
        }
        self.cleanup_shards(&job.id, Some(&generation))?;
        Ok(())
    }
    fn checkpoint(&self, job: &mut Job, value: Value) -> Result<(), AppError> {
        let mut state = self.state(job)?;
        if !state.is_object() {
            state = json!({})
        }
        let unchanged = job.has_state && state["info"] == value["info"] && state["file"] == value["file"];
        if !unchanged {
            state["info"] = value["info"].clone();
            state["file"] = value["file"].clone();
            self.write_state(job, &state)?;
        }
        job.offset = value["info"]["uploadSize"]
            .as_u64()
            .unwrap_or(job.offset)
            .min(job.size);
        self.save(job)
    }
    fn request_key(method: &str, url: &str, headers: &Headers, body: Option<&[u8]>) -> String {
        use sha2::Digest;
        let mut hash = sha2::Sha256::new();
        hash.update(method.as_bytes());
        let mut parsed = url::Url::parse(url).unwrap();
        let mut query = parsed
            .query_pairs()
            .filter(|(key, _)| {
                !matches!(
                    key.as_ref(),
                    "access_token" | "rand" | "_" | "timestamp" | "t"
                )
            })
            .map(|(k, v)| (k.into_owned(), v.into_owned()))
            .collect::<Vec<_>>();
        query.sort();
        parsed.set_query(None);
        parsed.query_pairs_mut().extend_pairs(query);
        hash.update(parsed.as_str());
        for (name, value) in headers {
            if matches!(
                name.to_ascii_lowercase().as_str(),
                "content-range" | "dropbox-api-arg"
            ) {
                hash.update(name.to_lowercase());
                hash.update(value);
            }
        }
        if let Some(body) = body {
            if let Ok(mut json) = serde_json::from_slice::<Value>(body) {
                if let Some(object) = json.as_object_mut() {
                    for key in ["proof_code", "l_created_at", "l_updated_at"] {
                        object.remove(key);
                    }
                }
                hash.update(json.to_string());
            } else if headers.iter().any(|(key, value)| {
                key.eq_ignore_ascii_case("content-type")
                    && value.starts_with("application/x-www-form-urlencoded")
            }) {
                let mut fields = url::form_urlencoded::parse(body)
                    .filter(|(key, _)| !matches!(key.as_ref(), "local_ctime" | "local_mtime"))
                    .map(|(key, value)| (key.into_owned(), value.into_owned()))
                    .collect::<Vec<_>>();
                fields.sort();
                let mut normalized = url::form_urlencoded::Serializer::new(String::new());
                normalized.extend_pairs(fields);
                hash.update(normalized.finish());
            } else if let Some(boundary) = headers
                .iter()
                .find(|(k, _)| k.eq_ignore_ascii_case("content-type"))
                .and_then(|(_, value)| value.split("boundary=").nth(1))
            {
                let boundary = boundary.trim_matches('"');
                if boundary.is_empty() {
                    hash.update(body);
                    return format!("{:x}", hash.finalize());
                }
                let mut start = 0;
                while let Some(index) = body[start..]
                    .windows(boundary.len())
                    .position(|value| value == boundary.as_bytes())
                {
                    hash.update(&body[start..start + index]);
                    hash.update(b"boxplayer-boundary");
                    start += index + boundary.len();
                }
                hash.update(&body[start..]);
            } else {
                hash.update(body);
            }
        }
        format!("{:x}", hash.finalize())
    }
    fn mutating(method: &str, url: &str) -> bool {
        let lower = url.to_lowercase();
        let path = url::Url::parse(&lower)
            .map(|parsed| parsed.path().to_owned())
            .unwrap_or_else(|_| lower.clone());
        if [
            "get_upload_url",
            "getuploadurl",
            "list_uploaded_parts",
            "listuploadedparts",
            "list_parts",
            "listparts",
            "check_can_flash_upload",
            "get_info_by_task_id",
            "file/upload/auth",
            "async_task/get",
            "getdriveinfo",
            "get_download_url",
            "getdownloadurl",
        ]
        .iter()
        .any(|needle| lower.contains(needle))
            || path.ends_with("/file/get")
            || path.ends_with("/openfile/get")
            || path.ends_with("/user/get")
        {
            return false;
        }
        matches!(method, "POST" | "PUT" | "PATCH" | "DELETE")
            || lower.contains("initmultiupload")
            || lower.contains("commitmultiupload")
    }
    fn is_pre_http_upload_error(code: &str) -> bool {
        matches!(
            code,
            "ALIYUN_WEB"
                | "ALIYUN_OPEN_AUTH"
                | "AUTH_EXPIRED"
                | "ACCOUNT_MISSING"
                | "ACCOUNT_ORIGIN"
                | "ACCOUNT_LOCKED"
                | "PROXY_CONFIG"
                | "PROXY_CONNECT"
                | "REQUEST_INVALID"
                | "REQUEST_DUPLICATE"
                | "METHOD_INVALID"
                | "UPLOAD_URL"
                | "HOST_HEADER"
        ) || code.starts_with("OAUTH_")
    }
    pub fn restart_expired(&self, job: &mut Job) -> Result<(), AppError> {
        if job.error_code.as_deref() != Some("UPLOAD_SESSION_EXPIRED") {
            return Ok(());
        }
        self.validate_source(job)?;
        // Only an explicit server rejection permits a new session. Unknown receipts remain blocked.
        self.write_state(job, &json!({}))?;
        job.offset = 0;
        job.error_code = None;
        self.save(job)
    }
    pub(super) fn has_blocked_123_completion(&self, job: &Job) -> Result<bool, AppError> {
        if job.provider_id != "123" || !job.has_state || job.status == Status::Completed {
            return Ok(false);
        }
        let state = match self.state(job) {
            Ok(value) => value,
            Err(_) => return Ok(false),
        };
        let message = state["info"]["failedMessage"].as_str().unwrap_or("");
        Ok(cloud123_completion_unconfirmed(&job.provider_id, message))
    }
    pub fn clear_recoverable_unknown(&self, job: &mut Job) -> Result<(), AppError> {
        if job.status == Status::Completed || self.has_blocked_123_completion(job)? {
            return Ok(());
        }
        let mut state = match self.state(job) {
            Ok(value) => value,
            Err(_) => {
                if job.error_code.as_deref() == Some("UPLOAD_UNKNOWN") {
                    job.has_state = false;
                    job.offset = 0;
                    job.error_code = None;
                    return self.save(job);
                }
                return Ok(());
            }
        };
        if let Some(journal) = state.get_mut("journal").and_then(Value::as_object_mut) {
            let before = journal.len();
            journal.retain(|_, entry| entry["phase"] != "pending");
            if journal.len() != before {
                self.write_state(job, &state)?;
            }
        }
        if job.error_code.as_deref() == Some("UPLOAD_UNKNOWN") {
            job.error_code = None;
            self.save(job)?;
        }
        Ok(())
    }
    pub async fn run(
        self: &Arc<Self>,
        app: tauri::AppHandle,
        mut job: Job,
        cancel: CancellationToken,
        global: Arc<Limiter>,
        task_limit: Arc<Limiter>,
    ) -> Result<(), AppError> {
        if cancel.is_cancelled() {
            return Err(failure("TRANSFER_PAUSED", "上传已暂停"));
        }
        if job.error_code.as_deref() == Some("UPLOAD_UNKNOWN") {
            return Err(failure(
                "UPLOAD_UNKNOWN",
                "上次上传请求结果未确认，请先检查网盘",
            ));
        }
        let backend = app.state::<crate::commands::Backend>();
        let account = backend
            .accounts
            .list()?
            .into_iter()
            .find(|a| a.id == job.account_id)
            .ok_or_else(|| failure("ACCOUNT_MISSING", "上传来源已移除"))?;
        if !super::identity_matches(&job.account_identity, &account) {
            return Err(failure("UPLOAD_IDENTITY", "上传来源账号已变化"));
        }
        if let Some(parent) = &job.parent_job {
            let directory = self.get(parent)?;
            if directory.status != Status::Completed || directory.file_id.is_empty() {
                return Err(failure("UPLOAD_PARENT", "上传目标文件夹尚未创建"));
            }
            job.parent_id = directory.file_id;
        }
        self.validate_source(&job)?;
        job.status = Status::Running;
        job.error_code = None;
        self.save(&job)?;
        self.run_host(&app, &account, &mut job, cancel, global, task_limit)
            .await
    }
}

impl Uploads {
    async fn run_host(
        &self,
        app: &tauri::AppHandle,
        account: &Account,
        job: &mut Job,
        cancel: CancellationToken,
        global: Arc<Limiter>,
        task_limit: Arc<Limiter>,
    ) -> Result<(), AppError> {
        use std::process::Stdio;
        use tokio::{
            io::{AsyncWriteExt, BufReader},
            process::Command,
        };
        let binary = crate::boxplayer::host_binary()
            .map_err(|_| failure("UPLOAD_HOST", "无法定位上传进程"))?;
        let saved = self.state(job)?;
        let mut drive = job.account_id.clone();
        let mut parent = job.parent_id.clone();
        if job.provider_id == "aliyun" {
            let value: Value = serde_json::from_str(&parent)
                .map_err(|_| failure("UPLOAD_PARENT", "阿里上传目标缺少盘标识"))?;
            drive = value["driveId"]
                .as_str()
                .filter(|s| !s.is_empty())
                .ok_or_else(|| failure("UPLOAD_PARENT", "阿里上传目标缺少盘标识"))?
                .into();
            parent = value["fileId"]
                .as_str()
                .filter(|s| !s.is_empty())
                .ok_or_else(|| failure("UPLOAD_PARENT", "阿里上传目标缺少目录标识"))?
                .into();
        }
        let info = if saved["info"].is_object() {
            saved["info"].clone()
        } else {
            json!({"UploadID":job.task_id,"uploadState":"waiting","up_upload_id":"","up_file_id":"","uploadSize":0,"fileSize":job.size,"Speed":0,"speedStr":"","Progress":0,"failedCode":0,"failedMessage":"","autoTryTime":0,"autoTryCount":0})
        };
        let file = if saved["file"].is_object() {
            saved["file"].clone()
        } else {
            json!({"TaskID":job.group_id,"UploadID":job.task_id,"partPath":job.name,"name":job.name,"size":job.size,"sizeStr":job.size.to_string(),"mtime":job.mtime,"isDir":job.is_directory,"IsRoot":job.parent_job.is_none(),"uploaded_file_id":"","uploaded_is_rapid":false})
        };
        let payload = json!({"type":"run","provider":job.provider_id,"baiduPcsAppId":crate::provider_config::baidu_pcs_app_id(),"file":{"IsRunning":true,"TaskID":job.group_id,"UploadID":job.task_id,"user_id":job.account_id,"drive_id":drive,"parent_file_id":parent,"check_name_mode":job.conflict,"localFilePath":job.source.parent(),"encType":"","File":file,"Info":info}});
        let mut command = Command::new(binary);
        command
            .arg("--transfer")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true);
        #[cfg(target_os = "windows")]
        command.creation_flags(0x08000000);
        let mut child = command
            .spawn()
            .map_err(|_| failure("UPLOAD_HOST", "上传进程尚未就绪，请更新或重装应用"))?;
        let mut input = child
            .stdin
            .take()
            .ok_or_else(|| failure("UPLOAD_HOST", "上传进程输入不可用"))?;
        let mut output = BufReader::new(
            child
                .stdout
                .take()
                .ok_or_else(|| failure("UPLOAD_HOST", "上传进程输出不可用"))?,
        );
        input
            .write_all(&serde_json::to_vec(&payload).map_err(disk)?)
            .await
            .map_err(disk)?;
        input.write_all(b"\n").await.map_err(disk)?;
        input.flush().await.map_err(disk)?;
        let mut uncertain = false;
        let result=async{
   loop{
    let line=tokio::select!{_=cancel.cancelled()=>return Err(failure(if uncertain{"UPLOAD_UNKNOWN"}else{"TRANSFER_PAUSED"},if uncertain{"上传请求结果未确认"}else{"上传已暂停"})),value=read_host_frame(&mut output)=>value?};
    let value:Value=serde_json::from_slice(&line).map_err(|_|failure("UPLOAD_PROTOCOL","上传进程响应无效"))?;
    match value["type"].as_str(){
     Some("request")=>{
      let id=value["id"].as_u64().ok_or_else(||failure("UPLOAD_PROTOCOL","上传请求编号无效"))?;let method=value["method"].as_str().ok_or_else(||failure("UPLOAD_PROTOCOL","上传请求无效"))?;let args=&value["args"];
      let answer=tokio::select!{_=cancel.cancelled()=>return Err(failure(if uncertain{"UPLOAD_UNKNOWN"}else{"TRANSFER_PAUSED"},"上传已暂停")),answer=self.host_request(app,account,job,method,args,&cancel,&global,&task_limit,&mut uncertain)=>answer};
      let reply=match answer{Ok(result)=>json!({"type":"reply","id":id,"result":result}),Err(error)=>{if matches!(error.code,"UPLOAD_UNKNOWN"|"UPLOAD_SESSION_EXPIRED"|"UPLOAD_SOURCE_CHANGED"|"UPLOAD_IDENTITY"|"ACCOUNT_MISSING"){return Err(error)}json!({"type":"reply","id":id,"error":error.message})}};
      input.write_all(&serde_json::to_vec(&reply).map_err(disk)?).await.map_err(disk)?;input.write_all(b"\n").await.map_err(disk)?;input.flush().await.map_err(disk)?;
     },
     Some("result")=>{self.checkpoint(job,json!({"info":value["info"],"file":value["file"]}))?;
      if value["info"]["uploadState"]=="success"{let file_id=value["file"]["uploaded_file_id"].as_str().filter(|id|!id.is_empty()).ok_or_else(||failure("UPLOAD_RECEIPT","上传完成响应缺少文件标识"))?;job.file_id=if job.provider_id=="aliyun"{json!({"driveId":drive,"fileId":file_id}).to_string()}else{file_id.into()};job.rapid=value["file"]["uploaded_is_rapid"].as_bool().unwrap_or(false);job.offset=job.size;job.status=Status::Completed;job.error_code=None;self.save(job)?;return Ok(())}
      let failed_code = value["info"]["failedCode"].as_i64().unwrap_or(0);
      let failed_msg = value["info"]["failedMessage"].as_str().unwrap_or("").chars().take(120).collect::<String>();
      log::warn!("upload_host_incomplete provider={} job={} state={:?} failed_code={} msg={}", job.provider_id, job.id, value["info"]["uploadState"].as_str(), failed_code, crate::agent::middleware::redact_secrets(&failed_msg));
      if cloud123_completion_unconfirmed(&job.provider_id, &failed_msg) {
       return Err(failure("UPLOAD_UNKNOWN", "123 上传完成结果未确认，请先检查网盘，未重复提交"));
      }
      return Err(failure("UPLOAD_PROTOCOL","上传未完成，请检查来源权限和冲突选项"))
     },Some("failure")=>{
      let reason=match value["code"].as_str(){Some("C123_PAGE")=>"123 目录分页响应无效",Some("C123_FILE_ID_STRING")=>"123 目录文件标识为字符串",Some("C123_FILE_ID_INVALID")=>"123 目录文件标识缺失或无效",Some("C123_FILE_ID_DUPLICATE")=>"123 目录文件标识重复",Some("C123_PARENT")=>"123 目录条目父目录无效",Some("C123_ENTRY")=>"123 目录条目类型或名称无效",Some("C123_TRASH")=>"123 目录条目回收状态无效",_=>"上传进程返回异常消息"};
      log::warn!("upload_host_failure provider={} job={} reason={}",job.provider_id,job.id,reason);
      return Err(failure("UPLOAD_PROTOCOL",reason))
     },_=>return Err(failure("UPLOAD_PROTOCOL","上传进程返回异常消息")),
    }
   }
  }.await;
        let _ = child.kill().await;
        let _ = child.wait().await;
        if let Err(error) = &result {
            job.status = if cancel.is_cancelled() && error.code != "UPLOAD_UNKNOWN" {
                Status::Paused
            } else {
                Status::Failed
            };
            job.error_code = (!cancel.is_cancelled() || error.code == "UPLOAD_UNKNOWN")
                .then(|| error.code.to_owned());
            self.save(job)?;
        }
        result
    }
    async fn host_request(
        &self,
        app: &tauri::AppHandle,
        account: &Account,
        job: &mut Job,
        method: &str,
        args: &Value,
        cancel: &CancellationToken,
        global: &Arc<Limiter>,
        task_limit: &Arc<Limiter>,
        uncertain: &mut bool,
    ) -> Result<Value, AppError> {
        let backend = app.state::<crate::commands::Backend>();
        let current = backend
            .accounts
            .list()?
            .into_iter()
            .find(|a| a.id == job.account_id)
            .ok_or_else(|| failure("ACCOUNT_MISSING", "上传账号已移除"))?;
        if !super::identity_matches(&job.account_identity, &current) {
            return Err(failure("UPLOAD_IDENTITY", "上传来源账号已变化"));
        }
        match method {
            "providerOrigin" => Ok(json!({"url":account.base_url})),
            "checkpoint" => {
                self.checkpoint(job, args.clone())?;
                Ok(Value::Null)
            }
            "stat" => {
                self.validate_file(job)?;
                Ok(json!({"size":job.size,"mtime":job.mtime}))
            }
            "read" => {
                let offset = args["offset"]
                    .as_u64()
                    .ok_or_else(|| failure("UPLOAD_RANGE", "上传读取偏移无效"))?;
                let length = args["length"]
                    .as_u64()
                    .filter(|length| *length <= 256 * 1024 * 1024)
                    .ok_or_else(|| failure("UPLOAD_RANGE", "上传读取长度无效"))?;
                if offset > job.size {
                    return Err(failure("UPLOAD_RANGE", "上传读取偏移越界"));
                }
                let mut file = self.validate_file(job)?;
                file.seek(SeekFrom::Start(offset)).map_err(disk)?;
                let mut bytes = vec![0; (job.size - offset).min(length) as usize];
                file.read_exact(&mut bytes).map_err(disk)?;
                self.validate_file(job)?;
                Ok(json!({"base64":STANDARD.encode(bytes)}))
            }
            "hash" | "aliProof" => {
                use sha2::Digest;
                let mut file = self.validate_file(job)?;
                let limit = args["prefix"].as_u64().unwrap_or(job.size).min(job.size);
                let mut sha1 = sha1::Sha1::new();
                let mut sha256 = sha2::Sha256::new();
                let mut md5 = md5::Md5::new();
                let mut count = 0;
                let mut bytes = [0; 65536];
                while count < limit {
                    if cancel.is_cancelled() {
                        return Err(failure("TRANSFER_PAUSED", "上传已暂停"));
                    }
                    let length = file
                        .read(&mut bytes[..((limit - count) as usize).min(65536)])
                        .map_err(disk)?;
                    if length == 0 {
                        return Err(failure("UPLOAD_SOURCE_CHANGED", "上传文件读取不完整"));
                    }
                    sha1.update(&bytes[..length]);
                    sha256.update(&bytes[..length]);
                    md5.update(&bytes[..length]);
                    count += length as u64;
                }
                self.validate_file(job)?;
                if method == "hash" {
                    let hex = match args["algorithm"].as_str() {
                        Some("sha1") => format!("{:x}", sha1.finalize()),
                        Some("sha256") => format!("{:x}", sha256.finalize()),
                        Some("md5") => format!("{:x}", md5.finalize()),
                        _ => return Err(failure("UPLOAD_HASH", "上传 hash 算法无效")),
                    };
                    return Ok(json!({"hex":hex}));
                }
                let credential = backend.accounts.credentials(&job.account_id)?;
                let token = credential
                    .headers
                    .iter()
                    .find(|(key, _)| key.eq_ignore_ascii_case("authorization"))
                    .map(|(_, v)| v)
                    .and_then(|s| s.split_once(' '))
                    .map(|(_, token)| token)
                    .ok_or_else(|| failure("UPLOAD_AUTH", "阿里上传凭据不可用"))?;
                let hash = md5::Md5::digest(token.as_bytes());
                let start = if job.size > 0 {
                    u64::from_be_bytes(hash[..8].try_into().unwrap()) % job.size
                } else {
                    0
                };
                file.seek(SeekFrom::Start(start)).map_err(disk)?;
                let mut proof = vec![0; (job.size - start).min(8) as usize];
                file.read_exact(&mut proof).map_err(disk)?;
                Ok(
                    json!({"sha1":format!("{:X}",sha1.finalize()),"proof_code":STANDARD.encode(proof),"error":""}),
                )
            }
            "credential" => {
                let credential = backend.accounts.credentials(&job.account_id)?;
                let authorization = credential
                    .headers
                    .iter()
                    .find(|(key, _)| key.eq_ignore_ascii_case("authorization"))
                    .map(|(_, v)| v.as_str())
                    .unwrap_or("");
                let (kind, token) = authorization
                    .split_once(' ')
                    .unwrap_or(("Bearer", authorization));
                let token = if job.provider_id == "baidu" {
                    credential
                        .query
                        .get("access_token")
                        .map(String::as_str)
                        .unwrap_or(token)
                } else {
                    token
                };
                Ok(
                    json!({"user_id":job.account_id,"access_token":token,"token_type":kind,"tokenfrom":if job.provider_id=="123"{"cloud123"}else{&job.provider_id}}),
                )
            }
            "cloud189Session" => {
                if job.provider_id != "189" {
                    return Err(failure("UPLOAD_AUTH", "上传会话来源不匹配"));
                }
                let credentials = backend.accounts.credentials(&job.account_id)?;
                let family = args["family"].as_bool().unwrap_or(false);
                let key = credentials.provider_data[if family {
                    "familySessionKey"
                } else {
                    "sessionKey"
                }]
                .as_str()
                .ok_or_else(|| failure("UPLOAD_AUTH", "天翼上传会话不可用"))?;
                let secret = credentials.provider_data[if family {
                    "familySessionSecret"
                } else {
                    "sessionSecret"
                }]
                .as_str()
                .ok_or_else(|| failure("UPLOAD_AUTH", "天翼上传签名会话不可用"))?;
                Ok(json!({"key":key,"secret":secret}))
            }
            "refresh" => {
                match job.provider_id.as_str() {
                    "189" => {
                        crate::cloud189::refresh(
                            &backend.accounts,
                            &backend.gateway,
                            &job.account_id,
                        )
                        .await?
                    }
                    _ => {
                        crate::oauth::refresh(&backend.accounts, &backend.gateway, &job.account_id)
                            .await?
                    }
                };
                Ok(Value::Null)
            }
            "cloud189Folder" => {
                if job.provider_id != "189" || !job.is_directory {
                    return Err(failure("UPLOAD_PARENT", "上传文件夹空间不匹配"));
                }
                let action = args["action"]
                    .as_str()
                    .filter(|v| {
                        matches!(
                            *v,
                            "createFolder.action" | "family/file/createFolder.action"
                        )
                    })
                    .ok_or_else(|| failure("UPLOAD_PARENT", "上传文件夹动作无效"))?;
                let values = args["values"]
                    .as_object()
                    .ok_or_else(|| failure("UPLOAD_PARENT", "上传文件夹参数无效"))?;
                let query = {
                    let mut query = url::form_urlencoded::Serializer::new(String::new());
                    for (key, value) in values {
                        query.append_pair(
                            key,
                            value
                                .as_str()
                                .ok_or_else(|| failure("UPLOAD_PARENT", "上传文件夹参数无效"))?,
                        );
                    }
                    query.finish()
                };
                let request = HttpRequest {
                    request_id: format!("upload-folder-{}", job.id),
                    provider_id: "189".into(),
                    account_id: job.account_id.clone(),
                    method: "POST".into(),
                    url: format!("https://api.cloud.189.cn/{action}?{}", query),
                    headers: Headers::new(),
                    body: None,
                    timeout_ms: Some(120000),
                    proxy: None,
                };
                let key = Self::request_key("POST", &request.url, &request.headers, None);
                let mut state = self.state(job)?;
                if let Some(entry) = state["journal"].get(&key) {
                    if entry["phase"] == "confirmed" {
                        return Ok(entry["value"].clone());
                    }
                    return Err(failure(
                        "UPLOAD_UNKNOWN",
                        "创建文件夹结果未确认，未重复提交",
                    ));
                }
                if !state["journal"].is_object() {
                    state["journal"] = json!({})
                }
                state["journal"][&key] = json!({"phase":"pending"});
                self.write_state(job, &state)?;
                *uncertain = true;
                let response = backend.request(request).await;
                let mut response = match response {
                    Ok(response) => {
                        *uncertain = false;
                        response
                    }
                    Err(error) if Self::is_pre_http_upload_error(error.code) => {
                        *uncertain = false;
                        if let Some(journal) = state.get_mut("journal").and_then(Value::as_object_mut)
                        {
                            journal.remove(&key);
                        }
                        self.write_state(job, &state)?;
                        return Err(error);
                    }
                    Err(_) => return Err(failure("UPLOAD_UNKNOWN", "创建文件夹结果未确认")),
                };
                crate::commands::preserve_cloud189_file_ids(&mut response.body);
                let value: Value = serde_json::from_slice(&response.body).map_err(disk)?;
                if (200..300).contains(&response.status) {
                    state["journal"][&key] = json!({"phase":"confirmed","value":value});
                } else {
                    state["journal"].as_object_mut().unwrap().remove(&key);
                }
                self.write_state(job, &state)?;
                Ok(value)
            }
            "http" | "providerHttp" => {
                self.validate_source(job)?;
                let (url, method, mut headers, body) = if method == "providerHttp" {
                    let endpoint = args["endpoint"]
                        .as_str()
                        .filter(|v| v.starts_with('/') && !v.starts_with("//"))
                        .ok_or_else(|| failure("UPLOAD_URL", "上传 API 路径无效"))?;
                    let origin = match job.provider_id.as_str() {
                        "139" => account.base_url.trim_end_matches('/').to_owned(),
                        "guangya" => "https://api.guangyapan.com".into(),
                        "quark" => "https://drive-pc.quark.cn/1/clouddrive".into(),
                        _ => return Err(failure("UPLOAD_URL", "上传 API 来源无效")),
                    };
                    let origin = if job.provider_id == "139"
                        && url::Url::parse(&origin)
                            .is_ok_and(|u| u.path().trim_matches('/').is_empty())
                    {
                        origin + "/orchestration"
                    } else {
                        origin
                    };
                    let mut url = origin + endpoint;
                    if job.provider_id == "quark" {
                        url.push_str(if url.contains('?') {
                            "&pr=ucpro&fr=pc"
                        } else {
                            "?pr=ucpro&fr=pc"
                        })
                    }
                    let body = (!args["body"].is_null())
                        .then(|| serde_json::to_vec(&args["body"]).unwrap());
                    let mut headers = Headers::new();
                    headers.insert("content-type".into(), "application/json".into());
                    (
                        url,
                        args["method"].as_str().unwrap_or("POST").to_owned(),
                        headers,
                        body,
                    )
                } else {
                    let url = args["url"]
                        .as_str()
                        .ok_or_else(|| failure("UPLOAD_URL", "上传地址无效"))?
                        .to_owned();
                    let method = args["method"]
                        .as_str()
                        .ok_or_else(|| failure("UPLOAD_HTTP", "上传请求方法无效"))?
                        .to_owned();
                    let headers: Headers =
                        serde_json::from_value(args["headers"].clone()).map_err(disk)?;
                    let encoded = args["base64"]
                        .as_str()
                        .filter(|v| v.len() <= 360 * 1024 * 1024)
                        .ok_or_else(|| failure("UPLOAD_LIMIT", "上传分片过大"))?;
                    let bytes = STANDARD.decode(encoded).map_err(disk)?;
                    (url, method, headers, Some(bytes))
                };
                let parsed =
                    url::Url::parse(&url).map_err(|_| failure("UPLOAD_URL", "上传地址无效"))?;
                let signed_storage = aliyun_signed_storage(&job.provider_id, &method, &parsed);
                if !(signed_storage || allowed_host(&job.provider_id, &parsed))
                    || !matches!(
                        method.as_str(),
                        "GET" | "POST" | "PUT" | "PATCH" | "OPTIONS" | "DELETE"
                    )
                {
                    log::warn!("upload_url_rejected provider={} scheme={} host={:?}", job.provider_id, parsed.scheme(), parsed.host_str());
                    return Err(failure("UPLOAD_URL", "上传端点不属于此提供商"));
                }
                if signed_storage {
                    sanitize_aliyun_signed_storage_headers(&mut headers);
                }
                let mut state = self.state(job)?;
                let key = Self::request_key(&method, &url, &headers, body.as_deref());
                let mutating = Self::mutating(&method, &url);
                if mutating {
                    if let Some(entry) = state["journal"].get(&key) {
                        if entry["phase"] == "confirmed" {
                            let cached = entry["response"].clone();
                            return if args.get("endpoint").is_some() {
                                serde_json::from_slice(
                                    &STANDARD
                                        .decode(cached["base64"].as_str().unwrap_or(""))
                                        .map_err(disk)?,
                                )
                                .map_err(disk)
                            } else {
                                Ok(cached)
                            };
                        }
                        return Err(failure("UPLOAD_UNKNOWN", "上传请求结果未确认，未重复提交"));
                    }
                }
                if mutating {
                    if !state["journal"].is_object() {
                        state["journal"] = json!({})
                    }
                    state["journal"][&key] = json!({"phase":"pending"});
                    self.write_state(job, &state)?;
                }
                let api = !signed_storage && account
                    .auth_origins
                    .iter()
                    .any(|origin| origin == &parsed.origin().ascii_serialization());
                let request = HttpRequest {
                    request_id: format!("upload-{}-{}", job.id, uuid::Uuid::new_v4()),
                    provider_id: if api {
                        job.provider_id.clone()
                    } else {
                        String::new()
                    },
                    account_id: if api {
                        job.account_id.clone()
                    } else {
                        String::new()
                    },
                    method: method.clone(),
                    url,
                    headers,
                    body,
                    timeout_ms: Some(120000),
                    proxy: None,
                };
                *uncertain = mutating;
                let flow = Some(UploadFlow {
                    global: global.clone(),
                    task: task_limit.clone(),
                    cancel: cancel.clone(),
                    reject_redirects: signed_storage,
                });
                let response = if api {
                    backend.request_controlled(request, flow).await
                } else {
                    backend.gateway.request_controlled(request, flow).await
                };
                let mut response = match response {
                    Ok(response) => {
                        *uncertain = false;
                        response
                    }
                    Err(error) => {
                        if mutating && Self::is_pre_http_upload_error(error.code) {
                            *uncertain = false;
                            if let Some(journal) =
                                state.get_mut("journal").and_then(Value::as_object_mut)
                            {
                                journal.remove(&key);
                            }
                            self.write_state(job, &state)?;
                            return Err(error);
                        }
                        return Err(if *uncertain {
                            failure("UPLOAD_UNKNOWN", "上传请求结果未确认，请先检查网盘")
                        } else {
                            error
                        });
                    }
                };
                preserve_upload_file_ids(&mut response.body);
                if job.provider_id == "123" && parsed.path() == "/upload/v2/file/upload_complete" {
                    let code = serde_json::from_slice::<Value>(&response.body)
                        .ok()
                        .and_then(|value| value["code"].as_i64());
                    log::info!("upload_123_completion_poll job={} http_status={} provider_code={:?}", job.id, response.status, code);
                }
                if job.provider_id == "189" {
                    crate::commands::preserve_cloud189_file_ids(&mut response.body);
                }
                if job.provider_id == "baidu" {
                    crate::commands::preserve_baidu_file_ids(&mut response.body);
                }
                if mutating {
                    if (200..400).contains(&response.status)
                        && !cloud123_completion_needs_poll(&job.provider_id, parsed.path(), &response.body)
                        && !(job.provider_id == "box"
                            && parsed.path().ends_with("/commit")
                            && response.status == 202)
                    {
                        state["journal"][&key] = json!({"phase":"confirmed","response":{"status":response.status,"headers":response.headers,"base64":STANDARD.encode(&response.body)}});
                    } else {
                        state["journal"].as_object_mut().unwrap().remove(&key);
                    }
                    self.write_state(job, &state)?;
                }
                if !api
                    && matches!(method.as_str(), "PUT" | "POST")
                    && matches!(response.status, 401 | 403 | 404 | 410)
                {
                    return Err(failure(
                        "UPLOAD_SESSION_EXPIRED",
                        "上传会话已过期，请重试以重新建立会话",
                    ));
                }
                self.validate_source(job)?;
                if args.get("endpoint").is_some() {
                    if !(200..300).contains(&response.status) {
                        let endpoint = match args["endpoint"].as_str() {
                            Some("/file/upload/pre") => "upload_pre",
                            Some("/file/upload/auth") => "upload_auth",
                            Some("/file/update/hash") => "update_hash",
                            Some("/file/upload/finish") => "upload_finish",
                            _ => "other",
                        };
                        let code = serde_json::from_slice::<Value>(&response.body).ok()
                            .and_then(|v| v["code"].as_i64().or_else(|| v["status"].as_i64()));
                        log::warn!("upload_provider_http_failure provider={} endpoint={} status={} code={:?}", job.provider_id, endpoint, response.status, code);
                        return Err(failure("UPLOAD_HTTP", "上传 API 请求失败"));
                    }
                    let value: Value = serde_json::from_slice(&response.body).map_err(disk)?;
                    if job.provider_id == "guangya" {
                        let code = value["code"].as_i64().or_else(|| {
                            value["code"].as_str().and_then(|value| value.parse().ok())
                        });
                        let allowed = code.is_some_and(|code| {
                            args["allowedCodes"].as_array().is_some_and(|codes| {
                                codes.iter().any(|value| value.as_i64() == Some(code))
                            })
                        });
                        let guangya_poll_uploading = args["endpoint"].as_str()
                            == Some("/nd.bizuserres.s/v1/file/get_info_by_task_id")
                            && [
                                value["msg"].as_str(),
                                value["message"].as_str(),
                                value["data"]["msg"].as_str(),
                                value["data"]["message"].as_str(),
                            ]
                            .into_iter()
                            .flatten()
                            .any(|msg| {
                                let lower = msg.to_ascii_lowercase();
                                msg.contains("上传中")
                                    || msg.contains("处理中")
                                    || lower.contains("uploading")
                                    || lower.contains("processing")
                                    || lower.contains("pending")
                            });
                        if !allowed
                            && !guangya_poll_uploading
                            && (code.is_some_and(|code| code != 0) || value["success"] == false)
                        {
                            return Err(failure("UPLOAD_PROVIDER", "光鸭云盘拒绝了上传操作"));
                        }
                    }
                    if job.provider_id == "quark"
                        && (value["status"] == "error"
                            || value["code"].as_i64().is_some_and(|code| code != 0))
                    {
                        return Ok(
                            json!({"__error":true,"code":value["code"],"message":"夸克网盘拒绝了上传操作"}),
                        );
                    }
                    return Ok(value);
                }
                if job.provider_id == "123" && parsed.path() == "/upload/v2/file/slice" {
                    let code = serde_json::from_slice::<Value>(&response.body)
                        .ok()
                        .and_then(|value| value["code"].as_i64());
                    if response.status != 200 || code != Some(0) {
                        log::warn!("upload_123_slice_failed job={} http_status={} provider_code={:?}", job.id, response.status, code);
                    }
                }
                Ok(
                    json!({"status":response.status,"headers":response.headers,"base64":STANDARD.encode(response.body)}),
                )
            }
            _ => Err(failure("UPLOAD_PROTOCOL", "上传进程请求了未授权操作")),
        }
    }
}
pub(super) fn cloud123_completion_unconfirmed(provider: &str, message: &str) -> bool {
    provider == "123" && (message == "上传完成确认超时" || message.starts_with("上传完成确认失败("))
}
fn cloud123_completion_needs_poll(provider: &str, path: &str, body: &[u8]) -> bool {
    if provider != "123" || path != "/upload/v2/file/upload_complete" {
        return false;
    }
    match serde_json::from_slice::<Value>(body) {
        Ok(value) => !(value["code"].as_i64() == Some(0)
            && value["data"]["completed"] == true
            && value["data"]["fileID"].as_u64().or_else(|| value["data"]["fileID"].as_str().and_then(|id| id.parse().ok())).unwrap_or(0) > 0),
        Err(_) => true,
    }
}
fn preserve_upload_file_ids(body: &mut Vec<u8>) {
    fn visit(value: &mut Value) {
        match value {
            Value::Array(items) => {
                for item in items {
                    visit(item)
                }
            }
            Value::Object(fields) => {
                for (key, value) in fields {
                    if matches!(
                        key.as_str(),
                        "id" | "fileId"
                            | "file_id"
                            | "fileID"
                            | "fid"
                            | "cid"
                            | "fs_id"
                            | "parentId"
                            | "parent_id"
                    ) && value.is_number()
                    {
                        *value = Value::String(value.to_string())
                    } else {
                        visit(value)
                    }
                }
            }
            _ => {}
        }
    }
    if let Ok(mut value) = serde_json::from_slice::<Value>(body) {
        visit(&mut value);
        if let Ok(bytes) = serde_json::to_vec(&value) {
            *body = bytes;
        }
    }
}
async fn read_host_frame<R: tokio::io::AsyncBufRead + Unpin>(
    reader: &mut R,
) -> Result<Vec<u8>, AppError> {
    use tokio::io::AsyncBufReadExt;
    let mut result = Vec::new();
    loop {
        let bytes = reader.fill_buf().await.map_err(disk)?;
        if bytes.is_empty() {
            return Err(failure("UPLOAD_HOST", "上传进程已退出"));
        }
        let end = bytes.iter().position(|b| *b == b'\n');
        let length = end.unwrap_or(bytes.len());
        if result.len() + length > 384 * 1024 * 1024 {
            return Err(failure("UPLOAD_LIMIT", "上传进程消息过大"));
        }
        result.extend_from_slice(&bytes[..length]);
        reader.consume(length + usize::from(end.is_some()));
        if end.is_some() {
            return Ok(result);
        }
    }
}
// Aliyun's multipart create receipt can point to a public CCP data endpoint.
fn aliyun_signed_storage(provider: &str, method: &str, url: &url::Url) -> bool {
    if provider != "aliyun"
        || method != "PUT"
        || url.scheme() != "https"
        || url.port_or_known_default() != Some(443)
        || !url.username().is_empty()
        || url.password().is_some()
        || url.fragment().is_some()
    {
        return false;
    }
    let Some(prefix) = url.host_str().and_then(|host| host.strip_suffix(".data.alicloudccp.com")) else {
        return false;
    };
    if !prefix.split('.').all(|label| {
        let bytes = label.as_bytes();
        !bytes.is_empty()
            && bytes.len() <= 63
            && bytes.first().is_some_and(u8::is_ascii_alphanumeric)
            && bytes.last().is_some_and(u8::is_ascii_alphanumeric)
            && bytes.iter().all(|byte| byte.is_ascii_alphanumeric() || *byte == b'-')
    }) {
        return false;
    }
    // Only presigned multipart storage URLs, never an API or arbitrary host.
    let query = url.query_pairs().collect::<Vec<_>>();
    ["partNumber", "uploadId", "x-oss-signature"].iter().all(|key| {
        query.iter().filter(|(name, _)| name.as_ref() == *key).count() == 1
            && query.iter().any(|(name, value)| name.as_ref() == *key && !value.is_empty())
    })
}
fn sanitize_aliyun_signed_storage_headers(headers: &mut Headers) {
    // The signed URL supplies authorization. Never forward the account token,
    // cookies or arbitrary sidecar headers to the storage service.
    headers.retain(|name, _| matches!(name.to_ascii_lowercase().as_str(), "content-type" | "content-md5"));
}
fn allowed_host(provider: &str, url: &url::Url) -> bool {
    if url.scheme() != "https"
        || !url.username().is_empty()
        || url.password().is_some()
        || url.fragment().is_some()
    {
        return false;
    }
    let Some(host) = url.host_str() else {
        return false;
    };
    let matches = |domain: &str| {
        host == domain
            || host
                .strip_suffix(domain)
                .is_some_and(|prefix| prefix.ends_with('.'))
    };
    let domains: &[&str] = match provider {
        "aliyun" => &["aliyundrive.com", "alipan.com", "aliyuncs.com"],
        "baidu" => &[
            "pan.baidu.com",
            "pcs.baidu.com",
            "baidupcs.com",
            "baidubce.com",
        ],
        "123" => &[
            "123pan.com",
            "123pan.cn",
            "123pan.com.cn",
            "123242.com",
            "123592.com",
            "123684.com",
            "123865.com",
            "123912.com",
            "cjjd19.com",
        ],
        "115" => &["115.com", "aliyuncs.com"],
        "quark" => &["quark.cn", "uc.cn", "aliyuncs.com"],
        "139" => &["139.com", "migu.cn", "chinamobile.com", "10086.cn"],
        "189" => &["189.cn", "ctyun.cn", "aliyuncs.com"],
        "guangya" => &["guangyapan.com", "aliyuncs.com"],
        "onedrive" => &["graph.microsoft.com", "1drv.com", "sharepoint.com"],
        "dropbox" => &["api.dropboxapi.com", "content.dropboxapi.com"],
        "box" => &["api.box.com", "upload.box.com"],
        "google" => &["googleapis.com"],
        _ => return false,
    };
    domains.iter().any(|domain| matches(domain))
}

#[cfg(test)]
mod tests {
    #[test]
    fn cloud123_completion_transient_receipts_are_polled_again() {
        use super::cloud123_completion_needs_poll as poll;
        let path = "/upload/v2/file/upload_complete";
        assert!(poll("123", path, br#"{"code":20103}"#));
        assert!(poll("123", path, br#"{"code":20101}"#));
        assert!(poll("123", path, br#"{"code":0,"data":{"completed":false}}"#));
        assert!(poll("123", path, br#"{"code":0,"data":{"completed":true,"fileID":0}}"#));
        assert!(!poll("123", path, br#"{"code":0,"data":{"completed":true,"fileID":123}}"#));
        assert!(!poll("123", path, br#"{"code":0,"data":{"completed":true,"fileID":"123"}}"#));
        assert!(poll("123", path, br#"{"code":400}"#));
        assert!(poll("123", path, b"invalid"));
        assert!(!poll("quark", path, br#"{"code":20103}"#));
    }
    #[test]
    fn cloud123_unconfirmed_completion_cannot_be_treated_as_an_ordinary_failure() {
        use super::cloud123_completion_unconfirmed as unknown;
        assert!(unknown("123", "上传完成确认超时"));
        assert!(unknown("123", "上传完成确认失败(20103)"));
        assert!(!unknown("123", "分片上传失败"));
        assert!(!unknown("quark", "上传完成确认超时"));
    }
    use super::*;
    use std::collections::HashMap;
    #[derive(Default)]
    struct MemoryVault {
        values: Mutex<HashMap<String, String>>,
        removals: Mutex<Vec<String>>,
        deny: std::sync::atomic::AtomicBool,
    }
    impl Vault for MemoryVault {
        fn get(&self, id: &str) -> Result<String, AppError> {
            if self.deny.load(std::sync::atomic::Ordering::SeqCst) {
                return Err(failure("CREDENTIAL_RELOGIN", "fixture denied"));
            }
            self.values
                .lock()
                .unwrap()
                .get(id)
                .cloned()
                .ok_or_else(|| failure("CREDENTIAL_STORE", "missing"))
        }
        fn put(&self, id: &str, value: &str) -> Result<(), AppError> {
            self.values.lock().unwrap().insert(id.into(), value.into());
            Ok(())
        }
        fn remove(&self, id: &str) -> Result<(), AppError> {
            self.removals.lock().unwrap().push(id.into());
            self.values.lock().unwrap().remove(id);
            Ok(())
        }
    }
    #[test]
    fn checkpoint_reclaims_legacy_shard_once_after_root_swap() {
        let dir = tempfile::tempdir().unwrap();
        let store = Arc::new(Downloads::open(&dir.path().join("state")).unwrap());
        let vault = Arc::new(MemoryVault::default());
        let uploads = Uploads::with_vault(store, vault.clone()).unwrap();
        let file = dir.path().join("file");
        std::fs::write(&file, b"abc").unwrap();
        uploads.grant(file.clone());
        let mut job = uploads.create(&account(), "root", vec![file], "refuse").unwrap().remove(0);
        uploads.checkpoint(&mut job, json!({"info":{"uploadSize":0},"file":{}})).unwrap();
        let root: Value = serde_json::from_str(&vault.get(&format!("upload-{}", job.id)).unwrap()).unwrap();
        let old = format!("upload-{}-{}-0", job.id, root["generation"].as_str().unwrap());
        uploads.downloads.database.lock().unwrap().execute("DELETE FROM transfer_state_gc WHERE job=?1", [&job.id]).unwrap();
        uploads.checkpoint(&mut job, json!({"info":{"uploadSize":1},"file":{}})).unwrap();
        assert_eq!(vault.removals.lock().unwrap().iter().filter(|id| *id == &old).count(), 1);
        assert_eq!(uploads.state(&job).unwrap()["info"]["uploadSize"], 1);
    }
    #[test]
    fn identical_checkpoint_preserves_generation_and_changed_data_is_saved() {
        let dir = tempfile::tempdir().unwrap();
        let store = Arc::new(Downloads::open(&dir.path().join("state")).unwrap());
        let vault = Arc::new(MemoryVault::default());
        let uploads = Uploads::with_vault(store, vault.clone()).unwrap();
        let file = dir.path().join("file");
        std::fs::write(&file, b"abc").unwrap();
        uploads.grant(file.clone());
        let mut job = uploads.create(&account(), "root", vec![file], "refuse").unwrap().remove(0);
        let checkpoint = json!({"info":{"uploadSize":1},"file":{"name":"file"}});
        uploads.checkpoint(&mut job, checkpoint.clone()).unwrap();
        let root = vault.get(&format!("upload-{}", job.id)).unwrap();
        uploads.checkpoint(&mut job, checkpoint).unwrap();
        assert_eq!(vault.get(&format!("upload-{}", job.id)).unwrap(), root);
        assert!(vault.removals.lock().unwrap().is_empty());
        uploads.checkpoint(&mut job, json!({"info":{"uploadSize":2},"file":{"name":"file"}})).unwrap();
        assert_ne!(vault.get(&format!("upload-{}", job.id)).unwrap(), root);
        assert_eq!(uploads.state(&job).unwrap()["info"]["uploadSize"], 2);
    }
    fn account() -> Account {
        Account {
            id: "account".into(),
            provider_id: "google".into(),
            name: "fixture".into(),
            base_url: "".into(),
            auth_origins: vec!["https://www.googleapis.com".into()],
            user_id: "subject".into(),
            device_id: "".into(),
        }
    }
    #[test]
    fn shares_database_without_confusing_downloads_or_uploads_and_preserves_tree_dependencies() {
        let dir = tempfile::tempdir().unwrap();
        let store = Arc::new(Downloads::open(&dir.path().join("state")).unwrap());
        let uploads = Uploads::with_vault(store.clone(), Arc::new(MemoryVault::default())).unwrap();
        let source = dir.path().join("Folder");
        std::fs::create_dir(&source).unwrap();
        std::fs::write(source.join("file.txt"), b"abcdef").unwrap();
        assert!(uploads
            .create(&account(), "root", vec![source.clone()], "refuse")
            .is_err());
        uploads.grant(source.clone());
        let jobs = uploads
            .create(&account(), "root", vec![source], "refuse")
            .unwrap();
        assert_eq!(jobs.len(), 2);
        assert_eq!(uploads.get(&jobs[1].id).unwrap().name, "file.txt");
        assert_eq!(uploads.get("missing").unwrap_err().code, "TRANSFER_NOT_FOUND");
        assert_eq!(jobs[1].parent_job.as_deref(), Some(jobs[0].id.as_str()));
        assert_eq!(jobs[1].group_id, jobs[0].task_id);
        store
            .enqueue(
                "account",
                "source",
                "file",
                &dir.path().join("out"),
                6,
                None,
            )
            .unwrap();
        assert_eq!(store.list().unwrap().len(), 1);
        assert_eq!(uploads.list().unwrap().len(), 2);
    }
    #[test]
    fn protected_resume_state_is_sharded_and_a_denied_read_never_becomes_a_new_session() {
        let dir = tempfile::tempdir().unwrap();
        let store = Arc::new(Downloads::open(&dir.path().join("state")).unwrap());
        let vault = Arc::new(MemoryVault::default());
        let uploads = Uploads::with_vault(store, vault.clone()).unwrap();
        let file = dir.path().join("file");
        std::fs::write(&file, b"abc").unwrap();
        uploads.grant(file.clone());
        let mut job = uploads
            .create(&account(), "root", vec![file], "refuse")
            .unwrap()
            .remove(0);
        let private = "private-session-url".repeat(130000);
        let value = json!({"info":{"uploadSize":0,"up_upload_id":private},"file":{}});
        uploads.checkpoint(&mut job, value.clone()).unwrap();
        assert_eq!(uploads.state(&job).unwrap(), value);
        let public = serde_json::to_string(&uploads.list().unwrap()).unwrap();
        assert!(!public.contains("private-session-url"));
        let values = vault.values.lock().unwrap();
        assert!(values.len() > 2);
        assert!(values.values().all(|value| value.len() < 1024 * 1024));
        drop(values);
        vault.deny.store(true, std::sync::atomic::Ordering::SeqCst);
        assert!(uploads.state(&job).is_err());
    }
    #[test]
    fn source_replacement_is_rejected_and_user_files_are_never_removed_by_history_cleanup() {
        let dir = tempfile::tempdir().unwrap();
        let store = Arc::new(Downloads::open(&dir.path().join("state")).unwrap());
        let uploads = Uploads::with_vault(store, Arc::new(MemoryVault::default())).unwrap();
        let file = dir.path().join("file");
        std::fs::write(&file, b"abc").unwrap();
        uploads.grant(file.clone());
        let mut job = uploads
            .create(&account(), "root", vec![file.clone()], "refuse")
            .unwrap()
            .remove(0);
        std::fs::write(&file, b"changed").unwrap();
        assert_eq!(
            uploads.validate_file(&job).err().unwrap().code,
            "UPLOAD_SOURCE_CHANGED"
        );
        job.status = Status::Cancelled;
        uploads.save(&job).unwrap();
        uploads.forget(&job.id).unwrap();
        assert_eq!(std::fs::read(file).unwrap(), b"changed");
    }
    #[test]
    fn upload_hosts_cannot_use_another_account_provider_embedded_credentials_or_plaintext() {
        for (provider, host) in [
            ("google", "https://www.googleapis.com/upload"),
            ("dropbox", "https://content.dropboxapi.com/2/files/upload"),
            ("box", "https://upload.box.com/api/2.0/files/content"),
        ] {
            assert!(allowed_host(provider, &url::Url::parse(host).unwrap()));
        }
        for address in [
            "https://googleapis.com.evil.test/upload",
            "https://content.dropboxapi.com/upload",
            "http://www.googleapis.com/upload",
            "https://token@www.googleapis.com/upload",
        ] {
            assert!(!allowed_host("google", &url::Url::parse(address).unwrap()))
        }
    }
    #[test]
    fn aliyun_signed_storage_accepts_only_public_presigned_multipart_put() {
        let signed = "https://bj29.cn-beijing.data.alicloudccp.com/object?partNumber=1&uploadId=synthetic&x-oss-signature=synthetic";
        let url = url::Url::parse(signed).unwrap();
        assert!(!allowed_host("aliyun", &url));
        assert!(aliyun_signed_storage("aliyun", "PUT", &url));
        assert!(!aliyun_signed_storage("aliyun", "POST", &url));
        assert!(!aliyun_signed_storage("google", "PUT", &url));
        for invalid in [
            signed.replace("https://", "http://"),
            signed.replace(".com/", ".com:444/"),
            signed.replace("https://", "https://user:pw@"),
            signed.replace(".com/", ".com.evil.test/"),
            signed.replace("bj29.cn-beijing.", ""),
            signed.replace("bj29.", "-bj29."),
            signed.replace("bj29.", "."),
            signed.replace("&x-oss-signature=synthetic", ""),
            signed.replace("x-oss-signature=synthetic", "x-oss-signature="),
            format!("{signed}&partNumber=2"),
            format!("{signed}#fragment"),
        ] {
            let url = url::Url::parse(&invalid);
            assert!(url.as_ref().map_or(true, |url| !aliyun_signed_storage("aliyun", "PUT", url)));
        }
        assert!(allowed_host("aliyun", &url::Url::parse("https://fixture.aliyuncs.com/object").unwrap()));
        assert!(allowed_host("aliyun", &url::Url::parse("https://api.aliyundrive.com/v2/file/create").unwrap()));
        let mut headers = Headers::from([
            ("Authorization".into(), "synthetic".into()),
            ("cookie".into(), "synthetic".into()),
            ("Proxy-Authorization".into(), "synthetic".into()),
            ("X-Api-Key".into(), "synthetic".into()),
            ("Content-Type".into(), "application/octet-stream".into()),
            ("content-md5".into(), "synthetic-md5".into())
        ]);
        sanitize_aliyun_signed_storage_headers(&mut headers);
        assert_eq!(headers.len(), 2);
        assert_eq!(headers["Content-Type"], "application/octet-stream");
        assert_eq!(headers["content-md5"], "synthetic-md5");
        // Validation never reconstructs the signed query used by the request.
        assert_eq!(url.as_str(), signed);
    }
    #[test]
    fn journal_ignores_rotated_bearer_query_but_distinguishes_file_ranges() {
        let headers = Headers::new();
        assert_eq!(
            Uploads::request_key(
                "POST",
                "https://pan.baidu.com/rest?access_token=old",
                &headers,
                Some(b"abc")
            ),
            Uploads::request_key(
                "POST",
                "https://pan.baidu.com/rest?access_token=new",
                &headers,
                Some(b"abc")
            )
        );
        let mut a = Headers::new();
        a.insert("content-range".into(), "bytes 0-2/6".into());
        let mut b = a.clone();
        b.insert("content-range".into(), "bytes 3-5/6".into());
        assert_ne!(
            Uploads::request_key("PUT", "https://www.googleapis.com/upload", &a, Some(b"abc")),
            Uploads::request_key("PUT", "https://www.googleapis.com/upload", &b, Some(b"abc"))
        );
    }
    #[test]
    fn state_cleanup_removes_all_shards_and_interrupted_generations() {
        let dir = tempfile::tempdir().unwrap();
        let store = Arc::new(Downloads::open(&dir.path().join("state")).unwrap());
        let vault = Arc::new(MemoryVault::default());
        let uploads = Uploads::with_vault(store, vault.clone()).unwrap();
        let file = dir.path().join("file");
        std::fs::write(&file, b"abc").unwrap();
        uploads.grant(file.clone());
        let mut job = uploads
            .create(&account(), "root", vec![file.clone()], "refuse")
            .unwrap()
            .remove(0);
        uploads
            .checkpoint(
                &mut job,
                json!({"info":{"token":"private".repeat(200000)},"file":{}}),
            )
            .unwrap();
        let stale = uuid::Uuid::new_v4().to_string();
        vault
            .put(&format!("upload-{}-{stale}-0", job.id), "interrupted")
            .unwrap();
        uploads
            .downloads
            .database
            .lock()
            .unwrap()
            .execute(
                "INSERT INTO transfer_state_gc(job,generation,count) VALUES (?1,?2,1)",
                rusqlite::params![job.id, stale],
            )
            .unwrap();
        uploads
            .checkpoint(&mut job, json!({"info":{"uploadSize":1},"file":{}}))
            .unwrap();
        assert!(!vault
            .values
            .lock()
            .unwrap()
            .values()
            .any(|value| value == "interrupted"));
        job.status = Status::Cancelled;
        uploads.save(&job).unwrap();
        uploads.forget(&job.id).unwrap();
        assert!(vault.values.lock().unwrap().is_empty());
        assert_eq!(std::fs::read(file).unwrap(), b"abc");
    }
    #[test]
    fn journal_normalizes_only_ephemeral_protocol_fields_and_handles_empty_boundary() {
        let mut headers = Headers::new();
        headers.insert(
            "content-type".into(),
            "multipart/form-data; boundary=".into(),
        );
        let _ = Uploads::request_key(
            "POST",
            "https://pan.baidu.com/upload",
            &headers,
            Some(b"abc"),
        );
        headers.insert(
            "content-type".into(),
            "application/x-www-form-urlencoded".into(),
        );
        assert_eq!(
            Uploads::request_key(
                "POST",
                "https://pan.baidu.com/rest",
                &headers,
                Some(b"path=foo&local_ctime=1")
            ),
            Uploads::request_key(
                "POST",
                "https://pan.baidu.com/rest",
                &headers,
                Some(b"local_ctime=2&path=foo")
            )
        );
        assert_ne!(
            Uploads::request_key(
                "POST",
                "https://pan.baidu.com/rest",
                &headers,
                Some(b"path=foo")
            ),
            Uploads::request_key(
                "POST",
                "https://pan.baidu.com/rest",
                &headers,
                Some(b"path=bar")
            )
        );
        let headers = Headers::new();
        assert_eq!(
            Uploads::request_key(
                "POST",
                "https://drive-pc.quark.cn/pre",
                &headers,
                Some(br#"{"file_name":"a","l_created_at":1,"l_updated_at":2}"#)
            ),
            Uploads::request_key(
                "POST",
                "https://drive-pc.quark.cn/pre",
                &headers,
                Some(br#"{"file_name":"a","l_created_at":3,"l_updated_at":4}"#)
            )
        );
    }

    #[test]
    fn upload_file_ids_never_cross_native_ipc_as_unsafe_numbers() {
        let mut body =
            br#"{"data":{"fileID":9007199254740993,"fid":9007199254740995,"size":6},"code":0}"#
                .to_vec();
        preserve_upload_file_ids(&mut body);
        let value: Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(value["data"]["fileID"], "9007199254740993");
        assert_eq!(value["data"]["fid"], "9007199254740995");
        assert_eq!(value["data"]["size"], 6);
        assert_eq!(value["code"], 0);
    }
    #[test]
    fn only_confirmed_session_expiry_resets_a_protocol_session() {
        let dir = tempfile::tempdir().unwrap();
        let store = Arc::new(Downloads::open(&dir.path().join("state")).unwrap());
        let uploads = Uploads::with_vault(store, Arc::new(MemoryVault::default())).unwrap();
        let file = dir.path().join("file");
        std::fs::write(&file, b"abc").unwrap();
        uploads.grant(file.clone());
        let mut job = uploads
            .create(&account(), "root", vec![file], "refuse")
            .unwrap()
            .remove(0);
        let state =
            json!({"info":{"uploadSize":2,"up_upload_id":"synthetic-expired-session"},"file":{}});
        uploads.checkpoint(&mut job, state.clone()).unwrap();
        job.error_code = Some("UPLOAD_UNKNOWN".into());
        uploads.save(&job).unwrap();
        uploads.restart_expired(&mut job).unwrap();
        assert_eq!(uploads.state(&job).unwrap(), state);
        assert_eq!(job.offset, 2);
        job.error_code = Some("UPLOAD_SESSION_EXPIRED".into());
        uploads.save(&job).unwrap();
        uploads.restart_expired(&mut job).unwrap();
        assert_eq!(uploads.state(&job).unwrap(), json!({}));
        assert_eq!(job.offset, 0);
        assert!(job.error_code.is_none());
    }
    #[test]
    fn deleting_upload_history_never_reuses_a_public_task_identity() {
        let dir = tempfile::tempdir().unwrap();
        let store = Arc::new(Downloads::open(&dir.path().join("state")).unwrap());
        let uploads = Uploads::with_vault(store, Arc::new(MemoryVault::default())).unwrap();
        let source = dir.path().join("file");
        std::fs::write(&source, b"abc").unwrap();
        uploads.grant(source.clone());
        let mut first = uploads
            .create(&account(), "root", vec![source.clone()], "refuse")
            .unwrap()
            .remove(0);
        first.status = Status::Cancelled;
        uploads.save(&first).unwrap();
        uploads.forget(&first.id).unwrap();
        let next = uploads
            .create(&account(), "root", vec![source], "refuse")
            .unwrap()
            .remove(0);
        assert!(next.task_id > first.task_id);
        assert_ne!(next.group_id, first.group_id);
    }

    #[test]
    fn read_only_upload_posts_and_pre_http_errors_never_poison_journal() {
        for url in [
            "https://openapi.alipan.com/adrive/v1.0/openFile/get",
            "https://api.aliyundrive.com/v2/file/get",
            "https://openapi.alipan.com/adrive/v1.0/openFile/listUploadedParts",
            "https://openapi.alipan.com/adrive/v1.0/openFile/getUploadUrl",
            "https://api.aliyundrive.com/v2/async_task/get",
            "https://openapi.alipan.com/adrive/v1.0/user/getDriveInfo",
        ] {
            assert!(!Uploads::mutating("POST", url), "expected read-only: {url}");
        }
        for url in [
            "https://openapi.alipan.com/adrive/v1.0/openFile/create",
            "https://api.aliyundrive.com/adrive/v2/file/createWithFolders",
            "https://openapi.alipan.com/adrive/v1.0/openFile/complete",
        ] {
            assert!(Uploads::mutating("POST", url), "expected mutating: {url}");
        }
        for code in ["ALIYUN_WEB", "ALIYUN_OPEN_AUTH", "AUTH_EXPIRED", "ACCOUNT_ORIGIN", "OAUTH_CANCELLED"] {
            assert!(Uploads::is_pre_http_upload_error(code));
        }
        assert!(!Uploads::is_pre_http_upload_error("UPLOAD_HTTP"));
        assert!(!Uploads::is_pre_http_upload_error("HTTP_ERROR"));
    }

    #[test]
    fn clear_recoverable_unknown_clears_pending_journal_and_preserves_confirmed_state_and_123_guard() {
        let dir = tempfile::tempdir().unwrap();
        let store = Arc::new(Downloads::open(&dir.path().join("state")).unwrap());
        let vault = Arc::new(MemoryVault::default());
        let uploads = Uploads::with_vault(store.clone(), vault.clone()).unwrap();
        let file = dir.path().join("movie.mkv");
        std::fs::write(&file, b"video").unwrap();
        uploads.grant(file.clone());

        let mut aliyun_account = account();
        aliyun_account.provider_id = "aliyun".into();
        let mut ali_job = uploads
            .create(&aliyun_account, "root", vec![file.clone()], "refuse")
            .unwrap()
            .remove(0);
        let state = json!({
            "info": {"uploadSize": 128},
            "file": {},
            "journal": {
                "stuck": {"phase": "pending"},
                "ok": {"phase": "confirmed", "response": {"status": 200, "headers": {}, "base64": ""}}
            }
        });
        uploads.write_state(&mut ali_job, &state).unwrap();
        ali_job.status = Status::Failed;
        ali_job.error_code = Some("UPLOAD_UNKNOWN".into());
        uploads.save(&ali_job).unwrap();

        // Startup reopen heals non-123 stuck pending journal & UPLOAD_UNKNOWN cleanly.
        let reopened = Uploads::with_vault(store, vault).unwrap();
        let healed = reopened.get(&ali_job.id).unwrap();
        assert!(healed.error_code.is_none());
        let healed_state = reopened.state(&healed).unwrap();
        assert!(healed_state["journal"].get("stuck").is_none());
        assert_eq!(healed_state["journal"]["ok"]["phase"], "confirmed");
        assert_eq!(healed_state["info"]["uploadSize"], 128);

        // 123 completion ambiguity stays strictly guarded.
        reopened.grant(file.clone());
        let mut pan123 = account();
        pan123.provider_id = "123".into();
        let mut job123 = reopened
            .create(&pan123, "root", vec![file], "refuse")
            .unwrap()
            .remove(0);
        reopened
            .checkpoint(
                &mut job123,
                json!({"info": {"failedMessage": "上传完成确认超时"}, "file": {}}),
            )
            .unwrap();
        job123.status = Status::Failed;
        job123.error_code = Some("UPLOAD_UNKNOWN".into());
        reopened.save(&job123).unwrap();
        reopened.clear_recoverable_unknown(&mut job123).unwrap();
        assert_eq!(job123.error_code.as_deref(), Some("UPLOAD_UNKNOWN"));
    }
}
