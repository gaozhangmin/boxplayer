//! Fixed, local OpenDataLoader PDF conversion. No shell or renderer-supplied executable/path.
use crate::{commands::Backend, settings::AppError, storage::Library};
use futures_util::StreamExt;
use rusqlite::{params, OptionalExtension};
use serde::Serialize;
use serde_json::Value;
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, OnceLock},
    time::Duration,
};
use tauri::State;
use tauri_plugin_dialog::DialogExt;
use tokio_util::sync::CancellationToken;
const INPUT_LIMIT: u64 = 200 * 1024 * 1024;
const OUTPUT_LIMIT: u64 = 16 * 1024 * 1024;
fn error(code: &'static str, message: &str) -> AppError {
    AppError::new(code, message, false)
}
fn failed() -> AppError {
    error(
        "PDF_TOOLS_FAILED",
        "PDF解析失败，请检查OpenDataLoader及Java环境",
    )
}
fn cancelled() -> AppError {
    error("PDF_TOOLS_CANCELLED", "PDF解析已取消")
}
fn scope(owner: &str) -> Result<(), AppError> {
    if matches!(owner, "main" | "reader" | "preview") {
        Ok(())
    } else {
        Err(error("PDF_TOOLS_SCOPE", "此窗口不能解析PDF"))
    }
}
fn artifacts() -> &'static Mutex<HashMap<String, String>> {
    static ARTIFACTS: OnceLock<Mutex<HashMap<String, String>>> = OnceLock::new();
    ARTIFACTS.get_or_init(Default::default)
}
fn jobs() -> &'static Mutex<HashMap<String, (String, CancellationToken)>> {
    static JOBS: OnceLock<Mutex<HashMap<String, (String, CancellationToken)>>> = OnceLock::new();
    JOBS.get_or_init(Default::default)
}
fn pre_cancelled() -> &'static Mutex<HashMap<String, (String, std::time::Instant)>> {
    static CANCELLED: OnceLock<Mutex<HashMap<String, (String, std::time::Instant)>>> =
        OnceLock::new();
    CANCELLED.get_or_init(Default::default)
}
struct Job(String);
impl Drop for Job {
    fn drop(&mut self) {
        if let Ok(mut jobs) = jobs().lock() {
            if let Some((_, token)) = jobs.remove(&self.0) {
                token.cancel();
            }
        }
    }
}
pub fn close(owner: &str) {
    if let Ok(mut pending) = pre_cancelled().lock() {
        pending.retain(|_, (value, _)| value != owner);
    }
    if let Ok(mut artifacts) = artifacts().lock() {
        artifacts.retain(|_, value| value != owner);
    }
    if let Ok(jobs) = jobs().lock() {
        for (_, (job_owner, token)) in jobs.iter() {
            if job_owner == owner {
                token.cancel()
            }
        }
    }
}
fn register(owner: &str, id: &str) -> Result<(Job, CancellationToken), AppError> {
    scope(owner)?;
    uuid::Uuid::parse_str(id).map_err(|_| failed())?;
    let mut jobs = jobs().lock().map_err(|_| failed())?;
    let mut pending = pre_cancelled().lock().map_err(|_| failed())?;
    pending.retain(|_, (_, time)| time.elapsed() < Duration::from_secs(60));
    if let Some((pending_owner, _)) = pending.get(id) {
        if pending_owner != owner {
            return Err(error("PDF_TOOLS_SCOPE", "PDF请求不属于此窗口"));
        }
        pending.remove(id);
        return Err(cancelled());
    }
    if jobs.contains_key(id) || jobs.len() >= 4 {
        return Err(error(
            "PDF_TOOLS_BUSY",
            "PDF解析任务过多，请等待或取消现有任务",
        ));
    }
    let token = CancellationToken::new();
    jobs.insert(id.into(), (owner.into(), token.clone()));
    Ok((Job(id.into()), token))
}
fn tool() -> Option<PathBuf> {
    let name = if cfg!(windows) {
        "opendataloader-pdf.exe"
    } else {
        "opendataloader-pdf"
    };
    let mut roots: Vec<PathBuf> = std::env::var_os("PATH")
        .map(|paths| {
            std::env::split_paths(&paths)
                .filter(|path| path.is_absolute())
                .collect()
        })
        .unwrap_or_default();
    if let Some(home) =
        std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(PathBuf::from)
    {
        roots.push(home.join(".local/bin"));
        if cfg!(target_os = "macos") {
            for version in 10..=15 {
                roots.push(home.join(format!("Library/Python/3.{version}/bin")))
            }
        }
    }
    roots.extend([
        PathBuf::from("/opt/homebrew/bin"),
        PathBuf::from("/usr/local/bin"),
        PathBuf::from("/usr/bin"),
    ]);
    roots
        .into_iter()
        .map(|root| root.join(name))
        .find(|path| path.is_file())
}
#[tauri::command]
pub fn pdf_tools_capability(window: tauri::WebviewWindow) -> Result<bool, AppError> {
    scope(window.label())?;
    Ok(tool().is_some())
}
#[tauri::command]
pub fn pdf_tools_cancel(window: tauri::WebviewWindow, request_id: String) -> Result<(), AppError> {
    cancel_for(window.label(), &request_id)
}
fn cancel_for(owner: &str, id: &str) -> Result<(), AppError> {
    scope(owner)?;
    uuid::Uuid::parse_str(id).map_err(|_| failed())?;
    let jobs = jobs().lock().map_err(|_| failed())?;
    if let Some((actual, token)) = jobs.get(id) {
        if actual != owner {
            return Err(error("PDF_TOOLS_SCOPE", "不能取消其他窗口的PDF解析"));
        }
        token.cancel();
        return Ok(());
    }
    let mut pending = pre_cancelled().lock().map_err(|_| failed())?;
    pending.retain(|_, (_, time)| time.elapsed() < Duration::from_secs(60));
    if let Some((actual, _)) = pending.get(id) {
        if actual != owner {
            return Err(error("PDF_TOOLS_SCOPE", "不能取消其他窗口的PDF解析"));
        }
    }
    if pending.len() < 128 {
        pending.insert(id.into(), (owner.into(), std::time::Instant::now()));
    }
    Ok(())
}

fn grants(lib: &Library) -> Result<rusqlite::Connection, AppError> {
    let db = lib.connect()?;
    db.execute_batch("CREATE TABLE IF NOT EXISTS pdf_tool_grants(id TEXT PRIMARY KEY,path TEXT NOT NULL UNIQUE,name TEXT NOT NULL)").map_err(|_|failed())?;
    Ok(db)
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfGrant {
    id: String,
    name: String,
}
fn valid_pdf(path: &Path) -> Result<(), AppError> {
    use std::io::Read;
    let mut file = std::fs::File::open(path)
        .map_err(|_| error("PDF_TOOLS_SOURCE", "PDF文件不可用，请重新选择"))?;
    if !file.metadata().map_err(|_| failed())?.is_file()
        || file.metadata().map_err(|_| failed())?.len() > INPUT_LIMIT
    {
        return Err(error("PDF_TOOLS_LIMIT", "请选择200MiB以内的PDF文件"));
    }
    let mut prefix = [0; 5];
    file.read_exact(&mut prefix).map_err(|_| failed())?;
    if &prefix != b"%PDF-" {
        return Err(error("PDF_TOOLS_FORMAT", "文件不是有效PDF"));
    }
    Ok(())
}
fn grant_on(db: &rusqlite::Connection, path: &Path) -> Result<PdfGrant, AppError> {
    let path = path.canonicalize().map_err(|_| failed())?;
    valid_pdf(&path)?;
    let name = path
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or_else(failed)?
        .to_string();
    let id = uuid::Uuid::new_v4().to_string();
    let id=db.query_row("INSERT INTO pdf_tool_grants(id,path,name)VALUES(?1,?2,?3) ON CONFLICT(path) DO UPDATE SET name=excluded.name RETURNING id",params![id,path.to_string_lossy(),name],|row|row.get(0)).map_err(|_|failed())?;
    Ok(PdfGrant { id, name })
}
#[cfg(test)]
fn grant(lib: &Library, path: &Path) -> Result<PdfGrant, AppError> {
    grant_on(&grants(lib)?, path)
}
fn grant_batch(lib: &Library, paths: &[PathBuf]) -> Result<Vec<PdfGrant>, AppError> {
    let mut db = grants(lib)?;
    let tx = db.transaction().map_err(|_| failed())?;
    let result = paths
        .iter()
        .map(|path| grant_on(&tx, path))
        .collect::<Result<Vec<_>, _>>()?;
    tx.commit().map_err(|_| failed())?;
    Ok(result)
}
fn grant_path(lib: &Library, id: &str) -> Result<(PathBuf, String), AppError> {
    uuid::Uuid::parse_str(id).map_err(|_| failed())?;
    let row: Option<(String, String)> = grants(lib)?
        .query_row(
            "SELECT path,name FROM pdf_tool_grants WHERE id=?1",
            [id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .map_err(|_| failed())?;
    let (path, name) = row.ok_or_else(|| error("PDF_TOOLS_SOURCE", "PDF授权已移除，请重新选择"))?;
    let saved = PathBuf::from(path);
    let canonical = saved
        .canonicalize()
        .map_err(|_| error("PDF_TOOLS_SOURCE", "PDF文件已移动或删除，请重新选择"))?;
    if saved != canonical {
        return Err(error("PDF_TOOLS_SOURCE", "PDF路径已变化，请重新选择"));
    }
    valid_pdf(&canonical)?;
    Ok((canonical, name))
}
#[tauri::command]
pub async fn pdf_tools_choose(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    state: State<'_, Backend>,
) -> Result<Vec<PdfGrant>, AppError> {
    scope(window.label())?;
    let picker = app.clone();
    let paths = tauri::async_runtime::spawn_blocking(move || {
        picker
            .dialog()
            .file()
            .add_filter("PDF", &["pdf"])
            .blocking_pick_files()
    })
    .await
    .map_err(|_| failed())?;
    let lib = state.library.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let paths = paths
            .unwrap_or_default()
            .into_iter()
            .take(10)
            .map(|file| file.into_path().map_err(|_| failed()))
            .collect::<Result<Vec<_>, _>>()?;
        grant_batch(&lib, &paths)
    })
    .await
    .map_err(|_| failed())?
}
#[tauri::command]
pub async fn pdf_tools_prepare(
    window: tauri::WebviewWindow,
    state: State<'_, Backend>,
    grant_id: String,
) -> Result<String, AppError> {
    scope(window.label())?;
    let lib = state.library.clone();
    let owner = window.label().to_string();
    tauri::async_runtime::spawn_blocking(move || {
        let (path, _) = grant_path(&lib, &grant_id)?;
        let dir = Arc::new(
            tempfile::Builder::new()
                .prefix("boxplayer-pdf-input-")
                .tempdir()
                .map_err(AppError::io)?,
        );
        let target = dir.path().join("input.pdf");
        copy_bounded(&path, &target, None)?;
        crate::media_assets::temporary(&owner, target, dir)
    })
    .await
    .map_err(|_| failed())?
}
#[tauri::command]
pub fn pdf_tools_forget(
    window: tauri::WebviewWindow,
    state: State<'_, Backend>,
    grant_id: String,
) -> Result<(), AppError> {
    scope(window.label())?;
    grants(&state.library)?
        .execute("DELETE FROM pdf_tool_grants WHERE id=?1", [grant_id])
        .map_err(|_| failed())?;
    Ok(())
}
fn copy_bounded(
    path: &Path,
    target: &Path,
    token: Option<&CancellationToken>,
) -> Result<(), AppError> {
    use std::io::{Read, Write};
    valid_pdf(path)?;
    let mut file = std::fs::File::open(path).map_err(|_| failed())?;
    let mut output = std::fs::File::create(target).map_err(|_| failed())?;
    let mut data = [0u8; 65536];
    let mut total = 0u64;
    loop {
        if token.is_some_and(CancellationToken::is_cancelled) {
            return Err(cancelled());
        }
        let count = file.read(&mut data).map_err(|_| failed())?;
        if count == 0 {
            break;
        }
        total += count as u64;
        if total > INPUT_LIMIT {
            return Err(error("PDF_TOOLS_LIMIT", "PDF超过200MiB解析限制"));
        }
        output.write_all(&data[..count]).map_err(|_| failed())?
    }
    valid_pdf(target)
}
async fn cache_input(
    owner: &str,
    url: &str,
    target: &Path,
    token: &CancellationToken,
) -> Result<(), AppError> {
    if token.is_cancelled() {
        return Err(cancelled());
    }
    if let Some(path) = crate::media_assets::audio_path(owner, url) {
        let target = target.to_path_buf();
        let token = token.clone();
        return tauri::async_runtime::spawn_blocking(move || {
            copy_bounded(Path::new(&path), &target, Some(&token))
        })
        .await
        .map_err(|_| failed())?;
    }
    if !crate::media_assets::owns_remote(owner, url) {
        return Err(error("PDF_TOOLS_SCOPE", "PDF来源未授权或已过期"));
    }
    let client = reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(90))
        .build()
        .map_err(|_| failed())?;
    let response = tokio::select! {_=token.cancelled()=>return Err(cancelled()),response=client.get(url).send()=>response.map_err(|_|error("PDF_TOOLS_FETCH","无法读取PDF来源"))?};
    if !response.status().is_success()
        || response
            .content_length()
            .is_some_and(|size| size > INPUT_LIMIT)
    {
        return Err(error("PDF_TOOLS_FETCH", "PDF来源错误或超过200MiB限制"));
    }
    let mut stream = response.bytes_stream();
    let mut bytes = Vec::new();
    loop {
        let chunk = tokio::select! {_=token.cancelled()=>return Err(cancelled()),chunk=stream.next()=>chunk};
        let Some(chunk) = chunk else { break };
        let chunk = chunk.map_err(|_| failed())?;
        if bytes.len() as u64 + chunk.len() as u64 > INPUT_LIMIT {
            return Err(error("PDF_TOOLS_LIMIT", "PDF超过200MiB解析限制"));
        }
        bytes.extend_from_slice(&chunk)
    }
    if token.is_cancelled() {
        return Err(cancelled());
    }
    std::fs::write(target, bytes).map_err(AppError::io)?;
    valid_pdf(target)
}
#[derive(Serialize)]
pub struct PdfArtifact {
    pub name: String,
    pub format: String,
    pub size: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
}
#[derive(Serialize)]
pub struct PdfResult {
    pub json: Option<Value>,
    pub html: String,
    pub md: String,
    pub text: String,
    pub files: Vec<PdfArtifact>,
}
fn output_files(root: &Path) -> Result<Vec<PathBuf>, AppError> {
    fn walk(
        root: &Path,
        depth: usize,
        total: &mut u64,
        result: &mut Vec<PathBuf>,
    ) -> Result<(), AppError> {
        if depth > 4 {
            return Err(failed());
        }
        for entry in std::fs::read_dir(root).map_err(|_| failed())? {
            let path = entry.map_err(|_| failed())?.path();
            let meta = std::fs::symlink_metadata(&path).map_err(|_| failed())?;
            if meta.file_type().is_symlink() {
                return Err(error("PDF_TOOLS_OUTPUT", "PDF解析输出包含无效链接"));
            }
            if meta.is_dir() {
                walk(&path, depth + 1, total, result)?
            } else if meta.is_file() {
                *total = total.checked_add(meta.len()).ok_or_else(failed)?;
                if *total > OUTPUT_LIMIT || result.len() >= 32 {
                    return Err(error(
                        "PDF_TOOLS_OUTPUT",
                        "PDF解析产物超过16MiB或文件数限制",
                    ));
                }
                result.push(path)
            }
        }
        Ok(())
    }
    let mut files = vec![];
    walk(root, 0, &mut 0, &mut files)?;
    files.sort();
    Ok(files)
}
fn collect(root: &Path) -> Result<(PdfResult, Vec<PathBuf>), AppError> {
    let paths = output_files(root)?;
    let mut result = PdfResult {
        json: None,
        html: String::new(),
        md: String::new(),
        text: String::new(),
        files: vec![],
    };
    for path in &paths {
        let format = path
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        if matches!(
            format.as_str(),
            "json" | "html" | "htm" | "md" | "markdown" | "txt"
        ) {
            let value = std::fs::read_to_string(path).map_err(|_| failed())?;
            match format.as_str() {
                "json" if result.json.is_none() => {
                    result.json = Some(
                        serde_json::from_str(&value)
                            .map_err(|_| error("PDF_TOOLS_OUTPUT", "PDF解析返回无效JSON"))?,
                    )
                }
                "html" | "htm" if result.html.is_empty() => result.html = value,
                "md" | "markdown" if result.md.is_empty() => result.md = value,
                "txt" if result.text.is_empty() => result.text = value,
                _ => (),
            }
        }
        result.files.push(PdfArtifact {
            name: path
                .file_name()
                .and_then(|s| s.to_str())
                .ok_or_else(failed)?
                .into(),
            format,
            size: std::fs::metadata(path).map_err(|_| failed())?.len(),
            url: None,
        })
    }
    if result.json.is_none()
        && result.html.is_empty()
        && result.md.is_empty()
        && result.text.is_empty()
    {
        return Err(error("PDF_TOOLS_OUTPUT", "PDF解析未生成有效产物"));
    }
    Ok((result, paths))
}
#[cfg(unix)]
struct ProcessGroup(u32, bool);
#[cfg(unix)]
impl Drop for ProcessGroup {
    fn drop(&mut self) {
        if self.1 {
            unsafe {
                libc::kill(-(self.0 as i32), libc::SIGKILL);
            }
        }
    }
}
#[cfg(windows)]
struct WindowsProcessTree(windows_sys::Win32::Foundation::HANDLE);
// Windows handles are process-wide. This owned handle is closed exactly once.
#[cfg(windows)]
unsafe impl Send for WindowsProcessTree {}
#[cfg(windows)]
impl WindowsProcessTree {
    fn attach(child: &tokio::process::Child) -> Result<Self, AppError> {
        use windows_sys::Win32::System::JobObjects::*;
        unsafe {
            let job = Self(CreateJobObjectW(std::ptr::null(), std::ptr::null()));
            if job.0.is_null() {
                return Err(failed());
            }
            let mut limits: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
            limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            let handle = child.raw_handle().ok_or_else(failed)?;
            if SetInformationJobObject(
                job.0,
                JobObjectExtendedLimitInformation,
                &limits as *const _ as _,
                std::mem::size_of_val(&limits) as u32,
            ) == 0
                || AssignProcessToJobObject(job.0, handle as _) == 0
            {
                return Err(error("PDF_TOOLS_START", "无法创建受限PDF解析进程"));
            }
            Ok(job)
        }
    }
}
#[cfg(windows)]
impl Drop for WindowsProcessTree {
    fn drop(&mut self) {
        if !self.0.is_null() {
            unsafe {
                windows_sys::Win32::Foundation::CloseHandle(self.0);
            }
        }
    }
}
async fn run(
    executable: &Path,
    input: &Path,
    output: &Path,
    token: &CancellationToken,
    timeout: Duration,
) -> Result<(), AppError> {
    if token.is_cancelled() {
        return Err(cancelled());
    }
    let mut command = tokio::process::Command::new(executable);
    command
        .args([
            "--format",
            "json,html,markdown,text",
            "--image-output",
            "embedded",
            "--hybrid",
            "off",
            "--threads",
            "1",
            "--output-dir",
        ])
        .arg(output)
        .arg(input)
        .current_dir(output)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .kill_on_drop(true);
    #[cfg(unix)]
    command.process_group(0);
    #[cfg(windows)]
    command.creation_flags(0x08000000);
    let mut child = command.spawn().map_err(|_| {
        error(
            "PDF_TOOLS_START",
            "无法启动OpenDataLoader PDF，请检查本机安装",
        )
    })?;
    #[cfg(unix)]
    let mut group = ProcessGroup(child.id().ok_or_else(failed)?, true);
    #[cfg(windows)]
    let _tree = WindowsProcessTree::attach(&child)?;
    let status = tokio::select! {biased;_=token.cancelled()=>Err(cancelled()),_=tokio::time::sleep(timeout)=>Err(error("PDF_TOOLS_TIMEOUT","PDF解析超时，已停止本次任务")),status=child.wait()=>status.map_err(|_|failed())};
    if status.is_err() {
        #[cfg(unix)]
        unsafe {
            libc::kill(-(group.0 as i32), libc::SIGKILL);
        }

        let _ = child.kill().await;
        let _ = child.wait().await;
    }
    #[cfg(unix)]
    {
        group.1 = false;
    }
    let status = status?;
    if !status.success() {
        return Err(failed());
    }
    if token.is_cancelled() {
        return Err(cancelled());
    }
    Ok(())
}
#[tauri::command]
pub async fn pdf_tools_convert(
    window: tauri::WebviewWindow,
    request_id: String,
    source_url: String,
) -> Result<PdfResult, AppError> {
    let (_job, token) = register(window.label(), &request_id)?;
    let executable = tool().ok_or_else(|| {
        error(
            "PDF_TOOLS_MISSING",
            "本机未找到OpenDataLoader PDF；请先自行安装opendataloader-pdf及Java，再重试",
        )
    })?;
    let directory = Arc::new(
        tempfile::Builder::new()
            .prefix("boxplayer-pdf-tools-")
            .tempdir()
            .map_err(AppError::io)?,
    );
    let input = directory.path().join("input.pdf");
    let output = directory.path().join("output");
    std::fs::create_dir(&output).map_err(AppError::io)?;
    cache_input(window.label(), &source_url, &input, &token).await?;
    run(
        &executable,
        &input,
        &output,
        &token,
        Duration::from_secs(120),
    )
    .await?;
    let root = output.clone();
    let (mut result, paths) = tauri::async_runtime::spawn_blocking(move || collect(&root))
        .await
        .map_err(|_| failed())??;
    if token.is_cancelled() {
        return Err(cancelled());
    }
    let mut created = vec![];
    for (artifact, path) in result.files.iter_mut().zip(paths) {
        match crate::media_assets::temporary(window.label(), path, directory.clone()) {
            Ok(url) => {
                artifact.url = Some(url.clone());
                created.push(url)
            }
            Err(error) => {
                for url in created {
                    crate::media_assets::discard_temporary(window.label(), &url)
                }
                return Err(error);
            }
        }
    }
    if token.is_cancelled() {
        for url in created {
            crate::media_assets::discard_temporary(window.label(), &url)
        }
        return Err(cancelled());
    }
    let mut known = artifacts().lock().map_err(|_| failed())?;
    known.retain(|url, owner| crate::media_assets::audio_path(owner, url).is_some());
    for url in created {
        known.insert(url, window.label().into());
    }
    Ok(result)
}
#[tauri::command]
pub async fn pdf_tools_export(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    source_url: String,
) -> Result<bool, AppError> {
    scope(window.label())?;
    if artifacts()
        .lock()
        .map_err(|_| failed())?
        .get(&source_url)
        .is_none_or(|owner| owner != window.label())
    {
        return Err(error("PDF_TOOLS_SCOPE", "不是当前窗口的解析产物"));
    }
    let (path, lease) = crate::media_assets::temporary_snapshot(window.label(), &source_url)
        .ok_or_else(|| error("PDF_TOOLS_SCOPE", "解析产物已过期或不属于此窗口"))?;
    let name = path
        .file_name()
        .and_then(|s| s.to_str())
        .ok_or_else(failed)?
        .to_string();
    let picker = app.clone();
    let selected = tauri::async_runtime::spawn_blocking(move || {
        picker
            .dialog()
            .file()
            .set_file_name(name)
            .blocking_save_file()
    })
    .await
    .map_err(|_| failed())?;
    let Some(file) = selected else {
        return Ok(false);
    };
    let target = file.into_path().map_err(|_| failed())?;
    tauri::async_runtime::spawn_blocking(move || {
        let _lease = lease;
        std::fs::copy(path, target).map_err(AppError::io)?;
        Ok(true)
    })
    .await
    .map_err(|_| failed())?
}

#[cfg(test)]
mod tests {
    use super::*;
    // Opt-in integration: official parser and Java must already be provisioned locally.
    // This path is test-only and is never used by the application's executable lookup.
    #[cfg(unix)]
    #[tokio::test]
    #[ignore = "requires the locally provisioned official OpenDataLoader parser and Java"]
    async fn official_parser_converts_public_pdf_fixture_through_native_runner() {
        let app = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
        let executable = app.join(".local/pdf-tools/bin/opendataloader-pdf");
        assert!(executable.is_file(), "provision the official parser before opting in");
        let output = tempfile::tempdir().unwrap();
        run(
            &executable,
            &app.join("tests/assets/m7/sample.pdf"),
            output.path(),
            &CancellationToken::new(),
            Duration::from_secs(120),
        ).await.unwrap();
        let (result, paths) = collect(output.path()).unwrap();
        assert_eq!(paths.len(), 4);
        assert_eq!(result.json.as_ref().unwrap()["number of pages"], 1);
        assert!(result.text.contains("BoxPlayer M7 PDF fixture"));
        assert!(result.md.contains("BoxPlayer M7 PDF fixture"));
        assert!(result.html.contains("BoxPlayer M7 PDF fixture"));
    }
    fn pdf(path: &Path) {
        std::fs::write(path, b"%PDF-1.4\nSynthetic PDF fixture").unwrap()
    }
    #[test]
    fn selected_grants_are_opaque_stable_persisted_and_revocable_without_removing_files() {
        let dir = tempfile::tempdir().unwrap();
        let lib = Library::open(dir.path()).unwrap();
        let input = dir.path().join("fixture.pdf");
        pdf(&input);
        let first = grant(&lib, &input).unwrap();
        let second = grant(&lib, &input).unwrap();
        assert_eq!(first.id, second.id);
        assert!(!serde_json::to_string(&first)
            .unwrap()
            .contains(dir.path().to_str().unwrap()));
        let reopened = Library::open(dir.path()).unwrap();
        assert_eq!(
            grant_path(&reopened, &first.id).unwrap().0,
            input.canonicalize().unwrap()
        );
        assert!(grant_path(&lib, &uuid::Uuid::new_v4().to_string()).is_err());
        grants(&lib)
            .unwrap()
            .execute("DELETE FROM pdf_tool_grants WHERE id=?1", [&first.id])
            .unwrap();
        assert!(grant_path(&lib, &first.id).is_err());
        assert!(input.exists());
        let large = dir.path().join("large.pdf");
        let file = std::fs::File::create(&large).unwrap();
        file.set_len(INPUT_LIMIT + 1).unwrap();
        assert!(grant(&lib, &large).is_err());
    }
    #[test]
    fn output_validation_preserves_four_original_formats_and_rejects_bad_or_oversized_output() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(
            dir.path().join("document.json"),
            r#"{"pages":[{"page number":1,"content":"Fixture"}]}"#,
        )
        .unwrap();
        std::fs::write(dir.path().join("document.html"), "<p>Fixture</p>").unwrap();
        std::fs::write(dir.path().join("document.md"), "# Fixture").unwrap();
        std::fs::write(dir.path().join("document.txt"), "Fixture").unwrap();
        let (result, files) = collect(dir.path()).unwrap();
        assert_eq!(files.len(), 4);
        assert_eq!(result.json.unwrap()["pages"][0]["page number"], 1);
        assert_eq!(result.text, "Fixture");
        assert_eq!(result.md, "# Fixture");
        assert_eq!(result.html, "<p>Fixture</p>");
        assert!(result.files.iter().all(|file| file.url.is_none()));
        std::fs::write(dir.path().join("document.json"), "{").unwrap();
        assert!(collect(dir.path()).is_err());
        std::fs::remove_file(dir.path().join("document.json")).unwrap();
        let file = std::fs::File::create(dir.path().join("huge.txt")).unwrap();
        file.set_len(OUTPUT_LIMIT + 1).unwrap();
        assert!(collect(dir.path()).is_err());
        let empty = tempfile::tempdir().unwrap();
        assert!(collect(empty.path()).is_err());
    }
    #[test]
    fn owner_bound_cancellation_handles_before_start_close_and_duplicate_ids() {
        let id = uuid::Uuid::new_v4().to_string();
        cancel_for("main", &id).unwrap();
        assert!(register("reader", &id).is_err());
        assert!(register("main", &id).is_err());
        let id = uuid::Uuid::new_v4().to_string();
        let (job, token) = register("main", &id).unwrap();
        assert!(register("main", &id).is_err());
        assert!(cancel_for("reader", &id).is_err());
        assert!(!token.is_cancelled());
        close("main");
        assert!(token.is_cancelled());
        drop(job);
        assert!(!jobs().lock().unwrap().contains_key(&id));
        assert!(register("sources", &uuid::Uuid::new_v4().to_string()).is_err());
    }
    #[tokio::test]
    async fn accepts_only_owned_preview_capabilities_and_never_fetches_arbitrary_urls() {
        let dir = Arc::new(tempfile::tempdir().unwrap());
        let input = dir.path().join("fixture.pdf");
        pdf(&input);
        let url = crate::media_assets::temporary("reader", input.clone(), dir.clone()).unwrap();
        let target = dir.path().join("copy.pdf");
        let token = CancellationToken::new();
        assert!(cache_input("main", &url, &target, &token).await.is_err());
        assert!(!target.exists());
        assert!(cache_input(
            "main",
            "https://fixture.invalid/private.pdf",
            &target,
            &token
        )
        .await
        .is_err());
        cache_input("reader", &url, &target, &token).await.unwrap();
        assert_eq!(
            std::fs::read(input).unwrap(),
            std::fs::read(target).unwrap()
        );
        crate::media_assets::discard_temporary("reader", &url);
    }
    #[cfg(unix)]
    #[test]
    fn rejects_symbolic_output_links() {
        let output = tempfile::tempdir().unwrap();
        let secret = tempfile::NamedTempFile::new().unwrap();
        std::os::unix::fs::symlink(secret.path(), output.path().join("fake.json")).unwrap();
        assert!(collect(output.path()).is_err())
    }
    #[cfg(unix)]
    fn executable(dir: &Path, body: &str) -> PathBuf {
        use std::os::unix::fs::PermissionsExt;
        let path = dir.join("synthetic-opendataloader");
        std::fs::write(&path, format!("#!/bin/sh\n{body}\n")).unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o700)).unwrap();
        path
    }
    #[cfg(unix)]
    #[tokio::test]
    async fn passes_literal_arguments_to_one_program_and_collects_its_real_output() {
        let dir = tempfile::tempdir().unwrap();
        let input = dir.path().join("literal ; $(touch injected).pdf");
        pdf(&input);
        let output = dir.path().join("output");
        std::fs::create_dir(&output).unwrap();
        let fixture = executable(
            dir.path(),
            r#"test "$1" = '--format' || exit 2
test "$2" = 'json,html,markdown,text' || exit 3
test "$3" = '--image-output' || exit 4
test "$4" = 'embedded' || exit 5
test "$5" = '--hybrid' || exit 6
test "$6" = 'off' || exit 7
test "$7" = '--threads' || exit 8
test "$8" = '1' || exit 9
test "$9" = '--output-dir' || exit 10
shift 9
out="$1"
input="$2"
test -f "$input" || exit 11
printf '{"page number":1,"content":"Fixture result"}' > "$out/result.json"
printf 'Fixture result' > "$out/result.txt""#,
        );
        run(
            &fixture,
            &input,
            &output,
            &CancellationToken::new(),
            Duration::from_secs(2),
        )
        .await
        .unwrap();
        assert!(!output.join("injected").exists());
        assert_eq!(collect(&output).unwrap().0.text, "Fixture result");
    }
    #[cfg(unix)]
    #[tokio::test]
    async fn cancellation_and_timeout_terminate_the_process_group_and_descendants() {
        let dir = tempfile::tempdir().unwrap();
        let input = dir.path().join("input.pdf");
        pdf(&input);
        let output = dir.path().join("output");
        std::fs::create_dir(&output).unwrap();
        let fixture = executable(
            dir.path(),
            r#"shift 9
out="$1"
( /bin/sleep 0.25; printf leaked > "$out/leaked" ) &
printf ready > "$out/ready"
wait"#,
        );
        let token = CancellationToken::new();
        let task = run(&fixture, &input, &output, &token, Duration::from_secs(2));
        let stop = async {
            for _ in 0..100 {
                if output.join("ready").exists() {
                    token.cancel();
                    return;
                }
                tokio::time::sleep(Duration::from_millis(5)).await
            }
            panic!("Fixture never started")
        };
        let (result, _) = tokio::join!(task, stop);
        assert_eq!(result.unwrap_err().code, "PDF_TOOLS_CANCELLED");
        tokio::time::sleep(Duration::from_millis(350)).await;
        assert!(!output.join("leaked").exists());
        std::fs::remove_file(output.join("ready")).unwrap();
        assert_eq!(
            run(
                &fixture,
                &input,
                &output,
                &CancellationToken::new(),
                Duration::from_millis(30)
            )
            .await
            .unwrap_err()
            .code,
            "PDF_TOOLS_TIMEOUT"
        );
        tokio::time::sleep(Duration::from_millis(350)).await;
        assert!(!output.join("leaked").exists());
    }
}

#[cfg(test)]
mod additional_tests {
    use super::*;
    #[test]
    fn multi_file_grants_roll_back_if_any_selected_file_is_invalid() {
        let dir = tempfile::tempdir().unwrap();
        let lib = Library::open(dir.path()).unwrap();
        let valid = dir.path().join("valid.pdf");
        let invalid = dir.path().join("invalid.pdf");
        std::fs::write(&valid, b"%PDF-1.4 fixture").unwrap();
        std::fs::write(&invalid, b"Not a PDF").unwrap();
        assert!(grant_batch(&lib, &[valid.clone(), invalid]).is_err());
        let count: i64 = grants(&lib)
            .unwrap()
            .query_row("SELECT count(*) FROM pdf_tool_grants", [], |row| row.get(0))
            .unwrap();
        assert_eq!(count, 0);
        assert!(valid.exists())
    }
    #[test]
    fn exporting_pins_only_the_owned_temporary_output_until_the_save_finishes() {
        let dir = Arc::new(tempfile::tempdir().unwrap());
        let path = dir.path().join("result.txt");
        std::fs::write(&path, "Fixture").unwrap();
        let url = crate::media_assets::temporary("pdf-export-fixture", path.clone(), dir.clone())
            .unwrap();
        assert!(crate::media_assets::temporary_snapshot("reader", &url).is_none());
        let (_, lease) =
            crate::media_assets::temporary_snapshot("pdf-export-fixture", &url).unwrap();
        drop(dir);
        crate::media_assets::discard_temporary("pdf-export-fixture", &url);
        assert!(path.exists());
        drop(lease);
        assert!(!path.exists())
    }
}
