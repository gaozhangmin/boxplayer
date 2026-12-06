use crate::settings::AppError;
use libloading::Library;
use reqwest::{
    header::{CONTENT_RANGE, RANGE},
    Client, StatusCode,
};
use std::{
    cell::{Cell, UnsafeCell},
    ffi::{c_char, c_int, c_void, CStr},
    fs::File,
    io::{Read, Seek, SeekFrom},
    path::Path,
    slice,
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio_util::sync::CancellationToken;

const BLOCK_SIZE: usize = 2048;
const READ_AHEAD: usize = 1024 * 1024;
const OPEN_FAILED: c_int = -13;
const SCHEME: &CStr = c"boxplayer-bluray";

type Blocks = unsafe extern "C" fn(*mut c_void, *mut c_void, c_int, c_int) -> c_int;
type Open = unsafe extern "C" fn(*mut c_void, *const c_char, *mut StreamInfo) -> c_int;
type Register = unsafe extern "C" fn(*mut c_void, *const c_char, *mut c_void, Open) -> c_int;

// libmpv 0.41 stream_cb.h. The callback state is kept until mpv is destroyed.
#[repr(C)]
struct StreamInfo {
    cookie: *mut c_void,
    read: unsafe extern "C" fn(*mut c_void, *mut u8, u64) -> i64,
    seek: unsafe extern "C" fn(*mut c_void, i64) -> i64,
    size: unsafe extern "C" fn(*mut c_void) -> i64,
    close: unsafe extern "C" fn(*mut c_void),
    cancel: unsafe extern "C" fn(*mut c_void),
}

struct Bluray {
    _library: Library,
    init: unsafe extern "C" fn() -> *mut c_void,
    open: unsafe extern "C" fn(*mut c_void, *mut c_void, Blocks) -> c_int,
    titles: unsafe extern "C" fn(*mut c_void, u8, u32) -> u32,
    main_title: unsafe extern "C" fn(*mut c_void) -> c_int,
    select: unsafe extern "C" fn(*mut c_void, u32) -> c_int,
    size: unsafe extern "C" fn(*mut c_void) -> u64,
    read: unsafe extern "C" fn(*mut c_void, *mut u8, c_int) -> c_int,
    seek: unsafe extern "C" fn(*mut c_void, u64) -> i64,
    close: unsafe extern "C" fn(*mut c_void),
}

fn unavailable() -> AppError {
    AppError::new("BLURAY_RUNTIME", "无法初始化安装包内的蓝光镜像运行库", false)
}

impl Bluray {
    fn load(runtime: &Path) -> Result<Self, AppError> {
        unsafe {
            let mut libraries = std::fs::read_dir(runtime)
                .map_err(|_| unavailable())?
                .filter_map(Result::ok)
                .filter(|entry| is_bluray_library(&entry.file_name().to_string_lossy()))
                .map(|entry| entry.path())
                .collect::<Vec<_>>();
            libraries.sort_unstable();
            let library = libraries.into_iter()
                .find_map(|path| super::ffi::load_runtime_library(path).ok())
                .ok_or_else(unavailable)?;
            macro_rules! symbol {
                ($name:literal) => {
                    *library.get(concat!($name, "\0").as_bytes()).map_err(|_| unavailable())?
                };
            }
            Ok(Self {
                init: symbol!("bd_init"),
                open: symbol!("bd_open_stream"),
                titles: symbol!("bd_get_titles"),
                main_title: symbol!("bd_get_main_title"),
                select: symbol!("bd_select_title"),
                size: symbol!("bd_get_title_size"),
                read: symbol!("bd_read"),
                seek: symbol!("bd_seek"),
                close: symbol!("bd_close"),
                _library: library,
            })
        }
    }
}

#[cfg(target_os = "linux")]
fn is_bluray_library(name: &str) -> bool {
    name == "libbluray.so.2"
}

#[cfg(target_os = "macos")]
fn is_bluray_library(name: &str) -> bool {
    name.starts_with("libbluray.") && name.ends_with(".dylib")
}

#[cfg(target_os = "windows")]
fn is_bluray_library(name: &str) -> bool {
    let name = name.to_ascii_lowercase();
    name.starts_with("libbluray-") && name.ends_with(".dll")
}

#[derive(Clone)]
pub(super) enum DiscImage {
    Local(std::path::PathBuf),
    Remote(String),
}

#[derive(Clone)]
struct Source {
    uri: String,
    image: DiscImage,
    cancel: CancellationToken,
}

pub(super) struct DiscProtocol {
    bluray: Arc<Bluray>,
    client: Client,
    source: Mutex<Option<Source>>,
}

impl DiscProtocol {
    pub(super) fn register(
        mpv: &Library,
        handle: *mut c_void,
        runtime: &Path,
    ) -> Result<Box<Self>, AppError> {
        let mut protocol = Box::new(Self {
            bluray: Arc::new(Bluray::load(runtime)?),
            client: Client::builder()
                .no_proxy()
                .redirect(reqwest::redirect::Policy::none())
                .timeout(Duration::from_secs(15))
                .build()
                .map_err(|_| unavailable())?,
            source: Mutex::new(None),
        });
        unsafe {
            let register: Register = *mpv.get(b"mpv_stream_cb_add_ro\0").map_err(|_| unavailable())?;
            if register(handle, SCHEME.as_ptr(), (&mut *protocol as *mut Self).cast(), open) < 0 {
                return Err(unavailable());
            }
        }
        Ok(protocol)
    }

    pub(super) fn replace(&self, image: DiscImage) -> String {
        self.cancel();
        let uri = format!("boxplayer-bluray://{}.m2ts", uuid::Uuid::new_v4());
        *self.source.lock().unwrap() = Some(Source {
            uri: uri.clone(),
            image,
            cancel: CancellationToken::new(),
        });
        uri
    }

    pub(super) fn cancel(&self) {
        if let Some(source) = self.source.lock().unwrap().take() {
            source.cancel.cancel();
        }
    }
}

struct RangeReader {
    url: String,
    cancel: CancellationToken,
    client: Client,
    start: u64,
    total: Option<u64>,
    bytes: Vec<u8>,
}

fn returned_range(value: &str) -> Option<(u64, u64, u64)> {
    let (span, total) = value.strip_prefix("bytes ")?.split_once('/')?;
    let (begin, end) = span.split_once('-')?;
    let (begin, end, total) = (begin.parse().ok()?, end.parse().ok()?, total.parse().ok()?);
    (begin <= end && end < total).then_some((begin, end, total))
}

impl RangeReader {
    fn read(&mut self, start: u64, output: &mut [u8]) -> Option<()> {
        if self.cancel.is_cancelled() {
            return None;
        }
        let count = output.len();
        let end = start.checked_add(count as u64)?;
        if self.total.is_some_and(|total| end > total) {
            return None;
        }
        if start < self.start || end > self.start + self.bytes.len() as u64 {
            let limit = start.checked_add(count.max(READ_AHEAD) as u64)?;
            let requested_end = self.total.map_or(limit, |total| total.min(limit)) - 1;
            let (total, bytes) = tauri::async_runtime::block_on(async {
                tokio::select! {
                    _ = self.cancel.cancelled() => None,
                    result = self.fetch(start, requested_end) => result,
                }
            })?;
            self.total = Some(total);
            self.start = start;
            self.bytes = bytes;
        }
        let offset = usize::try_from(start - self.start).ok()?;
        output.copy_from_slice(self.bytes.get(offset..offset.checked_add(count)?)?);
        Some(())
    }

    async fn fetch(&self, start: u64, requested_end: u64) -> Option<(u64, Vec<u8>)> {
        let mut response = self.client.get(&self.url)
            .header(RANGE, format!("bytes={start}-{requested_end}"))
            .send().await.ok()?;
        if response.status() != StatusCode::PARTIAL_CONTENT {
            return None;
        }
        let (begin, end, total) = returned_range(response.headers().get(CONTENT_RANGE)?.to_str().ok()?)?;
        if begin != start || end != requested_end.min(total - 1) || self.total.is_some_and(|known| known != total) {
            return None;
        }
        let size = usize::try_from(end - begin + 1).ok()?;
        let mut bytes = Vec::with_capacity(size);
        while let Some(chunk) = response.chunk().await.ok()? {
            if chunk.len() > size - bytes.len() {
                return None;
            }
            bytes.extend_from_slice(&chunk);
        }
        (bytes.len() == size).then_some((total, bytes))
    }
}

enum Reader {
    Local(File),
    Remote(RangeReader),
}

impl Reader {
    fn read(&mut self, start: u64, output: &mut [u8]) -> Option<()> {
        match self {
            Self::Local(file) => {
                file.seek(SeekFrom::Start(start)).ok()?;
                file.read_exact(output).ok()
            }
            Self::Remote(range) => range.read(start, output),
        }
    }
}

struct Disc {
    library: Arc<Bluray>,
    handle: *mut c_void,
    // libbluray calls read_blocks synchronously and keeps this address until bd_close.
    reader: Box<UnsafeCell<Reader>>,
    position: Cell<i64>,
    size: i64,
    cancel: CancellationToken,
}

impl Disc {
    fn open(library: Arc<Bluray>, source: Source, client: Client) -> Option<Self> {
        let reader = match source.image {
            DiscImage::Local(path) => Reader::Local(File::open(path).ok()?),
            DiscImage::Remote(url) => Reader::Remote(RangeReader {
                url, cancel: source.cancel.clone(), client, start: 0, total: None, bytes: Vec::new(),
            }),
        };
        let handle = unsafe { (library.init)() };
        if handle.is_null() {
            return None;
        }
        let cancel = source.cancel.clone();
        let mut disc = Self {
            library,
            handle,
            reader: Box::new(UnsafeCell::new(reader)),
            position: Cell::new(0),
            size: 0,
            cancel,
        };
        unsafe {
            let reader = disc.reader.get().cast();
            if (disc.library.open)(handle, reader, read_blocks) != 1 {
                return None;
            }
            // libbluray's relevant-title scan chooses the main playlist, including multi-clip titles.
            if (disc.library.titles)(handle, 3, 0) == 0 {
                return None;
            }
            let title = (disc.library.main_title)(handle).max(0) as u32;
            if (disc.library.select)(handle, title) != 1 {
                return None;
            }
            disc.size = i64::try_from((disc.library.size)(handle)).ok()?;
        }
        (disc.size > 0).then_some(disc)
    }
}

impl Drop for Disc {
    fn drop(&mut self) {
        unsafe { (self.library.close)(self.handle) };
    }
}

unsafe extern "C" fn read_blocks(state: *mut c_void, output: *mut c_void, lba: c_int, count: c_int) -> c_int {
    if lba < 0 || count <= 0 || output.is_null() {
        return -1;
    }
    let Some(length) = (count as usize).checked_mul(BLOCK_SIZE).filter(|length| *length <= READ_AHEAD) else {
        return -1;
    };
    let reader = &mut *state.cast::<Reader>();
    match reader.read(lba as u64 * BLOCK_SIZE as u64, slice::from_raw_parts_mut(output.cast(), length)) {
        Some(()) => count,
        None => -1,
    }
}

unsafe extern "C" fn open(context: *mut c_void, uri: *const c_char, info: *mut StreamInfo) -> c_int {
    let protocol = &*context.cast::<DiscProtocol>();
    let uri = CStr::from_ptr(uri).to_bytes();
    let source = protocol.source.lock().unwrap().clone();
    let Some(mut source) = source.filter(|source| source.uri.as_bytes() == uri) else {
        return OPEN_FAILED;
    };
    source.cancel = source.cancel.child_token();
    let Some(disc) = Disc::open(protocol.bluray.clone(), source, protocol.client.clone()) else {
        log::warn!("Unable to open a Blu-ray title from the disc image");
        return OPEN_FAILED;
    };
    info.write(StreamInfo {
        cookie: Box::into_raw(Box::new(disc)).cast(),
        read,
        seek,
        size,
        close,
        cancel,
    });
    0
}

unsafe extern "C" fn read(cookie: *mut c_void, output: *mut u8, length: u64) -> i64 {
    let disc = &*cookie.cast::<Disc>();
    if disc.cancel.is_cancelled() {
        return -1;
    }
    let position = disc.position.get();
    let length = length.min((disc.size - position) as u64).min(c_int::MAX as u64);
    if length == 0 {
        return 0;
    }
    let read = i64::from((disc.library.read)(disc.handle, output, length as c_int));
    if read > 0 {
        disc.position.set(position + read);
    }
    read
}

unsafe extern "C" fn seek(cookie: *mut c_void, target: i64) -> i64 {
    let disc = &*cookie.cast::<Disc>();
    if disc.cancel.is_cancelled() || !(0..=disc.size).contains(&target) {
        return -1;
    }
    if target == disc.size {
        disc.position.set(target);
        return target;
    }
    let mut position = (disc.library.seek)(disc.handle, target as u64);
    if position < 0 {
        return -1;
    }
    disc.position.set(position);
    if position > target {
        return -1;
    }
    // bd_seek lands on an access unit. libmpv's stream API expects an exact byte offset.
    let mut discard = [0; 6144];
    while position < target {
        let length = (target - position).min(discard.len() as i64) as c_int;
        let read = (disc.library.read)(disc.handle, discard.as_mut_ptr(), length);
        if read <= 0 {
            disc.position.set(position);
            return -1;
        }
        position += i64::from(read);
    }
    disc.position.set(position);
    position
}

unsafe extern "C" fn size(cookie: *mut c_void) -> i64 {
    (*cookie.cast::<Disc>()).size
}

unsafe extern "C" fn close(cookie: *mut c_void) {
    drop(Box::from_raw(cookie.cast::<Disc>()));
}

unsafe extern "C" fn cancel(cookie: *mut c_void) {
    (*cookie.cast::<Disc>()).cancel.cancel();
}

#[cfg(test)]
mod tests {
    use super::returned_range;

    #[test]
    fn disc_requires_a_bounded_concrete_byte_range() {
        assert_eq!(returned_range("bytes 2048-4095/4096"), Some((2048, 4095, 4096)));
        assert_eq!(returned_range("bytes 2048-4096/4096"), None);
        assert_eq!(returned_range("bytes 2048-4095/*"), None);
        assert_eq!(returned_range("bytes 4095-2048/4096"), None);
    }
}
