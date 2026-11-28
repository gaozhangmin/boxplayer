use crate::settings::AppError;
use serde_json::Value;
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

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn explicit_language_wins_and_ui_language_is_independent() {
        assert_eq!(resolve(&json!({"language":"en","metadataLanguage":"ja-JP"}), None).unwrap(), "ja-JP");
        assert_eq!(resolve(&json!({"metadataLanguage":"ja-JP"}), Some("fr-FR")).unwrap(), "fr-FR");
        assert_eq!(resolve(&json!({"language":"en"}), None).unwrap(), "zh-CN");
        assert!(resolve(&json!({"metadataLanguage":"unsupported"}), None).is_err());
        assert!(resolve(&json!({}), Some("")).is_err());
    }
}
