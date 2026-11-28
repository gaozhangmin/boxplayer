//! Original Reedy DTO boundary; SQL implementation lives in reedy_db.
use crate::{commands::Backend, settings::AppError, storage::Library};
use serde_json::Value;
use tauri::State;
pub fn request(lib: &Library, channel: &str, args: &[Value]) -> Result<Value, AppError> {
    if channel.starts_with("documentReading:") { return crate::document_reading::request(lib, channel, args); }
    crate::reedy_db::request(lib, channel, args)
}
#[tauri::command]
pub async fn intelligence_reedy(
    window: tauri::WebviewWindow,
    state: State<'_, Backend>,
    channel: String,
    args: Vec<Value>,
) -> Result<Value, AppError> {
    if !matches!(window.label(), "main" | "reader" | "settings") {
        return Err(AppError::new("REEDY_INPUT", "阅读索引窗口无效", false));
    }
    let library = state.library.clone();
    tauri::async_runtime::spawn_blocking(move || request(&library, &channel, &args))
        .await
        .map_err(|_| AppError::new("REEDY_STORE", "阅读索引任务中断，原数据已保留", true))?
}
#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn preserves_index_citations_and_spoiler_bounds_after_reopen() {
        let dir = tempfile::tempdir().unwrap();
        let lib = Library::open(dir.path()).unwrap();
        let chunks = json!([{"id":"early","book_hash":"book","position_index":10,"section_index":0,"text":"Alice meets the rabbit","start_cfi":"epubcfi(/6/2)","end_cfi":"epubcfi(/6/4)"},{"id":"later","book_hash":"book","position_index":900,"section_index":1,"text":"Alice later ending","start_cfi":"epubcfi(/6/8)","end_cfi":"epubcfi(/6/10)"}]);
        request(&lib, "reedy:store-chunks", &[chunks]).unwrap();
        request(&lib,"reedy:store-embeddings",&[json!([{"book_hash":"book","chunk_id":"early","embedding":[1.,0.]},{"book_hash":"book","chunk_id":"later","embedding":[0.,1.]}])]).unwrap();
        request(
            &lib,
            "reedy:store-meta",
            &[json!({"book_hash":"book","indexing_status":"indexed","embedding_dim":2})],
        )
        .unwrap();
        let reopened = Library::open(dir.path()).unwrap();
        assert_eq!(
            request(&reopened, "reedy:is-indexed", &[json!("book")]).unwrap(),
            json!(true)
        );
        let hits = request(
            &reopened,
            "reedy:search",
            &[
                json!("book"),
                json!([1., 0.]),
                json!("Alice"),
                json!(5),
                json!(100),
            ],
        )
        .unwrap();
        assert_eq!(hits.as_array().unwrap().len(), 1);
        assert_eq!(hits[0]["chunk"]["id"], "early");
        assert_eq!(hits[0]["chunk"]["start_cfi"], "epubcfi(/6/2)");
        assert!(request(
            &reopened,
            "reedy:search",
            &[json!("other"), json!([]), json!("Alice"), json!(5)]
        )
        .unwrap()
        .as_array()
        .unwrap()
        .is_empty());
        request(&reopened, "reedy:clear-book", &[json!("book")]).unwrap();
        assert_eq!(
            request(&reopened, "reedy:is-indexed", &[json!("book")]).unwrap(),
            json!(false)
        );
    }
    #[test]
    fn isolates_memory_scopes_and_persists_skill_switches() {
        let dir = tempfile::tempdir().unwrap();
        let lib = Library::open(dir.path()).unwrap();
        let row=request(&lib,"reedy:write-memory",&[json!({"scope":"book","scope_key":"one","key":"preference","summary":"fixture memory"})]).unwrap();
        assert!(request(
            &lib,
            "reedy:list-memories",
            &[json!("book"), json!("two"), json!(10)]
        )
        .unwrap()
        .as_array()
        .unwrap()
        .is_empty());
        assert_eq!(
            request(&lib, "reedy:delete-memory", &[row["id"].clone()]).unwrap(),
            json!(true)
        );
        request(
            &lib,
            "reedy:toggle-skill",
            &[json!("quote-finder"), json!(false)],
        )
        .unwrap();
        let skills = request(&lib, "reedy:list-skills", &[]).unwrap();
        assert_eq!(
            skills
                .as_array()
                .unwrap()
                .iter()
                .find(|s| s["id"] == "quote-finder")
                .unwrap()["enabled"],
            false
        );
        assert!(request(
            &lib,
            "reedy:store-embeddings",
            &[json!([{"book_hash":"one","chunk_id":"id","embedding":["bad"]}])]
        )
        .is_err());
    }
}
