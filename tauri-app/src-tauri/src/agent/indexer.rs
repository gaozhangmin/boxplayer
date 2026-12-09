//! NA-P4.1 Local SQLite FTS5 directory snapshot indexer (A13).
//! Stores only non-sensitive public directory metadata for millisecond-level local search.
//! Write actions still MUST obtain fresh run-bound handles and pass live Pre-flight checks.

use super::ledger::{now_ms, AgentLedger};
use crate::settings::AppError;
use rusqlite::params;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{collections::HashSet, time::Instant};

fn db_error(_: rusqlite::Error) -> AppError {
    AppError::new("AGENT_INDEX_DB", "无法读写本地目录快照索引", true)
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IndexEntryInput {
    pub source_id: String,
    pub drive_id: String,
    pub file_id: String,
    pub parent_id: String,
    pub name: String,
    pub is_dir: bool,
    pub size: i64,
    pub modified: Option<i64>,
    pub content_hash: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct IndexedDriveEntry {
    pub entry_key: String,
    pub source_id: String,
    pub drive_id: String,
    pub file_id: String,
    pub parent_id: String,
    pub name: String,
    pub ext: String,
    pub is_dir: bool,
    pub size: i64,
    pub modified: Option<i64>,
    pub content_hash: Option<String>,
    pub indexed_at: i64,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct IndexSearchQuery {
    pub query: String,
    pub source_id: Option<String>,
    pub ext: Option<String>,
    pub min_size: Option<i64>,
    pub only_dirs: Option<bool>,
    pub limit: Option<usize>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IndexSearchResult {
    pub entries: Vec<IndexedDriveEntry>,
    pub elapsed_ms: u64,
    pub total_indexed: usize,
    /// Reminder for callers: snapshot hits are read-only hints; writes always re-verify live Pre-flight.
    pub requires_live_preflight: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SourceIndexStats {
    pub source_id: String,
    pub entry_count: usize,
    pub dir_count: usize,
    pub total_bytes: i64,
    pub last_indexed_at: i64,
}

pub fn compute_entry_key(source_id: &str, drive_id: &str, file_id: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(source_id.as_bytes());
    hasher.update(b"\0");
    hasher.update(drive_id.as_bytes());
    hasher.update(b"\0");
    hasher.update(file_id.as_bytes());
    hex_encode(&hasher.finalize())
}

fn hex_encode(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        use std::fmt::Write;
        let _ = write!(&mut out, "{b:02x}");
    }
    out
}

fn extract_ext(name: &str, is_dir: bool) -> String {
    if is_dir {
        return String::new();
    }
    match name.rfind('.') {
        Some(dot) if dot > 0 && dot + 1 < name.len() => name[dot + 1..].to_ascii_lowercase(),
        _ => String::new(),
    }
}

/// Bulk upsert snapshot entries inside a single IMMEDIATE transaction (keeps FTS5 triggers fast & non-blocking).
pub fn upsert_entries(
    ledger: &AgentLedger,
    entries: &[IndexEntryInput],
) -> Result<usize, AppError> {
    if entries.is_empty() {
        return Ok(0);
    }
    if entries.len() > 50_000 {
        return Err(AppError::new(
            "AGENT_INDEX_LIMIT",
            "单批索引写入超出 50,000 条上限",
            false,
        ));
    }
    let mut db = ledger.connect()?;
    let tx = db
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(db_error)?;
    let now = now_ms();
    let mut written = 0usize;
    {
        let mut stmt = tx
            .prepare(
                "INSERT INTO drive_index_entries
                  (entry_key, source_id, drive_id, file_id, parent_id, name, ext, is_dir, size, modified, content_hash, indexed_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
                 ON CONFLICT(entry_key) DO UPDATE SET
                   parent_id = excluded.parent_id,
                   name = excluded.name,
                   ext = excluded.ext,
                   is_dir = excluded.is_dir,
                   size = excluded.size,
                   modified = excluded.modified,
                   content_hash = excluded.content_hash,
                   indexed_at = excluded.indexed_at",
            )
            .map_err(db_error)?;
        for entry in entries {
            if entry.source_id.trim().is_empty() || entry.file_id.trim().is_empty() {
                continue;
            }
            let key = compute_entry_key(&entry.source_id, &entry.drive_id, &entry.file_id);
            let ext = extract_ext(&entry.name, entry.is_dir);
            stmt.execute(params![
                key,
                entry.source_id,
                entry.drive_id,
                entry.file_id,
                entry.parent_id,
                entry.name,
                ext,
                if entry.is_dir { 1i64 } else { 0i64 },
                entry.size.max(0),
                entry.modified,
                entry.content_hash,
                now,
            ])
            .map_err(db_error)?;
            written += 1;
        }
    }
    tx.commit().map_err(db_error)?;
    Ok(written)
}

/// Atomically replace the indexed direct children of one `(source_id, drive_id, parent_id)` directory.
/// Stale entries removed remotely disappear from FTS5 immediately without touching sibling folders.
pub fn replace_folder_snapshot(
    ledger: &AgentLedger,
    source_id: &str,
    drive_id: &str,
    parent_id: &str,
    entries: &[IndexEntryInput],
) -> Result<usize, AppError> {
    if source_id.trim().is_empty() {
        return Err(AppError::new("AGENT_INPUT", "索引来源 ID 不能为空", false));
    }
    if entries.len() > 20_000 {
        return Err(AppError::new(
            "AGENT_INDEX_LIMIT",
            "单目录快照超过 20,000 条上限",
            false,
        ));
    }
    let mut file_ids = HashSet::with_capacity(entries.len());
    for entry in entries {
        if entry.source_id != source_id
            || entry.drive_id != drive_id
            || entry.parent_id != parent_id
            || entry.file_id.trim().is_empty()
            || !file_ids.insert(entry.file_id.as_str())
        {
            return Err(AppError::new(
                "AGENT_INPUT",
                "目录快照范围或文件标识无效，已保留原索引",
                false,
            ));
        }
    }
    let mut db = ledger.connect()?;
    let tx = db
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(db_error)?;
    let now = now_ms();

    tx.execute(
        "DELETE FROM drive_index_entries WHERE source_id = ?1 AND drive_id = ?2 AND parent_id = ?3",
        params![source_id, drive_id, parent_id],
    )
    .map_err(db_error)?;

    let mut written = 0usize;
    {
        let mut stmt = tx
            .prepare(
                "INSERT INTO drive_index_entries
                  (entry_key, source_id, drive_id, file_id, parent_id, name, ext, is_dir, size, modified, content_hash, indexed_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
                 ON CONFLICT(entry_key) DO UPDATE SET
                   parent_id = excluded.parent_id,
                   name = excluded.name,
                   ext = excluded.ext,
                   is_dir = excluded.is_dir,
                   size = excluded.size,
                   modified = excluded.modified,
                   content_hash = excluded.content_hash,
                   indexed_at = excluded.indexed_at",
            )
            .map_err(db_error)?;
        for entry in entries {
            let key = compute_entry_key(source_id, drive_id, &entry.file_id);
            let ext = extract_ext(&entry.name, entry.is_dir);
            stmt.execute(params![
                key,
                source_id,
                drive_id,
                entry.file_id,
                parent_id,
                entry.name,
                ext,
                if entry.is_dir { 1i64 } else { 0i64 },
                entry.size.max(0),
                entry.modified,
                entry.content_hash,
                now,
            ])
            .map_err(db_error)?;
            written += 1;
        }
    }
    tx.commit().map_err(db_error)?;
    Ok(written)
}

fn build_fts_match_expression(raw: &str) -> Option<String> {
    let mut terms = Vec::new();
    for part in raw.split(|c: char| !c.is_alphanumeric() && !is_cjk(c)) {
        let cleaned = part.trim();
        if cleaned.is_empty() {
            continue;
        }
        // Quote each token so FTS5 operators (AND/OR/NOT/NEAR/:) never inject syntax errors.
        let escaped = cleaned.replace('"', "");
        if !escaped.is_empty() {
            terms.push(format!("\"{escaped}\"*"));
        }
        if terms.len() >= 12 {
            break;
        }
    }
    if terms.is_empty() {
        None
    } else {
        Some(terms.join(" "))
    }
}

fn is_cjk(ch: char) -> bool {
    matches!(ch as u32, 0x4E00..=0x9FFF | 0x3400..=0x4DBF | 0x3040..=0x30FF | 0xAC00..=0xD7AF)
}

fn map_indexed_entry(row: &rusqlite::Row<'_>) -> rusqlite::Result<IndexedDriveEntry> {
    Ok(IndexedDriveEntry {
        entry_key: row.get(0)?,
        source_id: row.get(1)?,
        drive_id: row.get(2)?,
        file_id: row.get(3)?,
        parent_id: row.get(4)?,
        name: row.get(5)?,
        ext: row.get(6)?,
        is_dir: row.get::<_, i64>(7)? != 0,
        size: row.get(8)?,
        modified: row.get(9)?,
        content_hash: row.get(10)?,
        indexed_at: row.get(11)?,
    })
}

/// Millisecond FTS5 search with optional source/ext/size/dir filters and CJK substring fallback.
pub fn search_fts(
    ledger: &AgentLedger,
    input: &IndexSearchQuery,
) -> Result<IndexSearchResult, AppError> {
    let started = Instant::now();
    let db = ledger.connect()?;
    let limit = input.limit.unwrap_or(50).clamp(1, 200) as i64;
    let ext_filter = input
        .ext
        .as_deref()
        .map(|s| s.trim().trim_start_matches('.').to_ascii_lowercase())
        .filter(|s| !s.is_empty());
    let source_filter = input
        .source_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let min_size = input.min_size.unwrap_or(0).max(0);
    let only_dirs = input.only_dirs.unwrap_or(false);

    let total_indexed: i64 = db
        .query_row("SELECT COUNT(*) FROM drive_index_entries", [], |r| r.get(0))
        .map_err(db_error)?;

    let trimmed_query = input.query.trim();
    let mut entries = if let Some(match_expr) = build_fts_match_expression(trimmed_query) {
        let mut stmt = db
            .prepare(
                "SELECT e.entry_key, e.source_id, e.drive_id, e.file_id, e.parent_id,
                        e.name, e.ext, e.is_dir, e.size, e.modified, e.content_hash, e.indexed_at
                 FROM drive_index_fts f
                 JOIN drive_index_entries e ON e.rowid = f.rowid
                 WHERE drive_index_fts MATCH ?1
                   AND (?2 IS NULL OR e.source_id = ?2)
                   AND (?3 IS NULL OR e.ext = ?3)
                   AND e.size >= ?4
                   AND (?5 = 0 OR e.is_dir = 1)
                 ORDER BY bm25(drive_index_fts), e.modified DESC
                 LIMIT ?6",
            )
            .map_err(db_error)?;
        let rows = stmt
            .query_map(
                params![
                    match_expr,
                    source_filter,
                    ext_filter,
                    min_size,
                    if only_dirs { 1i64 } else { 0i64 },
                    limit
                ],
                map_indexed_entry,
            )
            .map_err(db_error)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(db_error)?
    } else {
        let mut stmt = db
            .prepare(
                "SELECT entry_key, source_id, drive_id, file_id, parent_id,
                        name, ext, is_dir, size, modified, content_hash, indexed_at
                 FROM drive_index_entries
                 WHERE (?1 IS NULL OR source_id = ?1)
                   AND (?2 IS NULL OR ext = ?2)
                   AND size >= ?3
                   AND (?4 = 0 OR is_dir = 1)
                 ORDER BY modified DESC, indexed_at DESC
                 LIMIT ?5",
            )
            .map_err(db_error)?;
        let rows = stmt
            .query_map(
                params![
                    source_filter,
                    ext_filter,
                    min_size,
                    if only_dirs { 1i64 } else { 0i64 },
                    limit
                ],
                map_indexed_entry,
            )
            .map_err(db_error)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(db_error)?
    };

    // unicode61 treats contiguous CJK runs without whitespace as one token; fall back gracefully
    // to substring matching when a CJK query matches zero FTS5 prefix tokens.
    if entries.is_empty() && !trimmed_query.is_empty() && trimmed_query.chars().any(is_cjk) {
        let pattern = format!("%{}%", trimmed_query.replace('%', "\\%").replace('_', "\\_"));
        let mut stmt = db
            .prepare(
                "SELECT entry_key, source_id, drive_id, file_id, parent_id,
                        name, ext, is_dir, size, modified, content_hash, indexed_at
                 FROM drive_index_entries
                 WHERE name LIKE ?1 ESCAPE '\\'
                   AND (?2 IS NULL OR source_id = ?2)
                   AND (?3 IS NULL OR ext = ?3)
                   AND size >= ?4
                   AND (?5 = 0 OR is_dir = 1)
                 ORDER BY modified DESC
                 LIMIT ?6",
            )
            .map_err(db_error)?;
        let rows = stmt
            .query_map(
                params![
                    pattern,
                    source_filter,
                    ext_filter,
                    min_size,
                    if only_dirs { 1i64 } else { 0i64 },
                    limit
                ],
                map_indexed_entry,
            )
            .map_err(db_error)?;
        entries = rows.collect::<Result<Vec<_>, _>>().map_err(db_error)?;
    }

    Ok(IndexSearchResult {
        entries,
        elapsed_ms: started.elapsed().as_millis() as u64,
        total_indexed: total_indexed.max(0) as usize,
        requires_live_preflight: true,
    })
}

/// Remove all cached snapshot entries for a single storage source (FTS5 triggers purge automatically).
pub fn clear_source_index(ledger: &AgentLedger, source_id: &str) -> Result<usize, AppError> {
    if source_id.trim().is_empty() {
        return Err(AppError::new("AGENT_INPUT", "待清除的来源 ID 不能为空", false));
    }
    let db = ledger.connect()?;
    let removed = db
        .execute(
            "DELETE FROM drive_index_entries WHERE source_id = ?1",
            params![source_id],
        )
        .map_err(db_error)?;
    if removed > 0 {
        let remaining: i64 = db
            .query_row("SELECT COUNT(*) FROM drive_index_entries", [], |row| row.get(0))
            .unwrap_or(1);
        if removed >= 1_000 || remaining == 0 {
            let _ = db.execute(
                "INSERT INTO drive_index_fts(drive_index_fts) VALUES('optimize')",
                [],
            );
        }
        crate::storage::reclaim_sqlite_freelist(&db);
    }
    Ok(removed)
}

pub fn list_index_stats(ledger: &AgentLedger) -> Result<Vec<SourceIndexStats>, AppError> {
    let db = ledger.connect()?;
    let mut stmt = db
        .prepare(
            "SELECT source_id,
                    COUNT(*) AS entry_count,
                    SUM(CASE WHEN is_dir = 1 THEN 1 ELSE 0 END) AS dir_count,
                    COALESCE(SUM(size), 0) AS total_bytes,
                    MAX(indexed_at) AS last_indexed_at
             FROM drive_index_entries
             GROUP BY source_id
             ORDER BY last_indexed_at DESC",
        )
        .map_err(db_error)?;
    let rows = stmt
        .query_map([], |row| {
            Ok(SourceIndexStats {
                source_id: row.get(0)?,
                entry_count: row.get::<_, i64>(1)?.max(0) as usize,
                dir_count: row.get::<_, i64>(2)?.max(0) as usize,
                total_bytes: row.get(3)?,
                last_indexed_at: row.get(4)?,
            })
        })
        .map_err(db_error)?;
    rows.collect::<Result<Vec<_>, _>>().map_err(db_error)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn indexes_10000_entries_and_queries_under_50ms() {
        let dir = tempfile::tempdir().unwrap();
        let ledger = AgentLedger::open(dir.path()).unwrap();

        let mut batch = Vec::with_capacity(10_000);
        for i in 0..10_000 {
            let source = if i % 2 == 0 { "src-115" } else { "src-quark" };
            let name = if i == 7777 {
                "ThreeBody.S01E05.2160p.DolbyVision.mkv".to_string()
            } else if i == 8888 {
                "三体第一季_第05集_高码率中字.mkv".to_string()
            } else {
                format!("LibraryItem_{i:05}.2026.1080p.mp4")
            };
            batch.push(IndexEntryInput {
                source_id: source.into(),
                drive_id: source.into(),
                file_id: format!("fid_{i}"),
                parent_id: format!("dir_{}", i % 50),
                name,
                is_dir: false,
                size: 1_000_000 + (i as i64) * 100,
                modified: Some(1_700_000_000 + i as i64),
                content_hash: Some(format!("hash_{i:06}")),
            });
        }

        let written = upsert_entries(&ledger, &batch).unwrap();
        assert_eq!(written, 10_000);

        let res = search_fts(
            &ledger,
            &IndexSearchQuery {
                query: "ThreeBody 2160p".into(),
                ext: Some("mkv".into()),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(res.total_indexed, 10_000);
        assert_eq!(res.entries.len(), 1);
        assert_eq!(res.entries[0].file_id, "fid_7777");
        assert!(res.requires_live_preflight);
        assert!(
            res.elapsed_ms < 50,
            "FTS5 query over 10k entries took {}ms (budget < 50ms)",
            res.elapsed_ms
        );

        // CJK phrase fallback also hits accurately and fast
        let cjk = search_fts(
            &ledger,
            &IndexSearchQuery {
                query: "高码率中字".into(),
                source_id: Some("src-115".into()),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(cjk.entries.len(), 1);
        assert_eq!(cjk.entries[0].file_id, "fid_8888");
        assert!(cjk.elapsed_ms < 50);
    }

    #[test]
    fn invalid_folder_refresh_keeps_previous_entries_and_fts_terms() {
        let dir = tempfile::tempdir().unwrap();
        let ledger = AgentLedger::open(dir.path()).unwrap();
        let valid = IndexEntryInput {
            source_id: "source".into(),
            drive_id: "drive".into(),
            file_id: "file".into(),
            parent_id: "parent".into(),
            name: "ExistingReport.pdf".into(),
            is_dir: false,
            size: 12,
            modified: None,
            content_hash: None,
        };
        let replace = |entries: &[IndexEntryInput]| {
            replace_folder_snapshot(&ledger, "source", "drive", "parent", entries)
        };
        assert_eq!(replace(std::slice::from_ref(&valid)).unwrap(), 1);
        let mut invalid = valid.clone();
        invalid.file_id = " ".into();
        assert_eq!(replace(&[invalid]).unwrap_err().code, "AGENT_INPUT");
        let mut mismatched = valid.clone();
        mismatched.drive_id = "other".into();
        assert_eq!(replace(&[mismatched]).unwrap_err().code, "AGENT_INPUT");
        assert_eq!(replace(&[valid.clone(), valid]).unwrap_err().code, "AGENT_INPUT");
        let query = IndexSearchQuery { query: "ExistingReport".into(), ..Default::default() };
        assert_eq!(search_fts(&ledger, &query).unwrap().entries.len(), 1);

        assert_eq!(replace(&[]).unwrap(), 0);
        assert!(search_fts(&ledger, &query).unwrap().entries.is_empty());
    }

    #[test]
    fn incremental_folder_replace_and_single_source_clear_keep_fts_in_sync() {
        let dir = tempfile::tempdir().unwrap();
        let ledger = AgentLedger::open(dir.path()).unwrap();

        replace_folder_snapshot(
            &ledger,
            "src-a",
            "drv-a",
            "folder-1",
            &[
                IndexEntryInput {
                    source_id: "src-a".into(),
                    drive_id: "drv-a".into(),
                    file_id: "f1".into(),
                    parent_id: "folder-1".into(),
                    name: "AlphaReport.pdf".into(),
                    is_dir: false,
                    size: 1200,
                    modified: Some(100),
                    content_hash: None,
                },
                IndexEntryInput {
                    source_id: "src-a".into(),
                    drive_id: "drv-a".into(),
                    file_id: "f2".into(),
                    parent_id: "folder-1".into(),
                    name: "ObsoleteDraft.docx".into(),
                    is_dir: false,
                    size: 500,
                    modified: Some(90),
                    content_hash: None,
                },
            ],
        )
        .unwrap();
        upsert_entries(
            &ledger,
            &[IndexEntryInput {
                source_id: "src-b".into(),
                drive_id: "drv-b".into(),
                file_id: "b1".into(),
                parent_id: "0".into(),
                name: "BetaArchive.pdf".into(),
                is_dir: false,
                size: 8000,
                modified: Some(200),
                content_hash: None,
            }],
        )
        .unwrap();

        // Incremental folder refresh removes ObsoleteDraft from FTS5 while keeping AlphaReport
        replace_folder_snapshot(
            &ledger,
            "src-a",
            "drv-a",
            "folder-1",
            &[IndexEntryInput {
                source_id: "src-a".into(),
                drive_id: "drv-a".into(),
                file_id: "f1".into(),
                parent_id: "folder-1".into(),
                name: "AlphaReport.pdf".into(),
                is_dir: false,
                size: 1500,
                modified: Some(150),
                content_hash: None,
            }],
        )
        .unwrap();

        let obsolete = search_fts(
            &ledger,
            &IndexSearchQuery {
                query: "ObsoleteDraft".into(),
                ..Default::default()
            },
        )
        .unwrap();
        assert!(obsolete.entries.is_empty());

        let stats = list_index_stats(&ledger).unwrap();
        assert_eq!(stats.len(), 2);

        // Clearing single source removes src-a only and leaves src-b intact
        let removed = clear_source_index(&ledger, "src-a").unwrap();
        assert_eq!(removed, 1);
        let alpha = search_fts(
            &ledger,
            &IndexSearchQuery {
                query: "AlphaReport".into(),
                ..Default::default()
            },
        )
        .unwrap();
        assert!(alpha.entries.is_empty());
        let beta = search_fts(
            &ledger,
            &IndexSearchQuery {
                query: "BetaArchive".into(),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(beta.entries.len(), 1);
    }

    #[test]
    fn clearing_large_source_index_reclaims_disk_space_while_keeping_siblings() {
        let dir = tempfile::tempdir().unwrap();
        let ledger = AgentLedger::open(dir.path()).unwrap();
        let mut entries = Vec::with_capacity(15_001);
        for i in 0..15_000 {
            entries.push(IndexEntryInput {
                source_id: "bulk-src".into(),
                drive_id: "drv-bulk".into(),
                file_id: format!("bulk_{i:05}"),
                parent_id: format!("folder_{}", i % 40),
                name: format!("BulkArchiveItem_{i:05}_2026_4K_HDR_Remux_LongFileName.mkv"),
                is_dir: false,
                size: 4096 + i as i64,
                modified: Some(1_700_000_000 + i as i64),
                content_hash: Some(format!("sha256_bulk_entry_digest_{i:05}")),
            });
        }
        entries.push(IndexEntryInput {
            source_id: "keep-src".into(),
            drive_id: "drv-keep".into(),
            file_id: "keep_1".into(),
            parent_id: "0".into(),
            name: "KeepImportantMaster.mkv".into(),
            is_dir: false,
            size: 9999,
            modified: Some(1_700_999_999),
            content_hash: None,
        });
        assert_eq!(upsert_entries(&ledger, &entries).unwrap(), 15_001);
        let _ = ledger
            .connect()
            .unwrap()
            .execute_batch("PRAGMA wal_checkpoint(TRUNCATE);");
        let peak_bytes = std::fs::metadata(&ledger.path).unwrap().len();
        assert!(
            peak_bytes >= 3_000_000,
            "expected large index db >= 3MB, got {peak_bytes}"
        );

        let removed = clear_source_index(&ledger, "bulk-src").unwrap();
        assert_eq!(removed, 15_000);
        let after_bytes = std::fs::metadata(&ledger.path).unwrap().len();
        assert!(
            after_bytes < peak_bytes / 2,
            "expected reclaimed agent_ledger.db < half of peak, peak={peak_bytes}, after={after_bytes}"
        );
        let kept = search_fts(
            &ledger,
            &IndexSearchQuery {
                query: "KeepImportantMaster".into(),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(kept.entries.len(), 1);
        assert_eq!(kept.entries[0].source_id, "keep-src");
        let gone = search_fts(
            &ledger,
            &IndexSearchQuery {
                query: "BulkArchiveItem".into(),
                ..Default::default()
            },
        )
        .unwrap();
        assert!(gone.entries.is_empty());
    }
}
