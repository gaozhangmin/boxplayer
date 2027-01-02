use super::*;
use crate::gateway::tests::{fixture, gateway, media};

/// Unlike the libmpv tests below, cancellation only needs the real gateway and worker.
#[test]
fn stopping_a_waiting_worker_drops_its_gateway_resolution() {
    use std::sync::atomic::{AtomicBool, Ordering};

    struct ObserveDrop(Arc<AtomicBool>);
    impl Drop for ObserveDrop {
        fn drop(&mut self) {
            self.0.store(true, Ordering::SeqCst);
        }
    }

    let runtime = tokio::runtime::Runtime::new().unwrap();
    let (old_started, started) = mpsc::channel();
    let dropped = Arc::new(AtomicBool::new(false));
    let refresh_dropped = dropped.clone();
    let gateway = Gateway::new(Arc::new(move |mut item| {
        let dropped = refresh_dropped.clone();
        let old_started = old_started.clone();
        Box::pin(async move {
            if item.file_id == "old" {
                let _guard = ObserveDrop(dropped);
                old_started.send(()).unwrap();
                // If the worker waits for its resolver, stop can only join after this delay.
                tokio::time::sleep(Duration::from_secs(2)).await;
            }
            item.url = format!("http://127.0.0.1:8080/{}", item.file_id);
            Ok(item)
        })
    })).unwrap();
    let mut old = media("http://127.0.0.1:8080", "/old");
    old.file_id = "old".into();
    old.url = "boxplayer-queue:".into();
    let cancel = CancellationToken::new();
    let thread_cancel = cancel.clone();
    let thread_gateway = gateway.clone();
    let handle = runtime.handle().clone();
    let (sender, _receiver) = mpsc::channel();
    let (result, resolved) = mpsc::channel();
    let thread = std::thread::spawn(move || {
        let resolution = handle.block_on(source_or_stop(
            &thread_cancel, thread_gateway.resolve_queue_item(old),
        ));
        result.send(resolution).unwrap();
    });

    started.recv_timeout(Duration::from_secs(2)).unwrap();
    let stop_at = Instant::now();
    let queue = Arc::new(queue_load::QueueLoads::new(cancel.clone(), 0, 1));
    Worker { sender, thread, cancel, queue }.stop();
    let elapsed = stop_at.elapsed();
    println!("Joining the worker with a pending 2 s source took {elapsed:?}");
    assert_eq!(resolved.recv().unwrap().unwrap_err().code, "PLAYER_STOPPED");
    assert!(dropped.load(Ordering::SeqCst));
    assert!(elapsed < Duration::from_secs(1), "stop waited {:?} for the old source", elapsed);

    let mut new = media("http://127.0.0.1:8080", "/new");
    new.file_id = "new".into();
    new.url = "boxplayer-queue:".into();
    let replacement = runtime.block_on(source_or_stop(
        &CancellationToken::new(), gateway.resolve_queue_item(new),
    )).unwrap();
    assert_eq!(replacement.file_id, "new");
    assert_eq!(replacement.url, "http://127.0.0.1:8080/new");
    assert_eq!(runtime.block_on(gateway.test_resource_count()), 0);
}

#[cfg(target_os = "macos")]
#[test]
#[ignore = "Requires the patched macOS libmpv runtime"]
fn libmpv_dolby_coreaudio_capabilities() {
    let mut mpv = ffi::Mpv::new(&test_mpv_runtime(), None).unwrap();
    let formats = mpv.string("coreaudio-dolby-formats").expect("missing CoreAudio patch");
    assert!(matches!(formats.as_str(), "" | "eac3" | "truehd" | "eac3,truehd"));
    dolby::configure(&mut mpv, true).unwrap();
    assert_eq!(mpv.string("audio-spdif"), Some(formats));
    dolby::configure(&mut mpv, false).unwrap();
    assert_eq!(mpv.string("audio-spdif").as_deref(), Some(""));
}

fn test_mpv_runtime() -> PathBuf {
    if let Some(dir) = std::env::var_os("BOXPLAYER_MPV_RUNTIME") {
        return PathBuf::from(dir);
    }
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.local/runtime/macos")
}

#[cfg(target_os = "windows")]
#[test]
#[ignore = "Requires packaged Windows libmpv"]
fn libmpv_reopens_independent_windows_sessions() {
    let runtime = test_mpv_runtime();
    for _ in 0..12 {
        let mut player = ffi::Mpv::new(&runtime, None).unwrap();
        assert_eq!(player.string("pause").as_deref(), Some("yes"));
        player.set("pause", "no").unwrap();
    }
}

#[test]
#[ignore = "Requires prepared libmpv runtime and ffmpeg"]
fn libmpv_applies_every_step_in_a_seek_burst() {
    let temp = tempfile::tempdir().unwrap();
    let video = temp.path().join("seek.mp4");
    let output = std::process::Command::new(
        std::env::var_os("BOXPLAYER_FFMPEG").unwrap_or_else(|| "ffmpeg".into()),
    )
    .args(["-v", "error", "-f", "lavfi", "-i", "testsrc2=size=96x54:rate=24:duration=30", "-c:v", "mpeg4"])
    .arg(&video)
    .output()
    .unwrap();
    assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));
    let mut mpv = ffi::Mpv::new(&test_mpv_runtime(), None).unwrap();
    assert!(mpv.flag("pause").unwrap_or(true));
    mpv.load_media(video.to_str().unwrap(), false).unwrap();

    let wait_position = |mpv: &mut ffi::Mpv, target: f64| {
        let deadline = Instant::now() + Duration::from_secs(5);
        loop {
            mpv.wait(0.02);
            let position = mpv.number("time-pos");
            if mpv.flag("seeking") == Some(false)
                && position.is_some_and(|value| (value - target).abs() < 0.1)
            {
                break;
            }
            assert!(Instant::now() < deadline, "expected {target}s, got {position:?}");
        }
    };
    wait_position(&mut mpv, 0.0);
    let defaults = crate::settings::PlaybackPreferences::default();
    let duration = mpv.number("duration").unwrap();

    for (start, steps, expected) in [
        (1.0, [true, true, true], 16.0),
        (1.0, [false, false, true], 5.0),
        (29.0, [true, true, false], 25.0),
    ] {
        let mut pending = None;
        let snapshot = Snapshot { position: start, duration, ..Snapshot::default() };
        // Model a drag release immediately followed by keyboard input before publication.
        seek_exact(&mut mpv, &mut pending, start).unwrap();
        let started = Instant::now();
        for forward in steps {
            let seconds = if forward { f64::from(defaults.seek_forward_seconds) }
                else { -f64::from(defaults.seek_backward_seconds) };
            seek_step(&mut mpv, &mut pending, &snapshot, seconds, duration).unwrap();
        }
        wait_position(&mut mpv, expected);
        println!("seek burst from {start:.2}s to {expected:.2}s settled in {:?}", started.elapsed());
    }

    let mut pending = None;
    let snapshot = Snapshot { position: 12.0, duration, ..Snapshot::default() };
    seek_exact(&mut mpv, &mut pending, 12.0).unwrap();
    for seconds in [10.0, 10.0, -10.0] {
        seek_step(&mut mpv, &mut pending, &snapshot, seconds, duration).unwrap();
    }
    // The second forward reaches the 30-second boundary before stepping back.
    wait_position(&mut mpv, 20.0);
}

#[test]
#[ignore = "Requires prepared libmpv runtime and ffmpeg"]
fn libmpv_ignores_queued_events_from_replaced_entries() {
    let temp = tempfile::tempdir().unwrap();
    let video = temp.path().join("video.mp4");
    let output = std::process::Command::new(
        std::env::var_os("BOXPLAYER_FFMPEG").unwrap_or_else(|| "ffmpeg".into()),
    )
    .args(["-v", "error", "-f", "lavfi", "-i", "testsrc2=size=96x54:rate=24:duration=4", "-c:v", "mpeg4"])
    .arg(&video)
    .output()
    .unwrap();
    assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));

    let mut mpv = ffi::Mpv::new(&test_mpv_runtime(), None).unwrap();
    let clip = video.to_str().unwrap();
    let missing = temp.path().join("missing.mp4");
    let missing = missing.to_str().unwrap();
    let old = mpv.replace_file(clip).unwrap();
    // Observe engine properties without draining the old START and FILE_LOADED events.
    let deadline = Instant::now() + Duration::from_secs(5);
    while mpv.number("time-pos").is_none() {
        assert!(Instant::now() < deadline, "first clip did not start");
        std::thread::sleep(Duration::from_millis(5));
    }
    let failed = mpv.replace_file(missing).unwrap();
    let deadline = Instant::now() + Duration::from_secs(5);
    while mpv.flag("idle-active") != Some(true) {
        assert!(Instant::now() < deadline, "missing clip did not return to idle");
        std::thread::sleep(Duration::from_millis(5));
    }
    let current = mpv.replace_file(clip).unwrap();
    assert_ne!(old, current, "reopening the same path must get a new entry");

    // The replacement is queued after both retired entries, including the
    // earlier successful load of the same path.
    let deadline = Instant::now() + Duration::from_secs(5);
    let mut starts = 0;
    loop {
        assert!(Instant::now() < deadline, "replacement clip did not reach FILE_LOADED");
        let event = mpv.wait_playback_event(0.02);
        let Some(event) = (unsafe { event.as_ref() }) else { continue };
        match event.id {
            ffi::EVENT_START_FILE => starts += 1,
            ffi::EVENT_END_FILE => {
                let end = unsafe { &*event.data.cast::<ffi::EndFile>() };
                panic!("replacement accepted END_FILE for retired entry {} ({})", end.playlist_entry_id, end.error);
            }
            ffi::EVENT_FILE_LOADED => break,
            _ => {}
        }
    }
    assert_eq!(starts, 1);
    assert_eq!(mpv.number("duration"), Some(4.0));

    let missing_now = mpv.replace_file(missing).unwrap();
    let deadline = Instant::now() + Duration::from_secs(5);
    loop {
        assert!(Instant::now() < deadline, "current failure was discarded");
        let event = mpv.wait_playback_event(0.02);
        let Some(event) = (unsafe { event.as_ref() }) else { continue };
        if event.id == ffi::EVENT_END_FILE {
            let end = unsafe { &*event.data.cast::<ffi::EndFile>() };
            assert_eq!(end.playlist_entry_id, missing_now);
            assert_eq!(end.error, ffi::ERROR_LOADING_FAILED);
            break;
        }
    }
    println!("discarded retired successful entry {old} and failed entry {failed}; loaded {current}; kept current failure {missing_now}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "Requires prepared libmpv runtime; verifies delayed and cancelled subtitles"]
async fn libmpv_sidecars_allow_playback_and_respect_selection_and_replacement() {
    use axum::{http::{HeaderMap, StatusCode}, response::IntoResponse, routing::get, Router};

    let fixture = fixture().await;
    let gateway = gateway(&fixture);
    let video = gateway.register(media(&fixture.base, "/media")).await.unwrap();
    let mut next_media = media(&fixture.base, "/media");
    next_media.file_id = "next".into();
    let replacement = gateway.register(next_media).await.unwrap();
    let received = Arc::new(tokio::sync::Semaphore::new(0));
    let requests = received.clone();
    let router = Router::new().route("/sidecar.srt", get(move |headers: HeaderMap| {
        let requests = requests.clone();
        async move {
            if headers.get("authorization").and_then(|value| value.to_str().ok()) != Some("Bearer test-account") {
                return StatusCode::FORBIDDEN.into_response();
            }
            requests.add_permits(1);
            tokio::time::sleep(Duration::from_secs(2)).await;
            ([("content-type", "application/x-subrip")],
                "1\n00:00:00,000 --> 00:00:10,000\nDelayed fixture\n").into_response()
        }
    }));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let server = tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
    let mut subtitle = media(&base, "/sidecar.srt");
    subtitle.file_id = "sidecar".into();
    let candidate = Subtitle { title: "Delayed fixture".into(), media: subtitle };

    for mode in ["automatic", "manual off", "replacement"] {
        let mut player = ffi::Mpv::new(&test_mpv_runtime(), None).unwrap();
        let mut sidecars = Sidecars::default();
        let cancel = CancellationToken::new();
        player.load_media(&video, false).unwrap();
        let deadline = Instant::now() + Duration::from_secs(12);
        loop {
            if unsafe { player.wait(0.02).as_ref() }.is_some_and(|event| event.id == 8) { break; }
            assert!(Instant::now() < deadline, "FILE_LOADED was not delivered");
        }

        let loaded_at = Instant::now();
        sidecars.primary = Some(SidecarSelection::First);
        if mode == "automatic" {
            let found = candidate.clone();
            sidecars.start(gateway.clone(), &cancel, vec![], Some(Box::pin(async move {
                tokio::time::sleep(Duration::from_millis(250)).await;
                vec![found]
            })));
        } else {
            sidecars.start(gateway.clone(), &cancel, vec![candidate.clone()], None);
        }
        player.set("pause", "no").unwrap();
        let mut acted = false;
        let mut advanced = false;
        loop {
            sidecars.poll(&mut player);
            if let Some(event) = unsafe { player.wait(0.02).as_ref() } {
                if event.id == ffi::EVENT_COMMAND_REPLY {
                    sidecars.complete(&mut player, event.userdata, event.error >= 0);
                }
            }
            if !advanced && player.number("time-pos").is_some_and(|pos| pos > 0.08) {
                advanced = true;
                println!("{mode}: video advanced in {:.2}ms", loaded_at.elapsed().as_secs_f64() * 1000.0);
                assert!(loaded_at.elapsed() < Duration::from_millis(1600));
                assert!(!tracks(&player).iter().any(|track| track.kind == "sub"));
            }
            if advanced && !acted {
                if let Ok(request) = received.try_acquire() {
                    request.forget();
                    acted = true;
                    if mode == "manual off" {
                        player.set("sid", "no").unwrap();
                        sidecars.primary = None;
                    } else if mode == "replacement" {
                        sidecars.reset(&mut player);
                        player.load_media(&replacement, false).unwrap();
                        player.set("pause", "no").unwrap();
                    }
                }
            }
            if acted && mode == "replacement" {
                assert!(!tracks(&player).iter().any(|track| track.kind == "sub"));
                if player.string("path").as_deref() == Some(replacement.as_str())
                    && player.number("time-pos").is_some_and(|pos| pos > 2.1)
                {
                    break;
                }
            } else if acted && tracks(&player).iter().any(|track| {
                track.kind == "sub" && track.title == candidate.title &&
                track.selected == (mode == "automatic")
            }) {
                println!("{mode}: subtitle delivered in {:.2}ms", loaded_at.elapsed().as_secs_f64() * 1000.0);
                break;
            }
            assert!(Instant::now() < deadline, "{mode}: subtitle selection or queue transition did not finish");
        }
        sidecars.reset(&mut player);
        drop(player);
        let cleanup_deadline = Instant::now() + Duration::from_secs(2);
        while gateway.test_resource_count().await != 2 {
            assert!(Instant::now() < cleanup_deadline, "subtitle gateway lease was not released");
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    }
    gateway.revoke(&replacement).await;
    gateway.revoke(&video).await;
    server.abort();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "Requires prepared libmpv runtime and the authenticated fixture"]
async fn libmpv_uses_server_resume_then_preserves_local_history() {
    let fixture = fixture().await;
    let gateway = gateway(&fixture);
    let media = media(&fixture.base, "/media");
    let url = gateway.register(media.clone()).await.unwrap();
    let item = PlayItem {
        direct_file: false,
        title: "Resume fixture".into(),
        media,
        subtitles: vec![],
        subtitle_discovery: None,
        tracks: None,
        server_resume: Some(ServerResume { position: 15.321, duration: 30.0 }),
    };
    let profile = tempfile::tempdir().unwrap();
    let library = Library::open(profile.path()).unwrap();
    let settings = crate::settings::PlaybackPreferences {
        resume_offset_seconds: 2,
        ..Default::default()
    };
    for (local, expected) in [(None, 13.321_f64), (Some(7.0), 5.0)] {
        if let Some(position) = local {
            library.save_position(&Position {
                key: item.media.key(),
                position,
                duration: 30.0,
            }).unwrap();
        }
        let start = resume_position(&settings, &library, &item, &item.media).unwrap();
        assert!((start - expected).abs() < 0.001);
        let mut mpv = ffi::Mpv::new(&test_mpv_runtime(), None).unwrap();
        mpv.set("start", &start.to_string()).unwrap();
        mpv.load_media(&url, false).unwrap();
        let deadline = Instant::now() + Duration::from_secs(10);
        loop {
            mpv.wait(0.02);
            if mpv.number("width").is_some_and(|width| width > 0.0)
                && mpv.number("time-pos").is_some_and(|p| (p - expected).abs() < 0.15)
            {
                break;
            }
            assert!(Instant::now() < deadline, "libmpv position is {:?}, expected {expected}", mpv.number("time-pos"));
        }
        assert_eq!(mpv.flag("pause"), Some(true));
        println!("Decoded authenticated video at {:.3}s (local history: {local:?})", mpv.number("time-pos").unwrap());
    }
    gateway.revoke(&url).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "Requires prepared libmpv runtime; interrupts an authenticated video after playback starts"]
async fn libmpv_continues_playing_after_an_upstream_connection_drops() {
    use axum::{
        body::{Body, Bytes}, http::{HeaderMap, StatusCode}, response::Response, routing::get,
        Router,
    };
    use crate::gateway::{tests::SAMPLE, Gateway};
    use std::sync::{atomic::{AtomicBool, Ordering}, OnceLock};

    const CUT: usize = 120_000;
    let stop_upstream = Arc::new(tokio::sync::Notify::new());
    let resumed = Arc::new(AtomicBool::new(false));
    let disconnected_at = Arc::new(OnceLock::new());
    let upstream = Router::new().route("/video", get({
        let stop_upstream = stop_upstream.clone();
        let resumed = resumed.clone();
        let disconnected_at = disconnected_at.clone();
        move |headers: HeaderMap| {
            let stop_upstream = stop_upstream.clone();
            let resumed = resumed.clone();
            let disconnected_at = disconnected_at.clone();
            async move {
                assert_eq!(headers["authorization"], "Bearer test-account");
                let end = SAMPLE.len() - 1;
                let mut response = Response::builder()
                    .header("accept-ranges", "bytes")
                    .header("content-type", "video/mp4")
                    .header("etag", "\"sample-video\"");
                if let Some(if_range) = headers.get("if-range") {
                    assert_eq!(if_range, "\"sample-video\"");
                    assert_eq!(headers["range"], format!("bytes={CUT}-{end}"));
                    if disconnected_at.get().is_some_and(|time: &Instant| time.elapsed() < Duration::from_millis(900)) {
                        return Response::builder().status(StatusCode::SERVICE_UNAVAILABLE).body(Body::empty()).unwrap();
                    }
                    resumed.store(true, Ordering::SeqCst);
                    return response.status(StatusCode::PARTIAL_CONTENT)
                        .header("content-length", SAMPLE.len() - CUT)
                        .header("content-range", format!("bytes {CUT}-{end}/{}", SAMPLE.len()))
                        .body(Body::from(&SAMPLE[CUT..])).unwrap();
                }
                if let Some(range) = headers.get("range") {
                    assert_eq!(range, "bytes=0-");
                    response = response.status(StatusCode::PARTIAL_CONTENT)
                        .header("content-range", format!("bytes 0-{end}/{}", SAMPLE.len()));
                }
                let stream = async_stream::stream! {
                    yield Ok::<_, std::io::Error>(Bytes::from_static(&SAMPLE[..CUT]));
                    stop_upstream.notified().await;
                    yield Err(std::io::Error::from(std::io::ErrorKind::ConnectionReset));
                };
                response.header("content-length", SAMPLE.len()).body(Body::from_stream(stream)).unwrap()
            }
        }
    }));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let server = tokio::spawn(async move { axum::serve(listener, upstream).await.unwrap() });
    let gateway = Gateway::new(Arc::new(|media| Box::pin(async move { Ok(media) }))).unwrap();
    let url = gateway.register(media(&format!("http://{address}"), "/video")).await.unwrap();
    let mut mpv = ffi::Mpv::new(&test_mpv_runtime(), None).unwrap();
    mpv.set("cache-pause-initial", "no").unwrap();
    mpv.load_media(&url, false).unwrap();
    mpv.set("pause", "no").unwrap();
    let deadline = Instant::now() + Duration::from_secs(15);
    while !mpv.number("time-pos").is_some_and(|position| position >= 0.4) {
        assert!(Instant::now() < deadline, "Video did not start from the upstream prefix");
        mpv.wait(0.02);
    }
    assert!(mpv.number("width").is_some_and(|width| width > 0.0));
    let interrupted_at = mpv.number("time-pos").unwrap();
    let interruption = Instant::now();
    disconnected_at.set(interruption).unwrap();
    stop_upstream.notify_one();
    while !mpv.number("time-pos").is_some_and(|position| position >= 6.0) {
        assert!(Instant::now() < deadline, "Playback did not reach video beyond the prefix");
        mpv.wait(0.02);
    }
    assert!(resumed.load(Ordering::SeqCst));
    println!("Playback crossed cut at {CUT} bytes: {interrupted_at:.3}s to {:.3}s in {}ms",
        mpv.number("time-pos").unwrap(), interruption.elapsed().as_millis());
    drop(mpv);
    gateway.revoke(&url).await;
    server.abort();
}

#[test]
#[ignore = "Requires the staged playback runtime"]
fn mpv_notifies_when_chapters_and_subtitle_tracks_change() {
    let temporary = tempfile::tempdir().unwrap();
    let video = temporary.path().join("video.y4m");
    let metadata = temporary.path().join("chapters.ffmetadata");
    let subtitle = temporary.path().join("sidecar.srt");
    let mut frames = b"YUV4MPEG2 W16 H16 F25:1 Ip A1:1 C420jpeg\n".to_vec();
    for _ in 0..100 {
        frames.extend_from_slice(b"FRAME\n");
        frames.extend_from_slice(&[128; 384]);
    }
    std::fs::write(&video, frames).unwrap();
    std::fs::write(
        &metadata,
        ";FFMETADATA1\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=0\nEND=4000\ntitle=Test chapter\n",
    ).unwrap();
    std::fs::write(
        &subtitle,
        "1\n00:00:00,000 --> 00:00:02,000\nTest subtitle\n",
    )
    .unwrap();
    let mut mpv = ffi::Mpv::new(&test_mpv_runtime(), None).unwrap();
    mpv.set("pause", "yes").unwrap();
    mpv.set("chapters-file", metadata.to_str().unwrap()).unwrap();
    assert!(mpv.observe_changes("track-list", TRACK_LIST_OBSERVER));
    assert!(mpv.observe_changes("chapter-list", CHAPTER_LIST_OBSERVER));

    let drain_events = |mpv: &mut ffi::Mpv| {
        while unsafe { mpv.wait(0.0).as_ref() }.is_some_and(|event| event.id != 0) {}
    };
    let await_update = |mpv: &mut ffi::Mpv, observer, visible: &dyn Fn(&ffi::Mpv) -> bool| {
        let deadline = Instant::now() + Duration::from_secs(5);
        let mut notified = false;
        while Instant::now() < deadline {
            if let Some(event) = unsafe { mpv.wait(0.025).as_ref() } {
                notified |= event.id == ffi::EVENT_PROPERTY_CHANGE && event.userdata == observer;
            }
            if notified && visible(mpv) {
                return;
            }
        }
        panic!("libmpv observer {observer} did not notify for the expected metadata");
    };

    drain_events(&mut mpv);
    mpv.load_media(video.to_str().unwrap(), false).unwrap();
    await_update(&mut mpv, CHAPTER_LIST_OBSERVER, &|mpv| panel::chapters(mpv).len() == 1);
    assert_eq!(
        serde_json::to_value(panel::chapters(&mpv)).unwrap()[0]["title"],
        "Test chapter"
    );

    drain_events(&mut mpv);
    mpv.command(&["sub-add", subtitle.to_str().unwrap(), "select"]).unwrap();
    await_update(&mut mpv, TRACK_LIST_OBSERVER, &|mpv| {
        tracks(mpv).iter().any(|track| track.kind == "sub" && track.selected)
    });
    let track_id = tracks(&mpv)
        .into_iter()
        .find(|track| track.kind == "sub")
        .unwrap()
        .id;

    drain_events(&mut mpv);
    mpv.set("sid", "no").unwrap();
    await_update(&mut mpv, TRACK_LIST_OBSERVER, &|mpv| {
        tracks(mpv).iter().any(|track| track.kind == "sub" && !track.selected)
    });

    drain_events(&mut mpv);
    mpv.command(&["sub-remove", &track_id.to_string()]).unwrap();
    await_update(&mut mpv, TRACK_LIST_OBSERVER, &|mpv| {
        tracks(mpv).iter().all(|track| track.kind != "sub")
    });

    drain_events(&mut mpv);
    mpv.set("chapters-file", "").unwrap();
    mpv.load_media(video.to_str().unwrap(), false).unwrap();
    await_update(&mut mpv, CHAPTER_LIST_OBSERVER, &|mpv| panel::chapters(mpv).is_empty());
}

#[test]
#[ignore = "Requires the staged playback runtime and BOXPLAYER_TEST_BLURAY_ISO"]
fn local_iso_uses_disc_timing_and_falls_back_for_non_bluray_media() {
    let disc = std::env::var("BOXPLAYER_TEST_BLURAY_ISO").unwrap();
    let mut mpv = ffi::Mpv::new(&test_mpv_runtime(), None).unwrap();
    let native_bluray = mpv.string("options/bluray-device").is_some();
    let wait_for_file = |mpv: &mut ffi::Mpv| {
        let deadline = Instant::now() + Duration::from_secs(10);
        while Instant::now() < deadline {
            let event = mpv.wait(0.05);
            if !event.is_null() {
                let event = unsafe { &*event };
                if matches!(event.id, 7 | 8) {
                    return (event.id, (!event.data.is_null() && event.id == 7).then(|| {
                        let end = unsafe { &*event.data.cast::<ffi::EndFile>() };
                        (end.error, end.playlist_entry_id)
                    }));
                }
            }
        }
        panic!("Expected a file load or failure event");
    };

    mpv.load_media(&disc, false).unwrap();
    assert_eq!(wait_for_file(&mut mpv), (8, None));
    let path = mpv.string("path").unwrap();
    assert!(path.starts_with(if native_bluray { "bd://" } else { "boxplayer-bluray://" }));
    let duration = mpv.number("duration").unwrap();
    assert!(duration >= 4.0);
    mpv.command(&["seek", "1", "absolute+exact"]).unwrap();
    let deadline = Instant::now() + Duration::from_secs(5);
    loop {
        mpv.wait(0.05);
        if mpv.number("time-pos").is_some_and(|position| (0.9..1.2).contains(&position)) {
            break;
        }
        assert!(Instant::now() < deadline, "Blu-ray seek did not reach one second");
    }

    let temporary = tempfile::tempdir().unwrap();
    let path = temporary.path().join("fallback sample.iso");
    let mut fixture = b"YUV4MPEG2 W16 H16 F25:1 Ip A1:1 C420jpeg\n".to_vec();
    for _ in 0..50 {
        fixture.extend_from_slice(b"FRAME\n");
        fixture.extend_from_slice(&[128; 384]);
    }
    std::fs::write(&path, fixture).unwrap();
    // A fresh client isolates the expected load error from the prior disc's stop event.
    let mut mpv = ffi::Mpv::new(&test_mpv_runtime(), None).unwrap();
    mpv.load_media(path.to_str().unwrap(), false).unwrap();
    let (event, end) = wait_for_file(&mut mpv);
    assert_eq!(event, 7);
    let (error, entry) = end.unwrap();
    assert_eq!(error, ffi::ERROR_LOADING_FAILED);
    assert!(!mpv.retry_non_bluray_iso(entry + 1).unwrap());
    assert!(mpv.retry_non_bluray_iso(entry).unwrap());
    assert!(!mpv.retry_non_bluray_iso(entry).unwrap());
    assert_eq!(wait_for_file(&mut mpv), (8, None));
    assert_eq!(mpv.string("file-format").as_deref(), Some("yuv4mpegpipe"));
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "Requires the staged playback runtime and BOXPLAYER_TEST_BLURAY_ISO"]
async fn remote_iso_uses_authenticated_gateway_ranges_and_decodes() {
    use axum::{body::Bytes, http::{HeaderMap, StatusCode}, response::IntoResponse, routing::get, Router};
    use std::sync::atomic::{AtomicUsize, Ordering};

    let path = std::env::var("BOXPLAYER_TEST_BLURAY_ISO").unwrap();
    let bytes = Bytes::from(std::fs::read(path).unwrap());
    let requests = Arc::new(AtomicUsize::new(0));
    let observed = Arc::clone(&requests);
    let source = Router::new().route("/disc.iso", get(move |headers: HeaderMap| {
        let bytes = bytes.clone();
        let observed = Arc::clone(&observed);
        async move {
            if headers.get("authorization").and_then(|value| value.to_str().ok()) != Some("Bearer disc-fixture") {
                return StatusCode::FORBIDDEN.into_response();
            }
            let Some((start, end)) = headers.get("range").and_then(|value| value.to_str().ok())
                .and_then(|value| value.strip_prefix("bytes="))
                .and_then(|value| value.split_once('-'))
                .and_then(|(start, end)| Some((start.parse::<usize>().ok()?, end.parse::<usize>().ok()?)))
            else {
                return StatusCode::RANGE_NOT_SATISFIABLE.into_response();
            };
            let end = end.min(bytes.len() - 1);
            if start > end || end - start >= 1024 * 1024 {
                return StatusCode::RANGE_NOT_SATISFIABLE.into_response();
            }
            observed.fetch_add(1, Ordering::Relaxed);
            (StatusCode::PARTIAL_CONTENT,
             [("content-range", format!("bytes {start}-{end}/{}", bytes.len()))],
             bytes.slice(start..=end)).into_response()
        }
    }));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let server = tokio::spawn(async move { axum::serve(listener, source).await.unwrap() });
    let mock = fixture().await;
    let gateway = gateway(&mock);
    let mut media = media(&base, "/disc.iso");
    media.headers.insert("authorization".into(), "Bearer disc-fixture".into());
    let proxy = gateway.register(media).await.unwrap();
    let mut mpv = ffi::Mpv::new(&test_mpv_runtime(), None).unwrap();
    mpv.set("hwdec", "no").unwrap();
    mpv.set("pause", "no").unwrap();
    mpv.load_media(&proxy, true).unwrap();
    wait_for_remote_disc_playback(&mut mpv);
    assert!(requests.load(Ordering::Relaxed) >= 1);
    drop(mpv);
    gateway.revoke(&proxy).await;
    server.abort();
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "Requires the staged playback runtime and BOXPLAYER_TEST_BLURAY_ISO"]
async fn nfs_iso_lists_and_plays_through_the_range_bridge() {
    let path = std::env::var("BOXPLAYER_TEST_BLURAY_ISO").unwrap();
    let (base, nfs_job, range_job) =
        crate::network_share::protocol_tests::nfs_iso_range_fixture(std::fs::read(path).unwrap()).await;
    let mock = fixture().await;
    let gateway = gateway(&mock);
    let proxy = gateway.register(media(&base, "/Disc.ISO")).await.unwrap();
    let mut mpv = ffi::Mpv::new(&test_mpv_runtime(), None).unwrap();
    mpv.set("hwdec", "no").unwrap();
    mpv.set("pause", "no").unwrap();
    mpv.load_media(&proxy, true).unwrap();
    wait_for_remote_disc_playback(&mut mpv);
    assert!(mpv.string("path").is_some_and(|path| path.starts_with("boxplayer-bluray://")));
    assert!(mpv.number("duration").is_some_and(|duration| duration >= 4.0));
    mpv.set("pause", "yes").unwrap();
    mpv.command(&["seek", "2", "absolute+exact"]).unwrap();
    let deadline = Instant::now() + Duration::from_secs(5);
    while !mpv.number("time-pos").is_some_and(|position| (1.9..2.2).contains(&position)) {
        mpv.wait(0.05);
        assert!(Instant::now() < deadline, "NFS Blu-ray seek did not reach two seconds");
    }
    drop(mpv);
    gateway.revoke(&proxy).await;
    range_job.abort();
    nfs_job.abort();
}

fn wait_for_remote_disc_playback(mpv: &mut ffi::Mpv) {
    let deadline = Instant::now() + Duration::from_secs(10);
    loop {
        let event = mpv.wait(0.05);
        if !event.is_null() && unsafe { (*event).id } == 7 {
            let end = unsafe { &*(*event).data.cast::<ffi::EndFile>() };
            assert!(end.error >= 0, "remote Blu-ray ended with error {}", end.error);
        }
        if mpv.number("time-pos").unwrap_or_default() > 0.3
            && mpv.number("width").unwrap_or_default() > 0.0
            && mpv.number("height").unwrap_or_default() > 0.0
        {
            break;
        }
        assert!(Instant::now() < deadline, "remote Blu-ray failed to decode and advance");
    }
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "Requires prepared libmpv runtime; run explicitly for M2 media acceptance"]
async fn libmpv_decodes_header_authenticated_http_after_403_and_loads_separate_subtitle() {
    configure_vulkan();
    let fixture = fixture().await;
    let gateway = gateway(&fixture);
    let runtime = test_mpv_runtime();
    let url = gateway
        .register(media(&fixture.base, "/expired"))
        .await
        .unwrap();
    let mut subtitle = media(&fixture.base, "/subtitle");
    subtitle.file_id = "subtitle".into();
    subtitle
        .headers
        .insert("authorization".into(), "Bearer subtitle-account".into());
    let sub_url = gateway.register(subtitle).await.unwrap();
    let mut mpv = ffi::Mpv::new(&runtime, None).unwrap();
    let idle_stats = panel::playback_stats(&mpv);
    assert!(idle_stats.video_fps.is_none());
    assert!(idle_stats.hardware_decoder.is_none());
    mpv.command(&["loadfile", &url]).unwrap();
    let deadline = Instant::now() + Duration::from_secs(15);
    let mut loaded = false;
    while Instant::now() < deadline {
        let event = mpv.wait(0.02);
        if !event.is_null() && unsafe { (*event).id } == 8 {
            loaded = true;
            break;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    assert!(loaded, "libmpv did not load the real HTTP media");
    assert!(mpv.number("duration").unwrap_or(0.0) > 0.0);
    mpv.command(&["sub-add", &sub_url, "select", "M2 subtitle"])
        .unwrap();
    let deadline = Instant::now() + Duration::from_secs(10);
    let mut found = false;
    while Instant::now() < deadline {
        mpv.wait(0.02);
        if tracks(&mpv).iter().any(|t| t.kind == "sub" && t.selected) {
            found = true;
            break;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    assert!(found, "Authenticated subtitle did not load");
    assert_eq!(
        fixture.refreshes.load(std::sync::atomic::Ordering::SeqCst),
        1
    );
    mpv.command(&["seek", "1", "absolute+exact"]).unwrap();
    mpv.set("pause", "no").unwrap();
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert!(mpv.number("time-pos").unwrap_or(0.0) >= 1.0);
    let playing_stats = panel::playback_stats(&mpv);
    assert!(playing_stats.video_fps.is_some_and(|fps| fps > 0.0));
    assert!(playing_stats.hardware_decoder.is_some());
    drop(mpv);
    gateway.revoke(&url).await;
    gateway.revoke(&sub_url).await;
}

#[test]
#[ignore = "Requires prepared libmpv runtime and local HDR sample directory"]
fn libmpv_reads_hdr10_and_dolby_vision_sample_metadata() {
    let runtime = test_mpv_runtime();
    let samples = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../testVideo");
    for name in [
        "Test Jellyfin 1080p AV1 HDR10 3M.mp4",
        "Test Jellyfin 1080p DV P5.mp4",
        "Test Jellyfin 1080p DV P8.1.mp4",
    ] {
        let path = samples.join(name);
        assert!(path.is_file(), "HDR fixture is unavailable");
        let mut mpv = ffi::Mpv::new(&runtime, None).unwrap();
        mpv.command(&["loadfile", &path.to_string_lossy()]).unwrap();
        let deadline = Instant::now() + Duration::from_secs(20);
        let mut loaded = false;
        while Instant::now() < deadline {
            let event = mpv.wait(0.03);
            if !event.is_null() && unsafe { (*event).id } == 8 {
                loaded = true;
                break;
            }
        }
        assert!(loaded, "HDR sample did not load");
        assert!(mpv.number("width").unwrap_or(0.0) >= 1920.0);
        assert!(mpv.number("duration").unwrap_or(0.0) > 0.0);
        println!(
            "{}: {}x{}, video-params={}",
            name,
            mpv.number("width").unwrap_or(0.0),
            mpv.number("height").unwrap_or(0.0),
            mpv.json("video-params").unwrap_or_default()
        );
    }
}

#[test]
#[ignore = "Requires prepared libmpv runtime and testVideo fixtures"]
fn libmpv_hdr_options_restore_when_switching_back_to_sdr() {
    let runtime = test_mpv_runtime();
    let samples = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../testVideo");
    let mut mpv = ffi::Mpv::new(&runtime, None).unwrap();
    let baseline_hint = mpv.string("target-colorspace-hint").unwrap();
    let baseline_trc = mpv.string("target-trc").unwrap();
    let mut hdr = hdr::HdrOutput::default();
    for (name, transfer) in [
        ("Test Jellyfin 1080p AV1 HDR10 3M.mp4", "pq"),
        ("Test Jellyfin 1080p HEVC 10bit 3M.mp4", "bt.1886"),
        ("Test Jellyfin 1080p DV P5.mp4", "pq"),
        ("Test Jellyfin 1080p AVC 3M.mp4", "bt.1886"),
    ] {
        mpv.command(&["loadfile", &samples.join(name).to_string_lossy()])
            .unwrap();
        mpv.set("pause", "no").unwrap();
        let deadline = Instant::now() + Duration::from_secs(10);
        let mut loaded = false;
        let mut found = false;
        while Instant::now() < deadline {
            let event = mpv.wait(0.02);
            if !event.is_null() && unsafe { (*event).id } == 8 {
                loaded = true;
            }
            if loaded
                && mpv
                    .json("video-params")
                    .and_then(|v| v.get("gamma").and_then(|v| v.as_str()).map(String::from))
                    .as_deref()
                    == Some(transfer)
            {
                found = true;
                break;
            }
        }
        assert!(
            found,
            "Expected source transfer was not detected for {name}"
        );
        hdr.update(&mut mpv).unwrap();
        if transfer == "pq" {
            assert_eq!(mpv.string("target-trc").as_deref(), Some("pq"));
        } else {
            assert_eq!(mpv.string("target-trc"), Some(baseline_trc.clone()));
            assert_eq!(
                mpv.string("target-colorspace-hint"),
                Some(baseline_hint.clone())
            );
        }
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "Requires prepared libmpv runtime"]
async fn libmpv_decodes_public_mp4_despite_playlist_extension_and_mime() {
    use axum::{routing::get, Router};
    configure_vulkan();
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let path = "/movie.m3u8";
    let app = Router::new().route(path, get(|| async {
        ([("content-type", "application/vnd.apple.mpegurl")], crate::gateway::tests::SAMPLE)
    }));
    let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    let entries = crate::video_playlist::load_remote(&format!("{base}{path}")).await.unwrap();
    assert_eq!(entries.len(), 1);
    let mut item = media(&base, path);
    item.url = entries[0].url.to_string();
    item.account_id = "public".into();
    item.source_id = "public".into();
    item.headers.clear();
    let gateway = Gateway::new(Arc::new(|_| panic!("public streams cannot refresh"))).unwrap();
    let url = gateway.register_public(item).await.unwrap();
    let mut mpv = ffi::Mpv::new(&test_mpv_runtime(), None).unwrap();
    mpv.command(&["loadfile", &url]).unwrap();
    mpv.set("pause", "no").unwrap();
    let deadline = Instant::now() + Duration::from_secs(10);
    while mpv.number("width").unwrap_or_default() <= 0.0
        || mpv.number("time-pos").unwrap_or_default() < 0.2
    {
        assert!(Instant::now() < deadline, "libmpv did not decode the public MP4");
        mpv.wait(0.02);
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    drop(mpv);
    gateway.revoke(&url).await;
    server.abort();
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "Requires prepared libmpv runtime; exercises authenticated nested HLS proxy playback"]
async fn libmpv_decodes_authenticated_nested_hls_without_exposing_segment_credentials() {
    configure_vulkan();
    let runtime = test_mpv_runtime();
    let temporary = tempfile::tempdir().unwrap();
    let segment = temporary.path().join("segment.ts");
    let sample = PathBuf::from(crate::gateway::tests::SAMPLE_PATH);
    let mut recorder = ffi::Mpv::new(&runtime, None).unwrap();
    recorder
        .set("stream-record", segment.to_str().unwrap())
        .unwrap();
    recorder
        .command(&["loadfile", sample.to_str().unwrap()])
        .unwrap();
    recorder.set("pause", "no").unwrap();
    recorder.set("speed", "10").unwrap();
    let deadline = Instant::now() + Duration::from_secs(15);
    while Instant::now() < deadline && recorder.flag("eof-reached") != Some(true) {
        recorder.wait(0.02);
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    assert_eq!(recorder.flag("eof-reached"), Some(true));
    drop(recorder);
    let bytes = std::fs::read(segment).unwrap();
    assert_eq!(
        bytes.first(),
        Some(&0x47),
        "fixture must contain MPEG-TS packets"
    );
    let fixture = crate::gateway::tests::hls_fixture_with_segment(bytes).await;
    let gateway = gateway(&fixture);
    let mut source = media(&fixture.base, "/hls/direct-master.m3u8");
    source
        .headers
        .insert("X-Emby-Token".into(), "synthetic-hls".into());
    let url = gateway.register(source).await.unwrap();
    let runtime = test_mpv_runtime();
    let mut mpv = ffi::Mpv::new(&runtime, None).unwrap();
    mpv.command(&["loadfile", &url]).unwrap();
    let deadline = Instant::now() + Duration::from_secs(15);
    let mut loaded = false;
    while Instant::now() < deadline {
        let event = mpv.wait(0.02);
        if !event.is_null() && unsafe { (*event).id } == 8 {
            loaded = true;
            break;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    assert!(loaded, "libmpv did not load authenticated HLS");
    assert!(mpv.number("duration").unwrap_or(0.0) > 0.0);
    mpv.set("pause", "no").unwrap();
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert!(mpv.number("time-pos").unwrap_or(0.0) > 0.0);
    let resume = mpv.number("time-pos").unwrap();
    mpv.set("sid", "no").unwrap();
    let selection = RecoveryTracks::capture(&mpv, &Sidecars::default());
    reload_hls_session(&mut mpv, &url).unwrap();
    let deadline = Instant::now() + Duration::from_secs(15);
    let mut reloaded = false;
    while Instant::now() < deadline {
        let event = mpv.wait(0.02);
        if !event.is_null() && unsafe { (*event).id } == 8 {
            reloaded = true;
            break;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    assert!(reloaded, "libmpv did not reload HLS session");
    selection.restore(&mut mpv).unwrap();
    assert_eq!(mpv.string("sid").as_deref(), Some("no"));
    mpv.command(&["seek", &resume.to_string(), "absolute+exact"])
        .unwrap();
    let settle = Instant::now() + Duration::from_secs(2);
    while Instant::now() < settle {
        mpv.wait(0.02);
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    assert_eq!(mpv.flag("pause"), Some(true));
    let restored = mpv.number("time-pos").unwrap_or(0.0);
    assert!(
        (restored - resume).abs() < 0.25,
        "resume={resume}, restored={restored}"
    );
    drop(mpv);
    gateway.revoke(&url).await;
}


#[tokio::test(flavor = "multi_thread")]
#[ignore = "Requires prepared libmpv runtime; exercises native startup recovery"]
async fn libmpv_retries_an_initial_503_using_a_fresh_media_link() {
    check_startup_recovery("/startup-unavailable").await;
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "Requires prepared libmpv runtime; exercises native startup recovery"]
async fn libmpv_recovers_after_an_initial_partial_response_is_cut_short() {
    check_startup_recovery("/startup-truncated").await;
}

async fn check_startup_recovery(path: &str) {
    configure_vulkan();
    let fixture = fixture().await;
    let gateway = gateway(&fixture);
    let url = gateway.register(media(&fixture.base, path)).await.unwrap();
    let mut mpv = ffi::Mpv::new(&test_mpv_runtime(), None).unwrap();
    mpv.command(&["loadfile", &url]).unwrap();

    let deadline = Instant::now() + Duration::from_secs(50);
    let error = loop {
        assert!(Instant::now() < deadline, "libmpv did not report the first failed load");
        let event = mpv.wait(0.02);
        if let Some(event) = unsafe { event.as_ref() } {
            if event.id == 7 {
                let end = unsafe { (event.data as *const ffi::EndFile).as_ref() };
                break end.expect("END_FILE payload").error;
            }
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    };
    let ctx = crate::playback_diagnostics::FailureContext::from_gateway(
        gateway.last_diagnostic_snapshot(&url).await, None,
    );
    if path == "/startup-truncated" {
        assert_eq!(ctx.last_http_status, Some(206));
        assert_eq!(ctx.gateway_error.as_deref(), Some("STREAM_INTERRUPTED"));
        assert!(can_retry_initial_load(ffi::ERROR_UNKNOWN_FORMAT, &ctx));
    } else {
        assert_eq!(error, ffi::ERROR_LOADING_FAILED);
    }
    assert!(can_retry_initial_load(error, &ctx));
    assert!(retry_initial_load(&mut mpv, &gateway, &url, 1.0, false).await.unwrap());

    let deadline = Instant::now() + Duration::from_secs(10);
    let mut loaded = false;
    loop {
        let event = mpv.wait(0.02);
        if !event.is_null() && unsafe { (*event).id } == 8 {
            loaded = true;
        }
        if loaded
            && mpv.number("width").unwrap_or_default() > 0.0
            && mpv.number("time-pos").is_some_and(|position| (position - 1.0).abs() < 0.25)
        {
            break;
        }
        assert!(Instant::now() < deadline, "libmpv did not load video and resume at the saved position");
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    assert_eq!(mpv.flag("pause"), Some(true));
    assert_eq!(fixture.refreshes.load(std::sync::atomic::Ordering::SeqCst), 1);
    drop(mpv);
    gateway.revoke(&url).await;
}

fn current_rss_kb() -> u64 {
    let pid = std::process::id().to_string();
    let out = std::process::Command::new("ps")
        .args(["-o", "rss=", "-p", &pid])
        .output()
        .ok();
    out.and_then(|o| String::from_utf8(o.stdout).ok())
        .and_then(|s| s.trim().parse::<u64>().ok())
        .unwrap_or(0)
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "Requires prepared libmpv runtime and BOXPLAYER_TEST_BLURAY_ISO; measures Stage 3 native RSS & Stage 4 playback metrics"]
async fn stage3_stage4_playback_benchmark_and_rss_settlement() {
    use axum::{
        body::{Body, Bytes},
        http::{HeaderMap, StatusCode},
        response::{IntoResponse, Response},
        routing::get,
        Router,
    };
    use crate::gateway::{tests::SAMPLE, Gateway};
    use std::sync::{atomic::{AtomicUsize, Ordering}, OnceLock};

    configure_vulkan();
    let baseline_rss_kb = current_rss_kb();
    let req_count = Arc::new(AtomicUsize::new(0));
    let drop_calls = Arc::new(AtomicUsize::new(0));
    let cut_at = Arc::new(OnceLock::new());
    let stop_upstream = Arc::new(tokio::sync::Notify::new());
    const CUT: usize = 120_000;

    let router = Router::new()
        .route("/throttled/{ep}", get({
            let req_count = req_count.clone();
            move |headers: HeaderMap| {
                let req_count = req_count.clone();
                async move {
                    let n = req_count.fetch_add(1, Ordering::Relaxed);
                    tokio::time::sleep(Duration::from_millis(if n == 0 { 25 } else { 12 })).await;
                    let range = headers
                        .get("range")
                        .and_then(|v| v.to_str().ok())
                        .and_then(|v| v.strip_prefix("bytes="))
                        .and_then(|v| v.split_once('-'));
                    let end_total = SAMPLE.len() - 1;
                    if let Some((s, e)) = range {
                        let start = s.parse::<usize>().unwrap_or(0).min(end_total);
                        let end = if e.is_empty() { end_total } else { e.parse::<usize>().unwrap_or(end_total) }.min(end_total);
                        if start > end {
                            return StatusCode::RANGE_NOT_SATISFIABLE.into_response();
                        }
                        let chunk_end = end.min(start + 131_071);
                        return Response::builder()
                            .status(StatusCode::PARTIAL_CONTENT)
                            .header("accept-ranges", "bytes")
                            .header("content-type", "video/mp4")
                            .header("etag", "\"bench-mp4\"")
                            .header("content-length", chunk_end - start + 1)
                            .header("content-range", format!("bytes {start}-{chunk_end}/{}", SAMPLE.len()))
                            .body(Body::from(&SAMPLE[start..=chunk_end]))
                            .unwrap();
                    }
                    Response::builder()
                        .status(StatusCode::OK)
                        .header("accept-ranges", "bytes")
                        .header("content-type", "video/mp4")
                        .header("etag", "\"bench-mp4\"")
                        .header("content-length", SAMPLE.len())
                        .body(Body::from(SAMPLE))
                        .unwrap()
                }
            }
        }))
        .route("/drop-429", get({
            let drop_calls = drop_calls.clone();
            let cut_at = cut_at.clone();
            let stop_upstream = stop_upstream.clone();
            move |headers: HeaderMap| {
                let drop_calls = drop_calls.clone();
                let cut_at = cut_at.clone();
                let stop_upstream = stop_upstream.clone();
                async move {
                    let end = SAMPLE.len() - 1;
                    if headers.get("if-range").is_some() {
                        let c = drop_calls.fetch_add(1, Ordering::SeqCst);
                        if c == 0 {
                            return Response::builder()
                                .status(StatusCode::TOO_MANY_REQUESTS)
                                .header("retry-after", "0")
                                .body(Body::empty())
                                .unwrap();
                        }
                        if cut_at.get().is_some_and(|t: &Instant| t.elapsed() < Duration::from_millis(400)) {
                            return StatusCode::SERVICE_UNAVAILABLE.into_response();
                        }
                        return Response::builder()
                            .status(StatusCode::PARTIAL_CONTENT)
                            .header("accept-ranges", "bytes")
                            .header("content-type", "video/mp4")
                            .header("etag", "\"drop-429\"")
                            .header("content-length", SAMPLE.len() - CUT)
                            .header("content-range", format!("bytes {CUT}-{end}/{}", SAMPLE.len()))
                            .body(Body::from(&SAMPLE[CUT..]))
                            .unwrap();
                    }
                    let mut resp = Response::builder()
                        .header("accept-ranges", "bytes")
                        .header("content-type", "video/mp4")
                        .header("etag", "\"drop-429\"");
                    if headers.get("range").is_some() {
                        resp = resp
                            .status(StatusCode::PARTIAL_CONTENT)
                            .header("content-range", format!("bytes 0-{end}/{}", SAMPLE.len()));
                    }
                    let stream = async_stream::stream! {
                        yield Ok::<_, std::io::Error>(Bytes::from_static(&SAMPLE[..CUT]));
                        stop_upstream.notified().await;
                        yield Err(std::io::Error::from(std::io::ErrorKind::ConnectionReset));
                    };
                    resp.header("content-length", SAMPLE.len()).body(Body::from_stream(stream)).unwrap()
                }
            }
        }));

    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let server = tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });

    let gateway = Gateway::new(Arc::new(|m| Box::pin(async move { Ok(m) }))).unwrap();
    let ep_urls = [
        gateway.register(media(&base, "/throttled/ep1")).await.unwrap(),
        gateway.register(media(&base, "/throttled/ep2")).await.unwrap(),
        gateway.register(media(&base, "/throttled/ep3")).await.unwrap(),
    ];

    let mut mpv = ffi::Mpv::new(&test_mpv_runtime(), None).unwrap();
    mpv.set("hwdec", "no").unwrap();
    mpv.set("cache-pause-initial", "yes").unwrap();
    mpv.set("pause", "no").unwrap();

    // 1. First-frame + buffering metrics
    let mut buf_count: u32 = 0;
    let mut buf_ms: u128 = 0;
    let mut buf_start: Option<Instant> = None;
    let mut poll_buffering = |mpv: &ffi::Mpv| {
        let caching = mpv.flag("paused-for-cache").unwrap_or(false);
        if caching && buf_start.is_none() {
            buf_count += 1;
            buf_start = Some(Instant::now());
        } else if !caching {
            if let Some(started) = buf_start.take() {
                buf_ms += started.elapsed().as_millis();
            }
        }
    };

    let t0 = Instant::now();
    mpv.load_media(&ep_urls[0], false).unwrap();
    let deadline = Instant::now() + Duration::from_secs(12);
    loop {
        mpv.wait(0.015);
        poll_buffering(&mpv);
        if mpv.number("width").unwrap_or_default() > 0.0
            && mpv.number("height").unwrap_or_default() > 0.0
            && mpv.number("time-pos").unwrap_or_default() > 0.05
        {
            break;
        }
        assert!(Instant::now() < deadline, "First frame timed out");
    }
    let first_frame_ms = t0.elapsed().as_millis();

    // 2. Continuous scrubbing latency (6 rapid seeks)
    let mut scrub_samples = Vec::new();
    for target in [1.5_f64, 3.0, 5.0, 2.0, 6.5, 4.0] {
        let ts = Instant::now();
        mpv.command(&["seek", &format!("{target:.2}"), "absolute+exact"]).unwrap();
        let seek_deadline = Instant::now() + Duration::from_secs(8);
        loop {
            mpv.wait(0.01);
            poll_buffering(&mpv);
            if mpv.number("time-pos").is_some_and(|p| (p - target).abs() <= 0.35)
                && mpv.number("width").unwrap_or_default() > 0.0
            {
                break;
            }
            assert!(Instant::now() < seek_deadline, "Scrub to {target}s timed out");
        }
        scrub_samples.push(ts.elapsed().as_millis());
    }
    if let Some(started) = buf_start.take() {
        buf_ms += started.elapsed().as_millis();
    }
    scrub_samples.sort_unstable();
    let scrub_p50_ms = scrub_samples[scrub_samples.len() / 2];
    let scrub_p95_ms = scrub_samples[((scrub_samples.len() as f64) * 0.95).ceil() as usize - 1];

    // 3. Repeated episode switching (3 rounds) + native RSS trend
    let mut ep_switch_ms = Vec::new();
    let mut rss_rounds_kb = Vec::new();
    for round in 0..3 {
        let url = &ep_urls[(round + 1) % ep_urls.len()];
        let ts = Instant::now();
        mpv.load_media(url, false).unwrap();
        let d = Instant::now() + Duration::from_secs(10);
        let mut loaded = false;
        loop {
            let ev = mpv.wait(0.015);
            if !ev.is_null() && unsafe { (*ev).id } == 8 {
                loaded = true;
            }
            if loaded
                && mpv.number("width").unwrap_or_default() > 0.0
                && mpv.number("time-pos").unwrap_or_default() >= 0.05
            {
                break;
            }
            assert!(Instant::now() < d, "Episode switch round {round} timed out");
        }
        ep_switch_ms.push(ts.elapsed().as_millis());
        rss_rounds_kb.push(current_rss_kb());
    }

    // 4. Network drop + 429 rate-limit + 503 recovery
    let drop_url = gateway.register(media(&base, "/drop-429")).await.unwrap();
    mpv.set("cache-pause-initial", "no").unwrap();
    mpv.load_media(&drop_url, false).unwrap();
    let d = Instant::now() + Duration::from_secs(15);
    while !mpv.number("time-pos").is_some_and(|p| p >= 0.4) {
        assert!(Instant::now() < d, "Drop stream did not start");
        mpv.wait(0.015);
    }
    let rec_start = Instant::now();
    cut_at.set(rec_start).unwrap();
    stop_upstream.notify_one();
    while !mpv.number("time-pos").is_some_and(|p| p >= 6.0) {
        assert!(Instant::now() < d, "Drop+429 stream did not recover");
        mpv.wait(0.015);
    }
    let network_recovery_ms = rec_start.elapsed().as_millis();
    let peak_rss_kb = rss_rounds_kb.iter().copied().max().unwrap_or(0).max(current_rss_kb());

    // 5. Playback exit & RSS / handle cleanup check
    drop(mpv);
    for url in &ep_urls {
        gateway.revoke(url).await;
    }
    gateway.revoke(&drop_url).await;
    assert_eq!(gateway.test_resource_count().await, 0);
    tokio::time::sleep(Duration::from_millis(350)).await;
    let settled_rss_kb = current_rss_kb();

    // 6. Real NFS ISO first frame + seek latency
    let mut nfs_iso_first_frame_ms = None;
    let mut nfs_iso_seek_ms = None;
    if let Ok(path) = std::env::var("BOXPLAYER_TEST_BLURAY_ISO") {
        let (nfs_base, nfs_job, range_job) =
            crate::network_share::protocol_tests::nfs_iso_range_fixture(std::fs::read(path).unwrap()).await;
        let nfs_proxy = gateway.register(media(&nfs_base, "/Disc.ISO")).await.unwrap();
        let mut nfs_mpv = ffi::Mpv::new(&test_mpv_runtime(), None).unwrap();
        nfs_mpv.set("hwdec", "no").unwrap();
        nfs_mpv.set("pause", "no").unwrap();
        let ts = Instant::now();
        nfs_mpv.load_media(&nfs_proxy, true).unwrap();
        wait_for_remote_disc_playback(&mut nfs_mpv);
        nfs_iso_first_frame_ms = Some(ts.elapsed().as_millis());
        nfs_mpv.set("pause", "yes").unwrap();
        let tseek = Instant::now();
        nfs_mpv.command(&["seek", "2", "absolute+exact"]).unwrap();
        let sd = Instant::now() + Duration::from_secs(5);
        while !nfs_mpv.number("time-pos").is_some_and(|p| (1.9..2.2).contains(&p)) {
            nfs_mpv.wait(0.02);
            assert!(Instant::now() < sd, "NFS ISO seek timed out");
        }
        nfs_iso_seek_ms = Some(tseek.elapsed().as_millis());
        drop(nfs_mpv);
        gateway.revoke(&nfs_proxy).await;
        assert_eq!(gateway.test_resource_count().await, 0);
        range_job.abort();
        nfs_job.abort();
    }

    println!(
        "STAGE3_4_METRICS: {{\"baselineRssKb\":{baseline_rss_kb},\"rssRoundsKb\":{rss_rounds_kb:?},\"peakRssKb\":{peak_rss_kb},\"settledRssKb\":{settled_rss_kb},\"gatewayResourcesAfterExit\":{},\"firstFrameMs\":{first_frame_ms},\"bufferingCount\":{buf_count},\"bufferingMs\":{buf_ms},\"scrubP50Ms\":{scrub_p50_ms},\"scrubP95Ms\":{scrub_p95_ms},\"episodeSwitchMs\":{ep_switch_ms:?},\"networkRecovery429Ms\":{network_recovery_ms},\"nfsIsoFirstFrameMs\":{},\"nfsIsoSeekMs\":{}}}",
        gateway.test_resource_count().await,
        nfs_iso_first_frame_ms.map(|v| v.to_string()).unwrap_or_else(|| "null".into()),
        nfs_iso_seek_ms.map(|v| v.to_string()).unwrap_or_else(|| "null".into()),
    );
    server.abort();
}

#[tokio::test]
#[ignore = "Requires prepared libmpv runtime and ffmpeg"]
async fn libmpv_mounts_ai_translated_bilingual_ass_and_switches_modes_from_mkv_track() {
    use super::subtitle_translate::*;
    use axum::{routing::post, Json, Router};
    use serde_json::json;

    let temp = tempfile::tempdir().unwrap();
    let srt_path = temp.path().join("dialogue.srt");
    std::fs::write(
        &srt_path,
        "1\n00:00:00,000 --> 00:00:03,000\nThis is a real subtitle line.\n",
    )
    .unwrap();
    let mkv_path = temp.path().join("sample.mkv");
    let ffmpeg = std::env::var_os("BOXPLAYER_FFMPEG").unwrap_or_else(|| "ffmpeg".into());
    let output = std::process::Command::new(ffmpeg)
        .args([
            "-v", "error", "-f", "lavfi", "-i", "testsrc2=size=320x180:rate=24:duration=4",
            "-i", srt_path.to_str().unwrap(),
            "-c:v", "mpeg4", "-c:s", "srt",
        ])
        .arg(&mkv_path)
        .output()
        .unwrap();
    assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));

    // Mock /v1/chat/completions server
    let ai_app = Router::new().route(
        "/v1/chat/completions",
        post(|Json(body): Json<serde_json::Value>| async move {
            assert_eq!(body["feature"], "reader_translate");
            Json(json!({
                "choices": [{
                    "message": {
                        "content": "{\"translations\":[{\"idx\":0,\"text\":\"这是一条真实的字幕。\"}]}"
                    }
                }]
            }))
        }),
    );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let ai_base = format!("http://{}", listener.local_addr().unwrap());
    let ai_srv = tokio::spawn(async move { axum::serve(listener, ai_app).await.unwrap() });

    let mut mpv = ffi::Mpv::new(&test_mpv_runtime(), None).unwrap();
    mpv.load_media(mkv_path.to_str().unwrap(), false).unwrap();
    let deadline = Instant::now() + Duration::from_secs(5);
    loop {
        mpv.wait(0.02);
        if mpv.number("duration").is_some() && !tracks(&mpv).is_empty() {
            break;
        }
        assert!(Instant::now() < deadline, "MKV did not load into libmpv");
    }

    let item = PlayItem {
        direct_file: true,
        media: ResolvedMedia {
            schema_version: 1,
            source_id: "local".into(),
            account_id: "local".into(),
            file_id: "sample".into(),
            url: url::Url::from_file_path(&mkv_path).unwrap().to_string(),
            headers: Default::default(),
            expires_at: None,
        },
        title: "sample.mkv".into(),
        subtitles: vec![],
        subtitle_discovery: None,
        tracks: None,
        server_resume: None,
    };
    let captured = capture_subtitle_track(&mpv, &Sidecars::default(), &item, &[], None, None).unwrap();
    assert!(!captured.external);
    let origin = resolve_subtitle_origin(&captured).unwrap();
    let SubtitleSourceOrigin::EmbeddedContainer { location, src_id, sub_ordinal } = origin else {
        panic!("expected embedded container");
    };
    let extracted = subtitle_container::extract_embedded_subtitles(&location, src_id, sub_ordinal).unwrap();
    let mut cues = from_extracted_cues(extracted).unwrap();
    assert_eq!(cues[0].text, "This is a real subtitle line.");
    assert_eq!(detect_subtitle_language(&cues), "en");

    let route = AiRoute::BoxPlayerCloud {
        base_url: ai_base,
        authorization_header: "Bearer test-token".into(),
        model: "deepseek/deepseek-v4-pro".into(),
    };
    translate_cues_with_route(None, &route, &mut cues, "en", "zh-Hans", &CancellationToken::new(), |_, _| {})
        .await
        .unwrap();
    assert_eq!(cues[0].translated.as_deref(), Some("这是一条真实的字幕。"));

    let bi_ass = temp.path().join("bilingual.ass");
    let tr_ass = temp.path().join("translated.ass");
    std::fs::write(&bi_ass, render_bilingual_ass(&cues, "", 55, true)).unwrap();
    std::fs::write(&tr_ass, render_translated_ass(&cues, "", 55)).unwrap();

    let (bi_id, tr_id) = install_translated_tracks(
        &mut mpv,
        &bi_ass,
        "AI 双语 · 简体中文",
        &tr_ass,
        "AI 译文 · 简体中文",
        captured.track_id,
        SubtitleTranslationMode::Bilingual,
    )
    .unwrap();
    assert_ne!(bi_id, tr_id);
    assert_ne!(bi_id, captured.track_id);

    let wait_sub_text = |mpv: &mut ffi::Mpv, expected_contains: &str| {
        let d = Instant::now() + Duration::from_secs(3);
        loop {
            mpv.wait(0.02);
            if let Some(txt) = mpv.string("sub-text") {
                if txt.contains(expected_contains) {
                    return txt;
                }
            }
            assert!(Instant::now() < d, "expected sub-text containing {expected_contains:?}, got {:?}", mpv.string("sub-text"));
        }
    };

    let bi_txt = wait_sub_text(&mut mpv, "这是一条真实的字幕。");
    assert!(bi_txt.contains("This is a real subtitle line."), "bilingual sub-text missing original: {bi_txt:?}");

    mpv.set("sid", &tr_id.to_string()).unwrap();
    let tr_txt = wait_sub_text(&mut mpv, "这是一条真实的字幕。");
    assert!(!tr_txt.contains("This is a real subtitle line."), "translatedOnly leaked original: {tr_txt:?}");

    mpv.set("sid", &captured.track_id.to_string()).unwrap();
    let orig_txt = wait_sub_text(&mut mpv, "This is a real subtitle line.");
    assert!(!orig_txt.contains("这是一条真实的字幕。"), "originalOnly leaked translation: {orig_txt:?}");

    ai_srv.abort();
}

#[test]
#[ignore = "Requires bundled libmpv and BOXPLAYER_DOLBY_SAMPLE with E-AC-3 or TrueHD audio"]
fn libmpv_dolby_passthrough_and_pcm_control() {
    let path = std::env::var("BOXPLAYER_DOLBY_SAMPLE").unwrap();
    let mut mpv = ffi::Mpv::new(&test_mpv_runtime(), None).unwrap();
    for (enabled, pcm_only) in [(true, false), (false, false), (true, true)] {
        if pcm_only { mpv.set("ao-null-format", "s16").unwrap(); }
        // The null backend simulates a receiver independently of host hardware.
        dolby::configure_formats(&mut mpv, if enabled { "eac3,truehd" } else { "" }).unwrap();
        mpv.load_media(&path, false).unwrap();
        mpv.set("pause", "no").unwrap();
        let mut monitor = dolby::Monitor::default();
        let deadline = Instant::now() + Duration::from_secs(6);
        loop {
            mpv.wait(0.02);
            let output = monitor.poll(&mut mpv);
            if let Some(format) = output.filter(|_| mpv.number("time-pos").unwrap_or(0.0) > 0.25) {
                let encoded = enabled && !pcm_only;
                let codec = mpv.string("current-tracks/audio/codec").unwrap();
                eprintln!("Dolby {codec} enabled={enabled} pcm_only={pcm_only} output={format} ao={:?}", mpv.string("current-ao"));
                assert_eq!(mpv.string("current-ao").as_deref(), Some("null"));
                assert!(matches!(codec.as_str(), "eac3" | "truehd"));
                assert_eq!(format == format!("spdif-{codec}"), encoded);
                assert_eq!(dolby::require_pcm(&mpv).is_err(), encoded);
                if pcm_only {
                    assert_eq!(format, "s16");
                    assert!(!mpv.string("audio-params/format").unwrap().starts_with("spdif-"));
                }
                break;
            }
            assert!(Instant::now() < deadline, "No output, audio-spdif={:?}", mpv.string("audio-spdif"));
        }
        mpv.command(&["stop"]).unwrap();
    }
}

#[test]
fn disk_ranges_preserve_gaps_and_require_disk_activity() {
    let mut state = serde_json::json!({"seekable-ranges":[{"start":7,"end":12},{"start":-1,"end":2},{"start":1,"end":3},{"start":6,"end":5}]});
    assert!(disk_ranges(Some(state.clone()), 10.0).is_empty());
    state["file-cache-bytes"] = 123.into();
    assert_eq!(disk_ranges(Some(state), 10.0), vec![[0.,3.],[7.,10.]]);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "Requires bundled libmpv and ffmpeg"]
async fn disk_ranges_from_real_mpv() {
    let fixture = fixture().await;
    let gateway = gateway(&fixture);
    let url = gateway.register(media(&fixture.base, "/media")).await.unwrap();
    let dir = tempfile::tempdir().unwrap();
    let mut mpv = ffi::Mpv::new(&test_mpv_runtime(), None).unwrap();
    mpv.set("demuxer-cache-dir", dir.path().to_str().unwrap()).unwrap();
    mpv.set("demuxer-cache-unlink-files", "whendone").unwrap();
    mpv.set("cache-on-disk", "yes").unwrap();
    mpv.load_media(&url, false).unwrap();
    let deadline = Instant::now() + Duration::from_secs(12);
    loop {
        mpv.wait(0.05);
        let state = mpv.json("demuxer-cache-state");
        let ranges = active_disk_ranges(&mpv, mpv.number("duration").unwrap_or_default());
        let bytes: u64 = std::fs::read_dir(dir.path()).unwrap().flatten()
            .filter_map(|entry| entry.metadata().ok()).map(|meta| meta.len()).sum();
        if bytes > 0 && ranges.iter().any(|span| span[1] - span[0] > 2.0) {
            println!("libmpv disk bytes={bytes}, ranges={ranges:?}");
            break;
        }
        assert!(Instant::now() < deadline, "bytes={bytes}, state={state:?}");
    }
    // Exercise the advertised range after revoking the upstream route.
    mpv.set("pause", "yes").unwrap();
    gateway.revoke(&url).await;
    let spans = active_disk_ranges(&mpv, mpv.number("duration").unwrap());
    let span = spans.iter().find(|s| s[1] - s[0] > 2.0).unwrap();
    let target = (span[0] + span[1]) / 2.0;
    mpv.command(&["seek", &target.to_string(), "absolute+exact"]).unwrap();
    let deadline = Instant::now() + Duration::from_secs(5);
    loop {
        mpv.wait(0.05);
        if mpv.flag("seeking") == Some(false)
            && mpv.number("time-pos").is_some_and(|v| (v - target).abs() < 0.2) {
            break;
        }
        assert!(Instant::now() < deadline, "cached seek to {target} failed");
    }
    mpv.set("cache-on-disk", "no").unwrap();
    assert!(active_disk_ranges(&mpv, mpv.number("duration").unwrap()).is_empty());
    drop(mpv);
    assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 0,
               "mpv session files must not carry over to a new player");
}
