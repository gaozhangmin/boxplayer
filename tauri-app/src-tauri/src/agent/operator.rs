use super::{
    executor::{DriveOpBackend, ExecOutcome, LiveItemStat},
    ledger::{AgentPlanAction, AgentResourceHandle},
    middleware::{redact_secrets, resolve_local_scoped_path},
    sandbox,
};
use crate::{
    accounts::Accounts,
    boxplayer::BoxPlayer,
    file_manager::{execute as exec_local_fm, name as validate_local_name, Operation as LocalOp},
    settings::AppError,
    storage::Library,
};
use serde::Serialize;
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, BTreeSet},
    path::Path,
    sync::Mutex,
};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DirtyScope {
    pub source_id: String,
    pub drive_id: String,
    pub affected_parent_ids: Vec<String>,
}

struct TargetMeta {
    source_id: String,
    provider_id: String,
    drive_id: String,
    account_id: String,
    account_identity: String,
}

fn strict_mcp_quark_snapshot(response: &Value, file_id: &str) -> Result<LiveItemStat, AppError> {
    let invalid = || AppError::new("MCP_SNAPSHOT_INVALID", "网盘实时元数据缺失或不一致，已拒绝提案", false);
    if response["ok"].as_bool() != Some(true) { return Err(invalid()); }
    let items = response["items"].as_array().filter(|items| items.len() == 1).ok_or_else(invalid)?;
    let item = &items[0];
    if item["id"].as_str() != Some(file_id) { return Err(invalid()); }
    let parent_id = item["parentId"].as_str().filter(|s| !s.is_empty()).ok_or_else(invalid)?.to_owned();
    let name = item["name"].as_str().filter(|s| !s.trim().is_empty()).ok_or_else(invalid)?.to_owned();
    let is_dir = item["isDirectory"].as_bool().ok_or_else(invalid)?;
    let size = item["size"].as_i64().filter(|v| *v >= 0).ok_or_else(invalid)?;
    Ok(LiveItemStat { file_id: file_id.to_owned(), parent_id, name, is_dir, size })
}

pub struct RealDriveOpBackend<'a> {
    pub accounts: &'a Accounts,
    pub library: &'a Library,
    pub boxplayer: Option<&'a BoxPlayer>,
    pub app: Option<&'a tauri::AppHandle>,
    touched: Mutex<BTreeMap<(String, String), BTreeSet<String>>>,
}

impl<'a> RealDriveOpBackend<'a> {
    pub fn new(
        accounts: &'a Accounts,
        library: &'a Library,
        boxplayer: Option<&'a BoxPlayer>,
        app: Option<&'a tauri::AppHandle>,
    ) -> Self {
        Self {
            accounts,
            library,
            boxplayer,
            app,
            touched: Mutex::new(BTreeMap::new()),
        }
    }

    /// MCP proposals may use only a complete live Quark response, never request/index metadata.
    pub(super) fn mcp_quark_snapshot(&self, source_id: &str, file_id: &str, parent_hint: &str) -> Result<LiveItemStat, AppError> {
        let before = sandbox::current_source_identity(self.accounts, self.library, source_id)?;
        if before.0 != "quark" {
            return Err(AppError::new("MCP_SNAPSHOT_UNSUPPORTED", "该来源不支持 MCP 实时快照", false));
        }
        let response = self.call_sidecar_drive_op(json!({"op":"stat", "platform":"quark",
            "userId":source_id, "driveId":source_id, "accountIdentity":before.1,
            "folderId":parent_hint, "fileId":file_id}))?;
        if sandbox::current_source_identity(self.accounts, self.library, source_id)? != before {
            return Err(AppError::new("AGENT_IDENTITY_STALE", "读取快照期间账号发生变化", false));
        }
        strict_mcp_quark_snapshot(&response, file_id)
    }

    fn fresh_content_hash(&self,handle:&AgentResourceHandle,limit:u64,timeout:std::time::Duration)->Result<String,AppError>{
        if let Some(app)=self.app {
            use tauri::Manager;
            let backend=app.state::<crate::commands::Backend>();
            let agent=app.state::<super::AgentState>();
            return super::hashing::fresh_sha256(&backend,&agent.ledger,handle,limit,timeout);
        }
        // Offline local backend tests do not require application state. Remote reads never fall back to a cache.
        let started=std::time::Instant::now();
        super::hashing::local_sha256(self.library,handle,limit,||{
            if started.elapsed()>=timeout {return Err(AppError::new("AGENT_HASH_TIMEOUT","内容复核超时，已阻止执行",false))}
            Ok(())
        })
    }

    pub fn drain_dirty_scopes(&self) -> Vec<DirtyScope> {
        let Ok(mut map) = self.touched.lock() else {
            return Vec::new();
        };
        let entries = std::mem::take(&mut *map);
        entries
            .into_iter()
            .map(|((source_id, drive_id), parents)| DirtyScope {
                source_id,
                drive_id,
                affected_parent_ids: parents.into_iter().collect(),
            })
            .collect()
    }

    fn record_dirty(&self, source_id: &str, drive_id: &str, parent_id: &str) {
        if let Ok(mut map) = self.touched.lock() {
            map.entry((source_id.to_string(), drive_id.to_string()))
                .or_default()
                .insert(parent_id.to_string());
        }
    }

    fn resolve_target_meta(
        &self,
        action: &AgentPlanAction,
        handle: Option<&AgentResourceHandle>,
    ) -> Result<TargetMeta, AppError> {
        if let Some(h) = handle {
            return Ok(TargetMeta {
                source_id: h.source_id.clone(),
                provider_id: h.provider_id.clone(),
                drive_id: h.drive_id.clone(),
                account_id: h.account_id.clone(),
                account_identity: h.account_identity.clone(),
            });
        }
        let scope: Value = action
            .target_scope_json
            .as_deref()
            .and_then(|raw| serde_json::from_str(raw).ok())
            .ok_or_else(|| AppError::new("AGENT_INPUT", "动作缺少目标范围或资源句柄", false))?;
        let source_id = scope["sourceId"]
            .as_str()
            .filter(|s| !s.is_empty())
            .ok_or_else(|| AppError::new("AGENT_INPUT", "目标范围缺少 sourceId", false))?
            .to_string();
        let (provider_id, account_identity) =
            sandbox::current_source_identity(self.accounts, self.library, &source_id)?;
        let drive_id = scope["driveId"]
            .as_str()
            .filter(|s| !s.is_empty())
            .unwrap_or(if provider_id == "local" { "local" } else { &source_id })
            .to_string();
        Ok(TargetMeta {
            account_id: source_id.clone(),
            source_id,
            provider_id,
            drive_id,
            account_identity,
        })
    }

    fn call_sidecar_drive_op(&self, args: Value) -> Result<Value, AppError> {
        let bp = self.boxplayer.ok_or_else(|| {
            AppError::new("BOXPLAYER_UNAVAILABLE", "网盘无界面执行器未初始化", true)
        })?;
        let runtime = tokio::runtime::Handle::try_current()
            .map_err(|_| AppError::new("AGENT_INTERNAL", "异步运行时不可用", true))?;
        let app = self.app;
        runtime.block_on(async move { bp.call_native(app, "driveOp", args).await })
    }

    fn execute_local(
        &self,
        meta: &TargetMeta,
        action: &AgentPlanAction,
        handle: Option<&AgentResourceHandle>,
        params: &Value,
    ) -> Result<ExecOutcome, AppError> {
        let root = self.library.resolve(&meta.source_id, "")?;
        match action.kind.as_str() {
            "mkdir" => {
                let parent_rel = resolve_local_parent_rel(action, handle, params);
                let name = params["name"]
                    .as_str()
                    .filter(|s| !s.trim().is_empty())
                    .ok_or_else(|| AppError::new("AGENT_INPUT", "新建文件夹缺少名称", false))?;
                validate_local_name(name)?;
                let parent_dir = resolve_local_scoped_path(&root, &parent_rel, true)?;
                let target_rel = if parent_rel.is_empty() {
                    name.to_string()
                } else {
                    format!("{parent_rel}/{name}")
                };
                if parent_dir.join(name).is_dir() {
                    self.record_dirty(&meta.source_id, &meta.drive_id, &parent_rel);
                    return Ok(ExecOutcome::Succeeded {
                        verification_json: Some(
                            json!({ "existed": true, "path": target_rel }).to_string(),
                        ),
                        created_id: Some(target_rel),
                        relocated_id: None,
                    });
                }
                let receipt = exec_local_fm(
                    self.library,
                    &meta.source_id,
                    LocalOp::CreateFolder {
                        parent: parent_rel.clone(),
                        name: name.to_string(),
                    },
                )?;
                self.record_dirty(&meta.source_id, &meta.drive_id, &parent_rel);
                Ok(ExecOutcome::Succeeded {
                    verification_json: Some(json!({ "path": receipt.path }).to_string()),
                    created_id: Some(receipt.path),
                    relocated_id: None,
                })
            }
            "rename" => {
                let h = handle.ok_or_else(|| AppError::new("AGENT_INPUT", "缺少重命名句柄", false))?;
                let from_rel = params["fileId"]
                    .as_str()
                    .filter(|s| !s.is_empty())
                    .unwrap_or(&h.file_id);
                let from_norm = normalize_local_rel(from_rel);
                let new_name = params["newName"]
                    .as_str()
                    .filter(|s| !s.trim().is_empty())
                    .ok_or_else(|| AppError::new("AGENT_INPUT", "缺少新名称", false))?;
                let receipt = exec_local_fm(
                    self.library,
                    &meta.source_id,
                    LocalOp::Rename {
                        path: from_norm.clone(),
                        name: new_name.to_string(),
                    },
                )?;
                let parent_rel = parent_of_local_rel(&from_norm);
                self.record_dirty(&meta.source_id, &meta.drive_id, &parent_rel);
                Ok(ExecOutcome::Succeeded {
                    verification_json: Some(json!({ "path": receipt.path }).to_string()),
                    created_id: None,
                    relocated_id: Some(receipt.path),
                })
            }
            "move" => {
                let h = handle.ok_or_else(|| AppError::new("AGENT_INPUT", "缺少移动句柄", false))?;
                let from_rel = params["fileId"]
                    .as_str()
                    .filter(|s| !s.is_empty())
                    .unwrap_or(&h.file_id);
                let from_norm = normalize_local_rel(from_rel);
                let raw_parent = params["targetParentId"]
                    .as_str()
                    .or_else(|| params["parentId"].as_str())
                    .unwrap_or("");
                let target_parent = normalize_local_rel(raw_parent);
                let receipt = exec_local_fm(
                    self.library,
                    &meta.source_id,
                    LocalOp::Move {
                        path: from_norm.clone(),
                        parent: target_parent.clone(),
                    },
                )?;
                let old_parent = parent_of_local_rel(&from_norm);
                self.record_dirty(&meta.source_id, &meta.drive_id, &old_parent);
                self.record_dirty(&meta.source_id, &meta.drive_id, &target_parent);
                Ok(ExecOutcome::Succeeded {
                    verification_json: Some(json!({ "path": receipt.path }).to_string()),
                    created_id: None,
                    relocated_id: Some(receipt.path),
                })
            }
            "trash" => {
                if params["reason"] == "exact_hash_duplicate" {
                    let source = handle.ok_or_else(|| AppError::new("AGENT_DUPLICATE_UNVERIFIED", "重复清理缺少句柄", false))?;
                    if params["fileId"].as_str().is_some_and(|id| id != source.file_id) {
                        return Err(AppError::new("AGENT_DUPLICATE_UNVERIFIED", "清理目标与已复核副本句柄不一致", false));
                    }
                }
                let path_rel = params["fileId"]
                    .as_str()
                    .filter(|s| !s.is_empty())
                    .or_else(|| handle.map(|h| h.file_id.as_str()))
                    .ok_or_else(|| AppError::new("AGENT_INPUT", "缺少移入回收站路径", false))?;
                let norm = normalize_local_rel(path_rel);
                let receipt = exec_local_fm(
                    self.library,
                    &meta.source_id,
                    LocalOp::Trash { path: norm.clone() },
                )?;
                let parent_rel = parent_of_local_rel(&norm);
                self.record_dirty(&meta.source_id, &meta.drive_id, &parent_rel);
                Ok(ExecOutcome::Succeeded {
                    verification_json: Some(
                        json!({ "path": receipt.path, "trashId": receipt.trash_id }).to_string(),
                    ),
                    created_id: None,
                    relocated_id: None,
                })
            }
            other => Err(AppError::new(
                "AGENT_FORBIDDEN_OPERATION",
                &format!("本地执行器不支持动作 {other}"),
                false,
            )),
        }
    }

    fn execute_cloud(
        &self,
        meta: &TargetMeta,
        action: &AgentPlanAction,
        handle: Option<&AgentResourceHandle>,
        params: &Value,
    ) -> Result<ExecOutcome, AppError> {
        let Some(platform) = map_sidecar_platform(&meta.provider_id) else {
            return Err(AppError::new(
                "AGENT_OPERATOR_UNSUPPORTED",
                &format!(
                    "{} 暂未接入无界面 DriveOperator（当前支持 local、115、123、aliyun、pikpak、quark、guangya）",
                    meta.provider_id
                ),
                false,
            ));
        };

        let request_args = match action.kind.as_str() {
            "mkdir" => {
                let parent_id = resolve_cloud_mkdir_parent(action, handle, params)?;
                let name = params["name"]
                    .as_str()
                    .filter(|s| !s.trim().is_empty())
                    .ok_or_else(|| AppError::new("AGENT_INPUT", "新建文件夹缺少名称", false))?;
                self.record_dirty(&meta.source_id, &meta.drive_id, &parent_id);
                json!({
                    "op": "mkdir",
                    "platform": platform,
                    "userId": meta.account_id,
                    "driveId": meta.drive_id,
                    "accountIdentity": meta.account_identity,
                    "folderId": parent_id,
                    "name": name,
                })
            }
            "rename" => {
                let file_id = params["fileId"]
                    .as_str()
                    .filter(|s| !s.is_empty())
                    .or_else(|| handle.map(|h| h.file_id.as_str()))
                    .ok_or_else(|| AppError::new("AGENT_INPUT", "重命名缺少 fileId", false))?;
                let new_name = params["newName"]
                    .as_str()
                    .filter(|s| !s.trim().is_empty())
                    .ok_or_else(|| AppError::new("AGENT_INPUT", "缺少新名称", false))?;
                if let Some(h) = handle {
                    self.record_dirty(&meta.source_id, &meta.drive_id, &h.parent_id);
                }
                json!({
                    "op": "rename",
                    "platform": platform,
                    "userId": meta.account_id,
                    "driveId": meta.drive_id,
                    "accountIdentity": meta.account_identity,
                    "fileId": file_id,
                    "name": new_name,
                })
            }
            "move" => {
                let file_id = params["fileId"]
                    .as_str()
                    .filter(|s| !s.is_empty())
                    .or_else(|| handle.map(|h| h.file_id.as_str()))
                    .ok_or_else(|| AppError::new("AGENT_INPUT", "移动缺少 fileId", false))?;
                let target_parent = params["targetParentId"]
                    .as_str()
                    .filter(|s| !s.is_empty())
                    .ok_or_else(|| AppError::new("AGENT_INPUT", "移动缺少 targetParentId", false))?;
                if let Some(h) = handle {
                    self.record_dirty(&meta.source_id, &meta.drive_id, &h.parent_id);
                }
                self.record_dirty(&meta.source_id, &meta.drive_id, target_parent);
                json!({
                    "op": "move",
                    "platform": platform,
                    "userId": meta.account_id,
                    "driveId": meta.drive_id,
                    "accountIdentity": meta.account_identity,
                    "fileIds": [file_id],
                    "targetDirectoryId": target_parent,
                })
            }
            "trash" => {
                let file_id = params["fileId"]
                    .as_str()
                    .filter(|s| !s.is_empty())
                    .or_else(|| handle.map(|h| h.file_id.as_str()))
                    .ok_or_else(|| AppError::new("AGENT_INPUT", "移入回收站缺少 fileId", false))?;
                if let Some(h) = handle {
                    self.record_dirty(&meta.source_id, &meta.drive_id, &h.parent_id);
                }
                json!({
                    "op": "trash",
                    "platform": platform,
                    "userId": meta.account_id,
                    "driveId": meta.drive_id,
                    "accountIdentity": meta.account_identity,
                    "fileIds": [file_id],
                })
            }
            other => {
                return Err(AppError::new(
                    "AGENT_FORBIDDEN_OPERATION",
                    &format!("网盘执行器不支持动作 {other}"),
                    false,
                ));
            }
        };

        match self.call_sidecar_drive_op(request_args) {
            Ok(result) => {
                let created_id = result["createdId"].as_str().map(str::to_owned);
                Ok(ExecOutcome::Succeeded {
                    verification_json: Some(redact_secrets(&result.to_string())),
                    created_id,
                    relocated_id: None,
                })
            }
            // A provider can create the directory before its receipt fails to parse.
            // Do not classify that ambiguous outcome as a definite failed write.
            Err(err) if err.code == "BOXPLAYER_TIMEOUT" || (action.kind == "mkdir" && err.code == "BOXPLAYER_STORAGE") => Ok(ExecOutcome::TimeoutReconcile {
                reason: redact_secrets(&err.message),
            }),
            Err(err) => Err(AppError::new(&err.code, &redact_secrets(&err.message), err.retryable)),
        }
    }
}

impl DriveOpBackend for RealDriveOpBackend<'_> {
    fn directory_is_empty(&self, handle: &AgentResourceHandle) -> Result<bool, AppError> {
        if !handle.is_dir {
            return Err(directory_verify_error("待核验对象不是目录"));
        }
        let check_identity = || -> Result<(), AppError> {
            let (provider, identity) = sandbox::current_source_identity(self.accounts, self.library, &handle.source_id)?;
            if provider != handle.provider_id || identity != handle.account_identity
                || (provider != "local" && handle.account_id != handle.source_id) {
                return Err(AppError::new("AGENT_IDENTITY_STALE", "目录所属来源身份已变化，已停止撤销", false));
            }
            Ok(())
        };
        check_identity()?;
        if handle.provider_id == "local" {
            let root = self.library.resolve(&handle.source_id, "")?;
            let path = resolve_local_scoped_path(&root, &handle.file_id, false)?;
            let mut entries = std::fs::read_dir(&path).map_err(AppError::io)?;
            // Inspect the entry Result too: an unreadable entry is unknown, not empty.
            let empty = entries.next().transpose().map_err(AppError::io)?.is_none();
            check_identity()?;
            return Ok(empty);
        }
        if !matches!(handle.provider_id.as_str(), "quark" | "guangya" | "123") {
            return Err(directory_verify_error("此来源尚无完整实时目录核验，已停止撤销"));
        }
        if handle.file_id.is_empty() || handle.file_id == "0" {
            return Err(directory_verify_error("不能以云盘根目录作为新建目录撤销目标"));
        }
        let app = self.app.ok_or_else(|| directory_verify_error("原生目录核验服务未初始化"))?;
        use tauri::Manager;
        let state = app.state::<crate::commands::Backend>();
        let runtime = tokio::runtime::Handle::try_current()
            .map_err(|_| directory_verify_error("目录核验运行时不可用"))?;
        if handle.provider_id == "123" {
            if !handle.file_id.bytes().all(|b| b.is_ascii_digit()) || handle.file_id.parse::<u64>().ok().filter(|id| *id > 0 && *id <= 9_007_199_254_740_991).is_none() {
                return Err(directory_verify_error("123 目录标识无效"));
            }
            let mut cursor: Option<i64> = None;
            let mut seen = std::collections::HashSet::new();
            for _ in 0..100 {
                let mut url = url::Url::parse("https://open-api.123pan.com/api/v2/file/list").unwrap();
                {
                    let mut query = url.query_pairs_mut();
                    query.extend_pairs([("parentFileId", handle.file_id.as_str()), ("limit", "100"), ("trashed", "0")]);
                    if let Some(value) = cursor { query.append_pair("lastFileId", &value.to_string()); }
                }
                let response = runtime.block_on(state.request(crate::gateway::HttpRequest {
                    request_id: uuid::Uuid::new_v4().to_string(), provider_id: "123".into(),
                    account_id: handle.account_id.clone(), method: "GET".into(), url: url.into(),
                    headers: crate::gateway::Headers::from([
                        ("Platform".into(), "open_platform".into()),
                        ("Cache-Control".into(), "no-cache, no-store".into()),
                    ]), body: None, timeout_ms: Some(15000), proxy: None,
                }))?;
                check_identity()?;
                match cloud123_directory_empty_page(response.status, &response.body, &handle.file_id)? {
                    Cloud123DirectoryPage::NonEmpty => return Ok(false),
                    Cloud123DirectoryPage::Empty(None) => return Ok(true),
                    Cloud123DirectoryPage::Empty(Some(next)) => {
                        if !seen.insert(next) { return Err(directory_verify_error("123 目录分页游标重复")); }
                        cursor = Some(next);
                    }
                }
            }
            return Err(directory_verify_error("123 目录分页超过核验上限"));
        }
        if handle.provider_id == "guangya" {
            let body = serde_json::to_vec(&json!({
                "parentId": handle.file_id,
                "page": 0,
                "pageSize": 1,
                "orderBy": 3,
                "sortType": 1,
                "fileTypes": [],
            }))
            .map_err(|_| directory_verify_error("目录核验请求构建失败"))?;
            let response = runtime.block_on(state.request(crate::gateway::HttpRequest {
                request_id: uuid::Uuid::new_v4().to_string(),
                provider_id: "guangya".into(),
                account_id: handle.account_id.clone(),
                method: "POST".into(),
                url: "https://api.guangyapan.com/userres/v1/file/get_file_list".into(),
                headers: crate::gateway::Headers::from([
                    ("Content-Type".into(), "application/json".into()),
                    ("Cache-Control".into(), "no-cache, no-store".into()),
                ]),
                body: Some(body),
                timeout_ms: Some(15000),
                proxy: None,
            }))?;
            check_identity()?;
            return guangya_directory_empty_response(response.status, &response.body);
        }
        let mut url = url::Url::parse("https://drive-pc.quark.cn/1/clouddrive/file/sort").unwrap();
        url.query_pairs_mut().extend_pairs([
            ("pr", "ucpro"), ("fr", "pc"), ("pdir_fid", handle.file_id.as_str()),
            ("_page", "1"), ("_size", "1"), ("_fetch_total", "1"),
            ("_sort", "file_type:asc,updated_at:desc"),
        ]);
        let response = runtime.block_on(state.request(crate::gateway::HttpRequest {
            request_id: uuid::Uuid::new_v4().to_string(), provider_id: "quark".into(),
            account_id: handle.account_id.clone(), method: "GET".into(), url: url.into(),
            headers: crate::gateway::Headers::from([
                ("User-Agent".into(), "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36".into()),
                ("Origin".into(), "https://pan.quark.cn".into()),
                ("Referer".into(), "https://pan.quark.cn/".into()),
                ("Cache-Control".into(), "no-cache, no-store".into()),
            ]), body: None, timeout_ms: Some(15000), proxy: None,
        }))?;
        check_identity()?;
        quark_directory_empty_response(response.status, &response.body)
    }

    fn verify_duplicate_snapshot(&self, handle: &AgentResourceHandle, expected: &str) -> Result<bool, AppError> {
        self.fresh_content_hash(handle,super::hashing::MAX_FILE_BYTES,super::hashing::REMOTE_FILE_TIMEOUT)
            .map(|hash|hash.eq_ignore_ascii_case(expected))
    }
    fn verify_content_snapshot(&self, handle: &AgentResourceHandle, expected: &str) -> Result<bool, AppError> {
        self.fresh_content_hash(handle,super::hashing::MAX_DOCUMENT_BYTES,super::hashing::DOCUMENT_TIMEOUT)
            .map(|hash|hash.eq_ignore_ascii_case(expected))
    }

    fn stat_item(&self, handle: &AgentResourceHandle) -> Result<Option<LiveItemStat>, AppError> {
        if handle.provider_id == "local" {
            let root = self.library.resolve(&handle.source_id, "")?;
            let rel = normalize_local_rel(&handle.file_id);
            let Ok(path) = resolve_local_scoped_path(&root, &rel, false) else {
                return Ok(None);
            };
            let meta = std::fs::symlink_metadata(&path).map_err(AppError::io)?;
            let name = path
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_default();
            let actual_parent = parent_of_local_rel(&rel);
            let parent_id = if normalize_local_rel(&handle.parent_id) == actual_parent {
                handle.parent_id.clone()
            } else {
                actual_parent
            };
            return Ok(Some(LiveItemStat {
                file_id: handle.file_id.clone(),
                parent_id,
                name,
                is_dir: meta.is_dir(),
                size: meta.len() as i64,
            }));
        }

        let Some(platform) = map_sidecar_platform(&handle.provider_id) else {
            return Err(AppError::new(
                "AGENT_OPERATOR_UNSUPPORTED",
                &format!("{} 暂未接入无界面 DriveOperator", handle.provider_id),
                false,
            ));
        };
        let res = self.call_sidecar_drive_op(json!({
            "op": "stat",
            "platform": platform,
            "userId": handle.account_id,
            "driveId": handle.drive_id,
            "accountIdentity": handle.account_identity,
            "folderId": handle.parent_id,
            "fileId": handle.file_id,
        }))?;
        let Some(item) = res["items"].as_array().and_then(|arr| arr.first()) else {
            return Ok(None);
        };
        let parent_id = item["parentId"]
            .as_str()
            .filter(|s| !s.is_empty())
            .unwrap_or(&handle.parent_id)
            .to_string();
        Ok(Some(LiveItemStat {
            file_id: item["id"].as_str().unwrap_or(&handle.file_id).to_string(),
            parent_id,
            name: item["name"].as_str().unwrap_or("").to_string(),
            is_dir: item["isDirectory"].as_bool().unwrap_or(handle.is_dir),
            size: item["size"].as_i64().unwrap_or(handle.size),
        }))
    }

    fn execute_action(
        &self,
        action: &AgentPlanAction,
        handle: Option<&AgentResourceHandle>,
    ) -> Result<ExecOutcome, AppError> {
        if action.kind == "import_share" {
            return super::share_import::execute(self, action);
        }
        let meta = self.resolve_target_meta(action, handle)?;
        let params: Value = serde_json::from_str(&action.params_json).unwrap_or_else(|_| json!({}));
        if meta.provider_id == "local" {
            self.execute_local(&meta, action, handle, &params)
        } else {
            self.execute_cloud(&meta, action, handle, &params)
        }
    }

    fn verify_action_landed(
        &self,
        action: &AgentPlanAction,
        handle: Option<&AgentResourceHandle>,
    ) -> Result<bool, AppError> {
        if action.kind == "import_share" {
            return super::share_import::verify(self, action);
        }
        let meta = self.resolve_target_meta(action, handle)?;
        let params: Value = serde_json::from_str(&action.params_json).unwrap_or_else(|_| json!({}));
        if meta.provider_id == "local" {
            let Some(h) = handle else {
                return Ok(false);
            };
            let root = self.library.resolve(&meta.source_id, "")?;
            let rel = normalize_local_rel(&h.file_id);
            let parent_rel = parent_of_local_rel(&rel);
            let expected_rel = match action.kind.as_str() {
                "rename" => {
                    let new_name = params["newName"].as_str().unwrap_or("");
                    if parent_rel.is_empty() {
                        new_name.to_string()
                    } else {
                        format!("{parent_rel}/{new_name}")
                    }
                }
                "move" => {
                    let target_parent = normalize_local_rel(params["targetParentId"].as_str().unwrap_or(""));
                    if target_parent.is_empty() {
                        h.name.clone()
                    } else {
                        format!("{target_parent}/{}", h.name)
                    }
                }
                _ => return Ok(false),
            };
            return Ok(resolve_local_scoped_path(&root, &expected_rel, false).is_ok());
        }

        let Some(platform) = map_sidecar_platform(&meta.provider_id) else {
            return Ok(false);
        };
        let Some(h) = handle else {
            return Ok(false);
        };
        let check_parent = match action.kind.as_str() {
            "move" => params["targetParentId"].as_str().unwrap_or(&h.parent_id),
            _ => &h.parent_id,
        };
        let res = self.call_sidecar_drive_op(json!({
            "op": "stat",
            "platform": platform,
            "userId": meta.account_id,
            "driveId": meta.drive_id,
            "accountIdentity": meta.account_identity,
            "folderId": check_parent,
            "fileId": h.file_id,
        }))?;
        let Some(item) = res["items"].as_array().and_then(|arr| arr.first()) else {
            return Ok(false);
        };
        if action.kind == "rename" {
            return Ok(item["name"].as_str() == params["newName"].as_str());
        }
        Ok(res["ok"].as_bool().unwrap_or(false))
    }
}

fn map_sidecar_platform(provider_id: &str) -> Option<&'static str> {
    match provider_id {
        "115" | "drive115" => Some("115"),
        "123" | "cloud123" | "123pan" => Some("cloud123"),
        "aliyun" | "ali" | "alipan" => Some("aliyun"),
        "pikpak" => Some("pikpak"),
        "quark" => Some("quark"),
        "guangya" => Some("guangya"),
        _ => None,
    }
}

fn normalize_local_rel(raw: &str) -> String {
    let trimmed = raw.trim();
    let decoded = if trimmed.starts_with("local-dir:") && trimmed.ends_with(':') {
        &trimmed[10..trimmed.len() - 1]
    } else {
        trimmed
    };
    if matches!(decoded, "" | "." | "root" | "backup_root") {
        String::new()
    } else {
        decoded.trim_start_matches('/').to_string()
    }
}

fn directory_verify_error(message: &str) -> AppError {
    AppError::new("AGENT_UNDO_VERIFY_UNAVAILABLE", message, false)
}

#[derive(Debug, PartialEq, Eq)]
enum Cloud123DirectoryPage { NonEmpty, Empty(Option<i64>) }

fn cloud123_directory_empty_page(status: u16, body: &[u8], parent: &str) -> Result<Cloud123DirectoryPage, AppError> {
    let invalid = || directory_verify_error("123 目录响应无效，无法确认目录为空");
    if status != 200 { return Err(invalid()); }
    let value: Value = serde_json::from_slice(body).map_err(|_| invalid())?;
    if value["code"].as_i64() != Some(0) { return Err(invalid()); }
    let data = value.get("data").and_then(Value::as_object).ok_or_else(invalid)?;
    let rows = data.get("fileList").and_then(Value::as_array).ok_or_else(invalid)?;
    let last = data.get("lastFileId").and_then(Value::as_i64).filter(|id| *id >= -1 && *id <= 9_007_199_254_740_991).ok_or_else(invalid)?;
    if rows.is_empty() && last >= 0 { return Err(invalid()); }
    let mut ids = std::collections::HashSet::new();
    let mut has_live = false;
    for row in rows {
        let id = row.get("fileId").and_then(Value::as_u64).filter(|id| *id > 0 && *id <= 9_007_199_254_740_991).ok_or_else(invalid)?;
        let row_parent = row.get("parentFileId").and_then(Value::as_u64).ok_or_else(invalid)?;
        let trashed = row.get("trashed").and_then(Value::as_i64).filter(|s| *s == 0 || *s == 1).ok_or_else(invalid)?;
        if row_parent.to_string() != parent || !ids.insert(id) { return Err(invalid()); }
        has_live |= trashed == 0;
    }
    if has_live { Ok(Cloud123DirectoryPage::NonEmpty) } else { Ok(Cloud123DirectoryPage::Empty((last >= 0).then_some(last))) }
}

fn quark_directory_empty_response(status: u16, body: &[u8]) -> Result<bool, AppError> {
    if status != 200 {
        return Err(directory_verify_error("目录读取失败，无法确认目录为空"));
    }
    let value: Value = serde_json::from_slice(body)
        .map_err(|_| directory_verify_error("目录响应格式无效"))?;
    if value["code"].as_i64() != Some(0)
        || value.get("status").is_some_and(|s| s.as_i64() != Some(200)) {
        return Err(directory_verify_error("目录服务未返回明确成功状态"));
    }
    let items = value["data"]["list"].as_array()
        .ok_or_else(|| directory_verify_error("目录响应缺少真实列表"))?;
    if !items.is_empty() {
        return Ok(false);
    }
    // An empty page alone is not evidence of an empty directory. Require the
    // provider's fetched total, including when pagination is truncated/unknown.
    if value["metadata"]["_total"].as_u64() != Some(0) {
        return Err(directory_verify_error("目录总数未确认为空，已停止撤销"));
    }
    Ok(true)
}

fn guangya_directory_empty_response(status: u16, body: &[u8]) -> Result<bool, AppError> {
    if status != 200 {
        return Err(directory_verify_error("目录读取失败，无法确认目录为空"));
    }
    let value: Value = serde_json::from_slice(body)
        .map_err(|_| directory_verify_error("目录响应格式无效"))?;
    let code = value.get("code").and_then(|c| {
        c.as_i64()
            .or_else(|| c.as_str().and_then(|s| s.trim().parse::<i64>().ok()))
    });
    let msg = value.get("msg").and_then(Value::as_str).unwrap_or("");
    let ok_msg = msg.is_empty() || msg.eq_ignore_ascii_case("success");
    let has_explicit_ok = code == Some(0) || msg.eq_ignore_ascii_case("success");
    if !has_explicit_ok || code.is_some_and(|c| c != 0) || !ok_msg {
        return Err(directory_verify_error("目录服务未返回明确成功状态"));
    }
    let data = value
        .get("data")
        .and_then(Value::as_object)
        .ok_or_else(|| directory_verify_error("目录响应缺少真实数据"))?;
    if let Some(list) = data.get("list") {
        if let Some(items) = list.as_array() {
            if !items.is_empty() {
                return Ok(false);
            }
        } else if !list.is_null() {
            return Err(directory_verify_error("目录响应列表格式无效"));
        }
    }
    if data.get("hasMore").and_then(Value::as_bool) == Some(true) {
        return Err(directory_verify_error("目录分页未结束，无法确认目录为空"));
    }
    let total = match data.get("total") {
        None | Some(Value::Null) => None,
        Some(v) => Some(
            v.as_u64()
                .or_else(|| v.as_str().and_then(|s| s.trim().parse::<u64>().ok()))
                .ok_or_else(|| directory_verify_error("目录总数格式无效，已停止撤销"))?,
        ),
    };
    if total.is_some_and(|n| n > 0) {
        return Err(directory_verify_error("目录总数未确认为空，已停止撤销"));
    }
    // Accept explicit `list: []`, explicit `total: 0`, or protobuf-omitted empty `data: {}`.
    let explicit_empty = data.get("list").and_then(Value::as_array).is_some_and(|a| a.is_empty())
        || total == Some(0)
        || data.is_empty();
    if !explicit_empty {
        return Err(directory_verify_error("目录响应缺少真实列表，无法确认目录为空"));
    }
    Ok(true)
}

fn parent_of_local_rel(rel: &str) -> String {
    Path::new(rel)
        .parent()
        .map(|p| p.to_string_lossy().replace('\\', "/"))
        .unwrap_or_default()
}

fn resolve_local_parent_rel(
    action: &AgentPlanAction,
    handle: Option<&AgentResourceHandle>,
    params: &Value,
) -> String {
    if let Some(p) = params["parentId"].as_str() {
        return normalize_local_rel(p);
    }
    if let Some(raw) = &action.target_scope_json {
        if let Ok(scope) = serde_json::from_str::<Value>(raw) {
            if let Some(p) = scope["parentId"].as_str() {
                return normalize_local_rel(p);
            }
        }
    }
    handle
        .map(|h| normalize_local_rel(&h.file_id))
        .unwrap_or_default()
}

fn resolve_cloud_mkdir_parent(action: &AgentPlanAction, handle: Option<&AgentResourceHandle>, params: &Value) -> Result<String, AppError> {
    let scope = action.target_scope_json.as_deref().map(serde_json::from_str::<Value>).transpose()
        .map_err(|_| AppError::new("AGENT_INPUT", "新建目录范围无效", false))?;
    Ok(params["parentId"].as_str().or_else(|| handle.map(|h| h.file_id.as_str()))
        .or_else(|| scope.as_ref().and_then(|value| value["parentId"].as_str())).unwrap_or("0").to_string())
}

#[cfg(test)]
mod tests {
    #[test]
    fn cloud_mkdir_uses_approved_scope_without_a_handle() {
        use super::*;
        let action = AgentPlanAction {
            id: "a".into(), plan_id: "p".into(), seq: 0, kind: "mkdir".into(),
            permission_level: "L2".into(), selected_by_user: true, source_handle_id: None,
            target_scope_json: Some(json!({"parentId":"approved-parent"}).to_string()),
            params_json: "{}".into(), inverse_op_json: None, idempotency_key: "k".into(),
        };
        assert_eq!(resolve_cloud_mkdir_parent(&action, None, &json!({"name":"test"})).unwrap(), "approved-parent");
    }
    use super::*;
    use crate::agent::{
        executor::{execute_approved_plan, undo_plan_execution},
        ledger::AgentLedger,
        middleware::RunBudgetTracker,
        sandbox::HandleIssueItem,
    };
    use std::time::Duration;

    #[test]
    fn cloud123_empty_page_rejects_ambiguous_or_wrong_scope_and_filters_trashed() {
        let parse = |value: Value| cloud123_directory_empty_page(200, &serde_json::to_vec(&value).unwrap(), "42");
        assert_eq!(parse(json!({"code":0,"data":{"fileList":[],"lastFileId":-1}})).unwrap(), Cloud123DirectoryPage::Empty(None));
        assert_eq!(parse(json!({"code":0,"data":{"fileList":[{"fileId":7,"parentFileId":42,"trashed":1}],"lastFileId":7}})).unwrap(), Cloud123DirectoryPage::Empty(Some(7)));
        assert_eq!(parse(json!({"code":0,"data":{"fileList":[{"fileId":7,"parentFileId":42,"trashed":0}],"lastFileId":-1}})).unwrap(), Cloud123DirectoryPage::NonEmpty);
        for value in [
            json!({"code":0,"data":{"fileList":[{"fileId":7,"parentFileId":41,"trashed":0}],"lastFileId":-1}}),
            json!({"code":0,"data":{"fileList":[{"fileId":7,"parentFileId":42}],"lastFileId":-1}}),
            json!({"code":0,"data":{"fileList":[],"lastFileId":7}}),
            json!({"code":1,"data":{"fileList":[],"lastFileId":-1}}),
        ] { assert!(parse(value).is_err()); }
        assert!(cloud123_directory_empty_page(429, b"{}", "42").is_err());
    }

    #[test]
    fn import_share_execute_dispatches_without_source_handle_and_rejects_missing_app() {
        assert_import_share_dispatch_without_app(false);
    }

    #[test]
    fn import_share_recovery_dispatches_without_source_handle_and_rejects_missing_app() {
        assert_import_share_dispatch_without_app(true);
    }

    fn assert_import_share_dispatch_without_app(recovery: bool) {
        let dir = tempfile::tempdir().unwrap();
        let accounts = Accounts::open(dir.path()).unwrap();
        let library = Library::open(dir.path()).unwrap();
        let backend = RealDriveOpBackend::new(&accounts, &library, None, None);
        // Share imports have their own approved snapshot, not a normal source file handle.
        let action = AgentPlanAction {
            id: "share-action".into(), plan_id: "share-plan".into(), seq: 1,
            kind: "import_share".into(), permission_level: "L2".into(), selected_by_user: true,
            source_handle_id: None, target_scope_json: None, params_json: "{}".into(),
            inverse_op_json: None, idempotency_key: "share-dispatch".into(),
        };
        let error = if recovery {
            backend.verify_action_landed(&action, None).unwrap_err()
        } else {
            backend.execute_action(&action, None).unwrap_err()
        };
        assert_eq!(error.code, "AGENT_SHARE_IMPORT");
        assert_eq!(error.message, "分享执行需要原生主窗运行环境");
        assert!(!error.retryable);
        assert!(backend.drain_dirty_scopes().is_empty());
    }

    #[test]
    fn undo_directory_quark_requires_explicit_success_and_complete_zero_total() {
        let empty = json!({"status":200,"code":0,"data":{"list":[]},"metadata":{"_total":0}});
        assert!(quark_directory_empty_response(200, &serde_json::to_vec(&empty).unwrap()).unwrap());
        let nonempty = json!({"status":200,"code":0,"data":{"list":[{"fid":"child"}]},"metadata":{"_total":120}});
        assert!(!quark_directory_empty_response(200, &serde_json::to_vec(&nonempty).unwrap()).unwrap());
        for response in [
            json!({}), json!({"code":401,"data":{"list":[]},"metadata":{"_total":0}}),
            json!({"code":0,"status":500,"data":{"list":[]},"metadata":{"_total":0}}),
            json!({"code":0,"data":{},"metadata":{"_total":0}}),
            json!({"code":0,"data":{"list":[]}}),
            json!({"code":0,"data":{"list":[]},"metadata":{"_total":1}}),
            json!({"code":0,"data":{"list":[]},"metadata":{"_total":"0"}}),
        ] {
            assert_eq!(quark_directory_empty_response(200, &serde_json::to_vec(&response).unwrap()).unwrap_err().code,
                "AGENT_UNDO_VERIFY_UNAVAILABLE", "{response}");
        }
        assert!(quark_directory_empty_response(401, &serde_json::to_vec(&empty).unwrap()).is_err());
        assert!(quark_directory_empty_response(200, b"truncated").is_err());
    }

    #[test]
    fn undo_directory_guangya_requires_explicit_success_and_empty_listing() {
        for empty in [
            json!({"code":0,"msg":"success","data":{"list":[],"total":0}}),
            json!({"code":0,"msg":"","data":{"list":[]}}),
            json!({"code":0,"msg":"success","data":{}}),
        ] {
            assert!(guangya_directory_empty_response(200, &serde_json::to_vec(&empty).unwrap()).unwrap());
        }
        let nonempty = json!({"code":0,"msg":"success","data":{"list":[{"fileId":"child"}],"total":1}});
        assert!(!guangya_directory_empty_response(200, &serde_json::to_vec(&nonempty).unwrap()).unwrap());
        for bad in [
            json!({}),
            json!({"code":110,"msg":"auth expired","data":{"list":[],"total":0}}),
            json!({"code":0,"msg":"error","data":{"list":[],"total":0}}),
            json!({"code":0,"msg":"success","data":{"list":[],"total":1}}),
            json!({"code":0,"msg":"success","data":{"list":[],"hasMore":true}}),
            json!({"code":0,"msg":"success","data":{"unexpected":"shape"}}),
        ] {
            assert_eq!(
                guangya_directory_empty_response(200, &serde_json::to_vec(&bad).unwrap()).unwrap_err().code,
                "AGENT_UNDO_VERIFY_UNAVAILABLE",
                "{bad}"
            );
        }
        assert!(guangya_directory_empty_response(500, b"{}").is_err());
        assert!(guangya_directory_empty_response(200, b"truncated").is_err());
    }

    #[test]
    fn undo_directory_local_reads_live_children_and_rejects_unknown_or_changed_identity() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("files");
        std::fs::create_dir_all(root.join("created")).unwrap();
        let accounts = Accounts::open(dir.path()).unwrap();
        let library = Library::open(dir.path()).unwrap();
        let source = library.add_source(&root).unwrap();
        let (_, identity) = sandbox::current_source_identity(&accounts, &library, &source.id).unwrap();
        let mut handle = AgentResourceHandle {
            handle_id: "created-inverse".into(), run_id: "run".into(), source_id: source.id.clone(),
            account_id: source.id, account_identity: identity, provider_id: "local".into(),
            drive_id: "local".into(), file_id: "created".into(), parent_id: "".into(),
            name: "created".into(), is_dir: true, size: 0, modified: None, content_hash: None, issued_at: 0,
        };
        let backend = RealDriveOpBackend::new(&accounts, &library, None, None);
        assert!(backend.directory_is_empty(&handle).unwrap());
        std::fs::write(root.join("created/unique.txt"), b"keep me").unwrap();
        assert!(!backend.directory_is_empty(&handle).unwrap());
        std::fs::remove_file(root.join("created/unique.txt")).unwrap();
        assert!(backend.directory_is_empty(&handle).unwrap());
        std::fs::remove_dir(root.join("created")).unwrap();
        assert!(backend.directory_is_empty(&handle).is_err());
        std::fs::write(root.join("created"), b"not a directory").unwrap();
        assert!(backend.directory_is_empty(&handle).is_err());
        handle.account_identity = "old identity".into();
        assert_eq!(backend.directory_is_empty(&handle).unwrap_err().code, "AGENT_IDENTITY_STALE");
        assert!(backend.drain_dirty_scopes().is_empty());
    }

    #[test]
    fn hygiene_duplicate_trash_rechecks_both_real_files_and_never_uses_cached_hashes() {
        use std::cell::Cell;
        struct Probe<'a> { real: RealDriveOpBackend<'a>, writes: Cell<usize> }
        impl DriveOpBackend for Probe<'_> {
            fn stat_item(&self, h: &AgentResourceHandle) -> Result<Option<LiveItemStat>, AppError> { self.real.stat_item(h) }
            fn verify_duplicate_snapshot(&self, h: &AgentResourceHandle, expected: &str) -> Result<bool, AppError> { self.real.verify_duplicate_snapshot(h, expected) }
            fn execute_action(&self, _: &AgentPlanAction, _: Option<&AgentResourceHandle>) -> Result<ExecOutcome, AppError> {
                self.writes.set(self.writes.get() + 1);
                Ok(ExecOutcome::Succeeded { verification_json: None, created_id: None, relocated_id: None })
            }
            fn verify_action_landed(&self, _: &AgentPlanAction, _: Option<&AgentResourceHandle>) -> Result<bool, AppError> { Ok(true) }
        }
        for scenario in ["unchanged", "duplicate_changed", "keep_changed", "both_changed", "keep_missing", "keep_selected", "missing_binding", "foreign_keep", "wrong_target", "missing_hash", "same_keep"] {
            let dir = tempfile::tempdir().unwrap();
            let root = dir.path().join("files");
            std::fs::create_dir_all(&root).unwrap();
            for name in ["duplicate.txt", "keep.txt"] { std::fs::write(root.join(name), b"AAAA").unwrap(); }
            let ledger = AgentLedger::open(dir.path()).unwrap();
            let accounts = Accounts::open(dir.path()).unwrap();
            let library = Library::open(dir.path()).unwrap();
            let source = library.add_source(&root).unwrap();
            let session = ledger.create_session("hygiene", "workspace", None, false).unwrap();
            let run = ledger.begin_run(&session.id, None, "organize_diff", "{}").unwrap();
            let items: Vec<_> = ["duplicate.txt", "keep.txt"].iter().map(|name| HandleIssueItem {
                source_id: source.id.clone(), drive_id: source.id.clone(), file_id: name.to_string(), parent_id: "".into(),
                name: name.to_string(), is_dir: false, size: 4, modified: None, content_hash: Some("same-cached-hash".into()),
            }).collect();
            let handles = sandbox::issue_handles(&ledger, &accounts, &library, &run.id, &items).unwrap();
            let digests = super::super::hashing::hash_handles(&ledger, &accounts, &library, &run.id, &handles.iter().map(|h| h.handle_id.clone()).collect::<Vec<_>>()).unwrap();
            let mut params = json!({"reason":"exact_hash_duplicate", "contentSha256":digests[0].sha256, "keptHandleId":handles[1].handle_id});
            if scenario == "missing_binding" { params.as_object_mut().unwrap().remove("keptHandleId"); }
            if scenario == "wrong_target" { params["fileId"] = json!("keep.txt"); }
            if scenario == "missing_hash" { params.as_object_mut().unwrap().remove("contentSha256"); }
            if scenario == "same_keep" { params["keptHandleId"] = json!(handles[0].handle_id); }
            if scenario == "foreign_keep" {
                let other_session = ledger.create_session("other hash", "workspace", None, false).unwrap();
                let other = ledger.begin_run(&other_session.id, None, "organize_diff", "{}").unwrap();
                let foreign = sandbox::issue_handles(&ledger, &accounts, &library, &other.id, &items[1..]).unwrap();
                params["keptHandleId"] = json!(foreign[0].handle_id);
            }
            let action = AgentPlanAction {
                id: String::new(), plan_id: String::new(), seq: 1, kind: "trash".into(), permission_level: "L3".into(), selected_by_user: true,
                source_handle_id: Some(handles[0].handle_id.clone()), target_scope_json: None,
                params_json: params.to_string(), inverse_op_json: None, idempotency_key: "hygiene-dup".into(),
            };
            let mut requested = vec![action.clone()];
            if scenario == "keep_selected" {
                let mut keep_action = action;
                keep_action.seq = 2;
                keep_action.source_handle_id = Some(handles[1].handle_id.clone());
                keep_action.params_json = "{}".into();
                keep_action.idempotency_key = "hygiene-keep".into();
                requested.push(keep_action);
            }
            let (plan, actions) = ledger.save_plan(&run.id, "hygiene-hash", "Hygiene", "bounded", "L3", &requested).unwrap();
            if ["duplicate_changed", "both_changed"].contains(&scenario) { std::fs::write(root.join("duplicate.txt"), b"BBBB").unwrap(); }
            if ["keep_changed", "both_changed"].contains(&scenario) { std::fs::write(root.join("keep.txt"), b"BBBB").unwrap(); }
            if scenario == "keep_missing" { std::fs::remove_file(root.join("keep.txt")).unwrap(); }
            let backend = Probe { real: RealDriveOpBackend::new(&accounts, &library, None, None), writes: Cell::new(0) };
            let result = execute_approved_plan(&ledger, &accounts, &library, &RunBudgetTracker::new(10, Duration::ZERO), &backend,
                &plan.id, "hygiene-hash", &actions.iter().map(|a| a.id.clone()).collect::<Vec<_>>());
            if scenario == "unchanged" { assert!(result.is_ok(), "{scenario}: {result:?}"); assert_eq!(backend.writes.get(), 1); }
            else { assert!(result.is_err(), "{scenario}"); assert_eq!(backend.writes.get(), 0, "{scenario}"); }
            assert!(root.join("duplicate.txt").exists()); // probe never touches the OS recycle bin
        }
    }

    #[test]
    fn document_digest_preflight_rejects_same_size_replacement_and_undo_checks_content() {
        use sha2::{Digest, Sha256};
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("docs");
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(root.join("notes.md"), b"AAAA").unwrap();
        let ledger = AgentLedger::open(dir.path()).unwrap();
        let accounts = Accounts::open(dir.path()).unwrap();
        let library = Library::open(dir.path()).unwrap();
        let source = library.add_source(&root).unwrap();
        let session = ledger.create_session("digest regression", "workspace", None, false).unwrap();
        let identities = sandbox::snapshot_account_identities(&accounts, &library, &[source.id.clone()]).unwrap();
        let run = ledger.begin_run(&session.id, None, "doc_insight", &serde_json::to_string(&identities).unwrap()).unwrap();
        let handles = sandbox::issue_handles(&ledger, &accounts, &library, &run.id, &[HandleIssueItem {
            source_id: source.id.clone(), drive_id: "local".into(), file_id: "notes.md".into(),
            parent_id: "".into(), name: "notes.md".into(), is_dir: false, size: 4, modified: None, content_hash: None,
        }]).unwrap();
        let expected = format!("{:x}", Sha256::digest(b"AAAA"));
        let action = AgentPlanAction {
            id: String::new(), plan_id: String::new(), seq: 1, kind: "rename".into(), permission_level: "L2".into(), selected_by_user: true,
            source_handle_id: Some(handles[0].handle_id.clone()), target_scope_json: Some(json!({"sourceId":source.id,"providerId":"local","driveId":"local","parentId":""}).to_string()),
            params_json: json!({"newName":"summary.md","contentSha256":expected}).to_string(), inverse_op_json: None, idempotency_key: "digest-rename".into(),
        };
        let (plan, actions) = ledger.save_plan(&run.id, "digest-hash", "Document rename", "digest-bound", "L2", &[action]).unwrap();
        let backend = RealDriveOpBackend::new(&accounts, &library, None, None);
        let budget = RunBudgetTracker::new(10, Duration::ZERO);
        std::fs::write(root.join("notes.md"), b"BBBB").unwrap();
        let err = execute_approved_plan(&ledger, &accounts, &library, &budget, &backend, &plan.id, "digest-hash", &[actions[0].id.clone()]).unwrap_err();
        assert_eq!(err.code, "AGENT_PREFLIGHT_STALE");
        assert!(!root.join("summary.md").exists());
        assert_eq!(std::fs::read(root.join("notes.md")).unwrap(), b"BBBB");

        // A new valid run can execute, but same-size content replacement then blocks Undo.
        std::fs::write(root.join("notes.md"), b"AAAA").unwrap();
        let run2 = ledger.begin_run(&session.id, None, "doc_insight", &serde_json::to_string(&identities).unwrap()).unwrap();
        let handles2 = sandbox::issue_handles(&ledger, &accounts, &library, &run2.id, &[HandleIssueItem {
            source_id: source.id, drive_id: "local".into(), file_id: "notes.md".into(), parent_id: "".into(), name: "notes.md".into(),
            is_dir: false, size: 4, modified: None, content_hash: None,
        }]).unwrap();
        let mut action2 = actions[0].clone();
        action2.id.clear();
        action2.plan_id.clear();
        action2.source_handle_id = Some(handles2[0].handle_id.clone());
        action2.idempotency_key = "digest-rename-2".into();
        let (plan2, actions2) = ledger.save_plan(&run2.id, "digest-hash-2", "Document rename", "digest-bound", "L2", &[action2]).unwrap();
        execute_approved_plan(&ledger, &accounts, &library, &budget, &backend, &plan2.id, "digest-hash-2", &[actions2[0].id.clone()]).unwrap();
        std::fs::write(root.join("summary.md"), b"CCCC").unwrap();
        let err = undo_plan_execution(&ledger, &accounts, &library, &backend, &plan2.id).unwrap_err();
        assert_eq!(err.code, "AGENT_UNDO_STALE");
        assert_eq!(std::fs::read(root.join("summary.md")).unwrap(), b"CCCC");
        assert!(!root.join("notes.md").exists());
    }

    #[test]
    fn local_backend_executes_mkdir_rename_move_and_full_undo() {
        let dir = tempfile::tempdir().unwrap();
        let media_root = dir.path().join("media");
        std::fs::create_dir_all(&media_root).unwrap();
        std::fs::write(media_root.join("raw.ep01.mkv"), b"video-bytes").unwrap();

        let ledger = AgentLedger::open(dir.path()).unwrap();
        let accounts = Accounts::open(dir.path()).unwrap();
        let library = Library::open(dir.path()).unwrap();
        let src = library.add_source(&media_root).unwrap();

        let sess = ledger.create_session("local organize", "workspace", None, false).unwrap();
        let snap = sandbox::snapshot_account_identities(&accounts, &library, std::slice::from_ref(&src.id)).unwrap();
        let run = ledger
            .begin_run(&sess.id, None, "organize_diff", &serde_json::to_string(&snap).unwrap())
            .unwrap();
        let handles = sandbox::issue_handles(
            &ledger,
            &accounts,
            &library,
            &run.id,
            &[HandleIssueItem {
                source_id: src.id.clone(),
                drive_id: "local".into(),
                file_id: "raw.ep01.mkv".into(),
                parent_id: "".into(),
                name: "raw.ep01.mkv".into(),
                is_dir: false,
                size: 11,
                modified: None,
                content_hash: None,
            }],
        )
        .unwrap();

        let target_scope = json!({
            "sourceId": src.id,
            "providerId": "local",
            "driveId": "local",
            "parentId": "",
        })
        .to_string();

        let (plan, actions) = ledger
            .save_plan(
                &run.id,
                "h_local_1",
                "本地整理归档",
                "创建目录 -> 重命名 -> 归档并支持整单撤销",
                "L2",
                &[
                    AgentPlanAction {
                        id: String::new(),
                        plan_id: String::new(),
                        seq: 1,
                        kind: "mkdir".into(),
                        permission_level: "L2".into(),
                        selected_by_user: true,
                        source_handle_id: None,
                        target_scope_json: Some(target_scope.clone()),
                        params_json: "{\"parentId\":\"\",\"name\":\"Season 1\",\"dirKey\":\"season_1\"}".into(),
                        inverse_op_json: None,
                        idempotency_key: "local_k1".into(),
                    },
                    AgentPlanAction {
                        id: String::new(),
                        plan_id: String::new(),
                        seq: 2,
                        kind: "rename".into(),
                        permission_level: "L2".into(),
                        selected_by_user: true,
                        source_handle_id: Some(handles[0].handle_id.clone()),
                        target_scope_json: Some(target_scope.clone()),
                        params_json: "{\"newName\":\"Show - S01E01.mkv\"}".into(),
                        inverse_op_json: None,
                        idempotency_key: "local_k2".into(),
                    },
                    AgentPlanAction {
                        id: String::new(),
                        plan_id: String::new(),
                        seq: 3,
                        kind: "move".into(),
                        permission_level: "L2".into(),
                        selected_by_user: true,
                        source_handle_id: Some(handles[0].handle_id.clone()),
                        target_scope_json: Some(target_scope),
                        params_json: "{\"targetDirRef\":\"season_1\"}".into(),
                        inverse_op_json: None,
                        idempotency_key: "local_k3".into(),
                    },
                ],
            )
            .unwrap();

        let backend = RealDriveOpBackend::new(&accounts, &library, None, None);
        let budget = RunBudgetTracker::new(10, Duration::ZERO);
        let selected: Vec<String> = actions.iter().map(|a| a.id.clone()).collect();
        let report = execute_approved_plan(
            &ledger,
            &accounts,
            &library,
            &budget,
            &backend,
            &plan.id,
            "h_local_1",
            &selected,
        )
        .unwrap();

        assert_eq!(report.run_status, "completed");
        assert!(media_root.join("Season 1/Show - S01E01.mkv").is_file());
        assert!(!media_root.join("raw.ep01.mkv").exists());
        assert!(!backend.drain_dirty_scopes().is_empty());

        let undone = undo_plan_execution(&ledger, &accounts, &library, &backend, &plan.id).unwrap();
        assert_eq!(undone.run_status, "undone");
        assert!(media_root.join("raw.ep01.mkv").is_file());
        assert!(!media_root.join("Season 1").exists());
    }
}

#[cfg(test)]
mod mcp_snapshot_tests {
    use super::*;
    #[test]
    fn remote_proposals_require_complete_live_metadata_including_zero_size() {
        let valid = json!({"ok":true,"items":[{"id":"file","parentId":"parent","name":"empty.txt","isDirectory":false,"size":0}]});
        assert_eq!(strict_mcp_quark_snapshot(&valid,"file").unwrap().size, 0);
        for key in ["id","parentId","name","isDirectory","size"] {
            let mut bad = valid.clone(); bad["items"][0].as_object_mut().unwrap().remove(key);
            assert!(strict_mcp_quark_snapshot(&bad,"file").is_err(), "{key}");
        }
        for patch in [json!({"size":-1}),json!({"id":"forged"}),json!({"name":""}),json!({"parentId":""}),json!({"isDirectory":"false"})] {
            let mut bad=valid.clone();
            for (k,v) in patch.as_object().unwrap() { bad["items"][0][k]=v.clone(); }
            assert!(strict_mcp_quark_snapshot(&bad,"file").is_err());
        }
        assert!(strict_mcp_quark_snapshot(&json!({"ok":false,"items":valid["items"]}),"file").is_err());
        assert!(strict_mcp_quark_snapshot(&json!({"ok":true,"items":[]}),"file").is_err());
    }
}
