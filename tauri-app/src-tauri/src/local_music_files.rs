//! Persistent grants for individual audio files selected in the native picker.
use crate::settings::AppError;
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::Mutex,
};

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Snapshot {
    version: u32,
    files: BTreeMap<String, PathBuf>,
}
pub struct LocalMusicFiles {
    path: PathBuf,
    lock: Mutex<()>,
}
fn fail(message: &str) -> AppError {
    AppError::new("LOCAL_MUSIC", message, false)
}
pub fn audio_token(value: &str) -> Result<String, AppError> {
    let url = url::Url::parse(value).map_err(|_| fail("本地音乐地址无效"))?;
    let allowed = match url.scheme() {
        "mediafile" => url.host_str() == Some("localhost"),
        "http" | "https" => url.host_str() == Some("mediafile.localhost"),
        _ => false,
    };
    let token = url.path().trim_start_matches('/');
    if !allowed
        || !url.username().is_empty()
        || url.password().is_some()
        || url.port().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || token.len() != 32
        || !token.bytes().all(|c| c.is_ascii_hexdigit())
    {
        return Err(fail("本地音乐地址无效"));
    }
    Ok(token.to_owned())
}
impl LocalMusicFiles {
    pub fn new(path: PathBuf) -> Self {
        Self {
            path,
            lock: Mutex::new(()),
        }
    }
    fn read(&self) -> Result<Snapshot, AppError> {
        let bytes = match fs::read(&self.path) {
            Ok(bytes) => bytes,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                return Ok(Snapshot {
                    version: 1,
                    files: BTreeMap::new(),
                })
            }
            Err(e) => return Err(AppError::io(e)),
        };
        let snapshot: Snapshot = serde_json::from_slice(&bytes)
            .map_err(|_| fail("本地音乐授权记录无法读取，原记录已保留"))?;
        if snapshot.version != 1
            || snapshot.files.len() > 100_000
            || snapshot
                .files
                .keys()
                .any(|k| k.len() != 32 || !k.bytes().all(|c| c.is_ascii_hexdigit()))
        {
            return Err(fail("本地音乐授权记录版本无效，原记录已保留"));
        }
        Ok(snapshot)
    }
    pub fn register(&self, path: &Path) -> Result<String, AppError> {
        let _guard = self.lock.lock().map_err(|_| fail("本地音乐授权记录忙"))?;
        let path = path.canonicalize().map_err(AppError::io)?;
        if !path.is_file() {
            return Err(fail("本地音乐文件不存在"));
        }
        let mut snapshot = self.read()?;
        if let Some((token, _)) = snapshot.files.iter().find(|(_, saved)| **saved == path) {
            return Ok(token.clone());
        }
        if snapshot.files.len() >= 100_000 {
            return Err(fail("本地音乐授权记录已满"));
        }
        let token = uuid::Uuid::new_v4().simple().to_string();
        snapshot.files.insert(token.clone(), path);
        let parent = self.path.parent().ok_or_else(|| fail("本地音乐目录无效"))?;
        fs::create_dir_all(parent).map_err(AppError::io)?;
        let mut temporary = tempfile::NamedTempFile::new_in(parent).map_err(AppError::io)?;
        temporary
            .write_all(
                &serde_json::to_vec(&snapshot).map_err(|_| fail("本地音乐授权记录保存失败"))?,
            )
            .map_err(AppError::io)?;
        temporary.as_file().sync_all().map_err(AppError::io)?;
        temporary
            .persist(&self.path)
            .map_err(|e| AppError::io(e.error))?;
        Ok(token)
    }
    pub fn resolve(&self, token: &str) -> Result<PathBuf, AppError> {
        let _guard = self.lock.lock().map_err(|_| fail("本地音乐授权记录忙"))?;
        let snapshot = self.read()?;
        let path = snapshot
            .files
            .get(token)
            .ok_or_else(|| fail("未找到本地音乐授权，请重新选择文件"))?;
        if !path.is_file() {
            return Err(fail("本地音乐文件已移动或不可用，请重新选择文件"));
        }
        Ok(path.clone())
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn selection_survives_reopening_and_deduplicates_exact_files() {
        let dir = tempfile::tempdir().unwrap();
        let audio = dir.path().join("a.wav");
        fs::write(&audio, b"fixture").unwrap();
        let path = dir.path().join("grants.json");
        let store = LocalMusicFiles::new(path.clone());
        let id = store.register(&audio).unwrap();
        let reopened = LocalMusicFiles::new(path);
        assert_eq!(id, reopened.register(&audio).unwrap());
        assert_eq!(
            audio.canonicalize().unwrap(),
            reopened.resolve(&id).unwrap()
        );
        assert!(reopened.resolve("unselected").is_err());
        fs::remove_file(audio).unwrap();
        assert!(reopened.resolve(&id).is_err());
    }
    #[test]
    fn corrupt_grants_are_not_overwritten() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("grants.json");
        fs::write(&path, b"broken").unwrap();
        let audio = dir.path().join("a.wav");
        fs::write(&audio, b"fixture").unwrap();
        assert!(LocalMusicFiles::new(path.clone()).register(&audio).is_err());
        assert_eq!(fs::read(path).unwrap(), b"broken");
    }
    #[test]
    fn tokens_cannot_name_paths_or_external_hosts() {
        let token = "a".repeat(32);
        assert_eq!(
            audio_token(&format!("mediafile://localhost/{token}")).unwrap(),
            token
        );
        for value in [
            "file:///etc/passwd".to_owned(),
            format!("https://example.test/{token}"),
            format!("mediafile://localhost/{token}?path=/etc/passwd"),
            format!("mediafile://localhost/../{token}/extra"),
        ] {
            assert!(audio_token(&value).is_err());
        }
    }
}
