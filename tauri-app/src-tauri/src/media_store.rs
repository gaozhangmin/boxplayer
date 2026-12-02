//! M7 library persistence: isolated SQLite, optimistic revision, no Electron DB access.
use crate::{commands::Backend, settings::AppError, storage::Library};
use rusqlite::OptionalExtension;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::State;
#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct Document {
    pub revision: u64,
    pub data: Value,
}
#[derive(Debug, Serialize, Deserialize, Clone, PartialEq, Eq)]
pub struct UpsertBatchReceipt {
    pub revision: u64,
    pub changed: bool,
}
#[derive(Debug, Deserialize, Default)]
pub struct MediaLibraryBatch {
    #[serde(default)]
    pub music: Option<Vec<Value>>,
    #[serde(default)]
    pub books: Option<Vec<Value>>,
    #[serde(default)]
    pub notes: Option<Vec<Value>>,
    #[serde(default)]
    pub bookmarks: Option<Vec<Value>>,
    #[serde(default)]
    pub sources: Option<Vec<Value>>,
}
fn err(code: &'static str, msg: &str) -> AppError {
    AppError::new(code, msg, false)
}
fn prepare(db: &rusqlite::Connection) -> Result<(), AppError> {
    db.execute_batch("CREATE TABLE IF NOT EXISTS media_library_document(id INTEGER PRIMARY KEY CHECK(id=1),revision INTEGER NOT NULL,body TEXT NOT NULL)").map_err(|_|err("MEDIA_STORE","无法初始化音乐与阅读数据"))
}
pub fn load(lib: &Library) -> Result<Document, AppError> {
    let db = lib.connect()?;
    prepare(&db)?;
    let value: Option<(u64, String)> = db
        .query_row(
            "SELECT revision,body FROM media_library_document WHERE id=1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .map_err(|_| err("MEDIA_STORE", "无法读取音乐与阅读数据"))?;
    match value {
        Some((revision, body)) => {
            let data = serde_json::from_str(&body)
                .map_err(|_| err("MEDIA_STORE_CORRUPT", "音乐与阅读数据损坏，原数据已保留"))?;
            validate(&data)?;
            Ok(Document { revision, data })
        }
        None => Ok(Document {
            revision: 0,
            data: serde_json::json!({"music":[],"books":[],"notes":[],"bookmarks":[],"sources":[]}),
        }),
    }
}
fn validate(data: &Value) -> Result<(), AppError> {
    let object = data
        .as_object()
        .ok_or_else(|| err("MEDIA_STORE_INVALID", "媒体记录无效"))?;
    if object.len() != 5 {
        return Err(err("MEDIA_STORE_INVALID", "媒体数据集合不匹配"));
    }
    for key in ["music", "books", "notes", "bookmarks", "sources"] {
        let rows = object
            .get(key)
            .and_then(Value::as_array)
            .ok_or_else(|| err("MEDIA_STORE_INVALID", "媒体记录集合无效"))?;
        if rows.len() > 100_000 {
            return Err(err("MEDIA_STORE_LIMIT", "媒体记录超过限制"));
        }
        let mut seen = std::collections::HashSet::new();
        for row in rows {
            let id = row
                .get("id")
                .and_then(Value::as_str)
                .filter(|id| !id.is_empty() && id.len() <= 4096)
                .ok_or_else(|| err("MEDIA_STORE_INVALID", "媒体记录缺少标识"))?;
            if !seen.insert(id) {
                return Err(err("MEDIA_STORE_INVALID", "媒体记录标识重复"));
            }
        }
    }
    Ok(())
}
pub fn save(lib: &Library, expected: u64, data: Value) -> Result<Document, AppError> {
    validate(&data)?;
    let body =
        serde_json::to_string(&data).map_err(|_| err("MEDIA_STORE_INVALID", "媒体记录编码失败"))?;
    if body.len() > 32 * 1024 * 1024 {
        return Err(err("MEDIA_STORE_LIMIT", "媒体库数据超过32MB"));
    }
    let mut db = lib.connect()?;
    prepare(&db)?;
    let tx = db
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(|_| err("MEDIA_STORE", "无法锁定媒体库"))?;
    let revision: u64 = tx
        .query_row(
            "SELECT revision FROM media_library_document WHERE id=1",
            [],
            |r| r.get(0),
        )
        .optional()
        .map_err(|_| err("MEDIA_STORE", "无法读取媒体版本"))?
        .unwrap_or(0);
    if revision != expected {
        return Err(AppError::new(
            "MEDIA_STORE_CONFLICT",
            "音乐或阅读数据已更新，请重试",
            true,
        ));
    }
    let next = revision
        .checked_add(1)
        .ok_or_else(|| err("MEDIA_STORE_INVALID", "媒体版本溢出"))?;
    tx.execute("INSERT INTO media_library_document VALUES(1,?1,?2) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,body=excluded.body",rusqlite::params![next,body]).map_err(|_|err("MEDIA_STORE","无法保存媒体库"))?;
    tx.commit()
        .map_err(|_| err("MEDIA_STORE", "无法提交媒体库"))?;
    Ok(Document {
        revision: next,
        data,
    })
}
fn valid_row_id(row: &Value) -> Result<&str, AppError> {
    row.get("id")
        .and_then(Value::as_str)
        .filter(|id| !id.is_empty() && id.len() <= 4096)
        .ok_or_else(|| err("MEDIA_STORE_INVALID", "媒体记录缺少标识"))
}
fn merge_collection(
    data: &mut Value,
    key: &str,
    incoming: Vec<Value>,
) -> Result<bool, AppError> {
    if incoming.is_empty() {
        return Ok(false);
    }
    let rows = data[key]
        .as_array_mut()
        .ok_or_else(|| err("MEDIA_STORE_INVALID", "媒体记录集合无效"))?;
    let mut index_by_id = std::collections::HashMap::with_capacity(rows.len());
    for (idx, row) in rows.iter().enumerate() {
        index_by_id.insert(valid_row_id(row)?.to_string(), idx);
    }
    let mut changed = false;
    for row in incoming {
        let id = valid_row_id(&row)?.to_string();
        if let Some(&idx) = index_by_id.get(&id) {
            if rows[idx] != row {
                rows[idx] = row;
                changed = true;
            }
        } else {
            index_by_id.insert(id, rows.len());
            rows.push(row);
            changed = true;
        }
    }
    Ok(changed)
}
/// Incrementally upserts non-empty collections inside one immediate SQLite transaction.
pub fn upsert_batch(lib: &Library, batch: MediaLibraryBatch) -> Result<UpsertBatchReceipt, AppError> {
    let mut db = lib.connect()?;
    let tx = db
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(|_| err("MEDIA_STORE", "无法锁定媒体库"))?;
    let receipt = update_in_transaction(&tx, |data| {
        let mut changed = false;
        for (key, maybe_rows) in [
            ("music", batch.music),
            ("books", batch.books),
            ("notes", batch.notes),
            ("bookmarks", batch.bookmarks),
            ("sources", batch.sources),
        ] {
            if let Some(rows) = maybe_rows {
                changed |= merge_collection(data, key, rows)?;
            }
        }
        Ok(changed)
    })?;
    tx.commit()
        .map_err(|_| err("MEDIA_STORE", "无法提交媒体库"))?;
    Ok(receipt)
}

pub(crate) fn restore_music(
    tx: &rusqlite::Transaction<'_>,
    tracks: Vec<Value>,
    music_complete: bool,
    stale_source_ids: &std::collections::HashSet<String>,
) -> Result<UpsertBatchReceipt, AppError> {
    update_in_transaction(tx, |data| {
        let previous = data["music"].as_array().expect("validated music collection");
        let mut remaining = tracks.into_iter()
            .map(|track| Ok((valid_row_id(&track)?.to_owned(), track)))
            .collect::<Result<std::collections::BTreeMap<_, _>, AppError>>()?;
        let mut next = Vec::with_capacity(previous.len() + remaining.len());
        for existing in previous {
            if let Some(mut incoming) = remaining.remove(valid_row_id(existing)?) {
                if existing["account_sync_restored"].as_bool() == Some(true) {
                    if let (Some(restored), Some(saved)) = (incoming.as_object_mut(), existing.as_object()) {
                        for (field, value) in saved {
                            if !value.is_null() {
                                restored.entry(field.clone()).or_insert_with(|| value.clone());
                            }
                        }
                        if let Some(scanned_at) = saved.get("scanned_at") {
                            restored.insert("scanned_at".into(), scanned_at.clone());
                        }
                    }
                    next.push(incoming);
                } else {
                    next.push(existing.clone());
                }
            } else if !existing["user_id"].as_str().is_some_and(|id| stale_source_ids.contains(id))
                && (!music_complete || existing["account_sync_restored"].as_bool() != Some(true))
            {
                next.push(existing.clone());
            }
        }
        next.extend(remaining.into_values());
        if *previous == next {
            return Ok(false);
        }
        data["music"] = Value::Array(next);
        Ok(true)
    })
}

fn update_in_transaction(
    tx: &rusqlite::Transaction<'_>,
    update: impl FnOnce(&mut Value) -> Result<bool, AppError>,
) -> Result<UpsertBatchReceipt, AppError> {
    prepare(tx)?;
    let existing: Option<(u64, String)> = tx
        .query_row(
            "SELECT revision,body FROM media_library_document WHERE id=1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .map_err(|_| err("MEDIA_STORE", "无法读取媒体版本"))?;
    let (revision, mut data) = match existing {
        Some((rev, body)) => {
            let parsed = serde_json::from_str(&body)
                .map_err(|_| err("MEDIA_STORE_CORRUPT", "音乐与阅读数据损坏，原数据已保留"))?;
            validate(&parsed)?;
            (rev, parsed)
        }
        None => (
            0,
            serde_json::json!({"music":[],"books":[],"notes":[],"bookmarks":[],"sources":[]}),
        ),
    };
    if !update(&mut data)? {
        return Ok(UpsertBatchReceipt {
            revision,
            changed: false,
        });
    }
    validate(&data)?;
    let body =
        serde_json::to_string(&data).map_err(|_| err("MEDIA_STORE_INVALID", "媒体记录编码失败"))?;
    if body.len() > 32 * 1024 * 1024 {
        return Err(err("MEDIA_STORE_LIMIT", "媒体库数据超过32MB"));
    }
    let next = revision
        .checked_add(1)
        .ok_or_else(|| err("MEDIA_STORE_INVALID", "媒体版本溢出"))?;
    tx.execute(
        "INSERT INTO media_library_document VALUES(1,?1,?2) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,body=excluded.body",
        rusqlite::params![next, body],
    )
    .map_err(|_| err("MEDIA_STORE", "无法保存媒体库"))?;
    Ok(UpsertBatchReceipt {
        revision: next,
        changed: true,
    })
}
fn trusted(label: &str) -> Result<(), AppError> {
    if matches!(label, "main" | "sources" | "music" | "reader" | "preview") {
        Ok(())
    } else {
        Err(err("MEDIA_STORE_OWNER", "此窗口不能读写媒体库"))
    }
}
#[tauri::command]
pub async fn media_library_load(
    window: tauri::WebviewWindow,
    state: State<'_, Backend>,
) -> Result<Document, AppError> {
    trusted(window.label())?;
    let lib = state.library.clone();
    tauri::async_runtime::spawn_blocking(move || load(&lib))
        .await
        .map_err(|_| err("MEDIA_STORE", "读取媒体库线程失败"))?
}
#[tauri::command]
pub async fn media_library_save(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    state: State<'_, Backend>,
    expected_revision: u64,
    data: Value,
) -> Result<Document, AppError> {
    trusted(window.label())?;
    use tauri::Emitter;
    let lib = state.library.clone();
    let saved = tauri::async_runtime::spawn_blocking(move || save(&lib, expected_revision, data))
        .await
        .map_err(|_| err("MEDIA_STORE", "保存媒体库线程失败"))??;
    let _ = app.emit("media-library:changed", saved.revision);
    Ok(saved)
}
#[tauri::command]
pub async fn media_library_upsert_batch(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    state: State<'_, Backend>,
    batch: MediaLibraryBatch,
) -> Result<UpsertBatchReceipt, AppError> {
    trusted(window.label())?;
    use tauri::Emitter;
    let lib = state.library.clone();
    let receipt = tauri::async_runtime::spawn_blocking(move || upsert_batch(&lib, batch))
        .await
        .map_err(|_| err("MEDIA_STORE", "批量保存媒体库线程失败"))??;
    if receipt.changed {
        let _ = app.emit("media-library:changed", receipt.revision);
    }
    Ok(receipt)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn persists_reopens_and_rejects_stale_or_corrupt_updates() {
        let dir = tempfile::tempdir().unwrap();
        let lib = Library::open(dir.path()).unwrap();
        let mut doc = load(&lib).unwrap();
        doc.data["music"] = serde_json::json!([{"id":"a","title":"Fixture"}]);
        save(&lib, 0, doc.data.clone()).unwrap();
        assert_eq!(load(&lib).unwrap().data, doc.data);
        assert_eq!(
            save(&lib, 0, doc.data.clone()).unwrap_err().code,
            "MEDIA_STORE_CONFLICT"
        );
        let mut duplicate = doc.data;
        duplicate["music"] = serde_json::json!([{"id":"same"},{"id":"same"}]);
        assert!(save(&lib, 1, duplicate).is_err());
        lib.connect()
            .unwrap()
            .execute("UPDATE media_library_document SET body='broken'", [])
            .unwrap();
        assert_eq!(load(&lib).unwrap_err().code, "MEDIA_STORE_CORRUPT");
    }
}

/// Source removal changes app indexing only. Annotations remain for future re-import.
pub fn remove_source(lib: &Library, source_id: &str) -> Result<u64, AppError> {
    for _ in 0..3 {
        let mut doc = load(lib)?;
        let mut changed = false;
        for key in ["music", "books", "sources"] {
            let rows = doc.data[key]
                .as_array_mut()
                .ok_or_else(|| err("MEDIA_STORE_INVALID", "媒体集合无效"))?;
            let count = rows.len();
            rows.retain(|row| row.get("user_id").and_then(Value::as_str) != Some(source_id));
            changed |= count != rows.len();
        }
        if !changed {
            return Ok(doc.revision);
        }
        match save(lib, doc.revision, doc.data) {
            Ok(saved) => return Ok(saved.revision),
            Err(e) if e.code == "MEDIA_STORE_CONFLICT" => continue,
            Err(e) => return Err(e),
        }
    }
    Err(err(
        "MEDIA_STORE_CONFLICT",
        "来源清理期间媒体库发生变化，请重试",
    ))
}
#[cfg(test)]
mod source_tests {
    use super::*;
    #[test]
    fn source_removal_preserves_other_sources_annotations_and_files() {
        let dir = tempfile::tempdir().unwrap();
        let lib = Library::open(dir.path()).unwrap();
        let mut doc = load(&lib).unwrap();
        doc.data["music"] =
            serde_json::json!([{"id":"a","user_id":"remove"},{"id":"b","user_id":"keep"}]);
        doc.data["books"] = serde_json::json!([{"id":"book","user_id":"remove"}]);
        doc.data["notes"] = serde_json::json!([{"id":"note","book_id":"book"}]);
        doc.data["sources"] = serde_json::json!([{"id":"source","user_id":"remove"}]);
        save(&lib, 0, doc.data).unwrap();
        let file = dir.path().join("keep.epub");
        std::fs::write(&file, b"fixture").unwrap();
        remove_source(&lib, "remove").unwrap();
        let data = load(&lib).unwrap().data;
        assert_eq!(data["music"].as_array().unwrap().len(), 1);
        assert_eq!(data["music"][0]["id"], "b");
        assert!(data["books"].as_array().unwrap().is_empty());
        assert_eq!(data["notes"][0]["id"], "note");
        assert!(file.is_file());
    }
    #[test]
    fn upsert_batch_merges_updates_preserves_siblings_and_skips_unchanged_revision() {
        let dir = tempfile::tempdir().unwrap();
        let lib = Library::open(dir.path()).unwrap();
        let first = upsert_batch(
            &lib,
            MediaLibraryBatch {
                books: Some(vec![
                    serde_json::json!({"id":"book-1","title":"Initial"}),
                    serde_json::json!({"id":"book-2","title":"Keep Me"}),
                ]),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(first, UpsertBatchReceipt { revision: 1, changed: true });

        let noop = upsert_batch(
            &lib,
            MediaLibraryBatch {
                books: Some(vec![serde_json::json!({"id":"book-1","title":"Initial"})]),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(noop, UpsertBatchReceipt { revision: 1, changed: false });

        let updated = upsert_batch(
            &lib,
            MediaLibraryBatch {
                books: Some(vec![serde_json::json!({"id":"book-1","title":"Updated"})]),
                music: Some(vec![serde_json::json!({"id":"track-1","title":"Song"})]),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(updated, UpsertBatchReceipt { revision: 2, changed: true });

        let doc = load(&lib).unwrap();
        assert_eq!(doc.revision, 2);
        assert_eq!(doc.data["books"][0]["title"], "Updated");
        assert_eq!(doc.data["books"][1]["title"], "Keep Me");
        assert_eq!(doc.data["music"][0]["id"], "track-1");
    }
}
