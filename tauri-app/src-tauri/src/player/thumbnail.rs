//! Fallback thumbnails. Callers authorize local paths or register account-scoped gateway URLs.
//! No cache or poster selection here: scraped posters take priority in the caller.
use super::ffi::{EndFile, Mpv, RawScreenshot};
use crate::settings::AppError;
use std::{
    io::Read,
    path::Path,
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc,
    },
    time::{Duration, Instant},
};
const TIMEOUT: Duration = Duration::from_secs(12);
const MAX_BYTES: u64 = 1_000_000;
const RETRY_INTERVAL: Duration = Duration::from_millis(80);
const MAX_CAPTURE_ATTEMPTS: u8 = 15;
// A stalled remote stream must not use the local decoder's slot. Each worker
// retains its own slot after a timeout until libmpv actually returns.
static LOCAL_BUSY: AtomicBool = AtomicBool::new(false);
static REMOTE_BUSY: AtomicBool = AtomicBool::new(false);
fn error(code: &'static str) -> AppError {
    AppError::new(code, "Local video thumbnail unavailable", true)
}
struct Slot(&'static AtomicBool);

impl Slot {
    fn acquire(remote: bool) -> Result<Self, AppError> {
        let busy = if remote { &REMOTE_BUSY } else { &LOCAL_BUSY };
        busy.compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .map_err(|_| error("THUMBNAIL_BUSY"))?;
        Ok(Self(busy))
    }
}

impl Drop for Slot {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}
/// A preview can include a PNG (both dimensions <=320, strictly less than 1 MB).
/// Blocking API: call from a command's spawn_blocking, never the UI thread.
/// The caller returns after 12s even if a native call stalls.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    pub thumbnail: String,
    pub duration: f64,
    pub width: u32,
    pub height: u32,
    pub hdr: bool,
    pub dolby_vision: bool,
}

struct Frame {
    bytes: Vec<u8>,
    preview: Preview,
}

fn local_source(video: &Path) -> Result<String, AppError> {
    if !video.is_absolute() || !video.is_file() {
        return Err(error("THUMBNAIL_LOCAL_FILE"));
    }
    // Match playback's file URL round trip on Windows. The library authorizes
    // canonical paths, but libmpv expects DOS/UNC syntax rather than a verbatim prefix.
    #[cfg(target_os = "windows")]
    let normalized = url::Url::from_file_path(video)
        .ok()
        .and_then(|url| url.to_file_path().ok());
    #[cfg(target_os = "windows")]
    let video = normalized.as_deref().unwrap_or(video);

    video.to_str().map(str::to_owned).ok_or_else(|| error("THUMBNAIL_PATH"))
}

pub fn preview(runtime: &Path, video: &Path) -> Result<Preview, AppError> {
    use base64::Engine;
    let Frame { bytes, mut preview } = dispatch(runtime, local_source(video)?, false)?;
    if !bytes.is_empty() {
        preview.thumbnail = format!(
            "data:image/png;base64,{}",
            base64::engine::general_purpose::STANDARD.encode(bytes)
        );
    }
    Ok(preview)
}

pub fn extract(runtime: &Path, video: &Path) -> Result<Vec<u8>, AppError> {
    image_bytes(dispatch(runtime, local_source(video)?, false)?)
}

fn image_bytes(frame: Frame) -> Result<Vec<u8>, AppError> {
    if frame.bytes.is_empty() {
        return Err(error("THUMBNAIL_IMAGE"));
    }
    Ok(frame.bytes)
}

/// Only accepts an account-authorized gateway proxy; caller owns registration/revocation.
pub fn extract_remote(runtime: &Path, proxy: &str) -> Result<Vec<u8>, AppError> {
    validate_proxy(proxy)?;
    image_bytes(dispatch(runtime, proxy.to_owned(), true)?)
}

fn validate_proxy(proxy: &str) -> Result<(), AppError> {
    let url = url::Url::parse(proxy).map_err(|_| error("THUMBNAIL_PROXY"))?;
    // Check raw authority too: URL parsers normalize shorthand/hex IPv4 and empty userinfo.
    let authority = proxy
        .strip_prefix("http://")
        .and_then(|s| s.split(['/', '?', '#']).next())
        .ok_or_else(|| error("THUMBNAIL_PROXY"))?;
    let port = authority
        .strip_prefix("127.0.0.1:")
        .filter(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit()))
        .and_then(|p| p.parse::<u16>().ok())
        .filter(|p| *p != 0);
    if url.scheme() != "http"
        || url.host_str() != Some("127.0.0.1")
        || port.is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.fragment().is_some()
        || proxy.chars().any(|c| c.is_control() || c == '\\')
    {
        return Err(error("THUMBNAIL_PROXY"));
    }
    Ok(())
}

fn dispatch(runtime: &Path, source: String, remote: bool) -> Result<Frame, AppError> {
    let slot = Slot::acquire(remote)?;
    let runtime = runtime.to_owned();
    let (send, receive) = mpsc::sync_channel(1);
    let deadline = Instant::now() + TIMEOUT - Duration::from_millis(500);
    std::thread::Builder::new()
        .name("local-thumbnail".into())
        .spawn(move || {
            let _slot = slot;
            let result = run(&runtime, &source, remote, deadline);
            drop(_slot);
            let _ = send.send(result);
        })
        .map_err(|_| error("THUMBNAIL_THREAD"))?;
    receive
        .recv_timeout(TIMEOUT)
        .map_err(|_| error("THUMBNAIL_TIMEOUT"))?
}
fn run(runtime: &Path, source: &str, remote: bool, deadline: Instant) -> Result<Frame, AppError> {
    let mut mpv = if remote {
        Mpv::thumbnail_gateway(runtime)?
    } else {
        Mpv::thumbnail(runtime)?
    };
    // Source is an authorized absolute path or a strictly validated gateway URL.
    mpv.command(&["loadfile", source, "replace"])?;
    let mut loaded = false;
    let mut metadata = None;
    let mut decoded_meta_refreshed = false;
    let mut screenshot_attempts = 0u8;
    let mut last_attempt: Option<Instant> = None;
    while Instant::now() < deadline {
        let event = mpv.wait(0.05);
        // Pointer valid until next wait() on this private client.
        if let Some(event) = unsafe { event.as_ref() } {
            match event.id {
                8 => loaded = true,
                7 => {
                    if let Some(end) = unsafe { event.data.cast::<EndFile>().as_ref() } {
                        if end.error < 0 {
                            log::warn!("Video preview ended with mpv error {}", end.error);
                        }
                    }
                    break;
                }
                1 => break,
                _ => {}
            }
        }
        if loaded && metadata.is_none() {
            let probed = read_metadata(&mpv);
            if probed.width > 0 && probed.height > 0 {
                metadata = Some(probed);
            }
        }
        // A paused first frame avoids seeking past the end of very short clips.
        if metadata.is_some() && mpv.number("video-out-params/w").is_some() {
            if !decoded_meta_refreshed {
                metadata = Some(read_metadata(&mpv));
                decoded_meta_refreshed = true;
            }
            if last_attempt.is_none_or(|t| t.elapsed() >= RETRY_INTERVAL) {
                if let Some(bytes) = capture_png(&mut mpv) {
                    let decoded = read_metadata(&mpv);
                    return Ok(Frame {
                        bytes,
                        preview: decoded,
                    });
                }
                last_attempt = Some(Instant::now());
                metadata = Some(read_metadata(&mpv));
                screenshot_attempts = screenshot_attempts.saturating_add(1);
                if screenshot_attempts >= MAX_CAPTURE_ATTEMPTS {
                    break;
                }
            }
        }
    }
    if metadata.is_some() {
        log::info!("Video preview metadata available; PNG capture unavailable");
    }
    metadata.map(|preview| Frame { bytes: Vec::new(), preview }).ok_or_else(|| {
        if Instant::now() >= deadline {
            error("THUMBNAIL_TIMEOUT")
        } else {
            error("THUMBNAIL_DECODE")
        }
    })
}

fn capture_png(mpv: &mut Mpv) -> Option<Vec<u8>> {
    if let Some(bytes) = mpv.screenshot_raw().and_then(|raw| encode_png(&raw).ok()) {
        return Some(bytes);
    }
    let directory = tempfile::tempdir().ok()?;
    let output = directory.path().join("frame.png");
    let target = output.to_str()?;
    if mpv.command(&["screenshot-to-file", target, "video"]).is_err() {
        return None;
    }
    let mut bytes = Vec::new();
    std::fs::File::open(&output)
        .and_then(|file| file.take(MAX_BYTES).read_to_end(&mut bytes))
        .ok()?;
    validate_png(&bytes).ok()?;
    Some(bytes)
}

fn encode_png(frame: &RawScreenshot) -> Result<Vec<u8>, AppError> {
    if frame.width == 0 || frame.height == 0 || frame.width > 320 || frame.height > 320 {
        return Err(error("THUMBNAIL_SIZE"));
    }
    let expected = (frame.width as usize)
        .checked_mul(frame.height as usize)
        .and_then(|pixels| pixels.checked_mul(3))
        .ok_or_else(|| error("THUMBNAIL_SIZE"))?;
    if frame.rgb.len() != expected {
        return Err(error("THUMBNAIL_IMAGE"));
    }
    let mut encoded = Vec::new();
    {
        let mut encoder = png::Encoder::new(&mut encoded, frame.width, frame.height);
        encoder.set_color(png::ColorType::Rgb);
        encoder.set_depth(png::BitDepth::Eight);
        let mut writer = encoder
            .write_header()
            .map_err(|_| error("THUMBNAIL_IMAGE"))?;
        writer
            .write_image_data(&frame.rgb)
            .map_err(|_| error("THUMBNAIL_IMAGE"))?;
    }
    validate_png(&encoded)?;
    Ok(encoded)
}

fn read_metadata(mpv: &Mpv) -> Preview {
    let dec_params = mpv.json("video-dec-params").unwrap_or_default();
    let video_params = mpv.json("video-params").unwrap_or_default();
    let out_params = mpv.json("video-out-params").unwrap_or_default();
    let tracks = mpv.json("track-list").unwrap_or_default();
    parse_metadata_values(
        &dec_params,
        &video_params,
        &out_params,
        &tracks,
        mpv.number("duration").unwrap_or(0.0),
        mpv.number("video-dec-params/w").unwrap_or(0.0),
        mpv.number("current-tracks/video/demux-w").unwrap_or(0.0),
        mpv.number("video-params/w").unwrap_or(0.0),
        mpv.number("video-dec-params/h").unwrap_or(0.0),
        mpv.number("current-tracks/video/demux-h").unwrap_or(0.0),
        mpv.number("video-params/h").unwrap_or(0.0),
    )
}

#[allow(clippy::too_many_arguments)]
fn parse_metadata_values(
    dec_params: &serde_json::Value,
    video_params: &serde_json::Value,
    out_params: &serde_json::Value,
    tracks: &serde_json::Value,
    duration: f64,
    dec_w: f64,
    demux_w: f64,
    video_w: f64,
    dec_h: f64,
    demux_h: f64,
    video_h: f64,
) -> Preview {
    let pick_pos = |a: f64, b: f64, c: f64| -> u32 {
        [a, b, c]
            .into_iter()
            .find(|n| n.is_finite() && *n > 0.0)
            .unwrap_or(0.0) as u32
    };
    let params_list = [dec_params, video_params, out_params];
    let has_dolby_track = tracks.as_array().is_some_and(|tracks| {
        tracks.iter().any(|track| {
            track["type"] == "video"
                && track["selected"] == true
                && (track["dolby-vision-profile"].as_i64().unwrap_or(0) > 0
                    || ["codec", "decoder-desc"].iter().any(|field| {
                        track[*field]
                            .as_str()
                            .map(|v| {
                                let lower = v.to_ascii_lowercase();
                                lower.contains("dovi") || lower.contains("dolby")
                            })
                            .unwrap_or(false)
                    }))
        })
    });
    let has_dolby_matrix = params_list.iter().any(|params| {
        params["colormatrix"]
            .as_str()
            .map(|v| v.eq_ignore_ascii_case("dolbyvision"))
            .unwrap_or(false)
    });
    let dolby_vision = has_dolby_track || has_dolby_matrix;
    let is_hdr_transfer = params_list.iter().any(|params| {
        matches!(params["gamma"].as_str(), Some("pq" | "hlg"))
            || params["sig-peak"].as_f64().unwrap_or(0.0) > 1.0
    });
    Preview {
        thumbnail: String::new(),
        duration: if duration.is_finite() && duration > 0.0 {
            duration
        } else {
            0.0
        },
        width: pick_pos(dec_w, demux_w, video_w),
        height: pick_pos(dec_h, demux_h, video_h),
        hdr: is_hdr_transfer || dolby_vision,
        dolby_vision,
    }
}
fn validate_png(bytes: &[u8]) -> Result<(), AppError> {
    if bytes.len() < 45
        || bytes.len() as u64 >= MAX_BYTES
        || &bytes[..8] != b"\x89PNG\r\n\x1a\n"
        || &bytes[12..16] != b"IHDR"
        || !bytes.ends_with(b"\0\0\0\0IEND\xaeB`\x82")
    {
        return Err(error("THUMBNAIL_IMAGE"));
    }
    let w = u32::from_be_bytes(bytes[16..20].try_into().unwrap());
    let h = u32::from_be_bytes(bytes[20..24].try_into().unwrap());
    if w == 0 || h == 0 || w > 320 || h > 320 {
        return Err(error("THUMBNAIL_SIZE"));
    }
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    static REAL_TEST: std::sync::Mutex<()> = std::sync::Mutex::new(());
    #[test]
    #[ignore="requires offline runtime and local video fixture"]
    fn real_local_preview_metadata(){
      let _guard=REAL_TEST.lock().unwrap();
      let runtime=std::env::var_os("BOXPLAYER_THUMBNAIL_RUNTIME").expect("runtime");
      let video=std::env::var_os("BOXPLAYER_THUMBNAIL_VIDEO").expect("fixture");
      let video = Path::new(&video).canonicalize().expect("authorized local path");
      let result=preview(Path::new(&runtime),&video).expect("real preview");
      assert!(result.duration>0.0);assert!(result.width>0&&result.height>0);
      assert!(result.thumbnail.starts_with("data:image/png;base64,"));
      eprintln!("preview: {}x{}, duration={}, HDR={}, DV={}",result.width,result.height,result.duration,result.hdr,result.dolby_vision);
      if let Ok(hdr)=std::env::var("BOXPLAYER_PREVIEW_HDR"){assert_eq!(result.hdr,hdr=="true")}
      if let Ok(dv)=std::env::var("BOXPLAYER_PREVIEW_DV"){assert_eq!(result.dolby_vision,dv=="true")}
    }
    #[test]
    fn bounds_local_and_remote_worker_admission_independently() {
        let _guard = REAL_TEST.lock().unwrap();
        let remote = Slot::acquire(true).unwrap();
        assert_eq!(Slot::acquire(true).err().unwrap().code, "THUMBNAIL_BUSY");
        let local = Slot::acquire(false).unwrap();
        assert_eq!(Slot::acquire(false).err().unwrap().code, "THUMBNAIL_BUSY");
        drop(remote);
        assert!(Slot::acquire(true).is_ok());
        assert_eq!(Slot::acquire(false).err().unwrap().code, "THUMBNAIL_BUSY");
        drop(local);
        assert!(Slot::acquire(false).is_ok());
    }

    #[test]
    fn rejects_fake_png_and_nonlocal_input() {
        assert!(validate_png(b"not a PNG").is_err());
        assert!(extract(Path::new("."), Path::new("https://example.com/a.mp4")).is_err());
    }
    #[test]
    fn rejects_non_gateway_urls() {
        for proxy in [
            "http://example.com:1234/video",
            "https://127.0.0.1:1234/video",
            "http://localhost:1234/video",
            "http://127.0.0.1/video",
            "http://127.0.0.1:0/video",
            "http://127.0.0.1:65536/video",
            "http://user:password@127.0.0.1:1234/video",
            "http://@127.0.0.1:1234/video",
            "http://127.1:1234/video",
            "http://2130706433:1234/video",
            "http://127.0.0.1.example.com:1234/video",
            "file:///tmp/video.mp4",
            "http://127.0.0.1:1234/video#fragment",
        ] {
            assert!(
                extract_remote(Path::new("."), proxy).is_err(),
                "invalid gateway accepted"
            );
        }
        assert!(validate_proxy("http://127.0.0.1:1234/native/fixture?key=fixture").is_ok());
    }
    #[test]
    #[ignore = "requires thumbnail runtime/video env; serves only a local fixture, no credentials"]
    fn real_gateway_video() {
        let _guard = REAL_TEST.lock().unwrap();
        use std::{
            io::{Seek, SeekFrom, Write},
            net::TcpListener,
        };
        let runtime = std::env::var_os("BOXPLAYER_THUMBNAIL_RUNTIME").expect("runtime");
        let video = std::env::var_os("BOXPLAYER_THUMBNAIL_VIDEO").expect("local fixture");
        let local_video = Path::new(&video).canonicalize().expect("authorized local path");
        let (requested, saw_request) = mpsc::sync_channel(1);
        let (allow_response, wait_for_local) = mpsc::sync_channel(1);
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        let address = listener.local_addr().unwrap();
        let stop = std::sync::Arc::new(AtomicBool::new(false));
        let done = stop.clone();
        let server = std::thread::spawn(move || {
            let mut requested = Some(requested);
            let until = Instant::now() + Duration::from_secs(15);
            while !done.load(Ordering::Acquire) && Instant::now() < until {
                let (mut socket, _) = match listener.accept() {
                    Ok(pair) => pair,
                    Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                        std::thread::sleep(Duration::from_millis(10));
                        continue;
                    }
                    Err(e) => panic!("fixture accept: {e}"),
                };
                socket
                    .set_read_timeout(Some(Duration::from_secs(2)))
                    .unwrap();
                socket
                    .set_write_timeout(Some(Duration::from_secs(2)))
                    .unwrap();
                let mut request = Vec::new();
                let mut byte = [0];
                while request.len() < 16384 && !request.ends_with(b"\r\n\r\n") {
                    if socket.read(&mut byte).unwrap_or(0) == 0 {
                        break;
                    }
                    request.push(byte[0]);
                }
                if let Some(signal) = requested.take() {
                    // Hold the first HTTP response until the local caller has finished.
                    if signal.send(()).is_err() || wait_for_local.recv_timeout(TIMEOUT).is_err() {
                        break;
                    }
                }
                let mut file = std::fs::File::open(&video).unwrap();
                let size = file.metadata().unwrap().len();
                let request = String::from_utf8_lossy(&request).to_ascii_lowercase();
                let start = request
                    .lines()
                    .find_map(|line| line.strip_prefix("range: bytes="))
                    .and_then(|s| s.split('-').next())
                    .and_then(|s| s.parse::<u64>().ok())
                    .unwrap_or(0);
                if start >= size {
                    continue;
                }
                let header = format!("HTTP/1.1 206 Partial Content\r\nContent-Type: video/mp4\r\nAccept-Ranges: bytes\r\nContent-Length: {}\r\nContent-Range: bytes {}-{}/{}\r\nConnection: close\r\n\r\n", size-start, start, size-1, size);
                if socket.write_all(header.as_bytes()).is_ok() {
                    file.seek(SeekFrom::Start(start)).unwrap();
                    let _ = std::io::copy(&mut file, &mut socket);
                }
            }
        });
        let runtime = Path::new(&runtime);
        let (local, remote) = std::thread::scope(|threads| {
            let remote = threads.spawn(|| {
                extract_remote(runtime, &format!("http://{address}/fixture.mp4"))
            });
            let local = saw_request.recv_timeout(TIMEOUT)
                .map(|()| preview(runtime, &local_video));
            let _ = allow_response.send(());
            (local, remote.join())
        });
        stop.store(true, Ordering::Release);
        server.join().unwrap();
        let local = local.expect("remote thumbnail requested the fixture")
            .expect("local preview completed while remote HTTP was held");
        assert!(local.thumbnail.starts_with("data:image/png;base64,"));
        assert!(local.duration > 0.0 && local.width > 0 && local.height > 0);
        eprintln!("local preview completed before remote HTTP response: {}x{}", local.width, local.height);
        let bytes = remote.unwrap().expect("real loopback HTTP extraction");
        validate_png(&bytes).unwrap();
        assert!(bytes.len() > 1000);
        eprintln!("gateway PNG: {} bytes", bytes.len());
    }
    #[test]
    #[ignore = "requires BOXPLAYER_THUMBNAIL_RUNTIME and BOXPLAYER_THUMBNAIL_VIDEO; offline real libmpv"]
    fn real_local_video() {
        let _guard = REAL_TEST.lock().unwrap();
        let runtime = std::env::var_os("BOXPLAYER_THUMBNAIL_RUNTIME").expect("runtime directory");
        let video = std::env::var_os("BOXPLAYER_THUMBNAIL_VIDEO").expect("authorized local video");
        let bytes =
            extract(Path::new(&runtime), Path::new(&video)).expect("real libmpv extraction");
        validate_png(&bytes).unwrap();
        assert!(bytes.len() > 1000, "real frame should contain image data");
        eprintln!(
            "real PNG: {} bytes, {}x{}",
            bytes.len(),
            u32::from_be_bytes(bytes[16..20].try_into().unwrap()),
            u32::from_be_bytes(bytes[20..24].try_into().unwrap())
        );
        if let Some(output) = std::env::var_os("BOXPLAYER_THUMBNAIL_OUTPUT") {
            std::fs::write(output, bytes).unwrap();
        }
    }

    #[test]
    fn parse_metadata_values_detects_dv_p5_p8_hdr10_hlg_and_sdr() {
        let empty = serde_json::json!({});
        let no_tracks = serde_json::json!([]);

        // DV P5: colormatrix=dolbyvision without PQ/HLG gamma
        let p5 = parse_metadata_values(
            &serde_json::json!({ "colormatrix": "dolbyvision", "gamma": "unspecified" }),
            &empty,
            &empty,
            &no_tracks,
            60.0,
            1920.0,
            0.0,
            0.0,
            1080.0,
            0.0,
            0.0,
        );
        assert!(p5.dolby_vision);
        assert!(p5.hdr);
        assert_eq!((p5.width, p5.height), (1920, 1080));

        // DV P8.1: track dolby-vision-profile=8 + PQ gamma in video-out-params
        let p8 = parse_metadata_values(
            &empty,
            &empty,
            &serde_json::json!({ "gamma": "pq" }),
            &serde_json::json!([{ "type": "video", "selected": true, "dolby-vision-profile": 8 }]),
            60.0,
            0.0,
            1920.0,
            0.0,
            0.0,
            1080.0,
            0.0,
        );
        assert!(p8.dolby_vision);
        assert!(p8.hdr);
        assert_eq!((p8.width, p8.height), (1920, 1080));

        // HDR10
        let hdr10 = parse_metadata_values(
            &serde_json::json!({ "gamma": "pq" }),
            &empty,
            &empty,
            &no_tracks,
            60.0,
            0.0,
            0.0,
            1920.0,
            0.0,
            0.0,
            1080.0,
        );
        assert!(!hdr10.dolby_vision);
        assert!(hdr10.hdr);

        // HLG
        let hlg = parse_metadata_values(
            &empty,
            &serde_json::json!({ "gamma": "hlg" }),
            &empty,
            &no_tracks,
            60.0,
            1920.0,
            0.0,
            0.0,
            1080.0,
            0.0,
            0.0,
        );
        assert!(!hlg.dolby_vision);
        assert!(hlg.hdr);

        // SDR
        let sdr = parse_metadata_values(
            &serde_json::json!({ "gamma": "bt.1886" }),
            &empty,
            &empty,
            &no_tracks,
            60.0,
            1920.0,
            0.0,
            0.0,
            1080.0,
            0.0,
            0.0,
        );
        assert!(!sdr.dolby_vision);
        assert!(!sdr.hdr);
    }

    #[test]
    fn encode_png_roundtrips_valid_rgb_and_rejects_invalid_inputs() {
        let frame = RawScreenshot {
            width: 2,
            height: 2,
            rgb: vec![255, 0, 0, 0, 255, 0, 0, 0, 255, 12, 34, 56],
        };
        let encoded = encode_png(&frame).expect("valid PNG encoding");
        validate_png(&encoded).expect("valid PNG signature and dimensions");

        let decoder = png::Decoder::new(std::io::Cursor::new(&encoded));
        let mut reader = decoder.read_info().expect("read PNG header");
        let mut out = vec![0; reader.output_buffer_size().expect("PNG buffer size")];
        let info = reader.next_frame(&mut out).expect("decode PNG pixels");
        assert_eq!((info.width, info.height), (2, 2));
        assert_eq!(&out[..info.buffer_size()], frame.rgb.as_slice());

        assert!(encode_png(&RawScreenshot {
            width: 0,
            height: 2,
            rgb: Vec::new(),
        })
        .is_err());
        assert!(encode_png(&RawScreenshot {
            width: 321,
            height: 1,
            rgb: vec![0; 321 * 3],
        })
        .is_err());
        assert!(encode_png(&RawScreenshot {
            width: 2,
            height: 2,
            rgb: vec![0; 11],
        })
        .is_err());
    }
}
