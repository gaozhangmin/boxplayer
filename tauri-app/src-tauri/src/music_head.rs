//! Bounded original-media transport. Parsing stays in the shared local JS bundle.
use crate::{commands::Backend, gateway::ResolvedMedia, settings::AppError};
use base64::Engine;
use futures_util::StreamExt;
use tauri::State;
const LIMIT: usize = 1024 * 1024;

#[tauri::command]
pub async fn music_read_head(
    state: State<'_, Backend>,
    media: ResolvedMedia,
) -> Result<String, AppError> {
    // The existing gateway owns source/account headers, proxy routing and refresh.
    let url = state.gateway.register(media).await?;
    let result = async {
        let client = reqwest::Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(std::time::Duration::from_secs(8))
            .build()
            .map_err(|_| AppError::new("MUSIC_HEAD", "Cannot create header transport", true))?;
        let response = client
            .get(&url)
            .header("Range", format!("bytes=0-{}", LIMIT - 1))
            .header("Accept-Encoding", "identity")
            .send()
            .await
            .map_err(|_| AppError::new("MUSIC_HEAD", "Music header unavailable", true))?;
        let status = response.status().as_u16();
        if !matches!(status, 200 | 206)
            || (status == 206
                && !response
                    .headers()
                    .get("content-range")
                    .and_then(|value| value.to_str().ok())
                    .unwrap_or("")
                    .starts_with("bytes 0-"))
        {
            return Err(AppError::new(
                "MUSIC_HEAD",
                "Invalid header range response",
                true,
            ));
        }
        let content_type = response
            .headers()
            .get("content-type")
            .and_then(|value| value.to_str().ok())
            .unwrap_or("")
            .to_ascii_lowercase();
        if content_type.contains("text/html") || content_type.contains("application/json") {
            return Err(AppError::new(
                "MUSIC_HEAD",
                "Music header returned a non-audio response",
                true,
            ));
        }
        let mut stream = response.bytes_stream();
        let mut bytes = Vec::with_capacity(LIMIT);
        while bytes.len() < LIMIT {
            let Some(chunk) = stream.next().await else {
                break;
            };
            let chunk =
                chunk.map_err(|_| AppError::new("MUSIC_HEAD", "Music header interrupted", true))?;
            bytes.extend_from_slice(&chunk[..chunk.len().min(LIMIT - bytes.len())]);
        }
        Ok(base64::engine::general_purpose::STANDARD.encode(bytes))
    }
    .await;
    state.gateway.revoke(&url).await;
    result
}
