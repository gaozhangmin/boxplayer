//! Parallel disjoint ranges with individual durable checkpoints. No remote URLs in SQLite.
use super::{
    download::{disk, failure, open_http, parse_range, strong_etag, Downloads, Task},
    limits::Limiter,
};
use crate::{gateway::ResolvedMedia, settings::AppError};
use futures_util::{stream::FuturesUnordered, StreamExt};
use reqwest::header::{CONTENT_LENGTH, CONTENT_RANGE, ETAG};
use rusqlite::params;
use std::{
    fs::OpenOptions,
    io::{Seek, SeekFrom, Write},
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio_util::sync::CancellationToken;
#[derive(Clone)]
struct Part {
    index: u32,
    start: u64,
    length: u64,
    done: u64,
}
pub(super) async fn copy(
    store: &Downloads,
    task: &mut Task,
    media: &ResolvedMedia,
    cancel: &CancellationToken,
    throttle: Arc<Limiter>,
    global: Option<Arc<Limiter>>,
    threads: u32,
) -> Result<bool, AppError> {
    let probe = open_http(media, Some("bytes=0-0".into()), None, cancel).await?;
    if probe.status().as_u16() == 200 {
        reset_checkpoint(store, task)?;
        return Ok(false);
    }
    if matches!(probe.status().as_u16(), 401 | 403) {
        return Err(failure(
            "TRANSFER_LINK_EXPIRED",
            "下载地址或授权已过期，需要重新取链",
        ));
    }
    if probe.status().as_u16() != 206 {
        return Err(failure("TRANSFER_RANGE", "下载分片探测失败"));
    }
    let (start, end, total) = parse_range(
        probe
            .headers()
            .get(CONTENT_RANGE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or(""),
    )?;
    if start != 0 || end != 0 || total != task.size {
        return Err(failure("TRANSFER_RANGE", "下载探测长度与文件不一致"));
    }
    let validator = probe
        .headers()
        .get(ETAG)
        .and_then(|v| v.to_str().ok())
        .filter(|v| strong_etag(v))
        .map(str::to_owned);
    drop(probe);
    let Some(validator) = validator else {
        reset_checkpoint(store, task)?;
        return Ok(false);
    };
    let path = store.part(&task.id);
    if path
        .symlink_metadata()
        .is_ok_and(|meta| !meta.file_type().is_file())
    {
        return Err(failure("TRANSFER_STORAGE", "下载临时文件类型无效"));
    }
    let file = OpenOptions::new()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(&path)
        .map_err(disk)?;
    let current_length = file.metadata().map_err(disk)?.len();
    let mut parts: Vec<Part> = {
        let db = store.database.lock().unwrap();
        let mut query=db.prepare("SELECT part_index,start_byte,length,done FROM transfer_chunks WHERE task_id=?1 ORDER BY part_index").map_err(disk)?;
        let rows = query
            .query_map([&task.id], |row| {
                Ok(Part {
                    index: row.get(0)?,
                    start: row.get(1)?,
                    length: row.get(2)?,
                    done: row.get(3)?,
                })
            })
            .map_err(disk)?;
        rows.collect::<Result<_, _>>().map_err(disk)?
    };
    let mut next = 0;
    let valid = parts.iter().all(|part| {
        let correct = part.start == next && part.length > 0 && part.done <= part.length;
        next = next.saturating_add(part.length);
        correct
    }) && next == task.size;
    if task.etag.as_deref() != Some(&validator) || current_length != task.size || !valid {
        if !parts.is_empty() {
            reset_checkpoint(store, task)?;
        }
        file.set_len(0).map_err(disk)?;
        file.set_len(task.size).map_err(disk)?;
        file.sync_all().map_err(disk)?;
        let count = (threads.clamp(1, 32) as u64).min(task.size);
        let chunk = task.size.div_ceil(count);
        parts = (0..count)
            .filter_map(|index| {
                let start = index * chunk;
                (start < task.size).then(|| Part {
                    index: index as u32,
                    start,
                    length: chunk.min(task.size - start),
                    done: 0,
                })
            })
            .collect();
        let mut db = store.database.lock().unwrap();
        let tx = db.transaction().map_err(disk)?;
        tx.execute("DELETE FROM transfer_chunks WHERE task_id=?1", [&task.id])
            .map_err(disk)?;
        for part in &parts {
            tx.execute(
                "INSERT INTO transfer_chunks VALUES (?1,?2,?3,?4,0)",
                params![task.id, part.index, part.start, part.length],
            )
            .map_err(disk)?;
        }
        tx.commit().map_err(disk)?;
    }
    task.etag = Some(validator.clone());
    task.offset = parts.iter().map(|part| part.done).sum();
    store.save(task)?;
    let file = Arc::new(Mutex::new(file));
    let siblings = cancel.child_token();
    let mut work = FuturesUnordered::new();
    let permits = Arc::new(tokio::sync::Semaphore::new(threads.clamp(1, 32) as usize));
    for part in parts.into_iter().filter(|part| part.done < part.length) {
        let file = file.clone();
        let throttle = throttle.clone();
        let global = global.clone();
        let validator = validator.clone();
        let token = siblings.clone();
        let id = task.id.clone();
        let permits = permits.clone();
        work.push(async move{
   let _permit=tokio::select!{_=token.cancelled()=>return Err(failure("TRANSFER_PAUSED","下载已暂停")),permit=permits.acquire()=>permit.map_err(|_|failure("TRANSFER_STATE","下载分片调度已关闭"))?};
   let mut offset=part.done;let begin=part.start+offset;let end=part.start+part.length-1;
   let response=open_http(media,Some(format!("bytes={begin}-{end}")),Some(&validator),&token).await?;
   if matches!(response.status().as_u16(),401|403){return Err(failure("TRANSFER_LINK_EXPIRED","下载分片授权已过期"))}
   if response.status().as_u16()!=206{return Err(failure("TRANSFER_RANGE","下载中途不再支持分片，请从头重试"))}
   if response.headers().get(ETAG).and_then(|v|v.to_str().ok())!=Some(&validator)||parse_range(response.headers().get(CONTENT_RANGE).and_then(|v|v.to_str().ok()).unwrap_or(""))?!=(begin,end,total){return Err(failure("TRANSFER_RANGE","下载分片版本或偏移不一致"))}
   if response.headers().get("content-encoding").is_some_and(|v|v!="identity")||response.headers().get(CONTENT_LENGTH).is_some_and(|v|v.to_str().ok().and_then(|v|v.parse::<u64>().ok())!=Some(end-begin+1)){return Err(failure("TRANSFER_LENGTH","下载分片长度无效"))}
   let mut stream=response.bytes_stream();
   loop{
    let next=tokio::select!{_=token.cancelled()=>return Err(failure("TRANSFER_PAUSED","下载已暂停")),value=tokio::time::timeout(Duration::from_secs(30),stream.next())=>value.map_err(|_|failure("TRANSFER_TIMEOUT","下载分片超时"))?};let Some(bytes)=next else{break};let bytes=bytes.map_err(|_|failure("TRANSFER_NETWORK","下载分片中断"))?;
    if bytes.len() as u64>part.length-offset{return Err(failure("TRANSFER_LENGTH","下载分片超过预期长度"))}
    if !throttle.consume(bytes.len(),&token).await{return Err(failure("TRANSFER_PAUSED","下载已暂停"))}if let Some(global)=&global{if !global.consume(bytes.len(),&token).await{return Err(failure("TRANSFER_PAUSED","下载已暂停"))}}
    {let mut file=file.lock().unwrap();file.seek(SeekFrom::Start(part.start+offset)).map_err(disk)?;file.write_all(&bytes).map_err(disk)?;file.sync_data().map_err(disk)?;}offset+=bytes.len() as u64;
    let mut db=store.database.lock().unwrap();let tx=db.transaction().map_err(disk)?;tx.execute("UPDATE transfer_chunks SET done=?3 WHERE task_id=?1 AND part_index=?2",params![id,part.index,offset]).map_err(disk)?;
    let mut current:Task=serde_json::from_str(&tx.query_row("SELECT record FROM transfer_tasks WHERE id=?1",[&id],|row|row.get::<_,String>(0)).map_err(disk)?).map_err(disk)?;current.offset=tx.query_row("SELECT SUM(done) FROM transfer_chunks WHERE task_id=?1",[&id],|row|row.get(0)).map_err(disk)?;
    tx.execute("UPDATE transfer_tasks SET record=?2 WHERE id=?1",params![id,serde_json::to_string(&current).map_err(disk)?]).map_err(disk)?;tx.execute("UPDATE transfer_meta SET value=CAST(value AS INTEGER)+1 WHERE key='sequence'",[]).map_err(disk)?;tx.commit().map_err(disk)?;
   }
   if offset!=part.length{return Err(failure("TRANSFER_LENGTH","下载分片不完整"))}Ok::<(),AppError>(())
  });
    }
    let mut failure = None;
    while let Some(result) = work.next().await {
        if let Err(error) = result {
            if failure.is_none() {
                failure = Some(error);
                siblings.cancel();
            }
        }
    }
    *task = store.get(&task.id)?;
    if let Some(error) = failure {
        return Err(error);
    }
    file.lock().unwrap().sync_all().map_err(disk)?;
    if task.offset != task.size {
        return Err(failure_fn());
    }
    Ok(true)
}
fn reset_checkpoint(store: &Downloads, task: &mut Task) -> Result<(), AppError> {
    // A crash between these steps must leave the old manifest unusable.
    task.offset = 0;
    task.etag = None;
    store.save(task)?;
    store
        .database
        .lock()
        .map_err(disk)?
        .execute("DELETE FROM transfer_chunks WHERE task_id=?1", [&task.id])
        .map_err(disk)?;
    Ok(())
}

fn failure_fn() -> AppError {
    failure("TRANSFER_LENGTH", "下载分片总长度不完整")
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{
        body::{Body, Bytes},
        extract::State,
        http::{HeaderMap, Response},
        routing::get,
        Router,
    };
    use std::sync::atomic::{AtomicUsize, Ordering};
    #[derive(Clone)]
    struct Fixture {
        bytes: Arc<Vec<u8>>,
        active: Arc<AtomicUsize>,
        peak: Arc<AtomicUsize>,
        requests: Arc<Mutex<Vec<String>>>,
        validators: Arc<Mutex<Vec<Option<String>>>>,
        no_range: bool,
    }
    async fn route(State(f): State<Fixture>, headers: HeaderMap) -> Response<Body> {
        f.validators.lock().unwrap().push(headers.get("if-range").map(|v| v.to_str().unwrap().to_owned()));
        let range = headers
            .get("range")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .to_string();
        f.requests.lock().unwrap().push(range.clone());
        let (start, end) = if f.no_range {
            (0, f.bytes.len() - 1)
        } else {
            let (a, b) = range
                .strip_prefix("bytes=")
                .unwrap()
                .split_once('-')
                .unwrap();
            (
                a.parse::<usize>().unwrap(),
                b.parse::<usize>().unwrap_or(f.bytes.len() - 1),
            )
        };
        let count = f.active.fetch_add(1, Ordering::SeqCst) + 1;
        f.peak.fetch_max(count, Ordering::SeqCst);
        struct Guard(Arc<AtomicUsize>);
        impl Drop for Guard {
            fn drop(&mut self) {
                self.0.fetch_sub(1, Ordering::SeqCst);
            }
        }
        let state = (start, end, f.bytes.clone(), Guard(f.active.clone()));
        let body = Body::from_stream(futures_util::stream::unfold(
            state,
            |(offset, end, bytes, guard)| async move {
                if offset > end {
                    return None;
                }
                tokio::time::sleep(Duration::from_millis(5)).await;
                let next = (offset + 32768).min(end + 1);
                Some((
                    Ok::<_, std::io::Error>(Bytes::copy_from_slice(&bytes[offset..next])),
                    (next, end, bytes, guard),
                ))
            },
        ));
        let response = Response::builder()
            .status(if f.no_range { 200 } else { 206 })
            .header("etag", "\"parts-v1\"")
            .header("content-length", end - start + 1);
        let response = if f.no_range {
            response
        } else {
            response.header(
                "content-range",
                format!("bytes {start}-{end}/{}", f.bytes.len()),
            )
        };
        response.body(body).unwrap()
    }
    async fn fixture(no_range: bool) -> (Fixture, ResolvedMedia, tokio::task::JoinHandle<()>) {
        let f = Fixture {
            bytes: Arc::new((0..2 * 1024 * 1024).map(|i| (i % 251) as u8).collect()),
            active: Default::default(),
            peak: Default::default(),
            requests: Default::default(),
            validators: Default::default(),
            no_range,
        };
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let media = ResolvedMedia {
            schema_version: 1,
            source_id: "source".into(),
            account_id: "account".into(),
            file_id: "file".into(),
            url: format!("http://{}/", listener.local_addr().unwrap()),
            headers: Default::default(),
            expires_at: None,
        };
        let router = Router::new().route("/", get(route)).with_state(f.clone());
        let server = tokio::spawn(async { axum::serve(listener, router).await.unwrap() });
        (f, media, server)
    }
    #[tokio::test]
    async fn parallel_ranges_and_no_range_fallback_produce_exact_file() {
        for no_range in [false, true] {
            let dir = tempfile::tempdir().unwrap();
            let store = Downloads::open(&dir.path().join("state")).unwrap();
            let (f, media, server) = fixture(no_range).await;
            let task = store
                .enqueue(
                    "account",
                    "source",
                    "file",
                    &dir.path().join("output"),
                    f.bytes.len() as u64,
                    None,
                )
                .unwrap();
            let done = store
                .run_configured(&task.id, &media, CancellationToken::new(), None, None, 4)
                .await
                .unwrap();
            assert_eq!(done.status, super::super::download::Status::Completed);
            assert_eq!(std::fs::read(task.destination).unwrap(), *f.bytes);
            assert_eq!(f.validators.lock().unwrap()[0], None, "unconditional range probe must omit If-Range");
            if !no_range {
                assert!(f.peak.load(Ordering::SeqCst) >= 2);
                let db = store.database.lock().unwrap();
                let count: i64 = db
                    .query_row("SELECT COUNT(*) FROM transfer_chunks", [], |row| row.get(0))
                    .unwrap();
                assert_eq!(count, 4);
            }
            server.abort();
        }
    }
    #[tokio::test]
    async fn serial_checkpoint_survives_reopen_with_parallel_downloads_enabled() {
        let dir = tempfile::tempdir().unwrap();
        let (f, media, server) = fixture(false).await;
        let store = Downloads::open(&dir.path().join("state")).unwrap();
        let mut task = store.enqueue("account", "source", "file", &dir.path().join("output"), f.bytes.len() as u64, None).unwrap();
        let offset = 65536usize;
        std::fs::write(store.part(&task.id), &f.bytes[..offset]).unwrap();
        task.offset = offset as u64;
        task.etag = Some("\"parts-v1\"".into());
        task.status = super::super::download::Status::Paused;
        store.save(&task).unwrap();
        drop(store);
        let store = Downloads::open(&dir.path().join("state")).unwrap();
        store.run_configured(&task.id, &media, CancellationToken::new(), None, None, 4).await.unwrap();
        assert_eq!(std::fs::read(&task.destination).unwrap(), *f.bytes);
        assert_eq!(f.requests.lock().unwrap().as_slice(), ["bytes=65536-"]);
        assert_eq!(f.validators.lock().unwrap()[0].as_deref(), Some("\"parts-v1\""));
        server.abort();
    }

    #[tokio::test]
    async fn paused_segments_resume_only_missing_bytes_with_one_thread() {
        let dir = tempfile::tempdir().unwrap();
        let store = Arc::new(Downloads::open(&dir.path().join("state")).unwrap());
        let (f, media, server) = fixture(false).await;
        let task = store
            .enqueue(
                "account",
                "source",
                "file",
                &dir.path().join("output"),
                f.bytes.len() as u64,
                None,
            )
            .unwrap();
        let cancel = CancellationToken::new();
        let worker = {
            let store = store.clone();
            let media = media.clone();
            let id = task.id.clone();
            let cancel = cancel.clone();
            tokio::spawn(async move {
                store
                    .run_configured(&id, &media, cancel, None, None, 4)
                    .await
            })
        };
        tokio::time::timeout(Duration::from_secs(5), async {
            loop {
                let has_non_prefix = store.database.lock().unwrap().query_row(
                    "SELECT EXISTS(SELECT 1 FROM transfer_chunks
                      WHERE task_id=?1 AND part_index>0 AND done>0)",
                    [&task.id],
                    |row| row.get::<_, bool>(0),
                ).unwrap();
                if has_non_prefix {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
        }).await.unwrap();
        cancel.cancel();
        let paused = worker.await.unwrap().unwrap();
        assert_eq!(paused.status, super::super::download::Status::Paused);
        assert!(paused.offset > 0 && paused.offset < task.size);
        let mut missing_ranges = {
            let db = store.database.lock().unwrap();
            let mut query = db.prepare(
                "SELECT start_byte, length, done FROM transfer_chunks WHERE task_id=?1 AND done<length",
            ).unwrap();
            let rows = query.query_map([&task.id], |row| {
                let (start, length, done): (u64, u64, u64) =
                    (row.get(0)?, row.get(1)?, row.get(2)?);
                Ok(format!("bytes={}-{}", start + done, start + length - 1))
            }).unwrap();
            rows.collect::<Result<Vec<_>, _>>().unwrap()
        };
        missing_ranges.sort();
        assert!(!missing_ranges.is_empty());

        let before = f.requests.lock().unwrap().len();
        store
            .run_configured(&task.id, &media, CancellationToken::new(), None, None, 1)
            .await
            .unwrap();
        assert!(
            std::fs::read(&task.destination).unwrap().as_slice() == f.bytes.as_slice(),
            "resumed download differs from the original content"
        );
        let ranges = f.requests.lock().unwrap();
        assert_eq!(ranges[before], "bytes=0-0");
        let mut resumed_ranges = ranges[before + 1..].to_vec();
        resumed_ranges.sort();
        assert_eq!(resumed_ranges, missing_ranges);
        drop(ranges);
        server.abort();
        let _ = server.await;
    }
}
