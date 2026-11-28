//! Fixed LibreOffice invocation; no shell, arbitrary executable, or user profile reuse.
use crate::{commands::Backend, settings::AppError};
use std::path::PathBuf;
use tauri::{Manager, State};
fn converter() -> Option<PathBuf> {
    let candidates = if cfg!(target_os = "macos") {
        vec![
            "/Applications/LibreOffice.app/Contents/MacOS/soffice",
            "/opt/homebrew/bin/soffice",
            "/usr/local/bin/soffice",
        ]
    } else if cfg!(target_os = "windows") {
        vec![
            r"C:\Program Files\LibreOffice\program\soffice.exe",
            r"C:\Program Files (x86)\LibreOffice\program\soffice.exe",
        ]
    } else {
        vec!["/usr/bin/soffice", "/usr/bin/libreoffice"]
    };
    candidates
        .into_iter()
        .map(PathBuf::from)
        .find(|p| p.is_file())
}
#[tauri::command]
pub fn office_preview_capability() -> bool {
    converter().is_some()
}
#[tauri::command]
pub async fn office_convert(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    state: State<'_, Backend>,
    source_id: String,
    file_id: String,
    name: String,
) -> Result<String, AppError> {
    if !matches!(window.label(), "main" | "sources" | "preview") {
        return Err(AppError::new("OFFICE_SCOPE", "此窗口不能转换文档", false));
    }
    let executable = converter().ok_or_else(|| {
        AppError::new(
            "OFFICE_TOOL_MISSING",
            "Office 转 PDF 需要本机 LibreOffice，请安装后重试",
            false,
        )
    })?;
    let ext = std::path::Path::new(&name)
        .extension()
        .and_then(|v| v.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if !matches!(
        ext.as_str(),
        "doc"
            | "docx"
            | "docm"
            | "dot"
            | "rtf"
            | "odt"
            | "xls"
            | "xlsx"
            | "ods"
            | "ppt"
            | "pptx"
            | "odp"
            | "wps"
    ) {
        return Err(AppError::new(
            "OFFICE_FORMAT",
            "不支持此 Office 转换格式",
            false,
        ));
    }
    let directory = std::sync::Arc::new(
        tempfile::Builder::new()
            .prefix("boxplayer-office-")
            .tempdir()
            .map_err(AppError::io)?,
    );
    let input = directory.path().join(format!("input.{ext}"));
    if state.library.sources()?.iter().any(|s| s.id == source_id) {
        let path = state.library.resolve(&source_id, &file_id)?;
        if std::fs::metadata(&path).map_err(AppError::io)?.len() > 128 * 1024 * 1024 {
            return Err(AppError::new(
                "OFFICE_LIMIT",
                "文档超过128MB转换限制",
                false,
            ));
        }
        std::fs::copy(path, &input).map_err(AppError::io)?;
    } else {
        let mut media = state
            .gateway
            .resolve_queue_item(crate::gateway::ResolvedMedia {
                schema_version: 1,
                source_id: source_id.clone(),
                account_id: source_id,
                file_id,
                url: "boxplayer-queue:".into(),
                headers: Default::default(),
                expires_at: None,
            })
            .await?;
        state.accounts.media_headers(&mut media)?;
        let url = state.gateway.register(media).await?;
        let result = async {
            use futures_util::StreamExt;
            let response = reqwest::Client::builder()
                .no_proxy()
                .build()
                .map_err(|_| AppError::new("OFFICE_FETCH", "无法创建文档传输", true))?
                .get(&url)
                .send()
                .await
                .map_err(|_| AppError::new("OFFICE_FETCH", "无法读取云端文档", true))?;
            if !response.status().is_success() {
                return Err(AppError::new("OFFICE_FETCH", "云端文档返回错误", true));
            }
            let mut chunks = response.bytes_stream();
            let mut data = vec![];
            while let Some(chunk) = chunks.next().await {
                let chunk =
                    chunk.map_err(|_| AppError::new("OFFICE_FETCH", "文档传输中断", true))?;
                if data.len() + chunk.len() > 128 * 1024 * 1024 {
                    return Err(AppError::new(
                        "OFFICE_LIMIT",
                        "文档超过128MB转换限制",
                        false,
                    ));
                }
                data.extend_from_slice(&chunk)
            }
            std::fs::write(&input, data).map_err(AppError::io)
        }
        .await;
        state.gateway.revoke(&url).await;
        result?;
    }
    let profile = url::Url::from_directory_path(directory.path().join("profile"))
        .map_err(|_| AppError::new("OFFICE_PROFILE", "无法创建隔离转换环境", false))?;
    let mut command = tokio::process::Command::new(executable);
    command
        .arg(format!("-env:UserInstallation={profile}"))
        .args([
            "--headless",
            "--nologo",
            "--nodefault",
            "--norestore",
            "--convert-to",
            "pdf",
            "--outdir",
        ])
        .arg(directory.path())
        .arg(&input)
        .kill_on_drop(true)
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null());
    let status = tokio::time::timeout(std::time::Duration::from_secs(60), command.status())
        .await
        .map_err(|_| AppError::new("OFFICE_TIMEOUT", "Office 转换超时", true))?
        .map_err(AppError::io)?;
    let output = directory.path().join("input.pdf");
    if !status.success() || !output.is_file() {
        return Err(AppError::new(
            "OFFICE_FAILED",
            "Office 未生成有效 PDF",
            true,
        ));
    }
    let mut pdf = std::fs::File::open(&output).map_err(AppError::io)?;
    if pdf.metadata().map_err(AppError::io)?.len() > 128 * 1024 * 1024 {
        return Err(AppError::new("OFFICE_LIMIT", "转换后的PDF超过128MB", false));
    }
    let mut prefix = [0u8; 5];
    use std::io::Read;
    pdf.read_exact(&mut prefix).map_err(AppError::io)?;
    if !prefix.starts_with(b"%PDF-") {
        return Err(AppError::new(
            "OFFICE_FAILED",
            "Office 返回了无效 PDF",
            true,
        ));
    }
    let _ = app;
    crate::media_assets::temporary(window.label(), output, directory)
}
