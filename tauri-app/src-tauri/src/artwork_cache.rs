//! Public TMDB artwork and isolated account image storage.
//! Private file snapshots use the separate account-bound file_artwork route.
use crate::settings::AppError;
use std::{
    collections::HashMap,
    future::Future,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::{Duration, Instant, SystemTime},
};
use sha2::{Digest,Sha256};
use tauri::Manager;
const MAX_IMAGE:u64=8*1024*1024;
const MAX_CACHE: u64 = 128 * 1024 * 1024;
const MAX_ACCOUNT_CACHES: u64 = 256 * 1024 * 1024;
const ACCOUNT_CACHE_HEADROOM: u64 = 4 * 1024 * 1024;
const MAX_ACCOUNT_HEADROOM_EVICTIONS: usize = 128;
const EVICTION_HEADROOM: u64 = 1024 * 1024;
const MAX_HEADROOM_EVICTIONS: usize = 12;
const USAGE_RECHECK: Duration = Duration::from_secs(60);
const TTL:Duration=Duration::from_secs(7*24*3600);
const PRIVATE_KEY_HOST: &str = "api.xbyvideohub.com";
const IMAGE_PATH_PREFIX: &str = "/api/tmdb/image/";

enum ExpiredImage {
    Remove,
    Retain,
    Read,
}
fn err()->AppError{AppError::new("ARTWORK_CACHE","媒体图片暂不可用",true)}
#[derive(Clone)]
pub struct ArtworkCache {
    directory: PathBuf,
    usage: Arc<Mutex<CacheUsage>>,
    account_scoped: bool,
}
#[derive(Default)]
struct CacheUsage {
    directories: HashMap<PathBuf, DirectoryUsage>,
    accounts: Option<AccountUsage>,
}
struct AccountUsage {
    bytes: u64,
    root_modified: Option<SystemTime>,
    recheck_after: Instant,
}
struct DirectoryUsage {
    bytes: u64,
    modified: SystemTime,
    recheck_after: Instant,
}

impl ArtworkCache {
    pub fn new(directory: PathBuf) -> Self {
        Self { directory, usage: Arc::default(), account_scoped: false }
    }

    pub fn account_cache(&self, account: &str) -> Self {
        let directory = self.directory.join(format!("account-{:x}", Sha256::digest(account.as_bytes())));
        Self { directory, usage: self.usage.clone(), account_scoped: true }
    }

    pub fn remove_account(&self, account: &str) {
        if let Ok(mut usage) = self.usage.lock() {
            let directory = self.account_cache(account).directory;
            usage.directories.remove(&directory);
            usage.accounts = None;
            let _ = std::fs::remove_dir_all(directory);
        }
    }

 pub fn read_private(&self,identity:&str)->Result<Option<Vec<u8>>,AppError>{self.read(&Self::private_url(identity))}
 pub fn store_private(&self,identity:&str,data:&[u8])->Result<(),AppError>{self.store(&Self::private_url(identity),data)}

    fn private_url(identity: &str) -> String {
        format!("https://{PRIVATE_KEY_HOST}{IMAGE_PATH_PREFIX}{:x}", Sha256::digest(identity.as_bytes()))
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
        let mut usage = self.usage.lock().map_err(|_| err())?;
        let path = self.imported_path(&key);
        if read_image_file(&path)?.as_deref() == Some(bytes) {
            return Ok(key);
        }
        let legacy = self.directory.join(Self::legacy_import_name(&key));
        // Creating the import directory or moving a legacy cover can change the cache inventory.
        usage.directories.remove(&self.directory);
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
        let mut usage = self.usage.lock().map_err(|_| err())?;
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
        usage.directories.remove(&self.directory);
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
    fn read(&self, url: &str) -> Result<Option<Vec<u8>>, AppError> {
        self.read_with_expiry(url, ExpiredImage::Remove)
    }

    fn read_with_expiry(&self, url: &str, expired: ExpiredImage) -> Result<Option<Vec<u8>>, AppError> {
        let key = Self::key(url)?;
        let mut usage = self.usage.lock().map_err(|_| err())?;
        let path = self.directory.join(key);
        if self.account_scoped {
            let root = self.directory.parent().ok_or_else(err)?;
            if !usage.accounts.as_ref().is_some_and(|snapshot| snapshot.is_current(root)) {
                // A cache cleanup failure in another account must not hide a usable hit.
                let _ = usage.reconcile_accounts(root, &path);
            }
        }
        if let Ok(meta) = std::fs::symlink_metadata(&path) {
            let age = meta.modified().ok().and_then(|time| time.elapsed().ok());
            if meta.is_file() && meta.len() <= MAX_IMAGE {
                let fresh = age.is_some_and(|age| age < TTL);
                if fresh || (age.is_some() && matches!(expired, ExpiredImage::Read)) {
                    let bytes = std::fs::read(&path).map_err(|_| err())?;
                    if mime(&bytes).is_some() {
                        return Ok(Some(bytes));
                    }
                } else if age.is_some() && matches!(expired, ExpiredImage::Retain) {
                    // Keep the old entry available to the exact same public URL during revalidation.
                    return Ok(None);
                }
            }
            if std::fs::remove_file(path).is_ok() {
                usage.directories.remove(&self.directory);
                if self.account_scoped && meta.is_file() {
                    if let Some(snapshot) = &mut usage.accounts {
                        snapshot.bytes = snapshot.bytes.saturating_sub(meta.len());
                    }
                }
            }
        }
        Ok(None)
    }

    fn store(&self, url: &str, bytes: &[u8]) -> Result<(), AppError> {
        let key = Self::key(url)?;
        let incoming = bytes.len() as u64;
        if incoming > MAX_IMAGE || mime(bytes).is_none() {
            return Err(err());
        }
        let mut usage = self.usage.lock().map_err(|_| err())?;
        ensure_private_directory(&self.directory)?;
        let path = self.directory.join(&key);
        let stamp = directory_modified(&self.directory);
        let replaced = std::fs::symlink_metadata(&path).ok()
            .filter(|meta| meta.is_file()).map_or(0, |meta| meta.len());

        // Remove the snapshot before writing. A partial eviction or failed write must be rechecked.
        let previous = usage.directories.remove(&self.directory).filter(|previous| {
            stamp == Some(previous.modified) && Instant::now() < previous.recheck_after
        });
        let known = previous.as_ref().and_then(|previous| {
            let bytes = previous.bytes.checked_sub(replaced)?.checked_add(incoming)?;
            (bytes <= MAX_CACHE).then_some((bytes, previous.recheck_after))
        });
        let accounts = if self.account_scoped { usage.accounts.take() } else { None };
        let (total, recheck_after) = match known {
            Some(usage) => usage,
            None => (self.reconcile_for_write(&key, incoming)?, Instant::now() + USAGE_RECHECK),
        };

        write_image(&path, bytes)?;
        if let Some(modified) = directory_modified(&self.directory) {
            usage.directories.insert(self.directory.clone(), DirectoryUsage { bytes: total, modified, recheck_after });
        }
        if self.account_scoped {
            let root = self.directory.parent().ok_or_else(err)?;
            let known = accounts.filter(|snapshot| snapshot.is_current(root)).and_then(|mut snapshot| {
                snapshot.bytes = snapshot.bytes.checked_sub(previous?.bytes)?.checked_add(total)?;
                (snapshot.bytes <= MAX_ACCOUNT_CACHES).then_some(snapshot)
            });
            match known {
                Some(snapshot) => usage.accounts = Some(snapshot),
                None => usage.reconcile_accounts(root, &path)?,
            }
        }
        Ok(())
    }

    fn reconcile_for_write(&self, key: &str, incoming: u64) -> Result<u64, AppError> {
        let mut files = Vec::new();
        let mut total = incoming;
        // The old value at the same key will be replaced by the atomic write.
        for item in std::fs::read_dir(&self.directory).map_err(|_| err())?.flatten() {
            let name = item.file_name();
            if name == key {
                continue;
            }
            if let Ok(meta) = item.metadata() {
                if meta.is_file() {
                    total = total.saturating_add(meta.len());
                    files.push((meta.modified().unwrap_or(SystemTime::UNIX_EPOCH), meta.len(), name));
                }
            }
        }
        if total > MAX_CACHE {
            // Reclaim a small amount of working space in one pass for the next batch of posters.
            let target = MAX_CACHE - EVICTION_HEADROOM;
            files.sort_by_key(|file| file.0);
            let mut headroom_evictions = 0;
            for (_, size, name) in files {
                if total <= MAX_CACHE {
                    headroom_evictions += 1;
                }
                self.evict_image(&self.directory.join(name))?;
                total = total.saturating_sub(size);
                if total <= target || headroom_evictions == MAX_HEADROOM_EVICTIONS {
                    break;
                }
            }
        }
        Ok(total)
    }
    async fn image(&self, url: &str) -> Result<(Vec<u8>, bool), AppError> {
        static CLIENT: std::sync::OnceLock<Result<reqwest::Client, ()>> = std::sync::OnceLock::new();
        self.public_image(url, |parsed| async move {
            let client = CLIENT
                .get_or_init(|| {
                    crate::network_proxy::builder()
                        .timeout(Duration::from_secs(30))
                        .build()
                        .map_err(|_| ())
                })
                .as_ref()
                .map_err(|_| err())?;
            let needs_referer = matches!(parsed.host_str(), Some("y.qq.com" | "y.gtimg.cn"));
            let mut request = client.get(parsed);
            if needs_referer {
                request = request.header("Referer", "https://y.qq.com/");
            }
            request.send().await.map_err(|_| err())
        }).await
    }

    // The second return value indicates a fallback that the WebView should revalidate.
    async fn public_image<F>(
        &self,
        url: &str,
        fetch: impl FnOnce(url::Url) -> F,
    ) -> Result<(Vec<u8>, bool), AppError>
    where
        F: Future<Output = Result<reqwest::Response, AppError>>,
    {
        let parsed = url::Url::parse(url).map_err(|_| err())?;
        let private_key = parsed.host_str() == Some(PRIVATE_KEY_HOST)
            && parsed.path().strip_prefix(IMAGE_PATH_PREFIX).is_some_and(is_digest_name);
        if self.account_scoped || private_key {
            return Err(err());
        }
        if let Some(bytes) = self.read_with_expiry(url, ExpiredImage::Retain)? {
            return Ok((bytes, false));
        }

        let mut response = fetch(parsed).await?;
        if response.status() == reqwest::StatusCode::SERVICE_UNAVAILABLE {
            // Read after the response so a concurrent replacement or eviction is respected.
            let bytes = self.read_with_expiry(url, ExpiredImage::Read)?.ok_or_else(err)?;
            return Ok((bytes, true));
        }
        if !response.status().is_success()
            || response.content_length().is_some_and(|len| len > MAX_IMAGE)
        {
            return Err(err());
        }
        let mut data = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(|_| err())? {
            if data.len() + chunk.len() > MAX_IMAGE as usize {
                return Err(err());
            }
            data.extend_from_slice(&chunk);
        }
        self.store(url, &data)?;
        Ok((data, false))
    }
}

impl AccountUsage {
    fn is_current(&self, root: &Path) -> bool {
        Instant::now() < self.recheck_after && self.root_modified == directory_modified(root)
    }
}

impl CacheUsage {
    fn reconcile_accounts(&mut self, root: &Path, protected: &Path) -> Result<(), AppError> {
        self.accounts = None;
        let mut sizes = HashMap::<PathBuf, u64>::new();
        let mut files = Vec::new();
        let mut total = 0u64;
        let directories = match std::fs::read_dir(root) {
            Ok(directories) => Some(directories),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
            Err(_) => return Err(err()),
        };
        for entry in directories.into_iter().flatten() {
            let entry = entry.map_err(|_| err())?;
            let name = entry.file_name();
            let is_account = name.to_str().and_then(|name| name.strip_prefix("account-"))
                .is_some_and(is_digest_name);
            if !is_account || !entry.file_type().map_err(|_| err())?.is_dir() {
                continue;
            }
            let directory = entry.path();
            let mut size = 0u64;
            for item in std::fs::read_dir(&directory).map_err(|_| err())? {
                let item = item.map_err(|_| err())?;
                let meta = item.metadata().map_err(|_| err())?;
                if !meta.is_file() {
                    continue;
                }
                size = size.saturating_add(meta.len());
                let path = item.path();
                if path != protected || meta.len() > MAX_IMAGE {
                    files.push((meta.modified().unwrap_or(SystemTime::UNIX_EPOCH), path, meta.len()));
                }
            }
            total = total.saturating_add(size);
            sizes.insert(directory, size);
        }
        if total > MAX_ACCOUNT_CACHES {
            files.sort_unstable();
            let target = MAX_ACCOUNT_CACHES - ACCOUNT_CACHE_HEADROOM;
            let mut extra = 0;
            for (_, path, size) in files {
                if total <= MAX_ACCOUNT_CACHES {
                    if total.saturating_sub(size) < target {
                        break;
                    }
                    extra += 1;
                }
                if let Some(directory) = path.parent() {
                    self.directories.remove(directory);
                    if let Some(bytes) = sizes.get_mut(directory) {
                        *bytes = bytes.saturating_sub(size);
                    }
                }
                std::fs::remove_file(path).map_err(|_| err())?;
                total = total.saturating_sub(size);
                if total <= target || extra == MAX_ACCOUNT_HEADROOM_EVICTIONS {
                    break;
                }
            }
            if total > MAX_ACCOUNT_CACHES {
                return Err(err());
            }
        }

        let recheck_after = Instant::now() + USAGE_RECHECK;
        for (path, bytes) in sizes {
            if let Some(modified) = directory_modified(&path) {
                self.directories.insert(path, DirectoryUsage { bytes, modified, recheck_after });
            }
        }
        self.accounts = Some(AccountUsage {
            bytes: total,
            root_modified: directory_modified(root),
            recheck_after,
        });
        Ok(())
    }
}

fn directory_modified(path: &Path) -> Option<SystemTime> {
    std::fs::metadata(path).ok()?.modified().ok()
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

#[cfg(test)]
mod total_account_usage_tests {
    use super::*;

    const POSTER: &[u8] = b"\x89PNG\r\n\x1a\nfixture";
    const ITEM: &str = "server/user/poster";
    const PUBLIC_URL: &str = "https://api.boxplayer.cc/api/tmdb/image/w500/fixture.jpg";

    fn cache_file(cache: &ArtworkCache, name: &str, size: u64, age: u64) -> PathBuf {
        ensure_private_directory(&cache.directory).unwrap();
        let path = cache.directory.join(name);
        let file = std::fs::File::create(&path).unwrap();
        file.set_len(size).unwrap();
        file.set_times(std::fs::FileTimes::new().set_modified(
            SystemTime::now() - Duration::from_secs(age),
        )).unwrap();
        path
    }

    fn account_bytes(cache: &ArtworkCache) -> u64 {
        cache.usage.lock().unwrap().accounts.as_ref().unwrap().bytes
    }

    #[test]
    fn first_read_reclaims_existing_accounts_without_touching_public_or_imported_artwork() {
        let root = tempfile::tempdir().unwrap();
        let cache = ArtworkCache::new(root.path().into());
        let imported = cache.store_local_artwork(POSTER).unwrap();
        cache.store(PUBLIC_URL, POSTER).unwrap();
        let oldest = cache_file(&cache.account_cache("one"), "oldest", MAX_CACHE, 600);
        let recent = cache_file(&cache.account_cache("two"), "recent", MAX_CACHE, 30);
        let newer = cache_file(&cache.account_cache("three"), "newer", MAX_CACHE, 15);
        let similar_name = root.path().join("account-not-a-cache-key");
        std::fs::create_dir(&similar_name).unwrap();
        std::fs::write(similar_name.join("cover"), POSTER).unwrap();

        let reopened = ArtworkCache::new(root.path().into());
        assert_eq!(reopened.account_cache("one").read_private(ITEM).unwrap(), None);
        assert!(!oldest.exists());
        assert!(recent.exists() && newer.exists());
        assert_eq!(account_bytes(&reopened), MAX_ACCOUNT_CACHES);
        assert_eq!(reopened.read(PUBLIC_URL).unwrap().as_deref(), Some(POSTER));
        assert_eq!(reopened.read_local_artwork(&imported).unwrap().as_deref(), Some(POSTER));
        assert_eq!(std::fs::read(similar_name.join("cover")).unwrap(), POSTER);
    }

    #[test]
    fn writes_keep_the_pixel_data_and_share_the_budget_across_accounts() {
        let root = tempfile::tempdir().unwrap();
        let cache = ArtworkCache::new(root.path().into());
        let oldest = cache_file(&cache.account_cache("old"), "poster", MAX_CACHE, 600);
        let recent = cache_file(&cache.account_cache("recent"), "poster", MAX_CACHE, 15);
        let live = cache.account_cache("live");
        live.store_private(ITEM, POSTER).unwrap();
        assert!(!oldest.exists());
        assert!(recent.exists());
        assert_eq!(account_bytes(&cache), MAX_CACHE + POSTER.len() as u64);

        let mut replacement = POSTER.to_vec();
        replacement.extend_from_slice(b"-replacement");
        let previous_check = cache.usage.lock().unwrap().accounts.as_ref().unwrap().recheck_after;
        live.store_private(ITEM, &replacement).unwrap();
        assert_eq!(live.read_private(ITEM).unwrap(), Some(replacement.clone()));
        assert_eq!(account_bytes(&cache), MAX_CACHE + replacement.len() as u64);
        assert_eq!(cache.usage.lock().unwrap().accounts.as_ref().unwrap().recheck_after, previous_check);
        cache.remove_account("recent");
        assert_eq!(live.read_private(ITEM).unwrap(), Some(replacement.clone()));
        assert_eq!(account_bytes(&cache), replacement.len() as u64);
    }

    #[test]
    fn oversized_lookup_does_not_prevent_reclaiming_the_cache() {
        let root = tempfile::tempdir().unwrap();
        let cache = ArtworkCache::new(root.path().into()).account_cache("fixture");
        let name = ArtworkCache::key(&ArtworkCache::private_url(ITEM)).unwrap();
        let oversized = cache_file(&cache, &name, MAX_ACCOUNT_CACHES + 1, 1);
        assert_eq!(cache.read_private(ITEM).unwrap(), None);
        assert!(!oversized.exists());
        assert_eq!(account_bytes(&cache), 0);
    }

    #[test]
    fn protected_hit_survives_reconciliation_and_updates_remain_isolated() {
        let root = tempfile::tempdir().unwrap();
        let cache = ArtworkCache::new(root.path().into());
        let requested = cache.account_cache("requested");
        requested.store_private(ITEM, POSTER).unwrap();
        let file = requested.directory.join(ArtworkCache::key(&ArtworkCache::private_url(ITEM)).unwrap());
        std::fs::File::options().write(true).open(file).unwrap()
            .set_times(std::fs::FileTimes::new().set_modified(SystemTime::now() - Duration::from_secs(1000)))
            .unwrap();
        cache_file(&cache.account_cache("older"), "poster", MAX_CACHE, 500);
        cache_file(&cache.account_cache("recent"), "poster", MAX_CACHE, 250);
        let reopened = ArtworkCache::new(root.path().into());
        let current = reopened.account_cache("requested");
        assert_eq!(current.read_private(ITEM).unwrap().as_deref(), Some(POSTER));
        let other = reopened.account_cache("different");
        assert_eq!(other.read_private(ITEM).unwrap(), None);

        std::thread::scope(|threads| {
            threads.spawn(|| current.store_private(ITEM, POSTER).unwrap());
            threads.spawn(|| other.store_private("other-item", POSTER).unwrap());
        });
        assert_eq!(account_bytes(&reopened), MAX_CACHE + 2 * POSTER.len() as u64);
        assert_eq!(other.read_private(ITEM).unwrap(), None);
        assert_eq!(current.read_private("other-item").unwrap(), None);
    }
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
                crate::file_artwork::image(&app, &uri).await.map(|bytes| (bytes, false))
            } else if let Some(key) = local_key {
                match app.try_state::<ArtworkCache>() {
                    Some(cache) => {
                        let cache = cache.inner().clone();
                        tauri::async_runtime::spawn_blocking(move || {
                            cache.read_local_artwork(&key).and_then(|image| image.ok_or_else(err))
                        }).await.unwrap_or_else(|_| Err(err())).map(|bytes| (bytes, false))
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
                Ok((bytes, stale)) => {
                    let response = tauri::http::Response::builder()
                        .status(200)
                        .header("Content-Type", mime(&bytes).unwrap_or("application/octet-stream"))
                        .header("Cache-Control", if private || stale { "no-store" } else { "max-age=86400" });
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
#[cfg(test)]
mod public_revalidation_tests {
    use super::*;

    const URL: &str = "https://api.boxplayer.cc/api/tmdb/image/w500/cover.a.jpg";
    const OTHER_URL: &str = "https://api.boxplayer.cc/api/tmdb/image/w500/cover.b.jpg";
    const OLD: &[u8] = b"\x89PNG\r\n\x1a\nold";
    const NEW: &[u8] = b"\x89PNG\r\n\x1a\nnew";

    fn expire(path: &Path) {
        std::fs::File::options().write(true).open(path).unwrap()
            .set_times(std::fs::FileTimes::new().set_modified(SystemTime::UNIX_EPOCH))
            .unwrap();
    }

    fn response(status: u16, body: &'static [u8]) -> Result<reqwest::Response, AppError> {
        Ok(http::Response::builder().status(status).body(body).unwrap().into())
    }

    #[tokio::test]
    async fn reuses_an_exact_verified_stale_public_image_on_503_without_rewriting_it() {
        let dir = tempfile::tempdir().unwrap();
        let cache = ArtworkCache::new(dir.path().into());
        cache.store(URL, OLD).unwrap();
        let path = dir.path().join(ArtworkCache::key(URL).unwrap());
        expire(&path);

        for _ in 0..2 {
            let (bytes, stale) = cache.public_image(URL, |url| async move {
                assert_eq!(url.as_str(), URL);
                response(503, NEW)
            }).await.unwrap();
            assert_eq!(bytes, OLD);
            assert!(stale);
            assert_eq!(std::fs::read(&path).unwrap(), OLD);
            assert_eq!(std::fs::metadata(&path).unwrap().modified().unwrap(), SystemTime::UNIX_EPOCH);
        }
        assert_eq!(cache.public_image(URL, |_| async { response(200, NEW) }).await.unwrap(), (NEW.to_vec(), false));
        assert_eq!(cache.public_image(URL, |_| async { panic!("fresh image fetched again") }).await.unwrap(), (NEW.to_vec(), false));
    }

    #[tokio::test]
    async fn rejects_other_urls_statuses_and_invalid_expired_images() {
        let dir = tempfile::tempdir().unwrap();
        let cache = ArtworkCache::new(dir.path().into());
        cache.store(URL, OLD).unwrap();
        let path = dir.path().join(ArtworkCache::key(URL).unwrap());
        expire(&path);

        assert!(cache.public_image(OTHER_URL, |_| async { response(503, NEW) }).await.is_err());
        for status in [401, 403, 404, 500] {
            assert!(cache.public_image(URL, |_| async move { response(status, OLD) }).await.is_err());
        }
        assert!(cache.public_image(URL, |_| async { response(200, b"<html>") }).await.is_err());

        std::fs::write(&path, b"<html>").unwrap();
        expire(&path);
        assert!(cache.public_image(URL, |_| async { response(503, NEW) }).await.is_err());
        assert!(!path.exists());
    }

    #[tokio::test]
    async fn preserves_strict_private_expiration_and_blocks_synthetic_keys_on_the_public_route() {
        let dir = tempfile::tempdir().unwrap();
        let cache = ArtworkCache::new(dir.path().into());
        let owner = cache.account_cache("owner");
        let exact = r#"["server","user","drive","file","rev1"]"#;
        let revision = r#"["server","user","drive","file","rev2"]"#;
        owner.store_private(exact, OLD).unwrap();
        let private_url = ArtworkCache::private_url(exact);
        let name = ArtworkCache::key(&private_url).unwrap();
        expire(&owner.directory.join(name));

        assert!(cache.account_cache("other").read_private(exact).unwrap().is_none());
        assert!(owner.read_private(revision).unwrap().is_none());
        assert!(owner.read_private(exact).unwrap().is_none());
        assert!(owner.public_image(URL, |_| async { panic!("public fetch for an account cache") }).await.is_err());

        // Legacy imports used the same synthetic address format in the root.
        cache.store_private(exact, OLD).unwrap();
        assert!(cache.public_image(&private_url, |_| async { panic!("public fetch for a synthetic URL") }).await.is_err());
        assert_eq!(cache.read_private(exact).unwrap().as_deref(), Some(OLD));
    }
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

#[cfg(test)]
mod directory_usage_tests {
    use super::*;

    const URL: &str = "https://api.boxplayer.cc/api/tmdb/image/w500/usage.jpg";
    const OTHER_URL: &str = "https://api.boxplayer.cc/api/tmdb/image/w500/other.jpg";

    fn image(size: usize) -> Vec<u8> {
        let mut bytes = vec![0; size];
        bytes[..3].copy_from_slice(&[0xff, 0xd8, 0xff]);
        bytes
    }

    fn tracked_bytes(cache: &ArtworkCache) -> u64 {
        cache.usage.lock().unwrap().directories.get(&cache.directory).unwrap().bytes
    }

    #[test]
    fn replacing_an_image_counts_only_the_new_value() {
        let root = tempfile::tempdir().unwrap();
        let cache = ArtworkCache::new(root.path().into()).account_cache("fixture");
        cache.store(URL, &image(64)).unwrap();
        cache.store(OTHER_URL, &image(48)).unwrap();
        cache.store(URL, &image(96)).unwrap();
        assert_eq!(tracked_bytes(&cache), 144);
        assert_eq!(cache.read(URL).unwrap().unwrap(), image(96));
        assert_eq!(cache.read(OTHER_URL).unwrap().unwrap(), image(48));
    }

    #[test]
    fn periodic_reconciliation_detects_growth_of_an_existing_file() {
        let root = tempfile::tempdir().unwrap();
        let cache = ArtworkCache::new(root.path().into()).account_cache("fixture");
        cache.store(URL, &image(64)).unwrap();
        let path = cache.directory.join(ArtworkCache::key(URL).unwrap());
        std::fs::OpenOptions::new().write(true).open(&path).unwrap().set_len(MAX_CACHE).unwrap();
        cache.usage.lock().unwrap().directories.get_mut(&cache.directory).unwrap().recheck_after = Instant::now();

        cache.store(OTHER_URL, &image(48)).unwrap();
        assert!(!path.exists());
        assert_eq!(tracked_bytes(&cache), 48);
    }

    #[test]
    fn reserves_headroom_without_evicting_many_small_images() {
        let root = tempfile::tempdir().unwrap();
        let cache = ArtworkCache::new(root.path().into()).account_cache("fixture");
        ensure_private_directory(&cache.directory).unwrap();
        let newest = cache.directory.join("newest");
        std::fs::File::create(&newest).unwrap().set_len(MAX_CACHE - 1024).unwrap();
        for index in 0..20 {
            let old = std::fs::File::create(cache.directory.join(format!("old-{index}"))).unwrap();
            old.set_len(32).unwrap();
            old.set_times(std::fs::FileTimes::new().set_modified(SystemTime::UNIX_EPOCH)).unwrap();
        }

        cache.store(URL, &image(512)).unwrap();
        let remaining = std::fs::read_dir(&cache.directory).unwrap().flatten()
            .filter(|entry| entry.file_name().to_string_lossy().starts_with("old-"))
            .count();
        assert_eq!(remaining, 20 - 4 - MAX_HEADROOM_EVICTIONS);
        assert!(newest.exists());
        assert!(tracked_bytes(&cache) <= MAX_CACHE);
    }

    #[test]
    fn failed_replacement_discards_unconfirmed_usage() {
        let root = tempfile::tempdir().unwrap();
        let cache = ArtworkCache::new(root.path().into()).account_cache("fixture");
        cache.store(URL, &image(64)).unwrap();
        let path = cache.directory.join(ArtworkCache::key(OTHER_URL).unwrap());
        std::fs::create_dir(&path).unwrap();
        assert!(cache.store(OTHER_URL, &image(48)).is_err());
        assert!(!cache.usage.lock().unwrap().directories.contains_key(&cache.directory));
        std::fs::remove_dir(path).unwrap();

        cache.store(OTHER_URL, &image(48)).unwrap();
        assert_eq!(tracked_bytes(&cache), 112);
    }
}
