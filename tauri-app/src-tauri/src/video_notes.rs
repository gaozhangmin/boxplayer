use crate::{
    commands::Backend,
    player::{ffi::RawScreenshot, CapturedNoteImage},
    settings::AppError,
};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use chrono::{SecondsFormat, Utc};
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
    time::{Duration, Instant},
};
use tauri::{Emitter, State};
use tauri_plugin_opener::OpenerExt;

const NOTE_SEEK_TTL: Duration = Duration::from_secs(90);
const MAX_NOTE_IMAGE_BYTES: usize = 6 * 1024 * 1024;
const DATA_URL_PNG_PREFIX: &str = "data:image/png;base64,";
const DATA_URL_JPEG_PREFIX: &str = "data:image/jpeg;base64,";
pub const ACCOUNT_SYNC_MAX_SINGLE_THUMB_BYTES: usize = 48 * 1024;
pub const ACCOUNT_SYNC_MAX_TOTAL_THUMB_BYTES: usize = 4 * 1024 * 1024;
const ACCOUNT_SYNC_MAX_IMPORT_THUMB_BYTES: usize = 512 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct VideoNotePlaybackTarget {
    pub kind: String, // "catalog" | "server" | "file" | "direct"
    #[serde(default)]
    pub source_id: String,
    #[serde(default)]
    pub item_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub media_source_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoNote {
    pub id: String,
    pub media_key: String,
    pub source_id: String,
    pub item_id: String,
    pub media_title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub episode_label: Option<String>,
    pub timestamp_seconds: f64,
    pub duration_seconds: f64,
    pub note: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thumbnail_file: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub playback_target: Option<VideoNotePlaybackTarget>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tmdb_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub season_number: Option<i32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub episode_number: Option<i32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub work_key: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoNoteCreate {
    pub media_key: String,
    pub source_id: String,
    pub item_id: String,
    pub media_title: String,
    pub episode_label: Option<String>,
    pub timestamp_seconds: f64,
    pub duration_seconds: f64,
    pub note: String,
    pub image_data_url: Option<String>,
    pub playback_target: Option<VideoNotePlaybackTarget>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CapturedNoteFrame {
    pub position_seconds: f64,
    pub duration_seconds: f64,
    pub title: String,
    pub source_id: String,
    pub item_id: String,
    pub image_data_url: Option<String>,
}

#[derive(Debug, Clone)]
struct PendingSeek {
    source_id: String,
    item_id: String,
    media_key: String,
    title: String,
    position_seconds: f64,
    armed_at: Instant,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct PersistedNotes {
    #[serde(default = "schema_one")]
    schema_version: u32,
    #[serde(default)]
    notes: Vec<VideoNote>,
}

fn schema_one() -> u32 {
    1
}

pub struct Store {
    dir: PathBuf,
    thumbs_dir: PathBuf,
    notes: Mutex<Vec<VideoNote>>,
    pending_seek: Mutex<Option<PendingSeek>>,
}

impl Store {
    pub fn open(base_dir: &Path) -> Self {
        let dir = base_dir.join("video-notes");
        let thumbs_dir = dir.join("thumbs");
        let notes_path = dir.join("notes.json");
        let notes = fs::read_to_string(&notes_path)
            .ok()
            .and_then(|raw| serde_json::from_str::<PersistedNotes>(&raw).ok())
            .map(|payload| payload.notes)
            .unwrap_or_default();
        Self {
            dir,
            thumbs_dir,
            notes: Mutex::new(notes),
            pending_seek: Mutex::new(None),
        }
    }

    fn persist_locked(&self, notes: &[VideoNote]) -> Result<(), AppError> {
        fs::create_dir_all(&self.dir).map_err(AppError::io)?;
        let payload = PersistedNotes {
            schema_version: 1,
            notes: notes.to_vec(),
        };
        let encoded = serde_json::to_vec_pretty(&payload)
            .map_err(|_| AppError::new("VIDEO_NOTES_ENCODE", "无法序列化视频笔记", true))?;
        let tmp = self.dir.join(format!("notes.json.tmp.{}", uuid::Uuid::new_v4()));
        fs::write(&tmp, &encoded).map_err(AppError::io)?;
        fs::rename(&tmp, self.dir.join("notes.json")).map_err(AppError::io)?;
        Ok(())
    }

    pub fn list(
        &self,
        media_key: Option<&str>,
        source_id: Option<&str>,
        item_id: Option<&str>,
    ) -> Result<Vec<VideoNote>, AppError> {
        let guard = self
            .notes
            .lock()
            .map_err(|_| AppError::new("STATE_LOCK", "视频笔记存储不可用", true))?;
        let query_tmdb = media_key.and_then(extract_tmdb_id);
        let mut items: Vec<VideoNote> = guard
            .iter()
            .filter(|entry| {
                if let Some(key) = media_key.filter(|s| !s.trim().is_empty()) {
                    if entry.media_key == key {
                        return true;
                    }
                    if let Some(target_tmdb) = query_tmdb.as_deref() {
                        if resolve_note_tmdb_id(entry).as_deref() == Some(target_tmdb) {
                            return true;
                        }
                    }
                } else if let (Some(src), Some(it)) = (
                    source_id.filter(|s| !s.trim().is_empty()),
                    item_id.filter(|s| !s.trim().is_empty()),
                ) {
                    return entry.source_id == src && entry.item_id == it;
                } else {
                    return true;
                }
                if let (Some(src), Some(it)) = (
                    source_id.filter(|s| !s.trim().is_empty()),
                    item_id.filter(|s| !s.trim().is_empty()),
                ) {
                    return entry.source_id == src && entry.item_id == it;
                }
                false
            })
            .cloned()
            .collect();
        items.sort_by(|a, b| {
            a.timestamp_seconds
                .partial_cmp(&b.timestamp_seconds)
                .unwrap_or(std::cmp::Ordering::Equal)
                .then_with(|| b.created_at.cmp(&a.created_at))
        });
        Ok(items)
    }

    pub fn add(&self, input: VideoNoteCreate) -> Result<VideoNote, AppError> {
        let mut text = input.note.trim().to_string();
        let id = uuid::Uuid::new_v4().to_string();
        let thumbnail_file = if let Some(data_url) = input.image_data_url.as_deref() {
            let trimmed = data_url.trim();
            if trimmed.is_empty() {
                None
            } else {
                let bytes = decode_png_data_url(trimmed)?;
                fs::create_dir_all(&self.thumbs_dir).map_err(AppError::io)?;
                let filename = format!("{id}.png");
                fs::write(self.thumbs_dir.join(&filename), bytes).map_err(AppError::io)?;
                Some(filename)
            }
        } else {
            None
        };
        if text.is_empty() {
            if thumbnail_file.is_some() {
                text = "关键画面截图".to_string();
            } else {
                return Err(AppError::new("VIDEO_NOTE_EMPTY", "请输入笔记内容", false));
            }
        }
        let media_key = if input.media_key.trim().is_empty() {
            format!("{}:{}", input.source_id, input.item_id)
        } else {
            input.media_key.trim().to_string()
        };
        let tmdb_id = extract_tmdb_id(&media_key);
        let work_key = tmdb_id.as_deref().map(|id| {
            if media_key.contains(":tv:") || media_key.starts_with("series:") || input.episode_label.as_deref().is_some_and(|s| !s.trim().is_empty()) {
                format!("series:tmdb:{id}")
            } else {
                format!("movie:tmdb:{id}")
            }
        });
        let now = Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true);
        let note = VideoNote {
            id,
            media_key,
            source_id: input.source_id,
            item_id: input.item_id,
            media_title: if input.media_title.trim().is_empty() {
                "未命名视频".to_string()
            } else {
                input.media_title.trim().to_string()
            },
            episode_label: input.episode_label.filter(|s| !s.trim().is_empty()),
            timestamp_seconds: input.timestamp_seconds.max(0.0),
            duration_seconds: input.duration_seconds.max(0.0),
            note: text,
            thumbnail_file,
            created_at: now.clone(),
            updated_at: now,
            playback_target: input.playback_target,
            tmdb_id,
            season_number: None,
            episode_number: None,
            work_key,
        };
        let mut guard = self
            .notes
            .lock()
            .map_err(|_| AppError::new("STATE_LOCK", "视频笔记存储不可用", true))?;
        guard.push(note.clone());
        self.persist_locked(&guard)?;
        Ok(note)
    }

    pub fn update(&self, id: &str, note_text: &str) -> Result<VideoNote, AppError> {
        let trimmed = note_text.trim();
        if trimmed.is_empty() {
            return Err(AppError::new("VIDEO_NOTE_EMPTY", "笔记内容不能为空", false));
        }
        let mut guard = self
            .notes
            .lock()
            .map_err(|_| AppError::new("STATE_LOCK", "视频笔记存储不可用", true))?;
        let Some(existing) = guard.iter_mut().find(|n| n.id == id) else {
            return Err(AppError::new("VIDEO_NOTE_MISSING", "视频笔记不存在", false));
        };
        existing.note = trimmed.to_string();
        existing.updated_at = Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true);
        let updated = existing.clone();
        self.persist_locked(&guard)?;
        Ok(updated)
    }

    pub fn delete(&self, id: &str) -> Result<(), AppError> {
        let mut guard = self
            .notes
            .lock()
            .map_err(|_| AppError::new("STATE_LOCK", "视频笔记存储不可用", true))?;
        let Some(pos) = guard.iter().position(|n| n.id == id) else {
            return Err(AppError::new("VIDEO_NOTE_MISSING", "视频笔记不存在", false));
        };
        let removed = guard.remove(pos);
        self.persist_locked(&guard)?;
        drop(guard);
        if let Some(thumb) = removed.thumbnail_file {
            if is_safe_thumb_name(&thumb) {
                let _ = fs::remove_file(self.thumbs_dir.join(thumb));
            }
        }
        Ok(())
    }

    pub fn thumbnail_path(&self, file: &str) -> Result<PathBuf, AppError> {
        if !is_safe_thumb_name(file) {
            return Err(AppError::new("VIDEO_NOTE_THUMB", "无效的截图文件名", false));
        }
        let path = self.thumbs_dir.join(file);
        if !path.is_file() {
            return Err(AppError::new("VIDEO_NOTE_THUMB_MISSING", "未找到对应的截图文件", false));
        }
        Ok(path)
    }

    pub fn thumbnail_data_url(&self, file: &str) -> Result<String, AppError> {
        let path = self.thumbnail_path(file)?;
        let bytes = fs::read(&path).map_err(AppError::io)?;
        let prefix = if detect_image_ext(&bytes) == Some("jpg") || file.ends_with(".jpg") {
            DATA_URL_JPEG_PREFIX
        } else {
            DATA_URL_PNG_PREFIX
        };
        Ok(format!("{prefix}{}", BASE64.encode(bytes)))
    }

    pub fn export_for_account_sync(
        &self,
        max_total_thumb_bytes: usize,
        max_single_thumb_bytes: usize,
    ) -> Result<Vec<crate::account_sync::SyncedVideoNote>, AppError> {
        let mut snapshot = self
            .notes
            .lock()
            .map_err(|_| AppError::new("STATE_LOCK", "视频笔记存储不可用", true))?
            .clone();
        snapshot.sort_by(|a, b| parse_iso_millis(&b.updated_at).cmp(&parse_iso_millis(&a.updated_at)));

        let mut remaining_thumb_budget = max_total_thumb_bytes;
        let mut out = Vec::with_capacity(snapshot.len());
        for note in snapshot {
            let tmdb = resolve_note_tmdb_id(&note);
            let work_key = note.work_key.clone().or_else(|| {
                tmdb.as_deref().map(|id| {
                    let is_series = note.season_number.is_some()
                        || note.episode_number.is_some()
                        || note.episode_label.as_deref().is_some_and(|s| !s.trim().is_empty())
                        || note.media_key.contains(":tv:");
                    if is_series {
                        format!("series:tmdb:{id}")
                    } else {
                        format!("movie:tmdb:{id}")
                    }
                })
            });
            let series_key = tmdb.as_deref().map(|id| format!("tmdb:{id}"));
            let source_kind = note
                .playback_target
                .as_ref()
                .map(|t| t.kind.clone())
                .unwrap_or_else(|| "catalog".to_string());
            let server_item_id = if source_kind == "server" && !note.item_id.trim().is_empty() {
                Some(note.item_id.clone())
            } else {
                None
            };
            let remote_file_key = note
                .playback_target
                .as_ref()
                .and_then(|t| t.path.clone())
                .filter(|p| !p.trim().is_empty() && !p.starts_with("file://") && !p.starts_with('/'));

            let (thumbnail_base64, thumbnail_mime) = if remaining_thumb_budget > 0 {
                if let Some(file) = note.thumbnail_file.as_deref() {
                    if let Ok(path) = self.thumbnail_path(file) {
                        if let Some((compact, mime)) =
                            read_compact_thumbnail_for_sync(&path, max_single_thumb_bytes)
                        {
                            if compact.len() <= remaining_thumb_budget {
                                remaining_thumb_budget -= compact.len();
                                (Some(BASE64.encode(compact)), Some(mime.to_string()))
                            } else {
                                (None, None)
                            }
                        } else {
                            (None, None)
                        }
                    } else {
                        (None, None)
                    }
                } else {
                    (None, None)
                }
            } else {
                (None, None)
            };

            out.push(crate::account_sync::SyncedVideoNote {
                id: note.id,
                media_key: note.media_key,
                work_key,
                series_key,
                media_title: note.media_title,
                episode_label: note.episode_label,
                season_number: note.season_number,
                episode_number: note.episode_number,
                source_kind: Some(source_kind),
                canonical_source_id: None,
                tmdb_id: tmdb,
                server_item_id,
                remote_file_key,
                position_ms: (note.timestamp_seconds.max(0.0) * 1000.0).round() as i64,
                duration_ms: (note.duration_seconds.max(0.0) * 1000.0).round() as i64,
                note_text: note.note,
                thumbnail_base64,
                thumbnail_mime,
                created_at: parse_iso_millis(&note.created_at),
                updated_at: parse_iso_millis(&note.updated_at),
            });
        }
        Ok(out)
    }

    pub fn import_from_account_sync(
        &self,
        synced_notes: &[crate::account_sync::SyncedVideoNote],
    ) -> Result<usize, AppError> {
        fs::create_dir_all(&self.thumbs_dir).map_err(AppError::io)?;
        let mut dedup: BTreeMap<String, (i64, VideoNote)> = BTreeMap::new();
        let mut referenced_thumbs = std::collections::HashSet::new();

        for synced in synced_notes {
            let id = synced.id.trim();
            if id.is_empty() {
                continue;
            }
            let updated_ms = if synced.updated_at > 0 {
                synced.updated_at
            } else {
                Utc::now().timestamp_millis()
            };
            if let Some((existing_ms, _)) = dedup.get(id) {
                if *existing_ms > updated_ms {
                    continue;
                }
            }
            let created_ms = if synced.created_at > 0 {
                synced.created_at
            } else {
                updated_ms
            };
            let tmdb_id = synced
                .tmdb_id
                .as_deref()
                .and_then(normalize_tmdb_id)
                .or_else(|| synced.work_key.as_deref().and_then(extract_tmdb_id))
                .or_else(|| synced.series_key.as_deref().and_then(extract_tmdb_id))
                .or_else(|| extract_tmdb_id(&synced.media_key));
            let media_key = if !synced.media_key.trim().is_empty() {
                synced.media_key.trim().to_string()
            } else if let Some(tmdb) = tmdb_id.as_deref() {
                if synced.season_number.is_some() || synced.episode_number.is_some() {
                    format!("tmdb:tv:{tmdb}")
                } else {
                    format!("tmdb:movie:{tmdb}")
                }
            } else {
                format!("synced:{id}")
            };

            let mut thumbnail_file = None;
            if let Some(b64) = synced.thumbnail_base64.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                if let Ok(raw) = BASE64.decode(b64) {
                    if !raw.is_empty() && raw.len() <= ACCOUNT_SYNC_MAX_IMPORT_THUMB_BYTES {
                        if let Some(ext) = detect_image_ext(&raw) {
                            let filename = format!("{}.{ext}", sanitize_thumb_stem(id));
                            if fs::write(self.thumbs_dir.join(&filename), &raw).is_ok() {
                                referenced_thumbs.insert(filename.clone());
                                thumbnail_file = Some(filename);
                            }
                        }
                    }
                }
            }

            let title = synced.media_title.trim();
            let note_text = synced.note_text.trim();
            let note = VideoNote {
                id: id.to_string(),
                media_key,
                source_id: String::new(),
                item_id: synced.server_item_id.clone().unwrap_or_default(),
                media_title: if title.is_empty() {
                    "未命名视频".to_string()
                } else {
                    title.to_string()
                },
                episode_label: synced
                    .episode_label
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(str::to_string),
                timestamp_seconds: (synced.position_ms.max(0) as f64) / 1000.0,
                duration_seconds: (synced.duration_ms.max(0) as f64) / 1000.0,
                note: if note_text.is_empty() {
                    "关键画面截图".to_string()
                } else {
                    note_text.to_string()
                },
                thumbnail_file,
                created_at: millis_to_iso(created_ms),
                updated_at: millis_to_iso(updated_ms),
                playback_target: None,
                tmdb_id,
                season_number: synced.season_number,
                episode_number: synced.episode_number,
                work_key: synced.work_key.clone(),
            };
            dedup.insert(id.to_string(), (updated_ms, note));
        }

        let mut restored: Vec<VideoNote> = dedup.into_values().map(|(_, n)| n).collect();
        restored.sort_by(|a, b| a.created_at.cmp(&b.created_at));
        let count = restored.len();
        {
            let mut guard = self
                .notes
                .lock()
                .map_err(|_| AppError::new("STATE_LOCK", "视频笔记存储不可用", true))?;
            *guard = restored;
            self.persist_locked(&guard)?;
        }
        if let Ok(entries) = fs::read_dir(&self.thumbs_dir) {
            for entry in entries.flatten() {
                if let Some(name) = entry.file_name().to_str() {
                    if !referenced_thumbs.contains(name) {
                        let _ = fs::remove_file(entry.path());
                    }
                }
            }
        }
        Ok(count)
    }

    pub fn export_markdown(&self, media_key: Option<&str>) -> Result<String, AppError> {
        let notes = self.list(media_key, None, None)?;
        Ok(format_markdown(&notes))
    }

    pub fn arm_seek(
        &self,
        source_id: String,
        item_id: String,
        media_key: String,
        title: String,
        position_seconds: f64,
    ) -> Result<(), AppError> {
        let mut guard = self
            .pending_seek
            .lock()
            .map_err(|_| AppError::new("STATE_LOCK", "视频笔记状态不可用", true))?;
        *guard = Some(PendingSeek {
            source_id,
            item_id,
            media_key,
            title,
            position_seconds: position_seconds.max(0.0),
            armed_at: Instant::now(),
        });
        Ok(())
    }

    pub fn consume_seek(&self, source_id: &str, item_id: &str, title: &str) -> Option<f64> {
        let mut guard = self.pending_seek.lock().ok()?;
        let pending = guard.as_ref()?;
        if pending.armed_at.elapsed() > NOTE_SEEK_TTL {
            *guard = None;
            return None;
        }
        let exact_id = !pending.source_id.is_empty()
            && !pending.item_id.is_empty()
            && pending.source_id == source_id
            && pending.item_id == item_id;
        let composite = format!("{source_id}:{item_id}");
        let by_key = !pending.media_key.is_empty() && pending.media_key == composite;
        let by_title = !pending.title.is_empty() && !title.is_empty() && pending.title == title;
        if exact_id || by_key || by_title {
            let pos = pending.position_seconds;
            *guard = None;
            return Some(pos);
        }
        None
    }
}

fn is_safe_thumb_name(name: &str) -> bool {
    let stem = name.strip_suffix(".png").or_else(|| name.strip_suffix(".jpg"));
    !name.is_empty()
        && name.len() <= 128
        && !name.contains('/')
        && !name.contains('\\')
        && !name.contains("..")
        && stem.is_some_and(|s| !s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_'))
}

fn sanitize_thumb_stem(raw: &str) -> String {
    let clean: String = raw
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .take(96)
        .collect();
    if clean.is_empty() {
        uuid::Uuid::new_v4().to_string()
    } else {
        clean
    }
}

fn detect_image_ext(bytes: &[u8]) -> Option<&'static str> {
    if bytes.len() >= 2 && bytes[0] == 0xFF && bytes[1] == 0xD8 {
        return Some("jpg");
    }
    if bytes.len() >= 8 && bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        return Some("png");
    }
    None
}

fn normalize_tmdb_id(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    trimmed
        .parse::<i64>()
        .ok()
        .filter(|id| *id > 0)
        .map(|id| id.to_string())
}

fn extract_tmdb_id(key: &str) -> Option<String> {
    let parts: Vec<&str> = key.trim().split(':').collect();
    for (idx, part) in parts.iter().enumerate() {
        if part.eq_ignore_ascii_case("tmdb") {
            if let Some(next) = parts.get(idx + 1) {
                if let Some(id) = normalize_tmdb_id(next) {
                    return Some(id);
                }
                if let Some(after_kind) = parts.get(idx + 2) {
                    if let Some(id) = normalize_tmdb_id(after_kind) {
                        return Some(id);
                    }
                }
            }
        }
    }
    None
}

fn resolve_note_tmdb_id(note: &VideoNote) -> Option<String> {
    note.tmdb_id
        .as_deref()
        .and_then(normalize_tmdb_id)
        .or_else(|| note.work_key.as_deref().and_then(extract_tmdb_id))
        .or_else(|| extract_tmdb_id(&note.media_key))
}

fn parse_iso_millis(raw: &str) -> i64 {
    chrono::DateTime::parse_from_rfc3339(raw)
        .map(|dt| dt.timestamp_millis())
        .unwrap_or(0)
}

fn millis_to_iso(ms: i64) -> String {
    chrono::DateTime::<Utc>::from_timestamp_millis(ms)
        .unwrap_or_else(Utc::now)
        .to_rfc3339_opts(SecondsFormat::Millis, true)
}

fn read_compact_thumbnail_for_sync(path: &Path, max_bytes: usize) -> Option<(Vec<u8>, &'static str)> {
    let raw = fs::read(path).ok()?;
    if raw.is_empty() {
        return None;
    }
    let ext = detect_image_ext(&raw)?;
    if raw.len() <= max_bytes {
        let mime = if ext == "jpg" { "image/jpeg" } else { "image/png" };
        return Some((raw, mime));
    }
    if ext != "png" {
        return None;
    }
    let mut decoder = png::Decoder::new(std::io::Cursor::new(&raw));
    decoder.set_transformations(png::Transformations::normalize_to_color8());
    let mut reader = decoder.read_info().ok()?;
    let mut buf = vec![0; reader.output_buffer_size()?];
    let info = reader.next_frame(&mut buf).ok()?;
    let bytes = &buf[..info.buffer_size()];
    let bpp = match info.color_type {
        png::ColorType::Rgb => 3usize,
        png::ColorType::Rgba => 4usize,
        _ => return None,
    };
    let src_w = info.width as usize;
    let src_h = info.height as usize;
    if src_w == 0 || src_h == 0 {
        return None;
    }
    for target_max_w in [320usize, 220usize, 160usize] {
        let out_w = src_w.min(target_max_w).max(1);
        let out_h = ((src_h as f64) * (out_w as f64 / src_w as f64)).round().max(1.0) as usize;
        let mut rgb = Vec::with_capacity(out_w * out_h * 3);
        for y in 0..out_h {
            let sy = (y * src_h) / out_h;
            for x in 0..out_w {
                let sx = (x * src_w) / out_w;
                let off = (sy * src_w + sx) * bpp;
                rgb.push(bytes[off]);
                rgb.push(bytes[off + 1]);
                rgb.push(bytes[off + 2]);
            }
        }
        let mut encoded = Vec::new();
        {
            let mut enc = png::Encoder::new(&mut encoded, out_w as u32, out_h as u32);
            enc.set_color(png::ColorType::Rgb);
            enc.set_depth(png::BitDepth::Eight);
            enc.set_compression(png::Compression::Fast);
            let mut writer = enc.write_header().ok()?;
            writer.write_image_data(&rgb).ok()?;
        }
        if encoded.len() <= max_bytes {
            return Some((encoded, "image/png"));
        }
    }
    None
}

fn decode_png_data_url(raw: &str) -> Result<Vec<u8>, AppError> {
    let payload = raw.strip_prefix(DATA_URL_PNG_PREFIX).unwrap_or(raw);
    let bytes = BASE64
        .decode(payload)
        .map_err(|_| AppError::new("VIDEO_NOTE_IMAGE", "截图数据无效", false))?;
    if bytes.is_empty() || bytes.len() > MAX_NOTE_IMAGE_BYTES {
        return Err(AppError::new("VIDEO_NOTE_IMAGE", "截图大小超出限制", false));
    }
    if !bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        return Err(AppError::new("VIDEO_NOTE_IMAGE", "仅支持 PNG 截图", false));
    }
    Ok(bytes)
}

pub(crate) fn encode_raw_frame_data_url(frame: &RawScreenshot) -> Result<String, AppError> {
    if frame.width == 0 || frame.height == 0 {
        return Err(AppError::new("VIDEO_NOTE_IMAGE", "截图尺寸无效", false));
    }
    let expected = (frame.width as usize)
        .checked_mul(frame.height as usize)
        .and_then(|pixels| pixels.checked_mul(3))
        .ok_or_else(|| AppError::new("VIDEO_NOTE_IMAGE", "截图尺寸溢出", false))?;
    if frame.rgb.len() != expected {
        return Err(AppError::new("VIDEO_NOTE_IMAGE", "截图像素长度不匹配", false));
    }
    let mut encoded = Vec::new();
    {
        let mut encoder = png::Encoder::new(&mut encoded, frame.width, frame.height);
        encoder.set_color(png::ColorType::Rgb);
        encoder.set_depth(png::BitDepth::Eight);
        let mut writer = encoder
            .write_header()
            .map_err(|_| AppError::new("VIDEO_NOTE_IMAGE", "无法编码截图头", true))?;
        writer
            .write_image_data(&frame.rgb)
            .map_err(|_| AppError::new("VIDEO_NOTE_IMAGE", "无法编码截图像素", true))?;
    }
    Ok(format!("{DATA_URL_PNG_PREFIX}{}", BASE64.encode(encoded)))
}

pub fn format_timestamp(seconds: f64) -> String {
    let total = seconds.max(0.0).floor() as u64;
    let h = total / 3600;
    let m = (total % 3600) / 60;
    let s = total % 60;
    if h > 0 {
        format!("{h:02}:{m:02}:{s:02}")
    } else {
        format!("{m:02}:{s:02}")
    }
}

pub fn format_markdown(notes: &[VideoNote]) -> String {
    if notes.is_empty() {
        return "# 视频笔记\n\n暂无笔记。\n".to_string();
    }
    let mut groups: BTreeMap<String, Vec<&VideoNote>> = BTreeMap::new();
    for note in notes {
        groups
            .entry(note.media_title.clone())
            .or_default()
            .push(note);
    }
    let mut out = String::from("# 视频笔记\n\n");
    for (title, mut items) in groups {
        items.sort_by(|a, b| {
            a.timestamp_seconds
                .partial_cmp(&b.timestamp_seconds)
                .unwrap_or(std::cmp::Ordering::Equal)
        });
        out.push_str(&format!("## {title}\n\n"));
        for item in items {
            let ts = format_timestamp(item.timestamp_seconds);
            if let Some(ep) = item.episode_label.as_deref() {
                out.push_str(&format!("- **[{ts}]** *({ep})* {}\n", item.note));
            } else {
                out.push_str(&format!("- **[{ts}]** {}\n", item.note));
            }
        }
        out.push('\n');
    }
    out
}

#[tauri::command]
pub fn video_notes_list(
    state: State<'_, Backend>,
    media_key: Option<String>,
    source_id: Option<String>,
    item_id: Option<String>,
) -> Result<Vec<VideoNote>, AppError> {
    state
        .video_notes
        .list(media_key.as_deref(), source_id.as_deref(), item_id.as_deref())
}

#[tauri::command]
pub async fn video_notes_capture_frame(state: State<'_, Backend>) -> Result<CapturedNoteFrame, AppError> {
    let snap = state.player.snapshot();
    if snap.state == "idle" || snap.state == "error" || snap.session_id.is_empty() {
        return Err(AppError::new("PLAYER_INACTIVE", "当前没有正在播放的视频", false));
    }
    let frame = state.player.capture_note_frame().await?;
    let image_data_url = match frame {
        Some(CapturedNoteImage::Raw(raw)) => Some(encode_raw_frame_data_url(&raw)?),
        Some(CapturedNoteImage::Png(bytes)) => {
            Some(format!("{DATA_URL_PNG_PREFIX}{}", BASE64.encode(bytes)))
        }
        None => None,
    };
    Ok(CapturedNoteFrame {
        position_seconds: snap.position.max(0.0),
        duration_seconds: snap.duration.max(0.0),
        title: snap.title,
        source_id: snap.source_id,
        item_id: snap.item_id,
        image_data_url,
    })
}

#[tauri::command]
pub fn video_notes_add(
    app: tauri::AppHandle,
    state: State<'_, Backend>,
    input: VideoNoteCreate,
) -> Result<VideoNote, AppError> {
    let created = state.video_notes.add(input)?;
    let _ = app.emit("video-notes:changed", &created.media_key);
    Ok(created)
}

#[tauri::command]
pub fn video_notes_update(
    app: tauri::AppHandle,
    state: State<'_, Backend>,
    id: String,
    note: String,
) -> Result<VideoNote, AppError> {
    let updated = state.video_notes.update(&id, &note)?;
    let _ = app.emit("video-notes:changed", &updated.media_key);
    Ok(updated)
}

#[tauri::command]
pub fn video_notes_delete(
    app: tauri::AppHandle,
    state: State<'_, Backend>,
    id: String,
) -> Result<(), AppError> {
    state.video_notes.delete(&id)?;
    let _ = app.emit("video-notes:changed", &id);
    Ok(())
}

#[tauri::command]
pub fn video_notes_thumbnail(
    state: State<'_, Backend>,
    file: String,
) -> Result<String, AppError> {
    state.video_notes.thumbnail_data_url(&file)
}

#[tauri::command]
pub fn video_notes_reveal_thumbnail(
    app: tauri::AppHandle,
    state: State<'_, Backend>,
    file: String,
) -> Result<(), AppError> {
    let path = state.video_notes.thumbnail_path(&file)?;
    app.opener()
        .reveal_item_in_dir(&path)
        .map_err(|_| AppError::new("VIDEO_NOTE_REVEAL", "无法在文件管理器中定位截图", false))
}

#[tauri::command]
pub fn video_notes_export_markdown(
    state: State<'_, Backend>,
    media_key: Option<String>,
) -> Result<String, AppError> {
    state.video_notes.export_markdown(media_key.as_deref())
}

#[tauri::command]
pub fn video_notes_arm_seek(
    state: State<'_, Backend>,
    source_id: String,
    item_id: String,
    media_key: String,
    title: Option<String>,
    position_seconds: f64,
) -> Result<(), AppError> {
    state.video_notes.arm_seek(
        source_id,
        item_id,
        media_key,
        title.unwrap_or_default(),
        position_seconds,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_png_data_url() -> String {
        let frame = RawScreenshot {
            width: 2,
            height: 2,
            rgb: vec![255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255],
        };
        encode_raw_frame_data_url(&frame).expect("encode sample png")
    }

    #[test]
    fn crud_thumbnail_and_markdown_export_work() {
        let temp = tempfile::tempdir().unwrap();
        let store = Store::open(temp.path());
        let created = store
            .add(VideoNoteCreate {
                media_key: "tmdb:movie:42".into(),
                source_id: "src-1".into(),
                item_id: "file-1".into(),
                media_title: "黑客帝国".into(),
                episode_label: None,
                timestamp_seconds: 125.4,
                duration_seconds: 7200.0,
                note: "子弹时间经典镜头".into(),
                image_data_url: Some(sample_png_data_url()),
                playback_target: None,
            })
            .expect("add note");
        assert!(created.thumbnail_file.as_ref().is_some());

        let reloaded = Store::open(temp.path());
        let listed = reloaded.list(Some("tmdb:movie:42"), None, None).unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].note, "子弹时间经典镜头");

        let thumb = reloaded
            .thumbnail_data_url(listed[0].thumbnail_file.as_deref().unwrap())
            .unwrap();
        assert!(thumb.starts_with(DATA_URL_PNG_PREFIX));

        let updated = reloaded.update(&created.id, "子弹时间经典镜头（重看）").unwrap();
        assert_eq!(updated.note, "子弹时间经典镜头（重看）");

        let md = reloaded.export_markdown(Some("tmdb:movie:42")).unwrap();
        assert!(md.contains("## 黑客帝国"));
        assert!(md.contains("[02:05]"));
        assert!(md.contains("子弹时间经典镜头（重看）"));

        reloaded.delete(&created.id).unwrap();
        assert!(reloaded.list(None, None, None).unwrap().is_empty());
        assert!(reloaded
            .thumbnail_data_url(created.thumbnail_file.as_deref().unwrap())
            .is_err());
    }

    #[test]
    fn arm_seek_and_rejects_traversal() {
        let temp = tempfile::tempdir().unwrap();
        let store = Store::open(temp.path());
        assert!(store.thumbnail_data_url("../notes.json").is_err());

        store
            .arm_seek("src".into(), "it".into(), "src:it".into(), "Title".into(), 93.5)
            .unwrap();
        assert_eq!(store.consume_seek("src", "it", "Title"), Some(93.5));
        assert_eq!(store.consume_seek("src", "it", "Title"), None);
    }

    #[test]
    fn screenshot_only_note_defaults_text_and_rejects_empty_without_image() {
        let temp = tempfile::tempdir().unwrap();
        let store = Store::open(temp.path());
        let saved = store
            .add(VideoNoteCreate {
                media_key: "tmdb:movie:99".into(),
                source_id: "src-1".into(),
                item_id: "file-99".into(),
                media_title: "测试影片".into(),
                episode_label: None,
                timestamp_seconds: 42.0,
                duration_seconds: 600.0,
                note: "   ".into(),
                image_data_url: Some(sample_png_data_url()),
                playback_target: None,
            })
            .expect("screenshot-only note should save");
        assert_eq!(saved.note, "关键画面截图");
        assert!(store.thumbnail_path(saved.thumbnail_file.as_deref().unwrap()).is_ok());

        let err = store.add(VideoNoteCreate {
            media_key: "tmdb:movie:99".into(),
            source_id: "src-1".into(),
            item_id: "file-99".into(),
            media_title: "测试影片".into(),
            episode_label: None,
            timestamp_seconds: 42.0,
            duration_seconds: 600.0,
            note: "   ".into(),
            image_data_url: None,
            playback_target: None,
        });
        assert!(err.is_err());
    }

    #[test]
    fn account_sync_round_trip_and_cross_platform_jpeg_notes() {
        let src_dir = tempfile::tempdir().unwrap();
        let dst_dir = tempfile::tempdir().unwrap();
        let src = Store::open(src_dir.path());
        let saved = src
            .add(VideoNoteCreate {
                media_key: "tmdb:movie:550".into(),
                source_id: "src-1".into(),
                item_id: "item-550".into(),
                media_title: "Fight Club".into(),
                episode_label: None,
                timestamp_seconds: 125.0,
                duration_seconds: 8340.0,
                note: "云同步笔记内容".into(),
                image_data_url: Some(sample_png_data_url()),
                playback_target: None,
            })
            .unwrap();

        let exported = src
            .export_for_account_sync(
                ACCOUNT_SYNC_MAX_TOTAL_THUMB_BYTES,
                ACCOUNT_SYNC_MAX_SINGLE_THUMB_BYTES,
            )
            .unwrap();
        assert_eq!(exported.len(), 1);
        assert_eq!(exported[0].id, saved.id);
        assert_eq!(exported[0].tmdb_id.as_deref(), Some("550"));
        assert_eq!(exported[0].position_ms, 125_000);
        assert!(exported[0].thumbnail_base64.is_some());

        let chunks = crate::account_sync::split_scraped_media_into_chunks_with_notes(
            Vec::new(),
            Vec::new(),
            Vec::new(),
            Vec::new(),
            Some(exported),
            crate::account_sync::MAX_SCRAPED_CHUNK_PLAIN_BYTES,
        )
        .unwrap();
        assert_eq!(chunks.len(), 1);
        let wire = serde_json::to_vec(&chunks[0]).unwrap();
        let decoded: crate::account_sync::ScrapedMediaChunk = serde_json::from_slice(&wire).unwrap();
        let agg = crate::account_sync::merge_scraped_media_chunks(&[decoded]).unwrap();
        assert!(agg.has_video_notes);
        assert_eq!(agg.video_notes.len(), 1);

        let dst = Store::open(dst_dir.path());
        let restored = dst.import_from_account_sync(&agg.video_notes).unwrap();
        assert_eq!(restored, 1);

        // Verify cross-platform TMDB matching & thumbnail data URL
        let matched = dst.list(Some("tmdb:550"), None, None).unwrap();
        assert_eq!(matched.len(), 1);
        assert_eq!(matched[0].note, "云同步笔记内容");
        let thumb_url = dst
            .thumbnail_data_url(matched[0].thumbnail_file.as_deref().unwrap())
            .unwrap();
        assert!(thumb_url.starts_with(DATA_URL_PNG_PREFIX));

        // Verify JPEG note synced from Apple/Android decodes cleanly
        let jpeg_note = crate::account_sync::SyncedVideoNote {
            id: "apple-note-1".into(),
            media_key: "tmdb:1399:s1e2".into(),
            work_key: Some("series:tmdb:1399".into()),
            series_key: Some("tmdb:1399".into()),
            media_title: "权力的游戏".into(),
            episode_label: Some("S01E02".into()),
            season_number: Some(1),
            episode_number: Some(2),
            source_kind: Some("library".into()),
            canonical_source_id: None,
            tmdb_id: Some("1399".into()),
            server_item_id: None,
            remote_file_key: None,
            position_ms: 95_000,
            duration_ms: 3200_000,
            note_text: "来自 Apple 端".into(),
            thumbnail_base64: Some(BASE64.encode([0xFFu8, 0xD8, 0xFF, 0xE0, 0x00, 0x10])),
            thumbnail_mime: Some("image/jpeg".into()),
            created_at: 1_734_700_000_000,
            updated_at: 1_734_700_000_000,
        };
        dst.import_from_account_sync(&[jpeg_note]).unwrap();
        let listed = dst.list(Some("tmdb:tv:1399"), None, None).unwrap();
        assert_eq!(listed.len(), 1);
        let jpg_url = dst
            .thumbnail_data_url(listed[0].thumbnail_file.as_deref().unwrap())
            .unwrap();
        assert!(jpg_url.starts_with(DATA_URL_JPEG_PREFIX));
    }
}
