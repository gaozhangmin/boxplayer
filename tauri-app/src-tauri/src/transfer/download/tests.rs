use super::*;
use axum::{
    body::Body,
    extract::State,
    http::{HeaderMap, Response},
    routing::get,
    Router,
};
use std::sync::{
    atomic::{AtomicUsize, Ordering},
    Arc,
};
use std::time::Instant;

#[derive(Clone)]
struct Fixture {
    mode: &'static str,
    requests: Arc<Mutex<Vec<HeaderMap>>>,
    attempt: Arc<AtomicUsize>,
}
async fn fixture(State(f): State<Fixture>, headers: HeaderMap) -> Response<Body> {
    f.requests.lock().unwrap().push(headers.clone());
    let attempt = f.attempt.fetch_add(1, Ordering::SeqCst);
    let mut response = Response::builder().header(
        "etag",
        if f.mode == "changed" {
            "\"v2\""
        } else {
            "\"v1\""
        },
    );
    if f.mode == "expired" {
        return response
            .status(403)
            .body(Body::from("private-provider-details"))
            .unwrap();
    }
    if f.mode == "disconnect" && attempt == 0 {
        let stream = futures_util::stream::iter(vec![Ok::<_, std::io::Error>(
            axum::body::Bytes::from_static(b"abc"),
        )])
        .chain(futures_util::stream::once(async {
            tokio::time::sleep(Duration::from_millis(20)).await;
            Err(std::io::Error::other("fixture disconnect"))
        }));
        return response.body(Body::from_stream(stream)).unwrap();
    }
    if f.mode == "slow" {
        let stream = futures_util::stream::iter(vec![Ok::<_, std::io::Error>(
            axum::body::Bytes::from_static(b"abc"),
        )])
        .chain(futures_util::stream::once(async {
            tokio::time::sleep(Duration::from_secs(10)).await;
            Ok(axum::body::Bytes::from_static(b"def"))
        }));
        return response.body(Body::from_stream(stream)).unwrap();
    }
    if f.mode == "oversized" {
        return response.body(Body::from("abcdefgh")).unwrap();
    }
    if f.mode == "short" {
        return response
            .body(Body::from_stream(futures_util::stream::iter(vec![Ok::<
                _,
                std::io::Error,
            >(
                axum::body::Bytes::from_static(b"abc"),
            )])))
            .unwrap();
    }
    if headers.contains_key(RANGE) && f.mode != "no-range" {
        let start = if f.mode == "wrong-range" {
            2
        } else {
            headers[RANGE]
                .to_str()
                .unwrap()
                .strip_prefix("bytes=")
                .unwrap()
                .trim_end_matches('-')
                .parse::<usize>()
                .unwrap()
        };
        response = response
            .status(206)
            .header("content-range", format!("bytes {start}-5/6"));
        return response.body(Body::from(&b"abcdef"[start..])).unwrap();
    }
    response.body(Body::from("abcdef")).unwrap()
}
async fn start_server(mode: &'static str) -> (String, Fixture, tokio::task::JoinHandle<()>) {
    let f = Fixture {
        mode,
        requests: Default::default(),
        attempt: Arc::new(AtomicUsize::new(0)),
    };
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}/file", listener.local_addr().unwrap());
    let router = Router::new()
        .route("/file", get(fixture))
        .with_state(f.clone());
    let handle = tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
    (url, f, handle)
}
fn media(url: String) -> ResolvedMedia {
    ResolvedMedia {
        schema_version: 1,
        source_id: "source".into(),
        account_id: "account".into(),
        file_id: "file".into(),
        url,
        headers: Default::default(),
        expires_at: None,
    }
}
fn enqueue(store: &Downloads, directory: &Path) -> Task {
    store
        .enqueue(
            "account",
            "source",
            "file",
            &directory.join("result.bin"),
            6,
            None,
        )
        .unwrap()
}
fn partial(store: &Downloads, mut task: Task) -> Task {
    fs::write(store.part(&task.id), b"abc").unwrap();
    task.offset = 3;
    task.etag = Some("\"v1\"".into());
    task.status = Status::Running;
    store.save(&task).unwrap();
    task
}

#[test]
fn range_validation_rejects_unknown_or_invalid_offsets() {
    for value in [
        "bytes 3-5/*",
        "bytes 6-5/6",
        "bytes 3-6/6",
        "items 3-5/6",
        "bytes -1-5/6",
        "bytes 0-0/0",
    ] {
        assert!(parse_range(value).is_err(), "{value}")
    }
    assert_eq!(parse_range("bytes 3-5/6").unwrap(), (3, 5, 6));
    assert!(!strong_etag("W/\"v1\""));
}
#[test]
fn journal_recovers_paused_jobs_and_rejects_duplicate_destinations() {
    let dir = tempfile::tempdir().unwrap();
    let store = Downloads::open(&dir.path().join("state")).unwrap();
    let task = partial(&store, enqueue(&store, dir.path()));
    assert!(store
        .enqueue("account", "source", "other", &task.destination, 6, None)
        .is_err());
    drop(store);
    let store = Downloads::open(&dir.path().join("state")).unwrap();
    let restored = store.get(&task.id).unwrap();
    assert_eq!(restored.status, Status::Paused);
    assert_eq!(restored.offset, 3);
    let record = fs::read(dir.path().join("state/transfers.sqlite3")).unwrap();
    assert!(!String::from_utf8_lossy(&record).contains("https://"));
}
#[tokio::test]
async fn resume_and_restart_without_range_both_produce_exact_bytes() {
    for mode in ["range", "no-range"] {
        let dir = tempfile::tempdir().unwrap();
        let store = Downloads::open(&dir.path().join("state")).unwrap();
        let task = partial(&store, enqueue(&store, dir.path()));
        let (url, fixture, server) = start_server(mode).await;
        let result = store
            .run(&task.id, &media(url), CancellationToken::new(), None)
            .await
            .unwrap();
        server.abort();
        assert_eq!(result.status, Status::Completed);
        assert_eq!(fs::read(&result.destination).unwrap(), b"abcdef");
        assert_eq!(
            result.actual_sha256,
            Some(format!("{:x}", Sha256::digest(b"abcdef")))
        );
        let requests = fixture.requests.lock().unwrap();
        assert_eq!(requests[0][RANGE], "bytes=3-");
        assert_eq!(requests[0][IF_RANGE], "\"v1\"");
    }
}
#[tokio::test]
async fn changed_validator_or_wrong_range_cannot_append_bytes() {
    for mode in ["changed", "wrong-range"] {
        let dir = tempfile::tempdir().unwrap();
        let store = Downloads::open(&dir.path().join("state")).unwrap();
        let task = partial(&store, enqueue(&store, dir.path()));
        let (url, _, server) = start_server(mode).await;
        let error = store
            .run(&task.id, &media(url), CancellationToken::new(), None)
            .await
            .err()
            .unwrap();
        server.abort();
        assert_eq!(error.code, "TRANSFER_RANGE");
        assert_eq!(fs::read(store.part(&task.id)).unwrap(), b"abc");
        assert!(!task.destination.exists());
    }
}
#[tokio::test]
async fn unvalidated_or_uncheckpointed_bytes_are_not_trusted() {
    for validator in [true, false] {
        let dir = tempfile::tempdir().unwrap();
        let store = Downloads::open(&dir.path().join("state")).unwrap();
        let mut task = partial(&store, enqueue(&store, dir.path()));
        if !validator {
            task.etag = None;
            store.save(&task).unwrap()
        }
        fs::write(store.part(&task.id), b"abcBAD").unwrap();
        let (url, fixture, server) = start_server("range").await;
        store
            .run(&task.id, &media(url), CancellationToken::new(), None)
            .await
            .unwrap();
        server.abort();
        assert_eq!(fs::read(&task.destination).unwrap(), b"abcdef");
        assert_eq!(
            fixture.requests.lock().unwrap()[0].contains_key(RANGE),
            validator
        );
    }
}
#[tokio::test]
async fn interrupted_stream_can_resume_after_store_reopen() {
    let dir = tempfile::tempdir().unwrap();
    let store = Downloads::open(&dir.path().join("state")).unwrap();
    let task = enqueue(&store, dir.path());
    let (url, fixture, server) = start_server("disconnect").await;
    assert!(store
        .run(
            &task.id,
            &media(url.clone()),
            CancellationToken::new(),
            None
        )
        .await
        .is_err());
    assert_eq!(store.get(&task.id).unwrap().offset, 3);
    drop(store);
    let store = Downloads::open(&dir.path().join("state")).unwrap();
    assert_eq!(
        store
            .run(&task.id, &media(url), CancellationToken::new(), None)
            .await
            .unwrap()
            .status,
        Status::Completed
    );
    assert_eq!(fs::read(&task.destination).unwrap(), b"abcdef");
    assert_eq!(fixture.requests.lock().unwrap().len(), 2);
    server.abort();
}
#[tokio::test]
async fn rejects_short_long_and_corrupt_payloads() {
    for mode in ["short", "oversized", "range"] {
        let dir = tempfile::tempdir().unwrap();
        let store = Downloads::open(&dir.path().join("state")).unwrap();
        let mut task = enqueue(&store, dir.path());
        if mode == "range" {
            task.expected_sha256 = Some("0".repeat(64));
            store.save(&task).unwrap()
        }
        let (url, _, server) = start_server(mode).await;
        assert!(store
            .run(&task.id, &media(url), CancellationToken::new(), None)
            .await
            .is_err());
        server.abort();
        assert!(!task.destination.exists());
        assert_eq!(store.get(&task.id).unwrap().status, Status::Failed);
    }
}
#[tokio::test]
async fn expired_link_is_retriable_without_persisting_provider_details() {
    let dir = tempfile::tempdir().unwrap();
    let store = Downloads::open(&dir.path().join("state")).unwrap();
    let task = enqueue(&store, dir.path());
    let (url, _, server) = start_server("expired").await;
    let error = store
        .run(&task.id, &media(url), CancellationToken::new(), None)
        .await
        .err()
        .unwrap();
    assert_eq!(error.code, "TRANSFER_LINK_EXPIRED");
    server.abort();
    let (url, _, server) = start_server("range").await;
    assert_eq!(
        store
            .run(&task.id, &media(url), CancellationToken::new(), None)
            .await
            .unwrap()
            .status,
        Status::Completed
    );
    server.abort();
    let json = serde_json::to_string(&store.list().unwrap()).unwrap();
    assert!(!json.contains("http"));
    assert!(!json.contains("private-provider-details"));
}
#[tokio::test]
async fn pause_and_duplicate_start_are_safe() {
    let dir = tempfile::tempdir().unwrap();
    let store = Arc::new(Downloads::open(&dir.path().join("state")).unwrap());
    let task = enqueue(&store, dir.path());
    let (url, _, server) = start_server("slow").await;
    let token = CancellationToken::new();
    let worker = {
        let store = store.clone();
        let id = task.id.clone();
        let token = token.clone();
        let url = url.clone();
        tokio::spawn(async move { store.run(&id, &media(url), token, None).await })
    };
    for _ in 0..100 {
        if store.get(&task.id).unwrap().offset == 3 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
    assert_eq!(store.get(&task.id).unwrap().offset, 3);
    assert_eq!(
        store
            .run(&task.id, &media(url), CancellationToken::new(), None)
            .await
            .err()
            .unwrap()
            .code,
        "TRANSFER_BUSY"
    );
    token.cancel();
    assert_eq!(worker.await.unwrap().unwrap().status, Status::Paused);
    assert_eq!(fs::read(store.part(&task.id)).unwrap(), b"abc");
    server.abort();
}
#[tokio::test]
async fn cancellation_during_rate_wait_is_prompt() {
    let dir = tempfile::tempdir().unwrap();
    let store = Downloads::open(&dir.path().join("state")).unwrap();
    let task = enqueue(&store, dir.path());
    let (url, _, server) = start_server("range").await;
    let token = CancellationToken::new();
    let cancel = token.clone();
    let timer = tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(50)).await;
        cancel.cancel()
    });
    let started = Instant::now();
    let result = store
        .run(&task.id, &media(url), token, Some(1))
        .await
        .unwrap();
    assert_eq!(result.status, Status::Paused);
    assert!(started.elapsed() < Duration::from_secs(2));
    assert!(!task.destination.exists());
    timer.await.unwrap();
    server.abort();
}
#[tokio::test]
async fn validates_identity_and_never_overwrites_existing_target() {
    let dir = tempfile::tempdir().unwrap();
    let store = Downloads::open(&dir.path().join("state")).unwrap();
    let task = enqueue(&store, dir.path());
    let (url, _, server) = start_server("range").await;
    let mut wrong = media(url.clone());
    wrong.account_id = "other".into();
    assert_eq!(
        store
            .run(&task.id, &wrong, CancellationToken::new(), None)
            .await
            .err()
            .unwrap()
            .code,
        "TRANSFER_IDENTITY"
    );
    fs::write(&task.destination, b"keep-user-file").unwrap();
    assert_eq!(
        store
            .run(&task.id, &media(url), CancellationToken::new(), None)
            .await
            .err()
            .unwrap()
            .code,
        "TRANSFER_CONFLICT"
    );
    assert_eq!(fs::read(&task.destination).unwrap(), b"keep-user-file");
    server.abort();
}
#[tokio::test]
async fn committing_record_recovers_after_publication_before_database_update() {
    let dir = tempfile::tempdir().unwrap();
    let store = Downloads::open(&dir.path().join("state")).unwrap();
    let mut task = enqueue(&store, dir.path());
    fs::write(store.part(&task.id), b"abcdef").unwrap();
    task.offset = 6;
    let part = store.part(&task.id);
    store.verify(&mut task, &part).unwrap();
    fs::hard_link(store.part(&task.id), &task.destination).unwrap();
    drop(store);
    let store = Downloads::open(&dir.path().join("state")).unwrap();
    assert_eq!(
        store
            .run(
                &task.id,
                &media("http://127.0.0.1:1/unreachable".into()),
                CancellationToken::new(),
                None
            )
            .await
            .unwrap()
            .status,
        Status::Completed
    );
}

#[test]
fn reopening_current_schema_without_interrupted_downloads_does_not_write() {
    let dir = tempfile::tempdir().unwrap();
    let store = Downloads::open(dir.path()).unwrap();
    let db = store.database.lock().unwrap();
    let data_version = || {
        db.query_row("PRAGMA data_version", [], |row| row.get::<_, i64>(0))
            .unwrap()
    };
    let before = data_version();

    let reopened = Downloads::open(dir.path()).unwrap();
    assert!(reopened.list().unwrap().is_empty());
    assert_eq!(data_version(), before);
}

#[test]
fn future_schema_is_preserved() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("transfers.sqlite3");
    let db = Connection::open(&path).unwrap();
    db.execute_batch("PRAGMA user_version=99; CREATE TABLE future_data(value TEXT); INSERT INTO future_data VALUES ('keep');").unwrap();
    drop(db);
    let before = fs::read(&path).unwrap();

    assert_eq!(Downloads::open(dir.path()).err().unwrap().code, "TRANSFER_SCHEMA");
    assert_eq!(fs::read(path).unwrap(), before);
    assert!(!dir.path().join("transfers.sqlite3-wal").exists());
    assert!(!dir.path().join("download-parts").exists());
}

#[test]
fn resumes_schema_upgrade_with_or_without_the_kind_column() {
    for (version, has_kind) in [(0, false), (1, false), (1, true), (2, false)] {
        let dir = tempfile::tempdir().unwrap();
        let store = Downloads::open(dir.path()).unwrap();
        let task = enqueue(&store, dir.path());
        let state = store.part(&task.id);
        fs::write(&state, b"abc").unwrap();
        {
            let db = store.database.lock().unwrap();
            if !has_kind {
                db.execute_batch("ALTER TABLE transfer_tasks DROP COLUMN kind").unwrap();
            }
            db.pragma_update(None, "user_version", version).unwrap();
        }
        drop(store);

        let reopened = Downloads::open(dir.path()).unwrap();
        let restored = reopened.get(&task.id).unwrap();
        assert_eq!(restored.status, Status::Queued);
        assert_eq!(restored.destination, task.destination);
        assert_eq!(fs::read(&state).unwrap(), b"abc");
        let db = reopened.database.lock().unwrap();
        let migrated: (i64, String) = db.query_row(
            "SELECT (SELECT user_version FROM pragma_user_version), kind FROM transfer_tasks WHERE id=?1",
            [&task.id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        ).unwrap();
        assert_eq!(migrated, (2, "download".into()));
    }
}

#[test]
fn corrupt_download_record_prevents_partial_recovery() {
    let dir = tempfile::tempdir().unwrap();
    let store = Downloads::open(dir.path()).unwrap();
    let running = partial(&store, enqueue(&store, dir.path()));
    let db = store.database.lock().unwrap();
    db.execute("INSERT INTO transfer_tasks (id, record) VALUES ('broken', '{')", [])
        .unwrap();
    let data_version = || {
        db.query_row("PRAGMA data_version", [], |row| row.get::<_, i64>(0))
            .unwrap()
    };
    let before = data_version();

    assert_eq!(Downloads::open(dir.path()).err().unwrap().code, "TRANSFER_STORAGE");
    assert_eq!(data_version(), before);
    let mut query = db.prepare("SELECT record FROM transfer_tasks ORDER BY rowid").unwrap();
    let records = query.query_map([], |row| row.get::<_, String>(0)).unwrap()
        .collect::<Result<Vec<_>, _>>().unwrap();
    assert_eq!(records, [serde_json::to_string(&running).unwrap(), "{".into()]);
    assert_eq!(fs::read(store.part(&running.id)).unwrap(), b"abc");
}
#[tokio::test]
async fn empty_file_finishes_without_an_http_request() {
    let dir = tempfile::tempdir().unwrap();
    let store = Downloads::open(&dir.path().join("state")).unwrap();
    let task = store
        .enqueue(
            "account",
            "source",
            "file",
            &dir.path().join("empty"),
            0,
            None,
        )
        .unwrap();
    let result = store
        .run(
            &task.id,
            &media("http://127.0.0.1:1/unreachable".into()),
            CancellationToken::new(),
            None,
        )
        .await
        .unwrap();
    assert_eq!(result.status, Status::Completed);
    assert_eq!(fs::metadata(task.destination).unwrap().len(), 0);
}

#[test]
fn crash_child() {
    let Some(path) = std::env::var_os("BOXPLAYER_TRANSFER_CRASH_FIXTURE") else {
        return;
    };
    let path = PathBuf::from(path);
    let store = Downloads::open(&path.join("state")).unwrap();
    let task = partial(&store, enqueue(&store, &path));
    fs::write(store.part(&task.id), b"abcUNCOMMITTED").unwrap();
    // Deliberately bypass destructors to exercise a real process boundary and SQLite WAL recovery.
    std::process::exit(86)
}
#[tokio::test]
async fn recovers_after_a_real_child_process_exit() {
    let dir = tempfile::tempdir().unwrap();
    let status = std::process::Command::new(std::env::current_exe().unwrap())
        .args(["--exact", "transfer::download::tests::crash_child"])
        .env("BOXPLAYER_TRANSFER_CRASH_FIXTURE", dir.path())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .unwrap();
    assert_eq!(status.code(), Some(86));
    let store = Downloads::open(&dir.path().join("state")).unwrap();
    let task = store.list().unwrap().remove(0);
    assert_eq!(task.status, Status::Paused);
    assert_eq!(task.offset, 3);
    let (url, fixture, server) = start_server("range").await;
    store
        .run(&task.id, &media(url), CancellationToken::new(), None)
        .await
        .unwrap();
    server.abort();
    assert_eq!(fixture.requests.lock().unwrap()[0][RANGE], "bytes=3-");
    assert_eq!(fs::read(task.destination).unwrap(), b"abcdef");
}
#[tokio::test]
async fn cross_origin_redirect_strips_all_provider_headers() {
    let (url, fixture, target) = start_server("range").await;
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let start = format!("http://{}/file", listener.local_addr().unwrap());
    let router = Router::new().route(
        "/file",
        get(move || {
            let url = url.clone();
            async move {
                Response::builder()
                    .status(302)
                    .header("location", url)
                    .body(Body::empty())
                    .unwrap()
            }
        }),
    );
    let redirect = tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
    let dir = tempfile::tempdir().unwrap();
    let store = Downloads::open(&dir.path().join("state")).unwrap();
    let task = partial(&store, enqueue(&store, dir.path()));
    let mut input = media(start);
    input
        .headers
        .insert("Authorization".into(), "Bearer synthetic".into());
    input
        .headers
        .insert("X-Provider-Key".into(), "synthetic-key".into());
    store
        .run(&task.id, &input, CancellationToken::new(), None)
        .await
        .unwrap();
    let seen = fixture.requests.lock().unwrap();
    assert!(!seen[0].contains_key("authorization"));
    assert!(!seen[0].contains_key("x-provider-key"));
    assert_eq!(seen[0][RANGE], "bytes=3-");
    target.abort();
    redirect.abort();
}

#[tokio::test]
async fn unknown_length_zip_stream_is_checkpointed_only_as_a_complete_archive() {
    let dir = tempfile::tempdir().unwrap();
    let store = Downloads::open(&dir.path().join("state")).unwrap();
    let (url, _, server) = start_server("slow").await;
    let mut task = enqueue(&store, dir.path());
    task.size = 0;
    task.size_known = false;
    store.save(&task).unwrap();
    let completed = store
        .run(&task.id, &media(url), CancellationToken::new(), None)
        .await
        .unwrap();
    assert!(completed.size_known);
    assert_eq!(completed.size, 6);
    assert_eq!(fs::read(&completed.destination).unwrap(), b"abcdef");
    server.abort();
}

#[test]
fn trusted_baidu_cdn_redirect_retains_ua_and_referer_but_strips_secrets() {
    let pan = url::Url::parse("https://pan.baidu.com/rest/2.0/xpan/file?method=filemetas").unwrap();
    let pcs = url::Url::parse("https://d.pcs.baidu.com/file/123").unwrap();
    let cdn = url::Url::parse("https://qdall01.baidupcs.com/file/456").unwrap();
    let evil = url::Url::parse("https://evil.example/file").unwrap();

    assert!(is_trusted_cdn_redirect(&pan, &pcs));
    assert!(is_trusted_cdn_redirect(&pcs, &cdn));
    assert!(!is_trusted_cdn_redirect(&pan, &evil));

    // Same-origin retains everything non-hop-by-hop.
    assert!(header_allowed_for_hop("Authorization", true, true));
    assert!(header_allowed_for_hop("User-Agent", true, true));
    assert!(header_allowed_for_hop("Referer", true, true));

    // Cross-origin trusted CDN retains only User-Agent and Referer, stripping secrets.
    assert!(!header_allowed_for_hop("Authorization", false, true));
    assert!(!header_allowed_for_hop("Cookie", false, true));
    assert!(header_allowed_for_hop("User-Agent", false, true));
    assert!(header_allowed_for_hop("Referer", false, true));

    // Cross-origin untrusted host strips all provider headers.
    assert!(!header_allowed_for_hop("Authorization", false, false));
    assert!(!header_allowed_for_hop("User-Agent", false, false));
    assert!(!header_allowed_for_hop("Referer", false, false));
}

#[tokio::test]
async fn empty_folder_download_creates_a_directory_without_resolving_remote_bytes() {
    let dir = tempfile::tempdir().unwrap();
    let store = Downloads::open(&dir.path().join("state")).unwrap();
    let mut task = enqueue(&store, dir.path());
    task.is_directory = true;
    task.size = 0;
    store.save(&task).unwrap();
    let completed = store
        .run(
            &task.id,
            &media("boxplayer-directory:".into()),
            CancellationToken::new(),
            None,
        )
        .await
        .unwrap();
    assert_eq!(completed.status, Status::Completed);
    assert!(completed.destination.is_dir());
    assert!(completed.local_identity.is_some());
    assert!(!store.part(&task.id).exists());
}
