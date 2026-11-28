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
}
