use crate::{storage, AppError};
use std::collections::HashSet;
use std::fs::File;
use std::io::Read;
use std::path::{Component, Path, PathBuf};

const MAX_BYTES: u64 = 1024 * 1024;
const MAX_ENTRIES: usize = 500;

pub(crate) fn matches(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case("m3u") || ext.eq_ignore_ascii_case("m3u8"))
}

pub(crate) struct Entry {
    pub path: PathBuf,
    pub title: Option<String>,
}

pub(crate) fn read(path: &Path, authorized_root: &Path) -> Result<Vec<Entry>, AppError> {
    let mut bytes = Vec::new();
    File::open(path)
        .map_err(AppError::io)?
        .take(MAX_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(AppError::io)?;
    if bytes.len() as u64 > MAX_BYTES {
        return Err(AppError::new(
            "VIDEO_PLAYLIST_LIMIT",
            "播放列表文件过大",
            false,
        ));
    }
    let text = std::str::from_utf8(&bytes).map_err(|_| {
        AppError::new(
            "VIDEO_PLAYLIST_FORMAT",
            "播放列表需要使用 UTF-8 编码",
            false,
        )
    })?;
    let dir = path
        .parent()
        .ok_or_else(|| AppError::new("LOCAL_PATH", "播放列表路径无效", false))?;
    let mut entries = Vec::new();
    let mut seen = HashSet::new();
    let mut title = None;
    for line in text.trim_start_matches('\u{feff}').lines().map(str::trim) {
        if line.is_empty() {
            continue;
        }
        if line.starts_with("#EXT-X-") {
            return Err(AppError::new(
                "VIDEO_PLAYLIST_HLS",
                "这是 HLS 串流清单，请通过原串流地址播放",
                false,
            ));
        }
        if let Some(info) = line.strip_prefix("#EXTINF:") {
            title = info
                .split_once(',')
                .map(|(_, value)| value.trim())
                .filter(|value| !value.is_empty())
                .map(|value| value.chars().take(512).collect());
        }
        if line.starts_with('#') {
            continue;
        }
        let item_title = title.take();
        let relative = Path::new(line);
        if line.contains("://")
            || !relative
                .components()
                .all(|part| matches!(part, Component::Normal(_) | Component::CurDir))
        {
            continue;
        }
        let Ok(target) = dir.join(relative).canonicalize() else {
            continue;
        };
        if target.starts_with(authorized_root)
            && target.is_file()
            && storage::is_video(&target)
            && seen.insert(target.clone())
        {
            if entries.len() == MAX_ENTRIES {
                return Err(AppError::new(
                    "VIDEO_PLAYLIST_LIMIT",
                    "播放列表最多支持 500 个视频",
                    false,
                ));
            }
            entries.push(Entry {
                path: target,
                title: item_title,
            });
        }
    }
    if entries.is_empty() {
        return Err(AppError::new(
            "VIDEO_PLAYLIST_EMPTY",
            "播放列表中没有可访问的本地视频",
            false,
        ));
    }
    Ok(entries)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_relative_videos_in_order_without_duplicates_or_absolute_paths() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().canonicalize().unwrap();
        std::fs::create_dir(dir.join("sub")).unwrap();
        for name in ["B.mp4", "sub/A.mkv"] {
            std::fs::write(dir.join(name), []).unwrap();
        }
        let playlist = dir.join("films.m3u8");
        std::fs::write(&playlist, "\u{feff}#EXTM3U\r\n#EXTINF:2,First, with comma\r\nsub/A.mkv\r\n./sub/A.mkv\r\n/missing.mp4\r\n../outside.mp4\r\nB.mp4").unwrap();
        let entries = read(&playlist, &dir).unwrap();
        assert_eq!(entries.len(), 2);
        assert_eq!(entries[0].path, dir.join("sub/A.mkv"));
        assert_eq!(entries[0].title.as_deref(), Some("First, with comma"));
        assert_eq!(entries[1].path, dir.join("B.mp4"));
        assert_eq!(entries[1].title, None);
    }

    #[test]
    fn rejects_hls_even_when_its_segments_are_video_files() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().canonicalize().unwrap();
        std::fs::write(dir.join("chunk.ts"), []).unwrap();
        let playlist = dir.join("stream.m3u8");
        std::fs::write(
            &playlist,
            "#EXTM3U\n#EXT-X-TARGETDURATION:10\n#EXTINF:10,\nchunk.ts",
        )
        .unwrap();
        assert_eq!(
            read(&playlist, &dir).err().unwrap().code,
            "VIDEO_PLAYLIST_HLS"
        );
    }
}
