use crate::settings::AppError;
use serde_json::Value;
use std::sync::Arc;
use tauri::Manager;

pub(crate) fn resolve(settings: &Value, explicit: Option<&str>) -> Result<String, AppError> {
    let selected = match explicit {
        Some(language) => language,
        None => match settings.get("metadataLanguage") {
            None => "zh-CN", // Compatibility until old settings acquire the new field.
            Some(value) => value.as_str().ok_or_else(invalid)?,
        },
    };
    let supported: Vec<Value> = serde_json::from_str(include_str!("../../src/platform/metadataLanguages.json"))
        .map_err(|_| invalid())?;
    if !supported.iter().any(|language| language["value"].as_str() == Some(selected)) {
        return Err(invalid());
    }
    Ok(selected.to_owned())
}
fn invalid() -> AppError { AppError::new("METADATA_LANGUAGE", "不支持的元数据语言", false) }

pub(crate) fn current(app: &tauri::AppHandle, explicit: Option<&str>) -> Result<String, AppError> {
    // Use the settings wire contract so Jason retains exclusive ownership of Settings.
    let settings = {
        let shell = app.state::<crate::ShellState>();
        let store = shell.store.lock().map_err(|_| crate::poisoned())?;
        serde_json::to_value(&store.current).map_err(|_| invalid())?
    }; // Release the settings lock before any HTTP work.
    resolve(&settings, explicit)
}

pub(crate) fn prefers_original_poster(app: &tauri::AppHandle) -> bool {
    let state = app.state::<crate::ShellState>();
    state.store.lock().is_ok_and(|store| store.current.prefer_original_language_posters)
}

fn poster_target(metadata: &mut Value) -> &mut Value {
    let data = if metadata.get("data").is_some() { &mut metadata["data"] } else { metadata };
    if data.get("tv").is_some() { &mut data["tv"] } else { data }
}

fn select_original_poster<'a>(images: &'a Value, language: &str) -> Option<&'a str> {
    images.get("posters")?.as_array()?.iter()
        .filter(|image| image["iso_639_1"].as_str() == Some(language))
        .filter_map(|image| {
            let path = image["file_path"].as_str()?;
            let (name, suffix) = path.strip_prefix('/')?.rsplit_once('.')?;
            if name.is_empty() || !matches!(suffix, "jpg" | "png" | "webp")
                || !name.bytes().all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-')) {
                return None;
            }
            Some((path, image["vote_count"].as_u64().unwrap_or(0)))
        })
        .max_by_key(|(_, votes)| *votes).map(|(path, _)| path)
}

pub(crate) async fn apply_original_poster(gateway: &Arc<crate::gateway::Gateway>, kind: &str, metadata: &mut Value) {
    let target = poster_target(metadata);
    let Some(id) = target["id"].as_u64().filter(|id| *id > 0) else { return; };
    let Some(language) = target["original_language"].as_str()
        .filter(|language| (2..=3).contains(&language.len()) && language.bytes().all(|byte| byte.is_ascii_lowercase()))
    else { return; };
    let url = format!("https://api.boxplayer.cc/api/tmdb/proxy/{kind}/{id}/images?language={language}&include_image_language={language}");
    let Ok(response) = gateway.request(crate::gateway::HttpRequest {
        request_id: uuid::Uuid::new_v4().to_string(),
        provider_id: "catalog".into(), account_id: String::new(), method: "GET".into(),
        url, headers: Default::default(), body: None, timeout_ms: Some(5_000), proxy: None,
    }).await else { return; };
    if response.status != 200 { return; }
    let Ok(images) = serde_json::from_slice::<Value>(&response.body) else { return; };
    if let Some(poster) = select_original_poster(images.get("data").unwrap_or(&images), language) {
        target["poster_path"] = Value::String(poster.to_owned());
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn original_poster_requires_matching_language_and_safe_image_path() {
        let images = json!({"posters": [
            {"file_path":"/english.jpg","iso_639_1":"en","vote_count":900},
            {"file_path":"//bad.invalid/img.jpg","iso_639_1":"ja","vote_count":1000},
            {"file_path":"/original.jpg","iso_639_1":"ja","vote_count":12},
            {"file_path":"/other.png","iso_639_1":"ja","vote_count":2}
        ]});
        assert_eq!(select_original_poster(&images, "ja"), Some("/original.jpg"));
        assert_eq!(select_original_poster(&images, "ko"), None);
    }
    #[test]
    fn explicit_language_wins_and_ui_language_is_independent() {
        assert_eq!(resolve(&json!({"language":"en","metadataLanguage":"ja-JP"}), None).unwrap(), "ja-JP");
        assert_eq!(resolve(&json!({"metadataLanguage":"ja-JP"}), Some("fr-FR")).unwrap(), "fr-FR");
        assert_eq!(resolve(&json!({"language":"en"}), None).unwrap(), "zh-CN");
        assert!(resolve(&json!({"metadataLanguage":"unsupported"}), None).is_err());
        assert!(resolve(&json!({}), Some("")).is_err());
    }
}
