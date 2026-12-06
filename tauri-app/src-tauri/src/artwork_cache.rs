//! Public TMDB artwork and isolated account image storage.
//! Private file snapshots use the separate account-bound file_artwork route.
use crate::settings::AppError;
use std::{path::{Path,PathBuf},time::{Duration,SystemTime},sync::{Mutex,Arc}};
use sha2::{Digest,Sha256};
use tauri::Manager;
const MAX_IMAGE:u64=8*1024*1024;
const MAX_CACHE:u64=128*1024*1024;
const TTL:Duration=Duration::from_secs(7*24*3600);
fn err()->AppError{AppError::new("ARTWORK_CACHE","媒体图片暂不可用",true)}
#[derive(Clone)]
pub struct ArtworkCache {
    directory: PathBuf,
    lock: Arc<Mutex<()>>,
    account_scoped: bool,
}
impl ArtworkCache{
 pub fn new(directory:PathBuf)->Self{Self{directory,lock:Arc::new(Mutex::new(())),account_scoped:false}}
 pub fn account_cache(&self,account:&str)->Self{Self{directory:self.directory.join(format!("account-{:x}",Sha256::digest(account.as_bytes()))),lock:self.lock.clone(),account_scoped:true}}
 pub fn remove_account(&self,account:&str){if let Ok(_guard)=self.lock.lock(){let _=std::fs::remove_dir_all(self.account_cache(account).directory);}}
 pub fn read_private(&self,identity:&str)->Result<Option<Vec<u8>>,AppError>{self.read(&Self::private_url(identity))}
 pub fn store_private(&self,identity:&str,data:&[u8])->Result<(),AppError>{self.store(&Self::private_url(identity),data)}

    fn private_url(identity: &str) -> String {
        format!("https://api.xbyvideohub.com/api/tmdb/image/{:x}", Sha256::digest(identity.as_bytes()))
    }

    fn legacy_import_name(key: &str) -> String {
        format!("{:x}", Sha256::digest(Self::private_url(&format!("local-artwork/{key}"))))
    }

    fn imported_path(&self, key: &str) -> PathBuf {
        self.directory.join("local-artwork").join(key)
    }

    pub fn store_local_artwork(&self, bytes: &[u8]) -> Result<String, AppError> {
        if bytes.len() as u64 > MAX_IMAGE || mime(bytes).is_none() {
            return Err(err());
        }
        let key = format!("{:x}", Sha256::digest(bytes));
        let _lock = self.lock.lock().map_err(|_| err())?;
        let path = self.imported_path(&key);
        if read_image_file(&path)?.as_deref() == Some(bytes) {
            return Ok(key);
        }
        let legacy = self.directory.join(Self::legacy_import_name(&key));
        if read_image_file(&legacy)?.as_deref() == Some(bytes) {
            self.migrate_legacy_import(&legacy, &path, bytes)?;
        } else {
            ensure_private_directory(path.parent().ok_or_else(err)?)?;
            write_image(&path, bytes)?;
        }
        Ok(key)
    }

    pub fn read_local_artwork(&self, key: &str) -> Result<Option<Vec<u8>>, AppError> {
        if !is_digest_name(key) {
            return Err(err());
        }
        let key = key.to_ascii_lowercase();
        let _lock = self.lock.lock().map_err(|_| err())?;
        let path = self.imported_path(&key);
        if let Some(bytes) = read_image_file(&path)? {
            return Ok(Some(bytes));
        }
        let legacy = self.directory.join(Self::legacy_import_name(&key));
        let Some(bytes) = read_image_file(&legacy)? else { return Ok(None) };
        if format!("{:x}", Sha256::digest(&bytes)) != key {
            return Ok(None);
        }
        // Keep serving the verified cover if moving it is temporarily unavailable.
        let _ = self.migrate_legacy_import(&legacy, &path, &bytes);
        Ok(Some(bytes))
    }

    fn migrate_legacy_import(&self, from: &Path, to: &Path, bytes: &[u8]) -> Result<(), AppError> {
        ensure_private_directory(to.parent().ok_or_else(err)?)?;
        if !to.exists() {
            return std::fs::rename(from, to).map_err(|_| err());
        }
        if read_image_file(to)?.as_deref() != Some(bytes) {
            write_image(to, bytes)?;
        }
        std::fs::remove_file(from).map_err(|_| err())
    }

    fn evict_image(&self, path: &Path) -> Result<(), AppError> {
        if !self.account_scoped {
            if let Some(name) = path.file_name().and_then(|name| name.to_str()).filter(|name| is_digest_name(name)) {
                if let Some(bytes) = read_image_file(path)? {
                    let key = format!("{:x}", Sha256::digest(&bytes));
                    if Self::legacy_import_name(&key) == name {
                        return self.migrate_legacy_import(path, &self.imported_path(&key), &bytes);
                    }
                }
            }
        }
        std::fs::remove_file(path).map_err(|_| err())
    }
 fn is_itunes_artwork_host(host:&str)->bool{let Some(rest)=host.strip_prefix("is")else{return false};let Some(digits)=rest.strip_suffix("-ssl.mzstatic.com")else{return false};!digits.is_empty()&&digits.bytes().all(|b|b.is_ascii_digit())}
 fn is_public_artwork_url(u:&url::Url)->bool{
  if u.port().is_some()||!u.username().is_empty()||u.password().is_some()||u.query().is_some()||u.fragment().is_some()||u.path().contains(".."){return false}
  let Some(host)=u.host_str()else{return false};
  let path=u.path();
  match u.scheme(){
   "https"=>{
    if matches!(host,"api.boxplayer.cc"|"api.xbyvideohub.com"){return path.starts_with("/api/tmdb/image/")}
    if matches!(host,"y.qq.com"|"y.gtimg.cn"){return path.starts_with("/music/photo_new/")}
    (matches!(host,"imge.kugou.com"|"imgessl.kugou.com"|"singerimg.kugou.com"|"coverartarchive.org")||Self::is_itunes_artwork_host(host)) && path.starts_with('/') && path.len()>1
   }
   "http"=>matches!(host,"imge.kugou.com"|"imgessl.kugou.com"|"singerimg.kugou.com")&&path.starts_with('/')&&path.len()>1,
   _=>false
  }
 }
 fn key(url:&str)->Result<String,AppError>{if url.contains(".."){return Err(err())}let u=url::Url::parse(url).map_err(|_|err())?;if !Self::is_public_artwork_url(&u){return Err(err())}Ok(format!("{:x}",Sha256::digest(url.as_bytes())))}
 fn read(&self,url:&str)->Result<Option<Vec<u8>>,AppError>{let key=Self::key(url)?;let _lock=self.lock.lock().map_err(|_|err())?;let path=self.directory.join(key);if let Ok(meta)=std::fs::metadata(&path){if meta.len()<=MAX_IMAGE&&meta.modified().ok().and_then(|t|t.elapsed().ok()).is_some_and(|age|age<TTL){let data=std::fs::read(&path).map_err(|_|err())?;if mime(&data).is_some(){return Ok(Some(data))}}let _=std::fs::remove_file(path);}Ok(None)}
    fn store(&self, url: &str, bytes: &[u8]) -> Result<(), AppError> {
        let key = Self::key(url)?;
        let incoming = bytes.len() as u64;
        if incoming > MAX_IMAGE || mime(bytes).is_none() {
            return Err(err());
        }
        let _lock = self.lock.lock().map_err(|_| err())?;
        ensure_private_directory(&self.directory)?;
        let mut files = Vec::new();
        let mut total = incoming;
        // The old value at the same key will be replaced by the atomic write.
        for item in std::fs::read_dir(&self.directory).map_err(|_| err())?.flatten() {
            if item.file_name() == key.as_str() {
                continue;
            }
            if let Ok(meta) = item.metadata() {
                if meta.is_file() {
                    total += meta.len();
                    files.push((meta.modified().unwrap_or(SystemTime::UNIX_EPOCH), meta.len(), item.path()));
                }
            }
        }
        if total > MAX_CACHE {
            files.sort_by_key(|file| file.0);
            for (_, size, path) in files {
                self.evict_image(&path)?;
                total = total.saturating_sub(size);
                if total <= MAX_CACHE {
                    break;
                }
            }
        }
        write_image(&self.directory.join(key), bytes)
    }
 async fn image(&self,url:&str)->Result<Vec<u8>,AppError>{if let Some(bytes)=self.read(url)?{return Ok(bytes)}let parsed=url::Url::parse(url).map_err(|_|err())?;if !Self::is_public_artwork_url(&parsed){return Err(err())}let client=crate::network_proxy::builder().timeout(Duration::from_secs(30)).build().map_err(|_|err())?;let mut request=client.get(url);if matches!(parsed.host_str(),Some("y.qq.com"|"y.gtimg.cn")){request=request.header("Referer","https://y.qq.com/");}let mut response=request.send().await.map_err(|_|err())?;if !response.status().is_success()||response.content_length().is_some_and(|len|len>MAX_IMAGE){return Err(err())}let mut data=Vec::new();while let Some(chunk)=response.chunk().await.map_err(|_|err())?{if data.len()+chunk.len()>MAX_IMAGE as usize{return Err(err())}data.extend_from_slice(&chunk)}self.store(url,&data)?;Ok(data)}
}

fn is_digest_name(name: &str) -> bool {
    name.len() == 64 && name.bytes().all(|byte| byte.is_ascii_hexdigit())
}

fn ensure_private_directory(path: &Path) -> Result<(), AppError> {
    std::fs::create_dir_all(path).map_err(|_| err())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o700)).map_err(|_| err())?;
    }
    Ok(())
}

fn read_image_file(path: &Path) -> Result<Option<Vec<u8>>, AppError> {
    let meta = match std::fs::symlink_metadata(path) {
        Ok(meta) => meta,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err(err()),
    };
    if !meta.is_file() || meta.len() > MAX_IMAGE {
        return Ok(None);
    }
    let bytes = std::fs::read(path).map_err(|_| err())?;
    Ok(mime(&bytes).map(|_| bytes))
}

fn write_image(path: &Path, bytes: &[u8]) -> Result<(), AppError> {
    use std::io::Write;
    let mut temp = tempfile::NamedTempFile::new_in(path.parent().ok_or_else(err)?).map_err(|_| err())?;
    temp.write_all(bytes).map_err(|_| err())?;
    temp.persist(path).map_err(|_| err())?;
    Ok(())
}
pub fn mime(bytes:&[u8])->Option<&'static str>{if bytes.starts_with(b"\x89PNG\r\n\x1a\n"){Some("image/png")}else if bytes.starts_with(&[0xff,0xd8,0xff]){Some("image/jpeg")}else if bytes.len()>=12&&bytes.starts_with(b"RIFF")&&&bytes[8..12]==b"WEBP"{Some("image/webp")}else{None}}
pub fn register(builder: tauri::Builder<tauri::Wry>) -> tauri::Builder<tauri::Wry> {
    builder.register_asynchronous_uri_scheme_protocol("mscache", |context, request, responder| {
        let app = context.app_handle().clone();
        let uri = request.uri().to_string();
        tauri::async_runtime::spawn(async move {
            let parsed = url::Url::parse(&uri).ok();
            let private = parsed.as_ref().is_some_and(|url| url.path() == "/file-thumbnail");
            let query_value = |name| {
                parsed.as_ref().and_then(|url| {
                    url.query_pairs().find(|(key, _)| key == name).map(|(_, value)| value.into_owned())
                })
            };
            let local_key = parsed.as_ref().filter(|url| url.path() == "/local-artwork")
                .and_then(|_| query_value("key"));
            let result = if private {
                crate::file_artwork::image(&app, &uri).await
            } else if let Some(key) = local_key {
                match app.try_state::<ArtworkCache>() {
                    Some(cache) => {
                        let cache = cache.inner().clone();
                        tauri::async_runtime::spawn_blocking(move || {
                            cache.read_local_artwork(&key).and_then(|image| image.ok_or_else(err))
                        }).await.unwrap_or_else(|_| Err(err()))
                    }
                    None => Err(err()),
                }
            } else {
                match (query_value("url"), app.try_state::<ArtworkCache>()) {
                    (Some(url), Some(cache)) => cache.image(&url).await,
                    _ => Err(err()),
                }
            };
            let response = match result {
                Ok(bytes) => {
                    let response = tauri::http::Response::builder()
                        .status(200)
                        .header("Content-Type", mime(&bytes).unwrap_or("application/octet-stream"))
                        .header("Cache-Control", if private { "no-store" } else { "max-age=86400" });
                    let response = if private { response } else { response.header("Access-Control-Allow-Origin", "*") };
                    response.body(bytes).unwrap()
                }
                Err(_) => tauri::http::Response::builder().status(404)
                    .header("Cache-Control", "no-store").body(Vec::new()).unwrap(),
            };
            responder.respond(response);
        });
    })
}
#[cfg(test)]mod tests{use super::*;#[test]fn public_url_scope_rejects_credentials_redirects_and_arbitrary_hosts(){for url in ["https://example.com/api/tmdb/image/x","https://api.boxplayer.cc/api/tmdb/image/a?token=secret","https://u:p@api.boxplayer.cc/api/tmdb/image/x","http://api.boxplayer.cc/api/tmdb/image/a","https://api.boxplayer.cc/account","https://y.qq.com/portal/profile.html","http://y.qq.com/music/photo_new/T002R600x600M000abc.jpg","https://imge.kugou.com/a.jpg?token=1","https://imge.kugou.com/","https://isabc-ssl.mzstatic.com/image/thumb/a.jpg","https://coverartarchive.org/release/../evil.jpg"]{assert!(ArtworkCache::key(url).is_err(),"expected reject for {url}");}for url in ["https://api.boxplayer.cc/api/tmdb/image/w500/a.jpg","https://y.qq.com/music/photo_new/T002R600x600M000001abc.jpg","https://y.gtimg.cn/music/photo_new/T002R600x600M000001abc.jpg","http://imge.kugou.com/stdmusic/600/2020/cover.jpg","https://imgessl.kugou.com/stdmusic/600/2020/cover.jpg","https://singerimg.kugou.com/uploadpic/softhead/400/singer.jpg","https://is1-ssl.mzstatic.com/image/thumb/Music/cover.jpg","https://coverartarchive.org/release/abc/front.jpg"]{assert!(ArtworkCache::key(url).is_ok(),"expected allow for {url}");}}
#[test]fn cached_images_survive_reopen_and_corruption_is_invalidated(){let dir=tempfile::tempdir().unwrap();let url="https://api.boxplayer.cc/api/tmdb/image/w500/a.jpg";let bytes=b"\x89PNG\r\n\x1a\nfixture";let cache=ArtworkCache::new(dir.path().into());cache.store(url,bytes).unwrap();assert_eq!(ArtworkCache::new(dir.path().into()).read(url).unwrap().unwrap(),bytes);std::fs::write(dir.path().join(ArtworkCache::key(url).unwrap()),b"<html>error</html>").unwrap();assert!(cache.read(url).unwrap().is_none());assert!(cache.store(url,b"<svg>no scripts</svg>").is_err());}}
#[cfg(test)]mod account_tests{use super::*;#[test]fn account_images_are_isolated_from_public_cache_and_removed_on_logout(){let dir=tempfile::tempdir().unwrap();let cache=ArtworkCache::new(dir.path().into());let a=cache.account_cache("a");let b=cache.account_cache("b");let bytes=b"\x89PNG\r\n\x1a\nfixture";a.store_private("server/user/item",bytes).unwrap();assert!(a.read_private("server/user/item").unwrap().is_some());assert!(b.read_private("server/user/item").unwrap().is_none());assert!(cache.read_private("server/user/item").unwrap().is_none());assert!(a.read_private("other-user/item").unwrap().is_none());cache.remove_account("a");assert!(a.read_private("server/user/item").unwrap().is_none());}}
#[cfg(test)]mod eviction_tests{use super::*;#[test]fn expiration_and_size_budget_evict_old_images(){let dir=tempfile::tempdir().unwrap();let cache=ArtworkCache::new(dir.path().into());let url="https://api.boxplayer.cc/api/tmdb/image/w500/a.png";let bytes=b"\x89PNG\r\n\x1a\nfixture";cache.store(url,bytes).unwrap();let path=dir.path().join(ArtworkCache::key(url).unwrap());std::fs::File::options().write(true).open(&path).unwrap().set_times(std::fs::FileTimes::new().set_modified(SystemTime::UNIX_EPOCH)).unwrap();assert!(cache.read(url).unwrap().is_none());let large=dir.path().join("old-sparse");std::fs::File::create(&large).unwrap().set_len(MAX_CACHE).unwrap();cache.store(url,bytes).unwrap();assert!(!large.exists());assert!(cache.read(url).unwrap().is_some());}}
#[cfg(test)]mod local_artwork_tests{use super::*;#[test]fn local_artwork_round_trips_by_sha256_and_rejects_invalid_keys(){let dir=tempfile::tempdir().unwrap();let cache=ArtworkCache::new(dir.path().into());let bytes=b"\x89PNG\r\n\x1a\nfixture";let key=cache.store_local_artwork(bytes).unwrap();assert_eq!(cache.read_local_artwork(&key).unwrap().unwrap(),bytes);assert!(cache.read_local_artwork("../evil").is_err());assert!(cache.store_local_artwork(b"not-an-image").is_err());}}

#[cfg(test)]
mod retained_artwork_tests {
    use super::*;

    const COVER: &[u8] = b"\x89PNG\r\n\x1a\nimported cover fixture";
    const REMOTE: &[u8] = b"\xff\xd8\xffremote poster fixture";
    const REMOTE_URL: &str = "https://api.boxplayer.cc/api/tmdb/image/w500/fixture.jpg";

    fn legacy_cover(cache: &ArtworkCache) -> (String, PathBuf) {
        let key = format!("{:x}", Sha256::digest(COVER));
        let identity = format!("local-artwork/{key}");
        cache.store_private(&identity, COVER).unwrap();
        let url = format!("https://api.xbyvideohub.com/api/tmdb/image/{:x}", Sha256::digest(identity));
        let file = cache.directory.join(ArtworkCache::key(&url).unwrap());
        age_file(&file);
        (key, file)
    }

    fn age_file(path: &std::path::Path) {
        std::fs::File::options().write(true).open(path).unwrap()
            .set_times(std::fs::FileTimes::new().set_modified(SystemTime::UNIX_EPOCH)).unwrap();
    }

    #[test]
    fn expired_legacy_cover_is_recovered_on_first_read() {
        let dir = tempfile::tempdir().unwrap();
        let cache = ArtworkCache::new(dir.path().into());
        let (key, legacy) = legacy_cover(&cache);
        assert_eq!(cache.read_local_artwork(&key).unwrap().as_deref(), Some(COVER));
        assert!(!legacy.exists());
        assert_eq!(ArtworkCache::new(dir.path().into()).read_local_artwork(&key).unwrap().as_deref(), Some(COVER));
    }

    #[test]
    fn remote_eviction_preserves_legacy_and_newly_imported_covers() {
        let dir = tempfile::tempdir().unwrap();
        let cache = ArtworkCache::new(dir.path().into());
        let (legacy_key, _) = legacy_cover(&cache);
        let other_cover = b"\x89PNG\r\n\x1a\nanother imported cover";
        let other_key = cache.store_local_artwork(other_cover).unwrap();
        let full_cache = dir.path().join("sparse-remote-poster");
        std::fs::File::create(&full_cache).unwrap().set_len(MAX_CACHE).unwrap();
        cache.store(REMOTE_URL, REMOTE).unwrap();
        assert!(!full_cache.exists());
        assert_eq!(cache.read_local_artwork(&legacy_key).unwrap().as_deref(), Some(COVER));
        assert_eq!(cache.read_local_artwork(&other_key).unwrap().as_deref(), Some(other_cover.as_slice()));
        assert_eq!(cache.read(REMOTE_URL).unwrap().as_deref(), Some(REMOTE));
    }

    #[test]
    fn importing_identical_bytes_reuses_the_file() {
        let dir = tempfile::tempdir().unwrap();
        let cache = ArtworkCache::new(dir.path().into());
        let key = cache.store_local_artwork(COVER).unwrap();
        let path = cache.imported_path(&key);
        age_file(&path);
        let original_timestamp = std::fs::metadata(&path).unwrap().modified().unwrap();
        assert_eq!(cache.store_local_artwork(COVER).unwrap(), key);
        assert_eq!(std::fs::metadata(&path).unwrap().modified().unwrap(), original_timestamp);
        assert_eq!(cache.read_local_artwork(&key).unwrap().as_deref(), Some(COVER));
    }
}
