//! Rust port of Electron reedy/db/ReedyDb.ts. Same normalized schema, FTS5
//! BM25 + cosine + reciprocal rank fusion, and DTOs. Each IPC operation is one
//! SQLite transaction, including FTS updates and legacy JSON migration.
use crate::{settings::AppError, storage::Library};
use rusqlite::{params, Connection, OptionalExtension, ToSql, TransactionBehavior};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap};

fn invalid() -> AppError {
    AppError::new(
        "REEDY_INPUT",
        "阅读索引参数无效或存储不可用，原数据已保留",
        false,
    )
}
fn name(value: &Value) -> Result<&str, AppError> {
    value
        .as_str()
        .filter(|s| !s.is_empty() && s.len() <= 4096)
        .ok_or_else(invalid)
}
fn field<'a>(value: &'a Value, key: &str) -> Result<&'a str, AppError> {
    name(&value[key])
}
fn number(value: &Value, default: i64) -> Result<i64, AppError> {
    if value.is_null() {
        Ok(default)
    } else {
        value.as_i64().filter(|n| *n >= 0).ok_or_else(invalid)
    }
}
fn now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}
fn vector(value: &Value) -> Result<Vec<f64>, AppError> {
    let array = value
        .as_array()
        .filter(|a| a.len() <= 8192)
        .ok_or_else(invalid)?;
    array
        .iter()
        .map(|v| {
            v.as_f64()
                .filter(|n| n.is_finite() && n.abs() <= f32::MAX as f64)
                .ok_or_else(invalid)
        })
        .collect()
}
fn blob(value: &Value) -> Result<Vec<u8>, AppError> {
    let values = vector(value)?;
    if values.is_empty() {
        return Err(invalid());
    }
    Ok(values
        .into_iter()
        .flat_map(|n| (n as f32).to_le_bytes())
        .collect())
}
fn decode(bytes: &[u8]) -> Result<Vec<f64>, AppError> {
    if bytes.is_empty() || bytes.len() % 4 != 0 || bytes.len() > 8192 * 4 {
        return Err(invalid());
    }
    bytes
        .chunks_exact(4)
        .map(|part| {
            let n = f32::from_le_bytes(part.try_into().unwrap()) as f64;
            if n.is_finite() {
                Ok(n)
            } else {
                Err(invalid())
            }
        })
        .collect()
}
fn cosine(a: &[f64], b: &[f64]) -> f64 {
    if a.len() != b.len() || a.is_empty() {
        return 0.;
    }
    let dot: f64 = a.iter().zip(b).map(|(a, b)| a * b).sum();
    let norm = (a.iter().map(|n| n * n).sum::<f64>() * b.iter().map(|n| n * n).sum::<f64>()).sqrt();
    if norm > 0. {
        (dot / norm).clamp(-1., 1.)
    } else {
        0.
    }
}
fn rows(db: &Connection, sql: &str, args: &[&dyn ToSql]) -> Result<Vec<Value>, AppError> {
    let mut stmt = db.prepare(sql).map_err(|_| invalid())?;
    let names: Vec<String> = stmt.column_names().iter().map(|s| s.to_string()).collect();
    let result = stmt
        .query_map(args, |row| {
            let mut object = serde_json::Map::new();
            for (index, name) in names.iter().enumerate() {
                use rusqlite::types::ValueRef;
                let value = match row.get_ref(index)? {
                    ValueRef::Null => Value::Null,
                    ValueRef::Integer(n) => json!(n),
                    ValueRef::Real(n) => json!(n),
                    ValueRef::Text(s) => json!(String::from_utf8_lossy(s)),
                    ValueRef::Blob(_) => continue,
                };
                object.insert(name.clone(), value);
            }
            Ok(Value::Object(object))
        })
        .map_err(|_| invalid())?;
    result.collect::<Result<Vec<_>, _>>().map_err(|_| invalid())
}
fn meta(db: &Connection, book: &str) -> Result<Value, AppError> {
    Ok(rows(
        db,
        "SELECT * FROM reedy_book_meta WHERE book_hash=?1",
        &[&book],
    )?
    .into_iter()
    .next()
    .unwrap_or(Value::Null))
}
fn revision(db: &Connection, key: &str) -> Result<i64, AppError> {
    Ok(db
        .query_row(
            "SELECT CAST(body AS INTEGER) FROM intelligence_values WHERE key=?1",
            [key],
            |r| r.get(0),
        )
        .optional()
        .map_err(|_| invalid())?
        .unwrap_or(0))
}
fn version(db: &Connection, book: &str) -> Result<String, AppError> {
    Ok(format!(
        "{}:{}",
        revision(db, "ai_reedy_epoch")?,
        revision(db, &format!("ai_reedy_revision:{book}"))?
    ))
}
fn advance(db: &Connection, key: &str) -> Result<(), AppError> {
    db.execute("INSERT INTO intelligence_values(key,body) VALUES(?1,'1') ON CONFLICT(key) DO UPDATE SET body=CAST(CAST(body AS INTEGER)+1 AS TEXT)",[key]).map_err(|_|invalid())?;
    Ok(())
}
fn clear_book(db: &Connection, book: &str) -> Result<(), AppError> {
    for table in [
        "reedy_book_chunk_embeddings",
        "reedy_book_chunks",
        "reedy_book_meta",
    ] {
        db.execute(&format!("DELETE FROM {table} WHERE book_hash=?1"), [book])
            .map_err(|_| invalid())?;
    }
    Ok(())
}
fn store_meta(db: &Connection, value: &Value) -> Result<(), AppError> {
    let book = field(value, "book_hash")?;
    let status = field(value, "indexing_status")?;
    if !matches!(
        status,
        "indexed" | "indexing" | "failed" | "empty_index" | "not_indexed"
    ) {
        return Err(invalid());
    }
    db.execute("INSERT INTO reedy_book_meta(book_hash,indexing_status,chunk_count,embedding_model,embedding_dim,indexed_at,error) VALUES(?1,?2,?3,?4,?5,?6,?7) ON CONFLICT(book_hash) DO UPDATE SET indexing_status=excluded.indexing_status,chunk_count=excluded.chunk_count,embedding_model=excluded.embedding_model,embedding_dim=excluded.embedding_dim,indexed_at=excluded.indexed_at,error=excluded.error",
        params![book,status,number(&value["chunk_count"],0)?,value["embedding_model"].as_str().unwrap_or(""),number(&value["embedding_dim"],0)?,value["indexed_at"].as_i64(),value["error"].as_str()]).map_err(|_| invalid())?;
    Ok(())
}
fn store_chunks(db: &Connection, incoming: &Value) -> Result<(), AppError> {
    for value in incoming
        .as_array()
        .filter(|rows| rows.len() <= 20000)
        .ok_or_else(invalid)?
    {
        let id = field(value, "id")?;
        let book = field(value, "book_hash")?;
        let text = value["text"]
            .as_str()
            .filter(|s| !s.is_empty() && s.len() <= 100000)
            .ok_or_else(invalid)?;
        // A chunk ID cannot be reused to mutate another book's citations.
        let owner: Option<String> = db
            .query_row(
                "SELECT book_hash FROM reedy_book_chunks WHERE id=?1",
                [id],
                |r| r.get(0),
            )
            .optional()
            .map_err(|_| invalid())?;
        if owner.as_deref().is_some_and(|owner| owner != book) {
            return Err(invalid());
        }
        db.execute("INSERT INTO reedy_book_chunks(id,book_hash,section_index,chapter_title,start_cfi,end_cfi,position_index,text,token_count) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9) ON CONFLICT(id) DO UPDATE SET section_index=excluded.section_index,chapter_title=excluded.chapter_title,start_cfi=excluded.start_cfi,end_cfi=excluded.end_cfi,position_index=excluded.position_index,text=excluded.text,token_count=excluded.token_count",
            params![id,book,number(&value["section_index"],0)?,value["chapter_title"].as_str(),value["start_cfi"].as_str().unwrap_or(""),value["end_cfi"].as_str().unwrap_or(""),number(&value["position_index"],0)?,text,number(&value["token_count"],0)?]).map_err(|_|invalid())?;
    }
    // Rebuild within the insert transaction; readers see either complete version.
    db.execute(
        "INSERT INTO reedy_book_chunks_fts(reedy_book_chunks_fts) VALUES('rebuild')",
        [],
    )
    .map_err(|_| invalid())?;
    Ok(())
}
fn store_embeddings(db: &Connection, incoming: &Value) -> Result<(), AppError> {
    for value in incoming
        .as_array()
        .filter(|rows| rows.len() <= 20000)
        .ok_or_else(invalid)?
    {
        let id = field(value, "chunk_id")?;
        let book = field(value, "book_hash")?;
        let owner: Option<String> = db
            .query_row(
                "SELECT book_hash FROM reedy_book_chunks WHERE id=?1",
                [id],
                |r| r.get(0),
            )
            .optional()
            .map_err(|_| invalid())?;
        if owner.as_deref() != Some(book) {
            return Err(invalid());
        }
        db.execute("INSERT INTO reedy_book_chunk_embeddings(chunk_id,book_hash,embedding) VALUES(?1,?2,?3) ON CONFLICT(chunk_id) DO UPDATE SET embedding=excluded.embedding",params![id,book,blob(&value["embedding"])?]).map_err(|_|invalid())?;
    }
    Ok(())
}
fn search(
    db: &Connection,
    book: &str,
    query: &[f64],
    text: &str,
    top: usize,
    bound: Option<f64>,
) -> Result<Value, AppError> {
    let chunks=rows(db,"SELECT * FROM reedy_book_chunks WHERE book_hash=?1 AND (?2 IS NULL OR position_index<=?2) ORDER BY position_index,id",&[&book,&bound])?;
    let chunks: HashMap<String, Value> = chunks
        .into_iter()
        .map(|row| (row["id"].as_str().unwrap().into(), row))
        .collect();
    let fetch = top * 3;
    let mut vector_hits = Vec::new();
    if !query.is_empty() {
        let mut stmt=db.prepare("SELECT chunk_id,embedding FROM reedy_book_chunk_embeddings WHERE book_hash=?1 ORDER BY chunk_id").map_err(|_|invalid())?;
        let entries = stmt
            .query_map([book], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, Vec<u8>>(1)?))
            })
            .map_err(|_| invalid())?;
        for entry in entries {
            let (id, bytes) = entry.map_err(|_| invalid())?;
            let embedded = decode(&bytes)?;
            if chunks.contains_key(&id) && query.len() == embedded.len() {
                vector_hits.push((id, 1. - cosine(query, &embedded)))
            }
        }
        vector_hits.sort_by(|a, b| a.1.total_cmp(&b.1).then_with(|| a.0.cmp(&b.0)));
        vector_hits.truncate(fetch);
    }
    // Quote literal tokens so user text never becomes an FTS expression.
    let sanitized: String = text
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || c == '_' {
                c
            } else {
                ' '
            }
        })
        .collect();
    let fts_query = sanitized
        .split_whitespace()
        .map(|part| format!("\"{part}\""))
        .collect::<Vec<_>>()
        .join(" ");
    let fts_hits = if fts_query.is_empty() {
        vec![]
    } else {
        rows(db,"SELECT c.id,bm25(reedy_book_chunks_fts) AS metric FROM reedy_book_chunks_fts JOIN reedy_book_chunks c ON c.rowid=reedy_book_chunks_fts.rowid WHERE reedy_book_chunks_fts MATCH ?1 AND c.book_hash=?2 AND (?3 IS NULL OR c.position_index<=?3) ORDER BY metric,c.position_index,c.id LIMIT ?4",&[&fts_query,&book,&bound,&(fetch as i64)])?
    };
    let mut fused = BTreeMap::<String, (f64, Option<usize>, Option<usize>)>::new();
    for (i, (id, _)) in vector_hits.iter().enumerate() {
        fused.insert(id.clone(), (1. / (60. + (i + 1) as f64), Some(i + 1), None));
    }
    for (i, row) in fts_hits.iter().enumerate() {
        let entry = fused
            .entry(row["id"].as_str().unwrap().into())
            .or_insert((0., None, None));
        entry.0 += 1. / (60. + (i + 1) as f64);
        entry.2 = Some(i + 1);
    }
    let mut fused: Vec<_> = fused.into_iter().collect();
    fused.sort_by(|a, b| b.1 .0.total_cmp(&a.1 .0).then_with(|| a.0.cmp(&b.0)));
    fused.truncate(top);
    Ok(json!(fused.into_iter().map(|(id,(score,vr,fr))|json!({"chunk":chunks[&id],"score":score,"vectorRank":vr,"ftsRank":fr})).collect::<Vec<_>>()))
}
fn scope(value: &Value) -> Result<&str, AppError> {
    let value = name(value)?;
    if matches!(value, "user" | "book" | "session") {
        Ok(value)
    } else {
        Err(invalid())
    }
}
fn write_memory(db: &Connection, value: &Value, preserve: bool) -> Result<Value, AppError> {
    let scope = scope(&value["scope"])?;
    let scope_key = field(value, "scope_key")?;
    let key = field(value, "key")?;
    let summary = value["summary"]
        .as_str()
        .filter(|s| !s.is_empty() && s.len() <= 100000)
        .ok_or_else(invalid)?;
    let existing: Option<String> = db
        .query_row(
            "SELECT id FROM reedy_memory WHERE scope=?1 AND scope_key=?2 AND key=?3",
            params![scope, scope_key, key],
            |r| r.get(0),
        )
        .optional()
        .map_err(|_| invalid())?;
    let id = existing.unwrap_or_else(|| {
        if preserve {
            value["id"].as_str().unwrap_or("").to_string()
        } else {
            uuid::Uuid::new_v4().to_string()
        }
    });
    if id.is_empty() {
        return Err(invalid());
    }
    let updated = if preserve {
        number(&value["updated_at"], now())?
    } else {
        now()
    };
    db.execute("INSERT INTO reedy_memory(id,scope,scope_key,key,summary,source_message_id,updated_at) VALUES(?1,?2,?3,?4,?5,?6,?7) ON CONFLICT(scope,scope_key,key) DO UPDATE SET summary=excluded.summary,source_message_id=excluded.source_message_id,updated_at=excluded.updated_at",params![id,scope,scope_key,key,summary,value["source_message_id"].as_str(),updated]).map_err(|_|invalid())?;
    if !value["embedding"].is_null() {
        db.execute("INSERT INTO reedy_memory_embeddings(memory_id,embedding) VALUES(?1,?2) ON CONFLICT(memory_id) DO UPDATE SET embedding=excluded.embedding",params![id,blob(&value["embedding"])?]).map_err(|_|invalid())?;
    } else {
        db.execute(
            "DELETE FROM reedy_memory_embeddings WHERE memory_id=?1",
            [&id],
        )
        .map_err(|_| invalid())?;
    }
    Ok(rows(db, "SELECT * FROM reedy_memory WHERE id=?1", &[&id])?.remove(0))
}
fn memories(db: &Connection, scope: &str, key: &str, limit: usize) -> Result<Vec<Value>, AppError> {
    rows(db,"SELECT * FROM reedy_memory WHERE scope=?1 AND scope_key=?2 ORDER BY updated_at DESC,id LIMIT ?3",&[&scope,&key,&(limit as i64)])
}
fn search_memories(
    db: &Connection,
    scope: &str,
    key: &str,
    query: &[f64],
    top: usize,
    weight: f64,
) -> Result<Value, AppError> {
    let mut list = memories(db, scope, key, if query.is_empty() { top } else { top * 3 })?;
    let now = now();
    let max_age = list
        .iter()
        .map(|r| (now - r["updated_at"].as_i64().unwrap_or(now)).max(0))
        .max()
        .unwrap_or(1)
        .max(1) as f64;
    for row in &mut list {
        let age = (now - row["updated_at"].as_i64().unwrap_or(now)).max(0) as f64;
        if query.is_empty() {
            row["score"] = json!(age / 1000.);
            row["vectorDistance"] = Value::Null;
        } else {
            let bytes: Option<Vec<u8>> = db
                .query_row(
                    "SELECT embedding FROM reedy_memory_embeddings WHERE memory_id=?1",
                    [row["id"].as_str().unwrap()],
                    |r| r.get(0),
                )
                .optional()
                .map_err(|_| invalid())?;
            let distance = if let Some(bytes) = bytes {
                1. - cosine(query, &decode(&bytes)?)
            } else {
                1.
            };
            row["score"] = json!(distance + weight * age / max_age);
            row["vectorDistance"] = json!(distance);
        }
    }
    list.sort_by(|a, b| {
        a["score"]
            .as_f64()
            .unwrap()
            .total_cmp(&b["score"].as_f64().unwrap())
    });
    list.truncate(top);
    Ok(json!(list))
}
fn metric(db: &Connection, value: &Value) -> Result<(), AppError> {
    let event = field(value, "event")?;
    let ts = number(&value["ts"], now())?;
    let payload = if value["payload"].is_null() {
        None
    } else if let Some(s) = value["payload"].as_str() {
        Some(s.to_string())
    } else {
        Some(value["payload"].to_string())
    };
    db.execute("INSERT INTO reedy_metrics(ts,event,book_hash,session_id,turn_id,message_id,app_version,schema_version,payload) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9)",params![ts,event,value["book_hash"].as_str(),value["session_id"].as_str(),value["turn_id"].as_str(),value["message_id"].as_str(),value["app_version"].as_str().unwrap_or(env!("CARGO_PKG_VERSION")),number(&value["schema_version"],1)?,payload]).map_err(|_|invalid())?;
    Ok(())
}
fn migrate(db: &Connection) -> Result<(), AppError> {
    let done: bool = db
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM intelligence_values WHERE key='ai_reedy_relational_v1')",
            [],
            |r| r.get(0),
        )
        .map_err(|_| invalid())?;
    if done {
        return Ok(());
    }
    let legacy = rows(
        db,
        "SELECT key,body FROM intelligence_values WHERE substr(key,1,6)='reedy_' ORDER BY key",
        &[],
    )?;
    // Preserve the original JSON records as a rollback archive. Mark only after all copies succeed.
    let parsed = legacy
        .iter()
        .map(|row| {
            Ok((
                row["key"].as_str().unwrap().to_string(),
                serde_json::from_str::<Value>(row["body"].as_str().unwrap())
                    .map_err(|_| invalid())?,
            ))
        })
        .collect::<Result<Vec<_>, AppError>>()?;
    for (key, value) in &parsed {
        if key.starts_with("reedy_chunks:") {
            store_chunks(db, value)?
        }
    }
    for (key, value) in &parsed {
        if key.starts_with("reedy_embeddings:") {
            store_embeddings(db, value)?
        } else if key.starts_with("reedy_meta:") {
            store_meta(db, value)?
        } else if key.starts_with("reedy_memory:") {
            for row in value.as_array().ok_or_else(invalid)? {
                write_memory(db, row, true)?;
            }
        } else if let Some(id) = key.strip_prefix("reedy_skill:") {
            let enabled = value.as_bool().ok_or_else(invalid)?;
            db.execute(
                "UPDATE reedy_skills SET enabled=?1 WHERE id=?2",
                params![enabled, id],
            )
            .map_err(|_| invalid())?;
        } else if key == "reedy_metrics:all" {
            for row in value.as_array().ok_or_else(invalid)? {
                let mut event = row["event"].clone();
                if event.is_string() {
                    event = json!({"event":event})
                }
                if event["ts"].is_null() {
                    event["ts"] = row["at"].clone()
                }
                metric(db, &event)?;
            }
        }
    }
    db.execute(
        "INSERT INTO intelligence_values(key,body) VALUES('ai_reedy_relational_v1','true')",
        [],
    )
    .map_err(|_| invalid())?;
    Ok(())
}
pub fn request(lib: &Library, channel: &str, args: &[Value]) -> Result<Value, AppError> {
    let mut db = lib.connect()?;
    db.execute_batch("PRAGMA foreign_keys=ON; CREATE TABLE IF NOT EXISTS intelligence_values(key TEXT PRIMARY KEY,body TEXT NOT NULL);").map_err(|_|invalid())?;
    let tx = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|_| invalid())?;
    tx.execute_batch(include_str!("../assets/reedy-schema.sql"))
        .map_err(|_| invalid())?;
    let defaults: Vec<Value> =
        serde_json::from_str(include_str!("../assets/reedy-skills.json")).map_err(|_| invalid())?;
    for value in defaults {
        tx.execute("INSERT INTO reedy_skills(id,name,description,instructions,tool_allowlist,builtin,enabled) VALUES(?1,?2,?3,?4,?5,?6,?7) ON CONFLICT(id) DO UPDATE SET name=excluded.name,description=excluded.description,instructions=excluded.instructions,tool_allowlist=excluded.tool_allowlist",params![field(&value,"id")?,field(&value,"name")?,field(&value,"description")?,field(&value,"instructions")?,if value["tool_allowlist"].is_null(){None}else{Some(value["tool_allowlist"].to_string())},true,value["enabled"].as_bool().unwrap_or(true)]).map_err(|_|invalid())?;
    }
    migrate(&tx)?;
    let result = dispatch(&tx, channel, args)?;
    let mut changed = std::collections::BTreeSet::new();
    match channel {
        "reedy:clear-book" => {
            changed.insert(name(&args[0])?.to_string());
        }
        "reedy:store-meta" | "reedy:replace-index" => {
            changed.insert(field(&args[0], "book_hash")?.to_string());
        }
        "reedy:store-chunks" | "reedy:store-embeddings" => {
            for row in args[0].as_array().ok_or_else(invalid)? {
                changed.insert(field(row, "book_hash")?.to_string());
            }
        }
        "reedy:wipe-all" => {
            advance(&tx, "ai_reedy_epoch")?;
        }
        _ => {}
    }
    for book in changed {
        advance(&tx, &format!("ai_reedy_revision:{book}"))?;
    }
    tx.commit().map_err(|_| invalid())?;
    Ok(result)
}
fn dispatch(db: &Connection, channel: &str, args: &[Value]) -> Result<Value, AppError> {
    let get = |i: usize| args.get(i).ok_or_else(invalid);
    let book = || name(get(0)?);
    match channel {
        "reedy:get-meta" => meta(db, book()?),
        "reedy:index-snapshot" => {
            Ok(json!({"meta":meta(db,book()?)?,"version":version(db,book()?)?}))
        }
        "reedy:replace-index" => {
            let metadata = get(0)?;
            let book = field(metadata, "book_hash")?;
            if name(get(3)?)? != version(db, book)? {
                return Err(AppError::new(
                    "REEDY_INDEX_CONFLICT",
                    "索引已在其他窗口更改，请重新索引",
                    true,
                ));
            }
            let chunks = get(1)?.as_array().ok_or_else(invalid)?;
            let embeddings = get(2)?.as_array().ok_or_else(invalid)?;
            if chunks
                .iter()
                .chain(embeddings.iter())
                .any(|row| row["book_hash"] != book)
                || metadata["chunk_count"].as_u64() != Some(chunks.len() as u64)
            {
                return Err(invalid());
            }
            if !matches!(
                metadata["indexing_status"].as_str(),
                Some("indexed" | "empty_index")
            ) {
                return Err(invalid());
            }
            let dim = number(&metadata["embedding_dim"], 0)? as usize;
            if (chunks.is_empty()) != (metadata["indexing_status"] == "empty_index")
                || (dim == 0 && !embeddings.is_empty())
                || (dim > 0
                    && (embeddings.len() != chunks.len()
                        || embeddings.iter().any(|row| {
                            row["embedding"]
                                .as_array()
                                .is_none_or(|embedding| embedding.len() != dim)
                        })))
            {
                return Err(invalid());
            }
            clear_book(db, book)?;
            store_chunks(db, get(1)?)?;
            store_embeddings(db, get(2)?)?;
            let stored_chunks: i64 = db
                .query_row(
                    "SELECT count(*) FROM reedy_book_chunks WHERE book_hash=?1",
                    [book],
                    |row| row.get(0),
                )
                .map_err(|_| invalid())?;
            let stored_embeddings: i64 = db
                .query_row(
                    "SELECT count(*) FROM reedy_book_chunk_embeddings WHERE book_hash=?1",
                    [book],
                    |row| row.get(0),
                )
                .map_err(|_| invalid())?;
            if stored_chunks as usize != chunks.len()
                || stored_embeddings as usize != embeddings.len()
            {
                return Err(invalid());
            }
            store_meta(db, metadata)?;
            Ok(Value::Null)
        }
        "reedy:is-indexed" => Ok(json!(meta(db, book()?)?["indexing_status"] == "indexed")),
        "reedy:get-chunks" => Ok(json!(rows(
            db,
            "SELECT * FROM reedy_book_chunks WHERE book_hash=?1 ORDER BY position_index,id",
            &[&book()?]
        )?)),
        "reedy:store-meta" => {
            store_meta(db, get(0)?)?;
            Ok(Value::Null)
        }
        "reedy:store-chunks" => {
            store_chunks(db, get(0)?)?;
            Ok(Value::Null)
        }
        "reedy:store-embeddings" => {
            store_embeddings(db, get(0)?)?;
            Ok(Value::Null)
        }
        "reedy:clear-book" => {
            clear_book(db, book()?)?;
            db.execute(
                "INSERT INTO reedy_book_chunks_fts(reedy_book_chunks_fts) VALUES('rebuild')",
                [],
            )
            .map_err(|_| invalid())?;
            Ok(Value::Null)
        }
        "reedy:search" => {
            let top = get(3)?.as_u64().filter(|n| *n <= 50).ok_or_else(invalid)? as usize;
            let bound = args
                .get(4)
                .filter(|v| !v.is_null())
                .map(|v| {
                    v.as_f64()
                        .filter(|n| n.is_finite() && *n >= 0.)
                        .ok_or_else(invalid)
                })
                .transpose()?;
            search(
                db,
                book()?,
                &vector(get(1)?)?,
                get(2)?
                    .as_str()
                    .filter(|s| s.len() <= 10000)
                    .ok_or_else(invalid)?,
                top,
                bound,
            )
        }
        "reedy:write-memory" => write_memory(db, get(0)?, false),
        "reedy:list-memories" => Ok(json!(memories(
            db,
            scope(get(0)?)?,
            name(get(1)?)?,
            get(2)?
                .as_u64()
                .filter(|n| *n <= 1000)
                .ok_or_else(invalid)? as usize
        )?)),
        "reedy:search-memories" => {
            let query = if get(2)?.is_null() {
                vec![]
            } else {
                vector(get(2)?)?
            };
            let top = get(3)?
                .as_u64()
                .filter(|n| *n <= 1000)
                .ok_or_else(invalid)?
                .max(1) as usize;
            let weight = args
                .get(4)
                .filter(|v| !v.is_null())
                .map(|v| {
                    v.as_f64()
                        .filter(|n| n.is_finite() && *n >= 0.)
                        .ok_or_else(invalid)
                })
                .transpose()?
                .unwrap_or(0.1);
            search_memories(db, scope(get(0)?)?, name(get(1)?)?, &query, top, weight)
        }
        "reedy:delete-memory" => Ok(json!(
            db.execute("DELETE FROM reedy_memory WHERE id=?1", [book()?])
                .map_err(|_| invalid())?
                > 0
        )),
        "reedy:list-skills" => {
            let mut list = rows(db, "SELECT * FROM reedy_skills ORDER BY id", &[])?;
            for row in &mut list {
                row["enabled"] = json!(row["enabled"] == 1);
                row["builtin"] = json!(row["builtin"] == 1);
                if let Some(text) = row["tool_allowlist"].as_str() {
                    row["tool_allowlist"] = serde_json::from_str(text).map_err(|_| invalid())?
                }
            }
            Ok(json!(list))
        }
        "reedy:toggle-skill" => {
            let enabled = get(1)?.as_bool().ok_or_else(invalid)?;
            if db
                .execute(
                    "UPDATE reedy_skills SET enabled=?1 WHERE id=?2",
                    params![enabled, book()?],
                )
                .map_err(|_| invalid())?
                != 1
            {
                return Err(invalid());
            }
            Ok(Value::Null)
        }
        "reedy:record-metric" => {
            metric(db, get(0)?)?;
            Ok(Value::Null)
        }
        "reedy:export-metrics" => Ok(json!(rows(
            db,
            "SELECT * FROM reedy_metrics WHERE ts>=?1 ORDER BY ts DESC,id DESC",
            &[&args.first().and_then(Value::as_i64).unwrap_or(0)]
        )?)),
        "reedy:destroy" => Ok(Value::Null),
        "reedy:wipe-all" => {
            for table in [
                "reedy_book_chunk_embeddings",
                "reedy_book_chunks",
                "reedy_book_meta",
                "reedy_memory_embeddings",
                "reedy_memory",
                "reedy_skills",
                "reedy_metrics",
            ] {
                db.execute(&format!("DELETE FROM {table}"), [])
                    .map_err(|_| invalid())?;
            }
            db.execute(
                "INSERT INTO reedy_book_chunks_fts(reedy_book_chunks_fts) VALUES('rebuild')",
                [],
            )
            .map_err(|_| invalid())?;
            db.execute(
                "DELETE FROM intelligence_values WHERE substr(key,1,6)='reedy_'",
                [],
            )
            .map_err(|_| invalid())?;
            Ok(Value::Null)
        }
        _ => Err(invalid()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn chunk(id: &str, book: &str, position: i64, text: &str) -> Value {
        json!({"id":id,"book_hash":book,"section_index":position,"position_index":position,"text":text,"token_count":5,"chapter_title":"Chapter","start_cfi":format!("epubcfi(/6/{position})"),"end_cfi":"end"})
    }
    fn metadata(book: &str, count: usize) -> Value {
        json!({"book_hash":book,"indexing_status":"indexed","chunk_count":count,"embedding_model":"fixture","embedding_dim":0,"indexed_at":123})
    }
    fn call(lib: &Library, channel: &str, args: &[Value]) -> Value {
        request(lib, channel, args).unwrap()
    }
    fn snapshot(lib: &Library, book: &str) -> Value {
        call(lib, "reedy:index-snapshot", &[json!(book)])["version"].clone()
    }
    #[test]
    fn fts_bm25_and_vector_ranks_are_independently_fused_and_spoiler_filtered() {
        let dir = tempfile::tempdir().unwrap();
        let lib = Library::open(dir.path()).unwrap();
        let data = json!([
            chunk("text", "book", 1, "rabbit rabbit rabbit"),
            chunk("semantic", "book", 2, "different content"),
            chunk("later", "book", 100, "rabbit ending"),
            chunk("other", "other", 0, "rabbit")
        ]);
        call(&lib, "reedy:store-chunks", &[data]);
        call(
            &lib,
            "reedy:store-embeddings",
            &[
                json!([{"chunk_id":"text","book_hash":"book","embedding":[0.,1.]},{"chunk_id":"semantic","book_hash":"book","embedding":[1.,0.]},{"chunk_id":"later","book_hash":"book","embedding":[1.,0.]}]),
            ],
        );
        let results = call(
            &lib,
            "reedy:search",
            &[
                json!("book"),
                json!([1., 0.]),
                json!("rabbit"),
                json!(5),
                json!(10),
            ],
        );
        assert_eq!(results.as_array().unwrap().len(), 2);
        assert_eq!(results[0]["chunk"]["id"], "text");
        assert_eq!(results[0]["vectorRank"], 2);
        assert_eq!(results[0]["ftsRank"], 1);
        assert!((results[0]["score"].as_f64().unwrap() - (1. / 61. + 1. / 62.)).abs() < 1e-12);
        assert_eq!(results[1]["chunk"]["id"], "semantic");
        assert!(results[1]["ftsRank"].is_null());
        assert_eq!(results[1]["vectorRank"], 1);
        let keywords = call(
            &lib,
            "reedy:search",
            &[
                json!("book"),
                json!([]),
                json!("rabbit"),
                json!(5),
                json!(10),
            ],
        );
        assert_eq!(keywords.as_array().unwrap().len(), 1);
        assert!(keywords[0]["vectorRank"].is_null());
        assert_eq!(keywords[0]["chunk"]["start_cfi"], "epubcfi(/6/1)");
        let mismatch = call(
            &lib,
            "reedy:search",
            &[json!("book"), json!([1.]), json!(""), json!(5)],
        );
        assert!(mismatch.as_array().unwrap().is_empty());
    }
    #[test]
    fn multi_book_writes_and_fts_roll_back_on_a_late_failure() {
        let dir = tempfile::tempdir().unwrap();
        let lib = Library::open(dir.path()).unwrap();
        call(&lib, "reedy:get-chunks", &[json!("one")]);
        lib.connect().unwrap().execute_batch("CREATE TRIGGER fixture_fail BEFORE INSERT ON reedy_book_chunks WHEN NEW.id='fail' BEGIN SELECT RAISE(ABORT,'fixture'); END;").unwrap();
        assert!(request(
            &lib,
            "reedy:store-chunks",
            &[json!([
                chunk("first", "one", 1, "rabbit"),
                chunk("fail", "two", 2, "rabbit")
            ])]
        )
        .is_err());
        assert!(call(&lib, "reedy:get-chunks", &[json!("one")])
            .as_array()
            .unwrap()
            .is_empty());
        assert!(call(
            &lib,
            "reedy:search",
            &[json!("one"), json!([]), json!("rabbit"), json!(5)]
        )
        .as_array()
        .unwrap()
        .is_empty());
    }
    #[test]
    fn replacement_is_atomic_and_rejects_late_results_after_clear_and_wipe() {
        let dir = tempfile::tempdir().unwrap();
        let lib = Library::open(dir.path()).unwrap();
        let first = snapshot(&lib, "book");
        call(
            &lib,
            "reedy:replace-index",
            &[
                metadata("book", 1),
                json!([chunk("old", "book", 1, "rabbit")]),
                json!([]),
                first,
            ],
        );
        let version = snapshot(&lib, "book");
        let mut semantic_meta = metadata("book", 1);
        semantic_meta["embedding_dim"] = json!(2);
        assert!(request(
            &lib,
            "reedy:replace-index",
            &[
                semantic_meta,
                json!([chunk("new", "book", 2, "new text")]),
                json!([{"chunk_id":"missing","book_hash":"book","embedding":[1.,0.]}]),
                version.clone()
            ]
        )
        .is_err());
        assert_eq!(
            call(&lib, "reedy:get-chunks", &[json!("book")])[0]["id"],
            "old"
        );
        assert_eq!(snapshot(&lib, "book"), version);
        call(
            &lib,
            "reedy:replace-index",
            &[
                metadata("book", 1),
                json!([chunk("new", "book", 2, "fresh content")]),
                json!([]),
                version.clone(),
            ],
        );
        assert_eq!(
            call(&lib, "reedy:get-chunks", &[json!("book")])[0]["id"],
            "new"
        );
        assert!(call(
            &lib,
            "reedy:search",
            &[json!("book"), json!([]), json!("rabbit"), json!(5)]
        )
        .as_array()
        .unwrap()
        .is_empty());
        assert!(request(
            &lib,
            "reedy:replace-index",
            &[metadata("book", 0), json!([]), json!([]), version]
        )
        .is_err());
        let version = snapshot(&lib, "book");
        call(&lib, "reedy:clear-book", &[json!("book")]);
        assert!(request(
            &lib,
            "reedy:replace-index",
            &[metadata("book", 0), json!([]), json!([]), version]
        )
        .is_err());
        let version = snapshot(&lib, "empty");
        call(&lib, "reedy:wipe-all", &[]);
        assert!(request(
            &lib,
            "reedy:replace-index",
            &[metadata("empty", 0), json!([]), json!([]), version]
        )
        .is_err());
    }
    #[test]
    fn memory_updates_use_the_same_id_and_vectors_transactionally() {
        let dir = tempfile::tempdir().unwrap();
        let lib = Library::open(dir.path()).unwrap();
        let input = json!({"scope":"book","scope_key":"book","key":"preference","summary":"old","embedding":[1.,0.]});
        let old = call(&lib, "reedy:write-memory", &[input.clone()]);
        let mut updated = input;
        updated["summary"] = json!("new");
        updated["embedding"] = json!([0., 1.]);
        let next = call(&lib, "reedy:write-memory", &[updated.clone()]);
        assert_eq!(old["id"], next["id"]);
        let hits = call(
            &lib,
            "reedy:search-memories",
            &[
                json!("book"),
                json!("book"),
                json!([0., 1.]),
                json!(5),
                json!(0),
            ],
        );
        assert_eq!(hits[0]["vectorDistance"], 0.);
        assert_eq!(hits[0]["summary"], "new");
        updated["summary"] = json!("must roll back");
        updated["embedding"] = json!(["invalid"]);
        assert!(request(&lib, "reedy:write-memory", &[updated]).is_err());
        assert_eq!(
            call(
                &lib,
                "reedy:list-memories",
                &[json!("book"), json!("book"), json!(10)]
            )[0]["summary"],
            "new"
        );
        assert_eq!(
            call(&lib, "reedy:delete-memory", &[old["id"].clone()]),
            true
        );
        let db = lib.connect().unwrap();
        assert_eq!(
            db.query_row("SELECT count(*) FROM reedy_memory_embeddings", [], |r| r
                .get::<_, i64>(0))
                .unwrap(),
            0
        );
    }
    #[test]
    fn legacy_migration_preserves_records_and_is_retryable_after_failure() {
        let dir = tempfile::tempdir().unwrap();
        let lib = Library::open(dir.path()).unwrap();
        crate::intelligence_store::value(
            &lib,
            "reedy_chunks:book",
            Some(json!([chunk("old", "book", 1, "legacy rabbit")])),
            false,
        )
        .unwrap();
        crate::intelligence_store::value(
            &lib,
            "reedy_embeddings:book",
            Some(json!([{"chunk_id":"old","book_hash":"book","embedding":["bad"]}])),
            false,
        )
        .unwrap();
        assert!(request(&lib, "reedy:get-meta", &[json!("book")]).is_err());
        assert!(
            crate::intelligence_store::value(&lib, "ai_reedy_relational_v1", None, false)
                .unwrap()
                .is_null()
        );
        crate::intelligence_store::value(
            &lib,
            "reedy_embeddings:book",
            Some(json!([{"chunk_id":"old","book_hash":"book","embedding":[1.,0.]}])),
            false,
        )
        .unwrap();
        crate::intelligence_store::value(&lib, "reedy_meta:book", Some(metadata("book", 1)), false)
            .unwrap();
        crate::intelligence_store::value(
            &lib,
            "reedy_skill:quote-finder",
            Some(json!(false)),
            false,
        )
        .unwrap();
        assert_eq!(
            call(&lib, "reedy:get-chunks", &[json!("book")])[0]["id"],
            "old"
        );
        let reopened = Library::open(dir.path()).unwrap();
        assert_eq!(call(&reopened, "reedy:is-indexed", &[json!("book")]), true);
        assert_eq!(
            call(&reopened, "reedy:list-skills", &[])
                .as_array()
                .unwrap()
                .iter()
                .find(|s| s["id"] == "quote-finder")
                .unwrap()["enabled"],
            false
        );
        assert!(
            !crate::intelligence_store::value(&lib, "reedy_chunks:book", None, false)
                .unwrap()
                .is_null()
        );
    }
    #[test]
    fn concurrent_connections_do_not_lose_memory_or_metrics_and_export_original_dtos() {
        let dir = tempfile::tempdir().unwrap();
        let lib = Library::open(dir.path()).unwrap();
        call(&lib, "reedy:list-skills", &[]);
        let threads:Vec<_>=(0..8).map(|i|{let path=dir.path().to_path_buf();std::thread::spawn(move||{let lib=Library::open(&path).unwrap();call(&lib,"reedy:write-memory",&[json!({"scope":"user","scope_key":"user","key":format!("key{i}"),"summary":"memory"})]);call(&lib,"reedy:record-metric",&[json!({"ts":100+i,"event":"fixture","book_hash":"book","payload":{"index":i}})]);})}).collect();
        for thread in threads {
            thread.join().unwrap();
        }
        assert_eq!(
            call(
                &lib,
                "reedy:list-memories",
                &[json!("user"), json!("user"), json!(100)]
            )
            .as_array()
            .unwrap()
            .len(),
            8
        );
        let metrics = call(&lib, "reedy:export-metrics", &[json!(104)]);
        assert_eq!(metrics.as_array().unwrap().len(), 4);
        assert_eq!(metrics[0]["ts"], 107);
        assert_eq!(metrics[0]["event"], "fixture");
        assert!(metrics[0]["payload"].is_string());
    }
}
