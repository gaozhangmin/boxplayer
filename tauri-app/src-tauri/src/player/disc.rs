use crate::settings::AppError;
use libloading::Library;
use reqwest::{
    header::{CONTENT_RANGE, RANGE},
    Client, StatusCode,
};
use std::{
    cell::{Cell, UnsafeCell},
    collections::{HashMap, VecDeque},
    ffi::{c_char, c_int, c_void, CStr},
    fs::File,
    io::{Read, Seek, SeekFrom},
    path::Path,
    slice,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tokio::sync::watch;
use tokio_util::sync::CancellationToken;

const BLOCK_SIZE: usize = 2048;
const READ_AHEAD: usize = 1024 * 1024;
const PAGE_SIZE: usize = 512 * 1024;
const MAX_CACHED_PAGES: usize = 16;
const PREFETCH_PAGES: usize = 2;
const CONNECT_TIMEOUT: Duration = Duration::from_secs(5);
const REQUEST_TIMEOUT: Duration = Duration::from_secs(12);
const OPEN_DEADLINE: Duration = Duration::from_secs(20);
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
                .connect_timeout(CONNECT_TIMEOUT)
                .timeout(REQUEST_TIMEOUT)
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

type PageFetchResult = Option<Arc<[u8]>>;
type PageSignal = watch::Receiver<Option<PageFetchResult>>;

#[derive(Default)]
struct PageCache {
    total: Option<u64>,
    pages: HashMap<u64, Arc<[u8]>>,
    order: VecDeque<u64>,
    in_flight: HashMap<u64, PageSignal>,
}

impl PageCache {
    fn touch_get(&mut self, page_start: u64) -> Option<Arc<[u8]>> {
        let bytes = self.pages.get(&page_start)?.clone();
        if let Some(pos) = self.order.iter().position(|entry| *entry == page_start) {
            self.order.remove(pos);
            self.order.push_back(page_start);
        }
        Some(bytes)
    }

    fn insert(&mut self, page_start: u64, total: u64, bytes: Arc<[u8]>) {
        self.total = Some(total);
        if !self.pages.contains_key(&page_start) {
            while self.order.len() >= MAX_CACHED_PAGES {
                if let Some(evicted) = self.order.pop_front() {
                    self.pages.remove(&evicted);
                }
            }
            self.order.push_back(page_start);
        }
        self.pages.insert(page_start, bytes);
    }
}

struct InFlightGuard {
    state: Arc<Mutex<PageCache>>,
    page_start: u64,
    tx: Option<watch::Sender<Option<PageFetchResult>>>,
}

impl InFlightGuard {
    fn complete(mut self, result: PageFetchResult) {
        if let Some(tx) = self.tx.take() {
            let _ = tx.send(Some(result));
        }
        self.state.lock().unwrap().in_flight.remove(&self.page_start);
    }
}

impl Drop for InFlightGuard {
    fn drop(&mut self) {
        if let Some(tx) = self.tx.take() {
            let _ = tx.send(Some(None));
            self.state.lock().unwrap().in_flight.remove(&self.page_start);
        }
    }
}

struct RangeReader {
    url: String,
    cancel: CancellationToken,
    client: Client,
    cache: Arc<Mutex<PageCache>>,
    last_page: Option<u64>,
    open_deadline: Option<Instant>,
}

fn returned_range(value: &str) -> Option<(u64, u64, u64)> {
    let (span, total) = value.strip_prefix("bytes ")?.split_once('/')?;
    let (begin, end) = span.split_once('-')?;
    let (begin, end, total) = (begin.parse().ok()?, end.parse().ok()?, total.parse().ok()?);
    (begin <= end && end < total).then_some((begin, end, total))
}

fn unsatisfiable_total(value: &str) -> Option<u64> {
    value.strip_prefix("bytes */")?.parse().ok()
}

async fn wait_deadline(deadline: Option<Instant>) {
    match deadline {
        Some(at) => tokio::time::sleep_until(tokio::time::Instant::from_std(at)).await,
        None => std::future::pending().await,
    }
}

async fn load_or_wait_page(
    url: String,
    cancel: CancellationToken,
    client: Client,
    cache: Arc<Mutex<PageCache>>,
    page_start: u64,
    deadline: Option<Instant>,
) -> PageFetchResult {
    loop {
        if cancel.is_cancelled() || deadline.is_some_and(|at| Instant::now() >= at) {
            return None;
        }
        let action = {
            let mut guard = cache.lock().unwrap();
            if guard.total.is_some_and(|total| page_start >= total) {
                return None;
            }
            if let Some(hit) = guard.touch_get(page_start) {
                return Some(hit);
            }
            if let Some(existing) = guard.in_flight.get(&page_start).cloned() {
                Err(existing)
            } else {
                let (tx, rx) = watch::channel(None);
                guard.in_flight.insert(page_start, rx);
                Ok((tx, guard.total))
            }
        };
        match action {
            Err(mut rx) => {
                while rx.borrow_and_update().is_none() {
                    tokio::select! {
                        _ = cancel.cancelled() => return None,
                        _ = wait_deadline(deadline) => return None,
                        changed = rx.changed() => {
                            if changed.is_err() {
                                break;
                            }
                        }
                    }
                }
                if let Some(result) = rx.borrow().clone() {
                    return result;
                }
            }
            Ok((tx, known_total)) => {
                let guard = InFlightGuard {
                    state: cache.clone(),
                    page_start,
                    tx: Some(tx),
                };
                let fetched = tokio::select! {
                    _ = cancel.cancelled() => None,
                    _ = wait_deadline(deadline) => None,
                    data = fetch_page(&client, &url, &cancel, &cache, page_start, known_total) => data,
                };
                guard.complete(fetched.clone());
                return fetched;
            }
        }
    }
}

async fn fetch_page(
    client: &Client,
    url: &str,
    cancel: &CancellationToken,
    cache: &Arc<Mutex<PageCache>>,
    page_start: u64,
    known_total: Option<u64>,
) -> Option<Arc<[u8]>> {
    let requested_end = match known_total {
        Some(total) if page_start < total => page_start.saturating_add(PAGE_SIZE as u64 - 1).min(total - 1),
        Some(_) => return None,
        None => page_start.saturating_add(PAGE_SIZE as u64 - 1),
    };
    let mut response = client
        .get(url)
        .header(RANGE, format!("bytes={page_start}-{requested_end}"))
        .send()
        .await
        .ok()?;
    if response.status() == StatusCode::RANGE_NOT_SATISFIABLE {
        if let Some(total) = response
            .headers()
            .get(CONTENT_RANGE)
            .and_then(|v| v.to_str().ok())
            .and_then(unsatisfiable_total)
        {
            cache.lock().unwrap().total = Some(total);
        }
        return None;
    }
    if response.status() != StatusCode::PARTIAL_CONTENT {
        return None;
    }
    let (begin, end, total) =
        returned_range(response.headers().get(CONTENT_RANGE)?.to_str().ok()?)?;
    if begin != page_start
        || end != requested_end.min(total - 1)
        || known_total.is_some_and(|known| known != total)
    {
        return None;
    }
    let size = usize::try_from(end - begin + 1).ok()?;
    let mut bytes = Vec::with_capacity(size);
    while let Some(chunk) = response.chunk().await.ok()? {
        if cancel.is_cancelled() || chunk.len() > size - bytes.len() {
            return None;
        }
        bytes.extend_from_slice(&chunk);
    }
    if bytes.len() != size {
        return None;
    }
    let arc: Arc<[u8]> = Arc::from(bytes);
    cache.lock().unwrap().insert(page_start, total, arc.clone());
    Some(arc)
}

impl RangeReader {
    fn new(url: String, cancel: CancellationToken, client: Client, open_deadline: Option<Instant>) -> Self {
        Self {
            url,
            cancel,
            client,
            cache: Arc::new(Mutex::new(PageCache::default())),
            last_page: None,
            open_deadline,
        }
    }

    fn finish_open(&mut self) {
        self.open_deadline = None;
    }

    fn maybe_prefetch(&mut self, current_page: u64) {
        let should_prefetch = self.last_page.is_none_or(|prev| {
            current_page == prev.saturating_add(PAGE_SIZE as u64) || current_page == prev
        });
        self.last_page = Some(current_page);
        if !should_prefetch || self.cancel.is_cancelled() {
            return;
        }
        let known_total = self.cache.lock().unwrap().total;
        let Some(total) = known_total else {
            return;
        };
        for step in 1..=PREFETCH_PAGES {
            let next_page = current_page.saturating_add((step * PAGE_SIZE) as u64);
            if next_page >= total {
                break;
            }
            let already_tracked = {
                let guard = self.cache.lock().unwrap();
                guard.pages.contains_key(&next_page) || guard.in_flight.contains_key(&next_page)
            };
            if already_tracked {
                continue;
            }
            let url = self.url.clone();
            let cancel = self.cancel.clone();
            let client = self.client.clone();
            let cache = self.cache.clone();
            let deadline = self.open_deadline;
            tauri::async_runtime::spawn(async move {
                let _ = load_or_wait_page(url, cancel, client, cache, next_page, deadline).await;
            });
        }
    }

    fn read(&mut self, start: u64, output: &mut [u8]) -> Option<()> {
        if self.cancel.is_cancelled()
            || self.open_deadline.is_some_and(|at| Instant::now() >= at)
        {
            return None;
        }
        let count = output.len();
        if count == 0 {
            return Some(());
        }
        let end = start.checked_add(count as u64)?;
        if self.cache.lock().unwrap().total.is_some_and(|total| end > total) {
            return None;
        }
        let mut filled = 0usize;
        while filled < count {
            let pos = start + filled as u64;
            let page_start = (pos / PAGE_SIZE as u64) * PAGE_SIZE as u64;
            let page_offset = usize::try_from(pos - page_start).ok()?;
            let page = {
                let mut guard = self.cache.lock().unwrap();
                guard.touch_get(page_start)
            };
            let page = match page {
                Some(hit) => hit,
                None => tauri::async_runtime::block_on(load_or_wait_page(
                    self.url.clone(),
                    self.cancel.clone(),
                    self.client.clone(),
                    self.cache.clone(),
                    page_start,
                    self.open_deadline,
                ))?,
            };
            if self.cache.lock().unwrap().total.is_some_and(|total| end > total) {
                return None;
            }
            let available = page.len().checked_sub(page_offset)?;
            if available == 0 {
                return None;
            }
            let take = available.min(count - filled);
            output[filled..filled + take].copy_from_slice(&page[page_offset..page_offset + take]);
            filled += take;
            self.maybe_prefetch(page_start);
        }
        Some(())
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
            DiscImage::Remote(url) => Reader::Remote(RangeReader::new(
                url,
                source.cancel.clone(),
                client,
                Some(Instant::now() + OPEN_DEADLINE),
            )),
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
            let reader_ptr = disc.reader.get().cast();
            if (disc.library.open)(handle, reader_ptr, read_blocks) != 1 || disc.cancel.is_cancelled() {
                return None;
            }
            // libbluray's relevant-title scan chooses the main playlist, including multi-clip titles.
            if (disc.library.titles)(handle, 3, 0) == 0 || disc.cancel.is_cancelled() {
                return None;
            }
            let title = (disc.library.main_title)(handle).max(0) as u32;
            if (disc.library.select)(handle, title) != 1 || disc.cancel.is_cancelled() {
                return None;
            }
            disc.size = i64::try_from((disc.library.size)(handle)).ok()?;
        }
        if disc.size <= 0 {
            return None;
        }
        if let Reader::Remote(range) = disc.reader.get_mut() {
            range.finish_open();
        }
        Some(disc)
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
    use super::{returned_range, RangeReader, PAGE_SIZE};
    use axum::{
        body::Bytes,
        http::{HeaderMap, StatusCode},
        response::IntoResponse,
        routing::get,
        Router,
    };
    use reqwest::Client;
    use std::{
        collections::HashMap,
        sync::{Arc, Mutex},
        time::{Duration, Instant},
    };
    use tokio_util::sync::CancellationToken;

    #[test]
    fn disc_requires_a_bounded_concrete_byte_range() {
        assert_eq!(returned_range("bytes 2048-4095/4096"), Some((2048, 4095, 4096)));
        assert_eq!(returned_range("bytes 2048-4096/4096"), None);
        assert_eq!(returned_range("bytes 2048-4095/*"), None);
        assert_eq!(returned_range("bytes 4095-2048/4096"), None);
    }

    async fn spawn_range_server(
        size: usize,
        delay: Duration,
    ) -> (String, Arc<Mutex<HashMap<u64, usize>>>, tokio::task::JoinHandle<()>) {
        let payload: Bytes = (0..size).map(|idx| (idx % 251) as u8).collect::<Vec<u8>>().into();
        let hits = Arc::new(Mutex::new(HashMap::new()));
        let hits_ref = hits.clone();
        let app = Router::new().route(
            "/disc.iso",
            get(move |headers: HeaderMap| {
                let payload = payload.clone();
                let hits_ref = hits_ref.clone();
                async move {
                    if !delay.is_zero() {
                        tokio::time::sleep(delay).await;
                    }
                    let Some((start, end)) = headers
                        .get("range")
                        .and_then(|value| value.to_str().ok())
                        .and_then(|value| value.strip_prefix("bytes="))
                        .and_then(|value| value.split_once('-'))
                        .and_then(|(s, e)| Some((s.parse::<usize>().ok()?, e.parse::<usize>().ok()?)))
                    else {
                        return StatusCode::RANGE_NOT_SATISFIABLE.into_response();
                    };
                    if start >= payload.len() {
                        return (
                            StatusCode::RANGE_NOT_SATISFIABLE,
                            [("content-range", format!("bytes */{}", payload.len()))],
                        )
                            .into_response();
                    }
                    let end = end.min(payload.len() - 1);
                    if start > end || end - start >= 1024 * 1024 {
                        return StatusCode::RANGE_NOT_SATISFIABLE.into_response();
                    }
                    *hits_ref.lock().unwrap().entry(start as u64).or_insert(0) += 1;
                    (
                        StatusCode::PARTIAL_CONTENT,
                        [("content-range", format!("bytes {start}-{end}/{}", payload.len()))],
                        payload.slice(start..=end),
                    )
                        .into_response()
                }
            }),
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/disc.iso", listener.local_addr().unwrap());
        let handle = tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });
        (url, hits, handle)
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn range_reader_caches_pages_and_prefetches_sequential_reads() {
        let total_size = PAGE_SIZE * 3 + 4096;
        let (url, hits, server) = spawn_range_server(total_size, Duration::ZERO).await;
        let cancel = CancellationToken::new();
        let client = Client::builder().no_proxy().build().unwrap();
        let mut reader = RangeReader::new(url, cancel, client, None);

        // Blocking reads happen from libmpv's OS thread outside Tokio workers.
        reader = std::thread::spawn(move || {
            let mut buf = vec![0u8; 4096];
            assert!(reader.read(0, &mut buf).is_some());
            assert_eq!(buf[0], 0);
            assert!(reader.read((PAGE_SIZE - 1024) as u64, &mut buf).is_some());
            assert_eq!(buf[0], ((PAGE_SIZE - 1024) % 251) as u8);
            // Re-reading page 0 must hit the multi-page LRU cache instead of re-fetching.
            assert!(reader.read(2048, &mut buf).is_some());
            assert_eq!(buf[0], (2048 % 251) as u8);
            reader
        })
        .join()
        .unwrap();

        tokio::time::sleep(Duration::from_millis(80)).await;
        let counts = hits.lock().unwrap().clone();
        assert_eq!(counts.get(&0).copied(), Some(1));
        assert!(counts.contains_key(&(PAGE_SIZE as u64)));
        drop(reader);
        server.abort();
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn range_reader_cancels_slow_nas_stream_and_honors_open_deadline() {
        let (url, _, server) = spawn_range_server(PAGE_SIZE * 2, Duration::from_secs(5)).await;
        let cancel = CancellationToken::new();
        let cancel_trigger = cancel.clone();
        let client = Client::builder().no_proxy().build().unwrap();

        let started = Instant::now();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(50)).await;
            cancel_trigger.cancel();
        });
        let reader = RangeReader::new(url.clone(), cancel, client.clone(), None);
        let cancelled_res = std::thread::spawn(move || {
            let mut r = reader;
            let mut buf = [0u8; 2048];
            r.read(0, &mut buf)
        })
        .join()
        .unwrap();
        assert!(cancelled_res.is_none());
        assert!(started.elapsed() < Duration::from_secs(1));

        let started_deadline = Instant::now();
        let deadline_reader = RangeReader::new(
            url,
            CancellationToken::new(),
            client,
            Some(Instant::now() + Duration::from_millis(80)),
        );
        let timed_out = std::thread::spawn(move || {
            let mut r = deadline_reader;
            let mut buf = [0u8; 2048];
            r.read(0, &mut buf)
        })
        .join()
        .unwrap();
        assert!(timed_out.is_none());
        assert!(started_deadline.elapsed() < Duration::from_secs(1));
        server.abort();
    }
}
