//! Public metadata, RSS and subtitle transport, isolated from account cookie jars.
use crate::settings::AppError;
use futures_util::StreamExt;
use serde::Serialize;
use std::{
    collections::{BTreeMap, HashMap},
    sync::{Mutex, OnceLock},
    time::Duration,
};
use tokio_util::sync::CancellationToken;
fn requests() -> &'static Mutex<HashMap<String, (String, CancellationToken)>> {
    static MAP: OnceLock<Mutex<HashMap<String, (String, CancellationToken)>>> = OnceLock::new();
    MAP.get_or_init(Default::default)
}
struct Guard(String);
impl Drop for Guard {
    fn drop(&mut self) {
        if let Ok(mut map) = requests().lock() {
            map.remove(&self.0);
        }
    }
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Reply {
    status: u16,
    headers: BTreeMap<String, String>,
    body: String,
}
#[tauri::command]
pub async fn media_fetch(
    window: tauri::WebviewWindow,
    request_id: String,
    url: String,
    method: String,
    mut headers: BTreeMap<String, String>,
    body: Option<String>,
) -> Result<Reply, AppError> {
    let error = |msg: &str| AppError::new("MEDIA_HTTP", msg, true);
    if !matches!(
        window.label(),
        "main" | "sources" | "music" | "reader" | "preview" | "player"
    ) || request_id.is_empty()
        || request_id.len() > 128
    {
        return Err(error("媒体请求来源无效"));
    }
    let target = url::Url::parse(&url).map_err(|_| error("媒体请求地址无效"))?;
    if !matches!(target.scheme(), "http" | "https")
        || !target.username().is_empty()
        || target.password().is_some()
        || body.as_ref().is_some_and(|b| b.len() > 2 * 1024 * 1024)
    {
        return Err(error("媒体请求参数无效"));
    }
    if !matches!(method.as_str(), "GET" | "POST") {
        return Err(error("媒体请求方式无效"));
    }
    headers.retain(|k, _| {
        matches!(
            k.to_ascii_lowercase().as_str(),
            "content-type" | "accept" | "user-agent" | "referer" | "origin"
        )
    });
    if let Some(config_key) = subtitle_registration_key(&target, &method) {
        let key = crate::provider_config::media_key(config_key);
        if key.is_empty() {
            return Err(AppError::new(
                "SUBTITLE_CONFIG",
                "此开发包缺少字幕服务配置",
                false,
            ));
        }
        headers.insert("Api-Key".into(), key);
        headers.retain(|name, _| !name.eq_ignore_ascii_case("user-agent"));
        headers.insert(
            "User-Agent".into(),
            format!("BoxPlayer v{}", env!("CARGO_PKG_VERSION")),
        );
    }
    let cancel = CancellationToken::new();
    {
        let mut map = requests().lock().map_err(|_| error("媒体请求锁定失败"))?;
        if map.len() >= 32 || map.contains_key(&request_id) {
            return Err(error("媒体请求过多或编号重复"));
        }
        map.insert(request_id.clone(), (window.label().into(), cancel.clone()));
    }
    let _guard = Guard(request_id);
    let client = crate::network_proxy::client()?;
    let work = async {
        let mut target = target;
        let mut method = method;
        let mut body = body;
        let mut headers = headers;
        let mut redirects = 0;
        let response = loop {
            let mut request = client
                .request(
                    if method == "POST" {
                        reqwest::Method::POST
                    } else {
                        reqwest::Method::GET
                    },
                    target.clone(),
                )
                .timeout(Duration::from_secs(45));
            for (k, v) in &headers {
                request = request.header(k, v)
            }
            if let Some(value) = body.as_ref() {
                request = request.body(value.clone())
            }
            let response = request
                .send()
                .await
                .map_err(|_| error("媒体服务连接失败，请检查网络与代理"))?;
            if !response.status().is_redirection() {
                break response;
            }
            if redirects >= 5 {
                return Err(error("媒体服务重定向过多"));
            }
            let location = response
                .headers()
                .get(reqwest::header::LOCATION)
                .and_then(|v| v.to_str().ok())
                .ok_or_else(|| error("媒体服务重定向无效"))?;
            let next = redirect_target(&target, location)?;
            if target.origin() != next.origin() {
                headers.retain(|k, _| {
                    matches!(
                        k.to_ascii_lowercase().as_str(),
                        "accept" | "user-agent" | "content-type"
                    )
                });
            }
            if matches!(response.status().as_u16(), 301 | 302 | 303) {
                method = "GET".into();
                body = None;
                headers.retain(|k, _| !k.eq_ignore_ascii_case("content-type"));
            }
            target = next;
            redirects += 1;
        };
        let status = response.status().as_u16();
        let mut headers = BTreeMap::new();
        if let Some(value) = response
            .headers()
            .get("content-type")
            .and_then(|v| v.to_str().ok())
        {
            headers.insert("content-type".into(), value.into());
        }
        let mut stream = response.bytes_stream();
        let mut bytes = vec![];
        while let Some(chunk) = stream.next().await {
            let chunk = chunk.map_err(|_| error("媒体响应读取失败"))?;
            if bytes.len() + chunk.len() > 8 * 1024 * 1024 {
                return Err(error("媒体服务响应超过8MB"));
            }
            bytes.extend_from_slice(&chunk);
        }
        use base64::Engine;
        Ok(Reply {
            status,
            headers,
            body: base64::engine::general_purpose::STANDARD.encode(bytes),
        })
    };
    tokio::select! {result=work=>result,_=cancel.cancelled()=>Err(AppError::new("CANCELLED","媒体请求已取消",true))}
}
#[tauri::command]
pub fn media_fetch_cancel(window: tauri::WebviewWindow, request_id: String) {
    if let Ok(map) = requests().lock() {
        if let Some((owner, cancel)) = map.get(&request_id) {
            if owner == window.label() {
                cancel.cancel();
            }
        }
    }
}

fn redirect_target(from: &url::Url, location: &str) -> Result<url::Url, AppError> {
    let next = from
        .join(location)
        .map_err(|_| AppError::new("MEDIA_HTTP", "媒体服务重定向地址无效", false))?;
    if !matches!(next.scheme(), "http" | "https")
        || !next.username().is_empty()
        || next.password().is_some()
        || (from.scheme() == "https" && next.scheme() != "https")
    {
        return Err(AppError::new("MEDIA_HTTP", "媒体服务重定向不安全", false));
    }
    Ok(next)
}

fn subtitle_registration_key(target: &url::Url, method: &str) -> Option<&'static str> {
    if target.scheme() != "https"
        || target.host_str() != Some("api.opensubtitles.com")
        || target.port_or_known_default() != Some(443)
    {
        return None;
    }
    match (method, target.path()) {
        ("GET", "/api/v1/subtitles") => Some("SUBTITLE_SEARCH_API_KEY"),
        ("POST", "/api/v1/download") => Some("SUBTITLE_DOWNLOAD_API_KEY"),
        _ => None,
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn redirects_reject_credentials_downgrade_and_local_protocols() {
        let from = url::Url::parse("https://example.org/feed").unwrap();
        assert_eq!(
            redirect_target(&from, "/rss").unwrap().as_str(),
            "https://example.org/rss"
        );
        for value in [
            "http://example.org/rss",
            "file:///etc/passwd",
            "https://name:secret@example.org/rss",
        ] {
            assert!(redirect_target(&from, value).is_err())
        }
    }
}
