#[path="catalog_metadata_language.rs"]
pub(crate) mod catalog_metadata_language;
use crate::{
    gateway::{Gateway, HttpRequest, HttpResponse, ResolvedMedia},
    player::{self, PlayItem, Player, Snapshot, Subtitle},
    settings::AppError,
    storage::{self, Library, LocalListing, LocalSource, MigrationBundle},
};
use serde::Serialize;
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{atomic::AtomicBool, Arc, Mutex},
};
use tauri::{Emitter, Manager, State};
use tauri_plugin_dialog::DialogExt;
use tokio_util::sync::CancellationToken;

type MediaRefreshResult = Result<ResolvedMedia, AppError>;

#[derive(serde::Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct RefreshFailure {
    code: Option<String>,
    http_status: Option<u16>,
}

impl RefreshFailure {
    fn into_error(self, detail: Option<String>) -> AppError {
        let code = match self.code.as_deref() {
            Some("AUTH_EXPIRED" | "ALIYUN_OPEN_AUTH") => "AUTH_EXPIRED",
            Some("SMB_ACCESS_DENIED") => "SMB_ACCESS_DENIED",
            Some("NFS_ACCESS_DENIED") => "NFS_ACCESS_DENIED",
            Some("SHARE_MISSING") => "SHARE_MISSING",
            Some("SHARE_NETWORK" | "HTTP_NETWORK") => "HTTP_NETWORK",
            Some("TIMEOUT" | "REFRESH_TIMEOUT") => "REFRESH_TIMEOUT",
            Some("CANCELLED") => "CANCELLED",
            _ => "PROVIDER_PENDING",
        };
        AppError::new(code, detail.unwrap_or_else(|| "The source provider could not refresh this media".into()), false)
            .with_source_status(self.http_status.unwrap_or_default())
    }
}

struct PendingMediaRefresh {
    sender: tokio::sync::oneshot::Sender<MediaRefreshResult>,
    account_id: String,
    cancel: CancellationToken,
}

tokio::task_local! {
    static MEDIA_REFRESH_CANCEL: CancellationToken;
}
type SubtitleRequests = Mutex<HashMap<String, tokio::sync::oneshot::Sender<Vec<RemoteSubtitleEntry>>>>;
pub struct Backend {
    pub library: Library,
    pub catalog_scans: crate::catalog::ScanRegistry,
    pending_local: Mutex<Option<(String, PathBuf)>>,
    pub accounts: crate::accounts::Accounts,
    pub ai_auth: crate::ai_auth::Service,
    pub gateway: Arc<Gateway>,
    pub transfers: Arc<crate::transfer::runtime::Service>,
    pub player: Arc<Player>,
    refresh: Arc<Mutex<HashMap<String, PendingMediaRefresh>>>,
    subtitle_requests: SubtitleRequests,
    pub exiting: AtomicBool,
    pub playback_transition: tokio::sync::Mutex<()>,
    pub token_refresh: tokio::sync::Mutex<()>,
    pub auth_jobs: Mutex<HashMap<String, tokio_util::sync::CancellationToken>>,
    pub network_shares: crate::network_share::Shares,
    pub prepared_media: crate::prepared_media::PreparedMedia,
    pub speed_tests: crate::speed_test::SpeedTests,
    pub drive115_sessions: crate::drive115::Sessions,
    pub alipan_sessions: crate::alipan::Sessions,
    pub quark_sessions: crate::quark::Sessions,
    pub guangya_sessions: crate::guangya::Sessions,
    pub cloud189_sessions: crate::cloud189::Sessions,
    pub plex_sessions: crate::plex_auth::Sessions,
    pub boxplayer_sessions: crate::boxplayer_account::Sessions,
    pub video_notes: crate::video_notes::Store,
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct RefreshRequest {
    access_denied: bool,
    request_id: String,
    source_id: String,
    account_id: String,
    file_id: String,
}
impl Backend {
    pub fn new(app: tauri::AppHandle, dir: &Path) -> Result<Self, AppError> {
        let refresh: Arc<Mutex<HashMap<String, PendingMediaRefresh>>> =
            Arc::new(Mutex::new(HashMap::new()));
        let transfer_app=app.clone();
        let pending = refresh.clone();
        let library=Library::open(dir)?;
        crate::document_reading::recover(&library)?;
        let identity_library=library.clone();
        let gateway = Gateway::with_source_refresh(Arc::new(move |media, access_denied| {
            let app = app.clone();
            let pending = pending.clone();
            Box::pin(async move {
                let request_id = uuid::Uuid::new_v4().to_string();
                struct PendingGuard {
                    app: tauri::AppHandle,
                    pending: Arc<Mutex<HashMap<String, PendingMediaRefresh>>>,
                    id: String,
                    cancel: CancellationToken,
                }
                impl Drop for PendingGuard {
                    fn drop(&mut self) {
                        self.cancel.cancel();
                        let was_pending = self.pending.lock().unwrap().remove(&self.id).is_some();
                        if was_pending {
                            let _ = self.app.emit_to("main", "media:refresh-cancelled", &self.id);
                        }
                    }
                }
                let cancel = CancellationToken::new();
                let _guard = PendingGuard {
                    app: app.clone(),
                    pending: pending.clone(),
                    id: request_id.clone(),
                    cancel: cancel.clone(),
                };
                let (sender, receive) = tokio::sync::oneshot::channel();
                let request_account = media.account_id.clone();
                pending.lock().unwrap().insert(request_id.clone(), PendingMediaRefresh {
                    sender,
                    account_id: request_account.clone(),
                    cancel,
                });
                let request = RefreshRequest {
                    access_denied,
                    request_id: request_id.clone(),
                    source_id: media.source_id,
                    account_id: media.account_id,
                    file_id: media.file_id,
                };
                if app.emit_to("main", "media:refresh-request", request).is_err() {
                    return Err(AppError::new(
                        "REFRESH_UNAVAILABLE",
                        "Source resolver is unavailable",
                        true,
                    ));
                }
                let backend = app.state::<Backend>();
                let has_backups = backend.accounts.credentials(&request_account).ok().is_some_and(|credentials| {
                    ["backupAddresses", "shareBackupAddresses"].iter().any(|key| {
                        credentials.provider_data[*key].as_array().is_some_and(|values| !values.is_empty())
                    })
                });
                let seconds = if has_backups { 33 } else { 12 };
                let mut media = match tokio::time::timeout(std::time::Duration::from_secs(seconds), receive).await {
                    Ok(Ok(result)) => result?,
                    _ => return Err(AppError::new(
                        "REFRESH_TIMEOUT",
                        "Source resolver did not respond",
                        true,
                    )),
                };
                backend.prepared_media.hydrate(&mut media)?;
                backend.accounts.media_headers(&mut media)?;
                Ok(media)
            })
        }),Arc::new(move |media|crate::remote_identity::resolve_media(&identity_library,media)))?;
        let resolver_app=transfer_app.clone();let revoke_gateway=gateway.clone();
        let transfers=crate::transfer::runtime::Service::open(&dir.join("transfers"),Arc::new(move|task|{let app=resolver_app.clone();Box::pin(async move{
            let backend=app.state::<Backend>();let account=backend.accounts.list()?.into_iter().find(|a|a.id==task.account_id).ok_or_else(||AppError::new("ACCOUNT_MISSING","下载来源账号已移除",false))?;
            if task.account_identity.as_ref().is_some_and(|identity|!crate::transfer::identity_matches(identity,&account)){return Err(AppError::new("TRANSFER_IDENTITY","下载来源账号已变化",false))}
            let media=if task.is_directory{ResolvedMedia{schema_version:1,source_id:task.source_id.clone(),account_id:task.account_id.clone(),file_id:task.file_id.clone(),url:"boxplayer-directory:".into(),headers:Default::default(),expires_at:None}}else if let Some(spec)=&task.zip{crate::transfer::zip::resolve(&backend,&account,&task,spec).await?}else if matches!(account.provider_id.as_str(),"plex"|"jellyfin"|"emby"){crate::server_playback::file_media_selected(&backend.accounts,&backend.gateway,&backend.prepared_media,&task.account_id,&task.file_id,task.preferred_source_id.as_deref()).await?}else{backend.gateway.resolve_queue_item(ResolvedMedia{schema_version:1,source_id:task.source_id,account_id:task.account_id,file_id:task.file_id,url:"boxplayer-queue:".into(),headers:Default::default(),expires_at:None}).await?};
            if task.is_directory{return Ok(media)}let mut proxy=media.clone();proxy.url=backend.gateway.register(media).await?;proxy.headers.clear();Ok(proxy)
        })}), Arc::new(move |url| {
            let gateway = revoke_gateway.clone();
            Box::pin(async move { gateway.revoke(&url).await })
        }), Some(transfer_app))?;
        Ok(Self {
            transfers,
            library,
            accounts: crate::accounts::Accounts::open(dir)?,
            ai_auth: crate::ai_auth::Service::new(dir),
            gateway,
            player: Player::new(),
            refresh,
            subtitle_requests: SubtitleRequests::default(),
            exiting: AtomicBool::new(false),
            playback_transition: tokio::sync::Mutex::new(()),
            token_refresh: tokio::sync::Mutex::new(()),
            auth_jobs: Mutex::new(HashMap::new()),
            pending_local: Mutex::new(None),
            catalog_scans: Default::default(),
            network_shares: Default::default(),
            prepared_media: Default::default(),
            speed_tests: Default::default(),
            drive115_sessions: Default::default(),
            alipan_sessions: Default::default(),
            quark_sessions: Default::default(),
            guangya_sessions: Default::default(),
            cloud189_sessions: Default::default(),
            plex_sessions: Default::default(),
            boxplayer_sessions: Default::default(),
            video_notes: crate::video_notes::Store::open(dir),
        })
    }

    #[cfg(test)]
    pub(crate) fn for_test(
        library: Library,
        accounts: crate::accounts::Accounts,
        gateway: Arc<Gateway>,
    ) -> Self {
        let dir = library.path.parent().unwrap_or_else(|| Path::new(".")).to_path_buf();
        let transfers = crate::transfer::runtime::Service::open(
            &dir.join("transfers"),
            Arc::new(|_| Box::pin(async { Err(AppError::new("UNUSED", "unused", false)) })),
            Arc::new(|_| Box::pin(async {})),
            None,
        )
        .unwrap();
        let ai_auth = crate::ai_auth::Service::new(&dir);
        Self {
            transfers,
            library,
            accounts,
            ai_auth,
            gateway,
            player: Player::new(),
            refresh: Arc::new(Mutex::new(HashMap::new())),
            subtitle_requests: SubtitleRequests::default(),
            exiting: AtomicBool::new(false),
            playback_transition: tokio::sync::Mutex::new(()),
            token_refresh: tokio::sync::Mutex::new(()),
            auth_jobs: Mutex::new(HashMap::new()),
            pending_local: Mutex::new(None),
            catalog_scans: Default::default(),
            network_shares: Default::default(),
            prepared_media: Default::default(),
            speed_tests: Default::default(),
            drive115_sessions: Default::default(),
            alipan_sessions: Default::default(),
            quark_sessions: Default::default(),
            guangya_sessions: Default::default(),
            cloud189_sessions: Default::default(),
            plex_sessions: Default::default(),
            boxplayer_sessions: Default::default(),
            video_notes: crate::video_notes::Store::open(&dir),
        }
    }
}
#[tauri::command]
pub fn local_sources(state: State<'_, Backend>) -> Result<Vec<LocalSource>, AppError> {
    state.library.sources()
}
#[tauri::command]
pub fn local_remove_source(app: tauri::AppHandle, state: State<'_,Backend>, source_id:String) -> Result<(),AppError> {
    let media_revision=crate::media_store::remove_source(&state.library,&source_id)?;
    let catalog=crate::catalog::remove_local_source(&state.library,&source_id)?;
    let _=app.emit("media-library:changed",media_revision);
    let _=app.emit("catalog:changed",catalog.revision);let _=app.emit("library:changed",());Ok(())
}
#[tauri::command]
pub fn local_rename_source(app: tauri::AppHandle,state:State<'_,Backend>,source_id:String,name:String)->Result<(),AppError>{
    let name=name.trim();if name.is_empty()||name.len()>512{return Err(AppError::new("SOURCE_NAME","来源名称无效",false))}
    let changed=state.library.connect()?.execute("UPDATE sources SET name=?1 WHERE id=?2",rusqlite::params![name,source_id]).map_err(|_|AppError::new("SOURCE_STORAGE","无法重命名来源",false))?;
    if changed==0{return Err(AppError::new("SOURCE_MISSING","来源已移除",false))}let _=app.emit("library:changed",());Ok(())
}
#[derive(Serialize)]
pub struct ChosenFolder { id: String, path: String, name: String }
#[tauri::command]
pub async fn local_choose_folder(app:tauri::AppHandle)->Result<Option<ChosenFolder>,AppError>{
    let cloned=app.clone();
    let choice=tauri::async_runtime::spawn_blocking(move||cloned.dialog().file().blocking_pick_folder()).await.map_err(|_|AppError::new("DIALOG","Folder selection failed",true))?;
    let Some(choice)=choice else{return Ok(None)};
    let path=choice.into_path().map_err(|_|AppError::new("LOCAL_PATH","Select a local directory",false))?.canonicalize().map_err(AppError::io)?;
    if !path.is_dir(){return Err(AppError::new("NOT_DIRECTORY","Select a directory",false))}
    let id=uuid::Uuid::new_v4().to_string();
    let name=path.file_name().map(|v|v.to_string_lossy().into_owned()).unwrap_or_else(||path.display().to_string());
    let result=ChosenFolder{id:id.clone(),path:path.display().to_string(),name};
    *app.state::<Backend>().pending_local.lock().map_err(|_|AppError::new("LOCAL_SELECTION","Folder selection unavailable",true))?=Some((id,path));
    Ok(Some(result))
}
#[tauri::command]
pub fn local_cancel_folder(state:State<'_,Backend>,selection_id:String)->Result<(),AppError>{
    let mut selected=state.pending_local.lock().map_err(|_|AppError::new("LOCAL_SELECTION","Folder selection unavailable",true))?;
    if selected.as_ref().is_some_and(|(id,_)|id==&selection_id){*selected=None}Ok(())
}
#[tauri::command]
pub fn local_save_chosen_source(
    app: tauri::AppHandle,
    state: State<'_, Backend>,
    selection_id: String,
    name: String,
    scan_after_save: Option<bool>,
) -> Result<LocalSource, AppError> {
    let name=name.trim();if name.len()>512{return Err(AppError::new("SOURCE_NAME","来源名称无效",false))}
    let mut selected=state.pending_local.lock().map_err(|_|AppError::new("LOCAL_SELECTION","Folder selection unavailable",true))?;
    let Some((id,path))=selected.as_ref() else{return Err(AppError::new("LOCAL_SELECTION","请重新选择文件夹",false))};
    if id!=&selection_id{return Err(AppError::new("LOCAL_SELECTION","文件夹选择已过期",false))}
    let source=state.library.add_source_named(path,if name.is_empty(){None}else{Some(name)})?;
    *selected = None;
    drop(selected);
    let _ = app.emit("library:changed", ());
    if scan_after_save == Some(true) {
        let _ = app.emit_to("main", "library:scan-added-local", &source.id);
    }
    Ok(source)
}
#[tauri::command]
pub async fn local_add_source(app: tauri::AppHandle) -> Result<Option<LocalSource>, AppError> {
    let cloned = app.clone();
    let path =
        tauri::async_runtime::spawn_blocking(move || cloned.dialog().file().blocking_pick_folder())
            .await
            .map_err(|_| AppError::new("DIALOG", "Folder selection failed", true))?;
    let Some(path) = path else { return Ok(None) };
    let path = path
        .into_path()
        .map_err(|_| AppError::new("LOCAL_PATH", "Select a local directory", false))?;
    let source = app.state::<Backend>().library.add_source(&path)?;
    let _ = app.emit("library:changed", ());
    Ok(Some(source))
}
#[tauri::command]
pub async fn local_list(
    state: State<'_, Backend>,
    source_id: String,
    relative_path: String,
) -> Result<LocalListing, AppError> {
    // Directory enumeration and canonicalization may block on mounted volumes.
    // Keep the complete scoped lookup off the webview/AppKit dispatch thread.
    let library = state.library.clone();
    tauri::async_runtime::spawn_blocking(move || library.list(&source_id, &relative_path))
        .await
        .map_err(|_| AppError::new("LOCAL_LIST", "Unable to read local directory", true))?
}
const MAX_NFO_TEXT_BYTES: usize = 512 * 1024;
const MAX_LOCAL_ARTWORK_BYTES: usize = 8 * 1024 * 1024;
#[tauri::command]
pub async fn local_read_text(
    state: State<'_, Backend>,
    source_id: String,
    relative_path: String,
    max_bytes: Option<usize>,
) -> Result<String, AppError> {
    let library = state.library.clone();
    let limit = max_bytes.unwrap_or(MAX_NFO_TEXT_BYTES).clamp(1, MAX_NFO_TEXT_BYTES);
    let bytes = tauri::async_runtime::spawn_blocking(move || library.read_file_bounded(&source_id, &relative_path, limit))
        .await
        .map_err(|_| AppError::new("LOCAL_READ", "Unable to read local file", true))??;
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}
#[tauri::command]
pub async fn local_cache_artwork(
    app: tauri::AppHandle,
    state: State<'_, Backend>,
    source_id: String,
    relative_path: String,
) -> Result<String, AppError> {
    let library = state.library.clone();
    let cache = app.state::<crate::artwork_cache::ArtworkCache>().inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let bytes = library.read_file_bounded(&source_id, &relative_path, MAX_LOCAL_ARTWORK_BYTES)?;
        cache.store_local_artwork(&bytes)
    })
        .await
        .map_err(|_| AppError::new("ARTWORK_CACHE", "Unable to import local artwork", true))?
}
#[tauri::command]
pub async fn network_share_read_text(
    state: State<'_, Backend>,
    account_id: String,
    file_id: String,
    max_bytes: Option<usize>,
) -> Result<String, AppError> {
    let limit = max_bytes.unwrap_or(MAX_NFO_TEXT_BYTES).clamp(1, MAX_NFO_TEXT_BYTES);
    let bytes = crate::network_share::read_file_bounded(&state, &account_id, &file_id, limit).await?;
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}
#[tauri::command]
pub async fn local_video_playlist_entries(
    state: State<'_, Backend>,
    source_id: String,
    relative_path: String,
) -> Result<Vec<RemoteQueueEntry>, AppError> {
    let library = state.library.clone();
    tauri::async_runtime::spawn_blocking(move || {
        local_playlist_snapshot(&library, &source_id, &relative_path)
    })
    .await
    .map_err(|_| AppError::new("LOCAL_OPEN", "无法读取本地清单", true))?
}

fn local_playlist_snapshot(
    library: &storage::Library,
    source_id: &str,
    relative_path: &str,
) -> Result<Vec<RemoteQueueEntry>, AppError> {
    let root = library.resolve(source_id, "")?;
    let manifest = library.resolve(source_id, relative_path)?;
    let invalid = || AppError::new("LOCAL_PATH", "播放列表路径无效", false);
    let parent = manifest.parent().ok_or_else(invalid)?;
    if !crate::video_playlist::matches(&manifest) || !manifest.is_file() {
        return Err(invalid());
    }

    crate::video_playlist::read(&manifest, parent)?
        .into_iter()
        .map(|entry| {
            let relative = entry.path.strip_prefix(&root).map_err(|_| invalid())?;
            let parts = relative
                .iter()
                .map(|part| part.to_str().ok_or_else(invalid))
                .collect::<Result<Vec<_>, _>>()?;
            let title = entry.title.unwrap_or_else(|| {
                parts.last().copied().unwrap_or_default().to_owned()
            });
            Ok(RemoteQueueEntry {
                file_id: parts.join("/"), title, subtitles: Vec::new(), subtitle_discovery: None,
            })
        })
        .collect()
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RemoteVideoPlaylistSnapshot {
    manifest_id: String,
    name: String,
    entries: Vec<RemoteQueueEntry>,
}

#[tauri::command]
pub(crate) async fn remote_video_playlist_snapshot(
    address: String,
) -> Result<RemoteVideoPlaylistSnapshot, AppError> {
    let url = crate::video_playlist::remote_url(address.trim())?;
    if !crate::video_playlist::matches(Path::new(url.path())) {
        return Err(AppError::new("VIDEO_PLAYLIST_FORMAT", "请输入 M3U 或 M3U8 清单地址", false));
    }
    let entries = crate::video_playlist::read_remote_manifest(&url)
        .await?
        .ok_or_else(|| AppError::new(
            "VIDEO_PLAYLIST_HLS", "这是 HLS 串流清单，请通过原串流地址播放", false,
        ))?
        .into_iter()
        .map(|entry| RemoteQueueEntry {
            file_id: entry.url.to_string(), title: entry.title, subtitles: Vec::new(), subtitle_discovery: None,
        })
        .collect();
    Ok(RemoteVideoPlaylistSnapshot {
        manifest_id: storage::identity(url.as_str()),
        name: crate::video_playlist::remote_name(&url).to_owned(),
        entries,
    })
}

#[cfg(test)]
#[test]
fn saved_local_video_playlist_uses_authorized_relative_paths_and_reopens_without_manifest() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().join("sources");
    let media = root.join("Media");
    std::fs::create_dir_all(&media).unwrap();
    std::fs::write(media.join("first.mkv"), b"video").unwrap();
    std::fs::write(media.join("second.mp4"), b"video").unwrap();
    std::fs::write(root.join("outside.mp4"), b"video").unwrap();
    let manifest = media.join("videos.m3u");
    std::fs::write(&manifest, "#EXTM3U\n#EXTINF:5,Second title\nsecond.mp4\n../outside.mp4\nfirst.mkv").unwrap();
    let library = storage::Library::open(&temp.path().join("database")).unwrap();
    let source = library.add_source(&root).unwrap();

    let entries = local_playlist_snapshot(&library, &source.id, "Media/videos.m3u").unwrap();
    assert_eq!(entries[0].title, "Second title");
    assert_eq!(entries.iter().map(|entry| entry.file_id.as_str()).collect::<Vec<_>>(),
               ["Media/second.mp4", "Media/first.mkv"]);
    std::fs::remove_file(manifest).unwrap();
    for entry in entries {
        let path = library.resolve(&source.id, &entry.file_id).unwrap();
        assert!(local_item(&path, &source.id).is_ok());
    }
    assert!(local_playlist_snapshot(&library, "unregistered", "Media/videos.m3u").is_err());
}

#[tauri::command]
pub async fn source_video_playlist_references(
    state: State<'_, Backend>,
    account_id: String,
    file_id: String,
) -> Result<Vec<crate::video_playlist::MountedReference>, AppError> {
    crate::video_playlist::load_mounted(&state, &account_id, &file_id).await
}
#[tauri::command]
pub async fn network_share_cache_artwork(
    app: tauri::AppHandle,
    state: State<'_, Backend>,
    account_id: String,
    file_id: String,
) -> Result<String, AppError> {
    let bytes = crate::network_share::read_file_bounded(&state, &account_id, &file_id, MAX_LOCAL_ARTWORK_BYTES).await?;
    store_imported_artwork(app, bytes).await
}
#[tauri::command]
pub async fn catalog_cache_artwork_bytes(
    app: tauri::AppHandle,
    bytes: Vec<u8>,
) -> Result<String, AppError> {
    store_imported_artwork(app, bytes).await
}

async fn store_imported_artwork(app: tauri::AppHandle, bytes: Vec<u8>) -> Result<String, AppError> {
    let cache = app.state::<crate::artwork_cache::ArtworkCache>().inner().clone();
    tauri::async_runtime::spawn_blocking(move || cache.store_local_artwork(&bytes))
        .await
        .map_err(|_| AppError::new("ARTWORK_CACHE", "Unable to import local artwork", true))?
}
#[cfg(test)]
#[derive(serde::Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct LocalRenameRequest{path:String,name:String,preferences:serde_json::Value}
#[cfg(test)]
#[derive(Serialize)]
#[serde(rename_all="camelCase")]
pub struct LocalRenameReceipt{schema_version:u32,source_id:String,from:String,to:String,directory:bool,operation_id:Option<String>}
#[cfg(test)]
#[tauri::command]
pub async fn local_file_rename(state:State<'_,Backend>,source_id:String,operation:LocalRenameRequest)->Result<LocalRenameReceipt,AppError>{
 let _transition=state.playback_transition.lock().await;
 if !state.player.snapshot().session_id.is_empty(){return Err(AppError::new("LOCAL_RENAME_PLAYING","请先关闭播放器，再重命名本地文件",false))}
 let library=state.library.clone();
 tauri::async_runtime::spawn_blocking(move||{
  crate::file_manager::name(&operation.name)?;
  let root=library.resolve(&source_id,"")?;let original=crate::file_manager::scoped(&root,&operation.path,false)?;
  crate::file_manager::protect_registered_sources(&library,&original)?;
  let from=crate::file_manager::as_relative(&root,&original)?;
  let target=original.with_file_name(&operation.name);let to=crate::file_manager::as_relative(&root,&target)?;
  if from==to{return Ok(LocalRenameReceipt{schema_version:1,source_id,from,to,directory:original.is_dir(),operation_id:None})}
  let mut preferences=operation.preferences;crate::local_identity::relocate_preferences(&mut preferences,&source_id,&from,&to,original.is_dir())?;
  let entry=crate::local_journal::relocate(&library,&source_id,&from,&to)?;
  Ok(LocalRenameReceipt{schema_version:1,source_id,from:entry.from,to:entry.to,directory:entry.directory,operation_id:Some(entry.id)})
 }).await.map_err(|_|AppError::new("LOCAL_RENAME","本地重命名线程失败",true))?
}
#[cfg(test)]
#[derive(serde::Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct LocalMoveRequest{path:String,parent:String,preferences:serde_json::Value}
#[cfg(test)]
#[tauri::command]
pub async fn local_file_move(state:State<'_,Backend>,source_id:String,operation:LocalMoveRequest)->Result<LocalRenameReceipt,AppError>{
 let _transition=state.playback_transition.lock().await;
 if !state.player.snapshot().session_id.is_empty(){return Err(AppError::new("LOCAL_MOVE_PLAYING","请先关闭播放器，再移动本地文件",false))}
 let library=state.library.clone();
 tauri::async_runtime::spawn_blocking(move||{
  let root=library.resolve(&source_id,"")?;let original=crate::file_manager::scoped(&root,&operation.path,false)?;
  crate::file_manager::protect_registered_sources(&library,&original)?;
  let parent=crate::file_manager::scoped(&root,&operation.parent,true)?;if !parent.is_dir(){return Err(AppError::new("LOCAL_MOVE","目标不是文件夹",false))}
  let from=crate::file_manager::as_relative(&root,&original)?;let target=parent.join(original.file_name().ok_or_else(||AppError::new("LOCAL_MOVE","来源没有文件名",false))?);let to=crate::file_manager::as_relative(&root,&target)?;
  let mut preferences=operation.preferences;crate::local_identity::relocate_preferences(&mut preferences,&source_id,&from,&to,original.is_dir())?;
  let entry=crate::local_journal::relocate(&library,&source_id,&from,&to)?;
  Ok(LocalRenameReceipt{schema_version:1,source_id,from:entry.from,to:entry.to,directory:entry.directory,operation_id:Some(entry.id)})
 }).await.map_err(|_|AppError::new("LOCAL_MOVE","本地移动线程失败",true))?
}
#[tauri::command]
pub async fn remote_identity_commit(app:tauri::AppHandle,account:crate::accounts::Account,operation:crate::remote_identity::Commit)->Result<crate::remote_identity::Receipt,AppError>{
 let backend=app.state::<Backend>();let _transition=backend.playback_transition.lock().await;
 if account.provider_id!="aliyun"||account.id!=operation.source_id{return Err(AppError::new("REMOTE_IDENTITY","跨盘移动账号不匹配",false));}
 let worker_app=app.clone();
 let receipt=tauri::async_runtime::spawn_blocking(move||{
  let backend=worker_app.state::<Backend>();
  backend.accounts.with_current(&account,||crate::remote_identity::commit(&backend.library,&operation))
 }).await.map_err(|_|AppError::new("REMOTE_IDENTITY","跨盘移动身份提交线程失败",true))??;
 let _=app.emit("catalog:changed",receipt.revision);
 Ok(receipt)
}
#[tauri::command]
pub async fn remote_operations_pending(state:State<'_,Backend>)->Result<Vec<crate::remote_identity::Pending>,AppError>{
 let library=state.library.clone();
 tauri::async_runtime::spawn_blocking(move||crate::remote_identity::pending(&library)).await.map_err(|_|AppError::new("REMOTE_IDENTITY","远端身份恢复线程失败",true))?
}
#[tauri::command]
pub async fn remote_operation_ack(state:State<'_,Backend>,id:String,source_id:String,persisted_preferences:serde_json::Value)->Result<(),AppError>{
 let _transition=state.playback_transition.lock().await;
 let library=state.library.clone();let player=state.player.clone();
 tauri::async_runtime::spawn_blocking(move||{
  player.reconcile_identities()?;
  crate::remote_identity::acknowledge(&library,&id,&source_id,&persisted_preferences)
 }).await.map_err(|_|AppError::new("REMOTE_IDENTITY","远端身份确认线程失败",true))?
}
#[tauri::command]
pub async fn local_operations_recover(state:State<'_,Backend>)->Result<Vec<crate::local_journal::Entry>,AppError>{
 let _transition=state.playback_transition.lock().await;
 let library=state.library.clone();let playing=!state.player.snapshot().session_id.is_empty();
 tauri::async_runtime::spawn_blocking(move||{
  if playing&&!crate::local_journal::pending(&library)?.is_empty(){return Err(AppError::new("LOCAL_RECOVERY_PLAYING","请先关闭播放器，再恢复本地文件操作",false))}
  crate::local_journal::recover(&library)
 }).await.map_err(|_|AppError::new("LOCAL_RECOVERY","本地文件恢复线程失败",true))?
}
#[tauri::command]
pub async fn local_operation_preferences(state:State<'_,Backend>,id:String,source_id:String,mut preferences:serde_json::Value)->Result<serde_json::Value,AppError>{
 let library=state.library.clone();
 tauri::async_runtime::spawn_blocking(move||{
  let entry=crate::local_journal::pending(&library)?.into_iter().find(|entry|entry.id==id&&entry.source_id==source_id&&entry.applied).ok_or_else(||AppError::new("LOCAL_RECOVERY","待确认操作来源不匹配",false))?;
  crate::local_identity::relocate_preferences(&mut preferences,&source_id,&entry.from,&entry.to,entry.directory)?;
  Ok(serde_json::json!({"id":id,"sourceId":source_id,"preferences":preferences}))
 }).await.map_err(|_|AppError::new("LOCAL_RECOVERY","收藏恢复线程失败",true))?
}
#[tauri::command]
pub async fn local_operation_ack(state:State<'_,Backend>,id:String,source_id:String)->Result<(),AppError>{
 let library=state.library.clone();tauri::async_runtime::spawn_blocking(move||crate::local_journal::acknowledge(&library,&id,&source_id)).await.map_err(|_|AppError::new("LOCAL_RECOVERY","操作确认线程失败",true))?
}
#[cfg(test)]
#[tauri::command]
pub async fn local_file_create(
    state: State<'_, Backend>,
    source_id: String,
    operation: crate::file_manager::CreateOperation,
) -> Result<crate::file_manager::CreateReceipt, AppError> {
    let library=state.library.clone();
    tauri::async_runtime::spawn_blocking(move || crate::file_manager::create(&library,&source_id,operation))
        .await.map_err(|_|AppError::new("FILE_TASK","Unable to complete file creation",true))?
}
fn local_io_error(err: std::io::Error) -> AppError {
    match err.kind() {
        std::io::ErrorKind::NotFound => {
            AppError::new("VIDEO_MISSING", "本地视频文件不存在或已被删除", false)
        }
        std::io::ErrorKind::PermissionDenied => {
            AppError::new("VIDEO_PERMISSION", "无权限读取本地视频文件", false)
        }
        _ => AppError::io(err),
    }
}

fn validate_local_video_path(path: &Path) -> Result<PathBuf, AppError> {
    let canonical = path.canonicalize().map_err(local_io_error)?;
    let meta = std::fs::metadata(&canonical).map_err(local_io_error)?;
    if !meta.is_file() || !storage::is_video(&canonical) {
        return Err(AppError::new(
            "VIDEO_UNSUPPORTED",
            "请选择受支持的本地视频文件",
            false,
        ));
    }
    if meta.len() == 0 {
        return Err(AppError::new(
            "VIDEO_EMPTY",
            "本地视频文件为空或已损坏",
            false,
        ));
    }
    let _ = std::fs::File::open(&canonical).map_err(local_io_error)?;
    Ok(canonical)
}

fn local_item(path: &Path, source_id: &str) -> Result<PlayItem, AppError> {
    let path = validate_local_video_path(path)?;
    let url = url::Url::from_file_path(&path)
        .map_err(|_| AppError::new("LOCAL_PATH", "Invalid local media path", false))?
        .to_string();
    let media = ResolvedMedia {
        schema_version: 1,
        source_id: source_id.into(),
        account_id: "local".into(),
        file_id: storage::identity(&path.to_string_lossy()),
        url,
        headers: Default::default(),
        expires_at: None,
    };
    let mut subtitles = Vec::new();
    let stem = path.file_stem().and_then(|s| s.to_str()).unwrap_or("");
    if let Some(parent) = path.parent() {
        if let Ok(entries) = std::fs::read_dir(parent) {
            let mut candidates = entries
                .filter_map(Result::ok)
                .map(|entry| entry.path())
                .filter(|candidate| {
                    let name = candidate
                        .file_name()
                        .and_then(|n| n.to_str())
                        .unwrap_or("")
                        .to_ascii_lowercase();
                    let ext = candidate
                        .extension()
                        .and_then(|s| s.to_str())
                        .unwrap_or("")
                        .to_ascii_lowercase();
                    name.starts_with(&format!("{}.", stem.to_ascii_lowercase()))
                        && matches!(ext.as_str(), "srt" | "ass" | "ssa" | "vtt")
                })
                .collect::<Vec<_>>();
            candidates.sort();
            for sub in candidates.into_iter().take(128) {
                if sub.is_file() {
                    let Ok(canonical) = sub.canonicalize() else {
                        continue;
                    };
                    if canonical.parent() != Some(parent) {
                        continue;
                    }
                    let Ok(sub_url) = url::Url::from_file_path(&canonical) else {
                        continue;
                    };
                    let mut sub_media = media.clone();
                    sub_media.file_id = storage::identity(&canonical.to_string_lossy());
                    sub_media.url = sub_url.into();
                    subtitles.push(Subtitle {
                        title: canonical
                            .file_name()
                            .unwrap_or_default()
                            .to_string_lossy()
                            .into_owned(),
                        media: sub_media,
                    });
                }
            }
        }
    }
    Ok(PlayItem {
        direct_file: false,
        media,
        title: path
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned(),
        subtitles,
        tracks: None,
        server_resume: None,
        subtitle_discovery: None,
    })
}
async fn preflight_target_item(gateway: &Gateway, item: &mut PlayItem) -> Result<(), AppError> {
    if item.media.url.starts_with("file://") {
        let local_path = url::Url::parse(&item.media.url)
            .ok()
            .and_then(|u| u.to_file_path().ok())
            .ok_or_else(|| AppError::new("LOCAL_URL", "Invalid local playback URL", false))?;
        validate_local_video_path(&local_path)?;
        return Ok(());
    }
    if item.media.url == "boxplayer-queue:" {
        item.media = gateway.resolve_queue_item(item.media.clone()).await?;
        return Ok(());
    }
    if item.media.url.trim().is_empty() {
        return Err(AppError::new("PLAYBACK_URL_EMPTY", "播放地址为空，无法播放", false));
    }
    Ok(())
}

async fn start(
    app: tauri::AppHandle,
    mut queue: Vec<PlayItem>,
    index: usize,
    loop_playback: bool,
) -> Result<(), AppError> {
    if queue.is_empty() || index >= queue.len() {
        return Err(AppError::new("QUEUE_INVALID", "播放列表无效或为空", false));
    }
    let gateway_for_preflight = {
        let backend = app.state::<Backend>();
        if backend.exiting.load(std::sync::atomic::Ordering::SeqCst) {
            return Err(AppError::new("APP_CLOSING", "Application is closing", false));
        }
        backend.gateway.clone()
    };
    let started_ms = crate::playback_diagnostics::now_ms();
    preflight_target_item(&gateway_for_preflight, &mut queue[index]).await.map_err(|err| {
        let mut attempt = player::Snapshot::default();
        attempt.begin_item(&app, &queue[index], started_ms);
        crate::playback_diagnostics::Incident::source_failure(&app, &attempt, &queue[index].media.url, &err);
        log::warn!("Playback preflight failed: code={}", err.code);
        err
    })?;
    let backend = app.state::<Backend>();
    let _transition = backend.playback_transition.lock().await;
    if backend.exiting.load(std::sync::atomic::Ordering::SeqCst) {
        return Err(AppError::new(
            "APP_CLOSING",
            "Application is closing",
            false,
        ));
    }
    if let Some(prefs) = app
        .try_state::<crate::ShellState>()
        .and_then(|state| state.store.lock().ok().map(|guard| guard.current.playback_preferences.clone()))
    {
        if prefs.player_engine == "custom" {
            return launch_custom_player(&app, &prefs.custom_player_path, &queue, index).await.map_err(|err| {
                log::warn!("Custom player launch failed: code={}", err.code);
                err
            });
        }
    }
    crate::window_open(app.clone(), "player".into(), None).map_err(|err| {
        log::warn!("Player window open failed: code={}", err.code);
        err
    })?;
    let window = app
        .get_webview_window("player")
        .ok_or_else(|| AppError::new("WINDOW", "Player window is unavailable", true))?;
    let host = player::render_host(window).await.map_err(|err| {
        log::warn!("Player render host failed: code={}", err.code);
        err
    })?;
    let state = app.state::<Backend>();
    let player = state.player.clone();
    let library = state.library.clone();
    let gateway = state.gateway.clone();
    let runtime = player::video_runtime_directory(&app);
    drop(state);
    let playback_app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        player.start(playback_app, host, runtime, library, gateway, queue, index, loop_playback, started_ms)
    })
    .await
    .map_err(|_| AppError::new("PLAYER_START", "Unable to start player", true))?
    .map_err(|err| {
        log::warn!("Playback worker start failed: code={}", err.code);
        err
    })
}
#[tauri::command]
pub async fn player_open_local(
    app: tauri::AppHandle,
    source_id: String,
    relative_path: String,
) -> Result<(), AppError> {
    let lib = app.state::<Backend>().library.clone();
    let path = lib.resolve(&source_id, &relative_path)?;
    let selected_item = local_item(&path, &source_id)?;
    let target_id = selected_item.media.file_id.clone();
    let parent = Path::new(&relative_path)
        .parent()
        .unwrap_or(Path::new(""))
        .to_string_lossy()
        .into_owned();
    let listing = lib.list(&source_id, &parent)?;
    let mut queue = Vec::new();
    let mut index = None;
    for entry in listing
        .entries
        .into_iter()
        .filter(|e| e.playable && !e.is_directory)
    {
        let Ok(resolved) = lib.resolve(&source_id, &entry.relative_path) else {
            continue;
        };
        let Ok(item) = local_item(&resolved, &source_id) else {
            continue;
        };
        if item.media.file_id == target_id {
            index = Some(queue.len());
        }
        queue.push(item);
    }
    let (queue, index) = match index {
        Some(idx) => (queue, idx),
        None => {
            let idx = queue.len();
            queue.push(selected_item);
            (queue, idx)
        }
    };
    start(app, queue, index, false).await
}
#[tauri::command]
pub async fn player_open_file(app: tauri::AppHandle, path: String) -> Result<(), AppError> {
    let queue = tauri::async_runtime::spawn_blocking(move || {
        let path = PathBuf::from(path).canonicalize().map_err(local_io_error)?;
        let parent = path.parent().unwrap_or(Path::new("/"));
        if crate::video_playlist::matches(&path) {
            let entries = crate::video_playlist::read(&path, parent)?;
            let mut queue = Vec::with_capacity(entries.len());
            for entry in entries {
                let source =
                    storage::identity(&entry.path.parent().unwrap_or(parent).to_string_lossy());
                if let Ok(mut item) = local_item(&entry.path, &source) {
                    if let Some(title) = entry.title {
                        item.title = title;
                    }
                    queue.push(item);
                }
            }
            if queue.is_empty() {
                return Err(AppError::new(
                    "VIDEO_MISSING",
                    "播放列表中的本地视频不存在或已被删除",
                    false,
                ));
            }
            return Ok(queue);
        }
        let source = storage::identity(&parent.to_string_lossy());
        Ok(vec![local_item(&path, &source)?])
    })
    .await
    .map_err(|_| AppError::new("LOCAL_OPEN", "无法读取本地媒体", false))??;
    start(app, queue, 0, false).await
}

#[tauri::command]
pub async fn player_open_video_url(app: tauri::AppHandle, address: String) -> Result<(), AppError> {
    let started_ms = crate::playback_diagnostics::now_ms();
    let entries = crate::video_playlist::load_remote(address.trim()).await.inspect_err(|error| {
        if error.code == "VIDEO_URL" { return; } // Input validation, no playback attempt.
        let mut attempt = player::Snapshot::default();
        attempt.session_id = uuid::Uuid::new_v4().to_string();
        attempt.timing = crate::playback_diagnostics::PlaybackTiming::started(started_ms);
        attempt.playback_source = player::PlaybackSource::Web;
        crate::playback_diagnostics::Incident::source_failure(&app, &attempt, address.trim(), error);
    })?;
    start(app, public_video_queue(entries), 0, false).await
}

fn public_video_queue(entries: Vec<crate::video_playlist::RemoteEntry>) -> Vec<PlayItem> {
    entries.into_iter().map(|entry| {
        let url = entry.url.to_string();
        PlayItem {
            direct_file: false,
            media: ResolvedMedia {
                schema_version: 1, source_id: "public".into(), account_id: "public".into(),
                file_id: storage::identity(&url), url, headers: Default::default(), expires_at: None,
            },
            title: entry.title,
            subtitles: Vec::new(),
            tracks: None,
            server_resume: None,
            subtitle_discovery: None,
        }
    }).collect()
}

#[tauri::command]
pub async fn player_open_saved_web_playlist(app: tauri::AppHandle, entries: Vec<RemoteQueueEntry>) -> Result<(), AppError> {
    if entries.is_empty() || entries.len() > 500 {
        return Err(AppError::new("QUEUE_INVALID", "播放列表无效或超过500项", false));
    }
    let entries = entries.into_iter()
        .map(|entry| {
            let url = crate::video_playlist::remote_url(&entry.file_id)?;
            if entry.title.len() > 2048 || !entry.subtitles.is_empty() {
                return Err(AppError::new("QUEUE_INVALID", "播放列表条目无效", false));
            }
            Ok(crate::video_playlist::RemoteEntry { url, title: entry.title })
        })
        .collect::<Result<Vec<_>, AppError>>()?;
    start(app, public_video_queue(entries), 0, false).await
}
#[tauri::command]
pub async fn player_open_remote(
    app: tauri::AppHandle,
    mut media: ResolvedMedia,
    title: String,
    mut subtitles: Vec<Subtitle>,
) -> Result<(), AppError> {
    if subtitles.len() > 128 || title.len() > 2048 {
        return Err(AppError::new("REMOTE_MEDIA", "远程播放条目超出限制", false));
    }
    app.state::<Backend>().prepared_media.hydrate(&mut media)?;
    if !media.url.starts_with("https://") && !media.url.starts_with("http://") {
        return Err(AppError::new(
            "REMOTE_URL",
            "Only HTTP(S) remote media is supported",
            false,
        ));
    }
    app.state::<Backend>().accounts.media_headers(&mut media)?;
    for subtitle in &mut subtitles {
        validate_subtitle_identity(&media, &subtitle.media)?;
        app.state::<Backend>()
            .prepared_media
            .hydrate(&mut subtitle.media)?;
        let url = url::Url::parse(&subtitle.media.url)
            .map_err(|_| AppError::new("SUBTITLE_URL", "字幕地址无效", false))?;
        if !matches!(url.scheme(), "http" | "https")
            || !url.username().is_empty()
            || url.password().is_some()
        {
            return Err(AppError::new(
                "SUBTITLE_URL",
                "远程字幕仅支持HTTP(S)地址",
                false,
            ));
        }
        app.state::<Backend>()
            .accounts
            .media_headers(&mut subtitle.media)?;
    }
    start(
        app,
        vec![PlayItem {
            direct_file: false,
            media,
            title,
            subtitles,
            tracks: None,
            server_resume: None,
            subtitle_discovery: None,
        }],
        0,
        false,
    )
    .await
}
fn validate_subtitle_identity(
    media: &ResolvedMedia,
    subtitle: &ResolvedMedia,
) -> Result<(), AppError> {
    if subtitle.account_id != media.account_id || subtitle.source_id != media.source_id {
        return Err(AppError::new(
            "SUBTITLE_IDENTITY",
            "字幕与播放来源账号不匹配",
            false,
        ));
    }
    Ok(())
}
#[tauri::command]
pub fn player_show_main(app: tauri::AppHandle) {
    crate::show_main(&app);
}
#[derive(serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RemoteQueueEntry {
    file_id: String,
    title: String,
    #[serde(default)]
    subtitles: Vec<RemoteSubtitleEntry>,
    #[serde(skip_serializing_if = "Option::is_none")]
    subtitle_discovery: Option<player::SubtitleDiscovery>,
}
#[derive(serde::Deserialize, serde::Serialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct RemoteSubtitleEntry{file_id:String,title:String}
impl RemoteSubtitleEntry {
    fn valid(&self) -> bool {
        !self.file_id.is_empty() && self.file_id.len() <= 4096 && !self.title.contains('\0')
            && self.title.len() <= 2048 && !self.file_id.contains('\0')
    }
}

pub(crate) async fn discover_media_subtitles(
    app: &tauri::AppHandle,
    queue_id: String,
    media: ResolvedMedia,
    hint: player::SubtitleDiscovery,
) -> Vec<Subtitle> {
    let state = app.state::<Backend>();
    let request_id = uuid::Uuid::new_v4().to_string();
    struct Registration<'a> {
        pending: &'a SubtitleRequests,
        id: &'a str,
    }
    impl Drop for Registration<'_> {
        fn drop(&mut self) {
            self.pending.lock().unwrap().remove(self.id);
        }
    }

    let (sender, receive) = tokio::sync::oneshot::channel();
    state.subtitle_requests.lock().unwrap().insert(request_id.clone(), sender);
    let _registration = Registration { pending: &state.subtitle_requests, id: &request_id };
    if app.emit_to("main", "media:subtitle-request", serde_json::json!({
        "requestId": request_id, "queueId": queue_id,
        "accountId": media.account_id, "fileId": media.file_id,
        "hint": hint
    })).is_err() {
        return Vec::new();
    }
    let Ok(Ok(entries)) = tokio::time::timeout(std::time::Duration::from_secs(35), receive).await else {
        return Vec::new();
    };
    entries.into_iter().take(32).filter(RemoteSubtitleEntry::valid).map(|entry| Subtitle {
        title: entry.title,
        media: ResolvedMedia {
            schema_version: 1,
            source_id: media.source_id.clone(),
            account_id: media.account_id.clone(),
            file_id: entry.file_id,
            url: "boxplayer-queue:".into(),
            headers: Default::default(),
            expires_at: None,
        },
    }).collect()
}

#[tauri::command]
pub fn media_subtitles_complete(
    window: tauri::WebviewWindow,
    state: State<'_, Backend>,
    request_id: String,
    subtitles: Vec<RemoteSubtitleEntry>,
) {
    if window.label() != "main" {
        return;
    }
    let sender = state.subtitle_requests.lock().unwrap().remove(&request_id);
    if let Some(sender) = sender {
        let _ = sender.send(subtitles);
    }
}

#[tauri::command]
pub async fn player_open_source_queue(
    app: tauri::AppHandle,
    account_id: String,
    entries: Vec<RemoteQueueEntry>,
    index: usize,
) -> Result<(), AppError> {
    if entries.is_empty() || entries.len() > 1000 || index >= entries.len() {
        return Err(AppError::new(
            "QUEUE_INVALID",
            "播放列表无效或超过1000项",
            false,
        ));
    }
    let backend = app.state::<Backend>();
    let account = backend.accounts.list()?.into_iter()
        .find(|account| account.id == account_id && account.provider_id != "boxplayer")
        .ok_or_else(|| AppError::new("ACCOUNT_MISSING", "来源账号不存在", false))?;
    let direct_file = !matches!(account.provider_id.as_str(), "jellyfin" | "emby" | "plex");
    let mut queue = Vec::with_capacity(entries.len());
    for entry in entries {
        if entry.file_id.is_empty() || entry.file_id.len() > 4096 || entry.title.len() > 2048 {
            return Err(AppError::new("QUEUE_INVALID", "播放列表条目无效", false));
        }
        queue.push(PlayItem {
            direct_file,
            media: ResolvedMedia {
                schema_version: 1,
                source_id: account_id.clone(),
                account_id: account_id.clone(),
                file_id: entry.file_id,
                url: "boxplayer-queue:".into(),
                headers: Default::default(),
                expires_at: None,
            },
            title: entry.title,
            tracks: None,
            server_resume: None,
            subtitle_discovery: entry.subtitle_discovery.filter(|hint| direct_file && hint.valid()),
            subtitles: {
                if entry.subtitles.len()>32||entry.subtitles.iter().any(|s|s.file_id.is_empty()||s.file_id.len()>4096||s.title.len()>2048){return Err(AppError::new("SUBTITLE_INVALID","同目录字幕列表无效",false))}
                entry.subtitles.into_iter().map(|subtitle|Subtitle{title:subtitle.title,media:ResolvedMedia{schema_version:1,source_id:account_id.clone(),account_id:account_id.clone(),file_id:subtitle.file_id,url:"boxplayer-queue:".into(),headers:Default::default(),expires_at:None}}).collect()
            },
        });
    }
    drop(backend);
    start(app, queue, index, false).await
}
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CatalogQueueEntry {
    source_id: String,
    file_id: String,
    title: String,
    local: bool,
    tracks: Option<player::StreamSelection>,
    #[serde(default)] subtitles: Vec<RemoteSubtitleEntry>,
    subtitle_discovery: Option<player::SubtitleDiscovery>,
    server_resume: Option<player::ServerResume>,
}
fn build_catalog_queue(
    library: &Library,
    accounts: &[crate::accounts::Account],
    entries: Vec<CatalogQueueEntry>,
    index: usize,
) -> Result<(Vec<PlayItem>, usize), AppError> {
    if entries.is_empty() || entries.len() > 1000 || index >= entries.len() {
        return Err(AppError::new("QUEUE_INVALID", "播放列表无效或超过1000项", false));
    }
    let mut queue = Vec::with_capacity(entries.len());
    let mut adjusted_index = None;
    for (entry_idx, entry) in entries.into_iter().enumerate() {
        let is_target = entry_idx == index;
        if entry.file_id.is_empty() || entry.file_id.len() > 4096 || entry.title.len() > 2048 {
            return Err(AppError::new("QUEUE_INVALID", "播放列表条目无效", false));
        }
        let mut item = if entry.local {
            let resolved = match library.resolve(&entry.source_id, &entry.file_id) {
                Ok(path) => path,
                Err(err) if !is_target && matches!(err.code, "VIDEO_MISSING" | "SOURCE_MISSING" | "VIDEO_PERMISSION") => continue,
                Err(err) => return Err(err),
            };
            match local_item(&resolved, &entry.source_id) {
                Ok(item) => item,
                Err(err) if !is_target && matches!(err.code, "VIDEO_MISSING" | "VIDEO_EMPTY" | "VIDEO_PERMISSION" | "VIDEO_UNSUPPORTED") => continue,
                Err(err) => return Err(err),
            }
        } else {
            let account = match accounts.iter().find(|account| account.id == entry.source_id && account.provider_id != "boxplayer") {
                Some(account) => account,
                None if !is_target => continue,
                None => return Err(AppError::new("ACCOUNT_MISSING", "来源账号不存在", false)),
            };
            let server_resume = entry.server_resume.filter(|_| matches!(account.provider_id.as_str(), "plex" | "emby" | "jellyfin"));
            if entry.subtitles.len() > 32 || entry.subtitles.iter().any(|sub| {
                sub.file_id.is_empty() || sub.file_id.len() > 4096 || sub.title.len() > 2048
            }) {
                return Err(AppError::new("SUBTITLE_INVALID", "字幕列表无效", false));
            }
            let queued_media = |file_id: String| ResolvedMedia {
                schema_version: 1,
                source_id: account.id.clone(),
                account_id: account.id.clone(),
                file_id,
                url: "boxplayer-queue:".into(),
                headers: Default::default(),
                expires_at: None,
            };
            let subtitles = entry.subtitles.into_iter().map(|sub| Subtitle {
                title: sub.title,
                media: queued_media(sub.file_id),
            }).collect();
            PlayItem {
                direct_file: false,
                media: queued_media(entry.file_id),
                title: String::new(),
                subtitles,
                tracks: None,
                server_resume,
                subtitle_discovery: entry.subtitle_discovery.filter(|hint| {
                    !matches!(account.provider_id.as_str(), "plex" | "emby" | "jellyfin") && hint.valid()
                }),
            }
        };
        item.title = entry.title;
        item.tracks = entry.tracks;
        if is_target {
            adjusted_index = Some(queue.len());
        }
        queue.push(item);
    }
    let final_index = adjusted_index.ok_or_else(|| AppError::new("QUEUE_INVALID", "播放列表无效或为空", false))?;
    Ok((queue, final_index))
}

#[tauri::command]
pub async fn player_open_catalog_queue(app: tauri::AppHandle, entries: Vec<CatalogQueueEntry>, index: usize, loop_playback: bool) -> Result<(), AppError> {
    if entries.is_empty() || entries.len() > 1000 || index >= entries.len() { return Err(AppError::new("QUEUE_INVALID", "播放列表无效或超过1000项", false)); }
    let (queue, final_index) = {
        let backend = app.state::<Backend>();
        let accounts = backend.accounts.list()?;
        build_catalog_queue(&backend.library, &accounts, entries, index)?
    };
    start(app, queue, final_index, loop_playback).await
}
#[tauri::command]
pub fn player_direct_video_history(state: State<'_, Backend>) -> Result<Vec<crate::storage::DirectVideoResume>, AppError> {
    let accounts = state.accounts.list()?;
    let mut entries = state.library.direct_video_history()?;
    entries.retain(|entry| accounts.iter().any(|account| account.id == entry.source_id));
    Ok(entries)
}

#[tauri::command]
pub fn player_state(state: State<'_, Backend>, known_queue_revision: Option<String>) -> Snapshot {
    state.player.snapshot().without_known_queue(known_queue_revision.as_deref())
}
#[tauri::command]
pub async fn player_control(state: State<'_, Backend>, control: player::Control) -> Result<(), AppError> {
    state.player.control(control).await
}
#[tauri::command]
pub async fn player_close(app: tauri::AppHandle) -> Result<(), AppError> {
    let backend = app.state::<Backend>();
    let _transition = backend.playback_transition.lock().await;
    let player = app.state::<Backend>().player.clone();
    tauri::async_runtime::spawn_blocking(move || player.stop())
        .await
        .map_err(|_| AppError::new("PLAYER_CLOSE", "Unable to close player", true))?;
    if let Some(window) = app.get_webview_window("player") {
        window
            .destroy()
            .map_err(|_| AppError::new("PLAYER_CLOSE", "Unable to destroy player window", true))?;
    }
    Ok(())
}
pub(crate) fn preserve_baidu_file_ids(body: &mut Vec<u8>) {
    fn visit(value: &mut serde_json::Value) {
        match value {
            serde_json::Value::Array(values) => {
                for value in values {
                    visit(value);
                }
            }
            serde_json::Value::Object(values) => {
                for (key, value) in values {
                    if key == "fs_id" && value.is_number() {
                        *value = value.to_string().into();
                    } else {
                        visit(value);
                    }
                }
            }
            _ => {}
        }
    }
    if let Ok(mut value) = serde_json::from_slice::<serde_json::Value>(body) {
        visit(&mut value);
        if let Ok(encoded) = serde_json::to_vec(&value) {
            *body = encoded;
        }
    }
}
pub(crate) fn preserve_cloud189_file_ids(body: &mut Vec<u8>) {
    fn visit(value: &mut serde_json::Value) {
        match value {
            serde_json::Value::Array(values) => {
                for value in values {
                    visit(value);
                }
            }
            serde_json::Value::Object(values) => {
                for (key, value) in values {
                    if [
                        "id",
                        "fileId",
                        "folderId",
                        "familyId",
                        "parentId",
                        "parentFolderId",
                    ]
                    .contains(&key.as_str())
                        && value.is_number()
                    {
                        *value = value.to_string().into();
                    } else {
                        visit(value);
                    }
                }
            }
            _ => {}
        }
    }
    if let Ok(mut value) = serde_json::from_slice::<serde_json::Value>(body) {
        visit(&mut value);
        if let Ok(encoded) = serde_json::to_vec(&value) {
            *body = encoded;
        }
    }
}
fn public_response_url(value: &str) -> String {
    if let Ok(mut url) = url::Url::parse(value) {
        let pairs: Vec<(String, String)> = url
            .query_pairs()
            .filter(|(key, _)| {
                !matches!(
                    key.to_ascii_lowercase().as_str(),
                    "access_token"
                        | "api_key"
                        | "token"
                        | "st"
                        | "code"
                        | "client_secret"
                        | "refresh_token"
                )
            })
            .map(|(k, v)| (k.into_owned(), v.into_owned()))
            .collect();
        url.set_query(None);
        if !pairs.is_empty() {
            url.query_pairs_mut().extend_pairs(pairs);
        }
        return url.into();
    }
    String::new()
}
#[cfg(test)]
mod response_url_tests {
    use super::*;
    #[test]
    fn remote_subtitles_cannot_be_loaded_from_another_account_or_source() {
        let media = ResolvedMedia {
            schema_version: 1,
            account_id: "account-a".into(),
            source_id: "source-a".into(),
            file_id: "video".into(),
            url: "https://server.test/video".into(),
            headers: Default::default(),
            expires_at: None,
        };
        let mut subtitle = media.clone();
        subtitle.file_id = "subtitle".into();
        assert!(validate_subtitle_identity(&media, &subtitle).is_ok());
        subtitle.account_id = "account-b".into();
        assert!(validate_subtitle_identity(&media, &subtitle).is_err());
        subtitle.account_id = media.account_id.clone();
        subtitle.source_id = "source-b".into();
        assert!(validate_subtitle_identity(&media, &subtitle).is_err());
    }
    #[test]
    fn tianyi_space_and_file_ids_reach_javascript_without_precision_loss() {
        let mut body=br#"{"fileListAO":{"fileList":[{"id":9007199254740997,"size":42,"familyId":9007199254740999}]}}"#.to_vec();
        preserve_cloud189_file_ids(&mut body);
        let data: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(data["fileListAO"]["fileList"][0]["id"], "9007199254740997");
        assert_eq!(
            data["fileListAO"]["fileList"][0]["familyId"],
            "9007199254740999"
        );
        assert_eq!(data["fileListAO"]["fileList"][0]["size"], 42);
    }
    #[test]
    fn baidu_large_identifiers_reach_javascript_as_lossless_strings() {
        let mut body=br#"{"errno":0,"list":[{"fs_id":9007199254740997,"size":42},{"fs_id":"9007199254740999"}]}"#.to_vec();
        preserve_baidu_file_ids(&mut body);
        let data: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(data["list"][0]["fs_id"], "9007199254740997");
        assert_eq!(data["list"][0]["size"], 42);
        assert_eq!(data["list"][1]["fs_id"], "9007199254740999");
    }
    #[test]
    fn removes_native_credentials_without_dropping_list_parameters() {
        let url=public_response_url("https://pan.baidu.com/list?Access_Token=synthetic&method=list&access%5Ftoken=duplicate&Client_Secret=hidden&dir=%2FMovie");
        let url = url::Url::parse(&url).unwrap();
        let pairs: std::collections::BTreeMap<_, _> = url.query_pairs().into_owned().collect();
        assert_eq!(pairs.len(), 2);
        assert_eq!(pairs["method"], "list");
        assert_eq!(pairs["dir"], "/Movie");
        assert_eq!(public_response_url("invalid-url"), "");
    }
}
#[tauri::command]
pub async fn http_request(
    state: State<'_, Backend>,
    request: HttpRequest,
    refresh_id: Option<String>,
) -> Result<HttpResponse, AppError> {
    let baidu = request.provider_id == "baidu";
    let cloud189 = request.provider_id == "189";
    let guangya_media = request.provider_id == "guangya"
        && (request.url.contains("get_res_download_url")
            || request.url.contains("get_vod_download_url"));
    let cloud123_media = request.provider_id == "123"
        && (request.url.contains("/file/download_info")
            || request.url.contains("/video/transcode/list"));
    let media_path = url::Url::parse(&request.url)
        .ok()
        .map(|u| u.path().to_string())
        .unwrap_or_default();
    let cancel = media_refresh_token(&state.refresh, refresh_id.as_deref(), &request.account_id)?;
    let mut response = state.request_for_media_refresh(request, cancel).await?;
    if guangya_media || cloud123_media {
        let label = if cloud123_media { "cloud123_media_url" } else { "guangya_media_url" };
        if let Ok(value) = serde_json::from_slice::<serde_json::Value>(&response.body) {
            let code = value["code"]
                .as_i64()
                .or_else(|| value["code"].as_str().and_then(|s| s.parse().ok()));
            if !(200..300).contains(&response.status) || code.is_some_and(|c| c != 0) || value["success"] == false {
                let msg = value["msg"]
                    .as_str()
                    .or_else(|| value["message"].as_str())
                    .unwrap_or("")
                    .chars()
                    .take(120)
                    .collect::<String>();
                log::warn!(
                    "{label}_failed path={} status={} code={:?} msg={}",
                    media_path,
                    response.status,
                    code,
                    crate::agent::middleware::redact_secrets(&msg)
                );
            } else {
                log::info!(
                    "{label}_ok path={} status={} code={:?}",
                    media_path,
                    response.status,
                    code
                );
            }
        } else if !(200..300).contains(&response.status) {
            log::warn!("{label}_failed path={} status={} code=None msg=non-json", media_path, response.status);
        }
    }
    if baidu {
        preserve_baidu_file_ids(&mut response.body);
    }
    if cloud189 {
        preserve_cloud189_file_ids(&mut response.body);
    }
    response.final_url = public_response_url(&response.final_url);
    Ok(response)
}
#[tauri::command]
pub fn http_cancel(state: State<'_, Backend>, request_id: String) -> bool {
    state.gateway.cancel(&request_id)
}
#[tauri::command]
pub fn media_refresh_complete(
    state: State<'_, Backend>,
    request_id: String,
    media: Option<ResolvedMedia>,
    error: Option<String>,
    failure: Option<RefreshFailure>,
) {
    deliver_media_refresh(&state.refresh, &request_id, media, error, failure);
}

#[tauri::command]
pub fn media_refresh_pending(window: tauri::WebviewWindow, state: State<'_, Backend>, request_id: String) -> bool {
    window.label() == "main" && state.refresh.lock().unwrap().contains_key(&request_id)
}

pub(crate) fn current_media_refresh_cancellation() -> Option<CancellationToken> {
    MEDIA_REFRESH_CANCEL.try_with(Clone::clone).ok()
}

#[cfg(test)]
pub(crate) async fn scope_media_refresh_for_test<T>(
    cancel: CancellationToken,
    future: impl std::future::Future<Output = T>,
) -> T {
    MEDIA_REFRESH_CANCEL.scope(cancel, future).await
}

pub(crate) fn media_refresh_cancelled() -> AppError {
    AppError::new("CANCELLED", "Media resolution cancelled", false)
}

fn media_refresh_token(
    pending: &Mutex<HashMap<String, PendingMediaRefresh>>,
    refresh_id: Option<&str>,
    account_id: &str,
) -> Result<Option<CancellationToken>, AppError> {
    let Some(id) = refresh_id else { return Ok(None) };
    pending.lock().unwrap().get(id)
        .filter(|entry| entry.account_id == account_id && !entry.cancel.is_cancelled())
        .map(|entry| Some(entry.cancel.clone()))
        .ok_or_else(media_refresh_cancelled)
}

fn deliver_media_refresh(
    pending: &Mutex<HashMap<String, PendingMediaRefresh>>,
    request_id: &str,
    media: Option<ResolvedMedia>,
    error: Option<String>,
    failure: Option<RefreshFailure>,
) {
    let entry = pending.lock().unwrap().remove(request_id);
    if let Some(entry) = entry {
        entry.cancel.cancel();
        let detail = error
            .map(|value| crate::agent::middleware::redact_secrets(value.trim()))
            .map(|value| value.chars().take(240).collect::<String>())
            .filter(|value| !value.is_empty());
        if media.is_none() {
            if let Some(reason) = detail.as_deref() {
                log::warn!("media_refresh_failed reason={}", reason);
            }
        }
        // The requester owns the timeout and prepares credentials after receiving
        // the reply. Late or duplicate completions can be acknowledged silently.
        let _ = entry.sender.send(media.ok_or_else(|| failure.unwrap_or_default().into_error(detail)));
    }
}

#[cfg(test)]
mod media_refresh_tests {
    use super::*;

    fn request(
        sender: tokio::sync::oneshot::Sender<MediaRefreshResult>,
    ) -> PendingMediaRefresh {
        PendingMediaRefresh { sender, account_id: "test".into(), cancel: CancellationToken::new() }
    }

    #[test]
    fn obsolete_refresh_completions_do_not_affect_the_current_request() {
        let (cancelled, closed) = tokio::sync::oneshot::channel();
        let (current, mut waiting) = tokio::sync::oneshot::channel();
        let pending = Mutex::new(HashMap::from([
            ("cancelled".into(), request(cancelled)),
            ("current".into(), request(current)),
        ]));
        drop(closed);

        let media = |file_id: &str| ResolvedMedia {
            schema_version: 1,
            source_id: "test".into(),
            account_id: "test".into(),
            file_id: file_id.into(),
            url: "https://example.invalid/video".into(),
            headers: Default::default(),
            expires_at: None,
        };
        deliver_media_refresh(&pending, "timed-out", Some(media("old")), None, None);
        deliver_media_refresh(&pending, "cancelled", Some(media("old")), None, None);
        assert!(matches!(
            waiting.try_recv(),
            Err(tokio::sync::oneshot::error::TryRecvError::Empty)
        ));

        deliver_media_refresh(&pending, "current", Some(media("selected")), None, None);
        deliver_media_refresh(&pending, "current", Some(media("duplicate")), None, None);
        assert_eq!(waiting.try_recv().unwrap().unwrap().file_id, "selected");
        assert!(pending.lock().unwrap().is_empty());
    }

    #[test]
    fn refresh_evidence_rejects_arbitrary_codes_and_ignores_display_text() {
        let failure = RefreshFailure { code: Some("private".into()), http_status: Some(200) };
        let error = failure.into_error(Some("HTTP 401".into()));
        assert_eq!(error.code, "PROVIDER_PENDING");
        assert_eq!(error.source_http_status, None);
        let failure = RefreshFailure { code: None, http_status: Some(403) };
        assert_eq!(failure.into_error(None).source_http_status, Some(403));
        let failure = RefreshFailure { code: Some("AUTH_EXPIRED".into()), http_status: None };
        assert_eq!(failure.into_error(None).code, "AUTH_EXPIRED");
    }

    #[test]
    fn baidu_source_http_evidence_survives_refresh_delivery() {
        for (status, body, expected_status) in [
            (401, br#"{"errno":0}"#.as_slice(), Some(401)),
            (403, br#"{"errno":0}"#.as_slice(), Some(403)),
            (429, b"not json".as_slice(), Some(429)),
            (503, b"not json".as_slice(), Some(503)),
            (302, br#"{"errno":403}"#.as_slice(), None),
            (204, b"".as_slice(), None),
            (200, br#"{"errno":403}"#.as_slice(), None),
            (200, br#"{"errno":-6}"#.as_slice(), None),
            (200, b"not json".as_slice(), None),
        ] {
            let provider_error = crate::baidu::decode_metadata_response(status, body).unwrap_err();
            assert_eq!(provider_error.code, "BAIDU");
            assert!(!provider_error.retryable);
            let public = serde_json::to_value(&provider_error).unwrap();
            let observed = public.get("sourceHttpStatus").and_then(serde_json::Value::as_u64);
            assert_eq!(observed, expected_status.map(u64::from));
            // The WebView forwards only numeric 4xx/5xx evidence, not provider errno or text.
            // This is also covered by the Baidu media-refresh frontend fixtures.
            let failure = observed.map(|http_status|
                serde_json::from_value::<RefreshFailure>(serde_json::json!({"httpStatus": http_status})).unwrap());
            let (send, mut waiting) = tokio::sync::oneshot::channel();
            let pending = Mutex::new(HashMap::from([("baidu".to_owned(), request(send))]));
            deliver_media_refresh(&pending, "baidu", None, Some(provider_error.message), failure);
            let error = waiting.try_recv().unwrap().err().unwrap();
            assert_eq!(error.code, "PROVIDER_PENDING");
            assert_eq!(error.source_http_status, expected_status);
            let context = crate::playback_diagnostics::FailureContext::from_resolution(&error, 272);
            assert_eq!(context.http_status, expected_status);
            assert_eq!(context.http_status_source, expected_status.map(|_| "source_api"));
            assert_eq!(context.gateway_error.as_deref(), Some("provider_pending"));
        }
        let success = crate::baidu::decode_metadata_response(200, br#"{"errno":0,"list":[{"fs_id":9007199254740993}]}"#).unwrap();
        assert_eq!(success["list"][0]["fs_id"].as_u64(), Some(9007199254740993));
    }

    #[test]
    fn an_active_resolution_failure_reaches_the_requester() {
        let (send, mut waiting) = tokio::sync::oneshot::channel();
        let pending = Mutex::new(HashMap::from([("active".into(), request(send))]));
        let token = media_refresh_token(&pending, Some("active"), "test").unwrap().unwrap();
        assert!(media_refresh_token(&pending, Some("active"), "another-account").is_err());
        deliver_media_refresh(&pending, "active", None, Some("123 下载地址请求失败（5113）".into()), None);
        let err = waiting.try_recv().unwrap().err().unwrap();
        assert_eq!(err.code, "PROVIDER_PENDING");
        assert_eq!(err.message, "123 下载地址请求失败（5113）");
        assert!(token.is_cancelled());
        assert!(media_refresh_token(&pending, Some("active"), "test").is_err());
        assert!(media_refresh_token(&pending, None, "test").unwrap().is_none());
    }
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MigrationReport {
    pub applied: bool,
    pub source_count: usize,
    pub position_count: usize,
    pub media_count: usize,
    pub backup_id: Option<String>,
    pub preferences: std::collections::BTreeMap<String,String>,
}
#[tauri::command]
pub async fn migration_export(app: tauri::AppHandle, preferences: Option<std::collections::BTreeMap<String,String>>) -> Result<bool, AppError> {
    let snapshot = crate::catalog_migration::export(&app.state::<Backend>().library)?;
    let mut payload=snapshot.payload;payload.preferences=preferences.unwrap_or_default();
    let bundle=crate::catalog_migration::encode(snapshot.source_version,payload)?;
    let cloned = app.clone();
    let file = tauri::async_runtime::spawn_blocking(move || {
        cloned
            .dialog()
            .file()
            .set_file_name("boxplayer-migration.json")
            .add_filter("JSON", &["json"])
            .blocking_save_file()
    })
    .await
    .map_err(|_| AppError::new("DIALOG", "Export dialog failed", true))?;
    let Some(file) = file else { return Ok(false) };
    let path = file
        .into_path()
        .map_err(|_| AppError::new("LOCAL_PATH", "Invalid export path", false))?;
    let bytes = serde_json::to_vec_pretty(&bundle).map_err(|_| {
        AppError::new(
            "MIGRATION_INVALID",
            "Unable to encode migration data",
            false,
        )
    })?;
    use std::io::Write;
    let mut temp = tempfile::NamedTempFile::new_in(path.parent().unwrap_or(Path::new(".")))
        .map_err(AppError::io)?;
    temp.write_all(&bytes).map_err(AppError::io)?;
    temp.as_file().sync_all().map_err(AppError::io)?;
    temp.persist(path).map_err(|e| AppError::io(e.error))?;
    Ok(true)
}
#[tauri::command]
pub async fn migration_inspect(app:tauri::AppHandle)->Result<Option<serde_json::Value>,AppError>{
    let cloned=app.clone();let file=tauri::async_runtime::spawn_blocking(move||cloned.dialog().file().add_filter("JSON",&["json"]).blocking_pick_file()).await.map_err(|_|AppError::new("DIALOG","无法选择迁移文件",true))?;
    let Some(file)=file else{return Ok(None)};let path=file.into_path().map_err(|_|AppError::new("LOCAL_PATH","迁移文件路径无效",false))?;
    if std::fs::metadata(&path).map_err(AppError::io)?.len()>64*1024*1024{return Err(AppError::new("MIGRATION_LIMIT","迁移文件过大",false))}
    let value:serde_json::Value=serde_json::from_slice(&std::fs::read(path).map_err(AppError::io)?).map_err(|_|AppError::new("MIGRATION_INVALID","迁移文件格式无效",false))?;
    if value["schemaVersion"]==2{let bundle:crate::catalog_migration::Bundle=serde_json::from_value(value).map_err(|_|AppError::new("MIGRATION_INVALID","迁移文件格式无效",false))?;crate::catalog_migration::validate(&bundle)?;Ok(Some(serde_json::json!({"schemaVersion":2,"sourceVersion":bundle.source_version,"tables":bundle.tables,"sha256":bundle.sha256})))}
    else{let bundle:MigrationBundle=serde_json::from_value(value).map_err(|_|AppError::new("MIGRATION_INVALID","迁移文件格式无效",false))?;storage::validate_bundle(&bundle)?;Ok(Some(serde_json::json!({"schemaVersion":1,"sourceVersion":bundle.source_version,"tables":{"sources":bundle.source_count,"positions":bundle.position_count},"sha256":bundle.sha256})))}
}

#[tauri::command]
pub async fn migration_import(app: tauri::AppHandle) -> Result<Option<MigrationReport>, AppError> {
    let cloned = app.clone();
    let file = tauri::async_runtime::spawn_blocking(move || {
        cloned
            .dialog()
            .file()
            .add_filter("JSON", &["json"])
            .blocking_pick_file()
    })
    .await
    .map_err(|_| AppError::new("DIALOG", "Import dialog failed", true))?;
    let Some(file) = file else { return Ok(None) };
    let path = file
        .into_path()
        .map_err(|_| AppError::new("LOCAL_PATH", "Invalid import path", false))?;
    if std::fs::metadata(&path).map_err(AppError::io)?.len() > 64 * 1024 * 1024 {
        return Err(AppError::new(
            "MIGRATION_LIMIT",
            "Migration file is too large",
            false,
        ));
    }
    let bytes=std::fs::read(&path).map_err(AppError::io)?;
    let value:serde_json::Value=serde_json::from_slice(&bytes).map_err(|_|AppError::new("MIGRATION_INVALID","迁移文件格式无效",false))?;
    let report=if value["schemaVersion"]==2 {
        let bundle:crate::catalog_migration::Bundle=serde_json::from_value(value).map_err(|_|AppError::new("MIGRATION_INVALID","媒体库迁移文件格式无效",false))?;
        let result=crate::catalog_migration::import(&app.state::<Backend>().library,&bundle)?;
        MigrationReport{applied:result.applied,source_count:result.source_count,position_count:result.position_count,media_count:result.media_count,backup_id:result.backup_id,preferences:result.preferences}
    }else{
        let bundle:MigrationBundle=serde_json::from_value(value).map_err(|_|AppError::new("MIGRATION_INVALID","迁移文件格式无效",false))?;
        let applied=app.state::<Backend>().library.import_bundle(&bundle)?;
        MigrationReport{applied,source_count:bundle.source_count,position_count:bundle.position_count,media_count:0,backup_id:None,preferences:Default::default()}
    };
    let _ = app.emit("library:changed", ());
    let _ = app.emit("catalog:changed", ());
    Ok(Some(report))
}

#[tauri::command]
pub fn accounts_list(state: State<'_, Backend>) -> Result<Vec<crate::accounts::Account>, AppError> {
    state.accounts.list()
}
#[tauri::command]
pub fn account_save(
    state: State<'_, Backend>,
    mut account: crate::accounts::Account,
    mut credentials: crate::accounts::Credentials,
    backup_addresses: Option<String>,
) -> Result<crate::accounts::Account, AppError> {
    if account.provider_id == "webdav" {
        if let Some(input) = backup_addresses {
            let base = url::Url::parse(&account.base_url)
                .map_err(|_| AppError::new("SOURCE_CONNECTION", "WebDAV 地址无效", false))?;
            let addresses = crate::network_share::backup_addresses(&base, &input)?;
            let backups = crate::network_share::webdav_backup_urls(&base, &addresses)?;
            if !credentials.provider_data.is_object() {
                credentials.provider_data = serde_json::json!({});
            }
            credentials.provider_data["shareBackupAddresses"] = serde_json::json!(addresses);
            for backup in backups {
                let origin = backup.origin().ascii_serialization();
                if !account.auth_origins.contains(&origin) {
                    account.auth_origins.push(origin);
                }
            }
        }
    }
    state.accounts.save(account, credentials)
}

fn media_server_login_status_error(status: u16) -> AppError {
    let (code, summary, recovery, retryable) = match status {
        400 => ("LOGIN_BAD_REQUEST", "服务器无法处理登录请求", "请检查服务器类型、地址及登录方式。", false),
        401 => ("LOGIN_AUTH_REQUIRED", "服务器未通过身份验证", "请检查用户名、密码及登录方式。", false),
        403 | 418 | 451 => ("LOGIN_FORBIDDEN", "服务器拒绝登录", "请检查账号访问权限或服务器访问规则，必要时联系服务器管理员。", false),
        404 | 405 => ("LOGIN_ENDPOINT", "服务器登录接口不可用", "请检查服务器地址、端口及反向代理路径。", false),
        429 => ("LOGIN_RATE_LIMITED", "登录请求过于频繁", "请稍后重试。", true),
        500..=599 => ("LOGIN_SERVER_ERROR", "服务器暂时无法处理登录", "请检查服务状态后重试。", true),
        _ => ("LOGIN_FAILED", "服务器登录失败", "请检查服务器状态及连接设置。", false),
    };
    AppError::new(code, format!("{summary}（HTTP {status}）。{recovery}"), retryable)
}

fn media_server_login_response_error(content_type: Option<&str>) -> AppError {
    let is_html = content_type
        .and_then(|value| value.split(';').next())
        .is_some_and(|mime| {
            mime.trim().eq_ignore_ascii_case("text/html")
                || mime.trim().eq_ignore_ascii_case("application/xhtml+xml")
        });
    AppError::new(
        "LOGIN_RESPONSE_INVALID",
        if is_html {
            "服务器登录接口返回了网页而非登录数据。请检查服务器地址及反向代理路径。"
        } else {
            "服务器返回了无效的登录数据。请确认服务器类型及服务状态。"
        },
        false,
    )
}

#[cfg(test)]
mod media_server_login_error_tests {
    use super::*;

    #[test]
    fn login_status_preserves_distinct_recovery_categories() {
        let cases = [
            (400, "LOGIN_BAD_REQUEST", "服务器类型", false),
            (401, "LOGIN_AUTH_REQUIRED", "用户名、密码", false),
            (403, "LOGIN_FORBIDDEN", "账号访问权限", false),
            (418, "LOGIN_FORBIDDEN", "服务器访问规则", false),
            (451, "LOGIN_FORBIDDEN", "服务器管理员", false),
            (404, "LOGIN_ENDPOINT", "反向代理路径", false),
            (405, "LOGIN_ENDPOINT", "服务器地址", false),
            (429, "LOGIN_RATE_LIMITED", "稍后重试", true),
            (503, "LOGIN_SERVER_ERROR", "服务状态", true),
            (408, "LOGIN_FAILED", "连接设置", false),
        ];
        for (status, code, recovery, retryable) in cases {
            let error = media_server_login_status_error(status);
            assert_eq!(error.code, code);
            assert!(error.message.contains(&format!("HTTP {status}")));
            assert!(error.message.contains(recovery));
            assert_eq!(error.retryable, retryable);
            if matches!(status, 403 | 418 | 451) {
                assert!(!error.message.contains("密码"));
            }
        }
    }

    #[test]
    fn html_is_an_endpoint_recovery_not_a_credential_failure() {
        for mime in ["text/html; charset=utf-8", "Application/XHTML+XML"] {
            let error = media_server_login_response_error(Some(mime));
            assert_eq!(error.code, "LOGIN_RESPONSE_INVALID");
            assert!(error.message.contains("网页"));
            assert!(error.message.contains("反向代理路径"));
            assert!(!error.retryable);
        }
        let malformed = media_server_login_response_error(Some("application/json"));
        assert!(!malformed.message.contains("网页"));
        assert_eq!(malformed.code, "LOGIN_RESPONSE_INVALID");
        assert!(!media_server_login_response_error(None).retryable);
    }
}

fn emby_user_agent(provider: &str, raw: Option<&str>) -> Result<Option<String>, AppError> {
    if provider != "emby" { return Ok(None); }
    let value = raw.unwrap_or_default();
    if value.len() > 256 || !value.bytes().all(|b| (32..=126).contains(&b)) {
        return Err(AppError::new("INVALID_USER_AGENT", "User-Agent 仅支持最多 256 个可打印 ASCII 字符", false));
    }
    let value = value.trim();
    Ok((!value.is_empty()).then(|| value.to_owned()))
}

fn set_emby_user_agent(headers: &mut crate::gateway::Headers, value: Option<&str>) {
    headers.retain(|key, _| !key.eq_ignore_ascii_case("user-agent"));
    if let Some(agent) = value {
        headers.insert("User-Agent".into(), agent.to_owned());
    }
}

#[test]
fn emby_agent_validation_and_clear() {
    for input in ["x\r\nX: 1", "x\t", "中文", &"x".repeat(257)] {
        assert!(emby_user_agent("emby", Some(input)).is_err());
    }
    assert_eq!(emby_user_agent("jellyfin", Some("private")).unwrap(), None);
    let mut headers = crate::gateway::Headers::new();
    set_emby_user_agent(&mut headers, emby_user_agent("emby", Some("  Test/1  ")).unwrap().as_deref());
    assert_eq!(headers["User-Agent"], "Test/1");
    set_emby_user_agent(&mut headers, emby_user_agent("emby", Some(" ")).unwrap().as_deref());
    assert!(headers.is_empty());
}

async fn server_login_inner(
    state: &Backend,
    provider_id: String,
    base_url: String,
    name: String,
    username: String,
    password: String,
    otp_code: Option<String>,
    existing_account_id: Option<String>,
    user_agent: Option<String>,
) -> Result<crate::accounts::Account, AppError> {
    if provider_id == "alist" {
        return crate::alist_auth::login(
            &state.accounts,
            &state.gateway,
            base_url,
            name,
            username,
            password,
            otp_code,
        )
        .await;
    }
    if !matches!(provider_id.as_str(), "jellyfin" | "emby") {
        return Err(AppError::new("PROVIDER_INVALID", "不支持此登录方式", false));
    }
    let base = url::Url::parse(&base_url)
        .map_err(|_| AppError::new("URL_INVALID", "服务器地址无效", false))?;
    if !matches!(base.scheme(), "http" | "https")
        || !base.username().is_empty()
        || base.password().is_some()
        || base.query().is_some()
        || base.fragment().is_some()
    {
        return Err(AppError::new(
            "URL_INVALID",
            "服务器地址不能包含凭据或查询参数",
            false,
        ));
    }
    let device_id = uuid::Uuid::new_v4().to_string();
    let authorization = crate::accounts::mediabrowser_authorization(&device_id, None);
    let auth_name = if provider_id == "emby" {
        "X-Emby-Authorization"
    } else {
        "Authorization"
    };
    let agent = emby_user_agent(&provider_id, user_agent.as_deref())?;
    let mut login_headers = crate::gateway::Headers::from([
        ("Content-Type".into(), "application/json".into()),
        (auth_name.into(), authorization),
    ]);
    set_emby_user_agent(&mut login_headers, agent.as_deref());
    let login_url = format!("{}/Users/AuthenticateByName", base_url.trim_end_matches('/'));
    let response = state
        .gateway
        .request(HttpRequest {
            request_id: uuid::Uuid::new_v4().to_string(),
            provider_id: provider_id.clone(),
            account_id: String::new(),
            method: "POST".into(),
            url: login_url.clone(),
            headers: login_headers,
            body: Some(
                serde_json::to_vec(&serde_json::json!({"Username":username,"Pw":password}))
                    .unwrap(),
            ),
            timeout_ms: Some(30000),
            proxy: None,
        })
        .await?;
    if response.status != 200 {
        let mut error = media_server_login_status_error(response.status);
        if provider_id == "emby" && matches!(response.status, 403 | 418 | 451) {
            error.message.push_str(" 若服务器限制 User-Agent，请在高级设置中填写管理员允许的值。");
        }
        return Err(error);
    }
    let data: serde_json::Value = match serde_json::from_slice(&response.body) {
        Ok(value) => value,
        Err(_) => {
            if let Some(reporter) = state.gateway.network_diagnostics() {
                let summary = crate::network_diagnostics::summarize_json_failure(&response.body);
                reporter.record(crate::network_diagnostics::NetworkFailureInput {
                    service: provider_id.clone(),
                    method: "POST".into(),
                    url: Some(login_url.clone()),
                    operation: Some("AuthenticateUserByName".into()),
                    configured_user_agent_class: agent.as_ref().map(|_| "custom".into()),
                    status_code: Some(response.status),
                    content_type: response.headers.get("content-type").cloned(),
                    body_bytes: Some(response.body.len()),
                    server_header: crate::network_diagnostics::extract_server_header(&response.headers),
                    decoding_kind: Some(summary.decoding_kind.into()),
                    coding_path: Some("$".into()),
                    expected_type: Some("AuthenticationResult".into()),
                    actual_type: Some(summary.actual_type),
                    response_top_keys: summary.response_top_keys,
                    failed_node_shape: summary.failed_node_shape,
                    decoding_hint: summary.decoding_hint,
                    ..Default::default()
                });
            }
            return Err(media_server_login_response_error(
                response.headers.get("content-type").map(String::as_str),
            ));
        }
    };
    let report_missing = |path: &str, expected: &str| {
        if let Some(reporter) = state.gateway.network_diagnostics() {
            let summary = crate::network_diagnostics::summarize_json_failure(&response.body);
            reporter.record(crate::network_diagnostics::NetworkFailureInput {
                service: provider_id.clone(),
                method: "POST".into(),
                url: Some(login_url.clone()),
                operation: Some("AuthenticateUserByName".into()),
                configured_user_agent_class: agent.as_ref().map(|_| "custom".into()),
                status_code: Some(response.status),
                content_type: response.headers.get("content-type").cloned(),
                body_bytes: Some(response.body.len()),
                server_header: crate::network_diagnostics::extract_server_header(&response.headers),
                decoding_kind: Some("key_not_found".into()),
                coding_path: Some(path.into()),
                expected_type: Some(expected.into()),
                actual_type: Some("missing".into()),
                response_top_keys: summary.response_top_keys,
                failed_node_shape: summary.failed_node_shape,
                ..Default::default()
            });
        }
    };
    let token = data["AccessToken"]
        .as_str()
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            report_missing("AccessToken", "String");
            AppError::new("LOGIN_FAILED", "服务器未返回访问令牌", false)
        })?;
    let user_id = data["User"]["Id"]
        .as_str()
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            report_missing("User.Id", "String");
            AppError::new("LOGIN_FAILED", "服务器未返回用户标识", false)
        })?
        .to_owned();
    let account=crate::accounts::Account{id:existing_account_id.clone().unwrap_or_default(),provider_id:provider_id.clone(),name,base_url,user_id,device_id:device_id.clone(),auth_origins:vec![base.origin().ascii_serialization()]};
    let mut headers = crate::accounts::media_server_auth_headers(&provider_id, &device_id, token);
    set_emby_user_agent(&mut headers, agent.as_deref());
    let credentials=crate::accounts::Credentials{provider_data:serde_json::json!({"username":username}),headers,..Default::default()};
    if existing_account_id.is_some(){state.accounts.save(account,credentials)}else{state.accounts.save_login(account,credentials)}

}

pub(crate) struct AuthJob<'a> {
    backend: &'a Backend,
    id: String,
    pub(crate) cancel: tokio_util::sync::CancellationToken,
}
impl<'a> AuthJob<'a> {
    pub(crate) fn start(backend: &'a Backend, id: String) -> Result<Self, AppError> {
        let mut jobs = backend.auth_jobs.lock().unwrap();
        if id.len() > 100 || id.is_empty() || jobs.len() >= 8 || jobs.contains_key(&id) {
            return Err(AppError::new(
                "LOGIN_BUSY",
                "登录请求无效或已有过多登录任务",
                false,
            ));
        }
        let cancel = tokio_util::sync::CancellationToken::new();
        jobs.insert(id.clone(), cancel.clone());
        Ok(Self {
            backend,
            id,
            cancel,
        })
    }
}
impl Drop for AuthJob<'_> {
    fn drop(&mut self) {
        self.backend.auth_jobs.lock().unwrap().remove(&self.id);
    }
}
#[tauri::command]
pub fn auth_cancel(state: State<'_, Backend>, request_id: String) -> bool {
    if let Some(cancel) = state.auth_jobs.lock().unwrap().get(&request_id) {
        cancel.cancel();
        true
    } else {
        false
    }
}
#[tauri::command]
pub async fn oauth_login(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    state: State<'_, Backend>,
    request_id: String,
    provider_id: String,
    client_id: String,
    client_secret: Option<String>,
    name: String,
    callback_port: u16,
) -> Result<crate::accounts::Account, AppError> {
    let job = AuthJob::start(&state, request_id.clone())?;
    tokio::select! {biased; _=job.cancel.cancelled()=>Err(AppError::new("LOGIN_CANCELLED","登录已取消",false)), result=crate::oauth::login(&app,&state.accounts,&state.gateway,provider_id,client_id,client_secret,name,callback_port,window.label(),&request_id,job.cancel.clone())=>result}
}
#[tauri::command]
pub fn oauth_reopen(app: tauri::AppHandle, window: tauri::WebviewWindow, request_id: String) -> Result<(), AppError> {
    crate::oauth::reopen_browser(&app, window.label(), &request_id)
}
#[tauri::command]
pub async fn plex_login(app:tauri::AppHandle,state:State<'_,Backend>,request_id:String)->Result<crate::plex_auth::Discovery,AppError>{
 let job=AuthJob::start(&state,request_id)?;
 tokio::select!{result=crate::plex_auth::login(&app,&state)=>result,_=job.cancel.cancelled()=>Err(AppError::new("LOGIN_CANCELLED","登录已取消",false))}
}
#[tauri::command]
pub async fn plex_save_resources(state:State<'_,Backend>,session_id:String,selected:Vec<String>,name:String)->Result<crate::plex_auth::SavedResources,AppError>{crate::plex_auth::save(&state,session_id,selected,name).await}
#[tauri::command]
pub fn plex_cancel_resources(state:State<'_,Backend>,session_id:String){crate::plex_auth::cancel(&state,&session_id)}

#[tauri::command]
pub async fn server_login(
    state: State<'_, Backend>,
    request_id: String,
    provider_id: String,
    base_url: String,
    name: String,
    username: String,
    password: String,
    otp_code: Option<String>,
    user_agent: Option<String>,
) -> Result<crate::accounts::Account, AppError> {
    let job = AuthJob::start(&state, request_id)?;
    tokio::select! {result=server_login_inner(&state,provider_id,base_url,name,username,password,otp_code,None,user_agent)=>result,_=job.cancel.cancelled()=>Err(AppError::new("LOGIN_CANCELLED","登录已取消",false))}
}

impl Backend {
    async fn request_for_media_refresh(
        &self, request: HttpRequest, cancel: Option<CancellationToken>,
    ) -> Result<HttpResponse, AppError> {
        let response = self.request(request);
        match cancel {
            Some(cancel) => MEDIA_REFRESH_CANCEL.scope(cancel, response).await,
            None => response.await,
        }
    }

    pub(crate) async fn run_media_resolution<T>(
        &self,
        refresh_id: Option<&str>,
        account_id: &str,
        resolve: impl std::future::Future<Output = Result<T, AppError>>,
    ) -> Result<T, AppError> {
        match media_refresh_token(&self.refresh, refresh_id, account_id)? {
            Some(cancel) => cancel.run_until_cancelled(resolve).await.ok_or_else(media_refresh_cancelled)?,
            None => resolve.await,
        }
    }

    pub async fn request(&self,request:HttpRequest)->Result<HttpResponse,AppError>{self.request_controlled(request,None).await}
    pub(crate) async fn request_controlled(
        &self,
        request: HttpRequest,
        flow: Option<crate::transfer::upload::UploadFlow>,
    ) -> Result<HttpResponse, AppError> {
        Self::provider_request(&self.accounts, &self.gateway, &self.token_refresh, request, flow).await
    }

    async fn provider_request(
        accounts: &crate::accounts::Accounts,
        gateway: &Arc<Gateway>,
        token_refresh: &tokio::sync::Mutex<()>,
        request: HttpRequest,
        flow: Option<crate::transfer::upload::UploadFlow>,
    ) -> Result<HttpResponse, AppError> {
        let parent = current_media_refresh_cancellation();
        let active = gateway.start_child_request(&request, parent.as_ref())?;
        active.check_cancelled()?;
        let result =
            Self::send_provider_request(accounts, gateway, token_refresh, request, flow, &active)
                .await;
        active.check_cancelled()?;
        result
    }

    async fn send_provider_request(
        accounts: &crate::accounts::Accounts,
        gateway: &Arc<Gateway>,
        token_refresh: &tokio::sync::Mutex<()>,
        request: HttpRequest,
        flow: Option<crate::transfer::upload::UploadFlow>,
        active: &crate::gateway::ActiveRequest<'_>,
    ) -> Result<HttpResponse, AppError> {
        crate::aliyun_web::with_required_session(
            request,
            |account_id| async move {
                let _lock = wait_for_provider_credentials(token_refresh, active).await?;
                crate::aliyun_web::ensure_session(accounts, gateway, &account_id, false).await?;
                active.check_cancelled()
            },
            |request| Self::send_provider_request_after_session(accounts, gateway, token_refresh, request, flow, active),
        ).await
    }

    async fn send_provider_request_after_session(
        accounts: &crate::accounts::Accounts,
        gateway: &Arc<Gateway>,
        token_refresh: &tokio::sync::Mutex<()>,
        mut request: HttpRequest,
        flow: Option<crate::transfer::upload::UploadFlow>,
        active: &crate::gateway::ActiveRequest<'_>,
    ) -> Result<HttpResponse, AppError> {
        if let Err(error) = accounts.authorize(&mut request) {
            if error.code != "AUTH_EXPIRED" {
                return Err(error);
            }
            let _lock = wait_for_provider_credentials(token_refresh, active).await?;
            // Another concurrent request may already have refreshed this account.
            if accounts.authorize(&mut request).is_err() {
                refresh_provider_credentials(accounts, gateway, &request).await?;
                active.check_cancelled()?;
                accounts.authorize(&mut request)?;
            }
        }
        if request.provider_id == "quark" && !request.account_id.is_empty() {
            let credentials = accounts.credentials(&request.account_id)?;
            gateway
                .cookies
                .ensure(&request.account_id, credentials.cookie_store.as_deref())?;
        }
        crate::cloud139::sign_request(&mut request)?;
        if let Err(error) = crate::cloud189::sign_request(accounts, &mut request) {
            if error.code != "AUTH_EXPIRED" {
                return Err(error);
            }
            let _lock = wait_for_provider_credentials(token_refresh, active).await?;
            if crate::cloud189::sign_request(accounts, &mut request).is_err() {
                refresh_provider_credentials(accounts, gateway, &request).await?;
                active.check_cancelled()?;
                accounts.authorize(&mut request)?;
                crate::cloud189::sign_request(accounts, &mut request)?;
            }
        }
        let mut response = active.send(request.clone(), flow.clone()).await?;
        if request.provider_id == "aliyun"
            && !request.account_id.is_empty()
            && !crate::alipan::paired_open_request(&request)
            && crate::aliyun_web::needs_session(&response)
        {
            let _lock = wait_for_provider_credentials(token_refresh, active).await?;
            crate::aliyun_web::ensure_session(
                accounts,
                gateway,
                &request.account_id,
                true,
            )
            .await?;
            active.check_cancelled()?;
            accounts.authorize(&mut request)?;
            response = active.send(request.clone(), flow.clone()).await?;
        }
        if request.provider_id == "quark" && !request.account_id.is_empty() {
            // Persist any Set-Cookie already accepted by the HTTP client.
            let _lock = token_refresh.lock().await;
            if let Some(account) = accounts
                .list()?
                .into_iter()
                .find(|a| a.id == request.account_id)
            {
                let mut credentials = accounts.credentials(&account.id)?;
                let snapshot = gateway.cookies.snapshot(&account.id)?;
                if credentials.cookie_store.as_deref() != Some(snapshot.as_str()) {
                    credentials.cookie_store = Some(snapshot);
                    accounts.save(account, credentials)?;
                }
            }
        }
        active.check_cancelled()?;
        if !crate::oauth::needs_refresh(&request.provider_id, &response)
            || request.account_id.is_empty()
            || {
                let credentials = accounts.credentials(&request.account_id)?;
                credentials.oauth.is_none()
                    && !(credentials.refresh_token.is_some()
                        && (matches!(request.provider_id.as_str(), "guangya" | "pikpak" | "189")
                            || crate::oauth::default_oauth_secret(&request.provider_id).is_some()))
            }
        {
            return Ok(response);
        }
        let _lock = wait_for_provider_credentials(token_refresh, active).await?;
        let mut latest = request.clone();
        let must_refresh = match accounts.authorize(&mut latest) {
            Ok(()) => {
                if request.provider_id == "189" {
                    crate::cloud189::same_session(accounts, &request)?
                } else {
                    latest.headers == request.headers && latest.url == request.url
                }
            }
            Err(error) if error.code == "AUTH_EXPIRED" => true,
            Err(error) => return Err(error),
        };
        if must_refresh {
            refresh_provider_credentials(accounts, gateway, &request).await?;
            active.check_cancelled()?;
            if request.provider_id == "aliyun" && !crate::alipan::paired_open_request(&request) {
                crate::aliyun_web::ensure_session(
                    accounts,
                    gateway,
                    &request.account_id,
                    false,
                )
                .await?;
            }

            accounts.authorize(&mut latest)?;
        }
        // Retry once only; all calls retain the original provider/account/request identity.
        crate::cloud189::sign_request(accounts, &mut latest)?;
        active.send(latest, flow).await
    }
}

async fn wait_for_provider_credentials<'a>(
    refresh: &'a tokio::sync::Mutex<()>,
    active: &crate::gateway::ActiveRequest<'_>,
) -> Result<tokio::sync::MutexGuard<'a, ()>, AppError> {
    tokio::select! {
        biased;
        error = active.cancelled() => Err(error),
        lock = refresh.lock() => Ok(lock),
    }
}

async fn refresh_provider_credentials(
    accounts: &crate::accounts::Accounts,
    gateway: &Arc<Gateway>,
    request: &HttpRequest,
) -> Result<(), AppError> {
    // An exchange can rotate a remote token before its replacement is saved locally.
    if crate::alipan::paired_open_request(request) {
        crate::alipan::refresh_paired(accounts, gateway, &request.account_id).await
    } else {
        crate::oauth::refresh(accounts, gateway, &request.account_id).await
    }
}

#[cfg(test)]
mod provider_request_tests {
    use super::*;
    use crate::accounts::{tests::MemoryVault, Account, Accounts, Credentials};

    #[tokio::test]
    async fn provider_request_cancels_while_waiting_to_refresh() {
        let dir = tempfile::tempdir().unwrap();
        let accounts = Accounts::with_vault(dir.path(), Box::<MemoryVault>::default()).unwrap();
        let origin = "http://127.0.0.1:1";
        let account = accounts.save(
            Account {
                id: String::new(),
                provider_id: "alist".into(),
                name: "fixture".into(),
                base_url: origin.into(),
                user_id: "fixture".into(),
                device_id: String::new(),
                auth_origins: vec![origin.into()],
            },
            Credentials { expires_at: Some(0), ..Default::default() },
        ).unwrap();
        let gateway = Gateway::new(Arc::new(|media| Box::pin(async move { Ok(media) }))).unwrap();
        let refresh = tokio::sync::Mutex::new(());
        let held_refresh = refresh.lock().await;
        let request = HttpRequest {
            request_id: "old-search".into(),
            provider_id: account.provider_id,
            account_id: account.id,
            method: "GET".into(),
            url: format!("{origin}/search"),
            headers: Default::default(),
            body: None,
            timeout_ms: Some(1000),
            proxy: None,
        };

        let old = Backend::provider_request(&accounts, &gateway, &refresh, request.clone(), None);
        tokio::pin!(old);
        assert!(futures_util::poll!(&mut old).is_pending());
        assert!(gateway.cancel(&request.request_id), "the waiting request must be registered");
        let duplicate =
            Backend::provider_request(&accounts, &gateway, &refresh, request.clone(), None).await;
        assert_eq!(duplicate.err().unwrap().code, "REQUEST_DUPLICATE");
        let result = tokio::time::timeout(std::time::Duration::from_secs(1), old).await.unwrap();
        assert_eq!(result.err().unwrap().code, "CANCELLED");
        assert!(!gateway.cancel(&request.request_id));

        let revoked = Backend::provider_request(&accounts, &gateway, &refresh, request.clone(), None);
        tokio::pin!(revoked);
        assert!(futures_util::poll!(&mut revoked).is_pending());
        gateway.revoke_account(&request.account_id).await;
        let result = tokio::time::timeout(std::time::Duration::from_secs(1), revoked).await.unwrap();
        assert_eq!(result.err().unwrap().code, "CANCELLED");
        assert!(!gateway.cancel(&request.request_id));
        drop(held_refresh);
    }

    #[derive(Default)]
    struct ObservedVault {
        inner: MemoryVault,
        reads: std::sync::atomic::AtomicUsize,
        response_checked: tokio::sync::Notify,
    }

    impl crate::accounts::Vault for Arc<ObservedVault> {
        fn get(&self, id: &str) -> Result<String, AppError> {
            if self.reads.fetch_add(1, std::sync::atomic::Ordering::Relaxed) == 1 {
                self.response_checked.notify_one();
            }
            self.inner.get(id)
        }

        fn put(&self, id: &str, value: &str) -> Result<(), AppError> {
            self.inner.put(id, value)
        }

        fn remove(&self, id: &str) -> Result<(), AppError> {
            self.inner.remove(id)
        }
    }

    #[tokio::test]
    async fn provider_request_cancels_before_retry_and_next_query_succeeds() {
        use axum::{http::StatusCode, routing::get, Router};
        use std::{sync::atomic::{AtomicUsize, Ordering}, time::Duration};

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let old_hits = Arc::new(AtomicUsize::new(0));
        let hits = old_hits.clone();
        let server = tokio::spawn(async move {
            let app = Router::new()
                .route("/old", get(move || async move {
                    hits.fetch_add(1, Ordering::Relaxed);
                    StatusCode::UNAUTHORIZED
                }))
                .route("/latest", get(|| async { "latest" }));
            axum::serve(listener, app).await.unwrap();
        });
        let dir = tempfile::tempdir().unwrap();
        let vault = Arc::new(ObservedVault::default());
        let accounts = Accounts::with_vault(dir.path(), Box::new(vault.clone())).unwrap();
        let account = accounts.save(
            Account {
                id: String::new(),
                provider_id: "alist".into(),
                name: "fixture".into(),
                base_url: origin.clone(),
                user_id: "fixture".into(),
                device_id: String::new(),
                auth_origins: vec![origin.clone()],
            },
            Credentials {
                oauth: Some(Default::default()),
                ..Default::default()
            },
        ).unwrap();
        let gateway = Gateway::new(Arc::new(|media| Box::pin(async move { Ok(media) }))).unwrap();
        let refresh = tokio::sync::Mutex::new(());
        let held_refresh = refresh.lock().await;
        let mut request = HttpRequest {
            request_id: "old-query".into(),
            provider_id: account.provider_id,
            account_id: account.id,
            method: "GET".into(),
            url: format!("{origin}/old"),
            headers: Default::default(),
            body: None,
            timeout_ms: Some(3000),
            proxy: None,
        };
        let old = Backend::provider_request(&accounts, &gateway, &refresh, request.clone(), None);
        tokio::pin!(old);
        tokio::select! {
            _ = &mut old => panic!("the old request should be waiting to retry"),
            signal = tokio::time::timeout(Duration::from_secs(5), vault.response_checked.notified()) => {
                signal.expect("the 401 response should reach the credential check");
            }
        }
        assert!(gateway.cancel(&request.request_id));
        let result = tokio::time::timeout(Duration::from_secs(1), old).await.unwrap();
        assert_eq!(result.err().unwrap().code, "CANCELLED");
        assert!(!gateway.cancel(&request.request_id));

        request.request_id = "latest-query".into();
        request.url = format!("{origin}/latest");
        let latest = Backend::provider_request(&accounts, &gateway, &refresh, request, None)
            .await
            .unwrap();
        assert_eq!(latest.body, b"latest");
        assert_eq!(old_hits.load(Ordering::Relaxed), 1);
        drop(held_refresh);
        server.abort();
    }
}

#[tauri::command]
pub async fn drive115_begin(
    state: State<'_, Backend>,
    client_id: String,
    client_secret: Option<String>,
    name: String,
) -> Result<crate::drive115::QrCode, AppError> {
    state
        .drive115_sessions
        .begin(&state, client_id, client_secret, name)
        .await
}
#[tauri::command]
pub async fn drive115_poll(
    state: State<'_, Backend>,
    session_id: String,
) -> Result<crate::drive115::QrStatus, AppError> {
    state.drive115_sessions.poll(&state, &session_id).await
}
#[tauri::command]
pub fn drive115_cancel(state: State<'_, Backend>, session_id: String) -> bool {
    state.drive115_sessions.cancel(&session_id)
}
#[tauri::command]
pub async fn pikpak_download_url(state:State<'_,Backend>,account_id:String,file_id:String)->Result<ResolvedMedia,AppError>{
    crate::pikpak::download_url(&state,&account_id,&file_id).await
}

#[tauri::command]
pub async fn resolve_protected_media(
    state: State<'_, Backend>,
    account_id: String,
    file_id: String,
    refresh_id: Option<String>,
) -> Result<ResolvedMedia, AppError> {
    let cancel = media_refresh_token(&state.refresh, refresh_id.as_deref(), &account_id)?;
    let resolve = resolve_protected_media_inner(&state, &account_id, &file_id);
    // Provider requests inherit cancellation. Allow an already-started
    // credential rotation to finish saving credentials before returning.
    match cancel {
        Some(cancel) => MEDIA_REFRESH_CANCEL.scope(cancel, resolve).await,
        None => resolve.await,
    }
}

async fn resolve_protected_media_inner(
    state: &Backend,
    account_id: &str,
    file_id: &str,
) -> Result<ResolvedMedia, AppError> {
    let provider = state
        .accounts
        .list()?
        .into_iter()
        .find(|a| a.id == account_id)
        .map(|a| a.provider_id)
        .ok_or_else(|| AppError::new("ACCOUNT_MISSING", "账号不存在", false))?;
    match provider.as_str() {
        "115" => crate::drive115::resolve(state, account_id, file_id).await,
        "quark" => crate::quark::resolve(state, account_id, file_id).await,
        "baidu" => crate::baidu::resolve(state, account_id, file_id).await,
        "pikpak" => crate::pikpak::resolve(state, account_id, file_id).await,
        _ => Err(AppError::new(
            "PROVIDER_INVALID",
            "不支持此来源取链方式",
            false,
        )),
    }
}

#[tauri::command]
pub async fn account_remove(app: tauri::AppHandle, account_id: String) -> Result<(), AppError> {
    let backend = app.state::<Backend>();
    backend.transfers.cancel_account(&account_id).await?;
    if backend.player.snapshot().source_id == account_id {
        player_close(app.clone()).await?;
    }
    backend.speed_tests.cancel_account(&account_id);
    backend.network_shares.revoke(&account_id);
    backend.prepared_media.revoke_account(&account_id);
    backend.gateway.revoke_account(&account_id).await;
    let media_revision=crate::media_store::remove_source(&backend.library,&account_id)?;
    backend.accounts.remove(&account_id)?;
    let _ = app.emit("boxplayer:account-changed", ());
    let _=app.emit("media-library:changed",media_revision);
    app.state::<crate::artwork_cache::ArtworkCache>().remove_account(&account_id);
    let catalog = crate::catalog::remove_source(&backend.library, &account_id)?;
    let _ = app.emit("catalog:changed", catalog.revision);
    let _ = app.emit("library:changed", ());
    Ok(())
}

#[tauri::command]
pub async fn quark_begin(
    state: State<'_, Backend>,
    name: String,
) -> Result<crate::quark::QrCode, AppError> {
    state.quark_sessions.begin(&state, name).await
}
#[tauri::command]
pub async fn quark_poll(
    app: tauri::AppHandle,
    state: State<'_, Backend>,
    session_id: String,
) -> Result<crate::quark::QrStatus, AppError> {
    let status = state.quark_sessions.poll(&state, &session_id).await?;
    if status.account.is_some() {
        let _ = app.emit("library:changed", ());
    }
    Ok(status)
}
#[tauri::command]
pub fn quark_cancel(state: State<'_, Backend>, session_id: String) -> bool {
    state.quark_sessions.cancel(&state, &session_id)
}

#[tauri::command]
pub async fn alipan_begin(
    state: State<'_, Backend>,
    name: String,
) -> Result<crate::alipan::QrCode, AppError> {
    state.alipan_sessions.begin(&state.gateway, name).await
}
#[tauri::command]
pub async fn aliyun_begin(app:tauri::AppHandle,state:State<'_,Backend>,request_id:String,name:String)->Result<crate::alipan::QrCode,AppError>{
 let job=AuthJob::start(&state,request_id)?;
 tokio::select!{result=async{let web=crate::aliyun_web::prepare_login(&app,&state.gateway,name).await?;state.alipan_sessions.begin_with_web(&state.gateway,web).await}=>result,_=job.cancel.cancelled()=>Err(AppError::new("LOGIN_CANCELLED","登录已取消",false))}
}
#[tauri::command]
pub async fn alipan_renew(state:State<'_,Backend>,session_id:String)->Result<crate::alipan::QrCode,AppError>{state.alipan_sessions.renew(&state.gateway,&session_id).await}
#[tauri::command]
pub async fn alipan_poll(
    state: State<'_, Backend>,
    session_id: String,
) -> Result<crate::alipan::QrStatus, AppError> {
    state.alipan_sessions.poll(&state, &session_id).await
}
#[tauri::command]
pub fn alipan_cancel(state: State<'_, Backend>, session_id: String) -> bool {
    state.alipan_sessions.cancel(&session_id)
}

#[tauri::command]
pub async fn aliyun_login(
    app: tauri::AppHandle,
    state: State<'_, Backend>,
    request_id: String,
    name: String,
) -> Result<crate::accounts::Account, AppError> {
    let job = AuthJob::start(&state, request_id)?;
    tokio::select! {result=crate::aliyun_web::login(&app,&state.accounts,&state.gateway,name)=>result,_=job.cancel.cancelled()=>Err(AppError::new("LOGIN_CANCELLED","登录已取消",false))}
}

#[tauri::command]
pub async fn guangya_sms(
    state: State<'_, Backend>,
    request_id: String,
    phone_number: String,
    name: String,
) -> Result<crate::guangya::Sms, AppError> {
    let job = AuthJob::start(&state, request_id)?;
    tokio::select! {result=state.guangya_sessions.begin(&state.gateway,phone_number,name)=>result,_=job.cancel.cancelled()=>Err(AppError::new("LOGIN_CANCELLED","登录已取消",false))}
}
#[tauri::command]
pub async fn guangya_login(
    state: State<'_, Backend>,
    request_id: String,
    session_id: String,
    code: String,
) -> Result<crate::accounts::Account, AppError> {
    let job = AuthJob::start(&state, request_id)?;
    tokio::select! {result=state.guangya_sessions.submit(&state.accounts,&state.gateway,&session_id,code)=>result,_=job.cancel.cancelled()=>Err(AppError::new("LOGIN_CANCELLED","登录已取消",false))}
}
#[tauri::command]
pub fn guangya_cancel(state: State<'_, Backend>, session_id: String) -> bool {
    state.guangya_sessions.cancel(&session_id)
}

#[tauri::command]
pub async fn pikpak_login(
    state: State<'_, Backend>,
    request_id: String,
    name: String,
    username: String,
    password: String,
) -> Result<crate::accounts::Account, AppError> {
    let job = AuthJob::start(&state, request_id)?;
    tokio::select! {result=crate::pikpak::login(&state.accounts,&state.gateway,name,username,password)=>result,_=job.cancel.cancelled()=>Err(AppError::new("LOGIN_CANCELLED","登录已取消",false))}
}

#[tauri::command]
pub async fn cloud139_web_login(
    app: tauri::AppHandle,
    state: State<'_, Backend>,
    request_id: String,
    name: String,
) -> Result<crate::accounts::Account, AppError> {
    let job = AuthJob::start(&state, request_id)?;
    tokio::select! {
        biased;
        _ = job.cancel.cancelled() => Err(AppError::new("LOGIN_CANCELLED", "登录已取消", false)),
        result = crate::cloud139_web::login(&app, &state.accounts, &state.gateway, name) => result,
    }
}

#[tauri::command]
pub async fn cloud189_begin(
    state: State<'_, Backend>,
    request_id: String,
    name: String,
) -> Result<crate::cloud189::QrCode, AppError> {
    let job = AuthJob::start(&state, request_id)?;
    tokio::select! {result=state.cloud189_sessions.begin(&state.gateway,name)=>result,_=job.cancel.cancelled()=>Err(AppError::new("LOGIN_CANCELLED","登录已取消",false))}
}
#[tauri::command]
pub async fn cloud189_poll(
    state: State<'_, Backend>,
    session_id: String,
) -> Result<crate::cloud189::QrStatus, AppError> {
    state.cloud189_sessions.poll(&state, &session_id).await
}
#[tauri::command]
pub fn cloud189_cancel(state: State<'_, Backend>, session_id: String) -> bool {
    state.cloud189_sessions.cancel(&session_id)
}

#[tauri::command]
pub async fn server_resolve(
    state: State<'_, Backend>,
    account_id: String,
    item_id: String,
    profile: serde_json::Value,
    max_bitrate: Option<u64>,
    direct_only: bool,
    auto_bitrate: bool,
    preferred_source_id: Option<String>,
    refresh_id: Option<String>,
) -> Result<crate::server_playback::Resolution, AppError> {
    let resolve = crate::server_playback::resolve_selected(
        &state.accounts,
        &state.gateway,
        &state.prepared_media,
        &account_id,
        &item_id,
        profile,
        max_bitrate,
        direct_only,
        auto_bitrate,
        preferred_source_id.as_deref(),
    );
    state.run_media_resolution(refresh_id.as_deref(), &account_id, resolve).await
}
#[tauri::command]
pub async fn server_bitrate_test(
    state: State<'_, Backend>,
    account_id: String,
    request_id: String,
) -> Result<crate::server_playback::BitrateResult, AppError> {
    let job = AuthJob::start(&state, request_id.clone())?;
    tokio::select! {result=crate::server_playback::bitrate(&state.accounts,&state.gateway,&account_id,request_id)=>result,_=job.cancel.cancelled()=>Err(AppError::new("CANCELLED","测试已停止",false))}
}

#[tauri::command]
pub async fn server_speed_start(
    state: State<'_, Backend>,
    request_id: String,
    account_id: String,
    item_id: String,
) -> Result<crate::speed_test::Snapshot, AppError> {
    let job = AuthJob::start(&state, request_id)?;
    let start = async {
        let mut media = crate::server_playback::file_media(
            &state.accounts,
            &state.gateway,
            &state.prepared_media,
            &account_id,
            &item_id,
        )
        .await?;
        let _transition = state.playback_transition.lock().await;
        state.accounts.media_headers(&mut media)?;
        state
            .speed_tests
            .start(state.gateway.clone(), media, job.cancel.clone())
            .await
    };
    tokio::select! {result=start=>result,_=job.cancel.cancelled()=>Err(AppError::new("CANCELLED","测试已停止",false))}
}
#[tauri::command]
pub fn server_speed_state(
    state: State<'_, Backend>,
    test_id: String,
) -> Result<crate::speed_test::Snapshot, AppError> {
    state.speed_tests.state(&test_id)
}
#[tauri::command]
pub fn server_speed_cancel(
    state: State<'_, Backend>,
    test_id: String,
) -> Result<crate::speed_test::Snapshot, AppError> {
    state.speed_tests.cancel(&test_id)
}

#[tauri::command]
pub async fn boxplayer_begin(
    state: State<'_, Backend>,
    request_id: String,
) -> Result<crate::boxplayer_account::DeviceLogin, AppError> {
    let job = AuthJob::start(&state, request_id)?;
    state
        .boxplayer_sessions
        .begin(&state.gateway, job.cancel.clone())
        .await
}
#[tauri::command]
pub async fn boxplayer_poll(
    app: tauri::AppHandle,
    state: State<'_, Backend>,
    session_id: String,
) -> Result<crate::boxplayer_account::LoginStatus, AppError> {
    let status = state
        .boxplayer_sessions
        .poll(&state.gateway, &state.accounts, &session_id)
        .await?;
    if status.account.is_some() {
        let _ = app.emit("boxplayer:account-changed", ());
    }
    Ok(status)
}
#[tauri::command]
pub fn boxplayer_cancel(state: State<'_, Backend>, session_id: String) -> bool {
    state.boxplayer_sessions.cancel(&session_id)
}
#[tauri::command]
pub fn boxplayer_browser(
    app: tauri::AppHandle,
    state: State<'_, Backend>,
    session_id: String,
) -> Result<(), AppError> {
    use tauri_plugin_opener::OpenerExt;
    let url = state.boxplayer_sessions.browser_url(&session_id)?;
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|_| AppError::new("LOGIN_BROWSER", "无法打开账号登录网页", true))
}
#[tauri::command]
pub async fn boxplayer_subscription(
    state: State<'_, Backend>,
    account_id: String,
) -> Result<crate::boxplayer_account::Subscription, AppError> {
    let _refresh = state.token_refresh.lock().await;
    crate::boxplayer_account::subscription(&state.gateway, &state.accounts, &account_id).await
}

#[tauri::command]
pub async fn auto_sign_date(
    state: State<'_, Backend>,
    account_id: String,
    completed: bool,
) -> Result<bool, AppError> {
    let _lock = state.token_refresh.lock().await;
    let today = chrono::Local::now().format("%Y-%m-%d").to_string();
    state.accounts.sign_date(&account_id, &today, completed)
}

#[tauri::command]
pub async fn catalog_load(
    state: State<'_, Backend>,
    known_revision: Option<u64>,
) -> Result<Option<crate::catalog::Catalog>, AppError> {
    let library = state.library.clone();
    tauri::async_runtime::spawn_blocking(move || crate::catalog::load_snapshot(&library, known_revision))
        .await
        .map_err(|_| AppError::new("CATALOG_STORAGE", "媒体库读取线程失败", true))?
}
fn ensure_catalog_scan_window(window:&tauri::WebviewWindow)->Result<(),AppError>{
    if window.label()!="main" { return Err(AppError::new("CATALOG_SCAN_WINDOW", "仅主窗口允许管理扫描提交",false)); }
    Ok(())
}
fn safe_scrape_text(raw: &str, max_chars: usize) -> String {
    let clean = crate::agent::middleware::redact_secrets(raw)
        .replace(['\r', '\n', '\t'], " ");
    clean.trim().chars().take(max_chars).collect()
}

#[tauri::command]
pub fn catalog_scrape_log(level: Option<String>, message: String) {
    let clean = safe_scrape_text(&message, 512);
    if clean.is_empty() {
        return;
    }
    if matches!(level.as_deref(), Some("warn")) {
        log::warn!(target: "video_scrape", "[VideoScrape] {}", clean);
    } else {
        log::info!(target: "video_scrape", "[VideoScrape] {}", clean);
    }
}

#[tauri::command]
pub async fn catalog_scan_begin(window:tauri::WebviewWindow,app:tauri::AppHandle,source_id:String,expected_account:Option<crate::accounts::Account>)->Result<String,AppError>{
    ensure_catalog_scan_window(&window)?;
    let log_source = safe_scrape_text(&source_id, 64);
    let result = tauri::async_runtime::spawn_blocking(move||{
        let state=app.state::<Backend>();
        state.catalog_scans.begin(&state.library,&state.accounts,&source_id,expected_account)
    }).await.map_err(|_|AppError::new("CATALOG_SCAN_WORKER","扫描注册线程失败",true))?;
    match &result {
        Ok(_) => log::info!(target: "video_scrape", "[VideoScrape] native_scan_begin sourceId={}", log_source),
        Err(err) => log::warn!(target: "video_scrape", "[VideoScrape] native_scan_begin sourceId={} errorCode={}", log_source, safe_scrape_text(&err.code, 64)),
    }
    result
}
#[tauri::command]
pub async fn catalog_scan_cancel(window:tauri::WebviewWindow,app:tauri::AppHandle,token:String)->Result<crate::catalog::ScanCancelReceipt,AppError>{
    ensure_catalog_scan_window(&window)?;
    let result = tauri::async_runtime::spawn_blocking(move||app.state::<Backend>().catalog_scans.cancel(&token))
        .await.map_err(|_|AppError::new("CATALOG_SCAN_WORKER","扫描取消线程失败",true))?;
    if let Err(ref err) = result {
        log::warn!(target: "video_scrape", "[VideoScrape] native_scan_cancel errorCode={}", safe_scrape_text(&err.code, 64));
    }
    result
}
#[tauri::command]
pub async fn catalog_scan_commit(window:tauri::WebviewWindow,app:tauri::AppHandle,token:String,expected_revision:u64,catalog:crate::catalog::Catalog,complete:bool)->Result<crate::catalog::Catalog,AppError>{
    ensure_catalog_scan_window(&window)?;
    let started = std::time::Instant::now();
    let item_count = catalog.items.len();
    let worker=app.clone();
    let saved_res=tauri::async_runtime::spawn_blocking(move||{
        let state=worker.state::<Backend>();
        // Existing-source preflight stays OUTSIDE Accounts::with_current to avoid recursive locking.
        validate_catalog_sources(&state,&catalog)?;
        state.catalog_scans.save(&state.library,&state.accounts,&token,expected_revision,catalog,complete)
    }).await.map_err(|_|AppError::new("CATALOG_SCAN_WORKER","扫描提交线程失败",true))?;
    match saved_res {
        Ok(saved) => {
            log::info!(target: "video_scrape", "[VideoScrape] native_scan_commit complete={} revision={} items={} elapsedMs={}", complete, saved.revision, item_count, started.elapsed().as_millis());
            let _=app.emit("catalog:changed",saved.revision);
            Ok(saved)
        }
        Err(err) => {
            log::warn!(target: "video_scrape", "[VideoScrape] native_scan_commit complete={} items={} errorCode={} elapsedMs={}", complete, item_count, safe_scrape_text(&err.code, 64), started.elapsed().as_millis());
            Err(err)
        }
    }
}
fn validate_catalog_sources(state:&Backend,catalog:&crate::catalog::Catalog)->Result<(),AppError>{
    let previous=crate::catalog::load(&state.library)?;
    let previous_ids:std::collections::HashSet<&str>=previous.items.iter().filter_map(|item|item["id"].as_str()).collect();
    let source_ids:std::collections::HashSet<String>=state.library.sources()?.into_iter().map(|source|source.id).chain(state.accounts.list()?.into_iter().map(|account|account.id)).collect();
    for item in &catalog.items{if !previous_ids.contains(item["id"].as_str().unwrap_or(""))&&!item["sourceId"].as_str().is_some_and(|source|source_ids.contains(source)){return Err(AppError::new("CATALOG_SOURCE_REMOVED","扫描来源已移除，未写入失效结果",false));}}
    Ok(())
}
#[tauri::command]
pub async fn catalog_scan_commit_batch(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    token: String,
    expected_revision: u64,
    items: Vec<serde_json::Value>,
) -> Result<crate::catalog::ScanBatchCommitReceipt, AppError> {
    ensure_catalog_scan_window(&window)?;
    let started = std::time::Instant::now();
    let batch_count = items.len();
    let worker = app.clone();
    let receipt_res = tauri::async_runtime::spawn_blocking(move || {
        let state = worker.state::<Backend>();
        // Collect known source IDs OUTSIDE Accounts::with_current to avoid recursive locking.
        let allowed_source_ids: std::collections::HashSet<String> = state
            .library
            .sources()?
            .into_iter()
            .map(|source| source.id)
            .chain(state.accounts.list()?.into_iter().map(|account| account.id))
            .collect();
        state.catalog_scans.save_batch(
            &state.library,
            &state.accounts,
            &token,
            expected_revision,
            items,
            &allowed_source_ids,
        )
    })
    .await
    .map_err(|_| AppError::new("CATALOG_SCAN_WORKER", "扫描提交线程失败", true))?;
    match receipt_res {
        Ok(receipt) => {
            log::info!(
                target: "video_scrape",
                "[VideoScrape] native_scan_commit_batch revision={} batch={} elapsedMs={}",
                receipt.revision,
                batch_count,
                started.elapsed().as_millis()
            );
            let _ = app.emit("catalog:changed", receipt.revision);
            Ok(receipt)
        }
        Err(err) => {
            log::warn!(
                target: "video_scrape",
                "[VideoScrape] native_scan_commit_batch batch={} errorCode={} elapsedMs={}",
                batch_count,
                safe_scrape_text(&err.code, 64),
                started.elapsed().as_millis()
            );
            Err(err)
        }
    }
}
#[tauri::command]
pub async fn catalog_save(
    app: tauri::AppHandle,
    expected_revision: u64,
    catalog: crate::catalog::Catalog,
) -> Result<crate::catalog::Catalog, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Backend>();
        validate_catalog_sources(&state, &catalog)?;
        let saved = crate::catalog::save(&state.library, expected_revision, catalog)?;
        let _ = app.emit("catalog:changed", saved.revision);
        Ok(saved)
    })
    .await
    .map_err(|_| AppError::new("CATALOG_STORAGE", "媒体库保存线程失败", true))?
}

#[tauri::command]
pub async fn catalog_metadata(
    app: tauri::AppHandle,
    state: State<'_, Backend>,
    kind: String,
    query: String,
    year: Option<String>,
    tmdb_id: Option<String>,
    page: Option<u16>,
    season: Option<u16>,
    language: Option<String>,
    fingerprint_namespace: Option<String>,
    fingerprint: Option<String>,
    file_size: Option<u64>,
    file_name: Option<String>,
) -> Result<serde_json::Value, AppError> {
    let credits_path;
    let path = match kind.as_str() {
        "person" | "person-movie-credits" | "person-tv-credits" => {
            let id = tmdb_id.as_deref().and_then(|id| id.parse::<u64>().ok()).filter(|id| *id > 0)
                .ok_or_else(|| AppError::new("METADATA_QUERY", "人物或作品 ID 无效", false))?;
            if kind == "person" {
                "person"
            } else {
                let media = if kind == "person-movie-credits" { "movie" } else { "tv" };
                credits_path = format!("proxy/{media}/{id}/credits");
                &credits_path
            }
        }
        "movie" => "movie",
        "tv" if season.is_some() && tmdb_id.is_some() => "tv/id",
        "tv" => "tv",
        "search" => "search",
        "daily-movies" => "proxy/trending/movie/day",
        "daily-tv" => "proxy/trending/tv/day",
        _ => return Err(AppError::new("METADATA_QUERY", "不支持的元数据查询", false)),
    };
    if season.is_some_and(|v| v > 500)
        || page.is_some_and(|v| !(1..=5).contains(&v))
        || query.len() > 1024
        || year.as_ref().is_some_and(|v| v.len() > 4)
        || tmdb_id.as_ref().is_some_and(|v| v.len() > 20 || !v.bytes().all(|c| c.is_ascii_digit()))
        || fingerprint_namespace.as_ref().is_some_and(|v| v.len() > 64)
        || fingerprint.as_ref().is_some_and(|v| v.len() > 512)
        || file_name.as_ref().is_some_and(|v| v.len() > 1024)
    {
        return Err(AppError::new("METADATA_QUERY", "元数据参数无效", false));
    }
    let metadata_language = catalog_metadata_language::current(&app, language.as_deref())?;
    let mut url = url::Url::parse(&format!("https://api.boxplayer.cc/api/tmdb/{path}")).unwrap();
    {
        let mut params = url.query_pairs_mut();
        params.append_pair("language", &metadata_language);
        if let Some(page) = page {
            params.append_pair("page", &page.to_string());
        }
        if let Some(id) = tmdb_id.as_deref() {
            match kind.as_str() {
                "person" => { params.append_pair("person_id", id); }
                "person-movie-credits" | "person-tv-credits" => {}
                _ => { params.append_pair(if season.is_some() && kind == "tv" { "id" } else { "tmdbId" }, id); }
            }
        } else if !query.is_empty() {
            params.append_pair(if kind == "search" { "query" } else { "title" }, &query);
        }
        if let Some(season) = season.filter(|_| kind == "tv") {
            params.append_pair("season", &season.to_string());
        }
        if let Some(year_val) = year.as_deref() {
            params.append_pair("year", year_val);
        }
        if let (Some(ns), Some(fp), Some(size)) = (
            fingerprint_namespace.as_deref().map(str::trim).filter(|s| !s.is_empty()),
            fingerprint.as_deref().map(str::trim).filter(|s| !s.is_empty()),
            file_size.filter(|s| *s > 0),
        ) {
            params.append_pair("fingerprintNamespace", ns);
            params.append_pair("fingerprint", fp);
            params.append_pair("fileSize", &size.to_string());
        }
        if let Some(name) = file_name.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            params.append_pair("fileName", name);
        }
        if kind == "movie" {
            params.append_pair("append_to_response", "release_dates,external_ids");
        }
        if kind == "tv" {
            params.append_pair("append_to_response", "content_ratings,external_ids");
        }
    }
    let url_string: String = url.into();
    let has_fp = fingerprint_namespace.as_deref().is_some_and(|v| !v.trim().is_empty())
        && fingerprint.as_deref().is_some_and(|v| !v.trim().is_empty())
        && file_size.is_some_and(|v| v > 0);
    let safe_title = safe_scrape_text(&query, 80);
    let by_id = tmdb_id.is_some();
    for attempt in 0..2 {
        let req_started = std::time::Instant::now();
        log::info!(
            target: "video_scrape",
            "[VideoScrape] tmdb_request kind={} byId={} title={} year={} season={} lang={} hasFp={} attempt={}",
            kind,
            by_id,
            if by_id { String::new() } else { safe_title.clone() },
            year.as_deref().unwrap_or(""),
            season.map(|v| v.to_string()).unwrap_or_default(),
            metadata_language,
            has_fp,
            attempt + 1
        );
        let response = state
            .gateway
            .request(HttpRequest {
                request_id: uuid::Uuid::new_v4().to_string(),
                provider_id: "catalog".into(),
                account_id: String::new(),
                method: "GET".into(),
                url: url_string.clone(),
                headers: Default::default(),
                body: None,
                timeout_ms: Some(45000),
                proxy: None,
            })
            .await
            .map_err(|err| {
                log::warn!(
                    target: "video_scrape",
                    "[VideoScrape] tmdb_error kind={} attempt={} retryable={} errorCode={} elapsedMs={}",
                    kind,
                    attempt + 1,
                    err.retryable,
                    safe_scrape_text(&err.code, 64),
                    req_started.elapsed().as_millis()
                );
                err
            })?;
        if response.status == 200 {
            let mut parsed: serde_json::Value = serde_json::from_slice(&response.body).map_err(|_| {
                log::warn!(
                    target: "video_scrape",
                    "[VideoScrape] tmdb_error kind={} attempt={} status=200 errorCode=METADATA_RESPONSE elapsedMs={}",
                    kind,
                    attempt + 1,
                    req_started.elapsed().as_millis()
                );
                AppError::new("METADATA_RESPONSE", "元数据响应无效", false)
            })?;
            let api_code = parsed.get("code").and_then(|v| v.as_i64()).unwrap_or(0);
            let data = parsed.get("data").unwrap_or(&parsed);
            let inner = data.get("tv").unwrap_or(data);
            let matched_id = inner.get("id").and_then(|v| v.as_i64()).unwrap_or(0);
            log::info!(
                target: "video_scrape",
                "[VideoScrape] tmdb_response kind={} status=200 apiCode={} matched={} tmdbId={} elapsedMs={}",
                kind,
                api_code,
                matched_id > 0,
                if matched_id > 0 { matched_id.to_string() } else { String::new() },
                req_started.elapsed().as_millis()
            );
            if api_code == 0 && matched_id > 0 && matches!(kind.as_str(), "movie" | "tv")
                && catalog_metadata_language::prefers_original_poster(&app) {
                catalog_metadata_language::apply_original_poster(&state.gateway, &kind, &mut parsed).await;
            }
            return Ok(parsed);
        }
        if response.status == 404 {
            log::info!(
                target: "video_scrape",
                "[VideoScrape] tmdb_response kind={} status=404 apiCode=404 matched=false elapsedMs={}",
                kind,
                req_started.elapsed().as_millis()
            );
            return Ok(serde_json::json!({ "code": 404, "data": null }));
        }
        let will_retry = attempt == 0 && matches!(response.status, 429 | 502 | 503 | 504);
        let delay_ms = if will_retry {
            response
                .headers
                .iter()
                .find(|(k, _)| k.eq_ignore_ascii_case("retry-after"))
                .and_then(|(_, v)| v.trim().parse::<u64>().ok())
                .map(|secs| secs.clamp(1, 5) * 1000)
                .unwrap_or(500)
        } else {
            0
        };
        log::warn!(
            target: "video_scrape",
            "[VideoScrape] tmdb_error kind={} attempt={} status={} retryable={} retryDelayMs={} elapsedMs={}",
            kind,
            attempt + 1,
            response.status,
            will_retry,
            delay_ms,
            req_started.elapsed().as_millis()
        );
        if will_retry {
            tokio::time::sleep(std::time::Duration::from_millis(delay_ms)).await;
            continue;
        }
        return Err(AppError::new("METADATA_HTTP", "元数据服务暂不可用，请稍后重试", true));
    }
    Err(AppError::new("METADATA_HTTP", "元数据服务暂不可用，请稍后重试", true))
}

#[tauri::command]
pub async fn source_download(app:tauri::AppHandle,account_id:String,file_id:String,name:String,preferred_source_id:Option<String>)->Result<bool,AppError>{
 if file_id.is_empty()||file_id.len()>4096||name.len()>2048{return Err(AppError::new("DOWNLOAD_INVALID","下载参数无效",false))}
 let safe_name=Path::new(&name).file_name().and_then(|name|name.to_str()).filter(|name|!name.is_empty()).unwrap_or("video.mp4").to_string();
 let cloned=app.clone();let file=tauri::async_runtime::spawn_blocking(move||cloned.dialog().file().set_file_name(safe_name).blocking_save_file()).await.map_err(|_|AppError::new("DIALOG","无法打开下载保存窗口",true))?;
 let Some(file)=file else{return Ok(false)};let path=file.into_path().map_err(|_|AppError::new("LOCAL_PATH","保存路径无效",false))?;
 let backend=app.state::<Backend>();if !backend.accounts.list()?.iter().any(|account|account.id==account_id&&account.provider_id!="boxplayer"){return Err(AppError::new("ACCOUNT_MISSING","来源账号不存在",false))}
 let account=backend.accounts.list()?.into_iter().find(|a|a.id==account_id).ok_or_else(||AppError::new("ACCOUNT_MISSING","来源账号不存在",false))?;
 let media=if matches!(account.provider_id.as_str(),"plex"|"jellyfin"|"emby"){crate::server_playback::file_media_selected(&backend.accounts,&backend.gateway,&backend.prepared_media,&account_id,&file_id,preferred_source_id.as_deref()).await?}else{backend.gateway.resolve_queue_item(ResolvedMedia{schema_version:1,source_id:account_id.clone(),account_id,file_id,url:"boxplayer-queue:".into(),headers:Default::default(),expires_at:None}).await?};
 queue_media_download(&backend,media,&path,preferred_source_id).await?;Ok(true)
}
async fn queue_media_download(backend:&Backend,media:ResolvedMedia,path:&Path,preferred_source_id:Option<String>)->Result<(),AppError>{
 let proxy=backend.gateway.register(media.clone()).await?;
 let probe=async{let client=reqwest::Client::builder().no_proxy().redirect(reqwest::redirect::Policy::none()).build().map_err(|_|AppError::new("DOWNLOAD_CLIENT","无法创建下载连接",true))?;let response=client.get(&proxy).header("range","bytes=0-0").send().await.map_err(|_|AppError::new("DOWNLOAD_HTTP","下载连接失败",true))?;
 if !response.status().is_success(){return Err(AppError::new("DOWNLOAD_HTTP","下载请求失败",true))}if response.headers().get("content-type").and_then(|value|value.to_str().ok()).is_some_and(|value|value.contains("mpegurl")){return Err(AppError::new("DOWNLOAD_HLS","此来源只提供分段播放流，无法作为单文件下载",false))}
 let size=if response.status().as_u16()==206{response.headers().get("content-range").and_then(|value|value.to_str().ok()).and_then(|value|value.rsplit_once('/')).and_then(|(_,total)|total.parse::<u64>().ok())}else{response.content_length()};size.ok_or_else(||AppError::new("TRANSFER_LENGTH","来源未提供文件长度，未创建不完整任务",true))}.await;
 backend.gateway.revoke(&proxy).await;let size=probe?;
 let account=backend.accounts.list()?.into_iter().find(|account|account.id==media.account_id).ok_or_else(||AppError::new("ACCOUNT_MISSING","下载来源已移除",false))?;
 let mut task=backend.transfers.downloads.enqueue(&media.account_id,&media.source_id,&media.file_id,path,size,None)?;task.preferred_source_id=preferred_source_id;task.account_identity=Some(crate::transfer::account_identity(&account)?);backend.transfers.downloads.save(&task)?;backend.transfers.kick().await
}

#[tauri::command]
pub async fn account_update_metadata(app:tauri::AppHandle,state:State<'_,Backend>,account_id:String,name:String,base_url:Option<String>)->Result<crate::accounts::Account,AppError>{
 let mut account=state.accounts.list()?.into_iter().find(|account|account.id==account_id).ok_or_else(||AppError::new("ACCOUNT_MISSING","来源账号不存在",false))?;
 let name=name.trim();if name.is_empty()||name.len()>512{return Err(AppError::new("SOURCE_NAME","来源名称无效",false))}account.name=name.to_owned();let previous_base=account.base_url.clone();
 if let Some(base)=base_url{let url=url::Url::parse(&base).map_err(|_|AppError::new("SOURCE_ENDPOINT","线路地址无效",false))?;
  if !matches!(url.scheme(),"http"|"https")||!url.username().is_empty()||url.password().is_some()||url.query().is_some()||url.fragment().is_some()||!account.auth_origins.contains(&url.origin().ascii_serialization()){return Err(AppError::new("SOURCE_ENDPOINT","新线路需先登录授权该服务器地址",false))}
  account.base_url=base.trim_end_matches('/').to_owned();
 }
 let credentials=state.accounts.credentials(&account_id)?;let saved=state.accounts.save(account,credentials)?;
 if saved.base_url!=previous_base{state.gateway.revoke_account(&account_id).await;}let _=app.emit("library:changed",());Ok(saved)
}

#[derive(serde::Deserialize)]
pub struct HomeArtworkDimensions {
    pub width: u32,
    pub height: u32,
}

fn home_artwork_rendition(
    provider_id: &str,
    original: &url::Url,
    box_size: HomeArtworkDimensions,
) -> Option<String> {
    if !matches!(provider_id, "jellyfin" | "emby")
        || box_size.width == 0 || box_size.height == 0 || box_size.height > 1920
    {
        return None;
    }
    let mut segments = original.path_segments()?.rev();
    let image_type = segments.next()?;
    if segments.next()? != "Images" || segments.next()?.is_empty() || segments.next()? != "Items" {
        return None;
    }
    let ceiling = match image_type {
        "Primary" => 400,
        "Thumb" => 1200,
        "Backdrop" => 1920,
        _ => return None,
    };
    if box_size.width >= ceiling || original.fragment().is_some() {
        return None;
    }
    let mut params = original.query_pairs();
    let (size_key, size_value) = params.next()?;
    let (version_key, _) = params.next()?;
    if size_key != "maxWidth" || size_value.parse::<u32>().ok() != Some(ceiling)
        || version_key != "tag" || params.next().is_some()
    {
        return None;
    }
    let mut sized = original.clone();
    sized.query_pairs_mut()
        .append_pair("fillWidth", &box_size.width.to_string())
        .append_pair("fillHeight", &box_size.height.to_string());
    Some(sized.into())
}

#[cfg(test)]
mod home_artwork_rendition_tests {
    use super::{home_artwork_rendition, HomeArtworkDimensions};
    use url::Url;

    #[test]
    fn sizes_an_existing_jellyfin_poster_without_rewriting_its_base_or_tag() {
        let original = Url::parse(
            "http://127.0.0.1:8080/emby/Items/a%20b/Images/Primary?maxWidth=400&tag=v%2B1",
        ).unwrap();
        let sized = home_artwork_rendition("emby", &original, HomeArtworkDimensions { width: 128, height: 192 }).unwrap();
        assert_eq!(sized, format!("{original}&fillWidth=128&fillHeight=192"));
    }

    #[test]
    fn keeps_other_urls_and_requests_outside_the_existing_size_range() {
        let prefix = "http://127.0.0.1:8080";
        for (provider, path, width, height) in [
            ("plex", "/Items/a/Images/Primary?maxWidth=400&tag=v1", 192, 288),
            ("jellyfin", "/Items/a/Images/Primary?maxWidth=400&tag=v1", 400, 288),
            ("jellyfin", "/Items/a/Images/Primary?maxWidth=400&tag=v1", 192, 0),
            ("jellyfin", "/Items/a/Images/Primary?maxWidth=400&tag=v1", 192, u32::MAX),
            ("jellyfin", "/Items/a/Images/Primary?maxWidth=400&tag=v1&quality=90", 192, 288),
            ("jellyfin", "/catalog/a/Images/Primary?maxWidth=400&tag=v1", 192, 288),
        ] {
            let url = Url::parse(&format!("{prefix}{path}")).unwrap();
            assert!(home_artwork_rendition(provider, &url, HomeArtworkDimensions { width, height }).is_none());
        }
    }
}

#[tauri::command]
pub async fn server_artwork(
    app: tauri::AppHandle,
    account_id: String,
    path: String,
    request_id: Option<String>,
    rendition: Option<HomeArtworkDimensions>,
) -> Result<String, AppError> {
    if path.len() > 4096
        || path.contains(['\\', '\r', '\n'])
        || path.starts_with("//")
        || url::Url::parse(&path).is_ok()
    {
        return Err(AppError::new("ARTWORK_PATH", "服务器封面路径无效", false));
    }
    let backend = app.state::<Backend>();
    let account = backend.accounts.get(&account_id)?
        .filter(|account| matches!(account.provider_id.as_str(), "plex" | "emby" | "jellyfin"))
        .ok_or_else(|| AppError::new("ACCOUNT_MISSING", "服务器账号不存在", false))?;
    let url = format!("{}/{}", account.base_url.trim_end_matches('/'), path.trim_start_matches('/'));
    let parsed = url::Url::parse(&url)
        .map_err(|_| AppError::new("ARTWORK_PATH", "服务器封面路径无效", false))?;
    if parsed.query_pairs().any(|(key, _)| matches!(key.to_ascii_lowercase().as_str(),
        "token" | "api_key" | "access_token" | "x-plex-token" | "authorization"))
    {
        return Err(AppError::new("ARTWORK_PATH", "封面路径不能携带账号凭据", false));
    }
    if !account.auth_origins.contains(&parsed.origin().ascii_serialization()) {
        return Err(AppError::new("ACCOUNT_ORIGIN", "该账号未授权此请求目标", false));
    }

    let request_id = request_id.unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
    let active = backend.gateway.start_account_request(&request_id, &account_id, None)?;
    active.check_cancelled()?;
    let cache = app.state::<crate::artwork_cache::ArtworkCache>().account_cache(&account_id);
    let rendition = rendition.and_then(|size| home_artwork_rendition(&account.provider_id, &parsed, size));
    let urls = rendition.iter().chain(std::iter::once(&url));
    let mut requests = Vec::new();
    for url in urls {
        let key = format!("{}|{}|{}", account.base_url, account.user_id, url);
        if let Some(bytes) = cache.read_private(&key)? {
            active.check_cancelled()?;
            backend.accounts.with_server_artwork_source(&account, || Ok(()))?;
            return Ok(encode_server_artwork(&bytes));
        }
        requests.push((url, key));
    }

    for (candidate, key) in requests {
        active.check_cancelled()?;
        backend.accounts.with_server_artwork_source(&account, || Ok(()))?;
        let response = Backend::send_provider_request(
            &backend.accounts, &backend.gateway, &backend.token_refresh,
            HttpRequest {
                request_id: request_id.clone(),
                provider_id: account.provider_id.clone(),
                account_id: account_id.clone(),
                method: "GET".into(),
                url: candidate.clone(),
                headers: Default::default(),
                body: None,
                timeout_ms: Some(30000),
                proxy: None,
            },
            None,
            &active,
        ).await?;
        active.check_cancelled()?;
        let valid = response.status == 200 && response.body.len() <= 8 * 1024 * 1024
            && crate::artwork_cache::mime(&response.body).is_some();
        if valid {
            backend.accounts.with_server_artwork_source(&account, || {
                cache.store_private(&key, &response.body)
            })?;
            return Ok(encode_server_artwork(&response.body));
        }
        if candidate == &url || !matches!(response.status, 200 | 400 | 404 | 415 | 422) {
            break;
        }
    }
    Err(AppError::new("ARTWORK_FORMAT", "服务器封面格式无效或过大", false))
}

fn encode_server_artwork(bytes: &[u8]) -> String {
    use base64::Engine;
    format!(
        "data:{};base64,{}",
        crate::artwork_cache::mime(bytes).unwrap_or("image/jpeg"),
        base64::engine::general_purpose::STANDARD.encode(bytes)
    )
}

// Provider artwork stays native: CSP need not admit arbitrary remote images or tokens.
fn artwork_url(provider:&str,value:&str)->Result<url::Url,AppError>{
 let invalid=||AppError::new("ARTWORK_PATH","网盘缩略图地址无效",false);
 let url=url::Url::parse(value).map_err(|_|invalid())?;
 let host=url.host_str().unwrap_or("");
 let domains:&[&str]=match provider{"google"=>&["googleusercontent.com"],"onedrive"=>&["1drv.com","livefilestore.com","sharepoint.com"],"box"=>&["box.com","boxcloud.com"],"aliyun"|"alipan-open"=>&["aliyuncs.com","alipan.com"],_=>&[]};
 if value.len()>8192||url.scheme()!="https"||url.port().is_some_and(|p|p!=443)||!url.username().is_empty()||url.password().is_some()||url.fragment().is_some()||!domains.iter().any(|domain|host==*domain||host.ends_with(&format!(".{domain}"))){return Err(invalid())}Ok(url)
}
#[tauri::command]
pub async fn source_artwork(state:State<'_,Backend>,source_id:String,file_id:String,thumbnail:Option<String>)->Result<String,AppError>{
 let invalid=||AppError::new("ARTWORK_FORMAT","网盘缩略图不可用",true);
 let account=state.accounts.list()?.into_iter().find(|a|a.id==source_id).ok_or_else(||AppError::new("ACCOUNT_MISSING","来源账号不存在",false))?;
 if file_id.is_empty()||file_id.len()>4096{return Err(invalid())}
 let bytes=if account.provider_id=="dropbox"{
  let response=state.request(HttpRequest{request_id:uuid::Uuid::new_v4().to_string(),provider_id:account.provider_id.clone(),account_id:source_id.clone(),method:"POST".into(),url:"https://content.dropboxapi.com/2/files/get_thumbnail_v2".into(),headers:std::collections::BTreeMap::from([("Dropbox-API-Arg".into(),serde_json::json!({"resource":{".tag":"path","path":file_id},"format":"jpeg","size":"w256h256","mode":"strict"}).to_string())]),body:None,timeout_ms:Some(15000),proxy:None}).await?;
  if response.status!=200{return Err(invalid())}response.body
 }else{
  let thumbnail=if account.provider_id=="google"{
   let id:String=url::form_urlencoded::byte_serialize(file_id.as_bytes()).collect();
   let response=state.request(HttpRequest{request_id:uuid::Uuid::new_v4().to_string(),provider_id:account.provider_id.clone(),account_id:source_id.clone(),method:"GET".into(),url:format!("https://www.googleapis.com/drive/v3/files/{id}?fields=thumbnailLink&supportsAllDrives=true"),headers:Default::default(),body:None,timeout_ms:Some(15000),proxy:None}).await?;
   if response.status!=200{return Err(invalid())}let data:serde_json::Value=serde_json::from_slice(&response.body).map_err(|_|invalid())?;Some(data["thumbnailLink"].as_str().ok_or_else(invalid)?.to_owned())
  }else{thumbnail};
  let mut url=artwork_url(&account.provider_id,thumbnail.as_deref().ok_or_else(invalid)?)?;
  let client=crate::network_proxy::builder().redirect(reqwest::redirect::Policy::none()).timeout(std::time::Duration::from_secs(15)).build().map_err(|_|invalid())?;
  let mut result=None;
  for _ in 0..4{
   let mut request=client.get(url.clone());
   // Google thumbnails of private files require the owner's bearer, restricted to Google CDN.
   if account.provider_id=="google"{for (key,value) in state.accounts.credentials(&source_id)?.headers{if key.eq_ignore_ascii_case("authorization"){request=request.header(reqwest::header::AUTHORIZATION,value);}}}
   let mut response=request.send().await.map_err(|_|invalid())?;
   if response.status().is_redirection(){let target=response.headers().get(reqwest::header::LOCATION).and_then(|v|v.to_str().ok()).ok_or_else(invalid)?;url=artwork_url(&account.provider_id,url.join(target).map_err(|_|invalid())?.as_str())?;continue}
   if !response.status().is_success()||response.content_length().is_some_and(|n|n>8*1024*1024){return Err(invalid())}
   let mut bytes=Vec::new();while let Some(chunk)=response.chunk().await.map_err(|_|invalid())?{if bytes.len()+chunk.len()>8*1024*1024{return Err(invalid())}bytes.extend_from_slice(&chunk)}result=Some(bytes);break
  }
  result.ok_or_else(invalid)?
 };
 if bytes.len()>8*1024*1024||!state.accounts.list()?.iter().any(|a|a.id==source_id){return Err(invalid())}
 let mime=crate::artwork_cache::mime(&bytes).ok_or_else(invalid)?;use base64::Engine;
 Ok(format!("data:{mime};base64,{}",base64::engine::general_purpose::STANDARD.encode(bytes)))
}

#[tauri::command]
pub async fn local_video_preview(app:tauri::AppHandle,state:State<'_,Backend>,source_id:String,relative_path:String)->Result<player::thumbnail::Preview,AppError>{
    let result = async {
        let path = state.library.resolve(&source_id, &relative_path)?;
        if !path.is_file() || !storage::is_video(&path) {
            return Err(AppError::new("VIDEO_UNSUPPORTED", "请选择支持的视频文件", false));
        }
        let runtime = player::runtime_directory(&app);
        tauri::async_runtime::spawn_blocking(move || player::thumbnail::preview(&runtime, &path))
            .await
            .map_err(|_| AppError::new("THUMBNAIL_THREAD", "视频预览失败", true))?
    }.await;
    if let Err(error) = &result {
        log::warn!("Local video preview failed: {}", error.code);
    }
    result
}

#[tauri::command]
pub async fn local_thumbnail(app:tauri::AppHandle,state:State<'_,Backend>,source_id:String,relative_path:String)->Result<String,AppError>{
 let path=state.library.resolve(&source_id,&relative_path)?;
 if !path.is_file()||!storage::is_video(&path){return Err(AppError::new("VIDEO_UNSUPPORTED","请选择支持的视频文件",false))}
 let runtime=player::runtime_directory(&app);
 let bytes=tauri::async_runtime::spawn_blocking(move||player::thumbnail::extract(&runtime,&path)).await.map_err(|_|AppError::new("THUMBNAIL_THREAD","缩略图处理失败",true))??;
 use base64::Engine;Ok(format!("data:image/png;base64,{}",base64::engine::general_purpose::STANDARD.encode(bytes)))
}

#[tauri::command]
pub async fn source_thumbnail(app:tauri::AppHandle,state:State<'_,Backend>,source_id:String,file_id:String)->Result<String,AppError>{
 if file_id.is_empty()||file_id.len()>4096{return Err(AppError::new("THUMBNAIL_INPUT","视频标识无效",false))}
 if !state.accounts.list()?.iter().any(|account|account.id==source_id&&account.provider_id!="boxplayer"){return Err(AppError::new("ACCOUNT_MISSING","来源账号不存在",false))}
 let media=state.gateway.resolve_queue_item(ResolvedMedia{schema_version:1,source_id:source_id.clone(),account_id:source_id,file_id,url:"boxplayer-queue:".into(),headers:Default::default(),expires_at:None}).await?;
 let proxy=state.gateway.register(media).await?;let runtime=player::runtime_directory(&app);let target=proxy.clone();
 let result=tauri::async_runtime::spawn_blocking(move||player::thumbnail::extract_remote(&runtime,&target)).await.map_err(|_|AppError::new("THUMBNAIL_THREAD","视频预览失败",true)).and_then(|value|value);
 state.gateway.revoke(&proxy).await;let bytes=result?;use base64::Engine;Ok(format!("data:image/png;base64,{}",base64::engine::general_purpose::STANDARD.encode(bytes)))
}

#[tauri::command]
pub async fn choose_cover_image(app:tauri::AppHandle)->Result<Option<String>,AppError>{
 let file=tauri::async_runtime::spawn_blocking(move||app.dialog().file().add_filter("封面图片",&["png","jpg","jpeg","webp"]).blocking_pick_file()).await.map_err(|_|AppError::new("DIALOG","无法打开封面选择窗口",true))?;
 let Some(file)=file else{return Ok(None)};let path=file.into_path().map_err(|_|AppError::new("COVER_PATH","封面路径无效",false))?;
 let size=std::fs::metadata(&path).map_err(AppError::io)?.len();if size==0||size>8*1024*1024{return Err(AppError::new("COVER_SIZE","封面图片需小于8MB",false))}
 let bytes=std::fs::read(path).map_err(AppError::io)?;
 let mime=if bytes.starts_with(b"\x89PNG\r\n\x1a\n"){"image/png"}else if bytes.starts_with(&[255,216,255]){"image/jpeg"}else if bytes.starts_with(b"RIFF")&&bytes.get(8..12)==Some(b"WEBP"){"image/webp"}else{return Err(AppError::new("COVER_FORMAT","请选择PNG、JPEG或WebP图片",false))};
 use base64::Engine;Ok(Some(format!("data:{mime};base64,{}",base64::engine::general_purpose::STANDARD.encode(bytes))))
}

#[tauri::command]
pub async fn pikpak_create_share(state:State<'_,Backend>,account_id:String,file_id:Option<String>,file_ids:Option<Vec<String>>,need_password:Option<bool>,expiration_days:Option<i64>)->Result<serde_json::Value,AppError>{
 if file_id.is_some()&&file_ids.is_some(){return Err(AppError::new("validation","PikPak 分享文件参数重复",false))}
 let ids=file_ids.unwrap_or_else(||file_id.into_iter().collect());crate::pikpak::create_share(&state,&account_id,&ids,need_password.unwrap_or(false),expiration_days.unwrap_or(-1)).await
}

#[tauri::command]
pub async fn server_endpoints(app:tauri::AppHandle,state:State<'_,Backend>,account_id:String,action:String,name:Option<String>,old_name:Option<String>,url:Option<String>)->Result<crate::server_endpoints::ResultState,AppError>{let result=crate::server_endpoints::update(&state,account_id,action.clone(),name,old_name,url).await?;if action!="get"{let _=app.emit("library:changed",());}Ok(result)}

#[tauri::command]
pub fn server_connection_info(state:State<'_,Backend>,account_id:String)->Result<serde_json::Value,AppError>{
 let account=state.accounts.list()?.into_iter().find(|a|a.id==account_id&&matches!(a.provider_id.as_str(),"jellyfin"|"emby"|"plex")).ok_or_else(||AppError::new("ACCOUNT_MISSING","服务器来源不存在",false))?;
 let credentials=state.accounts.credentials(&account.id)?;
 let mut info = serde_json::json!({"username":credentials.provider_data["username"].as_str().unwrap_or("")});
 if account.provider_id == "emby" {
     info["userAgent"] = credentials.headers.get("User-Agent").cloned().unwrap_or_default().into();
 }
 Ok(info)
}
#[tauri::command]
pub async fn server_update_connection(app:tauri::AppHandle,state:State<'_,Backend>,request_id:String,account_id:String,name:String,username:String,password:Option<String>,user_agent:Option<String>)->Result<crate::accounts::Account,AppError>{
 let job=AuthJob::start(&state,request_id)?;
 let mut account=state.accounts.list()?.into_iter().find(|a|a.id==account_id&&matches!(a.provider_id.as_str(),"jellyfin"|"emby"|"plex")).ok_or_else(||AppError::new("ACCOUNT_MISSING","服务器来源不存在",false))?;
 if name.trim().is_empty()||name.len()>512{return Err(AppError::new("SOURCE_NAME","来源名称无效",false))}
 let mut credentials=state.accounts.credentials(&account_id)?;
 if account.provider_id == "emby" && user_agent.is_some() {
     let agent = emby_user_agent(&account.provider_id, user_agent.as_deref())?;
     set_emby_user_agent(&mut credentials.headers, agent.as_deref());
 }
 let result=if let Some(password)=password.filter(|value|!value.is_empty()){
  if account.provider_id=="plex"{return Err(AppError::new("SOURCE_CONNECTION","Plex 账号请使用浏览器重新授权",false))}
  tokio::select!{result=server_login_inner(&state,account.provider_id.clone(),account.base_url.clone(),name.trim().into(),username,password,None,Some(account_id.clone()),credentials.headers.get("User-Agent").cloned())=>result,_=job.cancel.cancelled()=>Err(AppError::new("LOGIN_CANCELLED","登录已取消",false))}
 }else{let previous=credentials.provider_data["username"].as_str().unwrap_or("");if !username.is_empty()&&username!=previous{return Err(AppError::new("SOURCE_CONNECTION","修改用户名时请输入密码",false))}account.name=name.trim().into();state.accounts.save(account,credentials)}?;
 state.gateway.revoke_account(&account_id).await;let _=app.emit("library:changed",());Ok(result)
}

#[tauri::command]
pub fn webdav_connection_info(state:State<'_,Backend>,account_id:String)->Result<serde_json::Value,AppError>{
 use base64::Engine;
 let account=state.accounts.list()?.into_iter().find(|a|a.id==account_id&&a.provider_id=="webdav").ok_or_else(||AppError::new("SOURCE_CONNECTION","WebDAV 来源不存在",false))?;
 let credentials=state.accounts.credentials(&account_id)?;
 let username=credentials.headers.iter().find(|(key,_)|key.eq_ignore_ascii_case("Authorization")).and_then(|(_,value)|value.strip_prefix("Basic ")).and_then(|value|base64::engine::general_purpose::STANDARD.decode(value).ok()).and_then(|bytes|String::from_utf8(bytes).ok()).and_then(|value|value.split_once(':').map(|(name,_)|name.to_owned())).unwrap_or_default();
 Ok(serde_json::json!({"username":username,"rootPath":credentials.provider_data["webdavRootPath"].as_str().unwrap_or(""),"url":credentials.provider_data["webdavConnectionUrl"].as_str().unwrap_or(&account.base_url),
 "backupAddresses": webdav_share_backup_addresses(&credentials).join(", ")}))
}
#[tauri::command]
pub async fn webdav_update_connection(app:tauri::AppHandle,state:State<'_,Backend>,account_id:String,name:String,url:String,username:String,password:Option<String>,root_path:String,backup_addresses:Option<String>)->Result<crate::accounts::Account,AppError>{
 use base64::Engine;
 let mut account=state.accounts.list()?.into_iter().find(|a|a.id==account_id&&a.provider_id=="webdav").ok_or_else(||AppError::new("SOURCE_CONNECTION","WebDAV 来源不存在",false))?;
 let fail=||AppError::new("SOURCE_CONNECTION","请输入无账号、查询参数和片段的 HTTP(S) 地址",false);
 let mut base=url::Url::parse(url.trim()).map_err(|_|fail())?;
 if !matches!(base.scheme(),"http"|"https")||base.host_str().is_none()||!base.username().is_empty()||base.password().is_some()||base.query().is_some()||base.fragment().is_some()||name.trim().is_empty(){return Err(fail())}
 if root_path.contains('?')||root_path.contains('#')||root_path.contains('\\'){return Err(fail())}
 let connection_url=base.to_string().trim_end_matches('/').to_owned();
 if !root_path.trim().is_empty(){base.set_path(&format!("{}/{}",base.path().trim_end_matches('/'),root_path.trim().trim_start_matches('/')))}
 let mut credentials=state.accounts.credentials(&account_id)?;
 let previous=credentials.headers.iter().find(|(key,_)|key.eq_ignore_ascii_case("Authorization")).and_then(|(_,value)|value.strip_prefix("Basic ")).and_then(|value|base64::engine::general_purpose::STANDARD.decode(value).ok()).and_then(|bytes|String::from_utf8(bytes).ok()).and_then(|value|value.split_once(':').map(|(_,password)|password.to_owned())).unwrap_or_default();
 let password=password.unwrap_or(previous);
 credentials.headers.retain(|key,_|!key.eq_ignore_ascii_case("Authorization"));
 credentials.headers.insert("Authorization".into(),format!("Basic {}",base64::engine::general_purpose::STANDARD.encode(format!("{}:{}",username,password))));
 if !credentials.provider_data.is_object(){credentials.provider_data=serde_json::json!({})}credentials.provider_data["webdavRootPath"]=root_path.into();credentials.provider_data["webdavConnectionUrl"]=connection_url.into();
 let old_addresses = webdav_share_backup_addresses(&credentials);
 if let Ok(old_base) = url::Url::parse(&account.base_url) {
  if let Ok(old_urls) = crate::network_share::webdav_backup_urls(&old_base, &old_addresses) {
   let old_backup_origins:std::collections::HashSet<_> = old_urls.into_iter().map(|value|value.origin().ascii_serialization()).collect();
   account.auth_origins.retain(|origin|!old_backup_origins.contains(origin));
  }
 }
 let addresses = match backup_addresses {
  Some(addresses) => crate::network_share::backup_addresses(&base, &addresses)?,
  None => old_addresses,
 };
 let backups = crate::network_share::webdav_backup_urls(&base,&addresses)?;
 credentials.provider_data["shareBackupAddresses"] = serde_json::json!(addresses);
 account.name=name.trim().into();
 account.base_url=base.to_string().trim_end_matches('/').to_owned();
 for address in std::iter::once(base).chain(backups) {
  let origin=address.origin().ascii_serialization();
  if !account.auth_origins.contains(&origin) { account.auth_origins.push(origin) }
 }
 let saved=state.accounts.save(account,credentials)?;state.gateway.revoke_account(&account_id).await;let _=app.emit("library:changed",());Ok(saved)
}

fn webdav_share_backup_addresses(credentials: &crate::accounts::Credentials) -> Vec<String> {
    serde_json::from_value(credentials.provider_data["shareBackupAddresses"].clone()).unwrap_or_default()
}

#[derive(serde::Deserialize)]
#[serde(rename_all="camelCase")]
pub struct ServerDownloadFile{file_id:String,name:String}
#[tauri::command]
pub async fn server_download_collection(app:tauri::AppHandle,account_id:String,files:Vec<ServerDownloadFile>)->Result<usize,AppError>{
 if files.is_empty()||files.len()>10000{return Err(AppError::new("DOWNLOAD_INVALID","下载列表无效",false))}
 let cloned=app.clone();let folder=tauri::async_runtime::spawn_blocking(move||cloned.dialog().file().blocking_pick_folder()).await.map_err(|_|AppError::new("DIALOG","无法选择下载文件夹",false))?;let Some(folder)=folder else{return Ok(0)};let folder=folder.into_path().map_err(|_|AppError::new("LOCAL_PATH","下载路径无效",false))?;
 let state=app.state::<Backend>();let mut count=0;let mut reserved=std::collections::HashSet::new();
 for file in files{let name=Path::new(&file.name).file_name().and_then(|n|n.to_str()).filter(|n|!n.is_empty()&&*n!="."&&*n!="..").unwrap_or("video.mp4");let mut path=folder.join(name);let mut suffix=1;while path.exists()||reserved.contains(&path){path=folder.join(format!("{} ({})",name,suffix));suffix+=1}reserved.insert(path.clone());
 let media=crate::server_playback::file_media(&state.accounts,&state.gateway,&state.prepared_media,&account_id,&file.file_id).await?;queue_media_download(&state,media,&path,None).await?;count+=1;let _=app.emit("server:download-progress",serde_json::json!({"accountId":account_id,"queued":count}));
 }Ok(count)
}

#[tauri::command]
pub fn open_media_link(app:tauri::AppHandle,url:String)->Result<(),AppError>{use tauri_plugin_opener::OpenerExt;let parsed=url::Url::parse(&url).map_err(|_|AppError::new("LINK_INVALID","链接无效",false))?;if !matches!(parsed.scheme(),"http"|"https")||!parsed.username().is_empty()||parsed.password().is_some(){return Err(AppError::new("LINK_INVALID","仅支持 HTTP 或 HTTPS 媒体链接",false))}app.opener().open_url(parsed.as_str(),None::<&str>).map_err(|_|AppError::new("LINK_OPEN","无法打开链接",true))}

#[tauri::command]
pub async fn account_sync_status(
    state: State<'_, Backend>,
) -> Result<crate::account_sync::AccountSyncStatus, AppError> {
    let site = crate::provider_config::site_url()?;
    crate::account_sync::status(&state.gateway, &state.accounts, &state.library, &site).await
}

#[tauri::command]
pub async fn account_sync_unlock(
    state: State<'_, Backend>,
    secret: String,
    is_passphrase: bool,
) -> Result<crate::account_sync::AccountSyncUnlockResult, AppError> {
    let site = crate::provider_config::site_url()?;
    crate::account_sync::unlock(&state.gateway, &state.accounts, &site, &secret, is_passphrase).await
}

#[tauri::command]
pub async fn account_sync_prepare_recovery(
    state: State<'_, Backend>,
) -> Result<crate::account_sync::AccountSyncPreparedRecovery, AppError> {
    let site = crate::provider_config::site_url()?;
    crate::account_sync::prepare_recovery(&state.gateway, &state.accounts, &site).await
}

#[tauri::command]
pub fn account_sync_cancel_recovery(id: String) -> Result<(), AppError> {
    crate::account_sync::cancel_recovery(&id)
}

#[tauri::command]
pub async fn account_sync_overwrite_cloud(
    state: State<'_, Backend>,
    passphrase: Option<String>,
    favorite_folders: Option<Vec<crate::account_sync::RestoredFavoriteFolder>>,
    acknowledged_recovery_id: Option<String>,
) -> Result<crate::account_sync::AccountSyncUploadResult, AppError> {
    let site = crate::provider_config::site_url()?;
    crate::account_sync::overwrite_cloud(
        &state.gateway,
        &state.accounts,
        &state.library,
        Some(&state.video_notes),
        &site,
        passphrase.as_deref(),
        favorite_folders.as_deref(),
        acknowledged_recovery_id.as_deref(),
    )
    .await
}

#[tauri::command]
pub async fn account_sync_overwrite_device(
    app: tauri::AppHandle,
    state: State<'_, Backend>,
) -> Result<crate::account_sync::AccountSyncRestoreResult, AppError> {
    let site = crate::provider_config::site_url()?;
    let result = crate::account_sync::overwrite_device(
        &state.gateway,
        &state.accounts,
        &state.library,
        Some(&state.video_notes),
        &site,
    )
    .await?;
    let _ = app.emit("library:changed", ());
    let _ = app.emit("catalog:changed", ());
    let _ = app.emit("video-notes:changed", ());
    if let Some(revision) = result.music_revision {
        let _ = app.emit("media-library:changed", revision);
    }
    Ok(result)
}

#[tauri::command]
pub async fn account_sync_rollback_cloud(
    state: State<'_, Backend>,
) -> Result<crate::account_sync::AccountSyncRollbackResult, AppError> {
    let site = crate::provider_config::site_url()?;
    crate::account_sync::rollback_cloud(&state.gateway, &state.accounts, &site).await
}

fn custom_player_command(
    player_path: &str,
    target: &str,
) -> Result<std::process::Command, AppError> {
    let trimmed = player_path.trim();
    if trimmed.is_empty() {
        return Err(AppError::new(
            "CUSTOM_PLAYER_MISSING",
            "已选择「自定义播放软件」，但尚未设置播放器路径；请在「设置 -> 播放」中选择播放器或切回「内置 MPV 播放器」",
            false,
        ));
    }
    let executable = Path::new(trimmed);
    if !executable.exists() {
        return Err(AppError::new(
            "CUSTOM_PLAYER_NOT_FOUND",
            format!("找不到自定义播放器：{trimmed}"),
            false,
        ));
    }
    #[cfg(target_os = "macos")]
    if trimmed.to_ascii_lowercase().ends_with(".app") || executable.is_dir() {
        let mut cmd = std::process::Command::new("/usr/bin/open");
        cmd.args(["-a", trimmed, target]);
        return Ok(cmd);
    }
    let mut cmd = std::process::Command::new(trimmed);
    cmd.arg(target);
    Ok(cmd)
}

async fn launch_custom_player(
    app: &tauri::AppHandle,
    player_path: &str,
    queue: &[PlayItem],
    index: usize,
) -> Result<(), AppError> {
    let item = queue
        .get(index)
        .or_else(|| queue.first())
        .ok_or_else(|| AppError::new("QUEUE_EMPTY", "没有可播放的视频内容", false))?;
    let target = if item.direct_file {
        url::Url::parse(&item.media.url)
            .ok()
            .and_then(|parsed| parsed.to_file_path().ok())
            .map(|path| path.to_string_lossy().into_owned())
            .unwrap_or_else(|| item.media.url.clone())
    } else if !item.media.headers.is_empty() {
        app.state::<Backend>()
            .gateway
            .register(item.media.clone())
            .await?
    } else {
        item.media.url.clone()
    };
    let mut cmd = custom_player_command(player_path, &target)?;
    cmd.stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null());
    tauri::async_runtime::spawn_blocking(move || {
        cmd.spawn().map(|_| ()).map_err(|err| {
            AppError::new(
                "CUSTOM_PLAYER_LAUNCH",
                format!("无法启动自定义播放器：{err}"),
                false,
            )
        })
    })
    .await
    .map_err(|_| AppError::new("CUSTOM_PLAYER_LAUNCH", "无法启动自定义播放器", false))?
}

#[cfg(test)]
mod preview_artwork_tests{
 use super::*;
 #[test] fn confines_artwork_to_provider_cdn(){
  assert!(artwork_url("google","https://lh3.googleusercontent.com/thumbnail").is_ok());
  assert!(artwork_url("onedrive","https://abc.files.1drv.com/image").is_ok());
  for value in ["http://lh3.googleusercontent.com/image","https://googleusercontent.com.evil.test/image","https://127.0.0.1/image","https://user:secret@lh3.googleusercontent.com/image","https://lh3.googleusercontent.com:444/image"]{assert!(artwork_url("google",value).is_err())}
  assert!(artwork_url("dropbox","https://lh3.googleusercontent.com/image").is_err());
 }
}

#[cfg(test)]
mod local_playback_preflight_tests {
    use super::*;

    fn catalog_entry(source_id: &str, file_id: &str, title: &str) -> CatalogQueueEntry {
        CatalogQueueEntry {
            source_id: source_id.into(),
            file_id: file_id.into(),
            title: title.into(),
            local: true,
            tracks: None,
            subtitles: Vec::new(),
            subtitle_discovery: None,
            server_resume: None,
        }
    }

    #[test]
    fn missing_and_empty_local_files_fail_non_retryably() {
        let dir = tempfile::tempdir().unwrap();
        let missing = dir.path().join("deleted.mp4");
        let err = local_item(&missing, "local").err().expect("missing file should fail");
        assert_eq!(err.code, "VIDEO_MISSING");
        assert!(!err.retryable);

        let empty = dir.path().join("empty.mp4");
        std::fs::write(&empty, b"").unwrap();
        let empty_err = local_item(&empty, "local").err().expect("empty file should fail");
        assert_eq!(empty_err.code, "VIDEO_EMPTY");
        assert!(!empty_err.retryable);
    }

    #[test]
    fn catalog_queue_skips_deleted_siblings_but_fails_when_target_is_deleted() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("videos");
        std::fs::create_dir(&root).unwrap();
        std::fs::write(root.join("ep2.mp4"), b"video-data").unwrap();
        let library = Library::open(&dir.path().join("data")).unwrap();
        let source = library.add_source(&root).unwrap();

        let (queue, idx) = build_catalog_queue(
            &library,
            &[],
            vec![
                catalog_entry(&source.id, "ep1_deleted.mp4", "Ep 1"),
                catalog_entry(&source.id, "ep2.mp4", "Ep 2"),
            ],
            1,
        )
        .unwrap();
        assert_eq!(queue.len(), 1);
        assert_eq!(idx, 0);
        assert_eq!(queue[0].title, "Ep 2");

        let target_err = build_catalog_queue(
            &library,
            &[],
            vec![
                catalog_entry(&source.id, "ep1_deleted.mp4", "Ep 1"),
                catalog_entry(&source.id, "ep2.mp4", "Ep 2"),
            ],
            0,
        )
        .err()
        .expect("missing target should fail");
        assert_eq!(target_err.code, "VIDEO_MISSING");
        assert!(!target_err.retryable);
    }
}

#[cfg(test)]
mod custom_player_tests {
    use super::*;

    #[test]
    fn rejects_empty_and_missing_custom_player_paths() {
        let missing = custom_player_command("   ", "/tmp/video.mp4")
            .err()
            .expect("empty path should fail");
        assert_eq!(missing.code, "CUSTOM_PLAYER_MISSING");

        let dir = tempfile::tempdir().unwrap();
        let nonexistent = dir.path().join("MissingPlayer.app");
        let not_found = custom_player_command(
            &nonexistent.to_string_lossy(),
            "https://example.invalid/stream.mp4",
        )
        .err()
        .expect("missing binary should fail");
        assert_eq!(not_found.code, "CUSTOM_PLAYER_NOT_FOUND");
    }

    #[test]
    fn builds_command_for_existing_binary_or_macos_app_bundle() {
        let dir = tempfile::tempdir().unwrap();
        let bin = dir.path().join("mpv");
        std::fs::write(&bin, b"#!/bin/sh\n").unwrap();
        let cmd = custom_player_command(&bin.to_string_lossy(), "/tmp/movie.mkv").unwrap();
        assert_eq!(cmd.get_program(), bin.as_os_str());
        assert_eq!(
            cmd.get_args().collect::<Vec<_>>(),
            vec![std::ffi::OsStr::new("/tmp/movie.mkv")]
        );

        #[cfg(target_os = "macos")]
        {
            let app_bundle = dir.path().join("IINA.app");
            std::fs::create_dir(&app_bundle).unwrap();
            let app_cmd = custom_player_command(
                &app_bundle.to_string_lossy(),
                "http://127.0.0.1:1234/media/token",
            )
            .unwrap();
            assert_eq!(app_cmd.get_program(), std::ffi::OsStr::new("/usr/bin/open"));
            assert_eq!(
                app_cmd.get_args().collect::<Vec<_>>(),
                vec![
                    std::ffi::OsStr::new("-a"),
                    app_bundle.as_os_str(),
                    std::ffi::OsStr::new("http://127.0.0.1:1234/media/token"),
                ]
            );
        }
    }
}
