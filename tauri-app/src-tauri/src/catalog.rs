//! Isolated Tauri video catalog; never opens Electron databases.
use crate::{settings::AppError, storage::Library};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;
#[derive(Serialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ScanBatchCommitReceipt {
    pub revision: u64,
}
#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Catalog {
    pub schema_version: u32,
    pub revision: u64,
    pub items: Vec<Value>,
    pub playlists: Value,
    pub series: Value,
}
impl Default for Catalog {
    fn default() -> Self {
        Self {
            schema_version: 1,
            revision: 0,
            items: vec![],
            playlists: serde_json::json!({}),
            series: serde_json::json!({}),
        }
    }
}
fn error(code: &'static str, message: &str) -> AppError {
    AppError::new(code, message, false)
}
fn connect(library: &Library) -> Result<rusqlite::Connection, AppError> {
    let db = library.connect()?;
    db.execute_batch("CREATE TABLE IF NOT EXISTS video_catalog(id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, body TEXT NOT NULL);").map_err(|_|error("CATALOG_STORAGE","无法打开媒体库"))?;
    Ok(db)
}
pub fn load(library: &Library) -> Result<Catalog, AppError> {
    load_snapshot(library, None).map(Option::unwrap_or_default)
}

pub fn load_snapshot(
    library: &Library,
    known_revision: Option<u64>,
) -> Result<Option<Catalog>, AppError> {
    let db = connect(library)?;
    read_snapshot(&db, known_revision)
}

fn read_snapshot(
    db: &rusqlite::Connection,
    known_revision: Option<u64>,
) -> Result<Option<Catalog>, AppError> {
    // Keep the revision match distinct from a damaged NULL body.
    let row = db
        .query_row(
            "SELECT CASE WHEN revision = ?1 THEN NULL ELSE body END,
                    COALESCE(revision = ?1, 0)
             FROM video_catalog WHERE id=1",
            [known_revision],
            |row| {
                if row.get::<_, bool>(1)? {
                    return Ok(Ok(None));
                }
                let value = row.get_ref(0)?;
                let body = value.as_str().map_err(|cause| {
                    rusqlite::Error::FromSqlConversionFailure(0, value.data_type(), Box::new(cause))
                })?;
                // Deserialize while SQLite still owns the text buffer.
                Ok(serde_json::from_str(body).map(Some))
            },
        )
        .optional()
        .map_err(|_| error("CATALOG_STORAGE", "无法读取媒体库"))?;
    match row {
        None => Ok(Some(Catalog::default())),
        Some(catalog) => catalog
            .map_err(|_| error("CATALOG_CORRUPT", "媒体库数据损坏，未覆盖原数据")),
    }
}
pub(crate) fn community_identity(
    library: &Library, source_id: &str, file_id: &str,
) -> Result<Option<Value>, AppError> {
    let db = connect(library)?;
    let row: Option<String> = db.query_row(
        "SELECT MIN(item.value) FROM video_catalog, json_each(video_catalog.body, '$.items') AS item
         WHERE video_catalog.id=1 AND json_extract(item.value, '$.sourceId')=?1
         AND json_extract(item.value, '$.fileId')=?2
         HAVING COUNT(*)=1 AND (
             json_type(MIN(item.value), '$.communityTvdbId')='text'
             OR (
                 json_extract(MIN(item.value), '$.type')='movie'
                 AND (
                     json_type(MIN(item.value), '$.tmdbId') IN ('integer', 'text')
                     OR json_type(MIN(item.value), '$.imdbId')='text'
                     OR json_type(MIN(item.value), '$.originalMetadata.imdbId')='text'
                 )
             )
         )",
        params![source_id, file_id], |row| row.get(0),
    ).optional().map_err(|_| error("CATALOG_STORAGE", "无法读取媒体库"))?;
    row.map(|body| serde_json::from_str(&body)
        .map_err(|_| error("CATALOG_CORRUPT", "媒体库数据损坏，未覆盖原数据")))
        .transpose()
}

pub fn validate(catalog: &Catalog) -> Result<(), AppError> {
    if catalog.schema_version != 1
        || catalog.items.len() > 100000
        || !catalog.playlists.is_object()
        || !catalog.series.is_object()
    {
        return Err(error("CATALOG_INVALID", "媒体库格式无效"));
    }
    let mut ids = std::collections::HashSet::new();
    for item in &catalog.items {
        let id = item["id"]
            .as_str()
            .filter(|s| !s.is_empty())
            .ok_or_else(|| error("CATALOG_INVALID", "媒体条目缺少标识"))?;
        if !ids.insert(id) {
            return Err(error("CATALOG_INVALID", "媒体标识重复"));
        }
    }
    for groups in [&catalog.playlists, &catalog.series] {
        for members in groups.as_object().unwrap().values() {
            let members=members.as_array().ok_or_else(||error("CATALOG_INVALID","集合成员格式无效"))?;
            let mut unique=std::collections::HashSet::new();
            for member in members { let id=member.as_str().ok_or_else(||error("CATALOG_INVALID","集合标识无效"))?; if !ids.contains(id)||!unique.insert(id) {return Err(error("CATALOG_INVALID","集合引用缺失或重复"));} }
        }
    }
    Ok(())
}
pub fn save(library: &Library, expected: u64, catalog: Catalog) -> Result<Catalog, AppError> {
    save_inner(library, expected, catalog, None, None).map(|(catalog, _)| catalog)
}
pub(crate) struct MediaRestore<'a> {
    pub music: Vec<Value>,
    pub music_complete: bool,
    pub stale_source_ids: &'a std::collections::HashSet<String>,
    pub resumes: Vec<(crate::storage::DirectVideoResume, bool)>,
}

pub(crate) fn save_restored(
    library: &Library,
    expected: u64,
    catalog: Catalog,
    restore: MediaRestore<'_>,
) -> Result<Option<u64>, AppError> {
    save_inner(library, expected, catalog, None, Some(restore)).map(|(_, revision)| revision)
}

fn save_inner(
    library: &Library,
    expected: u64,
    mut catalog: Catalog,
    local: Option<&crate::storage::LocalSource>,
    restored: Option<MediaRestore<'_>>,
) -> Result<(Catalog, Option<u64>), AppError> {
    validate(&catalog)?;
    catalog.revision = expected
        .checked_add(1)
        .ok_or_else(|| error("CATALOG_INVALID", "媒体库版本无效"))?;
    let body =
        serde_json::to_string(&catalog).map_err(|_| error("CATALOG_INVALID", "媒体库格式无效"))?;
    if body.len() > 64 * 1024 * 1024 {
        return Err(error("CATALOG_LIMIT", "媒体库数据过大"));
    }
    let mut db = connect(library)?;
    let tx = db
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(|_| error("CATALOG_STORAGE", "无法保存媒体库"))?;
    if let Some(source) = local {
        let path: Option<String> = tx.query_row("SELECT path FROM sources WHERE id=?1", [&source.id], |row| row.get(0)).optional()
            .map_err(|_| error("CATALOG_STORAGE", "无法校验本地扫描来源"))?;
        if path.as_deref() != Some(source.path.as_str()) {
            return Err(error("CATALOG_SOURCE_REMOVED", "本地扫描来源已移除或替换"));
        }
    }
    let revision: u64 = tx
        .query_row("SELECT revision FROM video_catalog WHERE id=1", [], |r| {
            r.get(0)
        })
        .optional()
        .map_err(|_| error("CATALOG_STORAGE", "无法读取媒体库版本"))?
        .unwrap_or(0);
    if revision != expected {
        return Err(error("CATALOG_CONFLICT", "媒体库已更新，请刷新后重试"));
    }
    crate::local_journal::ensure_catalog_writable(&tx)?;
    // A matching revision alone must never authorize overwriting corrupt data.
    if read_snapshot(&tx, None)?.is_some_and(|stored| stored.schema_version != 1) {
        return Err(error("CATALOG_INVALID", "媒体库格式无效"));
    }
    tx.execute("INSERT INTO video_catalog(id,revision,body) VALUES(1,?1,?2) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,body=excluded.body",params![catalog.revision,body]).map_err(|_|error("CATALOG_STORAGE","无法保存媒体库"))?;
    let music_revision = if let Some(restore) = restored {
        let receipt = crate::media_store::restore_music(
            &tx, restore.music, restore.music_complete, restore.stale_source_ids,
        )?;
        for (entry, completed) in restore.resumes {
            Library::write_direct_video(&tx, &entry, completed)?;
        }
        receipt.changed.then_some(receipt.revision)
    } else {
        None
    };
    tx.commit()
        .map_err(|_| error("CATALOG_STORAGE", "无法提交媒体库"))?;
    crate::storage::reclaim_sqlite_freelist(&db);
    Ok((catalog, music_revision))
}

fn save_batch_inner(
    library: &Library,
    expected: u64,
    items: Vec<Value>,
    local: Option<&crate::storage::LocalSource>,
    allowed_source_ids: &std::collections::HashSet<String>,
) -> Result<ScanBatchCommitReceipt, AppError> {
    let mut batch_ids = std::collections::HashSet::with_capacity(items.len());
    for item in &items {
        let id = item["id"]
            .as_str()
            .filter(|s| !s.is_empty())
            .ok_or_else(|| error("CATALOG_INVALID", "媒体条目缺少标识"))?;
        if !batch_ids.insert(id) {
            return Err(error("CATALOG_INVALID", "媒体标识重复"));
        }
    }
    let next_revision = expected
        .checked_add(1)
        .ok_or_else(|| error("CATALOG_INVALID", "媒体库版本无效"))?;
    let mut db = connect(library)?;
    let tx = db
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(|_| error("CATALOG_STORAGE", "无法保存媒体库"))?;
    if let Some(source) = local {
        let path: Option<String> = tx
            .query_row("SELECT path FROM sources WHERE id=?1", [&source.id], |row| row.get(0))
            .optional()
            .map_err(|_| error("CATALOG_STORAGE", "无法校验本地扫描来源"))?;
        if path.as_deref() != Some(source.path.as_str()) {
            return Err(error("CATALOG_SOURCE_REMOVED", "本地扫描来源已移除或替换"));
        }
    }
    let revision: u64 = tx
        .query_row("SELECT revision FROM video_catalog WHERE id=1", [], |r| r.get(0))
        .optional()
        .map_err(|_| error("CATALOG_STORAGE", "无法读取媒体库版本"))?
        .unwrap_or(0);
    if revision != expected {
        return Err(error("CATALOG_CONFLICT", "媒体库已更新，请刷新后重试"));
    }
    crate::local_journal::ensure_catalog_writable(&tx)?;
    let mut catalog = read_snapshot(&tx, None)?.unwrap_or_default();
    let mut index = std::collections::HashMap::with_capacity(catalog.items.len());
    for (pos, existing) in catalog.items.iter().enumerate() {
        if let Some(id) = existing["id"].as_str() {
            index.insert(id.to_owned(), pos);
        }
    }
    for item in items {
        let id = item["id"].as_str().unwrap().to_owned();
        if let Some(&pos) = index.get(&id) {
            catalog.items[pos] = item;
        } else {
            if !item["sourceId"]
                .as_str()
                .is_some_and(|source| allowed_source_ids.contains(source))
            {
                return Err(error("CATALOG_SOURCE_REMOVED", "扫描来源已移除，未写入失效结果"));
            }
            let pos = catalog.items.len();
            catalog.items.push(item);
            index.insert(id, pos);
        }
    }
    if catalog.schema_version != 1
        || catalog.items.len() > 100000
        || !catalog.playlists.is_object()
        || !catalog.series.is_object()
    {
        return Err(error("CATALOG_INVALID", "媒体库格式无效"));
    }
    catalog.revision = next_revision;
    let body = serde_json::to_string(&catalog)
        .map_err(|_| error("CATALOG_INVALID", "媒体库格式无效"))?;
    if body.len() > 64 * 1024 * 1024 {
        return Err(error("CATALOG_LIMIT", "媒体库数据过大"));
    }
    tx.execute(
        "INSERT INTO video_catalog(id,revision,body) VALUES(1,?1,?2) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,body=excluded.body",
        params![catalog.revision, body],
    )
    .map_err(|_| error("CATALOG_STORAGE", "无法保存媒体库"))?;
    tx.commit()
        .map_err(|_| error("CATALOG_STORAGE", "无法提交媒体库"))?;
    Ok(ScanBatchCommitReceipt {
        revision: catalog.revision,
    })
}

pub fn remove_source(library:&Library,source:&str)->Result<Catalog,AppError>{remove_source_transaction(library,source,false)}
pub fn remove_local_source(library:&Library,source:&str)->Result<Catalog,AppError>{remove_source_transaction(library,source,true)}
fn remove_source_transaction(library:&Library,source:&str,local:bool)->Result<Catalog,AppError>{
 let mut db=connect(library)?;let tx=db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).map_err(|_|error("CATALOG_STORAGE","无法清理来源"))?;
 crate::local_journal::ensure_catalog_writable(&tx)?;
 let mut catalog=read_snapshot(&tx,None)?.unwrap_or_default();validate(&catalog)?;
 let removed:std::collections::HashSet<String>=catalog.items.iter().filter(|item|item["sourceId"].as_str()==Some(source)).filter_map(|item|item["id"].as_str().map(str::to_owned)).collect();
 catalog.items.retain(|item|item["sourceId"].as_str()!=Some(source));
 for groups in [&mut catalog.playlists,&mut catalog.series]{for members in groups.as_object_mut().unwrap().values_mut(){members.as_array_mut().unwrap().retain(|id|!id.as_str().is_some_and(|id|removed.contains(id)));}}
 // Advance even for an empty source: an in-flight scan must lose its old revision.
 catalog.revision=catalog.revision.checked_add(1).ok_or_else(||error("CATALOG_INVALID","媒体库版本溢出"))?;
 if local{tx.execute("DELETE FROM sources WHERE id=?1",[source]).map_err(|_|error("CATALOG_STORAGE","无法移除本地来源"))?;}
 let body=serde_json::to_string(&catalog).map_err(|_|error("CATALOG_INVALID","媒体库格式无效"))?;
 tx.execute("INSERT INTO video_catalog(id,revision,body) VALUES(1,?1,?2) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,body=excluded.body",params![catalog.revision,body]).map_err(|_|error("CATALOG_STORAGE","无法保存来源清理"))?;
 tx.commit().map_err(|_|error("CATALOG_STORAGE","无法提交来源清理"))?;
 crate::storage::reclaim_sqlite_freelist(&db);
 Ok(catalog)
}

// Process-local scan leases. No credentials enter a lease or its receipts.
// The per-lease gate is the linearization point: cancellation acquired first
// rejects every later write; a final save acquired first finishes before the
// cancel receipt can report `committed`. It cannot be rolled back by that receipt.
#[derive(Default)]
pub struct ScanRegistry {
    sessions: std::sync::Mutex<std::collections::HashMap<String, std::sync::Arc<ScanLease>>>,
}
struct ScanLease {
    state: std::sync::Mutex<ScanState>,
}
enum ScanState {
    Active(ScanSource),
    Cancelled,
    Committed,
}
enum ScanSource { Remote(crate::accounts::Account), Local(crate::storage::LocalSource) }
#[derive(Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all="snake_case")]
pub enum ScanPhase { Cancelled, Committed }
#[derive(Serialize)]
#[serde(rename_all="camelCase")]
pub struct ScanCancelReceipt { pub phase: ScanPhase }
impl ScanRegistry {
    pub fn has_active_scan(&self) -> bool {
        self.sessions.lock().is_ok_and(|sessions| {
            sessions.values().any(|lease| match lease.state.try_lock() {
                Ok(state) => matches!(*state, ScanState::Active(_)),
                Err(std::sync::TryLockError::WouldBlock) => true,
                Err(std::sync::TryLockError::Poisoned(_)) => false,
            })
        })
    }

    pub fn begin(&self, library:&Library, accounts:&crate::accounts::Accounts, source_id:&str, expected:Option<crate::accounts::Account>) -> Result<String,AppError> {
        let register = |source| {
            let mut sessions=self.sessions.lock().map_err(|_|error("CATALOG_SCAN_LOCK", "扫描状态不可用"))?;
            // Bound closed receipts while retaining recent idempotent cancel acknowledgements.
            if sessions.len() >= 128 {
                let closed = sessions.iter().find_map(|(key, lease)| {
                    let state = lease.state.try_lock().ok()?;
                    (!matches!(*state, ScanState::Active(_))).then(|| key.clone())
                });
                if let Some(key)=closed { sessions.remove(&key); }
                else { return Err(error("CATALOG_SCAN_LIMIT", "活跃扫描任务过多")); }
            }
            let token=uuid::Uuid::new_v4().to_string();
            sessions.insert(token.clone(), std::sync::Arc::new(ScanLease {
                state: std::sync::Mutex::new(ScanState::Active(source)),
            }));
            Ok(token)
        };
        if let Some(expected)=expected {
            if expected.id!=source_id { return Err(error("CATALOG_SCAN_IDENTITY", "扫描账号与来源不一致")); }
            accounts.with_current(&expected,||register(ScanSource::Remote(expected.clone())))
        } else {
            let source=library.sources()?.into_iter().find(|source|source.id==source_id)
                .ok_or_else(||error("CATALOG_SOURCE_REMOVED", "本地扫描来源不存在"))?;
            register(ScanSource::Local(source))
        }
    }
    fn lease(&self,token:&str)->Result<std::sync::Arc<ScanLease>,AppError>{
        self.sessions.lock().map_err(|_|error("CATALOG_SCAN_LOCK", "扫描状态不可用"))?.get(token).cloned()
            .ok_or_else(||error("CATALOG_SCAN_EXPIRED", "扫描令牌已关闭，请重新扫描"))
    }
    pub fn cancel(&self,token:&str)->Result<ScanCancelReceipt,AppError>{
        let lease=self.lease(token)?;
        let mut state = lease.state.lock().map_err(|_|error("CATALOG_SCAN_LOCK", "扫描状态不可用"))?;
        let phase = match *state {
            ScanState::Active(_) => {
                *state = ScanState::Cancelled;
                ScanPhase::Cancelled
            }
            ScanState::Cancelled => ScanPhase::Cancelled,
            ScanState::Committed => ScanPhase::Committed,
        };
        Ok(ScanCancelReceipt { phase })
    }
    pub fn save(&self,library:&Library,accounts:&crate::accounts::Accounts,token:&str,revision:u64,catalog:Catalog,complete:bool)->Result<Catalog,AppError>{
        self.commit_with(library,accounts,token,revision,catalog,complete,||{})
    }
    pub fn save_batch(
        &self,
        library: &Library,
        accounts: &crate::accounts::Accounts,
        token: &str,
        revision: u64,
        items: Vec<Value>,
        allowed_source_ids: &std::collections::HashSet<String>,
    ) -> Result<ScanBatchCommitReceipt, AppError> {
        let lease = self.lease(token)?;
        let state = lease
            .state
            .lock()
            .map_err(|_| error("CATALOG_SCAN_LOCK", "扫描状态不可用"))?;
        let ScanState::Active(source) = &*state else {
            return Err(error(
                "CATALOG_SCAN_CLOSED",
                "扫描已取消或完成，已拒绝迟到提交",
            ));
        };
        match source {
            // No accounts.list/other account lock acquisition is allowed inside this closure.
            ScanSource::Remote(expected) => accounts.with_current(expected, || {
                save_batch_inner(library, revision, items, None, allowed_source_ids)
            }),
            ScanSource::Local(source) => {
                save_batch_inner(library, revision, items, Some(source), allowed_source_ids)
            }
        }
    }
    fn commit_with(&self,library:&Library,accounts:&crate::accounts::Accounts,token:&str,revision:u64,catalog:Catalog,complete:bool,at_commit:impl FnOnce())->Result<Catalog,AppError>{
        let lease=self.lease(token)?;
        let mut state = lease.state.lock().map_err(|_|error("CATALOG_SCAN_LOCK", "扫描状态不可用"))?;
        let ScanState::Active(source) = &*state else {
            return Err(error("CATALOG_SCAN_CLOSED", "扫描已取消或完成，已拒绝迟到提交"));
        };
        let saved=match source {
            // No accounts.list/other account lock acquisition is allowed inside this closure.
            ScanSource::Remote(expected)=>accounts.with_current(expected,||{at_commit();save_inner(library,revision,catalog,None,None).map(|(catalog, _)| catalog)}),
            ScanSource::Local(source)=>{at_commit();save_inner(library,revision,catalog,Some(source),None).map(|(catalog, _)| catalog)},
        }?;
        if complete { *state = ScanState::Committed; }
        Ok(saved)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn null_catalog_body_is_not_a_revision_match() {
        let directory = tempfile::tempdir().unwrap();
        let library = Library::open(directory.path()).unwrap();
        let db = library.connect().unwrap();
        db.execute_batch(
            "CREATE TABLE video_catalog(id INTEGER PRIMARY KEY, revision INTEGER NOT NULL, body TEXT);
             INSERT INTO video_catalog VALUES(1, 7, NULL);",
        )
        .unwrap();

        assert!(load_snapshot(&library, Some(7)).unwrap().is_none());
        assert_eq!(load_snapshot(&library, Some(6)).unwrap_err().code, "CATALOG_STORAGE");
        assert_eq!(
            save(&library, 7, Catalog::default()).unwrap_err().code,
            "CATALOG_STORAGE"
        );
        assert_eq!(
            save_batch_inner(&library, 7, vec![], None, &Default::default())
                .unwrap_err()
                .code,
            "CATALOG_STORAGE"
        );
        let stored: (u64, Option<String>) = db
            .query_row("SELECT revision, body FROM video_catalog", [], |row| {
                Ok((row.get(0)?, row.get(1)?))
            })
            .unwrap();
        assert_eq!(stored, (7, None));
    }

    #[test]
    fn saving_catalog_preserves_a_future_schema_even_with_known_fields() {
        let directory = tempfile::tempdir().unwrap();
        let library = Library::open(directory.path()).unwrap();
        let db = connect(&library).unwrap();
        let future = Catalog { schema_version: 2, revision: 7, ..Catalog::default() };
        let body = serde_json::to_string(&future).unwrap();
        db.execute("INSERT INTO video_catalog VALUES(1, 7, ?1)", [&body]).unwrap();

        assert_eq!(load(&library).unwrap().schema_version, 2);
        assert_eq!(
            save(&library, 7, Catalog::default()).unwrap_err().code,
            "CATALOG_INVALID"
        );
        assert_eq!(
            save_batch_inner(&library, 7, vec![], None, &Default::default())
                .unwrap_err()
                .code,
            "CATALOG_INVALID"
        );
        let stored: (u64, String) = db
            .query_row("SELECT revision, body FROM video_catalog", [], |row| {
                Ok((row.get(0)?, row.get(1)?))
            })
            .unwrap();
        assert_eq!(stored, (7, body));
    }

    #[test]
    fn conditional_load_distinguishes_unchanged_updated_and_missing_catalogs() {
        let directory = tempfile::tempdir().unwrap();
        let library = Library::open(directory.path()).unwrap();
        assert_eq!(load_snapshot(&library, Some(7)).unwrap().unwrap().revision, 0);

        let first = save(&library, 0, Catalog::default()).unwrap();
        assert!(load_snapshot(&library, Some(first.revision)).unwrap().is_none());

        let mut updated = first.clone();
        updated.items.push(serde_json::json!({"id": "changed"}));
        save(&library, first.revision, updated).unwrap();
        let current = load_snapshot(&library, Some(first.revision)).unwrap().unwrap();
        assert_eq!(current.revision, first.revision + 1);
        assert_eq!(current.items[0]["id"], "changed");

        let updated_item = serde_json::json!({"id": "changed", "title": "Updated in a batch"});
        let batch = save_batch_inner(
            &library,
            current.revision,
            vec![updated_item.clone()],
            None,
            &Default::default(),
        )
        .unwrap();
        assert_eq!(load(&library).unwrap().items, [updated_item]);

        connect(&library).unwrap().execute("UPDATE video_catalog SET body='broken'", []).unwrap();
        assert_eq!(load_snapshot(&library, Some(first.revision)).unwrap_err().code, "CATALOG_CORRUPT");
        assert_eq!(load(&library).unwrap_err().code, "CATALOG_CORRUPT");
        assert_eq!(
            save(&library, batch.revision, current).unwrap_err().code,
            "CATALOG_CORRUPT"
        );
        assert_eq!(
            save_batch_inner(&library, batch.revision, vec![], None, &Default::default())
                .unwrap_err()
                .code,
            "CATALOG_CORRUPT"
        );
        let db = connect(&library).unwrap();
        let body: String = db
            .query_row("SELECT body FROM video_catalog WHERE id=1", [], |row| row.get(0))
            .unwrap();
        assert_eq!(body, "broken");
        db.execute("UPDATE video_catalog SET body=CAST(x'ff' AS TEXT)", []).unwrap();
        assert_eq!(load(&library).unwrap_err().code, "CATALOG_STORAGE");
    }

    #[test]
    fn running_scan_keeps_background_work_alive_until_cancel_or_commit() {
        let directory = tempfile::tempdir().unwrap();
        let library = Library::open(directory.path()).unwrap();
        let accounts = crate::accounts::Accounts::open(directory.path()).unwrap();
        let folder = directory.path().join("media");
        std::fs::create_dir(&folder).unwrap();
        let source = library.add_source(&folder).unwrap();
        let scans = ScanRegistry::default();
        assert!(!scans.has_active_scan());
        let token = scans.begin(&library, &accounts, &source.id, None).unwrap();
        assert!(scans.has_active_scan());
        scans.cancel(&token).unwrap();
        assert!(!scans.has_active_scan());
        assert!(matches!(*scans.lease(&token).unwrap().state.lock().unwrap(), ScanState::Cancelled));
        assert!(matches!(scans.cancel(&token).unwrap().phase, ScanPhase::Cancelled));
        let token = scans.begin(&library, &accounts, &source.id, None).unwrap();
        let current = load(&library).unwrap();
        scans.save(&library, &accounts, &token, current.revision, current, true).unwrap();
        assert!(!scans.has_active_scan());
        assert!(matches!(*scans.lease(&token).unwrap().state.lock().unwrap(), ScanState::Committed));
        assert!(matches!(scans.cancel(&token).unwrap().phase, ScanPhase::Committed));
    }

    #[test]
    fn source_removal_cleans_only_its_items_and_memberships() {
        let directory = tempfile::tempdir().unwrap();
        let library = Library::open(directory.path()).unwrap();
        let mut catalog = Catalog::default();
        catalog.items = vec![serde_json::json!({"id":"a", "sourceId":"one"}), serde_json::json!({"id":"b", "sourceId":"two"})];
        catalog.playlists = serde_json::json!({"mixed":["a","b"]});
        save(&library,0,catalog).unwrap();
        let saved = remove_source(&library,"one").unwrap();
        assert_eq!(saved.items.len(),1);
        assert_eq!(saved.items[0]["id"],"b");
        assert_eq!(saved.playlists["mixed"],serde_json::json!(["b"]));
    }
    #[test]
    fn reopen_preserves_catalog_and_rejects_stale_writer() {
        let directory = tempfile::tempdir().unwrap();
        let library = Library::open(directory.path()).unwrap();
        let mut catalog = load(&library).unwrap();
        catalog.items.push(serde_json::json!({"id":"video-1","watched":true}));
        catalog.playlists = serde_json::json!({"列表":["video-1"]});
        let saved = save(&library, 0, catalog).unwrap();
        let reopened = Library::open(directory.path()).unwrap();
        assert_eq!(load(&reopened).unwrap().items[0]["watched"], true);
        assert_eq!(load(&reopened).unwrap().playlists["列表"][0], "video-1");
        assert!(save(&reopened, 0, Catalog::default()).is_err());
        assert_eq!(load(&reopened).unwrap().revision, saved.revision);
    }

    #[test]
    fn concurrent_catalog_saves_allow_only_one_writer_for_a_revision() {
        let directory = tempfile::tempdir().unwrap();
        let library = Library::open(directory.path()).unwrap();
        let barrier = std::sync::Barrier::new(2);
        let results = std::thread::scope(|scope| {
            let writers = ["first", "second"].map(|id| {
                let library = &library;
                let barrier = &barrier;
                scope.spawn(move || {
                    let mut snapshot = load(library).unwrap();
                    snapshot.items.push(serde_json::json!({"id": id}));
                    barrier.wait();
                    save(library, snapshot.revision, snapshot)
                })
            });
            writers.map(|writer| writer.join().unwrap())
        });
        let winner = results.iter().find_map(|result| result.as_ref().ok()).unwrap();
        let rejected = results.iter().find_map(|result| result.as_ref().err()).unwrap();
        assert_eq!(rejected.code, "CATALOG_CONFLICT");

        let persisted = load(&library).unwrap();
        assert_eq!(persisted.revision, 1);
        assert_eq!(persisted.items, winner.items);
    }

    #[test]
    fn invalid_and_corrupt_catalogs_cannot_overwrite_saved_data() {
        let directory = tempfile::tempdir().unwrap();
        let library = Library::open(directory.path()).unwrap();
        save(&library, 0, Catalog::default()).unwrap();
        let mut invalid = Catalog::default();
        invalid.items = vec![serde_json::json!({"id":"same"}), serde_json::json!({"id":"same"})];
        assert!(save(&library, 1, invalid).is_err());
        let db = connect(&library).unwrap();
        db.execute("UPDATE video_catalog SET body='broken'", []).unwrap();
        assert!(load(&library).is_err());
        assert!(save(&library, 1, Catalog::default()).is_err());
        let body: String = db.query_row("SELECT body FROM video_catalog", [], |row| row.get(0)).unwrap();
        assert_eq!(body, "broken");
    }

    #[test]
    fn reclaims_freelist_when_large_catalog_shrinks_for_new_and_legacy_databases() {
        for legacy_auto_vacuum in [false, true] {
            let directory = tempfile::tempdir().unwrap();
            let library = Library::open(directory.path()).unwrap();
            if legacy_auto_vacuum {
                let db = connect(&library).unwrap();
                db.execute_batch("PRAGMA auto_vacuum = NONE; VACUUM;").unwrap();
            }
            let mut large = Catalog::default();
            large.items = (0..12_000)
                .map(|i| {
                    serde_json::json!({
                        "id": format!("item-{i:05}"),
                        "sourceId": "bulk-source",
                        "name": format!("Synthetic Movie Title {i:05}"),
                        "overview": "Synthetic overview payload to create a multi-megabyte SQLite catalog snapshot for freelist compaction testing."
                    })
                })
                .collect();
            let saved = save(&library, 0, large).unwrap();
            let _ = connect(&library)
                .unwrap()
                .execute_batch("PRAGMA wal_checkpoint(TRUNCATE);");
            let peak_bytes = std::fs::metadata(&library.path).unwrap().len();
            assert!(
                peak_bytes >= 2_500_000,
                "expected large catalog main file >= 2.5MB, got {peak_bytes}"
            );

            let shrunk = remove_source(&library, "bulk-source").unwrap();
            assert_eq!(shrunk.revision, saved.revision + 1);
            assert!(shrunk.items.is_empty());

            let after_bytes = std::fs::metadata(&library.path).unwrap().len();
            assert!(
                after_bytes < 512 * 1024,
                "expected reclaimed main file < 512KB (legacy={legacy_auto_vacuum}), peak={peak_bytes}, after={after_bytes}"
            );
            let auto_vacuum: i64 = connect(&library)
                .unwrap()
                .query_row("PRAGMA auto_vacuum", [], |row| row.get(0))
                .unwrap();
            assert_eq!(auto_vacuum, 2, "database should use INCREMENTAL auto_vacuum");
            let reloaded = load(&library).unwrap();
            assert_eq!(reloaded.revision, shrunk.revision);
            assert!(reloaded.items.is_empty());
        }
    }
}
#[cfg(test)]mod cleanup_tests{use super::*;#[test]fn empty_source_removal_invalidates_inflight_scans_and_local_deletion_is_atomic(){let dir=tempfile::tempdir().unwrap();let library=Library::open(dir.path()).unwrap();library.connect().unwrap().execute("INSERT INTO sources VALUES('s','Synthetic','/synthetic')",[]).unwrap();let old=load(&library).unwrap();remove_local_source(&library,"s").unwrap();assert!(library.sources().unwrap().is_empty());assert!(save(&library,old.revision,old).is_err());let db=library.connect().unwrap();db.execute("INSERT INTO sources VALUES('x','Synthetic','/synthetic')",[]).unwrap();db.execute_batch("CREATE TRIGGER fail_catalog BEFORE UPDATE ON video_catalog BEGIN SELECT RAISE(ABORT,'fixture'); END;").unwrap();assert!(remove_local_source(&library,"x").is_err());assert_eq!(library.sources().unwrap().len(),1);}}

#[cfg(test)]
mod scan_guard_tests {
    use super::*;
    use crate::accounts::{Account,Accounts,Credentials,Vault};
    use std::sync::{Arc,mpsc};

    struct FixtureVault;
    impl Vault for FixtureVault {
        fn put(&self,_:&str,_:&str)->Result<(),AppError>{Ok(())}
        fn get(&self,_:&str)->Result<String,AppError>{Err(error("TEST_NO_SECRET","fixture does not read credentials"))}
        fn remove(&self,_:&str)->Result<(),AppError>{Ok(())}
    }
    fn accounts(path:&std::path::Path)->Accounts { Accounts::with_vault(path,Box::new(FixtureVault)).unwrap() }
    fn owner(accounts:&Accounts)->Account {
        accounts.save(Account{id:String::new(),provider_id:"quark".into(),name:"fixture".into(),base_url:"https://fixture.example".into(),user_id:"owner-a".into(),device_id:String::new(),auth_origins:vec!["https://fixture.example".into()]},Credentials::default()).unwrap()
    }
    fn initial(library:&Library,source:&str)->Catalog {
        let mut catalog=Catalog::default();catalog.items=vec![serde_json::json!({"id":"missing","sourceId":source})];
        save(library,0,catalog).unwrap()
    }
    #[test]
    fn scan_guard_cancel_before_final_commit_rejects_cleanup_and_keeps_committed_batches(){
        let dir=tempfile::tempdir().unwrap();let library=Library::open(dir.path()).unwrap();let accounts=accounts(dir.path());let owner=owner(&accounts);
        let scans=ScanRegistry::default();let token=scans.begin(&library,&accounts,&owner.id,Some(owner.clone())).unwrap();
        let old=initial(&library,&owner.id);let mut partial=old.clone();partial.items.push(serde_json::json!({"id":"found","sourceId":owner.id}));
        let partial=scans.save(&library,&accounts,&token,old.revision,partial,false).unwrap();
        let mut cleanup=partial.clone();cleanup.items.retain(|item|item["id"]!="missing");
        let (issued,ready)=mpsc::channel();let (release,resume)=mpsc::channel();
        std::thread::scope(|scope|{
            let scans=&scans;let library=&library;let accounts=&accounts;let token=&token;
            let worker=scope.spawn(move ||{issued.send(()).unwrap();resume.recv().unwrap();scans.save(&library,&accounts,&token,partial.revision,cleanup,true)});
            ready.recv().unwrap();assert!(matches!(scans.cancel(&token).unwrap().phase,ScanPhase::Cancelled));release.send(()).unwrap();
            assert_eq!(worker.join().unwrap().unwrap_err().code,"CATALOG_SCAN_CLOSED");
        });
        assert_eq!(load(&library).unwrap().items.len(),2);
        assert_eq!(load(&library).unwrap().revision,partial.revision);
    }
    #[test]
    fn scan_guard_final_commit_wins_and_cancel_ack_reports_committed_not_rolled_back(){
        let dir=tempfile::tempdir().unwrap();let library=Library::open(dir.path()).unwrap();let accounts=accounts(dir.path());let owner=owner(&accounts);
        let scans=ScanRegistry::default();let token=scans.begin(&library,&accounts,&owner.id,Some(owner.clone())).unwrap();let old=initial(&library,&owner.id);
        let mut cleanup=old.clone();cleanup.items.clear();let (entered,at_gate)=mpsc::channel();let (release,resume)=mpsc::channel();
        let (attempt,attempted)=mpsc::channel();let (ack,acknowledged)=mpsc::channel();
        std::thread::scope(|scope|{
            let scans=&scans;let library=&library;let accounts=&accounts;let token=&token;
            let writer=scope.spawn(move ||scans.commit_with(&library,&accounts,&token,old.revision,cleanup,true,||{entered.send(()).unwrap();resume.recv().unwrap()}));
            at_gate.recv().unwrap();let canceller=scope.spawn(move ||{attempt.send(()).unwrap();ack.send(scans.cancel(&token).unwrap().phase).unwrap()});
            attempted.recv().unwrap();assert!(matches!(acknowledged.try_recv(),Err(mpsc::TryRecvError::Empty)));
            release.send(()).unwrap();writer.join().unwrap().unwrap();canceller.join().unwrap();
            assert!(matches!(acknowledged.recv().unwrap(),ScanPhase::Committed));
        });
        assert!(load(&library).unwrap().items.is_empty());
    }
    #[test]
    fn scan_guard_replacement_after_refresh_rejects_both_append_and_cleanup(){
        for complete in [false,true] {
            let dir=tempfile::tempdir().unwrap();let library=Library::open(dir.path()).unwrap();let accounts=accounts(dir.path());let old_owner=owner(&accounts);
            let scans=ScanRegistry::default();let token=scans.begin(&library,&accounts,&old_owner.id,Some(old_owner.clone())).unwrap();
            let fresh=initial(&library,&old_owner.id); // Equivalent to catalog_load after the last front-end identity refresh.
            let mut replacement=old_owner.clone();replacement.user_id="owner-b".into();accounts.save(replacement,Credentials::default()).unwrap();
            let mut stale=fresh.clone();if complete{stale.items.clear()}else{stale.items.push(serde_json::json!({"id":"old-owner-result","sourceId":old_owner.id}))}
            assert!(scans.save(&library,&accounts,&token,fresh.revision,stale,complete).is_err());
            assert_eq!(load(&library).unwrap().items,fresh.items);assert_eq!(load(&library).unwrap().revision,fresh.revision);
            assert!(scans.begin(&library,&accounts,&old_owner.id,Some(old_owner.clone())).is_err());
        }
    }
    #[test]
    fn scan_guard_holds_account_lock_through_storage_commit_without_recursive_account_reads(){
        let dir=tempfile::tempdir().unwrap();let library=Library::open(dir.path()).unwrap();let accounts=Arc::new(accounts(dir.path()));let old_owner=owner(&accounts);
        let scans=ScanRegistry::default();let token=scans.begin(&library,&accounts,&old_owner.id,Some(old_owner.clone())).unwrap();let fresh=initial(&library,&old_owner.id);
        let mut partial=fresh.clone();partial.items.push(serde_json::json!({"id":"found-a","sourceId":old_owner.id}));
        let (entered,locked)=mpsc::channel();let (release,resume)=mpsc::channel();let (attempt,attempted)=mpsc::channel();let (done,changed)=mpsc::channel();
        std::thread::scope(|scope|{
            let scans=&scans;let library=&library;let accounts=&accounts;let token=&token;
            let writer=scope.spawn(move ||scans.commit_with(&library,&accounts,&token,fresh.revision,partial,false,||{entered.send(()).unwrap();resume.recv().unwrap()}));
            locked.recv().unwrap();let old_owner=&old_owner;let changer=scope.spawn(move ||{let mut replacement=old_owner.clone();replacement.user_id="owner-b".into();attempt.send(()).unwrap();accounts.save(replacement,Credentials::default()).unwrap();done.send(()).unwrap()});
            attempted.recv().unwrap();assert!(matches!(changed.try_recv(),Err(mpsc::TryRecvError::Empty)));
            release.send(()).unwrap();writer.join().unwrap().unwrap();changer.join().unwrap();changed.recv().unwrap();
        });
        let saved=load(&library).unwrap();assert_eq!(saved.items.len(),2);
        let mut late=saved.clone();late.items.clear();assert!(scans.save(&library,&accounts,&token,saved.revision,late,true).is_err());
        assert_eq!(load(&library).unwrap().items.len(),2);
    }
    #[test]
    fn scan_guard_local_source_identity_is_checked_inside_the_catalog_transaction(){
        let dir=tempfile::tempdir().unwrap();let root=dir.path().join("source");std::fs::create_dir(&root).unwrap();
        let library=Library::open(dir.path()).unwrap();let accounts=accounts(dir.path());let source=library.add_source(&root).unwrap();
        let scans=ScanRegistry::default();let token=scans.begin(&library,&accounts,&source.id,None).unwrap();let old=initial(&library,&source.id);
        library.connect().unwrap().execute("UPDATE sources SET path=?1 WHERE id=?2",rusqlite::params![dir.path().join("replacement").to_string_lossy(),source.id]).unwrap();
        let mut cleanup=old.clone();cleanup.items.clear();assert_eq!(scans.save(&library,&accounts,&token,old.revision,cleanup,true).unwrap_err().code,"CATALOG_SOURCE_REMOVED");
        assert_eq!(load(&library).unwrap().items.len(),1);
    }
    #[test]
    fn scan_guard_save_batch_upserts_and_enforces_revision_source_lease_and_corruption(){
        let dir=tempfile::tempdir().unwrap();
        let library=Library::open(dir.path()).unwrap();
        let accounts=accounts(dir.path());
        let owner=owner(&accounts);
        let mut initial_catalog=Catalog::default();
        initial_catalog.items=vec![
            serde_json::json!({"id":"keep","sourceId":owner.id,"name":"Untouched"}),
            serde_json::json!({"id":"update","sourceId":owner.id,"name":"Before"}),
        ];
        initial_catalog.playlists=serde_json::json!({"fav":["keep"]});
        initial_catalog.series=serde_json::json!({"s":["update"]});
        let saved0=save(&library,0,initial_catalog).unwrap();
        let allowed:std::collections::HashSet<String>=[owner.id.clone()].into_iter().collect();
        let scans=ScanRegistry::default();
        let token=scans.begin(&library,&accounts,&owner.id,Some(owner.clone())).unwrap();

        let receipt=scans.save_batch(&library,&accounts,&token,saved0.revision,vec![
            serde_json::json!({"id":"update","sourceId":owner.id,"name":"After"}),
            serde_json::json!({"id":"added","sourceId":owner.id,"name":"Added"}),
        ],&allowed).unwrap();
        assert_eq!(receipt.revision,saved0.revision+1);
        let after=load(&library).unwrap();
        assert_eq!(after.revision,receipt.revision);
        assert_eq!(after.items.len(),3);
        assert_eq!(after.items[0]["name"],"Untouched");
        assert_eq!(after.items[1]["name"],"After");
        assert_eq!(after.items[2]["name"],"Added");
        assert_eq!(after.playlists,serde_json::json!({"fav":["keep"]}));
        assert_eq!(after.series,serde_json::json!({"s":["update"]}));

        assert_eq!(scans.save_batch(&library,&accounts,&token,saved0.revision,vec![serde_json::json!({"id":"stale","sourceId":owner.id})],&allowed).unwrap_err().code,"CATALOG_CONFLICT");
        assert_eq!(scans.save_batch(&library,&accounts,&token,receipt.revision,vec![serde_json::json!({"id":"bad-src","sourceId":"missing"})],&allowed).unwrap_err().code,"CATALOG_SOURCE_REMOVED");

        let cancelled_token=scans.begin(&library,&accounts,&owner.id,Some(owner.clone())).unwrap();
        scans.cancel(&cancelled_token).unwrap();
        assert_eq!(scans.save_batch(&library,&accounts,&cancelled_token,receipt.revision,vec![serde_json::json!({"id":"late","sourceId":owner.id})],&allowed).unwrap_err().code,"CATALOG_SCAN_CLOSED");

        let db=connect(&library).unwrap();
        db.execute("UPDATE video_catalog SET body='broken'",[]).unwrap();
        assert_eq!(scans.save_batch(&library,&accounts,&token,receipt.revision,vec![serde_json::json!({"id":"more","sourceId":owner.id})],&allowed).unwrap_err().code,"CATALOG_CORRUPT");
    }
}
