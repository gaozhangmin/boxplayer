//! Synthetic sources with real loopback HTTP, HLS sealing, gateway refresh,
//! incident queue and serialization. No Sentry transport or account required.
use super::*;
use crate::gateway::{tests::media, Gateway, GatewayDiagnostic};
use crate::player::PlaybackSource;
use axum::{http::{HeaderMap, StatusCode}, routing::get, Router};
use serde_json::{json, Value};

fn serialized(
    name: &str,
    provider: &str,
    start: u64,
    diag: GatewayDiagnostic,
    step: &str,
    cause: &str,
) -> Value {
    let dir = tempfile::tempdir().unwrap();
    let diagnostics = Diagnostics::open(dir.path().join("events.json"), env!("CARGO_PKG_VERSION").into());
    // Reserve the sender so append/persist are real, without sending any events.
    diagnostics.inner.lock().unwrap().upload = Some(CancellationToken::new());
    let mut snap = Snapshot::default();
    snap.session_id = uuid::Uuid::new_v4().to_string();
    snap.timing = PlaybackTiming { resolve_at_ms: start, open_at_ms: Some(start), ..Default::default() };
    snap.playback_source = match provider {
        "aliyun" => PlaybackSource::Cloud,
        "none" => PlaybackSource::Web,
        _ => PlaybackSource::MediaServer,
    };
    snap.diagnostic_provider = (provider != "none").then(|| provider.into());
    snap.display_path = "private-movie.mp4".into();
    let mut incident = Incident::for_snapshot(
        diagnostics.clone(), &snap, "https://private.invalid/movie?signature=private", None,
    ).unwrap();
    let ctx = FailureContext::from_gateway(Some(diag), Some((now_ms() - start) as u32));
    let code = if step == "html_body" { -17 } else { -13 };
    incident.record_detailed("failure", "open_input", Some(code), Some(&snap), ctx);
    incident.finish("failed", "open_input");
    let mut saved: Stored = serde_json::from_slice(&fs::read(&diagnostics.path).unwrap()).unwrap();
    // On non-target hosts only the device label is simulated. The transport,
    // redaction, session management, persisted events and payload are shared.
    let platform = if provider == "jellyfin" { "tauri_linux" } else { "tauri_windows" };
    for row in &mut saved.events { row.device = platform.into(); }
    let data = envelope(&saved.events, true).unwrap();
    for private in ["private", "127.0.0.1", "http://", "https://", "test-account", "Bearer", "synthetic-agent",
        "1000000000", "4102444800", "Signature=", "<html", "fixture-source"] {
        assert!(!data.contains(private), "leaked field: {private}");
    }
    let event: Value = serde_json::from_str(data.lines().nth(2).unwrap()).unwrap();
    let row = &event["contexts"]["playback"];
    assert_eq!(row["playback_session_id"], snap.session_id);
    assert_ne!(row["diagnostic_id"], snap.session_id);
    assert_eq!(event["tags"]["playback_schema"], "2");
    assert_eq!(event["tags"]["failure_step"], step);
    assert_eq!(event["tags"]["failure_scope"], match cause {
        "http_401" => "auth", "unknown_format" => "resource", _ => "upstream",
    });
    assert_eq!(event["environment"], "verification");
    let expected = json!(["playback-verification", "v2", platform, "failed",
        snap.playback_source, provider, "mpv", "open_input", step, cause]);
    assert_eq!(event["fingerprint"], expected);
    let prod = envelope(&saved.events, false).unwrap();
    let prod: Value = serde_json::from_str(prod.lines().nth(2).unwrap()).unwrap();
    assert_eq!(prod["fingerprint"][0], "playback");
    assert_eq!(prod["event_id"], event["event_id"]);
    let timeline = event["breadcrumbs"]["values"].as_array().unwrap();
    assert_eq!(timeline[0]["message"], "resolve_source");
    assert_eq!(timeline[1]["message"], "open_input");
    assert_eq!(timeline.last().unwrap()["message"], "failed");
    if let Some(dir) = std::env::var_os("BOXPLAYER_VERIFICATION_DIR") {
        fs::write(PathBuf::from(dir).join(format!("{name}.envelope")), data).unwrap();
    }
    event
}

#[tokio::test]
async fn loopback_playback_envelopes() {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let router = Router::new()
        .route("/master.m3u8", get(|| async {
            ([("content-type", "application/vnd.apple.mpegurl")],
             "#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI=\"key?api_key=private\"\n#EXTINF:2,\nsegment\n")
        }))
        .route("/key", get(|| async { StatusCode::FORBIDDEN }))
        .route("/segment", get(|| async { StatusCode::INTERNAL_SERVER_ERROR }))
        .route("/signed", get(|| async { StatusCode::FORBIDDEN }))
        .route("/emby/Videos/private/stream", get(|headers: HeaderMap| async move {
            assert_eq!(headers["user-agent"], "synthetic-agent");
            assert_eq!(headers["x-emby-token"], "private");
            StatusCode::UNAUTHORIZED
        }))
        .route("/video", get(|| async {
            ([("content-type", "video/mp4")], "<!-- private --><html>private login</html>")
        }));
    let task = tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
    let gateway = Gateway::with_source_refresh(Arc::new(|mut m, denied| {
        assert!(denied);
        m.url = m.url.replace("1000000000", "4102444800").replace("private-old", "private-new");
        Box::pin(async move { Ok(m) })
    }), Arc::new(|m| Ok(m.clone()))).unwrap();
    let client = reqwest::Client::new();
    for (role, status) in [("hls_segment", 500), ("hls_key", 403)] {
        let start = now_ms();
        let root = gateway.register_test(media(&base, "/master.m3u8")).await.unwrap();
        let master = client.get(&root).send().await.unwrap().text().await.unwrap();
        let link = if role == "hls_key" { master.split('"').nth(1).unwrap() } else { master.lines().last().unwrap() };
        assert_eq!(client.get(link).send().await.unwrap().status(), status);
        let diag = gateway.last_diagnostic_snapshot(&root).await.unwrap();
        let event = serialized(role, "jellyfin", start, diag, role, &format!("http_{status}"));
        assert_eq!(event["contexts"]["playback"]["last_http_status"], 200);
        assert_eq!(event["tags"]["first_upstream_role"], role);
        gateway.revoke(&root).await;
    }
    let start = now_ms();
    let root = gateway.register(media(&base, "/signed?Expires=1000000000&Signature=private-old")).await.unwrap();
    assert_eq!(client.get(&root).send().await.unwrap().status(), 403);
    let diag = gateway.last_diagnostic_snapshot(&root).await.unwrap();
    let event = serialized("aliyun_refresh", "aliyun", start, diag, "refreshed_stream", "http_403");
    assert_eq!(event["tags"]["last_auth_refresh"], "url_changed");
    assert_eq!(event["contexts"]["playback"]["link_refresh_result"], "url_changed");
    assert!(event["contexts"]["playback"].get("last_auth_refresh").is_none());
    let refresh = &event["contexts"]["playback"]["root_request"]["link_refresh"];
    assert_eq!(refresh["denied_status"], 403);
    assert_eq!(refresh["denied_expiry"], "expired_by_clock");
    assert_eq!(refresh["target_expiry"], "future_by_clock");
    assert_eq!(refresh["retry_status"], 403);
    let crumbs = &event["breadcrumbs"]["values"];
    assert_eq!(crumbs[2]["message"], "access_denied");
    assert_eq!(crumbs[3]["message"], "link_refresh");
    gateway.revoke(&root).await;

    let start = now_ms();
    let mut m = media(&base, "/emby/Videos/private/stream?api_key=private");
    m.headers.insert("user-agent".into(), "synthetic-agent".into());
    m.headers.insert("x-emby-token".into(), "private".into());
    let root = gateway.register_test(m).await.unwrap();
    assert_eq!(client.get(&root).send().await.unwrap().status(), 401);
    let diag = gateway.last_diagnostic_snapshot(&root).await.unwrap();
    let event = serialized("emby_unauthorized", "emby", start, diag, "root_stream", "http_401");
    let request = &event["contexts"]["playback"]["root_request"];
    assert_eq!(request["route"], "video_stream");
    assert_eq!(request["user_agent"], "explicit");
    assert_eq!(request["access_mode"], "header_and_query");
    assert!(request.get("auth").is_none());
    gateway.revoke(&root).await;

    let start = now_ms();
    let root = gateway.register_test(media(&base, "/video")).await.unwrap();
    let body = client.get(&root).send().await.unwrap().text().await.unwrap();
    assert!(body.contains("private login"));
    let diag = gateway.last_diagnostic_snapshot(&root).await.unwrap();
    let event = serialized("html_video", "none", start, diag, "html_body", "unknown_format");
    assert_eq!(event["tags"]["opening_body"], "html");
    assert_eq!(event["tags"]["content_category"], "video");
    gateway.revoke(&root).await;
    task.abort();
}

#[test]
fn retries_keep_session_and_only_the_automatic_queue_is_saved() {
    let dir = tempfile::tempdir().unwrap();
    let diagnostics = Diagnostics::open(dir.path().join("events.json"), "6.0.15".into());
    diagnostics.inner.lock().unwrap().upload = Some(CancellationToken::new());
    let mut snap = Snapshot::default();
    snap.session_id = uuid::Uuid::new_v4().to_string();
    snap.title = "private".into();
    snap.source_id = "private-account".into();
    snap.timing = PlaybackTiming::started(now_ms());
    snap.timing.open_at_ms = Some(now_ms());
    let now = Instant::now();
    snap.timing.observe_wait(true, now);
    snap.timing.observe_wait(true, now + Duration::from_millis(700));
    snap.timing.observe_wait(false, now + Duration::from_secs(1));
    snap.timing.observe_wait(true, now + Duration::from_secs(2));
    let mut incident = Incident::for_snapshot(diagnostics.clone(), &snap, "file:///private", None).unwrap();
    incident.record_detailed("failure", "open_input", Some(-13), Some(&snap), FailureContext {
        http_status: Some(403), http_status_source: Some("gateway_root"),
        decoder_dropped_frames: Some(3), output_dropped_frames: Some(2), av_sync_ms: Some(-37),
        cache_duration_ms: Some(800), ..Default::default()
    });
    incident.retry("hls_session");
    incident.record_detailed("failure", "open_input", Some(-17), Some(&snap), Default::default());
    incident.finish("failed", "open_input");
    let rows = diagnostics.inner.lock().unwrap().stored.events.clone();
    assert_eq!(rows.len(), 4);
    assert!(rows.iter().all(|e| e.playback_session_id.unwrap().to_string() == snap.session_id));
    let data = envelope(&rows, false).unwrap();
    let event: Value = serde_json::from_str(data.lines().nth(2).unwrap()).unwrap();
    let root = &event["contexts"]["playback"];
    assert_eq!(root["timing"]["cache_wait_count"], 2);
    assert_eq!(root["timing"]["longest_cache_wait_ms"], 700);
    assert_eq!(root["decoder_dropped_frames"], 3);
    assert_eq!(root["output_dropped_frames"], 2);
    assert_eq!(root["av_sync_ms"], -37);
    assert_eq!(root["cache_duration_ms"], 800);
    assert_eq!(event["tags"]["cause"], "http_403");
    assert_eq!(event["tags"]["last_failure_cause"], "unknown_format");
    let timeline = event["breadcrumbs"]["values"].as_array().unwrap();
    assert_eq!(timeline.iter().map(|v| v["message"].as_str().unwrap()).collect::<Vec<_>>(),
        ["resolve_source", "open_input", "failure", "fallback_started", "failure", "failed"]);
    assert_eq!(timeline[3]["data"]["retry_kind"], "hls_session");
    assert_eq!(root["http_status"], 403);
    diagnostics.append(0, rows.last().unwrap().clone());
    assert_eq!(diagnostics.inner.lock().unwrap().stored.events.len(), 4);
    for end in ["interrupted", "recovered"] {
        let mut attempt = Incident::for_snapshot(diagnostics.clone(), &snap, "", None).unwrap();
        attempt.record("failure", "open_input", Some(-13), Some(&snap));
        attempt.finish(end, "open_input");
    }
    let read = || serde_json::from_slice::<Value>(&fs::read(&diagnostics.path).unwrap()).unwrap();
    let queue = read();
    assert_eq!(queue.as_object().unwrap().len(), 2);
    assert_eq!(queue["enabled"], true);
    assert_eq!(queue["events"].as_array().unwrap().len(), 8);
    assert!(!queue.to_string().contains("private"));
    assert_eq!(json!(diagnostics.settings()), json!({"enabled":true}));

    let sender = diagnostics.inner.lock().unwrap().upload.clone().unwrap();
    assert!(!diagnostics.enable(false).unwrap().enabled);
    assert!(sender.is_cancelled());
    assert_eq!(read(), json!({"enabled":false,"events":[]}));
    assert!(diagnostics.enable(true).unwrap().enabled);
    // A late callback from a pre-opt-out attempt must not repopulate the queue.
    diagnostics.append(0, rows[0].clone());
    assert_eq!(read(), json!({"enabled":true,"events":[]}));
}

#[test]
fn opening_legacy_storage_removes_display_history_and_preserves_consent_and_pending_delivery() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("events.json");
    let row = Event { diagnostic_id: uuid::Uuid::new_v4().to_string(), step: 1,
        occurred_at_ms: now_ms(), event: "failure".into(), ..Default::default() };
    for enabled in [true, false] {
        let mut legacy = json!({"enabled":enabled, "events":[row], "last_id":"old-display-id",
            "recent_failures":[{"diagnosticId":"obsolete-entry"}]});
        fs::write(&path, legacy.to_string()).unwrap();
        let diagnostics = Diagnostics::open(path.clone(), "6.0.15".into());
        assert_eq!(json!(diagnostics.settings()), json!({"enabled":enabled}));
        assert_eq!(diagnostics.inner.lock().unwrap().stored.events.len(), usize::from(enabled));
        let cleaned: Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        legacy.as_object_mut().unwrap().remove("last_id");
        legacy.as_object_mut().unwrap().remove("recent_failures");
        if !enabled { legacy["events"] = json!([]); }
        assert_eq!(cleaned, legacy);
    }
}

#[test]
fn unconfirmed_steps_remain_unknown_and_mime_cannot_prove_a_webpage() {
    let mut row = Event { content_category: Some("html".into()), opening_body: Some("other".into()),
        what: Some(-17), ..Default::default() };
    assert_eq!(failure_step(&row), "probe_format");
    row.http_status = Some(500);
    assert_eq!(failure_step(&row), "unknown");
    row.http_status_source = Some("mpv_log".into());
    assert_eq!(failure_step(&row), "mpv_http");
    row.stage = "resolve_source".into();
    assert_eq!(failure_step(&row), "resolve_source");
}

#[test]
fn legacy_access_labels_only_accept_known_classes() {
    for (value, expected_mode, expected_refresh) in [
        ("header_and_query", "header_and_query", "origin_changed"),
        ("private-value", "unknown", "unknown"),
    ] {
        let mut request = json!(crate::gateway::RootRequestTrace::default());
        request.as_object_mut().unwrap().remove("access_mode");
        request["auth"] = json!(value);
        let row: Event = serde_json::from_value(json!({
            "root_request":request,
            "last_auth_refresh":if expected_refresh == "unknown" { "private-value" } else { expected_refresh }
        })).unwrap();
        let safe = json!(row);
        assert_eq!(safe["root_request"]["access_mode"], expected_mode);
        assert_eq!(safe["link_refresh_result"], expected_refresh);
        assert!(!safe.to_string().contains("private-value"));
    }
}

#[test]
fn startup_refresh_requires_typed_status_and_excludes_error_messages() {
    let dir = tempfile::tempdir().unwrap();
    let diagnostics = Diagnostics::open(dir.path().join("events.json"), env!("CARGO_PKG_VERSION").into());
    diagnostics.inner.lock().unwrap().upload = Some(CancellationToken::new());
    let mut snap = Snapshot::default();
    snap.session_id = uuid::Uuid::new_v4().to_string();
    let mut report = Incident::for_snapshot(diagnostics.clone(), &snap, "https://private.invalid/", None).unwrap();
    report.record_detailed("failure", "open_input", Some(-13), Some(&snap), Default::default());
    let error = AppError::new("PROVIDER_PENDING", "private text 401", false);
    report.refresh_rejected(&snap, &error, Duration::from_millis(10));
    assert_eq!(diagnostics.inner.lock().unwrap().stored.events.len(), 1);
    report.refresh_rejected(&snap, &error.with_source_status(401), Duration::from_millis(22));
    report.finish("failed", "open_input");
    let state = diagnostics.inner.lock().unwrap();
    let events = &state.stored.events;
    assert_eq!(events.len(), 4);
    assert_eq!(events[0].what, Some(-13));
    assert_eq!(events[1].event, "fallback_started");
    let data = envelope(events, true).unwrap();
    assert!(!data.contains("private"));
    let event: Value = serde_json::from_str(data.lines().nth(2).unwrap()).unwrap();
    assert_eq!(event["tags"]["failure_scope"], "auth");
    assert_eq!(event["tags"]["http_status_source"], "source_api");
    assert_eq!(event["tags"]["failure_step"], "resolve_source");
}

#[test]
fn runtime_missing_envelope() {
    let dir = tempfile::tempdir().unwrap();
    let diagnostics = Diagnostics::open(dir.path().join("events.json"), env!("CARGO_PKG_VERSION").into());
    diagnostics.inner.lock().unwrap().upload = Some(CancellationToken::new());
    let mut snap = Snapshot::default();
    snap.session_id = uuid::Uuid::new_v4().to_string();
    snap.playback_source = PlaybackSource::Local;
    snap.timing = PlaybackTiming::started(now_ms());
    let mut incident = Incident::for_snapshot(
        diagnostics.clone(), &snap, "file:///fixture/private.mp4", Some(worker_cause("MPV_LIBRARY_MISSING")),
    ).unwrap();
    incident.record_detailed("failure", "open_input", None, Some(&snap), Default::default());
    incident.finish("failed", "open_input");
    let mut saved: Stored = serde_json::from_slice(&fs::read(&diagnostics.path).unwrap()).unwrap();
    for row in &mut saved.events { row.device = "tauri_windows".into(); }
    let data = envelope(&saved.events, true).unwrap();
    assert!(!data.contains("private") && !data.contains("fixture"));
    let event: Value = serde_json::from_str(data.lines().nth(2).unwrap()).unwrap();
    assert_eq!(event["tags"]["failure_scope"], "client");
    assert_eq!(event["tags"]["failure_step"], "load_runtime");
    assert_eq!(event["contexts"]["playback"]["worker_error"], "mpv_library_missing");
    assert_eq!(event["contexts"]["playback"]["playback_session_id"], snap.session_id);
    if let Some(dir) = std::env::var_os("BOXPLAYER_VERIFICATION_DIR") {
        fs::write(PathBuf::from(dir).join("runtime_missing.envelope"), data).unwrap();
    }
}

#[tokio::test]
async fn recovered_after_link_refresh_envelope() {
    let f = crate::gateway::tests::fixture().await;
    let gateway = crate::gateway::tests::gateway(&f);
    let client = reqwest::Client::new();
    let dir = tempfile::tempdir().unwrap();
    let diagnostics = Diagnostics::open(dir.path().join("events.json"), env!("CARGO_PKG_VERSION").into());
    diagnostics.inner.lock().unwrap().upload = Some(CancellationToken::new());
    let mut snap = Snapshot::default();
    snap.session_id = uuid::Uuid::new_v4().to_string();
    snap.playback_source = PlaybackSource::Cloud;
    snap.diagnostic_provider = Some("aliyun".into());
    snap.timing = PlaybackTiming::started(now_ms());
    let root = gateway.register(media(&f.base, "/startup-unavailable")).await.unwrap();
    snap.timing.open_at_ms = Some(now_ms());
    assert_eq!(client.get(&root).send().await.unwrap().status(), StatusCode::SERVICE_UNAVAILABLE);
    let ctx = FailureContext::from_gateway(gateway.last_diagnostic_snapshot(&root).await, None);
    let mut incident = Incident::for_snapshot(diagnostics.clone(), &snap, "https://private.invalid/movie", None).unwrap();
    // Choose a unique fixture UUID inside the existing production sample.
    let mut id = *uuid::Uuid::new_v4().as_bytes();
    id[0] = 0;
    incident.id = uuid::Uuid::from_bytes(id).to_string();
    incident.record_detailed("failure", "open_input", Some(-13), Some(&snap), ctx);
    assert!(gateway.refresh_failed_start(&root).await.unwrap());
    incident.retry("refresh_link");
    let response = client.get(&root).header("Range", "bytes=0-7").send().await.unwrap();
    assert_eq!(response.status(), StatusCode::PARTIAL_CONTENT);
    assert_eq!(response.bytes().await.unwrap().len(), 8);

    // Simulated renderer observations. The HTTP responses above are real.
    snap.state = "playing".into();
    snap.video_ready = true;
    snap.speed = 1.0;
    snap.timing.restart_at_ms = Some(now_ms());
    assert!(!incident.observes_recovery(&snap));
    for i in 1..=3 {
        incident.last_position.as_mut().unwrap().1 = Instant::now() - Duration::from_millis(750);
        snap.position += 0.75;
        assert_eq!(incident.observes_recovery(&snap), i == 3);
    }
    let mut output = FailureContext::from_gateway(gateway.last_diagnostic_snapshot(&root).await, None);
    output.decoder_dropped_frames = Some(1);
    output.output_dropped_frames = Some(2);
    output.av_sync_ms = Some(-25);
    output.cache_duration_ms = Some(1250);
    incident.recovered(&snap, output);
    let mut saved: Stored = serde_json::from_slice(&fs::read(&diagnostics.path).unwrap()).unwrap();
    for row in &mut saved.events { row.device = "tauri_windows".into(); }
    let data = envelope(&saved.events, true).unwrap();
    assert!(!data.contains("private") && !data.contains("127.0.0.1") && !data.contains("test-account"));
    let event: Value = serde_json::from_str(data.lines().nth(2).unwrap()).unwrap();
    assert_eq!(event["fingerprint"], json!(["playback-verification","v2","tauri_windows","recovered",
        "cloud","aliyun","mpv","open_input","root_stream","http_503"]));
    assert_eq!(event["tags"]["fallback_used"], "true");
    assert_eq!(event["tags"]["failure_scope"], "none");
    let crumbs = event["breadcrumbs"]["values"].as_array().unwrap();
    assert_eq!(crumbs.iter().map(|c| c["message"].as_str().unwrap()).collect::<Vec<_>>(),
        ["resolve_source", "open_input", "failure", "fallback_started", "playback_restart", "recovered"]);
    let end = &crumbs.last().unwrap()["data"];
    assert_eq!(end["first_frame"], true);
    assert_eq!(end["last_http_status"], 206);
    assert_eq!(end["decoder_dropped_frames"], 1);
    assert_eq!(end["playback_session_id"], snap.session_id);
    if let Some(dir) = std::env::var_os("BOXPLAYER_VERIFICATION_DIR") {
        fs::write(PathBuf::from(dir).join("recovered_after_link_refresh.envelope"), data).unwrap();
    }
    gateway.revoke(&root).await;
}
