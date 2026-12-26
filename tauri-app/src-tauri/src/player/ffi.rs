// libmpv C ABI and ownership adapted from FengZeng/soia baec808 mpv/{ffi,handle}.rs.
// GPL-3.0-only. No soia_utils, private protocol callback, or authentication service.
use crate::settings::AppError;
use libloading::Library;
use std::{
    ffi::{c_char, c_int, c_void, CStr, CString},
    path::Path,
};
#[repr(C)]
pub struct Event {
    pub id: c_int,
    pub error: c_int,
    pub userdata: u64,
    pub data: *mut c_void,
}
pub const ERROR_LOADING_FAILED: i32 = -13;
pub const ERROR_UNKNOWN_FORMAT: i32 = -17;
pub(super) fn is_iso_fallback_error(error: i32) -> bool {
    matches!(error, ERROR_LOADING_FAILED | ERROR_UNKNOWN_FORMAT)
}
pub(super) const EVENT_LOG_MESSAGE: i32 = 2;
pub(super) const EVENT_COMMAND_REPLY: i32 = 5;
pub(super) const EVENT_START_FILE: i32 = 6;
pub(super) const EVENT_END_FILE: i32 = 7;
pub(super) const EVENT_FILE_LOADED: i32 = 8;
pub(super) const EVENT_PLAYBACK_RESTART: i32 = 21;
pub(super) const EVENT_PROPERTY_CHANGE: i32 = 22;
pub(super) const EVENT_QUEUE_OVERFLOW: i32 = 24;

#[repr(C)]
struct LogMessage {
    prefix: *const c_char,
    level: *const c_char,
    text: *const c_char,
    log_level: c_int,
}

#[repr(C)]
struct StartFile {
    playlist_entry_id: i64,
}

#[repr(C)]
pub struct EndFile {
    pub reason: c_int,
    pub error: c_int,
    pub playlist_entry_id: i64,
    pub playlist_insert_id: i64,
    pub playlist_insert_num_entries: c_int,
}
#[repr(C)]
union Value {
    string: *mut c_char,
    flag: c_int,
    int64: i64,
    double: f64,
    list: *mut NodeList,
}
#[repr(C)]
struct Node {
    value: Value,
    format: c_int,
}
#[repr(C)]
struct NodeList {
    num: c_int,
    values: *mut Node,
    keys: *mut *mut c_char,
}
#[repr(C)]
struct ByteArray { data: *mut c_void, size: usize }
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct RawScreenshot {
    pub width: u32,
    pub height: u32,
    pub rgb: Vec<u8>,
}
type Create = unsafe extern "C" fn() -> *mut c_void;
type Init = unsafe extern "C" fn(*mut c_void) -> c_int;
type Set = unsafe extern "C" fn(*mut c_void, *const c_char, *const c_char) -> c_int;
type Command = unsafe extern "C" fn(*mut c_void, *const *const c_char) -> c_int;
type CommandRet = unsafe extern "C" fn(*mut c_void, *const *const c_char, *mut Node) -> c_int;
type CommandAsync = unsafe extern "C" fn(*mut c_void, u64, *const *const c_char) -> c_int;
type AbortAsync = unsafe extern "C" fn(*mut c_void, u64);
type Get = unsafe extern "C" fn(*mut c_void, *const c_char, c_int, *mut c_void) -> c_int;
type GetString = unsafe extern "C" fn(*mut c_void, *const c_char) -> *mut c_char;
type Wait = unsafe extern "C" fn(*mut c_void, f64) -> *mut Event;
type Destroy = unsafe extern "C" fn(*mut c_void);
type Free = unsafe extern "C" fn(*mut c_void);
type FreeNode = unsafe extern "C" fn(*mut Node);
pub struct Mpv {
    ctx: *mut c_void,
    set: Set,
    command: Command,
    command_async: CommandAsync,
    abort_async: AbortAsync,
    get: Get,
    get_string: GetString,
    wait: Wait,
    destroy: Destroy,
    free: Free,
    free_node: FreeNode,
    _library: Library,
    playback_events: PlaybackEvents,
    last_log_error: Option<&'static str>,
    iso_fallback: Option<(i64, String)>,
    #[cfg(any(target_os = "linux", target_os = "windows"))]
    renderer: Option<super::soia::Renderer>,
    #[cfg(target_os = "linux")]
    software: Option<super::software_linux::Renderer>,
    disc: Option<Box<super::disc::DiscProtocol>>,
    runtime: std::path::PathBuf,
}
#[derive(Default)]
struct PlaybackEvents {
    entries: Vec<std::ops::Range<i64>>,
    started: bool,
}

impl PlaybackEvents {
    fn replace(&mut self, entry: i64) {
        self.entries.clear();
        self.entries.push(entry..entry + 1);
        self.started = false;
    }

    fn owns(&self, entry: i64) -> bool {
        self.entries.iter().any(|range| range.contains(&entry))
    }

    fn accept(&mut self, event: &Event) -> bool {
        // START and END carry entry IDs. FILE_LOADED and PLAYBACK_RESTART are
        // ordered after START and have no entry ID of their own.
        match event.id {
            EVENT_START_FILE => {
                self.started = unsafe { event.data.cast::<StartFile>().as_ref() }
                    .is_some_and(|start| self.owns(start.playlist_entry_id));
                self.started
            }
            EVENT_END_FILE => {
                let Some(end) = (unsafe { event.data.cast::<EndFile>().as_ref() }) else {
                    return false;
                };
                if !self.owns(end.playlist_entry_id) {
                    return false;
                }
                if end.playlist_insert_num_entries > 0 {
                    let first = end.playlist_insert_id;
                    self.entries.push(first..first + i64::from(end.playlist_insert_num_entries));
                    self.started = false;
                }
                true
            }
            EVENT_FILE_LOADED | EVENT_PLAYBACK_RESTART => self.started,
            _ => true,
        }
    }
}

fn error() -> AppError {
    AppError::new(
        "MPV_ERROR",
        "libmpv could not execute the playback operation",
        true,
    )
}
fn c(value: &str) -> Result<CString, AppError> {
    CString::new(value).map_err(|_| AppError::new("MPV_INPUT", "Invalid player input", false))
}
#[cfg(target_os = "macos")]
pub(super) const RUNTIME_LIBRARY: &str = "libmpv.dylib";
#[cfg(target_os = "windows")]
pub(super) const RUNTIME_LIBRARY: &str = "libmpv-2.dll";
#[cfg(target_os = "linux")]
pub(super) const RUNTIME_LIBRARY: &str = "libmpv.so.2";

// Only called after MPV_RUNTIME. Keep paths and loader messages out of reports.
// A file present at inspection time does not prove its dependencies are loadable.
pub(super) fn runtime_failure_code(runtime: &Path, renderer: Option<&str>) -> &'static str {
    for (name, missing) in [(Some(RUNTIME_LIBRARY), "MPV_LIBRARY_MISSING"), (renderer, "MPV_RENDERER_MISSING")] {
        let Some(name) = name else { continue };
        match runtime.join(name).metadata() {
            Ok(meta) if meta.is_file() => {}
            Ok(_) => return missing,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return missing,
            Err(_) => return "MPV_RUNTIME_INACCESSIBLE",
        }
    }
    "MPV_RUNTIME_LOAD_FAILED"
}

fn load_library(runtime: &Path) -> Result<Library, AppError> {
    let unavailable = |_| {
        AppError::new(
            "MPV_RUNTIME",
            "Unable to load libmpv; prepare the platform runtime before playing",
            false,
        )
    };
    load_runtime_library(runtime.join(RUNTIME_LIBRARY)).map_err(unavailable)
}

pub(super) fn load_runtime_library(path: std::path::PathBuf) -> Result<Library, Box<dyn std::error::Error>> {
    #[cfg(target_os = "windows")]
    let result = unsafe {
        use libloading::os::windows::{
            Library as WindowsLibrary, LOAD_LIBRARY_SEARCH_DEFAULT_DIRS,
            LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR,
        };
        let path = std::path::absolute(path)?;
        WindowsLibrary::load_with_flags(
            path,
            LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_DEFAULT_DIRS,
        )
        .map(Library::from)
    };
    #[cfg(not(target_os = "windows"))]
    let result = unsafe { Library::new(path) };
    Ok(result?)
}

impl Mpv {
    pub fn new(runtime: &Path, host: Option<usize>) -> Result<Self, AppError> { Self::initialize(runtime, host, false, false) }
    pub(crate) fn audio(runtime:&Path)->Result<Self,AppError>{Self::initialize(runtime, None, true, false)}
    #[cfg(any(target_os = "linux", target_os = "windows"))]
    pub(super) fn soia(runtime: &Path, target: super::soia::Target) -> Result<Self, AppError> {
        if !runtime.join(RUNTIME_LIBRARY).is_file() || !runtime.join(super::soia::LIBRARY_NAME).is_file() {
            return Err(AppError::new("MPV_RUNTIME", "安装包缺少配套播放器运行库", false));
        }
        let mut mpv = Self::initialize(runtime, None, false, true)?;
        mpv.renderer = Some(unsafe { super::soia::Renderer::attach(runtime, mpv.ctx, target)? });
        Ok(mpv)
    }

    #[cfg(any(target_os = "linux", target_os = "windows"))]
    pub(super) fn update_renderer(&mut self) {
        if let Some(renderer) = &self.renderer { renderer.update(); }
        #[cfg(target_os = "linux")]
        if let Some(renderer) = &mut self.software { renderer.update(); }
    }

    #[cfg(any(target_os = "linux", target_os = "windows"))]
    pub(super) fn resize_renderer(&mut self, width: u32, height: u32) {
        if let Some(renderer) = &self.renderer { renderer.resize(width, height); }
        #[cfg(target_os = "linux")]
        if let Some(renderer) = &mut self.software { renderer.resize(width, height); }
    }

    #[cfg(target_os = "linux")]
    pub(super) fn software(runtime: &Path, target: super::software_linux::Target) -> Result<Self, AppError> {
        let mut mpv = Self::initialize(runtime, None, false, true)?;
        mpv.set("vo", "libmpv")?;
        mpv.set("hwdec", "no")?;
        mpv.software = Some(super::software_linux::Renderer::new(&mpv._library, mpv.ctx, target)?);
        Ok(mpv)
    }

    fn initialize(runtime: &Path, host: Option<usize>, audio: bool, renderer_managed: bool) -> Result<Self, AppError> {
        unsafe {
            #[cfg(any(target_os = "macos", target_os = "linux"))]
            libc::setlocale(libc::LC_NUMERIC, c"C".as_ptr());
            let library = load_library(runtime)?;
            let create: Create = *library.get(b"mpv_create\0").map_err(|_| error())?;
            let init: Init = *library.get(b"mpv_initialize\0").map_err(|_| error())?;
            // Resolve all symbols before creating a handle so a missing symbol cannot leak it.
            let ctx = std::ptr::null_mut();
            let mut mpv = Self {
                ctx,
                set: *library
                    .get(b"mpv_set_property_string\0")
                    .map_err(|_| error())?,
                command: *library.get(b"mpv_command\0").map_err(|_| error())?,
                command_async: *library.get(b"mpv_command_async\0").map_err(|_| error())?,
                abort_async: *library.get(b"mpv_abort_async_command\0").map_err(|_| error())?,
                get: *library.get(b"mpv_get_property\0").map_err(|_| error())?,
                get_string: *library
                    .get(b"mpv_get_property_string\0")
                    .map_err(|_| error())?,
                wait: *library.get(b"mpv_wait_event\0").map_err(|_| error())?,
                destroy: *library
                    .get(b"mpv_terminate_destroy\0")
                    .map_err(|_| error())?,
                free: *library.get(b"mpv_free\0").map_err(|_| error())?,
                free_node: *library
                    .get(b"mpv_free_node_contents\0")
                    .map_err(|_| error())?,
                _library: library,
                playback_events: PlaybackEvents::default(),
                last_log_error: None,
                iso_fallback: None,
                #[cfg(any(target_os = "linux", target_os = "windows"))]
                renderer: None,
                #[cfg(target_os = "linux")]
                software: None,
                disc: None,
                runtime: runtime.to_owned(),
            };
            mpv.ctx = create();
            if mpv.ctx.is_null() {
                return Err(error());
            }
            let ctx = mpv.ctx;
            let set_option: Set = *mpv
                ._library
                .get(b"mpv_set_option_string\0")
                .map_err(|_| error())?;
            let mut options = vec![
                ("config", "no".to_string()),
                ("load-scripts", "no".into()),
                ("osc", "no".into()),
                ("input-default-bindings", "no".into()),
                ("input-media-keys", "no".into()),
                ("terminal", "no".into()),
                ("msg-level", "all=no".into()),
                ("idle", "yes".into()),
                ("keep-open", "yes".into()),
                ("pause", "yes".into()),
                ("volume", "70".into()),
                ("hwdec", "auto-safe".into()),
            ];
            if let Some(host) = host {
                options.extend([
                    ("wid", host.to_string()),
                    ("vo", "gpu-next".into()),
                    ("force-window", "yes".into()),
                ]);
            } else if !renderer_managed {
                options.push(("vo", "null".into()));
                if !audio { options.push(("ao", "null".into())); }
            }
            for (key, value) in options {
                if set_option(ctx, c(key)?.as_ptr(), c(&value)?.as_ptr()) < 0 {
                    return Err(error());
                }
            }
            if init(ctx) < 0 {
                return Err(error());
            }
            mpv.set("pause", "yes")?;
            Ok(mpv)
        }
    }
    pub(super) fn replace_file(&mut self, url: &str) -> Result<i64, AppError> {
        let url = c(url)?;
        let args = [c"loadfile".as_ptr(), url.as_ptr(), c"replace".as_ptr(), std::ptr::null()];
        let entry = unsafe {
            let command: CommandRet = *self._library.get(b"mpv_command_ret\0").map_err(|_| error())?;
            let mut result = Node { value: Value { int64: 0 }, format: 0 };
            if command(self.ctx, args.as_ptr(), &mut result) < 0 {
                return Err(error());
            }
            let entry = node_value(&result, 0).get("playlist_entry_id")
                .and_then(|id| id.as_i64());
            (self.free_node)(&mut result);
            entry
        };
        let entry = entry.or_else(|| self.json("playlist/0/id").and_then(|id| id.as_i64()))
            .ok_or_else(error)?;
        self.playback_events.replace(entry);
        self.last_log_error = None;
        Ok(entry)
    }

    pub(super) fn load_media(&mut self, url: &str, remote_disc: bool) -> Result<(), AppError> {
        use super::disc::DiscImage;

        self.iso_fallback = None;
        if let Some(disc) = &self.disc {
            disc.cancel();
        }
        if remote_disc {
            if let Ok(uri) = self.disc_uri(DiscImage::Remote(url.to_owned())) {
                return self.load_disc_with_fallback(&uri, url);
            }
            return self.replace_file(url).map(|_| ());
        }
        let path = Path::new(url);
        if path.is_absolute() && path.extension().is_some_and(|extension| extension.eq_ignore_ascii_case("iso")) {
            let disc = if self.string("options/bluray-device").is_some() {
                // Pass the device per entry so it cannot leak to the next item.
                Some(format!("bd://longest/{url}"))
            } else {
                self.disc_uri(DiscImage::Local(path.to_owned())).ok()
            };
            if let Some(disc) = disc {
                return self.load_disc_with_fallback(&disc, url);
            }
        }
        self.replace_file(url).map(|_| ())
    }

    fn load_disc_with_fallback(&mut self, disc: &str, fallback: &str) -> Result<(), AppError> {
        let entry = self.replace_file(disc)?;
        self.iso_fallback = Some((entry, fallback.to_owned()));
        Ok(())
    }

    fn disc_uri(&mut self, image: super::disc::DiscImage) -> Result<String, AppError> {
        if self.disc.is_none() {
            self.disc = Some(super::disc::DiscProtocol::register(&self._library, self.ctx, &self.runtime)?);
        }
        Ok(self.disc.as_ref().unwrap().replace(image))
    }

    pub(super) fn retry_non_bluray_iso(&mut self, entry: i64) -> Result<bool, AppError> {
        if !self.iso_fallback.as_ref().is_some_and(|(id, _)| *id == entry) {
            return Ok(false);
        }
        let Some((_, path)) = self.iso_fallback.take() else {
            return Ok(false);
        };
        if let Some(disc) = &self.disc {
            disc.cancel();
        }
        self.replace_file(&path)?;
        Ok(true)
    }

    /// Independent software-only client; never changes the playback client or global locale.
    pub fn thumbnail(runtime: &Path) -> Result<Self, AppError> {
        Self::thumbnail_config(runtime, false)
    }
    /// Only for validated loopback gateway URLs in thumbnail::extract_remote.
    pub(super) fn thumbnail_gateway(runtime: &Path) -> Result<Self, AppError> {
        Self::thumbnail_config(runtime, true)
    }
    fn thumbnail_config(runtime: &Path, gateway: bool) -> Result<Self, AppError> {
        unsafe {
            let library = load_library(runtime)?;
            let create: Create = *library.get(b"mpv_create\0").map_err(|_| error())?;
            let init: Init = *library.get(b"mpv_initialize\0").map_err(|_| error())?;
            // Resolve all symbols before creating a handle so a missing symbol cannot leak it.
            let ctx = std::ptr::null_mut();
            let mut mpv = Self {
                ctx,
                set: *library
                    .get(b"mpv_set_property_string\0")
                    .map_err(|_| error())?,
                command: *library.get(b"mpv_command\0").map_err(|_| error())?,
                command_async: *library.get(b"mpv_command_async\0").map_err(|_| error())?,
                abort_async: *library.get(b"mpv_abort_async_command\0").map_err(|_| error())?,
                get: *library.get(b"mpv_get_property\0").map_err(|_| error())?,
                get_string: *library
                    .get(b"mpv_get_property_string\0")
                    .map_err(|_| error())?,
                wait: *library.get(b"mpv_wait_event\0").map_err(|_| error())?,
                destroy: *library
                    .get(b"mpv_terminate_destroy\0")
                    .map_err(|_| error())?,
                free: *library.get(b"mpv_free\0").map_err(|_| error())?,
                free_node: *library
                    .get(b"mpv_free_node_contents\0")
                    .map_err(|_| error())?,
                _library: library,
                playback_events: PlaybackEvents::default(),
                last_log_error: None,
                iso_fallback: None,
                #[cfg(any(target_os = "linux", target_os = "windows"))]
                renderer: None,
                #[cfg(target_os = "linux")]
                software: None,
                disc: None,
                runtime: runtime.to_owned(),
            };
            mpv.ctx = create();
            if mpv.ctx.is_null() {
                return Err(error());
            }
            let ctx = mpv.ctx;
            let set_option: Set = *mpv
                ._library
                .get(b"mpv_set_option_string\0")
                .map_err(|_| error())?;
            let options = [
                ("config", "no"),
                ("load-scripts", "no"),
                ("osc", "no"),
                ("input-default-bindings", "no"),
                ("input-media-keys", "no"),
                ("terminal", "no"),
                ("msg-level", "all=no"),
                ("idle", "yes"),
                ("keep-open", "yes"),
                ("pause", "yes"),
                ("vo", "null"),
                ("ao", "null"),
                ("audio", "no"),
                ("sid", "no"),
                ("sub-auto", "no"),
                ("audio-file-auto", "no"),
                ("autoload-files", "no"),
                ("hwdec", "no"),
                ("force-window", "no"),
                ("screenshot-sw", "yes"),
                ("screenshot-high-bit-depth", "no"),
                ("screenshot-png-compression", "7"),
                ("vf", "lavfi=[scale=320:320:force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1]"),
                ("access-references", "no"),
                ("network-timeout", "8"),
                ("demuxer-lavf-o", if gateway { "protocol_whitelist=%8%http,tcp" } else { "protocol_whitelist=file" }),
            ];
            for (key, value) in options {
                if set_option(ctx, c(key)?.as_ptr(), c(&value)?.as_ptr()) < 0 {
                    return Err(AppError::new(
                        "THUMBNAIL_OPTION",
                        format!("Unsupported thumbnail option: {key}"),
                        false,
                    ));
                }
            }
            if init(ctx) < 0 {
                return Err(error());
            }
            mpv.set("pause", "yes")?;
            Ok(mpv)
        }
    }
    pub fn set(&mut self, key: &str, value: &str) -> Result<(), AppError> {
        let status = unsafe { (self.set)(self.ctx, c(key)?.as_ptr(), c(value)?.as_ptr()) };
        if status < 0 {
            Err(error())
        } else {
            Ok(())
        }
    }
    pub fn command(&mut self, args: &[&str]) -> Result<(), AppError> {
        let args = args.iter().map(|v| c(v)).collect::<Result<Vec<_>, _>>()?;
        let mut ptrs = args.iter().map(|v| v.as_ptr()).collect::<Vec<_>>();
        ptrs.push(std::ptr::null());
        if unsafe { (self.command)(self.ctx, ptrs.as_ptr()) } < 0 {
            Err(error())
        } else {
            Ok(())
        }
    }
    pub(super) fn command_async(&mut self, id: u64, args: &[&str]) -> Result<(), AppError> {
        let args = args.iter().map(|value| c(value)).collect::<Result<Vec<_>, _>>()?;
        let mut pointers: Vec<_> = args.iter().map(|value| value.as_ptr()).collect();
        pointers.push(std::ptr::null());
        if unsafe { (self.command_async)(self.ctx, id, pointers.as_ptr()) } < 0 {
            Err(error())
        } else {
            Ok(())
        }
    }

    pub(super) fn abort_async(&mut self, id: u64) {
        unsafe { (self.abort_async)(self.ctx, id) }
    }

    pub fn number(&self, key: &str) -> Option<f64> {
        let mut value: f64 = 0.0;
        let key = c(key).ok()?;
        if unsafe { (self.get)(self.ctx, key.as_ptr(), 5, (&mut value as *mut f64).cast()) } >= 0
            && value.is_finite()
        {
            Some(value)
        } else {
            None
        }
    }
    pub fn flag(&self, key: &str) -> Option<bool> {
        let mut value = 0;
        let key = c(key).ok()?;
        if unsafe { (self.get)(self.ctx, key.as_ptr(), 3, (&mut value as *mut c_int).cast()) } >= 0
        {
            Some(value != 0)
        } else {
            None
        }
    }
    pub fn string(&self, key: &str) -> Option<String> {
        unsafe {
            let value = (self.get_string)(self.ctx, c(key).ok()?.as_ptr());
            if value.is_null() {
                return None;
            }
            let result = CStr::from_ptr(value).to_string_lossy().into_owned();
            (self.free)(value.cast());
            Some(result)
        }
    }
    pub fn json(&self, key: &str) -> Option<serde_json::Value> {
        unsafe {
            let mut node = Node {
                value: Value { int64: 0 },
                format: 0,
            };
            if (self.get)(
                self.ctx,
                c(key).ok()?.as_ptr(),
                6,
                (&mut node as *mut Node).cast(),
            ) < 0
            {
                return None;
            }
            let value = node_value(&node, 0);
            (self.free_node)(&mut node);
            Some(value)
        }
    }
    pub(super) fn observe_changes(&self, key: &str, observer: u64) -> bool {
        type Observe = unsafe extern "C" fn(*mut c_void, u64, *const c_char, c_int) -> c_int;
        let Ok(key) = c(key) else { return false };
        unsafe {
            let Ok(observe) = self._library.get::<Observe>(b"mpv_observe_property\0") else {
                return false;
            };
            // MPV_FORMAT_NONE supplies a change notification without copying the property.
            observe(self.ctx, observer, key.as_ptr(), 0) >= 0
        }
    }
    // The returned pointer is only valid until the next wait_event on this client.
    pub fn wait(&mut self, timeout: f64) -> *mut Event {
        unsafe { (self.wait)(self.ctx, timeout) }
    }
    pub(super) fn enable_error_log_classifier(&mut self) {
        type RequestLogMessages = unsafe extern "C" fn(*mut c_void, *const c_char) -> c_int;
        unsafe {
            if let Ok(req) = self._library.get::<RequestLogMessages>(b"mpv_request_log_messages\0") {
                let _ = req(self.ctx, c"error".as_ptr());
            }
        }
    }
    pub(super) fn take_last_error_class(&mut self) -> Option<&'static str> {
        self.last_log_error.take()
    }
    pub(super) fn wait_playback_event(&mut self, timeout: f64) -> *mut Event {
        let event = self.wait(timeout);
        if let Some(ev) = unsafe { event.as_ref() } {
            if ev.id == EVENT_LOG_MESSAGE {
                if let Some(msg) = unsafe { ev.data.cast::<LogMessage>().as_ref() } {
                    let prefix = if msg.prefix.is_null() {
                        ""
                    } else {
                        unsafe { CStr::from_ptr(msg.prefix) }.to_str().unwrap_or("")
                    };
                    let text = if msg.text.is_null() {
                        ""
                    } else {
                        unsafe { CStr::from_ptr(msg.text) }.to_str().unwrap_or("")
                    };
                    if let Some(class) = classify_mpv_log_error(prefix, text) {
                        // Prefer specific HTTP codes over generic open/format errors.
                        if self.last_log_error.is_none() || class.starts_with("http_") {
                            self.last_log_error = Some(class);
                        }
                    }
                }
                return std::ptr::null_mut();
            }
            if ev.id == EVENT_START_FILE {
                self.last_log_error = None;
            }
            if self.playback_events.accept(ev) {
                return event;
            }
        }
        std::ptr::null_mut()
    }

    #[cfg(test)]
    pub(crate) fn audio_spectrum(&self)->Option<Vec<u8>>{self.audio_analysis().map(|frame|frame.0)}
    /// Bounded in-memory FFT/RMS sample of the private 3x1024 live video branch.
    pub(crate) fn audio_analysis(&self) -> Option<(Vec<u8>,Option<f64>)> {
        unsafe {
            let command: CommandRet = *self._library.get(b"mpv_command_ret\0").ok()?;
            let args = [c"screenshot-raw".as_ptr(), c"video".as_ptr(), c"rgba".as_ptr(), std::ptr::null()];
            let mut result = Node { value: Value { int64: 0 }, format: 0 };
            let code = command(self.ctx, args.as_ptr(), &mut result);
            if code < 0 { #[cfg(test)] eprintln!("spectrum capture error code {code}"); return None }
            let pixels = spectrum_node(&result);
            #[cfg(test)] if pixels.is_none() { eprintln!("spectrum frame shape {:?}", node_value(&result, 0)); }
            (self.free_node)(&mut result);
            pixels
        }
    }
    /// In-memory RGB frame capture without requiring an FFmpeg image encoder.
    pub(crate) fn screenshot_raw(&self) -> Option<RawScreenshot> {
        self.screenshot_raw_max_side(THUMBNAIL_MAX_SIDE)
    }

    pub(crate) fn screenshot_raw_max_side(&self, max_side: usize) -> Option<RawScreenshot> {
        let max_side = max_side.clamp(1, RAW_SCREENSHOT_MAX_SIDE);
        unsafe {
            let command: CommandRet = *self._library.get(b"mpv_command_ret\0").ok()?;
            let args = [c"screenshot-raw".as_ptr(), c"video".as_ptr(), std::ptr::null()];
            let mut result = Node { value: Value { int64: 0 }, format: 0 };
            let code = command(self.ctx, args.as_ptr(), &mut result);
            let frame = if code >= 0 {
                raw_screenshot_node(&result, max_side)
            } else {
                None
            };
            (self.free_node)(&mut result);
            frame
        }
    }
}

const THUMBNAIL_MAX_SIDE: usize = 320;
const RAW_SCREENSHOT_MAX_SIDE: usize = 8192;
const RAW_SCREENSHOT_MAX_STRIDE: usize = 65536;
const RAW_SCREENSHOT_MAX_BYTES: usize = 140 * 1024 * 1024;

unsafe fn raw_screenshot_node(node: &Node, max_side: usize) -> Option<RawScreenshot> {
    let int = |key| {
        let value = map_field(node, key)?;
        (value.format == 4).then(|| value.value.int64)
    };
    let width = usize::try_from(int("w")?).ok()?;
    let height = usize::try_from(int("h")?).ok()?;
    if !(1..=RAW_SCREENSHOT_MAX_SIDE).contains(&width)
        || !(1..=RAW_SCREENSHOT_MAX_SIDE).contains(&height)
    {
        return None;
    }
    let stride = usize::try_from(int("stride")?).ok()?;
    let min_stride = width.checked_mul(4)?;
    if stride < min_stride || stride > RAW_SCREENSHOT_MAX_STRIDE {
        return None;
    }
    let format_node = map_field(node, "format")?;
    if format_node.format != 1 || format_node.value.string.is_null() {
        return None;
    }
    let bgr_order = match CStr::from_ptr(format_node.value.string).to_bytes() {
        b"bgr0" | b"bgra" => true,
        b"rgba" => false,
        _ => return None,
    };
    let data_node = map_field(node, "data")?;
    if data_node.format != 9 || data_node.value.list.is_null() {
        return None;
    }
    let bytes = &*(data_node.value.list as *const ByteArray);
    let required = stride.checked_mul(height)?;
    if bytes.data.is_null() || bytes.size < required || bytes.size > RAW_SCREENSHOT_MAX_BYTES {
        return None;
    }
    let data = std::slice::from_raw_parts(bytes.data as *const u8, bytes.size);

    let (out_w, out_h) = if width <= max_side && height <= max_side {
        (width, height)
    } else if width >= height {
        let scaled_h = ((height as u64 * max_side as u64 + width as u64 / 2)
            / width as u64)
            .clamp(1, max_side as u64) as usize;
        (max_side, scaled_h)
    } else {
        let scaled_w = ((width as u64 * max_side as u64 + height as u64 / 2)
            / height as u64)
            .clamp(1, max_side as u64) as usize;
        (scaled_w, max_side)
    };

    let mut rgb = Vec::with_capacity(out_w * out_h * 3);
    let push_pixel = |rgb: &mut Vec<u8>, offset: usize| {
        if bgr_order {
            rgb.extend_from_slice(&[data[offset + 2], data[offset + 1], data[offset]]);
        } else {
            rgb.extend_from_slice(&[data[offset], data[offset + 1], data[offset + 2]]);
        }
    };
    if out_w == width && out_h == height {
        for y in 0..height {
            let row_offset = y * stride;
            for x in 0..width {
                push_pixel(&mut rgb, row_offset + x * 4);
            }
        }
    } else {
        for oy in 0..out_h {
            let sy = if out_h <= 1 {
                0
            } else {
                (oy as u64 * (height as u64 - 1)) / (out_h as u64 - 1)
            } as usize;
            let row_offset = sy * stride;
            for ox in 0..out_w {
                let sx = if out_w <= 1 {
                    0
                } else {
                    (ox as u64 * (width as u64 - 1)) / (out_w as u64 - 1)
                } as usize;
                push_pixel(&mut rgb, row_offset + sx * 4);
            }
        }
    }
    Some(RawScreenshot {
        width: out_w as u32,
        height: out_h as u32,
        rgb,
    })
}

unsafe fn map_field<'a>(node: &'a Node, key: &str) -> Option<&'a Node> {
    if node.format != 8 || node.value.list.is_null() { return None }
    let list = &*node.value.list;
    if !(0..=32).contains(&list.num) || list.values.is_null() || list.keys.is_null() { return None }
    for index in 0..list.num as usize {
        let name = *list.keys.add(index);
        if !name.is_null() && CStr::from_ptr(name).to_bytes() == key.as_bytes() { return Some(&*list.values.add(index)) }
    }
    None
}
unsafe fn spectrum_node(node: &Node) -> Option<(Vec<u8>,Option<f64>)> {
    let int = |key| { let value = map_field(node, key)?; (value.format == 4).then(||value.value.int64) };
    let height=usize::try_from(int("h")?).ok()?;
    let width=usize::try_from(int("w")?).ok()?;
    if ![2,3].contains(&width) || ![128,1024].contains(&height) || (width==3&&height!=1024) { return None }
    let stride = usize::try_from(int("stride")?).ok()?;
    if !(width*4..=4096).contains(&stride) { return None }
    let format = map_field(node, "format")?;
    if format.format != 1 || format.value.string.is_null() || CStr::from_ptr(format.value.string).to_bytes() != b"rgba" { return None }
    let value = map_field(node, "data")?;
    if value.format != 9 || value.value.list.is_null() { return None }
    let bytes = &*(value.value.list as *const ByteArray);
    if bytes.data.is_null() || bytes.size < stride.checked_mul(height)? || bytes.size > 524288 { return None }
    let data = std::slice::from_raw_parts(bytes.data as *const u8, bytes.size);
    // Linear frequency bins run bottom-to-top. Both columns are recent FFT frames.
    let rms=if width==3{
        (0..height).find_map(|row|{
            let offset=row*stride+8;
            let packed=u32::from(data[offset])|(u32::from(data[offset+1])<<8)|(u32::from(data[offset+2])<<16);
            (packed>0).then(||f64::from(packed-1)/16777214.0)
        })
    }else{None};
    Some(((0..height).map(|bin| {
        let row = (height-1-bin)*stride;
        data[row].max(data[row+4])
    }).collect(),rms))
}
#[cfg(test)]
mod audio_frame_tests{
    use super::*;
    fn parse(width:i64,height:i64,stride:i64,bytes:&mut[u8])->Option<(Vec<u8>,Option<f64>)>{
        let mut array=ByteArray{data:bytes.as_mut_ptr().cast(),size:bytes.len()};
        let mut values=[Node{format:4,value:Value{int64:width}},Node{format:4,value:Value{int64:height}},Node{format:4,value:Value{int64:stride}},Node{format:1,value:Value{string:c"rgba".as_ptr().cast_mut()}},Node{format:9,value:Value{list:(&mut array as *mut ByteArray).cast()}}];
        let mut keys=[c"w".as_ptr().cast_mut(),c"h".as_ptr().cast_mut(),c"stride".as_ptr().cast_mut(),c"format".as_ptr().cast_mut(),c"data".as_ptr().cast_mut()];
        let mut list=NodeList{num:5,values:values.as_mut_ptr(),keys:keys.as_mut_ptr()};
        unsafe{spectrum_node(&Node{format:8,value:Value{list:&mut list}})}
    }
    #[test]
    fn keeps_fft_order_and_decodes_bounded_same_frame_rms(){
        let mut bytes=vec![0;12*1024];bytes[1023*12]=200;
        let packed=(0.25*16777214.0)as u32+1;
        let offset=500*12+8;
        for channel in 0..3{bytes[offset+channel]=(packed>>(channel*8))as u8;}
        let(bins,rms)=parse(3,1024,12,&mut bytes).unwrap();
        assert_eq!(bins.len(),1024);assert_eq!(bins[0],200);assert!((rms.unwrap()-0.25).abs()<0.0000001);
        bytes[offset..offset+3].copy_from_slice(&[1,0,0]);assert_eq!(parse(3,1024,12,&mut bytes).unwrap().1,Some(0.0));
        assert!(parse(3,1024,12,&mut bytes[..12287]).is_none());
        assert!(parse(3,1024,8,&mut bytes).is_none());assert!(parse(3,128,12,&mut bytes).is_none());assert!(parse(4,1024,16,&mut bytes).is_none());
        assert_eq!(parse(2,128,8,&mut vec![0;1024]).unwrap().1,None);
    }
}
/// Maps libmpv/FFmpeg error log text to a fixed low-cardinality enum without retaining raw text.
pub(super) fn classify_mpv_log_error(prefix: &str, text: &str) -> Option<&'static str> {
    let p = prefix.to_ascii_lowercase();
    // libmpv's curl backend emits a standalone status. Do not search arbitrary
    // curl output (it may contain a URL or a filename) for diagnostic keywords.
    if p == "curl" {
        let line = text.trim().to_ascii_lowercase();
        return match line.strip_prefix("http error ")?.split_whitespace().next()? {
            "400" => Some("http_400"),
            "401" => Some("http_401"),
            "403" => Some("http_403"),
            "404" => Some("http_404"),
            "416" => Some("http_416"),
            "429" => Some("http_429"),
            "500" => Some("http_500"),
            "502" => Some("http_502"),
            "503" => Some("http_503"),
            "504" => Some("http_504"),
            _ => None,
        };
    }
    if !(p.contains("ffmpeg")
        || p.contains("stream")
        || p.contains("demux")
        || p.contains("lavf")
        || p.contains("cplayer")
        || p.contains("http")
        || p.contains("tls")
        || p.contains("hls"))
    {
        return None;
    }
    let t = text.to_ascii_lowercase();
    if t.contains("http error 401") || t.contains("server returned 401") {
        return Some("http_401");
    }
    if t.contains("http error 403") || t.contains("server returned 403") {
        return Some("http_403");
    }
    if t.contains("http error 404") || t.contains("server returned 404") {
        return Some("http_404");
    }
    if t.contains("http error 416") || t.contains("server returned 416") {
        return Some("http_416");
    }
    if t.contains("http error 429") || t.contains("server returned 429") {
        return Some("http_429");
    }
    if t.contains("http error 500") || t.contains("server returned 500") {
        return Some("http_500");
    }
    if t.contains("http error 502") || t.contains("server returned 502") {
        return Some("http_502");
    }
    if t.contains("http error 503") || t.contains("server returned 503") {
        return Some("http_503");
    }
    if t.contains("http error 504") || t.contains("server returned 504") {
        return Some("http_504");
    }
    if t.contains("server returned 5xx") {
        return Some("http_5xx");
    }
    if t.contains("server returned 4xx") {
        return Some("http_4xx");
    }
    if t.contains("tls") || t.contains("ssl") || t.contains("certificate") || t.contains("handshake") {
        return Some("tls_error");
    }
    if t.contains("failed to resolve hostname")
        || t.contains("name or service not known")
        || t.contains("temporary failure in name resolution")
    {
        return Some("dns_error");
    }
    if t.contains("connection refused") {
        return Some("connection_refused");
    }
    if t.contains("connection reset") || t.contains("broken pipe") {
        return Some("connection_reset");
    }
    if t.contains("timed out") || t.contains("timeout") {
        return Some("timeout");
    }
    if t.contains("moov atom not found") {
        return Some("moov_missing");
    }
    if t.contains("invalid data found") {
        return Some("invalid_data");
    }
    if t.contains("protocol not found") {
        return Some("protocol_not_found");
    }
    if t.contains("no such file or directory") {
        return Some("no_such_file");
    }
    if t.contains("permission denied") {
        return Some("permission_denied");
    }
    if t.contains("unexpected eof") || t.contains("end of file") {
        return Some("eof");
    }
    if t.contains("failed to recognize file format") || t.contains("could not recognize file format") {
        return Some("unrecognized_format");
    }
    if t.contains("failed to open") || t.contains("error opening") {
        return Some("open_failed");
    }
    None
}

#[cfg(test)]
mod raw_screenshot_tests {
    use super::*;

    fn parse_raw(
        width: i64,
        height: i64,
        stride: i64,
        format: &CStr,
        bytes: &mut [u8],
    ) -> Option<RawScreenshot> {
        let mut array = ByteArray {
            data: bytes.as_mut_ptr().cast(),
            size: bytes.len(),
        };
        let mut values = [
            Node { format: 4, value: Value { int64: width } },
            Node { format: 4, value: Value { int64: height } },
            Node { format: 4, value: Value { int64: stride } },
            Node { format: 1, value: Value { string: format.as_ptr().cast_mut() } },
            Node { format: 9, value: Value { list: (&mut array as *mut ByteArray).cast() } },
        ];
        let mut keys = [
            c"w".as_ptr().cast_mut(),
            c"h".as_ptr().cast_mut(),
            c"stride".as_ptr().cast_mut(),
            c"format".as_ptr().cast_mut(),
            c"data".as_ptr().cast_mut(),
        ];
        let mut list = NodeList {
            num: 5,
            values: values.as_mut_ptr(),
            keys: keys.as_mut_ptr(),
        };
        unsafe {
            raw_screenshot_node(
                &Node {
                    format: 8,
                    value: Value { list: &mut list },
                },
                THUMBNAIL_MAX_SIDE,
            )
        }
    }

    #[test]
    fn converts_bgr0_bgra_and_rgba_with_stride_padding() {
        // 2x2 with stride=12 (4 bytes padding per row)
        let mut bgr = vec![
            10, 20, 30, 0,   40, 50, 60, 255,  0xaa, 0xbb, 0xcc, 0xdd,
            70, 80, 90, 0,  100, 110, 120, 128, 0x11, 0x22, 0x33, 0x44,
        ];
        for fmt in [c"bgr0", c"bgra"] {
            let shot = parse_raw(2, 2, 12, fmt, &mut bgr).unwrap();
            assert_eq!(shot.width, 2);
            assert_eq!(shot.height, 2);
            assert_eq!(shot.rgb, vec![30, 20, 10, 60, 50, 40, 90, 80, 70, 120, 110, 100]);
        }

        let mut rgba = vec![
            10, 20, 30, 255,  40, 50, 60, 255,  0xff, 0xff, 0xff, 0xff,
            70, 80, 90, 255, 100, 110, 120, 255, 0x00, 0x00, 0x00, 0x00,
        ];
        let shot = parse_raw(2, 2, 12, c"rgba", &mut rgba).unwrap();
        assert_eq!(shot.rgb, vec![10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120]);
    }

    #[test]
    fn downscales_oversized_raw_frame_preserving_aspect_ratio() {
        let mut bgr = vec![0u8; 640 * 360 * 4];
        // Mark pixel (0, 0) as red (BGR0 = [0, 0, 255, 0]) and last pixel as blue ([255, 0, 0, 0])
        bgr[2] = 255;
        let last = (359 * 640 + 639) * 4;
        bgr[last] = 255;

        let shot = parse_raw(640, 360, 640 * 4, c"bgr0", &mut bgr).unwrap();
        assert_eq!((shot.width, shot.height), (320, 180));
        assert_eq!(shot.rgb.len(), 320 * 180 * 3);
        assert_eq!(&shot.rgb[0..3], &[255, 0, 0]);
        assert_eq!(&shot.rgb[shot.rgb.len() - 3..], &[0, 0, 255]);
    }

    #[test]
    fn iso_fallback_matches_loading_failed_and_unknown_format() {
        assert!(is_iso_fallback_error(ERROR_LOADING_FAILED));
        assert!(is_iso_fallback_error(ERROR_UNKNOWN_FORMAT));
        assert!(!is_iso_fallback_error(0));
        assert!(!is_iso_fallback_error(-1));
    }

    #[test]
    fn distinguishes_missing_runtime_components_from_loader_failure() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        assert_eq!(runtime_failure_code(root, None), "MPV_LIBRARY_MISSING");
        std::fs::write(root.join(RUNTIME_LIBRARY), b"fixture").unwrap();
        assert_eq!(runtime_failure_code(root, None), "MPV_RUNTIME_LOAD_FAILED");
        assert_eq!(runtime_failure_code(root, Some("renderer")), "MPV_RENDERER_MISSING");
        std::fs::write(root.join("renderer"), b"fixture").unwrap();
        assert_eq!(runtime_failure_code(root, Some("renderer")), "MPV_RUNTIME_LOAD_FAILED");
    }

    #[test]
    fn classifies_mpv_ffmpeg_errors_without_retaining_raw_text() {
        assert_eq!(classify_mpv_log_error("curl", "HTTP error 403\n"), Some("http_403"));
        assert_eq!(classify_mpv_log_error("curl", "HTTP error 416"), Some("http_416"));
        assert_eq!(classify_mpv_log_error("curl", "HTTP error 4030"), None);
        assert_eq!(classify_mpv_log_error("curl", "Failed to open https://invalid.test/tls"), None);
        assert_eq!(classify_mpv_log_error("ffmpeg", "HTTP error 403 Forbidden https://secret.invalid/a?tok=1"), Some("http_403"));
        assert_eq!(classify_mpv_log_error("ffmpeg", "Server returned 404 Not Found"), Some("http_404"));
        assert_eq!(classify_mpv_log_error("stream", "Failed to resolve hostname secret.invalid"), Some("dns_error"));
        assert_eq!(classify_mpv_log_error("ffmpeg/demuxer", "moov atom not found"), Some("moov_missing"));
        assert_eq!(classify_mpv_log_error("ffmpeg", "Invalid data found when processing input"), Some("invalid_data"));
        assert_eq!(classify_mpv_log_error("cplayer", "Failed to recognize file format."), Some("unrecognized_format"));
        assert_eq!(classify_mpv_log_error("ffmpeg", "TLS fatal alert received"), Some("tls_error"));
        assert_eq!(classify_mpv_log_error("vo/gpu", "Failed to open shader"), None);
    }

    #[test]
    fn rejects_invalid_raw_screenshot_metadata_and_buffers() {
        let mut small = vec![0u8; 32];
        assert!(parse_raw(0, 2, 8, c"bgr0", &mut small).is_none());
        assert!(parse_raw(2, 0, 8, c"bgr0", &mut small).is_none());
        assert!(parse_raw(8193, 2, 8193 * 4, c"bgr0", &mut small).is_none());
        assert!(parse_raw(2, 2, 4, c"bgr0", &mut small).is_none());
        assert!(parse_raw(2, 2, 8, c"rgba64", &mut small).is_none());
        let mut truncated = vec![0u8; 15];
        assert!(parse_raw(2, 2, 8, c"bgr0", &mut truncated).is_none());
    }
}
impl Drop for Mpv {
    fn drop(&mut self) {
        if let Some(disc) = &self.disc {
            disc.cancel();
        }
        #[cfg(target_os = "linux")]
        drop(self.software.take());
        #[cfg(any(target_os = "linux", target_os = "windows"))]
        if self.renderer.as_ref().is_some_and(|renderer| renderer.uses_context) {
            drop(self.renderer.take());
        }
        if !self.ctx.is_null() { unsafe { (self.destroy)(self.ctx) } }
        #[cfg(any(target_os = "linux", target_os = "windows"))]
        drop(self.renderer.take());
    }
}
unsafe fn node_value(node: &Node, depth: usize) -> serde_json::Value {
    if depth > 8 {
        return serde_json::Value::Null;
    }
    match node.format {
        1 => {
            if node.value.string.is_null() {
                serde_json::Value::Null
            } else {
                CStr::from_ptr(node.value.string)
                    .to_string_lossy()
                    .into_owned()
                    .into()
            }
        }
        3 => (node.value.flag != 0).into(),
        4 => node.value.int64.into(),
        5 => serde_json::json!(node.value.double),
        7 | 8 => {
            if node.value.list.is_null() {
                return serde_json::Value::Null;
            }
            let list = &*node.value.list;
            if list.num < 0 || list.num > 10000 || list.values.is_null() {
                return serde_json::Value::Null;
            }
            let values = std::slice::from_raw_parts(list.values, list.num as usize);
            if node.format == 7 {
                serde_json::Value::Array(values.iter().map(|v| node_value(v, depth + 1)).collect())
            } else {
                let mut map = serde_json::Map::new();
                if !list.keys.is_null() {
                    for (i, value) in values.iter().enumerate() {
                        let key = *list.keys.add(i);
                        if !key.is_null() {
                            map.insert(
                                CStr::from_ptr(key).to_string_lossy().into_owned(),
                                node_value(value, depth + 1),
                            );
                        }
                    }
                }
                map.into()
            }
        }
        _ => serde_json::Value::Null,
    }
}
