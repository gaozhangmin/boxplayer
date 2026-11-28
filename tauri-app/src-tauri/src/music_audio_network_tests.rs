//! Opt-in real decoder checks using explicitly selected or generated local fixtures.
use super::*;
use crate::gateway::{Gateway, ResolvedMedia};
use axum::{body::Body, http::{HeaderMap, StatusCode}, response::Response, routing::get, Router};
use std::sync::{Arc, atomic::{AtomicUsize, Ordering}};

#[test]
#[ignore = "requires bundled libmpv and BOXPLAYER_MUSIC_LOCAL_FIXTURE selected sample"]
fn selected_local_sample_decodes_pauses_and_seeks_with_live_spectrum() {
    let fixture = std::env::var("BOXPLAYER_MUSIC_LOCAL_FIXTURE").expect("selected local sample required");
    let path = std::path::PathBuf::from(fixture).canonicalize().expect("local sample must exist");
    let runtime = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.local/runtime/macos");
    let mut music = Mpv::audio(&runtime).unwrap();
    music.set("volume", "0").unwrap();
    music.set("lavfi-complex", SPECTRUM_GRAPH).unwrap();
    music.command(&["loadfile", path.to_str().unwrap(), "replace"]).unwrap();
    music.set("pause", "no").unwrap();
    let deadline = std::time::Instant::now() + Duration::from_secs(8);
    while music.number("time-pos").unwrap_or(0.0) < 0.4 && std::time::Instant::now() < deadline {
        music.wait(0.02);
    }
    assert!(music.number("time-pos").unwrap_or(0.0) >= 0.4, "selected local decoder must advance");
    let duration = music.number("duration").expect("decoded duration required");
    assert!(duration > 15.0, "seek fixture must be at least 15 seconds");
    let (bins, rms) = music.audio_analysis().expect("same-decoder spectrum required");
    assert_eq!(bins.len(), 1024);
    assert!(rms.is_some_and(|value| value.is_finite() && value > 0.0));
    music.set("pause", "yes").unwrap();
    let paused = music.number("time-pos").unwrap();
    let pause_deadline = std::time::Instant::now() + Duration::from_millis(250);
    while std::time::Instant::now() < pause_deadline { music.wait(0.02); }
    assert_eq!(music.flag("pause"), Some(true));
    assert!((music.number("time-pos").unwrap() - paused).abs() < 0.1);
    music.command(&["seek", "10.0", "absolute+exact"]).unwrap();
    let deadline = std::time::Instant::now() + Duration::from_secs(4);
    while (music.number("time-pos").unwrap_or(0.0) - 10.0).abs() > 0.15 && std::time::Instant::now() < deadline {
        music.wait(0.02);
    }
    assert!((music.number("time-pos").unwrap() - 10.0).abs() < 0.15);
    assert_eq!(music.flag("pause"), Some(true));
    music.set("pause", "no").unwrap();
    let deadline = std::time::Instant::now() + Duration::from_secs(4);
    while music.number("time-pos").unwrap_or(0.0) < 10.4 && std::time::Instant::now() < deadline {
        music.wait(0.02);
    }
    assert!(music.number("time-pos").unwrap_or(0.0) >= 10.4, "seeked sample must resume");
    music.command(&["stop"]).unwrap();
}

#[test]
#[ignore="requires bundled libmpv and generated BOXPLAYER_MUSIC_RMS_FIXTURE"]
fn live_pcm_rms_survives_effect_changes_and_measures_silence(){
    let fixture=std::env::var("BOXPLAYER_MUSIC_RMS_FIXTURE").expect("generated 0.25 amplitude WAV required");
    let runtime=std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.local/runtime/macos");
    let mut music=Mpv::audio(&runtime).unwrap();
    music.set("volume","0").unwrap();
    music.set("lavfi-complex",SPECTRUM_GRAPH).unwrap();
    music.set("af","").unwrap();
    music.command(&["loadfile",&fixture,"replace"]).unwrap();music.set("pause","no").unwrap();
    let deadline=std::time::Instant::now()+Duration::from_secs(8);
    while music.number("time-pos").unwrap_or(0.0)<0.4&&std::time::Instant::now()<deadline{music.wait(0.02);}
    let (bins,rms)=music.audio_analysis().expect("actual decoder FFT/RMS frame required");
    let rms=rms.expect("RMS column required");
    assert!((rms-0.17677669529663687).abs()<0.0001,"0.25 sine amplitude RMS expected, got {rms}");
    let peak=bins.iter().enumerate().max_by_key(|(_,value)|**value).unwrap().0;
    assert!((17..=21).contains(&peak),"440Hz must be in the same current frame, got {peak}");
    music.set("af","lavfi=[equalizer=f=1000:width_type=q:width=1:g=0]").unwrap();
    music.command(&["seek","4.0","absolute+exact"]).unwrap();
    let deadline=std::time::Instant::now()+Duration::from_secs(4);
    while (music.number("time-pos").unwrap_or(0.0)<4.1||music.audio_analysis().and_then(|f|f.1)!=Some(0.0))&&std::time::Instant::now()<deadline{music.wait(0.02);}
    assert_eq!(music.audio_analysis().and_then(|f|f.1),Some(0.0),"real silence after seek must not retain old RMS");
    music.set("af","").unwrap();
    music.command(&["seek","9.0","absolute+exact"]).unwrap();
    let deadline=std::time::Instant::now()+Duration::from_secs(4);
    while (music.number("time-pos").unwrap_or(0.0)<9.1||music.audio_analysis().and_then(|f|f.1).unwrap_or(0.0)<0.16)&&std::time::Instant::now()<deadline{music.wait(0.02);}
    assert!((0.16..0.19).contains(&music.audio_analysis().and_then(|f|f.1).unwrap()));
    music.command(&["stop"]).unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "requires bundled libmpv, audio output and BOXPLAYER_MUSIC_WMA_FIXTURE generated fixture"]
async fn wma_range_gateway_seeks_and_resumes_to_natural_end() {
    let fixture = std::env::var("BOXPLAYER_MUSIC_WMA_FIXTURE").expect("generated WMA fixture required");
    let bytes = Arc::new(std::fs::read(fixture).unwrap());
    let requests = Arc::new(AtomicUsize::new(0));
    let ranges = Arc::new(AtomicUsize::new(0));
    let (body, count, seeks) = (bytes.clone(), requests.clone(), ranges.clone());
    let router = Router::new().route("/fixture.wma", get(move |headers: HeaderMap| {
        let (body, count, seeks) = (body.clone(), count.clone(), seeks.clone());
        async move {
            count.fetch_add(1, Ordering::SeqCst);
            if headers.get("authorization").and_then(|v|v.to_str().ok()) != Some("Bearer synthetic-wma") {
                return Response::builder().status(403).body(Body::empty()).unwrap();
            }
            let range = headers.get("range").and_then(|v|v.to_str().ok())
                .and_then(|v|v.strip_prefix("bytes=")).and_then(|v|v.split_once('-'));
            let (start, end, status) = if let Some((start, end)) = range {
                seeks.fetch_add(1, Ordering::SeqCst);
                (start.parse::<usize>().unwrap(), end.parse::<usize>().unwrap_or(body.len()-1).min(body.len()-1), StatusCode::PARTIAL_CONTENT)
            } else { (0, body.len()-1, StatusCode::OK) };
            if start > end { return Response::builder().status(416).body(Body::empty()).unwrap(); }
            let mut response = Response::builder().status(status).header("content-type", "audio/x-ms-wma")
                .header("accept-ranges", "bytes").header("content-length", end-start+1);
            if status == StatusCode::PARTIAL_CONTENT {
                response = response.header("content-range", format!("bytes {start}-{end}/{}", body.len()));
            }
            response.body(Body::from(body[start..=end].to_vec())).unwrap()
        }
    }));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let server = tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
    let gateway = Gateway::new(Arc::new(|media|Box::pin(async move { Ok(media) }))).unwrap();
    let url = gateway.register_test(ResolvedMedia {
        schema_version:1, source_id:"synthetic".into(), account_id:"synthetic".into(), file_id:"wma".into(),
        url:format!("http://{address}/fixture.wma"), headers: [("authorization".into(), "Bearer synthetic-wma".into())].into(), expires_at:None,
    }).await.unwrap();
    let checked_url = url.clone();
    let result = tokio::task::spawn_blocking(move || {
        let runtime = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.local/runtime/macos");
        let mut music = Mpv::audio(&runtime).unwrap();
        music.set("volume", "0").unwrap();
        music.command(&["loadfile", &checked_url, "replace"]).unwrap();
        let deadline = std::time::Instant::now()+Duration::from_secs(10);
        while music.number("duration").unwrap_or(0.0)<290.0 && std::time::Instant::now()<deadline { music.wait(0.02); }
        let duration = music.number("duration").unwrap_or(0.0);
        assert!(duration>=290.0, "fixture duration {duration}");
        for target in (10..285).step_by(5) {
            music.command(&["seek", &target.to_string(), "absolute"]).unwrap();
        }
        let tail = duration-4.0;
        music.command(&["seek", &tail.to_string(), "absolute"]).unwrap();
        let deadline = std::time::Instant::now()+Duration::from_secs(10);
        while music.number("time-pos").unwrap_or(0.0)<tail-0.5 && std::time::Instant::now()<deadline { music.wait(0.02); }
        music.set("pause", "no").unwrap();
        let deadline = std::time::Instant::now()+Duration::from_secs(18);
        while !music.flag("eof-reached").unwrap_or(false) && std::time::Instant::now()<deadline { music.wait(0.02); }
        assert!(music.flag("eof-reached").unwrap_or(false), "tail stalled: position={}, paused={}, core_idle={}, cache_wait={}", music.number("time-pos").unwrap_or(0.0), music.flag("pause").unwrap_or(false), music.flag("core-idle").unwrap_or(false), music.flag("paused-for-cache").unwrap_or(false));
        music.command(&["stop"]).unwrap();
    }).await;
    gateway.revoke(&url).await;
    server.abort();
    result.unwrap();
    assert!(requests.load(Ordering::SeqCst)>0);
    assert!(ranges.load(Ordering::SeqCst)>0, "decoder must exercise HTTP ranges");
}

#[test]
#[ignore = "requires bundled libmpv and generated BOXPLAYER_MUSIC_WMA_FIXTURE"]
fn decoded_audio_can_feed_an_internal_spectrum_without_a_second_source() {
    let fixture = std::env::var("BOXPLAYER_MUSIC_WMA_FIXTURE").expect("generated WMA fixture required");
    let runtime = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.local/runtime/macos");
    let mut music = Mpv::audio(&runtime).unwrap();
    music.set("volume", "0").unwrap();
    music.set("lavfi-complex", SPECTRUM_GRAPH).unwrap();
    music.command(&["loadfile", &fixture, "replace"]).unwrap();
    music.set("pause", "no").unwrap();
    let deadline = std::time::Instant::now()+Duration::from_secs(8);
    while music.number("time-pos").unwrap_or(0.0)<1.0 && std::time::Instant::now()<deadline { music.wait(0.02); }
    assert!(music.number("time-pos").unwrap_or(0.0)>=1.0, "analysis graph must not stop audio playback");
    assert_eq!(music.number("video-out-params/h"), Some(1024.0));
    let bins = music.audio_spectrum().expect("in-memory spectrum required");
    assert_eq!(bins.len(), 1024);
    let peak = bins.iter().enumerate().max_by_key(|(_,value)|**value).unwrap().0;
    assert!((17..=21).contains(&peak), "440Hz must dominate the low bins, got {peak}");
    assert!(bins[peak] > 0);
    assert!(bins[peak] > bins[180], "4kHz+ must remain below the actual 440Hz tone");
    music.command(&["screenshot-to-file", "/tmp/mineradio-native-spectrum-probe.png", "video"]).unwrap();
    let png = std::fs::read("/tmp/mineradio-native-spectrum-probe.png").unwrap();
    assert_eq!(u32::from_be_bytes(png[16..20].try_into().unwrap()), 3);
    assert_eq!(u32::from_be_bytes(png[20..24].try_into().unwrap()), 1024);
    music.command(&["stop"]).unwrap();
}
