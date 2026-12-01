//! Bounded fresh digests. No listing/cached hash is trusted as file content.
use super::{ledger::{AgentLedger, AgentResourceHandle}, middleware::resolve_local_scoped_path, sandbox};
use crate::{accounts::Accounts, settings::AppError, storage::Library};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{fs::OpenOptions, io::Read, time::{Duration, Instant}};

pub const MAX_FILE_BYTES: u64 = 4 * 1024 * 1024;
pub const MAX_BATCH_BYTES: u64 = 32 * 1024 * 1024;
pub const MAX_BATCH_FILES: usize = 32;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DigestResult {
    pub handle_id: String,
    pub sha256: Option<String>,
    pub unknown_reason: Option<String>,
}

pub fn local_sha256(
    library: &Library, handle: &AgentResourceHandle, limit: u64,
    mut check: impl FnMut() -> Result<(), AppError>,
) -> Result<String, AppError> {
    check()?;
    if handle.provider_id != "local" || handle.is_dir {
        return Err(AppError::new("AGENT_HASH_UNAVAILABLE", "仅支持本地普通文件摘要", false));
    }
    if handle.size < 0 || handle.size as u64 > limit {
        return Err(AppError::new("AGENT_HASH_LIMIT", "文件超过摘要大小限制", false));
    }
    let root = library.resolve(&handle.source_id, "")?;
    let path = resolve_local_scoped_path(&root, &handle.file_id, false)?;
    let mut options = OpenOptions::new();
    options.read(true);
    #[cfg(unix)] {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    }
    let mut file = options.open(&path).map_err(AppError::io)?;
    let before = file.metadata().map_err(AppError::io)?;
    if !before.is_file() || before.len() > limit || before.len() != handle.size as u64 {
        return Err(AppError::new("AGENT_HASH_STALE", "文件类型或大小已变化", false));
    }
    let mut hasher = Sha256::new();
    let mut buffer = [0u8; 65536];
    let mut total = 0u64;
    loop {
        check()?;
        let count = file.read(&mut buffer).map_err(AppError::io)?;
        if count == 0 { break }
        total += count as u64;
        if total > limit { return Err(AppError::new("AGENT_HASH_LIMIT", "读取超过摘要大小限制", false)); }
        hasher.update(&buffer[..count]);
    }
    check()?;
    let after = file.metadata().map_err(AppError::io)?;
    // Re-resolve to reject symlink substitution and replacement during the read.
    let current = resolve_local_scoped_path(&root, &handle.file_id, false)?;
    let live = std::fs::metadata(&current).map_err(AppError::io)?;
    let mut stable = current == path && total == before.len() && after.len() == before.len()
        && before.modified().ok() == after.modified().ok() && live.len() == after.len()
        && live.modified().ok() == after.modified().ok();
    #[cfg(unix)] {
        use std::os::unix::fs::MetadataExt;
        stable &= before.dev() == live.dev() && before.ino() == live.ino()
            && before.ctime() == after.ctime() && before.ctime_nsec() == after.ctime_nsec();
    }
    if !stable { return Err(AppError::new("AGENT_HASH_STALE", "文件在摘要读取期间发生变化", false)); }
    Ok(format!("{:x}", hasher.finalize()))
}

pub const MAX_DOCUMENT_BYTES:u64=200*1024*1024;
pub const REMOTE_FILE_TIMEOUT:Duration=Duration::from_secs(30);
pub const DOCUMENT_TIMEOUT:Duration=Duration::from_secs(90);

fn hash_error(code:&'static str,message:&str)->AppError {AppError::new(code,message,false)}

/// Checks while DNS/resolve/headers/body are waiting too, not only after chunks arrive.
async fn checked<F,T>(future:F,check:&mut impl FnMut()->Result<(),AppError>)->Result<T,AppError>
where F:std::future::Future<Output=Result<T,AppError>> {
    tokio::pin!(future);
    let mut tick=tokio::time::interval(Duration::from_millis(200));
    loop {tokio::select! {
        result=&mut future=>{check()?;return result},
        _=tick.tick()=>check()?,
    }}
}

pub fn verify_scope(ledger:&AgentLedger,accounts:&Accounts,library:&Library,handle:&AgentResourceHandle)->Result<(),AppError>{
    let run=ledger.get_run(&handle.run_id)?.ok_or_else(||hash_error("AGENT_RUN_MISSING","运行不存在"))?;
    if run.status=="cancelled" {
        return Err(hash_error("AGENT_HASH_CANCELLED","任务已取消，摘要未核验"));
    }
    // Stale reason/identity policy belongs to the authoritative sandbox, not a
    // second blanket status check that could misclassify a pre-flight failure.
    let live=sandbox::resolve_handle(ledger,accounts,library,&handle.run_id,&handle.handle_id)?;
    // Location/size may be derived from a native committed move/Undo snapshot.
    // IPC accepts handle IDs only, never such a caller-supplied replacement.
    if live.source_id!=handle.source_id || live.provider_id!=handle.provider_id || live.account_id!=handle.account_id
        || live.account_identity!=handle.account_identity {
        return Err(hash_error("AGENT_IDENTITY_STALE","资源句柄或账号代际已变化"));
    }
    Ok(())
}

/// Fresh provider resolution and native-only credentials. Never use the WebView refresh hook.
async fn resolve_remote(backend:&crate::commands::Backend,handle:&AgentResourceHandle)->Result<crate::gateway::ResolvedMedia,AppError>{
    let mut media=match handle.provider_id.as_str() {
        "guangya"=>resolve_guangya(backend,handle).await?,
        "quark"=>crate::quark::resolve(backend,&handle.account_id,&handle.file_id).await?,
        "115"=>crate::drive115::resolve(backend,&handle.account_id,&handle.file_id).await?,
        "baidu"=>crate::baidu::resolve(backend,&handle.account_id,&handle.file_id).await?,
        "123"=>resolve_cloud123(backend,handle).await?,
        "google"=>resolve_google(backend,handle).await?,
        "pikpak"=>crate::pikpak::download_url(backend,&handle.account_id,&handle.file_id).await?,
        _=>return Err(hash_error("AGENT_HASH_UNAVAILABLE","此来源尚无原生安全取链器，内容未核验")),
    };
    backend.prepared_media.hydrate(&mut media)?;
    if media.source_id!=handle.source_id || media.account_id!=handle.account_id || media.file_id!=handle.file_id {
        return Err(hash_error("AGENT_IDENTITY_STALE","原生取链返回的资源身份不一致"));
    }
    backend.accounts.media_headers(&mut media)?;
    Ok(media)
}

fn google_media_url(file_id:&str)->Result<String,AppError>{
    if file_id.is_empty() || file_id.len()>512 || !file_id.bytes().all(|c|c.is_ascii_alphanumeric()||c==b'_'||c==b'-') {
        return Err(hash_error("AGENT_HASH_UNAVAILABLE","Google Drive 文件标识无效"));
    }
    let mut url=url::Url::parse("https://www.googleapis.com/drive/v3/files/").unwrap();
    url.path_segments_mut().map_err(|_|hash_error("AGENT_HASH_UNAVAILABLE","Google Drive 下载地址无效"))?.pop_if_empty().push(file_id);
    url.query_pairs_mut().append_pair("alt","media").append_pair("supportsAllDrives","true");
    Ok(url.into())
}

async fn resolve_google(backend:&crate::commands::Backend,handle:&AgentResourceHandle)->Result<crate::gateway::ResolvedMedia,AppError>{
    use crate::gateway::HttpRequest;
    let account=backend.accounts.list()?.into_iter().find(|a|a.id==handle.account_id&&a.provider_id=="google").ok_or_else(||hash_error("AGENT_IDENTITY_STALE","Google Drive 账号不存在或已变化"))?;
    let media_url=google_media_url(&handle.file_id)?;
    let mut metadata_url=url::Url::parse(&media_url).map_err(|_|hash_error("AGENT_HASH_UNAVAILABLE","Google Drive 地址无效"))?;
    metadata_url.set_query(None);
    metadata_url.query_pairs_mut().append_pair("fields","id").append_pair("supportsAllDrives","true");
    // The normal native request path refreshes expired OAuth credentials without
    // moving tokens into the webview. Validate the remote identity before streaming.
    let response=backend.request(HttpRequest{request_id:uuid::Uuid::new_v4().to_string(),provider_id:"google".into(),account_id:account.id.clone(),method:"GET".into(),url:metadata_url.into(),headers:std::collections::BTreeMap::new(),body:None,timeout_ms:Some(30000),proxy:None}).await?;
    verify_google_identity(response.status,&response.body,&handle.file_id)?;
    Ok(crate::gateway::ResolvedMedia{schema_version:1,source_id:handle.source_id.clone(),account_id:account.id,file_id:handle.file_id.clone(),url:media_url,headers:std::collections::BTreeMap::new(),expires_at:None})
}

fn verify_google_identity(status:u16,body:&[u8],file_id:&str)->Result<(),AppError>{
    let invalid=||hash_error("AGENT_HASH_UNAVAILABLE","Google Drive 文件身份未能确认");
    let metadata:serde_json::Value=serde_json::from_slice(body).map_err(|_|invalid())?;
    if status!=200 || metadata["id"].as_str()!=Some(file_id) {return Err(invalid())}
    Ok(())
}

fn cloud123_download_url(status:u16,body:&[u8])->Result<String,AppError>{
    let invalid=||hash_error("AGENT_HASH_UNAVAILABLE","123 下载地址未能安全确认，内容未核验");
    if status!=200{return Err(invalid())}
    let value:serde_json::Value=serde_json::from_slice(body).map_err(|_|invalid())?;
    if value["code"].as_i64()!=Some(0){return Err(invalid())}
    let raw=value["data"]["downloadUrl"].as_str().filter(|s|!s.is_empty()).ok_or_else(invalid)?;
    let url=url::Url::parse(raw).map_err(|_|invalid())?;
    if url.scheme()!="https"||url.host_str().is_none()||!url.username().is_empty()||url.password().is_some()||url.fragment().is_some(){return Err(invalid())}
    Ok(url.into())
}

async fn resolve_cloud123(backend:&crate::commands::Backend,handle:&AgentResourceHandle)->Result<crate::gateway::ResolvedMedia,AppError>{
    use crate::gateway::{HttpRequest,ResolvedMedia};
    let id=handle.file_id.parse::<u64>().ok().filter(|id|*id>0&&*id<=9_007_199_254_740_991).ok_or_else(||hash_error("AGENT_HASH_UNAVAILABLE","123 文件标识无效"))?;
    let account=backend.accounts.list()?.into_iter().find(|a|a.id==handle.account_id&&a.provider_id=="123").ok_or_else(||hash_error("AGENT_IDENTITY_STALE","123 账号不存在或已变化"))?;
    let mut url=url::Url::parse("https://open-api.123pan.com/api/v1/file/download_info").unwrap();
    url.query_pairs_mut().append_pair("fileId",&id.to_string());
    let response=backend.request(HttpRequest{request_id:uuid::Uuid::new_v4().to_string(),provider_id:"123".into(),account_id:account.id.clone(),method:"GET".into(),url:url.into(),headers:std::collections::BTreeMap::from([("Platform".into(),"open_platform".into())]),body:None,timeout_ms:Some(30000),proxy:None}).await?;
    Ok(ResolvedMedia{schema_version:1,source_id:handle.source_id.clone(),account_id:account.id,file_id:handle.file_id.clone(),url:cloud123_download_url(response.status,&response.body)?,headers:std::collections::BTreeMap::new(),expires_at:None})
}

fn guangya_download_url(status:u16,body:&[u8])->Result<String,AppError>{
    let invalid=||hash_error("AGENT_HASH_UNAVAILABLE","光鸭下载地址未能安全确认，内容未核验");
    if status!=200{return Err(invalid())}
    let value:serde_json::Value=serde_json::from_slice(body).map_err(|_|invalid())?;
    let code=value.get("code").and_then(|v|v.as_i64().or_else(||v.as_str().and_then(|s|s.parse().ok())));
    if code.is_some_and(|c|c!=0)||value["success"]==false{return Err(invalid())}
    let data=value.get("data").unwrap_or(&value);
    let raw=["signedURL","signedUrl","url","downloadUrl","download_url","cdnUrl","cdn_url"].iter().find_map(|key|data[*key].as_str().filter(|s|!s.is_empty())).ok_or_else(invalid)?;
    let url=url::Url::parse(raw).map_err(|_|invalid())?;
    if url.scheme()!="https"||url.host_str().is_none()||!url.username().is_empty()||url.password().is_some()||url.fragment().is_some(){return Err(invalid())}
    Ok(url.into())
}

async fn resolve_guangya(backend:&crate::commands::Backend,handle:&AgentResourceHandle)->Result<crate::gateway::ResolvedMedia,AppError>{
    use crate::gateway::{HttpRequest,ResolvedMedia};
    let account=backend.accounts.list()?.into_iter().find(|a|a.id==handle.account_id&&a.provider_id=="guangya").ok_or_else(||hash_error("AGENT_IDENTITY_STALE","光鸭账号不存在或已变化"))?;
    let response=backend.request(HttpRequest{request_id:uuid::Uuid::new_v4().to_string(),provider_id:"guangya".into(),account_id:account.id.clone(),method:"POST".into(),url:"https://api.guangyapan.com/nd.bizuserres.s/v1/get_res_download_url".into(),headers:std::collections::BTreeMap::from([("Content-Type".into(),"application/json".into())]),body:Some(serde_json::to_vec(&serde_json::json!({"fileId":handle.file_id})).map_err(|_|hash_error("AGENT_HASH_UNAVAILABLE","光鸭取链请求无效"))?),timeout_ms:Some(30000),proxy:None}).await?;
    Ok(ResolvedMedia{schema_version:1,source_id:handle.source_id.clone(),account_id:account.id,file_id:handle.file_id.clone(),url:guangya_download_url(response.status,&response.body)?,headers:std::collections::BTreeMap::from([("Referer".into(),"https://www.guangyapan.com/".into()),("Origin".into(),"https://www.guangyapan.com".into())]),expires_at:None})
}

async fn remote_digest(gateway:&crate::gateway::Gateway,mut media:crate::gateway::ResolvedMedia,expected:u64,limit:u64,check:&mut impl FnMut()->Result<(),AppError>)->Result<String,AppError>{
    use futures_util::StreamExt;
    check()?;
    if expected>limit{return Err(hash_error("AGENT_HASH_LIMIT","文件超过摘要大小限制"))}
    // A fresh GET bypasses application caches; signed URLs are never modified.
    media.headers.insert("Cache-Control".into(),"no-cache, no-store".into());
    media.headers.insert("Pragma".into(),"no-cache".into());
    media.headers.insert("Accept-Encoding".into(),"identity".into());
    let client=crate::network_proxy::client()?; // No cookie jar; redirects cannot regenerate stripped credentials.
    let response=checked(gateway.send(&client,reqwest::Method::GET,media.url,media.headers,None,false),check).await?;
    if response.status()!=reqwest::StatusCode::OK || response.headers().contains_key(reqwest::header::CONTENT_RANGE) {
        return Err(hash_error("AGENT_HASH_HTTP","远端未返回完整成功正文，内容未核验"));
    }
    if response.headers().get(reqwest::header::CONTENT_ENCODING).is_some_and(|value|value.as_bytes()!=b"identity") {
        return Err(hash_error("AGENT_HASH_ENCODING","远端未返回原始文件字节，内容未核验"));
    }
    if response.content_length().is_some_and(|size|size>limit||size!=expected) {
        return Err(hash_error("AGENT_HASH_STALE","远端文件长度与句柄不一致或超限"));
    }
    let mut stream=response.bytes_stream();let mut total=0u64;let mut digest=Sha256::new();
    loop {
        let chunk=checked(async{stream.next().await.transpose().map_err(|_|hash_error("AGENT_HASH_STREAM","远端正文中断，摘要未核验"))},check).await?;
        let Some(chunk)=chunk else {break};
        total=total.checked_add(chunk.len() as u64).ok_or_else(||hash_error("AGENT_HASH_LIMIT","摘要长度溢出"))?;
        if total>limit||total>expected{return Err(hash_error("AGENT_HASH_LIMIT","正文超过文件或摘要字节上限"))}
        digest.update(&chunk);
    }
    check()?;
    if total!=expected{return Err(hash_error("AGENT_HASH_STALE","远端正文不完整，摘要未核验"))}
    Ok(format!("{:x}",digest.finalize()))
}

pub fn fresh_sha256(backend:&crate::commands::Backend,ledger:&AgentLedger,handle:&AgentResourceHandle,limit:u64,timeout:Duration)->Result<String,AppError>{
    let started=Instant::now();
    let mut check=||{
        if started.elapsed()>=timeout{return Err(hash_error("AGENT_HASH_TIMEOUT","内容摘要超时，未核验"))}
        verify_scope(ledger,&backend.accounts,&backend.library,handle)
    };
    check()?;
    if handle.is_dir||handle.size<0||handle.size as u64>limit {return Err(hash_error("AGENT_HASH_LIMIT","资源类型或大小不允许摘要读取"))}
    if handle.provider_id=="local" {return local_sha256(&backend.library,handle,limit,check)}
    tauri::async_runtime::block_on(async{
        tokio::time::timeout(timeout,async{
            let media=checked(resolve_remote(backend,handle),&mut check).await?;
            check()?;
            remote_digest(&backend.gateway,media,handle.size as u64,limit,&mut check).await
        }).await.map_err(|_|hash_error("AGENT_HASH_TIMEOUT","内容摘要超时，未核验"))?
    })
}

pub fn hash_handles_with_backend(ledger:&AgentLedger,backend:&crate::commands::Backend,run_id:&str,handle_ids:&[String])->Result<Vec<DigestResult>,AppError>{
    hash_handles_inner(ledger,&backend.accounts,&backend.library,run_id,handle_ids,Some(backend))
}

pub fn hash_handles(
    ledger: &AgentLedger, accounts: &Accounts, library: &Library,
    run_id: &str, handle_ids: &[String],
) -> Result<Vec<DigestResult>, AppError> {
    hash_handles_inner(ledger,accounts,library,run_id,handle_ids,None)
}
fn hash_handles_inner(ledger:&AgentLedger,accounts:&Accounts,library:&Library,run_id:&str,handle_ids:&[String],backend:Option<&crate::commands::Backend>)->Result<Vec<DigestResult>,AppError>{
    if handle_ids.len() > MAX_BATCH_FILES {
        return Err(AppError::new("AGENT_HASH_LIMIT", "单批摘要最多 32 个文件", false));
    }
    let started = Instant::now();
    let check = || {
        let run = ledger.get_run(run_id)?.ok_or_else(|| AppError::new("AGENT_RUN_MISSING", "运行不存在", false))?;
        if !matches!(run.status.as_str(), "planning" | "awaiting_approval") {
            return Err(AppError::new("AGENT_HASH_CANCELLED", "运行已停止，摘要未核验", false));
        }
        if started.elapsed() > Duration::from_secs(if backend.is_some(){120}else{30}) {
            return Err(AppError::new("AGENT_HASH_TIMEOUT", "摘要批次超时", false));
        }
        Ok(())
    };
    check()?;
    let mut reserved = 0u64;
    let mut results = Vec::new();
    for id in handle_ids {
        let result = (|| {
            check()?;
            let handle = sandbox::resolve_handle(ledger, accounts, library, run_id, id)?;
            if handle.size < 0 || handle.size as u64 > MAX_FILE_BYTES || reserved + handle.size as u64 > MAX_BATCH_BYTES {
                return Err(AppError::new("AGENT_HASH_LIMIT", "文件或批次超过摘要字节限制", false));
            }
            reserved += handle.size as u64;
            match backend {
                Some(backend)=>fresh_sha256(backend,ledger,&handle,MAX_FILE_BYTES,REMOTE_FILE_TIMEOUT.min(Duration::from_secs(120).saturating_sub(started.elapsed()))),
                None=>local_sha256(library,&handle,MAX_FILE_BYTES,check),
            }
        })();
        results.push(match result {
            Ok(hash) => DigestResult { handle_id: id.clone(), sha256: Some(hash), unknown_reason: None },
            Err(err) => DigestResult { handle_id: id.clone(), sha256: None, unknown_reason: Some(err.code.to_string()) },
        });
    }
    Ok(results)
}

#[cfg(test)]
mod tests {
    #[test]
    fn google_download_url_confines_file_identity_to_fixed_origin() {
        let url=super::google_media_url("abc_123-XYZ").unwrap();
        assert_eq!(url,"https://www.googleapis.com/drive/v3/files/abc_123-XYZ?alt=media&supportsAllDrives=true");
        for id in ["", "../escape", "abc?alt=media", "a/b", "a%2fb", "a#fragment"] {
            assert!(super::google_media_url(id).is_err());
        }
        assert!(super::verify_google_identity(200,br#"{"id":"abc_123-XYZ"}"#,"abc_123-XYZ").is_ok());
        assert!(super::verify_google_identity(200,br#"{"id":"other"}"#,"abc_123-XYZ").is_err());
        assert!(super::verify_google_identity(401,br#"{"id":"abc_123-XYZ"}"#,"abc_123-XYZ").is_err());
        assert!(super::verify_google_identity(200,b"invalid","abc_123-XYZ").is_err());
    }

    #[test]
    fn cloud123_download_link_requires_success_and_safe_https() {
        use super::cloud123_download_url;
        assert!(cloud123_download_url(200,br#"{"code":0,"data":{"downloadUrl":"https://cdn.example.test/file?sig=fixture"}}"#).is_ok());
        for body in [br#"{"code":1,"data":{"downloadUrl":"https://cdn.example.test/file"}}"#.as_slice(),br#"{"data":{"downloadUrl":"https://cdn.example.test/file"}}"#,br#"{"code":0,"data":{"downloadUrl":"http://cdn.example.test/file"}}"#,br#"{"code":0,"data":{"downloadUrl":"https://user@cdn.example.test/file"}}"#,br#"{}"#] {assert!(cloud123_download_url(200,body).is_err());}
        assert!(cloud123_download_url(429,br#"{"code":0,"data":{"downloadUrl":"https://cdn.example.test/file"}}"#).is_err());
    }
    #[test]
    fn guangya_signed_url_requires_success_and_safe_https() {
        use super::guangya_download_url;
        assert!(guangya_download_url(200,br#"{"code":0,"data":{"signedURL":"https://cdn.example.test/file?sig=fixture"}}"#).is_ok());
        for body in [br#"{"code":254,"data":{"url":"https://cdn.example.test/file"}}"#.as_slice(),br#"{"success":false,"data":{"url":"https://cdn.example.test/file"}}"#,br#"{"data":{"url":"http://cdn.example.test/file"}}"#,br#"{"data":{"url":"https://user@cdn.example.test/file"}}"#,br#"{}"#] {assert!(guangya_download_url(200,body).is_err());}
        assert!(guangya_download_url(400,br#"{"data":{"url":"https://cdn.example.test/file"}}"#).is_err());
    }
    use super::*;
    use super::super::{ledger::AgentLedger, sandbox::HandleIssueItem};

    #[test]
    fn hygiene_hashes_real_scoped_files_and_reports_limits_missing_and_cross_run_as_unknown() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("files");
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(root.join("keep.txt"), b"AAAA").unwrap();
        std::fs::write(root.join("duplicate.txt"), b"AAAA").unwrap();
        let ledger = AgentLedger::open(dir.path()).unwrap();
        let accounts = Accounts::open(dir.path()).unwrap();
        let library = Library::open(dir.path()).unwrap();
        let source = library.add_source(&root).unwrap();
        let session = ledger.create_session("hash", "workspace", None, false).unwrap();
        let run = ledger.begin_run(&session.id, None, "organize_diff", "{}").unwrap();
        let items: Vec<_> = ["keep.txt", "duplicate.txt", "missing.txt", "large.bin", "../outside.txt"].iter().map(|name| HandleIssueItem {
            source_id: source.id.clone(), drive_id: source.id.clone(), file_id: name.to_string(),
            parent_id: "".into(), name: name.to_string(), is_dir: false,
            size: if *name == "large.bin" { MAX_FILE_BYTES as i64 + 1 } else { 4 }, modified: None, content_hash: Some("cached-lie".into()),
        }).collect();
        let handles = sandbox::issue_handles(&ledger, &accounts, &library, &run.id, &items).unwrap();
        let ids: Vec<_> = handles.iter().map(|h| h.handle_id.clone()).collect();
        let results = hash_handles(&ledger, &accounts, &library, &run.id, &ids).unwrap();
        let expected = format!("{:x}", Sha256::digest(b"AAAA"));
        assert_eq!(results[0].sha256.as_deref(), Some(expected.as_str()));
        assert_eq!(results[1].sha256, results[0].sha256);
        for result in &results[2..] { assert!(result.sha256.is_none()); assert!(result.unknown_reason.is_some()); }
        let other_session = ledger.create_session("other hash", "workspace", None, false).unwrap();
        let other = ledger.begin_run(&other_session.id, None, "organize_diff", "{}").unwrap();
        assert!(hash_handles(&ledger, &accounts, &library, &other.id, &ids[..1]).unwrap()[0].sha256.is_none());
        assert_eq!(hash_handles(&ledger, &accounts, &library, &run.id, &vec![ids[0].clone(); 33]).unwrap_err().code, "AGENT_HASH_LIMIT");
        ledger.update_run_status(&run.id, "cancelled", None, None).unwrap();
        assert_eq!(hash_handles(&ledger, &accounts, &library, &run.id, &ids).unwrap_err().code, "AGENT_HASH_CANCELLED");
    }

    #[test]
    fn hygiene_hash_batch_enforces_total_bytes_without_silently_marking_skips_verified() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("files");
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(root.join("small.bin"), vec![3u8; MAX_FILE_BYTES as usize]).unwrap();
        let ledger = AgentLedger::open(dir.path()).unwrap();
        let accounts = Accounts::open(dir.path()).unwrap();
        let library = Library::open(dir.path()).unwrap();
        let source = library.add_source(&root).unwrap();
        let session = ledger.create_session("batch budget", "workspace", None, false).unwrap();
        let run = ledger.begin_run(&session.id, None, "organize_diff", "{}").unwrap();
        let handles = sandbox::issue_handles(&ledger, &accounts, &library, &run.id, &[HandleIssueItem {
            source_id: source.id.clone(), drive_id: source.id, file_id: "small.bin".into(), parent_id: "".into(),
            name: "small.bin".into(), is_dir: false, size: MAX_FILE_BYTES as i64, modified: None, content_hash: None,
        }]).unwrap();
        let results = hash_handles(&ledger, &accounts, &library, &run.id, &vec![handles[0].handle_id.clone(); 9]).unwrap();
        assert!(results[..8].iter().all(|r| r.sha256.is_some()));
        assert!(results[8].sha256.is_none());
        assert_eq!(results[8].unknown_reason.as_deref(), Some("AGENT_HASH_LIMIT"));
    }

    #[test]
    fn native_relocated_local_handle_keeps_run_authority_and_document_limit_is_separate(){
        let dir=tempfile::tempdir().unwrap();let root=dir.path().join("source");std::fs::create_dir(&root).unwrap();
        let size=MAX_FILE_BYTES+1;std::fs::write(root.join("old.txt"),vec![b'a';size as usize]).unwrap();
        let ledger=AgentLedger::open(dir.path()).unwrap();let accounts=Accounts::open(dir.path()).unwrap();let library=Library::open(dir.path()).unwrap();
        let source=library.add_source(&root).unwrap();let session=ledger.create_session("native relocation","workspace",None,false).unwrap();
        let run=ledger.begin_run(&session.id,None,"doc_insight","{}").unwrap();
        let mut handle=sandbox::issue_handles(&ledger,&accounts,&library,&run.id,&[HandleIssueItem{source_id:source.id.clone(),drive_id:source.id.clone(),file_id:"old.txt".into(),parent_id:"".into(),name:"old.txt".into(),is_dir:false,size:size as i64,modified:None,content_hash:None}]).unwrap().remove(0);
        std::fs::rename(root.join("old.txt"),root.join("new.txt")).unwrap();handle.file_id="new.txt".into();handle.name="new.txt".into();
        verify_scope(&ledger,&accounts,&library,&handle).unwrap();
        assert_eq!(local_sha256(&library,&handle,MAX_FILE_BYTES,||Ok(())).unwrap_err().code,"AGENT_HASH_LIMIT");
        assert!(local_sha256(&library,&handle,MAX_DOCUMENT_BYTES,||verify_scope(&ledger,&accounts,&library,&handle)).is_ok());
        handle.source_id="another-source".into();assert!(verify_scope(&ledger,&accounts,&library,&handle).is_err());
    }

    #[test]
    fn hygiene_stream_checks_cancellation_between_chunks_and_refuses_symlinks() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("files");
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(root.join("small.bin"), vec![7u8; 131072]).unwrap();
        let library = Library::open(dir.path()).unwrap();
        let source = library.add_source(&root).unwrap();
        let mut handle = AgentResourceHandle {
            handle_id: "hdl_test".into(), run_id: "test".into(), source_id: source.id.clone(), account_id: source.id,
            account_identity: "local".into(), provider_id: "local".into(), drive_id: "local".into(),
            file_id: "small.bin".into(), parent_id: "".into(), name: "small.bin".into(), is_dir: false,
            size: 131072, modified: None, content_hash: None, issued_at: 0,
        };
        let mut checks = 0;
        let err = local_sha256(&library, &handle, MAX_FILE_BYTES, || {
            checks += 1;
            if checks >= 3 { Err(AppError::new("CANCELLED", "cancelled", false)) } else { Ok(()) }
        }).unwrap_err();
        assert_eq!(err.code, "CANCELLED");
        #[cfg(unix)] {
            std::os::unix::fs::symlink(root.join("small.bin"), root.join("link.bin")).unwrap();
            handle.file_id = "link.bin".into();
            assert_eq!(local_sha256(&library, &handle, MAX_FILE_BYTES, || Ok(())).unwrap_err().code, "AGENT_PATH_FORBIDDEN");
        }
    }
}

#[cfg(test)]
mod remote_tests {
    use super::*;
    use axum::{Router,routing::get,body::{Body,Bytes},response::Response,http::{HeaderMap,StatusCode}};
    use crate::gateway::{Gateway,ResolvedMedia,Headers};
    use std::sync::{Arc,atomic::{AtomicBool,Ordering}};
    struct Server {base:String,task:tokio::task::JoinHandle<()>}
    impl Drop for Server {fn drop(&mut self){self.task.abort();}}
    async fn serve(router:Router)->Server {
        let listener=tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base=format!("http://{}",listener.local_addr().unwrap());
        Server{base,task:tokio::spawn(async move{axum::serve(listener,router).await.unwrap()})}
    }
    fn gateway()->Arc<Gateway>{Gateway::new(Arc::new(|_|Box::pin(async{Err(hash_error("TEST_NO_REFRESH","fixture never requests front-end resolution"))}))).unwrap()}
    fn media(url:String)->ResolvedMedia {ResolvedMedia{schema_version:1,source_id:"fixture".into(),account_id:"fixture".into(),file_id:"fixture.txt".into(),url,headers:Headers::from([("Cookie".into(),"fixture-cookie".into()),("Authorization".into(),"Bearer fixture-only".into()),("x-urlp".into(),"fixture-path".into())]),expires_at:None}}
    #[tokio::test]
    async fn remote_digest_is_fresh_and_does_not_reuse_equal_length_content_or_cached_hash(){
        let body=Arc::new(std::sync::RwLock::new(b"AAAA".to_vec()));let value=body.clone();
        let server=serve(Router::new().route("/file",get(move|headers:HeaderMap|{let value=value.clone();async move{
            assert_eq!(headers["cookie"],"fixture-cookie");assert_eq!(headers["cache-control"],"no-cache, no-store");
            let bytes=value.read().unwrap().clone();bytes
        }}))).await;
        let gateway=gateway();let mut check=||Ok(());
        let first=remote_digest(&gateway,media(format!("{}/file",server.base)),4,MAX_FILE_BYTES,&mut check).await.unwrap();
        *body.write().unwrap()=b"BBBB".to_vec();
        let second=remote_digest(&gateway,media(format!("{}/file",server.base)),4,MAX_FILE_BYTES,&mut check).await.unwrap();
        assert_eq!(first,format!("{:x}",Sha256::digest(b"AAAA")));assert_eq!(second,format!("{:x}",Sha256::digest(b"BBBB")));assert_ne!(first,second);
    }
    #[tokio::test]
    async fn remote_digest_redirect_never_forwards_sensitive_headers_to_another_origin(){
        let reached=Arc::new(AtomicBool::new(false));let hit=reached.clone();
        let target=serve(Router::new().route("/file",get(move|headers:HeaderMap|{hit.store(true,Ordering::SeqCst);async move{
            for name in ["cookie","authorization","x-urlp","proxy-authorization"]{assert!(!headers.contains_key(name));}
            "AAAA"
        }}))).await;
        let url=format!("{}/file",target.base);
        let origin=serve(Router::new().route("/redirect",get(move||{let url=url.clone();async move{Response::builder().status(302).header("location",url).body(Body::empty()).unwrap()}}))).await;
        let hash=remote_digest(&gateway(),media(format!("{}/redirect",origin.base)),4,MAX_FILE_BYTES,&mut ||Ok(())).await.unwrap();
        assert!(reached.load(Ordering::SeqCst));assert_eq!(hash,format!("{:x}",Sha256::digest(b"AAAA")));
    }
    #[tokio::test]
    async fn remote_digest_rejects_http_partial_mismatched_and_unbounded_bodies(){
        let server=serve(Router::new()
            .route("/http-error",get(||async{(StatusCode::UNAUTHORIZED,"AAAA")}))
            .route("/partial",get(||async{(StatusCode::PARTIAL_CONTENT,"AAAA")}))
            .route("/short",get(||async{"AA"}))
            .route("/long",get(||async{Body::from_stream(futures_util::stream::iter([Ok::<_,std::io::Error>(Bytes::from_static(b"AAAAA"))]))}))
            .route("/encoded",get(||async{Response::builder().header("content-encoding","gzip").body(Body::from("AAAA")).unwrap()}))
        ).await;
        for path in ["http-error","partial","short","long","encoded"]{
            assert!(remote_digest(&gateway(),media(format!("{}/{path}",server.base)),4,4,&mut ||Ok(())).await.is_err(),"{path}");
        }
        assert!(remote_digest(&gateway(),media(format!("{}/short",server.base)),MAX_DOCUMENT_BYTES+1,MAX_DOCUMENT_BYTES,&mut ||Ok(())).await.is_err());
    }
    #[tokio::test]
    async fn remote_digest_stalls_are_cancelled_while_waiting_for_headers_and_timeout_is_a_failure(){
        let server=serve(Router::new().route("/stall",get(||async{std::future::pending::<String>().await}))).await;
        let cancel=Arc::new(AtomicBool::new(false));let signal=cancel.clone();
        let setter=tokio::spawn(async move{tokio::time::sleep(Duration::from_millis(20)).await;signal.store(true,Ordering::SeqCst)});
        let result=tokio::time::timeout(Duration::from_secs(2),remote_digest(&gateway(),media(format!("{}/stall",server.base)),4,4,&mut ||{
            if cancel.load(Ordering::SeqCst){Err(hash_error("AGENT_HASH_CANCELLED","fixture cancelled"))}else{Ok(())}
        })).await.unwrap();
        assert_eq!(result.unwrap_err().code,"AGENT_HASH_CANCELLED");setter.await.unwrap();
        assert!(tokio::time::timeout(Duration::from_millis(30),remote_digest(&gateway(),media(format!("{}/stall",server.base)),4,4,&mut ||Ok(()))).await.is_err());
    }
    #[tokio::test]
    async fn remote_digest_never_reports_success_after_a_stream_error(){
        let server=serve(Router::new().route("/broken",get(||async{
            let stream=futures_util::stream::unfold(0u8,|state|async move{
                if state==0 {Some((Ok::<_,std::io::Error>(Bytes::from_static(b"AA")),1))}
                else if state==1 {tokio::time::sleep(Duration::from_millis(10)).await;Some((Err(std::io::Error::new(std::io::ErrorKind::ConnectionReset,"fixture stream failure")),2))}
                else {None}
            });Body::from_stream(stream)
        }))).await;
        assert!(remote_digest(&gateway(),media(format!("{}/broken",server.base)),4,4,&mut ||Ok(())).await.is_err());
    }
    struct FixtureVault;
    impl crate::accounts::Vault for FixtureVault {
        fn put(&self,_:&str,_:&str)->Result<(),AppError>{Ok(())}
        fn get(&self,_:&str)->Result<String,AppError>{Err(hash_error("TEST_NO_SECRET","no credentials in fixture"))}
        fn remove(&self,_:&str)->Result<(),AppError>{Ok(())}
    }
    #[tokio::test]
    async fn remote_digest_rechecks_real_run_and_account_generation_during_a_stalled_request(){
        for replace_account in [false,true]{
            let dir=tempfile::tempdir().unwrap();let accounts=Accounts::with_vault(dir.path(),Box::new(FixtureVault)).unwrap();
            let owner=accounts.save(crate::accounts::Account{id:String::new(),provider_id:"quark".into(),name:"Fixture".into(),base_url:"https://fixture.example".into(),user_id:"owner-a".into(),device_id:String::new(),auth_origins:vec!["https://fixture.example".into()]},crate::accounts::Credentials::default()).unwrap();
            let library=Library::open(dir.path()).unwrap();let ledger=AgentLedger::open(dir.path()).unwrap();
            let session=ledger.create_session("remote digest","workspace",None,false).unwrap();let run=ledger.begin_run(&session.id,None,"organize_diff","{}").unwrap();
            let handle=sandbox::issue_handles(&ledger,&accounts,&library,&run.id,&[super::super::sandbox::HandleIssueItem{source_id:owner.id.clone(),drive_id:owner.id.clone(),file_id:"file".into(),parent_id:"folder".into(),name:"file.txt".into(),is_dir:false,size:4,modified:None,content_hash:Some("cached-lie".into())}]).unwrap().remove(0);
            let server=serve(Router::new().route("/stall",get(||async{std::future::pending::<String>().await}))).await;
            let change=async{tokio::time::sleep(Duration::from_millis(20)).await;if replace_account{let mut replacement=owner;replacement.user_id="owner-b".into();accounts.save(replacement,crate::accounts::Credentials::default()).unwrap();}else{ledger.update_run_status(&run.id,"cancelled",None,None).unwrap();}};
            let gateway=gateway();let mut check=||verify_scope(&ledger,&accounts,&library,&handle);
            let digest=remote_digest(&gateway,media(format!("{}/stall",server.base)),4,4,&mut check);
            let (result,_)=tokio::join!(digest,change);assert!(result.is_err());
        }
    }
    #[tokio::test(flavor="multi_thread",worker_threads=2)]
    async fn remote_duplicate_preflight_rehashes_both_files_and_blocks_same_size_replacement_before_write(){
        use super::super::{executor::{DriveOpBackend,LiveItemStat,ExecOutcome,execute_approved_plan},ledger::AgentPlanAction,middleware::RunBudgetTracker,sandbox::HandleIssueItem};
        use serde_json::json;
        struct Probe<'a>{gateway:Arc<Gateway>,base:String,ledger:&'a AgentLedger,accounts:&'a Accounts,library:&'a Library,writes:std::cell::Cell<usize>}
        impl DriveOpBackend for Probe<'_>{
            fn stat_item(&self,h:&AgentResourceHandle)->Result<Option<LiveItemStat>,AppError>{Ok(Some(LiveItemStat{file_id:h.file_id.clone(),parent_id:h.parent_id.clone(),name:h.name.clone(),is_dir:false,size:4}))}
            fn verify_duplicate_snapshot(&self,h:&AgentResourceHandle,expected:&str)->Result<bool,AppError>{
                tauri::async_runtime::block_on(async{let mut check=||verify_scope(self.ledger,self.accounts,self.library,h);remote_digest(&self.gateway,media(format!("{}/{}",self.base,h.file_id)),4,MAX_FILE_BYTES,&mut check).await.map(|hash|hash==expected)})
            }
            fn execute_action(&self,_:&AgentPlanAction,_:Option<&AgentResourceHandle>)->Result<ExecOutcome,AppError>{self.writes.set(self.writes.get()+1);Ok(ExecOutcome::Succeeded{verification_json:None,created_id:None,relocated_id:None})}
            fn verify_action_landed(&self,_:&AgentPlanAction,_:Option<&AgentResourceHandle>)->Result<bool,AppError>{Ok(true)}
        }
        for changed in ["unchanged","duplicate","keep"]{
            let duplicate=Arc::new(std::sync::RwLock::new(b"AAAA".to_vec()));let keep=Arc::new(std::sync::RwLock::new(b"AAAA".to_vec()));
            let d=duplicate.clone();let k=keep.clone();
            let server=serve(Router::new()
                .route("/duplicate",get(move||{let d=d.clone();async move{let bytes=d.read().unwrap().clone();bytes}}))
                .route("/keep",get(move||{let k=k.clone();async move{let bytes=k.read().unwrap().clone();bytes}}))).await;
            let dir=tempfile::tempdir().unwrap();let accounts=Accounts::with_vault(dir.path(),Box::new(FixtureVault)).unwrap();
            let owner=accounts.save(crate::accounts::Account{id:String::new(),provider_id:"quark".into(),name:"Fixture".into(),base_url:"https://fixture.example".into(),user_id:"owner".into(),device_id:String::new(),auth_origins:vec!["https://fixture.example".into()]},crate::accounts::Credentials::default()).unwrap();
            let ledger=AgentLedger::open(dir.path()).unwrap();let library=Library::open(dir.path()).unwrap();
            let session=ledger.create_session("remote duplicate","workspace",None,false).unwrap();let run=ledger.begin_run(&session.id,None,"organize_diff","{}").unwrap();
            let handles=sandbox::issue_handles(&ledger,&accounts,&library,&run.id,&["duplicate","keep"].iter().map(|id|HandleIssueItem{source_id:owner.id.clone(),drive_id:owner.id.clone(),file_id:id.to_string(),parent_id:"folder".into(),name:format!("{id}.txt"),is_dir:false,size:4,modified:None,content_hash:Some("same-cached-value".into())}).collect::<Vec<_>>()).unwrap();
            let action=AgentPlanAction{id:String::new(),plan_id:String::new(),seq:1,kind:"trash".into(),permission_level:"L3".into(),selected_by_user:true,source_handle_id:Some(handles[0].handle_id.clone()),target_scope_json:None,params_json:json!({"fileId":"duplicate","reason":"exact_hash_duplicate","contentSha256":format!("{:x}",Sha256::digest(b"AAAA")),"keptHandleId":handles[1].handle_id}).to_string(),inverse_op_json:None,idempotency_key:"remote-duplicate".into()};
            let (plan,actions)=ledger.save_plan(&run.id,"fixture-plan-hash","remote duplicate","fresh","L3",&[action]).unwrap();
            if changed=="duplicate"{*duplicate.write().unwrap()=b"BBBB".to_vec();}if changed=="keep"{*keep.write().unwrap()=b"BBBB".to_vec();}
            let backend=Probe{gateway:gateway(),base:server.base.clone(),ledger:&ledger,accounts:&accounts,library:&library,writes:std::cell::Cell::new(0)};
            let result=tokio::task::block_in_place(||execute_approved_plan(&ledger,&accounts,&library,&RunBudgetTracker::new(10,Duration::ZERO),&backend,&plan.id,"fixture-plan-hash",&[actions[0].id.clone()]));
            if changed=="unchanged"{assert!(result.is_ok(),"{:?}",result);assert_eq!(backend.writes.get(),1)}else{assert!(result.is_err());assert_eq!(backend.writes.get(),0)}
        }
    }

}
