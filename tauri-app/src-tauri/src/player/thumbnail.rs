//! Fallback thumbnails. Callers authorize local paths or register account-scoped gateway URLs.
//! No cache or poster selection here: scraped posters take priority in the caller.
use super::ffi::{EndFile, Mpv};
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
// Bound stuck native operations as well as normal concurrent requests. A timed-out
// worker retains this slot until libmpv actually returns; no unbounded thread leak.
static BUSY: AtomicBool = AtomicBool::new(false);
fn error(code: &'static str) -> AppError {
    AppError::new(code, "Local video thumbnail unavailable", true)
}
struct Slot;
impl Drop for Slot {
    fn drop(&mut self) {
        BUSY.store(false, Ordering::Release);
    }
}
/// Returns a real PNG (both dimensions <=320, strictly less than 1 MB).
/// Blocking API: call from a command's spawn_blocking, never the UI thread.
/// The caller returns after 12s even if a native call stalls. Rust cannot safely
/// kill native threads; a stalled worker keeps the single admission slot occupied.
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
    if BUSY
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .is_err()
    {
        return Err(error("THUMBNAIL_BUSY"));
    }
    let slot = Slot;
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
    let directory = tempfile::tempdir().map_err(|_| error("THUMBNAIL_IO"))?;
    let output = directory.path().join("frame.png");
    let target = output.to_str().ok_or_else(|| error("THUMBNAIL_PATH"))?;
    let mut mpv = if remote {
        Mpv::thumbnail_gateway(runtime)?
    } else {
        Mpv::thumbnail(runtime)?
    };
    // Source is an authorized absolute path or a strictly validated gateway URL.
    mpv.command(&["loadfile", source, "replace"])?;
    let mut loaded = false;
    let mut metadata = None;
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
        if metadata.is_some() && mpv.number("video-out-params/w").is_some()
            && mpv.command(&["screenshot-to-file", target, "video"]).is_ok()
        {
            let decoded = read_metadata(&mpv);
            let mut bytes = Vec::new();
            if std::fs::File::open(&output)
                .and_then(|file| file.take(MAX_BYTES).read_to_end(&mut bytes))
                .is_ok() && validate_png(&bytes).is_ok()
            {
                return Ok(Frame { bytes, preview: decoded });
            }
            metadata = Some(decoded);
            break;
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

fn read_metadata(mpv: &Mpv) -> Preview {
    let params = mpv.json("video-dec-params").or_else(|| mpv.json("video-params")).unwrap_or_default();
    let tracks = mpv.json("track-list").unwrap_or_default();
    let dolby_vision = tracks.as_array().is_some_and(|tracks| {
        tracks.iter().any(|track| {
            track["type"] == "video" && track["selected"] == true
                && track["dolby-vision-profile"].as_i64().unwrap_or(0) > 0
        })
    }) || params["colormatrix"] == "dolbyvision";
    Preview {
        thumbnail: String::new(),
        duration: mpv.number("duration").filter(|n| n.is_finite() && *n > 0.0).unwrap_or(0.0),
        width: mpv.number("video-dec-params/w").or_else(|| mpv.number("current-tracks/video/demux-w")).or_else(|| mpv.number("video-params/w")).unwrap_or(0.0) as u32,
        height: mpv.number("video-dec-params/h").or_else(|| mpv.number("current-tracks/video/demux-h")).or_else(|| mpv.number("video-params/h")).unwrap_or(0.0) as u32,
        hdr: matches!(params["gamma"].as_str(), Some("pq" | "hlg")),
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
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        let address = listener.local_addr().unwrap();
        let stop = std::sync::Arc::new(AtomicBool::new(false));
        let done = stop.clone();
        let server = std::thread::spawn(move || {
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
        let result = extract_remote(
            Path::new(&runtime),
            &format!("http://{address}/fixture.mp4"),
        );
        stop.store(true, Ordering::Release);
        server.join().unwrap();
        let bytes = result.expect("real loopback HTTP extraction");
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
}
