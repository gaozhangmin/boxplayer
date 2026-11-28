// Native render target selection and ABI follow Soia baec808 (GPL-3.0-only).
use crate::settings::AppError;
use libloading::Library;
#[cfg(target_os = "linux")]
use raw_window_handle::{HasDisplayHandle, HasWindowHandle, RawDisplayHandle, RawWindowHandle};
#[cfg(target_os = "windows")]
pub(super) const LIBRARY_NAME: &str = "libsoia_utils.dll";
#[cfg(target_os = "linux")]
pub(super) const LIBRARY_NAME: &str = "libsoia_utils.so";

use std::{ffi::{c_char, c_int, c_void}, path::Path};

pub(super) struct Target {
    window: usize,
    display: usize,
    mode: c_int,
    pub(super) size: (u32, u32),
}

#[cfg(target_os = "windows")]
pub(super) fn target(window: &tauri::WebviewWindow) -> Result<Target, AppError> {
    let hwnd = window.hwnd().map_err(|_| unavailable())?;
    if hwnd.0.is_null() {
        return Err(unavailable());
    }
    let size = window.inner_size().map_err(|_| unavailable())?;
    Ok(Target { window: hwnd.0 as usize, display: 0, mode: 1, size: (size.width, size.height) })
}

#[cfg(target_os = "linux")]
pub(super) fn target(window: &tauri::WebviewWindow) -> Result<Target, AppError> {
    let handle = window.window_handle().map_err(|_| unavailable())?;
    let (window_id, display, mode) = match handle.as_raw() {
        RawWindowHandle::Wayland(raw) => {
            let display = window.display_handle().map_err(|_| unavailable())?;
            let RawDisplayHandle::Wayland(display) = display.as_raw() else { return Err(unavailable()) };
            (raw.surface.as_ptr() as usize, display.display.as_ptr() as usize, 2)
        }
        RawWindowHandle::Xlib(raw) if raw.window != 0 => (raw.window as usize, 0, 1),
        RawWindowHandle::Xcb(raw) => (raw.window.get() as usize, 0, 1),
        _ => return Err(unavailable()),
    };
    let size = window.inner_size().map_err(|_| unavailable())?;
    Ok(Target { window: window_id, display, mode, size: (size.width, size.height) })
}

fn unavailable() -> AppError {
    AppError::new("RENDER_PLATFORM", "无法初始化视频渲染窗口", true)
}

type Create = unsafe extern "C" fn(*mut c_void, *const c_void, *const c_void, c_int, *const c_char, *const c_char) -> *mut c_void;
type Release = unsafe extern "C" fn(*mut c_void);
type UsesContext = unsafe extern "C" fn(*mut c_void) -> c_int;
type Resize = unsafe extern "C" fn(*mut c_void, u32, u32);

pub(super) struct Renderer {
    raw: *mut c_void,
    release: Release,
    update: Release,
    resize: Resize,
    pub(super) uses_context: bool,
    _library: Library,
}

impl Renderer {
    pub(super) unsafe fn attach(runtime: &Path, mpv: *mut c_void, target: Target) -> Result<Self, AppError> {
        let library = super::ffi::load_runtime_library(runtime.join(LIBRARY_NAME))
            .map_err(|_| unavailable())?;
        let create: Create = *library.get(b"soia_utils_create\0").map_err(|_| unavailable())?;
        let release: Release = *library.get(b"soia_utils_destroy\0").map_err(|_| unavailable())?;
        let update: Release = *library.get(b"soia_utils_render_context_update\0").map_err(|_| unavailable())?;
        let resize: Resize = *library.get(b"soia_utils_render_target_resize\0").map_err(|_| unavailable())?;
        let uses_context: UsesContext = *library.get(b"soia_utils_uses_render_context\0").map_err(|_| unavailable())?;
        let raw = create(mpv, target.window as *const c_void, target.display as *const c_void, target.mode, c"".as_ptr(), c"".as_ptr());
        if raw.is_null() { return Err(unavailable()) }
        let renderer = Self { raw, release, update, resize, uses_context: uses_context(raw) != 0, _library: library };
        renderer.resize(target.size.0, target.size.1);
        Ok(renderer)
    }

    pub(super) fn update(&self) {
        if self.uses_context { unsafe { (self.update)(self.raw) } }
    }

    pub(super) fn resize(&self, width: u32, height: u32) {
        if width > 0 && height > 0 { unsafe { (self.resize)(self.raw, width, height) } }
    }
}

impl Drop for Renderer {
    fn drop(&mut self) { unsafe { (self.release)(self.raw) } }
}
