use super::*;
use axum::{response::IntoResponse, Json};
use std::sync::atomic::{AtomicUsize, Ordering};

#[tokio::test]
async fn emby_user_agent_is_applied_to_matching_hops_without_leaking_on_redirect() {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let location = format!("http://unrelated.test:{}/final", address.port());
    let router = Router::new()
        .route("/initial", get(move |headers: HeaderMap| {
            let location = location.clone();
            async move {
                assert_eq!(headers["user-agent"], "senplayer");
                assert_eq!(headers.get_all("user-agent").iter().count(), 1);
                (StatusCode::FOUND, [("location", location)])
            }
        }))
        .route("/final", get(|headers: HeaderMap| async move {
            assert_ne!(headers.get("user-agent").and_then(|value| value.to_str().ok()), Some("senplayer"));
            assert!(headers.get("x-emby-token").is_none());
            assert!(headers.get("x-mediabrowser-token").is_none());
            StatusCode::OK
        }));
    let task = tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
    let client = Client::builder().no_proxy().redirect(Policy::none())
        .resolve("emby.younoyes.com", address).resolve("unrelated.test", address)
        .build().unwrap();
    let gateway = Gateway::new(Arc::new(|media| Box::pin(async move { Ok(media) }))).unwrap();
    let url = format!("http://emby.younoyes.com:{}/initial", address.port());
    let headers = Headers::from([
        ("X-Emby-Token".into(), "synthetic-token".into()),
        ("X-MediaBrowser-Token".into(), "synthetic-token".into()),
    ]);
    let response = gateway.send(&client, Method::GET, url, headers, None, true).await.unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    task.abort();
}

#[test]
fn server_media_user_agent_matches_ios_host_policy() {
    for host in ["emby.younoyes.com", "onatoshi.example", "drivemby.com", "a.drivemby.com"] {
        let mut headers = Headers::new();
        apply_server_media_user_agent(&format!("https://{host}/Items/1/Download"), &mut headers);
        assert_eq!(headers, Headers::from([("User-Agent".into(), "senplayer".into())]));
        let mut explicit = Headers::from([("user-agent".into(), "BoxPlayer".into())]);
        apply_server_media_user_agent(&format!("https://{host}/Items/1/Download"), &mut explicit);
        assert_eq!(explicit["user-agent"], "BoxPlayer");
    }
    for url in ["https://drivemby.com.example/", "https://unrelated.test/younoyes"] {
        let mut headers = Headers::new();
        apply_server_media_user_agent(url, &mut headers);
        assert!(headers.is_empty());
    }
}
#[test]
fn trakt_provider_sets_default_user_agent_without_overwriting_existing() {
    let mut headers = Headers::new();
    provider_headers("trakt", "https://api.trakt.tv/users/settings", &mut headers);
    assert_eq!(
        headers.get("user-agent").map(String::as_str),
        Some(concat!("BoxPlayer/", env!("CARGO_PKG_VERSION")))
    );
    let mut custom = Headers::from([("User-Agent".into(), "CustomAgent/1.0".into())]);
    provider_headers("trakt", "https://api.trakt.tv/users/settings", &mut custom);
    assert_eq!(custom.get("User-Agent").map(String::as_str), Some("CustomAgent/1.0"));
}
#[tokio::test]
async fn webview_audio_fetch_exposes_range_only_to_application_origins() {
    let f = fixture().await;
    let g = gateway(&f);
    let stream = g.register(media(&f.base, "/media")).await.unwrap();
    let client = Client::new();
    let response = client.get(&stream).header("origin", "tauri://localhost").header("range", "bytes=0-7").send().await.unwrap();
    assert_eq!(response.status(), 206);
    assert_eq!(response.headers().get("access-control-allow-origin").and_then(|v|v.to_str().ok()), Some("tauri://localhost"));
    assert!(response.headers().get("access-control-expose-headers").unwrap().to_str().unwrap().contains("content-range"));
    assert_eq!(response.bytes().await.unwrap().as_ref(), &SAMPLE[..8]);
    let preflight = client.request(reqwest::Method::OPTIONS, &stream).header("origin", "tauri://localhost").header("access-control-request-method", "GET").header("access-control-request-headers", "range").send().await.unwrap();
    assert_eq!(preflight.status(), 204);
    assert!(preflight.headers().get("access-control-allow-credentials").is_none());
    let foreign = client.get(&stream).header("origin", "https://foreign.invalid").send().await.unwrap();
    assert!(foreign.headers().get("access-control-allow-origin").is_none());
}
pub(crate) const SAMPLE_PATH: &str =
    concat!(env!("CARGO_MANIFEST_DIR"), "/../tests/fixtures/mpv-sample.mp4");
pub(crate) const SAMPLE: &[u8] = include_bytes!("../../tests/fixtures/mpv-sample.mp4");
pub(crate) struct Fixture {
    pub base: String,
    pub refreshes: Arc<AtomicUsize>,
    task: tokio::task::JoinHandle<()>,
}
impl Drop for Fixture {
    fn drop(&mut self) {
        self.task.abort();
    }
}
pub(crate) async fn fixture() -> Fixture {
    let refreshes = Arc::new(AtomicUsize::new(0));
    let router = Router::new()
        .route(
            "/cookie-redirect",
            get(|| async {
                (
                    StatusCode::FOUND,
                    [
                        ("location", "/cookie-final"),
                        ("set-cookie", "auth=synthetic-cookie; Path=/; HttpOnly"),
                    ],
                )
            }),
        )
        .route(
            "/cookie-final",
            get(|| async {
                (
                    [("set-cookie", "updated=synthetic-update; Path=/; HttpOnly")],
                    "done",
                )
            }),
        )
        .route(
            "/headers",
            get(|headers: HeaderMap| async move {
                Json(
                    headers
                        .iter()
                        .filter_map(|(k, v)| {
                            v.to_str().ok().map(|v| (k.to_string(), v.to_string()))
                        })
                        .collect::<BTreeMap<_, _>>(),
                )
            }),
        )
        .route(
            "/slow",
            get(|| async {
                tokio::time::sleep(Duration::from_secs(2)).await;
                "late"
            }),
        )
        .route("/expired", get(|| async { StatusCode::FORBIDDEN }))
        .route("/unauthorized", get(|| async { StatusCode::UNAUTHORIZED }))
        .route("/startup-truncated", get(|| async {
            let stream = async_stream::stream! {
                yield Ok::<_, std::io::Error>(axum::body::Bytes::new());
                tokio::time::sleep(Duration::from_millis(30)).await;
                yield Err(std::io::Error::from(std::io::ErrorKind::ConnectionReset));
            };
            Response::builder()
                .status(StatusCode::PARTIAL_CONTENT)
                .header("content-type", "application/octet-stream")
                .header("content-length", 65536)
                .header("content-range", "bytes 0-65535/65536")
                .body(Body::from_stream(stream)).unwrap()
        }))
        .route("/startup-unavailable", get(|| async { StatusCode::SERVICE_UNAVAILABLE }))
        .route(
            "/redirect",
            get(|| async { (StatusCode::FOUND, [("location", "/headers")]) }),
        )
        .route(
            "/media",
            get(|headers: HeaderMap| async move {
                if headers.get("authorization").and_then(|v| v.to_str().ok())
                    != Some("Bearer test-account")
                    || headers.get("user-agent").and_then(|v| v.to_str().ok())
                        != Some("BoxPlayer-M2")
                {
                    return StatusCode::FORBIDDEN.into_response();
                }
                let range = headers
                    .get("range")
                    .and_then(|v| v.to_str().ok())
                    .and_then(|v| v.strip_prefix("bytes="))
                    .and_then(|v| v.split_once('-'));
                if let Some((start, end)) = range {
                    let start = start.parse::<usize>().unwrap_or(0);
                    let end = end
                        .parse::<usize>()
                        .unwrap_or(SAMPLE.len() - 1)
                        .min(SAMPLE.len() - 1);
                    if start > end {
                        return StatusCode::RANGE_NOT_SATISFIABLE.into_response();
                    }
                    return Response::builder()
                        .status(206)
                        .header("content-type", "video/mp4")
                        .header("accept-ranges", "bytes")
                        .header("content-length", end - start + 1)
                        .header(
                            "content-range",
                            format!("bytes {start}-{end}/{}", SAMPLE.len()),
                        )
                        .body(Body::from(SAMPLE[start..=end].to_vec()))
                        .unwrap();
                }
                Response::builder()
                    .header("content-type", "video/mp4")
                    .header("content-length", SAMPLE.len())
                    .header("accept-ranges", "bytes")
                    .body(Body::from(SAMPLE))
                    .unwrap()
            }),
        )
        .route(
            "/subtitle",
            get(|headers: HeaderMap| async move {
                if headers.get("authorization").and_then(|v| v.to_str().ok())
                    != Some("Bearer subtitle-account")
                {
                    return StatusCode::FORBIDDEN.into_response();
                }
                (
                    [("content-type", "application/x-subrip")],
                    "1\n00:00:00,000 --> 00:10:00,000\nM2 account-scoped subtitle\n",
                )
                    .into_response()
            }),
        );
    let listener = tokio::net::TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, 0))
        .await
        .unwrap();
    let base = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
    let task = tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
    Fixture {
        base,
        refreshes,
        task,
    }
}
pub(crate) fn media(base: &str, path: &str) -> ResolvedMedia {
    ResolvedMedia {
        schema_version: 1,
        source_id: "fixture-source".into(),
        account_id: "test-account".into(),
        file_id: "sample".into(),
        url: format!("{base}{path}"),
        headers: Headers::from([
            ("authorization".into(), "Bearer test-account".into()),
            ("user-agent".into(), "BoxPlayer-M2".into()),
        ]),
        expires_at: None,
    }
}
pub(crate) fn gateway(f: &Fixture) -> Arc<Gateway> {
    let base = f.base.clone();
    let count = f.refreshes.clone();
    Gateway::new(Arc::new(move |mut request| {
        let base = base.clone();
        let count = count.clone();
        Box::pin(async move {
            count.fetch_add(1, Ordering::SeqCst);
            request.url = format!("{base}/media");
            Ok(request)
        })
    }))
    .unwrap()
}

#[tokio::test]
async fn media_range_continues_after_upstream_connection_drops() {
    check_media_range_recovery(RangeRecovery::Continue).await;
}

#[tokio::test]
async fn playback_owner_cancels_requests_before_resource_removal() {
    use tokio::{
        io::{AsyncReadExt, AsyncWriteExt},
        sync::oneshot,
        time::timeout,
    };

    for with_body in [false, true] {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let (sent, request_received) = oneshot::channel();
        let upstream = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut request = Vec::new();
            loop {
                request.push(socket.read_u8().await.unwrap());
                if request.ends_with(b"\r\n\r\n") {
                    break;
                }
            }
            if with_body {
                socket.write_all(
                    b"HTTP/1.1 206 Partial Content\r\nContent-Type: video/mp4\r\nContent-Length: 30\r\nContent-Range: bytes 10-39/40\r\nETag: \"fixture\"\r\nConnection: close\r\n\r\n",
                ).await.unwrap();
                socket.write_all(&SAMPLE[10..20]).await.unwrap();
            }
            sent.send(()).unwrap();
            match socket.read(&mut [0]).await {
                Ok(0) => {},
                Err(error) if matches!(
                    error.kind(), std::io::ErrorKind::ConnectionReset | std::io::ErrorKind::ConnectionAborted
                ) => {},
                result => panic!("Expected the origin connection to close, got {result:?}"),
            }
        });
        let gateway = Gateway::new(Arc::new(|media| Box::pin(async move { Ok(media) }))).unwrap();
        let playback = CancellationToken::new();
        let proxy = gateway.register_for_playback(media(&base, "/video"), &playback).await.unwrap();
        let client = Client::new();
        let request = client.get(&proxy).header("range", "bytes=10-39");
        let mut response = tokio::spawn(async move { request.send().await.unwrap() });
        timeout(Duration::from_secs(2), request_received).await.unwrap().unwrap();
        if with_body {
            let mut body = timeout(Duration::from_secs(2), &mut response).await.unwrap().unwrap();
            assert_eq!(body.chunk().await.unwrap().unwrap().as_ref(), &SAMPLE[10..20]);
            playback.cancel();
            assert!(timeout(Duration::from_secs(2), body.chunk()).await.unwrap().is_err());
        } else {
            playback.cancel();
            let response = timeout(Duration::from_secs(2), response).await.unwrap().unwrap();
            assert_eq!(response.status(), StatusCode::GONE);
        }
        timeout(Duration::from_secs(2), upstream).await.unwrap().unwrap();
        // New requests cannot use the expired URL even before its owner removes it.
        assert_eq!(client.get(&proxy).send().await.unwrap().status(), StatusCode::GONE);
        assert_eq!(gateway.test_resource_count().await, 1);
        assert_eq!(
            gateway.register_for_playback(media(&base, "/video"), &playback).await.unwrap_err().code,
            "CANCELLED",
        );
        gateway.revoke(&proxy).await;
        assert_eq!(gateway.test_resource_count().await, 0);
    }
}

#[tokio::test]
async fn media_range_does_not_join_unvalidated_or_cancelled_bytes() {
    check_media_range_recovery(RangeRecovery::ChangedTag).await;
    check_media_range_recovery(RangeRecovery::WrongRange).await;
    check_media_range_recovery(RangeRecovery::IgnoredRange).await;
    check_media_range_recovery(RangeRecovery::Unavailable).await;
    check_media_range_recovery(RangeRecovery::Cancelled).await;
}

#[tokio::test]
async fn media_range_recovers_after_brief_service_unavailability() {
    check_media_range_recovery(RangeRecovery::BriefOutage).await;
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum RangeRecovery {
    Continue,
    BriefOutage,
    ChangedTag,
    WrongRange,
    IgnoredRange,
    Unavailable,
    Cancelled,
}

async fn check_media_range_recovery(scenario: RangeRecovery) {
    let client_received_prefix = Arc::new(tokio::sync::Notify::new());
    let reopen_count = Arc::new(AtomicUsize::new(0));
    let disconnected_at = Arc::new(std::sync::OnceLock::new());
    let upstream = Router::new().route(
        "/video",
        get({
            let client_received_prefix = client_received_prefix.clone();
            let reopen_count = reopen_count.clone();
            let disconnected_at = disconnected_at.clone();
            move |headers: HeaderMap| {
                let client_received_prefix = client_received_prefix.clone();
                let reopen_count = reopen_count.clone();
                let disconnected_at = disconnected_at.clone();
                async move {
                    assert_eq!(headers["authorization"], "Bearer test-account");
                    let (start, body, etag) = match headers["range"].to_str().unwrap() {
                        "bytes=10-39" => {
                            let broken_body = async_stream::stream! {
                                yield Ok::<_, std::io::Error>(axum::body::Bytes::from_static(&SAMPLE[10..20]));
                                client_received_prefix.notified().await;
                                yield Err(std::io::Error::from(std::io::ErrorKind::ConnectionReset));
                            };
                            (10, Body::from_stream(broken_body), "\"original-video\"")
                        }
                        "bytes=20-39" => {
                            assert_eq!(headers["if-range"], "\"original-video\"");
                            reopen_count.fetch_add(1, Ordering::SeqCst);
                            match scenario {
                                RangeRecovery::BriefOutage
                                    if disconnected_at.get().is_some_and(|time: &Instant| time.elapsed() < Duration::from_millis(900)) =>
                                {
                                    return StatusCode::SERVICE_UNAVAILABLE.into_response();
                                }
                                RangeRecovery::Unavailable => return StatusCode::SERVICE_UNAVAILABLE.into_response(),
                                RangeRecovery::IgnoredRange => return Body::from(SAMPLE).into_response(),
                                RangeRecovery::WrongRange => (19, Body::from(&SAMPLE[19..40]), "\"original-video\""),
                                RangeRecovery::ChangedTag => (20, Body::from(&SAMPLE[20..40]), "\"changed-video\""),
                                _ => (20, Body::from(&SAMPLE[20..40]), "\"original-video\""),
                            }
                        }
                        range => panic!("Unexpected upstream range: {range}"),
                    };
                    Response::builder()
                        .status(StatusCode::PARTIAL_CONTENT)
                        .header("content-type", "video/mp4")
                        .header("content-length", 40 - start)
                        .header("content-range", format!("bytes {start}-39/{}", SAMPLE.len()))
                        .header("etag", etag)
                        .body(body)
                        .unwrap()
                }
            }
        }),
    );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let server = tokio::spawn(async move { axum::serve(listener, upstream).await.unwrap() });
    let gateway = Gateway::new(Arc::new(|media| Box::pin(async move { Ok(media) }))).unwrap();
    let proxy = gateway.register(media(&format!("http://{address}"), "/video")).await.unwrap();
    let mut response = Client::builder().timeout(Duration::from_secs(8)).build().unwrap()
        .get(&proxy).header("range", "bytes=10-39").send().await.unwrap();
    assert_eq!(response.status(), StatusCode::PARTIAL_CONTENT);
    assert_eq!(response.headers()["content-length"], "30");
    assert_eq!(response.headers()["content-range"], format!("bytes 10-39/{}", SAMPLE.len()));
    let mut body = response.chunk().await.unwrap().unwrap().to_vec();
    assert_eq!(body, &SAMPLE[10..20]);
    if scenario == RangeRecovery::Cancelled {
        gateway.revoke(&proxy).await;
    }
    disconnected_at.set(Instant::now()).unwrap();
    client_received_prefix.notify_one();
    if matches!(scenario, RangeRecovery::Continue | RangeRecovery::BriefOutage) {
        while let Some(chunk) = response.chunk().await.expect("The gateway should resume the media range") {
            body.extend_from_slice(&chunk);
        }
        assert_eq!(body, &SAMPLE[10..40]);
    } else {
        assert!(response.chunk().await.is_err(), "Unexpected bytes in {scenario:?}");
    }
    let expected_reopens = match scenario {
        RangeRecovery::Cancelled => 0,
        RangeRecovery::BriefOutage => 3,
        RangeRecovery::Unavailable => MEDIA_RANGE_RETRY_DELAYS.len(),
        _ => 1,
    };
    assert_eq!(reopen_count.load(Ordering::SeqCst), expected_reopens, "{scenario:?}");
    server.abort();
}

fn request(base: &str, path: &str) -> HttpRequest {
    HttpRequest {
        request_id: uuid::Uuid::new_v4().to_string(),
        provider_id: "fixture".into(),
        account_id: "account-a".into(),
        method: "GET".into(),
        url: format!("{base}{path}"),
        headers: Headers::new(),
        body: None,
        timeout_ms: Some(2000),
        proxy: None,
    }
}
#[tokio::test]
async fn preserves_forbidden_browser_headers_and_same_origin_redirects() {
    let f = fixture().await;
    let g = gateway(&f);
    let mut r = request(&f.base, "/redirect");
    r.headers = Headers::from([
        ("user-agent".into(), "M2-agent".into()),
        ("referer".into(), "https://example.invalid/".into()),
        ("origin".into(), "https://example.invalid".into()),
        ("date".into(), "Wed, 04 Nov 2026 00:00:00 GMT".into()),
        ("authorization".into(), "Bearer A".into()),
    ]);
    let expected = r.headers.clone();
    let response = g.request(r).await.unwrap();
    assert_eq!(response.status, 200);
    let actual: Headers = serde_json::from_slice(&response.body).unwrap();
    for (k, v) in expected {
        assert_eq!(actual.get(&k), Some(&v));
    }
}
#[tokio::test]
async fn strips_auth_and_cookie_on_cross_origin_redirect() {
    let target = fixture().await;
    let destination = format!("{}/headers", target.base);
    let listener = tokio::net::TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, 0))
        .await
        .unwrap();
    let base = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
    let task = tokio::spawn(async move {
        axum::serve(
            listener,
            Router::new().route(
                "/cross",
                get(move || {
                    let destination = destination.clone();
                    async move { (StatusCode::FOUND, [("location", destination)]) }
                }),
            ),
        )
        .await
        .unwrap()
    });
    let g = gateway(&target);
    let mut r = request(&base, "/cross");
    r.headers = Headers::from([
        ("Authorization".into(), "secret".into()),
        ("Cookie".into(), "session=secret".into()),
        ("X-Emby-Token".into(), "synthetic-emby".into()),
        ("X-Plex-Token".into(), "synthetic-plex".into()),
    ]);
    let response = g.request(r).await.unwrap();
    let actual: Headers = serde_json::from_slice(&response.body).unwrap();
    assert!(!actual.contains_key("authorization"));
    assert!(!actual.contains_key("cookie"));
    assert!(!actual.contains_key("x-emby-token"));
    assert!(!actual.contains_key("x-plex-token"));
    task.abort();
}
#[tokio::test]
async fn api_timeout_and_cancel_are_distinct() {
    let f = fixture().await;
    let g = gateway(&f);
    let mut r = request(&f.base, "/slow");
    r.timeout_ms = Some(15);
    assert_eq!(g.request(r).await.err().unwrap().code, "TIMEOUT");
    let r = request(&f.base, "/slow");
    let id = r.request_id.clone();
    let cloned = g.clone();
    let task = tokio::spawn(async move { cloned.request(r).await });
    while !g.requests.lock().unwrap().active.contains_key(&id) {
        tokio::task::yield_now().await;
    }
    assert!(g.cancel(&id));
    assert_eq!(task.await.unwrap().err().unwrap().code, "CANCELLED");
    assert!(!g.cancel(&id));
}
#[tokio::test]
async fn cancelling_before_registration_prevents_the_request_from_starting() {
    let f = fixture().await;
    let gateway = gateway(&f);
    let request = request(&f.base, "/slow");
    assert!(!gateway.cancel(&request.request_id));
    let error = gateway.start_request(&request).err().unwrap();
    assert_eq!(error.code, "CANCELLED");
    assert!(gateway.start_request(&request).is_ok());
}

#[tokio::test]
async fn only_a_denied_stream_requests_an_alternate_link_and_preserves_range() {
    let f = fixture().await;
    let alternate = fixture().await;
    for replacement in ["/media", "/expired"] {
        let base = f.base.clone();
        let second = alternate.base.clone();
        let calls = Arc::new(Mutex::new(Vec::new()));
        let observed = calls.clone();
        let gateway = Gateway::with_source_refresh(Arc::new(move |mut media, denied| {
            observed.lock().unwrap().push(denied);
            media.url = if denied { format!("{second}{replacement}") } else { format!("{base}/expired") };
            Box::pin(async move { Ok(media) })
        }), Arc::new(|media| Ok(media.clone()))).unwrap();
        let initial = gateway.resolve_queue_item(media(&f.base, "/unused")).await.unwrap();
        let stream = gateway.register(initial).await.unwrap();
        let response = Client::new().get(&stream).header("range", "bytes=10-29").send().await.unwrap();
        if replacement == "/media" {
            assert_eq!(response.status(), StatusCode::PARTIAL_CONTENT);
            assert_eq!(response.bytes().await.unwrap().as_ref(), &SAMPLE[10..30]);
        } else {
            assert_eq!(response.status(), StatusCode::FORBIDDEN);
        }
        assert_eq!(*calls.lock().unwrap(), [false, true]);
        let diag = gateway.last_diagnostic_snapshot(&stream).await.unwrap();
        assert_eq!(diag.last_auth_refresh, Some("origin_changed"));
        let refresh = diag.response.unwrap().request.unwrap().link_refresh.unwrap();
        assert_eq!(refresh.denied_status, 403);
        assert_eq!(refresh.retry_status, if replacement == "/media" { 206 } else { 403 });
        gateway.revoke(&stream).await;
    }
}

#[tokio::test]
async fn proxy_refreshes_expired_url_preserves_range_and_subtitle_identity() {
    let f = fixture().await;
    let g = gateway(&f);
    let stream = g.register(media(&f.base, "/expired")).await.unwrap();
    let client = Client::new();
    let response = client
        .get(&stream)
        .header("range", "bytes=10-29")
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), 206);
    assert_eq!(response.bytes().await.unwrap().as_ref(), &SAMPLE[10..30]);
    assert_eq!(f.refreshes.load(Ordering::SeqCst), 1);
    assert_eq!(g.last_diagnostic_snapshot(&stream).await.unwrap().last_auth_refresh, Some("url_changed"));
    let mut subtitle = media(&f.base, "/subtitle");
    subtitle.file_id = "subtitle".into();
    subtitle
        .headers
        .insert("authorization".into(), "Bearer subtitle-account".into());
    let sub = g.register(subtitle).await.unwrap();
    assert!(client
        .get(&sub)
        .send()
        .await
        .unwrap()
        .text()
        .await
        .unwrap()
        .contains("M2 account-scoped subtitle"));
    g.revoke(&stream).await;
    assert_eq!(client.get(&stream).send().await.unwrap().status(), 404);
}

#[tokio::test]
async fn logging_out_one_account_cancels_its_requests_and_revokes_only_its_media() {
    let f = fixture().await;
    let g = gateway(&f);
    let first = media(&f.base, "/media");
    let account_id = first.account_id.clone();
    let mut second = first.clone();
    second.account_id = "account-b".into();
    let first_url = g.register(first).await.unwrap();
    let second_url = g.register(second).await.unwrap();
    let mut slow = request(&f.base, "/slow");
    slow.account_id = account_id.clone();
    let id = slow.request_id.clone();
    let owner = g.clone();
    let task = tokio::spawn(async move { owner.request(slow).await });
    while !g.requests.lock().unwrap().active.contains_key(&id) {
        tokio::task::yield_now().await;
    }
    g.revoke_account(&account_id).await;
    assert_eq!(task.await.unwrap().err().unwrap().code, "CANCELLED");
    assert_eq!(
        Client::new().get(first_url).send().await.unwrap().status(),
        StatusCode::NOT_FOUND
    );
    assert_ne!(
        Client::new().get(second_url).send().await.unwrap().status(),
        StatusCode::NOT_FOUND
    );
}

#[tokio::test]
async fn cookie_jars_follow_redirect_updates_without_exposing_set_cookie_or_crossing_accounts() {
    let f = fixture().await;
    let g = gateway(&f);
    g.cookies.ensure("account-a", None).unwrap();
    g.cookies.ensure("account-b", None).unwrap();
    let response = g
        .request(request(&f.base, "/cookie-redirect"))
        .await
        .unwrap();
    assert_eq!(response.status, 200);
    assert!(!response.headers.contains_key("set-cookie"));
    let headers = g.request(request(&f.base, "/headers")).await.unwrap();
    let body: Headers = serde_json::from_slice(&headers.body).unwrap();
    assert!(body["cookie"].contains("auth=synthetic-cookie"));
    assert!(body["cookie"].contains("updated=synthetic-update"));
    let mut other = request(&f.base, "/headers");
    other.account_id = "account-b".into();
    let response = g.request(other).await.unwrap();
    let body: Headers = serde_json::from_slice(&response.body).unwrap();
    assert!(!body.contains_key("cookie"));
    let snapshot = g.cookies.snapshot("account-a").unwrap();
    g.cookies.remove("account-a");
    g.cookies.ensure("account-a", Some(&snapshot)).unwrap();
    assert!(g
        .cookies
        .headers("account-a", &f.base)
        .unwrap()
        .contains("auth=synthetic-cookie"));
}

#[tokio::test]
async fn proxy_refreshes_unauthorized_media_once_and_keeps_range() {
    let f = fixture().await;
    let g = gateway(&f);
    let url = g.register(media(&f.base, "/unauthorized")).await.unwrap();
    let response = Client::new()
        .get(url)
        .header("Range", "bytes=0-7")
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::PARTIAL_CONTENT);
    assert_eq!(response.bytes().await.unwrap().as_ref(), &SAMPLE[..8]);
    assert_eq!(f.refreshes.load(Ordering::SeqCst), 1);
}

#[test]
fn ali_headers_follow_the_retained_desktop_protocol_without_cross_host_defaults() {
    for provider in ["aliyun", "alipan-open"] {
        let mut headers = Headers::new();
        provider_headers(
            provider,
            "https://openapi.alipan.com/adrive/v1.0/user/getDriveInfo",
            &mut headers,
        );
        assert_eq!(
            headers["x-canary"],
            "client=windows,app=adrive,version=v4.12.0"
        );
        assert_eq!(headers["origin"], "https://www.aliyundrive.com");
        let mut headers = Headers::from([("User-Agent".into(), "provider-specific-agent".into())]);
        provider_headers(provider, "https://api.aliyundrive.com/list", &mut headers);
        assert_eq!(headers.len(), 4);
        assert_eq!(headers["User-Agent"], "provider-specific-agent");
        assert!(!headers.contains_key("user-agent"));
        let mut headers = Headers::new();
        provider_headers(
            provider,
            "https://alipan.com.attacker.test/list",
            &mut headers,
        );
        assert!(headers.is_empty());
    }
}

#[tokio::test]
async fn hls_child_refreshes_headers_without_replacing_segment_with_root() {
    let f = hls_fixture().await;
    let count = Arc::new(AtomicUsize::new(0));
    let observed = count.clone();
    let g = Gateway::new(Arc::new(move |mut source| {
        observed.fetch_add(1, Ordering::SeqCst);
        Box::pin(async move {
            source
                .headers
                .insert("X-Emby-Token".into(), "synthetic-hls".into());
            Ok(source)
        })
    }))
    .unwrap();
    let source = media(&f.base, "/hls/master.m3u8");
    let local = g.register(source).await.unwrap();
    let token = local.rsplit('/').next().unwrap();
    let resource = g.resources.read().await.get(token).unwrap().clone();
    let upstream = Url::parse(&format!("{}/hls/master.m3u8", f.base)).unwrap();
    let child = resource.hls.wrap(&local, &upstream, "key.bin").unwrap();
    let response = Client::new().get(child).send().await.unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(response.bytes().await.unwrap().as_ref(), &[7u8; 16]);
    assert_eq!(count.load(Ordering::SeqCst), 1);
}

#[tokio::test]
async fn changed_hls_session_invalidates_old_child_links() {
    let f = hls_fixture().await;
    let g = Gateway::new(Arc::new(move |mut source| {
        Box::pin(async move {
            source.url.push_str("?session=new");
            source
                .headers
                .insert("X-Emby-Token".into(), "synthetic-hls".into());
            Ok(source)
        })
    }))
    .unwrap();
    let local = g
        .register(media(&f.base, "/hls/master.m3u8"))
        .await
        .unwrap();
    let token = local.rsplit('/').next().unwrap();
    let resource = g.resources.read().await.get(token).unwrap().clone();
    let upstream = Url::parse(&format!("{}/hls/master.m3u8", f.base)).unwrap();
    let old = resource.hls.wrap(&local, &upstream, "key.bin").unwrap();
    let old_generation = resource.hls.generation();
    let (old_target, old_role) = resource.hls.open(old.rsplit('/').next().unwrap()).unwrap();
    let client = Client::new();
    let rejected = client.get(&old).send().await.unwrap();
    assert_eq!(rejected.status(), StatusCode::BAD_GATEWAY);
    assert_eq!(rejected.text().await.unwrap(), "HLS_SESSION_CHANGED");
    assert!(g.take_hls_recovery(&local).await);
    assert!(!g.take_hls_recovery(&local).await);
    let stale = g
        .stream(
            resource.clone(),
            Method::GET,
            HeaderMap::new(),
            token,
            Some((old_target, old_generation, old_role)),
        )
        .await
        .err()
        .unwrap();
    assert_eq!(stale.code, "HLS_SESSION_CHANGED");
    assert_eq!(
        client.get(&old).send().await.unwrap().status(),
        StatusCode::NOT_FOUND
    );
    let master = client
        .get(&local)
        .send()
        .await
        .unwrap()
        .text()
        .await
        .unwrap();
    let fresh = master
        .lines()
        .find(|line| line.starts_with("http:"))
        .unwrap();
    assert_eq!(
        client.get(fresh).send().await.unwrap().status(),
        StatusCode::OK
    );
}

pub(crate) async fn hls_fixture() -> Fixture {
    hls_fixture_with_segment(SAMPLE.to_vec()).await
}
pub(crate) async fn hls_fixture_with_segment(segment: Vec<u8>) -> Fixture {
    fn authorized(headers: &HeaderMap) -> bool {
        headers.get("x-emby-token").and_then(|v| v.to_str().ok()) == Some("synthetic-hls")
            && headers.get("authorization").and_then(|v| v.to_str().ok())
                == Some("Bearer test-account")
    }
    let foreign_listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let foreign = format!("http://{}", foreign_listener.local_addr().unwrap());
    let foreign_router = Router::new().route(
        "/foreign.bin",
        get(|headers: HeaderMap| async move {
            if [
                "authorization",
                "cookie",
                "x-emby-token",
                "x-plex-token",
                "sessionkey",
                "signature",
            ]
            .iter()
            .any(|key| headers.contains_key(*key))
            {
                return (StatusCode::BAD_REQUEST, "credential leak");
            }
            (StatusCode::OK, "foreign-ok")
        }),
    );
    let router=Router::new()
     .route("/opaque",get(||async {([("content-type","application/vnd.apple.mpegurl")],"#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2,\nsegment.mp4\n#EXT-X-ENDLIST\n")}))
     .route("/hls/master.m3u8",get(|headers:HeaderMap|async move{if !authorized(&headers){return StatusCode::UNAUTHORIZED.into_response()}([("content-type","application/vnd.apple.mpegurl")],"#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000000\nvariant.m3u8?api_key=synthetic-hls\n").into_response()}))
     .route("/hls/variant.m3u8",get(move|headers:HeaderMap|{let foreign=foreign.clone();async move{if !authorized(&headers){return StatusCode::UNAUTHORIZED.into_response()}([("content-type","application/vnd.apple.mpegurl")],format!("#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXT-X-KEY:METHOD=AES-128,URI=\"key.bin?api_key=synthetic-hls\"\n#EXT-X-MAP:URI=\"segment.mp4\"\n#EXTINF:2,\nsegment.mp4?api_key=synthetic-hls\n#EXTINF:2,\n{foreign}/foreign.bin\n#EXT-X-ENDLIST\n")).into_response()}}))
     .route("/hls/key.bin",get(|headers:HeaderMap|async move{if !authorized(&headers){return StatusCode::UNAUTHORIZED.into_response()}vec![7u8;16].into_response()}))
     .route("/hls/segment.mp4",get(move |headers:HeaderMap|{let segment=segment.clone();async move{
       if !authorized(&headers){return StatusCode::UNAUTHORIZED.into_response()}
       if let Some(range)=headers.get("range").and_then(|v|v.to_str().ok()){if range=="bytes=0-7"{return(StatusCode::PARTIAL_CONTENT,[("content-type","video/mp4"),("content-range",&format!("bytes 0-7/{}",SAMPLE.len()))],SAMPLE[..8].to_vec()).into_response()}}
       ([("content-type","video/mp4"),("accept-ranges","bytes")],segment).into_response()
     }}))
     .route("/hls/direct-master.m3u8",get(|headers:HeaderMap|async move{if !authorized(&headers){return StatusCode::UNAUTHORIZED.into_response()}([("content-type","application/vnd.apple.mpegurl")],"#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000000\nplay.m3u8?api_key=synthetic-hls\n").into_response()}))
     .route("/hls/play.m3u8",get(|headers:HeaderMap|async move{if !authorized(&headers){return StatusCode::UNAUTHORIZED.into_response()}([("content-type","application/vnd.apple.mpegurl")],"#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-TARGETDURATION:3\n#EXT-X-MEDIA-SEQUENCE:0\n#EXT-X-PLAYLIST-TYPE:VOD\n#EXTINF:2,\nsegment.mp4?api_key=synthetic-hls\n#EXT-X-ENDLIST\n").into_response()}));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let task = tokio::spawn(async move {
        tokio::select! {_=axum::serve(listener,router)=>{},_=axum::serve(foreign_listener,foreign_router)=>{}}
    });
    Fixture {
        base,
        refreshes: Arc::new(AtomicUsize::new(0)),
        task,
    }
}
#[tokio::test]
async fn hls_failures_keep_the_first_upstream_status_separate_from_root_metadata() {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let router = Router::new()
        .route("/master", get(|| async {
            ([("content-type", "application/vnd.apple.mpegurl")],
             "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=128\nvariant?token=private\n")
        }))
        .route("/variant", get(|| async {
            ([("content-type", "application/vnd.apple.mpegurl")],
             "#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI=\"key\"\n#EXTINF:2,\n#EXT-X-BYTERANGE:80@0\nfirst\n#EXTINF:2,\nnext\n")
        }))
        .route("/first", get(|| async { StatusCode::INTERNAL_SERVER_ERROR }))
        .route("/next", get(|| async { "ok" }));
    let task = tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
    let gateway = Gateway::new(Arc::new(|media| Box::pin(async move { Ok(media) }))).unwrap();
    let root = gateway.register_test(media(&base, "/master")).await.unwrap();
    let client = Client::new();
    let master = client.get(&root).send().await.unwrap().text().await.unwrap();
    assert!(!master.contains("private"));
    let playlist = client.get(master.lines().last().unwrap()).send().await.unwrap().text().await.unwrap();
    let mut segments = playlist.lines().filter(|line| line.starts_with("http:"));
    let key = playlist.split('"').nth(1).unwrap();
    assert_eq!(client.get(segments.next().unwrap()).send().await.unwrap().status(), 500);
    let diag = gateway.last_diagnostic_snapshot(&root).await.unwrap();
    assert_eq!(diag.http_status, Some(500));
    assert_eq!(diag.http_status_source, Some("hls_segment"));
    assert_eq!(diag.response.as_ref().unwrap().status, 200);
    assert_eq!(diag.response.unwrap().content_category, Some("playlist"));
    assert_eq!(client.get(segments.next().unwrap()).send().await.unwrap().status(), 200);
    let diag = gateway.last_diagnostic_snapshot(&root).await.unwrap();
    assert_eq!(diag.http_status, None);
    assert_eq!(diag.http_status_source, None);
    assert_eq!(diag.first_upstream_failure, Some((500, "hls_segment")));
    assert_eq!(client.get(key).send().await.unwrap().status(), 404);
    let diag = gateway.last_diagnostic_snapshot(&root).await.unwrap();
    assert_eq!(diag.http_status, Some(404));
    assert_eq!(diag.http_status_source, Some("hls_key"));
    assert_eq!(diag.first_upstream_failure, Some((500, "hls_segment")));
    assert!(!format!("{diag:?}").contains("private"));
    gateway.revoke(&root).await;
    task.abort();
}

#[tokio::test]
async fn hls_nested_manifests_keys_maps_and_segments_keep_auth_and_range_but_not_cross_origin_secrets(
) {
    let fixture = hls_fixture().await;
    let gateway = gateway(&fixture);
    let mut source = media(&fixture.base, "/hls/master.m3u8");
    source
        .headers
        .insert("X-Emby-Token".into(), "synthetic-hls".into());
    let url = gateway.register(source).await.unwrap();
    let client = Client::new();
    assert!(gateway.is_hls(&url).await);
    let opaque = gateway.register(media(&fixture.base, "/opaque")).await.unwrap();
    assert!(!gateway.is_hls(&opaque).await);
    assert!(client.get(&opaque).send().await.unwrap().status().is_success());
    assert!(gateway.is_hls(&opaque).await);
    gateway.revoke(&opaque).await;
    let master = client.get(&url).send().await.unwrap().text().await.unwrap();
    assert!(master.starts_with("#EXTM3U"));
    assert!(!master.contains("synthetic-hls"));
    let variant = master
        .lines()
        .find(|line| line.starts_with("http:"))
        .unwrap();
    let text = client
        .get(variant)
        .send()
        .await
        .unwrap()
        .text()
        .await
        .unwrap();
    assert!(text.starts_with("#EXTM3U"));
    assert!(!text.contains("synthetic-hls"));
    let attributes = regex::Regex::new(r#"URI="([^"]+)""#).unwrap();
    let values: Vec<_> = attributes
        .captures_iter(&text)
        .map(|capture| capture[1].to_owned())
        .collect();
    assert_eq!(
        client
            .get(&values[0])
            .send()
            .await
            .unwrap()
            .bytes()
            .await
            .unwrap()
            .as_ref(),
        &[7u8; 16]
    );
    let segments: Vec<_> = text
        .lines()
        .filter(|line| line.starts_with("http:"))
        .collect();
    let response = client
        .get(segments[0])
        .header("range", "bytes=0-7")
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), 206);
    assert_eq!(response.bytes().await.unwrap().as_ref(), &SAMPLE[..8]);
    assert_eq!(
        client
            .get(segments[1])
            .send()
            .await
            .unwrap()
            .text()
            .await
            .unwrap(),
        "foreign-ok"
    );
    let map = client.get(&values[1]).send().await.unwrap();
    assert_eq!(map.status(), 200);
    assert_eq!(map.bytes().await.unwrap().as_ref(), SAMPLE);
    gateway.revoke(&url).await;
    assert_eq!(client.get(segments[0]).send().await.unwrap().status(), 404);
}


async fn opaque_hls_playlist_fixture() -> Fixture {
    fn authorized(headers: &HeaderMap) -> bool {
        headers.get("authorization").and_then(|value| value.to_str().ok()) == Some("Bearer test-account")
    }
    fn has_range(headers: &HeaderMap) -> bool {
        headers.contains_key("range") || headers.contains_key("if-range")
    }
    async fn bytes(headers: HeaderMap) -> Response {
        if !authorized(&headers) {
            return StatusCode::UNAUTHORIZED.into_response();
        }
        if headers.get("range").and_then(|value| value.to_str().ok()) != Some("bytes=0-1")
            || headers.get("if-range").and_then(|value| value.to_str().ok()) != Some("\"fixture\"")
        {
            return StatusCode::RANGE_NOT_SATISFIABLE.into_response();
        }
        (StatusCode::PARTIAL_CONTENT, [("content-range", "bytes 0-1/4")], "ab").into_response()
    }
    let router = Router::new()
        .route("/master.m3u8", get(|| async {
            ([("content-type", "application/vnd.apple.mpegurl")],
             "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=128\nbranch?token=fixture\n#EXT-X-STREAM-INF:BANDWIDTH=256\nbad\n#EXT-X-STREAM-INF:BANDWIDTH=512\npartial\n#EXT-X-STREAM-INF:BANDWIDTH=1024\nlarge\n")
        }))
        .route("/branch", get(|headers: HeaderMap| async move {
            if !authorized(&headers) { return StatusCode::UNAUTHORIZED.into_response(); }
            if has_range(&headers) { return StatusCode::RANGE_NOT_SATISFIABLE.into_response(); }
            (StatusCode::FOUND, [("location", "/shifted/variant?token=fixture")]).into_response()
        }))
        .route("/shifted/variant", get(|headers: HeaderMap| async move {
            if !authorized(&headers) { return StatusCode::UNAUTHORIZED.into_response(); }
            if has_range(&headers) { return StatusCode::RANGE_NOT_SATISFIABLE.into_response(); }
            ([("content-type", "application/octet-stream")],
             "#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXT-X-KEY:METHOD=AES-128,URI=\"key\"\n#EXT-X-MAP:URI=\"init\"\n#EXTINF:2,\n#EXT-X-BYTERANGE:2@0\nsegment\n#EXT-X-ENDLIST\n").into_response()
        }))
        .route("/shifted/key", get(bytes))
        .route("/shifted/init", get(bytes))
        .route("/shifted/segment", get(bytes))
        .route("/bad", get(|| async {
            ([("content-type", "application/octet-stream")], "not a playlist")
        }))
        .route("/partial", get(|| async {
            (StatusCode::PARTIAL_CONTENT,
             [("content-type", "application/octet-stream"), ("content-range", "bytes 0-7/100")],
             "#EXTM3U\n")
        }))
        .route("/large", get(|| async {
            ([("content-type", "application/octet-stream")], vec![b'x'; 8 * 1024 * 1024 + 1])
        }))
        .route("/UPPER.M3U8", get(|headers: HeaderMap| async move {
            if has_range(&headers) { return StatusCode::RANGE_NOT_SATISFIABLE.into_response(); }
            ([("content-type", "application/octet-stream")], "#EXTM3U\n#EXTINF:2,\nsegment\n").into_response()
        }));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let task = tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
    Fixture { base, refreshes: Arc::new(AtomicUsize::new(0)), task }
}

async fn assert_opaque_hls_playlist_rewritten(with_range: bool) {
    let fixture = opaque_hls_playlist_fixture().await;
    let gateway = Gateway::new(Arc::new(|media| Box::pin(async move { Ok(media) }))).unwrap();
    let root = gateway.register_test(media(&fixture.base, "/master.m3u8")).await.unwrap();
    let client = Client::new();
    let master = client.get(&root).send().await.unwrap().text().await.unwrap();
    let variant = master.lines().find(|line| line.starts_with("http:")).unwrap();
    let mut request = client.get(variant);
    if with_range {
        request = request.header("range", "bytes=0-7").header("if-range", "\"fixture\"");
    }
    let response = request.send().await.unwrap();
    assert_eq!(response.status(), 200);
    assert_eq!(response.headers()["content-type"], "application/vnd.apple.mpegurl");
    let manifest = response.text().await.unwrap();
    assert!(manifest.starts_with("#EXTM3U"));
    assert!(!manifest.contains("token=fixture"));
    assert!(!manifest.contains("URI=\"key\""));
    assert!(!manifest.contains("URI=\"init\""));
    assert!(manifest.contains("#EXT-X-BYTERANGE:2@0"));
    assert!(manifest.contains("#EXT-X-ENDLIST"));
    let uri = regex::Regex::new(r#"URI="([^"]+)""#).unwrap();
    let mut children: Vec<&str> = uri.captures_iter(&manifest)
        .map(|capture| capture.get(1).unwrap().as_str()).collect();
    children.extend(manifest.lines().filter(|line| line.starts_with("http:")));
    assert_eq!(children.len(), 3);
    for child in children {
        // The child URIs must be resolved relative to the final redirected
        // upstream path, not the intermediate URL or the localhost proxy.
        assert!(child.starts_with(&format!("{root}/hls/")));
        let response = client.get(child).header("range", "bytes=0-1")
            .header("if-range", "\"fixture\"").send().await.unwrap();
        assert_eq!(response.status(), 206);
        assert_eq!(response.bytes().await.unwrap().as_ref(), b"ab");
    }
    gateway.revoke(&root).await;
}

#[tokio::test]
async fn extensionless_hls_playlist_role_rewrites_generic_mime_after_redirect() {
    assert_opaque_hls_playlist_rewritten(false).await;
}

#[tokio::test]
async fn extensionless_hls_playlist_role_ignores_ranges_but_children_keep_them() {
    assert_opaque_hls_playlist_rewritten(true).await;
}

#[tokio::test]
async fn known_hls_playlist_refuses_malformed_partial_or_oversized_bodies() {
    let fixture = opaque_hls_playlist_fixture().await;
    let gateway = Gateway::new(Arc::new(|media| Box::pin(async move { Ok(media) }))).unwrap();
    let root = gateway.register_test(media(&fixture.base, "/master.m3u8")).await.unwrap();
    let client = Client::new();
    let master = client.get(&root).send().await.unwrap().text().await.unwrap();
    let children: Vec<_> = master.lines().filter(|line| line.starts_with("http:")).collect();
    assert_eq!(children.len(), 4);
    for (child, expected) in children[1..].iter().zip(["HLS_MANIFEST", "HLS_MANIFEST", "BODY_LIMIT"]) {
        let response = client.get(*child).send().await.unwrap();
        assert_eq!(response.status(), 502);
        assert_eq!(response.text().await.unwrap(), expected);
    }
    gateway.revoke(&root).await;
}

#[tokio::test]
async fn uppercase_hls_manifest_refuses_range_but_rewrites_full_body() {
    let fixture = opaque_hls_playlist_fixture().await;
    let gateway = Gateway::new(Arc::new(|media| Box::pin(async move { Ok(media) }))).unwrap();
    let root = gateway.register_test(media(&fixture.base, "/UPPER.M3U8")).await.unwrap();
    let response = Client::new().get(&root)
        .header("range", "bytes=0-7").header("if-range", "\"fixture\"")
        .send().await.unwrap();
    assert_eq!(response.status(), 200);
    assert_eq!(response.headers()["content-type"], "application/vnd.apple.mpegurl");
    assert!(response.text().await.unwrap().lines().last().unwrap().starts_with(&format!("{root}/hls/")));
    gateway.revoke(&root).await;
}

#[tokio::test]
async fn cross_origin_307_cannot_forward_private_request_bodies() {
    use axum::routing::post;
    let calls = Arc::new(AtomicUsize::new(0));
    let observed = calls.clone();
    let destination = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let target = format!("http://{}/receive", destination.local_addr().unwrap());
    let receiver = Router::new().route(
        "/receive",
        post(move || {
            let calls = observed.clone();
            async move {
                calls.fetch_add(1, Ordering::SeqCst);
                "unexpected"
            }
        }),
    );
    let source = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", source.local_addr().unwrap());
    let router = Router::new().route(
        "/redirect",
        post(move || {
            let target = target.clone();
            async move { (StatusCode::TEMPORARY_REDIRECT, [("location", target)]) }
        }),
    );
    let task = tokio::spawn(async move {
        tokio::select! {_=axum::serve(destination,receiver)=>{},_=axum::serve(source,router)=>{}}
    });
    let gateway = Gateway::new(Arc::new(|_| {
        Box::pin(async { Err(failure("UNUSED", "unused test refresh")) })
    }))
    .unwrap();
    let mut request = request(&base, "/redirect");
    request.method = "POST".into();
    request.body = Some(br#"{"password":"synthetic"}"#.to_vec());
    assert_eq!(
        gateway.request(request).await.err().unwrap().code,
        "REDIRECT_ORIGIN"
    );
    assert_eq!(calls.load(Ordering::SeqCst), 0);
    task.abort();
}

#[tokio::test]
async fn lazy_queue_resolution_preserves_identity_and_rejects_cross_account_results() {
    let original = media("https://fixture.test", "/unused");
    let g = Gateway::new(Arc::new(|mut source| {
        Box::pin(async move {
            source.url = "https://fixture.test/fresh".into();
            Ok(source)
        })
    }))
    .unwrap();
    assert_eq!(
        g.resolve_queue_item(original.clone()).await.unwrap().url,
        "https://fixture.test/fresh"
    );
    let wrong = Gateway::new(Arc::new(|mut source| {
        Box::pin(async move {
            source.account_id = "another".into();
            source.url = "https://fixture.test/fresh".into();
            Ok(source)
        })
    }))
    .unwrap();
    assert_eq!(
        wrong.resolve_queue_item(original).await.unwrap_err().code,
        "REFRESH_IDENTITY"
    );
}

#[tokio::test]
async fn queue_resolver_uses_only_committed_identity_and_rejects_owner_changes(){
    let gateway=Gateway::with_identity(Arc::new(|mut media|Box::pin(async move{assert_eq!(media.file_id,"new");media.url="https://example.invalid/new".into();Ok(media)})),Arc::new(|media|{let mut next=media.clone();if next.file_id=="old"{next.file_id="new".into();next.url="boxplayer-queue:".into();next.headers.clear();}Ok(next)})).unwrap();
    let mut original=media("https://example.invalid","/old");original.file_id="old".into();
    let resolved=gateway.resolve_queue_item(original.clone()).await.unwrap();assert_eq!(resolved.file_id,"new");assert_eq!(resolved.url,"https://example.invalid/new");
    let bad=Gateway::with_identity(Arc::new(|media|Box::pin(async move{Ok(media)})),Arc::new(|media|{let mut next=media.clone();next.account_id="foreign".into();Ok(next)})).unwrap();
    assert_eq!(bad.resolve_queue_item(original).await.unwrap_err().code,"REFRESH_IDENTITY");
}
#[tokio::test]
async fn queue_resolver_rejects_identity_changed_while_refresh_was_in_flight(){
    let generation=Arc::new(AtomicUsize::new(0));let updated=generation.clone();
    let gateway=Gateway::with_identity(Arc::new(move |mut media|{updated.store(1,Ordering::SeqCst);Box::pin(async move{media.url="https://example.invalid/new".into();Ok(media)})}),Arc::new(move |media|{let mut next=media.clone();if generation.load(Ordering::SeqCst)==1{next.file_id="later".into();}Ok(next)})).unwrap();
    assert_eq!(gateway.resolve_queue_item(media("https://example.invalid","/old")).await.unwrap_err().code,"REFRESH_IDENTITY");
}

#[test]
fn pending_subtitles_follow_committed_root_alias_and_keep_account_scope(){
    let gateway=Gateway::with_identity(Arc::new(|media|Box::pin(async move{Ok(media)})),Arc::new(|media|{let mut next=media.clone();if next.account_id=="account"{next.file_id=match next.file_id.as_str(){"old"=>"new","subtitle"=>"new-subtitle",other=>other}.into();if next.file_id!=media.file_id{next.url="boxplayer-queue:".into();next.headers.clear();}}Ok(next)})).unwrap();
    let mut root=media("https://example.invalid","/root");root.account_id="account".into();root.source_id="account".into();root.file_id="old".into();
    let mut subtitle=root.clone();subtitle.file_id="subtitle".into();gateway.set_subtitles(&root,vec![crate::player::Subtitle{title:"Custom".into(),media:subtitle}]);
    let mut foreign=root.clone();foreign.account_id="foreign".into();foreign.source_id="foreign".into();assert!(gateway.take_subtitles(&foreign).is_empty());
    root.file_id="new".into();let rows=gateway.take_subtitles(&root);assert_eq!(rows.len(),1);assert_eq!(rows[0].media.file_id,"new-subtitle");assert_eq!(rows[0].title,"Custom");assert_eq!(rows[0].media.url,"boxplayer-queue:");assert!(gateway.take_subtitles(&root).is_empty());
}

#[tokio::test]async fn native_upload_stream_throttles_actual_send_and_cancels_before_next_chunk(){
 use crate::transfer::{limits::Limiter,upload::UploadFlow};use std::time::{Instant,Duration};
 let received=Arc::new(Mutex::new(Vec::<(Instant,usize)>::new()));let observed=received.clone();let listener=tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();let url=format!("http://{}/upload",listener.local_addr().unwrap());let router=Router::new().route("/upload",axum::routing::put(move|body:axum::body::Body|{let observed=observed.clone();async move{let mut stream=body.into_data_stream();while let Some(chunk)=stream.next().await{if let Ok(chunk)=chunk{observed.lock().unwrap().push((Instant::now(),chunk.len()));}}"ok"}}));let server=tokio::spawn(async move{axum::serve(listener,router).await.unwrap()});
 let gateway=Gateway::new(Arc::new(|media|Box::pin(async move{Ok(media)}))).unwrap();let rate=Arc::new(Limiter::new(65536));let cancel=CancellationToken::new();let flow=UploadFlow{global:rate.clone(),task:Arc::new(Limiter::new(0)),cancel:cancel.clone(),reject_redirects:false};let request=HttpRequest{request_id:"stream".into(),provider_id:String::new(),account_id:String::new(),method:"PUT".into(),url:url.clone(),headers:Default::default(),body:Some(vec![7;49152]),timeout_ms:Some(1000),proxy:None};let start=Instant::now();gateway.request_controlled(request.clone(),Some(flow.clone())).await.unwrap();assert!(start.elapsed()>=Duration::from_millis(600));let points=received.lock().unwrap().clone();assert_eq!(points.iter().map(|(_,length)|length).sum::<usize>(),49152);assert!(points.last().unwrap().0.duration_since(points[0].0)>=Duration::from_millis(200));
 received.lock().unwrap().clear();rate.set(1);let stop=cancel.clone();tokio::spawn(async move{tokio::time::sleep(Duration::from_millis(30)).await;stop.cancel();});let start=Instant::now();assert!(gateway.request_controlled(request,Some(flow)).await.is_err());assert!(start.elapsed()<Duration::from_secs(1));assert!(received.lock().unwrap().is_empty());server.abort();
}

#[tokio::test]
async fn expired_playback_variant_uses_its_own_resolver() {
    let f = fixture().await;
    let gateway = gateway(&f);
    let variant_refreshes = Arc::new(AtomicUsize::new(0));
    let refreshes = variant_refreshes.clone();
    let base = f.base.clone();
    let refresh: RefreshHook = Arc::new(move |mut original| {
        let target = media(&base, "/media");
        refreshes.fetch_add(1, Ordering::SeqCst);
        Box::pin(async move {
            original.url = target.url;
            original.headers = target.headers;
            Ok(original)
        })
    });
    let proxy = gateway.register_variant(media(&f.base, "/unauthorized"), refresh).await.unwrap();
    let response = Client::new().get(&proxy).header("Range", "bytes=0-7").send().await.unwrap();
    assert_eq!(response.status(), StatusCode::PARTIAL_CONTENT);
    assert_eq!(response.bytes().await.unwrap().as_ref(), &SAMPLE[..8]);
    assert_eq!(variant_refreshes.load(Ordering::SeqCst), 1);
    assert_eq!(f.refreshes.load(Ordering::SeqCst), 0);
    gateway.revoke(&proxy).await;
}


#[tokio::test]
async fn startup_recovery_is_bounded_and_ignores_permanent_http_errors() {
    let f = fixture().await;
    let gateway = gateway(&f);
    let client = Client::new();
    let unavailable = gateway.register(media(&f.base, "/startup-unavailable")).await.unwrap();
    let missing = gateway.register(media(&f.base, "/missing")).await.unwrap();

    assert!(!gateway.refresh_failed_start(&unavailable).await.unwrap());
    assert_eq!(client.get(&missing).send().await.unwrap().status(), StatusCode::NOT_FOUND);
    assert!(!gateway.refresh_failed_start(&missing).await.unwrap());
    assert_eq!(client.get(&unavailable).send().await.unwrap().status(), StatusCode::SERVICE_UNAVAILABLE);
    assert!(gateway.refresh_failed_start(&unavailable).await.unwrap());
    let result = client.get(&unavailable).header("Range", "bytes=0-7").send().await.unwrap();
    assert_eq!(result.status(), StatusCode::PARTIAL_CONTENT);
    assert_eq!(result.bytes().await.unwrap().as_ref(), &SAMPLE[..8]);
    assert!(!gateway.refresh_failed_start(&unavailable).await.unwrap());
    assert_eq!(f.refreshes.load(Ordering::SeqCst), 1);
    gateway.revoke(&unavailable).await;
    gateway.revoke(&missing).await;
}

#[tokio::test]
async fn gateway_resumes_range_and_marks_startup_retryable_after_429_rate_limit() {
    use axum::body::Bytes;
    const CUT: usize = 32_768;
    let calls = Arc::new(AtomicUsize::new(0));
    let startup_calls = Arc::new(AtomicUsize::new(0));
    let router = Router::new()
        .route("/ratelimit-stream", get({
            let calls = calls.clone();
            move |headers: HeaderMap| {
                let calls = calls.clone();
                async move {
                    let count = calls.fetch_add(1, Ordering::SeqCst);
                    let end = SAMPLE.len() - 1;
                    if headers.get("if-range").is_some() {
                        if count == 1 {
                            return Response::builder()
                                .status(StatusCode::TOO_MANY_REQUESTS)
                                .header("retry-after", "0")
                                .body(Body::empty())
                                .unwrap();
                        }
                        return Response::builder()
                            .status(StatusCode::PARTIAL_CONTENT)
                            .header("content-type", "video/mp4")
                            .header("etag", "\"rate-test\"")
                            .header("content-length", SAMPLE.len() - CUT)
                            .header("content-range", format!("bytes {CUT}-{end}/{}", SAMPLE.len()))
                            .body(Body::from(&SAMPLE[CUT..]))
                            .unwrap();
                    }
                    let stream = async_stream::stream! {
                        yield Ok::<_, std::io::Error>(Bytes::from_static(&SAMPLE[..CUT]));
                        tokio::time::sleep(Duration::from_millis(30)).await;
                        yield Err(std::io::Error::from(std::io::ErrorKind::ConnectionReset));
                    };
                    Response::builder()
                        .status(StatusCode::OK)
                        .header("accept-ranges", "bytes")
                        .header("content-type", "video/mp4")
                        .header("etag", "\"rate-test\"")
                        .header("content-length", SAMPLE.len())
                        .body(Body::from_stream(stream))
                        .unwrap()
                }
            }
        }))
        .route("/ratelimit-start", get({
            let startup_calls = startup_calls.clone();
            move || {
                let startup_calls = startup_calls.clone();
                async move {
                    let n = startup_calls.fetch_add(1, Ordering::SeqCst);
                    if n == 0 {
                        Response::builder()
                            .status(StatusCode::TOO_MANY_REQUESTS)
                            .header("retry-after", "1")
                            .body(Body::empty())
                            .unwrap()
                    } else {
                        Response::builder()
                            .status(StatusCode::PARTIAL_CONTENT)
                            .header("content-type", "video/mp4")
                            .header("content-length", 8)
                            .header("content-range", format!("bytes 0-7/{}", SAMPLE.len()))
                            .body(Body::from(&SAMPLE[..8]))
                            .unwrap()
                    }
                }
            }
        }));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let server = tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
    let base = format!("http://{addr}");
    let gateway = Gateway::new(Arc::new(|m| Box::pin(async move { Ok(m) }))).unwrap();

    // 1. Mid-stream 429 rate-limit during range resume recovers cleanly
    let stream_url = gateway.register(media(&base, "/ratelimit-stream")).await.unwrap();
    let client = Client::new();
    let resp = client.get(&stream_url).send().await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let body = resp.bytes().await.unwrap();
    assert_eq!(body.as_ref(), SAMPLE);
    assert!(calls.load(Ordering::SeqCst) >= 3);
    gateway.revoke(&stream_url).await;

    // 2. Startup 429 marks startup_retryable so refresh_failed_start succeeds
    let start_url = gateway.register(media(&base, "/ratelimit-start")).await.unwrap();
    assert_eq!(client.get(&start_url).send().await.unwrap().status(), StatusCode::TOO_MANY_REQUESTS);
    assert_eq!(
        gateway.last_failure_reason(&start_url).await.as_deref(),
        Some("媒体源请求过于频繁，已被限流（HTTP 429），请稍后重试")
    );
    assert!(gateway.refresh_failed_start(&start_url).await.unwrap());
    assert_eq!(gateway.last_failure_reason(&start_url).await, None);
    let ok = client.get(&start_url).header("Range", "bytes=0-7").send().await.unwrap();
    assert_eq!(ok.status(), StatusCode::PARTIAL_CONTENT);
    assert_eq!(ok.bytes().await.unwrap().as_ref(), &SAMPLE[..8]);
    gateway.revoke(&start_url).await;
    server.abort();
}

#[tokio::test]
async fn rejected_link_refresh_keeps_only_a_typed_api_status() {
    let f = fixture().await;
    for status in [Some(401), None] {
        let g = Gateway::new(Arc::new(move |_| Box::pin(async move {
            Err(failure("PROVIDER_PENDING", "private text 401")
                .with_source_status(status.unwrap_or_default()))
        }))).unwrap();
        let url = g.register(media(&f.base, "/expired")).await.unwrap();
        assert_eq!(Client::new().get(&url).send().await.unwrap().status(), StatusCode::BAD_GATEWAY);
        let diag = g.last_diagnostic_snapshot(&url).await.unwrap();
        assert_eq!(diag.last_auth_refresh, Some("resolve_failed"));
        assert_eq!(diag.http_status, status);
        assert_eq!(diag.http_status_source, status.map(|_| "source_api"));
        assert_eq!(diag.gateway_error.as_deref(), Some("PROVIDER_PENDING"));
        assert!(!format!("{diag:?}").contains("private text"));
        g.revoke(&url).await;
    }
}

#[tokio::test]
async fn gateway_records_terminal_403_reason_for_player_errors() {
    let app = Router::new().route(
        "/forbidden",
        get(|| async { (StatusCode::FORBIDDEN, "AccessDenied") }),
    );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    let base = format!("http://{addr}");
    let gateway = Gateway::new(Arc::new(|m| Box::pin(async move { Ok(m) }))).unwrap();
    let url = gateway.register(media(&base, "/forbidden")).await.unwrap();

    let resp = Client::new().get(&url).send().await.unwrap();
    assert_eq!(resp.status(), StatusCode::FORBIDDEN);
    assert_eq!(
        gateway.last_failure_reason(&url).await.as_deref(),
        Some("媒体源拒绝访问（HTTP 403），可能是登录态失效、链接过期或触发风控")
    );
    let diag = gateway.last_diagnostic_snapshot(&url).await.unwrap();
    assert_eq!(diag.last_auth_refresh, Some("unchanged"));
    assert_eq!(diag.http_status, Some(403));
    let mut public = media(&base, "/forbidden");
    public.account_id = "public".into();
    public.source_id = "public".into();
    public.headers.clear();
    let plain = gateway.register_public(public).await.unwrap();
    assert_eq!(Client::new().get(&plain).send().await.unwrap().status(), StatusCode::FORBIDDEN);
    assert_eq!(gateway.last_diagnostic_snapshot(&plain).await.unwrap().last_auth_refresh, Some("disabled"));
    gateway.revoke(&plain).await;
    gateway.revoke(&url).await;
    server.abort();
}

#[tokio::test]
async fn emby_stream_without_emby_path_or_legacy_headers_retries_403_with_senplayer_and_caches_host() {
    let calls = Arc::new(AtomicUsize::new(0));
    let calls_ref = calls.clone();
    let app = Router::new().route(
        "/videos/123/stream.mp4",
        get(move |headers: HeaderMap| {
            let calls_ref = calls_ref.clone();
            async move {
                calls_ref.fetch_add(1, Ordering::SeqCst);
                let ua = headers
                    .get(axum::http::header::USER_AGENT)
                    .and_then(|v| v.to_str().ok())
                    .unwrap_or("");
                if ua == "senplayer" {
                    (StatusCode::OK, "ok-stream")
                } else if ua == "Allowed/2" {
                    (StatusCode::FORBIDDEN, "custom")
                } else {
                    (StatusCode::FORBIDDEN, "blocked")
                }
            }
        }),
    );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    let base = format!("http://{addr}");
    let gateway = Gateway::new(Arc::new(|m| Box::pin(async move { Ok(m) }))).unwrap();

    // 1. Non-Emby account hitting 403 does NOT retry with senplayer (register_test disables URL refresh)
    let mut non_emby = media(&base, "/videos/123/stream.mp4");
    non_emby.account_id = "jellyfin-1".into();
    non_emby.headers.insert("Authorization".into(), "MediaBrowser Token=\"tok\"".into());
    let non_emby_url = gateway.register_test(non_emby).await.unwrap();
    let resp0 = Client::new().get(&non_emby_url).send().await.unwrap();
    assert_eq!(resp0.status(), StatusCode::FORBIDDEN);
    assert_eq!(calls.load(Ordering::SeqCst), 1);

    // 2. Emby account (no /emby/ path, no X-Emby-* headers) hits 403 -> retries once with "senplayer" -> 200 OK
    gateway.mark_emby_account("emby-1");
    let mut emby_media = media(&base, "/videos/123/stream.mp4");
    emby_media.account_id = "emby-1".into();
    emby_media.headers.remove("user-agent"); // Auto mode, as in a server account without an override.
    emby_media.headers.insert("Authorization".into(), "MediaBrowser Token=\"tok\"".into());
    let emby_url = gateway.register_test(emby_media).await.unwrap();
    let resp1 = Client::new().get(&emby_url).send().await.unwrap();
    assert_eq!(resp1.status(), StatusCode::OK);
    assert_eq!(resp1.text().await.unwrap(), "ok-stream");
    assert_eq!(calls.load(Ordering::SeqCst), 3); // 1 (non-emby) + 1 (403) + 1 (senplayer 200)
    let trace = gateway.last_diagnostic_snapshot(&emby_url).await.unwrap().response.unwrap().request.unwrap();
    assert_eq!(trace.user_agent, "compat");
    assert_eq!(trace.ua_retry_from, Some(403));
    assert_eq!(trace.access_mode, AccessMode::Header);

    // 3. Subsequent stream request to the same Emby host uses "senplayer" immediately (no extra 403)
    let resp2 = Client::new().get(&emby_url).send().await.unwrap();
    assert_eq!(resp2.status(), StatusCode::OK);
    assert_eq!(calls.load(Ordering::SeqCst), 4);

    // A hand-configured account on the same host never inherits the cached UA.
    let mut explicit = media(&base, "/videos/123/stream.mp4");
    explicit.account_id = "emby-2".into();
    gateway.mark_emby_account("emby-2");
    explicit.headers.insert("user-agent".into(), "Allowed/2".into());
    let explicit_url = gateway.register_test(explicit).await.unwrap();
    let denied = Client::new().get(&explicit_url).send().await.unwrap();
    assert_eq!(denied.status(), StatusCode::FORBIDDEN);
    assert_eq!(denied.text().await.unwrap(), "custom");
    assert_eq!(calls.load(Ordering::SeqCst), 5);
    gateway.revoke(&explicit_url).await;
    gateway.revoke(&non_emby_url).await;
    gateway.revoke(&emby_url).await;
    server.abort();
}

#[tokio::test]
async fn gateway_records_body_failure_after_200_and_206_responses() {
    use axum::body::Bytes;
    let calls = Arc::new(AtomicUsize::new(0));
    let app = Router::new()
        .route("/direct-drop", get(|| async {
            let stream = async_stream::stream! {
                yield Ok::<_, std::io::Error>(Bytes::from_static(b"partial"));
                tokio::time::sleep(Duration::from_millis(30)).await;
                yield Err(std::io::Error::from(std::io::ErrorKind::ConnectionReset));
            };
            Response::builder()
                .status(StatusCode::OK)
                .header("content-type", "video/mp4")
                .header("content-length", 1024)
                .body(Body::from_stream(stream))
                .unwrap()
        }))
        .route("/range-changed", get({
            let calls = calls.clone();
            move || {
                let calls = calls.clone();
                async move {
                    if calls.fetch_add(1, Ordering::SeqCst) == 0 {
                        let stream = async_stream::stream! {
                            yield Ok::<_, std::io::Error>(Bytes::from_static(b"abcd"));
                            tokio::time::sleep(Duration::from_millis(30)).await;
                            yield Err(std::io::Error::from(std::io::ErrorKind::ConnectionReset));
                        };
                        Response::builder()
                            .status(StatusCode::PARTIAL_CONTENT)
                            .header("content-type", "video/mp4")
                            .header("etag", "\"v1\"")
                            .header("content-length", 8)
                            .header("content-range", "bytes 0-7/16")
                            .body(Body::from_stream(stream))
                            .unwrap()
                    } else {
                        Response::builder()
                            .status(StatusCode::PARTIAL_CONTENT)
                            .header("content-type", "video/mp4")
                            .header("etag", "\"v2\"")
                            .header("content-length", 4)
                            .header("content-range", "bytes 4-7/16")
                            .body(Body::from(&b"wxyz"[..]))
                            .unwrap()
                    }
                }
            }
        }));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    let base = format!("http://{addr}");
    let gateway = Gateway::new(Arc::new(|m| Box::pin(async move { Ok(m) }))).unwrap();
    let client = Client::new();

    let direct_url = gateway.register_test(media(&base, "/direct-drop")).await.unwrap();
    let direct_resp = client.get(&direct_url).send().await.unwrap();
    assert_eq!(direct_resp.status(), StatusCode::OK);
    assert!(direct_resp.bytes().await.is_err());
    assert_eq!(
        gateway.last_failure_diagnostic(&direct_url).await,
        Some((None, Some("STREAM_INTERRUPTED".into())))
    );
    assert_eq!(
        gateway.last_failure_reason(&direct_url).await.as_deref(),
        Some("媒体传输中断，请检查网络或稍后重试")
    );
    gateway.revoke(&direct_url).await;

    let range_url = gateway.register_test(media(&base, "/range-changed")).await.unwrap();
    let range_resp = client.get(&range_url).header("Range", "bytes=0-7").send().await.unwrap();
    assert_eq!(range_resp.status(), StatusCode::PARTIAL_CONTENT);
    assert!(range_resp.bytes().await.is_err());
    assert_eq!(
        gateway.last_failure_diagnostic(&range_url).await,
        Some((None, Some("RANGE_CHANGED".into())))
    );
    assert_eq!(
        gateway.last_failure_reason(&range_url).await.as_deref(),
        Some("媒体源分段内容发生变化，无法继续续传")
    );
    gateway.revoke(&range_url).await;
    server.abort();
}

#[tokio::test]
async fn concurrent_range_body_reassembles_in_parallel_and_records_etag_mismatch() {
    let active = Arc::new(AtomicUsize::new(0));
    let peak = Arc::new(AtomicUsize::new(0));
    let payload: Arc<Vec<u8>> = Arc::new((0..(100 * 1024)).map(|i| (i * 31 % 251) as u8).collect());
    let mismatch_mode = Arc::new(AtomicBool::new(false));
    let app = Router::new().route("/concurrent", get({
        let active = active.clone();
        let peak = peak.clone();
        let payload = payload.clone();
        let mismatch_mode = mismatch_mode.clone();
        move |headers: HeaderMap| {
            let active = active.clone();
            let peak = peak.clone();
            let payload = payload.clone();
            let mismatch_mode = mismatch_mode.clone();
            async move {
                let raw = headers
                    .get("range")
                    .and_then(|v| v.to_str().ok())
                    .and_then(|v| v.strip_prefix("bytes="))
                    .unwrap_or("0-");
                let (s, e) = raw.split_once('-').unwrap_or(("0", ""));
                let start: usize = s.parse().unwrap_or(0);
                let total = payload.len();
                let end: usize = if e.is_empty() { total - 1 } else { e.parse().unwrap_or(total - 1) };
                let cur = active.fetch_add(1, Ordering::SeqCst) + 1;
                peak.fetch_max(cur, Ordering::SeqCst);
                tokio::time::sleep(Duration::from_millis(25)).await;
                active.fetch_sub(1, Ordering::SeqCst);
                let etag = if mismatch_mode.load(Ordering::SeqCst) && start > 0 {
                    "\"changed\""
                } else {
                    "\"stable\""
                };
                Response::builder()
                    .status(StatusCode::PARTIAL_CONTENT)
                    .header("content-type", "video/mp4")
                    .header("etag", etag)
                    .header("content-length", end - start + 1)
                    .header("content-range", format!("bytes {start}-{end}/{total}"))
                    .body(Body::from(payload[start..=end].to_vec()))
                    .unwrap()
            }
        }
    }));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    let upstream = format!("http://{addr}/concurrent");
    let parsed = Url::parse(&upstream).unwrap();
    assert_eq!(concurrent_range_config(&Url::parse("https://dl-pc-zb.drive.quark.cn/file").unwrap()), Some((3, 10 * 1024 * 1024)));
    assert_eq!(concurrent_range_config(&parsed), None);

    let gateway = Gateway::new(Arc::new(|m| Box::pin(async move { Ok(m) }))).unwrap();
    let resource = Arc::new(Resource {
        is_hls: AtomicBool::new(false),
        public_mp4: AtomicBool::new(false),
        recovery_pending: AtomicBool::new(false),
        startup_retryable: AtomicBool::new(false),
        startup_retried: AtomicBool::new(false),
        refresh_allowed: false,
        variant_refresh: None,
        hls: crate::hls::HlsKey::new().unwrap(),
        media: AsyncMutex::new(media(&format!("http://{addr}"), "/concurrent")),
        refresh_lock: AsyncMutex::new(()),
        last_failure: Mutex::new(None),
        first_upstream_failure: Default::default(),
        last_response: Mutex::new(None),
        opening_body: Default::default(),
        last_auth_refresh: Default::default(),
        cancel: CancellationToken::new(),
    });
    let client = Client::new();
    let initial = client.get(&upstream).header("Range", "bytes=0-32767").send().await.unwrap();
    let range = MediaByteRange { start: 0, end: payload.len() as u64 - 1, total: payload.len() as u64 };
    let ctx = RangeFetchCtx {
        gateway: gateway.clone(),
        client: client.clone(),
        resource: resource.clone(),
        request_url: upstream.clone(),
        response_url: parsed.clone(),
        headers: Headers::from([("if-range".into(), "\"stable\"".into())]),
        etag: "\"stable\"".into(),
        generation: resource.hls.generation(),
        is_emby_stream: false,
        cancel: resource.cancel.child_token(),
    };
    let body = concurrent_range_body(ctx, initial, range, 3, 16 * 1024);
    let collected = axum::body::to_bytes(body, 256 * 1024).await.unwrap();
    assert_eq!(collected.as_ref(), payload.as_slice());
    assert!(peak.load(Ordering::SeqCst) >= 2, "expected concurrent prefetch requests");

    // ETag change on a prefetched part records RANGE_CHANGED on the consumer.
    mismatch_mode.store(true, Ordering::SeqCst);
    let initial2 = client.get(&upstream).header("Range", "bytes=0-16383").send().await.unwrap();
    let ctx2 = RangeFetchCtx {
        gateway,
        client,
        resource: resource.clone(),
        request_url: upstream,
        response_url: parsed,
        headers: Headers::from([("if-range".into(), "\"stable\"".into())]),
        etag: "\"stable\"".into(),
        generation: resource.hls.generation(),
        is_emby_stream: false,
        cancel: resource.cancel.child_token(),
    };
    let body2 = concurrent_range_body(ctx2, initial2, range, 3, 16 * 1024);
    assert!(axum::body::to_bytes(body2, 256 * 1024).await.is_err());
    let recorded = resource.last_failure.lock().unwrap().clone();
    assert!(matches!(recorded, Some(ProxyFailure::Error { code: "RANGE_CHANGED", .. })));
    server.abort();
}

#[test]
fn redirect_handles_utf8_filenames_without_rewriting_signatures() {
    use reqwest::header::HeaderValue;
    let base = Url::parse("https://media.example/folder/start").unwrap();
    let value = HeaderValue::from_bytes("影片 1.mkv?sig=ab%2Bcd+ef&v=2".as_bytes()).unwrap();
    let target = redirect_target(&base, Some(&value)).unwrap();
    assert_eq!(target.as_str(), "https://media.example/folder/%E5%BD%B1%E7%89%87%201.mkv?sig=ab%2Bcd+ef&v=2");
    for raw in ["", "  ", "file:///tmp/file", "https://user:password@media.example/"] {
        assert!(redirect_target(&base, Some(&HeaderValue::from_str(raw).unwrap())).is_err());
    }
    let invalid = HeaderValue::from_bytes(&[0xff]).unwrap();
    assert_eq!(redirect_target(&base, Some(&invalid)).unwrap_err().code, "REDIRECT_INVALID");
    assert!(redirect_target(&base, None).is_err());
}

#[tokio::test]
async fn opening_shape_ignores_seeks_and_detects_html_behind_video_mime() {
    const BODY: &str = " <!DOCTYPE html><html>private login</html>";
    let app = Router::new().route("/movie", get(|headers: HeaderMap| async move {
        if headers.contains_key("range") {
            (StatusCode::PARTIAL_CONTENT, [("content-range", "bytes 10-11/100")], "{}").into_response()
        } else {
            ([("content-type", "video/mp4")], BODY).into_response()
        }
    }));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    let gateway = Gateway::new(Arc::new(|m| Box::pin(async move { Ok(m) }))).unwrap();
    let url = gateway.register(media(&base, "/movie")).await.unwrap();
    let client = Client::new();
    let seek = client.get(&url).header("range", "bytes=10-11").send().await.unwrap();
    assert_eq!(seek.text().await.unwrap(), "{}");
    assert!(gateway.last_diagnostic_snapshot(&url).await.unwrap().opening_body.is_none());
    let response = client.get(&url).send().await.unwrap();
    assert_eq!(response.text().await.unwrap(), BODY);
    let diag = gateway.last_diagnostic_snapshot(&url).await.unwrap();
    assert_eq!(diag.opening_body, Some("html"));
    assert_eq!(diag.response.unwrap().content_category, Some("video"));
    gateway.revoke(&url).await;
    server.abort();
}

#[test]
fn opening_shape_recognizes_html_after_a_comment_without_matching_an_unrelated_tag() {
    assert_eq!(opening_shape(b"<!-- edge -->\r\n<!DOCTYPE HTML><html>"), "html");
    assert_eq!(opening_shape(b"<html5video>"), "other");
}

#[test]
fn opening_probe_recognizes_split_headers_and_keeps_only_a_bounded_category() {
    for (bytes, expected) in [
        (&b"\xef\xbb\xbf  <!-- edge -->\r\n<Html class=\"private\">"[..], "html"),
        (b"<!doctype html>", "html"),
        (b"<HEAD>", "html"),
        (b"<body class='login'>", "html"),
        (b"\0\0\0\x18ftyp", "mp4"),
        (b"#EXTM3U\n", "playlist"),
        (b"<html5video>", "other"),
    ] {
        let label = std::sync::OnceLock::new();
        {
            let mut probe = OpeningProbe::new(&label, true);
            for byte in bytes.chunks(1) {
                probe.observe(byte);
            }
        }
        assert_eq!(label.get(), Some(&expected));
    }
    let label = std::sync::OnceLock::new();
    OpeningProbe::new(&label, false).observe(b"<html>");
    assert!(label.get().is_none());
    let mut probe = OpeningProbe::new(&label, true);
    probe.observe(&[b' '; OPENING_LIMIT]);
    probe.observe(b"<html>");
    assert_eq!(label.get(), Some(&"other"));
    assert!(probe.prefix.is_empty());
}

#[test]
fn opening_shape_only_returns_bounded_categories() {
    assert_eq!(opening_shape(b"\xef\xbb\xbf { \"key\":\"private\"}"), "json_object");
    assert_eq!(opening_shape(b"  []"), "json_array");
    assert_eq!(opening_shape(b"#EXTM3U\n"), "playlist");
    assert_eq!(opening_shape(b"\0\0\0\x18ftyp"), "mp4");
    assert_eq!(opening_shape(&[26, 69, 223, 163]), "ebml");
    assert_eq!(opening_shape(b""), "empty");
    assert_eq!(opening_shape(&[0xff]), "other");
}

#[tokio::test]
async fn range_diagnostics_distinguish_rejected_valid_requests_and_eof() {
    let app = Router::new().route("/movie", get(|| async {
        (StatusCode::RANGE_NOT_SATISFIABLE, [("content-range", "bytes */100")])
    }));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    let gateway = Gateway::new(Arc::new(|m| Box::pin(async move { Ok(m) }))).unwrap();
    let url = gateway.register(media(&base, "/movie")).await.unwrap();
    for (range, expected) in [("bytes=0-", "in_bounds_rejected"), ("bytes=100-", "past_end")] {
        let response = Client::new().get(&url).header("range", range).send().await.unwrap();
        assert_eq!(response.status(), StatusCode::RANGE_NOT_SATISFIABLE);
        let diag = gateway.last_diagnostic_snapshot(&url).await.unwrap();
        assert_eq!(diag.response.unwrap().range_result, Some(expected));
    }
    gateway.revoke(&url).await;
    server.abort();
}

#[test]
fn range_shape_does_not_infer_a_failure_from_a_full_response() {
    let partial = StatusCode::PARTIAL_CONTENT;
    let bad = StatusCode::RANGE_NOT_SATISFIABLE;
    assert_eq!(range_result(Some("bytes=5-"), partial, Some("bytes 0-9/10")), Some("wrong_start"));
    assert_eq!(range_result(Some("bytes=5-"), partial, Some("bytes 5-9/10")), Some("seek_partial"));
    assert_eq!(range_result(None, bad, None), Some("no_range"));
    assert_eq!(range_result(Some("bytes=0-"), bad, Some("bytes */0")), Some("empty_resource"));
    assert_eq!(range_result(Some("bytes=5-3"), bad, None), Some("malformed"));
    assert_eq!(range_result(Some("bytes=0-"), StatusCode::OK, None), Some("initial_full"));
    assert_eq!(range_result(None, StatusCode::OK, None), None);
}

#[tokio::test]
async fn network_timeout_preserves_public_errors_and_clears_on_success() {
    // Keep the listener open without serving a response.
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let client = Client::builder().no_proxy().timeout(Duration::from_millis(500)).build().unwrap();
    let gateway = Gateway::new(Arc::new(|m| Box::pin(async move { Ok(m) }))).unwrap();
    let url = gateway.register_test(media(&base, "/movie")).await.unwrap();
    let resource = gateway.resource_for_url(&url).await.unwrap();
    let error = gateway.send(&client, Method::GET, format!("{base}/?token=private"), Headers::new(), None, false)
        .await.unwrap_err();
    assert_eq!(error.code, "HTTP_NETWORK");
    assert!(error.retryable);
    let public = serde_json::to_string(&error).unwrap();
    assert!(!public.contains("private"));
    assert!(!public.contains("request_timeout"));
    record_proxy_outcome(&resource, "gateway_root", &Err(error));
    let diag = gateway.last_diagnostic_snapshot(&url).await.unwrap();
    assert_eq!(diag.gateway_error.as_deref(), Some("HTTP_NETWORK"));
    assert_eq!(diag.network_failure, Some(NetworkFailure::RequestTimeout));
    record_proxy_outcome(&resource, "gateway_root", &Ok(Response::new(Body::empty())));
    assert!(gateway.last_diagnostic_snapshot(&url).await.is_none());
    gateway.revoke(&url).await;
}

#[test]
fn signed_expiry_is_a_hint_only_for_unambiguous_signed_epoch_seconds() {
    let hint = |query: &str| signed_expiry(&Url::parse(&format!("https://test.invalid/?{query}")).unwrap(), 1_900_000_000);
    assert_eq!(hint("Signature=a&Expires=1900000000"), "expired_by_clock");
    assert_eq!(hint("Signature=a&Expires=1900000060"), "within_minute");
    assert_eq!(hint("Signature=a&Expires=1900000061"), "future_by_clock");
    for query in ["Expires=1900000000", "Expires=1900000000000&Signature=a", "Signature=a",
        "Signature=a&Expires=1900000000&Expires=1900000070", "Signature=&Expires=1900000000"] {
        assert_eq!(hint(query), "unknown");
    }
}

#[tokio::test]
async fn signed_storage_upload_never_follows_redirects() {
    use crate::transfer::{limits::Limiter, upload::UploadFlow};
    let hits = Arc::new(AtomicUsize::new(0));
    let observed = hits.clone();
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let router = Router::new()
        .route("/initial/{status}", axum::routing::put(|axum::extract::Path(status): axum::extract::Path<u16>| async move {
            (axum::http::StatusCode::from_u16(status).unwrap(), [(axum::http::header::LOCATION, "/target")], "")
        }))
        .route("/target", axum::routing::any(move || {
            let observed = observed.clone();
            async move { observed.fetch_add(1, Ordering::SeqCst); "unexpected" }
        }));
    let server = tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
    let gateway = Gateway::new(Arc::new(|media| Box::pin(async move { Ok(media) }))).unwrap();
    for status in [301, 302, 303, 307, 308] {
        let flow = UploadFlow {
            global: Arc::new(Limiter::new(0)),
            task: Arc::new(Limiter::new(0)),
            cancel: CancellationToken::new(),
            reject_redirects: true,
        };
        let request = HttpRequest {
            request_id: format!("signed-{status}"),
            provider_id: String::new(),
            account_id: String::new(),
            method: "PUT".into(),
            url: format!("{base}/initial/{status}"),
            headers: Default::default(),
            body: Some(vec![1,2,3]),
            timeout_ms: Some(1000),
            proxy: None,
        };
        assert_eq!(gateway.request_controlled(request, Some(flow)).await.err().unwrap().code, "REDIRECT_ORIGIN");
    }
    assert_eq!(hits.load(Ordering::SeqCst), 0);
    server.abort();
}
