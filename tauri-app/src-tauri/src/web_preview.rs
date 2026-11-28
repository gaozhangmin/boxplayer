//! Remote previews never receive desktop IPC capability or application credentials.
use crate::settings::AppError;
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};
fn validate(value: &str) -> Result<url::Url, AppError> {
    let url = url::Url::parse(value)
        .map_err(|_| AppError::new("WEB_PREVIEW_URL", "网页地址无效", false))?;
    if !matches!(url.scheme(), "http" | "https")
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err(AppError::new(
            "WEB_PREVIEW_URL",
            "网页仅支持无内嵌密码的HTTP(S)地址",
            false,
        ));
    }
    Ok(url)
}
#[tauri::command]
pub async fn web_preview_open(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    url: String,
    user_agent: String,
    referer: String,
) -> Result<(), AppError> {
    if !matches!(
        window.label(),
        "main" | "sources" | "preview" | "music" | "reader"
    ) || user_agent.len() > 1024
        || user_agent.chars().any(char::is_control)
    {
        return Err(AppError::new(
            "WEB_PREVIEW_OWNER",
            "网页预览参数无效",
            false,
        ));
    }
    let target = validate(&url)?;
    if !referer.is_empty() {
        validate(&referer)?;
    }
    #[cfg(not(target_os = "macos"))]
    if !referer.is_empty() {
        return Err(AppError::new(
            "WEB_PREVIEW_REFERER",
            "当前平台未接入自定义Referer；清空后可使用普通网页预览",
            false,
        ));
    }
    if let Some(old) = app.get_webview_window("web-preview") {
        old.close()
            .map_err(|_| AppError::new("WEB_PREVIEW_WINDOW", "无法关闭原网页预览", true))?;
    }
    let builder = WebviewWindowBuilder::new(
        &app,
        "web-preview",
        WebviewUrl::External(if referer.is_empty() {
            target
        } else {
            url::Url::parse("about:blank").unwrap()
        }),
    )
    .title("BoxPlayer · Web Preview")
    .inner_size(1000.0, 760.0)
    .incognito(true)
    .on_navigation(|url| matches!(url.scheme(), "http" | "https" | "about"));
    let builder = if user_agent.is_empty() {
        builder
    } else {
        builder.user_agent(&user_agent)
    };
    let view = builder
        .build()
        .map_err(|_| AppError::new("WEB_PREVIEW_WINDOW", "无法创建网页预览", true))?;
    #[cfg(target_os = "macos")]
    if !referer.is_empty() {
        view.with_webview(move |platform| unsafe {
            use objc2::{msg_send, runtime::AnyObject};
            use objc2_foundation::{NSMutableURLRequest, NSString, NSURL};
            let Some(url) = NSURL::URLWithString(&NSString::from_str(&url)) else {
                return;
            };
            let request = NSMutableURLRequest::requestWithURL(&url);
            request.setValue_forHTTPHeaderField(
                Some(&NSString::from_str(&referer)),
                &NSString::from_str("Referer"),
            );
            let native = platform.inner() as *mut AnyObject;
            let _: *mut AnyObject = msg_send![native,loadRequest:&*request];
        })
        .map_err(|_| AppError::new("WEB_PREVIEW_REFERER", "无法设置网页Referer", true))?;
    }
    #[cfg(not(target_os = "macos"))]
    let _ = view;
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn remote_preview_rejects_local_and_credential_bearing_urls() {
        assert!(validate("https://example.invalid/path").is_ok());
        for url in [
            "file:///etc/passwd",
            "javascript:alert(1)",
            "https://user:password@example.invalid/",
        ] {
            assert!(validate(url).is_err())
        }
    }
}
